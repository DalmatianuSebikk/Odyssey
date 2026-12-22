import { deriveStableId, type AuditRecord, type MissionId, type RunId, type IsoTimestamp,
  type ContextReasoningSelection, type ContextKnowledgeSelection, type ContextHistoricalSelection, type ContextDependencySummarySelection } from "../contracts/index.ts";

/**
 * Runtime connectivity record (M3.2B-2). States what a model consumer's serialized request
 * carried: the compiled selections, by identifier, and how the provider answered. It reuses
 * the audit log plus the persisted context selection instead of a parallel event system, and
 * it records inclusion in a request only; it never claims that a model reasoned about an item.
 */
export function contextParticipationAudit(input: {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly consumer: "hal" | "sal";
  readonly snapshotId: string;
  readonly reasoningSelection: ContextReasoningSelection | null;
  readonly knowledgeSelection: ContextKnowledgeSelection | null;
  readonly providerOutcome: string;
  /** M3.2B-3: bounded historical context selection (same mission), when offered. */
  readonly historicalSelection?: ContextHistoricalSelection | null;
  /** M3.2B-3: evidence dependency summary selection, when offered. */
  readonly dependencySummary?: ContextDependencySummarySelection | null;
  /** M3.2B-3: context profile in effect for this consumer (legacy when none). */
  readonly contextProfile?: string | null;
  /**
   * M3.2B-3: the parsed model output of this consumer, when the provider answered. Only the
   * verbatim mention of a supplied identifier is recorded; a mention never proves that the
   * item was read, used or correctly interpreted, and no hidden reasoning is observed.
   */
  readonly modelOutput?: unknown;
  readonly recordedAt: IsoTimestamp;
}): AuditRecord {
  const action = `context-participation:${input.consumer}`;
  const reasoningIncluded = input.reasoningSelection?.included ?? [];
  const reasoningOmitted = input.reasoningSelection?.omitted ?? [];
  const knowledgeIncluded = input.knowledgeSelection?.included ?? [];
  const knowledgeOmitted = input.knowledgeSelection?.omitted ?? [];
  const historical = input.historicalSelection ?? null;
  const dependencies = input.dependencySummary ?? null;
  const sectionIds = knowledgeIncluded
    .filter((item) => item.unit === "section" || item.unit === "section-part")
    .map((item) => item.sectionId ?? item.referenceId);
  const outputText = input.modelOutput === undefined ? null : JSON.stringify(input.modelOutput);
  const reasoningReferenced = outputText === null ? [] : reasoningIncluded.filter((item) => outputText.includes(item.resultId)).map((item) => item.resultId);
  const knowledgeReferenced = outputText === null ? [] : [...new Set(
    knowledgeIncluded.filter(item => outputText.includes(item.referenceId)).map(item => item.referenceId),
  )];
  const referenced = outputText !== null;
  return {
    auditId: deriveStableId("aud", [
      input.missionId,
      input.runId,
      "validation",
      action,
      "allow",
      "context-participation-recorded",
      input.recordedAt,
    ]) as AuditRecord["auditId"],
    missionId: input.missionId,
    runId: input.runId,
    category: "validation",
    action,
    decision: "allow",
    reasonCode: "context-participation-recorded",
    reason:
      `Serialized ${input.consumer.toUpperCase()} request for run "${input.runId}" carried ` +
      `${reasoningIncluded.length} deterministic result(s), ${knowledgeIncluded.length} ` +
      `reference unit(s) (${sectionIds.length} section(s))` +
      (historical !== null ? ` and ${historical.included.length} historical record(s)` : "") +
      (dependencies !== null ? ` and a dependency summary (included: ${dependencies.included})` : "") +
      `; ${reasoningOmitted.length} result(s) and ${knowledgeOmitted.length} ` +
      `reference unit(s) were omitted by context selection. Inclusion does not prove model use.` +
      (referenced
        ? ` The model output mentions ${reasoningReferenced.length} supplied result id(s) and ${knowledgeReferenced.length} reference id(s) verbatim; a mention is not evidence of correct interpretation.`
        : ""),
    decidedAt: input.recordedAt,
    metadata: {
      consumer: input.consumer,
      snapshotId: input.snapshotId,
      contextProfile: input.contextProfile ?? "legacy",
      reasoningIncluded: reasoningIncluded.length,
      reasoningOmitted: reasoningOmitted.length,
      reasoningAvailable: input.reasoningSelection?.availableCount ?? 0,
      reasoningIncludedIds: reasoningIncluded.map((item) => item.resultId).join(","),
      reasoningReferenced: reasoningReferenced.length,
      reasoningReferencedIds: reasoningReferenced.join(","),
      knowledgeIncluded: knowledgeIncluded.length,
      knowledgeOmitted: knowledgeOmitted.length,
      knowledgeConfigured: input.knowledgeSelection !== null,
      knowledgeMethod: input.knowledgeSelection?.method ?? "none",
      knowledgeIncludedIds: knowledgeIncluded.map((item) => item.referenceId).join(","),
      knowledgeSectionIds: sectionIds.join(","),
      knowledgeReferenced: knowledgeReferenced.length,
      knowledgeReferencedIds: knowledgeReferenced.join(","),
      ...(historical !== null
        ? {
            historicalIncluded: historical.included.length,
            historicalOmitted: historical.omitted.length,
            historicalExcluded: historical.excludedOutcomeCount,
          }
        : {}),
      ...(dependencies !== null
        ? {
            dependencySummaryIncluded: dependencies.included,
            dependencySummaryTruncated: dependencies.truncated,
          }
        : {}),
      providerOutcome: input.providerOutcome,
    },
  };
}
