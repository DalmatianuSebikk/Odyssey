import {M0_DEFAULT_LIMITS} from "../chandra/policy.ts";
import {conversationLimits} from "../ae35/budget.ts";
/**
 * ODYSSEY workstation — context budget read model (M3.2B-3).
 *
 * Pure inspection over existing records: the configured per-consumer context
 * budgets (HAL and SAL independently), the requested versus effective
 * allocations once the provider window is applied, and what recent runs
 * actually consumed. Estimated units (AE-35 local estimator) and
 * provider-reported tokens are reported separately and never combined.
 *
 * Nothing here verifies a provider limit. A window is whatever the operator
 * declared in the provider profile or the workspace settings; the fallback
 * capacity used when it is unknown is a conservative default, not a property
 * of any model.
 */

import {
  CONTEXT_PROFILES,
  DEFAULT_OUTPUT_RESERVATION_TOKENS,
  UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS,
} from "../contracts/index.ts";
import type {
  ContextBudgetConfiguration,
  ContextBudgetRequested,
  ContextConsumer,
  ContextLimits,
  ContextProfileId,
  ContextProvenanceRecord,
  MissionId,
  RunId,
  UsageRecord,
} from "../contracts/index.ts";
import { AE35_BUDGET_METHOD, recommendContextProfile, resolveContextBudget } from "../ae35/budget.ts";
import { AE35_ESTIMATOR_METHOD } from "../ae35/estimator.ts";
import type { MonolithStore } from "../monolith/store.ts";

export const CONTEXT_BUDGET_VIEW_METHOD = "odyssey-context-budget-view-v1";

/** Operator-declared provider context windows from workspace settings (null = declared unknown). */
export interface ContextWindowSettings {
  readonly hal?: number | null;
  readonly sal?: number | null;
}

export type ProviderWindowSource = "workspace-setting" | "profile-declaration" | "unknown";

export interface ContextBudgetConsumerReport {
  readonly consumer: ContextConsumer;
  /** True when a profile or customization is configured for this consumer. */
  readonly configured: boolean;
  readonly mode: "legacy" | "profile";
  readonly profile: ContextProfileId | "custom" | "legacy";
  readonly requested: ContextBudgetRequested | null;
  readonly effective: ContextBudgetRequested | null;
  readonly limits: ContextLimits;
  readonly chatLimits?: ContextLimits;
  readonly providerContextWindowTokens: number | null;
  readonly providerWindowSource: ProviderWindowSource;
  readonly outputReservation: number;
  readonly generationLimit: number | null;
  readonly providerLimit: number | null;
  readonly fallbackApplied: boolean;
  readonly notes: readonly string[];
  /** What would be recommended for this consumer given the declared window. */
  readonly recommendation: { readonly profile: ContextProfileId; readonly reason: string };
}

export interface ContextConsumptionObservation {
  readonly missionId: MissionId;
  readonly runId: string;
  readonly snapshotId: string;
  readonly recordedAt: string;
  readonly consumer: ContextConsumer;
  readonly profile: string;
  readonly estimatedUnits: {
    readonly total: number;
    readonly instructions: number;
    readonly evidence: number;
    readonly reasoning: number;
    readonly knowledge: number;
    readonly historical: number;
    readonly dependencies: number;
  };
  readonly knowledge: {
    readonly includedUnits: number;
    readonly wholeDocuments: number;
    readonly sections: number;
    readonly omitted: number;
    readonly omissionReasons: Readonly<Record<string, number>>;
  } | null;
  readonly providerReported: {
    readonly operation: string;
    readonly modelIdentity: string | null;
    readonly syntheticMock: boolean;
    readonly input: number | null;
    readonly uncachedInput: number | null;
    readonly cacheRead: number | null;
    readonly cacheWrite: number | null;
    readonly output: number | null;
    readonly reasoning: number | null;
    readonly overlapSemantics: string;
  } | null;
  /** Why no provider tokens are reported when `providerReported` is null. */
  readonly usage: "provider-reported" | "no-model-call-recorded" | "synthetic-mock" | "provider-called-without-token-counts";
  readonly limitation: string;
}

export interface ContextBudgetReport {
  readonly method: typeof CONTEXT_BUDGET_VIEW_METHOD;
  readonly budgetMethod: typeof AE35_BUDGET_METHOD;
  readonly estimatorMethod: typeof AE35_ESTIMATOR_METHOD;
  readonly profiles: typeof CONTEXT_PROFILES;
  readonly recommended: { readonly profile: ContextProfileId; readonly reason: string } | null;
  readonly consumers: Readonly<Record<ContextConsumer, ContextBudgetConsumerReport>>;
  readonly observations: readonly ContextConsumptionObservation[];
  readonly notes: readonly string[];
}

export interface ContextBudgetReportInput {
  readonly settings: {
    readonly contextConfiguration?: ContextBudgetConfiguration | null;
    readonly providerContextWindowTokens?: ContextWindowSettings | null;
  };
  /** Window declared by the active provider profile; null when unknown or in mock mode. */
  readonly activeProfileWindowTokens: number | null;
  readonly salProfileWindowTokens?: number | null;
  readonly providerLimits?: Readonly<Record<"hal" | "sal", number | null>>;
  /** Limits that apply when no profile is configured (workspace limits or the built-in defaults). */
  readonly legacyLimits: ContextLimits;
  readonly store: Pick<MonolithStore, "listMissions" | "listRuns" | "listContextSnapshots" | "listUsage">;
  readonly focusMissionId: MissionId | null;
  /** How many recent runs of the selected mission to inspect. */
  readonly runLimit?: number;
}

export const CONTEXT_BUDGET_LIMITATION =
  "Estimated units come from the local AE-35 estimator (UTF-8 bytes / 4, rounded up); provider-reported tokens are what the provider returned. " +
  "They are different quantities and are never added together. Inclusion in a context does not show that the model reasoned correctly about it.";

const FALLBACK_NOTE = `The ${UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS}-token fallback capacity applies only while the provider window is unknown; it is a conservative default, not a verified limit of any model.`;

const OPERATION_BY_CONSUMER: Readonly<Record<ContextConsumer, string>> = {
  hal: "hal.domain-reasoning",
  sal: "sal.review",
};

const WINDOW_KEYS = ["hal", "sal"] as const;
const MAX_DECLARED_WINDOW_TOKENS = 100_000_000;

/**
 * Parses the workspace `providerContextWindowTokens` setting. Returns null for
 * absent/null/empty values. Throws on any other shape so invalid declarations
 * never fail open.
 */
export function parseContextWindowSettings(value: unknown): ContextWindowSettings | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("providerContextWindowTokens must be an object with optional hal and sal values (positive whole numbers or null).");
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!(WINDOW_KEYS as readonly string[]).includes(key)) {
      throw new Error(`providerContextWindowTokens: unknown consumer "${key}" (expected hal or sal).`);
    }
  }
  const parsed: { hal?: number | null; sal?: number | null } = {};
  for (const key of WINDOW_KEYS) {
    const entry = record[key];
    if (entry === undefined) continue;
    if (entry === null) {
      parsed[key] = null;
      continue;
    }
    if (typeof entry !== "number" || !Number.isInteger(entry) || entry <= 0 || entry > MAX_DECLARED_WINDOW_TOKENS) {
      throw new Error(`providerContextWindowTokens.${key} must be a positive whole number or null.`);
    }
    parsed[key] = entry;
  }
  return Object.keys(parsed).length > 0 ? parsed : null;
}

function declaredWindow(
  settings: ContextBudgetReportInput["settings"],
  consumer: ContextConsumer,
  activeProfileWindowTokens: number | null,
): { window: number | null; source: ProviderWindowSource } {
  const declared = settings.providerContextWindowTokens;
  if (declared !== null && declared !== undefined && declared[consumer] !== undefined) {
    return { window: declared[consumer] ?? null, source: "workspace-setting" };
  }
  if (activeProfileWindowTokens !== null) {
    return { window: activeProfileWindowTokens, source: "profile-declaration" };
  }
  return { window: null, source: "unknown" };
}

function describeConsumer(
  consumer: ContextConsumer,
  input: ContextBudgetReportInput,
): ContextBudgetConsumerReport {
  const configuration = input.settings.contextConfiguration ?? null;
  const configured = configuration !== null && configuration[consumer] !== undefined;
  const { window, source } = declaredWindow(input.settings, consumer, consumer==="sal" && input.salProfileWindowTokens!==undefined ? input.salProfileWindowTokens : input.activeProfileWindowTokens);
  const resolution = resolveContextBudget({
    consumer,
    configuration,
    legacyLimits: input.legacyLimits,
    ...(configured ? { providerContextWindowTokens: window } : {}),
  });
  const recommendation = recommendContextProfile(window);
  const notes = [...resolution.notes];
  if (configured && resolution.fallbackApplied) notes.push(FALLBACK_NOTE);
  return {
    consumer,
    configured,
    mode: resolution.mode,
    profile: resolution.profile,
    requested: resolution.requested,
    effective: resolution.effective,
    limits: resolution.limits,
    ...(consumer==="hal"?{chatLimits:resolution.mode==="profile"?resolution.limits:
      conversationLimits(input.legacyLimits,window,input.legacyLimits===M0_DEFAULT_LIMITS)}:{}),
    providerContextWindowTokens: window,
    generationLimit: resolution.generationLimit ?? null,
    providerLimit: input.providerLimits?.[consumer] ?? null,
    providerWindowSource: source,
    outputReservation: resolution.outputReservation,
    fallbackApplied: resolution.fallbackApplied,
    notes,
    recommendation,
  };
}

function countByReason(reasons: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const reason of reasons) counts[reason] = (counts[reason] ?? 0) + 1;
  return counts;
}

function observeSnapshot(
  missionId: MissionId,
  runId: string,
  snapshot: ContextProvenanceRecord,
  usage: readonly UsageRecord[],
): ContextConsumptionObservation {
  const consumer = snapshot.consumer ?? "hal";
  const knowledge = snapshot.knowledgeSelection ?? null;
  const included = knowledge?.included ?? [];
  const sections = included.filter((entry) => entry.unit === "section" || entry.unit === "section-part").length;
  const providerUsage = usage.find((record) => record.operation === OPERATION_BY_CONSUMER[consumer]) ?? null;
  const tokens = providerUsage?.providerTokens ?? null;
  // Provider-reported consumption exists only when the provider returned at least one token count.
  // A synthetic mock call or a call without usage data is reported as such, never as zero tokens.
  const hasTokenCounts = tokens !== null && (tokens.input !== null || tokens.output !== null);
  const usageState: ContextConsumptionObservation["usage"] =
    providerUsage === null
      ? "no-model-call-recorded"
      : hasTokenCounts
        ? "provider-reported"
        : providerUsage.syntheticMock
          ? "synthetic-mock"
          : "provider-called-without-token-counts";
  return {
    missionId,
    runId,
    snapshotId: snapshot.snapshotId,
    recordedAt: snapshot.createdAt,
    consumer,
    profile: snapshot.budget?.profile ?? "legacy",
    estimatedUnits: {
      total: snapshot.estimatedTotalUnits,
      instructions: snapshot.instructionUnits,
      evidence: snapshot.selectedEvidenceUnits,
      reasoning: snapshot.reasoningSelection?.estimatedUnits ?? 0,
      knowledge: knowledge?.estimatedUnits ?? 0,
      historical: snapshot.historicalSelection?.estimatedUnits ?? 0,
      dependencies: snapshot.dependencySummary?.estimatedUnits ?? 0,
    },
    knowledge:
      knowledge === null
        ? null
        : {
            includedUnits: knowledge.estimatedUnits,
            wholeDocuments: included.filter((entry) => entry.unit === "whole-document" || entry.unit === undefined).length,
            sections,
            omitted: knowledge.omitted.length,
            omissionReasons: countByReason(knowledge.omitted.map((omission) => omission.reason)),
          },
    providerReported:
      providerUsage !== null && hasTokenCounts && tokens !== null
        ? {
            operation: providerUsage.operation,
            modelIdentity: providerUsage.modelIdentity,
            syntheticMock: providerUsage.syntheticMock,
            input: tokens.input,
            uncachedInput: tokens.uncachedInput,
            cacheRead: tokens.cacheRead,
            cacheWrite: tokens.cacheWrite,
            output: tokens.output,
            reasoning: tokens.reasoning,
            overlapSemantics: tokens.overlapSemantics,
          }
        : null,
    usage: usageState,
    limitation: CONTEXT_BUDGET_LIMITATION,
  };
}

/**
 * Builds the report for one mission (the focus mission, otherwise the most
 * recently created mission). Observations cover the latest context snapshot of
 * each consumer in the most recent runs that have snapshots.
 */
export function buildContextBudgetReport(input: ContextBudgetReportInput): ContextBudgetReport {
  const runLimit = input.runLimit ?? 5;
  const missions = input.store.listMissions();
  const mission =
    input.focusMissionId !== null
      ? missions.find((record) => record.missionId === input.focusMissionId) ?? null
      : (missions.at(-1) ?? null);

  const observations: ContextConsumptionObservation[] = [];
  let missionId: MissionId | null = null;
  if (mission !== null) {
    missionId = mission.missionId;
    const runs = input.store.listRuns(mission.missionId);
    const recent: { runId: RunId; snapshots: readonly ContextProvenanceRecord[] }[] = [];
    for (const run of [...runs].reverse()) {
      const snapshots = input.store.listContextSnapshots(mission.missionId, run.runId);
      if (snapshots.length === 0) continue;
      recent.push({ runId: run.runId, snapshots });
      if (recent.length >= runLimit) break;
    }
    for (const entry of [...recent].reverse()) {
      // Latest snapshot per consumer (lists are ordered by creation time).
      const latestByConsumer = new Map<ContextConsumer, ContextProvenanceRecord>();
      for (const snapshot of entry.snapshots) {
        latestByConsumer.set(snapshot.consumer ?? "hal", snapshot);
      }
      const usage = input.store.listUsage(mission.missionId, entry.runId);
      for (const consumer of ["hal", "sal"] as const) {
        const snapshot = latestByConsumer.get(consumer);
        if (snapshot !== undefined) observations.push(observeSnapshot(mission.missionId, entry.runId, snapshot, usage));
      }
    }
  }

  const consumers = {
    hal: describeConsumer("hal", input),
    sal: describeConsumer("sal", input),
  };
  return {
    method: CONTEXT_BUDGET_VIEW_METHOD,
    budgetMethod: AE35_BUDGET_METHOD,
    estimatorMethod: AE35_ESTIMATOR_METHOD,
    profiles: CONTEXT_PROFILES,
    recommended:
      input.activeProfileWindowTokens === null ? null : recommendContextProfile(input.activeProfileWindowTokens),
    consumers,
    observations,
    notes: [
      `Profiles are allocation preferences in estimated tokens. The output reservation defaults to ${DEFAULT_OUTPUT_RESERVATION_TOKENS} tokens and is subtracted from a declared provider window before input limits are clamped. It does not impose a generation limit.`,
      "Requested allocations are what the profile asks for; effective allocations are what remains after the provider window (or the unknown-window fallback) is applied.",
      "HAL and SAL are configured and resolved independently; SAL never receives less solely because it is a reviewer.",
      missionId === null
        ? "No mission found: no context consumption has been observed yet."
        : `Observations come from the latest snapshot per consumer in up to ${runLimit} recent runs of mission ${missionId}.`,
    ],
  };
}
