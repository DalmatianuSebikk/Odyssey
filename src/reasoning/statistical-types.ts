/**
 * Shared shape of a deterministic statistical operation (M3.2A).
 *
 * A statistical operation is a sibling of the M3.1B measurement primitives:
 * it shares the trusted registry, the `ReasoningResultEnvelope`, computation
 * statuses, versioned identities, canonical input identity, cooperative
 * cancellation and bounded computation. It differs in three deliberate ways:
 *
 * - Results may be meaningful infinities (probability 0 or 1, a zero
 *   likelihood ratio, an incorrect certain prediction). Those are carried as
 *   explicit `ExtendedReal` kinds inside `mathematical.result`; the envelope's
 *   `measurement` stays finite or is null.
 * - Every operation runs in the `experimental-probabilistic` evaluation mode.
 *   Parameters are supplied by the caller under an explicit origin
 *   declaration; nothing is estimated from mission records in M3.2A.
 * - A posterior operation states an explicitly experimental probability claim
 *   (`probabilityClaim`); every other operation explains why its value is not
 *   a probability of an event.
 *
 * Pure functions only: no provider inference, network access, external
 * execution, persistence or new privileges. Changing a formula, a convention
 * or bound behaviour requires a version change.
 */
import type {
  AlgorithmIdentity,
  ComputationStatus,
  MathematicalResultDetail,
  QuantitativeMeasurement,
  ReasoningResultValue,
} from "../contracts/index.ts";
import type { CancelCheck } from "./numerical.ts";
import { type ExtendedReal, formatExtendedReal } from "./extended-real.ts";

/** Version shared by every statistical operation in the catalog. */
export const STATISTICAL_OPERATION_VERSION = "1.0.0";

export const STATISTICAL_FAMILIES = [
  { id: "probability-odds", label: "Probability, odds and log-odds" },
  { id: "bayesian-inference", label: "Bayesian inference" },
  { id: "sensitivity-analysis", label: "Sensitivity analysis" },
  { id: "prediction-loss", label: "Statistical prediction loss" },
  { id: "parameter-estimation", label: "Statistical parameter estimation" },
] as const;

export type StatisticalFamily = (typeof STATISTICAL_FAMILIES)[number]["id"];

/**
 * Upper bounds on operation work and input sizes. Exceeding a bound yields
 * `invalid-input` with `boundedLimitApplied: true`; nothing is truncated.
 */
export interface StatisticalOperationLimits {
  /** Scored items in one dataset-scoring input. */
  readonly maxDatasetItems: number;
  /** Ordered likelihood-ratio steps in one sequential update. */
  readonly maxSequentialSteps: number;
  /** Characters per free-text field (labels, conditioning notes). */
  readonly maxTextLength: number;
}

export const DEFAULT_STATISTICAL_OPERATION_LIMITS: StatisticalOperationLimits = {
  maxDatasetItems: 1_000_000,
  maxSequentialSteps: 10_000,
  maxTextLength: 2_000,
};

export type StatisticalFieldKind = "number" | "integer" | "probability" | "select" | "text" | "json";

/** Declarative input schema; the Cognition laboratory renders its form from these fields. */
export interface StatisticalField {
  readonly name: string;
  readonly label: string;
  readonly kind: StatisticalFieldKind;
  readonly description: string;
  /** Synthetic example value shown in the laboratory, as text. */
  readonly example: string;
  /** Allowed values when `kind` is "select". */
  readonly options?: readonly string[];
}

/**
 * What the primary value of a computed operation means. A posterior operation
 * declares an experimental probability of its hypothesis; every other
 * operation states why its value is not a probability of an event.
 */
export type ProbabilityClaim =
  | { readonly kind: "experimental-posterior"; readonly description: string }
  | { readonly kind: "none"; readonly reason: string };

/** A parameter the computation consumed; the envelope builder tags it with the declared origin. */
export interface UsedParameter {
  readonly name: string;
  readonly value: ReasoningResultValue;
  readonly note: string | null;
}

export interface StatisticalComputed {
  readonly status: "computed";
  /**
   * Headline value. An exact mathematical infinity is carried as an
   * `ExtendedReal`; null when the value is finite in exact arithmetic but not
   * representable in binary64, or when the operation has no single headline.
   */
  readonly primary: ExtendedReal | null;
  readonly mathematical: MathematicalResultDetail;
  readonly interpretation: string;
  readonly parameters: readonly UsedParameter[];
}

export type StatisticalUncomputedStatus = Exclude<ComputationStatus, "computed">;

export type StatisticalEvaluation =
  | StatisticalComputed
  | {
      readonly status: StatisticalUncomputedStatus;
      readonly reason: string;
      readonly boundedLimitApplied: boolean;
    };

export interface StatisticalOperation<TInput = unknown> {
  readonly algorithm: AlgorithmIdentity;
  readonly family: StatisticalFamily;
  readonly title: string;
  readonly purpose: string;
  /** Human name of the input, used in reasons and interpretations. */
  readonly inputLabel: string;
  readonly fields: readonly StatisticalField[];
  /**
   * Synthetic demonstration input. The laboratory identifies a result as synthetic
   * only when the demonstration was invoked (M3.2B); an operator input that happens
   * to be numerically identical stays operator-supplied.
   */
  readonly demonstrationInput: unknown;
  readonly demonstrationNote: string;
  /** Unit and scale of `primary` when it is finite. */
  readonly unit: string;
  readonly scaleDescription: string;
  /** Human-readable formula or evaluation method; deterministic explanation. */
  readonly method: string;
  /** Boundary values, saturation and overflow behaviour an operator must know to read the result. */
  readonly numericalBoundaries: readonly string[];
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly limitations: readonly string[];
  readonly probabilityClaim: ProbabilityClaim;
  // Method syntax keeps operations with different input types assignable to
  // the catalog's element type under strictFunctionTypes.
  evaluate(input: TInput, limits: StatisticalOperationLimits, cancel: CancelCheck): StatisticalEvaluation;
}

export function statisticalIdentity(algorithmId: string): AlgorithmIdentity {
  return { algorithmId, version: STATISTICAL_OPERATION_VERSION, category: "probabilistic" };
}

/** Static input type of a specific statistical operation. */
export type StatisticalOperationInput<O> = O extends StatisticalOperation<infer TInput> ? TInput : never;

export function statisticalComputed(input: {
  readonly primary: ExtendedReal | null;
  readonly unit: string;
  readonly scaleDescription: string;
  readonly method: string;
  readonly result: MathematicalResultDetail["result"];
  readonly normalization: readonly string[];
  readonly interpretation: string;
  readonly parameters: readonly UsedParameter[];
}): StatisticalEvaluation {
  return {
    status: "computed",
    primary: input.primary,
    mathematical: { result: input.result, normalization: input.normalization, method: input.method },
    interpretation: input.interpretation,
    parameters: input.parameters,
  };
}

/** Measurement for the envelope: present only when the headline value is a finite real number. */
export function measurementOf(
  evaluation: StatisticalComputed,
  operation: StatisticalOperation,
): QuantitativeMeasurement | null {
  const { primary } = evaluation;
  return primary !== null && primary.kind === "finite"
    ? { value: primary.value, unit: operation.unit, scaleDescription: operation.scaleDescription }
    : null;
}

/** Normalization note explaining why a computed envelope carries no measurement. */
export function noMeasurementNote(evaluation: StatisticalComputed): string {
  const { primary } = evaluation;
  if (primary === null) {
    return "No single finite headline value: every result is reported in the structured result above; no measurement is summarised.";
  }
  return `The headline value is ${formatExtendedReal(primary)}: an exact mathematical value that has no finite measurement. It is carried only as an explicit extended-real kind in the structured result.`;
}

export function statisticalNotComputed(
  status: StatisticalUncomputedStatus,
  reason: string,
  boundedLimitApplied = false,
): StatisticalEvaluation {
  return { status, reason, boundedLimitApplied };
}

/** Exceeding a configured bound: the input is rejected, never truncated. */
export function statisticalBoundExceeded(
  limitName: keyof StatisticalOperationLimits,
  limit: number,
  observed: number,
  subject: string,
): StatisticalEvaluation {
  return statisticalNotComputed(
    "invalid-input",
    `${subject} is ${observed}, above the configured bound ${limitName} = ${limit}. Work stays bounded and no value is computed; raise the limit explicitly if the input is legitimate.`,
    true,
  );
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The operation input as a field map; a non-object input yields no fields, so every required field reports missing. */
export function inputRecord(value: unknown): Record<string, unknown> {
  return isPlainRecord(value) ? value : {};
}
