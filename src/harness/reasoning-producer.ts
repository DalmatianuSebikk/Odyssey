import {
  deriveStableId,
  getReasoningNodeId,
  type AuditRecord,
  type EvidenceRecord,
  type FoundationalReasoningRecord,
  type IsoTimestamp,
  type RunRecord,
  type UnsupportedRepresentationRecord,
} from "../contracts/index.ts";
import type { ChandraSupervisor } from "../chandra/supervisor.ts";
import type { DomainCapability } from "../discovery/index.ts";
import { MonolithPersistenceError, type MonolithStore } from "../monolith/index.ts";
import { createHeuristicSession, type HeuristicRegistry } from "../reasoning/index.ts";
import type { MissionFamily } from "../contracts/index.ts";
import { commitHeuristicEvaluation, HeuristicWorkflowError } from "./heuristic-workflow.ts";

/**
 * Outcome of the optional reasoning-producer step of a run (M3.1E).
 *
 * - `not-integrated`: the domain declares no producer; nothing ran.
 * - `nothing-to-record`: the producer derived no observation from the committed evidence.
 * - `recorded`: CHANDRA accepted the record set and MONOLITH stored it.
 * - `rejected`: CHANDRA rejected the record set. Nothing was persisted.
 * - `not-applicable`: the mission family is outside the producer's declared applicability.
 *   Nothing was recorded.
 * - `failed`: the optional computation did not complete. Nothing was persisted.
 */
export type ReasoningProducerStepState =
  | "not-integrated"
  | "nothing-to-record"
  | "recorded"
  | "rejected"
  | "not-applicable"
  | "failed";

export interface ReasoningProducerStepInput {
  /** Mission family read from the mission record; null when unspecified. */
  readonly missionFamily?: MissionFamily | null;
  /** The domain question the run assesses. */
  readonly questionId: string;
  readonly store: MonolithStore;
  readonly supervisor: ChandraSupervisor;
  readonly heuristicRegistry: HeuristicRegistry;
  /** The running run that produces the records. */
  readonly run: RunRecord;
  readonly domain: Pick<DomainCapability, "declaration" | "reasoningProducer">;
  /** Evidence committed to the run (mission-scoped). */
  readonly evidence: readonly EvidenceRecord[];
  readonly unsupportedRepresentations: readonly UnsupportedRepresentationRecord[];
  readonly now: IsoTimestamp;
}

/**
 * How a producer failure is classified.
 * - "optional-computation-failure": the optional computation did not complete. The run is unaffected.
 * - "record-validation-failure": CHANDRA rejected the record set for structural or reference-integrity reasons.
 * - "evidence-integrity-conflict": CHANDRA rejected the set because an evidence reference conflicted with
 *   the evidence admitted to the run.
 * - "mandatory-policy-violation": CHANDRA rejected the set for mission scope, attribution or lineage policy.
 * A rejected record set is never persisted and is never supplied to HAL or SAL as evidence.
 */
export type ReasoningFailureClass =
  | "optional-computation-failure"
  | "record-validation-failure"
  | "evidence-integrity-conflict"
  | "mandatory-policy-violation";

const MANDATORY_POLICY_CODES: ReadonlySet<string> = new Set([
  "mission-scope-mismatch",
  "attribution-source-spoofing",
  "missing-trusted-model-identity",
  "unknown-model-originated-record",
  "historical-lineage-truncated",
]);

/** Classifies the decision code of a rejected reasoning record set. */
export function classifyReasoningRejection(code: string): ReasoningFailureClass {
  if (MANDATORY_POLICY_CODES.has(code)) return "mandatory-policy-violation";
  if (code.startsWith("evidence-") || code === "cross-mission-evidence-reference") {
    return "evidence-integrity-conflict";
  }
  return "record-validation-failure";
}

function classifyOutcome(
  state: ReasoningProducerStepState,
  evaluationStatus: string | null,
  code: string | null,
): ReasoningFailureClass | null {
  if (state === "failed") return "optional-computation-failure";
  if (state === "rejected" && code !== null) return classifyReasoningRejection(code);
  // A persisted evaluation with any other status is an honest outcome, not a failure.
  if (state === "recorded" && evaluationStatus === "optional-subsystem-failed") {
    return "optional-computation-failure";
  }
  return null;
}

export interface ReasoningProducerStepResult {
  readonly state: ReasoningProducerStepState;
  readonly producerId: string | null;
  readonly heuristicId: string | null;
  /** Status of the evaluation the runtime produced, when one was evaluated. */
  readonly evaluationStatus: string | null;
  /** CHANDRA decision code of a rejected record set. */
  readonly code: string | null;
  readonly reason: string | null;
  /** Classification of a failed or rejected computation; null when nothing failed. */
  readonly failureClass: ReasoningFailureClass | null;
}

/**
 * Derive, evaluate, validate and persist the reasoning records of a run.
 *
 * The domain's producer restates what its offline assessment already established; this step
 * owns the heuristic runtime session, the CHANDRA validation boundary and MONOLITH
 * persistence. It changes no assessment outcome of the run.
 *
 * Failure policy:
 *
 * - A missing value (the runtime did not compute) is a record, not a failure of the run.
 * - A rejected record set is an integrity decision: nothing is persisted, the CHANDRA
 *   decision (including its audit record) is kept, and the run continues.
 * - Any other exception of this optional computation is recorded as a denied audit entry
 *   with reason code `optional-subsystem-failed`; the run continues.
 * - A MONOLITH persistence error is rethrown for the runner's persistence-failure path.
 */
export function runReasoningProducerStep(input: ReasoningProducerStepInput): ReasoningProducerStepResult {
  const { run, domain } = input;
  const producer = domain.reasoningProducer;
  if (producer === undefined) {
    return {
      state: "not-integrated",
      producerId: null,
      heuristicId: null,
      evaluationStatus: null,
      failureClass: null,
      code: null,
      reason: null,
    };
  }

  let heuristicId: string | null = null;
  try {
    const derivation = producer.derive({
      missionId: run.missionId,
      runId: run.runId,
      questionId: input.questionId,
      evidence: input.evidence,
      unsupportedRepresentations: input.unsupportedRepresentations,
      recordedAt: input.now,
    });
    heuristicId = derivation.heuristic.heuristicId;
    if (derivation.observations.length === 0) {
      return outcome("nothing-to-record", producer.producerId, heuristicId, null, null, null);
    }

    const missionFamily = input.missionFamily ?? null;
    const familyExcluded =
      missionFamily !== null &&
      producer.applicableMissionFamilies !== "all" &&
      !producer.applicableMissionFamilies.includes(missionFamily);
    if (familyExcluded || (missionFamily === null && producer.unspecifiedMissionFamily === "skip")) {
      return outcome(
        "not-applicable",
        producer.producerId,
        heuristicId,
        null,
        null,
        missionFamily === null
          ? "The mission family is unspecified and this producer does not evaluate unspecified-family missions."
          : `This producer does not apply to mission family "${missionFamily}".`,
      );
    }

    const session = createHeuristicSession({
      registry: input.heuristicRegistry,
      missionId: run.missionId,
      runId: run.runId,
      domainId: domain.declaration.domainId,
      missionFamily,
      allowUnspecifiedMissionFamily: missionFamily === null,
      recordedAt: input.now,
    });
    const output = session.evaluate(derivation.heuristic, derivation.features);
    // The runtime returns a computed evaluation inside `records`. An evaluation it did not
    // compute is returned separately; it is persisted too, so a missing value stays visible.
    const evaluationReturned = output.records.some(
      (record) => getReasoningNodeId(record) === output.evaluation.evaluationId,
    );
    const records: readonly FoundationalReasoningRecord[] = [
      ...derivation.observations,
      ...derivation.features,
      ...output.records,
      ...(evaluationReturned ? [] : [output.evaluation]),
    ];
    commitHeuristicEvaluation({
      store: input.store,
      supervisor: input.supervisor,
      currentRun: run,
      records,
      scopedEvidence: input.evidence,
      locatorSyntax: domain.declaration.locatorSyntax,
      now: input.now,
      onDecision: (decision) => {
        input.store.recordAudit(decision.audit);
      },
    });
    return outcome("recorded", producer.producerId, heuristicId, output.evaluation.status, null, null);
  } catch (error) {
    if (error instanceof HeuristicWorkflowError) {
      // Nothing is persisted. CHANDRA's own deny audit was already recorded through `onDecision`;
      // this entry adds the failure class so integrity, evidence and policy outcomes stay distinct.
      input.store.recordAudit(rejectionAudit(input, producer.producerId, heuristicId, error));
      return outcome("rejected", producer.producerId, heuristicId, null, error.decision.code, error.message);
    }
    if (error instanceof MonolithPersistenceError) {
      throw error;
    }
    const reason = error instanceof Error ? error.message : String(error);
    input.store.recordAudit(optionalFailureAudit(input, producer.producerId, heuristicId, reason, error));
    return outcome("failed", producer.producerId, heuristicId, null, "optional-subsystem-failed", reason);
  }
}

function outcome(
  state: ReasoningProducerStepState,
  producerId: string,
  heuristicId: string | null,
  evaluationStatus: string | null,
  code: string | null,
  reason: string | null,
): ReasoningProducerStepResult {
  return { state, producerId, heuristicId, evaluationStatus, code, reason, failureClass: classifyOutcome(state, evaluationStatus, code) };
}

/**
 * Audit entry for a record set CHANDRA rejected. Nothing was persisted. It follows the audit id
 * scheme of the CHANDRA supervisor with its own reason code and carries the failure class.
 */
function rejectionAudit(
  input: ReasoningProducerStepInput,
  producerId: string,
  heuristicId: string | null,
  error: HeuristicWorkflowError,
): AuditRecord {
  const { run, domain } = input;
  const domainId = domain.declaration.domainId;
  const action = `reasoning-producer:${domainId}`;
  return {
    auditId: deriveStableId("aud", [
      run.missionId,
      run.runId,
      "validation",
      action,
      "deny",
      "reasoning-records-rejected",
      input.now,
      producerId,
    ]) as AuditRecord["auditId"],
    missionId: run.missionId,
    runId: run.runId,
    category: "validation",
    action,
    decision: "deny",
    reasonCode: "reasoning-records-rejected",
    reason: error.message,
    decidedAt: input.now,
    metadata: {
      producerId,
      domainId,
      heuristicId,
      failureClass: classifyReasoningRejection(error.decision.code),
      chandraCode: error.decision.code,
    },
  };
}

/**
 * Audit entry for an optional computation that did not complete. It follows the audit id
 * scheme of the CHANDRA supervisor with its own reason code, so it stays distinguishable
 * from an integrity or policy decision.
 */
function optionalFailureAudit(
  input: ReasoningProducerStepInput,
  producerId: string,
  heuristicId: string | null,
  reason: string,
  error: unknown,
): AuditRecord {
  const { run, domain } = input;
  const domainId = domain.declaration.domainId;
  const action = `reasoning-producer:${domainId}`;
  return {
    auditId: deriveStableId("aud", [
      run.missionId,
      run.runId,
      "validation",
      action,
      "deny",
      "optional-subsystem-failed",
      input.now,
      producerId,
    ]) as AuditRecord["auditId"],
    missionId: run.missionId,
    runId: run.runId,
    category: "validation",
    action,
    decision: "deny",
    reasonCode: "optional-subsystem-failed",
    reason:
      `The optional reasoning producer "${producerId}" did not complete for run "${run.runId}": ` +
      `${reason} No reasoning record was persisted; the assessment of the run is unaffected.`,
    decidedAt: input.now,
    metadata: {
      producerId,
      domainId,
      heuristicId,
      error: error instanceof Error ? error.name : "unknown",
    },
  };
}
