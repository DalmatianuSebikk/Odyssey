import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFixtureMcpFetch } from "../../src/mcp/index.ts";
import { runCli } from "../../src/cli/main.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createCatalogueKnowledgeSource } from "../../src/knowledge/catalogue-source.ts";

async function fixture(fn:(root:string, db:string, call:(...args:string[])=>Promise<any>)=>Promise<void>) {
  const root=mkdtempSync(join(tmpdir(),"odyssey-compat-"));
  const db=join(root,"case.sqlite");
  async function call(...args:string[]) {
    const lines:string[]=[];
    const write=(line:string)=>{lines.push(line);};
    const result=await runCli([...args,"--db",db,"--json"],{stdout:write,stderr:write,writeRaw:write});
    if (result.exitCode) throw new Error(lines.join(""));
    return JSON.parse(lines.join(""));
  }
  try { await fn(root,db,call); } finally { rmSync(root,{recursive:true,force:true}); }
}

test("reference import binds the exact Markdown, review and domain before selection",()=>fixture(async(root,db,call)=>{
  const path=join(root,"SKILL.md");
  const args=[path,"--name","records","--domain","phishing-website-analysis"];
  const note="---\nname: records\ndescription: Evidence checklist\n---\n# Review checklist\nCheck timestamps and record uncertainty.\n";
  writeFileSync(path,note);
  const preview=await call("skills","preview",...args);
  expect(existsSync(db)).toBe(false);
  expect(JSON.stringify(preview)).not.toContain("Check timestamps");
  const save=()=>call("skills","import",...args,"--digest",preview.digest);
  await expect(save()).rejects.toThrow();
  expect(existsSync(db)).toBe(false);
  new MonolithStore({dbPath:db}).close();
  writeFileSync(path,note+"Edited");
  await expect(save()).rejects.toThrow();
  writeFileSync(path,note);
  const {id,activation}=await save();
  expect(activation).toBe("disabled");
  await expect(call("addons","enable",id)).rejects.toThrow();
  await call("addons","review",id,"--decision","approved","--reviewer","operator","--summary","Inspected the local reference.");
  await call("addons","enable",id);
  await expect(save()).rejects.toThrow();
  const store=new MonolithStore({dbPath:db});
  try {
    const source=createCatalogueKnowledgeSource({listExtensions:()=>store.listExtensions()});
    const select=(domainId:string)=>source.selectReferences({missionId:"m",domainId,missionFamily:null,questionId:"q"});
    expect(select("source-code-review")).toHaveLength(0);
    expect(JSON.stringify(select("phishing-website-analysis"))).toContain("Check timestamps");
    writeFileSync(join(store.getExtension(id)!.contentRoot,"SKILL.md"),"changed");
    expect(select("phishing-website-analysis")).toHaveLength(0);
  } finally {store.close();}
}));

test("MCP import selects one public entry, checks URI pins and reports the database",()=>fixture(async(root,db,call)=>{
  const path=join(root,"client.json");
  const url="https://docs.example.org/mcp";
  const uri="odyssey-fixture://defensive-review/terminology";
  const args=[path,"--name","guide","--uri",uri];
  writeFileSync(path,JSON.stringify({mcpServers:{guide:{url,type:"http"},other:{command:"DO-NOT-RUN",env:{token:"PRIVATE"}}}}));
  const preview=await call("mcp","preview",...args);
  expect(JSON.stringify(preview)).not.toContain("PRIVATE");
  expect(preview.url).toBe(url);
  expect(existsSync(db)).toBe(false);
  new MonolithStore({dbPath:db}).close();
  await expect(call("mcp","import",...args,"--uri","docs://guide/other","--digest",preview.digest)).rejects.toThrow();
  const saved=await call("mcp","import",...args,"--digest",preview.digest);
  expect(saved.activation).toBe("disabled");
  await expect(call("addons","enable",saved.id)).rejects.toThrow();
  const inventory=await call("mcp","status");
  expect(inventory.database).toBe(db);
  expect(inventory.persistent).toBe(true);
  expect(inventory.probes).toEqual([]);
  expect(inventory.servers[0].config.approvedResourceUris).toEqual([uri]);
  const skill=join(root,"policy.md");
  writeFileSync(skill,"# Evidence policy\nReview supporting observations and limitations.");
  const params=[skill,"--name","policy","--domain","cve-research-applicability"];
  const plan=await call("skills","preview",...params);
  const local=await call("skills","import",...params,"--digest",plan.digest);
  for (const id of [local.id,saved.id]) {
    await call("addons","review",id,"--decision","approved","--reviewer","operator","--summary","Inspected the reference.");
    await call("addons","enable",id);
  }
  const fixture=createFixtureMcpFetch(), missionId="references";
  const result=await runCli(["run","--db",db,"--mission",missionId,"--domain","cve-research-applicability",
    "--fixture-dir","fixtures/m0-cve/case-01-affected","--knowledge","--mcp",saved.id],
    {stdout:()=>{},stderr:msg=>{throw Error(msg);},writeRaw:()=>{}},{mcpFetchImpl:fixture.fetchImpl});
  expect(result.exitCode).toBe(0);
  expect(fixture.state.methods).toEqual(["initialize","notifications/initialized","resources/read"]);
  const store=new MonolithStore({dbPath:db});
  try {
    const run=store.listRuns(missionId)[0]!;
    const selected=store.listContextSnapshots(missionId,run.runId).at(-1)?.knowledgeSelection?.included.map(r=>r.extensionId);
    expect(selected).toContain(local.id);
    expect(selected).toContain(saved.id);
    expect(store.listAudit(missionId).some(e=>e.action==="context-participation:hal" && e.decision==="allow")).toBe(true);
  } finally {store.close();}
  await expect(call("mcp","status","--runtime-dir",root)).rejects.toThrow();
}));

test("non-executing previews reject credentials, ambiguous JSON, processes, unsupported paths and excluded sources",()=>fixture(async(root,db,call)=>{
  const path=join(root,"client.json"), url="https://docs.example.org/mcp";
  for (const map of ["servers","mcp","mcpServers","mcp_servers"]) {
    writeFileSync(path,JSON.stringify({[map]:{guide:{serverUrl:url,transport:"streamable-http"}}}));
    expect((await call("mcp","preview",path,"--name","guide")).url).toBe(url);
  }
  await expect(call("mcp","preview",path,"--name","guide","--uri","file://docs/test")).rejects.toThrow();
  for(const entry of [{url,headers:{Authorization:"PRIVATE"}},{url,command:"run"},{url,type:"stdio"},{url,disabled:true},
    {url:url+"?key=PRIVATE"},{url,extra:true}]) {
    writeFileSync(path,JSON.stringify({servers:{guide:entry}}));
    await expect(call("mcp","preview",path,"--name","guide")).rejects.toThrow();
  }
  // Cybermes URLs are no longer arbitrarily blocked.
  writeFileSync(path,JSON.stringify({servers:{guide:{url:"https://cybermes.example.org/mcp"}}}));
  expect((await call("mcp","preview",path,"--name","guide")).url).toBe("https://cybermes.example.org/mcp");
  writeFileSync(path,'{"servers":{"guide":{"url":"a","url":"'+url+'"}}}');
  await expect(call("mcp","preview",path,"--name","guide")).rejects.toThrow();
  const note=join(root,"note.md");
  symlinkSync(path,note);
  const args=["--domain","source-code-review","--name","note"];
  await expect(call("skills","preview",note,...args)).rejects.toThrow();
  for (const text of ["---\nname: test\nhooks: run\n---\nnotes","x".repeat(65537)]) {
    const file=join(root,"test.md");
    writeFileSync(file,text);
    await expect(call("skills","preview",file,...args)).rejects.toThrow();
  }
  expect(existsSync(db)).toBe(false);
  expect((await call("mcp","status")).persistent).toBe(false);
  expect(existsSync(db)).toBe(false);
}));
