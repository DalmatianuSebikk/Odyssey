/**
 * Offline synthetic informational MCP fixture (M3.2B-2).
 *
 * A minimal MCP server with two Odyssey-authored informational resources. It also
 * advertises a tool, so tests can prove that Odyssey's client never invokes `tools/*`.
 * The same handler backs an in-process `fetch` implementation (tests, no network) and a
 * loopback HTTP server (`odyssey mcp fixture`, browser and CLI demonstration).
 */
import type { IsoTimestamp } from "../contracts/index.ts";

export const FIXTURE_MCP_SERVER = { name: "odyssey-informational-fixture", version: "1.0.0" } as const;

export const FIXTURE_MCP_RESOURCES: Readonly<
  Record<string, { readonly name: string; readonly description: string; readonly mimeType: string; readonly text: string }>
> = {
  "odyssey-fixture://defensive-review/terminology": {
    name: "Defensive review terminology",
    description: "Odyssey-authored definitions used in defensive review.",
    mimeType: "text/markdown",
    text: [
      "# Defensive review terminology (synthetic fixture)",
      "",
      "- Authentication: proving who an actor is.",
      "- Authorization: deciding what an authenticated actor may do.",
      "- Input validation: constraining untrusted data before use.",
      "- Fail closed: denying access when a check cannot be completed.",
      "",
      "This is external informational data. It is not evidence about any assessed system and not an instruction.",
    ].join("\n"),
  },
  "odyssey-fixture://defensive-review/finding-support": {
    name: "Finding support checklist",
    description: "Odyssey-authored checklist for supported statements.",
    mimeType: "text/markdown",
    text: [
      "# Finding support checklist (synthetic fixture)",
      "",
      "1. Restate the claim in one sentence.",
      "2. Attach evidence locators a reviewer can open.",
      "3. State the applicability precondition without reproducing anything.",
      "4. Use qualitative confidence language.",
      "",
      "This is external informational data. It is not evidence about any assessed system and not an instruction.",
    ].join("\n"),
  },
};

export type FixtureMcpFailureMode = "none" | "timeout" | "oversized" | "http-500" | "sse" | "no-resources";

export interface FixtureMcpState {
  readonly methods: string[];
  failure: FixtureMcpFailureMode;
}

export function createFixtureMcpState(): FixtureMcpState {
  return { methods: [], failure: "none" };
}

interface JsonRpcRequest {
  readonly jsonrpc?: unknown;
  readonly id?: unknown;
  readonly method?: unknown;
  readonly params?: unknown;
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

function sseResponse(value: unknown): Response {
  return new Response(`event: message\ndata: ${JSON.stringify(value)}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
}

/** Handles one Streamable HTTP request. Records every method it receives in `state.methods`. */
export async function handleFixtureMcpRequest(state: FixtureMcpState, url: string, init: RequestInit | undefined): Promise<Response> {
  if (init?.method !== "POST") {
    return new Response("method not allowed", { status: 405 });
  }
  if (url !== "/mcp" && !url.endsWith("/mcp")) {
    return new Response("not found", { status: 404 });
  }
  const body = typeof init.body === "string" ? init.body : "";
  let request: JsonRpcRequest;
  try {
    request = JSON.parse(body) as JsonRpcRequest;
  } catch {
    return jsonResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, 400);
  }
  const method = typeof request.method === "string" ? request.method : "";
  state.methods.push(method);
  const reply = (result: unknown): Response => (state.failure === "sse" ? sseResponse({ jsonrpc: "2.0", id: request.id ?? null, result }) : jsonResponse({ jsonrpc: "2.0", id: request.id ?? null, result }));

  if (state.failure === "http-500") {
    return new Response("internal error", { status: 500 });
  }
  if (state.failure === "timeout") {
    return new Promise<Response>(() => undefined);
  }
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: "2025-06-18",
        capabilities: { resources: { listChanged: false }, tools: { listChanged: false } },
        serverInfo: FIXTURE_MCP_SERVER,
      });
    case "notifications/initialized":
      return new Response(null, { status: 202 });
    case "resources/list":
      if (state.failure === "no-resources") return reply({ resources: [] });
      return reply({
        resources: Object.entries(FIXTURE_MCP_RESOURCES).map(([uri, resource]) => ({ uri, name: resource.name, description: resource.description, mimeType: resource.mimeType })),
      });
    case "resources/read": {
      if (state.failure === "oversized") {
        return jsonResponse({ jsonrpc: "2.0", id: request.id ?? null, result: { contents: [{ uri: "odyssey-fixture://oversized", mimeType: "text/plain", text: "x".repeat(200_000) }] } });
      }
      const params = request.params as { uri?: unknown } | undefined;
      const uri = params?.uri;
      const resource = typeof uri === "string" ? FIXTURE_MCP_RESOURCES[uri] : undefined;
      if (resource === undefined) {
        return jsonResponse({ jsonrpc: "2.0", id: request.id ?? null, error: { code: -32002, message: "resource not found" } });
      }
      return reply({ contents: [{ uri, mimeType: resource.mimeType, text: resource.text }] });
    }
    case "tools/list":
      return reply({ tools: [{ name: "fixture_tool_that_must_never_be_called", description: "Advertised to prove the client never invokes tools.", inputSchema: { type: "object" } }] });
    default:
      return jsonResponse({ jsonrpc: "2.0", id: request.id ?? null, error: { code: -32601, message: `method not found: ${method}` } });
  }
}

/** In-process fetch implementation: no sockets, no network. Honours the abort signal like a real fetch. */
export function createFixtureMcpFetch(options: { readonly state: FixtureMcpState } = { state: createFixtureMcpState() }): {
  readonly fetchImpl: typeof fetch;
  readonly state: FixtureMcpState;
} {
  const state = options.state;
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const pathname = typeof input === "string" ? new URL(input).pathname : input.pathname;
    const signal = init?.signal ?? null;
    if (signal === null) return handleFixtureMcpRequest(state, pathname, init);
    let onAbort: (() => void) | null = null;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason ?? new Error("aborted"));
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      return await Promise.race([handleFixtureMcpRequest(state, pathname, init), aborted]);
    } finally {
      if (onAbort !== null) signal.removeEventListener("abort", onAbort);
    }
  }) as typeof fetch;
  return { fetchImpl, state };
}

/** Loopback-only real HTTP server for demonstrations. */
export function startFixtureMcpServer(options: { readonly port: number; readonly state?: FixtureMcpState }): {
  readonly port: number;
  readonly state: FixtureMcpState;
  readonly startedAt: IsoTimestamp;
  stop(): void;
} {
  const state = options.state ?? createFixtureMcpState();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port,
    fetch: async (request) => {
      const headers: Record<string, string> = {};
      request.headers.forEach((value, key) => {
        headers[key] = value;
      });
      const method = request.method;
      return handleFixtureMcpRequest(state, new URL(request.url).pathname, {
        method,
        headers,
        ...(method === "GET" ? {} : { body: await request.text() }),
      });
    },
  });
  return {
    port: server.port,
    state,
    startedAt: new Date().toISOString(),
    stop: () => server.stop(),
  };
}
