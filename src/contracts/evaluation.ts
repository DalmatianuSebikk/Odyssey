import type { MissionFamily } from "./reasoning.ts";
import type { ContextBudgetConfiguration } from "./context-budget.ts";

// ---------------------------------------------------------------------------
// Evaluation foundation (M3.2B-3)
//
// A minimal, reproducible comparison of experimental conditions over an
// offline, independently labelled defensive assessment dataset. Evaluation is
// NOT mission execution: it runs in its own store, its labels never enter a
// prompt, and its results never train, calibrate or promote anything.
//
// Label isolation is structural: the public dataset (what a model may see) and
// the label set (what only the scorer may see) are separate values. Prompt
// builders accept the public case only; the scorer accepts labels only.
// ---------------------------------------------------------------------------

export const EVALUATION_DATASET_SCHEMA = "odyssey-evaluation-dataset-v1";
export const EVALUATION_REPORT_SCHEMA = "odyssey-evaluation-report-v1";
export const EVALUATION_METHOD = "odyssey-offline-evaluation-v1";

export type EvaluationSplit = "development" | "held-out";

export type EvaluationConditionId = "a" | "b" | "c" | "d" | "e";

export interface EvaluationConditionSpec {
  readonly id: EvaluationConditionId;
  readonly label: string;
  readonly usesOdysseyHarness: boolean;
  readonly usesReviewedKnowledge: boolean;
  readonly usesExplicitCalculations: boolean;
  readonly usesSalReview: boolean;
  readonly summary: string;
}

/**
 * Experimental comparison conditions, not claimed rankings:
 *   A  underlying model, no additional knowledge
 *   B  underlying model with reviewed informational knowledge
 *   C  Odyssey HAL with reviewed knowledge
 *   D  Odyssey with the dataset's applicable deterministic analytical results
 *   E  Odyssey HAL with SAL review
 * Every Odyssey run also carries the domain's own deterministic producer
 * results; D adds the calculations the dataset author declared applicable.
 */
export const EVALUATION_CONDITIONS: readonly EvaluationConditionSpec[] = [
  {
    id: "a",
    label: "Underlying model",
    usesOdysseyHarness: false,
    usesReviewedKnowledge: false,
    usesExplicitCalculations: false,
    usesSalReview: false,
    summary:
      "The underlying model answers the dataset task with a minimal instruction and the same strict output schema; no Odyssey framing, no knowledge, no measurements.",
  },
  {
    id: "b",
    label: "Underlying model + reviewed knowledge",
    usesOdysseyHarness: false,
    usesReviewedKnowledge: true,
    usesExplicitCalculations: false,
    usesSalReview: false,
    summary:
      "Condition A plus the reviewed reference material that Odyssey's ranking selects for the same question under the same knowledge allocation.",
  },
  {
    id: "c",
    label: "Odyssey HAL + reviewed knowledge",
    usesOdysseyHarness: true,
    usesReviewedKnowledge: true,
    usesExplicitCalculations: false,
    usesSalReview: false,
    summary:
      "A full Odyssey assessment run (AE-35 context, the domain's deterministic producer results, CHANDRA validation) with reviewed knowledge.",
  },
  {
    id: "d",
    label: "Odyssey + deterministic analytical results",
    usesOdysseyHarness: true,
    usesReviewedKnowledge: true,
    usesExplicitCalculations: true,
    usesSalReview: false,
    summary:
      "Condition C plus the deterministic calculations the dataset author declared applicable to each case; Odyssey never invents them.",
  },
  {
    id: "e",
    label: "Odyssey HAL + SAL review",
    usesOdysseyHarness: true,
    usesReviewedKnowledge: true,
    usesExplicitCalculations: false,
    usesSalReview: true,
    summary:
      "Condition C plus an independent SAL interpretation. SAL runs before HAL and never sees a HAL draft, so no draft-review change is measured.",
  },
];

export function isEvaluationConditionId(value: unknown): value is EvaluationConditionId {
  return typeof value === "string" && EVALUATION_CONDITIONS.some((condition) => condition.id === value);
}

/** An artifact of a case, resolved relative to the dataset root and never executed. */
export interface EvaluationArtifact {
  readonly sourceId: string;
  readonly path: string;
  readonly artifactKind: string;
  readonly mediaType: string;
}

/** Everything a model may see about a case. It carries no label of any kind. */
export interface EvaluationCasePublic {
  readonly caseId: string;
  readonly artifacts: readonly EvaluationArtifact[];
}

/** Scorer-only information. Never passed to a prompt builder or a runtime. */
export interface EvaluationCaseLabel {
  readonly caseId: string;
  readonly split: EvaluationSplit;
  readonly expectedLabel: string;
  readonly expectedCategories: readonly string[];
  /** Deterministic calculations the dataset author declared applicable (condition D). */
  readonly calculations: readonly EvaluationCalculation[];
  readonly notes: string | null;
}

export interface EvaluationCalculation {
  readonly algorithmId: string;
  readonly version: string | null;
  readonly input: unknown;
  readonly parameterSource?: {
    readonly kind: "operator-supplied";
    readonly source: string;
  };
}

/** The dataset as a model or runtime may see it: task, vocabulary and artifacts. No expected labels. */
export interface EvaluationDatasetPublic {
  readonly schema: typeof EVALUATION_DATASET_SCHEMA;
  readonly datasetId: string;
  readonly version: string;
  readonly title: string;
  readonly synthetic: boolean;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly questionId: string;
  readonly missionFamily: MissionFamily;
  readonly objective: string;
  readonly taskInstruction: string | null;
  readonly cases: readonly EvaluationCasePublic[];
}

export interface EvaluationLabelSemantics {
  /** Domain labels that assert a finding. */
  readonly positive: readonly string[];
  /** Domain labels that assert no finding. */
  readonly negative: readonly string[];
}

export interface EvaluationLabelSet {
  readonly semantics: EvaluationLabelSemantics;
  readonly labels: ReadonlyMap<string, EvaluationCaseLabel>;
}

export interface EvaluationDatasetIdentity {
  readonly datasetId: string;
  readonly version: string;
  readonly title: string;
  readonly contentHash: string;
  readonly caseCount: number;
  readonly splitCounts: Readonly<Record<EvaluationSplit, number>>;
  readonly synthetic: boolean;
  readonly provenance: string;
  readonly licensing: string;
}

export type EvaluationCaseStatus = "answered" | "undetermined" | "rejected" | "failed" | "unparseable";

export type EvaluationBinaryOutcome = "tp" | "fp" | "tn" | "fn" | "undetermined-answer" | "not-applicable" | "not-scored";

/** `partially-reported` = some, but not all, results carried provider counts; the numbers are the reported subset's sum. */
export type EvaluationTokenSource = "provider-reported" | "partially-reported" | "not-reported" | "synthetic-mock";

export interface EvaluationTokenUsage {
  readonly source: EvaluationTokenSource;
  readonly input: number | null;
  readonly output: number | null;
  readonly reasoning: number | null;
}

export interface EvaluationSalObservation {
  readonly status: string;
  readonly draftLabel: string | null;
  readonly noteCount: number;
  readonly message: string | null;
}

export interface EvaluationCaseResult {
  readonly condition: EvaluationConditionId;
  readonly caseId: string;
  readonly split: EvaluationSplit;
  readonly repeat: number;
  readonly status: EvaluationCaseStatus;
  /** Label the system committed to (an accepted Odyssey claim or a parsed baseline draft); null when none. */
  readonly decisionLabel: string | null;
  /** Label the model proposed, even when Odyssey's validation rejected it. */
  readonly modelLabel: string | null;
  readonly outcome: EvaluationBinaryOutcome;
  readonly citedEvidenceIds: readonly string[];
  readonly validEvidenceIds: readonly string[];
  readonly unsupportedConclusion: boolean;
  readonly tokens: EvaluationTokenUsage;
  readonly durationMs: number;
  readonly errorCode: string | null;
  readonly message: string | null;
  readonly runId: string | null;
  readonly sal: EvaluationSalObservation | null;
  /** Index into the evaluation's captured request records. */
  readonly requestRecordIndexes: readonly number[];
}

export interface EvaluationConfusion {
  readonly truePositive: number;
  readonly falsePositive: number;
  readonly trueNegative: number;
  readonly falseNegative: number;
  /** Applicable cases (expected label is positive or negative) including unanswered ones. */
  readonly applicablePositives: number;
  readonly applicableNegatives: number;
  readonly undeterminedAnswers: number;
}

export interface EvaluationConditionMetrics {
  readonly condition: EvaluationConditionId;
  readonly label: string;
  readonly cases: number;
  readonly answered: number;
  readonly undetermined: number;
  readonly rejected: number;
  readonly failed: number;
  readonly unparseable: number;
  readonly completionRate: number;
  readonly labelCorrect: number;
  /** labelCorrect / answered; null when nothing was answered. */
  readonly labelAccuracy: number | null;
  readonly confusion: EvaluationConfusion;
  /** TP / (TP + FP); null when no positive decision was made. */
  readonly precision: number | null;
  /** TP / applicable positives; unanswered or undetermined positives count as misses; null when none. */
  readonly recall: number | null;
  /** Harmonic mean; null when precision or recall is undefined or their sum is zero. */
  readonly f1: number | null;
  /** TN / applicable negatives; null when none. */
  readonly specificity: number | null;
  readonly citedEvidence: number;
  readonly validEvidence: number;
  /** valid / cited; null when no evidence was cited. */
  readonly evidenceAttributionRate: number | null;
  readonly determinateDecisions: number;
  readonly unsupportedConclusions: number;
  /** unsupported / determinate decisions; null when there was no determinate decision. */
  readonly unsupportedConclusionRate: number | null;
  readonly tokens: EvaluationTokenUsage;
  readonly durationMsTotal: number;
  readonly durationMsMean: number | null;
  readonly salReviews: Readonly<Record<string, number>> | null;
  /** Cases where SAL proposed a draft label and it equalled HAL's accepted label; null when SAL proposed none. */
  readonly salLabelAgreement: number | null;
  /** Cases whose answered repeats all committed to one label / cases with at least one answered repeat; null when repeats < 2. */
  readonly repeatStability: number | null;
}

export interface EvaluationModelIdentity {
  readonly adapterId: string;
  readonly providerKind: string;
  readonly modelIdentity: string;
  readonly syntheticMock: boolean;
}

export interface EvaluationKnowledgeEntry {
  readonly extensionId: string;
  readonly version: string;
  readonly manifestHash: string;
}

export interface EvaluationRequestRecord {
  readonly condition: EvaluationConditionId;
  readonly caseId: string;
  readonly repeat: number;
  readonly purpose: string;
  readonly body: unknown;
}

export interface EvaluationReport {
  readonly schema: typeof EVALUATION_REPORT_SCHEMA;
  readonly method: typeof EVALUATION_METHOD;
  readonly evaluationId: string;
  readonly createdAt: string;
  readonly odysseyVersion: string;
  /** True when every model answer came from a synthetic mock; such a report measures mechanics, not a model. */
  readonly synthetic: boolean;
  readonly dataset: EvaluationDatasetIdentity;
  readonly domain: {
    readonly domainId: string;
    readonly domainRevision: string;
    readonly dcsVersion: string;
    readonly questionId: string;
    readonly objective: string;
  };
  readonly model: EvaluationModelIdentity | null;
  readonly conditions: readonly EvaluationConditionSpec[];
  readonly repeats: number;
  readonly split: EvaluationSplit | "all";
  readonly contextConfiguration: ContextBudgetConfiguration | null;
  readonly providerContextWindowTokens: Readonly<Record<string, number | null>>;
  readonly knowledge: readonly EvaluationKnowledgeEntry[];
  readonly results: readonly EvaluationCaseResult[];
  readonly metrics: readonly EvaluationConditionMetrics[];
  readonly limitations: readonly string[];
  readonly notes: readonly string[];
  /** Captured request counts, separate from configured components. */
  readonly participation?: {
    readonly references: number;
    readonly informational: number;
    readonly calculations: number;
    readonly sal: number;
  };
  /** What the run actually had available and exercised (as opposed to what a condition would use in principle). */
  readonly exercised?: {
    readonly knowledgeExtensions: number;
    readonly declaredCalculationCases: number;
    readonly salCriticConfigured: boolean;
  };
  /** Where the captured model request bodies were written (null when not written); their count is always recorded. */
  readonly requests?: { readonly file: string | null; readonly count: number };
}

export const EVALUATION_LIMITATIONS: readonly string[] = [
  "Conditions are experimental comparison configurations over one dataset, not rankings of models or of Odyssey.",
  "Public benchmark data may already be part of a model's training data; this evaluation cannot establish that any case was unseen.",
  "Context inclusion is not successful reasoning: a supplied reference or measurement being present in a request says nothing about whether the model used it correctly.",
  "A verbatim label match is scored exactly; partial credit, severity and explanation quality are not measured.",
  "Provider refusals are not separable from other provider failures at the HAL boundary; both are recorded as failed or unparseable results, never dropped.",
  "SAL interprets independently before HAL runs; no draft-review change is measured, only SAL review status and, when SAL proposes a label, its agreement with HAL's accepted label.",
  "Token counts are provider-reported only when the provider returned them; estimated units are never presented as tokens, and mock runs report no tokens.",
  "Results are never used to train, calibrate or promote a model or a configuration.",
];
