/**
 * `odyssey connect` and `odyssey disconnect` — auto-detect and configure
 * Odyssey's MCP server across Claude Code CLI, Claude Desktop GUI, OpenAI
 * Codex CLI/App, Gemini CLI, Cursor, Antigravity, and OpenCode.
 *
 * Design invariants:
 * - Single component owner for reading/writing external client MCP entries.
 * - Never touches other MCP servers or unrelated client settings.
 * - Refuses to overwrite malformed JSON files; uses atomic temp-file renames.
 * - Managed TOML block markers for Codex `config.toml` preserve comments and
 *   all other sections verbatim.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const CONNECT_CLIENT_IDS = [
  "claude",
  "claude-desktop",
  "codex",
  "gemini",
  "cursor",
  "antigravity",
  "opencode",
] as const;

export type ConnectClientId = (typeof CONNECT_CLIENT_IDS)[number];

export interface ConnectClientSpec {
  readonly id: ConnectClientId;
  readonly label: string;
  readonly kind: "cli" | "gui" | "cli+gui";
  readonly format: "json-mcp-servers" | "json-opencode" | "toml-codex";
  readonly configPath: string;
  readonly detected: boolean;
  readonly connected: boolean;
}

export interface ConnectEnvironment {
  readonly homeDir?: string;
  readonly platform?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly exists?: (path: string) => boolean;
  readonly commandOnPath?: (bin: string) => string | null;
}

export interface ConnectLaunchSpec {
  readonly command: string;
  readonly args: readonly string[];
}

export interface ConnectActionOutcome {
  readonly id: ConnectClientId;
  readonly label: string;
  readonly configPath: string;
  readonly status: "connected" | "updated" | "disconnected" | "not-connected" | "skipped" | "error";
  readonly detail: string;
}

const TOML_BLOCK_START = "# odyssey-mcp-start";
const TOML_BLOCK_END = "# odyssey-mcp-end";

function defaultCommandOnPath(bin: string): string | null {
  try {
    const res = Bun.spawnSync({ cmd: ["sh", "-c", `command -v ${bin}`], stdout: "pipe", stderr: "pipe" });
    if (res.exitCode !== 0) return null;
    const found = new TextDecoder().decode(res.stdout).trim();
    return found.length > 0 ? found : null;
  } catch {
    return null;
  }
}

function appConfigRoot(home: string, platform: string, env: Readonly<Record<string, string | undefined>>): string {
  if (platform === "darwin") return join(home, "Library", "Application Support");
  return env["XDG_CONFIG_HOME"] || join(home, ".config");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapeTomlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function buildTomlManagedBlock(launch: ConnectLaunchSpec): string {
  const argsList = launch.args.map(escapeTomlString).join(", ");
  return [
    TOML_BLOCK_START,
    "[mcp_servers.odyssey]",
    `command = ${escapeTomlString(launch.command)}`,
    `args = [${argsList}]`,
    TOML_BLOCK_END,
  ].join("\n");
}

function hasTomlOdysseyEntry(content: string): boolean {
  return content.includes(TOML_BLOCK_START) || /^\s*\[mcp_servers\.odyssey\]\s*$/m.test(content);
}

function upsertTomlOdysseyEntry(content: string, launch: ConnectLaunchSpec): { readonly next: string; readonly updated: boolean } {
  const block = buildTomlManagedBlock(launch);
  const startIdx = content.indexOf(TOML_BLOCK_START);
  const endIdx = content.indexOf(TOML_BLOCK_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = content.slice(0, startIdx);
    const after = content.slice(endIdx + TOML_BLOCK_END.length);
    return { next: `${before}${block}${after}`, updated: true };
  }

  // Replace an existing unmanaged [mcp_servers.odyssey] section if present.
  const sectionRe = /^[ \t]*\[mcp_servers\.odyssey\][ \t]*\r?\n(?:(?![ \t]*\[)[^\n]*\r?\n?)*/m;
  if (sectionRe.test(content)) {
    return { next: content.replace(sectionRe, `${block}\n`), updated: true };
  }

  const trimmed = content.replace(/\s+$/, "");
  const next = trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`;
  return { next, updated: false };
}

function removeTomlOdysseyEntry(content: string): { readonly next: string; readonly removed: boolean } {
  const startIdx = content.indexOf(TOML_BLOCK_START);
  const endIdx = content.indexOf(TOML_BLOCK_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = content.slice(0, startIdx).replace(/[ \t]*\r?\n?$/, "");
    const after = content.slice(endIdx + TOML_BLOCK_END.length).replace(/^\r?\n/, "");
    const combined = before && after ? `${before}\n\n${after}` : `${before}${after}`;
    return { next: combined ? `${combined.replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "")}\n` : "", removed: true };
  }

  const sectionRe = /^[ \t]*\[mcp_servers\.odyssey\][ \t]*\r?\n(?:(?![ \t]*\[)[^\n]*\r?\n?)*/m;
  if (sectionRe.test(content)) {
    const cleaned = content.replace(sectionRe, "").replace(/\n{3,}/g, "\n\n").trim();
    return { next: cleaned ? `${cleaned}\n` : "", removed: true };
  }

  return { next: content, removed: false };
}

function writeFileAtomically(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.odyssey-tmp-${randomUUID().slice(0, 8)}`;
  writeFileSync(tempPath, content);
  renameSync(tempPath, filePath);
}

function checkJsonConnected(filePath: string, key: "mcpServers" | "mcp", exists: (p: string) => boolean): boolean {
  if (!exists(filePath)) return false;
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!isObject(parsed)) return false;
    const section = parsed[key];
    return isObject(section) && section["odyssey"] !== undefined;
  } catch {
    return false;
  }
}

function checkTomlConnected(filePath: string, exists: (p: string) => boolean): boolean {
  if (!exists(filePath)) return false;
  try {
    return hasTomlOdysseyEntry(readFileSync(filePath, "utf8"));
  } catch {
    return false;
  }
}

/**
 * Inspect all supported AI clients (CLI & GUI) on the host to see which ones
 * are installed and whether Odyssey's MCP server is already connected.
 */
export function discoverConnectClients(options: ConnectEnvironment = {}): ConnectClientSpec[] {
  const home = options.homeDir ?? homedir();
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;
  const onPath = options.commandOnPath ?? defaultCommandOnPath;
  const appConfig = appConfigRoot(home, platform, env);
  const codexHome = env["CODEX_HOME"] || join(home, ".codex");

  const claudeConfig = join(home, ".claude.json");
  const claudeDesktopConfig = join(appConfig, "Claude", "claude_desktop_config.json");
  const codexConfig = join(codexHome, "config.toml");
  const geminiConfig = join(home, ".gemini", "settings.json");
  const cursorConfig = join(home, ".cursor", "mcp.json");
  const antigravityConfig = join(home, ".gemini", "antigravity", "mcp_config.json");
  const opencodeConfig = join(home, ".config", "opencode", "opencode.json");

  return [
    {
      id: "claude",
      label: "Claude Code CLI",
      kind: "cli",
      format: "json-mcp-servers",
      configPath: claudeConfig,
      detected: exists(claudeConfig) || exists(join(home, ".claude")) || onPath("claude") !== null,
      connected: checkJsonConnected(claudeConfig, "mcpServers", exists),
    },
    {
      id: "claude-desktop",
      label: "Claude Desktop GUI",
      kind: "gui",
      format: "json-mcp-servers",
      configPath: claudeDesktopConfig,
      detected:
        exists(claudeDesktopConfig) ||
        exists(join(appConfig, "Claude")) ||
        (platform === "darwin" && exists("/Applications/Claude.app")),
      connected: checkJsonConnected(claudeDesktopConfig, "mcpServers", exists),
    },
    {
      id: "codex",
      label: "OpenAI Codex CLI / App",
      kind: "cli+gui",
      format: "toml-codex",
      configPath: codexConfig,
      detected:
        exists(codexConfig) ||
        exists(codexHome) ||
        onPath("codex") !== null ||
        (platform === "darwin" && exists("/Applications/Codex.app")),
      connected: checkTomlConnected(codexConfig, exists),
    },
    {
      id: "gemini",
      label: "Gemini CLI",
      kind: "cli",
      format: "json-mcp-servers",
      configPath: geminiConfig,
      detected: exists(geminiConfig) || onPath("gemini") !== null,
      connected: checkJsonConnected(geminiConfig, "mcpServers", exists),
    },
    {
      id: "cursor",
      label: "Cursor IDE",
      kind: "gui",
      format: "json-mcp-servers",
      configPath: cursorConfig,
      detected:
        exists(cursorConfig) ||
        exists(join(home, ".cursor")) ||
        (platform === "darwin" && exists("/Applications/Cursor.app")),
      connected: checkJsonConnected(cursorConfig, "mcpServers", exists),
    },
    {
      id: "antigravity",
      label: "Antigravity",
      kind: "gui",
      format: "json-mcp-servers",
      configPath: antigravityConfig,
      detected: exists(antigravityConfig) || exists(join(home, ".gemini", "antigravity")),
      connected: checkJsonConnected(antigravityConfig, "mcpServers", exists),
    },
    {
      id: "opencode",
      label: "OpenCode",
      kind: "cli+gui",
      format: "json-opencode",
      configPath: opencodeConfig,
      detected: exists(opencodeConfig) || exists(join(home, ".config", "opencode")) || onPath("opencode") !== null,
      connected: checkJsonConnected(opencodeConfig, "mcp", exists),
    },
  ];
}

/**
 * Resolve the executable and MCP server arguments written into client configs.
 */
export function resolveOdysseyMcpLaunch(options: {
  readonly dbPath: string;
  readonly enableWorker: boolean;
  readonly onlineAdvisories: boolean;
  readonly env?: ConnectEnvironment;
}): ConnectLaunchSpec {
  const home = options.env?.homeDir ?? homedir();
  const exists = options.env?.exists ?? existsSync;
  const onPath = options.env?.commandOnPath ?? defaultCommandOnPath;
  const mcpArgs: string[] = ["mcp-server"];
  if (options.enableWorker) mcpArgs.push("--enable-worker");
  if (options.onlineAdvisories) mcpArgs.push("--online-advisories");
  mcpArgs.push("--db", resolve(options.dbPath));

  const userBin = join(home, ".local", "bin", "odyssey");
  if (exists(userBin)) {
    return { command: userBin, args: mcpArgs };
  }
  const pathBin = onPath("odyssey");
  if (pathBin) {
    return { command: pathBin, args: mcpArgs };
  }
  // Source checkout fallback.
  const bunBin = onPath("bun") ?? process.argv[0] ?? "bun";
  const bundledJs = resolve("odyssey.js");
  if (exists(bundledJs)) {
    return { command: bunBin, args: ["--no-env-file", bundledJs, ...mcpArgs] };
  }
  return { command: bunBin, args: ["--no-env-file", resolve("src", "cli", "index.ts"), ...mcpArgs] };
}

function connectSingleClient(spec: ConnectClientSpec, launch: ConnectLaunchSpec): ConnectActionOutcome {
  try {
    if (spec.format === "toml-codex") {
      const existing = existsSync(spec.configPath) ? readFileSync(spec.configPath, "utf8") : "";
      const { next, updated } = upsertTomlOdysseyEntry(existing, launch);
      writeFileAtomically(spec.configPath, next);
      return {
        id: spec.id,
        label: spec.label,
        configPath: spec.configPath,
        status: updated ? "updated" : "connected",
        detail: `${updated ? "Updated" : "Added"} [mcp_servers.odyssey] in ${spec.configPath}`,
      };
    }

    const sectionKey = spec.format === "json-opencode" ? "mcp" : "mcpServers";
    let root: Record<string, unknown> = {};
    if (existsSync(spec.configPath)) {
      const raw = readFileSync(spec.configPath, "utf8").trim();
      if (raw.length > 0) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return {
            id: spec.id,
            label: spec.label,
            configPath: spec.configPath,
            status: "error",
            detail: `Refused to modify malformed JSON in ${spec.configPath}`,
          };
        }
        if (!isObject(parsed)) {
          return {
            id: spec.id,
            label: spec.label,
            configPath: spec.configPath,
            status: "error",
            detail: `Expected a top-level JSON object in ${spec.configPath}`,
          };
        }
        root = { ...parsed };
      }
    }

    const existingSection = isObject(root[sectionKey]) ? { ...(root[sectionKey] as Record<string, unknown>) } : {};
    const alreadyPresent = existingSection["odyssey"] !== undefined;

    existingSection["odyssey"] =
      spec.format === "json-opencode"
        ? { type: "local", command: [launch.command, ...launch.args], enabled: true }
        : { command: launch.command, args: [...launch.args] };

    root[sectionKey] = existingSection;
    writeFileAtomically(spec.configPath, `${JSON.stringify(root, null, 2)}\n`);
    return {
      id: spec.id,
      label: spec.label,
      configPath: spec.configPath,
      status: alreadyPresent ? "updated" : "connected",
      detail: `${alreadyPresent ? "Updated" : "Added"} ${sectionKey}.odyssey in ${spec.configPath}`,
    };
  } catch (err) {
    return {
      id: spec.id,
      label: spec.label,
      configPath: spec.configPath,
      status: "error",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

function disconnectSingleClient(spec: ConnectClientSpec): ConnectActionOutcome {
  if (!existsSync(spec.configPath)) {
    return {
      id: spec.id,
      label: spec.label,
      configPath: spec.configPath,
      status: "not-connected",
      detail: `Config not found (${spec.configPath})`,
    };
  }
  try {
    if (spec.format === "toml-codex") {
      const existing = readFileSync(spec.configPath, "utf8");
      const { next, removed } = removeTomlOdysseyEntry(existing);
      if (!removed) {
        return {
          id: spec.id,
          label: spec.label,
          configPath: spec.configPath,
          status: "not-connected",
          detail: "No Odyssey MCP entry present.",
        };
      }
      writeFileAtomically(spec.configPath, next);
      return {
        id: spec.id,
        label: spec.label,
        configPath: spec.configPath,
        status: "disconnected",
        detail: `Removed [mcp_servers.odyssey] from ${spec.configPath}`,
      };
    }

    const sectionKey = spec.format === "json-opencode" ? "mcp" : "mcpServers";
    const raw = readFileSync(spec.configPath, "utf8").trim();
    if (!raw) {
      return {
        id: spec.id,
        label: spec.label,
        configPath: spec.configPath,
        status: "not-connected",
        detail: "Config file is empty.",
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        id: spec.id,
        label: spec.label,
        configPath: spec.configPath,
        status: "error",
        detail: `Refused to modify malformed JSON in ${spec.configPath}`,
      };
    }
    if (!isObject(parsed) || !isObject(parsed[sectionKey])) {
      return {
        id: spec.id,
        label: spec.label,
        configPath: spec.configPath,
        status: "not-connected",
        detail: "No Odyssey MCP entry present.",
      };
    }
    const section = { ...(parsed[sectionKey] as Record<string, unknown>) };
    if (section["odyssey"] === undefined) {
      return {
        id: spec.id,
        label: spec.label,
        configPath: spec.configPath,
        status: "not-connected",
        detail: "No Odyssey MCP entry present.",
      };
    }
    delete section["odyssey"];
    const nextRoot = { ...parsed, [sectionKey]: section };
    writeFileAtomically(spec.configPath, `${JSON.stringify(nextRoot, null, 2)}\n`);
    return {
      id: spec.id,
      label: spec.label,
      configPath: spec.configPath,
      status: "disconnected",
      detail: `Removed ${sectionKey}.odyssey from ${spec.configPath}`,
    };
  } catch (err) {
    return {
      id: spec.id,
      label: spec.label,
      configPath: spec.configPath,
      status: "error",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

export function resolveTargetClients(
  requested: readonly string[],
  discovered: readonly ConnectClientSpec[],
  mode: "connect" | "disconnect",
): { readonly ok: true; readonly targets: ConnectClientSpec[] } | { readonly ok: false; readonly error: string } {
  const byId = new Map(discovered.map((c) => [c.id, c]));
  const normalized = requested.map((r) => r.trim().toLowerCase()).filter(Boolean);

  if (normalized.length === 0 || normalized.includes("all")) {
    const targets =
      mode === "disconnect"
        ? discovered.filter((c) => c.connected)
        : discovered.filter((c) => c.detected);
    return { ok: true, targets };
  }

  const targets: ConnectClientSpec[] = [];
  const seen = new Set<string>();
  for (const name of normalized) {
    const spec = byId.get(name as ConnectClientId);
    if (!spec) {
      return {
        ok: false,
        error: `Unknown client "${name}". Supported clients: ${CONNECT_CLIENT_IDS.join(", ")}, all.`,
      };
    }
    if (!seen.has(spec.id)) {
      seen.add(spec.id);
      targets.push(spec);
    }
  }
  return { ok: true, targets };
}

export function connectClients(options: {
  readonly requested: readonly string[];
  readonly launch: ConnectLaunchSpec;
  readonly env?: ConnectEnvironment;
}): { readonly ok: true; readonly outcomes: ConnectActionOutcome[] } | { readonly ok: false; readonly error: string } {
  const discovered = discoverConnectClients(options.env);
  const resolved = resolveTargetClients(options.requested, discovered, "connect");
  if (!resolved.ok) return resolved;
  const outcomes = resolved.targets.map((spec) => connectSingleClient(spec, options.launch));
  return { ok: true, outcomes };
}

export function disconnectClients(options: {
  readonly requested: readonly string[];
  readonly env?: ConnectEnvironment;
}): { readonly ok: true; readonly outcomes: ConnectActionOutcome[] } | { readonly ok: false; readonly error: string } {
  const discovered = discoverConnectClients(options.env);
  const resolved = resolveTargetClients(options.requested, discovered, "disconnect");
  if (!resolved.ok) return resolved;
  const outcomes = resolved.targets.map((spec) => disconnectSingleClient(spec));
  return { ok: true, outcomes };
}

export function formatConnectStatus(clients: readonly ConnectClientSpec[]): string {
  const lines = ["Odyssey MCP client connections:", ""];
  for (const c of clients) {
    const badge = c.connected ? "[connected]  " : c.detected ? "[detected]   " : "[not found]  ";
    lines.push(`  ${badge} ${c.id.padEnd(15)} ${c.label.padEnd(24)} ${c.configPath}`);
  }
  lines.push("");
  lines.push("Connect all detected clients:   odyssey connect");
  lines.push("Connect specific clients:       odyssey connect claude codex gemini");
  lines.push("Disconnect all clients:         odyssey disconnect");
  return lines.join("\n");
}
