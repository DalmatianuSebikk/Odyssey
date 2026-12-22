import { parseAssessmentQualificationScope, type AssessmentQualificationReceipt, type AssessmentQualificationRevocation } from "../contracts/assessment-qualification.ts";
import { hashCanonicalValue } from "../contracts/canonical.ts";
import { engagementHash, engagementId, engagementTime } from "../contracts/engagement.ts";
import type { IsoTimestamp } from "../contracts/types.ts";

/** CHANDRA's planning gate is distinct from authorizeAssessmentAction. Only the latter governs executable engagement actions. */
export function previewAssessmentQualification(input: unknown, now: IsoTimestamp) {
  const scope = parseAssessmentQualificationScope(input);
  engagementTime(now, "preflight time");
  if (now < scope.authorization.validFrom || now >= scope.authorization.validUntil || now >= scope.dataHandling.retainUntil) {
    throw new Error("Candidate authorization or retention is outside its validity window.");
  }
  return { scope, scopeDigest: hashCanonicalValue(scope), status: "preflight-valid" as const, executionAuthorized: false as const,
    authorizationVerification: "operator-declaration" as const };
}


/** Confirm a previously reviewed digest with the exact operator identity. The
 * resulting receipt is planning metadata and cannot authorize a capability. */
export function attestAssessmentQualification(input: unknown, digest: unknown, operator: unknown, confirmed: boolean, now: IsoTimestamp): AssessmentQualificationReceipt {
  const preview = previewAssessmentQualification(input, now);
  if (!confirmed || engagementHash(digest, "reviewed scope digest") !== preview.scopeDigest ||
      engagementId(operator, "attesting operator") !== preview.scope.operatorIdentity) throw new Error("An exact reviewed scope, matching operator and explicit confirmation are required.");
  const body: Omit<AssessmentQualificationReceipt, "receiptDigest"> = { schemaVersion: "assessment-qualification-receipt-v1", scope: preview.scope,
    scopeDigest: preview.scopeDigest, recordedAt: now, recordedBy: preview.scope.operatorIdentity, executionAuthorized: false, authorizationVerification: "operator-declaration" };
  return { ...body, receiptDigest: hashCanonicalValue(body) };
}

export function revokeAssessmentQualification(receipt: AssessmentQualificationReceipt, digest: unknown, operator: unknown, now: IsoTimestamp): AssessmentQualificationRevocation {
  engagementTime(now, "revocation time");
  if (engagementHash(digest, "qualification receipt digest") !== receipt.receiptDigest || engagementId(operator, "revoking operator") !== receipt.recordedBy ||
      now < receipt.recordedAt) throw new Error("Exact qualification receipt and recording operator required for revocation.");
  const body: Omit<AssessmentQualificationRevocation, "digest"> = { schemaVersion: "assessment-qualification-revocation-v1", qualificationId: receipt.scope.qualificationId,
    receiptDigest: receipt.receiptDigest, revokedAt: now, revokedBy: receipt.recordedBy };
  return { ...body, digest: hashCanonicalValue(body) };
}
