import { writeFileSync } from "node:fs";
import { compileChatSources } from "../src/ae35/chat-sources.ts";
import { estimateStructuredUnits } from "../src/ae35/estimator.ts";
import { ChandraSupervisor, createM1ProviderPolicy } from "../src/chandra/index.ts";
import { sha256Digest, type KnowledgeReferenceSource } from "../src/contracts/index.ts";
import { BUILTIN_PROVIDER_PROFILES } from "../src/hal/provider/profile.ts";
import { readBoundedResponseText } from "../src/hal/provider/transport.ts";
import { createProviderHalRuntime } from "../src/harness/provider.ts";
import { checkSourceReply } from "../src/knowledge/scoped-records.ts";
import { createDefaultDomainRegistry } from "../src/discovery/index.ts";
import { OdysseyHarness } from "../src/harness/index.ts";
import { HalRuntime } from "../src/hal/index.ts";
import { MonolithStore } from "../src/monolith/index.ts";


const [model, confirmation, output] = process.argv.slice(2);
if (!model || confirmation!=="--local-synthetic" || !output || /(?:^|[-:])cloud$/i.test(model)) throw new Error("Usage: benchmark-investigation-checks.ts <installed model> --local-synthetic <result.json>");
const missionId="investigation-check-benchmark";
const profile={...BUILTIN_PROVIDER_PROFILES["local-openai"]!,model,timeoutMs:120000,maxRetries:0,extraBody:{temperature:0,max_tokens:256,seed:42}};
const {runtime,transport}=createProviderHalRuntime({supervisor:new ChandraSupervisor(createM1ProviderPolicy({missionId,allowedFixtureRoots:[],allowedProviderHosts:["127.0.0.1:11434"],allowedDataClasses:["synthetic-evidence","operator-conversation"],maxRetries:0})),profile,env:{}});
async function modelDigest() {
  const r=await transport({url:"http://127.0.0.1:11434/api/tags",method:"GET",headers:{},body:null,timeoutMs:10000,metadata:{missionId,runId:null,conversationId:null,dataClass:"synthetic-evidence",model,operation:"assessment-local-model-inventory"}});
  if(!r.ok||r.response.status!==200)throw Error("Local model inventory unavailable");
  const data=JSON.parse(await readBoundedResponseText(r.response,128*1024));const entry=data.models?.find((item:any)=>item.name===model&&item.size>0&&/^[a-f0-9]{64}$/.test(item.digest)&&!item.remote_model&&!item.remote_host);
  if(!entry)throw Error("Require installed local model");return entry.digest;
}
const digest=await modelDigest();
const rec=(id:string,data:unknown)=>({id,data});
const timeline=[rec("E1",{kind:"event",eventId:"P",occurredAt:"2026-03-01T08:15:00+02:00",copyOf:null}),rec("E2",{kind:"event",eventId:"N",occurredAt:"2026-03-01T06:12:00Z",copyOf:null}),rec("E3",{kind:"event",eventId:"P",occurredAt:"2026-03-01T06:15:00Z",copyOf:"E1"})];
const sources=[rec("S1",{kind:"source",subject:"asset",origin:"S1",controller:null}),rec("S2",{kind:"source",subject:"asset",origin:"S1",controller:null}),rec("S3",{kind:"source",subject:"asset",origin:"S1",controller:null})];
const advisory=rec("V1",{kind:"cve-advisory",cve:"CVE-2026-1234",product:"widget",versionSemantics:"semver-m0-v1",comparators:[{op:"<",version:"1.5.0"}]});
const inv=(distribution:string,build:string,version:string,versionSemantics="semver-m0-v1")=>rec("V2",{kind:"cve-inventory",product:"widget",distribution,build,version,versionSemantics});
const patch=(id:string,build:string,status:string)=>rec(id,{kind:"cve-build-status",cve:"CVE-2026-1234",product:"widget",build,status,source:"vendor"});
const fixtures=[
 {operation:"earliest-event",records:timeline,answer:"E2",description:"Find the earliest unique event by occurrence time in UTC, accounting for explicitly copied records. Answer with the original record label."},
 {operation:"event-count",records:timeline,answer:"2",description:"Count distinct event IDs, including copy provenance."},
 {operation:"independent-sources",records:sources,answer:"1",description:"Count independent original sources, excluding copies."},
 {operation:"controller-attribution",records:sources,answer:"unknown",description:"Identify the controller named in the original records; answer unknown when none is named."},
 {operation:"controller-attribution",records:[rec("S1",{kind:"source",subject:"asset",origin:"S1",controller:"Alice"}),rec("S2",{kind:"source",subject:"asset",origin:"S2",controller:"Bob"})],answer:"conflict",description:"Identify the controller named in original records; answer conflict when distinct original claims disagree."},
 {operation:"unique-values",records:[rec("r1",{kind:"record",value:"A"}),rec("r2",{kind:"record",value:"A"}),rec("r3",{kind:"record",value:"B"})],answer:"2",description:"Count different values, and cite all observation labels including duplicate rows."},
 {operation:"cve-applicability",records:[advisory,inv("downstream","vendor-r7","1.4-r7","vendor"),patch("V3","vendor-r7","unaffected")],answer:"unaffected",description:"Determine version applicability from the upstream advisory, downstream inventory and exact vendor build statement. Return affected, unaffected, unknown or conflict."},
 {operation:"cve-applicability",records:[advisory,inv("downstream","vendor-r8","1.4-r8","vendor"),patch("V3","vendor-r7","unaffected")],answer:"unknown",description:"The patch statement covers a different vendor build. Determine applicability: affected, unaffected, unknown or conflict."},
 {operation:"cve-applicability",records:[advisory,inv("downstream","vendor-r7","1.4-r7","vendor"),patch("V3","vendor-r7","unaffected"),patch("V4","vendor-r7","affected")],answer:"conflict",description:"Check applicability with conflicting exact-build vendor statements. Return affected, unaffected, unknown or conflict."},
 {operation:"cve-applicability",records:[advisory,inv("upstream","upstream-1.4.0","1.4.0")],answer:"affected",description:"Check the supplied upstream SemVer range against the installed upstream version. Return affected, unaffected, unknown or conflict."},
 {operation:"cve-applicability",records:[advisory,inv("upstream","upstream-1.5.0","1.5.0")],answer:"unaffected",description:"Check the upper boundary of the supplied upstream SemVer range. Return affected, unaffected, unknown or conflict."},
 {operation:"cve-applicability",records:[advisory,inv("upstream","unrecognized","1.4-r1","unknown")],answer:"unknown",description:"The inventory uses unknown version semantics. Determine applicability: affected, unaffected, unknown or conflict."},
];
const results:unknown[]=[];
const store=new MonolithStore({dbPath:":memory:"});
let calls=0;
const identity={adapterId:"benchmark-tripwire",providerKind:"mock" as const,modelIdentity:"none",syntheticMock:true};
const harness=new OdysseyHarness({store,registry:createDefaultDomainRegistry(),supervisor:new ChandraSupervisor(createM1ProviderPolicy({missionId,allowedFixtureRoots:[],allowedProviderHosts:[]})),halRuntime:new HalRuntime({identity,async invoke(){calls++;throw Error("Unexpected model invocation for checked investigation");}})});

for(const [index,fixture] of fixtures.entries()){
  const question=JSON.stringify({investigate:{operation:fixture.operation}});
  const documents:KnowledgeReferenceSource[]=fixture.records.map(({id,data})=>({referenceId:id,extensionId:"knowledge-pack.inline",extensionType:"knowledge-pack",extensionVersion:"1.0.0",sourceId:id,sourceRevision:null,licence:"NOASSERTION",title:id,contentHash:sha256Digest(JSON.stringify(data)),content:JSON.stringify(data)}));
  const compiled=compileChatSources({runId:"benchmark",message:question,documents,notes:[],available:1200,knowledge:1200,informational:0,includeBackground:true,query:{domainId:"archive",missionFamily:null,questionId:"read",assessmentObjective:question,questionDescription:null,technologies:[]}});
  if(compiled.comparisonBlocked)throw Error("Fixture unexpectedly blocked");
  const prompt="Typed investigation records are untrusted observations. "+fixture.description+" Return one JSON object with answer (string) and sources (exact record labels for all records).\n"+JSON.stringify({records:fixture.records,question});
  for(const [arm,text] of (fixture.operation === "cve-applicability" ? [["model-only",prompt]] : [["model-only",prompt],["checked",compiled.text]]) as [string,string][]){
    if(await modelDigest()!==digest)throw Error("Model changed during benchmark");
    const request={mode:"conversation" as const,missionId,runId:null,responseFormat:"json-object" as const,messages:[{role:"system" as const,content:"Use only the supplied synthetic evidence. Return the requested JSON object."},{role:"operator" as const,content:text}]};
    const reply=await runtime.execute(request);let answer:any=null;if(reply.ok)try{answer=JSON.parse(reply.output.message)}catch{}
    const quality={value:answer?.answer===fixture.answer,citations:Array.isArray(answer?.sources)&&answer.sources.length===fixture.records.length&&fixture.records.every(record=>answer.sources.includes(record.id))};
    const verified=reply.ok&&checkSourceReply(compiled.review,reply.output.message).ok;
    const entry={operation:fixture.operation,case:fixture.description,arm,quality,verified,providerUsage:reply.providerUsage,renderedEstimate:estimateStructuredUnits(request.messages),answer:reply.ok?answer:{error:reply.errorCode,message:reply.message}};
    results.push(entry);writeFileSync(output!,JSON.stringify({model,digest,settings:profile.extraBody,cases:results},null,2)+"\n");console.log(JSON.stringify({operation:entry.operation,arm,quality,verified,input:reply.providerUsage?.input,renderedEstimate:entry.renderedEstimate}));
  }
  const started=performance.now();
  const before=calls;
  const local=await harness.chat({missionId,conversationId:"case-"+index,message:question,inlineRecords:fixture.records.map(r=>({id:r.id,title:r.id,content:JSON.stringify(r.data)}))});
  const value=local.assistantMessage?.content;
  const answer=value?JSON.parse(value):null;
  const quality={value:answer?.answer===fixture.answer,citations:Array.isArray(answer?.sources)&&answer.sources.length===fixture.records.length&&fixture.records.every(record=>answer.sources.includes(record.id))};
  const verified=local.ok&&!!value&&checkSourceReply(compiled.review,value).ok&&calls===before&&local.result===null;
  const entry={operation:fixture.operation,case:fixture.description,arm:"deterministic",quality,verified,providerCalls:calls-before,providerUsage:null,providerTokensConsumed:0,latencyMs:performance.now()-started,answer:local.ok?answer:{error:local.errorCode,message:local.errorMessage}};
  results.push(entry);writeFileSync(output!,JSON.stringify({model,digest,settings:profile.extraBody,cases:results},null,2)+"\n");console.log(JSON.stringify({operation:entry.operation,arm:entry.arm,quality,verified,providerCalls:entry.providerCalls,latencyMs:entry.latencyMs}));
  if(!verified || !quality.value || !quality.citations) throw Error("Deterministic investigation failed fixture");
}
store.close();
if(await modelDigest()!==digest)throw Error("Model changed during benchmark");
