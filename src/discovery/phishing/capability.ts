/**
 * DISCOVERY phishing-website-analysis — capability wiring (rev 0.1).
 *
 * Static registration plus the support validator. Registration never grants
 * execution permission; validation decides whether a draft is supported by the
 * scoped evidence (existing IDs alone never satisfy support).
 */

import type {
  DraftClaim,
  DomainSupportValidationResult,
  EvidenceCitation,
  EvidenceRecord,
  UnsupportedRepresentationRecord,
  ValidationIssue,
} from "../../contracts/index.ts";
import {
  citationsMatchAssessment,
  compareDraftToAssessment,
  makesSafetyClaim,
  resolveDeclaredPin,
} from "../shared/index.ts";
import type { DomainCapability, DomainPinRequest, DomainPinResolution, RepresentationClassification } from "../types.ts";
import { assessPhishing } from "./assess.ts";
import {
  PHISHING_DCS_DECLARATION,
  PHISHING_DCS_VERSION,
  PHISHING_DOMAIN_ID,
  PHISHING_DOMAIN_REVISION,
  classifyPhishingRepresentation,
  isPhishingLabel,
} from "./declaration.ts";
import { inspectPhishingArtifact } from "./fixtures.ts";
import { synthesizePhishingMockDraft } from "./mock-draft.ts";
import { PHISHING_REASONING_PRODUCER } from "./reasoning.ts";

/** Rules handed to HAL as trusted framing. They guide drafting; validation below is what is enforced. */
export const PHISHING_RULES_SUMMARY: readonly string[] = [
  "Work only from the supplied synthetic captures. URLs are data: never visit, resolve, render, submit, or fetch anything.",
  "Impersonation: a brand mention served from a host that is neither equal to nor a subdomain of a host listed as legitimate for that brand supports supported-suspicion.",
  "Collection intent: a password form, a credential-themed link, or a redirect chain whose destination is outside the claimed brand's legitimate hosts supports supported-suspicion.",
  "A missing page, a missing brand reference, a missing URL context, an unmatched or conflicting brand reference, an unknown destination identity, or an unknown final destination yields inconclusive with the matching missing-prerequisite code. Never guess.",
  "Cite exactly the fields that decide the answer, for example /url, /brandMentions/<i>, /forms/<j>, /links/<k>, /steps/<k>, /finalDestinationKnown, /brand, /legitimateHosts. Do not cite whole documents, text excerpts, titles, or unrelated fields.",
  "Never state that a website is safe, legitimate, trusted, or \"not phishing\". no-supported-suspicion means only that no suspicion is supported by the supplied captures.",
  "Screenshots are an unsupported modality: never describe them, and carry every supplied limitation verbatim.",
  "Use only the labels supported-suspicion, no-supported-suspicion, inconclusive. Keep severity and exploitability \"unknown\" and certainty at most \"evidence-backed\".",
];

function rejected(
  issues: readonly ValidationIssue[],
  expectedLabel: string | null,
  rationale: string,
  required?: { supporting: readonly EvidenceCitation[]; contradictory: readonly EvidenceCitation[] },
): DomainSupportValidationResult<string> {
  return {
    supported: false,
    expectedLabel,
    issues,
    requiredSupportingCitations: required?.supporting ?? [],
    requiredContradictoryCitations: required?.contradictory ?? [],
    missingPrerequisites: [],
    requiredLimitations: [],
    rationale,
  };
}

function resolveDraftPin(draft: DraftClaim<string>): ReturnType<typeof resolveDeclaredPin> {
  return resolveDeclaredPin(PHISHING_DCS_DECLARATION, {
    domainId: draft.domainId,
    domainRevision: draft.domainRevision,
    dcsVersion: draft.dcsVersion,
    questionId: draft.questionId,
  });
}

/**
 * Validates that a draft label is supported by the scoped evidence: correct pin,
 * honest labelling, an exact citation set, and every required prerequisite and
 * limitation carried. Returns the evidence a faithful draft must cite.
 */
export function validatePhishingDraftSupport(
  draft: DraftClaim<string>,
  scopedEvidence: readonly EvidenceRecord[],
  unsupportedRepresentations: readonly UnsupportedRepresentationRecord[] = [],
): DomainSupportValidationResult<string> {
  const pin = resolveDraftPin(draft);
  if (!pin.ok) return rejected([{ code: pin.code, message: pin.message }], null, pin.message);

  const issues: ValidationIssue[] = [];
  if (!isPhishingLabel(draft.domainLabel)) issues.push({ code: "invalid-domain-label", message: `"${String(draft.domainLabel)}" is not a phishing-website-analysis label.` });
  if (!draft.synthetic || (draft.attribution.actorKind === "mock-model" && !draft.attribution.syntheticMock)) {
    issues.push({ code: "non-synthetic-draft", message: "Synthetic-milestone drafts must be explicitly marked synthetic (and mock drafts marked syntheticMock)." });
  }
  if (draft.certainty === "confirmed") issues.push({ code: "forbidden-confirmed-certainty", message: "Offline captures cannot confirm phishing; certainty must stay below \"confirmed\"." });
  if (draft.exploitability !== "unknown") issues.push({ code: "forbidden-exploitability-claim", message: "Phishing analysis does not assess exploitability; keep it \"unknown\"." });
  if (makesSafetyClaim(draft.statement)) {
    issues.push({ code: "forbidden-safety-claim", message: "Drafts must never declare a website safe, legitimate, trusted, or \"not phishing\"." });
  }

  const missionEvidence = scopedEvidence.filter((record) => record.missionId === draft.missionId);
  const foreign = scopedEvidence.filter((record) => record.missionId !== draft.missionId);
  for (const record of foreign) issues.push({ code: "foreign-mission-evidence", message: `Evidence "${record.evidenceId}" belongs to another mission and was excluded.`, evidenceId: record.evidenceId });

  const assessment = assessPhishing(draft.questionId, missionEvidence, unsupportedRepresentations);
  if (!assessment.ok) return rejected([...issues, ...assessment.issues], null, assessment.rationale);

  const requiredSupporting = assessment.requiredSupportingCitations;
  const requiredContradictory = assessment.requiredContradictoryCitations;
  issues.push(...compareDraftToAssessment(draft, assessment));

  const supported = issues.length === 0 && citationsMatchAssessment(draft, assessment);
  return {
    supported,
    expectedLabel: assessment.expectedLabel,
    issues,
    requiredSupportingCitations: requiredSupporting,
    requiredContradictoryCitations: requiredContradictory,
    missingPrerequisites: assessment.missingPrerequisites,
    requiredLimitations: assessment.limitations,
    rationale: supported ? "Label, citations, prerequisites and limitations match the scoped evidence." : assessment.rationale,
  };
}

export const PHISHING_CAPABILITY: DomainCapability<string> = {
  declaration: PHISHING_DCS_DECLARATION,
  rulesSummary: PHISHING_RULES_SUMMARY,
  resolvePin: (request: DomainPinRequest): DomainPinResolution => resolveDeclaredPin(PHISHING_DCS_DECLARATION, request),
  classifyRepresentation: classifyPhishingRepresentation,
  inspectArtifactStructure: inspectPhishingArtifact,
  validateDraftSupport: validatePhishingDraftSupport,
  synthesizeMockDraft: synthesizePhishingMockDraft,
  reasoningProducer: PHISHING_REASONING_PRODUCER,
};
