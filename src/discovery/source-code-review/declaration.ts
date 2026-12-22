/**
 * DISCOVERY source-code-review — static declaration (rev 0.1, DCS 0.1).
 *
 * A preliminary, offline synthetic domain: a declared line-level heuristic
 * decides whether untrusted input reaches a declared dangerous operation in one
 * target function. No code is ever executed, built, installed or evaluated.
 * Registration never grants execution permission.
 */

import type { DcsDeclaration } from "../../contracts/index.ts";
import { classifyDeclaredRepresentation, resolveDeclaredPin } from "../shared/index.ts";
import type { DomainPinRequest, DomainPinResolution, RepresentationClassification } from "../types.ts";

export const CODE_REVIEW_DOMAIN_ID = "source-code-review";
export const CODE_REVIEW_DOMAIN_REVISION = "0.1";
export const CODE_REVIEW_DCS_VERSION = "0.1";
export const CODE_REVIEW_CONTRACT_SCHEMA = "m2-review-contract-v1";
export const CODE_REVIEW_HEURISTIC_ID = "py-line-guard-v1";
export const CODE_REVIEW_QUESTION_ID = "trust-boundary-path";

export const CODE_REVIEW_LABELS = [
  "unguarded-path",
  "guarded-path",
  "ambiguous-path",
  "no-path-observed",
  "inconclusive",
] as const;
export type CodeReviewLabel = (typeof CODE_REVIEW_LABELS)[number];

export const CODE_REVIEW_ARTIFACT_KINDS = ["review-contract", "source-file"] as const;
export const CODE_REVIEW_SOURCE_MEDIA_TYPE = "text/x-python";

export function isCodeReviewLabel(value: unknown): value is CodeReviewLabel {
  return typeof value === "string" && (CODE_REVIEW_LABELS as readonly string[]).includes(value);
}

export const CODE_REVIEW_DCS_DECLARATION: DcsDeclaration = {
  domainId: CODE_REVIEW_DOMAIN_ID,
  domainRevision: CODE_REVIEW_DOMAIN_REVISION,
  dcsVersion: CODE_REVIEW_DCS_VERSION,
  status: "m2-synthetic",
  implementedQuestionIds: [CODE_REVIEW_QUESTION_ID],
  supportedArtifactKinds: [...CODE_REVIEW_ARTIFACT_KINDS],
  supportedMediaTypes: ["application/json", CODE_REVIEW_SOURCE_MEDIA_TYPE],
  questions: [
    {
      questionId: CODE_REVIEW_QUESTION_ID,
      description:
        "Does the declared untrusted input reach a declared dangerous operation in the target function without a guard line in between (line-level heuristic)?",
      nonGoals: [
        "semantic-data-flow-proof",
        "whole-program-analysis",
        "build-test-or-package-execution",
        "vulnerability-confirmation",
      ],
      outputLabels: CODE_REVIEW_LABELS,
      requiredEvidenceRoles: ["review-contract", "source-file"],
    },
  ],
  requiredEvidenceRoles: ["review-contract", "source-file"],
  optionalEvidenceRoles: [],
  allowedOperations: ["fixture.read", "persistence.local"],
  forbiddenOperations: [
    "shell.exec",
    "subprocess.exec",
    "build.exec",
    "test.exec",
    "package.install",
    "code.evaluate",
    "network.fetch",
    "exploit.exec",
    "credential.collect",
  ],
  contextPriorityOrder: ["review-contract", "source-file"],
  locatorSyntax: "line-range",
  versionSemanticsId: "not-applicable",
};

export function resolveCodeReviewPin(request: DomainPinRequest): DomainPinResolution {
  return resolveDeclaredPin(CODE_REVIEW_DCS_DECLARATION, request);
}

/**
 * Classifies a selected representation. Unsupported files never fail a review
 * run: they produce an explicit inconclusive result and a limitation instead.
 */
export function classifyCodeReviewRepresentation(input: {
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly questionId: string;
}): RepresentationClassification {
  const classification = classifyDeclaredRepresentation(
    CODE_REVIEW_DCS_DECLARATION,
    input,
    `Media type "${input.mediaType}" for artifact kind "${input.artifactKind}" is an unsupported representation under DCS ${CODE_REVIEW_DCS_VERSION}: only JSON review contracts and Python source text can be reviewed; no summary, transcription, or translation is substituted.`,
  );
  if (classification.supported || classification.code === "unsupported-artifact-kind") return classification;
  return { ...classification, requiredByQuestion: false };
}
