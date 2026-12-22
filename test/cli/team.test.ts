import { expect,test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { generateKeyPairSync,sign } from "node:crypto";
import { canonicalJson, hashCanonicalValue } from "../../src/contracts/canonical.ts";
import { teamCommand } from "../../src/cli/team.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

test("signed team submissions enforce roles, immutable assignments, scope, cognition and current sharing",()=>{
  const dir=mkdtempSync(join(tmpdir(),"odyssey-team-"));
  try {
    const path=(n:string)=>join(dir,n);
    const file=(value:unknown)=>{writeFileSync(path("input"),JSON.stringify(value));return path("input");};
    const run=(...args:string[])=>JSON.parse(JSON.stringify(teamCommand(args)));
    const keys=generateKeyPairSync("ed25519");
    const members=["author","reviewer","recipient","auditor","curator","reviewer","recipient"].map((role,i)=>{
      const id=i<5?role:role+"b";
      return {id,role,...run("keygen",path(id))};
    });
    const missionId="records";
    const policy={tenant:"test",missionId,retainUntil:"2099-01-01T00:00:00.000Z",members,
      signers:[{id:"evidence",publicKey:keys.publicKey.export({format:"der",type:"spki"}).toString("base64")}]};
    expect(()=>run("init",path("expired"),file({...policy,retainUntil:"2000-01-01T00:00:00.000Z"}))).toThrow();
    expect(()=>run("init",path("duplicate"),file({...policy,members:[...members,{...members[0],id:"visitor"}]}))).toThrow();
    const enrolled=run("init",path("team"),file(policy));
    const other=run("init",path("other"),file(policy));
    expect(other.policy).not.toBe(enrolled.policy);
    expect(()=>new MonolithStore({dbPath:path("team/team.sqlite")})).toThrow();
    let snapshotId:string|null=null;
    const packet=(actor:string,operation:string,payload:unknown={})=>run("sign",path(actor),file({policy:enrolled.policy,actor,operation,payload,snapshotId}));
    const submit=(p:unknown)=>run("submit",path("team"),file(p));
    function send(actor:string,op:string,payload:unknown={}) {
      const result=submit(packet(actor,op,payload));
      expect(hashCanonicalValue(result.data)).toBe(result.receipt.outputDigest);
      snapshotId=result.receipt.snapshotId;
      return result.data;
    }
    const first=packet("author","queue");
    expect(()=>run("submit",path("other"),file(first))).toThrow();
    expect(()=>submit({...first,payload:{action:"changed"}})).toThrow();
    submit(first);
    expect(()=>submit(first)).toThrow();
    send("curator","queue");
    const manifest={missionId:enrolled.missionId,signer:"evidence",id:"events",version:"1.0.0",domain:"cve-research-applicability",
      interfaceVersion:"1.0.0",dependencies:[],format:"event-v1",data:JSON.stringify([
        {id:"a",at:"2025-01-01T00:00:00Z",actor:{type:"user",id:"LOCAL_ID"},subject:{type:"host",id:"h"},relation:"observed"}])};
    const envelope=JSON.stringify({manifest,signature:sign(null,Buffer.from(canonicalJson(manifest)),keys.privateKey).toString("base64")});
    expect(other.missionId).not.toBe(enrolled.missionId);
    const otherQueue=run("sign",path("curator"),file({policy:other.policy,actor:"curator",operation:"queue",payload:{}}));
    const otherSnapshot=run("submit",path("other"),file(otherQueue)).receipt.snapshotId;
    const foreign=run("sign",path("curator"),file({policy:other.policy,actor:"curator",operation:"package",
      snapshotId:otherSnapshot,payload:{action:"import",reason:"review",envelope}}));
    expect(()=>run("submit",path("other"),file(foreign))).toThrow();
    const {digest}=send("curator","package",{action:"import",reason:"review",envelope});
    for (const action of ["approve","pin"]) send("curator","package",{action,digest,reason:"accepted"});
    const data={track:"incident",fields:{incident:"logged",disposition:"open",shift:"next"},evidence:[],timeline:{digest},
      reviewer:"reviewer",owner:"recipient",scope:"OFFLINE_SCOPE",uncertainty:"limited",limitations:"review",
      delivery:{scope:"Sample only",executive:"Review complete",impact:"Limited",analysis:"Observed event",action:"Follow up",limits:"Sample only"}};
    const base={caseId:"issue",reason:"reviewed"};
    const edit={...base,action:"open",data};
    const stale=packet("author","case",edit);
    expect(()=>send("reviewer","case",edit)).toThrow();
    expect(()=>send("author","case",{...edit,actor:"reviewer"})).toThrow();
    send("author","case",edit);
    expect(()=>submit(stale)).toThrow();
    expect(send("reviewerb","queue").cases).toHaveLength(0);
    expect(()=>send("reviewerb","inspect",base)).toThrow();
    expect(send("author","context").preview.text).toContain("1 withheld");
    const preview=send("reviewer","inspect",base).row.client;
    const approve={...base,action:"approve",disposition:"retain",reviewed:true,clientDigest:preview.digest};
    expect(()=>send("author","case",approve)).toThrow();
    expect(()=>send("reviewerb","case",approve)).toThrow();
    expect(()=>send("reviewer","case",{...approve,clientDigest:"wrong"})).toThrow();
    const approval=send("reviewer","case",approve);
    const context=send("author","context").preview.text;
    expect(context).toContain("1 event, 1 recorded link");
    expect(context).not.toContain("LOCAL_ID");
    expect(context).not.toContain("Review complete");
    const share={eventId:approval.eventId,caseId:"issue",format:"clientMarkdown",reviewed:true};
    expect(()=>send("recipientb","share",share)).toThrow();
    expect(()=>send("recipient","share",{...share,format:"markdown"})).toThrow();
    const report=send("recipient","share",share);
    expect(report.content).toBe(preview.markdown);
    expect(report.content).not.toContain("OFFLINE_SCOPE");
    expect(()=>send("recipient","inspect",base)).toThrow();
    const handoff=send("recipient","case",{...base,action:"handoff"});
    const latest={...share,eventId:handoff.eventId,format:"clientPdf"};
    expect(send("recipient","share",latest).content).toContain("%PDF");
    send("curator","package",{action:"revoke",digest,reason:"correction"});
    expect(()=>send("recipient","share",latest)).toThrow();
    expect(send("reviewer","context").preview.text).toContain("1 withheld");
    const findings={...manifest,id:"findings",format:"json-v2",data:JSON.stringify(["one","two"].map(id=>({
      id,summary:"SOURCE_"+id,tool:"review",asset:"item",toolVersion:"2",severity:"low",
      observation:"detected",observedAt:"2025-01-01T00:00:00.000Z"})))};
    const signed=JSON.stringify({manifest:findings,signature:sign(null,Buffer.from(canonicalJson(findings)),keys.privateKey).toString("base64")});
    const pin=send("curator","package",{action:"import",reason:"review",envelope:signed}).digest;
    for (const action of ["approve","pin"]) send("curator","package",{action,digest:pin,reason:"accepted"});
    const selected=send("author","queue").findingSources.find((s:{summary:string})=>s.summary==="SOURCE_one");
    const findingCase={caseId:"finding",reason:"review"};
    send("author","case",{...findingCase,action:"open",data:{...data,timeline:null,track:"assurance",
      fields:{report:"filed",inventory:"item",remediation:"pending",regression:"pending"},
      finding:{digest:pin,rowId:selected.rowId,stage:"open",remediation:""}}});
    expect(()=>send("reviewerb","inspect",findingCase)).toThrow();
    expect(()=>send("recipient","inspect",findingCase)).toThrow();
    const inspected=send("reviewer","inspect",findingCase);
    expect(inspected.findingSource).toEqual(selected);
    expect(JSON.stringify(inspected)).not.toContain("SOURCE_two");
    expect(JSON.stringify(inspected.row.client)).not.toContain("SOURCE_one");
    expect(JSON.stringify(send("reviewer","context"))).not.toContain("SOURCE_one");
    const oldRequest=packet("reviewer","inspect",findingCase);
    send("curator","package",{action:"revoke",digest:pin,reason:"changed"});
    expect(()=>submit(oldRequest)).toThrow();
    expect(send("reviewer","inspect",findingCase).findingSource).toBeNull();
    const audit=send("auditor","audit");
    expect(JSON.stringify(audit)).not.toContain("LOCAL_ID");
    expect(JSON.stringify(audit)).toContain("signature");
    expect(()=>send("author","audit")).toThrow();
    const config=JSON.parse(readFileSync(path("team/policy.json"),"utf8"));
    writeFileSync(path("team/policy.json"),JSON.stringify({...config,tenant:"changed"}));
    expect(()=>send("author","context")).toThrow();
  } finally {rmSync(dir,{recursive:true,force:true});}
});
