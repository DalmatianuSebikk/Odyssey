import {randomUUID} from "node:crypto";
import {hashCanonicalValue} from "../contracts/index.ts";
import type {Trial,TrialEvent} from "../contracts/review-trial.ts";
import {requireWork} from "./finding-focus.ts";
import {inbox} from "./review-desk.ts";

type Desk=ReturnType<typeof inbox>;
const metrics=["harmfulEdits","missedConflicts","unsupportedClaims"] as const;
const subject=(row:Desk["rows"][number])=>hashCanonicalValue(row.packet);
function eligible(row:Desk["rows"][number]) {
  return !row.held && ["approved","closed"].includes(row.packet.status) && row.packet.disposition==="retain";
}

export function trialDesk(events:TrialEvent[],desk:Desk) {
  const latest=new Map<string,Trial>();
  for(const event of events) latest.set(event.trial.pair+":"+event.trial.arm,event.trial);
  const trials=[...latest.values()];
  const pairs=[...new Set(trials.map(t=>t.pair))].map(pair=>{
    const rows=trials.filter(t=>t.pair===pair);
    const matched=rows.length===2 && rows.every(t=>t.scores!==null && t.failure!=="record changed");
    const a=rows.find(t=>t.arm==="baseline"),b=rows.find(t=>t.arm==="workstation");
    const completed=rows.filter(t=>t.times.export!==undefined).length;
    return {pair,matched,completed,trials:rows,
      elapsedDeltaMs:matched && completed===2 ? b!.elapsed-a!.elapsed : null,
      errorsDelta:matched ? Object.fromEntries(metrics.map(k=>[k,b!.scores![k]-a!.scores![k]])):null};
  });
  return {version:events.at(-1)?.eventId??null,pairs,active:trials.find(t=>!t.scores)??null,
    records:desk.rows.filter(eligible).map(row=>({caseId:row.caseId,subject:subject(row),track:row.packet.track}))};
}

export function nextTrial(desk:Desk,events:TrialEvent[],at:string,input:Record<string,unknown>):TrialEvent {
  const {active,pairs,version}=trialDesk(events,desk);
  const {actor,action}=input;
  requireWork(version===input.version,"Refresh trial progress first.");
  requireWork(typeof actor==="string" && actor.trim() && actor.length<=128,"Record the operator or reviewer name.");
  const who=hashCanonicalValue([desk.missionId,actor.normalize("NFKC").trim().toLowerCase()]);
  let trial:Trial;
  if(action==="start"){
    const {arm,mode="human"}=input;
    const row=desk.rows.find(r=>r.caseId===input.caseId);
    requireWork(!active && row && eligible(row) && (mode==="human" || mode==="fixture") &&
      (arm==="baseline" || arm==="workstation"),"Choose an approved case and finish the active trial first.");
    const first=pairs.find(p=>p.pair===input.pair);
    if(input.pair!==undefined) requireWork(first && first.trials.length===1 && first.trials[0]!.arm!==arm &&
      first.trials[0]!.analyst===who && first.trials[0]!.subject===subject(row) && first.trials[0]!.mode===mode,
      "Use the same operator, case version and mode with the other workflow.");
    trial={arm,mode,pair:first?.pair??randomUUID(),subject:subject(row),startedAt:at,times:{},elapsed:0,
      analyst:who,reviewer:null,scores:null,failure:null};
  }else{
    requireWork(active,"No trial in progress.");
    trial=structuredClone(active);
    const finished=!!trial.failure || trial.times.export!==undefined;
    if(action==="grade"){
      const other=pairs.find(p=>p.pair===trial.pair)?.trials[0]?.reviewer;
      requireWork(finished && who!==trial.analyst && (!other || other===who),"Use the same independent reviewer for both finished trials.");
      requireWork(metrics.every(k=>Number.isSafeInteger(input[k]) && Number(input[k])>=0 && Number(input[k])<=100000),
        "Enter non-negative whole error counts.");
      trial.reviewer=who;
      trial.scores={harmfulEdits:Number(input.harmfulEdits),missedConflicts:Number(input.missedConflicts),
        unsupportedClaims:Number(input.unsupportedClaims)};
    }else{
      requireWork(!finished && who===trial.analyst,"Only the active operator may record progress.");
      const elapsed=Date.parse(at)-Date.parse(trial.startedAt);
      requireWork(elapsed>=trial.elapsed,"The clock moved backwards.");
      if(!desk.rows.some(r=>subject(r)===trial.subject && eligible(r))) trial.failure="record changed";
      else if(action==="fail"){
        const {reason}=input;
        requireWork(reason==="blocked" || reason==="abandoned" || reason==="interrupted","Choose a failure reason.");
        trial.failure=reason;
      }else{
        const expected=trial.times.lookup===undefined?"lookup":trial.times.revision===undefined?"revision":"export";
        requireWork(action===expected,"Finish each step in order.");
        trial.times[expected]=elapsed-trial.elapsed;
      }
      trial.elapsed=elapsed;
    }
  }
  const body={missionId:desk.missionId,previous:version,at,trial};
  return {...body,eventId:hashCanonicalValue(body)};
}
