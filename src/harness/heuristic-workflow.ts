// M3.1C heuristic runtime: validated persistence workflow. Evaluation is pure
// (src/reasoning/heuristic/); this function is the only supported way to persist its
// records. CHANDRA decides whether a record set may be trusted; MONOLITH re-checks
// reference integrity inside its own transaction. Nothing is written when validation fails.

import type {
  EvidenceRecord,
  FoundationalReasoningRecord,
  IsoTimestamp,
  LocatorSyntax,
  RunRecord,
} from "../contracts/index.ts";
import type { ReasoningRecordSetValidationDecision } from "../chandra/index.ts";
import type { ChandraSupervisor } from "../chandra/supervisor.ts";
import type { MonolithStore, RecordReasoningRecordsResult } from "../monolith/index.ts";

export class HeuristicWorkflowError extends Error {
  readonly code: "validation-rejected" = "validation-rejected";

  constructor(
    message: string,
    /** The CHANDRA decision that rejected the record set, including its audit record. */
    readonly decision: ReasoningRecordSetValidationDecision,
  ) {
    super(message);
    this.name = "HeuristicWorkflowError";
  }
}

export interface CommitHeuristicEvaluationInput {
  readonly store: MonolithStore;
  readonly supervisor: ChandraSupervisor;
  /** The run that produced the records. */
  readonly currentRun: RunRecord;
  /** New records of the current run, in dependency order. */
  readonly records: readonly FoundationalReasoningRecord[];
  /** Evidence linked to the current run (mission-scoped). */
  readonly scopedEvidence: readonly EvidenceRecord[];
  readonly locatorSyntax: LocatorSyntax;
  /** Decision timestamp for the CHANDRA audit record. */
  readonly now: IsoTimestamp;
  /**
   * Observes the CHANDRA decision for the record set, valid or not, before anything is
   * persisted or thrown. The harness uses it to persist the decision's audit record.
   */
  readonly onDecision?: (decision: ReasoningRecordSetValidationDecision) => void;
}

/**
 * Validate and persist the records of one heuristic evaluation.
 *
 * Historical records (for example features recorded by an earlier run) are not passed
 * again: CHANDRA resolves them through the mission's persisted node index and MONOLITH
 * links the current run to them.
 */
export function commitHeuristicEvaluation(input: CommitHeuristicEvaluationInput): RecordReasoningRecordsResult {
  const { store, supervisor, currentRun, records, scopedEvidence, locatorSyntax } = input;
  const missionId = currentRun.missionId;
  const runId = currentRun.runId;

  const runs = store.listRuns(missionId);
  const decision = supervisor.validateReasoningRecordSet({
    records,
    currentRun,
    lookupRun: (candidateRunId) => runs.find((run) => run.runId === candidateRunId) ?? null,
    knownNodes: store.getReasoningNodeIndex(missionId),
    // The heuristic runtime is deterministic: it never produces model-generated records.
    modelOriginatedNodeIds: new Set<string>(),
    scopedEvidence,
    locatorSyntax,
    now: input.now,
  });

  input.onDecision?.(decision);
  if (!decision.valid) {
    throw new HeuristicWorkflowError(
      `CHANDRA rejected the heuristic record set for run "${runId}" (${decision.code}): ${decision.reason}`,
      decision,
    );
  }

  return store.recordReasoningRecords({ missionId, runId, records: decision.records });
}
