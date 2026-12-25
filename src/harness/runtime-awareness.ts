import type {MonolithStore} from "../monolith/index.ts";
import {MISSION_FAMILIES,EXTENSION_TYPES} from "../contracts/index.ts";

export const HARNESS_STATUS_TOOL="odyssey_harness_status";
export {LOCAL_MISSION_STATUS_ADAPTER} from "../contracts/index.ts";
export type HarnessStatusTopic="mission"|"tools"|"workflows"|"extensions"|"overview";

/** A data-minimized view of the selected scope, suitable for any supported model route. */
export function currentScope(store:MonolithStore,missionId:string,linkedRunId:string|null=null){
  const mission=store.getMission(missionId);
  const replayOnly=store.replayOnly(missionId);
  const surface=mission&&missionId!=="general"?store.summarizeMissionSurface(missionId,10):null;
  const hasSurface=!!surface&&(surface.urls.total>0||surface.forms.total>0||surface.inputs.total>0||surface.apiEndpoints.total>0||surface.exclusions.length>0);
  const salQueue=mission&&missionId!=="general"?store.summarizeSalReviewQueue(missionId):null;
  const hasSalQueue=!!salQueue&&(salQueue.pending+salQueue.running+salQueue.completed>0);
  return {
    scope:missionId==="general"?"general-chat":"selected-mission",
    family:mission?.missionFamily&&MISSION_FAMILIES.includes(mission.missionFamily)?mission.missionFamily:null,
    view:linkedRunId===null?"standalone-chat":"linked-run-review",
    exists:!!mission,
    replayOnly,
    interactiveToolsAuthorized:linkedRunId===null&&!replayOnly,
    runStates:mission?store.runStateCounts(missionId):{},
    inventory:mission?store.missionInventoryCounts(missionId):{evidenceRecords:0,engagements:0},
    ...(hasSurface?{surfaceLedger:surface}:{}),
    ...(hasSalQueue?{salQueue}:{}),
    scopeNote:"inventory.engagements tracks structured field-web surveys only. In standalone-chat, granted operational tools (odyssey_command, odyssey_python, odyssey_mcp_call) are already operator-authorized for the target named in the operator's prompt without requiring an engagement record; verified tool outputs are automatically saved into mission evidence.",
  };
}

/** Catalogue counts only; names, paths, manifests and content are never returned. */
export function extensionInventory(store:MonolithStore){
  const entries=store.listExtensions();
  return EXTENSION_TYPES.map(type=>({type,installed:entries.filter(entry=>entry.type===type).length,enabled:entries.filter(entry=>entry.type===type&&entry.activation==="enabled").length}));
}

export function scopeFrame(store:MonolithStore,missionId:string,linkedRunId:string|null){
  const mission=store.getMission(missionId);
  const family=mission?.missionFamily&&MISSION_FAMILIES.includes(mission.missionFamily)?` (${mission.missionFamily})`:"";
  const scope=missionId==="general"?"general-chat":"selected-mission";
  const view=linkedRunId===null?"standalone-chat":"linked-run-review";
  if(view==="standalone-chat"){
    const inv=mission?store.missionInventoryCounts(missionId):{evidenceRecords:0,engagements:0};
    const surface=mission&&missionId!=="general"?store.summarizeMissionSurface(missionId,6):null;
    const hasSurface=!!surface&&(surface.urls.total>0||surface.forms.total>0||surface.inputs.total>0||surface.apiEndpoints.total>0||surface.exclusions.length>0);
    const salQueue=mission&&missionId!=="general"?store.summarizeSalReviewQueue(missionId):null;
    const hasSalQueue=!!salQueue&&(salQueue.pending+salQueue.running+salQueue.completed>0);
    return `\nOdyssey scope: ${scope}${family}; ${view}; evidence=${inv.evidenceRecords}, engagements=${inv.engagements}. The host resolves the selected mission. When operational tools (odyssey_command, odyssey_python, odyssey_mcp_call) are offered, they are already operator-authorized for the target named in the operator's prompt — do not refuse or wait for a separate engagement record when engagements=0, and do not waste a turn calling ${HARNESS_STATUS_TOOL} just to re-check scope or tools unless specifically asked. Verified tool outputs are automatically persisted as mission evidence.` + (hasSurface ? `\n${surface!.promptSummary}` : "") + (hasSalQueue ? `\n${salQueue!.promptSummary}` : "");
  }
  return `\nOdyssey scope: ${scope}${family}; ${view}. The host resolves the selected mission. Use ${HARNESS_STATUS_TOOL} when offered to read workflow or tool status. Use only approved evidence or linked context.`;
}

/** Operator metadata is shown locally; it is deliberately not copied to the model. */
export function localMissionReport(store:MonolithStore,missionId:string){
  const mission=store.getMission(missionId),scope=currentScope(store,missionId);
  if(!mission||missionId==="general")return "You are in General chat. Select or create a mission in Missions to work on its evidence. The /mission command opens the selected mission's local brief.";
  const label=(value:string)=>JSON.stringify(value).replace(/[<>`\[\]!*&]/g,char=>"\\u"+char.charCodeAt(0).toString(16).padStart(4,"0"));
  const states=Object.entries(scope.runStates).map(([state,count])=>`${count} ${state}`).join(", ")||"No runs";
  return ["## Current mission",`- ID — ${label(mission.missionId)}`,`- Name — ${label(mission.title.slice(0,200))}`,`- Objective — ${label(mission.objective.slice(0,500))}`,`- Family — ${scope.family??"unspecified"}`,`- Runs — ${states}`,`- Evidence and engagements — ${scope.inventory.evidenceRecords} evidence records, ${scope.inventory.engagements} engagements`,"Use /mission to inspect the local brief and approve evidence for one model turn."].join("\n");
}

/** Fixed, supported operator entrypoints. This contains no mission or target evidence. */
export const workflowGuide=[
  {task:"Create or switch a mission and launch a workflow",route:"Ask HAL to propose a workflow or use /plan. Approve the exact local proposal before the mission or workflow changes."},
  {task:"Analyze supplied logs, data or calculations",route:"Standalone chat; isolated Python or deterministic tools when configured and granted"},
  {task:"Research a vulnerability",route:"Public CVE tool; online lookup requires --online-advisories; offline cache is available"},
  {task:"Verify supplied detection labels",route:"Detection verification tool; actual rule execution needs its own evidence"},
  {task:"Investigate a mission, suspicious content or source evidence",route:"Select the mission in Missions; open /mission to review its brief and approve a scoped handoff"},
  {task:"Assess live web origins",route:"Either run interactive chat tools (odyssey_command, odyssey_python, odyssey_mcp_call) directly against the operator-named target, or start a structured field-web survey via `odyssey engagement start <origin>` or the workstation Start panel (read-only, active, or full depth)."},
  {task:"Verify stored field report totals",route:"In a paused or completed field mission, the authorized operator can verify the exact report totals in the qualified isolated Docker worker. Only numeric summary data is used."},
  {task:"Run a qualified laboratory assessment",route:"Missions / engagement workflows; choose the appropriate reviewed lab profile and approvals"},
  {task:"Review knowledge, skills, providers or permissions",route:"Settings / Integrations and AI Models; mission tool grants control effects"},
  {task:"Inspect results and prepare a report",route:"Select the mission and use the local review, evidence, summary and report views; SAL review when configured"},
] as const;

export function localWorkflowReport(){return ["## Odyssey workflow guide",...workflowGuide.map(item=>`- **${item.task}** — ${item.route}`),"Ask in ordinary language for the next step. HAL can inspect current scope and available tools; HAL can draft mission/workflow changes; explicit local approval is required before execution."].join("\n");}

export function awarenessQuestion(message:string):"mission"|"workflows"|undefined{
  const text=message.trim().toLowerCase().replace(/[?.!]+$/g, "");
  if(text==="/whereami"||text==="/mission"||/^(?:what is|what's|which is) (?:my|our|the) (?:current |selected |active )?mission(?: name)?$/.test(text)||/^(?:what|which) mission (?:am i (?:in|working on)|is (?:this|selected|active|current)|are we (?:in|working on))$/.test(text)||/^(?:show|identify|tell me) (?:the |my |our )?(?:current |selected )?mission$/.test(text))return "mission";
  if(text==="/workflow"||/^(?:show|list|explain) (?:the |available |odyssey )?workflows$/.test(text)||/^how (?:do i|can i) (?:use|navigate) (?:odyssey|the harness)$/.test(text))return "workflows";
}
