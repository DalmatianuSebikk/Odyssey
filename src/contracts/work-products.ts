import type { EvidenceCitation } from "./types.ts";

export type FindingRef = { runId:string; resultId:string; caseId:string|null };
export type FindingPin = FindingRef & {
  snapshotId:string; digest:string; approved:true; revision:number|null;
};
export function validRef(v:unknown):v is FindingRef {
  if (!v || typeof v!=="object") return false;
  const {runId,resultId,caseId}=v as FindingRef;
  return [runId,resultId].every(s=>typeof s==="string" && s.length>0 && s.length<=256) &&
    (caseId===null || typeof caseId==="string" && caseId.length>0 && caseId.length<=80);
}
export function validPin(v:unknown):v is FindingPin {
  if (!validRef(v) || Object.keys(v).length!==7) return false;
  const p=v as FindingPin;
  return p.approved===true && (p.revision===null || Number.isSafeInteger(p.revision)) &&
    [p.snapshotId,p.digest].every(x=>typeof x==="string" && /^sha256:[0-9a-f]{64}$/.test(x));
}

export type CitationVersion=EvidenceCitation & {side:"support"|"contradiction"};
export type SectionSource=FindingRef & {
  record?:{
    decisionId:string|null; reviewer:string|null; disposition:string|null; caseRevision:number|null;
    caseEvent:string|null; findingDecision:string|null; supersededBy:string[];
    decisions:{event:string; action:string; at:string; revision:number}[];
    acquisitions:{id:string; hash:string; runId:string; capturedAt:string|null; supersedes:string[]}[];
  };
  citations:CitationVersion[];
  values:Record<string,string>;
  version:string;
  blocked:boolean;
};
export type FieldBinding={conversationId:string; key:string; label:string; value:string; objective:string};
export type ArtifactSection={
  binding:FieldBinding|null;
  completed:boolean|null; occurredOn:string|null;
  id:string; heading:string; text:string; author:string; source:SectionSource|null;
  message:{conversationId:string;messageId:string}|null;
};
export type ArtifactEdition={
  missionId:string; artifactId:string; eventId:string; previous:string|null; revision:number;
  title:string; kind:"brief"|"timeline"|"checklist"; recordedAt:string; actor:string;
  action:"save"|"approve"; sections:ArtifactSection[];
  archive:{markdown:string;pdf:string}|null;
};
