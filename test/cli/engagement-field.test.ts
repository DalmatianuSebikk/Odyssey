import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../../src/cli/main.ts";
import type { HalTransport } from "../../src/hal/provider/transport.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import { REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";
import { FIELD_WEB_JOB_RESERVATION_BYTES } from "../../src/contracts/field-web.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { expectedFieldReportReview, FIELD_REPORT_TOOL_DIGEST } from "../../src/execution/field-report-verifier.ts";
import { fakeFieldWebTransport, fieldChoiceFor, fieldDone, fieldFactory, fieldMenuChoice, recordingOriginalStore, scriptedFieldModel } from "../helpers/field-rig.ts";

/** Answers the loopback Ollama inventory with the given installed model names; no model is ever asked anything. */
function inventoryTransport(models: readonly string[], calls: string[] = []): HalTransport {
  return async request => {
    calls.push(request.url);
    if (!request.url.endsWith("/api/tags")) throw new Error("No model answered in this test.");
    return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null,
      textBody: JSON.stringify({ models: models.map(name => ({ name, digest: "a".repeat(64), size: 1024 })) }) } };
  };
}

const ORIGINS = "https://target.example,http://second.example";

/** `engagement start <origins> [options]`: the origin is the first token after the subcommand. */
function start(db: string, origins: string, options: readonly string[] = []) {
  return ["engagement", "start", origins, "--db", db, ...options];
}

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

test("a survey starts from the origin alone, and anything it cannot use creates nothing", async () => {
  const { db } = workspace("validation");
  const refused = "Survey options require `odyssey engagement start <origin>`";

  let result = await run(["engagement", "start", "--db", db, "--mission", "fm"]);
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("Name the origin to survey");
  expect(existsSync(db)).toBe(false);

  // Laboratory options never carry into a survey.
  for (const option of ["--web-lab", "--confirm-lab", "--account-lab", "--kind penetration-testing"]) {
    const args = option.split(" ");
    result = await run(start(db, "https://target.example", ["--mission", "fm", ...args]));
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("Laboratory options do not apply to a survey");
  }

  // The origin, the depth and the limits are validated before anything is stored or requested.
  for (const [origins, options, message] of [
    ["ftp://target.example", ["--mission", "fm"], "Field web origins must be bare http(s) origins"],
    ["https://target.example", ["--mission", "fm", "--depth", "wider"], "--depth must be read-only, active or full"],
    ["https://target.example", ["--mission", "fm", "--max-actions", "0"], "--max-actions must be a whole number from 1 to 1000"],
    ["https://target.example", ["--mission", "fm", "--max-actions", "1.5"], "--max-actions must be a whole number from 1 to 1000"],
    ["https://target.example", ["--mission", "fm", "--max-actions", "1001"], "--max-actions must be a whole number from 1 to 1000"],
  ] as const) {
    result = await run(start(db, origins, options));
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain(message);
  }
  result = await run(start(db, "https://target.example,https://target.example", ["--mission", "fm"]));
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("Duplicate field web origin");

  // Survey options never carry into a laboratory or an existing engagement.
  result = await run(["engagement", "create", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-lab", "--ignore-robots"]);
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain(refused);
  result = await run(["engagement", "demo", "https://target.example", "--db", db, "--mission", "fm", "--operator", "op", "--confirm-lab"]);
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain(refused);
  result = await run(["engagement", "advance", "--db", db, "--mission", "fm", "--engagement", "field", "--depth", "full"]);
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain(refused);

  expect(existsSync(db)).toBe(false);

  // An operation on a mission without an engagement still names the engagement it means.
  result = await run(["engagement", "status", "--db", db, "--mission", "absent"]);
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("Existing operations require --engagement");
});

test("the local model is verified before a survey is created", async () => {
  const { db } = workspace("model");

  let result = await run(start(db, "https://target.example", ["--mission", "fm", "--local-model", "test-model"]), inventoryTransport(["other-model"]));
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain('Model "test-model" is not installed in the local Ollama server');
  expect(existsSync(db)).toBe(false);

  result = await run(start(db, "https://target.example", ["--mission", "fm", "--local-model", "test-model"]), async () => { throw new Error("connection refused"); });
  expect(result.exitCode).toBe(1);
  expect(result.err).toContain("local Ollama server is unavailable");
  expect(existsSync(db)).toBe(false);
});

/** Names a hosted HAL profile on the command line; no configuration file is read for it. */
const CONFIGURED_PROVIDER = ["--hal-profile", "custom", "--base-url", "https://provider.example/v1", "--model", "survey-model"];

test("without --local-model one command starts the survey on the HAL provider the operator configured", async () => {
  const { dir, db } = workspace("configured");
  try {
    const calls: string[] = [];
    const offline: HalTransport = async request => { calls.push(request.url); throw new Error("No model answered in this test."); };

    // The mock profile is no reasoner for target-derived data; nothing is created for it.
    let result = await run(start(db, "https://target.example", ["--mission", "fm", "--hal-profile", "mock"]), offline);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("requires a real provider profile");
    expect(result.err).toContain("or on an installed --local-model");
    expect(existsSync(db)).toBe(false);

    // One command creates the mission and runs the survey. The exact origin is echoed back as it will be requested,
    // in the normalized spelling, and the configured provider is asked nothing before the mission exists.
    result = await run(start(db, "HTTP://Target.Example:443", ["--mission", "fm", "--depth", "active", ...CONFIGURED_PROVIDER]), offline);
    expect(result.exitCode).toBe(0);
    expect(result.err).toContain("Surveying http://target.example:443 at the active depth.");
    expect(result.err).not.toContain("Ollama");
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls)).toEqual(new Set(["https://provider.example/v1/chat/completions"]));
    const started = JSON.parse(result.out);
    expect(started.missionId).toBe("fm");
    expect(started.engagementId).toBe("field");
    expect(started.origins).toEqual(["http://target.example:443"]);
    expect(started.depth).toBe("active");
    expect(started.engagement.providerData).toBe("configured-provider");
    expect(started.engagement.localModel).toBeUndefined();
    expect(started.engagement.operatorIdentity).toBe("Operator");
    expect(started.engagement.authorization.reference).toBe("Operator started this field mission for http://target.example:443.");
    expect(started.engagement.fieldScope).toEqual({ origins: ["http://target.example:443"], excludePaths: [], respectRobots: true, allowPrivateAddresses: true, depth: "active" });
    // With no answer the run ends partial after a bounded number of requests; nothing was fetched and no action ran.
    expect(started.runs.map((run: { state: string }) => run.state)).toEqual(["partial"]);
    expect(started.actions).toEqual([]);
    expect(started.providerExecution.reservations.every((item: { decision: string; metadata: { model: string; operation: string } }) =>
      item.decision === "allow" && item.metadata.model === "survey-model" && item.metadata.operation === "hal.assessment-step")).toBe(true);

    // Every later dispatch resolves the configured provider again and refuses without a real profile; the survey is the mission's only engagement.
    result = await run(["engagement", "advance", "--db", db, "--mission", "fm", "--hal-profile", "mock"], offline);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("requires a real provider profile");
    result = await run(["engagement", "advance", "--db", db, "--mission", "fm", ...CONFIGURED_PROVIDER], offline);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.out).runs.map((run: { state: string }) => run.state)).toEqual(["partial"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a survey is created with its scope and reported through the normal commands", async () => {
  const { dir, db } = workspace("create");
  try {
    const calls: string[] = [];
    let result = await run(start(db, ORIGINS, ["--mission", "fm", "--objective", "Survey two owned origins", "--exclude-path", "/private", "--max-actions", "20",
      "--local-model", "test-model"]), inventoryTransport(["test-model", "second"], calls));
    expect(result.exitCode).toBe(0);
    expect(calls[0]).toBe("http://127.0.0.1:11434/api/tags");
    expect(calls.every(url => url.startsWith("http://127.0.0.1:11434/"))).toBe(true);
    expect(result.err).toContain("Surveying https://target.example, http://second.example at the full depth.");
    const created = JSON.parse(result.out);
    expect(created.engagement.engagementId).toBe("field");
    expect(created.engagement.profile).toBe("field-web");
    expect(created.engagement.operatorIdentity).toBe("Operator");
    expect(created.engagement.authorization.reference).toBe("Operator started this field mission for https://target.example, http://second.example.");
    expect(created.engagement.fieldScope).toEqual({ origins: ["https://target.example", "http://second.example"], excludePaths: ["/private"], respectRobots: true,
      allowPrivateAddresses: true, depth: "full" });
    expect(created.engagement.fixtures.map((pin: { fixtureId: string }) => pin.fixtureId)).toEqual(["scope-0", "scope-1"]);
    // A survey runs to its own limits: up to 1,000 actions, 1,000 steps and twelve hours (ADR 0091).
    expect(created.engagement.limits).toEqual({ actions: 20, bytes: 20 * FIELD_WEB_JOB_RESERVATION_BYTES, steps: 1000, wallMs: 43200000 });
    expect(created.engagement.automation).toBe("phase");
    expect(created.plan.planId).toBe("field-plan");
    expect(created.plan.phases.map((phase: { phaseId: string }) => phase.phaseId)).toEqual(["survey"]);
    expect(created.runs.length).toBe(1);
    expect(created.runs[0].state).not.toBe("running");
    expect(created.fieldReport.schemaVersion).toBe("field-web-report-v1");
    expect(created.fieldReport.scope).toEqual({ origins: ["https://target.example", "http://second.example"], excludePaths: ["/private"], respectRobots: true });
    expect(created.fieldReport.findings).toEqual([]);
    expect(created.fieldReportPreview).toContain("# Field web assessment report");
    expect(created.coverage.limitations.join(" ")).toContain("never confirmed");
    expect(created.webReport).toBeNull();
    // The partial run made no request, so no original response is stored yet.
    expect(existsSync(join(dir, "field-evidence"))).toBe(false);

    result = await run(["engagement", "status", "--db", db, "--mission", "fm", "--engagement", "field"]);
    expect(result.exitCode).toBe(0);
    const status = JSON.parse(result.out);
    expect(status.engagement.digest).toBe(created.engagement.digest);
    expect(status.concerns).toEqual([]);
    // No model has written a mission report in this survey, so the live progress is simply absent.
    expect(status.fieldProgress).toBeUndefined();

    // A survey is the only engagement of its mission, so later commands need no engagement id.
    result = await run(["engagement", "status", "--db", db, "--mission", "fm"]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.out).engagement.digest).toBe(created.engagement.digest);

    result = await run(["engagement", "report", "--db", db, "--mission", "fm"]);
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(result.out);
    expect(report.report.digest).toBe(status.fieldReport.digest);
    expect(report.preview).toContain("## Findings");
    expect(report.reviewed).toBeNull();
    expect(report.progress).toBeNull();

    result = await run(["engagement", "report", "--db", db, "--mission", "fm", "--engagement", "field", "--report-digest", status.fieldReport.digest]);
    expect(result.exitCode).toBe(0);
    result = await run(["engagement", "report", "--db", db, "--mission", "fm", "--engagement", "field", "--report-digest",
      status.fieldReport.digest.slice(0, -4) + "0000"]);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("Exact field web report digest is unavailable");

    // A mission holds one engagement of a kind.
    result = await run(start(db, ORIGINS, ["--mission", "fm", "--local-model", "test-model"]), inventoryTransport(["test-model"]));
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("fresh mission ID");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("scope flags are explicit: robots policy can be ignored, the depth chosen, a mission ID generated, and per-action automation refused", async () => {
  const { dir, db } = workspace("flags");
  try {
    // A survey runs on the phase approved at start: nothing can grant a later exact-action approval.
    const refused = await run(start(db, ORIGINS, ["--local-model", "test-model", "--automation", "action"]), inventoryTransport(["test-model"]));
    expect(refused.exitCode).toBe(1);
    expect(refused.err).toContain("--automation does not apply to odyssey engagement start");
    expect(existsSync(db)).toBe(false);

    const result = await run(start(db, ORIGINS, ["--local-model", "test-model", "--ignore-robots", "--depth", "read-only"]), inventoryTransport(["test-model"]));
    expect(result.exitCode).toBe(0);
    const created = JSON.parse(result.out);
    expect(created.missionId).toMatch(/^field-[0-9a-f]{12}$/);
    expect(created.engagement.fieldScope).toEqual({ origins: ["https://target.example", "http://second.example"], excludePaths: [], respectRobots: false,
      allowPrivateAddresses: true, depth: "read-only" });
    expect(created.engagement.automation).toBe("phase");
    // The plan and its one phase are approved at start, so no command waits for an approval.
    expect(created.approvals.map((approval: { kind: string }) => approval.kind)).toEqual(["plan", "phase"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** A discovered local worker for the live path; only an unreviewed qualification fails a check. */
function discoveredWorker(unreviewed = false): PythonWorker {
  const digest = sha256Digest("field-worker");
  return { qualification: { schemaVersion: "python-worker-v1", imageId: digest, runtimeDigest: digest, environmentDigest: digest, qualifiedAt: "2026-12-23T10:00:00.000Z",
    pythonVersion: "3.12.0", checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, !(unreviewed && key === REVIEWED_TOOL_WORKER_CHECKS[0])])) },
    execute: async () => { throw new Error("A survey without a model answer dispatches no Python job."); } };
}

async function startWithWorker(name: string, worker: PythonWorker | undefined, extraArgs: readonly string[] = []) {
  const space = workspace(name);
  let out = "", err = "";
  const result = await runCli(start(space.db, "https://target.example", ["--mission", "fm", "--local-model", "test-model", ...extraArgs]),
    { stdout: text => { out += text; }, stderr: text => { err += text; } }, { transport: inventoryTransport(["test-model"]), discoverChatWorker: async () => worker });
  return { ...space, exitCode: result.exitCode, out, err };
}

test("isolated Python joins a survey only when a reviewed qualified local worker is discovered", async () => {
  const trio = ["script.create", "script.revise", "python.run"];
  const pinned = await startWithWorker("python", discoveredWorker());
  const unreviewed = await startWithWorker("python-unreviewed", discoveredWorker(true));
  const missing = await startWithWorker("python-missing", undefined);
  try {
    expect(pinned.exitCode).toBe(0);
    expect(pinned.err).toContain("Isolated Python analysis pinned to the qualified local worker");
    expect(pinned.err).toContain("Surveying https://target.example at the full depth.");
    const created = JSON.parse(pinned.out);
    // A qualified worker also brings the survey's shell command capability (ADR 0093).
    expect(created.engagement.allowedCapabilities).toEqual(["web.fetch", "web.inspect", ...trio, "shell.run"]);
    expect(created.engagement.workerEnvironmentDigest).toBe(sha256Digest("field-worker"));
    expect(created.plan.phases.map((phase: { capabilities: string[] }) => phase.capabilities)).toEqual([["web.fetch", "web.inspect", ...trio, "shell.run"]]);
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
    const created = await startWithWorker("require-analysis", discoveredWorker(), ["--require-analysis"]);
    try {
      expect(created.exitCode).toBe(0);
      expect(created.err).toContain("Isolated Python analysis is required before this survey can finish.");
      expect(JSON.parse(created.out).engagement.requiredAnalysis).toBe(true);
    } finally {
      rmSync(created.dir, { recursive: true, force: true });
    }
  });

  test("a required analysis is refused without a reviewed qualified local Docker worker", async () => {
    const created = await startWithWorker("require-analysis-missing", undefined, ["--require-analysis"]);
    try {
      expect(created.exitCode).not.toBe(0);
      expect(created.err).toContain("Required analysis requires a reviewed qualified local Docker worker.");
    } finally {
      rmSync(created.dir, { recursive: true, force: true });
    }
  });
});
