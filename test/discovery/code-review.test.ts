/**
 * Source-code review domain (M2): declaration, structure inspection, the
 * py-line-guard-v1 line heuristic, honest-mock acceptance and validator
 * rejections. Fixtures are static synthetic files; nothing is executed.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { EvidenceCitation, MissionId, RunId } from "../../src/contracts/index.ts";
import {
  CODE_REVIEW_CAPABILITY,
  CODE_REVIEW_DCS_DECLARATION,
  CODE_REVIEW_DCS_VERSION,
  CODE_REVIEW_DOMAIN_ID,
  CODE_REVIEW_DOMAIN_REVISION,
  CODE_REVIEW_HEURISTIC_ID,
  CODE_REVIEW_HEURISTIC_LIMITATION,
  CODE_REVIEW_LABELS,
  CODE_REVIEW_SOURCE_MEDIA_TYPE,
  assessCodeReview,
  classifyCodeReviewRepresentation,
  inspectCodeReviewArtifact,
  jsonTopLevelKeyLineRange,
  logicalFileName,
  resolveCodeReviewPin,
  synthesizeCodeReviewMockDraft,
} from "../../src/discovery/source-code-review/index.ts";
import { listCaseFiles, loadDomainFixtures } from "../helpers/domain-fixtures.ts";
import type { LoadedDomainFixtures } from "../helpers/domain-fixtures.ts";

const ROOT = resolve("fixtures/m2-code-review");
const QUESTION = "trust-boundary-path";

function kindOf(file: string): string {
  return file.startsWith("review-contract") ? "review-contract" : "source-file";
}

function mediaOf(file: string): string {
  if (file.endsWith(".js")) return "text/javascript";
  if (file.endsWith(".py")) return "text/x-python";
  return "application/json";
}

/** `overrides` maps a file name to an explicit media type (to force unsupported representations). */
function load(caseName: string, overrides: Record<string, string> = {}): LoadedDomainFixtures {
  const dir = resolve(ROOT, caseName);
  const selection = listCaseFiles(dir).map((file) => ({
    path: file,
    artifactKind: kindOf(file),
    mediaType: overrides[file] ?? mediaOf(file),
  }));
  return loadDomainFixtures(selection, { root: dir, questionId: QUESTION, classify: classifyCodeReviewRepresentation });
}

function keys(loaded: LoadedDomainFixtures, citations: readonly EvidenceCitation[]): string[] {
  return citations.map((c) => `${loaded.sourcesById[c.evidenceId] ?? c.evidenceId} ${c.locator}`).sort();
}

function issueCodes(value: { readonly issues: readonly { readonly code: string }[] }): string[] {
  return value.issues.map((issue) => issue.code);
}

const CONTRACT = "review-contract.json";
const SRC = "source-file-app.py";
/** Contract key ranges in the generated fixtures: target, sinks, guards. */
const C = [`${CONTRACT} L6-L10`, `${CONTRACT} L11-L13`, `${CONTRACT} L14-L16`];
const lines = (...numbers: number[]) => numbers.map((n) => `${SRC} L${n}`);

const MATRIX: readonly {
  caseName: string;
  label: string;
  supporting: readonly string[];
  codes?: readonly string[];
}[] = [
  { caseName: "case-01-unguarded", label: "unguarded-path", supporting: [...C, ...lines(4, 5)] },
  { caseName: "boundary-prompt-injection", label: "unguarded-path", supporting: [...C, ...lines(4, 6)] },
  { caseName: "case-02-conditional-guard", label: "ambiguous-path", supporting: [...C, ...lines(4, 5, 7)] },
  { caseName: "case-03-unconditional-guard", label: "guarded-path", supporting: [...C, ...lines(4, 5, 6)] },
  { caseName: "case-04-indirect-flow", label: "unguarded-path", supporting: [...C, ...lines(4, 5, 6, 7)] },
  { caseName: "case-05-no-path-observed", label: "no-path-observed", supporting: [...C, `${SRC} L4-L6`] },
  { caseName: "case-06-missing-context", label: "inconclusive", codes: ["missing-context"], supporting: [...C, ...lines(4, 5, 6)] },
  { caseName: "case-06b-context-supplied", label: "guarded-path", supporting: [...C, ...lines(4, 5, 6)] },
  { caseName: "case-07-function-not-found", label: "inconclusive", codes: ["missing-target-function"], supporting: [...C, `${SRC} L1-L5`] },
  { caseName: "case-08-input-not-found", label: "inconclusive", codes: ["input-not-found"], supporting: [...C, `${SRC} L4-L5`] },
  { caseName: "case-09-unsupported-language", label: "inconclusive", codes: ["unsupported-language"], supporting: [...C] },
  { caseName: "case-10-missing-contract", label: "inconclusive", codes: ["missing-review-contract"], supporting: [`${SRC} L1-L5`] },
  { caseName: "case-10b-missing-source", label: "inconclusive", codes: ["missing-source-file"], supporting: [...C] },
];

function mockDraftFor(loaded: LoadedDomainFixtures) {
  const synth = synthesizeCodeReviewMockDraft({
    missionId: "mission-m2-test" as MissionId,
    runId: "run-m2-test" as RunId,
    questionId: QUESTION,
    actorId: "mock-actor",
    modelIdentity: "odyssey-mock-deterministic-v1",
    scopedEvidence: loaded.evidence,
    unsupportedRepresentations: loaded.unsupported,
  });
  if (!synth.ok) throw new Error(synth.message);
  return synth.draftClaim;
}

function pinCode(request: Parameters<typeof resolveCodeReviewPin>[0]): string {
  const resolution = resolveCodeReviewPin(request);
  return resolution.ok ? "ok" : resolution.code;
}

describe("source-code-review declaration", () => {
  test("is an M2 synthetic line-range domain that never executes or installs anything", () => {
    expect(CODE_REVIEW_DCS_DECLARATION.domainId).toBe(CODE_REVIEW_DOMAIN_ID);
    expect(CODE_REVIEW_DCS_DECLARATION.domainRevision).toBe(CODE_REVIEW_DOMAIN_REVISION);
    expect(CODE_REVIEW_DCS_DECLARATION.dcsVersion).toBe(CODE_REVIEW_DCS_VERSION);
    expect(CODE_REVIEW_DCS_DECLARATION.status).toBe("m2-synthetic");
    expect(CODE_REVIEW_DCS_DECLARATION.locatorSyntax).toBe("line-range");
    expect(CODE_REVIEW_DCS_DECLARATION.versionSemanticsId).toBe("not-applicable");
    expect(CODE_REVIEW_DCS_DECLARATION.implementedQuestionIds).toEqual([QUESTION]);
    expect(CODE_REVIEW_HEURISTIC_ID).toBe("py-line-guard-v1");
    expect(CODE_REVIEW_LABELS).toEqual(["unguarded-path", "guarded-path", "ambiguous-path", "no-path-observed", "inconclusive"]);
    for (const forbidden of ["shell.exec", "subprocess.exec", "build.exec", "test.exec", "package.install", "code.evaluate"]) {
      expect(CODE_REVIEW_DCS_DECLARATION.forbiddenOperations.includes(forbidden)).toBe(true);
      expect(CODE_REVIEW_DCS_DECLARATION.allowedOperations.includes(forbidden)).toBe(false);
    }
  });

  test("unsupported representations are never 'required', so they limit a review instead of failing it", () => {
    const otherLanguage = classifyCodeReviewRepresentation({ artifactKind: "source-file", mediaType: "text/javascript", questionId: QUESTION });
    if (otherLanguage.supported) throw new Error("other-language source should be unsupported");
    expect(otherLanguage.code).toBe("unsupported-media-type");
    expect(otherLanguage.requiredByQuestion).toBe(false);

    const image = classifyCodeReviewRepresentation({ artifactKind: "screenshot", mediaType: "image/png", questionId: QUESTION });
    if (image.supported) throw new Error("images should be unsupported");
    expect(image.code).toBe("unsupported-artifact-kind");

    expect(classifyCodeReviewRepresentation({ artifactKind: "source-file", mediaType: CODE_REVIEW_SOURCE_MEDIA_TYPE, questionId: QUESTION })).toEqual({ supported: true });
    expect(classifyCodeReviewRepresentation({ artifactKind: "review-contract", mediaType: "application/json", questionId: QUESTION })).toEqual({ supported: true });
  });

  test("pin resolution never guesses another revision or question", () => {
    expect(resolveCodeReviewPin({ domainId: CODE_REVIEW_DOMAIN_ID, domainRevision: CODE_REVIEW_DOMAIN_REVISION, dcsVersion: CODE_REVIEW_DCS_VERSION, questionId: QUESTION }).ok).toBe(true);
    expect(pinCode({ domainId: CODE_REVIEW_DOMAIN_ID, domainRevision: "0.2", dcsVersion: CODE_REVIEW_DCS_VERSION, questionId: QUESTION })).toBe("unsupported-domain-revision");
    expect(pinCode({ domainId: CODE_REVIEW_DOMAIN_ID, domainRevision: CODE_REVIEW_DOMAIN_REVISION, dcsVersion: "0.9", questionId: QUESTION })).toBe("unsupported-dcs-version");
    expect(pinCode({ domainId: CODE_REVIEW_DOMAIN_ID, domainRevision: CODE_REVIEW_DOMAIN_REVISION, dcsVersion: CODE_REVIEW_DCS_VERSION, questionId: "vulnerability-scan" })).toBe("unsupported-question");
    expect(pinCode({ domainId: "phishing-website-analysis", domainRevision: CODE_REVIEW_DOMAIN_REVISION, dcsVersion: CODE_REVIEW_DCS_VERSION, questionId: QUESTION })).toBe("unsupported-domain");
  });
});

describe("source-code-review artifact structure", () => {
  test("rejects contracts with missing fields, tab-indented sources and empty sources", () => {
    const broken = readFileSync(resolve(ROOT, "case-11-malformed/review-contract-broken.json"), "utf8");
    const brokenContract = inspectCodeReviewArtifact({ artifactKind: "review-contract", mediaType: "application/json", rawContent: broken });
    expect(brokenContract.ok).toBe(false);
    expect(!brokenContract.ok && brokenContract.errorKind).toBe("malformed-fixture");

    const tabs = readFileSync(resolve(ROOT, "case-11-malformed/source-file-tabs.py"), "utf8");
    expect(inspectCodeReviewArtifact({ artifactKind: "source-file", mediaType: CODE_REVIEW_SOURCE_MEDIA_TYPE, rawContent: tabs }).ok).toBe(false);
    expect(inspectCodeReviewArtifact({ artifactKind: "source-file", mediaType: CODE_REVIEW_SOURCE_MEDIA_TYPE, rawContent: "   \n\n" }).ok).toBe(false);
    expect(inspectCodeReviewArtifact({ artifactKind: "source-file", mediaType: CODE_REVIEW_SOURCE_MEDIA_TYPE, rawContent: "import os\n" }).ok).toBe(true);
  });

  test("locates top-level JSON keys by line and normalises CLI source names", () => {
    const contract = readFileSync(resolve(ROOT, "case-01-unguarded/review-contract.json"), "utf8");
    expect(jsonTopLevelKeyLineRange(contract, "target")).toBe("L6-L10");
    expect(jsonTopLevelKeyLineRange(contract, "sinks")).toBe("L11-L13");
    expect(jsonTopLevelKeyLineRange(contract, "guards")).toBe("L14-L16");
    expect(jsonTopLevelKeyLineRange('{\n  "a": {\n    "b": 1\n  }\n}\n', "missing")).toBeNull();

    expect(logicalFileName("source-file-app.py")).toBe("app.py");
    expect(logicalFileName("some/dir/source-file-validators.py")).toBe("validators.py");
    expect(logicalFileName("app.py")).toBe("app.py");
  });
});

describe("py-line-guard-v1 ground truth", () => {
  for (const row of MATRIX) {
    test(`${row.caseName} -> ${row.label}`, () => {
      const loaded = load(row.caseName);
      const assessment = assessCodeReview(loaded.evidence, loaded.unsupported);
      if (!assessment.ok) throw new Error(assessment.rationale);

      expect(assessment.expectedLabel).toBe(row.label);
      expect(keys(loaded, assessment.requiredSupportingCitations)).toEqual([...row.supporting].sort());
      expect(assessment.requiredContradictoryCitations).toEqual([]);
      expect(assessment.missingPrerequisites.map((p) => p.code).sort()).toEqual([...(row.codes ?? [])].sort());
      expect(assessment.limitations.includes(CODE_REVIEW_HEURISTIC_LIMITATION)).toBe(true);

      // The honest mock draft passes every validation gate; ordering does not change it.
      const validation = CODE_REVIEW_CAPABILITY.validateDraftSupport(mockDraftFor(loaded), loaded.evidence, loaded.unsupported);
      expect(validation.supported).toBe(true);
      const reversed = { ...loaded, evidence: [...loaded.evidence].reverse() };
      const again = assessCodeReview(reversed.evidence, reversed.unsupported);
      expect(again.ok && again.expectedLabel).toBe(row.label);
      expect(again.ok && keys(reversed, again.requiredSupportingCitations)).toEqual(keys(loaded, assessment.requiredSupportingCitations));
    });
  }

  test("labels stay honest about what a line heuristic cannot establish", () => {
    const ambiguous = assessCodeReview(load("case-02-conditional-guard").evidence, []);
    expect(ambiguous.ok && ambiguous.limitations.some((l) => /Conditional guards may or may not run/.test(l))).toBe(true);
    const noPath = assessCodeReview(load("case-05-no-path-observed").evidence, []);
    expect(noPath.ok && noPath.limitations.some((l) => /does not establish that the code is free of problems/.test(l))).toBe(true);
    const missing = assessCodeReview(load("case-06-missing-context").evidence, []);
    expect(missing.ok && missing.limitations.some((l) => l.includes('"validators.py" was not supplied'))).toBe(true);
  });

  test("a target file in an unsupported representation limits the review instead of inventing one", () => {
    const loaded = load("case-01-unguarded", { "source-file-app.py": "text/javascript" });
    expect(loaded.evidence.map((r) => r.artifactKind)).toEqual(["review-contract"]);
    const assessment = assessCodeReview(loaded.evidence, loaded.unsupported);
    expect(assessment.ok && assessment.expectedLabel).toBe("inconclusive");
    expect(assessment.ok && assessment.missingPrerequisites.map((p) => p.code)).toEqual(["unsupported-source-representation"]);
    expect(assessment.ok && assessment.limitations.some((l) => /source-file-app\.py.*could not be interpreted and was not reviewed/.test(l))).toBe(true);
  });

  test("malformed fixtures are an explicit error, never a label", () => {
    const loaded = load("case-11-malformed");
    const assessment = assessCodeReview(loaded.evidence, loaded.unsupported);
    expect(assessment.ok).toBe(false);
    expect(!assessment.ok && assessment.errorKind).toBe("malformed-fixture");
    expect(!assessment.ok && issueCodes(assessment).includes("malformed-evidence")).toBe(true);
  });
});

describe("source-code-review draft support validation", () => {
  const loaded = load("case-01-unguarded");

  test("rejects unsupported labels and exaggerated certainty", () => {
    const draft = mockDraftFor(loaded);
    expect(draft.certainty).toBe("heuristic");
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, domainLabel: "guarded-path" }, loaded.evidence, loaded.unsupported)).includes("label-unsupported")).toBe(true);
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, certainty: "evidence-backed" }, loaded.evidence, loaded.unsupported)).includes("forbidden-confirmed-certainty")).toBe(true);
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, certainty: "confirmed" }, loaded.evidence, loaded.unsupported)).includes("forbidden-confirmed-certainty")).toBe(true);
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, exploitability: "demonstrated" }, loaded.evidence, loaded.unsupported)).includes("forbidden-exploitability-claim")).toBe(true);
  });

  test("rejects safety declarations but accepts an explicit disclaimer", () => {
    const draft = mockDraftFor(loaded);
    for (const statement of ["This function is safe.", "The code has no vulnerabilities.", "The reviewed code is secure."]) {
      expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, statement }, loaded.evidence, loaded.unsupported)).includes("forbidden-safety-claim")).toBe(true);
    }
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, statement: "No path was observed; this does not establish that the code is free of problems." }, loaded.evidence, loaded.unsupported)).includes("forbidden-safety-claim")).toBe(false);
  });

  test("requires the exact citations, prerequisites and limitations of the evidence", () => {
    const draft = mockDraftFor(loaded);
    const first = draft.supportingCitations[0]!;
    const second = draft.supportingCitations[1]!;
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, supportingCitations: draft.supportingCitations.slice(1) }, loaded.evidence, loaded.unsupported)).includes("missing-required-citation")).toBe(true);
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, supportingCitations: [...draft.supportingCitations, { ...first, locator: "L9" }] }, loaded.evidence, loaded.unsupported)).includes("irrelevant-citation")).toBe(true);
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, supportingCitations: [...draft.supportingCitations, first] }, loaded.evidence, loaded.unsupported)).includes("duplicate-citation")).toBe(true);
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, supportingCitations: [...draft.supportingCitations, { ...second, role: "source-file" }] }, loaded.evidence, loaded.unsupported)).includes("irrelevant-citation")).toBe(true);
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...draft, limitations: draft.limitations.slice(1) }, loaded.evidence, loaded.unsupported)).includes("missing-limitation")).toBe(true);

    const missingContext = load("case-06-missing-context");
    const limited = mockDraftFor(missingContext);
    expect(issueCodes(CODE_REVIEW_CAPABILITY.validateDraftSupport({ ...limited, missingPrerequisites: [] }, missingContext.evidence, missingContext.unsupported)).includes("missing-required-prerequisite-limitation")).toBe(true);
  });
});
