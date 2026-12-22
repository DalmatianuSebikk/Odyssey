/**
 * Persistent investigative knowledge contracts (M3.2B).
 *
 * Hypotheses and their immutable assessment revisions are foundational
 * reasoning records (`reasoning.ts`, persisted in `reasoning_records`). This
 * module adds the learning-plane ledger that surrounds them:
 *
 *   - `HypothesisRelationshipRecord`  alternative / competing / related / supersedes
 *   - `PredictionTargetRecord`        an independently verifiable outcome definition
 *   - `PredictionRecord`              immutable, provenance-bearing probability of a target
 *   - `VerifiedOutcomeRecord`         target-bound outcome with auditable corrections
 *
 * Semantics these contracts preserve:
 *   - identities are mission-scoped and run-independent, so a proposition stays
 *     identifiable across assessment revisions and later knowledge sessions;
 *   - lifecycle (proposed → reviewed → retired / superseded) is distinct from
 *     the four-valued evidence state and from statistical probability;
 *   - a prediction is immutable once recorded; a later prediction for the same
 *     target is a new record, never a replacement;
 *   - `unresolved` and `disputed` outcomes never become negative labels;
 *   - temporal integrity is declared metadata, not proof: a timestamp alone
 *     never establishes the absence of outcome knowledge.
 *
 * Value contracts and pure resolvers only; no persistence, no training and no
 * calibration runtime exists here (M3.2C/M3.2D).
 */

import { deriveStableId, hashCanonicalValue } from "./canonical.ts";
import {
  type AlgorithmIdentity,
  type AssessmentRevisionId,
  type DerivationRef,
  type EvidenceReference,
  type HypothesisId,
  type HypothesisLifecycle,
  type MissionFamily,
  type ObservationAttribution,
  type OutcomeRecordId,
  type PredictionRecordId,
  type StatisticalCohortScope,
  type StatisticalModelVersionRef,
  type UncertaintyRepresentation,
} from "./reasoning.ts";
import type { IsoTimestamp, MissionId, RunId, Sha256Digest } from "./types.ts";

// ---------------------------------------------------------------------------
// Alternative and competing hypotheses
// ---------------------------------------------------------------------------

/**
 * Directed relationship between two hypotheses of one mission
 * (`fromHypothesisId` —relation→ `toHypothesisId`).
 *
 * No relation implies mutual exclusivity, exhaustiveness or any constraint on
 * probabilities: competing hypotheses may both be true, a set of alternatives
 * may be incomplete, and nothing here normalizes probabilities to sum to one.
 */
export type HypothesisRelationKind = "alternative" | "competing" | "related" | "supersedes";

export const HYPOTHESIS_RELATION_KINDS: readonly HypothesisRelationKind[] = [
  "alternative",
  "competing",
  "related",
  "supersedes",
];

export interface HypothesisRelationshipRecord {
  readonly kind: "hypothesis-relationship";
  readonly relationshipId: string;
  readonly missionId: MissionId;
  /** Knowledge-session run that recorded the relationship. */
  readonly runId: RunId;
  readonly domainId: string;
  readonly fromHypothesisId: HypothesisId;
  readonly toHypothesisId: HypothesisId;
  readonly relation: HypothesisRelationKind;
  readonly rationale: string;
  readonly attribution: ObservationAttribution;
  readonly recordedAt: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Prediction targets
// ---------------------------------------------------------------------------

/**
 * A persistent, learnable prediction target: an event whose occurrence can be
 * verified independently of any prediction or model opinion. Laboratory
 * calculations and heuristic measurements never become targets on their own.
 */
export interface PredictionTargetRecord {
  readonly kind: "prediction-target";
  readonly targetId: string;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly missionFamily: MissionFamily;
  readonly questionId: string;
  /** The event or outcome that is predicted, stated so that it can be verified. */
  readonly eventDefinition: string;
  /** Population or scope over which the event is evaluated. */
  readonly evaluationPopulation: string;
  /** What counts as independent verification of the event. */
  readonly verificationCriteria: string;
  /** Time window or ordering conditions under which the event is assessed. */
  readonly temporalConditions: string;
  /** Hypothesis the target tests, when it tests one. */
  readonly hypothesisId: HypothesisId | null;
  readonly limitations: readonly string[];
  readonly attribution: ObservationAttribution;
  readonly recordedAt: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Immutable prediction records
// ---------------------------------------------------------------------------

/** How the predicted probability was obtained; must equal `uncertainty.mode`. */
export type PredictionCalculationMode = "experimental" | "empirically-evaluated";

/**
 * Temporal relationship between a prediction and knowledge of its outcome:
 *  - `prospective`   — declared before any outcome for the target was recorded;
 *  - `retrospective` — declared with the outcome known or already recorded;
 *  - `unknown`       — the relationship could not be established.
 * The mode is declared metadata with a stated basis. It is never proof that
 * outcome knowledge was absent; only a prospective prediction may be scored as
 * prospective evidence of predictive performance.
 */
export type PredictionTemporalMode = "prospective" | "retrospective" | "unknown";

export const PREDICTION_TEMPORAL_MODES: readonly PredictionTemporalMode[] = [
  "prospective",
  "retrospective",
  "unknown",
];

export interface PredictionTemporalIntegrity {
  readonly mode: PredictionTemporalMode;
  /** Declared basis for the mode (who declared it and on what grounds). */
  readonly basis: string;
}

/**
 * Immutable prediction of one target. The predicted probability lives in
 * `uncertainty` and is never altered after recording; later predictions for
 * the same target are separate records. A supported assessment or a heuristic
 * measurement alone never produces a prediction record.
 */
export interface PredictionRecord {
  readonly kind: "prediction-record";
  readonly predictionId: PredictionRecordId;
  readonly missionId: MissionId;
  /** Knowledge-session run that recorded the prediction. */
  readonly runId: RunId;
  readonly domainId: string;
  readonly missionFamily: MissionFamily;
  readonly targetId: string;
  readonly hypothesisId: HypothesisId | null;
  readonly assessmentRevisionId: AssessmentRevisionId | null;
  readonly calculationMode: PredictionCalculationMode;
  /** Statistical model or algorithm identity and version used to compute the probability. */
  readonly algorithm: AlgorithmIdentity | null;
  readonly modelVersion: StatisticalModelVersionRef | null;
  readonly cohort: StatisticalCohortScope | null;
  readonly uncertainty: UncertaintyRepresentation;
  readonly assumptions: readonly string[];
  /** Evidence available when the prediction was recorded. */
  readonly evidenceRefs: readonly EvidenceReference[];
  /** Reasoning inputs (observations, evaluations, results, revisions) available at prediction time. */
  readonly inputRefs: readonly DerivationRef[];
  readonly temporalIntegrity: PredictionTemporalIntegrity;
  readonly recordedAt: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Verified outcomes and correction history
// ---------------------------------------------------------------------------

/**
 * Outcome conditions. `unresolved`, `disputed` and `invalidated` carry no
 * binary label and are never read as negative outcomes.
 */
export type VerifiedOutcomeStatus =
  | "verified-positive"
  | "verified-negative"
  | "unresolved"
  | "disputed"
  | "invalidated";

export const VERIFIED_OUTCOME_STATUSES: readonly VerifiedOutcomeStatus[] = [
  "verified-positive",
  "verified-negative",
  "unresolved",
  "disputed",
  "invalidated",
];

/** Statuses that carry a binary label usable by loss scoring. */
export type ResolvedOutcomeStatus = "verified-positive" | "verified-negative";

export function isResolvedOutcomeStatus(status: VerifiedOutcomeStatus): status is ResolvedOutcomeStatus {
  return status === "verified-positive" || status === "verified-negative";
}

/**
 * Declared source of an outcome verification. Model agreement (including
 * HAL–SAL agreement), heuristic evidence-state labels, missing evidence, an
 * unresolved investigation and a prediction itself are not sources.
 */
export type OutcomeVerificationSource =
  | "independent-reproduction"
  | "authoritative-advisory"
  | "operator-verified-artifact"
  | "controlled-lab-oracle";

export const OUTCOME_VERIFICATION_SOURCES: readonly OutcomeVerificationSource[] = [
  "independent-reproduction",
  "authoritative-advisory",
  "operator-verified-artifact",
  "controlled-lab-oracle",
];

/**
 * Who established the outcome:
 *  - `operator-declared`        — asserted by an operator; structurally validated only;
 *  - `independently-established` — established by an independent verifier of the system.
 * Structural validation is never proof that an outcome is objectively correct.
 */
export type OutcomeVerificationKind = "operator-declared" | "independently-established";

/** Auditable correction: this outcome record replaces `previousOutcomeId` for the target. */
export interface OutcomeCorrection {
  readonly previousOutcomeId: OutcomeRecordId;
  readonly reason: string;
}

/**
 * Immutable, target-bound outcome record. A correction is a new record whose
 * `correction.previousOutcomeId` names the record it replaces; the replaced
 * record is retained unchanged.
 */
export interface VerifiedOutcomeRecord {
  readonly kind: "verified-outcome";
  readonly outcomeId: OutcomeRecordId;
  readonly missionId: MissionId;
  /** Knowledge-session run that recorded the outcome. */
  readonly runId: RunId;
  readonly domainId: string;
  readonly missionFamily: MissionFamily;
  readonly targetId: string;
  readonly outcomeStatus: VerifiedOutcomeStatus;
  readonly verificationSource: OutcomeVerificationSource;
  readonly verificationKind: OutcomeVerificationKind;
  /** How the outcome was checked (method, procedure or artifact consulted). */
  readonly verificationMethod: string;
  readonly verifiedBy: string;
  /** When the event was observed, when known. */
  readonly observedAt: IsoTimestamp | null;
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly notes: string;
  readonly limitations: readonly string[];
  readonly correction: OutcomeCorrection | null;
  readonly recordedAt: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Ledger record set, identities and semantic digests
// ---------------------------------------------------------------------------

export type KnowledgeLedgerRecord =
  | HypothesisRelationshipRecord
  | PredictionTargetRecord
  | PredictionRecord
  | VerifiedOutcomeRecord;

export type KnowledgeLedgerRecordKind = KnowledgeLedgerRecord["kind"];

export const KNOWLEDGE_LEDGER_RECORD_KINDS: readonly KnowledgeLedgerRecordKind[] = [
  "hypothesis-relationship",
  "prediction-target",
  "prediction-record",
  "verified-outcome",
];

export function isKnowledgeLedgerRecord(value: unknown): value is KnowledgeLedgerRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { kind?: unknown }).kind === "string" &&
    (KNOWLEDGE_LEDGER_RECORD_KINDS as readonly string[]).includes((value as { kind: string }).kind)
  );
}

export function getKnowledgeRecordId(record: KnowledgeLedgerRecord): string {
  switch (record.kind) {
    case "hypothesis-relationship":
      return record.relationshipId;
    case "prediction-target":
      return record.targetId;
    case "prediction-record":
      return record.predictionId;
    case "verified-outcome":
      return record.outcomeId;
  }
}

/** Target reference of a record, or null for records that are not target-bound. */
export function knowledgeRecordTargetId(record: KnowledgeLedgerRecord): string | null {
  switch (record.kind) {
    case "prediction-target":
      return record.targetId;
    case "prediction-record":
    case "verified-outcome":
      return record.targetId;
    default:
      return null;
  }
}

/**
 * Stable identity of a persistent hypothesis: mission, domain, question and
 * the proposition itself. Independent of the run that proposes it, so the same
 * proposition keeps its identity across assessment revisions and sessions;
 * a materially different proposition receives a different identity.
 */
export function derivePersistentHypothesisId(input: {
  readonly missionId: MissionId;
  readonly domainId: string;
  readonly questionId: string;
  readonly statement: string;
}): HypothesisId {
  return deriveStableId("hyp", [input.missionId, input.domainId, input.questionId, input.statement]);
}

/** Relationship identity: the directed pair and relation, independent of the recording run. */
export function deriveRelationshipId(input: {
  readonly missionId: MissionId;
  readonly fromHypothesisId: HypothesisId;
  readonly relation: HypothesisRelationKind;
  readonly toHypothesisId: HypothesisId;
}): string {
  return deriveStableId("hrel", [
    input.missionId,
    input.fromHypothesisId,
    input.relation,
    input.toHypothesisId,
  ]);
}

/** Target identity: the mission, question and verifiable event definition. */
export function derivePredictionTargetId(input: {
  readonly missionId: MissionId;
  readonly questionId: string;
  readonly eventDefinition: string;
}): string {
  return deriveStableId("tgt", [input.missionId, input.questionId, input.eventDefinition]);
}

/**
 * Fields that do not contribute to a ledger record's semantic identity: the
 * recording run, wall-clock time and the operator's supply timestamp. Who
 * supplied a record is semantic; when they typed it is not, so an identical
 * re-recording stays idempotent while any change in content is a new record
 * (predictions and outcomes) or a conflict (targets, relationships).
 */
const LEDGER_SEMANTIC_EXCLUDED_KEYS = ["runId", "recordedAt"] as const;

/** Copy of a record without the named keys and without the supply timestamp inside its attribution. */
function semanticCopy(value: unknown, keys: readonly string[]): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of keys) {
    delete copy[key];
  }
  const attribution = copy["attribution"];
  if (attribution !== null && typeof attribution === "object") {
    const stable = { ...(attribution as Record<string, unknown>) };
    delete stable["suppliedAt"];
    copy["attribution"] = stable;
  }
  return copy;
}

/** Content hash of a ledger record's semantic content (run and time excluded). */
export function knowledgeRecordSemanticDigest(record: KnowledgeLedgerRecord): Sha256Digest {
  return hashCanonicalValue(semanticCopy(record, LEDGER_SEMANTIC_EXCLUDED_KEYS));
}

function digestWithoutKeys(value: unknown, keys: readonly string[]): Sha256Digest {
  return hashCanonicalValue(semanticCopy(value, keys));
}

/**
 * Prediction identity: target and semantic content (probability, provenance,
 * model version, assumptions, available evidence and inputs, temporal
 * declaration). A changed prediction for the same target is a new record.
 */
export function derivePredictionId(
  record: Omit<PredictionRecord, "predictionId">,
): PredictionRecordId {
  const digest = digestWithoutKeys(record, ["kind", "missionId", "runId", "recordedAt"]);
  return deriveStableId("pred", [record.missionId, record.targetId, digest]);
}

/**
 * Outcome identity: target and semantic content, including the correction
 * link, so a corrected outcome is always a distinct record.
 */
export function deriveOutcomeId(record: Omit<VerifiedOutcomeRecord, "outcomeId">): OutcomeRecordId {
  const digest = digestWithoutKeys(record, ["kind", "missionId", "runId", "recordedAt"]);
  return deriveStableId("outc", [record.missionId, record.targetId, digest]);
}

// ---------------------------------------------------------------------------
// Effective outcome and evaluation eligibility (pure resolvers)
// ---------------------------------------------------------------------------

/**
 * Head of a target's correction chain: the outcome record that no later
 * record corrects. Write-time integrity guarantees at most one head; data
 * that nevertheless has several is reported as ambiguous and never scored.
 */
export function resolveEffectiveOutcome(
  outcomes: readonly VerifiedOutcomeRecord[],
  targetId: string,
): { readonly outcome: VerifiedOutcomeRecord | null; readonly ambiguous: boolean } {
  const corrected = new Set<string>();
  const forTarget = outcomes.filter((outcome) => outcome.targetId === targetId);
  for (const outcome of forTarget) {
    if (outcome.correction !== null) {
      corrected.add(outcome.correction.previousOutcomeId);
    }
  }
  const heads = forTarget.filter((outcome) => !corrected.has(outcome.outcomeId));
  if (heads.length === 0) {
    return { outcome: null, ambiguous: false };
  }
  if (heads.length > 1) {
    return { outcome: null, ambiguous: true };
  }
  return { outcome: heads[0] ?? null, ambiguous: false };
}

export type EvaluationEligibilityLabel = "eligible" | "excluded";

export interface EvaluationEligibility {
  readonly predictionId: PredictionRecordId;
  readonly targetId: string;
  readonly temporalIntegrity: PredictionTemporalMode;
  /** Scoring as prospective evidence of predictive performance. */
  readonly prospectiveEvaluation: EvaluationEligibilityLabel;
  /** Scoring as retrospective statistical research (never prospective evidence). */
  readonly retrospectiveEvaluation: EvaluationEligibilityLabel;
  readonly exclusionReasons: readonly string[];
  /** Outcome revision that any scoring must consume, when one is effective. */
  readonly effectiveOutcomeId: OutcomeRecordId | null;
  readonly effectiveOutcomeStatus: VerifiedOutcomeStatus | null;
  readonly experimental: boolean;
}

/** Exclusion reasons for prospective scoring; preserved for later statistical evaluation. */
export type EvaluationExclusionReason =
  | "retrospective-prediction"
  | "temporal-integrity-unknown"
  | "outcome-not-recorded"
  | "outcome-not-later-than-prediction"
  | "outcome-correction-ambiguous"
  | "outcome-unresolved"
  | "outcome-disputed"
  | "outcome-invalidated";

function timestampValue(value: IsoTimestamp): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

/**
 * Decides whether a prediction may be scored against a target's effective
 * outcome. Unresolved, disputed and invalidated outcomes never become labels;
 * retrospective or unknown temporal integrity excludes a prediction from
 * prospective evidence while leaving it available to retrospective research.
 */
export function resolveEvaluationEligibility(input: {
  readonly prediction: PredictionRecord;
  readonly outcomes: readonly VerifiedOutcomeRecord[];
}): EvaluationEligibility {
  const { prediction } = input;
  const { outcome, ambiguous } = resolveEffectiveOutcome(input.outcomes, prediction.targetId);
  const exclusionReasons: EvaluationExclusionReason[] = [];

  if (prediction.temporalIntegrity.mode === "retrospective") {
    exclusionReasons.push("retrospective-prediction");
  } else if (prediction.temporalIntegrity.mode === "unknown") {
    exclusionReasons.push("temporal-integrity-unknown");
  }

  if (ambiguous) {
    exclusionReasons.push("outcome-correction-ambiguous");
  } else if (outcome === null) {
    exclusionReasons.push("outcome-not-recorded");
  } else if (timestampValue(outcome.recordedAt) <= timestampValue(prediction.recordedAt)) {
    exclusionReasons.push("outcome-not-later-than-prediction");
  }

  let resolvedStatus: ResolvedOutcomeStatus | null = null;
  if (outcome !== null) {
    if (isResolvedOutcomeStatus(outcome.outcomeStatus)) {
      resolvedStatus = outcome.outcomeStatus;
    } else if (outcome.outcomeStatus === "unresolved") {
      exclusionReasons.push("outcome-unresolved");
    } else if (outcome.outcomeStatus === "disputed") {
      exclusionReasons.push("outcome-disputed");
    } else {
      exclusionReasons.push("outcome-invalidated");
    }
  }

  const prospectiveExcluded =
    exclusionReasons.length > 0 || resolvedStatus === null;
  const retrospectiveEligible = resolvedStatus !== null;

  return {
    predictionId: prediction.predictionId,
    targetId: prediction.targetId,
    temporalIntegrity: prediction.temporalIntegrity.mode,
    prospectiveEvaluation: prospectiveExcluded ? "excluded" : "eligible",
    retrospectiveEvaluation: retrospectiveEligible ? "eligible" : "excluded",
    exclusionReasons,
    effectiveOutcomeId: ambiguous ? null : (outcome?.outcomeId ?? null),
    effectiveOutcomeStatus: ambiguous ? null : (outcome?.outcomeStatus ?? null),
    experimental: prediction.calculationMode === "experimental",
  };
}

/** Label expected by the M3.2A loss operations for one outcome status. */
export type LossOutcomeLabel = "positive" | "negative" | "unresolved";

/**
 * Converts prediction/outcome pairs into items for `odyssey.loss.score-dataset`
 * (and the single-item loss operations). Unresolved, disputed and invalidated
 * outcomes map to `"unresolved"`, which those operations exclude and count;
 * they are never emitted as negatives.
 */
export function toLossDatasetItems(
  entries: readonly {
    readonly prediction: PredictionRecord;
    readonly eligibility: EvaluationEligibility;
  }[],
): { readonly prediction: number; readonly outcome: LossOutcomeLabel }[] {
  return entries.map(({ prediction, eligibility }) => ({
    prediction:
      prediction.uncertainty.probabilityAvailable && prediction.uncertainty.probability !== null
        ? prediction.uncertainty.probability
        : Number.NaN,
    outcome: lossOutcomeLabel(eligibility.effectiveOutcomeStatus),
  }));
}

function lossOutcomeLabel(status: VerifiedOutcomeStatus | null): LossOutcomeLabel {
  if (status === "verified-positive") return "positive";
  if (status === "verified-negative") return "negative";
  return "unresolved";
}
