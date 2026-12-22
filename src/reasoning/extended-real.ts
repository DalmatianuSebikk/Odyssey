/**
 * Explicit extended-real numbers for probability mathematics (M3.2A).
 *
 * Probability mathematics produces meaningful infinities: probability 0 has
 * log-odds −∞ and probability 1 has odds +∞; a zero likelihood ratio has
 * log-likelihood −∞; an incorrect certain prediction has infinite log loss.
 * Those values are mathematical facts and are represented here as explicit
 * serializable kinds, never as a finite substitute and never as a non-finite
 * JSON number.
 *
 * A value that is finite in exact arithmetic but outside the binary64 range
 * (computational overflow or underflow) is a different event: it is reported
 * as not representable by the caller (null plus a normalization note, or a
 * rejection) and is never replaced by an infinity.
 *
 * Pure functions only: no provider, network, persistence or external execution.
 */

export type ExtendedReal =
  | { readonly kind: "finite"; readonly value: number }
  | { readonly kind: "positive-infinity" }
  | { readonly kind: "negative-infinity" };

export const POSITIVE_INFINITY: ExtendedReal = { kind: "positive-infinity" };
export const NEGATIVE_INFINITY: ExtendedReal = { kind: "negative-infinity" };

export const EXTENDED_REAL_CONVENTION =
  "Extended-real convention: { kind: \"finite\", value } is an ordinary binary64 number; { kind: \"positive-infinity\" } and { kind: \"negative-infinity\" } are exact mathematical infinities. A value that is finite in exact arithmetic but outside the binary64 range is reported as null with a normalization note, never as an infinity.";

/** Wrap a finite number; throws on a non-finite argument, which must be handled by the caller. */
export function finite(value: number): ExtendedReal {
  if (!Number.isFinite(value)) {
    throw new RangeError(`finite() requires a finite number; received ${String(value)}.`);
  }
  return { kind: "finite", value };
}

export function formatExtendedReal(value: ExtendedReal): string {
  switch (value.kind) {
    case "finite":
      return String(value.value);
    case "positive-infinity":
      return "+infinity";
    default:
      return "-infinity";
  }
}

export function describeExtendedReal(value: ExtendedReal): string {
  switch (value.kind) {
    case "finite":
      return String(value.value);
    case "positive-infinity":
      return "+infinity (an exact mathematical value)";
    default:
      return "-infinity (an exact mathematical value)";
  }
}

export type ExtendedSum =
  | { readonly ok: true; readonly value: ExtendedReal }
  | { readonly ok: false; readonly reason: "overflow" | "indeterminate" };

/** Extended addition of two log-odds values; opposite infinities are indeterminate. */
export function addExtended(left: ExtendedReal, right: ExtendedReal): ExtendedSum {
  if (left.kind === "finite") {
    if (right.kind === "finite") {
      const sum = left.value + right.value;
      // Adding two finite binary64 log-odds cannot overflow: |L| <= 744.45 and |log LR| <= 744.45 per step.
      return Number.isFinite(sum) ? { ok: true, value: finite(sum) } : { ok: false, reason: "overflow" };
    }
    return { ok: true, value: right };
  }
  if (right.kind === "finite") {
    return { ok: true, value: left };
  }
  return left.kind === right.kind
    ? { ok: true, value: left }
    : { ok: false, reason: "indeterminate" };
}

/** Odds for the event of a probability on the closed unit interval; 1 maps to +infinity. */
export function oddsOfProbability(probability: number): ExtendedReal {
  if (probability === 1) {
    return POSITIVE_INFINITY;
  }
  // For every binary64 p < 1, 1 - p >= 2^-53, so the quotient is finite (at most 2^53 - 1).
  return finite(probability / (1 - probability));
}

export type RealProbability = {
  readonly probability: number;
  /** True when a finite input rounds to exactly 0 or 1 at binary64 precision. */
  readonly saturated: boolean;
};

/** Probability of odds on [0, +infinity); the form 1 - 1 / (1 + O) keeps large odds from collapsing to 1. */
export function probabilityOfOdds(odds: ExtendedReal): RealProbability {
  if (odds.kind === "positive-infinity") {
    return { probability: 1, saturated: false };
  }
  if (odds.kind === "negative-infinity") {
    throw new RangeError("probabilityOfOdds requires non-negative odds.");
  }
  const value = odds.value;
  const probability = value <= 1 ? value / (1 + value) : 1 - 1 / (1 + value);
  return { probability, saturated: probability === 1 };
}

/** Natural-logarithm log-odds of a probability on the closed unit interval. */
export function logOddsOfProbability(probability: number): ExtendedReal {
  if (probability === 0) {
    return NEGATIVE_INFINITY;
  }
  if (probability === 1) {
    return POSITIVE_INFINITY;
  }
  return finite(Math.log(probability) - Math.log1p(-probability));
}

/** Probability of a log-odds value; the stable logistic branch avoids overflow for large |L|. */
export function probabilityOfLogOdds(logOdds: ExtendedReal): RealProbability {
  if (logOdds.kind === "positive-infinity") {
    return { probability: 1, saturated: false };
  }
  if (logOdds.kind === "negative-infinity") {
    return { probability: 0, saturated: false };
  }
  const value = logOdds.value;
  const probability = value >= 0 ? 1 / (1 + Math.exp(-value)) : Math.exp(value) / (1 + Math.exp(value));
  return { probability, saturated: probability === 0 || probability === 1 };
}

export type OddsFromLogOdds =
  | { readonly ok: true; readonly value: ExtendedReal }
  | { readonly ok: false; readonly reason: "not-representable" };

/** Odds of a log-odds value; a finite L above ~709.78 overflows binary64 and is not representable. */
export function oddsOfLogOdds(logOdds: ExtendedReal): OddsFromLogOdds {
  if (logOdds.kind === "positive-infinity") {
    return { ok: true, value: POSITIVE_INFINITY };
  }
  if (logOdds.kind === "negative-infinity") {
    return { ok: true, value: finite(0) };
  }
  const odds = Math.exp(logOdds.value);
  return Number.isFinite(odds) ? { ok: true, value: finite(odds) } : { ok: false, reason: "not-representable" };
}

/** Natural-logarithm likelihood ratio of a non-negative likelihood ratio; 0 maps to -infinity. */
export function logLikelihoodRatioOf(likelihoodRatio: number): ExtendedReal {
  return likelihoodRatio === 0 ? NEGATIVE_INFINITY : finite(Math.log(likelihoodRatio));
}
