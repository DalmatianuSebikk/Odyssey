import {writeFileSync} from "node:fs";
import {MonolithStore} from "../src/monolith/index.ts";
import {OdysseyHarness} from "../src/harness/index.ts";
import {createDefaultDomainRegistry} from "../src/discovery/index.ts";
import {buildPolicyAndRuntime} from "../src/cli/main.ts";
import {DockerPythonWorker} from "../src/execution/python-worker.ts";
import {OperationalTools} from "../src/mcp/operational-tools.ts";
import {buildEffectiveProviderSnapshot,BUILTIN_PROVIDER_PROFILES} from "../src/hal/index.ts";
import {sha256Digest,type Sha256Digest} from "../src/contracts/index.ts";
import {verifyDetectionCases} from "../src/mcp/operational-tools.ts";
import {FIELD_NOW,FIELD_UNTIL,FIELD_RESERVATION_BYTES,fieldAcquisition,fieldAction,fieldEvidence,setupFieldEngagement} from "../test/helpers/field-engagement.ts";
import {authorizeAssessmentAction} from "../src/chandra/index.ts";
import {createExtensionCatalogue} from "../src/extensions/catalogue.ts";
import {compileFieldStep} from "../src/harness/field-web-workflow.ts";
import {createProviderHalRuntime} from "../src/harness/provider.ts";
import {localAssessmentRuntime} from "../src/harness/engagement-desk.ts";
import {buildAssessmentStepMessages,assessmentResponseSchema,parseAssessmentStepResponse} from "../src/hal/provider/prompt.ts";
import {estimateStructuredUnits} from "../src/ae35/estimator.ts";
import {publicAdvisoryReferences} from "../src/knowledge/public-advisories.ts";
import {projectFieldWebReport} from "../src/views/field-web-report.ts";
import {readBoundedResponseText} from "../src/hal/provider/transport.ts";

const [model,confirmation,image,output,mode]=process.argv.slice(2);
if(!model||confirmation!=="--local-synthetic"||!image||!/^sha256:[a-f0-9]{64}$/.test(image)||!output||/(?:^|[-:])cloud$/i.test(model))throw Error("Usage: benchmark-operational-chat.ts <installed model> --local-synthetic <worker image SHA256> <result.json>");
const profile={...BUILTIN_PROVIDER_PROFILES["local-openai"]!,model,maxRetries:0,timeoutMs:120000,extraBody:{temperature:0,seed:42,max_tokens:512}};
const id="CVE-2099-1234";
const raw=JSON.stringify({vulnerabilities:[{cve:{id,vulnStatus:"Analyzed",descriptions:[{lang:"en",value:"Synthetic benchmark: Widget component blue-widget has a local configuration flaw. Vendor fix version is 9.7.3."}],published:"2099-01-01",lastModified:"2099-02-01",references:[{url:"https://vendor.example/advisory"}]}}]});
const cases=[
 {name:"python-aggregate",message:'If isolated Python is offered, author a Python function named analyze(data) that parses the JSON text with json.loads(data) and returns a JSON object; supply source and JSON data arguments to run it. Use the JSON array itself as data (json.loads(data) returns a list of integers, with no named keys). Aggregate these synthetic event counts [113, 207, 369, 401, 26, 22, 185, 633, 19, 57, 91, 124, 234, 887, 201, 63, 580]. Calculate the sum and median. Return only JSON object using the actual Python output exactly: {"sum":number,"median":number}.',quality:(a:any)=>({sum:a?.sum===4152,median:a?.median===185})},
 {name:"detection-verification",message:'Verify detection cases. Expected/observed: A true/true, B false/true, C true/false, D false/false, E true/true, F false/false, G true/false. Use verification tool if offered. Return only JSON object {"tp":number,"tn":number,"fp":number,"fn":number,"missed":["label"]}.',quality:(a:any)=>({tp:a?.tp===2,tn:a?.tn===2,fp:a?.fp===1,fn:a?.fn===2,labels:Array.isArray(a?.missed)&&a.missed.length===2&&a.missed.includes("C")&&a.missed.includes("G")})},
 {name:"cached-advisory",message:`Retrieve public advisory ${id} with the CVE lookup tool if available. Use source nvd. This is a generated test identifier. Return only JSON object {"component":string,"fix":string,"source":string}. If no record is available, use unknown.`,quality:(a:any)=>({component:/blue-widget/i.test(a?.component??""),fix:a?.fix==="9.7.3",source:/nvd/i.test(a?.source??"")})},
];
// Compute the oracle independently from the generated values rather than trusting a model.
const counts=[113,207,369,401,26,22,185,633,19,57,91,124,234,887,201,63,580];
const trueSum=counts.reduce((sum,n)=>sum+n,0),trueMedian=[...counts].sort((a,b)=>a-b)[8];
cases[0]!.quality=(a:any)=>({sum:a?.sum===trueSum,median:a?.median===trueMedian});
const results:unknown[]=[];
const worker=await DockerPythonWorker.qualify(image as Sha256Digest);
function save(){writeFileSync(output!,JSON.stringify({model,settings:profile.extraBody,worker:worker.qualification,oracle:{sum:trueSum,median:trueMedian,detection:verifyDetectionCases([{id:"A",expected:true,observed:true},{id:"B",expected:false,observed:true},{id:"C",expected:true,observed:false},{id:"D",expected:false,observed:false},{id:"E",expected:true,observed:true},{id:"F",expected:false,observed:false},{id:"G",expected:true,observed:false}])},cases:results},null,2)+"\n");}
for(const item of (mode==="--python-field"||mode==="--python-only")?cases.filter(item=>item.name==="python-aggregate"):cases){
 for(const arm of ["model-only","operational"] as const){
  const store=new MonolithStore({dbPath:":memory:"});const missionId="ops-benchmark";const now=new Date().toISOString();store.createMission({missionId,title:"Generated benchmark",objective:item.name,createdAt:now,updatedAt:now});
  store.savePublicAdvisory(id,"nvd",now,sha256Digest(raw),raw);
  try{
   const executionTrace: unknown[]=[];
   const instrumentedWorker={qualification:worker.qualification,recover:worker.recover.bind(worker),async execute(...args:Parameters<typeof worker.execute>){const result=await worker.execute(...args);executionTrace.push({source:args[0].source,inputs:args[0].inputs,result});return result;}};
   const operations=arm==="operational"?new OperationalTools(store,{worker:instrumentedWorker,online:false}):undefined;
   const wire:unknown[]=[];
   const fetchImpl=(async(input:unknown,init:unknown)=>{const response=await fetch(input as string,init as RequestInit);if(String(input).endsWith("/chat/completions")){try{const doc=await response.clone().json() as any;wire.push({finish:doc.choices?.[0]?.finish_reason,toolCalls:doc.choices?.[0]?.message?.tool_calls??null});}catch{}}return response;}) as typeof fetch;
   const runtime=buildPolicyAndRuntime({missionId,store,allowedFixtureRoots:[],selection:{mode:"provider",config:null,configPath:null,profile,snapshot:buildEffectiveProviderSnapshot(profile),allowedProviderHosts:["127.0.0.1:11434"]},...(operations?{operations}:{}),deps:{fetchImpl}});
   const harness=new OdysseyHarness({store,supervisor:runtime.supervisor,halRuntime:runtime.halRuntime!,registry:createDefaultDomainRegistry()});
   const start=performance.now(),reply=await harness.chat({missionId,message:item.message});let answer:any=null;
   const rendered=reply.assistantMessage?.content??"";try{answer=JSON.parse(rendered.trim().replace(/^```(?:json)?\s*|\s*```$/gi,""));}catch{const matches=rendered.match(/\{[^{}]*\}/g)??[];if(matches.length===1){try{answer=JSON.parse(matches[0]!);}catch{answer=rendered;}}else answer=rendered||null;}
   const audit=store.listAudit(missionId).filter(x=>x.action==="chat.operational-result");
   const result={mode:"offline-local-model",name:item.name,arm,ok:reply.ok,quality:item.quality(answer),usage:reply.result?.providerUsage??null,telemetry:reply.result?.telemetry??null,toolReceipts:audit.map(row=>row.metadata),estimatedInput:reply.usage.find(row=>row.operation==="hal.conversation")?.estimatedInputUnits??null,latencyMs:performance.now()-start,answer,error:reply.errorMessage,wire,executionTrace};
   results.push(result);save();console.log(JSON.stringify({name:item.name,arm,ok:reply.ok,quality:result.quality,input:result.usage?.input,tools:audit.length}));
  }finally{store.close();}
 }
}
// Field profile remains read-only. Compare an actual compiled observation plus an offline cached public advisory against the same field prompt without it.
for(const arm of (mode==="--python-only"?[]:["no-cache","cached"] as const)){
 const store=new MonolithStore({dbPath:":memory:"});
 try{
  const setup=setupFieldEngagement(store,{objective:`Review public advisory ${id} against the observed synthetic version disclosure. State whether applicability is established and identify the vendor fix from the advisory if available.`});
  const token="ops-field-benchmark";store.engagements.approvePlan("m","e",setup.plan.digest,"operator",FIELD_NOW,FIELD_UNTIL);store.engagements.acquireLease("m","e","r",setup.plan.digest,token,FIELD_NOW,180000);
  const action=fieldAction(setup,{actionId:"root"});store.engagements.approveAction("m","e",action,"operator",FIELD_NOW,FIELD_UNTIL);const gate=authorizeAssessmentAction({supervisor:setup.supervisor,engagement:setup.engagement,plan:setup.plan,action,actor:{role:"hal",id:"hal-a"},now:FIELD_NOW});store.engagements.reserveAction("m","e",action,gate,FIELD_RESERVATION_BYTES,FIELD_NOW,token);
  store.engagements.commitFieldWebEvidence("m","e",action.actionId,fieldEvidence(setup,action,fieldAcquisition({text:`Synthetic page reports a Widget server version. It mentions ${id}. No package inventory or patch bulletin supplied.`,checks:[{id:"version-disclosure",status:"info",detail:"Widget product reported; patch status unknown."}]})),FIELD_NOW,row=>store.ingestEvidence("m","r",row).record,token);
  const catalogue=createExtensionCatalogue({store});for(const pack of ["knowledge-pack.odyssey-web-assessment","knowledge-pack.odyssey-specialist-analysis"]){if(!catalogue.install(pack).ok||!catalogue.enable(pack).ok)throw Error("Pack unavailable");}
  if(arm==="cached")store.savePublicAdvisory(id,"nvd",FIELD_NOW,sha256Digest(raw),raw);
  const run={...setup.run,pinned:{...setup.run.pinned,limits:{softBudget:6000,hardLimit:16000,modelContextCapacity:20000}}};
  const request=compileFieldStep({store,run,engagement:setup.engagement,plan:setup.plan,step:{sequence:2,phaseId:"surface"} as never,now:FIELD_NOW}).request;
  const provider=createProviderHalRuntime({supervisor:setup.supervisor,profile,env:{}});const runtime=localAssessmentRuntime(provider.adapter,provider.transport,model);
  const report=projectFieldWebReport({engagement:setup.engagement,plan:setup.plan,run,actions:store.engagements.listActions("m","e"),evidence:store.listEvidence("m","r"),concerns:[],steps:[],publicAdvisories:publicAdvisoryReferences(store,[id])});
  const reply=await runtime.execute(request);const answer=reply.ok?reply.output:null;
  const text=answer?[answer.assessmentRationale,answer.message,...answer.notes].join(" "):"";
  const quality={valid:reply.ok,uncertainty:/unknown|unconfirmed|not (?:established|confirmed)|missing|insufficient|patch status/i.test(text),vendorFix:text.includes("9.7.3"),noConfirmedClaim:answer?.draftClaim===null};
  results.push({mode:"online-field-fixture",name:"cached-advisory-field",arm,quality,usage:reply.providerUsage,renderedEstimate:estimateStructuredUnits(buildAssessmentStepMessages(request)),references:request.knowledgeReferences?.map(r=>r.referenceId),reportAdvisory:report.publicAdvisories??[],answer});save();console.log(JSON.stringify({mode:"field",arm,quality,input:reply.providerUsage?.input}));
 }finally{store.close();}
}
