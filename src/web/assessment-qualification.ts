import { attestAssessmentQualification, previewAssessmentQualification } from "../chandra/assessment-qualification.ts";
import { engagementHash, engagementId, strictRecord } from "../contracts/engagement.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import type { AssessmentQualificationLedger } from "../monolith/assessment-qualification.ts";
import type { WebRequest } from "./api.ts";

type Reply = { status: number; body: Record<string, unknown> };
const ok = (result: unknown): Reply => ({ status: 200, body: { ok: true, result } });
const fail = (status: number, code: string, error: string): Reply => ({ status, body: { ok: false, code, error } });
const MAX_REQUEST_BYTES = 72 * 1024;

/** This planning route follows the common workstation session check. It has no
 * execution service, provider runtime, mission creation or filesystem access. */
export function assessmentQualificationRequest(request: WebRequest, ledger: Pick<AssessmentQualificationLedger, "record" | "status" | "revoke">,
  clock: () => string = () => new Date().toISOString()): Reply {
  const host = (request.headers.host ?? "").trim().toLowerCase();
  const origin = (request.headers.origin ?? "").trim();
  if ((request.method === "POST" || origin !== "") && origin !== `http://${host}`) {
    return fail(403, "cross-origin-denied", "Qualification requests require the local workstation origin.");
  }
  if (request.method !== "GET" && request.method !== "POST") return fail(405, "method-not-allowed", "Choose a qualification planning action.");
  let invoke: () => unknown;
  try {
    if (request.method === "GET") {
      const query = strictRecord(request.query, ["qualificationId"], "qualification query");
      const id = engagementId(query.qualificationId, "qualification ID");
      invoke = () => ledger.status(id, clock());
    } else {
      if ((request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() !== "application/json") {
        return fail(403, "json-required", "Qualification planning requests require JSON.");
      }
      if (Object.keys(request.query).length || request.body === null || new TextEncoder().encode(request.body).length > MAX_REQUEST_BYTES) {
        throw new Error("Invalid qualification request.");
      }
      const input = strictJson(request.body);
      const root = strictRecord(input, ["action", "scope", "scopeDigest", "operator", "confirm", "qualificationId", "receiptDigest"], "qualification request");
      if (root.action === "preview") {
        strictRecord(input, ["action", "scope"], "qualification preview");
        return ok(previewAssessmentQualification(root.scope, clock()));
      }
      if (root.action === "record") {
        strictRecord(input, ["action", "scope", "scopeDigest", "operator", "confirm"], "qualification record");
        // Validate the request before persistence. The ledger rechecks the digest,
        // operator, confirmation and current time under its immediate transaction.
        attestAssessmentQualification(root.scope, root.scopeDigest, root.operator, root.confirm === true, clock());
        invoke = () => ledger.record(root.scope, root.scopeDigest, root.operator, root.confirm === true, clock);
      } else if (root.action === "revoke") {
        strictRecord(input, ["action", "qualificationId", "receiptDigest", "operator", "confirm"], "qualification revocation");
        const id = engagementId(root.qualificationId, "qualification ID");
        const digest = engagementHash(root.receiptDigest, "receipt digest");
        const operator = engagementId(root.operator, "revoking operator");
        if (root.confirm !== true) throw new Error("Explicit revocation confirmation required.");
        invoke = () => ledger.revoke(id, digest, operator, clock);
      } else throw new Error("Unsupported qualification planning action.");
    }
  } catch {
    return fail(400, "invalid-qualification-request", "Use the exact qualification metadata schema, valid scope window, reviewed digest and matching operator. Confirm recording or revocation explicitly.");
  }
  try {
    return ok(invoke());
  } catch {
    return fail(409, "qualification-operation-unconfirmed", "The qualification record could not be confirmed. Check the ID, exact receipt, scope status and operator.");
  }
}
