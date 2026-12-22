import type { OfflineAssessmentLedger } from "../monolith/offline-assessment.ts";
import { executeOfflineControlWorker } from "../execution/offline-control-worker.ts";
import { executeOfflineControlTool, OfflineControlToolQualificationError, qualifyOfflineControlTool, type OfflineControlToolKind, type OfflineControlToolManifest } from "../execution/offline-control-tools.ts";
import type { PythonWorker } from "../execution/python-worker.ts";

type ScopedInput = { qualificationId: string; admissionDigest: string; operator: string };

/** A synthetic tool probe reserves a durable worker identity before dispatch.
 * The resulting exact manifest still requires separate named reviewer consent. */
export async function qualifyOfflineToolWithWorker(ledger: OfflineAssessmentLedger, worker: PythonWorker, input: ScopedInput & { kind: OfflineControlToolKind }, clock: () => string) {
  const { qualificationId, admissionDigest, operator, kind } = input;
  const reserved = ledger.reserveToolQualification(qualificationId, admissionDigest, operator, kind, worker, clock);
  const authorized = () => ledger.toolDispatchAllowed(qualificationId, admissionDigest, operator, reserved.jobId, clock());
  const cancellation = new AbortController(), watchdog = setInterval(() => { if (!authorized()) cancellation.abort(); }, 100);
  let manifest: OfflineControlToolManifest | null = null, cleanupVerified = false;
  try { manifest = await qualifyOfflineControlTool(worker, kind, reserved.jobId, authorized, cancellation.signal); cleanupVerified = true; }
  catch (error) { if (error instanceof OfflineControlToolQualificationError) cleanupVerified = error.result.cleanupVerified === true; }
  finally { clearInterval(watchdog); }
  return ledger.finishToolQualification(qualificationId, admissionDigest, operator, reserved.jobId, manifest, cleanupVerified, clock);
}

/** Reserve before execution, recheck at the actual worker boundary, then
 * independently validate the worker output and exact cleanup receipt. */
export async function verifyOfflineControlWithWorker(ledger: OfflineAssessmentLedger, worker: PythonWorker, input: ScopedInput & { resultDigest: string; kind?: "python" | OfflineControlToolKind }, clock: () => string) {
  const { qualificationId, admissionDigest, resultDigest, operator, kind = "python" } = input;
  const reserved = ledger.reserveTool(qualificationId, admissionDigest, resultDigest, operator, worker, clock, kind);
  let output: Awaited<ReturnType<typeof executeOfflineControlWorker>> | null = null;
  const authorized = () => ledger.toolDispatchAllowed(qualificationId, admissionDigest, operator, reserved.jobId, clock());
  const cancellation = new AbortController();
  // Recheck the live scope during the bounded worker execution, not just at
  // dispatch and completion. Revocation/expiry cancels the existing worker.
  const watchdog = setInterval(() => { if (!authorized()) cancellation.abort(); }, 100);
  try {
    output = reserved.manifest ? await executeOfflineControlTool(worker, reserved.jobId, reserved.manifest, reserved.counts, authorized, cancellation.signal) :
      await executeOfflineControlWorker(worker, reserved.jobId, reserved.counts, authorized, cancellation.signal);
  } catch { /* Treat an interrupted/unverifiable worker as unknown cleanup. */ }
  finally { clearInterval(watchdog); }
  return ledger.finishTool(qualificationId, admissionDigest, operator, reserved.jobId, output, clock);
}
