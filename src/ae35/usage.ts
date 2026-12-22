import type {
  ConversationId,
  IsoTimestamp,
  MissionId,
  ProviderCallTelemetry,
  ProviderTokenUsage,
  RunId,
  UsageRecord,
} from "../contracts/index.ts";
import { deriveStableId } from "../contracts/index.ts";
import { AE35_ESTIMATOR_METHOD } from "./estimator.ts";

export interface RawProviderUsageInput {
  readonly input?: number | null;
  readonly uncachedInput?: number | null;
  readonly cacheRead?: number | null;
  readonly cacheWrite?: number | null;
  readonly output?: number | null;
  readonly reasoning?: number | null;
  readonly overlapSemantics: string;
}

export interface AggregatedUsageSummary {
  readonly operationCount: number;
  readonly totalEstimatedInputUnits: number;
  readonly totalEstimatedOutputUnits: number | null;
  readonly providerReportedOperations: number;
  /** Exact total across all operations; null if any operation reported partial usage or omitted provider input tokens. */
  readonly totalProviderInputTokens: number | null;
  /** Exact total across all operations; null if any operation reported partial usage or omitted provider output tokens. */
  readonly totalProviderOutputTokens: number | null;
  /** Sum across operations that reported provider input tokens; null if none reported. */
  readonly reportedProviderInputTokens: number | null;
  readonly reportedProviderUncachedInputTokens: number | null;
  readonly reportedProviderCacheReadTokens: number | null;
  readonly reportedProviderCacheWriteTokens: number | null;
  readonly reportedProviderOutputTokens: number | null;
  readonly reportedProviderReasoningTokens: number | null;
  readonly providerOperationsCount: number;
  readonly unreportedProviderOperationsCount: number;
  readonly totalProviderRequests: number;
  readonly totalProviderLatencyMs: number | null;
  readonly overlapSemanticsSeen: readonly string[];
  readonly estimatorIds: readonly string[];
}

export const UNKNOWN_PROVIDER_OVERLAP_SEMANTICS =
  "unknown-no-provider-tokens-reported" as const;

export const OPENAI_OVERLAP_SEMANTICS =
  "openai: input includes cacheRead; output includes reasoning" as const;

export const ANTHROPIC_OVERLAP_SEMANTICS =
  "anthropic: input = uncachedInput + cacheRead + cacheWrite; output is completion tokens" as const;

export function createUnknownProviderUsage(): ProviderTokenUsage {
  return {
    input: null,
    uncachedInput: null,
    cacheRead: null,
    cacheWrite: null,
    output: null,
    reasoning: null,
    overlapSemantics: UNKNOWN_PROVIDER_OVERLAP_SEMANTICS,
  };
}

/**
 * Normalize provider-reported usage while preserving unknown (null) fields
 * and retaining overlap semantics explicitly.
 */
export function normalizeProviderUsage(
  raw: RawProviderUsageInput | null,
): ProviderTokenUsage {
  if (raw === null) {
    return createUnknownProviderUsage();
  }
  return {
    input: raw.input ?? null,
    uncachedInput: raw.uncachedInput ?? null,
    cacheRead: raw.cacheRead ?? null,
    cacheWrite: raw.cacheWrite ?? null,
    output: raw.output ?? null,
    reasoning: raw.reasoning ?? null,
    overlapSemantics: raw.overlapSemantics,
  };
}

export function createUsageRecord(input: {
  readonly missionId: MissionId;
  readonly runId: RunId | null;
  readonly conversationId?: ConversationId | null;
  readonly operation: string;
  readonly rawSource: string;
  readonly adapterId: string;
  readonly modelIdentity: string | null;
  readonly syntheticMock: boolean;
  readonly estimatorId?: string | null;
  readonly estimatedInputUnits: number | null;
  readonly estimatedOutputUnits: number | null;
  readonly providerUsage?: RawProviderUsageInput | null;
  readonly telemetry?: ProviderCallTelemetry | null;
  readonly recordedAt: IsoTimestamp;
  readonly sequenceKey?: string;
}): UsageRecord {
  const conversationId = input.conversationId ?? null;
  const scopePart = input.runId ?? `conv:${conversationId ?? "none"}`;
  const usageId = deriveStableId("usg", [
    input.missionId,
    scopePart,
    input.operation,
    input.adapterId,
    input.recordedAt,
    input.sequenceKey ?? String(input.estimatedInputUnits ?? "null"),
  ]);
  return {
    usageId,
    missionId: input.missionId,
    runId: input.runId,
    conversationId,
    operation: input.operation,
    rawSource: input.rawSource,
    adapterId: input.adapterId,
    modelIdentity: input.modelIdentity,
    syntheticMock: input.syntheticMock,
    estimatorId:
      input.estimatorId === undefined ? AE35_ESTIMATOR_METHOD : input.estimatorId,
    estimatedInputUnits: input.estimatedInputUnits,
    estimatedOutputUnits: input.estimatedOutputUnits,
    providerTokens: normalizeProviderUsage(input.providerUsage ?? null),
    telemetry: input.telemetry ?? null,
    recordedAt: input.recordedAt,
  };
}

function hasAnyProviderTokens(tokens: ProviderTokenUsage): boolean {
  return (
    tokens.input !== null ||
    tokens.uncachedInput !== null ||
    tokens.cacheRead !== null ||
    tokens.cacheWrite !== null ||
    tokens.output !== null ||
    tokens.reasoning !== null
  );
}

function isLocalCompileOperation(operation: string): boolean {
  return operation === "context.compile" || operation.startsWith("ae35.") || operation === "reasoning.investigation" || operation === "reasoning.capability-status";
}

/**
 * Aggregate mission, run, or conversation consumption across all recorded operations.
 * Preserves unknown (null) provider totals rather than coercing unknown to 0.
 *
 * Local AE-35 context-compilation records (`context.compile`, `ae35.*`) never
 * invoke a model provider, so they do not invalidate exact provider token totals
 * when all actual model/HAL operations reported tokens, and their context-size
 * estimate is not double-counted on top of `hal.*` model invocation estimates.
 */
export function aggregateUsageRecords(
  records: readonly UsageRecord[],
): AggregatedUsageSummary {
  let allEstimatedInputUnits = 0;
  let modelEstimatedInputUnits = 0;
  let modelOperationsCount = 0;
  let hasOutputEstimate = false;
  let totalEstimatedOutputUnits = 0;
  let providerReportedOperations = 0;
  let allModelInputKnown = true;
  let allModelOutputKnown = true;
  let totalProviderInputTokens = 0;
  let totalProviderOutputTokens = 0;

  let hasReportedInput = false;
  let reportedProviderInputTokens = 0;
  let hasReportedUncached = false;
  let reportedProviderUncachedInputTokens = 0;
  let hasReportedCacheRead = false;
  let reportedProviderCacheReadTokens = 0;
  let hasReportedCacheWrite = false;
  let reportedProviderCacheWriteTokens = 0;
  let hasReportedOutput = false;
  let reportedProviderOutputTokens = 0;
  let hasReportedReasoning = false;
  let reportedProviderReasoningTokens = 0;

  let providerOperationsCount = 0;
  let unreportedProviderOperationsCount = 0;
  let totalProviderRequests = 0;
  let hasLatency = false;
  let totalProviderLatencyMs = 0;

  const overlapSemanticsSeen = new Set<string>();
  const estimatorIds = new Set<string>();

  for (const record of records) {
    const isCompileOp = isLocalCompileOperation(record.operation);
    const isModelOp = !isCompileOp;
    // SAL review calls are model operations too; they are measured separately from HAL's.
    const isProviderOperation = (record.operation.startsWith("hal.") || record.operation.startsWith("sal.")) && !record.syntheticMock;

    if (record.estimatedInputUnits !== null) {
      allEstimatedInputUnits += record.estimatedInputUnits;
      if (isModelOp) {
        modelEstimatedInputUnits += record.estimatedInputUnits;
      }
    }
    if (isModelOp) {
      modelOperationsCount += 1;
    }
    if (record.estimatedOutputUnits !== null) {
      hasOutputEstimate = true;
      totalEstimatedOutputUnits += record.estimatedOutputUnits;
    }
    if (record.estimatorId !== null) {
      estimatorIds.add(record.estimatorId);
    }

    if (isProviderOperation) {
      providerOperationsCount += 1;
    }

    if (record.telemetry) {
      if (record.telemetry.usagePartial) {
        allModelInputKnown = false;
        allModelOutputKnown = false;
      }
      totalProviderRequests += record.telemetry.requestCount;
      if (record.telemetry.latencyMs !== null) {
        hasLatency = true;
        totalProviderLatencyMs += record.telemetry.latencyMs;
      }
    }

    const pt = record.providerTokens;
    if (hasAnyProviderTokens(pt)) {
      providerReportedOperations += 1;
      if (pt.overlapSemantics !== UNKNOWN_PROVIDER_OVERLAP_SEMANTICS) {
        overlapSemanticsSeen.add(pt.overlapSemantics);
      }
      if (pt.input !== null) {
        totalProviderInputTokens += pt.input;
        hasReportedInput = true;
        reportedProviderInputTokens += pt.input;
      } else {
        allModelInputKnown = false;
      }
      if (pt.uncachedInput !== null) {
        hasReportedUncached = true;
        reportedProviderUncachedInputTokens += pt.uncachedInput;
      }
      if (pt.cacheRead !== null) {
        hasReportedCacheRead = true;
        reportedProviderCacheReadTokens += pt.cacheRead;
      }
      if (pt.cacheWrite !== null) {
        hasReportedCacheWrite = true;
        reportedProviderCacheWriteTokens += pt.cacheWrite;
      }
      if (pt.output !== null) {
        totalProviderOutputTokens += pt.output;
        hasReportedOutput = true;
        reportedProviderOutputTokens += pt.output;
      } else {
        allModelOutputKnown = false;
      }
      if (pt.reasoning !== null) {
        hasReportedReasoning = true;
        reportedProviderReasoningTokens += pt.reasoning;
      }
    } else if (isModelOp) {
      allModelInputKnown = false;
      allModelOutputKnown = false;
      if (isProviderOperation) {
        unreportedProviderOperationsCount += 1;
      }
    }
  }

  return {
    operationCount: records.length,
    totalEstimatedInputUnits:
      modelOperationsCount > 0 ? modelEstimatedInputUnits : allEstimatedInputUnits,
    totalEstimatedOutputUnits: hasOutputEstimate ? totalEstimatedOutputUnits : null,
    providerReportedOperations,
    totalProviderInputTokens:
      providerReportedOperations > 0 && allModelInputKnown
        ? totalProviderInputTokens
        : null,
    totalProviderOutputTokens:
      providerReportedOperations > 0 && allModelOutputKnown
        ? totalProviderOutputTokens
        : null,
    reportedProviderInputTokens: hasReportedInput ? reportedProviderInputTokens : null,
    reportedProviderUncachedInputTokens: hasReportedUncached
      ? reportedProviderUncachedInputTokens
      : null,
    reportedProviderCacheReadTokens: hasReportedCacheRead
      ? reportedProviderCacheReadTokens
      : null,
    reportedProviderCacheWriteTokens: hasReportedCacheWrite
      ? reportedProviderCacheWriteTokens
      : null,
    reportedProviderOutputTokens: hasReportedOutput ? reportedProviderOutputTokens : null,
    reportedProviderReasoningTokens: hasReportedReasoning
      ? reportedProviderReasoningTokens
      : null,
    providerOperationsCount,
    unreportedProviderOperationsCount,
    totalProviderRequests,
    totalProviderLatencyMs: hasLatency ? totalProviderLatencyMs : null,
    overlapSemanticsSeen: [...overlapSemanticsSeen].sort(),
    estimatorIds: [...estimatorIds].sort(),
  };
}
