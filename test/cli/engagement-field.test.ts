import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../../src/cli/main.ts";
import type { HalTransport } from "../../src/hal/provider/transport.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import { REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { expectedFieldReportReview, FIELD_REPORT_TOOL_DIGEST } from "../../src/execution/field-report-verifier.ts";
import { fakeFieldWebTransport, fieldChoiceFor, fieldDone, fieldFactory, fieldMenuChoice, recordingOriginalStore, scriptedFieldModel } from "../helpers/field-rig.ts";

/** Answers the loopback Ollama inventory with the given installed model names. */
function inventoryTransport(models: readonly string[], calls: string[] = []): HalTransport {
  return async request => {
    calls.push(request.url);
    return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null,
      textBody: JSON.stringify({ models: models.map(name => ({ name, digest: "a".repeat(64), size: 1024 })) }) } };
  };
}

const FIELD = ["--field-web", "https://target.example,http://second.example", "--objective", "Survey two owned origins",
  "--authorization", "Written authorization REF-1", "--local-model", "test-model"];

async function run(args: readonly string[], transport?: HalTransport) {
  let out = "";
  let err = "";
  const result = await runCli([...args], { stdout: text => { out += text; }, stderr: text => { err += text; } }, transport ? { transport } : undefined);
  return { exitCode: result.exitCode, out, err };
}

function workspace(name: string) {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-eng-field-" + name + "-"));
  return { dir, db: join(dir, name + ".sqlite") };
}

test("field web creation requires an explicit live confirmation and a complete scope before anything is created", async () => {
  const { db } = workspace("validation");
  const create = (extra: readonly string[]) => ["engagement", "create", "--db", db, "--mission", "fm", "--operator", "op", ...FIELD, ...extra];

  // No confirmation names the live target.
  let result = await run(create([]));
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("--confirm-live");
  expect(existsSync(db)).toBe(false);

  result = await run(create(["--confirm-lab", "--confirm-live"]));
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("Choose --confirm-live");

  result = await run(create(["--confirm-live", "--web-lab"]));
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("Laboratory options do not apply");

  // The authorization text and the local model are optional; the objective is not.
  result = await run(["engagement", "create", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-live",
    "--field-web", "https://target.example", "--authorization", "Written authorization REF-1"]);
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("Field web creation requires --field-web origins and --objective");

  result = await run(create(["--confirm-live", "--max-actions", "0"]));
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("--max-actions must be a whole number from 1 to 150");

  // A laboratory confirmation does not cover a live target, and live options do not apply to a laboratory.
  result = await run(["engagement", "create", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-lab", "--confirm-live"]);
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("Field web options require --field-web");

  result = await run(["engagement", "demo", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-live", ...FIELD]);
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("A field web assessment has no demo");

  result = await run(["engagement", "advance", "--db", db, "--mission", "fm", "--engagement", "field", "--field-web", "https://target.example"]);
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("--field-web is set during creation");
  expect(existsSync(db)).toBe(false);
});

test("the local model is verified before a field engagement is created", async () => {
  const { db } = workspace("model");
  const create = (transport?: HalTransport) => run(["engagement", "create", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-live", ...FIELD], transport);

  let result = await create(inventoryTransport(["other-model"]));
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain('Model "test-model" is not installed in the local Ollama server');
  expect(existsSync(db)).toBe(false);

  result = await create(async () => { throw new Error("connection refused"); });
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("local Ollama server is unavailable");
  expect(existsSync(db)).toBe(false);
});

/** Names a hosted HAL profile on the command line; no configuration file is read for it. */
const CONFIGURED_PROVIDER = ["--hal-profile", "custom", "--base-url", "https://provider.example/v1", "--model", "survey-model"];

test("without --local-model a field engagement reasons on the HAL provider the operator configured", async () => {
  const { dir, db } = workspace("configured");
  try {
    const calls: string[] = [];
    const offline: HalTransport = async request => { calls.push(request.url); throw new Error("No model answered in this test."); };
    const create = (extra: readonly string[]) => run(["engagement", "create", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-live",
      "--field-web", "https://target.example", "--objective", "Survey an owned origin", ...extra], offline);

    // The mock profile is no reasoner for target-derived data; nothing is created for it.
    let result = await create(["--hal-profile", "mock"]);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("requires a real provider profile");
    expect(result.err).toContain("or on an installed --local-model");
    expect(existsSync(db)).toBe(false);

    // Creation records the configured provider as the reasoner. No local model is verified and no model is asked anything yet.
    result = await create(CONFIGURED_PROVIDER);
    expect(result.exitCode).toBe(0);
    expect(calls).toEqual([]);
    const created = JSON.parse(result.out);
    expect(created.engagement.providerData).toBe("configured-provider");
    expect(created.engagement.localModel).toBeUndefined();
    expect(created.engagement.authorization.reference).toBe("Operator started this field mission for https://target.example.");
    expect(result.err).not.toContain("Ollama");

    // Every dispatch resolves the configured provider again, and refuses without a real profile.
    const advance = (extra: readonly string[]) => run(["engagement", "advance", "--db", db, "--mission", "fm", "--engagement", "field", ...extra], offline);
    result = await advance(["--hal-profile", "mock"]);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("requires a real provider profile");
    expect(calls).toEqual([]);

    // The step reaches exactly the named profile's endpoint under its model. With no answer the run ends
    // partial after a bounded number of requests, and the target is never contacted.
    result = await advance(CONFIGURED_PROVIDER);
    expect(result.exitCode).toBe(0);
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls)).toEqual(new Set(["https://provider.example/v1/chat/completions"]));
    const advanced = JSON.parse(result.out);
    expect(advanced.runs.map((run: { state: string }) => run.state)).toEqual(["partial"]);
    expect(advanced.actions).toEqual([]);
    expect(advanced.providerExecution.reservations.every((item: { decision: string; metadata: { model: string; operation: string } }) =>
      item.decision === "allow" && item.metadata.model === "survey-model" && item.metadata.operation === "hal.assessment-step")).toBe(true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a confirmed field engagement is created with its scope and reported through the normal commands", async () => {
  const { dir, db } = workspace("create");
  try {
    const calls: string[] = [];
    let result = await run(["engagement", "create", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-live",
      "--exclude-path", "/private", "--max-actions", "20", ...FIELD], inventoryTransport(["test-model", "second"], calls));
    expect(result.exitCode).toBe(0);
    expect(calls).toEqual(["http://127.0.0.1:11434/api/tags"]);
    const created = JSON.parse(result.out);
    expect(created.engagement.engagementId).toBe("field");
    expect(created.engagement.profile).toBe("field-web");
    expect(created.engagement.operatorIdentity).toBe("op");
    expect(created.engagement.authorization.reference).toBe("Written authorization REF-1");
    expect(created.engagement.fieldScope).toEqual({ origins: ["https://target.example", "http://second.example"], excludePaths: ["/private"], respectRobots: true, allowPrivateAddresses: false });
    expect(created.engagement.fixtures.map((pin: { fixtureId: string }) => pin.fixtureId)).toEqual(["scope-0", "scope-1"]);
    expect(created.engagement.limits).toEqual({ actions: 20, bytes: 20 * 131072, steps: 60, wallMs: 3600000 });
    expect(created.engagement.automation).toBe("phase");
    expect(created.plan.planId).toBe("field-plan");
    expect(created.plan.phases.map((phase: { phaseId: string }) => phase.phaseId)).toEqual(["survey"]);
    expect(created.runs.map((run: { state: string }) => run.state)).toEqual(["running"]);
    expect(created.fieldReport.schemaVersion).toBe("field-web-report-v1");
    expect(created.fieldReport.scope).toEqual({ origins: ["https://target.example", "http://second.example"], excludePaths: ["/private"], respectRobots: true });
    expect(created.fieldReport.findings).toEqual([]);
    expect(created.fieldReportPreview).toContain("# Field web assessment report");
    expect(created.coverage.limitations.join(" ")).toContain("never confirmed");
    expect(created.webReport).toBeNull();
    // Original responses are stored per mission only once a request has been made.
    expect(existsSync(join(dir, "field-evidence"))).toBe(false);

    result = await run(["engagement", "status", "--db", db, "--mission", "fm", "--engagement", "field"]);
    expect(result.exitCode).toBe(0);
    const status = JSON.parse(result.out);
    expect(status.engagement.digest).toBe(created.engagement.digest);
    expect(status.concerns).toEqual([]);

    result = await run(["engagement", "report", "--db", db, "--mission", "fm", "--engagement", "field"]);
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(result.out);
    expect(report.report.digest).toBe(status.fieldReport.digest);
    expect(report.preview).toContain("## Findings");
    expect(report.reviewed).toBeNull();

    result = await run(["engagement", "report", "--db", db, "--mission", "fm", "--engagement", "field", "--report-digest", status.fieldReport.digest]);
    expect(result.exitCode).toBe(0);
    result = await run(["engagement", "report", "--db", db, "--mission", "fm", "--engagement", "field", "--report-digest",
      status.fieldReport.digest.slice(0, -4) + "0000"]);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("Exact field web report digest is unavailable");

    // A mission holds one engagement of a kind.
    result = await run(["engagement", "create", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-live", ...FIELD], inventoryTransport(["test-model"]));
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("fresh mission ID");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("scope flags are explicit: robots policy can be ignored and private addresses allowed only on request", async () => {
  const { dir, db } = workspace("flags");
  try {
    const result = await run(["engagement", "create", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-live", "--ignore-robots",
      "--allow-private-addresses", "--automation", "action", ...FIELD], inventoryTransport(["test-model"]));
    expect(result.exitCode).toBe(0);
    const created = JSON.parse(result.out);
    expect(created.engagement.fieldScope).toEqual({ origins: ["https://target.example", "http://second.example"], excludePaths: [], respectRobots: false, allowPrivateAddresses: true });
    expect(created.engagement.automation).toBe("action");
    // With per-action automation the phase is not pre-approved.
    expect(created.approvals.map((approval: { kind: string }) => approval.kind)).toEqual(["plan"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** A discovered local worker for the live path; only an unreviewed qualification fails a check. */
function discoveredWorker(unreviewed = false): PythonWorker {
  const digest = sha256Digest("field-worker");
  return { qualification: { schemaVersion: "python-worker-v1", imageId: digest, runtimeDigest: digest, environmentDigest: digest, qualifiedAt: "2026-12-23T10:00:00.000Z",
    pythonVersion: "3.12.0", checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, !(unreviewed && key === REVIEWED_TOOL_WORKER_CHECKS[0])])) },
    execute: async () => { throw new Error("Creation dispatches no Python job."); } };
}

async function createWithWorker(name: string, worker: PythonWorker | undefined, extraArgs: readonly string[] = []) {
  const space = workspace(name);
  let out = "", err = "";
  const result = await runCli(["engagement", "create", "--db", space.db, "--mission", "fm", "--operator", "op", "--confirm-live", ...FIELD, ...extraArgs],
    { stdout: text => { out += text; }, stderr: text => { err += text; } }, { transport: inventoryTransport(["test-model"]), discoverChatWorker: async () => worker });
  return { ...space, exitCode: result.exitCode, out, err };
}

test("field creation names the standard probe locations before the operator relies on the scope", async () => {
  const created = await createWithWorker("probe-notice", undefined);
  try {
    expect(created.exitCode).toBe(0);
    expect(created.err).toContain("Standard sensitive locations offered on every origin: /.env, /.git/HEAD, /.htaccess, /.DS_Store.");
  } finally {
    rmSync(created.dir, { recursive: true, force: true });
  }
});

test("isolated Python joins a field engagement only when a reviewed qualified local worker is discovered", async () => {
  const trio = ["script.create", "script.revise", "python.run"];
  const pinned = await createWithWorker("python", discoveredWorker());
  const unreviewed = await createWithWorker("python-unreviewed", discoveredWorker(true));
  const missing = await createWithWorker("python-missing", undefined);
  try {
    expect(pinned.exitCode).toBe(0);
    expect(pinned.err).toContain("Isolated Python analysis pinned to the qualified local worker");
    const created = JSON.parse(pinned.out);
    expect(created.engagement.allowedCapabilities).toEqual(["web.fetch", "web.inspect", ...trio]);
    expect(created.engagement.workerEnvironmentDigest).toBe(sha256Digest("field-worker"));
    expect(created.plan.phases.map((phase: { capabilities: string[] }) => phase.capabilities)).toEqual([["web.fetch", "web.inspect", ...trio]]);
    expect(created.pythonExecution).toBe("qualified");
    expect(created.coverage.limitations.join(" ")).toContain("inside the qualified worker");
    expect(created.fieldReport.analyses).toEqual([]);

    // An unreviewed or absent worker leaves the scope read-only; nothing is pinned or installed for it.
    for (const result of [unreviewed, missing]) {
      expect(result.exitCode).toBe(0);
      expect(result.err).toContain("Isolated Python analysis unavailable");
      expect(result.err).not.toContain("pinned to the qualified local worker");
      const created = JSON.parse(result.out);
      expect(created.engagement.allowedCapabilities).toEqual(["web.fetch", "web.inspect"]);
      expect(created.engagement.workerEnvironmentDigest).toBeUndefined();
      expect(created.plan.phases.map((phase: { capabilities: string[] }) => phase.capabilities)).toEqual([["web.fetch", "web.inspect"]]);
      expect(created.pythonExecution).toBe("unavailable");
      expect(created.coverage.limitations.join(" ")).toContain("unavailable");
    }
  } finally { for (const space of [pinned, unreviewed, missing]) rmSync(space.dir, { recursive: true, force: true }); }
});

/** Completes a field survey inside a CLI database with a scripted local model, so a stored report exists to verify. */
async function completedFieldSurvey(db: string): Promise<string> {
  const store = new MonolithStore({ dbPath: db });
  const { transport } = fakeFieldWebTransport();
  const scripts = [fieldMenuChoice(fieldChoiceFor("/")), fieldDone];
  try {
    const desk = new EngagementDesk(store, createDefaultDomainRegistry(), undefined, undefined, undefined, undefined,
      () => scriptedFieldModel(scripts, []).hal, undefined, undefined, undefined, undefined,
      { originalStore: recordingOriginalStore().store, acquirer: fieldFactory(transport) });
    await desk.createField({ missionId: "fm", operator: "op", objective: "Survey the approved web surface of the target.", fieldWeb: ["https://target.example"],
      authorization: "Written authorization REF-1", localModel: "test-model", automation: "phase" });
    return (await desk.advance("fm", "field")).fieldReport!.digest;
  } finally { store.close(); }
}

/** A reviewed worker that answers the fixed report verifier from the minimized input it receives. */
function verifierWorker(): { worker: PythonWorker; executions: () => number } {
  let executions = 0;
  return { executions: () => executions, worker: { ...discoveredWorker(), async execute(job, _signal, authorized) {
    expect(authorized?.()).toBe(true);
    expect(job.scriptDigest).toBe(FIELD_REPORT_TOOL_DIGEST);
    executions++;
    return { status: "succeeded", stdout: JSON.stringify(expectedFieldReportReview(JSON.parse(job.inputs[0]!.rawContent))), stderr: "", exitCode: 0, durationMs: 3, cleanupVerified: true };
  } } };
}

async function verifyReport(db: string, args: readonly string[], worker?: PythonWorker) {
  let out = "", err = "";
  const result = await runCli(["engagement", "verify-report", "--db", db, "--mission", "fm", "--engagement", "field", ...args],
    { stdout: text => { out += text; }, stderr: text => { err += text; } }, { discoverChatWorker: async () => worker });
  return { exitCode: result.exitCode, out, err };
}

test("the CLI verifies stored field report totals only with an exact digest, the authorized operator, explicit confirmation and a reviewed worker", async () => {
  const { dir, db } = workspace("verify");
  try {
    const digest = await completedFieldSurvey(db);
    const { worker, executions } = verifierWorker();
    const confirmed = ["--confirm-verify", "--report-digest", digest, "--operator", "op"];

    // Nothing reaches a worker without each explicit element.
    let result = await verifyReport(db, ["--report-digest", digest, "--operator", "op"], worker);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("--confirm-verify");
    result = await verifyReport(db, ["--confirm-verify", "--operator", "op"], worker);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("Exact --report-digest is required");
    result = await verifyReport(db, confirmed);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("reviewed qualified local Docker worker");
    result = await verifyReport(db, ["--confirm-verify", "--report-digest", digest, "--operator", "someone"], worker);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("An exact writable field report and its authorized operator are required");
    result = await verifyReport(db, ["--confirm-verify", "--report-digest", sha256Digest("another report"), "--operator", "op"], worker);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("An exact writable field report and its authorized operator are required");
    expect(executions()).toBe(0);

    // The authorized operator's exact digest runs the fixed verifier once and records the decision.
    result = await verifyReport(db, confirmed, worker);
    expect(result.exitCode).toBe(0);
    expect(executions()).toBe(1);
    const verified = JSON.parse(result.out);
    expect(verified.fieldReportVerification).toMatchObject({ decision: "allow", metadata: { reportDigest: digest, consistent: true } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

describe("field required analysis", () => {
  test("a required analysis is named on stderr and pinned into the engagement", async () => {
    const created = await createWithWorker("require-analysis", discoveredWorker(), ["--require-analysis"]);
    try {
      expect(created.exitCode).toBe(0);
      expect(created.err).toContain("Isolated Python analysis is required before this survey can finish.");
      expect(JSON.parse(created.out).engagement.requiredAnalysis).toBe(true);
    } finally {
      rmSync(created.dir, { recursive: true, force: true });
    }
  });

  test("a required analysis is refused without a reviewed qualified local Docker worker", async () => {
    const created = await createWithWorker("require-analysis-missing", undefined, ["--require-analysis"]);
    try {
      expect(created.exitCode).not.toBe(0);
      expect(created.err).toContain("Required analysis requires a reviewed qualified local Docker worker.");
    } finally {
      rmSync(created.dir, { recursive: true, force: true });
    }
  });
});
