import { hashCanonicalValue } from "../contracts/canonical.ts";
import { engagementHash, engagementId, engagementTime } from "../contracts/engagement.ts";
import { OFFLINE_CONTROL_TELEMETRY_BYTES } from "../contracts/offline-control-evidence.ts";
import type { AssessmentQualificationStatus } from "../monolith/assessment-qualification.ts";

export const OFFLINE_CONTROL_METHOD_REVISION = "offline-control-evidence-v1:1";
export const OFFLINE_CONTROL_PROFILE_DIGEST = hashCanonicalValue({ method: OFFLINE_CONTROL_METHOD_REVISION, evidence: "offline-control-telemetry-v1", delivery: "none", toolEffect: "minimized-local-verification", network: false });

/** Preserve the original no-provider profile pin for legacy admissions. */
function profileDigest(qualification: AssessmentQualificationStatus) {
  const handling = qualification.scope.dataHandling;
  if (handling.classification === "declared-sanitized" && handling.providerDelivery === "none" && !handling.acquisition) return OFFLINE_CONTROL_PROFILE_DIGEST;
  return hashCanonicalValue({ baseProfile: OFFLINE_CONTROL_PROFILE_DIGEST, classification: handling.classification,
    delivery: handling.providerDelivery, acquisition: handling.acquisition ?? "owner-supplied-file" });
}

export function prepareOfflineAdmission(qualification: AssessmentQualificationStatus, receiptDigest: unknown, operator: unknown, reviewer: unknown, confirmed: boolean, now: string) {
  engagementTime(now, "admission time");
  if (qualification.status !== "recorded" || now < qualification.recordedAt || now >= qualification.scope.authorization.validUntil || now >= qualification.scope.dataHandling.retainUntil ||
      !confirmed || engagementHash(receiptDigest, "qualification receipt digest") !== qualification.receiptDigest ||
      engagementId(operator, "operator") !== qualification.scope.operatorIdentity || engagementId(reviewer, "reviewer") !== qualification.scope.authorization.approvedBy) {
    throw new Error("Active qualification, exact receipt, named operator and authorization reviewer confirmation are required.");
  }
  if (qualification.scope.artifacts.some(pin => pin.byteLength > OFFLINE_CONTROL_TELEMETRY_BYTES)) throw new Error("A candidate artifact exceeds the qualified telemetry format limit.");
  if (qualification.scope.operatorIdentity === qualification.scope.authorization.approvedBy || qualification.scope.assetIds.some(asset => !qualification.scope.artifacts.some(pin => pin.assetId === asset))) throw new Error("An independent named reviewer and pinned evidence for each included asset are required.");
  const body = { schemaVersion: "offline-assessment-admission-v1" as const, qualificationId: qualification.scope.qualificationId, receiptDigest: qualification.receiptDigest,
    scopeDigest: qualification.scopeDigest, authorizationDigest: qualification.scope.authorization.documentDigest, operator: qualification.scope.operatorIdentity,
    reviewer: qualification.scope.authorization.approvedBy, reviewedAt: now, method: qualification.scope.method, profileDigest: profileDigest(qualification),
    providerDelivery: qualification.scope.dataHandling.providerDelivery, networkAuthorized: false as const, authorizationVerification: "named-reviewer-attestation-and-exact-document-pin" as const };
  return { ...body, digest: hashCanonicalValue(body) };
}

export type OfflineAdmission = ReturnType<typeof prepareOfflineAdmission>;

export function assertOfflineOperation(qualification: AssessmentQualificationStatus, admission: OfflineAdmission, digest: unknown, operator: unknown, now: string): void {
  engagementTime(now, "operation time");
  if (qualification.status !== "recorded" || now < admission.reviewedAt || now >= qualification.scope.authorization.validUntil || now >= qualification.scope.dataHandling.retainUntil ||
      qualification.receiptDigest !== admission.receiptDigest || qualification.scopeDigest !== admission.scopeDigest || admission.profileDigest !== profileDigest(qualification) ||
      engagementHash(digest, "admission digest") !== admission.digest || engagementId(operator, "operator") !== admission.operator || admission.providerDelivery !== qualification.scope.dataHandling.providerDelivery || admission.networkAuthorized !== false) {
    throw new Error("Offline operation denied by current scope, admission, identity or time window.");
  }
}
