/**
 * Shared building blocks for domain reasoning producers (M3.1F).
 *
 * A producer restates what a domain's deterministic offline assessment already
 * established as observation and feature records, and names the registered
 * heuristic that evaluates them. Nothing here changes an assessment, its labels
 * or its citations.
 */

import {
  MISSION_FAMILIES,
  deriveStableId,
  evidenceReferenceFromCitation,
  hashCanonicalValue,
} from "../../contracts/index.ts";
import type {
  EvidenceCitation,
  EvidenceRecord,
  EvidenceReference,
  FeatureId,
  NormalizedFeatureRecord,
  ObservationId,
  ObservationRecord,
} from "../../contracts/index.ts";
import type {
  DeterministicHeuristic,
  HeuristicEvaluationInput,
  HeuristicOutcome,
} from "../../reasoning/index.ts";
import type {
  DomainHeuristicKnowledge,
  DomainReasoningDerivation,
  DomainReasoningDerivationInput,
  HeuristicMaturity,
} from "../types.ts";

/** Value of a prerequisite-status feature when every prerequisite was met. */
export const PREREQUISITES_MET = "met";
const TEXT_SCHEMA = "text-v1";

/**
 * The honest maturity of every heuristic integrated in M3.1F: implemented and
 * exercised by development tests on hand-derived synthetic fixtures. No
 * empirical evaluation and no statistical calibration has been performed, and
 * synthetic development fixtures are not evidence of either.
 */
export const IMPLEMENTED_ON_SYNTHETIC_FIXTURES: HeuristicMaturity = {
  status: "implemented",
  basis: "Development tests on hand-derived synthetic fixtures only",
  empiricalEvaluation: "none",
  statisticalCalibration: "none",
};

/** The part of a domain assessment that a label-based producer restates. */
export interface DomainAssessmentLike {
  readonly ok: true;
  readonly expectedLabel: string;
  readonly requiredSupportingCitations: readonly EvidenceCitation[];
  readonly missingPrerequisites: readonly {
    readonly code: string;
    readonly description: string;
  }[];
  readonly limitations: readonly string[];
  readonly rationale: string;
}

/** Resolves an assessment's citations against the committed evidence. */
export function citationsToRefs(
  evidence: readonly EvidenceRecord[],
  citations: readonly EvidenceCitation[],
): EvidenceReference[] {
  const byId = new Map(evidence.map((record) => [record.evidenceId, record] as const));
  const refs: EvidenceReference[] = [];
  const seen = new Set<string>();
  for (const citation of citations) {
    const record = byId.get(citation.evidenceId);
    if (record === undefined) continue;
    const ref = evidenceReferenceFromCitation(citation, record.provenance.sourceId);
    const key = `${ref.evidenceId}|${ref.contentHash}|${ref.locator}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push(ref);
  }
  return refs;
}

interface ObservationParams {
  readonly missionId: DomainReasoningDerivationInput["missionId"];
  readonly runId: DomainReasoningDerivationInput["runId"];
  readonly domainId: string;
  readonly producerId: string;
  readonly algorithmId: string;
  readonly algorithmVersion: string;
  readonly evidence: readonly EvidenceRecord[];
  readonly key: string;
  readonly statement: string;
  readonly observedValue: string;
  readonly refs: readonly EvidenceReference[];
  readonly recordedAt: DomainReasoningDerivationInput["recordedAt"];
  readonly limitations: readonly string[];
}

/** A deterministic observation that cites evidence the run committed. */
export function deterministicObservation(params: ObservationParams): ObservationRecord {
  const cited = new Set(params.refs.map((ref) => ref.evidenceId));
  const citedRecords = params.evidence.filter((record) => cited.has(record.evidenceId));
  return {
    kind: "observation",
    observationId: deriveStableId("obs", [params.missionId, params.runId, params.key]) as ObservationId,
    missionId: params.missionId,
    runId: params.runId,
    domainId: params.domainId,
    propositionKey: params.key,
    statement: params.statement,
    basis: "observed",
    observedValue: params.observedValue,
    unit: null,
    evidenceRefs: params.refs,
    derivedFrom: [...cited].map((nodeId) => ({ nodeKind: "evidence", nodeId, relation: "derived-from" })),
    attribution: {
      sourceKind: "deterministic",
      producerId: params.producerId,
      algorithmId: params.algorithmId,
      algorithmVersion: params.algorithmVersion,
      inputDigest: hashCanonicalValue(
        params.refs.map((ref) => [ref.evidenceId, ref.contentHash, ref.locator]),
      ),
    },
    synthetic: citedRecords.length > 0 && citedRecords.every((record) => record.synthetic),
    limitations: params.limitations,
    recordedAt: params.recordedAt,
  };
}

/** The text feature normalized from exactly one observation. */
export function textFeature(
  observation: ObservationRecord,
  normalizer: { readonly algorithmId: string; readonly version: string },
  recordedAt: DomainReasoningDerivationInput["recordedAt"],
): NormalizedFeatureRecord {
  return {
    kind: "normalized-feature",
    featureId: deriveStableId("feat", [
      observation.missionId,
      observation.runId,
      observation.propositionKey,
    ]) as FeatureId,
    missionId: observation.missionId,
    runId: observation.runId,
    domainId: observation.domainId,
    featureName: observation.propositionKey,
    schemaVersion: TEXT_SCHEMA,
    valueKind: "string",
    value: String(observation.observedValue),
    unit: null,
    sourceObservationIds: [observation.observationId],
    evidenceRefs: observation.evidenceRefs,
    normalizer: { algorithmId: normalizer.algorithmId, version: normalizer.version, category: "normalizer" },
    status: "computed",
    assumptions: [],
    limitations: observation.limitations,
    recordedAt,
  };
}

export interface LabelHeuristicSpec {
  readonly heuristicId: string;
  readonly version: string;
  readonly name: string;
  readonly description: string;
  readonly domainId: string;
  readonly prerequisiteFeature: string;
  readonly labelFeature: string;
  readonly propositionKey: string;
  readonly propositionDescription: string;
  /** Domain label → proposition state. */
  readonly verdicts: Readonly<Record<string, "supported" | "contradicted" | "unknown">>;
  readonly applicabilityConditions: readonly string[];
  readonly assumptions: readonly string[];
  readonly limitations: readonly string[];
  readonly outputSemantics: string;
}

/**
 * A deterministic heuristic that maps a domain assessment label onto a
 * four-valued proposition verdict. It carries no mathematical dependency and
 * produces no measurement.
 */
export function createLabelHeuristic(spec: LabelHeuristicSpec): DeterministicHeuristic {
  return {
    kind: "deterministic",
    definition: {
      kind: "heuristic-definition",
      heuristicId: spec.heuristicId,
      version: spec.version,
      name: spec.name,
      domainId: spec.domainId,
      missionFamilies: [...MISSION_FAMILIES],
      description: spec.description,
      requiredFeatureNames: [spec.prerequisiteFeature, spec.labelFeature],
      applicabilityConditions: spec.applicabilityConditions,
      assumptions: spec.assumptions,
      limitations: spec.limitations,
      outputSemantics: spec.outputSemantics,
    },
    inputs: [
      { featureName: spec.prerequisiteFeature, schemaVersion: TEXT_SCHEMA, valueKind: "string" },
      { featureName: spec.labelFeature, schemaVersion: TEXT_SCHEMA, valueKind: "string" },
    ],
    dependencies: [],
    propositions: [{ propositionKey: spec.propositionKey, description: spec.propositionDescription }],
    applicableDomainIds: [spec.domainId],
    evaluationMode: "deterministic-heuristic",
    evaluate(input: HeuristicEvaluationInput): HeuristicOutcome {
      const prerequisite = input.features.get(spec.prerequisiteFeature)?.[0];
      const label = input.features.get(spec.labelFeature)?.[0];
      if (prerequisite === undefined || label === undefined) {
        return {
          kind: "not-computed",
          status: "missing-observations",
          reason: `Required features "${spec.prerequisiteFeature}" and "${spec.labelFeature}" were not both supplied.`,
          gaps: [],
        };
      }
      if (prerequisite.value !== PREREQUISITES_MET) {
        return {
          kind: "not-computed",
          status: "missing-observations",
          reason: `The domain assessment reported an unmet prerequisite (${String(prerequisite.value)}); no label was produced.`,
          gaps: [
            {
              kind: "unobserved",
              code: String(prerequisite.value),
              description: "The domain assessment could not run to a label; the proposition was not evaluated.",
            },
          ],
        };
      }
      const state = spec.verdicts[String(label.value)] ?? "unknown";
      return {
        kind: "computed",
        measurement: null,
        interpretation: `Domain assessment label "${String(label.value)}" maps to proposition "${spec.propositionKey}" as ${state}. This restates the domain's deterministic assessment; it is a proposition verdict, not a probability.`,
        verdict: {
          propositionKey: spec.propositionKey,
          state,
          supportingFeatureIds: state === "supported" ? [label.featureId] : [],
          contradictingFeatureIds: state === "contradicted" ? [label.featureId] : [],
          justification: `The domain assessment labelled the question "${String(label.value)}".`,
        },
        gaps: [],
      };
    },
  };
}

export interface LabelReasoningConfig {
  readonly heuristic: { readonly heuristicId: string; readonly version: string };
  readonly producerId: string;
  readonly domainId: string;
  readonly normalizer: { readonly algorithmId: string; readonly version: string };
  readonly prerequisiteFeature: string;
  readonly labelFeature: string;
}

/**
 * Restates a domain assessment as records: a prerequisite-status observation,
 * plus a label observation when every prerequisite was met. Nothing is derived
 * when the assessment cites no committed evidence.
 */
export function deriveLabelReasoning(
  input: DomainReasoningDerivationInput,
  assessment: DomainAssessmentLike,
  config: LabelReasoningConfig,
): DomainReasoningDerivation {
  const refs = citationsToRefs(input.evidence, assessment.requiredSupportingCitations);
  if (refs.length === 0) return { heuristic: config.heuristic, observations: [], features: [] };
  const missing = assessment.missingPrerequisites[0];
  const base = {
    missionId: input.missionId,
    runId: input.runId,
    domainId: config.domainId,
    producerId: config.producerId,
    algorithmId: config.normalizer.algorithmId,
    algorithmVersion: config.normalizer.version,
    evidence: input.evidence,
    refs,
    recordedAt: input.recordedAt,
    limitations: assessment.limitations,
  };
  const observations: ObservationRecord[] = [
    deterministicObservation({
      ...base,
      key: config.prerequisiteFeature,
      statement:
        missing === undefined
          ? "Every prerequisite of the domain assessment was met."
          : missing.description,
      observedValue: missing === undefined ? PREREQUISITES_MET : missing.code,
    }),
  ];
  if (missing === undefined) {
    observations.push(
      deterministicObservation({
        ...base,
        key: config.labelFeature,
        statement: assessment.rationale,
        observedValue: assessment.expectedLabel,
      }),
    );
  }
  return {
    heuristic: config.heuristic,
    observations,
    features: observations.map((observation) => textFeature(observation, config.normalizer, input.recordedAt)),
  };
}

/** Assembles the versioned knowledge entry of one integrated heuristic. */
export function heuristicKnowledge(
  entry: Omit<DomainHeuristicKnowledge, "maturity">,
): DomainHeuristicKnowledge {
  return { ...entry, maturity: IMPLEMENTED_ON_SYNTHETIC_FIXTURES };
}
