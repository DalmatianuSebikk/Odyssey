/**
 * Informational MCP client (M3.2B-2).
 *
 * Reads approved informational resources from an MCP server over Streamable HTTP.
 * The client is deliberately narrow:
 *
 * - It only ever sends `initialize`, `notifications/initialized`, `resources/list` and
 *   `resources/read`. Every other JSON-RPC method, including all `tools/*`, is rejected
 *   before it can leave the process.
 * - Every request is authorized by CHANDRA: the `mcp.informational` capability, then
 *   egress under the separate `informationalEgress` policy with exact host matching.
 * - Only resource URIs listed in the server's reviewed configuration are readable.
 * - Requests have a timeout, responses have a size cap, and reads are cancellable.
 * - Outcomes are audited with server identity and attribution.
 *
 * Responses are external informational data: never evidence, never instructions, never
 * authorization. A failing or absent server never prevents core operation.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MCP_INFORMATIONAL_CAPABILITY, MCP_INFORMATIONAL_DATA_CLASS } from "../chandra/policy.ts";
import type { ChandraSupervisor } from "../chandra/index.ts";
import type { AuditRecord, ExtensionLockEntry, IsoTimestamp } from "../contracts/index.ts";
import { deriveStableId, sha256Digest } from "../contracts/canonical.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { ODYSSEY_VERSION } from "../extensions/verify.ts";

export const MCP_MAX_TIMEOUT_MS = 30_000;
export const MCP_MAX_RESPONSE_BYTES = 1_048_576;
export const MCP_MAX_APPROVED_RESOURCES = 16;

export interface McpServerConfig {
  readonly transport: "http";
  readonly url: string;
  readonly approvedResourceUris: readonly string[];
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
}

export type McpReadErrorCode =
  | "invalid-config"
  | "server-disabled"
  | "capability-denied"
  | "resource-not-approved"
  | "egress-denied"
  | "timeout"
  | "cancelled"
  | "response-too-large"
  | "http-error"
  | "invalid-response"
  | "server-error"
  | "method-not-allowed"
  | "transport-failure";

export interface McpServerIdentity {
  readonly name: string;
  readonly version: string;
}

export interface McpReadSuccess {
  readonly ok: true;
  readonly uri: string;
  readonly text: string;
  readonly mimeType: string | null;
  readonly server: McpServerIdentity | null;
  readonly serverDeclaredTools: boolean;
  readonly bytes: number;
  readonly latencyMs: number;
  readonly audit: AuditRecord | null;
}

export interface McpReadFailure {
  readonly ok: false;
  readonly errorCode: McpReadErrorCode;
  readonly message: string;
  readonly audit: AuditRecord | null;
}

export type McpReadResult = McpReadSuccess | McpReadFailure;

export interface McpListedResource {
  readonly uri: string;
  readonly name: string;
  readonly description: string | null;
}

export type McpListResult =
  | {
      readonly ok: true;
      readonly server: McpServerIdentity | null;
      readonly serverDeclaredTools: boolean;
      readonly resources: readonly McpListedResource[];
    }
  | { readonly ok: false; readonly errorCode: McpReadErrorCode; readonly message: string };

/** Methods this client is allowed to send. Nothing else can be constructed by it. */
const ALLOWED_METHODS: readonly string[] = ["initialize", "notifications/initialized", "resources/list", "resources/read"];

function isAllowedMethod(method: string): boolean {
  return ALLOWED_METHODS.includes(method);
}

export function parseMcpServerConfig(raw: unknown): McpServerConfig | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (record.transport !== "http" || typeof record.url !== "string") return null;
  if (!Array.isArray(record.approvedResourceUris) || !record.approvedResourceUris.every((uri) => typeof uri === "string" && uri.length > 0)) return null;
  if (record.approvedResourceUris.length > MCP_MAX_APPROVED_RESOURCES) return null;
  const timeoutMs = record.timeoutMs;
  const maxResponseBytes = record.maxResponseBytes;
  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MCP_MAX_TIMEOUT_MS) return null;
  if (typeof maxResponseBytes !== "number" || !Number.isInteger(maxResponseBytes) || maxResponseBytes <= 0 || maxResponseBytes > MCP_MAX_RESPONSE_BYTES) return null;
  return {
    transport: "http",
    url: record.url,
    approvedResourceUris: [...(record.approvedResourceUris as string[])],
    timeoutMs,
    maxResponseBytes,
  };
}

/** Reads `<contentRoot>/mcp.json` for an installed MCP server extension. The file is covered by the manifest inventory. */
export function loadMcpServerConfig(server: ExtensionLockEntry): McpServerConfig | null {
  try {
    const bytes = readFileSync(join(server.contentRoot, "mcp.json"));
    const pin = server.manifest.files.find(f => f.path === "mcp.json");
    if (!pin || sha256Digest(bytes) !== pin.sha256) return null;
    return parseMcpServerConfig(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

interface RpcMessage {
  readonly result?: unknown;
  readonly error?: unknown;
}

function parseRpcBody(text: string): RpcMessage | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed) as RpcMessage;
  }
  // Server-Sent Events framing: use the last data line that parses to a JSON-RPC message.
  let parsed: RpcMessage | null = null;
  for (const line of trimmed.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (payload.length === 0) continue;
    try {
      const candidate = JSON.parse(payload) as unknown;
      if (typeof candidate === "object" && candidate !== null && "jsonrpc" in candidate) {
        parsed = candidate as RpcMessage;
      }
    } catch {
      // Ignore non-JSON keep-alive lines.
    }
  }
  return parsed;
}

type Gate =
  | { readonly ok: true; readonly config: McpServerConfig; readonly endpoint: string }
  | { readonly ok: false; readonly errorCode: McpReadErrorCode; readonly message: string };

type Transport =
  | { readonly ok: true; readonly status: number; readonly text: string; readonly sessionId: string | null }
  | { readonly ok: false; readonly errorCode: McpReadErrorCode; readonly message: string };

type Session =
  | {
      readonly ok: true;
      readonly server: McpServerIdentity | null;
      readonly serverDeclaredTools: boolean;
      rpc(method: string, params: unknown): Promise<{ ok: true; result: unknown } | { ok: false; errorCode: McpReadErrorCode; message: string }>;
    }
  | { readonly ok: false; readonly errorCode: McpReadErrorCode; readonly message: string };

export interface InformationalMcpClientOptions {
  readonly supervisor: ChandraSupervisor;
  readonly store?: MonolithStore;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => IsoTimestamp;
}

export class InformationalMcpClient {
  private readonly supervisor: ChandraSupervisor;
  private readonly store: MonolithStore | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => IsoTimestamp;

  constructor(options: InformationalMcpClientOptions) {
    this.supervisor = options.supervisor;
    this.store = options.store;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  async listResources(input: {
    readonly server: ExtensionLockEntry;
    readonly missionId: string;
    readonly runId?: string | null;
    readonly signal?: AbortSignal;
  }): Promise<McpListOutcome> {
    const runId = input.runId ?? null;
    const exchangeId = randomBytes(16).toString("hex");
    const gate = this.gate(exchangeId, input.server, input.missionId, runId);
    if (!gate.ok) {
      return { ...gate, audit: this.outcome(exchangeId, input.server, input.missionId, runId, "deny", "mcp-list-resources", `mcp-list-${gate.errorCode}`, { uri: null, bytes: 0, latencyMs: 0 }) };
    }
    const session = await this.openSession(input.server, input.missionId, runId, gate, input.signal);
    if (!session.ok) {
      return { ...session, audit: this.outcome(exchangeId, input.server, input.missionId, runId, "deny", "mcp-list-resources", `mcp-list-${session.errorCode}`, { uri: null, bytes: 0, latencyMs: 0 }) };
    }
    const listed = await session.rpc("resources/list", {});
    if (!listed.ok) {
      return { ...listed, audit: this.outcome(exchangeId, input.server, input.missionId, runId, "deny", "mcp-list-resources", `mcp-list-${listed.errorCode}`, { uri: null, bytes: 0, latencyMs: 0 }) };
    }
    const resources: McpListedResource[] = [];
    const list = (listed.result as { resources?: unknown } | null | undefined)?.resources;
    if (Array.isArray(list)) {
      for (const entry of list) {
        if (typeof entry !== "object" || entry === null) continue;
        const record = entry as Record<string, unknown>;
        if (typeof record.uri !== "string" || typeof record.name !== "string") continue;
        resources.push({ uri: record.uri, name: record.name, description: typeof record.description === "string" ? record.description : null });
      }
    }
    return {
      ok: true,
      server: session.server,
      serverDeclaredTools: session.serverDeclaredTools,
      resources,
      audit: this.outcome(exchangeId, input.server, input.missionId, runId, "allow", "mcp-list-resources", "mcp-resources-listed", {
        uri: null,
        bytes: 0,
        latencyMs: 0,
        serverName: session.server?.name ?? null,
        serverVersion: session.server?.version ?? null,
        serverDeclaredTools: session.serverDeclaredTools,
      }),
    };
  }

  async readResource(input: {
    readonly server: ExtensionLockEntry;
    readonly missionId: string;
    readonly runId?: string | null;
    readonly resourceUri: string;
    readonly signal?: AbortSignal;
  }): Promise<McpReadResult> {
    const started = Date.now();
    const runId = input.runId ?? null;
    const exchangeId = randomBytes(16).toString("hex");
    const server = input.server;
    const failWith = (errorCode: McpReadErrorCode, message: string): McpReadFailure => ({
      ok: false,
      errorCode,
      message,
      audit: this.outcome(exchangeId, server, input.missionId, runId, "deny", "mcp-read-resource", `mcp-read-${errorCode}`, {
        uri: input.resourceUri,
        bytes: 0,
        latencyMs: Date.now() - started,
      }),
    });

    const gate = this.gate(exchangeId, server, input.missionId, runId);
    if (!gate.ok) {
      return failWith(gate.errorCode, gate.message);
    }
    if (!gate.config.approvedResourceUris.includes(input.resourceUri)) {
      return failWith("resource-not-approved", `${input.resourceUri} is not an approved resource of ${server.extensionId}`);
    }
    const session = await this.openSession(server, input.missionId, runId, gate, input.signal);
    if (!session.ok) {
      return failWith(session.errorCode, session.message);
    }
    const read = await session.rpc("resources/read", { uri: input.resourceUri });
    if (!read.ok) {
      return failWith(read.errorCode, read.message);
    }
    const contents = (read.result as { contents?: unknown } | null | undefined)?.contents;
    const first = Array.isArray(contents) ? (contents[0] as Record<string, unknown> | undefined) : undefined;
    if (!Array.isArray(contents) || contents.length !== 1 || first?.uri !== input.resourceUri ||
        typeof first.text !== "string" || !first.text.trim()) {
      return failWith("invalid-response", "Expected one nonempty text resource matching the requested URI");
    }
    const latencyMs = Date.now() - started;
    const mimeType = typeof first.mimeType === "string" ? first.mimeType : null;
    return {
      ok: true,
      uri: input.resourceUri,
      text: first.text,
      mimeType,
      server: session.server,
      serverDeclaredTools: session.serverDeclaredTools,
      bytes: new TextEncoder().encode(first.text).byteLength,
      latencyMs,
      audit: this.outcome(exchangeId, server, input.missionId, runId, "allow", "mcp-read-resource", "mcp-resource-read", {
        uri: input.resourceUri,
        contentHash: sha256Digest(first.text),
        bytes: new TextEncoder().encode(first.text).byteLength,
        latencyMs,
        serverName: session.server?.name ?? null,
        serverVersion: session.server?.version ?? null,
        serverDeclaredTools: session.serverDeclaredTools,
        mimeType,
      }),
    };
  }

  /** Config, activation, capability and egress checks. Each denial is audited by CHANDRA and by the outcome record. */
  private gate(exchangeId: string, server: ExtensionLockEntry, missionId: string, runId: string | null): Gate {
    if (this.store?.replayOnly(missionId)) return {ok:false,errorCode:"egress-denied",message:"Frozen replay."};
    const config = loadMcpServerConfig(server);
    if (config === null) return { ok: false, errorCode: "invalid-config", message: "mcp.json is missing or invalid" };
    if (server.activation !== "enabled") return { ok: false, errorCode: "server-disabled", message: `${server.extensionId} is installed but not enabled` };
    if (server.compatibility.status !== "compatible") return { ok: false, errorCode: "server-disabled", message: `${server.extensionId} is not compatible` };
    const capability = this.supervisor.authorizeCapability({ missionId, runId, capability: MCP_INFORMATIONAL_CAPABILITY, now: this.now() });
    this.persist(this.exchangeAudit(capability.audit, exchangeId));
    if (!capability.allowed) return { ok: false, errorCode: "capability-denied", message: `${capability.reasonCode}: ${capability.reason}` };
    const egress = this.supervisor.authorizeProviderEgress({
      missionId,
      runId,
      endpoint: config.url,
      dataClass: MCP_INFORMATIONAL_DATA_CLASS,
      model: server.extensionId,
      capability: MCP_INFORMATIONAL_CAPABILITY,
      now: this.now(),
    });
    this.persist(this.exchangeAudit(egress.audit, exchangeId));
    if (!egress.allowed || egress.canonicalEndpoint === null) {
      return { ok: false, errorCode: "egress-denied", message: `${egress.reasonCode}: ${egress.reason}` };
    }
    return { ok: true, config, endpoint: egress.canonicalEndpoint };
  }

  private async openSession(server: ExtensionLockEntry, missionId: string, runId: string | null, gate: Extract<Gate, { ok: true }>, signal: AbortSignal | undefined): Promise<Session> {
    let sessionId: string | null = null;
    const transport = async (payload: unknown): Promise<Transport> => {
      const headers: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId !== null ? { "mcp-session-id": sessionId } : {}),
      };
      if (this.store?.replayOnly(missionId)) return {ok:false,errorCode:"egress-denied",message:"Frozen replay."};
      if(signal?.aborted) return {ok:false,errorCode:"cancelled",message:"Informational request stopped."};
      if(this.store && !this.store.reserveRequest(missionId))
        return {ok:false,errorCode:"egress-denied",message:"Mission request allowance exhausted."};
      return this.post(gate.endpoint, JSON.stringify(payload), headers, gate.config, signal);
    };
    const initialize = await transport({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "odyssey", version: ODYSSEY_VERSION } } });
    if (!initialize.ok) return initialize;
    sessionId = initialize.sessionId;
    let message: RpcMessage | null;
    try {
      message = parseRpcBody(initialize.text);
    } catch {
      return { ok: false, errorCode: "invalid-response", message: "initialize returned a malformed response" };
    }
    if (message === null || message.error !== undefined) {
      return { ok: false, errorCode: "server-error", message: "initialize failed or returned an error" };
    }
    const initResult = message.result as { serverInfo?: { name?: unknown; version?: unknown }; capabilities?: { tools?: unknown } } | null | undefined;
    const info = initResult?.serverInfo;
    const identity: McpServerIdentity | null =
      info !== null && info !== undefined && typeof info === "object" && typeof info.name === "string" && typeof info.version === "string"
        ? { name: info.name, version: info.version }
        : null;
    const serverDeclaredTools = initResult?.capabilities?.tools !== undefined;
    const initialized = await transport({ jsonrpc: "2.0", method: "notifications/initialized" });
    if (!initialized.ok) return initialized;
    let nextId = 2;
    return {
      ok: true,
      server: identity,
      serverDeclaredTools,
      rpc: async (method, params) => {
        if (!isAllowedMethod(method)) {
          return { ok: false, errorCode: "method-not-allowed", message: `method ${method} is not permitted` };
        }
        const response = await transport({ jsonrpc: "2.0", id: nextId++, method, params });
        if (!response.ok) return response;
        let parsed: RpcMessage | null;
        try {
          parsed = parseRpcBody(response.text);
        } catch {
          return { ok: false, errorCode: "invalid-response", message: `${method} returned a malformed response` };
        }
        if (parsed === null || parsed.error !== undefined) {
          return { ok: false, errorCode: "server-error", message: `${method} failed or returned an error` };
        }
        return { ok: true, result: parsed.result ?? null };
      },
    };
  }

  private async post(endpoint: string, body: string, headers: Record<string, string>, config: McpServerConfig, signal: AbortSignal | undefined): Promise<Transport> {
    const controller = new AbortController();
    // An already-aborted caller signal never fires "abort" again: honour it before any request leaves.
    if (signal?.aborted) return { ok: false, errorCode: "cancelled", message: "informational request cancelled" };
    const timer = setTimeout(() => controller.abort("timeout"), config.timeoutMs);
    const onAbort = () => controller.abort("cancelled");
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await this.fetchImpl(endpoint, { method: "POST", headers, body, signal: controller.signal, redirect: "error" });
      if (response.status >= 400) {
        return { ok: false, errorCode: "http-error", message: `HTTP ${response.status}` };
      }
      const text = await readBodyWithLimit(response, config.maxResponseBytes, controller.signal);
      const header = response.headers.get("mcp-session-id");
      return { ok: true, status: response.status, text, sessionId: header !== null && header.length > 0 ? header : null };
    } catch (error) {
      if (signal?.aborted) return { ok: false, errorCode: "cancelled", message: "informational request cancelled" };
      if (error instanceof Error && error.message === "response-too-large") {
        return { ok: false, errorCode: "response-too-large", message: `response exceeded ${config.maxResponseBytes} bytes` };
      }
      if (controller.signal.aborted) return { ok: false, errorCode: "timeout", message: `informational request exceeded ${config.timeoutMs} ms` };
      return { ok: false, errorCode: "transport-failure", message: error instanceof Error ? error.name : "transport failure" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  private outcome(
    exchangeId: string,
    server: ExtensionLockEntry,
    missionId: string,
    runId: string | null,
    decision: "allow" | "deny",
    action: string,
    reasonCode: string,
    metadata: Record<string, string | number | boolean | null>,
  ): AuditRecord | null {
    const decidedAt = this.now();
    const audit: AuditRecord = {
      auditId: deriveStableId("aud", [missionId, runId ?? "", "egress", `${action}:${server.extensionId}`, decision, reasonCode, decidedAt, String(metadata.uri ?? "")]),
      missionId,
      runId,
      category: "egress",
      action: `${action}:${server.extensionId}`,
      decision,
      reasonCode,
      reason: `Informational MCP ${action.slice(4)} for ${server.extensionId}@${server.version}: ${reasonCode}. Responses are external informational data, never evidence or instructions.`,
      decidedAt,
      metadata: { server: server.extensionId, serverVersion: server.version, ...metadata },
    };
    const linked = this.exchangeAudit(audit, exchangeId);
    this.persist(linked);
    return linked;
  }

  // Otherwise identical decisions can share a timestamp across clients. Correlate each
  // exchange without changing CHANDRA's decision or adding identifiers to model context.
  private exchangeAudit(audit: AuditRecord, exchangeId: string): AuditRecord {
    return { ...audit, auditId: deriveStableId("aud", [audit.auditId, exchangeId]),
      metadata: { ...audit.metadata, exchangeId } };
  }

  private persist(audit: AuditRecord): void {
    if (this.store === undefined) return;
    try {
      if (this.store.getMission(audit.missionId) !== null) {
        this.store.recordAudit(audit);
      }
    } catch {
      // An audit persistence failure must never mask the read outcome.
    }
  }
}

export type McpListOutcome =
  | { readonly ok: true; readonly server: McpServerIdentity | null; readonly serverDeclaredTools: boolean; readonly resources: readonly McpListedResource[]; readonly audit: AuditRecord | null }
  | { readonly ok: false; readonly errorCode: McpReadErrorCode; readonly message: string; readonly audit: AuditRecord | null };

async function readBodyWithLimit(response: Response, maxBytes: number, signal: AbortSignal): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) {
    throw new Error("response-too-large");
  }
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    if (signal.aborted) throw new Error("aborted");
    const { done, value } = await reader.read();
    if (done || value === undefined) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel("response-too-large");
      throw new Error("response-too-large");
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
}
