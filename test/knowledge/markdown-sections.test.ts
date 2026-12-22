/**
 * M3.2B-3 — deterministic Markdown section indexing: ATX hierarchy with
 * breadcrumbs, section identity tied to the parent document and revision,
 * fence-aware heading detection, and bounded subdivision that never edits or
 * silently truncates the source text.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  indexMarkdownSections,
  renderSectionUnit,
  sectionHasBody,
  subdivideSection,
  type MarkdownSection,
} from "../../src/knowledge/index.ts";

const REF = "skill.example#guide.md";

const DOC = [
  "# Guide", // 1
  "", // 2
  "Intro paragraph before the first section.", // 3
  "", // 4
  "## Setup", // 5
  "", // 6
  "Setup body.", // 7
  "", // 8
  "### Setup details", // 9
  "", // 10
  "- step one", // 11
  "- step two", // 12
  "", // 13
  "```bash", // 14
  "# not a heading", // 15
  "echo hi", // 16
  "```", // 17
  "", // 18
  "## Usage", // 19
  "", // 20
  "Usage body.", // 21
  "", // 22
].join("\n");

describe("Markdown section indexing", () => {
  test("indexes ATX headings with breadcrumb, parent, line range and document identity", () => {
    const index = indexMarkdownSections({ referenceId: REF, content: DOC });
    const titles = index.sections.map((section) => [section.level, section.title, section.headingPath.join(" > ")]);

    expect(titles).toEqual([
      [1, "Guide", "Guide"],
      [2, "Setup", "Guide > Setup"],
      [3, "Setup details", "Guide > Setup > Setup details"],
      [2, "Usage", "Guide > Usage"],
    ]);
    const [guide, setup, details, usage] = index.sections as [MarkdownSection, MarkdownSection, MarkdownSection, MarkdownSection];
    expect(guide.parentSectionId).toBeNull();
    expect(setup.parentSectionId).toBe(guide.sectionId);
    expect(details.parentSectionId).toBe(setup.sectionId);
    expect(usage.parentSectionId).toBe(guide.sectionId);
    expect(setup.sectionId).toBe(`${REF}#L5-L8`);
    expect(details.sectionId).toBe(`${REF}#L9-L18`);
    expect(details.referenceId).toBe(REF);
    expect(details.lineStart).toBe(9);
    expect(details.lineEnd).toBe(18);
    expect(usage.lineStart).toBe(19);
    expect(usage.lineEnd).toBe(22);
    expect(usage.ownContent).toBe("## Usage\n\nUsage body.\n");
    expect(sectionHasBody(usage)).toBe(true);
    expect(index.lineCount).toBe(DOC.split("\n").length);
    // Parent identity survives the document revision: a different parent id yields different section ids.
    expect(indexMarkdownSections({ referenceId: "skill.other#guide.md", content: DOC }).sections[1]?.sectionId).toBe(
      "skill.other#guide.md#L5-L8",
    );
  });

  test("headings inside fenced code blocks are never headings; setext underlines are ignored", () => {
    const content = ["# Real", "", "```", "# Fake", "```", "", "~~~sh", "## Also fake", "~~~", "", "Setext-ish", "==========", ""].join("\n");
    const index = indexMarkdownSections({ referenceId: REF, content });
    expect(index.sections.map((section) => section.title)).toEqual(["Real"]);
    expect(index.sections[0]?.ownContent).toContain("# Fake");
  });

  test("a non-empty preamble becomes a level-0 section; an empty one does not", () => {
    const withPreamble = indexMarkdownSections({ referenceId: REF, content: "Preamble text.\n\n# Heading\n\nBody.\n" });
    expect(withPreamble.sections.map((section) => section.level)).toEqual([0, 1]);
    expect(withPreamble.sections[0]?.headingPath).toEqual([]);
    expect(withPreamble.sections[0]?.sectionId).toBe(`${REF}#L1-L2`);

    const withoutPreamble = indexMarkdownSections({ referenceId: REF, content: "\n\n# Heading\n\nBody.\n" });
    expect(withoutPreamble.sections.map((section) => section.level)).toEqual([1]);
    expect(withoutPreamble.sections[0]?.sectionId).toBe(`${REF}#L3-L6`);
  });

  test("heading-only parents are kept as breadcrumbs and are not selectable bodies", () => {
    const index = indexMarkdownSections({ referenceId: REF, content: "# Parent\n## Child\n\nBody.\n" });
    expect(index.sections).toHaveLength(2);
    expect(sectionHasBody(index.sections[0] as MarkdownSection)).toBe(false);
    expect(sectionHasBody(index.sections[1] as MarkdownSection)).toBe(true);
    expect(index.sections[1]?.parentSectionId).toBe(index.sections[0]?.sectionId);
  });

  test("identical bytes always produce the identical index", () => {
    const first = indexMarkdownSections({ referenceId: REF, content: DOC });
    const second = indexMarkdownSections({ referenceId: REF, content: `${DOC}` });
    expect(second).toEqual(first);
    expect(first.sections[0]?.ownContentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  test("the vendored OWASP sheet indexes with the bash-fence comment lines left inside their section", () => {
    const path = resolve("knowledge/reviewed/owasp-secure-code-review/Secure_Code_Review_Cheat_Sheet.md");
    const content = readFileSync(path, "utf8");
    const referenceId = "skill.owasp-secure-code-review#Secure_Code_Review_Cheat_Sheet.md";
    const index = indexMarkdownSections({ referenceId, content });
    const commentLines = [266, 269, 272];
    expect(index.sections.some((section) => commentLines.includes(section.lineStart))).toBe(false);
    expect(index.sections.some((section) => /^Find (hardcoded secrets|unsafe functions|potential injections)$/.test(section.title))).toBe(false);
    const commandLine = index.sections.find((section) => section.title === "Command-Line Pattern Detection");
    expect(commandLine?.level).toBe(3);
    expect(commandLine?.headingPath.at(-1)).toBe("Command-Line Pattern Detection");
    expect(commandLine?.headingPath[0]).toBe("Secure Code Review Cheat Sheet");
    expect(commandLine?.ownContent).toContain("# Find hardcoded secrets");
    expect(index.sections[0]?.title).toBe("Secure Code Review Cheat Sheet");
    // Sections tile the document without gaps or overlaps.
    for (let position = 1; position < index.sections.length; position += 1) {
      expect(index.sections[position]?.lineStart).toBe((index.sections[position - 1]?.lineEnd ?? 0) + 1);
    }
  });
});

describe("section rendering and subdivision", () => {
  function section(content: string): MarkdownSection {
    const index = indexMarkdownSections({ referenceId: REF, content });
    const found = index.sections.find((entry) => sectionHasBody(entry));
    if (found === undefined) throw new Error("no section with body");
    return found;
  }

  test("a rendered unit states document, breadcrumb, source lines, revision, licence, part and limitations around verbatim text", () => {
    const unit = renderSectionUnit({
      documentTitle: "Guide",
      sourceId: "example/guide",
      sourceRevision: "abc123",
      licence: "CC-BY-SA-4.0",
      headingPath: ["Guide", "Setup"],
      lineStart: 6,
      lineEnd: 8,
      part: { index: 2, total: 3 },
      limitations: ["Large reference", "General guidance only"],
      body: "## Setup\n\nSetup body.",
    });
    const [header, ...rest] = unit.split("\n");
    expect(header).toBe(
      '[Reference section of "Guide" — heading path: Guide > Setup — source lines L6-L8 — source: example/guide@abc123 — licence: CC-BY-SA-4.0 — part 2 of 3]',
    );
    expect(rest.slice(0, -1).join("\n")).toBe("## Setup\n\nSetup body.");
    expect(rest.at(-1)).toBe("[Reference limitations: Large reference | General guidance only]");
    expect(
      renderSectionUnit({
        documentTitle: "T",
        sourceId: "s",
        sourceRevision: null,
        licence: "MIT",
        headingPath: ["T"],
        lineStart: 1,
        lineEnd: 1,
        part: null,
        limitations: [],
        body: "body",
      }),
    ).toBe('[Reference section of "T" — heading path: T — source lines L1-L1 — source: s — licence: MIT]\nbody');
  });

  test("an oversized section is split at paragraph boundaries; every part repeats the heading and stays within the budget", () => {
    const paragraphs = Array.from({ length: 6 }, (_, index) => `Paragraph ${index} ${"word ".repeat(60).trim()}`).join("\n\n");
    const target = section(`## Topic\n\n${paragraphs}\n`);
    const maxUnits = 220;
    const { parts, oversizedLines } = subdivideSection(target, maxUnits);
    expect(oversizedLines).toEqual([]);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.body.split("\n")[0]).toBe("## Topic");
      expect(Math.ceil(new TextEncoder().encode(part.body).byteLength / 4)).toBeLessThanOrEqual(maxUnits);
      expect(part.lineStart).toBeGreaterThanOrEqual(target.lineStart);
      expect(part.lineEnd).toBeLessThanOrEqual(target.lineEnd);
    }
    // Source text is exact: each part carries the verbatim source lines of its range and the ranges tile the body.
    const sourceLines = `## Topic\n\n${paragraphs}\n`.split("\n");
    expect(parts.map((part) => [part.lineStart, part.lineEnd])[0]).toEqual([2, 5]);
    for (const part of parts) {
      expect(part.body.split("\n").slice(1)).toEqual(sourceLines.slice(part.lineStart - 1, part.lineEnd));
    }
    for (let position = 1; position < parts.length; position += 1) {
      expect(parts[position]?.lineStart).toBe((parts[position - 1]?.lineEnd ?? 0) + 1);
    }
    expect(parts.at(-1)?.lineEnd).toBe(sourceLines.length);
    // No part boundary falls inside a paragraph (the last part may end with the section's trailing blank line).
    for (const part of parts.slice(0, -1)) {
      expect(part.body.split("\n").at(-1)?.trim()).not.toBe("");
    }
  });

  test("a single source line longer than the budget is reported, never truncated", () => {
    const longLine = "x".repeat(4000);
    const target = section(`## Topic\n\nshort\n\n${longLine}\n`);
    const { parts, oversizedLines } = subdivideSection(target, 200);
    expect(oversizedLines).toEqual([5]);
    expect(parts).toHaveLength(1);
    expect(parts[0]?.body).toBe("## Topic\n\nshort");
    expect(parts.some((part) => part.body.includes("xxxx"))).toBe(false);
  });

  test("a fenced block is kept atomic while it fits the budget", () => {
    const fence = "```python\ndef f():\n    return 1\n```";
    const target = section(`## Topic\n\n${fence}\n\nafter\n`);
    const { parts } = subdivideSection(target, 13);
    expect(parts.map((part) => part.body)).toEqual(["## Topic\n\n```python\ndef f():\n    return 1\n```", "## Topic\n\nafter\n"]);
    expect(parts.map((part) => [part.lineStart, part.lineEnd])).toEqual([
      [2, 6],
      [7, 9],
    ]);
  });
});

test("omitted lines split contiguous citation ranges even within one paragraph", () => {
  const lines = ["# Notes", "One", "x".repeat(500), "Two", "Three"];
  const section = indexMarkdownSections({ referenceId: REF, content: lines.join("\n") }).sections[0]!;
  const { parts, oversizedLines } = subdivideSection(section, 20);
  expect(oversizedLines).toEqual([3]);
  expect(parts.map(({ lineStart, lineEnd }) => [lineStart, lineEnd])).toEqual([[2, 2], [4, 5]]);
  for (const part of parts) {
    expect(part.body).toBe([lines[0], ...lines.slice(part.lineStart - 1, part.lineEnd)].join("\n"));
  }
});
