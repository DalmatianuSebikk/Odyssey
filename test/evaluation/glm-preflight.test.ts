import { expect,test } from "bun:test";
import { previewGlm, readGlm } from "../../scripts/glm-format.ts";
import { ChandraSupervisor, createM1ProviderPolicy } from "../../src/chandra/index.ts";

const prompt="Pick 2. A) Sun B) Rain C) Wind";
const messages=[{role:"system",content:"Use the supplied text."},{role:"user",content:prompt}];

test("GLM uses JSON object mode, retains the prompt and omits local-only decoding fields",()=>{
  const body=JSON.parse(previewGlm(messages));
  expect(body.model).toBe("glm-5.4");
  expect(body.response_format).toEqual({type:"json_object"});
  expect(body.messages).toEqual(messages);
  expect(body.thinking?.type).toBe("enabled");
  expect(body.reasoning_effort).toBe("low");
  expect(body.seed).toBeUndefined();
  expect(body.stream).toBe(false);
  expect(body.tools).toBeUndefined();
  expect(body.max_tokens).toBe(4096);
});

test("GLM preflight rejects extra turns or unexpected roles",()=>{
  expect(()=>previewGlm([...messages,...messages])).toThrow();
  expect(()=>previewGlm(messages.toReversed())).toThrow();
});

test("GLM response projection excludes private reasoning and rejects model substitution",()=>{
  const reply={model:"glm-5.4",choices:[{finish_reason:"stop", message:{role:"assistant",
    content:'{"correct_answers":["C","A"]}',reasoning_content:"OMIT"}}]};
  const parsed=readGlm(JSON.stringify(reply));
  expect(parsed.text).toBe(reply.choices[0]!.message.content);
  expect(JSON.stringify(parsed)).not.toContain("OMIT");
  expect(()=>readGlm(JSON.stringify({...reply,model:"other"}))).toThrow();
  expect(()=>readGlm(JSON.stringify({...reply,choices:[...reply.choices,...reply.choices]}))).toThrow();
});

test("Local-only benchmark data remains blocked on both Z.AI endpoints",()=>{
  const guard=new ChandraSupervisor(createM1ProviderPolicy({missionId:"b18",allowedFixtureRoots:[],
    allowedProviderHosts:["api.z.ai"],allowedDataClasses:["public-benchmark-local"]}));
  for(const path of ["coding/paas/v4","paas/v4"]){
    const decision=guard.authorizeProviderEgress({missionId:"b18",runId:"a",conversationId:null,model:"glm-5.4",
      endpoint:"https://api.z.ai/api/"+path+"/chat/completions",now:new Date().toISOString(),dataClass:"public-benchmark-local"});
    expect(decision.allowed).toBe(false);
  }
});

test("The GLM preflight cannot opt into inference, accept untrusted reference runs or create scores",()=>{
  for(const [args,msg] of [[["--confirm-live"],"Usage"],[["missing","missing","package.json","unused"],"Unexpected reference"]] as const){
    const r=Bun.spawnSync({cmd:["bun","run","preflight:glm",...args],stdout:"pipe",stderr:"pipe"});
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toContain(msg);
  }
});

test("GLM preflight reports a length stop even if no final text is present",()=>{
  const reply={model:"glm-5.4",choices:[{finish_reason:"length",message:{role:"assistant",content:null}}]};
  expect(readGlm(JSON.stringify(reply))).toEqual({text:"",finishReason:"length"});
  expect(()=>readGlm(JSON.stringify({...reply,choices:[{...reply.choices[0],finish_reason:"stop"}]}))).toThrow();
});
