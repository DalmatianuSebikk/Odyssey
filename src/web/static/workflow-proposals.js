import {node,note,action,select,field,checkbox} from "./cases.js";
const endpoint="/api/workflow-proposals";
const labels={prepare:"Prepare mission only",chat:"Start chat investigation",fixture:"Run approved fixture assessment","lab-fixture":"Start synthetic fixture laboratory","lab-python":"Start isolated Python laboratory","lab-web":"Start owned web laboratory"};

/** Drafts are visible only after their originating HAL turn commits. Approval is explicit. */
export function watchWorkflowProposals(api,{scope,active,busy,setBusy,openResult}){
  const region=node("section",null,"panel-box tool-inbox workflow-proposal-inbox");
  region.setAttribute("aria-label","HAL workflow approval");region.setAttribute("aria-live","polite");region.hidden=true;
  document.body.append(region);
  let previous="",polling=false,applying=false;const dismissed=new Set();
  async function refresh(){
    if(polling||applying||document.hidden)return;
    if(!active()||busy()){region.hidden=true;return;}
    const origin=scope();if(!origin)return;
    polling=true;
    try{
      const {proposals,missions}=await api(endpoint+"?mission="+encodeURIComponent(origin));
      if(origin!==scope()||!active()||busy())return;
      const proposal=proposals.find(p=>p.state==="pending")??proposals.find(p=>p.state==="approved")??proposals.find(p=>(p.state==="failed"||p.state==="completed")&&!dismissed.has(p.id));
      if(!proposal){region.hidden=true;region.replaceChildren();previous="";return;}
      if(previous===proposal.id+proposal.state){region.hidden=false;return;}
      previous=proposal.id+proposal.state;
      const plan=proposal.plan;
      region.replaceChildren(node("strong","HAL workflow proposal"),node("h4",labels[plan.workflow]??plan.workflow),note(`${plan.missionMode} mission · ${plan.missionId??"Select below"}`),note("Proposing HAL route · "+proposal.destination),node("p",plan.title),node("p",plan.objective));
      if(plan.family)region.append(note("Mission family · "+plan.family));
      if(plan.skills.length)region.append(note("Reviewed skills and knowledge · "+plan.skills.map(p=>p.id).join(", ")));
      if(plan.tools.length)region.append(note("Approved kickoff only · "+plan.tools.join(", ")));
      if(plan.workflow==="chat")region.append(note("The selected HAL route receives the approved objective and selected reviewed public method references."));
      if(proposal.state==="approved"){region.append(note("Approved workflow is running…"));region.hidden=false;return;}
      if(proposal.state==="failed"||proposal.state==="completed"){
        region.append(note(proposal.error??"Approved workflow has started or completed."));
        if(proposal.result&&missions.some(m=>m.id===proposal.result.missionId))region.append(action(proposal.state==="failed"?"Open partial result":"Open workflow",()=>{dismissed.add(proposal.id);openResult(proposal.result);}));
        region.append(action("Dismiss",()=>{dismissed.add(proposal.id);region.hidden=true;previous="";}));region.hidden=false;return;
      }
      let target,fixture,operator,localModel;
      if(plan.missionMode==="switch"&&!plan.missionId)target=select(region,"Select destination mission",[["","Choose mission"],...missions.filter(m=>plan.workflow==="prepare"||m.id!=="general").map(m=>[m.id,m.title+" · "+m.id])]);
      if(plan.workflow==="fixture"){
        region.append(note("Domain · "+plan.domainId+(plan.questionId?" · "+plan.questionId:"")));
        fixture=field(region,"Relative approved fixture directory",plan.fixtureDir??"",200);
      }
      if(plan.workflow.startsWith("lab-")){
        operator=field(region,"Operator identity","",120);localModel=field(region,"Installed local model (optional; blank uses laboratory mock)","",120);
      }
      const feedback=node("p","","settings-message");feedback.setAttribute("role","status");region.append(feedback);
      const buttons=node("div",null,"settings-actions");
      const declineBtn=action("Decline",()=>decide(false));
      const approveBtn=action(plan.workflow==="prepare"?"Approve mission":"Approve and start",()=>decide(true),true);
      const cancelBtn=action("Cancel",()=>{activeAbort?.abort();});
      cancelBtn.hidden=true;
      buttons.append(declineBtn,approveBtn,cancelBtn);
      region.append(buttons);region.hidden=false;
      let activeAbort=null;
      async function decide(approve){
        if(applying||scope()!==origin||busy())return;
        if(approve&&((target&&!target.value)||(fixture&&!fixture.value.trim())||(operator&&!operator.value.trim()))){feedback.textContent="Complete the required scope and approval fields.";return;}
        applying=true;setBusy(true);
        declineBtn.disabled=true;approveBtn.disabled=true;
        if(target)target.disabled=true;
        if(fixture)fixture.disabled=true;
        if(operator)operator.disabled=true;
        if(localModel)localModel.disabled=true;
        activeAbort=new AbortController();
        cancelBtn.hidden=false;cancelBtn.disabled=false;
        const startedAt=Date.now();
        const baseMsg=approve?"Applying the approved workflow…":"Declining…";
        feedback.textContent=baseMsg;
        const tick=setInterval(()=>{feedback.textContent=`${baseMsg} (${Math.floor((Date.now()-startedAt)/1000)}s)`;},1000);
        let handedOff=null;
        try{
          const response=await api(endpoint,{
            method:"POST",
            signal:activeAbort.signal,
            body:JSON.stringify({
              id:proposal.id,
              digest:proposal.digest,
              originMission:origin,
              approve,
              confirm:true,
              ...(approve&&plan.workflow==="chat"?{streamInUi:true}:{}),
              ...(target?{targetMissionId:target.value}:{}),
              ...(fixture?{fixtureDir:fixture.value.trim()}:{}),
              ...(operator?{operator:operator.value.trim()}:{}),
              ...(localModel&&localModel.value.trim()?{localModel:localModel.value.trim()}:{}),
            }),
          });
          previous="";region.hidden=true;region.replaceChildren();
          if(approve&&(response.result||response.streamKickoff)){
            dismissed.add(proposal.id);
            handedOff={result:response.result,streamKickoff:response.streamKickoff};
          }
        }catch(error){
          const aborted=error&&error.name==="AbortError";
          feedback.textContent=aborted?"Cancellation requested; refreshing workflow status…":(error.message||"Workflow could not complete. Review the current proposal.");
          previous="";
          if(aborted)setTimeout(()=>void refresh(),200);
        }finally{
          clearInterval(tick);
          activeAbort=null;
          cancelBtn.hidden=true;
          declineBtn.disabled=false;approveBtn.disabled=false;
          if(target)target.disabled=false;
          if(fixture)fixture.disabled=false;
          if(operator)operator.disabled=false;
          if(localModel)localModel.disabled=false;
          applying=false;setBusy(false);
        }
        if(handedOff){
          await openResult(handedOff.result,handedOff.streamKickoff);
        }
      }
    }catch{region.hidden=true;previous="";}
    finally{polling=false;}
  }
  setInterval(refresh,1250);
}
