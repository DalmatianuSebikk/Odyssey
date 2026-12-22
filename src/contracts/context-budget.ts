import type { ContextLimits, ContextProvenanceRecord } from "./types.ts";

// ---------------------------------------------------------------------------
// Context budget profiles (M3.2B-3)
//
// Quality-first context management: assessment correctness, relevant
// information and evidence completeness take priority over minimizing token
// consumption. A profile expresses operator PREFERENCES in estimated tokens
// (AE-35 estimator units, `utf8-bytes-div4-ceil-v1`). They are not claims about
// any provider's supported context window: the effective limits are always
// clamped to the configured provider limit when it is known, and to a
// documented conservative fallback when it is not.
// ---------------------------------------------------------------------------

export type ContextProfileId = "economy" | "balanced" | "research" | "deep-review";

export type ContextConsumer = "hal" | "sal";

/** Snapshots are supplied in commit order. Records predating separate reviews belong to HAL. */
export function latestContextSnapshot(
  snapshots: readonly ContextProvenanceRecord[],
  consumer: ContextConsumer = "hal",
): ContextProvenanceRecord | null {
  return snapshots.findLast(snapshot => (snapshot.consumer ?? "hal") === consumer) ?? null;
}

/**
 * Discretionary per-category allowances in estimated tokens. Mandatory policy
 * instructions and admitted required evidence are never governed by these
 * allocations; AE-35 includes them first and records every omission.
 */
export interface ContextAllocations {
  /** Reviewed reference sections and documents. */
  readonly knowledge: number;
  /** Validated deterministic results of the run. */
  readonly mathematical: number;
  /** Approved informational MCP responses. */
  readonly informational: number;
  /** Bounded historical assessment context (same mission). */
  readonly historical: number;
  /** Evidence dependency summary. */
  readonly dependencies: number;
}

export interface ContextProfileSpec {
  readonly id: ContextProfileId;
  readonly label: string;
  readonly intendedUse: string;
  /** Headline knowledge budget per model (estimated tokens). */
  readonly knowledgeBudget: number;
  readonly allocations: ContextAllocations;
  readonly softBudget: number;
  readonly hardLimit: number;
  /** Requested effective context capacity before provider clamping. */
  readonly contextCapacity: number;
}

export interface ContextCustomization {
  readonly knowledge?: number;
  readonly mathematical?: number;
  readonly informational?: number;
  readonly historical?: number;
  readonly dependencies?: number;
  readonly softBudget?: number;
  readonly hardLimit?: number;
  readonly contextCapacity?: number;
}

/** Per-consumer context configuration. HAL and SAL are configured independently. */
export interface ConsumerContextConfig {
  readonly profile: ContextProfileId | "custom" | "automatic";
  /** Optional explicit generation limit, independent of input allocation. */
  readonly generationLimit?: number;
  readonly custom?: ContextCustomization;
  /** Tokens reserved for model output; subtracted from a known provider window. */
  readonly outputReservation?: number;
}

export type ContextBudgetConfiguration = Readonly<
  Partial<Record<ContextConsumer, ConsumerContextConfig>>
>;

export interface ContextBudgetRequested {
  readonly softBudget: number;
  readonly hardLimit: number;
  readonly contextCapacity: number;
  readonly knowledge: number;
  readonly mathematical: number;
  readonly informational: number;
  readonly historical: number;
  readonly dependencies: number;
}

interface ContextBudgetResolutionBase {
  readonly consumer: ContextConsumer;
  /** Effective `ContextLimits` to pin on the run. */
  readonly limits: ContextLimits;
  /** Verified provider context window in tokens, when configured; null = unknown. */
  readonly providerContextWindowTokens: number | null;
  readonly outputReservation: number;
  readonly generationLimit?: number;
  /** Explicit unknown suppresses a stale model declaration. */
  readonly generationWindow?: number | null;
  /** True when the provider window is unknown and the conservative fallback was applied. */
  readonly fallbackApplied: boolean;
  readonly notes: readonly string[];
}

/**
 * Legacy mode: no profile configured for the consumer. The pre-M3.2B-3 limits are
 * kept unchanged and AE-35 applies its whole-file soft-budget behaviour.
 */
export interface LegacyContextBudgetResolution extends ContextBudgetResolutionBase {
  readonly mode: "legacy";
  readonly profile: "legacy";
  readonly allocations: null;
  readonly requested: null;
  readonly effective: null;
}

/**
 * Profile mode: requested allocations against what became effective after
 * clamping to the provider window (or the documented fallback).
 */
export interface ProfileContextBudgetResolution extends ContextBudgetResolutionBase {
  readonly mode: "profile";
  readonly profile: ContextProfileId | "custom";
  readonly allocations: ContextAllocations;
  readonly requested: ContextBudgetRequested;
  readonly effective: ContextBudgetRequested;
}

export type ContextBudgetResolution = LegacyContextBudgetResolution | ProfileContextBudgetResolution;

/** Estimated-token budgets of the built-in profiles (illustrative allocation preferences). */
export const CONTEXT_PROFILES: Readonly<Record<ContextProfileId, ContextProfileSpec>> = {
  economy: {
    id: "economy",
    label: "Economy",
    intendedUse: "Small assessments",
    knowledgeBudget: 4000,
    allocations: { knowledge: 4000, mathematical: 2000, informational: 1500, historical: 1500, dependencies: 800 },
    softBudget: 8000,
    hardLimit: 12000,
    contextCapacity: 16000,
  },
  balanced: {
    id: "balanced",
    label: "Balanced",
    intendedUse: "General assessment",
    knowledgeBudget: 16000,
    allocations: { knowledge: 16000, mathematical: 3000, informational: 2500, historical: 2500, dependencies: 1000 },
    softBudget: 24000,
    hardLimit: 32000,
    contextCapacity: 40000,
  },
  research: {
    id: "research",
    label: "Research",
    intendedUse: "Knowledge-rich research (recommended when the provider allows it)",
    knowledgeBudget: 32000,
    allocations: { knowledge: 32000, mathematical: 4000, informational: 3000, historical: 3000, dependencies: 1200 },
    softBudget: 48000,
    hardLimit: 64000,
    contextCapacity: 80000,
  },
  "deep-review": {
    id: "deep-review",
    label: "Deep review",
    intendedUse: "Extensive review",
    knowledgeBudget: 48000,
    allocations: { knowledge: 48000, mathematical: 6000, informational: 4000, historical: 4000, dependencies: 1500 },
    softBudget: 72000,
    hardLimit: 96000,
    contextCapacity: 120000,
  },
};

export const CONTEXT_PROFILE_IDS: readonly ContextProfileId[] = [
  "economy",
  "balanced",
  "research",
  "deep-review",
];

export const DEFAULT_OUTPUT_RESERVATION_TOKENS = 4096;

/**
 * Conservative effective capacity used when the configured provider's context
 * window is unknown. It equals the pre-M3.2B-3 default `modelContextCapacity`.
 * It is not a claim about any provider; it only bounds what ODYSSEY will send
 * without a verified limit.
 */
export const UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS = 16000;

export function isContextProfileId(value: unknown): value is ContextProfileId {
  return typeof value === "string" && (CONTEXT_PROFILE_IDS as readonly string[]).includes(value);
}

export function isContextConsumer(value: unknown): value is ContextConsumer {
  return value === "hal" || value === "sal";
}

export function explicitReferenceOmissions(...snapshots: (ContextProvenanceRecord | null | undefined)[]): string[] {
  return snapshots.flatMap(snapshot =>
    (snapshot?.knowledgeSelection?.explicitOmissions ?? []).map(reason =>
      (snapshot?.consumer ?? "hal").toUpperCase() + " — " + reason));
}
