import { hashCanonicalValue } from "../contracts/canonical.ts";
import { assessmentActionDigest } from "../contracts/assessment-action.ts";
import type { AssessmentPlanRevision, EngagementRevision } from "../contracts/engagement.ts";
import type { EvidenceRecord, RunRecord } from "../contracts/types.ts";
import type { AssessmentActionReceipt, WebCriticReview } from "../monolith/engagement.ts";
import { projectAccountAssessment, projectControlAssessment, type AccountAssessmentProjection, type ControlAssessmentProjection } from "./assessment-profiles.ts";

export type ProfileAssessment =
  | { readonly profile: "account-context-v1"; readonly verified: boolean; readonly account: AccountAssessmentProjection }
  | { readonly profile: "control-evidence-v1"; readonly verified: boolean; readonly control: ControlAssessmentProjection };

/** A qualified domain method consumes only exact current-plan action receipts and evidence. */
export function projectAssessmentProfile(engagement: EngagementRevision, plan: AssessmentPlanRevision, run: RunRecord,
  receipts: readonly AssessmentActionReceipt[], evidence: readonly EvidenceRecord[]): ProfileAssessment | null {
  const profile = engagement.assessmentProfile;
  if (!profile || run.missionId !== engagement.missionId || plan.engagementDigest !== engagement.digest || run.pinned.effectiveSettingsHash !== hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest })) return null;
  const capability = profile === "account-context-v1" ? "account.read" : "control.inspect";
  const scope = { missionId: run.missionId, engagementId: engagement.engagementId, engagementDigest: engagement.digest, planDigest: plan.digest, runId: run.runId };
  const attempts = receipts.filter(item => item.action.capabilityId === capability && item.action.missionId === scope.missionId && item.action.runId === run.runId &&
    item.action.engagementDigest === engagement.digest && item.action.planDigest === plan.digest && item.action.actorRole === "hal" &&
    item.actionDigest === assessmentActionDigest(item.action) && plan.phases.some(phase => phase.phaseId === item.action.phaseId && phase.capabilities.includes(capability)))
    .map(item => ({ actionId: item.action.actionId, actionDigest: item.actionDigest, status: item.status, parameters: item.action.parameters,
      evidence: evidence.find(record => record.evidenceId === item.evidenceId && record.runId === run.runId) ?? null }));
  if (profile === "account-context-v1" && engagement.accountGrant) {
    const account = projectAccountAssessment(engagement.accountGrant, scope, attempts);
    return { profile, verified: account.verified, account };
  }
  if (profile === "control-evidence-v1") {
    const control = projectControlAssessment(scope, attempts);
    return { profile, verified: control.verified, control };
  }
  return null;
}

export function profileEvidencePins(assessment: ProfileAssessment) {
  return assessment.profile === "account-context-v1" ? assessment.account.evidencePins : assessment.control.evidencePins;
}

export function profileConclusion(assessment: ProfileAssessment) {
  return assessment.profile === "account-context-v1" ? assessment.account.outcome : assessment.control.outcome;
}

/** Independently validate a configured profile review against the same primary evidence. */
export function profileReviewMatches(assessment: ProfileAssessment | null, review: WebCriticReview | null): boolean {
  const interpretation = review?.critique?.profileInterpretation;
  if (!assessment?.verified || review?.status !== "reviewed" || !interpretation || interpretation.profile !== assessment.profile || interpretation.conclusion !== profileConclusion(assessment)) return false;
  const expected = profileEvidencePins(assessment).map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash }));
  return expected.length === interpretation.evidencePins.length && expected.every(pin => interpretation.evidencePins.some(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash));
}
