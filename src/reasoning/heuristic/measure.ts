// M3.1C heuristic runtime: broker through which a heuristic consumes declared
// mathematical primitives. Pure computation; no persistence, policy or provider.

import {
  deriveStableId,
  hashCanonicalValue,
  type DerivationRef,
  type MissionFamily,
  type MissionId,
  type NormalizedFeatureRecord,
  type ReasoningResultEnvelope,
  type RunId,
} from "../../contracts/index.ts";
import type { MathComputeContext } from "../envelope.ts";
import { computeMathPrimitive } from "../envelope.ts";
import { toCanonicalInput } from "../numerical.ts";
import type { MathPrimitive, MathPrimitiveInput } from "../primitives.ts";
import { uniqueEvidenceRefs } from "./record.ts";
import type { HeuristicDependency, HeuristicEvaluationLimits } from "./types.ts";

/** Misuse of the measurement context; the session maps it to a failed evaluation. */
export class MeasurementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MeasurementError";
  }
}

export interface MeasurementBrokerOptions {
  /** Dependencies declared by the heuristic being evaluated. */
  readonly declared: readonly HeuristicDependency[];
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly missionFamily: MissionFamily | null;
  readonly recordedAt: MathComputeContext["recordedAt"];
  readonly signal: AbortSignal | null;
  readonly limits: HeuristicEvaluationLimits;
  readonly clock: (() => number) | null;
  /** Feature ids the evaluation consumed; measurements may only cite these. */
  readonly consumedFeatureIds: ReadonlySet<string>;
  /** Session-scoped memo of computed results; never shared across missions or runs. */
  readonly memo: Map<string, ReasoningResultEnvelope>;
  /** Called for every memo hit so the session can report reuse. */
  readonly onReuse: () => void;
  /**
   * Resolves a declared algorithm identity to the implementation the registry trusts. The
   * broker runs that object, never the one a heuristic passes: passing an object that merely
   * carries a registered identity must not execute its method body.
   */
  readonly resolveMathPrimitive: (algorithmId: string, version: string) => MathPrimitive | null;
}

export interface MeasurementBroker {
  measure<P extends MathPrimitive>(
    primitive: P,
    input: MathPrimitiveInput<P>,
    sourceFeatures: readonly NormalizedFeatureRecord[],
  ): ReasoningResultEnvelope;
  /** Envelopes computed through this broker (not reused), in production order. */
  computedResults(): readonly ReasoningResultEnvelope[];
  /** Every measurement consumed, including memo hits, in first-use order. */
  usedResults(): readonly ReasoningResultEnvelope[];
  /** Number of calls served from the session memo. */
  readonly reused: number;
  /** Number of primitive computations actually performed. */
  readonly computations: number;
}

/**
 * Reuse key: algorithm identity, canonical input and the exact provenance
 * (cited features and evidence references). A result is reused only when the
 * computation and its attribution are identical, so reuse can never carry a
 * measurement across different evidence or missions.
 */
function memoKey(
  primitive: MathPrimitive,
  input: unknown,
  inputRefs: readonly DerivationRef[],
  evidenceRefs: ReasoningResultEnvelope["evidenceRefs"],
): string {
  return hashCanonicalValue([
    primitive.algorithm.algorithmId,
    primitive.algorithm.version,
    toCanonicalInput(input),
    inputRefs,
    evidenceRefs,
  ]);
}

export function createMeasurementBroker(options: MeasurementBrokerOptions): MeasurementBroker {
  const declaredMath = new Set(
    options.declared
      .filter((dependency) => dependency.kind === "math-primitive")
      .map((dependency) =>
        dependency.kind === "math-primitive" ? `${dependency.algorithmId}@${dependency.version}` : "",
      ),
  );
  const computed: ReasoningResultEnvelope[] = [];
  const used = new Map<string, ReasoningResultEnvelope>();
  let reused = 0;

  const measure = <P extends MathPrimitive>(
    primitive: P,
    input: MathPrimitiveInput<P>,
    sourceFeatures: readonly NormalizedFeatureRecord[],
  ): ReasoningResultEnvelope => {
    const label = `${primitive.algorithm.algorithmId}@${primitive.algorithm.version}`;
    if (!declaredMath.has(label)) {
      throw new MeasurementError(`Mathematical primitive "${label}" is not declared as a dependency of the heuristic.`);
    }
    // Trusted identity: the declared label selects the registered implementation, and only
    // that implementation runs. The object a heuristic passed is consulted for its identity
    // alone, so an impostor body under a registered name never executes.
    const trusted = options.resolveMathPrimitive(primitive.algorithm.algorithmId, primitive.algorithm.version);
    if (trusted === null) {
      throw new MeasurementError(`Mathematical primitive "${label}" resolves to no registered implementation; no value is computed.`);
    }
    if (sourceFeatures.length === 0) {
      throw new MeasurementError("A measurement must cite the features it was computed from.");
    }
    for (const feature of sourceFeatures) {
      if (!options.consumedFeatureIds.has(feature.featureId)) {
        throw new MeasurementError(`Measurement cites feature "${feature.featureId}", which the evaluation did not consume.`);
      }
    }
    const inputRefs: DerivationRef[] = sourceFeatures.map((feature) => ({
      nodeKind: "feature",
      nodeId: feature.featureId,
      relation: "evaluated-from",
    }));
    const evidenceRefs = uniqueEvidenceRefs(sourceFeatures.flatMap((feature) => [...feature.evidenceRefs]));
    const key = memoKey(trusted, input, inputRefs, evidenceRefs);
    const hit = options.memo.get(key);
    if (hit) {
      used.set(key, hit);
      reused += 1;
      options.onReuse();
      return hit;
    }
    if (computed.length >= options.limits.maxPrimitiveCalls) {
      throw new MeasurementError(
        `Primitive call budget exhausted: at most ${options.limits.maxPrimitiveCalls} computations are allowed per evaluation; no value is computed.`,
      );
    }
    const result = computeMathPrimitive(trusted, input, {
      missionId: options.missionId,
      runId: options.runId,
      domainId: options.domainId,
      ...(options.missionFamily ? { missionFamily: options.missionFamily } : {}),
      inputRefs,
      evidenceRefs,
      recordedAt: options.recordedAt,
      ...(options.signal ? { signal: options.signal } : {}),
      limits: options.limits.primitiveLimits,
      ...(options.clock ? { clock: options.clock } : {}),
    });
    // Distinct feature sets may produce identical numbers. Never give two
    // different derivations the same persistent result identity.
    const envelope = { ...result, resultId: deriveStableId("rres", [result.resultId, key]) };
    used.set(key, envelope);
    options.memo.set(key, envelope);
    computed.push(envelope);
    return envelope;
  };

  return {
    measure,
    computedResults: () => [...computed],
    usedResults: () => [...used.values()],
    get reused() {
      return reused;
    },
    get computations() {
      return computed.length;
    },
  };
}
