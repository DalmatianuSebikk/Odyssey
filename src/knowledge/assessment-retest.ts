import { canonicalJson } from "../contracts/canonical.ts";
import type { AccountFindingEvidencePin, AssessmentRetestComparison, AssessmentRetestLink, RemediationRecord } from "../contracts/assessment-retest.ts";
import type { AccountAssessmentProjection } from "../discovery/assessment-profiles.ts";

/** A verified finding uses exactly two independent context acquisitions. The
 * derived comparison retains original identities rather than copying the old
 * finding into a newly authorized run. */
export function verifiedAccountEvidence(projection: AccountAssessmentProjection): readonly AccountFindingEvidencePin[] {
  if (!projection.verified || projection.outcome === "inconclusive" || projection.attempts.length !== 2) throw new Error("Account finding requires two verified context observations.");
  const pins: AccountFindingEvidencePin[] = [];
  for (const context of ["anonymous", "reader"] as const) {
    const attempt = projection.attempts.find(item => item.context === context);
    if (!attempt?.verified || attempt.status !== "succeeded" || !attempt.evidenceId || !attempt.contentHash || !attempt.actionDigest || !attempt.actionId) {
      throw new Error("Account finding evidence is unavailable.");
    }
    const pin = projection.evidencePins.find(item => item.evidenceId === attempt.evidenceId && item.contentHash === attempt.contentHash);
    if (!pin) throw new Error("Account finding evidence pin is unavailable.");
    pins.push({ context, actionId: attempt.actionId, actionDigest: attempt.actionDigest, runId: pin.runId, evidenceId: pin.evidenceId, contentHash: pin.contentHash });
  }
  if (new Set(pins.map(pin => pin.evidenceId)).size !== 2 || new Set(pins.map(pin => pin.actionId)).size !== 2 ||
      new Set(pins.map(pin => pin.runId)).size !== 1) throw new Error("Account finding contexts must bind distinct acquisitions of the same run.");
  return pins;
}

/** Only exact independently derived evidence references from the reviewed
 * edition can become the original finding of a remediation event. */
export function reviewedAccountFinding(reportProfile: unknown, projection: AccountAssessmentProjection): readonly AccountFindingEvidencePin[] {
  if (!reportProfile || typeof reportProfile !== "object" || Array.isArray(reportProfile)) throw new Error("Reviewed account finding is missing.");
  const profile = reportProfile as Record<string, unknown>;
  if (profile.profile !== "account-context-v1" || profile.verified !== true || !profile.account || typeof profile.account !== "object" || Array.isArray(profile.account) ||
      projection.outcome !== "exposed") throw new Error("Reviewed account exposure is not independently established.");
  const reviewed = profile.account as AccountAssessmentProjection;
  const expected = verifiedAccountEvidence(projection);
  if (reviewed.profile !== projection.profile || reviewed.method !== projection.method || reviewed.grantDigest !== projection.grantDigest ||
      reviewed.outcome !== projection.outcome || !reviewed.verified || canonicalJson(verifiedAccountEvidence(reviewed)) !== canonicalJson(expected)) {
    throw new Error("Reviewed account finding differs from the original observations.");
  }
  return expected;
}

/** Closed comparison vocabulary, independent of HAL/SAL conclusions and the
 * operator's remediation attestation. Failed or incomplete runs stay unresolved. */
export function compareAccountRetest(remediation: RemediationRecord, link: AssessmentRetestLink, state: "untested" | "incomplete" | "completed",
  originalIntact: boolean, current: AccountAssessmentProjection | null): AssessmentRetestComparison {
  let status: AssessmentRetestComparison["status"] = "inconclusive";
  let reason: AssessmentRetestComparison["reason"] = "authorization-or-evidence-unavailable";
  let currentOutcome: AssessmentRetestComparison["currentOutcome"] = "inconclusive";
  let currentEvidence: readonly AccountFindingEvidencePin[] = [];
  if (state === "untested" && originalIntact) {
    status = "untested";
    reason = "run-not-terminal";
    currentOutcome = null;
  } else if (state === "incomplete" && originalIntact) {
    reason = "run-incomplete";
  } else if (state === "completed" && originalIntact && current?.verified && current.outcome !== "inconclusive") {
    const evidence = verifiedAccountEvidence(current);
    if (evidence.every(pin => pin.runId === link.runId && remediation.originalEvidence.every(old => old.evidenceId !== pin.evidenceId && old.actionId !== pin.actionId))) {
      currentEvidence = evidence;
      currentOutcome = current.outcome;
      status = current.outcome === "protected" ? "resolved" : "persists";
      reason = current.outcome === "protected" ? "observed-protection" : "observed-exposure";
    }
  }
  return {
    remediationId: remediation.remediationId, retestId: link.retestId, findingId: remediation.findingId,
    parentRunId: link.parentRunId, originalEngagementId: remediation.engagementId, originalReportDigest: remediation.reportDigest,
    originalOutcome: remediation.originalOutcome, originalEvidence: remediation.originalEvidence,
    runId: link.runId, engagementId: link.engagementId, engagementDigest: link.engagementDigest, planDigest: link.planDigest,
    currentOutcome, currentEvidence, status, verified: status === "resolved" || status === "persists", reason,
  };
}
