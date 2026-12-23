import { expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { EngagementDesk, localAssessmentRuntime } from "../../src/harness/engagement-desk.ts";
import type { HalDomainReasoningRequest, HalEvidenceItem, HalModelAdapter, HalTransport } from "../../src/hal/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import type { FieldWebAcquirerFactory } from "../../src/execution/field-web-executor.ts";
import type { FieldWebOriginalStore } from "../../src/execution/field-web-originals.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import { REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";
import { expectedFieldReportReview, FIELD_REPORT_TOOL_DIGEST, verifyFieldReportReview } from "../../src/execution/field-report-verifier.ts";
import { fieldAcquisition, FIELD_ORIGIN } from "../helpers/field-engagement.ts";
import { fakeFieldWebTransport, fieldDone, fieldFactory, fieldRequestAction, recordingOriginalStore, scriptedFieldModel, type FieldScript } from "../helpers/field-rig.ts";

const INPUT = {
  missionId: "field-mission", operator: "operator", objective: "Survey the approved web surface of the target.",
  fieldWeb: ["https://target.example"], authorization: "Written authorization ACME-2026-114", localModel: "test-model", automation: "phase",
} as const;

/** The desk takes its collaborators positionally; keep the order in one place. */
function fieldDesk(store: MonolithStore, options: { acquirer?: FieldWebAcquirerFactory; originalStore: FieldWebOriginalStore; reportWorker?: PythonWorker },
  runtime: typeof localAssessmentRuntime = localAssessmentRuntime) {
  return new EngagementDesk(store, createDefaultDomainRegistry(), undefined, undefined, undefined, undefined, runtime,
    undefined, undefined, undefined, undefined, options);
}

/** A desk whose model is scripted and whose target answers from a fake transport. */
function rig(scripts: readonly FieldScript[], reportWorker?: PythonWorker) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const { transport, fetches } = fakeFieldWebTransport();
  const { store: originalStore, originals } = recordingOriginalStore();
  const seen: HalDomainReasoningRequest[] = [];
  const desk = fieldDesk(store, { acquirer: fieldFactory(transport), originalStore, ...(reportWorker ? { reportWorker } : {}) }, () => scriptedFieldModel(scripts, seen).hal);
  return { store, desk, fetches, originals, seen };
}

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
  const {store,desk,fetches}=rig([fieldRequestAction("web.inspect","/"),fieldDone],worker);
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
  const { store, desk, fetches, originals, seen } = rig([fieldRequestAction("web.inspect", "/"), fieldRequestAction("web.fetch", "/robots.txt"), fieldDone]);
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
  const { store, desk, fetches, seen } = rig([fieldRequestAction("web.fetch", "/.env"), fieldRequestAction("web.inspect", "/"), fieldDone]);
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
