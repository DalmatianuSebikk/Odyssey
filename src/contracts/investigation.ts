import type { CaseReference } from "./professional.ts";

export const modes = ["laboratory","individual","collaborative","replay"] as const;
export type InvestigationMode = typeof modes[number];
export type FactStatus = "requested"|"supported"|"conflict"|"contradicted"|"missing"|"denied"|"exhausted"|"stale";
export type CheckReceipt = {
  action:"check"; caseId:string; revision:number; property:string; operation:"equals"|"sum";
  expectedHash:string; references:CaseReference[]; offered:string|null; compare:boolean;
  status:FactStatus; reads:number; actor:string; reason:string;
};
export type InvestigationEvent = {
  missionId:string; eventId:string; previous:string|null; snapshotId:string; recordedAt:string;
  mode:InvestigationMode; policy:"local-case-v1";
} & (CheckReceipt | {action:"mode";status:"selected"});
