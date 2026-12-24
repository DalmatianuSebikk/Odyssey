/** The mission report: the running account a survey's reasoner rewrites after each step (ADR 0091).
 *
 * It states what the survey has established so far, the evidence each finding rests on and what comes next.
 * The host stores every edition as evidence and shows the latest one while the survey runs. It is the model's
 * interpretation, never verification: the projected field report stays the record that Docker verification reconciles.
 * Bounded here so a report can neither carry unbounded text nor fields the host did not define. */

export const MISSION_REPORT_ARTIFACT = "mission-report";

export const MISSION_REPORT_SEVERITIES = ["info", "low", "medium", "high", "critical"] as const;
export type MissionReportSeverity = typeof MISSION_REPORT_SEVERITIES[number];

export const MISSION_REPORT_MAX_FINDINGS = 12;
export const MISSION_REPORT_MAX_NEXT = 8;

export interface MissionReportFinding {
  /** A short name for the finding. */
  readonly title: string;
  readonly severity: MissionReportSeverity;
  /** The observation it rests on: a path, status, header or text that shows it. */
  readonly evidence: string;
}

export interface MissionReport {
  /** What the survey has established so far, in a few sentences. */
  readonly summary: string;
  readonly findings: readonly MissionReportFinding[];
  /** The next steps in order; empty when the survey has nothing left to do. */
  readonly next: readonly string[];
}

export type MissionReportParse =
  | { readonly ok: true; readonly report: MissionReport }
  | { readonly ok: false; readonly reason: string };

const text = (value: unknown, max: number, multiline: boolean): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max &&
  Array.from(value).every(char => char === "\t" || (multiline && char === "\n") || (char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127));

/** Validate a report the model wrote; anything outside the shape is refused with the reason. */
export function parseMissionReport(value: unknown): MissionReportParse {
  const fail = (reason: string): MissionReportParse => ({ ok: false, reason });
  if (value === null || typeof value !== "object" || Array.isArray(value)) return fail("A mission report is an object.");
  const r = value as Record<string, unknown>;
  if (Object.keys(r).length !== 3 || !["summary", "findings", "next"].every(key => Object.hasOwn(r, key))) return fail("A mission report has exactly summary, findings and next.");
  if (!text(r.summary, 1500, true)) return fail("The report summary is non-empty text of at most 1500 characters.");
  if (!Array.isArray(r.findings) || r.findings.length > MISSION_REPORT_MAX_FINDINGS) return fail(`The report lists at most ${MISSION_REPORT_MAX_FINDINGS} findings.`);
  const findings: MissionReportFinding[] = [];
  for (const item of r.findings) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return fail("A finding is an object.");
    const finding = item as Record<string, unknown>;
    if (Object.keys(finding).length !== 3 || !text(finding.title, 160, false) || !(MISSION_REPORT_SEVERITIES as readonly unknown[]).includes(finding.severity) || !text(finding.evidence, 400, true))
      return fail("A finding has exactly a title, a severity and its evidence.");
    findings.push({ title: finding.title, severity: finding.severity as MissionReportSeverity, evidence: finding.evidence });
  }
  if (!Array.isArray(r.next) || r.next.length > MISSION_REPORT_MAX_NEXT || !r.next.every(item => text(item, 240, false))) return fail(`The report names at most ${MISSION_REPORT_MAX_NEXT} next steps.`);
  return { ok: true, report: Object.freeze({ summary: r.summary, findings: Object.freeze(findings), next: Object.freeze([...r.next]) }) };
}

/** The report as a JSON schema, for providers that take one. */
export function missionReportSchema(): Record<string, unknown> {
  return { type: "object", additionalProperties: false, required: ["summary", "findings", "next"], properties: {
    summary: { type: "string" },
    findings: { type: "array", maxItems: MISSION_REPORT_MAX_FINDINGS, items: { type: "object", additionalProperties: false, required: ["title", "severity", "evidence"], properties: {
      title: { type: "string" }, severity: { enum: [...MISSION_REPORT_SEVERITIES] }, evidence: { type: "string" } } } },
    next: { type: "array", maxItems: MISSION_REPORT_MAX_NEXT, items: { type: "string" } },
  } };
}
