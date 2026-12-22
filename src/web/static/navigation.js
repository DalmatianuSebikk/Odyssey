import {createIcon} from "./icons.js";
import {node,action} from "./cases.js";

// Only fixed, local destinations. Search never interprets arguments or sends text.
export const groups=[
  ["Review",["summary","inbox","cases","checks","evidence","artifacts","report"]],
  ["Analysis",["intelligence","sources","context","review","compare","history"]],
  ["Operations",["diagnostics","budget","resume","packages","trial","model","privacy","commands"]],
];
const synonyms={
  diagnostics:"maintenance health self-test receipts", inbox:"assignment missing due review", budget:"request limit allowance tokens stop cost",
  trial:"human testing usability", history:"events", sources:"references MCP skills",
  artifacts:"draft checklist edit replay", report:"export download", context:"inspector cache",
  review:"critic", checks:"conflict facts", model:"provider", commands:"shortcuts",
};
export function searchPanels(query,panes){
  const q=query.trim().toLowerCase();
  const rows=groups.flatMap(([group,ids])=>ids.map(id=>({group,id,label:panes[id]})));
  if(q.startsWith("/")) return rows.filter(r=>("/"+r.id).startsWith(q));
  return rows.filter(r=>q.split(/\s+/).every(word=>
    [r.label,r.id,synonyms[r.id]??""].join(" ").toLowerCase().includes(word)));
}
export function viewMission(state){
  switch(state.activeView){
    case "conversation":return state.activeConversationMissionId;
    case "evidence":return state.evidenceFilterMissionId;
    case "cognition":return ["extensions","evaluation"].includes(state.cognitionView)?null:state.cognitionMissionId;
    case "missions":case "investigation":return state.activeMissionId;
    default:return null;
  }
}
function modal(label){
  const dialog=node("dialog",null,"jump-dialog");
  dialog.setAttribute("aria-label",label);
  dialog.addEventListener("close",()=>dialog.remove(),{once:true});
  document.body.append(dialog);
  return dialog;
}

export function chooseMission(label,missions,select,manage){
  const dialog=modal("Select a mission");
  const title="Choose a mission for "+label;
  const picker=node("select",null,"select-control");
  picker.setAttribute("aria-label",title);
  picker.append(new Option("Select mission…",""));
  for(const m of missions) picker.append(new Option(m.missionId,m.missionId));
  const open=action("Open "+label,()=>{if(picker.value){dialog.close();select(picker.value);}},true);
  open.disabled=true;
  picker.onchange=()=>{open.disabled=!picker.value;};
  dialog.classList.add("scope-picker");
  dialog.append(node("h2",title),node("p","This opens a local panel and keeps your chat scope unchanged."),picker,
    action("Cancel",()=>dialog.close()),action("Manage missions",()=>{dialog.close();manage();}),open);
  if(!missions.length){
    picker.hidden=open.hidden=true;
    dialog.querySelector("p").textContent="Create a mission in Missions to start reviewing records.";
  }
  dialog.showModal();
}

export function quickNavigation(views,panels,go,tool,mission,settings=()=>[]){
  const dialog=modal("Quick navigation");
  const search=node("input");
  search.type="search";
  search.placeholder="Find a view or tool…";
  search.setAttribute("aria-label","Search local views and tools");
  const head=node("div",null,"jump-head");
  head.append(createIcon("search",19),search,action("Close",()=>dialog.close()));
  const results=node("div",null,"jump-results");
  const status=node("p",null,"jump-status");
  status.setAttribute("role","status");
  dialog.append(head,results,status);
  function show(){
    const q=search.value.trim().toLowerCase();
    results.replaceChildren();
    function item(row,activate,tag){
      const btn=action("",()=>{dialog.close();activate(row.id);});
      btn.append(createIcon(row.icon??"panels"),node("span",row.label),node("small",tag));
      results.append(btn);
    }
    for(const v of views) if(v.label.toLowerCase().includes(q)) item(v,go,"View");
    for(const p of panels(q)) item(p,tool,"/"+p.id);
    if(q&&!q.startsWith("/"))for(const s of settings(q))item({...s,id:"settings/"+s.id},go,"Settings");
    if(!results.childElementCount) results.append(node("p","No matching tools"));
    status.textContent=(mission?"Mission · "+mission:"No mission selected")+"   /   ↑ ↓ Navigate    Enter Open";
    results.scrollTop=0;
  }
  search.oninput=show;
  dialog.onkeydown=e=>{
    if(e.isComposing) return;
    const buttons=[...results.querySelectorAll("button")];
    if(e.target===search && e.key==="Enter"){e.preventDefault();buttons[0]?.click();}
    if(!["ArrowUp","ArrowDown"].includes(e.key) || !buttons.length) return;
    e.preventDefault();
    const i=buttons.indexOf(e.target);
    if(e.key==="ArrowUp" && i===0) search.focus();
    else buttons[i<0?(e.key==="ArrowUp"?buttons.length-1:0):(i+(e.key==="ArrowUp"?-1:1))%buttons.length].focus();
  };
  show();
  dialog.showModal();
  search.focus();
}

// Compact panels keep the original controls and focus order, with no second copy of state.
export function bindShell(shell,state,open){
  const small=matchMedia("(max-width: 1000px)");
  const names=["sidebar","inspector"];
  const button=n=>document.getElementById("toggle-"+n);
  const panel=n=>document.getElementById("app-"+n);
  const work=document.getElementById("app-workspace");
  const shortcut=document.getElementById("quick-jump");
  shortcut.prepend(createIcon("search",17));
  if(!navigator.platform.startsWith("Mac")) shortcut.querySelector("kbd").textContent="Ctrl K";
  let shown=null;
  const preview=()=>state.activeView==="conversation"&&state.previewId&&!small.matches;
  function sync(){
    shell.dataset.overlay=shown??"";
    work.inert=!!shown;
    for(const n of names){
      const expanded=small.matches?shown===n:n==="inspector"&&preview()?!!state.previewInspector:!state[n+"Collapsed"];
      if(n==="inspector")shell.classList.toggle("inspector-collapsed",!small.matches&&!expanded);
      button(n).setAttribute("aria-expanded",String(expanded));
      button(n).setAttribute("aria-controls",panel(n).id);
      panel(n).inert=small.matches?shown!==n:n==="inspector"&&!expanded;
    }
  }
  function dismiss(){
    if(!shown) return;
    const previous=shown;
    shown=null;
    sync();
    button(previous).focus();
  }
  for(const n of names){
    button(n).onclick=()=>{
      if(small.matches){
        shown=shown===n?null:n;
        sync();
        if(shown) panel(n).querySelector("button")?.focus();
      }else{
        if(n==="inspector"&&preview()){
          state.previewInspector=!state.previewInspector;
          sync();
          return;
        }
        state[n+"Collapsed"]=!state[n+"Collapsed"];
        shell.classList.toggle(n+"-collapsed",state[n+"Collapsed"]);
        sync();
      }
    };
  }
  document.getElementById("panel-shade").onclick=dismiss;
  small.onchange=()=>{shown=null;sync();};
  function jump(){
    if(document.querySelector("dialog[open]")) return;
    dismiss();open();
  }
  shortcut.onclick=jump;
  document.addEventListener("keydown",event=>{
    if(document.querySelector("dialog[open]") || event.isComposing) return;
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="k"){
      event.preventDefault();jump();
    }
    if(event.key==="Escape"&&shown){event.preventDefault();dismiss();}
  });
  sync();
  dismiss.sync=sync;
  return dismiss;
}

// One shuffled deck per page. A render never consumes another opening.
export function openingDeck() {
  const prompts = [
    "What are we investigating?", "Where should we start?", "What would you like to verify?",
    "What caught your attention?", "Which question is still open?", "What needs a second look?",
    "What should we work through?", "What would you like to understand?", "What are we looking into?",
    "What needs a closer read?", "What are we trying to confirm?", "What should we focus on?",
  ];
  let deck = [], last;
  return () => {
    if (!deck.length) {
      deck = [...prompts];
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      const end = deck.length - 1;
      if (deck[end] === last) [deck[0], deck[end]] = [deck[end], deck[0]];
    }
    last = deck.pop();
    return last;
  };
}

// Decorative welcome artwork. The transcript never mounts these layers.
export function optics(lens){
  const figure=node("div",null,"optics");
  figure.setAttribute("aria-hidden","true");
  const copy=lens.cloneNode(true);
  copy.removeAttribute("id");
  copy.removeAttribute("aria-label");
  const ns="http://www.w3.org/2000/svg";
  function shape(tag,attributes){
    const e=document.createElementNS(ns,tag);
    for(const [k,v] of Object.entries(attributes)) e.setAttribute(k,v);
    return e;
  }
  const svg=shape("svg",{class:"optic-waves",viewBox:"-380 -112 760 224",fill:"none"});
  const rings=shape("svg",{class:"optic-rings",viewBox:"-112 -112 224 224",fill:"none"});
  for(const sign of [-1,1]){
    const lines=shape("g",{transform:"scale("+sign+" 1)"});
    const curves=[];
    for(let i=0;i<20;i++){
      const y=i*2.7-22;
      const d="M 50 "+(y*.41)+" C 143 "+(y*2.3)+" 172 "+(-70+i*5)+" 248 "+(-14+i*1.6)+" S 341 "+(46-i*4)+" 385 "+(y*.6);
      curves.push(d);
      lines.append(shape("path",{d,stroke:i%6?"#cf4633":"#ff7552","stroke-width":.75,opacity:i%6?.24:.57}));
    }
    // Follow the actual wave curves. Different phases, sizes and periods keep the two sides independent.
    const trails=sign<0 ? [[4,6.7,-1.7,1.9],[13,8.3,-4.8,1.5],[18,10.1,-8.5,1.2]]
                        : [[2,9.1,-5.7,1.4],[9,7.3,-2.8,2],[16,8.7,-.6,1.6]];
    for(const [curve,duration,delay,r] of trails){
      const tracer=shape("g",{class:"optic-tracer",opacity:0});
      tracer.style.offsetPath='path("'+curves[curve]+'")';
      tracer.style.setProperty("--period",duration+"s");
      tracer.style.setProperty("--phase",delay+"s");
      tracer.append(shape("circle",{r:r*4,fill:"#ff4828",opacity:.12}),
        shape("circle",{r:r*2,fill:"#ff6536",opacity:.42}),
        shape("circle",{r,fill:"#ffdfbf"}));
      lines.append(tracer);
    }
    svg.append(lines);
  }
  for(const [r,dash,alpha] of [[74,"1 3",.56],[81,"52 8 2 3 2 60",.7],[95,"1 9",.4],[106,"5 78",.6]]){
    rings.append(shape("circle",{r,stroke:"#fe7959","stroke-dasharray":dash,opacity:alpha}));
  }
  figure.append(svg,rings,copy);
  return figure;
}
