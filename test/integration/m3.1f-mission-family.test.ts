// M3.1F — mission family semantics: mission-level family (optional, never reclassified),
// producer applicability declarations and the session's explicit opt-in for
// unspecified-family missions.
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import {
  CODE_REVIEW_CAPABILITY,
  CODE_REVIEW_DCS_VERSION,
  CODE_REVIEW_DOMAIN_ID,
  CODE_REVIEW_DOMAIN_REVISION,
  CODE_REVIEW_REASONING_PRODUCER,
  StaticDomainRegistry,
  createDefaultDomainRegistry,
} from "../../src/discovery/index.ts";
import { OdysseyHarness, createDefaultMockHalRuntime } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import {
  DEMO_DIGEST_MATCH,
  type DeterministicHeuristic,
  createDemoHeuristicRegistry,
  createHeuristicSession,
} from "../../src/reasoning/index.ts";
import { DOMAIN, MISSION, NOW, RUN, digestFeatures } from "../helpers/heuristic-fixtures.ts";

const ROOT = resolve("fixtures/m2-code-review");
const CASE = "case-01-unguarded";
const CLI_ENTRY = resolve("src/cli/index.ts");
const ISO = "2026-01-01T00:00:00.000Z" as unknown as typeof NOW;

function artifacts(): { sourceId: string; sourcePath: string; artifactKind: string; mediaType: string }[] {
  return [
    {
      sourceId: "review-contract.json",
      sourcePath: join(ROOT, CASE, "review-contract.json"),
      artifactKind: "review-contract",
      mediaType: "application/json",
    },
    {
      sourceId: "source-file-app.py",
      sourcePath: join(ROOT, CASE, "source-file-app.py"),
      artifactKind: "source-file",
      mediaType: "text/x-python",
    },
  ];
}

interface Rig {
  readonly store: MonolithStore;
  readonly harness: OdysseyHarness;
}

function createRig(missionId: string, domains = createDefaultDomainRegistry()): Rig {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [ROOT] }));
  const harness = new OdysseyHarness({
    store,
    supervisor,
    registry: domains,
    halRuntime: createDefaultMockHalRuntime(domains),
    now: () => ISO,
  });
  return { store, harness };
}

function runIdOf(outcome: { runId: string | null }): string {
  if (outcome.runId === null) throw new Error("run has no id");
  return outcome.runId;
}

describe("M3.1F mission family storage", () => {
  test("stores an optional mission family and never infers one", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const withFamily = store.createMission({
      missionId: "m-red",
      title: "Red",
      objective: "objective",
      createdAt: NOW,
      updatedAt: NOW,
      missionFamily: "red-teaming",
    });
    const withoutFamily = store.createMission({
      missionId: "m-plain",
      title: "Plain",
      objective: "objective",
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(withFamily.missionFamily).toBe("red-teaming");
    expect(withoutFamily.missionFamily).toBeNull();
    expect(store.getMission("m-red")?.missionFamily).toBe("red-teaming");
    expect(store.getMission("m-plain")?.missionFamily).toBeNull();
    expect(Object.fromEntries(store.listMissions().map((mission) => [mission.missionId, mission.missionFamily]))).toEqual({
      "m-plain": null,
      "m-red": "red-teaming",
    });
  });

  test("migrates a legacy missions table and leaves existing rows unspecified", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-m31f-"));
    const dbPath = join(dir, "legacy.sqlite");
    const legacy = new Database(dbPath);
    legacy.exec(
      "CREATE TABLE missions (mission_id TEXT PRIMARY KEY, title TEXT NOT NULL, objective TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    );
    legacy.exec(
      "INSERT INTO missions VALUES ('m-legacy', 'Legacy', 'objective', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    );
    legacy.close();

    const store = new MonolithStore({ dbPath });
    // The pre-existing mission is readable and stays unspecified (no silent reclassification).
    expect(store.getMission("m-legacy")?.missionFamily).toBeNull();

    // An unknown raw value is never surfaced as a mission family.
    const raw = new Database(dbPath);
    raw.exec(
      "INSERT INTO missions (mission_id, title, objective, created_at, updated_at, mission_family) VALUES ('m-bad', 'Bad', 'o', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 'not-a-family')",
    );
    raw.close();
    expect(store.getMission("m-bad")?.missionFamily).toBeNull();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("M3.1F heuristic session mission-family rule", () => {
  const digest = "a".repeat(64);
  const features = digestFeatures(digest, digest);
  const narrow: DeterministicHeuristic = {
    ...DEMO_DIGEST_MATCH,
    definition: {
      ...DEMO_DIGEST_MATCH.definition,
      heuristicId: "test.digest.red-only",
      missionFamilies: ["red-teaming"],
    },
  };
  const registry = createDemoHeuristicRegistry();
  registry.register(narrow);

  function status(ref: unknown, options: Record<string, unknown>): string {
    return createHeuristicSession({
      registry,
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      recordedAt: NOW,
      ...options,
    }).evaluate(ref as never, features).evaluation.status;
  }

  test("an unspecified mission family is inapplicable unless the caller explicitly opts in", () => {
    expect(status(DEMO_DIGEST_MATCH, {})).toBe("inapplicable");
    expect(status(DEMO_DIGEST_MATCH, { allowUnspecifiedMissionFamily: true })).toBe("computed");
  });

  test("the opt-in only admits family-agnostic definitions", () => {
    expect(status(narrow, { allowUnspecifiedMissionFamily: true })).toBe("inapplicable");
    expect(status(narrow, { missionFamily: "red-teaming" })).toBe("computed");
    expect(status(narrow, { missionFamily: "blue-teaming" })).toBe("inapplicable");
    expect(status(DEMO_DIGEST_MATCH, { missionFamily: "blue-teaming" })).toBe("computed");
  });
});

const RUN_INPUT = {
  objective: "Offline secure-code review",
  domainId: CODE_REVIEW_DOMAIN_ID,
  domainRevision: CODE_REVIEW_DOMAIN_REVISION,
  dcsVersion: CODE_REVIEW_DCS_VERSION,
  questionId: "trust-boundary-path",
  artifacts: artifacts(),
} as const;

describe("M3.1F mission family through the harness", () => {
  test("a declared family is stored, stays distinct from the research domain, and is never reclassified", async () => {
    const missionId = "m31f-family";
    const rig = createRig(missionId);
    const first = await rig.harness.runAssessment({ missionId, ...RUN_INPUT, missionFamily: "red-teaming" });
    expect(first.state).toBe("completed");
    expect(rig.store.getMission(missionId)?.missionFamily).toBe("red-teaming");
    // The mission family is not the research domain: the run stays pinned to the domain.
    expect(rig.store.getRun(missionId, runIdOf(first))?.pinned.domainId).toBe(CODE_REVIEW_DOMAIN_ID);
    expect(rig.store.listReasoningRecords(missionId).length).toBe(20);

    // A later run with another family input leaves the stored mission family untouched.
    const second = await rig.harness.runAssessment({
      missionId,
      ...RUN_INPUT,
      missionFamily: "blue-teaming",
      parentRunId: runIdOf(first),
    });
    expect(second.state).toBe("completed");
    expect(rig.store.getMission(missionId)?.missionFamily).toBe("red-teaming");
    expect(rig.store.listReasoningRecords(missionId).length).toBe(40);
  });

  test("an unspecified mission keeps recording for a producer that admits unspecified families", async () => {
    const missionId = "m31f-unspecified";
    const rig = createRig(missionId);
    const outcome = await rig.harness.runAssessment({ missionId, ...RUN_INPUT });
    expect(outcome.state).toBe("completed");
    expect(rig.store.getMission(missionId)?.missionFamily).toBeNull();
    expect(rig.store.listReasoningRecords(missionId).length).toBe(20);
  });

  test("a producer declares the families it applies to instead of assigning the mission's family", async () => {
    const narrow = {
      ...CODE_REVIEW_REASONING_PRODUCER,
      applicableMissionFamilies: ["red-teaming"] as const,
      unspecifiedMissionFamily: "skip" as const,
    };
    const domains = new StaticDomainRegistry([{ ...CODE_REVIEW_CAPABILITY, reasoningProducer: narrow }]);
    const cases = [
      ["m31f-narrow-red", "red-teaming", 20],
      ["m31f-narrow-blue", "blue-teaming", 0],
      ["m31f-narrow-none", undefined, 0],
    ] as const;
    for (const [missionId, missionFamily, expectedRecords] of cases) {
      const rig = createRig(missionId, domains);
      const outcome = await rig.harness.runAssessment({
        missionId,
        ...RUN_INPUT,
        ...(missionFamily === undefined ? {} : { missionFamily }),
      });
      // An inapplicable producer never blocks the assessment itself.
      expect(outcome.state).toBe("completed");
      expect(rig.store.listReasoningRecords(missionId).length).toBe(expectedRecords);
    }
  });
});

describe("M3.1F mission family inputs", () => {
  function runCli(args: readonly string[]): { exitCode: number; stdout: string; stderr: string } {
    const proc = Bun.spawnSync({
      cmd: ["bun", CLI_ENTRY, ...args],
      cwd: process.cwd(),
      stdout: "pipe",
      stderr: "pipe",
    });
    return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
  }

  test("odyssey run --family stores the family and rejects unknown values", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-m31f-cli-"));
    const dbPath = join(dir, "cli.sqlite");
    const base = [
      "run",
      "--db",
      dbPath,
      "--domain",
      CODE_REVIEW_DOMAIN_ID,
      "--fixture-dir",
      join(ROOT, CASE),
    ];
    const accepted = runCli([...base, "--mission", "m-cli-family", "--family", "red-teaming"]);
    expect(accepted.exitCode).toBe(0);
    const rejected = runCli([...base, "--mission", "m-cli-bad", "--family", "bogus"]);
    expect(rejected.exitCode).not.toBe(0);
    expect(rejected.stderr).toContain("must be one of");

    const store = new MonolithStore({ dbPath });
    expect(store.getMission("m-cli-family")?.missionFamily).toBe("red-teaming");
    expect(store.getMission("m-cli-bad")).toBeNull();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
