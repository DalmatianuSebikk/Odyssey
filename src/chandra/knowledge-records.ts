/**
 * CHANDRA evaluation of a knowledge-ledger record set (M3.2B).
 *
 * Gates hypothesis relationships, prediction targets, prediction records and
 * verified outcomes before MONOLITH persists them. The decision is
 * deterministic and independent of any model:
 *  1. mission boundary — records of other missions are never inspected;
 *  2. structural validation of every record (`validateKnowledgeRecord`);
 *  3. M3.2B availability policy — the operator knowledge workflow is the only
 *     producer, so a record may only claim operator attribution, no calibrated
 *     (empirically evaluated) prediction exists yet, and no independent
 *     outcome verifier exists yet; such claims are refused, never relabelled;
 *  4. cross-record integrity against the persisted node, evidence and ledger
 *     index of the mission (`validateKnowledgeLedgerIntegrity`);
 *  5. evidence locator resolution inside the scoped payloads.
 *
 * Fails closed: any issue rejects the whole set and no trusted records are
 * returned. MONOLITH re-checks reference integrity inside its transaction.
 */

import {
  toEvidenceNodeIndexEntry,
  validateKnowledgeLedgerIntegrity,
  validateKnowledgeRecord,
  type EvidenceRecord,
  type IsoTimestamp,
  type KnowledgeLedgerIndexEntry,
  type KnowledgeLedgerRecord,
  type KnowledgeReference,
  type LocatorSyntax,
  type MissionId,
  type ReasoningNodeIndexEntry,
  type RunId,
  type RunRecord,
  type ValidationIssue,
} from "../contracts/index.ts";
import { resolveEvidenceLocatorIssues } from "./reasoning-records.ts";
import { assessmentLedgerAllowed, type AssessmentCognitionScope } from "../discovery/assessment-cognition/index.ts";
import type { CognitiveChoiceParameters } from "../contracts/assessment-cognition.ts";

/** Internal operational bridge input; absent on every operator knowledge request. */
export interface AssessmentLedgerContext extends AssessmentCognitionScope {
  readonly now: IsoTimestamp;
  readonly prediction?: { readonly parameters: CognitiveChoiceParameters; readonly modelIdentity: string };
}

export interface KnowledgeRecordSetEvaluationInput {
  readonly records: readonly KnowledgeLedgerRecord[];
  /** Knowledge-session run that is recording now. */
  readonly currentRun: RunRecord;
  /** Mission of the active CHANDRA policy. */
  readonly missionId: MissionId;
  /** Earlier terminal runs of the mission whose records may be referenced. */
  readonly permittedHistoricalRunIds: ReadonlySet<RunId>;
  /** Persisted reasoning nodes of this mission. */
  readonly knownNodes: readonly ReasoningNodeIndexEntry[];
  /** Persisted ledger records of this mission. */
  readonly knownLedger: readonly KnowledgeLedgerIndexEntry[];
  /** Evidence linked to the current run. */
  readonly scopedEvidence: readonly EvidenceRecord[];
  readonly locatorSyntax: LocatorSyntax;
  readonly assessmentCognition?: AssessmentLedgerContext;
}

export interface KnowledgeRecordSetEvaluation {
  readonly valid: boolean;
  /** First issue code when invalid; `knowledge-record-set-valid` otherwise. */
  readonly code: string;
  readonly issues: readonly ValidationIssue[];
  /** Records to persist (trusted); empty when invalid. */
  readonly records: readonly KnowledgeLedgerRecord[];
  /** Records semantically identical to already persisted ones (idempotent re-recording). */
  readonly alreadyRecorded: readonly KnowledgeLedgerRecord[];
  readonly references: readonly KnowledgeReference[];
  /** References that resolved to records of earlier runs; empty when invalid. */
  readonly historicalReferences: readonly KnowledgeReference[];
}

function recordLabel(record: KnowledgeLedgerRecord): string {
  switch (record.kind) {
    case "hypothesis-relationship":
      return `${record.kind} "${record.relationshipId}"`;
    case "prediction-target":
      return `${record.kind} "${record.targetId}"`;
    case "prediction-record":
      return `${record.kind} "${record.predictionId}"`;
    case "verified-outcome":
      return `${record.kind} "${record.outcomeId}"`;
  }
}

const OPERATOR_ATTRIBUTION_RULE =
  "Only operator attribution may be asserted through the operator knowledge workflow.";
const CALIBRATED_PREDICTION_RULE =
  "No statistical calibration exists in M3.2B; predictions are experimental and never marked calibrated.";
const INDEPENDENT_VERIFICATION_RULE =
  "No independent outcome verifier exists in M3.2B; operator-declared outcomes are structurally validated only.";

/**
 * M3.2B availability policy for operator-entered knowledge. Each rule states
 * a capability that does not exist in this increment; a record claiming it is
 * refused so that nothing uncalibrated is marked calibrated and no
 * operator-declared outcome is presented as independent ground truth.
 */
export const KNOWLEDGE_AVAILABILITY_RULES: readonly {
  readonly code: string;
  readonly rule: string;
}[] = [
  { code: "knowledge-attribution-not-operator", rule: OPERATOR_ATTRIBUTION_RULE },
  { code: "calibrated-prediction-not-available", rule: CALIBRATED_PREDICTION_RULE },
  { code: "independent-verification-unavailable", rule: INDEPENDENT_VERIFICATION_RULE },
];

function availabilityIssues(record: KnowledgeLedgerRecord): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const hasAttribution = (
    candidate: KnowledgeLedgerRecord,
  ): candidate is KnowledgeLedgerRecord & {
    readonly attribution: { readonly sourceKind: string };
  } => "attribution" in candidate;
  if (hasAttribution(record) && record.attribution.sourceKind !== "operator") {
    issues.push({
      code: "knowledge-attribution-not-operator",
      message: `${recordLabel(record)} claims attribution sourceKind "${record.attribution.sourceKind}"; ${OPERATOR_ATTRIBUTION_RULE}`,
    });
  }
  if (record.kind === "prediction-record" && record.calculationMode === "empirically-evaluated") {
    issues.push({
      code: "calibrated-prediction-not-available",
      message: `${recordLabel(record)} claims an empirically evaluated (calibrated) probability; ${CALIBRATED_PREDICTION_RULE}`,
    });
  }
  if (record.kind === "verified-outcome" && record.verificationKind === "independently-established") {
    issues.push({
      code: "independent-verification-unavailable",
      message: `${recordLabel(record)} claims an independently established outcome; ${INDEPENDENT_VERIFICATION_RULE}`,
    });
  }
  return issues;
}

/** Evaluates a knowledge ledger record set for the current knowledge-session run. */
export function evaluateKnowledgeRecordSet(
  input: KnowledgeRecordSetEvaluationInput,
): KnowledgeRecordSetEvaluation {
  const { records, currentRun, missionId, knownNodes, knownLedger, scopedEvidence, locatorSyntax } = input;
  const empty: KnowledgeRecordSetEvaluation = {
    valid: false,
    code: "knowledge-record-set-invalid",
    issues: [],
    records: [],
    alreadyRecorded: [],
    references: [],
    historicalReferences: [],
  };

  // 1. Mission boundary.
  const scopeIssues: ValidationIssue[] = [];
  if (currentRun.missionId !== missionId) {
    scopeIssues.push({
      code: "mission-scope-mismatch",
      message: "Current run does not belong to the active CHANDRA mission policy.",
    });
  }
  for (const record of records) {
    if (record.missionId !== missionId) {
      scopeIssues.push({
        code: "mission-scope-mismatch",
        message: `${recordLabel(record)} does not belong to the active CHANDRA mission policy.`,
      });
    }
  }
  if (scopeIssues.length > 0) {
    return { ...empty, code: "mission-scope-mismatch", issues: scopeIssues };
  }

  // 2. Structural validation and 3. availability policy.
  const issues: ValidationIssue[] = [];
  for (const record of records) {
    const structural = validateKnowledgeRecord(record, { missionId, scopedEvidence, locatorSyntax });
    for (const issue of structural.issues) {
      issues.push({
        ...issue,
        message: `${recordLabel(record)}: ${issue.message}`,
      });
    }
    if (input.assessmentCognition) {
      if (!assessmentLedgerAllowed(record, currentRun, input.assessmentCognition, scopedEvidence,
          input.assessmentCognition.now, input.assessmentCognition.prediction)) {
        issues.push({ code: "assessment-cognition-proof-invalid", message: `${recordLabel(record)} does not match the independently validated operational assessment record.` });
      }
    } else issues.push(...availabilityIssues(record));
  }

  // 4. Cross-record integrity.
  const integrity = validateKnowledgeLedgerIntegrity(records, {
    missionId,
    currentRunId: currentRun.runId,
    permittedHistoricalRunIds: input.permittedHistoricalRunIds,
    knownNodes,
    knownEvidence: scopedEvidence.map((evidence) => toEvidenceNodeIndexEntry(evidence, true)),
    knownLedger,
  });
  issues.push(...integrity.issues);

  // 5. Evidence locator resolution inside scoped payloads.
  for (const record of records) {
    if (!("evidenceRefs" in record)) {
      continue;
    }
    issues.push(
      ...resolveEvidenceLocatorIssues({
        refs: record.evidenceRefs,
        scopedEvidence,
        missionId,
        locatorSyntax,
        subject: recordLabel(record),
      }),
    );
  }

  if (issues.length > 0) {
    return { ...empty, code: issues[0]?.code ?? "knowledge-record-set-invalid", issues };
  }

  return {
    valid: true,
    code: "knowledge-record-set-valid",
    issues: [],
    records: integrity.newRecords,
    alreadyRecorded: integrity.alreadyRecorded,
    references: integrity.references,
    historicalReferences: integrity.historicalReferences,
  };
}
