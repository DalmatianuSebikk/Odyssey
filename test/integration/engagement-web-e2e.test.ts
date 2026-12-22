import { expect,test } from "bun:test";
import { sha256Digest } from "../../src/contracts/index.ts";
import { WEB_LAB_RESOURCES, WEB_LAB_SERVICE, type WebAcquisition, type WebLabResource } from "../../src/contracts/web-assessment.ts";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { ChandraSupervisor, createDefaultM0Policy, authorizeAssessmentAction } from "../../src/chandra/index.ts";
import { parseAssessmentAction } from "../../src/contracts/assessment-action.ts";
const imageId=sha256Digest("web-test-image");
const qualification={schemaVersion:"python-worker-v1" as const,imageId,runtimeDigest:sha256Digest("runtime"),environmentDigest:sha256Digest("environment"),qualifiedAt:"2026-12-21T00:00:00.000Z",pythonVersion:"test",checks:{fixture:true}};
function acquisition(resource:WebLabResource):WebAcquisition {
 const root=resource.fixtureId==="web-root", conflict=resource.fixtureId==="web-conflict";
 return {schemaVersion:"web-acquisition-v1",serviceId:WEB_LAB_SERVICE,resourceId:resource.fixtureId,path:resource.path,operation:resource.capabilityId,outcome:"observed",status:200,contentType:"application/json",nosniff:root,cookieSecure:conflict?null:root,cookieHttpOnly:conflict?null:root,cookieState:conflict?"conflicting":"consistent",discovered:root?["web-config","web-conflict"]:[],excluded:root?[{target:"/private",reason:"excluded-path"},{target:"external-origin",reason:"outside-scope"}]:[],bodyBytes:20,bodyDigest:sha256Digest("fixture body"),transport:{kind:"owned-loopback-http",address:"127.0.0.1",port:12345,requestCount:1,tls:"not-applicable",dns:"not-used"}};
}
function fakeWorker() {
 let attempts=0;
 const worker:PythonWorker={qualification,async execute(job){attempts++; expect(job.inputs.length).toBe(3);const results=job.inputs.map(input=>{const a=JSON.parse(input.rawContent) as WebAcquisition;return {path:a.path,status:a.status,contentType:a.contentType,nosniff:a.nosniff,cookieSecure:a.cookieSecure,cookieHttpOnly:a.cookieHttpOnly,cookieState:a.cookieState}});return {status:"succeeded",exitCode:0,stdout:attempts===1?"{}":JSON.stringify({responses:results}),stderr:"",durationMs:1,cleanupVerified:true};}};return worker;
}

test("web laboratory uses individually charged root and discovered child actions with adaptive Python and cognitive verification",async()=>{
 const store=new MonolithStore({dbPath:":memory:"});const visited:string[]=[];
 try {
  const worker=fakeWorker(),desk=new EngagementDesk(store,undefined,async()=>worker,async resource=>{visited.push(resource.fixtureId);return acquisition(resource)});
  await desk.create({missionId:"web-e2e",operator:"op",automation:"phase",workerImage:imageId,webLab:true});
  const result=await desk.advance("web-e2e","laboratory");
  expect(result.runs[0]?.state).toBe("completed");
  expect(result.runs[0]?.pinned.domainId).toBe("web-engagement");
  expect(visited).toEqual(WEB_LAB_RESOURCES.map(r=>r.fixtureId));
  expect(result.actions.map(a=>a.action.capabilityId)).toEqual(["web.fetch","web.crawl","web.inspect","python.run","python.run"]);
  expect(result.scripts).toHaveLength(2); expect(result.coverage.pythonVerified).toBe(true);
  expect(result.concerns).toHaveLength(0);
  expect(result.reasoning.some(r=>r.kind==="observation" && r.propositionKey.includes("web-conflict") && r.observedValue==="conflicting")).toBe(true);
  expect(result.reasoning.some(r=>r.kind==="normalized-feature" && r.value===true)).toBe(true);
  expect(result.resources.chargedActions).toBe(7);
  expect(result.fixtureEvidence.every(e=>e.synthetic && e.provenance.acquisitionMethod==="owned-web-fixture-http")).toBe(true);
  expect(result.webReport?.coverage.counts.observed).toBe(3);
  expect(result.webReport?.coverage.physicalRequests.observed).toBe(3);
  expect(result.webReport?.coverage.excluded.scopePaths).toContain("/private");
  expect(result.webReport?.findings.some(f=>f.resourceId==="web-conflict" && f.state==="ambiguous")).toBe(true);
  expect(result.reviewedReport).toBe(null);
  expect(()=>desk.reviewReport("web-e2e","laboratory",sha256Digest("wrong"),"op")).toThrow();
  expect(()=>desk.reviewReport("web-e2e","laboratory",result.webReport!.digest,"other")).toThrow();
  const reviewed=desk.reviewReport("web-e2e","laboratory",result.webReport!.digest,"op");
  expect(reviewed.reviewedReport?.reportDigest).toBe(result.webReport!.digest);
  expect(reviewed.reviewedReport?.markdown).toContain("Redacted fixture report");
  expect(reviewed.reviewedReport?.markdown).not.toContain("/private");
  expect(reviewed.reviewedReport?.pdf.startsWith("%PDF")).toBe(true);
  expect(desk.status("web-e2e","laboratory").reviewedReport?.reportDigest).toBe(result.webReport!.digest);
 } finally {store.close()}
});

test("CHANDRA and MONOLITH deny a child before root discovery, with no physical request or reservation",async()=>{
 const store=new MonolithStore({dbPath:":memory:"});let requests=0;
 try {
  const desk=new EngagementDesk(store,undefined,async()=>fakeWorker(),async r=>{requests++;return acquisition(r)});
  const state=await desk.create({missionId:"web-denied",operator:"op",automation:"phase",workerImage:imageId,webLab:true});
  const {engagement,plan}=state;const run=state.runs[0]!;
  const child=WEB_LAB_RESOURCES[1];const action=parseAssessmentAction({actionId:"child",missionId:engagement.missionId,runId:run.runId,engagementDigest:engagement.digest,planDigest:plan!.digest,phaseId:"collect",actorRole:"hal",actorId:"hal",capabilityVersion:"1",capabilityId:child.capabilityId,parameters:{fixtureId:child.fixtureId,contentHash:child.contentHash},rationale:"Child before discovery"});
  const sup=new ChandraSupervisor(createDefaultM0Policy({missionId:engagement.missionId,allowedFixtureRoots:[],allowedCapabilities:["web.lab.read","persistence.local","python.run"]}));
  const now=new Date().toISOString();const token="test-lease";
  store.engagements.acquireLease(engagement.missionId,engagement.engagementId,run.runId,plan!.digest,token,now,180000);
  const gate=authorizeAssessmentAction({supervisor:sup,engagement,plan:plan!,action,actor:{role:"hal",id:"hal"},now});
  expect(gate.allowed).toBe(true);
  expect(()=>store.engagements.reserveAction(engagement.missionId,engagement.engagementId,action,gate,16384,now,token)).toThrow("discovery receipt");
  expect(store.engagements.listActions(engagement.missionId,engagement.engagementId)).toHaveLength(0);
  expect(requests).toBe(0);
  store.engagements.releaseLease(engagement.missionId,run.runId,token,now);
 } finally {store.close()}
});

test("web action automation consumes only the exact approval and pauses before each physical child request",async()=>{
 const store=new MonolithStore({dbPath:":memory:"});const visited:string[]=[];
 try {
  const desk=new EngagementDesk(store,undefined,async()=>fakeWorker(),async resource=>{visited.push(resource.fixtureId);return acquisition(resource)});
  await desk.create({missionId:"web-action",operator:"op",automation:"action",workerImage:imageId,webLab:true});
  const waiting=await desk.advance("web-action","laboratory");expect(waiting.runs[0]?.state).toBe("suspended");expect(visited).toEqual([]);
  await desk.approve("web-action","laboratory",waiting.concerns[0]!.concernId,"op");
  const second=await desk.advance("web-action","laboratory");expect(second.runs[0]?.state).toBe("suspended");expect(visited).toEqual(["web-root"]);
  expect(second.actions).toHaveLength(1);expect(second.approvals.some(a=>a.kind==="action" && a.usedAt!==null)).toBe(true);
  expect(second.concerns.some(c=>c.kind==="approval"&&c.state==="open")).toBe(true);
 } finally {store.close()}
});

test("configured SAL receives independent synthetic primary evidence and records advisory review without authorizing any action",async()=>{
 const { EngagementWorkflow }=await import("../../src/harness/engagement-workflow.ts");
 const { createLabAssessmentMock }=await import("../../src/harness/engagement-desk.ts");
 const store=new MonolithStore({dbPath:":memory:"});const worker=fakeWorker();let calls=0;
 try {
  const desk=new EngagementDesk(store,undefined,async()=>worker,async resource=>acquisition(resource));
  await desk.create({missionId:"web-review",operator:"op",automation:"phase",workerImage:imageId,webLab:true,localReviewer:"reviewer:local"});
  const identity={adapterId:"sal-test",providerKind:"provider" as const,modelIdentity:"reviewer:local",syntheticMock:false};
  const critic={identity,async review(req:import("../../src/sal/types.ts").SalReviewRequest){calls++;expect(req.allowedCapabilities).toEqual([]);expect(req.untrustedEvidence).toHaveLength(3);expect(req.untrustedEvidence.every(e=>e.synthetic && e.artifactKind==="response")).toBe(true);expect(req.postDraft).toBeUndefined();return {ok:true,adapterIdentity:identity,output:{draftClaim:null,notes:["Conflicting metadata needs qualification."],expansionRequests:[],capabilityProposals:[]},errorCode:null,message:null,providerUsage:null,telemetry:null}}};
  const supervisor=new ChandraSupervisor(createDefaultM0Policy({missionId:"web-review",allowedFixtureRoots:[],allowedCapabilities:["web.lab.read","persistence.local","python.run","sal.review"],limits:{softBudget:6000,hardLimit:16000,modelContextCapacity:20000}}));
  const workflow=new EngagementWorkflow(store,supervisor,()=>new Date().toISOString(),createLabAssessmentMock(),worker,async resource=>acquisition(resource),critic);
  for(let i=0;i<20;i++){if((await workflow.advance("laboratory")).state!=="running")break;}
  const result=desk.status("web-review","laboratory");expect(result.runs[0]?.state).toBe("completed");expect(calls).toBe(1);
  expect(result.webCriticReview?.status).toBe("reviewed");expect(result.webReport?.critic.status).toBe("reviewed");
  expect(result.actions).toHaveLength(5);expect(result.usage.filter(u=>u.operation==="sal.review")).toHaveLength(1);
  expect(result.webReportPreview).toContain("SAL review recorded");expect(result.webReportPreview).not.toContain("Conflicting metadata needs qualification");
  await workflow.advance("laboratory");expect(calls).toBe(1);
 } finally {store.close()}
});

test("abandoned web reservations are charged and never replayed; a separate mission has its own scope",async()=>{
 const store=new MonolithStore({dbPath:":memory:"});let requests=0;
 try {
  const desk=new EngagementDesk(store,undefined,async()=>fakeWorker(),async resource=>{requests++;return acquisition(resource)});
  const state=await desk.create({missionId:"web-abandoned",operator:"op",automation:"phase",workerImage:imageId,webLab:true});
  const {engagement,plan}=state;const run=state.runs[0]!;const root=WEB_LAB_RESOURCES[0];
  const action=parseAssessmentAction({actionId:"root-attempt",missionId:engagement.missionId,runId:run.runId,engagementDigest:engagement.digest,planDigest:plan!.digest,phaseId:"collect",actorRole:"hal",actorId:"hal",capabilityVersion:"1",capabilityId:root.capabilityId,parameters:{fixtureId:root.fixtureId,contentHash:root.contentHash},rationale:"Root attempt"});
  const supervisor=new ChandraSupervisor(createDefaultM0Policy({missionId:engagement.missionId,allowedFixtureRoots:[],allowedCapabilities:["web.lab.read","persistence.local","python.run"]}));
  const now=new Date().toISOString(),later=new Date(Date.parse(now)+2000).toISOString();
  store.engagements.acquireLease(engagement.missionId,engagement.engagementId,run.runId,plan!.digest,"old",now,1000);
  const gate=authorizeAssessmentAction({supervisor,engagement,plan:plan!,action,actor:{role:"hal",id:"hal"},now});
  store.engagements.reserveAction(engagement.missionId,engagement.engagementId,action,gate,16384,now,"old");
  store.engagements.acquireLease(engagement.missionId,engagement.engagementId,run.runId,plan!.digest,"new",later,1000);
  const receipt=store.engagements.listActions(engagement.missionId,engagement.engagementId)[0]!;
  expect(receipt.status).toBe("outcome-unknown");expect(receipt.reservedBytes).toBe(16384);
  const again={...action,actionId:"root-again"};const gateAgain=authorizeAssessmentAction({supervisor,engagement,plan:plan!,action:again,actor:{role:"hal",id:"hal"},now:later});
  expect(()=>store.engagements.reserveAction(engagement.missionId,engagement.engagementId,again,gateAgain,16384,later,"new")).toThrow("already been attempted");
  expect(requests).toBe(0);store.engagements.releaseLease(engagement.missionId,run.runId,"new",later);
  await desk.create({missionId:"web-other",operator:"op",automation:"phase",workerImage:imageId,webLab:true});
  const other=await desk.advance("web-other","laboratory");expect(other.runs[0]?.state).toBe("completed");expect(requests).toBe(3);
  expect(store.engagements.listActions("web-abandoned","laboratory")).toHaveLength(1);
 } finally {store.close()}
});
