import {strictJson} from "../../extensions/defensive-import.ts";
import type {ProviderTokenUsage} from "../../contracts/index.ts";
import type {UtilityOffer} from "../../mcp/utilities.ts";
import type {HalAdapterResult,HalStreamHandlers} from "../types.ts";
import type {ProviderParseFailure} from "./openai-compatible.ts";

export type Continuation={messages:unknown[];current:()=>boolean;retryTool?:string;retryTools?:readonly string[];continueTools?:boolean;directReply?:string;directNote?:string;unverified?:boolean};
type Dict=Record<string,unknown>;
function object(v:unknown):Dict{
  if(!v||typeof v!=="object"||Array.isArray(v))throw Error("Invalid envelope");
  return v as Dict;
}
function only(v:unknown){
  if(!Array.isArray(v)||v.length!==1)throw Error("One call required");
  return object(v[0]);
}

export function prepareReportBody(body:string,anthropic:boolean,offer:UtilityOffer,continuation?:Continuation){
  const data=object(JSON.parse(body));
  if(!Array.isArray(data.messages))throw Error("Missing messages");
  delete data.functions;
  delete data.function_call;
  delete data.tool_choice;
  delete data.parallel_tool_calls;
  if (!data.stream) delete data.stream_options;
  const allowedRetryTools=continuation?.retryTools??(continuation?.retryTool?[continuation.retryTool]:null);
  data.tools=offer.definitions.filter(definition=>!allowedRetryTools||allowedRetryTools.includes(definition.name)).map(({name,description,inputSchema})=>anthropic
    ? {name,description,input_schema:inputSchema}
    : {type:"function",function:{name,description,parameters:inputSchema}});
  if(!continuation&&(offer.maxToolSteps??1)>1)data.messages.push({role:"user",content:`You may request up to ${offer.maxToolSteps} approved tool actions. Independent calls execute serially; stop when sufficient.`});
  if(continuation){
    data.messages.push(...continuation.messages);
    if(allowedRetryTools&&offer.preflight&&!anthropic){
      const canInstall=allowedRetryTools.includes("odyssey_command")&&allowedRetryTools.includes("odyssey_python");
      data.messages.push({role:"user",content:canInstall
        ? "The tool returned an error. Inspect the diagnostic fields, fix the issue (you may run odyssey_command to install a missing Python package into /odyssey-tools/py or inspect the worker environment if needed), and retry."
        : "The tool returned an error. Repair the tool call using the diagnostic fields and tool schema, including all required arguments."});
    }
    if(continuation.continueTools&&!allowedRetryTools){
      const remaining=offer.remainingToolSteps?.()??0;
      data.messages.push({role:"user",content:`Use another tool only if needed. ${remaining} additional tool actions remain; otherwise answer with the verified results.`});
    }else if(!allowedRetryTools){
      if(offer.preflight&&!anthropic){delete data.tools;data.messages.push({role:"user",content:"Answer the original operator request using the returned tool data. The tool step is complete."});}
      else data.tool_choice=anthropic?{type:"none"}:"none";
    }
  }
  return JSON.stringify(data);
}

// Only the closed local report functions are accepted here. Never forward provider
// objects verbatim, including unknown fields, to local code or the return trip.
export async function resolveReportCall(raw:string,anthropic:boolean,offer:UtilityOffer,signal?:AbortSignal,onTool?:HalStreamHandlers["onTool"],preserveOpenAiReasoning=false,onThinking?:HalStreamHandlers["onThinking"]):Promise<Continuation>{
  const rawLimit=Math.max(65536,(offer.maxArgumentBytes??256)*2);
  if(raw.length>rawLimit)throw Error("Response too large");
  const doc=object(JSON.parse(raw));
  if(doc.error!=null)throw Error("Provider error");
  const proposals:{id:string;name:string;args:unknown}[]=[];
  const blocks:Dict[]=[];
  const limits=offer.remainingToolSteps?.()??1;
  const argumentBytes=offer.maxArgumentBytes??256;
  let reasoningContent:string|undefined;
  function parseArguments(text:string){
    if(new TextEncoder().encode(text).byteLength>argumentBytes)throw Error("Tool arguments exceed the input limit.");
    try{return strictJson(text,argumentBytes);}catch(error){if(!offer.operational)throw error;return null;}
  }
  function propose(id:unknown,name:unknown,args:unknown){
    if(typeof id!=="string"||!/^[a-z0-9_.:\/-]{1,128}$/i.test(id)||typeof name!=="string"||
      !offer.definitions.some(definition=>definition.name===name)||proposals.some(p=>p.id===id)||proposals.length>=limits)throw Error("Invalid or over-budget tool proposal");
    proposals.push({id,name,args});
  }
  if(anthropic){
    if(doc.stop_reason==="max_tokens")throw Error("Model reached max_tokens before finishing the tool call. Increase context window or output limit in Settings → Memory & context.");
    if(doc.role!=="assistant"||(doc.stop_reason!=="tool_use"&&doc.stop_reason!=="end_turn")||!Array.isArray(doc.content))throw Error(`Unexpected Anthropic tool response (stop_reason=${String(doc.stop_reason??"unknown")}).`);
    for(const entry of doc.content){
      const b=object(entry);
      if(b.type==="tool_use"){
        const args=parseArguments(b.input===undefined?"{}":(JSON.stringify(b.input)??"null"));
        propose(b.id,b.name,args);blocks.push({type:"tool_use",id:b.id,name:b.name,input:args});
      }else if(b.type==="text"&&typeof b.text==="string")blocks.push({type:"text",text:b.text});
      else if(b.type==="thinking"&&typeof b.thinking==="string"){
        if(b.thinking.length>0)onThinking?.(b.thinking);
        if(typeof b.signature==="string")blocks.push({type:"thinking",thinking:b.thinking,signature:b.signature});
      }
      else if(b.type==="redacted_thinking"&&typeof b.data==="string")blocks.push({type:"redacted_thinking",data:b.data});
      else throw Error(`Unsupported Anthropic content block type "${String(b.type??"unknown")}".`);
    }
  }else{
    const choice=only(doc.choices),message=object(choice.message);
    if(choice.finish_reason==="length")throw Error("Model reached completion token limit before finishing the tool call.");
    if((choice.index!==undefined&&choice.index!==0)||
      message.role!=="assistant"||message.refusal!=null||message.function_call!=null||
      (message.content!=null&&typeof message.content!=="string")||!Array.isArray(message.tool_calls)||message.tool_calls.length===0||
      (choice.finish_reason!=="tool_calls"&&choice.finish_reason!=="stop"))throw Error(`Unexpected OpenAI tool response (finish_reason=${String(choice.finish_reason??"unknown")}).`);
    for(const entry of message.tool_calls){
      const call=object(entry),fn=object(call.function);
      if(call.type!=="function"||typeof fn.arguments!=="string")throw Error();
      propose(call.id,fn.name,parseArguments(fn.arguments));
    }
    if(typeof message.reasoning_content==="string"&&message.reasoning_content.length>0){
      onThinking?.(message.reasoning_content);
      if(preserveOpenAiReasoning)reasoningContent=message.reasoning_content;
    }else if(typeof message.reasoning==="string"&&message.reasoning.length>0){
      onThinking?.(message.reasoning);
    }
  }
  if(!proposals.length)throw Error("Missing tool proposals");
  // Validate the entire batch before executing any action. Native batches are
  // dispatched serially and every invocation still uses its own scoped grant.
  const checks:(()=>boolean)[]=[];
  const results:{id:string;content:string}[]=[];
  let retryTool:string|undefined,retryTools:readonly string[]|undefined,directReply:string|undefined,directNote:string|undefined,unverified=false;
  for(const proposal of proposals){
    if(signal?.aborted||!checks.every(current=>current()))throw Error("Tool permission changed.");
    if(unverified||offer.remainingToolSteps?.()===0){
      results.push({id:proposal.id,content:JSON.stringify({status:"skipped",message:"Previous action requires repair or completed the approved tool step budget."})});continue;
    }
    const outcome=await offer.call(proposal.name,proposal.args,signal,onTool);
    checks.push(outcome.current);results.push({id:proposal.id,content:JSON.stringify(outcome.result)});
    if(outcome.retry){
      retryTool=proposal.name;
      const availableNames=new Set(offer.definitions.map(d=>d.name));
      const candidateTools=(outcome.repairTools??[proposal.name]).filter(n=>availableNames.has(n));
      retryTools=candidateTools.length?candidateTools:[proposal.name];
    }
    if(outcome.unverified)unverified=true;
    if(outcome.directReply&&(proposals.length===1||proposal.name==="odyssey_propose_workflow")){directReply=outcome.directReply;directNote=outcome.directNote;}
  }
  const current=()=>!signal?.aborted&&checks.every(check=>check());
  return {current,...(retryTool?{retryTool}:{}),...(retryTools?{retryTools}:{}),...(directReply?{directReply}:{}),...(directNote?{directNote}:{}),...(unverified?{unverified:true}:{}),...(!unverified&&(offer.remainingToolSteps?.()??0)>0?{continueTools:true}:{}),messages:anthropic?[
    {role:"assistant",content:blocks},
    {role:"user",content:results.map(({id,content})=>({type:"tool_result",tool_use_id:id,content}))}
  ]:[
    {role:"assistant",content:null,...(reasoningContent!==undefined?{reasoning_content:reasoningContent}:{}),tool_calls:proposals.map(({id,name,args})=>({type:"function",id,function:{name,arguments:JSON.stringify(args)}}))},
    ...results.map(({id,content})=>({role:"tool",tool_call_id:id,content}))
  ]};
}

/** Local structured proposal lane for explicit requests for actual Python output. */
export async function resolvePythonProposal(text:string,offer:UtilityOffer,signal?:AbortSignal,onTool?:HalStreamHandlers["onTool"]):Promise<Continuation>{
  const args=strictJson(text,offer.maxArgumentBytes??16384);
  const {result,current,retry,directReply,unverified}=await offer.call("odyssey_python",args,signal,onTool);
  return {current,...(retry?{retryTool:"odyssey_python"}:{}),...(directReply?{directReply}:{}),...(unverified?{unverified:true}:{}),messages:[{role:"assistant",content:text},{role:"user",content:(retry?"The previous execution failed. Correct the source to match the supplied JSON data shape and address the error below; do not repeat the proposal unchanged. Return the corrected source and data only.\n":"Isolated worker result (data): ")+JSON.stringify(result)}]};
}

const INTRA_TURN_COMPACT_THRESHOLD_BYTES = 2048;
const INTRA_TURN_EXCERPT_CHARS = 900;
const ENTRY_TOOL_BOUND_BYTES = 6144;
const ENTRY_TOOL_EXCERPT_CHARS = 4000;

function compactToolContentString(
  content: string,
  thresholdBytes = INTRA_TURN_COMPACT_THRESHOLD_BYTES,
  excerptChars = INTRA_TURN_EXCERPT_CHARS,
): string {
  const originalBytes = new TextEncoder().encode(content).byteLength;
  if (originalBytes <= thresholdBytes) return content;
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      if (rec["ae35CompactedInTurn"]) return content;
      const bodyField = typeof rec["stdout"] === "string" && rec["stdout"].length > 0
        ? "stdout"
        : typeof rec["text"] === "string" && rec["text"].length > 0
          ? "text"
          : typeof rec["stderr"] === "string" && rec["stderr"].length > 0
            ? "stderr"
            : null;
      if (bodyField) {
        const raw = String(rec[bodyField]);
        const headLen = Math.floor(excerptChars * 0.65);
        const tailLen = excerptChars - headLen;
        const excerpt = raw.length > excerptChars
          ? `${raw.slice(0, headLen)}\n... [AE-35 compacted ${raw.length - excerptChars} chars${typeof rec["evidenceId"] === "string" ? `; full output saved in ${rec["evidenceId"]}` : ""}] ...\n${raw.slice(-tailLen)}`
          : raw;
        const compact: Record<string, unknown> = {};
        for (const key of ["status", "exitCode", "server", "tool", "evidenceId", "resultDigest", "surfaceLedger", "errorType", "missingModule", "errorLine", "message", "error", "networkHint"]) {
          if (rec[key] !== undefined) compact[key] = rec[key];
        }
        compact[bodyField] = excerpt;
        compact["ae35CompactedInTurn"] = { originalBytes, retainedChars: excerpt.length };
        const serialized = JSON.stringify(compact);
        if (new TextEncoder().encode(serialized).byteLength < originalBytes) return serialized;
      }
    }
  } catch {
    // Non-JSON tool content falls through to bounded excerpt below.
  }
  const head = content.slice(0, excerptChars);
  return JSON.stringify({
    excerpt: head,
    ae35CompactedInTurn: { originalBytes, retainedChars: head.length },
  });
}

function mapToolMessages(
  messages: readonly unknown[],
  thresholdBytes: number,
  excerptChars: number,
): unknown[] {
  return messages.map((msg) => {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return msg;
    const rec = msg as Record<string, unknown>;
    if (rec["role"] === "tool" && typeof rec["content"] === "string") {
      const nextContent = compactToolContentString(rec["content"], thresholdBytes, excerptChars);
      return nextContent === rec["content"] ? msg : { ...rec, content: nextContent };
    }
    if (rec["role"] === "user" && Array.isArray(rec["content"])) {
      let changed = false;
      const nextBlocks = rec["content"].map((block) => {
        if (block && typeof block === "object" && !Array.isArray(block)) {
          const b = block as Record<string, unknown>;
          if (b["type"] === "tool_result" && typeof b["content"] === "string") {
            const nextContent = compactToolContentString(b["content"], thresholdBytes, excerptChars);
            if (nextContent !== b["content"]) {
              changed = true;
              return { ...b, content: nextContent };
            }
          }
        }
        return block;
      });
      return changed ? { ...rec, content: nextBlocks } : msg;
    }
    return msg;
  });
}

/**
 * Append-only entry bounding: cap oversized (>6 KiB) tool outputs ONCE when
 * first appended to the turn transcript so prior rounds are never mutated
 * retroactively and provider KV prompt caching stays hot across all rounds.
 */
export function boundToolMessagesAtEntry(messages: readonly unknown[]): unknown[] {
  return mapToolMessages(messages, ENTRY_TOOL_BOUND_BYTES, ENTRY_TOOL_EXCERPT_CHARS);
}

/**
 * AE-35 intra-turn compaction helper (retained for explicit compaction callers).
 */
export function compactPriorToolMessages(messages: readonly unknown[]): unknown[] {
  return mapToolMessages(messages, INTRA_TURN_COMPACT_THRESHOLD_BYTES, INTRA_TURN_EXCERPT_CHARS);
}

// Providers may return arbitrary debugging material beside the actual counters.
export function reportCounters(value:unknown){
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const source=object(value),out:Dict={};
  for(const key of ["prompt_tokens","completion_tokens","total_tokens","input_tokens","output_tokens",
    "cache_read_input_tokens","cache_creation_input_tokens","prompt_tokens_details","completion_tokens_details"]){
    const v=source[key];
    if(typeof v==="number"&&Number.isSafeInteger(v)&&v>=0)out[key]=v;
    else if(key.endsWith("_details")&&v&&typeof v==="object"&&!Array.isArray(v)){
      const details:Dict={};
      for(const field of ["cached_tokens","cache_creation_tokens","reasoning_tokens"]){
        const n=object(v)[field];
        if(typeof n==="number"&&Number.isSafeInteger(n)&&n>=0)details[field]=n;
      }
      out[key]=details;
    }
  }
  return out;
}

export function joinReportUsage(first:ProviderParseFailure["observed"],requests:number,latency:number,last:HalAdapterResult):HalAdapterResult{
  const a=first?.providerUsage,b=last.providerUsage;
  const sum=(field:Exclude<keyof ProviderTokenUsage,"overlapSemantics">)=>{
    const x=a?.[field],y=b?.[field];
    return typeof x==="number"&&typeof y==="number"&&Number.isSafeInteger(x+y)?x+y:null;
  };
  const t=last.telemetry;
  const partial=!a||!b||t?.usagePartial===true;
  const providerUsage=a&&b?{input:sum("input"),uncachedInput:sum("uncachedInput"),output:sum("output"),
    cacheRead:sum("cacheRead"),cacheWrite:sum("cacheWrite"),reasoning:sum("reasoning"),
    overlapSemantics:a.overlapSemantics??"unknown"}:a??b??null;
  return {...last,providerUsage,telemetry:{
    requestCount:requests+(t?.requestCount??0),latencyMs:t?.latencyMs==null?null:latency+t.latencyMs,
    httpStatus:t?.httpStatus??null,providerRequestId:t?.providerRequestId??null,streamed:t?.streamed??false,
    rawUsage:{reportRounds:[reportCounters(first?.rawUsage),...(t?.rawUsage&&typeof t.rawUsage==="object"&&Array.isArray((t.rawUsage as {reportRounds?:unknown}).reportRounds)?(t.rawUsage as {reportRounds:unknown[]}).reportRounds.map(reportCounters):[reportCounters(t?.rawUsage)])]},...(partial?{usagePartial:true}:{})}};
}
