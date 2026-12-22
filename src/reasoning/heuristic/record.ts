// M3.1C heuristic runtime: pure helpers that turn a heuristic outcome into a
// contract-valid HeuristicEvaluationResult. Nothing here touches persistence,
// policy or providers.

import {
  createEvidenceState,
  deriveHeuristicEvaluationId,
  hashCanonicalValue,
  isInputDeterminedStatus,
  type ComputationStatus,
  type DerivationRef,
  type EvidenceGap,
  type EvidenceReference,
  type EvidenceState,
  type HeuristicEvaluationResult,
  type MissionFamily,
  type NormalizedFeatureRecord,
  type QuantitativeMeasurement,
  type Sha256Digest,
} from "../../contracts/index.ts";
import { toCanonicalInput } from "../numerical.ts";
import {
  DEFAULT_HEURISTIC_EVALUATION_LIMITS,
  type Heuristic,
  type HeuristicEvaluationLimits,
  type PropositionVerdict,
} from "./types.ts";

/** Deterministic identity fields shared by every evaluation the runtime emits. */
export interface EvaluationBase {
  readonly missionId: HeuristicEvaluationResult["missionId"];
  readonly runId: HeuristicEvaluationResult["runId"];
  readonly domainId: HeuristicEvaluationResult["domainId"];
  readonly missionFamily: MissionFamily | null;
  readonly recordedAt: string;
  readonly heuristicId: string;
  readonly heuristicVersion: string;
  readonly evaluationMode: HeuristicEvaluationResult["evaluationMode"];
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly limitations: readonly string[];
}

/** Outcome-dependent fields of one evaluation. */
export interface EvaluationFields {
  readonly status: ComputationStatus;
  readonly evidenceState: EvidenceState | null;
  readonly interpretation: string;
  readonly inputDigest: Sha256Digest;
  readonly durationMs: number | null;
  readonly supportingObservationIds?: readonly string[];
  readonly contradictingObservationIds?: readonly string[];
  readonly inputFeatureIds?: readonly string[];
  readonly derivedFrom?: readonly DerivationRef[];
  readonly evidenceRefs?: readonly EvidenceReference[];
  readonly gaps?: readonly EvidenceGap[];
  readonly measurement?: QuantitativeMeasurement | null;
  readonly boundedLimitApplied?: boolean;
}

function tighterBound(
  declared: number | undefined,
  session: number | undefined,
  fallback: number,
): number {
  const candidates = [declared, session].filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0,
  );
  return candidates.length > 0 ? Math.min(...candidates) : fallback;
}

/**
 * Effective limits: the tighter of the heuristic-declared and the session
 * limits, falling back to the runtime defaults. A heuristic can only lower a
 * session limit, never raise it.
 */
export function resolveEvaluationLimits(
  heuristic: Heuristic | null,
  sessionLimits?: Partial<HeuristicEvaluationLimits>,
): HeuristicEvaluationLimits {
  const declared = heuristic?.kind === "deterministic" ? heuristic.limits : undefined;
  return {
    maxInputFeatures: tighterBound(declared?.maxInputFeatures, sessionLimits?.maxInputFeatures, DEFAULT_HEURISTIC_EVALUATION_LIMITS.maxInputFeatures),
    maxPrimitiveCalls: tighterBound(declared?.maxPrimitiveCalls, sessionLimits?.maxPrimitiveCalls, DEFAULT_HEURISTIC_EVALUATION_LIMITS.maxPrimitiveCalls),
    maxComponents: tighterBound(declared?.maxComponents, sessionLimits?.maxComponents, DEFAULT_HEURISTIC_EVALUATION_LIMITS.maxComponents),
    primitiveLimits: {
      maxSamples: tighterBound(declared?.primitiveLimits?.maxSamples, sessionLimits?.primitiveLimits?.maxSamples, DEFAULT_HEURISTIC_EVALUATION_LIMITS.primitiveLimits.maxSamples),
      maxStringLength: tighterBound(declared?.primitiveLimits?.maxStringLength, sessionLimits?.primitiveLimits?.maxStringLength, DEFAULT_HEURISTIC_EVALUATION_LIMITS.primitiveLimits.maxStringLength),
      maxPairwiseCells: tighterBound(declared?.primitiveLimits?.maxPairwiseCells, sessionLimits?.primitiveLimits?.maxPairwiseCells, DEFAULT_HEURISTIC_EVALUATION_LIMITS.primitiveLimits.maxPairwiseCells),
      maxSetSize: tighterBound(declared?.primitiveLimits?.maxSetSize, sessionLimits?.primitiveLimits?.maxSetSize, DEFAULT_HEURISTIC_EVALUATION_LIMITS.primitiveLimits.maxSetSize),
    },
  };
}

/** Canonical digest of any input; never throws and ignores volatile fields by construction of the caller's value. */
export function canonicalDigest(value: unknown): Sha256Digest {
  return hashCanonicalValue(toCanonicalInput(value));
}

/** De-duplicates evidence references by full identity (id, hash, locator, role, source). */
export function uniqueEvidenceRefs(refs: Iterable<EvidenceReference>): EvidenceReference[] {
  const seen = new Set<string>();
  const result: EvidenceReference[] = [];
  for (const ref of refs) {
    const key = [ref.evidenceId, ref.contentHash, ref.locator, ref.role ?? "", ref.sourceId ?? ""].join("|");
    if (!seen.has(key)) {
      seen.add(key);
      result.push(ref);
    }
  }
  return result;
}

export function uniqueStrings(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

/** Volatile-field-free identity of a consumed feature (timestamps and producer run excluded). */
export function featureFingerprint(feature: NormalizedFeatureRecord): {
  readonly featureId: string;
  readonly featureName: string;
  readonly schemaVersion: string;
  readonly valueKind: string;
  readonly value: NormalizedFeatureRecord["value"];
  readonly unit: string | null;
  readonly sourceObservationIds: readonly string[];
} {
  return {
    featureId: feature.featureId,
    featureName: feature.featureName,
    schemaVersion: feature.schemaVersion,
    valueKind: feature.valueKind,
    value: feature.value,
    unit: feature.unit,
    sourceObservationIds: [...feature.sourceObservationIds],
  };
}

export type VerdictApplication =
  | {
      readonly ok: true;
      readonly evidenceState: EvidenceState;
      readonly supportingObservationIds: readonly string[];
      readonly contradictingObservationIds: readonly string[];
    }
  | { readonly ok: false; readonly reason: string };

/**
 * Turns an explicit proposition verdict into a four-valued evidence state.
 * The state is derived only from what the verdict cites; observation lists are
 * the union of the cited features' originating observations. Any inconsistent
 * verdict is rejected rather than repaired.
 */
export function applyVerdict(
  heuristic: Heuristic,
  verdict: PropositionVerdict,
  consumedById: ReadonlyMap<string, NormalizedFeatureRecord>,
): VerdictApplication {
  const label = `${heuristic.definition.heuristicId}@${heuristic.definition.version}`;
  const proposition = heuristic.propositions.find(
    (candidate) => candidate.propositionKey === verdict.propositionKey,
  );
  if (!proposition) {
    return { ok: false, reason: `Verdict cites proposition "${verdict.propositionKey}", which heuristic "${label}" does not declare.` };
  }
  if (verdict.justification.trim() === "") {
    return { ok: false, reason: `Verdict for "${verdict.propositionKey}" carries an empty justification.` };
  }
  const cited = [...verdict.supportingFeatureIds, ...verdict.contradictingFeatureIds];
  for (const featureId of cited) {
    if (!consumedById.has(featureId)) {
      return { ok: false, reason: `Verdict cites feature "${featureId}", which the evaluation did not consume.` };
    }
  }
  const inBoth = verdict.supportingFeatureIds.filter((id) => verdict.contradictingFeatureIds.includes(id));
  if (inBoth.length > 0) {
    return { ok: false, reason: `Verdict lists feature "${inBoth[0] ?? ""}" as both supporting and contradicting.` };
  }
  const hasSupport = verdict.state === "supported" || verdict.state === "conflict";
  const hasContradiction = verdict.state === "contradicted" || verdict.state === "conflict";
  if (hasSupport !== (verdict.supportingFeatureIds.length > 0)) {
    return { ok: false, reason: `Verdict state "${verdict.state}" is inconsistent with its supporting feature list.` };
  }
  if (hasContradiction !== (verdict.contradictingFeatureIds.length > 0)) {
    return { ok: false, reason: `Verdict state "${verdict.state}" is inconsistent with its contradicting feature list.` };
  }
  const observationsOf = (featureIds: readonly string[]): readonly string[] =>
    uniqueStrings(
      featureIds.flatMap((featureId) => {
        const feature = consumedById.get(featureId);
        return feature ? [...feature.sourceObservationIds] : [];
      }),
    );
  const supportingObservationIds = hasSupport ? observationsOf(verdict.supportingFeatureIds) : [];
  const contradictingObservationIds = hasContradiction ? observationsOf(verdict.contradictingFeatureIds) : [];
  if (hasSupport && supportingObservationIds.length === 0) {
    return { ok: false, reason: "Supporting features carry no originating observations; support cannot be attributed." };
  }
  if (hasContradiction && contradictingObservationIds.length === 0) {
    return { ok: false, reason: "Contradicting features carry no originating observations; contradiction cannot be attributed." };
  }
  return {
    ok: true,
    evidenceState: createEvidenceState({ hasSupport, hasContradiction }),
    supportingObservationIds,
    contradictingObservationIds,
  };
}

/** Builds the contract record. A cache key exists only for input-determined outcomes. */
export function buildEvaluationRecord(base: EvaluationBase, fields: EvaluationFields): HeuristicEvaluationResult {
  const evaluationId = deriveHeuristicEvaluationId({
    missionId: base.missionId,
    runId: base.runId,
    domainId: base.domainId,
    heuristicId: base.heuristicId,
    heuristicVersion: base.heuristicVersion,
    inputDigest: fields.inputDigest,
  });
  const derivedFrom = fields.derivedFrom ?? [];
  return {
    kind: "heuristic-evaluation",
    evaluationId,
    missionId: base.missionId,
    runId: base.runId,
    domainId: base.domainId,
    heuristicId: base.heuristicId,
    heuristicVersion: base.heuristicVersion,
    status: fields.status,
    evidenceState: fields.evidenceState,
    supportingObservationIds: fields.supportingObservationIds ?? [],
    contradictingObservationIds: fields.contradictingObservationIds ?? [],
    inputFeatureIds: fields.inputFeatureIds ?? [],
    ...(derivedFrom.length > 0 ? { derivedFrom } : {}),
    evidenceRefs: uniqueEvidenceRefs(fields.evidenceRefs ?? []),
    gaps: fields.gaps ?? [],
    measurement: fields.measurement ?? null,
    evaluationMode: base.evaluationMode,
    interpretation: fields.interpretation,
    assumptions: base.assumptions,
    applicabilityConditions: base.applicabilityConditions,
    limitations: base.limitations,
    computationalMetadata: {
      deterministic: true,
      inputDigest: fields.inputDigest,
      cacheKey: isInputDeterminedStatus(fields.status)
        ? hashCanonicalValue(["heuristic-evaluation", base.heuristicId, base.heuristicVersion, fields.inputDigest])
        : null,
      durationMs: fields.durationMs,
      boundedLimitApplied: fields.boundedLimitApplied ?? false,
      llmCallsUsed: 0,
    },
    attribution: {
      sourceKind: "deterministic",
      producerId: "odyssey.heuristic-runtime",
      algorithmId: base.heuristicId,
      algorithmVersion: base.heuristicVersion,
      inputDigest: fields.inputDigest,
    },
    recordedAt: base.recordedAt,
  };
}

/**
 * Fields for an outcome that produced no value: never a measurement, never an
 * evidence state, and no supporting or contradicting observations.
 */
export function notComputedFields(input: {
  readonly heuristicId: string;
  readonly heuristicVersion: string;
  readonly status: ComputationStatus;
  readonly reason: string;
  readonly inputDigest: Sha256Digest;
  readonly durationMs: number | null;
  readonly inputFeatureIds?: readonly string[];
  readonly derivedFrom?: readonly DerivationRef[];
  readonly evidenceRefs?: readonly EvidenceReference[];
  readonly gaps?: readonly EvidenceGap[];
  readonly boundedLimitApplied?: boolean;
}): EvaluationFields {
  return {
    status: input.status,
    evidenceState: null,
    interpretation: `Heuristic "${input.heuristicId}@${input.heuristicVersion}" did not compute a value (${input.status}): ${input.reason}`,
    inputDigest: input.inputDigest,
    durationMs: input.durationMs,
    ...(input.inputFeatureIds ? { inputFeatureIds: input.inputFeatureIds } : {}),
    ...(input.derivedFrom ? { derivedFrom: input.derivedFrom } : {}),
    ...(input.evidenceRefs ? { evidenceRefs: input.evidenceRefs } : {}),
    ...(input.gaps ? { gaps: input.gaps } : {}),
    boundedLimitApplied: input.boundedLimitApplied ?? false,
  };
}
