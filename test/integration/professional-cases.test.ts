import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { OdysseyHarness } from "../../src/harness/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { missionHistory, previewMission } from "../../src/ae35/mission.ts";
import { projectMission } from "../../src/knowledge/mission-state.ts";
import { buildWorkstation } from "../../src/web/workstation.ts";
import { mapImport } from "../../src/extensions/defensive.ts";

const missionId = "local-records";
const root = resolve("fixtures/m0-cve");
const registry = createDefaultDomainRegistry();
const policy = createDefaultM0Policy({ missionId, allowedFixtureRoots: [root] });
function client(store: MonolithStore, denied = false) {
  return new OdysseyHarness({ store, registry, supervisor: new ChandraSupervisor(denied ?
    { ...policy, forbiddenCapabilities: [...policy.forbiddenCapabilities, "mission.cases"] } : policy) });
}
async function seed(store: MonolithStore) {
  const domain = registry.get("cve-research-applicability")!.declaration;
  const artifacts = ["inventory","advisory"].map(role => ({ artifactKind: role, mediaType: "application/json",
    sourceId: role + ".json", sourcePath: resolve(root, "case-02-unaffected", role + ".json") }));
  const outcome = await client(store).runAssessment({ missionId, runId: "baseline", artifacts,
    domainId: domain.domainId, domainRevision: domain.domainRevision, dcsVersion: domain.dcsVersion,
    questionId: "applicability", objective: "Check synthetic records." });
  expect(outcome.ok).toBe(true);
}
const examples = {
  assessment: { authorization: "Recorded mandate", custody: "Received", remediation: "Follow up" },
  governance: { approval: "Filed", boundaries: "Completed records only", oversight: "Reviewed", escalation: "None", debrief: "Closed" },
  disclosure: { disclosure: "Private notice", duplicate: "Unknown", response: "Pending" },
  incident: { incident: "Logged", disposition: "False positive", shift: "Morning" },
  detection: { outcome: "Observed", gap: "Unknown", followUp: "Review" },
  cloud: { policy: "Recorded", attestation: "Reviewed", exception: "None", compliance: "Pending" },
  intelligence: { confidence: "Uncertain", corroboration: "Unconfirmed", source: "Local reference" },
  assurance: { report: "Existing report", inventory: "Supplied list", remediation: "Pending", regression: "Recorded" },
  phishing: { provenance: "Offline", disposition: "Unresolved", incident: "Case record" },
  research: { isolation: "Isolated archive", custody: "Recorded", reporting: "Approval on file" },
};
function form(store: MonolithStore, track: keyof typeof examples) {
  const snap = store.getMissionBriefSource(missionId)!;
  return { track, evidence: snap.acquisitions.map(({ evidenceId, contentHash, runId }) => ({ evidenceId, contentHash, runId })),
    resultId: snap.results[0]!.resultId, scope: "PRIVATE-SCOPE", owner: "PRIVATE-OWNER", uncertainty: "Incomplete",
    limitations: "Supplied material only", fields: examples[track] };
}
function record(store: MonolithStore, action: string, extra: Record<string, unknown> = {}, caseId = "case-one") {
  return client(store).recordCaseAction(missionId, { action, caseId, actor: "reader", reason: "PRIVATE-REASON",
    snapshotId: store.getMissionBriefSource(missionId)!.snapshotId, ...extra });
}
const approval = { actor: "reviewer", reviewed: true, disposition: "retain" };

for (const track of Object.keys(examples) as (keyof typeof examples)[]) {
  test("M5 " + track + " records require track fields, review, receiving owner and immutable correction history", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      await seed(store);
      const data = form(store, track);
      expect(() => record(store, "open", { data: { ...data, fields: {} } })).toThrow();
      const opened = record(store, "open", { data });
      expect(opened.revision).toBe(1);
      expect(() => record(store, "handoff", { actor: data.owner })).toThrow();
      expect(() => record(store, "approve", { ...approval, reviewed: false })).toThrow();
      const approved = record(store, "approve", approval);
      expect(approved.archive?.markdown).toContain("Reviewed case");
      expect(JSON.stringify(approved.archive)).not.toContain("PRIVATE");
      if (track === "intelligence") expect(mapImport("stix", approved.archive!.stix!).rows).toHaveLength(1);
      else expect(approved.archive?.stix).toBeNull();
      expect(() => record(store, "handoff", { actor: "other" })).toThrow();
      record(store, "handoff", { actor: data.owner });
      const read = () => client(store).caseDesk(missionId);
      expect(read().cases[0]!.status).toBe("closed");
      expect(() => record(store, "revise", { data })).toThrow();
      record(store, "correct", { data: { ...data, uncertainty: "Rechecked" } });
      expect(read().cases[0]!.status).toBe("reopened");
      expect(read().cases[0]!.head.revision).toBe(2);
      expect(read().cases[0]!.history[1]!.archive).toEqual(approved.archive);
      expect(JSON.stringify(buildWorkstation(store,missionId))).not.toContain("PRIVATE");
      expect(store.listAudit(missionId).filter(a => a.action === "mission.cases" && a.decision === "allow")).toHaveLength(4);
    } finally { store.close(); }
  });
}

test("M5 stale writes, mismatched acquisitions, forged sign-off and cross-mission access fail closed", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    await seed(store);
    const data = form(store, "incident");
    const snapshotId = store.getMissionBriefSource(missionId)!.snapshotId;
    for (const invalid of [{ evidence: [] }, { evidence: [{ ...data.evidence[0], runId: "foreign" }] },
      { evidence: [{ ...data.evidence[0], contentHash: "wrong" }] }, { resultId: "foreign" },
      { scope: "" }, { owner: "" }, { uncertainty: "" }, { limitations: "" }])
      expect(() => record(store, "open", { data: { ...data, ...invalid } })).toThrow();
    expect(() => client(store,true).recordCaseAction(missionId, { snapshotId, action: "open", data })).toThrow();
    expect(() => client(store).caseDesk("foreign")).toThrow();
    record(store,"open",{ data });
    expect(() => record(store,"reject",{snapshotId})).toThrow();
    expect(() => record(store,"approve",{ ...approval, actor: "reader" })).toThrow();
    expect(() => record(store,"approve",{ ...approval, data })).toThrow();
    record(store,"reject",{ actor: "reviewer" });
    expect(() => record(store,"approve",approval)).toThrow();
    const before = store.getMissionBriefSource(missionId)!;
    const projected = projectMission(before, Date.now());
    expect(projected.results[0]!.withheld).toBe(true);
    expect(previewMission(projected).selected.some(s => s.resultId === data.resultId)).toBe(false);
    record(store,"revise",{ data });
    expect(projectMission(store.getMissionBriefSource(missionId)!,Date.now()).results[0]!.withheld).toBe(true);
    record(store,"approve",approval);
    expect(projectMission(store.getMissionBriefSource(missionId)!,Date.now()).results[0]!.withheld).toBe(false);
    client(store).recordMissionDecision(missionId, { resultId: data.resultId, operatorId: "reader", reason: "Recheck",
      disposition: "reject", snapshotId: store.getMissionBriefSource(missionId)!.snapshotId });
    expect(client(store).caseDesk(missionId).cases[0]!.status).toBe("reopened");
    expect(() => record(store,"handoff",{ actor: data.owner })).toThrow();
  } finally { store.close(); }
});

test("M5 an interrupted audit rolls back and the original approved review survives restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "m5-case-"));
  const dbPath = join(dir, "test.sqlite");
  let interrupt = false;
  let store = new MonolithStore({ dbPath, faultInjector: p => { if (interrupt && p === "write-audit") throw Error("interrupt"); } });
  try {
    await seed(store);
    const data = form(store, "governance");
    interrupt = true;
    expect(() => record(store,"open",{data})).toThrow();
    interrupt = false;
    expect(client(store).caseDesk(missionId).cases).toHaveLength(0);
    record(store,"open",{data});
    const approved = record(store,"approve",approval);
    record(store,"handoff",{actor:data.owner});
    store.close();
    store = new MonolithStore({ dbPath });
    const row = client(store).caseDesk(missionId).cases[0]!;
    expect(row.status).toBe("closed");
    expect(row.history[1]).toEqual(approved);
    expect(store.listAcceptedResults(missionId,"baseline")).toHaveLength(1);
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});

test("M5 independent corroboration needs distinct recorded origins and redaction uses controlled vocabulary", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    await seed(store);
    const base = form(store,"intelligence");
    const data = { ...base, classification:"Corroborated", fields:{ ...base.fields, corroboration:"Independent" } };
    expect(() => record(store,"open",{data:{ ...data, evidence:base.evidence.slice(0,1) }})).toThrow();
    expect(() => record(store,"open",{data:{ ...data, classification:"PRIVATE-CONTENT" }})).toThrow();
    expect(() => record(store,"open",{data:{ ...data, stixSource:{digest:"bad",locator:"/objects/0"} }})).toThrow();
    record(store,"open",{data});
    const issued = record(store,"approve",approval);
    expect(issued.archive!.markdown).toContain("Corroborated");
    expect(issued.archive!.stix).toContain("Corroborated");
  } finally {store.close();}
});

test("M5 a case review hold cannot be cleared by a different case or a rejected decision", async () => {
  const store = new MonolithStore({dbPath:":memory:"});
  try {
    await seed(store);
    const data = form(store,"incident");
    record(store,"open",{data});
    record(store,"approve",{ ...approval, disposition:"withhold" });
    record(store,"open",{data},"second");
    record(store,"approve",approval,"second");
    const w = buildWorkstation(store,missionId)!;
    expect(w.runs[0]!.caseHold).toBe(true);
    expect(w.runs[0]!.answer).toBeNull();
    expect(() => client(store,true).caseDesk(missionId)).toThrow();
    expect(store.getMissionBriefSource(missionId)!.caseEvents).toHaveLength(4);
  } finally {store.close();}
});

test("M5 revoking a referenced STIX package reopens a closed case and preserves the reviewed receipt", async () => {
  const { generateKeyPairSync, sign } = await import("node:crypto");
  const { Buffer } = await import("node:buffer");
  const { canonicalJson } = await import("../../src/contracts/index.ts");
  const pair = generateKeyPairSync("ed25519");
  const publicKey = pair.publicKey.export({ format:"der", type:"spki" }).toString("base64");
  const store = new MonolithStore({ dbPath:":memory:", packageTrust:[{ missionId, signer:"desk", publicKey }] });
  try {
    await seed(store);
    const manifest = { missionId, signer:"desk", id:"notice", version:"1.0.0", domain:"cve-research-applicability",
      interfaceVersion:"1.0.0", dependencies:[], format:"stix", data:JSON.stringify({ type:"bundle",
        id:"bundle--4fda48c1-3cc2-4cce-bb7c-a6140dbe165a", objects:[{ type:"course-of-action", spec_version:"2.1",
          id:"course-of-action--4fda48c1-3cc2-4cce-bb7c-a6140dbe165b", name:"Review policy" }] }) };
    const envelope = JSON.stringify({ manifest, signature:sign(null, Buffer.from(canonicalJson(manifest)), pair.privateKey).toString("base64") });
    const act = (action:string, digest?:string) => client(store).recordPackageAction(missionId, {
      action, digest, snapshotId:store.getMissionBriefSource(missionId)!.snapshotId, reviewer:"reader", reason:"checked", envelope });
    const { digest } = act("import");
    act("approve", digest);
    const data = { ...form(store,"intelligence"), stixSource:{ digest, locator:"/objects/0" } };
    expect(() => record(store,"open",{ data })).toThrow();
    act("pin", digest);
    record(store,"open",{ data });
    const { archive } = record(store,"approve",approval);
    record(store,"handoff",{ actor:data.owner });
    const read = () => client(store).caseDesk(missionId).cases[0]!;
    expect(read().status).toBe("closed");
    act("revoke", digest);
    expect(read().status).toBe("reopened");
    expect(read().hold).toBe(true);
    expect(read().history[1]!.archive).toEqual(archive);
    expect(() => record(store,"correct",{ data })).toThrow();
  } finally { store.close(); }
});

test("M5 a conflict on an upstream acquisition invalidates review of its derived record", async () => {
  const { caseEvent, projectCases } = await import("../../src/knowledge/cases.ts");
  const store = new MonolithStore({dbPath:":memory:"});
  try {
    await seed(store);
    const s = store.getMissionBriefSource(missionId)!;
    const origin = s.acquisitions[1]!;
    const derived = { ...s.acquisitions[0]!, derivationLinks:[origin.evidenceId] };
    const source = { ...s, acquisitions:[derived,origin] };
    const data = form(store,"incident");
    data.evidence = data.evidence.slice(0,1);
    const at = "2026-12-17T00:00:00Z";
    const common = {caseId:"history", reason:"checked", snapshotId:s.snapshotId};
    const opened = caseEvent(source, { ...common, action:"open", actor:"reader", data }, at);
    const approved = caseEvent({ ...source, caseEvents:[opened] }, { ...common, action:"approve", ...approval }, at);
    const reviewed = { ...source, caseEvents:[opened,approved] };
    expect(projectCases(reviewed)[0]!.status).toBe("approved");
    const changed = { ...origin, sourceId:"other", evidenceId:"other",
      relationships:[{ kind:"conflicts-with" as const, targetSourceId:origin.sourceId, order:0 }] };
    expect(projectCases({ ...reviewed, acquisitions:[derived, origin, changed] })[0]!.status).toBe("reopened");
  } finally {store.close();}
});

import { createWebHandler, SESSION_HEADER } from "../../src/web/api.ts";
import { redactedSummary } from "../../src/web/redacted.ts";

async function reviewFixture(dbPath=":memory:") {
  const store=new MonolithStore({dbPath});
  await seed(store);
  const data=form(store,"incident");
  record(store,"open",{data});
  const snap=()=>store.getMissionBriefSource(missionId)!;
  const [inventory,advisory]=["inventory.json","advisory.json"].map(s=>snap().acquisitions.find(a=>a.sourceId===s)!.evidenceId);
  const request={action:"check",caseId:"case-one",primary:inventory,supplement:advisory,property:"publishedAt",
    expected:"2026-11-28T00:00:00Z",permission:"ask",actor:"reviewer",reason:"Check the source date"};
  const submit=(extra:Record<string,unknown>={})=>{
    const row=client(store).reviewEvidence(missionId,{...request,snapshotId:snap().snapshotId,...extra});
    if (row.action!=="check") throw Error("Expected evidence receipt");
    return row;
  };
  return {store,snap,submit,request,inventory,advisory};
}
test("a missing fact requests one scoped record, blocks reuse and can be repaired on the next turn",async()=>{
  const {store,submit,snap,advisory}=await reviewFixture();
  try {
    expect(typeof client(store).reviewEvidence).toBe("function");
    const a=submit();
    expect(a).toMatchObject({status:"requested",reads:0});
    expect(projectMission(snap(),Date.now()).results[0]?.withheld).toBe(true);
    expect(previewMission(projectMission(snap(),Date.now())).text).toContain("1 unresolved");
    expect(()=>record(store,"approve",approval)).toThrow();
    const b=submit({permission:"allow"});
    expect(b).toMatchObject({status:"supported",reads:1,previous:a.eventId});
    expect(b.references.at(-1)?.evidenceId).toBe(advisory);
    expect(projectMission(snap(),Date.now()).results[0]?.withheld).toBe(false);
    expect(buildWorkstation(store,missionId)?.investigation.pending).toBe(0);
  } finally {store.close()}
});
test("sufficient primary data skips supplementary material even when authorized",async()=>{
  const {store,submit}=await reviewFixture();
  try {
    const row=submit({property:"capturedAt",expected:"2026-12-01T10:00:00Z",permission:"allow"});
    expect(row).toMatchObject({status:"supported",reads:0});
    expect(row.references).toHaveLength(1);
    expect(submit({property:"capturedAt",expected:"wrong"}).status).toBe("contradicted");
    expect(submit().status).toBe("requested");
    expect(buildWorkstation(store,missionId)?.investigation.pending).toBe(2);
  } finally {store.close()}
});
test("denied reads and independent holds survive restart and stay out of accepted mission memory",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"case-recall-"));
  const file=join(dir,"s.db");
  const {store,submit}=await reviewFixture(file);
  try {
    expect(submit({permission:"deny"}).status).toBe("denied");
    store.close();
    const db=new MonolithStore({dbPath:file});
    try {
      const w=buildWorkstation(db,missionId)!;
      expect(w.investigation.pending).toBe(1);
      expect(w.runs[0]?.caseHold).toBe(true);
      expect(redactedSummary(w)).toContain("Unresolved evidence checks 1");
      expect(redactedSummary(w)).not.toContain("publishedAt");
      expect(client(db).caseDesk(missionId).cases[0]?.hold).toBe(true);
    } finally {db.close()}
  } finally {store.close();rmSync(dir,{recursive:true,force:true})}
});
test("case checks enforce snapshot, mode, evidence membership and read budget",async()=>{
  const {store,snap,submit,inventory}=await reviewFixture();
  try {
    const prior=snap().snapshotId;
    expect(submit({permission:"allow",remaining:0}).status).toBe("exhausted");
    expect(()=>submit({primary:"other"})).toThrow();
    expect(()=>submit({supplement:inventory})).toThrow();
    expect(()=>submit({snapshotId:prior})).toThrow();
    expect(()=>client(store,true).reviewEvidence(missionId,{action:"mode",mode:"individual",snapshotId:snap().snapshotId})).toThrow();
    for(const mode of ["individual","collaborative","laboratory","replay"]){
      const pin=snap().snapshotId;
      client(store).reviewEvidence(missionId,{action:"mode",mode,snapshotId:pin});
      expect(buildWorkstation(store,missionId)?.investigation.mode).toBe(mode);
      expect(()=>submit({permission:"allow",snapshotId:pin})).toThrow();
    }
    expect(()=>submit()).toThrow();
    expect((await client(store).chat({missionId,conversationId:"blocked",message:"Question"})).ok).toBe(false);
    expect(store.listUsage(missionId,{conversationId:"blocked"})).toHaveLength(0);
  } finally {store.close()}
});
test("workstation endpoint shares review receipts, revision history and private export snapshot",async()=>{
  const {store,request,snap}=await reviewFixture();
  try {
    const harness=client(store);
    const handle=createWebHandler({sessionToken:"abc",port:4317,store,registry,allowedFixtureRoots:[root],staticFiles:{},
      settingsStore:{load:()=>({limits:null,defaultSal:false}),save:()=>{}},
      openMission:()=>({harness,halModel:"mock",halIsMock:true,salAvailable:false}),
      planFixtureDir:()=>({ok:false,error:"unused"})});
    const post=(path:string,data:object)=>handle({method:"POST",path:"/api/missions/"+missionId+"/"+path,query:{},
      headers:{host:"127.0.0.1:4317",[SESSION_HEADER]:"abc","content-type":"application/json"},body:JSON.stringify(data)});
    const pin=snap().snapshotId;
    expect((await post("cases/checks",{...request,snapshotId:pin})).status).toBe(201);
    expect((await post("cases/checks",{...request,snapshotId:pin})).status).toBe(409);
    expect((await post("cases/checks",{...request,permission:"allow",snapshotId:snap().snapshotId})).status).toBe(201);
    const w=buildWorkstation(store,missionId)!;
    const r=await post("export",{reviewed:true,snapshotId:w.snapshotId});
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).toContain("publishedAt");
    expect(w.investigation.events).toHaveLength(2);
  } finally {store.close()}
});
test("a second observation can conflict, a missing property stays open, and changing the question cannot clear it",async()=>{
  const {store,submit}=await reviewFixture();
  try {
    expect(submit({property:"schemaVersion",expected:"m0-inventory-v1",compare:true,permission:"allow"}).status).toBe("conflict");
    expect(submit({property:"unknownField",permission:"allow"}).status).toBe("missing");
    expect(submit({property:"synthetic",expected:true}).status).toBe("supported");
    expect(buildWorkstation(store,missionId)?.investigation.pending).toBe(2);
    expect(()=>submit({permission:"always"})).toThrow();
    expect(()=>submit({expected:{}})).toThrow();
  } finally {store.close()}
});
test("only exact safe integer totals can certify a case calculation",async()=>{
  const review=await import("../../src/knowledge/inline-decision.ts");
  expect(typeof review.checkedFact).toBe("function");
  expect(review.checkedFact('{"counts":[2,3,7]}',"counts","sum")).toBe(12);
  for (const body of ['{"counts":[]}','{"counts":[1,null]}','{"counts":[9007199254740991,1]}','{"counts":[2],"counts":[5]}'])
    expect(review.checkedFact(body,"counts","sum")).toBeUndefined();
});
test("approved handoffs carry unresolved counts across conversations with no private case prose",async()=>{
  const {store,snap,submit}=await reviewFixture();
  try {
    submit({permission:"deny"});
    const preview=previewMission(projectMission(snap(),Date.now()));
    expect(preview.text).not.toContain("Check the source date");
    for (const id of ["one","two"]) {
      const o=await client(store).chat({missionId,conversationId:id,message:"Review status",
        handoff:{digest:preview.digest,approved:true}});
      expect(o.ok).toBe(true);
      expect(o.usage[0]?.conversationLayers?.missionSnapshot).toBe(snap().snapshotId);
    }
    submit({permission:"allow"});
    expect((await client(store).chat({missionId,conversationId:"two",message:"Review status",
      handoff:{digest:preview.digest,approved:true}})).ok).toBe(false);
  } finally {store.close()}
});
test("an unresolved comparison cannot be bypassed by dropping the conflicting source",async()=>{
  const {store,submit}=await reviewFixture();
  try {
    const x={property:"schemaVersion",expected:"m0-inventory-v1",permission:"allow"};
    expect(submit({...x,compare:true}).status).toBe("conflict");
    expect(()=>submit({...x,supplement:null})).toThrow();
    expect(buildWorkstation(store,missionId)?.investigation.pending).toBe(1);
  }finally{store.close()}
});
test("frozen replay rejects new case writes, mission decisions and corrections",async()=>{
  const {store,snap}=await reviewFixture();
  try {
    client(store).reviewEvidence(missionId,{action:"mode",mode:"replay",snapshotId:snap().snapshotId});
    expect(()=>record(store,"approve",approval)).toThrow();
    expect((await client(store).resumeRun({missionId,runId:"baseline"})).failure?.code).toBe("frozen-replay");
  }finally{store.close()}
});
test("replacing one case reference marks the corresponding check stale and retains other checks",async()=>{
  const {store,submit,inventory}=await reviewFixture();
  try {
    submit({permission:"allow"});
    submit({property:"capturedAt",expected:"2026-12-01T10:00:00Z"});
    const data=form(store,"incident");
    record(store,"revise",{data:{...data,evidence:data.evidence.filter(e=>e.evidenceId===inventory)}});
    const report=buildWorkstation(store,missionId)!;
    expect(report.investigation.checks.map(c=>c.current)).toEqual(["stale","supported"]);
    expect(report.investigation.pending).toBe(1);
    expect(JSON.stringify(report)).not.toContain("Check the source date");
  } finally {store.close()}
});
test("an evidence request reopens a closed case without changing its past receipt or another case",async()=>{
  const {store,submit}=await reviewFixture();
  try {
    const data=form(store,"incident");
    const approved=record(store,"approve",approval);
    record(store,"handoff",{actor:data.owner});
    record(store,"open",{data},"unrelated");
    submit({permission:"deny"});
    const rows=client(store).caseDesk(missionId).cases;
    expect(rows[0]?.status).toBe("reopened");
    expect(rows[0]?.history[1]?.archive).toEqual(approved.archive);
    expect(rows[1]?.gaps).toHaveLength(0);
    expect(rows[1]?.hold).toBe(false);
    expect(buildWorkstation(store,missionId)?.runs[0]?.answer).toBeNull();
    submit({permission:"allow"});
    expect(client(store).caseDesk(missionId).cases[0]?.status).toBe("closed");
  }finally{store.close()}
});
test("a case cannot borrow another case's supplement even in the same mission",async()=>{
  const {store,submit,inventory}=await reviewFixture();
  try {
    const data=form(store,"incident");
    record(store,"open",{data:{...data,evidence:data.evidence.filter(e=>e.evidenceId===inventory)}},"another");
    expect(()=>submit({caseId:"another",permission:"allow"})).toThrow();
    expect(buildWorkstation(store,missionId)?.investigation.events).toHaveLength(0);
  }finally{store.close()}
});

test("Finding focus binds the selected case, run and version to one restricted turn", async () => {
  const store=new MonolithStore({dbPath:":memory:"});
  try {
    await seed(store);
    const h=client(store), data=form(store,"incident");
    const ref={resultId:data.resultId,runId:"baseline",caseId:"case-one"};
    record(store,"open",{data});
    expect(()=>h.findingPreview(missionId,ref)).toThrow();
    record(store,"approve",approval);
    const packet=h.findingPreview(missionId,ref);
    expect(packet.excerpts.length).toBeGreaterThan(0);
    expect(packet.units).toBeLessThanOrEqual(packet.limit);
    expect(JSON.stringify(packet)).not.toContain("PRIVATE");
    expect(()=>h.findingPreview(missionId,{...ref,caseId:null})).toThrow();
    expect(()=>h.findingPreview(missionId,{...ref,runId:"wrong"})).toThrow();
    const turn={missionId,message:"Compare the records",focus:packet.pin};
    expect((await h.chat({...turn,linkedRunId:"baseline"})).ok).toBe(false);
    const result=await h.chat(turn);
    expect(result.ok).toBe(true);
    expect(result.context?.profile.observation).toBe("turn");
    expect(result.operatorMessage?.content).toBe(turn.message);
    expect(result.assistantMessage?.attribution?.finding).toEqual(packet.pin);
    expect((await h.chat({...turn,conversationId:result.conversation!.conversationId})).ok).toBe(false);
    record(store,"correct",{data});
    expect((await h.chat(turn)).errorCode).toBe("stale-mission");
  } finally {store.close();}
});

test("Artifact sections bind only their own record versions and preserve reviewed editions on restart",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"odyssey-versions-")), dbPath=join(dir,"test.db");
  let store=new MonolithStore({dbPath});
  try {
    await seed(store);
    const data=form(store,"incident");
    record(store,"open",{data});
    record(store,"approve",approval);
    const desk=()=>client(store).artifactDesk(missionId);
    const save=(extra:Record<string,unknown>)=>client(store).writeArtifact(missionId,{
      snapshotId:desk().snapshotId,actor:"author",action:"save",...extra});
    const ref={resultId:data.resultId,caseId:"case-one",runId:"baseline"};
    const first=save({kind:"brief",title:"PRIVATE",heading:"Count",text:"PRIVATE paragraph",ref});
    const second=save({artifactId:first.artifactId,previous:first.eventId,heading:"Background",text:"Local editorial text",ref:null});
    expect(()=>save({artifactId:first.artifactId,previous:first.eventId,heading:"Other",text:"Race",ref:null})).toThrow();
    const review={artifactId:first.artifactId,previous:second.eventId,action:"approve",reviewed:true};
    expect(()=>save(review)).toThrow();
    const issue=save({...review,actor:"reviewer"});
    const request={eventId:issue.eventId,reviewed:true,format:"markdown"};
    const out=()=>client(store).artifactExport(missionId,{...request,snapshotId:desk().snapshotId});
    const receipt=out();
    expect(receipt.content).not.toContain("PRIVATE");
    const edit=save({artifactId:first.artifactId,previous:issue.eventId,sectionId:first.sections[0]!.id,
      heading:"Count",text:"New count",ref});
    expect(edit.sections[1]).toEqual(second.sections[1]);
    expect(()=>out()).toThrow();
    record(store,"correct",{data:{...data,fields:{...data.fields,incident:"Recounted"}}});
    store.close();
    store=new MonolithStore({dbPath});
    const row=desk().artifacts[0]!;
    expect(row.history[0]!.sections[0]!.text).toBe("PRIVATE paragraph");
    expect(row.history[0]!.sections[0]!.source?.citations.length).toBeGreaterThan(0);
    expect(row.impacts).toHaveLength(1);
    expect(row.impacts[0]!.sectionId).toBe(first.sections[0]!.id);
    expect(row.impacts[0]!.changes).toContainEqual({field:"incident",before:"Logged",after:"Recounted"});
    expect(()=>save({...review,actor:"reviewer",previous:edit.eventId})).toThrow();
    expect(client(store).artifactExport(missionId,{...request,historical:true,snapshotId:desk().snapshotId}).content).toBe(receipt.content);
    expect(()=>client(store).artifactExport(missionId,{...request,eventId:edit.eventId,snapshotId:desk().snapshotId})).toThrow();
    expect(()=>client(store,true).writeArtifact(missionId,{})).toThrow();
  } finally {store.close();rmSync(dir,{recursive:true,force:true});}
});

test("Timeline ordering, checklist completion, separate approval and frozen artifacts",async()=>{
  const store=new MonolithStore({dbPath:":memory:"});
  try {
    await seed(store);
    const h=client(store);
    const snapshotId=h.artifactDesk(missionId).snapshotId;
    const save=(fields:Record<string,unknown>)=>h.writeArtifact(missionId,{action:"save",snapshotId,
      actor:"author",ref:null,text:"PRIVATE",heading:"PRIVATE",...fields});
    const timeline={kind:"timeline",title:"PRIVATE",occurredOn:"2026-03-01"};
    expect(()=>save({...timeline,occurredOn:"2026-02-29"})).toThrow();
    const first=save(timeline);
    const next=save({artifactId:first.artifactId,previous:first.eventId,occurredOn:"2026-02-28"});
    expect(next.sections.map(s=>s.occurredOn)).toEqual(["2026-02-28","2026-03-01"]);
    const check=save({kind:"checklist",completed:true,title:"PRIVATE"});
    expect(()=>save({kind:"checklist",completed:"yes",title:"PRIVATE"})).toThrow();
    const review={actor:"reviewer",action:"approve",artifactId:check.artifactId,previous:check.eventId,snapshotId};
    expect(()=>h.writeArtifact(missionId,review)).toThrow();
    expect(()=>h.writeArtifact(missionId,{...review,reviewed:true,text:"unreviewed"})).toThrow();
    const edition=h.writeArtifact(missionId,{...review,reviewed:true});
    expect(edition.archive!.markdown).toContain("[x]");
    expect(edition.archive!.pdf).not.toContain("PRIVATE");
    expect(h.artifactDesk(missionId).artifacts).toHaveLength(2);
    h.reviewEvidence(missionId,{snapshotId,action:"mode",mode:"replay"});
    expect(()=>h.writeArtifact(missionId,{...timeline,snapshotId:h.artifactDesk(missionId).snapshotId})).toThrow("Frozen");
  } finally {store.close();}
});

test("Scope preview isolates evidence registers and respects contradictory locators and budget",async()=>{
  const {previewFinding}=await import("../../src/knowledge/finding-focus.ts");
  const store=new MonolithStore({dbPath:":memory:"});
  try {
    await seed(store);
    const s=store.getMissionBriefSource(missionId)!;
    const row=s.results[0]!,ref={runId:row.runId,resultId:row.resultId,caseId:null};
    const approved=client(store).findingPreview(missionId,ref);
    const pick=approved.excerpts[0]!;
    const cit=row.supporting.find(c=>c.evidenceId===pick.evidenceId && c.locator===pick.locator)!;
    const synthetic={...s,results:[{...row,contradicting:[cit]}]};
    const read=(id:string)=>store.getEvidence(missionId,id);
    const packet=previewFinding(synthetic,new Date().toISOString(),ref,read,1200,null);
    expect(packet.excerpts[0]!.side).toBe("contradiction");
    expect(packet.excerpts.some(e=>e.side==="support" && e.locator===cit.locator)).toBe(true);
    const tiny=previewFinding(synthetic,new Date().toISOString(),ref,read,60,"Should be omitted");
    expect(tiny.excerpts).toHaveLength(0);
    expect(tiny.omitted.length).toBeGreaterThan(0);
    expect(tiny.statement).toBeNull();
    const blocked=previewFinding({...s,acquisitions:s.acquisitions.map(a=>({...a,synthetic:false}))},
      new Date().toISOString(),ref,()=>{throw Error("Non-synthetic read");},1200,"PRIVATE");
    expect(blocked.excerpts).toHaveLength(0);
    expect(blocked.text).not.toContain("PRIVATE");
    const data=form(store,"incident");
    record(store,"open",{data:{...data,evidence:data.evidence.filter(e=>e.evidenceId!==pick.evidenceId)}});
    record(store,"approve",approval);
    const subset=client(store).findingPreview(missionId,{...ref,caseId:"case-one"});
    expect(subset.omitted.some(e=>e.evidenceId===pick.evidenceId)).toBe(true);
    expect(subset.excerpts.some(e=>e.evidenceId===pick.evidenceId)).toBe(false);
    expect(subset.statement).toBeNull();
  } finally {store.close();}
});

test("Case corrections identify dependent sections, preserve the original issue and require explicit reconciliation",async()=>{
  const {store,snap}=await reviewFixture();
  try {
    const h=client(store);
    record(store,"approve",approval);
    const ref={runId:"baseline",resultId:snap().results[0]!.resultId,caseId:"case-one"};
    const write=(input:object)=>h.writeArtifact(missionId,{actor:"editor",snapshotId:snap().snapshotId,...input});
    const draft=write({action:"save",heading:"Disposition",text:"First",ref,title:"Incident",kind:"brief"});
    const issue=write({action:"approve",reviewed:true,actor:"peer",artifactId:draft.artifactId,previous:draft.eventId});
    const data=form(store,"incident");
    record(store,"open",{data:{...data,resultId:null}},"independent");
    expect(h.artifactDesk(missionId).artifacts[0]!.impacts).toHaveLength(0);
    record(store,"correct",{data:{...data,fields:{...data.fields,disposition:"Corrected"}}});
    const held=h.artifactDesk(missionId).artifacts[0]!.impacts[0]!;
    const edit={action:"save",previous:issue.eventId,sectionId:held.sectionId,heading:"Disposition",
      artifactId:issue.artifactId,ref,text:"Reviewed correction"};
    expect(()=>write({...edit,reconciled:held.digest})).toThrow();
    record(store,"approve",approval);
    expect(()=>write({...edit,reconciled:held.digest})).toThrow();
    const impact=h.artifactDesk(missionId).artifacts[0]!.impacts[0]!;
    expect(impact.resultId).toBe(ref.resultId);
    expect(impact.changes).toContainEqual({field:"disposition",before:"False positive",after:"Corrected"});
    write({...edit,reconciled:impact.digest});
    const row=h.artifactDesk(missionId).artifacts[0]!;
    expect(row.impacts).toHaveLength(0);
    expect(row.head.archive).toBeNull();
    expect(row.history[1]!.archive).toEqual(issue.archive);
    expect(h.caseDesk(missionId).cases[0]!.head.action).toBe("approve");
  }finally{store.close();}
});

test("P1 inbox preserves private assignments and generates a separate sanitized review packet",async()=>{
  const store=new MonolithStore({dbPath:":memory:"});
  try {
    await seed(store);
    const h=client(store);
    for(const track of ["assessment","disclosure","incident"] as const){
      const data={...form(store,track),reviewer:"PRIVATE-REVIEW",due:"2001-01-02",missing:["PRIVATE-GAP"]};
      expect(()=>record(store,"open",{data:{...data,due:"2026-02-31"}},track)).toThrow();
      record(store,"open",{data},track);
      expect(()=>record(store,"approve",approval,track)).toThrow();
      expect(()=>record(store,"approve",{...approval,actor:"PRIVATE-REVIEW"},track)).toThrow();
    }
    const desk=h.caseInbox(missionId);
    expect(desk.rows).toHaveLength(3);
    const first=desk.rows[0]!;
    expect(first).toMatchObject({reviewer:"PRIVATE-REVIEW",overdue:true,held:true,missing:1});
    expect(h.findingList(missionId).findings.every(f=>!f.ready)).toBe(true);
    expect(first.packet.track).toBe("assessment");
    expect(first.packet.evidence.length).toBeGreaterThan(0);
    expect(JSON.stringify(first.packet)).not.toContain("PRIVATE");
    expect(JSON.stringify(buildWorkstation(store,missionId))).not.toContain("PRIVATE");
    const updated={...form(store,"assessment"),reviewer:"PRIVATE-REVIEW",missing:[]};
    record(store,"revise",{data:updated},"assessment");
    expect(()=>record(store,"approve",approval,"assessment")).toThrow();
    record(store,"approve",{...approval,actor:"PRIVATE-REVIEW"},"assessment");
    expect(h.caseInbox(missionId).rows.find(r=>r.caseId==="assessment")!.packet.status).toBe("approved");
    expect(()=>client(store,true).caseInbox(missionId)).toThrow();
  }finally{store.close();}
});

test("P1 replay preserves original reviewers, versions, locators and superseded sources without fetching evidence",async()=>{
  const {store,snap}=await reviewFixture();
  try{
    const h=client(store),approved=record(store,"approve",approval);
    const ref={runId:"baseline",resultId:snap().results[0]!.resultId,caseId:"case-one"};
    const d=h.writeArtifact(missionId,{action:"save",snapshotId:snap().snapshotId,ref,actor:"writer",title:"A",
      heading:"One",text:"Reviewed",kind:"brief"});
    const issue=h.writeArtifact(missionId,{action:"approve",actor:"peer",reviewed:true,
      previous:d.eventId,artifactId:d.artifactId,snapshotId:snap().snapshotId});
    const original=h.replayArtifact(missionId,issue.eventId);
    expect(original.complete).toBe(true);
    expect(original.sections[0]!.record?.decisionId).toBe(approved.eventId);
    expect(original.sections[0]!.record?.reviewer).toBe("reviewer");
    expect(original.reviewer).toBe("peer");
    expect(original.sections[0]!.record?.acquisitions.length).toBeGreaterThan(0);
    record(store,"correct",{data:form(store,"incident")});
    const reads=store.getEvidence;
    store.getEvidence=()=>{throw Error("unexpected lookup");};
    try {
      expect(h.replayArtifact(missionId,issue.eventId)).toEqual(original);
      expect(()=>h.replayArtifact(missionId,"missing")).toThrow();
      expect(()=>client(store,true).replayArtifact(missionId,issue.eventId)).toThrow();
    } finally {store.getEvidence=reads;}
  }finally{store.close();}
});

test("P1 scoped trial survives restart, records failures and requires a different reviewer on a matched pair",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"odyssey-trial-")),dbPath=join(dir,"review.db");
  let store=new MonolithStore({dbPath});
  try{
    await seed(store);
    const data=form(store,"incident");
    record(store,"open",{data});
    const act=(action:string,extra:object={})=>client(store).reviewTrial(missionId,{action,actor:"analyst",
      version:client(store).trialDesk(missionId).version,...extra});
    expect(()=>act("start",{caseId:"case-one",arm:"baseline"})).toThrow();
    record(store,"approve",approval);
    const first=act("start",{caseId:"case-one",arm:"baseline"});
    expect(()=>act("export")).toThrow();
    act("lookup");act("revision");act("export");
    const scores={harmfulEdits:0,missedConflicts:0,unsupportedClaims:0};
    expect(()=>act("grade",scores)).toThrow();
    act("grade",{...scores,actor:"peer"});
    store.close();
    store=new MonolithStore({dbPath});
    expect(()=>act("start",{caseId:"case-one",arm:"baseline",pair:first.pair})).toThrow();
    act("start",{caseId:"case-one",arm:"workstation",pair:first.pair});
    act("fail",{reason:"blocked"});
    act("grade",{...scores,actor:"peer",missedConflicts:1});
    const result=client(store).trialDesk(missionId);
    expect(result.pairs[0]!.matched).toBe(true);
    expect(result.pairs[0]!.completed).toBe(1);
    expect(result.pairs[0]!.trials[1]!.scores?.missedConflicts).toBe(1);
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
  }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});

test("P1 an operator-recorded gap increments the pending count and suppresses mission reuse",async()=>{
  const store=new MonolithStore({dbPath:":memory:"});
  try {
    await seed(store);
    const data={...form(store,"incident"),missing:["PRIVATE-GAP"]};
    record(store,"open",{data});
    const p=previewMission(projectMission(store.getMissionBriefSource(missionId)!,Date.now()));
    expect(p.pendingFacts).toBe(1);
    expect(p.selected.some(r=>r.resultId===data.resultId)).toBe(false);
    expect(p.text).not.toContain("PRIVATE");
  } finally {store.close();}
});

for (const retest of ["fixed","persists","inconclusive"] as const) test("signed evidence → reviewed remediation → "+retest+" → mission cognition",async()=>{
  const {generateKeyPairSync,sign} = await import("node:crypto");
  const {Buffer} = await import("node:buffer");
  const {canonicalJson} = await import("../../src/contracts/index.ts");
  const {missionHistory} = await import("../../src/ae35/mission.ts");
  const {findingIndex} = await import("../../src/knowledge/finding-focus.ts");
  const keys=generateKeyPairSync("ed25519");
  const publicKey=keys.publicKey.export({format:"der",type:"spki"}).toString("base64");
  const store=new MonolithStore({dbPath:":memory:",packageTrust:[{missionId,signer:"desk",publicKey}]});
  try {
    await seed(store);
    const date=(day:number)=>new Date(Date.UTC(2026,1,day)).toISOString();
    let day=1;
    const harness=new OdysseyHarness({store,registry,supervisor:new ChandraSupervisor(policy),now:()=>date(day)});
    const source=()=>store.getMissionBriefSource(missionId)!;
    const act=(action:string,digest?:string,envelope?:string)=>harness.recordPackageAction(missionId,{
      action,digest,envelope,reviewer:"package-reviewer",reason:"checked",snapshotId:source().snapshotId});
    const dep={missionId,signer:"desk",id:"dependency",version:"1.0.0",domain:"cve-research-applicability",
      interfaceVersion:"1.0.0",dependencies:[],format:"csv",data:"id,summary\na,method"};
    const dependency=act("import",undefined,JSON.stringify({manifest:dep,signature:sign(null,Buffer.from(canonicalJson(dep)),keys.privateKey).toString("base64")})).digest;
    act("approve",dependency);act("pin",dependency);
    function pin(observation:string, id="f", time=day) {
      const manifest={missionId,signer:"desk",id:"findings",version:day+".0.0",domain:"cve-research-applicability",
        interfaceVersion:"1.0.0",dependencies:day===1?[{id:dep.id,version:dep.version,digest:dependency}]:[],format:"json-v2",data:JSON.stringify([{id,summary:"PRIVATE_NOTE",tool:"internal",
          asset:"PRIVATE_ASSET",toolVersion:"1",severity:"low",observation,observedAt:date(time)}])};
      const envelope=JSON.stringify({manifest,signature:sign(null,Buffer.from(canonicalJson(manifest)),keys.privateKey).toString("base64")});
      const {digest}=act("import",undefined,envelope);
      act("approve",digest);act("pin",digest);
      return {digest,rowId:harness.caseDesk(missionId).findingSources[0]!.rowId};
    }
    const original=pin("detected");
    const data=form(store,"assurance");
    const edit=(action:string,stage:string,pin:typeof original,caseId="one")=>harness.recordCaseAction(missionId,{
      action,caseId,actor:"author",snapshotId:source().snapshotId,reason:"checked",data:{...data,finding:{...pin,stage,remediation:"ticket-7"}}});
    const approve=()=>harness.recordCaseAction(missionId,{caseId:"one",action:"approve",...approval,snapshotId:source().snapshotId,reason:"verified"});
    function check(held:boolean) {
      const s=source(), state=projectMission(s,Date.parse(date(day))), preview=previewMission(state);
      expect(state.results[0]!.caseHold).toBe(held);
      expect(findingIndex(s,date(day))[0]!.ready).toBe(!held);
      expect(preview.selected.some(i=>i.resultId===data.resultId)).toBe(!held);
      expect(preview.text).toContain((held?"1":"0")+" withheld from reuse");
      const history=missionHistory(s,state,{domainId:"cve-research-applicability",currentRunId:"future",questionId:"applicability"});
      expect(history.limitations.join(" ")).toContain("signed finding");
      expect(JSON.stringify([preview,history])).not.toContain("PRIVATE_");
    }
    edit("open","open",original);
    expect(()=>edit("open","open",original,"another")).toThrow();
    check(true);
    const handoff={digest:previewMission(projectMission(source(),Date.now())).digest,approved:true as const};
    const reply=await client(store).chat({missionId,conversationId:"safe-handoff",message:"Review status",handoff});
    expect(reply.ok).toBe(true);
    expect(reply.usage[0]?.conversationLayers?.missionSnapshot).toBe(source().snapshotId);
    expect(store.activePackageDomains(missionId)).toEqual([dep.domain]);
    const first=approve();check(false);
    expect((await client(store).chat({missionId,conversationId:"safe-handoff",message:"Review status",handoff})).ok).toBe(false);
    expect(JSON.stringify(first.archive)).not.toContain("PRIVATE_");
    edit("correct","retest-pending",original);
    const pending=approve();check(true);
    day++;
    const absent=pin("detected","different");
    expect(()=>edit("correct","fixed",absent)).toThrow();
    expect(harness.caseDesk(missionId).cases[0]!.stale).toBe(true);
    expect(()=>approve()).toThrow();
    day++;
    const stale=pin("cleared","f",1);
    expect(()=>edit("correct","fixed",stale)).toThrow();
    day++;
    const later=pin(retest==="fixed"?"cleared":retest==="persists"?"detected":"inconclusive");
    expect(later.rowId).toBe(original.rowId);
    expect(()=>edit("correct",retest==="fixed"?"persists":"fixed",later)).toThrow();
    const followup=edit("correct",retest,later);
    expect(followup.data.finding!.retestOf).toBe(pending.eventId);
    if (retest==="fixed") {
      const rejected=harness.recordCaseAction(missionId,{caseId:"one",action:"reject",actor:"reviewer",
        snapshotId:source().snapshotId,reason:"Repeat the check"});
      check(true);
      day++;
      const repeated=pin("cleared","f",day-1);
      expect(()=>edit("correct","fixed",repeated)).toThrow();
      day++;
      const fresh=pin("cleared");
      expect(()=>edit("correct","recurring",fresh)).toThrow();
      const replacement=edit("correct","fixed",fresh);
      expect(replacement.data.finding!.retestOf).toBe(pending.eventId);
      expect(replacement.previous).toBe(rejected.eventId);
      check(true);
    }
    check(true);approve();check(retest!=="persists");
    if (retest==="fixed") {
      day++;
      const recurring=pin("detected");
      edit("correct","recurring",recurring);approve();check(false);
    }
    if (retest==="inconclusive") {
      day++;
      const cleared=pin("cleared");
      edit("correct","fixed",cleared);approve();check(true);
      expect(harness.caseDesk(missionId).cases[0]!.stale).toBe(false);
    }
    act("revoke",retest==="persists"?dependency:original.digest);check(true);
    expect(harness.caseDesk(missionId).cases[0]!.stale).toBe(true);
    expect(harness.caseDesk(missionId).cases[0]!.history[1]!.archive).toEqual(first.archive);
  } finally {store.close();}
});

test("standalone SARIF finding hands off only a count and requires the exact tabular retest reference",async()=>{
  const {generateKeyPairSync,sign}=await import("node:crypto");
  const {Buffer}=await import("node:buffer");
  const {canonicalJson}=await import("../../src/contracts/index.ts");
  const keys=generateKeyPairSync("ed25519");
  const publicKey=keys.publicKey.export({format:"der",type:"spki"}).toString("base64");
  const store=new MonolithStore({dbPath:":memory:",packageTrust:[{missionId,signer:"desk",publicKey}]});
  try {
    let now="2026-01-01T10:00:00.000Z";
    store.createMission({missionId,title:"review",objective:"Local review",createdAt:now,updatedAt:now});
    const h=new OdysseyHarness({store,registry,supervisor:new ChandraSupervisor(policy),now:()=>now});
    const snap=()=>store.getMissionBriefSource(missionId)!;
    function pin(version:string,format:string,rows:unknown) {
      const manifest={missionId,signer:"desk",id:"evidence",version,domain:"cve-research-applicability",
        interfaceVersion:"1.0.0",dependencies:[],format,data:JSON.stringify(rows)};
      const envelope=JSON.stringify({manifest,signature:sign(null,Buffer.from(canonicalJson(manifest)),keys.privateKey).toString("base64")});
      const act=(action:string,digest?:string)=>h.recordPackageAction(missionId,{action,digest,envelope,
        reviewer:"package-reviewer",reason:"checked",snapshotId:snap().snapshotId});
      const {digest}=act("import");act("approve",digest);act("pin",digest);
      return {digest,rowId:h.caseDesk(missionId).findingSources[0]!.rowId};
    }
    const original=pin("1.0.0","sarif-v2",{version:"2.1.0",runs:[{tool:{driver:{name:"tool"}},results:[
      {ruleId:"R",message:{text:"PRIVATE_SUMMARY"},locations:[{physicalLocation:{artifactLocation:{uri:"PRIVATE_FILE"},region:{startLine:42}}}]}]}]});
    const edit=(action:string,stage:string,p:typeof original)=>h.recordCaseAction(missionId,{
      action,caseId:"case",actor:"author",snapshotId:snap().snapshotId,reason:"checked",data:{
        track:"assessment",scope:"scope",owner:"owner",limitations:"sanitized",uncertainty:"check",fields:examples.assessment,
        evidence:[],finding:{...p,stage,remediation:"ticket"}}});
    const approve=()=>h.recordCaseAction(missionId,{caseId:"case",action:"approve",...approval,snapshotId:snap().snapshotId,reason:"verified"});
    edit("open","open",original);approve();
    const preview=previewMission(projectMission(snap(),Date.now()));
    expect(preview.selected).toHaveLength(0);
    expect(preview.pendingFacts).toBe(0);
    expect(preview.text).not.toContain("PRIVATE");
    expect((await client(store).chat({missionId,message:"Review status",handoff:{digest:preview.digest,approved:true}})).ok).toBe(true);
    edit("correct","retest-pending",original);approve();
    now="2026-01-03T10:00:00.000Z";
    const retest={summary:"reviewed",asset:"PRIVATE_FILE",tool:"tool",toolVersion:"1",severity:"low",observedAt:now,observation:"cleared"};
    const other=pin("2.0.0","json-v2",[{...retest,id:original.rowId}]);
    expect(()=>edit("correct","fixed",other)).toThrow("identity");
    const fresh=pin("3.0.0","json-v2",[{...retest,id:"sarif:"+original.rowId}]);
    edit("correct","fixed",fresh);
    expect(approve().data.finding?.stage).toBe("fixed");
  } finally {store.close();}
});

const observed = {id:"b",at:"2026-03-01T04:30:01+02:00",actor:{type:"user",id:"PRIVATE_USER"},
  subject:{type:"host",id:"PRIVATE_HOST"},relation:"signed-in"};
const publicCopy = {scope:"Supplied records only.",executive:"Review completed.",impact:"Coverage may be incomplete.",
  analysis:"Time order was verified.",action:"Request additional records.",limits:"Limited to submitted events."};

test("event profile requires exact timezone, calendar, identifier and recorded relation",()=>{
  for (const bad of [{at:"2026-02-29T04:30:01Z"},{at:"2026-03-01T04:30:01"},{at:"2026-03-01T04:30:01-00:00"},
    {id:"a/b"},{actor:{type:"host",id:"x",extra:true}},{relation:"inferred"},{url:"x"}])
    expect(()=>mapImport("event-v1",JSON.stringify([{...observed,...bad}]))).toThrow();
  expect(()=>mapImport("event-v1",JSON.stringify([observed,observed]))).toThrow();
});

for (const linked of [true,false]) test("signed timeline and reviewed delivery to mission handoff linked="+linked,async()=>{
  const {generateKeyPairSync,sign}=await import("node:crypto");
  const {Buffer}=await import("node:buffer");
  const {canonicalJson}=await import("../../src/contracts/index.ts");
  const keys=generateKeyPairSync("ed25519");
  const publicKey=keys.publicKey.export({format:"der",type:"spki"}).toString("base64");
  const store=new MonolithStore({dbPath:":memory:",packageTrust:[{missionId,signer:"desk",publicKey}]});
  try {
    if (linked) await seed(store);
    else store.createMission({missionId,title:"review",objective:"Local review",createdAt:observed.at,updatedAt:observed.at});
    const h=client(store),snap=()=>store.getMissionBriefSource(missionId)!;
    const state=()=>projectMission(snap(),Date.now());
    const row=()=>h.caseDesk(missionId).cases[0]!;
    const act=(action:string,digest?:string,envelope?:string)=>h.recordPackageAction(missionId,{action,digest,envelope,
      reviewer:"package-reviewer",reason:"checked",snapshotId:snap().snapshotId});
    function pin(version:string,id="evidence",domain="cve-research-applicability",first=observed,findings=false) {
      const manifest={missionId,signer:"desk",id,version,domain,
        interfaceVersion:"1.0.0",dependencies:[],format:findings?"json-v2":"event-v1",data:JSON.stringify(findings ? [
          {id:"f",summary:"Record",asset:"asset",tool:"records",toolVersion:"1",severity:"low",observedAt:observed.at.slice(0,19)+"Z",observation:"detected"}
        ] : [first,
          {...observed,id:"a",at:"2026-03-01T01:30:00Z"},{...observed,id:"c",at:"2026-03-01T01:30:00Z",
            actor:{type:"host",id:"PRIVATE_USER"}}])};
      const envelope=JSON.stringify({manifest,signature:sign(null,Buffer.from(canonicalJson(manifest)),keys.privateKey).toString("base64")});
      const {digest}=act("import",undefined,envelope);
      act("approve",digest);act("pin",digest);
      return {digest};
    }
    const timeline=pin("1.0.0");
    const data={...(linked ? form(store,"incident") : {track:"incident",fields:examples.incident,scope:"PRIVATE_SCOPE",
      uncertainty:"review",limitations:"review",owner:"PRIVATE_OWNER",evidence:[]}),timeline,delivery:publicCopy};
    const future=pin("1.0.0","future",undefined,{...observed,at:"2099-12-01T04:30:01-03:00"});
    expect(()=>record(store,"open",{data:{...data,timeline:future}})).toThrow("Future event");
    const wrong=pin("1.0.0","other-domain","phishing-website-analysis");
    if (linked) expect(()=>record(store,"open",{data:{...data,timeline:wrong}})).toThrow("domains differ");
    const finding=pin("1.0.0","finding",undefined,observed,true);
    const mixed={...data,track:"assessment",fields:examples.assessment,timeline:wrong,
      finding:{...finding,rowId:h.caseDesk(missionId).findingSources[0]!.rowId,stage:"open",remediation:""}};
    expect(()=>record(store,"open",{data:mixed})).toThrow("domains differ");
    for (const action of ["https://example.invalid","Token ABCD","10.0.0.1","[copy](x)","User@local"])
      expect(()=>record(store,"open",{data:{...data,delivery:{...publicCopy,action}}})).toThrow();
    const wide = Array(3).fill("W".repeat(22)).join(" ");
    record(store,"open",{data:{...data,delivery:{...publicCopy,impact:wide}}});
    const desk=row();
    expect(desk.client!.markdown.split("\n").filter(line=>line.includes("WWW")).every(line=>line.length<=53)).toBe(true);
    expect(desk.client!.markdown.replace(/\n/g," ")).toContain(wide);
    expect(desk.timeline!.events.map(e=>e.id)).toEqual(["a","c","b"]);
    expect(desk.timeline!.events[2]!.utc).toBe("2026-03-01T02:30:01.000Z");
    expect(desk.timeline!.links[0]!.citations).toEqual(["/1","/0"]);
    expect(desk.timeline!.entities).toBe(3);
    expect(desk.timeline!.longIntervals).toBe(1);
    expect(store.activePackageDomains(missionId)).toEqual([]);
    const preview=previewMission(state());
    expect(preview.text).toContain("1 withheld");
    expect(preview.text).not.toContain("3 events");
    expect(desk.hold).toBe(true);
    if (linked) expect(state().results[0]!.caseHold).toBe(true);
    expect(()=>record(store,"approve",approval)).toThrow();
    expect(()=>record(store,"approve",{...approval,clientDigest:"wrong"})).toThrow();
    const edition=record(store,"approve",{...approval,clientDigest:desk.client!.digest});
    expect(edition.archive!.clientMarkdown).toBe(desk.client!.markdown);
    expect(edition.archive!.clientPdf).toContain(publicCopy.action);
    expect(edition.archive!.clientMarkdown).toContain("Signed events");
    expect(JSON.stringify(edition.archive)).not.toContain("PRIVATE");
    if (linked) expect(state().results[0]!.caseHold).toBe(false);
    const accepted=previewMission(state());
    expect(accepted.text).toContain("3 events, 2 recorded links");
    const history=missionHistory(snap(),state(),{currentRunId:"next",domainId:"cve-research-applicability",questionId:"applicability"});
    expect(history.limitations.join(" ")).toContain("3 events, 2 recorded links and 1 interval over one hour");
    expect(JSON.stringify(history)).not.toContain("PRIVATE_USER");
    expect(JSON.stringify(history)).not.toContain(publicCopy.action);
    expect(accepted.text).not.toContain("PRIVATE");
    expect(accepted.text).not.toContain(publicCopy.action);
    const handoff={digest:accepted.digest,approved:true as const};
    expect((await h.chat({missionId,conversationId:"timeline",message:"Review status",handoff})).ok).toBe(true);
    const next=pin("2.0.0");
    expect(row().stale).toBe(true);
    expect(row().timeline).toBeNull();
    expect((await h.chat({missionId,conversationId:"timeline",message:"Review status",handoff})).ok).toBe(false);
    expect(()=>record(store,"correct",{data:{...data,timeline:null}})).toThrow();
    const other=pin("1.0.0","other");
    expect(()=>record(store,"correct",{data:{...data,timeline:other}})).toThrow();
    record(store,"correct",{data:{...data,timeline:next}});
    expect(()=>record(store,"approve",{...approval,clientDigest:desk.client!.digest})).toThrow();
    const withheld=record(store,"approve",{...approval,disposition:"withhold"});
    expect(withheld.archive!.clientPdf).toBeUndefined();
    act("revoke",next.digest);
    expect(row().stale).toBe(true);
    expect(row().history[1]!.archive).toEqual(edition.archive);
  } finally {store.close();}
});
