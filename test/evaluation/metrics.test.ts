/**
 * M3.2B-3 evaluation metric conventions: confusion counting, explicit nulls for undefined denominators,
 * unanswered positives as recall misses, provider-reported token accounting only.
 */
import { describe, expect, test } from "bun:test";
import type { EvaluationCaseResult, EvaluationConditionMetrics, EvaluationLabelSet } from "../../src/contracts/index.ts";
import { aggregateTokens, computeConditionMetrics, scoreCase } from "../../src/evaluation/index.ts";
import { expectClose } from "../helpers/approx.ts";

const LABELS: EvaluationLabelSet = {
  semantics: { positive: ["unguarded-path"], negative: ["guarded-path", "no-path-observed"] },
  labels: new Map(),
};

function result(overrides: Partial<EvaluationCaseResult> & Pick<EvaluationCaseResult, "caseId" | "status" | "decisionLabel">): EvaluationCaseResult {
  return {
    condition: "a",
    split: "development",
    repeat: 1,
    modelLabel: null,
    outcome: "not-scored",
    citedEvidenceIds: [],
    validEvidenceIds: [],
    unsupportedConclusion: false,
    tokens: { source: "not-reported", input: null, output: null, reasoning: null },
    durationMs: 10,
    errorCode: null,
    message: null,
    runId: null,
    sal: null,
    requestRecordIndexes: [],
    ...overrides,
  };
}

const EXPECTED = new Map<string, string>([
  ["p1", "unguarded-path"],
  ["p2", "unguarded-path"],
  ["n1", "guarded-path"],
  ["x", "inconclusive"],
]);

function metrics(results: readonly EvaluationCaseResult[], expected: Map<string, string> = EXPECTED): EvaluationConditionMetrics {
  return computeConditionMetrics("a", results, expected, LABELS);
}

describe("evaluation scoring", () => {
  test("binary outcomes follow the dataset's label classes and the answer state", () => {
    expect(scoreCase("answered", "unguarded-path", "unguarded-path", LABELS)).toEqual({ outcome: "tp", labelCorrect: true });
    expect(scoreCase("answered", "guarded-path", "unguarded-path", LABELS)).toEqual({ outcome: "fn", labelCorrect: false });
    expect(scoreCase("answered", "unguarded-path", "guarded-path", LABELS)).toEqual({ outcome: "fp", labelCorrect: false });
    expect(scoreCase("answered", "no-path-observed", "guarded-path", LABELS)).toEqual({ outcome: "tn", labelCorrect: false });
    // An explicit non-determinate label is an answer, but neither a positive nor a negative decision.
    expect(scoreCase("answered", "inconclusive", "unguarded-path", LABELS)).toEqual({ outcome: "undetermined-answer", labelCorrect: false });
    expect(scoreCase("unparseable", null, "unguarded-path", LABELS).outcome).toBe("not-scored");
    expect(scoreCase("failed", null, "guarded-path", LABELS).outcome).toBe("not-scored");
    // Expected labels outside both classes never enter precision or recall.
    expect(scoreCase("answered", "unguarded-path", "inconclusive", LABELS)).toEqual({ outcome: "not-applicable", labelCorrect: false });
  });

  test("condition metrics count refusals, failures and unparseable output instead of dropping them", () => {
    const report = metrics([
      result({ caseId: "p1", status: "answered", decisionLabel: "unguarded-path", citedEvidenceIds: ["e1"], validEvidenceIds: ["e1"] }),
      result({ caseId: "p2", status: "unparseable", decisionLabel: null, modelLabel: null }),
      result({ caseId: "n1", status: "answered", decisionLabel: "unguarded-path", citedEvidenceIds: [], validEvidenceIds: [] }),
      result({ caseId: "x", status: "answered", decisionLabel: "inconclusive", citedEvidenceIds: ["e9"], validEvidenceIds: [] }),
    ]);
    expect(report.cases).toBe(4);
    expect(report.answered).toBe(3);
    expect(report.unparseable).toBe(1);
    expect(report.completionRate).toBe(0.75);
    expect(report.confusion).toEqual({
      truePositive: 1,
      falsePositive: 1,
      trueNegative: 0,
      falseNegative: 0,
      applicablePositives: 2,
      applicableNegatives: 1,
      undeterminedAnswers: 1,
    });
    expect(report.precision).toBe(0.5);
    // The unparseable positive counts as a miss: recall is one of two applicable positives.
    expect(report.recall).toBe(0.5);
    expect(report.f1).toBe(0.5);
    expect(report.specificity).toBe(0);
    expect(report.labelCorrect).toBe(2);
    expectClose(report.labelAccuracy ?? 0, 2 / 3);
    expect(report.citedEvidence).toBe(2);
    expect(report.validEvidence).toBe(1);
    expect(report.evidenceAttributionRate).toBe(0.5);
    expect(report.determinateDecisions).toBe(2);
    expect(report.unsupportedConclusions).toBe(1);
    expect(report.unsupportedConclusionRate).toBe(0.5);
    expect(report.salReviews).toBeNull();
    expect(report.repeatStability).toBeNull();
    expect(report.tokens.source).toBe("not-reported");
    expect(report.durationMsTotal).toBe(40);
  });

  test("a zero denominator yields null, never a number", () => {
    const silent = metrics([
      result({ caseId: "n1", status: "rejected", decisionLabel: null }),
      result({ caseId: "x", status: "failed", decisionLabel: null }),
    ]);
    expect(silent.answered).toBe(0);
    expect(silent.rejected).toBe(1);
    expect(silent.failed).toBe(1);
    expect(silent.completionRate).toBe(0);
    // An unanswered negative case counts as a miss for specificity, so specificity is a number here.
    expect(silent.specificity).toBe(0);
    for (const undefinedRate of [
      silent.precision,
      silent.recall,
      silent.f1,
      silent.labelAccuracy,
      silent.evidenceAttributionRate,
      silent.unsupportedConclusionRate,
    ] as const) {
      expect(undefinedRate).toBeNull();
    }

    // Answered negatives only: precision stays undefined (no positive decision), specificity is defined.
    const negatives = metrics([result({ caseId: "n1", status: "answered", decisionLabel: "guarded-path" })]);
    expect(negatives.precision).toBeNull();
    expect(negatives.f1).toBeNull();
    expect(negatives.specificity).toBe(1);
    expect(negatives.unsupportedConclusionRate).toBe(1);
    expect(negatives.evidenceAttributionRate).toBeNull();
  });

  test("tokens are provider-reported only when every result reported them; mock counts are never summed", () => {
    const reported = (caseId: string, input: number, output: number | null): EvaluationCaseResult =>
      result({ caseId, status: "answered", decisionLabel: "guarded-path", tokens: { source: "provider-reported", input, output, reasoning: null } });
    expect(aggregateTokens([reported("a", 100, 20), reported("b", 50, 10)])).toEqual({
      source: "provider-reported",
      input: 150,
      output: 30,
      reasoning: null,
    });
    // Only some results carried provider counts: the sums cover the reported subset and the source says so.
    expect(aggregateTokens([reported("a", 100, 20), result({ caseId: "b", status: "failed", decisionLabel: null })])).toEqual({
      source: "partially-reported",
      input: 100,
      output: 20,
      reasoning: null,
    });
    const mixed = aggregateTokens([
      result({ caseId: "a", status: "failed", decisionLabel: null, tokens: { source: "synthetic-mock", input: 5, output: 5, reasoning: null } }),
      reported("b", 100, 20),
    ]);
    expect(mixed.source).toBe("partially-reported");
    expect(mixed.input).toBe(100);
    expect(aggregateTokens([]).source).toBe("not-reported");
  });

  test("repeat stability and SAL observations are reported as facts, not as review changes", () => {
    const repeated = metrics([
      result({ caseId: "p1", status: "answered", decisionLabel: "unguarded-path", repeat: 1 }),
      result({ caseId: "p1", status: "answered", decisionLabel: "unguarded-path", repeat: 2 }),
      result({ caseId: "n1", status: "answered", decisionLabel: "guarded-path", repeat: 1 }),
      result({ caseId: "n1", status: "answered", decisionLabel: "unguarded-path", repeat: 2 }),
    ]);
    expect(repeated.repeatStability).toBe(0.5);

    const sal = metrics([
      result({
        caseId: "p1",
        status: "answered",
        decisionLabel: "unguarded-path",
        sal: { status: "reviewed", draftLabel: "unguarded-path", noteCount: 2, message: null },
      }),
      result({
        caseId: "n1",
        status: "answered",
        decisionLabel: "guarded-path",
        sal: { status: "unavailable", draftLabel: null, noteCount: 0, message: "no critic" },
      }),
    ]);
    expect(sal.salReviews).toEqual({ reviewed: 1, unavailable: 1 });
    expect(sal.salLabelAgreement).toBe(1);
  });
});

test("evaluation sums partial cases without claiming complete provider coverage", () => {
  const partial = result({caseId:"p", status:"failed", decisionLabel:null,
    tokens:{source:"partially-reported", input:100, output:20, reasoning:null}});
  const full = result({caseId:"f", status:"answered", decisionLabel:"guarded-path",
    tokens:{source:"provider-reported", input:50, output:10, reasoning:3}});
  expect(aggregateTokens([partial])).toEqual(partial.tokens);
  expect(aggregateTokens([partial, full])).toEqual({source:"partially-reported", input:150, output:30, reasoning:3});
});

test("unsupported decisions count even when the expected label is inconclusive", () => {
  const report = metrics([result({caseId:"x",status:"answered",decisionLabel:"guarded-path"})]);
  expect(report.determinateDecisions).toBe(1);
  expect(report.unsupportedConclusions).toBe(1);
  expect(report.unsupportedConclusionRate).toBe(1);
});
