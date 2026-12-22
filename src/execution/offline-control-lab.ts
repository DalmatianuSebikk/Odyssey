import { randomBytes } from "node:crypto";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { engagementHash, engagementId, engagementInteger, engagementTime, strictRecord } from "../contracts/engagement.ts";
import { OFFLINE_CONTROL_TELEMETRY_BYTES, parseOfflineControlTelemetry } from "../contracts/offline-control-evidence.ts";
import type { Sha256Digest } from "../contracts/types.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import type { WebWireResponse } from "./network-broker.ts";

export const OFFLINE_CONTROL_LAB_METHOD = "offline-control-owned-lab-v1" as const;
export const OFFLINE_CONTROL_LAB_SCENARIOS = ["baseline-v1", "detector-limited-v1", "observer-limited-v1"] as const;
const CLASSIFICATION = "controlled-synthetic" as const;
const ADDRESS = "127.0.0.1" as const;
const PATH = "/offline-control-telemetry-v1";
const REQUEST_PROOF = "x-odyssey-offline-lab";
const RESPONSE_PROOF = "x-odyssey-offline-lab-receipt";
const METHOD_HEADER = "x-odyssey-offline-lab-method";
const MAX_HEADER_BYTES = 8192;
const TIMEOUT_MS = 3000;

export interface OfflineControlLabSpec {
  readonly scenario: typeof OFFLINE_CONTROL_LAB_SCENARIOS[number];
  readonly artifactId: string;
  readonly assetId: string;
  readonly capturedAt: string;
}
export interface OfflineControlLabPin {
  readonly artifactId: string;
  readonly assetId: string;
  readonly kind: "control-telemetry";
  readonly contentHash: Sha256Digest;
  readonly byteLength: number;
}
export interface OfflineControlLabPlan {
  readonly method: typeof OFFLINE_CONTROL_LAB_METHOD;
  readonly classification: typeof CLASSIFICATION;
  readonly spec: OfflineControlLabSpec;
  readonly pin: OfflineControlLabPin;
}
export type OfflineControlLabOutcome = "observed" | "authorization-denied" | "cancelled" | "timeout" | "invalid-response" | "unavailable" | "cleanup-unverified";
interface LabResponseReceipt {
  readonly outcome: OfflineControlLabOutcome;
  readonly httpStatus: number | null;
  readonly mediaType: "application/json" | null;
  readonly byteLength: number;
  readonly contentHash: Sha256Digest | null;
}
interface LabResponse {
  readonly bytes: Uint8Array | null;
  readonly receipt: LabResponseReceipt;
}
export interface OfflineControlLabReceipt extends LabResponseReceipt {
  readonly schemaVersion: "offline-control-lab-receipt-v1";
  readonly method: typeof OFFLINE_CONTROL_LAB_METHOD;
  readonly classification: typeof CLASSIFICATION;
  readonly specDigest: Sha256Digest;
  readonly pinDigest: Sha256Digest;
  readonly artifactId: string;
  readonly assetId: string;
  readonly requestCount: 0 | 1;
  readonly targetRequestCount: number;
  readonly targetAcceptedCount: number;
  readonly cleanupVerified: boolean;
}
export interface OfflineControlLabAcquisition {
  readonly bytes: Uint8Array | null;
  readonly receipt: OfflineControlLabReceipt;
}

function parseLabSpec(value: unknown): OfflineControlLabSpec {
  const r = strictRecord(value, ["scenario", "artifactId", "assetId", "capturedAt"], "controlled lab specification");
  if (!OFFLINE_CONTROL_LAB_SCENARIOS.includes(r.scenario as OfflineControlLabSpec["scenario"])) throw new Error("Unreviewed controlled lab scenario.");
  return { scenario: r.scenario as OfflineControlLabSpec["scenario"], artifactId: engagementId(r.artifactId, "artifact ID"),
    assetId: engagementId(r.assetId, "asset ID"), capturedAt: engagementTime(r.capturedAt, "capture time") };
}
function parseLabPin(value: unknown): OfflineControlLabPin {
  const r = strictRecord(value, ["artifactId", "assetId", "kind", "contentHash", "byteLength"], "controlled lab artifact pin");
  if (r.kind !== "control-telemetry") throw new Error("Unreviewed lab artifact kind.");
  return { artifactId: engagementId(r.artifactId, "artifact ID"), assetId: engagementId(r.assetId, "asset ID"), kind: "control-telemetry",
    contentHash: engagementHash(r.contentHash, "artifact hash"), byteLength: engagementInteger(r.byteLength, OFFLINE_CONTROL_TELEMETRY_BYTES, "artifact bytes") };
}

/** Fixed benign event emission, observation and detection happen in separate
 * local event channels. The assessor's forecast or expected result cannot
 * select event identifiers or alter the observer/detector's fixed behavior. */
function generateLabExport(spec: OfflineControlLabSpec): string {
  interface LabEvent { readonly detail: string }
  interface LabTarget {
    addEventListener(type: string, listener: (event: LabEvent) => void): void;
    dispatchEvent(event: LabEvent): boolean;
  }
  const runtime = globalThis as unknown as { EventTarget: new () => LabTarget; CustomEvent: new (type: string, init: { detail: string }) => LabEvent };
  const source = new runtime.EventTarget(), sensor = new runtime.EventTarget();
  const issuedEvents: string[] = [], observedEvents: string[] = [], detections: string[] = [];
  sensor.addEventListener("observed", event => {
    if (spec.scenario === "detector-limited-v1" && event.detail === "event-2") return;
    detections.push(event.detail);
  });
  source.addEventListener("issued", event => {
    if (spec.scenario === "observer-limited-v1" && event.detail === "event-3") return;
    observedEvents.push(event.detail);
    sensor.dispatchEvent(new runtime.CustomEvent("observed", { detail: event.detail }));
  });
  for (const id of ["event-1", "event-2", "event-3"]) {
    issuedEvents.push(id);
    source.dispatchEvent(new runtime.CustomEvent("issued", { detail: id }));
  }
  return JSON.stringify(parseOfflineControlTelemetry({ schemaVersion: "offline-control-telemetry-v1", artifactId: spec.artifactId,
    assetId: spec.assetId, capturedAt: spec.capturedAt, issuedEvents, observedEvents, detections }));
}
function pinFor(spec: OfflineControlLabSpec, payload: string): OfflineControlLabPin {
  const bytes = new TextEncoder().encode(payload);
  return { artifactId: spec.artifactId, assetId: spec.assetId, kind: "control-telemetry", byteLength: bytes.byteLength, contentHash: sha256Digest(bytes) };
}

/** Candidate review metadata only. No listener or acquisition is prepared here. */
export function prepareOfflineControlLab(input: unknown): OfflineControlLabPlan {
  const spec = parseLabSpec(input);
  return { method: OFFLINE_CONTROL_LAB_METHOD, classification: CLASSIFICATION, spec, pin: pinFor(spec, generateLabExport(spec)) };
}

function interruption(authorized: () => boolean, signal?: AbortSignal): "authorization-denied" | "cancelled" | "timeout" | null {
  if (signal?.aborted) return signal.reason === "timeout" ? "timeout" : "cancelled";
  try { return authorized() === true ? null : "authorization-denied"; }
  catch { return "authorization-denied"; }
}
function failed(outcome: Exclude<OfflineControlLabOutcome, "observed">, httpStatus: number | null = null, byteLength = 0): LabResponse {
  return { bytes: null, receipt: { outcome, httpStatus, mediaType: null, byteLength, contentHash: null } };
}
function parseHeaders(raw: readonly string[]): Map<string, string> | null {
  if (raw.length % 2 !== 0 || raw.length > 128) return null;
  const headers = new Map<string, string>();
  const encoder = new TextEncoder();
  let length = 0;
  for (let i = 0; i < raw.length; i += 2) {
    const name = raw[i]!, value = raw[i + 1]!;
    const key = name.toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || /[\x00-\x1f\x7f]/.test(value) || headers.has(key)) return null;
    length += encoder.encode(name).length + encoder.encode(value).length + 4;
    if (length > MAX_HEADER_BYTES) return null;
    headers.set(key, value.trim());
  }
  return headers;
}

/** Testable bounded wire parser. It has no destination selection, credentials,
 * execution capability or access to the private service proof. */
export async function consumeOfflineControlLabResponse(wire: WebWireResponse, proof: string, pinInput: unknown,
  authorized: () => boolean, signal?: AbortSignal): Promise<LabResponse> {
  let received = 0;
  const status = Number.isInteger(wire.status) && wire.status >= 100 && wire.status <= 599 ? wire.status : null;
  try {
    const pin = parseLabPin(pinInput);
    const interrupted = interruption(authorized, signal);
    if (interrupted) return failed(interrupted);
    const headers = parseHeaders(wire.rawHeaders);
    if (status !== 200 || !headers || headers.get(RESPONSE_PROOF) !== proof || headers.get(METHOD_HEADER) !== OFFLINE_CONTROL_LAB_METHOD ||
        headers.get("content-type") !== "application/json" || headers.get("content-length") !== String(pin.byteLength) ||
        headers.has("location") || headers.has("set-cookie") || headers.has("transfer-encoding") ||
        (headers.has("content-encoding") && headers.get("content-encoding") !== "identity")) return failed("invalid-response", status);
    const bytes = new Uint8Array(pin.byteLength);
    for await (const chunk of wire) {
      const stopped = interruption(authorized, signal);
      if (stopped) return failed(stopped, status, received);
      if (!(chunk instanceof Uint8Array) || chunk.byteLength > pin.byteLength - received) return failed("invalid-response", status, received);
      bytes.set(chunk, received);
      received += chunk.byteLength;
    }
    const stopped = interruption(authorized, signal);
    if (stopped) return failed(stopped, status, received);
    if (received !== pin.byteLength || sha256Digest(bytes) !== pin.contentHash) return failed("invalid-response", status, received);
    const telemetry = parseOfflineControlTelemetry(strictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    if (telemetry.artifactId !== pin.artifactId || telemetry.assetId !== pin.assetId) return failed("invalid-response", status, received);
    return { bytes, receipt: { outcome: "observed", httpStatus: 200, mediaType: "application/json", byteLength: received, contentHash: pin.contentHash } };
  } catch {
    return failed(interruption(authorized, signal) ?? "invalid-response", status, received);
  } finally { wire.destroy(); }
}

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
  request(options: { protocol: "http:"; hostname: typeof ADDRESS; port: number; path: typeof PATH; family: 4; method: "GET";
    agent: DirectAgent; maxHeaderSize: number; headers: Record<string, string>;
    lookup(hostname: string, options: unknown, callback: (error: Error) => void): void }, listener: (response: DirectIncoming) => void): DirectRequest;
}

/** Private physical transport to the listener created by this acquisition.
 * No redirects, retries, DNS, proxy or operator-supplied network identity. */
async function requestOwnedLab(port: number, proof: string, pin: OfflineControlLabPin, authorized: () => boolean,
  signal: AbortSignal): Promise<{ result: LabResponse; requestCount: 0 | 1; cleanupVerified: boolean }> {
  let requestCount: 0 | 1 = 0, cleanupVerified = true;
  let agent: DirectAgent | undefined, request: DirectRequest | undefined, response: DirectIncoming | undefined;
  let rejectWire: ((error: Error) => void) | undefined, interrupted: (() => void) | undefined;
  const destroy = () => {
    for (const connection of [response, request, agent]) {
      try { connection?.destroy(); } catch { cleanupVerified = false; }
    }
  };
  const abort = () => { destroy(); rejectWire?.(new Error("Lab request interrupted.")); interrupted?.(); };
  let result = failed("unavailable");
  try {
    const moduleName: string = "node:http";
    const http = await import(moduleName) as DirectHttp;
    const stopped = interruption(authorized, signal);
    if (stopped) return { result: failed(stopped), requestCount, cleanupVerified };
    agent = new http.Agent({ keepAlive: false, maxSockets: 1, proxyEnv: {} });
    const wire = await new Promise<WebWireResponse>((resolve, reject) => {
      if (interruption(authorized, signal)) { reject(new Error("Lab dispatch denied.")); return; }
      rejectWire = reject;
      signal.addEventListener("abort", abort, { once: true });
      const created = http.request({ protocol: "http:", hostname: ADDRESS, port, path: PATH, family: 4, method: "GET", agent: agent!, maxHeaderSize: MAX_HEADER_BYTES,
        headers: { Host: `${ADDRESS}:${port}`, Accept: "application/json", "Accept-Encoding": "identity", Connection: "close",
          [REQUEST_PROOF]: proof, [METHOD_HEADER]: OFFLINE_CONTROL_LAB_METHOD },
        lookup(_hostname, _options, callback) { callback(new Error("DNS is unavailable in the owned lab.")); },
      }, incoming => {
        response = incoming;
        incoming.on("error", reject);
        resolve({ status: incoming.statusCode ?? 0, rawHeaders: incoming.rawHeaders,
          [Symbol.asyncIterator]: () => incoming[Symbol.asyncIterator](), destroy: () => incoming.destroy() });
      });
      request = created;
      request.on("error", reject);
      // Creating a request is guarded separately from transmitting it.
      if (interruption(authorized, signal)) { abort(); reject(new Error("Lab dispatch denied.")); return; }
      requestCount = 1;
      request.end();
    });
    const cancelled = new Promise<LabResponse>(resolve => { interrupted = () => resolve(failed(interruption(authorized, signal) ?? "unavailable")); });
    if (signal.aborted) abort();
    result = await Promise.race([consumeOfflineControlLabResponse(wire, proof, pin, authorized, signal), cancelled]);
  } catch { result = failed(interruption(authorized, signal) ?? "unavailable"); }
  finally { signal.removeEventListener("abort", abort); destroy(); }
  return { result, requestCount, cleanupVerified };
}

/** Own and close one ephemeral loopback listener for exactly one approved read.
 * The validated export bytes remain transient. The separate receipt carries
 * identity, physical counts and cleanup evidence only. */
export async function acquireOfflineControlLab(specInput: unknown, pinInput: unknown, authorized: () => boolean,
  signal?: AbortSignal): Promise<OfflineControlLabAcquisition> {
  const spec = parseLabSpec(specInput), pin = parseLabPin(pinInput);
  if (hashCanonicalValue(pin) !== hashCanonicalValue(pinFor(spec, generateLabExport(spec)))) {
    throw new Error("Owned lab export differs from the exact reviewed artifact pin.");
  }
  const identity = { schemaVersion: "offline-control-lab-receipt-v1" as const, method: OFFLINE_CONTROL_LAB_METHOD, classification: CLASSIFICATION,
    specDigest: hashCanonicalValue(spec), pinDigest: hashCanonicalValue(pin), artifactId: pin.artifactId, assetId: pin.assetId };
  let requestCount: 0 | 1 = 0, targetRequestCount = 0, targetAcceptedCount = 0, cleanupVerified = true;
  const complete = (result: LabResponse): OfflineControlLabAcquisition => ({ bytes: result.bytes,
    receipt: { ...identity, ...result.receipt, requestCount, targetRequestCount, targetAcceptedCount, cleanupVerified } });
  const stopped = interruption(authorized, signal);
  if (stopped) return complete(failed(stopped));
  if (spec.capturedAt > new Date().toISOString()) return complete(failed("invalid-response"));
  const proof = randomBytes(24).toString("hex");
  const controller = new AbortController();
  const onAbort = () => controller.abort("cancelled");
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const timer = setTimeout(() => controller.abort("timeout"), TIMEOUT_MS);
  let server: Bun.BunServer | undefined, port = 0;
  let result = failed("unavailable");
  try {
    const beforeBind = interruption(authorized, controller.signal);
    if (beforeBind) return complete(failed(beforeBind));
    server = Bun.serve({ hostname: ADDRESS, port: 0, development: false, idleTimeout: 3,
      fetch(request) {
        targetRequestCount++;
        if (targetAcceptedCount !== 0 || request.method !== "GET" || request.url !== `http://${ADDRESS}:${port}${PATH}` ||
            request.headers.get("host") !== `${ADDRESS}:${port}` || request.headers.get(REQUEST_PROOF) !== proof ||
            request.headers.get(METHOD_HEADER) !== OFFLINE_CONTROL_LAB_METHOD || request.headers.get("authorization") !== null ||
            interruption(authorized, controller.signal)) return new Response(null, { status: 403 });
        // The target independently runs the fixed benign event pipeline after
        // authorization. The preflight pin is its expected byte-level output.
        const payload = generateLabExport(spec);
        if (hashCanonicalValue(pinFor(spec, payload)) !== identity.pinDigest || interruption(authorized, controller.signal)) {
          return new Response(null, { status: 403 });
        }
        targetAcceptedCount++;
        return new Response(payload, { status: 200, headers: { "Content-Type": "application/json", "Content-Length": String(pin.byteLength),
          "Cache-Control": "no-store", [RESPONSE_PROOF]: proof, [METHOD_HEADER]: OFFLINE_CONTROL_LAB_METHOD } });
      } });
    port = server.port;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid owned laboratory listener.");
    const acquired = await requestOwnedLab(port, proof, pin, authorized, controller.signal);
    result = acquired.result;
    requestCount = acquired.requestCount;
    cleanupVerified = acquired.cleanupVerified;
  } catch { result = failed(interruption(authorized, controller.signal) ?? "unavailable"); }
  finally {
    if (server) {
      try {
        const listener = server as unknown as { stop(force: boolean): void | Promise<void>; readonly pendingRequests: number; readonly pendingWebSockets: number };
        await listener.stop(true);
        if (listener.pendingRequests !== 0 || listener.pendingWebSockets !== 0) cleanupVerified = false;
      } catch { cleanupVerified = false; }
    }
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  if (!cleanupVerified) return complete(failed("cleanup-unverified", result.receipt.httpStatus, result.receipt.byteLength));
  const after = interruption(authorized, controller.signal);
  if (after) return complete(failed(after, result.receipt.httpStatus, result.receipt.byteLength));
  if (result.receipt.outcome === "observed" && (requestCount !== 1 || targetRequestCount !== 1 || targetAcceptedCount !== 1)) {
    return complete(failed("invalid-response", result.receipt.httpStatus, result.receipt.byteLength));
  }
  return complete(result);
}
