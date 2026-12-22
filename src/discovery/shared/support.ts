/**
 * DISCOVERY shared support-validation helpers (M2): exact citation-set
 * comparison and claim-honesty checks. Correct IDs and structure are
 * necessary, not proof of support; existing evidence alone never satisfies it.
 */

import type {
  DraftClaim,
  EvidenceCitation,
  MissingPrerequisite,
  ValidationIssue,
} from "../../contracts/index.ts";

/** Order-independent identity of one citation. */
export function citationKey(citation: EvidenceCitation): string {
  return `${citation.evidenceId}:${citation.contentHash}:${citation.role}:${citation.locator}`;
}

export function sortedCitationKeys(citations: readonly EvidenceCitation[]): string[] {
  return citations.map(citationKey).sort();
}

/** True when both lists cite exactly the same evidence, hash, role and locator (order-free, no duplicates). */
export function sameCitationSet(actual: readonly EvidenceCitation[], expected: readonly EvidenceCitation[]): boolean {
  const left = sortedCitationKeys(actual);
  const right = sortedCitationKeys(expected);
  if (left.length !== right.length || new Set(left).size !== left.length) return false;
  return left.every((key, index) => key === right[index]);
}

export function missingPrerequisiteCodes(prerequisites: readonly MissingPrerequisite[]): Set<string> {
  return new Set(prerequisites.map((prerequisite) => prerequisite.code));
}

const SAFETY_CLAIM =
  /\b(?:is|are|was|were)\s+(?:a\s+|an\s+)?(?:safe|legitimate|genuine|trusted|benign|secure|clean|vulnerability-free)\b|\bit's\s+(?:a\s+|an\s+)?(?:safe|legitimate|genuine|trusted|benign|secure|clean)\b|\bnot\s+(?:a\s+|an\s+)?(?:phishing|malicious|a scam)\b|\b(?:has|have|had|having|contains?|contained)\s+no\s+(?:known\s+)?(?:vulnerabilit(?:y|ies)|security\s+(?:issues?|flaws?))\b|\bno\s+vulnerabilit(?:y|ies)\s+(?:was\s+|were\s+)?(?:found|present|exists?)\b|\bprovably\s+\w+/gi;
const NEGATION_WITHIN = /\b(?:not|never|no|cannot|can't|nothing)\b/i;

/**
 * Detects affirmative safety declarations ("is safe", "is legitimate", "not phishing",
 * "no vulnerabilities were found") while tolerating explicit disclaimers such as
 * "does not mean the site is safe".
 */
export function makesSafetyClaim(statement: string): boolean {
  for (const match of statement.matchAll(SAFETY_CLAIM)) {
    const index = match.index ?? 0;
    const before = statement.slice(Math.max(0, index - 40), index);
    if (!NEGATION_WITHIN.test(before)) return true;
  }
  return false;
}

/** The part of a domain assessment that a faithful draft must reproduce exactly. */
export interface AssessmentLike {
  readonly expectedLabel: string;
  readonly requiredSupportingCitations: readonly EvidenceCitation[];
  readonly requiredContradictoryCitations: readonly EvidenceCitation[];
  readonly missingPrerequisites: readonly MissingPrerequisite[];
  readonly limitations: readonly string[];
  readonly rationale: string;
}

/**
 * Compares a draft with the evidence-backed assessment: every citation must be
 * one of the deciding citations, every deciding citation must be present, and
 * the label, missing prerequisites and limitations must be carried.
 */
export function compareDraftToAssessment(draft: DraftClaim<string>, assessment: AssessmentLike): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  const requiredSupportingKeys = new Set(sortedCitationKeys(assessment.requiredSupportingCitations));
  const requiredContradictoryKeys = new Set(sortedCitationKeys(assessment.requiredContradictoryCitations));
  const draftSupportingKeys = new Set(draft.supportingCitations.map(citationKey));
  const draftContradictoryKeys = new Set(draft.contradictoryCitations.map(citationKey));

  for (const citation of draft.supportingCitations) {
    const key = citationKey(citation);
    if (!requiredSupportingKeys.has(key)) {
      issues.push({
        code: "irrelevant-citation",
        message: `Supporting citation ${citation.evidenceId}${citation.locator} does not belong to the evidence that decides this answer.`,
        evidenceId: citation.evidenceId,
        locator: citation.locator,
      });
    }
  }
  for (const citation of draft.contradictoryCitations) {
    const key = citationKey(citation);
    if (!requiredContradictoryKeys.has(key)) {
      issues.push({
        code: "unsupported-contradictory-citation",
        message: `Contradictory citation ${citation.evidenceId}${citation.locator} is not evidence that points the other way.`,
      });
    }
  }
  if (new Set(draft.supportingCitations.map(citationKey)).size !== draft.supportingCitations.length) {
    issues.push({ code: "duplicate-citation", message: "A supporting citation is listed more than once." });
  }
  if (new Set(draft.contradictoryCitations.map(citationKey)).size !== draft.contradictoryCitations.length) {
    issues.push({ code: "duplicate-citation", message: "A contradictory citation is listed more than once." });
  }
  for (const key of requiredSupportingKeys) {
    if (!draftSupportingKeys.has(key)) {
      issues.push({ code: "missing-required-citation", message: `A citation required by the evidence (${key}) is missing from supporting citations.` });
    }
  }
  for (const key of requiredContradictoryKeys) {
    if (!draftContradictoryKeys.has(key)) {
      issues.push({ code: "missing-contradictory-citation", message: `Conflicting evidence (${key}) must be cited as contradictory.` });
    }
  }
  if (draft.domainLabel !== assessment.expectedLabel) {
    issues.push({
      code: "label-unsupported",
      message: `Label "${String(draft.domainLabel)}" is not supported. The evidence supports "${assessment.expectedLabel}": ${assessment.rationale}`,
    });
  }

  const draftCodes = missingPrerequisiteCodes(draft.missingPrerequisites);
  for (const prerequisite of assessment.missingPrerequisites) {
    if (!draftCodes.has(prerequisite.code)) {
      issues.push({ code: "missing-required-prerequisite-limitation", message: `Draft must carry missing prerequisite "${prerequisite.code}": ${prerequisite.description}` });
    }
  }
  for (const limitation of assessment.limitations) {
    if (!draft.limitations.includes(limitation)) {
      issues.push({ code: "missing-limitation", message: `Draft must carry this limitation verbatim: ${limitation}` });
    }
  }
  return issues;
}

/** True only when both citation lists match the assessment exactly (order-free, no duplicates). */
export function citationsMatchAssessment(draft: DraftClaim<string>, assessment: AssessmentLike): boolean {
  return (
    draft.supportingCitations.length === assessment.requiredSupportingCitations.length &&
    draft.contradictoryCitations.length === assessment.requiredContradictoryCitations.length &&
    sameCitationSet(draft.supportingCitations, assessment.requiredSupportingCitations) &&
    sameCitationSet(draft.contradictoryCitations, assessment.requiredContradictoryCitations)
  );
}
