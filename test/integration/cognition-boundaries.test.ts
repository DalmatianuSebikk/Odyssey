import {learningReport} from "../../src/knowledge/learning.ts";
import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy, M0_DEFAULT_LIMITS, SAL_REVIEW_CAPABILITY } from "../../src/chandra/index.ts";
import { createDefaultDomainRegistry, CVE_DCS_VERSION, CVE_DOMAIN_ID, CVE_DOMAIN_REVISION } from "../../src/discovery/index.ts";
import { createDefaultMockHalAdapter, OdysseyHarness, type OdysseyHarnessOptions } from "../../src/harness/index.ts";
import { HalRuntime, type HalModelAdapter } from "../../src/hal/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createAdapterSalCritic } from "../../src/sal/index.ts";

const missionId = "boundaries";
const runId = "run-one";
const root = resolve("fixtures/m0-cve");
const request = {
  missionId, runId, domainId: CVE_DOMAIN_ID, domainRevision: CVE_DOMAIN_REVISION,
  dcsVersion: CVE_DCS_VERSION, questionId: "applicability", objective: "Check the supplied records.",
  artifacts: ["inventory", "advisory"].map(artifactKind => ({
    sourceId: artifactKind + ".json", artifactKind, mediaType: "application/json",
    sourcePath: resolve(root, "case-02-unaffected", artifactKind + ".json"),
  })),
};
const tiny = { softBudget: 600, hardLimit: 1600, modelContextCapacity: 3000 };
const resume = { missionId, runId, updatedLimits: M0_DEFAULT_LIMITS };

function setup() {
  const store = new MonolithStore({dbPath: ":memory:"});
  const base = createDefaultM0Policy({ missionId, allowedFixtureRoots: [root] });
  const registry = createDefaultDomainRegistry();
  const supervisor = new ChandraSupervisor({...base, allowedCapabilities:[...base.allowedCapabilities, SAL_REVIEW_CAPABILITY]});
  const mock = createDefaultMockHalAdapter(registry);
  const critic = createAdapterSalCritic(mock);
  const make = (options: Partial<OdysseyHarnessOptions> = {}) =>
    new OdysseyHarness({store, supervisor, registry, ...options});
  return {store, make, mock, critic};
}

test("SAL receives the unsupported representation metadata needed to reproduce limitations", async () => {
  const {store, make, critic} = setup();
  try {
    const h = make({salCritic: critic});
    const result = await h.runAssessment({...request, artifacts: [...request.artifacts, {
      sourceId:"background-notes.txt", artifactKind:"background-notes", mediaType:"text/plain",
      sourcePath:resolve(root,"boundary-unsupported-optional/background-notes.txt"),
    }]});
    expect(result.ok).toBe(true);
    const review = store.getSalReview(missionId, runId);
    expect(review?.assessment?.limitations).toEqual(result.acceptedResult?.draft?.limitations);
    expect(review?.assessmentStatus).toBe("supported");
    expect(review?.agreement).toBe("agrees");
  } finally {store.close();}
});

for (const fault of ["throws", "different identity", "invalid output"] as const) {
  test("SAL failure stays separate from the primary assessment when the critic returns " + fault, async () => {
    const {store, make, critic} = setup();
    try {
      const h = make({salCritic: {identity: critic.identity, async review(input) {
        if (fault === "throws") throw new Error("critic unavailable");
        const result = await critic.review(input);
        return fault === "different identity"
          ? {...result, adapterIdentity: {...result.adapterIdentity, modelIdentity:"other"}}
          : {...result, output: {...result.output!, notes: null as never}};
      }}});
      const result = await h.runAssessment(request);
      expect(result.state).toBe("completed");
      const review = store.getSalReview(missionId, runId);
      expect(review?.status).toBe("failed");
      expect(review?.agreement).toBeNull();
      expect(review?.assessment).toBeNull();
    } finally {store.close();}
  });
}

test("a critic mutating its request cannot edit the primary model's question", async () => {
  const {store, make, critic, mock} = setup();
  try {
    let objective: string | undefined;
    const h = make({
      halRuntime: new HalRuntime({ identity:mock.identity, invoke(input) {
        if (input.mode === "domain-reasoning") objective = input.trustedFraming.objective;
        return mock.invoke(input);
      }}),
      salCritic: {identity:critic.identity, review(input) {
        Object.assign(input.trustedFraming, {objective: "Different objective"});
        return critic.review(input);
      }},
    });
    expect((await h.runAssessment(request)).ok).toBe(true);
    expect(objective).toBe(request.objective);
  } finally {store.close();}
});

test("cancel while awaiting informational data prevents both model calls", async () => {
  const {store, make, critic} = setup();
  try {
    let reviews = 0;
    const h = make({
      informationalSource: {async getResponses() {
        h.cancelRun(missionId, runId);
        return [];
      }},
      salCritic: {identity:critic.identity, review(input) {reviews++; return critic.review(input);}},
    });
    const result = await h.runAssessment(request);
    expect(result.state).toBe("cancelled");
    expect(result.halInvoked).toBe(false);
    expect(reviews).toBe(0);
  } finally {store.close();}
});

test("operator cancellation wins over a late model error while retaining usage", async () => {
  const {store, make, mock} = setup();
  try {
    const adapter: HalModelAdapter = {identity: mock.identity, async invoke() {
      h.cancelRun(missionId, runId);
      return {ok:false, adapterIdentity:mock.identity, errorCode:"timeout", message:"timed out",
        retryable:false, providerUsage:{input:120}};
    }};
    const h = make({halRuntime:new HalRuntime(adapter)});
    const result = await h.runAssessment(request);
    expect(result.state).toBe("cancelled");
    expect(result.usage.some(u => u.providerTokens.input === 120)).toBe(true);
  } finally {store.close();}
});

test("resume cannot silently change the pinned model", async () => {
  const {store, make, mock} = setup();
  try {
    const original = make();
    expect((await original.runAssessment({...request, limits:tiny})).state).toBe("suspended");
    let calls = 0;
    const replacement = make({halRuntime: new HalRuntime({
      identity:{...mock.identity, modelIdentity:"different-model"},
      invoke(input) {calls++; return mock.invoke(input);},
    })});
    const denied = await replacement.resumeRun(resume);
    expect(calls).toBe(0);
    expect(denied.state).toBe("suspended");
    expect(denied.failure?.code).toBe("resume-settings-mismatch");
    expect((await original.resumeRun(resume)).ok).toBe(true);
  } finally {store.close();}
});

test("stateless conversation respects the resolved input ceiling", async () => {
  const {store, make, mock} = setup();
  try {
    let calls = 0;
    const h = make({halRuntime:new HalRuntime({identity:mock.identity, invoke(input) {calls++; return mock.invoke(input);}}),
      contextConfiguration:{hal:{profile:"balanced"}}, providerContextWindowTokens:{hal:5000}});
    const result = await h.converse({missionId, messages:[{role:"operator",content:"x".repeat(5000)}]});
    expect(calls).toBe(0);
    expect(result.ok).toBe(false);
  } finally {store.close();}
});

test("two assessments created in the same millisecond keep distinct objectives and outcomes", async () => {
  const {store, make} = setup();
  try {
    const {runId: _, ...input} = request;
    const options = {now: () => "2026-12-17T00:00:00.000Z"};
    const first = await make(options).runAssessment(input);
    const second = await make(options).runAssessment({...input, objective:"Follow-up question"});
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.runId).not.toBe(first.runId);
    expect(second.run?.pinned.objective).toBe("Follow-up question");
  } finally {store.close();}
});

test("same-tick resume with repeated calculations cannot collide with the first audit", async () => {
  const {store, make} = setup();
  try {
    const calculations = [{algorithmId:"odyssey.stats.mean", version:null, input:[3,7]}];
    const h = make({now: () => "2026-12-17T00:00:00.000Z"});
    expect((await h.runAssessment({...request, calculations, limits:tiny})).state).toBe("suspended");
    const result = await h.resumeRun({...resume, calculations});
    expect(result.failure?.message).toBeUndefined();
    expect(result.state).toBe("completed");
  } finally {store.close();}
});

test("an explicit duplicate run ID never returns the old answer for a new question", async () => {
  const {store, make} = setup();
  try {
    const h = make();
    expect((await h.runAssessment(request)).ok).toBe(true);
    const second = await h.runAssessment({...request, objective:"A new question"});
    expect(second.ok).toBe(false);
    expect(second.acceptedResult).toBeNull();
    expect(second.state).toBe("unpersisted");
    expect(store.getRun(missionId,runId)?.state).toBe("completed");
  } finally {store.close();}
});

test("informational failures can recover on resume while HAL and SAL share one read per attempt", async () => {
  const {store, make, critic} = setup();
  try {
    let calls = 0;
    const h = make({salCritic:critic, informationalSource:{async getResponses() {
      if (++calls === 1) throw new Error("temporary");
      return [];
    }}});
    expect((await h.runAssessment({...request, limits:tiny})).state).toBe("suspended");
    expect((await h.resumeRun(resume)).ok).toBe(true);
    expect(calls).toBe(2);
  } finally {store.close();}
});

test("an optional source throwing synchronously cannot strand a running assessment", async () => {
  const {store, make, critic} = setup();
  try {
    const h = make({salCritic:critic, informationalSource:{getResponses() {throw new Error("unavailable");}}});
    const result = await h.runAssessment(request);
    expect(result.ok).toBe(true);
    expect(store.listAudit(missionId).filter(a => a.reasonCode === "informational-source-failed")).toHaveLength(1);
  } finally {store.close();}
});

test("a failed reference source does not collide with its own audit when the run resumes", async () => {
  const {store, make} = setup();
  try {
    const h = make({now: () => "2026-12-17T00:00:00.000Z",
      knowledgeSource:{selectReferences() {throw new Error("offline");}}});
    await h.runAssessment({...request, limits:tiny});
    expect((await h.resumeRun(resume)).ok).toBe(true);
  } finally {store.close();}
});

test("the output template cannot suggest the first allowed label to HAL or SAL", async () => {
  const {buildDomainReasoningMessages} = await import("../../src/hal/provider/prompt.ts");
  const {store, make, mock} = setup();
  try {
    const examples: string[] = [];
    const adapter: HalModelAdapter = {identity:mock.identity, invoke(input) {
      if (input.mode === "domain-reasoning") {
        const system = buildDomainReasoningMessages(input, mock.identity)[0]!.content;
        const template = system.split("=== REQUIRED OUTPUT FORMAT")[1]!;
        examples.push(template.match(/"domainLabel":\s*"([^"]+)"/)![1]!);
      }
      return mock.invoke(input);
    }};
    const h = make({halRuntime:new HalRuntime(adapter), salCritic:createAdapterSalCritic(adapter)});
    expect((await h.runAssessment(request)).ok).toBe(true);
    expect(examples).toEqual(["<exactly one allowed domain label>", "<exactly one allowed domain label>"]);
  } finally {store.close();}
});

for (const flaw of ["duplicate citation", "foreign prerequisite", "blank prerequisite", "omitted evidence"] as const) {
  test("HAL and SAL reject a draft with " + flaw, async () => {
    const {store, make, mock} = setup();
    try {
      const adapter: HalModelAdapter = {identity: mock.identity, async invoke(input) {
        const result = await mock.invoke(input);
        if (!result.ok) return result;
        const draft = result.output.draftClaim as import("../../src/contracts/index.ts").DraftClaim;
        const notes = store.listEvidence(missionId,runId).find(e => e.artifactKind === "background-notes")!;
        const extra = flaw === "omitted evidence"
          ? {evidenceId:notes.evidenceId, contentHash:notes.contentHash, role:notes.artifactKind, locator:"/body"}
          : draft.supportingCitations[0]!;
        const change = flaw.endsWith("prerequisite")
          ? {missingPrerequisites:[{code:"missing", description:flaw === "blank prerequisite" ? " " : "Missing item",
            affectedQuestionId:flaw === "foreign prerequisite" ? "wrong" : request.questionId}]}
          : {supportingCitations:[...draft.supportingCitations, extra]};
        return {...result,output:{...result.output,draftClaim:{...draft,...change}}};
      }};
      const h = make({halRuntime:new HalRuntime(adapter), salCritic:createAdapterSalCritic(adapter)});
      const result = await h.runAssessment({...request, limits:{...M0_DEFAULT_LIMITS, softBudget:100},
        artifacts:[...request.artifacts,{sourceId:"notes",artifactKind:"background-notes",mediaType:"application/json",
          sourcePath:resolve(root,"case-01-affected/background-notes.json")}]});
      expect(result.contextProvenance?.omissions.some(o => o.sourceId === "notes")).toBe(true);
      expect(result.rejectedResult?.structuralIssues.length).toBeGreaterThan(0);
      expect(store.getSalReview(missionId,runId)?.assessmentStatus).toBe("malformed");
    } finally {store.close();}
  });
}

for (const consumer of ["hal","sal"] as const) {
  for (const fault of ["missing usage", "nonserializable draft"] as const) {
    test(consumer + " cannot strand a run with " + fault, async () => {
      const {store, make, mock, critic} = setup();
      try {
        const change = fault === "nonserializable draft" ? { draftClaim: { invalid:1n } } : {};
        const h = make(consumer === "hal" ? {halRuntime:new HalRuntime({
          identity:mock.identity, async invoke(input) {
            const result = await mock.invoke(input);
            if (!result.ok) return result;
            return {...result, providerUsage:undefined as never, output:{...result.output,...change}};
          },
        })} : {salCritic:{identity:critic.identity,async review(input) {
          const result = await critic.review(input);
          return {...result,providerUsage:undefined as never,output:{...result.output!,...change}};
        }}});
        const result = await h.runAssessment(request);
        expect(result.state).toBe(consumer === "hal" && fault === "nonserializable draft" ? "failed" : "completed");
        if (consumer === "sal") expect(store.getSalReview(missionId,runId)?.status)
          .toBe(fault === "missing usage" ? "reviewed" : "failed");
      } finally {store.close();}
    });
  }
}

test("M5.17 skip a read when even the reference envelope exceeds the informational allowance", async () => {
  const {store, make, critic} = setup();
  try {
    let calls = 0;
    const profile = { profile:"balanced" as const, custom:{ informational:1 } };
    const h = make({ salCritic:critic, contextConfiguration:{hal:profile,sal:profile},
      informationalSource:{async getResponses() { calls++; return []; }} });
    expect((await h.runAssessment(request)).ok).toBe(true);
    expect(calls).toBe(0);
    expect(store.listContextSnapshots(missionId,runId)[0]?.knowledgeSelection?.limitations.join()).toContain("budget");
  } finally {store.close();}
});

test("M5.14 conflicting identities and invalid hashes stay out of both consumers", async () => {
  const {store, make, critic} = setup();
  const { sha256Digest } = await import("../../src/contracts/canonical.ts");
  function doc(referenceId:string, content:string) {
    return {referenceId, content, extensionId:"skill.notes", extensionType:"skill" as const, extensionVersion:"1.0.0",
      title:"Review", sourceId:"local", sourceRevision:null, licence:"MIT", contentHash:sha256Digest(content)};
  }
  try {
    const h = make({salCritic:critic, knowledgeSource:{selectReferences() {
      return [doc("conflict","yes"),doc("conflict","no"),{...doc("changed","old"),content:"new"},
        doc("a","One conclusion"),doc("b","The contrary conclusion")];
    }}});
    expect((await h.runAssessment(request)).ok).toBe(true);
    const contexts = store.listContextSnapshots(missionId,runId);
    expect(contexts).toHaveLength(2);
    for(const c of contexts) {
      expect(c.knowledgeSelection?.included.map(r=>r.referenceId).sort()).toEqual(["a","b"]);
      expect(c.knowledgeSelection?.limitations.join()).toContain("conflict");
      expect(c.knowledgeSelection?.limitations.join()).toContain("integrity");
    }
  } finally {store.close();}
});

test("M5.15 HAL and SAL cannot silently receive two editions of the same reference", async () => {
  const {store,make,critic} = setup();
  const {sha256Digest} = await import("../../src/contracts/canonical.ts");
  try {
    const result = await make({ salCritic:critic, knowledgeSource:{selectReferences({consumer}) {
      const content = consumer === "hal" ? "first" : "different";
      return [{referenceId:"notes",content,extensionId:"skill.notes",extensionType:"skill",extensionVersion:"1.0.0",
        title:"note",sourceId:"local",sourceRevision:null,licence:"MIT",contentHash:sha256Digest(content)}];
    }}}).runAssessment(request);
    expect(result.acceptedResult ?? null).toBeNull();
    expect(result.ok).toBe(false);
  } finally {store.close();}
});

test("M5.11 sources separate plugin registration, unavailable reads, and actual HAL/SAL participation", async () => {
  const {createExtensionCatalogue}=await import("../../src/extensions/index.ts");
  const {createCatalogueKnowledgeSource}=await import("../../src/knowledge/catalogue-source.ts");
  const {buildWorkstation}=await import("../../src/web/workstation.ts");
  const {store,make,critic}=setup();
  try {
    const catalogue=createExtensionCatalogue({store});
    const pack="knowledge-pack.odyssey-native",plugin="plugin.ae35-knowledge-selection";
    for (const id of [pack,plugin]) expect(catalogue.install(id).ok && catalogue.enable(id).ok).toBe(true);
    const knowledgeSource=createCatalogueKnowledgeSource({listExtensions:()=>store.listExtensions()});
    const h=make({salCritic:critic,knowledgeSource,informationalSource:{async getResponses(){throw Error("unavailable");}}});
    expect((await h.runAssessment(request)).ok).toBe(true);
    const p=buildWorkstation(store,missionId)!.participation;
    expect(p.components.find(c=>c.id===plugin)).toMatchObject({status:"metadata",hal:0,sal:0});
    expect(p.components.find(c=>c.id===pack)).toMatchObject({hal:2,sal:2,successfulRequestUnits:4});
    expect(p.issues.some(entry=>entry.reason.includes("informational-source-failed"))).toBe(true);
    expect(p.contribution).toBeNull();
    const learning=learningReport(store,missionId);
    expect(learning.integrations.find(c=>c.id===pack)).toMatchObject({hal:2,sal:2,successfulRequestUnits:4});
    expect(learning.integrations.some(c=>c.id===plugin)).toBe(false);
    expect(learning.reviewers.agrees).toBe(1);
    expect(learning.reviewers.rate).toBe(0);
    expect(learning.models.some(group=>group.role==="SAL")).toBe(true);
    expect(JSON.stringify(learning.packets)).not.toContain(pack);
  } finally {store.close();}
});

test("M5.12 a chat turn reads exactly the approved URI with matching audited provenance", async () => {
  const {createExtensionCatalogue}=await import("../../src/extensions/index.ts");
  const {buildWorkstation}=await import("../../src/web/workstation.ts");
  const {createFixtureMcpFetch}=await import("../../src/mcp/fixture.ts");
  const {MCP_INFORMATIONAL_CAPABILITY}=await import("../../src/chandra/index.ts");
  const {store,make}=setup();
  try {
    expect((await make().runAssessment(request)).ok).toBe(true);
    const id="mcp-server.odyssey-informational-fixture";
    const catalogue=createExtensionCatalogue({store});
    expect(catalogue.install(id).ok && catalogue.enable(id).ok).toBe(true);
    const {state,fetchImpl}=createFixtureMcpFetch();
    const base=createDefaultM0Policy({missionId,allowedFixtureRoots:[root]});
    const client=make({mcpFetchImpl:fetchImpl,supervisor:new ChandraSupervisor({...base,
      allowedCapabilities:[...base.allowedCapabilities,MCP_INFORMATIONAL_CAPABILITY],
      informationalEgress:{optIn:true,allowedHosts:["127.0.0.1:48123"],allowedDataClasses:["informational-resource-request"]}})});
    const desk=buildWorkstation(store,missionId)!;
    const uri=desk.participation.components.find(c=>c.id===id)!.resources[0]!;
    const sources={approved:true as const,missionId,runId,snapshotId:desk.missionSnapshot,catalogue:desk.participation.digest,
      knowledge:false,resource:{server:id,uri}};
    const message="Review terminology";
    const events:unknown[]=[];
    const onActivity=(e:unknown)=>events.push(e);
    expect((await client.chat({missionId,message,onActivity,sources:{...sources,resource:{server:id,uri:"not-approved"}}})).ok).toBe(false);
    expect(events).toEqual([]);
    expect(state.methods).toHaveLength(0);
    expect((await client.chat({missionId,message,sources,onActivity})).ok).toBe(true);
    expect(events).toEqual(["reading","completed"].map(state=>({kind:"mcp",name:id,state})));
    expect(state.methods.filter(m=>m==="resources/read")).toHaveLength(1);
    expect(state.methods.some(m=>m.startsWith("tools/"))).toBe(false);
    const updated=buildWorkstation(store,missionId)!;
    expect(updated.participation.components.find(c=>c.id===id)).toMatchObject({reads:1,chat:1,unmatched:0});
    expect(updated.chatContexts.at(-1)?.sources?.included[0]?.referenceId).toBe(id+"#"+uri);
    const learning=learningReport(store,missionId);
    expect(learning.integrations.find(c=>c.id===id)).toMatchObject({reads:1,chat:1,success:1});
    expect(JSON.stringify(learning.packets)).not.toContain(uri);
  } finally {store.close();}
});

test("M5.15 assessment reports a catalogue source withdrawn during HAL and discards its reply", async () => {
  const {createExtensionCatalogue}=await import("../../src/extensions/index.ts");
  const {createCatalogueKnowledgeSource}=await import("../../src/knowledge/catalogue-source.ts");
  const {store,make,mock}=setup();
  try {
    const catalogue=createExtensionCatalogue({store});
    const id="knowledge-pack.odyssey-native";
    expect(catalogue.install(id).ok && catalogue.enable(id).ok).toBe(true);
    const h=make({knowledgeSource:createCatalogueKnowledgeSource({listExtensions:()=>store.listExtensions()}),
      halRuntime:new HalRuntime({identity:mock.identity,async invoke(input){
        const result=await mock.invoke(input);
        catalogue.disable(id);
        return result;
      }})});
    const result=await h.runAssessment(request);
    expect(result.ok).toBe(false);
    expect(result.run?.failure?.code).toBe("stale-mission");
    expect(store.listAcceptedResults(missionId,runId)).toHaveLength(0);
  } finally {store.close();}
});

test("M5.14 invalid source types never cross from the informational channel into curated references",async()=>{
  const {store,make}=setup();
  const {sha256Digest}=await import("../../src/contracts/canonical.ts");
  try {
    const content="This is informational data.";
    const source={referenceId:"fake",content,extensionId:"skill.notes",extensionType:"skill" as const,extensionVersion:"1.0.0",
      title:"note",sourceId:"local",sourceRevision:null,licence:"MIT",contentHash:sha256Digest(content)};
    const h=make({informationalSource:{async getResponses(){return [{ok:true,source}];}}});
    expect((await h.runAssessment(request)).ok).toBe(true);
    const selection=store.listContextSnapshots(missionId,runId)[0]?.knowledgeSelection;
    expect(selection?.included).toHaveLength(0);
    expect(selection?.limitations.join()).toContain("origin");
  } finally {store.close();}
});
