import {assignment} from "../contracts/active-constraints.ts";
import {hashCanonicalValue} from "../contracts/canonical.ts";
import {evaluateExpression,exactText,type Fraction} from "../reasoning/checked-expression.ts";
import type {ReasoningReceipt} from "../contracts/working-context.ts";

type Field={index:number;formula:boolean;expression:string};
type Derived={number:Fraction;inputs:number[]};
const instruction=/^calculate\s*:/i;
const followup=/\b(?:previous|earlier|above|your|you said|that answer|that result|that number|it|those|them|continue|elaborate|explain why)\b|^why\b/i;

export function needsDialogue(question:string) {
  return followup.test(question)||/\b(?:prior|last|again|compare|above|instead|same|revisit|remember|repeat|refer back|as before|follow.up)\b/i.test(question);
}

// Only a complete, unconditional directive in the operator's task can opt into
// isolation. A quoted example, an assumption or an incidental adjective cannot.
export function declaresIndependence(constraints:readonly string[]) {
  return constraints.some(line=>!/^assum(?:ption|e)\s*:/i.test(line)&&line.split(/[.!?]\s+/).some(sentence=>
    /^(?:(?:each|every) [\p{L}-]+ is independent|(?:process|treat|consider|handle|evaluate|assess|answer|review) (?:each|every) [\p{L}-]+ independently)[.!]?$/iu.test(sentence.trim())));
}

/** The only numerical inputs are uniquely named, unitless operator assignments.
 * Current and prior model output, source text and assumptions are never bindings. */
export function reasoningState(constraints:readonly string[],question:string,restricted:boolean,unresolved:boolean,independent=false) {
  const fields=new Map<string,Field>();
  const conflicts=new Set<string>();
  const assumptions:string[]=[],rules:string[]=[],inputs:string[]=[];
  constraints.forEach((line,index)=>{
    if(/^assum(?:ption|e)\s*:/i.test(line)){assumptions.push(line);return}
    const m=/^([A-Za-z_][A-Za-z_0-9]*)\s*(:=|=)\s*(.*)$/.exec(line);
    if(!m){(assignment(line)?inputs:rules).push(line);return}
    const [,key,op,value]=m;
    if(fields.has(key!))conflicts.add(key!);
    fields.set(key!,{index,formula:op===":=",expression:value!});
    if(op==="=")inputs.push(line);else rules.push(line);
  });
  const memo=new Map<string,Derived>(),path=new Set<string>();
  function calculate(expression:string):Derived{
    const indexes=new Set<number>();
    const number=evaluateExpression(expression,name=>{
      const v=read(name);
      for(const index of v.inputs)indexes.add(index);
      return v.number;
    });
    return {number,inputs:[...indexes].sort((a,b)=>a-b)};
  }
  function read(name:string):Derived {
    const field=fields.get(name);
    if(!field||path.has(name)||conflicts.has(name)||unresolved)throw Error("unavailable binding");
    const cached=memo.get(name);
    if(cached)return cached;
    if(!field.formula&&!/^[+-]?\d+(?:\.\d+)?$/.test(field.expression))throw Error("not a scalar");
    path.add(name);
    try {
      const result=calculate(field.expression);
      result.inputs.push(field.index);
      memo.set(name,result);
      return result;
    }finally{path.delete(name)}
  }
  const derived:string[]=[],blocked:string[]=[];
  for(const [name,field] of fields){
    if(!field.formula)continue;
    try{derived.push(name+" = "+exactText(read(name).number))}
    catch{blocked.push(name)}
  }
  const requested=instruction.test(question);
  let answer:string|undefined,dependencies:number[]=[];
  if(requested&&!restricted){
    try{
      const result=calculate(question.replace(instruction,""));
      dependencies=result.inputs;
      answer=exactText(result.number);
    }catch{ /* Block the request before dispatch. */ }
  }
  const structured=fields.size>0||assumptions.length>0||inputs.length>0;
  // General dialogue keeps its original prompt. Explicit formula and
  // assumption syntax still carries labels without removing conversation.
  const project=structured&&(independent||requested||assumptions.length>0||blocked.length>0||derived.length>0);
  const isolated=requested||(independent&&!restricted&&structured&&!followup.test(question));
  const receipt:ReasoningReceipt={
    inputs:inputs.length,assumptions:assumptions.length,derived:derived.length,blocked:blocked.length,
    conflicts:conflicts.size,isolated,dependencies,calculation:requested?"pending":"none",
    digest:hashCanonicalValue({constraints,derived,blocked,unresolved,dependencies,question,answer}),
  };
  const labels=project?{
    operatorInputs:inputs,unverifiedAssumptions:assumptions.length?assumptions:undefined,
    computed:derived.length?derived:undefined,
    unresolved:blocked.length?blocked:undefined,conflicts:conflicts.size?[...conflicts]:undefined,
    priorAnswers:isolated?undefined:"unverified dialogue only",
  }:undefined;
  return {receipt,labels,rules:project?rules:constraints,answer,requested};
}
