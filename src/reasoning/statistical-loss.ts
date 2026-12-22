/**
 * Statistical prediction loss (M3.2A).
 *
 *   Brier(p, y)   = (p - y)^2                                  on [0, 1]
 *   logLoss(p, y) = -ln(p) if y = 1, -ln(1 - p) if y = 0       in nats, on [0, +infinity)
 *
 * A loss measures the predictive performance of a probability forecast
 * against an outcome that was verified as positive or negative. An
 * unresolved outcome is excluded and counted; it is never read as a negative
 * label. An incorrect certain prediction has an infinite theoretical
 * logarithmic loss, carried as an explicit extended-real value and never
 * clipped.
 *
 * A loss says nothing beyond predictive performance: it is not intelligence,
 * capability or an operational judgement, and it is not a probability.
 * Outcomes are supplied by the caller; nothing is learned from mission
 * records here.
 */
import {
  CANCELLATION_POLL_INTERVAL,
  compensatedAccumulator,
  describeValue,
  shouldAbort,
  type CancelCheck,
} from "./numerical.ts";
import {
  POSITIVE_INFINITY,
  finite,
  type ExtendedReal,
} from "./extended-real.ts";
import {
  CONVENTION_NOTES,
  NOT_OPERATIONAL,
  SCALE_BRIER,
  SCALE_NATS,
  UNIT_BRIER,
  UNIT_NATS,
} from "./statistical-conventions.ts";
import {
  type StatisticalEvaluation,
  type StatisticalField,
  type StatisticalOperation,
  type StatisticalOperationLimits,
  type UsedParameter,
  inputRecord,
  isPlainRecord,
  statisticalBoundExceeded,
  statisticalComputed,
  statisticalIdentity,
  statisticalNotComputed,
} from "./statistical-types.ts";
import { requireOneOf, requireProbability } from "./statistical-input.ts";

export const OUTCOMES = ["positive", "negative", "unresolved"] as const;
export type OutcomeLabel = (typeof OUTCOMES)[number];
export type ResolvedOutcome = Exclude<OutcomeLabel, "unresolved">;

export interface PredictionInput {
  readonly prediction: number;
  readonly outcome: OutcomeLabel;
}

export interface DatasetInput {
  readonly items: readonly PredictionInput[];
}

export const PREDICTION_FIELD: StatisticalField = {
  name: "prediction",
  label: "Prediction",
  kind: "probability",
  description: "Probability forecast of the event, in the closed interval [0, 1].",
  example: "0.8",
};

export const OUTCOME_FIELD: StatisticalField = {
  name: "outcome",
  label: "Outcome",
  kind: "select",
  description: "Independently verified outcome of the predicted event. An unresolved outcome is excluded and counted, never scored as a negative.",
  example: "positive",
  options: OUTCOMES,
};

export const BRIER_METHOD = "Brier(p, y) = (p - y)^2, with y = 1 for a positive outcome and y = 0 for a negative outcome";
export const LOG_LOSS_METHOD = "logLoss(p, y) = -ln(p) if y = 1; -ln(1 - p) if y = 0 (nats)";
export const DATASET_METHOD =
  "mean Brier = (1 / N) sum (p_i - y_i)^2 and mean log loss = (1 / N) sum logLoss(p_i, y_i) over the N resolved items; unresolved items are excluded and counted";

const LOSS_ASSUMPTIONS: readonly string[] = [
  "The prediction is a probability of one event supplied by the caller; the outcome was verified independently of the prediction and is supplied as positive, negative or unresolved.",
  "An unresolved outcome carries no label: it is excluded from every mean and counted, never treated as a negative.",
  "Losses are computed with natural logarithms (nats); a change of unit rescales the log loss only.",
];

const LOSS_BOUNDARIES: readonly string[] = [
  "A perfectly correct certain prediction has Brier loss 0 and log loss 0.",
  "An incorrect certain prediction (prediction 1 with a negative outcome, or 0 with a positive outcome) has Brier loss 1 and an infinite theoretical log loss, carried as the explicit extended-real value +infinity and never clipped.",
  "Brier loss lies in [0, 1]; log loss lies in [0, +infinity).",
  "A prediction extremely close to the wrong outcome has a large finite log loss of up to about 745 nats; nothing is rounded to infinity.",
];

const LOSS_LIMITATIONS: readonly string[] = [
  "A loss measures predictive performance of a supplied forecast only: it says nothing about intelligence, capability, correctness of a mission conclusion or operational risk.",
  "Experimental: predictions and outcomes are supplied by the caller; nothing here stores a forecast, verifies an outcome or learns from mission records.",
  "An individual loss is one data point; mean losses over few items are not evidence of calibration.",
];

const NOT_A_PROBABILITY = {
  kind: "none",
  reason: "A prediction loss scores a forecast; it is not a probability of an event.",
} as const;

const UNRESOLVED_REASON =
  "The outcome is unresolved: no loss is scored, and an unresolved outcome is never treated as a negative label.";

type ItemScore =
  | {
      readonly kind: "resolved";
      readonly prediction: number;
      readonly outcome: ResolvedOutcome;
      readonly brier: number;
      readonly logLoss: ExtendedReal;
    }
  | { readonly kind: "unresolved" }
  | { readonly kind: "invalid"; readonly status: "invalid-input" | "missing-observations"; readonly reason: string };

/** Score one forecast/outcome pair; pure, with no substitution for missing or invalid values. */
export function scoreItem(value: unknown, label: string): ItemScore {
  if (!isPlainRecord(value)) {
    return {
      kind: "invalid",
      status: "invalid-input",
      reason: `${label} must be an object with prediction and outcome; received ${describeValue(value)}. No value is substituted for invalid input.`,
    };
  }
  const predictionCheck = requireProbability(value["prediction"], `${label} prediction`);
  if (!predictionCheck.ok) {
    return { kind: "invalid", status: predictionCheck.status, reason: predictionCheck.reason };
  }
  const outcomeCheck = requireOneOf(value["outcome"], `${label} outcome`, OUTCOMES);
  if (!outcomeCheck.ok) {
    return { kind: "invalid", status: outcomeCheck.status, reason: outcomeCheck.reason };
  }
  if (outcomeCheck.value === "unresolved") {
    return { kind: "unresolved" };
  }
  const prediction = predictionCheck.value;
  const positive = outcomeCheck.value === "positive";
  // A correct certain prediction is exactly 0, never a negative zero.
  const logLossValue = positive ? -Math.log(prediction) : -Math.log1p(-prediction);
  return {
    kind: "resolved",
    prediction,
    outcome: outcomeCheck.value,
    brier: (prediction - (positive ? 1 : 0)) ** 2,
    logLoss:
      (positive && prediction === 0) || (!positive && prediction === 1)
        ? POSITIVE_INFINITY
        : finite(logLossValue === 0 ? 0 : logLossValue),
  };
}

function evaluateIndividual(
  record: Record<string, unknown>,
): { readonly ok: true; readonly score: Extract<ItemScore, { kind: "resolved" }> } | { readonly ok: false; readonly evaluation: StatisticalEvaluation } {
  const score = scoreItem(record, "The input");
  if (score.kind === "unresolved") {
    return { ok: false, evaluation: statisticalNotComputed("missing-observations", UNRESOLVED_REASON) };
  }
  if (score.kind === "invalid") {
    return { ok: false, evaluation: statisticalNotComputed(score.status, score.reason) };
  }
  return { ok: true, score };
}

export const BRIER_SCORE: StatisticalOperation<PredictionInput> = {
  algorithm: statisticalIdentity("odyssey.loss.brier-score"),
  family: "prediction-loss",
  title: "Brier score (individual forecast)",
  purpose: "Score one probability forecast against its verified outcome with the squared-error Brier loss.",
  inputLabel: "forecast and outcome",
  fields: [PREDICTION_FIELD, OUTCOME_FIELD],
  demonstrationInput: { prediction: 0.9, outcome: "negative" },
  demonstrationNote: "Synthetic forecast 0.9 of an event whose verified outcome was negative: Brier loss 0.81.",
  unit: UNIT_BRIER,
  scaleDescription: SCALE_BRIER,
  method: BRIER_METHOD,
  numericalBoundaries: LOSS_BOUNDARIES,
  assumptions: LOSS_ASSUMPTIONS,
  applicabilityConditions: ["One probability forecast with a verified positive or negative outcome is supplied."],
  limitations: LOSS_LIMITATIONS,
  probabilityClaim: NOT_A_PROBABILITY,
  evaluate(input): StatisticalEvaluation {
    const outcome = evaluateIndividual(inputRecord(input));
    if (!outcome.ok) {
      return outcome.evaluation;
    }
    const { score } = outcome;
    return statisticalComputed({
      primary: finite(score.brier),
      unit: UNIT_BRIER,
      scaleDescription: SCALE_BRIER,
      method: BRIER_METHOD,
      result: {
        prediction: score.prediction,
        outcome: score.outcome,
        eventIndicator: score.outcome === "positive" ? 1 : 0,
        brier: score.brier,
      },
      normalization: [...CONVENTION_NOTES, "One forecast, one verified outcome; no aggregation."],
      interpretation: `Forecast ${score.prediction} against a ${score.outcome} outcome has Brier loss ${score.brier}. ${NOT_OPERATIONAL}`,
      parameters: [
        { name: "prediction", value: score.prediction, note: null },
        { name: "outcome", value: score.outcome, note: null },
      ],
    });
  },
};

export const LOG_LOSS: StatisticalOperation<PredictionInput> = {
  algorithm: statisticalIdentity("odyssey.loss.log-loss"),
  family: "prediction-loss",
  title: "Log loss (individual forecast)",
  purpose: "Score one probability forecast against its verified outcome with the logarithmic loss in nats, keeping an infinite loss infinite.",
  inputLabel: "forecast and outcome",
  fields: [PREDICTION_FIELD, OUTCOME_FIELD],
  demonstrationInput: { prediction: 0.9, outcome: "negative" },
  demonstrationNote: "Synthetic forecast 0.9 of an event whose verified outcome was negative: log loss about 2.303 nats.",
  unit: UNIT_NATS,
  scaleDescription: SCALE_NATS,
  method: LOG_LOSS_METHOD,
  numericalBoundaries: LOSS_BOUNDARIES,
  assumptions: LOSS_ASSUMPTIONS,
  applicabilityConditions: ["One probability forecast with a verified positive or negative outcome is supplied."],
  limitations: LOSS_LIMITATIONS,
  probabilityClaim: NOT_A_PROBABILITY,
  evaluate(input): StatisticalEvaluation {
    const outcome = evaluateIndividual(inputRecord(input));
    if (!outcome.ok) {
      return outcome.evaluation;
    }
    const { score } = outcome;
    const certain = score.logLoss.kind === "positive-infinity";
    const certainNote =
      " The forecast was certain and wrong: the theoretical log loss is infinite and is kept as the exact value +infinity, never clipped.";
    return statisticalComputed({
      primary: score.logLoss,
      unit: UNIT_NATS,
      scaleDescription: SCALE_NATS,
      method: LOG_LOSS_METHOD,
      result: {
        prediction: score.prediction,
        outcome: score.outcome,
        logLoss: score.logLoss,
      },
      normalization: [...CONVENTION_NOTES, "One forecast, one verified outcome; no aggregation.", ...(certain ? [certainNote.trim()] : [])],
      interpretation: `Forecast ${score.prediction} against a ${score.outcome} outcome has log loss ${score.logLoss.kind === "finite" ? `${score.logLoss.value} nats` : "+infinity nats"}.${certainNote} ${NOT_OPERATIONAL}`,
      parameters: [
        { name: "prediction", value: score.prediction, note: null },
        { name: "outcome", value: score.outcome, note: null },
      ],
    });
  },
};

export const SCORE_DATASET: StatisticalOperation<DatasetInput> = {
  algorithm: statisticalIdentity("odyssey.loss.score-dataset"),
  family: "prediction-loss",
  title: "Score a dataset of forecasts",
  purpose:
    "Compute the mean Brier loss and the mean log loss over a supplied dataset of forecasts, excluding and counting unresolved outcomes.",
  inputLabel: "forecast dataset",
  fields: [
    {
      name: "items",
      label: "Forecast items",
      kind: "json",
      description:
        'Array of { "prediction", "outcome" } objects. outcome is "positive", "negative" or "unresolved"; an unresolved outcome is excluded and counted.',
      example: '[{"prediction":0.8,"outcome":"positive"},{"prediction":0.3,"outcome":"negative"}]',
    },
  ],
  demonstrationInput: {
    items: [
      { prediction: 0.8, outcome: "positive" },
      { prediction: 0.3, outcome: "negative" },
    ],
  },
  demonstrationNote: "Synthetic forecasts 0.8 (positive outcome) and 0.3 (negative outcome): mean Brier loss 0.065.",
  unit: UNIT_BRIER,
  scaleDescription: SCALE_BRIER,
  method: DATASET_METHOD,
  numericalBoundaries: [
    ...LOSS_BOUNDARIES,
    "Datasets above the configured maxDatasetItems bound are rejected with boundedLimitApplied, never truncated.",
    "A mean log loss that includes an infinite individual loss is reported as +infinity.",
  ],
  assumptions: [
    ...LOSS_ASSUMPTIONS,
    "Items are scored exactly as supplied: no weighting, ordering or grouping, and every resolved item counts once.",
  ],
  applicabilityConditions: ["A non-empty array of forecast/outcome pairs is supplied and at least one outcome is resolved."],
  limitations: [
    ...LOSS_LIMITATIONS,
    "Per-item results are not returned for a dataset; score one item individually to inspect it. Forecasts and outcomes are not matched against any stored prediction record.",
  ],
  probabilityClaim: NOT_A_PROBABILITY,
  evaluate(input, limits: StatisticalOperationLimits, cancel: CancelCheck): StatisticalEvaluation {
    const record = inputRecord(input);
    const items = record["items"];
    if (!Array.isArray(items)) {
      return statisticalNotComputed(
        "invalid-input",
        `items must be an array of { prediction, outcome } objects; received ${describeValue(items)}. No value is substituted for invalid input.`,
      );
    }
    if (items.length === 0) {
      return statisticalNotComputed(
        "invalid-input",
        "The dataset is empty: a mean loss over zero forecasts is undefined, so no value is computed.",
      );
    }
    if (items.length > limits.maxDatasetItems) {
      return statisticalBoundExceeded("maxDatasetItems", limits.maxDatasetItems, items.length, "The dataset item count");
    }
    const brier = compensatedAccumulator();
    const logLoss = compensatedAccumulator();
    let scoredCount = 0;
    let unresolvedCount = 0;
    let containsInfiniteLogLoss = false;
    for (let index = 0; index < items.length; index += 1) {
      if (index % CANCELLATION_POLL_INTERVAL === 0 && shouldAbort(cancel)) {
        return statisticalNotComputed(
          "cancelled",
          "The dataset scoring was cancelled before completion; no partial result is reported.",
        );
      }
      const score = scoreItem(items[index], `Item ${index}`);
      if (score.kind === "invalid") {
        // One invalid item rejects the whole dataset; nothing is dropped silently.
        return statisticalNotComputed(score.status, `${score.reason} Because item ${index} cannot be scored, the whole dataset is rejected.`);
      }
      if (score.kind === "unresolved") {
        unresolvedCount += 1;
        continue;
      }
      scoredCount += 1;
      brier.add(score.brier);
      if (score.logLoss.kind === "finite") {
        logLoss.add(score.logLoss.value);
      } else {
        // Only the positive kind is produced: an incorrect certain prediction keeps its infinite loss.
        containsInfiniteLogLoss = true;
      }
    }
    if (scoredCount === 0) {
      return statisticalNotComputed(
        "missing-observations",
        `All ${unresolvedCount} outcome(s) are unresolved: no loss is scored, and unresolved outcomes are never treated as negatives.`,
      );
    }
    const meanBrier = brier.total() / scoredCount;
    const meanLogLoss: ExtendedReal = containsInfiniteLogLoss
      ? POSITIVE_INFINITY
      : finite(logLoss.total() / scoredCount);
    const meanLogLossText = meanLogLoss.kind === "finite" ? `${meanLogLoss.value} nats` : "+infinity nats";
    return statisticalComputed({
      primary: finite(meanBrier),
      unit: UNIT_BRIER,
      scaleDescription: SCALE_BRIER,
      method: DATASET_METHOD,
      result: {
        itemCount: items.length,
        scoredCount,
        unresolvedCount,
        aggregation: "resolved-items-only",
        meanBrier,
        meanLogLoss,
        containsInfiniteLogLoss,
      },
      normalization: [
        ...CONVENTION_NOTES,
        "Means are taken over the resolved items only (Neumaier compensated summation); unresolved outcomes are excluded and counted, never scored as negatives.",
        containsInfiniteLogLoss
          ? "At least one resolved item is an incorrect certain prediction with an infinite log loss; the mean log loss is therefore the exact value +infinity and is not clipped."
          : "No resolved item has an infinite log loss.",
      ],
      interpretation: `Over ${scoredCount} resolved forecast(s): mean Brier loss ${meanBrier}, mean log loss ${meanLogLossText}. ${unresolvedCount} unresolved outcome(s) excluded and not treated as negatives. ${NOT_OPERATIONAL}`,
      parameters: [
        {
          name: "itemCount",
          value: items.length,
          note: "Dataset size only; individual forecasts and outcomes stay in the canonical input digest, not in this parameter record.",
        },
        { name: "scoredCount", value: scoredCount, note: null },
        { name: "unresolvedCount", value: unresolvedCount, note: null },
      ],
    });
  },
};
