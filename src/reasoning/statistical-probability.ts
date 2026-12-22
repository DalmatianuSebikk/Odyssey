/**
 * Probability, odds and log-odds conversions and the likelihood ratio (M3.2A).
 *
 * - odds = p / (1 - p); p = odds / (1 + odds)
 * - log-odds L = ln(p / (1 - p)); p = 1 / (1 + exp(-L))
 * - LR = P(E | H) / P(E | not H): LR > 1 favors H, LR = 1 does not
 *   distinguish, 0 < LR < 1 favors the alternative.
 *
 * The conversions are pure changes of representation: they add no assumption
 * and create no new probability claim. The likelihood ratio is computed only
 * from explicitly supplied conditional probabilities; it is never inferred
 * from evidence-state labels, heuristic counts or model confidence, because no
 * justified statistical model assigns those a numerical meaning.
 */
import {
  BOUNDARY_CONVENTION,
  CONVENTION_NOTES,
  NOT_OPERATIONAL,
  SCALE_LIKELIHOOD_RATIO,
  SCALE_LOG_ODDS,
  SCALE_ODDS,
  SCALE_PROBABILITY,
  UNIT_LIKELIHOOD_RATIO,
  UNIT_LOG_ODDS,
  UNIT_ODDS,
  UNIT_PROBABILITY,
} from "./statistical-conventions.ts";
import {
  NEGATIVE_INFINITY,
  POSITIVE_INFINITY,
  finite,
  formatExtendedReal,
  logOddsOfProbability,
  oddsOfProbability,
  probabilityOfLogOdds,
  probabilityOfOdds,
  type ExtendedReal,
} from "./extended-real.ts";
import {
  type StatisticalEvaluation,
  type StatisticalField,
  type StatisticalOperation,
  type StatisticalOperationLimits,
  inputRecord,
  statisticalComputed,
  statisticalIdentity,
  statisticalNotComputed,
} from "./statistical-types.ts";
import { requireExtendedNonNegative, requireProbability, requireText } from "./statistical-input.ts";

export const PROBABILITY_FIELD: StatisticalField = {
  name: "probability",
  label: "Probability",
  kind: "probability",
  description: "Probability of the event, in the closed interval [0, 1].",
  example: "0.2",
};

export const ODDS_FIELD: StatisticalField = {
  name: "odds",
  label: "Odds",
  kind: "number",
  description: 'Odds for the event: a finite number >= 0, or { "kind": "positive-infinity" } for the exact odds of probability 1.',
  example: "0.25",
};

export const LOG_ODDS_FIELD: StatisticalField = {
  name: "logOdds",
  label: "Log-odds",
  kind: "number",
  description:
    'Natural-logarithm log-odds: a finite number, or { "kind": "positive-infinity" } / { "kind": "negative-infinity" } for the exact log-odds of probability 1 / 0.',
  example: "-1.3862943611198906",
};

export interface ProbabilityInput {
  readonly probability: number;
}

export interface OddsInput {
  readonly odds: number | ExtendedReal;
}

export interface LogOddsInput {
  readonly logOdds: number | ExtendedReal;
}

export interface LikelihoodRatioInput {
  readonly likelihoodUnderHypothesis: number;
  readonly likelihoodUnderAlternative: number;
  readonly hypothesisLabel?: string;
  readonly evidenceLabel?: string;
}

const CONVERSION_LIMITATIONS: readonly string[] = [
  "A change of representation: the result inherits every assumption of the supplied value and adds none.",
  "The supplied value is taken as given; nothing here estimates, calibrates or verifies it.",
];

const CONVERSION_BOUNDARIES: readonly string[] = [
  "Probability 1 gives odds +infinity and log-odds +infinity; probability 0 gives odds 0 and log-odds -infinity, carried as explicit extended-real kinds.",
  "A supplied probability below 1 has odds at most 2^53 - 1, so probability-to-odds never overflows.",
  "A finite log-odds above about 36.7 (or below about -745) rounds to probability 1 (or 0); the rounding is flagged and does not claim certainty.",
  "Odds above about 1e16 round to probability 1 at binary64 precision; the rounding is flagged.",
];

const CONVERSION_ASSUMPTIONS: readonly string[] = ["The supplied value describes one event and is taken exactly as supplied."];

const CONVERSION_CONDITIONS: readonly string[] = ["Use to inspect a value in another representation; not an estimate of anything by itself."];

const NOT_A_CLAIM = {
  kind: "none",
  reason: "Conversion between representations; it introduces no new probability claim.",
} as const;

const TO_ODDS_METHOD = "odds = p / (1 - p)";
const FROM_ODDS_METHOD = "p = O / (1 + O), evaluated as 1 - 1 / (1 + O) when O > 1 so large finite odds do not collapse to 1";
const TO_LOG_ODDS_METHOD = "L = ln(p / (1 - p)), evaluated as ln(p) - ln(1 - p)";
const FROM_LOG_ODDS_METHOD = "p = 1 / (1 + exp(-L)) for L >= 0 and exp(L) / (1 + exp(L)) for L < 0";
const LIKELIHOOD_RATIO_METHOD = "LR = P(E | H) / P(E | not H)";

export const PROBABILITY_TO_ODDS: StatisticalOperation<ProbabilityInput> = {
  algorithm: statisticalIdentity("odyssey.probability.to-odds"),
  family: "probability-odds",
  title: "Probability to odds",
  purpose: "Convert a probability into odds for the event while preserving the exact boundary values 0 and 1.",
  inputLabel: "probability",
  fields: [PROBABILITY_FIELD],
  demonstrationInput: { probability: 0.2 },
  demonstrationNote: "Synthetic value chosen so the odds are exactly 0.25 (1 to 4).",
  unit: UNIT_ODDS,
  scaleDescription: SCALE_ODDS,
  method: TO_ODDS_METHOD,
  numericalBoundaries: CONVERSION_BOUNDARIES,
  assumptions: CONVERSION_ASSUMPTIONS,
  applicabilityConditions: CONVERSION_CONDITIONS,
  limitations: CONVERSION_LIMITATIONS,
  probabilityClaim: NOT_A_CLAIM,
  evaluate(input) {
    const record = inputRecord(input);
    const probability = requireProbability(record["probability"], "probability");
    if (!probability.ok) {
      return statisticalNotComputed(probability.status, probability.reason);
    }
    const p = probability.value;
    const odds = oddsOfProbability(p);
    const interpretation =
      p === 1
        ? "A probability of 1 corresponds to odds +infinity, an exact mathematical value (not an overflow): under the supplied probability the complement never occurs."
        : p === 0
          ? "A probability of 0 corresponds to odds 0: under the supplied probability the event never occurs."
          : `A probability of ${p} corresponds to odds ${formatExtendedReal(odds)}: the event is expected ${formatExtendedReal(odds)} times as often as its complement. This is the supplied probability in another representation, not a new estimate.`;
    return statisticalComputed({
      primary: odds,
      unit: UNIT_ODDS,
      scaleDescription: SCALE_ODDS,
      method: TO_ODDS_METHOD,
      result: { probability: p, odds },
      normalization: [...CONVENTION_NOTES, BOUNDARY_CONVENTION],
      interpretation,
      parameters: [{ name: "probability", value: p, note: null }],
    });
  },
};

export const PROBABILITY_FROM_ODDS: StatisticalOperation<OddsInput> = {
  algorithm: statisticalIdentity("odyssey.probability.from-odds"),
  family: "probability-odds",
  title: "Odds to probability",
  purpose: "Convert odds for the event into a probability, including the exact odds +infinity of a certain event.",
  inputLabel: "odds",
  fields: [ODDS_FIELD],
  demonstrationInput: { odds: 0.25 },
  demonstrationNote: "Synthetic value chosen so the probability is exactly 0.2.",
  unit: UNIT_PROBABILITY,
  scaleDescription: SCALE_PROBABILITY,
  method: FROM_ODDS_METHOD,
  numericalBoundaries: CONVERSION_BOUNDARIES,
  assumptions: ["The supplied odds are odds for one event: a finite number >= 0 or the explicit value +infinity."],
  applicabilityConditions: CONVERSION_CONDITIONS,
  limitations: CONVERSION_LIMITATIONS,
  probabilityClaim: NOT_A_CLAIM,
  evaluate(input) {
    const record = inputRecord(input);
    const check = requireExtendedNonNegative(record["odds"], "odds", { allowNegativeInfinity: false });
    if (!check.ok) {
      return statisticalNotComputed(check.status, check.reason);
    }
    const odds = check.value;
    const { probability, saturated } = probabilityOfOdds(odds);
    const notes = [...CONVENTION_NOTES, BOUNDARY_CONVENTION];
    if (saturated && odds.kind === "finite") {
      notes.push(`The finite odds ${odds.value} round to probability 1 at binary64 precision; certainty is a rounding artifact here, not a claim.`);
    }
    return statisticalComputed({
      primary: finite(probability),
      unit: UNIT_PROBABILITY,
      scaleDescription: SCALE_PROBABILITY,
      method: FROM_ODDS_METHOD,
      result: { odds, probability, probabilityRoundedToOne: saturated },
      normalization: notes,
      interpretation: `Odds ${formatExtendedReal(odds)} correspond to probability ${probability}${saturated ? " (rounded up to 1 from finite odds)" : ""}. This is the supplied odds as a probability, not a new estimate.`,
      parameters: [{ name: "odds", value: odds, note: null }],
    });
  },
};

export const PROBABILITY_TO_LOG_ODDS: StatisticalOperation<ProbabilityInput> = {
  algorithm: statisticalIdentity("odyssey.probability.to-log-odds"),
  family: "probability-odds",
  title: "Probability to log-odds",
  purpose: "Convert a probability into its natural-logarithm log-odds, the scale on which Bayesian updates add.",
  inputLabel: "probability",
  fields: [PROBABILITY_FIELD],
  demonstrationInput: { probability: 0.5 },
  demonstrationNote: "Synthetic value 0.5, whose log-odds are exactly 0.",
  unit: UNIT_LOG_ODDS,
  scaleDescription: SCALE_LOG_ODDS,
  method: TO_LOG_ODDS_METHOD,
  numericalBoundaries: CONVERSION_BOUNDARIES,
  assumptions: CONVERSION_ASSUMPTIONS,
  applicabilityConditions: CONVERSION_CONDITIONS,
  limitations: CONVERSION_LIMITATIONS,
  probabilityClaim: NOT_A_CLAIM,
  evaluate(input) {
    const record = inputRecord(input);
    const probability = requireProbability(record["probability"], "probability");
    if (!probability.ok) {
      return statisticalNotComputed(probability.status, probability.reason);
    }
    const logOdds = logOddsOfProbability(probability.value);
    const interpretation =
      logOdds.kind === "finite"
        ? `A probability of ${probability.value} corresponds to log-odds ${logOdds.value} nats. This is the supplied probability in another representation, not a new estimate.`
        : `A probability of ${probability.value} corresponds to log-odds ${formatExtendedReal(logOdds)}, an exact mathematical value (not an overflow).`;
    return statisticalComputed({
      primary: logOdds,
      unit: UNIT_LOG_ODDS,
      scaleDescription: SCALE_LOG_ODDS,
      method: TO_LOG_ODDS_METHOD,
      result: { probability: probability.value, logOdds },
      normalization: [...CONVENTION_NOTES, BOUNDARY_CONVENTION],
      interpretation,
      parameters: [{ name: "probability", value: probability.value, note: null }],
    });
  },
};

export const PROBABILITY_FROM_LOG_ODDS: StatisticalOperation<LogOddsInput> = {
  algorithm: statisticalIdentity("odyssey.probability.from-log-odds"),
  family: "probability-odds",
  title: "Log-odds to probability",
  purpose: "Convert natural-logarithm log-odds back into a probability with a numerically stable logistic function.",
  inputLabel: "logOdds",
  fields: [LOG_ODDS_FIELD],
  demonstrationInput: { logOdds: -1.3862943611198906 },
  demonstrationNote: "Synthetic value equal to ln(0.25), which maps back to approximately 0.2.",
  unit: UNIT_PROBABILITY,
  scaleDescription: SCALE_PROBABILITY,
  method: FROM_LOG_ODDS_METHOD,
  numericalBoundaries: CONVERSION_BOUNDARIES,
  assumptions: ["The supplied value is the natural-logarithm log-odds of one event, or an explicit infinity kind."],
  applicabilityConditions: CONVERSION_CONDITIONS,
  limitations: CONVERSION_LIMITATIONS,
  probabilityClaim: NOT_A_CLAIM,
  evaluate(input) {
    const record = inputRecord(input);
    const check = requireExtendedNonNegative(record["logOdds"], "logOdds", { allowNegativeInfinity: true });
    if (!check.ok) {
      return statisticalNotComputed(check.status, check.reason);
    }
    const logOdds = check.value;
    const { probability, saturated } = probabilityOfLogOdds(logOdds);
    const notes = [...CONVENTION_NOTES, BOUNDARY_CONVENTION];
    if (saturated && logOdds.kind === "finite") {
      notes.push(
        `The finite log-odds ${logOdds.value} round to probability ${probability} at binary64 precision; the event is not thereby ${probability === 1 ? "certain" : "impossible"}.`,
      );
    }
    return statisticalComputed({
      primary: finite(probability),
      unit: UNIT_PROBABILITY,
      scaleDescription: SCALE_PROBABILITY,
      method: FROM_LOG_ODDS_METHOD,
      result: { logOdds, probability, probabilityRoundedToZeroOrOne: saturated },
      normalization: notes,
      interpretation: `Log-odds ${formatExtendedReal(logOdds)} correspond to probability ${probability}${saturated ? " (rounded to 0 or 1 from a finite log-odds)" : ""}. This is the supplied log-odds as a probability, not a new estimate.`,
      parameters: [{ name: "logOdds", value: logOdds, note: null }],
    });
  },
};

export type LikelihoodRatioDirection =
  | "favors-hypothesis"
  | "does-not-distinguish"
  | "favors-alternative"
  | "excludes-hypothesis"
  | "excludes-alternative";

const DIRECTION_TEXT: Record<LikelihoodRatioDirection, (ratio: string) => string> = {
  "favors-hypothesis": (ratio) =>
    `Likelihood ratio ${ratio} (> 1) favors the hypothesis: the evidence is ${ratio} times as probable under the hypothesis as under the alternative.`,
  "does-not-distinguish": () => "Likelihood ratio 1 does not distinguish the hypotheses.",
  "favors-alternative": (ratio) => `Likelihood ratio ${ratio} (< 1) favors the alternative.`,
  "excludes-hypothesis": () =>
    "Likelihood ratio 0: the evidence cannot occur under the hypothesis (numerator 0) but can under the alternative, so any finite positive prior odds become 0.",
  "excludes-alternative": () =>
    "Likelihood ratio +infinity, an exact mathematical value: the evidence cannot occur under the alternative (denominator 0), so any finite positive prior odds become +infinity.",
};

export const LIKELIHOOD_RATIO: StatisticalOperation<LikelihoodRatioInput> = {
  algorithm: statisticalIdentity("odyssey.probability.likelihood-ratio"),
  family: "probability-odds",
  title: "Likelihood ratio",
  purpose: "Compute P(E | H) / P(E | not H) from two explicitly supplied conditional probabilities and state what it favors.",
  inputLabel: "likelihoods",
  fields: [
    {
      name: "likelihoodUnderHypothesis",
      label: "Likelihood under the hypothesis",
      kind: "probability",
      description: "P(E | H): probability of the evidence under the hypothesis, in [0, 1].",
      example: "0.6",
    },
    {
      name: "likelihoodUnderAlternative",
      label: "Likelihood under the alternative",
      kind: "probability",
      description: "P(E | not H): probability of the evidence under the alternative, in [0, 1].",
      example: "0.2",
    },
    {
      name: "hypothesisLabel",
      label: "Hypothesis label (optional)",
      kind: "text",
      description: "Free label of the hypothesis H.",
      example: "The service is exploitable",
    },
    {
      name: "evidenceLabel",
      label: "Evidence label (optional)",
      kind: "text",
      description: "Free label of the evidence E.",
      example: "Observed banner mismatch",
    },
  ],
  demonstrationInput: { likelihoodUnderHypothesis: 0.6, likelihoodUnderAlternative: 0.2 },
  demonstrationNote: "Synthetic conditional probabilities chosen so the likelihood ratio is exactly 3.",
  unit: UNIT_LIKELIHOOD_RATIO,
  scaleDescription: SCALE_LIKELIHOOD_RATIO,
  method: LIKELIHOOD_RATIO_METHOD,
  numericalBoundaries: [
    "Numerator 0 with a positive denominator gives LR 0; a positive numerator with denominator 0 gives the exact value +infinity; 0 / 0 is undefined and yields no value.",
    "When both likelihoods are positive, the ratio of two binary64 numbers in [0, 1] can overflow (about 2e323); the ratio is then reported as null together with its exact natural logarithm. It cannot underflow to 0, because the smallest positive numerator over the largest denominator stays representable.",
    "Likelihoods are supplied by the caller; they are never inferred from evidence states, heuristic counts or model confidence.",
  ],
  assumptions: [
    "Both likelihoods are conditional probabilities of the same evidence under two mutually exclusive and exhaustive hypotheses.",
    "When the evidence covers several observations, both values must be joint likelihoods of all of them.",
  ],
  applicabilityConditions: ["Both conditional probabilities are known or explicitly assumed."],
  limitations: [
    "A likelihood ratio only says how evidence shifts odds; it is not a posterior probability and says nothing without a prior.",
    "The supplied likelihoods are assumptions unless they come from a justified statistical model; none exists in M3.2A.",
  ],
  probabilityClaim: {
    kind: "none",
    reason: "A likelihood ratio is a ratio of two probabilities of evidence, not the probability of a hypothesis.",
  },
  evaluate(input, limits: StatisticalOperationLimits) {
    const record = inputRecord(input);
    const numeratorCheck = requireProbability(record["likelihoodUnderHypothesis"], "likelihoodUnderHypothesis");
    if (!numeratorCheck.ok) {
      return statisticalNotComputed(numeratorCheck.status, numeratorCheck.reason);
    }
    const denominatorCheck = requireProbability(record["likelihoodUnderAlternative"], "likelihoodUnderAlternative");
    if (!denominatorCheck.ok) {
      return statisticalNotComputed(denominatorCheck.status, denominatorCheck.reason);
    }
    const hypothesisCheck = requireText(record["hypothesisLabel"], "hypothesisLabel", limits.maxTextLength);
    if (!hypothesisCheck.ok) {
      return statisticalNotComputed(hypothesisCheck.status, hypothesisCheck.reason);
    }
    const evidenceCheck = requireText(record["evidenceLabel"], "evidenceLabel", limits.maxTextLength);
    if (!evidenceCheck.ok) {
      return statisticalNotComputed(evidenceCheck.status, evidenceCheck.reason);
    }
    const numerator = numeratorCheck.value;
    const denominator = denominatorCheck.value;
    if (numerator === 0 && denominator === 0) {
      return statisticalNotComputed(
        "inapplicable",
        "Both likelihoods are 0: the likelihood ratio 0/0 is undefined and cannot distinguish the hypotheses. No value is computed.",
      );
    }
    const notes = [...CONVENTION_NOTES];
    let likelihoodRatio: ExtendedReal | null;
    let logLikelihoodRatio: ExtendedReal;
    let direction: LikelihoodRatioDirection;
    if (numerator === 0) {
      likelihoodRatio = finite(0);
      logLikelihoodRatio = NEGATIVE_INFINITY;
      direction = "excludes-hypothesis";
    } else if (denominator === 0) {
      likelihoodRatio = POSITIVE_INFINITY;
      logLikelihoodRatio = POSITIVE_INFINITY;
      direction = "excludes-alternative";
    } else {
      const quotient = numerator / denominator;
      if (Number.isFinite(quotient) && quotient > 0) {
        likelihoodRatio = finite(quotient);
      } else {
        likelihoodRatio = null;
        notes.push(
          `The ratio ${numerator} / ${denominator} is positive and finite in exact arithmetic but ${Number.isFinite(quotient) ? "underflows to 0" : "overflows"} in binary64; it is reported as null together with its exact natural logarithm.`,
        );
      }
      logLikelihoodRatio = finite(Math.log(numerator) - Math.log(denominator));
      direction =
        numerator === denominator ? "does-not-distinguish" : numerator > denominator ? "favors-hypothesis" : "favors-alternative";
    }
    const shown =
      likelihoodRatio === null
        ? `not representable in binary64 (natural log ${formatExtendedReal(logLikelihoodRatio)})`
        : formatExtendedReal(likelihoodRatio);
    return statisticalComputed({
      primary: likelihoodRatio,
      unit: UNIT_LIKELIHOOD_RATIO,
      scaleDescription: SCALE_LIKELIHOOD_RATIO,
      method: LIKELIHOOD_RATIO_METHOD,
      result: {
        hypothesisLabel: hypothesisCheck.value,
        evidenceLabel: evidenceCheck.value,
        likelihoodUnderHypothesis: numerator,
        likelihoodUnderAlternative: denominator,
        likelihoodRatio,
        logLikelihoodRatio,
        direction,
      },
      normalization: notes,
      interpretation: `${DIRECTION_TEXT[direction](shown)} ${NOT_OPERATIONAL}`,
      parameters: [
        { name: "likelihoodUnderHypothesis", value: numerator, note: null },
        { name: "likelihoodUnderAlternative", value: denominator, note: null },
      ],
    });
  },
};

const PROBABILITY_OPERATIONS: readonly StatisticalOperation[] = [
  PROBABILITY_TO_ODDS,
  PROBABILITY_FROM_ODDS,
  PROBABILITY_TO_LOG_ODDS,
  PROBABILITY_FROM_LOG_ODDS,
  LIKELIHOOD_RATIO,
];

export default PROBABILITY_OPERATIONS;
