/**
 * DISCOVERY shared DCS helpers (M2): pin resolution and representation
 * classification driven entirely by a static declaration. Registration and
 * classification never grant execution permission (DISCOVERY.md, OWNERSHIP.md).
 */

import { resolveQuestionRequiredRoles } from "../../contracts/index.ts";
import type { DcsDeclaration } from "../../contracts/index.ts";
import type { DomainPinRequest, DomainPinResolution, RepresentationClassification } from "../types.ts";

export type SharedPinErrorCode =
  | "unsupported-domain"
  | "unsupported-domain-revision"
  | "unsupported-dcs-version"
  | "unsupported-question"
  | "unimplemented-question";

/**
 * Resolves a pinned domain/revision/DCS/question against a declaration.
 * Never guesses or falls back on mismatches.
 */
export function resolveDeclaredPin(declaration: DcsDeclaration, request: DomainPinRequest): DomainPinResolution {
  if (request.domainId !== declaration.domainId) {
    return {
      ok: false,
      code: "unsupported-domain",
      message: `Unsupported domain "${request.domainId}"; this declaration implements only "${declaration.domainId}".`,
    };
  }
  if (request.domainRevision !== declaration.domainRevision) {
    return {
      ok: false,
      code: "unsupported-domain-revision",
      message: `Unsupported domain revision "${request.domainRevision}" for "${request.domainId}"; pinned revision is "${declaration.domainRevision}".`,
    };
  }
  if (request.dcsVersion !== declaration.dcsVersion) {
    return {
      ok: false,
      code: "unsupported-dcs-version",
      message: `Unsupported DCS version "${request.dcsVersion}"; pinned version is "${declaration.dcsVersion}".`,
    };
  }
  const question = declaration.questions.find((entry) => entry.questionId === request.questionId);
  if (!question) {
    return {
      ok: false,
      code: "unsupported-question",
      message: `Unsupported question "${request.questionId}" for domain "${request.domainId}" rev "${request.domainRevision}".`,
    };
  }
  if (!declaration.implementedQuestionIds.includes(question.questionId)) {
    return {
      ok: false,
      code: "unimplemented-question",
      message: `Question "${question.questionId}" is declared by domain "${request.domainId}" rev "${request.domainRevision}" but has no implementation; no capability is guessed.`,
    };
  }
  return { ok: true, declaration, question };
}

export interface DeclaredRepresentationInput {
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly questionId: string;
}

/**
 * Classifies a selected artifact representation for a pinned question.
 * Unsupported representations are recorded as unavailable; they never support claims.
 */
export function classifyDeclaredRepresentation(
  declaration: DcsDeclaration,
  input: DeclaredRepresentationInput,
  mediaTypeReason?: string,
): RepresentationClassification {
  if (!declaration.supportedArtifactKinds.includes(input.artifactKind)) {
    return {
      supported: false,
      code: "unsupported-artifact-kind",
      reason: `Artifact kind "${input.artifactKind}" is not declared by domain "${declaration.domainId}" rev "${declaration.domainRevision}".`,
      requiredByQuestion: false,
    };
  }
  if (!declaration.supportedMediaTypes.includes(input.mediaType)) {
    return {
      supported: false,
      code: "unsupported-media-type",
      reason:
        mediaTypeReason ??
        `Media type "${input.mediaType}" for artifact kind "${input.artifactKind}" is an unsupported representation under DCS ${declaration.dcsVersion}; no summary is substituted.`,
      requiredByQuestion: resolveQuestionRequiredRoles(declaration, input.questionId).includes(input.artifactKind),
    };
  }
  return { supported: true };
}
