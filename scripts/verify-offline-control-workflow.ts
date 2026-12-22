import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../src/contracts/canonical.ts";
import { engagementHash } from "../src/contracts/engagement.ts";
import { MonolithStore } from "../src/monolith/index.ts";

// A fresh-process rehearsal using only generated synthetic owner/authorization
// metadata and telemetry. This cannot qualify a real owner or environment.
const argv = process.argv.slice(2);
if (argv.length && (argv.length !== 2 || argv[0] !== "--worker-image")) throw new Error("Usage: bun run scripts/verify-offline-control-workflow.ts [--worker-image sha256:<local-image>]");
const image = argv.length ? engagementHash(argv[1], "worker image") : null;
const root = mkdtempSync(join(tmpdir(), "odyssey-offline-control-rehearsal-"));
const db = join(root, "assessment.sqlite"), entry = join((import.meta as { dir: string }).dir, "../src/cli/index.ts");
const operator = "fixture-operator", reviewer = "fixture-owner";
function call(...args: string[]) {
  const result = Bun.spawnSync({ cmd: ["bun", "--no-env-file", "run", entry, "engagement", ...args], stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`Offline rehearsal failed at ${args[0]}: ${new TextDecoder().decode(result.stderr)}`);
  return JSON.parse(new TextDecoder().decode(result.stdout));
}
function prepare(id: string, detections: string[]) {
  const auth = `Controlled qualification rehearsal only: ${id}`, raw = JSON.stringify({ schemaVersion: "offline-control-telemetry-v1", artifactId: "artifact-a", assetId: "fixture-asset",
    capturedAt: new Date().toISOString(), issuedEvents: ["event-1", "event-2", "event-3"], observedEvents: ["event-1", "event-2", "event-3"], detections });
  const scope = { schemaVersion: "assessment-qualification-scope-v1", qualificationId: id, operatorIdentity: operator, ownerIdentity: reviewer, stopContactIdentity: "fixture-contact",
    environment: "authorized-staging", kind: "blue-teaming", objectiveId: "controlled-coverage-rehearsal", method: "offline-control-evidence-v1",
    authorization: { referenceId: `fixture-auth-${id}`, documentDigest: sha256Digest(auth), approvedBy: reviewer, validFrom: new Date(Date.now() - 60000).toISOString(), validUntil: new Date(Date.now() + 3600000).toISOString() },
    assetIds: ["fixture-asset"], excludedAssetIds: ["excluded-fixture"], artifacts: [{ artifactId: "artifact-a", assetId: "fixture-asset", contentHash: sha256Digest(raw), byteLength: new TextEncoder().encode(raw).length, kind: "control-telemetry" }],
    dataHandling: { classification: "declared-sanitized", providerDelivery: "none", retainUntil: new Date(Date.now() + 7200000).toISOString() }, limits: { artifacts: 1, bytes: 4096 } };
  const metadata = join(root, `${id}-scope.json`), authFile = join(root, `${id}-authorization.txt`), artifact = join(root, `${id}-telemetry.json`);
  writeFileSync(metadata, JSON.stringify(scope), { mode: 0o600 }); writeFileSync(authFile, auth, { mode: 0o600 }); writeFileSync(artifact, raw, { mode: 0o600 });
  const candidate = call("preflight", "--scope-file", metadata);
  const receipt = call("qualify", "--scope-file", metadata, "--scope-digest", candidate.scopeDigest, "--operator", operator, "--confirm-scope", "--db", db);
  const admitted = call("offline-admit", "--db", db, "--qualification", id, "--receipt-digest", receipt.receiptDigest, "--operator", operator, "--reviewer", reviewer, "--authorization-file", authFile, "--confirm-admission");
  const base = ["--db", db, "--qualification", id, "--admission-digest", admitted.digest];
  return { id, artifact, admitted, base };
}
const original = prepare("fixture-original", ["event-1", "event-2"]);
call("offline-forecast", ...original.base, "--operator", operator, "--probability", "0.7");
call("offline-import", ...original.base, "--operator", operator, "--artifact", "artifact-a", "--artifact-file", original.artifact);
const before = call("offline-assess", ...original.base, "--operator", operator);
if (before.summary.outcome !== "gap" || before.forecast.brierScore === null) throw new Error("Independent original control result failed.");
const worker = image ? call("offline-tool-verify", ...original.base, "--operator", operator, "--result-digest", before.digest, "--worker-image", image, "--confirm-offline-tool") : null;
if (worker && worker.status !== "verified") throw new Error("Isolated aggregate worker verification did not pass.");
const report = call("offline-review", ...original.base, "--result-digest", before.digest, "--reviewer", reviewer, "--conclusion", "gap", "--confirm-review");
const readiness = call("offline-readiness", "--db", db, "--qualification", original.id, "--operator", operator);
if (readiness.gate.executionAuthorized !== false || readiness.gate.realWorldQualificationVerified !== false || readiness.gate.pilotReviewReady !== false) throw new Error("Controlled rehearsal must not authorize or qualify a real pilot.");
const retest = prepare("fixture-retest", ["event-1", "event-2", "event-3"]);
call("offline-retest", ...retest.base, "--operator", operator, "--original-qualification", original.id, "--original-report-digest", report.digest, "--confirm-retest");
call("offline-import", ...retest.base, "--operator", operator, "--artifact", "artifact-a", "--artifact-file", retest.artifact);
const after = call("offline-assess", ...retest.base, "--operator", operator);
if (after.summary.outcome !== "covered" || after.retest?.outcome !== "resolved") throw new Error("Linked control retest did not resolve the recorded gap.");
const retestReport = call("offline-review", ...retest.base, "--result-digest", after.digest, "--reviewer", reviewer, "--conclusion", "covered", "--confirm-review");
const replay = call("offline-report", "--db", db, "--qualification", original.id, "--operator", operator, "--report-digest", report.digest);
if (replay.digest !== report.digest) throw new Error("Reviewed report replay drift.");
const store = new MonolithStore({ dbPath: db });
try { if (store.listMissions().length !== 0) throw new Error("Offline rehearsal escaped its segregated ledger."); } finally { store.close(); }
const result = { root, classification: "controlled-synthetic", originalOutcome: before.summary.outcome, retestOutcome: after.summary.outcome, comparison: after.retest, originalReviewedReport: report.digest, retestReviewedReport: retestReport.digest,
  forecast: before.forecast, contexts: before.cognition.context, worker: worker ? { status: worker.status, digest: worker.digest, cleanupVerified: worker.cleanupVerified, imageId: worker.imageId } : null,
  releaseGate: readiness.gate, exactReportReplay: true, modelProviderDelivery: "none" };
writeFileSync(join(root, "summary.json"), JSON.stringify(result, null, 2), { mode: 0o600 });
console.log(JSON.stringify(result, null, 2));
