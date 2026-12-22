import type {Excerpt} from "./working-context.ts";

// Interpret only simple operator assignments. Preserve the full original
// checkpoint and transcript for integrity checks and operator edits.
export function assignment(text:string) {
  const match=/^([\p{L}\p{N}_-]+(?: +[\p{L}\p{N}_-]+){0,11}?)( +is +| *[:=] *)(?:now +)?([+-]?\d+(?:\.\d+)?(?: +[\p{L}%]+)?|[\p{L}_][\p{L}\p{N}_-]*)(\.?)$/iu.exec(text);
  if(!match)return null;
  const [,label,separator,value,end]=match;
  // Keep identifier case for explicit key/value syntax.
  const key=separator!.trim().toLowerCase()==="is"
    ? "noun:"+label!.replace(/^the +/i,"").toLowerCase().replace(/ +/g," ")
    : "field:"+label;
  return {key,label:label!,prefix:label!+separator!,value:value!,end:end!};
}

function replacement(text:string) {
  const marker=/^\s*(?:correction|supersedes|replace previous)\s*[:\-]\s*/i.exec(text);
  if(!marker)return null;
  const body=text.slice(marker[0].length).trim();
  // A separate question is local to this turn. Never guess which part of
  // a multi-clause declaration or conditional rule can be discarded.
  const question=/\.\s+[^.!?]+\?(?:\s|$)/u.exec(body);
  const statement=question?body.slice(0,question.index+1):body;
  const field=assignment(statement);
  const tail=question?body.slice(question.index+question[0].length).trim():"";
  return field?{...field,tail}:null;
}

export interface OperatorChange {
  readonly field:string;
  readonly previous:string;
  readonly active:string;
  readonly status:"changed"|"reaffirmed";
}

// Normalize signed decimal spelling without rounding or converting units.
function comparable(value:string) {
  const match=/^([+-]?)(\d+)(?:\.(\d+))?( .+)?$/u.exec(value);
  if(!match)return value;
  const whole=match[2]!.replace(/^0+(?=\d)/,"");
  const part=(match[3]??"").replace(/0+$/,"");
  const sign=match[1]==="-" && (whole!=="0"||part)?"-":"";
  return sign+whole+(part?"."+part:"")+(match[4]??"");
}

export function projectConstraints(original:readonly string[],previous:readonly Excerpt[],current?:string) {
  const constraints=[...original];
  const fields=original.map(assignment);
  let changeThisTurn:OperatorChange|undefined;
  function apply(text:string,record=false){
    const next=replacement(text);
    if(!next)return text;
    const index=fields.findIndex(f=>f?.key===next.key);
    if(index<0||fields.some((f,i)=>i!==index&&f?.key===next.key))return text;
    const field=fields[index]!;
    // Compare with the last projected value, including any earlier corrections.
    // The superseded value is never a binding in the active task.
    if(record){
      const before=field.value;
      changeThisTurn={field:field.label,previous:before,active:next.value,
        status:comparable(before)===comparable(next.value)?"reaffirmed":"changed"};
    }
    fields[index]={...field,value:next.value};
    constraints[index]=field.prefix+next.value+field.end;
    return next.tail;
  }
  const unresolved:Excerpt[]=[];
  for(const entry of previous){
    const text=apply(entry.text);
    if(text)unresolved.push({...entry,text});
  }
  // Unrecognized current changes must invalidate dependent arithmetic before
  // the correction has an archived excerpt. Preserve trailing instructions.
  const currentUnresolved=!!current && apply(current,true)===current;
  return {constraints,unresolved,currentUnresolved,changeThisTurn};
}
