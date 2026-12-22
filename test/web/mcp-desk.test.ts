import {test,expect} from "bun:test";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,writeFileSync,mkdirSync,rmSync,readFileSync,symlinkSync} from "node:fs";
import {MonolithStore} from "../../src/monolith/index.ts";
import {createExtensionCatalogue} from "../../src/extensions/catalogue.ts";
import {loadMcpServerConfig} from "../../src/mcp/client.ts";

async function setup(){
  const m=await import(resolve("src/mcp/desk.ts")).catch(()=>null);
  expect(typeof m?.McpDesk).toBe("function");
  const home=mkdtempSync(join(tmpdir(),"odyssey-mcp-"));
  const file=join(home,".cursor","mcp.json");
  mkdirSync(join(home,".cursor"));
  mkdirSync(join(home,".codex"));
  const store=new MonolithStore({dbPath:":memory:"});
  const options={home,platform:"linux",env:{},runtime:home,store,locked:false,roots:[resolve("knowledge/mcp")]};
  const desk=new m.McpDesk(options);
  const write=(host:string)=>writeFileSync(file,JSON.stringify({mcpServers:{docs:{url:"https://"+host+"/mcp"}}}));
  const scan=()=>desk.change({action:"discover",apps:["cursor"],confirm:true});
  const apply=(item:any)=>desk.change({action:"import",ticket:item.ticket,current:item.current,confirm:true,uris:["docs://public/index"]});
  return {m,home,file,store,options,desk,write,scan,apply,clean(){store.close();rmSync(home,{recursive:true,force:true});}};
}
test("Discovery needs opt-in and excludes commands, secrets, unknown paths and credential-bearing URLs",async()=>{
  const s=await setup();
  try{
    writeFileSync(s.file,JSON.stringify({mcpServers:{
      docs:{url:"https://docs.example.org/mcp"},shell:{command:"PRIVATE-BIN",args:["PRIVATE-ARG"],env:{KEY:"PRIVATE-KEY"}},
      auth:{url:"https://docs.example.org/mcp",headers:{Authorization:"PRIVATE-HEADER"}},
      query:{url:"https://docs.example.org/mcp?token=PRIVATE-VALUE"},weird:{url:"file:///PRIVATE-PATH"},
      local:{url:"http://127.0.0.1:5321/mcp"},disabled:{url:"https://docs.example.org/mcp",disabled:true},
    }}));
    await expect(s.desk.change({action:"discover",apps:["cursor"]})).rejects.toThrow();
    await expect(s.desk.change({action:"discover",confirm:true,apps:["../config"]})).rejects.toThrow();
    const r=await s.scan();
    expect(r.items.length).toBe(7);
    expect(r.items.filter((x:any)=>x.ticket).length).toBe(2);
    expect(JSON.stringify(r)).not.toContain("PRIVATE");
    expect(s.store.listExtensions()).toHaveLength(0);
    expect(s.desk.overview().recommendations.length).toBeGreaterThan(0);
  }finally{s.clean();}
});
test("Codex TOML, OpenCode JSONC and VS Code use bounded per-client formats with no symlink traversal",async()=>{
  const s=await setup();
  try{
    writeFileSync(join(s.home,".codex","config.toml"),'[mcp_servers.docs]\nurl = "https://docs.example.org/mcp"\n');
    mkdirSync(join(s.home,".config","opencode"),{recursive:true});
    writeFileSync(join(s.home,".config","opencode","opencode.jsonc"),'{"mcp":{"guide":{"type":"remote","url":"https://guide.example.org/mcp",},},}');
    symlinkSync(join(s.home,".config","opencode","opencode.jsonc"),s.file);
    const r=await s.desk.change({action:"discover",apps:["cursor","codex","opencode"],confirm:true});
    expect(r.items.filter((x:any)=>x.ticket).length).toBe(2);
    expect(r.files.some((x:any)=>x.status==="blocked")).toBe(true);
    for(const platform of ["darwin","win32","linux"]){
      const o={...s.options,platform,env:{APPDATA:s.home}};
      expect(new s.m.McpDesk(o).overview().clients.some((x:any)=>x.id==="vscode")).toBe(true);
    }
  }finally{s.clean();}
});
test("Import binds a preview to the actual catalog, starts inactive and rolls back only intact saved configurations",async()=>{
  const s=await setup();
  try{
    s.write("docs.example.org");
    const a=(await s.scan()).items[0];
    await expect(s.desk.change({action:"import",ticket:a.ticket,current:null,confirm:true,uris:["docs://public/index"],url:"https://unreviewed.invalid/mcp"})).rejects.toThrow();
    await s.apply(a);
    const one=s.store.getExtension(a.id)!;
    expect(one.activation).toBe("disabled");
    expect(s.desk.overview().installed[0].trust).toBe("Pending review");
    expect(loadMcpServerConfig(one)?.url).toBe("https://docs.example.org/mcp");
    const catalogue=createExtensionCatalogue({store:s.store,sourceRoots:[]});
    expect(catalogue.enable(a.id).ok).toBe(false);
    expect(catalogue.review(a.id,{reviewer:"Reviewer",decision:"approved",summary:"Reviewed the fixed documentation host and resource."}).ok).toBe(true);
    expect(catalogue.enable(a.id).ok).toBe(true);
    s.write("new.example.org");
    const b=(await s.scan()).items[0];
    expect(b.previousEndpoint).toBe("https://docs.example.org/mcp");
    expect(s.desk.overview().installed[0].trust).toBe("Reviewed resources");
    await expect(s.apply(b)).rejects.toThrow();
    catalogue.disable(a.id);
    await s.apply((await s.scan()).items[0]);
    const two=s.store.getExtension(a.id)!;
    expect(two.version).not.toBe(one.version);
    expect(catalogue.enable(a.id).ok).toBe(false);
    const row=s.desk.overview().installed[0];
    expect(row.history.length).toBe(2);
    expect(row.metrics.invoked).toBe(0);
    const rollback={action:"restore",id:a.id,hash:one.manifestHash,current:two.manifestHash,confirm:true};
    await s.desk.change(rollback);
    expect(s.store.getExtension(a.id)?.manifestHash).toBe(one.manifestHash);
    expect(s.store.getExtension(a.id)?.activation).toBe("disabled");
    await expect(s.desk.change(rollback)).rejects.toThrow();
    writeFileSync(join(two.contentRoot,"mcp.json"),"{}");
    await expect(s.desk.change({...rollback,current:one.manifestHash,hash:two.manifestHash})).rejects.toThrow();
    expect(readFileSync(join(one.contentRoot,"mcp.json"),"utf8")).toContain("docs.example.org");
  }finally{s.clean();}
});
test("Official registry uses fixed, approved metadata requests without sharing local inputs or running packages",async()=>{
  const s=await setup();
  try{
    s.store.createMission({missionId:"doc",title:"Example",objective:"Local notes",updatedAt:new Date().toISOString(),createdAt:new Date().toISOString()});
    const requests:string[]=[];
    const desk=new s.m.McpDesk({...s.options,fetchImpl:async(url:string,init:RequestInit)=>{
      requests.push(url);
      expect(init.redirect).toBe("error");
      expect(init.credentials).toBe("omit");
      return new Response(JSON.stringify({servers:[
        {server:{name:"org.example/docs",version:"1.2.3",description:"PRIVATE",remotes:[{type:"streamable-http",url:"https://docs.example.org/mcp"}]}},
        {server:{name:"org.example/helper",version:"2.0.0",packages:[{identifier:"PRIVATE-BINARY"}]}},
      ]}));
    }});
    const command={action:"registry",mission:"doc",topic:"documentation",confirm:true};
    await expect(desk.change({...command,confirm:false})).rejects.toThrow();
    await expect(desk.change({...command,topic:"private-query"})).rejects.toThrow();
    expect(requests.length).toBe(0);
    const r=await desk.change(command);
    expect(requests.length).toBe(1);
    expect(requests[0]!.startsWith("https://registry.modelcontextprotocol.io/v0.1/servers?")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("PRIVATE");
    expect(r.items[0].name).toBe("org.example/docs");
    expect(r.items[1].ticket).toBeUndefined();
    expect(s.store.listExtensions()).toHaveLength(0);
    expect(s.store.listAudit("doc").length).toBeGreaterThanOrEqual(2);
  }finally{s.clean();}
});
test("An approved imported resource reaches the harness source with honest invocation and usage telemetry",async()=>{
  const s=await setup();
  try{
    const {createFixtureMcpFetch}=await import("../../src/mcp/fixture.ts");
    const {buildPolicyAndRuntime}=await import("../../src/cli/main.ts");
    const {store}=s;
    const now=new Date().toISOString();
    store.createMission({missionId:"docs",title:"Example",objective:"Local notes",createdAt:now,updatedAt:now});
    s.write("docs.example.org");
    const {id,ticket}= (await s.scan()).items[0];
    const uri="odyssey-fixture://defensive-review/terminology";
    await s.desk.change({action:"import",ticket,current:null,confirm:true,uris:[uri],topic:"documentation"});
    const cat=createExtensionCatalogue({store,sourceRoots:[]});
    cat.review(id,{reviewer:"Local",summary:"Reviewed synthetic documentation metadata.",decision:"approved"});
    expect(cat.enable(id).ok).toBe(true);
    const {informationalSource}=buildPolicyAndRuntime({store,missionId:"docs",informationalMcp:id,allowedFixtureRoots:[],
      selection:{mode:"mock",config:null,configPath:null},deps:{mcpFetchImpl:createFixtureMcpFetch().fetchImpl}});
    const responses=await informationalSource!.getResponses({missionId:"docs",runId:"run-docs",missionFamily:null,domainId:"docs",questionId:"one"});
    expect(responses[0]?.ok).toBe(true);
    const view=s.desk.overview();
    expect(view.recommendations.some((x:any)=>x.id==="documentation")).toBe(false);
    expect(view.installed[0].reads).toBe(1);
    expect(view.installed[0].readSuccessPercent).toBe(100);
    expect(view.installed[0].metrics.referenced).toBe(0);
  }finally{s.clean();}
});
test("A changed discovery source and tampered resource inputs cannot become trusted",async()=>{
  const s=await setup();
  try{
    s.write("docs.example.org");
    const item=(await s.scan()).items[0];
    s.write("changed.example.org");
    await expect(s.apply(item)).rejects.toThrow();
    const next=(await s.scan()).items[0];
    for(const uri of ["file:///tmp/secret","docs://public/*","docs://public/index?token=dummy"]){
      await expect(s.desk.change({action:"import",ticket:next.ticket,current:null,confirm:true,uris:[uri]})).rejects.toThrow();
    }
    expect(s.store.listExtensions()).toHaveLength(0);
  }finally{s.clean();}
});
test("Release metadata and resource changes have independent immutable local versions",async()=>{
  const s=await setup();
  try{
    const stamp=new Date().toISOString();
    s.store.createMission({missionId:"public",title:"Public",objective:"Docs",createdAt:stamp,updatedAt:stamp});
    let version="2.1.0";
    const desk=new s.m.McpDesk({...s.options,fetchImpl:async()=>new Response(JSON.stringify({servers:[
      {server:{name:"org.example/guide",version,remotes:[{type:"streamable-http",url:"https://docs.example.org/mcp",headers:[]}]}},
      {server:{name:"org.example/private",version,remotes:[{type:"streamable-http",url:"https://docs.example.org/mcp",headers:[{name:"Authorization"}]}]}},
    ]}))});
    const save=async()=>{
      const rows=(await desk.change({action:"registry",mission:"public",topic:"documentation",confirm:true})).items;
      expect(rows[1].ticket).toBeUndefined();
      expect(typeof rows[0].ticket).toBe("string");
      const {ticket,current}=rows[0];
      return (await desk.change({action:"import",ticket,current,uris:[],confirm:true})).saved;
    };
    const a=await save();
    version="2.2.0";
    const b=await save();
    expect(b.hash).not.toBe(a.hash);
    expect(s.store.getExtension(a.id)?.manifest.source.revision).toBe("org.example/guide@2.2.0");
    const edit={action:"resources",id:a.id,current:b.hash,uris:["docs://public/guide"],confirm:true};
    await expect(desk.change({...edit,current:a.hash})).rejects.toThrow();
    await expect(desk.change({...edit,url:"https://other.example.org/mcp"})).rejects.toThrow();
    await desk.change(edit);
    expect(desk.overview().installed[0].history.length).toBe(3);
    expect(s.store.getExtension(a.id)?.activation).toBe("disabled");
    expect(loadMcpServerConfig(s.store.getExtension(a.id)!)?.approvedResourceUris).toEqual(edit.uris);
  }finally{s.clean();}
});
test("Standard OS locations, invalid structures, conflicting entries and the locked pilot",async()=>{
  const s=await setup();
  try{
    const applications=[["darwin","Library/Application Support"],["win32","AppData/Roaming"],["linux",".config"]] as const;
    for(const [platform,base] of applications){
      const config=join(s.home,base,"Code","User");
      mkdirSync(config,{recursive:true});
      writeFileSync(join(config,"mcp.json"),JSON.stringify({servers:{
        invalid:{url:{toString:"untrusted"}},manual:{url:"https://guide.example.org/mcp"}
      }}));
      const desk=new s.m.McpDesk({...s.options,platform});
      const result=await desk.change({action:"discover",apps:["vscode"],confirm:true});
      expect(result.items.filter((i:any)=>i.ticket).length).toBe(1);
    }
    const root=join(s.home,".config","opencode");
    mkdirSync(root,{recursive:true});
    for(const name of ["opencode.json","opencode.jsonc"])writeFileSync(join(root,name),JSON.stringify({mcp:{guide:{url:"https://docs.example.org/mcp"}}}));
    const found=await s.desk.change({action:"discover",apps:["opencode"],confirm:true});
    expect(found.items.every((i:any)=>i.status==="blocked"&&!i.ticket)).toBe(true);
    const locked=new s.m.McpDesk({...s.options,locked:true});
    await expect(locked.change({action:"discover",apps:["cursor"],confirm:true})).rejects.toThrow();
  }finally{s.clean();}
});
