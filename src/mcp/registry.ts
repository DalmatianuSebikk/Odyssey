import {ChandraSupervisor,createKnowledgeSyncPolicy,KNOWLEDGE_SYNC_CAPABILITY,KNOWLEDGE_SYNC_DATA_CLASS} from "../chandra/index.ts";
import type {MonolithStore} from "../monolith/index.ts";
import {candidate,record,requireDesk,type Candidate} from "./discovery.ts";

// Only these public topics can leave the workstation. No free text, client names,
// workspace paths, mission IDs, server URLs, or user-supplied headers go upstream.
export const topics=[
  {id:"documentation",label:"Documentation",reason:"Read published product and API references."},
  {id:"knowledge",label:"Knowledge base",reason:"Retrieve approved reference material."},
  {id:"accessibility",label:"Accessibility",reason:"Look up accessibility guidance."},
  {id:"calendar",label:"Calendar",reason:"Review explicitly shared schedule resources."},
  {id:"issues",label:"Issue tracking",reason:"Consult approved project records."},
] as const;
const host="registry.modelcontextprotocol.io";
async function metadata(response:Response){
  const limit=512*1024;
  if(response.status!==200||!response.body||Number(response.headers.get("content-length"))>limit){
    await response.body?.cancel();
    throw Error("No registry metadata");
  }
  const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let bytes=0,text="";
  try{
    for(;;){
      const chunk=await reader.read();
      if(chunk.done)break;
      requireDesk(chunk.value);
      bytes+=chunk.value.byteLength;
      requireDesk(bytes<=limit);
      text+=decoder.decode(chunk.value,{stream:true});
    }
    return JSON.parse(text+decoder.decode()) as unknown;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function lookup(store:MonolithStore,mission:unknown,topic:unknown,send:typeof fetch){
  requireDesk(typeof mission==="string"&&store.getMission(mission)&&!store.replayOnly(mission),"Select a writable mission for the registry audit.");
  const term=topics.find(t=>t.id===topic);
  requireDesk(term,"Choose a supported registry topic.");
  const endpoint="https://"+host+"/v0.1/servers?limit=20&version=latest&search="+term.id;
  const supervisor=new ChandraSupervisor(createKnowledgeSyncPolicy({missionId:mission,allowedHosts:[host]}));
  const scope={missionId:mission,runId:null,capability:KNOWLEDGE_SYNC_CAPABILITY,now:new Date().toISOString()};
  const cap=supervisor.authorizeCapability(scope);
  store.recordAudit(cap.audit);
  requireDesk(cap.allowed,"Registry permission denied.");
  const gate=supervisor.authorizeProviderEgress({...scope,endpoint,dataClass:KNOWLEDGE_SYNC_DATA_CLASS,model:""});
  store.recordAudit(gate.audit);
  requireDesk(gate.allowed&&gate.canonicalEndpoint===endpoint,"Registry destination denied.");
  requireDesk(store.reserveRequest(mission),"Mission request allowance exhausted.");
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
    const raw=await metadata(await send(endpoint,{method:"GET",credentials:"omit",redirect:"error",signal:controller.signal,headers:{accept:"application/json"}}));
    const list=record(raw).servers;
    requireDesk(Array.isArray(list),"Invalid registry response.");
    const items:Candidate[]=[];
    for(const row of list.slice(0,20)){
      const server=record(record(row).server),name=server.name,version=server.version;
      if(typeof name!=="string"||!/^[a-z0-9.-]{1,80}\/[a-z0-9_.-]{1,70}$/i.test(name)||
        typeof version!=="string"||!/^[a-z0-9._+-]{1,60}$/i.test(version))continue;
      const remotes=Array.isArray(server.remotes)?server.remotes:[];
      const remote=record(remotes.find(r=>record(r).type==="streamable-http"));
      const item=candidate("Official registry",name,remote.url?remote:{type:"package"},true);
      item.version=version;
      item.name=name;
      const repo=record(server.repository).url;
      if(typeof repo==="string"&&/^https:\/\/(?:github|gitlab)\.com\/[\w.-]+\/[\w.-]+$/.test(repo))item.repository=repo;
      items.push(item);
    }
    return items;
  }finally{clearTimeout(timer);}
}
