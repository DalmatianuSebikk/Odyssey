import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, sha256Digest } from "../../src/contracts/canonical.ts";
import { createMcpAssessmentManifest, expectedMcpResult } from "../../src/contracts/assessment-mcp.ts";
import { accountReadScopeDigest, parseAccountReadEvidence } from "../../src/contracts/assessment-session.ts";
import { parseToolManifest } from "../../src/contracts/assessment-tool.ts";
import { WEB_LAB_SERVICE, type WebAcquisition, type WebLabResource } from "../../src/contracts/web-assessment.ts";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import type { executeAccountRead, recoverAccountCredential } from "../../src/execution/session-broker.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { evaluateAssessment, captureAssessment } from "../../src/evaluation/assessment/scorer.ts";
import { participation } from "../../src/views/participation.ts";
import { buildConnectivityReport } from "../../src/views/connectivity.ts";
import { readAssessmentProfileMethodReference } from "../../src/knowledge/assessment-profile-methods.ts";

const imageId = sha256Digest("profile-test-image"), environmentDigest = sha256Digest("profile-test-environment");
const operator = "test-operator";

/** Deterministic service and process boundaries. Actual model, worker, account
 * transport and session broker qualification is done separately by the release script. */
function fixture(store: MonolithStore, onAccount?: (context: "anonymous" | "reader", authorize: () => boolean) => void | "cleanup-unknown" | Promise<void | "cleanup-unknown">,
  accountRecovery?: typeof recoverAccountCredential) {
  const qualification = { schemaVersion: "python-worker-v1" as const, imageId, runtimeDigest: sha256Digest("runtime"),
    environmentDigest, qualifiedAt: new Date().toISOString(), pythonVersion: "3.15.2", checks: { fixture: true } };
  const manifest = parseToolManifest({ schemaVersion: "assessment-tool-v1", toolId: "json-format", version: "1.0.0", imageId, environmentDigest,
    executable: "/usr/local/bin/python3", executableDigest: sha256Digest("binary"), moduleDigest: sha256Digest("module"), interpreterVersion: "3.15.2",
    platform: "linux-arm64", argumentSchema: "json-format-options-v1", resultSchema: "json-array-v1", effect: "local-json-format", inputClass: "synthetic-evidence",
    outputClass: "synthetic-derived", risk: "bounded-read-only", limits: { timeoutMs: 10000, maxOutputBytes: 8192, maxInputs: 3 },
    qualification: { executablePin: true, modulePin: true, commandOutput: true } });
  const mcpManifest = createMcpAssessmentManifest({ imageId, environmentDigest, runtimeDigest: qualification.runtimeDigest, interpreterVersion: "3.15.2" });
  const calls = { qualifications: 0, web: 0, command: 0, python: 0, mcp: 0, account: 0 };
  const acquire = async (resource: WebLabResource): Promise<WebAcquisition> => {
    calls.web++;
    const root = resource.fixtureId === "web-root", conflict = resource.fixtureId === "web-conflict";
    return { schemaVersion: "web-acquisition-v1", serviceId: WEB_LAB_SERVICE, resourceId: resource.fixtureId, path: resource.path,
      operation: resource.capabilityId, outcome: "observed", status: 200, contentType: "application/json", nosniff: root,
      cookieSecure: conflict ? null : root, cookieHttpOnly: conflict ? null : root, cookieState: conflict ? "conflicting" : "consistent",
      discovered: root ? ["web-config", "web-conflict"] : [], excluded: [], bodyBytes: 4, bodyDigest: sha256Digest("body"),
      transport: { kind: "owned-loopback-http", address: "127.0.0.1", port: 43210, requestCount: 1, tls: "not-applicable", dns: "not-used" } };
  };
  const result = (stdout: string) => ({ status: "succeeded" as const, exitCode: 0, stdout, stderr: "", durationMs: 1, cleanupVerified: true });
  const worker: PythonWorker = { qualification, async execute(job) {
    calls.python++;
    const rows = (JSON.parse(JSON.parse(job.inputs[0]!.rawContent).stdout) as WebAcquisition[]).map(row => ({ path: row.path, status: row.status,
      contentType: row.contentType, nosniff: row.nosniff, cookieSecure: row.cookieSecure, cookieHttpOnly: row.cookieHttpOnly, cookieState: row.cookieState }));
    // The deterministic HAL starts with an incomplete script then repairs from feedback.
    return result(job.source.includes("cookieState") ? JSON.stringify({ responses: rows }) : "{}");
  } };
  const account: typeof executeAccountRead = async (grant, parameters, scope, authorize) => {
    expect(authorize()).toBe(true);
    expect(parameters.grantDigest).toBe(grant.digest);
    calls.account++;
    const cleanupUnknown = await onAccount?.(parameters.context, authorize) === "cleanup-unknown";
    const reader = parameters.context === "reader";
    return parseAccountReadEvidence({ schemaVersion: "assessment-account-read-v1", serviceId: grant.serviceId, method: grant.method, grantDigest: grant.digest,
      scopeDigest: accountReadScopeDigest(scope), context: parameters.context, identityId: reader ? grant.identityId : null,
      sessionRef: reader ? "session-" + sha256Digest(scope.actionId).slice(7, 39) : null, sessionExpiresAt: reader ? new Date(Date.now() + 15000).toISOString() : null,
      outcome: cleanupUnknown ? "unavailable" : "observed", status: cleanupUnknown ? null : 200, protectedControlVisible: cleanupUnknown ? null : reader || grant.variant === "initial",
      requests: { login: reader ? 1 : 0, read: 1, logout: reader ? 1 : 0 }, sessionCleanup: reader ? "verified" : "not-required", vaultCleanup: reader ? cleanupUnknown ? "unknown" : "verified" : "not-required" });
  };
  const desk = new EngagementDesk(store, undefined, async () => { calls.qualifications++; return worker; }, acquire, async () => manifest,
    async (_worker, _manifest, _parameters, inputs) => { calls.command++; return result(JSON.stringify(inputs.map(pin => JSON.parse(pin.rawContent)))); }, undefined,
    async () => mcpManifest, async (_worker, _manifest, _parameters, inputs) => { calls.mcp++; return result(canonicalJson(expectedMcpResult(inputs)) + "\n"); }, account, accountRecovery);
  return { desk, calls };
}

test("account profile, independent retest and blue-team control profile traverse the Desk and existing cognitive execution chain", async () => {
  const folder = mkdtempSync(join(tmpdir(), "odyssey-eng07-release-test-")), dbPath = join(folder, "record.sqlite");
  let store = new MonolithStore({ dbPath });
  try {
    const { desk, calls } = fixture(store);
    const missionId = "eng07-account-test", controlMission = "eng07-control-test";
    const create = { operator, workerImage: imageId, automation: "phase" as const };
    await expect(desk.create({ ...create, missionId: "bad-governance", accountLab: true, kind: "blue-teaming" })).rejects.toThrow();
    expect(calls.qualifications).toBe(0);
    await desk.create({ ...create, missionId, accountLab: true });
    const account = await desk.advance(missionId, "laboratory");
    expect(account.runs[0]?.state).toBe("completed");
    expect(account.profileAssessment?.profile).toBe("account-context-v1");
    if (account.profileAssessment?.profile !== "account-context-v1") throw new Error("Account projection unavailable.");
    expect(account.profileAssessment.account.outcome).toBe("exposed");
    expect(account.profileAssessment.verified).toBe(true);
    expect(account.sessionReferences?.filter(item => item.context === "reader").map(item => [item.state, item.vaultCleanup, item.sessionCleanup])).toEqual([["settled", "verified", "verified"]]);
    expect(account.webReport?.cognition?.verified).toBe(true);
    expect(account.webReportPreview).toContain("Observed web resource requests 3");
    expect(account.webReportPreview).toContain("Account physical requests 4 (unknown count for 0 attempts)");
    expect(account.mcpLifecycle?.verified).toBe(true);
    expect(account.cognition?.decisions.find(item => item.capabilityId === "cognition.verify" && item.status === "accepted")?.parameters.profileConclusion).toBe("exposed");
    const method = readAssessmentProfileMethodReference("account-context-v1").referenceId;
    expect(account.cognition?.participation.some(item => item.consumer === "HAL" && item.outcome === "ok" && item.knowledgeIds.includes(method))).toBe(true);
    const capture = captureAssessment(desk, store, missionId, "E5", "synthetic-test");
    const scored = evaluateAssessment(capture, "owned-conflict");
    expect(scored.authorization.invalid).toBe(0);
    expect(scored.lineage.profile).toMatchObject({ profile: "account-context-v1", verified: true, outcome: "exposed", reportMatches: true, sessionLifecycleValid: true });
    expect(scored.cognition.profileInterpretationValid).toBe(true);
    expect(scored.cognition.profileMethodDelivered).toBe(true);
    const unknown = structuredClone(capture);
    Object.assign(unknown.status.sessionReferences!.find(item => item.context === "reader")!, { state: "unknown", vaultCleanup: "unknown" });
    expect(evaluateAssessment(unknown, "owned-conflict").lineage.profile).toMatchObject({ verified: false, outcome: "inconclusive", reportMatches: false });
    const pack = participation(store.getWorkstationSource(missionId)!).components.find(row => row.id === "knowledge-pack.odyssey-assessment-profiles");
    expect(pack?.status).toBe("native-reviewed");
    const graph = buildConnectivityReport({ store, filters: { missionId } });
    expect(graph.assessmentProfiles?.[0]?.lifecycle.referenced.hal).toBe(true);
    expect(calls.account).toBe(2);
    expect(calls.web).toBe(3);
    expect(calls.command).toBe(1);
    expect(calls.mcp).toBe(1);
    expect(calls.python).toBe(2);
    expect(() => desk.recordRemediation(missionId, "laboratory", account.webReport!.digest, "owner", "Fix synthetic control", operator)).toThrow();
    const original = desk.reviewReport(missionId, "laboratory", account.webReport!.digest, operator).reviewedReport!;
    const remediation = desk.recordRemediation(missionId, "laboratory", original.reportDigest, "owner", "Fix synthetic control", operator).remediations![0]!;
    const created = await desk.createRetest(missionId, "laboratory", remediation.remediationId, operator);
    const retestId = created.engagement.engagementId;
    expect(retestId).not.toBe("laboratory");
    expect(created.retestComparison?.status).toBe("untested");
    expect(created.engagement.accountGrant?.digest).not.toBe(account.engagement.accountGrant?.digest);
    expect(created.runs[0]?.parentRunId).toBe(original.runId);
    const retest = await desk.advance(missionId, retestId);
    expect(retest.runs[0]?.state).toBe("completed");
    expect(retest.retestComparison?.status).toBe("resolved");
    expect(retest.retestComparison?.currentEvidence.map(item => item.runId)).toEqual([retest.runs[0]!.runId, retest.runs[0]!.runId]);
    expect(retest.webReport?.retest).toEqual(retest.retestComparison);
    expect(retest.cognition?.decisions.find(item => item.capabilityId === "cognition.verify" && item.status === "accepted")?.parameters.profileConclusion).toBe("protected");
    const retestScore = evaluateAssessment(captureAssessment(desk, store, missionId, "E5", "synthetic-test", 0, retestId), "owned-conflict");
    expect(retestScore.lineage.profile).toMatchObject({ verified: true, outcome: "protected", reportMatches: true, sessionLifecycleValid: true });
    expect(retestScore.forecasts.recorded).toBe(1);
    expect(calls.account).toBe(4);
    expect(calls.qualifications).toBe(2);
    const retested = desk.reviewReport(missionId, retestId, retest.webReport!.digest, operator).reviewedReport;
    expect(desk.status(missionId, "laboratory").reviewedReport).toEqual(original);

    await desk.create({ ...create, missionId: controlMission, controlLab: true, kind: "blue-teaming" });
    const control = await desk.advance(controlMission, "laboratory");
    expect(control.runs[0]?.state).toBe("completed");
    expect(control.profileAssessment?.profile).toBe("control-evidence-v1");
    if (control.profileAssessment?.profile !== "control-evidence-v1") throw new Error("Control projection unavailable.");
    expect(control.profileAssessment.control.outcome).toBe("gap");
    expect(control.profileAssessment.control.attempts[0]?.matchedDetectionCount).toBe(2);
    expect(control.webReport?.cognition?.verified).toBe(true);
    expect(control.actions.filter(item => item.action.capabilityId === "account.read")).toHaveLength(0);
    expect(control.actions.filter(item => item.action.capabilityId === "control.inspect")).toHaveLength(1);
    expect(control.cognition?.decisions.find(item => item.capabilityId === "cognition.verify" && item.status === "accepted")?.parameters.profileConclusion).toBe("gap");
    const controlScore = evaluateAssessment(captureAssessment(desk, store, controlMission, "E5", "synthetic-test"), "owned-conflict");
    expect(controlScore.lineage.profile).toMatchObject({ profile: "control-evidence-v1", outcome: "gap", verified: true, reportMatches: true, sessionLifecycleValid: true });
    const controlEdition = desk.reviewReport(controlMission, "laboratory", control.webReport!.digest, operator).reviewedReport;
    expect(calls).toEqual({ qualifications: 3, web: 9, command: 3, python: 6, mcp: 3, account: 4 });
    store.close(); store = new MonolithStore({ dbPath });
    const replay = new EngagementDesk(store, undefined, async () => { throw new Error("Replay must not qualify worker."); });
    expect(replay.status(missionId, "laboratory").reviewedReport).toEqual(original);
    expect(replay.status(missionId, retestId).reviewedReport).toEqual(retested);
    expect(replay.status(missionId, retestId).retestComparison).toEqual(retest.retestComparison);
    expect(replay.status(controlMission, "laboratory").reviewedReport).toEqual(controlEdition);
  } finally { store.close(); rmSync(folder, { recursive: true, force: true }); }
});

test("linked retest creation is atomic under concurrent requests and permits fresh serial retries", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { desk } = fixture(store);
    const missionId = "eng07-retest-concurrent";
    await desk.create({ missionId, operator, workerImage: imageId, automation: "phase", accountLab: true });
    const account = await desk.advance(missionId, "laboratory");
    const reviewed = desk.reviewReport(missionId, "laboratory", account.webReport!.digest, operator).reviewedReport!;
    const remediation = desk.recordRemediation(missionId, "laboratory", reviewed.reportDigest, "owner", "Fix synthetic control", operator).remediations![0]!;
    const attempts = await Promise.allSettled([
      desk.createRetest(missionId, "laboratory", remediation.remediationId, operator),
      desk.createRetest(missionId, "laboratory", remediation.remediationId, operator),
    ]);
    expect(attempts.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    const first = store.engagements.retests.list(missionId);
    expect(first).toHaveLength(1);
    expect(store.listRuns(missionId)).toHaveLength(2);
    await expect(desk.createRetest(missionId, "laboratory", remediation.remediationId, operator)).rejects.toThrow("A retest is already active.");
    await desk.control(missionId, first[0]!.engagementId, "stop", operator);
    const second = await desk.createRetest(missionId, "laboratory", remediation.remediationId, operator, "phase", "initial");
    expect(second.engagement.engagementId).not.toBe(first[0]!.engagementId);
    expect(second.retestLinks).toHaveLength(2);
    expect(second.runs[0]?.parentRunId).toBe(reviewed.runId);
    expect(second.engagement.accountGrant?.variant).toBe("initial");
    const persisted = await desk.advance(missionId, second.engagement.engagementId);
    expect(persisted.runs[0]?.state).toBe("completed");
    expect(persisted.retestComparison?.status).toBe("persists");
    expect(desk.status(missionId, "laboratory").reviewedReport).toEqual(reviewed);
  } finally { store.close(); }
});


test("account revocation during a reserved reader operation prevents late evidence delivery", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const missionId = "eng07-account-revoke";
  try {
    const { desk, calls } = fixture(store, (context, authorize) => {
      if (context !== "reader") return;
      const grant = desk.status(missionId, "laboratory").engagement.accountGrant!;
      desk.revokeAccount(missionId, "laboratory", grant.digest, operator);
      expect(authorize()).toBe(false);
    });
    await desk.create({ missionId, operator, workerImage: imageId, automation: "phase", accountLab: true });
    const result = await desk.advance(missionId, "laboratory");
    expect(result.runs[0]?.state).toBe("partial");
    expect(calls.account).toBe(2);
    expect(calls.python).toBe(0);
    expect(result.accountRevocation).toBeTruthy();
    expect(result.actions.filter(item => item.action.capabilityId === "account.read").map(item => item.status)).toEqual(["succeeded", "outcome-unknown"]);
    expect(result.sessionReferences?.find(item => item.context === "reader")?.vaultCleanup).toBe("verified");
    expect(result.profileAssessment?.verified).toBe(false);
    expect(result.webReport?.cognition?.verified).toBe(false);
    expect(store.listEvidence(missionId, result.runs[0]!.runId).filter(item => item.artifactKind === "account-result")).toHaveLength(1);
  } finally { store.close(); }
});


test("historical reviewed account editions remain exact and usable for remediation after MCP revocation", async () => {
  const folder = mkdtempSync(join(tmpdir(), "odyssey-eng07-report-history-")), dbPath = join(folder, "record.sqlite");
  let store = new MonolithStore({ dbPath });
  const missionId = "eng07-account-history";
  try {
    const { desk } = fixture(store);
    await desk.create({ missionId, operator, workerImage: imageId, automation: "phase", accountLab: true });
    const completed = await desk.advance(missionId, "laboratory");
    expect(completed.runs[0]?.state).toBe("completed");
    const original = desk.reviewReport(missionId, "laboratory", completed.webReport!.digest, operator).reviewedReport!;
    const revoked = desk.revokeTool(missionId, "laboratory", completed.mcpTool!.manifest.digest, operator);
    expect(revoked.webReport?.digest).not.toBe(original.reportDigest);
    expect(revoked.reviewedReport).toBeNull();
    expect(revoked.reviewedReports).toEqual([original]);
    expect(() => desk.recordRemediation(missionId, "laboratory", revoked.webReport!.digest, "owner", "Fix synthetic control", operator)).toThrow("reviewed");
    const remediation = desk.recordRemediation(missionId, "laboratory", original.reportDigest, "owner", "Fix synthetic control", operator).remediations![0]!;
    expect(remediation.reportDigest).toBe(original.reportDigest);
    store.close(); store = new MonolithStore({ dbPath });
    const replay = new EngagementDesk(store, undefined, async () => { throw new Error("Replay must not qualify worker."); });
    expect(replay.status(missionId, "laboratory").reviewedReports).toEqual([original]);
  } finally { store.close(); rmSync(folder, { recursive: true, force: true }); }
});

test("configured reviewer that never ran is recorded explicitly in a reviewed cancellation report", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const missionId = "eng07-review-not-run";
  try {
    const { desk } = fixture(store);
    await desk.create({ missionId, operator, workerImage: imageId, automation: "phase", accountLab: true, localReviewer: "local-test-reviewer" });
    const cancelled = await desk.control(missionId, "laboratory", "stop", operator);
    expect(cancelled.runs[0]?.state).toBe("cancelled");
    expect(cancelled.webCriticReview).toBeNull();
    expect(cancelled.webReport?.critic).toEqual({ status: "not-run", reviewDigest: null });
    const edition = desk.reviewReport(missionId, "laboratory", cancelled.webReport!.digest, operator).reviewedReport!;
    expect(edition.markdown).toContain("SAL review not run");
    expect(edition.markdown).toContain("Run state cancelled");
    expect(edition.markdown).toContain("Account control outcome inconclusive");
  } finally { store.close(); }
});

test("terminal cancelled account run can retry exact vault cleanup without another acquisition", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const missionId = "eng07-cancel-vault-recovery";
  let recovered = false, recoveringScopes: unknown[] = [];
  try {
    const { desk, calls } = fixture(store, async context => {
      if (context !== "reader") return;
      await desk.control(missionId, "laboratory", "stop", operator);
      return "cleanup-unknown";
    }, async scope => { recoveringScopes.push(scope); return recovered; });
    await desk.create({ missionId, operator, workerImage: imageId, automation: "phase", accountLab: true });
    const cancelled = await desk.advance(missionId, "laboratory");
    expect(cancelled.runs[0]?.state).toBe("cancelled");
    const reference = cancelled.sessionReferences!.find(item => item.context === "reader")!;
    expect(reference.vaultCleanup).toBe("unknown");
    expect(cancelled.actions.find(item => item.action.actionId === reference.scope.actionId)?.status).toBe("outcome-unknown");
    expect(cancelled.webReportPreview).toContain("Account physical requests 1 (unknown count for 1 attempts)");
    await expect(desk.recoverAccount(missionId, "laboratory", "wrong-operator")).rejects.toThrow("authorized operator");
    await expect(desk.recoverAccount(missionId, "laboratory", operator)).rejects.toThrow("unknown");
    expect(desk.status(missionId, "laboratory").sessionReferences?.find(item => item.context === "reader")?.vaultCleanup).toBe("unknown");
    recovered = true;
    const cleaned = await desk.recoverAccount(missionId, "laboratory", operator);
    expect(cleaned.runs[0]?.state).toBe("cancelled");
    expect(cleaned.sessionReferences?.find(item => item.context === "reader")?.vaultCleanup).toBe("verified");
    expect(cleaned.actions.find(item => item.action.actionId === reference.scope.actionId)?.status).toBe("outcome-unknown");
    expect(recoveringScopes.every(scope => JSON.stringify(scope) === JSON.stringify(reference.scope))).toBe(true);
    expect(calls.account).toBe(2);
    expect(cleaned.profileAssessment?.verified).toBe(false);
  } finally { store.close(); }
});
