import {Buffer} from "node:buffer";

import {randomUUID} from "node:crypto";
import {smartPipeOutput} from "../ae35/smart-pipe.ts";
import {sha256Digest,hashCanonicalValue,checkActionTextAgainstExclusions,extractSurfaceFromToolOutput} from "../contracts/index.ts";
import {workerToolSummary} from "../contracts/worker-tools.ts";
import {strictJson} from "../extensions/defensive-import.ts";
import {CHAT_ADVISORY_CAPABILITY,CHAT_ADVISORY_SEARCH_CAPABILITY,CHAT_DETECTION_CAPABILITY,CHAT_PYTHON_CAPABILITY,CHAT_COMMAND_CAPABILITY,CHAT_HARNESS_STATUS_CAPABILITY,CHAT_WORKFLOW_PROPOSAL_CAPABILITY,CHAT_MCP_CAPABILITY,PUBLIC_ADVISORY_CAPABILITY,PUBLIC_ADVISORY_DATA_CLASS,PUBLIC_ADVISORY_SEARCH_DATA_CLASS,PUBLIC_ADVISORY_HOSTS} from "../chandra/policy.ts";
import {persistChatToolEvidence} from "../harness/chat-evidence.ts";
import type {OperationalMcpRegistry} from "./operational-registry.ts";
import type {ChandraSupervisor} from "../chandra/index.ts";
import type {MonolithStore} from "../monolith/index.ts";
import type {PythonWorker} from "../execution/python-worker.ts";
import type {HalModelRequest} from "../hal/types.ts";
import type {ProviderProfile} from "../hal/provider/profile.ts";
import {createGatedHalTransport} from "../harness/provider.ts";
import {readBoundedResponseText} from "../hal/provider/transport.ts";
import {WORKFLOW_PROPOSAL_TOOL,eligibleWorkflowSkillHints,type WorkflowProposalDesk} from "../harness/workflow-proposals.ts";
import {HARNESS_STATUS_TOOL,currentScope,extensionInventory,workflowGuide,type HarnessStatusTopic} from "../harness/runtime-awareness.ts";
import {advisoryIdPattern,lookupPublicAdvisory,advisorySearchRequest,searchPublicAdvisories,ADVISORY_ECOSYSTEMS,type AdvisorySource,type AdvisorySearchKind} from "../knowledge/public-advisories.ts";

export const operationalCapabilities=[CHAT_ADVISORY_CAPABILITY,CHAT_ADVISORY_SEARCH_CAPABILITY,CHAT_DETECTION_CAPABILITY,CHAT_PYTHON_CAPABILITY,CHAT_COMMAND_CAPABILITY,CHAT_HARNESS_STATUS_CAPABILITY,CHAT_WORKFLOW_PROPOSAL_CAPABILITY,CHAT_MCP_CAPABILITY] as const;
export const publicAdvisoryPolicy={optIn:true,allowedHosts:[...PUBLIC_ADVISORY_HOSTS],allowedDataClasses:[PUBLIC_ADVISORY_DATA_CLASS,PUBLIC_ADVISORY_SEARCH_DATA_CLASS]};
const COMMAND_OUTPUT=16384;
const PYTHON_OUTPUT=32768;
const DEFAULT_PYTHON_TIMEOUT_MS=60000;
export type ToolDefinition={readonly name:string;readonly title:string;readonly description:string;readonly inputSchema:object;readonly readOnly?:true;readonly draftOnly?:true;/** Runs inside the qualified worker: granted for the session by default instead of asking per call. */readonly isolated?:true};
export const operationalDefinitions:readonly ToolDefinition[]=[
 {name:WORKFLOW_PROPOSAL_TOOL,title:"Propose approved workflow",description:"Draft a mission create/switch/current action and workflow for the operator to approve. Use harness status extensions for eligible skill IDs, and tools for configured tool names. Prepare only selects a mission; chat starts an investigation; fixture runs a registered domain; lab creates a dedicated reviewed engagement and selects its own methods and tools. IMPORTANT: When the operator asks to pentest, scan, or test a live or local target (e.g. OWASP Juice Shop or http://host.docker.internal:3000) directly in chat, run odyssey_command / odyssey_python immediately instead of proposing a synthetic lab or workflow card. A live field survey is never proposed: the operator names its origins in the workstation Start panel or with `odyssey engagement start <origin>`. Drafting never starts work.",inputSchema:{type:"object",properties:{missionMode:{type:"string",enum:["current","create","switch"]},missionId:{type:"string",maxLength:128},title:{type:"string",maxLength:120},objective:{type:"string",maxLength:1200,description:"Concise task and exact supplied inputs; no inferred conclusions."},family:{type:"string",enum:["red-teaming","penetration-testing","blue-teaming","purple-teaming"]},workflow:{type:"string",enum:["prepare","chat","fixture","lab-fixture","lab-python","lab-web"]},skills:{type:"array",maxItems:6,items:{type:"string"}},tools:{type:"array",maxItems:6,items:{type:"string"}},domainId:{type:"string"},questionId:{type:"string"},fixtureDir:{type:"string"}},required:["missionMode","objective","workflow"],additionalProperties:false},draftOnly:true},
 {name:HARNESS_STATUS_TOOL,title:"Current harness status",description:"Read detailed selected scope, run-state counts, granted tool availability, catalogue counts or supported workflow routes. Current mission scope, worker tools, and enabled MCPs are already pre-injected in your system/tool descriptions — only call this if you need full extension/workflow details or the operator asks about harness state.",inputSchema:{type:"object",properties:{topic:{type:"string",enum:["mission","tools","workflows","extensions","overview"]}},required:["topic"],additionalProperties:false},readOnly:true},
 {name:"odyssey_python",title:"Isolated Python",description:"Run Python inside Odyssey's isolated Docker worker. No host files and no host shell: everything a script reaches stays inside the worker's container. Default function entrypoint: define analyze(data), where data is JSON text; parse it and return a serializable result. Alternatively choose entrypoint script, read the supplied JSON text from stdin, and print results. data is optional and defaults to \"{}\". Network: when direct network access is available (Docker bridge), NEVER use 127.0.0.1, localhost, or 0.0.0.0 to reach local apps or other Docker containers on the operator's host (such as OWASP Juice Shop on port 3000) — inside this container those point to the empty worker itself; ALWAYS use http://host.docker.internal:<PORT> instead. The image's tools (see the report) run as subprocesses; install a missing Python package with pip install --target /odyssey-tools/py and add that directory to sys.path. Default 60s and 16 KiB output; request larger bounded limits (up to 10 minutes and 64 KiB output) only when needed.",inputSchema:{type:"object",properties:{source:{type:"string",maxLength:65536},data:{type:"string",maxLength:65536,description:"Optional JSON text whose shape matches the source (defaults to \"{}\")"},entrypoint:{type:"string",enum:["function","script"]},timeoutMs:{type:"integer",minimum:100,maximum:600000},maxOutputBytes:{type:"integer",minimum:128,maximum:65536}},required:["source"],additionalProperties:false},isolated:true},
  {name:"odyssey_command",title:"Run a shell command",description:"Run one shell line inside Odyssey's isolated Docker worker. No host files and no host shell: everything the command reaches stays inside the worker's container. Default 60 seconds and 16 KiB of output; request larger bounded limits (up to 10 minutes and 64 KiB) only when needed. Network: when direct network access is available (Docker bridge), NEVER use 127.0.0.1, localhost, or 0.0.0.0 to reach local apps or other Docker containers on the operator's host (such as OWASP Juice Shop on port 3000) — inside this container those point to the empty worker itself; ALWAYS use http://host.docker.internal:<PORT> instead (e.g. curl http://host.docker.internal:3000). The image's tools are listed in the capability report; install a missing Python package with pip install --target /odyssey-tools/py. The command's stdout and stderr return as data.",inputSchema:{type:"object",properties:{command:{type:"string",maxLength:16384},timeoutMs:{type:"integer",minimum:100,maximum:600000},maxOutputBytes:{type:"integer",minimum:128,maximum:65536}},required:["command"],additionalProperties:false},isolated:true},
 {name:"odyssey_cve_lookup",title:"Public CVE lookup",description:"Retrieve a compact public advisory for an exact CVE ID from the selected source. Uses local cache; online refresh requires explicit public advisory mode and an operator-named ID or advisory research/exploration request. Applicability needs installed-build evidence.",inputSchema:{type:"object",properties:{id:{type:"string",pattern:advisoryIdPattern.source},source:{type:"string",enum:["nvd","osv"]}},required:["id","source"],additionalProperties:false}},
 {name:"odyssey_advisory_search",title:"Public advisory search",description:"Search public vulnerability records by keyword (NVD) or by open-source package name and ecosystem (OSV). Returns CVE or OSV ids, a short summary and, for a package, the versions that fix each record. Send a product or package name, never response content. Public data only; applicability to the target needs separate evidence.",inputSchema:{type:"object",properties:{kind:{type:"string",enum:["keyword","product"]},query:{type:"string",minLength:2,maxLength:160},ecosystem:{type:"string",enum:[...ADVISORY_ECOSYSTEMS]}},required:["kind","query"],additionalProperties:false}},
 {name:"odyssey_verify_detection",title:"Verify supplied detection cases",description:"Independently count exact supplied expected and observed boolean detection cases, report false-positive and false-negative labels and precision/recall. Include every case label.",inputSchema:{type:"object",properties:{cases:{type:"array",minItems:1,maxItems:64,items:{type:"object",properties:{id:{type:"string",maxLength:96},expected:{type:"boolean"},observed:{type:"boolean"}},required:["id","expected","observed"],additionalProperties:false}}},required:["cases"],additionalProperties:false}},
 {name:"odyssey_mcp_list",title:"List installed MCP servers & tools",description:"List operator-installed executable MCP servers (such as Cybermes, Caveman, Filesystem, Burp, or custom MCPs) and inspect the exact tool names, descriptions, and JSON input schemas of a chosen server via tools/list.",inputSchema:{type:"object",properties:{server:{type:"string",maxLength:64,description:"Optional MCP server ID (e.g. \"cybermes\") to probe its exact tool definitions and schemas. Omit to list all detected/enabled MCP servers."}},additionalProperties:false},readOnly:true},
 {name:"odyssey_mcp_call",title:"Invoke an MCP server tool",description:"Call a tool on an enabled local or remote MCP server (such as Cybermes: cybermes_http_probe, cybermes_fuzz_endpoints, cybermes_nuclei_scan, cybermes_recon_crawl, cybermes_nmap_scan, cybermes_subdomain_discovery, cybermes_list_skills, cybermes_get_skill, cybermes_search_knowledge, cybermes_scan_secrets, etc., or any other enabled MCP). Call odyssey_mcp_list first if you need exact parameter schemas.",inputSchema:{type:"object",properties:{server:{type:"string",minLength:1,maxLength:64,description:"Enabled MCP server ID (e.g. \"cybermes\")."},tool:{type:"string",minLength:1,maxLength:128,description:"Exact MCP tool name (e.g. \"cybermes_http_probe\")."},arguments:{type:"object",description:"JSON object of arguments matching the MCP tool's inputSchema."}},required:["server","tool"],additionalProperties:false},isolated:true},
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
    requireTool(Object.keys(input).every(key=>["source","data","entrypoint","timeoutMs","maxOutputBytes"].includes(key))&&typeof input.source==="string"&&input.source.length>0&&Buffer.byteLength(input.source)<=65536,"Invalid bounded Python input.");
    const data=input.data===undefined?"{}":typeof input.data==="string"?input.data:JSON.stringify(input.data);
    requireTool(typeof data==="string"&&Buffer.byteLength(data)<=65536,"Invalid bounded Python data.");strictJson(data,65536);
    const entrypoint=input.entrypoint??"function",timeoutMs=input.timeoutMs??DEFAULT_PYTHON_TIMEOUT_MS,maxOutputBytes=input.maxOutputBytes??PYTHON_OUTPUT;
    requireTool((entrypoint==="function"||entrypoint==="script")&&typeof timeoutMs==="number"&&Number.isInteger(timeoutMs)&&timeoutMs>=100&&timeoutMs<=600000&&typeof maxOutputBytes==="number"&&Number.isInteger(maxOutputBytes)&&maxOutputBytes>=128&&maxOutputBytes<=65536,"Invalid bounded Python entrypoint or execution limits.");
    return {source:input.source,data,entrypoint,timeoutMs,maxOutputBytes};
  }else if(name==="odyssey_command"){
    requireTool(Object.keys(input).every(key=>["command","timeoutMs","maxOutputBytes"].includes(key))&&typeof input.command==="string"&&input.command.trim().length>0&&input.command.length<=16384&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input.command),"A shell command is one to sixteen thousand characters of text without control characters.");
    const timeoutMs=input.timeoutMs??60000,maxOutputBytes=input.maxOutputBytes??COMMAND_OUTPUT;
    requireTool(typeof timeoutMs==="number"&&Number.isInteger(timeoutMs)&&timeoutMs>=100&&timeoutMs<=600000&&typeof maxOutputBytes==="number"&&Number.isInteger(maxOutputBytes)&&maxOutputBytes>=128&&maxOutputBytes<=65536,"Invalid command execution limits.");
    return {command:input.command,timeoutMs,maxOutputBytes};
  }else if(name==="odyssey_cve_lookup"){
    requireTool(exact(input,["id","source"])&&typeof input.id==="string"&&advisoryIdPattern.test(input.id)&&(input.source==="nvd"||input.source==="osv"),"Exact public CVE identifier and source required.");
  }else if(name==="odyssey_advisory_search"){
    requireTool((input.kind==="keyword"||input.kind==="product")&&typeof input.query==="string"&&(input.kind==="keyword"||typeof input.ecosystem==="string"),"Keyword or product search required.");
    try{advisorySearchRequest(input.kind as AdvisorySearchKind,String(input.query),input.ecosystem===undefined?undefined:String(input.ecosystem));}catch(error){requireTool(false,(error as Error).message);}
  }else if(name==="odyssey_verify_detection"){
    requireTool(exact(input,["cases"]),"Invalid detection tool input.");verifyDetectionCases(input.cases);
  }else if(name==="odyssey_mcp_list"){
    requireTool(Object.keys(input).every(key=>key==="server")&&(input.server===undefined||(typeof input.server==="string"&&/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(input.server))),"Optional valid MCP server ID expected.");
    return input.server===undefined?{}:{server:String(input.server).toLowerCase()};
  }else if(name==="odyssey_mcp_call"){
    requireTool(Object.keys(input).every(key=>["server","tool","arguments"].includes(key))&&typeof input.server==="string"&&/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(input.server)&&typeof input.tool==="string"&&/^[a-zA-Z0-9._:/-]{1,128}$/.test(input.tool)&&(input.arguments===undefined||object(input.arguments)),"Provide server ID, tool name, and optional JSON object arguments.");
    return {server:String(input.server).toLowerCase(),tool:String(input.tool),arguments:object(input.arguments)?input.arguments:{}};
  }else throw Error("Unknown operational tool.");
  return input;
}
const capability=(name:string)=>name==="odyssey_mcp_list"||name==="odyssey_mcp_call"?CHAT_MCP_CAPABILITY:name==="odyssey_advisory_search"?CHAT_ADVISORY_SEARCH_CAPABILITY:name===WORKFLOW_PROPOSAL_TOOL?CHAT_WORKFLOW_PROPOSAL_CAPABILITY:name===HARNESS_STATUS_TOOL?CHAT_HARNESS_STATUS_CAPABILITY:name==="odyssey_python"?CHAT_PYTHON_CAPABILITY:name==="odyssey_command"?CHAT_COMMAND_CAPABILITY:name==="odyssey_cve_lookup"?CHAT_ADVISORY_CAPABILITY:CHAT_DETECTION_CAPABILITY;
export function localOperationalProfile(profile:ProviderProfile|null){
  if(!profile||profile.id!=="local-openai"||profile.protocol!=="openai-compatible"||/(?:^|[-:])cloud$/i.test(profile.model))return false;
  try {const u=new URL(profile.baseUrl);return u.origin==="http://127.0.0.1:11434"&&u.pathname.replace(/\/$/,"")==="/v1"&&!u.search&&!u.hash&&!u.username&&!u.password;}catch{return false;}
}
/** Loopback OpenAI-compatible servers outside Ollama's exact default port (LM Studio, MLX, llama.cpp, vLLM, custom local profiles). */
export function localLoopbackProfile(profile:ProviderProfile|null){
  if(!profile||profile.protocol!=="openai-compatible"||!profile.model||/(?:^|[-:])cloud$/i.test(profile.model))return false;
  if(profile.id==="local-openai")return false;
  try {
    const u=new URL(profile.baseUrl);
    const loopback=u.hostname==="127.0.0.1"||u.hostname==="localhost"||u.hostname==="[::1]"||u.hostname==="::1";
    return (u.protocol==="http:"||u.protocol==="https:")&&loopback&&!u.search&&!u.hash&&!u.username&&!u.password;
  }catch{return false;}
}
/** Local Ollama retains its installed-model check; other local loopback servers and HTTPS providers use their approved route. */
export function operationalProviderProfile(profile:ProviderProfile|null){
  if(localOperationalProfile(profile)||localLoopbackProfile(profile))return true;
  if(!profile||profile.id==="local-openai"||!profile.model||!["openai-compatible","anthropic"].includes(profile.protocol))return false;
  try {const url=new URL(profile.baseUrl);return url.protocol==="https:"&&!url.username&&!url.password&&!url.search&&!url.hash;}catch{return false;}
}
/** Recognize explicit questions about this session; keep ordinary work on the normal model path. */
export function operationalStatusQuestion(message:string){
  const text=message.trim().toLowerCase().replace(/[?.!]+$/g, "");
  return text==="/capabilities" || /^(?:what (?:are|is) (?:your|the|this session(?:'s)?) (?:current |hard )?(?:capabilities|limitations|limits|tools|restrictions)|what (?:can you do|tools (?:can you use|do you have))|(?:list|describe|explain|show)(?: me)? (?:your|the|current) (?:current |hard )?(?:capabilities|limitations|limits|tools)|do you have (?:any )?(?:live tools|tool access|code execution|internet access|cve access))(?: (?:right now|at the moment|in this (?:session|chat)|in odyssey|today))?$/.test(text);
}

export function operationalCapabilityReport(profile:ProviderProfile|null,operations:OperationalTools|undefined,mode:(name:string)=>string){
  const local=localOperationalProfile(profile),loopback=localLoopbackProfile(profile),supported=operationalProviderProfile(profile);
  const worker=operations?.options.worker?.qualification;
  const access=(name:string)=>!operations?.definitions().some(definition=>definition.name===name)?"Unavailable in this launch":!supported?"Choose a supported HAL route":({off:"Permission off",ask:"Available after per-call approval",session:"Available for this session",remember:"Available for this mission",explicit:"Available for this CLI turn"}[mode(name)]??"Permission off");
  return [
    "## Odyssey capability status",
    `- Harness status: ${access(HARNESS_STATUS_TOOL)}. Inspect the selected scope, tools and workflow routes without changing the mission.`,
    `Current HAL route: ${profile?local?"local Ollama (installation verified at tool dispatch)":loopback?"local OpenAI-compatible server (loopback)":supported?"configured HTTPS model provider (execution remains local)":"unsupported provider endpoint":"offline mock"}${profile?` · ${profile.model}`:""}.`,
    `- Isolated Python: ${access("odyssey_python")}. Odyssey can execute bounded scripts in a qualified immutable worker when configured.`,
    ...(worker?[`- Docker worker: Python ${worker.pythonVersion}. ${workerToolSummary(worker.toolInventory?.tools ?? {})} verified in the isolated image. Offline-job isolation is ${worker.checks.noNetwork===true?"verified":"unverified"}. Direct network for chat Python and shell commands is ${worker.checks.bridgeNetwork===true?"available on the container's default Docker network: the operator's own machine is host.docker.internal, public sites by their host name":"unavailable on this worker"}; installed tools: ${worker.checks.commandShell===true?"curl, ffuf, dirb, sqlmap and Python run from a script or a shell command":"not verified"}.`]:[]),
    `- Shell command: ${access("odyssey_command")}. One shell line inside the qualified Docker worker when configured; stdout and stderr return as data, within the job's output limit.`,
    ...(operations?.options.mcpRegistry?[`- Operational MCP servers: ${access("odyssey_mcp_call")}. Enabled: ${operations.options.mcpRegistry.listServers().filter(s=>s.enabled).map(s=>`${s.id} (${s.transport})`).join(", ")||"none (enable discovered MCPs in Settings → Integrations)"}.`]:[]),
    `- Advisory search: ${access("odyssey_advisory_search")}. ${operations?.options.online?"Keyword search on NVD and package search on OSV return public records for a product or package name the operator or the model supplies; each request is audited":"Disabled while offline; online advisories enable it"}. Applicability to the target is not verified.`,
    `- Public CVE intelligence: ${access("odyssey_cve_lookup")}. ${operations?.options.online?"Live exact-ID NVD/OSV lookup enabled":"Offline advisory cache only; live refresh requires --online-advisories"}. Retrieved facts can extend model training knowledge.`,
    `- Detection verification: ${access("odyssey_verify_detection")}. Checks supplied labeled cases deterministically; actual rule execution needs its own evidence.`,
    "- Authorized assessment: a field survey of an origin the operator owns starts from the workstation Start panel or with `odyssey engagement start <origin>`; the operator names the origin and nothing in chat starts one. A qualified laboratory engagement runs its approved tools. CHANDRA checks each action. Local analysis of supplied data uses the local tool grants.",
    "- Findings: deterministic outputs and execution receipts validate specific observations. Applicability and conclusions still require appropriate evidence.",
    ...(!supported?["Choose an installed local Ollama model or configured HTTPS provider (including GLM) in AI Models."]:[]),
    ...(operations?[`Every turn offers all granted tools; a turn allows up to ${operations.options.maxSteps??DEFAULT_EXPLORATION_STEPS} tool actions, each with up to ${operations.options.maxRepairs??DEFAULT_MAX_REPAIRS} repair attempts.`]:[]),
    ...(!operations?.options.worker?["No qualified local Docker image was available at launch. Start Docker Desktop and install the worker image described in the README, or pass --chat-worker-image sha256:<qualified-local-image-id>."]:[]),
    ...(!operations||operations.options.awarenessOnly?["Operational chat tools require --chat-tools for standalone CLI chat. Normal workstation launches register offline advisory and detection tools."]:[]),
    ...(operations&&supported?["Manage mission tool grants in Settings → Integrations → Tool permissions."]:[]),
  ].join("\n");
}

const DEFAULT_EXPLORATION_STEPS=8;
const ASSESSMENT_MISSION_STEPS=12;
const MAX_EXPLORATION_STEPS=24;
const DEFAULT_MAX_REPAIRS=3;
const MAX_REPAIRS_LIMIT=5;

function repairCompanionTools(name:string):readonly string[]{
  // Allow installing missing Python modules or checking environment via odyssey_command while repairing Python (and vice versa).
  if(name==="odyssey_python")return ["odyssey_python","odyssey_command"];
  if(name==="odyssey_command")return ["odyssey_command","odyssey_python"];
  return [name];
}

/** A turn can complete several actions; each action has bounded repair attempts (default 3) so scripts can recover from missing modules, timeouts, or minor errors. */
export class OperationalTurn {
  private completed=0;
  private repairTools:readonly string[]|null=null;
  private repairAttempts=0;
  private terminal=false;
  private inFlight=false;
  constructor(readonly steps:number,readonly maxRepairs:number=DEFAULT_MAX_REPAIRS){
    requireTool(Number.isInteger(steps)&&steps>=1&&steps<=MAX_EXPLORATION_STEPS,"Invalid tool step budget.");
    requireTool(Number.isInteger(maxRepairs)&&maxRepairs>=1&&maxRepairs<=MAX_REPAIRS_LIMIT,"Invalid tool repair budget.");
  }
  remaining(){return this.terminal?0:this.repairTools?(this.repairTools.length>1?Math.min(2,Math.max(1,this.steps-this.completed)):1):this.steps-this.completed;}
  begin(name:string){
    requireTool(!this.inFlight&&this.remaining()>0&&(!this.repairTools||this.repairTools.includes(name)),"Operational tool budget exhausted or only the failed tool may repair.");
    this.inFlight=true;
  }
  finish<T extends {retry?:boolean;unverified?:boolean}>(name:string,result:T){
    requireTool(this.inFlight,"No tool invocation is pending.");this.inFlight=false;
    if(result.unverified||result.retry){
      this.repairAttempts++;
      const retry=!!result.retry&&this.repairAttempts<=this.maxRepairs;
      const tools=retry?repairCompanionTools(name):null;
      this.repairTools=tools;
      this.terminal=!retry;
      return {...result,retry,...(tools?{repairTools:tools}:{})};
    }
    this.completed++;
    this.repairTools=null;
    this.repairAttempts=0;
    if(name===WORKFLOW_PROPOSAL_TOOL)this.terminal=true;
    return {...result,retry:false};
  }
}

export interface OperationalOptions {readonly worker?:PythonWorker;readonly mcpRegistry?:OperationalMcpRegistry;readonly online:boolean;readonly awarenessOnly?:boolean;readonly proposals?:WorkflowProposalDesk;readonly approvedToolNames?:readonly string[];readonly maxSteps?:number;readonly maxRepairs?:number;readonly defaultAsk?:boolean;readonly fetchImpl?:typeof fetch;}
export function summarizeToolInput(name:string,args:Record<string,unknown>):string|undefined{
  if(name==="odyssey_command"&&typeof args.command==="string")return `$ ${args.command.trim().slice(0,220)}`;
  if(name==="odyssey_python"&&typeof args.source==="string"){
    const firstLine=args.source.split("\n").map(l=>l.trim()).find(l=>l&&!l.startsWith("#"))??"python script";
    return `${args.entrypoint==="script"?"python (script)":"python (analyze)"} · ${firstLine.slice(0,180)}`;
  }
  if(name==="odyssey_mcp_list")return typeof args.server==="string"?`server=${args.server}`:"all servers";
  if(name==="odyssey_mcp_call"&&typeof args.server==="string"&&typeof args.tool==="string")return `${args.server} · ${args.tool}`.slice(0,220);
  if(name==="odyssey_advisory_search"){
    const parts=[typeof args.kind==="string"?args.kind:"",typeof args.query==="string"?args.query:"",typeof args.ecosystem==="string"?`(${args.ecosystem})`:""].filter(Boolean);
    return parts.join(" ").slice(0,180)||undefined;
  }
  if(name==="odyssey_cve_lookup"&&typeof args.id==="string")return args.id;
  if(name===HARNESS_STATUS_TOOL&&typeof args.topic==="string")return `topic=${args.topic}`;
  return undefined;
}

export function summarizeToolOutput(res:unknown):string|undefined{
  if(!res||typeof res!=="object")return undefined;
  const r=res as Record<string,unknown>;
  const chunks:string[]=[];
  if(typeof r.exitCode==="number")chunks.push(`exit ${r.exitCode}`);
  if(typeof r.stdout==="string"&&r.stdout.trim())chunks.push(r.stdout.trim());
  if(typeof r.stderr==="string"&&r.stderr.trim())chunks.push(`[stderr]\n${r.stderr.trim()}`);
  if(chunks.length>0)return chunks.join("\n").slice(0,1400);
  try{return JSON.stringify(res,null,2).slice(0,1400);}catch{return undefined;}
}

export class OperationalTools {
  constructor(private store:MonolithStore,readonly options:OperationalOptions){
    if(options.maxSteps!==undefined)requireTool(Number.isInteger(options.maxSteps)&&options.maxSteps>=1&&options.maxSteps<=MAX_EXPLORATION_STEPS,`Chat tool steps must be between 1 and ${MAX_EXPLORATION_STEPS}.`);
    if(options.maxRepairs!==undefined)requireTool(Number.isInteger(options.maxRepairs)&&options.maxRepairs>=1&&options.maxRepairs<=MAX_REPAIRS_LIMIT,`Chat tool repairs must be between 1 and ${MAX_REPAIRS_LIMIT}.`);
  }
  definitions(){return operationalDefinitions.filter(tool=>(!this.options.awarenessOnly||tool.name===HARNESS_STATUS_TOOL)&&
    (tool.name!==WORKFLOW_PROPOSAL_TOOL||!!this.options.proposals)&&(tool.name!=="odyssey_python"||!!this.options.worker)&&(tool.name!=="odyssey_command"||!!this.options.worker)&&(tool.name!=="odyssey_advisory_search"||this.options.online)&&
    ((tool.name!=="odyssey_mcp_list"&&tool.name!=="odyssey_mcp_call")||!!this.options.mcpRegistry)&&
    (!this.options.approvedToolNames||tool.name===HARNESS_STATUS_TOOL||this.options.approvedToolNames.includes(tool.name)));}
  /** Every turn offers every tool the mission grants; the model chooses from the descriptions.
   * Permission mode, operator grants and request capabilities are applied elsewhere, never by wording. */
  plan(request:HalModelRequest){
    if(request.mode!=="conversation")return {definitions:[],steps:1};
    const text=request.messages.findLast(message=>message.role==="operator")?.content??"";
    const enabledMcps=this.options.mcpRegistry?this.options.mcpRegistry.listServers().filter(s=>s.enabled):[];
    const formatMcpServer=(s:typeof enabledMcps[number])=>{
      if(!s.cachedTools?.length)return `${s.id} (unprobed)`;
      const sigs=s.cachedTools.slice(0,18).map(t=>t.params?`${t.name}(${t.params.join(",")})`:t.name).join(", ");
      return `${s.id} (${s.cachedTools.length} tools: ${sigs})`;
    };
    const mcpHint=enabledMcps.length>0
      ? " Enabled MCP servers right now: "+enabledMcps.map(formatMcpServer).join("; ")+". Call odyssey_mcp_call directly using these exact tool names and required(*) params; only call odyssey_mcp_list if a tool or full schema is missing."
      : "";
    const workerQual=this.options.worker?.qualification;
    const workerHint=workerQual
      ? ` Worker ready (Python ${workerQual.pythonVersion}; ${workerToolSummary(workerQual.toolInventory?.tools??{})}; bridge=${workerQual.checks.bridgeNetwork===true?"yes":"no"}).`
      : "";
    const definitions=this.definitions().filter(tool=>request.allowedCapabilities?.includes(capability(tool.name))).map(tool=>{
      if(tool.name===WORKFLOW_PROPOSAL_TOOL)return {...tool,description:tool.description+" Eligible reviewed skills: "+JSON.stringify(eligibleWorkflowSkillHints(this.store,text))+" Configured effect tools: "+this.definitions().filter(d=>!d.readOnly&&!d.draftOnly).map(d=>d.name).join(", ")};
      if((tool.name==="odyssey_mcp_list"||tool.name==="odyssey_mcp_call")&&mcpHint)return {...tool,description:tool.description+mcpHint};
      if((tool.name==="odyssey_command"||tool.name==="odyssey_python")&&workerHint)return {...tool,description:tool.description+workerHint};
      return tool;
    });
    const missionFamily=this.store.getMission(request.missionId)?.missionFamily??null;
    const defaultSteps=missionFamily==="penetration-testing"||missionFamily==="red-teaming"||missionFamily==="purple-teaming"?ASSESSMENT_MISSION_STEPS:DEFAULT_EXPLORATION_STEPS;
    return {definitions,steps:this.options.maxSteps??defaultSteps};
  }
  select(request:HalModelRequest){return this.plan(request).definitions;}
  fingerprint(name:string){return {revision:2,maxSteps:this.options.maxSteps??DEFAULT_EXPLORATION_STEPS,online:(name==="odyssey_cve_lookup"||name==="odyssey_advisory_search")&&this.options.online,worker:(name==="odyssey_python"||name==="odyssey_command")?this.options.worker?.qualification.environmentDigest:null};}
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
      const plan=this.plan(request);const turn=new OperationalTurn(plan.steps,this.options.maxRepairs);
      const definitions=plan.definitions.map(({name,description,inputSchema})=>({name,description,inputSchema}));
      if(!definitions.length)return null;
      let callSeq=0;
      return {definitions,operational:true,maxToolSteps:turn.steps,maxRepairs:turn.maxRepairs,remainingToolSteps:()=>turn.remaining(),maxArgumentBytes:262144,preflight:async signal=>{pin=await this.pinProvider(profile,supervisor,mission,signal);},call:async(name,input,signal,onTool)=>{
        requireTool(definitions.some(tool=>tool.name===name),"Tool not offered.");turn.begin(name);
        const callId=`${name}#${++callSeq}`;
        const startedAt=Date.now();
        const current=()=>!signal?.aborted&&this.permitted(request,profile,"hal")&&this.store.getMission(mission)!==null;
        requireTool(pin&&current(),"Model route changed.");
        let args:Record<string,unknown>;
        try{args=this.validate(name,input);}catch{onTool?.({kind:"tool",name,state:"blocked",callId,detail:"Invalid arguments"});return turn.finish(name,{result:{status:"invalid-arguments",message:"Repair the tool call using the exact schema. For Python, choose analyze(data) or a script reading JSON stdin."},current,retry:true,unverified:true});}
        const detail=summarizeToolInput(name,args);
        onTool?.({kind:"tool",name,state:"running",callId,...(detail?{detail}:{})});
        try{
          const response=await this.call(name,args,request,profile,supervisor,current,signal,pin);
          const durationMs=Date.now()-startedAt;
          const output=summarizeToolOutput(response.result);
          onTool?.({kind:"tool",name,state:response.unverified?"blocked":"completed",callId,durationMs,...(detail?{detail}:{}),...(output?{output}:{})});
          return turn.finish(name,response);
        }
        catch(error){
          const durationMs=Date.now()-startedAt;
          const errOut=error instanceof Error?error.message.slice(0,400):undefined;
          onTool?.({kind:"tool",name,state:"blocked",callId,durationMs,...(detail?{detail}:{}),...(errOut?{output:errOut}:{})});
          throw error;
        }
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
        ...(topic==="tools"||topic==="overview"?{tools:operationalDefinitions.map(tool=>({name:tool.name,permission:this.definitions().some(configured=>configured.name===tool.name)?mode(tool.name):"not-configured"})),model:{route:localOperationalProfile(profile)?"local-ollama":"https-provider",model:profile.model,protocol:profile.protocol},publicAdvisoryOnline:this.options.online,explorationSteps:this.options.maxSteps??DEFAULT_EXPLORATION_STEPS,dockerWorker:{qualified:!!worker,networkIsolationVerified:worker?.checks.noNetwork===true},liveAssessment:"Operator-started field survey: odyssey engagement start <origin> or the workstation Start panel; its scripts and shell commands run inside the Docker worker.",interactiveChatAuthorization:"Granted session tools (odyssey_command, odyssey_python, odyssey_mcp_call) are authorized directly by the operator's prompt in standalone-chat without requiring an engagement record; verified outputs are automatically persisted as mission evidence."}:{}),
        ...(topic==="workflows"?{workflows:workflowGuide}:topic==="overview"?{workflowTopics:workflowGuide.map(item=>item.task)}:{}),
        ...(topic==="extensions"||topic==="overview"?{extensions:extensionInventory(this.store),...(topic==="extensions"&&this.options.proposals?{eligibleWorkflowSkills:eligibleWorkflowSkillHints(this.store)}:{}),noteExtensions:"Installation and activation counts; actual reference or tool access still depends on review and the current request."}:{}),};
    }else if(name==="odyssey_verify_detection")result=verifyDetectionCases(args.cases);
    else if(name==="odyssey_mcp_list"){
      const reg=this.options.mcpRegistry;requireTool(reg,"Operational MCP registry unavailable.");
      const serverId=typeof args.server==="string"?args.server:undefined;
      if(!serverId){
        result={servers:reg.listServers().map(s=>({id:s.id,source:s.source,transport:s.transport,enabled:s.enabled,cachedTools:(s.cachedTools??[]).map(t=>t.name)}))};
      }else{
        const listed=await reg.probeTools(serverId,{missionId,runId:null,supervisor,capability:CHAT_MCP_CAPABILITY,...(signal?{signal}:{})});
        result=listed.ok
          ? {ok:true,server:serverId,identity:listed.server,toolCount:listed.tools.length,tools:listed.tools.map(t=>({name:t.name,description:t.description.slice(0,300),inputSchema:t.inputSchema}))}
          : {ok:false,server:serverId,error:listed.error??"Unable to list MCP tools."};
        if(!listed.ok){unverified=true;}
      }
    }else if(name==="odyssey_mcp_call"){
      const reg=this.options.mcpRegistry;requireTool(reg,"Operational MCP registry unavailable.");
      const serverId=String(args.server),toolName=String(args.tool),toolArgs=object(args.arguments)?args.arguments:{};
      const exclusions=missionId!=="general"?this.store.listMissionExclusions(missionId):[];
      const blockedExcl=checkActionTextAgainstExclusions(`${toolName} ${JSON.stringify(toolArgs)}`,exclusions);
      if(blockedExcl){
        this.store.recordAudit({auditId:randomUUID(),missionId,runId:null,category:"access",action:"chat.exclusion-blocked",decision:"deny",reasonCode:"operator-exclusion-enforced",reason:`Blocked ${serverId}.${toolName} by operator exclusion ${blockedExcl.kind}:${blockedExcl.pattern}.`,decidedAt:new Date().toISOString(),metadata:{tool:name,server:serverId,mcpTool:toolName,exclusionKind:blockedExcl.kind,exclusionPattern:blockedExcl.pattern}});
        result={status:"blocked-by-exclusion",server:serverId,tool:toolName,exclusion:`${blockedExcl.kind}:${blockedExcl.pattern}`,message:`Blocked by operator exclusion (${blockedExcl.kind}:${blockedExcl.pattern} — ${blockedExcl.reason}). Do not touch this excluded target; continue testing all non-excluded URLs, forms, and inputs.`};
        unverified=true;retry=current()&&!signal?.aborted;
      }else{
      const called=await reg.callTool(serverId,toolName,toolArgs,{missionId,runId:null,supervisor,capability:CHAT_MCP_CAPABILITY,...(signal?{signal}:{})});
      const rawText=called.text||(called.error??"");
      const piped=smartPipeOutput(rawText,{command:`${serverId} ${toolName}`,minBytesToFilter:4096,maxChars:24576});
      const mcpOk=called.ok&&!called.isError;
      const mcpEvidenceId=mcpOk?persistChatToolEvidence(this.store,missionId,{
        artifactKind:"chat-mcp-output",
        acquisitionMethod:"isolated-mcp-execution",
        sourceId:`mcp:${serverId}/${toolName}`,
        payload:{tool:"odyssey_mcp_call",server:serverId,mcpTool:toolName,arguments:toolArgs,durationMs:called.durationMs,output:piped.text},
      }):null;
      let surfaceDelta:string|undefined;
      if(mcpOk&&missionId!=="general"&&!this.store.replayOnly(missionId)){
        const extracted=extractSurfaceFromToolOutput({text:rawText,command:JSON.stringify(toolArgs),evidenceId:mcpEvidenceId});
        if(extracted.length>0){
          const up=this.store.upsertSurfaceEntries(missionId,extracted);
          if(up.inserted>0||up.updated>0){
            const sum=this.store.summarizeMissionSurface(missionId,4);
            surfaceDelta=`+${up.inserted} surface entries (${sum.totalRemaining} untested remaining, ${up.excluded} excluded)`;
          }
        }
      }
      result={
        status:mcpOk?"succeeded":"failed",
        server:serverId,
        tool:toolName,
        durationMs:called.durationMs,
        text:piped.text,
        ...(mcpEvidenceId?{evidenceId:mcpEvidenceId}:{}),
        ...(surfaceDelta?{surfaceLedger:surfaceDelta}:{}),
        ...(called.error?{error:called.error}:{}),
        ...(piped.filtered?{ae35SmartPipe:{profile:piped.profile,originalBytes:piped.originalBytes,filteredBytes:piped.filteredBytes,savedPercent:piped.savedPercent}}:{}),
      };
      if(!mcpOk){unverified=true;retry=current()&&!signal?.aborted;}
      }
    }else if(name==="odyssey_cve_lookup"){
      // Exact public IDs may be proposed during explicitly requested public advisory research or exploration.
      const message=request.mode==="conversation"?request.messages.findLast(m=>m.role==="operator")?.content??"":"";
      const id=String(args.id),explicit=[...message.matchAll(/\bCVE-\d{4}-\d{4,8}\b/gi)].some(m=>m[0].toUpperCase()===id);
      const discovery=/^\s*\/explore\b/i.test(message)||(/\b(?:research|look up|lookup|retrieve|find|search for|check|verify)\b/i.test(message)&&/\b(?:CVEs?|public (?:vulnerabilities|advisories)|vulnerability (?:research|lookup|intelligence))\b/i.test(message));
      const lookup=await lookupPublicAdvisory({store:this.store,supervisor,missionId,id,source:args.source as AdvisorySource,online:this.options.online&&(explicit||discovery),current,...(signal?{signal}:{}),...(this.options.fetchImpl?{fetchImpl:this.options.fetchImpl}:{})});
      const record=lookup.record;result={status:lookup.status,stale:lookup.stale,record:record?{id:record.id,source:record.source,retrievedAt:record.retrievedAt,sourceDigest:record.digest,description:record.description,affectedHints:record.affectedHints.slice(0,2),references:record.references.slice(0,2),limitation:record.limitation}:null};
    }else if(name==="odyssey_advisory_search"){
      // A search sends a name the operator or the model wrote; the tool grant is its authorization and every request is audited.
      requireTool(this.options.online,"Advisory search needs online advisories.");
      result=await searchPublicAdvisories({store:this.store,supervisor,missionId,kind:args.kind as AdvisorySearchKind,query:String(args.query),...(args.ecosystem!==undefined?{ecosystem:String(args.ecosystem)}:{}),...(signal?{signal}:{}),...(this.options.fetchImpl?{fetchImpl:this.options.fetchImpl}:{})});
    }else if(name==="odyssey_command"){
      const worker=this.options.worker;requireTool(worker,"Qualified worker unavailable.");
      const command=String(args.command);
      const exclusions=missionId!=="general"?this.store.listMissionExclusions(missionId):[];
      const blockedExcl=checkActionTextAgainstExclusions(command,exclusions);
      if(blockedExcl){
        this.store.recordAudit({auditId:randomUUID(),missionId,runId:null,category:"access",action:"chat.exclusion-blocked",decision:"deny",reasonCode:"operator-exclusion-enforced",reason:`Blocked shell command by operator exclusion ${blockedExcl.kind}:${blockedExcl.pattern}.`,decidedAt:new Date().toISOString(),metadata:{tool:name,command:command.slice(0,240),exclusionKind:blockedExcl.kind,exclusionPattern:blockedExcl.pattern}});
        result={status:"blocked-by-exclusion",exclusion:`${blockedExcl.kind}:${blockedExcl.pattern}`,message:`Blocked by operator exclusion (${blockedExcl.kind}:${blockedExcl.pattern} — ${blockedExcl.reason}). Do not touch this excluded target; continue testing all non-excluded URLs, forms, and inputs.`};
        unverified=true;retry=current()&&!signal?.aborted;
      }else{
      for(const row of this.store.unresolvedChatPython(missionId)){
        requireTool(worker.recover&&row.environment===worker.qualification.environmentDigest&&Date.now()-Date.parse(row.stamp)>120000,"Prior worker outcome unresolved; retry after the recovery window.");
        requireTool(await worker.recover(row.job_id),"Prior isolated worker cleanup could not be verified.");this.store.finishChatPython(missionId,row.job_id,"recovered",null);
      }
      const timeoutMs=Number(args.timeoutMs),maxOutputBytes=Number(args.maxOutputBytes),jobId=randomUUID();
      const sourceDigest=sha256Digest(""),commandDigest=sha256Digest(command);
      const scriptDigest=hashCanonicalValue({command,environment:worker.qualification.environmentDigest,timeoutMs,maxOutputBytes});
      requireTool(current()&&this.store.reserveChatPython(missionId,jobId,worker.qualification.environmentDigest,new Date().toISOString(),scriptDigest),"Unable to reserve the shell command.");
      const abort=new AbortController();const stop=()=>abort.abort();signal?.addEventListener("abort",stop,{once:true});
      const authorized=()=>current()&&!abort.signal.aborted&&!signal?.aborted;
      const timer=setInterval(()=>{if(!authorized())stop();},100);
      try{
        requireTool(authorized(),"Shell command permission expired.");
        // The line runs in the qualified guest with no inputs; direct network only when the worker qualified for it.
        const reply=await worker.execute({jobId,scriptDigest:commandDigest,sourceDigest,source:"",command,inputs:[],timeoutMs,maxOutputBytes,...(worker.qualification.checks.bridgeNetwork===true?{network:"bridge" as const,sessionKey:missionId}:{})},abort.signal,authorized);
        requireTool(reply.cleanupVerified===true&&typeof reply.stdout==="string"&&typeof reply.stderr==="string"&&Buffer.byteLength(reply.stdout+reply.stderr)<=maxOutputBytes&&Number.isSafeInteger(reply.durationMs)&&reply.durationMs>=0&&["succeeded","failed","timed-out","cancelled","output-limit","worker-error"].includes(reply.status)&&(reply.exitCode===null||(Number.isSafeInteger(reply.exitCode)&&reply.exitCode>=0&&reply.exitCode<=255)),"Worker result or cleanup unverified.");
        const resultDigest=hashCanonicalValue(reply);
        this.store.finishChatPython(missionId,jobId,"completed",resultDigest);
        const fullReceipt={jobId,commandDigest,resultDigest,environmentDigest:worker.qualification.environmentDigest,...reply};
        this.store.recordAudit({auditId:randomUUID(),missionId,runId:null,category:"validation",action:"chat.command-receipt",decision:"allow",reasonCode:"isolated-worker-receipt",reason:"Worker result and cleanup verified.",decidedAt:new Date().toISOString(),metadata:{jobId,commandDigest,command:command.slice(0,512),resultDigest,environmentDigest:worker.qualification.environmentDigest,status:reply.status,cleanupVerified:true,receiptDigest:hashCanonicalValue(fullReceipt)}});
        // A command reports through stdout and through stderr, and most security tools exit non-zero while doing so:
        // both return on every route as the command's result, bounded by the job's output limit (ADR 0093).
        // Large noisy scanner outputs pass through AE-35 smart_pipe so small models receive high-signal output.
        const pipedOut=smartPipeOutput(reply.stdout,{command,minBytesToFilter:2048,maxChars:maxOutputBytes});
        const pipedErr=smartPipeOutput(reply.stderr,{command,minBytesToFilter:2048,maxChars:maxOutputBytes});
        const loopbackRef=/\b(?:127\.0\.0\.1|localhost|0\.0\.0\.0)\b/i.test(command);
        const connFailed=reply.status!=="succeeded"||/(?:Failed to connect|Connection refused|Couldn't connect|Name or service not known)/i.test(reply.stderr+reply.stdout);
        const networkHint=loopbackRef&&connFailed
          ? (worker.qualification.checks.bridgeNetwork===true
              ? "Inside the Docker worker container, 127.0.0.1, localhost, and 0.0.0.0 refer to the worker container itself, NOT the operator's Mac host. Retry using host.docker.internal:<port> (e.g. http://host.docker.internal:3000) to reach local apps or other Docker containers published on the host."
              : "This Docker worker qualified without bridge network access. Restart Odyssey after Docker Desktop is running so bridgeNetwork qualification succeeds.")
          : undefined;
        const totalOrig=pipedOut.originalBytes+pipedErr.originalBytes;
        const totalFilt=pipedOut.filteredBytes+pipedErr.filteredBytes;
        const combinedSaved=totalOrig>0?Math.max(0,Math.round(((totalOrig-totalFilt)/totalOrig)*100)):0;
        const cmdEvidenceId=reply.status==="succeeded"?persistChatToolEvidence(this.store,missionId,{
          artifactKind:"chat-command-output",
          acquisitionMethod:"isolated-command-execution",
          sourceId:`cmd:${command.trim().slice(0,120)}`,
          payload:{tool:"odyssey_command",command,exitCode:reply.exitCode,durationMs:reply.durationMs,resultDigest,stdout:pipedOut.text,stderr:pipedErr.text},
        }):null;
        let cmdSurfaceDelta:string|undefined;
        if(reply.status==="succeeded"&&missionId!=="general"&&!this.store.replayOnly(missionId)){
          const extracted=extractSurfaceFromToolOutput({text:reply.stdout,command,evidenceId:cmdEvidenceId});
          if(extracted.length>0){
            const up=this.store.upsertSurfaceEntries(missionId,extracted);
            if(up.inserted>0||up.updated>0){
              const sum=this.store.summarizeMissionSurface(missionId,4);
              cmdSurfaceDelta=`+${up.inserted} surface entries (${sum.totalRemaining} untested remaining, ${up.excluded} excluded)`;
            }
          }
        }
        result={
          status:reply.status,
          exitCode:reply.exitCode,
          stdout:pipedOut.text,
          stderr:pipedErr.text,
          resultDigest,
          ...(cmdEvidenceId?{evidenceId:cmdEvidenceId}:{}),
          ...(cmdSurfaceDelta?{surfaceLedger:cmdSurfaceDelta}:{}),
          ...(networkHint?{networkHint}:{}),
          ...(pipedOut.filtered||pipedErr.filtered?{ae35SmartPipe:{profile:pipedOut.profile,originalBytes:totalOrig,filteredBytes:totalFilt,savedPercent:combinedSaved}}:{}),
        };
        unverified=reply.status!=="succeeded";retry=reply.status!=="succeeded"&&authorized();
      }catch(error){this.store.finishChatPython(missionId,jobId,"unknown",null);throw error;}
      finally{clearInterval(timer);signal?.removeEventListener("abort",stop);}
      }
    }else{
      const worker=this.options.worker;requireTool(worker,"Qualified worker unavailable.");
      const authoredSource=String(args.source);
      const exclusions=missionId!=="general"?this.store.listMissionExclusions(missionId):[];
      const blockedExcl=checkActionTextAgainstExclusions(authoredSource,exclusions);
      if(blockedExcl){
        this.store.recordAudit({auditId:randomUUID(),missionId,runId:null,category:"access",action:"chat.exclusion-blocked",decision:"deny",reasonCode:"operator-exclusion-enforced",reason:`Blocked Python script by operator exclusion ${blockedExcl.kind}:${blockedExcl.pattern}.`,decidedAt:new Date().toISOString(),metadata:{tool:name,exclusionKind:blockedExcl.kind,exclusionPattern:blockedExcl.pattern}});
        result={status:"blocked-by-exclusion",exclusion:`${blockedExcl.kind}:${blockedExcl.pattern}`,message:`Blocked by operator exclusion (${blockedExcl.kind}:${blockedExcl.pattern} — ${blockedExcl.reason}). Rewrite the script to skip this excluded target while still testing all non-excluded URLs, forms, and inputs.`};
        unverified=true;retry=current()&&!signal?.aborted;
      }else{
      for(const row of this.store.unresolvedChatPython(missionId)){
        requireTool(worker.recover&&row.environment===worker.qualification.environmentDigest&&Date.now()-Date.parse(row.stamp)>120000,"Prior worker outcome unresolved; retry after the recovery window.");
        requireTool(await worker.recover(row.job_id),"Prior isolated worker cleanup could not be verified.");this.store.finishChatPython(missionId,row.job_id,"recovered",null);
      }
      const timeoutMs=Number(args.timeoutMs),maxOutputBytes=Number(args.maxOutputBytes);
      const rawContent=String(args.data),authoredSourceDigest=sha256Digest(authoredSource),contentHash=sha256Digest(rawContent),jobId=randomUUID();
      // The fixed harness calls the one declared entry point inside the qualified
      // guest. It never interprets generated source or inputs on the host.
      const source=args.entrypoint==="script"?`import json as _od_json, sys as _od_sys, io as _od_io\nif '/odyssey-tools/py' not in _od_sys.path: _od_sys.path.insert(0, '/odyssey-tools/py')\n_od_data=_od_json.load(_od_sys.stdin)[0]['rawContent']\n_od_sys.stdin=_od_io.StringIO(_od_data)\nexec(compile(${JSON.stringify(authoredSource)}, '<odyssey-analysis>', 'exec'), {'__name__':'__main__','__file__':'<odyssey-analysis>'})`:
        `import json as _od_json, sys as _od_sys\nif '/odyssey-tools/py' not in _od_sys.path: _od_sys.path.insert(0, '/odyssey-tools/py')\n_od_data=_od_json.load(_od_sys.stdin)[0]['rawContent']\n_od_scope={'__name__':'__odyssey_analysis__'}\nexec(compile(${JSON.stringify(authoredSource)}, '<odyssey-analysis>', 'exec'), _od_scope)\n_od_entry=_od_scope.get('analyze')\nif not callable(_od_entry): raise RuntimeError('Define analyze(data) and return the JSON-serializable result.')\n_od_result=_od_entry(_od_data)\nprint(_od_result if isinstance(_od_result,str) else _od_json.dumps(_od_result, allow_nan=False))`;
      const sourceDigest=sha256Digest(source);
      const scriptDigest=hashCanonicalValue({sourceDigest,authoredSourceDigest,contentHash,environment:worker.qualification.environmentDigest,timeoutMs,maxOutputBytes});
      requireTool(current()&&this.store.reserveChatPython(missionId,jobId,worker.qualification.environmentDigest,new Date().toISOString(),scriptDigest),"Unable to reserve isolated analysis.");
      const abort=new AbortController();const stop=()=>abort.abort();signal?.addEventListener("abort",stop,{once:true});
      const authorized=()=>current()&&!abort.signal.aborted&&!signal?.aborted;
      const timer=setInterval(()=>{if(!authorized())stop();},100);
      try{
        requireTool(authorized(),"Python permission expired.");
        const reply=await worker.execute({jobId,scriptDigest,sourceDigest,source,inputs:[{evidenceId:"chat-data",contentHash,rawContent}],timeoutMs,maxOutputBytes,...(worker.qualification.checks.bridgeNetwork===true?{network:"bridge" as const,sessionKey:missionId}:{})},abort.signal,authorized);
        requireTool(reply.cleanupVerified===true&&typeof reply.stdout==="string"&&typeof reply.stderr==="string"&&Buffer.byteLength(reply.stdout+reply.stderr)<=maxOutputBytes&&Number.isSafeInteger(reply.durationMs)&&reply.durationMs>=0&&["succeeded","failed","timed-out","cancelled","output-limit","worker-error"].includes(reply.status)&&(reply.exitCode===null||(Number.isSafeInteger(reply.exitCode)&&reply.exitCode>=0&&reply.exitCode<=255))&&(reply.status!=="succeeded"||reply.exitCode===0),"Worker result or cleanup unverified.");
        const resultDigest=hashCanonicalValue(reply);
        this.store.finishChatPython(missionId,jobId,"completed",resultDigest);
        const empty=reply.status==="succeeded"&&!reply.stdout.trim();
        const lastMessage=request.mode==="conversation"?request.messages.findLast(m=>m.role==="operator")?.content??"":"";
        const direct=request.mode==="conversation"&&request.responseFormat==="json-object"&&/(?:actual|exact|verified) (?:python|tool) (?:stdout|output|result)/i.test(lastMessage);
        if(direct&&reply.status==="succeeded"&&!empty){
          try{const parsed=strictJson(reply.stdout,maxOutputBytes);if(object(parsed))directReply=JSON.stringify(parsed);}catch{/* A valid object is required for exact delivery. */}
        }
        const needsOutput=empty||(direct&&reply.status==="succeeded"&&!directReply);
        const fullReceipt={jobId,sourceDigest,authoredSourceDigest,inputDigest:contentHash,resultDigest,environmentDigest:worker.qualification.environmentDigest,...reply};
        this.store.recordAudit({auditId:randomUUID(),missionId,runId:null,category:"validation",action:"chat.python-receipt",decision:"allow",reasonCode:"isolated-worker-receipt",reason:"Worker result and cleanup verified.",decidedAt:new Date().toISOString(),metadata:{jobId,sourceDigest,authoredSourceDigest,inputDigest:contentHash,resultDigest,environmentDigest:worker.qualification.environmentDigest,status:reply.status,cleanupVerified:true,receiptDigest:hashCanonicalValue(fullReceipt)}});
        // Only requested output and safe structured diagnostics return to remote routes.
        // Remote HTTPS routes never receive raw stderr, failed stdout, or guest/host paths.
        const errorType=reply.status==="timed-out"?"TimeoutError":reply.status==="output-limit"?"OutputLimitError":(/\b(SyntaxError|TypeError|KeyError|ValueError|NameError|IndexError|ImportError|ModuleNotFoundError|AttributeError|ZeroDivisionError|OverflowError|RuntimeError|JSONDecodeError):/.exec(reply.stderr)?.[1]??"ExecutionError");
        const missingModuleMatch=/No module named ['"]([A-Za-z0-9_.-]{1,64})['"]/.exec(reply.stderr);
        const missingModule=missingModuleMatch?.[1];
        const lineMatch=/File "<odyssey-analysis>", line (\d{1,6})\b/.exec(reply.stderr);
        const errorLine=lineMatch?Number(lineMatch[1]):undefined;
        const pyLoopbackHint=reply.status!=="succeeded"&&/\b(?:127\.0\.0\.1|localhost|0\.0\.0\.0)\b/i.test(authoredSource)
          ? "Inside the Docker worker container, 127.0.0.1, localhost, and 0.0.0.0 refer to the worker container itself, NOT the operator's Mac host. Replace with host.docker.internal:<port> (e.g. http://host.docker.internal:3000)."
          : undefined;
        const repairMessage=needsOutput
          ? "Return the requested JSON result."
          : missingModule
            ? `Module '${missingModule}' is not installed in the worker. Install it via odyssey_command ("pip install --target /odyssey-tools/py ${missingModule}") and add sys.path.insert(0, "/odyssey-tools/py"), or rewrite using stdlib / preinstalled packages (requests, bs4).`
            : reply.status==="timed-out"
              ? `Script timed out after ${timeoutMs}ms. Retry with a larger timeoutMs (up to 600000) or reduce the work per call.`
              : reply.status==="output-limit"
                ? `Output exceeded ${maxOutputBytes} bytes. Retry with a larger maxOutputBytes (up to 65536) or print concise structured output.`
                : reply.status==="failed"
                  ? `Repair the source${errorLine?` (near line ${errorLine})`:""} and ensure its input shape and entrypoint match the supplied JSON data.`
                  : undefined;
        const pyEvidenceId=reply.status==="succeeded"&&!needsOutput?persistChatToolEvidence(this.store,missionId,{
          artifactKind:"chat-python-output",
          acquisitionMethod:"isolated-python-execution",
          sourceId:`python:${authoredSource.split("\n").map(l=>l.trim()).find(l=>l&&!l.startsWith("#"))?.slice(0,100)??"script"}`,
          payload:{tool:"odyssey_python",entrypoint:args.entrypoint,durationMs:reply.durationMs,resultDigest,stdout:reply.stdout},
        }):null;
        let pySurfaceDelta:string|undefined;
        if(reply.status==="succeeded"&&!needsOutput&&missionId!=="general"&&!this.store.replayOnly(missionId)){
          const extracted=extractSurfaceFromToolOutput({text:reply.stdout,command:authoredSource,evidenceId:pyEvidenceId});
          if(extracted.length>0){
            const up=this.store.upsertSurfaceEntries(missionId,extracted);
            if(up.inserted>0||up.updated>0){
              const sum=this.store.summarizeMissionSurface(missionId,4);
              pySurfaceDelta=`+${up.inserted} surface entries (${sum.totalRemaining} untested remaining, ${up.excluded} excluded)`;
            }
          }
        }
        result={
          status:reply.status,
          resultDigest,
          ...(pyEvidenceId?{evidenceId:pyEvidenceId}:{}),
          ...(pySurfaceDelta?{surfaceLedger:pySurfaceDelta}:{}),
          ...(reply.status==="succeeded"?{stdout:reply.stdout}:(localOperationalProfile(profile)||localLoopbackProfile(profile))?{stderr:reply.stderr}:{errorType,...(missingModule?{missingModule}:{}),...(errorLine?{errorLine}:{})}),
          ...(pyLoopbackHint?{networkHint:pyLoopbackHint}:{}),
          ...(needsOutput?{verification:"missing-output",message:repairMessage}:repairMessage?{message:repairMessage}:{verification:"execution-receipt"}),
        };
        unverified=reply.status!=="succeeded"||needsOutput;
        retry=(reply.status==="failed"||reply.status==="timed-out"||reply.status==="output-limit"||needsOutput)&&authorized();
      }catch(error){this.store.finishChatPython(missionId,jobId,"unknown",null);throw error;}
      finally{clearInterval(timer);signal?.removeEventListener("abort",stop);}
      }
    }
    requireTool(current()&&!signal?.aborted&&await this.pinProvider(profile,supervisor,missionId,signal)===modelDigest,"Model route or permission changed before result delivery.");
    this.store.recordAudit({auditId:randomUUID(),missionId,runId:null,category:"validation",action:"chat.operational-result",decision:"allow",reasonCode:"operational-receipt",reason:"Bounded operational result recorded.",decidedAt:new Date().toISOString(),metadata:{tool:name,inputDigest:hashCanonicalValue(args),resultDigest:hashCanonicalValue(result)}});
    return {result,current,retry,...(unverified?{unverified:true}:{}),...(directReply?{directReply}:{}),...(directNote?{directNote}:{})};
  }
}
