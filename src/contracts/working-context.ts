import {projectConstraints,type OperatorChange} from "./active-constraints.ts";
import type {ProviderTokenUsage} from "./types.ts";

export interface TaskScope {
  readonly objective:string;
  readonly constraints:readonly string[];
  readonly criteria:readonly string[];
  readonly completed:readonly string[];
}
export interface TaskUpdate {readonly through:number; readonly task:TaskScope|null}
export type ContextStage="normal"|"prune"|"compact"|"rebuild"|"recover";
export type ReuseMode="local"|"off"|"prefix"|"verify";
export function validReuse(x:unknown):x is ReuseMode {
  return x==="off"||x==="local"||x==="prefix"||x==="verify";
}
export type ContextItem={
  kind:string;label:string;state:"included"|"omitted"|"expired"|"checkpoint";
  units:number|null;reason:string;
};
export interface ReuseReport {
  invalidation?:string;
  mode:ReuseMode; expired:boolean; verified:boolean;
  historyHits:number; historyBuilt:number; evidenceHits:number; evidenceBuilt:number;
  prefix:"off"|"excluded"|"unsupported"|"loopback"|"openai"|"anthropic";
}
export interface ReasoningReceipt {
  readonly inputs:number; readonly assumptions:number; readonly derived:number; readonly blocked:number;
  readonly conflicts:number; readonly isolated:boolean; readonly dependencies:readonly number[];
  readonly calculation:"none"|"pending"|"matched"|"replaced";
  readonly digest:string;
}
export interface ContextProfile {
  readonly reasoning?:ReasoningReceipt;
  readonly reuse?:Readonly<ReuseReport>;
  readonly system:number; readonly mission:number; readonly checkpoint:number;
  readonly current:number; readonly sources:number; readonly history:number; readonly total:number;
  readonly softBudget:number; readonly hardLimit:number; readonly pressure:number;
  readonly stage:ContextStage; readonly included:number; readonly excluded:number;
  readonly archived:number; readonly recalled:number; readonly expired:number;
  readonly observation:"none"|"turn"|"next"|"question";
}
export interface ConversationContext extends TaskUpdate {
  readonly changeThisTurn?:OperatorChange;
  readonly effectiveConstraints?:readonly string[];
  readonly profile:ContextProfile;
  readonly provider:ProviderTokenUsage;
}
export interface Excerpt {readonly id:string; readonly sequence:number; readonly text:string}
export interface TurnDigest {
  readonly sequence:number;
  readonly intent:string;
  readonly summary:string;
  readonly entities:readonly string[];
}
export interface ConversationMemoryRecord {
  readonly missionId:string;
  readonly conversationId:string;
  readonly floor:number;
  readonly throughSequence:number;
  readonly goal:string;
  readonly confirmed:readonly string[];
  readonly hypotheses:readonly string[];
  readonly ruledOut:readonly string[];
  readonly nextSteps:readonly string[];
  readonly modelIdentity:string|null;
  readonly updatedAt:string;
}
export interface WorkingCheckpoint extends ConversationContext {
  readonly missionId:string; readonly conversationId:string;
  readonly floor:number;
  readonly opening:Excerpt|null;
  readonly goal?:string|null;
  readonly entries:readonly Excerpt[];
  readonly digests?:readonly TurnDigest[];
  readonly corrections:readonly Excerpt[];
  readonly lastPair:string;
  readonly observations:readonly string[];
}
const exact=(obj:unknown,keys:string[])=>!!obj && typeof obj==="object" && !Array.isArray(obj) &&
  Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
const text=(v:unknown,n:number)=>typeof v==="string" && v.trim()===v && v.length>0 && v.length<=n && !/[\x00-\x1f]/.test(v);
const list=(x:unknown):x is string[]=>Array.isArray(x)&&x.length<=12 &&
  Array.from(x).every(v=>text(v,300)) && new Set(x).size===x.length;
export function validTaskUpdate(x:unknown):x is TaskUpdate {
  if(!exact(x,["through","task"]))return false;
  const {through,task}=x as TaskUpdate;
  if(!Number.isSafeInteger(through)||through<0)return false;
  if(task===null)return true;
  return exact(task,["objective","constraints","criteria","completed"]) &&
    text(task.objective,1200) && list(task.constraints)&&list(task.criteria)&&task.criteria.length>0&&
    list(task.completed)&&task.completed.every(c=>task.criteria.includes(c));
}
export function contextView(c:WorkingCheckpoint):ConversationContext {
  // Reconstruct from validated operator excerpts. No extra copy in storage.
  const last=c.corrections.at(-1);
  const recent=last && last.sequence===c.through-1;
  const state=c.task && projectConstraints(c.task.constraints,recent?c.corrections.slice(0,-1):c.corrections,recent?last.text:undefined);
  const active=state?.constraints;
  const changed=active?.some((v,i)=>v!==c.task!.constraints[i]);
  return {through:c.through,task:c.task,profile:c.profile,provider:c.provider,
    ...(state?.changeThisTurn?{changeThisTurn:state.changeThisTurn}:{}),
    ...(active&&changed?{effectiveConstraints:active}:{})};
}
