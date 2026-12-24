import {expect,test} from "bun:test";
import {EngagementDesk} from "../../src/harness/engagement-desk.ts";
import {WorkflowProposalDesk} from "../../src/harness/workflow-proposals.ts";
import {workflowProposalRequest} from "../../src/web/workflow-proposal.ts";
import {contextOptions,resolveFixtureDirectory,type WebDeps,type WebRequest} from "../../src/web/api.ts";
import {createExtensionCatalogue} from "../../src/extensions/catalogue.ts";
import {MonolithStore} from "../../src/monolith/index.ts";
import {OdysseyHarness} from "../../src/harness/index.ts";
import {createDefaultDomainRegistry} from "../../src/discovery/index.ts";
import {OperationalTools,operationalCapabilityReport,verifyDetectionCases,publicAdvisoryPolicy} from "../../src/mcp/operational-tools.ts";
import {UtilityDesk} from "../../src/mcp/utilities.ts";
import {buildPolicyAndRuntime} from "../../src/cli/main.ts";
import {buildEffectiveProviderSnapshot,BUILTIN_PROVIDER_PROFILES,type ProviderProfile,type HalTransport} from "../../src/hal/index.ts";
import {createDefaultM0Policy,createM1ProviderPolicy,CHAT_HARNESS_STATUS_CAPABILITY,PUBLIC_ADVISORY_CAPABILITY,PUBLIC_ADVISORY_DATA_CLASS} from "../../src/chandra/policy.ts";
import {ChandraSupervisor} from "../../src/chandra/index.ts";
import {cachedAdvisories,lookupPublicAdvisory} from "../../src/knowledge/public-advisories.ts";
import {sha256Digest} from "../../src/contracts/index.ts";
import type {PythonWorker} from "../../src/execution/python-worker.ts";
import type {HalModelRequest} from "../../src/hal/types.ts";

const mission="ops-test",id="CVE-2026-1234";
const profile:ProviderProfile={id:"local-openai",label:"Local Ollama fixture",protocol:"openai-compatible",baseUrl:"http://127.0.0.1:11434/v1",apiKeyEnv:null,model:"installed",maxRetries:0};
const nvd={vulnerabilities:[{cve:{id,vulnStatus:"Analyzed",descriptions:[{lang:"en",value:"Synthetic example vulnerability"}],published:"2026-01-01",lastModified:"2026-02-01",references:[{url:"https://vendor.example/advisory"}]}}]};
function fixture(selected:ProviderProfile=profile){
  const store=new MonolithStore({dbPath:":memory:"});const now=new Date().toISOString();store.createMission({missionId:mission,title:"Generated evidence",objective:"Operational test",createdAt:now,updatedAt:now});
  const fetches:string[]=[];let remote=false;
  const fetchImpl=(async(input:unknown)=>{const url=String(input);fetches.push(url);return new Response(JSON.stringify(url.includes("/api/tags")?{models:[{name:"installed",digest:"a".repeat(64),size:7,...(remote?{remote_host:"remote.example"}:{})}]}:nvd),{status:200});}) as typeof fetch;
  const replies:unknown[]=[];const bodies:any[]=[];const classes:string[]=[];
  const transport:HalTransport=async req=>{bodies.push(JSON.parse(req.body!));classes.push(req.metadata.dataClass);return {ok:true,latencyMs:1,response:{status:200,body:null,headers:{},textBody:JSON.stringify(replies.shift())}};};
  const runtime=(operations?:OperationalTools,tools?:UtilityDesk)=>buildPolicyAndRuntime({missionId:mission,store,allowedFixtureRoots:[],...(operations?{operations}:{}),...(tools?{tools}:{}),selection:{mode:"provider",config:null,configPath:null,profile:selected,snapshot:buildEffectiveProviderSnapshot(selected),allowedProviderHosts:[new URL(selected.baseUrl).host]},deps:{transport,env:selected.apiKeyEnv?{[selected.apiKeyEnv]:"synthetic-fixture-key"}:{}}});
  function call(name:string,args:unknown){return {choices:[{index:0,finish_reason:"tool_calls",message:{role:"assistant",content:null,tool_calls:[{id:"call_1",type:"function",function:{name,arguments:JSON.stringify(args)}}]}}],usage:{prompt_tokens:12,completion_tokens:4}};}
  const reply=(content="verified")=>({choices:[{index:0,finish_reason:"stop",message:{role:"assistant",content}}],usage:{prompt_tokens:12,completion_tokens:4}});
  const chat=async(ops:OperationalTools,message:string)=>{const r=runtime(ops);return new OdysseyHarness({store,supervisor:r.supervisor,halRuntime:r.halRuntime!,registry:createDefaultDomainRegistry()}).chat({missionId:mission,message});};
  return {store,fetches,fetchImpl,bodies,classes,replies,call,reply,runtime,chat,transport,remote:()=>{remote=true;}};
}

test("normal chat runs pinned Python in the isolated worker and repairs one verified failure",async()=>{
  const s=fixture();let calls=0;
  const digest=sha256Digest("environment");
  const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true}},
    async execute(job,_,current){expect(current?.()).toBe(true);expect(sha256Digest(job.source)).toBe(job.sourceDigest);expect(job.inputs[0]?.rawContent).toBe('[1,2,3]');calls++;return {status:calls===1?"failed":"succeeded",stdout:calls===1?"":"6\n",stderr:calls===1?"NameError":"",exitCode:calls===1?1:0,durationMs:3,cleanupVerified:true};}};
  try{
    const ops=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_python",{source:"bad()",data:"[1,2,3]"}),s.call("odyssey_python",{source:"print(6)",data:"[1,2,3]"}),s.reply("6"));
    const result=await s.chat(ops,"Analyze these synthetic values.");
    expect(result.ok).toBe(true);expect(calls).toBe(2);expect(s.bodies).toHaveLength(3);
    expect(s.bodies[1].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_python","odyssey_command"]);
    expect(s.bodies[2].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_python","odyssey_command","odyssey_cve_lookup","odyssey_verify_detection"]);expect(JSON.stringify(s.bodies[2].messages.at(-1))).toContain("additional tool actions remain");
    expect(result.result?.providerUsage?.input).toBe(36);expect(result.result?.providerUsage?.output).toBe(12);
    expect(s.store.unresolvedChatPython(mission)).toEqual([]);
    expect(s.store.listAudit(mission).filter(row=>row.action==="chat.operational-result")).toHaveLength(2);
    expect(s.fetches.every(x=>x.startsWith("http://127.0.0.1:11434/api/tags"))).toBe(true);
  }finally{s.store.close();}
});

test("a shell command runs inside the worker, on its default network when qualified, and returns stdout and stderr as data",async()=>{
  const s=fixture();const jobs:Parameters<PythonWorker["execute"]>[0][]=[];let current:(() => boolean) | undefined;
  const digest=sha256Digest("environment");
  const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true,bridgeNetwork:true}},
    async execute(job,_signal,authorized){current=authorized;jobs.push(job);return jobs.length===1?{status:"failed",stdout:"301 Moved\n",stderr:"libcurl: notice\n",exitCode:22,durationMs:3,cleanupVerified:true}:{status:"succeeded",stdout:"ok\n",stderr:"",exitCode:0,durationMs:3,cleanupVerified:true};}};
  try{
    const ops=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    // A tool's stderr is where it reports: both streams return on every route, within the output limit (ADR 0093).
    // A non-zero exit is an unverified result, so the turn continues with one repair of the same tool.
    s.replies.push(s.call("odyssey_command",{command:"curl -s -o /dev/null -w '%{http_code}' http://host.docker.internal:3000/",timeoutMs:15000,maxOutputBytes:4096}),s.call("odyssey_command",{command:"printf ok"}),s.reply("The origin answers 301."));
    const result=await s.chat(ops,"Ask the target how it answers from inside the worker.");
    expect(result.ok).toBe(true);expect(jobs).toHaveLength(2);
    const job=jobs[0]!;expect(job.command).toBe("curl -s -o /dev/null -w '%{http_code}' http://host.docker.internal:3000/");expect(job.source).toBe("");expect(job.scriptDigest).toBe(sha256Digest(job.command!));
    expect(job.timeoutMs).toBe(15000);expect(job.maxOutputBytes).toBe(4096);expect(job.network).toBe("bridge");expect(current?.()).toBe(true);
    const message=JSON.parse(s.bodies[1].messages.find((m:any)=>m.role==="tool").content);
    expect(message).toMatchObject({status:"failed",exitCode:22,stdout:"301 Moved\n",stderr:"libcurl: notice\n"});
    const receipts=s.store.listAudit(mission).filter(row=>row.action==="chat.command-receipt");
    // Both receipts are recorded; rows that share a timestamp are not time-ordered, so compare as a set.
    expect(receipts.map(row => String(row.metadata.command)).sort()).toEqual(["curl -s -o /dev/null -w '%{http_code}' http://host.docker.internal:3000/", "printf ok"]);
    expect(s.store.unresolvedChatPython(mission)).toEqual([]);
    // Defaults: sixty seconds and sixteen KiB.
    expect(jobs[1]!.command).toBe("printf ok");expect(jobs[1]!.timeoutMs).toBe(60000);expect(jobs[1]!.maxOutputBytes).toBe(16384);expect(jobs[1]!.network).toBe("bridge");
    expect(String(s.bodies[2].messages.findLast((m:any)=>m.role==="tool").content)).toContain('"stdout":"ok\\n"');
  }finally{s.store.close();}
});

test("invalid operational arguments can be repaired once without dispatching the invalid request",async()=>{
  const s=fixture();try{
    const ops=new OperationalTools(s.store,{online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_verify_detection",{}),s.call("odyssey_verify_detection",{cases:[{id:"A",expected:true,observed:true}]}),s.reply());
    const result=await s.chat(ops,"Verify detection labels.");expect(result.ok).toBe(true);
    expect(s.bodies).toHaveLength(3);expect(s.store.listAudit(mission).filter(row=>row.action==="chat.operational-result")).toHaveLength(1);
    expect(s.bodies[1].messages.some((m:any)=>m.role==="tool"&&m.content.includes("invalid-arguments"))).toBe(true);
  }finally{s.store.close();}
});

test("an empty Python execution is repaired and explicit exact JSON output bypasses transcription",async()=>{
  const s=fixture();let calls=0;const digest=sha256Digest("environment");
  const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true}},
    async execute(){calls++;return {status:"succeeded",stdout:calls===1?"":'{"sum":6}\n',stderr:"",exitCode:0,durationMs:3,cleanupVerified:true};}};
  try{
    const ops=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_python",{source:"def result(): return 6",data:"[1,2,3]"}),s.call("odyssey_python",{source:"print(result())",data:"[1,2,3]"}));
    const result=await s.chat(ops,'Use Python. Return only JSON object using the actual Python output exactly: {"sum":number}.');
    expect(result.ok).toBe(true);expect(result.assistantMessage?.content).toBe('{"sum":6}');expect(calls).toBe(2);expect(s.bodies).toHaveLength(2);
    expect(result.result?.providerUsage?.input).toBe(24);expect(result.result?.ok&&result.result.output.notes[0]).toContain("Exact isolated Python output");
  }finally{s.store.close();}
});

test("explicit exact JSON Python asks the local model for a constrained source proposal",async()=>{
  const s=fixture();let calls=0;const digest=sha256Digest("environment");
  const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true}},
    async execute(job){calls++;expect(job.source).toContain("_od_entry(_od_data)");return {status:"succeeded",stdout:'{"sum":6}\n',stderr:"",exitCode:0,durationMs:3,cleanupVerified:true};}};
  try{
    const ops=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.reply(JSON.stringify({source:"def analyze(data): return {'sum': 6}",data:"[1,2,3]"})));
    const result=await s.chat(ops,'Use isolated Python. Return only JSON object using the actual Python output exactly: {"sum":number}.');
    expect(result.ok).toBe(true);expect(result.assistantMessage?.content).toBe('{"sum":6}');expect(calls).toBe(1);expect(s.bodies).toHaveLength(1);
    expect(s.bodies[0].response_format.json_schema.name).toBe("odyssey_python_proposal");expect(s.bodies[0].tools).toBeUndefined();
  }finally{s.store.close();}
});

test("exhausting approved Python repair attempts stops without a generated conclusion",async()=>{
  const s=fixture();let calls=0;const digest=sha256Digest("environment");
  const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true}},
    async execute(){calls++;return {status:"failed",stdout:"",stderr:"no result",exitCode:1,durationMs:3,cleanupVerified:true};}};
  try{
    const ops=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    s.replies.push(
      s.call("odyssey_python",{source:"bad 1",data:"[]"}),
      s.call("odyssey_python",{source:"bad 2",data:"[]"}),
      s.call("odyssey_python",{source:"bad 3",data:"[]"}),
      s.call("odyssey_python",{source:"bad 4",data:"[]"}),
      s.reply("fabricated answer"),
    );
    const result=await s.chat(ops,"Run Python analysis.");
    expect(result.ok).toBe(false);expect(result.assistantMessage).toBeNull();expect(calls).toBe(4);expect(s.bodies).toHaveLength(4);expect(s.replies).toHaveLength(1);
  }finally{s.store.close();}
});

test("Python ModuleNotFoundError and timeout allow multi-step repair via odyssey_command without leaking raw stderr",async()=>{
  const s=fixture(glm);const seen:string[]=[];
  const worker:PythonWorker={qualification,async execute(job){
    if(job.command){
      seen.push("cmd:"+job.command);
      return {status:"succeeded",stdout:"Successfully installed pyjwt\n",stderr:"",exitCode:0,durationMs:12,cleanupVerified:true};
    }
    seen.push("py:"+seen.length);
    if(seen.length===1){
      return {status:"failed",stdout:"PRIVATE-RAW-OUT",stderr:'Traceback (most recent call last):\n  File "<odyssey-analysis>", line 3, in <module>\nModuleNotFoundError: No module named \'jwt\' SECRET-DIAG\n',exitCode:1,durationMs:4,cleanupVerified:true};
    }
    if(seen.length===2){
      return {status:"timed-out",stdout:"",stderr:"timeout detail PRIVATE-TIMEOUT",exitCode:null,durationMs:60000,cleanupVerified:true};
    }
    return {status:"succeeded",stdout:'{"ok":true}\n',stderr:"",exitCode:0,durationMs:5,cleanupVerified:true};
  }};
  try{
    const ops=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    // 1) Python hits ModuleNotFoundError -> gets safe missingModule + errorLine + companion odyssey_command
    // 2) Python hits timed-out -> retries with larger timeoutMs
    // 3) Model installs package via odyssey_command, then runs fixed odyssey_python -> succeeds
    s.replies.push(
      s.call("odyssey_python",{source:"import jwt\nprint(1)",data:"{}"}),
      s.call("odyssey_python",{source:"import time\ntime.sleep(99)",data:"{}"}),
      nativeBatch(s,[
        {name:"odyssey_command",args:{command:"pip install --target /odyssey-tools/py pyjwt"}},
        {name:"odyssey_python",args:{source:"def analyze(d): return {'ok':True}",data:"{}",timeoutMs:120000}},
      ]),
      s.reply("Fixed missing module and completed cleanly."),
    );
    const result=await s.chat(ops,"Run a Python JWT check on this data.");
    expect(result.ok).toBe(true);
    expect(result.assistantMessage?.content).toBe("Fixed missing module and completed cleanly.");
    expect(seen).toEqual(["py:0","py:1","cmd:pip install --target /odyssey-tools/py pyjwt","py:3"]);
    const rawSent=JSON.stringify(s.bodies);
    expect(rawSent).not.toContain("PRIVATE-RAW-OUT");
    expect(rawSent).not.toContain("SECRET-DIAG");
    expect(rawSent).not.toContain("PRIVATE-TIMEOUT");
    const firstToolMsg=JSON.parse(s.bodies[1].messages.find((m:any)=>m.role==="tool").content);
    expect(firstToolMsg).toMatchObject({status:"failed",errorType:"ModuleNotFoundError",missingModule:"jwt",errorLine:3});
    expect(firstToolMsg.message).toContain("pip install --target /odyssey-tools/py jwt");
    expect(s.bodies[1].tools.map((t:any)=>t.function.name)).toEqual(["odyssey_python","odyssey_command"]);
    const secondToolMsg=JSON.parse(s.bodies[2].messages.filter((m:any)=>m.role==="tool")[1].content);
    expect(secondToolMsg).toMatchObject({status:"timed-out",errorType:"TimeoutError"});
    expect(secondToolMsg.message).toContain("timeoutMs");
  }finally{s.store.close();}
});

test("online advisor sends only exact public CVE IDs; offline chat reuses pinned records",async()=>{
  const s=fixture();try{
    const online=new OperationalTools(s.store,{online:true,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_cve_lookup",{id,source:"nvd"}),s.reply());
    expect((await s.chat(online,`Look up ${id}.`)).ok).toBe(true);
    expect(s.fetches.filter(x=>x.startsWith("https:"))).toEqual([`https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=${id}`]);
    const cached=cachedAdvisories(s.store,id);expect(cached[0]?.digest).toBe(sha256Digest(JSON.stringify(nvd)));
    const offline=new OperationalTools(s.store,{online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_cve_lookup",{id,source:"nvd"}),s.reply());
    expect((await s.chat(offline,`Cached ${id}?`)).ok).toBe(true);
    expect(s.fetches.filter(x=>x.startsWith("https:"))).toHaveLength(1);
    const other="CVE-2026-9999";s.replies.push(s.call("odyssey_cve_lookup",{id:other,source:"nvd"}),s.reply());
    expect((await s.chat(online,"Review public advisory evidence.")).ok).toBe(true);
    expect(s.fetches.filter(x=>x.startsWith("https:"))).toHaveLength(1);
  }finally{s.store.close();}
});

test("public advisory egress is fixed and denied offline or for arbitrary paths and data",async()=>{
  const s=fixture();try{
    const base=createDefaultM0Policy({missionId:mission,allowedFixtureRoots:[]});
    const offline=new ChandraSupervisor(base);
    const result=await lookupPublicAdvisory({store:s.store,supervisor:offline,missionId:mission,id,source:"nvd",online:true,fetchImpl:s.fetchImpl});
    expect(result.status).toBe("unavailable");expect(s.fetches).toEqual([]);
    const online=new ChandraSupervisor({...base,allowedCapabilities:[...base.allowedCapabilities,PUBLIC_ADVISORY_CAPABILITY],publicAdvisoryEgress:publicAdvisoryPolicy});
    for(const endpoint of ["https://example.org/",`https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=${id}&target=private`,`https://api.osv.dev/v1/vulns/${id}#fragment`]){
      expect(online.authorizeProviderEgress({missionId:mission,runId:null,endpoint,dataClass:PUBLIC_ADVISORY_DATA_CLASS,model:"public-advisory",capability:PUBLIC_ADVISORY_CAPABILITY,now:new Date().toISOString()}).allowed).toBe(false);
    }
    expect(s.fetches).toEqual([]);
  }finally{s.store.close();}
});

test("session permission is mission-pinned, permits bounded local detection checks and refuses Ollama remote-model indirection",async()=>{
  const s=fixture();try{
    const ops=new OperationalTools(s.store,{online:false,fetchImpl:s.fetchImpl});
    const desk=new UtilityDesk(s.store,false,()=>({hal:profile,sal:null}),ops);
    const rule=desk.view(mission).rules.find(x=>x.name==="odyssey_verify_detection")!;
    expect(rule.mode).toBe("off");
    desk.change({action:"permission",confirm:true,mission,agent:"hal",name:rule.name,digest:rule.digest,version:rule.version,mode:"session"});
    const runtime=s.runtime(undefined,desk);const cases=[{id:"p",expected:true,observed:true},{id:"fp",expected:false,observed:true},{id:"fn",expected:true,observed:false}];
    s.replies.push(s.call("odyssey_verify_detection",{cases}),s.reply());
    const harness=new OdysseyHarness({store:s.store,supervisor:runtime.supervisor,halRuntime:runtime.halRuntime!,registry:createDefaultDomainRegistry()});
    expect((await harness.chat({missionId:mission,message:"Check the supplied labels."})).ok).toBe(true);
    expect(verifyDetectionCases(cases)).toMatchObject({truePositive:1,falsePositive:1,falseNegative:1,precision:0.5,recall:0.5,falsePositives:["fp"],falseNegatives:["fn"]});
    expect(()=>verifyDetectionCases([cases[0],cases[0]])).toThrow();
    expect(new UtilityDesk(s.store,false,()=>({hal:profile,sal:null}),ops).view(mission).rules.find(x=>x.name===rule.name)?.mode).toBe("off");
    s.remote();const before=s.bodies.length;
    expect((await s.chat(ops,"Check detection evidence.")).ok).toBe(false);expect(s.bodies).toHaveLength(before);
  }finally{s.store.close();}
});

test("capability questions are answered by current scoped configuration without model tokens",async()=>{
  const s=fixture();try{
    const ops=new OperationalTools(s.store,{online:true,defaultAsk:true,fetchImpl:s.fetchImpl});
    const desk=new UtilityDesk(s.store,false,()=>({hal:profile,sal:null}),ops);
    const r=s.runtime(undefined,desk);
    const harness=new OdysseyHarness({store:s.store,supervisor:r.supervisor,halRuntime:r.halRuntime!,operationalStatus:r.operationalStatus,registry:createDefaultDomainRegistry()});
    const reply=await harness.chat({missionId:mission,message:"What are your hard limitations?"});
    expect(reply.ok).toBe(true);
    expect(reply.assistantMessage?.attribution?.adapterId).toBe("odyssey:capability-status");
    expect(reply.assistantMessage?.content).toContain("Isolated Python: Unavailable in this launch");
    expect(reply.assistantMessage?.content).toContain("Available after per-call approval");
    expect(reply.assistantMessage?.content).toContain("Live exact-ID NVD/OSV lookup enabled");
    expect(s.bodies).toHaveLength(0);expect(s.fetches).toHaveLength(0);
    const rule=desk.view(mission).rules.find(x=>x.name==="odyssey_cve_lookup")!;
    expect(rule.mode).toBe("ask");
    desk.change({action:"permission",confirm:true,mission,agent:"hal",name:rule.name,digest:rule.digest,version:rule.version,mode:"off"});
    const second=await harness.chat({missionId:mission,message:"/capabilities"});
    expect(second.assistantMessage?.content).toContain("Public CVE intelligence: Permission off");
    expect(s.bodies).toHaveLength(0);
    s.replies.push(s.reply("ordinary chat"));
    expect((await harness.chat({missionId:mission,message:"Hello there"})).ok).toBe(true);
    expect(s.bodies[0].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_advisory_search","odyssey_verify_detection"]);
  }finally{s.store.close();}
});

test("worker binary diagnostics are informational and grant no network capability",()=>{
  const s=fixture();try{
    const digest=sha256Digest("worker-environment");
    const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true},toolInventory:{curlVersion:"8.14.1",tools:{curl:"8.14.1"}}},async execute(){throw Error("a status query cannot execute tools");}};
    const ops=new OperationalTools(s.store,{worker,online:false});
    const report=operationalCapabilityReport(profile,ops,()=>"ask");
    expect(report).toContain("curl 8.14.1 verified in the isolated image");
    expect(report).toContain("Offline-job isolation is verified");
    expect(report).toContain("Direct network for chat Python and shell commands is unavailable on this worker");
    expect(ops.definitions().some(tool=>tool.name==="curl")).toBe(false);
  }finally{s.store.close();}
});

test("a Docker availability follow-up exposes read-only runtime status without granting tool execution",async()=>{
  const s=fixture(glm);try{
    const digest=sha256Digest("worker-environment");
    const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true}},async execute(){throw Error("Status must not execute a worker job");}};
    const ops=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_harness_status",{topic:"tools"}),s.reply("The isolated worker is configured."));
    expect((await s.chat(ops,"Try again now, Docker should be online.")).ok).toBe(true);
    expect(s.bodies[0].tools.map((tool:any)=>tool.function.name)).toEqual(["odyssey_harness_status","odyssey_python","odyssey_command","odyssey_cve_lookup","odyssey_verify_detection"]);
    const response=JSON.parse(s.bodies[1].messages.find((message:any)=>message.role==="tool").content);
    expect(response.dockerWorker).toEqual({qualified:true,networkIsolationVerified:true});
    expect(response.liveAssessment).toContain("Operator-started field survey");
    expect(s.fetches).toEqual([]);
  }finally{s.store.close();}
});

test("new workstation local tools wait for explicit per-call permission",async()=>{
  const s=fixture();try{
    const ops=new OperationalTools(s.store,{online:false,defaultAsk:true,fetchImpl:s.fetchImpl});
    const desk=new UtilityDesk(s.store,false,()=>({hal:profile,sal:null}),ops);
    const r=s.runtime(undefined,desk);
    const harness=new OdysseyHarness({store:s.store,supervisor:r.supervisor,halRuntime:r.halRuntime!,operationalStatus:r.operationalStatus,registry:createDefaultDomainRegistry()});
    s.replies.push(s.call("odyssey_verify_detection",{cases:[{id:"A",expected:true,observed:true}]}),s.reply());
    const chat=harness.chat({missionId:mission,message:"Verify detection labels."});
    for(let i=0;i<100&&!desk.inbox().length;i++)await new Promise<void>(resolve=>setTimeout(()=>resolve(),5));
    const pending=desk.inbox()[0];
    expect(pending?.name).toBe("odyssey_verify_detection");
    expect(s.store.listAudit(mission).filter(row=>row.action==="chat.operational-result")).toHaveLength(0);
    desk.change({action:"decision",confirm:true,id:pending!.id,allow:true});
    expect((await chat).ok).toBe(true);
    expect(s.store.listAudit(mission).filter(row=>row.action==="chat.operational-result")).toHaveLength(1);
  }finally{s.store.close();}
});

test("isolated Python on a qualified worker is granted for the session; the panel can restore the per-call question",async()=>{
  const s=fixture();let calls=0;const environment=sha256Digest("environment");
  const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:environment,runtimeDigest:environment,environmentDigest:environment,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true}},
    async execute(){calls++;return {status:"succeeded",stdout:"6\n",stderr:"",exitCode:0,durationMs:3,cleanupVerified:true};}};
  try{
    const ops=new OperationalTools(s.store,{worker,online:false,defaultAsk:true,fetchImpl:s.fetchImpl});
    const desk=new UtilityDesk(s.store,false,()=>({hal:profile,sal:null}),ops);
    const rule=desk.view(mission).rules.find(x=>x.name==="odyssey_python")!;
    expect(rule.mode).toBe("session");
    // Tools that leave the machine or change records still ask.
    expect(desk.view(mission).rules.find(x=>x.name==="odyssey_verify_detection")!.mode).toBe("ask");
    const r=s.runtime(undefined,desk);
    const harness=new OdysseyHarness({store:s.store,supervisor:r.supervisor,halRuntime:r.halRuntime!,operationalStatus:r.operationalStatus,registry:createDefaultDomainRegistry()});
    s.replies.push(s.call("odyssey_python",{source:"print(6)",data:"[1,2,3]"}),s.reply("6"));
    expect((await harness.chat({missionId:mission,message:"Use Python to sum [1,2,3]."})).ok).toBe(true);
    expect(calls).toBe(1);expect(s.store.listAudit(mission).filter(row=>row.action==="chat.python-receipt")).toHaveLength(1);
    // Nothing waited for the operator.
    expect(desk.inbox()).toEqual([]);
    // The panel can restore the question.
    desk.change({action:"permission",confirm:true,mission,agent:"hal",name:rule.name,digest:rule.digest,version:rule.version,mode:"ask"});
    expect(desk.view(mission).rules.find(x=>x.name==="odyssey_python")!.mode).toBe("ask");
  }finally{s.store.close();}
});

const glm=BUILTIN_PROVIDER_PROFILES["zai-coding"]!;
const digest=sha256Digest("remote-model-worker-fixture");
const qualification:PythonWorker["qualification"]={schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true,noHostFiles:true}};

test("GLM native tool calls run local Python, minimize failure output and permit a single repair",async()=>{
  const s=fixture(glm);let calls=0;
  const worker:PythonWorker={qualification,async execute(job,_,current){
    expect(current?.()).toBe(true);expect(job.inputs[0]?.rawContent).toBe("[1,2,3]");expect(job.timeoutMs).toBe(60000);expect(job.maxOutputBytes).toBe(32768);
    expect(job.source).toContain("'/odyssey-tools/py' not in _od_sys.path");
    expect(sha256Digest(job.source)).toBe(job.sourceDigest);calls++;
    return {status:calls===1?"failed":"succeeded",stdout:calls===1?"PRIVATE-GUEST-FAILURE":"6\n",stderr:calls===1?"NameError: GUEST-DIAGNOSTIC":"",exitCode:calls===1?1:0,durationMs:3,cleanupVerified:true};
  }};
  try{
    const ops=new OperationalTools(s.store,{worker,online:true,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_python",{source:"bad()",data:"[1,2,3]"}),s.call("odyssey_python",{source:"def analyze(data): return 6",data:"[1,2,3]"}),s.reply("6"));
    const result=await s.chat(ops,"Run Python to sum [1,2,3].");
    expect(result.ok).toBe(true);expect(calls).toBe(2);expect(s.bodies).toHaveLength(3);
    expect(s.fetches).toEqual([]);expect(s.classes).toEqual(["operator-conversation","operator-tool-result","operator-tool-result"]);
    expect(s.bodies[0].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_python","odyssey_command","odyssey_cve_lookup","odyssey_advisory_search","odyssey_verify_detection"]);
    expect(s.bodies.every(b=>b.thinking.clear_thinking===true)).toBe(true);
    expect(s.bodies[2].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_python","odyssey_command","odyssey_cve_lookup","odyssey_advisory_search","odyssey_verify_detection"]);
    expect(JSON.stringify(s.bodies)).not.toContain("GUEST-DIAGNOSTIC");expect(JSON.stringify(s.bodies)).not.toContain("PRIVATE-GUEST-FAILURE");
    const data=s.bodies[2].messages.filter((m:any)=>m.role==="tool").map((m:any)=>JSON.parse(m.content));
    expect(data[0]).toMatchObject({status:"failed",errorType:"NameError"});expect(data[1]).toMatchObject({status:"succeeded",stdout:"6\n"});
    expect(data[1].environmentDigest).toBeUndefined();expect(s.store.listAudit(mission).filter(row=>row.action==="chat.python-receipt")).toHaveLength(2);
    expect(result.result?.providerUsage?.input).toBe(36);expect(result.result?.providerUsage?.output).toBe(12);
  }finally{s.store.close();}
});

test("GLM exact verified Python JSON is delivered locally with one model request",async()=>{
  const s=fixture(glm);
  const worker:PythonWorker={qualification,async execute(){return {status:"succeeded",stdout:'{"sum":6}\n',stderr:"",exitCode:0,durationMs:3,cleanupVerified:true};}};
  try{
    const ops=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_python",{source:"def analyze(data): return {'sum': 6}",data:"[1,2,3]"}));
    const result=await s.chat(ops,'Run Python. Return only JSON object using the actual Python output exactly: {"sum":number}.');
    expect(result.ok).toBe(true);expect(result.assistantMessage?.content).toBe('{"sum":6}');expect(s.bodies).toHaveLength(1);expect(s.fetches).toEqual([]);
    expect(result.result?.providerUsage?.input).toBe(12);
  }finally{s.store.close();}
});

test("GLM may retrieve a named public CVE online and reuse the offline cache",async()=>{
  const s=fixture(glm);try{
    const worker:PythonWorker={qualification,async execute(){throw Error("Python must not run for a CVE lookup");}};
    const online=new OperationalTools(s.store,{worker,online:true,fetchImpl:s.fetchImpl});
    const offline=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_cve_lookup",{id,source:"nvd"}),s.reply(),s.call("odyssey_cve_lookup",{id,source:"nvd"}),s.reply());
    expect((await s.chat(online,`Analyze ${id} with public advisory intelligence.`)).ok).toBe(true);
    expect((await s.chat(offline,`Cached ${id}?`)).ok).toBe(true);
    expect(s.fetches).toEqual([`https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=${id}`]);
    expect(s.bodies[0].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_python","odyssey_command","odyssey_cve_lookup","odyssey_advisory_search","odyssey_verify_detection"]);expect(s.bodies[0].reasoning_effort).toBeUndefined();expect(s.bodies[1].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_python","odyssey_command","odyssey_cve_lookup","odyssey_advisory_search","odyssey_verify_detection"]);
    expect(JSON.parse(s.bodies[3].messages.find((m:any)=>m.role==="tool").content).status).toBe("cached");
    // Normal reasoning stays on while Python is offered; deterministic lookups alone run low.
    const lookup=new OperationalTools(s.store,{online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_cve_lookup",{id,source:"nvd"}),s.reply());
    expect((await s.chat(lookup,`Cached ${id}?`)).ok).toBe(true);
    expect(s.bodies[4].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_cve_lookup","odyssey_verify_detection"]);expect(s.bodies[4].reasoning_effort).toBe("low");
  }finally{s.store.close();}
});

test("an advisory search sends only the name it was given, through the fixed public endpoints, and returns public records",async()=>{
  const s=fixture();try{
    const online=new OperationalTools(s.store,{online:true,fetchImpl:s.fetchImpl});
    const offline=new OperationalTools(s.store,{online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_advisory_search",{kind:"keyword",query:"juice shop"}),s.reply());
    expect((await s.chat(online,"Any public advisories for juice shop?")).ok).toBe(true);
    // The operator's wording is not a gate: the tool grant is, and the request is the one fixed search URL.
    const sent=()=>s.fetches.filter(url=>url.startsWith("https://"));
    expect(sent()).toEqual(["https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=juice%20shop&resultsPerPage=20"]);
    const tool=JSON.parse(s.bodies[1].messages.find((m:any)=>m.role==="tool").content);
    expect(tool).toMatchObject({kind:"keyword",total:1,truncated:false});expect(tool.results[0].id).toBe(id);
    expect(s.bodies[0].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_cve_lookup","odyssey_advisory_search","odyssey_verify_detection"]);
    s.replies.push(s.call("odyssey_advisory_search",{kind:"product",query:"lodash",ecosystem:"npm"}),s.reply());
    expect((await s.chat(online,"Any advisories for lodash on npm?")).ok).toBe(true);
    expect(sent()[1]).toBe("https://api.osv.dev/v1/query");
    expect(sent()).toHaveLength(2);
    // Offline the tool is not offered at all.
    s.replies.push(s.reply("none"));
    expect((await s.chat(offline,"Any advisories?")).ok).toBe(true);
    expect(s.bodies.at(-1)!.tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_cve_lookup","odyssey_verify_detection"]);
  }finally{s.store.close();}
});

test("remote permission grants pin the exact destination and block changed routes",async()=>{
  const s=fixture(glm);let selected=glm;
  try{
    const ops=new OperationalTools(s.store,{online:false,defaultAsk:true,fetchImpl:s.fetchImpl});
    const desk=new UtilityDesk(s.store,false,()=>({hal:selected,sal:null}),ops);
    const rule=desk.view(mission).rules.find(x=>x.name==="odyssey_verify_detection")!;
    expect(rule.mode).toBe("ask");desk.change({action:"permission",confirm:true,mission,agent:"hal",name:rule.name,digest:rule.digest,version:rule.version,mode:"session"});
    const runtime=s.runtime(undefined,desk);const harness=new OdysseyHarness({store:s.store,supervisor:runtime.supervisor,halRuntime:runtime.halRuntime!,operationalStatus:runtime.operationalStatus,registry:createDefaultDomainRegistry()});
    s.replies.push(s.call("odyssey_verify_detection",{cases:[{id:"A",expected:true,observed:true}]}),s.reply());
    expect((await harness.chat({missionId:mission,message:"Verify detection labels."})).ok).toBe(true);
    expect(s.fetches).toEqual([]);expect(s.bodies[0].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_cve_lookup","odyssey_verify_detection"]);
    expect(s.bodies[1].tools.map((x:any)=>x.function.name)).toEqual(["odyssey_harness_status","odyssey_cve_lookup","odyssey_verify_detection"]);
    selected={...glm,model:"glm-5.3"};expect(desk.operationalMode(mission,rule.name)).toBe("off");
    s.replies.push(s.reply());expect((await harness.chat({missionId:mission,message:"Verify detection labels."})).ok).toBe(true);
    expect(s.bodies[2].tools).toBeUndefined();
  }finally{s.store.close();}
});

test("Anthropic-compatible GLM receives bounded tool results through native tool blocks",async()=>{
  const s=fixture(BUILTIN_PROVIDER_PROFILES["zai-coding-anthropic"]!);try{
    const ops=new OperationalTools(s.store,{online:false,fetchImpl:s.fetchImpl});
    s.replies.push({role:"assistant",stop_reason:"tool_use",content:[{type:"thinking",thinking:"Checking labels first."},{type:"tool_use",id:"tool_1",name:"odyssey_verify_detection",input:{cases:[{id:"A",expected:true,observed:false}]}}],usage:{input_tokens:12,output_tokens:4}},{role:"assistant",stop_reason:"end_turn",content:[{type:"text",text:"Missed A."}],usage:{input_tokens:18,output_tokens:5}});
    const result=await s.chat(ops,"Verify detection labels.");expect(result.ok).toBe(true);
    expect(s.bodies[0].tools.map((t:any)=>t.name)).toEqual(["odyssey_harness_status","odyssey_cve_lookup","odyssey_verify_detection"]);expect(s.bodies[1].messages.find((m:any)=>m.role==="user"&&Array.isArray(m.content)).content[0].type).toBe("tool_result");
    expect(JSON.parse(s.bodies[1].messages.find((m:any)=>m.role==="user"&&Array.isArray(m.content)).content[0].content).falseNegatives).toEqual(["A"]);
    expect(s.classes).toEqual(["operator-conversation","operator-tool-result"]);expect(s.fetches).toEqual([]);
  }finally{s.store.close();}
});

test("remote tool continuations have a distinct egress class and remain standalone",async()=>{
  const s=fixture(glm);try{
    const base=createM1ProviderPolicy({missionId:mission,allowedFixtureRoots:[],allowedProviderHosts:["api.z.ai"],allowedDataClasses:["operator-conversation","operator-tool-result"]});
    const supervisor=new ChandraSupervisor(base);
    const request={missionId:mission,endpoint:glm.baseUrl+"/chat/completions",model:glm.model,now:new Date().toISOString(),dataClass:"operator-tool-result" as const};
    expect(supervisor.authorizeProviderEgress({...request,runId:null}).allowed).toBe(true);
    expect(supervisor.authorizeProviderEgress({...request,runId:"linked-run"}).allowed).toBe(false);
    expect(supervisor.authorizeProviderEgress({...request,runId:null,dataClass:"derived-target-evidence"}).allowed).toBe(false);
    expect(new ChandraSupervisor(createM1ProviderPolicy({missionId:mission,allowedFixtureRoots:[],allowedProviderHosts:["api.z.ai"]})).authorizeProviderEgress({...request,runId:null}).allowed).toBe(false);
    const ops=new OperationalTools(s.store,{online:true,fetchImpl:s.fetchImpl});
    const runtime=s.runtime(ops);const harness=new OdysseyHarness({store:s.store,supervisor:runtime.supervisor,halRuntime:runtime.halRuntime!,registry:createDefaultDomainRegistry()});
    s.replies.push(s.reply());
    await harness.chat({missionId:mission,message:`Analyze ${id} with CVE lookup.`,inlineRecords:[{id:"R1",title:"Scoped record",content:"Synthetic observation only."}]});
    expect(s.bodies).toHaveLength(1);expect(s.bodies[0].tools).toBeUndefined();expect(s.fetches).toEqual([]);
  }finally{s.store.close();}
});

function nativeBatch(s:ReturnType<typeof fixture>,tools:readonly {name:string;args:unknown}[]){
  const first=s.call(tools[0]!.name,tools[0]!.args);
  first.choices[0]!.message.tool_calls=tools.map((tool,index)=>({id:`call_${index+1}`,type:"function",function:{name:tool.name,arguments:JSON.stringify(tool.args)}}));
  return first;
}

test("exploration serializes native GLM batches and permits another distinct tool before finalizing",async()=>{
  const s=fixture(glm);let calls=0;
  const worker:PythonWorker={qualification,async execute(job,_,current){
    calls++;expect(current?.()).toBe(true);expect(job.source).toContain("_od_sys.stdin=_od_io.StringIO(_od_data)");expect(job.timeoutMs).toBe(15000);expect(job.maxOutputBytes).toBe(4096);
    return {status:"succeeded",stdout:'{"sum":6}\n',stderr:"",exitCode:0,durationMs:3,cleanupVerified:true};
  }};
  try{
    const ops=new OperationalTools(s.store,{worker,online:true,maxSteps:3,fetchImpl:s.fetchImpl});
    s.replies.push(nativeBatch(s,[{name:"odyssey_python",args:{source:"import json,sys; print(json.dumps({'sum':sum(json.load(sys.stdin))}))",data:"[1,2,3]",entrypoint:"script",timeoutMs:15000,maxOutputBytes:4096}},{name:"odyssey_verify_detection",args:{cases:[{id:"A",expected:true,observed:false}]}}]),s.call("odyssey_cve_lookup",{id,source:"nvd"}),s.reply("Three tool results."));
    const result=await s.chat(ops,"/explore Investigate these synthetic cases using the tools.");
    expect(result.ok).toBe(true);expect(calls).toBe(1);expect(s.fetches).toEqual([`https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=${id}`]);
    expect(s.bodies[0].tools).toHaveLength(6);expect(s.bodies[1].tools).toHaveLength(6);expect(s.bodies[2].tools).toBeUndefined();
    expect(s.bodies[1].messages.filter((m:any)=>m.role==="tool")).toHaveLength(2);
    expect(s.store.listAudit(mission).filter(row=>row.action==="chat.operational-result")).toHaveLength(3);
    expect(result.result?.providerUsage?.input).toBe(36);
  }finally{s.store.close();}
});

test("over-budget native batches are rejected before any action runs",async()=>{
  const s=fixture(glm);try{
    const ops=new OperationalTools(s.store,{online:true,maxSteps:1,fetchImpl:s.fetchImpl});
    s.replies.push(nativeBatch(s,[{name:"odyssey_cve_lookup",args:{id,source:"nvd"}},{name:"odyssey_verify_detection",args:{cases:[{id:"A",expected:true,observed:true}]}}]));
    expect((await s.chat(ops,"/explore Public CVE and detection cases.")).ok).toBe(false);
    expect(s.fetches).toEqual([]);expect(s.store.listAudit(mission).filter(row=>row.action==="chat.operational-result")).toHaveLength(0);
  }finally{s.store.close();}
});

test("a model cannot abandon required repair and publish a fabricated conclusion",async()=>{
  const s=fixture(glm);let calls=0;
  const worker:PythonWorker={qualification,async execute(){calls++;return {status:"failed",stdout:"",stderr:"NameError: example",exitCode:1,durationMs:2,cleanupVerified:true};}};
  try{
    const ops=new OperationalTools(s.store,{worker,online:false,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_python",{source:"bad()",data:"[]"}),s.reply("It succeeded."));
    const outcome=await s.chat(ops,"Run Python on this case.");expect(outcome.ok).toBe(false);expect(outcome.assistantMessage).toBeNull();expect(calls).toBe(1);
  }finally{s.store.close();}
});

test("operator-requested public CVE research may look up a model-suggested exact ID",async()=>{
  const s=fixture(glm);try{
    const ops=new OperationalTools(s.store,{online:true,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_cve_lookup",{id,source:"nvd"}),s.reply());
    expect((await s.chat(ops,"Research public CVEs for the example component.")).ok).toBe(true);
    expect(s.fetches).toEqual([`https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=${id}`]);
  }finally{s.store.close();}
});

test("exploratory permission revocation interrupts subsequent calls in a native batch",async()=>{
  const s=fixture(glm);try{
    const ops=new OperationalTools(s.store,{online:true,defaultAsk:true,fetchImpl:s.fetchImpl});
    const desk=new UtilityDesk(s.store,false,()=>({hal:glm,sal:null}),ops);
    const runtime=s.runtime(undefined,desk);
    const harness=new OdysseyHarness({store:s.store,supervisor:runtime.supervisor,halRuntime:runtime.halRuntime!,registry:createDefaultDomainRegistry()});
    s.replies.push(nativeBatch(s,[{name:"odyssey_verify_detection",args:{cases:[{id:"A",expected:true,observed:true}]}},{name:"odyssey_cve_lookup",args:{id,source:"nvd"}}]));
    const chat=harness.chat({missionId:mission,message:"/explore Compare detection and public CVE evidence."});
    for(let i=0;i<100&&!desk.inbox().length;i++)await new Promise<void>(resolve=>setTimeout(()=>resolve(),5));
    const first=desk.inbox()[0]!;expect(first.name).toBe("odyssey_verify_detection");desk.change({action:"decision",confirm:true,id:first.id,allow:true});
    for(let i=0;i<100&&!desk.inbox().length;i++)await new Promise<void>(resolve=>setTimeout(()=>resolve(),5));
    const second=desk.inbox()[0]!;expect(second.name).toBe("odyssey_cve_lookup");
    const rule=desk.view(mission).rules.find(r=>r.name===second.name)!;desk.change({action:"permission",confirm:true,mission,agent:"hal",name:rule.name,digest:rule.digest,version:rule.version,mode:"off"});
    expect((await chat).ok).toBe(false);expect(s.fetches).toEqual([]);expect(s.store.listAudit(mission).filter(row=>row.action==="chat.operational-result")).toHaveLength(1);
  }finally{s.store.close();}
});

test("bounded malformed operational JSON can be repaired without dispatch",async()=>{
  const s=fixture(glm);try{
    const ops=new OperationalTools(s.store,{online:false,fetchImpl:s.fetchImpl});
    const bad=s.call("odyssey_verify_detection",{});bad.choices[0]!.message.tool_calls[0]!.function.arguments="{broken";
    s.replies.push(bad,s.call("odyssey_verify_detection",{cases:[{id:"A",expected:true,observed:true}]}),s.reply("Matched."));
    const result=await s.chat(ops,"Verify detection labels.");expect(result.ok).toBe(true);
    expect(s.bodies[1].messages.some((m:any)=>m.role==="tool"&&m.content.includes("invalid-arguments"))).toBe(true);
    expect(s.store.listAudit(mission).filter(row=>row.action==="chat.operational-result")).toHaveLength(1);
  }finally{s.store.close();}
});

test("host mission identity is visible to the operator; remote chat receives only its safe selected-scope frame",async()=>{
  const s=fixture(glm);try{
    const ops=new OperationalTools(s.store,{online:false,awarenessOnly:true,fetchImpl:s.fetchImpl});
    const r=s.runtime(ops);const harness=new OdysseyHarness({store:s.store,supervisor:r.supervisor,halRuntime:r.halRuntime!,operationalStatus:r.operationalStatus,registry:createDefaultDomainRegistry()});
    const local=await harness.chat({missionId:mission,message:"Which mission am I working on?"});
    expect(local.ok).toBe(true);expect(local.assistantMessage?.content).toContain("Generated evidence");expect(local.assistantMessage?.content).toContain("ops-test");
    expect(local.assistantMessage?.attribution?.adapterId).toBe("odyssey:mission-status");expect(s.bodies).toHaveLength(0);
    s.replies.push(s.reply("Ready."));
    const next=await harness.chat({missionId:mission,conversationId:local.conversation!.conversationId,message:"Hello again."});
    expect(next.ok).toBe(true);const wire=JSON.stringify(s.bodies[0]);
    expect(wire).toContain("Odyssey scope: selected-mission");expect(wire).not.toContain("Generated evidence");expect(wire).not.toContain("ops-test");expect(s.bodies[0].tools.map((t:any)=>t.function.name)).toEqual(["odyssey_harness_status"]);
  }finally{s.store.close();}
});

test("GLM can inspect the selected mission state and operational permissions without accessing other missions",async()=>{
  const s=fixture(glm);try{
    const now=new Date().toISOString();s.store.createMission({missionId:"private-other",title:"OTHER-MISSION-SENTINEL",objective:"PRIVATE-TARGET-SENTINEL",createdAt:now,updatedAt:now});
    const ops=new OperationalTools(s.store,{online:false,defaultAsk:true,fetchImpl:s.fetchImpl});
    const desk=new UtilityDesk(s.store,false,()=>({hal:glm,sal:null}),ops);
    const r=s.runtime(undefined,desk);const harness=new OdysseyHarness({store:s.store,supervisor:r.supervisor,halRuntime:r.halRuntime!,operationalStatus:r.operationalStatus,registry:createDefaultDomainRegistry()});
    s.replies.push(s.call("odyssey_harness_status",{topic:"overview"}),s.reply("Use the selected mission's workflow."));
    const result=await harness.chat({missionId:mission,message:"Inspect the current mission and explain the harness workflow."});
    expect(result.ok).toBe(true);expect(s.bodies[0].tools.map((t:any)=>t.function.name)).toEqual(["odyssey_harness_status","odyssey_cve_lookup","odyssey_verify_detection"]);
    const tool=JSON.parse(s.bodies[1].messages.find((m:any)=>m.role==="tool").content);expect(tool.mission).toMatchObject({scope:"selected-mission",exists:true,runStates:{}});expect(tool.workflowTopics.length).toBeGreaterThan(3);
    expect(tool.tools.find((t:any)=>t.name==="odyssey_cve_lookup").permission).toBe("ask");expect(desk.inbox()).toHaveLength(0);
    expect(s.fetches).toEqual([]);const text=JSON.stringify(s.bodies);expect(text).not.toContain("OTHER-MISSION-SENTINEL");expect(text).not.toContain("PRIVATE-TARGET-SENTINEL");expect(text).not.toContain("Generated evidence");
  }finally{s.store.close();}
});

test("harness inspection rejects arbitrary mission selectors rather than reading another mission",async()=>{
  const s=fixture(glm);try{
    const ops=new OperationalTools(s.store,{online:false,awarenessOnly:true,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_harness_status",{topic:"mission",missionId:"private-other"}),s.call("odyssey_harness_status",{topic:"mission"}),s.reply("Current scope only."));
    const result=await s.chat(ops,"Inspect the current mission using harness tools.");expect(result.ok).toBe(true);
    expect(s.bodies[1].messages.find((m:any)=>m.role==="tool").content).toContain("invalid-arguments");
    expect(s.store.listAudit(mission).filter(row=>row.action==="chat.operational-result")).toHaveLength(1);
  }finally{s.store.close();}
});

function approvalRequest(body:Record<string,unknown>,origin="http://127.0.0.1:1234"):WebRequest{return {method:"POST",path:"/api/workflow-proposals",query:{},headers:{host:"127.0.0.1:1234",origin,"content-type":"application/json"},body:JSON.stringify(body)};}

test("HAL drafts an inactive mission workflow; explicit approval creates, selects skills and starts a scoped native-tool investigation",async()=>{
  const s=fixture(glm),registry=createDefaultDomainRegistry();let route="route-1";const skill="skill.owasp-security-terminology";
  try{
    const catalogue=createExtensionCatalogue({store:s.store});expect(catalogue.install(skill).ok&&catalogue.enable(skill).ok).toBe(true);
    const proposals=new WorkflowProposalDesk(s.store,registry,()=>route,()=>["odyssey_verify_detection"],()=>undefined);
    const ops=new OperationalTools(s.store,{online:false,proposals,fetchImpl:s.fetchImpl});
    const r=s.runtime(ops);const harness=new OdysseyHarness({store:s.store,supervisor:r.supervisor,halRuntime:r.halRuntime!,operationalStatus:r.operationalStatus,registry});
    s.replies.push(s.call("odyssey_propose_workflow",{missionMode:"create",missionId:"approved-investigation",title:"Synthetic labels",objective:"Verify supplied detection labels: A expected true, observed false.",family:"blue-teaming",workflow:"chat",skills:[skill],tools:["odyssey_verify_detection"]}));
    const outcome=await harness.chat({missionId:mission,message:"/plan Create a mission and start a synthetic detection workflow."});
    expect(outcome.ok).toBe(true);expect(s.store.getMission("approved-investigation")).toBeNull();
    const proposal=proposals.list(mission)[0]!;expect(proposal.state).toBe("pending");expect(proposal.plan.skills.map(p=>p.id)).toEqual([skill]);
    const deps={store:s.store,registry,workflowDesk:proposals,settingsStore:{load:()=>({limits:null,defaultSal:false})},openMission:(target:string,options:any)=>{
      expect(target).toBe("approved-investigation");expect(options.workflowToolNames).toEqual(["odyssey_verify_detection"]);
      const approved=new OperationalTools(s.store,{online:false,approvedToolNames:options.workflowToolNames,fetchImpl:s.fetchImpl});
      const runtime=buildPolicyAndRuntime({missionId:target,store:s.store,allowedFixtureRoots:[],operations:approved,selection:{mode:"provider",config:null,configPath:null,profile:glm,snapshot:buildEffectiveProviderSnapshot(glm),allowedProviderHosts:["api.z.ai"]},deps:{transport:s.transport,env:{ZAI_API_KEY:"fixture"}}});
      return {harness:new OdysseyHarness({store:s.store,supervisor:runtime.supervisor,halRuntime:runtime.halRuntime!,operationalStatus:runtime.operationalStatus,registry})};
    }} as unknown as WebDeps;
    const body={id:proposal.id,digest:proposal.digest,originMission:mission,approve:true,confirm:true};
    expect((await workflowProposalRequest(approvalRequest(body,"https://wrong.test"),deps,body,contextOptions,resolveFixtureDirectory,false)).status).toBe(403);
    expect(s.store.getMission("approved-investigation")).toBeNull();
    s.replies.push(s.call("odyssey_verify_detection",{cases:[{id:"A",expected:true,observed:false}]}),s.reply("Missed A."));
    const approved=await workflowProposalRequest(approvalRequest(body),deps,body,contextOptions,resolveFixtureDirectory,false);
    expect(approved.status).toBe(200);expect(s.store.getMission("approved-investigation")?.title).toBe("Synthetic labels");
    expect(proposal.state).toBe("completed");expect(proposal.result?.conversationId).toBeTruthy();
    expect(JSON.stringify(s.bodies[1])).toContain("Approved shipped workflow method guidance");expect(JSON.stringify(s.bodies[1])).toContain(skill);
    expect(s.bodies[1].tools.map((t:any)=>t.function.name)).toEqual(["odyssey_harness_status","odyssey_verify_detection"]);
    expect(s.store.listAudit("approved-investigation").filter(row=>row.action==="chat.operational-result")).toHaveLength(1);
    expect((await workflowProposalRequest(approvalRequest(body),deps,body,contextOptions,resolveFixtureDirectory,false)).status).toBe(409);
  }finally{s.store.close();}
});

test("workflow switch can be chosen locally, uncommitted drafts cannot apply and model route changes pause approval",async()=>{
  const s=fixture(glm),registry=createDefaultDomainRegistry();let route="route-1";
  try{
    const now=new Date().toISOString();s.store.createMission({missionId:"existing-target",title:"Other mission",objective:"Local only",createdAt:now,updatedAt:now});
    const proposals=new WorkflowProposalDesk(s.store,registry,()=>route,()=>[],()=>undefined);
    const ops=new OperationalTools(s.store,{online:false,proposals,fetchImpl:s.fetchImpl});
    const r=s.runtime(ops);const h=new OdysseyHarness({store:s.store,supervisor:r.supervisor,halRuntime:r.halRuntime!,operationalStatus:r.operationalStatus,registry});
    s.replies.push(s.call("odyssey_propose_workflow",{missionMode:"switch",objective:"Switch to the mission chosen by the operator.",workflow:"prepare"}));
    expect((await h.chat({missionId:mission,message:"/plan Switch to another mission."})).ok).toBe(true);
    const p=proposals.list(mission)[0]!;expect(p.plan.missionId).toBeNull();
    const deps={store:s.store,workflowDesk:proposals,registry,settingsStore:{load:()=>({limits:null,defaultSal:false})}} as unknown as WebDeps;
    const approval={id:p.id,digest:p.digest,originMission:mission,approve:true,confirm:true,targetMissionId:"existing-target"};
    route="route-2";expect((await workflowProposalRequest(approvalRequest(approval),deps,approval,contextOptions,resolveFixtureDirectory,false)).status).toBe(409);
    route="route-1";expect((await workflowProposalRequest(approvalRequest(approval),deps,approval,contextOptions,resolveFixtureDirectory,false)).status).toBe(200);
    expect(p.result?.missionId).toBe("existing-target");expect(p.state).toBe("completed");
    const c=await h.chat({missionId:mission,message:"Hello"}); // no scripted provider reply, intentionally not a committed new proposal
    expect(c.ok).toBe(false);expect(proposals.list(mission).filter(row=>row.state==="pending")).toHaveLength(0);
  }finally{s.store.close();}
});

test("a live field survey is never proposed: the operator names its origin in the Start panel or on the command line",async()=>{
  const s=fixture(glm),registry=createDefaultDomainRegistry();
  try{
    const desk=new WorkflowProposalDesk(s.store,registry,()=>"route-1",()=>[],()=>undefined);
    const ops=new OperationalTools(s.store,{online:false,proposals:desk,fetchImpl:s.fetchImpl});
    s.replies.push(s.call("odyssey_propose_workflow",{missionMode:"create",missionId:"field-proposal-test",objective:"Authorized read-only survey",workflow:"field-web",origins:["https://example.test"]}));
    await s.chat(ops,"Prepare a field workflow for https://example.test.");
    const offered=(s.bodies[0] as any).tools.find((tool:any)=>tool.function.name==="odyssey_propose_workflow").function;
    expect(offered.parameters.properties.workflow.enum).not.toContain("field-web");
    expect(Object.hasOwn(offered.parameters.properties, "origins")).toBe(false);
    expect(offered.description).toContain("odyssey engagement start <origin>");
    // A model that proposes one anyway drafts nothing and creates no mission.
    expect(desk.list(mission)).toHaveLength(0);
    expect(s.store.getMission("field-proposal-test")).toBeNull();
  }finally{s.store.close();}
});

test("an uncommitted workflow draft is invisible to approval and cannot create a mission",async()=>{
  const s=fixture(glm),registry=createDefaultDomainRegistry();try{
    const desk=new WorkflowProposalDesk(s.store,registry,()=>"route-1",()=>[],()=>undefined);
    const ops=new OperationalTools(s.store,{online:false,proposals:desk,fetchImpl:s.fetchImpl});
    s.replies.push(s.reply());const existing=await s.chat(ops,"Hello.");
    const drafted=desk.draft(mission,{conversationId:existing.conversation!.conversationId,operatorMessageId:"not-committed"},{missionMode:"create",missionId:"uncommitted-test",objective:"Synthetic preparation",workflow:"prepare"},"glm-fixture");
    expect(desk.list(mission)).toHaveLength(0);expect(()=>desk.inspect(drafted.proposalId,mission,drafted.digest)).toThrow();expect(s.store.getMission("uncommitted-test")).toBeNull();
  }finally{s.store.close();}
});

test("approved synthetic laboratory proposal really creates and advances the existing laboratory engine",async()=>{
  const s=fixture(glm),registry=createDefaultDomainRegistry();try{
    const desk=new WorkflowProposalDesk(s.store,registry,()=>"route-1",()=>[],()=>undefined);
    const ops=new OperationalTools(s.store,{online:false,proposals:desk,fetchImpl:s.fetchImpl});
    const r=s.runtime(ops);const h=new OdysseyHarness({store:s.store,supervisor:r.supervisor,halRuntime:r.halRuntime!,registry});
    s.replies.push(s.call("odyssey_propose_workflow",{missionMode:"create",missionId:"approved-synthetic-lab",objective:"Start the built-in synthetic fixture laboratory",workflow:"lab-fixture"}));
    const draft=await h.chat({missionId:mission,message:"/plan Start the synthetic laboratory."});expect(draft.ok).toBe(true);
    const proposal=desk.list(mission)[0]!;
    const deps={store:s.store,registry,workflowDesk:desk,engagementDesk:new EngagementDesk(s.store,registry),settingsStore:{load:()=>({limits:null,defaultSal:false})}} as unknown as WebDeps;
    const approval={id:proposal.id,digest:proposal.digest,originMission:mission,approve:true,confirm:true,operator:"Synthetic test operator"};
    const result=await workflowProposalRequest(approvalRequest(approval),deps,approval,contextOptions,resolveFixtureDirectory,false);
    expect(result.status).toBe(200);expect(proposal.result?.engagementId).toBe("laboratory");expect(s.store.getMission("approved-synthetic-lab")).toBeTruthy();expect(s.store.listRuns("approved-synthetic-lab")[0]?.state).toBe("completed");
  }finally{s.store.close();}
});


test("every turn offers every granted tool; wording never hides one",async()=>{
  const s=fixture(glm);try{
    const digest=sha256Digest("worker-environment");
    const worker:PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId:digest,runtimeDigest:digest,environmentDigest:digest,qualifiedAt:new Date().toISOString(),pythonVersion:"3.12.0",checks:{noNetwork:true}},async execute(){throw Error("Planning must not execute a worker job");}};
    const ops=new OperationalTools(s.store,{worker,online:false,proposals:{draft(){throw Error("Planning must not draft");}} as unknown as WorkflowProposalDesk,fetchImpl:s.fetchImpl});
    // The operator's first real request: the keyword router once answered it with no tools at all.
    const message="HAL, this will be your first mission. You are going to do a penetration testing assessment on http://127.0.0.1:3000";
    const request={mode:"conversation",missionId:mission,runId:null,messages:[{role:"operator",content:message}],allowedCapabilities:[...ops.capabilities()]} as unknown as HalModelRequest;
    const plan=ops.plan(request);
    expect(plan.definitions.map(tool=>tool.name)).toEqual(["odyssey_propose_workflow","odyssey_harness_status","odyssey_python","odyssey_command","odyssey_cve_lookup","odyssey_verify_detection"]);
    expect(plan.steps).toBe(8);expect(plan.definitions.every(tool=>tool.description.length>20)).toBe(true);
    // A request capability still withholds its tool, and the turn budget stays the configured one.
    expect(ops.plan({...request,allowedCapabilities:[CHAT_HARNESS_STATUS_CAPABILITY]}).definitions.map(tool=>tool.name)).toEqual(["odyssey_harness_status"]);
    expect(new OperationalTools(s.store,{worker,online:false,maxSteps:2,fetchImpl:s.fetchImpl}).plan(request).steps).toBe(2);
    expect(s.bodies).toHaveLength(0);expect(s.fetches).toEqual([]);
  }finally{s.store.close();}
});
