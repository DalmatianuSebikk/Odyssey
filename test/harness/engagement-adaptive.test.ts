import { expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/index.ts";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const imageId = sha256Digest("test-worker");
const expectedOutput = JSON.stringify({ responses: [{ contentType: "text/plain", cookieSecure: null, cookieHttpOnly: null }, { contentType: "application/json", cookieSecure: true, cookieHttpOnly: true }] });
const qualification = { schemaVersion: "python-worker-v1" as const, imageId, runtimeDigest: sha256Digest("test-runtime"),
  environmentDigest: sha256Digest("test-environment"), qualifiedAt: "2026-12-21T00:00:00.000Z",
  pythonVersion: "test", checks: { fixture: true } };

test("adaptive assessment uses failed worker feedback, new source revision and independently verified output", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  let calls = 0;
  const worker: PythonWorker = { qualification, async execute(job) {
    calls++;
    expect(job.sourceDigest).toBe(sha256Digest(job.source));
    expect(job.inputs.length).toBe(2);
    expect(job.jobId).toBeTruthy();
    return calls === 1
      ? { status: "failed", exitCode: 1, stdout: "", stderr: "KeyError: headerz", durationMs: 1, cleanupVerified: true }
      : { status: "succeeded", exitCode: 0, stdout: expectedOutput, stderr: "", durationMs: 1, cleanupVerified: true };
  } };
  try {
    const desk = new EngagementDesk(store, undefined, async () => worker);
    await desk.create({ missionId: "adaptive", operator: "operator", workerImage: imageId, automation: "phase" });
    const final = await desk.advance("adaptive", "laboratory");
    expect(final.runs[0]?.state).toBe("completed");
    expect(final.scripts).toHaveLength(2);
    expect(final.actions.map(a => a.status)).toEqual(["succeeded", "succeeded", "failed", "succeeded"]);
    expect(final.steps.map(s => s.intent)).toEqual(["continue", "continue", "continue", "continue", "continue", "continue", "done"]);
    expect(calls).toBe(2);
    const runId = final.runs[0]!.runId;
    expect(store.listEvidence("adaptive", runId).filter(e => e.artifactKind === "python-result").length).toBe(2);
    expect(store.listReasoningRecords("adaptive", runId).some(r => r.kind === "normalized-feature" && r.value === true)).toBe(true);
    expect(store.listContextSnapshots("adaptive", runId).length).toBeGreaterThan(5);
  } finally { store.close(); }
});

test("action mode persists pending exact approval, resumes once and completes only after evidence", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const desk = new EngagementDesk(store);
    await desk.create({ missionId: "approved", operator: "operator", automation: "action" });
    const pending = await desk.advance("approved", "laboratory");
    expect(pending.runs[0]?.state).toBe("suspended");
    expect(pending.actions).toHaveLength(0);
    expect(pending.concerns[0]?.kind).toBe("approval");
    const id = pending.concerns[0]!.concernId;
    await expect(desk.approve("approved", "laboratory", id, "foreign")).rejects.toThrow();
    await desk.approve("approved", "laboratory", id, "operator");
    const complete = await desk.advance("approved", "laboratory");
    expect(complete.runs[0]?.state).toBe("completed");
    expect(complete.actions).toHaveLength(1);
    expect(complete.concerns[0]?.state).toBe("resolved");
    expect(complete.approvals.some(a => a.kind === "action" && a.usedAt !== null)).toBe(true);
  } finally { store.close(); }
});


test("manual pause cancels in-flight Python, preserves the charged unknown receipt and resumes without replay", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  let calls = 0;
  let recoveries = 0;
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  const worker: PythonWorker = { qualification, async recover() { recoveries++; return true; }, async execute(_job, signal) {
    calls++;
    if (calls === 1) {
      started();
      await new Promise<void>(resolve => {
        if (signal?.aborted) resolve();
        else signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      return { status: "cancelled", exitCode: null, stdout: "", stderr: "", durationMs: 100, cleanupVerified: true };
    }
    return { status: "succeeded", exitCode: 0, stdout: expectedOutput, stderr: "", durationMs: 1, cleanupVerified: true };
  } };
  try {
    const desk = new EngagementDesk(store, undefined, async () => worker);
    await desk.create({ missionId: "paused", operator: "operator", workerImage: imageId, automation: "phase" });
    const running = desk.advance("paused", "laboratory");
    await waiting;
    await desk.control("paused", "laboratory", "pause", "operator");
    await expect(desk.control("paused", "laboratory", "resume", "operator")).rejects.toThrow();
    const paused = await running;
    expect(paused.runs[0]?.state).toBe("suspended");
    expect(paused.actions.at(-1)?.status).toBe("outcome-unknown");
    expect(paused.actions.at(-1)?.reservedBytes).toBeGreaterThan(0);
    await desk.control("paused", "laboratory", "resume", "operator");
    const resumed = await desk.advance("paused", "laboratory");
    expect(resumed.runs[0]?.state).toBe("completed");
    expect(calls).toBe(2);
    expect(recoveries).toBe(0);
    expect(resumed.actions.find(a => a.status === "outcome-unknown")?.reason).toContain("cleanup verified");
    expect(resumed.actions.filter(a => a.action.capabilityId === "python.run").map(a => a.status)).toEqual(["outcome-unknown", "succeeded"]);
  } finally { store.close(); }
});

test("pausing during HAL inference aborts the provider and persists an interrupted step", async () => {
  const { setupEngagement, NOW, UNTIL } = await import("../helpers/engagement.ts");
  const { HalRuntime } = await import("../../src/hal/index.ts");
  const { EngagementWorkflow } = await import("../../src/harness/engagement-workflow.ts");
  const store = new MonolithStore({ dbPath: ":memory:" });
  const identity = { adapterId: "hal-test", providerKind: "mock" as const, modelIdentity: "test", syntheticMock: true };
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  let aborted = false;
  const hal = new HalRuntime({ identity, async invoke(_request, signal) {
    started();
    await new Promise<void>(resolve => {
      if (signal?.aborted) resolve();
      else signal?.addEventListener("abort", () => resolve(), { once: true });
    });
    aborted = signal?.aborted === true;
    return { ok: false, adapterIdentity: identity, errorCode: "cancelled", message: "Cancelled", retryable: false, providerUsage: null };
  } });
  try {
    const { supervisor, plan } = setupEngagement(store);
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    const workflow = new EngagementWorkflow(store, supervisor, () => NOW, hal);
    const run = workflow.startRun("e");
    const advancing = workflow.advance("e");
    await waiting;
    await workflow.control("e", "pause", "operator");
    await expect(workflow.control("e", "resume", "operator")).rejects.toThrow();
    expect((await advancing).state).toBe("suspended");
    expect(aborted).toBe(true);
    expect(store.engagements.listSteps("m", run.runId)[0]?.status).toBe("interrupted");
    expect((await workflow.control("e", "resume", "operator")).state).toBe("running");
  } finally { store.close(); }
});

test("compact local inference repairs both invalid successful output and a failed process without review", async () => {
  const { HalRuntime, ProviderHalAdapter, resolveProviderProfile } = await import("../../src/hal/index.ts");
  const { EngagementWorkflow } = await import("../../src/harness/engagement-workflow.ts");
  const { ChandraSupervisor, createDefaultM0Policy } = await import("../../src/chandra/index.ts");
  const store = new MonolithStore({ dbPath: ":memory:" });
  const sources = ["print('wrong-output')", "raise NameError('missing')", "print('repaired')"];
  let attempts = 0;
  const worker: PythonWorker = { qualification, async execute(job) {
    expect(job.source).toBe(sources[attempts]);
    expect(job.inputs.length).toBe(2);
    expect(job.inputs[0]?.rawContent).toContain("text/plain");
    expect(job.inputs[1]?.rawContent).toContain("application/json");
    attempts++;
    if (attempts === 1) return { status: "succeeded", exitCode: 0, stdout: JSON.stringify({ responses: [{ contentType: "text/plain", cookieSecure: null, cookieHttpOnly: null }, { contentType: "application/json", cookieSecure: null, cookieHttpOnly: null }] }), stderr: "", durationMs: 1, cleanupVerified: true };
    if (attempts === 2) return { status: "failed", exitCode: 1, stdout: "", stderr: "NameError: missing", durationMs: 1, cleanupVerified: true };
    return { status: "succeeded", exitCode: 0, stdout: expectedOutput, stderr: "", durationMs: 1, cleanupVerified: true };
  } };
  try {
    const desk = new EngagementDesk(store, undefined, async () => worker);
    await desk.create({ missionId: "compact-repair", operator: "operator", workerImage: imageId, automation: "phase", localModel: "test:local" });
    let alreadyRepeated = false;
    const adapter = new ProviderHalAdapter({ profile: resolveProviderProfile({ profileId: "local-openai" }), env: {}, transport: async req => {
      const schema = JSON.parse(req.body!).response_format.json_schema.schema;
      const messages = JSON.parse(req.body!).messages as { content: string }[];
      const body = messages.map(m => m.content).join("\n");
      const choice = schema.properties.choice.enum[0] as string;
      let source = "";
      if (choice === "create") source = sources[0]!;
      else if (choice.startsWith("repair-")) {
        expect(body).toContain(attempts === 1 ? "stdout failed independent" : "NameError: missing");
        if (attempts === 1) {
          expect(body).toContain("/responses/1/cookieSecure");
          expect(body).toContain("/responses/1/cookieHttpOnly");
        }
        if (attempts === 1 && !alreadyRepeated) { source = sources[0]!; alreadyRepeated = true; }
        else {
          if (attempts === 1) expect(body).not.toContain(sources[0]!);
          source = sources[attempts]!;
        }
      }
      const content = JSON.stringify({ choice, source, reason: "Perform bounded assessment step" });
      return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null,
        textBody: JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10 } }) } };
    } });
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId: "compact-repair", allowedFixtureRoots: [], allowedCapabilities: ["fixture.read", "persistence.local", "python.run"], limits: { softBudget: 6000, hardLimit: 16000, modelContextCapacity: 20000 } }));
    const workflow = new EngagementWorkflow(store, supervisor, () => new Date().toISOString(), new HalRuntime(adapter), worker);
    for (let i = 0; i < 15; i++) {
      const run = await workflow.advance("laboratory");
      if (run.state !== "running") break;
    }
    const final = desk.status("compact-repair", "laboratory");
    expect(final.runs[0]?.state).toBe("completed");
    expect(final.scripts).toHaveLength(3);
    expect(attempts).toBe(3);
    expect(final.concerns).toHaveLength(0);
    expect(final.steps.some(s => s.status === "failed" && s.reason?.includes("already been attempted"))).toBe(true);
    expect(final.scripts.map(script => final.executionResults.find(result => result.observed.scriptDigest === script.digest)?.verifiedAgainstFixture)).toEqual([false, false, true]);
    expect(final.coverage.pythonVerified).toBe(true);
  } finally { store.close(); }
});

test("an expired HAL scheduler cannot terminate or release the successor's durable lease", async () => {
  const { setupEngagement, NOW, UNTIL } = await import("../helpers/engagement.ts");
  const { HalRuntime } = await import("../../src/hal/index.ts");
  const { EngagementWorkflow } = await import("../../src/harness/engagement-workflow.ts");
  const store = new MonolithStore({ dbPath: ":memory:" });
  let now = NOW;
  let started!: () => void, release!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  const stale = new Promise<void>(resolve => { release = resolve; });
  const identity = { adapterId: "stale-hal", providerKind: "mock" as const, modelIdentity: "test", syntheticMock: true };
  const hal = new HalRuntime({ identity, async invoke() {
    started(); await stale;
    return { ok: false, adapterIdentity: identity, errorCode: "adapter-error", message: "Late failure", retryable: false, providerUsage: null };
  } });
  try {
    const { supervisor, plan } = setupEngagement(store);
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    const workflow = new EngagementWorkflow(store, supervisor, () => now, hal);
    const run = workflow.startRun("e");
    const pending = workflow.advance("e");
    await waiting;
    now = new Date(Date.parse(NOW) + 180001).toISOString();
    store.engagements.acquireLease("m", "e", run.runId, plan.digest, "successor", now, 180000);
    release();
    expect((await pending).state).toBe("running");
    expect(store.getRun("m", run.runId)?.state).toBe("running");
    expect(store.engagements.ownsLease("m", run.runId, "successor", now)).toBe(true);
    expect(store.engagements.listSteps("m", run.runId)[0]?.status).toBe("interrupted");
    store.engagements.releaseLease("m", run.runId, "successor", now);
  } finally { store.close(); }
});

test("physical model transport requires current lease, durable reservation, and exact local model digest", async () => {
  const { ChandraSupervisor, createM1ProviderPolicy } = await import("../../src/chandra/index.ts");
  const { bindAssessmentProviderSignal, createGatedHalTransport, pinAssessmentProviderModel } = await import("../../src/harness/provider.ts");
  let failAudit = false, calls = 0;
  const store = new MonolithStore({ dbPath: ":memory:", faultInjector(point) { if (failAudit && point === "write-audit") throw new Error("audit persistence unavailable"); } });
  try {
    const missionId = "provider-reservations", engagementId = "laboratory", model = "test-local:7b";
    const desk = new EngagementDesk(store);
    const current = await desk.create({ missionId, operator: "operator", localModel: model, automation: "phase" });
    const runId = current.runs[0]!.runId, planDigest = current.plan!.digest;
    let now = new Date().toISOString();
    const clock = () => now;
    store.engagements.acquireLease(missionId, engagementId, runId, planDigest, "lease-provider", now, 180000);
    const controller = new AbortController();
    bindAssessmentProviderSignal(controller.signal, { missionId, engagementId, runId, token: "lease-provider", consumer: "hal", store, now: clock });
    const supervisor = new ChandraSupervisor(createM1ProviderPolicy({ missionId, allowedFixtureRoots: [], allowedProviderHosts: ["127.0.0.1:11434"], allowedDataClasses: ["synthetic-evidence"] }));
    const transport = createGatedHalTransport({ store, supervisor, now: clock, transport: async () => {
      calls++; return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null, textBody: "{}" } };
    } });
    const dispatch = (operation: "assessment-local-model-inventory" | "hal.assessment-step") => transport({
      url: operation === "hal.assessment-step" ? "http://127.0.0.1:11434/v1/chat/completions" : "http://127.0.0.1:11434/api/tags",
      method: operation === "hal.assessment-step" ? "POST" : "GET", headers: {}, body: null, timeoutMs: 1000,
      metadata: { missionId, runId, conversationId: null, dataClass: "synthetic-evidence", model, operation }, signal: controller.signal,
    });
    expect((await dispatch("hal.assessment-step")).ok).toBe(false);
    expect(calls).toBe(0);
    expect((await dispatch("assessment-local-model-inventory")).ok).toBe(true);
    expect((await dispatch("hal.assessment-step")).ok).toBe(false);
    expect(pinAssessmentProviderModel(controller.signal, model, "a".repeat(64))).toBe(true);
    expect((await dispatch("hal.assessment-step")).ok).toBe(true);
    expect((await dispatch("assessment-local-model-inventory")).ok).toBe(true);
    expect(pinAssessmentProviderModel(controller.signal, model, "b".repeat(64))).toBe(false);
    expect((await dispatch("hal.assessment-step")).ok).toBe(false);
    expect(calls).toBe(3);
    const reservations = () => store.listAudit(missionId, runId).filter(a => a.action === "assessment:provider.reserve");
    expect(reservations()).toHaveLength(3);
    failAudit = true;
    await expect(dispatch("assessment-local-model-inventory")).rejects.toThrow();
    expect(calls).toBe(3);
    failAudit = false;
    expect(reservations()).toHaveLength(3);
    now = new Date(Date.parse(now) + 180001).toISOString();
    store.engagements.acquireLease(missionId, engagementId, runId, planDigest, "replacement", now, 180000);
    expect((await dispatch("assessment-local-model-inventory")).ok).toBe(false);
    expect(calls).toBe(3);
    expect(reservations()).toHaveLength(3);
  } finally { store.close(); }
});
