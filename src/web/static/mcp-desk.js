import {referenceForm} from "./local-reference.js";
import {mountPermissions} from "./tool-permissions.js";
import {node,note,action,checkbox,select,field} from "./cases.js";

function card(parent,title,description){
  const panel=node("section",null,"panel-box settings-card");
  panel.append(node("h3",title));
  if(description)panel.append(note(description));
  parent.append(panel);
  return panel;
}
function group(parent,cls="settings-actions"){
  const line=node("div",null,cls);
  parent.append(line);
  return line;
}
function label(parent,name,value){
  const box=group(parent,"mcp-count");
  box.append(node("strong",String(value)),node("small",name));
}
function block(parent,title){
  const details=node("details");
  details.append(node("summary",title));
  parent.append(details);
  return details;
}
function missionPicker(parent,data){
  return select(parent,"Audit mission",[["","Choose a mission"],...data.missions.map(id=>[id,id])]);
}
function stateTag(text,tone="neutral"){
  return node("span",text,`status-pill tone-${tone}`);
}
function healthBadge(srv){
  const h=srv.health||(srv.enabled?"unprobed":"disabled");
  if(h==="online")return stateTag(srv.toolCount?`Online · ${srv.toolCount} tools`:"Online","healthy");
  if(h==="offline")return stateTag("Offline","error");
  if(h==="error")return stateTag("Error","error");
  if(h==="unprobed")return stateTag("Unchecked","warning");
  return stateTag("Disabled","muted");
}

export function mountMcpDesk(parent,api,extensions,onChanged){
  const url="/api/mcp-desk";
  const status=node("p","Reading the Odyssey catalog…","settings-message");
  status.setAttribute("role","status");
  const content=node("div",null,"settings-stack");
  parent.append(status,content);
  let busy=false,focusId=null;
  async function run(work){
    if(busy)return;
    busy=true;
    content.inert=true;
    parent.setAttribute("aria-busy","true");
    status.textContent="Working…";
    try{
      const message=await work();
      status.textContent=message??"";
    }catch(error){
      status.textContent=error.message||"Unable to load integrations.";
      if(!content.childElementCount)content.append(action("Retry",refresh));
    }finally{
      content.inert=false;
      busy=false;
      parent.removeAttribute("aria-busy");
      const target=focusId&&[...content.querySelectorAll("[data-reference-id]")].find(el=>el.dataset.referenceId===focusId);
      focusId=null;
      if(target)target.scrollIntoView({block:"start"});
      else if(status.textContent&&parent.isConnected&&!parent.hidden)status.scrollIntoView({block:"nearest"});
    }
  }
  const post=(path,data)=>api(path,{method:"POST",body:JSON.stringify(data)});
  const change=async data=>(await post(url,{...data,confirm:true})).result;
  async function load(id=null){
    const {desk}=await api(url);
    if(!parent.isConnected)return;
    content.replaceChildren();
    render(desk);
    focusId=id;
  }
  const refresh=()=>void run(load);
  function confirmAction(parent,name,prompt,work,primary=false){
    const button=action(name,()=>{
      const text=prompt();
      if(text&&confirm(text))void run(work);
    },primary);
    parent.append(button);
    return button;
  }
  function render(desk){
    const inventory=card(content,"MCP inventory","Local catalog and recorded activity. Refresh never probes a server.");
    const counts=group(inventory,"mcp-counts");
    label(counts,"Installed",desk.installed.length);
    label(counts,"Enabled",desk.installed.filter(x=>x.activation==="enabled").length);
    label(counts,"Ever connected",desk.installed.filter(x=>x.lastConnected).length);
    label(counts,"Review needed",desk.installed.filter(x=>x.status==="review required").length);
    group(inventory).append(action("Refresh",refresh),action("Extensions & skills",extensions));
    if(desk.locked)inventory.append(note("This pilot is locked. Use a normal workstation for discovery and registry access."));
    else{
      const panel=card(content,"Import a reference","Choose MCP settings (.json) or a Markdown skill (.md) up to 64 KiB. Imports start disabled. No commands run and no server is contacted.");
      referenceForm(panel,desk.domains,{run,change,load,confirmAction});
      for(const item of desk.skills)skill(item);
    }
    if(desk.assessment){
      const assessments=card(content,"Assessment MCP","Bundled reviewed assessment methods. Qualification, role grants, tool attempts, result delivery and evidence references are inspected in the engagement desk for each mission.");
      if(desk.assessment.status!=="reviewed-method")assessments.append(note("The reviewed method pack is unavailable or has changed."));
      for(const method of desk.assessment.methods){
        const details=block(assessments,method.toolId+" · v"+method.toolVersion);
        details.open=true;
        group(details).append(stateTag("Method reviewed"),stateTag("Engagement authorization required"));
        details.append(note("Isolated local server · "+method.serverId),
          note(method.capabilityId+" · capability v"+method.capabilityVersion+" · protocol "+method.protocolVersion),
          note("Requires "+method.prerequisites.count+" observed "+method.prerequisites.schemaVersion+" artifacts from the same authorized run."),
          note(method.effect+" · result "+method.resultSchemaVersion),
          note(method.packId+" · v"+method.packVersion),node("code",method.packDigest));
        for(const limitation of method.limitations)details.append(note(limitation));
      }
    }
    if(!desk.locked){
      if(Array.isArray(desk.operationalMcp)){
        const opCard=card(content,"Executable MCP servers (Cybermes & local MCPs)","Auto-detected local binaries (e.g. ~/.cybermes/bin) and MCP configs from OpenCode, Claude Code, Claude Desktop, Cursor, Codex, VS Code and Antigravity. Enabled servers are available directly to HAL via odyssey_mcp_list and odyssey_mcp_call under CHANDRA audit.");
        const opEnabled=desk.operationalMcp.filter(s=>s.enabled);
        const opOnline=opEnabled.filter(s=>s.health==="online");
        const opIssues=opEnabled.filter(s=>s.health==="offline"||s.health==="error");
        const opCounts=group(opCard,"mcp-counts");
        label(opCounts,"Detected",desk.operationalMcp.length);
        label(opCounts,"Enabled",opEnabled.length);
        label(opCounts,"Online",opOnline.length);
        label(opCounts,"Offline / Error",opIssues.length);
        const opActions=group(opCard);
        opActions.append(action("Check active MCPs",()=>run(async()=>{
          const res=await change({action:"operational-probe-all",mission:desk.missions[0]||"general"});
          await load();
          onChanged?.();
          const list=res.results??[];
          const okCount=list.filter(r=>r.ok).length;
          return list.length?`Checked ${list.length} active MCP server(s): ${okCount} online, ${list.length-okCount} offline/error.`:"No enabled MCP servers to check.";
        }),true));
        opActions.append(action("Rescan installed MCPs",()=>run(async()=>{
          const res=await change({action:"operational-scan"});
          await load();
          onChanged?.();
          return `Found ${(res.servers??[]).length} executable MCP server(s).`;
        })));
        if(!desk.operationalMcp.length){
          opCard.append(note("No local executable MCP servers detected yet. Install Cybermes or configure an MCP server in OpenCode/Claude/Cursor, or add one manually below."));
        }
        for(const srv of desk.operationalMcp){
          const row=card(opCard,srv.name);
          group(row).append(healthBadge(srv),stateTag(srv.transport),stateTag(srv.source));
          const targetText=srv.transport==="stdio"?[srv.command,...(srv.args??[])].join(" "):srv.url;
          if(targetText)row.append(node("code",targetText));
          const metaParts=[];
          if(srv.lastProbedAt)metaParts.push("Last check: "+srv.lastProbedAt.slice(0,19).replace("T"," "));
          if(typeof srv.lastDurationMs==="number")metaParts.push(`${Math.round(srv.lastDurationMs)}ms`);
          if(metaParts.length)row.append(note(metaParts.join(" · ")));
          if(srv.credentialsOmitted)row.append(note("Third-party env/auth headers were omitted for safety."));
          if(srv.lastError){
            const errNote=node("p","Error: "+srv.lastError,"settings-note tone-text-error");
            row.append(errNote);
          }
          const btns=group(row);
          btns.append(action(srv.enabled?"Disable":"Enable",()=>run(async()=>{
            await change({action:"operational-toggle",id:srv.id,enabled:!srv.enabled});
            await load();
            onChanged?.();
            return `${srv.id} ${srv.enabled?"disabled":"enabled"}.`;
          }),!srv.enabled));
          btns.append(action("Probe tools",()=>run(async()=>{
            const res=await change({action:"operational-probe",id:srv.id,mission:desk.missions[0]||"general"});
            await load();
            onChanged?.();
            return res.probe?.ok?`${srv.id}: ${res.probe.tools.length} tool(s) verified.`:(res.probe?.error||"Probe failed.");
          })));
          if(!srv.autoDetected){
            confirmAction(btns,"Remove",()=>`Remove custom MCP server ${srv.id}?`,async()=>{
              await change({action:"operational-remove",id:srv.id});
              await load();
              onChanged?.();
              return `Removed ${srv.id}.`;
            });
          }
          if(Array.isArray(srv.cachedTools)&&srv.cachedTools.length){
            const listBox=block(row,`Tools (${srv.cachedTools.length})`);
            for(const t of srv.cachedTools){
              listBox.append(node("code",t.name),...(t.description?[note(t.description)]:[]));
            }
          }
        }
        const addBox=block(opCard,"Add custom executable MCP server");
        const idInput=field(addBox,"Server ID","",48);
        idInput.placeholder="e.g. burp-mcp or custom-scanner";
        const transportSel=select(addBox,"Transport",[["stdio","Local stdio command"],["http","Streamable HTTP URL"]],"stdio");
        const cmdInput=field(addBox,"Command or URL","",240);
        cmdInput.placeholder="/path/to/mcp-binary or http://127.0.0.1:8080/mcp";
        const argsInput=field(addBox,"Arguments (space-separated, stdio only)","",240);
        argsInput.placeholder="optional args";
        group(addBox).append(action("Save & enable MCP",()=>run(async()=>{
          const transport=transportSel.value;
          const payload=transport==="stdio"
            ? {action:"operational-add",id:idInput.value.trim(),transport,command:cmdInput.value.trim(),args:argsInput.value.trim()?argsInput.value.trim().split(/\s+/):[]}
            : {action:"operational-add",id:idInput.value.trim(),transport,url:cmdInput.value.trim()};
          await change(payload);
          await load();
          onChanged?.();
          return `Added ${idInput.value.trim()}.`;
        }),true));
      }
      mountPermissions(content,api,desk.missions);
      const logs=card(content,"Caveman MCP","Open Command output beside the chat composer to preview a saved log. Only the reviewed excerpt is attached for one turn. Checking the local binary does not launch it.");
      const info=note("");
      info.style.overflowWrap="anywhere";
      logs.append(action("Check local binary",async()=>{
        try{
          const {digest}=await api("/api/caveman");
          if(!digest)throw Error();
          info.textContent="Local binary detected · SHA-256 "+digest;
        }catch{info.textContent="Caveman MCP unavailable. Check your local .caveman/bin installation.";}
      }),info);
      const discovery=card(content,"Discover on this computer","Select applications on the server computer. Odyssey reads known user settings once. It never starts commands or imports environment values and authorization headers.");
      const clients=group(discovery,"mcp-clients");
      const boxes=desk.clients.map(c=>[c,checkbox(clients,c.label)]);
      const selected=()=>boxes.filter(([,b])=>b.checked).map(([c])=>c);
      const results=node("div",null,"settings-stack");
      const discover=confirmAction(group(discovery),"Discover MCPs",
        ()=>"Inspect the standard MCP settings for "+selected().map(c=>c.label).join(", ")+"? No server will be contacted.",
        async()=>{
          const found=await change({action:"discover",apps:selected().map(c=>c.id)});
          display(found,results,desk,"reference");
        },true);
      discover.disabled=true;
      clients.onchange=()=>{discover.disabled=!selected().length;};
      const registry=card(content,"Recommended capabilities","Suggestions reflect gaps in enabled reference sources. Choose a topic to check the official registry. A listing does not establish safety or resource support.");
      for(const entry of desk.recommendations){
        const line=group(registry,"mcp-topic");
        line.append(node("strong",entry.label),note(entry.reason));
      }
      const topic=select(registry,"Registry topic",desk.topics.map(t=>[t.id,t.label]),desk.recommendations[0]?.id);
      const mission=missionPicker(registry,desk);
      registry.append(note("Only the selected public topic is sent to registry.modelcontextprotocol.io. One request is reserved against the selected local mission."));
      const lookup=confirmAction(group(registry),"Search official registry",
        ()=>"Look up "+topic.value+" in the public MCP registry? No local inventory or mission data will be sent.",
        async()=>{
          const found=await change({action:"registry",mission:mission.value,topic:topic.value});
          display(found,results,desk,topic.value);
        });
      lookup.disabled=true;
      mission.onchange=()=>{lookup.disabled=!mission.value;};
      content.insertBefore(results,registry);
    }
    for(const entry of desk.installed)installed(desk,entry);
  }
  function resourceInput(parent,defaults=null){
    const uris=field(parent,defaults?"Allowed resource URIs":"Public resource URIs",(defaults??[]).join("\n"),4096);
    uris.placeholder="One exact URI per line. Leave empty for listing only.";
    return ()=>uris.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  }
  function display(found,results,desk,defaultTopic){
    results.replaceChildren();
    const header=card(results,"Review results","Only HTTP resource configurations can be imported. Importing writes a local version and leaves it disabled. No server package or executable code is installed.");
    if(found.files.length)header.append(note(found.files.map(f=>f.source+" · "+f.status).join("  /  ")));
    if(!found.items.length)header.append(note("No MCP entries found in these sources."));
    for(const item of found.items){
      const box=card(results,item.name);
      group(box).append(stateTag(item.status),stateTag(item.transport),stateTag(item.source));
      box.append(note(item.reason));
      if(item.version)box.append(note("Registry release "+item.version+" · Publisher namespace "+item.name.split("/")[0]));
      if(item.repository)box.append(note(item.repository));
      if(!item.ticket)continue;
      box.append(node("code",item.url),note("All supported desktops · HTTP resource list and selected reads only · No credentials, file access or tool execution. Publisher permissions and server software remain unverified."));
      const cap=select(box,"Reference category",[["reference","General reference"],...desk.topics.map(t=>[t.id,t.label])],defaultTopic);
      if(item.previousEndpoint){
        const changed=item.url!==item.previousEndpoint;
        box.append(note(changed?"Destination changed from "+item.previousEndpoint+". Review permissions again.":"Existing destination. Check the resource changes below."));
        box.append(note("Previous permissions · "+(item.previousUris.join(" · ")||"Listing only")));
      }
      const values=resourceInput(box);
      confirmAction(group(box),"Import inactive",
        ()=>{
          const next=values(),before=item.previousUris;
          const added=next.filter(uri=>!before.includes(uri)),removed=before.filter(uri=>!next.includes(uri));
          return ["Save "+item.url+" as a disabled local configuration?",
            "Added · "+(added.join(", ")||"None"),"Removed · "+(removed.join(", ")||"None")].join("\n");
        },
        async()=>{
          const {saved}=await change({action:"import",ticket:item.ticket,current:item.current,uris:values(),topic:cap.value});
          await load();
          return "Saved configuration "+saved.version+". Inspect the destination and permissions before enabling.";
        },true);
    }
    header.scrollIntoView({block:"nearest"});
  }
  async function operate(item,command,more={}){
    await post("/api/extensions/"+command,{extensionId:item.id,expectedHash:item.hash,...more});
    await load(item.id);
    return "Inventory updated.";
  }
  function review(box,item){
    const reviewer=field(box,"Reviewer name","",60);
    const summary=field(box,"Review summary","",256);
    const buttons=group(box);
    for(const [name,decision] of [["Approve version","approved"],["Reject version","rejected"]]){
      if(item.review===decision)continue;
      confirmAction(buttons,name,()=>name+" for "+item.id+"? Enabling remains a separate decision.",
        ()=>operate(item,"review",{decision,reviewer:reviewer.value.trim(),summary:summary.value.trim()}));
    }
  }
  function skill(item){
    const box=card(content,item.id.slice("skill.local-".length),"Markdown skill · "+item.domain);
    box.dataset.referenceId=item.id;
    group(box).append(stateTag(item.activation),stateTag(item.review),stateTag(item.verified?"Integrity checked":"Integrity failed"));
    box.append(node("code",item.hash));
    if(item.verified){
      const contents=group(box,"settings-stack");
      const inspect=action("Inspect Markdown",()=>run(async()=>{
        const {text}=await change({action:"reference-inspect",id:item.id,hash:item.hash});
        contents.replaceChildren(node("pre",text,"reference-text"));
        contents.append(action("Close Markdown",()=>contents.replaceChildren(inspect)));
        if(item.activation!=="enabled"&&["pending","rejected"].includes(item.review))review(contents,item);
      }));
      contents.append(inspect);
    }
    if(item.activation==="enabled"){
      box.append(note("Select Use applicable reviewed references for a new run in this domain. Context limits apply."));
      confirmAction(group(box),"Disable",()=>"Disable this skill for future runs?",()=>operate(item,"disable"));
    }else if(!item.compatible)box.append(note("Incompatible with this workstation."));
    else if(item.verified&&item.review==="approved"){
      confirmAction(group(box),"Enable",()=>"Make this skill available to opted-in runs?",()=>operate(item,"enable"));
    }
  }
  function installed(desk,item){
    const box=card(content,item.url??item.id);
    box.dataset.referenceId=item.id;
    group(box).append(stateTag(item.status),stateTag("v"+item.version),stateTag(item.verified?"Integrity checked":"Check integrity"));
    box.append(note(item.id+" · "+item.source+" · "+item.trust+" · Informational resources"));
    const current=item.history.find(v=>v.hash===item.hash);
    if(current?.revision)box.append(note("Registry release at import · "+current.revision));
    const capabilities=block(box,"Permissions & integrity");
    capabilities.open=["pending","rejected"].includes(item.review);
    capabilities.append(note("Extension permission · "+item.permissions.join(", ")),note("Configured resource URIs · "+item.resources),
      note("Platforms · "+(item.platforms.join(", ")||"All supported desktops")),node("code",item.hash));
    if(current)for(const uri of current.uris)capabilities.append(node("code",uri));
    for(const limitation of item.restrictions)capabilities.append(note(limitation));
    const metrics=group(box,"mcp-counts");
    for(const [text,value] of [["Attempts",item.metrics.invoked],["Successful reads",item.reads],["Read success",item.readSuccessPercent==null?"—":item.readSuccessPercent+"%"],
      ["Failed reads",item.failed],["Contexts",item.metrics["context-included"]],["Mentions",item.metrics.referenced]])label(metrics,text,value);
    box.append(note("All versions · "+(item.lastConnected?"Last connected "+item.lastConnected:"No recorded connection")+
      (item.lastFailure?" · "+item.lastFailure:"")),note("Mentions measure use. They do not establish answer quality."));
    if(desk.locked)return;
    if(item.review==="rejected")box.append(note("This version was rejected."));
    if(item.activation==="enabled"){
      if(item.resources)box.append(note("Select this server under Informational MCP in a new run. Mission permissions and context limits apply."));
      confirmAction(group(box),"Disable",()=>"Disable this server for future use?",()=>operate(item,"disable"));
      const mission=missionPicker(box,desk);
      const check=confirmAction(group(box),"Check connection",()=>"Request a resource list from "+item.url+" for the selected mission?",async()=>{
        try{
          const answer=await post("/api/extensions/mcp-list",{extensionId:item.id,missionId:mission.value,...(item.id.startsWith("mcp-server.link-")?{expectedHash:item.hash}:{})});
          return "Connected. The server listed "+answer.mcp.resources.length+" resources. Use Extensions & skills to inspect the list.";
        }finally{await load();}
      });
      check.disabled=true;
      mission.onchange=()=>{check.disabled=!mission.value||!item.verified;};
    }else{
      if(["pending","rejected"].includes(item.review)&&current&&item.verified)review(box,item);
      if(item.status==="disabled")confirmAction(group(box),"Enable",()=>"Enable this reviewed configuration? Reads still require mission authorization.",()=>operate(item,"enable"));
      if(current&&item.verified){
        const editor=block(box,"Edit allowed resources");
        const values=resourceInput(editor,current.uris);
        confirmAction(group(editor),"Save resource list",()=>"Save "+values().length+" permitted public resources as an inactive configuration?",async()=>{
          await change({action:"resources",id:item.id,current:item.hash,uris:values()});
          await load();
          return "Resource list saved. Review this configuration before enabling.";
        });
      }
      for(const v of item.history.filter(p=>p.hash!==item.hash)){
        const version=block(box,"Configuration "+v.version+" · "+v.url);
        if(v.revision)version.append(note("Registry release at import · "+v.revision));
        version.append(node("code",v.hash),note(v.uris.join(" · ")||"Listing only"));
        confirmAction(group(box),"Restore "+v.version,()=>"Restore "+v.url+" as an inactive configuration? Check its review status before enabling.",async()=>{
          await change({action:"restore",id:item.id,hash:v.hash,current:item.hash});
          await load();
          return "Configuration restored inactive.";
        });
      }
      if(current)confirmAction(group(box),"Remove from inventory",()=>"Remove this lock entry? Local configuration history will remain.",()=>operate(item,"remove"));
    }
  }
  refresh();
}
