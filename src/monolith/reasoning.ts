/**
 * MONOLITH reasoning-record persistence (M3.1A.1).
 *
 * Internal SQL helpers behind the `MonolithStore` reasoning methods. Additive,
 * strictly mission-partitioned tables following the existing conventions:
 * `payload_json` records, an immutable producing-run column plus a run link
 * table (as with evidence), one transaction per write, and integrity verified
 * inside that transaction before anything is written. Records are immutable:
 * the first write wins and an identical re-derivation is a no-op.
 *
 * Reference integrity, run lineage and cycle detection are delegated to the
 * pure contracts validator. This module only assembles the mission-scoped node
 * index from SQLite; it never reads another mission's rows, so a reference to a
 * foreign record surfaces as a dangling reference inside the mission boundary.
 */

import type { Database } from "bun:sqlite";
import {
  RECORD_KIND_TO_NODE_KIND,
  canonicalJson,
  getReasoningNodeId,
  isTerminalRunState,
  reasoningRecordSemanticDigest,
  resolvePermittedHistoricalRuns,
  upstreamDerivationRefs,
  validateReasoningRecordIntegrity,
  type EvidenceId,
  type FoundationalReasoningRecord,
  type HistoricalReasoningReference,
  type MissionId,
  type ReasoningNodeIndexEntry,
  type ReasoningRecordNodeIndexEntry,
  type RunId,
  type RunRecord,
  type RunState,
  type Sha256Digest,
  type ValidationIssue,
} from "../contracts/index.ts";
import { MonolithPersistenceError } from "./errors.ts";

/** SQLite bound-parameter batches; far below every supported host variable limit. */
const SQL_PARAMETER_CHUNK = 500;

interface RunLineageRow {
  readonly run_id: string;
  readonly mission_id: string;
  readonly parent_run_id: string | null;
  readonly state: string;
}

interface ReasoningRecordRow {
  readonly mission_id: string;
  readonly node_id: string;
  readonly node_kind: string;
  readonly producing_run_id: string;
  readonly content_hash: string;
  readonly chain_hypothesis_id: string | null;
  readonly chain_revision_number: number | null;
  readonly payload_json: string;
  readonly recorded_at: string;
}

interface EvidenceIndexRow {
  readonly evidence_id: string;
  readonly run_id: string;
  readonly content_hash: string;
  readonly linked: number;
}

type LineageRun = Pick<RunRecord, "runId" | "missionId" | "parentRunId" | "state">;

export interface RecordReasoningRecordsInput {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly records: readonly FoundationalReasoningRecord[];
  /**
   * M3.2B knowledge sessions: explicit earlier terminal runs of this mission
   * whose records may be referenced, replacing the ancestor-chain lineage.
   * Every run is verified inside the write transaction. Undefined keeps the
   * lineage rule.
   */
  readonly permittedHistoricalRunIds?: readonly RunId[];
}

export interface RecordReasoningRecordsResult {
  /** Records newly persisted by this call. */
  readonly recorded: readonly FoundationalReasoningRecord[];
  /** Batch records already persisted with identical semantic content (left untouched). */
  readonly alreadyRecorded: number;
  /** References from this batch to records produced by ancestor runs. */
  readonly historicalReferences: readonly HistoricalReasoningReference[];
}

function* chunk(values: readonly string[]): Generator<string[]> {
  for (let index = 0; index < values.length; index += SQL_PARAMETER_CHUNK) {
    yield values.slice(index, index + SQL_PARAMETER_CHUNK);
  }
}

function placeholders(count: number): string {
  return new Array<string>(count).fill("?").join(", ");
}

/** Run row scoped to one mission; runs of other missions are not visible. */
export function readRunLineage(db: Database, missionId: MissionId, runId: RunId): LineageRun | null {
  const row = db
    .query<RunLineageRow>("SELECT run_id, mission_id, parent_run_id, state FROM runs WHERE mission_id = ? AND run_id = ?")
    .get(missionId, runId);
  return row
    ? {
        runId: row.run_id,
        missionId: row.mission_id,
        parentRunId: row.parent_run_id,
        state: row.state as RunState,
      }
    : null;
}

function mapReasoningIndexRow(row: ReasoningRecordRow): ReasoningRecordNodeIndexEntry {
  return {
    nodeKind: RECORD_KIND_TO_NODE_KIND[row.node_kind as keyof typeof RECORD_KIND_TO_NODE_KIND],
    nodeId: row.node_id,
    missionId: row.mission_id,
    producingRunId: row.producing_run_id,
    semanticDigest: row.content_hash as Sha256Digest,
    chain:
      row.chain_hypothesis_id !== null && row.chain_revision_number !== null
        ? { hypothesisId: row.chain_hypothesis_id, revisionNumber: row.chain_revision_number }
        : null,
  };
}

/**
 * Known nodes relevant to a batch, read from this mission only: the batch's own
 * ids, its referenced reasoning records and the evidence it cites (with the
 * evidence's link status for the current run).
 */
export function loadReasoningScopeNodes(
  db: Database,
  input: {
    readonly missionId: MissionId;
    readonly currentRunId: RunId;
    readonly records: readonly FoundationalReasoningRecord[];
  },
): ReasoningNodeIndexEntry[] {
  const reasoningIds = new Set<string>();
  const evidenceIds = new Set<EvidenceId>();
  for (const record of input.records) {
    reasoningIds.add(getReasoningNodeId(record));
    for (const ref of upstreamDerivationRefs(record)) {
      if (ref.nodeKind === "evidence") {
        evidenceIds.add(ref.nodeId);
      } else {
        reasoningIds.add(ref.nodeId);
      }
    }
    for (const ref of record.evidenceRefs) {
      evidenceIds.add(ref.evidenceId);
    }
  }
  return loadScopeNodesByIds(db, { missionId: input.missionId, currentRunId: input.currentRunId, reasoningIds, evidenceIds });
}

/**
 * Reasoning-record and evidence index rows for explicit id sets, read from
 * one mission only. Evidence rows carry their link status for `currentRunId`.
 * Shared by reasoning batches (M3.1A.1) and knowledge batches (M3.2B).
 */
export function loadScopeNodesByIds(
  db: Database,
  input: {
    readonly missionId: MissionId;
    readonly currentRunId: RunId;
    readonly reasoningIds: ReadonlySet<string>;
    readonly evidenceIds: ReadonlySet<EvidenceId>;
  },
): ReasoningNodeIndexEntry[] {
  const nodes: ReasoningNodeIndexEntry[] = [];
  for (const ids of chunk([...input.reasoningIds])) {
    const rows = db
      .query<ReasoningRecordRow>(
        `SELECT * FROM reasoning_records WHERE mission_id = ? AND node_id IN (${placeholders(ids.length)})`,
      )
      .all(input.missionId, ...ids);
    nodes.push(...rows.map(mapReasoningIndexRow));
  }
  for (const ids of chunk([...input.evidenceIds])) {
    const rows = db
      .query<EvidenceIndexRow>(
        `SELECT e.evidence_id, e.run_id, e.content_hash,
                EXISTS (
                  SELECT 1 FROM evidence_run_links AS l
                  WHERE l.mission_id = e.mission_id AND l.evidence_id = e.evidence_id AND l.run_id = ?
                ) AS linked
         FROM evidence_records AS e
         WHERE e.mission_id = ? AND e.evidence_id IN (${placeholders(ids.length)})`,
      )
      .all(input.currentRunId, input.missionId, ...ids);
    for (const row of rows) {
      nodes.push({
        nodeKind: "evidence",
        nodeId: row.evidence_id,
        missionId: input.missionId,
        producingRunId: row.run_id,
        contentHash: row.content_hash as Sha256Digest,
        linkedToCurrentRun: row.linked === 1,
      });
    }
  }
  return nodes;
}

/**
 * Every cited evidence record must be linked to the current run and carry the
 * cited content hash (write-time re-check, mirroring claim citation verification).
 */
export function verifyReasoningEvidenceInTx(
  db: Database,
  missionId: MissionId,
  runId: RunId,
  records: readonly FoundationalReasoningRecord[],
): void {
  const stmt = db.query<{ content_hash: string }>(
    `SELECT e.content_hash
     FROM evidence_records AS e
     JOIN evidence_run_links AS l
       ON l.mission_id = e.mission_id AND l.evidence_id = e.evidence_id
     WHERE l.mission_id = ? AND l.run_id = ? AND l.evidence_id = ?`,
  );
  for (const record of records) {
    const nodeId = getReasoningNodeId(record);
    for (const ref of record.evidenceRefs) {
      const row = stmt.get(missionId, runId, ref.evidenceId);
      if (!row) {
        throw new MonolithPersistenceError(
          "integrity-violation",
          `${record.kind} "${nodeId}" cites evidence "${ref.evidenceId}", which is not linked to run "${runId}" in mission "${missionId}".`,
        );
      }
      if (row.content_hash !== ref.contentHash) {
        throw new MonolithPersistenceError(
          "integrity-violation",
          `${record.kind} "${nodeId}" cites evidence "${ref.evidenceId}" with content hash ${ref.contentHash}, but the persisted evidence has ${row.content_hash}.`,
        );
      }
    }
  }
}

const SCOPE_ISSUE_CODES: readonly string[] = [
  "mission-scope-mismatch",
  "cross-mission-reference",
  "cross-mission-evidence-reference",
  "unauthorized-cross-run-reference",
  "producing-run-mismatch",
];

/**
 * Explicit permitted historical runs (M3.2B knowledge sessions): every run
 * must be a terminal run of the same mission, so a session can never borrow
 * the records of a live run or of another mission. Fails closed.
 */
export function verifyPermittedHistoricalRunsInTx(
  db: Database,
  missionId: MissionId,
  runIds: readonly RunId[],
): ReadonlySet<RunId> {
  const stmt = db.query<{ readonly state: string }>("SELECT state FROM runs WHERE mission_id = ? AND run_id = ?");
  const permitted = new Set<RunId>();
  for (const runId of runIds) {
    const row = stmt.get(missionId, runId);
    if (!row || !isTerminalRunState(row.state as RunState)) {
      throw new MonolithPersistenceError(
        "scope-mismatch",
        `Permitted historical run "${runId}" is not a terminal run of mission "${missionId}".`,
      );
    }
    permitted.add(runId);
  }
  return permitted;
}

function integrityError(runId: RunId, issues: readonly ValidationIssue[]): MonolithPersistenceError {
  const codes = [...new Set(issues.map((issue) => issue.code))];
  const detail = issues[0] ? ` ${issues[0].message}` : "";
  if (issues.some((issue) => SCOPE_ISSUE_CODES.includes(issue.code))) {
    return new MonolithPersistenceError(
      "scope-mismatch",
      `Reasoning records for run "${runId}" fall outside the mission or run scope: ${codes.join(", ")}.${detail}`,
    );
  }
  if (codes.every((code) => code === "reasoning-record-conflict")) {
    return new MonolithPersistenceError(
      "reasoning-record-conflict",
      `Reasoning records for run "${runId}" conflict with immutable persisted records: ${codes.join(", ")}.${detail}`,
    );
  }
  return new MonolithPersistenceError(
    "integrity-violation",
    `Reasoning records for run "${runId}" failed reference integrity: ${codes.join(", ")}.${detail}`,
  );
}

/** Persistence timestamp; hypotheses carry `createdAt`/`updatedAt` instead of `recordedAt`. */
function recordedAtOf(record: FoundationalReasoningRecord): string {
  return "recordedAt" in record ? record.recordedAt : record.updatedAt;
}

function insertReasoningRecordInTx(db: Database, record: FoundationalReasoningRecord): void {
  const chain =
    record.kind === "assessment-revision"
      ? { hypothesisId: record.hypothesisId, revisionNumber: record.revisionNumber }
      : { hypothesisId: null, revisionNumber: null };
  db.run(
    `INSERT INTO reasoning_records (
       mission_id, node_id, node_kind, producing_run_id, content_hash,
       chain_hypothesis_id, chain_revision_number, payload_json, recorded_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    record.missionId,
    getReasoningNodeId(record),
    // The column stores the record kind (the schema's CHECK constraint lists record kinds);
    // the node index below maps it to the node kind used by reference integrity.
    record.kind,
    record.runId,
    reasoningRecordSemanticDigest(record),
    chain.hypothesisId,
    chain.revisionNumber,
    canonicalJson(record),
    recordedAtOf(record),
  );
}

function linkReasoningNodesInTx(db: Database, missionId: MissionId, runId: RunId, nodeIds: Iterable<string>): void {
  const stmt = db.query("INSERT OR IGNORE INTO reasoning_run_links (mission_id, run_id, node_id) VALUES (?, ?, ?)");
  for (const nodeId of nodeIds) {
    stmt.run(missionId, runId, nodeId);
  }
}

/**
 * Validates and persists one batch inside the caller's transaction. Either the
 * whole batch is written or nothing is. Returns the newly persisted records.
 * `current` is the non-terminal run row of `input.runId`, read by the caller.
 */
export function recordReasoningRecordsInTx(
  db: Database,
  input: RecordReasoningRecordsInput,
  inputLineage: LineageRun,
): RecordReasoningRecordsResult {
  const current: LineageRun = {
    runId: input.runId,
    missionId: input.missionId,
    parentRunId: inputLineage.parentRunId,
    state: inputLineage.state,
  };
  let permittedHistoricalRunIds: ReadonlySet<RunId>;
  if (input.permittedHistoricalRunIds !== undefined) {
    permittedHistoricalRunIds = verifyPermittedHistoricalRunsInTx(db, input.missionId, input.permittedHistoricalRunIds);
  } else {
    const lineage = resolvePermittedHistoricalRuns({
      currentRun: current,
      lookupRun: (ancestorId) => readRunLineage(db, input.missionId, ancestorId),
    });
    if (lineage.truncated) {
      throw new MonolithPersistenceError(
        "integrity-violation",
        `Run "${input.runId}" has an ancestor chain deeper than the verifiable limit; historical references cannot be authorized.`,
      );
    }
    permittedHistoricalRunIds = lineage.permittedRunIds;
  }

  const integrity = validateReasoningRecordIntegrity(input.records, {
    missionId: input.missionId,
    currentRunId: input.runId,
    permittedHistoricalRunIds,
    knownNodes: loadReasoningScopeNodes(db, {
      missionId: input.missionId,
      currentRunId: input.runId,
      records: input.records,
    }),
  });
  if (!integrity.valid) {
    throw integrityError(input.runId, integrity.issues);
  }
  verifyReasoningEvidenceInTx(db, input.missionId, input.runId, input.records);

  for (const record of integrity.newRecords) {
    insertReasoningRecordInTx(db, record);
  }
  // The current run is linked to what it produced and to every persisted record it references.
  const linked = new Set<string>(input.records.map(getReasoningNodeId));
  for (const ref of integrity.resolvedReferences) {
    if (ref.to.nodeKind !== "evidence") {
      linked.add(ref.to.nodeId);
    }
  }
  linkReasoningNodesInTx(db, input.missionId, input.runId, linked);

  return {
    recorded: integrity.newRecords,
    alreadyRecorded: input.records.length - integrity.newRecords.length,
    historicalReferences: integrity.historicalReferences,
  };
}

/** One reasoning record by node id, or null. */
export function selectReasoningRecord(
  db: Database,
  missionId: MissionId,
  nodeId: string,
): FoundationalReasoningRecord | null {
  const row = db
    .query<ReasoningRecordRow>("SELECT * FROM reasoning_records WHERE mission_id = ? AND node_id = ?")
    .get(missionId, nodeId);
  return row ? (JSON.parse(row.payload_json) as FoundationalReasoningRecord) : null;
}

/**
 * Reasoning records of a mission. With `runId`, the records produced by that
 * run or referenced by it (through `reasoning_run_links`), oldest first.
 */
export function selectReasoningRecords(
  db: Database,
  missionId: MissionId,
  runId?: RunId,
): FoundationalReasoningRecord[] {
  const rows =
    runId === undefined
      ? db
          .query<ReasoningRecordRow>(
            `SELECT * FROM reasoning_records
             WHERE mission_id = ?
             ORDER BY recorded_at ASC, node_kind ASC, node_id ASC`,
          )
          .all(missionId)
      : db
          .query<ReasoningRecordRow>(
            `SELECT r.* FROM reasoning_records AS r
             JOIN reasoning_run_links AS l
               ON l.mission_id = r.mission_id AND l.node_id = r.node_id
             WHERE l.mission_id = ? AND l.run_id = ?
             ORDER BY r.recorded_at ASC, r.node_kind ASC, r.node_id ASC`,
          )
          .all(missionId, runId);
  return rows.map((row) => JSON.parse(row.payload_json) as FoundationalReasoningRecord);
}

/** Persisted reasoning-record index of one mission (evidence is listed via `listEvidence`). */
export function selectReasoningNodeIndex(db: Database, missionId: MissionId): ReasoningRecordNodeIndexEntry[] {
  return db
    .query<ReasoningRecordRow>(
      `SELECT * FROM reasoning_records
       WHERE mission_id = ?
       ORDER BY producing_run_id ASC, node_kind ASC, node_id ASC`,
    )
    .all(missionId)
    .map(mapReasoningIndexRow);
}
