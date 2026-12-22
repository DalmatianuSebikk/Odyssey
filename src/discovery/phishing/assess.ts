/**
 * DISCOVERY phishing-website-analysis — deterministic rule-based assessment.
 *
 * Works only from scoped, already-ingested synthetic evidence. Every label is
 * derived from cited capture fields; anything unresolved yields `inconclusive`
 * with an explicit reason. No label ever declares a website safe. Pure
 * functions: URLs are parsed as data and never visited.
 */

import { resolveQuestionRequiredRoles } from "../../contracts/index.ts";
import type {
  EvidenceCitation,
  EvidenceLocator,
  EvidenceRecord,
  MissingPrerequisite,
  UnsupportedRepresentationRecord,
  ValidationIssue,
} from "../../contracts/index.ts";
import { citationKey } from "../shared/index.ts";
import { PHISHING_DCS_DECLARATION } from "./declaration.ts";
import type { BrandReference, DomCapture, RedirectChain } from "./fixtures.ts";
import type { PhishingLabel } from "./declaration.ts";
import { parsePhishingArtifact } from "./fixtures.ts";

export type PhishingUnresolvedCode =
  | "missing-page"
  | "missing-brand-reference"
  | "missing-url-context"
  | "no-matching-brand-reference"
  | "conflicting-brand-references"
  | "destination-identity-unknown"
  | "unresolved-destination"
  | "missing-destination";

export type PhishingAssessment =
  | {
      readonly ok: true;
      readonly expectedLabel: PhishingLabel;
      readonly requiredSupportingCitations: readonly EvidenceCitation[];
      readonly requiredContradictoryCitations: readonly EvidenceCitation[];
      readonly missingPrerequisites: readonly MissingPrerequisite[];
      readonly limitations: readonly string[];
      readonly rationale: string;
    }
  | {
      readonly ok: false;
      readonly errorKind: "malformed-fixture" | "unsupported-representation" | "unsupported-question";
      readonly issues: readonly ValidationIssue[];
      readonly rationale: string;
    };

const UNRESOLVED_DESCRIPTIONS: Record<PhishingUnresolvedCode, string> = {
  "missing-page": "No captured page was supplied, so the question cannot be answered.",
  "missing-brand-reference": "No brand reference was supplied, so the legitimate hosts of the claimed brand are unknown.",
  "missing-url-context": "The page has no usable URL context, so its host or destination cannot be judged.",
  "no-matching-brand-reference": "No brand reference covers the brand the page claims.",
  "conflicting-brand-references": "Brand references disagree about the legitimate hosts of the claimed brand.",
  "destination-identity-unknown": "No brand reference identifies the legitimate hosts for the page's claimed identity, so the destination cannot be judged.",
  "unresolved-destination": "The destination could not be resolved from the supplied URL context.",
  "missing-destination": "The redirect chain does not establish where the flow ends.",
};

const CREDENTIAL_LINK_TEXT = /\b(log\s?in|sign\s?in|password|credential|account|verify|secure\s?login)\b/i;

interface LoadedPage {
  readonly record: EvidenceRecord;
  readonly data: DomCapture;
}

interface LoadedChain {
  readonly record: EvidenceRecord;
  readonly data: RedirectChain;
}

interface LoadedBrand {
  readonly record: EvidenceRecord;
  readonly data: BrandReference;
}

interface Loaded {
  readonly pages: readonly LoadedPage[];
  readonly chains: readonly LoadedChain[];
  readonly brands: readonly LoadedBrand[];
}

type Finding =
  | { readonly kind: "suspicion"; readonly detail: string; readonly citations: readonly EvidenceCitation[] }
  | {
      readonly kind: "unresolved";
      readonly code: PhishingUnresolvedCode;
      readonly detail: string;
      readonly citations: readonly EvidenceCitation[];
      readonly contradictory: readonly EvidenceCitation[];
    }
  | { readonly kind: "clear"; readonly detail: string; readonly citations: readonly EvidenceCitation[] };

function failed(
  errorKind: "malformed-fixture" | "unsupported-representation" | "unsupported-question",
  code: string,
  message: string,
  extra: readonly ValidationIssue[] = [],
): PhishingAssessment {
  return { ok: false, errorKind, issues: [{ code, message }, ...extra], rationale: message };
}

const cite = (record: EvidenceRecord, locator: EvidenceLocator): EvidenceCitation => ({
  evidenceId: record.evidenceId,
  contentHash: record.contentHash,
  role: record.artifactKind,
  locator,
});

function dedupe(citations: readonly EvidenceCitation[]): EvidenceCitation[] {
  const seen = new Set<string>();
  const out: EvidenceCitation[] = [];
  for (const citation of citations) {
    const key = citationKey(citation);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(citation);
  }
  return out;
}

/** Lower-cased hostname of a URL treated as data; null when absent or unparsable. Never visited. */
export function hostOf(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Resolves a form action (absolute, relative, or absent) against the page URL. */
function destinationOf(action: string | null, pageUrl: string | null): { readonly url: string; readonly host: string } | null {
  if (pageUrl === null) return null;
  try {
    const target = action === null ? new URL(pageUrl) : new URL(action, pageUrl);
    const host = target.hostname.toLowerCase();
    return host === "" ? null : { url: target.href, host };
  } catch {
    return null;
  }
}

/** A host is legitimate for a brand when it equals, or is a subdomain of, a declared legitimate host. */
export function isLegitimateHost(host: string, brands: readonly LoadedBrand[]): boolean {
  return brands.some((brand) =>
    brand.data.legitimateHosts.some((declared) => {
      const legitimate = declared.trim().toLowerCase();
      return legitimate !== "" && (host === legitimate || host.endsWith(`.${legitimate}`));
    }),
  );
}

function load(scopedEvidence: readonly EvidenceRecord[]): { readonly ok: true; readonly loaded: Loaded } | { readonly ok: false; readonly issues: ValidationIssue[] } {
  const pages: LoadedPage[] = [];
  const chains: LoadedChain[] = [];
  const brands: LoadedBrand[] = [];
  const issues: ValidationIssue[] = [];
  const ordered = [...scopedEvidence].sort(
    (left, right) => left.contentHash.localeCompare(right.contentHash) || left.evidenceId.localeCompare(right.evidenceId),
  );
  for (const record of ordered) {
    const parsed = parsePhishingArtifact({
      artifactKind: record.artifactKind,
      mediaType: record.mediaType,
      rawContent: record.rawContent,
    });
    if (!parsed.ok) {
      issues.push({
        code: "malformed-evidence",
        message: `Evidence "${record.evidenceId}" is not a valid ${record.artifactKind}: ${parsed.failure.message}`,
        evidenceId: record.evidenceId,
      });
      continue;
    }
    if (parsed.artifact.kind === "page") pages.push({ record, data: parsed.artifact.document });
    else if (parsed.artifact.kind === "redirect-chain") chains.push({ record, data: parsed.artifact.document });
    else brands.push({ record, data: parsed.artifact.document });
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, loaded: { pages, chains, brands } };
}

function brandsForMention(mention: string, brands: readonly LoadedBrand[]): readonly LoadedBrand[] {
  const wanted = mention.trim().toLowerCase();
  return brands.filter((brand) => brand.data.brand.trim().toLowerCase() === wanted);
}

function brandsFor(page: LoadedPage, brands: readonly LoadedBrand[]): readonly LoadedBrand[] {
  const mentions = new Set(page.data.brandMentions.map((mention) => mention.trim().toLowerCase()));
  return brands.filter((brand) => mentions.has(brand.data.brand.trim().toLowerCase()));
}

/** Citations establishing the page's claimed identity and the hosts that are legitimate for it. */
function identityCitations(page: LoadedPage, brands: readonly LoadedBrand[]): EvidenceCitation[] {
  return [
    cite(page.record, "/url"),
    ...page.data.brandMentions.map((_mention, index) => cite(page.record, `/brandMentions/${index}`)),
    ...brands.flatMap((brand) => [cite(brand.record, "/brand"), cite(brand.record, "/legitimateHosts")]),
  ];
}

function assessImpersonation(page: LoadedPage, brands: readonly LoadedBrand[]): Finding[] {
  const findings: Finding[] = [];
  const { data, record } = page;
  if (data.brandMentions.length === 0) {
    return [
      {
        kind: "clear",
        detail: `Page "${data.pageId}" claims no brand identity, so there is no identity to impersonate.`,
        citations: [cite(record, "/url"), cite(record, "/brandMentions")],
      },
    ];
  }
  data.brandMentions.forEach((mention, index) => {
    const context = [cite(record, "/url"), cite(record, `/brandMentions/${index}`)];
    const host = hostOf(data.url);
    if (host === null) {
      findings.push({ kind: "unresolved", code: "missing-url-context", detail: `Page "${data.pageId}" mentions "${mention}" but has no usable URL context.`, citations: context, contradictory: [] });
      return;
    }
    const references = brandsForMention(mention, brands);
    if (references.length === 0) {
      findings.push({ kind: "unresolved", code: "no-matching-brand-reference", detail: `Page "${data.pageId}" mentions "${mention}", but no brand reference covers that brand.`, citations: context, contradictory: [] });
      return;
    }
    const referenceCitations = references.flatMap((brand) => [cite(brand.record, "/brand"), cite(brand.record, "/legitimateHosts")]);
    const distinctHostLists = new Set(
      references.map((brand) => [...brand.data.legitimateHosts].map((entry) => entry.trim().toLowerCase()).sort().join("|")),
    );
    if (distinctHostLists.size > 1) {
      findings.push({
        kind: "unresolved",
        code: "conflicting-brand-references",
        detail: `Brand references disagree about the legitimate hosts of "${mention}".`,
        citations: [...context, ...references.map((brand) => cite(brand.record, "/brand"))],
        contradictory: references.map((brand) => cite(brand.record, "/legitimateHosts")),
      });
      return;
    }
    if (isLegitimateHost(host, references)) {
      findings.push({
        kind: "clear",
        detail: `Page "${data.pageId}" mentions "${mention}" and is served from "${host}", a legitimate host for that brand.`,
        citations: [...context, ...referenceCitations],
      });
      return;
    }
    findings.push({
      kind: "suspicion",
      detail: `Page "${data.pageId}" presents "${mention}" but is served from "${host}", which is not a legitimate host for that brand.`,
      citations: [...context, ...referenceCitations],
    });
  });
  return findings;
}

const isCredentialForm = (form: DomCapture["forms"][number]): boolean => form.fields.some((field) => field.type.toLowerCase() === "password");

function assessCollectionIntent(page: LoadedPage, brands: readonly LoadedBrand[], chains: readonly LoadedChain[]): Finding[] {
  const findings: Finding[] = [];
  const { data, record } = page;
  const references = brandsFor(page, brands);
  const referenceCitations = references.flatMap((brand) => [cite(brand.record, "/brand"), cite(brand.record, "/legitimateHosts")]);
  const claimCitations = [
    ...data.brandMentions.map((_mention, index) => cite(record, `/brandMentions/${index}`)),
    ...referenceCitations,
  ];
  const unresolved = (code: PhishingUnresolvedCode, detail: string, citations: readonly EvidenceCitation[]) =>
    findings.push({ kind: "unresolved", code, detail, citations, contradictory: [] });

  // Conflicting references leave it undecidable whether any destination is on-brand.
  const claimsCredentials =
    data.forms.some(isCredentialForm) ||
    data.links.some((link) => link.text !== null && CREDENTIAL_LINK_TEXT.test(link.text));
  if (claimsCredentials && new Set(references.map((brand) => [...brand.data.legitimateHosts].map((entry) => entry.trim().toLowerCase()).sort().join("|"))).size > 1) {
    findings.push({
      kind: "unresolved",
      code: "conflicting-brand-references",
      detail: `Brand references for the brand claimed by page "${data.pageId}" disagree about its legitimate hosts, so where its credentials go cannot be judged.`,
      citations: [cite(record, "/url"), ...claimCitations],
      contradictory: references.map((brand) => cite(brand.record, "/legitimateHosts")),
    });
  }

  data.forms.forEach((form, index) => {
    if (!isCredentialForm(form)) return;
    const formCitation = cite(record, `/forms/${index}`);
    if (data.url === null) return unresolved("missing-url-context", `Page "${data.pageId}" collects a password but has no URL context.`, [cite(record, "/url"), formCitation]);
    if (references.length === 0) return unresolved("destination-identity-unknown", `No brand reference identifies the legitimate hosts for page "${data.pageId}", so the destination of its password form cannot be judged.`, [cite(record, "/url"), cite(record, "/brandMentions"), formCitation]);
    const destination = destinationOf(form.action, data.url);
    if (destination === null) return unresolved("unresolved-destination", `The destination of the password form on page "${data.pageId}" could not be resolved.`, [cite(record, "/url"), formCitation]);
    if (isLegitimateHost(destination.host, references)) {
      findings.push({ kind: "clear", detail: `Password form ${index} on page "${data.pageId}" posts to "${destination.host}", a legitimate host for the claimed brand.`, citations: [cite(record, "/url"), formCitation, ...claimCitations] });
      return;
    }
    findings.push({
      kind: "suspicion",
      detail: `Password form ${index} on page "${data.pageId}" posts to "${destination.host}", which is not a legitimate host for the claimed brand.`,
      citations: [cite(record, "/url"), formCitation, ...claimCitations],
    });
  });

  for (const chain of chains) {
    if (chain.data.pageId !== data.pageId || !data.forms.some(isCredentialForm)) continue;
    if (!chain.data.finalDestinationKnown) {
      findings.push({
        kind: "unresolved",
        code: "missing-destination",
        detail: `The redirect chain for page "${data.pageId}" does not establish where the flow ends.`,
        citations: [cite(chain.record, "/finalDestinationKnown"), cite(chain.record, "/steps"), ...data.forms.flatMap((form, index) => (isCredentialForm(form) ? [cite(record, `/forms/${index}`)] : []))],
        contradictory: [],
      });
      continue;
    }
    const last = [...chain.data.steps].sort((left, right) => left.step - right.step).at(-1);
    if (!last || last.url === null) {
      findings.push({ kind: "unresolved", code: "unresolved-destination", detail: `The redirect chain for page "${data.pageId}" has no final URL.`, citations: [cite(chain.record, "/steps"), cite(chain.record, "/finalDestinationKnown")], contradictory: [] });
      continue;
    }
    const host = hostOf(last.url);
    if (host === null) {
      findings.push({ kind: "unresolved", code: "unresolved-destination", detail: `The final URL of the redirect chain for page "${data.pageId}" is not usable.`, citations: [cite(chain.record, "/steps"), cite(chain.record, "/finalDestinationKnown")], contradictory: [] });
      continue;
    }
    const stepIndex = chain.data.steps.indexOf(last);
    const lastStep = cite(chain.record, `/steps/${stepIndex}`);
    if (references.length === 0) {
      unresolved("destination-identity-unknown", `No brand reference identifies the legitimate hosts for page "${data.pageId}", so the final destination of its redirect chain cannot be judged.`, [lastStep, cite(record, "/brandMentions")]);
      continue;
    }
    if (isLegitimateHost(host, references)) {
      findings.push({ kind: "clear", detail: `The redirect chain for page "${data.pageId}" ends at "${host}", a legitimate host for the claimed brand.`, citations: [lastStep, ...claimCitations] });
    } else {
      findings.push({ kind: "suspicion", detail: `The redirect chain for page "${data.pageId}" ends at "${host}", which is not a legitimate host for the claimed brand, after a page that collects a password.`, citations: [lastStep, cite(record, "/url"), ...claimCitations] });
    }
  }

  data.links.forEach((link, index) => {
    if (link.text === null || !CREDENTIAL_LINK_TEXT.test(link.text)) return;
    const linkCitation = cite(record, `/links/${index}`);
    if (link.href === null) return;
    const host = hostOf(link.href);
    if (host === null) return unresolved("unresolved-destination", `Credential-themed link "${link.text}" on page "${data.pageId}" has a destination that cannot be resolved.`, [linkCitation]);
    if (references.length === 0) return unresolved("destination-identity-unknown", `No brand reference identifies the legitimate hosts for page "${data.pageId}", so the destination of its credential-themed link cannot be judged.`, [linkCitation, cite(record, "/brandMentions")]);
    if (isLegitimateHost(host, references)) {
      findings.push({ kind: "clear", detail: `Credential-themed link "${link.text}" on page "${data.pageId}" points to "${host}", a legitimate host for the claimed brand.`, citations: [linkCitation, ...claimCitations] });
    } else {
      findings.push({ kind: "suspicion", detail: `Credential-themed link "${link.text}" on page "${data.pageId}" points to "${host}", which is not a legitimate host for the claimed brand.`, citations: [linkCitation, cite(record, "/url"), ...claimCitations] });
    }
  });

  if (findings.length === 0) {
    findings.push({ kind: "clear", detail: `Page "${data.pageId}" collects no password and shows no credential-themed link, so it directs no credential-like input anywhere.`, citations: [cite(record, "/url"), cite(record, "/forms"), cite(record, "/links")] });
  }
  return findings;
}

function limitationsFor(
  label: PhishingLabel,
  pages: readonly LoadedPage[],
  unsupported: readonly UnsupportedRepresentationRecord[],
): string[] {
  const limitations = [
    "Offline synthetic captures only: appearance is not behavior. No URL was visited, no page was rendered, and no form was submitted.",
  ];
  if (label === "no-supported-suspicion") {
    limitations.push("No supported suspicion in the supplied captures is not a declaration that the website is safe or legitimate.");
  } else if (label === "supported-suspicion") {
    limitations.push("A supported suspicion is an evidence-backed concern, not confirmation of phishing; no behavior was observed.");
  }
  for (const record of unsupported) {
    limitations.push(
      `${record.artifactKind === "screenshot" ? "Screenshot" : "Artifact"} "${record.sourceId}" (${record.mediaType}) could not be interpreted and was not used: ${record.reason}`,
    );
  }
  // A page references a screenshot by its capture id; the file carries that id plus an extension.
  const captureId = (sourceId: string): string => sourceId.replace(/\.[^./]+$/, "");
  const supplied = unsupported.filter((record) => record.artifactKind === "screenshot");
  const suppliedIds = new Set(supplied.map((record) => captureId(record.sourceId)));
  const referenced = new Set(pages.map((page) => page.data.screenshotRef).filter((ref): ref is string => ref !== null));
  for (const page of pages) {
    if (page.data.screenshotRef === null) continue;
    limitations.push(
      suppliedIds.has(page.data.screenshotRef)
        ? `Page "${page.data.pageId}" references screenshot "${page.data.screenshotRef}", which was supplied but not interpreted, so the page and the screenshot could not be compared.`
        : `Page "${page.data.pageId}" references screenshot "${page.data.screenshotRef}", which was not supplied, so the page and the screenshot could not be compared.`,
    );
  }
  for (const screenshot of supplied) {
    if (!referenced.has(captureId(screenshot.sourceId))) {
      limitations.push(`Screenshot "${screenshot.sourceId}" was supplied, but no captured page references it; its association with a page is unknown and it was not used.`);
    }
  }
  return limitations;
}

/**
 * Rule-based assessment of one question from scoped evidence. Order-independent
 * and deterministic; never fabricates citations for evidence that is absent.
 */
export function assessPhishing(
  questionId: string,
  scopedEvidence: readonly EvidenceRecord[],
  unsupportedRepresentations: readonly UnsupportedRepresentationRecord[] = [],
): PhishingAssessment {
  const question = PHISHING_DCS_DECLARATION.questions.find((entry) => entry.questionId === questionId);
  if (!question) return failed("unsupported-question", "unsupported-question", `Unsupported question "${questionId}" for ${PHISHING_DCS_DECLARATION.domainId}.`);
  if (!PHISHING_DCS_DECLARATION.implementedQuestionIds.includes(questionId)) {
    return failed("unsupported-question", "unimplemented-question", `Question "${questionId}" has no implementation; no capability is guessed.`);
  }
  const requiredUnsupported = unsupportedRepresentations.filter((record) => record.requiredByQuestion);
  if (requiredUnsupported.length > 0) {
    return failed(
      "unsupported-representation",
      "required-representation-unsupported",
      "An artifact required by this question is an unsupported representation; no summary is substituted.",
      requiredUnsupported.map((record) => ({
        code: "required-representation-unsupported",
        message: `${record.artifactKind} "${record.sourceId}" (${record.mediaType}): ${record.reason}`,
      })),
    );
  }
  const loaded = load(scopedEvidence);
  if (!loaded.ok) return failed("malformed-fixture", "malformed-evidence", "Scoped evidence is not a valid phishing capture.", loaded.issues);
  const { pages, chains, brands } = loaded.loaded;

  const requiredRoles = resolveQuestionRequiredRoles(PHISHING_DCS_DECLARATION, questionId);
  const missingRoles = requiredRoles.filter((role) => {
    if (role === "page") return pages.length === 0;
    if (role === "brand-reference") {
      // A page that claims no brand identity has nothing to compare against a reference.
      return brands.length === 0 && pages.some((page) => page.data.brandMentions.length > 0);
    }
    return !scopedEvidence.some((record) => record.artifactKind === role);
  });
  if (missingRoles.length > 0) {
    return {
      ok: true,
      expectedLabel: "inconclusive",
      requiredSupportingCitations: [],
      requiredContradictoryCitations: [],
      missingPrerequisites: missingRoles.map((role) => ({ code: `missing-${role}` as PhishingUnresolvedCode, description: UNRESOLVED_DESCRIPTIONS[`missing-${role}` as PhishingUnresolvedCode], affectedQuestionId: questionId })),
      limitations: limitationsFor("inconclusive", pages, unsupportedRepresentations),
      rationale: `Required evidence is missing: ${missingRoles.join(", ")}. The question cannot be answered from the supplied captures.`,
    };
  }

  const perPage = pages.map((page) => (questionId === "impersonation" ? assessImpersonation(page, brands) : assessCollectionIntent(page, brands, chains)));
  const findings = perPage.flat();
  const suspicions = findings.filter((finding): finding is Extract<Finding, { kind: "suspicion" }> => finding.kind === "suspicion");
  const unresolved = findings.filter((finding): finding is Extract<Finding, { kind: "unresolved" }> => finding.kind === "unresolved");

  const supported = (label: PhishingLabel, group: readonly { citations: readonly EvidenceCitation[] }[]): PhishingAssessment => ({
    ok: true,
    expectedLabel: label,
    requiredSupportingCitations: dedupe(group.flatMap((finding) => finding.citations)),
    requiredContradictoryCitations: label === "inconclusive" ? dedupe(unresolved.flatMap((finding) => finding.contradictory)) : [],
    missingPrerequisites:
      label === "inconclusive"
        ? [...new Set(unresolved.map((finding) => finding.code))].map((code) => ({ code, description: UNRESOLVED_DESCRIPTIONS[code], affectedQuestionId: questionId }))
        : [],
    limitations: limitationsFor(label, pages, unsupportedRepresentations),
    rationale:
      label === "supported-suspicion"
        ? suspicions.map((finding) => finding.detail).join(" ")
        : label === "inconclusive"
          ? unresolved.map((finding) => finding.detail).join(" ")
          : findings.map((finding) => finding.detail).join(" "),
  });

  if (suspicions.length > 0) return supported("supported-suspicion", suspicions);
  if (unresolved.length > 0) return supported("inconclusive", unresolved);
  return supported("no-supported-suspicion", findings);
}
