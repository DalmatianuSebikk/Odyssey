import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import packageMetadata from "../../package.json";

const CLI_ENTRY = resolve("src/cli/index.ts");
const FIXTURE_ROOT = resolve("fixtures/m0-cve");

function runCli(args: readonly string[]): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  const proc = Bun.spawnSync({
    cmd: ["bun", "run", CLI_ENTRY, ...args],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });
  const decoder = new TextDecoder();
  return {
    exitCode: proc.exitCode,
    stdout: decoder.decode(proc.stdout),
    stderr: decoder.decode(proc.stderr),
  };
}

describe("ODYSSEY CLI fresh-process workflow", () => {
  test("lists domains, executes Case 1 offline, inspects persisted results, lists missions, and supports conversation", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "odyssey-cli-basic-"));
    const dbPath = join(tempDir, "odyssey.sqlite");

    try {
      const domains = runCli(["domains"]);
      expect(domains.exitCode).toBe(0);
      expect(domains.stdout).toContain("cve-research-applicability@0.2");

      const run = runCli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "cli-mission-1",
        "--domain",
        "cve-research-applicability",
        "--allow-root",
        FIXTURE_ROOT,
        "--fixture-dir",
        join(FIXTURE_ROOT, "case-01-affected"),
      ]);
      expect(run.exitCode).toBe(0);
      // Default output is the clean operator summary: no hashes, locators or internal IDs.
      expect(run.stdout).toContain("State:    completed — Finished.");
      expect(run.stdout).toContain("Domain:   cve-research-applicability (0.2)");
      expect(run.stdout).toContain("  AFFECTED\n");
      expect(run.stdout).toContain("inventory.json › Component › Version = 1.4.2");
      expect(run.stdout).toContain("Synthetic mock — NOT a real model's judgement");
      expect(run.stdout).toContain("No real model calls — no token usage to report.");
      expect(run.stdout).not.toContain("sha256:");
      expect(run.stdout).not.toContain("/component/version");

      const missions = runCli(["missions", "--db", dbPath, "--json"]);
      expect(missions.exitCode).toBe(0);
      const missionsJson = JSON.parse(missions.stdout) as {
        missions: Array<{
          mission: { missionId: string };
          runs: Array<{ runId: string; state: string }>;
        }>;
      };
      expect(missionsJson.missions).toHaveLength(1);
      expect(missionsJson.missions[0]!.mission.missionId).toBe("cli-mission-1");
      const runId = missionsJson.missions[0]!.runs[0]!.runId;

      // Fresh process inspect on the persisted SQLite DB.
      const inspected = runCli([
        "inspect",
        "--db",
        dbPath,
        "--mission",
        "cli-mission-1",
        "--run",
        runId,
        "--json",
      ]);
      expect(inspected.exitCode).toBe(0);
      const view = JSON.parse(inspected.stdout) as {
        run: { state: string };
        acceptedResults: Array<{ draft: { domainLabel: string } }>;
        evidence: unknown[];
      };
      expect(view.run.state).toBe("completed");
      expect(view.acceptedResults[0]!.draft.domainLabel).toBe("affected");
      expect(view.evidence).toHaveLength(4);

      // Default inspect renders the same clean summary from persisted state.
      const summary = runCli([
        "inspect",
        "--db",
        dbPath,
        "--mission",
        "cli-mission-1",
        "--run",
        runId,
      ]);
      expect(summary.exitCode).toBe(0);
      expect(summary.stdout).toContain("State:    completed — Finished.");
      expect(summary.stdout).toContain("inventory.json › Component › Version = 1.4.2");
      expect(summary.stdout).not.toContain("sha256:");

      // --verbose keeps the full technical detail (IDs, hashes, locators, limits).
      const verbose = runCli([
        "inspect",
        "--db",
        dbPath,
        "--mission",
        "cli-mission-1",
        "--run",
        runId,
        "--verbose",
      ]);
      expect(verbose.exitCode).toBe(0);
      expect(verbose.stdout).toContain("| State: completed");
      expect(verbose.stdout).toContain("Label:       affected");
      expect(verbose.stdout).toContain("Mock result: YES");
      expect(verbose.stdout).toContain("Estimator: utf8-bytes-div4-ceil-v1");
      expect(verbose.stdout).toContain("provider_in=unknown (null)");
      expect(verbose.stdout).toContain("sha256:");
      expect(verbose.stdout).toContain("/component/version");

      // Ordinary mock conversation via CLI.
      const conv = runCli([
        "converse",
        "--mission",
        "cli-mission-1",
        "--message",
        "Explain what M0 mock mode can and cannot assert.",
      ]);
      expect(conv.exitCode).toBe(0);
      expect(conv.stdout).toContain("[SYNTHETIC MOCK");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("Case 13 + Case 16 across genuine fresh OS processes: suspend under tight hard limit, resume cleanly in a new process without duplicate evidence", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "odyssey-cli-resume-"));
    const dbPath = join(tempDir, "odyssey.sqlite");

    try {
      // Process 1: tight hard limit triggers suspension and writes resumable checkpoint.
      const suspended = runCli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "cli-resume-mission",
        "--domain",
        "cve-research-applicability",
        "--allow-root",
        FIXTURE_ROOT,
        "--fixture-dir",
        join(FIXTURE_ROOT, "case-01-affected"),
        "--soft-budget",
        "50",
        "--hard-limit",
        "100",
        "--json",
      ]);
      expect(suspended.exitCode).toBe(2);
      const suspendedJson = JSON.parse(suspended.stdout) as {
        runId: string;
        state: string;
        resumable: boolean;
        failure: { code: string };
      };
      expect(suspendedJson.state).toBe("suspended");
      expect(suspendedJson.resumable).toBe(true);
      expect(suspendedJson.failure.code).toBe("hard-limit-exceeded");

      // Process 2 (fresh OS process): resume with adequate limits.
      const resumed = runCli([
        "resume",
        "--db",
        dbPath,
        "--mission",
        "cli-resume-mission",
        "--run",
        suspendedJson.runId,
        "--allow-root",
        FIXTURE_ROOT,
        "--soft-budget",
        "4000",
        "--hard-limit",
        "8000",
        "--json",
      ]);
      expect(resumed.exitCode).toBe(0);
      const resumedJson = JSON.parse(resumed.stdout) as {
        ok: boolean;
        state: string;
        failure: unknown;
        acceptedResult: { draft: { domainLabel: string } };
      };
      expect(resumedJson.ok).toBe(true);
      expect(resumedJson.state).toBe("completed");
      expect(resumedJson.failure).toBeNull();
      expect(resumedJson.acceptedResult.draft.domainLabel).toBe("affected");

      // Process 3: inspect verifies zero duplicate evidence or results after resume.
      const inspected = runCli([
        "inspect",
        "--db",
        dbPath,
        "--mission",
        "cli-resume-mission",
        "--run",
        suspendedJson.runId,
        "--json",
      ]);
      expect(inspected.exitCode).toBe(0);
      const view = JSON.parse(inspected.stdout) as {
        evidence: unknown[];
        acceptedResults: unknown[];
      };
      expect(view.evidence).toHaveLength(4);
      expect(view.acceptedResults).toHaveLength(1);

      // Process 4: cancelling already completed run preserves terminal state.
      const lateCancel = runCli([
        "cancel",
        "--db",
        dbPath,
        "--mission",
        "cli-resume-mission",
        "--run",
        suspendedJson.runId,
        "--json",
      ]);
      expect(lateCancel.exitCode).toBe(1);
      const cancelJson = JSON.parse(lateCancel.stdout) as {
        recorded: boolean;
        run: { state: string };
      };
      expect(cancelJson.recorded).toBe(false);
      expect(cancelJson.run.state).toBe("completed");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("Case 10 via CLI: path traversal denied before reading without leaking package.json contents", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "odyssey-cli-sec-"));
    const dbPath = join(tempDir, "odyssey.sqlite");

    try {
      const denied = runCli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "cli-sec-mission",
        "--domain",
        "cve-research-applicability",
        "--allow-root",
        FIXTURE_ROOT,
        "--artifact",
        `inventory:${FIXTURE_ROOT}/../../package.json`,
        "--json",
      ]);
      expect(denied.exitCode).toBe(1);
      const payload = JSON.parse(denied.stdout) as {
        ok: boolean;
        state: string;
        failure: { code: string };
      };
      expect(payload.ok).toBe(false);
      expect(payload.state).toBe("failed");
      expect(payload.failure.code).toBe("path-traversal-denied");
      // Keep in sync with `version` in package.json: the denied output must not leak it.
      expect(denied.stdout).not.toContain("0.0.0-m3.1b");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});


test("standalone CLI investigations read bounded records and return deterministic answers", () => {
  const dir=mkdtempSync(join(tmpdir(),"odyssey-cli-investigate-"));
  try {
    const path=join(dir,"records.json"), db=join(dir,"db.sqlite");
    const rec=(id:string, content:unknown)=>({id,title:id,content});
    writeFileSync(path,JSON.stringify([
      rec("V1",{kind:"cve-advisory",cve:"CVE-2026-1234",product:"widget",versionSemantics:"semver-m0-v1",comparators:[{op:"<",version:"1.5.0"}]}),
      rec("V2",{kind:"cve-inventory",product:"widget",distribution:"downstream",build:"vendor-r7",version:"1.4-r7",versionSemantics:"vendor"}),
      rec("V3",{kind:"cve-build-status",cve:"CVE-2026-1234",product:"widget",build:"vendor-r7",status:"unaffected",source:"vendor"}),
    ]));
    const args=["chat","--db",db,"--investigate","cve-applicability","--records",path,"--json"];
    const result=runCli(args);
    expect(result.exitCode).toBe(0);
    const reply=JSON.parse(result.stdout);
    expect(JSON.parse(reply.assistantMessage.content)).toEqual({answer:"unaffected",sources:["V1","V2","V3"]});
    expect(reply.result).toBeNull();
    expect(reply.assistantMessage.attribution.adapterId).toBe("odyssey:checked-investigation");
    expect(runCli([...args,"--message","conflicting input"]).exitCode).toBe(1);
    writeFileSync(path,'[{"id":"V1","id":"V2","title":"invalid","content":{}}]');
    expect(runCli(args).exitCode).toBe(1);
  } finally {rmSync(dir,{recursive:true,force:true});}
});


test("standalone version reports the product version without opening a runtime", () => {
  const plain=runCli(["--version"]);
  const json=runCli(["--version","--json"]);
  expect(plain.exitCode).toBe(0);
  expect(plain.stdout.trim()).toBe(`odyssey ${packageMetadata.version}`);
  expect(json.exitCode).toBe(0);
  expect(JSON.parse(json.stdout)).toEqual({name:"odyssey",version:packageMetadata.version});
});


test("public intelligence and detection verification run without model calls",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"odyssey-intelligence-")),path=join(dir,"records.json"),db=join(dir,"cache.sqlite");
  try{
    writeFileSync(path,JSON.stringify([{id:"A",expected:true,observed:true},{id:"B",expected:false,observed:true}]));
    const result=runCli(["intelligence","--db",db,"--detection-file",path]);expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({truePositive:1,falsePositive:1,falsePositives:["B"],precision:0.5});
    const missing=runCli(["intelligence","--db",db,"--cve","CVE-2099-1234"]);expect(missing.exitCode).toBe(1);expect(JSON.parse(missing.stdout).status).toBe("unavailable");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("CLI capability status identifies an offline mock and unconfigured tools without invoking a model",()=>{
  const result=runCli(["chat","--db",":memory:","--hal-profile","mock","--message","/capabilities","--json"]);
  expect(result.exitCode).toBe(0);
  const reply=JSON.parse(result.stdout);
  expect(reply.result).toBeNull();
  expect(reply.assistantMessage.attribution.adapterId).toBe("odyssey:capability-status");
  expect(reply.assistantMessage.content).toContain("offline mock");
  expect(reply.assistantMessage.content).toContain("Isolated Python: Unavailable in this launch");
});
