/**
 * Knowledge coverage inventory (M3.2B-3).
 *
 * Derived only from INSTALLED reference content. Every installed skill and knowledge-pack
 * reference file is read, re-hashed against its manifest inventory and indexed with the
 * same deterministic Markdown section indexer that retrieval uses. The report states which
 * topics the installed knowledge declares through its headings, where those topics overlap,
 * which declared categories exist and which defensive areas have no installed guidance.
 *
 * This is an inventory of headings and declarations. It does not assess the quality,
 * correctness or completeness of the text, and a listed topic is not evidence of expertise.
 * A file whose hash no longer matches its inventory is reported as unverified and its
 * content is not indexed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ExtensionLockEntry, ExtensionType } from "../contracts/index.ts";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { estimateTextUnits } from "../ae35/estimator.ts";
import { indexMarkdownSections } from "./markdown-sections.ts";

export const KNOWLEDGE_COVERAGE_METHOD = "odyssey-knowledge-coverage-inventory-v1";

const utf8Encoder = new TextEncoder();

const MAX_TOPICS_PER_REFERENCE = 80;
const MAX_TOPIC_OVERLAPS = 60;
const MAX_DUPLICATE_SECTIONS = 40;
const TOPIC_MAX_LEVEL = 3;

export interface KnowledgeReferenceCoverage {
  readonly referenceId: string;
  readonly extensionId: string;
  readonly extensionType: ExtensionType;
  readonly title: string;
  readonly path: string;
  readonly bytes: number;
  readonly estimatedUnits: number;
  readonly lineCount: number;
  /** Every heading outside code fences, any level. */
  readonly sectionCount: number;
  /** Heading titles up to level 3 in document order; truncated at MAX_TOPICS_PER_REFERENCE. */
  readonly topics: readonly string[];
  readonly topicsTruncated: boolean;
  readonly categories: readonly string[];
  readonly technologies: readonly string[];
  readonly domains: readonly string[];
  readonly licence: string;
  readonly sourceId: string;
  readonly sourceRevision: string | null;
  /** Review status the installed manifest declares (not the operator decision). */
  readonly reviewStatus: string;
  /** Activation of the installed entry. */
  readonly lifecycle: string;
  /** The file still hashes to its manifest inventory entry. */
  readonly verified: boolean;
}

export interface KnowledgeTopicOverlap {
  /** Normalized heading shared by at least two references. */
  readonly topic: string;
  readonly references: readonly { readonly referenceId: string; readonly line: number }[];
}

export interface KnowledgeDuplicateSection {
  readonly left: { readonly referenceId: string; readonly lineStart: number; readonly lineEnd: number };
  readonly right: { readonly referenceId: string; readonly lineStart: number; readonly lineEnd: number };
  /** Hash of the normalized section body. */
  readonly normalizedHash: string;
  readonly lines: number;
}

/**
 * A defensive area the maintainer judged under-covered after reading the installed
 * heading outline. `headingMatches` and `categoryMatches` are computed so the judgment can
 * be inspected: a non-zero count shows where the area is mentioned, not that it is covered.
 */
export interface KnowledgeGapCandidate {
  readonly area: string;
  readonly probeTerms: readonly string[];
  readonly headingMatches: number;
  readonly categoryMatches: number;
  readonly note: string;
}

export interface KnowledgeCoverageReport {
  readonly method: typeof KNOWLEDGE_COVERAGE_METHOD;
  readonly scope: {
    readonly extensions: number;
    readonly references: number;
    readonly unverifiedReferences: number;
    readonly totalBytes: number;
    readonly enabledOnly: boolean;
  };
  readonly references: readonly KnowledgeReferenceCoverage[];
  readonly categoryGroups: readonly { readonly category: string; readonly references: number; readonly topics: number }[];
  readonly overlaps: readonly KnowledgeTopicOverlap[];
  readonly overlapsTruncated: boolean;
  readonly duplicateSections: readonly KnowledgeDuplicateSection[];
  readonly duplicateSectionsTruncated: boolean;
  readonly gapCandidates: readonly KnowledgeGapCandidate[];
  readonly knownGaps: readonly string[];
  readonly limitations: readonly string[];
  readonly note: string;
}

const GAP_CANDIDATES: readonly Omit<KnowledgeGapCandidate, "headingMatches" | "categoryMatches">[] = [
  {
    area: "Cryptography and key management",
    probeTerms: ["cryptography", "cryptographic", "encryption", "key management", "hashing"],
    note: "Installed guidance is a terminology section, a pattern heading and CWE definitions; no key-lifecycle or implementation guidance.",
  },
  {
    area: "Transport and network security",
    probeTerms: ["tls", "transport", "network"],
    note: "Review the available TLS and network methods for transport and segmentation depth; heading matches do not establish coverage.",
  },
  {
    area: "Mobile application security",
    probeTerms: ["mobile", "android", "ios"],
    note: "Mobile artifact review can support supplied static evidence; platform runtime qualification and broader coverage remain separate.",
  },
  {
    area: "Cloud, container and infrastructure-as-code security",
    probeTerms: ["cloud", "container", "kubernetes", "terraform"],
    note: "Cloud identity review covers supplied policy evidence; container and infrastructure-as-code depth requires separate review.",
  },
  {
    area: "Authentication protocols and federated identity",
    probeTerms: ["oauth", "oidc", "saml", "federated", "single sign"],
    note: "Federated identity appears as terminology only; no protocol-level guidance.",
  },
  {
    area: "API security beyond gateway request validation",
    probeTerms: ["api", "rate limit", "rate limiting", "bola"],
    note: "Gateway validation and API review may cover different evidence; review schema and authorization methods for depth.",
  },
  {
    area: "Supply-chain and dependency security",
    probeTerms: ["supply", "sbom", "dependency", "dependencies"],
    note: "No installed reference addresses dependency or build supply chains.",
  },
  {
    area: "CI/CD and build pipeline security",
    probeTerms: ["pipeline", "build", "ci/cd"],
    note: "No installed reference addresses pipeline or build-system security.",
  },
  {
    area: "Privacy engineering",
    probeTerms: ["privacy"],
    note: "Covered by the SecPriv dual-surface review only.",
  },
  {
    area: "Threat modeling",
    probeTerms: ["threat model", "threat modeling"],
    note: "One triage brocard requires a threat model; no installed reference describes a threat-modeling process.",
  },
  {
    area: "Incident response and vulnerability disclosure",
    probeTerms: ["incident", "disclosure"],
    note: "Only the Red Hat vulnerability-management process is installed.",
  },
  {
    area: "Logging, monitoring and detection",
    probeTerms: ["logging", "monitoring", "detection"],
    note: "No dedicated guidance; headings mention monitoring and pattern detection only.",
  },
  {
    area: "Session management, file upload and deserialization",
    probeTerms: ["session", "upload", "deserialization", "deserialize"],
    note: "Pattern headings and CWE definitions only; no dedicated review guidance is installed.",
  },
  {
    area: "Hardware, embedded and side-channel security",
    probeTerms: ["hardware", "embedded", "side-channel"],
    note: "No installed reference addresses these areas.",
  },
  {
    area: "Machine learning security",
    probeTerms: ["machine learning", "llm"],
    note: "No installed reference addresses machine-learning systems.",
  },
];

/** Maintainer judgment recorded 2026-12-15 from the installed heading outline (15 built-in references). */
export const KNOWN_KNOWLEDGE_GAPS: readonly string[] = [
  "No installed reference declares a technology: every manifest ships `technologies: []`, so technology-specific guidance (languages, frameworks, platforms) is absent and technology scoring in retrieval is currently a no-op.",
  "Review methodology is covered by three overlapping sources (OWASP secure code review, Sentry security review, SecPriv detector/validator); they agree on discipline but differ in workflow and output format.",
  "False-positive filtering is covered by Trail of Bits false-positive check, SecPriv phase 4 and the native finding-support discipline: complementary, partly overlapping.",
  "CWE coverage is a bounded extract of 42 weaknesses (22 cited by the installed knowledge plus their direct parents) out of 956 in CWE List version 5.0; it gives definitions, consequences and mitigations, never review procedure.",
  "Vulnerability classes without dedicated guidance include cryptography, transport, mobile, cloud/container, supply chain, CI/CD, hardware and machine learning (see gapCandidates for computed mentions).",
  "OWASP cheat sheets mention dated frameworks and functions (for example Struts and register_globals); the review discipline still applies, but the examples are not current.",
  "No imported content covers offensive procedure, and none is intended: the inventory excludes exploitation playbooks, target interaction and autonomous workflows by design.",
];

export const KNOWLEDGE_COVERAGE_LIMITATIONS: readonly string[] = [
  "Topics are heading titles, not a reading of the text: a heading shows that a topic is addressed, not how well.",
  "Overlap detection compares normalized headings exactly and normalized section bodies exactly; it finds no paraphrased or semantic overlap.",
  "gapCandidates probe heading titles and declared categories for fixed terms; a zero count means the term is absent from headings and categories, not from the body text.",
  "Coverage is computed from the installed, enabled and compatible references at the moment of the call; it says nothing about sources that are not installed.",
];

export const KNOWLEDGE_COVERAGE_NOTE =
  "An inventory of installed reference headings, declared categories, exact overlaps and declared gaps. " +
  "It is not a quality assessment, not a measure of expertise and not evidence that any topic is covered adequately.";

function normalizeHeading(title: string): string {
  return title
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSectionBody(body: string): string {
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .toLowerCase();
}

/** Counts texts in which any probe term appears as a whole word or phrase (case-insensitive). */
function countMatches(texts: readonly string[], terms: readonly string[]): number {
  const patterns = terms.map((term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"));
  let count = 0;
  for (const text of texts) {
    if (patterns.some((pattern) => pattern.test(text))) count += 1;
  }
  return count;
}

export interface KnowledgeCoverageOptions {
  readonly installed: readonly ExtensionLockEntry[];
  /** Default true: only enabled and compatible entries, exactly the references retrieval can select. */
  readonly enabledOnly?: boolean;
}

/**
 * Builds the coverage inventory. Never throws for a missing or modified file: the reference
 * is reported as unverified and excluded from indexing.
 */
export function buildKnowledgeCoverage(options: KnowledgeCoverageOptions): KnowledgeCoverageReport {
  const enabledOnly = options.enabledOnly ?? true;
  const references: KnowledgeReferenceCoverage[] = [];
  const headingLocations = new Map<string, { referenceId: string; line: number }[]>();
  const bodyGroups = new Map<string, { referenceId: string; lineStart: number; lineEnd: number }[]>();
  let extensions = 0;
  let unverified = 0;

  const entries = [...options.installed].sort((left, right) => left.extensionId.localeCompare(right.extensionId));
  for (const entry of entries) {
    if (entry.type !== "skill" && entry.type !== "knowledge-pack") continue;
    if (enabledOnly && (entry.activation !== "enabled" || entry.compatibility.status !== "compatible")) continue;
    extensions += 1;
    for (const reference of entry.manifest.references) {
      const inventory = entry.manifest.files.find((file) => file.path === reference.path) ?? null;
      let content: string;
      try {
        content = readFileSync(join(entry.contentRoot, reference.path), "utf8");
      } catch {
        unverified += 1;
        references.push(emptyCoverage(entry, reference.path, reference.title, inventory, "unreadable"));
        continue;
      }
      const verified = inventory !== null && sha256Digest(content) === inventory.sha256;
      if (!verified) {
        unverified += 1;
        references.push(emptyCoverage(entry, reference.path, reference.title, inventory, "modified"));
        continue;
      }
      const index = indexMarkdownSections({ referenceId: reference.referenceId, content });
      const bytes = utf8Encoder.encode(content).byteLength;
      const headings = index.sections.filter((section) => section.level >= 1);
      const topics = headings.filter((section) => section.level <= TOPIC_MAX_LEVEL).map((section) => section.title);
      references.push({
        referenceId: reference.referenceId,
        extensionId: entry.extensionId,
        extensionType: entry.type,
        title: reference.title,
        path: reference.path,
        bytes,
        estimatedUnits: estimateTextUnits(content),
        lineCount: index.lineCount,
        sectionCount: headings.length,
        topics: topics.slice(0, MAX_TOPICS_PER_REFERENCE),
        topicsTruncated: topics.length > MAX_TOPICS_PER_REFERENCE,
        categories: [...reference.categories],
        technologies: [...reference.technologies],
        domains: [...(reference.domains ?? entry.manifest.applicability.domains)],
        licence: entry.manifest.source.licence.spdx,
        sourceId: entry.manifest.source.repository ?? entry.extensionId,
        sourceRevision: entry.manifest.source.revision,
        reviewStatus: entry.manifest.review.status,
        lifecycle: entry.activation,
        verified: true,
      });
      // Overlap detection uses the same heading levels as the topic list.
      for (const heading of headings) {
        if (heading.level > TOPIC_MAX_LEVEL) continue;
        const key = normalizeHeading(heading.title);
        if (key.length === 0) continue;
        const existing = headingLocations.get(key) ?? [];
        existing.push({ referenceId: reference.referenceId, line: heading.lineStart });
        headingLocations.set(key, existing);
      }
      for (const section of index.sections) {
        const normalized = normalizeSectionBody(section.ownContent);
        // Very short bodies ("Yes", a single list item) collide without meaning; require two lines.
        if (normalized.split("\n").length < 2) continue;
        const record = { referenceId: reference.referenceId, lineStart: section.lineStart, lineEnd: section.lineEnd };
        const hash = hashCanonicalValue({ body: normalized });
        const group = bodyGroups.get(hash) ?? [];
        group.push(record);
        bodyGroups.set(hash, group);
      }
    }
  }

  const allOverlaps: KnowledgeTopicOverlap[] = [];
  for (const [topic, locations] of headingLocations) {
    const distinct = new Set(locations.map((location) => location.referenceId));
    if (distinct.size < 2) continue;
    allOverlaps.push({ topic, references: [...locations].sort((left, right) => left.referenceId.localeCompare(right.referenceId) || left.line - right.line) });
  }
  allOverlaps.sort((left, right) => right.references.length - left.references.length || left.topic.localeCompare(right.topic));

  const allDuplicates: KnowledgeDuplicateSection[] = [];
  const hashes = [...bodyGroups.keys()].sort();
  for (const hash of hashes) {
    const group = bodyGroups.get(hash) ?? [];
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const left = group[i];
        const right = group[j];
        if (left === undefined || right === undefined) continue;
        allDuplicates.push({ left, right, normalizedHash: hash, lines: left.lineEnd - left.lineStart + 1 });
      }
    }
  }

  const categoryTotals = new Map<string, { references: number; topics: number }>();
  for (const reference of references) {
    for (const category of reference.categories) {
      const totals = categoryTotals.get(category) ?? { references: 0, topics: 0 };
      totals.references += 1;
      totals.topics += reference.topics.length;
      categoryTotals.set(category, totals);
    }
  }

  const allHeadings = references.flatMap((reference) => reference.topics.map((topic) => topic.toLowerCase()));
  const allCategories = references.flatMap((reference) => reference.categories.map((category) => category.toLowerCase()));
  const gapCandidates = GAP_CANDIDATES.map((candidate) => ({
    ...candidate,
    headingMatches: countMatches(allHeadings, candidate.probeTerms),
    categoryMatches: countMatches(allCategories, candidate.probeTerms),
  }));

  const limitations = [...KNOWLEDGE_COVERAGE_LIMITATIONS];
  if (unverified > 0) limitations.push(`${unverified} installed reference file(s) could not be verified against their manifest inventory and were not indexed.`);

  return {
    method: KNOWLEDGE_COVERAGE_METHOD,
    scope: {
      extensions,
      references: references.length,
      unverifiedReferences: unverified,
      totalBytes: references.reduce((total, reference) => total + reference.bytes, 0),
      enabledOnly,
    },
    references,
    categoryGroups: [...categoryTotals.entries()]
      .sort((left, right) => left[0].localeCompare(right[0]))
      .map(([category, totals]) => ({ category, references: totals.references, topics: totals.topics })),
    overlaps: allOverlaps.slice(0, MAX_TOPIC_OVERLAPS),
    overlapsTruncated: allOverlaps.length > MAX_TOPIC_OVERLAPS,
    duplicateSections: allDuplicates.slice(0, MAX_DUPLICATE_SECTIONS),
    duplicateSectionsTruncated: allDuplicates.length > MAX_DUPLICATE_SECTIONS,
    gapCandidates,
    knownGaps: KNOWN_KNOWLEDGE_GAPS,
    limitations,
    note: KNOWLEDGE_COVERAGE_NOTE,
  };
}

function emptyCoverage(
  entry: ExtensionLockEntry,
  path: string,
  title: string,
  inventory: { bytes: number } | null,
  reason: "unreadable" | "modified",
): KnowledgeReferenceCoverage {
  return {
    referenceId: `${entry.extensionId}#${path}`,
    extensionId: entry.extensionId,
    extensionType: entry.type,
    title,
    path,
    bytes: inventory?.bytes ?? 0,
    estimatedUnits: 0,
    lineCount: 0,
    sectionCount: 0,
    topics: [],
    topicsTruncated: false,
    categories: [],
    technologies: [],
    domains: [],
    licence: entry.manifest.source.licence.spdx,
    sourceId: entry.manifest.source.repository ?? entry.extensionId,
    sourceRevision: entry.manifest.source.revision,
    reviewStatus: entry.manifest.review.status,
    lifecycle: `${entry.activation} (${reason})`,
    verified: false,
  };
}
