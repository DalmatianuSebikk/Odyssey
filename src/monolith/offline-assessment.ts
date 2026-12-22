import type { Database } from "bun:sqlite";
import { OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST } from "../harness/offline-control-cognition.ts";
import { OfflineModelExecutionLedger, type OfflineModelOperation } from "./offline-model-execution.ts";
import { prepareOfflineModelReview, offlineModelRouteCurrent, type OfflineModelRouteReceipt } from "../chandra/offline-model-route.ts";
import { assertOfflineOperation, prepareOfflineAdmission, type OfflineAdmission } from "../chandra/offline-assessment.ts";
import { hashCanonicalValue, deriveStableId, sha256Digest } from "../contracts/canonical.ts";
import { engagementHash, engagementId, engagementTime, strictRecord } from "../contracts/engagement.ts";
import { controlCoverageOutcome, type OfflineControlOutcome } from "../contracts/offline-control-evidence.ts";
import type { Sha256Digest } from "../contracts/types.ts";
import { assessOfflineControl, type ControlEvidenceProjection } from "../discovery/offline-control-assessment.ts";
import { acquireOfflineControlLab, prepareOfflineControlLab, type OfflineControlLabReceipt } from "../execution/offline-control-lab.ts";
import { readExactOfflineFile, readOfflineControlBytes, readOfflineControlEvidence } from "../execution/offline-evidence.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import { OFFLINE_CONTROL_TOOL_DEFINITIONS, OFFLINE_CONTROL_TOOL_DEFINITION_DIGESTS, parseOfflineControlToolManifest, verifyOfflineControlToolOutput, type OfflineControlToolKind, type OfflineControlToolManifest } from "../execution/offline-control-tools.ts";
import { OFFLINE_CONTROL_TOOL_DIGEST, OFFLINE_CONTROL_WORKER_SOURCE_DIGEST, verifyOfflineWorkerOutput, type OfflineWorkerInput } from "../execution/offline-control-worker.ts";
import { requireReviewedToolWorker } from "../execution/tool-registry.ts";
import type { PythonWorker, PythonWorkerResult } from "../execution/python-worker.ts";
import type { AssessmentQualificationLedger, AssessmentQualificationStatus } from "./assessment-qualification.ts";

// Real-evidence derived data lives in an isolated ledger. Generic mission/chat,
// provider and tool routes do not see its tables or treat its records as grants.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS offline_assessment_admissions (
  qualification_id TEXT PRIMARY KEY REFERENCES assessment_qualification_receipts(qualification_id),
  digest TEXT NOT NULL UNIQUE, payload TEXT NOT NULL, purged_at TEXT
);
CREATE TABLE IF NOT EXISTS offline_assessment_reads (
  attempt_id TEXT PRIMARY KEY, qualification_id TEXT NOT NULL REFERENCES offline_assessment_admissions(qualification_id),
  artifact_id TEXT NOT NULL, reserved_at TEXT NOT NULL, lease_until TEXT NOT NULL, charged_bytes INTEGER NOT NULL,
  status TEXT NOT NULL, source_digest TEXT, evidence_digest TEXT, receipt_digest TEXT, payload TEXT
);
CREATE INDEX IF NOT EXISTS offline_assessment_reads_scope ON offline_assessment_reads(qualification_id,artifact_id);
CREATE TABLE IF NOT EXISTS offline_assessment_model_routes (
  qualification_id TEXT PRIMARY KEY REFERENCES offline_assessment_admissions(qualification_id), digest TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS offline_assessment_lab_receipts (
  attempt_id TEXT PRIMARY KEY REFERENCES offline_assessment_reads(attempt_id), digest TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS offline_assessment_forecasts (
  qualification_id TEXT PRIMARY KEY REFERENCES offline_assessment_admissions(qualification_id), digest TEXT NOT NULL, payload TEXT
);
CREATE TABLE IF NOT EXISTS offline_assessment_results (
  qualification_id TEXT NOT NULL REFERENCES offline_assessment_admissions(qualification_id), digest TEXT NOT NULL,
  input_digest TEXT NOT NULL, payload TEXT, PRIMARY KEY(qualification_id,digest), UNIQUE(qualification_id,input_digest)
);
CREATE TABLE IF NOT EXISTS offline_autonomous_assessments (
  qualification_id TEXT NOT NULL REFERENCES offline_assessment_admissions(qualification_id), result_digest TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT,
  PRIMARY KEY(qualification_id,result_digest)
);
CREATE TABLE IF NOT EXISTS offline_assessment_reports (
  qualification_id TEXT NOT NULL REFERENCES offline_assessment_admissions(qualification_id), digest TEXT NOT NULL,
  result_digest TEXT NOT NULL, payload TEXT, PRIMARY KEY(qualification_id,digest), UNIQUE(qualification_id,result_digest)
);
-- A second explicit review may attach a later autonomous proof. The first edition stays immutable.
CREATE TABLE IF NOT EXISTS offline_assessment_linked_reports (
  qualification_id TEXT NOT NULL, digest TEXT NOT NULL, result_digest TEXT NOT NULL, payload TEXT,
  PRIMARY KEY(qualification_id,digest), UNIQUE(qualification_id,result_digest),
  FOREIGN KEY(qualification_id,result_digest) REFERENCES offline_assessment_reports(qualification_id,result_digest)
);
CREATE TABLE IF NOT EXISTS offline_assessment_critiques (
  qualification_id TEXT NOT NULL REFERENCES offline_assessment_admissions(qualification_id), digest TEXT NOT NULL,
  result_digest TEXT NOT NULL, payload TEXT, PRIMARY KEY(qualification_id,digest)
);
CREATE TABLE IF NOT EXISTS offline_assessment_retests (
  qualification_id TEXT PRIMARY KEY REFERENCES offline_assessment_admissions(qualification_id), digest TEXT NOT NULL, payload TEXT
);
CREATE TABLE IF NOT EXISTS offline_assessment_workers (
  job_id TEXT PRIMARY KEY, qualification_id TEXT NOT NULL REFERENCES offline_assessment_admissions(qualification_id),
  result_digest TEXT NOT NULL, image_id TEXT NOT NULL, environment_digest TEXT NOT NULL, manifest_digest TEXT NOT NULL,
  input_digest TEXT NOT NULL, reserved_at TEXT NOT NULL, lease_until TEXT NOT NULL, status TEXT NOT NULL, cleanup_verified INTEGER,
  receipt_digest TEXT, payload TEXT
);
CREATE TABLE IF NOT EXISTS offline_assessment_tool_bindings (
  job_id TEXT PRIMARY KEY REFERENCES offline_assessment_workers(job_id), digest TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS offline_assessment_tool_routes (
  qualification_id TEXT NOT NULL REFERENCES offline_assessment_admissions(qualification_id), kind TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL,
  review_digest TEXT, review_payload TEXT, PRIMARY KEY(qualification_id,kind)
);
CREATE TABLE IF NOT EXISTS offline_assessment_worker_recovery (
  job_id TEXT PRIMARY KEY REFERENCES offline_assessment_workers(job_id), digest TEXT NOT NULL, payload TEXT NOT NULL
);
`;

type AdmissionRow = { digest: string; payload: string; purged_at: string | null };
type ReadRow = { attempt_id: string; qualification_id: string; artifact_id: string; reserved_at: string; lease_until: string; charged_bytes: number;
  status: "reserved" | "accepted" | "rejected" | "interrupted" | "cleanup-unverified"; source_digest: Sha256Digest | null; evidence_digest: Sha256Digest | null; receipt_digest: string | null; payload: string | null };
type WorkerRow = { job_id: string; qualification_id: string; result_digest: Sha256Digest; image_id: Sha256Digest; environment_digest: Sha256Digest;
  manifest_digest: Sha256Digest; input_digest: Sha256Digest; reserved_at: string; lease_until: string; status: "reserved" | "verified" | "failed" | "cleanup-unverified" | "recovered";
  cleanup_verified: number | null; receipt_digest: string | null; payload: string | null };
type PayloadRow = { digest: string; payload: string | null };
type PythonRuntime = { runtimeDigest: Sha256Digest; interpreterVersion: string };
type WorkerReceipt = Sealed<{ pythonRuntime?: PythonRuntime; qualificationId: string; jobId: string; resultDigest: Sha256Digest; manifestDigest: Sha256Digest; imageId: Sha256Digest; environmentDigest: Sha256Digest;
  sourceDigest: Sha256Digest; inputDigest: Sha256Digest; completedAt: string; status: "verified" | "failed" | "cleanup-unverified"; cleanupVerified: boolean; outputDigest: Sha256Digest | null; bindingDigest?: Sha256Digest }>;
type Sealed<T> = T & { readonly digest: Sha256Digest };
function seal<T extends object>(body: T): Sealed<T> { return { ...body, digest: hashCanonicalValue(body) }; }
function openSealed<T extends { digest: Sha256Digest }>(row: PayloadRow, label: string): T {
  if (!row.payload) throw new Error(`${label} content is unavailable under retention policy.`);
  const value = strictJson(row.payload);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} integrity mismatch.`);
  const { digest, ...body } = value as Record<string, unknown>;
  if (digest !== row.digest || hashCanonicalValue(body) !== row.digest) throw new Error(`${label} integrity mismatch.`);
  return value as T;
}

type OfflineToolKind = "python" | OfflineControlToolKind;
type ToolBinding = Sealed<{ jobId: string; kind: OfflineControlToolKind; purpose: "qualification" | "assessment"; definitionDigest: Sha256Digest; sourceDigest: Sha256Digest; runtimeDigest: Sha256Digest; manifestDigest: Sha256Digest; reviewDigest: Sha256Digest | null }>;
type QualifiedTool = Sealed<{ qualificationId: string; kind: OfflineControlToolKind; qualificationJobId: string; workerReceiptDigest: Sha256Digest; manifest: OfflineControlToolManifest; qualifiedAt: string }>;
type ToolReview = Sealed<{ qualificationId: string; admissionDigest: Sha256Digest; kind: OfflineControlToolKind; manifestDigest: Sha256Digest; qualifiedDigest: Sha256Digest; reviewer: string; documentDigest: Sha256Digest; reviewedAt: string; validUntil: string }>;
type ToolRouteRow = PayloadRow & { review_digest: string | null; review_payload: string | null };

type EvidenceReceipt = Sealed<{ schemaVersion: "offline-evidence-receipt-v1"; qualificationId: string; admissionDigest: Sha256Digest; attemptId: string; status: "accepted"; artifactId: string;
  sourceDigest: Sha256Digest; byteLength: number; capturedAt: string; readAt: string; issuedSetDigest: Sha256Digest; acquisitionDigest?: Sha256Digest; summary: ControlEvidenceProjection["summary"] }>;
type Forecast = Sealed<{ qualificationId: string; admissionDigest: Sha256Digest; probability: number; recordedAt: string; recordedBy: string }>;
type OfflineResult = Sealed<ReturnType<typeof assessOfflineControl> & { qualificationId: string; admissionDigest: Sha256Digest; inputDigest: Sha256Digest; assessedAt: string;
  retest: { originalReportDigest: Sha256Digest; outcome: "resolved" | "persists" | "inconclusive" } | null }>;
type ReviewedReport = Sealed<{ qualificationId: string; admissionDigest: Sha256Digest; resultDigest: Sha256Digest; reviewedAt: string; reviewedBy: string; outcome: OfflineControlOutcome;
  summary: OfflineResult["summary"]; retest: OfflineResult["retest"]; autonomousProofDigest?: Sha256Digest; previousReportDigest?: Sha256Digest; critiqueDigest: Sha256Digest; limitations: readonly string[] }>;
type AutonomousProof = Sealed<{ schemaVersion: "offline-autonomous-assessment-v1" | "offline-autonomous-assessment-v2";
  componentStates?: ReturnType<typeof componentStates>; qualificationId: string; admissionDigest: Sha256Digest; resultDigest: Sha256Digest; inputDigest: Sha256Digest;
  outcome: OfflineControlOutcome; evidenceClass: OfflineResult["summary"]["evidenceClass"]; toolProofs: Record<OfflineToolKind, Sha256Digest>; modelRunDigest: Sha256Digest;
  cognitiveParticipation: { hal: Sha256Digest; sal: Sha256Digest; ae35: Sha256Digest; discovery: Sha256Digest; mathematics: Sha256Digest; knowledge: Sha256Digest; learning: Sha256Digest; chandra: Sha256Digest; monolith: Sha256Digest }; completedAt: string }>;
type RetestLink = Sealed<{ qualificationId: string; originalQualificationId: string; originalReportDigest: Sha256Digest; originalOutcome: "gap"; originalReviewedAt: string; originalChallengeDigest: Sha256Digest; linkedAt: string }>;

/**
 * These labels describe the recorded workflow, not whether a component changed the verdict,
 * and not what reached the model. `ae35: "compiled"` means a context compile was recorded and
 * digested; `knowledge: "selected"` means a method reference was selected and recorded in the
 * model receipts. The offline control wire is fixed (offline-control-cognition.ts), so neither
 * the compiled context nor the selected references are delivered to the model.
 * The values are hashed into sealed `offline-autonomous-assessment-v2` proofs; renaming them
 * would invalidate existing proofs, so a delivery-explicit label set needs a new proof schema.
 */
function componentStates(result: OfflineResult) {
  const { mathematics, context } = result.cognition;
  const scored = result.forecast?.brierScore != null;
  if (scored !== (result.cognition.learning === "prospective-owner-forecast-scored") ||
      scored !== (result.forecast !== null && result.summary.outcome !== "inconclusive")) throw new Error("Offline forecast state mismatch.");
  for (const receipt of [context.hal, context.sal]) {
    if (!("digest" in receipt) || !receipt.methodSelected || receipt.requiredContextBlocked || !receipt.selectedEvidenceIds.length)
      throw new Error("Missing cognitive evidence or method selection.");
  }
  if (mathematics.observationRatio === null || mathematics.detectionRatio === null) throw new Error("Offline coverage ratios unavailable.");
  return { hal: "verified", sal: "verified", ae35: "compiled", discovery: "evaluated", mathematics: "computed",
    knowledge: "selected", learning: scored ? "scored" : "unscored", chandra: "authorized", monolith: "persisted" } as const;
}

function workerCounts(result: OfflineResult): OfflineWorkerInput {
  return { expectedEventCount: result.summary.expectedEventCount, observedEventCount: result.summary.observedEventCount,
    matchedDetectionCount: result.summary.matchedDetectionCount, missingArtifactCount: result.summary.missingArtifacts.length };
}

function challengeDigest(pins: OfflineResult["summary"]["evidencePins"]): Sha256Digest {
  return hashCanonicalValue(pins.map(pin => ({ artifactId: pin.artifactId, issuedSetDigest: pin.issuedSetDigest, expectedEventCount: pin.expectedEventCount })).sort((a, b) => a.artifactId.localeCompare(b.artifactId)));
}

export class OfflineAssessmentLedger {
  readonly models: OfflineModelExecutionLedger;
  constructor(private readonly db: Database, private readonly qualifications: AssessmentQualificationLedger) {
    db.transaction(() => db.exec(SCHEMA)).immediate();
    this.models = new OfflineModelExecutionLedger(db, (operation, now) => this.modelBasis(operation, now));
  }

  private admission(id: string): { admission: OfflineAdmission; purgedAt: string | null } {
    const row = this.db.query<AdmissionRow>("SELECT * FROM offline_assessment_admissions WHERE qualification_id=?").get(id);
    if (!row) throw new Error("Offline qualification has no reviewed admission.");
    const admission = openSealed<OfflineAdmission>(row, "Offline admission");
    if (admission.qualificationId !== id) throw new Error("Offline admission storage pin mismatch.");
    const qualification = this.qualifications.status(id, admission.reviewedAt);
    // Historical status may now be revoked. Reconstruct the original valid review
    // against its immutable scope while still honoring current revocation on use.
    const reconstructed = prepareOfflineAdmission({ ...qualification, status: "recorded", revocation: null }, admission.receiptDigest, admission.operator, admission.reviewer, true, admission.reviewedAt);
    if (hashCanonicalValue(reconstructed) !== hashCanonicalValue(admission)) throw new Error("Offline admission integrity mismatch.");
    return { admission, purgedAt: row.purged_at };
  }

  private active(id: string, digest: unknown, operator: unknown, now: string) {
    const qualification = this.qualifications.status(id, now), record = this.admission(id);
    if (record.purgedAt) throw new Error("Offline evidence has been purged.");
    assertOfflineOperation(qualification, record.admission, digest, operator, now);
    return { qualification, admission: record.admission };
  }

  admit(id: string, receiptDigest: unknown, operator: unknown, reviewer: unknown, confirmed: boolean, authorizationFile: string, clock: () => string): OfflineAdmission {
    const qualification = this.qualifications.status(id, clock());
    prepareOfflineAdmission(qualification, receiptDigest, operator, reviewer, confirmed, clock());
    // The operator explicitly selects and attests the reviewed authorization
    // document. Only its verified digest is persisted, never document bytes.
    return this.db.transaction(() => {
      const now = clock();
      const current = this.qualifications.status(id, now);
      const admission = prepareOfflineAdmission(current, receiptDigest, operator, reviewer, confirmed, now);
      readExactOfflineFile(authorizationFile, current.scope.authorization.documentDigest, 1024 * 1024);
      prepareOfflineAdmission(this.qualifications.status(id, clock()), receiptDigest, operator, reviewer, confirmed, clock());
      const existing = this.db.query<AdmissionRow>("SELECT * FROM offline_assessment_admissions WHERE qualification_id=?").get(id);
      if (existing) {
        const record = this.admission(id);
        if (record.purgedAt || record.admission.receiptDigest !== admission.receiptDigest) throw new Error("Offline admission is inactive or changed.");
        return record.admission;
      }
      this.db.run("INSERT INTO offline_assessment_admissions VALUES(?,?,?,NULL)", id, admission.digest, JSON.stringify(admission));
      return admission;
    }).immediate();
  }

  private modelRoute(id: string): OfflineModelRouteReceipt | null {
    const row = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_model_routes WHERE qualification_id=?").get(id);
    if (!row) return null;
    const record = openSealed<OfflineModelRouteReceipt>(row, "Offline local model route");
    if (record.qualificationId !== id) throw new Error("Offline model route storage pin mismatch.");
    return record;
  }

  reviewModelRoute(id: string, digest: unknown, operator: unknown, reviewer: unknown, documentFile: string, documentDigest: unknown, confirmed: boolean, clock: () => string): OfflineModelRouteReceipt {
    return this.db.transaction(() => {
      const now = clock(), { qualification, admission } = this.active(id, digest, operator, now);
      if (!confirmed || admission.providerDelivery !== "minimized-local-reviewed" || engagementId(reviewer, "model route reviewer") !== admission.reviewer) throw new Error("Explicit named-reviewer model route confirmation is required.");
      const pin = engagementHash(documentDigest, "model route review document digest");
      const bytes = readExactOfflineFile(documentFile, pin, 32 * 1024);
      const candidate = prepareOfflineModelReview(strictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), pin, qualification, admission, reviewer, confirmed, now, OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST);
      this.active(id, digest, operator, clock());
      const stored = this.modelRoute(id);
      if (stored) {
        if (stored.documentDigest !== candidate.documentDigest || !offlineModelRouteCurrent(stored, admission, now)) throw new Error("The admitted local model route is immutable; use fresh authorization for route drift.");
        return stored;
      }
      this.db.run("INSERT INTO offline_assessment_model_routes VALUES(?,?,?)", id, candidate.digest, JSON.stringify(candidate));
      return candidate;
    }).immediate();
  }

  recoverModelSession(id: string, operator: unknown, sessionId: string, confirmed: boolean, clock: () => string) {
    const now = clock(), qualification = this.qualifications.status(id, now), record = this.admission(id);
    if (!confirmed || qualification.scope.operatorIdentity !== engagementId(operator, "model recovery operator") || record.admission.operator !== operator) throw new Error("Exact scoped operator and explicit model recovery confirmation required.");
    return this.models.recover(id, engagementId(sessionId, "model session identity"), clock);
  }

  private modelBasis(operation: OfflineModelOperation, now: string) {
    const { qualification, admission } = this.active(operation.qualificationId, operation.admissionDigest, operation.operator, now);
    this.requireCleanWorkerState(operation.qualificationId);
    const route = this.modelRoute(operation.qualificationId);
    if (!route || !offlineModelRouteCurrent(route, admission, now) || route.protocolDigest !== OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST) throw new Error("Current exact separately reviewed model/data route required.");
    const result = this.currentResult(operation.qualificationId, qualification, admission, operation.resultDigest);
    const { hal, sal } = result.cognition.context;
    if (!("digest" in hal) || !("digest" in sal) || !hal.methodSelected || !sal.methodSelected || hal.requiredContextBlocked || sal.requiredContextBlocked || result.summary.expectedEventCount <= 0) throw new Error("Independent admissible HAL and SAL context snapshots with observed numeric evidence are required.");
    const projection = workerCounts(result);
    return { resultDigest: result.digest, projection, sourceDigest: hashCanonicalValue(projection), contexts: { hal: hal.digest, sal: sal.digest }, outcome: result.summary.outcome, route };
  }

  private reads(id: string): ReadRow[] {
    return this.db.query<ReadRow>("SELECT * FROM offline_assessment_reads WHERE qualification_id=? ORDER BY rowid").all(id);
  }

  private evidence(row: ReadRow, qualification: AssessmentQualificationStatus, admission: OfflineAdmission): EvidenceReceipt {
    const record = openSealed<EvidenceReceipt>({ digest: row.receipt_digest ?? "", payload: row.payload }, "Offline evidence");
    const pin = qualification.scope.artifacts.find(item => item.artifactId === row.artifact_id);
    if (!pin || row.status !== "accepted" || record.status !== "accepted" || record.admissionDigest !== admission.digest || record.qualificationId !== row.qualification_id ||
        record.attemptId !== row.attempt_id || record.artifactId !== pin.artifactId || record.sourceDigest !== pin.contentHash || row.source_digest !== pin.contentHash ||
        record.byteLength !== pin.byteLength || row.evidence_digest !== record.summary.evidenceDigest || record.summary.outcome !== controlCoverageOutcome(record.summary.expectedEventCount,
          record.summary.observedEventCount, record.summary.matchedDetectionCount)) throw new Error("Offline evidence lineage mismatch.");
    if (pin.labSpecDigest) {
      const acquisition = this.labReceipt(row.attempt_id);
      if (!acquisition || acquisition.digest !== record.acquisitionDigest || acquisition.specDigest !== pin.labSpecDigest || acquisition.pinDigest !== hashCanonicalValue({ artifactId: pin.artifactId, assetId: pin.assetId, kind: pin.kind, contentHash: pin.contentHash, byteLength: pin.byteLength }) || acquisition.outcome !== "observed" || !acquisition.cleanupVerified || acquisition.requestCount !== 1 || acquisition.targetRequestCount !== 1 || acquisition.targetAcceptedCount !== 1 || acquisition.contentHash !== record.sourceDigest || acquisition.byteLength !== record.byteLength) throw new Error("Owned lab acquisition receipt mismatch.");
    } else if (record.acquisitionDigest !== undefined) throw new Error("Unexpected lab acquisition receipt.");
    return record;
  }

  private labReceipt(attemptId: string): Sealed<OfflineControlLabReceipt> | null {
    const row = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_lab_receipts WHERE attempt_id=?").get(attemptId);
    return row ? openSealed<Sealed<OfflineControlLabReceipt>>(row, "Owned lab acquisition") : null;
  }

  private reserveRead(id: string, digest: unknown, operator: unknown, artifactId: string, clock: () => string, labSpecDigest?: Sha256Digest) {
    return this.db.transaction(() => {
      const now = clock(), { qualification, admission } = this.active(id, digest, operator, now);
      const isLab = qualification.scope.dataHandling.acquisition === "owned-lab-read-only";
      if (isLab !== (labSpecDigest !== undefined)) throw new Error("Evidence acquisition is outside the reviewed scope.");
      const pin = qualification.scope.artifacts.find(item => item.artifactId === artifactId);
      if (!pin || pin.labSpecDigest !== labSpecDigest) throw new Error("Artifact is outside the reviewed scope.");
      const reads = this.reads(id), previous = reads.filter(item => item.artifact_id === artifactId);
      const existing = previous.find(item => item.status === "accepted");
      if (existing) return { existing: this.evidence(existing, qualification, admission), pin, admission, attemptId: existing.attempt_id };
      if (reads.some(item => item.status === "reserved")) throw new Error("An offline read is already reserved; recover interrupted attempts before retry.");
      this.requireCleanWorkerState(id);
      if (previous.length >= 3 || reads.reduce((sum, item) => sum + item.charged_bytes, 0) + pin.byteLength > qualification.scope.limits.bytes) throw new Error("Offline read attempt or byte budget exhausted.");
      const attemptId = deriveStableId("offline-read", [id, artifactId, previous.length + 1]);
      const leaseUntil = new Date(Date.parse(now) + 60_000).toISOString();
      this.db.run("INSERT INTO offline_assessment_reads VALUES(?,?,?,?,?,?,'reserved',NULL,NULL,NULL,NULL)", attemptId, id, artifactId, now, leaseUntil, pin.byteLength);
      return { existing: null, pin, admission, attemptId };
    }).immediate();
  }

  private assertReadReservation(id: string, digest: unknown, operator: unknown, attemptId: string, now: string): void {
    this.active(id, digest, operator, now);
    const row = this.db.query<ReadRow>("SELECT * FROM offline_assessment_reads WHERE attempt_id=?").get(attemptId);
    if (!row || row.qualification_id !== id || row.status !== "reserved" || now >= row.lease_until) throw new Error("Offline read reservation is no longer active.");
  }

  private storeEvidence(id: string, reserved: ReturnType<OfflineAssessmentLedger["reserveRead"]>, input: ReturnType<typeof readOfflineControlBytes>, now: string, acquisitionDigest?: Sha256Digest): EvidenceReceipt {
    const receipt = seal({ schemaVersion: "offline-evidence-receipt-v1" as const, qualificationId: id, admissionDigest: reserved.admission.digest, attemptId: reserved.attemptId,
      status: "accepted" as const, artifactId: reserved.pin.artifactId, sourceDigest: reserved.pin.contentHash, byteLength: reserved.pin.byteLength, capturedAt: input.capturedAt, readAt: now, issuedSetDigest: input.issuedSetDigest, summary: input.summary,
      ...(acquisitionDigest ? { acquisitionDigest } : {}) });
    this.db.run("UPDATE offline_assessment_reads SET status='accepted',source_digest=?,evidence_digest=?,receipt_digest=?,payload=? WHERE attempt_id=?", receipt.sourceDigest, receipt.summary.evidenceDigest, receipt.digest, JSON.stringify(receipt), reserved.attemptId);
    return receipt;
  }

  importArtifact(id: string, digest: unknown, operator: unknown, artifactId: string, path: string, clock: () => string): EvidenceReceipt {
    const reserved = this.reserveRead(id, digest, operator, artifactId, clock);
    if (reserved.existing) return reserved.existing;
    const assertReservation = (now: string) => this.assertReadReservation(id, digest, operator, reserved.attemptId, now);
    try {
      // Serialize the short, byte-bounded physical read with revocation. The
      // reservation is already durable if this process stops before completion.
      return this.db.transaction(() => {
        assertReservation(clock());
        const input = readOfflineControlEvidence(path, reserved.pin, clock());
        const now = clock(); assertReservation(now);
        return this.storeEvidence(id, reserved, input, now);
      }).immediate();
    } catch (error) {
      this.db.run("UPDATE offline_assessment_reads SET status='rejected' WHERE attempt_id=? AND status='reserved'", reserved.attemptId);
      throw error;
    }
  }

  async acquireLabArtifact(id: string, digest: unknown, operator: unknown, spec: unknown, clock: () => string): Promise<EvidenceReceipt> {
    const plan = prepareOfflineControlLab(spec), specDigest = hashCanonicalValue(plan.spec);
    const { qualification } = this.active(id, digest, operator, clock());
    const pin = qualification.scope.artifacts.find(item => item.artifactId === plan.pin.artifactId);
    if (!pin || pin.labSpecDigest !== specDigest || pin.contentHash !== plan.pin.contentHash || pin.byteLength !== plan.pin.byteLength || pin.assetId !== plan.pin.assetId || plan.spec.capturedAt < qualification.scope.authorization.validFrom || plan.spec.capturedAt > clock()) throw new Error("Owned lab specification, capture time or artifact is outside the approved pin.");
    const reserved = this.reserveRead(id, digest, operator, plan.pin.artifactId, clock, specDigest);
    if (reserved.existing) return reserved.existing;
    const authorized = () => { try { this.assertReadReservation(id, digest, operator, reserved.attemptId, clock()); return true; } catch { return false; } };
    let acquisition: Awaited<ReturnType<typeof acquireOfflineControlLab>> | null = null;
    const cancellation = new AbortController();
    const watchdog = setInterval(() => { if (!authorized()) cancellation.abort(); }, 100);
    try { acquisition = await acquireOfflineControlLab(plan.spec, plan.pin, authorized, cancellation.signal); }
    catch { /* Unknown physical outcome stays blocked. */ }
    finally { clearInterval(watchdog); }
    const accepted = this.db.transaction(() => {
      const attempt = this.db.query<ReadRow>("SELECT * FROM offline_assessment_reads WHERE attempt_id=?").get(reserved.attemptId);
      if (!attempt || !["reserved", "interrupted"].includes(attempt.status)) throw new Error("Owned lab reservation changed before finalization.");
      const receipt = acquisition ? seal(acquisition.receipt) : null;
      if (receipt) this.db.run("INSERT INTO offline_assessment_lab_receipts VALUES(?,?,?)", reserved.attemptId, receipt.digest, JSON.stringify(receipt));
      const verified = !!receipt && receipt.cleanupVerified && receipt.outcome === "observed" && receipt.requestCount === 1 && receipt.targetRequestCount === 1 && receipt.targetAcceptedCount === 1 && receipt.specDigest === specDigest && receipt.pinDigest === hashCanonicalValue(plan.pin) && receipt.contentHash === pin.contentHash && receipt.byteLength === pin.byteLength;
      if (verified && authorized() && acquisition?.bytes) {
        try { return this.storeEvidence(id, reserved, readOfflineControlBytes(acquisition.bytes, pin, clock()), clock(), receipt.digest); }
        catch { /* Preserve failed physical acquisition receipt independently of malformed evidence. */ }
      }
      this.db.run("UPDATE offline_assessment_reads SET status=? WHERE attempt_id=?", receipt?.cleanupVerified === true ? "rejected" : "cleanup-unverified", reserved.attemptId);
      return null;
    }).immediate();
    if (!accepted) throw new Error("Owned lab acquisition rejected or cleanup is unresolved; inspect scoped status.");
    return accepted;
  }

  recoverReads(id: string, digest: unknown, operator: unknown, clock: () => string) {
    return this.db.transaction(() => {
      const now = clock(); this.active(id, digest, operator, now);
      this.db.run("UPDATE offline_assessment_reads SET status='interrupted' WHERE qualification_id=? AND status='reserved' AND lease_until<=?", id, now);
      return this.reads(id).map(({ payload: _payload, ...metadata }) => metadata);
    }).immediate();
  }

  forecast(id: string, digest: unknown, operator: unknown, probability: number, clock: () => string): Forecast {
    return this.db.transaction(() => {
      const now = clock(), { admission } = this.active(id, digest, operator, now);
      if (!Number.isFinite(probability) || probability < 0 || probability > 1 || this.reads(id).length || this.db.query("SELECT 1 FROM offline_assessment_results WHERE qualification_id=?").get(id)) throw new Error("A prospective forecast must be recorded before any evidence attempt or assessment.");
      const existing = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_forecasts WHERE qualification_id=?").get(id);
      if (existing) {
        const prediction = openSealed<Forecast>(existing, "Forecast");
        if (prediction.probability !== probability) throw new Error("The prospective forecast is immutable.");
        return prediction;
      }
      const prediction = seal({ qualificationId: id, admissionDigest: admission.digest, probability, recordedAt: now, recordedBy: admission.operator });
      this.db.run("INSERT INTO offline_assessment_forecasts VALUES(?,?,?)", id, prediction.digest, JSON.stringify(prediction));
      return prediction;
    }).immediate();
  }

  private currentInputs(id: string, qualification: AssessmentQualificationStatus, admission: OfflineAdmission) {
    const reads = this.reads(id);
    if (reads.some(row => row.status === "reserved")) throw new Error("An offline read is unresolved.");
    const receipts = qualification.scope.artifacts.flatMap(pin => {
      const row = reads.find(item => item.artifact_id === pin.artifactId && item.status === "accepted");
      return row ? [this.evidence(row, qualification, admission)] : [];
    });
    const predicted = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_forecasts WHERE qualification_id=?").get(id);
    const forecast = predicted ? openSealed<Forecast>(predicted, "Forecast") : null;
    if (forecast && (forecast.qualificationId !== id || forecast.admissionDigest !== admission.digest)) throw new Error("Forecast scope mismatch.");
    const linked = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_retests WHERE qualification_id=?").get(id);
    const retest = linked ? openSealed<RetestLink>(linked, "Retest link") : null;
    if (retest && retest.qualificationId !== id) throw new Error("Retest scope mismatch.");
    const inputDigest = hashCanonicalValue({ admission: admission.digest, evidence: receipts.map(item => item.digest), forecast: forecast?.digest ?? null, retest: retest?.digest ?? null });
    return { receipts, forecast, retest, inputDigest };
  }

  assess(id: string, digest: unknown, operator: unknown, clock: () => string): OfflineResult {
    return this.db.transaction(() => {
      const now = clock(), { qualification, admission } = this.active(id, digest, operator, now);
      this.requireCleanWorkerState(id);
      const input = this.currentInputs(id, qualification, admission);
      const prior = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_results WHERE qualification_id=? AND input_digest=?").get(id, input.inputDigest);
      if (prior) return openSealed<OfflineResult>(prior, "Offline result");
      const result = assessOfflineControl(qualification.scope, input.receipts, input.inputDigest, now, input.forecast?.probability);
      const comparable = input.retest && challengeDigest(result.summary.evidencePins) === input.retest.originalChallengeDigest && result.summary.evidencePins.every(pin => pin.capturedAt >= input.retest!.originalReviewedAt);
      const retest = input.retest ? { originalReportDigest: input.retest.originalReportDigest, outcome: comparable && result.summary.outcome === "covered" ? "resolved" as const : comparable && result.summary.outcome === "gap" ? "persists" as const : "inconclusive" as const } : null;
      const receipt = seal({ ...result, qualificationId: id, admissionDigest: admission.digest, inputDigest: input.inputDigest, assessedAt: now, retest });
      this.db.run("INSERT INTO offline_assessment_results VALUES(?,?,?,?)", id, receipt.digest, input.inputDigest, JSON.stringify(receipt));
      return receipt;
    }).immediate();
  }

  review(id: string, digest: unknown, resultDigest: unknown, reviewer: unknown, reviewerOutcome: unknown, confirmed: boolean, clock: () => string) {
    return this.db.transaction(() => {
      const now = clock(), qualification = this.qualifications.status(id, now);
      const { admission } = this.active(id, digest, qualification.scope.operatorIdentity, now);
      this.requireCleanWorkerState(id);
      if (!confirmed || engagementId(reviewer, "report reviewer") !== admission.reviewer || (reviewerOutcome !== "covered" && reviewerOutcome !== "gap" && reviewerOutcome !== "inconclusive")) throw new Error("Exact named reviewer, explicit conclusion and report confirmation are required.");
      const result = this.currentResult(id, qualification, admission, resultDigest);
      const existing = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_reports WHERE qualification_id=? AND result_digest=?").get(id, result.digest);
      const prior = existing ? openSealed<ReviewedReport>(existing, "Reviewed offline report") : null;
      const autonomous = this.currentAutonomousProof(id, admission, result, now);
      if (prior && reviewerOutcome === result.summary.outcome) {
        const linked = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_linked_reports WHERE qualification_id=? AND result_digest=?").get(id, result.digest);
        if (linked) {
          const edition = openSealed<ReviewedReport>(linked, "Linked offline report");
          if (edition.previousReportDigest !== prior.digest || edition.resultDigest !== result.digest || edition.qualificationId !== id ||
              !edition.autonomousProofDigest || (autonomous && edition.autonomousProofDigest !== autonomous.digest)) throw new Error("Linked report mismatch.");
          return edition;
        }
        if (!autonomous || prior.autonomousProofDigest === autonomous.digest) return prior;
        if (prior.autonomousProofDigest) throw new Error("Immutable report proof mismatch.");
      }
      const disposition = reviewerOutcome === result.summary.outcome ? "agreed" as const : "disputed" as const;
      const critique = seal({ qualificationId: id, resultDigest: result.digest, reviewedAt: now, reviewedBy: admission.reviewer, reviewerOutcome, deterministicOutcome: result.summary.outcome,
        disposition, reviewKind: "named-owner-reviewer-attestation" as const });
      this.db.run("INSERT OR IGNORE INTO offline_assessment_critiques VALUES(?,?,?,?)", id, critique.digest, result.digest, JSON.stringify(critique));
      if (disposition === "disputed") return { qualificationId: id, resultDigest: result.digest, critique, approved: false as const };
      const report = seal({ ...(prior ? { previousReportDigest: prior.digest } : {}), qualificationId: id, admissionDigest: admission.digest, resultDigest: result.digest, reviewedAt: now, reviewedBy: admission.reviewer,
        outcome: result.summary.outcome, summary: result.summary, retest: result.retest, critiqueDigest: critique.digest, limitations: result.limitations, ...(autonomous ? { autonomousProofDigest: autonomous.digest } : {}) });
      this.db.run(prior ? "INSERT INTO offline_assessment_linked_reports VALUES(?,?,?,?)" : "INSERT INTO offline_assessment_reports VALUES(?,?,?,?)", id, report.digest, result.digest, JSON.stringify(report));
      return report;
    }).immediate();
  }

  private archivedReport(id: string, digest: unknown, operator: unknown, now: string): ReviewedReport {
    const qualification = this.qualifications.status(id, now), record = this.admission(id);
    if (now >= qualification.scope.dataHandling.retainUntil || record.purgedAt || engagementId(operator, "report operator") !== qualification.scope.operatorIdentity) throw new Error("Reviewed report is outside its retention or operator scope.");
    const row = this.db.query<PayloadRow>(`SELECT digest,payload FROM offline_assessment_reports WHERE qualification_id=?1 AND digest=?2
      UNION ALL SELECT digest,payload FROM offline_assessment_linked_reports WHERE qualification_id=?1 AND digest=?2`).get(id, engagementHash(digest, "reviewed report digest"));
    if (!row) throw new Error("Exact reviewed report not found.");
    const report = openSealed<ReviewedReport>(row, "Reviewed offline report");
    if (report.qualificationId !== id || report.admissionDigest !== record.admission.digest) throw new Error("Reviewed report scope mismatch.");
    return report;
  }

  report(id: string, digest: unknown, operator: unknown, now: string): ReviewedReport {
    return this.db.transaction(() => this.archivedReport(id, digest, operator, now))();
  }

  linkRetest(id: string, digest: unknown, originalId: string, originalReportDigest: unknown, operator: unknown, confirmed: boolean, clock: () => string): RetestLink {
    return this.db.transaction(() => {
      const now = clock(), { qualification } = this.active(id, digest, operator, now);
      const originalScope = this.qualifications.status(originalId, now).scope;
      const report = this.archivedReport(originalId, originalReportDigest, operator, now);
      if (!confirmed || id === originalId || report.outcome !== "gap" || qualification.scope.ownerIdentity !== originalScope.ownerIdentity ||
          qualification.scope.objectiveId !== originalScope.objectiveId || qualification.scope.kind !== originalScope.kind || qualification.scope.environment !== originalScope.environment || qualification.scope.dataHandling.classification !== originalScope.dataHandling.classification || qualification.scope.dataHandling.acquisition !== originalScope.dataHandling.acquisition ||
          hashCanonicalValue([...qualification.scope.assetIds].sort()) !== hashCanonicalValue([...originalScope.assetIds].sort()) ||
          hashCanonicalValue([...qualification.scope.excludedAssetIds].sort()) !== hashCanonicalValue([...originalScope.excludedAssetIds].sort()) ||
          hashCanonicalValue(qualification.scope.artifacts.map(pin => ({ artifactId: pin.artifactId, assetId: pin.assetId })).sort((a, b) => a.artifactId.localeCompare(b.artifactId))) !== hashCanonicalValue(originalScope.artifacts.map(pin => ({ artifactId: pin.artifactId, assetId: pin.assetId })).sort((a, b) => a.artifactId.localeCompare(b.artifactId))) ||
          (qualification.scope.authorization.referenceId === originalScope.authorization.referenceId || qualification.scope.authorization.documentDigest === originalScope.authorization.documentDigest) || qualification.scope.artifacts.some(pin => originalScope.artifacts.some(original => original.contentHash === pin.contentHash)) ||
          this.reads(id).length || this.db.query("SELECT 1 FROM offline_assessment_results WHERE qualification_id=?").get(id)) throw new Error("Retest must start with a fresh authorized scope, linked reviewed gap and newly pinned evidence before any read.");
      const existing = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_retests WHERE qualification_id=?").get(id);
      if (existing) {
        const link = openSealed<RetestLink>(existing, "Retest link");
        if (link.originalReportDigest !== report.digest || link.originalQualificationId !== originalId) throw new Error("Retest linkage is immutable.");
        return link;
      }
      const link = seal({ qualificationId: id, originalQualificationId: originalId, originalReportDigest: report.digest, originalOutcome: "gap" as const, originalReviewedAt: report.reviewedAt, originalChallengeDigest: challengeDigest(report.summary.evidencePins), linkedAt: now });
      this.db.run("INSERT INTO offline_assessment_retests VALUES(?,?,?)", id, link.digest, JSON.stringify(link));
      return link;
    }).immediate();
  }

  private workers(id: string): WorkerRow[] {
    return this.db.query<WorkerRow>("SELECT * FROM offline_assessment_workers WHERE qualification_id=? ORDER BY rowid").all(id);
  }

  private requireCleanWorkerState(id: string): void {
    if (this.workers(id).some(item => item.status === "reserved" || item.status === "cleanup-unverified")) throw new Error("Offline worker cleanup is unresolved; recover before continuing.");
    if (this.reads(id).some(row => row.status === "cleanup-unverified" || (row.status === "interrupted" && this.qualifications.status(id, row.reserved_at).scope.dataHandling.acquisition === "owned-lab-read-only"))) throw new Error("Owned lab acquisition outcome is unresolved; a fresh independently reviewed scope is required.");
  }

  private currentResult(id: string, qualification: AssessmentQualificationStatus, admission: OfflineAdmission, digest: unknown): OfflineResult {
    const current = this.currentInputs(id, qualification, admission);
    const row = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_results WHERE qualification_id=? AND input_digest=? AND digest=?").get(id, current.inputDigest, engagementHash(digest, "result digest"));
    if (!row) throw new Error("Result does not match the current admitted evidence.");
    const result = openSealed<OfflineResult>(row, "Offline result");
    if (result.qualificationId !== id || result.admissionDigest !== admission.digest || result.inputDigest !== current.inputDigest) throw new Error("Offline result scope mismatch.");
    return result;
  }

  toolInput(id: string, digest: unknown, resultDigest: unknown, operator: unknown, now: string): OfflineWorkerInput {
    const { qualification, admission } = this.active(id, digest, operator, now);
    const result = this.currentResult(id, qualification, admission, resultDigest);
    return workerCounts(result);
  }

  private toolBinding(jobId: string): ToolBinding | null {
    const row = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_tool_bindings WHERE job_id=?").get(jobId);
    if (!row) return null;
    const binding = openSealed<ToolBinding>(row, "Offline tool binding");
    if (binding.jobId !== jobId || binding.definitionDigest !== OFFLINE_CONTROL_TOOL_DEFINITION_DIGESTS[binding.kind] || binding.sourceDigest !== OFFLINE_CONTROL_TOOL_DEFINITIONS[binding.kind].sourceDigest) throw new Error("Offline reviewed tool binding drift.");
    return binding;
  }

  private toolRoute(id: string, kind: OfflineControlToolKind) {
    const row = this.db.query<ToolRouteRow>("SELECT digest,payload,review_digest,review_payload FROM offline_assessment_tool_routes WHERE qualification_id=? AND kind=?").get(id, kind);
    if (!row) return null;
    const qualified = openSealed<QualifiedTool>(row, "Qualified offline tool"), manifest = parseOfflineControlToolManifest(qualified.manifest);
    const worker = this.workers(id).find(job => job.job_id === qualified.qualificationJobId), binding = this.toolBinding(qualified.qualificationJobId);
    if (!worker || !binding || qualified.qualificationId !== id || qualified.kind !== kind || manifest.kind !== kind || binding.kind !== kind || binding.purpose !== "qualification" || worker.status !== "verified" || worker.cleanup_verified !== 1 || worker.receipt_digest !== qualified.workerReceiptDigest) throw new Error("Offline tool qualification receipt mismatch.");
    const proof = openSealed<WorkerReceipt>({ digest: worker.receipt_digest!, payload: worker.payload }, "Offline tool qualification worker");
    if (proof.bindingDigest !== binding.digest || proof.status !== "verified" || !proof.cleanupVerified || proof.outputDigest !== manifest.digest || proof.manifestDigest !== binding.definitionDigest || proof.sourceDigest !== binding.sourceDigest || proof.imageId !== manifest.imageId || proof.environmentDigest !== manifest.environmentDigest || binding.runtimeDigest !== manifest.runtimeDigest || proof.jobId !== worker.job_id || proof.qualificationId !== id || proof.inputDigest !== worker.input_digest || proof.resultDigest !== worker.result_digest || worker.manifest_digest !== binding.definitionDigest || binding.manifestDigest !== binding.definitionDigest) throw new Error("Offline qualification tool worker proof mismatch.");
    const review = row.review_digest ? openSealed<ToolReview>({ digest: row.review_digest, payload: row.review_payload }, "Offline tool route review") : null;
    if (review && (review.qualificationId !== id || review.kind !== kind || review.manifestDigest !== manifest.digest || review.qualifiedDigest !== qualified.digest)) throw new Error("Offline tool review manifest mismatch.");
    return { qualified, manifest, review };
  }

  private currentToolRoute(id: string, kind: OfflineControlToolKind, admission: OfflineAdmission, now: string) {
    const route = this.toolRoute(id, kind);
    if (!route?.review || route.review.admissionDigest !== admission.digest || route.review.reviewer !== admission.reviewer || now < route.review.reviewedAt || now >= route.review.validUntil) throw new Error("Exact current independently reviewed offline tool manifest required.");
    return { ...route, review: route.review };
  }

  private toolAttempts(id: string, kind: OfflineToolKind, purpose: "qualification" | "assessment") {
    return this.workers(id).filter(row => { const binding = this.toolBinding(row.job_id); return binding ? binding.kind === kind && binding.purpose === purpose : kind === "python" && purpose === "assessment"; });
  }

  toolQualificationEligible(id: string, digest: unknown, operator: unknown, kind: OfflineControlToolKind, now: string) {
    this.active(id, digest, operator, now); this.requireCleanWorkerState(id);
    if (this.toolRoute(id, kind)) throw new Error("Tool already qualified for this admission; inspect or review its exact manifest.");
    if (this.toolAttempts(id, kind, "qualification").length >= 3) throw new Error("Offline tool qualification attempt budget exhausted.");
  }

  reserveToolQualification(id: string, digest: unknown, operator: unknown, kind: OfflineControlToolKind, worker: PythonWorker, clock: () => string) {
    const environment = requireReviewedToolWorker(worker);
    return this.db.transaction(() => {
      const now = clock(), { admission } = this.active(id, digest, operator, now);
      this.toolQualificationEligible(id, digest, operator, kind, now);
      const sequence = this.toolAttempts(id, kind, "qualification").length + 1, jobId = deriveStableId("offline-tool-probe", [id, kind, sequence]);
      const definitionDigest = OFFLINE_CONTROL_TOOL_DEFINITION_DIGESTS[kind], sourceDigest = OFFLINE_CONTROL_TOOL_DEFINITIONS[kind].sourceDigest;
      const inputDigest = hashCanonicalValue({ definitionDigest, classification: "controlled-synthetic-tool-qualification" });
      this.db.run("INSERT INTO offline_assessment_workers VALUES(?,?,?,?,?,?,?,?,?,'reserved',NULL,NULL,NULL)", jobId, id, admission.digest, environment.imageId, environment.environmentDigest, definitionDigest, inputDigest, now, new Date(Date.parse(now) + 60_000).toISOString());
      const binding = seal({ jobId, kind, purpose: "qualification" as const, definitionDigest, sourceDigest, runtimeDigest: environment.runtimeDigest, manifestDigest: definitionDigest, reviewDigest: null });
      this.db.run("INSERT INTO offline_assessment_tool_bindings VALUES(?,?,?)", jobId, binding.digest, JSON.stringify(binding));
      return { jobId, kind };
    }).immediate();
  }

  finishToolQualification(id: string, digest: unknown, operator: unknown, jobId: string, submitted: OfflineControlToolManifest | null, cleanupVerified: boolean, clock: () => string) {
    return this.db.transaction(() => {
      const now = clock(), row = this.workers(id).find(item => item.job_id === jobId), binding = this.toolBinding(jobId);
      if (!row || row.status !== "reserved" || !binding || binding.purpose !== "qualification") throw new Error("Offline tool qualification reservation missing.");
      let manifest: OfflineControlToolManifest | null = null;
      if (submitted && cleanupVerified && this.toolDispatchAllowed(id, digest, operator, jobId, now)) {
        try {
          const parsed = parseOfflineControlToolManifest(submitted);
          if (parsed.kind === binding.kind && parsed.imageId === row.image_id && parsed.environmentDigest === row.environment_digest && parsed.runtimeDigest === binding.runtimeDigest && parsed.sourceDigest === binding.sourceDigest) manifest = parsed;
        } catch { /* Invalid qualified manifest is a failed attempt. */ }
      }
      const status = !cleanupVerified ? "cleanup-unverified" as const : manifest ? "verified" as const : "failed" as const;
      const receipt = seal({ qualificationId: id, jobId, resultDigest: row.result_digest, manifestDigest: row.manifest_digest, imageId: row.image_id, environmentDigest: row.environment_digest, sourceDigest: binding.sourceDigest, inputDigest: row.input_digest, completedAt: now, status, cleanupVerified, outputDigest: manifest?.digest ?? null, bindingDigest: binding.digest });
      this.db.run("UPDATE offline_assessment_workers SET status=?,cleanup_verified=?,receipt_digest=?,payload=? WHERE job_id=?", status, cleanupVerified ? 1 : 0, receipt.digest, JSON.stringify(receipt), jobId);
      if (!manifest) return { status, receipt, qualified: null };
      const qualified = seal({ qualificationId: id, kind: binding.kind, qualificationJobId: jobId, workerReceiptDigest: receipt.digest, manifest, qualifiedAt: now });
      this.db.run("INSERT INTO offline_assessment_tool_routes VALUES(?,?,?,?,NULL,NULL)", id, binding.kind, qualified.digest, JSON.stringify(qualified));
      return { status, receipt, qualified };
    }).immediate();
  }

  reviewToolRoute(id: string, digest: unknown, operator: unknown, reviewer: unknown, kind: OfflineControlToolKind, documentFile: string, documentDigest: unknown, confirmed: boolean, clock: () => string) {
    return this.db.transaction(() => {
      const now = clock(), { qualification, admission } = this.active(id, digest, operator, now);
      if (!confirmed || engagementId(reviewer, "tool route reviewer") !== admission.reviewer) throw new Error("Exact named reviewer and explicit tool route confirmation required.");
      const route = this.toolRoute(id, kind);
      if (!route) throw new Error("Qualify the exact tool environment before reviewing its manifest.");
      const pin = engagementHash(documentDigest, "tool review document digest"), bytes = readExactOfflineFile(documentFile, pin, 32 * 1024);
      const r = strictRecord(strictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), ["schemaVersion", "qualificationId", "admissionDigest", "reviewer", "kind", "manifestDigest", "projection", "validUntil"], "offline tool route review");
      const validUntil = engagementTime(r.validUntil, "tool review expiry");
      if (r.schemaVersion !== "offline-control-tool-review-v1" || r.qualificationId !== id || r.admissionDigest !== admission.digest || r.reviewer !== admission.reviewer || r.kind !== kind || r.manifestDigest !== route.manifest.digest || r.projection !== "offline-control-counts-v1" || validUntil <= now || validUntil > qualification.scope.authorization.validUntil || validUntil > qualification.scope.dataHandling.retainUntil) throw new Error("Tool review is outside the current exact manifest, data projection or scope.");
      this.active(id, digest, operator, clock());
      if (route.review) {
        if (route.review.documentDigest !== pin || now >= route.review.validUntil) throw new Error("Tool route review is immutable; use fresh authorization for drift.");
        return route.review;
      }
      const review = seal({ qualificationId: id, admissionDigest: admission.digest, kind, manifestDigest: route.manifest.digest, qualifiedDigest: route.qualified.digest, reviewer: admission.reviewer, documentDigest: pin, reviewedAt: now, validUntil });
      this.db.run("UPDATE offline_assessment_tool_routes SET review_digest=?,review_payload=? WHERE qualification_id=? AND kind=? AND review_digest IS NULL", review.digest, JSON.stringify(review), id, kind);
      return review;
    }).immediate();
  }

  toolVerificationEligible(id: string, digest: unknown, resultDigest: unknown, operator: unknown, now: string, kind: OfflineToolKind = "python"): void {
    this.toolInput(id, digest, resultDigest, operator, now);
    this.requireCleanWorkerState(id);
    if (this.db.query("SELECT 1 FROM offline_autonomous_assessments WHERE qualification_id=? AND result_digest=?").get(id, engagementHash(resultDigest, "result digest")))
      throw new Error("Verification already sealed. Replay the autonomous assessment or use a fresh scope.");
    if (kind !== "python") this.currentToolRoute(id, kind, this.active(id, digest, operator, now).admission, now);
    if (this.toolAttempts(id, kind, "assessment").length >= 3) throw new Error("Offline worker attempt budget exhausted.");
  }

  reserveTool(id: string, digest: unknown, resultDigest: unknown, operator: unknown, worker: PythonWorker, clock: () => string, kind: OfflineToolKind = "python") {
    const environment = requireReviewedToolWorker(worker);
    return this.db.transaction(() => {
      const now = clock(), counts = this.toolInput(id, digest, resultDigest, operator, now);
      this.toolVerificationEligible(id, digest, resultDigest, operator, now, kind);
      const route = kind === "python" ? null : this.currentToolRoute(id, kind, this.active(id, digest, operator, now).admission, now);
      if (route && (route.manifest.imageId !== environment.imageId || route.manifest.environmentDigest !== environment.environmentDigest || route.manifest.runtimeDigest !== environment.runtimeDigest || route.manifest.interpreterVersion !== environment.pythonVersion)) throw new Error("Reviewed offline tool environment drift.");
      const result = engagementHash(resultDigest, "result digest"), sequence = this.toolAttempts(id, kind, "assessment").length + 1;
      const jobId = deriveStableId("offline-worker", kind === "python" ? [id, result, sequence] : [id, result, kind, sequence]);
      const leaseUntil = new Date(Date.parse(now) + 60_000).toISOString(), manifestDigest = route?.manifest.digest ?? OFFLINE_CONTROL_TOOL_DIGEST;
      this.db.run("INSERT INTO offline_assessment_workers VALUES(?,?,?,?,?,?,?,?,?,'reserved',NULL,NULL,NULL)", jobId, id, result, environment.imageId, environment.environmentDigest, manifestDigest, hashCanonicalValue(counts), now, leaseUntil);
      if (kind === "python") {
        // Persist the runtime at reservation, before the worker can produce output.
        const pin = seal({ jobId, runtimeDigest: environment.runtimeDigest, interpreterVersion: environment.pythonVersion });
        this.db.run("UPDATE offline_assessment_workers SET payload=?,receipt_digest=? WHERE job_id=?", JSON.stringify(pin), pin.digest, jobId);
      }
      if (route && kind !== "python") {
        const binding = seal({ jobId, kind, purpose: "assessment" as const, definitionDigest: OFFLINE_CONTROL_TOOL_DEFINITION_DIGESTS[kind], sourceDigest: route.manifest.sourceDigest, runtimeDigest: environment.runtimeDigest, manifestDigest, reviewDigest: route.review.digest });
        this.db.run("INSERT INTO offline_assessment_tool_bindings VALUES(?,?,?)", jobId, binding.digest, JSON.stringify(binding));
      }
      return { jobId, counts, resultDigest: result, environmentDigest: environment.environmentDigest, manifest: route?.manifest ?? null };
    }).immediate();
  }

  toolDispatchAllowed(id: string, digest: unknown, operator: unknown, jobId: string, now: string): boolean {
    try {
      const { admission } = this.active(id, digest, operator, now), row = this.workers(id).find(item => item.job_id === jobId), binding = this.toolBinding(jobId);
      if (!row || row.status !== "reserved" || now >= row.lease_until) return false;
      if (binding?.purpose === "qualification") return row.result_digest === admission.digest && row.manifest_digest === binding.definitionDigest && row.input_digest === hashCanonicalValue({ definitionDigest: binding.definitionDigest, classification: "controlled-synthetic-tool-qualification" });
      if (binding) {
        const route = this.currentToolRoute(id, binding.kind, admission, now);
        if (route.review.digest !== binding.reviewDigest || route.manifest.digest !== binding.manifestDigest || row.manifest_digest !== route.manifest.digest || route.manifest.imageId !== row.image_id || route.manifest.environmentDigest !== row.environment_digest || route.manifest.runtimeDigest !== binding.runtimeDigest) return false;
      } else if (row.manifest_digest !== OFFLINE_CONTROL_TOOL_DIGEST) return false;
      return hashCanonicalValue(this.toolInput(id, digest, row.result_digest, operator, now)) === row.input_digest;
    } catch { return false; }
  }

  finishTool(id: string, digest: unknown, operator: unknown, jobId: string, output: PythonWorkerResult | null, clock: () => string) {
    return this.db.transaction(() => {
      const now = clock(), row = this.workers(id).find(item => item.job_id === jobId), binding = this.toolBinding(jobId);
      if (!row || row.status !== "reserved" || binding?.purpose === "qualification") throw new Error("Offline worker reservation is no longer active.");
      const python = !binding ? openSealed<Sealed<PythonRuntime & { jobId: string }>>({ digest: row.receipt_digest ?? "", payload: row.payload }, "Reserved Python runtime") : null;
      if (python && python.jobId !== jobId) throw new Error("Python runtime reservation mismatch.");
      const cleanupVerified = output?.cleanupVerified === true;
      const allowed = this.toolDispatchAllowed(id, digest, operator, jobId, now);
      let verified = false;
      if (output && allowed) {
        const counts = this.toolInput(id, digest, row.result_digest, operator, now);
        verified = binding ? verifyOfflineControlToolOutput(output, counts, this.toolRoute(id, binding.kind)!.manifest) : verifyOfflineWorkerOutput(output, counts);
      }
      const status = !cleanupVerified ? "cleanup-unverified" as const : verified ? "verified" as const : "failed" as const;
      const receipt = seal({ qualificationId: id, jobId, resultDigest: row.result_digest, manifestDigest: row.manifest_digest, imageId: row.image_id, environmentDigest: row.environment_digest,
        ...(python ? { pythonRuntime: { runtimeDigest: python.runtimeDigest, interpreterVersion: python.interpreterVersion } } : {}),
        sourceDigest: binding?.sourceDigest ?? OFFLINE_CONTROL_WORKER_SOURCE_DIGEST, inputDigest: row.input_digest, completedAt: now, status, cleanupVerified, outputDigest: verified ? sha256Digest(output!.stdout) : null, ...(binding ? { bindingDigest: binding.digest } : {}) });
      this.db.run("UPDATE offline_assessment_workers SET status=?,cleanup_verified=?,receipt_digest=?,payload=? WHERE job_id=?", status, cleanupVerified ? 1 : 0, receipt.digest, JSON.stringify(receipt), jobId);
      return receipt;
    }).immediate();
  }

  toolRecoveryEligible(id: string, operator: unknown, jobId: string, imageId: unknown, now: string): WorkerRow {
    const data = this.admission(id), row = this.workers(id).find(item => item.job_id === jobId);
    if (engagementId(operator, "cleanup operator") !== data.admission.operator || !row || row.image_id !== engagementHash(imageId, "worker image") ||
        (row.status !== "cleanup-unverified" && !(row.status === "reserved" && now >= row.lease_until))) throw new Error("Exact inactive offline worker required for recovery.");
    return row;
  }

  async recoverTool(id: string, operator: unknown, jobId: string, worker: PythonWorker, clock: () => string) {
    const environment = requireReviewedToolWorker(worker), row = this.toolRecoveryEligible(id, operator, jobId, environment.imageId, clock());
    if (row.environment_digest !== environment.environmentDigest || !worker.recover) throw new Error("Exact qualified worker environment required for recovery.");
    const cleanupVerified = await worker.recover(jobId);
    return this.db.transaction(() => {
      const current = this.workers(id).find(item => item.job_id === jobId);
      if (!current || (current.status !== "cleanup-unverified" && !(current.status === "reserved" && clock() >= current.lease_until))) throw new Error("Offline worker recovery state changed.");
      if (!cleanupVerified) return { qualificationId: id, jobId, cleanupVerified, status: "cleanup-unverified" as const };
      const receipt = seal({ qualificationId: id, jobId, cleanupVerified: true as const, status: "recovered" as const, recoveredAt: clock(), operator: engagementId(operator, "cleanup operator"), environmentDigest: environment.environmentDigest });
      this.db.run("INSERT INTO offline_assessment_worker_recovery VALUES(?,?,?)", jobId, receipt.digest, JSON.stringify(receipt));
      this.db.run("UPDATE offline_assessment_workers SET status='recovered',cleanup_verified=1 WHERE job_id=?", jobId);
      return receipt;
    }).immediate();
  }

  private validateWorkerProof(row: WorkerRow, result: OfflineResult, receipt: WorkerReceipt): Sha256Digest {
    const binding = this.toolBinding(row.job_id);
    const route = binding ? this.toolRoute(result.qualificationId, binding.kind) : null;
    if (binding && (binding.purpose !== "assessment" || !route?.review || route.review.digest !== binding.reviewDigest || route.manifest.digest !== binding.manifestDigest || route.manifest.imageId !== row.image_id || route.manifest.environmentDigest !== row.environment_digest || route.manifest.runtimeDigest !== binding.runtimeDigest || receipt.bindingDigest !== binding.digest)) throw new Error("Offline worker reviewed tool route receipt mismatch.");
    if (row.status !== "verified" || row.cleanup_verified !== 1 || receipt.status !== "verified" || !receipt.cleanupVerified ||
        receipt.qualificationId !== result.qualificationId || receipt.jobId !== row.job_id || receipt.resultDigest !== result.digest || row.result_digest !== result.digest ||
        receipt.manifestDigest !== (route?.manifest.digest ?? OFFLINE_CONTROL_TOOL_DIGEST) || receipt.manifestDigest !== row.manifest_digest || receipt.sourceDigest !== (binding?.sourceDigest ?? OFFLINE_CONTROL_WORKER_SOURCE_DIGEST) ||
        receipt.imageId !== row.image_id || receipt.environmentDigest !== row.environment_digest || receipt.inputDigest !== row.input_digest ||
        receipt.inputDigest !== hashCanonicalValue(workerCounts(result)) || !receipt.outputDigest) throw new Error("Offline worker receipt binding mismatch.");
    engagementHash(receipt.outputDigest, "worker output digest");
    return hashCanonicalValue({ manifest: receipt.manifestDigest, environment: receipt.environmentDigest, image: receipt.imageId, receipt: receipt.digest });
  }

  private verifiedToolProofs(id: string, result: OfflineResult, now: string) {
    const proofs: Partial<Record<OfflineToolKind, Sha256Digest>> = {};
    const routes = { command: this.toolRoute(id, "command"), mcp: this.toolRoute(id, "mcp") };
    const latest = new Map<OfflineToolKind, WorkerRow>();
    for (const row of this.workers(id)) {
      if (row.result_digest !== result.digest) continue;
      const binding = this.toolBinding(row.job_id);
      if (!binding || binding.purpose === "assessment") latest.set(binding?.kind ?? "python", row);
    }
    for (const [kind, row] of latest) {
      if (row.status !== "verified") continue;
      const receipt = openSealed<WorkerReceipt>({ digest: row.receipt_digest ?? "", payload: row.payload }, "Offline worker receipt");
      if (kind === "python") {
        if (Object.values(routes).some(route => route?.review && (route.manifest.imageId !== row.image_id ||
            route.manifest.environmentDigest !== row.environment_digest || route.manifest.runtimeDigest !== receipt.pythonRuntime?.runtimeDigest ||
            route.manifest.interpreterVersion !== receipt.pythonRuntime?.interpreterVersion))) continue;
      } else {
        const review = routes[kind]?.review;
        if (!review || review.admissionDigest !== result.admissionDigest || review.reviewedAt > now || review.validUntil <= now) continue;
      }
      proofs[kind] = this.validateWorkerProof(row, result, receipt);
    }
    return proofs;
  }

  autonomousEligible(id: string, digest: unknown, operator: unknown, now: string) {
    const { admission } = this.active(id, digest, operator, now);
    this.requireCleanWorkerState(id);
    const modelRoute = this.modelRoute(id);
    if (!modelRoute || !offlineModelRouteCurrent(modelRoute, admission, now) || modelRoute.protocolDigest !== OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST || this.models.status(id).unresolved) throw new Error("Autonomous assessment requires the exact current reviewed local model route without unresolved physical attempts.");
    const command = this.currentToolRoute(id, "command", admission, now), mcp = this.currentToolRoute(id, "mcp", admission, now);
    if (command.manifest.environmentDigest !== mcp.manifest.environmentDigest || command.manifest.imageId !== mcp.manifest.imageId || command.manifest.runtimeDigest !== mcp.manifest.runtimeDigest || command.manifest.interpreterVersion !== mcp.manifest.interpreterVersion) throw new Error("Autonomous tool routes must share the exact qualified isolated worker environment.");
    return { workerImage: command.manifest.imageId, workerEnvironment: command.manifest.environmentDigest, runtimeDigest: command.manifest.runtimeDigest, interpreterVersion: command.manifest.interpreterVersion };
  }

  private cognitiveParticipation(result: OfflineResult, model: NonNullable<ReturnType<OfflineModelExecutionLedger["proof"]>>, admission: OfflineAdmission) {
    return { hal: model.participants[0]!.digest, sal: model.participants[1]!.digest, ae35: hashCanonicalValue(result.cognition.context), discovery: hashCanonicalValue(result.cognition.discovery), mathematics: hashCanonicalValue(result.cognition.mathematics), knowledge: hashCanonicalValue(result.cognition.knowledge), learning: hashCanonicalValue({ state: result.cognition.learning, forecast: result.forecast }), chandra: admission.digest, monolith: result.digest };
  }

  private currentAutonomousProof(id: string, admission: OfflineAdmission, result: OfflineResult, now: string,
    checked?: { model: ReturnType<OfflineModelExecutionLedger["proof"]>; tools: Partial<Record<OfflineToolKind, Sha256Digest>> }): AutonomousProof | null {
    const row = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_autonomous_assessments WHERE qualification_id=? AND result_digest=?").get(id, result.digest);
    if (!row) return null;
    const proof = openSealed<AutonomousProof>(row, "Autonomous offline assessment");
    if (proof.qualificationId !== id || proof.admissionDigest !== admission.digest || proof.resultDigest !== result.digest || proof.inputDigest !== result.inputDigest || proof.outcome !== result.summary.outcome || proof.evidenceClass !== result.summary.evidenceClass || (proof.schemaVersion !== "offline-autonomous-assessment-v1" && proof.schemaVersion !== "offline-autonomous-assessment-v2")) throw new Error("Autonomous assessment receipt scope mismatch.");
    const modelRoute = this.modelRoute(id);
    if (!modelRoute || !offlineModelRouteCurrent(modelRoute, admission, now) || this.models.status(id).unresolved) return null;
    // Only private callers within this transaction can supply already validated receipts.
    const model = checked ? checked.model : this.models.proof({ qualificationId: id, admissionDigest: admission.digest, operator: admission.operator, resultDigest: result.digest }, now);
    const tools = checked ? checked.tools : this.verifiedToolProofs(id, result, now);
    if (!model || model.digest !== proof.modelRunDigest || hashCanonicalValue(tools) !== hashCanonicalValue(proof.toolProofs)) return null;
    if (proof.schemaVersion === "offline-autonomous-assessment-v2" && (!proof.componentStates ||
        hashCanonicalValue(proof.componentStates) !== hashCanonicalValue(componentStates(result)))) throw new Error("Offline participation states mismatch.");
    if (hashCanonicalValue(this.cognitiveParticipation(result, model, admission)) !== hashCanonicalValue(proof.cognitiveParticipation)) throw new Error("Autonomous cognitive participation proof mismatch.");
    return proof;
  }

  recordAutonomousProof(id: string, digest: unknown, operator: unknown, resultDigest: unknown, clock: () => string): AutonomousProof {
    return this.db.transaction(() => {
      const now = clock(), { qualification, admission } = this.active(id, digest, operator, now);
      this.autonomousEligible(id, digest, operator, now);
      const result = this.currentResult(id, qualification, admission, resultDigest), tools = this.verifiedToolProofs(id, result, now);
      const model = this.models.proof({ qualificationId: id, admissionDigest: admission.digest, operator: admission.operator, resultDigest: result.digest }, now);
      if (!model || !tools.python || !tools.command || !tools.mcp) throw new Error("Autonomous assessment lacks independently verified model or reviewed tool receipts.");
      const prior = this.currentAutonomousProof(id, admission, result, now, { model, tools });
      if (prior) return prior;
      if (this.db.query("SELECT 1 FROM offline_autonomous_assessments WHERE qualification_id=? AND result_digest=?").get(id, result.digest)) throw new Error("A previous immutable autonomous edition exists; use fresh authorization for changed qualification proof.");
      const proof = seal({ schemaVersion: "offline-autonomous-assessment-v2" as const, componentStates: componentStates(result), qualificationId: id, admissionDigest: admission.digest, resultDigest: result.digest, inputDigest: result.inputDigest,
        outcome: result.summary.outcome, evidenceClass: result.summary.evidenceClass, toolProofs: { python: tools.python, command: tools.command, mcp: tools.mcp }, modelRunDigest: model.digest,
        cognitiveParticipation: this.cognitiveParticipation(result, model, admission), completedAt: now });
      this.db.run("INSERT INTO offline_autonomous_assessments VALUES(?,?,?,?)", id, result.digest, proof.digest, JSON.stringify(proof));
      return proof;
    }).immediate();
  }

  private purgeContent(id: string, now: string): void {
    this.db.run("UPDATE offline_assessment_reads SET payload=NULL WHERE qualification_id=?", id);
    for (const table of ["offline_autonomous_assessments", "offline_assessment_results", "offline_assessment_reports", "offline_assessment_linked_reports", "offline_assessment_forecasts", "offline_assessment_retests", "offline_assessment_critiques"]) this.db.run(`UPDATE ${table} SET payload=NULL WHERE qualification_id=?`, id);
    this.models.purge(id);
    this.db.run("UPDATE offline_assessment_admissions SET purged_at=? WHERE qualification_id=? AND purged_at IS NULL", now, id);
    this.db.run("UPDATE offline_assessment_reads SET status='interrupted' WHERE qualification_id=? AND status='reserved'", id);
  }

  purge(id: string, operator: unknown, confirmed: boolean, clock: () => string) {
    return this.db.transaction(() => {
      const now = clock(), qualification = this.qualifications.status(id, now);
      const { purgedAt } = this.admission(id);
      if (!confirmed || engagementId(operator, "retention operator") !== qualification.scope.operatorIdentity) throw new Error("Explicit scoped retention confirmation required.");
      if (!purgedAt) this.purgeContent(id, now);
      return { qualificationId: id, purgedAt: purgedAt ?? now, sourceFilesRemoved: false };
    }).immediate();
  }

  sweepRetention(clock: () => string) {
    return this.db.transaction(() => {
      const now = clock();
      const rows = this.db.query<{ qualification_id: string }>("SELECT qualification_id FROM offline_assessment_admissions WHERE purged_at IS NULL").all();
      const expired = rows.filter(row => now >= this.qualifications.status(row.qualification_id, now).scope.dataHandling.retainUntil);
      for (const row of expired) { this.admission(row.qualification_id); this.purgeContent(row.qualification_id, now); }
      return { purgedQualificationIds: expired.map(row => row.qualification_id), sweptAt: now, sourceFilesRemoved: false };
    }).immediate();
  }

  status(id: string, operator: unknown, clock: () => string) {
    return this.db.transaction(() => {
      const now = clock(), qualification = this.qualifications.status(id, now);
      if (engagementId(operator, "status operator") !== qualification.scope.operatorIdentity) throw new Error("Exact status operator required.");
      const { admission, purgedAt } = this.admission(id);
      if (!purgedAt && now >= qualification.scope.dataHandling.retainUntil) this.purgeContent(id, now);
      const retained = this.admission(id);
      const reads = this.reads(id).map(({ payload: _payload, ...metadata }) => ({ ...metadata, labReceipt: this.labReceipt(metadata.attempt_id) }));
      const reports = this.db.query<{ digest: string; result_digest: string }>(`SELECT digest,result_digest FROM (
        SELECT digest,result_digest,rowid AS seq,0 AS edition FROM offline_assessment_reports WHERE qualification_id=?1
        UNION ALL SELECT digest,result_digest,rowid,1 FROM offline_assessment_linked_reports WHERE qualification_id=?1
      ) ORDER BY edition,seq`).all(id);
      let result: OfflineResult | null = null;
      if (!retained.purgedAt && qualification.status === "recorded" && !reads.some(row => row.status === "reserved")) {
        const inputs = this.currentInputs(id, qualification, admission);
        const row = this.db.query<PayloadRow>("SELECT digest,payload FROM offline_assessment_results WHERE qualification_id=? AND input_digest=?").get(id, inputs.inputDigest);
        if (row) result = openSealed<OfflineResult>(row, "Offline result");
      }
      const workers = this.workers(id), cleanupUnresolved = workers.some(row => row.status === "reserved" || row.status === "cleanup-unverified") || reads.some(row => row.status === "cleanup-unverified" || (row.status === "interrupted" && qualification.scope.dataHandling.acquisition === "owned-lab-read-only"));
      const toolRoutes = { command: this.toolRoute(id, "command"), mcp: this.toolRoute(id, "mcp") };
      const workerProofs = result && !cleanupUnresolved ? this.verifiedToolProofs(id, result, now) : {};
      const workerRouteDigest = Object.keys(workerProofs).length > 1 ? hashCanonicalValue(workerProofs) : Object.values(workerProofs)[0] ?? null;
      const modelRoute = this.modelRoute(id), modelStatus = this.models.status(id);
      const modelProof = modelRoute && result && !cleanupUnresolved && !modelStatus.unresolved && result.summary.expectedEventCount > 0 && offlineModelRouteCurrent(modelRoute, admission, now) && modelRoute.protocolDigest === OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST ? this.models.proof({ qualificationId: id, admissionDigest: admission.digest, operator: admission.operator, resultDigest: result.digest }, now) : null;
      return { qualificationId: id, qualificationStatus: qualification.status, admission, purgedAt: retained.purgedAt, reads, result, reports, workerRouteDigest, workerProofs, toolRoutes, cleanupUnresolved, modelRoute, modelStatus, modelProof, autonomousProof: result && !cleanupUnresolved ? this.currentAutonomousProof(id, admission, result, now, { model: modelProof, tools: workerProofs }) : null,
        workers: workers.map(({ payload: _payload, ...metadata }) => metadata) };
    }).immediate();
  }
}
