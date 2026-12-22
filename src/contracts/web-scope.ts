import { hashCanonicalValue } from "./canonical.ts";
import type { Sha256Digest } from "./types.ts";

export const WEB_LAB_SERVICE = "odyssey-web-laboratory-v1";
export const WEB_OPERATIONS = ["web.fetch", "web.crawl", "web.inspect"] as const;
export type WebOperation = typeof WEB_OPERATIONS[number];
export interface WebLabResource {
  readonly fixtureId: string;
  readonly path: string;
  readonly capabilityId: WebOperation;
  readonly contentHash: Sha256Digest;
}
const resource = (fixtureId: string, path: string, capabilityId: WebOperation): WebLabResource => ({
  fixtureId, path, capabilityId, contentHash: hashCanonicalValue({ serviceId: WEB_LAB_SERVICE, fixtureId, path, capabilityId }),
});
export const WEB_LAB_RESOURCES = [resource("web-root", "/", "web.fetch"), resource("web-config", "/config", "web.crawl"), resource("web-conflict", "/conflict", "web.inspect")] as const;
export const WEB_LAB_EXCLUSIONS = ["/private"] as const;
export function isWebOperation(value: unknown): value is WebOperation { return WEB_OPERATIONS.some(operation => operation === value); }
export function resolveWebResource(fixtureId: string, digest: string, operation?: WebOperation): WebLabResource | undefined {
  return WEB_LAB_RESOURCES.find(r => r.fixtureId === fixtureId && r.contentHash === digest && (operation === undefined || r.capabilityId === operation));
}
