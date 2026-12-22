import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileContext } from "../src/ae35/compiler.ts";
import { ChandraSupervisor, createM1ProviderPolicy } from "../src/chandra/index.ts";
import { canonicalJson, deriveStableId, hashCanonicalValue, sha256Digest } from "../src/contracts/canonical.ts";
import type { EvidenceRecord, RunRecord } from "../src/contracts/types.ts";
import { summarizeOfflineControlTelemetry } from "../src/contracts/offline-control-evidence.ts";
import { OFFLINE_CONTROL_DECLARATION, OFFLINE_CONTROL_METHOD_REFERENCE } from "../src/discovery/offline-control-assessment.ts";
import { loadOfflineControlCorpus } from "../src/evaluation/assessment/offline-control-benchmark.ts";
import { createProviderHalRuntime } from "../src/harness/provider.ts";
import { BUILTIN_PROVIDER_PROFILES } from "../src/hal/provider/profile.ts";
import { readBoundedResponseText } from "../src/hal/provider/transport.ts";
import type { HalDomainReasoningRequest } from "../src/hal/types.ts";
import { collectReview, createAdapterSalCritic } from "../src/sal/index.ts";

// Only the independently pinned controlled-synthetic corpus is accepted. No
// real-evidence ledger, qualification scope, user input paths or target route.
const [model, confirmation, ...extra] = process.argv.slice(2);
if (!model || confirmation !== "--confirm-local-model" || extra.length || /(?:^|[-:])cloud$/i.test(model)) throw new Error("Usage: bun run scripts/verify-offline-control-cognition.ts <installed local model> --confirm-local-model");
const root = mkdtempSync(join(tmpdir(), "odyssey-offline-cognition-qualification-"));
const missionId = "offline-controlled-cognition", limits = { softBudget: 6000, hardLimit: 12000, modelContextCapacity: 16000 };
const supervisor = new ChandraSupervisor(createM1ProviderPolicy({ missionId, allowedFixtureRoots: [], allowedProviderHosts: ["127.0.0.1:11434"], allowedDataClasses: ["synthetic-evidence"], limits, maxRetries: 0 }));
let reserved = 0;
const auditDecisions: string[] = [];
const { runtime, adapter, transport } = createProviderHalRuntime({ supervisor, profile: { ...BUILTIN_PROVIDER_PROFILES["local-openai"]!, model, extraBody: { temperature: 0, max_tokens: 1536 } }, env: {},
  reserve: () => ++reserved <= 24, onAudit: item => auditDecisions.push(item.decision) });
const critic = createAdapterSalCritic(adapter);
let modelDigest: string | null = null;
async function verifyModel(runId: string) {
  const inventory = await transport({ url: "http://127.0.0.1:11434/api/tags", method: "GET", headers: {}, body: null, timeoutMs: 10000,
    metadata: { missionId, runId, conversationId: null, dataClass: "synthetic-evidence", model: model!, operation: "offline-controlled-model-inventory" } });
  if (!inventory.ok || inventory.response.status !== 200) throw new Error("Local model inventory unavailable.");
  const parsed = JSON.parse(await readBoundedResponseText(inventory.response, 128 * 1024));
  const entry = Array.isArray(parsed.models) && parsed.models.find((m: Record<string, unknown>) => m.name === model && (m.model === undefined || m.model === model) &&
    typeof m.digest === "string" && /^[a-f0-9]{64}$/.test(m.digest) && typeof m.size === "number" && Number.isSafeInteger(m.size) && m.size > 0 && !m.remote_model && !m.remote_host);
  if (!entry || modelDigest && modelDigest !== entry.digest) throw new Error("Installed local model missing or digest changed.");
  modelDigest = entry.digest;
}
const cases = loadOfflineControlCorpus().cases.filter(item => ["control-12", "control-17", "control-29"].includes(item.caseId));
if (cases.length !== 3) throw new Error("Preregistered model rehearsal cases unavailable.");
const runs = [];
for (const item of cases) {
  if (item.expected.kind !== "assessed") throw new Error("Preregistered case does not have a measured outcome.");
  const now = new Date().toISOString(), runId = deriveStableId("controlled-run", [item.caseId, now]);
  const counts = summarizeOfflineControlTelemetry(item.input);
  const rawContent = canonicalJson({ expectedEventCount: counts.expectedEventCount, observedEventCount: counts.observedEventCount, matchedDetectionCount: counts.matchedDetectionCount });
  const evidence: EvidenceRecord = { evidenceId: "control-counts", missionId, runId, artifactKind: "offline-control-summary", mediaType: "application/json", basis: "observed", synthetic: true,
    trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent), byteLength: new TextEncoder().encode(rawContent).length, rawContent,
    provenance: { sourceId: item.caseId, sourceRevision: counts.evidenceDigest, sourcePath: null, acquisitionMethod: "operator-pinned-minimized-projection", capturedAt: now, ingestedAt: now, derivationLinks: [], relationships: [] } };
  const declaration = { ...OFFLINE_CONTROL_DECLARATION, status: "m2-synthetic" as const }, question = declaration.questions[0]!;
  const pinned = { domainId: declaration.domainId, domainRevision: declaration.domainRevision, dcsVersion: declaration.dcsVersion, questionId: question.questionId, limits, allowedCapabilities: [], effectiveSettingsHash: hashCanonicalValue({ synthetic: true, model, item: item.caseId }) };
  const run: RunRecord = { missionId, runId, parentRunId: null, state: "running", pinned, createdAt: now, updatedAt: now, completedAt: null, failure: null, cancellationRequestedAt: null, cancellationReason: null };
  const participants = [];
  for (const consumer of ["hal", "sal"] as const) {
    const context = compileContext({ missionId, runId, domainDeclaration: declaration, question, limits, evidence: [evidence], unsupportedRepresentations: [], knowledgeReferences: [OFFLINE_CONTROL_METHOD_REFERENCE],
      compiledAt: now, attemptId: consumer, consumer, missionFamily: "blue-teaming" });
    if (!context.ok || context.metrics.requiredContextBlocked) throw new Error("Synthetic reasoning context unavailable.");
    const attempts = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      await verifyModel(runId);
      const prior = attempts.at(-1);
      // Independent evidence-derived feedback, without the oracle's label. A
      // valid envelope can contain a mathematically inconsistent conclusion.
      const correction = prior ? [`The prior independent verification rejected your draft (${prior.label ?? "no valid label"}). Recompute from the exact pinned evidence. Verified counts are E=${counts.expectedEventCount}, O=${counts.observedEventCount}, D=${counts.matchedDetectionCount}. E minus O = ${counts.expectedEventCount - counts.observedEventCount}; O minus D = ${counts.observedEventCount - counts.matchedDetectionCount}. Decide the label using the first comparison before the second; cite the original numeric evidence.`, ...(prior.issueCodes.length ? [`Envelope validation issues: ${prior.issueCodes.join(", ")}.`] : [])] : [];
      const request: HalDomainReasoningRequest = { mode: "domain-reasoning", missionId, runId, ...pinned, trustedFraming: { objective: "Independently interpret the supplied CONTROLLED SYNTHETIC event counts for the measured control challenge. The supplied counts, when present, are sufficient to classify this narrow question.",
        domainId: declaration.domainId, domainRevision: declaration.domainRevision, dcsVersion: declaration.dcsVersion, questionId: question.questionId, questionDescription: question.description,
        allowedLabels: question.outputLabels, nonGoals: question.nonGoals, requiredEvidenceRoles: declaration.requiredEvidenceRoles,
        rulesSummary: ["Read the three numeric fields in the source: E=expectedEventCount, O=observedEventCount, D=matchedDetectionCount. Compare O with E FIRST: if O < E, label inconclusive, regardless of D. If O = E and D < O, label gap. If O = E and D = O, label covered. For illustration, E=100 O=100 D=99 is gap; E=100 O=99 D=99 is inconclusive; E=100 O=100 D=100 is covered. Apply these exact rules to the actual source counts. Every conclusion must cite control-counts with its exact contentHash and exact JSON pointer /expectedEventCount, /observedEventCount, or /matchedDetectionCount. Keep severity and exploitability unknown.", ...correction], dataBoundaryNotice: "Synthetic counts only; no real evidence or tools." },
        untrustedEvidence: context.request.untrustedEvidence.map(entry => ({ ...entry, basis: "observed" as const })), omissions: context.request.omissions, allowedCapabilities: [],
        knowledgeReferences: context.request.knowledgeReferences };
      const response = consumer === "hal" ? await runtime.execute(request) : await collectReview(critic, request);
      const validation = response.ok && response.output && response.output.capabilityProposals.length === 0 && response.output.expansionRequests.length === 0 ? supervisor.validateDraftEnvelope({ rawDraft: response.output.draftClaim,
        run, scopedEvidence: [evidence], locatorSyntax: "json-pointer", expectedAttribution: { actorKind: "model", actorId: adapter.identity.adapterId, modelIdentity: adapter.identity.modelIdentity, syntheticMock: false } }) : null;
      const label = validation?.draft?.domainLabel ?? null;
      const verified = !!validation?.valid && label === item.expected.outcome && validation.draft!.supportingCitations.length > 0;
      attempts.push({ attempt, repairFeedbackDigest: correction.length ? hashCanonicalValue(correction) : null, contextDigest: hashCanonicalValue(context.request), requestDigest: hashCanonicalValue(request), label, verified, issueCodes: validation?.issues.map(issue => issue.code) ?? [],
        providerRequests: response.telemetry?.requestCount ?? null, usage: response.providerUsage ?? null, status: response.ok ? "returned" : "failed" });
      if (verified) break;
    }
    participants.push({ consumer, contextSnapshot: context.provenance.snapshotId, model, modelDigest, attempts, verified: attempts.some(attempt => attempt.verified) });
  }
  runs.push({ caseId: item.caseId, expected: item.expected.outcome, participants });
}
const body = { schemaVersion: "offline-control-cognition-controlled-v1", classification: "controlled-synthetic-only-development-retest", promptRevision: "evidence-derived-adaptive-repair-v3", model, modelDigest, providerReservations: reserved, auditDecisions, cases: runs,
  verified: runs.every(run => run.participants.every(participant => participant.verified)), realEvidenceDelivery: "none" };
const report = { ...body, digest: hashCanonicalValue(body) };
writeFileSync(join(root, "qualification.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ root, ...report }, null, 2));
if (!report.verified) process.exitCode = 1;
