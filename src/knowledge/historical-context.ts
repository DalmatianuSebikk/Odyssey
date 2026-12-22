/**
 * Bounded historical investigative context (M3.2B-3).
 *
 * Summarises what EARLIER runs of the SAME mission recorded in MONOLITH:
 * hypotheses, assessment revisions, hypothesis relationships, predictions and
 * verified outcomes. The result is interpretation with its original attribution.
 * It is never current evidence, never ground truth and never an instruction.
 *
 * Guards:
 *  - mission isolation: only records of the given mission are read;
 *  - the in-flight run is not history: its own records are never summarised;
 *  - outcome leakage: verified outcomes whose target carries the question
 *    currently being assessed are withheld and recorded as excluded, whatever
 *    domain label the operator session gave the target (operator sessions may
 *    label targets "operator-knowledge"), so a prospective evaluation cannot
 *    read its label; outcomes whose target cannot be resolved are withheld too;
 *  - verification recorded as operator-declared stays labelled as such, and
 *    disputed or unresolved outcomes are passed through unchanged.
 *
 * Retrieval is bounded, deterministic and scoped to one mission. It is not
 * statistical learning and produces no parameter or probability.
 */

import type {
  AssessmentRevisionRecord,
  FoundationalReasoningRecord,
  HistoricalContextExcludedRecord,
  HistoricalContextInput,
  HistoricalContextUnit,
  HypothesisRecord,
  KnowledgeLedgerRecord,
  MissionId,
  ObservationAttribution,
  RunId,
  VerifiedOutcomeRecord,
} from "../contracts/index.ts";
import { getKnowledgeRecordId, resolveEffectiveOutcome } from "../contracts/index.ts";

export const HISTORICAL_CONTEXT_METHOD = "odyssey-historical-context-same-mission-v1";

/** Records offered per compilation, most relevant first. */
export const MAX_HISTORICAL_RECORDS = 24;
/** Longest text field carried per record; longer text is cut and flagged, never silently. */
export const MAX_HISTORICAL_TEXT_CHARS = 600;

export const HISTORICAL_CONTEXT_LIMITATIONS: readonly string[] = [
  "Historical context summarises records of earlier runs of this mission only; no cross-mission retrieval exists.",
  "Operator annotations are not yet a persisted record type, so none can be included.",
  "Historical retrieval is not statistical learning: nothing here calibrates or trains any model.",
];

export interface HistoricalContextSources {
  /** Reasoning records of the mission (hypotheses and assessment revisions are used). */
  readonly reasoningRecords: readonly FoundationalReasoningRecord[];
  /** Knowledge ledger records of the mission (targets, predictions, outcomes, relationships). */
  readonly knowledgeRecords: readonly KnowledgeLedgerRecord[];
}

function clip(text: string): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= MAX_HISTORICAL_TEXT_CHARS) return { text, truncated: false };
  // Reserve the marker itself and avoid splitting a UTF-16 surrogate pair.
  const prefix = text.slice(0, MAX_HISTORICAL_TEXT_CHARS - 1).replace(/[\uD800-\uDBFF]$/, "");
  return { text: `${prefix}…`, truncated: true };
}

/** Bound summary fields recursively, including correction reasons and prediction provenance. */
function boundedSummary(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const summary: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (typeof field === "string") {
      const clipped = clip(field);
      summary[key] = clipped.text;
      if (clipped.truncated || ["statement", "rationale", "verificationMethod", "notes", "reason"].includes(key)) {
        summary[`${key}Truncated`] = clipped.truncated;
      }
    } else if (Array.isArray(field)) {
      let truncated = false;
      summary[key] = field.map((item) => {
        if (typeof item !== "string") return boundedSummary(item);
        const clipped = clip(item);
        truncated ||= clipped.truncated;
        return clipped.text;
      });
      if (truncated || key === "limitations" || key === "assumptions") summary[`${key}Truncated`] = truncated;
    } else {
      summary[key] = boundedSummary(field);
    }
  }
  return summary;
}

/** Short, human-readable label preserving who or what produced a record. */
export function attributionLabel(attribution: ObservationAttribution): string {
  switch (attribution.sourceKind) {
    case "deterministic":
      return `deterministic:${attribution.producerId}@${attribution.algorithmId}@${attribution.algorithmVersion}`;
    case "operator":
      return `operator:${attribution.operatorId}:${attribution.verificationStatus}`;
    case "model-generated":
      return `model-generated:${attribution.role}:${attribution.adapterId}:${
        attribution.modelIdentity ?? "unknown-model"
      }${attribution.syntheticMock ? ":synthetic-mock" : ""}`;
  }
}

function hypothesisUnit(record: HypothesisRecord): HistoricalContextUnit {
  return {
    recordId: record.hypothesisId,
    recordKind: record.kind,
    runId: record.runId,
    domainId: record.domainId,
    questionId: record.questionId,
    recordedAt: record.createdAt,
    attribution: attributionLabel(record.attribution),
    summary: {
      statement: record.statement,
      domainLabel: record.domainLabel,
      status: record.status,
      evidenceState: record.evidenceState,
      evidenceRefs: record.evidenceRefs.length,
      gaps: record.gaps.length,
      limitations: record.limitations,
    },
  };
}

function revisionUnit(record: AssessmentRevisionRecord): HistoricalContextUnit {
  return {
    recordId: record.revisionId,
    recordKind: record.kind,
    runId: record.runId,
    domainId: record.domainId,
    questionId: record.questionId,
    recordedAt: record.recordedAt,
    attribution: attributionLabel(record.attribution),
    summary: {
      hypothesisId: record.hypothesisId,
      revisionNumber: record.revisionNumber,
      previousRevisionId: record.previousRevisionId,
      ...(record.lifecycle !== undefined ? { lifecycle: record.lifecycle } : {}),
      certainty: record.certainty,
      evidenceState: record.evidenceState,
      missingPrerequisites: record.missingPrerequisites.length,
      gaps: record.gaps.length,
      rationale: record.rationale,
      limitations: record.limitations,
    },
  };
}

/** Ledger records other than targets (definitions, not interpretations). */
function ledgerUnit(record: KnowledgeLedgerRecord): HistoricalContextUnit | null {
  if (record.kind === "prediction-target") return null;
  const base = {
    recordId: getKnowledgeRecordId(record),
    recordKind: record.kind,
    runId: record.runId,
    domainId: record.domainId,
    recordedAt: record.recordedAt,
  };
  if (record.kind === "hypothesis-relationship") {
    return {
      ...base,
      questionId: null,
      attribution: attributionLabel(record.attribution),
      summary: {
        fromHypothesisId: record.fromHypothesisId,
        toHypothesisId: record.toHypothesisId,
        relation: record.relation,
        rationale: record.rationale,
      },
    };
  }
  if (record.kind === "prediction-record") {
    // A prediction has no attribution object: its provenance is its calculation mode and algorithm or model version.
    const origin =
      record.algorithm !== null
        ? `${record.algorithm.algorithmId}@${record.algorithm.version}`
        : record.modelVersion === null
          ? "unspecified-model"
          : `${record.modelVersion.modelId}@${record.modelVersion.version}`;
    return {
      ...base,
      questionId: null,
      attribution: `prediction:${record.calculationMode}:${origin}`,
      summary: {
        targetId: record.targetId,
        hypothesisId: record.hypothesisId,
        assessmentRevisionId: record.assessmentRevisionId,
        calculationMode: record.calculationMode,
        algorithm: record.algorithm,
        modelVersion: record.modelVersion,
        uncertainty: record.uncertainty,
        temporalIntegrity: record.temporalIntegrity,
        assumptions: record.assumptions,
        interpretation:
          record.calculationMode === "experimental"
            ? "Experimental estimate: not an empirical probability."
            : "Estimate from an empirically evaluated calculation; still a prediction, not an outcome.",
      },
    };
  }
  // Only reached for outcomes whose target is NOT the assessed question (see buildHistoricalContext).
  return {
    ...base,
    questionId: null,
    attribution: `outcome:${record.verificationKind}:${record.verifiedBy}`,
    summary: {
      targetId: record.targetId,
      outcomeStatus: record.outcomeStatus,
      verificationKind: record.verificationKind,
      verificationSource: record.verificationSource,
      verificationMethod: record.verificationMethod,
      verifiedBy: record.verifiedBy,
      observedAt: record.observedAt,
      notes: record.notes,
      limitations: record.limitations,
      correction: record.correction,
      interpretation:
        record.verificationKind === "operator-declared"
          ? "Operator-declared verification: not independently established ground truth."
          : record.outcomeStatus === "invalidated"
            ? "Invalidated outcome: no label was established."
            : record.outcomeStatus === "disputed" || record.outcomeStatus === "unresolved"
              ? "Disputed or unresolved outcome: no label was established."
              : "Independently established verification for its target; still not evidence about the current run.",
    },
  };
}

/**
 * Build the bounded historical context for one compilation. Pure: reads the
 * supplied mission-scoped records and writes nothing.
 */
export function buildHistoricalContext(params: {
  readonly missionId: MissionId;
  readonly currentRunId: RunId;
  readonly domainId: string;
  readonly questionId: string;
  readonly sources: HistoricalContextSources;
  readonly maxRecords?: number;
  readonly newestFirst?: boolean;
}): HistoricalContextInput {
  const maxRecords = params.maxRecords ?? MAX_HISTORICAL_RECORDS;
  const { missionId, currentRunId } = params;
  const excluded: HistoricalContextExcludedRecord[] = [];

  // Resolve each mission-local chain before removing the current run or applying either
  // budget. An in-flight correction must not make its predecessor current again.
  const targetScope = new Map<string, string>();
  const outcomes = new Map<string, VerifiedOutcomeRecord[]>();
  for (const record of params.sources.knowledgeRecords) {
    if (record.missionId !== missionId) continue;
    if (record.kind === "prediction-target") targetScope.set(record.targetId, record.questionId);
    if (record.kind === "verified-outcome") {
      const group = outcomes.get(record.targetId) ?? [];
      group.push(record);
      outcomes.set(record.targetId, group);
    }
  }
  const heads = new Map<string, VerifiedOutcomeRecord | null>();
  for (const [targetId, records] of outcomes) {
    heads.set(targetId, resolveEffectiveOutcome(records, targetId).outcome);
  }

  // Same question first (whatever label the recording session used), then same domain, then the rest.
  const relevance = (unit: HistoricalContextUnit): number => {
    if (unit.questionId === params.questionId) return 0;
    if (unit.domainId === params.domainId) return 1;
    return 2;
  };
  const candidates: { readonly unit: HistoricalContextUnit; readonly order: number }[] = [];
  for (const record of params.sources.reasoningRecords) {
    if (record.missionId !== missionId || record.runId === currentRunId) continue;
    const built =
      record.kind === "hypothesis"
        ? hypothesisUnit(record)
        : record.kind === "assessment-revision"
          ? revisionUnit(record)
          : null;
    if (built !== null) candidates.push({ unit: built, order: relevance(built) });
  }
  for (const record of params.sources.knowledgeRecords) {
    if (record.missionId !== missionId || record.runId === currentRunId) continue;
    if (record.kind === "verified-outcome") {
      const scope = targetScope.get(record.targetId);
      // Conservative: the target's question id alone withholds the outcome, because operator
      // sessions are free to label the target with a non-analytical domain id. Over-withholding
      // on a question-id collision between domains only loses an interpretation, never a label.
      const assessesCurrentQuestion = scope === undefined || scope === params.questionId;
      if (assessesCurrentQuestion) {
        excluded.push({
          recordId: getKnowledgeRecordId(record),
          recordKind: record.kind,
          reason: scope === undefined ? "outcome-target-unresolved-withheld" : "outcome-of-assessed-question-withheld",
        });
        continue;
      }
      const head = heads.get(record.targetId);
      if (head !== record) {
        excluded.push({
          recordId: record.outcomeId,
          recordKind: record.kind,
          reason: head === null ? "outcome-no-unique-head-withheld" : "outcome-superseded-withheld",
        });
        continue;
      }
    }
    const built = ledgerUnit(record);
    if (built !== null) candidates.push({ unit: built, order: relevance(built) });
  }

  // Legacy replay keeps oldest first. Current mission recall prefers recent items within each tier.
  const ordered = [...candidates].sort(
    (left, right) =>
      left.order - right.order ||
      (params.newestFirst ? -1 : 1) * left.unit.recordedAt.localeCompare(right.unit.recordedAt) ||
      left.unit.recordId.localeCompare(right.unit.recordId),
  );

  return {
    entries: ordered.slice(0, maxRecords).map(({ unit }) => {
      const attribution = clip(unit.attribution);
      return {
        ...unit,
        attribution: attribution.text,
        ...(attribution.truncated ? { attributionTruncated: true } : {}),
        summary: boundedSummary(unit.summary),
      };
    }),
    excluded,
    method: HISTORICAL_CONTEXT_METHOD,
    limitations: [
      ...HISTORICAL_CONTEXT_LIMITATIONS,
      ...(ordered.length > maxRecords
        ? [`${ordered.length - maxRecords} less relevant historical record(s) not offered because of the ${maxRecords}-record bound.`]
        : []),
    ],
  };
}
