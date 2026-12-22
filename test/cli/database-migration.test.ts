import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defaultDatabasePath, LEGACY_DATABASE_FILENAME, LEGACY_SNAPSHOT_FILENAME, prepareDefaultDatabase } from "../../src/cli/database.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const CLI_ENTRY = resolve("src/cli/index.ts");
const NOW = "2026-12-21T00:00:00.000Z";

function legacyWriter(directory: string): Database {
  const db = new Database(join(directory, LEGACY_DATABASE_FILENAME));
  // Representative pre-ENG missions schema. Keep a writer open so committed
  // records remain in the WAL at the moment the default path is migrated.
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
    CREATE TABLE missions (mission_id TEXT PRIMARY KEY, title TEXT NOT NULL, objective TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  legacyMission(db, "before-upgrade");
  return db;
}

function legacyMission(db: Database, id: string): void {
  db.run("INSERT INTO missions VALUES(?,?,?,?,?)", id, "Legacy mission", "Preserve this", NOW, NOW);
}

function missions(path: string): string[] {
  const db = new Database(path, { readonly: true });
  try { return db.query<{ mission_id: string }>("SELECT mission_id FROM missions ORDER BY mission_id").all().map(row => row.mission_id); }
  finally { db.close(); }
}

function cli(cwd: string, args: string[]) {
  const result = Bun.spawnSync({ cmd: ["bun", "--no-env-file", "run", CLI_ENTRY, ...args], cwd, stdout: "pipe", stderr: "pipe" });
  return { exitCode: result.exitCode, stdout: new TextDecoder().decode(result.stdout), stderr: new TextDecoder().decode(result.stderr) };
}

test("the normal CLI migrates the committed legacy WAL once, and old-path writes cannot affect the active store", () => {
  const root = mkdtempSync(join(tmpdir(), "odyssey-default-migrate-"));
  const directory = join(root, ".odyssey");
  mkdirSync(directory);
  const legacy = legacyWriter(directory);
  try {
    const active = defaultDatabasePath(directory);
    const old = join(directory, LEGACY_DATABASE_FILENAME);
    const snapshot = join(directory, LEGACY_SNAPSHOT_FILENAME);
    expect(cli(root, ["calculate", "derive"]).stderr).toContain("Unknown `odyssey calculate` subcommand");
    expect(cli(root, ["calculate", "run", "--mission", "before-upgrade"]).stderr).toContain("requires --mission");
    expect(cli(root, ["calculate", "list"]).exitCode).toBe(0);
    expect(existsSync(active)).toBe(false);
    const output = cli(root, ["missions", "--json"]);
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain("before-upgrade");
    expect(missions(active)).toEqual(["before-upgrade"]);
    const mode = new Database(active, { readonly: true });
    try { expect(mode.query<{ journal_mode: string }>("PRAGMA journal_mode").get()?.journal_mode).toBe("wal"); }
    finally { mode.close(); }
    expect(missions(snapshot)).toEqual(["before-upgrade"]);
    expect(legacy.query("SELECT name FROM sqlite_master WHERE name='assessment_schema'").get()).toBeNull();
    const activeWriter = new MonolithStore({ dbPath: active });
    try { activeWriter.createMission({ missionId: "new-mission", title: "New", objective: "New", createdAt: NOW, updatedAt: NOW }); }
    finally { activeWriter.close(); }
    legacyMission(legacy, "old-launcher");
    expect(prepareDefaultDatabase(directory)).toBe(active);
    expect(missions(active)).toEqual(["before-upgrade", "new-mission"]);
    expect(missions(old)).toEqual(["before-upgrade", "old-launcher"]);
    expect(missions(snapshot)).toEqual(["before-upgrade"]);
    expect(cli(root, ["doctor", "--json"]).stdout).toContain("odyssey-v7.sqlite");
    // Explicit paths keep the established application contract.
    expect(cli(root, ["missions", "--db", old, "--json"]).stdout).toContain("old-launcher");
  } finally { legacy.close(); rmSync(root, { recursive: true, force: true }); }
});

test("concurrent first launches publish one verified snapshot and active database", async () => {
  const root = mkdtempSync(join(tmpdir(), "odyssey-concurrent-migrate-"));
  const directory = join(root, ".odyssey");
  mkdirSync(directory);
  const legacy = legacyWriter(directory);
  try {
    const start = () => Bun.spawn({ cmd: ["bun", "--no-env-file", "run", CLI_ENTRY, "missions", "--json"], cwd: root, stdin: "ignore", stdout: "pipe" });
    const first = start(), second = start();
    expect(await Promise.all([first.exited, second.exited])).toEqual([0, 0]);
    expect(missions(defaultDatabasePath(directory))).toEqual(["before-upgrade"]);
    expect(missions(join(directory, LEGACY_SNAPSHOT_FILENAME))).toEqual(["before-upgrade"]);
  } finally { legacy.close(); rmSync(root, { recursive: true, force: true }); }
});

test("migration resumes from the original verified snapshot after interrupted active publication", () => {
  const directory = mkdtempSync(join(tmpdir(), "odyssey-interrupted-migrate-"));
  const legacy = legacyWriter(directory);
  try {
    const active = prepareDefaultDatabase(directory);
    // Model an interruption where only the snapshot was published. A crashed
    // migrator may also leave a private stage containing an incomplete file.
    rmSync(active);
    const stale = join(directory, ".odyssey-migration-interrupted");
    mkdirSync(stale);
    writeFileSync(join(stale, "active.sqlite"), "not a complete database");
    legacyMission(legacy, "after-snapshot");
    expect(prepareDefaultDatabase(directory)).toBe(active);
    const store = new MonolithStore({ dbPath: active });
    try {
      expect(store.listMissions().map(mission => mission.missionId)).toEqual(["before-upgrade"]);
      expect(store.getMission("before-upgrade")?.objective).toBe("Preserve this");
    } finally { store.close(); }
  } finally { legacy.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("an incompatible legacy marker prevents default migration before creating an active file or snapshot", () => {
  const directory = mkdtempSync(join(tmpdir(), "odyssey-incompatible-migrate-"));
  const legacy = legacyWriter(directory);
  try {
    legacy.exec("CREATE TABLE assessment_schema(slot INTEGER PRIMARY KEY, version INTEGER); INSERT INTO assessment_schema VALUES(1,8)");
    expect(() => prepareDefaultDatabase(directory)).toThrow("Unsupported assessment database format");
    expect(existsSync(defaultDatabasePath(directory))).toBe(false);
    expect(existsSync(join(directory, LEGACY_SNAPSHOT_FILENAME))).toBe(false);
    expect(legacy.query<{ version: number }>("SELECT version FROM assessment_schema").get()?.version).toBe(8);
  } finally { legacy.close(); rmSync(directory, { recursive: true, force: true }); }
});


test("default migration rejects dangling symbolic links and aliased database files", () => {
  const directory = mkdtempSync(join(tmpdir(), "odyssey-aliased-migrate-"));
  const active = defaultDatabasePath(directory);
  const legacy = join(directory, LEGACY_DATABASE_FILENAME);
  try {
    symlinkSync(legacy, active);
    expect(() => prepareDefaultDatabase(directory)).toThrow("Expected a regular database file");
    expect(existsSync(legacy)).toBe(false);
    rmSync(active);
    const db = legacyWriter(directory);
    try {
      linkSync(legacy, active);
      expect(() => prepareDefaultDatabase(directory)).toThrow("distinct files");
    } finally { db.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});


test("concurrent first launches also initialize one fresh default with no legacy store", async () => {
  const root = mkdtempSync(join(tmpdir(), "odyssey-concurrent-fresh-"));
  try {
    const start = () => Bun.spawn({ cmd: ["bun", "--no-env-file", "run", CLI_ENTRY, "missions", "--json"], cwd: root, stdin: "ignore", stdout: "pipe" });
    const first = start(), second = start();
    expect(await Promise.all([first.exited, second.exited])).toEqual([0, 0]);
    const directory = join(root, ".odyssey");
    expect(existsSync(defaultDatabasePath(directory))).toBe(true);
    expect(existsSync(join(directory, LEGACY_DATABASE_FILENAME))).toBe(false);
    expect(existsSync(join(directory, LEGACY_SNAPSHOT_FILENAME))).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
