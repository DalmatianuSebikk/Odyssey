import { randomBytes } from "node:crypto";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { strictRecord } from "../contracts/engagement.ts";
import { isWebOperation, resolveWebResource, WEB_LAB_MAX_BODY_BYTES, WEB_LAB_SERVICE,
  type WebCookieState, type WebLabResource, type WebOutcome } from "../contracts/web-assessment.ts";
import type { Sha256Digest } from "../contracts/types.ts";

const ADDRESS = "127.0.0.1" as const;
const REQUEST_PROOF = "x-odyssey-web-lab";
const RESPONSE_PROOF = "x-odyssey-web-lab-receipt";
const MAX_HEADER_BYTES = 8192;
const REQUEST_TIMEOUT_MS = 3000;

export interface WebBrokerReceipt {
  readonly outcome: WebOutcome;
  readonly status: number | null;
  readonly contentType: string | null;
  readonly nosniff: boolean | null;
  readonly cookieSecure: boolean | null;
  readonly cookieHttpOnly: boolean | null;
  readonly cookieState: WebCookieState;
  readonly bodyBytes: number;
  readonly bodyDigest: Sha256Digest | null;
  /** Transient bounded UTF-8 data for the executor's frontier parser. */
  readonly bodyText: string | null;
}

export interface WebWireResponse extends AsyncIterable<Uint8Array> {
  readonly status: number;
  readonly rawHeaders: readonly string[];
  destroy(): void;
}

export interface WebFixtureReply {
  readonly status: number;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: string;
}

export interface OwnedWebReceipt {
  readonly receipt: WebBrokerReceipt;
  readonly port: number;
  readonly requestCount: 0 | 1;
}

/** A host-owned resource is the only input accepted by the broker. Paths and
 * operation identity cannot be widened by constructing a new resource object. */
export function requireWebLabResource(value: unknown): WebLabResource {
  const r = strictRecord(value, ["fixtureId", "path", "capabilityId", "contentHash"], "web resource");
  if (typeof r.fixtureId !== "string" || typeof r.contentHash !== "string" || !isWebOperation(r.capabilityId)) {
    throw new Error("Unregistered web laboratory resource.");
  }
  const known = resolveWebResource(r.fixtureId, r.contentHash, r.capabilityId);
  if (!known || r.path !== known.path || known.contentHash !== hashCanonicalValue({ serviceId: WEB_LAB_SERVICE,
    fixtureId: known.fixtureId, path: known.path, capabilityId: known.capabilityId })) {
    throw new Error("Unregistered or changed web laboratory resource.");
  }
  return Object.freeze({ ...known });
}

export function failedWebReceipt(outcome: Exclude<WebOutcome, "observed">, status: number | null = null,
  bodyBytes = 0): WebBrokerReceipt {
  return { outcome, status, contentType: null, nosniff: null, cookieSecure: null, cookieHttpOnly: null,
    cookieState: "unknown", bodyBytes, bodyDigest: null, bodyText: null };
}

function cancelledOutcome(signal?: AbortSignal): "cancelled" | "unavailable" {
  return signal?.aborted && signal.reason !== "timeout" ? "cancelled" : "unavailable";
}

function headersFromWire(raw: readonly string[]): Map<string, string[]> | null {
  if (raw.length % 2 !== 0 || raw.length > 128) return null;
  const headers = new Map<string, string[]>();
  const encoder = new TextEncoder();
  let byteLength = 0;
  for (let i = 0; i < raw.length; i += 2) {
    const name = raw[i]!, value = raw[i + 1]!;
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || /[\x00-\x1f\x7f]/.test(value)) return null;
    byteLength += encoder.encode(name).length + encoder.encode(value).length + 4;
    if (byteLength > MAX_HEADER_BYTES) return null;
    const key = name.toLowerCase();
    const values = headers.get(key) ?? [];
    values.push(value.trim());
    headers.set(key, values);
  }
  return headers;
}

/** Retain only presence of security attributes. Set-Cookie names and values
 * remain transient and are never placed in the host evidence receipt. */
function cookieMetadata(cookies: readonly string[]): Pick<WebBrokerReceipt, "cookieSecure" | "cookieHttpOnly" | "cookieState"> | null {
  if (!cookies.length) return { cookieSecure: null, cookieHttpOnly: null, cookieState: "absent" };
  if (cookies.length > 16) return null;
  const secure = new Set<boolean>(), httpOnly = new Set<boolean>();
  for (const cookie of cookies) {
    const [pair, ...attributes] = cookie.split(";");
    if (!pair || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+=[^;]*$/.test(pair.trim())) return null;
    let hasSecure = false, hasHttpOnly = false;
    for (const entry of attributes) {
      const attribute = entry.trim().toLowerCase();
      if (!attribute) continue;
      if (attribute === "secure") hasSecure = true;
      else if (attribute === "httponly") hasHttpOnly = true;
      else if (/^(?:secure|httponly)\s*=/.test(attribute)) return null;
    }
    secure.add(hasSecure); httpOnly.add(hasHttpOnly);
  }
  if (secure.size !== 1 || httpOnly.size !== 1) return { cookieSecure: null, cookieHttpOnly: null, cookieState: "conflicting" };
  return { cookieSecure: secure.has(true), cookieHttpOnly: httpOnly.has(true), cookieState: "consistent" };
}

/** Admit exactly one authenticated, complete and bounded response. The wire
 * abstraction is also exercised offline with synthetic bounded streams. */
export async function consumeWebLabResponse(wire: WebWireResponse, proof: string, signal?: AbortSignal): Promise<WebBrokerReceipt> {
  let received = 0;
  const status = Number.isInteger(wire.status) && wire.status >= 100 && wire.status <= 599 ? wire.status : null;
  try {
    if (signal?.aborted) return failedWebReceipt(cancelledOutcome(signal));
    const headers = headersFromWire(wire.rawHeaders);
    if (!headers || status === null) return failedWebReceipt("unavailable");
    const receipts = headers.get(RESPONSE_PROOF) ?? [];
    if (receipts.length !== 1 || receipts[0] !== proof) return failedWebReceipt("unavailable");
    if (status >= 300 && status < 400) return failedWebReceipt("redirect-denied", status);
    if (status === 429) return failedWebReceipt("rate-limited", status);
    if (status >= 400) return failedWebReceipt("unavailable", status);
    if (status !== 200) return failedWebReceipt("unsupported", status);
    const contentTypes = headers.get("content-type") ?? [];
    const contentType = contentTypes[0];
    const encodings = headers.get("content-encoding") ?? [];
    const lengths = headers.get("content-length") ?? [];
    const options = headers.get("x-content-type-options") ?? [];
    const cookies = cookieMetadata(headers.get("set-cookie") ?? []);
    if (contentTypes.length !== 1 || !contentType || contentType.length > 128 ||
      !/^application\/json(?:;\s*charset=utf-8)?$/i.test(contentType) ||
      encodings.length > 1 || (encodings.length === 1 && encodings[0]!.toLowerCase() !== "identity") ||
      lengths.length > 1 || (lengths.length === 1 && !/^\d+$/.test(lengths[0]!)) || options.length > 1 || !cookies) {
      return failedWebReceipt("unsupported", status);
    }
    const declaredLength = lengths.length ? Number(lengths[0]) : null;
    if (declaredLength !== null && declaredLength > WEB_LAB_MAX_BODY_BYTES) return failedWebReceipt("output-limit", status);
    const storage = new Uint8Array(WEB_LAB_MAX_BODY_BYTES);
    for await (const chunk of wire) {
      if (signal?.aborted) return failedWebReceipt(cancelledOutcome(signal), status, received);
      if (!(chunk instanceof Uint8Array)) return failedWebReceipt("unsupported", status, received);
      const remaining = WEB_LAB_MAX_BODY_BYTES - received;
      if (chunk.byteLength > remaining) return failedWebReceipt("output-limit", status, WEB_LAB_MAX_BODY_BYTES);
      storage.set(chunk, received);
      received += chunk.byteLength;
    }
    if (signal?.aborted) return failedWebReceipt(cancelledOutcome(signal), status, received);
    if (declaredLength !== null && received !== declaredLength) return failedWebReceipt("unavailable", status, received);
    const body = storage.slice(0, received);
    let bodyText: string;
    try { bodyText = new TextDecoder("utf-8", { fatal: true }).decode(body); }
    catch { return failedWebReceipt("unsupported", status, received); }
    return { outcome: "observed", status, contentType, nosniff: options[0]?.toLowerCase() === "nosniff",
      ...cookies, bodyBytes: received, bodyDigest: sha256Digest(body), bodyText };
  } catch {
    return failedWebReceipt(cancelledOutcome(signal), status, received);
  } finally { wire.destroy(); }
}

// The runtime declaration intentionally contains only the HTTP interfaces used
// by this broker. Dynamic import of the fixed built-in module needs no extra
// package, ambient dependency, proxy-aware global fetch or global agent.
interface DirectAgent { destroy(): void }
interface DirectRequest { on(event: "error", listener: (error: unknown) => void): void; end(): void; destroy(): void }
interface DirectIncoming extends AsyncIterable<Uint8Array> {
  readonly statusCode?: number;
  readonly rawHeaders: readonly string[];
  on(event: "error", listener: (error: unknown) => void): void;
  destroy(): void;
}
interface DirectHttp {
  Agent: new (options: { keepAlive: false; maxSockets: 1; proxyEnv: Record<string, never> }) => DirectAgent;
  request(options: { protocol: "http:"; hostname: typeof ADDRESS; port: number; path: string; family: 4; method: "GET";
    agent: DirectAgent; maxHeaderSize: number; headers: Record<string, string>;
    lookup: (hostname: string, options: unknown, callback: (error: Error) => void) => void },
    listener: (response: DirectIncoming) => void): DirectRequest;
}

/** One non-retrying physical HTTP request to the just-created literal endpoint.
 * No destination is derived from fixture body, Location headers or URL input. */
async function directRequest(port: number, path: string, proof: string, signal: AbortSignal, authorized?: () => boolean): Promise<OwnedWebReceipt> {
  let requestCount: 0 | 1 = 0;
  let agent: DirectAgent | undefined, request: DirectRequest | undefined, response: DirectIncoming | undefined;
  let rejectWire: ((error: Error) => void) | undefined, finishInterrupted: ((receipt: WebBrokerReceipt) => void) | undefined;
  const destroy = () => { response?.destroy(); request?.destroy(); };
  const abort = () => {
    destroy();
    rejectWire?.(new Error("Laboratory request aborted."));
    finishInterrupted?.(failedWebReceipt(cancelledOutcome(signal)));
  };
  try {
    if (signal.aborted || authorized?.() === false) return { receipt: failedWebReceipt(signal.aborted ? cancelledOutcome(signal) : "cancelled"), port, requestCount };
    const moduleName: string = "node:http";
    const http = await import(moduleName) as DirectHttp;
    if (signal.aborted || authorized?.() === false) return { receipt: failedWebReceipt(signal.aborted ? cancelledOutcome(signal) : "cancelled"), port, requestCount };
    agent = new http.Agent({ keepAlive: false, maxSockets: 1, proxyEnv: {} });
    const wire = await new Promise<WebWireResponse>((resolve, reject) => {
      if (signal.aborted || authorized?.() === false) { reject(new Error("Laboratory request aborted.")); return; }
      rejectWire = reject;
      signal.addEventListener("abort", abort, { once: true });
      const created = http.request({ protocol: "http:", hostname: ADDRESS, port, path, family: 4, method: "GET", agent: agent!,
        maxHeaderSize: MAX_HEADER_BYTES,
        headers: { Host: `${ADDRESS}:${port}`, Accept: "application/json", "Accept-Encoding": "identity", Connection: "close", [REQUEST_PROOF]: proof },
        lookup(_hostname, _options, callback) { callback(new Error("DNS is unavailable in the owned web laboratory.")); },
      }, incoming => {
        response = incoming;
        incoming.on("error", reject);
        resolve({ status: incoming.statusCode ?? 0, rawHeaders: incoming.rawHeaders,
          [Symbol.asyncIterator]: () => incoming[Symbol.asyncIterator](), destroy: () => incoming.destroy() });
      });
      request = created;
      request.on("error", reject);
      if (signal.aborted || authorized?.() === false) { abort(); reject(new Error("Laboratory request aborted.")); return; }
      requestCount = 1;
      request.end();
    });
    const interrupted = new Promise<WebBrokerReceipt>(resolve => { finishInterrupted = resolve; });
    if (signal.aborted) abort();
    const receipt = await Promise.race([consumeWebLabResponse(wire, proof, signal), interrupted]);
    return { receipt, port, requestCount };
  } catch {
    return { receipt: failedWebReceipt(cancelledOutcome(signal)), port, requestCount };
  } finally {
    signal.removeEventListener("abort", abort);
    destroy();
    agent?.destroy();
  }
}

/** Own the entire listener lifecycle. The unguessable request/response proof,
 * exact Host and path, and single acceptance bind a response to this service. */
export async function acquireOwnedWebResponse(resourceInput: WebLabResource, fixture: WebFixtureReply,
  signal?: AbortSignal, authorized?: () => boolean): Promise<OwnedWebReceipt> {
  const resource = requireWebLabResource(resourceInput);
  if (signal?.aborted || authorized?.() === false) return { receipt: failedWebReceipt("cancelled"), port: 0, requestCount: 0 };
  const proof = randomBytes(24).toString("hex");
  const controller = new AbortController();
  const onAbort = () => controller.abort("cancelled");
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const timer = setTimeout(() => controller.abort("timeout"), REQUEST_TIMEOUT_MS);
  let server: Bun.BunServer | undefined, port = 0, accepted = 0;
  let outcome: OwnedWebReceipt = { receipt: failedWebReceipt("unavailable"), port: 0, requestCount: 0 };
  try {
    if (controller.signal.aborted) return { receipt: failedWebReceipt(cancelledOutcome(controller.signal)), port, requestCount: 0 };
    server = Bun.serve({ hostname: ADDRESS, port: 0, development: false, idleTimeout: 3,
      fetch(request) {
        if (authorized?.() === false || accepted !== 0 || request.method !== "GET" || request.url !== `http://${ADDRESS}:${port}${resource.path}` ||
          request.headers.get("host") !== `${ADDRESS}:${port}` || request.headers.get(REQUEST_PROOF) !== proof) {
          return new Response(null, { status: 403 });
        }
        accepted++;
        // Bun accepts a Headers instance, preserving repeated Set-Cookie fields.
        const RuntimeResponse = Response as unknown as new (body: string, init: { status: number; headers: Headers }) => Response;
        return new RuntimeResponse(fixture.body, { status: fixture.status, headers: new Headers([...fixture.headers, [RESPONSE_PROOF, proof]]) });
      } });
    port = server.port;
    if (!Number.isInteger(port) || port < 1 || port > 65535) { port = 0; throw new Error("Invalid web laboratory listener port."); }
    outcome = await directRequest(port, resource.path, proof, controller.signal, authorized);
    if (accepted !== 1 && outcome.receipt.outcome === "observed") {
      outcome = { ...outcome, receipt: failedWebReceipt("unavailable") };
    }
  } catch {
    outcome = { ...outcome, port, receipt: failedWebReceipt(cancelledOutcome(controller.signal)) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    if (server) {
      try { await (server as unknown as { stop(force: boolean): void | Promise<void> }).stop(true); }
      catch { outcome = { ...outcome, receipt: failedWebReceipt("unavailable") }; }
    }
  }
  return outcome;
}
