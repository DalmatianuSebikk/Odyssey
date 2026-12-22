import type { Database } from "bun:sqlite";
import { deriveStableId, hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { engagementHash } from "../contracts/engagement.ts";
import type { OfflineControlOutcome } from "../contracts/offline-control-evidence.ts";
import type { Sha256Digest } from "../contracts/types.ts";
import type { OfflineModelRouteReceipt } from "../chandra/offline-model-route.ts";
import { buildOfflineControlLocalBody, prepareOfflineControlModelRequest, replayOfflineControlParticipant, OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST,
  type OfflineControlModelRequest, type OfflineControlParticipantPins, type OfflineControlParticipantResult, type OfflineControlProjection, type OfflineControlRole } from "../harness/offline-control-cognition.ts";
import { strictJson } from "../extensions/defensive-import.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS offline_model_runs (
  session_id TEXT PRIMARY KEY, qualification_id TEXT NOT NULL REFERENCES offline_assessment_admissions(qualification_id),
  result_digest TEXT NOT NULL, route_digest TEXT NOT NULL, basis_digest TEXT NOT NULL,
  reserved_at TEXT NOT NULL, lease_until TEXT NOT NULL, status TEXT NOT NULL, receipt_digest TEXT, payload TEXT
);
CREATE TABLE IF NOT EXISTS offline_model_physical_calls (
  call_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES offline_model_runs(session_id),
  role TEXT NOT NULL, attempt INTEGER NOT NULL, operation TEXT NOT NULL, request_digest TEXT NOT NULL, body_digest TEXT NOT NULL,
  reserved_at TEXT NOT NULL, completed_at TEXT, status TEXT NOT NULL, identity_verified INTEGER,
  envelope_digest TEXT, response_digest TEXT, verdict_digest TEXT, UNIQUE(session_id,role,attempt,operation)
);`;

export interface OfflineModelBasis {
  readonly resultDigest: Sha256Digest;
  readonly projection: OfflineControlProjection;
  readonly sourceDigest: Sha256Digest;
  readonly contexts: Readonly<Record<OfflineControlRole, Sha256Digest>>;
  readonly outcome: OfflineControlOutcome;
  readonly route: OfflineModelRouteReceipt;
}
export interface OfflineModelOperation { qualificationId: string; admissionDigest: string; operator: string; resultDigest: string }
type PhysicalOperation = "inventory" | "inference";
type RunRow = { session_id: string; qualification_id: string; result_digest: Sha256Digest; route_digest: Sha256Digest; basis_digest: Sha256Digest; reserved_at: string; lease_until: string; status: "reserved" | "verified" | "abstained" | "interrupted"; receipt_digest: Sha256Digest | null; payload: string | null };
export type OfflineModelPhysicalCall = { call_id: string; session_id: string; role: OfflineControlRole; attempt: number; operation: PhysicalOperation; request_digest: Sha256Digest; body_digest: Sha256Digest; reserved_at: string; completed_at: string | null; status: "reserved" | "completed" | "failed" | "uncertain"; identity_verified: number | null; envelope_digest: Sha256Digest | null; response_digest: Sha256Digest | null; verdict_digest: Sha256Digest | null };
export type OfflineModelPhysicalCompletion = { status: "completed" | "failed" | "uncertain"; identityVerified: boolean; envelopeDigest: Sha256Digest | null; responseDigest: Sha256Digest | null; verdictDigest: Sha256Digest | null };
export interface OfflineModelRunReceipt {
  readonly schemaVersion: "offline-model-run-receipt-v1"; readonly qualificationId: string; readonly sessionId: string; readonly resultDigest: Sha256Digest; readonly routeDigest: Sha256Digest; readonly basisDigest: Sha256Digest;
  readonly protocolDigest: Sha256Digest; readonly status: "verified" | "abstained"; readonly participants: readonly OfflineControlParticipantResult[];
  readonly callDigests: readonly Sha256Digest[]; readonly physicalRequests: number; readonly completedAt: string; readonly digest: Sha256Digest;
}
const basisDigest = (basis: OfflineModelBasis) => hashCanonicalValue({ ...basis, protocolDigest: OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST });
export const offlineModelParticipantPins = (basis: OfflineModelBasis, role: OfflineControlRole): OfflineControlParticipantPins => ({ role, projection: basis.projection, sourceDigest: basis.sourceDigest, contextDigest: basis.contexts[role], model: { name: basis.route.model, digest: basis.route.modelDigest } });

export class OfflineModelExecutionLedger {
  constructor(private readonly db: Database, private readonly resolve: (operation: OfflineModelOperation, now: string) => OfflineModelBasis) {
    db.transaction(() => db.exec(SCHEMA)).immediate();
  }
  private runs(id: string): RunRow[] { return this.db.query<RunRow>("SELECT * FROM offline_model_runs WHERE qualification_id=? ORDER BY rowid").all(id); }
  private calls(sessionId: string): OfflineModelPhysicalCall[] { return this.db.query<OfflineModelPhysicalCall>("SELECT * FROM offline_model_physical_calls WHERE session_id=? ORDER BY rowid").all(sessionId); }
  private active(operation: OfflineModelOperation, sessionId: string, now: string) {
    const basis = this.resolve(operation, now), run = this.runs(operation.qualificationId).find(row => row.session_id === sessionId);
    if (!run || run.status !== "reserved" || now >= run.lease_until || run.route_digest !== basis.route.digest || run.result_digest !== basis.resultDigest || run.basis_digest !== basisDigest(basis)) throw new Error("Offline model session is inactive or its input changed.");
    return { basis, run };
  }
  private unresolved(id: string): boolean { return this.runs(id).some(run => run.status === "reserved" || this.calls(run.session_id).some(call => call.status === "reserved" || call.status === "uncertain")); }
  begin(operation: OfflineModelOperation, clock: () => string) {
    return this.db.transaction(() => {
      const now = clock(), basis = this.resolve(operation, now), runs = this.runs(operation.qualificationId);
      if (this.db.query("SELECT 1 FROM offline_autonomous_assessments WHERE qualification_id=? AND result_digest=?").get(operation.qualificationId, basis.resultDigest))
        throw new Error("Model verification already sealed. Replay the autonomous assessment or use a fresh scope.");
      if (this.unresolved(operation.qualificationId)) throw new Error("An offline model session or physical outcome is unresolved; independent recovery review is required.");
      if (runs.length >= 3 || runs.flatMap(row => this.calls(row.session_id)).length + 4 > basis.route.maxPhysicalRequests) throw new Error("Offline model route request budget exhausted.");
      const sessionId = deriveStableId("offline-model", [operation.qualificationId, basis.resultDigest, basis.route.digest, runs.length + 1]);
      const leaseUntil = new Date(Math.min(Date.parse(now) + 15 * 60_000, Date.parse(basis.route.validUntil))).toISOString();
      this.db.run("INSERT INTO offline_model_runs VALUES(?,?,?,?,?,?,?,'reserved',NULL,NULL)", sessionId, operation.qualificationId, basis.resultDigest, basis.route.digest, basisDigest(basis), now, leaseUntil);
      return { sessionId, basis };
    }).immediate();
  }
  reserve(operation: OfflineModelOperation, sessionId: string, request: OfflineControlModelRequest, kind: PhysicalOperation, clock: () => string): OfflineModelPhysicalCall {
    return this.db.transaction(() => {
      if (kind !== "inventory" && kind !== "inference") throw new Error("Unsupported physical offline model operation.");
      const now = clock(), { basis } = this.active(operation, sessionId, now), calls = this.calls(sessionId);
      const expected = prepareOfflineControlModelRequest(offlineModelParticipantPins(basis, request.role), request.attempt, request.correction);
      if (expected.requestDigest !== request.requestDigest || expected.bodyDigest !== request.bodyDigest || sha256Digest(buildOfflineControlLocalBody(request)) !== request.bodyDigest) throw new Error("Offline model request is outside the pinned numeric projection.");
      if (calls.some(call => call.status === "reserved" || call.status === "uncertain") || this.runs(operation.qualificationId).flatMap(run => this.calls(run.session_id)).length >= basis.route.maxPhysicalRequests) throw new Error("Offline model physical request allowance unavailable.");
      const sameRole = calls.filter(call => call.role === request.role), previous = sameRole.filter(call => call.attempt === request.attempt);
      if (kind === "inventory") {
        if (previous.length || request.attempt > 1 && !sameRole.some(call => call.attempt === request.attempt - 1 && call.operation === "inference" && call.status === "completed")) throw new Error("Offline model inventory sequence mismatch.");
      } else if (previous.length !== 1 || previous[0]!.operation !== "inventory" || previous[0]!.status !== "completed" || previous[0]!.identity_verified !== 1 || previous[0]!.request_digest !== request.requestDigest || previous[0]!.body_digest !== request.bodyDigest) throw new Error("Exact current installed model inventory proof is required before inference.");
      const callId = deriveStableId("offline-call", [sessionId, request.role, request.attempt, kind]);
      this.db.run("INSERT INTO offline_model_physical_calls VALUES(?,?,?,?,?,?,?,?,NULL,'reserved',NULL,NULL,NULL,NULL)", callId, sessionId, request.role, request.attempt, kind, request.requestDigest, request.bodyDigest, now);
      return this.calls(sessionId).find(call => call.call_id === callId)!;
    }).immediate();
  }
  dispatchAllowed(operation: OfflineModelOperation, sessionId: string, callId: string, now: string): boolean {
    try { this.active(operation, sessionId, now); return this.calls(sessionId).some(call => call.call_id === callId && call.status === "reserved"); } catch { return false; }
  }
  complete(sessionId: string, callId: string, completion: OfflineModelPhysicalCompletion, clock: () => string) {
    return this.db.transaction(() => {
      if (!["completed", "failed", "uncertain"].includes(completion.status)) throw new Error("Unsupported physical offline model completion.");
      const call = this.calls(sessionId).find(item => item.call_id === callId);
      if (!call || call.status !== "reserved") throw new Error("Offline physical model reservation is no longer active.");
      for (const digest of [completion.envelopeDigest, completion.responseDigest, completion.verdictDigest]) if (digest !== null) engagementHash(digest, "physical model response pin");
      if (completion.status === "completed" && !completion.envelopeDigest || completion.identityVerified && (call.operation !== "inventory" || completion.status !== "completed") || call.operation === "inventory" && (completion.responseDigest || completion.verdictDigest)) throw new Error("Invalid physical model completion proof.");
      this.db.run("UPDATE offline_model_physical_calls SET completed_at=?,status=?,identity_verified=?,envelope_digest=?,response_digest=?,verdict_digest=? WHERE call_id=?", clock(), completion.status, completion.identityVerified ? 1 : 0, completion.envelopeDigest, completion.responseDigest, completion.verdictDigest, callId);
    }).immediate();
  }
  private verifyParticipants(participants: readonly unknown[], basis: OfflineModelBasis, calls: readonly OfflineModelPhysicalCall[]) {
    if (participants.length !== 2) throw new Error("Independent HAL and SAL receipts required.");
    const records = (["hal", "sal"] as const).map((role, index) => replayOfflineControlParticipant(participants[index], offlineModelParticipantPins(basis, role)));
    for (const record of records) for (const attempt of record.attempts) {
      const physical = calls.filter(call => call.role === record.role && call.attempt === attempt.attempt);
      if (physical.some(call => call.request_digest !== attempt.requestDigest || call.body_digest !== attempt.bodyDigest)) throw new Error("Physical model request digest mismatch.");
      const inference = physical.find(call => call.operation === "inference");
      if (attempt.status === "verified" || attempt.status === "rejected") {
        if (!inference || inference.status !== "completed" || inference.envelope_digest !== attempt.envelopeDigest || inference.response_digest !== attempt.responseDigest ||
            !physical.some(call => call.operation === "inventory" && call.identity_verified === 1) || inference.verdict_digest !== hashCanonicalValue({ interpretation: attempt.interpretation, issueCodes: attempt.issueCodes })) throw new Error("Model interpretation lacks matching physical response and verdict evidence.");
      }
    }
    if (calls.some(call => !records.some(record => record.role === call.role && record.attempts.some(attempt => attempt.attempt === call.attempt)))) throw new Error("Unaccounted model physical request.");
    return records;
  }
  finish(operation: OfflineModelOperation, sessionId: string, participants: readonly unknown[], clock: () => string): OfflineModelRunReceipt {
    return this.db.transaction(() => {
      const now = clock(), { basis, run } = this.active(operation, sessionId, now), calls = this.calls(sessionId);
      if (calls.some(call => call.status === "reserved")) throw new Error("Model physical request remains unresolved.");
      const records = this.verifyParticipants(participants, basis, calls);
      const verified = records.every(record => record.status === "verified" && record.interpretation?.conclusion === basis.outcome) && calls.every(call => call.status === "completed");
      const body: Omit<OfflineModelRunReceipt, "digest"> = { schemaVersion: "offline-model-run-receipt-v1", qualificationId: operation.qualificationId, sessionId,
        resultDigest: basis.resultDigest, routeDigest: basis.route.digest, basisDigest: run.basis_digest, protocolDigest: OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST,
        status: verified ? "verified" : "abstained", participants: records, callDigests: calls.map(hashCanonicalValue), physicalRequests: calls.length, completedAt: now };
      const receipt = { ...body, digest: hashCanonicalValue(body) };
      this.db.run("UPDATE offline_model_runs SET status=?,receipt_digest=?,payload=? WHERE session_id=?", receipt.status, receipt.digest, JSON.stringify(receipt), sessionId);
      return receipt;
    }).immediate();
  }
  interrupt(sessionId: string, clock: () => string): void {
    this.db.transaction(() => {
      this.db.run("UPDATE offline_model_physical_calls SET status='uncertain',completed_at=? WHERE session_id=? AND status='reserved'", clock(), sessionId);
      this.db.run("UPDATE offline_model_runs SET status='interrupted' WHERE session_id=? AND status='reserved'", sessionId);
    }).immediate();
  }
  recover(id: string, sessionId: string, clock: () => string) {
    return this.db.transaction(() => {
      const now = clock(), run = this.runs(id).find(row => row.session_id === sessionId);
      if (!run || run.status !== "reserved" || now < run.lease_until) throw new Error("An exact expired reserved model session is required for recovery.");
      this.db.run("UPDATE offline_model_physical_calls SET status='uncertain',completed_at=? WHERE session_id=? AND status='reserved'", now, sessionId);
      this.db.run("UPDATE offline_model_runs SET status='interrupted' WHERE session_id=? AND status='reserved'", sessionId);
      return { qualificationId: id, sessionId, status: "interrupted" as const, recoveredAt: now, physicalOutcomeUnresolved: this.calls(sessionId).some(call => call.status === "uncertain") };
    }).immediate();
  }
    proof(operation: OfflineModelOperation, now: string): OfflineModelRunReceipt | null {
    const basis = this.resolve(operation, now), run = this.runs(operation.qualificationId).filter(row => row.result_digest === basis.resultDigest && row.route_digest === basis.route.digest).at(-1);
    if (!run || run.status !== "verified" || !run.payload || this.unresolved(operation.qualificationId)) return null;
    const receipt = strictJson(run.payload) as OfflineModelRunReceipt;
    const { digest, ...body } = receipt, calls = this.calls(run.session_id);
    if (digest !== run.receipt_digest || hashCanonicalValue(body) !== digest || receipt.status !== "verified" || receipt.qualificationId !== operation.qualificationId || receipt.sessionId !== run.session_id || receipt.resultDigest !== basis.resultDigest || receipt.routeDigest !== basis.route.digest || receipt.basisDigest !== basisDigest(basis) || receipt.protocolDigest !== OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST || receipt.physicalRequests !== calls.length || hashCanonicalValue(receipt.callDigests) !== hashCanonicalValue(calls.map(hashCanonicalValue)) || calls.some(call => call.status !== "completed")) throw new Error("Offline model qualification receipt integrity mismatch.");
    if (this.verifyParticipants(receipt.participants, basis, calls).some(record => record.status !== "verified" || record.interpretation?.conclusion !== basis.outcome)) throw new Error("Offline model qualification verdict mismatch.");
    return receipt;
  }
  status(id: string) {
    const runs = this.runs(id);
    return { unresolved: this.unresolved(id), physicalRequests: runs.flatMap(run => this.calls(run.session_id)).length,
      runs: runs.map(({ payload: _payload, ...metadata }) => ({ ...metadata, calls: this.calls(metadata.session_id) })) };
  }
  purge(id: string): void { this.db.run("UPDATE offline_model_runs SET payload=NULL WHERE qualification_id=?", id); }
}
