/**
 * Executable MCP tool client (Streamable HTTP and local stdio).
 *
 * Unlike `InformationalMcpClient` (which stays read-only on `resources/*`),
 * `OperationalMcpClient` unlocks `tools/list` and `tools/call` for operator-configured
 * offensive/security MCP servers (e.g., Cybermes, Odyssey MCP, ProjectDiscovery MCP)
 * under explicit CHANDRA capability authorization, timeouts, byte caps and MONOLITH audit.
 */
import { randomUUID } from "node:crypto";

import type { ChandraSupervisor } from "../chandra/index.ts";
import { deriveStableId } from "../contracts/canonical.ts";
import type { AuditRecord, IsoTimestamp } from "../contracts/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { ODYSSEY_VERSION } from "../extensions/verify.ts";

export const MCP_TOOL_PROTOCOL_VERSION = "2025-06-18";
export const MCP_TOOL_DEFAULT_TIMEOUT_MS = 60_000;
export const MCP_TOOL_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export type OperationalMcpServerConfig =
  | {
      readonly id: string;
      readonly transport: "http";
      readonly url: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly timeoutMs?: number;
      readonly maxResponseBytes?: number;
    }
  | {
      readonly id: string;
      readonly transport: "stdio";
      readonly command: string;
      readonly args?: readonly string[];
      readonly env?: Readonly<Record<string, string>>;
      readonly cwd?: string;
      readonly timeoutMs?: number;
      readonly maxResponseBytes?: number;
    };

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface McpToolCallResult {
  readonly ok: boolean;
  readonly isError: boolean;
  readonly content: readonly { readonly type: string; readonly text?: string }[];
  readonly text: string;
  readonly structuredContent?: unknown;
  readonly server?: { readonly name: string; readonly version: string } | null;
  readonly durationMs: number;
  readonly error?: string;
  readonly audit: AuditRecord | null;
}

export interface McpToolListResult {
  readonly ok: boolean;
  readonly server: { readonly name: string; readonly version: string } | null;
  readonly tools: readonly McpToolDefinition[];
  readonly durationMs: number;
  readonly error?: string;
  readonly audit: AuditRecord | null;
}

export interface OperationalMcpClientOptions {
  readonly supervisor?: ChandraSupervisor;
  readonly store?: MonolithStore;
  readonly capability?: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => IsoTimestamp;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractToolText(content: unknown): { items: { type: string; text?: string }[]; text: string } {
  if (!Array.isArray(content)) return { items: [], text: "" };
  const items: { type: string; text?: string }[] = [];
  const texts: string[] = [];
  for (const entry of content) {
    if (!isObject(entry) || typeof entry["type"] !== "string") continue;
    const text = typeof entry["text"] === "string" ? entry["text"] : undefined;
    items.push(text !== undefined ? { type: entry["type"], text } : { type: entry["type"] });
    if (text !== undefined) texts.push(text);
  }
  return { items, text: texts.join("\n") };
}

function parseJsonRpcPayload(raw: string, expectedId?: number): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      return isObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  // Streamable HTTP SSE framing: prefer exact id match so trailing progress notifications do not shadow the reply.
  let last: Record<string, unknown> | null = null;
  for (const line of trimmed.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try {
      const parsed = JSON.parse(data);
      if (isObject(parsed)) {
        if (expectedId !== undefined && parsed["id"] === expectedId) return parsed;
        if (expectedId === undefined || parsed["id"] !== undefined) last = parsed;
      }
    } catch {
      // ignore non-JSON SSE comments/fragments
    }
  }
  return last;
}

function safeStdioEnvironment(extra?: Readonly<Record<string, string>>): Record<string, string> {
  // Never leak host HAL provider API keys (ANTHROPIC_API_KEY, OPENAI_API_KEY, etc.) to external stdio MCP servers.
  const base: Record<string, string> = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "TERM", "USER"]) {
    const val = process.env[key];
    if (typeof val === "string") base[key] = val;
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) base[k] = v;
  }
  return base;
}

async function readBounded(response: Response, maxBytes: number, signal: AbortSignal): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) throw new Error("response-too-large");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      if (signal.aborted) throw new Error("aborted");
      const { done, value } = await reader.read();
      if (done || !value) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("response-too-large");
        throw new Error("response-too-large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

/**
 * Ephemeral per-exchange MCP tool client (HTTP or stdio).
 * Every operation is bounded by timeout and byte caps and recorded to MONOLITH audit.
 */
export class OperationalMcpClient {
  private readonly supervisor?: ChandraSupervisor;
  private readonly store?: MonolithStore;
  private readonly capability: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => IsoTimestamp;

  constructor(options: OperationalMcpClientOptions = {}) {
    if (options.supervisor) this.supervisor = options.supervisor;
    if (options.store) this.store = options.store;
    this.capability = options.capability ?? "mcp.invoke";
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private authorize(missionId: string, runId: string | null, serverId: string, action: string): { ok: boolean; reason?: string } {
    if (!this.supervisor) return { ok: true };
    const decision = this.supervisor.authorizeCapability({
      missionId,
      runId,
      capability: this.capability,
      now: this.now(),
    });
    const audit: AuditRecord = {
      ...decision.audit,
      metadata: { ...decision.audit.metadata, serverId, mcpAction: action },
    };
    this.persistAudit(audit);
    if (!decision.allowed) return { ok: false, reason: decision.reason };
    return { ok: true };
  }

  private recordAudit(
    missionId: string,
    runId: string | null,
    serverId: string,
    action: string,
    decision: "allow" | "deny",
    reasonCode: string,
    metadata: Record<string, string | number | boolean | null>,
  ): AuditRecord {
    const decidedAt = this.now();
    const audit: AuditRecord = {
      auditId: deriveStableId("aud", [missionId, runId ?? "", "mcp-tool", serverId, action, decision, reasonCode, decidedAt, randomUUID()]),
      missionId,
      runId,
      category: "capability",
      action: `mcp.tool.${action}:${serverId}`,
      decision,
      reasonCode,
      reason: `Operational MCP ${action} on ${serverId}: ${reasonCode}.`,
      decidedAt,
      metadata: { serverId, ...metadata },
    };
    this.persistAudit(audit);
    return audit;
  }

  private persistAudit(audit: AuditRecord): void {
    if (!this.store) return;
    try {
      if (this.store.getMission(audit.missionId) !== null) {
        this.store.recordAudit(audit);
      }
    } catch {
      // Never mask execution outcome on audit persistence error.
    }
  }

  private async runExchange(
    server: OperationalMcpServerConfig,
    requests: readonly { readonly id?: number; readonly method: string; readonly params?: Record<string, unknown> }[],
    signal?: AbortSignal,
  ): Promise<{ ok: true; responses: Record<number, Record<string, unknown>> } | { ok: false; error: string }> {
    const timeoutMs = Math.min(Math.max(server.timeoutMs ?? MCP_TOOL_DEFAULT_TIMEOUT_MS, 500), 600_000);
    const maxBytes = Math.min(Math.max(server.maxResponseBytes ?? MCP_TOOL_MAX_RESPONSE_BYTES, 4096), 8 * 1024 * 1024);

    if (server.transport === "http") {
      try {
        const parsedUrl = new URL(server.url);
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
          return { ok: false, error: `Unsupported MCP HTTP URL protocol: ${parsedUrl.protocol}` };
        }
      } catch {
        return { ok: false, error: "Invalid MCP HTTP server URL." };
      }
      const controller = new AbortController();
      if (signal?.aborted) return { ok: false, error: "cancelled" };
      const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
      const onAbort = () => controller.abort("cancelled");
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        let sessionId: string | null = null;
        const responses: Record<number, Record<string, unknown>> = {};
        for (const req of requests) {
          const payload = req.id !== undefined
            ? { jsonrpc: "2.0", id: req.id, method: req.method, ...(req.params !== undefined ? { params: req.params } : {}) }
            : { jsonrpc: "2.0", method: req.method, ...(req.params !== undefined ? { params: req.params } : {}) };
          const headers: Record<string, string> = {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            ...(server.headers ?? {}),
            ...(sessionId ? { "mcp-session-id": sessionId } : {}),
          };
          const res = await this.fetchImpl(server.url, {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
            signal: controller.signal,
            redirect: "error",
          });
          if (res.status >= 400) {
            await res.body?.cancel().catch(() => {});
            return { ok: false, error: `HTTP ${res.status}` };
          }
          const sid = res.headers.get("mcp-session-id");
          if (sid) sessionId = sid;
          if (req.id === undefined) {
            await res.body?.cancel().catch(() => {});
            continue;
          }
          const text = await readBounded(res, maxBytes, controller.signal);
          const parsed = parseJsonRpcPayload(text, req.id);
          if (!parsed) return { ok: false, error: `Invalid JSON-RPC response for ${req.method}` };
          if (parsed["error"] !== undefined && req.method === "initialize") {
            const errMsg = isObject(parsed["error"]) && typeof parsed["error"]["message"] === "string"
              ? parsed["error"]["message"] : "MCP initialize returned an error";
            return { ok: false, error: errMsg };
          }
          responses[req.id] = parsed;
        }
        return { ok: true, responses };
      } catch (error) {
        if (signal?.aborted) return { ok: false, error: "cancelled" };
        if (controller.signal.aborted) return { ok: false, error: `timeout after ${timeoutMs}ms` };
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    }

    // Local stdio MCP server (e.g., cybermes-mcp, odyssey mcp-server, custom binary) via Bun.spawn.
    if (signal?.aborted) return { ok: false, error: "cancelled" };
    const responses: Record<number, Record<string, unknown>> = {};
    let proc: ReturnType<typeof Bun.spawn>;
    try {
      proc = Bun.spawn({
        cmd: [server.command, ...(server.args ?? [])],
        ...(server.cwd ? { cwd: server.cwd } : {}),
        env: safeStdioEnvironment(server.env),
        stdin: "pipe",
        stdout: "pipe",
        // Ignore stderr so verbose MCP servers (e.g. Go binaries running scanners) never deadlock a full OS pipe.
        stderr: "ignore",
      });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
    const onAbort = () => controller.abort("cancelled");
    signal?.addEventListener("abort", onAbort, { once: true });

    const stdoutStream = proc.stdout;
    const reader = stdoutStream && typeof stdoutStream !== "number" ? stdoutStream.getReader() : null;

    const teardown = async () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      try { await reader?.cancel(); } catch { /* ignore */ }
      try { (proc.stdin as { end?: () => void } | null)?.end?.(); } catch { /* ignore */ }
      try { proc.kill(15); } catch { /* ignore */ }
      const killTimer = setTimeout(() => { try { proc.kill(9); } catch { /* ignore */ } }, 400);
      (killTimer as unknown as { unref?: () => void }).unref?.();
      try { await Promise.race([proc.exited, new Promise<void>((r) => setTimeout(() => r(), 500))]); } catch { /* ignore */ }
      clearTimeout(killTimer);
    };

    try {
      const stdinSink = proc.stdin as { write?: (data: string) => void; flush?: () => void } | null;
      if (!stdinSink || typeof stdinSink.write !== "function" || !reader) {
        await teardown();
        return { ok: false, error: "stdio MCP streams unavailable" };
      }

      const decoder = new TextDecoder("utf-8", { fatal: false });
      let stdoutBytes = 0;
      let buffer = "";

      const readUntilId = async (targetId: number): Promise<Record<string, unknown> | { readonly __err: string }> => {
        while (!(targetId in responses)) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          stdoutBytes += value.byteLength;
          if (stdoutBytes > maxBytes) return { __err: "response-too-large" };
          buffer += decoder.decode(value, { stream: true });
          let nl = buffer.indexOf("\n");
          while (nl !== -1) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (line.startsWith("{")) {
              try {
                const msg = JSON.parse(line);
                if (isObject(msg) && typeof msg["id"] === "number") {
                  responses[msg["id"]] = msg;
                }
              } catch {
                // Ignore non-JSON log lines printed by the subprocess.
              }
            }
            nl = buffer.indexOf("\n");
          }
        }
        if (targetId in responses) return responses[targetId]!;
        const code = await proc.exited;
        return { __err: `stdio MCP process exited early (code ${code})` };
      };

      // Send sequentially so `initialize` completes before `notifications/initialized` and `tools/*`.
      const runLoop = (async (): Promise<{ ok: true; responses: Record<number, Record<string, unknown>> } | { ok: false; error: string }> => {
        try {
          for (const req of requests) {
            const payload = req.id !== undefined
              ? { jsonrpc: "2.0", id: req.id, method: req.method, ...(req.params !== undefined ? { params: req.params } : {}) }
              : { jsonrpc: "2.0", method: req.method, ...(req.params !== undefined ? { params: req.params } : {}) };
            stdinSink.write!(JSON.stringify(payload) + "\n");
            stdinSink.flush?.();
            if (req.id !== undefined) {
              const reply = await readUntilId(req.id);
              if ("__err" in reply && typeof reply.__err === "string") return { ok: false, error: reply.__err };
              const msg = reply as Record<string, unknown>;
              if (msg["error"] !== undefined && req.method === "initialize") {
                const errMsg = isObject(msg["error"]) && typeof msg["error"]["message"] === "string"
                  ? msg["error"]["message"] : "MCP initialize returned an error";
                return { ok: false, error: errMsg };
              }
            }
          }
          return { ok: true, responses };
        } finally {
          try { reader.releaseLock(); } catch { /* ignore */ }
        }
      })();
      runLoop.catch(() => {});

      const abortPromise = new Promise<{ ok: false; error: string }>((resolve) => {
        controller.signal.addEventListener("abort", () => {
          resolve({ ok: false, error: signal?.aborted ? "cancelled" : `timeout after ${timeoutMs}ms` });
        }, { once: true });
      });

      return await Promise.race([runLoop, abortPromise]);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      await teardown();
    }
  }

  async listTools(
    server: OperationalMcpServerConfig,
    context: { readonly missionId: string; readonly runId?: string | null; readonly signal?: AbortSignal },
  ): Promise<McpToolListResult> {
    const startedAt = Date.now();
    const runId = context.runId ?? null;
    const auth = this.authorize(context.missionId, runId, server.id, "list");
    if (!auth.ok) {
      return {
        ok: false,
        server: null,
        tools: [],
        durationMs: Date.now() - startedAt,
        error: auth.reason ?? "CHANDRA denied MCP tool listing.",
        audit: null,
      };
    }

    const exchange = await this.runExchange(
      server,
      [
        {
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: MCP_TOOL_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: "odyssey", version: ODYSSEY_VERSION },
          },
        },
        { method: "notifications/initialized" },
        { id: 2, method: "tools/list", params: {} },
      ],
      context.signal,
    );

    const durationMs = Date.now() - startedAt;
    if (!exchange.ok) {
      const audit = this.recordAudit(context.missionId, runId, server.id, "list", "deny", "transport-error", {
        error: exchange.error.slice(0, 200),
        durationMs,
      });
      return { ok: false, server: null, tools: [], durationMs, error: exchange.error, audit };
    }

    const initResult = isObject(exchange.responses[1]?.["result"]) ? exchange.responses[1]!["result"] as Record<string, unknown> : null;
    const serverInfo = initResult && isObject(initResult["serverInfo"]) ? initResult["serverInfo"] as Record<string, unknown> : null;
    const identity = serverInfo && typeof serverInfo["name"] === "string"
      ? { name: serverInfo["name"], version: typeof serverInfo["version"] === "string" ? serverInfo["version"] : "unknown" }
      : null;

    const listResp = exchange.responses[2];
    if (!listResp || listResp["error"] !== undefined) {
      const errMsg = isObject(listResp?.["error"]) && typeof listResp["error"]["message"] === "string"
        ? listResp["error"]["message"] : "tools/list returned an error";
      const audit = this.recordAudit(context.missionId, runId, server.id, "list", "deny", "server-error", {
        error: errMsg.slice(0, 200),
        durationMs,
      });
      return { ok: false, server: identity, tools: [], durationMs, error: errMsg, audit };
    }

    const rawTools = isObject(listResp["result"]) && Array.isArray(listResp["result"]["tools"])
      ? listResp["result"]["tools"] : [];
    const tools: McpToolDefinition[] = [];
    for (const item of rawTools) {
      if (!isObject(item) || typeof item["name"] !== "string" || !item["name"].trim()) continue;
      tools.push({
        name: item["name"],
        description: typeof item["description"] === "string" ? item["description"] : "",
        inputSchema: isObject(item["inputSchema"]) ? item["inputSchema"] : { type: "object", properties: {} },
      });
    }

    const audit = this.recordAudit(context.missionId, runId, server.id, "list", "allow", "tools-listed", {
      toolCount: tools.length,
      serverName: identity?.name ?? null,
      durationMs,
    });
    return { ok: true, server: identity, tools, durationMs, audit };
  }

  async callTool(
    server: OperationalMcpServerConfig,
    toolName: string,
    args: Record<string, unknown>,
    context: { readonly missionId: string; readonly runId?: string | null; readonly signal?: AbortSignal },
  ): Promise<McpToolCallResult> {
    const startedAt = Date.now();
    const runId = context.runId ?? null;
    const auth = this.authorize(context.missionId, runId, server.id, `call:${toolName}`);
    if (!auth.ok) {
      return {
        ok: false,
        isError: true,
        content: [],
        text: "",
        durationMs: Date.now() - startedAt,
        error: auth.reason ?? "CHANDRA denied MCP tool call.",
        audit: null,
      };
    }

    const exchange = await this.runExchange(
      server,
      [
        {
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: MCP_TOOL_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: "odyssey", version: ODYSSEY_VERSION },
          },
        },
        { method: "notifications/initialized" },
        { id: 2, method: "tools/call", params: { name: toolName, arguments: args } },
      ],
      context.signal,
    );

    const durationMs = Date.now() - startedAt;
    if (!exchange.ok) {
      const audit = this.recordAudit(context.missionId, runId, server.id, "call", "deny", "transport-error", {
        tool: toolName,
        error: exchange.error.slice(0, 200),
        durationMs,
      });
      return { ok: false, isError: true, content: [], text: "", durationMs, error: exchange.error, audit };
    }

    const initResult = isObject(exchange.responses[1]?.["result"]) ? exchange.responses[1]!["result"] as Record<string, unknown> : null;
    const serverInfo = initResult && isObject(initResult["serverInfo"]) ? initResult["serverInfo"] as Record<string, unknown> : null;
    const identity = serverInfo && typeof serverInfo["name"] === "string"
      ? { name: serverInfo["name"], version: typeof serverInfo["version"] === "string" ? serverInfo["version"] : "unknown" }
      : null;

    const callResp = exchange.responses[2];
    if (!callResp || callResp["error"] !== undefined) {
      const errMsg = isObject(callResp?.["error"]) && typeof callResp["error"]["message"] === "string"
        ? callResp["error"]["message"] : "tools/call returned an error";
      const audit = this.recordAudit(context.missionId, runId, server.id, "call", "deny", "server-error", {
        tool: toolName,
        error: errMsg.slice(0, 200),
        durationMs,
      });
      return { ok: false, isError: true, content: [], text: "", server: identity, durationMs, error: errMsg, audit };
    }

    const resObj = isObject(callResp["result"]) ? callResp["result"] : {};
    const isError = resObj["isError"] === true;
    const { items, text } = extractToolText(resObj["content"]);
    const structuredContent = resObj["structuredContent"];
    const audit = this.recordAudit(context.missionId, runId, server.id, "call", isError ? "deny" : "allow", isError ? "tool-error" : "tool-completed", {
      tool: toolName,
      bytes: text.length,
      isError,
      durationMs,
    });
    return {
      ok: !isError,
      isError,
      content: items,
      text,
      ...(structuredContent !== undefined ? { structuredContent } : {}),
      server: identity,
      durationMs,
      ...(isError ? { error: text || "Tool returned isError=true." } : {}),
      audit,
    };
  }
}
