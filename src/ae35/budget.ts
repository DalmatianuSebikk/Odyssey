/**
 * Context budget resolution (M3.2B-3): quality-first, configurable, per consumer.
 *
 * HAL and SAL resolve their budgets independently from a profile (economy,
 * balanced, research, deep-review) or custom values. A profile expresses
 * requested allocations; the effective limits are clamped to
 *   - the configured provider context window minus the output reservation,
 *     when that window is known, or
 *   - a documented conservative fallback when it is unknown.
 * No existing configuration changes silently: without a profile the pre-M3.2B-3
 * limits (`legacy` mode) are kept byte for byte.
 *
 * Estimated tokens (AE-35 estimator) and provider-reported usage are separate
 * quantities; nothing here reads or claims provider-reported numbers.
 */
import {
  CONTEXT_PROFILES,
  DEFAULT_OUTPUT_RESERVATION_TOKENS,
  UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS,
  type ContextAllocations,
  type ContextBudgetConfiguration,
  type ContextBudgetRequested,
  type ContextBudgetResolution,
  type ContextConsumer,
  type ContextCustomization,
  type ContextLimits,
  type ContextProfileId,
  type ConsumerContextConfig,
} from "../contracts/index.ts";

export const AE35_BUDGET_METHOD = "ae35-context-profile-clamp-v1";

export interface ResolveContextBudgetInput {
  readonly consumer: ContextConsumer;
  /** Per-consumer configuration; absent consumer entry → legacy mode. */
  readonly configuration: ContextBudgetConfiguration | null;
  /** Effective limits used when no profile is configured (existing behaviour). */
  readonly legacyLimits: ContextLimits;
  /** A resume may tighten a profile. No component may exceed the authorized run limits. */
  readonly resumeLimits?: ContextLimits;
  /**
   * Verified provider context window in tokens, or null when unknown. Must come
   * from an explicitly configured, operator-verified value; never assumed.
   */
  readonly providerContextWindowTokens?: number | null;
}

function positiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export class ContextBudgetError extends Error {
  readonly code: "invalid-context-profile" | "invalid-context-customization";
  constructor(code: "invalid-context-profile" | "invalid-context-customization", message: string) {
    super(message);
    this.name = "ContextBudgetError";
    this.code = code;
  }
}

/**
 * Parse a per-consumer configuration from untrusted JSON (settings file, CLI).
 * Unknown fields other than the documented ones are rejected so a typo cannot
 * silently select the wrong profile.
 */
export function parseConsumerContextConfig(
  value: unknown,
  consumer: ContextConsumer,
): ConsumerContextConfig | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ContextBudgetError("invalid-context-profile", `Context configuration for ${consumer} must be an object.`);
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!["profile", "custom", "outputReservation", "generationLimit"].includes(key)) {
      throw new ContextBudgetError("invalid-context-profile", `Unknown context configuration key "${key}" for ${consumer}.`);
    }
  }
  const profile = record["profile"];
  if (typeof profile !== "string" || !(profile === "automatic" || profile === "custom" || Object.hasOwn(CONTEXT_PROFILES, profile))) {
    throw new ContextBudgetError(
      "invalid-context-profile",
      `Context profile for ${consumer} must be one of automatic, economy, balanced, research, deep-review or custom.`,
    );
  }
  const generationLimit = positiveInt(record["generationLimit"]);
  if (record["generationLimit"] !== undefined && generationLimit === null) {
    throw new ContextBudgetError("invalid-context-customization", `generationLimit for ${consumer} must be a positive safe integer.`);
  }
  if (profile === "automatic" && (record["custom"] !== undefined || record["outputReservation"] !== undefined)) {
    throw new ContextBudgetError("invalid-context-customization", "Choose an input profile to customize headroom or allocations.");
  }
  const customRaw = record["custom"];
  let custom: ContextCustomization | undefined;
  if (customRaw !== undefined && customRaw !== null) {
    if (typeof customRaw !== "object" || Array.isArray(customRaw)) {
      throw new ContextBudgetError("invalid-context-customization", `Custom context values for ${consumer} must be an object.`);
    }
    const customRecord = customRaw as Record<string, unknown>;
    const allowed = ["knowledge", "mathematical", "informational", "historical", "dependencies", "softBudget", "hardLimit", "contextCapacity"];
    for (const key of Object.keys(customRecord)) {
      if (!allowed.includes(key)) {
        throw new ContextBudgetError("invalid-context-customization", `Unknown custom context value "${key}" for ${consumer}.`);
      }
    }
    custom = {};
    for (const key of allowed) {
      if (!Object.hasOwn(customRecord, key)) continue;
      const parsed = positiveInt(customRecord[key]);
      if (parsed === null) {
        throw new ContextBudgetError("invalid-context-customization", `Custom ${key} for ${consumer} must be a positive integer.`);
      }
      (custom as Record<string, number>)[key] = parsed;
    }
  }
  const outputReservationRaw = record["outputReservation"];
  const outputReservation =
    outputReservationRaw === undefined ? undefined : positiveInt(outputReservationRaw);
  if (outputReservationRaw !== undefined && outputReservation === null) {
    throw new ContextBudgetError("invalid-context-customization", `outputReservation for ${consumer} must be a positive integer.`);
  }
  return {
    profile: profile as ConsumerContextConfig["profile"],
    ...(generationLimit === null ? {} : {generationLimit}),
    ...(custom !== undefined ? { custom } : {}),
    ...(outputReservation !== undefined && outputReservation !== null ? { outputReservation } : {}),
  };
}

export function parseContextBudgetConfiguration(value: unknown): ContextBudgetConfiguration {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ContextBudgetError("invalid-context-profile", "Context budget configuration must be an object.");
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "hal" && key !== "sal") {
      throw new ContextBudgetError("invalid-context-profile", `Unknown context configuration consumer "${key}".`);
    }
  }
  const configuration: Partial<Record<ContextConsumer, ConsumerContextConfig>> = {};
  const hal = parseConsumerContextConfig(record["hal"], "hal");
  const sal = parseConsumerContextConfig(record["sal"], "sal");
  if (hal !== null) configuration.hal = hal;
  if (sal !== null) configuration.sal = sal;
  return configuration;
}

function resolveRequested(profile: ContextProfileId | "custom", custom: ContextCustomization = {}): ContextBudgetRequested {
  const base = profile === "custom" ? CONTEXT_PROFILES.balanced : CONTEXT_PROFILES[profile];
  return {
    softBudget: custom.softBudget ?? base.softBudget,
    hardLimit: custom.hardLimit ?? base.hardLimit,
    contextCapacity: custom.contextCapacity ?? base.contextCapacity,
    knowledge: custom.knowledge ?? base.allocations.knowledge,
    mathematical: custom.mathematical ?? base.allocations.mathematical,
    informational: custom.informational ?? base.allocations.informational,
    historical: custom.historical ?? base.allocations.historical,
    dependencies: custom.dependencies ?? base.allocations.dependencies,
  };
}

/**
 * Resolve the effective context limits and allocations for one consumer.
 * Legacy mode (no configuration for the consumer) returns the legacy limits
 * unchanged and no allocations.
 */
export function resolveContextBudget(input: ResolveContextBudgetInput): ContextBudgetResolution {
  const consumer = input.consumer;
  const config = input.configuration?.[consumer] ?? null;
  const notes: string[] = [];
  const generation = {
    ...(config?.generationLimit === undefined ? {} : {generationLimit: config.generationLimit}),
    ...(input.providerContextWindowTokens === undefined ? {} : {generationWindow: input.providerContextWindowTokens}),
  };
  if (config === null || config.profile === "automatic") {
    return {
      ...generation,
      mode: "legacy",
      consumer,
      profile: "legacy",
      limits: { ...input.legacyLimits },
      allocations: null,
      requested: null,
      effective: null,
      providerContextWindowTokens: null,
      outputReservation: 0,
      fallbackApplied: false,
      notes: [
        `No context profile configured for ${consumer.toUpperCase()}; legacy limits apply (soft ${input.legacyLimits.softBudget}, hard ${input.legacyLimits.hardLimit}, capacity ${input.legacyLimits.modelContextCapacity} estimated tokens).`,
      ],
    };
  }

  const requested = resolveRequested(config.profile, config.custom);
  const providerWindow = positiveInt(input.providerContextWindowTokens);
  const outputReservation = config.outputReservation ?? DEFAULT_OUTPUT_RESERVATION_TOKENS;
  const fallbackApplied = providerWindow === null;

  let providerCapacity: number;
  if (providerWindow === null) {
    providerCapacity = UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS;
    notes.push(
      `Provider context window unknown for ${consumer.toUpperCase()}; conservative fallback capacity ${UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS} tokens applied. Configure a verified context window to use larger allocations.`,
    );
  } else {
    if (providerWindow <= outputReservation) {
      throw new ContextBudgetError("invalid-context-customization",
        `${consumer.toUpperCase()} provider window (${providerWindow}) must exceed the output reservation (${outputReservation}).`);
    }
    providerCapacity = providerWindow - outputReservation;
    notes.push(`Provider context window ${providerWindow} tokens minus ${outputReservation} reserved for output = ${providerCapacity} tokens for input.`);
  }

  const ceiling = input.resumeLimits;
  const contextCapacity = Math.min(requested.contextCapacity, providerCapacity, ceiling?.modelContextCapacity ?? Infinity);
  const hardLimit = Math.min(requested.hardLimit, contextCapacity, ceiling?.hardLimit ?? Infinity);
  const softBudget = Math.min(requested.softBudget, hardLimit, ceiling?.softBudget ?? Infinity);
  if (ceiling) {
    notes.push(`Resume limits applied before dispatch (soft ${softBudget}, hard ${hardLimit}, capacity ${contextCapacity}).`);
  }
  const clamp = (value: number): number => Math.min(value, hardLimit);
  const effective: ContextBudgetRequested = {
    softBudget,
    hardLimit,
    contextCapacity,
    knowledge: clamp(requested.knowledge),
    mathematical: clamp(requested.mathematical),
    informational: clamp(requested.informational),
    historical: clamp(requested.historical),
    dependencies: clamp(requested.dependencies),
  };
  for (const key of ["knowledge", "mathematical", "informational", "historical", "dependencies"] as const) {
    if (effective[key] < requested[key]) {
      notes.push(`${key} allocation clamped from ${requested[key]} to ${effective[key]} estimated tokens by the effective context limit.`);
    }
  }
  if (contextCapacity < requested.contextCapacity) {
    notes.push(`context capacity clamped from ${requested.contextCapacity} to ${contextCapacity} tokens.`);
  }
  const allocations: ContextAllocations = {
    knowledge: effective.knowledge,
    mathematical: effective.mathematical,
    informational: effective.informational,
    historical: effective.historical,
    dependencies: effective.dependencies,
  };
  return {
    mode: "profile",
    ...generation,
    consumer,
    profile: config.profile,
    limits: { softBudget, hardLimit, modelContextCapacity: contextCapacity },
    allocations,
    requested,
    effective,
    providerContextWindowTokens: providerWindow,
    outputReservation,
    fallbackApplied,
    notes,
  };
}

/**
 * Recommended profile for a provider window: research when compatible with
 * the configured provider, balanced for smaller known windows, economy for
 * very small ones. With an unknown window the recommendation is `balanced`
 * with the explicit note that the fallback capacity clamps it.
 */
export function recommendContextProfile(providerContextWindowTokens: number | null): {
  readonly profile: ContextProfileId;
  readonly reason: string;
} {
  if (providerContextWindowTokens === null) {
    return {
      profile: "balanced",
      reason: `Provider context window unknown; ${UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS}-token fallback capacity applies. Research is recommended once a verified window of at least ${CONTEXT_PROFILES.research.contextCapacity + DEFAULT_OUTPUT_RESERVATION_TOKENS} tokens is configured.`,
    };
  }
  const inputCapacity = providerContextWindowTokens - DEFAULT_OUTPUT_RESERVATION_TOKENS;
  if (inputCapacity >= CONTEXT_PROFILES.research.contextCapacity) {
    return { profile: "research", reason: "Provider window supports the Research profile (recommended for knowledge-rich assessment)." };
  }
  if (inputCapacity >= CONTEXT_PROFILES.balanced.contextCapacity) {
    return { profile: "balanced", reason: "Provider window supports the Balanced profile but not Research." };
  }
  return { profile: "economy", reason: "Provider window supports only the Economy profile." };
}

/** The adapter's existing outputReservation field is an explicit wire maximum.
 * Never populate it from the input compiler's headroom. */
export function generationOptions(budget: ContextBudgetResolution) {
  return {
    ...(budget.generationLimit === undefined ? {} : {outputReservation: budget.generationLimit}),
    ...(budget.generationWindow === undefined ? {} : {generationWindow: budget.generationWindow}),
  };
}

/** Chat has a separate default from reproducible, pinned assessment budgets.
 * Leave explicit ceilings intact and reserve room for generation on declared windows. */
export function conversationLimits(legacy:ContextLimits, window:number|null|undefined, automatic:boolean):ContextLimits {
  const capacity=positiveInt(window);
  if(!automatic && !capacity)return legacy;
  const available=Math.max(1,(capacity??UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS)-DEFAULT_OUTPUT_RESERVATION_TOKENS);
  const target=automatic ? (capacity?CONTEXT_PROFILES.balanced:CONTEXT_PROFILES.economy) : legacy;
  const hardLimit=Math.min(target.hardLimit,available,automatic?Infinity:legacy.modelContextCapacity);
  return {softBudget:Math.min(target.softBudget,hardLimit),hardLimit,
    modelContextCapacity:automatic?available:Math.min(legacy.modelContextCapacity,available)};
}
