import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileContext } from "../src/ae35/compiler.ts";
import { ChandraSupervisor, createM1ProviderPolicy } from "../src/chandra/index.ts";
import { canonicalJson, deriveStableId, hashCanonicalValue, sha256Digest } from "../src/contracts/canonical.ts";
import type { EvidenceRecord, Sha256Digest } from "../src/contracts/types.ts";
import { OFFLINE_CONTROL_DECLARATION, OFFLINE_CONTROL_METHOD_REFERENCE } from "../src/discovery/offline-control-assessment.ts";
import { caseIds, repeatedIds, controlledPlan } from "../src/evaluation/assessment/control-plan.ts";
import { createGatedHalTransport } from "../src/harness/provider.ts";
import { invokeOfflineControlLocal, OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST, OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS, replayOfflineControlParticipant, runOfflineControlParticipant } from "../src/harness/offline-control-cognition.ts";
import { readBoundedResponseText } from "../src/hal/provider/transport.ts";
import { strictJson } from "../src/extensions/defensive-import.ts";

// Standalone controlled synthetic rehearsal. No user artifact paths, scope, real-data route, targets or worker operations.
const [model, pinnedDigest, confirm, ...extra] = process.argv.slice(2);
if (!model || !pinnedDigest || !/^sha256:[0-9a-f]{64}$/.test(pinnedDigest) || confirm !== "--confirm-local-model" || extra.length > 1 || extra.length === 1 && extra[0] !== "--admissible-only" || /(?:^|[-:])cloud$/i.test(model)) throw new Error("Usage: bun run scripts/verify-offline-control-model.ts <installed local model> <sha256:inventory-digest> --confirm-local-model [--admissible-only]");
const admissibleOnly = extra[0] === "--admissible-only";
const identity = { name: model, digest: pinnedDigest as Sha256Digest };
const root = mkdtempSync(join(tmpdir(), "odyssey-offline-control-model-rehearsal-"));
const missionId = "offline-control-model-controlled-v1", limits = { softBudget: 6000, hardLimit: 12000, modelContextCapacity: 16000 };
const supervisor = new ChandraSupervisor(createM1ProviderPolicy({ missionId, allowedFixtureRoots: [], allowedProviderHosts: ["127.0.0.1:11434"], allowedDataClasses: ["synthetic-evidence"], limits, maxRetries: 0 }));
const plannedCases = controlledPlan();
// The real admission profile requires at least one pinned issued event. Retain the no-evidence edge trial in the default exploratory rehearsal.
const cases = admissibleOnly ? plannedCases.filter(item => item.projection.expectedEventCount > 0) : plannedCases;
let reserved = 0, inventoryChecks = 0;
const auditDecisions: string[] = [];
const reservationLimit = cases.length * 2 * OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS * 2;
const transport = createGatedHalTransport({ supervisor, reserve: () => ++reserved <= reservationLimit, onAudit: item => auditDecisions.push(item.decision) });
async function verifyModel(runId: string) {
  const inventory = await transport({ url: "http://127.0.0.1:11434/api/tags", method: "GET", headers: {}, body: null, timeoutMs: 10000,
    metadata: { missionId, runId, conversationId: null, dataClass: "synthetic-evidence", model: identity.name, operation: "offline-control-controlled-inventory" } });
  if (!inventory.ok || inventory.response.status !== 200) throw new Error("Local model inventory unavailable.");
  const value = strictJson(await readBoundedResponseText(inventory.response, 128 * 1024));
  const parsed = value as { models?: unknown[] };
  const entry = Array.isArray(parsed?.models) && parsed.models.find((m: unknown) => {
    if (!m || typeof m !== "object" || Array.isArray(m)) return false;
    const item = m as Record<string, unknown>;
    return item.name === identity.name && (item.model === undefined || item.model === identity.name) && `sha256:${item.digest}` === identity.digest &&
      typeof item.size === "number" && Number.isSafeInteger(item.size) && item.size > 0 && !item.remote_model && !item.remote_host;
  });
  if (!entry) throw new Error("Installed local model missing or digest changed.");
  inventoryChecks++;
}
const runs = [];
for (const item of cases) {
  const now = new Date().toISOString(), runId = deriveStableId("controlled-model-run", [item.caseId, item.trial, now]);
  const rawContent = canonicalJson(item.projection);
  const evidence: EvidenceRecord = { evidenceId: "control-counts", missionId, runId, artifactKind: "offline-control-summary", mediaType: "application/json", basis: "observed", synthetic: true,
    trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent), byteLength: new TextEncoder().encode(rawContent).length, rawContent,
    provenance: { sourceId: item.caseId, sourceRevision: item.sourceDigest, sourcePath: null, acquisitionMethod: "operator-pinned-minimized-projection", capturedAt: now, ingestedAt: now, derivationLinks: [], relationships: [] } };
  const declaration = { ...OFFLINE_CONTROL_DECLARATION, status: "m2-synthetic" as const }, question = declaration.questions[0]!;
  const participants = [];
  for (const role of ["hal", "sal"] as const) {
    const context = compileContext({ missionId, runId, domainDeclaration: declaration, question, limits, evidence: [evidence], unsupportedRepresentations: [], knowledgeReferences: [OFFLINE_CONTROL_METHOD_REFERENCE],
      compiledAt: now, attemptId: role, consumer: role, missionFamily: "blue-teaming" });
    if (!context.ok || context.metrics.requiredContextBlocked || context.request.untrustedEvidence.length !== 1 || context.request.untrustedEvidence[0]?.contentHash !== evidence.contentHash) throw new Error("Controlled reasoning context unavailable.");
    const pins = { role, projection: item.projection, sourceDigest: item.sourceDigest, contextDigest: hashCanonicalValue(context.request), model: identity };
    const participant = await runOfflineControlParticipant({ ...pins, invoke: async (request, signal) => {
      await verifyModel(runId);
      return invokeOfflineControlLocal(request, { transport, metadata: { missionId, runId, conversationId: null, dataClass: "synthetic-evidence" }, ...(signal ? { signal } : {}) });
    } });
    const replay = replayOfflineControlParticipant(participant, pins);
    const verified = replay.status === "verified" && replay.interpretation?.conclusion === item.expected;
    participants.push({ role, contextSnapshot: context.provenance.snapshotId, verified, replayVerified: replay.digest === participant.digest, receipt: participant });
    console.error(`${item.caseId} trial=${item.trial} ${role} ${participant.status} ${participant.attempts.length} attempt(s) ${verified ? "pass" : "fail"}`);
  }
  runs.push({ ...item, participants });
}
const verifiedParticipations = runs.reduce((n, run) => n + run.participants.filter(p => p.verified).length, 0), totalParticipations = cases.length * 2;
const body = { schemaVersion: "offline-control-model-controlled-v1", classification: "controlled-synthetic-only", protocolDigest: OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST, model: identity,
  primaryCaseIds: caseIds, repeatedCaseIds: repeatedIds, inadmissibleZeroExpectedExperimentIncluded: !admissibleOnly, providerReservations: reserved, reservationLimit, inventoryChecks, auditDecisions, cases: runs, verifiedParticipations, totalParticipations, verified: verifiedParticipations === totalParticipations, realEvidenceDelivery: "none" };
const report = { ...body, digest: hashCanonicalValue(body) };
writeFileSync(join(root, "qualification.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ root, ...report }, null, 2));
if (!report.verified) process.exitCode = 1;
