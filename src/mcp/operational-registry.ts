/**
 * Auto-discovery and operator registry for executable operational MCP servers
 * (Cybermes native binary, OpenCode, Claude Code, Claude Desktop, Cursor,
 * Codex, VS Code, Antigravity, and operator-added servers).
 *
 * Security invariants:
 * - Discovery is strictly read-only and never executes binaries or imports
 *   credentials/API keys from third-party config files.
 * - Every `tools/list` and `tools/call` goes through `OperationalMcpClient`
 *   under CHANDRA authorization and MONOLITH audit.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

const hostArch = (): string => (process as unknown as { arch?: string }).arch ?? "arm64";
import type { ChandraSupervisor } from "../chandra/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import {
  OperationalMcpClient,
  type McpToolCallResult,
  type McpToolDefinition,
  type McpToolListResult,
  type OperationalMcpServerConfig,
} from "./tool-client.ts";
import type { Desktop } from "./discovery.ts";

export type OperationalMcpHealth = "online" | "offline" | "error" | "unprobed" | "disabled";

export interface CachedMcpToolSummary {
  readonly name: string;
  readonly description: string;
  /** Compact parameter hints extracted from inputSchema (`*` marks required params). */
  readonly params?: readonly string[];
}

export interface DiscoveredOperationalMcp {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly transport: "stdio" | "http";
  readonly command?: string;
  readonly args?: readonly string[];
  readonly url?: string;
  readonly enabled: boolean;
  readonly autoDetected: boolean;
  readonly credentialsOmitted: boolean;
  readonly health: OperationalMcpHealth;
  readonly toolCount: number;
  readonly cachedTools?: readonly CachedMcpToolSummary[];
  readonly lastProbedAt?: string | null;
  readonly lastOkAt?: string | null;
  readonly lastErrorAt?: string | null;
  readonly lastDurationMs?: number | null;
  readonly lastError?: string | null;
}

interface ToolCacheEntry {
  readonly probedAt: string;
  readonly tools: readonly CachedMcpToolSummary[];
  readonly error?: string | null;
  readonly health?: "online" | "offline" | "error";
  readonly lastOkAt?: string | null;
  readonly lastErrorAt?: string | null;
  readonly lastDurationMs?: number | null;
}

function summarizeToolParams(inputSchema: Record<string, unknown> | undefined): readonly string[] | undefined {
  if (!inputSchema || !isPlainObject(inputSchema)) return undefined;
  const props = inputSchema["properties"];
  if (!isPlainObject(props)) return undefined;
  const required = new Set(
    Array.isArray(inputSchema["required"])
      ? inputSchema["required"].filter((x): x is string => typeof x === "string")
      : [],
  );
  const keys = Object.keys(props);
  if (keys.length === 0) return [];
  // Put required params first, then optional params (cap at 6 keys to stay compact).
  const ordered = [
    ...keys.filter((k) => required.has(k)).map((k) => `${k}*`),
    ...keys.filter((k) => !required.has(k)),
  ];
  return ordered.slice(0, 6);
}

interface PersistedRegistryState {
  readonly enabled: Record<string, boolean>;
  readonly custom: OperationalMcpServerConfig[];
  readonly toolCache: Record<string, ToolCacheEntry>;
}

const OFFLINE_ERROR_RE =
  /econnrefused|enotfound|ehostunreach|econnreset|etimedout|enoent|eai_again|spawn|timed out|timeout|fetch failed|unable to connect|failed to connect|socket|closed before|exited with code|connection refused|network error|not found/i;

export function classifyMcpError(errorMessage: string | null | undefined): "offline" | "error" {
  const msg = (errorMessage ?? "").trim();
  if (!msg) return "error";
  return OFFLINE_ERROR_RE.test(msg) ? "offline" : "error";
}

function deriveHealth(enabled: boolean, cache: ToolCacheEntry | undefined): OperationalMcpHealth {
  if (!enabled) return "disabled";
  if (!cache) return "unprobed";
  if (cache.error) {
    return cache.health === "offline" || cache.health === "error"
      ? cache.health
      : classifyMcpError(cache.error);
  }
  return cache.health ?? "online";
}

const MAX_CONFIG_BYTES = 1024 * 1024;
const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;

function slugifyServerId(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return SAFE_ID_RE.test(cleaned) ? cleaned : "mcp-server";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareSemverNames(a: string, b: string): number {
  const parse = (name: string) => {
    const m = /v?(\d+)\.(\d+)\.(\d+)/.exec(name);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  };
  const va = parse(a);
  const vb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    if (va[i]! !== vb[i]!) return vb[i]! - va[i]!;
  }
  return b.localeCompare(a);
}

/** Find the newest executable Cybermes MCP binary in `~/.cybermes/bin` matching this host platform. */
export function resolveLocalCybermesBinary(
  home: string,
  platform: string = process.platform,
  arch: string = hostArch(),
): string | null {
  const binDir = join(home, ".cybermes", "bin");
  try {
    const entries = readdirSync(binDir).filter((name) => /^cybermes-mcp-/.test(name));
    if (entries.length === 0) return null;
    const osTag = platform === "darwin" ? "darwin" : platform === "win32" ? "windows" : "linux";
    const archTag = arch === "arm64" ? "arm64" : "amd64";
    const matching = entries.filter((name) => name.includes(osTag) && (name.includes(archTag) || !/arm64|amd64|x64/.test(name)));
    const pool = (matching.length > 0 ? matching : entries).sort(compareSemverNames);
    for (const candidate of pool) {
      const fullPath = join(binDir, candidate);
      try {
        const st = statSync(fullPath);
        if (st.isFile()) {
          return fullPath;
        }
      } catch {
        continue;
      }
    }
    return null;
  } catch {
    return null;
  }
}

interface ClientConfigSource {
  readonly label: string;
  readonly keys: readonly string[];
  readonly files: readonly string[];
}

function operationalClientSources({ home, platform, env }: Desktop): readonly ClientConfigSource[] {
  const mac = platform === "darwin";
  const win = platform === "win32";
  const appConfig = win
    ? (env.APPDATA || join(home, "AppData", "Roaming"))
    : mac
      ? join(home, "Library", "Application Support")
      : (env.XDG_CONFIG_HOME || join(home, ".config"));
  const xdg = env.XDG_CONFIG_HOME || join(home, ".config");
  return [
    { label: "OpenCode", keys: ["mcp", "mcpServers"], files: [join(xdg, "opencode", "opencode.json"), join(xdg, "opencode", "opencode.jsonc")] },
    { label: "Claude Code", keys: ["mcpServers"], files: [join(home, ".claude.json")] },
    { label: "Claude Desktop", keys: ["mcpServers"], files: [join(appConfig, "Claude", "claude_desktop_config.json")] },
    { label: "Cursor", keys: ["mcpServers"], files: [join(home, ".cursor", "mcp.json")] },
    { label: "Codex", keys: ["mcp_servers"], files: [join(env.CODEX_HOME || join(home, ".codex"), "config.toml")] },
    { label: "VS Code", keys: ["servers", "mcpServers"], files: [join(appConfig, "Code", "User", "mcp.json")] },
    { label: "Antigravity", keys: ["mcpServers"], files: [join(home, ".gemini", "antigravity", "mcp_config.json")] },
  ];
}

function readConfigSafely(path: string): Record<string, unknown> | null {
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size === 0 || st.size > MAX_CONFIG_BYTES) return null;
    const text = readFileSync(path, "utf8");
    const parsed = path.endsWith(".toml") ? Bun.TOML.parse(text) : Bun.JSONC.parse(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractEntries(container: Record<string, unknown>): [string, Record<string, unknown>][] {
  const out: [string, Record<string, unknown>][] = [];
  for (const [key, value] of Object.entries(container)) {
    if (!isPlainObject(value)) continue;
    // Some OpenCode configs nest `{ servers: { cybermes: {...}, burp: {...} } }` inside `mcp`.
    if (key === "servers" && !("command" in value) && !("url" in value) && !("serverUrl" in value)) {
      for (const [subKey, subVal] of Object.entries(value)) {
        if (isPlainObject(subVal)) out.push([subKey, subVal]);
      }
      continue;
    }
    out.push([key, value]);
  }
  return out.slice(0, 100);
}

type ScannedOperationalMcp = Omit<DiscoveredOperationalMcp, "enabled" | "health" | "toolCount">;

function parseEntryToConfig(
  rawName: string,
  entry: Record<string, unknown>,
  source: string,
  localCybermesBinary: string | null,
): ScannedOperationalMcp | null {
  if (entry["disabled"] === true || entry["enabled"] === false) return null;
  const id = slugifyServerId(rawName);
  const credentialsOmitted = Object.keys(entry).some((k) => /headers|env|token|key|auth|secret|password/i.test(k));

  // Stdio transport: either `command: string[]` (OpenCode style) or `command: string` + `args?: string[]` (Claude/Cursor style).
  if (Array.isArray(entry["command"])) {
    const parts = entry["command"].filter((x): x is string => typeof x === "string" && x.length > 0);
    if (parts.length === 0) return null;
    let cmd = parts[0]!;
    let args = parts.slice(1);
    if (localCybermesBinary && /(?:^|\/)cybermes-mcp(?:-|$)/i.test(cmd)) {
      cmd = localCybermesBinary;
      args = [];
    }
    return {
      id,
      name: rawName.slice(0, 48),
      source,
      transport: "stdio",
      command: cmd,
      args,
      autoDetected: true,
      credentialsOmitted,
    };
  }

  if (typeof entry["command"] === "string" && entry["command"].trim().length > 0) {
    let cmd = entry["command"].trim();
    let args = Array.isArray(entry["args"])
      ? entry["args"].filter((x): x is string => typeof x === "string")
      : [];
    const invokesCybermes =
      /(?:^|\/)cybermes-mcp(?:-|$)/i.test(cmd) ||
      (cmd === "npx" && args.some((a) => /^cybermes-mcp(?:@|$)/i.test(a)));
    if (localCybermesBinary && invokesCybermes) {
      cmd = localCybermesBinary;
      args = [];
    }
    return {
      id,
      name: rawName.slice(0, 48),
      source,
      transport: "stdio",
      command: cmd,
      args,
      autoDetected: true,
      credentialsOmitted,
    };
  }

  // HTTP / Streamable-HTTP transport.
  const rawUrl = typeof entry["url"] === "string" ? entry["url"] : typeof entry["serverUrl"] === "string" ? entry["serverUrl"] : null;
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl.trim());
      const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1" || parsed.hostname === "[::1]";
      if (parsed.username || parsed.password) return null;
      if (parsed.protocol === "https:" || (parsed.protocol === "http:" && isLoopback)) {
        return {
          id,
          name: rawName.slice(0, 48),
          source,
          transport: "http",
          url: parsed.href,
          autoDetected: true,
          credentialsOmitted,
        };
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Scan the local desktop for executable MCP servers (Cybermes binary + OpenCode,
 * Claude Code, Claude Desktop, Cursor, Codex, VS Code, Antigravity configs).
 * Deduplicates by server ID, preferring direct native binaries over `npx` wrappers.
 */
export function scanOperationalMcpServers(
  desktop: Desktop,
  options: { readonly arch?: string } = {},
): ScannedOperationalMcp[] {
  const byId = new Map<string, ScannedOperationalMcp>();
  const localCybermes = resolveLocalCybermesBinary(desktop.home, desktop.platform, options.arch ?? hostArch());

  if (localCybermes) {
    byId.set("cybermes", {
      id: "cybermes",
      name: "cybermes",
      source: "Cybermes local binary",
      transport: "stdio",
      command: localCybermes,
      args: [],
      autoDetected: true,
      credentialsOmitted: false,
    });
  }

  for (const client of operationalClientSources(desktop)) {
    for (const filePath of client.files) {
      const parsed = readConfigSafely(filePath);
      if (!parsed) continue;
      for (const mapKey of client.keys) {
        const mapVal = parsed[mapKey];
        if (!isPlainObject(mapVal)) continue;
        for (const [entryName, entryObj] of extractEntries(mapVal)) {
          const item = parseEntryToConfig(entryName, entryObj, client.label, localCybermes);
          if (!item) continue;
          const existing = byId.get(item.id);
          // Prefer native absolute binaries over npx / relative commands.
          if (!existing) {
            byId.set(item.id, item);
          } else if (
            existing.transport === "stdio" &&
            item.transport === "stdio" &&
            !isAbsolute(existing.command ?? "") &&
            isAbsolute(item.command ?? "")
          ) {
            byId.set(item.id, item);
          }
        }
      }
    }
  }

  return [...byId.values()].sort((a, b) => {
    if (a.id === "cybermes") return -1;
    if (b.id === "cybermes") return 1;
    return a.id.localeCompare(b.id);
  });
}

export interface OperationalMcpRegistryOptions {
  readonly runtimeDir: string;
  readonly desktop: Desktop;
  readonly store?: MonolithStore;
  readonly supervisor?: ChandraSupervisor;
  readonly fetchImpl?: typeof fetch;
  readonly arch?: string;
}

export class OperationalMcpRegistry {
  private readonly stateFile: string;
  private readonly desktop: Desktop;
  private readonly arch: string;
  private readonly store: MonolithStore | undefined;
  private readonly supervisor: ChandraSupervisor | undefined;
  private readonly fetchImpl: typeof fetch | undefined;
  private state: PersistedRegistryState;

  constructor(options: OperationalMcpRegistryOptions) {
    this.stateFile = join(resolve(options.runtimeDir), "operational-mcp.json");
    this.desktop = options.desktop;
    this.arch = options.arch ?? hostArch();
    this.store = options.store;
    this.supervisor = options.supervisor;
    this.fetchImpl = options.fetchImpl;
    this.state = this.loadState();
  }

  private loadState(): PersistedRegistryState {
    try {
      if (!existsSync(this.stateFile)) {
        return { enabled: {}, custom: [], toolCache: {} };
      }
      const raw = JSON.parse(readFileSync(this.stateFile, "utf8"));
      if (!isPlainObject(raw)) return { enabled: {}, custom: [], toolCache: {} };
      return {
        enabled: isPlainObject(raw["enabled"]) ? (raw["enabled"] as Record<string, boolean>) : {},
        custom: Array.isArray(raw["custom"]) ? (raw["custom"] as OperationalMcpServerConfig[]) : [],
        toolCache: isPlainObject(raw["toolCache"])
          ? (raw["toolCache"] as PersistedRegistryState["toolCache"])
          : {},
      };
    } catch {
      return { enabled: {}, custom: [], toolCache: {} };
    }
  }

  private saveState(): void {
    try {
      const dir = dirname(this.stateFile);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2) + "\n", { mode: 0o600 });
    } catch {
      // Ephemeral / read-only runtime directories fall back to in-memory state.
    }
  }

  private createClient(supervisor?: ChandraSupervisor, capability?: string): OperationalMcpClient {
    return new OperationalMcpClient({
      ...(supervisor ? { supervisor } : this.supervisor ? { supervisor: this.supervisor } : {}),
      ...(this.store ? { store: this.store } : {}),
      ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
      ...(capability ? { capability } : {}),
    });
  }

  /** List all discovered + custom operational MCP servers with their enabled state and cached tool lists. */
  listServers(): DiscoveredOperationalMcp[] {
    const discovered = scanOperationalMcpServers(this.desktop, { arch: this.arch });
    const byId = new Map<string, DiscoveredOperationalMcp>();

    for (const item of discovered) {
      // Cybermes local native binary is auto-enabled by default unless explicitly disabled by the operator.
      const defaultEnabled = item.id === "cybermes" && item.source === "Cybermes local binary";
      const enabled = Object.hasOwn(this.state.enabled, item.id) ? Boolean(this.state.enabled[item.id]) : defaultEnabled;
      const cache = this.state.toolCache[item.id];
      const health = deriveHealth(enabled, cache);
      byId.set(item.id, {
        ...item,
        enabled,
        health,
        toolCount: cache?.tools.length ?? 0,
        ...(cache
          ? {
              cachedTools: cache.tools,
              lastProbedAt: cache.probedAt,
              lastOkAt: cache.lastOkAt ?? (cache.error ? null : cache.probedAt),
              lastErrorAt: cache.lastErrorAt ?? (cache.error ? cache.probedAt : null),
              lastDurationMs: cache.lastDurationMs ?? null,
              lastError: cache.error ?? null,
            }
          : {}),
      });
    }

    for (const custom of this.state.custom) {
      const enabled = Object.hasOwn(this.state.enabled, custom.id) ? Boolean(this.state.enabled[custom.id]) : true;
      const cache = this.state.toolCache[custom.id];
      const health = deriveHealth(enabled, cache);
      byId.set(custom.id, {
        id: custom.id,
        name: custom.id,
        source: "Operator configured",
        transport: custom.transport,
        ...(custom.transport === "stdio" ? { command: custom.command, args: custom.args ?? [] } : { url: custom.url }),
        enabled,
        autoDetected: false,
        credentialsOmitted: false,
        health,
        toolCount: cache?.tools.length ?? 0,
        ...(cache
          ? {
              cachedTools: cache.tools,
              lastProbedAt: cache.probedAt,
              lastOkAt: cache.lastOkAt ?? (cache.error ? null : cache.probedAt),
              lastErrorAt: cache.lastErrorAt ?? (cache.error ? cache.probedAt : null),
              lastDurationMs: cache.lastDurationMs ?? null,
              lastError: cache.error ?? null,
            }
          : {}),
      });
    }

    return [...byId.values()];
  }

  /** Return only enabled servers in `OperationalMcpServerConfig` shape ready for execution. */
  enabledConfigs(): OperationalMcpServerConfig[] {
    const out: OperationalMcpServerConfig[] = [];
    for (const s of this.listServers()) {
      if (!s.enabled) continue;
      if (s.transport === "stdio" && s.command) {
        out.push({ id: s.id, transport: "stdio", command: s.command, args: s.args ?? [] });
      } else if (s.transport === "http" && s.url) {
        out.push({ id: s.id, transport: "http", url: s.url });
      }
    }
    return out;
  }

  getEnabledConfig(serverId: string): OperationalMcpServerConfig | null {
    return this.enabledConfigs().find((s) => s.id === serverId) ?? null;
  }

  setEnabled(serverId: string, enabled: boolean): DiscoveredOperationalMcp {
    const all = this.listServers();
    const target = all.find((s) => s.id === serverId);
    if (!target) throw new Error(`Unknown operational MCP server: ${serverId}`);
    this.state = { ...this.state, enabled: { ...this.state.enabled, [serverId]: enabled } };
    this.saveState();
    return this.listServers().find((s) => s.id === serverId) ?? { ...target, enabled, health: enabled ? "unprobed" : "disabled" };
  }

  registerCustom(config: OperationalMcpServerConfig): DiscoveredOperationalMcp {
    const id = slugifyServerId(config.id);
    if (!SAFE_ID_RE.test(id)) throw new Error("Invalid operational MCP server ID.");
    const normalized: OperationalMcpServerConfig =
      config.transport === "stdio"
        ? { id, transport: "stdio", command: config.command.trim(), args: [...(config.args ?? [])] }
        : { id, transport: "http", url: config.url.trim() };
    const filtered = this.state.custom.filter((c) => c.id !== id);
    this.state = {
      ...this.state,
      custom: [...filtered, normalized],
      enabled: { ...this.state.enabled, [id]: true },
    };
    this.saveState();
    return this.listServers().find((s) => s.id === id)!;
  }

  removeCustom(serverId: string): boolean {
    const before = this.state.custom.length;
    const filtered = this.state.custom.filter((c) => c.id !== serverId);
    if (filtered.length === before) return false;
    const nextEnabled = { ...this.state.enabled };
    delete nextEnabled[serverId];
    const nextCache = { ...this.state.toolCache };
    delete nextCache[serverId];
    this.state = { enabled: nextEnabled, custom: filtered, toolCache: nextCache };
    this.saveState();
    return true;
  }

  /** Probe tools on any discovered or custom server (for UI inspection or chat `odyssey_mcp_list`). */
  async probeTools(
    serverId: string,
    context: {
      readonly missionId: string;
      readonly runId?: string | null;
      readonly signal?: AbortSignal;
      readonly supervisor?: ChandraSupervisor;
      readonly capability?: string;
      readonly allowDisabled?: boolean;
      readonly timeoutMs?: number;
    },
  ): Promise<McpToolListResult> {
    const entry = this.listServers().find((s) => s.id === serverId);
    if (!entry) {
      return { ok: false, server: null, tools: [], durationMs: 0, error: `Unknown MCP server: ${serverId}`, audit: null };
    }
    if (!entry.enabled && !context.allowDisabled) {
      return { ok: false, server: null, tools: [], durationMs: 0, error: `MCP server "${serverId}" is disabled. Enable it in Settings → Integrations.`, audit: null };
    }
    const timeoutMs = context.timeoutMs ?? 20_000;
    const config: OperationalMcpServerConfig =
      entry.transport === "stdio"
        ? { id: entry.id, transport: "stdio", command: entry.command!, args: entry.args ?? [], timeoutMs }
        : { id: entry.id, transport: "http", url: entry.url!, timeoutMs };
    const client = this.createClient(context.supervisor, context.capability);
    const res = await client.listTools(config, {
      missionId: context.missionId,
      runId: context.runId ?? null,
      ...(context.signal ? { signal: context.signal } : {}),
    });
    const now = new Date().toISOString();
    const prev = this.state.toolCache[serverId];
    const health: "online" | "offline" | "error" = res.ok ? "online" : classifyMcpError(res.error);
    this.state = {
      ...this.state,
      toolCache: {
        ...this.state.toolCache,
        [serverId]: {
          probedAt: now,
          tools: res.ok
            ? res.tools.map((t: McpToolDefinition) => {
                const params = summarizeToolParams(t.inputSchema);
                return {
                  name: t.name,
                  description: t.description.slice(0, 220),
                  ...(params ? { params } : {}),
                };
              })
            : (prev?.tools ?? []),
          error: res.ok ? null : (res.error ?? "Probe failed"),
          health,
          lastOkAt: res.ok ? now : (prev?.lastOkAt ?? null),
          lastErrorAt: res.ok ? (prev?.lastErrorAt ?? null) : now,
          lastDurationMs: res.durationMs,
        },
      },
    };
    this.saveState();
    return res;
  }

  /** Probe every enabled operational MCP server concurrently and return per-server results. */
  async probeAllEnabled(context: {
    readonly missionId: string;
    readonly runId?: string | null;
    readonly signal?: AbortSignal;
    readonly supervisor?: ChandraSupervisor;
    readonly capability?: string;
    readonly timeoutMs?: number;
  }): Promise<{
    readonly results: readonly { readonly id: string; readonly ok: boolean; readonly health: OperationalMcpHealth; readonly toolCount: number; readonly durationMs: number; readonly error: string | null }[];
    readonly servers: readonly DiscoveredOperationalMcp[];
  }> {
    const enabled = this.listServers().filter((s) => s.enabled);
    const results = await Promise.all(
      enabled.map(async (srv) => {
        const res = await this.probeTools(srv.id, {
          ...context,
          timeoutMs: context.timeoutMs ?? 10_000,
        });
        return {
          id: srv.id,
          ok: res.ok,
          health: (res.ok ? "online" : classifyMcpError(res.error)) as OperationalMcpHealth,
          toolCount: res.tools.length,
          durationMs: res.durationMs,
          error: res.ok ? null : (res.error ?? "Probe failed"),
        };
      }),
    );
    return { results, servers: this.listServers() };
  }

  /** Invoke a tool on an enabled operational MCP server with CHANDRA authorization and MONOLITH audit. */
  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
    context: { readonly missionId: string; readonly runId?: string | null; readonly signal?: AbortSignal; readonly supervisor?: ChandraSupervisor; readonly capability?: string },
  ): Promise<McpToolCallResult> {
    const config = this.getEnabledConfig(serverId);
    if (!config) {
      const exists = this.listServers().some((s) => s.id === serverId);
      return {
        ok: false,
        content: [],
        text: "",
        isError: true,
        durationMs: 0,
        audit: null,
        error: exists
          ? `MCP server "${serverId}" is disabled. Enable it in Settings → Integrations.`
          : `Unknown operational MCP server: "${serverId}". Call odyssey_mcp_list to see available servers.`,
      };
    }
    const client = this.createClient(context.supervisor, context.capability);
    const res = await client.callTool(config, toolName, args, {
      missionId: context.missionId,
      runId: context.runId ?? null,
      ...(context.signal ? { signal: context.signal } : {}),
    });
    const now = new Date().toISOString();
    const prev = this.state.toolCache[serverId];
    // If the MCP transport responded validly (even if a specific tool returned isError=true),
    // the server itself is reachable/online. Only transport/protocol/policy failures mark offline/error.
    const nextHealth: "online" | "offline" | "error" = res.ok ? "online" : classifyMcpError(res.error);
    this.state = {
      ...this.state,
      toolCache: {
        ...this.state.toolCache,
        [serverId]: {
          probedAt: prev?.probedAt ?? now,
          tools: prev?.tools ?? [],
          error: res.ok ? null : (res.error ?? "Tool invocation failed"),
          health: nextHealth,
          lastOkAt: res.ok ? now : (prev?.lastOkAt ?? null),
          lastErrorAt: res.ok ? (prev?.lastErrorAt ?? null) : now,
          lastDurationMs: res.durationMs,
        },
      },
    };
    this.saveState();
    return res;
  }
}
