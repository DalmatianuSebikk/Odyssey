import {writeFileSync} from "node:fs";
import {ConnectionDesk} from "../src/cli/connections.ts";
import {MonolithStore} from "../src/monolith/index.ts";
import {OdysseyHarness} from "../src/harness/index.ts";
import {createDefaultDomainRegistry} from "../src/discovery/index.ts";
import {buildPolicyAndRuntime} from "../src/cli/main.ts";
import {DockerPythonWorker} from "../src/execution/python-worker.ts";
import {OperationalTools} from "../src/mcp/operational-tools.ts";
import {buildEffectiveProviderSnapshot} from "../src/hal/index.ts";
import {sha256Digest,type Sha256Digest} from "../src/contracts/index.ts";
import {estimateStructuredUnits} from "../src/ae35/estimator.ts";

const [confirmation,connectionFile,image,output,mode]=process.argv.slice(2);
if(confirmation!=="--live-synthetic"||!connectionFile||!image||!/^sha256:[a-f0-9]{64}$/.test(image)||!output)throw Error("Usage: benchmark-remote-operational-chat.ts --live-synthetic <existing connection database> <qualified image ID> <result path>");
const desk=new ConnectionDesk({file:connectionFile,locked:false,env:process.env,hosts:["api.z.ai"]});
const outcomes:unknown[]=[];
try {
  const state=desk.state();
  const connection=state.connections.find(row=>row.profile==="zai-coding"&&row.source==="vault")??state.connections.find(row=>row.profile==="zai-coding"&&row.ready);
  if(!connection)throw Error("No configured Z.AI Coding Plan connection.");
  await desk.change({action:"apply",revision:state.revision,confirm:true,route:{hal:connection.id,model:"glm-5.4",effort:"low",sal:"off",salModel:"",salEffort:"default"}});
  const bindings=desk.resolve(),binding=bindings.hal!;
  const profile={...binding.profile,extraBody:{...binding.profile.extraBody,temperature:0.1,max_tokens:2048}};
  const awareness=mode==="--awareness-only";
  const worker=awareness?null:await DockerPythonWorker.qualify(image as Sha256Digest);
  const cases=[
    {name:"python",message:'Run isolated Python if available. Use a function analyze(data) that parses the JSON array itself with json.loads(data). Sum and find median of [113,207,369,401,26,22,185,633,19,57,91,124,234,887,201,63,580]. Return only JSON object using the actual Python output exactly: {"sum":number,"median":number}.',check:(a:any)=>({sum:a?.sum===4212,median:a?.median===185})},
    {name:"detection",message:'Verify detection cases. Expected/observed: A true/true, B false/true, C true/false, D false/false, E true/true, F false/false, G true/false. Use verification tool if available. Return only JSON object {"tp":number,"tn":number,"fp":number,"fn":number,"missed":["label"]}.',check:(a:any)=>({tp:a?.tp===2,tn:a?.tn===2,fp:a?.fp===1,fn:a?.fn===2,labels:Array.isArray(a?.missed)&&a.missed.length===2&&a.missed.includes("C")&&a.missed.includes("G")})},
    {name:"cached-advisory",message:'Retrieve public advisory CVE-2099-1234 from NVD if a local cache tool is available. The ID is synthetic. Return only JSON object {"component":string,"fix":string,"source":string}. If no record is available, use unknown.',check:(a:any)=>({component:/blue-widget/i.test(a?.component??""),fix:a?.fix==="9.7.3",source:/nvd/i.test(a?.source??"")})},
  ];
  const exploration=mode==="--explore-only"||mode==="--explore-three";
  if(exploration)cases.splice(0,cases.length,{name:"multi-tool-exploration",message:'/explore Use three distinct tools to investigate generated evidence. First run odyssey_python with entrypoint script that reads [113,207,369,401,26,22,185,633,19,57,91,124,234,887,201,63,580] as JSON stdin and prints JSON sum and median. Also call odyssey_verify_detection on expected/observed A true/true, B false/true, C true/false, D false/false, E true/true, F false/false, G true/false. Finally retrieve synthetic cached CVE-2099-1234 from nvd with odyssey_cve_lookup. Return only JSON object {"sum":number,"median":number,"falseNegatives":["label"],"fix":string}.',check:(a:any)=>({sum:a?.sum===4212,median:a?.median===185,missed:Array.isArray(a?.falseNegatives)&&a.falseNegatives.length===2&&a.falseNegatives.includes("C")&&a.falseNegatives.includes("G"),fix:a?.fix==="9.7.3"})});
  if(awareness)cases.splice(0,cases.length,{name:"harness-awareness",message:'Inspect the current mission and harness tool availability using odyssey_harness_status with topic overview. Return only JSON object {"scope":string,"family":string,"runCount":number,"pythonPermission":string}. Sum the run-state counts for runCount.',check:(a:any)=>({scope:a?.scope==="selected-mission",family:a?.family==="blue-teaming",runs:a?.runCount===0,python:a?.pythonPermission==="not-configured"})});
  const record=JSON.stringify({vulnerabilities:[{cve:{id:"CVE-2099-1234",vulnStatus:"Analyzed",descriptions:[{lang:"en",value:"Synthetic benchmark: Widget component blue-widget has a local configuration flaw. Vendor fix version is 9.7.3."}],published:"2099-01-01",lastModified:"2099-02-01",references:[{url:"https://vendor.example/advisory"}]}}]});
  const save=()=>writeFileSync(output!,JSON.stringify({model:profile.model,protocol:profile.protocol,effort:"low",settings:profile.extraBody,...(exploration?{maxSteps:mode==="--explore-three"?3:4}:{}),worker:worker?.qualification??null,cases:outcomes},null,2)+"\n");
  for(const item of cases)for(const arm of (exploration||awareness?["operational"] as const:["model-only","operational"] as const)){
    const store=new MonolithStore({dbPath:":memory:"});const missionId=awareness?"PRIVATE-SYNTHETIC-MISSION-ID":"remote-synthetic-benchmark",now=new Date().toISOString();
    store.createMission({missionId,title:awareness?"PRIVATE-SYNTHETIC-MISSION-TITLE":"Generated benchmark",objective:awareness?"PRIVATE-SYNTHETIC-MISSION-OBJECTIVE":item.name,...(awareness?{missionFamily:"blue-teaming" as const}:{}),createdAt:now,updatedAt:now});
    store.savePublicAdvisory("CVE-2099-1234","nvd",now,sha256Digest(record),record);
    try{
      const wire:unknown[]=[];
      const fetchImpl=(async(input:unknown,init:unknown)=>{
        const body=JSON.parse(String((init as RequestInit).body??"{}"));
        wire.push({schemaNames:body.tools?.map((t:any)=>t.function?.name??t.name)??[],estimatedEnvelope:estimateStructuredUnits(body),estimatedToolResult:estimateStructuredUnits(body.messages?.filter((m:any)=>m.role==="tool")??[]),...(awareness?{privateMetadataPresent:/PRIVATE-SYNTHETIC-MISSION/.test(JSON.stringify(body))}:{})});
        return fetch(input as string,init as RequestInit);
      }) as typeof fetch;
      const executions:unknown[]=[];
      const observedWorker=worker?{qualification:worker.qualification,recover:worker.recover.bind(worker),async execute(...args:Parameters<typeof worker.execute>){const result=await worker.execute(...args);executions.push({scriptEntry:args[0].source.includes("_od_sys.stdin=_od_io.StringIO(_od_data)"),timeoutMs:args[0].timeoutMs,maxOutputBytes:args[0].maxOutputBytes,status:result.status,cleanupVerified:result.cleanupVerified,stdout:result.stdout});return result;}}:undefined;
      const ops=arm==="operational"?new OperationalTools(store,{...(observedWorker?{worker:observedWorker}:{}),...(awareness?{awarenessOnly:true}:{}),online:false,...(mode==="--explore-three"?{maxSteps:3}:{})}):undefined;
      const runtime=buildPolicyAndRuntime({missionId,store,allowedFixtureRoots:[],selection:{mode:"provider",config:null,configPath:null,profile,snapshot:buildEffectiveProviderSnapshot(profile),allowedProviderHosts:[binding.host]},bindings:{hal:{...binding,profile},sal:null},...(ops?{operations:ops}:{}),deps:{fetchImpl}});
      const harness=new OdysseyHarness({store,supervisor:runtime.supervisor,halRuntime:runtime.halRuntime!,...(awareness?{operationalStatus:runtime.operationalStatus}:{}),registry:createDefaultDomainRegistry()});
      const result=await harness.chat({missionId,message:item.message});
      const answer=result.assistantMessage?.content??"";let parsed:any=null;
      try{parsed=JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/gi,""));}catch{/* Output format is scored strictly. */}
      const row={name:item.name,arm,ok:result.ok,quality:item.check(parsed),usage:result.result?.providerUsage??null,requests:result.result?.telemetry?.requestCount??null,toolReceipts:store.listAudit(missionId).filter(x=>x.action==="chat.operational-result").map(x=>x.metadata),answer,error:result.errorMessage,wire,executions};
      outcomes.push(row);save();console.log(JSON.stringify({name:item.name,arm,quality:row.quality,input:row.usage?.input,output:row.usage?.output,requests:row.requests}));
    }finally{store.close();}
  }
}finally{desk.close();}
