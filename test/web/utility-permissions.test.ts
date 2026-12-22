import {expect,test} from "bun:test";
import {MonolithStore} from "../../src/monolith/index.ts";
import {McpDesk} from "../../src/mcp/desk.ts";
import {buildPolicyAndRuntime} from "../../src/cli/main.ts";
import {buildEffectiveProviderSnapshot,type ProviderProfile,type HalTransport} from "../../src/hal/index.ts";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const mission="reports";
const profile:ProviderProfile={id:"example",label:"Fixture",baseUrl:"https://provider.example.org/v1",protocol:"openai-compatible",apiKeyEnv:"EXAMPLE_KEY",model:"offline",maxRetries:0};
const request={mode:"conversation" as const,missionId:mission,runId:null,messages:[{role:"operator" as const,content:"Percent complete for 4 of 8?"}]};
const usage={prompt_tokens:12,completion_tokens:4};
function response(call?:string,args:unknown={part:4,total:8}){
  const message=call?{role:"assistant",content:null,tool_calls:[{id:"call_1",type:"function",function:{name:call,arguments:JSON.stringify(args)}}]}:{role:"assistant",content:"50 percent"};
  return {choices:[{index:0,finish_reason:call?"tool_calls":"stop",message}],usage};
}
function fixture(dbPath=":memory:"){
  const store=new MonolithStore({dbPath});
  const now=new Date().toISOString();
  for(const missionId of [mission,"other"])if(!store.getMission(missionId))
    store.createMission({missionId,title:"Synthetic report",objective:"Local review",updatedAt:now,createdAt:now});
  const options={home:"/unused",platform:"linux",env:{},runtime:"/unused",store,locked:false,roots:[]};
  let active=profile;
  const desk=new McpDesk({...options,profiles:()=>({hal:active,sal:active})});
  const view=()=>desk.tools.view(mission);
  const grant=(agent="hal",mode="remember",name="odyssey_percentage")=>{
    const item=view().rules.find(r=>r.agent===agent&&r.name===name)!;
    return desk.change({action:"permission",mission,agent,name,mode,digest:item.digest,version:item.version,confirm:true});
  };
  const bodies:any[]=[];
  const replies:unknown[]=[];
  const transport:HalTransport=async req=>{
    bodies.push(JSON.parse(req.body!));
    return {ok:true,latencyMs:1,response:{status:200,body:null,headers:{"content-type":"application/json"},textBody:JSON.stringify(replies.shift())}};
  };
  const runtime=(id=mission)=>buildPolicyAndRuntime({missionId:id,store,tools:desk.tools,sal:true,allowedFixtureRoots:[],
    selection:{mode:"provider",config:null,configPath:null,profile:active,snapshot:buildEffectiveProviderSnapshot(active),allowedProviderHosts:["provider.example.org"]},
    deps:{env:{EXAMPLE_KEY:"SECRET_KEY"},transport}});
  return {store,desk,view,grant,bodies,replies,runtime,setProfile:(p:ProviderProfile)=>{active=p;},options};
}
test("Each utility starts off, pins its schema and model, remembers by mission and role, expires session grants",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"odyssey-utilities-")),path=join(dir,"local.db");
  let s=fixture(path);
  try{
    expect(s.desk.overview().toolCount).toBe(2);
    expect(s.view().rules.every(r=>r.mode==="off")).toBe(true);
    const stale={action:"permission",mission,agent:"hal",name:"odyssey_percentage",version:0,digest:s.view().rules.find(r=>r.name==="odyssey_percentage"&&r.agent==="hal")!.digest,mode:"ask",confirm:true};
    await expect(s.desk.change({...stale,digest:"forged"})).rejects.toThrow();
    await expect(s.desk.change({...stale,url:"https://example.org"})).rejects.toThrow();
    await expect(new McpDesk({...s.options,locked:true}).change(stale)).rejects.toThrow();
    await s.grant();
    await expect(s.desk.change(stale)).rejects.toThrow();
    await s.grant("sal","session","odyssey_days_between");
    expect(s.desk.tools.view("other").rules.every(r=>r.mode==="off")).toBe(true);
    s.store.close();s=fixture(path);
    expect(s.view().rules.filter(r=>r.mode!=="off").map(r=>r.agent)).toEqual(["hal"]);
    s.setProfile({...profile,model:"changed"});
    expect(s.view().rules.some(r=>r.changed&&r.mode==="off")).toBe(true);
    await s.grant("hal","off");
    s.setProfile(profile);
    expect(s.view().rules.every(r=>r.mode==="off")).toBe(true);
  }finally{s.store.close();rmSync(dir,{recursive:true,force:true});}
});
test("HAL uses only granted local tools, reports both provider requests and streams only the final answer",async()=>{
  const s=fixture();
  try{
    expect(s.desk.overview().toolCount).toBe(2);
    await s.grant();
    s.replies.push(response("odyssey_percentage"),response());
    const output:string[]=[];
    const progress:unknown[]=[];
    const result=await s.runtime().halRuntime!.execute(request,{onDelta:t=>output.push(t),onTool:e=>progress.push(e)});
    expect(progress).toEqual(["running","completed"].map(state=>({kind:"tool",name:"odyssey_percentage",state})));
    expect(result.ok).toBe(true);
    expect(output).toEqual(["50 percent"]);
    expect(s.bodies[0].tools.map((t:any)=>t.function.name)).toEqual(["odyssey_percentage"]);
    expect(s.bodies[1].messages.at(-1)).toMatchObject({role:"tool",tool_call_id:"call_1",content:'{"percent":50}'});
    expect(result.providerUsage?.input).toBe(24);
    expect(result.providerUsage?.output).toBe(8);
    expect(result.telemetry?.requestCount).toBe(2);
    expect(s.view().events.some(e=>e.outcome==="used")).toBe(true);
    expect(JSON.stringify([s.bodies,s.view()])).not.toContain("SECRET_KEY");
    s.replies.push(response());
    await s.runtime("other").halRuntime!.execute({...request,missionId:"other"});
    expect(s.bodies[2].tools).toBeUndefined();
  }finally{s.store.close();}
});
test("SAL uses its own grant even with shared model, and returns its normal structured review",async()=>{
  const s=fixture();
  try{
    expect(s.desk.overview().toolCount).toBe(2);
    await s.grant();
    await s.grant("sal","remember","odyssey_days_between");
    const final=response();
    final.choices[0]!.message.content=JSON.stringify({message:"Reviewed",notes:["Two days"],draftClaim:null});
    s.replies.push(response("odyssey_days_between",{start:"2024-02-28",end:"2024-03-01"}),final);
    const common={domainId:"reports",domainRevision:"1",dcsVersion:"1",questionId:"one"};
    const run=s.runtime();
    const res=await run.salCritic!.review({...common,missionId:mission,runId:"review",untrustedEvidence:[],omissions:[],
      allowedCapabilities:run.supervisor.getPolicy().allowedCapabilities,
      trustedFraming:{...common,objective:"Review dates",questionDescription:"How many days?",nonGoals:[],allowedLabels:null,requiredEvidenceRoles:[],rulesSummary:[],dataBoundaryNotice:"Records"}});
    expect(res.ok).toBe(true);
    expect(s.bodies[0].tools.map((t:any)=>t.function.name)).toEqual(["odyssey_days_between"]);
    expect(s.bodies[1].messages.at(-1).content).toBe('{"days":2}');
    expect(res.output?.notes).toContain("Two days");
  }finally{s.store.close();}
});
test("Anthropic tool use consumes one bounded continuation and preserves token accounting",async()=>{
  const s=fixture();
  try{
    expect(s.desk.overview().toolCount).toBe(2);
    s.setProfile({...profile,protocol:"anthropic"});
    await s.grant();
    const meta={role:"assistant",type:"message",usage:{input_tokens:7,output_tokens:2}};
    s.replies.push({...meta,stop_reason:"tool_use",content:[{type:"tool_use",id:"toolu_1",name:"odyssey_percentage",input:{part:1,total:2}}]},
      {...meta,stop_reason:"end_turn",content:[{type:"text",text:"50%"}]});
    const progress:unknown[]=[];
    const result=await s.runtime().halRuntime!.execute(request,{onDelta:()=>{},onTool:e=>progress.push(e)});
    expect(progress.at(-1)).toEqual({kind:"tool",name:"odyssey_percentage",state:"completed"});
    expect(result.ok).toBe(true);
    expect(s.bodies[0].tools[0].input_schema.additionalProperties).toBe(false);
    expect(s.bodies[1].messages.at(-1).content[0]).toMatchObject({type:"tool_result",tool_use_id:"toolu_1",content:'{"percent":50}'});
    expect(result.providerUsage?.uncachedInput).toBe(14);
    expect(result.providerUsage?.output).toBe(4);
  }finally{s.store.close();}
});
test("Ask once is bound to the exact invocation and cancellation or revocation blocks continuation",async()=>{
  const s=fixture();
  try{
    expect(s.desk.overview().toolCount).toBe(2);
    await s.grant("hal","ask");
    const runtime=s.runtime().halRuntime!;
    for(const action of ["allow","decline","cancel","revoke"]){
      const abort=new AbortController();
      s.replies.push(response("odyssey_percentage"));
      const progress:unknown[]=[];
      const result=runtime.execute(request,{onDelta:()=>{},signal:abort.signal,onTool:e=>progress.push(e)});
      for(let i=0;i<30&&!s.desk.tools.inbox().length;i++)await new Promise<void>(r=>setTimeout(r,3));
      const pending=s.desk.tools.inbox()[0]!;
      expect(progress).toEqual([{kind:"tool",name:"odyssey_percentage",state:"approval"}]);
      expect(pending.agent).toBe("hal");
      expect(pending.args).toEqual({part:4,total:8});
      const approve={action:"decision",id:pending.id,allow:true,confirm:true};
      if(action==="allow"){s.replies.push(response());await s.desk.change(approve);}
      if(action==="decline")await s.desk.change({...approve,allow:false});
      if(action==="cancel")abort.abort();
      if(action==="revoke")await s.grant("hal","off");
      expect((await result).ok).toBe(action==="allow");
      expect(progress.at(-1)).toMatchObject({state:action==="allow"?"completed":"blocked"});
      expect(s.desk.tools.inbox()).toHaveLength(0);
      await expect(s.desk.change(approve)).rejects.toThrow();
    }
    expect(s.bodies).toHaveLength(5);
  }finally{s.store.close();}
});
test("Invalid, unapproved and repeated calls fail closed without transmitting arguments or retrying",async()=>{
  const s=fixture();
  try{
    expect(s.desk.overview().toolCount).toBe(2);
    await s.grant();
    const bad=response("odyssey_percentage");
    bad.choices[0]!.message.tool_calls!.push(bad.choices[0]!.message.tool_calls![0]!);
    for(const item of [bad,response("external"),response("odyssey_percentage",{part:1,total:0}),response("odyssey_percentage",{part:1,total:2,extra:"SECRET_ARG"})]){
      s.replies.push(item);
      expect((await s.runtime().halRuntime!.execute(request)).ok).toBe(false);
    }
    s.replies.push(response("odyssey_percentage"),response("odyssey_percentage"));
    expect((await s.runtime().halRuntime!.execute(request)).ok).toBe(false);
    expect(s.bodies).toHaveLength(6);
    expect(JSON.stringify(s.view())).not.toContain("SECRET_ARG");
  }finally{s.store.close();}
});
test("Persistent chat uses the embedded report MCP and records both requests without copying calls into history",async()=>{
  const {OdysseyHarness}=await import("../../src/harness/index.ts");
  const {createDefaultDomainRegistry}=await import("../../src/discovery/index.ts");
  const s=fixture();
  try{
    await s.grant();
    const runtime=s.runtime();
    s.replies.push(response("odyssey_percentage"),response());
    const client=new OdysseyHarness({store:s.store,registry:createDefaultDomainRegistry(),supervisor:runtime.supervisor,halRuntime:runtime.halRuntime!});
    const activity:unknown[]=[];
    const result=await client.chat({missionId:mission,message:"What percentage of the total is four out of eight?",conversationId:"report",
      onDelta:()=>{},onActivity:event=>{activity.push(event);throw Error("Closed display");}});
    expect(activity).toEqual(["running","completed"].map(state=>({kind:"tool",name:"odyssey_percentage",state})));
    expect(result.ok).toBe(true);
    expect(s.bodies).toHaveLength(2);
    const messages=s.store.listConversationMessages(mission,"report");
    expect(messages).toHaveLength(2);
    expect(JSON.stringify(messages)).not.toContain("call_1");
    expect(s.store.listAudit(mission).some(a=>a.metadata.method==="tools/call"&&a.metadata.agent==="hal")).toBe(true);
    expect(s.store.listUsage(mission).some(u=>u.telemetry?.requestCount===2)).toBe(true);
  }finally{s.store.close();}
});
test("A request allowance exhausted after calculation preserves partial usage and forbids a second transport",async()=>{
  const s=fixture();
  try{
    await s.grant();
    let remaining=1;
    const run=buildPolicyAndRuntime({missionId:mission,store:s.store,tools:s.desk.tools,allowedFixtureRoots:[],
      selection:{mode:"provider",config:null,configPath:null,profile,snapshot:buildEffectiveProviderSnapshot(profile),allowedProviderHosts:["provider.example.org"]},
      bindings:{hal:{profile,host:"provider.example.org",ready:true,reserve:()=>remaining-->0},sal:null},
      deps:{env:{EXAMPLE_KEY:"SECRET_KEY"},transport:async req=>{
        s.bodies.push(JSON.parse(req.body!));
        return {ok:true,latencyMs:1,response:{status:200,body:null,headers:{},textBody:JSON.stringify(response("odyssey_percentage"))}};
      }}});
    const r=await run.halRuntime!.execute(request);
    expect(r.ok).toBe(false);
    expect(s.bodies.length).toBe(1);
    expect(r.telemetry?.requestCount).toBe(1);
    expect(r.providerUsage?.input).toBe(12);
    expect(r.telemetry?.usagePartial).toBe(true);
  }finally{s.store.close();}
});
test("An extra-body preset cannot silently advertise or force unapproved tools",async()=>{
  const s=fixture();
  try{
    s.setProfile({...profile,extraBody:{tools:[{type:"function"}],tool_choice:"required"}});
    s.replies.push(response());
    const r=await s.runtime().halRuntime!.execute(request);
    expect(r.ok).toBe(false);
    expect(s.bodies).toHaveLength(0);
  }finally{s.store.close();}
});
test("Permission changes take effect after the response arrives and before a result leaves",async()=>{
  const s=fixture();
  try{
    await s.grant();
    s.replies.push(response("odyssey_percentage"));
    const p=s.runtime().halRuntime!.execute(request);
    await s.grant("hal","off");
    expect((await p).ok).toBe(false);
    expect(s.bodies.length).toBe(1);
    expect(s.view().events.some(e=>e.outcome==="used")).toBe(false);
  }finally{s.store.close();}
});
test("A different account or authentication binding on the same host also needs a fresh grant",async()=>{
  const s=fixture();
  try{
    await s.grant();
    s.setProfile({...profile,apiKeyEnv:"ANOTHER_PRIVATE_SLOT"});
    expect(s.view().rules.some(r=>r.changed&&r.mode==="off")).toBe(true);
    expect(JSON.stringify(s.view())).not.toContain("ANOTHER_PRIVATE_SLOT");
  }finally{s.store.close();}
});
test("A tool response cannot write echoed credentials or extraneous provider fields to telemetry",async()=>{
  const s=fixture();
  try{
    await s.grant();
    s.replies.push({...response("odyssey_percentage"),usage:{...usage,debug:"SECRET_KEY"},id:"SECRET_KEY"},response());
    const result=await s.runtime().halRuntime!.execute(request);
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result.telemetry)).not.toContain("SECRET_KEY");
    expect(result.providerUsage?.input).toBe(24);
  }finally{s.store.close();}
});
test("An embedded report session rejects a second call and impossible calendar dates",async()=>{
  const {openReportSession}=await import("../../src/mcp/report-server.ts");
  const server=openReportSession(["odyssey_days_between"]);
  const list=server.list({jsonrpc:"2.0",method:"tools/list",id:2});
  expect(list.result.tools.map(t=>t.name)).toEqual(["odyssey_days_between"]);
  let auth=0;
  const gate=async()=>{auth++;return ()=>true;};
  const call={jsonrpc:"2.0" as const,id:3,method:"tools/call" as const,params:{name:"odyssey_days_between",arguments:{start:"2025-02-29",end:"2025-03-01"}}};
  await expect(server.call(call,gate)).rejects.toThrow();
  call.params.arguments.start="2025-02-28";
  await expect(server.call(call,gate)).rejects.toThrow();
  expect(auth).toBe(0);
});
test("Credential slots on the same provider do not share remembered permissions",async()=>{
  const s=fixture();
  try{
    let id="first";
    const desk=new McpDesk({...s.options,profiles:()=>({hal:{...profile,connectionId:id},sal:null})});
    const old=desk.tools.view(mission).rules[0]!;
    await desk.change({action:"permission",agent:"hal",mission,name:old.name,mode:"remember",version:old.version,digest:old.digest,confirm:true});
    id="second";
    expect(desk.tools.view(mission).rules[0]?.changed).toBe(true);
    expect(desk.tools.available(mission)).toBe(false);
  }finally{s.store.close();}
});

test("Continuity pairs the same ordinary chat with optional report schemas enabled and disabled",async()=>{
 const s=fixture();
 try{
   for(const enabled of [false,true]){
     if(enabled){await s.grant();await s.grant("hal","session","odyssey_days_between");}
     s.replies.push(response());
     const result=await s.runtime().halRuntime!.execute(request);
     expect(result.ok).toBe(true);
     expect(result.telemetry?.requestCount).toBe(1);
   }
   expect(s.bodies).toHaveLength(2);
   expect(s.bodies[0].messages).toEqual(s.bodies[1].messages);
   expect(s.bodies[0].tools).toBeUndefined();
   expect(s.bodies[1].tools).toHaveLength(2);
   expect(s.view().events.some(e=>e.outcome==="used")).toBe(false);
 }finally{s.store.close()}
});
