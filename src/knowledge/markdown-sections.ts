/**
 * Deterministic Markdown section indexing (M3.2B-3).
 *
 * A reviewed reference document is indexed into sections by its ATX heading
 * hierarchy (`#` to `######`) so that AE-35 can select relevant sections of a
 * document that is too large to include whole. The index is a pure function of
 * the document text: identical bytes always yield identical sections.
 *
 * Guarantees:
 * - Every section records its identity, parent document, heading breadcrumb,
 *   source line range and content hash, so a selected section stays tied to the
 *   document and revision it came from.
 * - Section text is the exact source text. Nothing inside a section is edited,
 *   summarized or truncated: an oversized section is subdivided only at
 *   paragraph or line boundaries and every part keeps the heading breadcrumb and
 *   the document's declared limitations.
 * - Headings inside fenced code blocks are never treated as headings.
 *
 * Known limitations (documented, not hidden): setext headings (`===` / `---`
 * underlines) are not recognized, and a Markdown table or fenced block that
 * alone exceeds the available budget is split only at line boundaries.
 */
import { sha256Digest } from "../contracts/canonical.ts";
import type { Sha256Digest } from "../contracts/index.ts";
import { estimateTextUnits } from "../ae35/estimator.ts";

export interface MarkdownSection {
  /** `${referenceId}#L<lineStart>-L<lineEnd>` (1-based, inclusive). */
  readonly sectionId: string;
  readonly referenceId: string;
  /** Heading level 1-6; 0 for the preamble before the first heading. */
  readonly level: number;
  readonly title: string;
  /** Ancestor headings plus this section's own heading. */
  readonly headingPath: readonly string[];
  readonly parentSectionId: string | null;
  readonly lineStart: number;
  /** End of the section's OWN content (before the next heading of any level). */
  readonly lineEnd: number;
  /** Exact source lines of the heading and its direct body. */
  readonly ownContent: string;
  readonly ownContentHash: Sha256Digest;
  readonly estimatedUnits: number;
}

export interface MarkdownDocumentIndex {
  readonly sections: readonly MarkdownSection[];
  readonly lineCount: number;
}

export interface SectionPart {
  /** Exact source lines of this part (heading line included in every part). */
  readonly body: string;
  /** First and last source line of the part's body within the document. */
  readonly lineStart: number;
  readonly lineEnd: number;
}

const ATX_HEADING = /^(#{1,6})(?:[ \t]+(.*))?$/;
const FENCE = /^([ \t]{0,3})(`{3,}|~{3,})(.*)$/;

function stripTrailingHashes(text: string): string {
  return text.trim().replace(/[ \t]+#+[ \t]*$/, "").trim();
}

function isFenceClose(line: string, marker: string): boolean {
  const match = FENCE.exec(line);
  if (match === null) return false;
  const candidate = match[2] ?? "";
  return candidate[0] === marker[0] && candidate.length >= marker.length && (match[3] ?? "").trim() === "";
}

function normalize(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

interface HeadingLine {
  readonly line: number;
  readonly level: number;
  readonly title: string;
}

/** Heading lines outside fenced code blocks, in document order. */
function findHeadings(lines: readonly string[]): HeadingLine[] {
  const headings: HeadingLine[] = [];
  let openFence: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = normalize(lines[index] ?? "");
    if (openFence === null) {
      const fence = FENCE.exec(line);
      if (fence !== null) {
        openFence = fence[2] ?? "";
        continue;
      }
      const heading = ATX_HEADING.exec(line);
      if (heading !== null) {
        headings.push({
          line: index,
          level: (heading[1] ?? "#").length,
          title: stripTrailingHashes(heading[2] ?? ""),
        });
      }
    } else if (isFenceClose(line, openFence)) {
      openFence = null;
    }
  }
  return headings;
}

/**
 * Index a Markdown document into heading-delimited sections. Preamble content
 * before the first heading becomes a level-0 section when it has any content.
 * A heading with an empty direct body is recorded too, so that parent headings
 * remain available as breadcrumbs.
 */
export function indexMarkdownSections(input: {
  readonly referenceId: string;
  readonly content: string;
}): MarkdownDocumentIndex {
  const lines = input.content.split("\n");
  const headings = findHeadings(lines);
  const sections: MarkdownSection[] = [];
  const byStartLine = new Map<number, MarkdownSection>();

  const build = (params: {
    readonly level: number;
    readonly title: string;
    readonly headingPath: readonly string[];
    readonly parentLine: number | null;
    readonly lineStart: number;
    readonly lineEnd: number;
  }): MarkdownSection => {
    const ownContent = lines.slice(params.lineStart, params.lineEnd).join("\n");
    const section: MarkdownSection = {
      sectionId: `${input.referenceId}#L${params.lineStart + 1}-L${params.lineEnd}`,
      referenceId: input.referenceId,
      level: params.level,
      title: params.title,
      headingPath: params.headingPath,
      parentSectionId: null,
      lineStart: params.lineStart + 1,
      lineEnd: params.lineEnd,
      ownContent,
      ownContentHash: sha256Digest(ownContent),
      estimatedUnits: estimateTextUnits(ownContent),
    };
    sections.push(section);
    byStartLine.set(params.lineStart, section);
    if (params.parentLine !== null) {
      const parent = byStartLine.get(params.parentLine);
      if (parent !== undefined) {
        Object.assign(section, { parentSectionId: parent.sectionId });
      }
    }
    return section;
  };

  const firstHeading = headings[0];
  const preambleEnd = firstHeading === undefined ? lines.length : firstHeading.line;
  if (lines.slice(0, preambleEnd).some((line) => line.trim().length > 0)) {
    build({ level: 0, title: "(preamble)", headingPath: [], parentLine: null, lineStart: 0, lineEnd: preambleEnd });
  }

  const stack: HeadingLine[] = [];
  for (let position = 0; position < headings.length; position += 1) {
    const heading = headings[position];
    if (heading === undefined) continue;
    const next = headings[position + 1];
    const lineEnd = next === undefined ? lines.length : next.line;
    while (stack.length > 0 && (stack[stack.length - 1] as HeadingLine).level >= heading.level) {
      stack.pop();
    }
    build({
      level: heading.level,
      title: heading.title,
      headingPath: [...stack.map((entry) => entry.title), heading.title],
      parentLine: stack.length > 0 ? (stack[stack.length - 1] as HeadingLine).line : null,
      lineStart: heading.line,
      lineEnd,
    });
    stack.push(heading);
  }

  return { sections, lineCount: lines.length };
}

/** True when the section carries content beyond its own heading line. */
export function sectionHasBody(section: MarkdownSection): boolean {
  const lines = section.ownContent.split("\n");
  return lines.slice(1).some((line) => line.trim().length > 0);
}

/**
 * Render a section (or a part of one) as the unit supplied to the model. The
 * header states document identity, breadcrumb, source lines, revision and
 * licence; the body is the exact source text; declared limitations follow.
 */
export function renderSectionUnit(input: {
  readonly documentTitle: string;
  readonly sourceId: string;
  readonly sourceRevision: string | null;
  readonly licence: string;
  readonly headingPath: readonly string[];
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly part: { readonly index: number; readonly total: number } | null;
  readonly limitations: readonly string[];
  readonly body: string;
}): string {
  const lines = [
    `[Reference section of "${input.documentTitle}" — heading path: ${input.headingPath.join(" > ")} — source lines L${input.lineStart}-L${input.lineEnd} — source: ${input.sourceId}${input.sourceRevision === null ? "" : `@${input.sourceRevision}`} — licence: ${input.licence}${input.part === null ? "" : ` — part ${input.part.index} of ${input.part.total}`}]`,
    input.body,
  ];
  if (input.limitations.length > 0) {
    lines.push(`[Reference limitations: ${input.limitations.join(" | ")}]`);
  }
  return lines.join("\n");
}

/**
 * Subdivide an oversized section at paragraph boundaries (blank lines outside
 * fenced code blocks), then at line boundaries when a single block is still too
 * large. Every part repeats the heading line so the breadcrumb stays attached.
 * A single line longer than `maxUnits` is never truncated: it is returned in
 * `oversizedLines` so the caller can record an explicit omission.
 */
export function subdivideSection(
  section: MarkdownSection,
  maxUnits: number,
): { readonly parts: readonly SectionPart[]; readonly oversizedLines: readonly number[] } {
  const sourceLines = section.ownContent.split("\n");
  const headingLine = section.level === 0 ? null : (sourceLines[0] ?? "");
  const bodyOffset = section.level === 0 ? 0 : 1;
  const body = sourceLines.slice(bodyOffset);

  // 1. Paragraph blocks (a fenced block is atomic here). Blank separator lines
  //    stay attached to the block that follows them, and trailing blank lines to
  //    the last block, so concatenating all blocks reproduces the body exactly.
  const blocks: Array<{ lines: string[]; start: number }> = [];
  let current: string[] = [];
  let currentStart = 0;
  let pending: string[] = [];
  let pendingStart = 0;
  let openFence: string | null = null;
  const flush = () => {
    if (current.some((line) => line.trim().length > 0)) {
      blocks.push({ lines: current, start: currentStart });
    }
    current = [];
  };
  for (let index = 0; index < body.length; index += 1) {
    const raw = body[index] ?? "";
    const line = normalize(raw);
    if (openFence === null) {
      const fence = FENCE.exec(line);
      if (fence !== null) {
        if (current.length === 0) {
          currentStart = pending.length > 0 ? pendingStart : index;
          current.push(...pending);
          pending = [];
        }
        openFence = fence[2] ?? "";
        current.push(raw);
        continue;
      }
      if (line.trim().length === 0) {
        if (current.some((entry) => entry.trim().length > 0)) flush();
        if (pending.length === 0) pendingStart = index;
        pending.push(raw);
        continue;
      }
      if (current.length === 0) {
        currentStart = pending.length > 0 ? pendingStart : index;
        current.push(...pending);
        pending = [];
      }
      current.push(raw);
    } else {
      current.push(raw);
      if (isFenceClose(line, openFence)) openFence = null;
    }
  }
  flush();
  const lastBlock = blocks[blocks.length - 1];
  if (lastBlock !== undefined) lastBlock.lines.push(...pending);

  const unitsOf = (lines: readonly string[]): number => estimateTextUnits(lines.join("\n"));
  const headingUnits = headingLine === null ? 0 : estimateTextUnits(headingLine) + 1;
  const budget = Math.max(1, maxUnits - headingUnits);

  // 2. Pack blocks into parts no larger than the budget; split oversized blocks at line boundaries.
  const parts: SectionPart[] = [];
  const oversizedLines: number[] = [];
  let packed: string[] = [];
  let packedStart = bodyOffset;
  const emit = () => {
    if (packed.length === 0 || !packed.some((line) => line.trim().length > 0)) {
      packed = [];
      return;
    }
    parts.push({
      body: (headingLine === null ? [] : [headingLine]).concat(packed).join("\n"),
      lineStart: section.lineStart + packedStart,
      lineEnd: section.lineStart + packedStart + packed.length - 1,
    });
    packed = [];
  };
  for (const block of blocks) {
    if (unitsOf(block.lines) <= budget) {
      if (packed.length > 0 && unitsOf(packed.concat(block.lines)) > budget) emit();
      if (packed.length === 0) packedStart = bodyOffset + block.start;
      packed.push(...block.lines);
      continue;
    }
    emit();
    for (let offset = 0; offset < block.lines.length; offset += 1) {
      const line = block.lines[offset] ?? "";
      if (unitsOf([line]) > budget) {
        emit();
        oversizedLines.push(section.lineStart + bodyOffset + block.start + offset);
        continue;
      }
      if (packed.length > 0 && unitsOf(packed.concat([line])) > budget) emit();
      if (packed.length === 0) packedStart = bodyOffset + block.start + offset;
      packed.push(line);
    }
    emit();
  }
  emit();
  return { parts, oversizedLines };
}
