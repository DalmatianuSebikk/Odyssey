// M3.1C heuristic runtime: harmless offline demonstrations. These definitions exist to
// exercise the generic runtime (simple, mathematical and composed evaluations). They are not
// a cybersecurity heuristic library and confer no operational capability.

import { MISSION_FAMILIES, type HeuristicDefinition, type NormalizedFeatureRecord } from "../../contracts/index.ts";
import { Z_SCORE } from "../primitives.ts";
import { HeuristicRegistry } from "./registry.ts";
import type {
  ComposedHeuristic,
  DeterministicHeuristic,
  Heuristic,
  HeuristicEvaluationContext,
  HeuristicEvaluationInput,
} from "./types.ts";

const VERSION = "1.0.0";

function definition(partial: Omit<HeuristicDefinition, "kind" | "version" | "domainId" | "missionFamilies">): HeuristicDefinition {
  return { ...partial, kind: "heuristic-definition", version: VERSION, domainId: "cross-domain", missionFamilies: MISSION_FAMILIES };
}

function only(input: HeuristicEvaluationInput, featureName: string): NormalizedFeatureRecord | null {
  const group = input.features.get(featureName);
  return group && group.length === 1 ? group[0]! : null;
}

/** Longest supported z-score threshold demonstration; a z-score is not a probability. */
const OUTLIER_Z_THRESHOLD = 3;

export const DEMO_DIGEST_MATCH: DeterministicHeuristic = {
  kind: "deterministic",
  evaluationMode: "deterministic-heuristic",
  definition: definition({
    heuristicId: "demo.document.digest-match",
    name: "Demonstration: declared digest equals observed digest",
    description: "Compares the digest declared for a document with the digest observed for its content.",
    requiredFeatureNames: ["document.declaredDigest", "document.observedDigest"],
    applicabilityConditions: ["Both digests were computed with the same hash algorithm and are encoded as hexadecimal."],
    assumptions: ["Digest comparison is exact after lower-casing; the hexadecimal format itself is not re-validated here."],
    limitations: [
      "A matching digest shows equality of the two recorded values; it says nothing about who produced either value.",
      "A differing digest shows the recorded values disagree; it does not by itself establish tampering.",
    ],
    outputSemantics: "Four-valued evidence for the proposition that the observed content digest equals the declared digest. No measurement, no probability, no severity.",
  }),
  inputs: [
    { featureName: "document.declaredDigest", schemaVersion: "sha256-hex-v1", valueKind: "string" },
    { featureName: "document.observedDigest", schemaVersion: "sha256-hex-v1", valueKind: "string" },
  ],
  dependencies: [],
  propositions: [
    { propositionKey: "demo.document.digest-match", description: "The observed content digest equals the digest declared for the document." },
  ],
  evaluate(input, context) {
    const declared = only(input, "document.declaredDigest");
    const observed = only(input, "document.observedDigest");
    if (!declared || !observed || typeof declared.value !== "string" || typeof observed.value !== "string") {
      return { kind: "not-computed", status: "invalid-input", reason: "Exactly one declared and one observed string digest are required.", gaps: [] };
    }
    const equal = declared.value.toLowerCase() === observed.value.toLowerCase();
    const cited = [declared.featureId, observed.featureId];
    void context;
    return {
      kind: "computed",
      measurement: null,
      interpretation: equal
        ? "The observed digest equals the digest declared for the document."
        : "The observed digest differs from the digest declared for the document.",
      verdict: equal
        ? { propositionKey: "demo.document.digest-match", state: "supported", supportingFeatureIds: cited, contradictingFeatureIds: [], justification: "The two recorded digests are equal after case normalisation." }
        : { propositionKey: "demo.document.digest-match", state: "contradicted", supportingFeatureIds: [], contradictingFeatureIds: cited, justification: "The two recorded digests differ." },
      gaps: [],
    };
  },
};

export const DEMO_SIZE_MATCH: DeterministicHeuristic = {
  kind: "deterministic",
  evaluationMode: "deterministic-heuristic",
  definition: definition({
    heuristicId: "demo.document.size-match",
    name: "Demonstration: declared byte length equals observed byte length",
    description: "Compares the byte length declared for a document with the byte length observed for its content.",
    requiredFeatureNames: ["document.declaredByteLength", "document.observedByteLength"],
    applicabilityConditions: ["Both lengths count the same byte representation of the document."],
    assumptions: ["Lengths are exact integers; no tolerance is applied."],
    limitations: ["Equal lengths are consistent with a match but do not establish one on their own."],
    outputSemantics: "Four-valued evidence for the proposition that the observed byte length equals the declared byte length. No measurement, no probability.",
  }),
  inputs: [
    { featureName: "document.declaredByteLength", schemaVersion: "unsigned-integer-v1", valueKind: "number" },
    { featureName: "document.observedByteLength", schemaVersion: "unsigned-integer-v1", valueKind: "number" },
  ],
  dependencies: [],
  propositions: [
    { propositionKey: "demo.document.size-match", description: "The observed byte length equals the byte length declared for the document." },
  ],
  evaluate(input) {
    const declared = only(input, "document.declaredByteLength");
    const observed = only(input, "document.observedByteLength");
    if (!declared || !observed || typeof declared.value !== "number" || typeof observed.value !== "number") {
      return { kind: "not-computed", status: "invalid-input", reason: "Exactly one declared and one observed numeric byte length are required.", gaps: [] };
    }
    const equal = declared.value === observed.value;
    const cited = [declared.featureId, observed.featureId];
    return {
      kind: "computed",
      measurement: null,
      interpretation: equal
        ? "The observed byte length equals the declared byte length."
        : "The observed byte length differs from the declared byte length.",
      verdict: equal
        ? { propositionKey: "demo.document.size-match", state: "supported", supportingFeatureIds: cited, contradictingFeatureIds: [], justification: "The two recorded byte lengths are equal." }
        : { propositionKey: "demo.document.size-match", state: "contradicted", supportingFeatureIds: [], contradictingFeatureIds: cited, justification: "The two recorded byte lengths differ." },
      gaps: [],
    };
  },
};

export const DEMO_TOKEN_LENGTH_OUTLIER: DeterministicHeuristic = {
  kind: "deterministic",
  evaluationMode: "deterministic-symbolic",
  definition: definition({
    heuristicId: "demo.token.length-outlier",
    name: "Demonstration: token length far from a reference sample",
    description: "Measures how far a subject token length lies from the mean of a reference sample of token lengths, as a z-score.",
    requiredFeatureNames: ["token.length", "subject.tokenLength"],
    applicabilityConditions: [
      "At least two reference lengths are supplied.",
      "Reference lengths come from the same measurement convention as the subject length.",
    ],
    assumptions: ["The reference lengths are treated as the complete population of interest (population variance convention)."],
    limitations: [
      "A z-score is a descriptive measurement in standard deviations; it is not a probability, a p-value or a security classification.",
      `The threshold |z| >= ${OUTLIER_Z_THRESHOLD} is an illustrative demonstration convention, not a calibrated decision rule.`,
      "Reference lengths with no variation yield no z-score; nothing is substituted.",
    ],
    outputSemantics: "A z-score measurement plus a four-valued demonstration verdict for the declared proposition. No probability.",
  }),
  inputs: [
    { featureName: "token.length", schemaVersion: "unsigned-integer-v1", valueKind: "number", multiple: true },
    { featureName: "subject.tokenLength", schemaVersion: "unsigned-integer-v1", valueKind: "number" },
  ],
  dependencies: [{ kind: "math-primitive", algorithmId: Z_SCORE.algorithm.algorithmId, version: Z_SCORE.algorithm.version }],
  propositions: [
    { propositionKey: "demo.token.unusual-length", description: "The subject token length lies at least three population standard deviations from the reference mean." },
  ],
  evaluate(input, context) {
    const references = input.features.get("token.length") ?? [];
    const subject = only(input, "subject.tokenLength");
    if (references.length < 2 || !subject || typeof subject.value !== "number" || references.some((feature) => typeof feature.value !== "number")) {
      return {
        kind: "not-computed",
        status: "insufficient-evidence",
        reason: "At least two numeric reference lengths and one numeric subject length are required; no z-score is computed.",
        gaps: [],
      };
    }
    const z = context.measure(
      Z_SCORE,
      { values: references.map((feature) => feature.value as number), value: subject.value, varianceConvention: "population" },
      [...references, subject],
    );
    if (z.status !== "computed" || z.measurement === null) {
      return {
        kind: "not-computed",
        status: z.status === "invalid-input" ? "invalid-input" : "insufficient-evidence",
        reason: `The z-score measurement did not compute (${z.status}): ${z.interpretation}`,
        gaps: [],
      };
    }
    const unusual = Math.abs(z.measurement.value) >= OUTLIER_Z_THRESHOLD;
    return {
      kind: "computed",
      measurement: z.measurement,
      interpretation: `The subject token length lies z = ${z.measurement.value} population standard deviations from the reference mean of ${references.length} length(s).`,
      verdict: unusual
        ? { propositionKey: "demo.token.unusual-length", state: "supported", supportingFeatureIds: [subject.featureId], contradictingFeatureIds: [], justification: `|z| = ${Math.abs(z.measurement.value)} meets the illustrative threshold of ${OUTLIER_Z_THRESHOLD}.` }
        : { propositionKey: "demo.token.unusual-length", state: "unknown", supportingFeatureIds: [], contradictingFeatureIds: [], justification: `|z| = ${Math.abs(z.measurement.value)} is below the illustrative threshold of ${OUTLIER_Z_THRESHOLD}; the proposition is neither supported nor contradicted.` },
      gaps: [],
    };
  },
};

export const DEMO_DOCUMENT_INTEGRITY: ComposedHeuristic = {
  kind: "composed",
  operator: "and",
  evaluationMode: "deterministic-heuristic",
  definition: definition({
    heuristicId: "demo.document.integrity",
    name: "Demonstration: digest and byte length both match their declarations",
    description: "Logical conjunction of the digest-match and size-match demonstrations.",
    requiredFeatureNames: [
      "document.declaredDigest",
      "document.observedDigest",
      "document.declaredByteLength",
      "document.observedByteLength",
    ],
    applicabilityConditions: ["Both component heuristics are applicable."],
    assumptions: ["The two components are treated as independent propositions for the purpose of this logical demonstration only."],
    limitations: ["A conjunction of two matching values is not a general statement about document integrity or trustworthiness."],
    outputSemantics: "Four-valued conjunction of the component verdicts. No measurement, no probability.",
  }),
  inputs: [...DEMO_DIGEST_MATCH.inputs, ...DEMO_SIZE_MATCH.inputs],
  dependencies: [
    { kind: "heuristic", heuristicId: DEMO_DIGEST_MATCH.definition.heuristicId, version: VERSION },
    { kind: "heuristic", heuristicId: DEMO_SIZE_MATCH.definition.heuristicId, version: VERSION },
  ],
  propositions: [
    { propositionKey: "demo.document.manifest-consistent", description: "Both the digest and the byte length of the document match their declarations." },
  ],
  components: [
    { heuristicId: DEMO_DIGEST_MATCH.definition.heuristicId, version: VERSION },
    { heuristicId: DEMO_SIZE_MATCH.definition.heuristicId, version: VERSION },
  ],
};

export const DEMO_HEURISTICS: readonly Heuristic[] = [DEMO_DIGEST_MATCH, DEMO_SIZE_MATCH, DEMO_TOKEN_LENGTH_OUTLIER, DEMO_DOCUMENT_INTEGRITY];

/** A registry holding the four demonstrations, registered in dependency order. */
export function createDemoHeuristicRegistry(): HeuristicRegistry {
  const registry = new HeuristicRegistry();
  for (const heuristic of DEMO_HEURISTICS) {
    registry.register(heuristic);
  }
  return registry;
}
