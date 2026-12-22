import type {UsageRecord} from "../contracts/index.ts";
import type {WorkingCheckpoint} from "../contracts/working-context.ts";
import {describeUsage} from "./context.ts";

// This projection may be opened after permissions change. Never include a
// prompt, source body, provider payload or private checkpoint text.
export function inspectConversation(usage:readonly UsageRecord[],checkpoint:WorkingCheckpoint|null) {
  const calls=new Map(usage.map(u=>[u.usageId,u]));
  const turns=usage.flatMap(u=>{
    const c=u.conversationLayers;
    if(!c) return [];
    const call=c.resultUsageId?calls.get(c.resultUsageId):null;
    const profile=c.profile;
    const status=c.status??"unrecorded";
    const qualified=status==="committed" && !!call?.checkpointDigest;
    const items=[...c.items??[]];
    for(const [i,s] of (c.sources?.included??[]).entries()) items.push({
      kind:"reference",label:"Reference "+(i+1),state:"included",units:s.units,reason:"Selected for this turn only"});
    for(const [i,s] of (c.sources?.omitted??[]).entries()) items.push({
      kind:"reference",label:"Reference "+(i+1),state:"omitted",units:0,reason:s.reason});
    return [{usageId:u.usageId,at:u.recordedAt,status,qualified,items,through:c.through??null,
      units:u.estimatedInputUnits,checkpointUnits:profile?.checkpoint??null,cache:profile?.reuse??null,
      actual:call?describeUsage([call])[0]??null:null,limits:profile?{target:profile.softBudget,hard:profile.hardLimit}:null,
      stage:profile?.stage??null,observation:profile?.observation??null}];
  });
  const task=checkpoint?.task;
  let previousUnits:number|null=null;
  return {through:checkpoint?.through??0,floor:checkpoint?.floor??0,
    task:task?{constraints:task.constraints.length,criteria:task.criteria.length,completed:task.completed.length}:null,
    turns:turns.map(t=>{
      const checkpointDelta=t.checkpointUnits!=null && previousUnits!=null ? t.checkpointUnits-previousUnits : null;
      if(t.qualified) previousUnits=t.checkpointUnits;
      return {...t,checkpointDelta};
    })};
}
