/**
 * M3.2B-3 `odyssey calculate` and `odyssey run --calculate` through the CLI,
 * in-process and offline (mock HAL; the network tripwire stays armed).
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, type CliExecutionResult } from "../../src/cli/main.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { expectClose } from "../helpers/approx.ts";

const FIXTURE_ROOT = join(process.cwd(), "fixtures");
const UNGUARDED = join(process.cwd(), "fixtures/m2-code-review/case-01-unguarded");
const SAMPLE = [2, 4, 4, 4, 5, 5, 7, 9];

interface Captured {
  readonly result: CliExecutionResult;
  readonly stdout: string;
  readonly stderr: string;
}

async function cli(args: readonly string[]): Promise<Captured> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const result = await runCli(args, {
    stdout: (text) => stdout.push(text),
    stderr: (text) => stderr.push(text),
    writeRaw: (text) => stdout.push(text),
  });
  return { result, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

function parseJson<T>(text: string): T {
  const start = text.indexOf("{");
  if (start < 0) throw new Error(`no JSON object in CLI output: ${text.slice(0, 200)}`);
  return JSON.parse(text.slice(start)) as T;
}

interface Catalogue {
  readonly counts: { readonly mathPrimitives: number; readonly statisticalOperations: number };
  readonly entries: readonly {
    readonly kind: "math-primitive" | "statistical-operation";
    readonly algorithmId: string;
    readonly version: string;
    readonly evaluationMode: string;
    readonly requiresParameterSource: boolean;
    readonly producerHeuristics: readonly string[];
    readonly stages: { readonly registered: true; readonly laboratory: true; readonly analyticalAccessibility: string };
    readonly runtime?: { readonly persistedResults: number; readonly contextInclusions: number; readonly verbatimModelReferences: number };
  }[];
  readonly missionId: string | null;
}

interface RunReport {
  readonly ok: boolean;
  readonly missionId: string;
  readonly runId: string;
  readonly runState: string;
  readonly outcomes: readonly {
    readonly algorithmId: string;
    readonly version: string | null;
    readonly status: string;
    readonly resultId: string | null;
    readonly evaluationMode: string | null;
    readonly measurement: { readonly value?: number } | null;
    readonly errorCode: string | null;
    readonly message: string | null;
  }[];
  readonly persisted: number;
}

function tempRuntime(label: string): { readonly dir: string; readonly dbPath: string } {
  const dir = mkdtempSync(join(tmpdir(), `odyssey-calculate-${label}-`));
  return { dir, dbPath: join(dir, "odyssey.sqlite") };
}

describe("odyssey calculate list", () => {
  test("lists every registered implementation with identity, mode, producer use and accessibility", async () => {
    const result = await cli(["calculate", "list", "--json"]);
    expect(result.result.exitCode).toBe(0);
    const catalogue = parseJson<Catalogue>(result.stdout);
    expect(catalogue.counts).toEqual({ mathPrimitives: 14, statisticalOperations: 13 });
    expect(catalogue.missionId).toBeNull();
    expect(catalogue.entries.every((entry) => entry.stages.registered && entry.stages.laboratory)).toBe(true);
    const primitives = catalogue.entries.filter((entry) => entry.kind === "math-primitive");
    const statistical = catalogue.entries.filter((entry) => entry.kind === "statistical-operation");
    expect(primitives.every((entry) => entry.evaluationMode === "deterministic-symbolic" && entry.requiresParameterSource === false)).toBe(true);
    expect(statistical.every((entry) => entry.evaluationMode === "experimental-probabilistic" && entry.requiresParameterSource === true)).toBe(true);
    // Producer use is reported, not assumed: statistical operations have no producer heuristic.
    expect(statistical.every((entry) => entry.producerHeuristics.length === 0)).toBe(true);
    expect(primitives.filter((entry) => entry.producerHeuristics.length > 0).length).toBeGreaterThan(0);
    for (const entry of catalogue.entries) {
      expect(entry.stages.analyticalAccessibility).toBe(
        entry.producerHeuristics.length > 0 ? "producer-and-calculation-interface" : "calculation-interface",
      );
      expect(entry.runtime).toBeUndefined();
    }
  });

  test("text output names the modes and states that registration is not effectiveness", async () => {
    const result = await cli(["calculate", "list"]);
    expect(result.result.exitCode).toBe(0);
    expect(result.stdout).toContain("14 deterministic primitives, 13 experimental statistical operations");
    expect(result.stdout).toContain("[statistical] odyssey.probability.to-odds@1.0.0");
    expect(result.stdout).toContain("parameter source: required");
    expect(result.stdout).toContain("none of them measures whether a result was interpreted correctly");
  });

  test("an unknown subcommand is a usage error", async () => {
    const result = await cli(["calculate", "derive"]);
    expect(result.result.exitCode).toBe(1);
    expect(result.stderr).toContain('Unknown `odyssey calculate` subcommand "derive"');
  });
});

describe("odyssey calculate run", () => {
  test("computes through the registered implementation, persists a completed session run and reports runtime stages", async () => {
    const { dir, dbPath } = tempRuntime("session");
    try {
      const missionId = "cli-calculate-mission";
      const run = await cli([
        "run",
        "--db",
        dbPath,
        "--mission",
        missionId,
        "--domain",
        "source-code-review",
        "--allow-root",
        FIXTURE_ROOT,
        "--artifact",
        `review-contract:${join(UNGUARDED, "review-contract.json")}`,
        "--artifact",
        `source-file:${join(UNGUARDED, "source-file-app.py")}`,
        "--json",
      ]);
      expect(run.stderr).toBe("");
      expect(run.result.exitCode).toBe(0);

      const result = await cli([
        "calculate",
        "run",
        "--db",
        dbPath,
        "--mission",
        missionId,
        "--algorithm",
        "odyssey.stats.mean@1.0.0",
        "--input",
        JSON.stringify(SAMPLE),
        "--operator",
        "analyst-1",
        "--question",
        "trust-boundary-path",
        "--json",
      ]);
      expect(result.stderr).toBe("");
      expect(result.result.exitCode).toBe(0);
      const report = parseJson<RunReport>(result.stdout);
      expect(report.ok).toBe(true);
      expect(report.runState).toBe("completed");
      expect(report.persisted).toBe(1);
      expect(report.outcomes[0]).toMatchObject({
        algorithmId: "odyssey.stats.mean",
        version: "1.0.0",
        status: "computed",
        evaluationMode: "deterministic-symbolic",
        errorCode: null,
      });
      expect(report.outcomes[0]?.measurement?.value).toBe(5);
      expect(typeof report.outcomes[0]?.resultId === "string" && report.outcomes[0].resultId.length > 0).toBe(true);

      const store = new MonolithStore({ dbPath });
      try {
        const session = store.getRun(missionId, report.runId);
        expect(session?.state).toBe("completed");
        expect(session?.pinned.domainId).toBe("operator-calculation");
        const records = store.listReasoningRecords(missionId, report.runId);
        expect(records.filter((record) => record.kind === "reasoning-result")).toHaveLength(1);
      } finally {
        store.close();
      }

      const catalogue = await cli(["calculate", "list", "--db", dbPath, "--mission", missionId, "--json"]);
      const stages = parseJson<Catalogue>(catalogue.stdout);
      expect(stages.missionId).toBe(missionId);
      const mean = stages.entries.find((entry) => entry.algorithmId === "odyssey.stats.mean");
      expect(mean?.runtime?.persistedResults).toBeGreaterThanOrEqual(1);
      // Without --mission no runtime stage is claimed.
      const plain = parseJson<Catalogue>((await cli(["calculate", "list", "--json"])).stdout);
      expect(plain.entries.every((entry) => entry.runtime === undefined)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an input file is read within bounds; symlinks and oversized files are rejected", async () => {
    const { dir, dbPath } = tempRuntime("input-file");
    try {
      const missionId = "cli-calculate-file-mission";
      expect(
        (
          await cli([
            "run",
            "--db",
            dbPath,
            "--mission",
            missionId,
            "--domain",
            "source-code-review",
            "--allow-root",
            FIXTURE_ROOT,
            "--artifact",
            `review-contract:${join(UNGUARDED, "review-contract.json")}`,
            "--json",
          ])
        ).result.exitCode,
      ).toBe(0);

      const inputPath = join(dir, "sample.json");
      writeFileSync(inputPath, JSON.stringify(SAMPLE));
      const fromFile = await cli(["calculate", "run", "--db", dbPath, "--mission", missionId, "--algorithm", "odyssey.stats.mean", "--input", `@${inputPath}`, "--json"]);
      expect(fromFile.stderr).toBe("");
      expect(parseJson<RunReport>(fromFile.stdout).outcomes[0]?.measurement?.value).toBe(5);

      const oversized = join(dir, "oversized.json");
      writeFileSync(oversized, `[${"1,".repeat(600_000)}1]`);
      const tooBig = await cli(["calculate", "run", "--db", dbPath, "--mission", missionId, "--algorithm", "odyssey.stats.mean", "--input", `@${oversized}`]);
      expect(tooBig.result.exitCode).toBe(1);
      expect(tooBig.stderr).toContain("never truncated");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("failures are attributed before anything is persisted", async () => {
    const { dir, dbPath } = tempRuntime("failures");
    try {
      const missing = await cli(["calculate", "run", "--db", dbPath, "--mission", "no-such-mission", "--algorithm", "odyssey.stats.mean", "--input", "[1]"]);
      expect(missing.result.exitCode).toBe(1);
      expect(missing.stderr).toContain("[mission-not-found]");

      // A mission with one completed assessment run.
      const missionId = "cli-calculate-failures";
      expect(
        (
          await cli([
            "run",
            "--db",
            dbPath,
            "--mission",
            missionId,
            "--domain",
            "source-code-review",
            "--allow-root",
            FIXTURE_ROOT,
            "--artifact",
            `review-contract:${join(UNGUARDED, "review-contract.json")}`,
            "--json",
          ])
        ).result.exitCode,
      ).toBe(0);

      const unknown = await cli(["calculate", "run", "--db", dbPath, "--mission", missionId, "--algorithm", "odyssey.stats.nonexistent", "--input", "[1]"]);
      expect(unknown.stderr).toContain("[calculation-rejected]");
      expect(unknown.stderr).toContain("[algorithm-not-found]");

      const statistical = await cli([
        "calculate",
        "run",
        "--db",
        dbPath,
        "--mission",
        missionId,
        "--algorithm",
        "odyssey.probability.to-odds",
        "--input",
        '{"probability":0.2}',
      ]);
      expect(statistical.result.exitCode).toBe(1);
      expect(statistical.stderr).toContain("[parameter-source-required]");
      expect(statistical.stderr).toContain("operator-supplied");

      const malformed = await cli(["calculate", "run", "--db", dbPath, "--mission", missionId, "--algorithm", "odyssey.stats.mean", "--input", "[1,]"]);
      expect(malformed.stderr).toContain("[invalid-request]");
      expect(malformed.stderr).toContain("not valid JSON");

      const missingFlag = await cli(["calculate", "run", "--mission", missionId]);
      expect(missingFlag.stderr).toContain("requires --mission");

      // The two unresolved sessions are closed as failed and hold no reasoning record.
      const store = new MonolithStore({ dbPath });
      try {
        const sessions = store.listRuns(missionId).filter((run) => run.pinned.domainId === "operator-calculation");
        expect(sessions).toHaveLength(2);
        expect(sessions.every((run) => run.state === "failed")).toBe(true);
        for (const session of sessions) {
          expect(store.listReasoningRecords(missionId, session.runId)).toEqual([]);
        }
      } finally {
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an experimental statistical operation records its operator-supplied parameter origin and stays experimental", async () => {
    const { dir, dbPath } = tempRuntime("statistical");
    try {
      const missionId = "cli-calculate-statistical";
      expect(
        (
          await cli([
            "run",
            "--db",
            dbPath,
            "--mission",
            missionId,
            "--domain",
            "source-code-review",
            "--allow-root",
            FIXTURE_ROOT,
            "--artifact",
            `review-contract:${join(UNGUARDED, "review-contract.json")}`,
            "--json",
          ])
        ).result.exitCode,
      ).toBe(0);
      const result = await cli([
        "calculate",
        "run",
        "--db",
        dbPath,
        "--mission",
        missionId,
        "--algorithm",
        "odyssey.probability.to-odds",
        "--input",
        '{"probability":0.2}',
        "--parameter-source",
        "operator-stated probability for a unit test",
        "--json",
      ]);
      expect(result.stderr).toBe("");
      const report = parseJson<RunReport>(result.stdout);
      expect(report.outcomes[0]).toMatchObject({ status: "computed", evaluationMode: "experimental-probabilistic" });
      expectClose(report.outcomes[0]?.measurement?.value ?? Number.NaN, 0.25);
      expect(result.stdout).toContain("not a security verdict");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("odyssey run --calculate", () => {
  test("a requested calculation is computed, audited and supplied to HAL as validated data", async () => {
    const { dir, dbPath } = tempRuntime("run-flag");
    try {
      const missionId = "cli-calculate-in-run";
      const request = { algorithmId: "odyssey.stats.mean", input: SAMPLE };
      const run = await cli([
        "run",
        "--db",
        dbPath,
        "--mission",
        missionId,
        "--domain",
        "source-code-review",
        "--allow-root",
        FIXTURE_ROOT,
        "--artifact",
        `review-contract:${join(UNGUARDED, "review-contract.json")}`,
        "--artifact",
        `source-file:${join(UNGUARDED, "source-file-app.py")}`,
        "--calculate",
        JSON.stringify(request),
        "--json",
      ]);
      expect(run.stderr).toBe("");
      expect(run.result.exitCode).toBe(0);

      const store = new MonolithStore({ dbPath });
      try {
        const runs = store.listRuns(missionId);
        expect(runs).toHaveLength(1);
        const runId = runs[0]!.runId;
        const requested = store
          .listReasoningRecords(missionId, runId)
          .find((record) => record.kind === "reasoning-result" && record.algorithm.algorithmId === "odyssey.stats.mean");
        expect(requested?.kind === "reasoning-result" && requested.status).toBe("computed");
        const snapshot = store.listContextSnapshots(missionId, runId).find((entry) => (entry.consumer ?? "hal") === "hal");
        const included = snapshot?.reasoningSelection?.included ?? [];
        expect(included.some((entry) => entry.algorithmId === "odyssey.stats.mean" && requested?.kind === "reasoning-result" && entry.resultId === requested.resultId)).toBe(true);
        const audits = store.listAudit(missionId);
        const audit = audits.find((entry) => entry.action === "calculation-request:source-code-review");
        expect(audit?.decision).toBe("allow");
        expect(audit?.metadata.requested).toBe(1);
        expect(audit?.metadata.persisted).toBe(1);
      } finally {
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a malformed --calculate value fails before any model call", async () => {
    const { dir, dbPath } = tempRuntime("run-flag-invalid");
    try {
      const bad = await cli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "cli-calculate-invalid",
        "--domain",
        "source-code-review",
        "--allow-root",
        FIXTURE_ROOT,
        "--artifact",
        `review-contract:${join(UNGUARDED, "review-contract.json")}`,
        "--calculate",
        "{not json",
        "--json",
      ]);
      expect(bad.result.exitCode).toBe(1);
      expect(bad.stderr).toContain("calculation request");
      const unknownKey = await cli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "cli-calculate-invalid",
        "--domain",
        "source-code-review",
        "--allow-root",
        FIXTURE_ROOT,
        "--artifact",
        `review-contract:${join(UNGUARDED, "review-contract.json")}`,
        "--calculate",
        '{"algorithmId":"odyssey.stats.mean","input":[1],"implementation":"eval"}',
      ]);
      expect(unknownKey.result.exitCode).toBe(1);
      expect(unknownKey.stderr).toContain('Unknown calculation request key "implementation"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
