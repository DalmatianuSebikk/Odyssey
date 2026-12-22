import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy, M0_DEFAULT_LIMITS, SAL_REVIEW_CAPABILITY } from "../../src/chandra/index.ts";
import { sha256Digest, type ConsumerContextConfig } from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry, CVE_DCS_VERSION, CVE_DOMAIN_ID, CVE_DOMAIN_REVISION } from "../../src/discovery/index.ts";
import { createDefaultMockHalAdapter, OdysseyHarness } from "../../src/harness/index.ts";
import { contextParticipationAudit } from "../../src/harness/runner.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createAdapterSalCritic } from "../../src/sal/index.ts";
import { formatInspectionView } from "../../src/cli/format.ts";
import { summaryInputFromInspection } from "../../src/views/summary.ts";

const missionId = "recovery";
const root = resolve("fixtures/m0-cve");
const runId = "context";
const request = {
  missionId, runId, domainId: CVE_DOMAIN_ID, domainRevision: CVE_DOMAIN_REVISION, dcsVersion: CVE_DCS_VERSION,
  questionId: "applicability", objective: "Review available evidence.",
  artifacts: ["inventory","advisory"].map(artifactKind => ({
    sourceId: artifactKind + ".json", artifactKind, mediaType: "application/json",
    sourcePath: resolve(root, "case-02-unaffected", artifactKind + ".json"),
  })),
};
const small = { softBudget: 700, hardLimit: 1800, modelContextCapacity: 3500 };
const resume = { missionId, runId };
function rig() {
  const store = new MonolithStore({dbPath: ":memory:"});
  const registry = createDefaultDomainRegistry();
  const base = createDefaultM0Policy({ missionId, allowedFixtureRoots: [root] });
  const supervisor = new ChandraSupervisor({...base, allowedCapabilities:[...base.allowedCapabilities,SAL_REVIEW_CAPABILITY]});
  let tick = 0;
  const make = (hal?: ConsumerContextConfig, window = 16384, sal = false) => new OdysseyHarness({
    store, registry, supervisor, now: () => new Date(1800000000000 + tick++).toISOString(),
    contextConfiguration: { ...(hal ? {hal} : {}), ...(sal ? {sal:{profile:"balanced" as const}} : {}) },
    providerContextWindowTokens: {hal:window, sal:4996},
    ...(sal ? {salCritic:createAdapterSalCritic(createDefaultMockHalAdapter(registry))} : {}),
  });
  return {store, make};
}

test("a repeated blocked selection suspends again and can resume with identical content", async () => {
  const {store,make} = rig();
  const cfg = {profile:"custom",custom:{mathematical:1,dependencies:1,historical:1}} as const;
  try {
    expect((await make(cfg,5896).runAssessment(request)).state).toBe("suspended");
    const again = await make(cfg,5896).resumeRun({...resume,updatedLimits:small});
    expect(again.persistenceFailure).toBe(false);
    expect(again.state).toBe("suspended");
    const done = await make(cfg,12096).resumeRun({...resume,updatedLimits:M0_DEFAULT_LIMITS});
    expect(done.state).toBe("completed");
    const snapshots = store.listContextSnapshots(missionId,runId);
    expect(new Set(snapshots.map(s=>s.snapshotId)).size).toBe(3);
    expect(new Set(snapshots.map(s=>s.selectionHash)).size).toBe(1);
    expect(done.contextProvenance?.snapshotId).toBe(snapshots.at(-1)?.snapshotId);
  } finally {store.close();}
});

test("snapshot write failure leaves a suspended checkpoint that can actually resume", async () => {
  const {store,make} = rig();
  try {
    const h = make();
    await h.runAssessment({...request,limits:small});
    const save = store.recordContextSnapshot.bind(store);
    store.recordContextSnapshot = () => { throw new Error("simulated write failure"); };
    const failed = await h.resumeRun({...resume,updatedLimits:M0_DEFAULT_LIMITS});
    expect(failed.persistenceFailure).toBe(true);
    expect(failed.resumable).toBe(true);
    expect(store.getRun(missionId,runId)?.state).toBe("suspended");
    store.recordContextSnapshot = save;
    expect((await h.resumeRun({...resume,updatedLimits:M0_DEFAULT_LIMITS})).ok).toBe(true);
  } finally {store.close();}
});

for (const mode of ["unchanged","explicit","smaller profile"] as const) {
  test("resume authorizes and executes one budget with " + mode + " limits", async () => {
    const {store,make} = rig();
    try {
      expect((await make().runAssessment({...request,limits:small})).state).toBe("suspended");
      const h = mode === "unchanged" ? make() : make({profile:"balanced"},mode==="explicit"?16384:5896);
      const out = await h.resumeRun({...resume,...(mode==="unchanged"?{}:{updatedLimits:mode==="explicit"?small:M0_DEFAULT_LIMITS})});
      expect(out.halInvoked).toBe(false);
      expect(out.run?.pinned.limits.hardLimit).toBe(1800);
      expect(out.contextProvenance?.hardLimit).toBe(1800);
      if (mode!=="unchanged") expect(out.contextProvenance?.budget?.effective.hardLimit).toBe(1800);
      expect(out.state).toBe("suspended");
      expect(store.listAudit(missionId).find(a=>a.action==="run.resume")?.metadata.hardLimit).toBe(1800);
    } finally {store.close();}
  });
}

test("a skipped SAL review never replaces HAL's completed context or omissions", async () => {
  const {store,make} = rig();
  try {
    const out = await make({profile:"balanced"},16000,true).runAssessment(request);
    const view = store.getRunInspectionView(missionId,runId)!;
    const hal = view.contextSnapshots.find(s=>s.consumer==="hal")!;
    const sal = view.contextSnapshots.find(s=>s.consumer==="sal")!;
    expect(out.ok).toBe(true);
    expect(sal.requiredContextBlocked).toBe(true);
    expect(hal.requiredContextBlocked).toBe(false);
    expect(out.contextProvenance?.snapshotId).toBe(hal.snapshotId);
    expect(formatInspectionView(view)).toContain(hal.snapshotId);
    expect(out.salContextProvenance?.snapshotId).toBe(sal.snapshotId);
    const omitted = {evidenceId:null,sourceId:"sal-only",artifactKind:"notes",reason:"Budget",affectedQuestionId:"applicability"};
    const other = {...sal,omissions:[omitted]};
    for (const contextSnapshots of [[hal,other],[other,hal]]) {
      expect(summaryInputFromInspection({...view,contextSnapshots}).omissions).toEqual(hal.omissions);
    }
  } finally {store.close();}
});

test("one document mentioned once is not counted once per selected section", () => {
  const referenceId = "guide#fruit";
  const included = [1,2,3].map(n=>({
    referenceId, extensionId:"guide",extensionVersion:"1",sourceId:"source",sourceRevision:null,
    licence:"MIT",contentHash:sha256Digest("guide"),estimatedUnits:4,unit:"section" as const,sectionId:"s"+n,
  }));
  const audit = contextParticipationAudit({missionId,runId,consumer:"hal",snapshotId:"ctx",providerOutcome:"accepted",
    recordedAt:"2026-10-01T00:00:00Z",knowledgeSelection:{method:"sections",included,omitted:[],estimatedUnits:12,limitations:[]},
    reasoningSelection:null,modelOutput:{notes:[referenceId]}});
  expect(audit.metadata.knowledgeIncluded).toBe(3);
  expect(audit.metadata.knowledgeReferenced).toBe(1);
  expect(audit.metadata.knowledgeReferencedIds).toBe(referenceId);
});

test("invalid limits cannot be authorized or saved on resume", async () => {
  for (const bad of [1500.5,NaN,Infinity]) {
    const {store,make} = rig();
    try {
      const h = make();
      await h.runAssessment({...request,limits:small});
      const out = await h.resumeRun({...resume,updatedLimits:{...small,hardLimit:bad,modelContextCapacity:bad}});
      expect(out.failure?.code).toBe("invalid-resume-limits");
      expect(out.state).toBe("suspended");
      expect(out.run?.pinned.limits).toEqual(small);
    } finally {store.close();}
  }
});

test("CLI resume changes only the supplied budget values", async () => {
  const {runCli} = await import("../../src/cli/main.ts");
  const {createTempRoot, removeTempRoot} = await import("../helpers/extensions.ts");
  const directory = createTempRoot("cli-resume");
  const db = resolve(directory,"run.sqlite");
  const args = ["--mission",missionId,"--db",db,"--json","--hal-profile","mock"];
  const lines:string[] = [];
  const io = {stdout:(s:string)=>lines.push(s),stderr:(s:string)=>lines.push(s)};
  try {
    const start=await runCli(["run",...args,"--run-id",runId,"--domain",CVE_DOMAIN_ID,"--fixture-dir",
      resolve(root,"case-02-unaffected"),"--soft-budget","700","--hard-limit","1800","--model-capacity","3500"],io);
    expect(start.exitCode).toBe(2);
    lines.length=0;
    await runCli(["resume",...args,"--run",runId,"--soft-budget","800"],io);
    const out=JSON.parse(lines.join(""));
    expect(out.run.pinned.limits).toEqual({...small,softBudget:800});
    expect(out.state).toBe("suspended");
  } finally {removeTempRoot(directory);}
});

test("failed recovery leaves a surviving checkpoint that cannot be resumed while running", async () => {
  const {store, make} = rig();
  try {
    const h = make();
    await h.runAssessment({...request, limits: small});
    store.recordContextSnapshot = () => {
      store.commitAuthorizedTransition = () => { throw new Error("storage still unavailable"); };
      throw new Error("write failed");
    };
    const failed = await h.resumeRun({...resume, updatedLimits: M0_DEFAULT_LIMITS});
    expect(failed.state).toBe("running");
    expect(failed.checkpointSurvived).toBe(true);
    expect(failed.resumable).toBe(false);
    expect(summaryInputFromInspection(h.inspectRun(missionId, runId)!).resumable).toBe(false);
    expect((await h.resumeRun(resume)).failure?.resumable).toBe(false);
  } finally {store.close();}
});

test("operator cancellation preserves the reason and request timestamp separately", async () => {
  const {store, make} = rig();
  try {
    const h = make();
    await h.runAssessment({...request, limits: small});
    expect(h.cancelRun(missionId, runId, "stop here").recorded).toBe(true);
    const run = store.getRun(missionId, runId)!;
    expect(run.cancellationReason).toBe("stop here");
    expect(Date.parse(run.cancellationRequestedAt!)).toBeGreaterThanOrEqual(1800000000000);
  } finally {store.close();}
});

test("removing a profile cannot raise a pinned hard ceiling", async () => {
  const {store, make} = rig();
  try {
    await make({profile:"balanced"},5896).runAssessment(request);
    const next = await make().resumeRun(resume);
    expect(next.state).toBe("suspended");
    expect(next.contextProvenance?.hardLimit).toBe(1800);
  } finally {store.close();}
});
