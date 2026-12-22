import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {ChandraSupervisor,createM1ProviderPolicy} from "../../src/chandra/index.ts";
import {createProviderHalRuntime} from "../../src/harness/index.ts";
import {MonolithStore} from "../../src/monolith/index.ts";

async function setup(){
  const module=await import(resolve("src/cli/connections.ts")).catch(()=>null);
  expect(typeof module?.ConnectionDesk).toBe("function");
  const dir=mkdtempSync(join(tmpdir(),"odyssey-keys-"));
  const file=join(dir,"metadata.sqlite");
  const vault=new Map<string,string>();
  let next="dummy-private-1234";
  const config={file,locked:false,env:{},hosts:[],vault:{
    get:async (id:string)=>vault.get(id)??null,
    set:async(id:string,value:string)=>{vault.set(id,value);},
    remove:async(id:string)=>{vault.delete(id);},
    prompt:async()=>next
  }};
  const desk=new module.ConnectionDesk(config);
  const post=(body:object)=>desk.change({revision:desk.state().revision,...body});
  const add=async(profile="openai",name="Work")=>{
    await post({action:"add",profile,name});
    return desk.state().connections.find((c:any)=>c.name===name).id;
  };
  return {desk,post,add,vault,file,setNext:(v:string)=>{next=v;},open:(extra={})=>new module.ConnectionDesk({...config,...extra}),
    clean(){desk.close();rmSync(dir,{recursive:true,force:true});}};
}
const route=(id:string,sal="shared")=>({hal:id,model:"model-a",effort:"high",sal,salModel:"model-b",salEffort:"low"});
test("One key, independent adapters, rotation, no secret metadata or fallback",async()=>{
  const s=await setup();
  try{
    const id=await s.add();
    await s.post({action:"apply",route:route(id),confirm:true});
    const {hal,sal}=s.desk.resolve();
    expect(hal.profile.model).toBe("model-a");
    expect(sal.profile.model).toBe("model-b");
    expect(sal.profile.extraBody.reasoning_effort).toBe("low");
    expect(await hal.credential()).toBe("dummy-private-1234");
    expect(await sal.credential()).toBe(await hal.credential());
    expect(s.vault.size).toBe(1);
    expect(JSON.stringify(s.desk.state())).not.toContain("dummy-private");
    expect(new TextDecoder().decode(readFileSync(s.file)).includes("dummy-private")).toBe(false);
    s.setNext("replacement");
    await s.post({action:"rotate",id});
    expect(await s.desk.resolve().sal.credential()).toBe("replacement");
    await expect(s.post({action:"delete",id})).rejects.toThrow();
    await s.post({action:"apply",route:route(id,"off"),confirm:true});
    expect(s.desk.resolve().sal).toBeNull();
    s.vault.clear();
    expect(await s.desk.resolve().hal.credential()).toBeNull();
    await s.post({action:"reset"});
    await s.post({action:"delete",id});
    expect(s.desk.state().connections.some((c:any)=>c.id===id)).toBe(false);
  }finally{s.clean();}
});
test("Separate keys, saved pair, local default after restart and persistent host reservations",async()=>{
  const s=await setup();
  try{
    const id=await s.add();
    s.setNext("other-key");
    const alt=await s.add("openai","Other");
    const pair=route(id,alt);
    await s.post({action:"save",name:"Daily",route:pair});
    await s.post({action:"apply",route:pair,confirm:true});
    const {hal,sal}=s.desk.resolve();
    expect(await hal.credential()).not.toBe(await sal.credential());
    await s.post({action:"limit",host:"api.openai.com",requests:5,cents:100,perCall:40});
    expect(hal.reserve()).toBe(true);
    expect(sal.reserve()).toBe(true);
    expect(hal.reserve()).toBe(false);
    const fresh=s.open();
    try{
      expect(fresh.state().presets[0].route).toEqual(pair);
      expect(fresh.resolve().hal).toBeNull();
      const totals=fresh.state().usage.find((u:any)=>u.host==="api.openai.com");
      expect([totals.hal,totals.sal,totals.reserved]).toEqual([1,1,80]);
    }finally{fresh.close();}
  }finally{s.clean();}
});
test("Reject browser secrets, stale edits, live activation without approval, locked pilot and foreign hosts",async()=>{
  const s=await setup();
  try{
    const id=await s.add();
    await expect(s.post({action:"add",profile:"openai",name:"bad",apiKey:"inline"})).rejects.toThrow();
    await expect(s.post({action:"apply",route:route(id)})).rejects.toThrow();
    await expect(s.post({action:"apply",confirm:true,route:{...route(id),model:"https://other.invalid"}})).rejects.toThrow();
    await expect(s.post({action:"reset",revision:"stale"})).rejects.toThrow();
    for(const args of [{locked:true},{hosts:["api.z.ai"]}]){
      const other=s.open(args);
      try{await expect(other.change({revision:other.state().revision,action:"apply",route:route(id),confirm:true})).rejects.toThrow();}
      finally{other.close();}
    }
  }finally{s.clean();}
});
test("Every provider attempt checks the shared limit and reads the native credential only for dispatch",async()=>{
  const s=await setup();
  const store=new MonolithStore({dbPath:":memory:"});
  try{
    const id=await s.add();
    await s.post({action:"apply",route:route(id),confirm:true});
    await s.post({action:"limit",host:"api.openai.com",requests:1,cents:null,perCall:null});
    const supervisor=new ChandraSupervisor(createM1ProviderPolicy({missionId:"desk",allowedFixtureRoots:[resolve("fixtures")],allowedProviderHosts:["api.openai.com"],allowedDataClasses:["operator-conversation"]}));
    const headers:string[]=[];
    const {hal}=s.desk.resolve();
    const {adapter}=createProviderHalRuntime({...hal,supervisor,env:{},transport:async(req:any)=>{
      headers.push(req.headers.Authorization);
      return {ok:false,errorCode:"adapter-error",retryable:false,message:"fixture",latencyMs:1};
    }});
    const request={mode:"conversation",missionId:"desk",runId:null,messages:[{role:"operator",content:"fixture"}]} as const;
    await adapter.invoke(request);
    await adapter.invoke(request);
    expect(headers).toEqual(["Bearer dummy-private-1234"]);
  }finally{store.close();s.clean();}
});
test("Settings search matches synonyms and typos without reading user data",async()=>{
  const module=await import(resolve("src/web/static/settings.js")).catch(()=>null);
  expect(typeof module?.findSettings).toBe("function");
  for(const [term,id] of [["api token","connections"],["caveman","integrations"],["command output","integrations"],["thinkng","models"],["memory","context"],["cost","usage"],["SAL","models"],["motion","general"]]){
    expect(module.findSettings(term)[0]?.id).toBe(id);
  }
  expect(module.findSettings("zzmissing")).toEqual([]);
});
test("Connection checks need explicit approval, count one gated list request and discard provider text",async()=>{
  const s=await setup();
  const id=await s.add();
  let checked=0;
  const other=s.open({testConnection:async(binding:any)=>{checked++;return binding.reserve();}});
  try{
    const command={action:"test",id,revision:other.state().revision};
    await expect(other.change(command)).rejects.toThrow();
    expect(checked).toBe(0);
    const data=await other.change({...command,confirm:true});
    expect(checked).toBe(1);
    expect(data.health[id]).toContain("Model list received");
  }finally{other.close();s.clean();}
});
test("Workstation runtime sends HAL and SAL through their own gated profiles and keeps SAL optional",async()=>{
  const {buildPolicyAndRuntime}=await import("../../src/cli/main.ts");
  const {buildEffectiveProviderSnapshot}=await import("../../src/hal/index.ts");
  const store=new MonolithStore({dbPath:":memory:"});
  const s=await setup();
  try{
    const id=await s.add();
    s.setNext("alternate-dummy");
    const alt=await s.add("zai-standard","Review");
    const seen:unknown[]=[];
    const create=(sal:string)=>{
      const bindings=s.desk.resolve(route(id,sal));
      const profile=bindings.hal.profile;
      return buildPolicyAndRuntime({missionId:"desk",allowedFixtureRoots:[resolve("fixtures")],sal:true,store,bindings,
        selection:{mode:"provider",configPath:null,config:null,profile,snapshot:buildEffectiveProviderSnapshot(profile),allowedProviderHosts:["api.openai.com"]},
        deps:{env:{},transport:async req=>{
          const body=JSON.parse(req.body!);
          seen.push([new URL(req.url).host,req.headers.Authorization,body.model,body.reasoning_effort]);
          return {ok:false,errorCode:"timeout",message:"test",retryable:false,latencyMs:1};
        }}});
    };
    const runtime=create(alt);
    const scope={questionId:"one",domainId:"example",domainRevision:"1",dcsVersion:"1"};
    const review={...scope,missionId:"desk",runId:"r",untrustedEvidence:[],omissions:[],allowedCapabilities:[],
      trustedFraming:{...scope,objective:"Example",questionDescription:"Example",nonGoals:[],allowedLabels:null,
        requiredEvidenceRoles:[],rulesSummary:[],dataBoundaryNotice:"Example"}};
    await runtime.halRuntime!.execute({mode:"conversation",missionId:"desk",runId:null,messages:[{role:"operator",content:"Local"}]});
    await runtime.salCritic!.review(review);
    await create("shared").salCritic!.review(review);
    expect(create("off").salCritic).toBeUndefined();
    expect(seen).toEqual([
      ["api.openai.com","Bearer dummy-private-1234","model-a","high"],
      ["api.z.ai","Bearer alternate-dummy","model-b","low"],
      ["api.openai.com","Bearer dummy-private-1234","model-b","low"],
    ]);
  }finally{s.clean();store.close();}
});
test("Settings search recognizes multiword control names and common aliases",async()=>{
  const {findSettings}=await import(resolve("src/web/static/settings.js"));
  for(const [term,id] of [["API tokens","connections"],["SAL reasoning","models"],["provider context window","context"],["hotkeys","general"],["request limit","usage"],["storage","privacy"]]){
    expect(findSettings(term)[0]?.id).toBe(id);
  }
});
test("Native key entry supports Windows, GNOME, KDE and Mac, with a safe headless fallback",async()=>{
  const keys=await import(resolve("src/cli/keyring.ts"));
  expect(typeof keys.platformSettings).toBe("function");
  const mac=keys.platformSettings("darwin",{},()=>true);
  expect(mac.command("test.invalid").join(" ")).toContain("hidden answer");
  const windows=keys.platformSettings("win32",{SystemRoot:"D:\\Windows"},()=>true);
  expect(windows.command("test.invalid")[0].startsWith("D:\\Windows\\System32")).toBe(true);
  expect(windows.command("test.invalid").join(" ")).toContain("PasswordBox");
  expect(windows.persist).toBe("local");
  expect(keys.platformSettings("linux",{DISPLAY:":1"},()=>true).command("test.invalid")).toContain("--password");
  const linux=keys.platformSettings("linux",{WAYLAND_DISPLAY:"w"},(path:string)=>path.endsWith("kdialog"));
  expect(linux.command("test.invalid")).toContain("--password");
  for(const platform of [mac,windows,linux])expect(()=>platform.command("bad'host")).toThrow();
  expect(keys.platformSettings("linux",{},()=>true).available).toBe(false);
  expect(keys.platformSettings("linux",{DISPLAY:":1"},()=>false).available).toBe(false);
  expect(keys.platformSettings("freebsd",{},()=>true).available).toBe(false);
});

test("generation settings are searchable and the context gauge is informational",async()=>{
  const ui=await import(resolve("src/web/static/settings.js"));
  expect(ui.findSettings("SAL generation limit")[0]?.id).toBe("context");
  expect(ui.findSettings("max tokens")[0]?.id).toBe("context");
  expect(ui.remainingContext(32000,1700)).toBe(30300);
  expect(ui.remainingContext(null,1700)).toBeNull();
  expect(ui.remainingContext(3000,undefined)).toBeNull();
  expect(ui.remainingContext(3000,4000)).toBe(0);
  expect(ui.generationLabel({generationLimit:null})).toBe("Automatic");
  expect(ui.generationLabel({generationLimit:null,providerLimit:780})).toContain("780");
  expect(ui.generationLabel({generationLimit:750,providerLimit:780})).toContain("conflict");
});

test("repetition warning is conservative and detects repeated visible prose",async()=>{
  const ui=await import(resolve("src/web/static/settings.js"));
  const line="The next item is still in the queue and I will review that item now. ";
  expect(typeof ui.repeatingTail).toBe("function");
  expect(ui.repeatingTail(line.repeat(10))).toBe(true);
  for(const sample of [line.repeat(2),"=".repeat(3000),line.repeat(10)+"The answer is complete."])expect(ui.repeatingTail(sample)).toBe(false);
});
