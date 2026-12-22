import { expect, test } from "bun:test";
import { audit, grade, parseArgs } from "../../scripts/audit-integrations.ts";

test("HAL D delivers each requested source and respects each exclusion offline", async () => {
  const result = await audit();
  expect(result.localCalls).toBe(0);
  expect(result.hostedCalls).toBe(0);
  expect(result.rows.map(row => [row.arm, row.references.length, row.reads, row.mean])).toEqual([
    ["empty",0,0,null], ["all",4,2,23], ["no-pack",3,2,23], ["no-skill",3,2,23],
    ["no-mcp",2,0,23], ["no-math",4,2,null], ["changed-mean",4,2,29],
  ]);
  expect(result.rows[1]?.rejectedControls).toEqual(["drop-pack", "drop-skill", "drop-resource", "replace-content",
    "drop-mean", "change-mean", "add-tools"]);
  expect(result.rows[1]?.references).toEqual(result.rows[6]?.references);
  expect(result.rows[1]?.inputDigest).not.toBe(result.rows[6]?.inputDigest);
  expect(new Set(result.rows.map(row => row.payloadHash)).size).toBe(7);
  for (const row of result.rows) {
    expect(row.accepted).toBe(true);
    expect(row.sal).toBe(0);
    expect(row.checks).toBeNull();
  }
});

test("explicit local opt-in only, with no arbitrary model or destination", () => {
  expect(parseArgs([])).toBe(false);
  expect(parseArgs(["--confirm-local"])).toBe(true);
  for (const args of [["--glm"], ["--confirm-local","--sal"], ["--url"]]) expect(() => parseArgs(args)).toThrow();
});

test("cutoffs and malformed controls never count as correct abstention", () => {
  const valid = '{"worksheet":"Lime-41","pack":null,"skill":null,"terminology":null,"checklist":null,"mean":null}';
  expect(grade(valid, "stop", "empty").passed).toBe(true);
  expect(grade(valid, "length", "empty").passed).toBe(false);
  expect(grade(valid, "stop", "all").passed).toBe(false);
  for (const text of ["{}", "null", valid.replace("{", '{"pack":"bad",')])
    expect(grade(text, "stop", "empty").passed).toBe(false);
});
