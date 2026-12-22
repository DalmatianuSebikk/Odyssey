/**
 * M3.2B-3 knowledge coverage inventory: derived from installed reference content only.
 * A heading shows that a topic is addressed, never how well; overlap is exact; a modified
 * file is reported unverified and is not indexed.
 */
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";


import { createExtensionCatalogue, resolveExtensionSourceRoots } from "../../src/extensions/index.ts";
import {
  KNOWN_KNOWLEDGE_GAPS,
  KNOWLEDGE_COVERAGE_METHOD,
  buildKnowledgeCoverage,
  type KnowledgeCoverageReport,
} from "../../src/knowledge/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { buildExtension, createTempRoot, defaultReferenceFiles, removeTempRoot } from "../helpers/extensions.ts";

const SHARED_BODY = `Applies only when the reviewed data is admitted evidence of the mission.\nEvery statement cites an evidence identifier.\nNothing here is a conclusion about the assessed system.\n`;

function openCatalogue(sourceRoots: readonly string[]): { store: MonolithStore; catalogue: ReturnType<typeof createExtensionCatalogue> } {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const catalogue = createExtensionCatalogue({ store, sourceRoots });
  return { store, catalogue };
}

describe("knowledge coverage inventory (M3.2B-3)", () => {
  test("indexes the installed built-in knowledge by heading topics, declared categories and exact overlaps", () => {
    const { store, catalogue } = openCatalogue(resolveExtensionSourceRoots({ repositoryRoot: process.cwd() }));
    try {
      for (const source of catalogue.listAvailable()) {
        if (source.extensionId === null || (source.manifest?.type !== "skill" && source.manifest?.type !== "knowledge-pack")) continue;
        expect(catalogue.install(source.extensionId).ok).toBe(true);
        expect(catalogue.enable(source.extensionId).ok).toBe(true);
      }
      const report = buildKnowledgeCoverage({ installed: store.listExtensions() });
      expect(report.method).toBe(KNOWLEDGE_COVERAGE_METHOD);
      // 11 skills (10 vendored + the bounded CWE extract), the native, MCP assessment, assessment profiles, defensive,
      // web assessment and defensive web baseline packs.
      expect(report.scope.extensions).toBe(20);
      // 11 single-reference skills, 3 native documents, three assessment methods, 9 web assessment and 3 defensive web
      // baseline documents; the defensive pack declares no reference.
      expect(report.scope.references).toBe(44);
      expect(report.scope.unverifiedReferences).toBe(0);
      expect(report.scope.enabledOnly).toBe(true);
      expect(report.references.every((reference) => reference.verified && reference.topics.length > 0 && reference.licence.length > 0)).toBe(true);
      // No shipped manifest declares a technology: the report says so instead of implying coverage.
      expect(report.references.every((reference) => reference.technologies.length === 0)).toBe(true);

      const cwe = report.references.find((reference) => reference.extensionId === "skill.cwe-weakness-reference");
      expect(cwe?.topics[0]).toBe("CWE weakness reference (bounded extract)");
      expect(cwe?.topics.filter((topic) => topic.startsWith("CWE-")).length).toBe(42);

      const checklist = report.overlaps.find((overlap) => overlap.topic === "implementation checklist");
      expect(checklist?.references.map((location) => location.referenceId)).toEqual([
        "skill.redhat-authorization#SKILL.md",
        "skill.redhat-request-validation#SKILL.md",
        "skill.redhat-secure-by-design#SKILL.md",
        "skill.redhat-vulnerability-management#SKILL.md",
      ]);
      expect(report.overlaps.some((overlap) => overlap.topic === "review process")).toBe(true);

      const reviewMethodology = report.categoryGroups.find((group) => group.category === "review-methodology");
      expect(reviewMethodology?.references).toBe(6);
      expect(report.gapCandidates.find((gap) => gap.area === "Mobile application security")?.headingMatches).toBe(1);
      expect(report.gapCandidates.find((gap) => gap.area === "Cryptography and key management")?.headingMatches).toBeGreaterThan(0);
      expect(report.knownGaps).toEqual(KNOWN_KNOWLEDGE_GAPS);
      expect(report.note).toContain("not a quality assessment");
    } finally {
      store.close();
    }
  });

  test("disabled entries are excluded by default and included only on request", () => {
    const root = createTempRoot("coverage-disabled");
    const { store, catalogue } = openCatalogue([root]);
    try {
      const skill = buildExtension(root, "skill.coverage-alpha", {
        extensionId: "skill.coverage-alpha",
        type: "skill",
        files: defaultReferenceFiles("alpha"),
      });
      expect(catalogue.install("skill.coverage-alpha").ok).toBe(true);
      // Installed but not enabled: nothing is claimed.
      expect(buildKnowledgeCoverage({ installed: store.listExtensions() }).references).toEqual([]);
      const all = buildKnowledgeCoverage({ installed: store.listExtensions(), enabledOnly: false });
      expect(all.scope.enabledOnly).toBe(false);
      expect(all.references.map((reference) => reference.lifecycle)).toEqual(["disabled", "disabled"]);
      expect(catalogue.enable("skill.coverage-alpha").ok).toBe(true);
      expect(buildKnowledgeCoverage({ installed: store.listExtensions() }).references).toHaveLength(2);
    } finally {
      store.close();
      removeTempRoot(root);
    }
  });

  test("reports exact shared headings and identical section bodies between references with line ranges", () => {
    const root = createTempRoot("coverage-overlap");
    const { store, catalogue } = openCatalogue([root]);
    try {
      const alpha = buildExtension(root, "skill.coverage-alpha", {
        extensionId: "skill.coverage-alpha",
        type: "skill",
        files: [
          {
            path: "alpha.md",
            content: `# Alpha\n\n## Evidence rules\n\n${SHARED_BODY}## When to Use\n\nAlpha-specific instructions.\n`,
          },
        ],
      });
      const beta = buildExtension(root, "skill.coverage-beta", {
        extensionId: "skill.coverage-beta",
        type: "skill",
        files: [
          {
            path: "beta.md",
            content: `# Beta\n\nIntro line.\n\n## When to Use\n\nBeta-specific instructions.\n\n## Evidence Rules\n\n${SHARED_BODY.replace("Every", "  Every")}## Unrelated\n\nText.\n`,
          },
        ],
      });
      for (const built of [alpha, beta]) {
        expect(catalogue.install(built.manifest.extensionId).ok).toBe(true);
        expect(catalogue.enable(built.manifest.extensionId).ok).toBe(true);
      }
      const report: KnowledgeCoverageReport = buildKnowledgeCoverage({ installed: store.listExtensions() });

      const evidenceRules = report.overlaps.find((overlap) => overlap.topic === "evidence rules");
      // Heading comparison is case-insensitive and punctuation-insensitive; each location is attributable.
      expect(evidenceRules?.references).toEqual([
        { referenceId: "skill.coverage-alpha#alpha.md", line: 3 },
        { referenceId: "skill.coverage-beta#beta.md", line: 9 },
      ]);
      expect(report.overlaps.find((overlap) => overlap.topic === "when to use")).not.toBeUndefined();

      // Identical section bodies: whitespace differences are ignored, wording is not.
      expect(report.duplicateSections).toHaveLength(1);
      expect(report.duplicateSections[0]?.left).toEqual({ referenceId: "skill.coverage-alpha#alpha.md", lineStart: 3, lineEnd: 7 });
      expect(report.duplicateSections[0]?.right).toEqual({ referenceId: "skill.coverage-beta#beta.md", lineStart: 9, lineEnd: 13 });
      expect(report.duplicateSections[0]?.normalizedHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(report.overlapsTruncated).toBe(false);
      expect(report.duplicateSectionsTruncated).toBe(false);

      // Declared categories come from each reference entry of the manifest (the helper declares "test").
      expect(report.categoryGroups).toEqual([{ category: "test", references: 2, topics: 7 }]);
    } finally {
      store.close();
      removeTempRoot(root);
    }
  });

  test("a reference file that no longer matches its inventory is reported unverified and is not indexed", () => {
    const root = createTempRoot("coverage-modified");
    const { store, catalogue } = openCatalogue([root]);
    try {
      const skill = buildExtension(root, "skill.coverage-modified", {
        extensionId: "skill.coverage-modified",
        type: "skill",
        files: [{ path: "ref.md", content: "# Original\n\nBody.\n" }],
      });
      expect(catalogue.install("skill.coverage-modified").ok).toBe(true);
      expect(catalogue.enable("skill.coverage-modified").ok).toBe(true);
      const verified = buildKnowledgeCoverage({ installed: store.listExtensions() });
      expect(verified.references[0]).toMatchObject({ verified: true, sectionCount: 1, topics: ["Original"] });

      writeFileSync(join(skill.root, "ref.md"), "# Tampered\n\nDifferent body.\n");
      const report = buildKnowledgeCoverage({ installed: store.listExtensions() });
      expect(report.scope.unverifiedReferences).toBe(1);
      expect(report.references[0]).toMatchObject({ verified: false, topics: [], sectionCount: 0, lifecycle: "enabled (modified)" });
      expect(report.overlaps).toEqual([]);
      expect(report.limitations.some((limitation) => limitation.includes("not indexed"))).toBe(true);
    } finally {
      store.close();
      removeTempRoot(root);
    }
  });

  test("headings inside code fences are not topics", () => {
    const root = createTempRoot("coverage-fences");
    const { store, catalogue } = openCatalogue([root]);
    try {
      const skill = buildExtension(root, "skill.coverage-fences", {
        extensionId: "skill.coverage-fences",
        type: "skill",
        files: [
          {
            path: "ref.md",
            content: "# Guide\n\n## Safe pattern\n\n```python\n# SAFE: value comes from settings\nvalue = settings.URL\n```\n\n## Review\n\nText.\n",
          },
        ],
      });
      expect(catalogue.install("skill.coverage-fences").ok).toBe(true);
      expect(catalogue.enable("skill.coverage-fences").ok).toBe(true);
      const report = buildKnowledgeCoverage({ installed: store.listExtensions() });
      expect(report.references[0]?.topics).toEqual(["Guide", "Safe pattern", "Review"]);
    } finally {
      store.close();
      removeTempRoot(root);
    }
  });
});
