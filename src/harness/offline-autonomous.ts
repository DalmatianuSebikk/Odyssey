import type { PythonWorker } from "../execution/python-worker.ts";
import { requireReviewedToolWorker } from "../execution/tool-registry.ts";
import type { HalTransport } from "../hal/provider/transport.ts";
import type { OfflineAssessmentLedger } from "../monolith/offline-assessment.ts";
import { verifyOfflineControlWithWorker } from "./offline-control-worker.ts";
import { runOfflineModelAssessment } from "./offline-model-assessment.ts";

/** A bounded control assessment uses the exact operator-reviewed data and tool
 * routes. Model reasoning is independent; every physical effect is host-owned. */
export async function runOfflineAutonomousAssessment(ledger: OfflineAssessmentLedger, worker: PythonWorker, input: { qualificationId: string; admissionDigest: string; operator: string; labSpec?: unknown }, clock: () => string, transport?: HalTransport) {
  const { qualificationId, admissionDigest, operator } = input, environment = requireReviewedToolWorker(worker);
  const reviewed = ledger.autonomousEligible(qualificationId, admissionDigest, operator, clock());
  if (reviewed.workerImage !== environment.imageId || reviewed.workerEnvironment !== environment.environmentDigest ||
      reviewed.runtimeDigest !== environment.runtimeDigest || reviewed.interpreterVersion !== environment.pythonVersion) throw new Error("Autonomous worker environment differs from reviewed tool routes.");
  if (input.labSpec !== undefined) await ledger.acquireLabArtifact(qualificationId, admissionDigest, operator, input.labSpec, clock);
  const result = ledger.assess(qualificationId, admissionDigest, operator, clock);
  const operation = { qualificationId, admissionDigest, operator, resultDigest: result.digest };
  // Reuse a snapshot only until the next await. Dispatch and finalization still revalidate inside the ledger.
  const snapshot = () => {
    const status = ledger.status(qualificationId, operator, clock);
    if (status.result?.digest !== result.digest) throw new Error("Assessment result changed during verification.");
    return status;
  };
  let status = snapshot();
  for (const kind of ["python", "command", "mcp"] as const) {
    if (status.workerProofs[kind]) continue;
    const receipt = await verifyOfflineControlWithWorker(ledger, worker, { ...operation, kind }, clock);
    if (receipt.status !== "verified") return { status: "abstained" as const, result, failedStage: kind, receipt };
    status = snapshot();
  }
  if (result.summary.expectedEventCount === 0) return { status: "abstained" as const, result, failedStage: "no-admissible-model-input" as const };
  const priorModel = status.modelProof;
  const model = priorModel ?? await runOfflineModelAssessment(ledger, operation, clock, transport);
  if (model.status !== "verified") return { status: "abstained" as const, result, failedStage: "model" as const, receipt: model };
  const receipt = ledger.recordAutonomousProof(qualificationId, admissionDigest, operator, result.digest, clock);
  return { status: "verified" as const, result, receipt };
}
