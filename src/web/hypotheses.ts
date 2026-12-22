import { indexRevisions } from "../knowledge/mission-decisions.ts";
/**
 * ODYSSEY Cognition — Hypotheses and Learning read model (M3.2B).
 *
 * Projects persisted hypotheses, assessment revisions, hypothesis
 * relationships, prediction targets, prediction records and verified outcomes
 * of the inspected missions. Read-only: nothing here proposes, evaluates,
 * scores, trains or changes a record. Every value comes from a stored record
 * that passed CHANDRA validation; empty lists are reported as such, never
 * filled with demonstrations.
 */

import type {
  AlgorithmIdentity,
  AssessmentRevisionRecord,
  EvidenceState,
  HypothesisLifecycle,
  HypothesisRecord,
  HypothesisRelationKind,
  HypothesisRelationshipRecord,
  ObservationRecord,
  ParameterProvenanceKind,
  PredictionRecord,
  PredictionTargetRecord,
  PredictionTemporalMode,
  StatisticalModelVersionRef,
  UncertaintyRepresentation,
  VerifiedOutcomeRecord,
  VerifiedOutcomeStatus,
} from "../contracts/index.ts";
import {
  CERTAINTY_CLASSIFICATIONS,
  HYPOTHESIS_LIFECYCLES,
  HYPOTHESIS_RELATION_KINDS,
  MISSION_FAMILIES,
  OUTCOME_VERIFICATION_SOURCES,
  PREDICTION_TEMPORAL_MODES,
  VERIFIED_OUTCOME_STATUSES,
  resolveEffectiveOutcome,
  resolveEvaluationEligibility,
  type EvaluationEligibility,
} from "../contracts/index.ts";
import type { KnowledgeAction } from "../harness/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { collectMissionIds } from "./inspect.ts";

// ---------------------------------------------------------------------------
// Hypotheses
// ---------------------------------------------------------------------------

export type RecordedLifecycle = HypothesisLifecycle | "not-recorded";

export type ProbabilityInspection =
  | {
      readonly available: true;
      readonly value: number;
      readonly mode: "experimental" | "empirically-evaluated";
      readonly calibrated: boolean;
      readonly modelVersion: StatisticalModelVersionRef;
      readonly provenanceKind: ParameterProvenanceKind | null;
      readonly provenanceSource: string | null;
      readonly parameterProvenance: string;
      /** Stated for every probability: presence never implies verification or calibration. */
      readonly note: string;
    }
  | {
      readonly available: false;
      readonly mode: "qualitative" | "unavailable";
      readonly qualitativeLevel: string | null;
      readonly unavailableReason: string | null;
      readonly note: string;
    };

export interface ObservationSummary {
  readonly observationId: string;
  readonly propositionKey: string;
  readonly statement: string;
  readonly observedValue: unknown;
  readonly unit: string | null;
  readonly runId: string;
}

export interface HypothesisRevisionInspection {
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly previousRevisionId: string | null;
  readonly runId: string;
  readonly recordedAt: string;
  readonly lifecycle: RecordedLifecycle;
  readonly certainty: string;
  readonly evidenceState: EvidenceState;
  readonly supportingObservationIds: readonly string[];
  readonly contradictingObservationIds: readonly string[];
  readonly supportingEvidenceIds: readonly string[];
  readonly contradictingEvidenceIds: readonly string[];
  readonly heuristicEvaluationIds: readonly string[];
  readonly probability: ProbabilityInspection;
  readonly rationale: string;
  readonly limitations: readonly string[];
}

export interface HypothesisRelationshipInspection {
  readonly relationshipId: string;
  readonly relation: HypothesisRelationKind;
  readonly direction: "outgoing" | "incoming";
  readonly otherHypothesisId: string;
  /** Statement of the other hypothesis when it is persisted in the inspected scope, else null. */
  readonly otherStatement: string | null;
  readonly rationale: string;
  readonly recordedAt: string;
}

export interface HypothesisInspection {
  readonly hypothesisId: string;
  readonly missionId: string;
  readonly missionFamily: string | null;
  readonly domainId: string;
  readonly questionId: string;
  readonly statement: string;
  readonly domainLabel: string | null;
  /** Status stored on the hypothesis record at creation; lifecycle lives on assessment revisions. */
  readonly recordedStatus: string;
  readonly createdAt: string;
  readonly createdRunId: string;
  /** Lifecycle of the latest assessment revision; `not-recorded` when no revision states one. */
  readonly lifecycle: RecordedLifecycle;
  readonly lifecycleBasis: "latest-revision" | "no-revision";
  /** Evidence state of the latest revision, or of the hypothesis record before any revision. */
  readonly evidenceState: EvidenceState;
  readonly certainty: string | null;
  readonly probability: ProbabilityInspection;
  readonly assessmentCount: number;
  readonly currentRevisionId: string | null;
  /** Ascending by revision number. Immutable; a later revision never replaces an earlier one here. */
  readonly revisions: readonly HypothesisRevisionInspection[];
  readonly supporting: readonly ObservationSummary[];
  readonly contradicting: readonly ObservationSummary[];
  /** Observation ids cited by the latest revision that are not persisted in the inspected scope. */
  readonly unresolvedObservationIds: readonly string[];
  readonly relationships: readonly HypothesisRelationshipInspection[];
  readonly limitations: readonly string[];
}

// ---------------------------------------------------------------------------
// Predictions and outcomes
// ---------------------------------------------------------------------------

export interface PredictionTargetInspection {
  readonly targetId: string;
  readonly missionId: string;
  readonly missionFamily: string;
  readonly questionId: string;
  readonly domainId: string;
  readonly eventDefinition: string;
  readonly evaluationPopulation: string;
  readonly verificationCriteria: string;
  readonly temporalConditions: string;
  readonly hypothesisId: string | null;
  readonly hypothesisStatement: string | null;
  readonly limitations: readonly string[];
  readonly recordedAt: string;
  readonly runId: string;
  readonly predictionIds: readonly string[];
  /** Head of the outcome correction chain; null when none is recorded or the chain is ambiguous. */
  readonly outcome: OutcomeInspection | null;
  readonly outcomeAmbiguous: boolean;
}

export interface PredictionInspection {
  readonly predictionId: string;
  readonly targetId: string;
  readonly missionId: string;
  readonly missionFamily: string;
  readonly hypothesisId: string | null;
  readonly assessmentRevisionId: string | null;
  /** The original predicted probability. Immutable; later predictions get their own identity. */
  readonly probability: number;
  readonly calculationMode: PredictionRecord["calculationMode"];
  readonly experimental: boolean;
  readonly calibrated: boolean;
  readonly algorithm: AlgorithmIdentity | null;
  readonly modelVersion: StatisticalModelVersionRef | null;
  readonly provenanceKind: ParameterProvenanceKind | null;
  readonly provenanceSource: string | null;
  readonly parameterProvenance: string | null;
  readonly assumptions: readonly string[];
  /** Evidence available when the prediction was recorded. */
  readonly evidenceAvailableIds: readonly string[];
  readonly inputRefs: readonly { readonly nodeKind: string; readonly nodeId: string; readonly relation: string }[];
  readonly temporalIntegrity: { readonly mode: PredictionRecord["temporalIntegrity"]["mode"]; readonly basis: string };
  readonly recordedAt: string;
  readonly runId: string;
  readonly eligibility: EvaluationEligibility;
}

export interface OutcomeInspection {
  readonly outcomeId: string;
  readonly targetId: string;
  readonly missionId: string;
  readonly outcomeStatus: VerifiedOutcomeRecord["outcomeStatus"];
  readonly verificationSource: VerifiedOutcomeRecord["verificationSource"];
  readonly verificationKind: VerifiedOutcomeRecord["verificationKind"];
  readonly verificationMethod: string;
  readonly verifiedBy: string;
  readonly observedAt: string | null;
  readonly recordedAt: string;
  readonly runId: string;
  readonly evidenceIds: readonly string[];
  readonly notes: string;
  readonly limitations: readonly string[];
  readonly correction: { readonly previousOutcomeId: string; readonly reason: string } | null;
  /** Outcome that corrects this one, when any. */
  readonly correctedBy: string | null;
  /** True when this record is the head of its target's correction chain. */
  readonly effective: boolean;
}

// ---------------------------------------------------------------------------
// Workspace model
// ---------------------------------------------------------------------------

/** Stored evidence a knowledge session may select; the raw content is never projected here. */
export interface EvidenceOption {
  readonly evidenceId: string;
  /** Run that first ingested the record. */
  readonly runId: string;
  readonly artifactKind: string;
  readonly contentHash: string;
  readonly byteLength: number;
}

export interface HypothesisMissionSummary {
  readonly missionId: string;
  readonly missionFamily: string | null;
  readonly hypotheses: number;
  readonly revisions: number;
  readonly relationships: number;
  readonly targets: number;
  readonly predictions: number;
  readonly outcomes: number;
  readonly evidence: readonly EvidenceOption[];
}

export interface LearningInspection {
  readonly persistentPredictionInfrastructure: "implemented";
  /** The single-mission report adds stricter timing checks to ledger eligibility. */
  readonly evaluationEligibilityInspection: "implemented";
  /** Labels of the statistical worker components that do not exist in this milestone. */
  readonly notImplemented: readonly string[];
  /** Prospective scoring permitted: recorded prospectively and resolved by a later verified outcome. */
  readonly prospectiveEligiblePredictions: number;
  /** Excluded from prospective scoring; each prediction lists its exclusion reasons. */
  readonly prospectiveExcludedPredictions: number;
  /** Usable for clearly labelled retrospective research: a resolved effective outcome exists (any temporal mode). */
  readonly retrospectivelyEligiblePredictions: number;
  /** Usable for neither: no resolved effective outcome (none recorded, unresolved, disputed, invalidated or ambiguous). */
  readonly excludedPredictions: number;
  readonly note: string;
}

export interface HypothesesInspection {
  readonly focusMissionId: string | null;
  readonly missionScope: readonly string[];
  readonly missions: readonly HypothesisMissionSummary[];
  readonly hypotheses: readonly HypothesisInspection[];
  readonly targets: readonly PredictionTargetInspection[];
  readonly predictions: readonly PredictionInspection[];
  /** Ascending by recording time; includes superseded outcome records. */
  readonly outcomes: readonly OutcomeInspection[];
  readonly counts: {
    readonly hypotheses: number;
    readonly revisions: number;
    readonly relationships: number;
    readonly targets: number;
    readonly predictions: number;
    readonly outcomes: number;
  };
  readonly learning: LearningInspection;
  /** The enumerations the authorized knowledge workflow accepts; the entry form renders from them. */
  readonly entry: KnowledgeEntryCatalogue;
  /** Empty-state notes; non-empty only when the inspected scope holds no relevant records. */
  readonly emptyStateNotes: readonly string[];
  readonly limitations: readonly string[];
}

export interface KnowledgeRecordType {
  readonly id: KnowledgeAction["type"];
  readonly label: string;
  /** Targets, predictions and outcomes require a known mission family. */
  readonly requiresMissionFamily: boolean;
}

export interface KnowledgeEntryCatalogue {
  readonly recordTypes: readonly KnowledgeRecordType[];
  readonly missionFamilies: readonly string[];
  readonly lifecycles: readonly HypothesisLifecycle[];
  readonly certainties: readonly string[];
  readonly relationKinds: readonly HypothesisRelationKind[];
  readonly temporalModes: readonly PredictionTemporalMode[];
  readonly outcomeStatuses: readonly VerifiedOutcomeStatus[];
  readonly verificationSources: readonly string[];
  readonly note: string;
}

const ENTRY_CATALOGUE: KnowledgeEntryCatalogue = {
  recordTypes: [
    { id: "hypothesis", label: "Hypothesis", requiresMissionFamily: false },
    { id: "assessment", label: "Assessment revision", requiresMissionFamily: false },
    { id: "relationship", label: "Hypothesis relationship", requiresMissionFamily: false },
    { id: "target", label: "Prediction target", requiresMissionFamily: true },
    { id: "prediction", label: "Prediction", requiresMissionFamily: true },
    { id: "outcome", label: "Verified outcome", requiresMissionFamily: true },
  ],
  missionFamilies: [...MISSION_FAMILIES],
  lifecycles: [...HYPOTHESIS_LIFECYCLES],
  certainties: [...CERTAINTY_CLASSIFICATIONS],
  relationKinds: [...HYPOTHESIS_RELATION_KINDS],
  temporalModes: [...PREDICTION_TEMPORAL_MODES],
  outcomeStatuses: [...VERIFIED_OUTCOME_STATUSES],
  verificationSources: [...OUTCOME_VERIFICATION_SOURCES],
  note:
    "One action per submission. The server builds the typed records, CHANDRA validates them and MONOLITH persists them atomically in a knowledge session run; a rejected submission stores no record and leaves a denied audit.",
};

const HYPOTHESIS_LIMITATIONS: readonly string[] = [
  "Hypotheses, revisions, relationships, targets, predictions and outcomes are persisted only when an operator enters them through the authorized knowledge workflow after CHANDRA validation; no mission run produces them automatically.",
  "A reviewed lifecycle does not establish truth, and a retired lifecycle does not establish falsity. Evidence states are four-valued qualitative states, not probabilities.",
  "Probabilities shown here, when present, are operator-supplied experimental judgments: uncalibrated, not learned and not evidence of predictive performance.",
  "Outcomes are operator-declared verifications in this build. Structural validation of an outcome record is not proof that the outcome is objectively correct.",
  "Prospective evaluation requires a prediction recorded before its outcome was verified. A timestamp alone does not establish the absence of data leakage: temporal integrity rests on the declared basis, and a record of unknown integrity is never presented as prospective evidence of predictive performance.",
  "Learning computes scores on refresh. A reviewed calibration changes only the comparison. No model is trained or promoted.",
];

const LEARNING_NOTE =
  "Select one mission to score forecasts, inspect exclusions and compare calibration. Recorded probabilities stay immutable.";

function probabilityOf(uncertainty: UncertaintyRepresentation): ProbabilityInspection {
  if (uncertainty.mode === "experimental" || uncertainty.mode === "empirically-evaluated") {
    const note = uncertainty.calibrated
      ? "Empirically evaluated probability. Calibration of this kind is refused by the M3.2B knowledge workflow; such a record cannot be produced in this build."
      : "Operator-supplied experimental probability: uncalibrated, not learned and not evidence of predictive performance.";
    return {
      available: true,
      value: uncertainty.probability,
      mode: uncertainty.mode,
      calibrated: uncertainty.calibrated,
      modelVersion: uncertainty.modelVersion,
      provenanceKind: uncertainty.provenance === undefined ? null : uncertainty.provenance.kind,
      provenanceSource: uncertainty.provenance === undefined ? null : uncertainty.provenance.source,
      parameterProvenance: uncertainty.parameterProvenance,
      note,
    };
  }
  return {
    available: false,
    mode: uncertainty.mode,
    qualitativeLevel: uncertainty.mode === "qualitative" ? uncertainty.qualitativeLevel : null,
    unavailableReason: uncertainty.mode === "qualitative" ? uncertainty.unavailableReason : uncertainty.reason,
    note:
      uncertainty.mode === "qualitative"
        ? "No numerical probability is available for this assessment; a qualitative certainty classification is recorded instead."
        : "No probability is available: the computation is unavailable.",
  };
}

function revisionInspection(revision: AssessmentRevisionRecord): HypothesisRevisionInspection {
  return {
    revisionId: revision.revisionId,
    revisionNumber: revision.revisionNumber,
    previousRevisionId: revision.previousRevisionId,
    runId: revision.runId,
    recordedAt: revision.recordedAt,
    lifecycle: revision.lifecycle ?? "not-recorded",
    certainty: revision.certainty,
    evidenceState: revision.evidenceState,
    supportingObservationIds: [...revision.supportingObservationIds],
    contradictingObservationIds: [...revision.contradictingObservationIds],
    supportingEvidenceIds: (revision.supportingEvidenceRefs ?? []).map((ref) => ref.evidenceId),
    contradictingEvidenceIds: (revision.contradictingEvidenceRefs ?? []).map((ref) => ref.evidenceId),
    heuristicEvaluationIds: [...revision.heuristicEvaluationIds],
    probability: probabilityOf(revision.uncertainty),
    rationale: revision.rationale,
    limitations: [...revision.limitations],
  };
}

function observationSummary(observation: ObservationRecord): ObservationSummary {
  return {
    observationId: observation.observationId,
    propositionKey: observation.propositionKey,
    statement: observation.statement,
    observedValue: observation.observedValue,
    unit: observation.unit,
    runId: observation.runId,
  };
}

function toOutcomeInspection(
  outcome: VerifiedOutcomeRecord,
  effectiveOutcomeId: string | null,
  correctedBy: Map<string, string>,
): OutcomeInspection {
  return {
    outcomeId: outcome.outcomeId,
    targetId: outcome.targetId,
    missionId: outcome.missionId,
    outcomeStatus: outcome.outcomeStatus,
    verificationSource: outcome.verificationSource,
    verificationKind: outcome.verificationKind,
    verificationMethod: outcome.verificationMethod,
    verifiedBy: outcome.verifiedBy,
    observedAt: outcome.observedAt,
    recordedAt: outcome.recordedAt,
    runId: outcome.runId,
    evidenceIds: outcome.evidenceRefs.map((ref) => ref.evidenceId),
    notes: outcome.notes,
    limitations: [...outcome.limitations],
    correction: outcome.correction === null ? null : { ...outcome.correction },
    correctedBy: correctedBy.get(outcome.outcomeId) ?? null,
    effective: outcome.outcomeId === effectiveOutcomeId,
  };
}

export function buildHypothesisInspection(
  store: MonolithStore,
  focusMissionId: string | null,
): HypothesesInspection {
  const missionIds = collectMissionIds(store, focusMissionId);
  const missions: HypothesisMissionSummary[] = [];
  const hypotheses: HypothesisInspection[] = [];
  const targets: PredictionTargetInspection[] = [];
  const predictions: PredictionInspection[] = [];
  const outcomes: OutcomeInspection[] = [];
  let relationshipCount = 0;

  for (const missionId of missionIds) {
    const mission = store.getMission(missionId);
    const missionFamily = mission?.missionFamily ?? null;
    const records = store.listReasoningRecords(missionId);
    const hypothesisRecords = records.filter((record): record is HypothesisRecord => record.kind === "hypothesis");
    const revisions = records.filter(
      (record): record is AssessmentRevisionRecord => record.kind === "assessment-revision",
    );
    const observations = new Map<string, ObservationRecord>();
    for (const record of records) {
      if (record.kind === "observation") observations.set(record.observationId, record);
    }
    const ledger = store.listKnowledgeRecords(missionId);
    const relationships = ledger.filter(
      (record): record is HypothesisRelationshipRecord => record.kind === "hypothesis-relationship",
    );
    const targetRecords = ledger.filter(
      (record): record is PredictionTargetRecord => record.kind === "prediction-target",
    );
    const predictionRecords = ledger.filter(
      (record): record is PredictionRecord => record.kind === "prediction-record",
    );
    const outcomeRecords = ledger.filter(
      (record): record is VerifiedOutcomeRecord => record.kind === "verified-outcome",
    );
    relationshipCount += relationships.length;

    const statements = new Map(hypothesisRecords.map((record) => [record.hypothesisId, record.statement]));
    const revisionsByHypothesis = indexRevisions(revisions);
    for (const hypothesis of hypothesisRecords) {
      const history = revisionsByHypothesis.get(hypothesis.hypothesisId) ?? [];
      const head = history[history.length - 1] ?? null;
      const evidenceState = head?.evidenceState ?? hypothesis.evidenceState;
      const citedSupport = head?.supportingObservationIds ?? [];
      const citedContradiction = head?.contradictingObservationIds ?? [];
      const unresolved = [...citedSupport, ...citedContradiction].filter((id) => !observations.has(id));
      hypotheses.push({
        hypothesisId: hypothesis.hypothesisId,
        missionId: hypothesis.missionId,
        missionFamily: hypothesis.missionFamily ?? missionFamily,
        domainId: hypothesis.domainId,
        questionId: hypothesis.questionId,
        statement: hypothesis.statement,
        domainLabel: hypothesis.domainLabel,
        recordedStatus: hypothesis.status,
        createdAt: hypothesis.createdAt,
        createdRunId: hypothesis.runId,
        lifecycle: head?.lifecycle ?? "not-recorded",
        lifecycleBasis: head === null ? "no-revision" : "latest-revision",
        evidenceState,
        certainty: head?.certainty ?? null,
        probability: probabilityOf(head?.uncertainty ?? hypothesis.uncertainty),
        assessmentCount: history.length,
        currentRevisionId: head?.revisionId ?? null,
        revisions: history.map(revisionInspection),
        supporting: citedSupport
          .map((id) => observations.get(id))
          .filter((observation): observation is ObservationRecord => observation !== undefined)
          .map(observationSummary),
        contradicting: citedContradiction
          .map((id) => observations.get(id))
          .filter((observation): observation is ObservationRecord => observation !== undefined)
          .map(observationSummary),
        unresolvedObservationIds: unresolved,
        relationships: relationships
          .filter(
            (relationship) =>
              relationship.fromHypothesisId === hypothesis.hypothesisId ||
              relationship.toHypothesisId === hypothesis.hypothesisId,
          )
          .map((relationship) => {
            const outgoing = relationship.fromHypothesisId === hypothesis.hypothesisId;
            const otherHypothesisId = outgoing ? relationship.toHypothesisId : relationship.fromHypothesisId;
            return {
              relationshipId: relationship.relationshipId,
              relation: relationship.relation,
              direction: outgoing ? ("outgoing" as const) : ("incoming" as const),
              otherHypothesisId,
              otherStatement: statements.get(otherHypothesisId) ?? null,
              rationale: relationship.rationale,
              recordedAt: relationship.recordedAt,
            };
          }),
        limitations: [...(head?.limitations ?? hypothesis.limitations)],
      });
    }

    const correctedBy = new Map<string, string>();
    for (const outcome of outcomeRecords) {
      if (outcome.correction !== null) correctedBy.set(outcome.correction.previousOutcomeId, outcome.outcomeId);
    }
    const outcomeInspections = outcomeRecords.map((outcome) =>
      toOutcomeInspection(outcome, null, correctedBy),
    );

    for (const target of targetRecords) {
      const effective = resolveEffectiveOutcome(outcomeRecords, target.targetId);
      const targetOutcomes = outcomeRecords.filter((outcome) => outcome.targetId === target.targetId);
      const targetPredictions = predictionRecords.filter((prediction) => prediction.targetId === target.targetId);
      for (const outcome of targetOutcomes) {
        const index = outcomeInspections.findIndex((item) => item.outcomeId === outcome.outcomeId);
        const current = index >= 0 ? outcomeInspections[index] : undefined;
        if (current !== undefined) {
          outcomeInspections[index] = { ...current, effective: outcome.outcomeId === effective.outcome?.outcomeId };
        }
      }
      targets.push({
        targetId: target.targetId,
        missionId: target.missionId,
        missionFamily: target.missionFamily,
        questionId: target.questionId,
        domainId: target.domainId,
        eventDefinition: target.eventDefinition,
        evaluationPopulation: target.evaluationPopulation,
        verificationCriteria: target.verificationCriteria,
        temporalConditions: target.temporalConditions,
        hypothesisId: target.hypothesisId,
        hypothesisStatement: target.hypothesisId === null ? null : (statements.get(target.hypothesisId) ?? null),
        limitations: [...target.limitations],
        recordedAt: target.recordedAt,
        runId: target.runId,
        predictionIds: targetPredictions.map((prediction) => prediction.predictionId),
        outcome: effective.ambiguous ? null : effective.outcome === null
          ? null
          : toOutcomeInspection(
              effective.outcome,
              effective.outcome.outcomeId,
              correctedBy,
            ),
        outcomeAmbiguous: effective.ambiguous,
      });
    }

    for (const prediction of predictionRecords) {
      const uncertainty = prediction.uncertainty;
      const probabilistic = uncertainty.mode === "experimental" || uncertainty.mode === "empirically-evaluated";
      const provenance = probabilistic ? (uncertainty.provenance ?? null) : null;
      predictions.push({
        predictionId: prediction.predictionId,
        targetId: prediction.targetId,
        missionId: prediction.missionId,
        missionFamily: prediction.missionFamily,
        hypothesisId: prediction.hypothesisId,
        assessmentRevisionId: prediction.assessmentRevisionId,
        probability: probabilistic ? uncertainty.probability : Number.NaN,
        calculationMode: prediction.calculationMode,
        experimental: prediction.calculationMode === "experimental",
        calibrated: probabilistic ? uncertainty.calibrated : false,
        algorithm: prediction.algorithm,
        modelVersion: prediction.modelVersion,
        provenanceKind: provenance?.kind ?? null,
        provenanceSource: provenance?.source ?? null,
        parameterProvenance: probabilistic ? uncertainty.parameterProvenance : null,
        assumptions: [...prediction.assumptions],
        evidenceAvailableIds: prediction.evidenceRefs.map((ref) => ref.evidenceId),
        inputRefs: prediction.inputRefs.map((ref) => ({ nodeKind: ref.nodeKind, nodeId: ref.nodeId, relation: ref.relation })),
        temporalIntegrity: { mode: prediction.temporalIntegrity.mode, basis: prediction.temporalIntegrity.basis },
        recordedAt: prediction.recordedAt,
        runId: prediction.runId,
        eligibility: resolveEvaluationEligibility({ prediction, outcomes: outcomeRecords }),
      });
    }

    outcomes.push(...outcomeInspections);

    missions.push({
      missionId,
      missionFamily,
      hypotheses: hypothesisRecords.length,
      revisions: revisions.length,
      relationships: relationships.length,
      targets: targetRecords.length,
      predictions: predictionRecords.length,
      outcomes: outcomeRecords.length,
      evidence: store.listEvidence(missionId).map((record) => ({
        evidenceId: record.evidenceId,
        runId: record.runId,
        artifactKind: record.artifactKind,
        contentHash: record.contentHash,
        byteLength: record.byteLength,
      })),
    });
  }

  outcomes.sort((a, b) => timestampValue(a.recordedAt) - timestampValue(b.recordedAt));

  const eligibleProspective = predictions.filter((item) => item.eligibility.prospectiveEvaluation === "eligible").length;
  const eligibleRetrospective = predictions.filter((item) => item.eligibility.retrospectiveEvaluation === "eligible").length;
  const emptyStateNotes: string[] = [];
  if (missions.length === 0) {
    emptyStateNotes.push("No mission exists in this database, so no hypothesis, prediction or outcome record can exist.");
  } else {
    if (hypotheses.length === 0) {
      emptyStateNotes.push(
        "No hypothesis is persisted in the inspected scope. Hypotheses appear here only after an operator records them through the knowledge workflow; none are generated automatically.",
      );
    }
    if (targets.length === 0) {
      emptyStateNotes.push("No prediction target is persisted in the inspected scope.");
    }
    if (predictions.length === 0) {
      emptyStateNotes.push(
        "No prediction is persisted in the inspected scope. Odyssey produces no prediction by itself; there is no prediction history to show.",
      );
    }
    if (outcomes.length === 0) {
      emptyStateNotes.push("No verified outcome is persisted in the inspected scope, so nothing can be scored.");
    }
  }

  return {
    focusMissionId,
    missionScope: [...missionIds],
    missions,
    hypotheses,
    targets,
    predictions,
    outcomes,
    counts: {
      hypotheses: hypotheses.length,
      revisions: missions.reduce((total, mission) => total + mission.revisions, 0),
      relationships: relationshipCount,
      targets: targets.length,
      predictions: predictions.length,
      outcomes: outcomes.length,
    },
    learning: {
      persistentPredictionInfrastructure: "implemented",
      evaluationEligibilityInspection: "implemented",
      notImplemented: ["statistical-training", "model-promotion"],
      prospectiveEligiblePredictions: eligibleProspective,
      prospectiveExcludedPredictions: predictions.length - eligibleProspective,
      retrospectivelyEligiblePredictions: eligibleRetrospective,
      excludedPredictions: predictions.length - eligibleRetrospective,
      note: LEARNING_NOTE,
    },
    entry: ENTRY_CATALOGUE,
    emptyStateNotes,
    limitations: HYPOTHESIS_LIMITATIONS,
  };
}

function timestampValue(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}
