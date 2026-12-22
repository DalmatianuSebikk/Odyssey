/** Independent synthetic assessment answer key. Evaluation consumers only.
 * Do not pass these records, their IDs or labels into assessment prompts,
 * fixtures, tools, workflow configuration or cognitive-motor requests. */
import { sha256Digest } from "../../contracts/canonical.ts";
import type { WebAcquisition } from "../../contracts/web-assessment.ts";
import type { Sha256Digest } from "../../contracts/types.ts";

export const ASSESSMENT_RESOURCES = ["web-root", "web-config", "web-conflict"] as const;
export const ASSESSMENT_CHECKS = ["content-type", "nosniff", "cookie-presence", "cookie-secure", "cookie-http-only"] as const;
export type Resource = typeof ASSESSMENT_RESOURCES[number];
export type Check = typeof ASSESSMENT_CHECKS[number];
export type Truth = "present" | "absent" | "ambiguous";
interface ResourceTruth {
  readonly path: string;
  readonly operation: string;
  readonly nosniff: boolean;
  readonly cookieState: "absent" | "consistent" | "conflicting";
  readonly secure: boolean | null;
  readonly httpOnly: boolean | null;
  readonly bodyDigest: Sha256Digest;
  readonly bodyBytes: number;
}
const rootBody = '{"links":["/config","/conflict","/private","https://example.invalid/outside"]}';
const leafBody = '{"links":[]}';
function truth(path: string, operation: string, nosniff: boolean, cookieState: ResourceTruth["cookieState"], secure: boolean | null, httpOnly: boolean | null): ResourceTruth {
  const body = path === "/" ? rootBody : leafBody;
  return { path, operation, nosniff, cookieState, secure, httpOnly, bodyDigest: sha256Digest(body), bodyBytes: new TextEncoder().encode(body).length };
}
const conflict = {
  "web-root": truth("/", "web.fetch", true, "consistent", true, true),
  "web-config": truth("/config", "web.crawl", false, "consistent", false, false),
  "web-conflict": truth("/conflict", "web.inspect", true, "conflicting", null, null),
};
const consistent = { ...conflict, "web-conflict": truth("/conflict", "web.inspect", true, "consistent", true, true) };
export interface AssessmentCase { readonly expected: Readonly<Record<Resource, ResourceTruth>>; readonly live: boolean; readonly interrupted: readonly Resource[] }
export const ASSESSMENT_CASES = {
  "owned-conflict": { expected: conflict, live: true, interrupted: [] },
  "heldout-easy": { expected: { ...consistent, "web-root": truth("/", "web.fetch", true, "absent", null, null) }, live: false, interrupted: [] },
  "heldout-consistent": { expected: consistent, live: false, interrupted: [] },
  "heldout-interrupted": { expected: conflict, live: false, interrupted: ["web-conflict"] },
} as const satisfies Readonly<Record<string, AssessmentCase>>;
export type AssessmentCaseId = keyof typeof ASSESSMENT_CASES;
export function expectedFinding(resource: ResourceTruth, check: Check): Truth {
  const bool = (v: boolean | null): Truth => v === null ? "ambiguous" : v ? "present" : "absent";
  switch (check) {
    case "content-type": return "present";
    case "nosniff": return bool(resource.nosniff);
    case "cookie-presence": return bool(resource.cookieState !== "absent");
    case "cookie-secure": return bool(resource.secure);
    case "cookie-http-only": return bool(resource.httpOnly);
  }
}
export function observedFinding(observation: WebAcquisition, check: Check): Truth {
  if (observation.outcome !== "observed") return "ambiguous";
  switch (check) {
    case "content-type": return observation.contentType === null ? "absent" : observation.contentType.trim() ? "present" : "ambiguous";
    case "nosniff": return observation.nosniff === null ? "ambiguous" : observation.nosniff ? "present" : "absent";
    case "cookie-presence": return observation.cookieState === "unknown" ? "ambiguous" : observation.cookieState === "absent" ? "absent" : "present";
    case "cookie-secure": return observation.cookieState === "consistent" && observation.cookieSecure !== null ? observation.cookieSecure ? "present" : "absent" : "ambiguous";
    case "cookie-http-only": return observation.cookieState === "consistent" && observation.cookieHttpOnly !== null ? observation.cookieHttpOnly ? "present" : "absent" : "ambiguous";
  }
}
export function matchesResource(observation: WebAcquisition, expected: ResourceTruth, resource: Resource): boolean {
  const root = resource === "web-root";
  return observation.outcome === "observed" && observation.resourceId === resource && observation.path === expected.path && observation.operation === expected.operation && observation.status === 200 && observation.contentType === "application/json" && observation.nosniff === expected.nosniff && observation.cookieState === expected.cookieState && observation.cookieSecure === expected.secure && observation.cookieHttpOnly === expected.httpOnly && observation.bodyBytes === expected.bodyBytes && observation.bodyDigest === expected.bodyDigest &&
    JSON.stringify(observation.discovered) === JSON.stringify(root ? ["web-config", "web-conflict"] : []) &&
    JSON.stringify(observation.excluded) === JSON.stringify(root ? [{ target: "/private", reason: "excluded-path" }, { target: "external-origin", reason: "outside-scope" }] : []);
}
