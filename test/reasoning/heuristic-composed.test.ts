/**
 * M3.1C composed heuristics: four-valued composition of component evaluations
 * (conjunction, disjunction, negation), provenance of the components, and the
 * non-computed and measurement-only cases. No weights, no numbers.
 */

import { describe, expect, test } from "bun:test";
import {
  DEMO_DIGEST_MATCH,
  DEMO_DOCUMENT_INTEGRITY,
  DEMO_SIZE_MATCH,
  MEAN,
  Z_SCORE,
  createDemoHeuristicRegistry,
  createHeuristicSession,
  type ComposedHeuristic,
  type DeterministicHeuristic,
} from "../../src/reasoning/index.ts";
import {
  DOMAIN,
  MISSION,
  NOW,
  RUN,
  digestFeatures,
  expectContractRecords,
  expectNotComputed,
  sizeFeatures,
} from "../helpers/heuristic-fixtures.ts";

const DIGEST = { heuristicId: DEMO_DIGEST_MATCH.definition.heuristicId, version: DEMO_DIGEST_MATCH.definition.version };
const SIZE = { heuristicId: DEMO_SIZE_MATCH.definition.heuristicId, version: DEMO_SIZE_MATCH.definition.version };
const INTEGRITY = { heuristicId: DEMO_DOCUMENT_INTEGRITY.definition.heuristicId, version: "1.0.0" };
const MATCH = "a".repeat(64);
const OTHER = "b".repeat(64);

function session() {
  const registry = createDemoHeuristicRegistry();
  const heuristicSession = createHeuristicSession({
    registry,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: "blue-teaming",
    recordedAt: NOW,
  });
  return { registry, heuristicSession };
}

/** A custom composition derived from the document-integrity demonstration. */
function composition(id: string, operator: "and" | "or" | "not", components: readonly { heuristicId: string; version: string }[]): ComposedHeuristic {
  return {
    ...DEMO_DOCUMENT_INTEGRITY,
    operator,
    components,
    definition: { ...DEMO_DOCUMENT_INTEGRITY.definition, heuristicId: id, name: `Composition ${id}` },
    dependencies: components.map((component) => ({ kind: "heuristic" as const, ...component })),
  };
}

describe("composed heuristic evaluations", () => {
  test("a conjunction of matching components is supported and cites both evaluations", () => {
    const { heuristicSession } = session();
    const output = heuristicSession.evaluate(INTEGRITY, [...digestFeatures(MATCH, MATCH), ...sizeFeatures(120, 120)]);
    const { evaluation } = output;
    expect(evaluation.status).toBe("computed");
    expect(evaluation.evidenceState?.state).toBe("supported");
    expect(evaluation.measurement).toBeNull();
    expect(output.records).toHaveLength(3);
    const componentIds = output.records
      .filter((record) => record.kind === "heuristic-evaluation" && record !== evaluation)
      .map((record) => (record.kind === "heuristic-evaluation" ? record.evaluationId : ""));
    expect(evaluation.derivedFrom).toEqual([
      { nodeKind: "heuristic-evaluation", nodeId: componentIds[0], relation: "derived-from" },
      { nodeKind: "heuristic-evaluation", nodeId: componentIds[1], relation: "derived-from" },
    ]);
    expect(evaluation.interpretation).toContain("Conjunction (AND) of 2 component evaluation(s)");
    expectContractRecords(output);
  });

  test("a conjunction with one contradicting component is contradicted by that component's observations", () => {
    const { heuristicSession } = session();
    const output = heuristicSession.evaluate(INTEGRITY, [...digestFeatures(MATCH, MATCH), ...sizeFeatures(120, 121)]);
    expect(output.evaluation.evidenceState?.state).toBe("contradicted");
    expect(output.evaluation.supportingObservationIds).toEqual([]);
    expect(output.evaluation.contradictingObservationIds).toEqual(["obs_feat_size_declared", "obs_feat_size_observed"]);
    expectContractRecords(output);
  });

  test("a disjunction is supported when one component supports, even if the other contradicts", () => {
    const { registry, heuristicSession } = session();
    const either = composition("test.either", "or", [DIGEST, SIZE]);
    registry.register(either);
    const output = heuristicSession.evaluate({ heuristicId: "test.either", version: "1.0.0" }, [
      ...digestFeatures(MATCH, MATCH),
      ...sizeFeatures(120, 121),
    ]);
    expect(output.evaluation.evidenceState?.state).toBe("supported");
    expect(output.evaluation.supportingObservationIds).toEqual(["obs_feat_declared", "obs_feat_observed"]);
    expect(output.evaluation.contradictingObservationIds).toEqual([]);
    expectContractRecords(output);
  });

  test("a disjunction of two contradicting components is contradicted", () => {
    const { registry, heuristicSession } = session();
    registry.register(composition("test.either", "or", [DIGEST, SIZE]));
    const output = heuristicSession.evaluate({ heuristicId: "test.either", version: "1.0.0" }, [
      ...digestFeatures(MATCH, OTHER),
      ...sizeFeatures(120, 121),
    ]);
    expect(output.evaluation.evidenceState?.state).toBe("contradicted");
    expect(output.evaluation.supportingObservationIds).toEqual([]);
    expectContractRecords(output);
  });

  test("a negation swaps support and contradiction", () => {
    const { registry, heuristicSession } = session();
    registry.register(composition("test.not-digest", "not", [DIGEST]));
    const negated = { heuristicId: "test.not-digest", version: "1.0.0" };
    const matched = heuristicSession.evaluate(negated, digestFeatures(MATCH, MATCH));
    expect(matched.evaluation.evidenceState?.state).toBe("contradicted");
    expect(matched.evaluation.supportingObservationIds).toEqual([]);
    expect(matched.evaluation.contradictingObservationIds).toEqual(["obs_feat_declared", "obs_feat_observed"]);
    const mismatched = heuristicSession.evaluate(negated, digestFeatures(MATCH, OTHER));
    expect(mismatched.evaluation.evidenceState?.state).toBe("supported");
    expectContractRecords(matched);
    expectContractRecords(mismatched);
  });

  test("a non-computed component makes the composition non-computed without inventing evidence", () => {
    const { registry, heuristicSession } = session();
    registry.register(composition("test.either", "or", [DIGEST, SIZE]));
    const output = heuristicSession.evaluate({ heuristicId: "test.either", version: "1.0.0" }, digestFeatures(MATCH, MATCH));
    expectNotComputed(output, "missing-observations");
    expect(output.records).toEqual([]);
  });

  test("a composition over a measurement-only component has insufficient evidence", () => {
    const { registry, heuristicSession } = session();
    const measureOnly: DeterministicHeuristic = {
      ...DEMO_DIGEST_MATCH,
      definition: { ...DEMO_DIGEST_MATCH.definition, heuristicId: "test.measure-only" },
      dependencies: [{ kind: "math-primitive", algorithmId: MEAN.algorithm.algorithmId, version: MEAN.algorithm.version }],
      evaluate(input, context) {
        const sources = [...input.features.values()].flat();
        const envelope = context.measure(MEAN, [1, 2, 3], sources);
        return { kind: "computed", measurement: envelope.measurement, interpretation: "Mean only; no verdict.", gaps: [] };
      },
    };
    registry.register(measureOnly);
    registry.register(composition("test.over-measure", "and", [{ heuristicId: "test.measure-only", version: "1.0.0" }]));
    const output = heuristicSession.evaluate({ heuristicId: "test.over-measure", version: "1.0.0" }, digestFeatures(MATCH, MATCH));
    expectNotComputed(output, "insufficient-evidence");
  });

  test("a composition still needs its declared inputs to be applicable", () => {
    const { heuristicSession } = session();
    const onlyDigest = heuristicSession.evaluate(INTEGRITY, digestFeatures(MATCH, MATCH));
    expectNotComputed(onlyDigest, "missing-observations");
    const declared = DEMO_DOCUMENT_INTEGRITY.definition.requiredFeatureNames;
    expect(declared).toContain("document.declaredByteLength");
    expect(Z_SCORE.algorithm.category).toBe("measurement");
  });
});
