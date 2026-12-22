/** Offline paired comparison. A receipt is data, never a callable transport. */
import {sha256Digest} from "../src/contracts/index.ts";
import {answerInstruction, inspectAnswer} from "../src/evaluation/reading-answer.ts";
import {hasDuplicateKeys} from "../src/evaluation/json-keys.ts";
import {prepareEvidence, validateReviews, verifySelection, type PassageReview, type PublicReading} from "../src/evaluation/reading-support.ts";
import {parseOpenAiChatResponse} from "../src/hal/index.ts";
import {ensure} from "./hotpot-common.ts";
import {largeModel} from "./hotpot-reader.ts";
import {glmModel} from "./glm-format.ts";
import {visible} from "./matched-reading.ts";
import {replayHal} from "./reading-hal.ts";

export const profiles = ["qwen-local","glm-high","glm-max"] as const;
export type Profile = typeof profiles[number];
const arms = ["direct","odyssey-hal"] as const;
type Arm = typeof arms[number];
const limit = 8192;

export interface Receipt {
  readonly arm: Arm;
  readonly repeat: number;
  readonly hash: string;
  readonly reply: string | {error:"timeout"|"transport"};
}

export function parseCase(raw:string) {
  try {
    const doc=JSON.parse(raw);
    if(doc && typeof doc==="object" && !Array.isArray(doc) && !hasDuplicateKeys(raw))return doc;
  } catch { /* do not expose invalid input */ }
  throw new Error("Invalid offline case");
}

function project({report,question,options}:PublicReading) {
  ensure(typeof report==="string" && report.trim() && typeof question==="string" && Array.isArray(options),
    "Expected report, question and options");
  const values=[...options];
  visible(question,values);
  ensure(new Set(values.map(v=>v.slice(3).trim())).size===values.length,"Duplicate option");
  return {report,question,options:values};
}

function settings(profile:Profile) {
  ensure(profiles.includes(profile),"Unknown profile");
  return profile==="qwen-local" ? {model:largeModel,temperature:0,seed:3208,reasoning_effort:"none"} :
    {model:glmModel,thinking:{type:"enabled"},reasoning_effort:profile==="glm-high"?"high":"max",do_sample:false};
}

function request(data:PublicReading,profile:Profile,guide:string|null) {
  const reading=visible(data.question,data.options);
  const task="Answer the question using only the supplied report. "+answerInstruction(reading);
  const input=guide===null ? data : {...data,candidatePassages:prepareEvidence(data).passages.map(p=>p.text)};
  return JSON.stringify({...settings(profile),max_tokens:limit,stream:false,response_format:{type:"json_object"},
    messages:[{role:"system",content:guide===null?task:task+" "+guide+
      " Check candidate passages against the full report. They may be incomplete or conflicting."},
      {role:"user",content:JSON.stringify(input)}]});
}

/** One repeat per arm. Reverse the opening arm within each pair of rounds. */
export function readingPlan(input:PublicReading,profile:Profile) {
  const data=project(input);
  const first=parseInt(sha256Digest(JSON.stringify(data)).slice(-1),16)%2;
  const guide=prepareEvidence(data).guide;
  return [0,1].flatMap(repeat=>(repeat===first?arms:[...arms].reverse()).map(arm=>{
    const body=request(data,profile,arm==="direct"?null:guide);
    // Retain the Phase 1 wire-size guard on both sides. Never truncate the report.
    ensure(new TextEncoder().encode(body).length<=24000,"Reading request exceeds the plan budget");
    return {arm,repeat,body,hash:sha256Digest(body)};
  }));
}

function decode(reply:Receipt["reply"],model:string,data:PublicReading,ids:Set<string>) {
  const rules=visible(data.question,data.options);
  const missing=(error:"envelope"|"timeout"|"transport")=>({
    ...inspectAnswer(null,null,rules,null,limit,error),usage:null,usageConflict:false,
  });
  if(typeof reply!=="string")return missing(reply.error);
  let doc;
  try {
    doc=JSON.parse(reply);
    if(hasDuplicateKeys(reply))return missing("envelope");
  } catch { return missing("envelope"); }
  if(typeof doc?.id==="string" && doc.id.trim()){
    ensure(!ids.has(doc.id),"Reused response identifier");
    ids.add(doc.id);
  }
  const parsed=parseOpenAiChatResponse(reply,{});
  const observed=parsed.ok?parsed.parsed.providerUsage:parsed.observed?.providerUsage??null;
  const output=observed?.output??null,input=observed?.input??null;
  const reasonConflict=output!==null && (observed?.reasoning??0)>output;
  const cacheConflict=input!==null && (observed?.cacheRead??0)>input;
  const total=doc?.usage?.total_tokens;
  const usageConflict=reasonConflict || cacheConflict || (output!==null && output>limit) ||
    (total!=null && input!==null && output!==null && total!==input+output);
  const usage=observed && {...observed,...(reasonConflict?{reasoning:null}:{}),
    ...(cacheConflict?{cacheRead:null,uncachedInput:null}:{})};
  const choice=doc?.choices?.[0];
  const ok=parsed.ok && choice?.message?.role==="assistant" && doc?.model===model &&
    choice.error==null && choice.message.error==null && choice.delta==null;
  const result=inspectAnswer(parsed.ok?parsed.parsed.text:null,choice?.finish_reason,rules,
    output,limit,ok?undefined:"envelope");
  return {...result,usageConflict,usage};
}

export async function replayReading(input:PublicReading,profile:Profile,records:readonly Receipt[],
  reviews:readonly PassageReview[] = []) {
  const data=project(input);
  validateReviews(data,reviews);
  const plan=readingPlan(data,profile);
  const ids=new Set<string>();
  ensure(Array.isArray(records) && records.length===plan.length,"Missing or extra repeat");
  const bound=plan.map(p=>{
    const matches=records.filter(r=>r && r.repeat===p.repeat && r.arm===p.arm && r.hash===p.hash);
    ensure(matches.length===1,"Unmatched or duplicated repeat");
    const reply=matches[0]!.reply;
    ensure(typeof reply==="string" || (reply && (reply.error==="timeout" || reply.error==="transport")),
      "Missing or unknown receipt outcome");
    return {...p,reply};
  });
  const model=settings(profile).model;
  const rows:{
    arm:Arm; repeat:number; hash:string; letters:string[];
    diagnostics:DecodedAnswer["diagnostics"] & {reasoning:number|null;input:number|null;
      cacheRead:number|null;uncachedInput:number|null;cacheWrite:number|null;usageConflict:boolean};
    support:ReturnType<typeof verifySelection>|null; halAccepted:boolean|null;
  }[]=[];
  for(const {arm,repeat,hash,reply} of bound) {
    const read=(packet:PublicReading,guide:string|null)=>{
      ensure(sha256Digest(request(packet,profile,guide))===hash,"Replay request drift");
      return decode(reply,model,packet,ids);
    };
    const result=arm==="direct"?{...read(data,null),halAccepted:null}:
      await replayHal(data,model,limit,read,reviews);
    const {letters,diagnostics,usage,usageConflict,halAccepted}=result;
    const support=letters.length?verifySelection(data,letters,reviews):null;
    ensure(halAccepted===null || halAccepted===(support?.status==="supported"),"Unexpected HAL decision");
    rows.push({arm,repeat,hash,letters,diagnostics:{...diagnostics,usageConflict,
      reasoning:usage?.reasoning??null,input:usage?.input??null,cacheRead:usage?.cacheRead??null,
      uncachedInput:usage?.uncachedInput??null,cacheWrite:usage?.cacheWrite??null},support,halAccepted});
  }
  const summary=arms.map(arm=>{
    const group=rows.filter(r=>r.arm===arm);
    const invalid=group.filter(r=>r.diagnostics.reason!==null).length;
    const answers=new Set(group.map(r=>r.letters.toSorted().join("")));
    return {arm,pairs:1,usable:invalid?0:1,disagreements:invalid?0:answers.size-1,invalid};
  });
  return {mode:"offline-replay",profile,rows,summary};
}
export type DecodedAnswer = ReturnType<typeof decode>;
