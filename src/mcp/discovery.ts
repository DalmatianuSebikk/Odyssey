import {closeSync,fstatSync,lstatSync,openSync,readSync} from "node:fs";
import {isAbsolute,join,relative,resolve,sep} from "node:path";
import {sha256Digest} from "../contracts/index.ts";

export type Desktop={home:string;platform:string;env:Readonly<Record<string,string|undefined>>};
export type Candidate={
  id:string;name:string;source:string;url:string|null;status:string;reason:string;
  transport:string;credentials:boolean;version?:string;repository?:string;
};
export class DeskError extends Error {}
export function requireDesk(ok:unknown,message="Invalid integration request."):asserts ok{
  if(!ok)throw new DeskError(message);
}
export function record(value:unknown):Record<string,unknown>{
  return value && typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
}

// File names are owned by the desktop adapter. The browser only selects client IDs.
export function clients({home,platform,env}:Desktop){
  const mac=platform==="darwin",win=platform==="win32";
  const config=win?env.APPDATA||join(home,"AppData","Roaming"):mac?join(home,"Library","Application Support"):env.XDG_CONFIG_HOME||join(home,".config");
  const open=join(env.XDG_CONFIG_HOME||join(home,".config"),"opencode");
  return [
    {id:"cursor",label:"Cursor",key:"mcpServers",files:[join(home,".cursor","mcp.json")]},
    {id:"codex",label:"Codex",key:"mcp_servers",files:[join(env.CODEX_HOME||join(home,".codex"),"config.toml")]},
    {id:"claude",label:"Claude Desktop",key:"mcpServers",files:[join(config,"Claude","claude_desktop_config.json")]},
    {id:"claude-code",label:"Claude Code",key:"mcpServers",files:[join(home,".claude.json")]},
    {id:"opencode",label:"OpenCode",key:"mcp",files:["opencode.json","opencode.jsonc"].map(f=>join(open,f))},
    {id:"vscode",label:"VS Code",key:"servers",files:[join(config,"Code","User","mcp.json")]},
  ];
}

const maxFile=1024*1024;
function configFile(home:string,path:string){
  const rel=relative(resolve(home),resolve(path));
  requireDesk(isAbsolute(home)&&!isAbsolute(rel)&&rel.split(sep)[0]!=="..");
  let current=home;
  for(const part of rel.split(sep)){
    current=join(current,part);
    const stat=lstatSync(current);
    requireDesk(!stat.isSymbolicLink()&&(current===path?stat.isFile()&&stat.size<=maxFile:stat.isDirectory()));
  }
  const fd=openSync(current,"r");
  try{
    const stat=fstatSync(fd);
    requireDesk(stat.isFile() && stat.size<=maxFile);
    const bytes=new Uint8Array(stat.size);
    let offset=0;
    while(offset<bytes.length){
      const size=readSync(fd,bytes,offset,bytes.length-offset,null);
      requireDesk(size>0);
      offset+=size;
    }
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    return path.endsWith(".toml")?Bun.TOML.parse(text):Bun.JSONC.parse(text);
  }finally{closeSync(fd);}
}

// A URL can itself carry a credential. Only retain canonical, fixed MCP paths.
export function publicEndpoint(value:unknown,allowLocal:boolean):string|null{
  if(typeof value!=="string"||value.length>240||!/^(https?):\/\/[a-z0-9.:-]+\/(?:v[0-9]+\/)?mcp\/?$/i.test(value))return null;
  try{
    const u=new URL(value);
    if(u.href!==value)return null;
    const loop=u.hostname==="127.0.0.1"||u.hostname==="localhost";
    if(loop)return allowLocal&&Number(u.port)>=1024?u.href:null;
    if(u.protocol!=="https:"||u.port||!/^([a-z0-9-]{1,63}\.)+[a-z]{2,24}$/.test(u.hostname)||
      /\.(?:internal|localhost|local|lan|home)$/.test(u.hostname))return null;
    return u.href;
  }catch{return null;}
}

export function candidate(source:string,key:string,raw:unknown,registry=false):Candidate{
  const c=record(raw);
  const credentials=Object.entries(c).some(([k,v])=>/headers|env|token|key|auth|secret|password/i.test(k)&&
    !(registry&&k==="headers"&&Array.isArray(v)&&v.length===0));
  const id="mcp-server.link-"+sha256Digest(JSON.stringify([source,key])).slice(7,27);
  const name=/^[\w.-]{1,42}$/.test(key)&&!/(?:token|secret|sk-|[\w-]{25})/i.test(key)?key:"Entry "+id.slice(-6);
  const type=c.type??c.transport??"http";
  const command="command" in c||"args" in c||typeof type!=="string"||!["http","remote","streamable-http"].includes(type);
  const url=publicEndpoint(c.url??c.serverUrl,!registry);
  const base={name,id,source,credentials,transport:command?"Unsupported":"HTTP",url:null};
  if(/cybermes/i.test(key+" "+(url??"")))return {...base,status:"blocked",reason:"Excluded by the extension review register."};
  if(command)return {...base,status:"incompatible",reason:"Requires a process or an unsupported transport. No command was run."};
  if(credentials||c.enabled===false||c.disabled===true)return {...base,status:"configuration required",reason:"Disabled or requires separate authentication. No credentials imported."};
  if(!url)return {...base,status:"blocked",reason:"Requires a clean HTTPS /mcp endpoint or a configured loopback server."};
  return {...base,url,status:"discovered",reason:"Resource support has not been verified."};
}

export function discover(desktop:Desktop,selection:unknown){
  const known=clients(desktop);
  requireDesk(Array.isArray(selection)&&selection.length>0&&selection.length<=known.length&&selection.every(id=>known.some(c=>c.id===id)));
  const items:Candidate[]=[],files:{source:string;status:string}[]=[];
  for(const client of known.filter(c=>selection.includes(c.id))){
    for(const path of client.files){
      const source=client.label;
      try{
        const data=configFile(desktop.home,path);
        const entries=Object.entries(record(record(data)[client.key]));
        requireDesk(entries.length<=100);
        for(const [key,value] of entries)items.push(candidate(source,key,value));
        files.push({source,status:entries.length?"read":"empty"});
      }catch(e){files.push({source,status:record(e).code==="ENOENT"?"absent":"blocked"});}
    }
  }
  const ids=new Set<string>();
  for(const item of items){
    if(ids.has(item.id)){
      for(const row of items.filter(x=>x.id===item.id)){
        row.url=null;row.status="blocked";row.reason="Duplicate client definition. Resolve it in the source application.";
      }
    }
    ids.add(item.id);
  }
  return {items,files};
}
