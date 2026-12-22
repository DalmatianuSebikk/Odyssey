import {node,note,action,select,field} from "./cases.js";

// Filter before upload. Never serialize the whole settings file, skipped entries or unknown fields.
function publicServers(text){
  let root;
  try{root=JSON.parse(text);}catch{throw Error("Choose a valid JSON file.");}
  // Reject ambiguous keys before projecting a single entry (including escaped duplicates).
  const stack=[];
  for(const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}\[\]]/g)){
    if(token==="{"||token==="[")stack.push(new Set());
    else if(token==="}"||token==="]")stack.pop();
    else if(token.endsWith(":")){
      const key=JSON.parse(token.slice(0,-1));
      if(stack.at(-1).has(key))throw Error("Remove duplicate JSON fields before previewing.");
      stack.at(-1).add(key);
    }
    if(stack.length>24)throw Error("JSON nesting exceeds 24 levels.");
  }
  const maps=["mcpServers","mcp","servers","mcp_servers"].filter(k=>Object.hasOwn(root??{},k));
  const map=maps.length===1&&root[maps[0]];
  if(!map||typeof map!=="object"||Array.isArray(map)||Object.keys(map).length>100)
    throw Error("Choose a JSON file with one server map and at most 100 entries.");
  const entries=new Map();
  for(const [name,value] of Object.entries(map)){
    if(!/^[a-zA-Z0-9][\w.-]{0,40}$/.test(name)||/token|secret|sk-|password|cybermes|[\w-]{25}/i.test(name))continue;
    if(!value||typeof value!=="object"||Object.keys(value).some(k=>!["type","transport","url","serverUrl","enabled","disabled"].includes(k)))continue;
    if(("url" in value)===("serverUrl" in value)||("type" in value&&"transport" in value)||
      ("enabled" in value&&value.enabled!==true)||("disabled" in value&&value.disabled!==false))continue;
    const type="type" in value?value.type:"transport" in value?value.transport:"http";
    const url=value.url??value.serverUrl;
    if(!["http","remote","streamable-http"].includes(type)||typeof url!=="string"||url.length>240||
      !/^https?:\/\/[a-z0-9.:-]+\/(?:v[0-9]+\/)?mcp\/?$/i.test(url)||/cybermes/i.test(url))continue;
    entries.set(name,{url,type});
  }
  if(!entries.size)throw Error("No eligible HTTP resource server. Use a public /mcp URL without credentials, commands or extra fields.");
  return {entries,skipped:Object.keys(map).length-entries.size};
}

export function referenceForm(panel,domains,{run,change,load,confirmAction}){
  const picker=node("input");
  picker.type="file";
  picker.accept=".md,.json";
  picker.setAttribute("aria-label","Reference file");
  const label=node("label","Reference file");
  label.append(picker);
  const fields=node("div",null,"settings-stack"),preview=node("div",null,"settings-stack");
  panel.append(label,fields,preview);
  const clear=()=>preview.replaceChildren();
  fields.oninput=clear;
  fields.onchange=clear;
  picker.onchange=()=>run(async()=>{
    clear();
    fields.replaceChildren();
    const file=picker.files[0];
    if(!file)return;
    if(!/\.(md|json)$/i.test(file.name)||/cybermes/i.test(file.name)||!file.size||file.size>65536)
      throw Error("Choose a supported Markdown or JSON file up to 64 KiB.");
    let text;
    try{text=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());}
    catch{throw Error("Unable to read this file as UTF-8.");}
    let selection;
    if(/\.json$/i.test(file.name)){
      const {entries,skipped}=publicServers(text);
      if(skipped)fields.append(note("Skipped "+skipped+" unsupported or private entries."));
      const server=select(fields,"MCP entry",[...entries.keys()].map(k=>[k,k]));
      const endpoint=node("code",entries.get(server.value).url);
      server.onchange=()=>{endpoint.textContent=entries.get(server.value).url;};
      fields.append(endpoint,note("Preview sends only this entry and the resource list to Odyssey. Leave the list empty for listing only."));
      const list=field(fields,"Approved resource URIs","",4096);
      list.placeholder="One exact public URI per line";
      selection=()=>({kind:"mcp",name:server.value,text:JSON.stringify({mcpServers:{[server.value]:entries.get(server.value)}}),
        uris:list.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)});
    }else{
      const name=field(fields,"Skill name","",41);
      name.placeholder="lowercase-name";
      const domain=select(fields,"Skill domain",[["","Choose a domain"],...domains.map(d=>[d,d])]);
      fields.append(note("Preview sends the complete Markdown to Odyssey. Remove secrets first. Only plain text and simple name and description headers are supported."));
      selection=()=>({kind:"skill",name:name.value.trim(),domain:domain.value,text});
    }
    fields.append(action("Preview reference",()=>run(async()=>{
      clear();
      const input=selection();
      if(input.kind==="skill"&&!input.domain)throw Error("Choose a skill domain.");
      const plan=await change({...input,action:"reference-preview"});
      preview.append(node("strong",plan.name+" · "+plan.access));
      if(input.kind==="skill"){
        preview.append(note(plan.domain+" · "+plan.file.bytes+" bytes"),node("code",plan.file.sha256),node("pre",input.text,"reference-text"));
      }else{
        preview.append(node("code",plan.url),note("Resource support unverified. No connection made."));
        for(const uri of plan.approvedResourceUris)preview.append(node("code",uri));
        if(!plan.approvedResourceUris.length)preview.append(note("Listing only. No content available to cognition."));
      }
      preview.append(note("Review and enable separately after import. Preview expires in 10 minutes."));
      confirmAction(preview,"Import as disabled",()=>"Save "+plan.name+" disabled for local review?",async()=>{
        const {saved}=await change({...input,action:"reference-import",ticket:plan.ticket});
        await load(saved.id);
        return "Imported disabled. Review this version before enabling.";
      },true);
      preview.scrollIntoView({block:"nearest"});
    }),true));
  });
}
