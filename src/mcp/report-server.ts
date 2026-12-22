import {requireDesk,record} from "./discovery.ts";

// The only MCP server allowed to execute report calculations is embedded.
// It has no transport address, package loader, credential, filesystem or provider access.
export const reportServer={name:"odyssey-reports",version:"1.0.0"};
const date={type:"string",pattern:"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"};
const integer={type:"integer",minimum:0,maximum:1_000_000_000};
export const tools=[
  {name:"odyssey_percentage",title:"Percentage",description:"Compute part as a percentage of a positive total, to two decimal places.",
    inputSchema:{type:"object",properties:{part:integer,total:{...integer,minimum:1}},required:["part","total"],additionalProperties:false}},
  {name:"odyssey_days_between",title:"Days between dates",description:"Count signed UTC calendar days from start to end, excluding the start day.",
    inputSchema:{type:"object",properties:{start:date,end:date},required:["start","end"],additionalProperties:false}},
] as const;
type Utility=typeof tools[number];
// Closed first-party tool set. No extension metadata or remote description can register handlers.
function validate(tool:Utility,input:unknown){
  const args=record(input);
  requireDesk(Object.keys(args).length===2&&tool.inputSchema.required.every(k=>Object.hasOwn(args,k)));
  for(const v of Object.values(args)){
    if(tool.name==="odyssey_percentage"){
      requireDesk(typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=integer.maximum);
    }else{
      requireDesk(typeof v==="string"&&new RegExp(date.pattern).test(v)&&Number.isFinite(Date.parse(v))&&
        new Date(v).toISOString().slice(0,10)===v);
    }
  }
  if(tool.name==="odyssey_percentage")requireDesk(Number(args.total)>0);
  return {...args};
}
function calculate(tool:Utility,args:Record<string,unknown>){
  return tool.name==="odyssey_percentage"
    ? {percent:Math.round(Number(args.part)*10000/Number(args.total))/100}
    : {days:(Date.parse(String(args.end))-Date.parse(String(args.start)))/86400000};
}
type Call={jsonrpc:"2.0";id:number;method:"tools/call";params:{name:string;arguments:unknown}};
type Authorize=(name:string,args:Record<string,unknown>)=>Promise<()=>boolean>;
const protocolVersion="2025-06-18";

// Private in-memory JSON-RPC session. Only the intersection of offered and
// first-party tools is visible. The capability is single-use, including failure.
export class ReportSession{
  private state:"new"|"initializing"|"ready"|"closed"="new";
  constructor(private readonly grants:readonly string[]){}
  initialize(req:{jsonrpc:"2.0";id:number;method:"initialize";params:{protocolVersion:string;capabilities:object;clientInfo:{name:string;version:string}}}){
    requireDesk(this.state==="new"&&req.params.protocolVersion===protocolVersion);
    this.state="initializing";
    return {jsonrpc:"2.0",id:req.id,result:{protocolVersion,capabilities:{tools:{listChanged:false}},serverInfo:reportServer}};
  }
  ready(req:{jsonrpc:"2.0";method:"notifications/initialized"}){
    requireDesk(this.state==="initializing"&&req.method==="notifications/initialized");
    this.state="ready";
  }
  list(req:{jsonrpc:"2.0";id:number;method:"tools/list"}){
    requireDesk(this.state==="ready"&&req.method==="tools/list");
    return {jsonrpc:"2.0",id:req.id,result:{tools:tools.filter(t=>this.grants.includes(t.name)).map(
      ({name,description,inputSchema})=>({name,description,inputSchema}))}};
  }
  async call(req:Call,authorize:Authorize){
    requireDesk(this.state==="ready"&&req.method==="tools/call");
    this.state="closed";
    const tool=tools.find(t=>t.name===req.params.name&&this.grants.includes(t.name));
    requireDesk(tool);
    const args=validate(tool,req.params.arguments);
    const current=await authorize(tool.name,args);
    requireDesk(current());
    const structuredContent=calculate(tool,args);
    const content=[{type:"text",text:JSON.stringify(structuredContent)}];
    return {jsonrpc:"2.0",id:req.id,result:{structuredContent,content,isError:false}};
  }
}

export function openReportSession(grants:readonly string[]){
  const session=new ReportSession(grants);
  session.initialize({jsonrpc:"2.0",id:1,method:"initialize",
    params:{protocolVersion,capabilities:{},clientInfo:{name:"odyssey",version:"1.0.0"}}});
  session.ready({jsonrpc:"2.0",method:"notifications/initialized"});
  return session;
}
