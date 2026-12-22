import { deriveStableId, hashCanonicalValue } from "./canonical.ts";
import { engagementHash, engagementId, engagementText, engagementTime, strictRecord } from "./engagement.ts";
import { ASSESSMENT_ACCOUNT_METHOD, ASSESSMENT_ACCOUNT_SERVICE } from "./assessment-session.ts";
import type { IsoTimestamp, Sha256Digest } from "./types.ts";

/** An immutable pin to an independently observed account-context acquisition. */
export interface AccountFindingEvidencePin {
  readonly context: "anonymous" | "reader";
  readonly actionId: string;
  readonly actionDigest: Sha256Digest;
  readonly runId: string;
  readonly evidenceId: string;
  readonly contentHash: Sha256Digest;
}

export interface AssessmentRemediationInput {
  readonly missionId: string;
  readonly engagementId: string;
  readonly runId: string;
  readonly reportDigest: Sha256Digest;
  readonly owner: string;
  readonly mitigation: string;
  readonly operator: string;
  readonly dueDate?: string;
}

export interface RemediationRecord extends AssessmentRemediationInput {
  readonly schemaVersion: "assessment-remediation-v1";
  readonly remediationId: string;
  readonly findingId: string;
  readonly engagementDigest: Sha256Digest;
  readonly planDigest: Sha256Digest;
  readonly method: "account-control-v1";
  readonly originalOutcome: "exposed";
  readonly originalEvidence: readonly AccountFindingEvidencePin[];
  /** Operator attestation. Verification follows in a separately authorized run. */
  readonly status: "remediation-reported";
  readonly recordedAt: IsoTimestamp;
  readonly digest: Sha256Digest;
}

export interface AssessmentRetestInput {
  readonly missionId: string;
  readonly remediationId: string;
  readonly engagementId: string;
  readonly engagementDigest: Sha256Digest;
  readonly planDigest: Sha256Digest;
  readonly operator: string;
}

export interface AssessmentRetestLink extends AssessmentRetestInput {
  readonly schemaVersion: "assessment-retest-link-v1";
  readonly retestId: string;
  readonly runId: string;
  readonly parentRunId: string;
  readonly originalEngagementId: string;
  readonly originalReportDigest: Sha256Digest;
  readonly findingId: string;
  readonly recordedAt: IsoTimestamp;
  readonly digest: Sha256Digest;
}

export interface AssessmentRetestComparison {
  readonly remediationId: string;
  readonly retestId: string;
  readonly findingId: string;
  readonly parentRunId: string;
  readonly originalEngagementId: string;
  readonly originalReportDigest: Sha256Digest;
  readonly originalOutcome: "exposed";
  readonly originalEvidence: readonly AccountFindingEvidencePin[];
  readonly runId: string;
  readonly engagementId: string;
  readonly engagementDigest: Sha256Digest;
  readonly planDigest: Sha256Digest;
  readonly currentOutcome: "exposed" | "protected" | "inconclusive" | null;
  readonly currentEvidence: readonly AccountFindingEvidencePin[];
  readonly status: "resolved" | "persists" | "inconclusive" | "untested";
  readonly verified: boolean;
  readonly reason: "authorization-or-evidence-unavailable" | "run-not-terminal" | "run-incomplete" | "observed-protection" | "observed-exposure";
}

/** Account method and target are fixed for the initial laboratory. A finding
 * identity survives separate acquisitions, review editions and retests. */
export function accountVisibilityFindingId(missionId: string): string {
  return deriveStableId("engfinding", [engagementId(missionId, "mission ID"), ASSESSMENT_ACCOUNT_METHOD, ASSESSMENT_ACCOUNT_SERVICE, "protected-control-visibility"]);
}

function operatorText(value: unknown, label: string, maximum: number): string {
  const text = engagementText(value, label, maximum).trim();
  if (/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(text)) throw new Error(`Invalid ${label}.`);
  return text;
}

export function parseAssessmentRemediationInput(input: unknown): AssessmentRemediationInput {
  const r = strictRecord(input, ["missionId", "engagementId", "runId", "reportDigest", "owner", "mitigation", "operator", "dueDate"], "assessment remediation");
  let dueDate: string | undefined;
  if (r.dueDate !== undefined) {
    if (typeof r.dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.dueDate) ||
        !Number.isFinite(Date.parse(r.dueDate)) || new Date(r.dueDate).toISOString().slice(0, 10) !== r.dueDate) throw new Error("Invalid remediation due date.");
    dueDate = r.dueDate;
  }
  return {
    missionId: engagementId(r.missionId, "mission ID"), engagementId: engagementId(r.engagementId, "engagement ID"), runId: engagementId(r.runId, "run ID"),
    reportDigest: engagementHash(r.reportDigest, "original reviewed report"), owner: operatorText(r.owner, "remediation owner", 256),
    mitigation: operatorText(r.mitigation, "remediation mitigation", 2048), operator: operatorText(r.operator, "operator identity", 256),
    ...(dueDate === undefined ? {} : { dueDate }),
  };
}

export function parseAssessmentRetestInput(input: unknown): AssessmentRetestInput {
  const r = strictRecord(input, ["missionId", "remediationId", "engagementId", "engagementDigest", "planDigest", "operator"], "assessment retest");
  return {
    missionId: engagementId(r.missionId, "mission ID"), remediationId: engagementId(r.remediationId, "remediation ID"),
    engagementId: engagementId(r.engagementId, "new engagement ID"), engagementDigest: engagementHash(r.engagementDigest, "new engagement"),
    planDigest: engagementHash(r.planDigest, "new plan"), operator: operatorText(r.operator, "operator identity", 256),
  };
}

/** Validate immutable records on read as well as write. */
export function assertRemediationDigest(record: RemediationRecord): void {
  const { digest, ...body } = record;
  engagementTime(record.recordedAt, "remediation record time");
  if (record.schemaVersion !== "assessment-remediation-v1" || hashCanonicalValue(body) !== digest ||
      record.remediationId !== deriveStableId("remediation", [record.missionId, record.runId, record.reportDigest]) ||
      record.findingId !== accountVisibilityFindingId(record.missionId)) throw new Error("Remediation pin mismatch.");
}

export function assertRetestDigest(record: AssessmentRetestLink): void {
  const { digest, ...body } = record;
  engagementTime(record.recordedAt, "retest registration time");
  if (record.schemaVersion !== "assessment-retest-link-v1" || hashCanonicalValue(body) !== digest ||
      record.retestId !== deriveStableId("retest", [record.missionId, record.remediationId, record.engagementId, record.planDigest]) ||
      record.runId !== deriveStableId("engrun", [record.missionId, record.engagementId, record.planDigest]) ||
      record.findingId !== accountVisibilityFindingId(record.missionId)) throw new Error("Retest pin mismatch.");
}
