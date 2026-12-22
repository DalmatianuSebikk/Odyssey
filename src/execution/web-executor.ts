import { sha256Digest } from "../contracts/canonical.ts";
import { parseWebAcquisition, WEB_LAB_EXCLUSIONS, WEB_LAB_RESOURCES, WEB_LAB_SERVICE,
  type WebAcquisition, type WebLabResource } from "../contracts/web-assessment.ts";
import { acquireOwnedWebResponse, failedWebReceipt, requireWebLabResource,
  type WebBrokerReceipt, type WebFixtureReply } from "./network-broker.ts";

const JSON_HEADER = ["Content-Type", "application/json"] as const;
const COOKIE = "odyssey-synthetic=fixture; Path=/";

/** Fixed synthetic responses. Independent HTTP header observations come from
 * the wire; these records are never copied directly to an acquisition. */
const FIXTURE_REPLIES: Readonly<Record<string, WebFixtureReply>> = {
  "web-root": { status: 200, headers: [JSON_HEADER, ["X-Content-Type-Options", "nosniff"],
    ["Set-Cookie", COOKIE + "; Secure; HttpOnly"]],
    body: JSON.stringify({ links: ["/config", "/conflict", "/private", "https://example.invalid/outside"] }) },
  "web-config": { status: 200, headers: [JSON_HEADER, ["Set-Cookie", COOKIE]], body: JSON.stringify({ links: [] }) },
  "web-conflict": { status: 200, headers: [JSON_HEADER, ["X-Content-Type-Options", "nosniff"],
    ["Set-Cookie", COOKIE + "; Secure; HttpOnly"], ["Set-Cookie", COOKIE]], body: JSON.stringify({ links: [] }) },
};

function frontier(bodyText: string): Pick<WebAcquisition, "discovered" | "excluded"> | null {
  let value: unknown;
  try { value = JSON.parse(bodyText); } catch { return null; }
  if (!value || Array.isArray(value) || typeof value !== "object" || Object.keys(value).length !== 1 || !("links" in value) ||
    !Array.isArray(value.links) || value.links.length > 8 || value.links.some(link => typeof link !== "string" || link.length > 2048)) return null;
  const discovered = new Set<string>();
  const excluded: WebAcquisition["excluded"][number][] = [];
  const exclusionKeys = new Set<string>();
  for (const link of value.links as string[]) {
    const known = WEB_LAB_RESOURCES.find(resource => resource.path === link);
    if (known) { discovered.add(known.fixtureId); continue; }
    let denied: WebAcquisition["excluded"][number];
    if (WEB_LAB_EXCLUSIONS.some(path => path === link)) denied = { target: link, reason: "excluded-path" };
    else if (/^(?:https?:\/\/|\/\/)/i.test(link)) denied = { target: "external-origin", reason: "outside-scope" };
    else if (link.startsWith("/")) denied = { target: "unregistered-path", reason: "outside-scope" };
    else denied = { target: "invalid-link", reason: "invalid-link" };
    const key = denied.target + "|" + denied.reason;
    if (!exclusionKeys.has(key)) { exclusionKeys.add(key); excluded.push(denied); }
  }
  return { discovered: [...discovered], excluded };
}

/** Convert a bounded trusted-transport receipt into host-normalized evidence.
 * The raw body and all Set-Cookie values stay out of the returned acquisition. */
export function normalizeWebAcquisition(resourceInput: WebLabResource, input: WebBrokerReceipt, port: number,
  requestCount: 0 | 1): WebAcquisition {
  const resource = requireWebLabResource(resourceInput);
  let receipt = input;
  let links: Pick<WebAcquisition, "discovered" | "excluded"> = { discovered: [], excluded: [] };
  if (receipt.outcome === "observed") {
    if (requestCount !== 1 || port === 0 || receipt.status !== 200 || receipt.bodyText === null || receipt.bodyDigest === null || receipt.bodyBytes !== new TextEncoder().encode(receipt.bodyText).length ||
      receipt.bodyDigest !== sha256Digest(receipt.bodyText)) {
      receipt = failedWebReceipt("unavailable");
    } else {
      const parsed = frontier(receipt.bodyText);
      if (!parsed) receipt = failedWebReceipt("unsupported", receipt.status, receipt.bodyBytes);
      else links = parsed;
    }
  }
  return parseWebAcquisition({ schemaVersion: "web-acquisition-v1", serviceId: WEB_LAB_SERVICE,
    resourceId: resource.fixtureId, path: resource.path, operation: resource.capabilityId, outcome: receipt.outcome,
    status: receipt.status, contentType: receipt.contentType, nosniff: receipt.nosniff, cookieSecure: receipt.cookieSecure,
    cookieHttpOnly: receipt.cookieHttpOnly, cookieState: receipt.cookieState, ...links, bodyBytes: receipt.bodyBytes,
    bodyDigest: receipt.bodyDigest, transport: { kind: "owned-loopback-http", address: "127.0.0.1", port, requestCount,
      tls: "not-applicable", dns: "not-used" } });
}

let activeAcquisition = false;

/** The execution path accepts one registered fixture resource and performs
 * one physical request to its own ephemeral loopback service. */
export async function acquireWebFixture(resourceInput: WebLabResource, signal?: AbortSignal, authorized?: () => boolean): Promise<WebAcquisition> {
  const resource = requireWebLabResource(resourceInput);
  const fixture = FIXTURE_REPLIES[resource.fixtureId];
  if (!fixture) throw new Error("No response fixture exists for the registered resource.");
  if (signal?.aborted) return normalizeWebAcquisition(resource, failedWebReceipt("cancelled"), 0, 0);
  // One owned HTTP request at a time per host application process. Concurrent
  // missions get a typed zero-dispatch limit receipt instead of an unbounded queue.
  if (activeAcquisition) return normalizeWebAcquisition(resource, failedWebReceipt("rate-limited"), 0, 0);
  activeAcquisition = true;
  try {
    const acquired = await acquireOwnedWebResponse(resource, fixture, signal, authorized);
    return normalizeWebAcquisition(resource, acquired.receipt, acquired.port, acquired.requestCount);
  } finally { activeAcquisition = false; }
}
