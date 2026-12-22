/**
 * M3.1C mathematical composition: heuristic evaluations consuming registered
 * primitives through the measurement broker — provenance, session-scoped reuse,
 * call bounds and reproducibility. A measurement is never a probability.
 */

import {
  describe,
  expect,
  test,
} from "bun:test";
import {
  DEMO_TOKEN_LENGTH_OUTLIER,
  HeuristicRegistry,
  MEAN,
  Z_SCORE,
  createDemoHeuristicRegistry,
  createHeuristicSession,
  type DeterministicHeuristic,
  type HeuristicEvaluationInput,
  type HeuristicEvaluationOutput,
  type HeuristicEvaluationLimits,
  type HeuristicSessionOptions,
  type MathPrimitive,
  type ZScoreInput,
} from "../../src/reasoning/index.ts";
import { expectClose } from "../helpers/approx.ts";
import {
  DOMAIN,
  MISSION,
  NOW,
  RUN,
  expectContractRecords,
  expectNotComputed,
  makeFeature,
  tokenFeatures,
} from "../helpers/heuristic-fixtures.ts";
import type { NormalizedFeatureRecord } from "../../src/contracts/index.ts";

const TOKEN = {
  heuristicId: DEMO_TOKEN_LENGTH_OUTLIER.definition.heuristicId,
  version: DEMO_TOKEN_LENGTH_OUTLIER.definition.version,
};
// Population variance of 1..9 is 20/3, so z(x) = (x - 5) / sqrt(20/3).
const REFS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const sigma = Math.sqrt(20 / 3);

function session(registry: HeuristicRegistry, overrides: Partial<HeuristicSessionOptions> = {}) {
  return createHeuristicSession({
    registry,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: "blue-teaming",
    recordedAt: NOW,
    ...overrides,
  });
}

function envelopeOf(output: HeuristicEvaluationOutput) {
  const first = output.records[0];
  if (!first || first.kind !== "reasoning-result") {
    throw new Error("expected a reasoning-result envelope");
  }
  return first;
}

/** Reads the token-length inputs of the outlier demonstration. */
function tokenArgs(input: HeuristicEvaluationInput): { args: ZScoreInput; sources: readonly NormalizedFeatureRecord[] } | null {
  const references = input.features.get("token.length") ?? [];
  const subject = input.features.get("subject.tokenLength")?.[0];
  if (!subject) {
    return null;
  }
  return {
    args: {
      values: references.map((feature) => feature.value).filter((v): v is number => typeof v === "number"),
      value: subject.value as number,
      varianceConvention: "population",
    },
    sources: [...references, subject],
  };
}

const MISSING_SUBJECT = { kind: "not-computed", status: "invalid-input", reason: "missing subject", gaps: [] } as const;

describe("heuristic composition with mathematical primitives", () => {
  test("a measurement is preserved with its algorithm version and provenance", () => {
    const { all } = tokenFeatures(REFS, 20);
    const output = session(createDemoHeuristicRegistry()).evaluate(TOKEN, all);
    const { evaluation } = output;
    expect(evaluation.status).toBe("computed");
    expect(evaluation.evidenceState?.state).toBe("supported");
    expect(evaluation.supportingObservationIds).toEqual(["obs_feat_subject"]);
    expect(evaluation.measurement?.unit).toBe("standard-deviations");
    expectClose(evaluation.measurement?.value ?? Number.NaN, 15 / sigma);
    const envelope = envelopeOf(output);
    expect(output.records).toHaveLength(2);
    expect(envelope.algorithm.algorithmId).toBe(Z_SCORE.algorithm.algorithmId);
    expect(envelope.algorithm.version).toBe("1.0.0");
    expect(envelope.status).toBe("computed");
    expect(envelope.inputRefs).toHaveLength(10);
    expect(envelope.inputRefs.every((ref) => ref.nodeKind === "feature" && ref.relation === "evaluated-from")).toBe(true);
    expect(envelope.uncertainty.probabilityAvailable).toBe(false);
    expect(evaluation.derivedFrom).toEqual([
      { nodeKind: "reasoning-result", nodeId: envelope.resultId, relation: "evaluated-from" },
    ]);
    expectContractRecords(output);
  });

  test("a measurement below the threshold is unknown, not negative evidence", () => {
    const output = session(createDemoHeuristicRegistry()).evaluate(TOKEN, tokenFeatures(REFS, 6).all);
    expect(output.evaluation.status).toBe("computed");
    expect(output.evaluation.evidenceState?.state).toBe("unknown");
    expect(output.evaluation.supportingObservationIds).toEqual([]);
    expect(output.evaluation.contradictingObservationIds).toEqual([]);
    expectClose(output.evaluation.measurement?.value ?? Number.NaN, 1 / sigma);
    expectContractRecords(output);
  });

  test("an insufficient reference sample yields no measurement", () => {
    const output = session(createDemoHeuristicRegistry()).evaluate(TOKEN, tokenFeatures([5], 7).all);
    expectNotComputed(output, "insufficient-evidence");
    expect(output.records).toEqual([]);
  });

  test("a zero-variance reference substitutes nothing", () => {
    const output = session(createDemoHeuristicRegistry()).evaluate(TOKEN, tokenFeatures([5, 5, 5], 7).all);
    expectNotComputed(output, "insufficient-evidence");
    const envelope = envelopeOf(output);
    expect(envelope.status).toBe("inapplicable");
    expect(envelope.measurement).toBeNull();
    expect(output.evaluation.derivedFrom).toEqual([
      { nodeKind: "reasoning-result", nodeId: envelope.resultId, relation: "evaluated-from" },
    ]);
  });

  test("identical measurements are reused within one session only", () => {
    let calls = 0;
    const counting: MathPrimitive<ZScoreInput> = {
      ...Z_SCORE,
      evaluate(input, limits, cancel) {
        calls += 1;
        return Z_SCORE.evaluate(input, limits, cancel);
      },
    };
    const twice: DeterministicHeuristic = {
      ...DEMO_TOKEN_LENGTH_OUTLIER,
      definition: { ...DEMO_TOKEN_LENGTH_OUTLIER.definition, heuristicId: "test.twice" },
      evaluate(input, context) {
        const token = tokenArgs(input);
        if (!token) {
          return MISSING_SUBJECT;
        }
        context.measure(counting, token.args, token.sources);
        const second = context.measure(counting, token.args, token.sources);
        return { kind: "computed", measurement: second.measurement, interpretation: "measured twice", gaps: [] };
      },
    };
    const registry = new HeuristicRegistry({ mathPrimitives: [counting] });
    registry.register(twice);
    const ref = { heuristicId: "test.twice", version: "1.0.0" };
    const { all } = tokenFeatures([4, 5, 9], 20);
    const first = session(registry);
    expect(first.evaluate(ref, all).evaluation.status).toBe("computed");
    expect(calls).toBe(1);
    expect(first.measurementsReused).toBe(1);
    first.evaluate(ref, all);
    expect(calls).toBe(1);
    // The memo persists for the session: the second evaluation reuses both of its measurements.
    expect(first.measurementsReused).toBe(3);
    expect(session(registry).evaluate(ref, all).evaluation.status).toBe("computed");
    expect(calls).toBe(2);
  });

  test("primitive calls are bounded by the tighter of declared and session limits", () => {
    const dual = (heuristicId: string, limits?: Partial<HeuristicEvaluationLimits>): DeterministicHeuristic => ({
      ...DEMO_TOKEN_LENGTH_OUTLIER,
      definition: { ...DEMO_TOKEN_LENGTH_OUTLIER.definition, heuristicId },
      ...(limits ? { limits } : {}),
      evaluate(input, context) {
        const token = tokenArgs(input);
        if (!token) {
          return MISSING_SUBJECT;
        }
        context.measure(Z_SCORE, token.args, token.sources);
        const second = context.measure(Z_SCORE, { ...token.args, value: token.args.value + 1 }, token.sources);
        return { kind: "computed", measurement: second.measurement, interpretation: "two different measurements", gaps: [] };
      },
    });
    const registry = new HeuristicRegistry();
    registry.register(dual("test.dual"));
    registry.register(dual("test.dual-tight", { maxPrimitiveCalls: 1 }));
    const { all } = tokenFeatures([4, 5, 9], 20);
    expect(session(registry).evaluate({ heuristicId: "test.dual", version: "1.0.0" }, all).evaluation.status).toBe("computed");
    expectNotComputed(
      session(registry, { limits: { maxPrimitiveCalls: 1 } }).evaluate({ heuristicId: "test.dual", version: "1.0.0" }, all),
      "optional-subsystem-failed",
    );
    expectNotComputed(
      session(registry).evaluate({ heuristicId: "test.dual-tight", version: "1.0.0" }, all),
      "optional-subsystem-failed",
    );
  });

  test("an undeclared primitive cannot be measured", () => {
    const sneaky: DeterministicHeuristic = {
      ...DEMO_TOKEN_LENGTH_OUTLIER,
      definition: { ...DEMO_TOKEN_LENGTH_OUTLIER.definition, heuristicId: "test.sneaky" },
      dependencies: [],
      evaluate(input, context) {
        const sources = [...(input.features.get("token.length") ?? [])];
        context.measure(MEAN, [1, 2, 3], sources);
        return { kind: "computed", measurement: null, interpretation: "should not get here", gaps: [] };
      },
    };
    const registry = new HeuristicRegistry();
    registry.register(sneaky);
    const { all } = tokenFeatures([4, 5, 9], 20);
    expectNotComputed(
      session(registry).evaluate({ heuristicId: "test.sneaky", version: "1.0.0" }, all),
      "optional-subsystem-failed",
    );
  });

  test("identical canonical inputs give identical identities", () => {
    const registry = createDemoHeuristicRegistry();
    const { references, subject, all } = tokenFeatures(REFS, 20);
    const base = session(registry).evaluate(TOKEN, all).evaluation;
    const later = session(registry, { recordedAt: "2026-12-15T00:00:00.000Z" }).evaluate(TOKEN, all).evaluation;
    expect(later.evaluationId).toBe(base.evaluationId);
    expect(later.computationalMetadata.inputDigest).toBe(base.computationalMetadata.inputDigest);
    expect(later.computationalMetadata.cacheKey).toBe(base.computationalMetadata.cacheKey);
    const otherRun = session(registry, { runId: "run-other" }).evaluate(TOKEN, all).evaluation;
    expect(otherRun.evaluationId === base.evaluationId).toBe(false);
    expect(otherRun.computationalMetadata.cacheKey).toBe(base.computationalMetadata.cacheKey);
    const unrelated = makeFeature("feat_unrelated", { featureName: "other", value: "x" });
    expect(session(registry).evaluate(TOKEN, [...all, unrelated]).evaluation.evaluationId).toBe(base.evaluationId);
    // Supply order of a multi-valued input is not part of the canonical input.
    const reordered = [...[...references].reverse(), subject];
    expect(session(registry).evaluate(TOKEN, reordered).evaluation.evaluationId).toBe(base.evaluationId);
  });
});
