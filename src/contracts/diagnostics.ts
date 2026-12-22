// Closed list of application views. Only inspections may be recommended by a model.
export const inspections = {
  health: ["Application health","Check runtime, registry and local storage availability."],
  providers: ["Provider configuration","Check active models, effort and connection readiness without probing providers."],
  context: ["Context health","Measure the last compiled prompt, attachment units and compaction events."],
  cognition: ["Cognitive components","Compare configuration with recorded activity for HAL and SAL."],
  usage: ["Token accounting","Recalculate provider totals and check overlapping and missing counters."],
  integrity: ["Conversation integrity","Check message ordering, usage links and the saved checkpoint."],
  storage: ["Storage health","Count local records and check diagnostic retention."],
  selftest: ["Caveman self-test","Check preservation of warnings, Unicode, failures and unusual lines using synthetic data."],
} as const;
export const diagnostics = {...inspections,
  refresh:["Refresh local summaries","Rebuild temporary usage, health and configuration summaries. Replaces the previous derived snapshot."],
  cleanup:["Clean expired records","Permanently remove expired diagnostic receipts, expired previews and stale display references in this scope."],
  forget:["Delete diagnostic history","Permanently remove retained receipts and derived summaries in this scope. Active previews stay valid."],
} as const;
export type DiagnosticKind=keyof typeof diagnostics;
export interface DiagnosticReceipt {
  id:string; kind:DiagnosticKind; source:"operator"|"hal"|"sal"; created:number; completed:number;
  duration:number; status:"completed"|"warning"; compression:"verified"|"off"|"unavailable"|"failed";
  method:"unchanged"|"local"|"mcp"; before:number; after:number; bytes:number; compactBytes:number;
  hal:boolean; sal:boolean; expires:number;
}
export interface DiagnosticPreferences {
  compress:boolean; days:number; stats:boolean; original:boolean; sal:boolean; motion:boolean;
}
export const defaults:DiagnosticPreferences={compress:true,days:7,stats:true,original:false,sal:true,motion:true};
export function validPreferences(x:unknown):x is DiagnosticPreferences{
  if(!x||typeof x!=="object"||Object.keys(x).length!==Object.keys(defaults).length)return false;
  const p=x as Record<string,unknown>;
  return Object.keys(defaults).every(k=>k==="days"?[0,1,7,30].some(d=>p.days===d):typeof p[k]==="boolean");
}
export function diagnosticHint(question:string){
  if(!/\b(odyssey|hal|sal|caveman|my (?:context|chat|token usage)|this (?:chat|conversation))\b/i.test(question) ||
    !/\b(check|why|inspect|diagnos\w*|usage|configured|working|settings|health|available|consum\w*|saving\w*|compression|validate|status)\b/i.test(question))return "";
  return "\nFor local Odyssey diagnostics you may suggest one relevant inspection by ending with [inspect:ID]. Available IDs: "+
    Object.keys(inspections).join(", ")+". Suggestions do not run inspections. Do not claim access to unprovided data.";
}
export function suggestion(text:string) {
  const match=/\[inspect:([a-z]+)\]\s*$/.exec(text);
  return match?.[1] && Object.hasOwn(inspections,match[1]) ? match[1] : null;
}
