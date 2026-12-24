import {node,note,action,select} from "./cases.js";

const endpoint="/api/mcp-desk";
const choices=[["off","Off"],["ask","Ask every time"],["session","Until server restart"],["remember","Remember for mission"]];

export function mountPermissions(parent,api,missions){
  const summary=note("First-party utilities · Report calculations run locally. Offline advisory lookup and detection verification are registered for supported local and HTTPS model routes, including GLM. Execution stays local and selected model providers receive bounded results from standalone chat inputs. A normal workstation launch discovers and qualifies an installed Docker worker image; live NVD/OSV requests require --online-advisories. Read-only current harness status is available by default on a supported model route; isolated Python and shell commands on a qualified worker are granted until the server restarts and each run is audited; other operational grants ask per call. Every turn offers HAL all granted tools to choose and chain; wording never hides one. Each call may add provider requests. Imported MCPs remain resource-only. Assessment tools use engagement permissions in Missions.");
  const panel=node("section",null,"panel-box settings-card tool-permissions");
  panel.append(node("h3","Tool permissions"),summary);
  parent.append(panel);
  const scope=select(panel,"Tool mission",[["","Choose a mission"],...missions.map(id=>[id,id])]);
  const status=node("p","","settings-message");
  status.setAttribute("role","status");
  const content=node("div",null,"settings-stack");
  panel.append(status,content);
  if(!missions.length){
    scope.disabled=true;
    status.textContent="Create a mission to manage its permissions.";
  }
  let busy=false;
  async function load(rule=null,mode=null){
    if(busy)return;
    const mission=scope.value;
    if(!mission){content.replaceChildren();status.textContent="";return;}
    busy=true;
    content.inert=true;
    scope.disabled=true;
    status.textContent=rule?"Saving…":"Loading…";
    try{
      if(rule){
        const {agent,name,digest,version}=rule;
        await api(endpoint,{method:"POST",body:JSON.stringify({action:"permission",confirm:true,mission,agent,name,mode,digest,version})});
      }
      const {permissions}=await api(endpoint+"/permissions?mission="+encodeURIComponent(mission));
      content.replaceChildren();
      if(permissions.rules.some(r=>r.destination==="Offline preview"))
        content.append(note("Offline preview permissions cannot activate a model. Choose a provider in AI models and review permissions for that destination."));
      for(const row of permissions.rules.filter(r=>r.agent==="hal")){
        const section=node("section",null,"tool-rule");
        section.append(node("h4",row.title),note(row.description));
        const inspect=node("details");
        inspect.append(node("summary","Inspect input schema"),node("code",JSON.stringify(row.inputSchema)));
        section.append(inspect);
        for(const entry of permissions.rules.filter(r=>r.name===row.name))rowControls(section,entry);
        content.append(section);
      }
      const recent=node("details");
      recent.append(node("summary","Recent tool activity · "+permissions.events.length));
      for(const e of permissions.events)recent.append(note([new Date(e.stamp).toLocaleString(),e.agent.toUpperCase(),e.name,e.outcome].join(" · ")));
      content.append(recent);
      status.textContent=rule?mode==="off"?"Permission revoked.":"Permission saved.":"";
      content.inert=false;
      if(rule)content.querySelector('[aria-label="'+rule.agent.toUpperCase()+' · '+rule.title+'"]')?.focus({preventScroll:true});
    }catch(error){
      content.replaceChildren(action("Reload permissions",()=>load()));
      status.textContent=error.message||"Unable to load permissions.";
    }finally{
      scope.disabled=false;
      content.inert=false;
      busy=false;
    }
  }
  function rowControls(section,rule){
    const name=rule.agent.toUpperCase()+" · "+rule.title;
    const row=node("div",null,"tool-policy");
    const mode=select(row,name,choices,rule.mode);
    const save=action("Save "+name,()=>{
      const label=mode.selectedOptions[0].textContent;
      if(confirm([name,scope.value,rule.destination,label,rule.operational?"Scoped operational tool. Execution stays local; the selected model receives bounded standalone-chat results. Public advisory refresh transmits a public CVE ID only.":"Local calculation. The model may make one extra request."].join("\n")))
        void load(rule,mode.value);
    },true);
    save.disabled=true;
    mode.onchange=()=>{save.disabled=mode.value===rule.mode;};
    row.append(save);
    if(rule.mode!=="off"||rule.changed)row.append(action("Revoke "+name,()=>{
      if(confirm("Revoke "+name+" for "+scope.value+"?"))void load(rule,"off");
    }));
    section.append(row,note(rule.destination));
    if(rule.changed)section.append(note("Paused. The definition or destination changed. Previous destination · "+rule.previous));
    if(rule.expired)section.append(note("Previous session ended."));
    const pin=node("details");
    pin.append(node("summary",rule.agent.toUpperCase()+" permission fingerprint"),node("code",rule.digest));
    section.append(pin);
  }
  scope.onchange=()=>void load();
}

// Poll only while a provider operation or a permissions view can require a decision.
export function watchToolInbox(api,active){
  const region=node("section",null,"panel-box tool-inbox");
  region.setAttribute("aria-label","Tool approval inbox");
  region.setAttribute("aria-live","polite");
  region.hidden=true;
  let previous="",polling=false,deciding=false;
  async function refresh(){
    if(polling||deciding||document.hidden)return;
    if(!active()&&region.hidden)return;
    polling=true;
    try{
      const {inbox}=await api(endpoint+"/inbox");
      const next=inbox[0];
      if(!next){region.hidden=true;previous="";region.replaceChildren();return;}
      const host=document.querySelector("dialog[open]")??document.body;
      if(region.parentNode!==host)host.append(region);
      if(previous===next.id)return;
      previous=next.id;
      const decide=async allow=>{
        if(deciding)return;
        deciding=true;
        region.inert=true;
        try{
          await api(endpoint,{method:"POST",body:JSON.stringify({action:"decision",confirm:true,id:next.id,allow})});
          region.hidden=true;
          region.replaceChildren();
          previous="";
        }catch{
          region.replaceChildren(note("Request expired or unavailable. Refreshing…"));
          previous="";
        }finally{deciding=false;region.inert=false;}
      };
      const buttons=node("div",null,"settings-actions");
      buttons.append(action("Decline",()=>decide(false)),action("Allow once",()=>decide(true),true));
      region.replaceChildren(node("strong",next.agent.toUpperCase()+" · "+next.mission+" · "+inbox.length+" pending"),
        note(next.name+" · "+JSON.stringify(next.args)),note("Return result to "+next.destination+" · Expires "+new Date(next.expires).toLocaleTimeString()),buttons);
      region.hidden=false;
    }catch{region.hidden=true;previous="";}
    finally{polling=false;}
  }
  setInterval(refresh,1250);
}
