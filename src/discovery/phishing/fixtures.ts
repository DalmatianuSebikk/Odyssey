/**
 * DISCOVERY phishing-website-analysis — strict fixture parsers.
 *
 * Parses synthetic JSON captures. Every declared field is required, nothing is
 * defaulted, and non-synthetic content is rejected. Pure functions only.
 * Screenshots are never parsed or substituted: they are an unsupported modality.
 */

import { failField, itemReader, parseSyntheticSchema, reader, rejectFixture, runFixtureParse } from "../shared/index.ts";
import type { FixtureParseFailure } from "../shared/index.ts";
import type { ArtifactStructureInspection } from "../types.ts";
import {
  PHISHING_BRAND_SCHEMA,
  PHISHING_DCS_DECLARATION,
  PHISHING_PAGE_SCHEMA,
  PHISHING_REDIRECT_SCHEMA,
} from "./declaration.ts";

export interface PageField {
  readonly name: string | null;
  readonly type: string;
}

export interface PageForm {
  readonly action: string | null;
  readonly method: string | null;
  readonly fields: readonly PageField[];
}

export interface PageLink {
  readonly href: string | null;
  readonly text: string | null;
}

/** Synthetic DOM capture of one page. `url` is the address the capture was taken from. */
export interface DomCapture {
  readonly pageId: string;
  readonly url: string | null;
  readonly capturedAt: string | null;
  readonly title: string | null;
  readonly brandMentions: readonly string[];
  readonly forms: readonly PageForm[];
  readonly links: readonly PageLink[];
  readonly textExcerpt: string | null;
  readonly screenshotRef: string | null;
}

export interface RedirectStep {
  readonly step: number;
  readonly url: string | null;
  readonly statusCode: number | null;
}

export interface RedirectChain {
  readonly chainId: string;
  readonly pageId: string | null;
  readonly steps: readonly RedirectStep[];
  readonly finalDestinationKnown: boolean;
}

/** Operator-supplied statement of which hosts legitimately serve a brand. */
export interface BrandReference {
  readonly brand: string;
  readonly legitimateHosts: readonly string[];
  readonly notes: string | null;
}

export type PhishingArtifact =
  | { readonly kind: "page"; readonly document: DomCapture }
  | { readonly kind: "redirect-chain"; readonly document: RedirectChain }
  | { readonly kind: "brand-reference"; readonly document: BrandReference };

export type PhishingParseResult =
  | { readonly ok: true; readonly artifact: PhishingArtifact }
  | {
      readonly ok: false;
      readonly errorKind: "malformed-fixture" | "unsupported-representation";
      readonly failure: FixtureParseFailure;
    };

function parseDomCapture(rawContent: string): DomCapture {
  const parsed = parseSyntheticSchema(rawContent, PHISHING_PAGE_SCHEMA);
  if (!parsed.ok) rejectFixture(parsed.failure);
  const document = parsed.value;
  const root = reader(document);
  const forms = root.array("forms").map((form, index) => {
    const r = itemReader(form, `/forms/${index}`);
    const fields = r.array("fields").map((field, fieldIndex) => {
      const f = itemReader(field, `/forms/${index}/fields/${fieldIndex}`);
      return { name: f.nullableString("name"), type: f.string("type") };
    });
    return { action: r.nullableString("action"), method: r.nullableString("method"), fields };
  });
  const links = root.array("links").map((link, index) => {
    const r = itemReader(link, `/links/${index}`);
    return { href: r.nullableString("href"), text: r.nullableString("text") };
  });
  return {
    pageId: root.string("pageId"),
    url: root.nullableString("url"),
    capturedAt: root.nullableString("capturedAt"),
    title: root.nullableString("title"),
    brandMentions: root.stringArray("brandMentions"),
    forms,
    links,
    textExcerpt: root.nullableString("textExcerpt"),
    screenshotRef: root.nullableString("screenshotRef"),
  };
}

function parseRedirectChain(rawContent: string): RedirectChain {
  const parsed = parseSyntheticSchema(rawContent, PHISHING_REDIRECT_SCHEMA);
  if (!parsed.ok) rejectFixture(parsed.failure);
  const root = reader(parsed.value);
  const steps = root.array("steps").map((step, index) => {
    const r = itemReader(step, `/steps/${index}`);
    return { step: r.integer("step"), url: r.nullableString("url"), statusCode: r.nullableInteger("statusCode") };
  });
  return {
    chainId: root.string("chainId"),
    pageId: root.nullableString("pageId"),
    steps,
    finalDestinationKnown: root.boolean("finalDestinationKnown"),
  };
}

function parseBrandReference(rawContent: string): BrandReference {
  const parsed = parseSyntheticSchema(rawContent, PHISHING_BRAND_SCHEMA);
  if (!parsed.ok) rejectFixture(parsed.failure);
  const root = reader(parsed.value);
  const legitimateHosts = root.stringArray("legitimateHosts");
  if (legitimateHosts.length === 0) {
    failField("/legitimateHosts", "A brand reference must list at least one legitimate host; nothing is assumed.");
  }
  return { brand: root.string("brand"), legitimateHosts, notes: root.nullableString("notes") };
}

const UNSUPPORTED_MEDIA_REASON =
  "Only structured JSON captures are supported in DCS 0.1; images and raw HTML are not interpreted and no summary is substituted.";

/** Parses one synthetic phishing artifact by declared kind. */
export function parsePhishingArtifact(input: {
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly rawContent: string;
}): PhishingParseResult {
  if (!(PHISHING_DCS_DECLARATION.supportedArtifactKinds as readonly string[]).includes(input.artifactKind)) {
    return {
      ok: false,
      errorKind: "unsupported-representation",
      failure: {
        code: "unsupported-artifact-kind",
        path: "",
        message: `Artifact kind "${input.artifactKind}" is not declared by phishing-website-analysis.`,
      },
    };
  }
  if (input.mediaType !== "application/json") {
    return {
      ok: false,
      errorKind: "unsupported-representation",
      failure: { code: "unsupported-media-type", path: "", message: UNSUPPORTED_MEDIA_REASON },
    };
  }
  const attempt = runFixtureParse((): PhishingArtifact => {
    switch (input.artifactKind) {
      case "page":
        return { kind: "page", document: parseDomCapture(input.rawContent) };
      case "redirect-chain":
        return { kind: "redirect-chain", document: parseRedirectChain(input.rawContent) };
      case "brand-reference":
        return { kind: "brand-reference", document: parseBrandReference(input.rawContent) };
      default:
        return failField("", `Artifact kind "${input.artifactKind}" has no structured parser.`);
    }
  });
  if (attempt.ok) return { ok: true, artifact: attempt.value };
  return { ok: false, errorKind: "malformed-fixture", failure: attempt.failure };
}

/** Harness-facing structural inspection (runs before evidence is ingested). */
export function inspectPhishingArtifact(input: {
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly rawContent: string;
}): ArtifactStructureInspection {
  const parsed = parsePhishingArtifact(input);
  if (parsed.ok) return { ok: true };
  return {
    ok: false,
    errorKind: parsed.errorKind,
    code: parsed.failure.code,
    message: `${parsed.failure.path === "" ? "" : `${parsed.failure.path}: `}${parsed.failure.message}`,
  };
}
