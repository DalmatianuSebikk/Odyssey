/**
 * DISCOVERY phishing-website-analysis — deterministic mock draft.
 *
 * Converts the rule-based assessment into an untrusted draft claim. It reads
 * only the bounded evidence AE-35 selected and treats capture text (including
 * prompt-like instructions) as inert data. The result is still validated by
 * CHANDRA and DISCOVERY before anything is accepted.
 */

import { buildMockDraft } from "../shared/index.ts";
import type { MockDraftSynthesisInput, MockDraftSynthesisResult } from "../types.ts";
import { assessPhishing } from "./assess.ts";
import type { PhishingLabel } from "./declaration.ts";
import { PHISHING_DCS_VERSION, PHISHING_DOMAIN_ID, PHISHING_DOMAIN_REVISION } from "./declaration.ts";

function statementFor(label: PhishingLabel, details: string): string {
  if (label === "supported-suspicion") return `Supported suspicion from offline synthetic captures: ${details}`;
  if (label === "inconclusive") return `Inconclusive: ${details}`;
  return `No supported suspicion in the supplied captures: ${details} This is not a declaration that the website is safe or legitimate.`;
}

export function synthesizePhishingMockDraft(input: MockDraftSynthesisInput): MockDraftSynthesisResult<string> {
  const assessment = assessPhishing(input.questionId, input.scopedEvidence, input.unsupportedRepresentations);
  if (!assessment.ok) {
    return {
      ok: false,
      code: assessment.issues[0]?.code ?? assessment.errorKind,
      message: assessment.rationale,
    };
  }
  return buildMockDraft({
    input,
    domainId: PHISHING_DOMAIN_ID,
    domainRevision: PHISHING_DOMAIN_REVISION,
    dcsVersion: PHISHING_DCS_VERSION,
    label: assessment.expectedLabel,
    statement: statementFor(assessment.expectedLabel, assessment.rationale),
    certainty: assessment.expectedLabel === "inconclusive" ? "unknown" : "evidence-backed",
    supportingCitations: assessment.requiredSupportingCitations,
    contradictoryCitations: assessment.requiredContradictoryCitations,
    missingPrerequisites: assessment.missingPrerequisites,
    limitations: assessment.limitations,
    environmentalConditions: ["Offline synthetic captures only; no URL was visited and nothing was executed."],
  });
}
