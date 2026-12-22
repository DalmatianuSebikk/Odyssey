/**
 * M3.2B-3 — context budget resolution: quality-first profiles with independent
 * HAL/SAL configuration, requested-vs-effective clamping to a verified provider
 * window, a documented conservative fallback when the window is unknown, custom
 * values, and byte-for-byte preservation of the legacy limits when nothing is
 * configured.
 */
import { describe, expect, test } from "bun:test";
import {
  CONTEXT_PROFILES,
  CONTEXT_PROFILE_IDS,
  DEFAULT_OUTPUT_RESERVATION_TOKENS,
  UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS,
  type ContextLimits,
} from "../../src/contracts/index.ts";
import {
  AE35_BUDGET_METHOD,
  ContextBudgetError,
  parseContextBudgetConfiguration,
  recommendContextProfile,
  resolveContextBudget,
} from "../../src/ae35/index.ts";

const LEGACY: ContextLimits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };

/** An explicitly configured test value; it is not a claim about any provider. */
const LARGE_TEST_WINDOW = 200_000;

describe("legacy preservation", () => {
  test("without a profile the legacy limits are kept unchanged and nothing is allocated", () => {
    const legacy = resolveContextBudget({ consumer: "hal", configuration: null, legacyLimits: LEGACY });
    expect(legacy.mode).toBe("legacy");
    expect(legacy.limits).toEqual(LEGACY);
    expect(legacy.limits).not.toBe(LEGACY);
    expect(legacy.allocations).toBeNull();
    expect(legacy.profile).toBe("legacy");
    expect(legacy.fallbackApplied).toBe(false);
    expect(legacy.notes[0]).toContain("legacy limits apply");
  });

  test("HAL and SAL are independent: configuring SAL does not change HAL", () => {
    const hal = resolveContextBudget({ consumer: "hal", configuration: { sal: { profile: "research" } }, legacyLimits: LEGACY });
    const sal = resolveContextBudget({ consumer: "sal", configuration: { sal: { profile: "research" } }, legacyLimits: LEGACY, providerContextWindowTokens: LARGE_TEST_WINDOW });
    expect(hal.mode).toBe("legacy");
    expect(hal.limits).toEqual(LEGACY);
    expect(sal.mode).toBe("profile");
    expect(sal.limits.modelContextCapacity).toBe(CONTEXT_PROFILES.research.contextCapacity);
  });
});

describe("profiles", () => {
  test("the built-in profiles carry the documented knowledge budgets and intended use", () => {
    expect(CONTEXT_PROFILE_IDS).toEqual(["economy", "balanced", "research", "deep-review"]);
    expect(CONTEXT_PROFILES.economy.knowledgeBudget).toBe(4000);
    expect(CONTEXT_PROFILES.balanced.knowledgeBudget).toBe(16_000);
    expect(CONTEXT_PROFILES.research.knowledgeBudget).toBe(32_000);
    expect(CONTEXT_PROFILES["deep-review"].knowledgeBudget).toBe(48_000);
    expect(CONTEXT_PROFILES.balanced.intendedUse).toBe("General assessment");
    for (const id of CONTEXT_PROFILE_IDS) {
      const spec = CONTEXT_PROFILES[id];
      // A profile is internally consistent: soft <= hard <= capacity, every allocation positive.
      expect(spec.softBudget).toBeLessThanOrEqual(spec.hardLimit);
      expect(spec.hardLimit).toBeLessThanOrEqual(spec.contextCapacity);
      expect(spec.allocations.knowledge).toBe(spec.knowledgeBudget);
      for (const value of Object.values(spec.allocations)) expect(value).toBeGreaterThan(0);
    }
  });

  test("with a verified provider window that fits, requested and effective allocations are identical", () => {
    const resolved = resolveContextBudget({
      consumer: "hal",
      configuration: { hal: { profile: "research" } },
      legacyLimits: LEGACY,
      providerContextWindowTokens: LARGE_TEST_WINDOW,
    });
    expect(resolved.mode).toBe("profile");
    if (resolved.mode !== "profile") return;
    expect(resolved.limits).toEqual({ softBudget: 48_000, hardLimit: 64_000, modelContextCapacity: 80_000 });
    expect(resolved.requested).toEqual(resolved.effective);
    expect(resolved.allocations).toEqual(CONTEXT_PROFILES.research.allocations);
    expect(resolved.fallbackApplied).toBe(false);
    expect(resolved.providerContextWindowTokens).toBe(LARGE_TEST_WINDOW);
    expect(resolved.outputReservation).toBe(DEFAULT_OUTPUT_RESERVATION_TOKENS);
    expect(resolved.notes.join(" ")).toContain("minus 4096 reserved for output");
  });

  test("an unknown provider window applies the documented conservative fallback and says so", () => {
    const resolved = resolveContextBudget({ consumer: "sal", configuration: { sal: { profile: "deep-review" } }, legacyLimits: LEGACY });
    expect(resolved.mode).toBe("profile");
    if (resolved.mode !== "profile") return;
    expect(resolved.fallbackApplied).toBe(true);
    expect(resolved.providerContextWindowTokens).toBeNull();
    expect(resolved.limits).toEqual({ softBudget: 16_000, hardLimit: 16_000, modelContextCapacity: 16_000 });
    expect(resolved.effective?.knowledge).toBe(16_000);
    expect(resolved.requested?.knowledge).toBe(48_000);
    expect(resolved.notes.join(" ")).toContain("Provider context window unknown for SAL");
    expect(resolved.notes.join(" ")).toContain(`${UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS} tokens applied`);
    expect(resolved.notes.join(" ")).toContain("knowledge allocation clamped from 48000 to 16000");
  });

  test("a known provider window is clamped: capacity = window minus output reservation, then hard and soft", () => {
    const resolved = resolveContextBudget({
      consumer: "hal",
      configuration: { hal: { profile: "research", outputReservation: 2048 } },
      legacyLimits: LEGACY,
      providerContextWindowTokens: 50_000,
    });
    expect(resolved.mode).toBe("profile");
    if (resolved.mode !== "profile") return;
    expect(resolved.limits.modelContextCapacity).toBe(50_000 - 2048);
    expect(resolved.limits.hardLimit).toBe(50_000 - 2048);
    expect(resolved.limits.softBudget).toBe(50_000 - 2048);
    expect(resolved.effective?.knowledge).toBe(32_000);
    expect(resolved.effective?.mathematical).toBe(4_000);
    expect(resolved.fallbackApplied).toBe(false);
    expect(resolved.notes.join(" ")).toContain("context capacity clamped from 80000 to 47952");
  });

  test("known windows cannot fall back to a larger capacity when output consumes the window", () => {
    const resolve = (window: number) => resolveContextBudget({
      consumer: "hal", configuration: { hal: { profile: "economy" } },
      legacyLimits: LEGACY, providerContextWindowTokens: window,
    });
    for (const window of [4000, 4096]) {
      expect(() => resolve(window)).toThrow(/output reservation/);
    }
    expect(resolve(4097).limits.hardLimit).toBe(1);
  });

  test("custom values start from the balanced profile and are clamped like any other request", () => {
    const resolved = resolveContextBudget({
      consumer: "sal",
      configuration: { sal: { profile: "custom", custom: { knowledge: 5000, softBudget: 9000 } } },
      legacyLimits: LEGACY,
      providerContextWindowTokens: 24_000,
    });
    expect(resolved.mode).toBe("profile");
    if (resolved.mode !== "profile") return;
    expect(resolved.profile).toBe("custom");
    expect(resolved.requested).toEqual({
      softBudget: 9000,
      hardLimit: CONTEXT_PROFILES.balanced.hardLimit,
      contextCapacity: CONTEXT_PROFILES.balanced.contextCapacity,
      knowledge: 5000,
      mathematical: CONTEXT_PROFILES.balanced.allocations.mathematical,
      informational: CONTEXT_PROFILES.balanced.allocations.informational,
      historical: CONTEXT_PROFILES.balanced.allocations.historical,
      dependencies: CONTEXT_PROFILES.balanced.allocations.dependencies,
    });
    expect(resolved.limits).toEqual({ softBudget: 9000, hardLimit: 19_904, modelContextCapacity: 19_904 });
    expect(resolved.effective?.knowledge).toBe(5000);
    expect(resolved.notes.join(" ")).toContain("context capacity clamped from 40000 to 19904");
  });

  test("the economy profile fits the fallback capacity unchanged", () => {
    const resolved = resolveContextBudget({ consumer: "hal", configuration: { hal: { profile: "economy" } }, legacyLimits: LEGACY });
    expect(resolved.mode).toBe("profile");
    if (resolved.mode !== "profile") return;
    expect(resolved.fallbackApplied).toBe(true);
    expect(resolved.effective).toEqual(resolved.requested);
    expect(resolved.limits).toEqual({ softBudget: 8000, hardLimit: 12_000, modelContextCapacity: 16_000 });
  });
});

describe("configuration parsing", () => {
  test("unknown keys, consumers and profile names are rejected with actionable codes", () => {
    const capture = (fn: () => unknown): string => {
      try {
        fn();
      } catch (error) {
        if (error instanceof ContextBudgetError) return error.code;
        throw error;
      }
      throw new Error("expected ContextBudgetError");
    };
    expect(capture(() => parseContextBudgetConfiguration({ hal: { profile: "enormous" } }))).toBe("invalid-context-profile");
    expect(capture(() => parseContextBudgetConfiguration({ hal: { profile: "research", knowlege: 5 } }))).toBe("invalid-context-profile");
    expect(capture(() => parseContextBudgetConfiguration({ hal: { profile: "custom", custom: { tokens: 5 } } }))).toBe("invalid-context-customization");
    expect(capture(() => parseContextBudgetConfiguration({ hal: { profile: "research", outputReservation: 0 } }))).toBe("invalid-context-customization");
    expect(capture(() => parseContextBudgetConfiguration({ hla: { profile: "research" } }))).toBe("invalid-context-profile");
    expect(capture(() => parseContextBudgetConfiguration("research"))).toBe("invalid-context-profile");
  });

  test("valid configuration is parsed per consumer and missing consumers stay legacy", () => {
    expect(parseContextBudgetConfiguration(null)).toEqual({});
    expect(parseContextBudgetConfiguration({})).toEqual({});
    expect(parseContextBudgetConfiguration({ hal: { profile: "deep-review", outputReservation: 1024 }, sal: { profile: "custom", custom: { knowledge: 1234, historical: 7 } } })).toEqual({
      hal: { profile: "deep-review", outputReservation: 1024 },
      sal: { profile: "custom", custom: { knowledge: 1234, historical: 7 } },
    });
    expect(AE35_BUDGET_METHOD).toBe("ae35-context-profile-clamp-v1");
  });
});

describe("recommendation", () => {
  test("research is recommended when the configured window supports it; smaller windows step down; unknown is explicit", () => {
    expect(recommendContextProfile(LARGE_TEST_WINDOW).profile).toBe("research");
    expect(recommendContextProfile(CONTEXT_PROFILES.research.contextCapacity + DEFAULT_OUTPUT_RESERVATION_TOKENS).profile).toBe("research");
    expect(recommendContextProfile(CONTEXT_PROFILES.balanced.contextCapacity + DEFAULT_OUTPUT_RESERVATION_TOKENS).profile).toBe("balanced");
    expect(recommendContextProfile(20_000).profile).toBe("economy");
    const unknown = recommendContextProfile(null);
    expect(unknown.profile).toBe("balanced");
    expect(unknown.reason).toContain("unknown");
    expect(unknown.reason).toContain("Research is recommended once a verified window");
  });
});

test("invalid customized limits cannot silently fall back to larger defaults", () => {
  for (const value of [0, -1, 0.1, "100", null, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    expect(()=>parseContextBudgetConfiguration({hal:{profile:"custom",custom:{hardLimit:value}}})).toThrow();
  }
  expect(()=>parseContextBudgetConfiguration({hal:{profile:"constructor"}})).toThrow();
});

test("Continuity resolves declared chat windows separately from explicit workspace caps",async()=>{
 const api=await import("../../src/ae35/budget.ts");
 expect(typeof api.conversationLimits).toBe("function");
 expect(api.conversationLimits(LEGACY,128000,true)).toMatchObject({softBudget:24000,hardLimit:32000});
 expect(api.conversationLimits(LEGACY,16000,true)).toMatchObject({hardLimit:11904});
 expect(api.conversationLimits(LEGACY,9000,true).hardLimit).toBe(4904);
 expect(api.conversationLimits(LEGACY,4096,true).hardLimit).toBe(1);
 expect(api.conversationLimits(LEGACY,128000,false)).toEqual(LEGACY);
 expect(api.conversationLimits(LEGACY,null,false)).toEqual(LEGACY);
});
