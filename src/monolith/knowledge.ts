/**
 * MONOLITH knowledge-ledger persistence (M3.2B).
 *
 * Internal SQL helpers behind the `MonolithStore.recordKnowledgeBatch` and
 * ledger read methods. Additive, strictly mission-partitioned table following
 * the existing conventions: `payload_json` records, an immutable producing-run
 * column, one transaction per write, and reference integrity verified inside
 * that transaction before anything is written. Records are immutable: the
 * first write wins and an identical re-recording is a no-op.
 *
 * Hypotheses and assessment revisions are foundational reasoning records and
 * stay in `reasoning_records`; only the learning-plane ledger (relationships,
 * targets, predictions, outcomes) lives in `knowledge_records`.
 */

import type { Database } from "bun:sqlite";
import {
  canonicalJson,
  getKnowledgeRecordId,
  isTerminalRunState,
  knowledgeRecordSemanticDigest,
  knowledgeRecordTargetId,
  validateKnowledgeLedgerIntegrity,
  type EvidenceId,
  type EvidenceNodeIndexEntry,
  type FoundationalReasoningRecord,
  type KnowledgeLedgerIndexEntry,
  type KnowledgeLedgerRecord,
  type KnowledgeLedgerRecordKind,
  type KnowledgeReference,
  type MissionId,
  type ReasoningRecordNodeIndexEntry,
  type RunId,
  type RunState,
  type Sha256Digest,
  type ValidationIssue,
} from "../contracts/index.ts";
import { MonolithPersistenceError } from "./errors.ts";
import { loadScopeNodesByIds } from "./reasoning.ts";

interface KnowledgeRecordRow {
  readonly mission_id: string;
  readonly record_id: string;
  readonly record_kind: string;
  readonly producing_run_id: string;
  readonly target_id: string | null;
  readonly corrects_outcome_id: string | null;
  readonly content_hash: string;
  readonly payload_json: string;
  readonly recorded_at: string;
}

export interface RecordKnowledgeLedgerResult {
  /** Records newly persisted by this call. */
  readonly recorded: readonly KnowledgeLedgerRecord[];
  /** Batch records already persisted with identical semantic content (left untouched). */
  readonly alreadyRecorded: number;
  /** References from this batch to records of earlier runs. */
  readonly historicalReferences: readonly KnowledgeReference[];
}

const KNOWLEDGE_SCOPE_ISSUE_CODES: readonly string[] = [
  "mission-scope-mismatch",
  "cross-mission-reference",
  "cross-mission-evidence-reference",
  "unauthorized-cross-run-reference",
  "producing-run-mismatch",
];

function knowledgeIntegrityError(runId: RunId, issues: readonly ValidationIssue[]): MonolithPersistenceError {
  const codes = [...new Set(issues.map((issue) => issue.code))];
  const detail = issues[0] ? ` ${issues[0].message}` : "";
  if (issues.some((issue) => KNOWLEDGE_SCOPE_ISSUE_CODES.includes(issue.code))) {
    return new MonolithPersistenceError(
      "scope-mismatch",
      `Knowledge records for run "${runId}" fall outside the mission or run scope: ${codes.join(", ")}.${detail}`,
    );
  }
  if (codes.every((code) => code === "knowledge-record-conflict")) {
    return new MonolithPersistenceError(
      "knowledge-record-conflict",
      `Knowledge records for run "${runId}" conflict with immutable persisted records: ${codes.join(", ")}.${detail}`,
    );
  }
  return new MonolithPersistenceError(
    "integrity-violation",
    `Knowledge records for run "${runId}" failed reference integrity: ${codes.join(", ")}.${detail}`,
  );
}

function correctsOutcomeIdOf(record: KnowledgeLedgerRecord): string | null {
  return record.kind === "verified-outcome" ? (record.correction?.previousOutcomeId ?? null) : null;
}

/** Referenced reasoning-record and evidence ids of a ledger batch. */
function referencedIds(records: readonly KnowledgeLedgerRecord[]): {
  readonly reasoningIds: Set<string>;
  readonly evidenceIds: Set<EvidenceId>;
} {
  const reasoningIds = new Set<string>();
  const evidenceIds = new Set<EvidenceId>();
  const addEvidence = (refs: readonly { readonly evidenceId: string }[]): void => {
    for (const ref of refs) {
      evidenceIds.add(ref.evidenceId);
    }
  };
  for (const record of records) {
    switch (record.kind) {
      case "hypothesis-relationship":
        reasoningIds.add(record.fromHypothesisId);
        reasoningIds.add(record.toHypothesisId);
        break;
      case "prediction-target":
        if (record.hypothesisId !== null) {
          reasoningIds.add(record.hypothesisId);
        }
        break;
      case "prediction-record":
        if (record.hypothesisId !== null) {
          reasoningIds.add(record.hypothesisId);
        }
        if (record.assessmentRevisionId !== null) {
          reasoningIds.add(record.assessmentRevisionId);
        }
        for (const ref of record.inputRefs) {
          if (ref.nodeKind !== "evidence") {
            reasoningIds.add(ref.nodeId);
          }
        }
        addEvidence(record.evidenceRefs);
        break;
      case "verified-outcome":
        addEvidence(record.evidenceRefs);
        break;
    }
  }
  return { reasoningIds, evidenceIds };
}

/** Run ids of the terminal runs of one mission (the session's permitted history). */
export function listTerminalRunIds(db: Database, missionId: MissionId): RunId[] {
  return db
    .query<{ readonly run_id: string; readonly state: string }>(
      "SELECT run_id, state FROM runs WHERE mission_id = ? ORDER BY created_at ASC, run_id ASC",
    )
    .all(missionId)
    .filter((row) => isTerminalRunState(row.state as RunState))
    .map((row) => row.run_id);
}

/**
 * Validates and persists one ledger batch inside the caller's transaction,
 * after the session's foundational records (`reasoningRecords`) of the same
 * batch have been written. Either the whole batch is written or nothing is.
 */
export function recordKnowledgeLedgerInTx(
  db: Database,
  input: {
    readonly missionId: MissionId;
    readonly runId: RunId;
    readonly records: readonly KnowledgeLedgerRecord[];
    /** Foundational records of the same batch, already written in this transaction. */
    readonly reasoningRecords: readonly FoundationalReasoningRecord[];
  },
  permittedHistoricalRunIds: ReadonlySet<RunId>,
): RecordKnowledgeLedgerResult {
  const { reasoningIds, evidenceIds } = referencedIds(input.records);
  const scopeNodes = loadScopeNodesByIds(db, {
    missionId: input.missionId,
    currentRunId: input.runId,
    reasoningIds,
    evidenceIds,
  });
  const integrity = validateKnowledgeLedgerIntegrity(input.records, {
    missionId: input.missionId,
    currentRunId: input.runId,
    permittedHistoricalRunIds,
    knownNodes: scopeNodes.filter(
      (node): node is ReasoningRecordNodeIndexEntry => node.nodeKind !== "evidence",
    ),
    knownEvidence: scopeNodes.filter((node): node is EvidenceNodeIndexEntry => node.nodeKind === "evidence"),
    knownLedger: selectKnowledgeLedgerIndex(db, input.missionId),
  });
  if (!integrity.valid) {
    throw knowledgeIntegrityError(input.runId, integrity.issues);
  }

  const insert = db.query(
    `INSERT INTO knowledge_records (
       mission_id, record_id, record_kind, producing_run_id, target_id, corrects_outcome_id,
       content_hash, payload_json, recorded_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const record of integrity.newRecords) {
    insert.run(
      record.missionId,
      getKnowledgeRecordId(record),
      record.kind,
      record.runId,
      knowledgeRecordTargetId(record),
      correctsOutcomeIdOf(record),
      knowledgeRecordSemanticDigest(record),
      canonicalJson(record),
      record.recordedAt,
    );
  }

  return {
    recorded: integrity.newRecords,
    alreadyRecorded: integrity.alreadyRecorded.length,
    historicalReferences: integrity.historicalReferences,
  };
}

function mapLedgerIndexRow(row: KnowledgeRecordRow): KnowledgeLedgerIndexEntry {
  return {
    recordKind: row.record_kind as KnowledgeLedgerRecordKind,
    recordId: row.record_id,
    missionId: row.mission_id,
    producingRunId: row.producing_run_id,
    semanticDigest: row.content_hash as Sha256Digest,
    targetId: row.target_id,
    correctsOutcomeId: row.corrects_outcome_id,
  };
}

/** Persisted ledger index of one mission. */
export function selectKnowledgeLedgerIndex(db: Database, missionId: MissionId): KnowledgeLedgerIndexEntry[] {
  return db
    .query<KnowledgeRecordRow>(
      "SELECT * FROM knowledge_records WHERE mission_id = ? ORDER BY recorded_at ASC, rowid ASC",
    )
    .all(missionId)
    .map(mapLedgerIndexRow);
}

/** One ledger record by record id, or null. */
export function selectKnowledgeRecord(db: Database, missionId: MissionId, recordId: string): KnowledgeLedgerRecord | null {
  const row = db
    .query<KnowledgeRecordRow>("SELECT * FROM knowledge_records WHERE mission_id = ? AND record_id = ?")
    .get(missionId, recordId);
  return row ? (JSON.parse(row.payload_json) as KnowledgeLedgerRecord) : null;
}

/** Ledger records of one mission, optionally one kind: oldest first, then in the order they were recorded. */
export function selectKnowledgeRecords(
  db: Database,
  missionId: MissionId,
  recordKind?: KnowledgeLedgerRecordKind,
): KnowledgeLedgerRecord[] {
  const rows =
    recordKind === undefined
      ? db
          .query<KnowledgeRecordRow>("SELECT * FROM knowledge_records WHERE mission_id = ? ORDER BY recorded_at ASC, rowid ASC")
          .all(missionId)
      : db
          .query<KnowledgeRecordRow>(
            `SELECT * FROM knowledge_records WHERE mission_id = ? AND record_kind = ?
             ORDER BY recorded_at ASC, rowid ASC`,
          )
          .all(missionId, recordKind);
  return rows.map((row) => JSON.parse(row.payload_json) as KnowledgeLedgerRecord);
}
