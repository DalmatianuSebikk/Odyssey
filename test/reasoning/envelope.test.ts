// Math primitive envelopes: result metadata, computation status, cancellation and reproducibility.
import { describe, expect, test } from "bun:test";
import { expectClose } from "../helpers/approx.ts";
import {
  DEFAULT_MATH_PRIMITIVE_LIMITS,
  JACCARD,
  LEVENSHTEIN,
  MATH_PRIMITIVES,
  MEAN,
  NORMALIZED_LEVENSHTEIN,
  POPULATION_VARIANCE,
  SHANNON_ENTROPY,
  UNIT_SAME_AS_INPUT,
  Z_SCORE,
  computedDetail,
  computeMathPrimitive,
  mathIdentity,
  type MathComputeContext,
  type MathPrimitive,
} from "../../src/reasoning/index.ts";
import {
  MISSION_FAMILIES,
  validateFoundationalReasoningRecord,
  type ReasoningResultEnvelope,
} from "../../src/contracts/index.ts";

const NOW = "2026-12-14T00:00:00.000Z";

function context(overrides: Partial<MathComputeContext> = {}): MathComputeContext {
  return {
    missionId: "mission_math",
    runId: "run_math",
    domainId: "source-code-review",
    recordedAt: NOW,
    ...overrides,
  };
}

const SAMPLE = [2, 4, 4, 4, 5, 5, 7, 9];

const SAMPLE_INPUTS: Record<string, unknown> = {
  "odyssey.stats.mean": SAMPLE,
  "odyssey.stats.median": SAMPLE,
  "odyssey.stats.population-variance": SAMPLE,
  "odyssey.stats.sample-variance": SAMPLE,
  "odyssey.stats.population-standard-deviation": SAMPLE,
  "odyssey.stats.sample-standard-deviation": SAMPLE,
  "odyssey.stats.median-absolute-deviation": SAMPLE,
  "odyssey.stats.z-score": { values: SAMPLE, value: 9, varianceConvention: "sample" },
  "odyssey.similarity.levenshtein": { a: "kitten", b: "sitting" },
  "odyssey.similarity.normalized-levenshtein": { a: "kitten", b: "sitting" },
  "odyssey.similarity.hamming": { a: "1011101", b: "1001001" },
  "odyssey.similarity.jaccard": { a: ["a", "b", "c"], b: ["b", "c", "d"] },
  "odyssey.information.frequency-distribution": { source: "categories", categories: ["a", "a", "b"] },
  "odyssey.information.shannon-entropy": { source: "categories", categories: ["a", "a", "b"] },
};

function expectSha256(value: string | null | undefined): void {
  expect(typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value)).toBe(true);
}

function expectUnavailable(envelope: ReasoningResultEnvelope, reasonCode: string): void {
  const uncertainty = envelope.uncertainty;
  if (uncertainty.mode !== "unavailable") {
    throw new Error(`expected unavailable uncertainty, received ${uncertainty.mode}`);
  }
  expect(uncertainty.probabilityAvailable).toBe(false);
  expect(uncertainty.probability).toBeNull();
  expect(uncertainty.reasonCode).toBe(reasonCode);
}

function compute(primitive: MathPrimitive, input: unknown, overrides: Partial<MathComputeContext> = {}): ReasoningResultEnvelope {
  return computeMathPrimitive(primitive, input as never, context(overrides));
}

function expectValidEnvelope(envelope: ReasoningResultEnvelope): void {
  expect(envelope.kind).toBe("reasoning-result");
  const validation = validateFoundationalReasoningRecord(envelope);
  expect(validation.issues).toEqual([]);
  expect(validation.valid).toBe(true);
}

describe("math primitive envelopes", () => {
  test("a computed measurement carries identity, units, method and no probability", () => {
    const envelope = compute(MEAN, SAMPLE);
    expectValidEnvelope(envelope);

    expect(envelope.status).toBe("computed");
    expect(envelope.evaluationMode).toBe("deterministic-symbolic");
    expect(envelope.evidenceState).toBeNull();
    expect(envelope.algorithm).toEqual({
      algorithmId: "odyssey.stats.mean",
      version: "1.0.0",
      category: "measurement",
    });
    expect(envelope.measurement?.unit).toBe("same-as-input");
    expectClose(envelope.measurement?.value ?? Number.NaN, 5);
    expect(envelope.mathematical?.method).toBeTruthy();
    expect(envelope.mathematical?.normalization.length).toBeGreaterThan(0);
    expect(envelope.interpretation.length).toBeGreaterThan(0);
    expect(envelope.limitations.length).toBeGreaterThan(0);
    expect(envelope.uncertainty).toEqual({
      mode: "unavailable",
      probabilityAvailable: false,
      probability: null,
      reasonCode: "unavailable-model",
      reason: "Deterministic measurement; no statistical model assigns a probability to this value.",
    });

    const meta = envelope.computationalMetadata;
    expect(meta.deterministic).toBe(true);
    expect(meta.llmCallsUsed).toBe(0);
    expect(meta.boundedLimitApplied).toBe(false);
    expectSha256(meta.inputDigest);
    expectSha256(meta.cacheKey);
    expect(meta.durationMs === null || meta.durationMs >= 0).toBe(true);
    expect(/^rres_[0-9a-f]{24}$/.test(envelope.resultId)).toBe(true);
  });

  test("each primitive declares its unit on the scale it measures", () => {
    expect(compute(POPULATION_VARIANCE, SAMPLE).measurement?.unit).toBe("squared(same-as-input)");
    expect(compute(Z_SCORE, SAMPLE_INPUTS["odyssey.stats.z-score"]).measurement?.unit).toBe("standard-deviations");
    expect(compute(LEVENSHTEIN, { a: "kitten", b: "sitting" }).measurement?.unit).toBe("code-points");
    expect(compute(NORMALIZED_LEVENSHTEIN, { a: "kitten", b: "sitting" }).measurement?.unit).toBe("ratio");
    expect(compute(JACCARD, { a: ["a"], b: ["a"] }).measurement?.unit).toBe("ratio");
    expect(compute(SHANNON_ENTROPY, { source: "text", text: "aabb", alphabet: "utf8-byte" }).measurement?.unit).toBe("bits");
    expect(
      compute(SHANNON_ENTROPY, { source: "text", text: "aabb", alphabet: "utf8-byte" }).limitations.join("\n"),
    ).toContain("does not indicate maliciousness");
  });

  test("uncomputed outcomes never carry a measurement or a mathematical result", () => {
    for (const [envelope, status] of [
      [compute(MEAN, []), "invalid-input"],
      [compute(MEAN, [1, Number.NaN]), "invalid-input"],
      [compute(Z_SCORE, { values: [4, 4, 4], value: 4, varianceConvention: "population" }), "inapplicable"],
      [compute(Z_SCORE, { values: SAMPLE, value: 9 }), "invalid-input"],
    ] as const) {
      expectValidEnvelope(envelope);
      expect(envelope.status).toBe(status);
      expect(envelope.measurement).toBeNull();
      expect(envelope.mathematical).toBeUndefined();
      expect(envelope.evidenceState).toBeNull();
      expect(envelope.computationalMetadata.cacheKey).not.toBeNull();
      expectUnavailable(envelope, status);
      expect(envelope.interpretation.startsWith(`No value was computed (${status})`)).toBe(true);
    }
    const z = compute(Z_SCORE, { values: SAMPLE, value: 9 });
    expect(z.interpretation).toContain("No default convention is assumed");
  });

  test("bounds stop the computation instead of truncating the input", () => {
    const lowered = compute(MEAN, [1, 2, 3, 4], { limits: { maxSamples: 3 } });
    expectValidEnvelope(lowered);
    expect(lowered.status).toBe("invalid-input");
    expect(lowered.computationalMetadata.boundedLimitApplied).toBe(true);
    expect(lowered.interpretation).toContain("maxSamples");

    const longString = compute(LEVENSHTEIN, { a: "a".repeat(20_001), b: "a" });
    expect(longString.computationalMetadata.boundedLimitApplied).toBe(true);

    const wideMatrix = compute(LEVENSHTEIN, { a: "a".repeat(2_000), b: "b".repeat(2_000) });
    expect(wideMatrix.computationalMetadata.boundedLimitApplied).toBe(true);
    expect(wideMatrix.interpretation).toContain("Dynamic-programming matrix size");

    const hugeSample = compute(MEAN, new Array(DEFAULT_MATH_PRIMITIVE_LIMITS.maxSamples + 1).fill(1));
    expect(hugeSample.computationalMetadata.boundedLimitApplied).toBe(true);
  });

  test("cancellation yields no measurement and no cache key", () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const envelope = compute(MEAN, SAMPLE, { signal: preAborted.signal });
    expectValidEnvelope(envelope);
    expect(envelope.status).toBe("cancelled");
    expect(envelope.measurement).toBeNull();
    expect(envelope.mathematical).toBeUndefined();
    expect(envelope.computationalMetadata.cacheKey).toBeNull();

    // A primitive that finishes after the signal fired must not have its result published.
    const late = new AbortController();
    const abortsInside: MathPrimitive<unknown> = {
      ...MEAN,
      algorithm: mathIdentity("odyssey.test.abort-during-evaluation"),
      evaluate() {
        late.abort();
        return computedDetail({
          value: 1,
          unit: UNIT_SAME_AS_INPUT,
          scaleDescription: "test",
          method: "test method",
          result: 1,
          normalization: [],
          interpretation: "A finished computation that must not be published.",
        });
      },
    };
    const lateEnvelope = computeMathPrimitive(abortsInside, SAMPLE, context({ signal: late.signal }));
    expect(lateEnvelope.status).toBe("cancelled");
    expect(lateEnvelope.measurement).toBeNull();
    expect(lateEnvelope.mathematical).toBeUndefined();
    expect(lateEnvelope.computationalMetadata.cacheKey).toBeNull();
    expectValidEnvelope(lateEnvelope);
  });

  test("missing identity is a programming error, not a computation status", () => {
    expect(() => computeMathPrimitive(MEAN, SAMPLE, context({ missionId: "" }))).toThrow(TypeError);
    expect(() => computeMathPrimitive(MEAN, SAMPLE, context({ runId: "" }))).toThrow(TypeError);
    expect(() => computeMathPrimitive(MEAN, SAMPLE, context({ domainId: "" }))).toThrow(TypeError);
    expect(() => computeMathPrimitive(MEAN, SAMPLE, context({ recordedAt: "" }))).toThrow(TypeError);
  });

  test("identical canonical input reproduces the same identity regardless of time", () => {
    let tick = 0;
    const first = compute(Z_SCORE, { values: SAMPLE, value: 9, varianceConvention: "sample" }, { clock: () => (tick += 10) });
    const second = compute(
      Z_SCORE,
      { varianceConvention: "sample", value: 9, values: SAMPLE },
      { recordedAt: "2027-01-01T00:00:00.000Z", clock: () => (tick += 10) },
    );
    expect(second.resultId).toBe(first.resultId);
    expect(second.computationalMetadata.inputDigest).toBe(first.computationalMetadata.inputDigest);
    expect(second.computationalMetadata.cacheKey).toBe(first.computationalMetadata.cacheKey);
    expect(second.mathematical).toEqual(first.mathematical);

    const otherRun = compute(Z_SCORE, { values: SAMPLE, value: 9, varianceConvention: "sample" }, { runId: "run_other" });
    expect(otherRun.resultId).not.toBe(first.resultId);
    expect(otherRun.computationalMetadata.cacheKey).toBe(first.computationalMetadata.cacheKey);

    const otherInput = compute(Z_SCORE, { values: SAMPLE, value: 8, varianceConvention: "sample" });
    expect(otherInput.resultId).not.toBe(first.resultId);
    expect(otherInput.computationalMetadata.cacheKey).not.toBe(first.computationalMetadata.cacheKey);
  });

  test("non-finite and absent inputs are rejected but still identifiable", () => {
    const nonFinite = compute(MEAN, [1, Number.NaN]);
    expectSha256(nonFinite.computationalMetadata.inputDigest);
    expect(nonFinite.interpretation).toContain("values[1] is NaN");
    const absent = compute(MEAN, undefined);
    expect(absent.status).toBe("invalid-input");
    expectSha256(absent.computationalMetadata.inputDigest);
  });

  test("the catalog is versioned, unique and mission-independent", () => {
    expect(MATH_PRIMITIVES).toHaveLength(14);
    const ids = MATH_PRIMITIVES.map((primitive) => primitive.algorithm.algorithmId);
    expect(new Set(ids).size).toBe(14);
    for (const primitive of MATH_PRIMITIVES) {
      expect(primitive.algorithm.version).toBe("1.0.0");
      expect(primitive.algorithm.category).toBe("measurement");
      expect(primitive.method.length).toBeGreaterThan(0);
      expect(primitive.assumptions.length).toBeGreaterThan(0);
      expect(primitive.applicabilityConditions.length).toBeGreaterThan(0);
      expect(primitive.limitations.length).toBeGreaterThan(0);
      expect(primitive.unit.length).toBeGreaterThan(0);
      expect(primitive.scaleDescription.length).toBeGreaterThan(0);
      for (const missionFamily of MISSION_FAMILIES) {
        expect(SAMPLE_INPUTS[primitive.algorithm.algorithmId]).toBeDefined();
        const envelope = compute(primitive, SAMPLE_INPUTS[primitive.algorithm.algorithmId], { missionFamily });
        expectValidEnvelope(envelope);
        expect(envelope.status).toBe("computed");
        expect(envelope.missionFamily).toBe(missionFamily);
      }
    }
  });
});
