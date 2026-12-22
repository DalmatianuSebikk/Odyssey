/**
 * Descriptive statistics for the deterministic mathematical primitive library.
 *
 * - Mean uses compensated sums with a fallback for overflowing sums.
 * - Variance and standard deviation use Welford's online algorithm and state
 *   their denominator convention explicitly (population: n, sample: n − 1).
 * - MAD is the raw (unscaled) median absolute deviation.
 * - Empty input, too few observations for a sample denominator and division by
 *   zero are reported; no value is substituted.
 *
 * Pure functions only: no provider, network, persistence or external execution.
 */
import {
  checkFiniteSample,
  compensatedAccumulator,
  CANCELLATION_POLL_INTERVAL,
  type CancelCheck,
  type NumericResult,
  cancelledResult,
  elementAt,
  midpoint,
  numericFailure,
  safeDivide,
  shouldAbort,
  sortedNumbers,
} from "./numerical.ts";

/** Denominator convention for second moments. */
export type VarianceConvention = "population" | "sample";

export function describeVarianceConvention(convention: VarianceConvention): string {
  return convention === "population"
    ? "variance-convention: population (divide by n); the supplied values are treated as the complete set of interest"
    : "variance-convention: sample (divide by n − 1); Bessel's correction, requires at least two observations";
}

/**
 * Finiteness is a precondition of every kernel below and is enforced here, once,
 * for every caller (primitives and composite kernels alike).
 */
function requireFiniteSample(values: readonly number[]): NumericResult<never> | null {
  const check = checkFiniteSample(values, "values");
  return check.ok ? null : numericFailure("invalid-input", check.reason);
}

function sampleOrigin(values: readonly number[]): number {
  // Only shift when all offsets are exact binary64 differences (Sterbenz).
  // A large shift on mixed signs can otherwise destroy a small residual mean.
  const first = elementAt(values, 0);
  return values.every(value => Math.abs(value - first) <= Math.abs(first) / 2) ? first : 0;
}

/** Arithmetic mean of one or more finite observations. */
export function computeMean(values: readonly number[], cancel?: CancelCheck): NumericResult<number> {
  const invalid = requireFiniteSample(values);
  if (invalid) {
    return invalid;
  }
  if (values.length === 0) {
    return numericFailure(
      "invalid-input",
      "Arithmetic mean of zero observations is undefined; 0 is not substituted.",
    );
  }
  const origin = sampleOrigin(values);
  const offsets = compensatedAccumulator();
  let count = 0;
  for (const value of values) {
    count += 1;
    if (count % CANCELLATION_POLL_INTERVAL === 0 && shouldAbort(cancel)) {
      return cancelledResult("Mean computation");
    }
    offsets.add(value - origin);
  }
  let mean = origin + offsets.total() / count;
  if (!Number.isFinite(mean)) {
    // Dividing by a power of two first avoids overflowing the intermediate sum.
    const scale = 2 ** Math.ceil(Math.log2(count));
    const scaled = compensatedAccumulator();
    for (const value of values) scaled.add(value / scale);
    mean = (scaled.total() / count) * scale;
  }
  if (!Number.isFinite(mean)) {
    return numericFailure(
      "invalid-input",
      "Arithmetic mean is not representable as a finite double (overflow); no value is reported.",
    );
  }
  return { ok: true, value: mean, notes: [] };
}

/** Median of one or more finite observations (mean of the middle pair for even counts). */
export function computeMedian(values: readonly number[], cancel?: CancelCheck): NumericResult<number> {
  const invalid = requireFiniteSample(values);
  if (invalid) {
    return invalid;
  }
  if (values.length === 0) {
    return numericFailure(
      "invalid-input",
      "Median of zero observations is undefined; 0 is not substituted.",
    );
  }
  if (shouldAbort(cancel)) {
    return cancelledResult("Median computation");
  }
  const sorted = sortedNumbers(values);
  const upper = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return { ok: true, value: elementAt(sorted, upper), notes: [] };
  }
  const value = midpoint(elementAt(sorted, upper - 1), elementAt(sorted, upper));
  if (!Number.isFinite(value)) {
    return numericFailure(
      "invalid-input",
      "Median is not representable as a finite double (overflow); no value is reported.",
    );
  }
  return { ok: true, value, notes: [] };
}

export interface VarianceSummary {
  readonly count: number;
  readonly convention: VarianceConvention;
  readonly mean: number;
  readonly variance: number;
  readonly standardDeviation: number;
}

/**
 * Variance and standard deviation under an explicit denominator convention.
 * Sample statistics require at least two observations because n − 1 would be 0.
 */
export function computeVariance(
  values: readonly number[],
  convention: VarianceConvention,
  cancel?: CancelCheck,
): NumericResult<VarianceSummary> {
  const result = centeredVariance(values, convention, cancel);
  if (!result.ok) return result;
  const { origin, ...summary } = result.value;
  return { ...result, value: { ...summary, mean: origin + summary.mean } };
}

// Welford on offsets retains the fractional mean even when it cannot be
// represented after adding the common baseline. Use that same origin for z.
function centeredVariance(
  values: readonly number[],
  convention: VarianceConvention,
  cancel?: CancelCheck,
): NumericResult<VarianceSummary & { readonly origin: number }> {
  const invalid = requireFiniteSample(values);
  if (invalid) {
    return invalid;
  }
  if (values.length === 0) {
    return numericFailure(
      "invalid-input",
      "Variance of zero observations is undefined; 0 is not substituted.",
    );
  }
  if (convention === "sample" && values.length < 2) {
    return numericFailure(
      "invalid-input",
      "Sample variance requires at least two observations: the n − 1 denominator would be 0, and 0 is not substituted for an undefined quotient.",
    );
  }
  const origin = sampleOrigin(values);
  const offsets = compensatedAccumulator();
  let count = 0;
  let mean = 0;
  let m2 = 0;
  let sawDeviation = false;
  for (const value of values) {
    count += 1;
    if (count % CANCELLATION_POLL_INTERVAL === 0 && shouldAbort(cancel)) {
      return cancelledResult("Variance computation");
    }
    const offset = value - origin;
    const delta = offset - mean;
    if (delta !== 0) {
      sawDeviation = true;
    }
    offsets.add(offset);
    mean = offsets.total() / count;
    m2 += delta * (offset - mean);
  }
  if (!Number.isFinite(mean) || !Number.isFinite(m2)) {
    return numericFailure(
      "invalid-input",
      "The sum of squared deviations is not representable as a finite double (overflow); variance is not reported.",
    );
  }
  const division = safeDivide(m2, convention === "population" ? count : count - 1);
  if (!division.ok) {
    return numericFailure(
      "invalid-input",
      `Variance could not be formed (${division.reason}); no value is reported.`,
    );
  }
  const variance = division.value;
  const notes: string[] = [];
  if (variance === 0) {
    notes.push(
      sawDeviation
        ? "possible-underflow: observations differ, but every squared deviation underflowed to 0; the reported variance of 0 may be a floating-point artifact."
        : "zero-variance: every observation is identical.",
    );
  }
  return {
    ok: true,
    value: {
      count,
      origin,
      convention,
      mean,
      variance,
      standardDeviation: Math.sqrt(variance),
    },
    notes,
  };
}

/** Raw (unscaled) median absolute deviation from the median. */
export function computeMedianAbsoluteDeviation(
  values: readonly number[],
  cancel?: CancelCheck,
): NumericResult<number> {
  const median = computeMedian(values, cancel);
  if (!median.ok) {
    return median;
  }
  const deviations: number[] = [];
  let count = 0;
  for (const value of values) {
    count += 1;
    if (count % CANCELLATION_POLL_INTERVAL === 0 && shouldAbort(cancel)) {
      return cancelledResult("Median absolute deviation computation");
    }
    deviations.push(Math.abs(value - median.value));
  }
  const mad = computeMedian(deviations, cancel);
  if (!mad.ok) {
    return mad;
  }
  return {
    ok: true,
    value: mad.value,
    notes: [
      "unscaled: raw median of absolute deviations from the median; no consistency constant (such as 1.4826) is applied, so the value stays on the input scale",
      ...(mad.value === 0 && deviations.every((deviation) => deviation === 0)
        ? ["zero-spread: every observation equals the median."]
        : []),
    ],
  };
}

/**
 * Standardized distance of a value from the sample mean: z = (x − x̄) / s,
 * where s uses the stated variance convention. Zero standard deviation is
 * `inapplicable` (division by zero); 0 is not substituted.
 */
export function computeZScore(
  value: number,
  values: readonly number[],
  convention: VarianceConvention,
  cancel?: CancelCheck,
): NumericResult<number> {
  if (!Number.isFinite(value)) {
    return numericFailure(
      "invalid-input",
      "The z-score subject must be a finite number; no value is substituted for a non-finite subject.",
    );
  }
  const variance = centeredVariance(values, convention, cancel);
  if (!variance.ok) {
    return variance;
  }
  if (variance.value.standardDeviation === 0) {
    return numericFailure(
      "inapplicable",
      `Standard deviation is 0 under the ${convention} convention, so the z-score would divide by zero; 0 is not substituted.`,
    );
  }
  const division = safeDivide((value - variance.value.origin) - variance.value.mean, variance.value.standardDeviation);
  if (!division.ok) {
    return numericFailure(
      "invalid-input",
      `The z-score could not be formed (${division.reason}); no value is reported.`,
    );
  }
  const notes = [
    describeVarianceConvention(convention),
    ...(values.includes(value)
      ? ["The subject is one of the observations the standard deviation was computed from; it is not an out-of-sample measurement."]
      : []),
  ];
  return { ok: true, value: division.value, notes };
}
