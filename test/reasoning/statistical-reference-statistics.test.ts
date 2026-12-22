/**
 * Reference tests for the M3.2A sensitivity, prediction-loss and
 * Beta-Bernoulli mathematics. Expected values are derived by hand:
 *
 *   posterior(p, LR) = p LR / (1 - p + p LR), non-decreasing in p and LR
 *   Brier(p, y) = (p - y)^2;  logLoss(p, y) = -ln(p) if y = 1 else -ln(1 - p)
 *   Beta: alpha' = alpha + s, beta' = beta + f, E = alpha' / (alpha' + beta'),
 *         Var = alpha' beta' / ((alpha' + beta')^2 (alpha' + beta' + 1))
 */
import { describe, expect, test } from "bun:test";
import { expectClose } from "../helpers/approx.ts";
import {
  BETA_BERNOULLI_MOMENTS,
  BETA_BERNOULLI_POSTERIOR_PARAMETERS,
  BRIER_SCORE,
  DEFAULT_STATISTICAL_OPERATION_LIMITS,
  LOG_LOSS,
  SCORE_DATASET,
  SENSITIVITY_BAYES_UPDATE,
  betaMoments,
  type StatisticalEvaluation,
  type StatisticalOperation,
  type StatisticalOperationLimits,
} from "../../src/reasoning/index.ts";

type Uncomputed = Extract<StatisticalEvaluation, { readonly status: Exclude<StatisticalEvaluation["status"], "computed"> }>;
type Computed = Extract<StatisticalEvaluation, { readonly status: "computed" }>;

function computed(operation: StatisticalOperation, input: unknown, limits = DEFAULT_STATISTICAL_OPERATION_LIMITS): Computed {
  const evaluation = operation.evaluate(input, limits, () => false);
  if (evaluation.status !== "computed") {
    throw new Error(`Expected a computed value, received ${evaluation.status}: ${evaluation.reason}`);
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

function value(extended: Computed["primary"]): number {
  return extended !== null && extended.kind === "finite" ? extended.value : Number.NaN;
}

/** Independent reference for the Beta moments, computed directly from the defining formula. */
function referenceBeta(alpha: number, beta: number): { expectation: number; variance: number } {
  const sum = alpha + beta;
  return { expectation: alpha / sum, variance: (alpha * beta) / (sum * sum * (sum + 1)) };
}

describe("sensitivity analysis", () => {
  test("prior 0.2 with a likelihood ratio from 2 to 8 spans posteriors from 1/3 to 2/3", () => {
    // p = 0.4 / 1.2 and p = 1.6 / 2.4.
    const evaluation = computed(SENSITIVITY_BAYES_UPDATE, { priorMin: 0.2, priorMax: 0.2, likelihoodRatioMin: 2, likelihoodRatioMax: 8 });
    const result = evaluation.mathematical.result as {
      kind: string;
      priorRange: { min: number; max: number };
      likelihoodRatioRange: { min: number; max: number };
      posteriorRange: { min: number; max: number };
      endpointEvaluation: string;
      priorIsPoint: boolean;
      likelihoodRatioIsPoint: boolean;
      pointEstimate: boolean;
      undefinedCornerExcluded: boolean;
      confidenceInterval: boolean;
      credibleInterval: boolean;
      jointDistributionImplied: boolean;
    };
    expectClose(result.posteriorRange.min, 0.3333333333, 1e-10);
    expectClose(result.posteriorRange.max, 0.6666666667, 1e-10);
    expect(result.kind).toBe("assumption-based-sensitivity-range");
    expect(result.priorRange).toEqual({ min: 0.2, max: 0.2 });
    expect(result.likelihoodRatioRange).toEqual({ min: 2, max: 8 });
    expect(result.endpointEvaluation).toBe("monotone-in-prior-and-likelihood-ratio");
    expect([result.priorIsPoint, result.likelihoodRatioIsPoint, result.pointEstimate, result.undefinedCornerExcluded]).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(evaluation.primary).toBeNull();
  });

  test("the range is never presented as a confidence interval, a credible interval or a joint distribution", () => {
    const result = computed(SENSITIVITY_BAYES_UPDATE, {
      priorMin: 0.1,
      priorMax: 0.4,
      likelihoodRatioMin: 0.5,
      likelihoodRatioMax: 5,
    }).mathematical.result as Record<string, unknown>;
    expect([result["confidenceInterval"], result["credibleInterval"], result["jointDistributionImplied"]]).toEqual([false, false, false]);
    expect(SENSITIVITY_BAYES_UPDATE.probabilityClaim.kind).toBe("none");
    expect(SENSITIVITY_BAYES_UPDATE.limitations.join(" ")).toContain("not a frequentist confidence interval");
    expect(SENSITIVITY_BAYES_UPDATE.assumptions.join(" ")).toContain("do not form a joint distribution");
  });

  test("a two-dimensional box is evaluated at its monotone corners", () => {
    const result = computed(SENSITIVITY_BAYES_UPDATE, {
      priorMin: 0.1,
      priorMax: 0.4,
      likelihoodRatioMin: 0.5,
      likelihoodRatioMax: 5,
    }).mathematical.result as { posteriorRange: { min: number; max: number } };
    expectClose(result.posteriorRange.min, (0.1 * 0.5) / (0.9 + 0.1 * 0.5));
    expectClose(result.posteriorRange.max, (0.4 * 5) / (0.6 + 0.4 * 5));
  });

  test("point ranges give a single update and are flagged", () => {
    const result = computed(SENSITIVITY_BAYES_UPDATE, { priorMin: 0.2, priorMax: 0.2, likelihoodRatioMin: 3, likelihoodRatioMax: 3 })
      .mathematical.result as { posteriorRange: { min: number; max: number }; pointEstimate: boolean };
    expectClose(result.posteriorRange.min, 3 / 7);
    expect(result.posteriorRange.max).toBe(result.posteriorRange.min);
    expect(result.pointEstimate).toBe(true);
  });

  test("boundary cases are explicit", () => {
    // The box prior [0, 1] x LR [0, 5] contains the undefined corner (prior 1, LR 0); it is excluded and reported.
    const wide = computed(SENSITIVITY_BAYES_UPDATE, { priorMin: 0, priorMax: 1, likelihoodRatioMin: 0, likelihoodRatioMax: 5 })
      .mathematical.result as { posteriorRange: { min: number; max: number }; undefinedCornerExcluded: boolean };
    expect(wide.posteriorRange).toEqual({ min: 0, max: 1 });
    expect(wide.undefinedCornerExcluded).toBe(true);

    const onlyZeroRatio = computed(SENSITIVITY_BAYES_UPDATE, { priorMin: 0.5, priorMax: 1, likelihoodRatioMin: 0, likelihoodRatioMax: 0 })
      .mathematical.result as { posteriorRange: { min: number; max: number }; undefinedCornerExcluded: boolean };
    expect(onlyZeroRatio.posteriorRange).toEqual({ min: 0, max: 0 });
    expect(onlyZeroRatio.undefinedCornerExcluded).toBe(true);

    const onlyCertainPrior = computed(SENSITIVITY_BAYES_UPDATE, { priorMin: 1, priorMax: 1, likelihoodRatioMin: 0, likelihoodRatioMax: 3 })
      .mathematical.result as { posteriorRange: { min: number; max: number } };
    expect(onlyCertainPrior.posteriorRange).toEqual({ min: 1, max: 1 });
  });

  test("invalid and undefined ranges are rejected, never reordered", () => {
    const base = { priorMin: 0.2, priorMax: 0.6, likelihoodRatioMin: 2, likelihoodRatioMax: 8 };
    expect(uncomputed(SENSITIVITY_BAYES_UPDATE, { ...base, priorMin: 0.7 }).status).toBe("invalid-input");
    expect(uncomputed(SENSITIVITY_BAYES_UPDATE, { ...base, likelihoodRatioMin: 9 }).status).toBe("invalid-input");
    expect(uncomputed(SENSITIVITY_BAYES_UPDATE, { ...base, priorMax: 1.2 }).status).toBe("invalid-input");
    expect(uncomputed(SENSITIVITY_BAYES_UPDATE, { ...base, likelihoodRatioMin: -1 }).status).toBe("invalid-input");
    expect(uncomputed(SENSITIVITY_BAYES_UPDATE, { priorMin: 1, priorMax: 1, likelihoodRatioMin: 0, likelihoodRatioMax: 0 }).status).toBe(
      "inapplicable",
    );
    expect(uncomputed(SENSITIVITY_BAYES_UPDATE, { ...base, priorMax: undefined }).status).toBe("missing-observations");
  });
});

describe("statistical prediction loss", () => {
  test("individual Brier losses", () => {
    expectClose(value(computed(BRIER_SCORE, { prediction: 0.9, outcome: "negative" }).primary), 0.81);
    expectClose(value(computed(BRIER_SCORE, { prediction: 0.9, outcome: "positive" }).primary), 0.01);
    expect(value(computed(BRIER_SCORE, { prediction: 0.5, outcome: "negative" }).primary)).toBe(0.25);
  });

  test("individual log losses keep an incorrect certain prediction infinite", () => {
    expectClose(value(computed(LOG_LOSS, { prediction: 0.9, outcome: "negative" }).primary), -Math.log(0.1));
    expectClose(value(computed(LOG_LOSS, { prediction: 0.9, outcome: "positive" }).primary), -Math.log(0.9));
    expect(computed(LOG_LOSS, { prediction: 1, outcome: "positive" }).primary).toEqual({ kind: "finite", value: 0 });
    expect(computed(LOG_LOSS, { prediction: 0, outcome: "negative" }).primary).toEqual({ kind: "finite", value: 0 });
    expect(computed(LOG_LOSS, { prediction: 1, outcome: "negative" }).primary).toEqual({ kind: "positive-infinity" });
    expect(computed(LOG_LOSS, { prediction: 0, outcome: "positive" }).primary).toEqual({ kind: "positive-infinity" });
    expect(computed(LOG_LOSS, { prediction: 1, outcome: "negative" }).mathematical.normalization.join(" ")).toContain("never clipped");
    expect(BRIER_SCORE.probabilityClaim.kind).toBe("none");
    expect(LOG_LOSS.probabilityClaim.kind).toBe("none");
  });

  test("unresolved outcomes are not scored and never become negative labels", () => {
    for (const operation of [BRIER_SCORE, LOG_LOSS]) {
      const outcome = uncomputed(operation, { prediction: 0.9, outcome: "unresolved" });
      expect(outcome.status).toBe("missing-observations");
      expect(outcome.reason).toContain("never treated as a negative");
      expect(uncomputed(operation, { prediction: 0.9 }).status).toBe("missing-observations");
      expect(uncomputed(operation, { prediction: 1.5, outcome: "negative" }).status).toBe("invalid-input");
      expect(uncomputed(operation, { prediction: Number.NaN, outcome: "negative" }).status).toBe("invalid-input");
      expect(uncomputed(operation, { prediction: 0.9, outcome: "maybe" }).status).toBe("invalid-input");
    }
  });

  test("dataset [0.8 -> positive, 0.3 -> negative] has mean Brier loss 0.065", () => {
    // (0.2^2 + 0.3^2) / 2 = 0.065; mean log loss = (-ln 0.8 - ln 0.7) / 2.
    const evaluation = computed(SCORE_DATASET, {
      items: [
        { prediction: 0.8, outcome: "positive" },
        { prediction: 0.3, outcome: "negative" },
      ],
    });
    expectClose(value(evaluation.primary), 0.065);
    const result = evaluation.mathematical.result as {
      itemCount: number;
      scoredCount: number;
      unresolvedCount: number;
      aggregation: string;
      meanBrier: number;
      meanLogLoss: { kind: string; value?: number };
      containsInfiniteLogLoss: boolean;
    };
    expectClose(result.meanBrier, 0.065);
    expect([result.itemCount, result.scoredCount, result.unresolvedCount, result.aggregation]).toEqual([2, 2, 0, "resolved-items-only"]);
    expect(result.meanLogLoss.kind).toBe("finite");
    expectClose(result.meanLogLoss.value ?? NaN, (-Math.log(0.8) - Math.log(0.7)) / 2);
    expect(result.containsInfiniteLogLoss).toBe(false);
  });

  test("unresolved items are excluded and counted in a dataset", () => {
    const result = computed(SCORE_DATASET, {
      items: [
        { prediction: 0.8, outcome: "positive" },
        { prediction: 0.3, outcome: "unresolved" },
        { prediction: 0.6, outcome: "unresolved" },
      ],
    }).mathematical.result as { scoredCount: number; unresolvedCount: number; meanBrier: number; meanLogLoss: { value?: number } };
    expect([result.scoredCount, result.unresolvedCount]).toEqual([1, 2]);
    expectClose(result.meanBrier, 0.04);
    expectClose(result.meanLogLoss.value ?? NaN, -Math.log(0.8));
  });

  test("a dataset containing an incorrect certain prediction has an infinite mean log loss", () => {
    const result = computed(SCORE_DATASET, {
      items: [
        { prediction: 1, outcome: "negative" },
        { prediction: 0.5, outcome: "positive" },
      ],
    }).mathematical.result as { meanBrier: number; meanLogLoss: { kind: string }; containsInfiniteLogLoss: boolean };
    expectClose(result.meanBrier, 0.625);
    expect(result.meanLogLoss).toEqual({ kind: "positive-infinity" });
    expect(result.containsInfiniteLogLoss).toBe(true);
  });

  test("empty, malformed and invalid datasets are explicit; nothing is discarded silently", () => {
    expect(uncomputed(SCORE_DATASET, { items: [] }).status).toBe("invalid-input");
    expect(uncomputed(SCORE_DATASET, {}).status).toBe("invalid-input");
    expect(uncomputed(SCORE_DATASET, { items: "0.8,0.3" }).status).toBe("invalid-input");
    const invalid = uncomputed(SCORE_DATASET, {
      items: [
        { prediction: 0.8, outcome: "positive" },
        { prediction: 2, outcome: "positive" },
      ],
    });
    expect(invalid.status).toBe("invalid-input");
    expect(invalid.reason).toContain("whole dataset is rejected");
    expect(uncomputed(SCORE_DATASET, { items: [{ prediction: 0.8, outcome: "unresolved" }] }).status).toBe("missing-observations");
  });

  test("dataset scoring is bounded and cancellable", () => {
    expect(DEFAULT_STATISTICAL_OPERATION_LIMITS.maxDatasetItems).toBe(1_000_000);
    const items = [
      { prediction: 0.8, outcome: "positive" },
      { prediction: 0.3, outcome: "negative" },
    ];
    const bounded = uncomputed(SCORE_DATASET, { items }, { ...DEFAULT_STATISTICAL_OPERATION_LIMITS, maxDatasetItems: 1 });
    expect(bounded.status).toBe("invalid-input");
    expect(bounded.boundedLimitApplied).toBe(true);
    expect(uncomputed(SCORE_DATASET, { items }, DEFAULT_STATISTICAL_OPERATION_LIMITS, () => true).status).toBe("cancelled");
  });
});

describe("Beta-Bernoulli parameter estimation", () => {
  test("Beta(1, 1) with 7 positive and 3 negative observations gives Beta(8, 4)", () => {
    // E = 8 / 12 = 2/3; Var = 8 x 4 / (12^2 x 13) = 32 / 1876 = 2 / 117.
    const evaluation = computed(BETA_BERNOULLI_POSTERIOR_PARAMETERS, { alpha: 1, beta: 1, positiveCount: 7, negativeCount: 3 });
    expect(evaluation.primary).toBeNull();
    const result = evaluation.mathematical.result as {
      prior: { alpha: number; beta: number };
      observationCount: number;
      posterior: { alpha: number; beta: number; expectation: number; variance: number; standardDeviation: number };
    };
    expect(result.prior).toEqual({ alpha: 1, beta: 1 });
    expect(result.observationCount).toBe(10);
    expect([result.posterior.alpha, result.posterior.beta]).toEqual([8, 4]);
    expectClose(result.posterior.expectation, 0.6666666667, 1e-10);
    expectClose(result.posterior.variance, 0.0170940171, 1e-10);
    expectClose(result.posterior.variance, 2 / 117);
    expectClose(result.posterior.standardDeviation * result.posterior.standardDeviation, result.posterior.variance);
  });

  test("the posterior parameters and moments equal the defining formulas for other priors and counts", () => {
    const cases = [
      { alpha: 2, beta: 5, positiveCount: 11, negativeCount: 4 },
      { alpha: 0.5, beta: 0.5, positiveCount: 0, negativeCount: 20 },
      { alpha: 120.25, beta: 33.75, positiveCount: 900, negativeCount: 1500 },
    ];
    for (const input of cases) {
      const result = computed(BETA_BERNOULLI_POSTERIOR_PARAMETERS, input).mathematical.result as {
        posterior: { alpha: number; beta: number; expectation: number; variance: number };
      };
      const expected = referenceBeta(input.alpha + input.positiveCount, input.beta + input.negativeCount);
      expectClose(result.posterior.alpha, input.alpha + input.positiveCount, 1e-12);
      expectClose(result.posterior.beta, input.beta + input.negativeCount, 1e-12);
      expectClose(result.posterior.expectation, expected.expectation, 1e-12);
      expectClose(result.posterior.variance, expected.variance, 1e-12);
    }
  });

  test("zero observations leave the explicitly supplied prior unchanged", () => {
    const result = computed(BETA_BERNOULLI_POSTERIOR_PARAMETERS, { alpha: 2, beta: 5, positiveCount: 0, negativeCount: 0 })
      .mathematical.result as { posterior: { alpha: number; beta: number; expectation: number } };
    expect([result.posterior.alpha, result.posterior.beta]).toEqual([2, 5]);
    expectClose(result.posterior.expectation, 2 / 7);
  });

  test("invalid shapes and counts are rejected, and there is no implicit prior", () => {
    const valid = { alpha: 1, beta: 1, positiveCount: 7, negativeCount: 3 };
    for (const alpha of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "1"]) {
      expect(uncomputed(BETA_BERNOULLI_POSTERIOR_PARAMETERS, { ...valid, alpha }).status).toBe("invalid-input");
    }
    for (const beta of [0, -0.5, Number.NaN]) {
      expect(uncomputed(BETA_BERNOULLI_POSTERIOR_PARAMETERS, { ...valid, beta }).status).toBe("invalid-input");
    }
    for (const count of [1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, "7", 2 ** 53]) {
      expect(uncomputed(BETA_BERNOULLI_POSTERIOR_PARAMETERS, { ...valid, positiveCount: count }).status).toBe("invalid-input");
    }
    // Without an explicit prior nothing is computed: Beta(1, 1) is never assumed.
    expect(uncomputed(BETA_BERNOULLI_POSTERIOR_PARAMETERS, { positiveCount: 7, negativeCount: 3 }).status).toBe("missing-observations");
    expect(uncomputed(BETA_BERNOULLI_POSTERIOR_PARAMETERS, { alpha: 1, beta: 1 }).status).toBe("missing-observations");
  });

  test("Beta moments match the defining formula and state that a rate is not an individual probability", () => {
    const moments = computed(BETA_BERNOULLI_MOMENTS, { alpha: 8, beta: 4 });
    expectClose(value(moments.primary), 0.6666666667, 1e-10);
    const result = moments.mathematical.result as { expectation: number; variance: number; standardDeviation: number };
    expectClose(result.variance, 2 / 117);
    for (const [alpha, beta] of [
      [1, 1],
      [2, 5],
      [0.3, 9.7],
      [1000, 7],
    ] as const) {
      const expected = referenceBeta(alpha, beta);
      const actual = betaMoments(alpha, beta);
      expect(actual.ok).toBe(true);
      if (!actual.ok) {
        throw new Error("unreachable");
      }
      expectClose(actual.moments.expectation, expected.expectation, 1e-12);
      expectClose(actual.moments.variance, expected.variance, 1e-12);
    }
    expect(BETA_BERNOULLI_MOMENTS.probabilityClaim.kind).toBe("none");
    expect(moments.interpretation).toContain("not the probability of an individual future assessment");
    expect(uncomputed(BETA_BERNOULLI_MOMENTS, { alpha: 0, beta: 4 }).status).toBe("invalid-input");
  });

  test("shapes whose sum exceeds the binary64 range keep a correct mean and flag the rescaled variance", () => {
    const large = betaMoments(1e308, 1e308);
    expect(large.ok).toBe(true);
    if (!large.ok) {
      throw new Error("unreachable");
    }
    expect(large.moments.expectation).toBe(0.5);
    // Var = E (1 - E) / (alpha + beta + 1) = 0.25 / 2e308 ≈ 1.25e-309 (a subnormal double).
    // The reference is evaluated without overflow and compared relatively.
    expectClose(large.moments.variance / ((0.25 / 1e308) / 2), 1);
    expect(large.shapeSumNotRepresentable).toBe(true);
  });
});
