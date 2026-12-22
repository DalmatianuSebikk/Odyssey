/**
 * MONOLITH knowledge ledger (M3.2B): the additive `knowledge_records` table,
 * atomic batch persistence together with the session's foundational records,
 * explicit permitted historical runs, first-write-wins immutability, mission
 * isolation, rollback on an injected fault and compatibility with an
 * M3.2A-shaped database that predates the table.
 */

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createEvidenceState,
  createQualitativeUncertainty,
  deriveOutcomeId,
  derivePersistentHypothesisId,
  derivePredictionId,
  deriveRelationshipId,
  hashCanonicalValue,
  sha256Digest,
  type AuditRecord,
  type AuthorizedTransition,
  type ContextLimits,
  type EvidenceRecord,
  type EvidenceReference,
  type HypothesisRecord,
  type HypothesisRelationshipRecord,
  type KnowledgeLedgerRecord,
  type MissionRecord,
  type ObservationAttribution,
  type PinnedRunSettings,
  type PredictionRecord,
  type PredictionTargetRecord,
  type RunRecord,
  type VerifiedOutcomeRecord,
} from "../../src/contracts/index.ts";
import { MonolithPersistenceError, MonolithStore } from "../../src/monolith/index.ts";

const NOW = "2026-12-15T12:00:00.000Z";
const RAW = '{"finding":"public-listener"}';
const LIMITS: ContextLimits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };
const FAMILY = "red-teaming" as const;

function makeMission(missionId: string): MissionRecord {
  return { missionId, title: "Knowledge mission", objective: "Persist knowledge records", createdAt: NOW, updatedAt: NOW, missionFamily: FAMILY };
}

function makePinned(): PinnedRunSettings {
  const allowedCapabilities: string[] = [];
  return {
    domainId: "operator-knowledge",
    domainRevision: "m3.2b",
    dcsVersion: "operator-knowledge",
    questionId: "listener-exposure",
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

function makeEvidence(missionId: string, runId: string, evidenceId: string, raw: string = RAW): EvidenceRecord {
  const contentHash = sha256Digest(raw);
  return {
    evidenceId,
    missionId,
    runId,
    artifactKind: "inventory",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash,
    byteLength: raw.length,
    rawContent: raw,
    provenance: {
      sourceId: `${evidenceId}.json`,
      sourcePath: `/fixtures/${evidenceId}.json`,
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: NOW,
      derivationLinks: [],
      relationships: [],
    },
  };
}

function makeRef(ev: EvidenceRecord, role?: EvidenceReference["role"]): EvidenceReference {
  return { evidenceId: ev.evidenceId, contentHash: ev.contentHash, locator: "", sourceId: ev.provenance.sourceId, ...(role !== undefined ? { role } : {}) };
}

const OPERATOR: ObservationAttribution = {
  sourceKind: "operator",
  operatorId: "operator-a",
  suppliedAt: NOW,
  verificationStatus: "unverified-operator-input",
};

/** Creates a run, moves it to `running` and links the given evidence artifacts to it. */
function openRun(store: MonolithStore, missionId: string, runId: string, parentRunId: string | null, evidence: EvidenceRecord[] = []): void {
  store.createRun(makeRun(missionId, runId, { parentRunId }));
  store.commitAuthorizedTransition({ transition: makeTransition(missionId, runId, "pending", "running") });
  for (const record of evidence) {
    store.ingestEvidence(missionId, runId, record);
  }
}

function finishRun(store: MonolithStore, missionId: string, runId: string): void {
  store.commitAuthorizedTransition({ transition: makeTransition(missionId, runId, "running", "completed") });
}

function hypothesis(missionId: string, runId: string, statement: string): HypothesisRecord {
  return {
    kind: "hypothesis",
    hypothesisId: derivePersistentHypothesisId({ missionId, domainId: "operator-knowledge", questionId: "listener-exposure", statement }),
    missionId,
    runId,
    domainId: "operator-knowledge",
    questionId: "listener-exposure",
    missionFamily: FAMILY,
    statement,
    domainLabel: null,
    status: "proposed",
    evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: false }),
    supportingObservationIds: [],
    contradictingObservationIds: [],
    evidenceRefs: [],
    gaps: [],
    uncertainty: createQualitativeUncertainty({ qualitativeLevel: "hypothesis", rationale: "Proposed, not yet assessed.", unavailableReason: "No assessment revision recorded." }),
    attribution: OPERATOR,
    limitations: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function relationship(missionId: string, runId: string, from: HypothesisRecord, to: HypothesisRecord, relation: HypothesisRelationshipRecord["relation"] = "competing"): HypothesisRelationshipRecord {
  return {
    kind: "hypothesis-relationship",
    relationshipId: deriveRelationshipId({ missionId, fromHypothesisId: from.hypothesisId, relation, toHypothesisId: to.hypothesisId }),
    missionId,
    runId,
    domainId: "operator-knowledge",
    fromHypothesisId: from.hypothesisId,
    toHypothesisId: to.hypothesisId,
    relation,
    rationale: "Both explain the same observation.",
    attribution: OPERATOR,
    recordedAt: NOW,
  };
}

function target(missionId: string, runId: string, hypothesisId: string | null = null): PredictionTargetRecord {
  return {
    kind: "prediction-target",
    targetId: `tgt_${missionId}`,
    missionId,
    runId,
    domainId: "operator-knowledge",
    missionFamily: FAMILY,
    questionId: "listener-exposure",
    eventDefinition: "The service listens on a public interface at the next verification.",
    evaluationPopulation: "Single service under mission scope.",
    verificationCriteria: "An inventory artifact shows the public listener binding.",
    temporalConditions: "Verified after the prediction is recorded.",
    hypothesisId,
    limitations: ["Single service; not a population estimate."],
    attribution: OPERATOR,
    recordedAt: NOW,
  };
}

function prediction(missionId: string, runId: string, targetId: string, evidence: EvidenceRecord[], probability: number, tick = 0): PredictionRecord {
  const modelVersion = { modelId: "operator-judgment", version: "1.0.0", lifecycleState: "candidate", parameterDigest: sha256Digest(`p=${probability}`) } as const;
  const record: Omit<PredictionRecord, "predictionId"> = {
    kind: "prediction-record",
    missionId,
    runId,
    domainId: "operator-knowledge",
    missionFamily: FAMILY,
    targetId,
    hypothesisId: null,
    assessmentRevisionId: null,
    calculationMode: "experimental",
    algorithm: { algorithmId: "operator-judgment", version: "1.0.0", category: "other" },
    modelVersion,
    cohort: null,
    uncertainty: {
      mode: "experimental",
      probabilityAvailable: true,
      probability,
      calibrated: false,
      modelVersion,
      parameterProvenance: "operator-supplied",
      assumptions: [],
      limitations: ["Uncalibrated operator judgment."],
    },
    assumptions: [],
    evidenceRefs: evidence.map((ev) => makeRef(ev, "available-at-prediction")),
    inputRefs: [],
    temporalIntegrity: { mode: "prospective", basis: "No outcome is recorded for this target yet." },
    recordedAt: new Date(Date.parse(NOW) + tick * 60_000).toISOString(),
  };
  return { predictionId: derivePredictionId(record), ...record };
}

function outcome(missionId: string, runId: string, targetId: string, ev: EvidenceRecord, tick = 1, correction: VerifiedOutcomeRecord["correction"] = null): VerifiedOutcomeRecord {
  const record: Omit<VerifiedOutcomeRecord, "outcomeId"> = {
    kind: "verified-outcome",
    missionId,
    runId,
    domainId: "operator-knowledge",
    missionFamily: FAMILY,
    targetId,
    outcomeStatus: correction === null ? "verified-positive" : "verified-negative",
    verificationSource: "operator-verified-artifact",
    verificationKind: "operator-declared",
    verificationMethod: "Read the inventory artifact.",
    verifiedBy: "operator-a",
    observedAt: NOW,
    evidenceRefs: [makeRef(ev, "verifies-outcome")],
    notes: "",
    limitations: [],
    correction,
    recordedAt: new Date(Date.parse(NOW) + tick * 60_000).toISOString(),
  };
  return { outcomeId: deriveOutcomeId(record), ...record };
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

describe("MONOLITH knowledge ledger (M3.2B)", () => {
  test("persists foundational and ledger records of one batch atomically and reads them back", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-k-a";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-a1", "ev_a");
    openRun(store, missionId, "run-a1", null, [ev]);
    const h1 = hypothesis(missionId, "run-a1", "The service is exposed to the public network.");
    const h2 = hypothesis(missionId, "run-a1", "The listener is restricted to an internal interface.");
    const rel = relationship(missionId, "run-a1", h1, h2);
    const tgt = target(missionId, "run-a1", h1.hypothesisId);
    const pred = prediction(missionId, "run-a1", tgt.targetId, [ev], 0.7);
    const result = store.recordKnowledgeBatch({
      missionId,
      runId: "run-a1",
      reasoningRecords: [h1, h2],
      ledgerRecords: [rel, tgt, pred],
      permittedHistoricalRunIds: [],
    });
    expect(result.reasoning.recorded).toEqual([h1, h2]);
    expect(result.knowledge.recorded).toEqual([rel, tgt, pred]);
    expect(result.knowledge.alreadyRecorded).toBe(0);
    expect(result.knowledge.historicalReferences).toEqual([]);

    // Read back in the order they were recorded.
    expect(store.listKnowledgeRecords(missionId)).toEqual([rel, tgt, pred]);
    expect(store.listKnowledgeRecords(missionId, "prediction-target")).toEqual([tgt]);
    expect(store.getKnowledgeRecord(missionId, pred.predictionId)).toEqual(pred);
    expect(store.getKnowledgeRecord(missionId, "missing")).toBeNull();
    const index = store.getKnowledgeLedgerIndex(missionId);
    expect(index.map((entry) => [entry.recordKind, entry.recordId, entry.targetId, entry.producingRunId])).toEqual([
      ["hypothesis-relationship", rel.relationshipId, null, "run-a1"],
      ["prediction-target", tgt.targetId, tgt.targetId, "run-a1"],
      ["prediction-record", pred.predictionId, tgt.targetId, "run-a1"],
    ]);
    // The ledger rows reference the producing run through a foreign key and are mission-partitioned.
    expect(store.listKnowledgeRecords("other-mission")).toEqual([]);
    expect(store.getKnowledgeLedgerIndex("other-mission")).toEqual([]);
    store.close();
  });

  test("treats an identical resubmission as a no-op and refuses a conflicting payload with the same identity", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-k-b";
    store.createMission(makeMission(missionId));
    const h1 = hypothesis(missionId, "run-b1", "Statement one.");
    const h2 = hypothesis(missionId, "run-b1", "Statement two.");
    openRun(store, missionId, "run-b1", null);
    store.recordKnowledgeBatch({ missionId, runId: "run-b1", reasoningRecords: [h1, h2], ledgerRecords: [relationship(missionId, "run-b1", h1, h2)], permittedHistoricalRunIds: [] });
    finishRun(store, missionId, "run-b1");

    // A later session restates the identical relationship (recorded under its own run): nothing new, nothing lost.
    openRun(store, missionId, "run-b2", "run-b1");
    const same = relationship(missionId, "run-b2", h1, h2);
    const repeated = store.recordKnowledgeBatch({ missionId, runId: "run-b2", reasoningRecords: [], ledgerRecords: [same], permittedHistoricalRunIds: ["run-b1"] });
    expect(repeated.knowledge.recorded).toEqual([]);
    expect(repeated.knowledge.alreadyRecorded).toBe(1);
    expect(repeated.knowledge.historicalReferences).toEqual([]);
    expect(store.listKnowledgeRecords(missionId)).toHaveLength(1);
    expect(store.listKnowledgeRecords(missionId)[0]!.runId).toBe("run-b1");

    // The same identity with a different rationale is a conflict with an immutable record.
    const conflicting: HypothesisRelationshipRecord = { ...same, rationale: "A different justification." };
    expect(captureCode(() => store.recordKnowledgeBatch({ missionId, runId: "run-b2", reasoningRecords: [], ledgerRecords: [conflicting], permittedHistoricalRunIds: ["run-b1"] }))).toBe("knowledge-record-conflict");

    // A genuinely new relationship (the reverse direction) is a new record with two historical references.
    const reverse = relationship(missionId, "run-b2", h2, h1);
    const added = store.recordKnowledgeBatch({ missionId, runId: "run-b2", reasoningRecords: [], ledgerRecords: [reverse], permittedHistoricalRunIds: ["run-b1"] });
    expect(added.knowledge.recorded).toEqual([reverse]);
    expect(added.knowledge.historicalReferences.map((reference) => [reference.toKind, reference.toId, reference.toProducingRunId])).toEqual([
      ["hypothesis", h2.hypothesisId, "run-b1"],
      ["hypothesis", h1.hypothesisId, "run-b1"],
    ]);
    expect(store.listKnowledgeRecords(missionId)).toHaveLength(2);
    store.close();
  });

  test("keeps prediction identities immutable: a new probability is a new record, never a replacement", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-k-c";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-c1", "ev_c");
    openRun(store, missionId, "run-c1", null, [ev]);
    const tgt = target(missionId, "run-c1");
    const first = prediction(missionId, "run-c1", tgt.targetId, [ev], 0.7, 0);
    store.recordKnowledgeBatch({ missionId, runId: "run-c1", reasoningRecords: [], ledgerRecords: [tgt, first], permittedHistoricalRunIds: [] });
    const second = prediction(missionId, "run-c1", tgt.targetId, [ev], 0.4, 1);
    expect(first.predictionId.startsWith("pred_")).toBe(true);
    expect(second.predictionId === first.predictionId).toBe(false);
    store.recordKnowledgeBatch({ missionId, runId: "run-c1", reasoningRecords: [], ledgerRecords: [second], permittedHistoricalRunIds: [] });
    const predictions = store.listKnowledgeRecords(missionId, "prediction-record") as PredictionRecord[];
    expect(predictions.map((record) => record.uncertainty.probability)).toEqual([0.7, 0.4]);
    expect(store.getKnowledgeRecord(missionId, first.predictionId)).toEqual(first);
    store.close();
  });

  test("rolls back the whole batch — foundational and ledger records — on an injected persistence failure", () => {
    let armed = false;
    const store = new MonolithStore({
      dbPath: ":memory:",
      faultInjector: (point) => {
        if (armed && point === "record-knowledge") {
          throw new Error("Injected failure at record-knowledge");
        }
      },
    });
    const missionId = "mission-k-d";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-d1", "ev_d");
    openRun(store, missionId, "run-d1", null, [ev]);
    const h1 = hypothesis(missionId, "run-d1", "Statement one.");
    const h2 = hypothesis(missionId, "run-d1", "Statement two.");
    const tgt = target(missionId, "run-d1", h1.hypothesisId);
    const pred = prediction(missionId, "run-d1", tgt.targetId, [ev], 0.7);
    const rel = relationship(missionId, "run-d1", h1, h2);
    const batch = { missionId, runId: "run-d1", reasoningRecords: [h1, h2] as const, ledgerRecords: [rel, tgt, pred] as const, permittedHistoricalRunIds: [] as string[] };

    armed = true;
    let error: MonolithPersistenceError | null = null;
    try {
      store.recordKnowledgeBatch(batch);
    } catch (err) {
      if (err instanceof MonolithPersistenceError) error = err;
      else throw err;
    }
    expect(error?.code).toBe("storage-failure");

    // Nothing of the batch survived: no hypothesis, no ledger row, no run link.
    expect(store.listReasoningRecords(missionId)).toEqual([]);
    expect(store.getReasoningNodeIndex(missionId)).toEqual([]);
    expect(store.listKnowledgeRecords(missionId)).toEqual([]);
    expect(store.getKnowledgeLedgerIndex(missionId)).toEqual([]);

    // The store stays usable and the same batch succeeds once the fault clears.
    armed = false;
    const retried = store.recordKnowledgeBatch(batch);
    expect(retried.reasoning.recorded).toEqual([h1, h2]);
    expect(retried.knowledge.recorded).toHaveLength(3);
    store.close();
  });

  test("verifies the explicit permitted historical runs: only terminal runs of the same mission qualify", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-k-e";
    const otherMission = "mission-k-other";
    store.createMission(makeMission(missionId));
    store.createMission(makeMission(otherMission));
    openRun(store, missionId, "run-e1", null);
    const h1 = hypothesis(missionId, "run-e1", "Statement one.");
    const h2 = hypothesis(missionId, "run-e1", "Statement two.");
    store.recordKnowledgeBatch({ missionId, runId: "run-e1", reasoningRecords: [h1, h2], ledgerRecords: [], permittedHistoricalRunIds: [] });

    // A live run of the mission is not a permitted historical run.
    openRun(store, missionId, "run-e2", null);
    expect(captureCode(() => store.recordKnowledgeBatch({ missionId, runId: "run-e2", reasoningRecords: [], ledgerRecords: [relationship(missionId, "run-e2", h1, h2)], permittedHistoricalRunIds: ["run-e1"] }))).toBe("scope-mismatch");
    expect(store.listKnowledgeRecords(missionId)).toEqual([]);

    // A terminal run of another mission is not a permitted historical run either.
    openRun(store, otherMission, "run-x1", null);
    finishRun(store, otherMission, "run-x1");
    expect(captureCode(() => store.recordKnowledgeBatch({ missionId, runId: "run-e2", reasoningRecords: [], ledgerRecords: [], permittedHistoricalRunIds: ["run-x1"] }))).toBe("scope-mismatch");

    finishRun(store, missionId, "run-e1");
    // Without the permission the reference to the earlier run is refused (fail closed).
    expect(captureCode(() => store.recordKnowledgeBatch({ missionId, runId: "run-e2", reasoningRecords: [], ledgerRecords: [relationship(missionId, "run-e2", h1, h2)], permittedHistoricalRunIds: [] }))).toBe("scope-mismatch");
    expect(store.listKnowledgeRecords(missionId)).toEqual([]);

    // With the permission the session references the earlier terminal run.
    const accepted = store.recordKnowledgeBatch({ missionId, runId: "run-e2", reasoningRecords: [], ledgerRecords: [relationship(missionId, "run-e2", h1, h2)], permittedHistoricalRunIds: ["run-e1"] });
    expect(accepted.knowledge.recorded).toHaveLength(1);
    expect(accepted.knowledge.historicalReferences.map((reference) => [reference.toKind, reference.toId, reference.toProducingRunId])).toEqual([
      ["hypothesis", h1.hypothesisId, "run-e1"],
      ["hypothesis", h2.hypothesisId, "run-e1"],
    ]);
    expect(store.listTerminalRunIds(missionId)).toEqual(["run-e1"]);
    store.close();
  });

  test("keeps terminal runs immutable and rejects cross-mission records before touching the ledger", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-k-f";
    const otherMission = "mission-k-other";
    store.createMission(makeMission(missionId));
    store.createMission(makeMission(otherMission));
    openRun(store, missionId, "run-f1", null);
    finishRun(store, missionId, "run-f1");
    const h = hypothesis(missionId, "run-f1", "Statement one.");
    expect(captureCode(() => store.recordKnowledgeBatch({ missionId, runId: "run-f1", reasoningRecords: [h], ledgerRecords: [], permittedHistoricalRunIds: [] }))).toBe("terminal-run-immutable");
    expect(captureCode(() => store.recordKnowledgeBatch({ missionId, runId: "run-missing", reasoningRecords: [h], ledgerRecords: [], permittedHistoricalRunIds: [] }))).toBe("run-not-found");

    // A record of another mission inside the batch is refused as a whole.
    openRun(store, missionId, "run-f2", "run-f1");
    const foreign = hypothesis(otherMission, "run-f2", "Statement one.");
    expect(captureCode(() => store.recordKnowledgeBatch({ missionId, runId: "run-f2", reasoningRecords: [h, foreign], ledgerRecords: [], permittedHistoricalRunIds: ["run-f1"] }))).toBe("scope-mismatch");
    const foreignTarget = target(otherMission, "run-f2");
    expect(captureCode(() => store.recordKnowledgeBatch({ missionId, runId: "run-f2", reasoningRecords: [], ledgerRecords: [foreignTarget], permittedHistoricalRunIds: ["run-f1"] }))).toBe("scope-mismatch");
    expect(store.listReasoningRecords(missionId)).toEqual([]);
    expect(store.listReasoningRecords(otherMission)).toEqual([]);
    expect(store.listKnowledgeRecords(otherMission)).toEqual([]);
    store.close();
  });

  test("keeps outcome corrections auditable: originals stay, the ledger index records the correction link", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-k-g";
    store.createMission(makeMission(missionId));
    const ev = makeEvidence(missionId, "run-g1", "ev_g", '{"scan":"public-port-open"}');
    openRun(store, missionId, "run-g1", null, [ev]);
    const tgt = target(missionId, "run-g1");
    const first = outcome(missionId, "run-g1", tgt.targetId, ev, 1);
    store.recordKnowledgeBatch({ missionId, runId: "run-g1", reasoningRecords: [], ledgerRecords: [tgt, first], permittedHistoricalRunIds: [] });
    const correction = outcome(missionId, "run-g1", tgt.targetId, ev, 2, { previousOutcomeId: first.outcomeId, reason: "The artifact showed a test binding." });
    store.recordKnowledgeBatch({ missionId, runId: "run-g1", reasoningRecords: [], ledgerRecords: [correction], permittedHistoricalRunIds: [] });

    const outcomes = store.listKnowledgeRecords(missionId, "verified-outcome") as VerifiedOutcomeRecord[];
    expect(outcomes.map((record) => [record.outcomeId, record.outcomeStatus])).toEqual([
      [first.outcomeId, "verified-positive"],
      [correction.outcomeId, "verified-negative"],
    ]);
    expect(correction.correction?.previousOutcomeId).toBe(first.outcomeId);
    expect(store.getKnowledgeRecord(missionId, first.outcomeId)).toEqual(first);
    const index = store.getKnowledgeLedgerIndex(missionId);
    expect(index.map((entry) => [entry.recordId, entry.correctsOutcomeId])).toEqual([
      [tgt.targetId, null],
      [first.outcomeId, null],
      [correction.outcomeId, first.outcomeId],
    ]);
    // Correcting an outcome that is already corrected is refused.
    const second = outcome(missionId, "run-g1", tgt.targetId, ev, 3, { previousOutcomeId: first.outcomeId, reason: "Again." });
    expect(captureCode(() => store.recordKnowledgeBatch({ missionId, runId: "run-g1", reasoningRecords: [], ledgerRecords: [second], permittedHistoricalRunIds: [] }))).toBe("integrity-violation");
    // A correction of the correction (the current head) is accepted.
    const third = outcome(missionId, "run-g1", tgt.targetId, ev, 4, { previousOutcomeId: correction.outcomeId, reason: "Re-read the artifact." });
    store.recordKnowledgeBatch({ missionId, runId: "run-g1", reasoningRecords: [], ledgerRecords: [third], permittedHistoricalRunIds: [] });
    expect(store.listKnowledgeRecords(missionId, "verified-outcome")).toHaveLength(3);
    store.close();
  });

  test("opens an M3.2A-shaped database additively: the ledger table is created and existing records stay readable", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-m32b-migrate-"));
    const dbPath = join(dir, "m32a.sqlite");
    try {
      const missionId = "mission-k-legacy";
      const first = new MonolithStore({ dbPath });
      first.createMission(makeMission(missionId));
      openRun(first, missionId, "run-legacy", null);
      const legacyHypothesis = hypothesis(missionId, "run-legacy", "Legacy statement.");
      first.recordReasoningRecords({ missionId, runId: "run-legacy", records: [legacyHypothesis] });
      finishRun(first, missionId, "run-legacy");
      first.close();

      // Reduce the database to its M3.2A shape: no knowledge ledger yet.
      const raw = new Database(dbPath);
      raw.exec("DROP INDEX IF EXISTS idx_knowledge_records_mission_kind; DROP INDEX IF EXISTS idx_knowledge_records_mission_target; DROP TABLE knowledge_records;");
      const before = raw.query("SELECT count(*) AS n FROM sqlite_master WHERE name = 'knowledge_records'").get() as { n: number };
      expect(before.n).toBe(0);
      raw.close();

      const reopened = new MonolithStore({ dbPath });
      const probe = new Database(dbPath);
      const after = probe.query("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'knowledge_records'").get() as { n: number };
      probe.close();
      expect(after.n).toBe(1);

      // Existing rows are unchanged and readable.
      expect(reopened.getReasoningRecord(missionId, legacyHypothesis.hypothesisId)).toEqual(legacyHypothesis);
      expect(reopened.getRun(missionId, "run-legacy")?.state).toBe("completed");
      expect(reopened.listKnowledgeRecords(missionId)).toEqual([]);

      // A new session can build on the pre-existing record.
      openRun(reopened, missionId, "run-new", "run-legacy");
      const fresh = hypothesis(missionId, "run-new", "Fresh statement.");
      const result = reopened.recordKnowledgeBatch({
        missionId,
        runId: "run-new",
        reasoningRecords: [fresh],
        ledgerRecords: [relationship(missionId, "run-new", legacyHypothesis, fresh, "alternative")],
        permittedHistoricalRunIds: ["run-legacy"],
      });
      expect(result.reasoning.recorded).toEqual([fresh]);
      expect(result.knowledge.recorded).toHaveLength(1);
      expect(result.knowledge.historicalReferences.length).toBe(1);
      expect(reopened.listKnowledgeRecords(missionId) as KnowledgeLedgerRecord[]).toHaveLength(1);
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
