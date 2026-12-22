/**
 * Catalog of the deterministic statistical operations (M3.2A).
 *
 * Thirteen versioned operations in five families:
 *
 * - probability-odds: probability ↔ odds ↔ log-odds, likelihood ratio
 * - bayesian-inference: single-step and sequential Bayes updates
 * - sensitivity-analysis: posterior range over supplied bounds
 * - prediction-loss: Brier loss, log loss, dataset scoring
 * - parameter-estimation: Beta-Bernoulli posterior and moments
 *
 * They are siblings of the measurement primitives: registered in the same
 * trusted registry, wrapped in the same `ReasoningResultEnvelope`, pure and
 * offline. Adding an operation: define it in a focused family module, add it
 * to `STATISTICAL_OPERATIONS` in family order and cover it with
 * reference-value tests.
 */
import type { StatisticalOperation } from "./statistical-types.ts";
import {
  LIKELIHOOD_RATIO,
  PROBABILITY_FROM_LOG_ODDS,
  PROBABILITY_FROM_ODDS,
  PROBABILITY_TO_LOG_ODDS,
  PROBABILITY_TO_ODDS,
} from "./statistical-probability.ts";
import { BAYES_UPDATE } from "./statistical-bayes.ts";
import { BAYES_SEQUENTIAL_UPDATE } from "./statistical-sequential.ts";
import { SENSITIVITY_BAYES_UPDATE } from "./statistical-sensitivity.ts";
import { BRIER_SCORE, LOG_LOSS, SCORE_DATASET } from "./statistical-loss.ts";
import {
  BETA_BERNOULLI_MOMENTS,
  BETA_BERNOULLI_POSTERIOR_PARAMETERS,
} from "./statistical-beta-bernoulli.ts";

export const STATISTICAL_OPERATIONS: readonly StatisticalOperation[] = [
  PROBABILITY_TO_ODDS,
  PROBABILITY_FROM_ODDS,
  PROBABILITY_TO_LOG_ODDS,
  PROBABILITY_FROM_LOG_ODDS,
  LIKELIHOOD_RATIO,
  BAYES_UPDATE,
  BAYES_SEQUENTIAL_UPDATE,
  SENSITIVITY_BAYES_UPDATE,
  BRIER_SCORE,
  LOG_LOSS,
  SCORE_DATASET,
  BETA_BERNOULLI_POSTERIOR_PARAMETERS,
  BETA_BERNOULLI_MOMENTS,
];

export * from "./extended-real.ts";
export * from "./statistical-types.ts";
export * from "./statistical-input.ts";
export * from "./statistical-conventions.ts";
export * from "./statistical-probability.ts";
export * from "./statistical-bayes.ts";
export * from "./statistical-sequential.ts";
export * from "./statistical-sensitivity.ts";
export * from "./statistical-loss.ts";
export * from "./statistical-beta-bernoulli.ts";
export * from "./statistical-envelope.ts";
