import {node,action} from "./cases.js";
import {createIcon} from "./icons.js";
import {renderMarkdown,createCopyButton} from "./markdown.js";
import {previewContent,highlight} from "./artifact-renderers.js";

const labels={document:"Document",code:"Code",html:"HTML",chart:"Chart",timeline:"Timeline",graph:"Relationship graph",diagram:"Flow diagram"};

function describe(msg){
  const a=msg?.attribution?.artifact;
  if(msg?.role!=="assistant"||!a||!Object.hasOwn(labels,a.kind)||!Number.isInteger(a.start)||
    !Number.isInteger(a.end)||a.start<0||a.end>msg.content.length||a.end<=a.start)return null;
  const source=msg.content.slice(a.start,a.end);
  const label=labels[a.kind];
  let title=label;
  if(a.kind==="document")title=/^#{1,4}\s+(.+)$/m.exec(source)?.[1]||title;
  else if(a.kind==="code")title=(a.language==="python"?"Python":a.language.toUpperCase())+" file";
  else if(a.kind==="html")title="HTML page";
  else {
    try{const data=JSON.parse(source); if(typeof data.title==="string")title=data.title;}catch{ /* Source fallback. */ }
  }
  return {...a,source,title:title.slice(0,100),label};
}

export function artifactCard(msg,open){
  const info=describe(msg);
  if(!info)return null;
  const card=node("div",null,"artifact-card");
  const button=action("",()=>open(msg));
  button.className="artifact-link";
  button.dataset.reply=msg.messageId;
  button.setAttribute("aria-label","Open artifact · "+info.title);
  const copy=node("span");
  copy.append(node("strong",info.title),node("small",info.label+" · Revision "+info.revision));
  button.append(createIcon("artifacts",21),copy,createIcon("arrow",16));
  const full=node("details");
  full.append(node("summary","Full reply"));
  full.ontoggle=()=>{
    if(full.open&&full.childElementCount===1)full.append(renderMarkdown(msg.content));
  };
  card.append(button,full);
  return card;
}

export function artifactPane(messages,selected,{close,choose,revise,save}){
  const msg=messages.find(m=>m.messageId===selected);
  const info=describe(msg);
  if(!info)return null;
  const pane=node("section",null,"artifact-pane");
  pane.setAttribute("aria-label","Artifact preview");
  const head=node("header",null,"artifact-header");
  const heading=node("div");
  heading.append(node("small","Chat artifact"),node("h2",info.kind==="code"?info.title:info.label));
  const exit=action("×",close);
  exit.setAttribute("aria-label","Close preview");
  exit.title="Close preview (Esc)";
  exit.className="icon-btn artifact-exit";
  const expand=action("",()=>resize(!pane.classList.contains("expanded")));
  expand.className="icon-btn";
  function resize(wide){
    pane.classList.toggle("expanded",wide);
    expand.setAttribute("aria-label",wide?"Show alongside chat":"Expand preview");
    expand.title=expand.getAttribute("aria-label");
    expand.setAttribute("aria-pressed",String(wide));
    expand.replaceChildren(createIcon(wide?"panels":"arrow",17));
  }
  resize(false);
  head.append(createIcon("artifacts",20),heading,expand,exit);
  const controls=node("div",null,"artifact-tools");
  const versions=messages.filter(m=>m.role==="assistant"&&m.attribution?.artifact?.rootId===info.rootId).reverse();
  if(versions.length>1){
    const select=node("select",null,"select-control");
    select.setAttribute("aria-label","Artifact revision");
    for(const version of versions)select.append(new Option("Revision "+version.attribution.artifact.revision,version.messageId));
    select.value=selected;
    select.onchange=()=>choose(select.value);
    controls.append(select);
  }else controls.append(node("span","Revision 1","artifact-version"));
  const body=node("div",null,"artifact-content");
  body.tabIndex=0;
  let source=false;
  const toggle=action("Source",()=>{source=!source;draw();});
  function draw(){
    toggle.textContent=source?"Preview":"Source";
    toggle.setAttribute("aria-pressed",String(source));
    body.replaceChildren();
    try{
      body.append(source?node("pre",info.source,"raw-source"):previewContent(info.kind,info.source));
    }catch{
      body.append(node("p","Preview unavailable. Showing the saved source."),highlight(info.source));
    }
    body.scrollTop=0;
  }
  controls.append(toggle,createCopyButton(()=>info.source,"Copy source"));
  const footer=node("footer",null,"artifact-footer");
  const provenance=node("div",null,"artifact-origin");
  const origin=msg.attribution.syntheticMock?"Offline mock":msg.attribution.modelIdentity??"HAL";
  provenance.append(node("strong",origin),node("span","Chat draft · "+(msg.attribution.finding?"Linked finding · ":"")+"Unapproved"));
  footer.append(provenance);
  if(revise&&msg===versions[0]&&!msg.attribution.finding)
    footer.append(action("Revise in chat",()=>{resize(false);revise(msg);}));
  if(save&&msg.content.length<=16000)footer.append(action("Save to mission",()=>save(msg),true));
  else if(save)footer.append(node("small","Mission section limit · 16,000 characters"));
  pane.append(head,controls,body,footer);
  draw();
  return pane;
}
