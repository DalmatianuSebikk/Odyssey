/**
 * Pure cross-record reference integrity for foundational reasoning records (M3.1A.1).
 *
 * Guarantees inside one mission:
 *  - every reference between evidence, observations, features, heuristic
 *    evaluations, reasoning results, hypotheses and assessment revisions resolves
 *    to a known node of a permitted kind (no dangling references);
 *  - cross-mission references and unauthorized cross-run references are rejected;
 *  - evidence derivation is acyclic under bounded multi-hop detection;
 *  - assessment revision chains are linear and append-only.
 *
 * Evidence derivation is distinguished from general graph relationships:
 *   causal relations      = derived-from | normalized-from | evaluated-from | revises
 *   assertional relations = supports | contradicts
 * Only causal edges are cycle-checked. Assertional edges, declared statistical
 * dependencies, behavioural state models and future automata may legitimately
 * contain cycles and are never rejected for that reason here.
 *
 * Pure value validation only: the caller supplies the persisted node index
 * (MONOLITH and CHANDRA compose it). No filesystem, database or network access.
 */

import {
  ACYCLIC_DERIVATION_RELATIONS,
  ASSERTIONAL_RELATIONS,
  RECORD_KIND_TO_NODE_KIND,
  getReasoningNodeId,
  reasoningRecordSemanticDigest,
  upstreamDerivationRefs,
  type DerivationRelation,
  type FoundationalReasoningRecord,
  type FoundationalReasoningRecordKind,
  type ReasoningNodeKind,
} from "./reasoning.ts";
import type {
  EvidenceId,
  EvidenceRecord,
  MissionId,
  RunId,
  Sha256Digest,
  ValidationIssue,
} from "./types.ts";
import { isTerminalRunState, type RunRecord } from "./types.ts";

// ---------------------------------------------------------------------------
// Node index supplied by the persistence or policy boundary
// ---------------------------------------------------------------------------

/** Chain position of an assessment revision. */
export interface ReasoningChainInfo {
  readonly hypothesisId: string;
  readonly revisionNumber: number;
}

/** Persisted evidence artifact as seen by the reference graph. */
export interface EvidenceNodeIndexEntry {
  readonly nodeKind: "evidence";
  readonly nodeId: EvidenceId;
  readonly missionId: MissionId;
  /** Run that originally ingested the artifact; immutable. */
  readonly producingRunId: RunId;
  readonly contentHash: Sha256Digest;
  /** True when the current run holds an `evidence_run_links` row for this artifact. */
  readonly linkedToCurrentRun: boolean;
}

/** Persisted foundational reasoning record as seen by the reference graph. */
export interface ReasoningRecordNodeIndexEntry {
  readonly nodeKind: Exclude<ReasoningNodeKind, "evidence">;
  readonly nodeId: string;
  readonly missionId: MissionId;
  /** Run that originally produced the record; immutable. */
  readonly producingRunId: RunId;
  /** Semantic digest of the persisted payload (volatile fields excluded). */
  readonly semanticDigest: Sha256Digest | null;
  /** Present for assessment revisions only. */
  readonly chain: ReasoningChainInfo | null;
}

export type ReasoningNodeIndexEntry = EvidenceNodeIndexEntry | ReasoningRecordNodeIndexEntry;

/** Index entry for an evidence artifact, by default one linked to the current run. */
export function toEvidenceNodeIndexEntry(
  record: EvidenceRecord,
  linkedToCurrentRun = true,
): EvidenceNodeIndexEntry {
  return {
    nodeKind: "evidence",
    nodeId: record.evidenceId,
    missionId: record.missionId,
    producingRunId: record.runId,
    contentHash: record.contentHash,
    linkedToCurrentRun,
  };
}

/** Index entry for a not-yet-persisted record (its producing run is its own `runId`). */
export function toReasoningNodeIndexEntry(
  record: FoundationalReasoningRecord,
): ReasoningRecordNodeIndexEntry {
  return {
    nodeKind: RECORD_KIND_TO_NODE_KIND[record.kind],
    nodeId: getReasoningNodeId(record),
    missionId: record.missionId,
    producingRunId: record.runId,
    semanticDigest: reasoningRecordSemanticDigest(record),
    chain:
      record.kind === "assessment-revision"
        ? { hypothesisId: record.hypothesisId, revisionNumber: record.revisionNumber }
        : null,
  };
}

// ---------------------------------------------------------------------------
// Scope, limits and results
// ---------------------------------------------------------------------------

export interface ReasoningReferenceScope {
  readonly missionId: MissionId;
  /** Run that is producing/referencing records now. */
  readonly currentRunId: RunId;
  /** Ancestor runs whose records the current run may reference (see `resolvePermittedHistoricalRuns`). */
  readonly permittedHistoricalRunIds: ReadonlySet<RunId>;
  /**
   * Persisted nodes relevant to the write (the validator only resolves against what is supplied).
   * Built from this mission only: records of other missions are never probed, so a
   * reference to a foreign record surfaces as a dangling reference inside the mission boundary.
   */
  readonly knownNodes: readonly ReasoningNodeIndexEntry[];
}

export interface ReasoningIntegrityLimits {
  /** Maximum nodes visited by derivation cycle detection; exceeding it fails closed. */
  readonly maxTraversalNodes: number;
}

export const DEFAULT_REASONING_INTEGRITY_LIMITS: ReasoningIntegrityLimits = {
  maxTraversalNodes: 10_000,
};

export interface ReasoningNodeRef {
  readonly kind: FoundationalReasoningRecordKind;
  readonly id: string;
}

export interface ResolvedReasoningReference {
  readonly from: ReasoningNodeRef;
  readonly to: Pick<ReasoningNodeIndexEntry, "nodeKind" | "nodeId" | "producingRunId">;
  readonly relation: DerivationRelation;
  readonly causal: boolean;
}

/** A reference from the current run to a node produced by a permitted ancestor run. */
export interface HistoricalReasoningReference {
  readonly from: ReasoningNodeRef;
  readonly to: Pick<ReasoningNodeIndexEntry, "nodeKind" | "nodeId" | "producingRunId">;
  readonly relation: DerivationRelation;
}

export interface DerivationCycle {
  /** Node keys `"kind:id"` forming the cycle; the first key is repeated at the end. */
  readonly path: readonly string[];
}

export interface ReasoningIntegrityResult {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
  /** Deduplicated records that are not yet persisted. Meaningful only when `valid` is true. */
  readonly newRecords: readonly FoundationalReasoningRecord[];
  /** Every resolved reference, for run linking. */
  readonly resolvedReferences: readonly ResolvedReasoningReference[];
  readonly historicalReferences: readonly HistoricalReasoningReference[];
  readonly cycles: readonly DerivationCycle[];
}

// ---------------------------------------------------------------------------
// Historical run lineage
// ---------------------------------------------------------------------------

export interface HistoricalRunLineage {
  readonly permittedRunIds: ReadonlySet<RunId>;
  /** True when the ancestry was cut off at the depth limit; deeper ancestors are NOT permitted. */
  readonly truncated: boolean;
  /** First ancestor that was not permitted (unknown, foreign mission or not terminal), if any. */
  readonly blockedAt: RunId | null;
}

export const MAX_RUN_LINEAGE_DEPTH = 64;

type LineageRun = Pick<RunRecord, "runId" | "missionId" | "parentRunId" | "state">;

/**
 * Ancestor runs whose reasoning records the current run may reference: the
 * `parentRunId` chain of the same mission, stopping at the first ancestor that
 * is missing, belongs to another mission or is not terminal. Fails closed when
 * the chain is deeper than `maxDepth`.
 */
export function resolvePermittedHistoricalRuns(input: {
  readonly currentRun: Pick<RunRecord, "missionId" | "parentRunId">;
  readonly lookupRun: (runId: RunId) => LineageRun | null;
  readonly maxDepth?: number;
}): HistoricalRunLineage {
  const maxDepth = input.maxDepth ?? MAX_RUN_LINEAGE_DEPTH;
  const permitted = new Set<RunId>();
  let cursor: RunId | null = input.currentRun.parentRunId;
  let blockedAt: RunId | null = null;
  let depth = 0;
  while (cursor !== null && depth < maxDepth) {
    const ancestor = input.lookupRun(cursor);
    if (
      ancestor === null ||
      ancestor.missionId !== input.currentRun.missionId ||
      !isTerminalRunState(ancestor.state)
    ) {
      blockedAt = cursor;
      cursor = null;
      break;
    }
    permitted.add(ancestor.runId);
    cursor = ancestor.parentRunId;
    depth += 1;
  }
  return {
    permittedRunIds: permitted,
    truncated: cursor !== null,
    blockedAt,
  };
}

// ---------------------------------------------------------------------------
// Reference grammar
// ---------------------------------------------------------------------------

/** Permitted target kinds per relation. */
const RELATION_TARGET_KINDS: Readonly<Record<DerivationRelation, readonly ReasoningNodeKind[]>> = {
  "derived-from": ["evidence", "observation", "reasoning-result", "heuristic-evaluation"],
  "normalized-from": ["observation"],
  "evaluated-from": [
    "evidence",
    "observation",
    "feature",
    "reasoning-result",
    "heuristic-evaluation",
    "hypothesis",
  ],
  revises: ["assessment-revision"],
  supports: [
    "observation",
    "feature",
    "heuristic-evaluation",
    "reasoning-result",
    "hypothesis",
    "assessment-revision",
  ],
  contradicts: [
    "observation",
    "feature",
    "heuristic-evaluation",
    "reasoning-result",
    "hypothesis",
    "assessment-revision",
  ],
};

/** Records whose reference fields are explicit `DerivationRef[]` lists (computation inputs). */
const EXPLICIT_INPUT_RECORD_KINDS: readonly FoundationalReasoningRecordKind[] = [
  "observation",
  "reasoning-result",
];

function nodeKey(nodeKind: ReasoningNodeKind, nodeId: string): string {
  return `${nodeKind}:${nodeId}`;
}

interface BatchNode {
  readonly record: FoundationalReasoningRecord;
  readonly entry: ReasoningRecordNodeIndexEntry;
}

// ---------------------------------------------------------------------------
// Validator
// ---------------------------------------------------------------------------

/**
 * Validate a write batch of foundational reasoning records against the mission's
 * persisted node index.
 *
 * Records are immutable and first-write-wins: re-submitting an identical record
 * is idempotent (dropped from `newRecords`); the same node id with different
 * semantic content is a `reasoning-record-conflict`.
 *
 * Cycle detection covers the causal edges of the batch. Persisted nodes are not
 * re-traversed: every persisted node was validated against strictly earlier
 * nodes when it was written and is immutable afterwards, so it can never reach a
 * node written later. A derivation cycle therefore lies entirely inside the
 * batch and is found by traversing the batch alone.
 */
export function validateReasoningRecordIntegrity(
  records: readonly FoundationalReasoningRecord[],
  scope: ReasoningReferenceScope,
  limits: ReasoningIntegrityLimits = DEFAULT_REASONING_INTEGRITY_LIMITS,
): ReasoningIntegrityResult {
  const issues: ValidationIssue[] = [];

  const known = new Map<string, ReasoningNodeIndexEntry>();
  const knownRecords = new Map<string, ReasoningRecordNodeIndexEntry>();
  const knownById = new Map<string, ReasoningRecordNodeIndexEntry>();
  for (const entry of scope.knownNodes) {
    if (entry.missionId !== scope.missionId) {
      issues.push({
        code: "known-node-outside-mission",
        message: `Known node ${entry.nodeKind}:${entry.nodeId} is outside mission "${scope.missionId}".`,
      });
    }
    known.set(nodeKey(entry.nodeKind, entry.nodeId), entry);
    if (entry.nodeKind !== "evidence") {
      knownRecords.set(nodeKey(entry.nodeKind, entry.nodeId), entry);
      knownById.set(entry.nodeId, entry);
    }
  }

  // 1. Admit records into the batch (scope, producing run, idempotency, conflicts).
  const batch = new Map<string, BatchNode>();
  const batchById = new Map<string, BatchNode>();
  const newRecords: FoundationalReasoningRecord[] = [];
  for (const record of records) {
    if (!Object.hasOwn(RECORD_KIND_TO_NODE_KIND, record.kind)) {
      issues.push({
        code: "unsupported-record-kind",
        message: `Record kind "${String(record.kind)}" is not a foundational reasoning record.`,
      });
      continue;
    }
    let entry: ReasoningRecordNodeIndexEntry;
    try {
      entry = toReasoningNodeIndexEntry(record);
    } catch {
      issues.push({
        code: "unserializable-reasoning-record",
        message: `${record.kind} record is not canonically serializable (non-finite or unsupported value).`,
      });
      continue;
    }
    if (record.missionId !== scope.missionId) {
      issues.push({
        code: "mission-scope-mismatch",
        message: `${record.kind} "${entry.nodeId}" belongs to mission "${record.missionId}", not "${scope.missionId}".`,
      });
      continue;
    }
    if (record.runId !== scope.currentRunId) {
      issues.push({
        code: "producing-run-mismatch",
        message: `${record.kind} "${entry.nodeId}" was produced by run "${record.runId}" and cannot be recorded by run "${scope.currentRunId}"; reference it instead of re-recording it.`,
      });
      continue;
    }
    const key = nodeKey(entry.nodeKind, entry.nodeId);
    const persisted = knownRecords.get(key);
    if (persisted !== undefined) {
      if (persisted.semanticDigest !== entry.semanticDigest) {
        issues.push({
          code: "reasoning-record-conflict",
          message: `${record.kind} "${entry.nodeId}" already exists with different semantic content; records are immutable.`,
        });
        continue;
      }
      // Identical re-submission of a persisted node: nothing new to write.
      batch.set(key, { record, entry });
      continue;
    }
    const earlier = batchById.get(entry.nodeId);
    if (earlier !== undefined) {
      if (earlier.entry.nodeKind !== entry.nodeKind) {
        issues.push({
          code: "node-kind-conflict",
          message: `Node id "${entry.nodeId}" is used by both a ${earlier.entry.nodeKind} and a ${entry.nodeKind} node.`,
        });
      } else if (earlier.entry.semanticDigest !== entry.semanticDigest) {
        issues.push({
          code: "reasoning-record-conflict",
          message: `Two ${record.kind} records share id "${entry.nodeId}" with different semantic content.`,
        });
      }
      continue;
    }
    const otherKind = knownById.get(entry.nodeId);
    if (otherKind !== undefined) {
      issues.push({
        code: "node-kind-conflict",
        message: `Node id "${entry.nodeId}" is already used by a persisted ${otherKind.nodeKind} node.`,
      });
      continue;
    }
    batch.set(key, { record, entry });
    batchById.set(entry.nodeId, { record, entry });
    newRecords.push(record);
  }

  // 2. Resolve every upstream reference.
  const resolvedReferences: ResolvedReasoningReference[] = [];
  const historicalReferences: HistoricalReasoningReference[] = [];
  for (const node of batch.values()) {
    const { record, entry } = node;
    const from: ReasoningNodeRef = { kind: record.kind, id: entry.nodeId };
    const explicitInputs = EXPLICIT_INPUT_RECORD_KINDS.includes(record.kind);
    for (const ref of upstreamDerivationRefs(record)) {
      if (explicitInputs && ASSERTIONAL_RELATIONS.includes(ref.relation)) {
        issues.push({
          code: "invalid-derivation-relation",
          message: `${record.kind} "${entry.nodeId}" lists assertional relation "${ref.relation}" as a computation input; inputs use causal relations only.`,
        });
        continue;
      }
      if (!RELATION_TARGET_KINDS[ref.relation].includes(ref.nodeKind)) {
        issues.push({
          code: "invalid-derivation-target-kind",
          message: `${record.kind} "${entry.nodeId}" uses relation "${ref.relation}" towards a ${ref.nodeKind} node, which is not a permitted target kind.`,
        });
        continue;
      }
      const targetKey = nodeKey(ref.nodeKind, ref.nodeId);
      const target = batch.get(targetKey)?.entry ?? known.get(targetKey);
      if (target === undefined) {
        issues.push({
          code: "dangling-reference",
          message: `${record.kind} "${entry.nodeId}" references ${ref.nodeKind} "${ref.nodeId}", which is neither persisted in this mission nor part of this batch.`,
        });
        continue;
      }
      if (target.missionId !== scope.missionId) {
        issues.push({
          code: "cross-mission-reference",
          message: `${record.kind} "${entry.nodeId}" references ${ref.nodeKind} "${ref.nodeId}" from another mission.`,
        });
        continue;
      }
      if (target.nodeKind === "evidence") {
        if (!target.linkedToCurrentRun) {
          issues.push({
            code: "evidence-not-linked-to-run",
            message: `${record.kind} "${entry.nodeId}" references evidence "${ref.nodeId}" that is not linked to run "${scope.currentRunId}".`,
          });
          continue;
        }
      } else if (
        target.producingRunId !== scope.currentRunId &&
        !scope.permittedHistoricalRunIds.has(target.producingRunId)
      ) {
        issues.push({
          code: "unauthorized-cross-run-reference",
          message: `${record.kind} "${entry.nodeId}" references ${ref.nodeKind} "${ref.nodeId}" produced by run "${target.producingRunId}", which is neither the current run nor a permitted ancestor run.`,
        });
        continue;
      }
      const causal = ACYCLIC_DERIVATION_RELATIONS.includes(ref.relation);
      const to = {
        nodeKind: target.nodeKind,
        nodeId: target.nodeId,
        producingRunId: target.producingRunId,
      };
      resolvedReferences.push({ from, to, relation: ref.relation, causal });
      if (target.producingRunId !== scope.currentRunId) {
        historicalReferences.push({ from, to, relation: ref.relation });
      }
    }
  }

  // 3. Revision chains: linear, append-only, same hypothesis.
  const knownRevisionsByHypothesis = new Map<string, ReasoningRecordNodeIndexEntry[]>();
  for (const entry of knownRecords.values()) {
    if (entry.chain !== null) {
      const list = knownRevisionsByHypothesis.get(entry.chain.hypothesisId) ?? [];
      list.push(entry);
      knownRevisionsByHypothesis.set(entry.chain.hypothesisId, list);
    }
  }
  const batchRevisionNumbers = new Map<string, Set<number>>();
  for (const node of batch.values()) {
    if (node.record.kind !== "assessment-revision") {
      continue;
    }
    const record = node.record;
    const hypothesisId = record.hypothesisId;
    const numbers = batchRevisionNumbers.get(hypothesisId) ?? new Set<number>();
    if (numbers.has(record.revisionNumber)) {
      issues.push({
        code: "duplicate-revision-number",
        message: `Two assessment revisions claim number ${record.revisionNumber} for hypothesis "${hypothesisId}".`,
      });
    }
    numbers.add(record.revisionNumber);
    batchRevisionNumbers.set(hypothesisId, numbers);
    for (const knownRevision of knownRevisionsByHypothesis.get(hypothesisId) ?? []) {
      if (
        knownRevision.nodeId !== record.revisionId &&
        knownRevision.chain !== null &&
        knownRevision.chain.revisionNumber >= record.revisionNumber
      ) {
        issues.push({
          code: "revision-number-not-monotonic",
          message: `Assessment revision ${record.revisionNumber} for hypothesis "${hypothesisId}" does not follow persisted revision ${knownRevision.chain.revisionNumber}.`,
        });
      }
    }
    if (record.previousRevisionId !== null) {
      const previousKey = nodeKey("assessment-revision", record.previousRevisionId);
      const previous = batch.get(previousKey)?.entry ?? known.get(previousKey);
      if (previous !== undefined && previous.nodeKind === "assessment-revision") {
        if (previous.chain === null || previous.chain.hypothesisId !== hypothesisId) {
          issues.push({
            code: "revision-chain-hypothesis-mismatch",
            message: `Assessment revision "${record.revisionId}" chains previous revision "${record.previousRevisionId}" of a different hypothesis.`,
          });
        } else if (previous.chain.revisionNumber !== record.revisionNumber - 1) {
          issues.push({
            code: "revision-chain-number-mismatch",
            message: `Assessment revision ${record.revisionNumber} must chain revision ${record.revisionNumber - 1}, not ${previous.chain.revisionNumber}.`,
          });
        }
      }
    }
  }

  // 4. Bounded multi-hop cycle detection over the batch's causal edges.
  const adjacency = new Map<string, string[]>();
  for (const resolved of resolvedReferences) {
    if (!resolved.causal) {
      continue;
    }
    const toKey = nodeKey(resolved.to.nodeKind, resolved.to.nodeId);
    if (!batch.has(toKey)) {
      continue;
    }
    const fromKey = nodeKey(RECORD_KIND_TO_NODE_KIND[resolved.from.kind], resolved.from.id);
    const edges = adjacency.get(fromKey) ?? [];
    edges.push(toKey);
    adjacency.set(fromKey, edges);
  }
  const GREY = 1;
  const BLACK = 2;
  const cycles: DerivationCycle[] = [];
  const color = new Map<string, number>();
  let visited = 0;
  let limitExceeded = false;
  for (const start of adjacency.keys()) {
    if (limitExceeded) {
      break;
    }
    if (color.has(start)) {
      continue;
    }
    const stack: { key: string; nextIndex: number }[] = [{ key: start, nextIndex: 0 }];
    const path: string[] = [start];
    color.set(start, GREY);
    visited += 1;
    while (stack.length > 0) {
      if (visited > limits.maxTraversalNodes) {
        limitExceeded = true;
        break;
      }
      const top = stack[stack.length - 1];
      if (top === undefined) {
        break;
      }
      const edges = adjacency.get(top.key) ?? [];
      const next = edges[top.nextIndex];
      if (next === undefined) {
        color.set(top.key, BLACK);
        path.pop();
        stack.pop();
        continue;
      }
      top.nextIndex += 1;
      const state = color.get(next);
      if (state === undefined) {
        color.set(next, GREY);
        visited += 1;
        path.push(next);
        stack.push({ key: next, nextIndex: 0 });
      } else if (state === GREY) {
        cycles.push({ path: [...path.slice(path.indexOf(next)), next] });
      }
    }
  }
  if (limitExceeded) {
    issues.push({
      code: "derivation-traversal-limit-exceeded",
      message: `Derivation cycle detection exceeded the bounded limit of ${limits.maxTraversalNodes} nodes; refusing to record an unverifiable derivation graph.`,
    });
  }
  for (const cycle of cycles) {
    issues.push({
      code: "derivation-cycle",
      message: `Evidence derivation must be acyclic; cycle found: ${cycle.path.join(" -> ")}.`,
    });
  }

  return {
    valid: issues.length === 0,
    issues,
    newRecords,
    resolvedReferences,
    historicalReferences,
    cycles,
  };
}
