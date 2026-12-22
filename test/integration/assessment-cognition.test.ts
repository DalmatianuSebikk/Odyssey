import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { hashCanonicalValue, sha256Digest, parseAssessmentPlan, parseEngagementRevision, type EvidenceRecord } from "../../src/contracts/index.ts";
import { parseToolManifest } from "../../src/contracts/assessment-tool.ts";
import { ASSESSMENT_COGNITION_METHOD } from "../../src/contracts/assessment-cognition.ts";
import { WEB_LAB_RESOURCES, WEB_LAB_SERVICE, type WebAcquisition, type WebLabResource } from "../../src/contracts/web-assessment.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { EngagementWorkflow } from "../../src/harness/engagement-workflow.ts";
import { syncAssessmentCognition, readAssessmentCognition, recordAssessmentPrediction } from "../../src/harness/assessment-cognition.ts";
import { defineAssessmentLedger, defineAssessmentOutcome, assessmentSnapshot } from "../../src/discovery/assessment-cognition/index.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";

const now = "2026-12-21T10:00:00.000Z", until = "2026-12-21T11:00:00.000Z", missionId = "cognitive-test", engagementId = "laboratory";
const imageId = sha256Digest("test-image"), environmentDigest = sha256Digest("test-environment");
const qualification = { schemaVersion: "python-worker-v1" as const, imageId, runtimeDigest: sha256Digest("runtime"), environmentDigest,
  qualifiedAt: now, pythonVersion: "test", checks: { fixture: true } };
const manifest = parseToolManifest({ schemaVersion: "assessment-tool-v1", toolId: "json-format", version: "1.0.0", imageId, environmentDigest,
  executable: "/usr/local/bin/python3", executableDigest: sha256Digest("binary"), moduleDigest: sha256Digest("module"), interpreterVersion: "3.15.2",
  platform: "linux-arm64", argumentSchema: "json-format-options-v1", resultSchema: "json-array-v1", effect: "local-json-format",
  inputClass: "synthetic-evidence", outputClass: "synthetic-derived", risk: "bounded-read-only", limits: { timeoutMs: 10000, maxOutputBytes: 8192, maxInputs: 3 },
  qualification: { executablePin: true, modulePin: true, commandOutput: true } });

function acquisition(resource: WebLabResource): WebAcquisition {
  const root = resource.fixtureId === "web-root", conflict = resource.fixtureId === "web-conflict";
  return { schemaVersion: "web-acquisition-v1", serviceId: WEB_LAB_SERVICE, resourceId: resource.fixtureId, path: resource.path, operation: resource.capabilityId,
    outcome: "observed", status: 200, contentType: "application/json", nosniff: root, cookieSecure: conflict ? null : root,
    cookieHttpOnly: conflict ? null : root, cookieState: conflict ? "conflicting" : "consistent", discovered: root ? ["web-config", "web-conflict"] : [], excluded: [],
    bodyBytes: 4, bodyDigest: sha256Digest("body"), transport: { kind: "owned-loopback-http", address: "127.0.0.1", port: 43210, requestCount: 1, tls: "not-applicable", dns: "not-used" } };
}

function runtime(store: MonolithStore, acquire = acquisition) {
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: ["persistence.local", "web.lab.read", "python.run", "command.run"] }));
  const worker: PythonWorker = { qualification, async execute(job) {
    const inputs = JSON.parse(JSON.parse(job.inputs[0]!.rawContent).stdout) as WebAcquisition[];
    return { status: "succeeded", exitCode: 0, stdout: JSON.stringify({ responses: inputs.map(a => ({ path: a.path, status: a.status,
      contentType: a.contentType, nosniff: a.nosniff, cookieSecure: a.cookieSecure, cookieHttpOnly: a.cookieHttpOnly, cookieState: a.cookieState })) }), stderr: "", durationMs: 1, cleanupVerified: true };
  } };
  const workflow = new EngagementWorkflow(store, supervisor, () => now, undefined, worker, async resource => acquire(resource), undefined,
    async (_worker, _manifest, _params, inputs) => ({ status: "succeeded", exitCode: 0, stdout: JSON.stringify(inputs.map(pin => JSON.parse(pin.rawContent))), stderr: "", durationMs: 1, cleanupVerified: true }));
  return { supervisor, workflow };
}

function setup(store: MonolithStore, acquire = acquisition) {
  const { supervisor, workflow } = runtime(store, acquire);
  store.createMission({ missionId, title: "Operational cognition", objective: "Owned cookie consistency", missionFamily: "penetration-testing", createdAt: now, updatedAt: now });
  const fixtures = WEB_LAB_RESOURCES.map(r => ({ fixtureId: r.fixtureId, contentHash: r.contentHash }));
  const engagement = store.engagements.appendEngagement(parseEngagementRevision({ schemaVersion: "engagement-v1", missionId, engagementId,
    revision: 1, previousDigest: null, recordedAt: now, operatorIdentity: "operator", kind: "penetration-testing", objective: "Owned cookie consistency",
    authorization: { reference: "test laboratory", validFrom: now, validUntil: until }, profile: "laboratory-terminal", cognitiveMode: "operational-v1",
    fixtures, allowedCapabilities: ["web.fetch", "web.crawl", "web.inspect", "script.create", "script.revise", "workspace.list", "workspace.read", "command.run", "python.run", "cognition.hypothesize", "cognition.verify", "cognition.replan"],
    automation: "phase", limits: { actions: 18, bytes: 524288, steps: 24, wallMs: 900000 }, providerData: "local-only", workerEnvironmentDigest: environmentDigest, toolManifestDigest: manifest.digest }));
  store.engagements.recordWorkerQualification(missionId, engagementId, qualification);
  const gate = supervisor.authorizeCapability({ missionId, runId: null, capability: "persistence.local", now });
  store.engagements.reviewTool(missionId, engagementId, manifest, "operator", now, { ...gate.audit, action: "assessment:tool-review", metadata: { manifestDigest: manifest.digest } });
  const plan = store.engagements.appendPlan(parseAssessmentPlan({ schemaVersion: "assessment-plan-v1", missionId, engagementId, engagementDigest: engagement.digest,
    planId: "plan", revision: 1, previousDigest: null, recordedAt: now, phases: [{ phaseId: "collect", objective: "Observe owned metadata",
      fixtureIds: fixtures.map(f => f.fixtureId), capabilities: engagement.allowedCapabilities, maxActions: 18 }] }));
  store.engagements.approvePlan(missionId, engagementId, plan.digest, "operator", now, until);
  store.engagements.approvePhase(missionId, engagementId, plan.digest, "collect", "operator", now, until);
  const run = workflow.startRun(engagementId);
  return { run, engagement, plan, supervisor, workflow };
}

function pin(evidence: EvidenceRecord) { return { evidenceId: evidence.evidenceId, runId: evidence.runId, contentHash: evidence.contentHash }; }

test("operational cognitive motors retain prospective hypothesis, revisions, calculation and independent outcome across reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-cognition-")), dbPath = join(dir, "state.sqlite");
  let store = new MonolithStore({ dbPath });
  try {
    const origin = setup(store);
    let { supervisor, workflow } = origin;
    const { run, engagement, plan } = origin;
    const input = () => ({ store, supervisor, run, engagementId, now });
    let state = syncAssessmentCognition(input());
    expect(state.hypotheses).toHaveLength(2);
    expect(state.hypotheses.every(h => h.state === "unknown" && h.revisionId === null)).toBe(true);
    expect(state.knowledgeIds).toHaveLength(2);
    expect(state.outcomeId).toBeNull();
    const hypothesis = state.hypotheses.find(h => h.hypothesis === "conflicting")!;
    const parameters = { snapshotDigest: state.snapshotDigest, hypothesisId: hypothesis.hypothesisId, revisionId: null, conclusion: "conflicting" as const,
      method: ASSESSMENT_COGNITION_METHOD, probability: 0.3 };
    recordAssessmentPrediction({ ...input(), parameters, modelIdentity: "test-hal" });
    const prospective = readAssessmentCognition(store, run, engagementId);
    expect(prospective.predictionId).toBeTruthy();
    recordAssessmentPrediction({ ...input(), parameters, modelIdentity: "test-hal" });
    expect(store.listKnowledgeRecords(missionId, "prediction-record")).toHaveLength(1);
    const lease = "lease";
    const action = (actionId: string, capabilityId: string, parameters: unknown) => ({ actionId, missionId, runId: run.runId,
      engagementDigest: engagement.digest, planDigest: plan.digest, phaseId: "collect", actorRole: "hal", actorId: "hal-test", capabilityId, capabilityVersion: "1", parameters, rationale: "Owned fixture test" });
    const actor = { role: "hal" as const, id: "hal-test" };
    store.engagements.acquireLease(missionId, engagementId, run.runId, plan.digest, lease, now, 180000);
    for (const resource of WEB_LAB_RESOURCES) {
      await workflow.executeWeb(engagementId, action(resource.fixtureId, resource.capabilityId, { fixtureId: resource.fixtureId, contentHash: resource.contentHash }), actor, lease);
      const unsynchronized = readAssessmentCognition(store, run, engagementId);
      expect(unsynchronized.hypotheses.every(h => h.state === "unknown" && h.dependencyReview)).toBe(true);
      state = syncAssessmentCognition(input());
      expect(state.heuristicEvaluationId).toBeTruthy();
      expect(state.calculationResultId).toBeTruthy();
      if (resource.fixtureId === "web-root") {
        expect(state.hypotheses.every(h => h.state === "unknown")).toBe(true);
        expect(() => recordAssessmentPrediction({ ...input(), parameters, modelIdentity: "test-hal" })).toThrow();
        const before = store.listReasoningRecords(missionId).length;
        expect(syncAssessmentCognition(input()).snapshotDigest).toBe(state.snapshotDigest);
        expect(store.listReasoningRecords(missionId)).toHaveLength(before);
      }
    }
    expect(state.coverage).toEqual({ expected: 3, observed: 3, consistent: 2, conflicting: 1, unknown: 0, missing: [] });
    expect(state.conclusion).toBe("conflicting");
    expect(state.hypotheses.find(h => h.hypothesis === "conflicting")?.state).toBe("supported");
    expect(state.hypotheses.find(h => h.hypothesis === "consistent")?.state).toBe("contradicted");
    expect(state.outcomeId).toBeNull();
    const acquired = store.listEvidence(missionId, run.runId).filter(e => e.artifactKind === "response");
    const ordered = WEB_LAB_RESOURCES.map(r => acquired.find(e => e.provenance.sourceId === r.fixtureId)!);
    await workflow.executeCommand(engagementId, action("format", "command.run", { toolId: manifest.toolId, version: manifest.version, manifestDigest: manifest.digest,
      environmentDigest, options: { sortKeys: true, indent: 2 }, inputs: ordered.map(pin), timeoutMs: 10000, maxOutputBytes: 8192, objective: "Format fixture data" }), actor, lease);
    const commandEvidence = store.listEvidence(missionId, run.runId).find(e => e.artifactKind === "command-result")!;
    const script = workflow.saveHalScriptProposal(engagementId, run.runId, "collect", { proposalId: "script", missionId, runId: run.runId, capabilityId: "script.create",
      rationale: "Analyze formatted metadata", parameters: { scriptId: "analysis", revision: 1, previousDigest: null, purpose: "Analyze metadata", source: "print('synthetic mock')", inputs: [pin(commandEvidence)] } }, actor.id, lease);
    await workflow.executePython(engagementId, action("execute", "python.run", { scriptId: script.scriptId, scriptDigest: script.digest, environmentDigest }), actor, lease);
    state = syncAssessmentCognition(input());
    expect(state.outcomeId).toBeTruthy();
    const outcome = store.getKnowledgeRecord(missionId, state.outcomeId!);
    expect(outcome?.kind).toBe("verified-outcome");
    if (outcome?.kind === "verified-outcome") {
      expect(outcome.verificationKind).toBe("independently-established");
      expect(outcome.outcomeStatus).toBe("verified-positive");
      expect(outcome.evidenceRefs.map(ref => ref.locator)).toEqual(["/cookieState", "/cookieState", "/cookieState"]);
    }
    expect(store.listReasoningRecords(missionId).filter(r => r.kind === "assessment-revision")).toHaveLength(6);
    store.engagements.releaseLease(missionId, run.runId, lease, now);
    const before = store.listReasoningRecords(missionId).length;
    store.close(); store = new MonolithStore({ dbPath }); ({ supervisor, workflow } = runtime(store));
    const reopened = syncAssessmentCognition(input());
    expect(reopened).toEqual(state);
    expect(store.listReasoningRecords(missionId)).toHaveLength(before);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("an interrupted unknown cookie acquisition cannot complete the consistency heuristic", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { run, engagement, plan, supervisor, workflow } = setup(store, resource => {
      const observed = acquisition(resource);
      if (resource.fixtureId !== "web-conflict") return observed;
      return { ...observed, outcome: "unavailable", status: null, contentType: null, nosniff: null, cookieState: "unknown", bodyBytes: 0, bodyDigest: null };
    });
    const input = { store, supervisor, run, engagementId, now };
    syncAssessmentCognition(input);
    const actor = { role: "hal" as const, id: "hal-test" }, lease = "lease";
    store.engagements.acquireLease(missionId, engagementId, run.runId, plan.digest, lease, now, 180000);
    for (const resource of WEB_LAB_RESOURCES) {
      await workflow.executeWeb(engagementId, { actionId: resource.fixtureId, missionId, runId: run.runId, engagementDigest: engagement.digest,
        planDigest: plan.digest, phaseId: "collect", actorRole: actor.role, actorId: actor.id, capabilityId: resource.capabilityId, capabilityVersion: "1",
        parameters: { fixtureId: resource.fixtureId, contentHash: resource.contentHash }, rationale: "Owned fixture test" }, actor, lease);
      syncAssessmentCognition(input);
    }
    const state = readAssessmentCognition(store, run, engagementId);
    expect(state.coverage).toEqual({ expected: 3, observed: 2, consistent: 2, conflicting: 0, unknown: 1, missing: ["web-conflict"] });
    expect(state.conclusion).toBe("unresolved");
    expect(state.hypotheses.every(h => h.state === "unknown")).toBe(true);
    const heuristic = store.listReasoningRecords(missionId, run.runId).find(item => item.kind === "heuristic-evaluation" && item.evaluationId === state.heuristicEvaluationId);
    expect(heuristic?.kind === "heuristic-evaluation" && heuristic.evidenceState?.state).toBe("unknown");
    expect(state.outcomeId).toBeNull();
  } finally { store.close(); }
});

test("foreign evidence and unrelated CHANDRA operator paths cannot create cognitive outcome truth", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { run, supervisor, engagement, plan } = setup(store);
    const state = syncAssessmentCognition({ store, run, supervisor, engagementId, now });
    const rawContent = JSON.stringify(acquisition(WEB_LAB_RESOURCES[2]!));
    const foreign: EvidenceRecord = { evidenceId: "foreign", missionId, runId: run.runId, artifactKind: "response", mediaType: "application/json", basis: "observed", synthetic: true,
      trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent), byteLength: new TextEncoder().encode(rawContent).length, rawContent,
      provenance: { sourceId: "web-conflict", sourceRevision: sha256Digest("fake"), sourcePath: null, acquisitionMethod: "owned-web-fixture-http", capturedAt: now,
        ingestedAt: now, derivationLinks: [], relationships: [] } };
    const snapshot = assessmentSnapshot(run, { engagement, plan, receipts: [] }, [foreign]);
    expect(snapshot.digest).toBe(state.snapshotDigest);
    expect(snapshot.coverage.observed).toBe(0);
    const [relationship] = defineAssessmentLedger(run, now);
    const decision = supervisor.validateKnowledgeRecordSet({ records: [relationship], currentRun: run,
      permittedHistoricalRunIds: new Set(), knownNodes: store.getReasoningNodeIndex(missionId), knownLedger: store.getKnowledgeLedgerIndex(missionId), scopedEvidence: [], locatorSyntax: "json-pointer", now });
    expect(decision.valid).toBe(false);
    const forged = { ...relationship, rationale: "model assertion" };
    const denied = supervisor.validateKnowledgeRecordSet({ records: [forged], currentRun: run, permittedHistoricalRunIds: new Set(),
      knownNodes: store.getReasoningNodeIndex(missionId), knownLedger: store.getKnowledgeLedgerIndex(missionId), scopedEvidence: [], locatorSyntax: "json-pointer", now,
      assessmentCognition: { engagement, plan, receipts: [], now } });
    expect(denied.valid).toBe(false);
    const falseOutcome = defineAssessmentOutcome(run, { ...snapshot, originals: [foreign], executionVerified: true, conclusion: "conflicting" }, now)!;
    const rejectedOutcome = supervisor.validateKnowledgeRecordSet({ records: [falseOutcome], currentRun: run,
      permittedHistoricalRunIds: new Set(), knownNodes: store.getReasoningNodeIndex(missionId), knownLedger: store.getKnowledgeLedgerIndex(missionId), scopedEvidence: [foreign],
      locatorSyntax: "json-pointer", now, assessmentCognition: { engagement, plan, receipts: [], now } });
    expect(rejectedOutcome.valid).toBe(false);
    expect(rejectedOutcome.issues.some(issue => issue.code === "assessment-cognition-proof-invalid")).toBe(true);
  } finally { store.close(); }
});
