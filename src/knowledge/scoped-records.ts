import type { InvestigationDerivation, InvestigationOperation } from "../reasoning/investigation-checks.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import type {KnowledgeReferenceSource} from "../contracts/index.ts";
import {checkTables,operations,type Operation,type Derivation} from "../reasoning/record-checks.ts";

// Precedence is opt-in. A reference cannot instruct the reader to pick a policy.
// Preserve punctuation and case of identifiers and use integer comparisons.
function policy(question:string){
  if (!question.trim().startsWith("{")) return null;
  try {
    const request=strictJson(question) as {resolve?:Record<string,unknown>};
    if(!request?.resolve || Object.keys(request).length!==1)return null;
    const {subject,region,day,field,operation}=request.resolve;
    if(Object.keys(request.resolve).length!==5 || typeof subject!=="string" || !subject.trim() || subject.length>120 ||
      ![region,field].every(s=>typeof s==="string"&&/^[\w-]{1,80}$/.test(s)) ||
      typeof day!=="number" || !Number.isSafeInteger(day)||day<0||day>999999999||
      !operations.includes(operation as Operation))return null;
    return {subject:subject.trim(),region:String(region),day,field:String(field),operation:operation as Operation};
  }catch{return null;}
}
const normalized=(s:string)=>s.trim().toLowerCase();
const fact=/^([\w-]+),\s*revision (\d{1,15}),\s*effective day (\d{1,9}),\s*(signed|draft|unsigned):\s*([\w-]+)\s*=\s*([^\r\n]{1,160}?)\.?$/i;
export function inspectRecords(message:string,documents:readonly KnowledgeReferenceSource[]){
  const q=policy(message);
  if(!q)return null;
  const {subject,field,region,day,operation}=q;
  const related=documents.filter(d=>normalized(d.title).startsWith(normalized(subject)+" "));
  const entries=related.filter(d=>normalized(d.title)===normalized(subject+" "+field));

  const versions=entries.map(d=>({id:d.referenceId,match:fact.exec(d.content.trim())}));
  const incomplete=!entries.length||versions.some(v=>!v.match || normalized(v.match[5]!)!==normalized(field));
  const eligible=versions.filter(v=>v.match && normalized(v.match[1]!)===normalized(region)
    && normalized(v.match[4]!)==="signed" && Number(v.match[3])<=day);
  const highest=eligible.reduce((n,v)=>Math.max(n,Number(v.match![2])),-1);
  const top=eligible.filter(v=>Number(v.match![2])===highest);
  const values=new Set(top.map(v=>v.match![6]!.trim()));
  const winners=top.map(v=>v.id).sort();
  const status=incomplete?"indeterminate":!top.length?"missing":values.size>1?"conflict":"resolved";
  const value=status==="resolved"?top[0]!.match![6]!.trim():null;
  const inactive=entries.map(d=>d.referenceId).filter(id=>!winners.includes(id)).sort();
  const tables=related.filter(d=>!entries.includes(d)).map(d=>({id:d.referenceId,content:d.content}));
  const direct=operation==="lookup";
  const calculation:Derivation|null=value && operation && !direct ? checkTables(operation,value,tables):null;
  const expected=status==="missing"?"unknown":status==="conflict"?"conflict":
    direct?value:calculation?.value??null;
  const required=[...winners,...(calculation?.inputs??[])];
  return {status,field,region,day,winners,inactive,value,required,expected,calculation,
    originalIds:entries.map(d=>d.referenceId),question:q,tables};
}
type Scope=ReturnType<typeof inspectRecords>;
export type SourceReview={scope:Scope;ids:readonly string[];level:"basic"|"precedence"|"multi-step";question:string;
  investigation?: {operation:InvestigationOperation; result:InvestigationDerivation|null}};
export function revisionSummary(scope:NonNullable<Scope>){
  // The verifier stays private. No resolved value, inferred answer, source rankings or computed steps.
  return {operation:scope.question.operation,policy:"Signed records in scope through the given day. Highest revision wins."};
}

// Parse the closed two-key response grammar before JSON.parse can erase duplicate keys.
const str=String.raw`"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"`;
const ids=String.raw`"sources"\s*:\s*\[\s*(?:`+str+String.raw`(?:\s*,\s*`+str+String.raw`)*)?\s*\]`;
const ans=String.raw`"answer"\s*:\s*`+str;
const shape=new RegExp(String.raw`^\s*\{\s*(?:`+ans+String.raw`\s*,\s*`+ids+"|"+ids+String.raw`\s*,\s*`+ans+String.raw`)\s*\}\s*$`);
function decode(text:string){
  if(text.length>32768||!shape.test(text))return null;
  try {
    const r=JSON.parse(text) as {answer:string;sources:string[]};
    return r.answer.trim()&&new Set(r.sources).size===r.sources.length?r:null;
  }catch{return null;}
}
export function checkSourceReply(review:SourceReview,text:string,previous?:{question:string;message:string}){
  const {scope}=review;
  const fail=(reason:string)=>({ok:false,reason});
  const pass={ok:true,reason:"accepted"};
  const answer=decode(text);
  if(review.investigation) {
    const result=review.investigation.result;
    if(!answer || !result) return fail("investigation-derivation-unavailable");
    if(answer.answer!==result.answer) return fail("investigation-answer-not-supported");
    if(answer.sources.length!==result.sources.length || result.sources.some(id=>!answer.sources.includes(id)) || answer.sources.some(id=>!review.ids.includes(id))) return fail("investigation-citation-path-incomplete");
    return pass;
  }
  if(!scope&&!answer){
    // Leave ordinary conversational prose alone. Do not silently accept malformed
    // structured source answers, including duplicate keys.
    return /^\s*\{/.test(text)&&/"sources"\s*:/.test(text)?fail("invalid-source-answer"):pass;
  }
  if(!answer)return fail("invalid-source-answer");
  if(answer.sources.some(id=>!review.ids.includes(id)))return fail("citation-not-delivered");
  const prior=previous&&decode(previous.message);
  const sameQuestion=previous && (scope ? JSON.stringify(policy(previous.question))===JSON.stringify(scope.question)
    : normalized(previous.question)===normalized(review.question));
  if(prior && sameQuestion && normalized(prior.answer)!==normalized(answer.answer) && scope?.expected==null
      && answer.sources.every(id=>prior.sources.includes(id)))return fail("unsupported-revision");
  if(!scope)return pass;
  if(scope.status==="indeterminate")return fail("incomplete-source-policy");
  if(scope.expected===null)return fail("unverified-derivation");
  if(normalized(answer.answer)!==normalized(scope.expected))return fail("value-not-supported");
  if(answer.sources.length!==scope.required.length||scope.required.some(id=>!answer.sources.includes(id)))
    return fail("citation-path-incomplete");
  // For derived answers re-run only the cited table rows. Never carry the full
  // record set or this private check into the operator message or stored trace.
  if(scope.calculation && scope.value && scope.question.operation){
    const support=scope.tables.filter(r=>answer.sources.includes(r.id));
    const replay=checkTables(scope.question.operation,scope.value,support);
    if(!replay || normalized(replay.value)!==normalized(answer.answer))return fail("citation-replay-failed");
  }
  return pass;
}
