/**
 * Section-aware knowledge selection with inspectable ranking (M3.2B-3).
 *
 * Ranking produces integer POINTS with stated reasons. Points order candidates
 * for a bounded allowance; they are not probabilities, not similarities and not
 * a judgement of technical correctness or equivalence. Only byte-identical
 * units are deduplicated, so complementary and contradictory references both
 * survive with their own attribution.
 *
 * Selection is a pure function of (documents, query, budget). The caller owns
 * the allowance; AE-35 records every inclusion and omission with its reason.
 */
import type {
  ContextKnowledgeDocumentDecision,
  ContextKnowledgeOmission,
  ContextKnowledgeReference,
  KnowledgeReferenceSource,
  MissionFamily,
} from "../contracts/index.ts";
import { sha256Digest } from "../contracts/canonical.ts";
import { estimateStructuredUnits } from "../ae35/estimator.ts";
import {
  indexMarkdownSections,
  renderSectionUnit,
  sectionHasBody,
  subdivideSection,
  type MarkdownSection,
} from "./markdown-sections.ts";

export const KNOWLEDGE_SECTION_SELECTION_METHOD = "ae35-knowledge-section-ranked-budget-v2";

export const KNOWLEDGE_SECTION_SCORING =
  "Explicit references first in request order. Integer ranking points, ordering only, NOT probabilities: domain-specific +4; mission-family-specific +2; " +
  "manifest priority <=10 +3 / <=20 +2 / <=30 +1; explicit operator selection +8; technology term +2 each (max +4); " +
  "category term +1 each (max +2); heading term +2 each (max +6); body term coverage 0..+5.";

export interface KnowledgeQuery {
  readonly domainId: string;
  readonly missionFamily: MissionFamily | null;
  readonly questionId: string;
  readonly assessmentObjective: string | null;
  readonly questionDescription: string | null;
  /** Technology context known for the assessment (languages, frameworks, protocols). */
  readonly technologies: readonly string[];
}

export interface KnowledgeUnitBudget {
  /** Allowance for curated reference documents and sections (estimated tokens). */
  readonly knowledgeUnits: number;
  /** Allowance for approved informational MCP responses (estimated tokens). */
  readonly informationalUnits: number;
  /** Remaining capacity shared by both allowances after evidence and measurements. */
  readonly combinedUnits?: number;
  /** Largest section unit before it is subdivided into parts. */
  readonly sectionMaxUnits: number;
}

export interface KnowledgeUnit {
  readonly item: ContextKnowledgeReference;
  /** Estimated units of the serialized item, exactly as AE-35 accounts for it. */
  readonly estimatedUnits: number;
  /** Inspectable ranking points (ordering only, not a probability) and the reasons they were awarded. */
  readonly points: number;
  readonly scoreReasons: readonly string[];
}

export interface KnowledgeUnitSelection {
  readonly method: typeof KNOWLEDGE_SECTION_SELECTION_METHOD;
  readonly scoring: typeof KNOWLEDGE_SECTION_SCORING;
  readonly included: readonly KnowledgeUnit[];
  readonly omitted: readonly ContextKnowledgeOmission[];
  readonly documents: readonly ContextKnowledgeDocumentDecision[];
}

export interface SectionScore {
  readonly points: number;
  readonly reasons: readonly string[];
}

/** Informational responses are admitted whole against their own allowance; they carry no ranking points. */
const INFORMATIONAL_SCORE: SectionScore = { points: 0, reasons: ["informational response: admitted whole, not ranked"] };

const STOPWORDS: ReadonlySet<string> = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "has", "have", "had", "not", "but",
  "can", "may", "will", "into", "about", "which", "their", "there", "when", "what", "whether", "how", "all", "any",
  "each", "other", "than", "then", "them", "they", "its", "our", "your", "you", "use", "used", "using", "within",
  "without", "only", "also", "such", "some", "more", "most", "must", "should", "shall", "over", "under", "between",
  "during", "before", "after", "above", "below", "both", "either", "neither", "per", "via", "etc", "non", "does",
  "does", "did", "been", "being", "would", "could", "into", "onto", "upon", "while", "where", "who", "whom", "whose",
]);

function tokenize(text: string, technology = false): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    const token = raw.trim();
    if ((token.length < 3 && !(technology && token === "go")) || STOPWORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

/** Deterministic query terms from the objective, question id/description, domain id and evidence-derived technology hints. */
export function extractQueryTerms(query: KnowledgeQuery): readonly string[] {
  const terms = tokenize(
    [
      query.assessmentObjective ?? "",
      query.questionDescription ?? "",
      query.questionId,
      query.domainId,
    ].join(" "),
  );
  return [...new Set([...terms, ...tokenize(query.technologies.join(" "), true)])];
}

/** Earlier operator choices win. Unrequested references retain their normal ranking. */
export function explicitReferenceOrder(ids: readonly string[] = []): (id: string) => number {
  const ranks = new Map([...new Set(ids)].map((id, rank) => [id, rank]));
  return (id) => ranks.get(id) ?? ranks.size;
}

function containsTerm(text: string, term: string): boolean {
  const haystack = ` ${text.toLowerCase()} `.replace(/[^a-z0-9]+/g, " ");
  return haystack.includes(` ${term} `);
}

function documentScore(
  document: KnowledgeReferenceSource,
  query: KnowledgeQuery,
  terms: readonly string[],
  explicitReferenceIds: ReadonlySet<string>,
): SectionScore {
  let points = 0;
  const reasons: string[] = [];
  const domains = document.domains ?? [];
  if (domains.length > 0 && domains.includes(query.domainId)) {
    points += 4;
    reasons.push("domain-specific +4");
  }
  if (explicitReferenceIds.has(document.referenceId)) {
    points += 8;
    reasons.push("explicit operator selection +8");
  }
  const families = document.missionFamilies ?? [];
  if (families.length > 0 && query.missionFamily !== null && families.includes(query.missionFamily)) {
    points += 2;
    reasons.push("mission-family-specific +2");
  }
  const priority = document.priority;
  if (typeof priority === "number") {
    const bonus = priority <= 10 ? 3 : priority <= 20 ? 2 : priority <= 30 ? 1 : 0;
    if (bonus > 0) {
      points += bonus;
      reasons.push(`manifest priority ${priority} +${bonus}`);
    }
  }
  let technologyPoints = 0;
  for (const technology of document.technologies ?? []) {
    const tokens = tokenize(technology, true);
    if (tokens.length > 0 && tokens.every((token) => terms.includes(token))) {
      technologyPoints = Math.min(4, technologyPoints + 2);
    }
  }
  if (technologyPoints > 0) {
    points += technologyPoints;
    reasons.push(`technology context +${technologyPoints}`);
  }
  const questionTokens = new Set(tokenize(`${query.questionId} ${query.questionDescription ?? ""}`));
  let categoryPoints = 0;
  for (const category of document.categories ?? []) {
    const tokens = tokenize(category);
    if (tokens.length > 0 && tokens.some((token) => questionTokens.has(token))) {
      categoryPoints = Math.min(2, categoryPoints + 1);
    }
  }
  if (categoryPoints > 0) {
    points += categoryPoints;
    reasons.push(`category/question term +${categoryPoints}`);
  }
  return { points, reasons };
}

function sectionScore(base: SectionScore, section: MarkdownSection, terms: readonly string[]): SectionScore {
  const headingText = section.headingPath.join(" ");
  const bodyText = section.ownContent;
  let headingMatches = 0;
  let bodyMatches = 0;
  for (const term of terms) {
    if (containsTerm(headingText, term)) headingMatches += 1;
    if (containsTerm(bodyText, term)) bodyMatches += 1;
  }
  let points = base.points;
  const reasons = [...base.reasons];
  const headingPoints = Math.min(6, headingMatches * 2);
  if (headingPoints > 0) {
    points += headingPoints;
    reasons.push(`heading term match x${headingMatches} +${headingPoints}`);
  }
  const coveragePoints = terms.length === 0 ? 0 : Math.round((bodyMatches / terms.length) * 5);
  if (coveragePoints > 0) {
    points += coveragePoints;
    reasons.push(`body term coverage ${bodyMatches}/${terms.length} +${coveragePoints}`);
  }
  return { points, reasons };
}

function toWholeDocumentUnit(document: KnowledgeReferenceSource, score: SectionScore): KnowledgeUnit {
  const { priority: _priority, domains: _domains, missionFamilies: _missionFamilies, ...rest } = document;
  void _priority;
  void _domains;
  void _missionFamilies;
  const item: ContextKnowledgeReference = rest;
  return { item, estimatedUnits: estimateStructuredUnits(item), points: score.points, scoreReasons: score.reasons };
}

function toSectionUnit(input: {
  readonly document: KnowledgeReferenceSource;
  readonly section: MarkdownSection;
  readonly part: { readonly index: number; readonly total: number } | null;
  readonly body: string;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly score: SectionScore;
}): KnowledgeUnit {
  const { document, section } = input;
  const content = renderSectionUnit({
    documentTitle: document.title,
    sourceId: document.sourceId,
    sourceRevision: document.sourceRevision,
    licence: document.licence,
    headingPath: section.headingPath,
    lineStart: input.lineStart,
    lineEnd: input.lineEnd,
    part: input.part,
    limitations: document.limitations ?? [],
    body: input.body,
  });
  const item: ContextKnowledgeReference = {
    referenceId: document.referenceId,
    extensionId: document.extensionId,
    extensionType: document.extensionType,
    extensionVersion: document.extensionVersion,
    title: document.title,
    sourceId: document.sourceId,
    sourceRevision: document.sourceRevision,
    licence: document.licence,
    contentHash: document.contentHash,
    content,
    section: {
      sectionId: section.sectionId,
      headingPath: section.headingPath,
      lineStart: input.lineStart,
      lineEnd: input.lineEnd,
      contentHash: sha256Digest(content),
      part: input.part,
    },
    ...(document.limitations !== undefined && document.limitations.length > 0
      ? { limitations: document.limitations }
      : {}),
  };
  return { item, estimatedUnits: estimateStructuredUnits(item), points: input.score.points, scoreReasons: input.score.reasons };
}

/**
 * Estimated units a section unit spends on everything except its body (provenance
 * header, limitations, record fields), so that a subdivided part including its
 * wrapper still fits the section bound.
 */
function sectionUnitOverhead(document: KnowledgeReferenceSource, section: MarkdownSection): number {
  const probe = toSectionUnit({
    document,
    section,
    part: { index: 1, total: 1 },
    body: "",
    lineStart: section.lineStart,
    lineEnd: section.lineStart,
    score: { points: 0, reasons: [] },
  });
  return probe.estimatedUnits + 2;
}

/**
 * Select reference units for one context compilation.
 *
 * Order of work: explicit curated documents, informational responses (whole,
 * own allowance), then remaining curated documents best-score first. A document that fits the remaining allowance is
 * included whole; otherwise its sections are included best-score first, and an
 * oversized section is subdivided at paragraph/line boundaries. When the
 * allowance is exhausted every remaining unit is recorded as omitted.
 */
export function selectKnowledgeUnits(input: {
  readonly indexDocument?:(d:KnowledgeReferenceSource)=>ReturnType<typeof indexMarkdownSections>;
  readonly documents: readonly KnowledgeReferenceSource[];
  readonly query: KnowledgeQuery;
  readonly budget: KnowledgeUnitBudget;
  readonly affectedQuestionId: string;
  readonly explicitReferenceIds?: readonly string[];
  /** Runtime method routing, independent of explicit operator selection. */
  readonly preferredReferenceIds?: readonly string[];
}): KnowledgeUnitSelection {
  const { documents, query, budget } = input;
  const terms = extractQueryTerms(query);
  const explicit = new Set(input.explicitReferenceIds ?? []);
  const included: KnowledgeUnit[] = [];
  const omitted: ContextKnowledgeOmission[] = [];
  const decisions: ContextKnowledgeDocumentDecision[] = [];
  const seenUnitHashes = new Set<string>();

  let informationalRemaining = Math.max(0, budget.informationalUnits);
  let knowledgeRemaining = Math.max(0, budget.knowledgeUnits);

  let combinedRemaining = budget.combinedUnits ?? Infinity;
  function include(unit: KnowledgeUnit): void {
    combinedRemaining -= unit.estimatedUnits;
    if (unit.item.extensionType === "mcp-server") informationalRemaining -= unit.estimatedUnits;
    else knowledgeRemaining -= unit.estimatedUnits;
    included.push(unit);
  }

  // Curated documents.
  const curated = documents.filter((document) => document.extensionType !== "mcp-server");
  const ranked = curated.map((document, order) => {
    const index = (input.indexDocument??indexMarkdownSections)(document);
    const base = documentScore(document, query, terms, explicit);
    const scored = index.sections
      .filter((section) => section.level === 0 || sectionHasBody(section))
      .map((section) => ({ section, score: sectionScore(base, section, terms) }));
    const bestPoints = scored.reduce((best, entry) => Math.max(best, entry.score.points), base.points);
    return { document, order, index, base, scored, bestPoints };
  });
  const priority = explicitReferenceOrder([...(input.explicitReferenceIds ?? []), ...(input.preferredReferenceIds ?? [])]);
  ranked.sort((left, right) =>
    priority(left.document.referenceId) - priority(right.document.referenceId) ||
    right.bestPoints - left.bestPoints || left.order - right.order,
  );

  const orderedDocuments = [
    ...ranked.filter(({ document }) => explicit.has(document.referenceId)),
    ...documents.filter(document => document.extensionType === "mcp-server").map(document => ({ document, scored: null })),
    ...ranked.filter(({ document }) => !explicit.has(document.referenceId)),
  ].sort((a, b) => priority(a.document.referenceId) - priority(b.document.referenceId));
  for (const entry of orderedDocuments) {
    const { document } = entry;
    if (entry.scored === null) {
      const unit = toWholeDocumentUnit(document, INFORMATIONAL_SCORE);
      const unitHash = sha256Digest(document.content);
      if (seenUnitHashes.has(unitHash)) {
        omitted.push(omissionFor(document, unit.estimatedUnits, "omitted-knowledge-reference-duplicate-content", input.affectedQuestionId));
        decisions.push({ ...informationalDecision(document, unit.estimatedUnits), mode: "omitted" });
        continue;
      }
      if (unit.estimatedUnits > Math.min(informationalRemaining, combinedRemaining)) {
        omitted.push(omissionFor(document, unit.estimatedUnits, "omitted-knowledge-document-above-allocation", input.affectedQuestionId));
        decisions.push({ ...informationalDecision(document, unit.estimatedUnits), mode: "omitted" });
        continue;
      }
      seenUnitHashes.add(unitHash);
      include(unit);
      decisions.push({ ...informationalDecision(document, unit.estimatedUnits), mode: "whole-document" });
      continue;
    }
    knowledgeRemaining = Math.min(knowledgeRemaining, combinedRemaining);
    const whole = toWholeDocumentUnit(document, entry.base);
    const baseDecision = {
      referenceId: document.referenceId,
      extensionId: document.extensionId,
      title: document.title,
      estimatedUnits: whole.estimatedUnits,
      bestPoints: entry.bestPoints,
    };
    const wholeHash = sha256Digest(document.content);
    if (seenUnitHashes.has(wholeHash)) {
      omitted.push(omissionFor(document, whole.estimatedUnits, "omitted-knowledge-reference-duplicate-content", input.affectedQuestionId));
      decisions.push({ ...baseDecision, sectionsAvailable: entry.scored.length, mode: "omitted", sectionsIncluded: 0, sectionsOmitted: 0 });
      continue;
    }
    if (whole.estimatedUnits <= knowledgeRemaining) {
      seenUnitHashes.add(wholeHash);
      include(whole);
      decisions.push({ ...baseDecision, sectionsAvailable: entry.scored.length, mode: "whole-document", sectionsIncluded: 0, sectionsOmitted: 0 });
      continue;
    }

    if (entry.scored.length === 0) {
      // No Markdown structure to select from (for example a single paragraph): try line subdivision of the whole text.
      const pseudo: MarkdownSection = {
        sectionId: `${document.referenceId}#L1-L${document.content.split("\n").length}`,
        referenceId: document.referenceId,
        level: 0,
        title: document.title,
        headingPath: [document.title],
        parentSectionId: null,
        lineStart: 1,
        lineEnd: document.content.split("\n").length,
        ownContent: document.content,
        ownContentHash: document.contentHash,
        estimatedUnits: estimateStructuredUnits(document.content),
      };
      const { parts, oversizedLines } = subdivideSection(
        pseudo,
        Math.max(1, Math.min(budget.sectionMaxUnits, knowledgeRemaining) - sectionUnitOverhead(document, pseudo)),
      );
      let includedParts = 0;
      for (let position = 0; position < parts.length; position += 1) {
        const part = parts[position];
        if (part === undefined) continue;
        const unit = toSectionUnit({
          document,
          section: pseudo,
          part: { index: position + 1, total: parts.length },
          body: part.body,
          lineStart: part.lineStart,
          lineEnd: part.lineEnd,
          score: entry.base,
        });
        if (unit.estimatedUnits > knowledgeRemaining) {
          omitted.push(sectionOmission(document, pseudo, unit.estimatedUnits, "omitted-knowledge-section-above-knowledge-allocation", input.affectedQuestionId, entry.base));
          continue;
        }
        include(unit);
        includedParts += 1;
      }
      for (const line of oversizedLines) {
        omitted.push({
          referenceId: document.referenceId,
          extensionId: document.extensionId,
          estimatedUnits: 0,
          reason: "omitted-knowledge-section-line-exceeds-allocation",
          affectedQuestionId: input.affectedQuestionId,
          sectionId: `${document.referenceId}#L${line}`,
          lineStart: line,
          lineEnd: line,
          points: entry.base.points,
        });
      }
      decisions.push({
        ...baseDecision,
        sectionsAvailable: parts.length,
        mode: includedParts > 0 ? "sections" : "omitted",
        sectionsIncluded: includedParts,
        sectionsOmitted: parts.length - includedParts + oversizedLines.length,
      });
      continue;
    }

    const ordered = [...entry.scored].sort((left, right) => right.score.points - left.score.points || left.section.lineStart - right.section.lineStart);
    let sectionsIncluded = 0;
    let sectionsOmitted = 0;
    for (const candidate of ordered) {
      const { section } = candidate;
      const unit = toSectionUnit({
        document,
        section,
        part: null,
        body: section.ownContent,
        lineStart: section.lineStart,
        lineEnd: section.lineEnd,
        score: candidate.score,
      });
      const unitHash = unit.item.section?.contentHash ?? "";
      if (seenUnitHashes.has(unitHash)) {
        omitted.push(sectionOmission(document, section, unit.estimatedUnits, "omitted-knowledge-section-duplicate-content", input.affectedQuestionId, candidate.score));
        sectionsOmitted += 1;
        continue;
      }
      if (unit.estimatedUnits <= knowledgeRemaining) {
        seenUnitHashes.add(unitHash);
        include(unit);
        sectionsIncluded += 1;
        continue;
      }
      if (unit.estimatedUnits > budget.sectionMaxUnits && knowledgeRemaining > 0) {
        const { parts, oversizedLines } = subdivideSection(
          section,
          Math.max(1, Math.min(budget.sectionMaxUnits, knowledgeRemaining) - sectionUnitOverhead(document, section)),
        );
        let partsIncluded = 0;
        for (let position = 0; position < parts.length; position += 1) {
          const part = parts[position];
          if (part === undefined) continue;
          const partUnit = toSectionUnit({
            document,
            section,
            part: { index: position + 1, total: parts.length },
            body: part.body,
            lineStart: part.lineStart,
            lineEnd: part.lineEnd,
            score: candidate.score,
          });
          if (partUnit.estimatedUnits > knowledgeRemaining) {
            omitted.push(sectionPartOmission(document, section, part, partUnit.estimatedUnits, "omitted-knowledge-section-above-knowledge-allocation", input.affectedQuestionId, candidate.score, position + 1, parts.length));
            continue;
          }
          include(partUnit);
          partsIncluded += 1;
        }
        for (const line of oversizedLines) {
          omitted.push({
            referenceId: document.referenceId,
            extensionId: document.extensionId,
            estimatedUnits: 0,
            reason: "omitted-knowledge-section-line-exceeds-allocation",
            affectedQuestionId: input.affectedQuestionId,
            sectionId: `${document.referenceId}#L${line}`,
            lineStart: line,
            lineEnd: line,
            points: candidate.score.points,
          });
        }
        sectionsIncluded += partsIncluded > 0 ? 1 : 0;
        sectionsOmitted += partsIncluded > 0 ? 0 : 1;
        continue;
      }
      omitted.push(sectionOmission(document, section, unit.estimatedUnits, "omitted-knowledge-section-above-knowledge-allocation", input.affectedQuestionId, candidate.score));
      sectionsOmitted += 1;
    }
    decisions.push({
      ...baseDecision,
      sectionsAvailable: entry.scored.length,
      mode: sectionsIncluded > 0 ? "sections" : "omitted",
      sectionsIncluded,
      sectionsOmitted,
    });
  }

  return {
    method: KNOWLEDGE_SECTION_SELECTION_METHOD,
    scoring: KNOWLEDGE_SECTION_SCORING,
    included,
    omitted,
    documents: decisions,
  };
}

function informationalDecision(document: KnowledgeReferenceSource, estimatedUnits: number) {
  return {
    referenceId: document.referenceId,
    extensionId: document.extensionId,
    title: document.title,
    estimatedUnits,
    sectionsAvailable: 0,
    sectionsIncluded: 0,
    sectionsOmitted: 0,
    bestPoints: 0,
  };
}

function omissionFor(
  document: KnowledgeReferenceSource,
  estimatedUnits: number,
  reason: ContextKnowledgeOmission["reason"],
  affectedQuestionId: string,
): ContextKnowledgeOmission {
  return {
    referenceId: document.referenceId,
    extensionId: document.extensionId,
    estimatedUnits,
    reason,
    affectedQuestionId,
  };
}

function sectionOmission(
  document: KnowledgeReferenceSource,
  section: MarkdownSection,
  estimatedUnits: number,
  reason: ContextKnowledgeOmission["reason"],
  affectedQuestionId: string,
  score: SectionScore,
): ContextKnowledgeOmission {
  return {
    referenceId: document.referenceId,
    extensionId: document.extensionId,
    estimatedUnits,
    reason,
    affectedQuestionId,
    sectionId: section.sectionId,
    headingPath: section.headingPath,
    lineStart: section.lineStart,
    lineEnd: section.lineEnd,
    points: score.points,
  };
}

function sectionPartOmission(
  document: KnowledgeReferenceSource,
  section: MarkdownSection,
  part: { readonly lineStart: number; readonly lineEnd: number },
  estimatedUnits: number,
  reason: ContextKnowledgeOmission["reason"],
  affectedQuestionId: string,
  score: SectionScore,
  index: number,
  total: number,
): ContextKnowledgeOmission {
  return {
    ...sectionOmission(document, section, estimatedUnits, reason, affectedQuestionId, score),
    sectionId: `${section.sectionId}#part${index}`,
    lineStart: part.lineStart,
    lineEnd: part.lineEnd,
  };
}
