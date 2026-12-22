/**
 * Adapts a deterministic statistical operation into a `ReasoningResultEnvelope`
 * (M3.2A).
 *
 * The envelope is the stable reasoning interface, reused unchanged: algorithm
 * identity and version, canonical input identity, computation status, result
 * and unit, assumptions, normalization conventions, limitations and
 * computational metadata. Explanations are produced here, without a provider
 * call.
 *
 * Conventions:
 * - Every operation runs in the `experimental-probabilistic` evaluation mode
 *   under a caller-declared parameter origin. There is no default origin.
 * - `evidenceState` is always null: a computed probability is a number under
 *   assumptions, never a four-valued evidence state.
 * - `measurement` carries the headline value only when it is a finite real
 *   number. An exact mathematical infinity lives in `mathematical.result` as
 *   an explicit extended-real kind and the normalization explains why the
 *   measurement is null.
 * - Only an operation that declares an experimental posterior receives an
 *   `experimental` uncertainty record with structured parameter provenance.
 *   Every other computed value, and every uncomputed outcome, carries an
 *   explicit unavailable-uncertainty record, so it can never be read as a
 *   probability or as negative evidence.
 * - Cancelled computations carry no measurement and no mathematical detail.
 * - `resultId` depends on mission, producing run, algorithm, version and the
 *   canonical input digest; duration and `recordedAt` stay outside identity.
 */
import {
  type ComputationStatus,
  type DerivationRef,
  type EvidenceReference,
  type IsoTimestamp,
  type MathematicalResultDetail,
  type MissionFamily,
  type MissionId,
  type ParameterProvenanceRecord,
  type ReasoningResultEnvelope,
  type RunId,
  type StatisticalModelVersionRef,
  type UncertaintyRepresentation,
  createUnavailableUncertainty,
  deriveReasoningResultId,
  hashCanonicalValue,
  isInputDeterminedStatus,
} from "../contracts/index.ts";
import { type CancelCheck, shouldAbort, toCanonicalInput } from "./numerical.ts";
import { durationBetween, requireComputeIdentity } from "./compute-support.ts";
import {
  DEFAULT_STATISTICAL_OPERATION_LIMITS,
  type StatisticalComputed,
  type StatisticalEvaluation,
  type StatisticalOperation,
  type StatisticalOperationInput,
  type StatisticalOperationLimits,
  type StatisticalUncomputedStatus,
  isPlainRecord,
  measurementOf,
  noMeasurementNote,
} from "./statistical-types.ts";

/**
 * Declared origin of every supplied parameter. Experimental mathematics has
 * exactly these two origins in M3.2A; "empirically-estimated" requires the
 * persistent estimation records of M3.2C and is refused here.
 */
export type ParameterSource =
  | { readonly kind: "experimental-assumption"; readonly source: string }
  | { readonly kind: "operator-supplied"; readonly source: string };

export interface StatisticalComputeContext {
  readonly missionId: MissionId;
  /** Producing run; immutable once the envelope is recorded. */
  readonly runId: RunId;
  readonly domainId: string;
  readonly missionFamily?: MissionFamily;
  /** Upstream reasoning or evidence nodes this result derives from. */
  readonly inputRefs?: readonly DerivationRef[];
  readonly evidenceRefs?: readonly EvidenceReference[];
  readonly recordedAt: IsoTimestamp;
  /**
   * Cooperative cancellation. The signal is read before the computation, at the
   * poll points of the operation's bounded loops and after the computation; a
   * value produced after an abort is discarded. Operations run synchronously on
   * the event loop, so no other task can flip the signal while a computation is
   * on the stack: there is no runtime preemption of a running computation.
   */
  readonly signal?: AbortSignal;
  /** Explicitly raised or lowered bounds; unspecified bounds keep their defaults. */
  readonly limits?: Partial<StatisticalOperationLimits>;
  /** Wall-clock source in milliseconds. Defaults to `Date.now`. */
  readonly clock?: () => number;
  /** Origin of every supplied parameter. Mandatory: parameters have no default origin. */
  readonly parameterSource: ParameterSource;
}

type ResolvedOutcome =
  | ({ readonly kind: "computed" } & StatisticalComputed)
  | {
      readonly kind: "uncomputed";
      readonly status: StatisticalUncomputedStatus;
      readonly reason: string;
      readonly boundedLimitApplied: boolean;
    };

const CANCEL_REASON =
  "Computation was cancelled before a value was reported; no partial result is kept.";

const PARAMETER_SOURCE_KINDS: readonly string[] = ["experimental-assumption", "operator-supplied"];

/** A missing or undeclared parameter origin is a caller programming error. */
export function requireParameterSource(source: ParameterSource, caller: string): void {
  if (
    !isPlainRecord(source) ||
    typeof source["kind"] !== "string" ||
    !PARAMETER_SOURCE_KINDS.includes(source["kind"]) ||
    typeof source["source"] !== "string" ||
    source["source"].trim().length === 0
  ) {
    throw new TypeError(
      `${caller} requires parameterSource { kind: "experimental-assumption" | "operator-supplied", source } with a non-empty source; parameters have no default origin.`,
    );
  }
}

function resolveLimits(overrides: Partial<StatisticalOperationLimits> | undefined): StatisticalOperationLimits {
  return overrides === undefined
    ? DEFAULT_STATISTICAL_OPERATION_LIMITS
    : { ...DEFAULT_STATISTICAL_OPERATION_LIMITS, ...overrides };
}

/**
 * Collapses the operation outcome and the cancellation state into one
 * unambiguous outcome. A computation that finished after the caller cancelled
 * does not publish its value.
 */
function resolveOutcome(evaluation: StatisticalEvaluation | undefined, cancelledNow: boolean): ResolvedOutcome {
  if (cancelledNow || evaluation === undefined) {
    return { kind: "uncomputed", status: "cancelled", reason: CANCEL_REASON, boundedLimitApplied: false };
  }
  if (evaluation.status === "computed") {
    return { kind: "computed", ...evaluation };
  }
  return {
    kind: "uncomputed",
    status: evaluation.status,
    reason: evaluation.reason,
    boundedLimitApplied: evaluation.boundedLimitApplied,
  };
}

function modelVersionOf(
  operation: StatisticalOperation,
  parameterDigest: ReturnType<typeof hashCanonicalValue>,
): StatisticalModelVersionRef {
  return {
    modelId: operation.algorithm.algorithmId,
    version: operation.algorithm.version,
    lifecycleState: "candidate",
    parameterDigest,
  };
}

/**
 * Uncertainty of the outcome. An explicitly experimental posterior is the
 * only value that is a probability; its provenance record is a declaration by
 * the supplier, never evidence that the parameters are reliable.
 */
function uncertaintyOf(
  operation: StatisticalOperation,
  outcome: ResolvedOutcome,
  parameterSource: ParameterSource,
): UncertaintyRepresentation {
  if (outcome.kind !== "computed") {
    return createUnavailableUncertainty({ reasonCode: outcome.status, reason: outcome.reason });
  }
  const claim = operation.probabilityClaim;
  if (claim.kind === "none") {
    return createUnavailableUncertainty({
      reasonCode: "unavailable-model",
      reason: `${claim.reason} No statistical model assigns a probability to this value.`,
    });
  }
  const { primary } = outcome;
  if (primary === null || primary.kind !== "finite" || primary.value < 0 || primary.value > 1) {
    return createUnavailableUncertainty({
      reasonCode: "unavailable-model",
      reason:
        "The operation declares an experimental posterior, but its headline value is not a finite probability in [0, 1]; no probability is reported.",
    });
  }
  const parameterDigest = hashCanonicalValue(outcome.parameters.map((parameter) => [parameter.name, parameter.value]));
  const modelVersion = modelVersionOf(operation, parameterDigest);
  const provenance: ParameterProvenanceRecord = {
    kind: parameterSource.kind,
    source: parameterSource.source,
    model: modelVersion,
    parameters: outcome.parameters.map((parameter) => ({
      name: parameter.name,
      value: parameter.value,
      origin: parameterSource.kind,
      note: parameter.note,
    })),
    estimation: null,
    assumptions: operation.assumptions,
    limitations: operation.limitations,
    reason: null,
  };
  return {
    mode: "experimental",
    probabilityAvailable: true,
    probability: primary.value,
    calibrated: false,
    modelVersion,
    parameterProvenance: `Experimental and uncalibrated: every parameter was supplied explicitly and declared as ${parameterSource.kind} "${parameterSource.source}". Nothing was estimated from records; declaring a source is not evidence that the parameters are reliable.`,
    provenance,
    assumptions: operation.assumptions,
    limitations: operation.limitations,
  };
}

/**
 * Evaluate an operation and wrap the outcome in a reasoning envelope. This
 * function performs no validation of `inputRefs` or `evidenceRefs`; reference
 * integrity, mission scope and trust attribution are enforced when the
 * record set is validated and persisted.
 */
export function computeStatisticalOperation<O extends StatisticalOperation>(
  operation: O,
  input: StatisticalOperationInput<O>,
  context: StatisticalComputeContext,
): ReasoningResultEnvelope {
  requireComputeIdentity(context, "computeStatisticalOperation");
  requireParameterSource(context.parameterSource, "computeStatisticalOperation");
  const { algorithm } = operation;
  const inputDigest = hashCanonicalValue(toCanonicalInput(input));
  const cacheKey = hashCanonicalValue([algorithm.algorithmId, algorithm.version, inputDigest]);
  const cancel: CancelCheck = () => context.signal?.aborted === true;
  const clock = context.clock ?? Date.now;

  const startedAt = clock();
  const evaluation = shouldAbort(cancel)
    ? undefined
    : operation.evaluate(input, resolveLimits(context.limits), cancel);
  const durationMs = durationBetween(clock, startedAt);
  const outcome = resolveOutcome(evaluation, shouldAbort(cancel));

  const status: ComputationStatus = outcome.kind === "computed" ? "computed" : outcome.status;
  const measurement = outcome.kind === "computed" ? measurementOf(outcome, operation) : null;
  let mathematical: MathematicalResultDetail | undefined;
  if (outcome.kind === "computed") {
    mathematical =
      measurement === null
        ? { ...outcome.mathematical, normalization: [...outcome.mathematical.normalization, noMeasurementNote(outcome)] }
        : outcome.mathematical;
  }
  return {
    kind: "reasoning-result",
    resultId: deriveReasoningResultId({
      missionId: context.missionId,
      runId: context.runId,
      algorithmId: algorithm.algorithmId,
      algorithmVersion: algorithm.version,
      inputDigest,
    }),
    missionId: context.missionId,
    runId: context.runId,
    domainId: context.domainId,
    ...(context.missionFamily === undefined ? {} : { missionFamily: context.missionFamily }),
    algorithm,
    status,
    evaluationMode: "experimental-probabilistic",
    inputRefs: context.inputRefs ?? [],
    evidenceRefs: context.evidenceRefs ?? [],
    evidenceState: null,
    measurement,
    ...(mathematical === undefined ? {} : { mathematical }),
    uncertainty: uncertaintyOf(operation, outcome, context.parameterSource),
    assumptions: operation.assumptions,
    applicabilityConditions: operation.applicabilityConditions,
    interpretation:
      outcome.kind === "computed"
        ? outcome.interpretation
        : `No value was computed (${outcome.status}): ${outcome.reason}`,
    limitations: operation.limitations,
    computationalMetadata: {
      deterministic: true,
      inputDigest,
      cacheKey: isInputDeterminedStatus(status) ? cacheKey : null,
      durationMs,
      boundedLimitApplied: outcome.kind === "computed" ? false : outcome.boundedLimitApplied,
      llmCallsUsed: 0,
    },
    recordedAt: context.recordedAt,
  };
}
