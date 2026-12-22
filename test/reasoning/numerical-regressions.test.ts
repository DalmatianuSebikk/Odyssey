import { expect, test } from "bun:test";
import { expectClose } from "../helpers/approx.ts";
import { betaMoments, computeMathPrimitive, POPULATION_VARIANCE, Z_SCORE } from "../../src/reasoning/index.ts";
import { computeMean, computeVariance } from "../../src/reasoning/statistics.ts";
import { DOMAIN, MISSION, NOW, RUN } from "../helpers/heuristic-fixtures.ts";

const context = { missionId: MISSION, runId: RUN, domainId: DOMAIN, recordedAt: NOW };

test("a large offset cannot erase a two-unit spread or double the population variance", () => {
  const high = 1e16 + 2;
  for (const values of [[1e16, high], [high, 1e16]]) {
    const variance = computeMathPrimitive(POPULATION_VARIANCE, values, context);
    expect(variance.measurement?.value).toBe(1);
    const z = computeMathPrimitive(Z_SCORE, { values, value: high, varianceConvention: "population" }, context);
    expect(z.measurement?.value).toBe(1);
  }
});

test("swapping highly unequal Beta shapes preserves the representable variance", () => {
  for (const [alpha, beta] of [[1e20, 1], [1, 1e20]] as const) {
    const result = betaMoments(alpha, beta);
    if (!result.ok) throw new Error(result.reason);
    expectClose(result.moments.variance / 1e-40, 1, 1e-12);
    expectClose(result.moments.standardDeviation / 1e-20, 1, 1e-12);
  }
});

test("centering preserves a small mean when opposite offsets cancel", () => {
  const values = [1e16, -1e16, 3];
  const result = computeMathPrimitive(POPULATION_VARIANCE, values, context);
  expect(result.mathematical?.result).toMatchObject({ mean: 1 });
  const z = computeMathPrimitive(Z_SCORE, { values, value: 1, varianceConvention: "population" }, context);
  expect(z.measurement?.value).toBe(0);
});


for (const [values, expected] of [
  [[1e16, 1e16, 1e16+10, 1e16, 1e16], 1e16+2],
  [[1e16, 1, -1e16], 1/3],
] as const) {
  test("mean agrees with the center used by variance and z-scores " + expected, () => {
    const m = computeMean(values);
    const v = computeVariance(values, "population");
    expect(m.ok && m.value).toBe(expected);
    expect(v.ok && v.value.mean).toBe(expected);
    const z = computeMathPrimitive(Z_SCORE, {values, value:expected, varianceConvention:"population"}, context);
    expect(z.measurement?.value).toBe(0);
  });
}
