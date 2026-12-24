import {Buffer} from "node:buffer";

import {randomUUID} from "node:crypto";
import {sha256Digest,hashCanonicalValue} from "../contracts/index.ts";
import {strictJson} from "../extensions/defensive-import.ts";
import {CHAT_ADVISORY_CAPABILITY,CHAT_DETECTION_CAPABILITY,CHAT_PYTHON_CAPABILITY,CHAT_HARNESS_STATUS_CAPABILITY,CHAT_WORKFLOW_PROPOSAL_CAPABILITY,PUBLIC_ADVISORY_CAPABILITY,PUBLIC_ADVISORY_DATA_CLASS,PUBLIC_ADVISORY_HOSTS} from "../chandra/policy.ts";
import type {ChandraSupervisor} from "../chandra/index.ts";
import type {MonolithStore} from "../monolith/index.ts";
import type {PythonWorker} from "../execution/python-worker.ts";
import type {HalModelRequest} from "../hal/types.ts";
import type {ProviderProfile} from "../hal/provider/profile.ts";
import {createGatedHalTransport} from "../harness/provider.ts";
import {readBoundedResponseText} from "../hal/provider/transport.ts";
import {WORKFLOW_PROPOSAL_TOOL,eligibleWorkflowSkillHints,type WorkflowProposalDesk} from "../harness/workflow-proposals.ts";
import {HARNESS_STATUS_TOOL,currentScope,extensionInventory,workflowGuide,type HarnessStatusTopic} from "../harness/runtime-awareness.ts";
import {advisoryIdPattern,lookupPublicAdvisory,type AdvisorySource} from "../knowledge/public-advisories.ts";

export const operationalCapabilities=[CHAT_ADVISORY_CAPABILITY,CHAT_DETECTION_CAPABILITY,CHAT_PYTHON_CAPABILITY,CHAT_HARNESS_STATUS_CAPABILITY,CHAT_WORKFLOW_PROPOSAL_CAPABILITY] as const;
export const publicAdvisoryPolicy={optIn:true,allowedHosts:[...PUBLIC_ADVISORY_HOSTS],allowedDataClasses:[PUBLIC_ADVISORY_DATA_CLASS]};
const PYTHON_OUTPUT=2048;
export type ToolDefinition={readonly name:string;readonly title:string;readonly description:string;readonly inputSchema:object;readonly readOnly?:true;readonly draftOnly?:true};
export const operationalDefinitions:readonly ToolDefinition[]=[
 {name:WORKFLOW_PROPOSAL_TOOL,title:"Propose approved workflow",description:"Draft a mission create/switch/current action and workflow for the operator to approve. Use harness status extensions for eligible skill IDs, and tools for configured tool names. Prepare only selects a mission; chat starts an investigation; fixture runs a registered domain; lab/field create dedicated reviewed engagements. Lab/field select their own methods and tools. Field origins must be explicit; operator supplies authorization and the reasoner later (an installed local model, or the configured HAL provider). Drafting never starts work.",inputSchema:{type:"object",properties:{missionMode:{type:"string",enum:["current","create","switch"]},missionId:{type:"string",maxLength:128},title:{type:"string",maxLength:120},objective:{type:"string",maxLength:1200,description:"Concise task and exact supplied inputs; no inferred conclusions."},family:{type:"string",enum:["red-teaming","penetration-testing","blue-teaming","purple-teaming"]},workflow:{type:"string",enum:["prepare","chat","fixture","lab-fixture","lab-python","lab-web","field-web"]},skills:{type:"array",maxItems:6,items:{type:"string"}},tools:{type:"array",maxItems:6,items:{type:"string"}},domainId:{type:"string"},questionId:{type:"string"},fixtureDir:{type:"string"},origins:{type:"array",maxItems:4,items:{type:"string"}}},required:["missionMode","objective","workflow"],additionalProperties:false},draftOnly:true},
 {name:HARNESS_STATUS_TOOL,title:"Current harness status",description:"Read the current selected scope, run-state counts, granted tool availability, catalogue counts or supported workflow routes. No arbitrary mission ID, evidence content or changes. Read this when navigating Odyssey or planning a mission.",inputSchema:{type:"object",properties:{topic:{type:"string",enum:["mission","tools","workflows","extensions","overview"]}},required:["topic"],additionalProperties:false},readOnly:true},
 {name:"odyssey_python",title:"Isolated Python",description:"Run bounded Python locally. Default function entrypoint: define analyze(data), where data is JSON text; parse it and return a serializable result. Alternatively choose entrypoint script, read the supplied JSON text from stdin, and print results. Match the exact input shape. No host files or network. Default 10s and 2 KiB output; request larger bounded limits only when needed.",inputSchema:{type:"object",properties:{source:{type:"string",maxLength:4096},data:{type:"string",maxLength:8192,description:"JSON text whose shape matches the source"},entrypoint:{type:"string",enum:["function","script"]},timeoutMs:{type:"integer",minimum:100,maximum:30000},maxOutputBytes:{type:"integer",minimum:128,maximum:8192}},required:["source","data"],additionalProperties:false}},
 {name:"odyssey_cve_lookup",title:"Public CVE lookup",description:"Retrieve a compact public advisory for an exact CVE ID from the selected source. Uses local cache; online refresh requires explicit public advisory mode and an operator-named ID or advisory research/exploration request. Applicability needs installed-build evidence.",inputSchema:{type:"object",properties:{id:{type:"string",pattern:advisoryIdPattern.source},source:{type:"string",enum:["nvd","osv"]}},required:["id","source"],additionalProperties:false}},
 {name:"odyssey_verify_detection",title:"Verify supplied detection cases",description:"Independently count exact supplied expected and observed boolean detection cases, report false-positive and false-negative labels and precision/recall. Include every case label.",inputSchema:{type:"object",properties:{cases:{type:"array",minItems:1,maxItems:64,items:{type:"object",properties:{id:{type:"string",maxLength:96},expected:{type:"boolean"},observed:{type:"boolean"}},required:["id","expected","observed"],additionalProperties:false}}},required:["cases"],additionalProperties:false}},
];
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
const exact=(value:Record<string,unknown>,keys:readonly string[])=>Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
function requireTool(ok:unknown,message:string):asserts ok {if(!ok)throw Error(message);}
export function verifyDetectionCases(value:unknown){
  requireTool(Array.isArray(value)&&value.length>0&&value.length<=64,"Supply one to 64 labeled detection cases.");
  const ids=new Set<string>(),falsePositives:string[]=[],falseNegatives:string[]=[];
  let tp=0,tn=0;
  for(const row of value){
    requireTool(object(row)&&exact(row,["id","expected","observed"])&&typeof row.id==="string"&&/^[A-Za-z0-9._-]{1,96}$/.test(row.id)&&!ids.has(row.id)&&typeof row.expected==="boolean"&&typeof row.observed==="boolean","Invalid or duplicate detection case.");
    ids.add(row.id);
    if(row.expected&&row.observed)tp++;
    else if(!row.expected&&!row.observed)tn++;
    else if(row.observed)falsePositives.push(row.id);
    else falseNegatives.push(row.id);
  }
  const fp=falsePositives.length,fn=falseNegatives.length;
  return {truePositive:tp,trueNegative:tn,falsePositive:fp,falseNegative:fn,precision:tp+fp?tp/(tp+fp):null,recall:tp+fn?tp/(tp+fn):null,falsePositives,falseNegatives,sources:[...ids],status:fp||fn?"mismatch":"matched",scope:"Supplied labels and observations only; rule execution and independent labels are separate evidence."};
}
function validateArguments(name:string,input:unknown):Record<string,unknown>{
  requireTool(object(input),"Invalid tool arguments.");
  if(name===WORKFLOW_PROPOSAL_TOOL){requireTool(Object.keys(input).length<=12,"Invalid workflow draft.");}
  else if(name===HARNESS_STATUS_TOOL){
    requireTool(exact(input,["topic"])&&typeof input.topic==="string"&&["mission","tools","workflows","extensions","overview"].includes(input.topic),"Select a current harness status topic.");
  }else if(name==="odyssey_python"){
    requireTool(Object.keys(input).every(key=>["source","data","entrypoint","timeoutMs","maxOutputBytes"].includes(key))&&typeof input.source==="string"&&input.source.length>0&&Buffer.byteLength(input.source)<=4096,"Invalid bounded Python input.");
    const data=typeof input.data==="string"?input.data:JSON.stringify(input.data);
    requireTool(typeof data==="string"&&Buffer.byteLength(data)<=8192,"Invalid bounded Python data.");strictJson(data,8192);
    const entrypoint=input.entrypoint??"function",timeoutMs=input.timeoutMs??10000,maxOutputBytes=input.maxOutputBytes??PYTHON_OUTPUT;
    requireTool((entrypoint==="function"||entrypoint==="script")&&typeof timeoutMs==="number"&&Number.isInteger(timeoutMs)&&timeoutMs>=100&&timeoutMs<=30000&&typeof maxOutputBytes==="number"&&Number.isInteger(maxOutputBytes)&&maxOutputBytes>=128&&maxOutputBytes<=8192,"Invalid bounded Python entrypoint or execution limits.");
    return {source:input.source,data,entrypoint,timeoutMs,maxOutputBytes};
  }else if(name==="odyssey_cve_lookup"){
    requireTool(exact(input,["id","source"])&&typeof input.id==="string"&&advisoryIdPattern.test(input.id)&&(input.source==="nvd"||input.source==="osv"),"Exact public CVE identifier and source required.");
  }else if(name==="odyssey_verify_detection"){
    requireTool(exact(input,["cases"]),"Invalid detection tool input.");verifyDetectionCases(input.cases);
  }else throw Error("Unknown operational tool.");
  return input;
}
const capability=(name:string)=>name===WORKFLOW_PROPOSAL_TOOL?CHAT_WORKFLOW_PROPOSAL_CAPABILITY:name===HARNESS_STATUS_TOOL?CHAT_HARNESS_STATUS_CAPABILITY:name==="odyssey_python"?CHAT_PYTHON_CAPABILITY:name==="odyssey_cve_lookup"?CHAT_ADVISORY_CAPABILITY:CHAT_DETECTION_CAPABILITY;
export function localOperationalProfile(profile:ProviderProfile|null){
  if(!profile||profile.id!=="local-openai"||profile.protocol!=="openai-compatible"||/(?:^|[-:])cloud$/i.test(profile.model))return false;
  try {const u=new URL(profile.baseUrl);return u.origin==="http://127.0.0.1:11434"&&u.pathname.replace(/\/$/,"")==="/v1"&&!u.search&&!u.hash&&!u.username&&!u.password;}catch{return false;}
}
/** Local Ollama retains its installed-model check; HTTPS providers use their approved route. */
export function operationalProviderProfile(profile:ProviderProfile|null){
  if(localOperationalProfile(profile))return true;
  if(!profile||profile.id==="local-openai"||!profile.model||!["openai-compatible","anthropic"].includes(profile.protocol))return false;
  try {const url=new URL(profile.baseUrl);return url.protocol==="https:"&&!url.username&&!url.password&&!url.search&&!url.hash;}catch{return false;}
}
/** Recognize explicit questions about this session; keep ordinary work on the normal model path. */
export function operationalStatusQuestion(message:string){
  const text=message.trim().toLowerCase().replace(/[?.!]+$/g, "");
  return text==="/capabilities" || /^(?:what (?:are|is) (?:your|the|this session(?:'s)?) (?:current |hard )?(?:capabilities|limitations|limits|tools|restrictions)|what (?:can you do|tools (?:can you use|do you have))|(?:list|describe|explain|show)(?: me)? (?:your|the|current) (?:current |hard )?(?:capabilities|limitations|limits|tools)|do you have (?:any )?(?:live tools|tool access|code execution|internet access|cve access))(?: (?:right now|at the moment|in this (?:session|chat)|in odyssey|today))?$/.test(text);
}

export function operationalCapabilityReport(profile:ProviderProfile|null,operations:OperationalTools|undefined,mode:(name:string)=>string){
  const local=localOperationalProfile(profile),supported=operationalProviderProfile(profile);
  const worker=operations?.options.worker?.qualification;
  const access=(name:string)=>!operations?.definitions().some(definition=>definition.name===name)?"Unavailable in this launch":!supported?"Choose a supported HAL route":({off:"Permission off",ask:"Available after per-call approval",session:"Available for this session",remember:"Available for this mission",explicit:"Available for this CLI turn"}[mode(name)]??"Permission off");
  return [
    "## Odyssey capability status",
    `- Harness status: ${access(HARNESS_STATUS_TOOL)}. Inspect the selected scope, tools and workflow routes without changing the mission.`,
    `Current HAL route: ${profile?local?"local Ollama (installation verified at tool dispatch)":supported?"configured HTTPS model provider (execution remains local)":"unsupported provider endpoint":"offline mock"}${profile?` · ${profile.model}`:""}.`,
    `- Isolated Python: ${access("odyssey_python")}. Odyssey can execute bounded scripts in a qualified immutable worker when configured.`,
    ...(worker?[`- Docker worker: Python ${worker.pythonVersion}. ${worker.toolInventory?.curlVersion?`curl ${worker.toolInventory.curlVersion} verified in the isolated image.`:"curl version unavailable in this worker receipt."} Target-network isolation is ${worker.checks.noNetwork===true?"verified":"unverified"}; live read-only observations use the approved field engagement.`]:[]),
    `- Public CVE intelligence: ${access("odyssey_cve_lookup")}. ${operations?.options.online?"Live exact-ID NVD/OSV lookup enabled":"Offline advisory cache only; live refresh requires --online-advisories"}. Retrieved facts can extend model training knowledge.`,
    `- Detection verification: ${access("odyssey_verify_detection")}. Checks supplied labeled cases deterministically; actual rule execution needs its own evidence.`,
    "- Authorized assessment: run a scoped field-web engagement for live GET/HEAD observations or a qualified laboratory engagement for its approved tools. CHANDRA checks each action. Local analysis of supplied data uses the local tool grants.",
    "- Findings: deterministic outputs and execution receipts validate specific observations. Applicability and conclusions still require appropriate evidence.",
    ...(!supported?["Choose an installed local Ollama model or configured HTTPS provider (including GLM) in AI Models."]:[]),
    ...(operations?[`Use /explore at the start of a standalone request to expose all granted tools and allow up to ${operations.options.maxSteps??DEFAULT_EXPLORATION_STEPS} tool actions; each has one repair attempt.`]:[]),
    ...(!operations?.options.worker?["No qualified local Docker image was available at launch. Start Docker Desktop and install the worker image described in the README, or pass --chat-worker-image sha256:<qualified-local-image-id>."]:[]),
    ...(!operations||operations.options.awarenessOnly?["Operational chat tools require --chat-tools for standalone CLI chat. Normal workstation launches register offline advisory and detection tools."]:[]),
    ...(operations&&supported?["Manage mission tool grants in Settings → Integrations → Tool permissions."]:[]),
  ].join("\n");
}

const DEFAULT_EXPLORATION_STEPS=4;
const MAX_EXPLORATION_STEPS=8;
/** A turn can complete several actions; each action has at most one repair. */
export class OperationalTurn {
  private completed=0;
  private repair:string|null=null;
  private repaired=false;
  private terminal=false;
  private inFlight=false;
  constructor(readonly steps:number){requireTool(Number.isInteger(steps)&&steps>=1&&steps<=MAX_EXPLORATION_STEPS,"Invalid tool step budget.");}
  remaining(){return this.terminal?0:this.repair?1:this.steps-this.completed;}
  begin(name:string){
    requireTool(!this.inFlight&&this.remaining()>0&&(!this.repair||this.repair===name),"Operational tool budget exhausted or only the failed tool may repair.");
    this.repaired=this.repair!==null;this.inFlight=true;
  }
  finish<T extends {retry?:boolean;unverified?:boolean}>(name:string,result:T){
    requireTool(this.inFlight,"No tool invocation is pending.");this.inFlight=false;
    const retry=!!result.retry&&!this.repaired;
    if(result.unverified||result.retry){this.repair=retry?name:null;this.terminal=!retry;}
    else{this.completed++;this.repair=null;if(name===WORKFLOW_PROPOSAL_TOOL)this.terminal=true;}
    return {...result,retry};
  }
}

export interface OperationalOptions {readonly worker?:PythonWorker;readonly online:boolean;readonly awarenessOnly?:boolean;readonly proposals?:WorkflowProposalDesk;readonly approvedToolNames?:readonly string[];readonly maxSteps?:number;readonly defaultAsk?:boolean;readonly fetchImpl?:typeof fetch;}
export class OperationalTools {
  constructor(private store:MonolithStore,readonly options:OperationalOptions){
    if(options.maxSteps!==undefined)requireTool(Number.isInteger(options.maxSteps)&&options.maxSteps>=1&&options.maxSteps<=MAX_EXPLORATION_STEPS,"Chat tool steps must be between 1 and 8.");
  }
  definitions(){return operationalDefinitions.filter(tool=>(!this.options.awarenessOnly||tool.name===HARNESS_STATUS_TOOL)&&
    (tool.name!==WORKFLOW_PROPOSAL_TOOL||!!this.options.proposals)&&(tool.name!=="odyssey_python"||!!this.options.worker)&&
    (!this.options.approvedToolNames||tool.name===HARNESS_STATUS_TOOL||this.options.approvedToolNames.includes(tool.name)));}
  plan(request:HalModelRequest){
    if(request.mode!=="conversation")return {definitions:[],steps:1};
    const text=request.messages.findLast(message=>message.role==="operator")?.content??"";
    const names=new Set<string>();
    const explore=/^\s*\/explore\b/i.test(text)||/\b(?:use (?:all|any|whatever|the available) tools|explore with tools|multi-step|chain (?:the )?tools)\b/i.test(text);
    if(/\b(?:CVE-\d{4}-\d{4,8}|CVEs?|advisory|advisories|known vulnerabilities|vulnerability (?:intelligence|research|lookup))\b/i.test(text))names.add("odyssey_cve_lookup");
    if(/\b(?:detection|precision|recall|false positives?|false negatives?|labels|confusion matrix)\b/i.test(text))names.add("odyssey_verify_detection");
    const explicitPython=/\b(?:python|script|(?:execute|run) (?:code|program))\b/i.test(text);
    const computation=/\b(?:calculate|compute|parse|count|aggregate|statistics|median|sum)\b/i.test(text);
    const dataAnalysis=/\b(?:analy[sz](?:e|is)|investigate|triage|correlate|inspect|summari[sz]e)\b/i.test(text)&&/\b(?:data|logs?|json|records?|samples?|array|counts?|values?|events?|telemetry|csv)\b/i.test(text);
    const composite=/\b(?:compare|cross-check|correlate|then|each|multiple)\b/i.test(text);
    if(explicitPython||((!names.size||composite)&&(computation||dataAnalysis)))names.add("odyssey_python");
    const awareness=/\b(?:current mission|selected mission|which mission|what mission|mission status|mission scope|mission context|workflow|workflows|harness|odyssey|odyssey_harness_status|docker|container worker|tool bridge|tool access|execution channel|execution tools|worker status|available tools|installed skills|knowledge packs|available skills|extensions|MCP servers|which tools?|what tools|capabilities|run status|engagement status)\b/i.test(text)||/^\s*\/explore\s*$/i.test(text);
    const workflowIntent=/\b(?:how (?:do|can|should) i|what (?:should|can) i|help me (?:choose|start|set up))\b/i.test(text)&&/\b(?:mission|engagement|assessment|pentest|bug bounty|red teaming|investigation|case|odyssey|harness|skills|mcp)\b/i.test(text);
    const investigateScope=request.missionId!=="general"&&!names.size&&/\b(?:investigate|triage|assess|audit|analy[sz]e|review)\b/i.test(text);
    if(awareness||workflowIntent||investigateScope)names.add(HARNESS_STATUS_TOOL);
    const liveAssessment=/\b127\.0\.0\.1\b/.test(text)&&/\b(?:security (?:check|test|assess(?:ment)?)|assess|test|audit|inspect)\b/i.test(text);
    const wantsPlan=!!this.options.proposals&&(/^\s*\/plan\b/i.test(text)||liveAssessment||/\b(?:create|switch|change|set up|start|launch|plan|prepare|begin|run|choose|select)\b/i.test(text)&&/\b(?:mission|workflow|engagement|laboratory|assessment|skills and tools)\b/i.test(text));
    if(wantsPlan){names.clear();names.add(WORKFLOW_PROPOSAL_TOOL);names.add(HARNESS_STATUS_TOOL);}
    if(this.options.approvedToolNames)for(const name of this.options.approvedToolNames)names.add(name);
    const definitions=this.definitions().filter(tool=>(names.has(tool.name)||(explore&&!wantsPlan&&tool.name!==HARNESS_STATUS_TOOL&&tool.name!==WORKFLOW_PROPOSAL_TOOL))&&request.allowedCapabilities?.includes(capability(tool.name))).map(tool=>tool.name===WORKFLOW_PROPOSAL_TOOL?{...tool,description:tool.description+" Eligible reviewed skills: "+JSON.stringify(eligibleWorkflowSkillHints(this.store,text))+" Configured effect tools: "+this.definitions().filter(d=>!d.readOnly&&!d.draftOnly).map(d=>d.name).join(", ")}:tool);
    const cves=new Set([...text.matchAll(/\bCVE-\d{4}-\d{4,8}\b/gi)].map(match=>match[0]!.toUpperCase()));
    const multi=explore||definitions.length>1||cves.size>1||/\b(?:compare|cross-check|correlate|multiple|each)\b/i.test(text);
    return {definitions,steps:multi?this.options.maxSteps??DEFAULT_EXPLORATION_STEPS:1};
  }
  select(request:HalModelRequest){return this.plan(request).definitions;}
  fingerprint(name:string){return {revision:2,maxSteps:this.options.maxSteps??DEFAULT_EXPLORATION_STEPS,online:name==="odyssey_cve_lookup"&&this.options.online,worker:name==="odyssey_python"?this.options.worker?.qualification.environmentDigest:null};}
  capabilities(){return [...this.definitions().map(tool=>capability(tool.name)),...(this.options.online?[PUBLIC_ADVISORY_CAPABILITY]:[])];}
  permitted(request:HalModelRequest,profile:ProviderProfile,agent:string){return agent==="hal"&&request.mode==="conversation"&&request.runId===null&&!!request.allowedCapabilities?.some(cap=>operationalCapabilities.includes(cap as typeof operationalCapabilities[number]))&&operationalProviderProfile(profile)&&!this.store.replayOnly(request.missionId);}
  validate(name:string,input:unknown){requireTool(this.definitions().some(tool=>tool.name===name),"Unconfigured tool.");return validateArguments(name,input);}
  async installed(profile:ProviderProfile,supervisor:ChandraSupervisor,missionId:string,signal?:AbortSignal){
    requireTool(localOperationalProfile(profile),"Operational tool requires the local Ollama route.");
    const transport=createGatedHalTransport({supervisor,store:this.store,...(this.options.fetchImpl?{fetchImpl:this.options.fetchImpl}:{})});
    const r=await transport({url:"http://127.0.0.1:11434/api/tags",method:"GET",headers:{},body:null,timeoutMs:10000,metadata:{missionId,runId:null,conversationId:null,dataClass:"operator-conversation",model:profile.model,operation:"chat-operational-model-inventory"},...(signal?{signal}:{})});
    requireTool(r.ok&&r.response.status===200&&!signal?.aborted,"Installed local model inventory unavailable.");
    const inventory=JSON.parse(await readBoundedResponseText(r.response,128*1024));
    const found=Array.isArray(inventory.models)&&inventory.models.find((m:any)=>m.name===profile.model&&(m.model===undefined||m.model===profile.model)&&typeof m.digest==="string"&&/^[a-f0-9]{64}$/.test(m.digest)&&Number.isSafeInteger(m.size)&&m.size>0&&!m.remote_model&&!m.remote_host);
    requireTool(found,"Operational result needs an installed non-remote local model.");return found.digest as string;
  }
  async pinProvider(profile:ProviderProfile,supervisor:ChandraSupervisor,missionId:string,signal?:AbortSignal){
    requireTool(operationalProviderProfile(profile)&&!signal?.aborted,"Operational model route is unavailable.");
    if(localOperationalProfile(profile))return this.installed(profile,supervisor,missionId,signal);
    // External model weights cannot be independently inventoried. Pin the already
    // selected HTTPS route instead; CHANDRA authorizes every actual provider call.
    return hashCanonicalValue({profile,mode:"configured-https-model"});
  }
  bindExplicit(profile:ProviderProfile,supervisor:ChandraSupervisor,mission:string):import("./utilities.ts").UtilitySelector {
    return request=>{
      if(request.missionId!==mission||!this.permitted(request,profile,"hal"))return null;
      let pin:string|null=null;
      const plan=this.plan(request);const turn=new OperationalTurn(plan.steps);
      const definitions=plan.definitions.map(({name,description,inputSchema})=>({name,description,inputSchema}));
      if(!definitions.length)return null;
      return {definitions,operational:true,maxToolSteps:turn.steps,remainingToolSteps:()=>turn.remaining(),maxArgumentBytes:16384,preflight:async signal=>{pin=await this.pinProvider(profile,supervisor,mission,signal);},call:async(name,input,signal,onTool)=>{
        requireTool(definitions.some(tool=>tool.name===name),"Tool not offered.");turn.begin(name);
        const current=()=>!signal?.aborted&&this.permitted(request,profile,"hal")&&this.store.getMission(mission)!==null;
        requireTool(pin&&current(),"Model route changed.");
        let args:Record<string,unknown>;
        try{args=this.validate(name,input);}catch{onTool?.({kind:"tool",name,state:"blocked"});return turn.finish(name,{result:{status:"invalid-arguments",message:"Repair the tool call using the exact schema. For Python, choose analyze(data) or a script reading JSON stdin."},current,retry:true,unverified:true});}
        onTool?.({kind:"tool",name,state:"running"});
        try{const response=await this.call(name,args,request,profile,supervisor,current,signal,pin);onTool?.({kind:"tool",name,state:"completed"});return turn.finish(name,response);}
        catch(error){onTool?.({kind:"tool",name,state:"blocked"});throw error;}
      }};
    };
  }
  async call(name:string,args:Record<string,unknown>,request:HalModelRequest,profile:ProviderProfile,supervisor:ChandraSupervisor,current:()=>boolean,signal?:AbortSignal,expectedPin?:string,mode:(name:string)=>string=()=>"explicit"){
    requireTool(this.permitted(request,profile,"hal")&&request.allowedCapabilities?.includes(capability(name))&&current()&&!signal?.aborted,"Operational permission unavailable.");
    const missionId=request.missionId;
    const gate=supervisor.authorizeCapability({missionId,runId:null,capability:capability(name),now:new Date().toISOString()});
    this.store.recordAudit({...gate.audit,metadata:{...gate.audit.metadata,tool:name,inputDigest:hashCanonicalValue(args)}});
    requireTool(gate.allowed,"CHANDRA denied operational tool.");
    const modelDigest=await this.pinProvider(profile,supervisor,missionId,signal);
    requireTool(current()&&(!expectedPin||modelDigest===expectedPin),"Operational model route or permission changed.");
    let result:unknown;let retry=false;let unverified=false;let directReply:string|undefined,directNote:string|undefined;
    if(name===WORKFLOW_PROPOSAL_TOOL){
      requireTool(this.options.proposals&&request.mode==="conversation"&&request.proposalScope,"Workflow proposals are unavailable in this chat.");
      try{result=this.options.proposals.draft(missionId,request.proposalScope,args,`${profile.model} · ${new URL(profile.baseUrl).host}`);directReply="Workflow proposal is ready for review. Approve the exact plan in the local workflow approval card to start it.";directNote="Local workflow draft recorded. No mission or workflow action has been executed.";}catch(error){result={status:"invalid-proposal",message:error instanceof Error?error.message.slice(0,200):"Invalid workflow proposal."};retry=true;unverified=true;}
    }else if(name===HARNESS_STATUS_TOOL){
      const topic=args.topic as HarnessStatusTopic;
      const worker=this.options.worker?.qualification;
      result={topic,...(topic==="mission"||topic==="overview"?{mission:currentScope(this.store,missionId),note:"Use the selected mission; exact operator metadata is shown by /whereami or the local /mission brief."}:{}),
        ...(topic==="tools"||topic==="overview"?{tools:operationalDefinitions.map(tool=>({name:tool.name,permission:this.definitions().some(configured=>configured.name===tool.name)?mode(tool.name):"not-configured"})),model:{route:localOperationalProfile(profile)?"local-ollama":"https-provider",model:profile.model,protocol:profile.protocol},publicAdvisoryOnline:this.options.online,explorationSteps:this.options.maxSteps??DEFAULT_EXPLORATION_STEPS,dockerWorker:{qualified:!!worker,networkIsolationVerified:worker?.checks.noNetwork===true},liveAssessment:"Operator-approved read-only field workflow; Docker worker executes isolated input analysis."}:{}),
        ...(topic==="workflows"?{workflows:workflowGuide}:topic==="overview"?{workflowTopics:workflowGuide.map(item=>item.task)}:{}),
        ...(topic==="extensions"||topic==="overview"?{extensions:extensionInventory(this.store),...(topic==="extensions"&&this.options.proposals?{eligibleWorkflowSkills:eligibleWorkflowSkillHints(this.store)}:{}),noteExtensions:"Installation and activation counts; actual reference or tool access still depends on review and the current request."}:{}),};
    }else if(name==="odyssey_verify_detection")result=verifyDetectionCases(args.cases);
    else if(name==="odyssey_cve_lookup"){
      // Exact public IDs may be proposed during explicitly requested public advisory research or exploration.
      const message=request.mode==="conversation"?request.messages.findLast(m=>m.role==="operator")?.content??"":"";
      const id=String(args.id),explicit=[...message.matchAll(/\bCVE-\d{4}-\d{4,8}\b/gi)].some(m=>m[0].toUpperCase()===id);
      const discovery=/^\s*\/explore\b/i.test(message)||(/\b(?:research|look up|lookup|retrieve|find|search for|check|verify)\b/i.test(message)&&/\b(?:CVEs?|public (?:vulnerabilities|advisories)|vulnerability (?:research|lookup|intelligence))\b/i.test(message));
      const lookup=await lookupPublicAdvisory({store:this.store,supervisor,missionId,id,source:args.source as AdvisorySource,online:this.options.online&&(explicit||discovery),current,...(signal?{signal}:{}),...(this.options.fetchImpl?{fetchImpl:this.options.fetchImpl}:{})});
      const record=lookup.record;result={status:lookup.status,stale:lookup.stale,record:record?{id:record.id,source:record.source,retrievedAt:record.retrievedAt,sourceDigest:record.digest,description:record.description,affectedHints:record.affectedHints.slice(0,2),references:record.references.slice(0,2),limitation:record.limitation}:null};
    }else{
      const worker=this.options.worker;requireTool(worker,"Qualified worker unavailable.");
      for(const row of this.store.unresolvedChatPython(missionId)){
        requireTool(worker.recover&&row.environment===worker.qualification.environmentDigest&&Date.now()-Date.parse(row.stamp)>120000,"Prior Python worker outcome unresolved; retry after the recovery window.");
        requireTool(await worker.recover(row.job_id),"Prior isolated worker cleanup could not be verified.");this.store.finishChatPython(missionId,row.job_id,"recovered",null);
      }
      const timeoutMs=Number(args.timeoutMs),maxOutputBytes=Number(args.maxOutputBytes);
      const authoredSource=String(args.source),rawContent=String(args.data),authoredSourceDigest=sha256Digest(authoredSource),contentHash=sha256Digest(rawContent),jobId=randomUUID();
      // The fixed harness calls the one declared entry point inside the qualified
      // guest. It never interprets generated source or inputs on the host.
      const source=args.entrypoint==="script"?`import json as _od_json, sys as _od_sys, io as _od_io\n_od_data=_od_json.load(_od_sys.stdin)[0]['rawContent']\n_od_sys.stdin=_od_io.StringIO(_od_data)\nexec(compile(${JSON.stringify(authoredSource)}, '<odyssey-analysis>', 'exec'), {'__name__':'__main__','__file__':'<odyssey-analysis>'})`:
        `import json as _od_json, sys as _od_sys\n_od_data=_od_json.load(_od_sys.stdin)[0]['rawContent']\n_od_scope={'__name__':'__odyssey_analysis__'}\nexec(compile(${JSON.stringify(authoredSource)}, '<odyssey-analysis>', 'exec'), _od_scope)\n_od_entry=_od_scope.get('analyze')\nif not callable(_od_entry): raise RuntimeError('Define analyze(data) and return the JSON-serializable result.')\n_od_result=_od_entry(_od_data)\nprint(_od_result if isinstance(_od_result,str) else _od_json.dumps(_od_result, allow_nan=False))`;
      const sourceDigest=sha256Digest(source);
      const scriptDigest=hashCanonicalValue({sourceDigest,authoredSourceDigest,contentHash,environment:worker.qualification.environmentDigest,timeoutMs,maxOutputBytes});
      requireTool(current()&&this.store.reserveChatPython(missionId,jobId,worker.qualification.environmentDigest,new Date().toISOString(),scriptDigest),"Unable to reserve isolated analysis.");
      const abort=new AbortController();const stop=()=>abort.abort();signal?.addEventListener("abort",stop,{once:true});
      const authorized=()=>current()&&!abort.signal.aborted&&!signal?.aborted;
      const timer=setInterval(()=>{if(!authorized())stop();},100);
      try{
        requireTool(authorized(),"Python permission expired.");
        const reply=await worker.execute({jobId,scriptDigest,sourceDigest,source,inputs:[{evidenceId:"chat-data",contentHash,rawContent}],timeoutMs,maxOutputBytes},abort.signal,authorized);
        requireTool(reply.cleanupVerified===true&&typeof reply.stdout==="string"&&typeof reply.stderr==="string"&&Buffer.byteLength(reply.stdout+reply.stderr)<=maxOutputBytes&&Number.isSafeInteger(reply.durationMs)&&reply.durationMs>=0&&["succeeded","failed","timed-out","cancelled","output-limit","worker-error"].includes(reply.status)&&(reply.exitCode===null||(Number.isSafeInteger(reply.exitCode)&&reply.exitCode>=0&&reply.exitCode<=255))&&(reply.status!=="succeeded"||reply.exitCode===0),"Worker result or cleanup unverified.");
        const resultDigest=hashCanonicalValue(reply);
        this.store.finishChatPython(missionId,jobId,"completed",resultDigest);
        const empty=reply.status==="succeeded"&&!reply.stdout.trim();
        const lastMessage=request.mode==="conversation"?request.messages.findLast(m=>m.role==="operator")?.content??"":"";
        const direct=this.plan(request).steps===1&&request.mode==="conversation"&&request.responseFormat==="json-object"&&/(?:actual|exact|verified) (?:python|tool) (?:stdout|output|result)/i.test(lastMessage);
        if(direct&&reply.status==="succeeded"&&!empty){
          try{const parsed=strictJson(reply.stdout,maxOutputBytes);if(object(parsed))directReply=JSON.stringify(parsed);}catch{/* A valid object is required for exact delivery. */}
        }
        const needsOutput=empty||(direct&&reply.status==="succeeded"&&!directReply);
        const fullReceipt={jobId,sourceDigest,authoredSourceDigest,inputDigest:contentHash,resultDigest,environmentDigest:worker.qualification.environmentDigest,...reply};
        this.store.recordAudit({auditId:randomUUID(),missionId,runId:null,category:"validation",action:"chat.python-receipt",decision:"allow",reasonCode:"isolated-worker-receipt",reason:"Worker result and cleanup verified.",decidedAt:new Date().toISOString(),metadata:{jobId,sourceDigest,authoredSourceDigest,inputDigest:contentHash,resultDigest,environmentDigest:worker.qualification.environmentDigest,status:reply.status,cleanupVerified:true,receiptDigest:hashCanonicalValue(fullReceipt)}});
        // Only requested output and a receipt digest return to the model. The
        // remote route never receives raw stderr, failed stdout, or guest/host details.
        const errorType=/\b(SyntaxError|TypeError|KeyError|ValueError|NameError|IndexError|ImportError|ModuleNotFoundError|AttributeError|ZeroDivisionError|OverflowError|RuntimeError|JSONDecodeError):/.exec(reply.stderr)?.[1]??"ExecutionError";
        result={status:reply.status,resultDigest,...(reply.status==="succeeded"?{stdout:reply.stdout}:localOperationalProfile(profile)?{stderr:reply.stderr}:{errorType}),...(needsOutput?{verification:"missing-output",message:"Return the requested JSON result."}:reply.status==="failed"?{message:"Repair the source and ensure its input shape and entrypoint match the supplied JSON data."}:{verification:"execution-receipt"})};
        unverified=reply.status!=="succeeded"||needsOutput;
        retry=(reply.status==="failed"||needsOutput)&&authorized();
      }catch(error){this.store.finishChatPython(missionId,jobId,"unknown",null);throw error;}
      finally{clearInterval(timer);signal?.removeEventListener("abort",stop);}
    }
    requireTool(current()&&!signal?.aborted&&await this.pinProvider(profile,supervisor,missionId,signal)===modelDigest,"Model route or permission changed before result delivery.");
    this.store.recordAudit({auditId:randomUUID(),missionId,runId:null,category:"validation",action:"chat.operational-result",decision:"allow",reasonCode:"operational-receipt",reason:"Bounded operational result recorded.",decidedAt:new Date().toISOString(),metadata:{tool:name,inputDigest:hashCanonicalValue(args),resultDigest:hashCanonicalValue(result)}});
    return {result,current,retry,...(unverified?{unverified:true}:{}),...(directReply?{directReply}:{}),...(directNote?{directNote}:{})};
  }
}
