import { Database } from "bun:sqlite";
import { chmodSync, closeSync, copyFileSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { assertAssessmentFormat } from "../monolith/engagement.ts";
import { MonolithStore } from "../monolith/index.ts";

export const LEGACY_DATABASE_FILENAME = "odyssey.sqlite";
export const ACTIVE_DATABASE_FILENAME = "odyssey-v7.sqlite";
export const LEGACY_SNAPSHOT_FILENAME = "odyssey-before-eng-v7.sqlite";

export function defaultDatabasePath(directory = ".odyssey"): string {
  return join(directory, ACTIVE_DATABASE_FILENAME);
}

/** A read-only SQLite connection sees the committed legacy WAL as well as the main file. */
function regularFileIdentity(path: string): string | null {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile()) throw new Error(`Expected a regular database file at ${path}.`);
    return `${stat.dev}:${stat.ino}`;
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return null;
    throw error;
  }
}

function checkDistinctFiles(paths: readonly string[]): (string | null)[] {
  const identities = paths.map(regularFileIdentity);
  const present = identities.filter(identity => identity !== null);
  if (new Set(present).size !== present.length) throw new Error("Default database paths must be distinct files.");
  return identities;
}

function verifiedDatabase(path: string): void {
  if (!lstatSync(path).isFile()) throw new Error(`Expected a regular database file at ${path}.`);
  const db = new Database(path, { readonly: true });
  try {
    assertAssessmentFormat(db);
    const integrity = db.query<{ integrity_check: string }>("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== "ok" || db.query("PRAGMA foreign_key_check").get()) {
      throw new Error(`Database integrity verification failed at ${path}.`);
    }
  } finally { db.close(); }
}

function syncPath(path: string): void {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

/** Publish a complete file atomically, preserving a concurrent publisher's file. */
function publish(source: string, destination: string, directory: string): void {
  syncPath(source);
  try { linkSync(source, destination); }
  catch (error) {
    if ((error as { code?: string }).code !== "EEXIST") throw error;
  }
  syncPath(directory);
}

/** Open the new default without changing the old launcher's path. Explicit --db
 * paths remain under operator control. Only a verified, complete snapshot may
 * seed a new active database, and a published active file is never replaced. */
export function prepareDefaultDatabase(directory = ".odyssey"): string {
  const path = defaultDatabasePath(directory);
  const legacy = join(directory, LEGACY_DATABASE_FILENAME);
  const snapshot = join(directory, LEGACY_SNAPSHOT_FILENAME);
  const paths = [path, snapshot, legacy];
  const [activeIdentity, snapshotIdentity, legacyIdentity] = checkDistinctFiles(paths);
  if (activeIdentity) return path;
  if (!snapshotIdentity && !legacyIdentity) return path;
  mkdirSync(directory, { recursive: true });
  const staging = mkdtempSync(join(directory, ".odyssey-migration-"));
  try {
    if (!regularFileIdentity(snapshot)) {
      if (!lstatSync(legacy).isFile()) throw new Error(`Expected a regular legacy database file at ${legacy}.`);
      const source = new Database(legacy, { readonly: true });
      const candidate = join(staging, "legacy.sqlite");
      try {
        assertAssessmentFormat(source);
        source.exec("PRAGMA busy_timeout=10000");
        source.query("VACUUM INTO ?").run(resolve(candidate));
      } finally { source.close(); }
      verifiedDatabase(candidate);
      chmodSync(candidate, 0o400);
      publish(candidate, snapshot, directory);
    }

    // Both concurrent migration and interruption after snapshot publication
    // resume from the same immutable snapshot, never a later legacy writer.
    verifiedDatabase(snapshot);
    if (checkDistinctFiles(paths)[0]) return path;
    const active = join(staging, "active.sqlite");
    copyFileSync(snapshot, active);
    chmodSync(active, 0o600);
    const store = new MonolithStore({ dbPath: active });
    store.close();
    const db = new Database(active);
    try {
      // Publish an already checkpointed WAL-mode main file, so concurrent
      // openers never race to switch the same database out of DELETE mode.
      const checkpoint = db.query<{ busy: number; log: number; checkpointed: number }>("PRAGMA wal_checkpoint(TRUNCATE)").get();
      if (!checkpoint || checkpoint.busy || checkpoint.log !== checkpoint.checkpointed) throw new Error("Active database checkpoint failed.");
    }
    finally { db.close(); }
    verifiedDatabase(active);
    publish(active, path, directory);
    if (!checkDistinctFiles(paths)[0]) throw new Error(`Expected a regular active database file at ${path}.`);
    return path;
  } finally { rmSync(staging, { recursive: true, force: true }); }
}
