/**
 * Single-step Bayesian inference from an explicitly supplied prior and
 * likelihood ratio (M3.2A).
 *
 *   odds_post = odds_prior x LR          L_post = L_prior + ln(LR)
 *
 * The update runs in log-odds space, so it stays stable for extreme priors
 * and likelihood ratios, and it keeps the exact boundary values: prior 0 with
 * LR 3 stays 0, prior 0.5 with LR 0 becomes 0. Two combinations are
 * mathematically undefined (odds 0 with LR +infinity, odds +infinity with LR
 * 0); they produce no value instead of an arbitrary one.
 *
 * The prior and the likelihood ratio are supplied by the caller. Nothing is
 * estimated from mission records, and the result is an experimental
 * probability of the hypothesis, never an operational confidence score.
 */
import {
  BOUNDARY_CONVENTION,
  CONVENTION_NOTES,
  NOT_OPERATIONAL,
  SCALE_PROBABILITY,
  UNIT_PROBABILITY,
} from "./statistical-conventions.ts";
import {
  addExtended,
  finite,
  formatExtendedReal,
  logLikelihoodRatioOf,
  logOddsOfProbability,
  oddsOfLogOdds,
  oddsOfProbability,
  probabilityOfLogOdds,
  type ExtendedReal,
} from "./extended-real.ts";
import {
  type StatisticalEvaluation,
  type StatisticalField,
  type StatisticalOperation,
  type StatisticalOperationLimits,
  type UsedParameter,
  inputRecord,
  statisticalComputed,
  statisticalIdentity,
  statisticalNotComputed,
} from "./statistical-types.ts";
import { isAbsent, requireFinite, requireOneOf, requireProbability, requireText } from "./statistical-input.ts";

/** The prior probability field shared by every posterior operation. */
export const PRIOR_PROBABILITY_FIELD: StatisticalField = {
  name: "priorProbability",
  label: "Prior probability",
  kind: "probability",
  description: "Explicitly supplied prior probability of the hypothesis, in the closed interval [0, 1]. No default prior is applied.",
  example: "0.2",
};

/** One point of a binary Bayes model in all three representations. */
export type BayesState = {
  readonly probability: number;
  /** Exact odds; null when finite in exact arithmetic but exp(L) overflows binary64. */
  readonly odds: ExtendedReal | null;
  readonly logOdds: ExtendedReal;
  /** True when a finite log-odds value rounds the probability to exactly 0 or 1. */
  readonly probabilityRoundedToZeroOrOne: boolean;
};

export function bayesStateOfProbability(probability: number): BayesState {
  return {
    probability,
    odds: oddsOfProbability(probability),
    logOdds: logOddsOfProbability(probability),
    probabilityRoundedToZeroOrOne: false,
  };
}

export function bayesStateOfLogOdds(logOdds: ExtendedReal): BayesState {
  const { probability, saturated } = probabilityOfLogOdds(logOdds);
  const odds = oddsOfLogOdds(logOdds);
  return { probability, odds: odds.ok ? odds.value : null, logOdds, probabilityRoundedToZeroOrOne: saturated };
}

export type BayesStep =
  | { readonly ok: true; readonly state: BayesState }
  | { readonly ok: false; readonly reason: "indeterminate" | "overflow" };

/** One multiplicative Bayes update in log-odds space. */
export function applyLogLikelihoodRatio(priorLogOdds: ExtendedReal, logLikelihoodRatio: ExtendedReal): BayesStep {
  const sum = addExtended(priorLogOdds, logLikelihoodRatio);
  return sum.ok ? { ok: true, state: bayesStateOfLogOdds(sum.value) } : { ok: false, reason: sum.reason };
}

/** Notes that keep a rounded or unrepresentable value from being read as exact. */
export function bayesStateNotes(state: BayesState, label: string): string[] {
  const notes: string[] = [];
  if (state.odds === null && state.logOdds.kind === "finite") {
    notes.push(
      `${label} odds are not representable: exp(log-odds) overflows binary64 at log-odds ${state.logOdds.value}. The log-odds are exact; neither a finite nor an infinite odds value is reported.`,
    );
  }
  if (state.probabilityRoundedToZeroOrOne && state.logOdds.kind === "finite") {
    notes.push(
      `${label} probability rounds to ${state.probability} at binary64 precision from the finite log-odds ${state.logOdds.value}; the hypothesis is not thereby ${state.probability === 1 ? "certain" : "excluded"}.`,
    );
  }
  return notes;
}

export const EVIDENCE_SCOPES = ["single-observation", "joint-over-several-observations"] as const;
export type EvidenceScope = (typeof EVIDENCE_SCOPES)[number];

export interface BayesUpdateInput {
  readonly priorProbability: number;
  readonly likelihoodRatio?: number;
  readonly likelihoodUnderHypothesis?: number;
  readonly likelihoodUnderAlternative?: number;
  readonly evidenceScope?: EvidenceScope;
  readonly hypothesisLabel?: string;
  readonly evidenceLabel?: string;
}

export const UPDATE_METHOD = "L_post = L_prior + ln(LR); odds_post = odds_prior x LR; p = 1 / (1 + exp(-L))";

export const BAYES_ASSUMPTIONS: readonly string[] = [
  "The prior probability and the likelihood ratio are supplied assumptions; they are not estimated from mission records or evidence states.",
  "The likelihood ratio relates the evidence to two mutually exclusive and exhaustive hypotheses. When the evidence covers several observations, the supplied likelihoods must be joint likelihoods of all of them; marginal likelihood ratios may not be multiplied without a conditioning assumption.",
  "Evidence states (supported, contradicted, unknown, conflict), heuristic counts and model confidence have no numerical likelihood meaning and are never converted into likelihood ratios.",
];

export const BAYES_LIMITATIONS: readonly string[] = [
  "Experimental: the posterior is only as justified as the supplied prior and likelihood ratio, and it is not calibrated.",
  "A posterior probability is not an operational finding, verdict or confirmed classification.",
  "No dependency between observations is modelled by the single-step update; use the sequential operation with an explicit dependency assumption for several observations.",
];

const BAYES_BOUNDARIES: readonly string[] = [
  "Prior 0 stays 0 for every finite likelihood ratio; prior 1 stays 1 for every positive likelihood ratio.",
  "Prior 0 with likelihood ratio +infinity and prior 1 with likelihood ratio 0 are undefined (0 x infinity); no value is computed.",
  "A finite log-odds above about 36.7 (below about -745) rounds the probability to 1 (0); the rounding is flagged and does not claim certainty.",
  "Posterior odds above about 1.8e308 are not representable and are reported as null together with the exact log-odds.",
];

type LikelihoodRead =
  | {
      readonly ok: true;
      readonly likelihoodRatio: ExtendedReal | null;
      readonly logLikelihoodRatio: ExtendedReal;
      readonly viaLikelihoods: boolean;
      readonly parameters: readonly UsedParameter[];
      readonly notes: readonly string[];
    }
  | { readonly ok: false; readonly status: "invalid-input" | "missing-observations" | "inapplicable"; readonly reason: string };

/** Read the likelihood ratio, supplied either directly or as two likelihoods (never both). */
function readLikelihood(record: Record<string, unknown>): LikelihoodRead {
  const direct = record["likelihoodRatio"];
  const hasLikelihoods = !isAbsent(record["likelihoodUnderHypothesis"]) || !isAbsent(record["likelihoodUnderAlternative"]);
  if (!isAbsent(direct) && hasLikelihoods) {
    return {
      ok: false,
      status: "invalid-input",
      reason: "Supply either likelihoodRatio or the two likelihoods, not both; two sources for one quantity cannot be reconciled.",
    };
  }
  if (!isAbsent(direct)) {
    const check = requireFinite(direct, "likelihoodRatio", "non-negative");
    if (!check.ok) {
      return { ok: false, status: check.status, reason: check.reason };
    }
    return {
      ok: true,
      likelihoodRatio: finite(check.value),
      logLikelihoodRatio: logLikelihoodRatioOf(check.value),
      viaLikelihoods: false,
      parameters: [{ name: "likelihoodRatio", value: check.value, note: null }],
      notes: [],
    };
  }
  if (!hasLikelihoods) {
    return {
      ok: false,
      status: "missing-observations",
      reason: "No likelihood information was supplied: provide likelihoodRatio or both likelihoodUnderHypothesis and likelihoodUnderAlternative. No value is substituted for missing input.",
    };
  }
  const numeratorCheck = requireProbability(record["likelihoodUnderHypothesis"], "likelihoodUnderHypothesis");
  if (!numeratorCheck.ok) {
    return { ok: false, status: numeratorCheck.status, reason: numeratorCheck.reason };
  }
  const denominatorCheck = requireProbability(record["likelihoodUnderAlternative"], "likelihoodUnderAlternative");
  if (!denominatorCheck.ok) {
    return { ok: false, status: denominatorCheck.status, reason: denominatorCheck.reason };
  }
  const numerator = numeratorCheck.value;
  const denominator = denominatorCheck.value;
  if (numerator === 0 && denominator === 0) {
    return {
      ok: false,
      status: "inapplicable",
      reason: "Both likelihoods are 0: the likelihood ratio 0/0 is undefined, so no posterior is computed.",
    };
  }
  const notes: string[] = [];
  let likelihoodRatio: ExtendedReal | null;
  let logLikelihoodRatio: ExtendedReal;
  if (numerator === 0) {
    likelihoodRatio = finite(0);
    logLikelihoodRatio = logLikelihoodRatioOf(0);
  } else if (denominator === 0) {
    likelihoodRatio = { kind: "positive-infinity" };
    logLikelihoodRatio = { kind: "positive-infinity" };
  } else {
    const quotient = numerator / denominator;
    if (Number.isFinite(quotient) && quotient > 0) {
      likelihoodRatio = finite(quotient);
    } else {
      likelihoodRatio = null;
      notes.push(
        `The likelihood ratio ${numerator} / ${denominator} is positive and finite in exact arithmetic but ${Number.isFinite(quotient) ? "underflows to 0" : "overflows"} in binary64; it is reported as null and the update uses its exact natural logarithm.`,
      );
    }
    logLikelihoodRatio = finite(Math.log(numerator) - Math.log(denominator));
  }
  return {
    ok: true,
    likelihoodRatio,
    logLikelihoodRatio,
    viaLikelihoods: true,
    parameters: [
      { name: "likelihoodUnderHypothesis", value: numerator, note: null },
      { name: "likelihoodUnderAlternative", value: denominator, note: null },
    ],
    notes,
  };
}

function describeDirection(likelihoodRatio: ExtendedReal | null, logLikelihoodRatio: ExtendedReal): string {
  if (likelihoodRatio?.kind === "positive-infinity") {
    return "The evidence cannot occur under the alternative, so a positive finite prior becomes certainty.";
  }
  if (logLikelihoodRatio.kind === "negative-infinity") {
    return "The evidence cannot occur under the hypothesis, so a finite prior becomes 0.";
  }
  if (logLikelihoodRatio.kind === "finite") {
    if (logLikelihoodRatio.value > 0) {
      return "The likelihood ratio favors the hypothesis.";
    }
    if (logLikelihoodRatio.value < 0) {
      return "The likelihood ratio favors the alternative.";
    }
    return "The likelihood ratio does not distinguish the hypotheses, so the posterior equals the prior.";
  }
  return "The likelihood ratio favors the hypothesis.";
}

export const BAYES_UPDATE: StatisticalOperation<BayesUpdateInput> = {
  algorithm: statisticalIdentity("odyssey.bayes.update"),
  family: "bayesian-inference",
  title: "Bayesian update (single step)",
  purpose: "Update an explicitly supplied prior probability with one supplied likelihood ratio and report prior and posterior in probability, odds and log-odds.",
  inputLabel: "prior and likelihood",
  fields: [
    PRIOR_PROBABILITY_FIELD,
    {
      name: "likelihoodRatio",
      label: "Likelihood ratio (or use the two likelihoods)",
      kind: "number",
      description: "LR = P(E | H) / P(E | not H): a finite number >= 0. Supply this or both likelihoods, not both ways.",
      example: "3",
    },
    {
      name: "likelihoodUnderHypothesis",
      label: "Likelihood under the hypothesis (alternative input)",
      kind: "probability",
      description: "P(E | H), in [0, 1]. Joint over all observations when the evidence covers several.",
      example: "0.6",
    },
    {
      name: "likelihoodUnderAlternative",
      label: "Likelihood under the alternative (alternative input)",
      kind: "probability",
      description: "P(E | not H), in [0, 1]. Joint over all observations when the evidence covers several.",
      example: "0.2",
    },
    {
      name: "evidenceScope",
      label: "Evidence scope of the likelihoods",
      kind: "select",
      description: "Declares what the supplied likelihoods are conditioned on.",
      example: "single-observation",
      options: EVIDENCE_SCOPES,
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
  demonstrationInput: {
    priorProbability: 0.2,
    likelihoodRatio: 3,
    evidenceScope: "single-observation",
    hypothesisLabel: "Synthetic hypothesis",
    evidenceLabel: "Synthetic evidence",
  },
  demonstrationNote: "Synthetic prior 0.2 and likelihood ratio 3 give the posterior 3/7, about 0.428571.",
  unit: UNIT_PROBABILITY,
  scaleDescription: SCALE_PROBABILITY,
  method: UPDATE_METHOD,
  numericalBoundaries: BAYES_BOUNDARIES,
  assumptions: BAYES_ASSUMPTIONS,
  applicabilityConditions: ["A prior probability and one likelihood ratio (or two likelihoods of the same evidence) are explicitly supplied."],
  limitations: BAYES_LIMITATIONS,
  probabilityClaim: {
    kind: "experimental-posterior",
    description: "Posterior probability of the hypothesis under the supplied prior and likelihood ratio: experimental and uncalibrated.",
  },
  evaluate(input, limits: StatisticalOperationLimits) {
    const record = inputRecord(input);
    const priorCheck = requireProbability(record["priorProbability"], "priorProbability");
    if (!priorCheck.ok) {
      return statisticalNotComputed(priorCheck.status, priorCheck.reason);
    }
    const scopeCheck = isAbsent(record["evidenceScope"])
      ? ({ ok: true, value: "single-observation" } as const)
      : requireOneOf(record["evidenceScope"], "evidenceScope", EVIDENCE_SCOPES);
    if (!scopeCheck.ok) {
      return statisticalNotComputed(scopeCheck.status, scopeCheck.reason);
    }
    const hypothesisCheck = requireText(record["hypothesisLabel"], "hypothesisLabel", limits.maxTextLength);
    if (!hypothesisCheck.ok) {
      return statisticalNotComputed(hypothesisCheck.status, hypothesisCheck.reason);
    }
    const evidenceCheck = requireText(record["evidenceLabel"], "evidenceLabel", limits.maxTextLength);
    if (!evidenceCheck.ok) {
      return statisticalNotComputed(evidenceCheck.status, evidenceCheck.reason);
    }
    const likelihood = readLikelihood(record);
    if (!likelihood.ok) {
      return statisticalNotComputed(likelihood.status, likelihood.reason);
    }
    const prior = bayesStateOfProbability(priorCheck.value);
    const step = applyLogLikelihoodRatio(prior.logOdds, likelihood.logLikelihoodRatio);
    if (!step.ok) {
      return statisticalNotComputed(
        "inapplicable",
        `The update is undefined: the prior probability is ${priorCheck.value} (odds ${formatExtendedReal(prior.odds ?? prior.logOdds)}) and the likelihood ratio is ${likelihood.likelihoodRatio === null ? "not representable" : formatExtendedReal(likelihood.likelihoodRatio)}; their product is indeterminate and no posterior is computed.`,
      );
    }
    const posterior = step.state;
    const scopeNote =
      scopeCheck.value === "joint-over-several-observations"
        ? "The supplied likelihoods were declared as joint likelihoods over several observations; marginal likelihood ratios may not be multiplied without a conditioning assumption."
        : "The likelihood ratio was declared for a single observation (or as one joint ratio).";
    return statisticalComputed({
      primary: finite(posterior.probability),
      unit: UNIT_PROBABILITY,
      scaleDescription: SCALE_PROBABILITY,
      method: UPDATE_METHOD,
      result: {
        hypothesisLabel: hypothesisCheck.value,
        evidenceLabel: evidenceCheck.value,
        evidenceScope: scopeCheck.value,
        likelihoodSource: likelihood.viaLikelihoods ? "supplied-likelihoods" : "direct-likelihood-ratio",
        prior,
        likelihoodRatio: likelihood.likelihoodRatio,
        logLikelihoodRatio: likelihood.logLikelihoodRatio,
        posterior,
      },
      normalization: [
        ...CONVENTION_NOTES,
        BOUNDARY_CONVENTION,
        "Bayes' rule for two exhaustive hypotheses: posterior odds = prior odds x likelihood ratio, evaluated in log-odds space.",
        scopeNote,
        ...likelihood.notes,
        ...bayesStateNotes(posterior, "Posterior"),
      ],
      interpretation: `Prior probability ${prior.probability} (odds ${formatExtendedReal(prior.odds ?? prior.logOdds)}) updated with likelihood ratio ${likelihood.likelihoodRatio === null ? "not representable in binary64" : formatExtendedReal(likelihood.likelihoodRatio)} gives posterior probability ${posterior.probability} (odds ${posterior.odds === null ? "not representable" : formatExtendedReal(posterior.odds)}, log-odds ${formatExtendedReal(posterior.logOdds)}). ${describeDirection(likelihood.likelihoodRatio, likelihood.logLikelihoodRatio)} ${NOT_OPERATIONAL}`,
      parameters: [
        { name: "priorProbability", value: priorCheck.value, note: null },
        { name: "evidenceScope", value: scopeCheck.value, note: null },
        ...likelihood.parameters,
      ],
    });
  },
};
