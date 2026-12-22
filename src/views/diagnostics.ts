import {currentHostEnvironment,isInterfaceCompatible} from "../extensions/verify.ts";
import {ODYSSEY_EXTENSION_INTERFACE_VERSION} from "../contracts/index.ts";
import type {UsageRecord} from "../contracts/index.ts";
import {aggregateUsageRecords,OPENAI_OVERLAP_SEMANTICS,ANTHROPIC_OVERLAP_SEMANTICS} from "../ae35/usage.ts";
import {reviewOutput,validLog} from "../mcp/caveman.ts";
import type {WebDeps,WebMissionRuntime} from "../web/api.ts";
import type {DiagnosticKind,DiagnosticReceipt} from "../contracts/diagnostics.ts";

export function reconcileUsage(records:readonly UsageRecord[]){
  const seen=new Set<string>();
  let duplicates=0,inconsistent=0,partial=0;
  const rows=records.filter(row=>{
    if(seen.has(row.usageId)){duplicates++;return false;}
    seen.add(row.usageId);
    if(row.syntheticMock||row.operation.startsWith("ae35.")||row.operation==="context.compile")return true;
    const {input,output,uncachedInput,cacheRead,cacheWrite,reasoning,overlapSemantics}=row.providerTokens;
    if(input===null||output===null||row.telemetry?.usagePartial)partial++;
    if([input,output,uncachedInput,cacheRead,cacheWrite,reasoning].some(n=>n!==null&&(!Number.isSafeInteger(n)||n<0))||
      (overlapSemantics===OPENAI_OVERLAP_SEMANTICS &&
        ((reasoning!==null&&output!==null&&reasoning>output)||(cacheRead!==null&&input!==null&&
        (cacheRead>input||uncachedInput!==null&&uncachedInput+cacheRead!==input))))||
      (overlapSemantics===ANTHROPIC_OVERLAP_SEMANTICS && input!==null&&cacheRead!==null&&
        cacheWrite!==null&&uncachedInput!==null&&input!==uncachedInput+cacheRead+cacheWrite))inconsistent++;
    return true;
  });
  const a=aggregateUsageRecords(rows);
  return {duplicates,inconsistent,partial,estimate:a.totalEstimatedInputUnits,input:a.totalProviderInputTokens,
    output:a.totalProviderOutputTokens,reasoning:a.reportedProviderReasoningTokens,cacheRead:a.reportedProviderCacheReadTokens,
    cacheWrite:a.reportedProviderCacheWriteTokens,requests:a.totalProviderRequests,
    difference:a.totalProviderInputTokens===null||rows.some(r=>r.syntheticMock||r.estimatedInputUnits===null)
      ?null:a.totalProviderInputTokens-a.totalEstimatedInputUnits};
}

export function selfTestReport(){
  const required=["WARN fixture only","Error: synthetic assertion failed at example.ts:4","Expected 3, received 4","Ω · unknown row 173"];
  const text=["Synthetic diagnostic fixture",...Array(90).fill("(pass) repeated diagnostic [1ms]"),...required].join("\n");
  const checked=reviewOutput(text,1,"Synthetic diagnostic fixture","local fixture");
  if(!required.every(line=>checked.text.includes(line))||checked.exitCode!==1||validLog("",null)||
    !validLog(text,1)||!checked.omitted)throw Error("Diagnostic preservation check failed");
  return text+"\nLocal line checks passed · empty log rejected · failures above are simulated";
}

export interface Inspection {
  missionId:string; conversationId:string|null; deps:WebDeps; runtime:WebMissionRuntime;
  history:DiagnosticReceipt[]; expired:number; active:number;
}
export function localReport(kind:DiagnosticKind,x:Inspection){
  const {missionId,conversationId,runtime:r,deps,history}=x;
  const {store}=deps;
  const usage=()=>store.listUsage(missionId,conversationId?{conversationId}:{});
  const lines:string[]=[];
  const row=(name:string,value:unknown)=>lines.push(name+" · "+(value??"unknown"));
  const warn=(count:number,name:string)=>row((count?"WARN ":"")+name,count);
  if(kind==="selftest")return selfTestReport();
  if(kind==="health"||kind==="refresh"){
    const host=currentHostEnvironment();
    row("Odyssey version",host.odysseyVersion);
    row("Runtime","Bun "+host.bunVersion+" · "+host.platform);
    row("Extension interface compatible",isInterfaceCompatible(host.interfaceVersion,ODYSSEY_EXTENSION_INTERFACE_VERSION));
    row("SQLite available",store.listConversations(missionId).length>=0);
    row("Registered domains",deps.registry.listCapabilities().length);
    row("Heuristic registry",deps.heuristicRegistry?"available":"unavailable");
    row("MCP desk",deps.mcpDesk?"configured":"unavailable");
    row("Caveman installed",!!deps.caveman?.status().digest);
  }
  if(kind==="providers"||kind==="refresh"){
    const cfg=deps.connections?.state().route;
    const config=deps.settingsStore.inspect?.();
    row(config?.status==="invalid"?"WARN Web settings":"Web settings",config?.status);
    if(config)warn(config.ignored,"Ignored settings");
    row("HAL provider",r.halProvider??(r.halIsMock?"offline simulation":"unknown"));
    row("HAL model",r.halModel);
    row("HAL reasoning",cfg?.effort);
    row("HAL credentials",r.halIsMock?"not required":r.halCredentialConfigured);
    row("SAL model",r.harness.getSalIdentity()?.modelIdentity??"unavailable");
    row("SAL connection",cfg?.sal==="shared"?"shared":cfg?.sal==="off"?"off":cfg?"separate":"unknown");
    row("SAL reasoning",cfg?.salEffort);
    row("SAL ready",r.salReady??r.salAvailable);
    if(!r.halIsMock&&r.halCredentialConfigured===false)lines.push("WARN HAL credentials unavailable");
    if((deps.settingsStore.load().defaultSal||cfg&&cfg.sal!=="off")&&!(r.salReady??r.salAvailable))
      lines.push("WARN SAL requested but unavailable");
    lines.push("Configuration only · no connection test");
  }
  if(kind==="usage"||kind==="refresh"){
    const result=reconcileUsage(usage());
    lines.push("Usage summary · "+(conversationId?"conversation":"mission"));
    row("Estimated input units",result.estimate);
    row("Provider input tokens",result.input);
    row("Provider output tokens",result.output);
    row("Reported reasoning tokens (overlap possible)",result.reasoning);
    row("Reported cache read / write",(result.cacheRead??"unknown")+" / "+(result.cacheWrite??"unknown"));
    row("Recorded requests",result.requests);
    row("Reported input minus estimate",result.difference);
    warn(result.partial,"Missing or partial usage");
    warn(result.duplicates,"Duplicate usage IDs");
    warn(result.inconsistent,"Inconsistent counters");
    row("Actual charges",null);
  }
  if(kind==="context"||kind==="integrity"){
    if(!conversationId)return "Select a saved conversation to inspect its messages and context.";
    const inspection=r.harness.contextInspector(missionId,conversationId);
    const turns=inspection.turns.filter(t=>t.status==="committed");
    const last=turns.at(-1);
    const window=deps.settingsStore.load().providerContextWindowTokens?.hal??r.halContextWindowTokens;
    if(kind==="context"){
      row("Committed turns",turns.length);
      row("Compaction events",turns.filter(t=>t.stage==="compact").length);
      row("Last compiled input units",last?.units);
      row("Current window",window);
      row("Input utilization estimate",window&&last?.units!=null?(100*last.units/window).toFixed(1)+"%":null);
      row("Remaining before generation",window&&last?.units!=null?Math.max(0,window-last.units):null);
      row("Checkpoint units",last?.checkpointUnits);
      row("Last history units",last?.items.filter(i=>i.kind==="history"&&i.state==="included").reduce((n,i)=>n+(i.units??0),0));
      row("Last one-turn output units (included in question)",last?.items.find(i=>i.kind==="attachment")?.units);
      warn(turns.filter(t=>!t.qualified||t.limits&&t.units!=null&&t.units>t.limits.hard).length,"Unverified or over-budget turns");
    }else{
      const messages=store.listConversationMessages(missionId,conversationId);
      const rows=usage(),ids=new Set(rows.map(u=>u.usageId));
      row("Messages",messages.length);
      warn(messages.filter((m,i)=>m.sequence!==i+1||m.role!==(i%2?"assistant":"operator")).length,"Order errors");
      warn(messages.filter(m=>m.usageId&&!ids.has(m.usageId)||m.role==="assistant"&&!m.usageId).length,"Missing usage references");
      warn(rows.filter(u=>u.conversationLayers?.resultUsageId&&!ids.has(u.conversationLayers.resultUsageId)).length,"Missing result references");
      row("Checkpoint through",inspection.through);
      warn(Number(inspection.through>messages.length||inspection.floor>inspection.through),"Invalid checkpoint");
    }
  }
  if(kind==="cognition"){
    const rows=usage();
    row("HAL",r.halIsMock?"offline simulation":"configured");
    row("SAL reviewer",r.salAvailable?"configured":"unavailable");
    row("Recorded HAL operations",rows.filter(u=>u.operation.startsWith("hal.")).length);
    row("Recorded SAL operations",rows.filter(u=>u.operation.startsWith("sal.")).length);
    row("Recorded decisions",rows.filter(u=>u.inlineDecision).length);
    row("AE-35 context records",rows.filter(u=>u.conversationLayers).length);
    row("CHANDRA local inspection","authorized");
    row("MONOLITH","available");
  }
  if(kind==="storage"){
    row("Conversations in mission",store.listConversations(missionId).length);
    row("Scoped usage records",usage().length);
    row("Retained receipts",history.length);
    row("Expired receipts",x.expired);
    row("Active output previews",x.active);
    const before=history.reduce((n,h)=>n+h.before,0);
    row("Estimated units saved on retained projections",before-history.reduce((n,h)=>n+h.after,0));
    row("Local pass groupings",history.filter(h=>h.method==="local").length);
    row("MCP reductions",history.filter(h=>h.method==="mcp").length);
  }
  return lines.join("\n");
}
