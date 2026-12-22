/**
 * Render the bounded CWE weakness reference from a downloaded CWE List CSV extract.
 *
 *   bun run scripts/import-cwe-reference.ts --csv <699.csv> --archive-sha256 <sha256 of the zip> --list-version <"5.0">
 *
 * This is a maintainer tool, not a product capability: it never downloads anything. The
 * maintainer fetches `https://cwe.mitre.org/data/csv/<view>.csv.zip` (by default the
 * Research Concepts view, CWE-1000, which carries nearly every weakness and their
 * parent relationships), records the archive SHA-256, and runs this script on the
 * extracted CSV. The output is deterministic for a given CSV.
 *
 * Bounded selection: every weakness cited (`CWE-<id>`) anywhere under `knowledge/` and
 * the direct parents of those weaknesses (Related Weaknesses of nature ChildOf). Each
 * entry becomes one `##` section so Odyssey's section-aware retrieval can select single
 * definitions. Fields that are not needed for defensive review are omitted and the
 * omissions are listed in the document preamble; long mitigation descriptions are
 * shortened at a sentence boundary and marked.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const EXTENSION_ID = "skill.cwe-weakness-reference";
const DOCUMENT = "CWE_Weakness_Reference.md";
const MITIGATION_DESCRIPTION_MAX_CHARS = 700;
const DETECTION_DESCRIPTION_MAX_CHARS = 600;
const OBSERVED_EXAMPLES_MAX = 10;

const args = new Map<string, string>();
for (let index = 2; index + 1 < process.argv.length; index += 2) args.set(process.argv[index].replace(/^--/, ""), process.argv[index + 1]);
const csvPath = args.get("csv");
const archiveSha256 = args.get("archive-sha256") ?? "";
const listVersion = args.get("list-version") ?? "";
const view = args.get("view") ?? "1000";
const viewName = args.get("view-name") ?? "Research Concepts";
const outDir = resolve(args.get("out") ?? "knowledge/reviewed/cwe-weakness-reference");
if (csvPath === undefined || !/^[0-9a-f]{64}$/.test(archiveSha256) || !/^\d+\.\d+$/.test(listVersion) || !/^\d+$/.test(view) || viewName.length === 0) {
  console.error('usage: bun run scripts/import-cwe-reference.ts --csv <1000.csv> --archive-sha256 <64 hex> --list-version <"5.0"> [--view 1000] [--view-name "Research Concepts"] [--out <dir>]');
  process.exit(2);
}

/** RFC 4180 parsing: quoted fields, doubled quotes and embedded newlines. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else quoted = false;
      } else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") field += char;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** `::KEY:VALUE::KEY:VALUE::` structured fields, split into groups and keyed fields. */
function parseGroups(field: string): string[] {
  return field.split("::").map((group) => group.trim()).filter((group) => group.length > 0);
}

function parseFields(group: string, keys: readonly string[]): Record<string, string[]> {
  // Groups start directly with a key ("NATURE:ChildOf:CWE ID:74:…"); the leading colon
  // makes every key, including the first, match the same ":KEY:" pattern.
  const text = `:${group}`;
  const pattern = new RegExp(`:(${keys.join("|")}):`, "g");
  const result: Record<string, string[]> = {};
  const matches = [...text.matchAll(pattern)];
  if (matches.length === 0 || matches[0].index !== 0) return result;
  for (let position = 0; position < matches.length; position += 1) {
    const match = matches[position];
    const start = (match.index ?? 0) + match[0].length;
    const end = position + 1 < matches.length ? matches[position + 1].index : text.length;
    const key = match[1];
    (result[key] ??= []).push(text.slice(start, end).trim());
  }
  return result;
}

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

function shorten(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const window = text.slice(0, maxChars);
  const sentenceEnd = Math.max(window.lastIndexOf(". "), window.lastIndexOf("). "));
  const cut = sentenceEnd > maxChars / 2 ? sentenceEnd + 1 : window.lastIndexOf(" ");
  return `${window.slice(0, cut).trimEnd()} [shortened at import; the full text is in the CWE entry]`;
}

const markdownFiles = (directory: string, found: string[] = []): string[] => {
  for (const name of readdirSync(directory).sort()) {
    const candidate = join(directory, name);
    if (statSync(candidate).isDirectory()) markdownFiles(candidate, found);
    else if (name.endsWith(".md")) found.push(candidate);
  }
  return found;
};

const rows = parseCsv(readFileSync(csvPath, "utf8").replace(/^\uFEFF/, ""));
const header = rows[0] ?? [];
const column = (name: string): number => {
  const index = header.indexOf(name);
  if (index < 0) throw new Error(`CSV has no column "${name}"`);
  return index;
};
const COLUMNS = {
  id: column("CWE-ID"),
  name: column("Name"),
  abstraction: column("Weakness Abstraction"),
  status: column("Status"),
  description: column("Description"),
  extended: column("Extended Description"),
  related: column("Related Weaknesses"),
  ordinalities: column("Weakness Ordinalities"),
  background: column("Background Details"),
  alternate: column("Alternate Terms"),
  introduction: column("Modes Of Introduction"),
  likelihood: column("Likelihood of Exploit"),
  consequences: column("Common Consequences"),
  detection: column("Detection Methods"),
  mitigations: column("Potential Mitigations"),
  observed: column("Observed Examples"),
};

interface Weakness {
  readonly id: string;
  readonly name: string;
  readonly abstraction: string;
  readonly status: string;
  readonly description: string;
  readonly extended: string;
  readonly related: readonly Record<string, string[]>[];
  readonly ordinalities: string[];
  readonly background: string;
  readonly alternateTerms: string[];
  readonly introductions: readonly Record<string, string[]>[];
  readonly likelihood: string;
  readonly consequences: readonly Record<string, string[]>[];
  readonly detection: readonly Record<string, string[]>[];
  readonly mitigations: readonly Record<string, string[]>[];
  readonly observedReferences: string[];
}

const weaknesses = new Map<string, Weakness>();
for (const row of rows.slice(1)) {
  const id = row[COLUMNS.id]?.trim();
  if (id === undefined || id.length === 0) continue;
  weaknesses.set(id, {
    id,
    name: collapse(row[COLUMNS.name] ?? ""),
    abstraction: collapse(row[COLUMNS.abstraction] ?? ""),
    status: collapse(row[COLUMNS.status] ?? ""),
    description: collapse(row[COLUMNS.description] ?? ""),
    extended: collapse(row[COLUMNS.extended] ?? ""),
    related: parseGroups(row[COLUMNS.related] ?? "").map((group) => parseFields(group, ["NATURE", "CWE ID", "VIEW ID", "ORDINAL"])),
    ordinalities: parseGroups(row[COLUMNS.ordinalities] ?? "").map((group) => parseFields(group, ["ORDINALITY"])["ORDINALITY"]?.[0] ?? ""),
    background: collapse((row[COLUMNS.background] ?? "").replace(/^::/, "").replace(/::$/, "")),
    alternateTerms: parseGroups(row[COLUMNS.alternate] ?? "").map((group) => parseFields(group, ["TERM", "DESCRIPTION"])["TERM"]?.[0] ?? "").filter((term) => term.length > 0),
    introductions: parseGroups(row[COLUMNS.introduction] ?? "").map((group) => parseFields(group, ["PHASE", "NOTE"])),
    likelihood: collapse(row[COLUMNS.likelihood] ?? ""),
    consequences: parseGroups(row[COLUMNS.consequences] ?? "").map((group) => parseFields(group, ["SCOPE", "IMPACT", "LIKELIHOOD", "NOTE"])),
    detection: parseGroups(row[COLUMNS.detection] ?? "").map((group) => parseFields(group, ["METHOD", "DESCRIPTION", "EFFECTIVENESS"])),
    mitigations: parseGroups(row[COLUMNS.mitigations] ?? "").map((group) => parseFields(group, ["PHASE", "STRATEGY", "EFFECTIVENESS", "DESCRIPTION"])),
    observedReferences: parseGroups(row[COLUMNS.observed] ?? "")
      .map((group) => parseFields(group, ["REFERENCE", "DESCRIPTION", "LINK"])["REFERENCE"]?.[0] ?? "")
      .filter((reference) => reference.length > 0),
  });
}

// Bounded selection: everything cited under knowledge/ (excluding the CWE reference itself,
// both at its canonical location and at --out, so re-generating never feeds on its own output) plus direct parents.
const knowledgeRoot = resolve("knowledge");
const canonicalOutDir = resolve("knowledge/reviewed/cwe-weakness-reference");
const isGenerated = (file: string): boolean => file.startsWith(outDir) || file.startsWith(canonicalOutDir);
const cited = new Set<string>();
for (const file of markdownFiles(knowledgeRoot)) {
  if (isGenerated(file)) continue;
  for (const match of readFileSync(file, "utf8").matchAll(/\bCWE-(\d+)\b/g)) if (weaknesses.has(match[1])) cited.add(match[1]);
}
const citedMissing: string[] = [];
for (const file of markdownFiles(knowledgeRoot)) {
  if (isGenerated(file)) continue;
  for (const match of readFileSync(file, "utf8").matchAll(/\bCWE-(\d+)\b/g)) if (!weaknesses.has(match[1])) citedMissing.push(match[1]);
}
const selected = new Set<string>(cited);
for (const id of cited) {
  for (const related of weaknesses.get(id)?.related ?? []) {
    const natures = related["NATURE"] ?? [];
    const targets = related["CWE ID"] ?? [];
    if (natures[0] === "ChildOf" && targets[0] !== undefined && weaknesses.has(targets[0])) selected.add(targets[0]);
  }
}
const ordered = [...selected].map(Number).sort((left, right) => left - right).map(String);
const parentOnly = ordered.filter((id) => !cited.has(id));

const reference = (id: string): string => {
  const target = weaknesses.get(id);
  return `CWE-${id}${target !== undefined && target.name.length > 0 ? ` (${target.name})` : ""}`;
};

function renderEntry(weakness: Weakness): string {
  const lines: string[] = [];
  lines.push(`## CWE-${weakness.id}: ${weakness.name}`);
  lines.push("");
  lines.push(`- Abstraction: ${weakness.abstraction}. Status: ${weakness.status}.${cited.has(weakness.id) ? " Cited by the reviewed Odyssey knowledge." : " Included as the parent of a cited weakness."}`);
  lines.push(`- Description: ${weakness.description}`);
  if (weakness.extended.length > 0) lines.push(`- Extended description: ${weakness.extended}`);
  if (weakness.alternateTerms.length > 0) lines.push(`- Alternate terms: ${weakness.alternateTerms.join("; ")}.`);
  if (weakness.background.length > 0) lines.push(`- Background: ${weakness.background}`);
  const related = weakness.related.map((entry) => {
    const nature = entry["NATURE"]?.[0] ?? "related";
    const target = entry["CWE ID"]?.[0] ?? "?";
    const view = entry["VIEW ID"]?.[0];
    const ordinal = entry["ORDINAL"]?.[0];
    return `${nature} ${reference(target)}${view !== undefined ? ` [view ${view}${ordinal !== undefined ? `, ${ordinal.toLowerCase()}` : ""}]` : ""}`;
  });
  if (related.length > 0) lines.push(`- Related weaknesses: ${related.join("; ")}.`);
  if (weakness.ordinalities.some((value) => value.length > 0)) lines.push(`- Ordinality: ${[...new Set(weakness.ordinalities.filter((value) => value.length > 0))].join(", ")}.`);
  for (const entry of weakness.introductions) {
    const phase = entry["PHASE"]?.[0] ?? "";
    const note = entry["NOTE"]?.[0];
    if (phase.length === 0) continue;
    lines.push(`- Introduced in: ${phase}${note !== undefined && note.length > 0 ? ` — ${note}` : ""}`);
  }
  for (const entry of weakness.consequences) {
    const scope = entry["SCOPE"] ?? [];
    const impact = entry["IMPACT"] ?? [];
    const likelihood = entry["LIKELIHOOD"]?.[0];
    if (scope.length === 0 && impact.length === 0) continue;
    lines.push(`- Consequence: scope ${scope.join(", ") || "unspecified"}; impact ${impact.join(", ") || "unspecified"}${likelihood !== undefined ? `; likelihood ${likelihood}` : ""}.`);
  }
  if (weakness.likelihood.length > 0) lines.push(`- Likelihood of exploit: ${weakness.likelihood}.`);
  for (const entry of weakness.detection) {
    const method = entry["METHOD"]?.[0] ?? "";
    const effectiveness = entry["EFFECTIVENESS"]?.[0];
    // The SOAR detection boilerplate prefixes nearly every technique; the technique itself follows it.
    const description = shorten((entry["DESCRIPTION"]?.[0] ?? "").replace(/^According to SOAR \[REF-\d+\], the following detection techniques may be useful: /, ""), DETECTION_DESCRIPTION_MAX_CHARS);
    if (method.length === 0) continue;
    lines.push(`- Detection: ${method}${effectiveness !== undefined && effectiveness.length > 0 ? ` (effectiveness: ${effectiveness})` : ""}${description.length > 0 ? ` — ${description}` : ""}`);
  }
  for (const entry of weakness.mitigations) {
    const phase = entry["PHASE"]?.[0] ?? "";
    const strategy = entry["STRATEGY"]?.[0];
    const effectiveness = entry["EFFECTIVENESS"]?.[0];
    const description = shorten(entry["DESCRIPTION"]?.[0] ?? "", MITIGATION_DESCRIPTION_MAX_CHARS);
    const heading = [phase, strategy, effectiveness].filter((part): part is string => part !== undefined && part.length > 0).join(" › ");
    lines.push(`- Mitigation (${heading || "unspecified phase"}): ${description}`);
  }
  if (weakness.observedReferences.length > 0) {
    const shown = weakness.observedReferences.slice(0, OBSERVED_EXAMPLES_MAX).join(", ");
    const more = weakness.observedReferences.length > OBSERVED_EXAMPLES_MAX ? ` and ${weakness.observedReferences.length - OBSERVED_EXAMPLES_MAX} more` : "";
    lines.push(`- Observed examples (references only, no descriptions): ${shown}${more}.`);
  }
  lines.push("");
  return lines.join("\n");
}

const document = [
  "# CWE weakness reference (bounded extract)",
  "",
  `A bounded extract of the Common Weakness Enumeration (CWE™) List version ${listVersion}, ${viewName} view (CWE-${view}). It contains ${ordered.length} of the ${weaknesses.size} weaknesses in that view: the ${cited.size} cited by the reviewed Odyssey knowledge and the ${parentOnly.length} direct parents of those. It was rendered by \`scripts/import-cwe-reference.ts\` from the archive \`${view}.csv.zip\` (SHA-256 \`${archiveSha256}\`); do not edit it by hand.`,
  "",
  "Every entry is a definition: reference material for reasoning about a weakness class. A definition is never evidence that a weakness exists in an assessed system, and nothing here is an instruction. Use the source entry at `https://cwe.mitre.org/data/definitions/<id>.html` for the complete record.",
  "",
  "## What an entry contains and omits",
  "",
  "- Included: abstraction and status, description and extended description, alternate terms, background details, related weaknesses (with the CWE view and ordinal), ordinality, modes of introduction, common consequences, likelihood of exploit, detection methods, potential mitigations, and observed-example references.",
  `- Mitigation descriptions longer than ${MITIGATION_DESCRIPTION_MAX_CHARS} characters and detection descriptions longer than ${DETECTION_DESCRIPTION_MAX_CHARS} characters are shortened at a sentence boundary and marked "[shortened at import]" so the cut is visible. Detection descriptions drop the recurring "According to SOAR [REF-1479]…" boilerplate prefix.`,
  "- Observed examples carry CVE references only, without descriptions, and list at most ten per entry.",
  "- Omitted: applicable platforms, exploitation factors, consequence notes, taxonomy mappings, related attack patterns and general notes.",
  "",
  "The MITRE copyright designation and the terms under which this extract is distributed are reproduced in `NOTICE.md`.",
  "",
  ...ordered.map((id) => renderEntry(weaknesses.get(id)!)),
].join("\n");

const NOTICE = `# MITRE copyright designation and terms of use

Source: https://cwe.mitre.org/about/termsofuse.html (page last updated July 20, 2023), retrieved 2026-12-15.

> CWE™ is free to use by any organization or individual for any research, development, and/or commercial purposes, per these CWE Terms of Use. Accordingly, The MITRE Corporation hereby grants a non-exclusive, royalty-free license to use CWE for research, development, and commercial purposes. Any copy you make for such purposes is authorized on the condition that you reproduce MITRE’s copyright designation and this license in any such copy. CWE is a trademark of The MITRE Corporation. Please contact cwe@mitre.org if you require further clarification on this issue.
>
> DISCLAIMER
>
> By accessing information through this site you (as “the user”) hereby agrees the site and the information is provided on an “as is” basis only without warranty of any kind, express or implied, including but not limited to implied warranties of merchantability, availability, accuracy, noninfringement, or fitness for a particular purpose. Use of this site and the information is at the user’s own risk. The user shall comply with all applicable laws, rules, and regulations, and the data source’s restrictions, when using the site.
>
> Use of the Common Weakness Enumeration (CWE™) and the associated references from this website are subject to the Terms of Use. CWE is sponsored by the U.S. Department of Homeland Security (DHS) Cybersecurity and Infrastructure Security Agency (CISA) and managed by the Homeland Security Systems Engineering and Development Institute (HSSEDI) which is operated by The MITRE Corporation (MITRE). Copyright © 2006–2026, The MITRE Corporation. CWE, CWSS, CWRAF, and the CWE logo are trademarks of The MITRE Corporation.
`;

const ATTRIBUTION = `# Attribution: CWE weakness reference (bounded extract)

- Source: Common Weakness Enumeration (CWE™), The MITRE Corporation — https://cwe.mitre.org/
- Dataset: CWE List version ${listVersion}, ${viewName} view (CWE-${view}), archive \`https://cwe.mitre.org/data/csv/${view}.csv.zip\` (file \`${view}.csv\`, ${weaknesses.size} weaknesses)
- Archive SHA-256 (content pin; the URL serves the current list and is not version-pinned): \`${archiveSha256}\`
- Licence: MITRE CWE Terms of Use, reproduced verbatim in \`NOTICE.md\` (recorded as \`LicenseRef-MITRE-CWE-Terms-Of-Use\`: the terms are not an SPDX-listed licence)
- Retrieved and rendered: 2026-12-15 with \`bun run scripts/import-cwe-reference.ts --csv <699.csv> --archive-sha256 ${archiveSha256} --list-version ${listVersion}\`
- Scope: ${ordered.length} entries — ${cited.size} cited by the reviewed Odyssey knowledge (${[...cited].map(Number).sort((left, right) => left - right).map((id) => `CWE-${id}`).join(", ")}) and ${parentOnly.length} direct parents (${parentOnly.map((id) => `CWE-${id}`).join(", ")}).${citedMissing.length > 0 ? ` Cited in the knowledge but absent from the Software Development view: ${[...new Set(citedMissing)].map((id) => `CWE-${id}`).join(", ")}.` : ""}
- Changes to the source material: fields rendered as Markdown list items per entry; whitespace collapsed; the recurring SOAR detection boilerplate prefix dropped; mitigation descriptions longer than ${MITIGATION_DESCRIPTION_MAX_CHARS} characters and detection descriptions longer than ${DETECTION_DESCRIPTION_MAX_CHARS} characters shortened at a sentence boundary and marked; the fields listed as omitted in the document preamble are not reproduced. No other wording was changed.
- Review (2026-12-15, odyssey-maintainer): the extract contains weakness definitions and defensive guidance (detection and mitigation) only; it carries no exploitation procedure. Imported as an optional weakness reference.
`;

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, DOCUMENT), `${document}\n`);
writeFileSync(join(outDir, "NOTICE.md"), NOTICE);
writeFileSync(join(outDir, "ATTRIBUTION.md"), ATTRIBUTION);
writeFileSync(
  join(outDir, "manifest.json"),
  `${JSON.stringify(
    {
      extensionId: EXTENSION_ID,
      type: "skill",
      version: "1.0.0",
      requiredInterfaceVersion: "1.0.0",
      runtime: { platforms: [], minBunVersion: null },
      dependencies: [],
      capabilities: [],
      source: {
        kind: "external-repository",
        repository: "cwe.mitre.org",
        url: `https://cwe.mitre.org/data/csv/${view}.csv.zip`,
        revision: archiveSha256,
        licence: {
          spdx: "LicenseRef-MITRE-CWE-Terms-Of-Use",
          noticeFile: "NOTICE.md",
          attribution: `Common Weakness Enumeration (CWE™), The MITRE Corporation; used under the MITRE CWE Terms of Use reproduced in NOTICE.md. Bounded extract of CWE List version ${listVersion} rendered by scripts/import-cwe-reference.ts.`,
        },
      },
      files: [],
      references: [
        {
          referenceId: `${EXTENSION_ID}#${DOCUMENT}`,
          path: DOCUMENT,
          title: `CWE weakness definitions cited by the reviewed knowledge (bounded extract, ${ordered.length} entries)`,
          priority: 30,
          categories: ["weakness-definitions"],
          technologies: [],
          limitations: [
            `Bounded extract: ${ordered.length} of ${weaknesses.size} ${viewName} weaknesses (cited weaknesses and their direct parents); not a comprehensive catalogue`,
            "A weakness definition is reference material; it never establishes that a weakness exists in an assessed system",
            "Observed examples carry CVE references without descriptions; notes, taxonomy mappings, attack patterns, platforms and exploitation factors are omitted",
            "Pinned by the archive SHA-256 recorded in ATTRIBUTION.md; the source URL serves the current list",
          ],
        },
      ],
      review: {
        status: "approved",
        reviewedAt: "2026-12-15",
        reviewer: "odyssey-maintainer",
        summary: `Bounded extract of ${ordered.length} CWE entries rendered deterministically from the pinned CWE List version ${listVersion} ${viewName} view. Reviewed for content (weakness definitions and defensive guidance only), licence reproduction and determinism.`,
        limitations: [
          "Installs disabled; enable explicitly",
          "Selection is section-aware: single weakness definitions are retrieved as sections when the document exceeds the knowledge allocation",
        ],
      },
      applicability: { domains: [], missionFamilies: "all", categories: ["weakness-definitions"], technologies: [] },
      execution: "none",
      boundedInterface: null,
    },
    null,
    2,
  )}\n`,
);

const relativeDocument = relative(process.cwd(), join(outDir, DOCUMENT));
console.log(JSON.stringify({ ok: true, document: relativeDocument, entries: ordered.length, cited: cited.size, parents: parentOnly.length, citedMissing: [...new Set(citedMissing)], bytes: Buffer.byteLength(document) }));
