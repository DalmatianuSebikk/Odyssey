/**
 * MONOLITH reasoning-record persistence (M3.1A.1): additive mission-partitioned
 * tables, reference integrity verified inside the write transaction, immutable
 * records, historical references from reassessment runs and rollback.
 */

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  hashCanonicalValue,
  sha256Digest,
  type AuditRecord,
  type AuthorizedTransition,
  type ContextLimits,
  type DeterministicObservationAttribution,
  type EvidenceRecord,
  type EvidenceReference,
  type FoundationalReasoningRecord,
  type MissionRecord,
  type NormalizedFeatureRecord,
  type ObservationRecord,
  type PinnedRunSettings,
  type RunRecord,
} from "../../src/contracts/index.ts";
import { MonolithPersistenceError, MonolithStore } from "../../src/monolith/index.ts";

const NOW = "2026-12-14T00:00:00.000Z";
const RAW = '{"version":"1.0.0"}';

const LIMITS: ContextLimits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };

function makeMission(missionId: string): MissionRecord {
  return { missionId, title: "Reasoning mission", objective: "Persist reasoning records", createdAt: NOW, updatedAt: NOW };
}

function makePinned(): PinnedRunSettings {
  const allowedCapabilities = ["fixture.read", "persistence.local"];
  return {
    domainId: "cve-research-applicability",
    domainRevision: "0.2",
    dcsVersion: "0.1",
    questionId: "applicability",
    limits: LIMITS,
    allowedCapabilities,
    effectiveSettingsHash: hashCanonicalValue({ limits: LIMITS, allowedCapabilities }),
  };
}

function makeRun(missionId: string, runId: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    runId,
    missionId,
    parentRunId: null,
    state: "pending",
    pinned: makePinned(),
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
    ...overrides,
  };
}

function makeTransition(missionId: string, runId: string, fromState: RunRecord["state"], toState: RunRecord["state"]): AuthorizedTransition {
  const audit: AuditRecord = {
    auditId: `aud_${runId}_${toState}`,
    missionId,
    runId,
    category: "transition",
    action: `transition:${fromState}:${toState}`,
    decision: "allow",
    reasonCode: "authorized-transition",
    reason: "Permitted by the run-state contract.",
    decidedAt: NOW,
    metadata: {},
  };
  return { missionId, runId, fromState, toState, authorized: true, reasonCode: "authorized-transition", reason: "ok", decidedAt: NOW, audit };
}

/** One evidence artifact; its id depends on mission, source and content only, so every run that ingests it shares the id. */
function makeEvidence(missionId: string, runId: string): EvidenceRecord {
  const contentHash = sha256Digest(RAW);
  return {
    evidenceId: `ev_${missionId}_${contentHash}`,
    missionId,
    runId,
    artifactKind: "inventory",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash,
    byteLength: RAW.length,
    rawContent: RAW,
    provenance: {
      sourceId: "manifest.json",
      sourcePath: "/fixtures/manifest.json",
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: NOW,
      derivationLinks: [],
      relationships: [],
    },
  };
}

function makeRef(ev: EvidenceRecord, overrides: Partial<EvidenceReference> = {}): EvidenceReference {
  return { evidenceId: ev.evidenceId, contentHash: ev.contentHash, locator: "/version", role: "inventory", ...overrides };
}

const DET_ATTR: DeterministicObservationAttribution = {
  sourceKind: "deterministic",
  producerId: "odyssey.monolith.test",
  algorithmId: "manifest-reader",
  algorithmVersion: "1.0.0",
  inputDigest: sha256Digest(RAW),
};

function makeObservation(
  missionId: string,
  runId: string,
  observationId: string,
  refs: readonly EvidenceReference[],
  derivedFrom: ObservationRecord["derivedFrom"] = [],
  overrides: Partial<ObservationRecord> = {},
): ObservationRecord {
  return {
    kind: "observation",
    observationId,
    missionId,
    runId,
    domainId: "cve-research-applicability",
    propositionKey: `proposition.${observationId}`,
    statement: `Observation ${observationId}.`,
    basis: "observed",
    observedValue: "1.0.0",
    unit: null,
    evidenceRefs: refs,
    derivedFrom,
    attribution: DET_ATTR,
    synthetic: true,
    limitations: [],
    recordedAt: NOW,
    ...overrides,
  };
}

/** Creates a run, moves it to `running` and ingests the mission's manifest artifact for it. */
function openRun(store: MonolithStore, missionId: string, runId: string, parentRunId: string | null): EvidenceRecord {
  store.createRun(makeRun(missionId, runId, { parentRunId }));
  store.commitAuthorizedTransition({ transition: makeTransition(missionId, runId, "pending", "running") });
  const record = makeEvidence(missionId, runId);
  store.ingestEvidence(missionId, runId, record);
  return record;
}

function finishRun(store: MonolithStore, missionId: string, runId: string, toState: "completed" | "cancelled"): void {
  if (toState === "completed") {
    store.commitAuthorizedTransition({ transition: makeTransition(missionId, runId, "running", "completed") });
  } else {
    store.commitAuthorizedTransition({ transition: makeTransition(missionId, runId, "running", "cancelled") });
  }
}

function captureCode(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof MonolithPersistenceError) {
      return err.code;
    }
    throw err;
  }
  throw new Error("Expected a MonolithPersistenceError.");
}

function captureError(fn: () => unknown): MonolithPersistenceError {
  try {
    fn();
  } catch (err) {
    if (err instanceof MonolithPersistenceError) {
      return err;
    }
    throw err;
  }
  throw new Error("Expected a MonolithPersistenceError.");
}

describe("MONOLITH reasoning records (M3.1A.1)", () => {
  test("persists a batch atomically, reads it back and treats identical re-derivation as a no-op", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-reason-a";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-a1");
    openRun(store, missionId, "run-a1", null);

    const obsA = makeObservation(missionId, "run-a1", "obs_a", [makeRef(ev)], [
      { nodeKind: "evidence", nodeId: ev.evidenceId, relation: "derived-from" },
    ]);
    const obsB = makeObservation(missionId, "run-a1", "obs_b", [makeRef(ev)], [
      { nodeKind: "observation", nodeId: "obs_a", relation: "derived-from" },
    ]);

    const first = store.recordReasoningRecords({ missionId, runId: "run-a1", records: [obsA, obsB] });
    expect(first.recorded).toEqual([obsA, obsB]);
    expect(first.alreadyRecorded).toBe(0);
    expect(first.historicalReferences).toEqual([]);

    expect(store.getReasoningRecord(missionId, "obs_b")).toEqual(obsB);
    expect(store.listReasoningRecords(missionId)).toEqual([obsA, obsB]);
    expect(store.listReasoningRecords(missionId, "run-a1")).toEqual([obsA, obsB]);
    expect(store.getReasoningNodeIndex(missionId).map((entry) => [entry.nodeKind, entry.nodeId, entry.producingRunId])).toEqual([
      ["observation", "obs_a", "run-a1"],
      ["observation", "obs_b", "run-a1"],
    ]);

    // Same content again: nothing written, nothing conflicted.
    const again = store.recordReasoningRecords({ missionId, runId: "run-a1", records: [obsA, obsB] });
    expect(again.recorded).toEqual([]);
    expect(again.alreadyRecorded).toBe(2);

    // A batch may build on an already persisted node.
    const obsC = makeObservation(missionId, "run-a1", "obs_c", [makeRef(ev)], [
      { nodeKind: "observation", nodeId: "obs_a", relation: "derived-from" },
    ]);
    const extended = store.recordReasoningRecords({ missionId, runId: "run-a1", records: [obsA, obsC] });
    expect(extended.recorded).toEqual([obsC]);
    expect(extended.alreadyRecorded).toBe(1);

    // Different content under a persisted id is refused; the stored record is untouched.
    const rewritten = makeObservation(missionId, "run-a1", "obs_b", [makeRef(ev)], obsB.derivedFrom, {
      statement: "Silently rewritten.",
    });
    expect(captureCode(() => store.recordReasoningRecords({ missionId, runId: "run-a1", records: [rewritten] }))).toBe(
      "reasoning-record-conflict",
    );
    expect(store.getReasoningRecord(missionId, "obs_b")).toEqual(obsB);
    store.close();
  });

  test("persists normalized features and lists them as feature nodes in the index", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-reason-f";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-f1");
    openRun(store, missionId, "run-f1", null);

    const obs = makeObservation(missionId, "run-f1", "obs_f", [makeRef(ev)], [
      { nodeKind: "evidence", nodeId: ev.evidenceId, relation: "derived-from" },
    ]);
    const feature: NormalizedFeatureRecord = {
      kind: "normalized-feature",
      featureId: "feat_f",
      missionId,
      runId: "run-f1",
      domainId: "cve-research-applicability",
      featureName: "manifest.version",
      schemaVersion: "1",
      valueKind: "string",
      value: "1.0.0",
      unit: null,
      sourceObservationIds: ["obs_f"],
      evidenceRefs: [makeRef(ev)],
      normalizer: { algorithmId: "manifest-normalizer", version: "1.0.0", category: "normalizer" },
      status: "computed",
      assumptions: [],
      limitations: [],
      recordedAt: NOW,
    };

    // Found by the M3.1C workflow test: the writer stored the node kind ("feature") while the
    // table constraint accepts record kinds, so no feature could be persisted.
    const result = store.recordReasoningRecords({ missionId, runId: "run-f1", records: [obs, feature] });
    expect(result.recorded).toEqual([obs, feature]);
    expect(store.getReasoningRecord(missionId, "feat_f")).toEqual(feature);
    expect(store.getReasoningNodeIndex(missionId).map((entry) => [entry.nodeKind, entry.nodeId, entry.producingRunId])).toEqual([
      ["feature", "feat_f", "run-f1"],
      ["observation", "obs_f", "run-f1"],
    ]);
    store.close();
  });

  test("refuses dangling references and writes nothing when any record of a batch is invalid", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-reason-b";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-b1");
    openRun(store, missionId, "run-b1", null);

    const valid = makeObservation(missionId, "run-b1", "obs_ok", [makeRef(ev)], [
      { nodeKind: "evidence", nodeId: ev.evidenceId, relation: "derived-from" },
    ]);
    const dangling = makeObservation(missionId, "run-b1", "obs_dangling", [makeRef(ev)], [
      { nodeKind: "observation", nodeId: "obs_never_recorded", relation: "derived-from" },
    ]);

    const error = captureError(() => store.recordReasoningRecords({ missionId, runId: "run-b1", records: [valid, dangling] }));
    expect(error.code).toBe("integrity-violation");
    expect(error.message).toContain("dangling-reference");

    // Atomic: the valid record of the failed batch was not written either.
    expect(store.listReasoningRecords(missionId)).toEqual([]);
    expect(store.getReasoningNodeIndex(missionId)).toEqual([]);

    // A derivation cycle inside one batch is refused as well.
    const cycleA = makeObservation(missionId, "run-b1", "obs_cy_a", [makeRef(ev)], [
      { nodeKind: "observation", nodeId: "obs_cy_b", relation: "derived-from" },
    ]);
    const cycleB = makeObservation(missionId, "run-b1", "obs_cy_b", [makeRef(ev)], [
      { nodeKind: "observation", nodeId: "obs_cy_a", relation: "derived-from" },
    ]);
    const cycle = captureError(() => store.recordReasoningRecords({ missionId, runId: "run-b1", records: [cycleA, cycleB] }));
    expect(cycle.code).toBe("integrity-violation");
    expect(cycle.message).toContain("derivation-cycle");
    expect(store.listReasoningRecords(missionId)).toEqual([]);
    store.close();
  });

  test("enforces run state, run identity and mission scope", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-reason-c";
    const otherMission = "mission-reason-other";
    store.createMission(makeMission(missionId));
    store.createMission(makeMission(otherMission));
    const ev = makeEvidence(missionId, "run-c1");
    const ref = makeRef(ev);

    openRun(store, missionId, "run-c1", null);
    const obs = makeObservation(missionId, "run-c1", "obs_c", [ref], [{ nodeKind: "evidence", nodeId: ev.evidenceId, relation: "derived-from" }]);
    store.recordReasoningRecords({ missionId, runId: "run-c1", records: [obs] });
    finishRun(store, missionId, "run-c1", "completed");

    // Terminal runs are immutable.
    const late = makeObservation(missionId, "run-c1", "obs_late", [ref]);
    expect(captureCode(() => store.recordReasoningRecords({ missionId, runId: "run-c1", records: [late] }))).toBe(
      "terminal-run-immutable",
    );

    // Unknown run.
    expect(captureCode(() => store.recordReasoningRecords({ missionId, runId: "run-missing", records: [late] }))).toBe(
      "run-not-found",
    );

    // A record of another mission is refused before any read, and its run id is never looked up.
    const foreignMissionRecord = makeObservation(otherMission, "run-x1", "obs_foreign", [ref]);
    expect(captureCode(() => store.recordReasoningRecords({ missionId, runId: "run-c1", records: [foreignMissionRecord] }))).toBe(
      "scope-mismatch",
    );

    // Reads stay inside the mission: the same node id under another mission resolves to nothing.
    expect(store.getReasoningRecord(otherMission, "obs_c")).toBeNull();
    expect(store.listReasoningRecords(otherMission)).toEqual([]);
    expect(store.getReasoningNodeIndex(otherMission)).toEqual([]);
    expect(store.getReasoningRecord(missionId, "obs_c")).toEqual(obs);

    // A reference to a node id that exists only in another mission is dangling inside this mission.
    const foreign = makeObservation(otherMission, "run-x1", "obs_foreign", [makeRef(makeEvidence(otherMission, "run-x1"))]);
    openRun(store, otherMission, "run-x1", null);
    store.recordReasoningRecords({ missionId: otherMission, runId: "run-x1", records: [foreign] });
    openRun(store, missionId, "run-c2", null);
    const crossMission = makeObservation(missionId, "run-c2", "obs_cross", [ref], [
      { nodeKind: "observation", nodeId: "obs_foreign", relation: "derived-from" },
    ]);
    const cross = captureError(() => store.recordReasoningRecords({ missionId, runId: "run-c2", records: [crossMission] }));
    expect(cross.code).toBe("integrity-violation");
    expect(cross.message).toContain("dangling-reference");
    store.close();
  });

  test("verifies every cited evidence record inside the write transaction", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-reason-d";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-d1");

    openRun(store, missionId, "run-d1", null);

    // Wrong content hash.
    const staleHash = makeObservation(missionId, "run-d1", "obs_hash", [makeRef(ev, { contentHash: sha256Digest('{"version":"9.9.9"}') })]);
    const hashError = captureError(() => store.recordReasoningRecords({ missionId, runId: "run-d1", records: [staleHash] }));
    expect(hashError.code).toBe("integrity-violation");
    expect(hashError.message).toContain("content hash");

    // Evidence that belongs to the mission but is not linked to this run.
    store.createRun(makeRun(missionId, "run-d2"));
    store.commitAuthorizedTransition({ transition: makeTransition(missionId, "run-d2", "pending", "running") });
    const unlinked = makeObservation(missionId, "run-d2", "obs_unlinked", [makeRef(ev)]);
    const unlinkedError = captureError(() => store.recordReasoningRecords({ missionId, runId: "run-d2", records: [unlinked] }));
    expect(unlinkedError.code).toBe("integrity-violation");
    expect(unlinkedError.message).toContain("not linked to run");

    // Deriving from unlinked evidence is refused by reference integrity before the citation check.
    const derivedUnlinked = makeObservation(missionId, "run-d2", "obs_derived", [makeRef(ev)], [
      { nodeKind: "evidence", nodeId: ev.evidenceId, relation: "derived-from" },
    ]);
    const derivedError = captureError(() => store.recordReasoningRecords({ missionId, runId: "run-d2", records: [derivedUnlinked] }));
    expect(derivedError.code).toBe("integrity-violation");
    expect(derivedError.message).toContain("evidence-not-linked-to-run");

    expect(store.listReasoningRecords(missionId)).toEqual([]);
    store.close();
  });

  test("lets a reassessment run reference its ancestor's records without re-recording them", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-reason-e";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-e-parent");
    const ref = makeRef(ev);

    openRun(store, missionId, "run-e-parent", null);
    const original = makeObservation(missionId, "run-e-parent", "obs_original", [ref], [
      { nodeKind: "evidence", nodeId: ev.evidenceId, relation: "derived-from" },
    ]);
    store.recordReasoningRecords({ missionId, runId: "run-e-parent", records: [original] });
    finishRun(store, missionId, "run-e-parent", "completed");

    // The reassessment re-ingests the historical evidence and builds on the historical observation.
    openRun(store, missionId, "run-e-child", "run-e-parent");
    const reassessed = makeObservation(missionId, "run-e-child", "obs_reassessed", [ref], [
      { nodeKind: "observation", nodeId: "obs_original", relation: "derived-from" },
    ]);
    const result = store.recordReasoningRecords({ missionId, runId: "run-e-child", records: [reassessed] });

    expect(result.recorded).toEqual([reassessed]);
    expect(result.historicalReferences).toHaveLength(1);
    expect(result.historicalReferences[0]?.to).toEqual({
      nodeKind: "observation",
      nodeId: "obs_original",
      producingRunId: "run-e-parent",
    });

    // The historical record keeps its original producing run and content.
    expect(store.getReasoningRecord(missionId, "obs_original")).toEqual(original);
    expect(store.listReasoningRecords(missionId, "run-e-parent")).toEqual([original]);
    expect(store.listReasoningRecords(missionId, "run-e-child")).toEqual([original, reassessed]);
    expect(store.getReasoningNodeIndex(missionId).map((entry) => [entry.nodeId, entry.producingRunId])).toEqual([
      ["obs_reassessed", "run-e-child"],
      ["obs_original", "run-e-parent"],
    ]);

    // The child run references history; it may not re-record it as its own.
    const asOwn = makeObservation(missionId, "run-e-child", "obs_original", [ref], [
      { nodeKind: "evidence", nodeId: ev.evidenceId, relation: "derived-from" },
    ]);
    expect(captureCode(() => store.recordReasoningRecords({ missionId, runId: "run-e-child", records: [asOwn] }))).toBe(
      "reasoning-record-conflict",
    );
    // Replaying the stored record under the child run is a scope violation, not a new write.
    const replayed = captureError(() => store.recordReasoningRecords({ missionId, runId: "run-e-child", records: [original] }));
    expect(replayed.code).toBe("scope-mismatch");
    expect(replayed.message).toContain("producing-run-mismatch");
    expect(store.getReasoningRecord(missionId, "obs_original")).toEqual(original);
    store.close();
  });

  test("refuses references to runs that are not terminal ancestors", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-reason-f";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-f-x");
    const ref = makeRef(ev);
    const derived = (runId: string, id: string, target: string) =>
      makeObservation(missionId, runId, id, [ref], [{ nodeKind: "observation", nodeId: target, relation: "derived-from" }]);

    // A sibling run of the same mission, while the producing run is still active.
    openRun(store, missionId, "run-f-x", null);
    store.recordReasoningRecords({ missionId, runId: "run-f-x", records: [makeObservation(missionId, "run-f-x", "obs_x", [ref])] });
    openRun(store, missionId, "run-f-y", null);
    const sibling = captureError(() => store.recordReasoningRecords({ missionId, runId: "run-f-y", records: [derived("run-f-y", "obs_y", "obs_x")] }));
    expect(sibling.code).toBe("scope-mismatch");
    expect(sibling.message).toContain("unauthorized-cross-run-reference");

    // Terminal, but still not an ancestor of the referencing run.
    finishRun(store, missionId, "run-f-x", "completed");
    const terminalSibling = captureError(() =>
      store.recordReasoningRecords({ missionId, runId: "run-f-y", records: [derived("run-f-y", "obs_y", "obs_x")] }),
    );
    expect(terminalSibling.code).toBe("scope-mismatch");
    expect(terminalSibling.message).toContain("unauthorized-cross-run-reference");

    // A child run cannot even be created while its parent is non-terminal.
    openRun(store, missionId, "run-f-parent", null);
    store.recordReasoningRecords({
      missionId,
      runId: "run-f-parent",
      records: [makeObservation(missionId, "run-f-parent", "obs_parent", [ref])],
    });
    expect(captureCode(() => store.createRun(makeRun(missionId, "run-f-child", { parentRunId: "run-f-parent" })))).toBe(
      "invalid-transition",
    );

    // Once the parent completes, its child may reference the record.
    finishRun(store, missionId, "run-f-parent", "completed");
    openRun(store, missionId, "run-f-child", "run-f-parent");
    const accepted = store.recordReasoningRecords({
      missionId,
      runId: "run-f-child",
      records: [derived("run-f-child", "obs_child", "obs_parent")],
    });
    expect(accepted.historicalReferences).toHaveLength(1);
    expect(store.listReasoningRecords(missionId, "run-f-y")).toEqual([]);
    store.close();
  });

  test("rolls back the whole batch on an injected persistence failure", () => {
    let armed = false;
    const store = new MonolithStore({
      dbPath: ":memory:",
      faultInjector: (point) => {
        if (armed && point === "record-reasoning") {
          throw new Error("Injected failure at record-reasoning");
        }
      },
    });
    const missionId = "mission-reason-g";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-g1");
    openRun(store, missionId, "run-g1", null);
    const obsA = makeObservation(missionId, "run-g1", "obs_a", [makeRef(ev)], [{ nodeKind: "evidence", nodeId: ev.evidenceId, relation: "derived-from" }]);
    const obsB = makeObservation(missionId, "run-g1", "obs_b", [makeRef(ev)], [{ nodeKind: "observation", nodeId: "obs_a", relation: "derived-from" }]);

    armed = true;
    const error = captureError(() => store.recordReasoningRecords({ missionId, runId: "run-g1", records: [obsA, obsB] }));
    expect(error.code).toBe("storage-failure");

    // No record row, index entry or run link survived.
    expect(store.listReasoningRecords(missionId)).toEqual([]);
    expect(store.getReasoningNodeIndex(missionId)).toEqual([]);

    // The store is still usable and the same batch succeeds once the fault clears.
    armed = false;
    const retried = store.recordReasoningRecords({ missionId, runId: "run-g1", records: [obsA, obsB] });
    expect(retried.recorded).toEqual([obsA, obsB]);
    store.close();
  });

  test("adds the reasoning tables to an existing database without touching earlier data", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-monolith-reasoning-"));
    const dbPath = join(dir, "odyssey.sqlite");
    try {
      const missionId = "mission-reason-h";
      const ev = makeEvidence(missionId, "run-h1");
      const store1 = new MonolithStore({ dbPath });
      store1.createMission(makeMission(missionId));
      openRun(store1, missionId, "run-h1", null);
      store1.close();

      // Simulate a database written before M3.1A.1: no reasoning tables at all.
      const legacy = new Database(dbPath);
      legacy.exec("DROP TABLE reasoning_run_links; DROP TABLE reasoning_records;");
      legacy.close();

      const store2 = new MonolithStore({ dbPath });
      try {
        // Earlier milestone data is intact.
        expect(store2.listEvidence(missionId, "run-h1")).toHaveLength(1);
        expect(store2.getRun(missionId, "run-h1")?.state).toBe("running");
        expect(store2.getRunInspectionView(missionId, "run-h1")).not.toBeNull();

        // The additive tables exist and work on the migrated database.
        expect(store2.listReasoningRecords(missionId)).toEqual([]);
        const obs = makeObservation(missionId, "run-h1", "obs_h", [makeRef(ev)], [
          { nodeKind: "evidence", nodeId: ev.evidenceId, relation: "derived-from" },
        ]);
        expect(() => store2.recordReasoningRecords({ missionId, runId: "run-h1", records: [obs] })).not.toThrow();
        expect(store2.getReasoningRecord(missionId, "obs_h")).toEqual(obs);
      } finally {
        store2.close();
      }

      // A further connection finds the tables already in place (idempotent schema).
      const store3 = new MonolithStore({ dbPath });
      try {
        expect(store3.listReasoningRecords(missionId, "run-h1")).toEqual([store3.getReasoningRecord(missionId, "obs_h")]);
      } finally {
        store3.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
