import { expect, test } from "bun:test";
import { compareMatchedReports, type ReportTrial } from "../../src/evaluation/route-quality.ts";

const trial: ReportTrial = {
  caseId: "a", repeat: 1, inputHash: "fixture-a", model: "fixture", evidenceHash: "same",
  correct: true, cost: 10, supported: true, contraryRetained: true, limitationsRetained: true, complete: true,
};
test("a cheaper route requires matched reports without regressions or missing costs", () => {
  const cheaper = { ...trial, cost: 7 };
  expect(compareMatchedReports([trial], [cheaper]).eligible).toBe(true);
  for (const change of [{ correct: false }, { supported: false }, { contraryRetained: false }, { limitationsRetained: false },
    { evidenceHash: "other" }, { model: "different" }, { cost: null }, { cost: 10 }, { cost: -1 }, { complete: false }]) {
    expect(compareMatchedReports([trial], [{ ...cheaper, ...change }]).eligible).toBe(false);
  }
  expect(compareMatchedReports([], []).eligible).toBe(false);
  expect(compareMatchedReports([trial], [cheaper, cheaper]).eligible).toBe(false);
  expect(compareMatchedReports([trial], []).eligible).toBe(false);
});
test("an improvement cannot conceal a harmful answer change and retries cannot be dropped", () => {
  const second = { ...trial, repeat: 2, correct: false };
  const result = compareMatchedReports([trial, second], [{ ...second, correct: true, cost: 5 }, { ...trial, correct: false, cost: 5 }]);
  expect(result).toMatchObject({ eligible: false, regressions: 1, improvements: 1, regressionRate: 0.5 });
  expect(compareMatchedReports([trial, second], [trial]).regressionRate).toBeNull();
});
