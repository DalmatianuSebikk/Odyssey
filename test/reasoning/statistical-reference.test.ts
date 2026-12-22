/**
 * Reference tests for the M3.2A probability and Bayesian mathematics.
 *
 * Every expected value below was derived by hand from the definitions, not
 * from the implementation:
 *   odds = p / (1 - p);  p = O / (1 + O);  L = ln(p / (1 - p));  p = 1 / (1 + exp(-L))
 *   O_post = O_prior x LR;  L_post = L_prior + ln(LR)
 */
import { describe, expect, test } from "bun:test";
import { expectClose } from "../helpers/approx.ts";
import {
  BAYES_SEQUENTIAL_UPDATE,
  BAYES_UPDATE,
  DEFAULT_STATISTICAL_OPERATION_LIMITS,
  LIKELIHOOD_RATIO,
  PROBABILITY_FROM_LOG_ODDS,
  PROBABILITY_FROM_ODDS,
  PROBABILITY_TO_LOG_ODDS,
  PROBABILITY_TO_ODDS,
  type ExtendedReal,
  type StatisticalEvaluation,
  type StatisticalOperation,
  type StatisticalOperationLimits,
} from "../../src/reasoning/index.ts";

type Uncomputed = Extract<StatisticalEvaluation, { readonly status: Exclude<StatisticalEvaluation["status"], "computed"> }>;
type Computed = Extract<StatisticalEvaluation, { readonly status: "computed" }>;

/** The finite value of an extended real, or NaN when the assertion should fail. */
function value(extended: Computed["primary"]): number {
  return extended !== null && extended.kind === "finite" ? extended.value : Number.NaN;
}

function computed(operation: StatisticalOperation, input: unknown, limits = DEFAULT_STATISTICAL_OPERATION_LIMITS): Computed {
  const evaluation: StatisticalEvaluation = operation.evaluate(input, limits, () => false);
  if (evaluation.status !== "computed") {
    throw new Error(`Expected a computed value, received ${evaluation.status}: ${"reason" in evaluation ? evaluation.reason : ""}`);
  }
  return evaluation;
}

function uncomputed(
  operation: StatisticalOperation,
  input: unknown,
  limits: StatisticalOperationLimits = DEFAULT_STATISTICAL_OPERATION_LIMITS,
  cancel: () => boolean = () => false,
): Uncomputed {
  const evaluation = operation.evaluate(input, limits, cancel);
  if (evaluation.status === "computed") {
    throw new Error("Expected no computed value.");
  }
  return evaluation;
}

describe("probability, odds and log-odds", () => {
  test("converts probability 0.2 to odds 0.25 and back", () => {
    const toOdds = computed(PROBABILITY_TO_ODDS, { probability: 0.2 });
    expect(toOdds.primary).toEqual({ kind: "finite", value: 0.25 });
    expect(toOdds.mathematical.result).toEqual({ probability: 0.2, odds: { kind: "finite", value: 0.25 } });

    const fromOdds = computed(PROBABILITY_FROM_ODDS, { odds: 0.25 });
    expectClose(fromOdds.primary?.kind === "finite" ? fromOdds.primary.value : NaN, 0.2);
    expect((fromOdds.mathematical.result as { probabilityRoundedToOne: boolean }).probabilityRoundedToOne).toBe(false);
  });

  test("log-odds of 0.5 is exactly 0 and 0 maps back to 0.5", () => {
    const toLogOdds = computed(PROBABILITY_TO_LOG_ODDS, { probability: 0.5 });
    expect(toLogOdds.primary).toEqual({ kind: "finite", value: 0 });

    const fromLogOdds = computed(PROBABILITY_FROM_LOG_ODDS, { logOdds: 0 });
    expect(fromLogOdds.primary).toEqual({ kind: "finite", value: 0.5 });
  });

  test("probability 0 and 1 keep their exact boundary values as explicit extended-real kinds", () => {
    expect(computed(PROBABILITY_TO_ODDS, { probability: 0 }).primary).toEqual({ kind: "finite", value: 0 });
    expect(computed(PROBABILITY_TO_ODDS, { probability: 1 }).primary).toEqual({ kind: "positive-infinity" });
    expect(computed(PROBABILITY_TO_LOG_ODDS, { probability: 0 }).primary).toEqual({ kind: "negative-infinity" });
    expect(computed(PROBABILITY_TO_LOG_ODDS, { probability: 1 }).primary).toEqual({ kind: "positive-infinity" });
    expect(computed(PROBABILITY_FROM_ODDS, { odds: { kind: "positive-infinity" } }).primary).toEqual({
      kind: "finite",
      value: 1,
    });
    expect(computed(PROBABILITY_FROM_LOG_ODDS, { logOdds: { kind: "negative-infinity" } }).primary).toEqual({
      kind: "finite",
      value: 0,
    });
    expect(computed(PROBABILITY_FROM_LOG_ODDS, { logOdds: { kind: "positive-infinity" } }).primary).toEqual({
      kind: "finite",
      value: 1,
    });
  });

  test("round trips preserve ordinary probabilities", () => {
    // Operations accept a finite number or an explicit infinity kind, never the
    // wrapper object a previous result returns for a finite value.
    const scalar = (extended: ExtendedReal | null): number | { kind: "positive-infinity" } =>
      extended !== null && extended.kind === "finite" ? extended.value : { kind: "positive-infinity" };
    for (const probability of [1e-9, 0.001, 0.2, 0.5, 0.73, 0.999, 1 - 1e-12]) {
      const odds = computed(PROBABILITY_TO_ODDS, { probability }).primary;
      const back = computed(PROBABILITY_FROM_ODDS, { odds: scalar(odds) }).primary;
      expectClose(value(back), probability, 1e-12);

      const logOdds = computed(PROBABILITY_TO_LOG_ODDS, { probability }).primary;
      const restored = computed(PROBABILITY_FROM_LOG_ODDS, { logOdds: scalar(logOdds) }).primary;
      expectClose(value(restored), probability, 1e-12);
    }
  });

  test("rounding of finite values to exactly 0 or 1 is flagged, never read as certainty", () => {
    const high = computed(PROBABILITY_FROM_LOG_ODDS, { logOdds: 800 });
    expect(high.primary).toEqual({ kind: "finite", value: 1 });
    expect((high.mathematical.result as { probabilityRoundedToZeroOrOne: boolean }).probabilityRoundedToZeroOrOne).toBe(true);
    expect(high.mathematical.normalization.join(" ")).toContain("not thereby certain");

    const low = computed(PROBABILITY_FROM_LOG_ODDS, { logOdds: -800 });
    expect(low.primary).toEqual({ kind: "finite", value: 0 });
    expect((low.mathematical.result as { probabilityRoundedToZeroOrOne: boolean }).probabilityRoundedToZeroOrOne).toBe(true);

    const largeOdds = computed(PROBABILITY_FROM_ODDS, { odds: 1e17 });
    expect((largeOdds.mathematical.result as { probabilityRoundedToOne: boolean }).probabilityRoundedToOne).toBe(true);
  });

  test("ordinary probabilities outside [0, 1], NaN and infinities are rejected without clamping", () => {
    for (const operation of [PROBABILITY_TO_ODDS, PROBABILITY_TO_LOG_ODDS]) {
      for (const probability of [1.5, -0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "0.2"]) {
        expect(uncomputed(operation, { probability }).status).toBe("invalid-input");
      }
      expect(uncomputed(operation, {}).status).toBe("missing-observations");
      expect(uncomputed(operation, { probability: null }).status).toBe("missing-observations");
      expect(uncomputed(operation, "not an object").status).toBe("missing-observations");
    }
    expect(uncomputed(PROBABILITY_FROM_ODDS, { odds: -1 }).status).toBe("invalid-input");
    expect(uncomputed(PROBABILITY_FROM_ODDS, { odds: { kind: "negative-infinity" } }).status).toBe("invalid-input");
    expect(uncomputed(PROBABILITY_FROM_ODDS, {}).status).toBe("missing-observations");
  });
});

describe("likelihood ratio", () => {
  const ratio = (input: unknown) => computed(LIKELIHOOD_RATIO, input).mathematical.result as Record<string, unknown>;

  test("LR = P(E | H) / P(E | not H) with its direction", () => {
    // 0.6 / 0.2 is 2.9999999999999996 in binary64: the reference value 3 holds to rounding.
    const favored = ratio({ likelihoodUnderHypothesis: 0.6, likelihoodUnderAlternative: 0.2 });
    expect(favored?.["direction"]).toBe("favors-hypothesis");
    expectClose(value(favored?.["likelihoodRatio"] as ExtendedReal), 3);
    expectClose(value(favored?.["logLikelihoodRatio"] as ExtendedReal), Math.log(3));
    const neutral = ratio({ likelihoodUnderHypothesis: 0.3, likelihoodUnderAlternative: 0.3 });
    expect(neutral?.["likelihoodRatio"]).toEqual({ kind: "finite", value: 1 });
    expect(neutral?.["logLikelihoodRatio"]).toEqual({ kind: "finite", value: 0 });
    expect(neutral?.["direction"]).toBe("does-not-distinguish");
    const against = ratio({ likelihoodUnderHypothesis: 0.2, likelihoodUnderAlternative: 0.6 });
    expect(against?.["direction"]).toBe("favors-alternative");
    expectClose(value(against?.["likelihoodRatio"] as ExtendedReal), 1 / 3);
  });

  test("zero numerator, zero denominator and both zero are explicit", () => {
    const excluded = ratio({ likelihoodUnderHypothesis: 0, likelihoodUnderAlternative: 0.2 });
    expect(excluded?.["likelihoodRatio"]).toEqual({ kind: "finite", value: 0 });
    expect(excluded?.["logLikelihoodRatio"]).toEqual({ kind: "negative-infinity" });
    expect(excluded?.["direction"]).toBe("excludes-hypothesis");
    const certain = ratio({ likelihoodUnderHypothesis: 0.6, likelihoodUnderAlternative: 0 });
    expect(certain?.["likelihoodRatio"]).toEqual({ kind: "positive-infinity" });
    expect(certain?.["logLikelihoodRatio"]).toEqual({ kind: "positive-infinity" });
    expect(certain?.["direction"]).toBe("excludes-alternative");
    expect(uncomputed(LIKELIHOOD_RATIO, { likelihoodUnderHypothesis: 0, likelihoodUnderAlternative: 0 }).status).toBe(
      "inapplicable",
    );
  });

  test("missing and invalid conditional probabilities yield no ratio", () => {
    expect(uncomputed(LIKELIHOOD_RATIO, { likelihoodUnderHypothesis: 0.6 }).status).toBe("missing-observations");
    expect(uncomputed(LIKELIHOOD_RATIO, {}).status).toBe("missing-observations");
    expect(uncomputed(LIKELIHOOD_RATIO, { likelihoodUnderHypothesis: 1.2, likelihoodUnderAlternative: 0.2 }).status).toBe(
      "invalid-input",
    );
    expect(uncomputed(LIKELIHOOD_RATIO, { likelihoodUnderHypothesis: 0.6, likelihoodUnderAlternative: -0.1 }).status).toBe(
      "invalid-input",
    );
  });

  test("a ratio outside the binary64 range is reported as not representable with its exact logarithm", () => {
    const tiny = 5e-324;
    const overflow = computed(LIKELIHOOD_RATIO, { likelihoodUnderHypothesis: 1, likelihoodUnderAlternative: tiny });
    expect(overflow.primary).toBeNull();
    expect((overflow.mathematical.result as { logLikelihoodRatio: { kind: string; value?: number } }).logLikelihoodRatio).toEqual({
      kind: "finite",
      value: -Math.log(tiny),
    });
    expect(overflow.mathematical.normalization.join(" ")).toContain("overflows");

    // With both likelihoods in [0, 1] a quotient cannot underflow: the smallest
    // positive numerator over the largest denominator stays representable.
    const smallest = computed(LIKELIHOOD_RATIO, { likelihoodUnderHypothesis: tiny, likelihoodUnderAlternative: 1 });
    expect(smallest.primary).toEqual({ kind: "finite", value: tiny });
  });
});

describe("Bayesian update (single step)", () => {
  const posterior = (input: unknown) => {
    const evaluation = computed(BAYES_UPDATE, input);
    return {
      primary: evaluation.primary,
      result: evaluation.mathematical.result as {
        likelihoodSource: string;
        prior: { probability: number };
        likelihoodRatio: { kind: string } | null;
        posterior: { probability: number; logOdds: { kind: string; value?: number }; odds: { kind: string } | null };
      },
      notes: evaluation.mathematical.normalization,
    };
  };

  test("prior 0.2 with likelihood ratios 3, 1 and 0.5", () => {
    // odds 0.25 x 3 = 0.75, so p = 0.75 / 1.75 = 3/7; x 0.5 = 0.125, so p = 0.125 / 1.125 = 1/9.
    expectClose(value(posterior({ priorProbability: 0.2, likelihoodRatio: 3 }).primary), 0.4285714286, 1e-10);
    expectClose(value(posterior({ priorProbability: 0.2, likelihoodRatio: 1 }).primary), 0.2);
    expectClose(value(posterior({ priorProbability: 0.2, likelihoodRatio: 0.5 }).primary), 0.1111111111, 1e-10);
  });

  test("reports prior, likelihood ratio and posterior in all three representations", () => {
    const update = posterior({ priorProbability: 0.2, likelihoodRatio: 3 });
    expect(update.result.likelihoodSource).toBe("direct-likelihood-ratio");
    expectClose(update.result.prior.probability, 0.2, 1e-12);
    expect(update.result.likelihoodRatio).toEqual({ kind: "finite", value: 3 });
    expectClose(value(update.result.posterior.logOdds as ExtendedReal), Math.log(0.75), 1e-12);
  });

  test("two supplied likelihoods give the same update as their ratio", () => {
    const viaLikelihoods = posterior({ priorProbability: 0.2, likelihoodUnderHypothesis: 0.6, likelihoodUnderAlternative: 0.2 });
    expect(viaLikelihoods.result.likelihoodSource).toBe("supplied-likelihoods");
    expectClose(value(viaLikelihoods.primary), 3 / 7);
  });

  test("boundaries are preserved and undefined combinations stay undefined", () => {
    expect(value(posterior({ priorProbability: 0, likelihoodRatio: 3 }).primary)).toBe(0);
    expect(value(posterior({ priorProbability: 1, likelihoodRatio: 3 }).primary)).toBe(1);
    expect(value(posterior({ priorProbability: 0.5, likelihoodRatio: 0 }).primary)).toBe(0);
    // odds 0 x LR +infinity and odds +infinity x LR 0 are indeterminate: no value.
    expect(uncomputed(BAYES_UPDATE, { priorProbability: 0, likelihoodUnderHypothesis: 0.6, likelihoodUnderAlternative: 0 }).status).toBe(
      "inapplicable",
    );
    expect(uncomputed(BAYES_UPDATE, { priorProbability: 1, likelihoodUnderHypothesis: 0, likelihoodUnderAlternative: 0.2 }).status).toBe(
      "inapplicable",
    );
    expect(uncomputed(BAYES_UPDATE, { priorProbability: 0.5, likelihoodUnderHypothesis: 0, likelihoodUnderAlternative: 0 }).status).toBe(
      "inapplicable",
    );
  });

  test("a posterior rounded to 1 from a finite likelihood ratio is flagged, and unrepresentable odds are null", () => {
    const update = computed(BAYES_UPDATE, { priorProbability: 0.9, likelihoodRatio: 1e308 });
    expect(update.primary).toEqual({ kind: "finite", value: 1 });
    const result = update.mathematical.result as { posterior: { odds: unknown; probabilityRoundedToZeroOrOne: boolean } };
    expect(result.posterior.odds).toBeNull();
    expect(result.posterior.probabilityRoundedToZeroOrOne).toBe(true);
    expect(update.mathematical.normalization.join(" ")).toContain("not representable");
  });

  test("ambiguous, missing and invalid likelihood information yields no posterior", () => {
    expect(
      uncomputed(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: 3, likelihoodUnderHypothesis: 0.6 }).status,
    ).toBe("invalid-input");
    expect(uncomputed(BAYES_UPDATE, { priorProbability: 0.2 }).status).toBe("missing-observations");
    expect(uncomputed(BAYES_UPDATE, { priorProbability: 1.2, likelihoodRatio: 3 }).status).toBe("invalid-input");
    expect(uncomputed(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: -1 }).status).toBe("invalid-input");
    expect(uncomputed(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: Number.NaN }).status).toBe("invalid-input");
    expect(
      uncomputed(BAYES_UPDATE, { priorProbability: 0.2, likelihoodUnderHypothesis: 0, likelihoodUnderAlternative: 0 }).status,
    ).toBe("inapplicable");
  });
});

describe("Bayesian sequential update", () => {
  const chain = { priorProbability: 0.2, dependencyAssumption: "supplied-conditional-likelihood-ratios" };
  const stepInputs = [3, 0.5, 1, 4].map((likelihoodRatio, index) => ({ likelihoodRatio, observationKey: `observation-${index}` }));

  test("prior 0.2 with conditional likelihood ratios [3, 0.5, 1, 4] ends at exactly 0.6", () => {
    // odds: 0.25 -> 0.75 -> 0.375 -> 0.375 -> 1.5, so the final probability is 1.5 / 2.5.
    const evaluation = computed(BAYES_SEQUENTIAL_UPDATE, { ...chain, steps: stepInputs });
    expectClose(value(evaluation.primary), 0.6);
    const result = evaluation.mathematical.result as {
      dependencyAssumption: string;
      stepCount: number;
      totalLogLikelihoodRatio: { value: number };
      steps: { index: number; observationKey: string; logLikelihoodRatio: { value: number }; posterior: { probability: number } }[];
      final: { probability: number; odds: { kind: string; value?: number } };
    };
    expect(result.dependencyAssumption).toBe("supplied-conditional-likelihood-ratios");
    expect(result.stepCount).toBe(4);
    expectClose(result.totalLogLikelihoodRatio.value, Math.log(6));
    // The trail accumulates in log-odds, so 1.5 returns as 1.5000000000000002.
    expect(result.final.odds?.["kind"]).toBe("finite");
    expectClose(value(result.final.odds as ExtendedReal), 1.5);
    expect(result.steps.map((step) => step.index)).toEqual([1, 2, 3, 4]);
    expect(result.steps.map((step) => step.observationKey)).toEqual(stepInputs.map((step) => step.observationKey));
    const expectedPosteriors = [3 / 7, 3 / 11, 3 / 11, 0.6];
    result.steps.forEach((step, index) => expectClose(step.posterior.probability, expectedPosteriors[index] as number, 1e-12));
    expectClose(result.steps[2]!.logLikelihoodRatio.value, 0);
    expect(evaluation.mathematical.normalization.join(" ")).toContain("not independently verified evidence");
  });

  test("a single step needs no cross-observation assumption", () => {
    const single = computed(BAYES_SEQUENTIAL_UPDATE, { priorProbability: 0.2, dependencyAssumption: "unknown", steps: [stepInputs[0]] });
    expectClose(value(single.primary), 3 / 7);
  });

  test("an unknown dependency assumption yields no aggregate probability for two or more steps", () => {
    const outcome = uncomputed(BAYES_SEQUENTIAL_UPDATE, {
      priorProbability: 0.2,
      dependencyAssumption: "unknown",
      steps: stepInputs.slice(0, 2),
    });
    expect(outcome.status).toBe("inapplicable");
    expect(outcome.reason).toContain("cannot be combined");
  });

  test("conditional independence requires a stated justification and rejects a repeated observation", () => {
    const independent = { priorProbability: 0.2, dependencyAssumption: "conditional-independence" };
    expect(uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...independent, steps: stepInputs }).status).toBe("invalid-input");
    expect(
      uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...independent, dependencyJustification: "   ", steps: stepInputs }).status,
    ).toBe("invalid-input");
    const justified = { ...independent, dependencyJustification: "Synthetic separate sensors (declared, not verified)" };
    expectClose(value(computed(BAYES_SEQUENTIAL_UPDATE, { ...justified, steps: stepInputs }).primary), 0.6);
    expect(
      uncomputed(BAYES_SEQUENTIAL_UPDATE, {
        ...justified,
        steps: [stepInputs[0], stepInputs[0]],
      }).status,
    ).toBe("invalid-input");
  });

  test("a repeated observation under supplied conditional ratios is flagged, not silently counted as new", () => {
    const evaluation = computed(BAYES_SEQUENTIAL_UPDATE, { ...chain, steps: [stepInputs[0], stepInputs[0]] });
    expect(evaluation.mathematical.normalization.join(" ")).toContain("not automatically a new contribution");
    const unlabelled = computed(BAYES_SEQUENTIAL_UPDATE, { ...chain, steps: [{ likelihoodRatio: 3 }] });
    expect(unlabelled.mathematical.normalization.join(" ")).toContain("no observationKey");
  });

  test("an indeterminate step yields no posterior; invalid or missing steps yield no value", () => {
    expect(
      uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...chain, priorProbability: 1, steps: [{ likelihoodRatio: 0 }] }).status,
    ).toBe("inapplicable");
    expect(uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...chain, steps: [] }).status).toBe("missing-observations");
    expect(uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...chain }).status).toBe("missing-observations");
    expect(uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...chain, steps: [3] }).status).toBe("invalid-input");
    expect(uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...chain, steps: [{ likelihoodRatio: -1 }] }).status).toBe("invalid-input");
    expect(uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...chain, steps: [{ likelihoodRatio: "3" }] }).status).toBe("invalid-input");
    expect(uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...chain, dependencyAssumption: "independent" , steps: stepInputs }).status).toBe(
      "invalid-input",
    );
  });

  test("respects the step bound and cooperative cancellation", () => {
    expect(DEFAULT_STATISTICAL_OPERATION_LIMITS.maxSequentialSteps).toBe(10_000);
    const bounded = uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...chain, steps: stepInputs }, { ...DEFAULT_STATISTICAL_OPERATION_LIMITS, maxSequentialSteps: 2 });
    expect(bounded.status).toBe("invalid-input");
    expect(bounded.boundedLimitApplied).toBe(true);
    const cancelled = uncomputed(BAYES_SEQUENTIAL_UPDATE, { ...chain, steps: stepInputs }, DEFAULT_STATISTICAL_OPERATION_LIMITS, () => true);
    expect(cancelled.status).toBe("cancelled");
  });
});
