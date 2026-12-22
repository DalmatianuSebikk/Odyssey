import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createExtensionCatalogue, resolveExtensionSourceRoots } from "../../src/extensions/index.ts";
import {
  createCatalogueKnowledgeSource,
  indexMarkdownSections,
  selectKnowledgeUnits,
} from "../../src/knowledge/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const ROOT = resolve("knowledge/reviewed/cwe-weakness-reference");
const DOCUMENT_PATH = join(ROOT, "CWE_Weakness_Reference.md");
const REFERENCE_ID = "skill.cwe-weakness-reference#CWE_Weakness_Reference.md";
const DOCUMENT = readFileSync(DOCUMENT_PATH, "utf8");
const MANIFEST = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8"));

describe("bounded CWE weakness reference (M3.2B-3)", () => {
  test("the vendored extract is one section per weakness, bounded and free of raw dataset separators", () => {
    const headings = DOCUMENT.split("\n").filter((line) => line.startsWith("## CWE-"));
    expect(headings).toHaveLength(42);
    expect(headings.every((line) => /^## CWE-\d+: \S/.test(line))).toBe(true);
    for (const id of ["22", "79", "89", "94", "287", "352", "798", "918", "1336"]) {
      expect(headings.some((line) => line.startsWith(`## CWE-${id}: `))).toBe(true);
    }
    expect(DOCUMENT).toContain("It contains 42 of the 956 weaknesses");
    expect(DOCUMENT).toContain("never evidence that a weakness exists in an assessed system");
    expect(DOCUMENT).not.toContain("```");
    // Rendered fields never leak the dataset's `::KEY:VALUE::` structure.
    expect(DOCUMENT.split("\n").filter((line) => line.startsWith("- ") && line.includes("::"))).toEqual([]);

    const index = indexMarkdownSections({ referenceId: REFERENCE_ID, content: DOCUMENT });
    const weaknessSections = index.sections.filter((section) => /^CWE-\d+:/.test(section.title));
    expect(weaknessSections).toHaveLength(42);
    expect(weaknessSections.every((section) => section.ownContent.includes("Description:"))).toBe(true);
    expect(weaknessSections.every((section) => section.ownContent.includes("Abstraction:") && section.ownContent.includes("Status:"))).toBe(true);
    // Every weakness hangs directly under the document title, so a selected section carries that breadcrumb.
    const documentSection = index.sections.find((section) => section.level === 1)!;
    expect(documentSection.title).toBe("CWE weakness reference (bounded extract)");
    expect(weaknessSections.every((section) => section.parentSectionId === documentSection.sectionId)).toBe(true);
    expect(weaknessSections[0]?.headingPath[0]).toBe("CWE weakness reference (bounded extract)");
  });

  test("the licence designation, the terms of use and the archive pin travel with the content", () => {
    const notice = readFileSync(join(ROOT, "NOTICE.md"), "utf8");
    expect(notice).toContain("The MITRE Corporation hereby grants a non-exclusive, royalty-free license to use CWE");
    expect(notice).toContain("reproduce MITRE’s copyright designation and this license in any such copy");
    expect(notice).toContain("Copyright © 2006–2026, The MITRE Corporation");
    expect(MANIFEST.source.kind).toBe("external-repository");
    expect(MANIFEST.source.repository).toBe("cwe.mitre.org");
    expect(MANIFEST.source.revision).toMatch(/^[0-9a-f]{64}$/);
    expect(MANIFEST.source.licence.spdx).toBe("LicenseRef-MITRE-CWE-Terms-Of-Use");
    expect(MANIFEST.source.licence.noticeFile).toBe("NOTICE.md");
    expect(MANIFEST.execution).toBe("none");
    expect(MANIFEST.review.status).toBe("approved");
    expect(MANIFEST.references).toHaveLength(1);
    expect(MANIFEST.references[0].limitations.join(" ")).toContain("never establishes that a weakness exists");
    expect(readFileSync(join(ROOT, "ATTRIBUTION.md"), "utf8")).toContain(MANIFEST.source.revision);
  });

  test("the catalogue installs the extract as compatible reference material and selects single weakness definitions as sections", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const catalogue = createExtensionCatalogue({ store, sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd() }) });
    expect(catalogue.install("skill.cwe-weakness-reference").ok).toBe(true);
    expect(catalogue.enable("skill.cwe-weakness-reference").ok).toBe(true);

    const source = createCatalogueKnowledgeSource({ listExtensions: () => store.listExtensions() });
    const selected = source.selectReferences({
      missionId: "mission-cwe",
      missionFamily: "blue-teaming",
      domainId: "source-code-review",
      questionId: "trust-boundary-path",
    });
    const reference = selected.find((entry) => entry.extensionId === "skill.cwe-weakness-reference");
    expect(reference).toBeDefined();
    expect(reference?.content).toBe(DOCUMENT);
    expect(reference?.licence).toBe("LicenseRef-MITRE-CWE-Terms-Of-Use");

    // A knowledge allocation far below the whole document (≈41k estimated units) selects sections.
    const selection = selectKnowledgeUnits({
      documents: [reference!],
      query: {
        domainId: "source-code-review",
        missionFamily: "blue-teaming",
        questionId: "trust-boundary-path",
        assessmentObjective: "Review neutralization of untrusted input used in SQL commands and web page generation",
        questionDescription: "Trace attacker-controlled data into database queries and rendered pages",
        technologies: [],
      },
      budget: { knowledgeUnits: 4000, informationalUnits: 0, sectionMaxUnits: 2000 },
      affectedQuestionId: "trust-boundary-path",
    });
    expect(selection.documents[0]?.mode).toBe("sections");
    expect(selection.included.length).toBeGreaterThan(1);
    expect(selection.included.every((unit) => unit.item.section !== undefined)).toBe(true);
    expect(selection.included.every((unit) => unit.item.section?.sectionId.startsWith(`${REFERENCE_ID}#L`) ?? false)).toBe(true);
    const titles = selection.included.map((unit) => unit.item.section?.headingPath.at(-1) ?? "");
    expect(titles.some((title) => title.includes("Neutralization"))).toBe(true);
    expect(selection.included.reduce((total, unit) => total + unit.estimatedUnits, 0)).toBeLessThanOrEqual(4000);
  });

  test("the generator is deterministic for a given dataset and renders parents of cited weaknesses", () => {
    const header =
      "CWE-ID,Name,Weakness Abstraction,Status,Description,Extended Description,Related Weaknesses,Weakness Ordinalities,Applicable Platforms,Background Details,Alternate Terms,Modes Of Introduction,Exploitation Factors,Likelihood of Exploit,Common Consequences,Detection Methods,Potential Mitigations,Observed Examples,Functional Areas,Affected Resources,Taxonomy Mappings,Related Attack Patterns,Notes";
    const row = (values: Record<string, string>): string => {
      const columns = header.split(",");
      return columns
        .map((column) => {
          const value = values[column] ?? "";
          return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
        })
        .join(",");
    };
    const csv = [
      header,
      row({
        "CWE-ID": "74",
        Name: "Improper Neutralization of Special Elements in Output Used by a Downstream Component",
        "Weakness Abstraction": "Class",
        Status: "Draft",
        Description: "The product does not neutralize or incorrectly neutralizes special elements in the output.",
        "Related Weaknesses": "::NATURE:ChildOf:CWE ID:707:VIEW ID:1000:ORDINAL:Primary::",
        "Background Details": "::Synthetic background::",
      }),
      row({
        "CWE-ID": "79",
        Name: "Improper Neutralization of Input During Web Page Generation",
        "Weakness Abstraction": "Base",
        Status: "Stable",
        Description: "The product does not neutralize user-controllable input before placing it in a web page.",
        "Related Weaknesses": "::NATURE:ChildOf:CWE ID:74:VIEW ID:1000:ORDINAL:Primary::",
        "Common Consequences": "::SCOPE:Confidentiality:IMPACT:Read Application Data:LIKELIHOOD:High::",
        "Detection Methods": "::METHOD:Automated Static Analysis:EFFECTIVENESS:Moderate:DESCRIPTION:According to SOAR [REF-1], the following detection techniques may be useful: Focused manual spotcheck.::",
        "Potential Mitigations": `::PHASE:Implementation:STRATEGY:Output Encoding:DESCRIPTION:${"Use an output encoding. ".repeat(60)}::`,
        "Observed Examples": "::REFERENCE:CVE-2000-0001:DESCRIPTION:x:LINK:https://example.invalid::",
      }),
      "",
    ].join("\n");
    const directory = mkdtempSync(join(tmpdir(), "odyssey-cwe-"));
    try {
      const csvPath = join(directory, "1000.csv");
      writeFileSync(csvPath, csv);
      const outputs = ["a", "b"].map((name) => join(directory, name));
      for (const out of outputs) {
        const proc = Bun.spawnSync({
          cmd: ["bun", "run", "scripts/import-cwe-reference.ts", "--csv", csvPath, "--archive-sha256", "a".repeat(64), "--list-version", "9.9", "--view-name", "Test View", "--out", out],
          cwd: process.cwd(),
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(proc.exitCode).toBe(0);
      }
      const [firstDir = "", secondDir = ""] = outputs;
      const first = readFileSync(join(firstDir, "CWE_Weakness_Reference.md"), "utf8");
      const second = readFileSync(join(secondDir, "CWE_Weakness_Reference.md"), "utf8");
      expect(first).toBe(second);
      expect(first).toContain("Test View view (CWE-1000)");
      expect(first.match(/^## CWE-\d+: /gm)).toHaveLength(2);
      expect(first).toContain("## CWE-74: ");
      expect(first).toContain("Included as the parent of a cited weakness.");
      expect(first).toContain("Cited by the reviewed Odyssey knowledge.");
      expect(first).toContain("- Background: Synthetic background");
      expect(first).toContain("effectiveness: Moderate");
      expect(first).toContain("Focused manual spotcheck.");
      expect(first.split("\n").filter((line) => line.startsWith("- Detection:")).every((line) => !line.includes("According to SOAR"))).toBe(true);
      expect(first).toContain("[shortened at import; the full text is in the CWE entry]");
      // No likelihood field is rendered when the dataset carries none.
      expect(first).not.toContain("- Likelihood of exploit");
      expect(first).toContain("Observed examples (references only, no descriptions): CVE-2000-0001.");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
