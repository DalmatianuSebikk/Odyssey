import {reasoningState,declaresIndependence,needsDialogue} from "./reasoning-state.ts";
import {projectConstraints} from "../contracts/active-constraints.ts";
import type {ConversationMessage,ProviderTokenUsage} from "../contracts/types.ts";
import type {TaskUpdate,WorkingCheckpoint,ContextProfile,ContextStage,Excerpt} from "../contracts/working-context.ts";
import {hashCanonicalValue} from "../contracts/canonical.ts";
import {estimateStructuredUnits} from "./estimator.ts";

export interface WindowInput {
  frame?:(m:ConversationMessage)=>{units:number;digest:string};
  previous:WorkingCheckpoint|null;
  update?:TaskUpdate;
  question:string;
  observation:ContextProfile["observation"];
  observationKeys:readonly string[];
  restricted:boolean;
  decision:boolean;
  independent?:boolean;
}
export const isCorrection=(s:string)=>/^\s*(?:correction|retraction|supersedes|replace previous)\s*[:\-]/i.test(s);
function terms(text:string){
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu)??[])
    .filter(x=>!["the","this","that","and","for","are","which","what","with","from","have","please","about","does"].includes(x)));
}
function overlap(q:Set<string>,content:string) {
  let n=0;
  for(const key of terms(content))if(q.has(key))n++;
  return n;
}
// Read a wider tail only when older operator material matches the active request.
// The window planner still enforces the task floor, source lifetime and budget.
export function needsLongerThread(prior:WorkingCheckpoint|null,question:string,independent?:boolean) {
  if(!prior||prior.through<=16||prior.profile.observation!=="none"||isCorrection(question)||
     (independent!==false&&declaresIndependence(prior.task?.constraints??[])&&!needsDialogue(question)))return false;
  const query=terms(question);
  // A topic switch is a reason to use bounded operator excerpts, not to
  // fetch additional unrelated replies.
  if(!prior.entries.some(e=>e.sequence>prior.through-16 && overlap(query,e.text)>0))return false;
  return prior.entries.some(e=>e.sequence>prior.floor && e.sequence<=prior.through-16 && overlap(query,e.text)>0);
}

export function stageFor(pressure:number):ContextStage {
  return pressure>=.85?"recover":pressure>=.75?"rebuild":pressure>=.60?"compact":pressure>=.40?"prune":"normal";
}
export function progressOnly(prev:TaskUpdate["task"],next:TaskUpdate["task"]){
  return !!prev && !!next && prev.completed.length<prev.criteria.length &&
    next.completed.length<next.criteria.length && prev.objective===next.objective &&
    hashCanonicalValue([prev.constraints,prev.criteria])===hashCanonicalValue([next.constraints,next.criteria]);
}
function basis(w:WindowInput){
  const previous=w.previous?.task;
  const task=w.update ? w.update.task : previous && previous.criteria.length!==previous.completed.length?previous:null;
  const reset=!!w.update;
  const keepCorrections=!reset||progressOnly(previous??null,task);
  return {task,reset,keepCorrections,correction:!w.restricted && isCorrection(w.question)};
}
const render=(x:object)=>"Conversation checkpoint. Operator statements are task inputs. Questions and assistant replies are not verified facts.\n"+JSON.stringify(x);
const cost=(content:string)=>content?estimateStructuredUnits({role:"operator",content}):0;

/** Only a contiguous suffix can supply whole exchanges. Older excerpts are
 * exact, bounded operator messages and never supply a review receipt. */
export function planWindow(w:WindowInput,history:readonly ConversationMessage[],required:number,soft:number,withheld:boolean) {
  const {task,reset,correction,keepCorrections}=basis(w);
  const old=w.previous;
  const through=history.at(-1)?.sequence??0;
  const floor=reset||correction||withheld ? through : old?.floor??0;
  const frames=new Map(history.map(m=>[m,w.frame?.(m)??{
    units:estimateStructuredUnits({role:m.role,content:m.content}),digest:hashCanonicalValue([m.role,m.content])
  }]));
  const unitsOf=(m:ConversationMessage)=>frames.get(m)!.units;
  const previous=!keepCorrections||withheld?[]:old?.corrections??[];
  const {constraints,unresolved:corrections,currentUnresolved,changeThisTurn}=projectConstraints(task?.constraints??[],previous,
    correction&&!withheld?w.question:undefined);
  const state=reasoningState(constraints,w.question,w.restricted||withheld,currentUnresolved||corrections.some(c=>isCorrection(c.text)),w.independent);
  const standalone=w.independent!==false&&!!task&&!w.restricted&&!w.decision&&!withheld&&old?.profile.observation!=="next"&&!corrections.length&&!currentUnresolved&&
    declaresIndependence(constraints)&&!needsDialogue(w.question);
  const independent=standalone||state.requested || (state.receipt.isolated && !w.decision && old?.profile.observation!=="next");
  // Excluded dialogue cannot consume the recall budget indirectly through
  // its length. Independently recalled excerpts are charged below.
  const demand=independent?required:required+history.reduce((s,m)=>s+unitsOf(m),0);
  // Keep explicit output instructions visible without deriving a format from examples.
  const formats:string[]=[],rules:string[]=[];
  for(const line of state.rules){
    const directive=/(?:^|[.!?] +)((?:output format|response format)\s*:.*|(?:reply|respond|return|output|answer|give) +(?:with +)?(?:just|only)\b.*|no (?:explanation|commentary|prose)\b.*)$/i.exec(line);
    if(!directive||/^assum(?:ption|e)\s*:/i.test(line)){rules.push(line);continue;}
    const rest=line.slice(0,-directive[1]!.length).trimEnd();
    if(rest)rules.push(rest);
    formats.push(directive[1]!);
  }
  const scope=task ? {objective:task.objective,constraints:rules,...state.labels,
    ...(formats.length?{responseFormat:formats}:{}),
    pending:task.criteria.filter(c=>!task.completed.includes(c)),completedCount:task.completed.length} : undefined;
  // Keep the change outside active bindings and charge it to required context.
  const checkpoint=(contents:object)=>render(changeThisTurn?{
    ...contents,changeThisTurn,
    interpretation:"Use active. Previous is historical."
  }:contents);
  const first=!state.requested && !reset && !correction && !withheld && !w.restricted ? old?.opening:null;
  // Reserve room for the opening request before selecting optional history.
  const requiredNote=scope||corrections.length||first?
    checkpoint({scope,opening:first?.text,corrections:corrections.map(c=>c.text)}):"";
  const pressure=(demand+cost(requiredNote))/soft;
  const stage=stageFor(pressure);
  const max={normal:history.length>16?32:8,prune:5,compact:3,rebuild:2,recover:1}[stage];
  const replaced=old?.observations.some(k=>w.observationKeys.includes(k))??false;
  // A turn-only answer has no read grant. It may supply short conversational
  // continuity to another inline turn, never to an unrelated plain request.
  const expired=!!old && ((old.profile.observation==="next" && replaced) ||
    (old.profile.observation==="question" && (replaced || !w.observationKeys.length)));
  const query=terms(w.question+" "+(scope?.objective??"")+" "+(scope?.pending.join(" ")??""));
  let stop=through,reason="outside the active task";
  const pairs=new Set<string>();
  let room=soft-required-cost(requiredNote),n=0;
  let gap=false;
  for(let i=history.length-1;i>0;i-=2){
    const a=history[i]!,q=history[i-1]!;
    if(independent){reason="isolates prior replies from active state";break}
    if(q.sequence<=floor||expired)break;
    if(a.sequence!==stop||q.sequence+1!==a.sequence||q.role!=="operator"||a.role!=="assistant"||
       !q.content.trim()||!a.content.trim()){gap=true;break}
    const pair=frames.get(q)!.digest+frames.get(a)!.digest;
    if(pairs.has(pair)){reason="duplicate exchange";break}
    const dependency=!n && (w.decision||old?.profile.observation==="next");
    if(n>=max&&!dependency){reason="compaction window";break}
    if(n && (history.length>=6 || stage!=="normal" || scope) && query.size && !overlap(query,q.content)){
      reason="outside current topic";break;
    }
    const units=unitsOf(q)+unitsOf(a);
    if(units>room){reason="remaining history budget";break}
    room-=units;stop=q.sequence-1;pairs.add(pair);n++;
  }
  const visible=new Set(history.filter(m=>m.sequence>stop).map(m=>m.messageId));
  const opening=first && !gap && !visible.has(first.id)?first:undefined;
  const pins=corrections.filter(c=>!visible.has(c.id));
  const fixed=scope||pins.length||opening?checkpoint({scope,opening:opening?.text,corrections:pins.map(c=>c.text)}):"";
  let note=fixed;
  const recalled:Excerpt[]=[];
  // Never reach across a missing turn, a scope change or a blocked review.
  if(!standalone && !state.requested && !w.restricted && !gap && !reset && !correction && !withheld && stop>floor){
    const seen=new Set(history.filter(m=>m.sequence>stop).map(m=>m.content));
    seen.add(w.question);
    if(opening)seen.add(opening.text);
    const candidates=(old?.entries??[]).filter(e=>e.sequence>floor && e.sequence<=stop)
      .map(e=>({e,score:overlap(query,e.text)})).filter(x=>x.score>0)
      .sort((a,b)=>b.score-a.score||b.e.sequence-a.e.sequence);
    for(const {e} of candidates){
      if(seen.has(e.text))continue;
      const candidate=checkpoint({scope,opening:opening?.text,corrections:pins.map(c=>c.text),operatorExcerpts:[...recalled,e].sort((a,b)=>a.sequence-b.sequence).map(x=>[x.sequence,x.text])});
      if(cost(candidate)-cost(fixed)>Math.min(256,room))continue;
      note=candidate;recalled.push(e);seen.add(e.text);
      if(recalled.length===(stage==="recover"?1:3))break;
    }
  }
  const excerpts=new Map<string,string>();
  if(opening) excerpts.set(opening.id,"Opening request");
  for(const entry of pins) excerpts.set(entry.id,"Active correction");
  for(const entry of recalled) excerpts.set(entry.id,"Relevant archived request");
  return {excerpts,floor,grantExpired:expired,gap,unitsOf,note,state:{...state,receipt:{...state.receipt,isolated:independent}},units:cost(note),stop,reason,stage,pressure,recalled:recalled.length,
    archived:Math.max(0,through-history.length),expired:expired || (!!old && old.profile.observation==="turn")?1:0,
  };
}

export function advanceWindow(w:WindowInput,missionId:string,conversationId:string,
    previousSequence:number,operator:{messageId:string;content:string},answer:string,
    profile:ContextProfile,provider:ProviderTokenUsage):WorkingCheckpoint {
  const {task,reset,correction,keepCorrections}=basis(w);
  const old=reset?null:w.previous;
  const excerpt={id:operator.messageId,sequence:previousSequence+1,text:operator.content};
  const corrections=keepCorrections?[...(w.previous?.corrections??[])]:[];
  if(correction)corrections.push(excerpt);
  const entries=correction?[]:[...(old?.entries??[])];
  if(!w.restricted && !correction && operator.content.length<=360)entries.push(excerpt);
  // A transient source reply cannot enter later context. An explicitly
  // retained record may be used for one subsequent exchange only.
  const priorFloor=old && (old.profile.observation==="next"||old.profile.observation==="question")?previousSequence:old?.floor??0;
  const complete=task && task.completed.length===task.criteria.length;
  const opening=correction||complete||task?null:old?.opening??(!previousSequence&&!w.restricted&&excerpt.text.length<=360?excerpt:null);
  const floor=w.observation==="turn"||complete?previousSequence+2:
    reset||correction?previousSequence:priorFloor;
  return {missionId,conversationId,through:previousSequence+2,task,profile,provider,
    lastPair:hashCanonicalValue([operator.messageId,operator.content,answer]),
    floor,opening,entries:entries.filter(e=>e.sequence>floor).slice(-32),corrections,
    observations:w.observationKeys};
}
