// M3.1E: the source-code-review domain's reasoning producer. It restates what the existing
// offline assessment (py-line-guard-v1) already established about the supplied text as reasoning
// records: observations over the evidence, normalized features, and a registered deterministic
// heuristic that issues a proposition-level verdict. The assessment itself is not changed; the
// harness owns evaluation, CHANDRA validation and MONOLITH persistence.
import {
  CODE_REVIEW_DOMAIN_ID,
  CODE_REVIEW_DOMAIN_REVISION,
  CODE_REVIEW_HEURISTIC_ID,
  CODE_REVIEW_QUESTION_ID,
} from "./declaration.ts";
import { CODE_REVIEW_HEURISTIC_LIMITATION, assessCodeReview } from "./assess.ts";
import {
  MISSION_FAMILIES,
  deriveStableId,
  evidenceReferenceFromCitation,
  evidenceReferenceFromRecord,
  hashCanonicalValue,
  type EvidenceGap,
  type EvidenceRecord,
  type EvidenceReference,
  type FeatureId,
  type MissionId,
  type NormalizedFeatureRecord,
  type ObservationId,
  type ObservationRecord,
  type QuantitativeMeasurement,
  type RunId,
  type Sha256Digest,
} from "../../contracts/index.ts";
import {
  FREQUENCY_DISTRIBUTION,
  type DeterministicHeuristic,
  type HeuristicEvaluationContext,
  type HeuristicEvaluationInput,
  type HeuristicOutcome,
  type HeuristicRef,
  type MathPrimitiveInput,
  type PropositionVerdict,
} from "../../reasoning/index.ts";
import { heuristicKnowledge } from "../shared/reasoning.ts";
import type {
  DomainHeuristicKnowledge,
  DomainReasoningDerivation,
  DomainReasoningDerivationInput,
  DomainReasoningProducer,
} from "../types.ts";

export const CODE_REVIEW_LINE_GUARD_HEURISTIC_ID = "source-code-review.py-line-guard";
export const CODE_REVIEW_LINE_GUARD_HEURISTIC_VERSION = "1.0.0";
export const CODE_REVIEW_UNGUARDED_PATH_PROPOSITION = "source-code-review.unguarded-path";

export const PREREQUISITE_STATUS = "code.review.prerequisite-status";
export const MISSING_CONTEXT_COUNT = "code.review.missing-context-count";
export const ORIGIN_LINE = "code.guard.origin-line";
export const DERIVATION_COUNT = "code.guard.derivation-count";
export const GUARD_LINE_COUNT = "code.guard.guard-line-count";
export const SINK_COUNT = "code.guard.sink-count";
export const UNPROTECTED_SINK_COUNT = "code.guard.unprotected-sink-count";
export const AMBIGUOUS_SINK_COUNT = "code.guard.ambiguous-sink-count";
export const GUARDED_SINK_COUNT = "code.guard.guarded-sink-count";

const COUNT_SCHEMA = "unsigned-integer-v1";
const TEXT_SCHEMA = "text-v1";
const PREREQUISITES_MET = "met";

function requiredCount(input: HeuristicEvaluationInput, featureName: string): number {
  const feature = input.features.get(featureName)?.[0];
  if (feature === undefined || typeof feature.value !== "number") {
    throw new Error(`Required feature "${featureName}" was not resolved by the heuristic runtime.`);
  }
  return feature.value;
}

function requiredRecord(input: HeuristicEvaluationInput, featureName: string): NormalizedFeatureRecord {
  const feature = input.features.get(featureName)?.[0];
  if (feature === undefined) {
    throw new Error(`Required feature "${featureName}" was not resolved by the heuristic runtime.`);
  }
  return feature;
}

function requiredText(input: HeuristicEvaluationInput, featureName: string): string {
  const feature = input.features.get(featureName)?.[0];
  if (feature === undefined || typeof feature.value !== "string") {
    throw new Error(`Required feature "${featureName}" was not resolved by the heuristic runtime.`);
  }
  return feature.value;
}

function notComputed(status: "missing-observations", reason: string, gaps: readonly EvidenceGap[]): HeuristicOutcome {
  return { kind: "not-computed", status, reason, gaps };
}

/**
 * Restates the line heuristic's finding as a four-valued verdict on one proposition. The verdict
 * follows the domain's own label rule exactly: a conditional guard leaves the proposition unknown,
 * and a guarded path whose required context was not supplied is not evaluated at all.
 */
export const CODE_REVIEW_LINE_GUARD_HEURISTIC: DeterministicHeuristic = {
  kind: "deterministic",
  evaluationMode: "deterministic-symbolic",
  definition: {
    kind: "heuristic-definition",
    heuristicId: CODE_REVIEW_LINE_GUARD_HEURISTIC_ID,
    version: CODE_REVIEW_LINE_GUARD_HEURISTIC_VERSION,
    name: "Python line guard (py-line-guard-v1)",
    domainId: CODE_REVIEW_DOMAIN_ID,
    missionFamilies: [...MISSION_FAMILIES],
    description:
      "Deterministic line-level review of one Python function. Restates what the domain's " +
      "py-line-guard-v1 assessment established about the supplied text as a proposition-level " +
      "evidence state and a descriptive count. It is not a probability and not a code execution.",
    requiredFeatureNames: [
      PREREQUISITE_STATUS,
      MISSING_CONTEXT_COUNT,
      ORIGIN_LINE,
      DERIVATION_COUNT,
      GUARD_LINE_COUNT,
      SINK_COUNT,
      UNPROTECTED_SINK_COUNT,
      AMBIGUOUS_SINK_COUNT,
      GUARDED_SINK_COUNT,
    ],
    applicabilityConditions: [
      "One review contract and one Python source file are in scope, as the domain assessment requires.",
      "The contract's target function and input are present in the source file.",
    ],
    assumptions: [
      "Line text is the only evidence; nothing is executed, built or installed.",
      "Guard lines and dangerous operations are recognized by the contract's literal patterns.",
    ],
    limitations: [
      CODE_REVIEW_HEURISTIC_LIMITATION,
      "A verdict is a proposition-level evidence state about the supplied text, not a probability.",
      "A conditional guard leaves the verdict unknown.",
    ],
    outputSemantics:
      "Four-valued evidence state for the proposition " + CODE_REVIEW_UNGUARDED_PATH_PROPOSITION +
      " plus a descriptive frequency count of observed protection classes; never a probability.",
  },
  inputs: [
    { featureName: PREREQUISITE_STATUS, schemaVersion: TEXT_SCHEMA, valueKind: "string" },
    { featureName: MISSING_CONTEXT_COUNT, schemaVersion: COUNT_SCHEMA, valueKind: "number" },
    { featureName: ORIGIN_LINE, schemaVersion: COUNT_SCHEMA, valueKind: "number" },
    { featureName: DERIVATION_COUNT, schemaVersion: COUNT_SCHEMA, valueKind: "number" },
    { featureName: GUARD_LINE_COUNT, schemaVersion: COUNT_SCHEMA, valueKind: "number" },
    { featureName: SINK_COUNT, schemaVersion: COUNT_SCHEMA, valueKind: "number" },
    { featureName: UNPROTECTED_SINK_COUNT, schemaVersion: COUNT_SCHEMA, valueKind: "number" },
    { featureName: AMBIGUOUS_SINK_COUNT, schemaVersion: COUNT_SCHEMA, valueKind: "number" },
    { featureName: GUARDED_SINK_COUNT, schemaVersion: COUNT_SCHEMA, valueKind: "number" },
  ],
  dependencies: [
    {
      kind: "math-primitive",
      algorithmId: FREQUENCY_DISTRIBUTION.algorithm.algorithmId,
      version: FREQUENCY_DISTRIBUTION.algorithm.version,
    },
  ],
  propositions: [
    {
      propositionKey: CODE_REVIEW_UNGUARDED_PATH_PROPOSITION,
      description:
        "The declared input reaches a declared dangerous operation in the target function " +
        "without a guard line in between.",
    },
  ],
  applicableDomainIds: [CODE_REVIEW_DOMAIN_ID],
  evaluate(input, context): HeuristicOutcome {
    const prerequisite = requiredText(input, PREREQUISITE_STATUS);
    const missingContext = requiredCount(input, MISSING_CONTEXT_COUNT);
    const originLine = requiredCount(input, ORIGIN_LINE);
    const derivations = requiredCount(input, DERIVATION_COUNT);
    const guardLines = requiredCount(input, GUARD_LINE_COUNT);
    const sinks = requiredCount(input, SINK_COUNT);
    const unprotectedFeature = requiredRecord(input, UNPROTECTED_SINK_COUNT);
    const ambiguousFeature = requiredRecord(input, AMBIGUOUS_SINK_COUNT);
    const guardedFeature = requiredRecord(input, GUARDED_SINK_COUNT);
    const unprotected = countValue(unprotectedFeature);
    const ambiguous = countValue(ambiguousFeature);
    const guarded = countValue(guardedFeature);

    if (prerequisite !== PREREQUISITES_MET) {
      return notComputed("missing-observations", `The line review prerequisites were not met ("${prerequisite}"); no trace of the input exists to evaluate.`, [
        { kind: "unobserved", code: prerequisite, description: "The domain assessment reported this missing prerequisite.", affectedQuestionId: CODE_REVIEW_QUESTION_ID },
      ]);
    }
    if (unprotected === 0 && ambiguous === 0 && guarded > 0 && missingContext > 0) {
      return notComputed("missing-observations", `${missingContext} context file(s) required by the guard line(s) were not supplied; the guard could not be examined, so no verdict is issued.`, [
        { kind: "unobserved", code: "missing-context", description: "A guard line references context that was not supplied; the guard could not be examined.", affectedQuestionId: CODE_REVIEW_QUESTION_ID },
      ]);
    }

    let measurement: QuantitativeMeasurement | null = null;
    let measurementNote = "No frequency count was taken because no dangerous operation references the input.";
    if (sinks > 0) {
      // The distribution is order independent, so the per-class counts determine it exactly.
      const categories = [
        ...Array.from({ length: unprotected }, () => "unprotected"),
        ...Array.from({ length: ambiguous }, () => "ambiguous"),
        ...Array.from({ length: guarded }, () => "guarded"),
      ];
      const sequence: MathPrimitiveInput<typeof FREQUENCY_DISTRIBUTION> = { source: "categories", categories };
      const envelope = context.measure(FREQUENCY_DISTRIBUTION, sequence, [unprotectedFeature, ambiguousFeature, guardedFeature]);
      if (envelope.status === "computed" && envelope.measurement !== null) {
        measurement = envelope.measurement;
        measurementNote = `Frequency count of protection classes: ${envelope.measurement.value} distinct class(es) observed. A descriptive count, not a probability model.`;
      } else {
        measurementNote = `No frequency count was produced (status "${envelope.status}").`;
      }
    }

    const head = `Line heuristic ${CODE_REVIEW_HEURISTIC_ID}: input enters at line ${originLine}; ${derivations} derivation(s), ${guardLines} guard line(s), ${sinks} dangerous operation(s) (${unprotected} unprotected, ${ambiguous} ambiguous, ${guarded} guarded).`;
    let verdict: PropositionVerdict;
    if (unprotected > 0) {
      verdict = { propositionKey: CODE_REVIEW_UNGUARDED_PATH_PROPOSITION, state: "supported", supportingFeatureIds: [unprotectedFeature.featureId], contradictingFeatureIds: [], justification: `${unprotected} dangerous operation(s) reference the input with no guard line in between.` };
    } else if (ambiguous > 0) {
      verdict = { propositionKey: CODE_REVIEW_UNGUARDED_PATH_PROPOSITION, state: "unknown", supportingFeatureIds: [], contradictingFeatureIds: [], justification: `${ambiguous} dangerous operation(s) are reached only past a conditional guard line, which the line heuristic cannot decide.` };
    } else if (guarded > 0) {
      verdict = { propositionKey: CODE_REVIEW_UNGUARDED_PATH_PROPOSITION, state: "contradicted", supportingFeatureIds: [], contradictingFeatureIds: [guardedFeature.featureId], justification: `Every dangerous operation that references the input is preceded by an unconditional guard line.` };
    } else {
      verdict = { propositionKey: CODE_REVIEW_UNGUARDED_PATH_PROPOSITION, state: "contradicted", supportingFeatureIds: [], contradictingFeatureIds: [requiredRecord(input, SINK_COUNT).featureId], justification: `No dangerous operation in the function references the input; no path is observed. This is not a proof that the code is free of problems.` };
    }
    return {
      kind: "computed",
      measurement,
      interpretation: `${head} ${measurementNote} The evidence state is a proposition-level verdict about the supplied text, not a probability.`,
      verdict,
      gaps: [],
    };
  },
};

function countValue(feature: NormalizedFeatureRecord): number {
  if (typeof feature.value !== "number") {
    throw new Error(`Feature "${feature.featureName}" does not carry a numeric value.`);
  }
  return feature.value;
}

export const CODE_REVIEW_REASONING_PRODUCER_ID = "odyssey.source-code-review.line-guard-producer";

const LINE_RANGE = /^L(\d+)(?:-L(\d+))?$/;

type Citation = Parameters<typeof evidenceReferenceFromCitation>[0];

interface CitedEvidence {
  /** References to the review contract(s) the assessment cited. */
  readonly contract: readonly EvidenceReference[];
  /** References to source files the assessment cited. */
  readonly source: readonly EvidenceReference[];
  /** The record of the last cited source file: the traced function's own file. */
  readonly sourceRecord: EvidenceRecord | null;
  /** Line span of the citations in `sourceRecord`, or null when none resolves. */
  readonly examined: { readonly first: number; readonly last: number } | null;
}

function resolveCitations(evidence: readonly EvidenceRecord[], citations: readonly Citation[]): CitedEvidence {
  const byId = new Map(evidence.map((record) => [record.evidenceId, record] as const));
  const resolved: Array<{ reference: EvidenceReference; record: EvidenceRecord }> = [];
  for (const citation of citations) {
    const record = byId.get(citation.evidenceId);
    if (record !== undefined) {
      resolved.push({ reference: evidenceReferenceFromCitation(citation, record.provenance.sourceId), record });
    }
  }
  const ofKind = (artifactKind: string): readonly EvidenceReference[] =>
    resolved.filter((item) => item.record.artifactKind === artifactKind).map((item) => item.reference);
  const sourceRecord = resolved.findLast((item) => item.record.artifactKind === "source-file")?.record ?? null;
  const lines = resolved
    .filter((item) => item.record === sourceRecord)
    .map((item) => LINE_RANGE.exec(item.reference.locator))
    .filter((match): match is RegExpExecArray => match !== null)
    .flatMap((match) => (match[2] === undefined ? [Number(match[1])] : [Number(match[1]), Number(match[2])]));
  return {
    contract: ofKind("review-contract"),
    source: ofKind("source-file"),
    sourceRecord,
    examined: lines.length === 0 ? null : { first: Math.min(...lines), last: Math.max(...lines) },
  };
}

function lineRef(record: EvidenceRecord, line: number): EvidenceReference {
  return evidenceReferenceFromRecord(record, `L${line}`, "source-file");
}

function rangeRef(record: EvidenceRecord, first: number, last: number): EvidenceReference {
  return evidenceReferenceFromRecord(record, `L${first}-L${last}`, "source-file");
}

function observation(
  input: DomainReasoningDerivationInput,
  key: string,
  statement: string,
  observedValue: boolean | number | string | null,
  unit: string | null,
  evidenceRefs: readonly EvidenceReference[],
): ObservationRecord {
  return {
    kind: "observation",
    observationId: deriveStableId("obs", [input.missionId, input.runId, key]) as ObservationId,
    missionId: input.missionId,
    runId: input.runId,
    domainId: CODE_REVIEW_DOMAIN_ID,
    propositionKey: key,
    statement,
    basis: "observed",
    observedValue,
    unit,
    evidenceRefs,
    derivedFrom: [...new Set(evidenceRefs.map((reference) => reference.evidenceId))].map(
      (nodeId) => ({ nodeKind: "evidence", nodeId, relation: "derived-from" }) as const,
    ),
    attribution: {
      sourceKind: "deterministic",
      producerId: CODE_REVIEW_REASONING_PRODUCER_ID,
      algorithmId: CODE_REVIEW_HEURISTIC_ID,
      algorithmVersion: CODE_REVIEW_DOMAIN_REVISION,
      inputDigest: hashCanonicalValue(input.evidence.map((record) => [record.evidenceId, record.contentHash])),
    },
    synthetic: input.evidence.every((record) => record.synthetic),
    limitations: [CODE_REVIEW_HEURISTIC_LIMITATION],
    recordedAt: input.recordedAt,
  };
}

function feature(
  input: DomainReasoningDerivationInput,
  source: ObservationRecord,
  schemaVersion: string,
  valueKind: "number" | "string",
  unit: string | null,
): NormalizedFeatureRecord {
  return {
    kind: "normalized-feature",
    featureId: deriveStableId("feat", [input.missionId, input.runId, source.propositionKey]) as FeatureId,
    missionId: input.missionId,
    runId: input.runId,
    domainId: CODE_REVIEW_DOMAIN_ID,
    featureName: source.propositionKey,
    schemaVersion,
    valueKind,
    value: source.observedValue,
    unit,
    sourceObservationIds: [source.observationId],
    evidenceRefs: source.evidenceRefs,
    normalizer: {
      algorithmId: CODE_REVIEW_HEURISTIC_ID,
      version: CODE_REVIEW_DOMAIN_REVISION,
      category: "normalizer",
    },
    status: "computed",
    assumptions: [],
    limitations: [CODE_REVIEW_HEURISTIC_LIMITATION],
    recordedAt: input.recordedAt,
  };
}

function joinLines(lines: readonly number[]): string {
  return lines.join(", ");
}

/**
 * Deterministic reasoning producer for the offline code-review workflow. It restates, as
 * observations and features, what `assessCodeReview` already established from the supplied
 * evidence; it never assesses differently and never changes the assessment's own output.
 */
export const CODE_REVIEW_LINE_GUARD_KNOWLEDGE: DomainHeuristicKnowledge = heuristicKnowledge({
  heuristicId: CODE_REVIEW_LINE_GUARD_HEURISTIC_ID,
  version: CODE_REVIEW_LINE_GUARD_HEURISTIC_VERSION,
  domainId: CODE_REVIEW_DOMAIN_ID,
  requiredEvidence: ["review-contract", "source-file"],
  provenance:
    "Observations cite the contract and source-file lines the deterministic line assessment read; each feature normalizes one observation; the evaluation consumes exactly those features.",
});

export const CODE_REVIEW_REASONING_PRODUCER: DomainReasoningProducer = {
  producerId: CODE_REVIEW_REASONING_PRODUCER_ID,
  applicableMissionFamilies: "all",
  unspecifiedMissionFamily: "evaluate",
  heuristics: [CODE_REVIEW_LINE_GUARD_HEURISTIC],
  knowledge: [CODE_REVIEW_LINE_GUARD_KNOWLEDGE],

  derive(input: DomainReasoningDerivationInput): DomainReasoningDerivation {
    const heuristic: HeuristicRef = {
      heuristicId: CODE_REVIEW_LINE_GUARD_HEURISTIC_ID,
      version: CODE_REVIEW_LINE_GUARD_HEURISTIC_VERSION,
    };
    const empty: DomainReasoningDerivation = { heuristic, observations: [], features: [] };
    const assessment = assessCodeReview([...input.evidence], [...input.unsupportedRepresentations]);
    if (!assessment.ok) {
      return empty;
    }

    const cited = resolveCitations(input.evidence, assessment.requiredSupportingCitations);
    const allRefs: readonly EvidenceReference[] = [...cited.contract, ...cited.source];

    // Inconclusive without a trace: the only observable fact is which prerequisite is missing.
    if (assessment.trace === null) {
      const missing = assessment.missingPrerequisites[0];
      if (missing === undefined || allRefs.length === 0) {
        return empty;
      }
      const unmet = observation(input, PREREQUISITE_STATUS, missing.description, missing.code, null, allRefs);
      return {
        heuristic,
        observations: [unmet],
        features: [feature(input, unmet, TEXT_SCHEMA, "string", null)],
      };
    }

    const trace = assessment.trace;
    const source = cited.sourceRecord;
    if (source === null || cited.contract.length === 0 || cited.examined === null) {
      return empty;
    }
    const linesOrRange = (lines: readonly number[]): readonly EvidenceReference[] =>
      lines.length === 0 ? [rangeRef(source, cited.examined?.first ?? 1, cited.examined?.last ?? 1)] : lines.map((n) => lineRef(source, n));
    const sinksOf = (protection: string) => trace.sinks.filter((sink) => sink.protection === protection);
    const derivationLines = trace.derivations;
    const guardLines = trace.guardLines.map((guard) => guard.line);
    const sinkLines = trace.sinks.map((sink) => sink.line);

    const observations: ObservationRecord[] = [
      observation(
        input,
        PREREQUISITE_STATUS,
        "The line review prerequisites are met: a review contract names the target file, function and input, and the target source file was supplied.",
        PREREQUISITES_MET,
        null,
        cited.contract,
      ),
      observation(
        input,
        MISSING_CONTEXT_COUNT,
        trace.missingContext.length === 0
          ? "Every context file the review contract requires for guard decisions was supplied."
          : `Context the review contract requires for guard decisions was not supplied: ${trace.missingContext.join(", ")}.`,
        trace.missingContext.length,
        "count",
        cited.contract,
      ),
      observation(
        input,
        ORIGIN_LINE,
        `The input "${trace.input}" enters function "${trace.functionName}" at line ${trace.originLine} of ${trace.file}.`,
        trace.originLine,
        "line",
        [lineRef(source, trace.originLine)],
      ),
      observation(
        input,
        DERIVATION_COUNT,
        derivationLines.length === 0
          ? "No assignment inside the function derives from the input on the examined path."
          : `${derivationLines.length} assignment(s) inside the function derive from the input or from a variable assigned from it (lines ${joinLines(derivationLines)}).`,
        derivationLines.length,
        "count",
        linesOrRange(derivationLines),
      ),
      observation(
        input,
        GUARD_LINE_COUNT,
        guardLines.length === 0
          ? "No guard line appears on the examined path."
          : `${guardLines.length} guard line(s) appear on the examined path (lines ${joinLines(guardLines)}).`,
        guardLines.length,
        "count",
        linesOrRange(guardLines),
      ),
      observation(
        input,
        SINK_COUNT,
        sinkLines.length === 0
          ? "No declared dangerous operation inside the function references the input or a variable assigned from it."
          : `${sinkLines.length} declared dangerous operation(s) reference the input or a variable assigned from it (lines ${joinLines(sinkLines)}).`,
        sinkLines.length,
        "count",
        linesOrRange(sinkLines),
      ),
    ];

    const protectionCounts: ReadonlyArray<readonly [string, string, string, string]> = [
      [UNPROTECTED_SINK_COUNT, "unprotected", "is reached without any guard line", "No declared dangerous operation on the examined path is reached without a guard line."],
      [AMBIGUOUS_SINK_COUNT, "ambiguous", "is preceded only by a conditional guard that the supplied text does not decide", "No declared dangerous operation on the examined path depends on a conditional guard."],
      [GUARDED_SINK_COUNT, "guarded", "is preceded by an unconditional guard", "No declared dangerous operation on the examined path is preceded by an unconditional guard."],
    ];
    for (const [key, protection, phrase, zeroStatement] of protectionCounts) {
      const lines = sinksOf(protection).map((sink) => sink.line);
      observations.push(
        observation(
          input,
          key,
          lines.length === 0
            ? zeroStatement
            : `${lines.length} declared dangerous operation(s) ${phrase} (lines ${joinLines(lines)}).`,
          lines.length,
          "count",
          linesOrRange(lines),
        ),
      );
    }

    return {
      heuristic,
      observations,
      features: observations.map((item) =>
        feature(
          input,
          item,
          item.propositionKey === PREREQUISITE_STATUS ? TEXT_SCHEMA : COUNT_SCHEMA,
          item.propositionKey === PREREQUISITE_STATUS ? "string" : "number",
          item.unit,
        ),
      ),
    };
  },
};
