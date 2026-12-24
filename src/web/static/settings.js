import {diagnosticSettings} from "./diagnostics.js";
import {mountMcpDesk} from "./mcp-desk.js";
import {node,action,note,select,field,checkbox} from "./cases.js";
import {createIcon} from "./icons.js";

// Only index public labels. Never index a form value or a connection name.
const sections=[
  ["models","AI models","HAL SAL thinking reasoning effort model id provider switch critic reviewer shared separate off presets","systems"],
  ["connections","Connections","api key api tokens credentials password keychain vault rotate delete add server endpoint local ollama","configuration"],
  ["general","General","animation lens motion keyboard hotkeys shortcuts enter send theme appearance","panels"],
  ["review","Review & limits","cognition default sal independent review verification soft hard limit capacity token budget","review"],
  ["context","Memory & context","provider context window memory compaction cache allocation custom profiles output reservation research generation limit max tokens ceiling automatic headroom hal sal","history"],
  ["usage","Usage & billing","cost price spending dollar budget billing reservations allowance requests limit reset","budget"],
  ["privacy","Privacy","storage credentials privacy persistence sqlite browser security","configuration"],
  ["integrations","Integrations","caveman compress command output logs mcp import json markdown references plugins skills extensions catalogue discovery inventory registry rollback server permission usage tools approval trust revoke grant","panels"],
  ["diagnostics","Diagnostics","diagnostic maintenance retention history compression output Caveman statistics original SAL review animation","systems"],
  ["advanced","Advanced","profiles environment variables diagnostics protocols headers server","systems"],
].map(([id,label,terms,icon])=>({id,label,icon,terms:(label+" "+terms).toLowerCase()}));

function fuzzy(a,b){
  if(a.length<4||Math.abs(a.length-b.length)>1)return false;
  for(let i=0;i<Math.max(a.length,b.length);i++){
    if(a[i]===b[i])continue;
    return a.length===b.length
      ? a.slice(i+1)===b.slice(i+1)||a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2)
      : a.slice(i+Number(a.length>b.length))===b.slice(i+Number(b.length>a.length));
  }
  return true;
}
export function findSettings(query){
  const words=query.toLowerCase().trim().split(/\s+/);
  const score=s=>words.reduce((total,w)=>total+(s.label.toLowerCase().includes(w)?0:
    s.terms.includes(w)?1:s.terms.split(" ").some(t=>fuzzy(w,t))?2:Infinity),0);
  return sections.filter(s=>Number.isFinite(score(s))).sort((a,b)=>score(a)-score(b));
}
export function remainingContext(windowTokens,estimatedInput){
  if(!Number.isSafeInteger(windowTokens)||windowTokens<=0||!Number.isSafeInteger(estimatedInput)||estimatedInput<0)return null;
  return Math.max(0,windowTokens-estimatedInput);
}

export function generationLabel(view){
  if(!view)return "Settings unavailable";
  const {providerLimit, generationLimit}=view;
  if(providerLimit!=null && generationLimit!=null && providerLimit>generationLimit)
    return "Settings conflict · provider maximum exceeds workspace limit";
  if(providerLimit!=null)return "Provider maximum · "+providerLimit.toLocaleString();
  return generationLimit==null?"Automatic":"Workspace maximum · "+generationLimit.toLocaleString();
}

// A bounded check for repeated visible text. Never inspect hidden reasoning or stop a request.
export function repeatingTail(text){
  const tail=text.slice(-2048);
  if(tail.length<320)return false;
  const end=tail.slice(-24);
  for(let size=40;size<=Math.min(384,Math.floor(tail.length/5));size++){
    if(tail.slice(-size-24,-size)!==end)continue;
    const phrase=tail.slice(-size);
    if(!/\p{L}/u.test(phrase) || new Set(phrase).size<8)continue;
    const count=Math.max(5,Math.ceil(320/size));
    if(tail.endsWith(phrase.repeat(count)))return true;
  }
  return false;
}

const card=(title,desc)=>{
  const panel=node("section",null,"panel-box settings-card");
  panel.append(node("h3",title));
  if(desc)panel.append(note(desc));
  return panel;
};
function row(parent){
  const line=node("div",null,"settings-row");
  parent.append(line);
  return line;
}
function inline(parent){
  const line=node("div",null,"settings-actions");
  parent.append(line);
  return line;
}
function feedback(parent,change){
  const message=node("p",null,"settings-message");
  message.setAttribute("role","status");
  parent.prepend(message);
  return async(data,done)=>{
    if(parent.getAttribute("aria-busy")==="true")return;
    parent.setAttribute("aria-busy","true");
    message.textContent=["add","rotate"].includes(data.action)||(data.action==="addCustom"&&data.requireKey)?"Use the secure system prompt to enter the key.":"Saving…";
    try{await change(data);message.textContent="Saved.";done?.();}
    catch(error){message.textContent=error.message;message.setAttribute("role","alert");message.scrollIntoView({block:"nearest"});}
    finally{parent.removeAttribute("aria-busy");}
  };
}
const get=(d,id)=>d.connections.find(c=>c.id===id);
const profile=(d,id)=>d.profiles.find(p=>p.id===get(d,id)?.profile);
function renderPair(parent,d,change,done){
  const save=feedback(parent,change);
  const content=node("div",null,"model-fields");
  parent.append(content);
  function paint(initial){
    content.replaceChildren();
    const choices=d.connections.map(c=>[c.id,c.name+(c.source==="environment"?" · env":"")]);
    const split=node("div",null,"role-split");
    content.append(split);
    const hal=card("HAL","Primary model for messages and runs.");
    const sal=card("SAL","Optional second opinion for runs.");
    sal.classList.add("sal-model");
    split.append(hal,sal);
    const h=select(hal,"HAL connection",[["mock","Offline simulation"],...choices],initial.hal);
    const s=select(sal,"SAL connection",[["off","Leave unconfigured"],["shared","Use HAL’s connection"],...choices],initial.sal);
    function model(panel,name,initialModel,initialEffort){
      const input=field(panel,name+" model ID",initialModel,120);
      const list=node("datalist");
      list.id="model-options-"+name+(done?"-quick":"");
      input.setAttribute("list",list.id);
      panel.append(list);
      const effort=select(panel,name+" reasoning effort",[]);
      const target=note("");
      panel.append(target);
      function update(id,shared,reset){
        const p=profile(d,id);
        const c=get(d,id);
        input.disabled=effort.disabled=!p;
        if(reset)input.value="";
        input.placeholder=shared?"Same model as HAL":p?.model??"Unavailable";
        list.replaceChildren(...[...new Set(p?[p.model,...p.models]:[])].map(m=>new Option(m,m)));
        const values=p?.protocol==="openai-compatible"?["low","medium","high","xhigh","max"]:[];
        if(p?.host==="api.z.ai"||p?.protocol==="anthropic"||c?.source==="local")values.push("enabled","disabled");
        effort.replaceChildren(new Option("Profile default","default"),...values.map(v=>new Option(v.toUpperCase(),v)));
        if(!reset)effort.value=initialEffort;
        target.textContent=c?c.host+" · "+(!c.checked?"Check key before use":c.ready?"Configured":"Missing credential"):
          name==="SAL"?"SAL is off. Enable it for optional independent review.":"No inference requests.";
      }
      return {input,effort,update};
    }
    const a=model(hal,"HAL",initial.model,initial.effort);
    const b=model(sal,"SAL",initial.salModel,initial.salEffort);
    function sync(reset){
      if(h.value==="mock")s.value="off";
      s.disabled=h.value==="mock";
      b.update(s.value==="shared"?h.value:s.value,s.value==="shared",reset);
    }
    h.onchange=()=>{
      a.update(h.value,false,true);
      if(s.disabled && h.value!=="mock")s.value="shared";
      if(s.value==="shared"||h.value==="mock"||s.disabled)sync(true);
    };
    s.onchange=()=>sync(true);
    a.update(h.value,false,false);
    sync(false);
    const read=()=>({hal:h.value,model:a.input.value.trim(),effort:a.effort.value,sal:s.value,
      salModel:b.input.value.trim(),salEffort:b.effort.value});
    content.append(note("Changes apply to future messages and runs in this session. A shared key can incur separate review charges. Only choose effort levels your model supports."));
    const controls=inline(content);
    controls.append(action("Apply models",()=>{
      const route=read();
      const names=[get(d,route.hal),get(d,route.sal==="shared"?route.hal:route.sal)].filter(Boolean);
      if(!route.hal||!route.sal){alert("Select an available connection for each role.");return;}
      if(names.length && !confirm("Apply these destinations for future work? Existing chat history may be included. Provider charges may apply.\n\n"+
        names.map((c,i)=>(i?"SAL":"HAL")+" · "+c.name+" · "+c.host).join("\n")))return;
      void save({action:"apply",route,confirm:true},done);
    },true),action("Restore startup models",()=>{
      if(d.initial.hal==="mock"||confirm("Return to the server’s startup provider for future work?"))void save({action:"reset"},done);
    }));
    const saved=card("Model presets","Save a pair without activating it. Loading a preset lets you review it first.");
    content.append(saved);
    if(!done){
      const title=field(saved,"Preset name","",48);
      inline(saved).append(action("Save preset",()=>{
        const name=title.value.trim();
        if(d.presets.some(p=>p.name.toLowerCase()===name.toLowerCase())&&!confirm("Replace this preset?"))return;
        void save({action:"save",name,route:read()});
      }));
    }
    for(const preset of d.presets){
      const bar=inline(saved);
      bar.append(action("Load "+preset.name,()=>{paint(preset.route);content.querySelector("select").focus();}));
      if(!done)bar.append(action("Remove "+preset.name,()=>{
        if(confirm("Remove this preset?"))void save({action:"forget",name:preset.name});
      }));
    }
    if(!d.presets.length&&done)saved.remove();
  }
  paint(d.route);
}
export function switchModels(d,change,configure){
  if(!d||d.locked)return configure();
  const dialog=node("dialog",null,"settings-dialog");
  dialog.setAttribute("aria-label","Switch models");
  dialog.addEventListener("close",()=>dialog.remove());
  document.body.append(dialog);
  inline(dialog).append(node("h2","Switch models"),action("Manage connections",()=>{dialog.close();configure();}),action("Close",()=>dialog.close()));
  renderPair(dialog,d,change,()=>dialog.close());
  dialog.showModal();
}
function renderConnections(parent,d,change){
  const save=feedback(parent,change);
  const add=card("Add a provider",d.nativePrompt
    ?"Choose a destination. Enter the key only in the system dialog. "+d.store+" stores it on this device."
    :d.vaultHelp+" You can also use a provider environment variable on the server.");
  if(d.nativePrompt)add.append(note(d.vaultHelp));
  parent.append(add);
  const provider=select(add,"Provider",d.profiles.filter(p=>p.canStore).map(p=>[p.id,p.label]));
  const name=field(add,"Connection name","",48);
  name.placeholder="Personal account";
  const host=note("");
  add.append(host);
  provider.onchange=()=>{host.textContent=d.profiles.find(p=>p.id===provider.value)?.host??"No approved remote endpoints.";};
  provider.onchange();
  const button=action("Add connection",()=>void save({action:"add",name:name.value.trim(),profile:provider.value}),true);
  button.disabled=!provider.value||!d.nativePrompt;
  inline(add).append(button);

  const custom=card("Add custom endpoint (OpenAI / Anthropic / Local)",
    "Connect any local loopback server (Ollama, LM Studio, MLX, llama.cpp, vLLM) or custom HTTPS API without editing hal.json.");
  parent.append(custom);
  const cName=field(custom,"Endpoint name","",48);
  cName.placeholder="Local Qwen / Custom API";
  const cProto=select(custom,"Protocol",[["openai-compatible","OpenAI-compatible (/v1)"],["anthropic","Anthropic Messages (/v1)"]]);
  const cUrl=field(custom,"Base URL","",256);
  cUrl.placeholder="http://127.0.0.1:1234/v1 or https://api.example.com/v1";
  const cModel=field(custom,"Default model","",120);
  cModel.placeholder="qwen3-32b";
  const keyWrap=node("label",null,"checkbox-row");
  const cKey=node("input");cKey.type="checkbox";
  cKey.disabled=!d.nativePrompt;
  keyWrap.append(cKey,node("span",d.nativePrompt?"Prompt for API key in system vault (HTTPS endpoints)":"API key vault prompt unavailable on this system"));
  custom.append(keyWrap);
  const cBtn=action("Save custom endpoint",()=>void save({
    action:"addCustom",
    name:cName.value.trim(),
    protocol:cProto.value,
    baseUrl:cUrl.value.trim(),
    model:cModel.value.trim(),
    requireKey:cKey.checked,
  }),false);
  inline(custom).append(cBtn);
  for(const c of [...d.connections].sort((a,b)=>Number(b.source==="vault")-Number(a.source==="vault"))){
    const box=row(parent);
    const detail=c.source==="vault"?d.store:c.source==="environment"?profile(d,c.id).env:"No key required";
    box.append(node("strong",c.name),note(c.host+" · "+detail));
    const controls=inline(box);
    controls.append(node("span",!c.checked?"Unchecked":c.ready?"Configured":"Unavailable","status-pill"));
    if(c.source==="vault")controls.append(action("Check key",()=>void save({action:"check",id:c.id})),
      ...(d.nativePrompt?[action("Replace key",()=>void save({action:"rotate",id:c.id}))]:[]),action("Delete",()=>{
        if(confirm("Delete "+c.name+" from "+d.store+"?"))void save({action:"delete",id:c.id});
      }));
    else if(c.source==="local"&&c.profile.startsWith("custom-"))controls.append(action("Delete",()=>{
      if(confirm("Delete custom endpoint "+c.name+"?"))void save({action:"delete",id:c.id});
    }));
    if(c.ready||!c.checked)controls.append(action("Test connection",()=>{
      if(confirm("Send one authenticated model-list request to "+c.host+"? This may count toward your provider allowance."))void save({action:"test",id:c.id,confirm:true});
    }));
    if(d.health?.[c.id])box.append(note(d.health[c.id]));
  }
}
function renderUsage(parent,d,change){
  const save=feedback(parent,change);
  parent.append(note("Each provider host shares one allowance across keys, retries and both roles. USD values reserve your specified worst-case amount per attempt. These are local limits on reservations. Actual charges are unknown. Use a provider cap for a guaranteed billing limit."));
  for(const u of d.usage){
    const box=row(parent);
    box.append(node("strong",u.host),note("HAL "+u.hal+" · SAL "+u.sal+" · $"+(u.reserved/100).toFixed(2)+" reserved"));
    const group=node("div",null,"limit-fields");
    box.append(group);
    const controls=[["Request limit",u.requests],["Budget USD",u.cents],["Reserve USD per attempt",u.perCall]].map(([name,v],i)=>{
      const input=field(group,name,v==null?"":String(i?v/100:v),15);
      input.type="number";input.min="0";input.step=i?"0.01":"1";input.placeholder="Unset";
      return input;
    });
    inline(box).append(action("Save limits",()=>{
      if(!controls.every(c=>c.reportValidity()))return;
      const [requests,cents,perCall]=controls.map((c,i)=>c.value===""?null:Math.round(Number(c.value)*(i?100:1)));
      void save({action:"limit",host:u.host,requests,cents,perCall});
    }),action("Remove limits",()=>{
      if(confirm("Remove all limits for "+u.host+"?"))void save({action:"limit",host:u.host,requests:null,cents:null,perCall:null});
    }),action("Reset counters",()=>{
      if(confirm("Clear reservations and renew the local allowance for "+u.host+"?"))void save({action:"clearUsage",host:u.host,confirm:true});
    }));
  }
}
export function settingsShell(container,ctx,existing){
  const {ui,providers,change,settings}=ctx;
  const d=providers?.desk;
  const shell=node("div",null,"settings-shell");
  if(ui.notice){
    const status=node("p",ui.notice,"settings-confirm");
    status.setAttribute("role","status");
    container.append(status);
  }
  const rail=node("nav",null,"settings-rail");
  rail.setAttribute("aria-label","Settings categories");
  const body=node("div",null,"settings-body");
  const search=node("input");
  search.type="search";
  search.placeholder="Search settings…";
  search.setAttribute("aria-label","Search settings");
  const tools=inline(shell);
  tools.classList.add("settings-search");
  const modified=checkbox(tools,"Modified settings",false);
  tools.prepend(createIcon("search",18),search);
  const panels={...existing};
  const modifiedIds=new Set();
  if(settings?.limits||settings?.defaultSal)modifiedIds.add("review");
  if(settings?.contextConfiguration||settings?.providerContextWindowTokens)modifiedIds.add("context");
  if(!ctx.enterToSend||ctx.paused)modifiedIds.add("general");
  if(d?.connections.some(c=>c.source==="vault"))modifiedIds.add("connections");
  if(d&&(JSON.stringify(d.route)!==JSON.stringify(d.initial)||d.presets.length))modifiedIds.add("models");
  if(d?.usage.some(u=>u.requests!==null||u.cents!==null))modifiedIds.add("usage");
  const general=panels.general;
  const paused=checkbox(general,"Pause lens motion",ctx.paused);
  paused.onchange=()=>ctx.motion(paused.checked);
  general.append(note("Use ⌘ K or Ctrl K anywhere. Press ⌘ F or Ctrl F here to search settings."));
  inline(general).append(action("Reset general",()=>{ctx.motion(false);ctx.onToggleEnterToSend(true);}));
  inline(panels.context).append(action("Reset context",()=>ctx.resetGroup("context")));
  inline(panels.review).append(action("Reset review & limits",()=>ctx.resetGroup("review")));
  panels.diagnostics=node("div",null,"settings-stack");
  panels.integrations=node("div",null,"settings-stack mcp-desk");
  for(const id of ["models","connections","usage"]){
    panels[id]=node("div",null,"settings-stack");
    if(!d||d.locked)panels[id].append(card(d?"Offline pilot":"Provider controls unavailable",
      d?"This server was started in explicit mock mode. Start a normal workstation to configure models.":"Check the local server connection."));
    else ({models:renderPair,connections:renderConnections,usage:renderUsage})[id](panels[id],d,change);
  }
  for(const s of sections){
    const section=panels[s.id];
    section.dataset.section=s.id;
    section.hidden=true;
    body.append(section);
  }
  const empty=note("No matching settings");
  body.append(empty);
  shell.append(rail,body);
  container.append(shell);
  const choose=(id,focus=false)=>{
    const query=search.value.toLowerCase();
    ui.section=id;
    ui.notice="";container.querySelector(".settings-confirm")?.remove();
    ui.recent=[id,...ui.recent.filter(x=>x!==id)].slice(0,3);
    search.value="";
    show();
    if(focus){
      const panel=panels[id];panel.tabIndex=-1;
      const role=query.includes("sal")?"SAL":"HAL";
      const fieldName=id==="context" && /generat|max token|ceiling/.test(query)?role+" generation limit":/think|thnk|reason|effort/.test(query)?role+" reasoning effort":
        /model id/.test(query)?role+" model ID":/api|token|key/.test(query)?"Provider":
        /motion|animation/.test(query)?"Pause lens motion":/sal/.test(query)?"SAL connection":null;
      const target=fieldName && panel.querySelector('[aria-label="'+fieldName+'"]:not(:disabled)')||panel;
      const control=target===panel&&id==="models"?panel.querySelector("select:not(:disabled)")??panel:target;
      control.focus({preventScroll:true});control.scrollIntoView({block:"nearest"});
    }
  };
  function show(){
    const q=search.value.trim();
    const matches=findSettings(q).filter(s=>!modified.checked||modifiedIds.has(s.id));
    const active=matches.some(s=>s.id===ui.section)&&!q?ui.section:matches[0]?.id;
    rail.replaceChildren();
    for(const s of matches){
      const btn=action("",()=>choose(s.id,true));
      btn.append(createIcon(s.icon,16),node("span",s.label));
      btn.setAttribute("aria-current",String(active===s.id));
      rail.append(btn);
    }
    if(!q&&!modified.checked&&ui.recent.length>1){
      rail.append(node("small","Recent"));
      for(const id of ui.recent.filter(id=>id!==active)){
        const item=sections.find(s=>s.id===id);
        rail.append(action(item.label,()=>choose(id,true)));
      }
    }
    for(const s of sections)panels[s.id].hidden=s.id!==active;
    if(active)ui.visible=active;
    if(active==="diagnostics"&&!panels.diagnostics.childElementCount)diagnosticSettings(panels.diagnostics,ctx.api);
    if(active==="integrations"&&!panels.integrations.childElementCount)mountMcpDesk(panels.integrations,ctx.api,ctx.extensions,ctx.onMcpChanged);
    empty.hidden=!!active;
  }
  search.oninput=modified.onchange=show;
  shell.onkeydown=event=>{
    if(event.target!==search&&!rail.contains(event.target))return;
    const buttons=[...rail.querySelectorAll("button")];
    if(event.key==="Escape"){search.value="";modified.checked=false;show();search.focus();}
    if(event.key==="Enter"&&event.target===search){event.preventDefault();buttons[0]?.click();}
    if(["ArrowDown","ArrowUp"].includes(event.key)){
      event.preventDefault();
      const i=buttons.indexOf(event.target);
      (buttons[i+(event.key==="ArrowDown"?1:-1)]??search).focus();
    }
  };
  show();
}
