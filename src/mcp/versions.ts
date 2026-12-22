import {existsSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {sha256Digest,ODYSSEY_EXTENSION_INTERFACE_VERSION,type ExtensionManifest} from "../contracts/index.ts";
import {createExtensionCatalogue} from "../extensions/catalogue.ts";
import {MCP_INFORMATIONAL_CAPABILITY} from "../chandra/policy.ts";
import {canonicalManifestHash,readExtensionManifest} from "../extensions/manifest.ts";
import {verifyExtensionIntegrity} from "../extensions/verify.ts";
import type {MonolithStore} from "../monolith/index.ts";
import {parseMcpServerConfig,MCP_MAX_APPROVED_RESOURCES} from "./client.ts";
import {publicEndpoint,requireDesk} from "./discovery.ts";
import {topics} from "./registry.ts";

const notice="LicenseRef-OperatorLocalConfig\nThis local configuration may be used, copied and modified by the workspace operator. No server software, third-party content or rights to remote services are included.\n";
const managed=/^mcp-server\.link-[a-f0-9]{20}$/;
const digest=/^sha256:[a-f0-9]{64}$/;
function directory(path:string,create=false){
  if(create&&!existsSync(path))mkdirSync(path);
  const stat=lstatSync(path);
  requireDesk(stat.isDirectory()&&!stat.isSymbolicLink(),"Invalid integration archive.");
  return path;
}
export function checkedUris(value:unknown){
  requireDesk(Array.isArray(value)&&value.length<=MCP_MAX_APPROVED_RESOURCES&&new Set(value).size===value.length&&
    value.every(u=>typeof u==="string"&&u.length<=240&&/^(?!file:|data:|javascript:|http:)[a-z][a-z0-9+.-]*:\/\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/i.test(u)&&
      !u.includes("..")&&!/(?:token|password|secret|sk-|[\w-]{32,})/i.test(u)),
    "Use up to 16 distinct public resource URIs without credentials, queries or wildcards.");
  return value as string[];
}
function bundle(id:string,url:string,uris:unknown,topic:string,version:string,source:string,revision:string|null){
  requireDesk(managed.test(id)&&publicEndpoint(url,true)===url&&/^1\.0\.\d{1,8}$/.test(version));
  requireDesk(topics.some(t=>t.id===topic)||topic==="reference");
  requireDesk(/^(?:Cursor|Claude Code|Claude Desktop|VS Code|Codex|OpenCode|Official registry|Local JSON)$/.test(source));
  requireDesk(source==="Official registry"
    ? revision!==null&&/^[a-z0-9.-]{1,80}\/[a-z0-9_.-]{1,70}@[a-z0-9._+-]{1,60}$/i.test(revision)
    : revision===null);
  const config={transport:"http",url,approvedResourceUris:checkedUris(uris),timeoutMs:8000,maxResponseBytes:262144};
  const text=JSON.stringify(config,null,2)+"\n";
  const manifest:ExtensionManifest={
    extensionId:id,type:"mcp-server",version,requiredInterfaceVersion:ODYSSEY_EXTENSION_INTERFACE_VERSION,
    runtime:{platforms:[],minBunVersion:null},dependencies:[],capabilities:[MCP_INFORMATIONAL_CAPABILITY],
    source:{kind:"operator",repository:source,url,revision,licence:{spdx:"LicenseRef-OperatorLocalConfig",noticeFile:"NOTICE.md",attribution:"Operator-selected HTTP configuration only."}},
    files:[{path:"NOTICE.md",bytes:new TextEncoder().encode(notice).length,sha256:sha256Digest(notice)},{path:"mcp.json",bytes:new TextEncoder().encode(text).length,sha256:sha256Digest(text)}],
    references:[],review:{status:"pending",reviewedAt:"",reviewer:"",summary:"Imported configuration requires operator review.",
      limitations:["No code, commands, headers or authentication imported. Resource availability is unverified."]},
    applicability:{domains:[],missionFamilies:"all",categories:[topic],technologies:[]},execution:"none",boundedInterface:null,
  };
  return {manifest,text,hash:canonicalManifestHash(manifest),config};
}

// Versions are immutable. Publish a directory before switching the existing lock.
// The ordinary catalogue remains the sole owner of installation and approval.
export class McpVersions {
  constructor(private readonly runtime:string,private readonly store:MonolithStore){}
  private base(id:string,create=false){
    requireDesk(managed.test(id));
    const root=directory(join(this.runtime,"mcp-versions"),create);
    return directory(join(root,id),create);
  }
  private read(id:string,hash:string){
    requireDesk(digest.test(hash));
    const root=directory(join(this.base(id),hash.slice(7)));
    const path=directory(join(root,id));
    for(const file of ["manifest.json","mcp.json","NOTICE.md"]){
      const stat=lstatSync(join(path,file));
      requireDesk(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=16384);
    }
    const result=readExtensionManifest(path);
    requireDesk(result.ok&&canonicalManifestHash(result.manifest)===hash&&verifyExtensionIntegrity(path,result.manifest).issues.length===0,"Configuration integrity check failed.");
    const config=parseMcpServerConfig(JSON.parse(readFileSync(join(path,"mcp.json"),"utf8")));
    requireDesk(config);
    const m=result.manifest;
    const topic=m.applicability.categories[0]??"";
    const source=m.source.repository??"";
    requireDesk(bundle(id,config.url,config.approvedResourceUris,topic,m.version,source,m.source.revision).hash===hash);
    return {root,hash,version:m.version,url:config.url,uris:config.approvedResourceUris,topic,source,revision:m.source.revision,access:"informational-resources" as const};
  }
  history(id:string){
    if(!managed.test(id))return [];
    let list:string[];
    try{list=readdirSync(this.base(id));}catch{return [];}
    return list.filter(h=>/^[a-f0-9]{64}$/.test(h)).flatMap(h=>{
      try{
        const {root:_,...item}=this.read(id,"sha256:"+h);
        return [item];
      }catch{return [];}
    }).sort((a,b)=>Number(b.version.slice(4))-Number(a.version.slice(4)));
  }
  install(id:string,current:unknown,url:string,uris:unknown,topic:string,source:string,revision:string|null){
    const previous=this.history(id);
    const same=previous.find(v=>v.url===url&&v.topic===topic&&v.source===source&&v.revision===revision&&JSON.stringify(v.uris)===JSON.stringify(uris));
    if(same)return this.restore(id,current,same.hash);
    const version="1.0."+(previous.length?Number(previous[0]!.version.slice(4))+1:0);
    const data=bundle(id,url,uris,topic,version,source,revision);
    const base=this.base(id,true);
    const temp=mkdtempSync(join(base,"prepare-"));
    try{
      const path=directory(join(temp,id),true);
      writeFileSync(join(path,"NOTICE.md"),notice,{flag:"wx"});
      writeFileSync(join(path,"mcp.json"),data.text,{flag:"wx"});
      writeFileSync(join(path,"manifest.json"),JSON.stringify(data.manifest,null,2)+"\n",{flag:"wx"});
      renameSync(temp,join(base,data.hash.slice(7)));
    }finally{if(existsSync(temp))rmSync(temp,{force:true,recursive:true});}
    return this.restore(id,current,data.hash);
  }
  resources(id:string,current:unknown,uris:unknown){
    requireDesk(typeof current==="string","Select an installed configuration.");
    const entry=this.store.getExtension(id);
    requireDesk(entry?.manifestHash===current&&entry.activation==="disabled","Disable the current version and refresh before editing.");
    const pin=this.read(id,current);
    return this.install(id,current,pin.url,uris,pin.topic,pin.source,pin.revision);
  }
  restore(id:string,current:unknown,hash:string){
    requireDesk(hash!==current,"That version is already installed.");
    const pin=this.read(id,hash);
    return this.store.withExtensionRevision(id,current,()=>{
      const catalogue=createExtensionCatalogue({store:this.store,sourceRoots:[pin.root]});
      const result=catalogue.install(id,{allowDowngrade:true});
      requireDesk(result.ok&&result.entry?.activation==="disabled"&&result.entry.manifestHash===hash,"Unable to verify this configuration.");
      return {id,hash,version:pin.version};
    });
  }
}
