// M3.1C heuristic runtime: deterministic heuristic evaluation path. Resolves the
// declared inputs, runs the method inside a bounded measurement context and
// turns the outcome into a contract record. No persistence or policy here.

import type {
  ComputationStatus,
  DerivationRef,
  EvidenceGap,
  EvidenceState,
  NormalizedFeatureRecord,
  ReasoningResultEnvelope,
  Sha256Digest,
} from "../../contracts/index.ts";
import type { MathPrimitive } from "../primitives.ts";
import type { EvaluationFrame, HeuristicEvaluationOutput } from "./composed.ts";
import { createMeasurementBroker } from "./measure.ts";
import {
  applyVerdict,
  buildEvaluationRecord,
  canonicalDigest,
  featureFingerprint,
  notComputedFields,
  uniqueEvidenceRefs,
} from "./record.ts";
import type { DeterministicHeuristic, HeuristicOutcome } from "./types.ts";

export interface DeterministicFrame extends EvaluationFrame {
  readonly clock: (() => number) | null;
  readonly memo: Map<string, ReasoningResultEnvelope>;
  readonly onReuse: () => void;
  /** Resolves a declared algorithm identity to the registered implementation that may run. */
  readonly resolveMathPrimitive: (algorithmId: string, version: string) => MathPrimitive | null;
}

type Extra = {
  readonly gaps?: readonly EvidenceGap[];
  readonly derivedFrom?: readonly DerivationRef[];
};

export function evaluateDeterministic(
  heuristic: DeterministicHeuristic,
  features: readonly NormalizedFeatureRecord[],
  frame: DeterministicFrame,
): HeuristicEvaluationOutput {
  const { base } = frame;
  const label = `${base.heuristicId}@${base.heuristicVersion}`;
  const consumed: NormalizedFeatureRecord[] = [];

  const provenance = () => ({
    inputFeatureIds: consumed.map((feature) => feature.featureId),
    evidenceRefs: uniqueEvidenceRefs(consumed.flatMap((feature) => [...feature.evidenceRefs])),
  });
  const notComputed = (status: ComputationStatus, reason: string, inputDigest: Sha256Digest, extra: Extra = {}): HeuristicEvaluationOutput => ({
    evaluation: buildEvaluationRecord(
      base,
      notComputedFields({
        heuristicId: base.heuristicId,
        heuristicVersion: base.heuristicVersion,
        status,
        reason,
        inputDigest,
        durationMs: frame.elapsed(),
        ...provenance(),
        ...extra,
      }),
    ),
    records: [],
  });

  // Resolve the declared inputs in declaration order.
  for (const spec of heuristic.inputs) {
    const matches = features.filter((feature) => feature.featureName === spec.featureName);
    if (matches.length === 0) {
      return notComputed("missing-observations", `Required input feature "${spec.featureName}" (${spec.schemaVersion}) was not supplied; no value is computed.`, frame.requestDigest, {
        gaps: [
          {
            kind: "unobserved",
            code: "required-feature-missing",
            description: `Feature "${spec.featureName}" (${spec.schemaVersion}, ${spec.valueKind}) is required by heuristic "${label}".`,
          },
        ],
      });
    }
    if (matches.length > 1 && spec.multiple !== true) {
      return notComputed("invalid-input", `Input feature "${spec.featureName}" was supplied ${matches.length} times; exactly one value is required.`, frame.requestDigest);
    }
    const accepted =
      spec.multiple === true
        ? [...matches].sort((a, b) => (a.featureId < b.featureId ? -1 : a.featureId > b.featureId ? 1 : 0))
        : [matches[0]!];
    for (const feature of accepted) {
      if (feature.schemaVersion !== spec.schemaVersion) {
        return notComputed("invalid-input", `Input feature "${spec.featureName}" (${feature.featureId}) has schema version "${feature.schemaVersion}"; "${spec.schemaVersion}" is required.`, frame.requestDigest);
      }
      if (feature.valueKind !== spec.valueKind) {
        return notComputed("invalid-input", `Input feature "${spec.featureName}" (${feature.featureId}) has value kind "${feature.valueKind}"; "${spec.valueKind}" is required.`, frame.requestDigest);
      }
      if (feature.status !== "computed") {
        const propagated = feature.status === "missing-observations" || feature.status === "insufficient-evidence";
        return notComputed(
          propagated ? feature.status : "invalid-input",
          `Input feature "${spec.featureName}" (${feature.featureId}) carries computation status "${feature.status}"${propagated ? "; that status is propagated and no value is computed" : "; a computed value is required"}.`,
          frame.requestDigest,
        );
      }
      if (feature.value === null) {
        return notComputed("invalid-input", `Input feature "${spec.featureName}" (${feature.featureId}) is marked computed but carries no value.`, frame.requestDigest);
      }
      consumed.push(feature);
    }
  }

  if (frame.isAborted()) {
    return notComputed("cancelled", "Cancellation was requested before the evaluation method ran; no value is reported.", frame.requestDigest);
  }

  const inputDigest = canonicalDigest({
    heuristicId: base.heuristicId,
    version: base.heuristicVersion,
    domainId: base.domainId,
    missionFamily: frame.missionFamily,
    limits: frame.limits,
    features: consumed.map(featureFingerprint),
  });

  const broker = createMeasurementBroker({
    declared: heuristic.dependencies,
    missionId: base.missionId,
    runId: base.runId,
    domainId: base.domainId,
    missionFamily: frame.missionFamily,
    recordedAt: base.recordedAt,
    signal: frame.signal,
    limits: frame.limits,
    clock: frame.clock,
    consumedFeatureIds: new Set(consumed.map((feature) => feature.featureId)),
    memo: frame.memo,
    onReuse: frame.onReuse,
    resolveMathPrimitive: frame.resolveMathPrimitive,
  });
  const byName = new Map<string, NormalizedFeatureRecord[]>();
  for (const feature of consumed) {
    const group = byName.get(feature.featureName);
    if (group) {
      group.push(feature);
    } else {
      byName.set(feature.featureName, [feature]);
    }
  }

  let outcome: HeuristicOutcome;
  try {
    outcome = heuristic.evaluate(
      { features: byName },
      {
        missionId: base.missionId,
        runId: base.runId,
        domainId: base.domainId,
        missionFamily: frame.missionFamily,
        signal: frame.signal,
        measure: broker.measure,
      },
    );
  } catch (error) {
    return notComputed("optional-subsystem-failed", `The evaluation method failed: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}. No value is reported.`, inputDigest);
  }
  if (frame.isAborted()) {
    return notComputed("cancelled", "Cancellation was requested while the evaluation method ran; its result is discarded.", inputDigest);
  }

  const envelopes = broker.usedResults();
  const derivedFrom: DerivationRef[] = envelopes.map((envelope) => ({
    nodeKind: "reasoning-result",
    nodeId: envelope.resultId,
    relation: "evaluated-from",
  }));

  if (outcome.kind === "not-computed") {
    return {
      evaluation: buildEvaluationRecord(
        base,
        notComputedFields({
          heuristicId: base.heuristicId,
          heuristicVersion: base.heuristicVersion,
          status: outcome.status,
          reason: outcome.reason,
          inputDigest,
          durationMs: frame.elapsed(),
          ...provenance(),
          derivedFrom,
          gaps: outcome.gaps,
        }),
      ),
      records: [...envelopes],
    };
  }

  let evidenceState: EvidenceState | null = null;
  let supportingObservationIds: readonly string[] = [];
  let contradictingObservationIds: readonly string[] = [];
  if (outcome.verdict) {
    const consumedById = new Map(consumed.map((feature) => [feature.featureId, feature] as const));
    const applied = applyVerdict(heuristic, outcome.verdict, consumedById);
    if (!applied.ok) {
      return notComputed("optional-subsystem-failed", `The evaluation method returned an inconsistent verdict: ${applied.reason}`, inputDigest);
    }
    evidenceState = applied.evidenceState;
    supportingObservationIds = applied.supportingObservationIds;
    contradictingObservationIds = applied.contradictingObservationIds;
  }
  if (outcome.interpretation.trim() === "") {
    return notComputed("optional-subsystem-failed", "The evaluation method returned an empty interpretation.", inputDigest);
  }

  const evaluation = buildEvaluationRecord(base, {
    status: "computed",
    evidenceState,
    supportingObservationIds,
    contradictingObservationIds,
    interpretation: outcome.interpretation,
    inputDigest,
    durationMs: frame.elapsed(),
    measurement: outcome.measurement,
    ...provenance(),
    derivedFrom,
    gaps: outcome.gaps,
  });
  return { evaluation, records: [...envelopes, evaluation] };
}
