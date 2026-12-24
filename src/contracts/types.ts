/**
 * Shared typed values below all ODYSSEY components (OWNERSHIP.md, EVIDENCE.md,
 * RUN-LIFECYCLE.md). Contains only M0-needed records consumed by implemented
 * code; no imports from component modules.
 */

// ---------------------------------------------------------------------------
// Primitive identifiers, hashes, timestamps and locators
// ---------------------------------------------------------------------------

import type { MissionFamily } from "./reasoning.ts";
import type { ContextKnowledgeSelection, ContextReasoningSelection } from "./context-integration.ts";
import type { ContextBudgetRequested, ContextConsumer, ContextProfileId } from "./context-budget.ts";

export type MissionId = string;
export type RunId = string;
export type ConversationId = string;
export type EvidenceId = string;
export type ClaimId = string;

export type HalProtocol = "openai-compatible" | "anthropic";

export type ProviderEgressDataClass =
  | "synthetic-evidence"
  | "operator-conversation"
  /** Bounded public or standalone operator-data tool output, via approved provider route. */
  | "operator-tool-result"
  | "public-benchmark-local"
  | "non-synthetic-evidence"
  /** Closed numeric control projection; authorized exclusively by the reviewed offline route. */
  | "minimized-control-aggregate"
  /**
   * M3.2B-2: a resources-only MCP request. Carries a JSON-RPC envelope with a
   * resource URI; never mission evidence.
   */
  | "informational-resource-request"
  /**
   * M3.2B-3: a version-pinned informational package file download. Carries only a
   * URL derived from the operator's pin; never mission evidence.
   */
  | "knowledge-package-request"
  /** Public advisory identifier only, isolated from target and provider egress. */
  | "public-advisory-id"
  | "public-advisory-keyword"
  /** ENG-15: redacted, bounded text derived from live-target responses. Never leaves the machine. */
  | "derived-target-evidence";

/** Prefixed lowercase hex SHA-256 digest: `sha256:<64 hex chars>`. */
export type Sha256Digest = `sha256:${string}`;

/** ISO-8601 UTC timestamp string. */
export type IsoTimestamp = string;

/**
 * RFC 6901 JSON Pointer locator (e.g. `/component/version`, `/affected/0/ranges/0`)
 * or root `""` for whole-artifact reference.
 */
export type JsonPointerLocator = "" | `/${string}`;

/**
 * 1-based inclusive line range inside a text artifact, e.g. `L12` or `L12-L18`.
 * Used by domains whose evidence is source code or other plain text.
 */
export type LineRangeLocator = `L${number}` | `L${number}-L${number}`;

/** Exact place inside an artifact that a citation points at. Meaningful only under the declaring domain's `locatorSyntax`. */
export type EvidenceLocator = JsonPointerLocator | LineRangeLocator;

/** Locator grammar declared by a domain; shared infrastructure validates against it without domain knowledge. */
export type LocatorSyntax = "json-pointer" | "line-range";

// ---------------------------------------------------------------------------
// Evidence basis, provenance and independent dimensions (EVIDENCE.md)
// ---------------------------------------------------------------------------

export type EvidenceBasis = "observed" | "inferred" | "unknown";

/** Evidence assessments, separate from run states and domain labels. */
export type CertaintyClassification =
  | "confirmed"
  | "evidence-backed"
  | "heuristic"
  | "hypothesis"
  | "unknown"
  | "refuted";

export const CERTAINTY_CLASSIFICATIONS: readonly CertaintyClassification[] = [
  "confirmed",
  "evidence-backed",
  "heuristic",
  "hypothesis",
  "unknown",
  "refuted",
];

/** M0 applicability drafts do not assess security impact. */
export type SeverityAssessment = "unknown";

/** "Demonstrated property violation under recorded conditions, theoretically plausible, or unknown". */
export type ExploitabilityAssessment = "demonstrated" | "theoretically-plausible" | "unknown";

/** Every M0 artifact is untrusted data, whatever it contains. */
export type ArtifactTrustClass = "untrusted-artifact";

export type AcquisitionMethod = "local-fixture-read" | "isolated-python-execution" | "owned-web-fixture-http" | "isolated-command-execution" | "isolated-mcp-execution" | "owned-account-fixture-http" | "local-control-evidence-read" | "operator-pinned-minimized-projection"
  | "field-web-fetch" | "field-web-inspect" | "model-authored-mission-report" | "field-command-execution";

export type ArtifactRelationshipKind =
  | "applies-to"
  | "configures"
  | "supersedes"
  | "conflicts-with"
  | "related-to";

export interface ArtifactRelationship {
  readonly kind: ArtifactRelationshipKind;
  readonly targetSourceId: string;
  readonly order: number;
  readonly note?: string;
}

export interface EvidenceProvenance {
  readonly sourceId: string;
  readonly sourcePath: string | null;
  readonly sourceRevision: string | null;
  readonly acquisitionMethod: AcquisitionMethod;
  /** Capture time from source metadata when available; null preserves unknown provenance. */
  readonly capturedAt: IsoTimestamp | null;
  /** Distinct ingestion timestamp recorded by MONOLITH. */
  readonly ingestedAt: IsoTimestamp;
  readonly derivationLinks: readonly EvidenceId[];
  readonly relationships: readonly ArtifactRelationship[];
}

export interface EvidenceRecord {
  readonly evidenceId: EvidenceId;
  readonly missionId: MissionId;
  /** Run identifier that first ingested this evidence record into the mission. */
  readonly runId: RunId;
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly basis: EvidenceBasis;
  readonly synthetic: boolean;
  readonly trustClass: ArtifactTrustClass;
  readonly contentHash: Sha256Digest;
  readonly byteLength: number;
  readonly rawContent: string;
  readonly provenance: EvidenceProvenance;
}

/** An unavailable representation: recorded, never silently summarized or cited. */
export interface UnsupportedRepresentationRecord {
  readonly sourceId: string;
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly reason: string;
  readonly requiredByQuestion: boolean;
}

// ---------------------------------------------------------------------------
// Evidence citations and shared draft claim envelope (EVIDENCE.md, OWNERSHIP.md)
// ---------------------------------------------------------------------------

export interface EvidenceCitation {
  readonly evidenceId: EvidenceId;
  readonly contentHash: Sha256Digest;
  readonly locator: EvidenceLocator;
  readonly role: string;
}

export interface MissingPrerequisite {
  readonly code: string;
  readonly description: string;
  readonly affectedQuestionId: string;
}

export interface ClaimAttribution {
  readonly actorKind: "mock-model" | "model" | "operator";
  readonly actorId: string;
  readonly modelIdentity: string | null;
  readonly syntheticMock: boolean;
}

export interface DraftClaim<TLabel extends string = string> {
  readonly claimId: ClaimId;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly questionId: string;
  readonly statement: string;
  readonly domainLabel: TLabel;
  readonly basis: EvidenceBasis;
  readonly certainty: CertaintyClassification;
  readonly severity: SeverityAssessment;
  readonly exploitability: ExploitabilityAssessment;
  readonly synthetic: boolean;
  readonly supportingCitations: readonly EvidenceCitation[];
  readonly contradictoryCitations: readonly EvidenceCitation[];
  readonly missingPrerequisites: readonly MissingPrerequisite[];
  readonly environmentalConditions: readonly string[];
  readonly limitations: readonly string[];
  readonly attribution: ClaimAttribution;
}

// ---------------------------------------------------------------------------
// Domain support validation outcome (OWNERSHIP.md claim pipeline, DISCOVERY)
// ---------------------------------------------------------------------------

export interface ValidationIssue {
  readonly code: string;
  readonly message: string;
  readonly locator?: EvidenceLocator;
  readonly evidenceId?: EvidenceId;
}

export interface DomainSupportValidationResult<TLabel extends string = string> {
  readonly supported: boolean;
  readonly expectedLabel: TLabel | null;
  readonly issues: readonly ValidationIssue[];
  readonly requiredSupportingCitations: readonly EvidenceCitation[];
  readonly requiredContradictoryCitations: readonly EvidenceCitation[];
  readonly missingPrerequisites: readonly MissingPrerequisite[];
  readonly requiredLimitations: readonly string[];
  readonly rationale: string;
}

// ---------------------------------------------------------------------------
// Run lifecycle (RUN-LIFECYCLE.md — strict M0 subset only)
// ---------------------------------------------------------------------------

export type RunState =
  | "pending"
  | "running"
  | "suspended"
  | "completed"
  | "partial"
  | "failed"
  | "cancelled";

/**
 * Authoritative M0 transition table (RUN-LIFECYCLE.md).
 * Deferred states (`recovering`, `awaiting-input`) are intentionally omitted in M0.
 */
export const M0_PERMITTED_RUN_TRANSITIONS: Readonly<Record<RunState, readonly RunState[]>> = {
  pending: ["running", "cancelled", "failed"],
  running: ["completed", "partial", "suspended", "failed", "cancelled"],
  suspended: ["running", "cancelled", "failed"],
  completed: [],
  partial: [],
  failed: [],
  cancelled: [],
};

export type TerminalRunState = "completed" | "partial" | "failed" | "cancelled";

export function isTerminalRunState(state: RunState): state is TerminalRunState {
  return M0_PERMITTED_RUN_TRANSITIONS[state].length === 0;
}

export function isPermittedRunTransition(from: RunState, to: RunState): boolean {
  return M0_PERMITTED_RUN_TRANSITIONS[from].includes(to);
}

// ---------------------------------------------------------------------------
// Domain Capability Specification (DCS.md, DISCOVERY.md)
// ---------------------------------------------------------------------------

export interface DcsQuestionSpec {
  readonly questionId: string;
  readonly description: string;
  readonly nonGoals: readonly string[];
  /** Domain-owned labels for label questions; null for non-label observations. */
  readonly outputLabels: readonly string[] | null;
  /**
   * Question-level evidence prerequisites. When absent, the declaration-level
   * `requiredEvidenceRoles` apply to this question.
   */
  readonly requiredEvidenceRoles?: readonly string[];
}

export interface DcsDeclaration {
  // Identity
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly status: "m0-synthetic" | "m2-synthetic" | "public-benchmark" | "offline-authorized" | "field-authorized";
  /** Questions this milestone actually implements; declared-but-unimplemented questions are explicit errors. */
  readonly implementedQuestionIds: readonly string[];
  // Artifacts
  readonly supportedArtifactKinds: readonly string[];
  readonly supportedMediaTypes: readonly string[];
  // Questions
  readonly questions: readonly DcsQuestionSpec[];
  // Evidence
  readonly requiredEvidenceRoles: readonly string[];
  readonly optionalEvidenceRoles: readonly string[];
  // Operations
  readonly allowedOperations: readonly string[];
  readonly forbiddenOperations: readonly string[];
  // Context
  readonly contextPriorityOrder: readonly string[];
  /** Locator grammar every citation into this domain's artifacts must use. */
  readonly locatorSyntax: LocatorSyntax;
  // Interpretation
  /** Version comparison semantics, or `not-applicable` for domains without versioned components. */
  readonly versionSemanticsId: string;
}

/**
 * Resolve the evidence roles a pinned question cannot be answered without
 * (DCS.md). A question may declare its own prerequisites; otherwise the
 * domain-level required roles apply.
 */
export function resolveQuestionRequiredRoles(
  declaration: DcsDeclaration,
  questionId: string,
): readonly string[] {
  const question = declaration.questions.find((spec) => spec.questionId === questionId);
  return question?.requiredEvidenceRoles ?? declaration.requiredEvidenceRoles;
}

// ---------------------------------------------------------------------------
// Shared mission, run, checkpoint, audit, context and result records
// (domain-independent across MONOLITH, CHANDRA, AE-35, HAL and CLI)
// ---------------------------------------------------------------------------

export interface MissionRecord {
  readonly missionId: MissionId;
  readonly title: string;
  readonly objective: string;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  /**
   * Mission family (red-teaming, penetration-testing, blue-teaming, purple-teaming).
   * Absent or null means unspecified; the research domain is a separate concept and
   * existing missions are never reclassified.
   */
  readonly missionFamily?: MissionFamily | null;
}

export interface ContextLimits {
  /** Recommended target; may be exceeded for relevant work within hardLimit/capacity. */
  readonly softBudget: number;
  /** Explicit ceiling enforced by CHANDRA. */
  readonly hardLimit: number;
  /** Technical context capacity constraint, distinct from economy targets. */
  readonly modelContextCapacity: number;
}

export interface PinnedRunSettings {
  /** Absent on legacy runs, which inherit the mission objective. */
  readonly objective?: string;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly questionId: string;
  readonly limits: ContextLimits;
  readonly allowedCapabilities: readonly string[];
  readonly effectiveSettingsHash: Sha256Digest;
}

export interface FailureDetail {
  readonly code: string;
  readonly message: string;
  readonly stage: string;
  readonly retryable: boolean;
  readonly resumable: boolean;
  readonly occurredAt: IsoTimestamp;
  readonly details?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface RunRecord {
  readonly runId: RunId;
  readonly missionId: MissionId;
  /** Non-null when this run is a linked reassessment of a prior terminal run. */
  readonly parentRunId: RunId | null;
  readonly state: RunState;
  readonly pinned: PinnedRunSettings;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly completedAt: IsoTimestamp | null;
  readonly failure: FailureDetail | null;
  readonly cancellationRequestedAt: IsoTimestamp | null;
  readonly cancellationReason: string | null;
}

export type AuditCategory =
  | "access"
  | "capability"
  | "egress"
  | "transition"
  | "budget"
  | "validation"
  | "resume"
  | "cancellation";

export interface AuditRecord {
  readonly auditId: string;
  readonly missionId: MissionId;
  readonly runId: RunId | null;
  readonly category: AuditCategory;
  readonly action: string;
  readonly decision: "allow" | "deny";
  readonly reasonCode: string;
  readonly reason: string;
  readonly decidedAt: IsoTimestamp;
  /** Non-sensitive structured metadata only; never leaked file content or foreign data. */
  readonly metadata: Readonly<Record<string, string | number | boolean | null>>;
}

/**
 * Authorization token produced by CHANDRA for a run lifecycle transition.
 * MONOLITH verifies and persists the transition + audit atomically.
 */
export interface AuthorizedTransition {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly fromState: RunState;
  readonly toState: RunState;
  readonly authorized: true;
  readonly reasonCode: string;
  readonly reason: string;
  readonly decidedAt: IsoTimestamp;
  readonly audit: AuditRecord;
}

export type SourceComparison = Pick<ArtifactRelationship, "targetSourceId" | "order"> & {
  readonly kind: "supersedes" | "conflicts-with";
};

export interface PlannedArtifactRef {
  /** Declared by the calling application, never extracted from untrusted text. */
  readonly relationships?: readonly SourceComparison[];
  readonly sourceId: string;
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly sourcePath: string;
}

export type CheckpointStage =
  | "ingested"
  | "context-blocked"
  | "context-compiled"
  | "completed"
  | "partial"
  | "failed"
  | "cancelled";

export interface RunCheckpoint {
  readonly checkpointId: string;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly sequence: number;
  readonly stage: CheckpointStage;
  readonly stateAtCheckpoint: RunState;
  readonly committedEvidenceIds: readonly EvidenceId[];
  readonly plannedArtifacts: readonly PlannedArtifactRef[];
  readonly resumable: boolean;
  readonly createdAt: IsoTimestamp;
  readonly note: string | null;
}

export interface ContextManifestEntry {
  readonly evidenceId: EvidenceId;
  readonly sourceId: string;
  readonly sourceRevision: string | null;
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly contentHash: Sha256Digest;
  readonly estimatedUnits: number;
}

export interface ContextOmission {
  readonly evidenceId: EvidenceId | null;
  readonly sourceId: string;
  readonly artifactKind: string;
  readonly reason: string;
  readonly affectedQuestionId: string;
}

export interface ContextProvenanceRecord {
  readonly utility?: import("./review.ts").ContextUtility;
  readonly snapshotId: string;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly questionId: string;
  readonly estimatorId: string;
  readonly estimatedTotalUnits: number;
  readonly instructionUnits: number;
  readonly selectedEvidenceUnits: number;
  readonly requiredEvidenceUnits: number;
  readonly softBudget: number;
  readonly hardLimit: number;
  readonly modelContextCapacity: number;
  readonly softBudgetExceeded: boolean;
  readonly requiredContextBlocked: boolean;
  readonly blockedReason: string | null;
  readonly selectionHash: Sha256Digest;
  readonly manifest: readonly ContextManifestEntry[];
  readonly omissions: readonly ContextOmission[];
  readonly createdAt: IsoTimestamp;
  /**
   * M3.2B-2 (additive, optional): deterministic results of the run that were
   * available to the compiler. Absent when no record was available or the
   * snapshot predates context integration.
   */
  readonly reasoningSelection?: ContextReasoningSelection;
  /** M3.2B-2 (additive, optional): approved knowledge references offered to the compiler. */
  readonly knowledgeSelection?: ContextKnowledgeSelection;
  /** M3.2B-3 (additive, optional): which model consumer this context was compiled for. */
  readonly consumer?: ContextConsumer;
  /** M3.2B-3 (additive, optional): requested versus effective context budget and its clamping notes. */
  readonly budget?: ContextBudgetRecord;
  /** M3.2B-3 (additive, optional): bounded historical assessment context of the same mission. */
  readonly historicalSelection?: ContextHistoricalSelection;
  /** M3.2B-3 (additive, optional): evidence dependency summary included in the context. */
  readonly dependencySummary?: ContextDependencySummarySelection;
}

/** Requested versus effective context budget (estimated tokens), persisted with the snapshot. */
export interface ContextBudgetRecord {
  readonly method: string;
  readonly profile: ContextProfileId | "custom";
  readonly requested: ContextBudgetRequested;
  readonly effective: ContextBudgetRequested;
  /** Verified provider context window in tokens when configured; null = unknown (fallback applied). */
  readonly providerContextWindowTokens: number | null;
  readonly outputReservation: number;
  readonly fallbackApplied: boolean;
  readonly notes: readonly string[];
}

/** One historical record summarized for context inclusion. Interpretation, never current evidence. */
export interface ContextHistoricalEntry {
  readonly recordId: string;
  readonly recordKind: string;
  readonly runId: string | null;
  readonly domainId: string | null;
  readonly questionId: string | null;
  readonly recordedAt: string;
  readonly attribution: string;
  readonly estimatedUnits: number;
}

export interface ContextHistoricalOmission {
  readonly recordId: string;
  readonly recordKind: string;
  readonly estimatedUnits: number;
  readonly reason: string;
}

/** Inspectable record of the bounded historical context (same mission only) included in a context. */
export interface ContextHistoricalSelection {
  readonly method: string;
  readonly included: readonly ContextHistoricalEntry[];
  readonly omitted: readonly ContextHistoricalOmission[];
  readonly excludedOutcomeCount: number;
  readonly estimatedUnits: number;
  readonly limitations: readonly string[];
}

export interface ContextDependencySummarySelection {
  readonly method: string;
  readonly estimatedUnits: number;
  readonly included: boolean;
  readonly dependencyKinds: Readonly<Record<string, number>>;
  readonly truncated: boolean;
  readonly matchedPairs: number;
  readonly recordsConsidered: number;
}

export interface ProviderTokenUsage {
  readonly input: number | null;
  readonly uncachedInput: number | null;
  readonly cacheRead: number | null;
  readonly cacheWrite: number | null;
  readonly output: number | null;
  readonly reasoning: number | null;
  /** Documents overlap semantics (e.g. "unknown-mock-no-provider-tokens"). */
  readonly overlapSemantics: string;
}

export interface ProviderCallTelemetry {
  readonly prefixHint?:"loopback"|"openai"|"anthropic";
  /** Interrupted streams can report usage before the final accounting event. */
  readonly usagePartial?: boolean;
  readonly requestCount: number;
  readonly latencyMs: number | null;
  readonly httpStatus: number | null;
  readonly providerRequestId: string | null;
  readonly streamed: boolean;
  readonly rawUsage: unknown | null;
}

export interface UsageRecord {
  readonly checkpointDigest?:string;
  /** Decision provenance. No raw observation bodies. Forecasts are estimates only. */
  readonly inlineDecision?: {
    readonly selection?:import("../ae35/evidence-selection.ts").Need;
    readonly status:"read-requested" | "unverified" | "supported";
    readonly objective:string;
    readonly choice?:string;
    readonly requested?:string;
    readonly forecast?:import("../knowledge/forecast.ts").ForecastReceipt;
    readonly requiredIds?:readonly string[];
    readonly requiredFacts?:readonly {readonly key:string;readonly digest:string|null}[];
    readonly checksDigest?:string;
    readonly priorChoice?:{readonly value:string;readonly hashes:readonly string[]};
    readonly observations:readonly {readonly id:string; readonly hash:string}[];
    readonly retained:boolean;
  };
  readonly conversationLayers?: {
    readonly items?:readonly import("./working-context.ts").ContextItem[];
    readonly status?:"committed"|"cancelled"|"failed"|"blocked"|"stale";
    readonly resultUsageId?:string;
    readonly through?:number;
    readonly profile?:import("./working-context.ts").ContextProfile;
    readonly sources?: import("./source-turn.ts").SourceTrace;
    readonly system: number;
    readonly current: number;
    readonly history: number;
    readonly mission: number;
    readonly missionSnapshot: string | null;
    readonly links: import("./review.ts").MissionLinks | null;
    readonly includedIds: readonly string[];
    readonly excludedIds: readonly string[];
  };
  readonly usageId: string;
  readonly missionId: MissionId;
  /** Non-null when attributed to an assessment run; null for standalone conversation turns. */
  readonly runId: RunId | null;
  /** Non-null when attributed to a persistent conversation turn. */
  readonly conversationId: ConversationId | null;
  readonly operation: string;
  readonly rawSource: string;
  readonly adapterId: string;
  readonly modelIdentity: string | null;
  readonly syntheticMock: boolean;
  readonly estimatorId: string | null;
  readonly estimatedInputUnits: number | null;
  readonly estimatedOutputUnits: number | null;
  readonly providerTokens: ProviderTokenUsage;
  /** Provider call latency, retry count, HTTP status and raw usage payload when available. */
  readonly telemetry: ProviderCallTelemetry | null;
  readonly recordedAt: IsoTimestamp;
}

export type ConversationMessageRole = "system" | "operator" | "assistant";

/** Read-only view of a range of the committed reply. Never an evidence or approval record. */
export interface ChatArtifact {
  readonly kind: "document"|"code"|"html"|"chart"|"timeline"|"graph"|"diagram";
  readonly language: string;
  readonly start: number;
  readonly end: number;
  readonly rootId: string;
  readonly revision: number;
  readonly previousId?: string;
}

/** A local mission-identity answer that must be projected before model replay. */
export const LOCAL_MISSION_STATUS_ADAPTER = "odyssey:mission-status" as const;

export interface ConversationAttribution {
  readonly artifact?: ChatArtifact;
  readonly finding?: import("./work-products.ts").FindingPin;
  readonly adapterId: string;
  readonly modelIdentity: string | null;
  readonly syntheticMock: boolean;
}

export interface ConversationRecord {
  readonly conversationId: ConversationId;
  readonly missionId: MissionId;
  readonly title: string;
  readonly linkedRunId: RunId | null;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

export interface ConversationMessage {
  readonly messageId: string;
  readonly conversationId: ConversationId;
  readonly missionId: MissionId;
  readonly sequence: number;
  readonly role: ConversationMessageRole;
  readonly content: string;
  readonly attribution: ConversationAttribution | null;
  readonly usageId: string | null;
  readonly createdAt: IsoTimestamp;
}

export type AssessmentResultStatus = "accepted" | "rejected";

/**
 * SAL — independent critical review (M3).
 *
 * A review is attributable criticism only. It never grants permission, never
 * confirms a claim by agreement and never changes a run transition.
 */
export type SalReviewStatus = "reviewed" | "skipped" | "unavailable" | "denied" | "failed";

/** How SAL's own assessment held up under the same deterministic validation HAL's drafts get. */
export type SalAssessmentStatus = "supported" | "unsupported" | "malformed";

/**
 * How SAL's own preliminary view compares with the accepted answer. `agrees`: SAL's draft
 * passed support validation with the same label. `differs`: SAL's structurally valid draft
 * stated a different label (whether SAL could support it is recorded separately). `undetermined`:
 * no comparable view (malformed draft, or an unsupported draft with the same label).
 * Never a basis for acceptance: informational for the operator only.
 */
export type SalAgreement = "agrees" | "differs" | "undetermined";

export interface SalPreliminaryAssessment {
  readonly label: string;
  readonly statement: string;
  readonly certainty: CertaintyClassification;
  readonly supportingCitations: readonly EvidenceCitation[];
  readonly contradictoryCitations: readonly EvidenceCitation[];
  /** Missing-prerequisite codes SAL reported. */
  readonly missingRequirements: readonly string[];
  readonly limitations: readonly string[];
}

export interface SalReviewRecord {
  readonly reviewId: string;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly status: SalReviewStatus;
  /** Why the review was skipped, unavailable, denied or failed; null when reviewed. */
  readonly reason: string | null;
  readonly adapterId: string | null;
  readonly modelIdentity: string | null;
  readonly syntheticMock: boolean | null;
  /** The evidence set SAL actually saw. Kept separate from HAL's context. */
  readonly evidenceReviewedIds: readonly EvidenceId[];
  readonly contextOmissions: readonly ContextOmission[];
  readonly assessmentStatus: SalAssessmentStatus | null;
  readonly assessment: SalPreliminaryAssessment | null;
  readonly validationIssues: readonly ValidationIssue[];
  /** Questions and concerns raised for HAL or the operator. */
  readonly notes: readonly string[];
  /** Expansion requests are recorded, never executed automatically. */
  readonly expansionRequestCount: number;
  readonly agreement: SalAgreement | null;
  /** The accepted HAL label the assessment was compared with; null when none was accepted. */
  readonly comparedLabel: string | null;
  readonly contextUsageId: string | null;
  readonly reviewUsageId: string | null;
  readonly recordedAt: IsoTimestamp;
}

export interface AssessmentResultRecord {
  readonly postReview?: import("./review.ts").PostReview;
  readonly resultId: string;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly claimId: ClaimId | null;
  readonly status: AssessmentResultStatus;
  readonly adapterId: string;
  readonly modelIdentity: string | null;
  readonly syntheticMock: boolean;
  readonly draft: DraftClaim | null;
  readonly rawOutput: unknown;
  readonly structuralIssues: readonly ValidationIssue[];
  readonly domainSupport: DomainSupportValidationResult | null;
  readonly recordedAt: IsoTimestamp;
}
