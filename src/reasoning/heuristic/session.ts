// M3.1C heuristic runtime: evaluation session. Owns the evaluation lifecycle
// (resolution, mission boundary, bounds, applicability, inputs, computation) and
// emits contract records. It never persists, authorizes or calls a provider.

import type {
  ComputationStatus,
  HeuristicEvaluationResult,
  MissionFamily,
  MissionId,
  NormalizedFeatureRecord,
  ReasoningResultEnvelope,
  RunId,
  Sha256Digest,
} from "../../contracts/index.ts";
import { MISSION_FAMILIES } from "../../contracts/index.ts";
import { evaluateComposed, type EvaluationFrame, type HeuristicEvaluationOutput } from "./composed.ts";
import { evaluateDeterministic } from "./deterministic.ts";
import {
  buildEvaluationRecord,
  canonicalDigest,
  featureFingerprint,
  notComputedFields,
  resolveEvaluationLimits,
  type EvaluationBase,
} from "./record.ts";
import type { HeuristicRegistry, RegisteredHeuristic } from "./registry.ts";
import type { HeuristicEvaluationLimits, HeuristicRef } from "./types.ts";

export interface HeuristicSessionOptions {
  readonly registry: HeuristicRegistry;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  /** Null means the mission family is unspecified (legacy or undeclared missions). */
  readonly missionFamily?: MissionFamily | null;
  /**
   * Allows evaluation when the mission family is unspecified, provided the heuristic declares
   * every mission family (family-agnostic). Off by default: the M3.1C rule stays in force.
   */
  readonly allowUnspecifiedMissionFamily?: boolean;
  readonly recordedAt: HeuristicEvaluationResult["recordedAt"];
  readonly signal?: AbortSignal;
  /** Session-wide upper bounds; a heuristic may tighten them but never relax them. */
  readonly limits?: Partial<HeuristicEvaluationLimits>;
  readonly clock?: () => number;
}

export interface HeuristicSession {
  /**
   * Evaluates a registered heuristic over the supplied features. The outcome is
   * a contract record whether or not a value was computed.
   */
  evaluate(ref: HeuristicRef, features: readonly NormalizedFeatureRecord[]): HeuristicEvaluationOutput;
  /** Primitive results served from the session memo instead of being recomputed. */
  readonly measurementsReused: number;
}

interface Identity {
  readonly heuristicId: string;
  readonly version: string;
}

function identityOf(ref: HeuristicRef): Identity {
  return "kind" in ref
    ? { heuristicId: ref.definition.heuristicId, version: ref.definition.version }
    : { heuristicId: ref.heuristicId, version: ref.version };
}

function baseOf(
  registered: RegisteredHeuristic | null,
  identity: Identity,
  options: HeuristicSessionOptions,
  missionFamily: MissionFamily | null,
): EvaluationBase {
  const definition = registered?.heuristic.definition;
  return {
    missionId: options.missionId,
    runId: options.runId,
    domainId: options.domainId,
    missionFamily,
    recordedAt: options.recordedAt,
    heuristicId: identity.heuristicId,
    heuristicVersion: identity.version,
    evaluationMode: registered?.heuristic.evaluationMode ?? "deterministic-heuristic",
    assumptions: definition?.assumptions ?? [],
    applicabilityConditions: definition?.applicabilityConditions ?? [],
    limitations: definition?.limitations ?? [
      "The heuristic is not registered, so no definition-level limitations are available.",
    ],
  };
}

export function createHeuristicSession(options: HeuristicSessionOptions): HeuristicSession {
  const missionFamily = options.missionFamily ?? null;
  const signal = options.signal ?? null;
  const clock = options.clock ?? null;
  const memo = new Map<string, ReasoningResultEnvelope>();
  let reused = 0;

  const evaluate = (
    ref: HeuristicRef,
    features: readonly NormalizedFeatureRecord[],
  ): HeuristicEvaluationOutput => {
    const start = clock ? clock() : null;
    const elapsed = (): number | null =>
      start === null || clock === null ? null : Math.max(0, clock() - start);
    const identity = identityOf(ref);
    const label = `${identity.heuristicId}@${identity.version}`;
    const registered = options.registry.resolve(ref);
    const heuristic = registered?.heuristic ?? null;
    const base = baseOf(registered, identity, options, missionFamily);
    const limits = resolveEvaluationLimits(heuristic, options.limits);
    const requestDigest = canonicalDigest({
      heuristicId: identity.heuristicId,
      version: identity.version,
      domainId: options.domainId,
      missionFamily,
      limits,
      suppliedFeatureIds: features.map((feature) => feature.featureId).sort(),
    });
    const early = (status: ComputationStatus, reason: string, boundedLimitApplied = false): HeuristicEvaluationOutput => ({
      evaluation: buildEvaluationRecord(
        base,
        notComputedFields({
          heuristicId: identity.heuristicId,
          heuristicVersion: identity.version,
          status,
          reason,
          inputDigest: requestDigest,
          durationMs: elapsed(),
          boundedLimitApplied,
        }),
      ),
      records: [],
    });

    if (!registered || !heuristic) {
      return early("unavailable-model", `No heuristic "${label}" is registered; no value is computed.`);
    }

    // Mission boundary: only identifiers of a foreign feature are read.
    const foreign = features.find((feature) => feature.missionId !== options.missionId);
    if (foreign) {
      return early(
        "invalid-input",
        `Feature "${foreign.featureId}" belongs to mission "${foreign.missionId}", outside this evaluation's mission boundary; its content was not read.`,
      );
    }
    const fingerprints = new Map<string, Sha256Digest>();
    for (const feature of features) {
      const digest = canonicalDigest(featureFingerprint(feature));
      const previous = fingerprints.get(feature.featureId);
      if (previous !== undefined && previous !== digest) {
        return early("invalid-input", `Feature "${feature.featureId}" was supplied twice with different content.`);
      }
      fingerprints.set(feature.featureId, digest);
    }
    if (features.length > limits.maxInputFeatures) {
      return early(
        "invalid-input",
        `Received ${features.length} features, above the bound maxInputFeatures = ${limits.maxInputFeatures}. No value is computed.`,
        true,
      );
    }
    if (signal?.aborted === true) {
      return early("cancelled", "Cancellation was requested before the evaluation started; no value is reported.");
    }

    // Applicability: a specified mission family must be declared by the definition. An
    // unspecified family is admitted only on explicit opt-in for a family-agnostic definition.
    const definition = heuristic.definition;
    const familyAgnostic = MISSION_FAMILIES.every((family) => definition.missionFamilies.includes(family));
  const unspecifiedAdmitted = missionFamily === null && options.allowUnspecifiedMissionFamily === true && familyAgnostic;
  if ((missionFamily === null && !unspecifiedAdmitted) || (missionFamily !== null && !definition.missionFamilies.includes(missionFamily))) {
      return early(
        "inapplicable",
        `Heuristic "${label}" declares mission families [${definition.missionFamilies.join(", ")}]; this evaluation is scoped to ${missionFamily === null ? "no mission family" : `"${missionFamily}"`}.`,
      );
    }
    if (heuristic.applicableDomainIds !== undefined && !heuristic.applicableDomainIds.includes(options.domainId)) {
      return early(
        "inapplicable",
        `Heuristic "${label}" applies to domains [${heuristic.applicableDomainIds.join(", ")}]; this evaluation is scoped to domain "${options.domainId}".`,
      );
    }

    const frame: EvaluationFrame = {
      base,
      limits,
      requestDigest,
      missionFamily,
      signal,
      isAborted: () => signal?.aborted === true,
      elapsed,
      evaluateComponent: evaluate,
    };
    if (heuristic.kind === "composed") {
      return evaluateComposed(heuristic, features, frame);
    }
    return evaluateDeterministic(heuristic, features, {
      ...frame,
      clock,
      memo,
      onReuse: () => {
        reused += 1;
      },
      resolveMathPrimitive: (algorithmId, version) => options.registry.resolveMathPrimitive(algorithmId, version),
    });
  };

  return {
    evaluate,
    get measurementsReused() {
      return reused;
    },
  };
}
