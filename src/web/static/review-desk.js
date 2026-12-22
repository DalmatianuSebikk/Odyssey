import {node,note,action,field,select,checkbox} from "./cases.js";

const endpoint=id=>"/api/missions/"+encodeURIComponent(id);
const number=n=>n==null?"unknown":n.toLocaleString();
const detail=(title,value)=>{
  const box=node("details");
  box.append(node("summary",title),node("pre",JSON.stringify(value,null,2)));
  return box;
};
function saveJson(name,value){
  const link=node("a");
  link.href=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  link.download=name+".json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),5000);
}
function panel(parent,title){
  const box=node("section",null,"desk-card case-panel review-panel");
  box.append(node("h3",title));
  parent.append(box);
  return box;
}
function status(box,text=""){
  const msg=note(text);
  msg.setAttribute("role","status");
  box.append(msg);
  return msg;
}

export async function renderInbox(parent,w,api,open){
  const root=panel(parent,"Case inbox");
  const msg=status(root,"Loading reviews…");
  try{
    const path=endpoint(w.missionId)+"/inbox";
    const {desk}=await api(path);
    if(!root.isConnected) return;
    if(desk.snapshotId!==w.missionSnapshot) throw Error("Mission changed. Refresh to see the current queue.");
    const filter=select(root,"Queue",[["all","All records"],["pending","Assigned or pending"],["overdue","Overdue"],
      ["missing","Missing records"],["held","Held claims"]]);
    const search=field(root,"Reviewer, owner or case","",128);
    search.type="search";
    const list=node("div");
    root.append(list);
    function render(){
      const query=search.value.toLowerCase().trim();
      const rows=desk.rows.filter(r=>(filter.value==="all" || r[filter.value]) &&
        [r.caseId,r.reviewer,r.owner,r.packet.track].some(s=>s?.toLowerCase().includes(query)));
      msg.textContent=rows.length+" of "+desk.rows.length+" cases · Private local assignments";
      list.replaceChildren();
      if(!rows.length) list.append(note("No matching cases."));
      if(!desk.rows.length) list.append(action("Create first case",()=>open(null)));
      for(const row of rows){
        const p=row.packet;
        const item=panel(list,row.caseId+" · "+p.track);
        item.append(note("Revision "+p.revision+" · "+p.status+" · "+p.classification),
          note("Reviewer · "+(row.reviewer??"Unassigned")+" · Owner · "+row.owner),
          note("Due · "+(row.due??"No date")+" · "+row.missing+" missing or unresolved"));
        if(row.overdue) item.append(node("strong","Overdue","desk-warning"));
        if(row.held) item.append(node("strong","Claim held · resolve evidence before reuse","desk-warning"));
        const packet=node("details");
        packet.append(node("summary","Sanitized handoff"),
          note(p.evidence.length+" acquisitions · "+p.missing+" missing · "+p.history.length+" recorded actions"));
        for(const [index,e] of p.evidence.entries()){
          const fact=node("div",null,"packet-fact");
          fact.append(node("strong","Acquisition "+(index+1)),node("code",e.hash),
            note(e.support+" supporting citations · "+e.contrary+" contrary citations"));
          packet.append(fact);
        }
        packet.append(detail("Full sanitized JSON",p));
        packet.classList.add("handoff-packet");
        const reviewed=checkbox(packet,"I reviewed this sanitized record");
        const download=action("Download local handoff",async()=>{
          download.disabled=true;
          try{
            const fresh=(await api(path)).desk.rows.find(r=>r.caseId===row.caseId);
            if(!fresh || JSON.stringify(fresh.packet)!==JSON.stringify(p)) throw Error("Record changed. Refresh the inbox.");
            if(reviewed.checked && item.isConnected) saveJson("handoff-r"+p.revision,p);
          }catch(e){msg.textContent=e.message;}
          finally{download.disabled=!reviewed.checked;}
        });
        download.disabled=true;
        reviewed.onchange=()=>{download.disabled=!reviewed.checked;};
        packet.append(download);
        item.append(note(p.next),action("Review case",()=>open(row.caseId),true),packet);
      }
    }
    filter.onchange=search.oninput=render;
    render();
  }catch(e){msg.textContent=e.message;}
}

export async function renderInspector(parent,id,actions){
  const box=panel(parent,"Conversation inspector");
  const conversation=actions.conversationId;
  if(!conversation) {
    box.append(note("Open a saved conversation in this mission to inspect its turns."));
    return;
  }
  const msg=status(box,"Loading this conversation…");
  try{
    const {inspector:d}=await actions.api(endpoint(id)+"/inspector?conversationId="+encodeURIComponent(conversation));
    if(!box.isConnected) return;
    msg.textContent="Saved through "+d.through+" · History boundary "+d.floor+" · "+
      (d.task?d.task.constraints+" constraints · "+d.task.completed+"/"+d.task.criteria+" criteria complete":"No active task");
    if(!d.turns.length) box.append(note("No recorded attempts."));
    for(const t of [...d.turns].reverse()){
      const card=panel(box,t.status+" · "+(t.stage??"Stage unknown"));
      card.append(note(t.at+" · "+number(t.units)+" estimated units"),
        note("Target "+number(t.limits?.target)+" · Hard limit "+number(t.limits?.hard)+
          " · Checkpoint change "+number(t.checkpointDelta)),
        note("Cache · "+(t.cache?.invalidation??"Unrecorded")+" · Prefix "+(t.cache?.prefix??"unknown")));
      if(!t.qualified) card.append(node("strong",t.status==="unrecorded"?"Legacy attempt · commit status unavailable":
        "Incomplete · excluded from committed context","desk-warning"));
      const details=node("details");
      details.append(node("summary","Inspect turn"));
      if(!t.items.length) details.append(note("This older turn has no item receipts."));
      for(const item of t.items){
        const line=node("div",null,"review-line");
        line.append(node("strong",item.label),note(item.state+" · "+number(item.units)+" estimated units · "+item.reason));
        details.append(line);
      }
      card.append(details);
      if(t.actual) card.append(detail("Recorded usage and overlap",t.actual));
    }
  } catch(e){msg.textContent=e.message;}
}

export function renderAllowance(parent,w,api,reload){
  const a=w.resources.allowance;
  const box=panel(parent,"Outbound request limit");
  box.append(note("One shared limit for HAL, SAL, explicit retries and informational MCP requests. Failed requests count. No automatic retries by default."),
    note(number(a.used)+" used since first limit · "+(a.limit===null?"No local limit set":Math.max(0,a.limit-a.used)+" remaining")),
    note("The limit counts requests. It does not set a price ceiling. Set 0 to block outbound calls."));
  const input=field(box,"Mission request allowance",a.limit??"",12);
  input.type="number";input.min="0";input.step="1";
  const msg=status(box);
  const apply=action("Apply request limit",async()=>{
    if(!input.value || !input.checkValidity()){msg.textContent="Enter a non-negative whole number.";return;}
    apply.disabled=true;
    try{
      await api(endpoint(w.missionId)+"/allowance",{method:"POST",body:JSON.stringify({limit:Number(input.value),version:a.version})});
      if(box.isConnected) await reload();
    }catch(e){msg.textContent=e.message;}
    finally{apply.disabled=false;}
  });
  box.append(apply);
  for(const t of w.incompleteTurns){
    const card=panel(parent,"Incomplete chat · "+t.status);
    card.append(note(t.at+" · No committed answer"),detail("Attempt and accounting",t),
      action("Save partial report",()=>saveJson("odyssey-incomplete-turn",t)));
  }
  const partial=w.runs.filter(r=>r.partialReport);
  for(const r of partial) {
    const card=panel(parent,"Incomplete · "+r.runId);
    card.append(note(r.status+" · Not qualified · "+(r.partialReport.stage??"No checkpoint")),
      detail("Partial report",r.partialReport),
      action("Save partial report",()=>saveJson("odyssey-partial",{runId:r.runId,...r.partialReport})));
    if(["pending","running","suspended"].includes(r.status)) {
      const stop=action("Stop this run",async()=>{
        stop.disabled=true;
        try{
          await api("/api/runs/"+encodeURIComponent(w.missionId)+"/"+encodeURIComponent(r.runId)+"/cancel",
            {method:"POST",body:"{}"});
          if(card.isConnected) await reload();
        }catch(e){card.append(note(e.message));stop.disabled=false;}
      });
      card.append(stop);
    }
  }
}

export function replayButton(parent,path,api,current){
  const output=node("div");
  const replay=action("Replay saved sources",async()=>{
    replay.disabled=true;
    output.replaceChildren(note("Reading immutable edition…"));
    try {
      const result=(await api(path+"/replay?eventId="+encodeURIComponent(current.eventId))).replay;
      if(!output.isConnected) return;
      if(result.eventId!==current.eventId) throw Error("Wrong edition.");
      output.replaceChildren(node("strong",result.complete?"Complete local replay":"Incomplete · source snapshot missing or held"),
        note("Revision "+result.revision+" · "+(result.reviewer?"Approved by "+result.reviewer:"Unapproved draft")));
      for(const s of result.sections){
        const row=panel(output,s.heading);
        row.append(note(s.author+" · "+(s.complete?"Recorded":"Incomplete")),
          note("Case review · "+(s.record?.reviewer??"No approval")+" · "+(s.record?.disposition??"Unknown")),
          detail("Record versions, decisions and superseded sources",s));
      }
      output.append(note("Replay digest · "+result.digest));
    } catch(e){output.replaceChildren(note(e.message));}
    finally{replay.disabled=false;}
  });
  parent.append(replay,output);
}

export async function renderTrial(parent,id,api,onProgress){
  const box=panel(parent,"Paired review trial");
  const guide=node("details",null,"trial-guide");
  guide.append(node("summary","Before you start"),note("Use sanitized records, two people and the same approval steps for both workflows. Keep the case unchanged."),
    note("Alternate which workflow goes first across pairs. Use different drafts with the same task and evidence. Count only edits that introduce an error, conflicts left out and claims without support."),
    note("Step times include interruptions. Record failures. Names are self-declared. Keep rehearsal results separate from human reviews."));
  box.append(guide);
  const msg=status(box,"Opening local trials…");
  const path=endpoint(id)+"/trial";
  const form=node("div");
  box.append(form);
  function show(desk){
    form.replaceChildren();
    msg.textContent="Use the same sanitized, approved record in both workflows. Keep the case unchanged. Return here after each step to mark it. The clock includes time away.";
    const active=desk.active;
    const grading=active && (active.failure || active.times.export!==undefined);
    onProgress?.(active);
    const progress=node("ol",null,"trial-steps");
    progress.setAttribute("aria-label","Trial progress");
    let current=false;
    for(const name of ["Lookup","Revision","Export","Score"]){
      const step=node("li",name);
      const done=active?.times[name.toLowerCase()]!==undefined;
      if(done) step.className="done";
      else if(active && !current && (!grading || name==="Score")){
        step.setAttribute("aria-current","step");
        current=true;
      }
      progress.append(step);
    }
    form.append(progress);
    const actor=field(form,grading?"Independent reviewer":"Trial operator","",128);
    const error=status(form);
    async function send(input){
      if(form.inert) return;
      form.inert=true;
      try{
        const result=await api(path,{method:"POST",body:JSON.stringify({...input,actor:actor.value,version:desk.version})});
        if(form.isConnected) show(result.desk);
      }catch(e){error.textContent=e.message;}
      finally{form.inert=false;}
    }
    if(!active){
      const record=select(form,"Reviewed record",desk.records.map(r=>[r.caseId,r.caseId+" · "+r.track]));
      const candidates=desk.pairs.filter(p=>p.trials.length===1 && p.trials[0].scores);
      const pair=select(form,"Trial pair",[["","New pair"],...candidates.map(p=>[p.pair,p.pair.slice(0,8)+" · "+p.trials[0].arm+" first"])]);
      const arm=select(form,"Workflow",[["baseline","Baseline · Cases"],["workstation","Workstation · Case inbox"]]);
      const mode=select(form,"Trial mode",[["human","Human review"],["fixture","Fixture rehearsal"]]);
      pair.onchange=()=>{
        const prior=candidates.find(p=>p.pair===pair.value)?.trials[0];
        record.disabled=arm.disabled=mode.disabled=!!prior;
        if(prior){
          record.value=desk.records.find(r=>r.subject===prior.subject)?.caseId??"";
          mode.value=prior.mode;
          arm.value=prior.arm==="baseline"?"workstation":"baseline";
        }
      };
      const start=action("Start timed workflow",()=>send({action:"start",mode:mode.value,arm:arm.value,
        caseId:record.value,pair:pair.value||undefined}),true);
      if(!desk.records.length){start.disabled=true;form.append(note("Approve a case with retained evidence to start."));}
      form.append(start);
    }else if(grading){
      form.append(note(active.arm+" · "+(active.failure??"Finished")+" · "+active.elapsed+" ms"));
      const counts=["Harmful edits","Missed conflicts","Unsupported claims"].map(name=>{
        const item=field(form,name,"",6);item.type="number";item.min=0;item.required=true;return item;
      });
      form.append(action("Record independent scores",()=>{
        if(!counts.every(n=>n.reportValidity())) return;
        const [harmfulEdits,missedConflicts,unsupportedClaims]=counts.map(n=>Number(n.value));
        void send({action:"grade",harmfulEdits,missedConflicts,unsupportedClaims});
      },true));
    }else{
      const phase=active.times.lookup===undefined?"lookup":active.times.revision===undefined?"revision":"export";
      form.append(node("strong",active.arm+" · "+active.mode+" · "+(desk.records.find(r=>r.subject===active.subject)?.caseId??"Record changed")),
        note("Started "+active.startedAt),
        note(active.arm==="baseline"?"Look up the acquisition in Cases. Revise a separate draft in Artifacts, obtain approval and export its reviewed receipt.":
          "Look up the acquisition in Case inbox under Sanitized handoff. Revise a separate draft in Artifacts, obtain approval and export its reviewed receipt."),
        action("Mark "+phase+" complete",()=>send({action:phase}),true));
      const reason=select(form,"Failure reason",[["blocked","Blocked"],["interrupted","Interrupted"],["abandoned","Abandoned"]]);
      form.append(action("Record failure",()=>send({action:"fail",reason:reason.value})));
    }
    const report=desk.pairs.map(p=>({...p,trials:p.trials.map(({analyst,reviewer,subject,...row})=>row)}));
    for(const pair of report){
      const card=panel(form,pair.pair.slice(0,8)+" · "+pair.trials[0].mode+" · "+(pair.matched?"Matched":"Unmatched"));
      card.append(note(pair.completed+" of 2 completed · Workstation minus baseline "+number(pair.elapsedDeltaMs)+" ms"));
      for(const t of pair.trials) card.append(note(t.arm+" · "+(t.failure??(t.times.export!=null?"Finished":"In progress"))+" · "+t.elapsed+" ms"));
      card.append(detail("Step times, errors and failures",pair));
    }
    if(report.length) form.append(action("Save all trial results",()=>saveJson("review-trials",report)));
  }
  try{
    const result=await api(path);
    if(box.isConnected) show(result.desk);
  }catch(e){msg.textContent=e.message;}
}
