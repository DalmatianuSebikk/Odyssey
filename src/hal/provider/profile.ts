import { existsSync, readFileSync } from "node:fs";
import type { HalProtocol } from "../../contracts/index.ts";

export interface ProviderProfile {
  readonly id: string;
  readonly label: string;
  readonly protocol: HalProtocol;
  readonly baseUrl: string;
  readonly model: string;
  /** Environment variable name holding the credential; null only for local unauthenticated servers. */
  readonly apiKeyEnv: string | null;
  /** Header carrying the credential (default: "Authorization" for openai-compatible, "x-api-key" for anthropic). */
  readonly authHeader?: string;
  /** Prefix prepended to the credential value (default: "Bearer " for openai-compatible, "" for anthropic). */
  readonly authPrefix?: string;
  /** Non-secret additional HTTP headers (secret-looking header names are rejected). */
  readonly headers?: Readonly<Record<string, string>>;
  /** Non-secret extra JSON body parameters (e.g. { thinking: { type: "enabled" } }). */
  readonly extraBody?: Readonly<Record<string, unknown>>;
  /** Whether to send OpenAI `stream_options: { include_usage: true }` during SSE streaming. */
  readonly includeStreamUsage?: boolean;
  /** Retry count for transient 429/5xx/timeout responses (0..5; default 1). */
  readonly maxRetries?: number;
  /** Per-request timeout in milliseconds (1000..300000; default 60000). */
  readonly timeoutMs?: number;
  /** Optional known models shown when listing profile suggestions (never presented as live API output). */
  readonly suggestedModels?: readonly string[];
  readonly notes?: string;
  /**
   * M3.2B-3: operator-declared context window of the profile's model, in tokens.
   * ODYSSEY never infers or hard-codes a model's limit. Absent or null means
   * "unknown" and context profiles fall back to a documented conservative
   * capacity. This also sizes the remaining reply on protocols requiring a maximum.
   */
  readonly contextWindowTokens?: number | null;
}

export interface HalConfigFile {
  readonly defaultProfile?: string;
  readonly profiles?: Readonly<Record<string, ProviderProfile>>;
}

export interface ProviderProfileOverrides {
  readonly protocol?: HalProtocol;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly apiKeyEnv?: string | null;
  readonly extraBody?: Readonly<Record<string, unknown>>;
  readonly maxRetries?: number;
  readonly timeoutMs?: number;
  /** Overrides the profile's declared context window (null = explicitly unknown). */
  readonly contextWindowTokens?: number | null;
}

export interface EffectiveProviderSettingsSnapshot {
  readonly profileId: string;
  readonly label: string;
  readonly protocol: HalProtocol;
  readonly baseUrl: string;
  readonly host: string;
  readonly model: string;
  readonly apiKeyEnv: string | null;
  readonly authHeader: string;
  readonly extraHeaderNames: readonly string[];
  readonly maxRetries: number;
  readonly timeoutMs: number;
  readonly notes: string | null;
  /** Declared model context window in tokens; null when unknown (never inferred). */
  readonly contextWindowTokens: number | null;
}

export const DEFAULT_PROVIDER_TIMEOUT_MS = 60_000;
export const DEFAULT_PROVIDER_MAX_RETRIES = 0;
export const MAX_PROVIDER_RETRIES = 5;
export const MIN_PROVIDER_TIMEOUT_MS = 1_000;
export const MAX_PROVIDER_TIMEOUT_MS = 900_000;
// A step is cut only when the provider sends nothing for this long; see ADR 0083.
export const PROVIDER_IDLE_TIMEOUT_MS = 120_000;

/**
 * Built-in non-secret provider presets.
 * Operators supply credentials solely via environment variables at runtime
 * and may define additional custom profiles in `.odyssey/hal.json`.
 */
export const BUILTIN_PROVIDER_PROFILES: Readonly<Record<string, ProviderProfile>> = {
  "zai-coding": {
    id: "zai-coding",
    label: "Z.AI GLM Coding Plan (OpenAI-compatible)",
    protocol: "openai-compatible",
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    model: "glm-5.4",
    apiKeyEnv: "ZAI_API_KEY",
    includeStreamUsage: false,
    maxRetries: 0,
    timeoutMs: 240_000,
    suggestedModels: ["glm-5.4", "glm-5.3", "glm-5.3-flash"],
    notes:
      "Targets Z.AI's dedicated GLM Coding Plan OpenAI-compatible endpoint (/api/coding/paas/v4, not pay-as-you-go /api/paas/v4). Check Z.AI Coding Plan terms for permitted clients.",
  },
  "zai-coding-anthropic": {
    id: "zai-coding-anthropic",
    label: "Z.AI GLM Coding Plan (Anthropic-compatible)",
    protocol: "anthropic",
    baseUrl: "https://api.z.ai/api/anthropic",
    model: "glm-5.4",
    apiKeyEnv: "ZAI_API_KEY",
    maxRetries: 0,
    timeoutMs: 240_000,
    suggestedModels: ["glm-5.4", "glm-5.3", "glm-5.3-flash"],
    notes:
      "Targets Z.AI's dedicated GLM Coding Plan Anthropic-compatible endpoint (/api/anthropic). Check Z.AI Coding Plan terms for permitted clients.",
  },
  openai: {
    id: "openai",
    label: "OpenAI API (OpenAI-compatible)",
    protocol: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKeyEnv: "OPENAI_API_KEY",
    includeStreamUsage: true,
    maxRetries: 0,
    timeoutMs: 240_000,
    suggestedModels: ["gpt-4.1", "gpt-4.1-mini", "gpt-5-mini"],
    notes: "Standard OpenAI Chat Completions API endpoint.",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic API (Claude)",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-6",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    maxRetries: 0,
    timeoutMs: 240_000,
    suggestedModels: ["claude-sonnet-4-6", "claude-opus-4-6", "claude-haiku-4-5"],
    notes: "Standard Anthropic Messages API endpoint.",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter (OpenAI-compatible)",
    protocol: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "qwen/qwen3-32b",
    apiKeyEnv: "OPENROUTER_API_KEY",
    includeStreamUsage: true,
    maxRetries: 0,
    timeoutMs: 240_000,
    suggestedModels: ["qwen/qwen3-32b", "deepseek/deepseek-r1", "anthropic/claude-sonnet-4-6", "google/gemini-2.5-pro"],
    notes: "OpenRouter multi-model OpenAI-compatible gateway.",
  },
  "google-gemini": {
    id: "google-gemini",
    label: "Google Gemini (OpenAI-compatible)",
    protocol: "openai-compatible",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    apiKeyEnv: "GEMINI_API_KEY",
    includeStreamUsage: true,
    maxRetries: 0,
    timeoutMs: 240_000,
    suggestedModels: ["gemini-2.5-pro", "gemini-2.5-flash"],
    notes: "Google Gemini OpenAI-compatible Chat Completions endpoint.",
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek API (OpenAI-compatible)",
    protocol: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    includeStreamUsage: true,
    maxRetries: 0,
    timeoutMs: 240_000,
    suggestedModels: ["deepseek-chat", "deepseek-reasoner"],
    notes: "DeepSeek OpenAI-compatible API endpoint.",
  },
  "local-openai": {
    id: "local-openai",
    label: "Local OpenAI-compatible Server (loopback)",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "llama3.2",
    apiKeyEnv: null,
    includeStreamUsage: true,
    maxRetries: 0,
    timeoutMs: 900_000,
    notes:
      "Loopback OpenAI-compatible inference server (e.g. Ollama, LM Studio, vLLM); no external egress.",
  },
  "local-lmstudio": {
    id: "local-lmstudio",
    label: "LM Studio (loopback :1234)",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:1234/v1",
    model: "qwen2.5-7b-instruct",
    apiKeyEnv: null,
    includeStreamUsage: true,
    maxRetries: 0,
    timeoutMs: 900_000,
    notes: "Loopback LM Studio OpenAI-compatible server on port 1234; no external egress.",
  },
  "local-mlx": {
    id: "local-mlx",
    label: "MLX / llama.cpp Server (loopback :8080)",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "qwen",
    apiKeyEnv: null,
    includeStreamUsage: true,
    maxRetries: 0,
    timeoutMs: 900_000,
    notes: "Loopback MLX (mlx_lm.server / mlx_vlm.server) or llama.cpp OpenAI-compatible server on port 8080; no external egress.",
  },
};

const FORBIDDEN_SECRET_CONFIG_KEYS = new Set([
  "apikey",
  "api_key",
  "secret",
  "secretkey",
  "secret_key",
  "token",
  "accesstoken",
  "access_token",
  "password",
  "authorization",
  "bearer",
  "credential",
  "credentials",
]);

const FORBIDDEN_SECRET_HEADER_PATTERN =
  /^(authorization|proxy-authorization|x-api-key|api-key|apikey|cookie|set-cookie|x-auth-token|x-access-token)$/i;

const ENV_NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class HalConfigError extends Error {
  readonly code:
    | "invalid-config-json"
    | "invalid-config-schema"
    | "secret-in-config-denied"
    | "secret-header-in-config-denied"
    | "unknown-profile"
    | "invalid-profile";

  constructor(code: HalConfigError["code"], message: string) {
    super(message);
    this.name = "HalConfigError";
    this.code = code;
  }
}

export function extractProviderHost(baseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new HalConfigError(
      "invalid-profile",
      `Provider baseUrl "${baseUrl}" is not a valid absolute URL.`,
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new HalConfigError(
      "secret-in-config-denied",
      "Provider baseUrl must not contain embedded credentials.",
    );
  }
  const scheme = parsed.protocol.toLowerCase();
  if (scheme !== "https:" && scheme !== "http:") {
    throw new HalConfigError(
      "invalid-profile",
      `Provider baseUrl scheme "${scheme}" must be https: or http:.`,
    );
  }
  return parsed.host.toLowerCase();
}

function rejectSecretKeys(obj: Record<string, unknown>, context: string): void {
  for (const key of Object.keys(obj)) {
    const normalized = key.trim().toLowerCase();
    if (FORBIDDEN_SECRET_CONFIG_KEYS.has(normalized)) {
      throw new HalConfigError(
        "secret-in-config-denied",
        `Refusing to load HAL config: secret-like key "${key}" is forbidden in ${context}. Use "apiKeyEnv" to reference an environment variable name instead.`,
      );
    }
  }
}

function validateHeaders(
  rawHeaders: unknown,
  context: string,
): Readonly<Record<string, string>> | undefined {
  if (rawHeaders === undefined) {
    return undefined;
  }
  if (!isPlainObject(rawHeaders)) {
    throw new HalConfigError("invalid-config-schema", `${context}.headers must be a plain object.`);
  }
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(rawHeaders)) {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      throw new HalConfigError("invalid-config-schema", `${context}.headers contains an empty header name.`);
    }
    if (FORBIDDEN_SECRET_HEADER_PATTERN.test(trimmed) || /secret|token|password/i.test(trimmed)) {
      throw new HalConfigError(
        "secret-header-in-config-denied",
        `Refusing to load HAL config: header "${trimmed}" in ${context}.headers may carry credentials. Use "apiKeyEnv" and "authHeader" instead.`,
      );
    }
    if (typeof value !== "string") {
      throw new HalConfigError(
        "invalid-config-schema",
        `${context}.headers["${trimmed}"] must be a string.`,
      );
    }
    out[trimmed] = value;
  }
  return out;
}

export function validateProviderProfile(profile: ProviderProfile): ProviderProfile {
  if (typeof profile.id !== "string" || profile.id.trim().length === 0) {
    throw new HalConfigError("invalid-profile", "Provider profile id must be a non-empty string.");
  }
  if (profile.protocol !== "openai-compatible" && profile.protocol !== "anthropic") {
    throw new HalConfigError(
      "invalid-profile",
      `Provider profile "${profile.id}" protocol must be "openai-compatible" or "anthropic".`,
    );
  }
  extractProviderHost(profile.baseUrl);
  if (typeof profile.model !== "string" || profile.model.trim().length === 0) {
    throw new HalConfigError(
      "invalid-profile",
      `Provider profile "${profile.id}" model must be a non-empty string.`,
    );
  }
  if (profile.apiKeyEnv !== null) {
    if (typeof profile.apiKeyEnv !== "string" || !ENV_NAME_PATTERN.test(profile.apiKeyEnv)) {
      throw new HalConfigError(
        "invalid-profile",
        `Provider profile "${profile.id}" apiKeyEnv must be an environment variable name (e.g. ZAI_API_KEY) or null, never an inline secret.`,
      );
    }
  }
  if (profile.maxRetries !== undefined) {
    if (
      !Number.isInteger(profile.maxRetries) ||
      profile.maxRetries < 0 ||
      profile.maxRetries > MAX_PROVIDER_RETRIES
    ) {
      throw new HalConfigError(
        "invalid-profile",
        `Provider profile "${profile.id}" maxRetries must be an integer between 0 and ${MAX_PROVIDER_RETRIES}.`,
      );
    }
  }
  if (profile.timeoutMs !== undefined) {
    if (
      !Number.isInteger(profile.timeoutMs) ||
      profile.timeoutMs < MIN_PROVIDER_TIMEOUT_MS ||
      profile.timeoutMs > MAX_PROVIDER_TIMEOUT_MS
    ) {
      throw new HalConfigError(
        "invalid-profile",
        `Provider profile "${profile.id}" timeoutMs must be an integer between ${MIN_PROVIDER_TIMEOUT_MS} and ${MAX_PROVIDER_TIMEOUT_MS}.`,
      );
    }
  }
  if (profile.headers !== undefined) {
    validateHeaders(profile.headers, `profile "${profile.id}"`);
  }
  if (profile.contextWindowTokens !== undefined && profile.contextWindowTokens !== null) {
    if (!Number.isInteger(profile.contextWindowTokens) || profile.contextWindowTokens <= 0) {
      throw new HalConfigError(
        "invalid-profile",
        `Provider profile "${profile.id}" contextWindowTokens must be a positive integer (declared model context window) or null.`,
      );
    }
  }
  return profile;
}

function parseContextWindowTokens(
  raw: unknown,
  context: string,
): { readonly value: number | null | undefined } {
  if (raw === undefined) {
    return { value: undefined };
  }
  if (raw === null) {
    return { value: null };
  }
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) {
    return { value: raw };
  }
  throw new HalConfigError(
    "invalid-config-schema",
    `${context} contextWindowTokens must be a positive integer or null (unknown).`,
  );
}

/**
 * Parse a non-secret HAL configuration JSON file (e.g. `.odyssey/hal.json`).
 * Rejects embedded API keys or secret headers.
 */
export function parseHalConfigJson(rawJson: string): HalConfigFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new HalConfigError(
      "invalid-config-json",
      `Failed to parse HAL config JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!isPlainObject(parsed)) {
    throw new HalConfigError("invalid-config-schema", "HAL config root must be a JSON object.");
  }
  rejectSecretKeys(parsed, "HAL config root");

  let defaultProfile: string | undefined;
  if (parsed["defaultProfile"] !== undefined) {
    if (typeof parsed["defaultProfile"] !== "string" || parsed["defaultProfile"].trim().length === 0) {
      throw new HalConfigError(
        "invalid-config-schema",
        "HAL config defaultProfile must be a non-empty string.",
      );
    }
    defaultProfile = parsed["defaultProfile"].trim();
  }

  const profilesOut: Record<string, ProviderProfile> = {};
  if (parsed["profiles"] !== undefined) {
    if (!isPlainObject(parsed["profiles"])) {
      throw new HalConfigError("invalid-config-schema", "HAL config profiles must be an object.");
    }
    for (const [id, rawProfile] of Object.entries(parsed["profiles"])) {
      if (!isPlainObject(rawProfile)) {
        throw new HalConfigError(
          "invalid-config-schema",
          `HAL config profile "${id}" must be an object.`,
        );
      }
      rejectSecretKeys(rawProfile, `profile "${id}"`);

      const builtinBase = BUILTIN_PROVIDER_PROFILES[id];
      const protocol = (rawProfile["protocol"] ?? builtinBase?.protocol) as HalProtocol | undefined;
      const baseUrl = (rawProfile["baseUrl"] ?? builtinBase?.baseUrl) as string | undefined;
      const model = (rawProfile["model"] ?? builtinBase?.model) as string | undefined;
      const apiKeyEnv =
        rawProfile["apiKeyEnv"] !== undefined
          ? (rawProfile["apiKeyEnv"] as string | null)
          : (builtinBase?.apiKeyEnv ?? null);
      const label =
        typeof rawProfile["label"] === "string" && rawProfile["label"].trim().length > 0
          ? rawProfile["label"].trim()
          : (builtinBase?.label ?? id);

      if (protocol === undefined || baseUrl === undefined || model === undefined) {
        throw new HalConfigError(
          "invalid-config-schema",
          `HAL config profile "${id}" must specify protocol, baseUrl, and model (or extend a built-in preset).`,
        );
      }

      const headers = validateHeaders(rawProfile["headers"], `profile "${id}"`);
      let extraBody: Readonly<Record<string, unknown>> | undefined;
      if (rawProfile["extraBody"] !== undefined) {
        if (!isPlainObject(rawProfile["extraBody"])) {
          throw new HalConfigError(
            "invalid-config-schema",
            `profile "${id}".extraBody must be a plain object.`,
          );
        }
        rejectSecretKeys(rawProfile["extraBody"], `profile "${id}".extraBody`);
        extraBody = rawProfile["extraBody"];
      }

      let suggestedModels: readonly string[] | undefined = builtinBase?.suggestedModels;
      if (rawProfile["suggestedModels"] !== undefined) {
        if (
          !Array.isArray(rawProfile["suggestedModels"]) ||
          !rawProfile["suggestedModels"].every((m) => typeof m === "string" && m.trim().length > 0)
        ) {
          throw new HalConfigError(
            "invalid-config-schema",
            `profile "${id}".suggestedModels must be an array of non-empty strings.`,
          );
        }
        suggestedModels = rawProfile["suggestedModels"] as string[];
      }

      const declaredWindow =
        parseContextWindowTokens(rawProfile["contextWindowTokens"], `profile "${id}"`).value ??
        builtinBase?.contextWindowTokens;
      const built: ProviderProfile = {
        id,
        label,
        protocol,
        baseUrl,
        model,
        apiKeyEnv,
        ...(declaredWindow !== undefined ? { contextWindowTokens: declaredWindow } : {}),
        ...(typeof rawProfile["authHeader"] === "string"
          ? { authHeader: rawProfile["authHeader"] }
          : builtinBase?.authHeader !== undefined
            ? { authHeader: builtinBase.authHeader }
            : {}),
        ...(typeof rawProfile["authPrefix"] === "string"
          ? { authPrefix: rawProfile["authPrefix"] }
          : builtinBase?.authPrefix !== undefined
            ? { authPrefix: builtinBase.authPrefix }
            : {}),
        ...(headers !== undefined
          ? { headers }
          : builtinBase?.headers !== undefined
            ? { headers: builtinBase.headers }
            : {}),
        ...(extraBody !== undefined
          ? { extraBody }
          : builtinBase?.extraBody !== undefined
            ? { extraBody: builtinBase.extraBody }
            : {}),
        ...(typeof rawProfile["includeStreamUsage"] === "boolean"
          ? { includeStreamUsage: rawProfile["includeStreamUsage"] }
          : builtinBase?.includeStreamUsage !== undefined
            ? { includeStreamUsage: builtinBase.includeStreamUsage }
            : {}),
        ...(typeof rawProfile["maxRetries"] === "number"
          ? { maxRetries: rawProfile["maxRetries"] }
          : builtinBase?.maxRetries !== undefined
            ? { maxRetries: builtinBase.maxRetries }
            : {}),
        ...(typeof rawProfile["timeoutMs"] === "number"
          ? { timeoutMs: rawProfile["timeoutMs"] }
          : builtinBase?.timeoutMs !== undefined
            ? { timeoutMs: builtinBase.timeoutMs }
            : {}),
        ...(suggestedModels !== undefined ? { suggestedModels } : {}),
        ...(typeof rawProfile["notes"] === "string"
          ? { notes: rawProfile["notes"] }
          : builtinBase?.notes !== undefined
            ? { notes: builtinBase.notes }
            : {}),
      };

      profilesOut[id] = validateProviderProfile(built);
    }
  }

  return {
    ...(defaultProfile !== undefined ? { defaultProfile } : {}),
    ...(Object.keys(profilesOut).length > 0 ? { profiles: profilesOut } : {}),
  };
}

export function loadHalConfigFile(configPath: string): HalConfigFile | null {
  if (!existsSync(configPath)) {
    return null;
  }
  const raw = readFileSync(configPath, "utf8");
  return parseHalConfigJson(raw);
}

export function listAvailableProfiles(config?: HalConfigFile | null): readonly ProviderProfile[] {
  const merged = new Map<string, ProviderProfile>();
  for (const [id, profile] of Object.entries(BUILTIN_PROVIDER_PROFILES)) {
    merged.set(id, profile);
  }
  if (config?.profiles) {
    for (const [id, profile] of Object.entries(config.profiles)) {
      merged.set(id, profile);
    }
  }
  return [...merged.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function resolveProviderProfile(input: {
  readonly profileId?: string;
  readonly config?: HalConfigFile | null;
  readonly overrides?: ProviderProfileOverrides;
}): ProviderProfile {
  const all = new Map<string, ProviderProfile>();
  for (const p of listAvailableProfiles(input.config)) {
    all.set(p.id, p);
  }

  const targetId = input.profileId ?? input.config?.defaultProfile;
  const overrides = input.overrides;

  let base: ProviderProfile | undefined;
  if (targetId !== undefined) {
    base = all.get(targetId);
    if (!base) {
      throw new HalConfigError(
        "unknown-profile",
        `Unknown HAL provider profile "${targetId}". Available profiles: ${[...all.keys()].sort().join(", ")}.`,
      );
    }
  } else if (overrides?.baseUrl !== undefined && overrides?.model !== undefined) {
    base = {
      id: "custom-inline",
      label: "Custom Inline Provider Profile",
      protocol: overrides.protocol ?? "openai-compatible",
      baseUrl: overrides.baseUrl,
      model: overrides.model,
      apiKeyEnv: overrides.apiKeyEnv ?? null,
    };
  } else {
    throw new HalConfigError(
      "unknown-profile",
      "No HAL provider profile selected. Pass --hal-profile <name> or configure defaultProfile in .odyssey/hal.json.",
    );
  }

  const mergedExtraBody =
    overrides?.extraBody !== undefined
      ? { ...(base.extraBody ?? {}), ...overrides.extraBody }
      : base.extraBody;

  const merged: ProviderProfile = {
    ...base,
    ...(overrides?.protocol !== undefined ? { protocol: overrides.protocol } : {}),
    ...(overrides?.baseUrl !== undefined ? { baseUrl: overrides.baseUrl } : {}),
    ...(overrides?.model !== undefined ? { model: overrides.model } : {}),
    ...(overrides?.apiKeyEnv !== undefined ? { apiKeyEnv: overrides.apiKeyEnv } : {}),
    ...(mergedExtraBody !== undefined ? { extraBody: mergedExtraBody } : {}),
    ...(overrides?.maxRetries !== undefined ? { maxRetries: overrides.maxRetries } : {}),
    ...(overrides?.timeoutMs !== undefined ? { timeoutMs: overrides.timeoutMs } : {}),
    ...(overrides?.contextWindowTokens !== undefined
      ? { contextWindowTokens: overrides.contextWindowTokens }
      : {}),
  };

  return validateProviderProfile(merged);
}

/**
 * Look up the runtime credential from an explicit environment mapping.
 * Never logs or echoes credential values.
 */
export function resolveProfileCredential(
  profile: ProviderProfile,
  env: Readonly<Record<string, string | undefined>>,
):
  | { readonly ok: true; readonly headerName: string | null; readonly headerValue: string | null }
  | { readonly ok: false; readonly reason: string } {
  if (profile.apiKeyEnv === null) {
    return { ok: true, headerName: null, headerValue: null };
  }
  const rawValue = env[profile.apiKeyEnv];
  if (typeof rawValue !== "string" || rawValue.trim().length === 0) {
    return {
      ok: false,
      reason: `Missing required API credential environment variable "${profile.apiKeyEnv}" for HAL profile "${profile.id}". Set ${profile.apiKeyEnv} in your shell environment.`,
    };
  }
  const defaultHeader =
    profile.protocol === "anthropic" ? "x-api-key" : "Authorization";
  const defaultPrefix = profile.protocol === "anthropic" ? "" : "Bearer ";
  const headerName = profile.authHeader ?? defaultHeader;
  const prefix = profile.authPrefix ?? defaultPrefix;
  return {
    ok: true,
    headerName,
    headerValue: `${prefix}${rawValue.trim()}`,
  };
}

export function buildEffectiveProviderSnapshot(
  profile: ProviderProfile,
): EffectiveProviderSettingsSnapshot {
  const defaultHeader =
    profile.protocol === "anthropic" ? "x-api-key" : "Authorization";
  return {
    profileId: profile.id,
    label: profile.label,
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    host: extractProviderHost(profile.baseUrl),
    model: profile.model,
    apiKeyEnv: profile.apiKeyEnv,
    authHeader: profile.authHeader ?? defaultHeader,
    extraHeaderNames: profile.headers ? Object.keys(profile.headers).sort() : [],
    maxRetries: profile.maxRetries ?? DEFAULT_PROVIDER_MAX_RETRIES,
    timeoutMs: profile.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
    notes: profile.notes ?? null,
    contextWindowTokens: profile.contextWindowTokens ?? null,
  };
}
