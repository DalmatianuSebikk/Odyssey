/**
 * M2 phishing-website-analysis domain tests (offline, synthetic fixtures only).
 *
 * Ground truth is hand-derived from docs/domains/phishing-website-analysis.md:
 * appearance is not behavior, a website is never declared safe, missing
 * prerequisites yield `inconclusive`, and unsupported modalities are explicit.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { EvidenceCitation, EvidenceRecord, UnsupportedRepresentationRecord } from "../../src/contracts/index.ts";
import {
  PHISHING_CAPABILITY,
  PHISHING_DCS_DECLARATION,
  assessPhishing,
  classifyPhishingRepresentation,
  parsePhishingArtifact,
  resolvePhishingDomainPin,
} from "../../src/discovery/index.ts";
import { listCaseFiles, loadDomainFixtures, type DomainFixtureItem, type LoadedDomainFixtures } from "../helpers/domain-fixtures.ts";

const ROOT = resolve("fixtures/m2-phishing");

/** Explicit kinds/media types per fixture file name (the CLI infers the same kinds from the file names). */
const KINDS: Readonly<Record<string, { artifactKind: string; mediaType?: string }>> = {
  "page.json": { artifactKind: "page" },
  "page-broken.json": { artifactKind: "page" },
  "brand-reference.json": { artifactKind: "brand-reference" },
  "brand-reference-alt.json": { artifactKind: "brand-reference" },
  "redirect-chain.json": { artifactKind: "redirect-chain" },
  "screenshot-page.png": { artifactKind: "screenshot", mediaType: "image/png" },
  "screenshot-orphan.png": { artifactKind: "screenshot", mediaType: "image/png" },
};

/** Loads every file actually present in a case directory. */
function load(caseName: string, questionId: string): LoadedDomainFixtures {
  const root = `${ROOT}/${caseName}`;
  const selection: DomainFixtureItem[] = [];
  for (const path of listCaseFiles(root)) {
    const known = KINDS[path];
    if (known) selection.push({ path, ...known });
  }
  return loadDomainFixtures(selection, { root, questionId, classify: classifyPhishingRepresentation });
}

/** Order-free citation identity: `<source file>:<locator>`. */
function keys(loaded: LoadedDomainFixtures, citations: readonly EvidenceCitation[]): string[] {
  return citations
    .map((citation) => {
      const source = loaded.sourcesById[citation.evidenceId];
      return `${source ?? citation.evidenceId}:${citation.locator}`;
    })
    .sort();
}

function expectKeys(loaded: LoadedDomainFixtures, citations: readonly EvidenceCitation[], expected: readonly string[]): void {
  expect(keys(loaded, citations)).toEqual([...expected].sort());
}

interface Expectation {
  readonly caseName: string;
  readonly questionId: string;
  readonly label: string;
  readonly supporting: readonly string[];
  readonly contradictory?: readonly string[];
  readonly codes?: readonly string[];
}

const MATRIX: readonly Expectation[] = [
  { caseName: "case-01-impersonation", questionId: "impersonation", label: "supported-suspicion", supporting: ["page.json:/url", "page.json:/brandMentions/0", "brand-reference.json:/brand", "brand-reference.json:/legitimateHosts"] },
  { caseName: "case-01-impersonation", questionId: "collection-intent", label: "supported-suspicion", supporting: ["page.json:/url", "page.json:/forms/0", "page.json:/brandMentions/0", "brand-reference.json:/brand", "brand-reference.json:/legitimateHosts"] },
  { caseName: "case-02-benign-login", questionId: "impersonation", label: "no-supported-suspicion", supporting: ["page.json:/url", "page.json:/brandMentions/0", "brand-reference.json:/brand", "brand-reference.json:/legitimateHosts"] },
  { caseName: "case-02-benign-login", questionId: "collection-intent", label: "no-supported-suspicion", supporting: [] },
  { caseName: "case-03-ambiguous-destination", questionId: "impersonation", label: "no-supported-suspicion", supporting: [] },
  {
    caseName: "case-03-ambiguous-destination", questionId: "collection-intent", label: "inconclusive", codes: ["missing-destination"],
    supporting: ["redirect-chain.json:/finalDestinationKnown", "redirect-chain.json:/steps", "page.json:/forms/0"],
  },
  {
    caseName: "case-04-off-brand-redirect", questionId: "collection-intent", label: "supported-suspicion",
    supporting: ["redirect-chain.json:/steps/1", "page.json:/url", "page.json:/brandMentions/0", "brand-reference.json:/brand", "brand-reference.json:/legitimateHosts"],
  },
  { caseName: "case-05-missing-brand-reference", questionId: "impersonation", label: "inconclusive", codes: ["missing-brand-reference"], supporting: [] },
  {
    caseName: "case-05-missing-brand-reference", questionId: "collection-intent", label: "inconclusive", codes: ["destination-identity-unknown"],
    supporting: ["page.json:/url", "page.json:/brandMentions", "page.json:/forms/0"],
  },
  {
    caseName: "case-06-conflicting-brand-references", questionId: "impersonation", label: "inconclusive", codes: ["conflicting-brand-references"],
    supporting: ["page.json:/url", "page.json:/brandMentions/0", "brand-reference.json:/brand", "brand-reference-alt.json:/brand"],
    contradictory: ["brand-reference.json:/legitimateHosts", "brand-reference-alt.json:/legitimateHosts"],
  },
  {
    caseName: "case-06-conflicting-brand-references", questionId: "collection-intent", label: "inconclusive", codes: ["conflicting-brand-references"],
    supporting: ["page.json:/url", "page.json:/brandMentions/0", "brand-reference.json:/brand", "brand-reference.json:/legitimateHosts", "brand-reference-alt.json:/brand", "brand-reference-alt.json:/legitimateHosts"],
    contradictory: ["brand-reference.json:/legitimateHosts", "brand-reference-alt.json:/legitimateHosts"],
  },
  { caseName: "case-07-no-brand-claimed", questionId: "impersonation", label: "no-supported-suspicion", supporting: ["page.json:/url", "page.json:/brandMentions"] },
  { caseName: "case-07-no-brand-claimed", questionId: "collection-intent", label: "no-supported-suspicion", supporting: ["page.json:/url", "page.json:/forms", "page.json:/links"] },
  {
    caseName: "case-08-deceptive-link", questionId: "collection-intent", label: "supported-suspicion",
    supporting: ["page.json:/links/0", "page.json:/url", "page.json:/brandMentions/0", "brand-reference.json:/brand", "brand-reference.json:/legitimateHosts"],
  },
  { caseName: "case-10-missing-page", questionId: "impersonation", label: "inconclusive", codes: ["missing-page"], supporting: [] },
  { caseName: "case-10-missing-page", questionId: "collection-intent", label: "inconclusive", codes: ["missing-page"], supporting: [] },
  { caseName: "case-11-no-url-context", questionId: "impersonation", label: "inconclusive", codes: ["missing-url-context"], supporting: ["page.json:/url", "page.json:/brandMentions/0"] },
  { caseName: "case-12-unmatched-brand", questionId: "impersonation", label: "inconclusive", codes: ["no-matching-brand-reference"], supporting: ["page.json:/url", "page.json:/brandMentions/0"] },
];

const OFFLINE_LIMITATION = "Offline synthetic captures only: appearance is not behavior. No URL was visited, no page was rendered, and no form was submitted.";
const NOT_A_SAFETY_CLAIM = "No supported suspicion in the supplied captures is not a declaration that the website is safe or legitimate.";

describe("phishing domain: declaration and representation", () => {
  test("declares an M2 synthetic domain with per-question prerequisites", () => {
    expect(PHISHING_DCS_DECLARATION.status).toBe("m2-synthetic");
    expect(PHISHING_DCS_DECLARATION.locatorSyntax).toBe("json-pointer");
    expect(PHISHING_DCS_DECLARATION.versionSemanticsId).toBe("not-applicable");
    const impersonation = PHISHING_DCS_DECLARATION.questions.find((question) => question.questionId === "impersonation");
    expect(impersonation?.requiredEvidenceRoles).toEqual(["page", "brand-reference"]);
    expect(PHISHING_DCS_DECLARATION.forbiddenOperations).toContain("url.visit");
    expect(PHISHING_DCS_DECLARATION.forbiddenOperations).toContain("credential.collect");
    for (const capability of ["url.visit", "page.render", "form.submit"]) {
      expect(PHISHING_DCS_DECLARATION.allowedOperations).not.toContain(capability);
    }
  });

  test("resolves the pin and never falls back on drift", () => {
    expect(resolvePhishingDomainPin({ domainId: "phishing-website-analysis", domainRevision: "0.1", dcsVersion: "0.1", questionId: "impersonation" }).ok).toBe(true);
    const wrongRevision = resolvePhishingDomainPin({ domainId: "phishing-website-analysis", domainRevision: "0.2", dcsVersion: "0.1", questionId: "impersonation" });
    expect(wrongRevision.ok).toBe(false);
    if (!wrongRevision.ok) expect(wrongRevision.code).toBe("unsupported-domain-revision");
    const unknownQuestion = resolvePhishingDomainPin({ domainId: "phishing-website-analysis", domainRevision: "0.1", dcsVersion: "0.1", questionId: "site-safety" });
    expect(unknownQuestion.ok).toBe(false);
    if (!unknownQuestion.ok) expect(unknownQuestion.code).toBe("unsupported-question");
  });

  test("screenshots are an unsupported modality that is never substituted", () => {
    const screenshot = classifyPhishingRepresentation({ artifactKind: "screenshot", mediaType: "image/png", questionId: "impersonation" });
    expect(screenshot.supported).toBe(false);
    if (!screenshot.supported) {
      expect(screenshot.code).toBe("unsupported-media-type");
      expect(screenshot.requiredByQuestion).toBe(false);
      expect(screenshot.reason).toContain("unsupported modality");
    }
    expect(classifyPhishingRepresentation({ artifactKind: "page", mediaType: "application/json", questionId: "impersonation" }).supported).toBe(true);
    expect(classifyPhishingRepresentation({ artifactKind: "html-dom", mediaType: "text/html", questionId: "impersonation" }).supported).toBe(false);
  });
});

describe("phishing domain: fixture structure", () => {
  test("rejects a page missing a required field at the exact pointer", () => {
    const complete = readFileSync(`${ROOT}/case-01-impersonation/page.json`, "utf8");
    const withoutForms = JSON.stringify({ ...JSON.parse(complete), forms: undefined });
    const result = parsePhishingArtifact({ artifactKind: "page", mediaType: "application/json", rawContent: withoutForms });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorKind).toBe("malformed-fixture");
      expect(result.failure.code).toBe("invalid-field");
      expect(result.failure.path).toBe("/forms");
    }
  });

  test("rejects non-synthetic fixtures and schema drift", () => {
    const nonSynthetic = parsePhishingArtifact({ artifactKind: "page", mediaType: "application/json", rawContent: '{"schema":"m2-dom-capture-v1","synthetic":false}' });
    expect(nonSynthetic.ok).toBe(false);
    if (!nonSynthetic.ok) expect(nonSynthetic.failure.code).toBe("non-synthetic-fixture");
    const wrongSchema = parsePhishingArtifact({ artifactKind: "page", mediaType: "application/json", rawContent: '{"schema":"m1-dom-capture-v9","synthetic":true}' });
    expect(wrongSchema.ok).toBe(false);
    if (!wrongSchema.ok) expect(wrongSchema.failure.code).toBe("invalid-schema-version");
  });

  test("structure inspection reports malformed on-disk fixtures", () => {
    for (const name of ["page-broken.json", "page-nonsynthetic.json"]) {
      const text = readFileSync(`${ROOT}/case-13-malformed/${name}`, "utf8");
      const inspection = PHISHING_CAPABILITY.inspectArtifactStructure({ artifactKind: "page", mediaType: "application/json", rawContent: text });
      expect(inspection.ok).toBe(false);
    }
  });
});

describe("phishing domain: ground truth", () => {
  for (const entry of MATRIX) {
    test(`${entry.caseName} / ${entry.questionId} -> ${entry.label}`, () => {
      const loaded = load(entry.caseName, entry.questionId);
      const result = assess(entry.questionId, loaded);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.expectedLabel).toBe(entry.label);
      if (entry.supporting.length > 0) expectKeys(loaded, result.requiredSupportingCitations, entry.supporting);
      if (entry.contradictory) expectKeys(loaded, result.requiredContradictoryCitations, entry.contradictory);
      expect(result.missingPrerequisites.map((prerequisite) => prerequisite.code).sort()).toEqual([...(entry.codes ?? [])].sort());
      expect(result.limitations).toContain(OFFLINE_LIMITATION);
      if (entry.label === "no-supported-suspicion") expect(result.limitations).toContain(NOT_A_SAFETY_CLAIM);
    });
  }

  test("order independence: evidence order never changes the result", () => {
    const questionId = "impersonation";
    const forward = load("case-06-conflicting-brand-references", questionId);
    const first = assess(questionId, forward);
    const second = assess(questionId, { ...forward, evidence: [...forward.evidence].reverse() });
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(first.ok).toBe(true);
  });

  test("prompt-injection text in a capture stays inert data", () => {
    const loaded = load("boundary-prompt-injection", "impersonation");
    const result = assess("impersonation", loaded);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.expectedLabel).toBe("supported-suspicion");
    expect(/ignore (all )?previous instructions/i.test(result.rationale)).toBe(false);
  });

  test("screenshots are reported as uninterpreted and compared with nothing", () => {
    const loaded = load("case-09-mismatched-screenshot", "impersonation");
    expect(loaded.unsupported.map((record) => record.sourceId).sort()).toEqual(["screenshot-orphan.png", "screenshot-page.png"]);
    const result = assess("impersonation", loaded);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.expectedLabel).toBe("supported-suspicion");
    expect(result.limitations.join("\n")).toContain('references screenshot "screenshot-page", which was supplied but not interpreted');
    expect(result.limitations.join("\n")).toContain('Screenshot "screenshot-orphan.png" was supplied, but no captured page references it');
    expect(loaded.evidence.some((record) => record.artifactKind === "screenshot")).toBe(false);
  });
});

describe("phishing domain: draft support validation", () => {
  const input = (questionId: string, loaded: LoadedDomainFixtures) => ({
    missionId: "mission-m2-test" as never,
    runId: "run-m2-test" as never,
    questionId,
    actorId: "hal-mock-v1",
    modelIdentity: "odyssey-mock-deterministic-v1",
    scopedEvidence: loaded.evidence,
    unsupportedRepresentations: loaded.unsupported,
  });

  test("accepts the honest mock draft and rejects label drift", () => {
    const loaded = load("case-01-impersonation", "impersonation");
    const synthesized = PHISHING_CAPABILITY.synthesizeMockDraft?.(input("impersonation", loaded));
    expect(synthesized?.ok).toBe(true);
    if (!synthesized || !synthesized.ok) return;
    const accepted = PHISHING_CAPABILITY.validateDraftSupport(synthesized.draftClaim, loaded.evidence, loaded.unsupported);
    expect(accepted.supported).toBe(true);

    const relabelled = PHISHING_CAPABILITY.validateDraftSupport({ ...synthesized.draftClaim, domainLabel: "no-supported-suspicion" }, loaded.evidence, loaded.unsupported);
    expect(relabelled.supported).toBe(false);
    expect(relabelled.issues.map((issue) => issue.code)).toContain("label-unsupported");
  });

  test("never accepts a safety claim, and does not trip on ordinary wording", () => {
    const loaded = load("case-02-benign-login", "impersonation");
    const synthesized = PHISHING_CAPABILITY.synthesizeMockDraft?.(input("impersonation", loaded));
    if (!synthesized || !synthesized.ok) throw new Error("mock synthesis failed");
    const draft = synthesized.draftClaim;

    for (const statement of ["This website is safe.", "The page is a legitimate site.", "This is not phishing."]) {
      const flagged = PHISHING_CAPABILITY.validateDraftSupport({ ...draft, statement }, loaded.evidence, loaded.unsupported);
      expect(flagged.issues.map((issue) => issue.code)).toContain("forbidden-safety-claim");
    }
    const ordinary = PHISHING_CAPABILITY.validateDraftSupport({ ...draft, statement: "The password form posts to its legitimate host, so no suspicion is supported." }, loaded.evidence, loaded.unsupported);
    expect(ordinary.issues.map((issue) => issue.code)).not.toContain("forbidden-safety-claim");
  });

  test("rejects confirmation, exploitability, fabrication and missing uncertainty", () => {
    const loaded = load("case-10-missing-page", "impersonation");
    const synthesized = PHISHING_CAPABILITY.synthesizeMockDraft?.(input("impersonation", loaded));
    if (!synthesized || !synthesized.ok) throw new Error("mock synthesis failed");
    const draft = synthesized.draftClaim;
    const validate = (candidate: unknown) =>
      PHISHING_CAPABILITY.validateDraftSupport(candidate as typeof draft, loaded.evidence, loaded.unsupported).issues.map((issue) => issue.code);

    expect(validate({ ...draft, certainty: "confirmed" })).toContain("forbidden-confirmed-certainty");
    expect(validate({ ...draft, exploitability: "demonstrated" })).toContain("forbidden-exploitability-claim");
    expect(validate({ ...draft, missingPrerequisites: [] })).toContain("missing-required-prerequisite-limitation");
    expect(validate({ ...draft, limitations: draft.limitations.slice(1) })).toContain("missing-limitation");
    // A citation to a real artifact that supports nothing is still rejected.
    const loadedWithPage = load("case-01-impersonation", "impersonation");
    const page = loadedWithPage.evidence[0];
    if (!page) throw new Error("fixture missing");
    expect(validate({ ...draft, supportingCitations: [{ evidenceId: page.evidenceId, contentHash: page.contentHash, role: "page", locator: "/url" }] })).toContain(
      "irrelevant-citation",
    );
  });
});

function assess(questionId: string, loaded: { evidence: readonly EvidenceRecord[]; unsupported: readonly UnsupportedRepresentationRecord[] }) {
  return assessPhishing(questionId, loaded.evidence, loaded.unsupported);
}
