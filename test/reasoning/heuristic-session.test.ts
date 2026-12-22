/**
 * M3.1C heuristic evaluation lifecycle: resolution, mission boundary, bounds,
 * applicability, input validation and proposition verdicts. A non-computed
 * evaluation never becomes evidence, and every emitted record satisfies the
 * shared reasoning contracts.
 */

import { describe, expect, test } from "bun:test";
import {
  MISSION_FAMILIES,
  type HeuristicDefinition,
  type NormalizedFeatureRecord,
} from "../../src/contracts/index.ts";
import {
  DEMO_DIGEST_MATCH,
  createDemoHeuristicRegistry,
  createHeuristicSession,
  type DeterministicHeuristic,
  type HeuristicSessionOptions,
} from "../../src/reasoning/index.ts";
import {
  DOMAIN,
  MISSION,
  NOW,
  RUN,
  digestFeatures,
  expectContractRecords,
  expectNotComputed,
  makeFeature,
} from "../helpers/heuristic-fixtures.ts";

const DIGEST = {
  heuristicId: DEMO_DIGEST_MATCH.definition.heuristicId,
  version: DEMO_DIGEST_MATCH.definition.version,
};
const MATCH = "a".repeat(64);
const OTHER = "b".repeat(64);

function session(overrides: Partial<HeuristicSessionOptions> = {}) {
  return createHeuristicSession({
    registry: createDemoHeuristicRegistry(),
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: "blue-teaming",
    recordedAt: NOW,
    ...overrides,
  });
}

/** A test heuristic that shares the digest-match contract but a new identity. */
function likeDigest(
  definition: Partial<HeuristicDefinition>,
  overrides: Partial<DeterministicHeuristic> = {},
): DeterministicHeuristic {
  return {
    ...DEMO_DIGEST_MATCH,
    ...overrides,
    definition: { ...DEMO_DIGEST_MATCH.definition, ...definition },
  };
}

describe("heuristic evaluation lifecycle", () => {
  test("an unregistered heuristic is unavailable, which is not evidence", () => {
    const output = session().evaluate({ heuristicId: "nope", version: "1.0.0" }, []);
    expectNotComputed(output, "unavailable-model");
    expect(output.evaluation.computationalMetadata.cacheKey).toBeNull();
    expect(output.records).toEqual([]);
  });

  test("a foreign-mission feature is rejected without reading its content", () => {
    const foreign = { ...makeFeature("feat_foreign"), missionId: "mission-beta" };
    Object.defineProperty(foreign, "value", {
      get(): never {
        throw new Error("content was read");
      },
    });
    const output = session().evaluate(DIGEST, [foreign, ...digestFeatures(MATCH, MATCH)]);
    expectNotComputed(output, "invalid-input");
    expect(output.evaluation.interpretation).toContain("content was not read");
  });

  test("a feature id supplied twice with different content is invalid input", () => {
    const [declared, observed] = digestFeatures(MATCH, MATCH);
    const clone = { ...declared, value: OTHER };
    expectNotComputed(session().evaluate(DIGEST, [declared, observed, clone]), "invalid-input");
  });

  test("too many features stop the evaluation at the bound", () => {
    const output = session({ limits: { maxInputFeatures: 1 } }).evaluate(DIGEST, digestFeatures(MATCH, MATCH));
    expectNotComputed(output, "invalid-input");
    expect(output.evaluation.computationalMetadata.boundedLimitApplied).toBe(true);
  });

  test("cancellation before the evaluation reports no value", () => {
    const controller = new AbortController();
    controller.abort();
    const output = session({ signal: controller.signal }).evaluate(DIGEST, digestFeatures(MATCH, MATCH));
    expectNotComputed(output, "cancelled");
    expect(output.evaluation.computationalMetadata.cacheKey).toBeNull();
  });

  test("applicability depends on the declared mission family and domain", () => {
    const registry = createDemoHeuristicRegistry();
    const familyOnly = likeDigest({ heuristicId: "test.family-only", missionFamilies: ["red-teaming"] });
    const scoped = likeDigest(
      { heuristicId: "test.scoped" },
      { applicableDomainIds: ["other-domain"] },
    );
    registry.register(familyOnly);
    registry.register(scoped);
    const ref = (heuristic: DeterministicHeuristic) => ({
      heuristicId: heuristic.definition.heuristicId,
      version: heuristic.definition.version,
    });

    const noFamily = createHeuristicSession({
      registry,
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      recordedAt: NOW,
    }).evaluate(DIGEST, digestFeatures(MATCH, MATCH));
    expectNotComputed(noFamily, "inapplicable");

    const blue = createHeuristicSession({
      registry,
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      missionFamily: "blue-teaming",
      recordedAt: NOW,
    });
    expectNotComputed(blue.evaluate(ref(familyOnly), digestFeatures(MATCH, MATCH)), "inapplicable");

    const red = createHeuristicSession({
      registry,
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      missionFamily: "red-teaming",
      recordedAt: NOW,
    }).evaluate(ref(familyOnly), digestFeatures(MATCH, MATCH));
    expect(red.evaluation.evidenceState?.state).toBe("supported");
    expectContractRecords(red);

    expectNotComputed(blue.evaluate(ref(scoped), digestFeatures(MATCH, MATCH)), "inapplicable");
    const elsewhere = createHeuristicSession({
      registry,
      missionId: MISSION,
      runId: RUN,
      domainId: "other-domain",
      missionFamily: "blue-teaming",
      recordedAt: NOW,
    }).evaluate(ref(scoped), digestFeatures(MATCH, MATCH));
    expect(elsewhere.evaluation.evidenceState?.state).toBe("supported");
  });

  test("a missing required input is a missing observation, never a contradiction", () => {
    const [declared] = digestFeatures(MATCH, MATCH);
    const output = session().evaluate(DIGEST, [declared]);
    expectNotComputed(output, "missing-observations");
    expect(output.evaluation.gaps.map((gap) => gap.code)).toEqual(["required-feature-missing"]);
    // The declared digest was consumed before the observed digest was found missing.
    expect(output.evaluation.inputFeatureIds).toEqual(["feat_declared"]);
  });

  test("input representation mismatches are invalid input", () => {
    const [declared, observed] = digestFeatures(MATCH, MATCH);
    const cases: readonly (readonly NormalizedFeatureRecord[])[] = [
      [{ ...declared, schemaVersion: "md5-hex-v1" }, observed],
      [{ ...declared, valueKind: "number", value: 1 }, observed],
      [declared, observed, { ...observed, featureId: "feat_observed_again" }],
      [{ ...declared, status: "cancelled" }, observed],
      [{ ...declared, value: null }, observed],
    ];
    for (const features of cases) {
      expectNotComputed(session().evaluate(DIGEST, features), "invalid-input");
    }
    expectNotComputed(
      session().evaluate(DIGEST, [{ ...declared, status: "insufficient-evidence" }, observed]),
      "insufficient-evidence",
    );
  });

  test("matching digests support the proposition with the originating observations", () => {
    const output = session().evaluate(DIGEST, digestFeatures(MATCH, MATCH));
    const { evaluation } = output;
    expect(evaluation.status).toBe("computed");
    expect(evaluation.evidenceState?.state).toBe("supported");
    expect(evaluation.supportingObservationIds).toEqual(["obs_feat_declared", "obs_feat_observed"]);
    expect(evaluation.contradictingObservationIds).toEqual([]);
    expect(evaluation.measurement).toBeNull();
    expect(evaluation.inputFeatureIds).toEqual(["feat_declared", "feat_observed"]);
    expect(evaluation.evidenceRefs).toHaveLength(1);
    expect(evaluation.evaluationMode).toBe("deterministic-heuristic");
    expect(evaluation.attribution.producerId).toBe("odyssey.heuristic-runtime");
    expect(evaluation.computationalMetadata.deterministic).toBe(true);
    expect(evaluation.computationalMetadata.llmCallsUsed).toBe(0);
    expect(output.records).toEqual([evaluation]);
    expectContractRecords(output);
  });

  test("differing digests contradict the proposition", () => {
    const output = session().evaluate(DIGEST, digestFeatures(MATCH, OTHER));
    expect(output.evaluation.evidenceState?.state).toBe("contradicted");
    expect(output.evaluation.supportingObservationIds).toEqual([]);
    expect(output.evaluation.contradictingObservationIds).toEqual([
      "obs_feat_declared",
      "obs_feat_observed",
    ]);
    expectContractRecords(output);
  });

  test("no evaluation carries a probability, a confidence or a severity", () => {
    const evaluation = session().evaluate(DIGEST, digestFeatures(MATCH, MATCH)).evaluation;
    for (const key of ["probability", "confidence", "severity", "likelihood"]) {
      expect(key in evaluation).toBe(false);
    }
  });

  test("cancellation while the method runs discards its result", () => {
    const controller = new AbortController();
    const late = likeDigest(
      { heuristicId: "test.late-cancel" },
      {
        evaluate: () => {
          controller.abort();
          return {
            kind: "computed",
            measurement: null,
            interpretation: "finished",
            verdict: {
              propositionKey: "demo.document.digest-match",
              state: "supported",
              supportingFeatureIds: ["feat_declared", "feat_observed"],
              contradictingFeatureIds: [],
              justification: "finished after cancellation",
            },
            gaps: [],
          };
        },
      },
    );
    const registry = createDemoHeuristicRegistry();
    registry.register(late);
    const output = session({ registry, signal: controller.signal }).evaluate(
      { heuristicId: "test.late-cancel", version: "1.0.0" },
      digestFeatures(MATCH, MATCH),
    );
    expectNotComputed(output, "cancelled");
    expect(output.records).toEqual([]);
  });

  test("a throwing method is a failed optional computation", () => {
    const broken = likeDigest(
      { heuristicId: "test.throws" },
      {
        evaluate: () => {
          throw new Error("boom");
        },
      },
    );
    const registry = createDemoHeuristicRegistry();
    registry.register(broken);
    const output = session({ registry }).evaluate(
      { heuristicId: "test.throws", version: "1.0.0" },
      digestFeatures(MATCH, MATCH),
    );
    expectNotComputed(output, "optional-subsystem-failed");
    expect(output.evaluation.interpretation).toContain("boom");
  });

  test("an unjustified verdict is a failed computation, not evidence", () => {
    const unjustified = likeDigest(
      { heuristicId: "test.unjustified" },
      {
        evaluate: () => ({
          kind: "computed",
          measurement: null,
          interpretation: "unsupported claim",
          verdict: {
            propositionKey: "demo.document.digest-match",
            state: "supported",
            supportingFeatureIds: [],
            contradictingFeatureIds: [],
            justification: "nothing is cited",
          },
          gaps: [],
        }),
      },
    );
    const registry = createDemoHeuristicRegistry();
    registry.register(unjustified);
    const output = session({ registry }).evaluate(
      { heuristicId: "test.unjustified", version: "1.0.0" },
      digestFeatures(MATCH, MATCH),
    );
    expectNotComputed(output, "optional-subsystem-failed");
    expect(output.evaluation.interpretation).toContain("inconsistent verdict");
  });

  test("every mission family can evaluate the same domain-independent heuristic", () => {
    for (const family of MISSION_FAMILIES) {
      const output = session({ missionFamily: family }).evaluate(DIGEST, digestFeatures(MATCH, MATCH));
      expect(output.evaluation.evidenceState?.state).toBe("supported");
      expectContractRecords(output);
    }
  });
});
