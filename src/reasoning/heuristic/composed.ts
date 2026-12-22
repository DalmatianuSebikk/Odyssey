// M3.1C heuristic runtime: composed heuristics. A composed heuristic combines the
// proposition-level evidence states of registered component heuristics with a
// four-valued logical operator. It never combines measurements or numbers.

import {
  getReasoningNodeId,
  type ComputationStatus,
  type FoundationalReasoningRecord,
  type HeuristicEvaluationResult,
  type MissionFamily,
  type NormalizedFeatureRecord,
  type Sha256Digest,
} from "../../contracts/index.ts";
import { composeVerdicts, describeCompositionOperator } from "./composition.ts";
import {
  buildEvaluationRecord,
  canonicalDigest,
  notComputedFields,
  uniqueEvidenceRefs,
  uniqueStrings,
  type EvaluationBase,
} from "./record.ts";
import type { ComposedHeuristic, HeuristicEvaluationLimits, HeuristicRef } from "./types.ts";

/** One evaluation request: the resulting record plus every new record it depends on. */
export interface HeuristicEvaluationOutput {
  readonly evaluation: HeuristicEvaluationResult;
  /**
   * New records in dependency order (mathematical results, component
   * evaluations, then this evaluation). Input features are not included.
   */
  readonly records: readonly FoundationalReasoningRecord[];
}

/** What both evaluation paths need from the session. */
export interface EvaluationFrame {
  readonly base: EvaluationBase;
  readonly limits: HeuristicEvaluationLimits;
  /** Digest of the request as supplied; used for outcomes that precede input resolution. */
  readonly requestDigest: Sha256Digest;
  readonly missionFamily: MissionFamily | null;
  readonly signal: AbortSignal | null;
  /** Cancellation check that is not narrowed away across method calls. */
  readonly isAborted: () => boolean;
  readonly elapsed: () => number | null;
  /** Re-enters the session for a component reference. */
  evaluateComponent(ref: HeuristicRef, features: readonly NormalizedFeatureRecord[]): HeuristicEvaluationOutput;
}

export function dedupeRecords(
  records: readonly FoundationalReasoningRecord[],
): readonly FoundationalReasoningRecord[] {
  const seen = new Set<string>();
  const result: FoundationalReasoningRecord[] = [];
  for (const record of records) {
    const key = `${record.kind}:${getReasoningNodeId(record)}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(record);
    }
  }
  return result;
}

/**
 * Evaluates a composed heuristic. Components are evaluated over the same
 * features. A component that did not compute determines the top-level status;
 * a component that computed only a measurement leaves nothing to compose.
 */
export function evaluateComposed(
  heuristic: ComposedHeuristic,
  features: readonly NormalizedFeatureRecord[],
  frame: EvaluationFrame,
): HeuristicEvaluationOutput {
  const { base } = frame;
  const label = `${base.heuristicId}@${base.heuristicVersion}`;
  const operator = describeCompositionOperator(heuristic.operator);
  const notComputed = (status: ComputationStatus, reason: string, inputDigest: Sha256Digest, boundedLimitApplied = false): HeuristicEvaluationOutput => ({
    evaluation: buildEvaluationRecord(
      base,
      notComputedFields({ heuristicId: base.heuristicId, heuristicVersion: base.heuristicVersion, status, reason, inputDigest, durationMs: frame.elapsed(), boundedLimitApplied }),
    ),
    records: [],
  });

  if (heuristic.components.length > frame.limits.maxComponents) {
    return notComputed(
      "invalid-input",
      `Heuristic "${label}" composes ${heuristic.components.length} components, above the bound maxComponents = ${frame.limits.maxComponents}. No value is computed.`,
      frame.requestDigest,
      true,
    );
  }

  const outputs = heuristic.components.map((component) => frame.evaluateComponent(component, features));
  const evaluations = outputs.map((output) => output.evaluation);
  const inputDigest = canonicalDigest({
    heuristicId: base.heuristicId,
    version: base.heuristicVersion,
    components: evaluations.map((evaluation) => evaluation.evaluationId),
  });

  if (frame.isAborted()) {
    return notComputed("cancelled", "Cancellation was requested while the components were evaluated; no composed value is reported.", inputDigest);
  }
  const failed = evaluations.find((evaluation) => evaluation.status !== "computed");
  if (failed) {
    return notComputed(
      failed.status,
      `Component "${failed.heuristicId}@${failed.heuristicVersion}" ended with status "${failed.status}", so ${operator.toLowerCase()} has no complete operands. No value is computed.`,
      inputDigest,
    );
  }
  const unasserted = evaluations.filter((evaluation) => evaluation.evidenceState === null);
  if (unasserted.length > 0) {
    const first = unasserted[0]!;
    return notComputed(
      "insufficient-evidence",
      `Component "${first.heuristicId}@${first.heuristicVersion}" computed a measurement without a proposition-level evidence state, so ${operator.toLowerCase()} has nothing to compose.`,
      inputDigest,
    );
  }

  let composed;
  try {
    composed = composeVerdicts(
      heuristic.operator,
      evaluations.map((evaluation) => ({
        evidenceState: evaluation.evidenceState!,
        supportingObservationIds: evaluation.supportingObservationIds,
        contradictingObservationIds: evaluation.contradictingObservationIds,
      })),
    );
  } catch (error) {
    return notComputed(
      "optional-subsystem-failed",
      `Composition failed: ${error instanceof Error ? error.message : String(error)}`,
      inputDigest,
    );
  }

  const evaluation = buildEvaluationRecord(base, {
    status: "computed",
    evidenceState: composed.evidenceState,
    supportingObservationIds: composed.supportingObservationIds,
    contradictingObservationIds: composed.contradictingObservationIds,
    interpretation: `${operator} of ${evaluations.length} component evaluation(s) yielded the evidence state "${composed.evidenceState.state}". The composition is logical (four-valued), not probabilistic.`,
    inputDigest,
    durationMs: frame.elapsed(),
    measurement: null,
    inputFeatureIds: uniqueStrings(evaluations.flatMap((item) => [...item.inputFeatureIds])),
    evidenceRefs: uniqueEvidenceRefs(evaluations.flatMap((item) => [...item.evidenceRefs])),
    gaps: evaluations.flatMap((item) => [...item.gaps]),
    derivedFrom: evaluations.map((item) => ({
      nodeKind: "heuristic-evaluation" as const,
      nodeId: item.evaluationId,
      relation: "derived-from" as const,
    })),
  });
  return { evaluation, records: [...dedupeRecords(outputs.flatMap((output) => [...output.records, output.evaluation])), evaluation] };
}
