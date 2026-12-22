/**
 * Structural validation and cross-record integrity for the persistent
 * knowledge ledger (M3.2B).
 *
 * Two layers, mirroring the foundational reasoning records:
 *  - structural validators for one ledger record (shape, enumerations,
 *    probability/provenance consistency, evidence references);
 *  - `validateKnowledgeLedgerIntegrity`, pure cross-record integrity for a
 *    batch written by one knowledge-session run against a caller-supplied
 *    index of persisted reasoning nodes, evidence nodes and ledger records.
 *
 * Guarantees inside one mission:
 *  - every reference resolves to a known node or record of a permitted kind;
 *  - cross-mission references and unauthorized cross-run references are rejected;
 *  - identities are content-addressed: an identical re-recording is idempotent
 *    and a different content under the same identity is a conflict, so nothing
 *    is ever silently overwritten;
 *  - an outcome correction extends the current head of its target and
 *    correction chains are acyclic;
 *  - a prediction may declare itself prospective only while no outcome for its
 *    target exists; later outcomes never rewrite the prediction.
 *
 * Pure value validation only: no filesystem, database or network access.
 */

import {
  HYPOTHESIS_RELATION_KINDS,
  OUTCOME_VERIFICATION_SOURCES,
  PREDICTION_TEMPORAL_MODES,
  VERIFIED_OUTCOME_STATUSES,
  getKnowledgeRecordId,
  isKnowledgeLedgerRecord,
  knowledgeRecordSemanticDigest,
  knowledgeRecordTargetId,
  type HypothesisRelationshipRecord,
  type KnowledgeLedgerRecord,
  type KnowledgeLedgerRecordKind,
  type OutcomeVerificationKind,
  type PredictionCalculationMode,
  type PredictionRecord,
  type PredictionTargetRecord,
  type VerifiedOutcomeRecord,
} from "./knowledge.ts";
import type { ReasoningNodeKind, StatisticalCohortScope } from "./reasoning.ts";
import {
  isNonEmptyString,
  isStringArray,
  isValidMissionFamily,
  validateAlgorithmIdentity,
  validateEvidenceRefs,
  validateObservationAttribution,
  validateStatisticalModelVersionRef,
  validateUncertaintyRepresentation,
  type ContractValidationResult,
  type EvidenceScopeValidationOptions,
} from "./reasoning-validation.ts";
import type {
  EvidenceNodeIndexEntry,
  ReasoningRecordNodeIndexEntry,
  ReasoningNodeIndexEntry,
} from "./reasoning-integrity.ts";
import type { EvidenceId, MissionId, RunId, Sha256Digest, ValidationIssue } from "./types.ts";

export type KnowledgeRecordValidationOptions = EvidenceScopeValidationOptions;

const ALGORITHM_CATEGORIES: readonly string[] = [
  "measurement",
  "normalizer",
  "heuristic",
  "symbolic",
  "probabilistic",
  "calibration",
  "graph",
  "automata",
  "other",
];

const PREDICTION_CALCULATION_MODES: readonly PredictionCalculationMode[] = [
  "experimental",
  "empirically-evaluated",
];

const OUTCOME_VERIFICATION_KINDS: readonly OutcomeVerificationKind[] = [
  "operator-declared",
  "independently-established",
];

/** Reasoning inputs a prediction may name as available at prediction time. */
const PREDICTION_INPUT_NODE_KINDS: readonly ReasoningNodeKind[] = [
  "observation",
  "feature",
  "heuristic-evaluation",
  "reasoning-result",
  "hypothesis",
  "assessment-revision",
];

function toResult(issues: readonly ValidationIssue[]): ContractValidationResult {
  return { valid: issues.length === 0, issues };
}

function pushIssue(
  issues: ValidationIssue[],
  code: string,
  message: string,
  extra: { readonly evidenceId?: EvidenceId } = {},
): void {
  issues.push({ code, message, ...extra });
}

function evidenceOptions(
  record: { readonly missionId: MissionId },
  options: KnowledgeRecordValidationOptions | undefined,
): EvidenceScopeValidationOptions | undefined {
  return options ? { ...options, missionId: options.missionId ?? record.missionId } : undefined;
}

// ---------------------------------------------------------------------------
// Structural validators (one record)
// ---------------------------------------------------------------------------

/** Validate a directed relationship between two hypotheses of one mission. */
export function validateHypothesisRelationshipRecord(
  record: HypothesisRelationshipRecord,
  _options?: KnowledgeRecordValidationOptions,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (record.kind !== "hypothesis-relationship") {
    pushIssue(issues, "invalid-record-kind", 'HypothesisRelationshipRecord.kind must be "hypothesis-relationship".');
  }
  if (
    !isNonEmptyString(record.relationshipId) ||
    !isNonEmptyString(record.missionId) ||
    !isNonEmptyString(record.runId) ||
    !isNonEmptyString(record.domainId) ||
    !isNonEmptyString(record.fromHypothesisId) ||
    !isNonEmptyString(record.toHypothesisId) ||
    !isNonEmptyString(record.rationale) ||
    !isNonEmptyString(record.recordedAt)
  ) {
    pushIssue(
      issues,
      "invalid-hypothesis-relationship-fields",
      "HypothesisRelationshipRecord requires non-empty identifiers, rationale and recordedAt.",
    );
  }
  if (!HYPOTHESIS_RELATION_KINDS.includes(record.relation)) {
    pushIssue(
      issues,
      "invalid-hypothesis-relation",
      `Invalid hypothesis relation "${String(record.relation)}".`,
    );
  }
  if (record.fromHypothesisId === record.toHypothesisId) {
    pushIssue(
      issues,
      "self-relationship",
      "A hypothesis relationship must relate two distinct hypotheses.",
    );
  }
  issues.push(...validateObservationAttribution(record.attribution).issues);

  return toResult(issues);
}

/** Validate a persistent, independently verifiable prediction target. */
export function validatePredictionTargetRecord(
  record: PredictionTargetRecord,
  _options?: KnowledgeRecordValidationOptions,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (record.kind !== "prediction-target") {
    pushIssue(issues, "invalid-record-kind", 'PredictionTargetRecord.kind must be "prediction-target".');
  }
  if (
    !isNonEmptyString(record.targetId) ||
    !isNonEmptyString(record.missionId) ||
    !isNonEmptyString(record.runId) ||
    !isNonEmptyString(record.domainId) ||
    !isNonEmptyString(record.questionId) ||
    !isNonEmptyString(record.eventDefinition) ||
    !isNonEmptyString(record.evaluationPopulation) ||
    !isNonEmptyString(record.verificationCriteria) ||
    !isNonEmptyString(record.temporalConditions) ||
    (record.hypothesisId !== null && !isNonEmptyString(record.hypothesisId)) ||
    !isNonEmptyString(record.recordedAt)
  ) {
    pushIssue(
      issues,
      "invalid-prediction-target-fields",
      "PredictionTargetRecord requires non-empty identifiers, questionId, eventDefinition, evaluationPopulation, verificationCriteria, temporalConditions and recordedAt.",
    );
  }
  if (!isValidMissionFamily(record.missionFamily)) {
    pushIssue(issues, "invalid-mission-family", `Invalid missionFamily "${String(record.missionFamily)}".`);
  }
  if (!isStringArray(record.limitations)) {
    pushIssue(issues, "invalid-limitations", "PredictionTargetRecord.limitations must be an array of strings.");
  }
  issues.push(...validateObservationAttribution(record.attribution).issues);

  return toResult(issues);
}

/**
 * Validate an immutable prediction. The predicted probability must be present
 * and in [0, 1], its calculation mode must match the uncertainty
 * representation, and the declared temporal integrity must name a basis.
 */
export function validatePredictionRecord(
  record: PredictionRecord,
  options?: KnowledgeRecordValidationOptions,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (record.kind !== "prediction-record") {
    pushIssue(issues, "invalid-record-kind", 'PredictionRecord.kind must be "prediction-record".');
  }
  if (
    !isNonEmptyString(record.predictionId) ||
    !isNonEmptyString(record.missionId) ||
    !isNonEmptyString(record.runId) ||
    !isNonEmptyString(record.domainId) ||
    !isNonEmptyString(record.targetId) ||
    (record.hypothesisId !== null && !isNonEmptyString(record.hypothesisId)) ||
    (record.assessmentRevisionId !== null && !isNonEmptyString(record.assessmentRevisionId)) ||
    !isNonEmptyString(record.recordedAt)
  ) {
    pushIssue(
      issues,
      "invalid-prediction-fields",
      "PredictionRecord requires non-empty identifiers, targetId and recordedAt.",
    );
  }
  if (!isValidMissionFamily(record.missionFamily)) {
    pushIssue(issues, "invalid-mission-family", `Invalid missionFamily "${String(record.missionFamily)}".`);
  }
  if (!PREDICTION_CALCULATION_MODES.includes(record.calculationMode)) {
    pushIssue(
      issues,
      "invalid-calculation-mode",
      `Invalid prediction calculationMode "${String(record.calculationMode)}".`,
    );
  }

  const uncertainty = record.uncertainty as { readonly mode?: unknown } | null;
  if (!uncertainty || typeof uncertainty !== "object") {
    pushIssue(issues, "invalid-uncertainty", "PredictionRecord.uncertainty must be an uncertainty representation.");
  } else {
    if (record.calculationMode !== uncertainty.mode) {
      pushIssue(
        issues,
        "calculation-mode-mismatch",
        `PredictionRecord.calculationMode "${record.calculationMode}" must equal uncertainty.mode "${String(uncertainty.mode)}".`,
      );
    }
    issues.push(...validateUncertaintyRepresentation(record.uncertainty).issues);
    if (
      record.uncertainty.probabilityAvailable !== true ||
      typeof record.uncertainty.probability !== "number" ||
      !Number.isFinite(record.uncertainty.probability) ||
      record.uncertainty.probability < 0 ||
      record.uncertainty.probability > 1
    ) {
      pushIssue(
        issues,
        "prediction-without-probability",
        "A prediction record must carry an explicit probability in [0, 1]; unsupported propositions are not predictions.",
      );
    }
    if (uncertainty.mode === "experimental" || uncertainty.mode === "empirically-evaluated") {
      const uncertaintyModel = (record.uncertainty as { readonly modelVersion?: unknown }).modelVersion;
      if (record.modelVersion === null) {
        pushIssue(
          issues,
          "model-version-mismatch",
          "A probabilistic prediction must name its statistical model version.",
        );
      } else if (
        typeof uncertaintyModel === "object" &&
        uncertaintyModel !== null &&
        JSON.stringify(uncertaintyModel) !== JSON.stringify(record.modelVersion)
      ) {
        pushIssue(
          issues,
          "model-version-mismatch",
          "PredictionRecord.modelVersion must equal the model version carried by its uncertainty representation.",
        );
      }
    }
  }
  if (record.algorithm !== null) {
    validateAlgorithmIdentity(record.algorithm, "algorithm", issues);
    if (!ALGORITHM_CATEGORIES.includes(record.algorithm.category)) {
      pushIssue(
        issues,
        "invalid-algorithm-identity",
        `Invalid algorithm category "${String(record.algorithm.category)}".`,
      );
    }
  }
  if (record.modelVersion !== null) {
    validateStatisticalModelVersionRef(record.modelVersion, issues);
  }
  if (record.cohort !== null) {
    validateCohort(record.cohort, issues);
    const uncertaintyCohort = (record.uncertainty as { readonly cohort?: unknown }).cohort;
    if (
      record.calculationMode === "empirically-evaluated" &&
      JSON.stringify(uncertaintyCohort) !== JSON.stringify(record.cohort)
    ) {
      pushIssue(
        issues,
        "cohort-mismatch",
        "An empirically evaluated prediction must carry the cohort of its uncertainty representation.",
      );
    }
  }
  if (!isStringArray(record.assumptions)) {
    pushIssue(issues, "invalid-assumptions", "PredictionRecord.assumptions must be an array of strings.");
  }
  validateEvidenceRefs(record.evidenceRefs, evidenceOptions(record, options), issues);

  for (const ref of record.inputRefs as readonly { readonly nodeKind?: unknown; readonly nodeId?: unknown; readonly relation?: unknown }[]) {
    if (
      !PREDICTION_INPUT_NODE_KINDS.includes(ref.nodeKind as ReasoningNodeKind) ||
      !isNonEmptyString(ref.nodeId) ||
      ref.relation !== "derived-from"
    ) {
      pushIssue(
        issues,
        "invalid-prediction-input-ref",
        `Prediction inputRefs must name a reasoning record (observation, feature, heuristic-evaluation, reasoning-result, hypothesis, assessment-revision) with relation "derived-from"; got ${String(ref.nodeKind)}:${String(ref.nodeId)} (${String(ref.relation)}).`,
      );
    }
  }

  const temporal = record.temporalIntegrity as { readonly mode?: unknown; readonly basis?: unknown } | null;
  if (
    !temporal ||
    !PREDICTION_TEMPORAL_MODES.includes(temporal.mode as PredictionRecord["temporalIntegrity"]["mode"]) ||
    !isNonEmptyString(temporal.basis)
  ) {
    pushIssue(
      issues,
      "invalid-temporal-integrity",
      "PredictionRecord.temporalIntegrity requires a mode (prospective, retrospective, unknown) and a non-empty basis.",
    );
  }

  return toResult(issues);
}

function validateCohort(cohort: StatisticalCohortScope, issues: ValidationIssue[]): void {
  if (!isValidMissionFamily(cohort.missionFamily)) {
    pushIssue(issues, "invalid-statistical-cohort", "Statistical cohort requires a valid missionFamily.");
  }
  if (!isNonEmptyString(cohort.domainId) || !isNonEmptyString(cohort.cohortId)) {
    pushIssue(
      issues,
      "invalid-statistical-cohort",
      "Statistical cohort requires non-empty domainId and cohortId.",
    );
  }
}

/**
 * Validate a target-bound outcome. Verified positive and negative outcomes
 * require at least one verification reference; structural validation is never
 * proof that the outcome is objectively correct.
 */
export function validateVerifiedOutcomeRecord(
  record: VerifiedOutcomeRecord,
  options?: KnowledgeRecordValidationOptions,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (record.kind !== "verified-outcome") {
    pushIssue(issues, "invalid-record-kind", 'VerifiedOutcomeRecord.kind must be "verified-outcome".');
  }
  if (
    !isNonEmptyString(record.outcomeId) ||
    !isNonEmptyString(record.missionId) ||
    !isNonEmptyString(record.runId) ||
    !isNonEmptyString(record.domainId) ||
    !isNonEmptyString(record.targetId) ||
    !isNonEmptyString(record.verificationMethod) ||
    !isNonEmptyString(record.verifiedBy) ||
    (record.observedAt !== null && !isNonEmptyString(record.observedAt)) ||
    typeof record.notes !== "string" ||
    !isNonEmptyString(record.recordedAt)
  ) {
    pushIssue(
      issues,
      "invalid-outcome-fields",
      "VerifiedOutcomeRecord requires non-empty identifiers, targetId, verificationMethod, verifiedBy and recordedAt.",
    );
  }
  if (!isValidMissionFamily(record.missionFamily)) {
    pushIssue(issues, "invalid-mission-family", `Invalid missionFamily "${String(record.missionFamily)}".`);
  }
  if (!VERIFIED_OUTCOME_STATUSES.includes(record.outcomeStatus)) {
    pushIssue(issues, "invalid-outcome-status", `Invalid outcome status "${String(record.outcomeStatus)}".`);
  }
  if (!OUTCOME_VERIFICATION_SOURCES.includes(record.verificationSource)) {
    pushIssue(
      issues,
      "invalid-verification-source",
      `Invalid verification source "${String(record.verificationSource)}".`,
    );
  }
  if (!OUTCOME_VERIFICATION_KINDS.includes(record.verificationKind)) {
    pushIssue(
      issues,
      "invalid-verification-kind",
      `Invalid verification kind "${String(record.verificationKind)}".`,
    );
  }
  if (
    (record.outcomeStatus === "verified-positive" || record.outcomeStatus === "verified-negative") &&
    record.evidenceRefs.length === 0
  ) {
    pushIssue(
      issues,
      "missing-verification-evidence",
      "Verified positive and negative outcomes require at least one verification evidence reference.",
    );
  }
  if (!isStringArray(record.limitations)) {
    pushIssue(issues, "invalid-limitations", "VerifiedOutcomeRecord.limitations must be an array of strings.");
  }
  if (record.correction !== null) {
    if (!isNonEmptyString(record.correction.previousOutcomeId) || !isNonEmptyString(record.correction.reason)) {
      pushIssue(
        issues,
        "invalid-outcome-correction",
        "An outcome correction requires the corrected outcome id and a non-empty reason.",
      );
    }
    if (record.correction.previousOutcomeId === record.outcomeId) {
      pushIssue(issues, "self-outcome-correction", "An outcome record cannot correct itself.");
    }
  }
  validateEvidenceRefs(record.evidenceRefs, evidenceOptions(record, options), issues);

  return toResult(issues);
}

/** Structural validation of any knowledge ledger record. */
export function validateKnowledgeRecord(
  record: KnowledgeLedgerRecord,
  options?: KnowledgeRecordValidationOptions,
): ContractValidationResult {
  switch (record.kind) {
    case "hypothesis-relationship":
      return validateHypothesisRelationshipRecord(record, options);
    case "prediction-target":
      return validatePredictionTargetRecord(record, options);
    case "prediction-record":
      return validatePredictionRecord(record, options);
    case "verified-outcome":
      return validateVerifiedOutcomeRecord(record, options);
  }
}

// ---------------------------------------------------------------------------
// Ledger index and cross-record integrity (batch)
// ---------------------------------------------------------------------------

/** Persisted (or in-batch) ledger record as seen by the reference graph. */
export interface KnowledgeLedgerIndexEntry {
  readonly recordKind: KnowledgeLedgerRecordKind;
  readonly recordId: string;
  readonly missionId: MissionId;
  /** Run that originally recorded the ledger record; immutable. */
  readonly producingRunId: RunId;
  /** Semantic digest of the payload (recording run and time excluded). */
  readonly semanticDigest: Sha256Digest;
  readonly targetId: string | null;
  /** Outcome records only: the outcome this record corrects, when it is a correction. */
  readonly correctsOutcomeId: string | null;
}

export function toKnowledgeLedgerIndexEntry(record: KnowledgeLedgerRecord): KnowledgeLedgerIndexEntry {
  return {
    recordKind: record.kind,
    recordId: getKnowledgeRecordId(record),
    missionId: record.missionId,
    producingRunId: record.runId,
    semanticDigest: knowledgeRecordSemanticDigest(record),
    targetId: knowledgeRecordTargetId(record),
    correctsOutcomeId:
      record.kind === "verified-outcome" ? (record.correction?.previousOutcomeId ?? null) : null,
  };
}

/** A resolved reference from a ledger record to a reasoning node or ledger record. */
export interface KnowledgeReference {
  readonly fromKind: KnowledgeLedgerRecordKind;
  readonly fromId: string;
  readonly toKind: ReasoningNodeKind | KnowledgeLedgerRecordKind;
  readonly toId: string;
  readonly toProducingRunId: RunId;
}

export interface KnowledgeLedgerScope {
  readonly missionId: MissionId;
  /** Run that is recording now. */
  readonly currentRunId: RunId;
  /** Earlier terminal runs of the mission whose records may be referenced. */
  readonly permittedHistoricalRunIds: ReadonlySet<RunId>;
  /** Reasoning nodes of the mission (persisted plus in-batch foundational records). */
  readonly knownNodes: readonly ReasoningNodeIndexEntry[];
  /** Evidence artifacts linked to the current run. */
  readonly knownEvidence: readonly EvidenceNodeIndexEntry[];
  /** Persisted ledger records of the mission (the batch itself excluded). */
  readonly knownLedger: readonly KnowledgeLedgerIndexEntry[];
}

export interface KnowledgeLedgerIntegrityResult {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
  /** Records that are not yet persisted and pass integrity. */
  readonly newRecords: readonly KnowledgeLedgerRecord[];
  /** Records identical (semantically) to an already persisted or in-batch record. */
  readonly alreadyRecorded: readonly KnowledgeLedgerRecord[];
  readonly references: readonly KnowledgeReference[];
  /** References that resolved to records of earlier runs. */
  readonly historicalReferences: readonly KnowledgeReference[];
}

/** Maximum ledger records accepted in one knowledge batch. */
export const MAX_KNOWLEDGE_RECORDS_PER_BATCH = 500;

function ledgerKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

/**
 * Cross-record integrity of one knowledge batch. The caller supplies the
 * persisted node and ledger index of the mission; the validator resolves only
 * against what is supplied, so a reference to a foreign record surfaces as a
 * dangling reference inside the mission boundary. Fails closed: any issue
 * makes the whole batch invalid.
 */
export function validateKnowledgeLedgerIntegrity(
  records: readonly KnowledgeLedgerRecord[],
  scope: KnowledgeLedgerScope,
): KnowledgeLedgerIntegrityResult {
  const issues: ValidationIssue[] = [];
  const references: KnowledgeReference[] = [];

  if (records.length > MAX_KNOWLEDGE_RECORDS_PER_BATCH) {
    pushIssue(
      issues,
      "knowledge-batch-limit-exceeded",
      `A knowledge batch may contain at most ${MAX_KNOWLEDGE_RECORDS_PER_BATCH} records.`,
    );
    return { valid: false, issues, newRecords: [], alreadyRecorded: [], references, historicalReferences: [] };
  }

  // 1. Admit records: mission scope, producing run, content-addressed identity.
  const admitted: KnowledgeLedgerRecord[] = [];
  const alreadyRecorded: KnowledgeLedgerRecord[] = [];
  const byKey = new Map<string, KnowledgeLedgerIndexEntry>();
  for (const entry of scope.knownLedger) {
    byKey.set(ledgerKey(entry.recordKind, entry.recordId), entry);
  }
  const batchKeys = new Set<string>();
  for (const record of records) {
    if (!isKnowledgeLedgerRecord(record)) {
      pushIssue(issues, "unsupported-record-kind", "Unsupported knowledge ledger record kind.");
      continue;
    }
    if (record.missionId !== scope.missionId) {
      pushIssue(
        issues,
        "mission-scope-mismatch",
        `Knowledge record "${getKnowledgeRecordId(record)}" belongs to mission "${record.missionId}", not "${scope.missionId}".`,
      );
      continue;
    }
    if (record.runId !== scope.currentRunId) {
      pushIssue(
        issues,
        "producing-run-mismatch",
        `Knowledge record "${getKnowledgeRecordId(record)}" must be produced by the current run "${scope.currentRunId}".`,
      );
      continue;
    }
    const key = ledgerKey(record.kind, getKnowledgeRecordId(record));
    const entry = toKnowledgeLedgerIndexEntry(record);
    const existing = byKey.get(key);
    if (existing !== undefined || batchKeys.has(key)) {
      if (existing?.semanticDigest === entry.semanticDigest) {
        alreadyRecorded.push(record);
      } else {
        pushIssue(
          issues,
          "knowledge-record-conflict",
          `Knowledge record "${key}" already exists with different content; records are immutable.`,
        );
      }
      continue;
    }
    batchKeys.add(key);
    byKey.set(key, entry);
    admitted.push(record);
  }

  const isPermittedRun = (runId: RunId): boolean =>
    runId === scope.currentRunId || scope.permittedHistoricalRunIds.has(runId);

  /**
   * Effective outcomes (correction-chain heads) of a target among the persisted and admitted ledger
   * entries, ignoring the named outcome's own correction link so that a record can be judged against
   * the state it finds.
   */
  const effectiveOutcomeHeads = (targetId: string, excludingId: string): string[] => {
    const correctedBy = new Set<string>();
    for (const entry of byKey.values()) {
      if (
        entry.recordKind === "verified-outcome" &&
        entry.correctsOutcomeId !== null &&
        entry.recordId !== excludingId
      ) {
        correctedBy.add(entry.correctsOutcomeId);
      }
    }
    const heads: string[] = [];
    for (const entry of byKey.values()) {
      if (
        entry.recordKind === "verified-outcome" &&
        entry.targetId === targetId &&
        entry.recordId !== excludingId &&
        !correctedBy.has(entry.recordId)
      ) {
        heads.push(entry.recordId);
      }
    }
    return heads;
  };

  const resolveReasoning = (
    from: KnowledgeLedgerRecord,
    nodeKind: Exclude<ReasoningNodeKind, "evidence">,
    nodeId: string,
  ): ReasoningRecordNodeIndexEntry | null => {
    const node = scope.knownNodes.find(
      (candidate): candidate is ReasoningRecordNodeIndexEntry =>
        candidate.nodeKind === nodeKind && candidate.nodeId === nodeId,
    );
    if (!node) {
      pushIssue(
        issues,
        "dangling-reference",
        `Knowledge record "${getKnowledgeRecordId(from)}" references unknown ${nodeKind} "${nodeId}".`,
      );
      return null;
    }
    if (node.missionId !== scope.missionId) {
      pushIssue(
        issues,
        "cross-mission-reference",
        `Knowledge record "${getKnowledgeRecordId(from)}" references ${nodeKind} "${nodeId}" of another mission.`,
      );
      return null;
    }
    if (!isPermittedRun(node.producingRunId)) {
      pushIssue(
        issues,
        "unauthorized-cross-run-reference",
        `Knowledge record "${getKnowledgeRecordId(from)}" references ${nodeKind} "${nodeId}" produced by run "${node.producingRunId}", which is not permitted.`,
      );
      return null;
    }
    references.push({
      fromKind: from.kind,
      fromId: getKnowledgeRecordId(from),
      toKind: nodeKind,
      toId: nodeId,
      toProducingRunId: node.producingRunId,
    });
    return node;
  };

  const resolveLedger = (
    from: KnowledgeLedgerRecord,
    recordKind: KnowledgeLedgerRecordKind,
    recordId: string,
  ): KnowledgeLedgerIndexEntry | null => {
    const entry = byKey.get(ledgerKey(recordKind, recordId));
    if (!entry) {
      pushIssue(
        issues,
        "dangling-reference",
        `Knowledge record "${getKnowledgeRecordId(from)}" references unknown ${recordKind} "${recordId}".`,
      );
      return null;
    }
    if (entry.missionId !== scope.missionId) {
      pushIssue(
        issues,
        "cross-mission-reference",
        `Knowledge record "${getKnowledgeRecordId(from)}" references ${recordKind} "${recordId}" of another mission.`,
      );
      return null;
    }
    if (!isPermittedRun(entry.producingRunId)) {
      pushIssue(
        issues,
        "unauthorized-cross-run-reference",
        `Knowledge record "${getKnowledgeRecordId(from)}" references ${recordKind} "${recordId}" recorded by run "${entry.producingRunId}", which is not permitted.`,
      );
      return null;
    }
    references.push({
      fromKind: from.kind,
      fromId: getKnowledgeRecordId(from),
      toKind: recordKind,
      toId: recordId,
      toProducingRunId: entry.producingRunId,
    });
    return entry;
  };

  const resolveEvidence = (from: KnowledgeLedgerRecord, ref: { readonly evidenceId: string; readonly contentHash: string }): void => {
    const node = scope.knownEvidence.find((candidate) => candidate.nodeId === ref.evidenceId);
    if (!node) {
      pushIssue(issues, "dangling-reference", `Knowledge record "${getKnowledgeRecordId(from)}" cites unknown evidence "${ref.evidenceId}".`, {
        evidenceId: ref.evidenceId,
      });
      return;
    }
    if (node.missionId !== scope.missionId) {
      pushIssue(
        issues,
        "cross-mission-evidence-reference",
        `Knowledge record "${getKnowledgeRecordId(from)}" cites evidence "${ref.evidenceId}" of another mission.`,
        { evidenceId: ref.evidenceId },
      );
      return;
    }
    if (!node.linkedToCurrentRun) {
      pushIssue(
        issues,
        "evidence-not-linked-to-run",
        `Knowledge record "${getKnowledgeRecordId(from)}" cites evidence "${ref.evidenceId}" that is not linked to the current run.`,
        { evidenceId: ref.evidenceId },
      );
      return;
    }
    if (node.contentHash !== ref.contentHash) {
      pushIssue(
        issues,
        "evidence-hash-mismatch",
        `Knowledge record "${getKnowledgeRecordId(from)}" cites evidence "${ref.evidenceId}" with a content hash that differs from the persisted artifact.`,
        { evidenceId: ref.evidenceId },
      );
      return;
    }
    references.push({
      fromKind: from.kind,
      fromId: getKnowledgeRecordId(from),
      toKind: "evidence",
      toId: ref.evidenceId,
      toProducingRunId: node.producingRunId,
    });
  };

  const outcomeExistsForTarget = (targetId: string): boolean => {
    for (const entry of byKey.values()) {
      if (entry.recordKind === "verified-outcome" && entry.targetId === targetId) {
        return true;
      }
    }
    return false;
  };

  // 2. Resolve references.
  for (const record of admitted) {
    switch (record.kind) {
      case "hypothesis-relationship": {
        resolveReasoning(record, "hypothesis", record.fromHypothesisId);
        resolveReasoning(record, "hypothesis", record.toHypothesisId);
        break;
      }
      case "prediction-target": {
        if (record.hypothesisId !== null) {
          resolveReasoning(record, "hypothesis", record.hypothesisId);
        }
        break;
      }
      case "prediction-record": {
        resolveLedger(record, "prediction-target", record.targetId);
        const revision =
          record.assessmentRevisionId !== null
            ? resolveReasoning(record, "assessment-revision", record.assessmentRevisionId)
            : null;
        if (record.hypothesisId !== null) {
          resolveReasoning(record, "hypothesis", record.hypothesisId);
          if (revision !== null && revision.chain !== null && revision.chain.hypothesisId !== record.hypothesisId) {
            pushIssue(
              issues,
              "revision-hypothesis-mismatch",
              `Prediction "${record.predictionId}" names assessment revision "${record.assessmentRevisionId}" of hypothesis "${revision.chain.hypothesisId}", not "${record.hypothesisId}".`,
            );
          }
        }
        for (const ref of record.inputRefs) {
          if (ref.nodeKind === "evidence") {
            continue;
          }
          resolveReasoning(record, ref.nodeKind, ref.nodeId);
        }
        for (const ref of record.evidenceRefs) {
          resolveEvidence(record, ref);
        }
        if (record.temporalIntegrity.mode === "prospective" && outcomeExistsForTarget(record.targetId)) {
          pushIssue(
            issues,
            "prospective-prediction-after-outcome",
            `Prediction "${record.predictionId}" declares prospective temporal integrity although an outcome for target "${record.targetId}" is already recorded; it must be retrospective.`,
          );
        }
        break;
      }
      case "verified-outcome": {
        resolveLedger(record, "prediction-target", record.targetId);
        for (const ref of record.evidenceRefs) {
          resolveEvidence(record, ref);
        }
        // A target has at most one effective outcome: the head of its correction chain. Once a target
        // has one, a further outcome must correct that head. An independent second outcome would leave
        // two heads, and because every correction replaces one head with another, no later correction
        // could ever reduce them to one again.
        const heads = effectiveOutcomeHeads(record.targetId, record.outcomeId);
        if (record.correction === null && heads.length > 0) {
          pushIssue(
            issues,
            "outcome-requires-correction",
            heads.length === 1
              ? `Outcome "${record.outcomeId}" is an independent outcome for target "${record.targetId}", which already has the effective outcome "${heads[0]}"; a further outcome must correct it (correction.previousOutcomeId).`
              : `Outcome "${record.outcomeId}" is an independent outcome for target "${record.targetId}", which already has several effective outcomes (${heads.join(", ")}); a further outcome must correct one of them.`,
          );
        }
        if (record.correction !== null) {
          const previous = resolveLedger(record, "verified-outcome", record.correction.previousOutcomeId);
          if (previous !== null && previous.targetId !== record.targetId) {
            pushIssue(
              issues,
              "correction-target-mismatch",
              `Outcome "${record.outcomeId}" corrects outcome "${previous.recordId}" of another target.`,
            );
          }
          for (const entry of byKey.values()) {
            if (
              entry.recordKind === "verified-outcome" &&
              entry.recordId !== record.outcomeId &&
              entry.correctsOutcomeId === record.correction.previousOutcomeId
            ) {
              pushIssue(
                issues,
                "outcome-already-corrected",
                `Outcome "${record.correction.previousOutcomeId}" is already corrected by outcome "${entry.recordId}"; a correction must extend the current head.`,
              );
              break;
            }
          }
        }
        break;
      }
    }
  }

  // 3. Correction chains are acyclic and terminate at a recorded root.
  for (const record of admitted) {
    if (record.kind !== "verified-outcome") {
      continue;
    }
    const visited = new Set<string>([record.outcomeId]);
    let cursor = byKey.get(ledgerKey("verified-outcome", record.outcomeId)) ?? null;
    while (cursor !== null && cursor.correctsOutcomeId !== null) {
      const previousId = cursor.correctsOutcomeId;
      if (visited.has(previousId)) {
        pushIssue(
          issues,
          "outcome-correction-cycle",
          `Outcome correction chain of "${record.outcomeId}" contains a cycle at "${previousId}".`,
        );
        break;
      }
      visited.add(previousId);
      cursor = byKey.get(ledgerKey("verified-outcome", previousId)) ?? null;
    }
  }

  const historicalReferences = references.filter(
    (reference) => reference.toProducingRunId !== scope.currentRunId,
  );
  return {
    valid: issues.length === 0,
    issues,
    newRecords: issues.length === 0 ? admitted : [],
    alreadyRecorded,
    references,
    historicalReferences,
  };
}
