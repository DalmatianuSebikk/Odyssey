import {hashCanonicalValue} from "../contracts/index.ts";
import type {ArtifactEdition} from "../contracts/work-products.ts";
import {projectMission} from "./mission-state.ts";
import {projectCases} from "./cases.ts";
import type {MissionSnapshot} from "./mission-dependencies.ts";
import {requireWork} from "./finding-focus.ts";

export function inbox(source:MissionSnapshot,at:string){
  const results=projectMission(source,Date.parse(at)).results;
  const rows=projectCases(source).map(row=>{
    const {head,status,history}=row;
    const {track,classification,owner,reviewer,due,evidence,missing,resultId}=head.data;
    const result=results.find(r=>r.resultId===resultId);
    const held=row.hold || !!result?.withheld;
    const pending=!["approved","closed"].includes(status) || held;
    // Explicit allowlist. Actor names, case IDs, paths, prompts, gap labels
    // and operator-entered fields stay out of the transferable view.
    const packet={
      schema:"odyssey.handoff.v1",revision:head.revision,track,classification,status,held,
      ...(head.data.finding ? { findingStage:head.data.finding.stage } : {}),
      version:head.eventId,due:due??null,missing:missing?.length??0,
      evidence:evidence.map(e=>({hash:e.contentHash,
        support:result?.supporting.filter(c=>c.evidenceId===e.evidenceId && c.contentHash===e.contentHash && result.runId===e.runId).length??0,
        contrary:result?.contradicting.filter(c=>c.evidenceId===e.evidenceId && c.contentHash===e.contentHash && result.runId===e.runId).length??0})),
      checks:row.gaps.map(g=>g.current),disposition:head.disposition,
      history:history.map(e=>({action:e.action,revision:e.revision,at:e.recordedAt})),
      next:held?"Resolve evidence holds":status==="approved"?"Owner acknowledgement":status==="closed"?"Complete":"Review revision",
    };
    return {caseId:head.caseId,owner,reviewer:reviewer??null,due:due??null,
      overdue:pending && !!due && due<at.slice(0,10),held,pending,missing:packet.missing+row.gaps.length,packet};
  });
  rows.sort((a,b)=>Number(b.overdue)-Number(a.overdue)||Number(b.pending)-Number(a.pending)||
    (a.due??"9999").localeCompare(b.due??"9999"));
  return {missionId:source.mission.missionId,snapshotId:source.snapshotId,rows};
}

// Replay uses immutable edition bytes only. Older editions without embedded
// acquisition snapshots must never be silently enriched from present records.
export function replay(events:ArtifactEdition[],eventId:unknown) {
  const edition=events.find(e=>e.eventId===eventId);
  requireWork(edition,"No such edition in this mission.");
  const sections=edition.sections.map(s=>{
    const record=s.source?.record??null;
    const citations=s.source?.citations??[];
    const complete=!s.source || !!record && !s.source.blocked &&
      (!s.source.caseId || !!record.decisionId && record.disposition==="retain") &&
      citations.every(c=>record.acquisitions.some(a=>a.id===c.evidenceId && a.hash===c.contentHash && a.runId===s.source!.runId));
    return {id:s.id,heading:s.heading,author:s.author,sourceVersion:s.source?.version??null,
      citations,record,complete,task:s.binding,answer:s.message};
  });
  return {eventId,revision:edition.revision,previous:edition.previous,reviewer:edition.archive?edition.actor:null,
    sections,complete:sections.every(s=>s.complete),mode:"local replay",
    digest:hashCanonicalValue(sections)};
}
