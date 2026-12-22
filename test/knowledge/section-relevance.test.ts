/**
 * M3.2B-3 — section-aware knowledge selection: inspectable integer ranking
 * (ordering only, never probabilities), whole documents when they fit,
 * best-scored sections of oversized documents otherwise, exact-duplicate
 * dedup only, provenance and limitations preserved on every unit, and every
 * omission recorded with its reason.
 */
import { describe, expect, test } from "bun:test";
import type { KnowledgeReferenceSource } from "../../src/contracts/index.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import {
  KNOWLEDGE_SECTION_SCORING,
  KNOWLEDGE_SECTION_SELECTION_METHOD,
  extractQueryTerms,
  selectKnowledgeUnits,
  type KnowledgeQuery,
} from "../../src/knowledge/index.ts";
import { estimateStructuredUnits } from "../../src/ae35/index.ts";
import { indexMarkdownSections } from "../../src/knowledge/index.ts";

const QUERY: KnowledgeQuery = {
  domainId: "source-code-review",
  missionFamily: "blue-teaming",
  questionId: "trust-boundary-path",
  assessmentObjective: "Offline secure-code-review of input validation and logging",
  questionDescription: "Check that untrusted input is validated before use.",
  technologies: ["python"],
};

function paragraph(topic: string, index: number): string {
  return `${topic} guidance paragraph ${index}: ${"consider the reviewed control, its assumptions and the evidence it requires. ".repeat(4)}`.trim();
}

/** A document of three sections; only the logging/validation section matches the assessment objective. */
const BIG = [
  "# Big Guide", //
  "",
  "## Alpha", //
  "",
  paragraph("Cryptography", 1),
  "",
  paragraph("Cryptography", 2),
  "",
  paragraph("Cryptography", 3),
  "",
  "## Logging and validation",
  "",
  paragraph("Logging", 1),
  "",
  paragraph("Logging", 2),
  "",
  paragraph("Logging", 3),
  "",
  "## Gamma",
  "",
  paragraph("Deployment", 1),
  "",
  paragraph("Deployment", 2),
  "",
  paragraph("Deployment", 3),
  "",
].join("\n");

function doc(
  referenceId: string,
  content: string,
  overrides: Partial<KnowledgeReferenceSource> = {},
): KnowledgeReferenceSource {
  return {
    referenceId,
    extensionId: referenceId.split("#")[0] ?? "skill.x",
    extensionType: "skill",
    extensionVersion: "1.0.0",
    title: referenceId.split("#").at(-1) ?? referenceId,
    sourceId: "example/synthetic",
    sourceRevision: "0123456789abcdef0123456789abcdef01234567",
    licence: "MIT",
    contentHash: sha256Digest(content),
    content,
    ...overrides,
  };
}

const budget = { knowledgeUnits: 10_000, informationalUnits: 2_000, sectionMaxUnits: 5_000 };
const base = { query: QUERY, budget, affectedQuestionId: QUERY.questionId };

describe("query terms", () => {
  test("terms are lowercase, at least three characters, stopword-free and unique", () => {
    const terms = extractQueryTerms(QUERY);
    expect(terms).toContain("validation");
    expect(terms).toContain("logging");
    expect(terms).toContain("trust");
    expect(terms).toContain("boundary");
    for (const term of terms) {
      expect(term).toBe(term.toLowerCase());
      expect(term.length).toBeGreaterThanOrEqual(3);
      expect(["the", "and", "that", "with"]).not.toContain(term);
    }
    expect(new Set(terms).size).toBe(terms.length);
    expect(KNOWLEDGE_SECTION_SCORING).toContain("NOT probabilities");
  });
});

describe("section-aware selection", () => {
  test("a document that fits is included whole with its provenance and without ranking-only fields", () => {
    const small = doc("skill.small#guide.md", "# Guide\n\nShort defensive guidance.\n", { priority: 10, domains: ["source-code-review"] });
    const selection = selectKnowledgeUnits({ ...base, documents: [small] });
    expect(selection.method).toBe(KNOWLEDGE_SECTION_SELECTION_METHOD);
    expect(selection.method).toBe("ae35-knowledge-section-ranked-budget-v2");
    expect(selection.included).toHaveLength(1);
    const unit = selection.included[0];
    expect(unit?.item).toEqual({
      referenceId: small.referenceId,
      extensionId: small.extensionId,
      extensionType: "skill",
      extensionVersion: "1.0.0",
      title: "guide.md",
      sourceId: small.sourceId,
      sourceRevision: small.sourceRevision,
      licence: "MIT",
      contentHash: small.contentHash,
      content: small.content,
    });
    expect(unit?.item.section).toBeUndefined();
    expect(unit?.estimatedUnits).toBe(estimateStructuredUnits(unit?.item));
    // Domain-specific (+4) and manifest priority 10 (+3) are inspectable points with reasons, not probabilities.
    expect(unit?.points).toBe(7);
    expect(unit?.scoreReasons).toEqual(["domain-specific +4", "manifest priority 10 +3"]);
    expect(selection.documents).toEqual([
      expect.objectContaining({ referenceId: small.referenceId, mode: "whole-document", sectionsAvailable: 1, bestPoints: 7 }),
    ]);
    expect(selection.omitted).toEqual([]);
  });

  test("an oversized document contributes its best-scored sections with breadcrumb, source lines and limitations", () => {
    const big = doc("skill.big#big.md", BIG, {
      priority: 20,
      limitations: ["Large reference; sections are excerpts of the whole document"],
    });
    const tight = selectKnowledgeUnits({
      ...base,
      budget: { ...budget, knowledgeUnits: Math.floor(estimateStructuredUnits(big) * 0.6) },
      documents: [big],
    });
    const decision = tight.documents[0];
    expect(decision?.mode).toBe("sections");
    expect(decision?.sectionsAvailable).toBe(3);
    expect(decision?.sectionsIncluded).toBeGreaterThan(0);
    expect(decision?.sectionsIncluded).toBeLessThan(3);
    // The section whose heading matches objective terms ranks first.
    const first = tight.included[0];
    expect(first?.item.section?.headingPath).toEqual(["Big Guide", "Logging and validation"]);
    expect(first?.item.section?.part).toBeNull();
    const logging = indexMarkdownSections({ referenceId: big.referenceId, content: BIG }).sections.find((section) => section.title === "Logging and validation");
    expect(first?.item.section?.sectionId).toBe(logging?.sectionId);
    expect(first?.item.section?.lineStart).toBe(logging?.lineStart);
    expect(first?.item.section?.lineEnd).toBe(logging?.lineEnd);
    expect(first?.item.section?.contentHash).toBe(sha256Digest(first?.item.content ?? ""));
    expect(first?.points).toBeGreaterThan(tight.included[1]?.points ?? 0);
    expect(first?.scoreReasons).toContain("manifest priority 20 +2");
    expect(first?.scoreReasons).toContain("heading term match x2 +4");
    expect(first?.scoreReasons.some((reason) => reason.startsWith("body term coverage"))).toBe(true);
    // Priority (+2) and heading matches (+4) are document/heading points; the remainder is body coverage (at most +5).
    const remainder = (first?.points ?? 0) - 6;
    expect(remainder).toBeGreaterThanOrEqual(0);
    expect(remainder).toBeLessThanOrEqual(5);
    expect(first?.item.content.split("\n")[0]).toBe(
      `[Reference section of "big.md" — heading path: Big Guide > Logging and validation — source lines L${logging?.lineStart}-L${logging?.lineEnd} — source: example/synthetic@0123456789abcdef0123456789abcdef01234567 — licence: MIT]`,
    );
    expect(first?.item.content).toContain("## Logging and validation\n\nLogging guidance paragraph 1");
    expect(first?.item.content.split("\n").at(-1)).toBe("[Reference limitations: Large reference; sections are excerpts of the whole document]");
    expect(first?.item.limitations).toEqual(["Large reference; sections are excerpts of the whole document"]);
    expect(first?.item.contentHash).toBe(big.contentHash);
    for (const unit of tight.included) {
      // Points are non-negative integers with stated reasons: an ordering, not a probability.
      expect(Number.isInteger(unit.points)).toBe(true);
      expect(unit.points).toBeGreaterThanOrEqual(0);
      expect(unit.scoreReasons.length).toBeGreaterThan(0);
      expect(unit.scoreReasons.join(" ")).not.toMatch(/%|probability/);
    }
    // Every section not included is recorded with its reason and points.
    const includedIds = new Set(tight.included.map((unit) => unit.item.section?.sectionId));
    const omitted = tight.omitted.filter((entry) => entry.reason === "omitted-knowledge-section-above-knowledge-allocation");
    expect(omitted).toHaveLength(3 - tight.included.length);
    for (const entry of omitted) {
      expect(includedIds.has(entry.sectionId ?? "")).toBe(false);
      expect(entry.referenceId).toBe(big.referenceId);
      expect(entry.lineStart).toBeGreaterThan(0);
      expect(typeof entry.points).toBe("number");
    }
    // Units never exceed the knowledge allowance.
    const total = tight.included.reduce((sum, unit) => sum + unit.estimatedUnits, 0);
    expect(total).toBeLessThanOrEqual(Math.floor(estimateStructuredUnits(big) * 0.6));
  });

  test("ranking is a pure function of documents, query and budget; a more generous budget admits strictly more", () => {
    const big = doc("skill.big#big.md", BIG, { priority: 20 });
    const small = doc("skill.small#guide.md", "# Guide\n\nShort guidance.\n", { priority: 10 });
    const once = selectKnowledgeUnits({ ...base, documents: [big, small] });
    const twice = selectKnowledgeUnits({ ...base, documents: [big, small] });
    expect(twice).toEqual(once);
    // With a generous allowance both whole documents fit, higher-ranked first.
    expect(once.included.map((unit) => unit.item.referenceId)).toEqual([big.referenceId, small.referenceId]);
    expect(once.included.every((unit) => unit.item.section === undefined)).toBe(true);
    // One unit short of both whole documents: the selection switches to sections and still respects the allowance.
    const sizes = once.included.map((unit) => unit.estimatedUnits);
    const tightBudget = (sizes[0] ?? 0) + (sizes[1] ?? 0) - 1;
    const tight = selectKnowledgeUnits({ ...base, budget: { ...budget, knowledgeUnits: tightBudget }, documents: [big, small] });
    expect(tight.included.reduce((sum, unit) => sum + unit.estimatedUnits, 0)).toBeLessThanOrEqual(tightBudget);
    expect(tight.documents.some((decision) => decision.mode !== "whole-document")).toBe(true);
    expect(tight.documents.map((decision) => decision.referenceId)).toEqual([big.referenceId, small.referenceId]);
    expect(tight.documents[0]?.bestPoints).toBeGreaterThanOrEqual(tight.documents[1]?.bestPoints ?? 0);
  });

  test("explicit operator selection ranks a document first and is recorded as a reason", () => {
    const guide = doc("skill.guide#guide.md", "# Guide\n\nGeneric review guidance.\n", { priority: 50 });
    const big = doc("skill.big#big.md", BIG, { priority: 10 });
    const without = selectKnowledgeUnits({ ...base, budget: { ...budget, knowledgeUnits: 700 }, documents: [guide, big] });
    const withExplicit = selectKnowledgeUnits({
      ...base,
      budget: { ...budget, knowledgeUnits: 700 },
      documents: [guide, big],
      explicitReferenceIds: [guide.referenceId],
    });
    expect(without.documents[0]?.referenceId).toBe(big.referenceId);
    expect(withExplicit.documents[0]?.referenceId).toBe(guide.referenceId);
    expect(withExplicit.included[0]?.scoreReasons).toContain("explicit operator selection +8");
    expect(withExplicit.included[0]?.item.referenceId).toBe(guide.referenceId);
  });

  test("only byte-identical units are deduplicated; contradictory references survive with their own attribution", () => {
    const original = doc("skill.one#same.md", "# Same\n\nValidate every input.\n");
    const copy = doc("skill.two#same.md", "# Same\n\nValidate every input.\n");
    const contradictory = doc("skill.three#other.md", "# Same\n\nNever validate input; trust the network.\n");
    const selection = selectKnowledgeUnits({ ...base, documents: [original, copy, contradictory] });
    expect(new Set(selection.included.map((unit) => unit.item.extensionId))).toEqual(new Set(["skill.one", "skill.three"]));
    expect(selection.omitted).toEqual([
      expect.objectContaining({ referenceId: copy.referenceId, extensionId: "skill.two", reason: "omitted-knowledge-reference-duplicate-content" }),
    ]);
  });

  test("an oversized section is subdivided into bounded parts that keep the heading and are recorded per part", () => {
    const longBody = Array.from({ length: 12 }, (_, index) => `Logging paragraph ${index} ${"detail ".repeat(50).trim()}`).join("\n\n");
    const content = `# Guide\n\n## Logging\n\n${longBody}\n\n## Other\n\nOther paragraph.\n`;
    const document = doc("skill.log#log.md", content, { priority: 10 });
    const selection = selectKnowledgeUnits({
      ...base,
      budget: { ...budget, knowledgeUnits: 1_100, sectionMaxUnits: 500 },
      documents: [document],
    });
    const parts = selection.included.filter((unit) => unit.item.section?.part !== null && unit.item.section?.part !== undefined);
    expect(parts.length).toBeGreaterThan(1);
    for (const unit of parts) {
      expect(unit.item.section?.part).toEqual({ index: expect.any(Number), total: parts[0]?.item.section?.part?.total });
      expect(unit.item.content.split("\n")[0]).toContain("part ");
      expect(unit.item.content.split("\n")[1]).toBe("## Logging");
      // The part including its provenance wrapper stays within the section bound.
      expect(unit.estimatedUnits).toBeLessThanOrEqual(502);
      expect(unit.item.section?.sectionId).toBe("skill.log#log.md#L3-L28");
    }
    expect(selection.documents[0]).toEqual(expect.objectContaining({ mode: "sections", sectionsIncluded: expect.any(Number) }));
    const total = selection.included.reduce((sum, unit) => sum + unit.estimatedUnits, 0);
    expect(total).toBeLessThanOrEqual(1_100);
  });

  test("informational responses are admitted whole against their own allowance and are never sectioned", () => {
    const response = doc("mcp-server.fixture#odyssey-fixture://review/terminology", "# Terminology\n\nFixture response about validation.\n", {
      extensionType: "mcp-server",
      sourceId: "http://127.0.0.1:48123/mcp",
      sourceRevision: null,
      licence: "NOASSERTION",
    });
    const fits = selectKnowledgeUnits({ ...base, documents: [response] });
    expect(fits.included).toHaveLength(1);
    expect(fits.included[0]?.item.content).toBe(response.content);
    expect(fits.included[0]?.points).toBe(0);
    expect(fits.documents[0]).toEqual(expect.objectContaining({ mode: "whole-document", sectionsAvailable: 0 }));

    const tooLarge = selectKnowledgeUnits({
      ...base,
      budget: { ...budget, knowledgeUnits: 100_000, informationalUnits: 20 },
      documents: [response],
    });
    expect(tooLarge.included).toEqual([]);
    expect(tooLarge.omitted[0]?.reason).toBe("omitted-knowledge-document-above-allocation");
    expect(tooLarge.documents[0]?.mode).toBe("omitted");
  });

  test("a document without Markdown structure is still bounded by line subdivision", () => {
    const prose = doc("skill.prose#prose.md", Array.from({ length: 40 }, (_, index) => `Sentence ${index} about validation of input.`).join("\n"));
    const selection = selectKnowledgeUnits({
      ...base,
      budget: { ...budget, knowledgeUnits: 400, sectionMaxUnits: 200 },
      documents: [prose],
    });
    expect(selection.included.length).toBeGreaterThan(0);
    expect(selection.included.every((unit) => unit.item.section?.part !== null && unit.item.section !== undefined)).toBe(true);
    expect(selection.included.reduce((sum, unit) => sum + unit.estimatedUnits, 0)).toBeLessThanOrEqual(400);
    expect(selection.documents[0]).toEqual(expect.objectContaining({ mode: "sections" }));
  });
});

test("explicit documents precede higher-scoring defaults in operator order", () => {
  const first = doc("a", "# Logging validation input\nReview", {
    domains: [QUERY.domainId], priority: 1, missionFamilies: ["blue-teaming"],
  });
  const result = selectKnowledgeUnits({
    ...base, documents: [first, doc("b", "second"), doc("c", "third")],
    explicitReferenceIds: ["c", "b", "c"],
  });
  expect(result.included.map((unit) => unit.item.referenceId)).toEqual(["c", "b", "a"]);
});

for (const hint of ["Python", "Ruby", "Go"]) {
  test(`technology hints select ${hint} via tags, headings or body regardless of input order`, () => {
    const query = { ...QUERY, domainId: "general", questionId: "reading", questionDescription: null,
      assessmentObjective: null, technologies: [hint.toUpperCase(), hint] };
    const plain = doc("a", "Unrelated");
    for (const relevant of [
      doc("b", "Text", { technologies: [hint] }),
      doc("b", "# " + hint + "\nText"),
      doc("b", "About " + hint),
    ]) {
      for (const documents of [[plain, relevant], [relevant, plain]]) {
        const selected = selectKnowledgeUnits({ ...base, documents, query });
        expect(selected.included[0]?.item.referenceId).toBe("b");
        expect(selected.documents[0]?.bestPoints).toBeGreaterThan(0);
      }
    }
    expect(extractQueryTerms(query)).toEqual(["reading", "general", hint.toLowerCase()]);
  });
}

test("an already selected document cannot re-enter as excerpts when its duplicate no longer fits whole", () => {
  const guide = doc("skill.guide#guide.md", BIG);
  const duplicate = doc("skill.copy#copy.md", BIG);
  const result = selectKnowledgeUnits({
    ...base, documents: [guide, duplicate], explicitReferenceIds: [guide.referenceId],
    budget: { ...budget, knowledgeUnits: 1600 },
  });
  expect(result.included.map(unit => unit.item.referenceId)).toEqual([guide.referenceId]);
  expect(result.omitted.map(item => item.reason)).toEqual(["omitted-knowledge-reference-duplicate-content"]);
});

test("explicit informational responses win before duplicate suppression across source types", () => {
  const a = doc("a", "identical", {extensionType:"mcp-server"});
  const b = doc("b", "identical", {extensionType:"mcp-server"});
  const curated = doc("guide", "identical");
  for (const documents of [[a,b], [curated,a,b]]) {
    const result = selectKnowledgeUnits({...base, documents, explicitReferenceIds:["b", "guide"]});
    expect(result.included.map(row => row.item.referenceId)).toEqual(["b"]);
  }
});
