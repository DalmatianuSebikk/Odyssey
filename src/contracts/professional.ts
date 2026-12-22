/** Retrospective documentation fields. No case or approval grants runtime permissions. */
export const tracks = {
  assessment: { label: "Assessment records", fields: {
    authorization: "Scope authorization record", custody: "Evidence custody", remediation: "Remediation handover" } },
  governance: { label: "Completed exercise governance", fields: {
    approval: "Exercise approval record", boundaries: "Recorded boundaries", oversight: "Oversight decision",
    escalation: "Incident escalation record", debrief: "Completed exercise debrief" } },
  disclosure: { label: "Confidential disclosure", fields: {
    disclosure: "Disclosure history", duplicate: "Duplicate disposition and reference", response: "Owner response" } },
  incident: { label: "Blue team incident", fields: {
    incident: "Incident timeline entry", disposition: "Disposition or false-positive reason", shift: "Shift handoff" } },
  detection: { label: "Detection review", fields: {
    outcome: "Recorded detection outcome", gap: "Coverage gap", followUp: "Owner follow-up" } },
  cloud: { label: "Cloud and identity", fields: {
    policy: "Supplied policy reference", attestation: "Control attestation", exception: "Exception record", compliance: "Compliance evidence" } },
  intelligence: { label: "Threat intelligence", fields: {
    source: "Source record", confidence: "Source confidence and basis", corroboration: "Independent corroboration or uncertainty" } },
  assurance: { label: "Software assurance", fields: {
    report: "Existing report", inventory: "Dependency inventory", remediation: "Remediation status", regression: "Regression evidence" } },
  phishing: { label: "Phishing disposition", fields: {
    provenance: "Offline artifact provenance", disposition: "Reviewed disposition", incident: "Linked incident record" } },
  research: { label: "Isolated research documentation", fields: {
    isolation: "Isolation record", custody: "Evidence custody", reporting: "Reporting approval reference" } },
} as const;

export type Track = keyof typeof tracks;
// Shared reports render only one of these labels. All operator prose remains local.
export const classifications: Record<Track, readonly string[]> = {
  assessment: ["Awaiting review", "Remediation assigned", "Handover complete"],
  governance: ["Pending oversight", "Escalated", "Debrief complete"],
  disclosure: ["Awaiting response", "Duplicate", "Acknowledged", "Resolved"],
  incident: ["Unresolved", "False positive", "Confirmed", "Transferred"],
  detection: ["Observed", "Partial coverage", "Coverage gap", "Unverified"],
  cloud: ["Attested", "Exception recorded", "Pending evidence"],
  intelligence: ["Unconfirmed", "Corroborated", "Conflicting sources"],
  assurance: ["Pending remediation", "Regression passed", "Regression failed"],
  phishing: ["Unresolved", "Benign", "Referred for review"],
  research: ["Isolation recorded", "Reporting approved", "Reporting withheld"],
};
export type CaseReference = { evidenceId: string; runId: string; contentHash: `sha256:${string}` };
export const findingStages = ["open","retest-pending","fixed","persists","inconclusive","recurring"] as const;
export type FindingStage = typeof findingStages[number];
export type FindingRecord = {
  identity: string; packageId: string; domain: string; digest: string; rowId: string; locator: string;
  sourceDigest: string; observation: "detected" | "cleared" | "inconclusive";
  observedAt: string | null; tool: string; asset: string; stage: FindingStage;
  remediation: string; retestOf: string | null;
};
export const deliveryFields = {
  scope: "Public scope", executive: "Executive summary", impact: "Business impact",
  analysis: "Technical assessment", action: "Recommended action", limits: "Limitations and follow-up",
};
export type Delivery = Record<keyof typeof deliveryFields,string>;
export type CaseData = {
  timeline?: {digest:string; packageId:string; signer:string; domain:string};
  delivery?: Delivery;
  finding?: FindingRecord;
  reviewer?:string; due?:string; missing?:string[];
  track: Track; classification: string; scope: string; owner: string; uncertainty: string; limitations: string;
  evidence: CaseReference[]; resultId: string | null; fields: Record<string,string>;
  stixSource: { digest: string; locator: string } | null;
};
export type CaseAction = "open" | "revise" | "approve" | "reject" | "handoff" | "correct";
export type CaseEvent = {
  missionId: string; caseId: string; eventId: string; previous: string | null; revision: number;
  action: CaseAction; actor: string; reason: string; recordedAt: string; data: CaseData;
  basis: string; author: string; disposition: "retain" | "withhold" | null;
  archive: { clientMarkdown?: string; clientPdf?: string; markdown: string; pdf: string; stix: string | null } | null;
};
export class CaseError extends Error {}
