/** Offline serialization checks. No transport, credential access, or subscription entitlement. */
import { buildOpenAiChatBody, BUILTIN_PROVIDER_PROFILES, parseOpenAiChatResponse,
  validateProviderProfile } from "../src/hal/provider/index.ts";
import { ensure } from "./hotpot-common.ts";

export const glmModel="glm-5.4";
export const maxOutput=4096;

export function previewGlm(messages: readonly {role:string;content:string}[]) {
  const [system,user]=messages;
  ensure(messages.length===2 && system?.role==="system" && user?.role==="user" &&
    typeof system.content==="string" && system.content.trim() && typeof user.content==="string" &&
    user.content.trim(),"Expected a single public reading request");
  const profile=validateProviderProfile({...BUILTIN_PROVIDER_PROFILES["zai-coding"]!,model:glmModel,
    maxRetries:0,extraBody:{thinking:{type:"enabled"},reasoning_effort:"low",response_format:{type:"json_object"},
      max_tokens:maxOutput,do_sample:false}});
  return buildOpenAiChatBody({profile,stream:false,jsonMode:true,
    messages:[{role:"system",content:system.content},{role:"operator",content:user.content}]});
}

export function readGlm(raw:string) {
  const body=JSON.parse(raw);
  const choice=body?.choices?.[0];
  ensure(body?.model===glmModel && Array.isArray(body.choices) && body.choices.length===1 &&
    choice?.message?.role==="assistant" && !choice.message.tool_calls &&
    (typeof choice.message.content==="string" || (choice.finish_reason==="length" && choice.message.content==null)),"Invalid GLM reply identity or shape");
  const response=parseOpenAiChatResponse(raw,{});
  ensure(response.ok,"Invalid GLM response");
  return {text:response.parsed.text,finishReason:response.parsed.finishReason};
}
