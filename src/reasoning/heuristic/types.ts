/**
 * M3.1C modular heuristic runtime: shared types.
 *
 * A heuristic is a versioned, deterministic definition that evaluates normalized features and
 * may consume registered mathematical primitives. It produces a `HeuristicEvaluationResult`
 * (an existing reasoning contract) plus the mathematical `ReasoningResultEnvelope` records it
 * derived from. A measurement is never automatically a probability, a security classification
 * or a proposition-level evidence state: an evidence state is produced only by an explicitly
 * justified proposition verdict.
 */

import type {
  ComputationStatus,
  EvidenceGap,
  FeatureId,
  FeatureValueKind,
  HeuristicDefinition,
  MissionFamily,
  MissionId,
  NormalizedFeatureRecord,
  QuantitativeMeasurement,
  ReasoningResultEnvelope,
  RunId,
} from "../../contracts/index.ts";
import type { MathComputeContext } from "../envelope.ts";
import { DEFAULT_MATH_PRIMITIVE_LIMITS, type MathPrimitiveLimits } from "../numerical.ts";
import type { MathPrimitive, MathPrimitiveInput } from "../primitives.ts";
import type { CompositionOperator } from "./composition.ts";

/** Producer identity recorded in the deterministic attribution of every runtime evaluation. */
export const HEURISTIC_RUNTIME_PRODUCER_ID = "odyssey.heuristic-runtime";

/**
 * Required input representation: every supplied feature with this name must match.
 * By default exactly one value is required; `multiple` accepts one or more values
 * (a reference sample), consumed in feature-id order so the result does not depend
 * on the order in which the features were supplied.
 */
export interface HeuristicInputSpec {
  readonly featureName: string;
  readonly schemaVersion: string;
  readonly valueKind: FeatureValueKind;
  readonly multiple?: true;
}

/** Declared dependency: a mathematical primitive or another registered heuristic. */
export type HeuristicDependency =
  | { readonly kind: "math-primitive"; readonly algorithmId: string; readonly version: string }
  | { readonly kind: "heuristic"; readonly heuristicId: string; readonly version: string };

/** A proposition the heuristic is allowed to issue a four-valued verdict for. */
export interface PropositionDeclaration {
  readonly propositionKey: string;
  readonly description: string;
}

/** Proposition-level verdict states: the four approved evidence states, by name. */
export type PropositionVerdictState = "supported" | "contradicted" | "conflict" | "unknown";

/**
 * Explicit proposition-level verdict. The runtime derives the evidence state from the source
 * observations of the cited features, so a verdict can never rest on uncited input.
 */
export interface PropositionVerdict {
  readonly propositionKey: string;
  readonly state: PropositionVerdictState;
  /** Features whose source observations support the proposition; non-empty iff state is "supported" or "conflict". */
  readonly supportingFeatureIds: readonly FeatureId[];
  /** Features whose source observations contradict the proposition; non-empty iff state is "contradicted" or "conflict". */
  readonly contradictingFeatureIds: readonly FeatureId[];
  /** Why the verdict follows from the inputs; a verdict is never implicit. */
  readonly justification: string;
}

/** Statuses a heuristic may return; cancellation, failure and policy decisions belong to other owners. */
export type HeuristicNotComputedStatus = Extract<
  ComputationStatus,
  "missing-observations" | "insufficient-evidence" | "inapplicable" | "unavailable-model" | "invalid-input"
>;

export type HeuristicOutcome =
  | {
      readonly kind: "computed";
      readonly measurement: QuantitativeMeasurement | null;
      readonly interpretation: string;
      /** Absent when the heuristic produced only a measurement (evidenceState stays null). */
      readonly verdict?: PropositionVerdict;
      readonly gaps: readonly EvidenceGap[];
    }
  | {
      readonly kind: "not-computed";
      readonly status: HeuristicNotComputedStatus;
      readonly reason: string;
      readonly gaps: readonly EvidenceGap[];
    };

/** Required features resolved by declared name, in the order they were supplied. */
export interface HeuristicEvaluationInput {
  readonly features: ReadonlyMap<string, readonly NormalizedFeatureRecord[]>;
}

export interface HeuristicEvaluationContext {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly missionFamily: MissionFamily | null;
  readonly signal: AbortSignal | null;
  /**
   * Evaluate a declared mathematical primitive. The result is retained as a derived record
   * whose provenance points at `sourceFeatures`. Identical calls within a session are reused.
   */
  measure<P extends MathPrimitive>(
    primitive: P,
    input: MathPrimitiveInput<P>,
    sourceFeatures: readonly NormalizedFeatureRecord[],
  ): ReasoningResultEnvelope;
}

export interface HeuristicEvaluationLimits {
  /** Supplied features accepted by one evaluation request. */
  readonly maxInputFeatures: number;
  /** Primitive evaluations allowed for one deterministic heuristic evaluation. */
  readonly maxPrimitiveCalls: number;
  /** Component evaluations allowed for one composed heuristic. */
  readonly maxComponents: number;
  /** Bounds forwarded to every mathematical primitive. */
  readonly primitiveLimits: MathPrimitiveLimits;
}

export const DEFAULT_HEURISTIC_EVALUATION_LIMITS: HeuristicEvaluationLimits = {
  maxInputFeatures: 256,
  maxPrimitiveCalls: 16,
  maxComponents: 8,
  primitiveLimits: DEFAULT_MATH_PRIMITIVE_LIMITS,
};

interface HeuristicBase {
  /** Declarative, versioned metadata (existing reasoning contract). */
  readonly definition: HeuristicDefinition;
  readonly inputs: readonly HeuristicInputSpec[];
  readonly dependencies: readonly HeuristicDependency[];
  readonly propositions: readonly PropositionDeclaration[];
  /** Domain ids this heuristic applies to; absent means any domain. */
  readonly applicableDomainIds?: readonly string[];
  readonly evaluationMode: "deterministic-heuristic" | "deterministic-symbolic";
}

/** A heuristic whose evaluation is a deterministic method over normalized features. */
export interface DeterministicHeuristic extends HeuristicBase {
  readonly kind: "deterministic";
  /** Computational constraints declared by the definition; unspecified limits keep their defaults. */
  readonly limits?: Partial<HeuristicEvaluationLimits>;
  evaluate(input: HeuristicEvaluationInput, context: HeuristicEvaluationContext): HeuristicOutcome;
}

export interface HeuristicComponentRef {
  readonly heuristicId: string;
  readonly version: string;
}

/** A heuristic whose evaluation is a four-valued logical composition of registered heuristics. */
export interface ComposedHeuristic extends HeuristicBase {
  readonly kind: "composed";
  readonly operator: CompositionOperator;
  readonly components: readonly HeuristicComponentRef[];
}

export type Heuristic = DeterministicHeuristic | ComposedHeuristic;

export type HeuristicRef =
  | Heuristic
  | { readonly heuristicId: string; readonly version: string };

export type { MathComputeContext };
