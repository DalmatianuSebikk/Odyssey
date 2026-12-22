/**
 * Shared numerical conventions and units for the statistical operations (M3.2A).
 * Every computed result repeats the conventions that matter for reading it.
 */
import { EXTENDED_REAL_CONVENTION } from "./extended-real.ts";

export const UNIT_PROBABILITY = "probability";
export const UNIT_ODDS = "odds";
export const UNIT_LOG_ODDS = "log-odds";
export const UNIT_LIKELIHOOD_RATIO = "likelihood-ratio";
export const UNIT_BRIER = "brier-score";
export const UNIT_NATS = "nats";
export const UNIT_SHAPE = "shape-parameter";
export const UNIT_RATE = "expected-rate";

export const SCALE_PROBABILITY = "Probability of an event, in the closed interval [0, 1].";
export const SCALE_ODDS = "Odds for the event, P(event) / P(not event), on [0, +infinity).";
export const SCALE_LOG_ODDS = "Natural-logarithm log-odds of the event, in nats, on (-infinity, +infinity).";
export const SCALE_LIKELIHOOD_RATIO =
  "Likelihood ratio P(E | H) / P(E | not H) on [0, +infinity); 1 does not distinguish the hypotheses.";
export const SCALE_BRIER = "Squared-error loss of a probability forecast, on [0, 1]; lower is better.";
export const SCALE_NATS = "Negative log-likelihood of a probability forecast in nats, on [0, +infinity); lower is better.";
export const SCALE_SHAPE = "Positive shape parameter of a Beta distribution.";
export const SCALE_RATE = "Posterior mean of the modeled event rate under the Beta-Bernoulli model, in [0, 1].";

export const BINARY64_CONVENTION =
  "Arithmetic is IEEE 754 binary64 with round-to-nearest; logarithms are natural (nats). Identical inputs reproduce identical results on one runtime; the last digit may differ across JavaScript engines.";

export const BOUNDARY_CONVENTION =
  "Probability 0 gives odds 0 and log-odds -infinity; probability 1 gives odds +infinity and log-odds +infinity. These exact values are carried as explicit extended-real kinds, never as finite approximations.";

export const EXTENDED_REAL_NOTE = EXTENDED_REAL_CONVENTION;

export const NOT_OPERATIONAL =
  "Experimental result computed from explicitly supplied parameters: it is not an operational confidence score, finding or verdict.";

/** Shared convention notes that precede the operation-specific ones. */
export const CONVENTION_NOTES: readonly string[] = [BINARY64_CONVENTION, EXTENDED_REAL_NOTE];
