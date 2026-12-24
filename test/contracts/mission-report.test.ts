import { describe, expect, test } from "bun:test";
import { MISSION_REPORT_MAX_FINDINGS, MISSION_REPORT_MAX_NEXT, MISSION_REPORT_SEVERITIES, missionReportSchema, parseMissionReport } from "../../src/contracts/mission-report.ts";

const finding = (title: string) => ({ title, severity: "low", evidence: "GET /login answered 200" });
const report = () => ({ summary: "The origin serves a login form.\nIt answers on the first path.", findings: [finding("Login form")], next: ["Read /robots.txt"] });

/** Accepts only a report inside the contract and returns the stored copy. */
function accepted(value: unknown) {
  const parsed = parseMissionReport(value);
  if (!parsed.ok) throw new Error("A report inside the contract was refused: " + parsed.reason);
  return parsed.report;
}

/** Accepts only a report outside the contract and returns the reason. */
function refused(value: unknown): string {
  const parsed = parseMissionReport(value);
  if (parsed.ok) throw new Error("A report outside the contract was accepted.");
  return parsed.reason;
}

describe("mission report contract", () => {
  test("accepts exactly a summary, findings with their evidence, and next steps", () => {
    expect(accepted(report())).toEqual(report());
    // The stored report is the contract's own copy: a caller cannot change what was accepted.
    expect(Object.isFrozen(accepted(report()))).toBe(true);
    // An empty account is still an account: nothing found yet and nothing left to do.
    expect(accepted({ summary: "Nothing observed yet.", findings: [], next: [] }).findings).toEqual([]);
    // The bounds are inclusive.
    const full = { summary: "x".repeat(1500), findings: Array.from({ length: MISSION_REPORT_MAX_FINDINGS }, (_, index) => finding(`F${index}`)),
      next: Array.from({ length: MISSION_REPORT_MAX_NEXT }, () => "again") };
    expect(accepted(full).findings).toHaveLength(MISSION_REPORT_MAX_FINDINGS);
    expect(accepted(full).next).toHaveLength(MISSION_REPORT_MAX_NEXT);
  });

  test("refuses a report that adds a key, lacks one, or overruns a bound", () => {
    const valid = report();
    expect(refused({ ...valid, extra: 1 })).toContain("exactly summary, findings and next");
    const { next, ...withoutNext } = valid;
    expect(refused(withoutNext)).toContain("exactly summary, findings and next");
    expect(refused([{ ...valid }])).toBe("A mission report is an object.");
    expect(refused(null)).toBe("A mission report is an object.");
    for (const summary of ["", "x".repeat(1501), "Line\u0007bell"]) expect(refused({ ...valid, summary })).toContain("at most 1500 characters");
    const shape = "exactly a title, a severity and its evidence";
    expect(refused({ ...valid, findings: [{ title: "A", severity: "low" }] })).toContain(shape);
    expect(refused({ ...valid, findings: [{ title: "A", severity: "urgent", evidence: "none" }] })).toContain(shape);
    expect(refused({ ...valid, findings: [{ title: "A", severity: "low", evidence: "none", fix: "patch it" }] })).toContain(shape);
    expect(refused({ ...valid, findings: [{ title: "A", severity: "low", evidence: "" }] })).toContain(shape);
    expect(refused({ ...valid, findings: [finding("A"), "open port"] })).toContain("A finding is an object.");
    expect(refused({ ...valid, findings: Array.from({ length: MISSION_REPORT_MAX_FINDINGS + 1 }, (_, index) => finding(`F${index}`)) }))
      .toContain(`at most ${MISSION_REPORT_MAX_FINDINGS} findings`);
    const nextBound = `at most ${MISSION_REPORT_MAX_NEXT} next steps`;
    expect(refused({ ...valid, next: Array.from({ length: MISSION_REPORT_MAX_NEXT + 1 }, () => "again") })).toContain(nextBound);
    expect(refused({ ...valid, next: ["x".repeat(241)] })).toContain(nextBound);
    expect(refused({ ...valid, next: "read robots" })).toContain(nextBound);
    expect(MISSION_REPORT_SEVERITIES).toEqual(["info", "low", "medium", "high", "critical"]);
  });

  test("the schema a provider receives names the same three keys and bounds", () => {
    const schema = missionReportSchema() as { type: string; additionalProperties: boolean; required: string[];
      properties: Record<string, { maxItems?: number; items: { required?: string[]; properties: { severity: { enum: string[] } } } }> };
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["summary", "findings", "next"]);
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties)).toEqual(["summary", "findings", "next"]);
    expect(schema.properties.findings!.maxItems).toBe(MISSION_REPORT_MAX_FINDINGS);
    expect(schema.properties.findings!.items.required).toEqual(["title", "severity", "evidence"]);
    expect(schema.properties.findings!.items.properties.severity.enum).toEqual([...MISSION_REPORT_SEVERITIES]);
    expect(schema.properties.next!.maxItems).toBe(MISSION_REPORT_MAX_NEXT);
  });
});
