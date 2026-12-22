import { lstatSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { hashCanonicalValue, sha256Digest } from "../src/contracts/canonical.ts";
import { engagementHash } from "../src/contracts/engagement.ts";
import { MonolithStore } from "../src/monolith/index.ts";

// Only the self-owned program-created benign event lab, no target selection.
// This rehearsal uses controlled-synthetic document declarations; actual
// organizational authorization, review and field qualification remain external.
const [imageInput, model, modelDigestInput, confirmation, ...extra] = process.argv.slice(2);
if (!model || confirmation !== "--confirm-owned-lab" || extra.length || /(?:^|[-:])cloud$/i.test(model)) throw new Error("Usage: bun run scripts/verify-offline-autonomous-lab.ts <local-worker-image> <local-model> <model-digest> --confirm-owned-lab");
const image = engagementHash(imageInput, "worker image"), modelDigest = engagementHash(modelDigestInput, "model identity");
const installed = process.env.ODYSSEY_INSTALLED_LAUNCHER;
if (installed && (!isAbsolute(installed) || !lstatSync(installed).isFile())) throw new Error("An exact installed Odyssey launcher path is required.");
const root = mkdtempSync(join(tmpdir(), "odyssey-eng10-14-owned-lab-")), db = join(root, "assessment.sqlite"), cli = join(import.meta.dir, "../src/cli/index.ts");
const operator = "controlled-lab-operator", reviewer = "controlled-lab-reviewer";
function call(command: string, ...args: string[]) {
  const process = Bun.spawnSync({ cmd: [...(installed ? [installed] : ["bun", "--no-env-file", "run", cli]), "engagement", command, ...args], stdout: "pipe", stderr: "pipe" });
  const output = new TextDecoder().decode(process.stdout), error = new TextDecoder().decode(process.stderr);
  if (process.exitCode !== 0) throw new Error(`${command} failed with status ${process.exitCode}: ${error || output.slice(0, 1000)}`);
  return JSON.parse(output);
}
function file(name: string, value: unknown) {
  const path = join(root, name), raw = JSON.stringify(value);
  writeFileSync(path, raw, { mode: 0o600 });
  return { path, digest: sha256Digest(raw) };
}
const protocol = call("offline-model-protocol");
const journeys = [];
async function qualify(id: string, scenario: string, expected: string, original?: { id: string; reportDigest: string }) {
  const capturedAt = new Date().toISOString(), validFrom = new Date(Date.now() - 60_000).toISOString(), validUntil = new Date(Date.now() + 60 * 60_000).toISOString();
  const spec = file(`${id}-spec.json`, { scenario, artifactId: "lab-telemetry", assetId: "owned-control-lab", capturedAt });
  const plan = call("offline-lab-plan", "--lab-spec-file", spec.path, "--lab-spec-file-digest", spec.digest);
  if (plan.classification !== "controlled-synthetic" || plan.executionAuthorized !== false) throw new Error("Lab plan boundary changed.");
  const authorization = file(`${id}-authorization.json`, { purpose: "Controlled synthetic qualification of Odyssey's program-owned loopback event channels only", id, operator, reviewer, validFrom, validUntil,
    method: plan.method, specDigest: plan.pin.labSpecDigest, artifactHash: plan.pin.contentHash, localNumericModel: model, modelDigest, workerImage: image, allowedTools: ["python", "command", "mcp"], classification: "controlled-synthetic-rehearsal-declaration" });
  const scope = { schemaVersion: "assessment-qualification-scope-v1", qualificationId: id, operatorIdentity: operator, ownerIdentity: reviewer, stopContactIdentity: "controlled-lab-stop",
    environment: "authorized-lab", kind: "blue-teaming", objectiveId: "owned-control-coverage", method: "offline-control-evidence-v1",
    authorization: { referenceId: `${id}-authorization`, documentDigest: authorization.digest, approvedBy: reviewer, validFrom, validUntil }, assetIds: ["owned-control-lab"], excludedAssetIds: ["external-systems"], artifacts: [plan.pin],
    dataHandling: { classification: "controlled-synthetic", providerDelivery: "minimized-local-reviewed", acquisition: "owned-lab-read-only", retainUntil: new Date(Date.now() + 2 * 60 * 60_000).toISOString() }, limits: { artifacts: 1, bytes: 4096 } };
  const scopeFile = file(`${id}-scope.json`, scope), preflight = call("preflight", "--scope-file", scopeFile.path);
  const common = ["--db", db, "--qualification", id], recorded = call("qualify", "--db", db, "--scope-file", scopeFile.path, "--scope-digest", preflight.scopeDigest, "--operator", operator, "--confirm-scope");
  const admission = call("offline-admit", ...common, "--receipt-digest", recorded.receiptDigest, "--operator", operator, "--reviewer", reviewer, "--authorization-file", authorization.path, "--confirm-admission");
  const active = [...common, "--admission-digest", admission.digest, "--operator", operator];
  if (original) call("offline-retest", ...active, "--original-qualification", original.id, "--original-report-digest", original.reportDigest, "--confirm-retest");
  call("offline-forecast", ...active, "--probability", "0.5");
  for (const kind of ["command", "mcp"] as const) {
    const qualified = call("offline-tool-qualify", ...active, "--tool-kind", kind, "--worker-image", image, "--confirm-offline-tool");
    if (qualified.status !== "verified" || !qualified.receipt.cleanupVerified) throw new Error(`Native ${kind} qualification failed.`);
    const review = file(`${id}-${kind}-review.json`, { schemaVersion: "offline-control-tool-review-v1", qualificationId: id, admissionDigest: admission.digest, reviewer,
      kind, manifestDigest: qualified.qualified.manifest.digest, projection: "offline-control-counts-v1", validUntil });
    call("offline-tool-review", ...active, "--tool-kind", kind, "--reviewer", reviewer, "--tool-review-file", review.path, "--tool-review-digest", review.digest, "--confirm-tool-route");
  }
  const modelReview = file(`${id}-model-review.json`, { schemaVersion: "offline-local-model-review-v1", qualificationId: id, admissionDigest: admission.digest, reviewer,
    model, modelDigest, runtime: protocol.runtime, projection: protocol.projection, protocolDigest: protocol.protocolDigest,
    environmentReviewDigest: hashCanonicalValue({ classification: "controlled-synthetic-route-declaration", environment: "owned-loopback-lab", modelDigest, protocol: protocol.protocolDigest }), validUntil, maxPhysicalRequests: 24 });
  const modelRoute = call("offline-model-review", ...active, "--reviewer", reviewer, "--model-review-file", modelReview.path, "--model-review-digest", modelReview.digest, "--confirm-model-route");
  const autonomous = call("offline-autonomous", ...active, "--worker-image", image, "--lab-spec-file", spec.path, "--lab-spec-file-digest", spec.digest, "--confirm-autonomous");
  const expectedStates = { hal: "verified", sal: "verified", ae35: "compiled", discovery: "evaluated", mathematics: "computed",
    knowledge: "selected", learning: expected === "inconclusive" ? "unscored" : "scored", chandra: "authorized", monolith: "persisted" };
  if (autonomous.status !== "verified" || autonomous.result.summary.outcome !== expected || autonomous.result.summary.evidenceClass !== "controlled-synthetic" ||
      autonomous.result.forecast?.brierScore !== (expected === "inconclusive" ? null : 0.25) ||
      hashCanonicalValue(autonomous.receipt.componentStates) !== hashCanonicalValue(expectedStates) ||
      !Object.keys(expectedStates).every(key => /^sha256:[a-f0-9]{64}$/.test(autonomous.receipt.cognitiveParticipation[key])) ||
      !["python", "command", "mcp"].every(key => /^sha256:[a-f0-9]{64}$/.test(autonomous.receipt.toolProofs[key])))
    throw new Error("Autonomous assessment component states or verification receipts differ from the controlled scenario.");
  const status = call("offline-status", ...common, "--operator", operator), lab = status.reads[0]?.labReceipt;
  if (status.modelProof?.status !== "verified" || status.modelProof.participants.some((p: { status: string }) => p.status !== "verified") || !lab || lab.requestCount !== 1 || lab.targetRequestCount !== 1 || lab.targetAcceptedCount !== 1 || !lab.cleanupVerified || status.cleanupUnresolved || status.modelStatus.unresolved || status.autonomousProof?.digest !== autonomous.receipt.digest) throw new Error("Physical receipts or model proof are incomplete.");
  if (original && autonomous.result.retest?.outcome !== "resolved") throw new Error("The fresh comparable lab retest did not resolve the original reviewed gap.");
  const report = call("offline-review", ...common, "--admission-digest", admission.digest, "--result-digest", autonomous.result.digest, "--reviewer", reviewer, "--conclusion", expected, "--confirm-review");
  const replay = call("offline-report", ...common, "--operator", operator, "--report-digest", report.digest);
  if (hashCanonicalValue(report) !== hashCanonicalValue(replay) || report.autonomousProofDigest !== autonomous.receipt.digest) throw new Error("Reviewed report and autonomy lineage did not replay.");
  const readiness = call("offline-readiness", ...common, "--operator", operator);
  if (!readiness.labQualificationVerified || readiness.autonomousProofDigest !== autonomous.receipt.digest || readiness.gate.releaseReviewReady || readiness.gate.executionAuthorized || readiness.gate.realWorldQualificationVerified || !readiness.gate.releaseBlockers.includes("controlled-lab-only")) throw new Error("Release gate failed to distinguish owned lab proof from organizational field qualification.");
  const record = { id, scenario, expected, actual: autonomous.result.summary.outcome, comparison: autonomous.result.retest, forecast: autonomous.result.forecast, authorizationDigest: authorization.digest, admission: admission.digest, modelRoute: modelRoute.digest,
    acquisition: lab, modelRun: status.modelProof.digest, modelParticipants: status.modelProof.participants.map((p: { role: string; status: string; attempts: { status: string; providerUsage: unknown }[]; digest: string }) => ({ role: p.role, status: p.status, attempts: p.attempts.map(a => ({ status: a.status, providerUsage: a.providerUsage })), digest: p.digest })), physicalModelCalls: status.modelStatus.physicalRequests,
    workerProofs: autonomous.receipt.toolProofs, componentStates: autonomous.receipt.componentStates, cognitiveParticipation: autonomous.receipt.cognitiveParticipation, autonomousProof: autonomous.receipt.digest, reviewedReport: report.digest, reportReplay: true, labQualified: readiness.labQualificationVerified, fieldReleaseReady: readiness.gate.releaseReviewReady };
  journeys.push(record); console.log(JSON.stringify({ journey: record }));
  return { id, reportDigest: report.digest };
}
console.log(JSON.stringify({ root, classification: "controlled-synthetic", image, model, modelDigest, protocolDigest: protocol.protocolDigest }));
const original = await qualify("owned-lab-gap", "detector-limited-v1", "gap");
await qualify("owned-lab-retest", "baseline-v1", "covered", original);
await qualify("owned-lab-incomplete", "observer-limited-v1", "inconclusive");
const store = new MonolithStore({ dbPath: db });
try { if (store.listMissions().length !== 0) throw new Error("Offline lab evidence leaked into generic mission records."); } finally { store.close(); }
const body = { schemaVersion: "offline-autonomous-owned-lab-qualification-v1", invocation: installed ? "installed-launcher" : "source-cli", classification: "controlled-synthetic", model, modelDigest, image, protocolDigest: protocol.protocolDigest, journeys, allVerified: true, genericMissions: 0, fieldReleaseVerified: false };
const report = { ...body, digest: hashCanonicalValue(body) }; writeFileSync(join(root, "qualification.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ root, ...report }));
