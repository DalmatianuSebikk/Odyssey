import {UtilityDesk,type Profiles} from "./utilities.ts";
import {createDefaultDomainRegistry} from "../discovery/index.ts";
import {hashCanonicalValue} from "../contracts/canonical.ts";
import {inspectLocalSkill,localSkill,prepareReference} from "./local-reference.ts";
import {randomUUID} from "node:crypto";
import {createExtensionCatalogue} from "../extensions/catalogue.ts";
import {verifyExtensionIntegrity} from "../extensions/verify.ts";
import type {MonolithStore} from "../monolith/index.ts";
import {buildMcpLifecycle} from "./lifecycle.ts";
import {clients,discover,publicEndpoint,requireDesk,type Candidate,type Desktop} from "./discovery.ts";
import {lookup,topics} from "./registry.ts";
import {McpVersions} from "./versions.ts";
import type {OperationalMcpRegistry} from "./operational-registry.ts";
import {ASSESSMENT_MCP_METHOD_MANIFEST_DIGEST, readAssessmentMcpMethodManifest} from "../knowledge/assessment-method.ts";

/** Bundled assessment methodology is a different inventory from imported
 * informational servers and report utility grants. This inspection performs no
 * probe, review or mission authorization. */
function assessmentMethods(){
  try{
    const manifest=readAssessmentMcpMethodManifest();
    const methods=(manifest.assessmentMethods??[]).map(method=>({
      ...method,packId:manifest.extensionId,packVersion:manifest.version,packDigest:ASSESSMENT_MCP_METHOD_MANIFEST_DIGEST,
      review:manifest.review.status,limitations:manifest.review.limitations,invocation:"engagement-scoped" as const,
    }));
    return {status:"reviewed-method" as const,methods};
  }catch{
    return {status:"unavailable" as const,methods:[]};
  }
}

interface Options extends Desktop{
  profiles?:Profiles;
  operations?:import("./operational-tools.ts").OperationalTools;
  operationalMcp?:OperationalMcpRegistry;
  store:MonolithStore;runtime:string;roots:readonly string[];locked:boolean;fetchImpl?:typeof fetch;
}
type Preview={candidate:Candidate;current:string|null;expires:number;topic:string;apps:string[]};
export class McpDesk{
  readonly tools:UtilityDesk;
  private readonly references=new Map<string,{digest:string;expires:number}>();
  get locked(){return this.options.locked;}
  get operationalMcp():OperationalMcpRegistry|undefined{return this.options.operationalMcp;}
  private readonly tickets=new Map<string,Preview>();
  private readonly versions:McpVersions;
  private querying=false;
  constructor(private readonly options:Options){
    this.tools=new UtilityDesk(options.store,options.locked,options.profiles,options.operations);
    this.versions=new McpVersions(options.runtime,options.store);
  }
  overview(){
    const {store,locked,roots}=this.options;
    const catalogue=createExtensionCatalogue({store,sourceRoots:roots});
    const covered=new Set<string>();
    const installed=store.listExtensions().filter(e=>e.type==="mcp-server").map(e=>{
      const lifecycle=buildMcpLifecycle(store,e.extensionId);
      const review=catalogue.reviewStatus(e.extensionId)?.status;
      const verified=verifyExtensionIntegrity(e.contentRoot,e.manifest).issues.length===0&&!!lifecycle.config;
      const trust=!verified||review==="rejected"||review==="excluded"?"Blocked":
        review!=="approved"?"Pending review":lifecycle.compatible?"Reviewed resources":"Blocked";
      const ready=verified&&review==="approved"&&lifecycle.compatible&&e.activation==="enabled";
      if(ready&&lifecycle.config?.approvedResourceUris.length)
        for(const tag of e.manifest.applicability.categories)covered.add(tag);
      const states=lifecycle.states;
      const metrics=Object.fromEntries(Object.entries(states).map(([key,state])=>[key,state.count]));
      const resources=lifecycle.resources;
      const reads=resources.reduce((n,r)=>n+r.reads,0);
      const failed=resources.reduce((n,r)=>n+r.failedReads,0);
      const history=this.versions.history(e.extensionId);
      return {trust,access:"informational-resources" as const,id:e.extensionId,version:e.version,activation:e.activation,hash:e.manifestHash,review,verified,
        status:!verified?"integrity failed":review!=="approved"?"review required":!lifecycle.compatible?"incompatible":
          !ready?"disabled":states.failed.observed?"last attempt failed":"enabled",
        url:publicEndpoint(lifecycle.config?.url,true),resources:lifecycle.config?.approvedResourceUris.length??0,
        metrics,reads,failed,readSuccessPercent:reads+failed?Math.round(100*reads/(reads+failed)):null,
        restrictions:e.manifest.review.limitations,platforms:e.manifest.runtime.platforms,
        permissions:e.manifest.capabilities,source:e.manifest.source.repository??"Bundled",
        lastConnected:states.connected.lastRecordedAt,lastFailure:lifecycle.failure?.reasonCode??null,history,
        usedIn: lifecycle.missionsTouched.length};
    });
    const recommended=topics.filter(t=>!covered.has(t.id));
    const skills=locked?[]:store.listExtensions().filter(localSkill).map(e=>({
      id:e.extensionId,hash:e.manifestHash,version:e.version,activation:e.activation,
      domain:e.manifest.applicability.domains[0],review:catalogue.reviewStatus(e.extensionId)?.status,
      verified:!verifyExtensionIntegrity(e.contentRoot,e.manifest).issues.length,
      compatible:e.compatibility.status==="compatible",
    }));
    return {locked,skills,domains:createDefaultDomainRegistry().listDomainIds(),toolCount:this.tools.count,assessment:assessmentMethods(),clients:clients(this.options).map(({id,label})=>({id,label})),installed,topics,
      recommendations:recommended,missions:this.options.store.listMissions().filter(m=>!store.replayOnly(m.missionId)).map(m=>m.missionId),
      operationalMcp:this.options.operationalMcp?this.options.operationalMcp.listServers():[]};
  }
  private offer(rows:Candidate[],apps:string[],topic:string){
    this.tickets.clear();
    return rows.map(candidate=>{
      if(!candidate.url)return candidate;
      const current=this.options.store.getExtension(candidate.id)?.manifestHash??null;
      const ticket=randomUUID();
      this.tickets.set(ticket,{candidate,current,expires:Date.now()+600000,topic,apps});
      const previous=current?this.versions.history(candidate.id).find(row=>row.hash===current):null;
      return {...candidate,current,ticket,previousEndpoint:previous?.url??null,previousUris:previous?.uris??[]};
    });
  }
  async change(data:Record<string,unknown>){
    const {action,confirm}=data;
    requireDesk(!this.options.locked,"Discovery and changes are unavailable in the locked pilot.");
    requireDesk(confirm===true,"Explicit approval required.");
    const only=(...fields:string[])=>requireDesk(Object.keys(data).every(k=>["action","confirm",...fields].includes(k)));
    if(action==="reference-inspect"){
      only("id","hash");
      const entry=typeof data.id==="string" && this.options.store.getExtension(data.id);
      requireDesk(entry && entry.manifestHash===data.hash,"Refresh before inspecting this skill.");
      return {text:inspectLocalSkill(this.options.runtime,entry)};
    }
    if(action==="reference-preview" || action==="reference-import"){
      const preview=action==="reference-preview";
      only("kind","name","text",data.kind==="skill"?"domain":"uris",...(preview?[]:["ticket"]));
      const ref=prepareReference(data.kind,data.name,data.text,data.domain,data.kind==="skill"?[]:data.uris);
      requireDesk(!this.options.store.getExtension(ref.preview.id),"Already installed. Inspect the existing entry.");
      const digest=hashCanonicalValue(ref.preview);
      const now=Date.now();
      for(const [key,pin] of this.references)if(pin.expires<=now)this.references.delete(key);
      if(preview){
        // Keep only a short-lived commitment. Never retain the uploaded file in this desk.
        const ticket=randomUUID();
        if(this.references.size>=32)this.references.delete(this.references.keys().next().value!);
        this.references.set(ticket,{digest,expires:now+600000});
        return {...ref.preview,ticket};
      }
      requireDesk(typeof data.ticket==="string" && this.references.get(data.ticket)?.digest===digest,
        "Selection changed or preview expired. Preview this file again.");
      this.references.delete(data.ticket);
      return {saved:ref.install(this.options.store,this.options.runtime)};
    }
    if(action==="permission"||action==="decision")return this.tools.change(data);
    if(action==="operational-scan"){
      only();
      const reg=this.options.operationalMcp;requireDesk(reg,"Operational MCP registry unavailable.");
      return {servers:reg.listServers()};
    }
    if(action==="operational-toggle"){
      only("id","enabled");
      const reg=this.options.operationalMcp;requireDesk(reg,"Operational MCP registry unavailable.");
      requireDesk(typeof data.id==="string"&&typeof data.enabled==="boolean","Provide server ID and enabled boolean.");
      try{return {server:reg.setEnabled(data.id,data.enabled),servers:reg.listServers()};}
      catch(e){requireDesk(false,e instanceof Error?e.message:"Unable to update MCP server.");}
    }
    if(action==="operational-probe"){
      only("id","mission");
      const reg=this.options.operationalMcp;requireDesk(reg,"Operational MCP registry unavailable.");
      requireDesk(typeof data.id==="string","Provide server ID.");
      const missionId=typeof data.mission==="string"&&data.mission?data.mission:"general";
      const res=await reg.probeTools(data.id,{missionId,runId:null,allowDisabled:true});
      return {probe:res,servers:reg.listServers()};
    }
    if(action==="operational-probe-all"){
      only("mission");
      const reg=this.options.operationalMcp;requireDesk(reg,"Operational MCP registry unavailable.");
      const missionId=typeof data.mission==="string"&&data.mission?data.mission:"general";
      return await reg.probeAllEnabled({missionId,runId:null});
    }
    if(action==="operational-add"){
      only("id","transport","command","args","url");
      const reg=this.options.operationalMcp;requireDesk(reg,"Operational MCP registry unavailable.");
      requireDesk(typeof data.id==="string"&&(data.transport==="stdio"||data.transport==="http"),"Provide valid server ID and transport (stdio or http).");
      try{
        const cfg=data.transport==="stdio"
          ? {id:data.id,transport:"stdio" as const,command:String(data.command??""),args:Array.isArray(data.args)?data.args.map(String):[]}
          : {id:data.id,transport:"http" as const,url:String(data.url??"")};
        requireDesk(cfg.transport==="stdio"?cfg.command.trim().length>0:cfg.url.trim().length>0,"Provide a non-empty command or URL.");
        return {server:reg.registerCustom(cfg),servers:reg.listServers()};
      }catch(e){requireDesk(false,e instanceof Error?e.message:"Unable to add operational MCP server.");}
    }
    if(action==="operational-remove"){
      only("id");
      const reg=this.options.operationalMcp;requireDesk(reg,"Operational MCP registry unavailable.");
      requireDesk(typeof data.id==="string"&&reg.removeCustom(data.id),"Custom MCP server not found.");
      return {removed:true,servers:reg.listServers()};
    }
    if(action==="discover"){
      only("apps");
      const result=discover(this.options,data.apps);
      return {...result,items:this.offer(result.items,data.apps as string[],"reference")};
    }
    if(action==="registry"){
      only("topic","mission");
      requireDesk(!this.querying,"Wait for the current registry lookup.");
      this.querying=true;
      try{
        const items=await lookup(this.options.store,data.mission,data.topic,this.options.fetchImpl??fetch);
        return {items:this.offer(items,[],String(data.topic)),files:[]};
      }finally{this.querying=false;}
    }
    if(action==="import"){
      only("ticket","current","uris","topic");
      const selection=typeof data.ticket==="string"?this.tickets.get(data.ticket):null;
      requireDesk(selection&&selection.expires>Date.now()&&selection.current===data.current,"Refresh this preview before importing.");
      const {candidate,apps}=selection;
      const {id,url,source}=candidate;
      requireDesk(url);
      if(apps.length){
        const fresh=discover(this.options,apps).items.find(x=>x.id===id);
        requireDesk(fresh?.url===url,"The local configuration changed. Discover it again.");
      }
      const topic=data.topic??selection.topic;
      requireDesk(typeof topic==="string"&&(topic==="reference"||topics.some(t=>t.id===topic)));
      const previous=this.options.store.getExtension(id);
      requireDesk((previous?.manifestHash??null)===data.current&&previous?.activation!=="enabled","Disable the current version and refresh the preview first.");
      const revision=apps.length?null:candidate.name+"@"+candidate.version;
      const saved=this.versions.install(id,data.current,url,data.uris,topic,source,revision);
      this.tickets.delete(data.ticket as string);
      return {saved};
    }
    if(action==="resources"){
      only("id","current","uris");
      requireDesk(typeof data.id==="string");
      return {saved:this.versions.resources(data.id,data.current,data.uris)};
    }
    if(action==="restore"){
      only("id","hash","current");
      requireDesk(typeof data.id==="string"&&typeof data.hash==="string");
      return {saved:this.versions.restore(data.id,data.current,data.hash)};
    }
    throw Error("Unsupported action");
  }
}
