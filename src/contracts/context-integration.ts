import type {
  EvidenceState,
  MathematicalResultDetail,
  MissionFamily,
  QuantitativeMeasurement,
} from "./reasoning.ts";
import type { MissionId, Sha256Digest } from "./types.ts";

// ---------------------------------------------------------------------------
// Knowledge and deterministic-result integration into compiled context (M3.2B-2)
//
// Shared by AE-35 (producer), HAL and SAL (consumers). Everything here is DATA
// placed inside a compiled context with an explicit trust label. Nothing in this
// file is an instruction, an authorization or a security conclusion.
// ---------------------------------------------------------------------------

/**
 * Where reference material came from. `mcp-server` marks an external informational
 * response read from an approved MCP resource; it is rendered and labelled differently
 * from curated reference files but is equally untrusted.
 */
export type KnowledgeReferenceOrigin = "skill" | "knowledge-pack" | "mcp-server";

/**
 * A knowledge reference handed to AE-35 for budgeted selection. Untrusted reference data.
 * The optional metadata fields (M3.2B-3) come from the reviewed manifest and feed
 * deterministic relevance ranking; they never change the reference's trust label.
 */
export interface KnowledgeReferenceSource {
  readonly referenceId: string;
  readonly extensionId: string;
  readonly extensionType: KnowledgeReferenceOrigin;
  readonly extensionVersion: string;
  readonly title: string;
  /** Stable source identity, e.g. `owner/repo:path` or `odyssey-native:<path>`. */
  readonly sourceId: string;
  /** Pinned upstream revision; null for native content. */
  readonly sourceRevision: string | null;
  /** SPDX identifier of the content licence. */
  readonly licence: string;
  /** SHA-256 of the whole document as verified against the manifest inventory. */
  readonly contentHash: Sha256Digest;
  readonly content: string;
  /** Manifest priority (lower = higher). */
  readonly priority?: number;
  /** Qualifications and limitations declared by the reviewed manifest; carried on every selected section. */
  readonly limitations?: readonly string[];
  readonly categories?: readonly string[];
  readonly technologies?: readonly string[];
  /** Effective manifest applicability (domains the reference is restricted to, if any). */
  readonly domains?: readonly string[];
  /** Effective manifest applicability (mission families the reference is restricted to, if any). */
  readonly missionFamilies?: readonly MissionFamily[];
}

/** Section provenance of a reference unit selected out of a larger Markdown document. */
export interface ContextKnowledgeSection {
  /** `${referenceId}#L<start>-L<end>` of the indexed section (1-based source lines). */
  readonly sectionId: string;
  /** Breadcrumb of ancestor headings plus the section's own heading. */
  readonly headingPath: readonly string[];
  readonly lineStart: number;
  readonly lineEnd: number;
  /** SHA-256 of the rendered unit content actually supplied to the model. */
  readonly contentHash: Sha256Digest;
  /** Present when an oversized section was subdivided at paragraph/line boundaries. */
  readonly part: { readonly index: number; readonly total: number } | null;
}

/** A knowledge reference selected into a compiled context. Untrusted reference data, never instructions. */
export interface ContextKnowledgeReference {
  readonly referenceId: string;
  readonly extensionId: string;
  readonly extensionType: KnowledgeReferenceOrigin;
  readonly extensionVersion: string;
  readonly title: string;
  readonly sourceId: string;
  readonly sourceRevision: string | null;
  readonly licence: string;
  /** Verified hash of the WHOLE source document, also when only a section is supplied. */
  readonly contentHash: Sha256Digest;
  /** Whole document, or the rendered section unit with its provenance header. */
  readonly content: string;
  /** Present when `content` is a section (or section part) rather than the whole document. */
  readonly section?: ContextKnowledgeSection;
  readonly limitations?: readonly string[];
}

export type ContextReasoningRecordKind = "reasoning-result" | "heuristic-evaluation";

/**
 * Deterministic result of the run summarized for context inclusion.
 * Carries algorithm identity, version, assumptions, applicability, units and
 * limitations. A result whose `status` is not "computed" carries no measurement.
 * It is never a security conclusion or a probability of vulnerability.
 */
export interface ContextReasoningResultItem {
  readonly resultId: string;
  readonly kind: ContextReasoningRecordKind;
  readonly algorithmId: string;
  readonly algorithmVersion: string;
  readonly algorithmCategory: string;
  readonly status: string;
  readonly evaluationMode: string;
  readonly evidenceState: EvidenceState | null;
  readonly measurement: QuantitativeMeasurement | null;
  readonly mathematical: MathematicalResultDetail | null;
  /** Evidence ids the result was computed from; the evidence itself is in the evidence section. */
  readonly evidenceIds: readonly string[];
  readonly inputDigest: Sha256Digest;
  readonly interpretation: string;
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly limitations: readonly string[];
}

/**
 * Legacy whole-file reasons (M3.2B-2) and section-aware reasons (M3.2B-3). A
 * section-level reason always names the granularity it applies to so that
 * whole-document and section omissions stay distinguishable.
 */
export type ContextKnowledgeOmissionReason =
  | "omitted-knowledge-reference-topic-not-relevant"
  | "omitted-knowledge-reference-above-soft-budget"
  | "omitted-knowledge-reference-exceeds-effective-limit"
  | "omitted-knowledge-reference-duplicate-id"
  | "omitted-knowledge-reference-duplicate-content"
  | "omitted-knowledge-section-above-knowledge-allocation"
  | "omitted-knowledge-document-above-allocation"
  | "omitted-knowledge-section-exceeds-effective-limit"
  | "omitted-knowledge-section-duplicate-content"
  | "omitted-knowledge-section-line-exceeds-allocation"
  | "omitted-knowledge-document-not-subdividable";

export type ContextKnowledgeUnitKind = "whole-document" | "section" | "section-part";

export interface ContextKnowledgeSelectionEntry {
  readonly referenceId: string;
  readonly extensionId: string;
  readonly extensionVersion: string;
  readonly sourceId: string;
  readonly sourceRevision: string | null;
  readonly licence: string;
  /** Verified hash of the whole source document. */
  readonly contentHash: Sha256Digest;
  readonly estimatedUnits: number;
  /** M3.2B-3 section provenance; absent for legacy whole-file inclusion. */
  readonly unit?: ContextKnowledgeUnitKind;
  readonly sectionId?: string;
  readonly headingPath?: readonly string[];
  readonly lineStart?: number;
  readonly lineEnd?: number;
  readonly part?: { readonly index: number; readonly total: number } | null;
  /** Unit content hash of a section unit (the whole-document hash for `whole-document`). */
  readonly unitContentHash?: Sha256Digest;
  /** Deterministic ranking points (NOT a probability) and the reasons that produced them. */
  readonly points?: number;
  readonly scoreReasons?: readonly string[];
}

export interface ContextKnowledgeOmission {
  readonly referenceId: string;
  readonly extensionId: string;
  readonly estimatedUnits: number;
  readonly reason: ContextKnowledgeOmissionReason;
  readonly affectedQuestionId: string;
  /** M3.2B-3: the section (not the whole document) that was omitted. */
  readonly sectionId?: string;
  readonly headingPath?: readonly string[];
  readonly lineStart?: number;
  readonly lineEnd?: number;
  readonly points?: number;
}

/** Per-document decision record (M3.2B-3): how a reviewed document was used. */
export interface ContextKnowledgeDocumentDecision {
  readonly referenceId: string;
  readonly extensionId: string;
  readonly title: string;
  readonly estimatedUnits: number;
  readonly sectionsAvailable: number;
  readonly mode: "whole-document" | "sections" | "omitted";
  readonly sectionsIncluded: number;
  readonly sectionsOmitted: number;
  /** Best ranking points among the document's sections (not a probability). */
  readonly bestPoints: number;
}

/** Inspectable record of what AE-35 selected and why (persisted on the context snapshot). */
export interface ContextKnowledgeSelection {
  readonly method: string;
  readonly included: readonly ContextKnowledgeSelectionEntry[];
  readonly omitted: readonly ContextKnowledgeOmission[];
  readonly estimatedUnits: number;
  readonly limitations: readonly string[];
  readonly explicitOmissions?: readonly string[];
  /** M3.2B-3: per-document decisions; absent on legacy whole-file selections. */
  readonly documents?: readonly ContextKnowledgeDocumentDecision[];
  /** Ranking semantics (M3.2B-3): integer points with stated reasons, never probabilities. */
  readonly scoring?: string;
}

export type ContextReasoningOmissionReason =
  | "omitted-reasoning-result-exceeds-effective-limit"
  | "omitted-reasoning-result-above-mathematical-allocation";

export interface ContextReasoningInclusion {
  readonly resultId: string;
  readonly kind: ContextReasoningRecordKind;
  readonly algorithmId: string;
  readonly algorithmVersion: string;
  readonly status: string;
  readonly estimatedUnits: number;
}

export interface ContextReasoningOmission {
  readonly resultId: string;
  readonly kind: ContextReasoningRecordKind;
  readonly algorithmId: string;
  readonly algorithmVersion: string;
  readonly estimatedUnits: number;
  readonly reason: ContextReasoningOmissionReason;
  readonly affectedQuestionId: string;
}

/** Inspectable record of which deterministic results of the run entered the context. */
export interface ContextReasoningSelection {
  readonly included: readonly ContextReasoningInclusion[];
  readonly omitted: readonly ContextReasoningOmission[];
  readonly availableCount: number;
  readonly estimatedUnits: number;
}

/** What the knowledge source is asked to resolve for one context compilation. */
export interface KnowledgeSelectionRequest {
  readonly missionId: MissionId;
  readonly missionFamily: MissionFamily | null;
  readonly domainId: string;
  readonly questionId: string;
  /** M3.2B-3: consumer-specific selection (HAL and SAL select independently). */
  readonly consumer?: "hal" | "sal";
  readonly objective?: string | null;
  readonly questionDescription?: string | null;
}

/**
 * M3.2B-3: a historical record of the same mission rendered inside a model
 * request. Always labelled as historical interpretation: never current
 * evidence, never ground truth, never an instruction.
 */
export interface ContextHistoricalContextItem {
  readonly recordId: string;
  readonly recordKind: string;
  readonly runId: string | null;
  readonly domainId: string | null;
  readonly questionId: string | null;
  readonly recordedAt: string;
  readonly attribution: string;
  readonly authority: "historical-interpretation-not-evidence";
  readonly summary: unknown;
}

/**
 * M3.2B-3: concise evidence dependency summary rendered inside a model
 * request. Records provenance overlap between evidence records; it never
 * establishes statistical dependence and never yields a probability.
 */
export interface ContextDependencySummaryItem {
  readonly semantics: string;
  readonly [key: string]: unknown;
}

/**
 * M3.2B-3: bounded historical context supplied to AE-35 by the caller.
 * Interpretation of earlier runs of the same mission, never current evidence.
 */
export interface HistoricalContextUnit {
  readonly recordId: string;
  readonly recordKind: string;
  readonly runId: string | null;
  readonly domainId: string | null;
  readonly questionId: string | null;
  readonly recordedAt: string;
  /** Original attribution of the record, preserved as a short label. */
  readonly attribution: string;
  /** Untrusted historical interpretation, labelled as such inside the serialized block. */
  readonly summary: unknown;
}

export interface HistoricalContextExcludedRecord {
  readonly recordId: string;
  readonly recordKind: string;
  readonly reason: string;
}

export interface HistoricalContextInput {
  readonly entries: readonly HistoricalContextUnit[];
  /** Records withheld by the caller (for example outcomes of the assessed question); recorded, not rendered. */
  readonly excluded: readonly HistoricalContextExcludedRecord[];
  readonly method: string;
  readonly limitations: readonly string[];
}

/** M3.2B-3: concise evidence dependency summary supplied to AE-35 by the caller. */
export interface DependencySummaryInput {
  readonly summary: unknown;
  readonly truncated: boolean;
  readonly matchedPairs: number;
  readonly recordsConsidered: number;
  readonly dependencyKinds: Readonly<Record<string, number>>;
}

/**
 * Provider of applicable knowledge references. Implementations return only
 * active, integrity-verified, reviewed references in deterministic priority
 * order; budgeting belongs to AE-35. An implementation must never throw: an
 * unavailable knowledge source degrades to no references.
 */
export interface KnowledgeReferenceSourceProvider {
  selectReferences(request: KnowledgeSelectionRequest): readonly KnowledgeReferenceSource[];
}
