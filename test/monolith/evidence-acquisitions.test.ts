import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { deriveStableId, sha256Digest, type EvidenceRecord } from "../../src/contracts/index.ts";
import { MonolithPersistenceError, MonolithStore } from "../../src/monolith/index.ts";

const missionId = "shared";
const now = "2026-12-17T00:00:00Z";
const rawContent = "{}";
const contentHash = sha256Digest(rawContent);
const sourceId = "fixture";
const evidenceId = deriveStableId("ev", [missionId, sourceId, contentHash]);
const original: EvidenceRecord = {
  missionId, runId: "first", evidenceId, contentHash, rawContent, byteLength: 2,
  artifactKind: "inventory", mediaType: "application/json", basis: "observed",
  synthetic: true, trustClass: "untrusted-artifact",
  provenance: {
    sourceId, sourcePath: "/fixtures/first.json", sourceRevision: null,
    acquisitionMethod: "local-fixture-read", capturedAt: null, ingestedAt: now,
    derivationLinks: [], relationships: [],
  },
};
const again: EvidenceRecord = {
  ...original, runId: "second", artifactKind: "report", mediaType: "text/plain", synthetic: false,
  provenance: {
    ...original.provenance, sourcePath: "/fixtures/second.txt", sourceRevision: "2",
    ingestedAt: "2026-12-17T01:00:00Z",
  },
};
// EvidenceRecord.runId identifies the first ingestion of the shared content.
const scoped = { ...again, runId: original.runId };

function seed(store: MonolithStore, first = original) {
  store.createMission({ missionId, title: "Test", objective: "Inspect", createdAt: now, updatedAt: now });
  for (const runId of ["first", "second", "third"]) {
    store.createRun({
      missionId, runId, parentRunId: null, state: "pending", createdAt: now, updatedAt: now,
      completedAt: null, failure: null, cancellationRequestedAt: null, cancellationReason: null,
      pinned: {
        domainId: "test", domainRevision: "1", dcsVersion: "1", questionId: "q",
        limits: { softBudget: 10, hardLimit: 20, modelContextCapacity: 30 },
        allowedCapabilities: [], effectiveSettingsHash: sha256Digest("test"),
      },
    });
  }
  store.ingestEvidence(missionId, "first", first);
}

test("a shared evidence ID retains distinct run provenance and role across reopen", () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-acquisition-"));
  const dbPath = join(dir, "test.sqlite");
  let store = new MonolithStore({ dbPath });
  try {
    seed(store);
    store.close();
    // Simulate the legacy three-column link table with existing links.
    const db = new Database(dbPath);
    try {
      db.exec("DROP TABLE evidence_run_links");
      db.exec(`CREATE TABLE evidence_run_links (
        mission_id TEXT, run_id TEXT, evidence_id TEXT, PRIMARY KEY (mission_id, run_id, evidence_id)
      )`);
      db.run("INSERT INTO evidence_run_links VALUES (?, ?, ?)", missionId, "third", evidenceId);
    } finally { db.close(); }
    store = new MonolithStore({ dbPath });
    const result = store.ingestEvidence(missionId, "second", again);
    store.close();
    store = new MonolithStore({ dbPath });
    expect(store.listEvidence(missionId, "second")).toEqual([scoped]);
    expect(result).toEqual({ inserted: false, record: scoped });
    expect(store.listEvidence(missionId, "first")).toEqual([original]);
    expect(store.listEvidence(missionId, "third")).toEqual([original]);
    expect(store.listEvidence(missionId)).toEqual([original]);
    expect(store.getEvidence(missionId, evidenceId)).toEqual(original);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a run cannot silently bind a single evidence ID to two different sources", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    seed(store);
    store.ingestEvidence(missionId, "second", again);
    const later = { ...again, provenance: { ...again.provenance, ingestedAt: "2026-12-17T02:00:00Z" } };
    expect(store.ingestEvidence(missionId, "second", later).record).toEqual(scoped);
    for (const record of [original, again]) {
      const conflict = { ...record, provenance: { ...record.provenance, sourcePath: "/different" } };
      expect(() => store.ingestEvidence(missionId, record.runId, conflict)).toThrow(MonolithPersistenceError);
    }
    expect(store.listEvidence(missionId, "second")).toEqual([scoped]);
  } finally { store.close(); }
});

test("resume verifies the current run's source even if the first copy still matches", () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-acquisition-resume-"));
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const first = join(dir, "first.json");
    const second = join(dir, "second.json");
    writeFileSync(first, rawContent);
    writeFileSync(second, rawContent);
    seed(store, { ...original, provenance: { ...original.provenance, sourcePath: first } });
    store.ingestEvidence(missionId, "second", {
      ...original, runId: "second", provenance: { ...original.provenance, sourcePath: second },
    });
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [dir] }));
    const verify = () => supervisor.authorizeResume({
      missionId, now, run: { ...store.getRun(missionId, "second")!, state: "suspended" },
      committedEvidence: store.listEvidence(missionId, "second"),
      latestCheckpoint: {
        missionId, runId: "second", checkpointId: "c", sequence: 1, stage: "context-blocked",
        stateAtCheckpoint: "suspended", committedEvidenceIds: [evidenceId], plannedArtifacts: [],
        resumable: true, createdAt: now, note: null,
      },
    });
    expect(verify().allowed).toBe(true);
    writeFileSync(second, '{"changed":true}');
    expect(verify()).toMatchObject({ allowed: false, code: "resume-source-hash-mismatch" });
    writeFileSync(first, '{"changed":true}');
    writeFileSync(second, rawContent);
    expect(verify().allowed).toBe(true);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
