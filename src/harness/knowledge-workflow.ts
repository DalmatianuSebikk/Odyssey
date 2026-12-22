// M3.2B knowledge workflow: the only supported way to persist operator-supplied
// hypotheses, assessment revisions and learning-ledger records (hypothesis
// relationships, prediction targets, predictions, verified outcomes).
//
// Every batch is recorded by a knowledge-session run of the mission:
//   1. CHANDRA authorizes local persistence and the session transitions.
//   2. CHANDRA validates the reasoning record set and the ledger record set
//      (fail closed; rejected records are never persisted).
//   3. MONOLITH re-checks reference integrity and writes both sets atomically.
// Deterministic record management only: no model is invoked, nothing is
// trained, calibrated or promoted.

import {
  type AlgorithmIdentity,
  type AssessmentRevisionId,
  type AssessmentRevisionRecord,
  type CertaintyClassification,
  type DerivationRef,
  type EvidenceGap,
  type EvidenceId,
  type EvidenceLocator,
  type EvidenceReference,
  type EvidenceRecord,
  type ExperimentalProbabilityUncertainty,
  type FailureDetail,
  type FoundationalReasoningRecord,
  type HeuristicEvaluationId,
  type HypothesisId,
  type HypothesisLifecycle,
  type HypothesisRecord,
  type HypothesisRelationKind,
  type IsoTimestamp,
  type KnowledgeLedgerRecord,
  type LocatorSyntax,
  type MissionFamily,
  type MissionId,
  type MissingPrerequisite,
  type ObservationId,
  type OperatorObservationAttribution,
  type OutcomeVerificationSource,
  type PinnedRunSettings,
  type PredictionTemporalMode,
  type RunId,
  type RunRecord,
  type RunState,
  type Sha256Digest,
  type StatisticalModelVersionRef,
  type ValidationIssue,
  type VerifiedOutcomeStatus,
  createEvidenceState,
  createQualitativeUncertainty,
  deriveAssessmentRevisionId,
  deriveOutcomeId,
  derivePersistentHypothesisId,
  derivePredictionId,
  derivePredictionTargetId,
  deriveRelationshipId,
  evidenceReferenceFromRecord,
  hashCanonicalValue,
  isNonEmptyString,
  isTerminalRunState,
  toReasoningNodeIndexEntry,
} from "../contracts/index.ts";
import type {
  KnowledgeRecordSetValidationDecision,
  ReasoningRecordSetValidationDecision,
} from "../chandra/index.ts";
import type { ChandraSupervisor } from "../chandra/supervisor.ts";
import type {
  MonolithStore,
  RecordKnowledgeLedgerResult,
  RecordReasoningRecordsResult,
} from "../monolith/index.ts";
import { MonolithPersistenceError } from "../monolith/errors.ts";

/** Domain label of knowledge sessions; not a registered analysis domain. */
export const KNOWLEDGE_DOMAIN_ID = "operator-knowledge";
export const KNOWLEDGE_DOMAIN_REVISION = "m3.2b";
export const KNOWLEDGE_DCS_VERSION = "operator-knowledge";
/** Model identity recorded for operator-supplied numerical probabilities (never calibrated). */
export const OPERATOR_JUDGMENT_MODEL_ID = "operator-judgment";
export const OPERATOR_JUDGMENT_VERSION = "1.0.0";
/** Candidate session run ids tried per request (the requested one plus suffixed alternatives). */
const MAX_SESSION_ID_ATTEMPTS = 8;

export type KnowledgeWorkflowErrorCode =
  | "invalid-request"
  | "mission-not-found"
  | "capability-denied"
  | "mission-family-unspecified"
  | "evidence-not-found"
  | "transition-denied"
  | "validation-rejected";

export type KnowledgeDecision =
  | ReasoningRecordSetValidationDecision
  | KnowledgeRecordSetValidationDecision;

export class KnowledgeWorkflowError extends Error {
  readonly code: KnowledgeWorkflowErrorCode;
  /** Validation issues of a rejected record set; empty for other failure classes. */
  readonly issues: readonly ValidationIssue[];
  /** Session run of the failed batch; null when no session was opened. */
  readonly runId: RunId | null;
  /** CHANDRA decisions that were made (and audited) before the failure. */
  readonly decisions: readonly KnowledgeDecision[];

  constructor(
    code: KnowledgeWorkflowErrorCode,
    message: string,
    detail: {
      readonly issues?: readonly ValidationIssue[];
      readonly runId?: RunId | null;
      readonly decisions?: readonly KnowledgeDecision[];
    } = {},
  ) {
    super(message);
    this.name = "KnowledgeWorkflowError";
    this.code = code;
    this.issues = detail.issues ?? [];
    this.runId = detail.runId ?? null;
    this.decisions = detail.decisions ?? [];
  }
}

/** Stored evidence of the mission that a batch may cite. */
export interface KnowledgeEvidenceSelection {
  readonly evidenceId: EvidenceId;
  /** Locator inside the artifact; defaults to the whole document ("") or line 1 ("L1"). */
  readonly locator?: EvidenceLocator;
}

export interface KnowledgeHypothesisAction {
  readonly type: "hypothesis";
  /** Investigation question; defaults to the request question. */
  readonly questionId?: string;
  /** The proposition. Identical propositions share one identity; the statement is never changed later. */
  readonly statement: string;
  readonly domainLabel?: string | null;
  readonly limitations?: readonly string[];
}

export interface KnowledgeAssessmentAction {
  readonly type: "assessment";
  readonly hypothesisId: HypothesisId;
  /** Lifecycle declared by this revision; distinct from evidence state and probability. */
  readonly lifecycle: HypothesisLifecycle;
  readonly certainty: CertaintyClassification;
  readonly supportingObservationIds?: readonly ObservationId[];
  readonly contradictingObservationIds?: readonly ObservationId[];
  readonly heuristicEvaluationIds?: readonly HeuristicEvaluationId[];
  /** Evidence (declared in the request) supporting the proposition. */
  readonly supportingEvidenceIds?: readonly EvidenceId[];
  /** Evidence (declared in the request) contradicting the proposition. */
  readonly contradictingEvidenceIds?: readonly EvidenceId[];
  readonly missingPrerequisites?: readonly MissingPrerequisite[];
  readonly gaps?: readonly EvidenceGap[];
  readonly rationale: string;
  readonly limitations?: readonly string[];
  /** Operator-supplied experimental probability, or null/absent for a qualitative assessment. */
  readonly probability?: { readonly value: number; readonly basis: string } | null;
}

export interface KnowledgeRelationshipAction {
  readonly type: "relationship";
  readonly fromHypothesisId: HypothesisId;
  readonly toHypothesisId: HypothesisId;
  readonly relation: HypothesisRelationKind;
  readonly rationale: string;
}

export interface KnowledgeTargetAction {
  readonly type: "target";
  readonly questionId?: string;
  readonly eventDefinition: string;
  readonly evaluationPopulation: string;
  readonly verificationCriteria: string;
  readonly temporalConditions: string;
  readonly hypothesisId?: HypothesisId | null;
  readonly limitations?: readonly string[];
}

export interface KnowledgePredictionInput {
  readonly nodeKind: DerivationRef["nodeKind"];
  readonly nodeId: string;
}

export interface KnowledgePredictionAction {
  readonly type: "prediction";
  readonly targetId: string;
  /** The predicted probability; immutable once recorded. */
  readonly probability: number;
  /** Basis of the operator-supplied probability. */
  readonly probabilityBasis: string;
  readonly assumptions?: readonly string[];
  /** Evidence available when the prediction is recorded (declared in the request). */
  readonly evidenceIds?: readonly EvidenceId[];
  /** Reasoning records available at prediction time. */
  readonly inputRefs?: readonly KnowledgePredictionInput[];
  readonly hypothesisId?: HypothesisId | null;
  readonly assessmentRevisionId?: AssessmentRevisionId | null;
  readonly temporalMode: PredictionTemporalMode;
  /** Declared basis for the temporal mode. */
  readonly temporalBasis: string;
  /** Statistical model or algorithm identity; defaults to the operator-judgment identity. */
  readonly algorithm?: AlgorithmIdentity | null;
}

export interface KnowledgeOutcomeAction {
  readonly type: "outcome";
  readonly targetId: string;
  readonly outcomeStatus: VerifiedOutcomeStatus;
  readonly verificationSource: OutcomeVerificationSource;
  /** How the outcome was checked (method, procedure or artifact consulted). */
  readonly verificationMethod: string;
  /** Defaults to the requesting operator. */
  readonly verifiedBy?: string;
  /** Evidence (declared in the request) supporting the verification; required for verified outcomes. */
  readonly evidenceIds?: readonly EvidenceId[];
  readonly notes?: string;
  readonly limitations?: readonly string[];
  readonly observedAt?: IsoTimestamp | null;
  /** When present, this outcome corrects `previousOutcomeId` (which is retained unchanged). */
  readonly correction?: { readonly previousOutcomeId: string; readonly reason: string } | null;
}

export type KnowledgeAction =
  | KnowledgeHypothesisAction
  | KnowledgeAssessmentAction
  | KnowledgeRelationshipAction
  | KnowledgeTargetAction
  | KnowledgePredictionAction
  | KnowledgeOutcomeAction;

export interface KnowledgeRequest {
  readonly missionId: MissionId;
  readonly operatorId: string;
  /** Investigation question the session contributes to. */
  readonly questionId: string;
  /** Defaults to the mission's recorded family when omitted or null; required for targets, predictions and outcomes. */
  readonly missionFamily?: MissionFamily | null;
  /** Domain label recorded on the batch; defaults to "operator-knowledge". */
  readonly domainId?: string;
  readonly locatorSyntax: LocatorSyntax;
  /** Stored evidence of the mission this batch may cite; linked to the session run. */
  readonly evidence: readonly KnowledgeEvidenceSelection[];
  readonly actions: readonly KnowledgeAction[];
}

export interface CommitKnowledgeInput {
  readonly store: MonolithStore;
  readonly supervisor: ChandraSupervisor;
  readonly request: KnowledgeRequest;
  /** Identity of the knowledge-session run (derived by the harness from its run counter). */
  readonly runId: RunId;
  readonly now: IsoTimestamp;
  /** Observes every CHANDRA decision (audited by this workflow regardless). */
  readonly onDecision?: (decision: KnowledgeDecision) => void;
}

export interface KnowledgeCommitResult {
  readonly missionId: MissionId;
  /** The knowledge-session run that recorded the batch. */
  readonly runId: RunId;
  readonly reasoning: RecordReasoningRecordsResult;
  readonly knowledge: RecordKnowledgeLedgerResult;
  /** Hypothesis identities of the batch (created now or already persisted). */
  readonly hypothesisIds: readonly HypothesisId[];
  /** Assessment revisions recorded by the batch. */
  readonly revisionIds: readonly AssessmentRevisionId[];
  /** Ledger records recorded by the batch (content identities). */
  readonly ledgerRecordIds: readonly string[];
}

// ---------------------------------------------------------------------------
// Operator-supplied experimental probability
// ---------------------------------------------------------------------------

const NOT_CALIBRATED_LIMITATION =
  "Operator-supplied experimental probability; not calibrated and not evidence of predictive performance.";

function operatorJudgmentModelVersion(probability: number, basis: string): StatisticalModelVersionRef {
  return {
    modelId: OPERATOR_JUDGMENT_MODEL_ID,
    version: OPERATOR_JUDGMENT_VERSION,
    lifecycleState: "candidate",
    parameterDigest: hashCanonicalValue({ probability, basis }),
  };
}

function operatorJudgmentAlgorithm(): AlgorithmIdentity {
  return {
    algorithmId: OPERATOR_JUDGMENT_MODEL_ID,
    version: OPERATOR_JUDGMENT_VERSION,
    category: "other",
  };
}

function operatorProbabilityUncertainty(input: {
  readonly probability: number;
  readonly basis: string;
  readonly assumptions: readonly string[];
  readonly operatorId: string;
}): ExperimentalProbabilityUncertainty {
  const modelVersion = operatorJudgmentModelVersion(input.probability, input.basis);
  const limitations = [NOT_CALIBRATED_LIMITATION];
  return {
    mode: "experimental",
    probabilityAvailable: true,
    probability: input.probability,
    calibrated: false,
    modelVersion,
    parameterProvenance: input.basis,
    provenance: {
      kind: "operator-supplied",
      source: `operator:${input.operatorId}`,
      model: modelVersion,
      parameters: [
        { name: "probability", value: input.probability, origin: "operator-supplied", note: input.basis },
      ],
      estimation: null,
      assumptions: [...input.assumptions],
      limitations: [...limitations],
      reason: null,
    },
    assumptions: [...input.assumptions],
    limitations: [...limitations],
  };
}

// ---------------------------------------------------------------------------
// Request shape checks (before any session exists)
// ---------------------------------------------------------------------------

function isValidProbability(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function requestIssues(request: KnowledgeRequest): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const reject = (message: string) => issues.push({ code: "invalid-knowledge-request", message });

  if (!isNonEmptyString(request.operatorId)) reject("operatorId must be a non-empty string.");
  if (!isNonEmptyString(request.questionId)) reject("questionId must be a non-empty string.");
  if (request.actions.length === 0) reject("A knowledge batch needs at least one action.");
  for (const selection of request.evidence) {
    if (!isNonEmptyString(selection.evidenceId)) reject("Every evidence selection needs an evidenceId.");
  }

  request.actions.forEach((action, index) => {
    const label = `action ${index + 1} (${action.type})`;
    switch (action.type) {
      case "hypothesis":
        if (!isNonEmptyString(action.statement)) reject(`${label}: statement must be a non-empty string.`);
        break;
      case "assessment":
        if (!isNonEmptyString(action.hypothesisId)) reject(`${label}: hypothesisId must be a non-empty string.`);
        if (!isNonEmptyString(action.rationale)) reject(`${label}: rationale must be a non-empty string.`);
        if (action.probability != null) {
          if (!isValidProbability(action.probability.value)) {
            reject(`${label}: probability must be a finite number in [0, 1].`);
          }
          if (!isNonEmptyString(action.probability.basis)) {
            reject(`${label}: a probability needs a non-empty basis.`);
          }
        }
        break;
      case "relationship":
        if (!isNonEmptyString(action.fromHypothesisId) || !isNonEmptyString(action.toHypothesisId)) {
          reject(`${label}: both hypothesis ids must be non-empty strings.`);
        }
        if (!isNonEmptyString(action.rationale)) reject(`${label}: rationale must be a non-empty string.`);
        break;
      case "target":
        for (const [field, value] of [
          ["eventDefinition", action.eventDefinition],
          ["evaluationPopulation", action.evaluationPopulation],
          ["verificationCriteria", action.verificationCriteria],
          ["temporalConditions", action.temporalConditions],
        ] as const) {
          if (!isNonEmptyString(value)) reject(`${label}: ${field} must be a non-empty string.`);
        }
        break;
      case "prediction":
        if (!isNonEmptyString(action.targetId)) reject(`${label}: targetId must be a non-empty string.`);
        if (!isValidProbability(action.probability)) {
          reject(`${label}: probability must be a finite number in [0, 1].`);
        }
        if (!isNonEmptyString(action.probabilityBasis)) {
          reject(`${label}: probabilityBasis must be a non-empty string.`);
        }
        if (!isNonEmptyString(action.temporalBasis)) {
          reject(`${label}: temporalBasis must be a non-empty string.`);
        }
        break;
      case "outcome":
        if (!isNonEmptyString(action.targetId)) reject(`${label}: targetId must be a non-empty string.`);
        if (!isNonEmptyString(action.verificationMethod)) {
          reject(`${label}: verificationMethod must be a non-empty string.`);
        }
        if (action.correction != null && !isNonEmptyString(action.correction.reason)) {
          reject(`${label}: a correction needs a non-empty reason.`);
        }
        break;
    }
    // A cited evidence record is never dropped silently: it must be selected in this request so that
    // the session run links it and the reference carries its content hash.
    const selected = new Set(request.evidence.map((selection) => selection.evidenceId));
    for (const evidenceId of citedEvidenceIds(action)) {
      if (!selected.has(evidenceId)) reject(`${label}: evidence ${evidenceId} is cited but not selected in request.evidence.`);
    }
  });
  return issues;
}

function citedEvidenceIds(action: KnowledgeAction): readonly EvidenceId[] {
  switch (action.type) {
    case "assessment":
      return [...(action.supportingEvidenceIds ?? []), ...(action.contradictingEvidenceIds ?? [])];
    case "prediction":
    case "outcome":
      return action.evidenceIds ?? [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Record construction
// ---------------------------------------------------------------------------

function digestWithoutKeys(value: unknown, keys: readonly string[]): Sha256Digest {
  const copy: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of keys) delete copy[key];
  return hashCanonicalValue(copy);
}

/** Assessment content that makes a revision new: everything except chain position, run and time. */
const REVISION_CONTENT_EXCLUDED_KEYS = [
  "revisionId",
  "runId",
  "revisionNumber",
  "previousRevisionId",
  "recordedAt",
] as const;

function revisionContentDigest(revision: AssessmentRevisionRecord): Sha256Digest {
  const copy: Record<string, unknown> = { ...revision };
  for (const key of REVISION_CONTENT_EXCLUDED_KEYS) {
    delete copy[key];
  }
  // The supply time of an otherwise identical operator restatement is volatile:
  // it must not turn an idempotent reassessment into a new revision.
  const attribution = copy["attribution"];
  if (typeof attribution === "object" && attribution !== null && "suppliedAt" in attribution) {
    copy["attribution"] = { ...attribution, suppliedAt: "" };
  }
  return hashCanonicalValue(copy);
}

interface RevisionHead {
  readonly revisionId: AssessmentRevisionId;
  readonly revisionNumber: number;
  readonly contentDigest: Sha256Digest | null;
}

interface BuildContext {
  readonly request: KnowledgeRequest;
  readonly runId: RunId;
  readonly now: IsoTimestamp;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly familyFields: { readonly missionFamily?: MissionFamily };
  readonly missionFamily: MissionFamily | null;
  readonly attribution: OperatorObservationAttribution;
  readonly evidenceById: ReadonlyMap<EvidenceId, EvidenceRecord>;
  readonly locators: ReadonlyMap<EvidenceId, EvidenceLocator>;
  /** Head revision of every persisted chain (null digest when the record cannot be loaded). */
  readonly persistedHeads: ReadonlyMap<HypothesisId, RevisionHead>;
  readonly persistedHypotheses: ReadonlyMap<HypothesisId, HypothesisRecord>;
  /** Hypothesis tested by each persisted prediction target referenced by the batch. */
  readonly persistedTargetHypotheses: ReadonlyMap<string, HypothesisId | null>;
}

interface BuiltRecords {
  readonly reasoningRecords: FoundationalReasoningRecord[];
  readonly ledgerRecords: KnowledgeLedgerRecord[];
  readonly hypothesisIds: readonly HypothesisId[];
  readonly revisionIds: readonly AssessmentRevisionId[];
  readonly ledgerRecordIds: readonly string[];
}

function evidenceRefsFor(
  context: BuildContext,
  evidenceIds: readonly EvidenceId[],
  role: string,
): EvidenceReference[] {
  const refs: EvidenceReference[] = [];
  const seen = new Set<EvidenceId>();
  for (const evidenceId of evidenceIds) {
    const stored = context.evidenceById.get(evidenceId);
    if (!stored || seen.has(evidenceId)) continue;
    seen.add(evidenceId);
    refs.push(evidenceReferenceFromRecord(stored, context.locators.get(evidenceId) ?? "", role));
  }
  return refs;
}

function buildRecords(context: BuildContext): BuiltRecords {
  const { request, runId, now, attribution } = context;
  const missionId = request.missionId;
  const reasoningRecords: FoundationalReasoningRecord[] = [];
  const ledgerRecords: KnowledgeLedgerRecord[] = [];
  const hypothesisIds: HypothesisId[] = [];
  const revisionIds: AssessmentRevisionId[] = [];
  const ledgerRecordIds: string[] = [];

  const persistedHypothesisIds = new Set(context.persistedHypotheses.keys());
  /** Hypothesis tested by each target created in this batch. */
  const batchTargets = new Map<string, HypothesisId | null>();
  const batchHypotheses = new Map<HypothesisId, HypothesisRecord>();
  /** Latest revision of each hypothesis after this batch (persisted head or an in-batch revision). */
  const heads = new Map<HypothesisId, RevisionHead>(context.persistedHeads);
  const missionFamily = context.missionFamily as MissionFamily;

  for (const action of request.actions) {
    switch (action.type) {
      case "hypothesis": {
        const questionId = action.questionId ?? request.questionId;
        const hypothesisId = derivePersistentHypothesisId({
          missionId,
          domainId: context.domainId,
          questionId,
          statement: action.statement,
        });
        hypothesisIds.push(hypothesisId);
        if (persistedHypothesisIds.has(hypothesisId) || batchHypotheses.has(hypothesisId)) {
          // The proposition is immutable: an existing identity is reused, never rewritten.
          break;
        }
        const record: HypothesisRecord = {
          ...context.familyFields,
          kind: "hypothesis",
          hypothesisId,
          missionId,
          runId,
          domainId: context.domainId,
          questionId,
          statement: action.statement,
          domainLabel: action.domainLabel ?? null,
          // Creation state only. The current evidence state, lifecycle and
          // probability of a hypothesis are those of its head assessment revision.
          status: "proposed",
          evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: false }),
          supportingObservationIds: [],
          contradictingObservationIds: [],
          evidenceRefs: [],
          gaps: [],
          uncertainty: createQualitativeUncertainty({
            qualitativeLevel: "hypothesis",
            rationale: "Proposition recorded; it has not been assessed at creation.",
            unavailableReason: "No numerical probability was supplied or computed when the hypothesis was recorded.",
          }),
          attribution,
          limitations: [...(action.limitations ?? [])],
          createdAt: now,
          updatedAt: now,
        };
        batchHypotheses.set(hypothesisId, record);
        reasoningRecords.push(record);
        break;
      }

      case "assessment": {
        const hypothesisId = action.hypothesisId;
        hypothesisIds.push(hypothesisId);
        const hypothesis = batchHypotheses.get(hypothesisId) ?? context.persistedHypotheses.get(hypothesisId);
        const previous = heads.get(hypothesisId) ?? null;
        const revisionNumber = (previous?.revisionNumber ?? 0) + 1;
        const supportingObservationIds = [...(action.supportingObservationIds ?? [])];
        const contradictingObservationIds = [...(action.contradictingObservationIds ?? [])];
        const supportingEvidenceRefs = evidenceRefsFor(context, action.supportingEvidenceIds ?? [], "supports");
        const contradictingEvidenceRefs = evidenceRefsFor(
          context,
          action.contradictingEvidenceIds ?? [],
          "contradicts",
        );
        const revision: AssessmentRevisionRecord = {
          ...context.familyFields,
          kind: "assessment-revision",
          revisionId: deriveAssessmentRevisionId({
            missionId,
            runId,
            hypothesisId,
            revisionNumber,
            previousRevisionId: previous?.revisionId ?? null,
          }),
          missionId,
          runId,
          domainId: context.domainId,
          domainRevision: context.domainRevision,
          dcsVersion: context.dcsVersion,
          questionId: hypothesis?.questionId ?? request.questionId,
          hypothesisId,
          previousRevisionId: previous?.revisionId ?? null,
          revisionNumber,
          lifecycle: action.lifecycle,
          certainty: action.certainty,
          // Four-valued: support and contradiction are preserved independently; no counting resolves them.
          evidenceState: createEvidenceState({
            hasSupport: supportingObservationIds.length > 0 || supportingEvidenceRefs.length > 0,
            hasContradiction: contradictingObservationIds.length > 0 || contradictingEvidenceRefs.length > 0,
          }),
          uncertainty:
            action.probability != null
              ? operatorProbabilityUncertainty({
                  probability: action.probability.value,
                  basis: action.probability.basis,
                  assumptions: [],
                  operatorId: request.operatorId,
                })
              : createQualitativeUncertainty({
                  qualitativeLevel: action.certainty,
                  rationale: action.rationale,
                  unavailableReason:
                    "No numerical probability was supplied for this assessment and none was computed.",
                }),
          supportingObservationIds,
          contradictingObservationIds,
          heuristicEvaluationIds: [...(action.heuristicEvaluationIds ?? [])],
          evidenceRefs: [...supportingEvidenceRefs, ...contradictingEvidenceRefs],
          supportingEvidenceRefs,
          contradictingEvidenceRefs,
          missingPrerequisites: [...(action.missingPrerequisites ?? [])],
          gaps: [...(action.gaps ?? [])],
          linkedClaimId: null,
          rationale: action.rationale,
          limitations: [...(action.limitations ?? [])],
          attribution,
          recordedAt: now,
        };
        const contentDigest = revisionContentDigest(revision);
        // An identical reassessment adds no information: it is not recorded again.
        if (contentDigest === previous?.contentDigest) break;
        heads.set(hypothesisId, { revisionId: revision.revisionId, revisionNumber, contentDigest });
        reasoningRecords.push(revision);
        revisionIds.push(revision.revisionId);
        break;
      }

      case "relationship": {
        const record = {
          kind: "hypothesis-relationship" as const,
          relationshipId: deriveRelationshipId({
            missionId,
            fromHypothesisId: action.fromHypothesisId,
            relation: action.relation,
            toHypothesisId: action.toHypothesisId,
          }),
          missionId,
          runId,
          domainId: context.domainId,
          fromHypothesisId: action.fromHypothesisId,
          toHypothesisId: action.toHypothesisId,
          relation: action.relation,
          rationale: action.rationale,
          attribution,
          recordedAt: now,
        };
        ledgerRecords.push(record);
        ledgerRecordIds.push(record.relationshipId);
        break;
      }

      case "target": {
        const questionId = action.questionId ?? request.questionId;
        const record = {
          kind: "prediction-target" as const,
          targetId: derivePredictionTargetId({ missionId, questionId, eventDefinition: action.eventDefinition }),
          missionId,
          runId,
          domainId: context.domainId,
          missionFamily,
          questionId,
          eventDefinition: action.eventDefinition,
          evaluationPopulation: action.evaluationPopulation,
          verificationCriteria: action.verificationCriteria,
          temporalConditions: action.temporalConditions,
          hypothesisId: action.hypothesisId ?? null,
          limitations: [...(action.limitations ?? [])],
          attribution,
          recordedAt: now,
        };
        ledgerRecords.push(record);
        ledgerRecordIds.push(record.targetId);
        batchTargets.set(record.targetId, record.hypothesisId);
        break;
      }

      case "prediction": {
        const record = {
          kind: "prediction-record" as const,
          predictionId: "",
          missionId,
          runId,
          domainId: context.domainId,
          missionFamily,
          targetId: action.targetId,
          // A prediction that names no hypothesis is associated with the hypothesis its target tests.
          hypothesisId:
            action.hypothesisId ??
            batchTargets.get(action.targetId) ??
            context.persistedTargetHypotheses.get(action.targetId) ??
            null,
          assessmentRevisionId: action.assessmentRevisionId ?? null,
          // M3.2B records experimental predictions only; nothing is calibrated.
          calculationMode: "experimental" as const,
          algorithm: action.algorithm ?? operatorJudgmentAlgorithm(),
          modelVersion: operatorJudgmentModelVersion(action.probability, action.probabilityBasis),
          cohort: null,
          uncertainty: operatorProbabilityUncertainty({
            probability: action.probability,
            basis: action.probabilityBasis,
            assumptions: action.assumptions ?? [],
            operatorId: request.operatorId,
          }),
          assumptions: [...(action.assumptions ?? [])],
          evidenceRefs: evidenceRefsFor(context, action.evidenceIds ?? [], "available-at-prediction"),
          inputRefs: (action.inputRefs ?? []).map((ref) => ({
            nodeKind: ref.nodeKind,
            nodeId: ref.nodeId,
            relation: "derived-from" as const,
          })),
          temporalIntegrity: { mode: action.temporalMode, basis: action.temporalBasis },
          recordedAt: now,
        };
        const predictionId = derivePredictionId(record);
        ledgerRecords.push({ ...record, predictionId });
        ledgerRecordIds.push(predictionId);
        break;
      }

      case "outcome": {
        const record = {
          kind: "verified-outcome" as const,
          outcomeId: "",
          missionId,
          runId,
          domainId: context.domainId,
          missionFamily,
          targetId: action.targetId,
          outcomeStatus: action.outcomeStatus,
          verificationSource: action.verificationSource,
          // Operator-declared only: structural validation is never proof of correctness.
          verificationKind: "operator-declared" as const,
          verificationMethod: action.verificationMethod,
          verifiedBy: action.verifiedBy ?? request.operatorId,
          observedAt: action.observedAt ?? null,
          evidenceRefs: evidenceRefsFor(context, action.evidenceIds ?? [], "verifies-outcome"),
          notes: action.notes ?? "",
          limitations: [...(action.limitations ?? [])],
          correction: action.correction
            ? { previousOutcomeId: action.correction.previousOutcomeId, reason: action.correction.reason }
            : null,
          recordedAt: now,
        };
        const outcomeId = deriveOutcomeId(record);
        ledgerRecords.push({ ...record, outcomeId });
        ledgerRecordIds.push(outcomeId);
        break;
      }
    }
  }

  return {
    reasoningRecords,
    ledgerRecords,
    hypothesisIds: [...new Set(hypothesisIds)],
    revisionIds,
    ledgerRecordIds,
  };
}

// ---------------------------------------------------------------------------
// Session run and transitions
// ---------------------------------------------------------------------------

function createSessionRun(input: {
  readonly runId: RunId;
  readonly missionId: MissionId;
  readonly parentRunId: RunId | null;
  readonly domainId: string;
  readonly questionId: string;
  readonly limits: PinnedRunSettings["limits"];
  readonly now: IsoTimestamp;
}): RunRecord {
  const pinned: PinnedRunSettings = {
    domainId: input.domainId,
    domainRevision: KNOWLEDGE_DOMAIN_REVISION,
    dcsVersion: KNOWLEDGE_DCS_VERSION,
    questionId: input.questionId,
    limits: input.limits,
    // A knowledge session invokes no capability: it only persists records.
    allowedCapabilities: [],
    effectiveSettingsHash: hashCanonicalValue({
      domainId: input.domainId,
      domainRevision: KNOWLEDGE_DOMAIN_REVISION,
      dcsVersion: KNOWLEDGE_DCS_VERSION,
      questionId: input.questionId,
      limits: input.limits,
      allowedCapabilities: [],
    }),
  };
  return {
    runId: input.runId,
    missionId: input.missionId,
    parentRunId: input.parentRunId,
    state: "pending",
    pinned,
    createdAt: input.now,
    updatedAt: input.now,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
  };
}

function transitionRun(
  store: MonolithStore,
  supervisor: ChandraSupervisor,
  run: RunRecord,
  toState: RunState,
  reasonCode: string,
  reason: string,
  now: IsoTimestamp,
  failure?: FailureDetail,
): RunRecord {
  const authorization = supervisor.authorizeRunTransition({
    missionId: run.missionId,
    run,
    toState,
    reasonCode,
    reason,
    now,
  });
  if (!authorization.allowed) {
    store.recordAudit(authorization.audit);
    throw new KnowledgeWorkflowError(
      "transition-denied",
      `CHANDRA denied session transition "${run.state}" -> "${toState}" for run "${run.runId}" (${authorization.code}): ${authorization.reason}`,
      { runId: run.runId },
    );
  }
  return store.commitAuthorizedTransition({
    transition: authorization.transition,
    ...(failure === undefined ? {} : { failure }),
  }).run;
}

/** Closes a session as failed without masking the error that caused the failure. */
function failSession(
  store: MonolithStore,
  supervisor: ChandraSupervisor,
  run: RunRecord,
  reasonCode: string,
  error: unknown,
  now: IsoTimestamp,
): void {
  const message = error instanceof Error ? error.message : String(error);
  try {
    transitionRun(store, supervisor, run, "failed", reasonCode, message, now, {
      code: reasonCode,
      message,
      stage: "knowledge-persistence",
      retryable: false,
      resumable: false,
      occurredAt: now,
    });
  } catch {
    // Storage itself is unavailable: the caller re-throws the original persistence error.
  }
}

// ---------------------------------------------------------------------------
// Workflow
// ---------------------------------------------------------------------------

/**
 * Validate and persist one operator knowledge batch.
 *
 * Failures before step 4 (invalid request, unknown mission, denied persistence,
 * missing family, unknown evidence) leave no trace. Afterwards the session run
 * exists: a rejected batch closes it as `failed` with a `validation-rejected`
 * failure and persists no record; CHANDRA's deny audit remains inspectable.
 */
/** Hypothesis tested by each persisted target that a prediction of this batch refers to. */
function loadPersistedTargetHypotheses(
  store: MonolithStore,
  missionId: MissionId,
  request: KnowledgeRequest,
): Map<string, HypothesisId | null> {
  const hypotheses = new Map<string, HypothesisId | null>();
  for (const action of request.actions) {
    if (action.type !== "prediction" || action.hypothesisId !== undefined || hypotheses.has(action.targetId)) continue;
    const record = store.getKnowledgeRecord(missionId, action.targetId);
    hypotheses.set(action.targetId, record?.kind === "prediction-target" ? record.hypothesisId : null);
  }
  return hypotheses;
}

export function commitKnowledge(input: CommitKnowledgeInput): KnowledgeCommitResult {
  const { store, supervisor, request, now } = input;
  let runId: RunId = input.runId;
  const missionId = request.missionId;

  // 1. Request shape: a malformed request never becomes a record or a session.
  const shapeIssues = requestIssues(request);
  if (shapeIssues.length > 0) {
    throw new KnowledgeWorkflowError(
      "invalid-request",
      `Invalid knowledge request for mission "${missionId}" (${shapeIssues.length} issue(s)).`,
      { issues: shapeIssues },
    );
  }

  // 2. Mission boundary and CHANDRA authorization of local persistence.
  const mission = store.getMission(missionId);
  if (!mission) {
    throw new KnowledgeWorkflowError("mission-not-found", `Mission "${missionId}" was not found.`);
  }
  const persistCapability = supervisor.authorizeCapability({
    missionId,
    runId: null,
    capability: "persistence.local",
    now,
  });
  if (!persistCapability.allowed) {
    if (supervisor.getPolicy().missionId === missionId) store.recordAudit(persistCapability.audit);
    throw new KnowledgeWorkflowError(
      "capability-denied",
      `CHANDRA denied local persistence for mission "${missionId}" (${persistCapability.reasonCode}): ${persistCapability.reason}`,
    );
  }

  // 3. Family and evidence resolve before a session exists. An omitted or null family means "not chosen by
  //    the operator" and falls back to the mission's recorded family; a family is never inferred.
  const missionFamily =
    request.missionFamily != null ? request.missionFamily : (mission.missionFamily ?? null);
  const needsFamily = request.actions.some(
    (action) => action.type === "target" || action.type === "prediction" || action.type === "outcome",
  );
  if (needsFamily && missionFamily === null) {
    throw new KnowledgeWorkflowError(
      "mission-family-unspecified",
      `Targets, predictions and outcomes require a mission family; mission "${missionId}" has none recorded.`,
    );
  }
  const evidenceById = new Map<EvidenceId, EvidenceRecord>();
  const locators = new Map<EvidenceId, EvidenceLocator>();
  for (const selection of request.evidence) {
    if (evidenceById.has(selection.evidenceId)) continue;
    const stored = store.getEvidence(missionId, selection.evidenceId);
    if (!stored) {
      throw new KnowledgeWorkflowError(
        "evidence-not-found",
        `Evidence "${selection.evidenceId}" was not found in mission "${missionId}".`,
      );
    }
    evidenceById.set(selection.evidenceId, stored);
    locators.set(
      selection.evidenceId,
      selection.locator ?? (request.locatorSyntax === "json-pointer" ? "" : "L1"),
    );
  }

  // 4. Open the session run (child of the latest terminal run of the mission). The embedding
  //    chooses the run id; when a session with that id already exists (two requests derived from
  //    the same instant and operator), a bounded number of suffixed alternatives is tried so that
  //    a collision surfaces as a persistence error rather than joining another session's run.
  const terminalRuns = store.listRuns(missionId).filter((run) => isTerminalRunState(run.state));
  const sessionInput = {
    missionId,
    parentRunId: terminalRuns.at(-1)?.runId ?? null,
    domainId: request.domainId ?? KNOWLEDGE_DOMAIN_ID,
    questionId: request.questionId,
    limits: supervisor.getPolicy().limits,
    now,
  };
  let sessionRun: RunRecord | null = null;
  for (let attempt = 0; sessionRun === null; attempt += 1) {
    if (attempt >= MAX_SESSION_ID_ATTEMPTS) {
      throw new KnowledgeWorkflowError(
        "transition-denied",
        `Could not open a knowledge session run for mission "${missionId}": every candidate run id already exists.`,
        { runId: null },
      );
    }
    const candidate = createSessionRun({ runId, ...sessionInput });
    try {
      store.createRun(candidate);
      sessionRun = candidate;
    } catch (error) {
      if (!(error instanceof MonolithPersistenceError) || error.code !== "run-already-exists") throw error;
      runId = `${input.runId}-${attempt + 2}` as RunId;
    }
  }
  const runningSession = transitionRun(
    store,
    supervisor,
    sessionRun,
    "running",
    "knowledge-session-opened",
    `Knowledge session opened for operator "${request.operatorId}".`,
    now,
  );

  // 5. Link the cited evidence to the session and build the records.
  for (const stored of evidenceById.values()) {
    store.ingestEvidence(missionId, runId, { ...stored, runId });
  }
  const scopedEvidence = store.listEvidence(missionId, runId);
  const knownNodes = store.getReasoningNodeIndex(missionId);
  const persistedHeads = new Map<HypothesisId, RevisionHead>();
  for (const node of knownNodes) {
    if (node.nodeKind !== "assessment-revision" || node.chain === null) continue;
    const current = persistedHeads.get(node.chain.hypothesisId);
    if (current !== undefined && current.revisionNumber >= node.chain.revisionNumber) continue;
    const record = store.getReasoningRecord(missionId, node.nodeId);
    persistedHeads.set(node.chain.hypothesisId, {
      revisionId: node.nodeId,
      revisionNumber: node.chain.revisionNumber,
      contentDigest: record?.kind === "assessment-revision" ? revisionContentDigest(record) : null,
    });
  }
  const persistedHypotheses = new Map<HypothesisId, HypothesisRecord>();
  for (const node of knownNodes) {
    if (node.nodeKind !== "hypothesis") continue;
    const record = store.getReasoningRecord(missionId, node.nodeId);
    if (record?.kind === "hypothesis") persistedHypotheses.set(node.nodeId, record);
  }
  const built = buildRecords({
    request,
    runId,
    now,
    domainId: sessionRun.pinned.domainId,
    domainRevision: sessionRun.pinned.domainRevision,
    dcsVersion: sessionRun.pinned.dcsVersion,
    familyFields: missionFamily === null ? {} : { missionFamily },
    missionFamily,
    attribution: {
      sourceKind: "operator",
      operatorId: request.operatorId,
      suppliedAt: now,
      verificationStatus: "unverified-operator-input",
    },
    evidenceById,
    locators,
    persistedHeads,
    persistedHypotheses,
    persistedTargetHypotheses: loadPersistedTargetHypotheses(store, missionId, request),
  });

  // 6. CHANDRA validates both record sets; every decision is audited.
  const permittedHistoricalRunIds = new Set(store.listTerminalRunIds(missionId));
  const runs = store.listRuns(missionId);
  const decisions: KnowledgeDecision[] = [];
  if (built.reasoningRecords.length > 0) {
    decisions.push(
      supervisor.validateReasoningRecordSet({
        records: built.reasoningRecords,
        currentRun: runningSession,
        lookupRun: (candidateRunId) => runs.find((candidate) => candidate.runId === candidateRunId) ?? null,
        knownNodes,
        // Knowledge sessions record operator input only; no model-generated records exist.
        modelOriginatedNodeIds: new Set<string>(),
        scopedEvidence,
        locatorSyntax: request.locatorSyntax,
        now,
        permittedHistoricalRunIds,
      }),
    );
  }
  let ledgerDecision: KnowledgeRecordSetValidationDecision | null = null;
  if (built.ledgerRecords.length > 0) {
    ledgerDecision = supervisor.validateKnowledgeRecordSet({
      records: built.ledgerRecords,
      currentRun: runningSession,
      permittedHistoricalRunIds,
      // Ledger references may resolve to hypotheses and revisions of this same batch.
      knownNodes: [...knownNodes, ...built.reasoningRecords.map(toReasoningNodeIndexEntry)],
      knownLedger: store.getKnowledgeLedgerIndex(missionId),
      scopedEvidence,
      locatorSyntax: request.locatorSyntax,
      now,
    });
    decisions.push(ledgerDecision);
  }
  for (const decision of decisions) {
    input.onDecision?.(decision);
    store.recordAudit(decision.audit);
  }

  const rejected = decisions.filter((decision) => !decision.valid);
  if (rejected.length > 0) {
    const issues = rejected.flatMap((decision) => [...decision.issues]);
    const message = `CHANDRA rejected the knowledge batch for run "${runId}" (${rejected
      .map((decision) => decision.code)
      .join(", ")}).`;
    transitionRun(store, supervisor, runningSession, "failed", "validation-rejected", message, now, {
      code: "validation-rejected",
      message,
      stage: "knowledge-validation",
      retryable: false,
      resumable: false,
      occurredAt: now,
    });
    throw new KnowledgeWorkflowError("validation-rejected", message, { issues, runId, decisions });
  }

  // 7. Atomic persistence inside MONOLITH, then close the session.
  let persisted: ReturnType<MonolithStore["recordKnowledgeBatch"]>;
  try {
    persisted = store.recordKnowledgeBatch({
      missionId,
      runId,
      reasoningRecords: built.reasoningRecords,
      // Every validated ledger record reaches the transaction, including ones CHANDRA recognised as
      // identical resubmissions: the integrity check inside the transaction is the single authority on
      // what is new and what was already recorded.
      ledgerRecords: ledgerDecision === null ? [] : [...ledgerDecision.records, ...ledgerDecision.alreadyRecorded],
      permittedHistoricalRunIds: [...permittedHistoricalRunIds],
    });
  } catch (error) {
    failSession(store, supervisor, runningSession, "persistence-failed", error, now);
    throw error;
  }
  transitionRun(
    store,
    supervisor,
    runningSession,
    "completed",
    "knowledge-session-completed",
    `Knowledge session recorded ${persisted.reasoning.recorded.length} reasoning record(s) and ${persisted.knowledge.recorded.length} ledger record(s) (${persisted.reasoning.alreadyRecorded + persisted.knowledge.alreadyRecorded} identical resubmission(s) ignored).`,
    now,
  );
  return {
    missionId,
    runId,
    reasoning: persisted.reasoning,
    knowledge: persisted.knowledge,
    hypothesisIds: built.hypothesisIds,
    revisionIds: built.revisionIds,
    ledgerRecordIds: built.ledgerRecordIds,
  };
}
