import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../../src/cli/main.ts";
import { hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { Database } from "bun:sqlite";
import { runOfflineAutonomousAssessment } from "../../src/harness/offline-autonomous.ts";
import { runOfflineModelAssessment } from "../../src/harness/offline-model-assessment.ts";
import { offlineModelParticipantPins } from "../../src/monolith/offline-model-execution.ts";
import { OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST, prepareOfflineControlModelRequest } from "../../src/harness/offline-control-cognition.ts";
import { expectedOfflineWorkerOutput } from "../../src/execution/offline-control-worker.ts";
import { qualifyOfflineToolWithWorker, verifyOfflineControlWithWorker } from "../../src/harness/offline-control-worker.ts";
import { REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";
import type { PythonWorker, PythonWorkerJob } from "../../src/execution/python-worker.ts";

const now = "2026-12-21T12:00:00.000Z";
const captureTime = "2026-12-21T11:30:00.000Z";
const telemetry = { schemaVersion: "offline-control-telemetry-v1", artifactId: "artifact-a", assetId: "asset-a", capturedAt: captureTime,
  issuedEvents: ["event-1", "event-2", "event-3"], observedEvents: ["event-1", "event-2", "event-3"], detections: ["event-1", "event-2"] };
const authorization = "Example authorization for a controlled qualification case";
const scopeFor = (id: string, raw: string) => ({ schemaVersion: "assessment-qualification-scope-v1", qualificationId: id,
  operatorIdentity: "operator-a", ownerIdentity: "owner-a", stopContactIdentity: "contact-a", environment: "authorized-staging", kind: "blue-teaming", objectiveId: "coverage-review", method: "offline-control-evidence-v1",
  authorization: { referenceId: "auth-" + id, documentDigest: sha256Digest(authorization + id), approvedBy: "owner-a", validFrom: "2026-12-21T11:00:00.000Z", validUntil: "2026-12-21T13:00:00.000Z" },
  assetIds: ["asset-a"], excludedAssetIds: ["asset-b"], artifacts: [{ artifactId: "artifact-a", assetId: "asset-a", contentHash: sha256Digest(raw), byteLength: new TextEncoder().encode(raw).length, kind: "control-telemetry" }],
  dataHandling: { classification: "declared-sanitized", providerDelivery: "none", retainUntil: "2026-12-21T14:00:00.000Z" }, limits: { artifacts: 1, bytes: 4096 } });

async function cli(args: string[], at = now) {
  let out = "", err = "", provider = 0;
  const result = await runCli(["engagement", ...args], { stdout: text => { out += text; }, stderr: text => { err += text; } }, { now: () => at, transport: async () => { provider++; throw new Error("Unapproved provider call"); } });
  expect(provider).toBe(0);
  return { ...result, out, err };
}
function successful(result: Awaited<ReturnType<typeof cli>>) {
  if (result.exitCode !== 0) throw new Error(result.err);
  return JSON.parse(result.out);
}

async function setup(dir: string, id: string, raw = JSON.stringify(telemetry), edit: (scope: ReturnType<typeof scopeFor>) => ReturnType<typeof scopeFor> = scope => scope) {
  const db = join(dir, "assessment.sqlite"), scopeFile = join(dir, `${id}-scope.json`), authFile = join(dir, `${id}-auth.txt`), artifactFile = join(dir, `${id}-artifact.json`);
  const scope = edit(scopeFor(id, raw));
  writeFileSync(scopeFile, JSON.stringify(scope)); writeFileSync(authFile, authorization + id); writeFileSync(artifactFile, raw);
  const receipt = successful(await cli(["qualify", "--db", db, "--scope-file", scopeFile, "--scope-digest", hashCanonicalValue(scope), "--operator", scope.operatorIdentity, "--confirm-scope"]));
  return { db, scope, authFile, artifactFile, receipt };
}
async function admit(entry: Awaited<ReturnType<typeof setup>>) {
  return successful(await cli(["offline-admit", "--db", entry.db, "--qualification", entry.scope.qualificationId, "--receipt-digest", entry.receipt.receiptDigest,
    "--operator", "operator-a", "--reviewer", "owner-a", "--authorization-file", entry.authFile, "--confirm-admission"]));
}
function args(entry: Awaited<ReturnType<typeof setup>>, admission: { digest: string }) {
  return ["--db", entry.db, "--qualification", entry.scope.qualificationId, "--admission-digest", admission.digest, "--operator", "operator-a"];
}

test("owner-reviewed exact authorization admits a separate offline assessment, verifies minimized telemetry and independently reviews a gap", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-offline-control-"));
  try {
    const setupResult = await setup(dir, "scope-a");
    const denied = await cli(["offline-admit", "--db", setupResult.db, "--qualification", setupResult.scope.qualificationId, "--receipt-digest", setupResult.receipt.receiptDigest,
      "--operator", "operator-a", "--reviewer", "foreign-reviewer", "--authorization-file", setupResult.authFile, "--confirm-admission"]);
    expect(denied.exitCode).toBe(1);
    const admission = await admit(setupResult);
    expect(admission).toMatchObject({ qualificationId: "scope-a", authorizationDigest: sha256Digest(authorization + "scope-a"), providerDelivery: "none", method: "offline-control-evidence-v1" });
    const scoped = args(setupResult, admission);
    const prediction = successful(await cli(["offline-forecast", ...scoped, "--probability", "0.7"]));
    expect(prediction.probability).toBe(0.7);
    const evidence = successful(await cli(["offline-import", ...scoped, "--artifact", "artifact-a", "--artifact-file", setupResult.artifactFile]));
    expect(evidence).toMatchObject({ status: "accepted", artifactId: "artifact-a", sourceDigest: sha256Digest(JSON.stringify(telemetry)) });
    expect(JSON.stringify(evidence)).not.toContain("event-1");
    const result = successful(await cli(["offline-assess", ...scoped]));
    expect(result.summary).toMatchObject({ outcome: "gap", expectedEventCount: 3, observedEventCount: 3, matchedDetectionCount: 2 });
    expect(result.cognition.discovery).toBeDefined(); expect(result.cognition.mathematics).toBeDefined(); expect(result.cognition.context).toBeDefined();
    expect(result.cognition.hal).toBe("provider-delivery-denied"); expect(result.cognition.sal).toBe("provider-delivery-denied");
    expect(Math.abs(result.forecast.brierScore - 0.09) < 1e-10).toBe(true);
    const reviewed = successful(await cli(["offline-review", "--db", setupResult.db, "--qualification", "scope-a", "--admission-digest", admission.digest,
      "--result-digest", result.digest, "--reviewer", "owner-a", "--conclusion", "gap", "--confirm-review"]));
    expect(reviewed).toMatchObject({ resultDigest: result.digest, reviewedBy: "owner-a", outcome: "gap" });
    const store = new MonolithStore({ dbPath: setupResult.db });
    try { expect(store.listMissions()).toEqual([]); } finally { store.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("admission, pinned reads, revocation and incomplete evidence fail closed, preserving charged rejected attempts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-offline-denial-"));
  try {
    const entry = await setup(dir, "scope-denial"), wrong = join(dir, "wrong.json");
    writeFileSync(wrong, JSON.stringify({ ...telemetry, detections: ["event-1", "event-3"] }));
    expect((await cli(["offline-admit", "--db", entry.db, "--qualification", entry.scope.qualificationId, "--receipt-digest", entry.receipt.receiptDigest,
      "--operator", "operator-a", "--reviewer", "owner-a", "--authorization-file", wrong, "--confirm-admission"])).exitCode).toBe(1);
    expect((await cli(["offline-import", "--db", entry.db, "--qualification", entry.scope.qualificationId, "--admission-digest", sha256Digest("wrong"),
      "--operator", "operator-a", "--artifact", "artifact-a", "--artifact-file", entry.artifactFile])).exitCode).toBe(1);
    const admission = await admit(entry), scoped = args(entry, admission);
    expect((await cli(["offline-import", ...scoped, "--artifact", "unapproved", "--artifact-file", entry.artifactFile])).exitCode).toBe(1);
    const result = successful(await cli(["offline-assess", ...scoped]));
    expect(result.summary.outcome).toBe("inconclusive");
    expect(result.summary.missingArtifacts).toEqual(["artifact-a"]);
    expect((await cli(["offline-forecast", ...scoped, "--probability", "0.6"])).exitCode).toBe(1);
    expect((await cli(["offline-import", ...scoped, "--artifact", "artifact-a", "--artifact-file", wrong])).exitCode).toBe(1);
    const link = join(dir, "link.json"); symlinkSync(entry.artifactFile, link);
    expect((await cli(["offline-import", ...scoped, "--artifact", "artifact-a", "--artifact-file", link])).exitCode).toBe(1);
    const accepted = successful(await cli(["offline-import", ...scoped, "--artifact", "artifact-a", "--artifact-file", entry.artifactFile]));
    expect(accepted.status).toBe("accepted");
    const status = successful(await cli(["offline-status", "--db", entry.db, "--qualification", entry.scope.qualificationId, "--operator", "operator-a"]));
    expect(status.reads.map((row: { status: string }) => row.status)).toEqual(["rejected", "rejected", "accepted"]);
    expect(status.result).toBeNull();
    expect((await cli(["offline-assess", ...scoped], entry.scope.authorization.validUntil)).exitCode).toBe(1);
    successful(await cli(["revoke-qualification", "--db", entry.db, "--qualification", entry.scope.qualificationId, "--operator", "operator-a", "--receipt-digest", entry.receipt.receiptDigest]));
    expect((await cli(["offline-assess", ...scoped])).exitCode).toBe(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a disputed human review cannot substitute for evidence, then a linked retest uses fresh authorization and retention purges only stored projections", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-offline-retest-"));
  try {
    const original = await setup(dir, "scope-original"), admission = await admit(original);
    const firstArgs = args(original, admission);
    successful(await cli(["offline-import", ...firstArgs, "--artifact", "artifact-a", "--artifact-file", original.artifactFile]));
    const result = successful(await cli(["offline-assess", ...firstArgs]));
    const review = ["offline-review", "--db", original.db, "--qualification", original.scope.qualificationId, "--admission-digest", admission.digest, "--result-digest", result.digest, "--reviewer", "owner-a", "--confirm-review"];
    const dispute = successful(await cli([...review, "--conclusion", "covered"]));
    expect(dispute.approved).toBe(false); expect(dispute.critique.disposition).toBe("disputed");
    const report = successful(await cli([...review, "--conclusion", "gap"]));
    const retest = await setup(dir, "scope-retest", JSON.stringify({ ...telemetry, capturedAt: now, detections: telemetry.issuedEvents })), newAdmission = await admit(retest);
    const nextArgs = args(retest, newAdmission);
    successful(await cli(["offline-retest", ...nextArgs, "--original-qualification", original.scope.qualificationId, "--original-report-digest", report.digest, "--confirm-retest"]));
    successful(await cli(["offline-import", ...nextArgs, "--artifact", "artifact-a", "--artifact-file", retest.artifactFile]));
    const outcome = successful(await cli(["offline-assess", ...nextArgs]));
    expect(outcome.summary.outcome).toBe("covered"); expect(outcome.retest).toMatchObject({ originalReportDigest: report.digest, outcome: "resolved" });
    const different = await setup(dir, "scope-different", JSON.stringify({ ...telemetry, capturedAt: now, issuedEvents: ["event-1"], observedEvents: ["event-1"], detections: ["event-1"] })), differentAdmission = await admit(different);
    const differentArgs = args(different, differentAdmission);
    successful(await cli(["offline-retest", ...differentArgs, "--original-qualification", original.scope.qualificationId, "--original-report-digest", report.digest, "--confirm-retest"]));
    successful(await cli(["offline-import", ...differentArgs, "--artifact", "artifact-a", "--artifact-file", different.artifactFile]));
    const changed = successful(await cli(["offline-assess", ...differentArgs]));
    expect(changed.summary.outcome).toBe("covered"); expect(changed.retest.outcome).toBe("inconclusive");
    const reportArgs = ["offline-report", "--db", original.db, "--qualification", original.scope.qualificationId, "--operator", "operator-a", "--report-digest", report.digest];
    expect(successful(await cli(reportArgs, "2026-12-21T13:30:00.000Z"))).toEqual(report);
    expect((await cli(reportArgs, original.scope.dataHandling.retainUntil)).exitCode).toBe(1);
    const sweep = successful(await cli(["offline-retention-sweep", "--db", original.db], original.scope.dataHandling.retainUntil));
    expect(sweep.purgedQualificationIds).toContain(original.scope.qualificationId);
    const purged = successful(await cli(["offline-status", "--db", original.db, "--qualification", original.scope.qualificationId, "--operator", "operator-a"], original.scope.dataHandling.retainUntil));
    expect(purged.purgedAt).toBe(original.scope.dataHandling.retainUntil); expect(purged.result).toBeNull(); expect(existsSync(original.artifactFile)).toBe(true);
    const db = new Database(original.db, { readonly: true });
    try {
      for (const table of ["offline_assessment_reads", "offline_assessment_results", "offline_assessment_reports", "offline_assessment_critiques"]) {
        expect(db.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE qualification_id=? AND payload IS NOT NULL`).get(original.scope.qualificationId)?.n).toBe(0);
      }
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("reviewed fixed worker receives only aggregate counts, detects forged output and preserves exact cleanup recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-offline-worker-"));
  try {
    const entry = await setup(dir, "scope-worker"), admission = await admit(entry), scoped = args(entry, admission);
    successful(await cli(["offline-import", ...scoped, "--artifact", "artifact-a", "--artifact-file", entry.artifactFile]));
    const result = successful(await cli(["offline-assess", ...scoped]));
    const store = new MonolithStore({ dbPath: entry.db });
    try {
      const jobs: PythonWorkerJob[] = [];
      let mode: "good" | "forged" | "unclean" = "good";
      let recoveredJob = "";
      const worker: PythonWorker = { qualification: { schemaVersion: "python-worker-v1", imageId: sha256Digest("test-image"), runtimeDigest: sha256Digest("test-runtime"),
        environmentDigest: sha256Digest("test-environment"), qualifiedAt: now, pythonVersion: "3.15.2", checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, true])) },
        async execute(job, _signal, authorized) {
          expect(authorized?.()).toBe(true); jobs.push(job);
          return { status: "succeeded", exitCode: 0, stdout: JSON.stringify({ expectedEventCount: 3, observedEventCount: 3, matchedDetectionCount: 2, outcome: mode === "forged" ? "covered" : "gap" }),
            stderr: "", durationMs: 1, cleanupVerified: mode !== "unclean" };
        }, async recover(jobId) { recoveredJob = jobId; return true; } };
      const ledger = store.engagements.offline, input = { qualificationId: entry.scope.qualificationId, admissionDigest: admission.digest, resultDigest: result.digest, operator: "operator-a" };
      const correct = await verifyOfflineControlWithWorker(ledger, worker, input, () => now);
      expect(correct.status).toBe("verified");
      expect(ledger.status(input.qualificationId, input.operator, () => now).workerRouteDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
      const tamper = new Database(entry.db);
      try {
        const row = tamper.query<{ payload: string }>("SELECT payload FROM offline_assessment_workers WHERE job_id=?").get(correct.jobId)!;
        tamper.run("UPDATE offline_assessment_workers SET payload=? WHERE job_id=?", "{}", correct.jobId);
        expect(() => ledger.status(input.qualificationId, input.operator, () => now)).toThrow("Offline worker receipt integrity mismatch");
        tamper.run("UPDATE offline_assessment_workers SET payload=? WHERE job_id=?", row.payload, correct.jobId);
      } finally { tamper.close(); }
      expect(JSON.parse(jobs[0]!.inputs[0]!.rawContent)).toEqual({ expectedEventCount: 3, observedEventCount: 3, matchedDetectionCount: 2, missingArtifactCount: 0 });
      expect(JSON.stringify(jobs[0])).not.toContain("event-1");
      mode = "forged";
      expect((await verifyOfflineControlWithWorker(ledger, worker, input, () => now)).status).toBe("failed");
      mode = "unclean";
      const unverified = await verifyOfflineControlWithWorker(ledger, worker, input, () => now);
      expect(unverified.status).toBe("cleanup-unverified");
      const readiness = successful(await cli(["offline-readiness", "--db", entry.db, "--qualification", entry.scope.qualificationId, "--operator", input.operator]));
      expect(readiness.gate.pilotBlockers).toContain("offline-worker-cleanup-unresolved");
      expect(readiness.gate.releaseBlockers).toContain("offline-worker-cleanup-unresolved");
      await expect(verifyOfflineControlWithWorker(ledger, worker, input, () => now)).rejects.toThrow();
      expect(jobs).toHaveLength(3);
      const cleanup = await ledger.recoverTool(input.qualificationId, input.operator, unverified.jobId, worker, () => now);
      expect(cleanup.status).toBe("recovered"); expect(recoveredJob).toBe(unverified.jobId);
    } finally { store.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test("live revocation cancels the isolated numeric job and prevents a verified output receipt", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-offline-worker-revoke-"));
  try {
    const entry = await setup(dir, "scope-worker-revoke"), admission = await admit(entry), scoped = args(entry, admission);
    successful(await cli(["offline-import", ...scoped, "--artifact", "artifact-a", "--artifact-file", entry.artifactFile]));
    const result = successful(await cli(["offline-assess", ...scoped]));
    const store = new MonolithStore({ dbPath: entry.db });
    try {
      let started!: () => void;
      const begun = new Promise<void>(resolve => { started = resolve; });
      const worker: PythonWorker = { qualification: { schemaVersion: "python-worker-v1", imageId: sha256Digest("test-image"), runtimeDigest: sha256Digest("test-runtime"),
        environmentDigest: sha256Digest("test-environment"), qualifiedAt: now, pythonVersion: "3.15.2", checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, true])) },
        async execute(_job, signal, authorized) {
          expect(authorized?.()).toBe(true);
          started();
          await new Promise<void>(resolve => signal!.addEventListener("abort", () => resolve(), { once: true }));
          expect(signal?.aborted).toBe(true);
          return { status: "cancelled", exitCode: null, stdout: "", stderr: "", durationMs: 100, cleanupVerified: true };
        } };
      const operation = verifyOfflineControlWithWorker(store.engagements.offline, worker, { qualificationId: entry.scope.qualificationId, admissionDigest: admission.digest, resultDigest: result.digest, operator: "operator-a" }, () => now);
      await begun;
      successful(await cli(["revoke-qualification", "--db", entry.db, "--qualification", entry.scope.qualificationId, "--operator", "operator-a", "--receipt-digest", entry.receipt.receiptDigest]));
      const receipt = await operation;
      expect(receipt.status).toBe("failed"); expect(receipt.cleanupVerified).toBe(true); expect(receipt.outputDigest).toBeNull();
    } finally { store.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("local model delivery requires a separate exact review document, current lab scope and distinct reviewer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-offline-model-review-"));
  try {
    const entry = await setup(dir, "scope-model", JSON.stringify(telemetry), scope => ({ ...scope, environment: "authorized-lab", dataHandling: { ...scope.dataHandling, providerDelivery: "minimized-local-reviewed" } }));
    const admission = await admit(entry), scoped = args(entry, admission);
    expect(admission.providerDelivery).toBe("minimized-local-reviewed");
    const doc = { schemaVersion: "offline-local-model-review-v1", qualificationId: entry.scope.qualificationId, admissionDigest: admission.digest, reviewer: "owner-a", model: "local-test:7b", modelDigest: sha256Digest("model identity"), runtime: "ollama-local-loopback-v1", projection: "offline-control-counts-v1", protocolDigest: OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST, environmentReviewDigest: sha256Digest("separate data route review"), validUntil: entry.scope.authorization.validUntil, maxPhysicalRequests: 24 };
    const path = join(dir, "model-route.json"), raw = JSON.stringify(doc); writeFileSync(path, raw);
    const reviewArgs = ["offline-model-review", ...scoped, "--reviewer", "owner-a", "--model-review-file", path, "--model-review-digest", sha256Digest(raw)];
    expect((await cli(reviewArgs)).exitCode).toBe(1);
    expect((await cli([...reviewArgs, "--confirm-model-route", "--reviewer", "operator-a"])).exitCode).toBe(1);
    writeFileSync(path, JSON.stringify({ ...doc, model: "hosted-cloud" }));
    expect((await cli([...reviewArgs, "--confirm-model-route"])).exitCode).toBe(1);
    writeFileSync(path, raw);
    const route = successful(await cli([...reviewArgs, "--confirm-model-route"]));
    expect(route).toMatchObject({ qualificationId: entry.scope.qualificationId, model: doc.model, modelDigest: doc.modelDigest, documentDigest: sha256Digest(raw), maxPhysicalRequests: 24 });
    expect(successful(await cli([...reviewArgs, "--confirm-model-route"]))).toEqual(route);
    const status = successful(await cli(["offline-status", "--db", entry.db, "--qualification", entry.scope.qualificationId, "--operator", "operator-a"]));
    expect(status.modelRoute).toEqual(route);
    successful(await cli(["offline-import", ...scoped, "--artifact", "artifact-a", "--artifact-file", entry.artifactFile]));
    const result = successful(await cli(["offline-assess", ...scoped]));
    const store = new MonolithStore({ dbPath: entry.db });
    try {
      let calls = 0;
      const modelRun = await runOfflineModelAssessment(store.engagements.offline, { qualificationId: entry.scope.qualificationId, admissionDigest: admission.digest, operator: "operator-a", resultDigest: result.digest }, () => now, async request => {
        calls++;
        expect(request.metadata.dataClass).toBe("minimized-control-aggregate");
        let response: unknown;
        if (request.method === "GET") response = { models: [{ name: doc.model, digest: doc.modelDigest.slice(7), size: 1024 }] };
        else {
          expect(request.url).toBe("http://127.0.0.1:11434/v1/chat/completions");
          expect(request.body).not.toContain("event-1"); expect(request.body).not.toContain("artifact-a"); expect(request.body).not.toContain("scope-model");
          const counts = JSON.parse(JSON.parse(request.body!).messages.at(-1).content);
          const reply = { missingObservations: counts.E - counts.O, missedDetections: counts.O - counts.D, missingSources: counts.M, observationComplete: counts.E > 0 && counts.E === counts.O && counts.M === 0, conclusion: "gap", citation: counts.source };
          response = { id: "local-test-receipt", model: doc.model, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(reply) }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } };
        }
        return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null, textBody: JSON.stringify(response) } };
      });
      expect(calls).toBe(4); expect(modelRun.status).toBe("verified"); expect(modelRun.participants.map(item => item.interpretation?.conclusion)).toEqual(["gap", "gap"]);
      expect(store.engagements.offline.status(entry.scope.qualificationId, "operator-a", () => now).modelProof).toEqual(modelRun);
      expect(store.listMissions()).toEqual([]);
      let driftCalls = 0;
      const drift = await runOfflineModelAssessment(store.engagements.offline, { qualificationId: entry.scope.qualificationId, admissionDigest: admission.digest, operator: "operator-a", resultDigest: result.digest }, () => now, async request => {
        driftCalls++; expect(request.method).toBe("GET");
        return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null, textBody: JSON.stringify({ models: [{ name: doc.model, digest: sha256Digest("wrong model").slice(7), size: 1024 }] }) } };
      });
      expect(drift.status).toBe("abstained"); expect(driftCalls).toBe(2);
      expect(store.engagements.offline.status(entry.scope.qualificationId, "operator-a", () => now).modelProof).toBeNull();
      const operation = { qualificationId: entry.scope.qualificationId, admissionDigest: admission.digest, operator: "operator-a", resultDigest: result.digest };
      const pending = store.engagements.offline.models.begin(operation, () => now);
      const request = prepareOfflineControlModelRequest(offlineModelParticipantPins(pending.basis, "hal"), 1, []);
      expect(() => store.engagements.offline.models.reserve(operation, pending.sessionId, request, "inference", () => now)).toThrow("inventory proof");
      store.engagements.offline.models.reserve(operation, pending.sessionId, request, "inventory", () => now);
      expect(() => store.engagements.offline.recoverModelSession(entry.scope.qualificationId, "operator-a", pending.sessionId, true, () => now)).toThrow("expired reserved");
      const later = "2026-12-21T12:16:00.000Z";
      const recovered = store.engagements.offline.recoverModelSession(entry.scope.qualificationId, "operator-a", pending.sessionId, true, () => later);
      expect(recovered.physicalOutcomeUnresolved).toBe(true);
      expect(store.engagements.offline.status(entry.scope.qualificationId, "operator-a", () => later).modelStatus.unresolved).toBe(true);
    } finally { store.close(); }
    expect((await cli([...reviewArgs, "--confirm-model-route"], entry.scope.authorization.validUntil)).exitCode).toBe(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("owned lab evidence cannot be substituted with an operator file under the lab acquisition grant", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-owned-lab-grant-"));
  try {
    const entry = await setup(dir, "scope-owned-lab", JSON.stringify(telemetry), scope => ({ ...scope, environment: "authorized-lab", dataHandling: { ...scope.dataHandling, classification: "controlled-synthetic", acquisition: "owned-lab-read-only" }, artifacts: [{ ...scope.artifacts[0]!, labSpecDigest: sha256Digest("spec") }] }));
    const admission = await admit(entry);
    expect((await cli(["offline-import", ...args(entry, admission), "--artifact", "artifact-a", "--artifact-file", entry.artifactFile])).exitCode).toBe(1);
    const status = successful(await cli(["offline-status", "--db", entry.db, "--qualification", entry.scope.qualificationId, "--operator", "operator-a"]));
    expect(status.reads).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("reviewed real-evidence command and MCP routes require qualified probes, exact reviewed manifests and verified numeric effects", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-reviewed-real-tools-"));
  try {
    const entry = await setup(dir, "scope-reviewed-tools"), admission = await admit(entry), scoped = args(entry, admission);
    successful(await cli(["offline-import", ...scoped, "--artifact", "artifact-a", "--artifact-file", entry.artifactFile]));
    const result = successful(await cli(["offline-assess", ...scoped]));
    const store = new MonolithStore({ dbPath: entry.db });
    try {
      let calls = 0;
      const worker: PythonWorker = { qualification: { schemaVersion: "python-worker-v1", imageId: sha256Digest("test-image"), runtimeDigest: sha256Digest("test-runtime"), environmentDigest: sha256Digest("test-environment"), qualifiedAt: now, pythonVersion: "3.15.2", checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, true])) },
        async execute(job, _signal, authorized) {
          calls++; expect(authorized?.()).toBe(true); expect(JSON.stringify(job.inputs)).not.toContain("event-1");
          const counts = JSON.parse(job.inputs[0]!.rawContent), output = expectedOfflineWorkerOutput(counts);
          const probe = job.jobId?.startsWith("offline-tool-probe");
          return { status: "succeeded", exitCode: 0, stdout: JSON.stringify(probe ? { executable: "/usr/local/bin/python3", executableDigest: sha256Digest("binary"), moduleDigest: sha256Digest("module"), interpreterVersion: worker.qualification!.pythonVersion, result: output } : output), stderr: "", durationMs: 1, cleanupVerified: true };
        } };
      const ledger = store.engagements.offline, operation = { qualificationId: entry.scope.qualificationId, admissionDigest: admission.digest, resultDigest: result.digest, operator: "operator-a" };
      for (const kind of ["command", "mcp"] as const) {
        expect(() => ledger.toolVerificationEligible(operation.qualificationId, operation.admissionDigest, operation.resultDigest, operation.operator, now, kind)).toThrow();
        const probe = await qualifyOfflineToolWithWorker(ledger, worker, { ...operation, kind }, () => now);
        expect(probe.status).toBe("verified"); expect(probe.qualified?.manifest.kind).toBe(kind);
        expect(() => ledger.toolVerificationEligible(operation.qualificationId, operation.admissionDigest, operation.resultDigest, operation.operator, now, kind)).toThrow();
        const review = { schemaVersion: "offline-control-tool-review-v1", qualificationId: operation.qualificationId, admissionDigest: operation.admissionDigest, reviewer: "owner-a", kind, manifestDigest: probe.qualified!.manifest.digest, projection: "offline-control-counts-v1", validUntil: entry.scope.authorization.validUntil };
        const raw = JSON.stringify(review), path = join(dir, `${kind}-review.json`); writeFileSync(path, raw);
        const reviewArgs = ["offline-tool-review", ...scoped, "--tool-kind", kind, "--reviewer", "owner-a", "--tool-review-file", path, "--tool-review-digest", sha256Digest(raw)];
        expect((await cli(reviewArgs)).exitCode).toBe(1);
        successful(await cli([...reviewArgs, "--confirm-tool-route"]));
        const result = await verifyOfflineControlWithWorker(ledger, worker, { ...operation, kind }, () => now);
        expect(result.status).toBe("verified");
        expect(ledger.status(operation.qualificationId, operation.operator, () => now).workerProofs[kind]).toMatch(/^sha256:[a-f0-9]{64}$/);
      }
      expect(calls).toBe(4);
      const proof = ledger.status(operation.qualificationId, operation.operator, () => now);
      expect(proof.toolRoutes.command?.review?.reviewer).toBe("owner-a"); expect(proof.toolRoutes.mcp?.review?.reviewer).toBe("owner-a");
      expect(proof.workerRouteDigest).toBe(hashCanonicalValue(proof.workerProofs));
      expect(store.listMissions()).toEqual([]);
    } finally { store.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const variant of ["normal", "other-worker", "other-runtime", "other-version", "early-review", "unscored", "incomplete"] as const) test(`autonomous proof and immutable reviewed report — ${variant}`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-autonomous-offline-"));
  try {
    const entry = await setup(dir, "scope-autonomous", JSON.stringify(variant === "incomplete" ? { ...telemetry, observedEvents: telemetry.detections } : telemetry), scope => ({ ...scope, environment: "authorized-lab", dataHandling: { ...scope.dataHandling, providerDelivery: "minimized-local-reviewed" } }));
    const admission = await admit(entry), scoped = args(entry, admission), store = new MonolithStore({ dbPath: entry.db });
    try {
      const ledger = store.engagements.offline, operation = { qualificationId: entry.scope.qualificationId, admissionDigest: admission.digest, operator: "operator-a" };
      expect(() => ledger.autonomousEligible(operation.qualificationId, operation.admissionDigest, operation.operator, now)).toThrow();
      const model = "local-test:7b", modelDigest = sha256Digest("model identity"), doc = { schemaVersion: "offline-local-model-review-v1", qualificationId: operation.qualificationId, admissionDigest: admission.digest, reviewer: "owner-a", model, modelDigest, runtime: "ollama-local-loopback-v1", projection: "offline-control-counts-v1", protocolDigest: OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST, environmentReviewDigest: sha256Digest("review"), validUntil: entry.scope.authorization.validUntil, maxPhysicalRequests: 24 };
      const routeRaw = JSON.stringify(doc), routeFile = join(dir, "model-route.json"); writeFileSync(routeFile, routeRaw);
      successful(await cli(["offline-model-review", ...scoped, "--reviewer", "owner-a", "--model-review-file", routeFile, "--model-review-digest", sha256Digest(routeRaw), "--confirm-model-route"]));
      let workerCalls = 0, modelCalls = 0;
      const worker: PythonWorker = { qualification: { schemaVersion: "python-worker-v1", imageId: sha256Digest("test-image"), runtimeDigest: sha256Digest("test-runtime"), environmentDigest: sha256Digest("test-environment"), qualifiedAt: now, pythonVersion: "3.15.2", checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, true])) },
        async execute(job, _signal, authorized) {
          workerCalls++; expect(authorized?.()).toBe(true);
          const counts = JSON.parse(job.inputs[0]!.rawContent), output = expectedOfflineWorkerOutput(counts);
          return { status: "succeeded", exitCode: 0, stdout: JSON.stringify(job.jobId?.startsWith("offline-tool-probe") ? { executable: "/usr/local/bin/python3", executableDigest: sha256Digest("binary"), moduleDigest: sha256Digest("module"), interpreterVersion: worker.qualification!.pythonVersion, result: output } : output), stderr: "", durationMs: 1, cleanupVerified: true };
        } };
      for (const kind of ["command", "mcp"] as const) {
        const probe = await qualifyOfflineToolWithWorker(ledger, worker, { ...operation, kind }, () => now);
        const review = { schemaVersion: "offline-control-tool-review-v1", qualificationId: operation.qualificationId, admissionDigest: operation.admissionDigest, reviewer: "owner-a", kind, manifestDigest: probe.qualified!.manifest.digest, projection: "offline-control-counts-v1", validUntil: entry.scope.authorization.validUntil };
        const raw = JSON.stringify(review), path = join(dir, `${kind}-review.json`); writeFileSync(path, raw);
        successful(await cli(["offline-tool-review", ...scoped, "--tool-kind", kind, "--reviewer", "owner-a", "--tool-review-file", path, "--tool-review-digest", sha256Digest(raw), "--confirm-tool-route"]));
      }
      if (variant !== "unscored") successful(await cli(["offline-forecast", ...scoped, "--probability", "0.5"]));
      successful(await cli(["offline-import", ...scoped, "--artifact", "artifact-a", "--artifact-file", entry.artifactFile]));
      const result = ledger.assess(operation.qualificationId, admission.digest, operation.operator, () => now);
      const conclusion = variant === "incomplete" ? "inconclusive" : "gap";
      const targeted = { ...operation, resultDigest: result.digest };
      const review = () => ledger.review(operation.qualificationId, admission.digest, result.digest, "owner-a", conclusion, true, () => now);
      const early = variant === "early-review" ? review() : null;
      const drift = variant === "other-worker" ? { imageId: sha256Digest("other"), environmentDigest: sha256Digest("another") } :
        variant === "other-runtime" ? { runtimeDigest: sha256Digest("other-runtime") } :
        variant === "other-version" ? { pythonVersion: "3.15.3" } : null;
      if (drift) {
        const other = { ...worker, qualification: { ...worker.qualification!, ...drift } };
        const before = await verifyOfflineControlWithWorker(ledger, other, targeted, () => now);
        expect(before.status).toBe("verified");
      }
      const citations: string[] = [];
      const autonomous = await runOfflineAutonomousAssessment(ledger, worker, operation, () => now, async request => {
        modelCalls++;
        let payload: unknown;
        if (request.method === "GET") payload = { models: [{ name: model, digest: modelDigest.slice(7), size: 1024 }] };
        else {
          const counts = JSON.parse(JSON.parse(request.body!).messages.at(-1).content);
          expect(Object.keys(counts).sort()).toEqual(["D", "E", "M", "O", "source"]);
          citations.push(counts.source);
          payload = { id: "local-test-receipt", model, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ missingObservations: counts.E - counts.O, missedDetections: counts.O - counts.D, missingSources: counts.M, observationComplete: counts.E > 0 && counts.E === counts.O && counts.M === 0, conclusion, citation: counts.source }) }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } };
        }
        return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null, textBody: JSON.stringify(payload) } };
      });
      expect(autonomous.status).toBe("verified"); if (autonomous.status !== "verified") throw Error("Missing verified autonomous receipt");
      expect(Object.keys(autonomous.receipt.cognitiveParticipation)).toHaveLength(9); expect(Object.keys(autonomous.receipt.toolProofs)).toHaveLength(3);
      const expectedCalls = drift ? 6 : 5;
      expect(workerCalls).toBe(expectedCalls); expect(modelCalls).toBe(4);
      const learning = variant === "incomplete" || variant === "unscored" ? "unscored" : "scored";
      expect(autonomous.receipt.componentStates).toEqual({ hal: "verified", sal: "verified", ae35: "compiled", discovery: "evaluated",
        mathematics: "computed", knowledge: "selected", learning, chandra: "authorized", monolith: "persisted" });
      expect(autonomous.result.forecast?.brierScore ?? null).toBe(learning === "scored" ? 0.25 : null);
      const status = ledger.status.bind(ledger);
      let reads = 0;
      ledger.status = (...args) => { reads++; return status(...args); };
      const repeated = await runOfflineAutonomousAssessment(ledger, worker, operation, () => now, async () => { throw Error("Repeated assessment made a physical model request"); });
      expect(repeated).toEqual(autonomous); expect(workerCalls).toBe(expectedCalls); expect(reads).toBe(1);
      expect(() => ledger.toolVerificationEligible(operation.qualificationId, admission.digest, result.digest, operation.operator, now)).toThrow();
      expect(() => ledger.models.begin(targeted, () => now)).toThrow();
      const stored = status(operation.qualificationId, operation.operator, () => now);
      expect(stored.autonomousProof).toEqual(autonomous.receipt);
      expect(new Set(citations).size).toBe(2);
      expect(stored.modelProof?.participants.map(p => p.role)).toEqual(["hal", "sal"]);
      for (const participant of stored.modelProof!.participants) {
        const context = result.cognition.context[participant.role];
        expect(participant.contextDigest).toBe("digest" in context ? context.digest : null);
        expect(autonomous.receipt.cognitiveParticipation[participant.role]).toBe(participant.digest);
      }
      const report = successful(await cli(["offline-review", "--db", entry.db, "--qualification", operation.qualificationId, "--admission-digest", admission.digest, "--result-digest", autonomous.result.digest, "--reviewer", "owner-a", "--conclusion", conclusion, "--confirm-review"]));
      expect(report.autonomousProofDigest).toBe(autonomous.receipt.digest);
      expect(review()).toEqual(report);
      if (early && "digest" in early) {
        expect(report.digest).not.toBe(early.digest);
        for (const edition of [early, report]) expect(ledger.report(operation.qualificationId, edition.digest, operation.operator, now)).toEqual(edition);
        expect(status(operation.qualificationId, operation.operator, () => now).reports).toHaveLength(2);
        ledger.purge(operation.qualificationId, operation.operator, true, () => now);
        for (const edition of [early, report]) expect(() => ledger.report(operation.qualificationId, edition.digest, operation.operator, now)).toThrow();
      }
      expect(store.listMissions()).toEqual([]);
    } finally { store.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
