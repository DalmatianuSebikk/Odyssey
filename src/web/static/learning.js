import {node,note,action,field,select} from "./cases.js";

const fmt=n=>n==null?"—":n==="infinity"?"∞":typeof n==="number"?Number(n.toFixed(5)).toLocaleString("en-US",{maximumFractionDigits:5}):String(n);
const pct=n=>n==null?"—":fmt(n*100)+"%";
function panel(parent,title,copy){
  const box=node("section",null,"panel-box learn-card");
  box.append(node("h3",title));
  if(copy)box.append(note(copy));
  parent.append(box);
  return box;
}
function details(parent,label){
  const box=node("details");
  box.append(node("summary",label));parent.append(box);return box;
}
function stats(host,entries){
  const row=node("div",null,"learn-metrics");
  for(const [name,value] of entries){
    const cell=node("div");
    cell.append(node("small",name),node("strong",fmt(value)));row.append(cell);
  }
  host.append(row);
}
function table(host,label,columns,rows){
  if(!rows.length){host.append(note("No qualifying records yet."));return;}
  const wrap=node("div",null,"learn-table");
  wrap.tabIndex=0;
  wrap.setAttribute("role","region");wrap.setAttribute("aria-label",label);
  const grid=node("table"),head=node("tr");
  for(const title of columns){const th=node("th",title);th.scope="col";head.append(th);}
  const header=node("thead");header.append(head);
  const body=node("tbody");
  grid.append(header,body);
  let page=0;
  const previous=action("Previous",()=>{page--;draw();}),next=action("Next",()=>{page++;draw();});
  const position=note("");
  function draw(){
    const start=page*12;
    body.replaceChildren();
    for(const values of rows.slice(start,start+12)){
      const tr=node("tr");
      for(const value of values)tr.append(node("td",fmt(value)));
      body.append(tr);
    }
    previous.disabled=!page;
    next.disabled=start+12>=rows.length;
    position.textContent=(start+1)+"–"+Math.min(start+12,rows.length)+" of "+rows.length;
  }
  draw();
  wrap.append(grid);host.append(wrap);
  if(rows.length>12){
    const nav=node("div",null,"settings-actions");
    nav.append(previous,position,next);host.append(nav);
  }
}
function histogram(parent,label,list){
  const grid=node("div",null,"learn-plot");
  for(const [title,expected,actual,count] of list){
    const line=node("div",null,"learn-bar");
    line.append(node("span",title));
    const tracks=node("div");
    for(const [name,n] of [["Expected",expected],["Observed",actual]]){
      const bar=node("meter");bar.min=0;bar.max=1;bar.value=n??0;
      bar.setAttribute("aria-label",title+" "+name+" "+pct(n));
      tracks.append(bar);
    }
    line.append(tracks,node("span",pct(expected)+" / "+pct(actual)),node("small","n = "+count));
    grid.append(line);
  }
  parent.append(note(label),grid);
}
const post=(ctx,path,data)=>ctx.api(path,{method:"POST",body:JSON.stringify({...data,confirm:true})});
function proof(parent,ctx,data,topic){
  const missionId=ctx.focusMissionId;
  const box=details(parent,topic==="monthly"?"Inspect monthly calculation":"Inspect calculation");
  const pages=data.packets.filter(p=>p.topic===topic);
  const picker=pages.length>1?select(box,"Worksheet page",pages.map((_,i)=>[String(i),"Page "+(i+1)+" of "+pages.length])):null;
  const pre=node("pre"),reply=node("div",null,"learn-reply");
  reply.setAttribute("role","status");
  const packet=()=>pages[Number(picker?.value??0)];
  const display=()=>{
    pre.textContent=JSON.stringify(JSON.parse(packet().text),null,2);
    reply.replaceChildren();
  };
  if(picker)picker.onchange=display;
  display();
  const destination=ctx.hal?.mode==="provider"?ctx.hal.model+" · "+ctx.hal.provider:"local mock";
  const send=action("Ask HAL to explain",async()=>{
    if(!confirm("Start a separate chat with "+destination+" using this page of statistics? A configured provider can charge for this request. The answer will be saved."))return;
    send.disabled=true;
    if(picker)picker.disabled=true;
    reply.textContent="Requesting an explanation…";
    try{
      const answer=await post(ctx,"/api/chat/learning",{missionId,pin:packet().pin});
      reply.textContent="HAL · "+destination+"\n"+answer.answer+"\n\nRefresh Learning for updated usage before requesting another explanation.";
      reply.append(action("Refresh Learning",()=>ctx.onRefresh()));
    }catch(error){reply.textContent=error.message;send.disabled=false;}
    finally{if(picker)picker.disabled=false;}
  });
  send.disabled=data.frozen||!ctx.hal;
  if(data.frozen)box.append(note("This mission is in replay mode. Explanations and review actions are disabled."));
  box.append(note("Exact worksheet for "+destination+". Only this page and a fixed explanation request are included. No raw case text, identifiers, private notes or prior chat. A dash means unavailable. Partial pages cannot verify a whole data set."),pre,send,reply);
}
function calibration(host,ctx,d){
  const box=panel(host,"Calibration review",d.methods.review);
  const c=d.study.candidate;
  const last=d.history.at(-1);
  if(last?.dataset===d.dataset&&last.action==="reject")box.append(note("Candidate rejected. Original scores remain in effect. See Review history for the reason."));
  if(last?.action==="rollback")box.append(note("Comparison rolled back. Original scores are in effect."));
  if(d.stale)box.append(note("The reviewed data changed. The prior comparison is suspended and the original scores are in effect."));
  if(!c)box.append(note(d.distinctTargets+" distinct targets recorded. Waiting for enough distinct targets and a clean time split. No comparison is active."));
  else{
    const label=d.active?"Approved comparison":c.verdict==="regression"?"Regression · approval blocked":c.verdict==="improved"?"Improved on later targets":"No improvement";
    box.append(node("strong",label),note("A time split cannot establish independent verification. Temperature changes how far probabilities move from 50%. Values above one soften confidence. This comparison never updates the model or overwrites a forecast."));
    stats(box,[["Fit targets",c.fit],["Later targets",c.test],["Temperature",c.temperature]]);
    table(box,"Held-out comparison",["Later targets","Brier ↓","Log loss ↓","Accuracy"],[
      ["Original",c.before.brier,c.before.logLoss,pct(c.before.accuracy)],["Candidate",c.after.brier,c.after.logLoss,pct(c.after.accuracy)]]);
    const pairs=new Map(d.study.rows.map(r=>[r.id,r]));
    table(details(box,"Inspect later targets"),"Holdout rows",["Prediction","Original","Adjusted","Observed"],c.testIds.map((id,i)=>[id,pct(pairs.get(id)?.p),pct(c.adjusted[i]),pairs.get(id)?.y]));
  }
  if(!d.frozen&&(c||d.stale)){
    const controls=node("div",null,"learn-controls");
    const reviewer=field(controls,"Reviewer","",80),reason=field(controls,"Review reason","",500);
    const feedback=note("");feedback.setAttribute("role","status");
    function decision(value,label){
      controls.append(action(label,async()=>{
        if(!reviewer.value.trim()||!reason.value.trim()){feedback.textContent="Enter a reviewer and reason.";return;}
        if(!confirm(label+" for this mission? Only this dashboard comparison changes."))return;
        controls.inert=true;
        try{
          await post(ctx,"/api/cognition/learning",{missionId:ctx.focusMissionId,version:d.version,action:value,reviewer:reviewer.value,reason:reason.value});
          ctx.onRefresh();
        }catch(error){feedback.textContent=error.message;controls.inert=false;}
      },value==="approve"));
    }
    if(d.active||d.stale)decision("rollback","Restore original comparison");
    else{
      if(c.verdict==="improved")decision("approve","Approve comparison");
      decision("reject","Reject candidate");
    }
    box.append(controls,feedback);
  }
  if(d.history.length)table(details(box,"Review history · "+d.history.length),"Review history",["When","Action","Reviewer","Brier before","After","Reason"],
    [...d.history].reverse().map(e=>[e.when,e.action,e.reviewer,e.before,e.after,e.reason]));
  proof(box,ctx,d,"review");
}
function dashboard(host,ctx,d){
  const s=d.study,r=s.raw;
  const top=panel(host,"Forecast quality","Original operator forecasts · "+ctx.focusMissionId+" · Scored on refresh. Lower Brier and log loss are better.");
  stats(top,[["Scored",r.n],["Excluded",d.excluded.length],["Brier ↓",r.brier],["Log loss ↓",r.logLoss],["Accuracy",pct(r.accuracy)],["Calibration gap ↓",pct(s.gap)]]);
  top.append(note(d.distinctTargets+" distinct scored targets · "+d.corrections.scored+" reviewed changes scored · "+(d.reviewers.agrees+d.reviewers.differs)+" comparable HAL and SAL reviews · "+d.models.length+" model groups. No automatic training or model promotion."));
  if(!r.n)top.append(note("No eligible forecasts. Record a prediction before the result is known, then verify its outcome. Missing or disputed outcomes never count as negatives."));
  if(d.active)top.append(note("Reviewed comparison active · Brier on "+d.display.n+" later targets "+fmt(d.display.brier)+". Original scores above include every eligible prediction."));
  if(d.stale)top.append(note("Review paused because its source data changed. Open Calibration to inspect the difference."));
  const how=details(top,"How the numbers work");
  for(const topic of ["scores","classification","calibration"])how.append(note(d.methods[topic]));
  how.append(note("For example, a 70% prediction followed by a positive result has Brier loss (0.7 − 1)² = 0.09. A dash indicates missing data, not zero. Repeated predictions on one target are correlated."));
  proof(top,ctx,d,"scores");
  const nav=node("div",null,"learn-nav"),content=node("div",null,"learn-body");
  host.append(nav,content);
  const pages=[
    ["Performance",()=>{
      const errors=panel(content,"Classification errors",d.methods.classification);
      stats(errors,[["False positives",r.fp],["False negatives",r.fn],["FP rate",pct(r.fpr)],["FN rate",pct(r.fnr)],["Ties",r.ties],["Coverage",pct(r.coverage)]]);
      if(r.n)errors.append(note("True positives "+r.tp+" · True negatives "+r.tn));
      proof(errors,ctx,d,"classification");
      const history=panel(content,"Reliability over time",d.methods.calibration);
      if(r.n)histogram(history,"Forecast / observed · each row covers a probability interval",s.bins.map(b=>[pct(b.start)+"–"+pct(b.end),b.expected,b.actual,b.n]));
      history.append(note(d.methods.monthly));
      table(history,"Monthly trend",["Month","Scored","Accuracy","Brier","Log loss"],s.trend.map(t=>[t.period,t.n,pct(t.accuracy),t.brier,t.logLoss]));
      proof(history,ctx,d,"calibration");
      proof(history,ctx,d,"monthly");
      const sources=panel(content,"Score evidence","Each row links the unmodified forecast to its effective outcome. The earliest known outcome must follow the forecast.");
      table(sources,"Forecast evidence",["Prediction","Target","Probability","Observed","Brier","Log loss","Outcome ID"],s.rows.map(x=>[x.id,x.target,pct(x.p),x.y,x.brier,x.logLoss,x.outcome]));
      if(d.excluded.length)table(details(sources,"Excluded forecasts · "+d.excluded.length),"Exclusions",["Prediction","Reason"],d.excluded.map(x=>[x.id,x.reasons.join(", ").replaceAll("-"," ")]));
    }],
    ["Corrections",()=>{
      const c=d.corrections,v=d.reviewers;
      const changes=panel(content,"Correction quality",d.methods.corrections);
      stats(changes,[["Helpful",c.helpful],["Harmful",c.harmful],["Net change",c.net],["Operator labels",c.operatorDeclared],["Excluded",c.excluded]]);
      table(changes,"Correction evidence",["Decision","Outcome","Effect"],c.attribution.map(a=>[a.decisionId,a.outcomeId,a.effect]));
      proof(changes,ctx,d,"corrections");
      const reviews=panel(content,"HAL and SAL",d.methods.reviewers);
      stats(reviews,[["Agreed",v.agrees],["Differed",v.differs],["Disagreement",pct(v.rate)],["Unpaired",v.unpaired],["Wording changes",v.changed],["Post-draft reviews",v.post]]);
      table(reviews,"Review records",["Run","Review","Agreement","Post-draft","Edited"],d.comparisons.map(t=>[t.run,t.status,t.agreement,t.post,t.changed?"Yes":"—"]));
      proof(reviews,ctx,d,"reviewers");
    }],
    ["Models & sources",()=>{
      const models=panel(content,"Model reliability and token use",d.methods.models);
      table(models,"Model activity",["Model","Adapter","Role","Operations","HTTP completion","Mean input","Mean output","Input total","Uncached input","Output total","Reasoning total","Cache read","Cache write"],
        d.models.map(m=>[(m.model??"Unknown")+(m.mock?" · simulation":""),m.adapter,m.role,m.n,pct(m.rate),m.meanInput,m.meanOutput,m.input,m.uncached,m.output,m.reasoning,m.cacheRead,m.cacheWrite]));
      proof(models,ctx,d,"models");
      const sources=panel(content,"Integration participation",d.methods.integrations);
      table(sources,"Sources",["Integration","HAL","SAL","Chat","Allowed reads","Failed","Success","Omitted","Matched inclusions","Estimated units"],d.integrations.map(t=>[t.id,t.hal,t.sal,t.chat,t.reads,t.failed,pct(t.success),t.omitted,t.successfulRequestUnits,t.units]));
      if(d.utilities.length)table(sources,"Local utilities",["Tool","Role","Event","Count"],d.utilities.map(t=>[t.name,t.agent,t.outcome,t.total]));
      proof(sources,ctx,d,"integrations");
    }],
    ["Calibration",()=>calibration(content,ctx,d)]
  ];
  for(const [title,render] of pages){
    const button=action(title,()=>{
      content.replaceChildren();render();
      for(const child of nav.children)child.setAttribute("aria-pressed",String(child===button));
    });
    nav.append(button);
  }
  nav.firstElementChild.click();
}

export function mountLearning(parent,ctx,inspection){
  const host=node("div",null,"learning-report");
  parent.append(host);
  if(!ctx.focusMissionId){
    const intro=panel(host,"Forecast quality","Choose one mission to compare predictions, review corrections and inspect model usage. Different missions are never pooled.");
    const choice=select(intro,"Learning mission",[["","Choose a mission"],...inspection.missions.map(m=>[m.missionId,m.missionId])]);
    choice.onchange=()=>{if(choice.value)ctx.onFilterMission(choice.value);};
    return;
  }
  host.append(note("Reading mission records…"));
  ctx.api("/api/cognition/learning?mission="+encodeURIComponent(ctx.focusMissionId)).then(({report})=>{
    if(!host.isConnected)return;
    host.replaceChildren();
    if(report)dashboard(host,ctx,report);
    else host.append(note("This mission is unavailable."));
  }).catch(()=>host.replaceChildren(note("Learning data unavailable. Refresh the mission.")));
}
