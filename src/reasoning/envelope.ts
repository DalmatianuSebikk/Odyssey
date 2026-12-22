/**
 * Adapts a deterministic mathematical primitive into a `ReasoningResultEnvelope`.
 *
 * The envelope is the stable reasoning interface: algorithm identity and
 * version, canonical input identity, computation status, result and unit,
 * assumptions, normalization conventions, limitations and computational
 * metadata. Explanations are produced here, without a provider call.
 *
 * Conventions:
 * - A computed measurement is not a probability and is never an evidence
 *   state: math envelopes always carry `evidenceState: null` and an explicit
 *   unavailable-uncertainty record.
 * - Cancelled, unavailable and failed computations carry no measurement and no
 *   mathematical detail, so they can never be read as negative evidence.
 * - A cache key is content-addressed and issued only for outcomes determined
 *   by the input alone (computed or a deterministic rejection).
 * - `resultId` depends on mission, producing run, algorithm, version and the
 *   canonical input digest, so identical inputs are reproducible while
 *   wall-clock duration and `recordedAt` stay outside the identity.
 */
import {
  type ComputationStatus,
  type DerivationRef,
  type EvidenceReference,
  type IsoTimestamp,
  type MathematicalResultDetail,
  type MissionFamily,
  type MissionId,
  type QuantitativeMeasurement,
  type ReasoningResultEnvelope,
  type RunId,
  createUnavailableUncertainty,
  deriveReasoningResultId,
  hashCanonicalValue,
  isInputDeterminedStatus,
} from "../contracts/index.ts";
import {
  DEFAULT_MATH_PRIMITIVE_LIMITS,
  type CancelCheck,
  type MathPrimitiveLimits,
  shouldAbort,
  toCanonicalInput,
} from "./numerical.ts";
import { type MathPrimitive, type MathPrimitiveInput, type UncomputedStatus } from "./primitives.ts";
import { durationBetween, requireComputeIdentity } from "./compute-support.ts";

const CANCEL_REASON =
  "Computation was cancelled before a value was reported; no partial result is kept.";

const COMPLETED_UNCERTAINTY_REASON =
  "Deterministic measurement; no statistical model assigns a probability to this value.";

export interface MathComputeContext {
  readonly missionId: MissionId;
  /** Producing run; immutable once the envelope is recorded. */
  readonly runId: RunId;
  readonly domainId: string;
  readonly missionFamily?: MissionFamily;
  /** Upstream reasoning or evidence nodes this result derives from. */
  readonly inputRefs?: readonly DerivationRef[];
  readonly evidenceRefs?: readonly EvidenceReference[];
  readonly recordedAt: IsoTimestamp;
  /** Cooperative cancellation; checked before and after the computation. */
  readonly signal?: AbortSignal;
  /** Explicitly raised or lowered bounds; unspecified bounds keep their defaults. */
  readonly limits?: Partial<MathPrimitiveLimits>;
  /** Wall-clock source in milliseconds. Defaults to `Date.now`. */
  readonly clock?: () => number;
}

type ResolvedOutcome =
  | {
      readonly kind: "computed";
      readonly measurement: QuantitativeMeasurement;
      readonly mathematical: MathematicalResultDetail;
      readonly interpretation: string;
    }
  | {
      readonly kind: "uncomputed";
      readonly status: UncomputedStatus;
      readonly reason: string;
      readonly boundedLimitApplied: boolean;
    };

function resolveLimits(overrides: Partial<MathPrimitiveLimits> | undefined): MathPrimitiveLimits {
  return overrides === undefined
    ? DEFAULT_MATH_PRIMITIVE_LIMITS
    : { ...DEFAULT_MATH_PRIMITIVE_LIMITS, ...overrides };
}

/**
 * Collapses the primitive outcome and the cancellation state into one
 * unambiguous outcome. A computation that finished after the caller cancelled
 * does not publish its value.
 */
function resolveOutcome(
  evaluation: ReturnType<MathPrimitive["evaluate"]> | undefined,
  cancelledNow: boolean,
): ResolvedOutcome {
  if (cancelledNow || evaluation === undefined) {
    return { kind: "uncomputed", status: "cancelled", reason: CANCEL_REASON, boundedLimitApplied: false };
  }
  if (evaluation.status === "computed") {
    return {
      kind: "computed",
      measurement: evaluation.measurement,
      mathematical: evaluation.mathematical,
      interpretation: evaluation.interpretation,
    };
  }
  return {
    kind: "uncomputed",
    status: evaluation.status,
    reason: evaluation.reason,
    boundedLimitApplied: evaluation.boundedLimitApplied,
  };
}

/**
 * Evaluate a primitive and wrap the outcome in a reasoning envelope. This
 * function performs no validation of `inputRefs` or `evidenceRefs`; reference
 * integrity, mission scope and trust attribution are enforced when the
 * record set is validated and persisted.
 */
export function computeMathPrimitive<P extends MathPrimitive>(
  primitive: P,
  input: MathPrimitiveInput<P>,
  context: MathComputeContext,
): ReasoningResultEnvelope {
  requireComputeIdentity(context, "computeMathPrimitive");
  const { algorithm } = primitive;
  const inputDigest = hashCanonicalValue(toCanonicalInput(input));
  const cacheKey = hashCanonicalValue([algorithm.algorithmId, algorithm.version, inputDigest]);
  const cancel: CancelCheck = () => context.signal?.aborted === true;
  const clock = context.clock ?? Date.now;

  const startedAt = clock();
  const evaluation = shouldAbort(cancel)
    ? undefined
    : primitive.evaluate(input, resolveLimits(context.limits), cancel);
  const durationMs = durationBetween(clock, startedAt);
  const outcome = resolveOutcome(evaluation, shouldAbort(cancel));

  const status: ComputationStatus = outcome.kind === "computed" ? "computed" : outcome.status;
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
    evaluationMode: "deterministic-symbolic",
    inputRefs: context.inputRefs ?? [],
    evidenceRefs: context.evidenceRefs ?? [],
    evidenceState: null,
    measurement: outcome.kind === "computed" ? outcome.measurement : null,
    ...(outcome.kind === "computed" ? { mathematical: outcome.mathematical } : {}),
    uncertainty:
      outcome.kind === "computed"
        ? createUnavailableUncertainty({ reasonCode: "unavailable-model", reason: COMPLETED_UNCERTAINTY_REASON })
        : createUnavailableUncertainty({ reasonCode: outcome.status, reason: outcome.reason }),
    assumptions: primitive.assumptions,
    applicabilityConditions: primitive.applicabilityConditions,
    interpretation:
      outcome.kind === "computed"
        ? outcome.interpretation
        : `No value was computed (${outcome.status}): ${outcome.reason}`,
    limitations: primitive.limitations,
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
