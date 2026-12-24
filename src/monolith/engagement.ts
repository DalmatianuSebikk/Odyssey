import { renderReviewedWebReport, type WebReport } from "../views/assessment-report.ts";
import { summaryPdf } from "../views/summary-pdf.ts";
import { profileEvidencePins, profileConclusion, profileReviewMatches, type ProfileAssessment } from "../discovery/assessment-profile-bridge.ts";
import type { Database } from "bun:sqlite";
import { canonicalJson, deriveStableId, hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { assessmentActionDigest, parseAssessmentAction, type AssessmentAction, type WebAssessmentAction } from "../contracts/assessment-action.ts";
import {
  assertPlanWithinEngagement, engagementHash, engagementTime, isWebLaboratory, parseAssessmentPlan, parseEngagementRevision,
  type AssessmentPhase, type AssessmentPlanRevision, type EngagementRevision,
} from "../contracts/engagement.ts";
import {
  FIELD_WEB_EVIDENCE_MAX_BYTES, FIELD_WEB_MAX_ATTEMPTS, FIELD_WEB_PYTHON_MAX_PAYLOAD_BYTES, FIELD_WEB_SERVICE, fieldWebAttemptKey, isFieldWebEvidenceItem, isFieldWebParameters,
  parseFieldWebAcquisition, parseFieldWebParameters, resolveFieldWebTarget,
} from "../contracts/field-web.ts";
import { ASSESSMENT_ACCOUNT_SERVICE, accountCredentialReference, accountReadScopeDigest, parseAccountReadEvidence, type AccountReadEvidence, type AccountReadScope } from "../contracts/assessment-session.ts";
import { CONTROL_EVIDENCE_ARTIFACT_ID, parseControlEvidence } from "../contracts/assessment-profile.ts";
import { OfflineAssessmentLedger } from "./offline-assessment.ts";
import { AssessmentQualificationLedger } from "./assessment-qualification.ts";
import { AssessmentRetestLedger } from "./assessment-retest.ts";
import { parseWebAcquisition, type WebOperation } from "../contracts/web-assessment.ts";
import { resolveWebResource, isWebOperation } from "../contracts/web-scope.ts";
import { assessmentReviewBlocked, projectMission } from "../knowledge/mission-state.ts";
import { currentCognitiveVerification, isCognitiveCapability, parseCognitiveParameters, type AssessmentCognitiveDecision, type AssessmentCognitiveParticipation, type AssessmentCognitiveState, type AssessmentCritique } from "../contracts/assessment-cognition.ts";
import { expectedMcpResult, parseMcpResult, parseMcpExecutionEvidence, parseMcpManifest, type McpAssessmentManifest } from "../contracts/assessment-mcp.ts";
import { parseCommandResult, parseToolManifest, type ToolManifest } from "../contracts/assessment-tool.ts";
import { parseScriptRevision, type ScriptRevision } from "../contracts/assessment-workspace.ts";
import type { HalCapabilityProposal } from "../hal/types.ts";
import type { AuditRecord, ContextProvenanceRecord, EvidenceRecord, IsoTimestamp, Sha256Digest } from "../contracts/types.ts";

export interface EngagementApproval {
  readonly approvalId: string;
  readonly missionId: string;
  readonly engagementId: string;
  readonly engagementDigest: Sha256Digest;
  readonly planDigest: Sha256Digest;
  readonly kind: "plan" | "action" | "phase";
  readonly binding: Sha256Digest;
  readonly operatorIdentity: string;
  readonly issuedAt: IsoTimestamp;
  readonly expiresAt: IsoTimestamp;
  readonly usedAt: IsoTimestamp | null;
}

export interface AssessmentActionReceipt {
  readonly action: AssessmentAction;
  readonly actionDigest: Sha256Digest;
  readonly approvalId: string;
  readonly reservedBytes: number;
  readonly reservedAt: IsoTimestamp;
  readonly status: "reserved" | "succeeded" | "failed" | "outcome-unknown";
  readonly evidenceId: string | null;
  readonly completedAt: IsoTimestamp | null;
  readonly reason: string | null;
}

export interface AssessmentLease {
  readonly generation: number;
  readonly token: string;
  readonly expiresAt: IsoTimestamp;
}

export interface AssessmentStepRecord {
  readonly missionId: string;
  readonly engagementId: string;
  readonly runId: string;
  readonly sequence: number;
  readonly phaseId: string;
  readonly recordedAt: IsoTimestamp;
  readonly status: "thinking" | "proposed" | "awaiting-approval" | "executing" | "completed" | "failed" | "interrupted";
  readonly intent: "continue" | "done" | "seek-review" | null;
  readonly rationale: string | null;
  readonly actorId: string | null;
  readonly proposal: HalCapabilityProposal | null;
  readonly action: AssessmentAction | null;
  readonly finishedAt: IsoTimestamp | null;
  readonly reason: string | null;
  readonly cognitionParticipation?: AssessmentCognitiveParticipation;
  readonly cognitionDecision?: AssessmentCognitiveDecision;
  readonly workspaceResult?: { readonly content: string; readonly byteLength: number; readonly digest: Sha256Digest };
}

export interface AssessmentCriticAttempt {
  readonly attempt: number;
  readonly requestDigest: Sha256Digest;
  readonly status: "pending" | "ok" | "failed" | "interrupted";
  readonly recordedAt: IsoTimestamp;
  readonly completedAt: IsoTimestamp | null;
}

export interface WebCriticReview {
  readonly missionId: string;
  readonly engagementId: string;
  readonly runId: string;
  readonly planDigest: Sha256Digest;
  readonly model: string;
  readonly cognitionParticipation?: AssessmentCognitiveParticipation;
  readonly attempts?: readonly AssessmentCriticAttempt[];
  readonly critique?: AssessmentCritique;
  readonly contextSnapshotId: string;
  readonly evidence: readonly { evidenceId: string; contentHash: Sha256Digest }[];
  readonly status: "reserved" | "reviewed" | "unavailable" | "interrupted";
  readonly recordedAt: IsoTimestamp;
  readonly completedAt: IsoTimestamp | null;
  readonly notes: readonly string[];
  readonly reason: string | null;
}

export interface ReviewedWebReport {
  readonly missionId: string;
  readonly engagementId: string;
  readonly runId: string;
  readonly reportDigest: Sha256Digest;
  readonly reviewer: string;
  readonly reviewedAt: IsoTimestamp;
  readonly report: unknown;
  readonly markdown: string;
  readonly pdf: string;
}

export interface AssessmentConcern {
  readonly concernId: string;
  readonly missionId: string;
  readonly engagementId: string;
  readonly runId: string;
  readonly step: number;
  readonly planDigest: Sha256Digest;
  readonly kind: "approval" | "review" | "error";
  readonly message: string;
  readonly state: "open" | "resolved" | "expired";
  readonly recordedAt: IsoTimestamp;
  readonly resolvedAt: IsoTimestamp | null;
  readonly resolvedBy: string | null;
}

export interface AssessmentToolReview {
  readonly manifest: ToolManifest;
  readonly engagementDigest: Sha256Digest;
  readonly status: "approved" | "revoked";
  readonly review: { readonly operator: string; readonly approvedAt: IsoTimestamp; readonly revokedAt: IsoTimestamp | null };
}

export interface AssessmentMcpReview {
  readonly manifest: McpAssessmentManifest;
  readonly engagementDigest: Sha256Digest;
  readonly status: "approved" | "revoked";
  readonly review: AssessmentToolReview["review"];
}

export interface AssessmentSessionReference {
  readonly scope: AccountReadScope;
  readonly scopeDigest: Sha256Digest;
  readonly grantDigest: Sha256Digest;
  readonly context: "anonymous" | "reader";
  readonly credentialRef: string | null;
  readonly sessionRef: string | null;
  readonly sessionExpiresAt: IsoTimestamp | null;
  readonly recordedAt: IsoTimestamp;
  readonly state: "reserved" | "settled" | "unknown";
  readonly sessionCleanup: AccountReadEvidence["sessionCleanup"];
  readonly vaultCleanup: AccountReadEvidence["vaultCleanup"];
  readonly requests: AccountReadEvidence["requests"] | null;
}

export function assessmentAccountScope(action: AssessmentAction, engagementId: string): AccountReadScope {
  return { missionId: action.missionId, engagementId, engagementDigest: action.engagementDigest, planDigest: action.planDigest,
    runId: action.runId, actionId: action.actionId };
}

type Row = { payload: string };
type ApprovalRow = Row & { used_at: string | null };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS assessment_schema (
  slot INTEGER PRIMARY KEY CHECK(slot=1), version INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS engagement_revisions (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  engagement_id TEXT NOT NULL, revision INTEGER NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(mission_id, engagement_id, revision), UNIQUE(mission_id, engagement_id, digest)
);
CREATE TABLE IF NOT EXISTS assessment_plan_revisions (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  engagement_id TEXT NOT NULL, revision INTEGER NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(mission_id, engagement_id, revision), UNIQUE(mission_id, engagement_id, digest)
);
CREATE TABLE IF NOT EXISTS assessment_approvals (
  approval_id TEXT PRIMARY KEY, mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  engagement_id TEXT NOT NULL, plan_digest TEXT NOT NULL, kind TEXT NOT NULL, binding TEXT NOT NULL,
  issued_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS assessment_approvals_scope
  ON assessment_approvals(mission_id, engagement_id, plan_digest, kind, binding);
CREATE TABLE IF NOT EXISTS assessment_actions (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(run_id), action_id TEXT NOT NULL, plan_digest TEXT NOT NULL,
  phase_id TEXT NOT NULL, action_digest TEXT NOT NULL, reserved_bytes INTEGER NOT NULL,
  payload TEXT NOT NULL, PRIMARY KEY(mission_id, action_id)
);
CREATE INDEX IF NOT EXISTS assessment_action_scope ON assessment_actions(mission_id, engagement_id, plan_digest, phase_id);
CREATE TABLE IF NOT EXISTS assessment_worker_records (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL,
  environment_digest TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(mission_id,engagement_id)
);
CREATE TABLE IF NOT EXISTS assessment_tool_reviews (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL,
  engagement_digest TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(mission_id,engagement_id,engagement_digest)
);
CREATE TABLE IF NOT EXISTS assessment_mcp_reviews (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL,
  engagement_digest TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(mission_id,engagement_id,engagement_digest)
);
CREATE TABLE IF NOT EXISTS assessment_account_revocations (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL, engagement_digest TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(mission_id,engagement_id,engagement_digest)
);
CREATE TABLE IF NOT EXISTS assessment_session_refs (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL, action_id TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(mission_id,action_id), FOREIGN KEY(mission_id,action_id) REFERENCES assessment_actions(mission_id,action_id)
);
CREATE TABLE IF NOT EXISTS assessment_loop_state (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(run_id), plan_digest TEXT NOT NULL, generation INTEGER NOT NULL,
  lease_token TEXT, lease_until TEXT, PRIMARY KEY(mission_id,run_id)
);
CREATE TABLE IF NOT EXISTS assessment_steps (
  mission_id TEXT NOT NULL, run_id TEXT NOT NULL, sequence INTEGER NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(mission_id,run_id,sequence), FOREIGN KEY(mission_id,run_id) REFERENCES assessment_loop_state(mission_id,run_id)
);
CREATE TABLE IF NOT EXISTS assessment_concerns (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL,
  concern_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(mission_id,concern_id)
);
CREATE TABLE IF NOT EXISTS assessment_web_critic (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), run_id TEXT NOT NULL REFERENCES runs(run_id),
  payload TEXT NOT NULL, PRIMARY KEY(mission_id,run_id)
);
CREATE TABLE IF NOT EXISTS assessment_reviewed_reports (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(run_id), report_digest TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(mission_id,engagement_id,run_id,report_digest)
);
CREATE TABLE IF NOT EXISTS assessment_script_revisions (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id), engagement_id TEXT NOT NULL,
  script_id TEXT NOT NULL, revision INTEGER NOT NULL, digest TEXT NOT NULL, plan_digest TEXT NOT NULL,
  phase_id TEXT NOT NULL, byte_length INTEGER NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(mission_id, engagement_id, script_id, revision)
);
`;

/** Refuse an incompatible assessment store before any schema mutation. */
export function assertAssessmentFormat(db: Database): void {
  if (!db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='assessment_schema'").get()) return;
  const format = db.query<{ version: number }>("SELECT version FROM assessment_schema WHERE slot=1").get();
  if (!format || ![1, 2, 3, 4, 5, 6, 7].includes(format.version)) throw new Error("Unsupported assessment database format.");
}

/** Scoped assessment ledger on MONOLITH's existing SQLite connection. */
function exportDigest({ reportDigest, reviewer, reviewedAt, markdown, pdf }: ReviewedWebReport) {
  return hashCanonicalValue({ renderer: "web-report-v1", reportDigest, reviewer, reviewedAt, markdown, pdf });
}

export class EngagementLedger {
  readonly retests: AssessmentRetestLedger;
  readonly qualifications: AssessmentQualificationLedger;
  readonly offline: OfflineAssessmentLedger;
  constructor(private readonly db: Database, private readonly auditInTransaction: (audit: AuditRecord) => void,
    private readonly replayOnly: (missionId: string) => boolean,
    private readonly missionSource: (missionId: string) => Parameters<typeof projectMission>[0] | null) {
    db.transaction(() => {
      db.exec("CREATE TABLE IF NOT EXISTS assessment_schema (slot INTEGER PRIMARY KEY CHECK(slot=1), version INTEGER NOT NULL)");
      const format = db.query<{ version: number }>("SELECT version FROM assessment_schema WHERE slot=1").get();
      if (format && ![1, 2, 3, 4, 5, 6, 7].includes(format.version)) throw new Error("Unsupported assessment database format.");
      db.exec(SCHEMA);
      if (!format) db.run("INSERT INTO assessment_schema(slot,version) VALUES(1,7)");
      else if (format.version < 7) db.run("UPDATE assessment_schema SET version=7 WHERE slot=1");
    }).immediate();
    this.retests = new AssessmentRetestLedger(db, auditInTransaction, replayOnly);
    this.qualifications = new AssessmentQualificationLedger(db);
    this.offline = new OfflineAssessmentLedger(db, this.qualifications);
  }

  accountRevocation(missionId: string, engagementId: string): { grantDigest: Sha256Digest; operator: string; revokedAt: IsoTimestamp } | null {
    const engagement = this.currentEngagement(missionId, engagementId);
    if (!engagement?.accountGrant) return null;
    const row = this.db.query<Row>("SELECT payload FROM assessment_account_revocations WHERE mission_id=? AND engagement_id=? AND engagement_digest=?")
      .get(missionId, engagementId, engagement.digest);
    return row ? JSON.parse(row.payload) : null;
  }

  revokeAccount(missionId: string, engagementId: string, grantDigest: Sha256Digest, operator: string, now: IsoTimestamp, audit: AuditRecord): void {
    this.db.transaction(() => {
      const engagement = this.currentEngagement(missionId, engagementId);
      if (!engagement?.accountGrant || this.replayOnly(missionId) || engagement.accountGrant.digest !== grantDigest || engagement.operatorIdentity !== operator ||
          audit.missionId !== missionId || audit.action !== "assessment:account-revoke" || audit.decision !== "allow" || audit.decidedAt !== now ||
          audit.metadata.grantDigest !== grantDigest || this.accountRevocation(missionId, engagementId)) throw new Error("Current exact account grant and operator required.");
      this.db.run("INSERT INTO assessment_account_revocations VALUES(?,?,?,?)", missionId, engagementId, engagement.digest, JSON.stringify({ grantDigest, operator, revokedAt: now }));
      this.auditInTransaction(audit);
    }).immediate();
  }

  sessionReferences(missionId: string, engagementId: string): readonly AssessmentSessionReference[] {
    return this.db.query<Row>("SELECT payload FROM assessment_session_refs WHERE mission_id=? AND engagement_id=? ORDER BY rowid").all(missionId, engagementId)
      .map(row => JSON.parse(row.payload) as AssessmentSessionReference);
  }

  private sessionReference(missionId: string, actionId: string): AssessmentSessionReference | null {
    const row = this.db.query<Row>("SELECT payload FROM assessment_session_refs WHERE mission_id=? AND action_id=?").get(missionId, actionId);
    return row ? JSON.parse(row.payload) as AssessmentSessionReference : null;
  }

  private updateSession(reference: AssessmentSessionReference) {
    this.db.run("UPDATE assessment_session_refs SET payload=? WHERE mission_id=? AND action_id=?", JSON.stringify(reference), reference.scope.missionId, reference.scope.actionId);
  }

  /** A scheduler-owned run must still have its exact approved plan and operating window. */
  schedulerDispatchAllowed(missionId: string, engagementId: string, runId: string, token: string, now: IsoTimestamp): boolean {
    try {
      if (this.replayOnly(missionId) || !this.ownsLease(missionId, runId, token, now)) return false;
      const loop = this.loop(missionId, runId)!;
      const { engagement, plan } = this.currentPins(missionId, engagementId, loop.plan_digest as Sha256Digest);
      const run = this.db.query<{ state: string; created_at: string; cancellation_requested_at: string | null; pinned_json: string }>(
        "SELECT state,created_at,cancellation_requested_at,pinned_json FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      return loop.engagement_id === engagementId && !!run && run.state === "running" && !run.cancellation_requested_at &&
        now >= engagement.authorization.validFrom && now < engagement.authorization.validUntil && now >= run.created_at &&
        Date.parse(now) - Date.parse(run.created_at) < engagement.limits.wallMs &&
        JSON.parse(run.pinned_json).effectiveSettingsHash === hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest }) &&
        !!this.activeApproval(missionId, engagementId, plan.digest, "plan", plan.digest, now) &&
        (!engagement.mcpManifestDigest || this.mcpReview(missionId, engagementId)?.status === "approved") &&
        (!engagement.accountGrant || (!this.accountRevocation(missionId, engagementId) && now >= engagement.accountGrant.validFrom && now < engagement.accountGrant.validUntil));
    } catch { return false; }
  }

  /** Recheck a durable reserved action immediately before physical dispatch and during execution. */
  actionDispatchAllowed(missionId: string, engagementId: string, actionId: string, token: string, now: IsoTimestamp): boolean {
    try {
      const receipt = this.listActions(missionId, engagementId).find(item => item.action.actionId === actionId);
      if (!receipt || receipt.status !== "reserved" || !this.schedulerDispatchAllowed(missionId, engagementId, receipt.action.runId, token, now)) return false;
      const { engagement, plan } = this.currentPins(missionId, engagementId, receipt.action.planDigest);
      this.assertActionScope(receipt.action, engagement, plan);
      const grant = this.db.query<{ expires_at: string }>("SELECT expires_at FROM assessment_approvals WHERE approval_id=? AND mission_id=? AND engagement_id=? AND plan_digest=?").get(receipt.approvalId, missionId, engagementId, plan.digest);
      return !!grant && now >= receipt.reservedAt && now < grant.expires_at &&
        (receipt.action.capabilityId !== "python.run" || engagement.profile !== "laboratory-terminal" || this.toolReview(missionId, engagementId)?.status === "approved") &&
        (receipt.action.capabilityId !== "account.read" || (!!engagement.accountGrant && now >= engagement.accountGrant.validFrom && now < engagement.accountGrant.validUntil));
    } catch { return false; }
  }

  accountDispatchAllowed(missionId: string, engagementId: string, actionId: string, token: string, now: IsoTimestamp): boolean {
    const receipt = this.listActions(missionId, engagementId).find(item => item.action.actionId === actionId);
    return receipt?.action.capabilityId === "account.read" && this.actionDispatchAllowed(missionId, engagementId, actionId, token, now);
  }

  /** Count each actual transport reservation, including the local model inventory check. The audit survives interruption. */
  reserveProviderAttempt(input: { missionId: string; engagementId: string; runId: string; token: string; consumer: "hal" | "sal"; operation: string; model: string; now: IsoTimestamp; audit: AuditRecord }): boolean {
    const { missionId, engagementId, runId, token, consumer, operation, model, now, audit } = input;
    return this.db.transaction(() => {
      if (!this.schedulerDispatchAllowed(missionId, engagementId, runId, token, now) || audit.decision !== "allow" || audit.missionId !== missionId || audit.runId !== runId) return false;
      const loop = this.loop(missionId, runId)!;
      const { engagement, plan } = this.currentPins(missionId, engagementId, loop.plan_digest as Sha256Digest);
      const modelOperation = consumer === "hal" ? "hal.assessment-step" : engagement.cognitiveMode ? "sal.assessment-critique" : "hal.domain-reasoning";
      // The configured provider of a field survey has no installed-weights inventory and no weights pin; the
      // revision itself (ADR 0085) authorizes its model, so each step reserves exactly one inference request.
      const configured = consumer === "hal" && engagement.providerData === "configured-provider";
      if (configured ? operation !== modelOperation :
        model !== (consumer === "hal" ? engagement.localModel : engagement.localReviewer) ||
          !(operation === modelOperation || operation === "assessment-local-model-inventory")) return false;
      const used = this.db.query<{ count: number }>("SELECT COUNT(*) AS count FROM audit_log WHERE mission_id=? AND run_id=? AND action='assessment:provider.reserve' AND decision='allow'").get(missionId, runId)!.count;
      // Each HAL step can consume at most one inventory and one inference request. SAL permits up to three attempts for ENG-07.
      const limit = configured ? engagement.limits.steps : 2 * (engagement.limits.steps + (engagement.localReviewer ? engagement.assessmentProfile ? 3 : 1 : 0));
      if (used >= limit) return false;
      if (operation === modelOperation && !configured) {
        const last = this.db.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_log WHERE mission_id=? AND run_id=? AND action='assessment:provider.reserve' AND decision='allow' AND json_extract(metadata_json,'$.consumer')=? ORDER BY CAST(json_extract(metadata_json,'$.attempt') AS INTEGER) DESC LIMIT 1").get(missionId, runId, consumer);
        const inventory = last ? JSON.parse(last.metadata_json) : null;
        if (!inventory || inventory.operation !== "assessment-local-model-inventory" || inventory.leaseGeneration !== loop.generation ||
            !this.db.query("SELECT 1 FROM audit_log WHERE mission_id=? AND run_id=? AND action='assessment:provider.model-pin' AND decision='allow' AND json_extract(metadata_json,'$.consumer')=? AND json_extract(metadata_json,'$.attempt')=?").get(missionId, runId, consumer, inventory.attempt)) return false;
      }
      this.auditInTransaction({ ...audit, auditId: deriveStableId("aud", [missionId, runId, "provider-reservation", used + 1]),
        action: "assessment:provider.reserve", reasonCode: "assessment-provider-reserved", reason: "One scoped physical provider request reserved before dispatch; unused response accounting remains unknown.",
        decidedAt: now, metadata: { planDigest: plan.digest, consumer, operation, model, attempt: used + 1, limit, leaseGeneration: loop.generation } });
      return true;
    }).immediate();
  }

  /** Pin model weights on the first successful local inventory before evidence is sent. */
  pinProviderModel(input: { missionId: string; engagementId: string; runId: string; token: string; consumer: "hal" | "sal"; model: string; digest: string; now: IsoTimestamp }): boolean {
    const { missionId, engagementId, runId, token, consumer, model, digest, now } = input;
    return this.db.transaction(() => {
      if (!/^[a-f0-9]{64}$/.test(digest) || !this.schedulerDispatchAllowed(missionId, engagementId, runId, token, now)) return false;
      const loop = this.loop(missionId, runId)!;
      const { engagement, plan } = this.currentPins(missionId, engagementId, loop.plan_digest as Sha256Digest);
      if (model !== (consumer === "hal" ? engagement.localModel : engagement.localReviewer)) return false;
      const last = this.db.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_log WHERE mission_id=? AND run_id=? AND action='assessment:provider.reserve' AND decision='allow' AND json_extract(metadata_json,'$.consumer')=? ORDER BY CAST(json_extract(metadata_json,'$.attempt') AS INTEGER) DESC LIMIT 1").get(missionId, runId, consumer);
      const inventory = last ? JSON.parse(last.metadata_json) : null;
      if (!inventory || inventory.operation !== "assessment-local-model-inventory" || inventory.leaseGeneration !== loop.generation) return false;
      const prior = this.db.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_log WHERE mission_id=? AND run_id=? AND action='assessment:provider.model-pin' AND decision='allow' AND json_extract(metadata_json,'$.consumer')=? LIMIT 1").get(missionId, runId, consumer);
      if (prior && (JSON.parse(prior.metadata_json).digest !== digest || JSON.parse(prior.metadata_json).model !== model)) return false;
      const auditId = deriveStableId("aud", [missionId, runId, consumer, "provider-model-pin", inventory.attempt]);
      if (this.db.query("SELECT 1 FROM audit_log WHERE audit_id=?").get(auditId)) return true;
      this.auditInTransaction({ auditId, missionId, runId, category: "validation",
        action: "assessment:provider.model-pin", decision: "allow", reasonCode: "assessment-local-model-pinned", reason: "Local model inventory reported the pinned weights digest for this assessment consumer.",
        decidedAt: now, metadata: { consumer, model, digest, planDigest: plan.digest, attempt: inventory.attempt } });
      return true;
    }).immediate();
  }

  recordAccountRecovery(missionId: string, engagementId: string, actionId: string): void {
    this.db.transaction(() => {
      const receipt = this.listActions(missionId, engagementId).find(item => item.action.actionId === actionId);
      const reference = this.sessionReference(missionId, actionId);
      if (!receipt || receipt.action.capabilityId !== "account.read" || !["outcome-unknown", "failed"].includes(receipt.status) || !reference || reference.scope.engagementId !== engagementId) return;
      this.updateSession({ ...reference, state: "unknown", vaultCleanup: reference.context === "reader" ? "verified" : "not-required" });
      this.db.run("UPDATE assessment_actions SET payload=? WHERE mission_id=? AND action_id=?",
        JSON.stringify({ ...receipt, reason: "Interrupted account outcome remains unknown; scoped vault cleanup verified; logout confirmation remains as recorded." }), missionId, actionId);
    }).immediate();
  }

  toolReview(missionId: string, engagementId: string): AssessmentToolReview | null {
    const engagement = this.currentEngagement(missionId, engagementId);
    if (!engagement) return null;
    const row = this.db.query<Row>("SELECT payload FROM assessment_tool_reviews WHERE mission_id=? AND engagement_id=? AND engagement_digest=?")
      .get(missionId, engagementId, engagement.digest);
    if (!row) return null;
    const review = JSON.parse(row.payload) as AssessmentToolReview;
    return { ...review, manifest: parseToolManifest(review.manifest) };
  }

  reviewTool(missionId: string, engagementId: string, input: unknown, operator: string, now: IsoTimestamp, audit: AuditRecord): void {
    const manifest = parseToolManifest(input);
    this.db.transaction(() => {
      const engagement = this.currentEngagement(missionId, engagementId);
      const worker = this.workerQualification(missionId, engagementId) as { imageId?: string; environmentDigest?: string } | null;
      if (!engagement || this.replayOnly(missionId) || engagement.profile !== "laboratory-terminal" || engagement.operatorIdentity !== operator ||
          engagement.toolManifestDigest !== manifest.digest || engagement.workerEnvironmentDigest !== manifest.environmentDigest ||
          worker?.imageId !== manifest.imageId || worker.environmentDigest !== manifest.environmentDigest ||
          now < engagement.authorization.validFrom || now >= engagement.authorization.validUntil ||
          audit.decision !== "allow" || audit.missionId !== missionId || audit.action !== "assessment:tool-review" ||
          audit.decidedAt !== now || audit.metadata.manifestDigest !== manifest.digest) throw new Error("Current matching tool review authorization required.");
      const record: AssessmentToolReview = { manifest, engagementDigest: engagement.digest, status: "approved",
        review: { operator, approvedAt: now, revokedAt: null } };
      this.db.run("INSERT INTO assessment_tool_reviews VALUES(?,?,?,?)", missionId, engagementId, engagement.digest, JSON.stringify(record));
      this.auditInTransaction(audit);
    }).immediate();
  }

  revokeTool(missionId: string, engagementId: string, digest: Sha256Digest, operator: string, now: IsoTimestamp, audit: AuditRecord): void {
    this.db.transaction(() => {
      const record = this.toolReview(missionId, engagementId);
      if (!record || this.replayOnly(missionId) || record.status !== "approved" || record.manifest.digest !== digest ||
          record.review.operator !== operator || audit.decision !== "allow" || audit.missionId !== missionId ||
          audit.action !== "assessment:tool-revoke" || audit.decidedAt !== now || audit.metadata.manifestDigest !== digest) throw new Error("Current exact reviewed tool required.");
      const revoked: AssessmentToolReview = { ...record, status: "revoked", review: { ...record.review, revokedAt: now } };
      this.db.run("UPDATE assessment_tool_reviews SET payload=? WHERE mission_id=? AND engagement_id=? AND engagement_digest=?",
        JSON.stringify(revoked), missionId, engagementId, record.engagementDigest);
      this.auditInTransaction(audit);
    }).immediate();
  }

  mcpReview(missionId: string, engagementId: string): AssessmentMcpReview | null {
    const engagement = this.currentEngagement(missionId, engagementId);
    if (!engagement) return null;
    const row = this.db.query<Row>("SELECT payload FROM assessment_mcp_reviews WHERE mission_id=? AND engagement_id=? AND engagement_digest=?")
      .get(missionId, engagementId, engagement.digest);
    if (!row) return null;
    const review = JSON.parse(row.payload) as AssessmentMcpReview;
    return { ...review, manifest: parseMcpManifest(review.manifest) };
  }

  reviewMcp(missionId: string, engagementId: string, input: unknown, operator: string, now: IsoTimestamp, audit: AuditRecord): void {
    const manifest = parseMcpManifest(input);
    this.db.transaction(() => {
      const engagement = this.currentEngagement(missionId, engagementId);
      const worker = this.workerQualification(missionId, engagementId) as { imageId?: string; environmentDigest?: string; runtimeDigest?: string; pythonVersion?: string } | null;
      if (!engagement || this.replayOnly(missionId) || !engagement.cognitiveMode || engagement.operatorIdentity !== operator ||
          engagement.mcpManifestDigest !== manifest.digest || engagement.workerEnvironmentDigest !== manifest.environmentDigest ||
          worker?.imageId !== manifest.imageId || worker.environmentDigest !== manifest.environmentDigest ||
          worker.runtimeDigest !== manifest.runtimeDigest || worker.pythonVersion !== manifest.interpreterVersion ||
          now < engagement.authorization.validFrom || now >= engagement.authorization.validUntil ||
          audit.decision !== "allow" || audit.missionId !== missionId || audit.action !== "assessment:mcp-review" ||
          audit.decidedAt !== now || audit.metadata.manifestDigest !== manifest.digest) throw new Error("Current matching MCP review authorization required.");
      const record: AssessmentMcpReview = { manifest, engagementDigest: engagement.digest, status: "approved",
        review: { operator, approvedAt: now, revokedAt: null } };
      this.db.run("INSERT INTO assessment_mcp_reviews VALUES(?,?,?,?)", missionId, engagementId, engagement.digest, JSON.stringify(record));
      this.auditInTransaction(audit);
    }).immediate();
  }

  revokeMcp(missionId: string, engagementId: string, digest: Sha256Digest, operator: string, now: IsoTimestamp, audit: AuditRecord): void {
    this.db.transaction(() => {
      const record = this.mcpReview(missionId, engagementId);
      if (!record || this.replayOnly(missionId) || record.status !== "approved" || record.manifest.digest !== digest ||
          record.review.operator !== operator || audit.decision !== "allow" || audit.missionId !== missionId ||
          audit.action !== "assessment:mcp-revoke" || audit.decidedAt !== now || audit.metadata.manifestDigest !== digest) throw new Error("Current exact reviewed MCP manifest required.");
      const revoked: AssessmentMcpReview = { ...record, status: "revoked", review: { ...record.review, revokedAt: now } };
      this.db.run("UPDATE assessment_mcp_reviews SET payload=? WHERE mission_id=? AND engagement_id=? AND engagement_digest=?",
        JSON.stringify(revoked), missionId, engagementId, record.engagementDigest);
      this.auditInTransaction(audit);
    }).immediate();
  }

  recordWorkerQualification(missionId: string, engagementId: string, qualification: {
    readonly environmentDigest: Sha256Digest; readonly imageId: Sha256Digest;
  }): void {
    this.db.transaction(() => {
      const current = this.currentEngagement(missionId, engagementId);
      if (!current || this.replayOnly(missionId) || current.workerEnvironmentDigest !== qualification.environmentDigest) {
        throw new Error("Worker qualification does not match the engagement.");
      }
      this.db.run("INSERT INTO assessment_worker_records VALUES(?,?,?,?)", missionId, engagementId,
        qualification.environmentDigest, JSON.stringify(qualification));
    }).immediate();
  }

  workerQualification(missionId: string, engagementId: string): unknown {
    const row = this.db.query<Row>("SELECT payload FROM assessment_worker_records WHERE mission_id=? AND engagement_id=?")
      .get(missionId, engagementId);
    return row ? JSON.parse(row.payload) : null;
  }

  hasEngagement(missionId: string): boolean {
    return this.db.query<{ present: number }>("SELECT 1 AS present FROM engagement_revisions WHERE mission_id=? LIMIT 1").get(missionId) !== null;
  }

  /** The data flow each engagement of a mission is pinned to; mission chat follows it (ADR 0085, ADR 0091). */
  missionEngagementProviderData(missionId: string): readonly ("local-only" | "configured-provider")[] {
    return this.db.query<Row>("SELECT payload FROM engagement_revisions e WHERE mission_id=? AND revision=(SELECT MAX(revision) FROM engagement_revisions x WHERE x.mission_id=e.mission_id AND x.engagement_id=e.engagement_id)")
      .all(missionId).map(row => parseEngagementRevision(JSON.parse(row.payload)).providerData);
  }

  currentEngagement(missionId: string, engagementId: string): EngagementRevision | null {
    const row = this.db.query<Row>("SELECT payload FROM engagement_revisions WHERE mission_id=? AND engagement_id=? ORDER BY revision DESC LIMIT 1").get(missionId, engagementId);
    return row ? parseEngagementRevision(JSON.parse(row.payload)) : null;
  }

  listEngagementRevisions(missionId: string, engagementId: string): readonly EngagementRevision[] {
    return this.db.query<Row>("SELECT payload FROM engagement_revisions WHERE mission_id=? AND engagement_id=? ORDER BY revision")
      .all(missionId, engagementId).map(row => parseEngagementRevision(JSON.parse(row.payload)));
  }

  appendEngagement(input: unknown): EngagementRevision {
    const revision = parseEngagementRevision(input);
    return this.db.transaction(() => {
      if (this.replayOnly(revision.missionId)) throw new Error("Frozen replay.");
      const current = this.currentEngagement(revision.missionId, revision.engagementId);
      if (revision.revision !== (current?.revision ?? 0) + 1 || revision.previousDigest !== (current?.digest ?? null)) {
        throw new Error("Stale or nonsequential engagement revision.");
      }
      this.db.run("INSERT INTO engagement_revisions VALUES(?,?,?,?,?)", revision.missionId, revision.engagementId,
        revision.revision, revision.digest, JSON.stringify(revision));
      return revision;
    }).immediate();
  }

  currentPlan(missionId: string, engagementId: string): AssessmentPlanRevision | null {
    const row = this.db.query<Row>("SELECT payload FROM assessment_plan_revisions WHERE mission_id=? AND engagement_id=? ORDER BY revision DESC LIMIT 1").get(missionId, engagementId);
    return row ? parseAssessmentPlan(JSON.parse(row.payload)) : null;
  }

  appendPlan(input: unknown): AssessmentPlanRevision {
    const plan = parseAssessmentPlan(input);
    return this.db.transaction(() => {
      if (this.replayOnly(plan.missionId)) throw new Error("Frozen replay.");
      const engagement = this.currentEngagement(plan.missionId, plan.engagementId);
      if (!engagement) throw new Error("Unknown engagement.");
      assertPlanWithinEngagement(plan, engagement);
      const current = this.currentPlan(plan.missionId, plan.engagementId);
      if (plan.revision !== (current?.revision ?? 0) + 1 || plan.previousDigest !== (current?.digest ?? null) ||
          (current && plan.planId !== current.planId)) throw new Error("Stale or nonsequential plan revision.");
      this.db.run("INSERT INTO assessment_plan_revisions VALUES(?,?,?,?,?)", plan.missionId, plan.engagementId,
        plan.revision, plan.digest, JSON.stringify(plan));
      return plan;
    }).immediate();
  }

  private currentPins(missionId: string, engagementId: string, planDigest: Sha256Digest) {
    if (this.replayOnly(missionId)) throw new Error("Frozen replay.");
    const engagement = this.currentEngagement(missionId, engagementId);
    const plan = this.currentPlan(missionId, engagementId);
    if (!engagement || !plan || plan.digest !== planDigest || plan.engagementDigest !== engagement.digest) {
      throw new Error("Stale or unavailable engagement and plan.");
    }
    return { engagement, plan };
  }

  private assertActionScope(action: AssessmentAction, engagement: EngagementRevision, plan: AssessmentPlanRevision) {
    const phase = plan.phases.find(item => item.phaseId === action.phaseId);
    if (action.missionId !== engagement.missionId || action.engagementDigest !== engagement.digest ||
        action.planDigest !== plan.digest || !phase?.capabilities.includes(action.capabilityId)) {
      throw new Error("Action does not match the current engagement envelope.");
    }
    if (action.capabilityId === "account.read") {
      const grant = engagement.accountGrant;
      if (engagement.profileRoleGrants?.hal !== "read" || engagement.assessmentProfile !== "account-context-v1" || action.actorRole !== "hal" || !grant || action.parameters.grantDigest !== grant.digest ||
          action.parameters.serviceId !== grant.serviceId || action.parameters.method !== grant.method || this.accountRevocation(engagement.missionId, engagement.engagementId))
        throw new Error("Account grant is unavailable, revoked or mismatched.");
    } else if (action.capabilityId === "control.inspect") {
      if (engagement.profileRoleGrants?.hal !== "read" || engagement.assessmentProfile !== "control-evidence-v1" || action.actorRole !== "hal" || action.parameters.contentHash !== engagement.controlArtifactDigest)
        throw new Error("Control-evidence artifact is outside the authorized assessment.");
    } else if (action.capabilityId === "mcp.invoke") {
      const review = this.mcpReview(engagement.missionId, engagement.engagementId);
      const pin = action.parameters;
      if (!engagement.cognitiveMode || action.actorRole !== "hal" || engagement.mcpRoleGrants?.hal !== "invoke-and-read" ||
          review?.status !== "approved" || review.manifest.digest !== pin.manifestDigest || engagement.mcpManifestDigest !== pin.manifestDigest ||
          review.manifest.environmentDigest !== pin.environmentDigest || engagement.workerEnvironmentDigest !== pin.environmentDigest)
        throw new Error("Reviewed MCP is unavailable or its pins or role grant have changed.");
    } else if (action.capabilityId === "command.run") {
      const review = this.toolReview(engagement.missionId, engagement.engagementId);
      const pin = action.parameters;
      if (engagement.profile !== "laboratory-terminal" || review?.status !== "approved" ||
          review.manifest.digest !== pin.manifestDigest || engagement.toolManifestDigest !== pin.manifestDigest ||
          review.manifest.environmentDigest !== pin.environmentDigest || engagement.workerEnvironmentDigest !== pin.environmentDigest)
        throw new Error("Reviewed command is unavailable or its pins have changed.");
    } else if (action.capabilityId === "shell.run") {
      // One shell line, admitted only by a started survey inside its pinned worker (ADR 0093).
      if (engagement.profile !== "field-web" || action.actorRole !== "hal" || !engagement.workerEnvironmentDigest ||
          action.parameters.environmentDigest !== engagement.workerEnvironmentDigest)
        throw new Error("Shell execution is outside the authorized survey.");
    } else if (action.capabilityId !== "python.run") {
      const pin = action.parameters;
      if (isWebOperation(action.capabilityId) && isFieldWebParameters(pin)) {
        if (engagement.profile !== "field-web" || !engagement.fieldScope || !resolveFieldWebTarget(engagement.fieldScope, pin, action.capabilityId)) throw new Error("Field web target is outside the current engagement envelope.");
      } else if (isWebOperation(action.capabilityId) && (!isWebLaboratory(engagement.profile) || !resolveWebResource(pin.fixtureId, pin.contentHash, action.capabilityId))) throw new Error("Web resource is outside the current engagement envelope.");
      if (!phase.fixtureIds.includes(pin.fixtureId) ||
          !engagement.fixtures.some(f => f.fixtureId === pin.fixtureId && f.contentHash === pin.contentHash)) {
        throw new Error("Fixture is outside the current engagement envelope.");
      }
    } else {
      const pin = action.parameters;
      const script = this.listScriptRevisions(engagement.missionId, engagement.engagementId, pin.scriptId).at(-1);
      if (engagement.profile === "laboratory-fixture" || !engagement.workerEnvironmentDigest ||
          pin.environmentDigest !== engagement.workerEnvironmentDigest || !script || script.digest !== pin.scriptDigest ||
          script.runId !== action.runId || script.phaseId !== action.phaseId || script.engagementDigest !== engagement.digest ||
          script.planDigest !== plan.digest) throw new Error("Script revision or worker is outside the authorized envelope.");
    }
    return phase;
  }

  requireActionApproval(missionId: string, engagementId: string, action: AssessmentAction, now: IsoTimestamp): boolean {
    const { engagement, plan } = this.currentPins(missionId, engagementId, action.planDigest);
    const phase = this.assertActionScope(action, engagement, plan);
    const kind = engagement.automation;
    const binding = kind === "action" ? assessmentActionDigest(action) : hashCanonicalValue({ planDigest: plan.digest, phase });
    return this.activeApproval(missionId, engagementId, plan.digest, kind, binding, now) !== null;
  }

  private assertBudget(engagement: EngagementRevision, plan: AssessmentPlanRevision, phase: AssessmentPhase, bytes: number): void {
    const totals = this.db.query<{ count: number; bytes: number }>(`
      SELECT COUNT(*) AS count,COALESCE(SUM(bytes),0) AS bytes FROM (
        SELECT reserved_bytes AS bytes FROM assessment_actions WHERE mission_id=? AND engagement_id=?
        UNION ALL SELECT byte_length AS bytes FROM assessment_script_revisions WHERE mission_id=? AND engagement_id=?
      )`).get(engagement.missionId, engagement.engagementId, engagement.missionId, engagement.engagementId)!;
    const projected = this.db.query<{ count: number; bytes: number }>(`SELECT COUNT(*) AS count, COALESCE(SUM(COALESCE(json_extract(s.payload,'$.workspaceResult.byteLength'),length(CAST(json_extract(s.payload,'$.cognitionDecision') AS BLOB)),0)),0) AS bytes
      FROM assessment_steps s JOIN assessment_loop_state l ON l.mission_id=s.mission_id AND l.run_id=s.run_id
      WHERE l.mission_id=? AND l.engagement_id=? AND (json_type(s.payload,'$.workspaceResult')='object' OR json_type(s.payload,'$.cognitionDecision')='object')`).get(engagement.missionId, engagement.engagementId)!;
    const projectedPhase = this.db.query<{ count: number }>(`SELECT COUNT(*) AS count
      FROM assessment_steps s JOIN assessment_loop_state l ON l.mission_id=s.mission_id AND l.run_id=s.run_id
      WHERE l.mission_id=? AND l.engagement_id=? AND l.plan_digest=? AND json_extract(s.payload,'$.phaseId')=? AND (json_type(s.payload,'$.workspaceResult')='object' OR json_type(s.payload,'$.cognitionDecision')='object')`).get(engagement.missionId, engagement.engagementId, plan.digest, phase.phaseId)!.count;
    const phaseCount = this.db.query<{ count: number }>(`
      SELECT COUNT(*) AS count FROM (
        SELECT action_id AS item FROM assessment_actions WHERE mission_id=? AND engagement_id=? AND plan_digest=? AND phase_id=?
        UNION ALL SELECT script_id AS item FROM assessment_script_revisions WHERE mission_id=? AND engagement_id=? AND plan_digest=? AND phase_id=?
      )`).get(engagement.missionId, engagement.engagementId, plan.digest, phase.phaseId,
        engagement.missionId, engagement.engagementId, plan.digest, phase.phaseId)!.count;
    if (totals.count + projected.count >= engagement.limits.actions || totals.bytes + projected.bytes + bytes > engagement.limits.bytes ||
        phaseCount + projectedPhase >= phase.maxActions || totals.count + projected.count >= engagement.limits.steps) {
      throw new Error("Assessment resource budget exhausted.");
    }
  }

  private addApproval(engagement: EngagementRevision, plan: AssessmentPlanRevision, kind: EngagementApproval["kind"],
    binding: Sha256Digest, operatorIdentity: string, issuedAt: IsoTimestamp, expiresAt: IsoTimestamp): EngagementApproval {
    engagementTime(issuedAt, "approval issue");
    engagementTime(expiresAt, "approval expiry");
    if (operatorIdentity !== engagement.operatorIdentity || issuedAt < engagement.authorization.validFrom ||
        expiresAt > engagement.authorization.validUntil || expiresAt <= issuedAt || issuedAt < plan.recordedAt) {
      throw new Error("Operator identity or approval window does not match authorization.");
    }
    const approval: EngagementApproval = {
      approvalId: deriveStableId("approval", [engagement.missionId, engagement.engagementId, plan.digest, kind, binding, issuedAt]),
      missionId: engagement.missionId, engagementId: engagement.engagementId, engagementDigest: engagement.digest,
      planDigest: plan.digest, kind, binding, operatorIdentity, issuedAt, expiresAt, usedAt: null,
    };
    this.db.run("INSERT INTO assessment_approvals VALUES(?,?,?,?,?,?,?,?,NULL,?)", approval.approvalId, approval.missionId,
      approval.engagementId, approval.planDigest, kind, binding, issuedAt, expiresAt, JSON.stringify(approval));
    return approval;
  }

  private activeApproval(missionId: string, engagementId: string, planDigest: Sha256Digest, kind: EngagementApproval["kind"],
    binding: Sha256Digest, now: IsoTimestamp): EngagementApproval | null {
    const row = this.db.query<ApprovalRow>(`SELECT payload,used_at FROM assessment_approvals WHERE mission_id=? AND engagement_id=?
      AND plan_digest=? AND kind=? AND binding=? AND issued_at<=? AND expires_at>? AND used_at IS NULL
      ORDER BY issued_at DESC LIMIT 1`).get(missionId, engagementId, planDigest, kind, binding, now, now);
    return row ? { ...JSON.parse(row.payload) as EngagementApproval, usedAt: row.used_at } : null;
  }

  requireApprovedPlan(missionId: string, engagementId: string, planDigest: Sha256Digest, now: IsoTimestamp): void {
    this.currentPins(missionId, engagementId, planDigest);
    if (!this.activeApproval(missionId, engagementId, planDigest, "plan", planDigest, now)) {
      throw new Error("Current plan approval required.");
    }
  }

  approvePlan(missionId: string, engagementId: string, planDigest: Sha256Digest, operator: string,
    issuedAt: IsoTimestamp, expiresAt: IsoTimestamp): EngagementApproval {
    return this.db.transaction(() => {
      const { engagement, plan } = this.currentPins(missionId, engagementId, planDigest);
      return this.addApproval(engagement, plan, "plan", plan.digest, operator, issuedAt, expiresAt);
    }).immediate();
  }

  approveAction(missionId: string, engagementId: string, input: unknown, operator: string,
    issuedAt: IsoTimestamp, expiresAt: IsoTimestamp): EngagementApproval {
    const action = parseAssessmentAction(input);
    return this.db.transaction(() => {
      const { engagement, plan } = this.currentPins(missionId, engagementId, action.planDigest);
      this.assertActionScope(action, engagement, plan);
      if (engagement.automation !== "action" || !this.activeApproval(missionId, engagementId, plan.digest, "plan", plan.digest, issuedAt)) {
        throw new Error("Current plan approval and exact-action mode are required.");
      }
      return this.addApproval(engagement, plan, "action", assessmentActionDigest(action), operator, issuedAt, expiresAt);
    }).immediate();
  }

  approvePhase(missionId: string, engagementId: string, planDigest: Sha256Digest, phaseId: string, operator: string,
    issuedAt: IsoTimestamp, expiresAt: IsoTimestamp): EngagementApproval {
    return this.db.transaction(() => {
      const { engagement, plan } = this.currentPins(missionId, engagementId, planDigest);
      const phase = plan.phases.find(item => item.phaseId === phaseId);
      if (!phase || engagement.automation !== "phase" ||
          !this.activeApproval(missionId, engagementId, plan.digest, "plan", plan.digest, issuedAt)) {
        throw new Error("Current plan approval and phase mode are required.");
      }
      return this.addApproval(engagement, plan, "phase", hashCanonicalValue({ planDigest, phase }), operator, issuedAt, expiresAt);
    }).immediate();
  }

  listApprovals(missionId: string, engagementId: string): readonly EngagementApproval[] {
    return this.db.query<ApprovalRow>("SELECT payload,used_at FROM assessment_approvals WHERE mission_id=? AND engagement_id=? ORDER BY rowid")
      .all(missionId, engagementId).map(row => ({ ...JSON.parse(row.payload) as EngagementApproval, usedAt: row.used_at }));
  }

  listActions(missionId: string, engagementId: string): readonly AssessmentActionReceipt[] {
    return this.db.query<Row>("SELECT payload FROM assessment_actions WHERE mission_id=? AND engagement_id=? ORDER BY rowid")
      .all(missionId, engagementId).map(row => JSON.parse(row.payload) as AssessmentActionReceipt);
  }

  reserveAction(missionId: string, engagementId: string, input: unknown,
    decision: { readonly allowed: boolean; readonly audit: AuditRecord }, bytes: number, now: IsoTimestamp, leaseToken?: string): AssessmentActionReceipt {
    const action = parseAssessmentAction(input);
    const actionDigest = assessmentActionDigest(action);
    engagementTime(now, "reservation time");
    if (!decision.allowed || decision.audit.decision !== "allow" || decision.audit.missionId !== missionId ||
        decision.audit.runId !== action.runId || decision.audit.decidedAt !== now ||
        decision.audit.metadata.actionDigest !== actionDigest || decision.audit.metadata.engagementDigest !== action.engagementDigest ||
        decision.audit.metadata.planDigest !== action.planDigest || decision.audit.action !== "assessment:" + action.capabilityId) {
      throw new Error("Current matching CHANDRA decision required.");
    }
    if (!Number.isSafeInteger(bytes) || bytes < 1) throw new Error("Invalid byte reservation.");
    return this.db.transaction(() => {
      const { engagement, plan } = this.currentPins(missionId, engagementId, action.planDigest);
      const phase = this.assertActionScope(action, engagement, plan);
      this.requireLease(action.missionId, action.runId, leaseToken, now);
      if (action.capabilityId !== "python.run" && action.capabilityId !== "command.run" && action.capabilityId !== "shell.run" && action.capabilityId !== "mcp.invoke" && action.capabilityId !== "account.read" && action.capabilityId !== "control.inspect" && isWebOperation(action.capabilityId)) {
        if (!this.loop(action.missionId, action.runId)) throw new Error("Web acquisition requires a durable scheduler lease.");
        const pin = action.parameters;
        const webReceipt = (receipt: AssessmentActionReceipt) => receipt.action.capabilityId !== "python.run" && receipt.action.capabilityId !== "command.run" &&
          receipt.action.capabilityId !== "shell.run" &&
          receipt.action.capabilityId !== "mcp.invoke" && receipt.action.capabilityId !== "account.read" && receipt.action.capabilityId !== "control.inspect" && isWebOperation(receipt.action.capabilityId);
        const laboratoryWebReceipt = (receipt: AssessmentActionReceipt): receipt is AssessmentActionReceipt & { readonly action: WebAssessmentAction } =>
          webReceipt(receipt) && !isFieldWebParameters(receipt.action.parameters);
        const prior = this.listActions(missionId, engagementId).filter(receipt => receipt.action.runId === action.runId && receipt.action.planDigest === plan.digest);
        if (isFieldWebParameters(pin)) {
          // One charge per physical request: every derived evidence record has the same bounded size.
          if (bytes !== FIELD_WEB_EVIDENCE_MAX_BYTES) throw new Error("Field web actions reserve exactly the field evidence budget.");
          // The exact request: a form submitted with other field values is a different request (ADR 0090).
          const attempts = prior.filter(receipt => webReceipt(receipt) && isFieldWebParameters(receipt.action.parameters) && receipt.action.parameters.fixtureId === pin.fixtureId &&
            fieldWebAttemptKey(receipt.action.parameters) === fieldWebAttemptKey(pin));
          // An acquired target is never requested again; a failed one may be retried within the attempt bound.
          if (attempts.some(receipt => receipt.status === "succeeded")) throw new Error("Field web target has already been acquired in this run.");
          if (attempts.length >= FIELD_WEB_MAX_ATTEMPTS) throw new Error(`Field web target has already been attempted ${FIELD_WEB_MAX_ATTEMPTS} times in this run.`);
        } else {
          if (prior.some(receipt => laboratoryWebReceipt(receipt) && receipt.action.parameters.fixtureId === pin.fixtureId)) {
            throw new Error("Web resource has already been attempted in this run.");
          }
          if (action.capabilityId !== "web.fetch") {
            const root = prior.find(receipt => receipt.action.capabilityId === "web.fetch" && receipt.action.parameters.fixtureId === "web-root" && receipt.status === "succeeded");
            const evidence = root?.evidenceId ? this.db.query<{ raw_content: string; synthetic: number }>(`SELECT e.raw_content,e.synthetic FROM evidence_records e JOIN evidence_run_links l ON l.mission_id=e.mission_id AND l.evidence_id=e.evidence_id WHERE e.mission_id=? AND l.run_id=? AND e.evidence_id=?`).get(missionId, action.runId, root.evidenceId) : null;
            if (!evidence || evidence.synthetic !== 1 || !parseWebAcquisition(JSON.parse(evidence.raw_content)).discovered.includes(pin.fixtureId)) throw new Error("Web child lacks a committed in-scope discovery receipt.");
          }
        }
      }
      if (action.capabilityId === "account.read" || action.capabilityId === "control.inspect") {
        if (!this.loop(action.missionId, action.runId) || bytes < 16384) throw new Error("Profile read requires a bounded reservation and durable scheduler lease.");
        const prior = this.listActions(missionId, engagementId).filter(item => item.action.runId === action.runId && item.action.phaseId === phase.phaseId);
        if (action.capabilityId === "account.read") {
          const context = action.parameters.context;
          if (!engagement.accountGrant || now < engagement.accountGrant.validFrom || now >= engagement.accountGrant.validUntil ||
              prior.some(item => item.action.capabilityId === "account.read" && item.action.parameters.context === context) ||
              (context === "reader" && !prior.some(item => item.action.capabilityId === "account.read" && item.action.parameters.context === "anonymous" && item.status === "succeeded")))
            throw new Error("Account context is expired, already attempted, or lacks the anonymous baseline.");
        } else if (prior.some(item => item.action.capabilityId === "control.inspect")) throw new Error("The approved control artifact has already been attempted.");
      }
      if (action.capabilityId === "command.run") {
        if (!this.loop(action.missionId, action.runId)) throw new Error("Command execution requires a durable scheduler lease.");
        if (bytes < action.parameters.maxOutputBytes * 6 + 4096) throw new Error("Command reservation does not cover bounded output and provenance.");
        const prior = this.listActions(missionId, engagementId).filter(receipt => receipt.action.runId === action.runId && receipt.action.phaseId === phase.phaseId);
        if (prior.some(receipt => receipt.action.capabilityId === "command.run")) throw new Error("A reviewed command has already been attempted in this phase.");
        const expected = this.webInputPins(missionId, engagementId, action.runId, phase);
        if (hashCanonicalValue(expected) !== hashCanonicalValue(action.parameters.inputs)) throw new Error("Command inputs must match successful owned web acquisitions in approved order.");
      }
      if (action.capabilityId === "shell.run") {
        if (!this.loop(action.missionId, action.runId)) throw new Error("Shell execution requires a durable scheduler lease.");
        if (bytes < 4096) throw new Error("Shell reservation does not cover bounded output and provenance.");
        // The same line may run twice in a survey: a later observation can deserve the same command (ADR 0093).
        const attempts = this.listActions(missionId, engagementId).filter(receipt => receipt.action.runId === action.runId &&
          receipt.action.capabilityId === "shell.run" && receipt.action.parameters.command === action.parameters.command);
        if (attempts.length >= FIELD_WEB_MAX_ATTEMPTS) throw new Error(`This command has already been attempted ${FIELD_WEB_MAX_ATTEMPTS} times in this run.`);
      }
      if (action.capabilityId === "mcp.invoke") {
        if (!this.loop(action.missionId, action.runId)) throw new Error("MCP invocation requires a durable scheduler lease.");
        if (bytes < action.parameters.maxOutputBytes * 6 + 4096) throw new Error("MCP reservation does not cover bounded output and provenance.");
        const prior = this.listActions(missionId, engagementId).filter(receipt => receipt.action.runId === action.runId && receipt.action.phaseId === phase.phaseId);
        if (prior.some(receipt => receipt.action.capabilityId === "mcp.invoke")) throw new Error("A reviewed MCP invocation has already been attempted in this phase.");
        if (hashCanonicalValue(this.webInputPins(missionId, engagementId, action.runId, phase)) !== hashCanonicalValue(action.parameters.inputs))
          throw new Error("MCP inputs must match successful owned web acquisitions in approved order.");
        this.verifiedCommandPin(missionId, engagementId, action.runId, phase);
      }
      if (action.capabilityId === "python.run") {
        if (engagement.profile === "laboratory-terminal" && this.toolReview(missionId, engagementId)?.status !== "approved")
          throw new Error("The terminal tool review has been revoked.");
        if (!this.loop(action.missionId, action.runId)) throw new Error("Python execution requires a durable scheduler lease.");
        const pin = action.parameters;
        const scripts = this.listScripts(missionId, engagementId);
        const selected = scripts.find(script => script.digest === pin.scriptDigest)!;
        if (engagement.profile === "laboratory-terminal" && hashCanonicalValue(selected.inputs) !== hashCanonicalValue([this.verifiedCommandPin(missionId, engagementId, action.runId, phase)]))
          throw new Error("Python input no longer matches the verified command artifact.");
        const fingerprint = (script: ScriptRevision) => hashCanonicalValue({
          sourceDigest: script.sourceDigest, inputs: script.inputs, environmentDigest: pin.environmentDigest,
        });
        const identical = this.listActions(missionId, engagementId).filter(receipt => {
          if (receipt.action.runId !== action.runId || receipt.action.capabilityId !== "python.run") return false;
          const previousDigest = receipt.action.parameters.scriptDigest;
          const prior = scripts.find(script => script.digest === previousDigest);
          return prior && fingerprint(prior) === fingerprint(selected);
        });
        // A started survey may run the same analysis twice: later observations can deserve the same program (ADR 0091).
        const allowed = engagement.profile === "field-web" ? FIELD_WEB_MAX_ATTEMPTS : 1;
        if (identical.length >= allowed) throw new Error("This source and evidence input combination has already been attempted.");

      }
      const run = this.db.query<{ state: string; created_at: string; cancellation_requested_at: string | null; pinned_json: string }>(
        "SELECT state,created_at,cancellation_requested_at,pinned_json FROM runs WHERE mission_id=? AND run_id=?").get(missionId, action.runId);
      if (!run || run.state !== "running" || run.cancellation_requested_at !== null ||
          now < engagement.authorization.validFrom || now >= engagement.authorization.validUntil ||
          now < run.created_at || Date.parse(now) - Date.parse(run.created_at) >= engagement.limits.wallMs ||
          JSON.parse(run.pinned_json).effectiveSettingsHash !== hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest })) throw new Error("Run is not eligible for execution.");
      if (!this.activeApproval(missionId, engagementId, plan.digest, "plan", plan.digest, now)) {
        throw new Error("Current plan approval required.");
      }
      const kind = engagement.automation;
      const binding = kind === "action" ? actionDigest : hashCanonicalValue({ planDigest: plan.digest, phase });
      const grant = this.activeApproval(missionId, engagementId, plan.digest, kind, binding, now);
      if (!grant) throw new Error("Current action or phase approval required.");
      this.assertBudget(engagement, plan, phase, bytes);
      const receipt: AssessmentActionReceipt = { action, actionDigest, approvalId: grant.approvalId, reservedBytes: bytes,
        reservedAt: now, status: "reserved", evidenceId: null, completedAt: null, reason: null };
      this.db.run("INSERT INTO assessment_actions VALUES(?,?,?,?,?,?,?,?,?)", missionId, engagementId, action.runId,
        action.actionId, plan.digest, phase.phaseId, actionDigest, bytes, JSON.stringify(receipt));
      if (action.capabilityId === "account.read") {
        const scope = assessmentAccountScope(action, engagementId), reader = action.parameters.context === "reader";
        const reference: AssessmentSessionReference = { scope, scopeDigest: accountReadScopeDigest(scope), grantDigest: action.parameters.grantDigest,
          context: action.parameters.context, credentialRef: reader ? accountCredentialReference(scope) : null, sessionRef: null, sessionExpiresAt: null,
          recordedAt: now, state: "reserved", sessionCleanup: reader ? "unknown" : "not-required", vaultCleanup: reader ? "unknown" : "not-required", requests: null };
        this.db.run("INSERT INTO assessment_session_refs VALUES(?,?,?,?)", missionId, engagementId, action.actionId, JSON.stringify(reference));
      }
      if (kind === "action") this.db.run("UPDATE assessment_approvals SET used_at=? WHERE approval_id=? AND used_at IS NULL", now, grant.approvalId);
      this.auditInTransaction(decision.audit);
      return receipt;
    }).immediate();
  }

  commitFixtureEvidence(missionId: string, engagementId: string, actionId: string, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, leaseToken?: string): AssessmentActionReceipt {
    return this.commitActionEvidence(missionId, engagementId, actionId, evidence, now, persistEvidence, "fixture.fetch", "succeeded", leaseToken);
  }

  commitWebEvidence(missionId: string, engagementId: string, actionId: string, operation: WebOperation, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, leaseToken: string): AssessmentActionReceipt {
    const result = parseWebAcquisition(JSON.parse(evidence.rawContent));
    return this.commitActionEvidence(missionId, engagementId, actionId, evidence, now, persistEvidence, operation,
      result.outcome === "observed" ? "succeeded" : "failed", leaseToken);
  }

  commitFieldWebEvidence(missionId: string, engagementId: string, actionId: string, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, leaseToken: string): AssessmentActionReceipt {
    const result = parseFieldWebAcquisition(JSON.parse(evidence.rawContent));
    return this.commitActionEvidence(missionId, engagementId, actionId, evidence, now, persistEvidence, result.operation,
      result.outcome === "observed" ? "succeeded" : "failed", leaseToken);
  }

  commitPythonEvidence(missionId: string, engagementId: string, actionId: string, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, success: boolean, leaseToken?: string): AssessmentActionReceipt {
    return this.commitActionEvidence(missionId, engagementId, actionId, evidence, now, persistEvidence, "python.run", success ? "succeeded" : "failed", leaseToken);
  }

  commitShellEvidence(missionId: string, engagementId: string, actionId: string, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, success: boolean, leaseToken?: string): AssessmentActionReceipt {
    return this.commitActionEvidence(missionId, engagementId, actionId, evidence, now, persistEvidence, "shell.run", success ? "succeeded" : "failed", leaseToken);
  }

  commitCommandEvidence(missionId: string, engagementId: string, actionId: string, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, leaseToken: string): AssessmentActionReceipt {
    const result = parseCommandResult(JSON.parse(evidence.rawContent));
    return this.commitActionEvidence(missionId, engagementId, actionId, evidence, now, persistEvidence, "command.run",
      result.status === "succeeded" ? "succeeded" : "failed", leaseToken);
  }

  commitMcpEvidence(missionId: string, engagementId: string, actionId: string, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, leaseToken: string): AssessmentActionReceipt {
    const result = parseMcpExecutionEvidence(JSON.parse(evidence.rawContent));
    return this.commitActionEvidence(missionId, engagementId, actionId, evidence, now, persistEvidence, "mcp.invoke",
      result.status === "succeeded" ? "succeeded" : "failed", leaseToken);
  }

  commitAccountEvidence(missionId: string, engagementId: string, actionId: string, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, leaseToken: string): AssessmentActionReceipt {
    const result = parseAccountReadEvidence(JSON.parse(evidence.rawContent));
    return this.commitActionEvidence(missionId, engagementId, actionId, evidence, now, persistEvidence, "account.read", result.outcome === "observed" ? "succeeded" : "failed", leaseToken);
  }

  commitControlEvidence(missionId: string, engagementId: string, actionId: string, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, leaseToken: string): AssessmentActionReceipt {
    parseControlEvidence(JSON.parse(evidence.rawContent));
    return this.commitActionEvidence(missionId, engagementId, actionId, evidence, now, persistEvidence, "control.inspect", "succeeded", leaseToken);
  }

  private commitActionEvidence(missionId: string, engagementId: string, actionId: string, evidence: EvidenceRecord,
    now: IsoTimestamp, persistEvidence: (record: EvidenceRecord) => EvidenceRecord, expected: AssessmentAction["capabilityId"],
    status: "succeeded" | "failed", leaseToken?: string): AssessmentActionReceipt {
    engagementTime(now, "completion time");
    const result = this.db.transaction(() => {
      const row = this.db.query<Row>("SELECT payload FROM assessment_actions WHERE mission_id=? AND engagement_id=? AND action_id=?")
        .get(missionId, engagementId, actionId);
      const receipt = row ? JSON.parse(row.payload) as AssessmentActionReceipt : null;
      if (!receipt || receipt.status !== "reserved" || receipt.action.capabilityId !== expected) throw new Error("No matching reserved action.");
      this.requireLease(missionId, receipt.action.runId, leaseToken, now);
      const engagement = this.currentEngagement(missionId, engagementId);
      const plan = this.currentPlan(missionId, engagementId);
      const run = this.db.query<{ state: string; created_at: string; cancellation_requested_at: string | null }>(
        "SELECT state,created_at,cancellation_requested_at FROM runs WHERE mission_id=? AND run_id=?")
        .get(missionId, receipt.action.runId);
      const grant = this.db.query<{ expires_at: string }>(`SELECT expires_at FROM assessment_approvals
        WHERE approval_id=? AND mission_id=? AND engagement_id=? AND plan_digest=?`)
        .get(receipt.approvalId, missionId, engagementId, receipt.action.planDigest);
      // Lifecycle cleanup can be retained even if observation delivery has been revoked.
      // Record only the closed nonsecret lifecycle fields, never protected visibility.
      if (receipt.action.capabilityId === "account.read") {
        const account = parseAccountReadEvidence(JSON.parse(evidence.rawContent));
        const reference = this.sessionReference(missionId, actionId);
        if (!reference || account.scopeDigest !== reference.scopeDigest || account.grantDigest !== receipt.action.parameters.grantDigest ||
            account.context !== receipt.action.parameters.context || (account.sessionExpiresAt && (account.sessionExpiresAt <= receipt.reservedAt || !engagement?.accountGrant || account.sessionExpiresAt > engagement.accountGrant.validUntil || (account.outcome === "observed" && now >= account.sessionExpiresAt)))) throw new Error("Account session result does not match the reserved scope.");
        this.updateSession({ ...reference, sessionRef: account.sessionRef, sessionExpiresAt: account.sessionExpiresAt, requests: account.requests,
          sessionCleanup: account.sessionCleanup, vaultCleanup: account.vaultCleanup, state: "settled" });
      }
      const current = engagement && plan && engagement.digest === receipt.action.engagementDigest &&
        plan.digest === receipt.action.planDigest && plan.engagementDigest === engagement.digest;
      const eligible = !this.replayOnly(missionId) && current && run && run.state === "running" && run.cancellation_requested_at === null &&
        now >= receipt.reservedAt && now < engagement.authorization.validUntil &&
        Date.parse(now) - Date.parse(run.created_at) < engagement.limits.wallMs && grant && now < grant.expires_at &&
        this.activeApproval(missionId, engagementId, plan.digest, "plan", plan.digest, now) &&
        (engagement.profile !== "laboratory-terminal" || (receipt.action.capabilityId !== "command.run" && receipt.action.capabilityId !== "python.run") ||
          this.toolReview(missionId, engagementId)?.status === "approved") &&
        (receipt.action.capabilityId !== "mcp.invoke" || (this.mcpReview(missionId, engagementId)?.status === "approved" &&
          engagement.mcpRoleGrants?.hal === "invoke-and-read")) &&
        (receipt.action.capabilityId !== "account.read" || (!!engagement.accountGrant && !this.accountRevocation(missionId, engagementId) &&
          now >= engagement.accountGrant.validFrom && now < engagement.accountGrant.validUntil));
      if (!eligible) {
        this.writeActionOutcome(receipt, "outcome-unknown", now, "Authorization, approval or run changed before completion.", null);
        return null;
      }
      const fieldWeb = isWebOperation(receipt.action.capabilityId) && isFieldWebParameters(receipt.action.parameters);
      // A field engagement holds only live-derived evidence: committed acquisitions and isolated Python results over them.
      const liveDerived = fieldWeb || engagement.profile === "field-web";
      if (evidence.missionId !== missionId || evidence.runId !== receipt.action.runId ||
          (liveDerived ? evidence.synthetic !== false : !evidence.synthetic) || evidence.trustClass !== "untrusted-artifact" ||
          evidence.byteLength > receipt.reservedBytes || new TextEncoder().encode(evidence.rawContent).length !== evidence.byteLength ||
          evidence.provenance.sourceRevision !== receipt.actionDigest ||
          (receipt.action.capabilityId === "fixture.fetch" && (evidence.contentHash !== receipt.action.parameters.contentHash ||
            evidence.byteLength !== receipt.reservedBytes)) ||
          (receipt.action.capabilityId === "python.run" && evidence.artifactKind !== "python-result") ||
          (receipt.action.capabilityId === "shell.run" && evidence.artifactKind !== "field-command-result")) {
        throw new Error("Action result does not match the reservation.");
      }
      let failureReason = status === "failed" ? "Worker reported an unsuccessful execution." : null;
      if (fieldWeb) {
        // Field evidence is live target data: it must describe exactly the reserved scope entry, path, method and
        // operation, carry no derived lineage, and have passed the deterministic DISCOVERY checks.
        const pin = parseFieldWebParameters(receipt.action.parameters);
        const acquisition = parseFieldWebAcquisition(JSON.parse(evidence.rawContent));
        const target = engagement?.fieldScope ? resolveFieldWebTarget(engagement.fieldScope, pin, receipt.action.capabilityId) : null;
        const method = receipt.action.capabilityId === "web.inspect" ? "field-web-inspect" : "field-web-fetch";
        if (!target || engagement?.profile !== "field-web" || acquisition.serviceId !== FIELD_WEB_SERVICE ||
            acquisition.scopeId !== target.scopeId || acquisition.origin !== target.origin || acquisition.path !== target.path ||
            acquisition.method !== target.method || acquisition.operation !== receipt.action.capabilityId ||
            evidence.artifactKind !== "response" || evidence.mediaType !== "application/json" || evidence.basis !== "observed" ||
            evidence.provenance.sourceId !== target.scopeId || evidence.provenance.acquisitionMethod !== method ||
            evidence.provenance.derivationLinks.length !== 0 || evidence.contentHash !== sha256Digest(evidence.rawContent) ||
            (acquisition.outcome === "observed") !== (status === "succeeded")) throw new Error("Field web result does not match the authorized reservation.");
        if (acquisition.outcome === "observed" && acquisition.checks.length === 0) throw new Error("Observed field web evidence must carry its deterministic checks.");
        // A step's view is compiled, never stored (ADR 0094).
        if (acquisition.textView !== undefined) throw new Error("Field web evidence must be the stored record, not a step's view of it.");
        failureReason = status === "failed" ? `Field web acquisition outcome: ${acquisition.outcome}${acquisition.detail ? ` (${acquisition.detail})` : ""}.` : null;
      } else if (receipt.action.capabilityId !== "python.run" && receipt.action.capabilityId !== "command.run" && receipt.action.capabilityId !== "shell.run" && receipt.action.capabilityId !== "mcp.invoke" && receipt.action.capabilityId !== "account.read" && receipt.action.capabilityId !== "control.inspect" && isWebOperation(receipt.action.capabilityId)) {
        const acquisition = parseWebAcquisition(JSON.parse(evidence.rawContent));
        const resource = resolveWebResource(receipt.action.parameters.fixtureId, receipt.action.parameters.contentHash, receipt.action.capabilityId);
        if (!resource || acquisition.resourceId !== resource.fixtureId || acquisition.path !== resource.path || acquisition.operation !== resource.capabilityId ||
            evidence.artifactKind !== "response" || evidence.mediaType !== "application/json" || evidence.provenance.sourceId !== resource.fixtureId ||
            evidence.provenance.acquisitionMethod !== "owned-web-fixture-http" || evidence.contentHash !== sha256Digest(evidence.rawContent) ||
            (acquisition.outcome === "observed") !== (status === "succeeded")) throw new Error("Web result does not match the authorized reservation.");
        failureReason = status === "failed" ? `Web acquisition outcome: ${acquisition.outcome}.` : null;
      }
      if (receipt.action.capabilityId === "account.read") {
        const pin = receipt.action.parameters, result = parseAccountReadEvidence(JSON.parse(evidence.rawContent));
        if (evidence.artifactKind !== "account-result" || evidence.mediaType !== "application/json" || evidence.basis !== "observed" ||
            evidence.contentHash !== sha256Digest(evidence.rawContent) || evidence.provenance.sourceId !== ASSESSMENT_ACCOUNT_SERVICE ||
            evidence.provenance.acquisitionMethod !== "owned-account-fixture-http" || evidence.provenance.sourcePath !== null || evidence.provenance.derivationLinks.length !== 0 || evidence.provenance.relationships.length !== 0 ||
            result.grantDigest !== pin.grantDigest || result.context !== pin.context || result.scopeDigest !== accountReadScopeDigest(assessmentAccountScope(receipt.action, engagementId)) ||
            ((result.outcome === "observed") !== (status === "succeeded"))) throw new Error("Account result failed exact reservation verification.");
        failureReason = result.outcome === "observed" ? null : `Account read outcome: ${result.outcome}; cleanup is recorded separately.`;
      }
      if (receipt.action.capabilityId === "control.inspect") {
        const result = parseControlEvidence(JSON.parse(evidence.rawContent));
        if (evidence.artifactKind !== "control-evidence" || evidence.mediaType !== "application/json" || evidence.basis !== "observed" || evidence.contentHash !== sha256Digest(evidence.rawContent) ||
            evidence.provenance.sourceId !== CONTROL_EVIDENCE_ARTIFACT_ID || evidence.provenance.acquisitionMethod !== "local-control-evidence-read" || evidence.provenance.sourcePath !== null ||
            evidence.provenance.derivationLinks.length !== 0 || evidence.provenance.relationships.length !== 0 || result.contentHash !== receipt.action.parameters.contentHash || result.method !== receipt.action.parameters.method)
          throw new Error("Control artifact failed exact reservation verification.");
      }
      if (receipt.action.capabilityId === "command.run") {
        const pin = receipt.action.parameters;
        const result = parseCommandResult(JSON.parse(evidence.rawContent));
        if (evidence.artifactKind !== "command-result" || evidence.mediaType !== "application/json" || evidence.basis !== "observed" ||
            evidence.contentHash !== sha256Digest(evidence.rawContent) || evidence.provenance.sourceId !== pin.toolId ||
            evidence.provenance.acquisitionMethod !== "isolated-command-execution" || result.manifestDigest !== pin.manifestDigest ||
            result.environmentDigest !== pin.environmentDigest || result.toolId !== pin.toolId || result.version !== pin.version ||
            hashCanonicalValue(result.inputs) !== hashCanonicalValue(pin.inputs) || hashCanonicalValue(result.options) !== hashCanonicalValue(pin.options) ||
            hashCanonicalValue(evidence.provenance.derivationLinks) !== hashCanonicalValue(pin.inputs.map(input => input.evidenceId)) ||
            new TextEncoder().encode(result.stdout + result.stderr).length > pin.maxOutputBytes) throw new Error("Command result does not match the authorized reservation.");
        failureReason = status === "failed" ? "Reviewed command execution was unsuccessful." : null;
      }
      if (receipt.action.capabilityId === "mcp.invoke") {
        const pin = receipt.action.parameters;
        const result = parseMcpExecutionEvidence(JSON.parse(evidence.rawContent));
        if (evidence.artifactKind !== "mcp-result" || evidence.mediaType !== "application/json" || evidence.basis !== "observed" ||
            evidence.contentHash !== sha256Digest(evidence.rawContent) || evidence.provenance.sourceId !== pin.toolId ||
            evidence.provenance.acquisitionMethod !== "isolated-mcp-execution" || result.manifestDigest !== pin.manifestDigest ||
            result.environmentDigest !== pin.environmentDigest || result.toolId !== pin.toolId || result.version !== pin.version ||
            hashCanonicalValue(result.inputs) !== hashCanonicalValue(pin.inputs) ||
            hashCanonicalValue(evidence.provenance.derivationLinks) !== hashCanonicalValue(pin.inputs.map(input => input.evidenceId)) ||
            (!result.cleanupVerified || new TextEncoder().encode(result.stdout + result.stderr).length > pin.maxOutputBytes)) throw new Error("MCP result does not match the authorized reservation.");
        if (status === "succeeded") {
          const originals = pin.inputs.map(input => {
            const row = this.db.query<{ raw_content: string; content_hash: Sha256Digest }>("SELECT raw_content,content_hash FROM evidence_records WHERE mission_id=? AND evidence_id=? AND synthetic=1").get(missionId, input.evidenceId);
            if (!row || row.content_hash !== input.contentHash || sha256Digest(row.raw_content) !== input.contentHash) throw new Error("MCP source evidence changed before result delivery.");
            return { rawContent: row.raw_content };
          });
          if (result.stdout !== canonicalJson(expectedMcpResult(originals)) + "\n")
            throw new Error("MCP output failed independent verification before delivery.");
        }
        failureReason = status === "failed" ? `Reviewed MCP execution outcome: ${result.status}${result.exitCode === 77 ? " (advertisement or identity denied before invocation)" : ""}.` : null;
      }
      if (receipt.action.capabilityId === "python.run" && (engagement.profile === "laboratory-terminal" || engagement.profile === "field-web")) {
        const pin = receipt.action.parameters;
        const script = this.listScripts(missionId, engagementId).find(item => item.digest === pin.scriptDigest);
        const result = JSON.parse(evidence.rawContent);
        if (!script || evidence.provenance.sourceId !== script.scriptId || evidence.provenance.acquisitionMethod !== "isolated-python-execution" ||
            evidence.contentHash !== sha256Digest(evidence.rawContent) || evidence.basis !== "observed" || evidence.mediaType !== "application/json" ||
            result.scriptDigest !== script.digest || result.sourceDigest !== script.sourceDigest || result.environmentDigest !== pin.environmentDigest ||
            result.cleanupVerified !== true || hashCanonicalValue(result.inputs) !== hashCanonicalValue(script.inputs) ||
            hashCanonicalValue(evidence.provenance.derivationLinks) !== hashCanonicalValue(script.inputs.map(input => input.evidenceId)) ||
            ((result.status === "succeeded" && result.exitCode === 0) !== (status === "succeeded"))) {
          throw new Error(engagement.profile === "field-web"
            ? "Field Python result does not match the authorized reservation." : "Terminal Python result does not match the authorized reservation.");
        }
        if (engagement.profile === "field-web") {
          // The result may describe only acquisitions that are still committed and unchanged in this run.
          const committed = this.fieldInputs(missionId, engagementId, receipt.action.runId);
          if (script.inputs.some(input => committed.find(item => item.evidenceId === input.evidenceId)?.contentHash !== input.contentHash))
            throw new Error("Field Python source evidence changed before result delivery.");
        }
      }
      if (receipt.action.capabilityId === "shell.run") {
        // A survey command result must describe exactly the reserved line and worker, and the container must be gone.
        const pin = receipt.action.parameters;
        const result = JSON.parse(evidence.rawContent) as { command?: unknown; environmentDigest?: unknown; cleanupVerified?: unknown; status?: unknown; exitCode?: unknown };
        if (engagement?.profile !== "field-web" || evidence.artifactKind !== "field-command-result" || evidence.mediaType !== "application/json" || evidence.basis !== "observed" ||
            evidence.contentHash !== sha256Digest(evidence.rawContent) || evidence.provenance.sourceId !== "hal" || evidence.provenance.sourcePath !== null ||
            evidence.provenance.acquisitionMethod !== "field-command-execution" || evidence.provenance.derivationLinks.length !== 0 || evidence.provenance.relationships.length !== 0 ||
            result.command !== pin.command || result.environmentDigest !== pin.environmentDigest || result.cleanupVerified !== true ||
            ((result.status === "succeeded" && result.exitCode === 0) !== (status === "succeeded")))
          throw new Error("Field command result does not match the authorized reservation.");
        failureReason = status === "failed" ? "Shell command execution was unsuccessful." : null;
      }
      const committed = persistEvidence(evidence);
      return this.writeActionOutcome(receipt, status, now, failureReason, committed.evidenceId);
    }).immediate();
    if (!result) throw new Error("Action completion no longer authorized; reservation retained.");
    return result;
  }

  private writeActionOutcome(receipt: AssessmentActionReceipt, status: AssessmentActionReceipt["status"],
    now: IsoTimestamp, reason: string | null, evidenceId: string | null): AssessmentActionReceipt {
    const finished = { ...receipt, status, evidenceId, completedAt: now, reason };
    if (receipt.action.capabilityId === "account.read" && status === "outcome-unknown") {
      const reference = this.sessionReference(receipt.action.missionId, receipt.action.actionId);
      if (reference) this.updateSession({ ...reference, state: "unknown" });
    }
    this.db.run("UPDATE assessment_actions SET payload=? WHERE mission_id=? AND action_id=?",
      JSON.stringify(finished), receipt.action.missionId, receipt.action.actionId);
    return finished;
  }

  denyMcpDispatch(missionId: string, engagementId: string, actionId: string, now: IsoTimestamp, audit: AuditRecord, leaseToken: string): void {
    this.db.transaction(() => {
      const receipt = this.listActions(missionId, engagementId).find(item => item.action.actionId === actionId);
      if (!receipt || receipt.status !== "reserved" || receipt.action.capabilityId !== "mcp.invoke" || audit.decision !== "deny" ||
          audit.missionId !== missionId || audit.runId !== receipt.action.runId || audit.action !== "assessment:mcp.invoke" ||
          audit.metadata.actionDigest !== receipt.actionDigest || audit.decidedAt !== now) throw new Error("Current MCP dispatch denial receipt required.");
      this.requireLease(missionId, receipt.action.runId, leaseToken, now);
      this.writeActionOutcome(receipt, "failed", now, "MCP pre-invocation denied: " + audit.reason, null);
      this.auditInTransaction(audit);
    }).immediate();
  }

  markActionUnknown(missionId: string, engagementId: string, actionId: string, now: IsoTimestamp, reason: string, leaseToken?: string): void {
    this.db.transaction(() => {
      const receipt = this.listActions(missionId, engagementId).find(item => item.action.actionId === actionId);
      if (!receipt || receipt.status !== "reserved") return;
      this.requireLease(missionId, receipt.action.runId, leaseToken, now);
      this.writeActionOutcome(receipt, "outcome-unknown", now, reason, null);
    }).immediate();
  }

  listScripts(missionId: string, engagementId: string): readonly ScriptRevision[] {
    return this.db.query<Row>("SELECT payload FROM assessment_script_revisions WHERE mission_id=? AND engagement_id=? ORDER BY rowid")
      .all(missionId, engagementId).map(row => parseScriptRevision(JSON.parse(row.payload)));
  }

  listScriptRevisions(missionId: string, engagementId: string, scriptId: string): readonly ScriptRevision[] {
    return this.db.query<Row>(`SELECT payload FROM assessment_script_revisions WHERE mission_id=? AND engagement_id=?
      AND script_id=? ORDER BY revision`).all(missionId, engagementId, scriptId).map(row => parseScriptRevision(JSON.parse(row.payload)));
  }

  private webInputPins(missionId: string, engagementId: string, runId: string, phase: AssessmentPhase) {
    const actions = this.listActions(missionId, engagementId).filter(item => item.action.runId === runId && item.action.phaseId === phase.phaseId && item.status === "succeeded");
    return phase.fixtureIds.map(id => {
      const item = actions.find(receipt => "fixtureId" in receipt.action.parameters && isWebOperation(receipt.action.capabilityId) && receipt.action.parameters.fixtureId === id);
      const evidence = item?.evidenceId ? this.db.query<{ content_hash: Sha256Digest; raw_content: string; synthetic: number }>(
        "SELECT e.content_hash,e.raw_content,e.synthetic FROM evidence_records e JOIN evidence_run_links l ON l.mission_id=e.mission_id AND l.evidence_id=e.evidence_id WHERE e.mission_id=? AND l.run_id=? AND e.evidence_id=?").get(missionId, runId, item.evidenceId) : null;
      if (!item?.evidenceId || !evidence || evidence.synthetic !== 1 || sha256Digest(evidence.raw_content) !== evidence.content_hash)
        throw new Error("Missing committed owned web evidence.");
      return { evidenceId: item.evidenceId, runId, contentHash: evidence.content_hash };
    });
  }

  /** Acquisitions a field script may pin: successful authorized reads of this run whose committed record is
   * still an intact field web acquisition. These are the only target-derived inputs the isolated worker receives. */
  fieldInputs(missionId: string, engagementId: string, runId: string): { evidenceId: string; contentHash: Sha256Digest; byteLength: number }[] {
    const inputs: { evidenceId: string; contentHash: Sha256Digest; byteLength: number }[] = [];
    for (const receipt of this.listActions(missionId, engagementId)) {
      if (receipt.action.runId !== runId || receipt.status !== "succeeded" || receipt.evidenceId === null ||
          !isWebOperation(receipt.action.capabilityId) || !isFieldWebParameters(receipt.action.parameters)) continue;
      const row = this.db.query<{ content_hash: Sha256Digest; byte_length: number; raw_content: string; synthetic: number; artifact_kind: string; media_type: string; trust_class: string }>(
        `SELECT e.content_hash,e.byte_length,e.raw_content,e.synthetic,e.artifact_kind,e.media_type,e.trust_class FROM evidence_records e
          JOIN evidence_run_links l ON l.mission_id=e.mission_id AND l.evidence_id=e.evidence_id WHERE e.mission_id=? AND l.run_id=? AND e.evidence_id=?`)
        .get(missionId, runId, receipt.evidenceId);
      if (row && isFieldWebEvidenceItem({ artifactKind: row.artifact_kind, mediaType: row.media_type, synthetic: row.synthetic === 1,
        trustClass: row.trust_class, rawContent: row.raw_content, contentHash: row.content_hash })) {
        inputs.push({ evidenceId: receipt.evidenceId, contentHash: row.content_hash, byteLength: row.byte_length });
      }
    }
    return inputs;
  }

  private verifiedCommandPin(missionId: string, engagementId: string, runId: string, phase: AssessmentPhase) {
    const expected = this.webInputPins(missionId, engagementId, runId, phase);
    const review = this.toolReview(missionId, engagementId);
    const receipt = this.listActions(missionId, engagementId).find(item => item.action.runId === runId && item.action.phaseId === phase.phaseId &&
      item.status === "succeeded" && item.action.capabilityId === "command.run");
    if (review?.status !== "approved" || !receipt?.evidenceId || receipt.action.capabilityId !== "command.run" ||
        receipt.action.parameters.manifestDigest !== review.manifest.digest) throw new Error("A successful reviewed command is required.");
    const read = (id: string) => this.db.query<{ content_hash: Sha256Digest; raw_content: string }>(
      "SELECT e.content_hash,e.raw_content FROM evidence_records e JOIN evidence_run_links l ON l.mission_id=e.mission_id AND l.evidence_id=e.evidence_id WHERE e.mission_id=? AND l.run_id=? AND e.evidence_id=? AND e.synthetic=1").get(missionId, runId, id);
    const originalRows = expected.map(pin => JSON.parse(read(pin.evidenceId)!.raw_content));
    const evidence = read(receipt.evidenceId);
    if (!evidence || evidence.content_hash !== sha256Digest(evidence.raw_content)) throw new Error("Command evidence no longer matches its content pin.");
    const result = parseCommandResult(JSON.parse(evidence.raw_content));
    if (result.status !== "succeeded" || result.manifestDigest !== review.manifest.digest || hashCanonicalValue(result.inputs) !== hashCanonicalValue(expected) ||
        originalRows.some(row => row.outcome !== "observed" || row.status !== 200 || row.cookieState === "unknown") ||
        hashCanonicalValue(JSON.parse(result.stdout)) !== hashCanonicalValue(originalRows)) throw new Error("Reviewed command output failed independent input verification.");
    return { evidenceId: receipt.evidenceId, runId, contentHash: evidence.content_hash };
  }

  appendScriptRevision(input: unknown, audit: AuditRecord, leaseToken?: string): ScriptRevision {
    const revision = parseScriptRevision(input);
    const operation = revision.revision === 1 ? "script.create" : "script.revise";
    if (audit.decision !== "allow" || audit.missionId !== revision.missionId || audit.runId !== revision.runId ||
        audit.action !== "assessment:" + operation || audit.decidedAt !== revision.recordedAt ||
        audit.metadata.scriptDigest !== revision.digest || audit.metadata.engagementDigest !== revision.engagementDigest ||
        audit.metadata.planDigest !== revision.planDigest) throw new Error("Matching workspace authorization required.");
    return this.db.transaction(() => {
      const { missionId, engagementId, planDigest, runId, recordedAt } = revision;
      this.requireLease(missionId, runId, leaseToken, recordedAt);
      const { engagement, plan } = this.currentPins(missionId, engagementId, planDigest);
      const phase = plan.phases.find(item => item.phaseId === revision.phaseId);
      const run = this.db.query<{ state: string; created_at: string; cancellation_requested_at: string | null; pinned_json: string }>(
        "SELECT state,created_at,cancellation_requested_at,pinned_json FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      if (engagement.profile === "laboratory-fixture" || engagement.digest !== revision.engagementDigest ||
          !engagement.allowedCapabilities.includes(operation) || !phase?.capabilities.includes(operation) ||
          !run || run.state !== "running" || run.cancellation_requested_at !== null ||
          recordedAt < engagement.authorization.validFrom || recordedAt >= engagement.authorization.validUntil || recordedAt < run.created_at ||
          JSON.parse(run.pinned_json).effectiveSettingsHash !== hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest }) ||
          Date.parse(recordedAt) - Date.parse(run.created_at) >= engagement.limits.wallMs ||
          (revision.authorRole === "operator" && revision.authorId !== engagement.operatorIdentity) ||
          !this.activeApproval(missionId, engagementId, planDigest, "plan", planDigest, recordedAt)) {
        throw new Error("Script revision is outside the active engagement workspace.");
      }
      const previous = this.db.query<Row>(`SELECT payload FROM assessment_script_revisions WHERE mission_id=? AND engagement_id=?
        AND script_id=? ORDER BY revision DESC LIMIT 1`).get(missionId, engagementId, revision.scriptId);
      const prior = previous ? parseScriptRevision(JSON.parse(previous.payload)) : null;
      if (revision.revision !== (prior?.revision ?? 0) + 1 || revision.previousDigest !== (prior?.digest ?? null)) {
        throw new Error("Stale script revision.");
      }
      if (engagement.profile !== "field-web" && revision.revision > 3) throw new Error("Script repair limit exhausted.");
      if (prior && prior.sourceDigest === revision.sourceDigest &&
          hashCanonicalValue(prior.inputs) === hashCanonicalValue(revision.inputs)) throw new Error("Unchanged script and inputs.");

      if (isWebLaboratory(engagement.profile)) {
        const expected = engagement.profile === "laboratory-terminal" ? [this.verifiedCommandPin(missionId, engagementId, runId, phase)] :
          this.webInputPins(missionId, engagementId, runId, phase);
        if (hashCanonicalValue(revision.inputs) !== hashCanonicalValue(expected))
          throw new Error("Web script inputs must match successful authorized resource acquisitions or the verified command in approved order.");
      }
      if (engagement.profile === "field-web") {
        // A field script reads only acquisitions committed by this run. The worker payload bound is checked
        // here as well as at dispatch, so an oversized pin set never reserves an action.
        const committed = this.fieldInputs(missionId, engagementId, runId);
        const bytes = revision.inputs.reduce((sum, pin) => sum + (committed.find(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash)?.byteLength ?? 0), 0);
        if (revision.inputs.some(pin => pin.runId !== runId || !committed.some(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash)))
          throw new Error("Field script inputs must be acquisitions committed by this run.");
        if (bytes + revision.byteLength > FIELD_WEB_PYTHON_MAX_PAYLOAD_BYTES) throw new Error("Field script inputs exceed the isolated worker payload budget.");
      } else {
        for (const pin of revision.inputs) {
          const match = this.db.query<{ content_hash: string; synthetic: number; acquisition_json: string | null }>(`SELECT e.content_hash,e.synthetic,l.acquisition_json
            FROM evidence_records e JOIN evidence_run_links l ON l.mission_id=e.mission_id AND l.evidence_id=e.evidence_id
            WHERE e.mission_id=? AND l.run_id=? AND e.evidence_id=?`).get(missionId, pin.runId, pin.evidenceId);
          if (pin.runId !== runId || !match ||
              (match.acquisition_json === null ? match.synthetic !== 1 : JSON.parse(match.acquisition_json).synthetic !== true) ||
              match.content_hash !== pin.contentHash) {
            throw new Error("Script input is outside the current synthetic evidence snapshot.");
          }
        }
      }
      this.assertBudget(engagement, plan, phase, revision.byteLength);
      this.db.run("INSERT INTO assessment_script_revisions VALUES(?,?,?,?,?,?,?,?,?)", missionId, engagementId,
        revision.scriptId, revision.revision, revision.digest, plan.digest, phase.phaseId, revision.byteLength, JSON.stringify(revision));
      this.auditInTransaction(audit);
      return revision;
    }).immediate();
  }

  private loop(missionId: string, runId: string) {
    return this.db.query<{ engagement_id: string; plan_digest: string; generation: number; lease_token: string | null; lease_until: string | null }>(
      "SELECT engagement_id,plan_digest,generation,lease_token,lease_until FROM assessment_loop_state WHERE mission_id=? AND run_id=?").get(missionId, runId);
  }

  isScheduledAssessmentRun(missionId: string, runId: string): boolean { return !!this.loop(missionId, runId); }

  ownsLease(missionId: string, runId: string, token: string, now: IsoTimestamp): boolean {
    const row = this.loop(missionId, runId);
    return !!row && row.lease_token === token && !!row.lease_until && row.lease_until > now;
  }

  withLease<T>(missionId: string, runId: string, token: string, now: IsoTimestamp, work: () => T): T {
    return this.db.transaction(() => {
      if (!this.ownsLease(missionId, runId, token, now)) throw new Error("Assessment scheduler lease is stale or absent.");
      return work();
    }).immediate();
  }

  private requireLease(missionId: string, runId: string, token: string | undefined, now: IsoTimestamp): void {
    const loop = this.loop(missionId, runId);
    if (loop && (!token || loop.lease_token !== token || !loop.lease_until || now >= loop.lease_until)) {
      throw new Error("Assessment scheduler lease is stale or absent.");
    }
  }

  private reconcile(missionId: string, engagementId: string, runId: string, now: IsoTimestamp) {
    const review = this.webCriticReview(missionId, runId);
    if (review?.status === "reserved") this.writeCriticReview({ ...review, ...(review.cognitionParticipation ? { cognitionParticipation: { ...review.cognitionParticipation, outcome: "failed" } } : {}), status: "interrupted", completedAt: now, reason: "Interrupted reviewer request is not replayed.",
      ...(review.attempts ? { attempts: review.attempts.map(item => item.status === "pending" ? { ...item, status: "interrupted", completedAt: now } : item) } : {}) });
    for (const action of this.listActions(missionId, engagementId)) {
      if (action.action.runId === runId && action.status === "reserved") {
        this.writeActionOutcome(action, "outcome-unknown", now, "Unfinished reservation recovered; dispatch is never replayed.", null);
      }
    }
    for (const step of this.listSteps(missionId, runId)) {
      if (step.status === "thinking" || step.status === "executing") {
        this.updateStep({ ...step, ...(step.cognitionParticipation?.outcome === "pending" ? { cognitionParticipation: { ...step.cognitionParticipation, outcome: "failed" } } : {}), status: "interrupted", finishedAt: now, reason: "Scheduler interrupted." });
      }
    }
  }

  hasActiveLease(missionId: string, runId: string, now: IsoTimestamp): boolean {
    const loop = this.loop(missionId, runId);
    return !!(loop?.lease_token && loop.lease_until && loop.lease_until > now);
  }

  reconcileInactive(missionId: string, engagementId: string, runId: string, now: IsoTimestamp): boolean {
    return this.db.transaction(() => {
      const row = this.loop(missionId, runId);
      if (row && row.engagement_id !== engagementId) throw new Error("Run engagement mismatch.");
      if (this.hasActiveLease(missionId, runId, now)) return false;
      this.reconcile(missionId, engagementId, runId, now);
      if (row) this.db.run("UPDATE assessment_loop_state SET lease_token=NULL,lease_until=NULL WHERE mission_id=? AND run_id=?", missionId, runId);
      return true;
    }).immediate();
  }

  markRecoveryVerified(missionId: string, engagementId: string, actionId: string): void {
    this.db.transaction(() => {
      const receipt = this.listActions(missionId, engagementId).find(a => a.action.actionId === actionId);
      if (!receipt || receipt.status !== "outcome-unknown") return;
      this.db.run("UPDATE assessment_actions SET payload=? WHERE mission_id=? AND action_id=?",
        JSON.stringify({ ...receipt, reason: "Interrupted outcome remains unknown; exact worker cleanup verified." }), missionId, actionId);
    }).immediate();
  }

  acquireLease(missionId: string, engagementId: string, runId: string, planDigest: Sha256Digest, token: string,
    now: IsoTimestamp, ttlMs: number): AssessmentLease {
    engagementTime(now, "lease time");
    if (!token || !Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 180000) throw new Error("Invalid scheduler lease.");
    return this.db.transaction(() => {
      const { engagement, plan } = this.currentPins(missionId, engagementId, planDigest);
      const run = this.db.query<{ state: string; pinned_json: string; created_at: string; cancellation_requested_at: string | null }>(
        "SELECT state,pinned_json,created_at,cancellation_requested_at FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      if (!run || !["running", "suspended"].includes(run.state) || run.cancellation_requested_at ||
          JSON.parse(run.pinned_json).effectiveSettingsHash !== hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest })) {
        throw new Error("Invalid engagement run.");
      }
      const prior = this.loop(missionId, runId);
      if (prior?.lease_token && prior.lease_until && prior.lease_until > now) throw new Error("Assessment scheduler already active.");
      if (prior && (prior.engagement_id !== engagementId || prior.plan_digest !== planDigest)) throw new Error("Stale run binding.");
      if (prior?.lease_token) this.reconcile(missionId, engagementId, runId, now);
      const expiresAt = new Date(Date.parse(now) + ttlMs).toISOString();
      const generation = (prior?.generation ?? 0) + 1;
      this.db.run(`INSERT INTO assessment_loop_state VALUES(?,?,?,?,?,?,?) ON CONFLICT(mission_id,run_id)
        DO UPDATE SET generation=excluded.generation,lease_token=excluded.lease_token,lease_until=excluded.lease_until`,
        missionId, engagementId, runId, planDigest, generation, token, expiresAt);
      return { generation, token, expiresAt };
    }).immediate();
  }

  /** Extend an active scheduler lease owned by the caller so long worker jobs or slow models stay alive. */
  renewLease(missionId: string, runId: string, token: string, now: IsoTimestamp, ttlMs: number): boolean {
    if (!token || !Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 180000) return false;
    return this.db.transaction(() => {
      const prior = this.loop(missionId, runId);
      if (!prior || prior.lease_token !== token || !prior.lease_until || prior.lease_until <= now) return false;
      const run = this.db.query<{ state: string; cancellation_requested_at: string | null }>(
        "SELECT state,cancellation_requested_at FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      if (!run || run.state !== "running" || run.cancellation_requested_at) return false;
      const expiresAt = new Date(Date.parse(now) + ttlMs).toISOString();
      this.db.run("UPDATE assessment_loop_state SET lease_until=? WHERE mission_id=? AND run_id=? AND lease_token=?",
        expiresAt, missionId, runId, token);
      return true;
    }).immediate();
  }

  releaseLease(missionId: string, runId: string, token: string, now?: IsoTimestamp): void {
    this.db.transaction(() => {
      const prior = this.loop(missionId, runId);
      if (!prior || prior.lease_token !== token) throw new Error("Assessment lease is no longer owned.");
      this.reconcile(missionId, prior.engagement_id, runId, now ?? new Date().toISOString());
      this.db.run("UPDATE assessment_loop_state SET lease_token=NULL,lease_until=NULL WHERE mission_id=? AND run_id=?", missionId, runId);
    }).immediate();
  }

  /** A stale scheduler must not release or reconcile the successor's lease. */
  releaseLeaseIfOwned(missionId: string, runId: string, token: string, now: IsoTimestamp): boolean {
    return this.db.transaction(() => {
      if (this.loop(missionId, runId)?.lease_token !== token) return false;
      this.releaseLease(missionId, runId, token, now);
      return true;
    }).immediate();
  }

  listSteps(missionId: string, runId: string): readonly AssessmentStepRecord[] {
    return this.db.query<Row>("SELECT payload FROM assessment_steps WHERE mission_id=? AND run_id=? ORDER BY sequence")
      .all(missionId, runId).map(row => JSON.parse(row.payload) as AssessmentStepRecord);
  }

  private step(missionId: string, runId: string, sequence: number): AssessmentStepRecord {
    const row = this.db.query<Row>("SELECT payload FROM assessment_steps WHERE mission_id=? AND run_id=? AND sequence=?")
      .get(missionId, runId, sequence);
    if (!row) throw new Error("Unknown assessment step.");
    return JSON.parse(row.payload) as AssessmentStepRecord;
  }

  private updateStep(step: AssessmentStepRecord): AssessmentStepRecord {
    this.db.run("UPDATE assessment_steps SET payload=? WHERE mission_id=? AND run_id=? AND sequence=?",
      JSON.stringify(step), step.missionId, step.runId, step.sequence);
    return step;
  }

  beginStep(missionId: string, engagementId: string, runId: string, phaseId: string, token: string, now: IsoTimestamp): AssessmentStepRecord {
    return this.db.transaction(() => {
      this.requireLease(missionId, runId, token, now);
      const loop = this.loop(missionId, runId);
      if (!loop || loop.engagement_id !== engagementId) throw new Error("Missing step lease.");
      const { engagement, plan } = this.currentPins(missionId, engagementId, loop.plan_digest as Sha256Digest);
      this.requireApprovedPlan(missionId, engagementId, plan.digest, now);
      const run = this.db.query<{ state: string; created_at: string; cancellation_requested_at: string | null }>(
        "SELECT state,created_at,cancellation_requested_at FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      if (!run || run.state !== "running" || run.cancellation_requested_at || now < engagement.authorization.validFrom ||
          now >= engagement.authorization.validUntil || Date.parse(now) - Date.parse(run.created_at) >= engagement.limits.wallMs ||
          !plan.phases.some(p => p.phaseId === phaseId)) throw new Error("Step outside run authorization.");
      const prior = this.listSteps(missionId, runId);
      if (prior.length >= engagement.limits.steps || prior.some(s => ["thinking", "proposed", "awaiting-approval", "executing"].includes(s.status))) {
        throw new Error("Step budget exhausted or previous step is pending.");
      }
      const step: AssessmentStepRecord = { missionId, engagementId, runId, sequence: prior.length + 1, phaseId,
        recordedAt: now, status: "thinking", intent: null, rationale: null, actorId: null, proposal: null, action: null, finishedAt: null, reason: null };
      this.db.run("INSERT INTO assessment_steps VALUES(?,?,?,?)", missionId, runId, step.sequence, JSON.stringify(step));
      return step;
    }).immediate();
  }

  recordStepProposal(missionId: string, runId: string, sequence: number, token: string, now: IsoTimestamp,
    input: Pick<AssessmentStepRecord, "intent" | "rationale" | "actorId" | "proposal" | "action">): AssessmentStepRecord {
    return this.db.transaction(() => {
      this.requireLease(missionId, runId, token, now);
      const step = this.step(missionId, runId, sequence);
      if (step.status !== "thinking" || !input.intent || !input.rationale || !input.actorId ||
          (input.intent === "continue") !== !!input.proposal ||
          (input.proposal && (input.proposal.missionId !== missionId || input.proposal.runId !== runId))) throw new Error("Invalid step proposal.");
      if (input.action && (input.action.missionId !== missionId || input.action.runId !== runId || input.action.phaseId !== step.phaseId)) {
        throw new Error("Action outside step scope.");
      }
      return this.updateStep({ ...step, ...input, status: "proposed" });
    }).immediate();
  }

  private assertCognitiveContext(missionId: string, runId: string, value: AssessmentCognitiveParticipation): void {
    engagementHash(value.requestDigest, "rendered request digest");
    engagementHash(value.snapshotDigest, "cognitive snapshot digest");
    const row = this.db.query<{ payload_json: string }>("SELECT payload_json FROM context_snapshots WHERE mission_id=? AND run_id=? AND snapshot_id=?")
      .get(missionId, runId, value.contextSnapshotId);
    if (!row) throw new Error("Missing scoped cognitive context.");
    const context = JSON.parse(row.payload_json) as ContextProvenanceRecord;
    const subset = (received: readonly string[], allowed: readonly string[]) =>
      new Set(received).size === received.length && received.every(id => allowed.includes(id));
    const hypothesisIds = this.db.query<{ node_id: string }>("SELECT node_id FROM reasoning_records WHERE mission_id=? AND producing_run_id=? AND node_kind='hypothesis'")
      .all(missionId, runId).map(item => item.node_id);
    if (!subset(value.reasoningIds, (context.reasoningSelection?.included ?? []).map(item => item.resultId)) ||
        !subset(value.knowledgeIds, (context.knowledgeSelection?.included ?? []).map(item => item.referenceId)) ||
        !subset(value.evidenceIds, context.manifest.map(item => item.evidenceId)) ||
        !subset(value.hypothesisIds, hypothesisIds) || (value.consumer === "SAL" && value.hypothesisIds.length))
      throw new Error("Cognitive context references must match the independent scoped compilation.");
  }

  recordCognitiveParticipation(missionId: string, runId: string, token: string, value: AssessmentCognitiveParticipation): void {
    this.db.transaction(() => {
      this.requireLease(missionId, runId, token, value.recordedAt);
      const step = this.step(missionId, runId, value.sequence);
      const loop = this.loop(missionId, runId)!;
      const { engagement } = this.currentPins(missionId, step.engagementId, loop.plan_digest as Sha256Digest);
      this.assertCognitiveContext(missionId, runId, value);
      if (!engagement.cognitiveMode || step.status !== "thinking" || step.cognitionParticipation ||
          value.consumer !== "HAL" || value.outcome !== "pending" || new TextEncoder().encode(JSON.stringify(value)).length > 16000)
        throw new Error("Cognitive participation does not match the current step.");
      this.updateStep({ ...step, cognitionParticipation: value });
    }).immediate();
  }

  finishCognitiveParticipation(missionId: string, runId: string, sequence: number, token: string, now: IsoTimestamp, outcome: "ok" | "failed", audit: AuditRecord): void {
    this.db.transaction(() => {
      this.requireLease(missionId, runId, token, now);
      const step = this.step(missionId, runId, sequence);
      const context = step.cognitionParticipation;
      if (step.status !== "thinking" || context?.outcome !== "pending" || audit.missionId !== missionId || audit.runId !== runId ||
          audit.metadata.snapshotId !== context.contextSnapshotId || audit.reasonCode !== "context-participation-recorded")
        throw new Error("Cognitive context result does not match the dispatched step.");
      this.updateStep({ ...step, cognitionParticipation: { ...context, outcome } });
      this.auditInTransaction(audit);
    }).immediate();
  }

  commitCognitiveDecision(input: {
    missionId: string; runId: string; sequence: number; token: string; now: IsoTimestamp; audit: AuditRecord;
    currentState: () => AssessmentCognitiveState; dataVerified: () => boolean; persistPrediction: () => void; currentProfile?: () => ProfileAssessment | null;
  }): AssessmentCognitiveDecision {
    const { missionId, runId, sequence, token, now, audit } = input;
    return this.db.transaction(() => {
      this.requireLease(missionId, runId, token, now);
      const step = this.step(missionId, runId, sequence);
      const loop = this.loop(missionId, runId)!;
      const { engagement, plan } = this.currentPins(missionId, step.engagementId, loop.plan_digest as Sha256Digest);
      const phase = plan.phases.find(item => item.phaseId === step.phaseId);
      const run = this.db.query<{ state: string; created_at: string; cancellation_requested_at: string | null; pinned_json: string }>(
        "SELECT state,created_at,cancellation_requested_at,pinned_json FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      const proposal = step.proposal;
      const context = step.cognitionParticipation;
      if (!engagement.cognitiveMode || step.status !== "executing" || step.cognitionDecision || !proposal || !isCognitiveCapability(proposal.capabilityId) ||
          !phase?.capabilities.includes(proposal.capabilityId) || !step.actorId || context?.outcome !== "ok" ||
          !run || run.state !== "running" || run.cancellation_requested_at || now < engagement.authorization.validFrom ||
          now >= engagement.authorization.validUntil || Date.parse(now) - Date.parse(run.created_at) >= engagement.limits.wallMs ||
          JSON.parse(run.pinned_json).effectiveSettingsHash !== hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest }) ||
          audit.missionId !== missionId || audit.runId !== runId || audit.decidedAt !== now || audit.decision !== "allow" ||
          audit.action !== "assessment:" + proposal.capabilityId || audit.metadata.proposalDigest !== hashCanonicalValue(proposal))
        throw new Error("Cognitive decision is outside the authorized current step.");
      this.requireApprovedPlan(missionId, engagement.engagementId, plan.digest, now);
      if (engagement.automation === "phase" && !this.activeApproval(missionId, engagement.engagementId, plan.digest, "phase", hashCanonicalValue({ planDigest: plan.digest, phase }), now))
        throw new Error("Current phase approval required for cognitive operation.");
      const parameters = parseCognitiveParameters(proposal.capabilityId, proposal.parameters);
      const state = input.currentState();
      const hypothesis = state.hypotheses.find(item => item.hypothesisId === parameters.hypothesisId && item.revisionId === parameters.revisionId);
      const prior = this.listSteps(missionId, runId).flatMap(item => item.cognitionDecision ? [item.cognitionDecision] : []);
      let status: AssessmentCognitiveDecision["status"] = "accepted";
      let reason = "The selected hypothesis is a prospective, unverified alternative.";
      if (state.snapshotDigest !== parameters.snapshotDigest || context.snapshotDigest !== state.snapshotDigest || !hypothesis) {
        status = "rejected"; reason = "The evidence snapshot or hypothesis revision is stale.";
      } else if (proposal.capabilityId === "cognition.hypothesize") {
        if (state.evidencePins.length || state.predictionId || prior.some(item => item.capabilityId === "cognition.hypothesize" && item.status === "accepted") ||
            hypothesis.hypothesis !== parameters.conclusion || this.listActions(missionId, engagement.engagementId).some(item => item.action.runId === runId)) {
          status = "rejected"; reason = "A forecast must precede all acquisitions and select a current alternative.";
        }
      } else if (proposal.capabilityId === "cognition.verify") {
        const review = this.webCriticReview(missionId, runId);
        const reviewDigest = review ? hashCanonicalValue(review) : null;
        if (!input.dataVerified() || state.conclusion === "unresolved" || parameters.conclusion !== state.conclusion ||
            hypothesis.hypothesis !== parameters.conclusion || hypothesis.state !== "supported" || hypothesis.dependencyReview ||
            parameters.reviewDigest !== reviewDigest || (engagement.localReviewer && (!review || review.status === "reserved")) ||
            (engagement.profileRoleGrants?.sal === "review" && !profileReviewMatches(input.currentProfile?.() ?? null, review))) {
          status = "rejected"; reason = "The proposed conclusion lacks the current independent evidence and review prerequisites.";
        } else if (engagement.mcpManifestDigest) {
          const pin = parameters.mcpResultPin;
          const receipt = pin ? this.listActions(missionId, engagement.engagementId).find(item => item.action.runId === runId && item.action.capabilityId === "mcp.invoke" && item.status === "succeeded" && item.evidenceId === pin.evidenceId) : undefined;
          const evidence = pin && receipt ? this.db.query<{ raw_content: string; content_hash: Sha256Digest }>("SELECT raw_content,content_hash FROM evidence_records WHERE mission_id=? AND evidence_id=? AND synthetic=1").get(missionId, pin.evidenceId) : null;
          const result = evidence && pin && state.evidencePins.some(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash) &&
            context.evidenceIds.includes(pin.evidenceId) && evidence.content_hash === pin.contentHash && sha256Digest(evidence.raw_content) === pin.contentHash ? parseMcpExecutionEvidence(JSON.parse(evidence.raw_content)) : null;
          const counts = result?.status === "succeeded" && result.manifestDigest === engagement.mcpManifestDigest ? parseMcpResult(JSON.parse(result.stdout)).counts : null;
          if (!counts || parameters.mcpConflictCount !== counts.conflicting || parameters.mcpUnknownCount !== counts.unknown) {
            status = "rejected"; reason = "MCP summary interpretation does not match the authorized evidence.";
          } else reason = "The selected independent check and model-reported MCP counts agree with the original observed evidence.";
        } else if (parameters.mcpResultPin !== undefined) {
          status = "rejected"; reason = "MCP interpretation is outside this assessment profile.";
        } else reason = review?.critique && review.critique.conclusion !== state.conclusion ?
          "The independent check agrees with the original observed evidence. The different SAL conclusion remains recorded as a disagreement." :
          "The selected independent check agrees with the current observed evidence; uncertainty remains explicit.";
      } else {
        status = "review-requested"; reason = "HAL requests a revised plan for the unresolved objective. Existing scope and grants remain binding.";
      }
      if (status === "accepted" && proposal.capabilityId === "cognition.verify") {
        const profile = input.currentProfile?.();
        if (engagement.assessmentProfile) {
          const pin = parameters.profileResultPin;
          const expected = profile ? profileEvidencePins(profile).map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash })) : [];
          const validPins = expected.length > 0 && hashCanonicalValue(pin?.evidencePins ?? []) === hashCanonicalValue(expected) && expected.every(item => context.evidenceIds.includes(item.evidenceId) && state.evidencePins.some(saved => saved.evidenceId === item.evidenceId && saved.contentHash === item.contentHash));
          if (!profile?.verified || pin?.profile !== engagement.assessmentProfile || !validPins || parameters.profileConclusion !== profileConclusion(profile) || this.accountRevocation(missionId, engagement.engagementId)) {
            status = "rejected"; reason = "Profile interpretation does not match the authorized observations.";
          } else reason = "The model's separate profile interpretation and MCP summary match the authorized observations.";
        } else if (parameters.profileResultPin !== undefined) {
          status = "rejected"; reason = "Profile interpretation is outside this assessment.";
        }
      }
      const decision: AssessmentCognitiveDecision = { sequence, capabilityId: proposal.capabilityId, parameters, status, reason,
        contextSnapshotId: context.contextSnapshotId, recordedAt: now };
      this.assertBudget(engagement, plan, phase, new TextEncoder().encode(JSON.stringify(decision)).length);
      if (status === "accepted" && proposal.capabilityId === "cognition.hypothesize") input.persistPrediction();
      this.updateStep({ ...step, cognitionDecision: decision, status: status === "review-requested" ? "executing" : status === "accepted" ? "completed" : "failed",
        reason, finishedAt: status === "review-requested" ? null : now });
      this.auditInTransaction(audit);
      return decision;
    }).immediate();
  }

  setStepStatus(missionId: string, runId: string, sequence: number, token: string, now: IsoTimestamp,
    status: "executing" | "completed" | "failed" | "interrupted", reason: string | null = null): AssessmentStepRecord {
    return this.db.transaction(() => {
      this.requireLease(missionId, runId, token, now);
      const step = this.step(missionId, runId, sequence);
      if (!["thinking", "proposed", "awaiting-approval", "executing"].includes(step.status) ||
          (status === "executing" && !["proposed", "awaiting-approval"].includes(step.status))) throw new Error("Step transition invalid.");
      return this.updateStep({ ...step, status, reason, finishedAt: status === "executing" ? null : now });
    }).immediate();
  }

  commitWorkspaceProjection(missionId: string, runId: string, sequence: number, token: string, now: IsoTimestamp,
    content: string, audit: AuditRecord): AssessmentStepRecord {
    return this.db.transaction(() => {
      this.requireLease(missionId, runId, token, now);
      const step = this.step(missionId, runId, sequence);
      const loop = this.loop(missionId, runId)!;
      const { engagement, plan } = this.currentPins(missionId, step.engagementId, loop.plan_digest as Sha256Digest);
      const phase = plan.phases.find(p => p.phaseId === step.phaseId);
      const operation = step.proposal?.capabilityId;
      const run = this.db.query<{ state: string; created_at: string; cancellation_requested_at: string | null }>(
        "SELECT state,created_at,cancellation_requested_at FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      const byteLength = new TextEncoder().encode(content).length;
      if (step.status !== "executing" || step.workspaceResult || (operation !== "workspace.list" && operation !== "workspace.read") ||
          !phase?.capabilities.includes(operation) || !engagement.allowedCapabilities.includes(operation) ||
          !run || run.state !== "running" || run.cancellation_requested_at || now < engagement.authorization.validFrom || now >= engagement.authorization.validUntil ||
          Date.parse(now) - Date.parse(run.created_at) >= engagement.limits.wallMs || byteLength > 16384 ||
          audit.missionId !== missionId || audit.runId !== runId || audit.decision !== "allow" || audit.action !== "assessment:" + operation ||
          audit.decidedAt !== now || audit.metadata.planDigest !== plan.digest || audit.metadata.engagementDigest !== engagement.digest ||
          audit.metadata.projectionDigest !== sha256Digest(content)) throw new Error("Workspace projection is outside the authorized assessment.");
      this.requireApprovedPlan(missionId, engagement.engagementId, plan.digest, now);
      this.assertBudget(engagement, plan, phase, byteLength);
      this.auditInTransaction(audit);
      return this.updateStep({ ...step, status: "completed", finishedAt: now, workspaceResult: { content, byteLength, digest: sha256Digest(content) } });
    }).immediate();
  }

  webCriticReview(missionId: string, runId: string): WebCriticReview | null {
    const row = this.db.query<Row>("SELECT payload FROM assessment_web_critic WHERE mission_id=? AND run_id=?").get(missionId, runId);
    return row ? JSON.parse(row.payload) as WebCriticReview : null;
  }
  private writeCriticReview(review: WebCriticReview) {
    this.db.run("UPDATE assessment_web_critic SET payload=? WHERE mission_id=? AND run_id=?", JSON.stringify(review), review.missionId, review.runId);
  }
  reserveWebCriticReview(input: Omit<WebCriticReview, "status" | "completedAt" | "notes" | "reason" | "attempts">, token: string, audit: AuditRecord): void {
    this.db.transaction(() => {
      const { missionId, engagementId, runId, recordedAt } = input;
      this.requireLease(missionId, runId, token, recordedAt);
      const { engagement, plan } = this.currentPins(missionId, engagementId, input.planDigest);
      const run = this.db.query<{ state: string; cancellation_requested_at: string | null; created_at: string }>("SELECT state,cancellation_requested_at,created_at FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      if (!isWebLaboratory(engagement.profile) || engagement.localReviewer !== input.model || !run || run.state !== "running" || run.cancellation_requested_at ||
          recordedAt < engagement.authorization.validFrom || recordedAt >= engagement.authorization.validUntil || Date.parse(recordedAt) - Date.parse(run.created_at) >= engagement.limits.wallMs ||
          audit.missionId !== missionId || audit.runId !== runId || audit.decidedAt !== recordedAt || audit.decision !== "allow" || audit.action !== "assessment:sal.review") throw new Error("Critic review is outside active authorization.");
      this.requireApprovedPlan(missionId, engagementId, plan.digest, recordedAt);
      if (engagement.mcpManifestDigest) {
        const mcp = this.listActions(missionId, engagementId).filter(item => item.action.runId === runId && item.action.capabilityId === "mcp.invoke" && item.evidenceId);
        if (input.evidence.some(pin => mcp.some(item => item.evidenceId === pin.evidenceId)) &&
            (engagement.mcpRoleGrants?.sal !== "review" || this.mcpReview(missionId, engagementId)?.status !== "approved"))
          throw new Error("SAL lacks current reviewed MCP result-delivery permission.");
      }
      if (engagement.assessmentProfile && input.evidence.some(pin => this.listActions(missionId, engagementId).some(item => item.action.runId === runId && (item.action.capabilityId === "account.read" || item.action.capabilityId === "control.inspect") && item.evidenceId === pin.evidenceId)) &&
          (engagement.profileRoleGrants?.sal !== "review" || this.accountRevocation(missionId, engagementId) || engagement.accountGrant && recordedAt >= engagement.accountGrant.validUntil)) throw new Error("SAL lacks current profile result-delivery permission.");
      if (engagement.cognitiveMode) {
        const participation = input.cognitionParticipation;
        if (!participation || participation.consumer !== "SAL" || participation.outcome !== "pending" ||
            participation.contextSnapshotId !== input.contextSnapshotId || participation.recordedAt < recordedAt)
          throw new Error("Independent cognitive critic context is missing.");
        this.assertCognitiveContext(missionId, runId, participation);
      }
      const participation = input.cognitionParticipation;
      if (engagement.assessmentProfile && (!participation || audit.metadata.requestDigest !== participation.requestDigest || audit.metadata.attempt !== 1))
        throw new Error("Initial profile critic reservation must identify its exact rendered request.");
      const review: WebCriticReview = { ...input, status: "reserved", completedAt: null, notes: [], reason: null,
        ...(engagement.assessmentProfile && participation ? { attempts: [{ attempt: 1, requestDigest: participation.requestDigest,
          status: "pending", recordedAt: participation.recordedAt, completedAt: null }] } : {}) };
      this.db.run("INSERT INTO assessment_web_critic VALUES(?,?,?)", missionId, runId, JSON.stringify(review));
      this.auditInTransaction(audit);
    }).immediate();
  }
  retryWebCriticReview(missionId: string, runId: string, token: string, now: IsoTimestamp,
    next: AssessmentCognitiveParticipation, failureAudit: AuditRecord, reserveAudit: AuditRecord): void {
    this.db.transaction(() => {
      this.requireLease(missionId, runId, token, now);
      const review = this.webCriticReview(missionId, runId);
      const attempts = review?.attempts;
      const previous = review?.cognitionParticipation;
      if (!review || review.status !== "reserved" || !attempts || !previous || attempts.length >= 3 ||
          attempts.at(-1)?.status !== "pending" || attempts.at(-1)?.requestDigest !== previous.requestDigest ||
          previous.recordedAt > now || next.recordedAt !== now || next.outcome !== "pending" ||
          attempts.some(item => item.requestDigest === next.requestDigest)) throw new Error("No bounded profile critic retry is available.");
      const comparable = ({ requestDigest, recordedAt, ...context }: AssessmentCognitiveParticipation) => context;
      if (hashCanonicalValue(comparable(previous)) !== hashCanonicalValue(comparable(next))) throw new Error("Critic retry context changed.");
      this.assertCognitiveContext(missionId, runId, next);
      const { engagement, plan } = this.currentPins(missionId, review.engagementId, review.planDigest);
      const run = this.db.query<{ state: string; cancellation_requested_at: string | null; created_at: string }>("SELECT state,cancellation_requested_at,created_at FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      if (!engagement.assessmentProfile || engagement.profileRoleGrants?.sal !== "review" || engagement.localReviewer !== review.model ||
          !run || run.state !== "running" || run.cancellation_requested_at || now < engagement.authorization.validFrom || now >= engagement.authorization.validUntil ||
          Date.parse(now) - Date.parse(run.created_at) >= engagement.limits.wallMs ||
          (engagement.accountGrant && (this.accountRevocation(missionId, review.engagementId) || now >= engagement.accountGrant.validUntil)) ||
          (engagement.mcpManifestDigest && (engagement.mcpRoleGrants?.sal !== "review" || this.mcpReview(missionId, review.engagementId)?.status !== "approved")))
        throw new Error("Critic retry is outside active authorization.");
      this.requireApprovedPlan(missionId, review.engagementId, plan.digest, now);
      if (failureAudit.missionId !== missionId || failureAudit.runId !== runId || failureAudit.action !== "context-participation:sal" ||
          failureAudit.decision !== "allow" || failureAudit.decidedAt < previous.recordedAt || failureAudit.decidedAt > now ||
          failureAudit.metadata.providerOutcome === "ok" || failureAudit.metadata.snapshotId !== review.contextSnapshotId ||
          failureAudit.metadata.requestDigest !== previous.requestDigest || failureAudit.metadata.attempt !== attempts.length ||
          reserveAudit.missionId !== missionId || reserveAudit.runId !== runId || reserveAudit.decidedAt !== now || reserveAudit.decision !== "allow" ||
          reserveAudit.action !== "assessment:sal.review-retry" || reserveAudit.metadata.planDigest !== review.planDigest ||
          reserveAudit.metadata.requestDigest !== next.requestDigest || reserveAudit.metadata.attempt !== attempts.length + 1)
        throw new Error("Critic retry audit does not match exact context.");
      this.writeCriticReview({ ...review, cognitionParticipation: next, attempts: [
        ...attempts.slice(0, -1), { ...attempts.at(-1)!, status: "failed", completedAt: now },
        { attempt: attempts.length + 1, requestDigest: next.requestDigest, status: "pending", recordedAt: now, completedAt: null },
      ] });
      this.auditInTransaction(failureAudit);
      this.auditInTransaction(reserveAudit);
      // A retry receives the same bounded scheduler lease, only while the current token is still owned.
      this.db.run("UPDATE assessment_loop_state SET lease_until=? WHERE mission_id=? AND run_id=? AND lease_token=?",
        new Date(Date.parse(now) + 180000).toISOString(), missionId, runId, token);
    }).immediate();
  }

  finishWebCriticReview(missionId: string, runId: string, token: string, now: IsoTimestamp, status: "reviewed" | "unavailable", notes: readonly string[], reason: string | null, critique?: AssessmentCritique, participationAudit?: AuditRecord): void {
    this.db.transaction(() => {
      this.requireLease(missionId, runId, token, now);
      const review = this.webCriticReview(missionId, runId);
      if (!review || review.status !== "reserved") throw new Error("No current reviewer reservation.");
      const { engagement, plan } = this.currentPins(missionId, review.engagementId, review.planDigest);
      const run = this.db.query<{ state: string; cancellation_requested_at: string | null; created_at: string }>("SELECT state,cancellation_requested_at,created_at FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      if (!run || run.state !== "running" || run.cancellation_requested_at || now < review.recordedAt || now >= engagement.authorization.validUntil || Date.parse(now) - Date.parse(run.created_at) >= engagement.limits.wallMs) throw new Error("Review was interrupted.");
      this.requireApprovedPlan(missionId, review.engagementId, plan.digest, now);
      if (engagement.mcpManifestDigest && review.evidence.some(pin => this.listActions(missionId, review.engagementId).some(item => item.action.runId === runId && item.action.capabilityId === "mcp.invoke" && item.evidenceId === pin.evidenceId)) &&
          (engagement.mcpRoleGrants?.sal !== "review" || this.mcpReview(missionId, review.engagementId)?.status !== "approved")) throw new Error("SAL MCP result permission changed during review.");
      if (engagement.assessmentProfile && review.evidence.some(pin => this.listActions(missionId, review.engagementId).some(item => item.action.runId === runId && (item.action.capabilityId === "account.read" || item.action.capabilityId === "control.inspect") && item.evidenceId === pin.evidenceId)) &&
          (engagement.profileRoleGrants?.sal !== "review" || this.accountRevocation(missionId, review.engagementId) || engagement.accountGrant && now >= engagement.accountGrant.validUntil)) throw new Error("SAL profile permission changed during review.");
      if (notes.length > 8 || notes.some(note => typeof note !== "string" || new TextEncoder().encode(note).length > (engagement.cognitiveMode ? 8192 : 512))) throw new Error("Review notes exceed bounds.");
      if (engagement.cognitiveMode && (!review.cognitionParticipation || !participationAudit || participationAudit.metadata.snapshotId !== review.contextSnapshotId ||
          participationAudit.missionId !== missionId || participationAudit.runId !== runId || (status === "reviewed") !== !!critique))
        throw new Error("Cognitive critic reply does not match its independent context.");
      if (review.attempts && (!participationAudit || participationAudit.action !== "context-participation:sal" ||
          participationAudit.decision !== "allow" || participationAudit.decidedAt > now ||
          (participationAudit.metadata.providerOutcome === "ok") !== (status === "reviewed") || review.attempts.at(-1)?.status !== "pending" ||
          review.attempts.at(-1)?.requestDigest !== review.cognitionParticipation?.requestDigest ||
          participationAudit.metadata.requestDigest !== review.cognitionParticipation?.requestDigest ||
          participationAudit.metadata.attempt !== review.attempts.length)) throw new Error("Profile critic reply does not match its exact attempt.");
      this.writeCriticReview({ ...review, status, completedAt: now, notes, reason, ...(critique ? { critique } : {}),
        ...(review.attempts ? { attempts: [...review.attempts.slice(0, -1), { ...review.attempts.at(-1)!, status: status === "reviewed" ? "ok" : "failed", completedAt: now }] } : {}),
        ...(review.cognitionParticipation ? { cognitionParticipation: { ...review.cognitionParticipation, outcome: status === "reviewed" ? "ok" : "failed" } } : {}) });
      if (participationAudit) this.auditInTransaction(participationAudit);
    }).immediate();
  }

  reviewedWebReports(missionId: string, engagementId: string): readonly ReviewedWebReport[] {
    return this.db.query<Row & { run_id: string; report_digest: Sha256Digest }>("SELECT run_id,report_digest,payload FROM assessment_reviewed_reports WHERE mission_id=? AND engagement_id=? ORDER BY rowid")
      .all(missionId, engagementId).map(row => {
        const edition = JSON.parse(row.payload) as ReviewedWebReport;
        if (!edition.report || typeof edition.report !== "object" || Array.isArray(edition.report)) throw new Error("Reviewed report edition is invalid.");
        const { digest, ...body } = edition.report as Record<string, unknown>;
        if (edition.missionId !== missionId || edition.engagementId !== engagementId || edition.runId !== row.run_id || edition.reportDigest !== row.report_digest ||
            body.missionId !== missionId || body.engagementId !== engagementId || body.runId !== row.run_id || body.schemaVersion !== "web-report-v1" ||
            digest !== row.report_digest || digest !== hashCanonicalValue(body) || typeof edition.markdown !== "string" || typeof edition.pdf !== "string") {
          throw new Error("Reviewed report edition pin mismatch.");
        }
        const approval = this.db.query<{ metadata_json: string }>(
          "SELECT metadata_json FROM audit_log WHERE mission_id=? AND run_id=? AND action='assessment:web-report-review' AND decision='allow' AND decided_at=? AND json_extract(metadata_json,'$.reportDigest')=?"
        ).get(missionId, row.run_id, edition.reviewedAt, row.report_digest);
        if (!approval) throw new Error("Reviewed report approval unavailable.");
        const metadata = JSON.parse(approval.metadata_json);
        if (metadata.exportDigest !== undefined) {
          if (metadata.exportDigest !== exportDigest(edition)) throw new Error("Reviewed export digest mismatch.");
        } else {
          // Legacy editions lack an export pin. Accept only exact deterministic reproductions.
          const expected = renderReviewedWebReport(edition.report as WebReport);
          if (edition.markdown !== expected || edition.pdf !== summaryPdf(expected)) throw new Error("Legacy reviewed export mismatch.");
        }
        return edition;
      });
  }

  approveWebReport(current: () => WebReport | null, operator: string, now: IsoTimestamp, audit: AuditRecord): ReviewedWebReport {
    return this.db.transaction(() => {
      // Re-project while holding the writer lock. The preview may have been reopened since display.
      const report = current();
      if (!report || report.digest !== audit.metadata.reportDigest) throw new Error("Current exact web report required.");
      const markdown = renderReviewedWebReport(report), pdf = summaryPdf(markdown);
      const { digest: reportDigest, ...body } = report;
      if (report.schemaVersion !== "web-report-v1" || hashCanonicalValue(body) !== reportDigest || audit.decision !== "allow" || audit.action !== "assessment:web-report-review" ||
          audit.missionId !== report.missionId || audit.runId !== report.runId || audit.decidedAt !== now || audit.metadata.reportDigest !== reportDigest) throw new Error("Web report digest or authorization mismatch.");
      const { missionId, engagementId, runId } = report;
      const { engagement } = this.currentPins(missionId, engagementId, report.planDigest);
      const run = this.db.query<{ state: string; updated_at: string; pinned_json: string }>("SELECT state,updated_at,pinned_json FROM runs WHERE mission_id=? AND run_id=?").get(missionId, runId);
      engagementTime(now, "report review time");
      if (!isWebLaboratory(engagement.profile) || engagement.digest !== report.engagementDigest || operator !== engagement.operatorIdentity ||
          !run || !["completed", "partial", "failed", "cancelled"].includes(run.state) || run.state !== report.runState || run.updated_at !== report.runUpdatedAt ||
          JSON.parse(run.pinned_json).effectiveSettingsHash !== hashCanonicalValue({ engagement: engagement.digest, plan: report.planDigest }) || now < run.updated_at ||
          typeof markdown !== "string" || typeof pdf !== "string" || markdown.length > 20000 || pdf.length > 100000) throw new Error("Report review requires an exact terminal scoped report and authorized operator.");
      const critic = this.webCriticReview(missionId, runId);
      if (engagement.localReviewer) {
        const validCritic = critic ? critic.status !== "reserved" && report.critic.status === critic.status && report.critic.reviewDigest === hashCanonicalValue(critic) :
          run.state !== "completed" && report.critic.status === "not-run" && report.critic.reviewDigest === null;
        if (!validCritic) throw new Error("Exact reviewer status required for report approval.");
      }
      if (engagement.cognitiveMode) {
        const steps = this.listSteps(missionId, runId);
        const decisions = steps.flatMap(step => step.cognitionDecision ? [step.cognitionDecision] : []);
        const participation = [...steps.flatMap(step => step.cognitionParticipation ? [step.cognitionParticipation] : []),
          ...(critic?.cognitionParticipation ? [critic.cognitionParticipation] : [])];
        const cognitive = report.cognition;
        // A caller can return an old preview. Verify the decision against the store under this lock.
        if (cognitive?.verified) {
          const source = this.missionSource(missionId);
          const heads = source && projectMission(source, Date.parse(now)).assessments;
          const valid = decisions.some(item => {
            if (!currentCognitiveVerification(cognitive.state, item, report.critic.reviewDigest)) return false;
            const head = heads?.find(h => h.hypothesisId === item.parameters.hypothesisId);
            return head?.state === "supported" && !assessmentReviewBlocked(head, item.parameters.revisionId);
          });
          if (!valid) throw new Error("Current supported mission revision required for verification.");
        }
        if (!cognitive || hashCanonicalValue(cognitive.decisions) !== hashCanonicalValue(decisions) ||
            hashCanonicalValue(cognitive.participation) !== hashCanonicalValue(participation) ||
            hashCanonicalValue(cognitive.critique) !== hashCanonicalValue(critic?.critique ?? null) ||
            (run.state === "completed" && !cognitive.verified)) throw new Error("Report must preserve the exact cognitive decisions and review.");
      }
      const existing = this.reviewedWebReports(missionId, engagementId).find(item => item.runId === runId && item.reportDigest === reportDigest);
      if (existing) return existing;
      const edition: ReviewedWebReport = { missionId, engagementId, runId, reportDigest, reviewer: operator, reviewedAt: now, report, markdown, pdf };
      this.db.run("INSERT INTO assessment_reviewed_reports VALUES(?,?,?,?,?)", missionId, engagementId, runId, reportDigest, JSON.stringify(edition));
      this.auditInTransaction({ ...audit, metadata: { ...audit.metadata, exportDigest: exportDigest(edition) } });
      return edition;
    }).immediate();
  }

  listConcerns(missionId: string, engagementId: string): readonly AssessmentConcern[] {
    return this.db.query<Row>("SELECT payload FROM assessment_concerns WHERE mission_id=? AND engagement_id=? ORDER BY rowid")
      .all(missionId, engagementId).map(row => JSON.parse(row.payload) as AssessmentConcern);
  }

  requireConcern(missionId: string, engagementId: string, runId: string, sequence: number, token: string, now: IsoTimestamp,
    kind: AssessmentConcern["kind"], message: string): AssessmentConcern {
    return this.db.transaction(() => {
      this.requireLease(missionId, runId, token, now);
      const step = this.step(missionId, runId, sequence);
      const loop = this.loop(missionId, runId);
      if (!loop || step.engagementId !== engagementId || !["proposed", "thinking", "executing", "failed"].includes(step.status) ||
          (kind === "approval" && !step.action)) throw new Error("Concern outside pending step.");
      const concern: AssessmentConcern = { concernId: deriveStableId("concern", [missionId, runId, sequence, kind]), missionId,
        engagementId, runId, step: sequence, planDigest: loop.plan_digest as Sha256Digest, kind, message,
        state: "open", recordedAt: now, resolvedAt: null, resolvedBy: null };
      this.db.run("INSERT INTO assessment_concerns VALUES(?,?,?,?)", missionId, engagementId, concern.concernId, JSON.stringify(concern));
      if (kind === "approval" || kind === "review") this.updateStep({ ...step, status: "awaiting-approval" });
      return concern;
    }).immediate();
  }

  resolveConcern(missionId: string, engagementId: string, concernId: string, operator: string, now: IsoTimestamp): AssessmentConcern {
    return this.db.transaction(() => {
      const row = this.db.query<Row>("SELECT payload FROM assessment_concerns WHERE mission_id=? AND engagement_id=? AND concern_id=?")
        .get(missionId, engagementId, concernId);
      const concern = row ? JSON.parse(row.payload) as AssessmentConcern : null;
      if (!concern || concern.state !== "open") throw new Error("Concern is unavailable.");
      const { engagement, plan } = this.currentPins(missionId, engagementId, concern.planDigest);
      if (operator !== engagement.operatorIdentity || now < concern.recordedAt || now >= engagement.authorization.validUntil) throw new Error("Concern approval denied.");
      const run = this.db.query<{ state: string; cancellation_requested_at: string | null }>(
        "SELECT state,cancellation_requested_at FROM runs WHERE mission_id=? AND run_id=?").get(missionId, concern.runId);
      if (concern.kind === "approval" && (!run || !["running", "suspended"].includes(run.state) || run.cancellation_requested_at)) {
        throw new Error("Concern action can no longer be approved.");
      }
      const step = this.step(missionId, concern.runId, concern.step);
      if (concern.kind === "approval") {
        if (step.status !== "awaiting-approval" || !step.action) throw new Error("Pending action missing.");
        this.requireApprovedPlan(missionId, engagementId, plan.digest, now);
        const phase = this.assertActionScope(step.action, engagement, plan);
        const kind = engagement.automation;
        const binding = kind === "action" ? assessmentActionDigest(step.action) : hashCanonicalValue({ planDigest: plan.digest, phase });
        this.addApproval(engagement, plan, kind, binding, operator, now, engagement.authorization.validUntil);
      } else if (step.status === "awaiting-approval") {
        this.updateStep({ ...step, status: "completed", finishedAt: now, reason: "Operator reviewed concern." });
      }
      const resolved: AssessmentConcern = { ...concern, state: "resolved", resolvedAt: now, resolvedBy: operator };
      this.db.run("UPDATE assessment_concerns SET payload=? WHERE mission_id=? AND concern_id=?", JSON.stringify(resolved), missionId, concernId);
      return resolved;
    }).immediate();
  }

}
