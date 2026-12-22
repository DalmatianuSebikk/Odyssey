/**
 * Scoring for the offline evaluation foundation (M3.2B-3).
 *
 * Pure functions compare expected labels with recorded case results after all
 * requests have been captured.
 *
 * Conventions (undefined denominators yield null, never a number):
 *   answered          the system committed to a label from the task's vocabulary;
 *                     an explicit non-determinate label (e.g. "inconclusive") is
 *                     still an answered case.
 *   outcome           tp/fp/tn/fn when the expected label is positive or negative
 *                     AND the decision is positive or negative; "undetermined-answer"
 *                     when the expected label is applicable but the decision is not
 *                     determinate; "not-scored" when the expected label is applicable
 *                     but nothing was answered (failed, unparseable, rejected);
 *                     "not-applicable" when the expected label is neither positive
 *                     nor negative.
 *   labelCorrect      decisionLabel === expectedLabel (answered cases only).
 *   precision         TP / (TP + FP); recall TP / applicable positives, with
 *                     unanswered and undetermined positives counted as misses;
 *                     specificity TN / applicable negatives; F1 from precision and recall.
 *   unsupported       a determinate decision that cites no valid evidence id.
 */

import {
  EVALUATION_CONDITIONS,
  type EvaluationBinaryOutcome,
  type EvaluationCaseResult,
  type EvaluationConditionId,
  type EvaluationConditionMetrics,
  type EvaluationConditionSpec,
  type EvaluationConfusion,
  type EvaluationLabelSet,
  type EvaluationSalObservation,
  type EvaluationTokenSource,
  type EvaluationTokenUsage,
} from "../contracts/index.ts";

/** Mutable accumulator; frozen into the readonly contract shape at the end. */
type ConfusionCounts = {
  truePositive: number;
  falsePositive: number;
  trueNegative: number;
  falseNegative: number;
  applicablePositives: number;
  applicableNegatives: number;
  undeterminedAnswers: number;
};

export const METRIC_CONVENTIONS: readonly string[] = [
  "Answered: the system committed to a label from the task vocabulary; an explicit non-determinate label still counts as answered.",
  "Binary outcomes use the dataset's positive and negative label classes only; other expected labels are not applicable to precision/recall.",
  "Recall counts unanswered or undetermined positive cases as misses; specificity counts unanswered or undetermined negative cases as misses.",
  "A denominator of zero yields null, never a number.",
  "A determinate decision that cites no valid evidence id is an unsupported conclusion.",
  "Tokens are provider-reported counts only; mock runs are labelled synthetic and never summed as usage.",
  "SAL runs before HAL and reviews no draft, so agreement with SAL is reported, not 'review changes'.",
];

export interface ScoredCase {
  readonly outcome: EvaluationBinaryOutcome;
  readonly labelCorrect: boolean;
}

/** Evidence support is a property of the decision, independent of the answer key. */
export function isDeterminateDecision(result: EvaluationCaseResult, labels: EvaluationLabelSet): boolean {
  const decision = result.decisionLabel;
  return result.status === "answered" && decision !== null &&
    (labels.semantics.positive.includes(decision) || labels.semantics.negative.includes(decision));
}

export function scoreCase(
  status: EvaluationCaseResult["status"],
  decisionLabel: string | null,
  expectedLabel: string,
  labels: EvaluationLabelSet,
): ScoredCase {
  const answered = status === "answered" && decisionLabel !== null;
  const expectedPositive = labels.semantics.positive.includes(expectedLabel);
  const expectedNegative = labels.semantics.negative.includes(expectedLabel);
  const applicable = expectedPositive || expectedNegative;
  const decidedPositive = answered && decisionLabel !== null && labels.semantics.positive.includes(decisionLabel);
  const decidedNegative = answered && decisionLabel !== null && labels.semantics.negative.includes(decisionLabel);

  let outcome: EvaluationBinaryOutcome;
  if (!applicable) {
    outcome = "not-applicable";
  } else if (!answered) {
    outcome = "not-scored";
  } else if (!decidedPositive && !decidedNegative) {
    outcome = "undetermined-answer";
  } else if (expectedPositive) {
    outcome = decidedPositive ? "tp" : "fn";
  } else {
    outcome = decidedNegative ? "tn" : "fp";
  }

  return {
    outcome,
    labelCorrect: answered && decisionLabel === expectedLabel,
  };
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

function f1Score(precision: number | null, recall: number | null): number | null {
  if (precision === null || recall === null) {
    return null;
  }
  return ratio(2 * precision * recall, precision + recall);
}

function emptyTokens(source: EvaluationTokenSource): EvaluationTokenUsage {
  return { source, input: null, output: null, reasoning: null };
}

export function aggregateTokens(results: readonly EvaluationCaseResult[]): EvaluationTokenUsage {
  if (results.length === 0) {
    return emptyTokens("not-reported");
  }
  const reported = results.filter(({ tokens }) =>
    tokens.source === "provider-reported" || tokens.source === "partially-reported");
  if (reported.length === 0) {
    const synthetic = results.some((result) => result.tokens.source === "synthetic-mock");
    return emptyTokens(synthetic ? "synthetic-mock" : "not-reported");
  }
  const sum = (pick: (tokens: EvaluationTokenUsage) => number | null): number | null => {
    let total: number | null = null;
    for (const result of reported) {
      const value = pick(result.tokens);
      if (value !== null) {
        total = (total ?? 0) + value;
      }
    }
    return total;
  };
  return {
    source: results.every(({ tokens }) => tokens.source === "provider-reported")
      ? "provider-reported" : "partially-reported",
    input: sum((tokens) => tokens.input),
    output: sum((tokens) => tokens.output),
    reasoning: sum((tokens) => tokens.reasoning),
  };
}

export function computeConditionMetrics(
  condition: EvaluationConditionId,
  results: readonly EvaluationCaseResult[],
  expectedLabels: ReadonlyMap<string, string>,
  labels: EvaluationLabelSet,
): EvaluationConditionMetrics {
  const spec: EvaluationConditionSpec | undefined = EVALUATION_CONDITIONS.find((entry) => entry.id === condition);
  const counts: ConfusionCounts = {
    truePositive: 0,
    falsePositive: 0,
    trueNegative: 0,
    falseNegative: 0,
    applicablePositives: 0,
    applicableNegatives: 0,
    undeterminedAnswers: 0,
  };
  let answered = 0;
  let undetermined = 0;
  let rejected = 0;
  let failed = 0;
  let unparseable = 0;
  let labelCorrect = 0;
  let citedEvidence = 0;
  let validEvidence = 0;
  let determinateDecisions = 0;
  let unsupportedConclusions = 0;
  let durationMsTotal = 0;
  let salObservations = 0;
  const salStatuses: Record<string, number> = {};
  let salComparable = 0;
  let salAgreeing = 0;

  const answeredLabelsByCase = new Map<string, string[]>();

  for (const result of results) {
    const expectedLabel = expectedLabels.get(result.caseId) ?? "";
    const scored = scoreCase(result.status, result.decisionLabel, expectedLabel, labels);
    switch (result.status) {
      case "answered":
        answered += 1;
        break;
      case "undetermined":
        undetermined += 1;
        break;
      case "rejected":
        rejected += 1;
        break;
      case "failed":
        failed += 1;
        break;
      case "unparseable":
        unparseable += 1;
        break;
    }
    if (scored.labelCorrect) {
      labelCorrect += 1;
    }

    switch (scored.outcome) {
      case "tp":
        counts.truePositive += 1;
        break;
      case "fp":
        counts.falsePositive += 1;
        break;
      case "tn":
        counts.trueNegative += 1;
        break;
      case "fn":
        counts.falseNegative += 1;
        break;
      case "undetermined-answer":
      case "not-scored":
        counts.undeterminedAnswers += 1;
        break;
      case "not-applicable":
        break;
    }
    if (labels.semantics.positive.includes(expectedLabel)) {
      counts.applicablePositives += 1;
    }
    if (labels.semantics.negative.includes(expectedLabel)) {
      counts.applicableNegatives += 1;
    }

    citedEvidence += result.citedEvidenceIds.length;
    validEvidence += result.validEvidenceIds.length;
    if (isDeterminateDecision(result, labels)) {
      determinateDecisions += 1;
      if (result.validEvidenceIds.length === 0) {
        unsupportedConclusions += 1;
      }
    }
    durationMsTotal += result.durationMs;

    const sal: EvaluationSalObservation | null = result.sal;
    if (sal !== null) {
      salObservations += 1;
      salStatuses[sal.status] = (salStatuses[sal.status] ?? 0) + 1;
      if (sal.status === "reviewed" && sal.draftLabel !== null && result.decisionLabel !== null) {
        salComparable += 1;
        if (sal.draftLabel === result.decisionLabel) {
          salAgreeing += 1;
        }
      }
    }

    if (result.status === "answered" && result.decisionLabel !== null) {
      const seen = answeredLabelsByCase.get(result.caseId) ?? [];
      seen.push(result.decisionLabel);
      answeredLabelsByCase.set(result.caseId, seen);
    }
  }

  const confusion: EvaluationConfusion = counts;
  const precision = ratio(counts.truePositive, counts.truePositive + counts.falsePositive);
  const recall = ratio(counts.truePositive, counts.applicablePositives);
  const specificity = ratio(counts.trueNegative, counts.applicableNegatives);

  let repeatStability: number | null = null;
  let multiAnswerCases = 0;
  let stableCases = 0;
  for (const labelsOfCase of answeredLabelsByCase.values()) {
    if (labelsOfCase.length >= 2) {
      multiAnswerCases += 1;
      if (labelsOfCase.every((label) => label === labelsOfCase[0])) {
        stableCases += 1;
      }
    }
  }
  repeatStability = ratio(stableCases, multiAnswerCases);

  return {
    condition,
    label: spec?.label ?? condition,
    cases: results.length,
    answered,
    undetermined,
    rejected,
    failed,
    unparseable,
    completionRate: ratio(answered, results.length) ?? 0,
    labelCorrect,
    labelAccuracy: ratio(labelCorrect, answered),
    confusion,
    precision,
    recall,
    f1: f1Score(precision, recall),
    specificity,
    citedEvidence,
    validEvidence,
    evidenceAttributionRate: ratio(validEvidence, citedEvidence),
    determinateDecisions,
    unsupportedConclusions,
    unsupportedConclusionRate: ratio(unsupportedConclusions, determinateDecisions),
    tokens: aggregateTokens(results),
    durationMsTotal,
    durationMsMean: ratio(durationMsTotal, results.length),
    salReviews: salObservations > 0 ? salStatuses : null,
    salLabelAgreement: ratio(salAgreeing, salComparable),
    repeatStability,
  };
}
