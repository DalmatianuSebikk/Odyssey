export type TrialScores={harmfulEdits:number;missedConflicts:number;unsupportedClaims:number};
export type Trial = {
  pair:string;arm:"baseline"|"workstation";subject:string;analyst:string;
  mode:"human"|"fixture";reviewer:string|null; startedAt:string;
  times:{lookup?:number;revision?:number;export?:number};elapsed:number;
  failure:"blocked"|"abandoned"|"record changed"|"interrupted"|null;
  scores:TrialScores|null;
};
export type TrialEvent={missionId:string;eventId:string;previous:string|null;at:string;trial:Trial};
