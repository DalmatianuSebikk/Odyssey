import {randomBytes} from "node:crypto";
import {estimateStructuredUnits} from "../ae35/estimator.ts";
import {diagnostics,defaults,inspections,validPreferences,type DiagnosticKind,type DiagnosticReceipt} from "../contracts/diagnostics.ts";
import {validLog,type CommandOutput,type OutputReview} from "../mcp/caveman.ts";
import {localReport} from "../views/diagnostics.ts";
import type {WebDeps,WebRequest,contextOptions} from "./api.ts";

type Scope={missionId:string;conversationId:string|null;linkedRunId:string|null};
export interface OutputPreview {
  scope:string; log:CommandOutput; expires:number;
  diagnostic?:{key:string;id:string;salUsed:boolean;halUsed:boolean;settings:string};
}
type Pending={
  id:string; scope:string; key:string; revision:string; kind:DiagnosticKind;
  source:DiagnosticReceipt["source"]; created:number; digest:string|null; compress:boolean;
  changes:string[]; expires:number;
};
const bytes=(s:string)=>new TextEncoder().encode(s).length;
const error=(status:400|403|409|502,message:string)=>({status,error:message});
const ok=(data:Record<string,unknown>)=>({status:200 as const,data});
const stale=()=>error(409,"This preview expired or the scope changed. Review it again.");
const bad=()=>error(400,"Check the operation, scope and explicit approval.");
function originalOutput(text:string):OutputReview{
  const log={text,exitCode:null,omitted:0};
  const before=estimateStructuredUnits(log);
  return {...log,before,after:before,method:"unchanged",version:"original"};
}

export function createDiagnostics(deps:WebDeps,previews:Map<string,OutputPreview>,
    attach:(preview:Omit<OutputPreview,"expires">)=>string,bind:(s:Scope)=>string,options:typeof contextOptions){
  const pending=new Map<string,Pending>();
  const verifying=new Map<string,string>();
  const summaries=new Map<string,{time:number;text:string}>();
  const preferences=()=>{
    const p=deps.store.diagnosticPreferences();
    return validPreferences(p)?p:defaults;
  };
  return async (body:Record<string,unknown>,scope:Scope,request:WebRequest)=>{
    const {missionId,conversationId}=scope;
    const {store}=deps;
    const connection=deps.connections?.state();
    if(connection?.locked)return error(403,"Diagnostics are disabled in this pilot.");
    const {action,id,confirm}=body;
    const fields=(...names:string[])=>Object.keys(body).every(k=>["action","missionId","conversationId",...names].includes(k));
    const key=JSON.stringify([missionId,conversationId]);
    if(action==="progress"){
      if(!fields("id")||typeof id!=="string")return bad();
      return verifying.get(id)===bind(scope)?ok({phase:"Verifying output with Caveman"}):stale();
    }
    const settings=deps.settingsStore.load();
    const runtime=deps.openMission(missionId,{...options(settings),sal:true});
    const {harness}=runtime;
    if(!harness.canInspectDiagnostics(missionId))return error(403,"Local inspection unavailable for this mission.");
    const chat=conversationId?store.getConversation(missionId,conversationId):null;
    if(conversationId&&(!chat||chat.linkedRunId))return stale();
    const bound=bind(scope);
    const prefs=preferences();
    const revision=()=>JSON.stringify([deps.settingsStore.load(),preferences(),
      conversationId?store.getConversation(missionId,conversationId)?.updatedAt:null]);
    const now=Date.now();
    const sal=!!(prefs.sal&&conversationId&&runtime.salAvailable&&runtime.salReady!==false);
    if(connection&&request.headers["x-odyssey-model-revision"]&&request.headers["x-odyssey-model-revision"]!==connection.revision)return stale();
    if(action==="settings"){
      if(!fields("confirm","preferences")||confirm!==true||!validPreferences(body.preferences))return bad();
      store.saveDiagnosticPreferences(body.preferences);
      return ok({preferences:body.preferences});
    }
    if(action==="reopen"){
      if(!fields("ticket")||typeof body.ticket!=="string")return bad();
      const entry=previews.get(body.ticket);
      if(!entry||!entry.diagnostic||entry.scope!==bound||entry.expires<=now||entry.diagnostic.key!==key||
        entry.diagnostic.settings!==JSON.stringify(settings))return stale();
      return ok({sal:sal&&!entry.diagnostic.salUsed,hal:!entry.diagnostic.halUsed});
    }
    if(action==="sal"){
      if(!fields("ticket","claim","confirm")||confirm!==true||typeof body.ticket!=="string"||
        typeof body.claim!=="string"||!body.claim.trim()||body.claim.length>2000)return bad();
      const entry=previews.get(body.ticket);
      const review=entry?.diagnostic;
      if(!sal||!conversationId||!entry||!review||review.salUsed||entry.expires<=now||entry.scope!==bound||
        review.settings!==JSON.stringify(settings)||review.key!==key||
        connection&&request.headers["x-odyssey-model-revision"]!==connection.revision)return stale();
      review.salUsed=true;
      try{
        const result=await harness.reviewDiagnostic(missionId,conversationId,body.claim,entry.log.text,request.signal);
        store.markDiagnostic(key,review.id,"sal");
        if(bind(scope)!==bound)return stale();
        return ok({result});
      }catch{return error(502,"SAL could not complete this review. Check configuration and context limits before retrying.");}
    }
    const records=store.diagnosticHistory(key);
    const history=records.filter(h=>h.expires>now);
    const expired=records.filter(h=>h.expires<=now);
    const summary=summaries.get(key);
    const entries=[...previews].filter(([,v])=>v.diagnostic?.key===key);
    // Never let an intervening operation silently enlarge a reviewed cleanup.
    const changes=(kind:DiagnosticKind)=>{
      if(kind==="forget")return [...records.map(r=>r.id),...(summary?["summary"+summary.time]:[])];
      if(kind==="refresh")return summary?["summary"+summary.time]:[];
      if(kind!=="cleanup")return [];
      return [...expired.map(r=>r.id),...entries.filter(([,v])=>v.expires<=now).map(([k])=>k),
        ...[...pending.values()].filter(p=>p.key===key&&p.expires<=now).map(p=>p.id),
        ...(summary&&summary.time+600000<=now?["summary"+summary.time]:[])];
    };
    if(action==="list"&&fields()){
      return ok({catalogue:diagnostics,preferences:prefs,history,sal,salModel:harness.getSalIdentity()?.modelIdentity,
        cached:summary&&summary.time+600000>now?summary:null,expired:expired.length});
    }
    if(action==="preview"){
      const {kind,source,compress}=body;
      if(!fields("kind","source","compress")||typeof kind!=="string"||!Object.hasOwn(diagnostics,kind)||
        !(source==="operator"||source==="hal"||source==="sal")||typeof compress!=="boolean"||
        source!=="operator"&&!Object.hasOwn(inspections,kind))return bad();
      const name=kind as DiagnosticKind;
      const digest=compress?deps.caveman?.status().digest??null:null;
      const p:Pending={id:randomBytes(24).toString("hex"),scope:bound,key,kind:name,source,created:now,
        expires:now+600000,compress,digest,changes:changes(name),revision:revision()};
      if(pending.size>=32)pending.delete(pending.keys().next().value!);
      pending.set(p.id,p);
      return ok({id:p.id,kind:name,source,digest,count:p.changes.length,expires:p.expires,compress,
        persistent:name==="forget"||name==="cleanup",retain:prefs.days});
    }
    if(typeof id!=="string"||!(action==="approve"||action==="reject")||
      (action==="approve"?(!fields("confirm","id")||confirm!==true):!fields("id")))return bad();
    const p=pending.get(id);
    if(!p||p.scope!==bound)return stale();
    pending.delete(id);
    if(action==="reject")return ok({rejected:true});
    const current=()=>!request.signal?.aborted&&Date.now()<p.expires&&bind(scope)===p.scope&&p.revision===revision()&&
      JSON.stringify(changes(p.kind))===JSON.stringify(p.changes)&&harness.canInspectDiagnostics(missionId);
    if(!current())return stale();
    const {kind}=p;
    const maintenance=kind==="cleanup"||kind==="forget";
    const original=maintenance?diagnostics[kind][0]+" · "+p.changes.length+" records or references removed. Conversations and usage preserved.":
      localReport(kind,{missionId,conversationId,deps,runtime,history,expired:expired.length,active:entries.filter(([,e])=>e.expires>now).length});
    if(!validLog(original,null))return error(409,"Diagnostic output unavailable or too large.");
    let review=originalOutput(original);
    let compression:DiagnosticReceipt["compression"]=p.compress?"unavailable":"off";
    if(p.compress&&p.digest&&deps.caveman){
      verifying.set(id,p.scope);
      try{
        review=await deps.caveman.preview(original,null,p.digest,request.signal);
        compression="verified";
      }catch{compression="failed";}
      finally{verifying.delete(id);}
    }
    if(!current()||((maintenance||kind==="refresh")&&summaries.get(key)!==summary))return stale();
    const completed=Date.now();
    const receipt:DiagnosticReceipt={id,kind,source:p.source,created:p.created,completed,duration:completed-now,
      status:compression==="failed"||kind!=="selftest"&&original.includes("WARN")?"warning":"completed",
      compression,method:review.method,before:review.before,after:review.after,bytes:bytes(original),
      compactBytes:bytes(review.text),hal:false,sal:false,expires:completed+prefs.days*86400000};
    const remove=kind==="forget"?records:kind==="cleanup"?expired:[];
    if(!store.updateDiagnostics(key,remove.map(r=>r.id),prefs.days&&kind!=="forget"?receipt:undefined,
        maintenance?records.map(r=>r.id):undefined))return stale();
    if(kind==="cleanup"){
      for(const token of p.changes){
        if(pending.get(token)?.key===key)pending.delete(token);
        if(previews.get(token)?.diagnostic?.key===key)previews.delete(token);
      }
    }
    if(maintenance&&summary&&p.changes.includes("summary"+summary.time))summaries.delete(key);
    if(kind==="refresh"){
      if(summaries.size>=16)summaries.delete(summaries.keys().next().value!);
      summaries.set(key,{time:completed,text:original});
    }
    const ticket=attach({scope:p.scope,log:{text:review.text,exitCode:null,omitted:review.omitted},
      diagnostic:{key,id,settings:JSON.stringify(settings),salUsed:!sal,halUsed:false}});
    return ok({original,review,ticket,receipt,compression,sal});
  };
}
