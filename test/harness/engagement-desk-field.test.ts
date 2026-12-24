import { expect, test } from "bun:test";
import { sha256Digest, type Sha256Digest } from "../../src/contracts/index.ts";
import { parseFieldWebAcquisition } from "../../src/contracts/field-web.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { EngagementDesk, localAssessmentRuntime, standardFieldObjective } from "../../src/harness/engagement-desk.ts";
import type { ConfiguredFieldProvider } from "../../src/harness/engagement-desk.ts";
import { FIELD_WEB_DATA_CLASS, M1_PROVIDER_INFERENCE_CAPABILITY } from "../../src/chandra/index.ts";
import { FIELD_WEB_DATA_BOUNDARY_NOTICE, FIELD_WEB_JOB_OUTPUT_BYTES, FIELD_WEB_WORKER_EGRESS_ACTION } from "../../src/contracts/field-web.ts";
import { buildFieldWebMenuMessages } from "../../src/hal/provider/field-web-menu.ts";
import type { HalDomainReasoningRequest, HalEvidenceItem, HalHttpRequest, HalModelAdapter, HalTransport, ProviderProfile } from "../../src/hal/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import type { FieldWebAcquirerFactory } from "../../src/execution/field-web-executor.ts";
import type { FieldWebOriginalStore } from "../../src/execution/field-web-originals.ts";
import type { PythonWorker, PythonWorkerJob, PythonWorkerResult } from "../../src/execution/python-worker.ts";
import { REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";
import { expectedFieldReportReview, FIELD_REPORT_TOOL_DIGEST, verifyFieldReportReview } from "../../src/execution/field-report-verifier.ts";
import { fieldAcquisition, FIELD_ORIGIN } from "../helpers/field-engagement.ts";
import { fieldWebContextLimits } from "../../src/harness/field-web-workflow.ts";
import { fakeFieldWebTransport, fieldBase, fieldChoice, fieldChoiceFor, fieldDone, fieldFactory, fieldMenuChoice, fieldRequestAction, recordingOriginalStore, scriptedFieldModel, type FieldScript } from "../helpers/field-rig.ts";

const INPUT = {
  missionId: "field-mission", operator: "operator", objective: "Survey the approved web surface of the target.",
  fieldWeb: ["https://target.example"], authorization: "Written authorization ACME-2026-114", localModel: "test-model", automation: "phase",
} as const;

/** The `provider` option of the desk: resolves the HAL provider the operator configured. */
type FieldProvider = NonNullable<ConstructorParameters<typeof EngagementDesk>[11]>["provider"];
interface DeskOptions { acquirer?: FieldWebAcquirerFactory; originalStore: FieldWebOriginalStore; worker?: PythonWorker;
  /** Re-qualifies the pinned image for a desk that did not create the mission (the CLI path). */
  qualify?: ConstructorParameters<typeof EngagementDesk>[2];
  /** Resolves the configured HAL provider for a survey that names no local model. */
  provider?: FieldProvider;
  /** The workstation advances a survey in time slices (ADR 0091). */
  advanceSliceMs?: number }

/** The desk takes its collaborators positionally; keep the order in one place. */
function fieldDesk(store: MonolithStore, options: DeskOptions, runtime: typeof localAssessmentRuntime = localAssessmentRuntime) {
  return new EngagementDesk(store, createDefaultDomainRegistry(), options.qualify, undefined, undefined, undefined, runtime,
    undefined, undefined, undefined, undefined, { originalStore: options.originalStore, ...(options.acquirer ? { acquirer: options.acquirer } : {}),
      ...(options.worker ? { worker: options.worker } : {}), ...(options.provider ? { provider: options.provider } : {}),
      ...(options.advanceSliceMs !== undefined ? { advanceSliceMs: options.advanceSliceMs } : {}) });
}

/** A desk whose model is scripted and whose target answers from a fake transport. */
function rig(scripts: readonly FieldScript[], worker?: PythonWorker) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const { transport, fetches } = fakeFieldWebTransport();
  const { store: originalStore, originals } = recordingOriginalStore();
  const seen: HalDomainReasoningRequest[] = [];
  const model = () => scriptedFieldModel(scripts, seen).hal;
  const options: DeskOptions = { acquirer: fieldFactory(transport), originalStore, ...(worker ? { worker } : {}) };
  return { store, desk: fieldDesk(store, options, model), fetches, originals, seen, options, model };
}

/** A reviewed worker for the live path: every qualification check passes unless `unreviewed`. */
function reviewedWorker(environmentDigest: Sha256Digest, execute: PythonWorker["execute"], unreviewed = false): PythonWorker {
  return { qualification: { schemaVersion: "python-worker-v1", imageId: environmentDigest, runtimeDigest: environmentDigest, environmentDigest,
    qualifiedAt: "2026-12-23T10:00:00.000Z", pythonVersion: "3.12.0",
    checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, !(unreviewed && key === REVIEWED_TOOL_WORKER_CHECKS[0])])) }, execute };
}

/** The isolated Python surface that the host pins into a field step state. */
interface PythonSurface {
  readonly workerEnvironmentDigest: string;
  readonly evidence: readonly { readonly evidenceId: string; readonly contentHash: string }[];
  readonly scripts: readonly { readonly scriptId: string; readonly revision: number; readonly digest: string; readonly runs: number }[];
  readonly feedback: { readonly scriptDigest: string; readonly status: string; readonly exitCode: number | null; readonly stdout: string } | null;
}
const pythonOf = (request: HalDomainReasoningRequest): PythonSurface | undefined =>
  (JSON.parse(request.assessmentStep!.state) as { python?: PythonSurface }).python;
const SCRIPT_SOURCE = "import json, sys\nacquisitions = json.load(sys.stdin)\nprint(json.dumps({'read': len(acquisitions), 'status': acquisitions[0]['status']}))\n";
const SCRIPT_OUTPUT = JSON.stringify({ read: 1, status: 200 });
const SUCCEEDED = (): PythonWorkerResult => ({ status: "succeeded", stdout: SCRIPT_OUTPUT, stderr: "", exitCode: 0, durationMs: 1, cleanupVerified: true });

/** A reply that ignores the menu and re-proposes the first saved revision as a capability proposal. */
const fieldRunScript: FieldScript = request => {
  const python = pythonOf(request);
  const script = python?.scripts[0];
  if (!python || !script) throw new Error("Expected a saved revision.");
  return { ...fieldBase(), assessmentIntent: "continue", assessmentRationale: "Analyse the committed acquisition inside the isolated worker.",
    capabilityProposals: [{ proposalId: "proposal-" + String(request.assessmentStep!.step), capabilityId: "python.run", missionId: request.missionId, runId: request.runId,
      rationale: "Analyse the committed acquisition inside the isolated worker.", parameters: { scriptId: script.scriptId, scriptDigest: script.digest, environmentDigest: python.workerEnvironmentDigest } }] };
};
const PYTHON_STEPS = [fieldMenuChoice(fieldChoiceFor("/")), fieldMenuChoice(fieldChoice("create"), { source: SCRIPT_SOURCE, reason: "Count the observed status." }),
  fieldMenuChoice(fieldChoice("run-1"), { reason: "Analyse the committed acquisition inside the isolated worker." }), fieldDone] as const;

test("an approved stored field report can verify only minimized totals inside the isolated worker", async () => {
  const digest=sha256Digest("field-worker");
  let executions=0;
  const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key=>[key,true]))},
    async execute(job,_signal,authorized){
      expect(authorized?.()).toBe(true);expect(job.scriptDigest).toBe(FIELD_REPORT_TOOL_DIGEST);expect(sha256Digest(job.source)).toBe(job.sourceDigest);
      const raw=job.inputs[0]!.rawContent;
      expect(raw).not.toContain(FIELD_ORIGIN);expect(raw).not.toContain("/robots.txt");expect(raw).not.toContain("header");
      expect(sha256Digest(raw)).toBe(job.inputs[0]!.contentHash);
      const input=JSON.parse(raw);expect(Object.keys(input).sort()).toEqual(["attempted","reportedCheckFindings","reportedObserved","rows"]);
      executions++;
      return {status:"succeeded",stdout:JSON.stringify(expectedFieldReportReview(input)),stderr:"",exitCode:0,durationMs:3,cleanupVerified:true};
    }};
  const {store,desk,fetches}=rig([fieldMenuChoice(fieldChoiceFor("/")),fieldDone],worker);
  try{
    const created=await desk.createField(INPUT);
    await expect(desk.verifyFieldReport(INPUT.missionId,"field",created.fieldReport!.digest,"operator")).rejects.toThrow(/pause or finish/i);
    const completed=await desk.advance(INPUT.missionId,"field"),report=completed.fieldReport!;
    await expect(desk.verifyFieldReport(INPUT.missionId,"field",report.digest,"another operator")).rejects.toThrow(/authorized operator/i);
    await expect(desk.verifyFieldReport(INPUT.missionId,"field",digest,"operator")).rejects.toThrow(/exact/i);
    expect(executions).toBe(0);
    const verified=await desk.verifyFieldReport(INPUT.missionId,"field",report.digest,"operator");
    expect(executions).toBe(1);expect(fetches).toEqual([FIELD_ORIGIN+"/"]);
    expect(verified.fieldReportVerification?.decision).toBe("allow");
    expect(verified.fieldReportVerification?.metadata).toMatchObject({reportDigest:report.digest,consistent:true,observed:1});
    expect(store.unresolvedChatPython(INPUT.missionId)).toEqual([]);
    expect(store.listAudit(INPUT.missionId,report.runId).filter(item=>item.action==="assessment:field-report-verification-authorize")).toHaveLength(1);
    expect(verifyFieldReportReview({status:"succeeded",exitCode:0,cleanupVerified:true,durationMs:1,stdout:'{"consistent":true}',stderr:""},{attempted:1,reportedObserved:1,reportedCheckFindings:0,rows:[{observed:true,failedChecks:0}]})).toBe(false);
  }finally{store.close();}
});

test("the desk creates, runs and reports a field web engagement", async () => {
  const { store, desk, fetches, originals, seen } = rig([fieldMenuChoice(fieldChoiceFor("/")), fieldMenuChoice(fieldChoiceFor("/robots.txt")), fieldDone]);
  try {
    const created = await desk.createField(INPUT);
    expect(created.engagement.engagementId).toBe("field");
    expect(desk.defaultEngagementId(INPUT.missionId)).toBe("field");
    expect(created.engagement.profile).toBe("field-web");
    expect(created.plan?.phases.map(phase => phase.phaseId)).toEqual(["survey"]);
    expect(created.runs.map(run => run.state)).toEqual(["running"]);

    const status = await desk.advance(INPUT.missionId, "field");
    expect(status.runs.at(-1)?.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/", FIELD_ORIGIN + "/robots.txt"]);
    expect(originals).toHaveLength(2);

    const report = status.fieldReport;
    if (!report) throw new Error("A field report is expected.");
    expect(report.requests).toMatchObject({ attempted: 2, observed: 2, failed: 0, sensitiveExposures: 0 });
    expect(report.scope).toEqual({ origins: ["https://target.example"], excludePaths: [], respectRobots: true });
    expect(report.observations.map(item => item.path).sort()).toEqual(["/", "/robots.txt"]);
    // The fake target sends HSTS but no content-type or framing header: reported as low observations.
    expect(report.findings.filter(item => item.title === "Strict-Transport-Security is missing or short")).toEqual([]);
    expect(report.findings.some(item => item.title === "X-Content-Type-Options is missing" && item.severity === "low")).toBe(true);
    expect(report.findings.every(item => item.status === "observed")).toBe(true);
    expect(status.fieldReportPreview).toContain("# Field web assessment report");
    expect(status.coverage.limitations.some(line => /never confirmed/i.test(line))).toBe(true);
    expect(status.webReport).toBeNull();
    expect(status.concerns).toEqual([]);
    expect(status.fieldScopeDecisions?.filter(item => item.action === "egress:network.fetch").map(item => item.decision)).toEqual(["allow", "allow", "allow"]);
    expect(status.fieldScopeDecisions?.every(item => typeof item.reason === "string" && typeof item.reasonCode === "string")).toBe(true);
    expect(status.fieldScopeDecisions?.some(item => "metadata" in item)).toBe(false);
    expect(seen.every(request => (JSON.parse(request.assessmentStep!.state) as { mode: string }).mode === "field-web")).toBe(true);
  } finally { store.close(); }
});

test("a sensitive exposure suspends the run until the operator approves", async () => {
  const { store, desk, fetches, seen } = rig([fieldMenuChoice(fieldChoiceFor("/.env")), fieldMenuChoice(fieldChoiceFor("/")), fieldDone]);
  try {
    await desk.createField(INPUT);
    const suspended = await desk.advance(INPUT.missionId, "field");
    expect(suspended.runs.at(-1)?.state).toBe("suspended");
    expect(fetches).toEqual([FIELD_ORIGIN + "/.env"]);
    const concern = suspended.concerns.find(item => item.state === "open");
    if (!concern) throw new Error("A review concern is expected.");
    expect(concern.kind).toBe("review");
    expect(concern.message).toContain("/.env");

    const report = suspended.fieldReport;
    if (!report) throw new Error("A field report is expected.");
    expect(report.requests.sensitiveExposures).toBe(1);
    expect(report.findings.some(item => item.title === "Sensitive file exposed" && item.severity === "high")).toBe(true);
    expect(report.reviewRequests.map(item => [item.concernId, item.state])).toEqual([[concern.concernId, "open"]]);
    expect(JSON.stringify(seen)).not.toContain("AWS_SECRET");

    const approved = await desk.approve(INPUT.missionId, "field", concern.concernId, "operator");
    expect(approved.concerns.map(item => item.state)).toEqual(["resolved"]);
    const final = await desk.advance(INPUT.missionId, "field");
    expect(final.runs.at(-1)?.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/.env", FIELD_ORIGIN + "/"]);
    expect(final.fieldReport?.reviewRequests.map(item => item.state)).toEqual(["resolved"]);
    expect(final.fieldReport?.findings.filter(item => item.source === "model-review-request").map(item => item.status)).toEqual([]);
  } finally { store.close(); }
});

test("field web creation refuses a reused mission, missing original storage and invalid scope", async () => {
  const bare = new MonolithStore({ dbPath: ":memory:" });
  try {
    await expect(new EngagementDesk(bare).createField(INPUT)).rejects.toThrow(/original storage/i);
  } finally { bare.close(); }

  const store = new MonolithStore({ dbPath: ":memory:" });
  const { store: originalStore } = recordingOriginalStore();
  const desk = fieldDesk(store, { originalStore });
  try {
    await expect(desk.createField({ ...INPUT, fieldWeb: ["ftp://target.example"] })).rejects.toThrow(/origin/i);
    await expect(desk.createField({ ...INPUT, fieldWeb: [] })).rejects.toThrow(/origin/i);
    store.createMission({ missionId: INPUT.missionId, title: "Taken", objective: "Existing mission.", createdAt: "2026-12-22T10:00:00.000Z", updatedAt: "2026-12-22T10:00:00.000Z" });
    await expect(desk.createField(INPUT)).rejects.toThrow(/fresh mission/i);
    expect(store.listRuns(INPUT.missionId)).toEqual([]);
  } finally { store.close(); }
});

test("the local model adapter forwards field-derived evidence and still refuses other non-synthetic evidence", async () => {
  const model = "test-model";
  const row = { name: model, model, size: 1024, digest: "a".repeat(64) };
  const inventory: HalTransport = async () => ({ ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null, textBody: JSON.stringify({ models: [row] }) } });
  let calls = 0;
  const identity = { adapterId: "hal-mock", providerKind: "mock" as const, modelIdentity: "test", syntheticMock: true };
  const raw = JSON.stringify(fieldAcquisition());
  const contentHash = sha256Digest(raw);
  const adapter: HalModelAdapter = { identity, async invoke(request) {
    calls++;
    if (request.mode !== "domain-reasoning") throw new Error("Expected a domain reasoning request.");
    return { ok: true, adapterIdentity: identity, providerUsage: null, output: fieldRequestAction("web.inspect", "/")(request, contentHash) };
  } };
  const item: HalEvidenceItem = { evidenceId: "ev-1", artifactKind: "response", mediaType: "application/json", sourceId: "scope-0",
    sourceRevision: "b".repeat(64), contentHash, basis: "observed", synthetic: false, trustClass: "untrusted-artifact", rawContent: raw };
  const request: HalDomainReasoningRequest = {
    mode: "domain-reasoning", missionId: "m", runId: "r", domainId: "field-web", domainRevision: "1.0", dcsVersion: "1.0", questionId: "field-web-surface",
    trustedFraming: { objective: "Survey", domainId: "field-web", domainRevision: "1.0", dcsVersion: "1.0", questionId: "field-web-surface", questionDescription: "Survey",
      nonGoals: ["No state changes"], allowedLabels: null, requiredEvidenceRoles: ["response"], rulesSummary: [], dataBoundaryNotice: "FIELD-WEB test" },
    untrustedEvidence: [item], omissions: [], allowedCapabilities: ["web.fetch", "web.inspect"],
    assessmentStep: { step: 1, phaseId: "survey", state: JSON.stringify({ mode: "field-web", scopeEntries: [{ fixtureId: "scope-0", contentHash }] }) },
  };
  const accepted = await localAssessmentRuntime(adapter, inventory, model).execute(request);
  expect(accepted.ok).toBe(true);
  expect(calls).toBe(1);
  const others = [
    { ...item, contentHash: sha256Digest('{"secret":"value"}'), rawContent: '{"secret":"value"}' },
    { ...item, mediaType: "text/plain" as const, contentHash: sha256Digest("hello"), rawContent: "hello" },
    { ...item, rawContent: raw.replace('"observed"', '"tampered"') },
  ];
  for (const other of others) {
    // Other non-synthetic evidence is refused before or inside the adapter; either way the model is never called.
    const result = await localAssessmentRuntime(adapter, inventory, model).execute({ ...request, untrustedEvidence: [other] });
    expect(result.ok ? "accepted" : result.errorCode).not.toBe("accepted");
  }
  expect(calls).toBe(1);
});

test("field HAL analyses committed acquisitions with isolated Python inside the pinned qualified worker", async () => {
  const environment = sha256Digest("field-python-worker");
  const jobs: PythonWorkerJob[] = [];
  let checks = 0;
  const worker = reviewedWorker(environment, async (job, _signal, authorized) => {
    expect(authorized?.()).toBe(true);
    checks++;
    jobs.push(job);
    const acquisitions = job.inputs.map(input => parseFieldWebAcquisition(JSON.parse(input.rawContent)));
    return { status: "succeeded", stdout: JSON.stringify({ read: acquisitions.length, status: acquisitions[0]!.status }), stderr: "", exitCode: 0, durationMs: 2, cleanupVerified: true };
  });
  const { store, desk, fetches, seen, options, model } = rig(PYTHON_STEPS, worker);
  // A later operator session (the CLI path) builds a fresh desk: the pinned image is re-qualified before any step.
  const later = fieldDesk(store, { ...options, qualify: async () => worker }, model);
  try {
    const created = await desk.createField(INPUT);
    // A qualified worker also brings the survey's shell command capability (ADR 0093).
    expect(created.engagement.allowedCapabilities).toEqual(["web.fetch", "web.inspect", "script.create", "script.revise", "python.run", "shell.run"]);
    expect(created.engagement.workerEnvironmentDigest).toBe(environment);
    expect(created.plan?.phases[0]?.capabilities).toEqual(created.engagement.allowedCapabilities);
    expect(created.pythonExecution).toBe("qualified");
    expect(created.coverage.limitations.at(-1)).toContain("inside the qualified worker");

    const status = await later.advance(INPUT.missionId, "field");
    expect(status.runs.at(-1)?.state).toBe("completed");
    expect(status.steps.filter(step => step.status === "failed")).toEqual([]);
    expect(fetches).toEqual([FIELD_ORIGIN + "/"]);
    // Exactly one job read exactly the committed redacted acquisition, never the original response.
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    const pinned = pythonOf(seen[1]!)!.evidence[0]!;
    expect(job.inputs.map(input => [input.evidenceId, input.contentHash])).toEqual([[pinned.evidenceId, pinned.contentHash]]);
    expect(parseFieldWebAcquisition(JSON.parse(job.inputs[0]!.rawContent)).path).toBe("/");
    expect(job.inputs[0]!.rawContent).not.toContain("<html");
    expect(job.source).toBe(SCRIPT_SOURCE);
    expect(job.sourceDigest).toBe(sha256Digest(SCRIPT_SOURCE));
    expect(job.scriptDigest).toBe(pythonOf(seen[2]!)!.scripts[0]!.digest);
    // A survey's script gets the plan's job limits: output up to 64 KiB and up to ten minutes (ADR 0092).
    expect(job.maxOutputBytes).toBe(FIELD_WEB_JOB_OUTPUT_BYTES);
    expect(job.timeoutMs).toBeGreaterThan(60000);
    // A worker not qualified for egress grants a script no network at all.
    expect(job.egress).toBeUndefined();
    // Dispatch stays behind the CHANDRA capability check polled while the job runs.
    expect(checks).toBeGreaterThan(0);
    const runId = status.runs.at(-1)!.runId;
    const result = store.listEvidence(INPUT.missionId, runId).find(item => item.artifactKind === "python-result");
    expect(result?.synthetic).toBe(false);
    expect(result?.provenance.derivationLinks).toEqual([pinned.evidenceId]);
    expect(status.executionResults[0]).toMatchObject({ evidenceId: result?.evidenceId, verifiedAgainstFixture: null,
      observed: { status: "succeeded", exitCode: 0, cleanupVerified: true, environmentDigest: environment, scriptDigest: job.scriptDigest, sourceDigest: job.sourceDigest } });
    expect(status.coverage.pythonVerified).toBe(false);
    // The model reasons over the derived output as data; the report labels it as interpretation.
    expect(pythonOf(seen[3]!)!.feedback).toMatchObject({ scriptDigest: job.scriptDigest, status: "succeeded", exitCode: 0, stdout: SCRIPT_OUTPUT });
    // Each step offers the next script action: author, run, then one more run and a repair (ADR 0091).
    expect(seen.slice(1, 4).map(request => request.allowedCapabilities?.filter(cap => cap.startsWith("script.") || cap === "python.run")))
      .toEqual([["script.create"], ["python.run"], ["python.run", "script.revise"]]);
    expect(seen.every(request => !request.assessmentStep!.state.includes("<html") && request.untrustedEvidence.every(item => !item.rawContent.includes("<html")))).toBe(true);
    expect(status.fieldReport?.analyses).toMatchObject([{ scriptId: "response-analysis", scriptDigest: job.scriptDigest, status: "succeeded", exitCode: 0,
      stdout: SCRIPT_OUTPUT, inputs: [pinned.evidenceId] }]);
    expect(status.fieldReport?.limitations.at(-1)).toContain("not verification");
    expect(status.fieldReportPreview).toContain("## Local Python analyses");
    expect(store.listAudit(INPUT.missionId, runId).filter(audit => audit.action === "assessment:python.run").map(audit => audit.decision)).toEqual(["allow"]);
  } finally { store.close(); }
});

test("a started survey approves its plan and one phase at start: every action runs at once under that approval", async () => {
  const worker = reviewedWorker(sha256Digest("field-python-worker"), async () => SUCCEEDED());
  const { store, desk } = rig(PYTHON_STEPS, worker);
  try {
    const started = await desk.startField({ origins: ["https://target.example"], localModel: "test-model" });
    const approvals = store.engagements.listApprovals(started.missionId, "field");
    expect(approvals.map(approval => approval.kind)).toEqual(["plan", "phase"]);
    const phase = approvals.find(approval => approval.kind === "phase")!;
    expect(phase.operatorIdentity).toBe("Operator");
    // The fetch and the script's run both happened in the one advance, each reserved under the phase approved at start.
    const actions = store.engagements.listActions(started.missionId, "field");
    expect(actions.map(action => action.action.capabilityId)).toEqual(["web.inspect", "python.run"]);
    expect(actions.every(action => action.approvalId === phase.approvalId)).toBe(true);
    expect(actions.every(action => action.status === "succeeded")).toBe(true);
    // Each reservation, and the script revision it runs, is audited as an allowed capability check; none waited for a later approval.
    const audits = store.listAudit(started.missionId).filter(audit => audit.action.startsWith("assessment:"));
    for (const action of actions) {
      expect(audits.some(audit => audit.action === `assessment:${action.action.capabilityId}` && audit.decision === "allow")).toBe(true);
    }
    expect(audits.some(audit => audit.action === "assessment:script.create" && audit.decision === "allow")).toBe(true);
    expect(audits.every(audit => audit.decision === "allow")).toBe(true);
  } finally { store.close(); }
});

test("a worker qualified for egress receives the survey's network rules and every proxied request is audited", async () => {
  const environment = sha256Digest("field-python-worker-egress");
  const jobs: PythonWorkerJob[] = [];
  const offline = reviewedWorker(environment, async job => {
    jobs.push(job);
    return { ...SUCCEEDED(), egress: { entries: [
      { kind: "http", method: "GET", origin: "https://target.example", path: "/api", status: 200, requestBytes: 0, responseBytes: 120, at: 0.012 },
      { kind: "denied", reason: "origin-not-declared", method: "GET", origin: "http://127.0.0.1:9", path: "/", at: 0.03 },
      { kind: "connect", origin: "https://target.example:443", requestBytes: 300, responseBytes: 900, at: 0.1 },
    ] } };
  });
  const worker: PythonWorker = { ...offline, qualification: { ...offline.qualification,
    checks: { ...offline.qualification.checks, egressProxy: true }, toolInventory: { curlVersion: "8.14.1", tools: { curl: "8.14.1", ffuf: "2.1.0", dirb: null } } } };
  const { store, desk, seen } = rig(PYTHON_STEPS, worker);
  try {
    await desk.createField(INPUT);
    const status = await desk.advance(INPUT.missionId, "field");
    expect(status.runs.at(-1)?.state).toBe("completed");
    // The rules are the pinned scope: its origins, the depth's methods, its excluded paths, the bounded rate.
    expect(jobs).toHaveLength(1);
    // A survey job may also install the Python packages it needs from PyPI, through the same proxy.
    expect(jobs[0]!.egress).toEqual({ origins: ["https://target.example"], methods: ["*"], excludePaths: [], requestsPerMinutePerOrigin: 120, packageSources: true });
    const runId = status.runs.at(-1)!.runId;
    const audits = store.listAudit(INPUT.missionId, runId).filter(audit => audit.action === FIELD_WEB_WORKER_EGRESS_ACTION);
    expect(audits.map(audit => [audit.category, audit.decision, audit.reasonCode ?? null])).toEqual([
      ["egress", "allow", "worker-egress-authorized"], ["egress", "deny", "origin-not-declared"], ["egress", "allow", "worker-egress-authorized"]]);
    expect(new Set(audits.map(audit => audit.auditId)).size).toBe(3);
    expect(audits[0]?.metadata).toMatchObject({ method: "GET", origin: "https://target.example", path: "/api", status: 200 });
    expect(audits[1]?.metadata).toMatchObject({ method: "GET", origin: "http://127.0.0.1:9", path: "/" });
    expect(audits[2]?.metadata).toMatchObject({ origin: "https://target.example:443" });
    expect(status.fieldScopeDecisions?.filter(decision => decision.action === FIELD_WEB_WORKER_EGRESS_ACTION)).toHaveLength(3);
    const result = store.listEvidence(INPUT.missionId, runId).find(item => item.artifactKind === "python-result");
    expect(JSON.parse(result!.rawContent).egress).toEqual({ requests: 1, tunnels: 1, denied: { "origin-not-declared": 1 } });
    // The next step tells the model the network rules and what the proxy refused.
    const step = seen[3]!, python = pythonOf(step) as unknown as { network?: boolean; feedback?: { egress?: string } | null };
    expect(python.network).toBe(true);
    expect(python.feedback?.egress).toBe("worker network: 1 requests, 1 tunnels to declared origins; refused: origin-not-declared x1.");
    const messages = buildFieldWebMenuMessages(step, JSON.parse(step.assessmentStep!.state), step.allowedCapabilities ?? []);
    expect(JSON.stringify(messages[0])).toContain("WORKER NETWORK:");
    // The model sees exactly the tools qualification verified inside the image.
    expect(JSON.stringify(messages[0])).toContain("WORKER TOOLS");
    expect(JSON.stringify(messages[0])).toContain("ffuf 2.1.0: ");
    expect(JSON.stringify(messages[0])).toContain("curl 8.14.1: ");
    expect(JSON.stringify(messages[0])).not.toContain("dirb");
  } finally { store.close(); }
});

test("a saved field script may run once more; an insisted third run is refused and never executes", async () => {
  let executions = 0;
  const worker = reviewedWorker(sha256Digest("field-python-worker"), async () => { executions++; return SUCCEEDED(); });
  // Steps: root, create, run-1, then a reply that re-proposes the saved revision twice more and finally done.
  const { store, desk, seen } = rig([...PYTHON_STEPS.slice(0, 3), fieldRunScript, fieldRunScript, fieldDone], worker);
  try {
    await desk.createField(INPUT);
    const status = await desk.advance(INPUT.missionId, "field");
    expect(status.runs.at(-1)?.state).toBe("completed");
    // After one run the menu offers a second run of the saved revision and a repair (ADR 0091), so the first repeat executes.
    const scriptChoices = (index: number) => seen[index]!.assessmentStep!.menu!.choices
      .filter(choice => choice.capabilityId.startsWith("script.") || choice.capabilityId === "python.run").map(choice => choice.id);
    expect(scriptChoices(3)).toEqual(["rerun-1", "repair-1"]);
    expect(seen[3]!.allowedCapabilities).toContain("python.run");
    expect(executions).toBe(2);
    // After two runs only a repair is offered, and a reply that insists a third time is refused by HAL before any reservation exists.
    expect(scriptChoices(4)).toEqual(["repair-1"]);
    expect(seen[4]!.allowedCapabilities).not.toContain("python.run");
    const failed = status.steps.filter(step => step.status === "failed");
    expect(failed.map(step => step.reason)).toEqual(["HAL malformed-adapter-output: Assessment proposal capability was not offered."]);
    expect(status.concerns).toEqual([]);
    expect(store.listAudit(INPUT.missionId, status.runs.at(-1)!.runId).filter(audit => audit.reasonCode === "field-python-reservation-denied")).toEqual([]);
    // The next step still shows both runs and the latest output.
    const surface = pythonOf(seen[5]!)!;
    expect(surface.scripts[0]?.runs).toBe(2);
    expect(surface.feedback?.status).toBe("succeeded");
    expect(status.fieldReport?.analyses).toHaveLength(2);
  } finally { store.close(); }
});

test("an unreviewed worker leaves isolated Python out of the field engagement", async () => {
  let executions = 0;
  const worker = reviewedWorker(sha256Digest("field-python-worker"), async () => { executions++; return SUCCEEDED(); }, true);
  const { store, desk, seen } = rig(PYTHON_STEPS.slice(0, 1).concat(fieldDone), worker);
  try {
    const created = await desk.createField(INPUT);
    expect(created.engagement.allowedCapabilities).toEqual(["web.fetch", "web.inspect"]);
    expect(created.engagement.workerEnvironmentDigest).toBeUndefined();
    expect(created.plan?.phases[0]?.capabilities).toEqual(["web.fetch", "web.inspect"]);
    expect(created.pythonExecution).toBe("unavailable");
    expect(created.coverage.limitations.at(-1)).toContain("unavailable");
    const status = await desk.advance(INPUT.missionId, "field");
    expect(status.runs.at(-1)?.state).toBe("completed");
    expect(executions).toBe(0);
    expect(seen.every(request => pythonOf(request) === undefined && !request.allowedCapabilities?.includes("python.run"))).toBe(true);
    expect(status.fieldReport?.analyses).toEqual([]);
    expect(status.fieldReportPreview).not.toContain("## Local Python analyses");
  } finally { store.close(); }
});

test("a field mission that pins Python refuses to advance on a changed worker environment", async () => {
  let executions = 0;
  const result = async () => { executions++; return SUCCEEDED(); };
  const worker = reviewedWorker(sha256Digest("field-python-worker"), result);
  const { store, desk, fetches, options, model } = rig(PYTHON_STEPS, worker);
  const later = fieldDesk(store, { originalStore: options.originalStore, ...(options.acquirer ? { acquirer: options.acquirer } : {}),
    qualify: async () => reviewedWorker(sha256Digest("replaced-worker"), result) }, model);
  try {
    await desk.createField(INPUT);
    await expect(later.advance(INPUT.missionId, "field")).rejects.toThrow(/Worker environment changed/);
    expect(fetches).toEqual([]);
    expect(executions).toBe(0);
  } finally { store.close(); }
});

test("an operator-required analysis is pinned, reported and satisfied by the first successful run", async () => {
  const worker = reviewedWorker(sha256Digest("required-worker"), async () => SUCCEEDED());
  const { desk } = rig(PYTHON_STEPS, worker);
  const created = await desk.createField({ ...INPUT, missionId: "field-required", requireAnalysis: true });
  expect(created.engagement.requiredAnalysis).toBe(true);
  expect(created.requiredAnalysis).toBe(true);
  expect(created.analysisSatisfied).toBe(false);
  expect(created.coverage.limitations).toContain("The operator requires one isolated Python analysis before this survey can finish.");
  const done = await desk.advance("field-required", "field");
  expect(done.analysisSatisfied).toBe(true);
  expect(done.coverage.limitations).not.toContain("The operator requires one isolated Python analysis before this survey can finish.");
});

test("a required analysis is refused without a reviewed qualified local Docker worker", async () => {
  const { desk } = rig([fieldDone]);
  await expect(desk.createField({ ...INPUT, missionId: "field-required-refused", requireAnalysis: true })).rejects.toThrow("Required analysis requires a reviewed qualified local Docker worker.");
});

test("review is refused until a required analysis has run, then the survey completes", async () => {
  const { desk } = rig(
    [fieldMenuChoice(fieldChoiceFor("/")), fieldMenuChoice(() => "review", { reason: "Needs a human look." }), fieldMenuChoice(fieldChoice("create"), { source: SCRIPT_SOURCE, reason: "Count the observed status." }), fieldMenuChoice(fieldChoice("run-1"), { reason: "Analyse the committed acquisition inside the isolated worker." }), fieldDone],
    reviewedWorker(sha256Digest("required-review-worker"), async () => SUCCEEDED()),
  );
  await desk.createField({ ...INPUT, missionId: "field-required-review", requireAnalysis: true });
  const final = await desk.advance("field-required-review", "field");
  expect(final.runs[0]?.state).toBe("completed");
  const failed = final.steps.filter(step => step.status === "failed");
  expect(failed).toHaveLength(1);
  expect(failed[0]?.reason).toContain("review was not offered");
  expect(final.executionResults).toHaveLength(1);
  expect(final.analysisSatisfied).toBe(true);
});

/** A hosted HAL provider reached through an injected transport, which sits behind the CHANDRA gate like a real endpoint. */
const CONFIGURED_PROFILE: ProviderProfile = { id: "configured-test", label: "Configured test provider", protocol: "openai-compatible",
  baseUrl: "https://provider.example/v1", model: "survey-model", apiKeyEnv: null };
/** No local model and no authorization text: the reasoner is the configured provider and the authorization is the operator's start. */
const CONFIGURED_INPUT = { missionId: "field-configured", operator: "operator", objective: "Survey the approved web surface of the target.",
  fieldWeb: ["https://target.example"], automation: "phase" } as const;
const configuredProvider = (transport: HalTransport): ConfiguredFieldProvider => ({ profile: CONFIGURED_PROFILE, env: {}, transport });

/** Answers each survey step the way a hosted model does, by reading the menu it was sent: the listed root fetch once, then done
 * as soon as it is offered. The first reply is fenced, as hosted models often reply. */
function hostedProvider() {
  const requests: HalHttpRequest[] = [];
  let replies = 0;
  const transport: HalTransport = async request => {
    requests.push(request);
    const body = JSON.parse(request.body ?? "{}") as { model: string; stream: boolean; response_format: unknown; messages: { role: string; content: string }[] };
    const system = body.messages.find(message => message.role === "system")?.content ?? "";
    const line = (prefix: string) => system.split("\n").find(item => item.startsWith(prefix))?.slice(prefix.length).replace(/\.$/, "") ?? "";
    const actions = JSON.parse(line("Available actions: ") || "[]") as { choice: string; action: string; target?: string }[];
    const allowed = line("Allowed choice IDs: ").split(", ");
    const root = actions.find(item => item.action === "web.fetch" && item.target === "/");
    // The standing request choice carries no request of its own; this scripted model takes a listed action instead.
    const listed = actions.filter(item => !String(item.choice).startsWith("request-"));
    const choice = root && replies === 0 ? root.choice : allowed.includes("done") ? "done" : listed[0]!.choice;
    const reply = JSON.stringify({ choice, source: "", reason: "Survey the approved surface." });
    const content = replies++ === 0 ? "```json\n" + reply + "\n```" : reply;
    return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null,
      textBody: JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10 } }) } };
  };
  return { transport, requests };
}

test("a survey without a local model reasons on the configured HAL provider", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const { transport, fetches } = fakeFieldWebTransport();
  const { store: originalStore, originals } = recordingOriginalStore();
  const hosted = hostedProvider();
  try {
    const desk = fieldDesk(store, { acquirer: fieldFactory(transport), originalStore, provider: () => configuredProvider(hosted.transport) });
    const created = await desk.createField(CONFIGURED_INPUT);
    expect(created.engagement.providerData).toBe("configured-provider");
    expect(created.engagement.localModel).toBeUndefined();
    expect(created.engagement.authorization.reference).toBe("Operator started this field mission for https://target.example.");

    const status = await desk.advance(CONFIGURED_INPUT.missionId, "field");
    expect(status.runs.at(-1)?.state).toBe("completed");
    expect(fetches[0]).toBe(FIELD_ORIGIN + "/");
    expect(originals).toHaveLength(fetches.length);
    // Every inference request went to the configured host with the configured model and the reviewed survey prompt.
    expect(hosted.requests.length).toBeGreaterThan(0);
    for (const request of hosted.requests) {
      expect(request.url).toBe("https://provider.example/v1/chat/completions");
      expect(request.metadata).toMatchObject({ model: "survey-model", operation: "hal.assessment-step", dataClass: FIELD_WEB_DATA_CLASS, missionId: CONFIGURED_INPUT.missionId });
      const body = JSON.parse(request.body ?? "{}") as { model: string; stream: boolean; response_format: unknown; messages: { content: string }[] };
      expect(body.model).toBe("survey-model");
      expect(body.stream).toBe(false);
      // The body never forces response_format: gateways reject it unless the profile opts in. The prompt asks for exact JSON and the parser tolerates a fence.
      expect(body.response_format).toBeUndefined();
      const system = body.messages[0]!.content;
      // The survey starts at the full depth: the prompt says so and names the limit (ADR 0090).
      expect(system).toContain('authorized survey of web origins approved by the operator at the "full" depth: listed actions may also submit forms and send requests that change the target, inside the approved origins only');
      expect(system).toContain(FIELD_WEB_DATA_BOUNDARY_NOTICE);
      expect(system).not.toContain("synthetic engagement laboratory");
    }
    const audit = store.listAudit(CONFIGURED_INPUT.missionId);
    // Target fetches are audited as their own capability; only provider inference carried target-derived data.
    const egress = audit.filter(item => item.action === "egress:" + M1_PROVIDER_INFERENCE_CAPABILITY);
    expect(egress).toHaveLength(hosted.requests.length);
    expect(egress.every(item => item.decision === "allow" && item.metadata.dataClass === FIELD_WEB_DATA_CLASS && item.metadata.model === "survey-model")).toBe(true);
    // A hosted provider has no installed-weights inventory and no weights pin: the revision authorizes the model, one request per step.
    expect(audit.filter(item => item.action === "assessment:provider.reserve").map(item => [item.decision, item.metadata.operation, item.metadata.model]))
      .toEqual(hosted.requests.map(() => ["allow", "hal.assessment-step", "survey-model"]));
    expect(audit.some(item => item.action === "assessment:provider.model-pin" || item.metadata.operation === "assessment-local-model-inventory")).toBe(false);
  } finally { store.close(); }
});

test("a survey pinned to the configured provider never falls back to the laboratory mock", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const { transport, fetches } = fakeFieldWebTransport();
  const { store: originalStore } = recordingOriginalStore();
  const hosted = hostedProvider();
  const missionId = CONFIGURED_INPUT.missionId;
  try {
    const configured = fieldDesk(store, { acquirer: fieldFactory(transport), originalStore, provider: () => configuredProvider(hosted.transport) });
    await configured.createField(CONFIGURED_INPUT);
    // A host with no HAL connection may neither continue the survey with the deterministic mock nor start a new one.
    const bare = fieldDesk(store, { acquirer: fieldFactory(transport), originalStore });
    await expect(bare.advance(missionId, "field")).rejects.toThrow("The configured HAL provider is unavailable for this field mission.");
    await expect(bare.createField({ ...CONFIGURED_INPUT, missionId: "field-no-reasoner" })).rejects.toThrow("Field web assessment requires an installed local model or a configured HAL provider.");
    expect(store.getMission("field-no-reasoner")).toBeNull();
    expect(fetches).toHaveLength(0);
    // The provider is read again for every runtime: one that disappears refuses the step, and the survey resumes when it returns.
    let available = true;
    const intermittent = fieldDesk(store, { acquirer: fieldFactory(transport), originalStore,
      provider: () => (available ? configuredProvider(hosted.transport) : undefined) });
    available = false;
    await expect(intermittent.advance(missionId, "field")).rejects.toThrow("The configured HAL provider is unavailable for this field mission.");
    expect(fetches).toHaveLength(0);
    available = true;
    expect((await intermittent.advance(missionId, "field")).runs.at(-1)?.state).toBe("completed");
    expect(fetches[0]).toBe(FIELD_ORIGIN + "/");
  } finally { store.close(); }
});

test("the ledger reserves exactly one configured provider request per step, without an inventory or a pin", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const { transport } = fakeFieldWebTransport();
  const { store: originalStore } = recordingOriginalStore();
  try {
    const desk = fieldDesk(store, { acquirer: fieldFactory(transport), originalStore, provider: () => configuredProvider(hostedProvider().transport) });
    await desk.createField(CONFIGURED_INPUT);
    const missionId = CONFIGURED_INPUT.missionId, engagementId = "field";
    const engagement = store.engagements.currentEngagement(missionId, engagementId)!;
    const runId = store.listRuns(missionId)[0]!.runId, planDigest = desk.status(missionId, engagementId).plan!.digest;
    const now = new Date().toISOString(), token = "lease-configured";
    store.engagements.acquireLease(missionId, engagementId, runId, planDigest, token, now, 180000);
    const reserve = (operation: string, model: string) => store.engagements.reserveProviderAttempt({ missionId, engagementId, runId, token, consumer: "hal", operation, model, now,
      audit: { auditId: "egress-" + operation + "-" + model, missionId, runId, category: "egress", action: "egress:model.infer", decision: "allow",
        reasonCode: "provider-egress-authorized", reason: "Authorized.", decidedAt: now, metadata: { dataClass: FIELD_WEB_DATA_CLASS, model } } });
    expect(reserve("assessment-local-model-inventory", "survey-model")).toBe(false);
    for (let attempt = 1; attempt <= engagement.limits.steps; attempt++) expect(reserve("hal.assessment-step", "survey-model")).toBe(true);
    expect(reserve("hal.assessment-step", "survey-model")).toBe(false);
    expect(store.listAudit(missionId, runId).filter(item => item.action === "assessment:provider.reserve" && item.decision === "allow")).toHaveLength(engagement.limits.steps);
    expect(store.engagements.pinProviderModel({ missionId, engagementId, runId, token, consumer: "hal", model: "survey-model", digest: "a".repeat(64), now })).toBe(false);
  } finally { store.close(); }
});

test("one input starts a survey: the origins the operator names are the authorization", async () => {
  const { store, desk, fetches } = rig([fieldMenuChoice(fieldChoiceFor("/")), fieldDone]);
  try {
    // No operator, authorization text, objective or mission ID is needed; the survey runs at once.
    const started = await desk.startField({ origins: ["https://target.example"], localModel: "test-model" });
    expect(started.missionId).toMatch(/^field-[0-9a-f]{12}$/);
    expect(started.engagementId).toBe("field");
    expect(started.origins).toEqual(["https://target.example"]);
    expect(started.depth).toBe("full");
    const mission = store.getMission(started.missionId)!;
    expect(mission.title).toBe("Field survey of https://target.example");
    expect(mission.objective).toBe(standardFieldObjective(["https://target.example"], "full"));
    expect(started.engagement.operatorIdentity).toBe("Operator");
    expect(started.engagement.authorization.reference).toBe("Operator started this field mission for https://target.example.");
    expect(started.engagement.fieldScope).toEqual({ origins: ["https://target.example"], excludePaths: [], respectRobots: true, allowPrivateAddresses: true, depth: "full" });
    expect(started.runs.length).toBe(1);
    expect(started.runs[0]!.state).not.toBe("running");
    expect(fetches).toEqual([FIELD_ORIGIN + "/"]);

    // A pasted line may name several origins, and the operator chooses the depth and may name the mission.
    const named = await desk.startField({ origins: ["http://127.0.0.1:3000, https://b.example"], missionId: "field-named", depth: "read-only", localModel: "test-model",
      objective: "Map the two services." });
    expect(named.missionId).toBe("field-named");
    expect(named.origins).toEqual(["http://127.0.0.1:3000", "https://b.example"]);
    expect(named.engagement.fieldScope).toMatchObject({ origins: ["http://127.0.0.1:3000", "https://b.example"], depth: "read-only", allowPrivateAddresses: true });
    expect(store.getMission("field-named")!.objective).toBe("Map the two services.");

    // An origin that cannot be surveyed leaves no mission behind, with or without a reasoner.
    for (const input of [{ origins: ["ftp://target.example"] }, { origins: [] }, { origins: ["https://a.example", "https://a.example"] }, { origins: ["https://a.example"], depth: "wider" as never }]) {
      await expect(desk.startField({ ...input, missionId: "field-invalid", localModel: "test-model" })).rejects.toThrow();
      expect(store.getMission("field-invalid")).toBeNull();
    }
    // Naming no reasoner at all is refused before anything is created.
    await expect(desk.startField({ origins: ["https://target.example"], missionId: "field-no-reasoner" })).rejects.toThrow("requires an installed local model or a configured HAL provider");
    expect(store.getMission("field-no-reasoner")).toBeNull();
  } finally { store.close(); }
});

/** A hosted survey model that rewrites the mission report with every reply (ADR 0091); the first reply stays fenced. */
function reportingProvider() {
  const hosted = hostedProvider();
  let replies = 0;
  const transport: HalTransport = async request => {
    const answer = await hosted.transport(request);
    if (!answer.ok) throw new Error(answer.message);
    const body = JSON.parse(answer.response.textBody ?? "{}") as { choices: { message: { content: string } }[] };
    const content = body.choices[0]!.message.content;
    const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.test(content);
    const reply = JSON.parse(content.replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/, "$1")) as Record<string, unknown>;
    replies += 1;
    const report = replies === 1
      ? { summary: "The root page answers.", findings: [{ title: "Root answers", severity: "info", evidence: "GET / returned 200" }], next: ["Finish the survey"] }
      : { summary: "The survey is complete.", findings: [{ title: "Root answers", severity: "info", evidence: "GET / returned 200" }], next: [] };
    const withReport = JSON.stringify({ ...reply, report });
    body.choices[0]!.message.content = fenced ? "```json\n" + withReport + "\n```" : withReport;
    return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null, textBody: JSON.stringify(body) } };
  };
  return { transport, requests: hosted.requests };
}

/** A survey model that answers an unlisted choice for its first `failures` steps, then surveys as the hosted model does. */
function stumblingProvider(failures: number) {
  const hosted = hostedProvider();
  let calls = 0;
  const transport: HalTransport = async request => {
    calls += 1;
    if (calls > failures) return hosted.transport(request);
    return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null,
      textBody: JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify({ choice: "offer-none", source: "", reason: "Guessing a choice." }) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10 } }) } };
  };
  return { transport, calls: () => calls };
}

/** A configured-provider survey desk whose target answers from a fake transport. */
function hostedDesk(store: MonolithStore, transport: HalTransport, options: { sliceMs?: number } = {}) {
  const target = fakeFieldWebTransport();
  const { store: originalStore } = recordingOriginalStore();
  const desk = fieldDesk(store, { acquirer: fieldFactory(target.transport), originalStore, provider: () => configuredProvider(transport),
    ...(options.sliceMs !== undefined ? { advanceSliceMs: options.sliceMs } : {}) });
  return { desk, fetches: target.fetches };
}

test("a survey's model rewrites the mission report with every step and the desk shows the latest", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const hosted = reportingProvider();
  try {
    const { desk, fetches } = hostedDesk(store, hosted.transport);
    await desk.createField(CONFIGURED_INPUT);
    const status = await desk.advance(CONFIGURED_INPUT.missionId, "field");
    const run = status.runs.at(-1)!;
    expect(run.state).toBe("completed");
    expect(fetches).toHaveLength(1);
    // One report per step, stored as inferred evidence: the model's account, not a verified record.
    // The evidence listing has no step order of its own; the desk's live progress is the report of the highest step.
    const reports = store.listEvidence(CONFIGURED_INPUT.missionId, run.runId).filter(item => item.artifactKind === "mission-report");
    expect(reports.map(item => [JSON.parse(item.rawContent).step, item.basis, item.provenance.acquisitionMethod] as const).sort((a, b) => a[0] - b[0]))
      .toEqual([[1, "inferred", "model-authored-mission-report"], [2, "inferred", "model-authored-mission-report"]]);
    expect(status.fieldProgress).toMatchObject({ step: 2, summary: "The survey is complete.", findings: [{ title: "Root answers", severity: "info", evidence: "GET / returned 200" }], next: [] });
    expect(typeof status.fieldProgress?.at).toBe("string");
    // The second step read the first report in its data; the first step had none to read.
    expect(hosted.requests[0]!.body).not.toContain("The root page answers.");
    expect(hosted.requests[1]!.body).toContain("The previous report is in data.report");
    // The state block is JSON inside the data block, so the report arrives escaped.
    expect(hosted.requests[1]!.body).toContain('\\"summary\\":\\"The root page answers.\\"');
    expect(hosted.requests[1]!.body).toContain("continue from it rather than starting over");
  } finally { store.close(); }
});

test("a survey goes on after nine failed steps in a row and stops at the tenth", async () => {
  for (const [failures, state] of [[9, "completed"], [10, "partial"]] as const) {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = `field-stumble-${failures}`;
    const stumbled = stumblingProvider(failures);
    try {
      const { desk, fetches } = hostedDesk(store, stumbled.transport);
      await desk.createField({ ...CONFIGURED_INPUT, missionId });
      const status = await desk.advance(missionId, "field");
      const run = status.runs.at(-1)!;
      expect(run.state).toBe(state);
      expect(store.engagements.listSteps(missionId, run.runId).filter(step => step.status === "failed")).toHaveLength(failures);
      expect(stumbled.calls()).toBe(failures + (state === "completed" ? 2 : 0));
      expect(fetches).toHaveLength(state === "completed" ? 1 : 0);
      if (state === "partial") {
        // The stop is an authorized transition and names its reason in the audit trail.
        const stop = store.listAudit(missionId).filter(item => item.reasonCode === "assessment-model-retry-limit");
        expect(stop.length).toBeGreaterThan(0);
        expect(stop.every(item => item.reason.includes("10 steps in a row were refused, malformed or failed, so the survey stopped."))).toBe(true);
      }
    } finally { store.close(); }
  }
});

test("a workstation desk advances a survey in slices and leaves the rest of the run running", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const hosted = hostedProvider();
  try {
    // A slice of no length ends after the first step, whatever the clock says.
    const { desk } = hostedDesk(store, hosted.transport, { sliceMs: 0 });
    await desk.createField(CONFIGURED_INPUT);
    const first = await desk.advance(CONFIGURED_INPUT.missionId, "field");
    expect(first.runs.at(-1)?.state).toBe("running");
    expect(store.engagements.listSteps(CONFIGURED_INPUT.missionId, first.runs.at(-1)!.runId)).toHaveLength(1);
    // The next slice finishes the same run.
    const second = await desk.advance(CONFIGURED_INPUT.missionId, "field");
    expect(second.runs.at(-1)?.state).toBe("completed");
    expect(second.runs).toHaveLength(1);
    expect(hosted.requests).toHaveLength(2);
  } finally { store.close(); }
});

test("a step shows a view of a large stored page and names the cut; a script or command reads the whole record", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const { transport, fetches } = fakeFieldWebTransport(undefined, "<html><body><p>" + "a".repeat(40000) + "</p></body></html>");
  const { store: originalStore } = recordingOriginalStore();
  const seen: HalDomainReasoningRequest[] = [];
  const desk = fieldDesk(store, { acquirer: fieldFactory(transport), originalStore },
    () => scriptedFieldModel([fieldMenuChoice(fieldChoiceFor("/")), fieldDone], seen).hal);
  await desk.createField(INPUT);
  const status = await desk.advance(INPUT.missionId, "field");
  expect(fetches).toEqual([FIELD_ORIGIN + "/"]);
  const storedRecord = store.listEvidence(INPUT.missionId, status.runs.at(-1)!.runId).find(item => item.artifactKind === "response")!;
  const stored = parseFieldWebAcquisition(JSON.parse(storedRecord.rawContent));
  expect(stored.text).toHaveLength(40000);
  expect(stored.textView).toBeUndefined();
  // The reasoner's window is unknown, so the run keeps the legacy limits: one page view gets the whole text budget.
  const second = seen[1]!;
  const shown = second.untrustedEvidence[0]!;
  expect(parseFieldWebAcquisition(JSON.parse(shown.rawContent)).textView).toEqual({ chars: 32000, total: 40000 });
  expect(shown.contentHash).toBe(sha256Digest(shown.rawContent));
  expect(shown.evidenceId).toBe(storedRecord.evidenceId);
  const prompt = JSON.stringify(buildFieldWebMenuMessages(second, JSON.parse(second.assessmentStep!.state), second.allowedCapabilities ?? []));
  expect(prompt).toContain("textView shows only the first chars of total characters of its stored page text");
  expect(storedRecord.contentHash).toBe(sha256Digest(storedRecord.rawContent));
});

test("a reasoner that declares its context window widens the survey context; an unknown window keeps today's limits", async () => {
  expect(fieldWebContextLimits(null)).toEqual({ softBudget: 6000, hardLimit: 16000, modelContextCapacity: 20000 });
  expect(fieldWebContextLimits(200000)).toEqual({ softBudget: 72000, hardLimit: 96000, modelContextCapacity: 120000 });
  expect(fieldWebContextLimits(100000)).toEqual({ softBudget: 72000, hardLimit: 95904, modelContextCapacity: 95904 });
  expect(() => fieldWebContextLimits(4000)).toThrow();
  const pinnedLimits = async (profile: ProviderProfile) => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const hosted = hostedProvider();
    const target = fakeFieldWebTransport();
    const { store: originalStore } = recordingOriginalStore();
    const desk = fieldDesk(store, { acquirer: fieldFactory(target.transport), originalStore, provider: () => ({ profile, env: {}, transport: hosted.transport }) });
    await desk.createField(CONFIGURED_INPUT);
    return (await desk.advance(CONFIGURED_INPUT.missionId, "field")).runs.at(-1)!.pinned.limits;
  };
  expect(await pinnedLimits({ ...CONFIGURED_PROFILE, contextWindowTokens: 200000 })).toEqual({ softBudget: 72000, hardLimit: 96000, modelContextCapacity: 120000 });
  expect(await pinnedLimits(CONFIGURED_PROFILE)).toEqual({ softBudget: 6000, hardLimit: 16000, modelContextCapacity: 20000 });
});
