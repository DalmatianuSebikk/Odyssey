import type {
  DcsDeclaration,
  DcsQuestionSpec,
  DomainSupportValidationResult,
  DraftClaim,
  EvidenceRecord,
  IsoTimestamp,
  MissionFamily,
  MissionId,
  NormalizedFeatureRecord,
  ObservationRecord,
  RunId,
  UnsupportedRepresentationRecord,
} from "../contracts/index.ts";
import type { DeterministicHeuristic } from "../reasoning/index.ts";

export interface DomainPinRequest {
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly questionId: string;
}

export type DomainPinResolution =
  | {
      readonly ok: true;
      readonly declaration: DcsDeclaration;
      readonly question: DcsQuestionSpec;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
    };

export type RepresentationClassification =
  | { readonly supported: true }
  | {
      readonly supported: false;
      readonly code: "unsupported-artifact-kind" | "unsupported-media-type";
      readonly reason: string;
      readonly requiredByQuestion: boolean;
    };

export type ArtifactStructureInspection =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly errorKind: "malformed-fixture" | "unsupported-representation";
      readonly code: string;
      readonly message: string;
    };

export interface MockDraftSynthesisInput {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly questionId: string;
  readonly actorId: string;
  readonly modelIdentity: string;
  readonly scopedEvidence: readonly EvidenceRecord[];
  readonly unsupportedRepresentations: readonly UnsupportedRepresentationRecord[];
}

export type MockDraftSynthesisResult<TLabel extends string = string> =
  | {
      readonly ok: true;
      readonly message: string;
      readonly draftClaim: DraftClaim<TLabel>;
      readonly notes: readonly string[];
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
    };

export interface DomainReasoningDerivationInput {
  readonly missionId: MissionId;
  readonly runId: RunId;
  /** The domain question the run assesses. */
  readonly questionId: string;
  /** Evidence the harness committed to this run (mission-scoped, read-only). */
  readonly evidence: readonly EvidenceRecord[];
  readonly unsupportedRepresentations: readonly UnsupportedRepresentationRecord[];
  readonly recordedAt: IsoTimestamp;
}

export interface DomainReasoningDerivation {
  /** Registered runtime heuristic the derivation is evaluated with. */
  /** Registered heuristic the derivation is evaluated with (an exact reference). */
  readonly heuristic: { readonly heuristicId: string; readonly version: string };
  readonly observations: readonly ObservationRecord[];
  readonly features: readonly NormalizedFeatureRecord[];
}

/**
 * Optional deterministic reasoning producer of a domain (M3.1E). A producer restates
 * what the domain's own offline assessment already establishes as reasoning records
 * (observations and normalized features) and names the registered heuristic that
 * evaluates them. It never changes the assessment itself. The harness owns the
 * evaluation (heuristic runtime), validation (CHANDRA) and persistence (MONOLITH).
 */
/** How far a heuristic's evaluation has been validated. Synthetic development fixtures never count as empirical evidence. */
export interface HeuristicMaturity {
  readonly status:
    | "defined"
    | "implemented"
    | "mathematically-verified"
    | "empirically-evaluated"
    | "statistically-calibrated";
  /** What the status rests on. */
  readonly basis: string;
  readonly empiricalEvaluation: string;
  readonly statisticalCalibration: string;
}

/** Versioned knowledge entry for one integrated domain heuristic. */
export interface DomainHeuristicKnowledge {
  readonly heuristicId: string;
  readonly version: string;
  readonly domainId: string;
  readonly requiredEvidence: readonly string[];
  /** How observations cite evidence and reach the evaluation. */
  readonly provenance: string;
  readonly maturity: HeuristicMaturity;
}

export interface DomainReasoningProducer {
  readonly producerId: string;
  /** Mission family under which this offline workflow evaluates (no mission declares one yet). */
  /** Families this producer applies to. "all" means family-agnostic. Producers never assign a mission its family. */
  readonly applicableMissionFamilies: readonly MissionFamily[] | "all";
  /** Whether the producer evaluates missions whose family is unspecified. */
  readonly unspecifiedMissionFamily: "evaluate" | "skip";
  /** Runtime heuristic definitions this producer evaluates; the composition root registers them. */
  readonly heuristics: readonly DeterministicHeuristic[];
  /** Versioned knowledge entries for the heuristics above. */
  readonly knowledge: readonly DomainHeuristicKnowledge[];
  derive(input: DomainReasoningDerivationInput): DomainReasoningDerivation;
}

/**
 * Domain-independent contract implemented by each static DISCOVERY domain module.
 * Allows MONOLITH, CHANDRA, AE-35, HAL, the harness, and the CLI to operate without
 * coupling to any specific domain.
 */
export interface DomainCapability<TLabel extends string = string> {
  readonly declaration: DcsDeclaration;
  readonly rulesSummary: readonly string[];
  resolvePin(pin: DomainPinRequest): DomainPinResolution;
  classifyRepresentation(input: {
    readonly artifactKind: string;
    readonly mediaType: string;
    readonly questionId: string;
  }): RepresentationClassification;
  inspectArtifactStructure(input: {
    readonly artifactKind: string;
    readonly mediaType: string;
    readonly rawContent: string;
  }): ArtifactStructureInspection;
  validateDraftSupport(
    draft: DraftClaim<TLabel>,
    scopedEvidence: readonly EvidenceRecord[],
    unsupportedRepresentations?: readonly UnsupportedRepresentationRecord[],
  ): DomainSupportValidationResult<TLabel>;
  synthesizeMockDraft?: (
    input: MockDraftSynthesisInput,
  ) => MockDraftSynthesisResult<TLabel>;
  /** Deterministic reasoning integrated with the domain's offline assessment (M3.1E). */
  readonly reasoningProducer?: DomainReasoningProducer;
}
