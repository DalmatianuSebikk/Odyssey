import { expect, test } from "bun:test";
import {
  createDemoHeuristicRegistry, createHeuristicSession, DEMO_TOKEN_LENGTH_OUTLIER,
} from "../../src/reasoning/index.ts";
import { DOMAIN, MISSION, NOW, RUN, tokenFeatures } from "../helpers/heuristic-fixtures.ts";

function session() {
  return createHeuristicSession({
    registry: createDemoHeuristicRegistry(), missionId: MISSION, runId: RUN, domainId: DOMAIN,
    missionFamily: "blue-teaming", recordedAt: NOW,
  });
}

test("a reused measurement stays linked to every evaluation consuming it", () => {
  const evaluator = session();
  const inputs = tokenFeatures([4, 5, 6], 7).all;
  const first = evaluator.evaluate(DEMO_TOKEN_LENGTH_OUTLIER, inputs);
  const next = evaluator.evaluate(DEMO_TOKEN_LENGTH_OUTLIER, inputs);
  expect(first.evaluation.derivedFrom).toHaveLength(1);
  expect(next.evaluation.derivedFrom).toEqual(first.evaluation.derivedFrom);
  expect(next.records.map(r => r.kind)).toEqual(["reasoning-result", "heuristic-evaluation"]);
});

test("equal measurements with distinct feature provenance retain distinct IDs", () => {
  const evaluator = session();
  const inputs = tokenFeatures([4, 5, 6], 7).all;
  const first = evaluator.evaluate(DEMO_TOKEN_LENGTH_OUTLIER, inputs);
  const next = evaluator.evaluate(DEMO_TOKEN_LENGTH_OUTLIER, inputs.map(f => ({ ...f, featureId: f.featureId + "-other" })));
  expect(next.evaluation.derivedFrom).toHaveLength(1);
  expect(next.evaluation.derivedFrom).not.toEqual(first.evaluation.derivedFrom);
});

test("measurement identity is independent of evaluation order and session lifetime", () => {
  const inputs = tokenFeatures([4, 5, 6], 7).all;
  const other = inputs.map(f => ({...f, featureId:f.featureId + "-other"}));
  const measure = (features: typeof inputs, s = session()) =>
    s.evaluate(DEMO_TOKEN_LENGTH_OUTLIER, features).evaluation.derivedFrom;
  const left = session(), right = session();
  const a = measure(inputs, left), b = measure(other, left);
  expect(measure(other, right)).toEqual(b);
  expect(measure(inputs, right)).toEqual(a);
  expect(measure(inputs)).not.toEqual(measure(other));
});
