/**
 * Experimental parameter estimation: Beta-Bernoulli (M3.2A).
 *
 *   theta ~ Beta(alpha, beta);  s positive and f negative observations
 *   alpha' = alpha + s;  beta' = beta + f
 *   E[theta]   = alpha' / (alpha' + beta')
 *   Var[theta] = alpha' beta' / ((alpha' + beta')^2 (alpha' + beta' + 1))
 *              = E[theta] (1 - E[theta]) / (alpha' + beta' + 1)
 *   sd[theta]  = sqrt(Var[theta])
 *
 * The prior is always explicitly supplied; no implicit Beta(1, 1) prior is
 * applied. The counts are supplied by the caller under the common-rate and
 * conditional-independence assumptions stated on each operation. The
 * posterior describes the modeled common rate; it is not automatically the
 * probability of an individual future assessment.
 */
import {
  CONVENTION_NOTES,
  NOT_OPERATIONAL,
  SCALE_RATE,
  SCALE_SHAPE,
  UNIT_RATE,
  UNIT_SHAPE,
} from "./statistical-conventions.ts";
import { finite } from "./extended-real.ts";
import {
  type StatisticalEvaluation,
  type StatisticalField,
  type StatisticalOperation,
  type UsedParameter,
  inputRecord,
  statisticalComputed,
  statisticalIdentity,
  statisticalNotComputed,
} from "./statistical-types.ts";
import { requireCount, requireFinite } from "./statistical-input.ts";

export interface PosteriorParametersInput {
  readonly alpha: number;
  readonly beta: number;
  readonly positiveCount: number;
  readonly negativeCount: number;
}

export interface BetaMomentsInput {
  readonly alpha: number;
  readonly beta: number;
}

export interface BetaMoments {
  readonly expectation: number;
  readonly variance: number;
  readonly standardDeviation: number;
}

export const POSTERIOR_PARAMETERS_METHOD = "alpha' = alpha + s; beta' = beta + f (s positive and f negative Bernoulli observations)";
export const BETA_MOMENTS_METHOD =
  "E = alpha / (alpha + beta); Var = E (1 - E) / (alpha + beta + 1) = alpha beta / ((alpha + beta)^2 (alpha + beta + 1)); sd = sqrt(Var)";

export const ALPHA_FIELD: StatisticalField = {
  name: "alpha",
  label: "Prior shape alpha",
  kind: "number",
  description: "First shape parameter of the explicitly supplied Beta prior: a finite number > 0.",
  example: "1",
};

export const BETA_FIELD: StatisticalField = {
  name: "beta",
  label: "Prior shape beta",
  kind: "number",
  description: "Second shape parameter of the explicitly supplied Beta prior: a finite number > 0.",
  example: "1",
};

export const POSITIVE_COUNT_FIELD: StatisticalField = {
  name: "positiveCount",
  label: "Positive observations",
  kind: "integer",
  description: "Number of observed positive outcomes: a non-negative integer.",
  example: "7",
};

export const NEGATIVE_COUNT_FIELD: StatisticalField = {
  name: "negativeCount",
  label: "Negative observations",
  kind: "integer",
  description: "Number of observed negative outcomes: a non-negative integer.",
  example: "3",
};

export const BETA_BERNOULLI_ASSUMPTIONS: readonly string[] = [
  "The prior Beta(alpha, beta) is explicitly supplied; no implicit uniform Beta(1, 1) prior is applied.",
  "The counted observations are Bernoulli trials of one common rate theta, conditionally independent given theta.",
  "Counts are exact non-negative integers supplied by the caller; nothing is counted from mission records.",
];

export const BETA_BERNOULLI_LIMITATIONS: readonly string[] = [
  "Experimental: the posterior describes a modeled common rate under the supplied prior; it is not automatically the probability of an individual future assessment.",
  "No quantiles, credible intervals, hypothesis tests, hierarchical models or Bayesian-network inference are computed.",
  "A posterior is only as justified as its prior and the common-rate and conditional-independence assumptions.",
];

const BETA_BERNOULLI_BOUNDARIES: readonly string[] = [
  "Shape parameters must be finite and strictly positive; zero, negative, NaN and infinite shapes are rejected, never adjusted.",
  "Counts must be non-negative integers no larger than 2^53 - 1; fractional or negative counts are rejected.",
  "Zero observations leave the explicitly supplied prior unchanged.",
  "When alpha + beta exceeds the binary64 range, the variance is evaluated in rescaled form; the result reports this and it is not an error.",
];

const NOT_AN_INDIVIDUAL_PROBABILITY = {
  kind: "none",
  reason:
    "The expectation and spread describe the modeled common rate under the supplied Beta distribution; without further assumptions they are not the probability of any individual future assessment.",
} as const;

export type BetaMomentsCheck =
  | { readonly ok: true; readonly moments: BetaMoments; readonly shapeSumNotRepresentable: boolean }
  | { readonly ok: false; readonly reason: string };

/**
 * Mean, variance and standard deviation of Beta(alpha, beta) for finite
 * strictly positive shapes. The mean is computed from the shapes rescaled by
 * the larger one, so a sum above the binary64 range cannot corrupt it; the
 * variance then falls back to a rescaled division and is flagged.
 */
export function betaMoments(alpha: number, beta: number): BetaMomentsCheck {
  const scale = Math.max(alpha, beta);
  const scaledAlpha = alpha / scale;
  const scaledBeta = beta / scale;
  const scaledSum = scaledAlpha + scaledBeta;
  const expectation = scaledAlpha / scaledSum;
  const shapeSum = scale * scaledSum;
  // A rounded expectation of 1 can still have a representable spread.
  const spread = expectation * (scaledBeta / scaledSum);
  if (!Number.isFinite(expectation)) {
    return { ok: false, reason: `The expectation of Beta(${alpha}, ${beta}) is not representable in binary64.` };
  }
  if (Number.isFinite(shapeSum)) {
    const variance = spread / (shapeSum + 1);
    return {
      ok: true,
      moments: { expectation, variance, standardDeviation: Math.sqrt(variance) },
      shapeSumNotRepresentable: false,
    };
  }
  const variance = (spread / scale) / scaledSum;
  return {
    ok: true,
    moments: { expectation, variance, standardDeviation: Math.sqrt(variance) },
    shapeSumNotRepresentable: true,
  };
}

function momentNotes(shapeSumNotRepresentable: boolean): string[] {
  return shapeSumNotRepresentable
    ? ["alpha + beta exceeds the binary64 range: the variance was evaluated in rescaled form as (E (1 - E) / max(alpha, beta)) / (scaled alpha + scaled beta) and is flagged as such."]
    : [];
}

function readShapes(record: Record<string, unknown>): { readonly ok: true; readonly alpha: number; readonly beta: number } | { readonly ok: false; readonly evaluation: StatisticalEvaluation } {
  const alphaCheck = requireFinite(record["alpha"], "alpha", "positive");
  if (!alphaCheck.ok) {
    return { ok: false, evaluation: statisticalNotComputed(alphaCheck.status, alphaCheck.reason) };
  }
  const betaCheck = requireFinite(record["beta"], "beta", "positive");
  if (!betaCheck.ok) {
    return { ok: false, evaluation: statisticalNotComputed(betaCheck.status, betaCheck.reason) };
  }
  return { ok: true, alpha: alphaCheck.value, beta: betaCheck.value };
}

export const BETA_BERNOULLI_POSTERIOR_PARAMETERS: StatisticalOperation<PosteriorParametersInput> = {
  algorithm: statisticalIdentity("odyssey.beta-bernoulli.posterior-parameters"),
  family: "parameter-estimation",
  title: "Beta-Bernoulli posterior parameters",
  purpose:
    "Update an explicitly supplied Beta prior with positive and negative observation counts and report the posterior Beta parameters with their mean, variance and standard deviation.",
  inputLabel: "prior shapes and counts",
  fields: [ALPHA_FIELD, BETA_FIELD, POSITIVE_COUNT_FIELD, NEGATIVE_COUNT_FIELD],
  demonstrationInput: { alpha: 1, beta: 1, positiveCount: 7, negativeCount: 3 },
  demonstrationNote: "Synthetic explicit prior Beta(1, 1) with 7 positive and 3 negative observations gives Beta(8, 4).",
  unit: UNIT_SHAPE,
  scaleDescription: SCALE_SHAPE,
  method: POSTERIOR_PARAMETERS_METHOD,
  numericalBoundaries: BETA_BERNOULLI_BOUNDARIES,
  assumptions: BETA_BERNOULLI_ASSUMPTIONS,
  applicabilityConditions: ["A Beta prior and exact non-negative counts of positive and negative Bernoulli observations are explicitly supplied."],
  limitations: BETA_BERNOULLI_LIMITATIONS,
  probabilityClaim: NOT_AN_INDIVIDUAL_PROBABILITY,
  evaluate(input): StatisticalEvaluation {
    const record = inputRecord(input);
    const shapes = readShapes(record);
    if (!shapes.ok) {
      return shapes.evaluation;
    }
    const positiveCheck = requireCount(record["positiveCount"], "positiveCount");
    if (!positiveCheck.ok) {
      return statisticalNotComputed(positiveCheck.status, positiveCheck.reason);
    }
    const negativeCheck = requireCount(record["negativeCount"], "negativeCount");
    if (!negativeCheck.ok) {
      return statisticalNotComputed(negativeCheck.status, negativeCheck.reason);
    }
    const posteriorAlpha = shapes.alpha + positiveCheck.value;
    const posteriorBeta = shapes.beta + negativeCheck.value;
    if (!Number.isFinite(posteriorAlpha) || !Number.isFinite(posteriorBeta) || posteriorAlpha <= 0 || posteriorBeta <= 0) {
      return statisticalNotComputed(
        "invalid-input",
        `The posterior shapes alpha' = ${shapes.alpha} + ${positiveCheck.value} and beta' = ${shapes.beta} + ${negativeCheck.value} are not both finite and positive in binary64, so no posterior is computed.`,
      );
    }
    const moments = betaMoments(posteriorAlpha, posteriorBeta);
    if (!moments.ok) {
      return statisticalNotComputed("invalid-input", moments.reason);
    }
    const positive = positiveCheck.value;
    const negative = negativeCheck.value;
    return statisticalComputed({
      primary: null,
      unit: UNIT_SHAPE,
      scaleDescription: SCALE_SHAPE,
      method: POSTERIOR_PARAMETERS_METHOD,
      result: {
        prior: { alpha: shapes.alpha, beta: shapes.beta },
        positiveCount: positive,
        negativeCount: negative,
        observationCount: positive + negative,
        posterior: {
          alpha: posteriorAlpha,
          beta: posteriorBeta,
          ...moments.moments,
          shapeSumNotRepresentable: moments.shapeSumNotRepresentable,
        },
      },
      normalization: [
        ...CONVENTION_NOTES,
        "Conjugate update of a Beta prior with Bernoulli counts: alpha' = alpha + s and beta' = beta + f; the prior is the one supplied, never a default.",
        positive + negative === 0
          ? "No observations were supplied, so the posterior equals the explicitly supplied prior."
          : "Moments use the equivalent form Var = E (1 - E) / (alpha' + beta' + 1).",
        ...momentNotes(moments.shapeSumNotRepresentable),
      ],
      interpretation: `Explicit prior Beta(${shapes.alpha}, ${shapes.beta}) with ${positive} positive and ${negative} negative observation(s) gives Beta(${posteriorAlpha}, ${posteriorBeta}): expected rate ${moments.moments.expectation}, variance ${moments.moments.variance}, standard deviation ${moments.moments.standardDeviation}. The expectation is the mean of the modeled common rate, not the probability of an individual future assessment. ${NOT_OPERATIONAL}`,
      parameters: [
        { name: "alpha", value: shapes.alpha, note: "Explicitly supplied prior shape; no default prior is applied." },
        { name: "beta", value: shapes.beta, note: "Explicitly supplied prior shape; no default prior is applied." },
        { name: "positiveCount", value: positive, note: null },
        { name: "negativeCount", value: negative, note: null },
      ],
    });
  },
};

export const BETA_BERNOULLI_MOMENTS: StatisticalOperation<BetaMomentsInput> = {
  algorithm: statisticalIdentity("odyssey.beta-bernoulli.moments"),
  family: "parameter-estimation",
  title: "Beta distribution moments",
  purpose: "Compute the expectation, variance and standard deviation of a supplied Beta distribution.",
  inputLabel: "Beta shapes",
  fields: [ALPHA_FIELD, BETA_FIELD],
  demonstrationInput: { alpha: 8, beta: 4 },
  demonstrationNote: "Synthetic Beta(8, 4): expectation 2/3, about 0.666667.",
  unit: UNIT_RATE,
  scaleDescription: SCALE_RATE,
  method: BETA_MOMENTS_METHOD,
  numericalBoundaries: BETA_BERNOULLI_BOUNDARIES,
  assumptions: ["The Beta(alpha, beta) distribution is supplied by the caller and describes one common rate; nothing here estimates or verifies it."],
  applicabilityConditions: ["Finite strictly positive shape parameters of a Beta distribution are explicitly supplied."],
  limitations: BETA_BERNOULLI_LIMITATIONS,
  probabilityClaim: NOT_AN_INDIVIDUAL_PROBABILITY,
  evaluate(input): StatisticalEvaluation {
    const shapes = readShapes(inputRecord(input));
    if (!shapes.ok) {
      return shapes.evaluation;
    }
    const moments = betaMoments(shapes.alpha, shapes.beta);
    if (!moments.ok) {
      return statisticalNotComputed("invalid-input", moments.reason);
    }
    const parameters: readonly UsedParameter[] = [
      { name: "alpha", value: shapes.alpha, note: null },
      { name: "beta", value: shapes.beta, note: null },
    ];
    return statisticalComputed({
      primary: finite(moments.moments.expectation),
      unit: UNIT_RATE,
      scaleDescription: SCALE_RATE,
      method: BETA_MOMENTS_METHOD,
      result: { alpha: shapes.alpha, beta: shapes.beta, ...moments.moments, shapeSumNotRepresentable: moments.shapeSumNotRepresentable },
      normalization: [...CONVENTION_NOTES, "Moments use the equivalent form Var = E (1 - E) / (alpha + beta + 1).", ...momentNotes(moments.shapeSumNotRepresentable)],
      interpretation: `Beta(${shapes.alpha}, ${shapes.beta}) has expectation ${moments.moments.expectation}, variance ${moments.moments.variance} and standard deviation ${moments.moments.standardDeviation}. The expectation is the mean of the modeled common rate, not the probability of an individual future assessment. ${NOT_OPERATIONAL}`,
      parameters,
    });
  },
};
