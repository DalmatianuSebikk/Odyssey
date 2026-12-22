import { engagementHash, strictRecord } from "./engagement.ts";
import type { Sha256Digest } from "./types.ts";
import { WEB_LAB_SERVICE, WEB_LAB_RESOURCES, type WebOperation } from "./web-scope.ts";
export * from "./web-scope.ts";
export const WEB_LAB_MAX_BODY_BYTES = 8192;
export const WEB_OUTCOMES = ["observed", "redirect-denied", "rate-limited", "output-limit", "unavailable", "cancelled", "unsupported"] as const;
export type WebOutcome = typeof WEB_OUTCOMES[number];
export type WebCookieState = "absent" | "consistent" | "conflicting" | "unknown";
export interface WebAcquisition {
  readonly schemaVersion: "web-acquisition-v1";
  readonly serviceId: typeof WEB_LAB_SERVICE;
  readonly resourceId: string;
  readonly path: string;
  readonly operation: WebOperation;
  readonly outcome: WebOutcome;
  readonly status: number | null;
  readonly contentType: string | null;
  readonly nosniff: boolean | null;
  readonly cookieSecure: boolean | null;
  readonly cookieHttpOnly: boolean | null;
  readonly cookieState: WebCookieState;
  readonly discovered: readonly string[];
  readonly excluded: readonly { readonly target: string; readonly reason: "excluded-path" | "outside-scope" | "invalid-link" }[];
  readonly bodyBytes: number;
  readonly bodyDigest: Sha256Digest | null;
  readonly transport: { readonly kind: "owned-loopback-http"; readonly address: "127.0.0.1"; readonly port: number; readonly requestCount: 0 | 1; readonly tls: "not-applicable"; readonly dns: "not-used" };
}

/** Validate host-normalized synthetic evidence before consuming its result or frontier. */
export function parseWebAcquisition(value: unknown): WebAcquisition {
  const r = strictRecord(value, ["schemaVersion","serviceId","resourceId","path","operation","outcome","status","contentType","nosniff","cookieSecure","cookieHttpOnly","cookieState","discovered","excluded","bodyBytes","bodyDigest","transport"], "web acquisition");
  const known = WEB_LAB_RESOURCES.find(item => item.fixtureId === r.resourceId && item.path === r.path && item.capabilityId === r.operation);
  const boolOrNull = (v: unknown) => v === null || typeof v === "boolean";
  if (!known || r.schemaVersion !== "web-acquisition-v1" || r.serviceId !== WEB_LAB_SERVICE || !WEB_OUTCOMES.some(x => x === r.outcome) ||
      (r.status !== null && (typeof r.status !== "number" || !Number.isInteger(r.status) || r.status < 100 || r.status > 599)) ||
      (r.contentType !== null && (typeof r.contentType !== "string" || r.contentType.length > 128 || /[\x00-\x1f\x7f]/.test(r.contentType))) ||
      !boolOrNull(r.nosniff) || !boolOrNull(r.cookieSecure) || !boolOrNull(r.cookieHttpOnly) || !["absent","consistent","conflicting","unknown"].includes(String(r.cookieState)) ||
      !Array.isArray(r.discovered) || r.discovered.length > 8 || r.discovered.some(id => !WEB_LAB_RESOURCES.some(item => item.fixtureId === id)) || new Set(r.discovered).size !== r.discovered.length ||
      !Array.isArray(r.excluded) || r.excluded.length > 8 || typeof r.bodyBytes !== "number" || !Number.isSafeInteger(r.bodyBytes) || r.bodyBytes < 0 || r.bodyBytes > WEB_LAB_MAX_BODY_BYTES) throw new Error("Invalid synthetic web acquisition.");
  for (const value of r.excluded) {
    const item = strictRecord(value,["target","reason"],"excluded link");
    if (typeof item.target !== "string" || item.target.length > 96 || /[\x00-\x1f\x7f]/.test(item.target) || !["excluded-path","outside-scope","invalid-link"].includes(String(item.reason))) throw new Error("Invalid excluded link.");
  }
  if (r.bodyDigest !== null) engagementHash(r.bodyDigest,"web body hash");
  const t = strictRecord(r.transport,["kind","address","port","requestCount","tls","dns"],"web transport receipt");
  if (t.kind !== "owned-loopback-http" || t.address !== "127.0.0.1" || typeof t.port !== "number" || !Number.isInteger(t.port) || t.port < 0 || t.port > 65535 ||
      (t.requestCount !== 0 && t.requestCount !== 1) || t.tls !== "not-applicable" || t.dns !== "not-used" ||
      (r.outcome === "observed" && (r.status !== 200 || t.requestCount !== 1 || r.bodyDigest === null || t.port === 0 || r.cookieState === "unknown")) ||
      (r.outcome !== "observed" && (r.discovered.length !== 0 || r.nosniff !== null || r.cookieSecure !== null || r.cookieHttpOnly !== null || r.cookieState !== "unknown"))) throw new Error("Invalid web transport receipt or outcome.");
  return r as unknown as WebAcquisition;
}
