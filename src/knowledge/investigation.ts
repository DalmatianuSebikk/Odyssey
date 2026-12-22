import { hashCanonicalValue, sha256Digest, type EvidenceRecord } from "../contracts/index.ts";
import { modes, type CheckReceipt, type InvestigationEvent, type InvestigationMode } from "../contracts/investigation.ts";
import { CaseError, type CaseEvent, type CaseReference } from "../contracts/professional.ts";
import { evidenceNeed } from "../ae35/evidence-selection.ts";
import { checkedFact } from "./inline-decision.ts";
import type { MissionSnapshot } from "./mission-dependencies.ts";

function requireCheck(ok:unknown,message:string):asserts ok {
  if (!ok) throw new CaseError(message);
}
function text(value:unknown,limit:number) {
  requireCheck(typeof value==="string" && value.trim() && value.length<=limit && !/[\x00-\x1f]/.test(value),"Invalid review text.");
  return value.trim();
}

export function investigationState(events:readonly InvestigationEvent[],heads:readonly CaseEvent[]) {
  // A change of question cannot discharge a different obligation.
  const latest=new Map<string,InvestigationEvent & CheckReceipt>();
  for (const row of events) if (row.action==="check")
    latest.set(JSON.stringify([row.caseId,row.property,row.operation]),row);
  const checks=Array.from(latest.values(),row=>{
    const head=heads.find(h=>h.caseId===row.caseId);
    const stale=!head || row.references.some(old=>!head.data.evidence.some(ref=>
      ref.evidenceId===old.evidenceId && ref.contentHash===old.contentHash && ref.runId===old.runId));
    return {...row,current:stale ? "stale" as const : row.status};
  });
  return {mode:events.at(-1)?.mode??"laboratory",events,checks,
    pending:checks.filter(c=>c.current!=="supported").length,
    reads:checks.length ? events.reduce((n,e)=>n+(e.action==="check"?e.reads:0),0) : 0};
}

export function reviewEvent(source:MissionSnapshot,input:Record<string,unknown>,at:string,
  row:{head:CaseEvent;stale:boolean}|undefined,fetch:(id:string)=>EvidenceRecord|null):InvestigationEvent {
  const prior=source.investigations.at(-1);
  const header={missionId:source.mission.missionId,previous:prior?.eventId??null,
    recordedAt:at,snapshotId:source.snapshotId,policy:"local-case-v1" as const};
  const mode=prior?.mode??"laboratory";
  if (input.action==="mode") {
    requireCheck(Object.keys(input).length===3 && modes.includes(input.mode as InvestigationMode),"Choose a review mode.");
    const body={...header,mode:input.mode as InvestigationMode,action:"mode" as const,status:"selected" as const};
    return {...body,eventId:hashCanonicalValue(body)};
  }
  requireCheck(mode!=="replay","Frozen replay only displays recorded decisions.");
  requireCheck(row && row.head.caseId===input.caseId && !row.stale,"Select a current case revision.");
  const {caseId,revision,data}=row.head;
  const {expected,permission,operation="equals",remaining=1,compare=false}=input;
  const allowed=["action","caseId","snapshotId","primary","supplement","property","expected","operation","permission","actor","reason","remaining","compare"];
  requireCheck(input.action==="check" && Object.keys(input).every(k=>allowed.includes(k)) &&
    (operation==="equals" || operation==="sum") && (remaining===0 || remaining===1) && typeof compare==="boolean" &&
    (permission==="ask" || permission==="allow" || permission==="deny"),"Invalid read or calculation contract.");
  requireCheck(Number.isSafeInteger(expected) || (operation==="equals" &&
    (typeof expected==="boolean" || (typeof expected==="string" && expected.length<=512))),"Use a scalar expectation.");
  const property=text(input.property,128),actor=text(input.actor,128),reason=text(input.reason,512);
  const ref=(key:unknown)=>{
    const matches=data.evidence.filter(e=>e.evidenceId===key);
    requireCheck(matches.length===1,"Select one unambiguous acquisition belonging to this case.");
    return matches[0]!;
  };
  const last=source.investigations.findLast(e=>e.action==="check" && e.caseId===caseId &&
    e.property===property && e.operation===operation);
  const primary=ref(input.primary);
  const other=input.supplement==null ? null : ref(input.supplement);
  requireCheck(primary.evidenceId!==other?.evidenceId && primary.contentHash!==other?.contentHash,"Duplicate record.");
  if (last?.action==="check" && last.revision===revision && last.compare) {
    requireCheck(compare && last.references[0]?.evidenceId===primary.evidenceId &&
      (last.offered===null || last.offered===other?.evidenceId),"Resolve the original comparison or revise the case first.");
  }
  const references:CaseReference[]=[];
  const read=(r:CaseReference)=>{
    const item=fetch(r.evidenceId);
    requireCheck(item && item.missionId===header.missionId && item.evidenceId===r.evidenceId &&
      item.contentHash===r.contentHash && sha256Digest(item.rawContent)===r.contentHash,"Record integrity check failed.");
    references.push(r);
    return checkedFact(item.rawContent,property,operation);
  };
  const first=read(primary);
  const need=evidenceNeed(property,first!==undefined && !compare,first===undefined || compare,!!other);
  let status:CheckReceipt["status"];
  if (need==="complete") status=first===expected?"supported":"contradicted";
  else if (!other) status="missing";
  else if (permission==="deny") status="denied";
  else if (!remaining) status="exhausted";
  else if (permission==="ask") status="requested";
  else {
    const second=read(other);
    status=second===undefined || (compare && first===undefined) ? "missing" :
      first!==undefined && first!==second ? "conflict" : second===expected ? "supported" : "contradicted";
  }
  const receipt:CheckReceipt={action:"check",status,caseId,revision,property,operation,compare,
    actor,reason,references,offered:other?.evidenceId??null,reads:references.length-1,expectedHash:hashCanonicalValue(expected)};
  const body={...header,mode,...receipt};
  return {...body,eventId:hashCanonicalValue(body)};
}
