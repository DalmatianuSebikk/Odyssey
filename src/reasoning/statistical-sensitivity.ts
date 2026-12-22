/**
 * Sensitivity analysis of a binary Bayes update (M3.2A).
 *
 * The operator supplies independent closed ranges for the prior probability
 * and for the likelihood ratio. The posterior
 *
 *   posterior(p, LR) = p LR / (1 - p + p LR)
 *
 * is non-decreasing in p and non-decreasing in LR, so the set of posteriors
 * over the supplied box runs from posterior(priorMin, LRmin) to
 * posterior(priorMax, LRmax). That is an assumption-based sensitivity range:
 * the two ranges are independent assumptions about two parameters, they do
 * not form a joint distribution, and the result is neither a frequentist
 * confidence interval nor a Bayesian credible interval nor measured
 * uncertainty.
 *
 * One combination is mathematically undefined, prior probability 1 with
 * likelihood ratio 0 (odds +infinity times 0). When the box contains it, the
 * operation states that it is excluded and evaluates the remaining
 * combinations explicitly; a box that consists only of that combination has
 * no range.
 */
import {
  BOUNDARY_CONVENTION,
  CONVENTION_NOTES,
  NOT_OPERATIONAL,
  SCALE_PROBABILITY,
  UNIT_PROBABILITY,
} from "./statistical-conventions.ts";
import { logLikelihoodRatioOf } from "./extended-real.ts";
import {
  type StatisticalEvaluation,
  type StatisticalOperation,
  type UsedParameter,
  inputRecord,
  statisticalComputed,
  statisticalIdentity,
  statisticalNotComputed,
} from "./statistical-types.ts";
import { requireFinite, requireProbability } from "./statistical-input.ts";
import {
  BAYES_ASSUMPTIONS,
  type BayesState,
  applyLogLikelihoodRatio,
  bayesStateNotes,
  bayesStateOfProbability,
} from "./statistical-bayes.ts";

export interface SensitivityInput {
  readonly priorMin: number;
  readonly priorMax: number;
  readonly likelihoodRatioMin: number;
  readonly likelihoodRatioMax: number;
}

export const SENSITIVITY_METHOD =
  "posterior(p, LR) = p LR / (1 - p + p LR); non-decreasing in p and in LR, so the range is [posterior(priorMin, LRmin), posterior(priorMax, LRmax)]";

export const SENSITIVITY_ASSUMPTIONS: readonly string[] = [
  "The prior range and the likelihood-ratio range are independently supplied assumptions about two separate parameters; they carry no probability mass and do not form a joint distribution.",
  "Each likelihood ratio in its range relates one body of evidence to two mutually exclusive and exhaustive hypotheses under the same conditioning as the single-step update.",
  ...BAYES_ASSUMPTIONS,
];

export const SENSITIVITY_LIMITATIONS: readonly string[] = [
  "An assumption-based sensitivity range: it shows how far the posterior moves across the supplied bounds. It is not a frequentist confidence interval, not a Bayesian credible interval and not empirically measured uncertainty.",
  "Endpoint evaluation holds only because the posterior is monotone in the prior and in the likelihood ratio; nothing is said about values outside the supplied ranges.",
  "Experimental: the supplied bounds are not estimated, calibrated or verified, and the range is not an operational confidence statement.",
];

const SENSITIVITY_BOUNDARIES: readonly string[] = [
  "Equal lower and upper bounds give a point value; the result flags it.",
  "priorMin 0 gives posterior 0 for every finite likelihood ratio; priorMax 1 gives posterior 1 for every positive likelihood ratio; likelihoodRatioMin 0 gives posterior 0 for every prior below 1.",
  "The combination prior probability 1 with likelihood ratio 0 is undefined; when the ranges contain it, it is excluded and reported, and a range made only of it computes nothing.",
  "A finite log-odds above about 36.7 (below about -745) rounds the probability to 1 (0); the rounding is flagged and does not claim certainty.",
];

const UNDEFINED_CORNER = "prior probability 1 with likelihood ratio 0";

type Corner =
  | { readonly ok: true; readonly state: BayesState }
  | { readonly ok: false; readonly reason: string };

/** Posterior at one corner of the box; undefined only for prior 1 with likelihood ratio 0. */
function posteriorAt(priorProbability: number, likelihoodRatio: number): Corner {
  const step = applyLogLikelihoodRatio(
    bayesStateOfProbability(priorProbability).logOdds,
    logLikelihoodRatioOf(likelihoodRatio),
  );
  return step.ok
    ? { ok: true, state: step.state }
    : {
        ok: false,
        reason: `The corner prior probability ${priorProbability} with likelihood ratio ${likelihoodRatio} is undefined (odds +infinity times 0), so no posterior range is computed.`,
      };
}

export const SENSITIVITY_BAYES_UPDATE: StatisticalOperation<SensitivityInput> = {
  algorithm: statisticalIdentity("odyssey.sensitivity.bayes-update"),
  family: "sensitivity-analysis",
  title: "Sensitivity range of a Bayes update",
  purpose:
    "Compute the range of posterior probabilities implied by independently supplied ranges for the prior probability and the likelihood ratio.",
  inputLabel: "prior and likelihood-ratio ranges",
  fields: [
    {
      name: "priorMin",
      label: "Prior probability, lower bound",
      kind: "probability",
      description: "Lower bound of the prior range, in [0, 1]. Equal to the upper bound for a point prior.",
      example: "0.2",
    },
    {
      name: "priorMax",
      label: "Prior probability, upper bound",
      kind: "probability",
      description: "Upper bound of the prior range, in [0, 1]; not below the lower bound.",
      example: "0.2",
    },
    {
      name: "likelihoodRatioMin",
      label: "Likelihood ratio, lower bound",
      kind: "number",
      description: "Lower bound of the likelihood-ratio range, a finite number >= 0.",
      example: "2",
    },
    {
      name: "likelihoodRatioMax",
      label: "Likelihood ratio, upper bound",
      kind: "number",
      description: "Upper bound of the likelihood-ratio range, a finite number >= 0; not below the lower bound.",
      example: "8",
    },
  ],
  demonstrationInput: { priorMin: 0.2, priorMax: 0.2, likelihoodRatioMin: 2, likelihoodRatioMax: 8 },
  demonstrationNote: "Synthetic point prior 0.2 with likelihood ratio from 2 to 8 gives posteriors from 1/3 to 2/3.",
  unit: UNIT_PROBABILITY,
  scaleDescription: SCALE_PROBABILITY,
  method: SENSITIVITY_METHOD,
  numericalBoundaries: SENSITIVITY_BOUNDARIES,
  assumptions: SENSITIVITY_ASSUMPTIONS,
  applicabilityConditions: [
    "Use to see how sensitive an experimental posterior is to its supplied prior and likelihood ratio; not to express statistical uncertainty about a parameter.",
  ],
  limitations: SENSITIVITY_LIMITATIONS,
  probabilityClaim: {
    kind: "none",
    reason:
      "A sensitivity range over supplied bounds is not a probability of an event, a confidence interval or a credible interval.",
  },
  evaluate(input): StatisticalEvaluation {
    const record = inputRecord(input);
    const priorMinCheck = requireProbability(record["priorMin"], "priorMin");
    if (!priorMinCheck.ok) {
      return statisticalNotComputed(priorMinCheck.status, priorMinCheck.reason);
    }
    const priorMaxCheck = requireProbability(record["priorMax"], "priorMax");
    if (!priorMaxCheck.ok) {
      return statisticalNotComputed(priorMaxCheck.status, priorMaxCheck.reason);
    }
    const ratioMinCheck = requireFinite(record["likelihoodRatioMin"], "likelihoodRatioMin", "non-negative");
    if (!ratioMinCheck.ok) {
      return statisticalNotComputed(ratioMinCheck.status, ratioMinCheck.reason);
    }
    const ratioMaxCheck = requireFinite(record["likelihoodRatioMax"], "likelihoodRatioMax", "non-negative");
    if (!ratioMaxCheck.ok) {
      return statisticalNotComputed(ratioMaxCheck.status, ratioMaxCheck.reason);
    }
    const priorMin = priorMinCheck.value;
    const priorMax = priorMaxCheck.value;
    const ratioMin = ratioMinCheck.value;
    const ratioMax = ratioMaxCheck.value;
    if (priorMin > priorMax) {
      return statisticalNotComputed(
        "invalid-input",
        `The prior range is inverted: priorMin ${priorMin} is above priorMax ${priorMax}. Ranges are rejected, never reordered.`,
      );
    }
    if (ratioMin > ratioMax) {
      return statisticalNotComputed(
        "invalid-input",
        `The likelihood-ratio range is inverted: likelihoodRatioMin ${ratioMin} is above likelihoodRatioMax ${ratioMax}. Ranges are rejected, never reordered.`,
      );
    }

    const parameters: readonly UsedParameter[] = [
      { name: "priorMin", value: priorMin, note: null },
      { name: "priorMax", value: priorMax, note: null },
      { name: "likelihoodRatioMin", value: ratioMin, note: null },
      { name: "likelihoodRatioMax", value: ratioMax, note: null },
    ];
    const notes: string[] = [];
    let lower: BayesState;
    let upper: BayesState;
    let undefinedCornerExcluded = false;
    if (priorMax === 1 && ratioMin === 0) {
      // The box contains the only undefined combination. Evaluate what remains.
      undefinedCornerExcluded = true;
      if (ratioMax === 0 && priorMin === 1) {
        return statisticalNotComputed(
          "inapplicable",
          `The ranges contain only the undefined combination ${UNDEFINED_CORNER} (odds +infinity times 0); no posterior range is computed.`,
        );
      }
      if (ratioMax === 0) {
        lower = bayesStateOfProbability(0);
        upper = bayesStateOfProbability(0);
        notes.push(
          `The ranges contain the undefined combination ${UNDEFINED_CORNER}; it is excluded. Every other combination (likelihood ratio 0 with a prior below 1) has posterior 0.`,
        );
      } else if (priorMin === 1) {
        lower = bayesStateOfProbability(1);
        upper = bayesStateOfProbability(1);
        notes.push(
          `The ranges contain the undefined combination ${UNDEFINED_CORNER}; it is excluded. Every other combination (prior 1 with a positive likelihood ratio) has posterior 1.`,
        );
      } else {
        lower = bayesStateOfProbability(0);
        upper = bayesStateOfProbability(1);
        notes.push(
          `The ranges contain the undefined combination ${UNDEFINED_CORNER}; it is excluded and does not bound the range: the lowest posterior is 0 (likelihood ratio 0 with the prior ${priorMin}) and the highest is 1 (prior 1 with the likelihood ratio ${ratioMax}).`,
        );
      }
    } else {
      const lowerCorner = posteriorAt(priorMin, ratioMin);
      if (!lowerCorner.ok) {
        return statisticalNotComputed("inapplicable", lowerCorner.reason);
      }
      const upperCorner = posteriorAt(priorMax, ratioMax);
      if (!upperCorner.ok) {
        return statisticalNotComputed("inapplicable", upperCorner.reason);
      }
      lower = lowerCorner.state;
      upper = upperCorner.state;
      if (lower.probability > upper.probability) {
        return statisticalNotComputed(
          "inapplicable",
          `The evaluated range is inverted (lower ${lower.probability} above upper ${upper.probability}), which contradicts the monotonicity the endpoint evaluation relies on; no range is reported.`,
        );
      }
    }
    const pointEstimate = priorMin === priorMax && ratioMin === ratioMax;
    const rangeText =
      lower.probability === upper.probability
        ? `the single value ${lower.probability}`
        : `from ${lower.probability} to ${upper.probability}`;
    return statisticalComputed({
      primary: null,
      unit: UNIT_PROBABILITY,
      scaleDescription: SCALE_PROBABILITY,
      method: SENSITIVITY_METHOD,
      result: {
        kind: "assumption-based-sensitivity-range",
        priorRange: { min: priorMin, max: priorMax },
        likelihoodRatioRange: { min: ratioMin, max: ratioMax },
        posteriorRange: { min: lower.probability, max: upper.probability },
        lower,
        upper,
        endpointEvaluation: "monotone-in-prior-and-likelihood-ratio",
        priorIsPoint: priorMin === priorMax,
        likelihoodRatioIsPoint: ratioMin === ratioMax,
        pointEstimate,
        undefinedCornerExcluded,
        confidenceInterval: false,
        credibleInterval: false,
        jointDistributionImplied: false,
      },
      normalization: [
        ...CONVENTION_NOTES,
        BOUNDARY_CONVENTION,
        "Endpoint evaluation: the posterior is non-decreasing in the prior and in the likelihood ratio, so its minimum over the supplied ranges is at (priorMin, likelihoodRatioMin) and its maximum at (priorMax, likelihoodRatioMax).",
        "The supplied ranges are independent assumptions about two parameters; they carry no probability mass, form no joint distribution, and the result is not a confidence interval, a credible interval or measured uncertainty.",
        ...notes,
        ...bayesStateNotes(lower, "Lower-bound"),
        ...bayesStateNotes(upper, "Upper-bound"),
      ],
      interpretation: `Across prior probabilities from ${priorMin} to ${priorMax} and likelihood ratios from ${ratioMin} to ${ratioMax}, the posterior probability runs ${rangeText}${
        pointEstimate ? " (both ranges are points, so this is a single update)" : ""
      }. This is an assumption-based sensitivity range, not a confidence interval, a credible interval or measured uncertainty. ${NOT_OPERATIONAL}`,
      parameters,
    });
  },
};
