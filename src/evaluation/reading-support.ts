import {sha256Digest} from "../contracts/index.ts";

/** Only these visible fields may enter passage selection. */
export interface PublicReading {
  readonly report: string;
  readonly question: string;
  readonly options: readonly string[];
}
interface Span {start:number; end:number; hash:string}
export interface PassageReview extends Span {
  reportHash:string;
  questionHash:string;
  optionsHash:string;
  optionHash:string;
  decision:"supports"|"contradicts"|"ambiguous";
}

const instructions = {
  fact:"Locate the relevant subject and stated fact. Check for an explicit exception or denial.",
  inference:"Use the reported facts to infer what follows. Avoid adding assumptions. A conclusion may be implicit.",
  ranking:"Compare alternatives against the requested criterion. Prefer the strongest evidence and check competing explanations.",
};

function framing(question:string) {
  const intent=question.replace(/\bat (?:least|most)\b/gi,"");
  const mode=/\b(?:best|worst|most|least|primary|strongest|weakest|rank|main|heaviest|lightest|largest|smallest|highest|lowest|earliest|latest|first|last)\b/i.test(intent) ? "ranking" :
    /\b(?:would|might|could|likely|infer\w*|impli\w*|suggest\w*|predict\w*|conclu\w*|probable)\b/i.test(intent) ? "inference":"fact";
  const negative=/\b(?:not|except|never|least|incorrect|false|unlikely|cannot|unsupported|excluding)\b/i.test(intent);
  const guide=instructions[mode]+(negative?" Respect the question's negation or exclusion.":"");
  return {mode,guide};
}

function passages(report:string) {
  return Array.from(report.matchAll(/[^.!?]+[.!?]*/gu),m=>{
    const text=m[0].trim();
    const start=m.index!+m[0].indexOf(text);
    return {start,end:start+text.length,text};
  }).filter(s=>s.text.length>0);
}

const stop=new Set("a an and are as at by did does for from how in is it of on or that the this to was were what when where which who with would".split(" "));
function terms(s:string) {
  return new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]).filter(t=>!stop.has(t))
    .map(t=>t.length>3 && /[^s]s$/.test(t)?t.slice(0,-1):t));
}
const overlap=(a:Set<string>,b:Set<string>)=>[...a].filter(t=>b.has(t)).length;
const counter=/\b(?:not|no|never|without|only|except|however|instead|but|denied|false|despite|rather|contradict\w*)\b/i;

/** Retrieve candidates only. Preserve source offsets and keep the whole report in the request. */
export function prepareEvidence(data:PublicReading) {
  const question=terms(data.question);
  const options=data.options.map(o=>terms(o.slice(3)));
  const seen=new Set<string>();
  const candidates=passages(data.report).flatMap(p=>{
    if(seen.has(p.text))return [];
    seen.add(p.text);
    const words=terms(p.text);
    const q=overlap(question,words);
    const relevance=options.map(o=>overlap(o,words)/Math.max(1,o.size));
    const score=q/Math.max(1,question.size)+Math.max(0,...relevance);
    return score>0?[{p,score,relevance,contrast:counter.test(p.text)}]:[];
  }).sort((a,b)=>b.score-a.score || a.p.start-b.p.start);
  const eligible=candidates.filter(c=>c.p.text.length<=600);
  const chosen=new Set<typeof candidates[number]>();
  // Reserve four bytes for the serialized array inside the user message.
  const encoder=new TextEncoder();
  let left=1300-4;
  function take(c:typeof candidates[number]|undefined){
    if(!c || chosen.size>=8 || chosen.has(c))return;
    const cost=encoder.encode(JSON.stringify(JSON.stringify(c.p.text))).length-2+1;
    if(cost<=left){
      chosen.add(c);
      left-=cost;
    }
  }
  // Cover distinct contrary and affirmative mentions across choices before adding repeats.
  for(const contrast of [true,false]){
    const group=eligible.filter(c=>c.contrast===contrast);
    const representatives=options.map((_,i)=>group.find(c=>c.relevance[i]!>0));
    take(group[0]);
    for(const c of group)if(representatives.includes(c))take(c);
  }
  for(const c of eligible)take(c);
  return {...framing(data.question),omitted:candidates.length-chosen.size,
    passages:[...chosen].map(c=>({...c.p,hash:sha256Digest(c.p.text)})).sort((a,b)=>a.start-b.start)};
}

type Verdict="supported"|"contradicted"|"conflicting"|"unresolved";
type Decision=PassageReview["decision"];

// A deliberately small closed grammar for explicit membership evidence.
// Unsupported language stays unresolved. Neither overlap nor a locator proves a fact.
// Exclusion is safe only for disjoint entries in a controlled vocabulary.
// Never infer that two arbitrary terms are mutually exclusive.
const entries=[["apple","apples"],["pear","pears"],["plum","plums"],["cherry","cherries"],
  ["peach","peaches"],["lemon","lemons"],["orange","oranges"],["banana","bananas"]];
const statement=/^(?:the )?([a-z]+) (contains only|contains no|does not contain|contains) ([a-z]+)\.?$/i;
function membership(question:string, option:string, text:string):Decision|null {
  const q=question.trim().toLowerCase();
  const subject=/^(?:which|what) (?:item|fruit|object|food) is in (?:the )?([a-z]+)\?$/.exec(q)?.[1] ??
    /^what does (?:the )?([a-z]+) contain\?$/.exec(q)?.[1];
  if(!subject || !/^[a-z]+$/i.test(option))return null;
  const fact=statement.exec(text);
  if(!fact || fact[1]!.toLowerCase()!==subject)return null;
  const relation=fact[2]!.toLowerCase(), value=fact[3]!.toLowerCase();
  const name=option.toLowerCase();
  const item=entries.find(group=>group.includes(value));
  const choice=entries.find(group=>group.includes(name));
  if(!item || !choice)return null;
  if(relation==="does not contain"||relation==="contains no")return item===choice?"contradicts":null;
  if(item===choice)return "supports";
  return relation==="contains only"?"contradicts":null;
}

/** Reviews belong to a separate trusted adjudication step, never the request builder. */
export function validateReviews(data:PublicReading,reviews:readonly PassageReview[]){
  if(!Array.isArray(reviews))throw new Error("Expected passage reviews");
  const optionsHash=sha256Digest(JSON.stringify(data.options));
  const reportHash=sha256Digest(data.report),questionHash=sha256Digest(data.question);
  const hashes=data.options.map(o=>sha256Digest(o));
  for(const v of reviews){
    if(!v || v.optionsHash!==optionsHash || v.reportHash!==reportHash||v.questionHash!==questionHash||!hashes.some(h=>h===v.optionHash)||
      !Number.isSafeInteger(v.start)||!Number.isSafeInteger(v.end)||v.start<0||v.end>data.report.length||v.end<=v.start||
      !data.report.slice(v.start,v.end).trim()||sha256Digest(data.report.slice(v.start,v.end))!==v.hash||
      !["supports","contradicts","ambiguous"].includes(v.decision))throw new Error("Unbound passage review");
  }
  return {reportHash,questionHash,optionsHash,hashes};
}

/** Bind a blind review before any selection. Show offsets, never labels from a key. */
export function reviewSheet(data:PublicReading) {
  const {hashes,...binding}=validateReviews(data,[]);
  const {mode,passages,omitted}=prepareEvidence(data);
  return {binding,mode,omitted,options:hashes.map((optionHash,i)=>({letter:"ABCDEF"[i]!,optionHash})),
    passages:passages.map(({start,end,hash})=>({start,end,hash}))};
}

export function verifySelection(data:PublicReading,letters:readonly string[],reviews:readonly PassageReview[]=[]){
  const {reportHash,questionHash,optionsHash,hashes}=validateReviews(data,reviews);
  if(!letters.length || new Set(letters).size!==letters.length)throw new Error("Expected unique choices");
  // A fragment following a line wrap, qualification or retraction is unsafe.
  // Only fully parsed declarative reports may use the automatic rule.
  const sentences=passages(data.report);
  const understood=sentences.every(s=>{
    const value=statement.exec(s.text)?.[3]?.toLowerCase();
    return value!==undefined && entries.some(group=>group.includes(value));
  }) &&
    sentences.map(s=>s.text).join(" ")===data.report.trim().replace(/\s+/g," ");
  const choices=letters.map(letter=>{
    const index="ABCDEF".indexOf(letter);
    if(letter.length!==1||index<0||index>=data.options.length)throw new Error("Unavailable choice");
    const option=data.options[index]!.slice(3).trim();
    const spans:(Span&{decision:Decision;origin:"review"|"rule"})[]=[];
    for(const {text,start,end} of sentences){
      const decision=membership(data.question,option,text);
      if(decision)spans.push({start,end,hash:sha256Digest(text),decision,origin:"rule"});
    }
    for(const {start,end,hash,decision,optionHash} of reviews){
      if(optionHash===hashes[index])spans.push({start,end,hash,decision,origin:"review"});
    }
    const votes=new Set(spans.map(s=>s.decision));
    const independent=spans.some(s=>s.origin==="review" && s.decision!=="ambiguous");
    const status:Verdict=votes.has("supports")&&votes.has("contradicts")?"conflicting":
      !understood && !independent?"unresolved":votes.has("contradicts")?"contradicted":votes.has("supports")&&!votes.has("ambiguous")?"supported":"unresolved";
    return {letter,status,spans};
  });
  const status:Verdict=choices.some(c=>c.status==="conflicting")?"conflicting":
    choices.some(c=>c.status==="contradicted")?"contradicted":
    choices.every(c=>c.status==="supported")?"supported":"unresolved";
  return {reportHash,questionHash,optionsHash,status,choices};
}
