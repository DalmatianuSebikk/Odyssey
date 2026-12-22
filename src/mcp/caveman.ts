import {createHash} from "node:crypto";
import {lstatSync,readFileSync,mkdtempSync,rmSync} from "node:fs";
import {homedir,tmpdir} from "node:os";
import {join} from "node:path";
import {estimateStructuredUnits} from "../ae35/estimator.ts";

export interface CommandOutput {text:string;exitCode:number|null;omitted:number}
export interface OutputReview extends CommandOutput {before:number;after:number;version:string;method:"local"|"mcp"|"unchanged"}
const maxBytes=224*1024;

function check(ok:unknown):asserts ok {
  if(!ok)throw new Error("Unverified Caveman response or invalid output.");
}
export function validLog(text:unknown,exitCode:unknown):text is string {
  return typeof text==="string" && !!text.trim() && !text.includes("\0") &&
    new TextEncoder().encode(text).length<=maxBytes &&
    (exitCode===null || (typeof exitCode==="number"&&Number.isSafeInteger(exitCode)));
}

// Only elide recognizable success/progress lines. Never insert model-facing
// text from the compressor. Keep the original order, diagnostics and paths.
function optional(line:string){
  // Control sequences can split diagnostic words or change their display.
  // Leave such lines intact, including their original bytes and order.
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]|\r(?!$)/.test(line))return false;
  const s=line.trim();
  if(!s)return true;
  if(s.length>1200 || /[\\/]|[\w-]+\.[a-z]{1,10}\b|:\d+|\b(?:warn(?:ing)?s?|err(?:ors?)?|fail(?:ure|ed|ing|s)?|fatal|panic|exception|skipped|skip|todo|timeout|exit|expected|received|deprecated|abort|denied)\b/i.test(s))return false;
  return /^\(pass\) .+ \[\d+(?:\.\d+)?(?:ms|s)\]$/.test(s) ||
    /^(?:building|compiling|loading|processing|progress|running|downloading)(?:\.{3}|[ :]+(?:\d{1,2}|100)%\.{0,3})$/i.test(s) ||
    /^\.{5,}$/.test(s);
}

export function reviewOutput(text:string,exitCode:number|null,suggestion:string,version:string):OutputReview{
  const original={text,exitCode,omitted:0};
  const before=estimateStructuredUnits(original);
  const same={...original,version,before,after:before,method:"unchanged" as const};
  const local=text===suggestion;
  const lines=text.split("\n");
  const kept=new Map<string,number>();
  for(const s of suggestion.split("\n"))kept.set(s,(kept.get(s)??0)+1);
  let omitted=0,pending=0;
  const result:string[]=[];
  function flush(){
    if(!pending)return;
    result.push("["+pending+(local?(pending===1?" pass":" passes"):" lines")+" omitted]");
    omitted+=pending;
    pending=0;
  }
  for(const [i,line] of lines.entries()){
    const n=kept.get(line)??0;
    if(n)kept.set(line,n-1);
    if(i>0 && i<lines.length-1 && (local?line.startsWith("(pass) "):!n) && optional(line)){pending++;continue;}
    flush();
    result.push(line);
  }
  const compact={text:result.join("\n"),exitCode,omitted};
  const after=estimateStructuredUnits(compact);
  return omitted && after<before ? {...compact,version,before,after,method:local?"local":"mcp"}:same;
}

type Call=(name:string,args:Record<string,string>)=>Promise<string>;
export async function compressOutput(text:string,exitCode:number|null,call:Call,version:string){
  check(validLog(text,exitCode));
  const result=JSON.parse(await call("caveman_compress",{input:text}));
  check(typeof result?.compressed==="string");
  if(result.compressed!==text){
    const handle=result.recovery_handle;
    check(typeof handle==="string" && /^(?:ccr:\/\/)?ccr_[a-z0-9_-]{1,128}$/i.test(handle));
    check(await call("caveman_retrieve",{recovery_handle:handle})===text);
  }
  return reviewOutput(text,exitCode,result.compressed,version);
}

// No shell, package manager, inherited API environment or user-supplied arguments.
// Caveman keeps its recovery data in a per-preview temporary home.
async function session(binary:string,home:string,text:string,exitCode:number|null,signal?:AbortSignal){
  const child=Bun.spawn({cmd:[binary],cwd:home,stdin:"pipe",stdout:"pipe",stderr:"ignore",
    env:{HOME:home,USERPROFILE:home,TMPDIR:home,TEMP:home,TMP:home,LOCALAPPDATA:home,APPDATA:home,
      XDG_DATA_HOME:home,XDG_CACHE_HOME:home,XDG_CONFIG_HOME:home,
      ...(process.platform==="win32"?{SystemRoot:process.env.SystemRoot}:{} )}});
  const stop=()=>child.kill(9);
  const timer=setTimeout(stop,12000);
  signal?.addEventListener("abort",stop,{once:true});
  const reader=child.stdout.getReader();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let pending="",bytes=0,id=0;
  async function send(packet:object){
    check(!signal?.aborted);
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",...packet})+"\n");
    await child.stdin.flush();
  }
  async function rpc(method:string,params:object){
    await send({method,id:++id,params});
    while(!pending.includes("\n")){
      const part=await reader.read();
      check(!part.done && part.value);
      bytes+=part.value.byteLength;
      check(bytes<=4*1024*1024);
      pending+=decoder.decode(part.value,{stream:true});
    }
    const at=pending.indexOf("\n");
    const reply=JSON.parse(pending.slice(0,at));
    pending=pending.slice(at+1);
    check(reply?.jsonrpc==="2.0" && reply.id===id && !reply.error && reply.result && !reply.result.isError);
    return reply.result;
  }
  try{
    const init=await rpc("initialize",{protocolVersion:"2024-11-05",capabilities:{},clientInfo:{name:"odyssey",version:"1"}});
    check(init.protocolVersion==="2024-11-05" && init.serverInfo?.name==="caveman" &&
      typeof init.serverInfo.version==="string" && /^[a-z0-9._+-]{1,64}$/i.test(init.serverInfo.version));
    await send({method:"notifications/initialized"});
    const {tools}=await rpc("tools/list",{});
    for(const name of ["caveman_compress","caveman_retrieve"])
      check(Array.isArray(tools)&&tools.filter((t:{name:string})=>t.name===name).length===1);
    return await compressOutput(text,exitCode,async(name,args)=>{
      const {content}=await rpc("tools/call",{name,arguments:args});
      check(Array.isArray(content)&&content.length===1&&content[0]?.type==="text"&&typeof content[0].text==="string");
      return content[0].text;
    },init.serverInfo.version);
  }finally{
    signal?.removeEventListener("abort",stop);
    try{child.stdin.end();}finally{await child.exited;clearTimeout(timer);reader.releaseLock();}
  }
}

export class Caveman {
  private busy=false;
  constructor(private readonly binary=join(homedir(),".caveman","bin",process.platform==="win32"?"caveman-mcp.exe":"caveman-mcp")){}
  status(){
    try{
      const meta=lstatSync(this.binary);
      check(meta.isFile()&&meta.size>0&&meta.size<128*1024*1024);
      return {digest:createHash("sha256").update(readFileSync(this.binary)).digest("hex")};
    }catch{return {digest:null};}
  }
  async preview(text:string,exitCode:number|null,digest:string,signal?:AbortSignal){
    check(validLog(text,exitCode)&&!signal?.aborted&&!this.busy&&!!digest&&this.status().digest===digest);
    this.busy=true;
    try{
      const home=mkdtempSync(join(tmpdir(),"odyssey-caveman-"));
      try{return await session(this.binary,home,text,exitCode,signal);}
      finally{rmSync(home,{recursive:true,force:true});}
    }finally{this.busy=false;}
  }
}
