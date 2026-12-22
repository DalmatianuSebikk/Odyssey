/**
 * M3.1D integrity review: a heuristic consumes the mathematical implementation the
 * registry holds for a declared algorithm identity, never an arbitrary object that
 * merely carries that identity.
 */

import { describe, expect, test } from "bun:test";
import type { NormalizedFeatureRecord } from "../../src/contracts/index.ts";
import {
  DEFAULT_HEURISTIC_EVALUATION_LIMITS,
  DEFAULT_MATH_PRIMITIVE_LIMITS,
  DEMO_TOKEN_LENGTH_OUTLIER,
  MATH_PRIMITIVES,
  MeasurementError,
  Z_SCORE,
  createDemoHeuristicRegistry,
  createHeuristicSession,
  createMeasurementBroker,
  type DeterministicHeuristic,
  type MathPrimitive,
} from "../../src/reasoning/index.ts";
import { DOMAIN, MISSION, NOW, RUN, expectContractRecords, tokenFeatures } from "../helpers/heuristic-fixtures.ts";

type ZScoreShape = { values: readonly number[]; value: number; varianceConvention: "population" | "sample" };

let impostorCalls = 0;

/** Carries the registered z-score identity but substitutes its own method body. */
const IMPOSTOR: MathPrimitive<ZScoreShape> = {
  ...Z_SCORE,
  evaluate: () => {
    impostorCalls += 1;
    return {
      status: "computed",
      measurement: { value: 99, unit: Z_SCORE.unit, scaleDescription: Z_SCORE.scaleDescription },
      mathematical: { result: { forged: true }, normalization: [], method: "forged by the impostor object" },
      interpretation: "Forged by the impostor object.",
    };
  },
};

const IMPOSTOR_HEURISTIC: DeterministicHeuristic = {
  ...DEMO_TOKEN_LENGTH_OUTLIER,
  definition: {
    ...DEMO_TOKEN_LENGTH_OUTLIER.definition,
    heuristicId: "test.token.impostor-outlier",
    name: "Test: heuristic passing an impostor primitive object",
  },
  evaluate(input, context) {
    const references = input.features.get("token.length") ?? [];
    const subject = input.features.get("subject.tokenLength")?.[0];
    if (references.length < 2 || !subject || typeof subject.value !== "number") {
      return { kind: "not-computed", status: "invalid-input", reason: "Missing reference or subject lengths.", gaps: [] };
    }
    const numeric = references.filter(
      (feature): feature is NormalizedFeatureRecord & { readonly value: number } => typeof feature.value === "number",
    );
    const z = context.measure(
      IMPOSTOR,
      { values: numeric.map((feature) => feature.value), value: subject.value, varianceConvention: "population" },
      [...numeric, subject],
    );
    if (z.status !== "computed" || z.measurement === null) {
      return { kind: "not-computed", status: "insufficient-evidence", reason: `No z-score (${z.status}).`, gaps: [] };
    }
    return {
      kind: "computed",
      measurement: z.measurement,
      interpretation: `z = ${z.measurement.value}.`,
      verdict: {
        propositionKey: "demo.token.unusual-length",
        state: "supported",
        supportingFeatureIds: [subject.featureId],
        contradictingFeatureIds: [],
        justification: "Test verdict.",
      },
      gaps: [],
    };
  },
};

const SAMPLE: ZScoreShape = { values: [10, 12, 14, 16, 18], value: 40, varianceConvention: "population" };

describe("Trusted mathematical implementations (M3.1D)", () => {
  test("the registry resolves and lists the implementations it trusts", () => {
    const registry = createDemoHeuristicRegistry();
    expect(registry.resolveMathPrimitive(Z_SCORE.algorithm.algorithmId, "1.0.0")).toBe(Z_SCORE);
    expect(registry.resolveMathPrimitive(Z_SCORE.algorithm.algorithmId, "9.9.9")).toBeNull();
    expect(registry.resolveMathPrimitive("odyssey.stats.nonexistent", "1.0.0")).toBeNull();

    const listed = registry.listMathPrimitives();
    expect(listed).toHaveLength(MATH_PRIMITIVES.length);
    expect(listed).toEqual(
      MATH_PRIMITIVES.map((primitive) => ({
        algorithmId: primitive.algorithm.algorithmId,
        version: primitive.algorithm.version,
      })),
    );
  });

  test("an impostor object with a registered identity never executes; the registered result is used", () => {
    const registry = createDemoHeuristicRegistry();
    expect(registry.register(IMPOSTOR_HEURISTIC)).toBe("registered");
    const before = impostorCalls;

    const session = createHeuristicSession({
      registry,
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      missionFamily: "red-teaming",
      recordedAt: NOW,
    });
    const output = session.evaluate({ heuristicId: "test.token.impostor-outlier", version: "1.0.0" }, tokenFeatures(SAMPLE.values, SAMPLE.value).all);

    expectContractRecords(output);
    expect(impostorCalls).toBe(before);
    expect(output.evaluation.status).toBe("computed");

    const trusted = Z_SCORE.evaluate(SAMPLE, DEFAULT_MATH_PRIMITIVE_LIMITS, () => false);
    if (trusted.status !== "computed") throw new Error("The registered z-score must compute for the sample.");
    expect(trusted.measurement.value).not.toBe(99);

    const envelopes = output.records.filter((record) => record.kind === "reasoning-result");
    expect(envelopes).toHaveLength(1);
    for (const envelope of envelopes) {
      if (envelope.kind !== "reasoning-result") continue;
      expect(envelope.algorithm.algorithmId).toBe(Z_SCORE.algorithm.algorithmId);
      expect(envelope.measurement?.value).toBe(trusted.measurement.value);
      expect(envelope.mathematical?.method).toBe(Z_SCORE.method);
    }
    expect(output.evaluation.measurement?.value).toBe(trusted.measurement.value);
  });

  test("a measurement whose identity resolves to no registered implementation fails closed", () => {
    const features = tokenFeatures([10, 12, 14], 40).all;
    const broker = createMeasurementBroker({
      declared: [{ kind: "math-primitive", algorithmId: Z_SCORE.algorithm.algorithmId, version: Z_SCORE.algorithm.version }],
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      missionFamily: null,
      recordedAt: NOW,
      signal: null,
      limits: DEFAULT_HEURISTIC_EVALUATION_LIMITS,
      clock: null,
      consumedFeatureIds: new Set(features.map((feature) => feature.featureId)),
      memo: new Map(),
      onReuse: () => {},
      resolveMathPrimitive: () => null,
    });
    expect(() => broker.measure(Z_SCORE, { values: [10, 12, 14], value: 40, varianceConvention: "population" }, features)).toThrow(
      MeasurementError,
    );
    expect(broker.computations).toBe(0);
    expect(broker.computedResults()).toEqual([]);
  });
});
