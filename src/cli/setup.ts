/**
 * `odyssey setup` and `odyssey doctor` (M3.2B-2; installation consolidated in M3.2B-3).
 *
 * setup is a repeatable, idempotent local installation. Every step is offline unless
 * the operator explicitly requests one pinned remote package:
 *   1. runtime and platform validation (Bun, platform, extension interface version)
 *   2. configuration initialisation: the provider profile file and the HAL/SAL context
 *      profiles are CREATED when requested (`--hal-profile`, `--provider-*`,
 *      `--context-profile`, …) and an existing file is never overwritten
 *   3. runtime directory + database initialisation (additive migrations only; existing data is kept)
 *   4. built-in package installation with integrity verification (installed DISABLED)
 *   5. selection of reviewed knowledge: `--enable-knowledge` (every approved built-in) or
 *      explicit `--select-knowledge <id>` selections with their dependencies
 *   6. optional approved remote synchronization (`--remote-pin <pin.json> --mission <id>`);
 *      the package lands DISABLED and pending operator review
 *   7. explicit activation of the selected compatible packs; an informational MCP server
 *      only with an explicit `--enable-mcp <id>` (egress stays a per-run operator decision)
 *   8. final health report: the same checks as `odyssey doctor`
 *
 * Nothing else is downloaded, no upstream install script runs, and existing configuration
 * files, credentials and databases are never overwritten. Operator-supplied packages are
 * never installed or approved by setup (M3.2B-3): they are reported with their review
 * state and need an explicit `odyssey addons review` decision.
 *
 * `doctor` reports the same facts, prepares the versioned default database if a
 * legacy store requires migration, and re-verifies installed extensions (an
 * audited `verify` event). It never contacts a provider or an MCP server. It lists the
 * security tools found on the PATH without running any of them; only the explicit
 * `--probe-host` flag additionally asks the host Python, the local Docker daemon and the
 * loopback Ollama server to identify themselves (no prompt is sent).
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { buildHostInventory, type HostInventory, type HostProbes } from "./host-inventory.ts";

import { parseContextBudgetConfiguration } from "../ae35/index.ts";
import { ChandraSupervisor, createKnowledgeSyncPolicy } from "../chandra/index.ts";
import type { HalProtocol } from "../contracts/index.ts";
import { ODYSSEY_EXTENSION_INTERFACE_VERSION } from "../contracts/index.ts";
import { createDefaultDomainRegistry, createReasoningRegistry } from "../discovery/index.ts";
import { createExtensionCatalogue, resolveExtensionSourceRoots, type ExtensionCatalogue } from "../extensions/catalogue.ts";
import {
  createDefaultRemoteFetch,
  readRemotePinFile,
  RemotePinError,
  syncRemoteExtension,
  type RemoteSyncReport,
} from "../extensions/index.ts";
import { REVIEWED_EXCLUDED_EXTENSIONS } from "../extensions/reviewed-sources.ts";
import { currentHostEnvironment, isInterfaceCompatible, ODYSSEY_VERSION } from "../extensions/verify.ts";
import {
  BUILTIN_PROVIDER_PROFILES,
  extractProviderHost,
  HalConfigError,
  loadHalConfigFile,
  parseHalConfigJson,
  resolveProviderProfile,
} from "../hal/provider/profile.ts";
import { createCatalogueKnowledgeSource } from "../knowledge/catalogue-source.ts";
import { loadMcpServerConfig } from "../mcp/client.ts";
import { buildMcpLifecycleReport } from "../mcp/lifecycle.ts";
import { MonolithStore } from "../monolith/index.ts";
import { readWebSettings, WEB_SETTINGS_FILENAME } from "../web/settings.ts";
import { defaultDatabasePath, prepareDefaultDatabase } from "./database.ts";
import type { CliExecutionResult, CliIo, CliRuntimeDeps, ParsedArgs } from "./main.ts";

const KNOWLEDGE_TYPES = new Set(["skill", "knowledge-pack"]);
const PROVIDER_PROTOCOLS: readonly HalProtocol[] = ["openai-compatible", "anthropic"];
const ENV_NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/;
const CUSTOM_PROFILE_ID = "custom";

export interface SetupFailure {
  readonly extensionId: string;
  readonly code: string;
  readonly message: string;
}

/** How a configuration file was treated: nothing requested, newly created, or an existing file kept. */
export type ConfigurationAction = "not-requested" | "created" | "kept";

export interface ProviderConfigurationReport {
  readonly path: string;
  readonly present: boolean;
  readonly action: ConfigurationAction;
  readonly profileId: string | null;
  readonly model: string | null;
  /** Declared context window written into the profile; null = unknown (never inferred). */
  readonly contextWindowTokens: number | null;
  readonly note: string;
}

export interface ContextConfigurationReport {
  readonly path: string;
  readonly present: boolean;
  readonly action: ConfigurationAction;
  readonly halProfile: string | null;
  readonly salProfile: string | null;
  readonly note: string;
}

export interface SetupReport {
  readonly odysseyVersion: string;
  readonly runtime: {
    readonly bunVersion: string | null;
    readonly platform: string;
    readonly interfaceVersion: string;
    readonly compatible: boolean;
  };
  readonly runtimeDirectory: string;
  readonly database: { readonly path: string; readonly created: boolean };
  readonly mathRegistry: {
    readonly domains: number;
    readonly heuristics: number;
    readonly mathPrimitives: number;
    readonly statisticalOperations: number;
  };
  /** Integrity verification of the built-in packages performed while (re-)installing them. */
  readonly verification: { readonly method: string; readonly verified: number; readonly failed: readonly SetupFailure[] };
  readonly knowledgeCatalogue: {
    readonly installed: readonly string[];
    readonly alreadyInstalled: readonly string[];
    readonly enabled: readonly string[];
    readonly failed: readonly SetupFailure[];
    readonly availableApproved: number;
    readonly reviewedExcluded: readonly string[];
    /** Explicit `--select-knowledge <id>` selections resolved in this invocation (dependencies included). */
    readonly selected: readonly string[];
    readonly selectionMode: "none" | "all-approved" | "explicit";
    /** Operator-supplied packages found in the operator extension root. They are never built-ins: an
     * operator-supplied manifest cannot approve itself, so each awaits an explicit review decision. */
    readonly operatorSupplied: readonly { readonly extensionId: string; readonly state: string }[];
  };
  readonly remoteSync: {
    readonly requested: boolean;
    readonly missionId: string | null;
    readonly report: RemoteSyncReport | null;
    readonly failure: { readonly code: string; readonly message: string } | null;
  };
  /** Kept for compatibility: presence of the provider configuration file. */
  readonly providerConfig: { readonly path: string; readonly present: boolean };
  readonly providerConfiguration: ProviderConfigurationReport;
  readonly contextConfiguration: ContextConfigurationReport;
  readonly informationalMcp: { readonly installed: readonly string[]; readonly enabledBySetup: false | readonly string[] };
  /** Kept for compatibility: the context configuration and the web workspace share one settings file. */
  readonly webSettings: { readonly path: string; readonly present: boolean };
  /** False only when the operator explicitly requested a remote synchronization. */
  readonly offline: boolean;
  readonly changed: boolean;
  readonly health: DoctorReport;
  readonly nextSteps: readonly string[];
}

export interface CommandContext {
  readonly jsonOutput: boolean;
  readonly deps?: CliRuntimeDeps;
  readonly dbPath: string;
}

function usageError(io: CliIo, message: string): CliExecutionResult {
  io.stderr(message);
  return { exitCode: 1 };
}

type SetupOptions =
  | { readonly ok: true; readonly value: ParsedSetupOptions }
  | { readonly ok: false; readonly message: string };

interface ParsedSetupOptions {
  readonly enableAllKnowledge: boolean;
  readonly knowledge: readonly string[];
  readonly enableMcp: readonly string[];
  readonly provider: ProviderRequest | null;
  readonly context: ContextRequest | null;
  readonly remotePin: string | undefined;
  readonly missionId: string | undefined;
}

type ProviderRequest =
  | { readonly kind: "builtin"; readonly profileId: string; readonly contextWindowTokens: number | null }
  | {
      readonly kind: "custom";
      readonly label: string;
      readonly protocol: HalProtocol;
      readonly baseUrl: string;
      readonly model: string;
      readonly apiKeyEnv: string | null;
      readonly contextWindowTokens: number | null;
    };

interface ContextRequest {
  readonly halProfile: string | null;
  readonly salProfile: string | null;
}

const CONTEXT_PROFILE_IDS = ["economy", "balanced", "research", "deep-review", "custom"] as const;

function parseContextProfile(raw: string | undefined, flag: string): string | null | { readonly error: string } {
  if (raw === undefined) return null;
  if (!(CONTEXT_PROFILE_IDS as readonly string[]).includes(raw)) {
    return {
      error: `Invalid --${flag} "${raw}". Supported profiles: ${CONTEXT_PROFILE_IDS.filter((id) => id !== "custom").join(", ")} (custom allocations are configured in the workstation).`,
    };
  }
  if (raw === "custom") {
    return { error: `--${flag} custom needs per-category allocations: configure it in the workstation (Configuration view) or pass --context-custom with \`odyssey run\`.` };
  }
  return raw;
}

function parsePositiveTokens(raw: string, flag: string): number | { readonly error: string } {
  if (!/^[1-9][0-9]*$/.test(raw)) {
    return { error: `Invalid --${flag} "${raw}": expected a positive whole number of tokens.` };
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    return { error: `Invalid --${flag} "${raw}": the number is too large.` };
  }
  return value;
}

/**
 * Every flag is validated before anything on disk is touched, so an invalid request
 * never leaves a half-initialised runtime directory behind.
 */
function parseSetupOptions(parsed: ParsedArgs): SetupOptions {
  const fail = (message: string): SetupOptions => ({ ok: false, message });

  const enableAllKnowledge = parsed.booleans.has("enable-knowledge");
  const knowledge = getAll(parsed, "select-knowledge");
  const enableMcp = getAll(parsed, "enable-mcp");
  if (enableAllKnowledge && knowledge.length > 0) {
    return fail("Pass either --enable-knowledge (every approved built-in) or explicit --select-knowledge <id> selections, not both.");
  }

  let provider: ProviderRequest | null = null;
  const builtinProfile = getOne(parsed, "hal-profile");
  const model = getOne(parsed, "provider-model");
  const baseUrl = getOne(parsed, "provider-base-url");
  const protocol = getOne(parsed, "provider-protocol");
  const apiKeyEnv = getOne(parsed, "provider-api-key-env");
  const label = getOne(parsed, "provider-label");
  const windowRaw = getOne(parsed, "provider-context-window");
  let contextWindowTokens: number | null = null;
  if (windowRaw !== undefined) {
    const parsedWindow = parsePositiveTokens(windowRaw, "provider-context-window");
    if (typeof parsedWindow === "object") return fail(parsedWindow.error);
    contextWindowTokens = parsedWindow;
  }
  if (builtinProfile !== undefined && model !== undefined) {
    return fail("Pass either --hal-profile <built-in id> or a custom --provider-model profile, not both.");
  }
  const customFlagUsed = baseUrl !== undefined || protocol !== undefined || apiKeyEnv !== undefined || label !== undefined;
  if (builtinProfile !== undefined) {
    if (!(builtinProfile in BUILTIN_PROVIDER_PROFILES)) {
      return fail(
        `Unknown built-in provider profile "${builtinProfile}". Available: ${Object.keys(BUILTIN_PROVIDER_PROFILES).sort().join(", ")}.`,
      );
    }
    if (customFlagUsed) {
      return fail("--provider-base-url, --provider-protocol, --provider-api-key-env and --provider-label describe a custom profile and cannot be combined with --hal-profile.");
    }
    provider = { kind: "builtin", profileId: builtinProfile, contextWindowTokens };
  } else if (model !== undefined || customFlagUsed) {
    if (model === undefined || baseUrl === undefined || protocol === undefined) {
      return fail("A custom provider profile needs --provider-model, --provider-base-url and --provider-protocol.");
    }
    if (!PROVIDER_PROTOCOLS.includes(protocol as HalProtocol)) {
      return fail(`Invalid --provider-protocol "${protocol}". Supported: ${PROVIDER_PROTOCOLS.join(", ")}.`);
    }
    let resolvedKeyEnv: string | null = null;
    if (apiKeyEnv === undefined) {
      let loopback = false;
      try {
        const url = new URL(baseUrl);
        loopback = url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]");
      } catch {
        loopback = false;
      }
      if (!loopback) {
        return fail("A remote provider needs --provider-api-key-env <ENVIRONMENT_VARIABLE_NAME>; credentials themselves are never written to configuration.");
      }
    } else {
      if (!ENV_NAME_PATTERN.test(apiKeyEnv)) {
        return fail(`Invalid --provider-api-key-env "${apiKeyEnv}": expected an environment variable name such as ZAI_API_KEY (the secret itself is never written).`);
      }
      resolvedKeyEnv = apiKeyEnv;
    }
    provider = {
      kind: "custom",
      label: label?.trim() || `Custom provider (${model})`,
      protocol: protocol as HalProtocol,
      baseUrl,
      model,
      apiKeyEnv: resolvedKeyEnv,
      contextWindowTokens,
    };
  } else if (windowRaw !== undefined) {
    return fail("--provider-context-window declares the context window of a provider profile: pass --hal-profile <id> or a custom --provider-model profile as well.");
  }

  let context: ContextRequest | null = null;
  const both = parseContextProfile(getOne(parsed, "context-profile"), "context-profile");
  const hal = parseContextProfile(getOne(parsed, "hal-context-profile"), "hal-context-profile");
  const sal = parseContextProfile(getOne(parsed, "sal-context-profile"), "sal-context-profile");
  for (const entry of [both, hal, sal]) {
    if (entry !== null && typeof entry === "object" && "error" in entry) return fail(entry.error);
  }
  const requested = both !== null || hal !== null || sal !== null;
  if (requested) {
    context = {
      halProfile: (typeof hal === "string" ? hal : (typeof both === "string" ? both : null)) ?? null,
      salProfile: (typeof sal === "string" ? sal : (typeof both === "string" ? both : null)) ?? null,
    };
  }

  return {
    ok: true,
    value: {
      enableAllKnowledge,
      knowledge,
      enableMcp,
      provider,
      context,
      remotePin: getOne(parsed, "remote-pin"),
      missionId: getOne(parsed, "mission"),
    },
  };
}

interface ProviderDocument {
  readonly text: string;
  readonly profileId: string;
  readonly model: string;
  readonly contextWindowTokens: number | null;
}

/** Builds the provider configuration and validates it with the real HAL config parser before it is written. */
function buildProviderDocument(request: ProviderRequest): ProviderDocument | { readonly error: string } {
  const config =
    request.kind === "builtin"
      ? {
          defaultProfile: request.profileId,
          ...(request.contextWindowTokens !== null
            ? { profiles: { [request.profileId]: { contextWindowTokens: request.contextWindowTokens } } }
            : {}),
        }
      : {
          defaultProfile: CUSTOM_PROFILE_ID,
          profiles: {
            [CUSTOM_PROFILE_ID]: {
              label: request.label,
              protocol: request.protocol,
              baseUrl: request.baseUrl,
              model: request.model,
              apiKeyEnv: request.apiKeyEnv,
              ...(request.contextWindowTokens !== null ? { contextWindowTokens: request.contextWindowTokens } : {}),
            },
          },
        };
  try {
    const parsed = parseHalConfigJson(JSON.stringify(config));
    const profile = resolveProviderProfile({ profileId: config.defaultProfile, config: parsed });
    return {
      text: `${JSON.stringify(config, null, 2)}\n`,
      profileId: profile.id,
      model: profile.model,
      contextWindowTokens: profile.contextWindowTokens ?? null,
    };
  } catch (error) {
    if (error instanceof HalConfigError) {
      return { error: `The requested provider configuration is not valid (${error.code}): ${error.message}` };
    }
    return { error: `The requested provider configuration is not valid: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function buildContextDocument(request: ContextRequest): string | { readonly error: string } {
  const configuration = {
    ...(request.halProfile !== null ? { hal: { profile: request.halProfile } } : {}),
    ...(request.salProfile !== null ? { sal: { profile: request.salProfile } } : {}),
  };
  try {
    parseContextBudgetConfiguration(configuration);
  } catch (error) {
    return { error: `The requested context configuration is not valid: ${error instanceof Error ? error.message : String(error)}` };
  }
  const settings = { limits: null, defaultSal: false, contextConfiguration: configuration };
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/** Creates the file exclusively; an existing file is reported as kept and never rewritten. */
function createIfAbsent(path: string, text: string): ConfigurationAction {
  if (existsSync(path)) return "kept";
  writeFileSync(path, text, { flag: "wx" });
  return "created";
}

export async function runSetupCommand(params: {
  readonly parsed: ParsedArgs;
  readonly io: CliIo;
  readonly context: CommandContext;
}): Promise<CliExecutionResult> {
  const { parsed, io, context } = params;
  const runtimeDirectory = resolve(getOne(parsed, "runtime-dir") ?? dirname(context.dbPath));
  const explicitDatabase = getOne(parsed, "db");
  const dbPath = explicitDatabase ?? defaultDatabasePath(runtimeDirectory);
  const host = currentHostEnvironment();
  const compatible = isInterfaceCompatible(host.interfaceVersion, ODYSSEY_EXTENSION_INTERFACE_VERSION);

  const options = parseSetupOptions(parsed);
  if (!options.ok) return usageError(io, options.message);
  const settings = options.value;

  let providerDocument: ProviderDocument | null = null;
  if (settings.provider !== null) {
    const built = buildProviderDocument(settings.provider);
    if ("error" in built) return usageError(io, built.error);
    providerDocument = built;
  }
  let contextDocument: string | null = null;
  if (settings.context !== null) {
    const built = buildContextDocument(settings.context);
    if (typeof built === "object") return usageError(io, built.error);
    contextDocument = built;
  }
  if (settings.remotePin !== undefined && settings.missionId === undefined) {
    return usageError(
      io,
      "Remote knowledge synchronization is authorized per mission policy: pass --mission <id> of an existing mission together with --remote-pin <pin.json>.",
    );
  }

  const dbExisted = existsSync(dbPath);
  try { if (explicitDatabase === undefined) prepareDefaultDatabase(runtimeDirectory); }
  catch (error) { return usageError(io, `Could not migrate the default database: ${error instanceof Error ? error.message : String(error)}`); }
  mkdirSync(runtimeDirectory, { recursive: true });
  mkdirSync(dirname(dbPath), { recursive: true });

  let store: MonolithStore;
  try {
    store = new MonolithStore({ dbPath });
  } catch (error) {
    return usageError(io, `Could not initialise the database at ${dbPath}: ${error instanceof Error ? error.message : String(error)}`);
  }

  const installed: string[] = [];
  const alreadyInstalled: string[] = [];
  const enabled: string[] = [];
  const selected: string[] = [];
  const failed: SetupFailure[] = [];
  const verified: string[] = [];
  const mcpEnabled: string[] = [];
  let before = new Set<string>();
  let approvedCount = 0;
  const operatorSupplied: { extensionId: string; state: string }[] = [];
  let mcpInstalled: string[] = [];
  let mathRegistry: SetupReport["mathRegistry"] | null = null;
  let selectionMode: SetupReport["knowledgeCatalogue"]["selectionMode"] = "none";

  try {
    const domains = createDefaultDomainRegistry();
    const reasoning = createReasoningRegistry(domains);
    const catalogue: ExtensionCatalogue = createExtensionCatalogue({
      store,
      host,
      sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory }),
    });
    mathRegistry = {
      domains: domains.listDomainIds().length,
      heuristics: reasoning.list().length,
      mathPrimitives: reasoning.listMathPrimitives().length,
      statisticalOperations: reasoning.listStatisticalOperations().length,
    };

    before = new Set(store.listExtensions().map((entry) => entry.extensionId));
    const available = catalogue.listAvailable();
    // Built-ins are repository-reviewed content shipped with Odyssey. Operator-supplied packages are never
    // installed automatically: whatever their manifest declares, they need an explicit operator review.
    const shipped = available.filter((source) => source.manifest !== null && source.manifest.source.kind !== "operator");
    const approved = shipped.filter((source) => source.manifest?.review.status === "approved" && !source.duplicateIdentity);
    approvedCount = approved.length;
    for (const source of available) {
      if (source.manifest === null || source.manifest.source.kind !== "operator" || source.extensionId === null) continue;
      operatorSupplied.push({
        extensionId: source.extensionId,
        state: before.has(source.extensionId) ? (catalogue.lifecycle(source.extensionId) ?? "pending") : "not installed",
      });
    }
    for (const source of approved) {
      const extensionId = source.manifest?.extensionId ?? "";
      const result = catalogue.install(extensionId);
      if (!result.ok) {
        failed.push({ extensionId, code: result.code, message: result.message });
        continue;
      }
      if (result.decision?.status === "compatible") verified.push(extensionId);
      else {
        failed.push({
          extensionId,
          code: "incompatible",
          message: (result.decision?.issues ?? []).map((issue) => `${issue.code}: ${issue.message}`).join("; "),
        });
      }
      if (before.has(extensionId)) alreadyInstalled.push(extensionId);
      else installed.push(extensionId);
    }

    const activate = (extensionId: string): boolean => {
      const entry = store.getExtension(extensionId);
      if (entry === null) return false;
      if (entry.activation === "enabled") return true;
      const result = catalogue.enable(extensionId);
      if (result.ok) return true;
      failed.push({ extensionId, code: result.code, message: result.message });
      return false;
    };

    if (settings.enableAllKnowledge) {
      selectionMode = "all-approved";
      for (const entry of store.listExtensions()) {
        if (!KNOWLEDGE_TYPES.has(entry.type)) continue;
        // The effective review decides: shipped approval, or an operator decision for the exact installed manifest.
        if (catalogue.reviewStatus(entry.extensionId)?.status !== "approved") continue;
        if (entry.activation === "enabled") continue;
        if (activate(entry.extensionId)) enabled.push(entry.extensionId);
      }
    } else if (settings.knowledge.length > 0) {
      selectionMode = "explicit";
      for (const extensionId of settings.knowledge) {
        const outcome = installSelectable(catalogue, available, extensionId, KNOWLEDGE_TYPES, "--select-knowledge", "--enable-mcp");
        if (!outcome.ok) {
          failed.push({ extensionId, code: outcome.code, message: outcome.message });
          continue;
        }
        if (!outcome.approved) {
          failed.push({ extensionId, code: "review-not-approved", message: outcome.message });
          continue;
        }
        selected.push(...outcome.closure);
        // The selection and each of its dependencies are activated only when the effective
        // review approves them; a dependency awaiting review is left disabled and reported.
        for (const id of outcome.closure) {
          if (catalogue.reviewStatus(id)?.status !== "approved") continue;
          if (store.getExtension(id)?.activation === "enabled") continue;
          if (activate(id) && !enabled.includes(id)) enabled.push(id);
        }
      }
    }

    for (const extensionId of settings.enableMcp) {
      const outcome = installSelectable(catalogue, available, extensionId, new Set(["mcp-server"]), "--enable-mcp", "--select-knowledge");
      if (!outcome.ok) {
        failed.push({ extensionId, code: outcome.code, message: outcome.message });
        continue;
      }
      if (!outcome.approved) {
        failed.push({ extensionId, code: "review-not-approved", message: outcome.message });
        continue;
      }
      if (store.getExtension(extensionId)?.activation !== "enabled" && activate(extensionId)) mcpEnabled.push(extensionId);
    }

    mcpInstalled = store
      .listExtensions()
      .filter((entry) => entry.type === "mcp-server")
      .map((entry) => entry.extensionId);
  } finally {
    store.close();
  }

  const providerPath = join(runtimeDirectory, "hal.json");
  const providerAction = providerDocument === null ? "not-requested" : createIfAbsent(providerPath, providerDocument.text);
  const contextPath = join(runtimeDirectory, WEB_SETTINGS_FILENAME);
  const contextAction = contextDocument === null ? "not-requested" : createIfAbsent(contextPath, contextDocument);

  const remoteSync = await runRemoteSync({ settings, runtimeDirectory, dbPath, host, context, compatible });
  if (remoteSync.report?.ok && !operatorSupplied.some((pack) => pack.extensionId === remoteSync.report?.extensionId)) {
    // The synced package is operator-supplied content by construction: it lands pending an explicit review.
    operatorSupplied.push({
      extensionId: remoteSync.report.extensionId,
      state: remoteSync.report.reviewStatus === "pending" ? "pending" : remoteSync.report.activation,
    });
  }

  const health = buildDoctorReport({ runtimeDirectory, dbPath, reverify: false });

  const providerConfiguration: ProviderConfigurationReport = {
    path: providerPath,
    present: existsSync(providerPath),
    action: providerAction,
    profileId: providerAction === "created" ? (providerDocument?.profileId ?? null) : null,
    model: providerAction === "created" ? (providerDocument?.model ?? null) : null,
    contextWindowTokens: providerAction === "created" ? (providerDocument?.contextWindowTokens ?? null) : null,
    note:
      providerAction === "kept"
        ? "existing provider configuration kept (never overwritten); edit the file or the workstation to change it"
        : providerAction === "not-requested"
          ? "not configured (optional): the offline mock HAL answers unless a profile is selected"
          : "created; credentials stay in the named environment variable",
  };
  const contextConfiguration: ContextConfigurationReport = {
    path: contextPath,
    present: existsSync(contextPath),
    action: contextAction,
    halProfile: contextAction === "created" ? (settings.context?.halProfile ?? null) : null,
    salProfile: contextAction === "created" ? (settings.context?.salProfile ?? null) : null,
    note:
      contextAction === "kept"
        ? "existing settings kept (never overwritten); change profiles in the workstation Configuration view"
        : contextAction === "not-requested"
          ? "not configured: legacy limits apply to HAL and SAL"
          : "created for the workstation; CLI runs select profiles per invocation with --context-profile",
  };

  const changed =
    !dbExisted ||
    installed.length > 0 ||
    enabled.length > 0 ||
    mcpEnabled.length > 0 ||
    providerAction === "created" ||
    contextAction === "created" ||
    (remoteSync.report?.ok ?? false);

  const nextSteps = buildNextSteps({
    providerPresent: existsSync(providerPath),
    contextPresent: existsSync(contextPath),
    knowledgeEnabled: enabled.length,
    operatorSupplied,
    mcpEnabled,
    dbPath,
  });

  const report: SetupReport = {
    odysseyVersion: ODYSSEY_VERSION,
    runtime: {
      bunVersion: host.bunVersion,
      platform: host.platform,
      interfaceVersion: host.interfaceVersion,
      compatible,
    },
    runtimeDirectory,
    database: { path: dbPath, created: !dbExisted },
    mathRegistry: mathRegistry ?? { domains: 0, heuristics: 0, mathPrimitives: 0, statisticalOperations: 0 },
    verification: {
      method: "install-time integrity verification (content hashes, untracked files, symlinks, manifest, licence, compatibility)",
      verified: verified.length,
      failed: failed.filter((failure) => failure.code === "incompatible"),
    },
    knowledgeCatalogue: {
      installed,
      alreadyInstalled,
      enabled,
      failed,
      availableApproved: approvedCount,
      reviewedExcluded: REVIEWED_EXCLUDED_EXTENSIONS.map((record) => record.extensionId),
      selected,
      selectionMode,
      operatorSupplied,
    },
    remoteSync,
    providerConfig: { path: providerPath, present: existsSync(providerPath) },
    providerConfiguration,
    contextConfiguration,
    informationalMcp: { installed: mcpInstalled, enabledBySetup: mcpEnabled.length > 0 ? mcpEnabled : false },
    webSettings: { path: contextPath, present: existsSync(contextPath) },
    offline: !remoteSync.requested,
    changed,
    health,
    nextSteps,
  };

  if (context.jsonOutput) {
    io.stdout(JSON.stringify(report, null, 2));
  } else {
    io.stdout(formatSetupReport(report));
  }
  if (!compatible) {
    io.stderr("Runtime is not compatible with the extension interface; extensions stay inactive.");
    return { exitCode: 1 };
  }
  if (remoteSync.failure !== null) {
    io.stderr(`Remote synchronization failed [${remoteSync.failure.code}]: ${remoteSync.failure.message}`);
  }
  if (health.status === "failed") {
    io.stderr("Setup finished, but the health report contains failed checks (see above).");
  }
  return !compatible || failed.length > 0 || remoteSync.failure !== null || health.status === "failed" ? { exitCode: 1 } : { exitCode: 0 };
}

type AvailableSource = ReturnType<ExtensionCatalogue["listAvailable"]>[number];

/** The selected extension and its declared dependencies (transitively), selected first. */
function dependencyClosure(available: readonly AvailableSource[], extensionId: string): readonly string[] {
  const byId = new Map(available.filter((source) => source.extensionId !== null).map((source) => [source.extensionId as string, source]));
  const order: string[] = [];
  const queue = [extensionId];
  while (queue.length > 0) {
    const id = queue.shift() ?? "";
    if (order.includes(id)) continue;
    order.push(id);
    for (const dependency of byId.get(id)?.manifest?.dependencies ?? []) queue.push(dependency.extensionId);
  }
  return order;
}

interface SelectableOutcome {
  readonly ok: boolean;
  readonly code: string;
  readonly message: string;
  /** The selected extension and its declared dependencies, selected first. */
  readonly closure: readonly string[];
  /** Whether the effective review approves activation. */
  readonly approved: boolean;
}

/**
 * Makes an explicitly selected package available to the catalogue. Built-ins are installed
 * (dependencies first); operator-supplied content is never installed by setup. Nothing is
 * activated here: the caller decides, and the catalogue re-checks approval and compatibility.
 */
export function installSelectable(
  catalogue: ExtensionCatalogue,
  available: readonly AvailableSource[],
  extensionId: string,
  types: Set<string>,
  flag: string,
  otherFlag: string,
): SelectableOutcome {
  const source = available.find((candidate) => candidate.extensionId === extensionId);
  if (source === undefined || source.manifest === null) {
    return { ok: false, code: "not-available", message: `${extensionId} is not available in any extension source root`, closure: [], approved: false };
  }
  if (!types.has(source.manifest.type)) {
    return {
      ok: false,
      code: "invalid-request",
      message: `${extensionId} is a ${source.manifest.type}; select it with ${otherFlag} (only ${[...types].join(" and ")} extensions are accepted by ${flag})`,
      closure: [],
      approved: false,
    };
  }
  if (source.duplicateIdentity) {
    return { ok: false, code: "duplicate-identity", message: `${extensionId} exists in more than one source root`, closure: [], approved: false };
  }
  const operatorSupplied = source.manifest.source.kind === "operator";
  const installedBefore = new Set(catalogue.listInstalled().map((entry) => entry.extensionId));
  if (operatorSupplied && !installedBefore.has(extensionId)) {
    return {
      ok: false,
      code: "review-not-approved",
      message: `${extensionId} is operator-supplied content: setup never installs it; run \`odyssey addons install ${extensionId}\` and review it explicitly`,
      closure: [],
      approved: false,
    };
  }
  if (!operatorSupplied) {
    const result = catalogue.install(extensionId);
    if (!result.ok) {
      return { ok: false, code: result.code, message: result.message, closure: [], approved: false };
    }
  }
  const effective = catalogue.reviewStatus(extensionId);
  if (effective?.status !== "approved") {
    return {
      ok: true,
      code: "review-not-approved",
      message:
        effective === null
          ? `${extensionId} is not installed`
          : `${extensionId} awaits an explicit review (${effective.status}, ${effective.origin}): odyssey addons review ${extensionId} --decision approved --reviewer <name> --summary <text>`,
      closure: [],
      approved: false,
    };
  }
  return { ok: true, code: "", message: "", closure: dependencyClosure(available, extensionId), approved: true };
}

async function runRemoteSync(params: {
  readonly settings: ParsedSetupOptions;
  readonly runtimeDirectory: string;
  readonly dbPath: string;
  readonly host: ReturnType<typeof currentHostEnvironment>;
  readonly context: CommandContext;
  readonly compatible: boolean;
}): Promise<SetupReport["remoteSync"]> {
  const { settings, runtimeDirectory, dbPath, host, context, compatible } = params;
  if (settings.remotePin === undefined || settings.missionId === undefined) {
    return { requested: false, missionId: null, report: null, failure: null };
  }
  const missionId = settings.missionId;
  const failWith = (code: string, message: string): SetupReport["remoteSync"] => ({
    requested: true,
    missionId,
    report: null,
    failure: { code, message },
  });
  if (!compatible) {
    return failWith("runtime-incompatible", "the runtime is not compatible with the extension interface; nothing was requested");
  }
  let pin;
  try {
    pin = readRemotePinFile(resolve(settings.remotePin));
  } catch (error) {
    return failWith(
      "invalid-pin",
      error instanceof RemotePinError ? error.message : `could not read the pin file ${settings.remotePin}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const missionStore = new MonolithStore({ dbPath });
  let missionExists = false;
  try {
    missionExists = missionStore.getMission(missionId) !== null;
  } finally {
    missionStore.close();
  }
  if (!missionExists) {
    return failWith(
      "mission-not-found",
      `Mission ${missionId} does not exist in ${dbPath}. Remote knowledge synchronization is authorized per mission policy; create the mission first or pass an existing --mission <id>.`,
    );
  }
  const store = new MonolithStore({ dbPath });
  try {
    const catalogue = createExtensionCatalogue({
      store,
      host,
      sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory }),
    });
    const supervisor = new ChandraSupervisor(
      createKnowledgeSyncPolicy({ missionId, allowedHosts: [new URL(pin.baseUrl).host] }),
    );
    const report = await syncRemoteExtension({
      supervisor,
      missionId,
      pin,
      runtimeDirectory,
      store,
      fetch: createDefaultRemoteFetch(context.deps?.fetchImpl),
      host,
      install: (extensionId, options) => catalogue.install(extensionId, options),
    });
    return { requested: true, missionId, report, failure: report.ok ? null : { code: report.failure?.code ?? "failed", message: report.failure?.message ?? "synchronization failed" } };
  } finally {
    store.close();
  }
}

function buildNextSteps(params: {
  readonly providerPresent: boolean;
  readonly contextPresent: boolean;
  readonly knowledgeEnabled: number;
  readonly operatorSupplied: readonly { readonly extensionId: string; readonly state: string }[];
  readonly mcpEnabled: readonly string[];
  readonly dbPath: string;
}): readonly string[] {
  const steps: string[] = [];
  if (!params.providerPresent) {
    steps.push("odyssey setup --hal-profile <built-in id> [--provider-context-window <tokens>]   (optional provider profile; credentials stay in the environment)");
  }
  if (!params.contextPresent) {
    steps.push("odyssey setup --context-profile <economy|balanced|research|deep-review>   (optional HAL/SAL context profiles; HAL and SAL can be set separately)");
  }
  if (params.knowledgeEnabled === 0) {
    steps.push("odyssey setup --enable-knowledge   or   odyssey setup --select-knowledge <extension id>   (select reviewed knowledge)");
  }
  for (const pack of params.operatorSupplied) {
    if (pack.state === "pending" || pack.state === "rejected") {
      steps.push(`odyssey addons review ${pack.extensionId} --decision approved|rejected --reviewer <name> --summary <text>`);
    }
  }
  steps.push("odyssey knowledge sync-remote --pin <pin.json> --mission <id>   (optional: one explicitly pinned remote package; lands pending review)");
  if (params.mcpEnabled.length === 0) {
    steps.push("odyssey setup --enable-mcp <id>   (optional informational MCP server; each run still needs --mcp <id> and its egress policy)");
  }
  steps.push(`odyssey serve --db ${params.dbPath}   (workstation)`);
  return steps;
}

export interface DoctorCheck {
  readonly name: string;
  readonly status: "ok" | "warning" | "failed";
  readonly detail: string;
}

export interface DoctorReport {
  readonly odysseyVersion: string;
  readonly checks: readonly DoctorCheck[];
  readonly status: "ok" | "warning" | "failed";
  /** What is installed on this machine (detection only; nothing listed is run by the scan). */
  readonly inventory: HostInventory;
}

interface ExtensionVerdict {
  readonly extensionId: string;
  readonly ok: boolean;
  readonly incompatible: boolean;
  readonly issues: readonly { readonly code: string; readonly message: string }[];
  readonly code: string;
  readonly message: string;
}

/**
 * The health checks. `reverify` re-evaluates every installed extension (an audited `verify`
 * event per entry), which `odyssey doctor` does; `odyssey setup` passes false because it has
 * just installed or re-verified every built-in in the same invocation.
 */
export function buildDoctorReport(params: {
  readonly runtimeDirectory: string;
  readonly dbPath: string;
  readonly reverify: boolean;
  readonly inventory?: HostInventory;
}): DoctorReport {
  const { runtimeDirectory, dbPath, reverify } = params;
  const inventory = params.inventory ?? buildHostInventory();
  const host = currentHostEnvironment();
  const checks: DoctorCheck[] = [];

  const compatible = isInterfaceCompatible(host.interfaceVersion, ODYSSEY_EXTENSION_INTERFACE_VERSION);
  checks.push({
    name: "runtime",
    status: compatible ? "ok" : "failed",
    detail: compatible
      ? `odyssey ${ODYSSEY_VERSION}; bun ${host.bunVersion ?? "unknown"} on ${host.platform}; extension interface ${host.interfaceVersion}`
      : `extension interface ${host.interfaceVersion} does not satisfy required ${ODYSSEY_EXTENSION_INTERFACE_VERSION}`,
  });

  const domains = createDefaultDomainRegistry();
  const reasoning = createReasoningRegistry(domains);
  checks.push({
    name: "math registry",
    status: "ok",
    detail: `${domains.listDomainIds().length} domains, ${reasoning.list().length} heuristics, ${reasoning.listMathPrimitives().length} math primitives, ${reasoning.listStatisticalOperations().length} statistical operations registered`,
  });

  if (!existsSync(dbPath)) {
    checks.push({
      name: "database",
      status: "warning",
      detail: `${dbPath} does not exist yet. Run \`odyssey setup\` to initialise it.`,
    });
    checks.push({ name: "extensions", status: "warning", detail: "not checked: no database" });
    checks.push({ name: "knowledge source", status: "warning", detail: "not checked: no database" });
    checks.push({ name: "informational MCP", status: "ok", detail: "none installed (optional)" });
  } else {
    let store: MonolithStore | null = null;
    try {
      store = new MonolithStore({ dbPath });
      const openStore = store;
      const catalogue = createExtensionCatalogue({
        store: openStore,
        host,
        sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory }),
      });
      checks.push({
        name: "database",
        status: "ok",
        detail: `${dbPath}; ${openStore.listMissions().length} missions`,
      });

      const installed = openStore.listExtensions();
      // `verify` always returns ok for an installed entry: the verdict is `decision.status`, and
      // incompatibility reasons are `decision.issues`. An entry is incompatible when the verdict is not
      // "compatible". A package that only waits for (or received) a review decision is an expected state
      // reported by the "operator content" check; every other incompatibility is a failed check.
      const verdicts: readonly ExtensionVerdict[] = installed.map((entry) => {
        if (!reverify) {
          return {
            extensionId: entry.extensionId,
            ok: true,
            incompatible: entry.compatibility.status !== "compatible",
            issues: entry.compatibility.issues,
            code: "",
            message: "",
          };
        }
        const result = catalogue.verify(entry.extensionId);
        return {
          extensionId: entry.extensionId,
          ok: result.ok,
          incompatible: !result.ok || result.decision?.status !== "compatible",
          issues: result.ok ? (result.decision?.issues ?? []) : result.issues,
          code: result.ok ? "" : result.code,
          message: result.ok ? "" : result.message,
        };
      });
      const reviewOnly = (verdict: ExtensionVerdict) =>
        verdict.issues.length > 0 && verdict.issues.every((issue) => issue.code === "review-not-approved" || issue.code === "review-rejected");
      const incompatible = verdicts.filter((verdict) => verdict.incompatible && !reviewOnly(verdict));
      const awaitingReview = verdicts.filter((verdict) => verdict.incompatible && reviewOnly(verdict));
      const approvedAvailable = catalogue
        .listAvailable()
        .filter(
          (source) =>
            source.manifest !== null &&
            source.manifest.source.kind !== "operator" &&
            source.manifest.review.status === "approved" &&
            !source.duplicateIdentity,
        )
        .map((source) => source.manifest?.extensionId ?? "");
      const missing = approvedAvailable.filter((extensionId) => !installed.some((entry) => entry.extensionId === extensionId));
      // Operator-supplied packages are reported by lifecycle, separately from built-ins: pending and rejected
      // packages are expected states that need a decision, not an installation failure.
      const operatorSupplied = catalogue
        .listAvailable()
        .filter((source) => source.manifest !== null && source.manifest.source.kind === "operator" && source.extensionId !== null);
      if (operatorSupplied.length > 0) {
        const described = operatorSupplied.map((source) => {
          const entry = installed.find((item) => item.extensionId === source.extensionId);
          const review = catalogue.reviewStatus(source.extensionId ?? "");
          return `${source.extensionId}: ${entry === undefined ? "not installed" : `${catalogue.lifecycle(entry.extensionId) ?? entry.activation}, review ${review?.status ?? "unknown"} (${review?.origin ?? "unknown"})`}`;
        });
        const needsDecision = operatorSupplied.some((source) => {
          const entry = installed.find((item) => item.extensionId === source.extensionId);
          return entry !== undefined && catalogue.reviewStatus(entry.extensionId)?.status !== "approved";
        });
        checks.push({
          name: "operator content",
          status: needsDecision ? "warning" : "ok",
          detail: `${described.join("; ")}. Review with: odyssey addons review <id> --decision approved|rejected --reviewer <name> --summary <text>`,
        });
      }
      if (incompatible.length > 0) {
        checks.push({
          name: "extensions",
          status: "failed",
          detail: incompatible
            .map((verdict) =>
              verdict.issues.map((issue) => `${issue.code}: ${issue.message}`).join(", ") ||
              (verdict.ok ? `${verdict.extensionId}: incompatible` : `${verdict.code}: ${verdict.message}`),
            )
            .join("; "),
        });
      } else if (missing.length > 0 || awaitingReview.length > 0) {
        const parts = [
          `${installed.length} installed, ${verdicts.length - awaitingReview.length} verified compatible`,
          ...(awaitingReview.length > 0 ? [`${awaitingReview.length} awaiting or carrying a review decision`] : []),
          ...(missing.length > 0 ? [`approved built-ins not installed: ${missing.join(", ")}`] : []),
        ];
        checks.push({ name: "extensions", status: "warning", detail: parts.join("; ") });
      } else {
        checks.push({ name: "extensions", status: "ok", detail: `${installed.length} installed, all verified compatible` });
      }

      const source = createCatalogueKnowledgeSource({ listExtensions: () => openStore.listExtensions() });
      const references = source.selectReferences({
        missionId: "doctor",
        missionFamily: null,
        domainId: "source-code-review",
        questionId: "doctor",
      });
      checks.push(
        references.length > 0
          ? {
              name: "knowledge source",
              status: "ok",
              detail: `${references.length} reviewed references applicable to source-code-review (family unspecified), selected independently for HAL and SAL`,
            }
          : {
              name: "knowledge source",
              status: "warning",
              detail: "no reviewed knowledge enabled. Run `odyssey setup --enable-knowledge`, `odyssey setup --select-knowledge <id>` or `odyssey addons enable <id>`.",
            },
      );

      const servers = installed.filter((entry) => entry.type === "mcp-server");
      if (servers.length === 0) {
        checks.push({ name: "informational MCP", status: "ok", detail: "none installed (optional)" });
      } else {
        const parts = servers.map((server) => {
          const lifecycle = buildMcpLifecycleReport(openStore, [server.extensionId]).servers[0];
          const stage = lifecycle === undefined ? "" : `; furthest recorded stage: ${lifecycle.stage}`;
          if (server.activation !== "enabled") {
            return `${server.extensionId}: installed, disabled (inert)${stage}`;
          }
          const config = loadMcpServerConfig(server);
          if (config === null) {
            return `${server.extensionId}: ENABLED but mcp.json is missing or invalid`;
          }
          return `${server.extensionId}: enabled, ${config.approvedResourceUris.length} approved resource(s), host ${safeHost(config.url)}${stage}`;
        });
        const broken = servers.some((server) => server.activation === "enabled" && loadMcpServerConfig(server) === null);
        checks.push({ name: "informational MCP", status: broken ? "failed" : "ok", detail: `${parts.join("; ")} (doctor never contacts a server)` });
      }
    } catch (error) {
      checks.push({
        name: "database",
        status: "failed",
        detail: `could not open ${dbPath}: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      store?.close();
    }
  }

  checks.push(providerCheck(runtimeDirectory));
  checks.push(contextCheck(runtimeDirectory));
  checks.push(...hostChecks(inventory));
  checks.push({
    name: "reviewed and excluded sources",
    status: "ok",
    detail: REVIEWED_EXCLUDED_EXTENSIONS.map((record) => `${record.extensionId} (install refused)`).join(", ") || "none",
  });

  // Optional integrations (provider profile, context profiles) never decide the overall status:
  // the core is fully usable without them, so their warnings are reported but do not degrade the verdict.
  // A present but unusable configuration is a real failure and is reported as such.
  const status = checks.some((check) => check.status === "failed")
    ? "failed"
    : checks.some((check) => check.status === "warning" && !check.name.includes("(optional)"))
      ? "warning"
      : "ok";
  return { odysseyVersion: ODYSSEY_VERSION, checks, status, inventory };
}

/** Detection only: optional checks, so a bare machine never degrades the verdict. */
function hostChecks(inventory: HostInventory): DoctorCheck[] {
  const found = inventory.tools.filter((entry) => entry.path !== null);
  let detail = `found on PATH: ${found.length > 0 ? found.map((entry) => `${entry.name} (${entry.path})`).join(", ") : "none"}; not found: ${inventory.tools.length - found.length}; nothing was executed`;
  if (inventory.cybermesBinaries.length > 0) detail += `; ${inventory.cybermesBinaries.length} Cybermes binary file(s) in ~/.cybermes/bin (available for operator-configured operational MCP)`;
  const checks: DoctorCheck[] = [{ name: "host tools (optional)", status: "ok", detail }];
  const probes = inventory.probes;
  if (probes !== null) {
    const ollama = probes.ollama.models.slice(0, 5).map((model) => model.name).join(", ");
    const parts = [
      probes.python.version !== null
        ? `python ${probes.python.version}`
        : probes.python.path === null ? "python not found" : "python present, version unknown",
      probes.docker.status === "available"
        ? `docker server ${probes.docker.serverVersion}, ${probes.docker.imageCount} image(s)`
        : "docker daemon unavailable",
      probes.ollama.status === "available"
        ? `ollama ${probes.ollama.models.length} model(s)${ollama === "" ? "" : `: ${ollama}`}`
        : "ollama unavailable",
    ];
    checks.push({
      name: "host services (optional)",
      status: probes.python.version !== null && probes.docker.status === "available" ? "ok" : "warning",
      detail: `${parts.join("; ")} (reported only)`,
    });
  }
  return checks;
}

/** The provider profile file is read (never the credential itself): an unusable file is a failed check. */
function providerCheck(runtimeDirectory: string): DoctorCheck {
  const providerPath = join(runtimeDirectory, "hal.json");
  const name = "provider config (optional)";
  if (!existsSync(providerPath)) {
    return {
      name,
      status: "warning",
      detail: `no ${providerPath}; the offline mock HAL is used. Pass --hal-config <path> to use a provider profile, or run \`odyssey setup --hal-profile <id>\`.`,
    };
  }
  let config;
  try {
    config = loadHalConfigFile(providerPath);
  } catch (error) {
    if (error instanceof HalConfigError) {
      return { name, status: "failed", detail: `${providerPath} is not usable (${error.code}): ${error.message}` };
    }
    return { name, status: "failed", detail: `${providerPath} could not be read: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (config?.defaultProfile === undefined) {
    return {
      name,
      status: "warning",
      detail: `${providerPath} present without a defaultProfile; built-in profiles remain available with --hal-profile, otherwise the offline mock HAL is used`,
    };
  }
  try {
    const profile = resolveProviderProfile({ profileId: config.defaultProfile, config });
    const credential =
      profile.apiKeyEnv === null
        ? "no credential (local server)"
        : `credential env ${profile.apiKeyEnv} ${process.env[profile.apiKeyEnv] === undefined ? "NOT set" : "set"}`;
    return {
      name,
      status: "ok",
      detail: `${providerPath}: default profile ${profile.id} — model ${profile.model}, protocol ${profile.protocol}, host ${extractProviderHost(profile.baseUrl)}; declared context window ${profile.contextWindowTokens === undefined || profile.contextWindowTokens === null ? "unknown (never inferred)" : profile.contextWindowTokens}; ${credential}`,
    };
  } catch (error) {
    if (error instanceof HalConfigError) {
      return { name, status: "failed", detail: `${providerPath} is not usable (${error.code}): ${error.message}` };
    }
    return { name, status: "failed", detail: `${providerPath} could not be evaluated: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** HAL/SAL context profiles: absent means the documented legacy limits; an unusable file is a failed check. */
function contextCheck(runtimeDirectory: string): DoctorCheck {
  const settingsPath = join(runtimeDirectory, WEB_SETTINGS_FILENAME);
  const name = "context configuration";
  const read = readWebSettings(settingsPath);
  if (read.status === "missing") {
    return {
      name,
      status: "ok",
      detail: `no ${WEB_SETTINGS_FILENAME}: the legacy limits (soft 4000 / hard 8000 / capacity 16000 estimated tokens) apply to HAL and SAL. Run \`odyssey setup --context-profile <economy|balanced|research|deep-review>\` to select profiles.`,
    };
  }
  if (read.status === "invalid") {
    return {
      name,
      status: "failed",
      detail: `${settingsPath} is ${read.error}; the workstation falls back to the legacy limits until the file is fixed`,
    };
  }
  const configuration = read.settings.contextConfiguration;
  const profileOf = (consumer: "hal" | "sal"): string => configuration?.[consumer]?.profile ?? "legacy limits";
  const windows = read.settings.providerContextWindowTokens;
  const windowOf = (consumer: "hal" | "sal"): string => {
    const declared = windows?.[consumer];
    return declared === undefined ? "not declared" : declared === null ? "declared unknown" : String(declared);
  };
  const detail = `${settingsPath}: HAL ${profileOf("hal")}, SAL ${profileOf("sal")}; declared provider context windows HAL ${windowOf("hal")}, SAL ${windowOf("sal")} (operator declarations, never verified here)${
    read.ignored.length > 0 ? `; ignored: ${read.ignored.join("; ")}` : ""
  }`;
  return { name, status: read.ignored.length > 0 ? "warning" : "ok", detail };
}

export async function runDoctorCommand(params: {
  readonly parsed: ParsedArgs;
  readonly io: CliIo;
  readonly context: CommandContext;
  /** Present only for `--probe-host`: local services identify themselves; nothing is started. */
  readonly probes?: (inventory: HostInventory) => Promise<HostProbes>;
}): Promise<CliExecutionResult> {
  const { parsed, io, context, probes } = params;
  const runtimeDirectory = resolve(getOne(parsed, "runtime-dir") ?? dirname(context.dbPath));
  let dbPath: string;
  try { dbPath = getOne(parsed, "db") ?? prepareDefaultDatabase(runtimeDirectory); }
  catch (error) { return usageError(io, `Could not migrate the default database: ${error instanceof Error ? error.message : String(error)}`); }
  const scanned = buildHostInventory();
  const report = buildDoctorReport({
    runtimeDirectory, dbPath, reverify: true,
    inventory: { ...scanned, probes: probes === undefined ? null : await probes(scanned) },
  });
  if (context.jsonOutput) {
    io.stdout(JSON.stringify(report, null, 2));
  } else {
    io.stdout(formatDoctorReport(report));
  }
  return { exitCode: report.status === "failed" ? 1 : 0 };
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

function getOne(parsed: ParsedArgs, name: string): string | undefined {
  const values = parsed.flags.get(name);
  return values && values.length > 0 ? values[values.length - 1] : undefined;
}

function getAll(parsed: ParsedArgs, name: string): readonly string[] {
  return parsed.flags.get(name) ?? [];
}

function pad(text: string, width: number): string {
  return text.length >= width ? text : `${text}${" ".repeat(width - text.length)}`;
}

function doctorLines(report: DoctorReport): readonly string[] {
  return report.checks.map((check) => {
    const mark = check.status === "ok" ? "ok    " : check.status === "warning" ? "WARN  " : "FAIL  ";
    return `${mark} ${pad(check.name, 28)} ${check.detail}`;
  });
}

function describeAction(action: ConfigurationAction, created: string, kept: string, notRequested: string): string {
  return action === "created" ? created : action === "kept" ? kept : notRequested;
}

export function formatSetupReport(report: SetupReport): string {
  const lines: string[] = [];
  lines.push(`ODYSSEY setup ${report.odysseyVersion}${report.offline ? " (offline; nothing downloaded, no install scripts executed)" : " (one explicitly pinned remote package requested; no install scripts executed)"}`);
  lines.push("");
  lines.push("");
  lines.push(`Runtime:        bun ${report.runtime.bunVersion ?? "unknown"} on ${report.runtime.platform}; extension interface ${report.runtime.interfaceVersion} (${report.runtime.compatible ? "compatible" : "INCOMPATIBLE"})`);
  lines.push(`Runtime dir:    ${report.runtimeDirectory}`);
  lines.push(`Database:       ${report.database.path} (${report.database.created ? "created" : "existing database kept"})`);
  lines.push(`Math registry:  ${report.mathRegistry.domains} domains, ${report.mathRegistry.heuristics} heuristics, ${report.mathRegistry.mathPrimitives} math primitives, ${report.mathRegistry.statisticalOperations} statistical operations`);
  const catalogue = report.knowledgeCatalogue;
  lines.push(`Catalogue:      ${catalogue.installed.length} installed, ${catalogue.alreadyInstalled.length} already present, ${catalogue.enabled.length} enabled, ${catalogue.availableApproved} approved built-ins available`);
  for (const extensionId of catalogue.installed) lines.push(`  + ${extensionId} (disabled)`);
  for (const extensionId of catalogue.enabled) lines.push(`  * ${extensionId} enabled`);
  for (const failure of catalogue.failed) lines.push(`  ! ${failure.extensionId}: ${failure.code} — ${failure.message}`);
  lines.push(`Verification:   ${report.verification.verified} built-in package(s) verified (${report.verification.method})`);
  if (catalogue.selectionMode === "explicit") {
    lines.push(`Selected:       ${catalogue.selected.length > 0 ? `${catalogue.selected.join(", ")} (explicit selection, dependencies included)` : "nothing: every selection failed"}`);
  }
  if (catalogue.operatorSupplied.length > 0) {
    lines.push("Operator packs: never installed or approved automatically; review each one explicitly");
    for (const pack of catalogue.operatorSupplied) lines.push(`  ? ${pack.extensionId}: ${pack.state}`);
  }
  lines.push(`Excluded:       ${catalogue.reviewedExcluded.join(", ") || "none"} (reviewed; install is refused)`);
  const provider = report.providerConfiguration;
  lines.push(
    `Provider:       ${describeAction(
      provider.action,
      `${provider.path} created: default profile ${provider.profileId}${provider.model === null ? "" : ` (model ${provider.model})`}; declared context window ${provider.contextWindowTokens === null ? "unknown" : provider.contextWindowTokens}; credentials stay in the environment`,
      provider.note,
      provider.note,
    )}`,
  );
  const context = report.contextConfiguration;
  lines.push(
    `Context:        ${describeAction(
      context.action,
      `${context.path} created: HAL ${context.halProfile ?? "unchanged"}, SAL ${context.salProfile ?? "unchanged"}`,
      context.note,
      context.note,
    )}`,
  );
  lines.push(`Inform. MCP:    ${report.informationalMcp.installed.length > 0 ? `${report.informationalMcp.installed.join(", ")} installed` : "none installed (optional)"}${report.informationalMcp.enabledBySetup === false ? ", none enabled by setup" : `; enabled by explicit request: ${report.informationalMcp.enabledBySetup.join(", ")}`}`);
  if (report.remoteSync.requested) {
    const sync = report.remoteSync.report;
    lines.push(
      `Remote sync:    ${
        sync?.ok
          ? `${sync.extensionId}@${sync.version ?? "?"} ${sync.stage}: ${sync.files.length} file(s) verified; activation ${sync.activation}; review ${sync.reviewStatus ?? "pending"}`
          : `FAILED${report.remoteSync.failure === null ? "" : ` [${report.remoteSync.failure.code}] ${report.remoteSync.failure.message}`}`
      }`,
    );
  } else {
    lines.push("Remote sync:    not requested (offline)");
  }
  lines.push("");
  lines.push("Health report:");
  for (const line of doctorLines(report.health)) lines.push(`  ${line}`);
  lines.push(`  Overall: ${report.health.status}`);
  lines.push("");
  lines.push(report.changed ? "Setup changed local state as listed above." : "Setup changed nothing: installation is already up to date.");
  if (report.nextSteps.length > 0) {
    lines.push("Next steps (all optional):");
    for (const step of report.nextSteps) lines.push(`  - ${step}`);
  }
  return lines.join("\n");
}

export function formatDoctorReport(report: DoctorReport): string {
  const lines: string[] = [`ODYSSEY doctor ${report.odysseyVersion}`, ""];
  for (const line of doctorLines(report)) lines.push(line);
  lines.push("");
  lines.push(`Overall: ${report.status}`);
  return lines.join("\n");
}
