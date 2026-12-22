/**
 * Envelope, identity, cancellation, bounds and trusted-registry behaviour of
 * the M3.2A statistical operations (architectural reference tests).
 */
import { describe, expect, test } from "bun:test";
import {
  BAYES_SEQUENTIAL_UPDATE,
  BAYES_UPDATE,
  PROBABILITY_TO_LOG_ODDS,
  PROBABILITY_TO_ODDS,
  STATISTICAL_FAMILIES,
  STATISTICAL_OPERATIONS,
  HeuristicRegistry,
  computeStatisticalOperation,
  type StatisticalComputeContext,
  type StatisticalOperation,
} from "../../src/reasoning/index.ts";
import {
  reasoningRecordSemanticDigest,
  validateFoundationalReasoningRecord,
  type ReasoningResultEnvelope,
} from "../../src/contracts/index.ts";
import { expectClose } from "../helpers/approx.ts";

const NOW = "2026-12-15T00:00:00.000Z";
const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/;

function isSha256(value: unknown): boolean {
  return typeof value === "string" && SHA256_PATTERN.test(value);
}

function unavailablePart(uncertainty: ReasoningResultEnvelope["uncertainty"]): unknown {
  return uncertainty.mode === "unavailable"
    ? { mode: uncertainty.mode, probabilityAvailable: uncertainty.probabilityAvailable, probability: uncertainty.probability, reasonCode: uncertainty.reasonCode }
    : { mode: uncertainty.mode };
}

function context(overrides: Partial<StatisticalComputeContext> = {}): StatisticalComputeContext {
  return {
    missionId: "mission_statistical",
    runId: "run_statistical",
    domainId: "source-code-review",
    recordedAt: NOW,
    parameterSource: { kind: "operator-supplied", source: "synthetic reference test parameters" },
    clock: () => 1000,
    ...overrides,
  };
}

function compute(operation: StatisticalOperation, input: unknown, overrides: Partial<StatisticalComputeContext> = {}) {
  return computeStatisticalOperation(operation, input, context(overrides));
}

function issuesOf(envelope: ReasoningResultEnvelope): string[] {
  return validateFoundationalReasoningRecord(envelope).issues.map((issue) => `${issue.code}: ${issue.message}`);
}

describe("statistical operation catalogue", () => {
  test("13 versioned operations in five families, each complete and demonstrable", () => {
    expect(STATISTICAL_OPERATIONS.map((operation) => operation.algorithm.algorithmId)).toEqual([
      "odyssey.probability.to-odds",
      "odyssey.probability.from-odds",
      "odyssey.probability.to-log-odds",
      "odyssey.probability.from-log-odds",
      "odyssey.probability.likelihood-ratio",
      "odyssey.bayes.update",
      "odyssey.bayes.sequential-update",
      "odyssey.sensitivity.bayes-update",
      "odyssey.loss.brier-score",
      "odyssey.loss.log-loss",
      "odyssey.loss.score-dataset",
      "odyssey.beta-bernoulli.posterior-parameters",
      "odyssey.beta-bernoulli.moments",
    ]);
    const familyIds = STATISTICAL_FAMILIES.map((family) => family.id);
    for (const operation of STATISTICAL_OPERATIONS) {
      expect(operation.algorithm).toEqual({ algorithmId: operation.algorithm.algorithmId, version: "1.0.0", category: "probabilistic" });
      expect(familyIds).toContain(operation.family);
      expect(operation.title.length).toBeGreaterThan(3);
      expect(operation.purpose.length).toBeGreaterThan(20);
      expect(operation.method.length).toBeGreaterThan(5);
      expect(operation.numericalBoundaries.length).toBeGreaterThan(0);
      expect(operation.assumptions.length).toBeGreaterThan(0);
      expect(operation.applicabilityConditions.length).toBeGreaterThan(0);
      expect(operation.limitations.length).toBeGreaterThan(0);
      expect(operation.fields.length).toBeGreaterThan(0);
      expect(new Set(operation.fields.map((field) => field.name)).size).toBe(operation.fields.length);
      // The synthetic demonstration is computable and yields a valid record.
      const demonstration = compute(operation, operation.demonstrationInput);
      expect(issuesOf(demonstration)).toEqual([]);
      expect(demonstration.status).toBe("computed");
    }
    expect(new Set(STATISTICAL_OPERATIONS.map((operation) => operation.family))).toEqual(new Set(familyIds));
  });

  test("no operation invents a value for an empty input", () => {
    for (const operation of STATISTICAL_OPERATIONS) {
      const envelope = compute(operation, {});
      expect(["missing-observations", "invalid-input"]).toContain(envelope.status);
      expect(envelope.measurement).toBeNull();
      expect(envelope.mathematical).toBeUndefined();
      expect(envelope.uncertainty.mode).toBe("unavailable");
      expect(issuesOf(envelope)).toEqual([]);
    }
  });
});

describe("statistical envelope", () => {
  test("a posterior is a valid experimental record with structured parameter provenance", () => {
    const envelope = compute(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: 3 });
    expect(issuesOf(envelope)).toEqual([]);
    expect(envelope.kind).toBe("reasoning-result");
    expect(envelope.algorithm).toEqual({ algorithmId: "odyssey.bayes.update", version: "1.0.0", category: "probabilistic" });
    expect(envelope.evaluationMode).toBe("experimental-probabilistic");
    expect(envelope.evidenceState).toBeNull();
    expect(envelope.status).toBe("computed");
    expect(envelope.resultId.length).toBe(29);
    expect(envelope.resultId.startsWith("rres_")).toBe(true);
    expect(/^[0-9a-f]{24}$/.test(envelope.resultId.slice(5))).toBe(true);
    expectClose(envelope.measurement?.value ?? Number.NaN, 3 / 7, 1e-12);
    expect(envelope.measurement?.unit).toBe(BAYES_UPDATE.unit);
    expect(envelope.mathematical?.method).toBe(BAYES_UPDATE.method);
    expect(envelope.assumptions).toEqual(BAYES_UPDATE.assumptions);
    expect(envelope.limitations).toEqual(BAYES_UPDATE.limitations);
    const metadata = envelope.computationalMetadata;
    expect(metadata.deterministic).toBe(true);
    expect(metadata.llmCallsUsed).toBe(0);
    expect(metadata.boundedLimitApplied).toBe(false);
    expect(isSha256(metadata.cacheKey)).toBe(true);
    expect(isSha256(metadata.inputDigest)).toBe(true);

    const uncertainty = envelope.uncertainty;
    expect(uncertainty.mode).toBe("experimental");
    if (uncertainty.mode !== "experimental") {
      throw new Error("unreachable");
    }
    expect(uncertainty.calibrated).toBe(false);
    expectClose(uncertainty.probability, 3 / 7, 1e-12);
    expect(uncertainty.modelVersion).toEqual({
      modelId: "odyssey.bayes.update",
      version: "1.0.0",
      lifecycleState: "candidate",
      parameterDigest: uncertainty.modelVersion.parameterDigest,
    });
    expect(isSha256(uncertainty.modelVersion.parameterDigest)).toBe(true);
    expect(uncertainty.parameterProvenance).toContain("operator-supplied");
    expect(uncertainty.provenance).toEqual({
      kind: "operator-supplied",
      source: "synthetic reference test parameters",
      model: uncertainty.modelVersion,
      parameters: [
        { name: "priorProbability", value: 0.2, origin: "operator-supplied", note: null },
        { name: "evidenceScope", value: "single-observation", origin: "operator-supplied", note: null },
        { name: "likelihoodRatio", value: 3, origin: "operator-supplied", note: null },
      ],
      estimation: null,
      assumptions: BAYES_UPDATE.assumptions,
      limitations: BAYES_UPDATE.limitations,
      reason: null,
    });
  });

  test("an experimental-assumption source is recorded as such and never as empirical", () => {
    const envelope = compute(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: 3 }, {
      parameterSource: { kind: "experimental-assumption", source: "synthetic demonstration" },
    });
    const uncertainty = envelope.uncertainty;
    if (uncertainty.mode !== "experimental") {
      throw new Error("unreachable");
    }
    expect(uncertainty.calibrated).toBe(false);
    expect(uncertainty.provenance?.kind).toBe("experimental-assumption");
    expect(uncertainty.provenance?.estimation).toBeNull();
    expect(issuesOf(envelope)).toEqual([]);
  });

  test("the parameter digest changes with the parameters, not with the declared source", () => {
    const digestOf = (input: unknown, source: string) => {
      const uncertainty = compute(BAYES_UPDATE, input, { parameterSource: { kind: "operator-supplied", source } }).uncertainty;
      return uncertainty.mode === "experimental" ? uncertainty.modelVersion.parameterDigest : null;
    };
    expect(digestOf({ priorProbability: 0.2, likelihoodRatio: 3 }, "a")).toBe(digestOf({ priorProbability: 0.2, likelihoodRatio: 3 }, "b"));
    expect(digestOf({ priorProbability: 0.2, likelihoodRatio: 3 }, "a")).not.toBe(digestOf({ priorProbability: 0.2, likelihoodRatio: 4 }, "a"));
  });

  test("a meaningful infinity is a serializable extended-real kind with a null measurement", () => {
    const envelope = compute(PROBABILITY_TO_ODDS, { probability: 1 });
    expect(issuesOf(envelope)).toEqual([]);
    expect(envelope.status).toBe("computed");
    expect(envelope.measurement).toBeNull();
    expect(JSON.parse(JSON.stringify(envelope.mathematical?.result)).odds).toEqual({ kind: "positive-infinity" });
    expect(envelope.mathematical?.normalization.at(-1)).toContain("+infinity");
    expect(envelope.uncertainty.mode).toBe("unavailable");

    const logOdds = compute(PROBABILITY_TO_LOG_ODDS, { probability: 0 });
    expect(JSON.parse(JSON.stringify(logOdds.mathematical?.result)).logOdds).toEqual({ kind: "negative-infinity" });
    expect(logOdds.measurement).toBeNull();
    expect(issuesOf(logOdds)).toEqual([]);
  });

  test("values that are not probabilities carry an explicit unavailable uncertainty", () => {
    const envelope = compute(PROBABILITY_TO_ODDS, { probability: 0.2 });
    const uncertainty = envelope.uncertainty;
    expect(uncertainty.mode).toBe("unavailable");
    expect(unavailablePart(uncertainty)).toEqual({
      mode: "unavailable",
      probabilityAvailable: false,
      probability: null,
      reasonCode: "unavailable-model",
    });
    expect(
      uncertainty.mode === "unavailable" && uncertainty.reason.includes("No statistical model assigns a probability to this value."),
    ).toBe(true);
    expect(envelope.measurement).toEqual({ value: 0.25, unit: PROBABILITY_TO_ODDS.unit, scaleDescription: PROBABILITY_TO_ODDS.scaleDescription });
  });

  test("invalid, missing, bounded and cancelled computations report their status and no value", () => {
    const invalid = compute(PROBABILITY_TO_ODDS, { probability: 1.5 });
    expect(invalid.status).toBe("invalid-input");
    expect(invalid.measurement).toBeNull();
    expect(invalid.mathematical).toBeUndefined();
    expect(invalid.interpretation).toBe("No value was computed (invalid-input): " + (invalid.uncertainty as { reason: string }).reason);
    expect(unavailablePart(invalid.uncertainty)).toEqual({
      mode: "unavailable",
      probabilityAvailable: false,
      probability: null,
      reasonCode: "invalid-input",
    });
    expect(isSha256(invalid.computationalMetadata.cacheKey)).toBe(true);
    expect(invalid.computationalMetadata.boundedLimitApplied).toBe(false);
    expect(issuesOf(invalid)).toEqual([]);

    const missing = compute(PROBABILITY_TO_ODDS, {});
    expect(missing.status).toBe("missing-observations");
    expect(unavailablePart(missing.uncertainty)).toEqual({
      mode: "unavailable",
      probabilityAvailable: false,
      probability: null,
      reasonCode: "missing-observations",
    });

    const bounded = compute(
      BAYES_SEQUENTIAL_UPDATE,
      { priorProbability: 0.2, dependencyAssumption: "supplied-conditional-likelihood-ratios", steps: [{ likelihoodRatio: 3 }, { likelihoodRatio: 2 }] },
      { limits: { maxSequentialSteps: 1 } },
    );
    expect(bounded.status).toBe("invalid-input");
    expect(bounded.computationalMetadata.boundedLimitApplied).toBe(true);

    const preAborted = new AbortController();
    preAborted.abort();
    const cancelled = compute(PROBABILITY_TO_ODDS, { probability: 0.2 }, { signal: preAborted.signal });
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.measurement).toBeNull();
    expect(cancelled.mathematical).toBeUndefined();
    expect(cancelled.computationalMetadata.cacheKey).toBeNull();
    expect(cancelled.computationalMetadata.boundedLimitApplied).toBe(false);
    expect(unavailablePart(cancelled.uncertainty)).toEqual({
      mode: "unavailable",
      probabilityAvailable: false,
      probability: null,
      reasonCode: "cancelled",
    });
    expect(issuesOf(cancelled)).toEqual([]);
  });

  test("identity is canonical: key order and provenance do not matter, run and input do", () => {
    const first = compute(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: 3 });
    const reordered = compute(BAYES_UPDATE, { likelihoodRatio: 3, priorProbability: 0.2 }, {
      parameterSource: { kind: "experimental-assumption", source: "another declaration" },
    });
    expect(reordered.resultId).toBe(first.resultId);
    expect(reordered.computationalMetadata.inputDigest).toBe(first.computationalMetadata.inputDigest);
    expect(reordered.computationalMetadata.cacheKey).toBe(first.computationalMetadata.cacheKey);
    expect(reasoningRecordSemanticDigest(reordered)).not.toBe(reasoningRecordSemanticDigest(first));

    const otherRun = compute(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: 3 }, { runId: "run_statistical_2" });
    expect(otherRun.resultId).not.toBe(first.resultId);
    expect(otherRun.computationalMetadata.cacheKey).toBe(first.computationalMetadata.cacheKey);
    const otherInput = compute(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: 4 });
    expect(otherInput.resultId).not.toBe(first.resultId);
    expect(otherInput.computationalMetadata.cacheKey).not.toBe(first.computationalMetadata.cacheKey);

    // Reproducible: a repeated computation under the same context is identical.
    expect(compute(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: 3 })).toEqual(first);
  });
});

describe("parameter source and trusted registry", () => {
  test("parameters have no default origin", () => {
    const base = context();
    expect(() => computeStatisticalOperation(PROBABILITY_TO_ODDS, { probability: 0.2 }, { ...base, parameterSource: undefined as never })).toThrow(
      TypeError,
    );
    expect(() => computeStatisticalOperation(PROBABILITY_TO_ODDS, { probability: 0.2 }, { ...base, missionId: "" as never })).toThrow(TypeError);
    for (const parameterSource of [{ kind: "empirically-estimated", source: "records" }, { kind: "operator-supplied", source: "  " }, null]) {
      expect(() => computeStatisticalOperation(PROBABILITY_TO_ODDS, { probability: 0.2 }, { ...base, parameterSource: parameterSource as never })).toThrow(
        /computeStatisticalOperation requires parameterSource/,
      );
    }
  });

  test("the registry resolves statistical operations by identity and never runs a caller's object", () => {
    const registry = new HeuristicRegistry();
    expect(registry.resolveStatisticalOperation("odyssey.bayes.update", "1.0.0")).toBe(BAYES_UPDATE);
    expect(registry.resolveStatisticalOperation("odyssey.bayes.update", "2.0.0")).toBeNull();
    expect(registry.resolveStatisticalOperation("odyssey.bayes.invented", "1.0.0")).toBeNull();
    expect(registry.listStatisticalOperations()).toEqual(
      STATISTICAL_OPERATIONS.map((operation) => ({ algorithmId: operation.algorithm.algorithmId, version: "1.0.0" })),
    );
    expect(registry.listMathPrimitives()).toHaveLength(14);
    const empty = new HeuristicRegistry({ statisticalOperations: [] });
    expect(empty.resolveStatisticalOperation("odyssey.bayes.update", "1.0.0")).toBeNull();
    expect(empty.listStatisticalOperations()).toEqual([]);
  });
});
