import { DEFAULT_FIELD_DEPTH, FIELD_WEB_DEPTHS, FIELD_WEB_MAX_ORIGINS, type FieldDepth } from "../contracts/field-web.ts";
import type { StartFieldInput } from "../harness/engagement-desk.ts";
import type { WebRequest } from "./api.ts";

type Reply = { status: number; body: Record<string, unknown> };
const failure = (status: number, code: string, error: string): Reply => ({ status, body: { ok: false, code, error } });
const invalid = (error: string): Reply => failure(400, "invalid-field-start", error);

/** `POST /api/field/start` with `{ origins, depth }`. The operator naming the origins is the authorization (ADR 0086):
 * there is no proposal, authorization text or confirmation step. Called after the common host and session boundary. */
export async function fieldStartRequest(request: WebRequest, start: ((input: StartFieldInput) => Promise<unknown>) | undefined,
  busy: boolean): Promise<Reply> {
  const host = (request.headers.host ?? "").trim().toLowerCase();
  if ((request.headers.origin ?? "").trim() !== `http://${host}`) return failure(403, "cross-origin-denied", "A field survey starts only from the local workstation origin.");
  if (request.method !== "POST") return failure(405, "method-not-allowed", "Choose a supported action.");
  if (Object.keys(request.query ?? {}).length) return invalid("Send the origins and depth in the request body.");
  if ((request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() !== "application/json" || request.body === null) return failure(403, "json-required", "A field survey starts with a JSON request.");
  let value: unknown;
  try { value = JSON.parse(request.body); } catch { return invalid("Invalid field survey request."); }
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => key !== "origins" && key !== "depth")) return invalid("Send the origins to survey and an optional depth.");
  const body = value as Record<string, unknown>;
  // A single pasted origin, a comma separated line or a list all name the survey's scope.
  const origins = typeof body.origins === "string" ? [body.origins] : body.origins;
  if (!Array.isArray(origins) || origins.length < 1 || origins.length > FIELD_WEB_MAX_ORIGINS || !origins.every(item => typeof item === "string")) return invalid("Name one to four origins to survey.");
  const depth = body.depth ?? DEFAULT_FIELD_DEPTH;
  if (!FIELD_WEB_DEPTHS.includes(depth as FieldDepth)) return invalid("Choose a read-only, active or full survey depth.");
  if (!start) return failure(503, "field-unavailable", "Field surveys are unavailable in this workstation.");
  if (busy) return failure(409, "generating", "Wait for the current model response or workflow to finish.");
  try {
    return { status: 200, body: { ok: true, result: await start({ origins: origins as string[], depth: depth as FieldDepth }) } };
  } catch (error) {
    return failure(409, "field-start-failed", error instanceof Error ? error.message : "The survey could not start.");
  }
}
