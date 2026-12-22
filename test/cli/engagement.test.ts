import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runCli } from "../../src/cli/main.ts";

test("ENG laboratory demo uses the normal CLI, records actual fixture and source receipts, and reports unavailable execution", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-eng-cli-"));
  const db = join(dir, "test.sqlite");
  try {
    let output = "";
    const io = { stdout: (text: string) => { output += text; }, stderr: (text: string) => { output += text; } };
    const args = ["engagement", "demo", "--db", db, "--mission", "lab-demo", "--operator", "tester"];
    expect((await runCli(args, io)).exitCode).toBe(1);
    output = "";
    expect((await runCli([...args, "--confirm-lab", "--json"], io)).exitCode).toBe(0);
    const demo = JSON.parse(output);
    expect(demo.synthetic).toBe(true);
    expect(demo.action.status).toBe("succeeded");
    expect(demo.scripts.map((s: { revision: number }) => s.revision)).toEqual([1, 2]);
    expect(demo.pythonExecution).toBe("unavailable");
    expect(demo.run.state).toBe("partial");
    output = "";
    expect((await runCli(["engagement", "status", "--db", db, "--mission", "lab-demo", "--engagement", "laboratory", "--json"], io)).exitCode).toBe(0);
    expect(JSON.parse(output).actions).toHaveLength(1);
    expect(JSON.parse(output).scripts).toHaveLength(2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test("explicit account and control demos reject missing qualified worker before creating a mission", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-eng-profile-cli-"));
  const db = join(dir, "profile.sqlite");
  try {
    let output = "";
    const io = { stdout: (text: string) => { output += text; }, stderr: (text: string) => { output += text; } };
    for (const profile of ["--account-lab", "--control-lab"]) {
      output = "";
      expect((await runCli(["engagement", "demo", "--db", db, "--mission", "profile", "--operator", "tester", "--confirm-lab", profile], io)).exitCode).toBe(1);
      expect(output).toContain("qualified worker image");
    }
    const { existsSync } = await import("node:fs");
    expect(existsSync(db)).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
