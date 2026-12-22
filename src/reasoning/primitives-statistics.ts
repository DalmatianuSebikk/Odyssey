/**
 * Descriptive-statistics primitives: mean, median, population and sample
 * variance, population and sample standard deviation, median absolute
 * deviation, and z-score with an explicit variance convention.
 *
 * Empty input, an insufficient sample for an n - 1 denominator and division by
 * zero are reported as non-computed statuses; no value is substituted.
 */
import {
  type CancelCheck,
  type MathPrimitiveLimits,
  type NumericResult,
  describeValue,
} from "./numerical.ts";
import {
  type VarianceConvention,
  computeMean,
  computeMedian,
  computeMedianAbsoluteDeviation,
  computeVariance,
  computeZScore,
  describeVarianceConvention,
} from "./statistics.ts";
import {
  type MathPrimitive,
  type PrimitiveEvaluation,
  UNIT_SAME_AS_INPUT,
  UNIT_SQUARED_INPUT,
  UNIT_STANDARD_DEVIATIONS,
  boundExceeded,
  computedDetail,
  formatNumber,
  isRecord,
  mathIdentity,
  notComputed,
} from "./primitive-types.ts";

const SCALE_INPUT = "Input scale (same unit as the observations).";
const SCALE_SQUARED = "Squared input scale.";
const SCALE_Z = "Dimensionless count of standard deviations from the mean under the declared variance convention.";

const SAMPLE_ASSUMPTIONS: readonly string[] = [
  "Observations are finite numeric values on a common scale; the caller is responsible for that scale being meaningful (interval for the mean and variance, ordinal at minimum for the median and MAD).",
  "Observations are used as supplied: no weighting, trimming or outlier removal.",
];

const VARIANCE_LIMITATIONS: readonly string[] = [
  "Sensitive to extreme values.",
  "Sample statistics computed from few observations are noisy descriptions, not calibrated estimates of any population parameter.",
  "A reported variance of 0 for differing observations indicates floating-point underflow; it is flagged in the normalization notes.",
];

export interface ZScoreInput {
  readonly values: readonly number[];
  readonly value: number;
  readonly varianceConvention: VarianceConvention;
}

/** Applies the sample-size bound; returns a rejection or null. */
function sampleBound(input: unknown, limits: MathPrimitiveLimits): PrimitiveEvaluation | null {
  if (Array.isArray(input) && input.length > limits.maxSamples) {
    return boundExceeded("maxSamples", limits.maxSamples, input.length, "Observation count");
  }
  return null;
}

export const MEAN: MathPrimitive<readonly number[]> = {
  algorithm: mathIdentity("odyssey.stats.mean"),
  inputLabel: "values",
  unit: UNIT_SAME_AS_INPUT,
  scaleDescription: SCALE_INPUT,
  method: "mean = (1/n) * sum(x_i), using compensated summation of centered observations with overflow scaling",
  assumptions: SAMPLE_ASSUMPTIONS,
  applicabilityConditions: ["At least one finite observation."],
  limitations: [
    "Describes only the supplied values; it is not a population parameter estimate and not a probability.",
    "Sensitive to a single extreme value.",
    "Floating-point accumulation is order-dependent at the level of rounding error.",
  ],
  evaluate(input, limits, cancel) {
    const bound = sampleBound(input, limits);
    if (bound) {
      return bound;
    }
    const mean = computeMean(input, cancel);
    if (!mean.ok) {
      return notComputed(mean.status, mean.reason);
    }
    return computedDetail({
      value: mean.value,
      unit: UNIT_SAME_AS_INPUT,
      scaleDescription: SCALE_INPUT,
      method: MEAN.method,
      result: mean.value,
      normalization: [`observations: n = ${input.length}`],
      interpretation: `Arithmetic mean of ${input.length} observation(s): ${formatNumber(mean.value)} (unit: ${UNIT_SAME_AS_INPUT}). A descriptive statistic of the supplied values; not a probability and not evidence for or against any hypothesis.`,
    });
  },
};

export const MEDIAN: MathPrimitive<readonly number[]> = {
  algorithm: mathIdentity("odyssey.stats.median"),
  inputLabel: "values",
  unit: UNIT_SAME_AS_INPUT,
  scaleDescription: SCALE_INPUT,
  method: "median = middle value of the sorted observations; for an even count, the mean of the two middle values",
  assumptions: SAMPLE_ASSUMPTIONS,
  applicabilityConditions: ["At least one finite observation."],
  limitations: [
    "Describes only the supplied values; it is not a probability.",
    "For even counts the result is the mean of the two middle values and need not be an observed value.",
  ],
  evaluate(input, limits, cancel) {
    const bound = sampleBound(input, limits);
    if (bound) {
      return bound;
    }
    const median = computeMedian(input, cancel);
    if (!median.ok) {
      return notComputed(median.status, median.reason);
    }
    return computedDetail({
      value: median.value,
      unit: UNIT_SAME_AS_INPUT,
      scaleDescription: SCALE_INPUT,
      method: MEDIAN.method,
      result: median.value,
      normalization: [
        `observations: n = ${input.length}`,
        input.length % 2 === 1
          ? "odd count: the median is one observed value"
          : "even count: the median is the mean of the two middle values",
      ],
      interpretation: `Median of ${input.length} observation(s): ${formatNumber(median.value)} (unit: ${UNIT_SAME_AS_INPUT}). A descriptive statistic of the supplied values; not a probability and not evidence for or against any hypothesis.`,
    });
  },
};

const VARIANCE_LABELS: Readonly<Record<VarianceConvention, string>> = {
  population: "Population",
  sample: "Sample",
};

function variancePrimitive(
  algorithmId: string,
  convention: VarianceConvention,
  statistic: "variance" | "standardDeviation",
): MathPrimitive<readonly number[]> {
  const isVariance = statistic === "variance";
  const unit = isVariance ? UNIT_SQUARED_INPUT : UNIT_SAME_AS_INPUT;
  const scaleDescription = isVariance ? SCALE_SQUARED : SCALE_INPUT;
  const method =
    convention === "population"
      ? isVariance
        ? "sigma^2 = (1/n) * sum((x_i - mean)^2), accumulated with Welford's online algorithm"
        : "sigma = sqrt(sigma^2), with sigma^2 accumulated with Welford's online algorithm"
      : isVariance
        ? "s^2 = (1/(n-1)) * sum((x_i - mean)^2), accumulated with Welford's online algorithm"
        : "s = sqrt(s^2), with s^2 accumulated with Welford's online algorithm";
  const label = `${VARIANCE_LABELS[convention]} ${isVariance ? "variance" : "standard deviation"}`;
  return {
    algorithm: mathIdentity(algorithmId),
    inputLabel: "values",
    unit,
    scaleDescription,
    method,
    assumptions: SAMPLE_ASSUMPTIONS,
    applicabilityConditions: [
      convention === "sample"
        ? "At least two finite observations: the n - 1 denominator must be non-zero."
        : "At least one finite observation.",
    ],
    limitations: VARIANCE_LIMITATIONS,
    evaluate(input, limits, cancel) {
      const bound = sampleBound(input, limits);
      if (bound) {
        return bound;
      }
      const summary = computeVariance(input, convention, cancel);
      if (!summary.ok) {
        return notComputed(summary.status, summary.reason);
      }
      const value = isVariance ? summary.value.variance : summary.value.standardDeviation;
      return computedDetail({
        value,
        unit,
        scaleDescription,
        method,
        result: {
          count: summary.value.count,
          convention,
          mean: summary.value.mean,
          variance: summary.value.variance,
          standardDeviation: summary.value.standardDeviation,
        },
        normalization: [
          describeVarianceConvention(convention),
          `observations: n = ${summary.value.count}`,
          ...summary.notes,
        ],
        interpretation: `${label} of ${summary.value.count} observation(s): ${formatNumber(value)} (unit: ${unit}). A descriptive statistic of the supplied values; not a probability and not evidence for or against any hypothesis.`,
      });
    },
  };
}

export const POPULATION_VARIANCE = variancePrimitive("odyssey.stats.population-variance", "population", "variance");
export const SAMPLE_VARIANCE = variancePrimitive("odyssey.stats.sample-variance", "sample", "variance");
export const POPULATION_STANDARD_DEVIATION = variancePrimitive(
  "odyssey.stats.population-standard-deviation",
  "population",
  "standardDeviation",
);
export const SAMPLE_STANDARD_DEVIATION = variancePrimitive(
  "odyssey.stats.sample-standard-deviation",
  "sample",
  "standardDeviation",
);

export const MEDIAN_ABSOLUTE_DEVIATION: MathPrimitive<readonly number[]> = {
  algorithm: mathIdentity("odyssey.stats.median-absolute-deviation"),
  inputLabel: "values",
  unit: UNIT_SAME_AS_INPUT,
  scaleDescription: SCALE_INPUT,
  method: "MAD = median(|x_i - median(x)|)",
  assumptions: SAMPLE_ASSUMPTIONS,
  applicabilityConditions: ["At least one finite observation."],
  limitations: [
    "Unscaled: not comparable to a standard deviation without an explicit, justified conversion constant.",
    "Describes only the supplied values; it is not a probability.",
  ],
  evaluate(input, limits, cancel) {
    const bound = sampleBound(input, limits);
    if (bound) {
      return bound;
    }
    const mad = computeMedianAbsoluteDeviation(input, cancel);
    if (!mad.ok) {
      return notComputed(mad.status, mad.reason);
    }
    return computedDetail({
      value: mad.value,
      unit: UNIT_SAME_AS_INPUT,
      scaleDescription: SCALE_INPUT,
      method: MEDIAN_ABSOLUTE_DEVIATION.method,
      result: mad.value,
      normalization: [`observations: n = ${input.length}`, ...mad.notes],
      interpretation: `Raw median absolute deviation of ${input.length} observation(s): ${formatNumber(mad.value)} (unit: ${UNIT_SAME_AS_INPUT}). A robust descriptive statistic of the supplied values; unscaled, not a standard deviation, not a probability.`,
    });
  },
};

export const Z_SCORE: MathPrimitive<ZScoreInput> = {
  algorithm: mathIdentity("odyssey.stats.z-score"),
  inputLabel: "values, value, varianceConvention",
  unit: UNIT_STANDARD_DEVIATIONS,
  scaleDescription: SCALE_Z,
  method: "z = (x - mean) / sd, where sd uses the declared variance convention",
  assumptions: [...SAMPLE_ASSUMPTIONS, "The stated variance convention is a descriptive choice; no underlying distribution is assumed or tested."],
  applicabilityConditions: [
    "A finite subject value.",
    "At least one finite observation (population convention) or two (sample convention).",
    "A non-zero standard deviation.",
  ],
  limitations: [
    "A z-score is a standardized distance, not a probability, p-value or anomaly verdict; no distribution is assumed or tested.",
    "Its magnitude depends on the chosen variance convention and on the scale of the observations.",
  ],
  evaluate(input, limits, cancel) {
    if (!isRecord(input)) {
      return notComputed(
        "invalid-input",
        `z-score input must be an object with "values", "value" and "varianceConvention"; received ${describeValue(input)}.`,
      );
    }
    const convention = input.varianceConvention;
    if (convention !== "population" && convention !== "sample") {
      return notComputed(
        "invalid-input",
        `varianceConvention must be "population" or "sample"; received ${describeValue(convention)}. No default convention is assumed.`,
      );
    }
    const subject = input.value;
    if (typeof subject !== "number" || !Number.isFinite(subject)) {
      return notComputed(
        "invalid-input",
        `The z-score subject must be a finite number; received ${describeValue(subject)}. No value is substituted for a non-finite subject.`,
      );
    }
    const bound = sampleBound(input.values, limits);
    if (bound) {
      return bound;
    }
    const z = computeZScore(subject, input.values, convention, cancel);
    if (!z.ok) {
      return notComputed(z.status, z.reason);
    }
    return computedDetail({
      value: z.value,
      unit: UNIT_STANDARD_DEVIATIONS,
      scaleDescription: SCALE_Z,
      method: Z_SCORE.method,
      result: { subject, zScore: z.value, varianceConvention: convention, observations: input.values.length },
      normalization: z.notes,
      interpretation: `z-score of the subject value ${formatNumber(subject)} against ${input.values.length} observation(s): ${formatNumber(z.value)} standard deviations from the mean (${convention} convention). A standardized distance; not a probability, p-value or anomaly verdict.`,
    });
  },
};
