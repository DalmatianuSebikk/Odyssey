import {node, note, action, select, checkbox} from "./cases.js";

export function findingRows(items, registry, now = Date.now()) {
  return items.flatMap(obj => {
    const linked = registry?.findings.filter(r => r.resultId === obj.resultId && r.runId === obj.runId);
    const age = Math.floor((now-Date.parse(obj.recordedAt))/86400000);
    return (linked?.length ? linked : [null]).map(row => ({
      obj, row, owner:row?.owner ?? null, status:row?.status ?? null,
      days:Number.isFinite(age) && age>=0 ? age : null,
      disputed:row?.disputed || obj.contradictoryCitations?.length ? "Disputed" :
        Array.isArray(obj.contradictoryCitations) ? "No dispute recorded" : null,
    }));
  });
}
export function findingFilters(panel, rows) {
  const box=node("div",null,"finding-filters");
  const search=node("input");
  search.type="search";
  search.placeholder="Search findings and runs";
  search.setAttribute("aria-label","Search findings");
  box.append(search);
  function options(key) {
    return [["","All"],...[...new Set(rows.map(r=>r[key]))].map(v=>[JSON.stringify(v),v??"Unknown"])];
  }
  const status=select(box,"Status",options("status"));
  const owner=select(box,"Owner",options("owner"));
  const age=select(box,"Age",[["","All"],["7","Last 7 days"],["30","Last 30 days"],["older","30+ days"],["unknown","Unknown"]]);
  const disputed=select(box,"Evidence",options("disputed"));
  const count=note("");
  count.setAttribute("role","status");
  function apply() {
    const query=search.value.toLowerCase().trim();
    let total=0;
    for(const {obj,row,element,days,...values} of rows){
      const matches=[obj.statement,obj.label,obj.runId,obj.resultId,obj.domainId,row?.caseId,values.owner]
        .some(v=>typeof v==="string" && v.toLowerCase().includes(query));
      const range=!age.value || (days===null ? age.value==="unknown" :
        age.value==="older" ? days>=30 : days<Number(age.value));
      element.hidden=!(matches && range && (!owner.value || JSON.stringify(values.owner)===owner.value) &&
        (!status.value || JSON.stringify(values.status)===status.value) &&
        (!disputed.value || JSON.stringify(values.disputed)===disputed.value));
      if(!element.hidden) total++;
    }
    count.textContent=total+" of "+rows.length+" finding and case records";
  }
  box.oninput=apply;
  box.onchange=apply;
  box.append(action("Clear filters",()=>{
    search.value=status.value=owner.value=age.value=disputed.value="";
    apply();
    search.focus();
  }));
  panel.append(box,count);
  return apply;
}

function located(raw,locator) {
  if(locator==="") return raw;
  const lines=/^L(\d+)(?:-L(\d+))?$/.exec(locator);
  if(lines) return raw.split(/\r\n?|\n/).slice(Number(lines[1])-1,Number(lines[2]??lines[1])).join("\n");
  if(locator.startsWith("/")) {
    try {
      let value=JSON.parse(raw);
      for(const token of locator.slice(1).split("/")) {
        const key=token.replace(/~1/g,"/").replace(/~0/g,"~");
        if(value==null || typeof value!=="object" || !Object.hasOwn(value,key)) return null;
        value=value[key];
      }
      return JSON.stringify(value,null,2);
    } catch { return null; }
  }
  return null;
}

// A modal over the same DOM preserves expanded details, tab order, filters and scroll.
export async function inspectPassages(api,id,evId,label,citations,trigger) {
  const dialog=node("dialog",null,"desk-dialog");
  dialog.setAttribute("aria-label",label);
  const head=node("header",null,"desk-head");
  const close=action("Back to finding",()=>dialog.close());
  head.append(node("strong",label),close);
  const body=node("div",null,"desk-body");
  body.append(note("Loading recorded evidence…"));
  dialog.append(head,body);
  document.body.append(dialog);
  dialog.onclose=()=>{dialog.remove();trigger.focus({preventScroll:true});};
  dialog.showModal();
  try{
    const {evidence:e}=await api("/api/evidence/"+encodeURIComponent(id)+"/"+encodeURIComponent(evId));
    if(!dialog.open) return;
    if(e.missionId!==id || e.evidenceId!==evId || !citations.every(c=>c.contentHash===e.contentHash))
      throw Error("Source version changed. Refresh the investigation.");
    body.replaceChildren(node("h2",e.provenance.sourceId),note(e.contentHash));
    for(const {locator} of citations) body.append(node("strong",locator||"Whole record"),
      node("pre",located(e.rawContent,locator)??"Location unavailable"));
    const all=node("details");
    all.append(node("summary","Complete local record"),node("pre",e.rawContent));
    body.append(all);
  } catch(e) { body.replaceChildren(note(e.message)); }
}

export function findingActions(body,item,ctx) {
  const {row,days,owner,status,disputed}=item;
  body.append(note([row?.caseId?"Case "+row.caseId+" · r"+row.revision:"No linked case",
    "Owner "+(owner??"unknown"),status??"Status unknown",days==null?"Age unknown":days+" days old",
    disputed??"Dispute unknown"].join(" · ")));
  if(!row) return;
  const message=note("");
  message.setAttribute("role","status");
  const ask=action("Ask about this finding",async()=>{
    ask.disabled=true;
    try {
      const q=new URLSearchParams({resultId:row.resultId,runId:row.runId,snapshotId:ctx.registry.snapshotId});
      if(row.caseId) q.set("caseId",row.caseId);
      const {preview}=await ctx.api("/api/missions/"+encodeURIComponent(ctx.activeMissionId)+"/findings?"+q);
      if(ask.isConnected && !ask.closest("[hidden]")) ctx.ask(ctx.activeMissionId,preview);
    } catch(e) { message.textContent=e.message; }
    finally {ask.disabled=false;}
  },true);
  ask.disabled=!row.ready;
  body.append(ask,action("Draft artifact",()=>ctx.artifacts(row)),message);
  if(!row.ready) message.textContent="Review the case and resolve any evidence holds before asking.";
}

export function focusChip(item,remove) {
  const {pin,excerpts,omitted,units,limit,conflictCount}=item;
  const panel=node("section",null,"finding-chip");
  panel.append(node("strong",(pin.caseId?pin.caseId+" · r"+pin.revision:"Finding")+" · "+pin.runId),
    action("Remove finding",remove),note("One message · "+units+" / "+limit+" estimated excerpt units · "+
      conflictCount+" contradictory · "+omitted.length+" omitted"));
  const details=node("details");
  details.open=true;
  details.append(node("summary","Review excerpts before sending"),note(pin.resultId));
  details.append(item.statement ? node("p",item.statement) : note("Assessment wording omitted. Only the listed passages will be sent."));
  for (const e of excerpts) details.append(node("strong",e.side+" · "+e.evidenceId+" "+e.locator),node("pre",e.value));
  for (const e of omitted) details.append(note("Omitted "+e.side+" · "+e.evidenceId+" "+e.locator+" · "+e.reason));
  panel.append(details);
  if(!excerpts.length || units>limit) panel.append(note("No excerpt fits the approved scope. Remove the finding or review the record."));
  else {
    const checked=checkbox(panel,"Send these excerpts with this question to the configured model",item.consented);
    checked.onchange=()=>{item.consented=checked.checked;};
  }
  if(item.warning) {
    const warning=note(item.warning);
    warning.setAttribute("role","alert");
    panel.append(warning);
  }
  return panel;
}
