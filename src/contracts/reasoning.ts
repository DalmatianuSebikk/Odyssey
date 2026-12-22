/**
 * Shared, domain-independent foundational reasoning contracts (M3.1A).
 *
 * Sits below all six ODYSSEY components (DISCOVERY, MONOLITH, CHANDRA, AE-35,
 * HAL, SAL). Imports only from sibling contract modules; zero component,
 * filesystem, database, provider or network dependencies.
 *
 * Scope boundary: value types, deterministic ID/state constructors and
 * compatibility contracts for future mathematical, symbolic, statistical and
 * learning engines. Contains NO heuristic runtime, Bayesian calculation,
 * graph engine, automata engine, learning worker or UI logic.
 */

import { canonicalJson, deriveStableId, hashCanonicalValue } from "./canonical.ts";
import type {
  CertaintyClassification,
  ClaimId,
  EvidenceBasis,
  EvidenceCitation,
  EvidenceId,
  EvidenceLocator,
  EvidenceRecord,
  IsoTimestamp,
  MissionId,
  MissingPrerequisite,
  RunId,
  Sha256Digest,
} from "./types.ts";

// ---------------------------------------------------------------------------
// Primitive reasoning identifiers
// ---------------------------------------------------------------------------

export type ObservationId = string;
export type FeatureId = string;
export type HeuristicId = string;
export type HeuristicEvaluationId = string;
export type HypothesisId = string;
export type AssessmentRevisionId = string;
export type DependencyRecordId = string;
export type ReasoningResultId = string;
export type PredictionRecordId = string;
export type OutcomeRecordId = string;
export type CalibrationReportId = string;

// ---------------------------------------------------------------------------
// First-class cybersecurity mission families (compatibility contract)
// ---------------------------------------------------------------------------

/**
 * First-class cybersecurity mission families. Shared reasoning contracts remain
 * independent of mission family; domain-specific semantics live in DISCOVERY.
 */
export type MissionFamily =
  | "red-teaming"
  | "penetration-testing"
  | "blue-teaming"
  | "purple-teaming";

export const MISSION_FAMILIES: readonly MissionFamily[] = [
  "red-teaming",
  "penetration-testing",
  "blue-teaming",
  "purple-teaming",
];

// ---------------------------------------------------------------------------
// Evidence references (reusing existing EvidenceId, Sha256Digest, EvidenceLocator)
// ---------------------------------------------------------------------------

/**
 * Attributable reference to an immutable evidence artifact stored in MONOLITH.
 * Existing `EvidenceCitation` values are structurally compatible with this type.
 */
export interface EvidenceReference {
  readonly evidenceId: EvidenceId;
  readonly contentHash: Sha256Digest;
  readonly locator: EvidenceLocator;
  /** Optional domain-scoped role (e.g. "component-manifest", "source-line"). */
  readonly role?: string;
  /** Optional originating source identifier for traceability. */
  readonly sourceId?: string;
}

/** Adapt an existing M0–M2 `EvidenceCitation` into an `EvidenceReference`. */
export function evidenceReferenceFromCitation(
  citation: EvidenceCitation,
  sourceId?: string,
): EvidenceReference {
  return {
    evidenceId: citation.evidenceId,
    contentHash: citation.contentHash,
    locator: citation.locator,
    role: citation.role,
    ...(sourceId !== undefined ? { sourceId } : {}),
  };
}

/** Build an `EvidenceReference` directly from a persisted `EvidenceRecord`. */
export function evidenceReferenceFromRecord(
  record: Pick<EvidenceRecord, "evidenceId" | "contentHash" | "provenance">,
  locator: EvidenceLocator,
  role?: string,
): EvidenceReference {
  return {
    evidenceId: record.evidenceId,
    contentHash: record.contentHash,
    locator,
    sourceId: record.provenance.sourceId,
    ...(role !== undefined ? { role } : {}),
  };
}

// ---------------------------------------------------------------------------
// Four-valued proposition-level evidence state (Belnap-style)
// ---------------------------------------------------------------------------

/**
 * Describes available evidence for a proposition — NOT ground truth.
 *
 * Derived from two independent Booleans (`hasSupport`, `hasContradiction`):
 * - `(false, false)` -> `"unknown"` (no supporting or contradicting evidence)
 * - `(true, false)`  -> `"supported"` (supporting evidence only)
 * - `(false, true)`  -> `"contradicted"` (contradicting evidence only)
 * - `(true, true)`   -> `"conflict"` (both supporting and contradicting evidence)
 */
export type EvidenceStateLabel = "unknown" | "supported" | "contradicted" | "conflict";

export const EVIDENCE_STATE_LABELS: readonly EvidenceStateLabel[] = [
  "unknown",
  "supported",
  "contradicted",
  "conflict",
];

export interface EvidenceState {
  readonly hasSupport: boolean;
  readonly hasContradiction: boolean;
  readonly state: EvidenceStateLabel;
}

/** Map the two independent Boolean evidence dimensions to their canonical label. */
export function deriveEvidenceStateLabel(
  hasSupport: boolean,
  hasContradiction: boolean,
): EvidenceStateLabel {
  if (hasSupport && hasContradiction) return "conflict";
  if (hasSupport) return "supported";
  if (hasContradiction) return "contradicted";
  return "unknown";
}

/** Construct a canonically consistent four-valued `EvidenceState`. */
export function createEvidenceState(input: {
  readonly hasSupport: boolean;
  readonly hasContradiction: boolean;
}): EvidenceState {
  return {
    hasSupport: input.hasSupport,
    hasContradiction: input.hasContradiction,
    state: deriveEvidenceStateLabel(input.hasSupport, input.hasContradiction),
  };
}

/** Derive four-valued `EvidenceState` from explicit supporting and contradicting IDs. */
export function evidenceStateFromObservationIds(input: {
  readonly supportingObservationIds: readonly ObservationId[];
  readonly contradictingObservationIds: readonly ObservationId[];
}): EvidenceState {
  return createEvidenceState({
    hasSupport: input.supportingObservationIds.length > 0,
    hasContradiction: input.contradictingObservationIds.length > 0,
  });
}

/** Check whether an `EvidenceState`'s label matches its two Boolean dimensions. */
export function isEvidenceStateConsistent(value: EvidenceState): boolean {
  return value.state === deriveEvidenceStateLabel(value.hasSupport, value.hasContradiction);
}

// ---------------------------------------------------------------------------
// Missing evidence vs evidence of absence & computation status separation
// ---------------------------------------------------------------------------

/**
 * Records why expected evidence was absent or unobservable.
 * Absence of evidence leaves `EvidenceState` at `unknown` (never `contradicted`).
 */
export type EvidenceGapKind =
  | "missing-evidence"
  | "unobserved"
  | "unsupported-representation"
  | "inaccessible-artifact"
  | "omitted-by-context-limit";

export interface EvidenceGap {
  readonly kind: EvidenceGapKind;
  readonly code: string;
  readonly description: string;
  readonly affectedQuestionId?: string;
  readonly evidenceId?: EvidenceId;
}

/**
 * Computation and degradation status for deterministic, symbolic or statistical
 * evaluations. Strictly separate from `EvidenceState`: an evaluation error,
 * inapplicability, cancellation or unavailable model MUST NOT be encoded as
 * `contradicted` or silently collapsed into `unknown` evidence.
 *
 * This is the single status system for reasoning computations. Run-level
 * cancellation (`RunState` "cancelled", HAL/transport `AbortSignal`) is
 * unchanged; `"cancelled"` here records that one reasoning computation was
 * abandoned before producing a result.
 */
export type ComputationStatus =
  | "computed"
  | "cancelled"
  | "missing-observations"
  | "insufficient-evidence"
  | "inapplicable"
  | "unavailable-model"
  | "invalid-input"
  | "optional-subsystem-failed"
  | "policy-violation"
  | "integrity-violation";

export const COMPUTATION_STATUSES: readonly ComputationStatus[] = [
  "computed",
  "cancelled",
  "missing-observations",
  "insufficient-evidence",
  "inapplicable",
  "unavailable-model",
  "invalid-input",
  "optional-subsystem-failed",
  "policy-violation",
  "integrity-violation",
];

/**
 * Policy and integrity violations remain mandatory blockers; optional
 * mathematical unavailability degrades gracefully to qualitative reasoning.
 */
export function isMandatoryBlockingStatus(status: ComputationStatus): boolean {
  return status === "policy-violation" || status === "integrity-violation";
}

/**
 * True when a computation ended with no usable result (anything other than
 * `"computed"`). Such a result carries no measurement and no evidence state.
 */
export function isUncomputedStatus(status: ComputationStatus): boolean {
  return status !== "computed";
}

/**
 * Statuses whose outcome is a pure function of the canonical input and the
 * algorithm version. Only such outcomes may be reused through a cache key.
 * `cancelled`, `unavailable-model`, `optional-subsystem-failed`,
 * `policy-violation` and `integrity-violation` depend on runtime circumstances
 * (cancellation timing, configuration, environment, policy state) and are never
 * cacheable.
 */
export const INPUT_DETERMINED_COMPUTATION_STATUSES: readonly ComputationStatus[] = [
  "computed",
  "missing-observations",
  "insufficient-evidence",
  "inapplicable",
  "invalid-input",
];

/** True when a status is determined by the canonical input alone. */
export function isInputDeterminedStatus(status: ComputationStatus): boolean {
  return INPUT_DETERMINED_COMPUTATION_STATUSES.includes(status);
}

/** Evaluation epistemology label for operator-facing explainability. */
export type EvaluationMode =
  | "qualitative"
  | "deterministic-heuristic"
  | "deterministic-symbolic"
  | "experimental-probabilistic"
  | "empirically-evaluated";

// ---------------------------------------------------------------------------
// Observation attribution (deterministic vs operator vs model-generated)
// ---------------------------------------------------------------------------

/** Deterministic measurement computed by a versioned local algorithm. */
export interface DeterministicObservationAttribution {
  readonly sourceKind: "deterministic";
  readonly producerId: string;
  readonly algorithmId: string;
  readonly algorithmVersion: string;
  readonly inputDigest: Sha256Digest | null;
}

/** Operator-supplied observation; preserves attribution and is not automatic ground truth. */
export interface OperatorObservationAttribution {
  readonly sourceKind: "operator";
  readonly operatorId: string;
  readonly suppliedAt: IsoTimestamp;
  readonly verificationStatus: "unverified-operator-input" | "independently-verified";
  readonly note?: string;
}

/**
 * Model-generated semantic interpretation (HAL, SAL or synthetic mock).
 * Must never be presented as a deterministic measurement; trusted runtime
 * identity is verified at the CHANDRA boundary.
 */
export interface ModelObservationAttribution {
  readonly sourceKind: "model-generated";
  readonly actorKind: "model" | "mock-model";
  readonly role: "hal" | "sal" | "other";
  readonly adapterId: string;
  readonly providerKind: "provider" | "mock";
  readonly modelIdentity: string | null;
  readonly syntheticMock: boolean;
  /** Set true only by trusted runtime verification against the active adapter identity. */
  readonly runtimeVerified: boolean;
}

export type ObservationAttribution =
  | DeterministicObservationAttribution
  | OperatorObservationAttribution
  | ModelObservationAttribution;

/** Trusted adapter identity expectations verified by CHANDRA against model observations. */
export interface ExpectedModelObservationAttribution {
  readonly actorKind: "model" | "mock-model";
  readonly role?: "hal" | "sal" | "other";
  readonly adapterId: string;
  readonly providerKind: "provider" | "mock";
  readonly modelIdentity: string | null;
  readonly syntheticMock: boolean;
}

// ---------------------------------------------------------------------------
// Algorithm identity, provenance derivations & statistical dependencies
// ---------------------------------------------------------------------------

export type AlgorithmCategory =
  | "measurement"
  | "normalizer"
  | "heuristic"
  | "symbolic"
  | "probabilistic"
  | "calibration"
  | "graph"
  | "automata"
  | "other";

export interface AlgorithmIdentity {
  readonly algorithmId: string;
  readonly version: string;
  readonly category: AlgorithmCategory;
}

/** Kinds of nodes that participate in evidence derivation references. */
export type ReasoningNodeKind =
  | "evidence"
  | "observation"
  | "feature"
  | "heuristic-evaluation"
  | "reasoning-result"
  | "hypothesis"
  | "assessment-revision";

export type DerivationRelation =
  | "derived-from"
  | "normalized-from"
  | "evaluated-from"
  | "supports"
  | "contradicts"
  | "revises";

/**
 * Causal relations: the subject is computed from, or supersedes, its target.
 * Edges carrying these relations form the evidence derivation DAG and MUST be
 * acyclic (bounded multi-hop detection in `reasoning-integrity.ts`).
 */
export const ACYCLIC_DERIVATION_RELATIONS: readonly DerivationRelation[] = [
  "derived-from",
  "normalized-from",
  "evaluated-from",
  "revises",
];

/**
 * Assertional relations: the subject asserts something about its target.
 * These edges are claims about evidence, not computation order, and are NOT
 * cycle-checked. Mutual support/contradiction between hypotheses, behavioural
 * state models and future automata may legitimately contain cycles.
 */
export const ASSERTIONAL_RELATIONS: readonly DerivationRelation[] = ["supports", "contradicts"];

/**
 * Directed derivation reference. Resolved and acyclicity-checked by
 * `validateReasoningRecordIntegrity`; this type carries no traversal itself.
 */
export interface DerivationRef {
  readonly nodeKind: ReasoningNodeKind;
  readonly nodeId: string;
  readonly relation: DerivationRelation;
}

export type DependencyRelationKind =
  | "derived-from"
  | "duplicate-observation"
  | "shared-evidence-source"
  | "shared-measurement"
  | "explicit-statistical-dependency"
  | "explicit-independence"
  | "unknown-dependency";

/**
 * Statistical dependency posture between two reasoning nodes.
 * `"unknown"` is distinct from `"independent"`: distinct IDs or artifacts never
 * justify assuming independence without explicit documented justification.
 */
export type StatisticalDependencyStatus =
  | "unknown"
  | "dependent"
  | "conditionally-independent"
  | "independent";

/**
 * Shared provenance does not imply perfect correlation; correlation remains
 * `"unmodeled"` or `"unknown"` unless explicitly characterized.
 */
export type CorrelationCharacterization =
  | "unknown"
  | "unmodeled"
  | "partial-bounded"
  | "identical-duplicate";

export interface EvidenceDependencyRecord {
  readonly kind: "evidence-dependency";
  readonly dependencyId: DependencyRecordId;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly subjectKind: ReasoningNodeKind;
  readonly subjectId: string;
  readonly relatedKind: ReasoningNodeKind;
  readonly relatedId: string;
  readonly relation: DependencyRelationKind;
  readonly statisticalStatus: StatisticalDependencyStatus;
  readonly correlation: CorrelationCharacterization;
  /** Mandatory non-empty justification when statisticalStatus is independent/conditionally-independent. */
  readonly justification: string | null;
  readonly sharedEvidenceIds: readonly EvidenceId[];
  readonly recordedAt: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Uncertainty representations and future statistical learning compatibility
// ---------------------------------------------------------------------------

export type StatisticalModelLifecycleState =
  | "candidate"
  | "approved-production"
  | "retired";

/** Identifies a versioned statistical model; preserves candidate vs production separation. */
export interface StatisticalModelVersionRef {
  readonly modelId: string;
  readonly version: string;
  readonly lifecycleState: StatisticalModelLifecycleState;
  readonly parameterDigest: Sha256Digest;
}

/**
 * Cohort scope preventing silent cross-domain parameter transfer across
 * unrelated mission families or research domains.
 */
export interface StatisticalCohortScope {
  readonly missionFamily: MissionFamily;
  readonly domainId: string;
  readonly cohortId: string;
  readonly datasetVersion: string | null;
}

// ---------------------------------------------------------------------------
// Parameter provenance (M3.2A)
// ---------------------------------------------------------------------------

/**
 * How the value of a statistical parameter was obtained. The kind records a
 * declaration by the supplier; it is never evidence that the parameter is
 * reliable, calibrated or empirically established.
 */
export type ParameterProvenanceKind =
  /** Hypothetical value supplied to explore the mathematics; not estimated from data. */
  | "experimental-assumption"
  /** Value supplied directly by an operator; not estimated by a documented procedure. */
  | "operator-supplied"
  /** Value estimated from referenced datasets by an identified algorithm version. */
  | "empirically-estimated"
  /** The origin of the parameter is unknown or undeclared. */
  | "unavailable";

/** One named statistical parameter together with its declared origin. */
export interface ProvenancedParameter {
  /** Parameter identity within its model, e.g. "priorProbability". */
  readonly name: string;
  /** Finite JSON value; an unavailable value is `null` with origin "unavailable". */
  readonly value: ReasoningResultValue;
  readonly origin: ParameterProvenanceKind;
  /** Free-form note; records a declaration and is not a verification. */
  readonly note: string | null;
}

/** How an empirically estimated parameter was obtained; required only for estimated parameters. */
export interface ParameterEstimationDetails {
  /** Estimation algorithm identity, e.g. "odyssey.beta-bernoulli.posterior-parameters". */
  readonly method: string;
  readonly algorithmVersion: string;
  /** References to the datasets the estimate was computed from. */
  readonly datasetReferences: readonly string[];
  /** Population the estimate describes; null when not declared. */
  readonly evaluationPopulation: string | null;
  /** Observations the estimate used; null when unknown. */
  readonly sampleSize: number | null;
}

/**
 * Structured provenance for the parameters of one probability claim. The
 * record's `kind` is the weakest origin among its parameters, so a single
 * assumed parameter can never make a claim look empirical. A structurally
 * valid record proves nothing about reliability; calibration remains the
 * responsibility of `EmpiricallyEvaluatedUncertainty` and its report.
 */
export interface ParameterProvenanceRecord {
  readonly kind: ParameterProvenanceKind;
  /** Who or what supplied the parameters; null when unavailable. */
  readonly source: string | null;
  /** Statistical model the parameters belong to; null when no versioned model applies. */
  readonly model: StatisticalModelVersionRef | null;
  readonly parameters: readonly ProvenancedParameter[];
  /** Present only when every parameter is empirically estimated. */
  readonly estimation: ParameterEstimationDetails | null;
  readonly assumptions: readonly string[];
  readonly limitations: readonly string[];
  /** Why the origin is unavailable; null for every other kind. */
  readonly reason: string | null;
}

const PARAMETER_PROVENANCE_KINDS: readonly ParameterProvenanceKind[] = [
  "experimental-assumption",
  "operator-supplied",
  "empirically-estimated",
  "unavailable",
];

/**
 * Weakest parameter origin: any experimental assumption makes the whole set
 * experimental, then any operator-supplied value, then any unavailable origin.
 * Only an all-empirical set is empirically estimated; an empty set is
 * unavailable because nothing was declared.
 */
export function weakestParameterOrigin(
  parameters: readonly Pick<ProvenancedParameter, "origin">[],
): ParameterProvenanceKind {
  const origins = new Set(parameters.map((parameter) => parameter.origin));
  for (const kind of ["experimental-assumption", "operator-supplied", "unavailable"] as const) {
    if (origins.has(kind)) {
      return kind;
    }
  }
  return origins.size === 0 ? "unavailable" : "empirically-estimated";
}

/** True when `value` is one of the declared parameter provenance kinds. */
export function isParameterProvenanceKind(value: unknown): value is ParameterProvenanceKind {
  return typeof value === "string" && PARAMETER_PROVENANCE_KINDS.includes(value as ParameterProvenanceKind);
}

/** Qualitative assessment with no numeric probability invented. */
export interface QualitativeUncertainty {
  readonly mode: "qualitative";
  readonly probabilityAvailable: false;
  readonly probability: null;
  readonly qualitativeLevel: CertaintyClassification;
  readonly rationale: string;
  readonly unavailableReason: string;
}

/** Explicit unavailability when statistical computation could not be performed. */
export interface UnavailableUncertainty {
  readonly mode: "unavailable";
  readonly probabilityAvailable: false;
  readonly probability: null;
  readonly reasonCode: Exclude<ComputationStatus, "computed">;
  readonly reason: string;
}

/** Experimental numerical estimate: explicitly uncalibrated and provenance-bearing. */
export interface ExperimentalProbabilityUncertainty {
  readonly mode: "experimental";
  readonly probabilityAvailable: true;
  readonly probability: number;
  readonly calibrated: false;
  readonly modelVersion: StatisticalModelVersionRef;
  readonly parameterProvenance: string;
  /** Structured origin of each parameter (M3.2A); optional for compatibility. Never implies calibration. */
  readonly provenance?: ParameterProvenanceRecord;
  readonly assumptions: readonly string[];
  readonly limitations: readonly string[];
}

/** Empirically evaluated numerical probability bound to a cohort and calibration report. */
export interface EmpiricallyEvaluatedUncertainty {
  readonly mode: "empirically-evaluated";
  readonly probabilityAvailable: true;
  readonly probability: number;
  readonly calibrated: true;
  readonly modelVersion: StatisticalModelVersionRef;
  readonly cohort: StatisticalCohortScope;
  readonly calibrationReportId: CalibrationReportId;
  readonly parameterProvenance: string;
  /** Structured origin of each parameter (M3.2A); optional for compatibility. Never replaces the calibration report. */
  readonly provenance?: ParameterProvenanceRecord;
  readonly assumptions: readonly string[];
  readonly limitations: readonly string[];
}

export type UncertaintyRepresentation =
  | QualitativeUncertainty
  | UnavailableUncertainty
  | ExperimentalProbabilityUncertainty
  | EmpiricallyEvaluatedUncertainty;

/** Create an honest qualitative uncertainty record with no fabricated probability. */
export function createQualitativeUncertainty(input: {
  readonly qualitativeLevel: CertaintyClassification;
  readonly rationale: string;
  readonly unavailableReason: string;
}): QualitativeUncertainty {
  return {
    mode: "qualitative",
    probabilityAvailable: false,
    probability: null,
    qualitativeLevel: input.qualitativeLevel,
    rationale: input.rationale,
    unavailableReason: input.unavailableReason,
  };
}

/** Create an explicit unavailable-uncertainty record for graceful degradation. */
export function createUnavailableUncertainty(input: {
  readonly reasonCode: Exclude<ComputationStatus, "computed">;
  readonly reason: string;
}): UnavailableUncertainty {
  return {
    mode: "unavailable",
    probabilityAvailable: false,
    probability: null,
    reasonCode: input.reasonCode,
    reason: input.reason,
  };
}

// ---------------------------------------------------------------------------
// Core reasoning entities (strictly non-substitutable via `kind`)
// ---------------------------------------------------------------------------

export type ReasoningScalarValue = boolean | number | string;

/**
 * Property observed in or derived from evidence.
 * Distinct from raw `EvidenceRecord`, `NormalizedFeatureRecord` and confirmed findings.
 */
export interface ObservationRecord {
  readonly kind: "observation";
  readonly observationId: ObservationId;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly propositionKey: string;
  readonly statement: string;
  readonly basis: EvidenceBasis;
  readonly observedValue: ReasoningScalarValue | null;
  readonly unit: string | null;
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly derivedFrom: readonly DerivationRef[];
  readonly attribution: ObservationAttribution;
  readonly synthetic: boolean;
  readonly limitations: readonly string[];
  readonly recordedAt: IsoTimestamp;
}

export type FeatureValueKind = "boolean" | "number" | "string" | "categorical" | "null";

/**
 * Standardized representation of one or more observations.
 * A numeric feature value is a measurement, never automatically a probability.
 */
export interface NormalizedFeatureRecord {
  readonly kind: "normalized-feature";
  readonly featureId: FeatureId;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly featureName: string;
  readonly schemaVersion: string;
  readonly valueKind: FeatureValueKind;
  readonly value: ReasoningScalarValue | null;
  readonly unit: string | null;
  readonly sourceObservationIds: readonly ObservationId[];
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly normalizer: AlgorithmIdentity;
  readonly status: ComputationStatus;
  readonly assumptions: readonly string[];
  readonly limitations: readonly string[];
  readonly recordedAt: IsoTimestamp;
}

/** Declarative specification of a domain or cross-domain heuristic (not an execution runtime). */
export interface HeuristicDefinition {
  readonly kind: "heuristic-definition";
  readonly heuristicId: HeuristicId;
  readonly version: string;
  readonly name: string;
  readonly domainId: string;
  readonly missionFamilies: readonly MissionFamily[];
  readonly description: string;
  readonly requiredFeatureNames: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly assumptions: readonly string[];
  readonly limitations: readonly string[];
  /** Human-readable explanation of what this heuristic measures and what it does NOT prove. */
  readonly outputSemantics: string;
}

/** Raw deterministic numerical measurement with explicit unit; never an implicit probability. */
export interface QuantitativeMeasurement {
  readonly value: number;
  readonly unit: string;
  readonly scaleDescription: string;
}

/**
 * Computational provenance and reproducibility metadata for deterministic reasoning results.
 * Cancellation is expressed by `ComputationStatus` "cancelled" on the owning record,
 * never by a second flag here, so completed, cancelled and failed computations stay unambiguous.
 */
export interface ComputationalMetadata {
  readonly deterministic: boolean;
  readonly inputDigest: Sha256Digest;
  /** Content-addressed cache key for future deterministic reuse; null if uncached/non-deterministic/uncomputed. */
  readonly cacheKey: Sha256Digest | null;
  /** Wall-clock duration; volatile and excluded from semantic identity. */
  readonly durationMs: number | null;
  readonly boundedLimitApplied: boolean;
  /** Deterministic calculations require 0 LLM inference calls. */
  readonly llmCallsUsed: number;
}

/**
 * Result of evaluating a heuristic over normalized features.
 * A heuristic result is NEVER a confirmed finding or calibrated probability.
 */
export interface HeuristicEvaluationResult {
  readonly kind: "heuristic-evaluation";
  readonly evaluationId: HeuristicEvaluationId;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly heuristicId: HeuristicId;
  readonly heuristicVersion: string;
  readonly status: ComputationStatus;
  /**
   * Must be null whenever `status !== "computed"` so errors are never confused with evidence states.
   * A computed evaluation is also null when the heuristic produced only a measurement and no
   * explicitly justified proposition verdict (M3.1C); a numerical measurement is never an evidence state.
   */
  readonly evidenceState: EvidenceState | null;
  readonly supportingObservationIds: readonly ObservationId[];
  readonly contradictingObservationIds: readonly ObservationId[];
  readonly inputFeatureIds: readonly FeatureId[];
  /**
   * Causal upstream references: mathematical results consumed by this evaluation and, for composed
   * evaluations, the component evaluations. Validated by the cross-record integrity rules.
   */
  readonly derivedFrom?: readonly DerivationRef[];
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly gaps: readonly EvidenceGap[];
  readonly measurement: QuantitativeMeasurement | null;
  readonly evaluationMode: EvaluationMode;
  readonly interpretation: string;
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly limitations: readonly string[];
  readonly computationalMetadata: ComputationalMetadata;
  readonly attribution: DeterministicObservationAttribution;
  readonly recordedAt: IsoTimestamp;
}

/** JSON value produced by a deterministic mathematical or symbolic engine. */
export type ReasoningResultValue =
  | boolean
  | number
  | string
  | null
  | readonly ReasoningResultValue[]
  | { readonly [key: string]: ReasoningResultValue };

/**
 * Structured mathematical detail attached to a computed `ReasoningResultEnvelope`.
 * Every number must be finite so the canonical form is always serializable;
 * undefined results inside a computed structure are represented as `null` plus
 * an explanation in `normalization`, never as 0 or another invented default.
 */
export interface MathematicalResultDetail {
  readonly result: ReasoningResultValue;
  /** Explicit normalization and convention declarations (alphabet, unit, log base, variance convention…). */
  readonly normalization: readonly string[];
  /** Formula or evaluation method in human-readable form. Deterministic explanation; no provider call required. */
  readonly method: string;
}

/**
 * Stable reasoning result interface accommodating future deterministic math,
 * symbolic, graph, automata and statistical engines without modifying HAL, SAL,
 * DISCOVERY or AE-35 contracts.
 *
 * `runId` is the producing run and is immutable. A later run references this
 * result through `inputRefs` / `reasoning_run_links`; it never re-records it.
 */
export interface ReasoningResultEnvelope {
  readonly kind: "reasoning-result";
  readonly resultId: ReasoningResultId;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly missionFamily?: MissionFamily;
  readonly algorithm: AlgorithmIdentity;
  readonly status: ComputationStatus;
  readonly evaluationMode: EvaluationMode;
  readonly inputRefs: readonly DerivationRef[];
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly evidenceState: EvidenceState | null;
  readonly measurement: QuantitativeMeasurement | null;
  /** Structured engine output; present only when `status === "computed"`. */
  readonly mathematical?: MathematicalResultDetail;
  readonly uncertainty: UncertaintyRepresentation;
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly interpretation: string;
  readonly limitations: readonly string[];
  readonly computationalMetadata: ComputationalMetadata;
  readonly recordedAt: IsoTimestamp;
}

export type HypothesisStatus =
  | "proposed"
  | "under-evaluation"
  | "supported"
  | "contested"
  | "weakened"
  | "refuted"
  | "unresolved"
  | "withdrawn";

/**
 * Investigative lifecycle of a hypothesis (M3.2B). Deliberately separate from
 * the four-valued `EvidenceState` and from statistical probability:
 *  - `proposed`         — stated, not yet assessed;
 *  - `under-assessment` — evidence is being gathered or evaluated;
 *  - `reviewed`         — an assessment revision exists; says nothing about truth;
 *  - `retired`          — no longer investigated; not a claim that it is false;
 *  - `superseded`       — replaced by another hypothesis through a `supersedes` relationship.
 * The effective lifecycle of a hypothesis is the one declared on its current
 * (head) assessment revision.
 */
export type HypothesisLifecycle =
  | "proposed"
  | "under-assessment"
  | "reviewed"
  | "retired"
  | "superseded";

export const HYPOTHESIS_LIFECYCLES: readonly HypothesisLifecycle[] = [
  "proposed",
  "under-assessment",
  "reviewed",
  "retired",
  "superseded",
];

/**
 * Proposed explanation or testable security concern.
 * Preserves supporting and contradicting observations separately; never
 * automatically promoted to a confirmed finding.
 */
export interface HypothesisRecord {
  readonly kind: "hypothesis";
  readonly hypothesisId: HypothesisId;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly questionId: string;
  readonly missionFamily?: MissionFamily;
  readonly statement: string;
  /** Optional domain-owned label; never a universal cross-domain verdict scale. */
  readonly domainLabel: string | null;
  readonly status: HypothesisStatus;
  readonly evidenceState: EvidenceState;
  readonly supportingObservationIds: readonly ObservationId[];
  readonly contradictingObservationIds: readonly ObservationId[];
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly gaps: readonly EvidenceGap[];
  readonly uncertainty: UncertaintyRepresentation;
  readonly attribution: ObservationAttribution;
  readonly limitations: readonly string[];
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

/**
 * Append-only immutable assessment revision evaluating a hypothesis against
 * currently available evidence. Revisions chain via `previousRevisionId` rather
 * than rewriting history.
 *
 * M3.2B additions (optional for backward compatibility with records persisted
 * before the knowledge ledger existed):
 *  - `lifecycle` — investigative lifecycle declared by this revision, distinct
 *    from `evidenceState`, `certainty` and `uncertainty`;
 *  - `supportingEvidenceRefs` / `contradictingEvidenceRefs` — roles for the
 *    cited evidence; both are subsets of `evidenceRefs`, which stays the
 *    complete citation list that persistence verifies.
 */
export interface AssessmentRevisionRecord {
  readonly kind: "assessment-revision";
  readonly revisionId: AssessmentRevisionId;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly questionId: string;
  readonly missionFamily?: MissionFamily;
  readonly hypothesisId: HypothesisId;
  readonly previousRevisionId: AssessmentRevisionId | null;
  readonly revisionNumber: number;
  readonly lifecycle?: HypothesisLifecycle;
  readonly certainty: CertaintyClassification;
  readonly evidenceState: EvidenceState;
  readonly uncertainty: UncertaintyRepresentation;
  readonly supportingObservationIds: readonly ObservationId[];
  readonly contradictingObservationIds: readonly ObservationId[];
  readonly heuristicEvaluationIds: readonly HeuristicEvaluationId[];
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly supportingEvidenceRefs?: readonly EvidenceReference[];
  readonly contradictingEvidenceRefs?: readonly EvidenceReference[];
  readonly missingPrerequisites: readonly MissingPrerequisite[];
  readonly gaps: readonly EvidenceGap[];
  /** Optional link to an accepted/rejected `DraftClaim` in MONOLITH. */
  readonly linkedClaimId: ClaimId | null;
  readonly rationale: string;
  readonly limitations: readonly string[];
  readonly attribution: ObservationAttribution;
  readonly recordedAt: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Learning-plane compatibility summary (type only; NO runtime in M3.2B)
// Prediction records, verified outcomes, prediction targets and hypothesis
// relationships are persisted contracts since M3.2B: see ./knowledge.ts.
// ---------------------------------------------------------------------------

/** Compatibility summary shape for future offline calibration reports (no computation in M3.2B). */
export interface CalibrationReportSummary {
  readonly kind: "calibration-report";
  readonly calibrationReportId: CalibrationReportId;
  readonly modelVersion: StatisticalModelVersionRef;
  readonly cohort: StatisticalCohortScope;
  readonly sampleCount: number;
  readonly brierScore: number | null;
  readonly logLoss: number | null;
  readonly precision: number | null;
  readonly recall: number | null;
  readonly evaluatedAt: IsoTimestamp;
  readonly limitations: readonly string[];
}

// ---------------------------------------------------------------------------
// Deterministic serialization & stable identifier derivation helpers
// ---------------------------------------------------------------------------

/** Canonical JSON digest of any reasoning payload for content-addressed reuse and verification. */
export function digestReasoningPayload(payload: unknown): Sha256Digest {
  return hashCanonicalValue(payload);
}

/** Deterministic canonical JSON string for any reasoning record. */
export function serializeReasoningRecord(record: unknown): string {
  return canonicalJson(record);
}

export function deriveObservationId(input: {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly propositionKey: string;
  readonly attributionSourceKind: ObservationAttribution["sourceKind"];
  readonly contentKey: string;
}): ObservationId {
  return deriveStableId("obs", [
    input.missionId,
    input.runId,
    input.domainId,
    input.propositionKey,
    input.attributionSourceKind,
    input.contentKey,
  ]);
}

export function deriveFeatureId(input: {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly featureName: string;
  readonly schemaVersion: string;
  readonly normalizerId: string;
  readonly normalizerVersion: string;
  readonly sourceObservationIds: readonly ObservationId[];
}): FeatureId {
  const sortedSources = [...input.sourceObservationIds].sort();
  return deriveStableId("feat", [
    input.missionId,
    input.runId,
    input.domainId,
    input.featureName,
    input.schemaVersion,
    input.normalizerId,
    input.normalizerVersion,
    canonicalJson(sortedSources),
  ]);
}

export function deriveHeuristicEvaluationId(input: {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly heuristicId: HeuristicId;
  readonly heuristicVersion: string;
  readonly inputDigest: Sha256Digest;
}): HeuristicEvaluationId {
  return deriveStableId("heval", [
    input.missionId,
    input.runId,
    input.domainId,
    input.heuristicId,
    input.heuristicVersion,
    input.inputDigest,
  ]);
}

export function deriveHypothesisId(input: {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly questionId: string;
  readonly statementKey: string;
}): HypothesisId {
  return deriveStableId("hyp", [
    input.missionId,
    input.runId,
    input.domainId,
    input.questionId,
    input.statementKey,
  ]);
}

export function deriveAssessmentRevisionId(input: {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly hypothesisId: HypothesisId;
  readonly revisionNumber: number;
  readonly previousRevisionId: AssessmentRevisionId | null;
}): AssessmentRevisionId {
  return deriveStableId("arev", [
    input.missionId,
    input.runId,
    input.hypothesisId,
    input.revisionNumber,
    input.previousRevisionId ?? "root",
  ]);
}

export function deriveDependencyRecordId(input: {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly subjectKind: ReasoningNodeKind;
  readonly subjectId: string;
  readonly relatedKind: ReasoningNodeKind;
  readonly relatedId: string;
  readonly relation: DependencyRelationKind;
}): DependencyRecordId {
  return deriveStableId("dep", [
    input.missionId,
    input.runId,
    input.subjectKind,
    input.subjectId,
    input.relatedKind,
    input.relatedId,
    input.relation,
  ]);
}

export function deriveReasoningResultId(input: {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly algorithmId: string;
  readonly algorithmVersion: string;
  readonly inputDigest: Sha256Digest;
}): ReasoningResultId {
  return deriveStableId("rres", [
    input.missionId,
    input.runId,
    input.algorithmId,
    input.algorithmVersion,
    input.inputDigest,
  ]);
}

// ---------------------------------------------------------------------------
// Foundational reasoning record set (persisted by MONOLITH, integrity-checked)
// ---------------------------------------------------------------------------

/**
 * Records persisted by MONOLITH (`reasoning_records`) and integrity-checked by
 * `validateReasoningRecordIntegrity`.
 *
 * Producing-run semantics: every record's `runId` is the run that produced it
 * and is immutable. A later run (for example a reassessment child run) references
 * historical nodes through derivation/reference fields; it never re-records
 * them, so the original attribution is preserved.
 *
 * Not in this set: `HeuristicDefinition` (declarative, not run-scoped),
 * `EvidenceDependencyRecord` (declared statistical metadata) and the
 * learning-plane compatibility types.
 */
export type FoundationalReasoningRecord =
  | ObservationRecord
  | NormalizedFeatureRecord
  | HeuristicEvaluationResult
  | ReasoningResultEnvelope
  | HypothesisRecord
  | AssessmentRevisionRecord;

export type FoundationalReasoningRecordKind = FoundationalReasoningRecord["kind"];

export const FOUNDATIONAL_REASONING_RECORD_KINDS: readonly FoundationalReasoningRecordKind[] = [
  "observation",
  "normalized-feature",
  "heuristic-evaluation",
  "reasoning-result",
  "hypothesis",
  "assessment-revision",
];

export const RECORD_KIND_TO_NODE_KIND: Readonly<
  Record<FoundationalReasoningRecordKind, Exclude<ReasoningNodeKind, "evidence">>
> = {
  observation: "observation",
  "normalized-feature": "feature",
  "heuristic-evaluation": "heuristic-evaluation",
  "reasoning-result": "reasoning-result",
  hypothesis: "hypothesis",
  "assessment-revision": "assessment-revision",
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isFoundationalReasoningRecord(value: unknown): value is FoundationalReasoningRecord {
  return (
    isPlainObject(value) &&
    typeof value.kind === "string" &&
    (FOUNDATIONAL_REASONING_RECORD_KINDS as readonly string[]).includes(value.kind)
  );
}

/** Stable node identifier of a foundational reasoning record. */
export function getReasoningNodeId(record: FoundationalReasoningRecord): string {
  switch (record.kind) {
    case "observation":
      return record.observationId;
    case "normalized-feature":
      return record.featureId;
    case "heuristic-evaluation":
      return record.evaluationId;
    case "reasoning-result":
      return record.resultId;
    case "hypothesis":
      return record.hypothesisId;
    case "assessment-revision":
      return record.revisionId;
  }
}

/**
 * Normalized upstream references implied by a record's fields. Each entry reads
 * as "target --relation--> subject": the target supports, contradicts or is an
 * input of the subject. Causal relations (see `ACYCLIC_DERIVATION_RELATIONS`)
 * express computation order and are acyclicity-checked; assertional relations
 * express that evidence bears on a proposition and are not.
 */
export function upstreamDerivationRefs(record: FoundationalReasoningRecord): DerivationRef[] {
  const byId =
    (nodeKind: ReasoningNodeKind, relation: DerivationRelation) =>
    (nodeId: string): DerivationRef => ({ nodeKind, nodeId, relation });
  switch (record.kind) {
    case "observation":
      return record.derivedFrom.map((ref) => ({ nodeKind: ref.nodeKind, nodeId: ref.nodeId, relation: ref.relation }));
    case "normalized-feature":
      return record.sourceObservationIds.map(byId("observation", "normalized-from"));
    case "heuristic-evaluation":
      return [
        ...(record.derivedFrom ?? []).map((ref) => ({ nodeKind: ref.nodeKind, nodeId: ref.nodeId, relation: ref.relation })),
        ...record.inputFeatureIds.map(byId("feature", "evaluated-from")),
        ...record.supportingObservationIds.map(byId("observation", "supports")),
        ...record.contradictingObservationIds.map(byId("observation", "contradicts")),
      ];
    case "reasoning-result":
      return record.inputRefs.map((ref) => ({ nodeKind: ref.nodeKind, nodeId: ref.nodeId, relation: ref.relation }));
    case "hypothesis":
      return [
        ...record.supportingObservationIds.map(byId("observation", "supports")),
        ...record.contradictingObservationIds.map(byId("observation", "contradicts")),
      ];
    case "assessment-revision":
      return [
        byId("hypothesis", "evaluated-from")(record.hypothesisId),
        ...(record.previousRevisionId === null
          ? []
          : [byId("assessment-revision", "revises")(record.previousRevisionId)]),
        ...record.heuristicEvaluationIds.map(byId("heuristic-evaluation", "derived-from")),
        ...record.supportingObservationIds.map(byId("observation", "supports")),
        ...record.contradictingObservationIds.map(byId("observation", "contradicts")),
      ];
  }
}

/**
 * Fields that do not contribute to a record's semantic identity: wall-clock
 * timestamps, measured duration and the runtime trust stamp
 * (`runtimeVerified` is derived by CHANDRA from the active adapter identity, not
 * authored into the record). Re-deriving an unchanged record is therefore
 * idempotent, while any change to content is a conflict.
 */
const SEMANTIC_DIGEST_EXCLUDED_KEYS = ["recordedAt", "createdAt", "updatedAt"] as const;

/** Content hash of a record's semantic content (volatile fields excluded). */
export function reasoningRecordSemanticDigest(record: FoundationalReasoningRecord): Sha256Digest {
  const copy: Record<string, unknown> = { ...record };
  for (const key of SEMANTIC_DIGEST_EXCLUDED_KEYS) {
    delete copy[key];
  }
  if (isPlainObject(copy.computationalMetadata)) {
    const metadata: Record<string, unknown> = { ...copy.computationalMetadata };
    delete metadata.durationMs;
    copy.computationalMetadata = metadata;
  }
  if (isPlainObject(copy.attribution) && copy.attribution.sourceKind === "model-generated") {
    const attribution: Record<string, unknown> = { ...copy.attribution };
    delete attribution.runtimeVerified;
    copy.attribution = attribution;
  }
  return hashCanonicalValue(copy);
}
