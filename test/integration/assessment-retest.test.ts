import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveStableId, hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { ASSESSMENT_ACCOUNT_IDENTITY, ASSESSMENT_ACCOUNT_METHOD, ASSESSMENT_ACCOUNT_SERVICE,
  accountReadScopeDigest, parseAccountReadEvidence, parseAssessmentAccountGrant } from "../../src/contracts/assessment-session.ts";
import type { AuditRecord, EvidenceRecord, Sha256Digest } from "../../src/contracts/types.ts";
import { projectAccountAssessment, type ProfileEvidenceAttempt } from "../../src/discovery/assessment-profiles.ts";
import { AssessmentRetestLedger } from "../../src/monolith/assessment-retest.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const MISSION = "ret-mission";
const ORIGINAL = "original-engagement";
const OPERATOR = "operator";
const time = (second: number) => new Date(Date.parse("2026-12-20T00:00:00.000Z") + second * 1000).toISOString();
const pinned = <T>(body: T) => ({ ...body, digest: hashCanonicalValue(body) });

function audit(action: string, missionId: string, runId: string | null, seconds: number, metadata: Readonly<Record<string, string>>): AuditRecord {
  return { auditId: deriveStableId("audit", [missionId, runId ?? "no-run", action, seconds, sha256Digest(JSON.stringify(metadata))]), missionId, runId,
    category: "validation", action, decision: "allow", reasonCode: "test-authorized", reason: "Synthetic scoped test approval.", decidedAt: time(seconds), metadata };
}
function writeAudit(db: Database, record: AuditRecord): void {
  db.run("INSERT INTO audit_log VALUES(?,?,?,?,?,?,?,?,?,?)", record.auditId, record.missionId, record.runId, record.category, record.action,
    record.decision, record.reasonCode, record.reason, record.decidedAt, JSON.stringify(record.metadata));
}

/** Seed the existing schema, then insert immutable scoped test receipts to
 * exercise the new ledger independently of the model and network provider. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "odyssey-eng07-retest-")), file = join(root, "record.sqlite");
  const store = new MonolithStore({ dbPath: file });
  for (const missionId of [MISSION, "foreign-mission"]) store.createMission({ missionId, title: "Synthetic account assessment", objective: "Verify protected control access", createdAt: time(0), updatedAt: time(0) });
  store.close();
  let db = new Database(file);
  db.exec("PRAGMA foreign_keys=ON");
  let frozen = false;
  let ledger = new AssessmentRetestLedger(db, audit => writeAudit(db, audit), () => frozen);
  return {
    get db() { return db; }, get ledger() { return ledger; },
    freeze() { frozen = true; },
    reopen() { db.close(); db = new Database(file); db.exec("PRAGMA foreign_keys=ON"); ledger = new AssessmentRetestLedger(db, audit => writeAudit(db, audit), () => frozen); },
    close() { db.close(); rmSync(root, { recursive: true, force: true }); },
  };
}

function seedEngagement(db: Database, engagementId: string, variant: "initial" | "remediated", start: number,
  retestOf?: { remediationId: string; parentRunId: string; reportDigest: Sha256Digest }, missionId = MISSION) {
  const grant = parseAssessmentAccountGrant({ schemaVersion: "assessment-account-grant-v1", serviceId: ASSESSMENT_ACCOUNT_SERVICE,
    method: ASSESSMENT_ACCOUNT_METHOD, identityId: ASSESSMENT_ACCOUNT_IDENTITY, variant, validFrom: time(start), validUntil: time(start + 300) });
  const engagement = pinned({ schemaVersion: "engagement-v1", missionId, engagementId, revision: 1, previousDigest: null,
    recordedAt: time(start), operatorIdentity: OPERATOR, kind: "penetration-testing", objective: "Synthetic account visibility", profile: "laboratory-terminal",
    assessmentProfile: "account-context-v1", accountGrant: grant, authorization: { reference: "Synthetic test authorization", validFrom: time(start), validUntil: time(start + 300) },
    automation: "phase", limits: { actions: 18, bytes: 524288, steps: 24, wallMs: 200000 }, allowedCapabilities: ["web.fetch", "account.read", "python.run", "command.run", "mcp.invoke"],
    ...(retestOf ? { retestOf } : {}), providerData: "local-only" });
  const phase = { phaseId: "phase", objective: "Approved account comparison", fixtureIds: ["web-root"], capabilities: ["account.read"], maxActions: 18 };
  const plan = pinned({ schemaVersion: "assessment-plan-v1", missionId, engagementId, engagementDigest: engagement.digest, planId: "plan", revision: 1, previousDigest: null,
    recordedAt: time(start + 1), phases: [phase] });
  const runId = deriveStableId("engrun", [missionId, engagementId, plan.digest]);
  db.run("INSERT INTO engagement_revisions VALUES(?,?,?,?,?)", missionId, engagementId, 1, engagement.digest, JSON.stringify(engagement));
  db.run("INSERT INTO assessment_plan_revisions VALUES(?,?,?,?,?)", missionId, engagementId, 1, plan.digest, JSON.stringify(plan));
  function approval(kind: "plan" | "phase", binding: Sha256Digest) {
    const approvalId = deriveStableId("approval", [missionId, engagementId, kind]);
    const record = { approvalId, missionId, engagementId, engagementDigest: engagement.digest, planDigest: plan.digest, kind, binding,
      operatorIdentity: OPERATOR, issuedAt: time(start + 2), expiresAt: time(start + 300), usedAt: null };
    db.run("INSERT INTO assessment_approvals VALUES(?,?,?,?,?,?,?,?,NULL,?)", approvalId, missionId, engagementId, plan.digest, kind, binding,
      record.issuedAt, record.expiresAt, JSON.stringify(record));
    return approvalId;
  }
  approval("plan", plan.digest);
  const approvalId = approval("phase", hashCanonicalValue({ planDigest: plan.digest, phase }));
  return { engagement, plan, grant, runId, start, approvalId, phase };
}

type Seed = ReturnType<typeof seedEngagement>;

function seedRun(db: Database, seed: Seed, state: "completed" | "partial" = "completed", parentRunId: string | null = seed.engagement.retestOf?.parentRunId ?? null,
  contexts: readonly ("anonymous" | "reader")[] = ["anonymous", "reader"]) {
  const { engagement, plan, runId, start, grant } = seed;
  const missionId = engagement.missionId, engagementId = engagement.engagementId;
  const runUpdatedAt = time(start + 30), runSettingsDigest = hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest });
  db.run(`INSERT INTO runs (run_id,mission_id,parent_run_id,state,pinned_json,created_at,updated_at,completed_at) VALUES(?,?,?,?,?,?,?,?)`,
    runId, missionId, parentRunId, state, JSON.stringify({ effectiveSettingsHash: runSettingsDigest }), time(start + 4), runUpdatedAt, runUpdatedAt);
  const scope = { missionId, engagementId, engagementDigest: engagement.digest, planDigest: plan.digest, runId };
  const attempts: ProfileEvidenceAttempt[] = [];
  for (const [index, context] of contexts.entries()) {
    const actionId = deriveStableId("action", [runId, context]), parameters = { serviceId: grant.serviceId, method: grant.method, context, grantDigest: grant.digest };
    const action = { actionId, missionId, runId, engagementDigest: engagement.digest, planDigest: plan.digest, phaseId: seed.phase.phaseId,
      actorRole: "hal", actorId: "local-test-adapter", capabilityId: "account.read", capabilityVersion: "1", rationale: "Observe authorized account context.", parameters };
    const actionDigest = hashCanonicalValue(action), reserved = start + 5 + index * 6, completed = reserved + 3;
    const observed = parseAccountReadEvidence({ schemaVersion: "assessment-account-read-v1", serviceId: grant.serviceId, method: grant.method,
      grantDigest: grant.digest, scopeDigest: accountReadScopeDigest({ ...scope, actionId }), context,
      identityId: context === "reader" ? grant.identityId : null, sessionRef: context === "reader" ? "session-" + "a".repeat(32) : null,
      sessionExpiresAt: context === "reader" ? time(reserved + 15) : null, outcome: "observed", status: 200,
      protectedControlVisible: context === "reader" || grant.variant === "initial",
      requests: { login: context === "reader" ? 1 : 0, read: 1, logout: context === "reader" ? 1 : 0 },
      sessionCleanup: context === "reader" ? "verified" : "not-required", vaultCleanup: context === "reader" ? "verified" : "not-required" });
    const rawContent = JSON.stringify(observed), evidenceId = deriveStableId("ev", [missionId, runId, actionDigest]);
    const provenance = { sourceId: ASSESSMENT_ACCOUNT_SERVICE, sourcePath: null, sourceRevision: actionDigest, acquisitionMethod: "owned-account-fixture-http" as EvidenceRecord["provenance"]["acquisitionMethod"],
      capturedAt: time(completed), ingestedAt: time(completed), derivationLinks: [], relationships: [] };
    const evidence: EvidenceRecord = { missionId, runId, evidenceId, artifactKind: "account-result", mediaType: "application/json", basis: "observed", synthetic: true,
      trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent), byteLength: new TextEncoder().encode(rawContent).length, rawContent, provenance };
    db.run("INSERT INTO evidence_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", missionId, evidenceId, runId, evidence.artifactKind, evidence.mediaType, evidence.basis, 1,
      evidence.trustClass, evidence.contentHash, evidence.byteLength, rawContent, JSON.stringify(provenance));
    db.run("INSERT INTO evidence_run_links (mission_id,run_id,evidence_id) VALUES(?,?,?)", missionId, runId, evidenceId);
    const receipt = { action, actionDigest, status: "succeeded", approvalId: seed.approvalId, reservedBytes: 16384, reservedAt: time(reserved), evidenceId, completedAt: time(completed), reason: null };
    db.run("INSERT INTO assessment_actions VALUES(?,?,?,?,?,?,?,?,?)", missionId, engagementId, runId, actionId, plan.digest, phaseId(seed), actionDigest, 16384, JSON.stringify(receipt));
    writeAudit(db, audit("assessment:account.read", missionId, runId, reserved, { actionDigest, engagementDigest: engagement.digest, planDigest: plan.digest }));
    attempts.push({ actionId, actionDigest, status: "succeeded", evidence, parameters });
  }
  return { runUpdatedAt, runSettingsDigest, scope, attempts, account: projectAccountAssessment(grant, scope, attempts) };
}
function phaseId(seed: Seed) { return seed.phase.phaseId; }

function seedReport(db: Database, seed: Seed, run: ReturnType<typeof seedRun>, account = run.account) {
  const { missionId, engagementId } = seed.engagement, { runId } = seed;
  const report = pinned({ schemaVersion: "web-report-v1", missionId, engagementId, runId, engagementDigest: seed.engagement.digest,
    planDigest: seed.plan.digest, runState: "completed", runUpdatedAt: run.runUpdatedAt, runSettingsDigest: run.runSettingsDigest,
    profileAssessment: { profile: "account-context-v1", verified: account.verified, account } });
  const edition = { missionId, engagementId, runId, reportDigest: report.digest, reviewer: OPERATOR, reviewedAt: time(seed.start + 31), report,
    markdown: "# Reviewed synthetic account report", pdf: "immutable-test-pdf" };
  db.run("INSERT INTO assessment_reviewed_reports VALUES(?,?,?,?,?)", missionId, engagementId, runId, report.digest, JSON.stringify(edition));
  writeAudit(db, audit("assessment:web-report-review", missionId, runId, seed.start + 31, { reportDigest: report.digest }));
  return edition;
}

function original(f: ReturnType<typeof fixture>) {
  const seed = seedEngagement(f.db, ORIGINAL, "initial", 1), run = seedRun(f.db, seed);
  const edition = seedReport(f.db, seed, run);
  const input = { missionId: MISSION, engagementId: ORIGINAL, runId: seed.runId, reportDigest: edition.reportDigest, operator: OPERATOR,
    owner: "control-owner", mitigation: "Restrict synthetic protected-control metadata to the registered reader." };
  return { seed, run, edition, input, remediationAudit: audit("assessment:remediation-record", MISSION, seed.runId, 40, { reportDigest: edition.reportDigest }) };
}

function linked(f: ReturnType<typeof fixture>, variant: "initial" | "remediated" = "remediated") {
  const source = original(f), remediation = f.ledger.recordRemediation(source.input, time(40), source.remediationAudit);
  const seed = seedEngagement(f.db, "retest-one", variant, 50, { remediationId: remediation.remediationId, parentRunId: remediation.runId, reportDigest: remediation.reportDigest });
  const input = { missionId: MISSION, remediationId: remediation.remediationId, engagementId: seed.engagement.engagementId, engagementDigest: seed.engagement.digest,
    planDigest: seed.plan.digest, operator: OPERATOR };
  const registerAudit = audit("assessment:retest-register", MISSION, null, 53, { remediationId: remediation.remediationId,
    engagementDigest: seed.engagement.digest, planDigest: seed.plan.digest });
  const link = f.ledger.registerRetest(input, time(53), registerAudit);
  return { source, remediation, seed, input, registerAudit, link };
}

test("reviewed account exposure, operator remediation and linked retest resolve with distinct new evidence and immutable replay", () => {
  const f = fixture();
  try {
    const { source, remediation, seed, input, registerAudit, link } = linked(f);
    expect(remediation.status).toBe("remediation-reported");
    expect(remediation.originalEvidence.map(item => item.context)).toEqual(["anonymous", "reader"]);
    expect(f.ledger.recordRemediation(source.input, time(40), source.remediationAudit)).toEqual(remediation);
    expect(link.parentRunId).toBe(source.seed.runId);
    expect(link.runId).toBe(seed.runId);
    expect(f.ledger.comparison(MISSION, seed.engagement.engagementId)?.status).toBe("untested");
    expect(() => f.ledger.registerRetest(input, time(53), registerAudit)).toThrow("already been");
    const newRun = seedRun(f.db, seed);
    const resolved = f.ledger.comparison(MISSION, seed.engagement.engagementId)!;
    expect(resolved.status).toBe("resolved");
    expect(resolved.verified).toBe(true);
    expect(resolved.currentOutcome).toBe("protected");
    expect(resolved.currentEvidence.map(pin => pin.runId)).toEqual([seed.runId, seed.runId]);
    expect(resolved.originalEvidence.every(old => resolved.currentEvidence.every(current => old.evidenceId !== current.evidenceId))).toBe(true);
    expect(resolved.originalReportDigest).toBe(source.edition.reportDigest);
    expect(newRun.account.verified).toBe(true);
    const originalEdition = f.db.query<{ payload: string }>("SELECT payload FROM assessment_reviewed_reports WHERE mission_id=? AND run_id=?").get(MISSION, source.seed.runId)!.payload;
    expect(JSON.parse(originalEdition)).toEqual(source.edition);
    f.reopen();
    expect(f.ledger.comparison(MISSION, seed.engagement.engagementId)).toEqual(resolved);
    expect(f.ledger.remediations(MISSION, ORIGINAL)).toEqual([remediation]);
    expect(f.ledger.list(MISSION, ORIGINAL)).toEqual([link]);
    expect(f.ledger.link("foreign-mission", seed.engagement.engagementId)).toBeNull();
    f.freeze();
    expect(() => f.ledger.recordRemediation(source.input, time(40), source.remediationAudit)).toThrow("authorization");
    expect(f.ledger.comparison(MISSION, seed.engagement.engagementId)).toEqual(resolved);
  } finally { f.close(); }
});

test("retest persists if new controlled observations establish the same exposure", () => {
  const f = fixture();
  try {
    const { seed } = linked(f, "initial");
    seedRun(f.db, seed);
    const comparison = f.ledger.comparison(MISSION, seed.engagement.engagementId)!;
    expect(comparison.status).toBe("persists");
    expect(comparison.verified).toBe(true);
    expect(comparison.currentOutcome).toBe("exposed");
  } finally { f.close(); }
});

test("missing evidence, incomplete run and wrong parent lineage are inconclusive", () => {
  for (const kind of ["missing", "partial", "wrong-parent", "tampered"] as const) {
    const f = fixture();
    try {
      const { source, seed } = linked(f);
      if (kind === "missing") seedRun(f.db, seed, "completed", source.seed.runId, ["anonymous"]);
      if (kind === "partial") seedRun(f.db, seed, "partial");
      if (kind === "wrong-parent") seedRun(f.db, seed, "completed", null);
      if (kind === "tampered") {
        const run = seedRun(f.db, seed);
        f.db.run("UPDATE evidence_records SET raw_content='{}' WHERE mission_id=? AND evidence_id=?", MISSION, run.attempts[0]!.evidence!.evidenceId);
      }
      const comparison = f.ledger.comparison(MISSION, seed.engagement.engagementId)!;
      expect(comparison.status).toBe("inconclusive");
      expect(comparison.verified).toBe(false);
    } finally { f.close(); }
  }
});

test("remediation rejects wrong mission, stale report pin, changed operator, forged or unsupported finding and immutable attestation changes", () => {
  const f = fixture();
  try {
    const source = original(f);
    expect(() => f.ledger.recordRemediation({ ...source.input, missionId: "foreign-mission" }, time(40),
      audit("assessment:remediation-record", "foreign-mission", source.seed.runId, 40, { reportDigest: source.edition.reportDigest }))).toThrow("reviewed report");
    const fakeDigest = sha256Digest("wrong report");
    expect(() => f.ledger.recordRemediation({ ...source.input, reportDigest: fakeDigest }, time(40),
      audit("assessment:remediation-record", MISSION, source.seed.runId, 40, { reportDigest: fakeDigest }))).toThrow("reviewed report");
    expect(() => f.ledger.recordRemediation({ ...source.input, operator: "different-operator" }, time(40), source.remediationAudit)).toThrow("operator");
    const valid = f.ledger.recordRemediation(source.input, time(40), source.remediationAudit);
    expect(() => f.ledger.recordRemediation({ ...source.input, mitigation: "different claim" }, time(40), source.remediationAudit)).toThrow("immutable");
    expect(f.ledger.remediations(MISSION)).toEqual([valid]);
  } finally { f.close(); }
  const g = fixture();
  try {
    const seed = seedEngagement(g.db, ORIGINAL, "remediated", 1), run = seedRun(g.db, seed);
    const edition = seedReport(g.db, seed, run, { ...run.account, outcome: "exposed" });
    expect(() => g.ledger.recordRemediation({ missionId: MISSION, engagementId: ORIGINAL, runId: seed.runId, reportDigest: edition.reportDigest, owner: "control-owner",
      mitigation: "Reported fix", operator: OPERATOR }, time(40), audit("assessment:remediation-record", MISSION, seed.runId, 40, { reportDigest: edition.reportDigest }))).toThrow("independently established");
  } finally { g.close(); }
});

test("new retest requires same mission, exact parent-report pin, fresh authorization and current plan approval", () => {
  const f = fixture();
  try {
    const source = original(f), remediation = f.ledger.recordRemediation(source.input, time(40), source.remediationAudit);
    const invalidPin = seedEngagement(f.db, "wrong-retest", "remediated", 50, { remediationId: remediation.remediationId, parentRunId: remediation.runId, reportDigest: sha256Digest("other") });
    const input = { missionId: MISSION, remediationId: remediation.remediationId, engagementId: invalidPin.engagement.engagementId,
      engagementDigest: invalidPin.engagement.digest, planDigest: invalidPin.plan.digest, operator: OPERATOR };
    const registerAudit = audit("assessment:retest-register", MISSION, null, 53, { remediationId: remediation.remediationId, engagementDigest: invalidPin.engagement.digest, planDigest: invalidPin.plan.digest });
    expect(() => f.ledger.registerRetest(input, time(53), registerAudit)).toThrow("newly authorized");
    const valid = seedEngagement(f.db, "expired-retest", "remediated", 60, { remediationId: remediation.remediationId, parentRunId: remediation.runId, reportDigest: remediation.reportDigest });
    const validInput = { ...input, engagementId: valid.engagement.engagementId, engagementDigest: valid.engagement.digest, planDigest: valid.plan.digest };
    const validAudit = audit("assessment:retest-register", MISSION, null, 65, { remediationId: remediation.remediationId, engagementDigest: valid.engagement.digest, planDigest: valid.plan.digest });
    expect(() => f.ledger.registerRetest(validInput, time(360), audit("assessment:retest-register", MISSION, null, 360,
      { remediationId: remediation.remediationId, engagementDigest: valid.engagement.digest, planDigest: valid.plan.digest }))).toThrow("newly authorized");
    f.db.run("DELETE FROM assessment_approvals WHERE mission_id=? AND engagement_id=? AND kind='plan'", MISSION, valid.engagement.engagementId);
    expect(() => f.ledger.registerRetest(validInput, time(65), validAudit)).toThrow("plan approval");
    expect(() => f.ledger.registerRetest({ ...validInput, missionId: "foreign-mission" }, time(65),
      audit("assessment:retest-register", "foreign-mission", null, 65, { remediationId: remediation.remediationId, engagementDigest: valid.engagement.digest, planDigest: valid.plan.digest }))).toThrow("remediation record");
    expect(f.ledger.list(MISSION)).toEqual([]);
  } finally { f.close(); }
});


test("a second engagement cannot compete with an active retest and may register after the first reaches terminal state", () => {
  const f = fixture();
  try {
    const { remediation, seed } = linked(f, "initial");
    const second = seedEngagement(f.db, "retest-two", "remediated", 90,
      { remediationId: remediation.remediationId, parentRunId: remediation.runId, reportDigest: remediation.reportDigest });
    const input = { missionId: MISSION, remediationId: remediation.remediationId, engagementId: second.engagement.engagementId,
      engagementDigest: second.engagement.digest, planDigest: second.plan.digest, operator: OPERATOR };
    const secondAudit = audit("assessment:retest-register", MISSION, null, 93,
      { remediationId: remediation.remediationId, engagementDigest: second.engagement.digest, planDigest: second.plan.digest });
    expect(() => f.ledger.registerRetest(input, time(93), secondAudit)).toThrow("already active");
    seedRun(f.db, seed);
    expect(f.ledger.comparison(MISSION, seed.engagement.engagementId)?.status).toBe("persists");
    expect(f.ledger.registerRetest(input, time(93), secondAudit).parentRunId).toBe(remediation.runId);
    seedRun(f.db, second);
    expect(f.ledger.comparison(MISSION, second.engagement.engagementId)?.status).toBe("resolved");
    expect(f.ledger.comparison(MISSION, seed.engagement.engagementId)?.status).toBe("persists");
  } finally { f.close(); }
});
