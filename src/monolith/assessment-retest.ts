import type { Database } from "bun:sqlite";
import { canonicalJson, deriveStableId, hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { engagementHash, engagementId, engagementTime } from "../contracts/engagement.ts";
import { ASSESSMENT_ACCOUNT_SERVICE, parseAccountReadEvidence, parseAccountReadParameters, parseAssessmentAccountGrant, type AssessmentAccountGrant } from "../contracts/assessment-session.ts";
import { accountVisibilityFindingId, assertRemediationDigest, assertRetestDigest, parseAssessmentRemediationInput, parseAssessmentRetestInput,
  type AssessmentRemediationInput, type AssessmentRetestComparison, type AssessmentRetestInput, type AssessmentRetestLink, type RemediationRecord } from "../contracts/assessment-retest.ts";
import type { AuditRecord, EvidenceRecord, IsoTimestamp, Sha256Digest } from "../contracts/types.ts";
import { projectAccountAssessment, type AccountAssessmentProjection, type ProfileEvidenceAttempt, type ProfileAssessmentScope } from "../discovery/assessment-profiles.ts";
import { compareAccountRetest, reviewedAccountFinding } from "../knowledge/assessment-retest.ts";
import type { EngagementApproval, ReviewedWebReport } from "./engagement.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS assessment_remediations (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), remediation_id TEXT NOT NULL,
  engagement_id TEXT NOT NULL, run_id TEXT NOT NULL REFERENCES runs(run_id), report_digest TEXT NOT NULL,
  payload TEXT NOT NULL, PRIMARY KEY(mission_id,remediation_id), UNIQUE(mission_id,run_id,report_digest),
  FOREIGN KEY(mission_id,engagement_id,run_id,report_digest) REFERENCES assessment_reviewed_reports(mission_id,engagement_id,run_id,report_digest)
);
CREATE TABLE IF NOT EXISTS assessment_retests (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL,
  engagement_digest TEXT NOT NULL, plan_digest TEXT NOT NULL, run_id TEXT NOT NULL,
  remediation_id TEXT NOT NULL, original_engagement_id TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(mission_id,engagement_id), UNIQUE(mission_id,run_id),
  FOREIGN KEY(mission_id,remediation_id) REFERENCES assessment_remediations(mission_id,remediation_id),
  FOREIGN KEY(mission_id,engagement_id,engagement_digest) REFERENCES engagement_revisions(mission_id,engagement_id,digest),
  FOREIGN KEY(mission_id,engagement_id,plan_digest) REFERENCES assessment_plan_revisions(mission_id,engagement_id,digest)
);
`;

type PayloadRow = { payload: string };
type RemediationRow = PayloadRow & { mission_id: string; remediation_id: string; engagement_id: string; run_id: string; report_digest: Sha256Digest };
type RetestRow = PayloadRow & { mission_id: string; engagement_id: string; engagement_digest: Sha256Digest; plan_digest: Sha256Digest; run_id: string; remediation_id: string; original_engagement_id: string };
type RunPins = { mission_id: string; run_id: string; parent_run_id: string | null; state: string; pinned_json: string; created_at: IsoTimestamp; updated_at: IsoTimestamp; completed_at: IsoTimestamp | null };
type EngagementPins = {
  missionId: string; engagementId: string; digest: Sha256Digest; recordedAt: IsoTimestamp; operatorIdentity: string;
  assessmentProfile: "account-context-v1"; accountGrant: AssessmentAccountGrant; automation: "phase" | "action";
  authorization: { validFrom: IsoTimestamp; validUntil: IsoTimestamp }; limits: { wallMs: number };
  allowedCapabilities: readonly string[]; retestOf?: { remediationId: string; parentRunId: string; reportDigest: Sha256Digest };
};
type PlanPins = { missionId: string; engagementId: string; engagementDigest: Sha256Digest; digest: Sha256Digest; recordedAt: IsoTimestamp;
  phases: readonly { phaseId: string; capabilities: readonly string[] }[] };
type AccountProof = { engagement: EngagementPins; plan: PlanPins; run: RunPins; projection: AccountAssessmentProjection };

function object(input: unknown, label: string): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(`Missing ${label}.`);
  return input as Record<string, unknown>;
}
function pinPayload(input: unknown, digest: Sha256Digest, label: string): Record<string, unknown> {
  const value = object(input, label);
  const { digest: supplied, ...body } = value;
  if (supplied !== digest || hashCanonicalValue(body) !== digest) throw new Error(`${label} digest mismatch.`);
  return value;
}

/** Uses the same database and immediate transaction boundary as ENG-01–06.
 * Remediation attestations and retest links are append-only. A comparison is
 * derived from immutable terminal evidence, so approving an edition changes
 * neither the comparison nor its original source. */
export class AssessmentRetestLedger {
  constructor(private readonly db: Database, private readonly auditInTransaction: (audit: AuditRecord) => void,
    private readonly replayOnly: (missionId: string) => boolean) {
    this.db.transaction(() => this.db.exec(SCHEMA)).immediate();
  }

  /** Apply all synchronous retest setup writes atomically, including the fresh plan and link. */
  commitCreation<T>(persist: () => T): T { return this.db.transaction(persist).immediate(); }

  remediations(missionId: string, engagementId?: string): readonly RemediationRecord[] {
    const rows = engagementId === undefined ? this.db.query<RemediationRow>("SELECT * FROM assessment_remediations WHERE mission_id=? ORDER BY rowid").all(missionId)
      : this.db.query<RemediationRow>("SELECT * FROM assessment_remediations WHERE mission_id=? AND engagement_id=? ORDER BY rowid").all(missionId, engagementId);
    return rows.map(row => this.readRemediation(row));
  }

  list(missionId: string, originalEngagementId?: string): readonly AssessmentRetestLink[] {
    const rows = originalEngagementId === undefined ? this.db.query<RetestRow>("SELECT * FROM assessment_retests WHERE mission_id=? ORDER BY rowid").all(missionId)
      : this.db.query<RetestRow>("SELECT * FROM assessment_retests WHERE mission_id=? AND original_engagement_id=? ORDER BY rowid").all(missionId, originalEngagementId);
    return rows.map(row => this.readLink(row));
  }

  link(missionId: string, engagementId: string): AssessmentRetestLink | null {
    const row = this.db.query<RetestRow>("SELECT * FROM assessment_retests WHERE mission_id=? AND engagement_id=?").get(missionId, engagementId);
    return row ? this.readLink(row) : null;
  }

  private readRemediation(row: RemediationRow): RemediationRecord {
    const record = JSON.parse(row.payload) as RemediationRecord;
    assertRemediationDigest(record);
    if (record.missionId !== row.mission_id || record.remediationId !== row.remediation_id || record.engagementId !== row.engagement_id ||
        record.runId !== row.run_id || record.reportDigest !== row.report_digest) throw new Error("Remediation storage pin mismatch.");
    return record;
  }
  private readLink(row: RetestRow): AssessmentRetestLink {
    const record = JSON.parse(row.payload) as AssessmentRetestLink;
    assertRetestDigest(record);
    if (record.missionId !== row.mission_id || record.engagementId !== row.engagement_id || record.engagementDigest !== row.engagement_digest ||
        record.planDigest !== row.plan_digest || record.runId !== row.run_id || record.remediationId !== row.remediation_id ||
        record.originalEngagementId !== row.original_engagement_id) throw new Error("Retest storage pin mismatch.");
    return record;
  }
  private remediation(missionId: string, remediationId: string): RemediationRecord {
    const row = this.db.query<RemediationRow>("SELECT * FROM assessment_remediations WHERE mission_id=? AND remediation_id=?").get(missionId, remediationId);
    if (!row) throw new Error("Mission-scoped remediation record is unavailable.");
    const record = this.readRemediation(row);
    if (record.missionId !== missionId || record.remediationId !== remediationId) throw new Error("Remediation scope mismatch.");
    return record;
  }
  private currentDigest(table: "engagement_revisions" | "assessment_plan_revisions", missionId: string, engagementId: string): Sha256Digest | null {
    const row = this.db.query<{ digest: Sha256Digest }>(`SELECT digest FROM ${table} WHERE mission_id=? AND engagement_id=? ORDER BY revision DESC LIMIT 1`).get(missionId, engagementId);
    return row?.digest ?? null;
  }
  private engagement(missionId: string, engagementId: string, digest: Sha256Digest): EngagementPins {
    const row = this.db.query<PayloadRow>("SELECT payload FROM engagement_revisions WHERE mission_id=? AND engagement_id=? AND digest=?").get(missionId, engagementId, digest);
    if (!row) throw new Error("Pinned account engagement is unavailable.");
    const value = pinPayload(JSON.parse(row.payload), digest, "engagement");
    if (value.missionId !== missionId || value.engagementId !== engagementId || value.assessmentProfile !== "account-context-v1" ||
        !Array.isArray(value.allowedCapabilities) || !value.allowedCapabilities.includes("account.read") ||
        (value.automation !== "action" && value.automation !== "phase")) throw new Error("Engagement does not authorize the account assessment method.");
    const grant = parseAssessmentAccountGrant(value.accountGrant);
    const authorization = object(value.authorization, "engagement authorization"), limits = object(value.limits, "engagement limits");
    const validFrom = engagementTime(authorization.validFrom, "authorization activation"), validUntil = engagementTime(authorization.validUntil, "authorization expiry");
    if (validFrom >= validUntil || grant.validFrom < validFrom || grant.validUntil > validUntil ||
        typeof limits.wallMs !== "number" || !Number.isSafeInteger(limits.wallMs) || limits.wallMs <= 0 ||
        typeof value.operatorIdentity !== "string") throw new Error("Invalid account authorization.");
    return value as unknown as EngagementPins;
  }
  private plan(engagement: EngagementPins, digest: Sha256Digest): PlanPins {
    const row = this.db.query<PayloadRow>("SELECT payload FROM assessment_plan_revisions WHERE mission_id=? AND engagement_id=? AND digest=?").get(engagement.missionId, engagement.engagementId, digest);
    if (!row) throw new Error("Pinned account assessment plan is unavailable.");
    const value = pinPayload(JSON.parse(row.payload), digest, "plan");
    if (value.missionId !== engagement.missionId || value.engagementId !== engagement.engagementId || value.engagementDigest !== engagement.digest ||
        !Array.isArray(value.phases) || !value.phases.some(phase => Array.isArray(phase?.capabilities) && phase.capabilities.includes("account.read"))) throw new Error("Plan does not authorize the account assessment method.");
    return value as unknown as PlanPins;
  }
  private run(missionId: string, runId: string): RunPins | null {
    return this.db.query<RunPins>("SELECT mission_id,run_id,parent_run_id,state,pinned_json,created_at,updated_at,completed_at FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
  }
  private matchesRun(run: RunPins, engagement: EngagementPins, plan: PlanPins, parentRunId?: string): boolean {
    return run.run_id === deriveStableId("engrun", [engagement.missionId, engagement.engagementId, plan.digest]) && run.mission_id === engagement.missionId &&
      (parentRunId === undefined || run.parent_run_id === parentRunId) &&
      JSON.parse(run.pinned_json).effectiveSettingsHash === hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest });
  }
  private approvals(engagement: EngagementPins, plan: PlanPins): readonly EngagementApproval[] {
    return this.db.query<PayloadRow & { approval_id: string; kind: string; binding: string; issued_at: string; expires_at: string; used_at: string | null }>(
      "SELECT approval_id,kind,binding,issued_at,expires_at,used_at,payload FROM assessment_approvals WHERE mission_id=? AND engagement_id=? AND plan_digest=?")
      .all(engagement.missionId, engagement.engagementId, plan.digest).map(row => {
        const value = JSON.parse(row.payload) as EngagementApproval;
        if (value.approvalId !== row.approval_id || value.kind !== row.kind || value.binding !== row.binding || value.issuedAt !== row.issued_at || value.expiresAt !== row.expires_at) {
          throw new Error("Approval record pin mismatch.");
        }
        return { ...value, usedAt: row.used_at };
      });
  }
  private validApproval(approval: EngagementApproval, engagement: EngagementPins, plan: PlanPins, at: IsoTimestamp, completion: IsoTimestamp): boolean {
    return approval.missionId === engagement.missionId && approval.engagementId === engagement.engagementId &&
      approval.engagementDigest === engagement.digest && approval.planDigest === plan.digest && approval.operatorIdentity === engagement.operatorIdentity &&
      approval.issuedAt >= plan.recordedAt && approval.issuedAt >= engagement.authorization.validFrom && approval.issuedAt <= at &&
      approval.expiresAt > completion && approval.expiresAt <= engagement.authorization.validUntil;
  }
  private evidence(missionId: string, runId: string, evidenceId: string): EvidenceRecord | null {
    const row = this.db.query<{ run_id: string; evidence_id: string; content_hash: Sha256Digest; byte_length: number; raw_content: string; provenance_json: string;
      artifact_kind: string; media_type: string; basis: EvidenceRecord["basis"]; synthetic: number; trust_class: EvidenceRecord["trustClass"] }>(
      `SELECT e.* FROM evidence_records e JOIN evidence_run_links l ON e.mission_id=l.mission_id AND e.evidence_id=l.evidence_id AND e.run_id=l.run_id
      WHERE e.mission_id=? AND e.run_id=? AND e.evidence_id=?`).get(missionId, runId, evidenceId);
    if (!row) return null;
    return { missionId, runId: row.run_id, evidenceId: row.evidence_id, artifactKind: row.artifact_kind, mediaType: row.media_type, basis: row.basis,
      synthetic: row.synthetic === 1, trustClass: row.trust_class, contentHash: row.content_hash, byteLength: row.byte_length, rawContent: row.raw_content,
      provenance: JSON.parse(row.provenance_json) };
  }
  private auditMatches(missionId: string, runId: string, action: string, decidedAt: IsoTimestamp, metadata: Readonly<Record<string, string>>): boolean {
    return this.db.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_log WHERE mission_id=? AND run_id=? AND action=? AND decision='allow' AND decided_at=?")
      .all(missionId, runId, action, decidedAt).some(row => {
        const value = JSON.parse(row.metadata_json);
        return Object.entries(metadata).every(([key, expected]) => value[key] === expected);
      });
  }

  /** Reconstruct the authorized account acquisitions, including their committed
   * plan and action/phase approvals at execution time. The shared DISCOVERY
   * verifier owns the semantic interpretation of closed sanitized receipts. */
  private accountProof(engagement: EngagementPins, plan: PlanPins, run: RunPins): AccountProof {
    if (!this.matchesRun(run, engagement, plan) || run.state !== "completed" || !run.completed_at) throw new Error("Account run has not completed with the pinned plan.");
    const scope: ProfileAssessmentScope = { missionId: engagement.missionId, engagementId: engagement.engagementId,
      engagementDigest: engagement.digest, planDigest: plan.digest, runId: run.run_id };
    const approvals = this.approvals(engagement, plan);
    const rows = this.db.query<PayloadRow & { action_id: string; action_digest: Sha256Digest; phase_id: string; plan_digest: Sha256Digest; reserved_bytes: number }>(
      "SELECT action_id,action_digest,phase_id,plan_digest,reserved_bytes,payload FROM assessment_actions WHERE mission_id=? AND engagement_id=? AND run_id=? ORDER BY rowid")
      .all(scope.missionId, scope.engagementId, scope.runId);
    const attempts: ProfileEvidenceAttempt[] = [];
    for (const row of rows) {
      const receipt = JSON.parse(row.payload), action = object(receipt.action, "assessment action");
      if (action.capabilityId !== "account.read") continue;
      const params = parseAccountReadParameters(action.parameters);
      const phase = plan.phases.find(item => item.phaseId === action.phaseId && item.capabilities.includes("account.read"));
      const reservedAt = engagementTime(receipt.reservedAt, "account reservation"), completedAt = engagementTime(receipt.completedAt, "account completion");
      const digest = engagementHash(receipt.actionDigest, "account action digest"), actionId = engagementId(action.actionId, "account action ID");
      if (receipt.status !== "succeeded" || !phase || actionId !== row.action_id || digest !== row.action_digest || action.phaseId !== row.phase_id ||
          action.planDigest !== row.plan_digest || receipt.reservedBytes !== row.reserved_bytes || action.missionId !== scope.missionId || action.runId !== scope.runId || action.engagementDigest !== scope.engagementDigest ||
          action.planDigest !== scope.planDigest || action.capabilityVersion !== "1" || action.actorRole !== "hal" || hashCanonicalValue(action) !== digest ||
          params.grantDigest !== engagement.accountGrant.digest || reservedAt < run.created_at || reservedAt < engagement.accountGrant.validFrom ||
          completedAt < reservedAt || completedAt >= engagement.accountGrant.validUntil || completedAt > run.completed_at ||
          Date.parse(completedAt) - Date.parse(run.created_at) >= engagement.limits.wallMs || !Number.isSafeInteger(receipt.reservedBytes) || receipt.reservedBytes <= 0) {
        throw new Error("Account acquisition has no exact successful authorized reservation.");
      }
      const kind = engagement.automation;
      const binding = kind === "action" ? digest : hashCanonicalValue({ planDigest: plan.digest, phase });
      if (!approvals.some(item => item.kind === "plan" && item.binding === plan.digest && item.usedAt === null && this.validApproval(item, engagement, plan, reservedAt, completedAt)) ||
          !approvals.some(item => item.approvalId === receipt.approvalId && item.kind === kind && item.binding === binding &&
            (kind === "action" ? item.usedAt === reservedAt : item.usedAt === null) && this.validApproval(item, engagement, plan, reservedAt, completedAt)) ||
          !this.auditMatches(scope.missionId, scope.runId, "assessment:account.read", reservedAt, { actionDigest: digest, engagementDigest: engagement.digest, planDigest: plan.digest })) {
        throw new Error("Account acquisition approval or CHANDRA decision is unavailable.");
      }
      const evidence = this.evidence(scope.missionId, scope.runId, engagementId(receipt.evidenceId, "account evidence ID"));
      if (!evidence || evidence.byteLength > receipt.reservedBytes || evidence.byteLength !== new TextEncoder().encode(evidence.rawContent).length ||
          evidence.contentHash !== sha256Digest(evidence.rawContent) || evidence.provenance.ingestedAt !== completedAt) throw new Error("Account acquisition evidence is stale or unavailable.");
      const observation = parseAccountReadEvidence(JSON.parse(evidence.rawContent));
      if (observation.grantDigest !== engagement.accountGrant.digest || observation.serviceId !== ASSESSMENT_ACCOUNT_SERVICE || observation.context !== params.context ||
          (observation.context === "reader" && (!observation.sessionExpiresAt || observation.sessionExpiresAt > engagement.accountGrant.validUntil || observation.sessionExpiresAt <= reservedAt || observation.sessionExpiresAt <= completedAt))) {
        throw new Error("Account session evidence does not match the authorized identity and expiry.");
      }
      attempts.push({ actionId, actionDigest: digest, status: "succeeded", evidence, parameters: params });
    }
    const projection = projectAccountAssessment(engagement.accountGrant, scope, attempts);
    return { engagement, plan, run, projection };
  }

  private original(input: Pick<AssessmentRemediationInput, "missionId" | "engagementId" | "runId" | "reportDigest">): { edition: ReviewedWebReport; proof: AccountProof; evidence: RemediationRecord["originalEvidence"] } {
    const row = this.db.query<PayloadRow>("SELECT payload FROM assessment_reviewed_reports WHERE mission_id=? AND engagement_id=? AND run_id=? AND report_digest=?")
      .get(input.missionId, input.engagementId, input.runId, input.reportDigest);
    if (!row) throw new Error("Exact original reviewed report is required.");
    const edition = JSON.parse(row.payload) as ReviewedWebReport;
    const report = pinPayload(edition.report, input.reportDigest, "original reviewed report");
    if (edition.missionId !== input.missionId || edition.engagementId !== input.engagementId || edition.runId !== input.runId || edition.reportDigest !== input.reportDigest ||
        report.schemaVersion !== "web-report-v1" || report.missionId !== input.missionId || report.engagementId !== input.engagementId || report.runId !== input.runId || report.runState !== "completed") {
      throw new Error("Original report is not an exact completed mission edition.");
    }
    const engagement = this.engagement(input.missionId, input.engagementId, engagementHash(report.engagementDigest, "original engagement"));
    const plan = this.plan(engagement, engagementHash(report.planDigest, "original plan"));
    const run = this.run(input.missionId, input.runId);
    if (!run || run.updated_at !== report.runUpdatedAt || edition.reviewer !== engagement.operatorIdentity ||
        edition.reviewedAt < run.updated_at || !this.auditMatches(input.missionId, input.runId, "assessment:web-report-review", edition.reviewedAt, { reportDigest: input.reportDigest }) ||
        report.runSettingsDigest !== hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest })) throw new Error("Original reviewed report is stale or lacks its approval.");
    const proof = this.accountProof(engagement, plan, run);
    const evidence = reviewedAccountFinding(report.profileAssessment, proof.projection);
    return { edition, proof, evidence };
  }
  private requireAudit(audit: AuditRecord, missionId: string, runId: string | null, action: string, now: IsoTimestamp, metadata: Readonly<Record<string, string>>): void {
    engagementTime(now, "operator confirmation time");
    if (this.replayOnly(missionId) || audit.missionId !== missionId || audit.runId !== runId || audit.action !== action || audit.decision !== "allow" || audit.decidedAt !== now ||
        !Object.entries(metadata).every(([key, value]) => audit.metadata[key] === value)) throw new Error("Exact operator authorization and persistence audit required.");
  }

  recordRemediation(value: AssessmentRemediationInput, now: IsoTimestamp, audit: AuditRecord): RemediationRecord {
    const input = parseAssessmentRemediationInput(value);
    return this.db.transaction(() => {
      this.requireAudit(audit, input.missionId, input.runId, "assessment:remediation-record", now, { reportDigest: input.reportDigest });
      const original = this.original(input), { engagement, plan } = original.proof;
      if (input.operator !== engagement.operatorIdentity || now < original.edition.reviewedAt ||
          this.currentDigest("engagement_revisions", input.missionId, input.engagementId) !== engagement.digest ||
          this.currentDigest("assessment_plan_revisions", input.missionId, input.engagementId) !== plan.digest) throw new Error("Current original reviewed report and exact operator are required.");
      const remediationId = deriveStableId("remediation", [input.missionId, input.runId, input.reportDigest]);
      const existing = this.db.query<RemediationRow>("SELECT * FROM assessment_remediations WHERE mission_id=? AND remediation_id=?").get(input.missionId, remediationId);
      if (existing) {
        const record = this.readRemediation(existing);
        if (record.operator !== input.operator || record.owner !== input.owner || record.mitigation !== input.mitigation || record.dueDate !== input.dueDate) throw new Error("Remediation is immutable; open the recorded attestation.");
        return record;
      }
      const body: Omit<RemediationRecord, "digest"> = { schemaVersion: "assessment-remediation-v1", ...input, remediationId,
        findingId: accountVisibilityFindingId(input.missionId), engagementDigest: engagement.digest, planDigest: plan.digest,
        originalEvidence: original.evidence, method: "account-control-v1", originalOutcome: "exposed", status: "remediation-reported", recordedAt: now };
      const record = { ...body, digest: hashCanonicalValue(body) };
      this.db.run("INSERT INTO assessment_remediations VALUES(?,?,?,?,?,?)", input.missionId, remediationId, input.engagementId, input.runId, input.reportDigest, JSON.stringify(record));
      this.auditInTransaction(audit);
      return record;
    }).immediate();
  }

  registerRetest(value: AssessmentRetestInput, now: IsoTimestamp, audit: AuditRecord): AssessmentRetestLink {
    const input = parseAssessmentRetestInput(value);
    return this.db.transaction(() => {
      this.requireAudit(audit, input.missionId, null, "assessment:retest-register", now, { remediationId: input.remediationId, engagementDigest: input.engagementDigest, planDigest: input.planDigest });
      const remediation = this.remediation(input.missionId, input.remediationId), original = this.original(remediation);
      if (canonicalJson(remediation.originalEvidence) !== canonicalJson(original.evidence) || remediation.engagementDigest !== original.proof.engagement.digest ||
          remediation.planDigest !== original.proof.plan.digest || remediation.operator !== original.proof.engagement.operatorIdentity || input.operator !== remediation.operator ||
          input.engagementId === remediation.engagementId || now < remediation.recordedAt) throw new Error("Retest does not match the confirmed original finding.");
      const engagement = this.engagement(input.missionId, input.engagementId, input.engagementDigest), plan = this.plan(engagement, input.planDigest);
      const grant = engagement.accountGrant, previous = original.proof.engagement.accountGrant;
      if (this.currentDigest("engagement_revisions", input.missionId, input.engagementId) !== engagement.digest ||
          this.currentDigest("assessment_plan_revisions", input.missionId, input.engagementId) !== plan.digest ||
          !engagement.retestOf || canonicalJson(engagement.retestOf) !== canonicalJson({ remediationId: remediation.remediationId, parentRunId: remediation.runId, reportDigest: remediation.reportDigest }) ||
          engagement.operatorIdentity !== input.operator || engagement.recordedAt < remediation.recordedAt || engagement.authorization.validFrom < remediation.recordedAt ||
          plan.recordedAt < engagement.recordedAt || grant.validFrom < remediation.recordedAt || now < grant.validFrom || now >= grant.validUntil ||
          now < engagement.authorization.validFrom || now >= engagement.authorization.validUntil || grant.digest === previous.digest ||
          grant.serviceId !== previous.serviceId || grant.method !== previous.method || grant.identityId !== previous.identityId ||
          !this.approvals(engagement, plan).some(item => item.kind === "plan" && item.binding === plan.digest && item.usedAt === null && this.validApproval(item, engagement, plan, now, now))) {
        throw new Error("Retest requires a newly authorized same-method account engagement and current plan approval.");
      }
      const runId = deriveStableId("engrun", [input.missionId, input.engagementId, input.planDigest]);
      if (this.link(input.missionId, input.engagementId) || this.run(input.missionId, runId)) throw new Error("Retest engagement has already been registered or used.");
      if (this.list(input.missionId).some(item => item.remediationId === remediation.remediationId &&
          !["completed", "partial", "failed", "cancelled"].includes(this.run(input.missionId, item.runId)?.state ?? "pending"))) throw new Error("A retest for this remediation is already active.");
      const body: Omit<AssessmentRetestLink, "digest"> = { schemaVersion: "assessment-retest-link-v1", ...input,
        retestId: deriveStableId("retest", [input.missionId, input.remediationId, input.engagementId, input.planDigest]), runId,
        parentRunId: remediation.runId, originalEngagementId: remediation.engagementId, originalReportDigest: remediation.reportDigest,
        findingId: remediation.findingId, recordedAt: now };
      const link = { ...body, digest: hashCanonicalValue(body) };
      this.db.run("INSERT INTO assessment_retests VALUES(?,?,?,?,?,?,?,?)", input.missionId, input.engagementId, engagement.digest, plan.digest, runId,
        input.remediationId, remediation.engagementId, JSON.stringify(link));
      this.auditInTransaction(audit);
      return link;
    }).immediate();
  }

  comparison(missionId: string, engagementId: string): AssessmentRetestComparison | null {
    const link = this.link(missionId, engagementId);
    if (!link) return null;
    const remediation = this.remediation(missionId, link.remediationId);
    let originalIntact = false;
    try {
      const original = this.original(remediation);
      originalIntact = link.missionId === missionId && link.engagementId === engagementId && link.parentRunId === remediation.runId &&
        link.originalEngagementId === remediation.engagementId && link.originalReportDigest === remediation.reportDigest &&
        link.findingId === remediation.findingId && remediation.engagementDigest === original.proof.engagement.digest &&
        remediation.planDigest === original.proof.plan.digest && canonicalJson(remediation.originalEvidence) === canonicalJson(original.evidence);
    } catch { /* Missing or changed original evidence cannot establish a retest. */ }
    const run = this.run(missionId, link.runId);
    const state = !run || !["completed", "partial", "failed", "cancelled"].includes(run.state) ? "untested" : run.state === "completed" ? "completed" : "incomplete";
    let current: AccountAssessmentProjection | null = null;
    if (state === "completed" && run && originalIntact) {
      try {
        const engagement = this.engagement(missionId, engagementId, link.engagementDigest), plan = this.plan(engagement, link.planDigest);
        if (this.matchesRun(run, engagement, plan, link.parentRunId) && run.created_at >= link.recordedAt && run.created_at >= engagement.authorization.validFrom &&
            run.created_at < engagement.authorization.validUntil && canonicalJson(engagement.retestOf) === canonicalJson({ remediationId: link.remediationId, parentRunId: link.parentRunId, reportDigest: link.originalReportDigest })) {
          current = this.accountProof(engagement, plan, run).projection;
        }
      } catch { /* Incomplete, stale or foreign evidence stays inconclusive. */ }
    }
    return compareAccountRetest(remediation, link, state, originalIntact, current);
  }
}
