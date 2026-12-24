import { sha256Digest } from "../contracts/canonical.ts";
import {
  FIELD_WEB_MAX_ORIGINAL_BYTES, FIELD_WEB_RATE_PER_MINUTE_GLOBAL, FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN, FIELD_WEB_SERVICE,
  FIELD_WEB_TIMEOUT_MS, FIELD_WEB_USER_AGENT, FIELD_WEB_WITHHELD_RESPONSE_HEADERS, classifyAddress, fieldScopeEntries, isAddressClassAllowed, isSensitiveFieldPath, normalizeFieldAddress, fitFieldWebAcquisition, parseFieldWebAcquisition, resolveFieldWebTarget,
  type AddressClass, type FieldWebAcquisition, type FieldWebCapability, type FieldWebCookie, type FieldWebHeader, type FieldWebOutcome, type FieldWebScope,
  type FieldWebTarget, type FieldWebTls,
} from "../contracts/field-web.ts";
import type { Sha256Digest } from "../contracts/types.ts";
import { fieldWebUrlScope, isHtmlContentType, parseFieldWebPage, redactFieldWebText, resolveFieldWebUrl } from "./field-web-page.ts";

/** Carries the physical network operations so tests run without any network access. */
export interface FieldWebTransport {
  readonly fetchImpl: (input: string, init: RequestInit, pinnedAddress: string) => Promise<Response>;
  readonly tlsHandshake: (input: { readonly host: string; readonly port: number; readonly servername: string; readonly timeoutMs: number; readonly signal?: AbortSignal }) => Promise<FieldWebTls | null>;
  readonly resolveHost: (host: string, signal?: AbortSignal) => Promise<readonly string[]>;
}

export interface FieldWebGateInput {
  readonly endpoint: string;
  readonly method: string;
  readonly tlsHandshake?: boolean;
  readonly pinnedAddress: string;
}

/** CHANDRA target egress: every physical request and handshake is authorized immediately before it happens. */
export type FieldWebGate = (input: FieldWebGateInput) => { readonly allowed: boolean; readonly reasonCode: string; readonly reason: string };

export interface FieldWebOriginal {
  readonly bytes: Uint8Array;
  readonly digest: Sha256Digest;
}

export interface FieldWebAcquisitionResult {
  /** Derived, redacted evidence. Untrusted data. */
  readonly acquisition: FieldWebAcquisition;
  /** Original response bytes for local restricted storage; never placed in a model request. */
  readonly original: FieldWebOriginal | null;
}

export type FieldWebAcquirer = (target: FieldWebTarget, operation: FieldWebCapability, signal?: AbortSignal, authorized?: () => boolean) => Promise<FieldWebAcquisitionResult>;

export interface FieldWebAcquirerOptions {
  readonly rateLimiter?: FieldWebRateLimiter;
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

/** Builds the acquirer for one engagement. The gate is CHANDRA's target egress
 * decision; the acquirer consults it before every physical request. */
export type FieldWebAcquirerFactory = (scope: FieldWebScope, gate: FieldWebGate) => FieldWebAcquirer;

/** Fixed window per origin and overall. It never queues: a request over the limit is reported, not delayed. */
export class FieldWebRateLimiter {
  private readonly perOrigin = new Map<string, number[]>();
  private readonly all: number[] = [];

  tryAcquire(origin: string, nowMs: number, perOriginLimit = FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN, globalLimit = FIELD_WEB_RATE_PER_MINUTE_GLOBAL, windowMs = 60_000): boolean {
    const prune = (stamps: number[]) => { while (stamps.length > 0 && stamps[0]! <= nowMs - windowMs) stamps.shift(); };
    const originStamps = this.perOrigin.get(origin) ?? [];
    prune(originStamps);
    prune(this.all);
    if (originStamps.length >= perOriginLimit || this.all.length >= globalLimit) {
      this.perOrigin.set(origin, originStamps);
      return false;
    }
    originStamps.push(nowMs);
    this.all.push(nowMs);
    this.perOrigin.set(origin, originStamps);
    return true;
  }
}

const REQUEST_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": FIELD_WEB_USER_AGENT,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5",
  "accept-encoding": "identity",
};
const TECHNOLOGY_HEADERS = ["server", "x-powered-by", "x-generator", "x-aspnet-version"] as const;
const REDIRECT_STATUSES: readonly number[] = [301, 302, 303, 307, 308];

// One field web request at a time per host application process, as in the owned laboratory.
let activeAcquisition = false;

const clean = (value: string, max: number) => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim().slice(0, max).trim();

const failureMessage = (error: unknown) => clean(error instanceof Error ? error.message : String(error), 200) || "request failed";

function parseSetCookie(line: string): FieldWebCookie | null {
  const [pair = "", ...attributes] = line.split(";");
  const index = pair.indexOf("=");
  const name = pair.slice(0, index).trim();
  if (index <= 0 || !/^[^\s\x00-\x1f\x7f=;,]{1,256}$/.test(name)) return null;
  let domain: string | null = null;
  let path: string | null = null;
  let secure = false;
  let httpOnly = false;
  let sameSite: FieldWebCookie["sameSite"] = null;
  for (const attribute of attributes) {
    const [key = "", ...rest] = attribute.trim().split("=");
    const value = rest.join("=");
    if (key.toLowerCase() === "secure") secure = true;
    else if (key.toLowerCase() === "httponly") httpOnly = true;
    else if (key.toLowerCase() === "samesite") sameSite = value.toLowerCase() === "strict" || value.toLowerCase() === "lax" || value.toLowerCase() === "none" ? value.toLowerCase() as NonNullable<FieldWebCookie["sameSite"]> : null;
    else if (key.toLowerCase() === "domain") domain = value.slice(0, 253);
    else if (key.toLowerCase() === "path") path = value.slice(0, 512);
  }
  return { name, domain, path, secure, httpOnly, sameSite };
}

interface DeadlineState { timedOut: boolean; cancelled: boolean }

/** One controller that carries both the caller's cancellation and the request timeout. */
function deadline(parent: AbortSignal | undefined, timeoutMs: number, state: DeadlineState): { signal: AbortSignal; dispose(): void } {
  const controller = new AbortController();
  const onAbort = () => { state.cancelled = true; controller.abort(); };
  const timer = setTimeout(() => { state.timedOut = true; controller.abort(); }, timeoutMs);
  parent?.addEventListener("abort", onAbort, { once: true });
  if (parent?.aborted) onAbort();
  return { signal: controller.signal, dispose: () => { clearTimeout(timer); parent?.removeEventListener("abort", onAbort); } };
}

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
}

// The repository's ambient fetch types are minimal; read headers through a structural shape.
interface HeadersShape { forEach(callback: (value: string, key: string) => void): void; getSetCookie?(): string[] }
function headerEntries(headers: Response["headers"]): [string, string][] {
  const entries: [string, string][] = [];
  (headers as unknown as HeadersShape).forEach((value, key) => entries.push([key.toLowerCase(), value]));
  return entries;
}
const setCookiesOf = (headers: Response["headers"]): string[] => (headers as unknown as HeadersShape).getSetCookie?.() ?? [];

interface BodyReader { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void>; releaseLock(): void }

async function readBoundedBody(response: Response, cap: number, signal: AbortSignal): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = (response.body as unknown as { getReader(): BodyReader } | null)?.getReader();
  if (!reader) return { bytes: new Uint8Array(0), truncated: false };
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > cap) {
        const keep = value.subarray(0, Math.max(0, cap - total));
        if (keep.byteLength > 0) { chunks.push(keep); total += keep.byteLength; }
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch (error) {
    // A response whose head arrived is still an observation; keep what was read.
    if (!signal.aborted) throw error;
    truncated = true;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes, truncated };
}

interface TlsPeerCertificate { readonly subject?: Record<string, unknown>; readonly issuer?: Record<string, unknown>; readonly valid_from?: string; readonly valid_to?: string; readonly subjectaltname?: string }
interface PinnedFetchInit extends RequestInit {
  readonly proxy: false;
  readonly keepalive: false;
  readonly tls?: { readonly servername: string };
}

/** The literal peer is used for the connection; the authorized origin remains
 * the HTTP authority and TLS certificate identity. No proxy or redirect can re-resolve it. */
export function pinnedFieldFetchRequest(input: string, init: RequestInit, pinnedAddress: string): { url: string; init: PinnedFetchInit } {
  const original = new URL(input);
  const address = normalizeFieldAddress(pinnedAddress);
  if (address === null || (original.protocol !== "https:" && original.protocol !== "http:")) throw new Error("Invalid pinned field target.");
  const literal = normalizeFieldAddress(original.hostname);
  if (literal !== null && literal !== address) throw new Error("Pinned address mismatches the literal origin.");
  if (original.username || original.password || original.hash) throw new Error("Invalid pinned field origin.");
  const hostname = address.includes(":") ? `[${address}]` : address;
  const url = new URL(`${original.protocol}//${hostname}${original.port ? `:${original.port}` : ""}${original.pathname}${original.search}`);
  const headers = Object.fromEntries(Object.entries((init.headers as Record<string, string> | undefined) ?? {}).filter(([key]) => key.toLowerCase() !== "host"));
  headers.host = original.host;
  return { url: url.href, init: { ...init, headers, proxy: false, keepalive: false, redirect: "manual", credentials: "omit",
    ...(original.protocol === "https:" && literal === null ? { tls: { servername: original.hostname } } : {}) } };
}

interface TlsSocketShape {
  readonly authorized: boolean;
  readonly authorizationError?: Error | string;
  getPeerCertificate(detailed: true): TlsPeerCertificate | Record<string, never>;
  getProtocol(): string | null;
  getCipher?(): { readonly name?: string } | undefined;
  end(): void;
  destroy(): void;
  once(event: string, listener: (argument?: unknown) => void): unknown;
}
interface DnsLookupEntry { readonly address: string; readonly family: number }

// This repository has no Node type definitions and adds no dependency: the two
// platform modules are loaded through small structural shapes.
const loadModule = (parts: readonly string[]): Promise<unknown> => import(parts.join(":"));
const name = (value: Record<string, unknown> | undefined, ...keys: string[]): string | null => {
  for (const key of keys) {
    const entry = value?.[key];
    if (typeof entry === "string" && entry.trim()) return clean(entry, 256);
  }
  return null;
};

let systemTransport: FieldWebTransport | null = null;

export function systemFieldWebTransport(): FieldWebTransport {
  if (systemTransport) return systemTransport;
  systemTransport = {
    fetchImpl: (input, init, pinnedAddress) => {
      const request = pinnedFieldFetchRequest(input, init, pinnedAddress);
      return fetch(request.url, request.init);
    },
    tlsHandshake: async input => {
      const tls = (await loadModule(["node", "tls"])) as { connect(options: Record<string, unknown>): TlsSocketShape;
        checkServerIdentity(host: string, certificate: TlsPeerCertificate): Error | undefined };
      const servername = normalizeFieldAddress(input.servername) ?? input.servername;
      const literal = normalizeFieldAddress(input.servername) !== null;
      const address = normalizeFieldAddress(input.host);
      if (address === null) throw new Error("TLS inspection requires an admitted numeric address.");
      return new Promise<FieldWebTls>((resolve, reject) => {
        const socket = tls.connect({ host: address, port: input.port, rejectUnauthorized: false, ...(literal ? {} : { servername }) });
        let settled = false;
        const finish = (work: () => void) => { if (settled) return; settled = true; clearTimeout(timer); input.signal?.removeEventListener("abort", onAbort); work(); };
        const onAbort = () => finish(() => { socket.destroy(); reject(new Error("TLS handshake cancelled.")); });
        const timer = setTimeout(() => finish(() => { socket.destroy(); reject(new Error("TLS handshake timed out.")); }), input.timeoutMs);
        input.signal?.addEventListener("abort", onAbort, { once: true });
        if (input.signal?.aborted) onAbort();
        socket.once("secureConnect", () => finish(() => {
          try {
            const certificate = socket.getPeerCertificate(true) as TlsPeerCertificate;
            const identityError = tls.checkServerIdentity(servername, certificate);
            const authorized = socket.authorized && identityError === undefined;
            const validTo = typeof certificate.valid_to === "string" ? certificate.valid_to : null;
            const parsed = validTo === null ? Number.NaN : Date.parse(validTo);
            resolve({
              version: socket.getProtocol() ?? "unknown", cipher: socket.getCipher?.()?.name ?? "", authorized,
              authorizationError: authorized ? null : clean(identityError?.message ?? (socket.authorizationError instanceof Error ? socket.authorizationError.message : String(socket.authorizationError ?? "unauthorized")), 128),
              subject: name(certificate.subject, "CN", "O"), issuer: name(certificate.issuer, "CN", "O"),
              validFrom: typeof certificate.valid_from === "string" ? certificate.valid_from.slice(0, 40) : null, validTo: validTo?.slice(0, 40) ?? null,
              daysRemaining: Number.isFinite(parsed) ? Math.floor((parsed - Date.now()) / 86_400_000) : null,
              subjectAltNames: typeof certificate.subjectaltname === "string" ? certificate.subjectaltname.split(",").map(item => clean(item, 253)).filter(item => item !== "").slice(0, 16) : [],
            });
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          } finally {
            socket.end();
          }
        }));
        socket.once("error", error => finish(() => reject(error instanceof Error ? error : new Error(String(error)))));
      });
    },
    resolveHost: async (host, signal) => {
      const dns = (await loadModule(["node", "dns", "promises"])) as { lookup(hostname: string, options: Record<string, unknown>): Promise<DnsLookupEntry[]> };
      const state: DeadlineState = { timedOut: false, cancelled: false };
      const limit = deadline(signal, FIELD_WEB_TIMEOUT_MS, state);
      try {
        const entries = await Promise.race([dns.lookup(host, { all: true, verbatim: true }), aborted(limit.signal)]);
        return entries.map(entry => entry.address);
      } finally {
        limit.dispose();
      }
    },
  };
  return systemTransport;
}

/**
 * Build the single acquisition function used by the field web workflow. Every
 * call performs at most one HTTP request (plus one TLS handshake for an HTTPS
 * inspect), each authorized by CHANDRA immediately before it is sent.
 */
export function createFieldWebAcquirer(scope: FieldWebScope, gate: FieldWebGate, transport: FieldWebTransport = systemFieldWebTransport(), options: FieldWebAcquirerOptions = {}): FieldWebAcquirer {
  const rateLimiter = options.rateLimiter ?? new FieldWebRateLimiter();
  const timeoutMs = options.timeoutMs ?? FIELD_WEB_TIMEOUT_MS;
  const now = options.now ?? (() => Date.now());

  return async (target, operation, signal, authorized) => {
    const startedAt = now();
    const base = { schemaVersion: "field-web-acquisition-v1", serviceId: FIELD_WEB_SERVICE, scopeId: target.scopeId, origin: target.origin, path: target.path, method: target.method, operation };
    const record = (outcome: FieldWebOutcome, extra: Partial<FieldWebAcquisition> = {}, original: FieldWebOriginal | null = null): FieldWebAcquisitionResult => ({
      // A record never exceeds what the reservation holds (ADR 0094).
      acquisition: parseFieldWebAcquisition(fitFieldWebAcquisition({
        ...base, outcome, detail: null, status: null, contentType: null, headers: [], cookies: [], redirectTarget: null, redirectInScope: null, tls: null, addresses: [], addressClass: null,
        title: null, text: "", redactions: 0, sensitive: false, links: [], forms: [], scripts: [], technologies: [], checks: [], bodyBytes: 0, bodyTruncated: false,
        originalDigest: null, originalBytes: null, timingMs: Math.max(0, Math.round(now() - startedAt)),
        transport: { kind: "none", requestCount: 0, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT }, ...extra,
      })),
      original,
    });
    if (signal?.aborted) return record("cancelled", { detail: "cancelled before dispatch" });
    if (activeAcquisition) return record("rate-limited", { detail: "another field web request is in progress" });
    if (!rateLimiter.tryAcquire(target.origin, startedAt)) {
      return record("rate-limited", { detail: `rate limit reached (${FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN} per minute per origin, ${FIELD_WEB_RATE_PER_MINUTE_GLOBAL} overall)` });
    }
    const entry = fieldScopeEntries(scope).find(item => item.fixtureId === target.scopeId);
    const pinned = entry && resolveFieldWebTarget(scope, { ...entry, path: target.path, method: target.method,
      ...(target.body !== undefined ? { body: target.body } : {}), ...(target.contentType !== undefined ? { contentType: target.contentType } : {}),
      ...(target.headers !== undefined ? { headers: target.headers } : {}) }, operation);
    if (!pinned || pinned.url !== target.url || pinned.origin !== target.origin || pinned.host !== target.host || pinned.port !== target.port || pinned.scheme !== target.scheme ||
        pinned.body !== target.body || pinned.contentType !== target.contentType || JSON.stringify(pinned.headers ?? null) !== JSON.stringify(target.headers ?? null)) {
      return record("scope-denied", { detail: "the target does not match the approved canonical scope" });
    }
    activeAcquisition = true;
    try {
      let resolved: readonly string[];
      const literal = normalizeFieldAddress(target.host);
      if (literal !== null) resolved = [literal];
      else {
        try { resolved = await transport.resolveHost(target.host, signal); }
        catch (error) { return record(signal?.aborted ? "cancelled" : "dns-failed", { detail: `name resolution failed (${failureMessage(error)})` }); }
      }
      if (signal?.aborted || (authorized && !authorized())) return record("cancelled", { detail: "dispatch was not authorized" });
      if (resolved.length === 0) return record("dns-failed", { detail: "The target did not resolve to any address." });
      if (resolved.length > 8) return record("dns-denied", { detail: "The DNS answer exceeds the address receipt limit.", addressClass: "unknown" });
      const normalized = resolved.map(normalizeFieldAddress);
      const addresses = normalized.filter((address): address is string => address !== null);
      if (addresses.length !== normalized.length) return record("dns-denied", { addresses, addressClass: "unknown", detail: "The DNS answer contains a noncanonical IP address." });
      const classes = addresses.map(classifyAddress);
      const refused = classes.find(addressClass => !isAddressClassAllowed(addressClass, scope.allowPrivateAddresses));
      const addressClass: AddressClass = refused ?? classes[0]!;
      if (refused) return record("dns-denied", { addresses, addressClass, detail: `${target.host} resolves to a ${refused} address, which this scope does not allow` });
      const pinnedAddress = addresses[0]!;
      const sent = { kind: "http-client", requestCount: 1, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT, pinnedAddress } as const;

      let tls: FieldWebTls | null = null;
      if (operation === "web.inspect" && target.scheme === "https" && gate({ endpoint: target.origin + "/", method: "GET", tlsHandshake: true, pinnedAddress }).allowed) {
        const state: DeadlineState = { timedOut: false, cancelled: false };
        const limit = deadline(signal, timeoutMs, state);
        try {
          tls = await transport.tlsHandshake({ host: pinnedAddress, port: target.port, servername: target.host, timeoutMs, signal: limit.signal });
        } catch (error) {
          tls = { version: "unavailable", cipher: "", authorized: false, authorizationError: `handshake-failed: ${failureMessage(error)}`.slice(0, 128), subject: null, issuer: null, validFrom: null, validTo: null, daysRemaining: null, subjectAltNames: [] };
        } finally {
          limit.dispose();
        }
      }

      const decision = gate({ endpoint: target.url, method: target.method, pinnedAddress });
      if (!decision.allowed) return record("scope-denied", { tls, detail: `target egress denied (${decision.reasonCode})` });
      if (authorized && !authorized()) return record("cancelled", { tls, detail: "dispatch was not authorized" });

      const state: DeadlineState = { timedOut: false, cancelled: false };
      const limit = deadline(signal, timeoutMs, state);
      let response: Response;
      try {
        // The action's own content type, headers and body join the fixed request headers; a reserved name was refused when the action was parsed (ADR 0090).
        const requestHeaders: Record<string, string> = { ...REQUEST_HEADERS, ...(target.contentType !== undefined ? { "content-type": target.contentType } : {}) };
        for (const header of target.headers ?? []) requestHeaders[header.name] = header.value;
        const requestBody = target.body;
        response = await Promise.race([
          transport.fetchImpl(target.url, { method: target.method, headers: requestHeaders, ...(requestBody === undefined ? {} : { body: requestBody }), redirect: "manual", credentials: "omit", signal: limit.signal }, pinnedAddress),
          aborted(limit.signal),
        ]);
      } catch (error) {
        limit.dispose();
        return record(state.timedOut ? "timeout" : state.cancelled ? "cancelled" : "unavailable", { tls, transport: sent, detail: `request failed after ${Math.round(now() - startedAt)} ms (${failureMessage(error)})` });
      }
      let read: { bytes: Uint8Array; truncated: boolean };
      try {
        read = await readBoundedBody(response, FIELD_WEB_MAX_ORIGINAL_BYTES, limit.signal);
      } catch (error) {
        return record("unavailable", { tls, transport: sent, detail: `response could not be read (${failureMessage(error)})` });
      } finally {
        limit.dispose();
      }

      // Every response header is derived evidence except the credential-bearing ones; values are cut and redacted like page text (ADR 0090).
      const entries = headerEntries(response.headers);
      const headerValue = (header: string) => entries.find(([headerName]) => headerName === header)?.[1];
      const headers: FieldWebHeader[] = [];
      for (const [name, value] of entries) {
        if (FIELD_WEB_WITHHELD_RESPONSE_HEADERS.includes(name) || headers.length >= 32 || headers.some(header => header.name === name)) continue;
        headers.push({ name, value: redactFieldWebText(clean(value, 512)).text.slice(0, 512) });
      }
      const setCookies = setCookiesOf(response.headers);
      const cookies: FieldWebCookie[] = [];
      for (const line of setCookies) {
        const cookie = parseSetCookie(line);
        const key = cookie ? `${cookie.name}|${cookie.domain}|${cookie.path}` : null;
        if (cookie && key && !cookies.some(item => `${item.name}|${item.domain}|${item.path}` === key) && cookies.length < 32) cookies.push(cookie);
      }
      const location = headerValue("location");
      const redirectTarget = REDIRECT_STATUSES.includes(response.status) && location !== undefined ? resolveFieldWebUrl(location, target.url) : null;
      const redirectScope = redirectTarget === null ? null : fieldWebUrlScope(redirectTarget, scope.origins, scope.excludePaths);
      const contentType = headerValue("content-type") === undefined ? null : clean(headerValue("content-type")!, 128);
      const headerTechnologies = TECHNOLOGY_HEADERS.flatMap(header => { const value = headerValue(header); const item = value === undefined ? "" : clean(value, 64); return item ? [item] : []; });
      const { bytes, truncated } = read;
      const html = isHtmlContentType(contentType) || (contentType === null && /^\s*(?:<!doctype\s+html|<html|<head|<body)/i.test(new TextDecoder().decode(bytes.subarray(0, 512))));
      const sensitive = isSensitiveFieldPath(target.path) && response.status === 200 && bytes.byteLength > 0 && !html;
      const page = bytes.byteLength === 0 || sensitive
        ? { title: null, text: "", redactions: 0, links: [], forms: [], scripts: [], technologies: [], surface: undefined }
        : parseFieldWebPage(bytes, { origin: target.origin, path: target.path, contentType, origins: scope.origins, excludePaths: scope.excludePaths, headerTechnologies });
      const digest = sha256Digest(bytes);
      const request = target.body === undefined && (target.headers ?? []).length === 0 ? undefined
        : { contentType: target.contentType ?? null, bodyBytes: target.body === undefined ? 0 : new TextEncoder().encode(target.body).byteLength, headers: target.headers ?? [] };
      return record("observed", {
        status: response.status, contentType, headers, cookies, redirectTarget, redirectInScope: redirectScope?.inScope ?? null, tls, addresses, addressClass,
        title: page.title, text: page.text, redactions: page.redactions, sensitive, links: page.links, forms: page.forms, scripts: page.scripts, technologies: page.technologies,
        ...(page.surface ? { surface: page.surface } : {}),
        bodyBytes: bytes.byteLength, bodyTruncated: truncated, originalDigest: digest, originalBytes: bytes.byteLength, timingMs: Math.max(0, Math.round(now() - startedAt)), transport: sent, ...(request ? { request } : {}),
      }, { bytes, digest });
    } finally {
      activeAcquisition = false;
    }
  };
}
