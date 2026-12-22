/**
 * Shared shape of a deterministic mathematical primitive (M3.1B).
 *
 * A primitive is domain-independent, performs no provider inference, network
 * access or external execution, and returns either a computed measurement with
 * structured detail or an explicit non-computed status with a reason. Default
 * values are never substituted for undefined results.
 *
 * Every algorithm carries an explicit identity and version. Changing a formula,
 * a convention or bound behaviour requires a version change so cached or
 * persisted results stay attributable to the computation that produced them.
 */
import type {
  AlgorithmIdentity,
  ComputationStatus,
  MathematicalResultDetail,
  QuantitativeMeasurement,
} from "../contracts/index.ts";
import type { CancelCheck, MathPrimitiveLimits } from "./numerical.ts";

/** Version shared by every primitive in the catalog. */
export const MATH_PRIMITIVE_VERSION = "1.0.0";

export const UNIT_SAME_AS_INPUT = "same-as-input";
export const UNIT_SQUARED_INPUT = "squared(same-as-input)";
export const UNIT_STANDARD_DEVIATIONS = "standard-deviations";
export const UNIT_CODE_POINTS = "code-points";
export const UNIT_RATIO = "ratio";
export const UNIT_BITS = "bits";
export const UNIT_COUNT = "count";

export type UncomputedStatus = Exclude<ComputationStatus, "computed">;

/** Primitive-level outcome; converted into a `ReasoningResultEnvelope` by the caller. */
export type PrimitiveEvaluation =
  | {
      readonly status: "computed";
      readonly measurement: QuantitativeMeasurement;
      readonly mathematical: MathematicalResultDetail;
      readonly interpretation: string;
    }
  | {
      readonly status: UncomputedStatus;
      readonly reason: string;
      readonly boundedLimitApplied: boolean;
    };

export interface MathPrimitive<TInput = unknown> {
  readonly algorithm: AlgorithmIdentity;
  /** Human name of the input, used in reasons and interpretations. */
  readonly inputLabel: string;
  readonly unit: string;
  readonly scaleDescription: string;
  /** Human-readable formula or evaluation method; deterministic explanation. */
  readonly method: string;
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly limitations: readonly string[];
  // Method syntax keeps primitives with different input types assignable to
  // the catalog's element type under strictFunctionTypes.
  evaluate(input: TInput, limits: MathPrimitiveLimits, cancel: CancelCheck): PrimitiveEvaluation;
}

export function mathIdentity(algorithmId: string): AlgorithmIdentity {
  return { algorithmId, version: MATH_PRIMITIVE_VERSION, category: "measurement" };
}

export function computedDetail(input: {
  readonly value: number;
  readonly unit: string;
  readonly scaleDescription: string;
  readonly method: string;
  readonly result: MathematicalResultDetail["result"];
  readonly normalization: readonly string[];
  readonly interpretation: string;
}): PrimitiveEvaluation {
  return {
    status: "computed",
    measurement: {
      value: input.value,
      unit: input.unit,
      scaleDescription: input.scaleDescription,
    },
    mathematical: {
      result: input.result,
      normalization: input.normalization,
      method: input.method,
    },
    interpretation: input.interpretation,
  };
}

export function notComputed(status: UncomputedStatus, reason: string, boundedLimitApplied = false): PrimitiveEvaluation {
  return { status, reason, boundedLimitApplied };
}

/** Exceeding a configured bound: the input is rejected, never truncated. */
export function boundExceeded(
  limitName: keyof MathPrimitiveLimits,
  limit: number,
  observed: number,
  subject: string,
): PrimitiveEvaluation {
  return notComputed(
    "invalid-input",
    `${subject} is ${observed}, above the configured bound ${limitName} = ${limit}. Work stays bounded and no value is computed; raise the limit explicitly if the input is legitimate.`,
    true,
  );
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Deterministic number rendering for reasons and interpretations. */
export function formatNumber(value: number): string {
  return String(value);
}
