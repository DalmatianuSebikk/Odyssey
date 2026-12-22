import { randomBytes } from "node:crypto";
import { nativeAssessmentKeyring, type Keyring } from "../cli/keyring.ts";
import { sha256Digest } from "../contracts/canonical.ts";
import { strictRecord } from "../contracts/engagement.ts";
import {
  ACCOUNT_SESSION_MAX_MS, ASSESSMENT_ACCOUNT_IDENTITY, ASSESSMENT_ACCOUNT_METHOD, ASSESSMENT_ACCOUNT_SERVICE,
  accountCredentialReference, accountReadScopeDigest, parseAccountReadEvidence, parseAccountReadParameters, parseAccountReadScope, parseAssessmentAccountGrant,
  type AccountCleanup, type AccountReadEvidence, type AccountReadOutcome, type AccountReadParameters, type AccountReadScope, type AssessmentAccountGrant,
} from "../contracts/assessment-session.ts";
import { consumeWebLabResponse, type WebWireResponse } from "./network-broker.ts";
export { accountCredentialReference } from "../contracts/assessment-session.ts";

const ADDRESS = "127.0.0.1" as const;
const REQUEST_PROOF = "x-odyssey-web-lab";
const RESPONSE_PROOF = "x-odyssey-web-lab-receipt";
const SCOPE_HEADER = "x-odyssey-account-scope";
const REQUEST_TIMEOUT_MS = 3000;
const routes = { login: { path: "/login", method: "POST" }, read: { path: "/account-summary", method: "GET" }, logout: { path: "/logout", method: "POST" } } as const;
type Phase = keyof typeof routes;
type RequestCounts = { login: 0 | 1; read: 0 | 1; logout: 0 | 1 };
type Denial = Exclude<AccountReadOutcome, "observed" | "unavailable">;

/** Host-only test seams. Runtime dispatch always uses the same fixed HTTP service. */
export interface AccountBrokerOptions {
  readonly vault?: Keyring;
  readonly now?: () => string;
}

/** Native qualification covers the supported macOS host. Other environments
 * use injected test vaults only until their native secret storage is qualified. */
export function accountBrokerAvailable(): boolean {
  return process.platform === "darwin";
}

const activeKeys = new Set<string>();

async function removeVerified(vault: Keyring, reference: string): Promise<boolean> {
  try {
    if (await vault.get(reference) !== null) await vault.remove(reference);
    return await vault.get(reference) === null;
  } catch { return false; }
}

/** The credential reference is reproducible from the durable reservation.
 * Recover only that account key in the dedicated synthetic account vault. */
export async function recoverAccountCredential(scope: AccountReadScope, vault?: Keyring): Promise<boolean> {
  if (!vault && !accountBrokerAvailable()) return false;
  const reference = accountCredentialReference(scope);
  if (activeKeys.has(reference)) return false;
  activeKeys.add(reference);
  try { return await removeVerified(vault ?? nativeAssessmentKeyring, reference); }
  finally { activeKeys.delete(reference); }
}

// Follow the local web broker's fixed-address, nonretrying direct HTTP path.
// This private adapter has only the reviewed login, read and logout routes.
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
  request(options: { protocol: "http:"; hostname: typeof ADDRESS; port: number; path: string; family: 4; method: "GET" | "POST";
    agent: DirectAgent; maxHeaderSize: number; headers: Record<string, string>;
    lookup: (hostname: string, options: unknown, callback: (error: Error) => void) => void }, listener: (response: DirectIncoming) => void): DirectRequest;
}

/** Wire payload has no lifetime beyond the broker. The web broker's existing
 * proof, bounded-body, encoding and header validation is reused. */
async function dispatchOwnedAccount(port: number, phase: Phase, proof: string, scopeDigest: string, bearer: string | null,
  dispatchAllowed: () => boolean, dispatched: () => void, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const onAbort = () => controller.abort("cancelled");
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const timer = setTimeout(() => controller.abort("timeout"), REQUEST_TIMEOUT_MS);
  let agent: DirectAgent | undefined, request: DirectRequest | undefined, response: DirectIncoming | undefined;
  let rejectWire: ((error: Error) => void) | undefined, interrupted: (() => void) | undefined;
  const destroy = () => { response?.destroy(); request?.destroy(); };
  const abort = () => { destroy(); rejectWire?.(new Error("Account request interrupted.")); interrupted?.(); };
  try {
    if (controller.signal.aborted || !dispatchAllowed()) return null;
    const moduleName: string = "node:http";
    const http = await import(moduleName) as DirectHttp;
    if (controller.signal.aborted || !dispatchAllowed()) return null;
    agent = new http.Agent({ keepAlive: false, maxSockets: 1, proxyEnv: {} });
    const route = routes[phase];
    const wire = await new Promise<WebWireResponse>((resolve, reject) => {
      if (controller.signal.aborted || !dispatchAllowed()) { reject(new Error("Account dispatch denied.")); return; }
      rejectWire = reject;
      controller.signal.addEventListener("abort", abort, { once: true });
      const created = http.request({ protocol: "http:", hostname: ADDRESS, port, path: route.path, family: 4, method: route.method,
        agent: agent!, maxHeaderSize: 8192, headers: { Host: `${ADDRESS}:${port}`, Accept: "application/json", "Accept-Encoding": "identity",
          Connection: "close", [REQUEST_PROOF]: proof, [SCOPE_HEADER]: scopeDigest, ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
          ...(route.method === "POST" ? { "Content-Length": "0" } : {}) },
        lookup(_hostname, _options, callback) { callback(new Error("DNS is unavailable in the account laboratory.")); },
      }, incoming => {
        response = incoming;
        incoming.on("error", reject);
        resolve({ status: incoming.statusCode ?? 0, rawHeaders: incoming.rawHeaders,
          [Symbol.asyncIterator]: () => incoming[Symbol.asyncIterator](), destroy: () => incoming.destroy() });
      });
      request = created;
      request.on("error", reject);
      if (controller.signal.aborted || !dispatchAllowed()) { abort(); reject(new Error("Account dispatch denied.")); return; }
      dispatched();
      request.end();
    });
    const stopped = new Promise<null>(resolve => { interrupted = () => resolve(null); });
    if (controller.signal.aborted) abort();
    const result = await Promise.race([consumeWebLabResponse(wire, proof, controller.signal), stopped]);
    if (!result || result.outcome !== "observed" || result.bodyText === null || result.cookieState !== "absent" ||
        result.bodyBytes > 1024 || controller.signal.aborted) return null;
    return JSON.parse(result.bodyText) as unknown;
  } catch { return null; }
  finally {
    clearTimeout(timer);
    controller.signal.removeEventListener("abort", abort);
    signal?.removeEventListener("abort", onAbort);
    destroy();
    agent?.destroy();
  }
}

/** Fixed synthetic account service, owned for one scope and transaction.
 * Login stores only the generated credential's hash. Its session token is
 * minted locally, bounded by expiry, and discarded after one read/logout. */
function startOwnedAccountService(input: { grant: AssessmentAccountGrant; parameters: AccountReadParameters; proof: string;
  scopeDigest: string; credentialHash: string | null; sessionRef: string | null; sessionExpiresAt: string | null; eligible: () => boolean }) {
  let server: Bun.BunServer;
  let port = 0, token: string | null = null, loginAccepted = false, readAccepted = false, logoutAccepted = false;
  const reply = (value: object) => new Response(JSON.stringify(value), { status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", [RESPONSE_PROOF]: input.proof } });
  const denied = () => new Response(null, { status: 403 });
  server = Bun.serve({ hostname: ADDRESS, port: 0, development: false, idleTimeout: 3,
    fetch(request) {
      if (request.headers.get("host") !== `${ADDRESS}:${port}` || request.headers.get(REQUEST_PROOF) !== input.proof ||
          request.headers.get(SCOPE_HEADER) !== input.scopeDigest) return denied();
      const matches = (phase: Phase) => request.url === `http://${ADDRESS}:${port}${routes[phase].path}` && request.method === routes[phase].method;
      const auth = request.headers.get("authorization");
      // Cleanup of this exact session is allowed after expiry or revocation.
      if (matches("logout")) {
        if (input.parameters.context !== "reader" || !token || logoutAccepted || auth !== `Bearer ${token}`) return denied();
        logoutAccepted = true; token = null;
        return reply({ sessionRef: input.sessionRef, closed: true });
      }
      if (!input.eligible()) return denied();
      if (matches("login")) {
        if (input.parameters.context !== "reader" || loginAccepted || !input.credentialHash || !input.sessionRef || !input.sessionExpiresAt ||
            !auth?.startsWith("Bearer ") || sha256Digest(auth.slice(7)) !== input.credentialHash) return denied();
        loginAccepted = true;
        token = randomBytes(32).toString("hex");
        return reply({ sessionRef: input.sessionRef, sessionExpiresAt: input.sessionExpiresAt, token });
      }
      if (!matches("read") || readAccepted || (input.parameters.context === "reader" ? !token || auth !== `Bearer ${token}` : auth !== null)) return denied();
      readAccepted = true;
      return reply({ serviceId: ASSESSMENT_ACCOUNT_SERVICE, method: ASSESSMENT_ACCOUNT_METHOD, context: input.parameters.context,
        identityId: input.parameters.context === "reader" ? ASSESSMENT_ACCOUNT_IDENTITY : null,
        protectedControlVisible: input.parameters.context === "reader" || input.grant.variant === "initial" });
    } });
  port = server.port;
  return { port, loginAccepted: () => loginAccepted, readAccepted: () => readAccepted,
    logoutVerified: () => logoutAccepted && token === null,
    async stop() { token = null; await (server as unknown as { stop(force: boolean): void | Promise<void> }).stop(true); } };
}

function observedVisibility(value: unknown, context: AccountReadParameters["context"]): boolean | null {
  const r = strictRecord(value, ["serviceId", "method", "context", "identityId", "protectedControlVisible"], "account observation wire");
  if (r.serviceId !== ASSESSMENT_ACCOUNT_SERVICE || r.method !== ASSESSMENT_ACCOUNT_METHOD || r.context !== context ||
      r.identityId !== (context === "reader" ? ASSESSMENT_ACCOUNT_IDENTITY : null) || typeof r.protectedControlVisible !== "boolean") return null;
  return r.protectedControlVisible;
}

/** Execute only a current, exactly pinned synthetic account read. Login and
 * cleanup are host-owned steps of the one read operation, never model actions.
 * Each physical wire attempt is counted; failed cleanup prevents evidence delivery. */
export async function executeAccountRead(grantInput: AssessmentAccountGrant, parametersInput: AccountReadParameters, scopeInput: AccountReadScope,
  authorize: () => boolean, signal?: AbortSignal, options: AccountBrokerOptions = {}): Promise<AccountReadEvidence> {
  const grant = parseAssessmentAccountGrant(grantInput), parameters = parseAccountReadParameters(parametersInput), scope = parseAccountReadScope(scopeInput);
  const scopeDigest = accountReadScopeDigest(scope), reference = accountCredentialReference(scope);
  const now = options.now ?? (() => new Date().toISOString());
  const reader = parameters.context === "reader";
  const requests: RequestCounts = { login: 0, read: 0, logout: 0 };
  let sessionRef: string | null = null, sessionExpiresAt: string | null = null;
  let sessionCleanup: AccountCleanup = "not-required", vaultCleanup: AccountCleanup = "not-required";
  let outcome: AccountReadOutcome = "unavailable", visibility: boolean | null = null;
  const denial = (): Denial | null => {
    if (signal?.aborted) return "cancelled";
    const at = Date.parse(now());
    if (!Number.isFinite(at) || at < Date.parse(grant.validFrom) || at >= Date.parse(grant.validUntil) ||
        (sessionExpiresAt !== null && at >= Date.parse(sessionExpiresAt))) return "expired";
    try { return grant.digest === parameters.grantDigest && authorize() === true ? null : "denied"; }
    catch { return "denied"; }
  };
  const eligible = () => denial() === null;
  const complete = (): AccountReadEvidence => parseAccountReadEvidence({ schemaVersion: "assessment-account-read-v1", serviceId: ASSESSMENT_ACCOUNT_SERVICE,
    method: ASSESSMENT_ACCOUNT_METHOD, grantDigest: parameters.grantDigest, scopeDigest, context: parameters.context,
    identityId: reader ? ASSESSMENT_ACCOUNT_IDENTITY : null, sessionRef: requests.login ? sessionRef : null, sessionExpiresAt: requests.login ? sessionExpiresAt : null,
    outcome, status: outcome === "observed" ? 200 : null, protectedControlVisible: outcome === "observed" ? visibility : null,
    requests, sessionCleanup, vaultCleanup });
  const preDenied = denial();
  if (preDenied) { outcome = preDenied; return complete(); }
  if ((!options.vault && !accountBrokerAvailable()) || activeKeys.size > 0) return complete();
  const vault = options.vault ?? nativeAssessmentKeyring;
  let vaultTouched = false, credential: string | null = null, token: string | null = null;
  let service: ReturnType<typeof startOwnedAccountService> | undefined;
  const proof = randomBytes(24).toString("hex");
  activeKeys.add(reference);
  try {
    if (reader) {
      const previous = await vault.get(reference);
      if (previous !== null) {
        // A crash may have left this exact reservation pending recovery. Never
        // replace it silently or delete it via the normal dispatch path.
        vaultCleanup = "unknown"; outcome = "denied"; return complete();
      }
      if (!eligible()) { outcome = denial() ?? "denied"; return complete(); }
      const generated = randomBytes(32).toString("hex");
      vaultTouched = true; vaultCleanup = "unknown";
      await vault.set(reference, generated);
      credential = await vault.get(reference);
      if (!credential || credential !== generated) throw new Error("Synthetic vault round trip failed.");
      sessionRef = `session-${randomBytes(16).toString("hex")}`;
      sessionExpiresAt = new Date(Math.min(Date.parse(grant.validUntil), Date.parse(now()) + ACCOUNT_SESSION_MAX_MS)).toISOString();
    }
    if (eligible()) {
      service = startOwnedAccountService({ grant, parameters, proof, scopeDigest, credentialHash: credential ? sha256Digest(credential) : null, sessionRef, sessionExpiresAt, eligible });
      if (!Number.isInteger(service.port) || service.port < 1 || service.port > 65535) throw new Error("Invalid account listener.");
      if (reader) {
        const login = await dispatchOwnedAccount(service.port, "login", proof, scopeDigest, credential, eligible, () => { requests.login = 1; sessionCleanup = "unknown"; }, signal);
        credential = null;
        const r = strictRecord(login, ["sessionRef", "sessionExpiresAt", "token"], "account login wire");
        if (!service.loginAccepted() || r.sessionRef !== sessionRef || r.sessionExpiresAt !== sessionExpiresAt || typeof r.token !== "string" || !/^[a-f0-9]{64}$/.test(r.token)) {
          throw new Error("Invalid account session response.");
        }
        token = r.token;
      }
      if (eligible() && (!reader || token !== null)) {
        const read = await dispatchOwnedAccount(service.port, "read", proof, scopeDigest, token, eligible, () => { requests.read = 1; }, signal);
        if (service.readAccepted()) visibility = observedVisibility(read, parameters.context);
      }
      outcome = denial() ?? (visibility !== null ? "observed" : "unavailable");
    } else outcome = denial() ?? "denied";
  } catch { outcome = denial() ?? "unavailable"; }
  finally {
    try {
      if (service && token) {
        const logout = await dispatchOwnedAccount(service.port, "logout", proof, scopeDigest, token, () => true, () => { requests.logout = 1; });
        const r = strictRecord(logout, ["sessionRef", "closed"], "account logout wire");
        if (r.sessionRef === sessionRef && r.closed === true && service.logoutVerified()) sessionCleanup = "verified";
      }
    } catch { sessionCleanup = "unknown"; }
    finally {
      credential = null; token = null;
      try { await service?.stop(); }
      catch { if (requests.login) sessionCleanup = "unknown"; outcome = "unavailable"; }
      if (vaultTouched) vaultCleanup = await removeVerified(vault, reference) ? "verified" : "unknown";
      activeKeys.delete(reference);
    }
  }
  // Reauthorize after both cleanup steps and before delivery. A revoked, expired
  // or interrupted result never supplies positive account evidence.
  outcome = denial() ?? outcome;
  if (outcome === "observed" && reader && (sessionCleanup !== "verified" || vaultCleanup !== "verified")) outcome = "unavailable";
  return complete();
}
