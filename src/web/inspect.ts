/**
 * ODYSSEY local web workspace — read-model builders for system inspection,
 * telemetry, evidence browsing, investigation views and operational logs.
 *
 * Pure read-only aggregation over MONOLITH, DISCOVERY and live runtime state.
 * Never fabricates unavailable metrics, never exposes secrets or cross-mission
 * content when a mission filter is applied.
 */

import { M0_DEFAULT_LIMITS } from "../chandra/index.ts";
import {
  summarizeSalQueueItems,
  type AuditRecord,
  type ContextLimits,
  type ContextProvenanceRecord,
  type MissionId,
  type RunCheckpoint,
  type SalQueueItemRecord,
  type SalReviewRecord,
  type UsageRecord,
} from "../contracts/index.ts";
import type { StaticDomainRegistry } from "../discovery/index.ts";
import type { DiscoveredOperationalMcp } from "../mcp/operational-registry.ts";
import type { MonolithStore, RunInspectionView } from "../monolith/index.ts";
import { buildMissionGraph, buildRunSummary, summaryInputFromInspection } from "../views/index.ts";

export interface RuntimeActivitySnapshot {
  readonly activeGenerations: readonly {
    readonly requestId: string;
    readonly missionId: string;
    readonly conversationId: string | null;
    readonly model: string | null;
    readonly startedAt: string;
    readonly elapsedMs: number;
  }[];
  readonly lastGeneration: {
    readonly model: string | null;
    readonly durationMs: number;
    readonly ttftMs: number | null;
    readonly finishedAt: string;
    readonly streamed: boolean;
    readonly cancelled: boolean;
  } | null;
  readonly lastError: {
    readonly code: string;
    readonly message: string;
    readonly component: string;
    readonly missionId: string | null;
    readonly timestamp: string;
  } | null;
}

export interface RuntimeProbeSummary {
  readonly salContextWindowTokens?: number | null | undefined;
  readonly providerLimits?: Readonly<Record<"hal" | "sal", number | null>>;
  readonly halModel: string | null;
  readonly halIsMock: boolean;
  readonly salAvailable: boolean;
  readonly salModel?: string | null;
  readonly salProvider?: string | null;
  readonly salSharedWithHal?: boolean;
  readonly halProvider: string | null;
  readonly halProfileName: string | null;
  readonly halProtocol: string | null;
  readonly halEndpointHost: string | null;
  readonly halCredentialEnvVar: string | null;
  readonly halCredentialConfigured: boolean | null;
  /** Window declared by the active provider profile (M3.2B-3); null when unknown or mock. */
  readonly halContextWindowTokens?: number | null;
  readonly allowedCapabilities: readonly string[];
}

export interface SystemInspectionInput {
  readonly store: MonolithStore;
  readonly registry: StaticDomainRegistry;
  readonly allowedFixtureRoots: readonly string[];
  readonly limits: ContextLimits | null;
  readonly defaultSal: boolean;
  readonly probe: RuntimeProbeSummary;
  readonly activity: RuntimeActivitySnapshot;
  readonly focusMissionId: string | null;
  readonly dbPath: string | null;
  readonly operationalMcp?: readonly DiscoveredOperationalMcp[];
}

export type ComponentStatusValue =
  | "ready"
  | "active"
  | "standby"
  | "unavailable"
  | "not-configured"
  | "failed"
  | "not-implemented";

export function collectMissionIds(store: MonolithStore, focusMissionId: string | null): readonly MissionId[] {
  if (focusMissionId !== null) {
    const found = store.getMission(focusMissionId as MissionId);
    return found === null ? [] : [found.missionId];
  }
  return store.listMissions().map((m) => m.missionId);
}

function sumNullable(values: readonly (number | null)[]): number | null {
  let hasValue = false;
  let total = 0;
  for (const value of values) {
    if (value !== null) {
      hasValue = true;
      total += value;
    }
  }
  return hasValue ? total : null;
}

function classifyOperationComponent(operation: string): string {
  const lower = operation.toLowerCase();
  if (lower.startsWith("sal")) return "SAL";
  if (lower.startsWith("ae35") || lower.includes("context")) return "AE-35";
  if (lower.startsWith("chandra")) return "CHANDRA";
  if (lower.startsWith("monolith")) return "MONOLITH";
  return "HAL";
}

export function buildMissionsOverview(store: MonolithStore) {
  return store.listMissions().map((mission) => {
    const runs = store.listRuns(mission.missionId);
    const evidence = store.listEvidence(mission.missionId);
    const conversations = store.listConversations(mission.missionId);
    const latestRun = runs.length > 0 ? runs[runs.length - 1] ?? null : null;
    return {
      missionId: mission.missionId,
      title: mission.title,
      objective: mission.objective,
      createdAt: mission.createdAt,
      updatedAt: mission.updatedAt,
      runCount: runs.length,
      evidenceCount: evidence.length,
      conversationCount: conversations.length,
      latestRunState: latestRun?.state ?? null,
      latestRunId: latestRun?.runId ?? null,
    };
  });
}

export function buildSystemInspection(input: SystemInspectionInput) {
  const mcpServers = input.store.listExtensions().filter(entry => entry.type === "mcp-server");
  const allMissions = input.store.listMissions();
  const scopedMissionIds = collectMissionIds(input.store, input.focusMissionId);

  let totalRuns = 0;
  let totalEvidence = 0;
  let totalConversations = 0;
  const allUsage: UsageRecord[] = [];
  const allAudit: AuditRecord[] = [];
  const allCheckpoints: RunCheckpoint[] = [];
  const allSnapshots: ContextProvenanceRecord[] = [];
  const allSalReviews: SalReviewRecord[] = [];
  const allSalQueueItems: SalQueueItemRecord[] = [];
  const runLifecycleCounts: Record<string, number> = {
    created: 0,
    running: 0,
    paused: 0,
    completed: 0,
    partial: 0,
    failed: 0,
    cancelled: 0,
  };

  for (const mission of allMissions) {
    const runs = input.store.listRuns(mission.missionId);
    totalRuns += runs.length;
    totalEvidence += input.store.listEvidence(mission.missionId).length;
    totalConversations += input.store.listConversations(mission.missionId).length;
    for (const run of runs) {
      runLifecycleCounts[run.state] = (runLifecycleCounts[run.state] ?? 0) + 1;
    }
  }

  for (const missionId of scopedMissionIds) {
    allUsage.push(...input.store.listUsage(missionId));
    allAudit.push(...input.store.listAudit(missionId));
    allSalReviews.push(...input.store.listSalReviews(missionId));
    allSalQueueItems.push(...input.store.listSalReviewQueue(missionId));
    for (const run of input.store.listRuns(missionId)) {
      allCheckpoints.push(...input.store.listCheckpoints(missionId, run.runId));
      allSnapshots.push(...input.store.listContextSnapshots(missionId, run.runId));
    }
  }

  allUsage.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  allAudit.sort((a, b) => b.decidedAt.localeCompare(a.decidedAt));
  allCheckpoints.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  allSnapshots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  allSalReviews.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));

  const effectiveLimits = input.limits ?? M0_DEFAULT_LIMITS;
  const activeGen = input.activity.activeGenerations[0] ?? null;

  const halStatus: ComponentStatusValue =
    activeGen !== null
      ? "active"
      : input.activity.lastError !== null && input.activity.lastError.component === "HAL"
        ? "failed"
        : input.probe.halIsMock
          ? "standby"
          : input.probe.halCredentialConfigured === false
            ? "not-configured"
            : "ready";

  const salQueueSummary = summarizeSalQueueItems(
    scopedMissionIds.length === 1 ? scopedMissionIds[0]! : "all",
    allSalQueueItems,
  );
  const salStatus: ComponentStatusValue = !input.probe.salAvailable
    ? "not-configured"
    : salQueueSummary.running > 0
      ? "active"
      : input.defaultSal || allSalReviews.length > 0 || salQueueSummary.completed > 0
        ? "ready"
        : "standby";

  const latestSnapshot = allSnapshots[0] ?? null;
  const latestContextUsage =
    [...allUsage].reverse().find((u) => u.operation.includes("context") || u.operation === "ae35.conversation-compile") ?? null;
  const latestHalUsage = [...allUsage].reverse().find((u) => u.operation.startsWith("hal.")) ?? null;

  const providerInputTotal = sumNullable(allUsage.map((u) => u.providerTokens.input));
  const providerOutputTotal = sumNullable(allUsage.map((u) => u.providerTokens.output));
  const providerCachedTotal = sumNullable(allUsage.map((u) => u.providerTokens.cacheRead));
  const providerReasoningTotal = sumNullable(allUsage.map((u) => u.providerTokens.reasoning));
  const estimatedInputTotal = sumNullable(allUsage.map((u) => u.estimatedInputUnits));
  const estimatedOutputTotal = sumNullable(allUsage.map((u) => u.estimatedOutputUnits));

  const allowedDecisions = allAudit.filter((a) => a.decision === "allow").length;
  const deniedDecisions = allAudit.filter((a) => a.decision === "deny").length;

  const useConversationCompile =
    latestContextUsage !== null &&
    (latestSnapshot === null || latestContextUsage.recordedAt.localeCompare(latestSnapshot.createdAt) >= 0);
  const compileProfile = useConversationCompile ? latestContextUsage.conversationLayers?.profile ?? null : null;
  const lastEstimatedUnits = useConversationCompile
    ? (compileProfile?.total ?? latestContextUsage.estimatedInputUnits ?? null)
    : (latestSnapshot?.estimatedTotalUnits ?? null);
  const utilizationCapacity =
    (compileProfile && compileProfile.hardLimit > 0 ? compileProfile.hardLimit : null) ??
    effectiveLimits.modelContextCapacity;
  const utilizationPct =
    lastEstimatedUnits !== null && utilizationCapacity > 0
      ? Math.min(100, Math.round((lastEstimatedUnits / utilizationCapacity) * 1000) / 10)
      : null;

  const focusMission = input.focusMissionId !== null ? input.store.getMission(input.focusMissionId as MissionId) : null;

  return {
    overallState:
      activeGen !== null
        ? "generating"
        : input.activity.lastError !== null
          ? "error"
          : input.probe.halIsMock
            ? "standby"
            : "ready",
    components: {
      hal: {
        id: "hal",
        name: "HAL",
        role: "Intelligence Runtime",
        status: halStatus,
        mode: input.probe.halIsMock ? "mock" : "provider",
        model: input.probe.halModel,
        provider: input.probe.halProvider,
        profileName: input.probe.halProfileName,
        protocol: input.probe.halProtocol,
        endpointHost: input.probe.halEndpointHost,
        credentialEnvVar: input.probe.halCredentialEnvVar,
        credentialConfigured: input.probe.halCredentialConfigured,
        activeGeneration: activeGen,
        lastDurationMs: input.activity.lastGeneration?.durationMs ?? latestHalUsage?.telemetry?.latencyMs ?? null,
        lastTtftMs: input.activity.lastGeneration?.ttftMs ?? null,
        lastError: input.activity.lastError?.component === "HAL" ? input.activity.lastError : null,
        totalCalls: allUsage.filter((u) => u.operation.startsWith("hal.")).length,
      },
      sal: {
        id: "sal",
        name: "SAL",
        role: "Independent Critic",
        status: salStatus,
        available: input.probe.salAvailable,
        defaultEnabled: input.defaultSal,
        model: input.probe.salModel ?? null,
        provider: input.probe.salProvider ?? null,
        sharedWithHal: input.probe.salSharedWithHal ?? false,
        queue: salQueueSummary,
        reviewCount: allSalReviews.length,
        disagreementCount: allSalReviews.filter((r) => r.agreement === "differs").length,
        recentReviews: allSalReviews.slice(0, 8).map((r) => ({
          reviewId: r.reviewId,
          missionId: r.missionId,
          runId: r.runId,
          status: r.status,
          agreement: r.agreement,
          assessmentStatus: r.assessmentStatus,
          label: r.assessment?.label ?? null,
          comparedLabel: r.comparedLabel,
          notes: r.notes,
          reason: r.reason,
          syntheticMock: r.syntheticMock,
          recordedAt: r.recordedAt,
        })),
      },
      ae35: {
        id: "ae35",
        name: "AE-35",
        role: "Context & Accounting",
        status: "ready" as ComponentStatusValue,
        limitsSource: input.limits === null ? "default" : "configured",
        effectiveLimits,
        lastEstimatedUnits,
        utilizationPct,
        utilizationBasis: lastEstimatedUnits === null ? null : "local-estimate",
        retrievedEvidenceCount: useConversationCompile ? (compileProfile?.included ?? null) : (latestSnapshot?.manifest.length ?? null),
        omissionCount: useConversationCompile ? (compileProfile?.excluded ?? null) : (latestSnapshot?.omissions.length ?? null),
        softBudgetExceeded: latestSnapshot?.softBudgetExceeded ?? null,
        requiredContextBlocked: latestSnapshot?.requiredContextBlocked ?? null,
        blockedReason: latestSnapshot?.blockedReason ?? null,
        selectedCapabilities: input.probe.allowedCapabilities,
        accounting: {
          providerReported: {
            inputTokens: providerInputTotal,
            outputTokens: providerOutputTotal,
            cachedInputTokens: providerCachedTotal,
            reasoningTokens: providerReasoningTotal,
          },
          localEstimates: {
            inputUnits: estimatedInputTotal,
            outputUnits: estimatedOutputTotal,
          },
          recordCount: allUsage.length,
        },
      },
      monolith: {
        id: "monolith",
        name: "MONOLITH",
        role: "Evidence & Persistence",
        status: "ready" as ComponentStatusValue,
        persistenceMode: input.dbPath === ":memory:" ? "in-memory-sqlite" : "local-sqlite",
        missionCount: allMissions.length,
        runCount: totalRuns,
        evidenceCount: totalEvidence,
        conversationCount: totalConversations,
        checkpointCount: allCheckpoints.length,
        activeMission:
          focusMission === null
            ? null
            : {
                missionId: focusMission.missionId,
                title: focusMission.title,
                objective: focusMission.objective,
                runCount: input.store.listRuns(focusMission.missionId).length,
                evidenceCount: input.store.listEvidence(focusMission.missionId).length,
              },
        recentCheckpoints: allCheckpoints.slice(0, 8).map((cp) => ({
          checkpointId: cp.checkpointId,
          missionId: cp.missionId,
          runId: cp.runId,
          stage: cp.stage,
          state: cp.stateAtCheckpoint,
          resumable: cp.resumable,
          evidenceCount: cp.committedEvidenceIds.length,
          createdAt: cp.createdAt,
          note: cp.note,
        })),
      },
      chandra: {
        id: "chandra",
        name: "CHANDRA",
        role: "Policy & Lifecycle",
        status: "ready" as ComponentStatusValue,
        policyEnforcement: "deterministic-active",
        allowedFixtureRoots: input.allowedFixtureRoots,
        allowedCapabilities: input.probe.allowedCapabilities,
        egressMode: input.probe.halIsMock
          ? "offline-denied"
          : input.probe.halEndpointHost !== null
            ? `allowlisted:${input.probe.halEndpointHost}`
            : "provider-gated",
        decisionCounts: {
          allowed: allowedDecisions,
          denied: deniedDecisions,
          total: allAudit.length,
        },
        runLifecycleCounts,
        recentDecisions: allAudit.slice(0, 12).map((a) => ({
          auditId: a.auditId,
          missionId: a.missionId,
          runId: a.runId,
          category: a.category,
          action: a.action,
          decision: a.decision,
          reasonCode: a.reasonCode,
          reason: a.reason,
          decidedAt: a.decidedAt,
        })),
      },
      discovery: {
        id: "discovery",
        name: "DISCOVERY",
        role: "Domains & Capabilities",
        status: "ready" as ComponentStatusValue,
        domains: input.registry.listCapabilities().map((cap) => ({
          id: cap.declaration.domainId,
          revision: cap.declaration.domainRevision,
          dcsVersion: cap.declaration.dcsVersion,
          supportedArtifactKinds: cap.declaration.supportedArtifactKinds,
          questions: cap.declaration.questions
            .filter((q) => cap.declaration.implementedQuestionIds.includes(q.questionId))
            .map((q) => ({ id: q.questionId, description: q.description })),
        })),
        skills: {
          status: "not-implemented" as ComponentStatusValue,
          items: [] as readonly string[],
          note: "Runtime skill packages are not implemented in the M2 baseline.",
        },
        mcp: (() => {
          const opServers = input.operationalMcp ?? [];
          const enabledOp = opServers.filter((s) => s.enabled);
          const onlineOp = enabledOp.filter((s) => s.health === "online");
          const offlineOp = enabledOp.filter((s) => s.health === "offline");
          const errorOp = enabledOp.filter((s) => s.health === "error");
          const unprobedOp = enabledOp.filter((s) => s.health === "unprobed");
          const mcpStatus: ComponentStatusValue =
            offlineOp.length + errorOp.length > 0
              ? "failed"
              : onlineOp.length > 0
                ? "active"
                : enabledOp.length > 0 || mcpServers.length > 0
                  ? "standby"
                  : "not-configured";
          return {
            status: mcpStatus,
            servers: mcpServers.map((entry) => entry.extensionId),
            operational: {
              total: opServers.length,
              enabled: enabledOp.length,
              online: onlineOp.length,
              offline: offlineOp.length,
              error: errorOp.length,
              unprobed: unprobedOp.length,
              servers: opServers.map((s) => ({
                id: s.id,
                name: s.name,
                source: s.source,
                transport: s.transport,
                enabled: s.enabled,
                health: s.health,
                toolCount: s.toolCount,
                lastProbedAt: s.lastProbedAt ?? null,
                lastOkAt: s.lastOkAt ?? null,
                lastErrorAt: s.lastErrorAt ?? null,
                lastDurationMs: s.lastDurationMs ?? null,
                lastError: s.lastError ?? null,
              })),
            },
            note: "See Settings → Integrations for activation, permissions and connection history. Inventory alone cannot establish connectivity.",
          };
        })(),
      },
    },
  };
}

export function buildTelemetryReport(input: {
  readonly store: MonolithStore;
  readonly limits: ContextLimits | null;
  readonly focusMissionId: string | null;
  readonly limit: number;
  readonly probe: RuntimeProbeSummary;
  readonly activity: RuntimeActivitySnapshot;
}) {
  const missionIds = collectMissionIds(input.store, input.focusMissionId);
  const allUsage: UsageRecord[] = [];
  const allSnapshots: ContextProvenanceRecord[] = [];
  let retryCount = 0;

  for (const missionId of missionIds) {
    allUsage.push(...input.store.listUsage(missionId));
    for (const run of input.store.listRuns(missionId)) {
      allSnapshots.push(...input.store.listContextSnapshots(missionId, run.runId));
    }
  }

  allUsage.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  allSnapshots.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const u of allUsage) {
    if (u.telemetry && u.telemetry.requestCount > 1) {
      retryCount += u.telemetry.requestCount - 1;
    }
  }

  const providerInput = sumNullable(allUsage.map((u) => u.providerTokens.input));
  const providerUncachedInput = sumNullable(allUsage.map((u) => u.providerTokens.uncachedInput));
  const providerOutput = sumNullable(allUsage.map((u) => u.providerTokens.output));
  const providerCacheRead = sumNullable(allUsage.map((u) => u.providerTokens.cacheRead));
  const providerCacheWrite = sumNullable(allUsage.map((u) => u.providerTokens.cacheWrite));
  const providerReasoning = sumNullable(allUsage.map((u) => u.providerTokens.reasoning));
  const estimatedInput = sumNullable(allUsage.map((u) => u.estimatedInputUnits));
  const estimatedOutput = sumNullable(allUsage.map((u) => u.estimatedOutputUnits));

  const latencies = allUsage
    .map((u) => u.telemetry?.latencyMs ?? null)
    .filter((v): v is number => v !== null && v >= 0);
  const avgLatencyMs =
    latencies.length > 0 ? Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length) : null;
  const lastLatencyMs =
    input.activity.lastGeneration?.durationMs ??
    (latencies.length > 0 ? latencies[latencies.length - 1] ?? null : null);

  let totalMeasuredOutputTokens = 0;
  let totalMeasuredLatencyMs = 0;
  for (const u of allUsage) {
    if (u.providerTokens.output !== null && u.providerTokens.output > 0 && u.telemetry?.latencyMs && u.telemetry.latencyMs > 0) {
      totalMeasuredOutputTokens += u.providerTokens.output;
      totalMeasuredLatencyMs += u.telemetry.latencyMs;
    }
  }
  const tokensPerSecond =
    totalMeasuredLatencyMs > 0
      ? Math.round((totalMeasuredOutputTokens / (totalMeasuredLatencyMs / 1000)) * 10) / 10
      : null;

  const effectiveLimits = input.limits ?? M0_DEFAULT_LIMITS;
  const latestSnapshot = allSnapshots.length > 0 ? allSnapshots[allSnapshots.length - 1] ?? null : null;
  const latestContextUsage =
    [...allUsage].reverse().find((u) => u.operation.includes("context") || u.operation === "ae35.conversation-compile") ?? null;
  const useConversationCompile =
    latestContextUsage !== null &&
    (latestSnapshot === null || latestContextUsage.recordedAt.localeCompare(latestSnapshot.createdAt) >= 0);
  const compileProfile = useConversationCompile ? latestContextUsage.conversationLayers?.profile ?? null : null;
  const lastContextUnits = useConversationCompile
    ? (compileProfile?.total ?? latestContextUsage.estimatedInputUnits ?? null)
    : (latestSnapshot?.estimatedTotalUnits ?? null);
  const contextCapacity =
    (compileProfile && compileProfile.hardLimit > 0 ? compileProfile.hardLimit : null) ??
    effectiveLimits.modelContextCapacity;
  const contextUtilizationPct =
    lastContextUnits !== null && contextCapacity > 0
      ? Math.min(100, Math.round((lastContextUnits / contextCapacity) * 1000) / 10)
      : null;

  const byComponentMap = new Map<
    string,
    {
      component: string;
      operations: number;
      providerInput: number | null;
      providerOutput: number | null;
      estimatedInput: number | null;
      estimatedOutput: number | null;
    }
  >();

  for (const u of allUsage) {
    const component = classifyOperationComponent(u.operation);
    const existing = byComponentMap.get(component) ?? {
      component,
      operations: 0,
      providerInput: null,
      providerOutput: null,
      estimatedInput: null,
      estimatedOutput: null,
    };
    existing.operations += 1;
    if (u.providerTokens.input !== null) existing.providerInput = (existing.providerInput ?? 0) + u.providerTokens.input;
    if (u.providerTokens.output !== null) existing.providerOutput = (existing.providerOutput ?? 0) + u.providerTokens.output;
    if (u.estimatedInputUnits !== null) existing.estimatedInput = (existing.estimatedInput ?? 0) + u.estimatedInputUnits;
    if (u.estimatedOutputUnits !== null) existing.estimatedOutput = (existing.estimatedOutput ?? 0) + u.estimatedOutputUnits;
    byComponentMap.set(component, existing);
  }

  const sliced = allUsage.slice(-Math.max(1, Math.min(input.limit, 200)));

  return {
    scope: input.focusMissionId ?? "all-missions",
    model: input.probe.halModel,
    mode: input.probe.halIsMock ? "mock" : "provider",
    providerReported: {
      inputTokens: providerInput,
      uncachedInputTokens: providerUncachedInput,
      outputTokens: providerOutput,
      cachedReadTokens: providerCacheRead,
      cachedWriteTokens: providerCacheWrite,
      reasoningTokens: providerReasoning,
      costUsd: null,
      costNote: "Provider cost pricing is not reported by current adapters.",
    },
    localEstimates: {
      inputUnits: estimatedInput,
      outputUnits: estimatedOutput,
      note: "AE-35 local heuristic estimates; not exact provider billing tokens.",
    },
    performance: {
      totalRecords: allUsage.length,
      avgLatencyMs,
      lastLatencyMs,
      lastTtftMs: input.activity.lastGeneration?.ttftMs ?? null,
      tokensPerSecond,
      retryCount,
    },
    contextWindow: {
      softBudget: effectiveLimits.softBudget,
      hardLimit: effectiveLimits.hardLimit,
      modelContextCapacity: effectiveLimits.modelContextCapacity,
      lastEstimatedUnits: lastContextUnits,
      utilizationPct: contextUtilizationPct,
      basis: lastContextUnits === null ? null : "local-estimate",
    },
    byComponent: [...byComponentMap.values()],
    series: sliced.map((u) => ({
      usageId: u.usageId,
      recordedAt: u.recordedAt,
      missionId: u.missionId,
      operation: u.operation,
      component: classifyOperationComponent(u.operation),
      model: u.modelIdentity,
      syntheticMock: u.syntheticMock,
      conversationLayers: u.conversationLayers ?? null,
      usagePartial: u.telemetry?.usagePartial ?? false,
      providerInput: u.providerTokens.input,
      providerOutput: u.providerTokens.output,
      providerCacheRead: u.providerTokens.cacheRead,
      providerReasoning: u.providerTokens.reasoning,
      estimatedInput: u.estimatedInputUnits,
      estimatedOutput: u.estimatedOutputUnits,
      latencyMs: u.telemetry?.latencyMs ?? null,
      requestCount: u.telemetry?.requestCount ?? null,
      streamed: u.telemetry?.streamed ?? null,
    })),
  };
}

export function buildEvidenceCatalog(store: MonolithStore, focusMissionId: string | null) {
  const missionIds = collectMissionIds(store, focusMissionId);
  const items = [];

  for (const missionId of missionIds) {
    const runs = store.listRuns(missionId);
    const citationIndex = new Map<string, { runIds: Set<string>; claimIds: Set<string>; roles: Set<string> }>();

    for (const run of runs) {
      const accepted = store.listAcceptedResults(missionId, run.runId);
      for (const result of accepted) {
        const draft = result.draft;
        if (!draft) continue;
        for (const citation of [...draft.supportingCitations, ...draft.contradictoryCitations]) {
          const entry = citationIndex.get(citation.evidenceId) ?? {
            runIds: new Set<string>(),
            claimIds: new Set<string>(),
            roles: new Set<string>(),
          };
          entry.runIds.add(run.runId);
          if (result.claimId !== null) entry.claimIds.add(result.claimId);
          entry.roles.add(citation.role);
          citationIndex.set(citation.evidenceId, entry);
        }
      }
    }

    for (const record of store.listEvidence(missionId)) {
      const linked = citationIndex.get(record.evidenceId);
      items.push({
        evidenceId: record.evidenceId,
        missionId: record.missionId,
        runId: record.runId,
        artifactKind: record.artifactKind,
        mediaType: record.mediaType,
        basis: record.basis,
        synthetic: record.synthetic,
        trustClass: record.trustClass,
        contentHash: record.contentHash,
        byteLength: record.byteLength,
        provenance: record.provenance,
        linkedRunIds: linked ? [...linked.runIds] : [],
        linkedClaimIds: linked ? [...linked.claimIds] : [],
        citationRoles: linked ? [...linked.roles] : [],
      });
    }
  }

  items.sort((a, b) => b.provenance.ingestedAt.localeCompare(a.provenance.ingestedAt));
  return items;
}

export function buildMissionInvestigation(
  store: MonolithStore,
  registry: StaticDomainRegistry,
  missionId: MissionId,
) {
  const mission = store.getMission(missionId);
  if (mission === null) return null;

  const runs = store.listRuns(missionId);
  const runEntries: Array<{ view: RunInspectionView; domain: ReturnType<StaticDomainRegistry["get"]> }> = [];
  const contextReports = [];
  const findings = [];
  const observations = [];
  const unresolvedQuestions = [];
  const rejectedOutputs = [];
  const unsupportedRepresentations = [];

  for (const run of runs) {
    const view = store.getRunInspectionView(missionId, run.runId);
    const domain = registry.get(run.pinned.domainId);
    if (view !== null) {
      runEntries.push({ view, domain });
      const summary = buildRunSummary(summaryInputFromInspection(view), domain);

      contextReports.push({ runId: run.runId, contexts: summary.contexts, operations: summary.operations,
        postReview: summary.postReview });
      for (const accepted of view.acceptedResults) {
        const draft = accepted.draft;
        if (!draft) continue;
        findings.push({
          objectType: draft.certainty === "confirmed" ? "confirmed-finding" : "evidence-backed-assessment",
          resultId: accepted.resultId,
          claimId: accepted.claimId,
          runId: run.runId,
          domainId: run.pinned.domainId,
          questionId: run.pinned.questionId,
          label: draft.domainLabel,
          statement: accepted.postReview?.finalWording ?? draft.statement,
          basis: draft.basis,
          certainty: draft.certainty,
          severity: draft.severity,
          exploitability: draft.exploitability,
          environmentalConditions: draft.environmentalConditions,
          syntheticMock: accepted.syntheticMock,
          modelIdentity: accepted.modelIdentity,
          supportingCitations: draft.supportingCitations,
          contradictoryCitations: draft.contradictoryCitations,
          missingPrerequisites: draft.missingPrerequisites,
          limitations: draft.limitations,
          domainSupportStatus: accepted.domainSupport?.supported ?? null,
          recordedAt: accepted.recordedAt,
        });

        for (const missing of draft.missingPrerequisites) {
          unresolvedQuestions.push({
            runId: run.runId,
            domainId: run.pinned.domainId,
            code: missing.code,
            description: missing.description,
            source: "missing-prerequisite",
          });
        }
      }

      for (const rejected of view.rejectedResults) {
        rejectedOutputs.push({
          resultId: rejected.resultId,
          runId: run.runId,
          domainId: run.pinned.domainId,
          modelIdentity: rejected.modelIdentity,
          syntheticMock: rejected.syntheticMock,
          structuralIssues: rejected.structuralIssues,
          domainSupportIssues: rejected.domainSupport?.issues ?? [],
          recordedAt: rejected.recordedAt,
        });
      }

      for (const ev of view.evidence) {
        observations.push({
          objectType: "evidence-observation",
          evidenceId: ev.evidenceId,
          runId: ev.runId,
          sourceId: ev.provenance.sourceId,
          artifactKind: ev.artifactKind,
          mediaType: ev.mediaType,
          basis: ev.basis,
          synthetic: ev.synthetic,
          ingestedAt: ev.provenance.ingestedAt,
          relationships: ev.provenance.relationships,
        });
      }

      for (const unsupported of view.unsupportedRepresentations) {
        unsupportedRepresentations.push({
          runId: run.runId,
          ...unsupported,
        });
        if (unsupported.requiredByQuestion) {
          unresolvedQuestions.push({
            runId: run.runId,
            domainId: run.pinned.domainId,
            code: "unsupported-representation",
            description: `${unsupported.sourceId} (${unsupported.mediaType}): ${unsupported.reason}`,
            source: "unsupported-artifact",
          });
        }
      }

      for (const unknownItem of summary.stillUnknown) {
        unresolvedQuestions.push({
          runId: run.runId,
          domainId: run.pinned.domainId,
          code: "still-unknown",
          description: unknownItem,
          source: "run-summary",
        });
      }
    }
  }

  const salReviews = store.listSalReviews(missionId);
  const graph = buildMissionGraph({
    title: mission.title,
    objective: mission.objective,
    runs: runEntries,
  });

  return {
    mission,
    runs: runs.map((run) => {
      const view = store.getRunInspectionView(missionId, run.runId);
      const summary = view === null ? null : buildRunSummary(summaryInputFromInspection(view), registry.get(run.pinned.domainId));
      return {
        runId: run.runId,
        state: run.state,
        domainId: run.pinned.domainId,
        questionId: run.pinned.questionId,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
        completedAt: run.completedAt,
        failure: run.failure,
        label: summary?.answer?.label ?? null,
        certainty: summary?.answer?.certainty ?? null,
        isMock: summary?.source.kind === "mock",
      };
    }),
    findings,
    observations,
    rejectedOutputs,
    salReviews,
    contextReports,
    unresolvedQuestions,
    unsupportedRepresentations,
    graph,
    capabilities: {
      operatorAnnotations: {
        supported: false,
        status: "planned",
        note: "Persistent operator annotations and editable hypotheses are planned for a later schema revision.",
      },
    },
  };
}

export interface OperationalLogEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly severity: "info" | "warn" | "error";
  readonly component: string;
  readonly eventType: string;
  readonly missionId: string;
  readonly runId: string | null;
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export function buildOperationalLogs(input: {
  readonly store: MonolithStore;
  readonly focusMissionId: string | null;
  readonly componentFilter: string | null;
  readonly severityFilter: string | null;
  readonly limit: number;
}): readonly OperationalLogEntry[] {
  const missionIds = collectMissionIds(input.store, input.focusMissionId);
  const entries: OperationalLogEntry[] = [];

  for (const missionId of missionIds) {
    for (const audit of input.store.listAudit(missionId)) {
      entries.push({
        id: audit.auditId,
        timestamp: audit.decidedAt,
        severity: audit.decision === "deny" ? "warn" : "info",
        component: "CHANDRA",
        eventType: `policy.${audit.category}`,
        missionId: audit.missionId,
        runId: audit.runId,
        message: `[${audit.decision.toUpperCase()}] ${audit.action} — ${audit.reason}`,
        details: {
          decision: audit.decision,
          reasonCode: audit.reasonCode,
          category: audit.category,
          metadata: audit.metadata,
        },
      });
    }

    for (const usage of input.store.listUsage(missionId)) {
      const comp = classifyOperationComponent(usage.operation);
      const httpStatus = usage.telemetry?.httpStatus ?? null;
      const isErr = httpStatus !== null && httpStatus >= 400;
      const isRetry = (usage.telemetry?.requestCount ?? 1) > 1;
      entries.push({
        id: usage.usageId,
        timestamp: usage.recordedAt,
        severity: isErr ? "error" : isRetry ? "warn" : "info",
        component: comp,
        eventType: usage.operation,
        missionId: usage.missionId,
        runId: usage.runId,
        message: `${usage.operation} (${usage.modelIdentity ?? usage.adapterId})${
          usage.telemetry?.latencyMs !== null && usage.telemetry?.latencyMs !== undefined
            ? ` in ${usage.telemetry.latencyMs}ms`
            : ""
        }`,
        details: {
          adapterId: usage.adapterId,
          modelIdentity: usage.modelIdentity,
          syntheticMock: usage.syntheticMock,
          providerTokens: usage.providerTokens,
          estimatedInputUnits: usage.estimatedInputUnits,
          estimatedOutputUnits: usage.estimatedOutputUnits,
          latencyMs: usage.telemetry?.latencyMs ?? null,
          requestCount: usage.telemetry?.requestCount ?? null,
          httpStatus,
          streamed: usage.telemetry?.streamed ?? null,
        },
      });
    }

    for (const run of input.store.listRuns(missionId)) {
      for (const cp of input.store.listCheckpoints(missionId, run.runId)) {
        entries.push({
          id: cp.checkpointId,
          timestamp: cp.createdAt,
          severity: cp.stage === "failed" ? "error" : cp.stage === "cancelled" || cp.stage === "context-blocked" ? "warn" : "info",
          component: "MONOLITH",
          eventType: `checkpoint.${cp.stage}`,
          missionId: cp.missionId,
          runId: cp.runId,
          message: `Checkpoint #${cp.sequence} (${cp.stage}) — state: ${cp.stateAtCheckpoint}${cp.note ? ` — ${cp.note}` : ""}`,
          details: {
            sequence: cp.sequence,
            stage: cp.stage,
            stateAtCheckpoint: cp.stateAtCheckpoint,
            resumable: cp.resumable,
            committedEvidenceCount: cp.committedEvidenceIds.length,
          },
        });
      }
    }
  }

  let filtered = entries;
  if (input.componentFilter !== null && input.componentFilter !== "") {
    const target = input.componentFilter.toUpperCase();
    filtered = filtered.filter((e) => e.component.toUpperCase() === target);
  }
  if (input.severityFilter !== null && input.severityFilter !== "") {
    const target = input.severityFilter.toLowerCase();
    filtered = filtered.filter((e) => e.severity === target);
  }

  filtered.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return filtered.slice(0, Math.max(1, Math.min(input.limit, 500)));
}
