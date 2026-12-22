import { expect,test } from "bun:test";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { OdysseyHarness } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { HalRuntime, ProviderHalAdapter, resolveProviderProfile } from "../../src/hal/index.ts";

const missionId = "reservation";
for (const [protocol,extraBody,key,expected] of [
  ["local-openai",{max_completion_tokens:1400},"max_completion_tokens",1400],
  ["local-openai",{},"max_tokens",undefined],
  ["local-openai",{max_tokens:512},"max_tokens",512],
  ["zai-coding-anthropic",{},"max_tokens","automatic"],
  ["zai-coding-anthropic",{max_tokens:384},"max_tokens",384],
] as const) {
  test("input headroom is independent of generation for " + protocol + " " + JSON.stringify(extraBody),async()=>{
    const store = new MonolithStore({dbPath:":memory:"});
    const captured: Record<string,unknown>[] = [];
    const adapter = new ProviderHalAdapter({
      profile: resolveProviderProfile({profileId:protocol,overrides:{extraBody}}),env:{ZAI_API_KEY:"fake-test-only"},
      transport: async req => {
        captured.push(JSON.parse(req.body!));
        const payload = protocol==="local-openai" ? {choices:[{message:{content:"OK"},finish_reason:"stop"}]}
          : {content:[{type:"text",text:"OK"}],stop_reason:"end_turn"};
        return {ok:true,latencyMs:1,response:{status:200,headers:{"content-type":"application/json"},
          body:new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(JSON.stringify(payload))); c.close();}})}};
      },
    });
    try {
      const harness = new OdysseyHarness({store,registry:createDefaultDomainRegistry(),halRuntime:new HalRuntime(adapter),
        supervisor:new ChandraSupervisor(createDefaultM0Policy({missionId,allowedFixtureRoots:[]})),
        contextConfiguration:{hal:{profile:"balanced",outputReservation:2048}},providerContextWindowTokens:{hal:8192}});
      const reply=await harness.chat({missionId,message:"fruit ".repeat(1500)});
      expect(reply.ok).toBe(true);
      if(expected==="automatic"){
        expect(captured[0]![key]).toBeGreaterThan(4096);
        expect(captured[0]![key]).toBeLessThan(8192);
      }else expect(captured[0]![key]).toBe(expected);
      expect(captured[0]![key==="max_tokens"?"max_completion_tokens":"max_tokens"]).toBeUndefined();
      expect((reply.usage[0]!.estimatedInputUnits??0)+2048).toBeLessThanOrEqual(8192);
      expect(adapter.getProfile().extraBody).toEqual(extraBody);
      const direct=await harness.converse({missionId,messages:[{role:"operator",content:"Summary"}]});
      expect(direct.ok).toBe(true);
      if(expected==="automatic"){
        expect(Number(captured[1]![key])).toBeGreaterThan(Number(captured[0]![key]));
        expect(Number(captured[1]![key])).toBeLessThan(8192);
      }else expect(captured[1]![key]).toBe(expected);
    } finally {store.close();}
  });
}

test("conflicting completion limit fields are rejected before transport", async () => {
  let calls = 0;
  const adapter = new ProviderHalAdapter({
    profile: resolveProviderProfile({profileId:"local-openai",overrides:{extraBody:{max_tokens:7800,max_completion_tokens:1000}}}),
    env:{}, transport: async()=>{calls++; throw Error("Unexpected dispatch");},
  });
  const result = await new HalRuntime(adapter).execute({mode:"conversation",missionId,runId:null,
    messages:[{role:"operator",content:"hello"}],outputReservation:2048});
  expect(calls).toBe(0);
  expect(result).toMatchObject({ok:false,errorCode:"invalid-request"});
});

for (const [protocol,extraBody] of [
  ["local-openai",{max_tokens:7800}],
  ["local-openai",{max_completion_tokens:7800}],
  ["zai-coding-anthropic",{max_tokens:7800}],
  ["zai-coding-anthropic",{thinking:{type:"enabled",budget_tokens:4096}}],
] as const) {
  test("incompatible explicit output settings fail before dispatch "+JSON.stringify([protocol,extraBody]),async()=>{
    let calls=0;
    const adapter=new ProviderHalAdapter({
      profile:resolveProviderProfile({profileId:protocol,overrides:{extraBody}}),env:{ZAI_API_KEY:"fake-test-only"},
      transport:async()=>{calls++; throw Error("Unexpected dispatch");},
    });
    const result=await adapter.invoke({mode:"conversation",missionId,runId:null,
      messages:[{role:"operator",content:"hello"}],outputReservation:4096});
    expect(calls).toBe(0);
    expect(result).toMatchObject({ok:false,errorCode:"invalid-request"});
    if (!result.ok) expect(result.message).toContain("4096");
  });
}

test("a larger provider limit survives a small headroom setting and usage remains observable",async()=>{
  const store=new MonolithStore({dbPath:":memory:"});
  const bodies:Record<string,unknown>[]=[];
  const adapter=new ProviderHalAdapter({
    profile:resolveProviderProfile({profileId:"local-openai",overrides:{extraBody:{max_completion_tokens:12000}}}),
    env:{},transport:async req=>{
      bodies.push(JSON.parse(req.body!));
      const data={choices:[{message:{content:"done"},finish_reason:"stop"}],usage:{prompt_tokens:800,
        completion_tokens:9100,completion_tokens_details:{reasoning_tokens:9000},total_tokens:9900}};
      return {ok:true,latencyMs:1,response:{status:200,headers:{"content-type":"application/json"},body:new Response(JSON.stringify(data)).body}};
    },
  });
  try{
    const harness=new OdysseyHarness({store,registry:createDefaultDomainRegistry(),halRuntime:new HalRuntime(adapter),
      supervisor:new ChandraSupervisor(createDefaultM0Policy({missionId,allowedFixtureRoots:[]})),
      contextConfiguration:{hal:{profile:"balanced",outputReservation:1024}},providerContextWindowTokens:{hal:32000}});
    const result=await harness.chat({missionId,message:"Review this summary"});
    expect(result.ok).toBe(true);
    expect(bodies[0]?.max_completion_tokens).toBe(12000);
    expect(bodies[0]?.max_tokens).toBeUndefined();
    expect(result.context?.provider).toMatchObject({input:800,output:9100,reasoning:9000});
  }finally{store.close();}
});

test("Anthropic automatic output follows remaining declared window and allows thinking over 4k",async()=>{
  const bodies:Record<string,unknown>[]=[];
  const adapter=new ProviderHalAdapter({
    profile:resolveProviderProfile({profileId:"zai-coding-anthropic",overrides:{contextWindowTokens:32000,
      extraBody:{thinking:{type:"enabled",budget_tokens:9000}}}}),env:{ZAI_API_KEY:"fake-test-only"},
    transport:async req=>{
      bodies.push(JSON.parse(req.body!));
      return {ok:true,latencyMs:1,response:{status:200,headers:{"content-type":"application/json"},
        body:new Response(JSON.stringify({content:[{type:"text",text:"OK"}],stop_reason:"end_turn"})).body}};
    }
  });
  for (const n of [20,4020,100000]){
    const result=await adapter.invoke({mode:"conversation",missionId,runId:null,messages:[{role:"operator",content:"x".repeat(n)}]});
    expect(result.ok).toBe(n!==100000);
  }
  expect(bodies).toHaveLength(2);
  expect(Number(bodies[0]!.max_tokens)).toBeGreaterThan(31000);
  expect(Number(bodies[0]!.max_tokens)-Number(bodies[1]!.max_tokens)).toBe(1000);
});

test("automatic streamed chat sends no implicit ceiling and an optional cap also works without input profiles",async()=>{
  const bodies:Record<string,unknown>[]=[];
  const store=new MonolithStore({dbPath:":memory:"});
  try {
    for(const config of [{profile:"balanced" as const},{profile:"automatic" as const,generationLimit:12600}]){
      const adapter=new ProviderHalAdapter({
        profile:resolveProviderProfile({profileId:"local-openai"}),env:{},transport:async req=>{
          bodies.push(JSON.parse(req.body!));
          const event={choices:[{index:0,delta:{content:"OK"},finish_reason:"stop"}]};
          return {ok:true,latencyMs:1,response:{status:200,headers:{"content-type":"text/event-stream"},
            body:new Response("data: "+JSON.stringify(event)+"\n\ndata: [DONE]\n\n").body}};
        },
      });
      const harness=new OdysseyHarness({store,registry:createDefaultDomainRegistry(),halRuntime:new HalRuntime(adapter),
        supervisor:new ChandraSupervisor(createDefaultM0Policy({missionId,allowedFixtureRoots:[]})),contextConfiguration:{hal:config}});
      const reply=await harness.chat({missionId,message:"Give a summary",onDelta:()=>{}});
      expect(reply.ok).toBe(true);
    }
    expect(bodies.map(b=>[b.stream,b.max_tokens,b.max_completion_tokens])).toEqual([[true,undefined,undefined],[true,12600,undefined]]);
  }finally{store.close();}
});
