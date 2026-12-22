import {expect,test} from "bun:test";
import {forecastStudy,modelMetrics,learningReport} from "../../src/knowledge/learning.ts";
import {MonolithStore} from "../../src/monolith/index.ts";
import {buildPolicyAndRuntime} from "../../src/cli/main.ts";
import {OdysseyHarness} from "../../src/harness/index.ts";
import {createDefaultDomainRegistry} from "../../src/discovery/index.ts";
import {buildEffectiveProviderSnapshot,type ProviderProfile} from "../../src/hal/index.ts";
function sample(i:number,p=.8,y=1){
  return {id:"p"+i,target:"t"+i,outcome:"o"+i,at:i*1000,resolved:i*1000+100,p,y};
}
const cohort=()=>Array.from({length:40},(_,i)=>sample(i,i%2?.8:.2,i%2));
test("Learning computes losses, uncertainty, calibration, confusion rates and dated cohorts",async()=>{
  const report=forecastStudy([sample(0,.8),sample(1,.6,0),sample(2,.25,1),sample(3,.5,0)]);
  expect(report.raw.n).toBe(4);
  expect(report.raw.brier).toBe((.04+.36+.5625+.25)/4);
  expect(report.raw.fp).toBe(1);
  expect(report.raw.fn).toBe(1);
  expect(report.raw.ties).toBe(1);
  expect(report.raw.fpr).toBe(1);
  expect(report.raw.fnr).toBe(.5);
  expect(report.bins.reduce((n,b)=>n+b.n,0)).toBe(4);
  expect(report.trend[0]!.period).toBe("1970-01");
  expect(forecastStudy([]).raw.brier).toBeNull();
  expect(forecastStudy([sample(1,1,0)]).raw.logLoss).toBe("infinity");
  expect(forecastStudy([sample(1,.75)]).raw.logLoss).toBe(-Math.log(.75));
});
test("A chronological holdout excludes duplicate targets and late training outcomes, with regression blocking approval",async()=>{
  const c=cohort();
  const study=forecastStudy([...c].reverse());
  expect(study.candidate!.fit).toBe(32);
  expect(study.candidate!.test).toBe(8);
  expect(study.candidate!.verdict).toBe("improved");
  expect(study.candidate!.after.brier!<study.candidate!.before.brier!).toBe(true);
  expect(forecastStudy(c.slice(1)).candidate).toBeNull();
  expect(forecastStudy(c.map(r=>({...r,target:"same"}))).candidate).toBeNull();
  expect(forecastStudy(c.map((r,i)=>i===1?{...r,resolved:999999}:r)).candidate).toBeNull();
  expect(forecastStudy(c.map((r,i)=>i>=32?{...r,y:1-r.y}:r)).candidate!.verdict).toBe("regression");
  expect(forecastStudy(c.map(r=>({...r,y:1}))).candidate).toBeNull();
});
test("Usage groups retain incomplete accounting and separate roles and mock traffic",async()=>{
  const item={operation:"hal.conversation",modelIdentity:"same",syntheticMock:false,adapterId:"example",providerTokens:{input:7,output:4,reasoning:2,cacheRead:null,cacheWrite:null,uncachedInput:null,overlapSemantics:"unknown"},
    telemetry:{requestCount:1,httpStatus:200,providerRequestId:null,rawUsage:null,latencyMs:null,streamed:false}};
  const result=modelMetrics([item,{...item,operation:"sal.review",telemetry:{...item.telemetry,usagePartial:true}},
    {...item,syntheticMock:true},{...item,operation:"sal.post-review"},{...item,operation:"ae35.compile"}]);
  expect(result.length).toBe(3);
  const hal=result.find(r=>!r.mock&&r.role==="HAL")!;
  expect(hal.input).toBe(7);
  expect(hal.output).toBe(4);
  expect(hal.reasoning).toBe(2);
  expect(hal.completed).toBe(1);
  const sal=result.find(r=>r.role==="SAL")!;
  expect(sal.input).toBeNull();
  expect(sal.n).toBe(2);
  expect(sal.rate).toBe(.5);
});
test("Proof explanations reach the real adapter once, exclude mission prose and refuse changed data",async()=>{
  const store=new MonolithStore({dbPath:":memory:"});
  try{
    const missionId="learning-a",stamp=new Date().toISOString();
    store.createMission({missionId,title:"NEVER_SEND_TITLE",objective:"NEVER_SEND_OBJECTIVE",createdAt:stamp,updatedAt:stamp});
    const profile:ProviderProfile={id:"example",label:"Fixture",baseUrl:"https://provider.example.org/v1",protocol:"openai-compatible",apiKeyEnv:"EXAMPLE_KEY",model:"offline"};
    const calls:string[]=[];
    const rt=buildPolicyAndRuntime({missionId,store,allowedFixtureRoots:[],
      selection:{mode:"provider",config:null,configPath:null,profile,snapshot:buildEffectiveProviderSnapshot(profile),allowedProviderHosts:["provider.example.org"]},
      deps:{env:{EXAMPLE_KEY:"EXAMPLE_ONLY"},transport:async req=>{
        calls.push(String(req.body));
        return {ok:true,latencyMs:1,response:{status:200,body:null,headers:{},textBody:JSON.stringify({choices:[{index:0,finish_reason:"stop",message:{role:"assistant",content:"There are no eligible predictions."}}]})}};
      }}});
    const harness=new OdysseyHarness({store,registry:createDefaultDomainRegistry(),...rt});
    const packet=learningReport(store,missionId).packets[0]!;
    const send=(pin:unknown)=>harness.explainLearning(missionId,pin);
    await expect(send({...packet.pin,digest:"forged"})).rejects.toThrow();
    await expect(send({...packet.pin,body:"replace"})).rejects.toThrow();
    expect((await send(packet.pin)).ok).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0]).toContain("Brier");
    expect(calls[0]).not.toContain("NEVER_SEND");
    expect(calls[0]).not.toContain("EXAMPLE_ONLY");
    await expect(send(packet.pin)).rejects.toThrow();
    expect(calls.length).toBe(1);
  }finally{store.close();}
});
