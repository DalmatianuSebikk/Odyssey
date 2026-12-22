/**
 * DISCOVERY domain: phishing-website-analysis (rev 0.1, DCS 0.1) — M2 static declaration.
 *
 * Offline synthetic captures only. Registration and classification never grant
 * execution permission: visiting URLs, DNS/reputation lookups, rendering, form
 * submission, and credential collection stay forbidden.
 */

import { classifyDeclaredRepresentation, resolveDeclaredPin } from "../shared/index.ts";
import type { DcsDeclaration, DcsQuestionSpec } from "../../contracts/index.ts";
import type { DomainPinRequest, DomainPinResolution, RepresentationClassification } from "../types.ts";

export const PHISHING_DOMAIN_ID = "phishing-website-analysis";
export const PHISHING_DOMAIN_REVISION = "0.1";
export const PHISHING_DCS_VERSION = "0.1";

export const PHISHING_PAGE_SCHEMA = "m2-dom-capture-v1";
export const PHISHING_REDIRECT_SCHEMA = "m2-redirect-chain-v1";
export const PHISHING_BRAND_SCHEMA = "m2-brand-reference-v1";

export const PHISHING_LABELS = ["supported-suspicion", "no-supported-suspicion", "inconclusive"] as const;
export type PhishingLabel = (typeof PHISHING_LABELS)[number];

export const PHISHING_ARTIFACT_KINDS = ["page", "brand-reference", "redirect-chain", "screenshot"] as const;
export type PhishingArtifactKind = (typeof PHISHING_ARTIFACT_KINDS)[number];

export function isPhishingLabel(value: unknown): value is PhishingLabel {
  return typeof value === "string" && (PHISHING_LABELS as readonly string[]).includes(value);
}

const COMMON_NON_GOALS: readonly string[] = [
  "Declaring whether a website is safe, legitimate, or trusted",
  "Visiting URLs, resolving DNS, or querying reputation services",
  "Rendering pages, executing scripts, or submitting forms",
  "Judging intent from appearance alone (logos and password fields prove nothing by themselves)",
];

const PHISHING_QUESTIONS: readonly DcsQuestionSpec[] = [
  {
    questionId: "impersonation",
    description:
      "Does the captured page claim a brand identity while being served from a host that is not one of that brand's legitimate hosts?",
    nonGoals: COMMON_NON_GOALS,
    outputLabels: PHISHING_LABELS,
    requiredEvidenceRoles: ["page", "brand-reference"],
  },
  {
    questionId: "collection-intent",
    description:
      "Does the captured page direct credential-like input, or credential-themed links, to a destination outside the claimed brand's legitimate hosts?",
    nonGoals: [...COMMON_NON_GOALS, "Submitting forms or collecting credentials"],
    outputLabels: PHISHING_LABELS,
  },
];

export const PHISHING_DCS_DECLARATION: DcsDeclaration = {
  domainId: PHISHING_DOMAIN_ID,
  domainRevision: PHISHING_DOMAIN_REVISION,
  dcsVersion: PHISHING_DCS_VERSION,
  status: "m2-synthetic",
  implementedQuestionIds: ["impersonation", "collection-intent"],
  supportedArtifactKinds: PHISHING_ARTIFACT_KINDS,
  supportedMediaTypes: ["application/json"],
  questions: PHISHING_QUESTIONS,
  requiredEvidenceRoles: ["page"],
  optionalEvidenceRoles: ["brand-reference", "redirect-chain", "screenshot"],
  allowedOperations: ["fixture.read", "persistence.write", "mock.reason"],
  forbiddenOperations: [
    "url.visit",
    "dns.lookup",
    "reputation.lookup",
    "page.render",
    "script.execute",
    "form.submit",
    "credential.collect",
    "download.exec",
    "shell.exec",
    "network.fetch",
  ],
  contextPriorityOrder: ["page", "brand-reference", "redirect-chain", "screenshot"],
  locatorSyntax: "json-pointer",
  versionSemanticsId: "not-applicable",
};

export function resolvePhishingDomainPin(request: DomainPinRequest): DomainPinResolution {
  return resolveDeclaredPin(PHISHING_DCS_DECLARATION, request);
}

const SCREENSHOT_UNSUPPORTED_REASON =
  "Screenshot images are an unsupported modality in DCS 0.1; ODYSSEY does not view, describe, OCR, or substitute text for image content.";

export function classifyPhishingRepresentation(input: {
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly questionId: string;
}): RepresentationClassification {
  return classifyDeclaredRepresentation(
    PHISHING_DCS_DECLARATION,
    input,
    input.artifactKind === "screenshot" ? SCREENSHOT_UNSUPPORTED_REASON : undefined,
  );
}
