import {reasoningState,declaresIndependence,needsDialogue} from "./reasoning-state.ts";
import {projectConstraints} from "../contracts/active-constraints.ts";
import type {ConversationMessage,ProviderTokenUsage} from "../contracts/types.ts";
import type {
  TaskUpdate,
  WorkingCheckpoint,
  ContextProfile,
  ContextStage,
  Excerpt,
  TurnDigest,
  ConversationMemoryRecord,
} from "../contracts/working-context.ts";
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
  aiMemory?:ConversationMemoryRecord|null;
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

const SYNTHESIS_RE=/\b(?:report|summary|summarize|summarise|recap|overview|all\s+findings|everything\s+(?:you|we)\s+(?:found|have\s+found|discovered)|so\s+far|what\s+(?:did\s+we|have\s+we|did\s+you|have\s+you)\s+find|consolidate|raport|rezumat|tot\s+ce\s+ai\s+g[aă]sit)\b/i;

function isSynthesisOrContinuation(question:string):boolean {
  return SYNTHESIS_RE.test(question);
}

function isReadableGoalPrompt(raw:string):boolean {
  const words=raw.trim().slice(0,512).match(/\p{L}{2,}/gu)??[];
  if(words.length<4)return false;
  const distinct=new Set(words.map(w=>w.toLowerCase()));
  return distinct.size>=3;
}

function boundExcerptText(raw:string,maxChars:number):string {
  const clean=raw.replace(/\s+/g," ").trim();
  if(clean.length<=maxChars)return clean;
  const targetMatch=/\bhttps?:\/\/[^\s<>"')\]}]+/i.exec(clean);
  const rawUrl=targetMatch?.[0]?.replace(/[.,;:!?]+$/,"")??"";
  let targetHint="";
  if(rawUrl){
    try{
      const parsed=new URL(rawUrl);
      if(!parsed.username&&!parsed.password){
        const pathSeg=parsed.pathname.split("/").filter(Boolean)[0]??"";
        const label=pathSeg&&/^[a-zA-Z0-9._-]{1,32}$/.test(pathSeg)?`${parsed.host}/${pathSeg}`:parsed.host;
        if(!clean.slice(0,maxChars-24).includes(label))targetHint=` [target: ${label}]`;
      }
    }catch{/* ignore malformed URL */}
  }
  const budget=Math.max(40,maxChars-targetHint.length-1);
  const clipped=clean.slice(0,budget).replace(/\s+\S*$/,"").trim()||clean.slice(0,budget).trim();
  return `${clipped}…${targetHint}`;
}

function extractEntities(text:string):string[] {
  const found=new Set<string>();
  const add=(value:string)=>{
    const clean=value.trim();
    if(clean.length>=2&&clean.length<=64&&found.size<8)found.add(clean);
  };
  for(const m of text.matchAll(/\bCVE-\d{4}-\d{4,7}\b/gi))add(m[0].toUpperCase());
  for(const m of text.matchAll(/\b(?:F-\d+|H\d+)\b/g))add(m[0]);
  for(const m of text.matchAll(/\/[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+){0,2}/g)){
    const seg=m[0];
    if(seg.length>=4&&!/^\/(?:usr|var|tmp|etc|bin|dev|proc|sys|opt)\b/i.test(seg))add(seg);
  }
  for(const m of text.matchAll(/\b(?:XSS|SQLi|CSRF|SSRF|IDOR|JWT|RCE|LFI|XXE|CORS|CSP|OAuth|SAML|GraphQL|Actuator)\b/gi)){
    add(m[0].toUpperCase());
  }
  return [...found];
}

// Extract structured topic headings and technical entities only — never replay raw unverified assistant claims.
export function extractTurnDigest(sequence:number,question:string,answer:string):TurnDigest|null {
  if(!isReadableGoalPrompt(question))return null;
  const intent=boundExcerptText(question,110);
  const entities=extractEntities(`${question}\n${answer}`);
  const lines=answer.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const headings:string[]=[];
  for(const line of lines){
    if(headings.length>=3)break;
    if(/^#{1,4}\s+/.test(line)){
      const heading=line.replace(/^#{1,4}\s+/,"").replace(/[*_`]+/g,"").trim();
      if(heading.length>=4&&!/^(?:summary|overview|conclusion|next steps?)$/i.test(heading)){
        headings.push(boundExcerptText(heading,72));
      }
    }
  }
  if(headings.length===0&&entities.length===0)return null;
  const summary=headings.length>0
    ? boundExcerptText(headings.join(" · "),180)
    : `Topics: ${entities.slice(0,5).join(", ")}`;
  return {sequence,intent,summary,entities};
}

function digestScore(query:Set<string>,digest:TurnDigest):number {
  let score=overlap(query,`${digest.intent} ${digest.summary}`);
  for(const entity of digest.entities){
    if(overlap(query,entity)>0)score+=2;
  }
  return score;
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

/** Only a contiguous suffix can supply whole exchanges. Older excerpts and
 * digests are bounded memory aids and never supply a review receipt. */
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
  const pinnedGoal=!state.requested && !reset && !correction && !withheld && !w.restricted && !first ? (old?.goal ?? null) : null;
  // Reserve room for the opening request / pinned goal before selecting optional history.
  const requiredNote=scope||corrections.length||first||pinnedGoal?
    checkpoint({scope,opening:first?.text,goal:pinnedGoal??undefined,corrections:corrections.map(c=>c.text)}):"";
  const pressure=(demand+cost(requiredNote))/soft;
  const stage=stageFor(pressure);
  const max={normal:history.length>16?32:8,prune:5,compact:3,rebuild:2,recover:1}[stage];
  const replaced=old?.observations.some(k=>w.observationKeys.includes(k))??false;
  // A turn-only answer has no read grant. It may supply short conversational
  // continuity to another inline turn, never to an unrelated plain request.
  const expired=!!old && ((old.profile.observation==="next" && replaced) ||
    (old.profile.observation==="question" && (replaced || !w.observationKeys.length)));
  const synthesis=!task && isSynthesisOrContinuation(w.question);
  const query=terms(w.question+" "+(scope?.objective??"")+" "+(scope?.pending.join(" ")??"")+" "+(first?.text??pinnedGoal??""));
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
    const topicRelevant=synthesis||overlap(query,q.content)>0||((stage==="normal"||stage==="prune")&&overlap(query,a.content)>0);
    if(n && (history.length>=6 || stage!=="normal" || scope) && query.size && !topicRelevant){
      reason="outside current topic";break;
    }
    const units=unitsOf(q)+unitsOf(a);
    if(units>room){reason="remaining history budget";break}
    room-=units;stop=q.sequence-1;pairs.add(pair);n++;
  }
  const visible=new Set(history.filter(m=>m.sequence>stop).map(m=>m.messageId));
  const firstTurnVisible=history.some(m=>m.sequence===1&&visible.has(m.messageId));
  const opening=first && !gap && !visible.has(first.id)?first:undefined;
  const goalAnchor=!opening && pinnedGoal && !gap && !firstTurnVisible ? pinnedGoal : undefined;
  const pins=corrections.filter(c=>!visible.has(c.id));
  const basePayload={scope,opening:opening?.text,...(goalAnchor?{goal:goalAnchor}:{}),corrections:pins.map(c=>c.text)};
  const fixed=scope||pins.length||opening||goalAnchor?checkpoint(basePayload):"";
  let note=fixed;
  const recalled:Excerpt[]=[];
  const recalledDigests:TurnDigest[]=[];
  let includedMemory:Record<string,unknown>|undefined;
  // Never reach across a missing turn, a scope change or a blocked review.
  if(!standalone && !state.requested && !w.restricted && !gap && !reset && !correction && !withheld && stop>floor){
    const buildNote=(opts:{
      excerpts?:readonly Excerpt[];
      digests?:readonly TurnDigest[];
      memory?:Record<string,unknown>|undefined;
    })=>checkpoint({
      ...basePayload,
      ...(opts.memory?{workingMemory:opts.memory}:{}),
      ...(opts.digests&&opts.digests.length?{prunedTurns:[...opts.digests].sort((a,b)=>a.sequence-b.sequence).map(d=>({
        turn:d.sequence,intent:d.intent,summary:d.summary,...(d.entities.length?{entities:d.entities}:{}),
      }))}:{}),
      ...(opts.excerpts&&opts.excerpts.length?{operatorExcerpts:[...opts.excerpts].sort((a,b)=>a.sequence-b.sequence).map(x=>[x.sequence,x.text])}:{}),
    });

    // Assistant-derived memory & turn digests are strictly suppressed on isolated/independent turns.
    if(!independent){
      // 1. Advisory background AI memory (strictly gated by floor & pruned boundary).
      const mem=w.aiMemory;
      if(mem && mem.floor===floor && mem.throughSequence>floor && mem.throughSequence<=stop){
        const memPayload:Record<string,unknown>={
          advisoryOnly:true,
          throughTurn:mem.throughSequence,
          goal:mem.goal,
          ...(mem.confirmed.length?{confirmed:mem.confirmed}:{}),
          ...(mem.hypotheses.length?{hypotheses:mem.hypotheses}:{}),
          ...(mem.ruledOut.length?{ruledOut:mem.ruledOut}:{}),
          ...(mem.nextSteps.length?{nextSteps:mem.nextSteps}:{}),
        };
        const candidate=buildNote({memory:memPayload});
        if(cost(candidate)-cost(fixed)<=Math.min(384,room)){
          note=candidate;
          includedMemory=memPayload;
        }
      }

      // 2. Relevant pruned-turn digests (structured headings/entities from pruned turns not covered by AI memory).
      const digestFloor=includedMemory&&w.aiMemory?w.aiMemory.throughSequence:floor;
      const digestLimit=stage==="recover"?1:stage==="rebuild"?2:4;
      const digestCandidates=(old?.digests??[])
        .filter(d=>d.sequence>digestFloor&&d.sequence<=stop)
        .map(d=>({d,score:digestScore(query,d)}))
        .filter(x=>synthesis||x.score>0)
        .sort((a,b)=>b.score-a.score||b.d.sequence-a.d.sequence);
      for(const {d} of digestCandidates){
        const nextDigests=[...recalledDigests,d];
        const candidate=buildNote({memory:includedMemory,digests:nextDigests,excerpts:recalled});
        if(cost(candidate)-cost(fixed)>Math.min(480,room))continue;
        note=candidate;
        recalledDigests.push(d);
        if(recalledDigests.length>=digestLimit)break;
      }
    }

    // 3. Exact archived operator excerpts matching the active query.
    const seen=new Set(history.filter(m=>m.sequence>stop).map(m=>m.content));
    seen.add(w.question);
    if(opening)seen.add(opening.text);
    const candidates=(old?.entries??[]).filter(e=>e.sequence>floor && e.sequence<=stop)
      .map(e=>({e,score:overlap(query,e.text)})).filter(x=>x.score>0)
      .sort((a,b)=>b.score-a.score||b.e.sequence-a.e.sequence);
    for(const {e} of candidates){
      if(seen.has(e.text))continue;
      const nextExcerpts=[...recalled,e];
      const candidate=buildNote({memory:includedMemory,digests:recalledDigests,excerpts:nextExcerpts});
      if(cost(candidate)-cost(fixed)>Math.min(512,room))continue;
      note=candidate;recalled.push(e);seen.add(e.text);
      if(recalled.length===(stage==="recover"?1:3))break;
    }
  }
  const excerpts=new Map<string,string>();
  if(opening) excerpts.set(opening.id,"Opening goal");
  for(const entry of pins) excerpts.set(entry.id,"Active correction");
  for(const entry of recalled) excerpts.set(entry.id,"Relevant archived request");
  return {excerpts,floor,grantExpired:expired,gap,unitsOf,note,state:{...state,receipt:{...state.receipt,isolated:independent}},units:cost(note),stop,reason,stage,pressure,recalled:recalled.length+recalledDigests.length+(includedMemory?1:0),
    archived:Math.max(0,through-history.length),expired:expired || (!!old && old.profile.observation==="turn")?1:0,
  };
}

export function advanceWindow(w:WindowInput,missionId:string,conversationId:string,
    previousSequence:number,operator:{messageId:string;content:string},answer:string,
    profile:ContextProfile,provider:ProviderTokenUsage):WorkingCheckpoint {
  const {task,reset,correction,keepCorrections}=basis(w);
  const old=reset?null:w.previous;
  // Entries, corrections and opening MUST preserve exact operator.content so MONOLITH
  // verbatim integrity checks in getConversationContext pass. Long opening goals (>360 chars)
  // are preserved separately in `goal` (bounded) and `digests`.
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
  const goal=correction||complete||task?null:old?.goal??(!previousSequence&&!w.restricted&&operator.content.length>360&&isReadableGoalPrompt(operator.content)?boundExcerptText(operator.content,220):null);
  const floor=w.observation==="turn"||complete?previousSequence+2:
    reset||correction?previousSequence:priorFloor;
  const digests=correction?[]:[...(old?.digests??[])];
  if(!w.restricted && !correction && w.observation!=="turn" && answer.trim().length>0){
    const digest=extractTurnDigest(previousSequence+1,operator.content,answer);
    if(digest)digests.push(digest);
  }
  return {missionId,conversationId,through:previousSequence+2,task,profile,provider,
    lastPair:hashCanonicalValue([operator.messageId,operator.content,answer]),
    floor,opening,...(goal?{goal}:{}),entries:entries.filter(e=>e.sequence>floor).slice(-32),
    digests:digests.filter(d=>d.sequence>floor).slice(-24),
    corrections,
    observations:w.observationKeys};
}
