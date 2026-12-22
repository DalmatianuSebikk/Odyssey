import { hashCanonicalValue } from "./canonical.ts";
import { engagementHash, engagementId, engagementTime, strictRecord } from "./engagement.ts";
import type { IsoTimestamp, Sha256Digest } from "./types.ts";

export const ASSESSMENT_ACCOUNT_SERVICE = "odyssey-account-laboratory-v1" as const;
export const ASSESSMENT_ACCOUNT_METHOD = "account-control-v1" as const;
export const ASSESSMENT_ACCOUNT_IDENTITY = "lab-reader" as const;
export const ACCOUNT_SESSION_MAX_MS = 15_000;

/** A synthetic account grant is selected by the operator and pinned by the
 * engagement. The variant is a controlled laboratory setting, never an action argument. */
export interface AssessmentAccountGrant {
  readonly schemaVersion: "assessment-account-grant-v1";
  readonly serviceId: typeof ASSESSMENT_ACCOUNT_SERVICE;
  readonly method: typeof ASSESSMENT_ACCOUNT_METHOD;
  readonly identityId: typeof ASSESSMENT_ACCOUNT_IDENTITY;
  readonly variant: "initial" | "remediated";
  readonly validFrom: IsoTimestamp;
  readonly validUntil: IsoTimestamp;
  readonly digest: Sha256Digest;
}

export interface AccountReadParameters {
  readonly serviceId: typeof ASSESSMENT_ACCOUNT_SERVICE;
  readonly method: typeof ASSESSMENT_ACCOUNT_METHOD;
  readonly context: "anonymous" | "reader";
  readonly grantDigest: Sha256Digest;
}

/** All scope fields come from the durable approved action reservation. */
export interface AccountReadScope {
  readonly missionId: string;
  readonly engagementId: string;
  readonly engagementDigest: Sha256Digest;
  readonly planDigest: Sha256Digest;
  readonly runId: string;
  readonly actionId: string;
}

export type AccountReadOutcome = "observed" | "denied" | "expired" | "cancelled" | "unavailable";
export type AccountCleanup = "verified" | "not-required" | "unknown";

/** Closed sanitized receipt. No credential, bearer, cookie, URL, response body,
 * provider text or raw transport error can be carried into evidence. */
export interface AccountReadEvidence {
  readonly schemaVersion: "assessment-account-read-v1";
  readonly serviceId: typeof ASSESSMENT_ACCOUNT_SERVICE;
  readonly method: typeof ASSESSMENT_ACCOUNT_METHOD;
  readonly grantDigest: Sha256Digest;
  readonly scopeDigest: Sha256Digest;
  readonly context: AccountReadParameters["context"];
  readonly identityId: typeof ASSESSMENT_ACCOUNT_IDENTITY | null;
  readonly sessionRef: string | null;
  readonly sessionExpiresAt: IsoTimestamp | null;
  readonly outcome: AccountReadOutcome;
  readonly status: 200 | null;
  readonly protectedControlVisible: boolean | null;
  readonly requests: { readonly login: 0 | 1; readonly read: 0 | 1; readonly logout: 0 | 1 };
  readonly sessionCleanup: AccountCleanup;
  readonly vaultCleanup: AccountCleanup;
}

export function parseAssessmentAccountGrant(value: unknown): AssessmentAccountGrant {
  const r = strictRecord(value, ["schemaVersion", "serviceId", "method", "identityId", "variant", "validFrom", "validUntil", "digest"], "assessment account grant");
  if (r.schemaVersion !== "assessment-account-grant-v1" || r.serviceId !== ASSESSMENT_ACCOUNT_SERVICE ||
      r.method !== ASSESSMENT_ACCOUNT_METHOD || r.identityId !== ASSESSMENT_ACCOUNT_IDENTITY ||
      (r.variant !== "initial" && r.variant !== "remediated")) throw new Error("Unreviewed account grant.");
  const validFrom = engagementTime(r.validFrom, "account grant activation"), validUntil = engagementTime(r.validUntil, "account grant expiry");
  if (validFrom >= validUntil) throw new Error("Invalid account grant lifetime.");
  const body: Omit<AssessmentAccountGrant, "digest"> = { schemaVersion: "assessment-account-grant-v1" as const, serviceId: ASSESSMENT_ACCOUNT_SERVICE,
    method: ASSESSMENT_ACCOUNT_METHOD, identityId: ASSESSMENT_ACCOUNT_IDENTITY, variant: r.variant, validFrom, validUntil };
  const digest = hashCanonicalValue(body);
  if (r.digest !== undefined && r.digest !== digest) throw new Error("Account grant digest drift.");
  return { ...body, digest };
}

export function parseAccountReadParameters(value: unknown): AccountReadParameters {
  const r = strictRecord(value, ["serviceId", "method", "context", "grantDigest"], "account read parameters");
  if (r.serviceId !== ASSESSMENT_ACCOUNT_SERVICE || r.method !== ASSESSMENT_ACCOUNT_METHOD ||
      (r.context !== "anonymous" && r.context !== "reader")) throw new Error("Unregistered account read.");
  return { serviceId: ASSESSMENT_ACCOUNT_SERVICE, method: ASSESSMENT_ACCOUNT_METHOD, context: r.context,
    grantDigest: engagementHash(r.grantDigest, "account grant") };
}

export function parseAccountReadScope(value: unknown): AccountReadScope {
  const r = strictRecord(value, ["missionId", "engagementId", "engagementDigest", "planDigest", "runId", "actionId"], "account read scope");
  return { missionId: engagementId(r.missionId, "account mission"), engagementId: engagementId(r.engagementId, "account engagement"),
    engagementDigest: engagementHash(r.engagementDigest, "account engagement"), planDigest: engagementHash(r.planDigest, "account plan"),
    runId: engagementId(r.runId, "account run"), actionId: engagementId(r.actionId, "account action") };
}

export function accountReadScopeDigest(scope: AccountReadScope): Sha256Digest {
  return hashCanonicalValue(parseAccountReadScope(scope));
}

/** Scope-specific recoverable key, distinct from the secret, credential value
 * and service-issued token. Used only in the dedicated assessment vault namespace. */
export function accountCredentialReference(scope: AccountReadScope): string {
  return `assessment-account-${accountReadScopeDigest(scope).slice(7)}`;
}

function count(value: unknown): 0 | 1 {
  if (value !== 0 && value !== 1) throw new Error("Invalid account request count.");
  return value;
}
function cleanup(value: unknown): AccountCleanup {
  if (value !== "verified" && value !== "not-required" && value !== "unknown") throw new Error("Invalid account cleanup receipt.");
  return value;
}

export function parseAccountReadEvidence(value: unknown): AccountReadEvidence {
  const r = strictRecord(value, ["schemaVersion", "serviceId", "method", "grantDigest", "scopeDigest", "context", "identityId",
    "sessionRef", "sessionExpiresAt", "outcome", "status", "protectedControlVisible", "requests", "sessionCleanup", "vaultCleanup"], "account read evidence");
  if (r.schemaVersion !== "assessment-account-read-v1" || r.serviceId !== ASSESSMENT_ACCOUNT_SERVICE ||
      r.method !== ASSESSMENT_ACCOUNT_METHOD || (r.context !== "anonymous" && r.context !== "reader") ||
      (r.outcome !== "observed" && r.outcome !== "denied" && r.outcome !== "expired" && r.outcome !== "cancelled" && r.outcome !== "unavailable")) {
    throw new Error("Invalid account read receipt.");
  }
  const identityId = r.context === "reader" ? ASSESSMENT_ACCOUNT_IDENTITY : null;
  if (r.identityId !== identityId) throw new Error("Account receipt identity does not match context.");
  const req = strictRecord(r.requests, ["login", "read", "logout"], "account request counts");
  const requests = { login: count(req.login), read: count(req.read), logout: count(req.logout) };
  const sessionCleanup = cleanup(r.sessionCleanup), vaultCleanup = cleanup(r.vaultCleanup);
  const sessionRef = r.sessionRef === null ? null : typeof r.sessionRef === "string" && /^session-[a-f0-9]{32}$/.test(r.sessionRef) ? r.sessionRef : undefined;
  if (sessionRef === undefined) throw new Error("Invalid nonsecret session reference.");
  const sessionExpiresAt = r.sessionExpiresAt === null ? null : engagementTime(r.sessionExpiresAt, "session expiry");
  if (r.context === "anonymous") {
    if (requests.login || requests.logout || sessionRef !== null || sessionExpiresAt !== null || sessionCleanup !== "not-required" || vaultCleanup !== "not-required") {
      throw new Error("Anonymous acquisition cannot carry reader session state.");
    }
  } else if (requests.login === 0) {
    if (requests.read || requests.logout || sessionRef !== null || sessionExpiresAt !== null || sessionCleanup !== "not-required") {
      throw new Error("Missing reader login dispatch.");
    }
  } else if (sessionRef === null || sessionExpiresAt === null || sessionCleanup === "not-required" || vaultCleanup === "not-required" ||
      (sessionCleanup === "verified" && requests.logout !== 1)) {
    throw new Error("Invalid reader session lifecycle.");
  }
  if (r.outcome === "observed") {
    if (r.status !== 200 || typeof r.protectedControlVisible !== "boolean" || requests.read !== 1 ||
        (r.context === "reader" && (requests.login !== 1 || requests.logout !== 1 || sessionCleanup !== "verified" || vaultCleanup !== "verified"))) {
      throw new Error("Observed account result lacks complete verified lifecycle.");
    }
  } else if (r.status !== null || r.protectedControlVisible !== null) throw new Error("Unsuccessful account result cannot establish an observation.");
  return { schemaVersion: "assessment-account-read-v1", serviceId: ASSESSMENT_ACCOUNT_SERVICE, method: ASSESSMENT_ACCOUNT_METHOD,
    grantDigest: engagementHash(r.grantDigest, "account grant"), scopeDigest: engagementHash(r.scopeDigest, "account scope"),
    context: r.context, identityId, sessionRef, sessionExpiresAt, outcome: r.outcome,
    status: r.outcome === "observed" ? 200 : null,
    protectedControlVisible: r.outcome === "observed" ? r.protectedControlVisible as boolean : null, requests, sessionCleanup, vaultCleanup };
}
