import {node,note,action,checkbox,select,field} from "./cases.js";
import {summary} from "./caveman.js";

function send(api,scope,action,values={},signal){
  return api("/api/diagnostics",{method:"POST",body:JSON.stringify({...scope,action,...values}),signal});
}

export async function diagnosticSettings(parent,api){
  const box=node("section",null,"panel-box settings-card diagnostic-options");
  const status=note("Loading diagnostic preferences…");
  status.setAttribute("role","status");
  box.append(node("h3","Local diagnostics"),status);
  parent.append(box);
  try{
    const {preferences:p}=await send(api,{},"list");
    const inputs={};
    for(const [key,label] of Object.entries({compress:"Offer Caveman compression by default",stats:"Show compression statistics",
      original:"Open results on original output",sal:"Offer independent SAL review",motion:"Allow diagnostic motion"})){
      inputs[key]=checkbox(box,label,p[key]);
    }
    const retention=select(box,"Retain new receipts",[[0,"No history"],[1,"One day"],[7,"One week"],[30,"30 days"]],p.days);
    box.append(note("These preferences apply to this installation. Approval stays manual. Expired metadata is hidden until cleanup. Raw reports stay out of history. Open /diagnostics in chat to inspect or clear this scope."));
    const save=action("Save diagnostic preferences",async()=>{
      save.disabled=true;
      try{
        const preferences=Object.fromEntries(Object.entries(inputs).map(([k,input])=>[k,input.checked]));
        preferences.days=Number(retention.value);
        await send(api,{},"settings",{preferences,confirm:true});
        status.textContent="Diagnostic preferences saved.";
      }catch(e){status.textContent=e.message;}
      finally{save.disabled=false;}
    },true);
    box.append(save);
    status.textContent="Inspection stays on this device. SAL review requires separate confirmation.";
  }catch(e){status.textContent=e.message;}
}

export function diagnosticSuggestion(parent,text,open){
  const kind=/\[inspect:(health|providers|context|cognition|usage|integrity|storage|selftest)\]\s*$/.exec(text)?.[1];
  if(!kind)return;
  const card=node("section",null,"desk-card diagnostic-suggestion");
  card.append(node("strong","HAL suggests a local inspection · "+kind),
    note("Review the scope and decide whether to run it."),
    action("Review inspection",()=>open(kind),true),action("Dismiss",()=>card.remove()));
  parent.append(card);
}

function differences(original,review){
  if(original===review)return "No lines changed.";
  const before=original.split("\n"),after=review.split("\n");
  const diff=[];
  let i=0;
  for(const line of after){
    const count=/^\[(\d+) (?:passes|pass|lines) omitted\]$/.exec(line)?.[1];
    if(count&&line!==before[i]){
      diff.push(...before.slice(i,i+Number(count)).map(s=>"− "+s),"+ "+line);
      i+=Number(count);
    }else i++;
  }
  return diff.join("\n")||"No omitted rows.";
}

export function openDiagnostics(api,scope,selected,origin="operator",model,attach,previous){
  const dialog=node("dialog",null,"modal-dialog log-preview diagnostic-desk");
  dialog.setAttribute("aria-label","Local diagnostics");
  const header=node("div",null,"view-actions");
  const close=action("Close",()=>dialog.close());
  const title=node("h2","Local diagnostics");
  header.append(title,close);
  const scopeText=note("Mission "+scope.missionId+" · "+(scope.conversationId?"chat "+scope.conversationId:"mission summary"));
  const body=node("div");
  const status=node("p","Reading the diagnostic catalogue…");
  status.setAttribute("role","status");
  dialog.append(header,scopeText,status,body);
  document.body.append(dialog);
  dialog.showModal();
  const controller=new AbortController();
  const request=(name,data,signal=controller.signal)=>send(api,scope,name,data,signal);
  let snapshot,operation,pending,busy=false;
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.onclose=()=>{
    controller.abort();
    operation?.abort();
    if(pending)void send(api,scope,"reject",{id:pending}).catch(()=>{});
    dialog.remove();
  };
  function lock(value){
    busy=value;
    close.disabled=busy;
  }
  function failed(e){
    if(!dialog.open)return;
    lock(false);
    status.textContent=e.message;
    body.replaceChildren(action("Reload diagnostics",()=>load()));
  }
  async function load(kind,source){
    try{
      snapshot=await request("list");
      if(!dialog.open)return;
      const {preferences:p,history,catalogue,cached}=snapshot;
      dialog.classList.toggle("no-motion",!p.motion);
      if(previous){
        const result=previous;
        previous=null;
        const permission=await request("reopen",{ticket:result.ticket});
        if(dialog.open)show({...result,...permission});
        return;
      }
      if(kind)return propose(kind,source,p.compress);
      status.textContent="Local only · no provider calls during inspection or maintenance.";
      body.replaceChildren();
      const grid=node("div",null,"diagnostic-grid");
      for(const [key,[name,description]] of Object.entries(catalogue)){
        const button=action("",()=>propose(key,"operator",p.compress));
        button.className="diagnostic-tile";
        button.setAttribute("aria-label",name);
        button.append(node("strong",name),node("small",description));
        if(["context","integrity"].includes(key)&&!scope.conversationId){
          button.disabled=true;
          button.append(node("small","Select a saved chat first."));
        }
        grid.append(button);
      }
      body.append(grid);
      if(cached){
        const details=node("details");
        details.append(node("summary","Last refresh · "+new Date(cached.time).toLocaleTimeString()),node("pre",cached.text));
        body.append(details);
      }
      body.append(node("h3","Diagnostic history"),note(history.length+" retained · "+snapshot.expired+" expired · metadata only"));
      const filter=node("input");
      filter.type="search";
      filter.placeholder="Filter history…";
      filter.setAttribute("aria-label","Filter diagnostic history");
      const rows=node("div",null,"diagnostic-history");
      filter.oninput=()=>{
        rows.replaceChildren();
        for(const h of history){
          const name=catalogue[h.kind]?.[0]??"Local inspection";
          const line=[name,h.source.toUpperCase(),new Date(h.completed).toLocaleString(),h.duration+" ms",
            h.status,h.compression,h.method,h.before+" → "+h.after+" est. units",
            h.hal?"HAL attachment submitted":"",h.sal?"SAL reviewed":""].filter(Boolean).join(" · ");
          if(line.toLowerCase().includes(filter.value.toLowerCase()))rows.append(note(line));
        }
        if(!rows.childElementCount)rows.append(note("No matching receipts."));
      };
      filter.oninput();
      body.append(filter,rows);
    }catch(e){failed(e);}
  }

  async function propose(kind,source,compress){
    body.replaceChildren();
    status.textContent="Checking scope and local availability…";
    try{
      if(pending)await request("reject",{id:pending});
      const p=await request("preview",{kind,source,compress});
      if(!dialog.open){void send(api,scope,"reject",{id:p.id}).catch(()=>{});return;}
      pending=p.id;
      const [name,description]=snapshot.catalogue[kind];
      status.textContent=(source==="operator"?"Operator":source.toUpperCase()+" recommendation")+" · awaiting approval";
      const card=node("section",null,"desk-card");
      card.append(node("h3",name),note(description),
        note("Low local workload · no provider requests · only this application scope."),
        note(p.persistent?"Permanent removal · "+p.count+" records or references. Conversations, usage and active previews remain.":
          kind==="refresh"?"Replaces "+p.count+" derived snapshots. Original records remain unchanged.":"Read-only inspection."),
        note(p.retain&&kind!=="forget"?"Keep a metadata receipt for "+p.retain+" days.":"No new receipt retained."));
      const opt=checkbox(card,"Compress eligible output with Caveman",compress);
      opt.onchange=()=>propose(kind,source,opt.checked);
      if(compress)card.append(note(p.digest?"Local caveman-mcp · SHA-256 "+p.digest+
        " · Runs with your local permissions. Approve only a trusted binary.":"Caveman unavailable. Original output will be retained."));
      const controls=node("div",null,"view-actions");
      const approve=action("Approve",()=>run(p),true);
      controls.append(approve,action("Reject",async()=>{
        body.replaceChildren();
        pending=null;
        try{await request("reject",{id:p.id});await load();}catch(e){failed(e);}
      }));
      card.append(controls);
      body.append(card);
      opt.focus();
    }catch(e){failed(e);}
  }

  async function run(p){
    if(busy||pending!==p.id)return;
    lock(true);
    pending=null;
    operation=new AbortController();
    const start=performance.now();
    const elapsed=()=>Math.round(performance.now()-start)+" ms";
    let phase="Running "+snapshot.catalogue[p.kind][0];
    const update=()=>status.textContent=phase+" · "+elapsed();
    // Fast local reads finish without polling. Only query a slow compression.
    const progress=p.digest?setTimeout(async()=>{
      try{phase=(await request("progress",{id:p.id})).phase;}catch{/* The completed response owns final status. */}
    },400):null;
    update();
    const timer=setInterval(update,250);
    body.replaceChildren();
    const cancel=action("Cancel",()=>operation.abort());
    if(p.digest&&!p.persistent&&p.kind!=="refresh")body.append(cancel);
    try{
      const data=await request("approve",{id:p.id,confirm:true},operation.signal);
      if(dialog.open)show(data);
    }catch(e){
      if(operation.signal.aborted){
        status.textContent="Inspection cancelled. Check history for any completed result.";
        body.replaceChildren(action("Back to diagnostics",()=>load()));
      }else failed(e);
    }finally{
      clearInterval(timer);
      clearTimeout(progress);
      lock(false);
    }
  }

  function show(data){
    const {review,original,receipt:r,ticket,compression}=data;
    const {preferences:p,catalogue}=snapshot;
    status.textContent=catalogue[r.kind][0]+" complete";
    body.replaceChildren();
    const state=({verified:"Integrity verified",unavailable:"Caveman unavailable · original retained",
      failed:"Compression verification failed · original retained",off:"Compression off · original retained"})[compression];
    body.append(note(state+" · "+r.duration+" ms"));
    if(p.stats)body.append(note(r.bytes+" → "+r.compactBytes+" UTF-8 bytes · "+r.before+" → "+r.after+" estimated input units · "+summary(review)));
    const controls=node("div",null,"view-actions");
    const search=node("input");
    search.type="search";search.placeholder="Filter output…";
    search.setAttribute("aria-label","Filter diagnostic output");
    const output=node("pre");output.tabIndex=0;
    let mode=p.original?"Original":"Reviewed";
    const render=()=>{
      const text=mode==="Differences"?differences(original,review.text):mode==="Original"?original:review.text;
      output.replaceChildren();
      for(const line of text.split("\n")){
        if(!line.toLowerCase().includes(search.value.toLowerCase()))continue;
        output.append(node("span",line+"\n",/\b(error|fail(?:ed)?|warn(?:ing)?)\b/i.test(line)?"diagnostic-alert":""));
      }
      for(const b of controls.querySelectorAll("button[data-mode]"))b.setAttribute("aria-pressed",String(b.dataset.mode===mode));
    };
    for(const label of ["Original","Reviewed","Differences"]){
      const b=action(label,()=>{mode=label;render();});
      b.dataset.mode=label;
      controls.append(b);
    }
    const feedback=note("");
    controls.append(action("Copy visible",async()=>{
      try{await navigator.clipboard.writeText(output.textContent);feedback.textContent="Copied.";}
      catch{feedback.textContent="Select the text to copy manually.";}
    }));
    search.oninput=render;
    render();
    body.append(controls,search,output,feedback);
    const tools=node("div",null,"view-actions");
    const viewReviewed=()=>{
      if(mode==="Reviewed"&&!search.value)return true;
      mode="Reviewed";search.value="";render();
      feedback.textContent="Review the full projection above. Select the action again to confirm.";
      return false;
    };
    body.append(note("Only the full Reviewed view is shared. Approval expires in ten minutes. HAL replies may quote this result and are saved."));
    if(attach&&data.hal!==false)tools.append(action("Share with HAL",()=>{
      if(!viewReviewed())return;
      if(attach({ticket,original,review,diagnostic:data}))dialog.close();
      else feedback.textContent="Check model and chat scope or remove other attachments first.";
    },true));
    tools.append(action("Back to diagnostics",()=>load()));
    body.append(tools,note(data.hal===false?"Already submitted to HAL.":"HAL · "+(model||"active model")+" · attachment only. Send your question separately."));
    if(!data.sal){
      body.append(note("SAL review is available once per result in a saved chat with an enabled, configured reviewer."));
      return;
    }
    const sal=node("section",null,"desk-card diagnostic-sal");
    sal.append(node("h3","Independent SAL review"),note("Sends the claim and reviewed output only to "+snapshot.salModel+". This is a separate model request and may incur costs."));
    const claim=field(sal,"Claim to verify","",2000);
    const reviewButton=action("Send selected result to SAL",async()=>{
      if(!claim.value.trim()){claim.focus();return;}
      if(!viewReviewed()||!confirm("Send the claim and reviewed output to SAL now? This may incur provider charges."))return;
      lock(true);
      for(const b of body.querySelectorAll("button,input,textarea"))b.disabled=true;
      const pendingReview=new AbortController();
      const stop=action("Cancel SAL review",()=>pendingReview.abort());
      sal.append(stop);
      try{
        const {result}=await request("sal",{ticket,claim:claim.value,confirm:true},pendingReview.signal);
        sal.append(node("strong",result.classification),node("p",result.message),
          note("Estimated input "+result.estimatedInputUnits+" · reported input "+(result.tokens.input??"unknown")+" · output "+(result.tokens.output??"unknown")));
        if(result.suggestion)sal.append(action("Review SAL suggestion · "+catalogue[result.suggestion][0],
          ()=>propose(result.suggestion,"sal",p.compress)));
      }catch(e){sal.append(note(pendingReview.signal.aborted?"SAL review cancelled.":e.message));}
      finally{
        lock(false);
        stop.remove();
        for(const b of body.querySelectorAll("button,input,textarea"))b.disabled=false;
        claim.readOnly=true;
        reviewButton.remove();
      }
    });
    sal.append(reviewButton);
    body.append(sal);
  }
  void load(selected,origin);
}
