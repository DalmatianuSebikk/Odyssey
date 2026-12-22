/**
 * Evaluation report persistence (M3.2B-3).
 *
 * Reports and captured request bodies are plain JSON files under one directory,
 * separate from operator missions:
 *
 *   <directory>/evaluation.sqlite        evaluation store (never a mission database)
 *   <directory>/reports/<id>.json        the report (metrics, results, identities)
 *   <directory>/reports/<id>.requests.json   the captured model request bodies
 *
 * Reading never throws for a missing directory; a damaged report file is
 * reported as an error entry instead of being silently skipped.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  EvaluationConditionId,
  EvaluationConditionMetrics,
  EvaluationConfusion,
  EvaluationReport,
  EvaluationRequestRecord,
  EvaluationTokenUsage,
} from "../contracts/index.ts";
import { EVALUATION_REPORT_SCHEMA } from "../contracts/index.ts";

export const EVALUATION_REPORTS_DIRECTORY = "reports";
export const EVALUATION_STORE_FILENAME = "evaluation.sqlite";
export const EVALUATION_REQUESTS_SUFFIX = ".requests.json";
/** Name of the evaluation directory inside a runtime directory (beside the mission database). */
export const EVALUATION_DIRECTORY_NAME = "evaluation";
export const MAX_REPORT_FILE_BYTES = 64 * 1024 * 1024;

export class EvaluationReportError extends Error {
  readonly code: "invalid-report" | "report-unreadable";

  constructor(code: EvaluationReportError["code"], message: string) {
    super(message);
    this.name = "EvaluationReportError";
    this.code = code;
  }
}

/** Filesystem-safe, time-ordered identifier bound to the dataset content hash. */
export function createEvaluationId(createdAt: string, datasetContentHash: string): string {
  const stamp = createdAt.replace(/[^0-9]/g, "").slice(0, 14);
  const hash = datasetContentHash.replace(/^sha256:/, "").slice(0, 12);
  return `eval-${stamp}-${hash}`;
}

export interface EvaluationRunFiles {
  readonly reportPath: string;
  readonly requestsPath: string;
  /** The report exactly as stored (including the `requests` reference). */
  readonly report: EvaluationReport;
}

export function writeEvaluationRun(
  directory: string,
  run: { readonly report: EvaluationReport; readonly requestRecords: readonly EvaluationRequestRecord[] },
): EvaluationRunFiles {
  const reportsDirectory = join(directory, EVALUATION_REPORTS_DIRECTORY);
  mkdirSync(reportsDirectory, { recursive: true });
  const reportPath = join(reportsDirectory, `${run.report.evaluationId}.json`);
  const requestsPath = join(reportsDirectory, `${run.report.evaluationId}${EVALUATION_REQUESTS_SUFFIX}`);
  const report: EvaluationReport = {
    ...run.report,
    // A file name inside the reports directory, never an absolute path: the pair stays movable.
    requests: { file: `${run.report.evaluationId}${EVALUATION_REQUESTS_SUFFIX}`, count: run.requestRecords.length },
  };
  writeFileSync(requestsPath, JSON.stringify({ evaluationId: run.report.evaluationId, requests: run.requestRecords }, null, 2), {
    flag: "wx",
  });
  writeFileSync(reportPath, JSON.stringify(report, null, 2), { flag: "wx" });
  return { reportPath, requestsPath, report };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Minimal structural validation; the report is data, never instructions. */
export function parseEvaluationReport(value: unknown, source: string): EvaluationReport {
  if (!isRecord(value) || value.schema !== EVALUATION_REPORT_SCHEMA) {
    throw new EvaluationReportError("invalid-report", `${source} is not an Odyssey evaluation report.`);
  }
  if (typeof value.evaluationId !== "string" || !Array.isArray(value.results) || !Array.isArray(value.metrics)) {
    throw new EvaluationReportError("invalid-report", `${source} lacks the evaluation identity, results or metrics.`);
  }
  return value as unknown as EvaluationReport;
}

export function readEvaluationReportFile(path: string): EvaluationReport {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new EvaluationReportError(
      "report-unreadable",
      `${path} could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (text.length > MAX_REPORT_FILE_BYTES) {
    throw new EvaluationReportError("invalid-report", `${path} exceeds the report size bound.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new EvaluationReportError(
      "invalid-report",
      `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseEvaluationReport(parsed, path);
}

export interface EvaluationConditionSummary {
  readonly id: EvaluationConditionId;
  readonly label: string;
  readonly cases: number;
  readonly answered: number;
  readonly undetermined: number;
  readonly rejected: number;
  readonly failed: number;
  readonly unparseable: number;
  readonly completionRate: number;
  readonly labelAccuracy: number | null;
  readonly confusion: EvaluationConfusion;
  readonly precision: number | null;
  readonly recall: number | null;
  readonly f1: number | null;
  readonly specificity: number | null;
  readonly citedEvidence: number;
  readonly validEvidence: number;
  readonly evidenceAttributionRate: number | null;
  readonly determinateDecisions: number;
  readonly unsupportedConclusions: number;
  readonly unsupportedConclusionRate: number | null;
  readonly salReviews: Readonly<Record<string, number>> | null;
  readonly tokens: EvaluationTokenUsage;
  readonly durationMsTotal: number;
  readonly durationMsMean: number | null;
}

export interface EvaluationReportSummary {
  readonly evaluationId: string;
  readonly createdAt: string;
  readonly odysseyVersion: string;
  readonly synthetic: boolean;
  readonly datasetId: string;
  readonly datasetVersion: string;
  readonly datasetTitle: string;
  readonly datasetCaseCount: number;
  readonly modelIdentity: string | null;
  readonly split: string;
  readonly repeats: number;
  /** Context profile ids applied to HAL and SAL during the run ("legacy" when none was configured). */
  readonly contextProfiles: { readonly hal: string; readonly sal: string };
  readonly knowledge: readonly { readonly extensionId: string; readonly version: string }[];
  readonly participation?: EvaluationReport["participation"];
  /** Reasoning components that the run's conditions actually exercised. */
  readonly components: {
    readonly reviewedKnowledge: boolean;
    readonly deterministicCalculations: boolean;
    readonly salReview: boolean;
  };
  readonly conditions: readonly EvaluationConditionSummary[];
  readonly notes: readonly string[];
  /** File name inside the reports directory (never an absolute path). */
  readonly file: string;
}

function conditionSummary(metrics: EvaluationConditionMetrics): EvaluationConditionSummary {
  return {
    id: metrics.condition,
    label: metrics.label,
    cases: metrics.cases,
    answered: metrics.answered,
    undetermined: metrics.undetermined,
    rejected: metrics.rejected,
    failed: metrics.failed,
    unparseable: metrics.unparseable,
    completionRate: metrics.completionRate,
    labelAccuracy: metrics.labelAccuracy,
    confusion: { ...metrics.confusion },
    precision: metrics.precision,
    recall: metrics.recall,
    f1: metrics.f1,
    specificity: metrics.specificity,
    citedEvidence: metrics.citedEvidence,
    validEvidence: metrics.validEvidence,
    evidenceAttributionRate: metrics.evidenceAttributionRate,
    determinateDecisions: metrics.determinateDecisions,
    unsupportedConclusions: metrics.unsupportedConclusions,
    unsupportedConclusionRate: metrics.unsupportedConclusionRate,
    salReviews: metrics.salReviews === null ? null : { ...metrics.salReviews },
    tokens: { ...metrics.tokens },
    durationMsTotal: metrics.durationMsTotal,
    durationMsMean: metrics.durationMsMean,
  };
}

function profileLabel(configuration: EvaluationReport["contextConfiguration"], consumer: "hal" | "sal"): string {
  const selected = configuration?.[consumer];
  return selected === undefined || selected === null ? "legacy" : selected.profile;
}

export function summarizeEvaluationReport(report: EvaluationReport, file: string): EvaluationReportSummary {
  return {
    evaluationId: report.evaluationId,
    createdAt: report.createdAt,
    odysseyVersion: report.odysseyVersion,
    synthetic: report.synthetic,
    datasetId: report.dataset.datasetId,
    datasetVersion: report.dataset.version,
    // Reports written before the title was part of the dataset identity carry no title; the id is always present.
    datasetTitle: typeof report.dataset.title === "string" && report.dataset.title.trim() !== "" ? report.dataset.title : report.dataset.datasetId,
    datasetCaseCount: report.dataset.caseCount,
    modelIdentity: report.model === null ? null : `${report.model.adapterId} · ${report.model.modelIdentity}`,
    split: report.split,
    repeats: report.repeats,
    contextProfiles: {
      hal: profileLabel(report.contextConfiguration, "hal"),
      sal: profileLabel(report.contextConfiguration, "sal"),
    },
    knowledge: report.knowledge.map((entry) => ({ extensionId: entry.extensionId, version: entry.version })),
    ...(report.participation ? { participation: report.participation } : {}),
    components: report.participation ? {
      reviewedKnowledge: report.participation.references > 0,
      deterministicCalculations: report.participation.calculations > 0,
      salReview: report.participation.sal > 0,
    } : {
      reviewedKnowledge:
        (report.exercised?.knowledgeExtensions ?? 0) > 0 && report.conditions.some((condition) => condition.usesReviewedKnowledge),
      deterministicCalculations: (report.exercised?.declaredCalculationCases ?? 0) > 0,
      salReview: (report.exercised?.salCriticConfigured ?? false) && report.conditions.some((condition) => condition.usesSalReview),
    },
    conditions: report.metrics.map(conditionSummary),
    notes: [...report.notes],
    file,
  };
}

export interface EvaluationReportListing {
  readonly directory: string;
  readonly present: boolean;
  readonly reports: readonly EvaluationReportSummary[];
  readonly errors: readonly string[];
}

/** Lists report summaries newest first. Never throws: unreadable files become error entries. */
export function listEvaluationReports(directory: string): EvaluationReportListing {
  if (!existsSync(directory)) {
    return { directory, present: false, reports: [], errors: [] };
  }
  const entries = readdirSync(directory).filter((name) => name.endsWith(".json") && !name.endsWith(EVALUATION_REQUESTS_SUFFIX));
  const reports: EvaluationReportSummary[] = [];
  const errors: string[] = [];
  for (const name of entries.sort()) {
    const path = join(directory, name);
    try {
      reports.push(summarizeEvaluationReport(readEvaluationReportFile(path), name));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  reports.sort((left, right) => (left.createdAt < right.createdAt ? 1 : left.createdAt > right.createdAt ? -1 : 0));
  return { directory, present: true, reports, errors };
}
