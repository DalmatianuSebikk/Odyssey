/**
 * Numerical foundations for the deterministic mathematical primitive library.
 *
 * Conventions shared by every primitive:
 * - Inputs must be finite numbers. NaN, ±Infinity, `undefined` or wrong-typed
 *   values are `invalid-input`; nothing is substituted for them.
 * - Division by zero is reported, never replaced by 0, 1 or any default.
 * - A non-finite computed result (overflow) is `invalid-input`, never Infinity.
 * - Cancellation is cooperative: long loops poll a caller-supplied predicate
 *   and return `cancelled` without reporting a partial value.
 *
 * Pure functions only: no provider, network, persistence or external execution.
 */

/**
 * Upper bounds on primitive work and input sizes. Exceeding a bound yields
 * `invalid-input` with `boundedLimitApplied: true`; nothing is truncated.
 * Callers may raise limits explicitly for legitimate large inputs.
 */
export interface MathPrimitiveLimits {
  /** Numeric observations or categorical symbols in one input. */
  readonly maxSamples: number;
  /** Code points per string. */
  readonly maxStringLength: number;
  /** Cells of a pairwise dynamic-programming matrix, (m + 1) * (n + 1). */
  readonly maxPairwiseCells: number;
  /** Elements per set input and per declared category universe. */
  readonly maxSetSize: number;
}

export const DEFAULT_MATH_PRIMITIVE_LIMITS: MathPrimitiveLimits = {
  maxSamples: 1_000_000,
  maxStringLength: 20_000,
  maxPairwiseCells: 4_000_000,
  maxSetSize: 100_000,
};

/** Cooperative cancellation predicate. Must never throw. */
export type CancelCheck = () => boolean;

/** Number of elements processed between cancellation polls. */
export const CANCELLATION_POLL_INTERVAL = 65_536;

/**
 * Primitive-level outcome. Failures name the status the owning
 * `ReasoningResultEnvelope` must carry; they never carry a partial value.
 */
export type NumericResult<T> =
  | { readonly ok: true; readonly value: T; readonly notes: readonly string[] }
  | {
      readonly ok: false;
      readonly status: "inapplicable" | "invalid-input" | "cancelled";
      readonly reason: string;
    };

export function numericFailure(
  status: "inapplicable" | "invalid-input" | "cancelled",
  reason: string,
): NumericResult<never> {
  return { ok: false, status, reason };
}

/** True when the computation must stop before producing a result. */
export function shouldAbort(cancel: CancelCheck | undefined): boolean {
  return cancel !== undefined && cancel();
}

export function cancelledResult(operation: string): NumericResult<never> {
  return numericFailure(
    "cancelled",
    `${operation} was cancelled before completion; no value is reported.`,
  );
}

export type NonFiniteKind = "NaN" | "Infinity" | "-Infinity";

export function classifyNonFinite(value: number): NonFiniteKind | null {
  if (Number.isFinite(value)) {
    return null;
  }
  if (Number.isNaN(value)) {
    return "NaN";
  }
  return value > 0 ? "Infinity" : "-Infinity";
}

/** Human-readable description of an invalid value; never leaks object contents. */
export function describeValue(value: unknown): string {
  if (value === null) {
    return "null";
  }
  switch (typeof value) {
    case "number":
      return classifyNonFinite(value) ?? `number ${String(value)}`;
    case "string":
      return JSON.stringify(value);
    case "undefined":
    case "boolean":
    case "bigint":
    case "symbol":
    case "function":
      return typeof value;
    default:
      return Array.isArray(value) ? "array" : "object";
  }
}

export type SampleCheck =
  | { readonly ok: true; readonly values: readonly number[] }
  | { readonly ok: false; readonly reason: string };

/**
 * Every element must be a finite number. The reason names the first offending
 * index; no element is dropped, replaced or imputed. On success the validated
 * sample is returned with its precise type.
 */
export function checkFiniteSample(values: unknown, label: string): SampleCheck {
  if (!Array.isArray(values)) {
    return {
      ok: false,
      reason: `${label} must be an array of finite numbers; received ${describeValue(values)}.`,
    };
  }
  for (let index = 0; index < values.length; index++) {
    const item: unknown = values[index];
    if (typeof item !== "number" || !Number.isFinite(item)) {
      return {
        ok: false,
        reason: `${label}[${index}] is ${describeValue(item)}; every element must be a finite number. No value is substituted for non-finite or missing input.`,
      };
    }
  }
  return { ok: true, values: values as readonly number[] };
}

export type DivisionResult =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly reason: "division-by-zero" | "result-not-finite" };

/** Division that reports zero denominators and non-finite quotients instead of returning them. */
export function safeDivide(numerator: number, denominator: number): DivisionResult {
  if (denominator === 0) {
    return { ok: false, reason: "division-by-zero" };
  }
  const value = numerator / denominator;
  if (!Number.isFinite(value)) {
    return { ok: false, reason: "result-not-finite" };
  }
  return { ok: true, value };
}

/** Overflow-safe mean of two finite numbers (used for even-count medians). */
export function midpoint(a: number, b: number): number {
  if ((a < 0) === (b < 0)) {
    // Same sign: the difference cannot overflow.
    return a + (b - a) / 2;
  }
  // Opposite signs (or zero): halving cannot overflow.
  return a / 2 + b / 2;
}

/** New ascending array. Every element must already be a finite number. */
export function sortedNumbers(values: readonly number[]): number[] {
  return [...values].sort((left, right) => left - right);
}

/** Bounds-checked element access; the index is always in range when callers are correct. */
export function elementAt<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined) {
    throw new RangeError(`elementAt: index ${index} is out of bounds (${values.length} elements).`);
  }
  return value;
}

// ---------------------------------------------------------------------------
// Input identity
// ---------------------------------------------------------------------------

type Digestable =
  | string
  | number
  | boolean
  | null
  | readonly Digestable[]
  | { readonly [key: string]: Digestable };

/**
 * Canonical, always-serializable stand-in for any input value. Non-finite
 * numbers and non-JSON values are tagged rather than dropped so that two
 * different invalid inputs never share an identity.
 */
export function toDigestable(value: unknown, ancestors: WeakSet<object>): Digestable {
  if (value === null) {
    return null;
  }
  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      return Number.isFinite(value) ? value : { $nonFinite: classifyNonFinite(value) ?? "NaN" };
    case "bigint":
      return { $bigint: String(value) };
    case "undefined":
    case "function":
    case "symbol":
      return { $absent: typeof value };
    default: {
      if (ancestors.has(value)) {
        return { $cyclic: true };
      }
      ancestors.add(value);
      let result: Digestable;
      if (Array.isArray(value)) {
        result = value.map((item: unknown) => toDigestable(item, ancestors));
      } else {
        const record: Record<string, Digestable> = {};
        for (const [key, item] of Object.entries(value)) {
          record[key] = toDigestable(item, ancestors);
        }
        result = record;
      }
      ancestors.delete(value);
      return result;
    }
  }
}

/**
 * Lossless-with-respect-to-distinctness digest of a primitive input. Unlike
 * `canonicalJson`, this never throws: invalid values still receive a stable
 * identity so repeated invalid calls are recognisable.
 *
 * Known limits: `-0` and `0` share an identity, as do objects that differ only
 * in property insertion order (keys are canonicalised).
 */
export function toCanonicalInput(value: unknown): unknown {
  return toDigestable(value, new WeakSet<object>());
}

/** Neumaier compensated summation: retain small terms across cancellation. */
export function compensatedAccumulator(): { add(value: number): void; total(): number } {
  let sum = 0;
  let compensation = 0;
  return {
    add(value: number): void {
      const total = sum + value;
      compensation += Math.abs(sum) >= Math.abs(value) ? (sum - total) + value : (value - total) + sum;
      sum = total;
    },
    total(): number {
      return sum + compensation;
    },
  };
}
