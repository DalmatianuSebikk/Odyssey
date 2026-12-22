import { lstatSync } from "node:fs";
import { OFFLINE_CONTROL_EVIDENCE_CONTRACT_DIGEST, OFFLINE_CONTROL_PRODUCER_DIGEST, summarizeOfflineControlTelemetry } from "../contracts/offline-control-evidence.ts";
import { hashCanonicalValue } from "../contracts/canonical.ts";
import { strictRecord, engagementHash, engagementId } from "../contracts/engagement.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import { runOfflineControlBenchmark, replayOfflineControlBenchmark } from "../evaluation/assessment/offline-control-benchmark.ts";
import { evaluateOfflineControlRelease } from "../evaluation/assessment/offline-control-release.ts";
import { prepareOfflineControlLab } from "../execution/offline-control-lab.ts";
import { readExactOfflineFile } from "../execution/offline-evidence.ts";
import { DockerPythonWorker } from "../execution/python-worker.ts";
import { OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST } from "../harness/offline-control-cognition.ts";
import { OFFLINE_MODEL_PROJECTION, OFFLINE_MODEL_RUNTIME, OFFLINE_MODEL_INVENTORY_ENDPOINT, OFFLINE_MODEL_INFERENCE_ENDPOINT } from "../chandra/offline-model-route.ts";
import { runOfflineAutonomousAssessment } from "../harness/offline-autonomous.ts";
import { runOfflineModelAssessment } from "../harness/offline-model-assessment.ts";
import { qualifyOfflineToolWithWorker, verifyOfflineControlWithWorker } from "../harness/offline-control-worker.ts";
import { MonolithStore } from "../monolith/index.ts";
import { defaultDatabasePath } from "./database.ts";
import type { CliIo, CliExecutionResult, ParsedArgs } from "./main.ts";

const common = ["qualification", "db"];
const active = [...common, "admission-digest", "operator"];
const commands: Readonly<Record<string, { flags: readonly string[]; confirm?: string }>> = {
  "offline-admit": { flags: [...common, "receipt-digest", "operator", "reviewer", "authorization-file"], confirm: "confirm-admission" },
  "offline-lab-plan": { flags: ["lab-spec-file", "lab-spec-file-digest"] },
  "offline-lab-acquire": { flags: [...active, "lab-spec-file", "lab-spec-file-digest"], confirm: "confirm-lab-acquisition" },
  "offline-import": { flags: [...active, "artifact", "artifact-file"] },
  "offline-recover-read": { flags: active },
  "offline-forecast": { flags: [...active, "probability"] },
  "offline-assess": { flags: active },
  "offline-status": { flags: [...common, "operator"] },
  "offline-review": { flags: [...common, "admission-digest", "result-digest", "reviewer", "conclusion"], confirm: "confirm-review" },
  "offline-report": { flags: [...common, "operator", "report-digest"] },
  "offline-retest": { flags: [...active, "original-qualification", "original-report-digest"], confirm: "confirm-retest" },
  "offline-purge": { flags: [...common, "operator"], confirm: "confirm-purge" },
  "offline-benchmark": { flags: [] },
  "offline-retention-sweep": { flags: ["db"] },
  "offline-readiness": { flags: [...common, "operator", "review-file", "review-file-digest"] },
  "offline-model-recover": { flags: [...common, "operator", "model-session"], confirm: "confirm-model-recovery" },
  "offline-model-protocol": { flags: [] },
  "offline-model-run": { flags: [...active, "result-digest"], confirm: "confirm-model-run" },
  "offline-model-review": { flags: [...active, "reviewer", "model-review-file", "model-review-digest"], confirm: "confirm-model-route" },
  "offline-tool-qualify": { flags: [...active, "tool-kind", "worker-image"], confirm: "confirm-offline-tool" },
  "offline-tool-review": { flags: [...active, "tool-kind", "reviewer", "tool-review-file", "tool-review-digest"], confirm: "confirm-tool-route" },
  "offline-autonomous": { flags: [...active, "worker-image", "lab-spec-file", "lab-spec-file-digest"], confirm: "confirm-autonomous" },
  "offline-tool-verify": { flags: [...active, "result-digest", "worker-image", "tool-kind"], confirm: "confirm-offline-tool" },
  "offline-recover-tool": { flags: [...common, "operator", "job-id", "worker-image"], confirm: "confirm-offline-tool" },
};

export function isOfflineAssessmentCommand(command: string | null): boolean {
  return command !== null && Object.hasOwn(commands, command);
}

export function hasOfflineAssessmentOptions(parsed: ParsedArgs): boolean {
  return ["admission-digest", "authorization-file", "artifact-file", "original-qualification", "original-report-digest", "result-digest", "review-file", "review-file-digest", "model-review-file", "model-review-digest", "lab-spec-file", "lab-spec-file-digest", "tool-kind", "tool-review-file", "tool-review-digest", "model-session", "conclusion", "job-id"].some(flag => parsed.flags.has(flag)) ||
    Object.values(commands).some(command => command.confirm && parsed.booleans.has(command.confirm));
}

export async function runOfflineAssessmentCommand(parsed: ParsedArgs, io: CliIo, now: () => string): Promise<CliExecutionResult> {
  try {
    const command = parsed.subcommand!;
    const spec = commands[command]!;
    if (parsed.operand || [...parsed.booleans].some(flag => flag !== "json" && flag !== spec.confirm) ||
        [...parsed.flags].some(([flag, values]) => !spec.flags.includes(flag) || values.length !== 1)) throw new Error("Unexpected offline assessment option.");
    const get = (flag: string) => parsed.flags.get(flag)?.at(-1);
    const require = (flag: string) => {
      const value = get(flag);
      if (!value) throw new Error(`Offline assessment requires --${flag}.`);
      return value;
    };
    if (spec.confirm && !parsed.booleans.has(spec.confirm)) throw new Error(`Explicit --${spec.confirm} is required.`);
    const labSpec = () => strictJson(new TextDecoder("utf-8", { fatal: true }).decode(readExactOfflineFile(require("lab-spec-file"), engagementHash(require("lab-spec-file-digest"), "lab specification file digest"), 8192)));
    if (command === "offline-model-protocol") {
      io.stdout(JSON.stringify({ protocolDigest: OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST, projection: OFFLINE_MODEL_PROJECTION, runtime: OFFLINE_MODEL_RUNTIME, inventoryEndpoint: OFFLINE_MODEL_INVENTORY_ENDPOINT, inferenceEndpoint: OFFLINE_MODEL_INFERENCE_ENDPOINT, maxPhysicalRequests: 24, executionAuthorized: false }, null, 2));
      return { exitCode: 0 };
    }
    function reviewedKind() { const kind = require("tool-kind"); if (kind !== "command" && kind !== "mcp") throw new Error("Review or qualify a named command or MCP tool route."); return kind; }
    if (command === "offline-lab-plan") {
      const plan = prepareOfflineControlLab(labSpec());
      io.stdout(JSON.stringify({ ...plan, pin: { ...plan.pin, labSpecDigest: hashCanonicalValue(plan.spec) }, executionAuthorized: false }, null, 2));
      return { exitCode: 0 };
    }
    if (command === "offline-benchmark") {
      const report = await runOfflineControlBenchmark(summarizeOfflineControlTelemetry, "candidate-producer", OFFLINE_CONTROL_PRODUCER_DIGEST);
      replayOfflineControlBenchmark(report);
      io.stdout(JSON.stringify(report, null, 2));
      return { exitCode: report.controlledTargetsMet ? 0 : 1 };
    }
    const databasePath = get("db") ?? defaultDatabasePath();
    if (!lstatSync(databasePath).isFile()) throw new Error("An existing regular qualification database is required.");
    const store = new MonolithStore({ dbPath: databasePath });
    try {
      const ledger = store.engagements.offline;
      if (command === "offline-retention-sweep") { io.stdout(JSON.stringify(ledger.sweepRetention(now), null, 2)); return { exitCode: 0 }; }
      const id = engagementId(require("qualification"), "qualification ID");
      const digest = get("admission-digest"), operator = get("operator");
      let result: unknown;
      if (command === "offline-admit") result = ledger.admit(id, require("receipt-digest"), require("operator"), require("reviewer"), true, require("authorization-file"), now);
      else if (command === "offline-lab-acquire") result = await ledger.acquireLabArtifact(id, digest, operator, labSpec(), now);
      else if (command === "offline-import") result = ledger.importArtifact(id, digest, operator, require("artifact"), require("artifact-file"), now);
      else if (command === "offline-recover-read") result = ledger.recoverReads(id, digest, operator, now);
      else if (command === "offline-forecast") {
        const raw = require("probability");
        if (!/^(?:0(?:\.[0-9]+)?|1(?:\.0+)?)$/.test(raw)) throw new Error("Forecast probability must be between zero and one.");
        result = ledger.forecast(id, digest, operator, Number(raw), now);
      } else if (command === "offline-assess") result = ledger.assess(id, digest, operator, now);
      else if (command === "offline-status") result = ledger.status(id, require("operator"), now);
      else if (command === "offline-review") result = ledger.review(id, digest, require("result-digest"), require("reviewer"), require("conclusion"), true, now);
      else if (command === "offline-report") result = ledger.report(id, require("report-digest"), require("operator"), now());
      else if (command === "offline-retest") result = ledger.linkRetest(id, digest, require("original-qualification"), require("original-report-digest"), operator, true, now);
      else if (command === "offline-purge") result = ledger.purge(id, require("operator"), true, now);
      else if (command === "offline-readiness") {
        const at = now(), qualification = store.engagements.qualifications.status(id, at);
        const status = ledger.status(id, require("operator"), () => at);
        const benchmark = await runOfflineControlBenchmark(summarizeOfflineControlTelemetry, "candidate-producer", OFFLINE_CONTROL_PRODUCER_DIGEST);
        const profile = { schemaVersion: "offline-control-release-profile-v1", profileId: id, method: qualification.scope.method, environment: qualification.scope.environment,
          scopeReceiptDigest: qualification.receiptDigest, admissionReceiptDigest: status.admission.digest, producerDigest: OFFLINE_CONTROL_PRODUCER_DIGEST,
          evidenceContractDigest: OFFLINE_CONTROL_EVIDENCE_CONTRACT_DIGEST, workerRoute: status.workerRouteDigest ? { kind: "reviewed-isolated", digest: status.workerRouteDigest } :
            { kind: "host-deterministic", digest: null }, modelRoute: status.modelRoute ? { kind: "minimized-local-reviewed", digest: hashCanonicalValue({ route: status.modelRoute.digest, interpretation: status.modelProof?.digest ?? null }) } : { kind: "none", digest: null } };
        let reviews: readonly unknown[] | undefined, pilot: unknown;
        if (get("review-file") || get("review-file-digest")) {
          const bytes = readExactOfflineFile(require("review-file"), engagementHash(require("review-file-digest"), "review packet digest"), 128 * 1024);
          const packet = strictRecord(strictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), ["reviews", "pilot"], "release review packet");
          if (!Array.isArray(packet.reviews)) throw new Error("A review packet requires a review declaration array.");
          reviews = packet.reviews; pilot = packet.pilot;
        }
        const scope = { scopeReceiptDigest: qualification.receiptDigest, admissionReceiptDigest: status.admission.digest, authorizationDocumentDigest: qualification.scope.authorization.documentDigest,
          environment: qualification.scope.environment, method: qualification.scope.method, ownerIdentity: qualification.scope.ownerIdentity, operatorIdentity: qualification.scope.operatorIdentity,
          stopContactIdentity: qualification.scope.stopContactIdentity, validFrom: qualification.scope.authorization.validFrom,
          validUntil: qualification.scope.authorization.validUntil < qualification.scope.dataHandling.retainUntil ? qualification.scope.authorization.validUntil : qualification.scope.dataHandling.retainUntil,
          revokedAt: qualification.revocation?.revokedAt ?? status.purgedAt ?? (status.qualificationStatus !== "recorded" ? at : null) };
        result = { profile, benchmarkDigest: benchmark.digest, labQualificationVerified: qualification.scope.environment === "authorized-lab" && qualification.scope.dataHandling.classification === "controlled-synthetic" && status.autonomousProof !== null, autonomousProofDigest: status.autonomousProof?.digest ?? null, gate: evaluateOfflineControlRelease({ benchmark, profile, scope, now: at, pendingRead: status.reads.some(row => row.status === "reserved"), pendingCleanup: status.cleanupUnresolved, pendingModelOutcome: status.modelStatus.unresolved, modelProofMissing: status.admission.providerDelivery === "minimized-local-reviewed" && !status.modelProof, autonomousProofMissing: status.admission.providerDelivery === "minimized-local-reviewed" && !status.autonomousProof, controlledLab: qualification.scope.dataHandling.classification === "controlled-synthetic", ...(reviews ? { reviews } : {}), ...(pilot !== undefined ? { pilot } : {}) }) };
      }
      else if (command === "offline-model-review") result = ledger.reviewModelRoute(id, digest, operator, require("reviewer"), require("model-review-file"), require("model-review-digest"), true, now);
      else if (command === "offline-model-recover") result = ledger.recoverModelSession(id, require("operator"), require("model-session"), true, now);
      else if (command === "offline-model-run") result = await runOfflineModelAssessment(ledger, { qualificationId: id, admissionDigest: require("admission-digest"), resultDigest: require("result-digest"), operator: require("operator") }, now);
      else if (command === "offline-tool-qualify") {
        const kind = reviewedKind();
        ledger.toolQualificationEligible(id, digest, operator, kind, now());
        const worker = await DockerPythonWorker.qualify(engagementHash(require("worker-image"), "worker image"));
        result = await qualifyOfflineToolWithWorker(ledger, worker, { qualificationId: id, admissionDigest: require("admission-digest"), operator: require("operator"), kind }, now);
      }
      else if (command === "offline-tool-review") result = ledger.reviewToolRoute(id, digest, operator, require("reviewer"), reviewedKind(), require("tool-review-file"), require("tool-review-digest"), true, now);
      else if (command === "offline-autonomous") {
        const expected = ledger.autonomousEligible(id, digest, operator, now()), image = engagementHash(require("worker-image"), "worker image");
        if (image !== expected.workerImage) throw new Error("Autonomous assessment requires the exact reviewed worker image.");
        const worker = await DockerPythonWorker.qualify(image);
        result = await runOfflineAutonomousAssessment(ledger, worker, { qualificationId: id, admissionDigest: require("admission-digest"), operator: require("operator"), ...(get("lab-spec-file") || get("lab-spec-file-digest") ? { labSpec: labSpec() } : {}) }, now);
      }
      else if (command === "offline-tool-verify") {
        const kind = !get("tool-kind") || get("tool-kind") === "python" ? "python" : reviewedKind();
        ledger.toolVerificationEligible(id, digest, require("result-digest"), operator, now(), kind);
        const worker = await DockerPythonWorker.qualify(engagementHash(require("worker-image"), "worker image"));
        result = await verifyOfflineControlWithWorker(ledger, worker, { qualificationId: id, admissionDigest: require("admission-digest"), resultDigest: require("result-digest"), operator: require("operator"), kind }, now);
      } else if (command === "offline-recover-tool") {
        // Verify local scope and identity before provisioning the qualified recovery environment.
        const image = engagementHash(require("worker-image"), "worker image");
        ledger.toolRecoveryEligible(id, require("operator"), require("job-id"), image, now());
        const worker = await DockerPythonWorker.qualify(image);
        result = await ledger.recoverTool(id, require("operator"), require("job-id"), worker, now);
      }
      else throw new Error("Unknown offline assessment operation.");
      io.stdout(JSON.stringify(result, null, 2));
      const verifiedOperation = ["offline-model-run", "offline-tool-qualify", "offline-tool-verify", "offline-autonomous"].includes(command);
      return { exitCode: verifiedOperation && (result as { status?: unknown }).status !== "verified" ? 1 : 0 };
    } finally { store.close(); }
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : String(error));
    return { exitCode: 1 };
  }
}
