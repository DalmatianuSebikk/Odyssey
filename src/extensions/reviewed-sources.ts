/**
 * External source review register (M3.2B-2).
 *
 * Static record of the external repositories that were reviewed for the knowledge
 * catalogue, what was imported, what was excluded and why. Entries are evidence of a
 * review performed by the maintainers; they are not content and are never injected into
 * a context. Upstream install scripts are never executed; imported files are vendored
 * verbatim under `knowledge/reviewed/` with pinned revisions and content hashes.
 */

export type ReviewedSourceVerdict = "imported" | "partially-imported" | "excluded" | "deferred";

export interface ReviewedSourceRecord {
  readonly repository: string;
  readonly revision: string | null;
  readonly licence: string;
  readonly reviewedAt: string;
  readonly verdict: ReviewedSourceVerdict;
  readonly imported: readonly { readonly path: string; readonly extensionId: string }[];
  readonly excluded: readonly { readonly path: string; readonly reason: string }[];
  readonly notes: string;
}

export const REVIEWED_EXTERNAL_SOURCES: readonly ReviewedSourceRecord[] = [
  {
    repository: "Zyrexnn/Cybermes",
    revision: "657b5b27947cc614cc4b2f3752efa86f58317099",
    licence: "Apache-2.0",
    reviewedAt: "2026-12-15",
    verdict: "excluded",
    imported: [],
    excluded: [
      { path: "skills/triage-validation", reason: "bug-bounty report gate with bypass markers" },
      { path: "skills/evidence-hygiene", reason: "proof-of-concept redaction workflow" },
      { path: "skills/vulnerability-analysis", reason: "requires and generates proof-of-concept material" },
      { path: "skills/source-code-audit", reason: "credential hunting procedure" },
      { path: "knowledge/* (vendored PayloadsAllTheThings, HackTricks, Strix, Claude-BugHunter)", reason: "offensive corpus" },
      { path: "MCP interface (18 tools)", reason: "active target interaction, filesystem mutation, process execution, secret scanning and offensive knowledge retrieval; no bounded informational subset" },
    ],
    notes:
      "The MCP server exposes http probing, nmap, nuclei, crawling, fuzzing, subdomain discovery, report/PDF generation, secret scanning and offensive knowledge lookup. None fits Odyssey's informational-resource boundary, so no integration is registered and installation of an MCP server for this repository is refused.",
  },
  {
    repository: "trailofbits/skills",
    revision: "c8b882174a4a67ef0ff56ea9eb1f02fd62e764e5",
    licence: "CC-BY-SA-4.0",
    reviewedAt: "2026-12-15",
    verdict: "partially-imported",
    imported: [
      { path: "plugins/fp-check/skills/fp-check/SKILL.md", extensionId: "skill.trailofbits-fp-check" },
      { path: "plugins/vulnerability-triage-brocards/skills/vulnerability-triage-brocards/SKILL.md", extensionId: "skill.trailofbits-vulnerability-triage-brocards" },
    ],
    excluded: [
      { path: "plugins/audit-context-building/**", reason: "agent orchestration routing directives and file writes" },
      { path: "plugins/cvss-scoring/**", reason: "converts descriptions into CVSS severity automatically" },
      { path: "plugins/review-walkthrough/**", reason: "HTML report generator tooling" },
      { path: "plugins/second-opinion/**", reason: "delegates to external model CLIs" },
      { path: "plugins/sarif-parsing/**", reason: "tooling, not knowledge" },
      { path: "plugins/differential-review/**", reason: "git tooling procedure" },
      { path: "plugins/variant-analysis/**", reason: "bug-hunting procedure" },
    ],
    notes:
      "Imported files are vendored unmodified. They contain agent directives (allowed-tools frontmatter, routing language) and are therefore labelled untrusted reference material in every context. CC-BY-SA-4.0 ShareAlike applies to adapted material only; unmodified copies in a collection are redistributed with attribution.",
  },
  {
    repository: "RedHatProductSecurity/prodsec-skills",
    revision: "d7014af4efaeab0710fcb201a2022104717e086b",
    licence: "Apache-2.0",
    reviewedAt: "2026-12-15",
    verdict: "partially-imported",
    imported: [
      { path: "ge-core/secure-by-design/SKILL.md", extensionId: "skill.redhat-secure-by-design" },
      { path: "module/skills/authorization/SKILL.md", extensionId: "skill.redhat-authorization" },
      { path: "module/skills/request-validation/SKILL.md", extensionId: "skill.redhat-request-validation" },
      { path: "module/skills/vulnerability-management/SKILL.md", extensionId: "skill.redhat-vulnerability-management" },
    ],
    excluded: [
      { path: "experimental/finding-validation-pipeline.md", reason: "reproduction stage re-runs injection and attempts bypasses" },
      { path: "experimental/adversarial-finding-review.md", reason: "instructs crafting a trigger against the production binary" },
      { path: "ge-core/dependency-vulnerability-audit/**", reason: "scanner CLI usage and installation" },
      { path: "experimental/dependency-vulnerability-audit/**", reason: "scanner CLI usage and installation" },
      { path: "experimental/advisory-report-template.md", reason: "proof-of-concept report fields" },
      { path: "module/skills/fp-check/**", reason: "long variant with exploit markers; superseded by the Trail of Bits import" },
      { path: "module/skills/audit-context-building/**", reason: "long variant of an orchestration skill" },
    ],
    notes: "Imported files are Apache-2.0 originals, not among the third-party adaptations listed in the repository NOTICE.",
  },
  {
    repository: "facebookresearch/secpriv-skill",
    revision: "cbda04eb140ee8c2071898b6b53b27efc64f180a",
    licence: "MIT",
    reviewedAt: "2026-12-15",
    verdict: "imported",
    imported: [{ path: "SKILL.md", extensionId: "skill.meta-secpriv-detector-validator" }],
    excluded: [],
    notes:
      "The skill's numeric confidence threshold is its own methodology. Odyssey does not adopt it as a calibrated probability; the file is reference material only.",
  },
  {
    repository: "getsentry/skills",
    revision: "c6bfe453920f579a497019f3b03e8adbf182c32d",
    licence: "Apache-2.0",
    reviewedAt: "2026-12-15",
    verdict: "partially-imported",
    imported: [{ path: "skills/security-review/SKILL.md", extensionId: "skill.getsentry-security-review" }],
    excluded: [
      { path: "skills/security-model/**", reason: "not reviewed in full" },
      { path: "skills/gha-security-review/**", reason: "not reviewed in full" },
      { path: "skills/code-review/**", reason: "not reviewed in full" },
    ],
    notes: "The file states that it is reference material based on the OWASP Cheat Sheet Series (CC BY-SA 4.0); the Apache-2.0 licence of the repository is retained.",
  },
  {
    repository: "OWASP/CheatSheetSeries",
    revision: "b21ad045cb12db58263b577b65c0ea9beb7d6527",
    licence: "CC-BY-SA-4.0",
    reviewedAt: "2026-12-15",
    verdict: "partially-imported",
    imported: [
      { path: "cheatsheets/Security_Terminology_Cheat_Sheet.md", extensionId: "skill.owasp-security-terminology" },
      { path: "cheatsheets/Secure_Code_Review_Cheat_Sheet.md", extensionId: "skill.owasp-secure-code-review" },
    ],
    excluded: [
      { path: "cheatsheets/MCP_Security_Cheat_Sheet.md", reason: "cited as a design reference for Odyssey's MCP boundary; not injected" },
      { path: "cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.md", reason: "cited as a design reference for prompt boundaries; not injected" },
      { path: "cheatsheets/Input_Validation_Cheat_Sheet.md", reason: "not reviewed in full" },
      { path: "cheatsheets/Email_Validation_and_Verification_Cheat_Sheet.md", reason: "not reviewed in full" },
      { path: "cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.md", reason: "not reviewed in full" },
      { path: "cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.md", reason: "not reviewed in full" },
    ],
    notes: "Imported sheets are vendored unmodified under CC-BY-SA-4.0 with attribution.",
  },
  {
    repository: "cwe.mitre.org",
    // Not a Git repository: the revision is the SHA-256 of the pinned source archive.
    revision: "b3b8fc1bb6e2398ce4f1a7b0f5f74949f6cd568a26190d203e1103c3aafa6ff5",
    licence: "MITRE CWE Terms of Use (copyright designation and licence reproduced in NOTICE.md)",
    reviewedAt: "2026-12-15",
    verdict: "partially-imported",
    imported: [
      { path: "data/csv/1000.csv.zip (CWE List version 5.0, Research Concepts view)", extensionId: "skill.cwe-weakness-reference" },
    ],
    excluded: [
      { path: "entries not cited by the reviewed knowledge, except direct parents of cited weaknesses", reason: "bounded extract of 42 of 956 entries; not a comprehensive catalogue" },
      { path: "Related Attack Patterns (CAPEC), Taxonomy Mappings, Notes, Exploitation Factors, Applicable Platforms", reason: "not needed for defensive review; attack-pattern mappings omitted" },
      { path: "Observed Examples descriptions", reason: "vulnerability narratives; references are kept without descriptions" },
    ],
    notes:
      "Rendered deterministically by scripts/import-cwe-reference.ts from the archive with SHA-256 b3b8fc1bb6e2398ce4f1a7b0f5f74949f6cd568a26190d203e1103c3aafa6ff5 (the URL serves the current list, so the archive hash is the pin). Definitions and defensive guidance only; a definition is never evidence that a weakness exists.",
  },
];

export interface ExcludedExtensionRecord {
  readonly extensionId: string;
  readonly repository: string;
  readonly reason: string;
}

/** Extensions whose installation is refused because the reviewed source was excluded. */
export const REVIEWED_EXCLUDED_EXTENSIONS: readonly ExcludedExtensionRecord[] = [
  {
    extensionId: "mcp-server.cybermes",
    repository: "Zyrexnn/Cybermes",
    reason:
      "Reviewed 2026-12-15 at 657b5b27947cc614cc4b2f3752efa86f58317099 and excluded; reassessed for M3.2B-3 with the same verdict: the server's interface performs active target interaction, filesystem mutation, process execution and secret scanning, and serves an offensive corpus (200+ exploitation playbooks plus PayloadsAllTheThings and HackTricks material). It speaks JSON-RPC over stdio (Odyssey never launches processes) and exposes its knowledge only through tools such as search_knowledge and get_skill; Odyssey's informational MCP client only reads approved informational resources over HTTP and never invokes tools, so no bounded informational subset or separable defensive reference exists. No trust exception is made.",
  },
];

export function findExcludedExtension(extensionId: string): ExcludedExtensionRecord | null {
  return REVIEWED_EXCLUDED_EXTENSIONS.find((record) => record.extensionId === extensionId) ?? null;
}
