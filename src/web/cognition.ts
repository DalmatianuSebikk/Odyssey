import {capabilities as learningCapabilities} from "../knowledge/learning.ts";
/**
 * ODYSSEY Cognition workspace — read-only inspection model (M3.1D).
 *
 * Projects what already exists (M3.1A–M3.1C: reasoning record contracts, the
 * mathematical primitives, the heuristic registry and any reasoning records
 * MONOLITH holds) into operator-readable views. It adds no operational capability.
 *
 * Boundaries:
 * - Read-only. Nothing here evaluates a heuristic, writes a record, calls a
 *   provider or takes part in a mission run.
 * - Mission-scoped. Records and evidence are loaded per mission through the
 *   existing MONOLITH accessors; no record leaves its mission partition.
 * - Honest. A missing result is reported as missing, never as a negative or
 *   zero-valued one. A subsystem that exists only as a library is never
 *   presented as taking part in mission workflows.
 * - The only computation is a synthetic, non-persisted demonstration of each
 *   registered mathematical primitive, resolved through the trusted registry.
 * - Laboratory (M3.2A). The only other computation is an experimental
 *   statistical evaluation that the operator explicitly requests: a registered
 *   operation runs on operator-supplied or synthetic parameters, the result is
 *   returned and never stored, and it is labelled experimental. No mission
 *   assessment, evidence state or persisted record receives a probability.
 */

import type {
  DerivationRelation,
  EvidenceRecord,
  FoundationalReasoningRecord,
  HeuristicEvaluationResult,
  IsoTimestamp,
  MissionFamily,
  MissionId,
  NormalizedFeatureRecord,
  ReasoningNodeKind,
  ReasoningResultEnvelope,
  RunId,
} from "../contracts/index.ts";
import { getReasoningNodeId, upstreamDerivationRefs } from "../contracts/index.ts";
import { inspectEvidenceReferenceIntegrity } from "../contracts/reasoning-validation.ts";
import type { MonolithStore } from "../monolith/index.ts";
import {
  DEFAULT_MATH_PRIMITIVE_LIMITS,
  DEFAULT_STATISTICAL_OPERATION_LIMITS,
  STATISTICAL_FAMILIES,
  computeMathPrimitive,
  computeStatisticalOperation,
  deriveEvidenceDependencies,
  DEMO_HEURISTICS,
  type CompositionOperator,
  type HeuristicComponentRef,
  type HeuristicDependency,
  type HeuristicEvaluationLimits,
  type HeuristicInputSpec,
  type HeuristicRegistry,
  type MathPrimitive,
  type EvidenceDependencyReport,
  type PropositionDeclaration,
  type RegisteredHeuristic,
  type StatisticalFamily,
  type StatisticalFieldKind,
  type StatisticalOperation,
  type StatisticalOperationLimits,
} from "../reasoning/index.ts";
import { MISSION_FAMILIES } from "../contracts/index.ts";
import type { DomainHeuristicKnowledge, StaticDomainRegistry } from "../discovery/index.ts";
import { collectMissionIds } from "./inspect.ts";

/** Records inspected per mission; a larger store is reported as truncated, never sampled silently. */
const MAX_REASONING_RECORDS_PER_MISSION = 500;

/** Identity of the synthetic demonstrations. It is not a mission and nothing is stored under it. */
const DEMONSTRATION_MISSION_ID = "cognition-demonstration";
const DEMONSTRATION_RUN_ID = "cognition-demonstration";
const DEMONSTRATION_RECORDED_AT = "2026-12-14T00:00:00.000Z";

// ---------------------------------------------------------------------------
// Shared scope loading
// ---------------------------------------------------------------------------

interface ReasoningScope {
  readonly missionId: string;
  readonly records: readonly FoundationalReasoningRecord[];
  readonly truncated: boolean;
  readonly evidence: readonly EvidenceRecord[];
}

function loadReasoningScopes(store: MonolithStore, focusMissionId: string | null): readonly ReasoningScope[] {
  return collectMissionIds(store, focusMissionId).map((missionId) => {
    const records = store.listReasoningRecords(missionId);
    return {
      missionId,
      records: records.slice(0, MAX_REASONING_RECORDS_PER_MISSION),
      truncated: records.length > MAX_REASONING_RECORDS_PER_MISSION,
      evidence: store.listEvidence(missionId),
    };
  });
}

function countBy(values: readonly string[]): readonly { readonly value: string; readonly count: number }[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value));
}

// ---------------------------------------------------------------------------
// Mathematics
// ---------------------------------------------------------------------------

export type MathPrimitiveLimitName = "maxSamples" | "maxStringLength" | "maxPairwiseCells" | "maxSetSize";

export type MathematicsGroup = "statistics" | "similarity" | "information-theory" | "unclassified";

const MATHEMATICS_GROUP_LABELS: Readonly<Record<MathematicsGroup, string>> = {
  statistics: "Statistics",
  similarity: "Similarity",
  "information-theory": "Information theory",
  unclassified: "Unclassified",
};

const MATHEMATICS_GROUPS: readonly MathematicsGroup[] = ["statistics", "similarity", "information-theory"];

interface CatalogueMetadata {
  readonly group: MathematicsGroup;
  readonly purpose: string;
  readonly inputConventions: string;
  readonly limits: readonly MathPrimitiveLimitName[];
  readonly demonstrationInput: unknown;
  readonly demonstrationNote: string;
}

const SAMPLE = [4, 8, 15, 16, 23, 42];
const SAMPLE_NOTE = "Synthetic sample [4, 8, 15, 16, 23, 42].";
const SAMPLE_INPUT = "`values`: array of numbers, compared in the sample's own unit.";
const SAMPLE_SAMPLE_NOTE = "Synthetic sample [4, 8, 15, 16, 23, 42]; sample variance convention.";
const STRING_INPUT = "`a`, `b`: two strings, compared code point by code point.";
const STRING_NOTE = 'Synthetic strings "kitten" and "sitting".';

/**
 * Curated explanations, keyed by algorithm id. Every other field of a catalogue
 * entry (formula, units, assumptions, limitations) is read from the registered
 * implementation, so this table only carries what the implementation does not
 * declare: its group, its mathematical purpose and the shape of its input.
 */
const CATALOGUE: Readonly<Record<string, CatalogueMetadata>> = {
  "odyssey.stats.mean": {
    group: "statistics",
    purpose: "Arithmetic mean of a numeric sample: a measure of central tendency in the sample's own unit.",
    inputConventions: SAMPLE_INPUT,
    limits: ["maxSamples"],
    demonstrationInput: SAMPLE,
    demonstrationNote: SAMPLE_NOTE,
  },
  "odyssey.stats.median": {
    group: "statistics",
    purpose:
      "Median of a numeric sample: the middle value of the sorted observations, or the mean of the two middle values for an even count. A measure of central tendency that extreme values barely move.",
    inputConventions: SAMPLE_INPUT,
    limits: ["maxSamples"],
    demonstrationInput: SAMPLE,
    demonstrationNote: SAMPLE_NOTE,
  },
  "odyssey.stats.population-variance": {
    group: "statistics",
    purpose: "Mean squared deviation from the sample mean under the population convention (divides by n): a measure of spread in squared input units.",
    inputConventions: SAMPLE_INPUT,
    limits: ["maxSamples"],
    demonstrationInput: SAMPLE,
    demonstrationNote: SAMPLE_NOTE,
  },
  "odyssey.stats.sample-variance": {
    group: "statistics",
    purpose: "Sum of squared deviations from the sample mean under the sample convention (divides by n − 1): a measure of spread in squared input units.",
    inputConventions: SAMPLE_INPUT,
    limits: ["maxSamples"],
    demonstrationInput: SAMPLE,
    demonstrationNote: SAMPLE_SAMPLE_NOTE,
  },
  "odyssey.stats.population-standard-deviation": {
    group: "statistics",
    purpose: "Square root of the population variance: spread in the sample's own unit.",
    inputConventions: SAMPLE_INPUT,
    limits: ["maxSamples"],
    demonstrationInput: SAMPLE,
    demonstrationNote: SAMPLE_NOTE,
  },
  "odyssey.stats.sample-standard-deviation": {
    group: "statistics",
    purpose: "Square root of the sample variance: spread in the sample's own unit.",
    inputConventions: SAMPLE_INPUT,
    limits: ["maxSamples"],
    demonstrationInput: SAMPLE,
    demonstrationNote: SAMPLE_SAMPLE_NOTE,
  },
  "odyssey.stats.median-absolute-deviation": {
    group: "statistics",
    purpose: "Median of the absolute deviations from the sample median: a measure of spread that extreme values barely move.",
    inputConventions: SAMPLE_INPUT,
    limits: ["maxSamples"],
    demonstrationInput: SAMPLE,
    demonstrationNote: SAMPLE_NOTE,
  },
  "odyssey.stats.z-score": {
    group: "statistics",
    purpose: "Signed distance of one value from the sample mean, in standard deviations under the declared variance convention.",
    inputConventions:
      '`values`: array of numbers; `value`: the number to standardize; `varianceConvention`: "population" or "sample", required because no default is assumed.',
    limits: ["maxSamples"],
    demonstrationInput: { values: SAMPLE, value: 42, varianceConvention: "sample" },
    demonstrationNote: "Value 42 against the synthetic sample [4, 8, 15, 16, 23, 42]; sample variance convention.",
  },
  "odyssey.similarity.levenshtein": {
    group: "similarity",
    purpose:
      "Minimum number of single-code-point insertions, deletions and substitutions, at unit cost, that turn one string into the other.",
    inputConventions: STRING_INPUT,
    limits: ["maxStringLength", "maxPairwiseCells"],
    demonstrationInput: { a: "kitten", b: "sitting" },
    demonstrationNote: STRING_NOTE,
  },
  "odyssey.similarity.normalized-levenshtein": {
    group: "similarity",
    purpose:
      "String similarity ratio in [0, 1]: (longer length − Levenshtein distance) / longer length. 1 means identical strings.",
    inputConventions: STRING_INPUT,
    limits: ["maxStringLength", "maxPairwiseCells"],
    demonstrationInput: { a: "kitten", b: "sitting" },
    demonstrationNote: STRING_NOTE,
  },
  "odyssey.similarity.hamming": {
    group: "similarity",
    purpose: "Number of code-point positions at which two strings of equal code-point length differ.",
    inputConventions: "`a`, `b`: two strings of equal code-point length, compared position by position.",
    limits: ["maxStringLength"],
    demonstrationInput: { a: "101101", b: "111100" },
    demonstrationNote: 'Synthetic strings "101101" and "111100".',
  },
  "odyssey.similarity.jaccard": {
    group: "similarity",
    purpose: "Set overlap ratio in [0, 1]: the size of the intersection divided by the size of the union.",
    inputConventions: "`a`, `b`: two arrays of strings, each treated as a set.",
    limits: ["maxSetSize"],
    demonstrationInput: { a: ["a", "b", "c", "d"], b: ["c", "d", "e", "f"] },
    demonstrationNote: "Synthetic sets {a, b, c, d} and {c, d, e, f}.",
  },
  "odyssey.information.frequency-distribution": {
    group: "information-theory",
    purpose:
      "Occurrences of each category in a symbol sequence. The measured value is the number of distinct categories observed; the per-category counts are kept as detail. A descriptive count, not a probability model.",
    inputConventions:
      '`source: "categories"` with `categories`: array of strings, or `source: "text"` with `text` and a declared `alphabet`. Optional `categoryUniverse` lists categories to count even when absent.',
    limits: ["maxSamples", "maxStringLength"],
    demonstrationInput: { source: "categories", categories: ["red", "blue", "red", "green", "red"] },
    demonstrationNote: "Synthetic category sequence [red, blue, red, green, red].",
  },
  "odyssey.information.shannon-entropy": {
    group: "information-theory",
    purpose:
      "Shannon entropy of the observed category frequencies, in bits per symbol, under an independent-symbol model. A descriptive measure of symbol unpredictability.",
    inputConventions:
      '`source: "categories"` with `categories`: array of strings, or `source: "text"` with `text` and a declared `alphabet`. Optional `categoryUniverse` lists categories to count even when absent.',
    limits: ["maxSamples", "maxStringLength"],
    demonstrationInput: { source: "categories", categories: ["a", "b", "a", "c", "a", "b", "a"] },
    demonstrationNote: "Synthetic category sequence [a, b, a, c, a, b, a].",
  },
};

export interface MathDemonstration {
  /** Null when this build carries no curated demonstration for the algorithm. */
  readonly note: string | null;
  readonly input: unknown;
  /**
   * A reasoning-result envelope computed at request time from the trusted
   * registered implementation. Synthetic and never persisted: its mission and
   * run identify the demonstration, not a mission.
   */
  readonly envelope: ReasoningResultEnvelope | null;
  readonly synthetic: true;
  readonly persisted: false;
}

export interface MathematicsCatalogueEntry {
  readonly algorithmId: string;
  readonly version: string;
  readonly group: MathematicsGroup;
  /** Deterministic explanation; null when this build carries no curated entry for the algorithm. */
  readonly purpose: string | null;
  /** Human-readable formula exactly as the registered implementation declares it. */
  readonly formula: string;
  /** Null when this build carries no curated entry for the algorithm. */
  readonly input: { readonly label: string; readonly conventions: string | null } | null;
  readonly output: { readonly unit: string; readonly scaleDescription: string };
  /** Bounded-computation limits this primitive enforces, at their default values. */
  readonly limits: readonly { readonly name: MathPrimitiveLimitName; readonly value: number }[];
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly limitations: readonly string[];
  readonly demonstration: MathDemonstration;
}

export interface MathematicsCatalogue {
  /** The mission whose stored results are listed; null when every mission is in scope. */
  readonly focusMissionId: string | null;
  readonly registry: "available" | "unavailable";
  readonly algorithmCount: number;
  /** Distinct versions among the registered implementations, with how many carry each. */
  readonly versions: readonly { readonly version: string; readonly algorithms: number }[];
  readonly groups: readonly { readonly id: MathematicsGroup; readonly label: string; readonly algorithms: number }[];
  readonly entries: readonly MathematicsCatalogueEntry[];
  /** Experimental statistical operations held by the same registry (M3.2A). Declarative only. */
  readonly statistical: StatisticalCatalogue;
  /** Reasoning-result envelopes stored in scope. Empty when no mission holds any. */
  readonly storedResults: {
    readonly missions: readonly string[];
    readonly total: number;
    readonly byStatus: readonly { readonly value: string; readonly count: number }[];
    readonly truncatedMissions: readonly string[];
    readonly results: readonly ReasoningResultEnvelope[];
  };
}

/** Bounds and examples come from the same catalogue as the laboratory. */
export function calculationOptions(registry: HeuristicRegistry) {
  return {
    primitives: registry.listMathPrimitives().map(({algorithmId, version}) => ({
      algorithmId, version, example: CATALOGUE[algorithmId]?.demonstrationInput ?? null,
    })),
    statistics: registry.listStatisticalOperations().map(({algorithmId, version}) => ({
      algorithmId, version, example: registry.resolveStatisticalOperation(algorithmId, version)?.demonstrationInput ?? null,
    })),
  };
}

function demonstrate(primitive: MathPrimitive, metadata: CatalogueMetadata | undefined): MathDemonstration {
  if (metadata === undefined) {
    return { note: null, input: null, envelope: null, synthetic: true, persisted: false };
  }
  const envelope = computeMathPrimitive(primitive, metadata.demonstrationInput, {
    missionId: DEMONSTRATION_MISSION_ID as MissionId,
    runId: DEMONSTRATION_RUN_ID as RunId,
    domainId: DEMONSTRATION_MISSION_ID,
    recordedAt: DEMONSTRATION_RECORDED_AT,
  });
  return {
    note: metadata.demonstrationNote,
    input: metadata.demonstrationInput,
    envelope,
    synthetic: true,
    persisted: false,
  };
}

function toCatalogueEntry(primitive: MathPrimitive): MathematicsCatalogueEntry {
  const metadata = CATALOGUE[primitive.algorithm.algorithmId];
  const group = metadata?.group ?? "unclassified";
  return {
    algorithmId: primitive.algorithm.algorithmId,
    version: primitive.algorithm.version,
    group,
    purpose: metadata?.purpose ?? null,
    formula: primitive.method,
    input:
      metadata === undefined
        ? null
        : { label: primitive.inputLabel, conventions: metadata.inputConventions },
    output: { unit: primitive.unit, scaleDescription: primitive.scaleDescription },
    limits: (metadata?.limits ?? []).map((name) => ({ name, value: DEFAULT_MATH_PRIMITIVE_LIMITS[name] })),
    assumptions: primitive.assumptions,
    applicabilityConditions: primitive.applicabilityConditions,
    limitations: primitive.limitations,
    demonstration: demonstrate(primitive, metadata),
  };
}

/** One catalogue entry per implementation the trusted registry holds, in its held order. */
function catalogueEntries(registry: HeuristicRegistry | null): readonly MathematicsCatalogueEntry[] {
  if (registry === null) return [];
  const entries: MathematicsCatalogueEntry[] = [];
  for (const identity of registry.listMathPrimitives()) {
    const primitive = registry.resolveMathPrimitive(identity.algorithmId, identity.version);
    if (primitive !== null) entries.push(toCatalogueEntry(primitive));
  }
  return entries;
}

/** The three curated groups, plus "unclassified" only when an algorithm has no curated entry. */
function mathematicsGroups(
  entries: readonly MathematicsCatalogueEntry[],
): readonly { readonly id: MathematicsGroup; readonly label: string; readonly algorithms: number }[] {
  const ids: readonly MathematicsGroup[] = [
    ...MATHEMATICS_GROUPS,
    ...(entries.some((entry) => entry.group === "unclassified") ? ["unclassified" as const] : []),
  ];
  return ids.map((id) => ({
    id,
    label: MATHEMATICS_GROUP_LABELS[id],
    algorithms: entries.filter((entry) => entry.group === id).length,
  }));
}

function versionSummary(
  entries: readonly MathematicsCatalogueEntry[],
): readonly { readonly version: string; readonly algorithms: number }[] {
  return countBy(entries.map((entry) => entry.version)).map(({ value, count }) => ({
    version: value,
    algorithms: count,
  }));
}

export function buildMathematicsCatalogue(
  store: MonolithStore,
  registry: HeuristicRegistry | null,
  focusMissionId: string | null,
): MathematicsCatalogue {
  const entries = catalogueEntries(registry);
  const scopes = loadReasoningScopes(store, focusMissionId);
  const stored = scopes.flatMap((scope) => scope.records.filter(isMathResult));
  return {
    focusMissionId,
    registry: registry === null ? "unavailable" : "available",
    algorithmCount: entries.length,
    versions: versionSummary(entries),
    groups: mathematicsGroups(entries),
    entries,
    statistical: buildStatisticalCatalogue(registry),
    storedResults: {
      missions: scopes.map((scope) => scope.missionId),
      total: stored.length,
      byStatus: countBy(stored.map((record) => record.status)),
      truncatedMissions: scopes.filter((scope) => scope.truncated).map((scope) => scope.missionId),
      results: stored,
    },
  };
}

function isMathResult(record: FoundationalReasoningRecord): record is ReasoningResultEnvelope {
  return record.kind === "reasoning-result";
}

// ---------------------------------------------------------------------------
// Experimental statistical mathematics (M3.2A)
// ---------------------------------------------------------------------------

export type StatisticalLimitName = keyof StatisticalOperationLimits;

/** Stated once for every operation instead of being repeated per catalogue entry. */
const LABORATORY_STATUS_CONVENTION =
  "Each laboratory evaluation reports its own computation status. Only `computed` carries a value. `missing-observations` means a required parameter was not supplied, `invalid-input` that a supplied parameter or a bounded limit was violated, `inapplicable` that the requested quantity is mathematically undefined for the supplied values (including an unresolved dependency assumption), and `cancelled` that the request was withdrawn. No value is substituted in any of these cases.";

const LABORATORY_DEMONSTRATION_SOURCE = "cognition-laboratory synthetic demonstration input";
const LABORATORY_OPERATOR_SOURCE = "cognition-laboratory operator-supplied input";

export interface StatisticalFieldInspection {
  readonly name: string;
  readonly label: string;
  readonly kind: StatisticalFieldKind;
  readonly description: string;
  readonly example: string;
  readonly options: readonly string[] | null;
}

export interface StatisticalCatalogueEntry {
  readonly operationId: string;
  readonly version: string;
  readonly family: StatisticalFamily;
  readonly title: string;
  readonly purpose: string;
  /** Human-readable formula exactly as the registered implementation declares it. */
  readonly formula: string;
  readonly inputLabel: string;
  /** Declarative input schema; the laboratory renders its form from these fields. */
  readonly fields: readonly StatisticalFieldInspection[];
  readonly output: { readonly unit: string; readonly scaleDescription: string };
  readonly numericalBoundaries: readonly string[];
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly limitations: readonly string[];
}

/** Declarative description of the registered statistical operations. It carries no numerical result. */
export interface StatisticalCatalogue {
  readonly registry: "available" | "unavailable";
  readonly operationCount: number;
  readonly versions: readonly { readonly version: string; readonly operations: number }[];
  readonly families: readonly {
    readonly id: StatisticalFamily;
    readonly label: string;
    readonly operations: number;
  }[];
  /** Bounded-computation limits every operation enforces, at their default values. */
  readonly limits: readonly { readonly name: StatisticalLimitName; readonly value: number }[];
  readonly statusConvention: string;
  readonly entries: readonly StatisticalCatalogueEntry[];
}

function statisticalEntry(operation: StatisticalOperation): StatisticalCatalogueEntry {
  return {
    operationId: operation.algorithm.algorithmId,
    version: operation.algorithm.version,
    family: operation.family,
    title: operation.title,
    purpose: operation.purpose,
    formula: operation.method,
    inputLabel: operation.inputLabel,
    fields: operation.fields.map((field) => ({
      name: field.name,
      label: field.label,
      kind: field.kind,
      description: field.description,
      example: field.example,
      options: field.options ?? null,
    })),
    output: { unit: operation.unit, scaleDescription: operation.scaleDescription },
    numericalBoundaries: operation.numericalBoundaries,
    assumptions: operation.assumptions,
    applicabilityConditions: operation.applicabilityConditions,
    limitations: operation.limitations,
  };
}

/** The registered implementations, in the trusted registry's held order. */
function heldStatisticalOperations(registry: HeuristicRegistry | null): readonly StatisticalOperation[] {
  if (registry === null) return [];
  const operations: StatisticalOperation[] = [];
  for (const identity of registry.listStatisticalOperations()) {
    const operation = registry.resolveStatisticalOperation(identity.algorithmId, identity.version);
    if (operation !== null) operations.push(operation);
  }
  return operations;
}

function buildStatisticalCatalogue(registry: HeuristicRegistry | null): StatisticalCatalogue {
  const entries = heldStatisticalOperations(registry).map(statisticalEntry);
  const limitNames = Object.keys(DEFAULT_STATISTICAL_OPERATION_LIMITS) as readonly StatisticalLimitName[];
  return {
    registry: registry === null ? "unavailable" : "available",
    operationCount: entries.length,
    versions: countBy(entries.map((entry) => entry.version)).map(({ value, count }) => ({
      version: value,
      operations: count,
    })),
    families: STATISTICAL_FAMILIES.map(({ id, label }) => ({
      id,
      label,
      operations: entries.filter((entry) => entry.family === id).length,
    })),
    limits:
      registry === null
        ? []
        : limitNames.map((name) => ({ name, value: DEFAULT_STATISTICAL_OPERATION_LIMITS[name] })),
    statusConvention: LABORATORY_STATUS_CONVENTION,
    entries,
  };
}

export interface LaboratoryRequest {
  readonly operation: string;
  /** Null selects the operation when exactly one version of it is registered. */
  readonly version: string | null;
  /** Ignored when `demonstration` is true. */
  readonly input: unknown;
  /** Run the registered synthetic demonstration input instead of `input`. */
  readonly demonstration: boolean;
}

export interface LaboratoryEvaluation {
  readonly operation: string;
  readonly version: string;
  readonly family: StatisticalFamily;
  readonly title: string;
  /**
   * Identification by invocation provenance, never by numerical equality: an operator-supplied input that
   * happens to equal a registered demonstration stays `operator-supplied`, and an actual demonstration run
   * stays `synthetic-demonstration`.
   */
  readonly source: "synthetic-demonstration" | "operator-supplied";
  readonly demonstrationNote: string | null;
  readonly experimental: true;
  readonly persisted: false;
  readonly input: unknown;
  /** Returned to the operator only. It is not a stored record of any mission. */
  readonly envelope: ReasoningResultEnvelope;
}

export type LaboratoryResolution =
  | { readonly ok: true; readonly evaluation: LaboratoryEvaluation }
  | {
      readonly ok: false;
      readonly code: "registry-unavailable" | "operation-not-found";
      readonly message: string;
    };

function resolveLaboratoryOperation(
  registry: HeuristicRegistry,
  request: LaboratoryRequest,
): StatisticalOperation | null {
  if (request.version !== null) {
    return registry.resolveStatisticalOperation(request.operation, request.version);
  }
  const held = registry
    .listStatisticalOperations()
    .filter((identity) => identity.algorithmId === request.operation);
  const version = held.length === 1 ? (held[0]?.version ?? null) : null;
  return version === null ? null : registry.resolveStatisticalOperation(request.operation, version);
}

/**
 * Evaluates one registered statistical operation on explicitly supplied input
 * under the demonstration identity. The operation object comes from the
 * trusted registry, never from the request; nothing is stored; a cancelled
 * request yields a cancelled envelope.
 */
export function evaluateInLaboratory(
  registry: HeuristicRegistry | null,
  request: LaboratoryRequest,
  signal?: AbortSignal,
): LaboratoryResolution {
  if (registry === null) {
    return {
      ok: false,
      code: "registry-unavailable",
      message: "No heuristic registry was supplied to this process, so no statistical operation can be evaluated.",
    };
  }
  const operation = resolveLaboratoryOperation(registry, request);
  if (operation === null) {
    return { ok: false, code: "operation-not-found", message: "No such registered statistical operation." };
  }
  // The source label follows the invocation: only an actual demonstration run is synthetic. Numerical
  // equality between an operator-supplied input and a registered demonstration does not change the label.
  const demonstration = request.demonstration;
  const envelope = computeStatisticalOperation(operation, demonstration ? operation.demonstrationInput : request.input, {
    missionId: DEMONSTRATION_MISSION_ID as MissionId,
    runId: DEMONSTRATION_RUN_ID as RunId,
    domainId: DEMONSTRATION_MISSION_ID,
    recordedAt: new Date().toISOString() as IsoTimestamp,
    ...(signal !== undefined ? { signal } : {}),
    parameterSource: demonstration
      ? { kind: "experimental-assumption", source: LABORATORY_DEMONSTRATION_SOURCE }
      : { kind: "operator-supplied", source: LABORATORY_OPERATOR_SOURCE },
  });
  return {
    ok: true,
    evaluation: {
      operation: operation.algorithm.algorithmId,
      version: operation.algorithm.version,
      family: operation.family,
      title: operation.title,
      source: demonstration ? "synthetic-demonstration" : "operator-supplied",
      demonstrationNote: demonstration ? operation.demonstrationNote : null,
      experimental: true,
      persisted: false,
      input: request.demonstration ? operation.demonstrationInput : request.input,
      envelope,
    },
  };
}

// ---------------------------------------------------------------------------
// Heuristics
// ---------------------------------------------------------------------------

/**
 * What an `evidenceState` on a heuristic evaluation means.
 * - "observation-aggregation": support and contradiction gathered from observations about one proposition.
 * - "four-valued-logical-composition": the AND/OR/NOT combination of component evaluation states.
 * Neither is a statistical probability, and neither is a numerical measurement.
 */
export type EvidenceSemantics = "observation-aggregation" | "four-valued-logical-composition" | "unknown";

/**
 * How a registered heuristic definition relates to mission workflows.
 * - "mission-producer": a domain capability declares it as part of its integrated
 *   offline reasoning producer, so OdysseyHarness evaluates it during a run.
 * - "demonstration-only": an offline demonstration definition; no run uses it.
 * - "registered-only": registered here, but no supplied domain integrates it.
 */
export type HeuristicIntegration =
  | {
      readonly state: "mission-producer";
      readonly producerId: string;
      readonly domainId: string;
      readonly domainRevision: string;
      readonly applicableMissionFamilies: readonly MissionFamily[];
  readonly unspecifiedMissionFamily: "evaluate" | "skip";
    }
  | { readonly state: "demonstration-only" }
  | { readonly state: "registered-only" };

/** A domain's integrated reasoning producer, as declared by the domain itself. */
export interface ReasoningProducerInspection {
  /** Versioned knowledge declared by this producer (required evidence, provenance, maturity). */
  readonly knowledge: readonly DomainHeuristicKnowledge[];
  readonly producerId: string;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly applicableMissionFamilies: readonly MissionFamily[];
  readonly unspecifiedMissionFamily: "evaluate" | "skip";
  readonly heuristics: readonly { readonly heuristicId: string; readonly version: string }[];
}

/** Where the read model learns which domains integrate reasoning. Omit it and nothing is integrated. */
export interface CognitionIntegrationOptions {
  readonly domains?: StaticDomainRegistry;
}

export function listReasoningProducers(
  domains: StaticDomainRegistry | undefined,
): readonly ReasoningProducerInspection[] {
  if (domains === undefined) return [];
  const producers: ReasoningProducerInspection[] = [];
  for (const capability of domains.listCapabilities()) {
    const producer = capability.reasoningProducer;
    if (producer === undefined) continue;
    producers.push({
      producerId: producer.producerId,
      domainId: capability.declaration.domainId,
      domainRevision: capability.declaration.domainRevision,
      applicableMissionFamilies:
        producer.applicableMissionFamilies === "all" ? [...MISSION_FAMILIES] : [...producer.applicableMissionFamilies],
      unspecifiedMissionFamily: producer.unspecifiedMissionFamily,
      knowledge: [...producer.knowledge],
      heuristics: producer.heuristics.map((heuristic) => ({
        heuristicId: heuristic.definition.heuristicId,
        version: heuristic.definition.version,
      })),
    });
  }
  return producers;
}

function integrationOf(
  heuristicId: string,
  version: string,
  producers: readonly ReasoningProducerInspection[],
): HeuristicIntegration {
  for (const producer of producers) {
    const declared = producer.heuristics.some(
      (heuristic) => heuristic.heuristicId === heuristicId && heuristic.version === version,
    );
    if (declared) {
      return {
        state: "mission-producer",
        producerId: producer.producerId,
        domainId: producer.domainId,
        domainRevision: producer.domainRevision,
        applicableMissionFamilies: producer.applicableMissionFamilies,
        unspecifiedMissionFamily: producer.unspecifiedMissionFamily,
      };
    }
  }
  const demonstration = DEMO_HEURISTICS.some(
    (heuristic) => heuristic.definition.heuristicId === heuristicId && heuristic.definition.version === version,
  );
  return demonstration ? { state: "demonstration-only" } : { state: "registered-only" };
}

export interface HeuristicDefinitionInspection {
  /** Declared knowledge for this exact version; null for demonstration-only or unregistered definitions. */
  readonly knowledge: DomainHeuristicKnowledge | null;
  readonly heuristicId: string;
  readonly version: string;
  readonly kind: "deterministic" | "composed";
  readonly name: string;
  readonly description: string;
  readonly domainId: string;
  readonly missionFamilies: readonly MissionFamily[];
  /** Null means the definition applies to any domain. */
  readonly applicableDomainIds: readonly string[] | null;
  readonly evaluationMode: string;
  readonly requiredFeatureNames: readonly string[];
  readonly inputs: readonly HeuristicInputSpec[];
  readonly dependencies: readonly HeuristicDependency[];
  readonly propositions: readonly PropositionDeclaration[];
  /** Present only for a composed heuristic. */
  readonly composition: {
    readonly operator: CompositionOperator;
    readonly components: readonly HeuristicComponentRef[];
  } | null;
  /** Overrides declared by the definition; null keeps every default limit. */
  readonly limits: Partial<HeuristicEvaluationLimits> | null;
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly limitations: readonly string[];
  readonly outputSemantics: string;
  /** Digest of the registered descriptor: everything but the evaluation method body. */
  readonly descriptorDigest: string;
  readonly evidenceSemantics: EvidenceSemantics;
  /** Relationship to mission workflows; a library definition is never presented as integrated. */
  readonly integration: HeuristicIntegration;
  /**
   * Stored evaluations of this exact version in scope. "not-evaluated" means no
   * record exists; it is not a negative result.
   */
  readonly evaluation: {
    readonly state: "not-evaluated" | "recorded";
    readonly recordCount: number;
    readonly byStatus: readonly { readonly value: string; readonly count: number }[];
    readonly latestRecordedAt: string | null;
  };
}

export interface HeuristicEvaluationInspection {
  /** The stored record, verbatim. */
  readonly record: HeuristicEvaluationResult;
  /** "computed" produced a value; every other status explains why none was produced. */
  readonly outcome: "computed" | "not-computed";
  /** Meaning of `record.evidenceState` for this evaluation. */
  readonly evidenceSemantics: EvidenceSemantics;
  /** True when the registry in this process does not hold the evaluated heuristic version. */
  readonly unregistered: boolean;
  /** Stored input features joined by id; a truncated mission can leave some unloaded. */
  readonly inputFeatures: readonly NormalizedFeatureRecord[];
}

export interface HeuristicInspection {
  readonly registry: "available" | "unavailable";
  readonly focusMissionId: string | null;
  readonly definitions: readonly HeuristicDefinitionInspection[];
  readonly evaluations: readonly HeuristicEvaluationInspection[];
  /** Stored evaluations whose heuristic version is not registered in this process. */
  readonly unregisteredEvaluationCount: number;
  readonly truncatedMissions: readonly string[];
}

function evidenceSemanticsOf(
  heuristicId: string,
  version: string,
  registry: HeuristicRegistry | null,
): { semantics: EvidenceSemantics; unregistered: boolean } {
  if (registry === null) return { semantics: "unknown", unregistered: true };
  const registered = registry.resolve({ heuristicId, version });
  if (registered === null) return { semantics: "unknown", unregistered: true };
  return {
    semantics: registered.heuristic.kind === "composed" ? "four-valued-logical-composition" : "observation-aggregation",
    unregistered: false,
  };
}

function toDefinitionInspection(
  registered: RegisteredHeuristic,
  evaluations: readonly HeuristicEvaluationResult[],
  integration: HeuristicIntegration,
  knowledge: DomainHeuristicKnowledge | null,
): HeuristicDefinitionInspection {
  const heuristic = registered.heuristic;
  const definition = heuristic.definition;
  return {
    knowledge,
    heuristicId: definition.heuristicId,
    version: definition.version,
    kind: heuristic.kind,
    name: definition.name,
    description: definition.description,
    domainId: definition.domainId,
    missionFamilies: definition.missionFamilies,
    applicableDomainIds: heuristic.applicableDomainIds ?? null,
    evaluationMode: heuristic.evaluationMode,
    requiredFeatureNames: definition.requiredFeatureNames,
    inputs: heuristic.inputs,
    dependencies: heuristic.dependencies,
    propositions: heuristic.propositions,
    composition:
      heuristic.kind === "composed"
        ? { operator: heuristic.operator, components: heuristic.components }
        : null,
    limits: heuristic.kind === "deterministic" ? (heuristic.limits ?? null) : null,
    assumptions: definition.assumptions,
    applicabilityConditions: definition.applicabilityConditions,
    limitations: definition.limitations,
    outputSemantics: definition.outputSemantics,
    descriptorDigest: registered.descriptorDigest,
    evidenceSemantics: heuristic.kind === "composed" ? "four-valued-logical-composition" : "observation-aggregation",
    integration,
    evaluation: {
      state: evaluations.length === 0 ? "not-evaluated" : "recorded",
      recordCount: evaluations.length,
      byStatus: countBy(evaluations.map((record) => record.status)),
      latestRecordedAt: evaluations.at(-1)?.recordedAt ?? null,
    },
  };
}

export function buildHeuristicInspection(
  store: MonolithStore,
  registry: HeuristicRegistry | null,
  focusMissionId: string | null,
  options: CognitionIntegrationOptions = {},
): HeuristicInspection {
  const scopes = loadReasoningScopes(store, focusMissionId);
  const producers = listReasoningProducers(options.domains);
  const knowledgeById = new Map<string, DomainHeuristicKnowledge>(
    producers.flatMap((producer) => producer.knowledge.map((entry) => [`${entry.heuristicId}@${entry.version}`, entry] as const)),
  );
  const featuresById = new Map<string, NormalizedFeatureRecord>();
  for (const record of scopes.flatMap((scope) => scope.records)) {
    if (record.kind === "normalized-feature") featuresById.set(record.featureId, record);
  }
  const stored = scopes
    .flatMap((scope) => scope.records)
    .filter((record): record is HeuristicEvaluationResult => record.kind === "heuristic-evaluation")
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.evaluationId.localeCompare(b.evaluationId));

  const storedByHeuristic = new Map<string, HeuristicEvaluationResult[]>();
  for (const record of stored) {
    const key = `${record.heuristicId}@${record.heuristicVersion}`;
    const list = storedByHeuristic.get(key);
    if (list === undefined) storedByHeuristic.set(key, [record]);
    else list.push(record);
  }

  const definitions: HeuristicDefinitionInspection[] = [];
  if (registry !== null) {
    for (const ref of registry.list()) {
      const registered = registry.resolve(ref);
      if (registered === null) continue;
      definitions.push(
        toDefinitionInspection(
          registered,
          storedByHeuristic.get(`${ref.heuristicId}@${ref.version}`) ?? [],
          integrationOf(ref.heuristicId, ref.version, producers),
          knowledgeById.get(`${ref.heuristicId}@${ref.version}`) ?? null,
        ),
      );
    }
  }

  const evaluations = stored.map((record): HeuristicEvaluationInspection => {
    const { semantics, unregistered } = evidenceSemanticsOf(record.heuristicId, record.heuristicVersion, registry);
    return {
      record,
      outcome: record.status === "computed" ? "computed" : "not-computed",
      evidenceSemantics: semantics,
      unregistered,
      inputFeatures: record.inputFeatureIds.flatMap((featureId) => {
        const feature = featuresById.get(featureId);
        return feature === undefined ? [] : [feature];
      }),
    };
  });

  return {
    registry: registry === null ? "unavailable" : "available",
    focusMissionId,
    definitions,
    evaluations,
    unregisteredEvaluationCount: evaluations.filter((evaluation) => evaluation.unregistered).length,
    truncatedMissions: scopes.filter((scope) => scope.truncated).map((scope) => scope.missionId),
  };
}

// ---------------------------------------------------------------------------
// Evidence and lineage
// ---------------------------------------------------------------------------

export interface CognitionEvidenceNode {
  readonly nodeKind: ReasoningNodeKind;
  readonly nodeId: string;
  readonly missionId: string;
  readonly runId: string;
  readonly summary: string;
  readonly status: string | null;
  /** Present on evidence nodes only. Raw content is never included. */
  readonly evidence: {
    readonly artifactKind: string;
    readonly mediaType: string;
    readonly contentHash: string;
    readonly byteLength: number;
    readonly synthetic: boolean;
    readonly basis: string;
    readonly trustClass: string;
  } | null;
}

/** A recorded reference, read as "from --relation--> to". `cites` is an evidence reference. */
export interface CognitionLineageLink {
  readonly from: { readonly nodeKind: ReasoningNodeKind; readonly nodeId: string };
  readonly to: { readonly nodeKind: ReasoningNodeKind; readonly nodeId: string };
  readonly relation: DerivationRelation | "cites";
  /** False when the referenced node is not among this mission's stored records or evidence. */
  readonly resolved: boolean;
}

export interface CognitionEvidenceIntegrityIssue {
  readonly nodeId: string;
  readonly code: string;
  readonly message: string;
}

export interface MissionEvidenceLineage {
  readonly missionId: string;
  readonly truncated: boolean;
  readonly counts: Readonly<Record<ReasoningNodeKind, number>>;
  readonly nodes: readonly CognitionEvidenceNode[];
  readonly links: readonly CognitionLineageLink[];
  /** Evidence references checked against the mission's stored artifacts, using the contract validator. */
  readonly integrity: {
    readonly referencesChecked: number;
    /** References for which the validator raised no issue at all. */
    readonly referencesIntact: number;
    readonly issues: readonly CognitionEvidenceIntegrityIssue[];
  };
  /**
   * Pairwise provenance relationships derived from the loaded records of this
   * mission. They describe overlap in provenance only; the statistical
   * dependence between any two records stays unknown.
   */
  readonly dependencies: EvidenceDependencyReport;
}

export interface CognitionEvidence {
  readonly focusMissionId: string | null;
  readonly missions: readonly MissionEvidenceLineage[];
}

function describeRecord(record: FoundationalReasoningRecord): { summary: string; status: string | null } {
  switch (record.kind) {
    case "observation":
      return { summary: record.statement, status: null };
    case "normalized-feature":
      return { summary: `${record.featureName} (${record.schemaVersion})`, status: record.status };
    case "heuristic-evaluation":
      return { summary: `${record.heuristicId}@${record.heuristicVersion}`, status: record.status };
    case "reasoning-result":
      return { summary: `${record.algorithm.algorithmId}@${record.algorithm.version}`, status: record.status };
    case "hypothesis":
      return { summary: record.statement, status: record.status };
    case "assessment-revision":
      return { summary: record.questionId, status: null };
  }
}

const RECORD_KIND_TO_NODE_KIND = {
  observation: "observation",
  "normalized-feature": "feature",
  "heuristic-evaluation": "heuristic-evaluation",
  "reasoning-result": "reasoning-result",
  hypothesis: "hypothesis",
  "assessment-revision": "assessment-revision",
} as const satisfies Record<FoundationalReasoningRecord["kind"], ReasoningNodeKind>;

function buildMissionLineage(scope: ReasoningScope): MissionEvidenceLineage {
  const nodes: CognitionEvidenceNode[] = scope.evidence.map((record) => ({
    nodeKind: "evidence" as const,
    nodeId: record.evidenceId,
    missionId: record.missionId,
    runId: record.runId,
    summary: record.artifactKind,
    status: null,
    evidence: {
      artifactKind: record.artifactKind,
      mediaType: record.mediaType,
      contentHash: record.contentHash,
      byteLength: record.byteLength,
      synthetic: record.synthetic,
      basis: record.basis,
      trustClass: record.trustClass,
    },
  }));
  const known = new Set(nodes.map((node) => `evidence:${node.nodeId}`));

  const issues: CognitionEvidenceIntegrityIssue[] = [];
  let referencesChecked = 0;
  let referencesIntact = 0;

  for (const record of scope.records) {
    const nodeId = getReasoningNodeId(record);
    const nodeKind = RECORD_KIND_TO_NODE_KIND[record.kind];
    const description = describeRecord(record);
    nodes.push({
      nodeKind,
      nodeId,
      missionId: record.missionId,
      runId: record.runId,
      summary: description.summary,
      status: description.status,
      evidence: null,
    });
    known.add(`${nodeKind}:${nodeId}`);

    // Every foundational record kind carries evidence references; each is checked on its own
    // against the stored artifacts, because one malformed reference can raise several issues.
    for (const ref of record.evidenceRefs) {
      referencesChecked += 1;
      const found = inspectEvidenceReferenceIntegrity([ref], {
        missionId: scope.missionId as MissionId,
        scopedEvidence: scope.evidence,
      });
      if (found.length === 0) referencesIntact += 1;
      for (const issue of found) issues.push({ nodeId, code: issue.code, message: issue.message });
    }
  }

  const links: CognitionLineageLink[] = [];
  const resolvedTarget = (nodeKind: ReasoningNodeKind, nodeId: string): boolean => known.has(`${nodeKind}:${nodeId}`);
  for (const record of scope.records) {
    const to = { nodeKind: RECORD_KIND_TO_NODE_KIND[record.kind], nodeId: getReasoningNodeId(record) };
    for (const ref of upstreamDerivationRefs(record)) {
      links.push({ from: { nodeKind: ref.nodeKind, nodeId: ref.nodeId }, to, relation: ref.relation, resolved: resolvedTarget(ref.nodeKind, ref.nodeId) });
    }
    for (const ref of record.evidenceRefs) {
      links.push({ from: { nodeKind: "evidence", nodeId: ref.evidenceId }, to, relation: "cites", resolved: resolvedTarget("evidence", ref.evidenceId) });
    }
  }

  const counts = {} as Record<ReasoningNodeKind, number>;
  for (const node of nodes) counts[node.nodeKind] = (counts[node.nodeKind] ?? 0) + 1;

  const derived = deriveEvidenceDependencies(scope.missionId, scope.records);
  // A truncated scope hides relationships among the records that were not loaded.
  const dependencies: EvidenceDependencyReport = scope.truncated
    ? {
        ...derived,
        truncated: true,
        note: `${derived.note} Only the first ${scope.records.length} records of this mission were loaded; relationships among the remaining records are not shown.`,
      }
    : derived;

  return {
    missionId: scope.missionId,
    truncated: scope.truncated,
    counts: {
      evidence: counts.evidence ?? 0,
      observation: counts.observation ?? 0,
      feature: counts.feature ?? 0,
      "heuristic-evaluation": counts["heuristic-evaluation"] ?? 0,
      "reasoning-result": counts["reasoning-result"] ?? 0,
      hypothesis: counts.hypothesis ?? 0,
      "assessment-revision": counts["assessment-revision"] ?? 0,
    },
    nodes,
    links,
    integrity: { referencesChecked, referencesIntact, issues },
    dependencies,
  };
}

export function buildCognitionEvidence(store: MonolithStore, focusMissionId: string | null): CognitionEvidence {
  return {
    focusMissionId,
    missions: loadReasoningScopes(store, focusMissionId).map(buildMissionLineage),
  };
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export type CognitionSubsystemState = "implemented" | "available" | "unavailable" | "planned";

export interface CognitionSubsystem {
  readonly id: string;
  readonly label: string;
  readonly state: CognitionSubsystemState;
  /**
   * True when mission runs of this build actually reach the subsystem. Only the
   * `source-code-review` producer is integrated; the note names its exact scope.
   */
  readonly inMissionWorkflow: boolean;
  readonly note: string;
}

export interface CognitionOverview {
  readonly focusMissionId: string | null;
  /** Missions inspected. Empty when the requested mission does not exist. */
  readonly missionScope: readonly string[];
  /** Mission family is a mission property (absent/null = unspecified, never inferred); the research domain belongs to runs. */
  readonly missions: readonly { readonly missionId: string; readonly missionFamily: MissionFamily | null }[];
  readonly mathematics: {
    readonly registry: "available" | "unavailable";
    readonly algorithms: number;
    readonly versions: readonly { readonly version: string; readonly algorithms: number }[];
    readonly groups: readonly { readonly id: MathematicsGroup; readonly label: string; readonly algorithms: number }[];
  };
  readonly heuristics: {
    readonly registry: "available" | "unavailable";
    readonly definitions: number;
    readonly deterministic: number;
    readonly composed: number;
  };
  readonly subsystems: readonly CognitionSubsystem[];
  /** Domain reasoning producers that the harness runs in this process. */
  readonly producers: readonly ReasoningProducerInspection[];
  /** Limitations of the current implementation, stated as facts. */
  readonly limitations: readonly string[];
  /** Stored heuristic evaluations in scope, by computation status. Empty when none are stored. */
  readonly evaluationRecords: {
    readonly total: number;
    readonly missions: readonly string[];
    readonly byStatus: readonly { readonly value: string; readonly count: number }[];
  };
  /** Stored mathematical result envelopes in scope, by computation status. */
  readonly mathResultRecords: {
    readonly total: number;
    readonly byStatus: readonly { readonly value: string; readonly count: number }[];
  };
  /** No reasoning computation is running or scheduled by this workspace. */
  readonly computation: { readonly active: false; readonly note: string };
}

const INTEGRATED_PRODUCER = "odyssey.source-code-review.line-guard-producer";
const INTEGRATED_HEURISTIC = "source-code-review.py-line-guard@1.0.0";
const INTEGRATED_PRIMITIVE = "odyssey.information.frequency-distribution@1.0.0";

const SUBSYSTEMS: readonly Omit<CognitionSubsystem, "state" | "note">[] = [
  { id: "mathematics", label: "Mathematical primitives", inMissionWorkflow: true },
  { id: "heuristic-registry", label: "Heuristic registry", inMissionWorkflow: true },
  { id: "heuristic-runtime", label: "Heuristic evaluation runtime", inMissionWorkflow: true },
  { id: "reasoning-persistence", label: "Reasoning record persistence (MONOLITH)", inMissionWorkflow: true },
  { id: "chandra-validation", label: "CHANDRA reasoning-record validation", inMissionWorkflow: true },
  { id: "cognition-inspection", label: "Cognition read-only inspection", inMissionWorkflow: false },
  { id: "statistical-mathematics", label: "Experimental statistical mathematics", inMissionWorkflow: false },
  { id: "knowledge-ledger", label: "Hypothesis and prediction knowledge ledger (MONOLITH)", inMissionWorkflow: false },
];

/** Subsystems that exist only through the registry supplied to this process. */
const REGISTRY_BOUNDED_SUBSYSTEMS: readonly string[] = ["heuristic-registry", "statistical-mathematics"];

const SUBSYSTEM_NOTES: Readonly<Record<string, string>> = {
  mathematics: `A library of deterministic primitives in three groups. Source-code-review mission runs call exactly one primitive, ${INTEGRATED_PRIMITIVE}, through one producer; this workspace demonstrates every primitive on synthetic input.`,
  "heuristic-registry": "",
  "heuristic-runtime": `Sessions evaluate registered heuristics over normalized features within bounded budgets. One producer invokes them during source-code-review mission runs (${INTEGRATED_PRODUCER}, heuristic ${INTEGRATED_HEURISTIC}); no other domain or definition is evaluated in a mission run.`,
  "reasoning-persistence":
    "Records are stored only when committed through the harness workflow after validation. Source-code-review mission runs commit observations, features, evaluations and mathematical results this way; no other domain produces reasoning records.",
  "chandra-validation": `Checks a record set before persistence: mission scope, run lineage, structure, evidence attribution and reference integrity. It validates the records of ${INTEGRATED_PRODUCER} in every such mission run; a rejected set is stored nowhere.`,
  "cognition-inspection":
    "This workspace. It projects registered definitions and stored records and never evaluates a heuristic or changes an assessment.",
  "statistical-mathematics": `Experimental statistical operations in ${STATISTICAL_FAMILIES.length} families: probability, odds and log-odds; Bayesian updates; sensitivity ranges; prediction loss; Beta-Bernoulli estimation. The laboratory uses explicit inputs. Learning also applies loss calculations to eligible stored forecasts.`,
  "knowledge-ledger":
    "Hypotheses, immutable assessment revisions, hypothesis relationships, prediction targets, prediction records and operator-declared verified outcomes are persisted only through the authorized knowledge-entry workflow after CHANDRA validation. No mission run produces them automatically; Learning scores eligible predictions on demand. No model is deployed from these records.",
};

const PLANNED_CAPABILITIES: readonly { readonly id: string; readonly label: string; readonly note: string }[] = [
  {
    id: "bayesian-inference",
    label: "Bayesian inference",
    note: "Not implemented. No mission inference is Bayesian: experimental Bayes updates from explicitly supplied priors and likelihood ratios can be evaluated in the laboratory only, and no mission assessment receives a probability.",
  },
  {
    id: "autonomous-hypothesis-evaluation",
    label: "Autonomous hypothesis evaluation",
    note: "Not implemented. No runtime proposes, evaluates or advances a hypothesis by itself; hypotheses and assessment revisions persist only when an operator enters them through the authorized knowledge workflow (see Hypotheses).",
  },
  {
    id: "expanded-independent-sal-review",
    label: "Expanded independent SAL review",
    note: "Not implemented. The SAL Review tab displays existing reviews. No extended reviewer of individual statistical evaluations runs here.",
  },
  {
    id: "parallel-evaluation-status",
    label: "Parallel evaluation status",
    note: "Not implemented. No parallel evaluation is scheduled or tracked.",
  },
  {
    id: "adaptive-learning",
    label: "Adaptive learning",
    note: "Not implemented. Nothing learns from past evaluations; definitions change only through new registered versions.",
  },
  {
    id: "formal-state-model-verification",
    label: "Formal state-model verification",
    note: "Not implemented. No formal state model or verifier exists for reasoning transitions.",
  },
];

const IMPLEMENTATION_LIMITATIONS: readonly string[] = [
  `Exactly one producer is integrated with mission runs: ${INTEGRATED_PRODUCER} (heuristic ${INTEGRATED_HEURISTIC}). No other domain, and no demonstration definition, is evaluated in a mission run.`,
  "The producer restates what the domain's line-level assessment already established. It is not a data-flow analysis, and no code is executed.",
  "Observations and measurements are recorded anew by every run; nothing is reused across runs or sessions beyond the memo of a single evaluation.",
  "The mission family of an integrated evaluation is declared by the domain producer, not by the mission record.",
  "The registry identifies a mathematical implementation by algorithm id and version; it does not fingerprint method bodies.",
  "Heuristic definitions are not stored as records. Hypotheses and assessment revisions persist only when an operator enters them; their probabilities, when present, are operator-supplied experimental judgments, not computed estimates.",
  "Evidence states are not statistical probabilities, calibration comparisons stay separate, and derived dependencies describe provenance overlap only.",
  "Composed heuristics and probabilistic reasoning have no mission producer; no mission run creates or advances a hypothesis, a prediction or a verified outcome.",
  "Learning scores operator forecasts. The laboratory accepts explicitly supplied or synthetic inputs. No mission assessment, evidence state or stored record receives a probability; no model is calibrated and nothing is learned from mission records.",
];

export function buildCognitionOverview(
  store: MonolithStore,
  registry: HeuristicRegistry | null,
  focusMissionId: string | null,
  options: CognitionIntegrationOptions = {},
): CognitionOverview {
  const producers = listReasoningProducers(options.domains);
  const scopes = loadReasoningScopes(store, focusMissionId);
  const records = scopes.flatMap((scope) => scope.records);
  const evaluations = records.filter((record) => record.kind === "heuristic-evaluation");
  const mathResults = records.filter(isMathResult);

  const entries = catalogueEntries(registry);

  const definitions = registry === null ? [] : registry.list().flatMap((ref) => {
    const registered = registry.resolve(ref);
    return registered === null ? [] : [registered.heuristic];
  });

  const subsystems: CognitionSubsystem[] = SUBSYSTEMS.map((subsystem) => {
    const registryBounded = REGISTRY_BOUNDED_SUBSYSTEMS.includes(subsystem.id);
    const state: CognitionSubsystemState = registryBounded
      ? registry === null
        ? "unavailable"
        : "available"
      : "implemented";
    let note = SUBSYSTEM_NOTES[subsystem.id] ?? "";
    if (registry === null && registryBounded) {
      note =
        subsystem.id === "heuristic-registry"
          ? "No heuristic registry was supplied to this process, so there are no definitions to inspect."
          : "No heuristic registry was supplied to this process, so no statistical operation can be inspected or evaluated.";
    } else if (subsystem.id === "heuristic-registry") {
      const integrated = definitions.filter(
        (heuristic) =>
          integrationOf(heuristic.definition.heuristicId, heuristic.definition.version, producers).state ===
          "mission-producer",
      ).length;
      note = `${definitions.length} registered definition(s): ${integrated} evaluated by a mission producer, ${definitions.length - integrated} offline demonstration(s) no mission run uses.`;
    } else if (subsystem.id === "statistical-mathematics") {
      note = `${registry?.listStatisticalOperations().length ?? 0} registered operation(s). ${note}`;
    }
    return { ...subsystem, state, note };
  });
  for(const entry of learningCapabilities)subsystems.push({...entry,state:"implemented",inMissionWorkflow:false});
  for (const capability of PLANNED_CAPABILITIES) {
    subsystems.push({ ...capability, state: "planned", inMissionWorkflow: false });
  }

  const evaluationMissions = scopes
    .filter((scope) => scope.records.some((record) => record.kind === "heuristic-evaluation"))
    .map((scope) => scope.missionId);

  return {
    focusMissionId,
    missionScope: scopes.map((scope) => scope.missionId),
    mathematics: {
      registry: registry === null ? "unavailable" : "available",
      algorithms: entries.length,
      versions: versionSummary(entries),
      groups: mathematicsGroups(entries),
    },
    heuristics: {
      registry: registry === null ? "unavailable" : "available",
      definitions: definitions.length,
      deterministic: definitions.filter((heuristic) => heuristic.kind === "deterministic").length,
      composed: definitions.filter((heuristic) => heuristic.kind === "composed").length,
    },
    missions: collectMissionIds(store, focusMissionId)
      .map((missionId) => store.getMission(missionId))
      .filter((mission): mission is NonNullable<typeof mission> => mission !== null)
      .map((mission) => ({ missionId: mission.missionId, missionFamily: mission.missionFamily ?? null })),
    subsystems,
    producers,
    limitations: IMPLEMENTATION_LIMITATIONS,
    evaluationRecords: {
      total: evaluations.length,
      missions: evaluationMissions,
      byStatus: countBy(evaluations.map((record) => record.status)),
    },
    mathResultRecords: {
      total: mathResults.length,
      byStatus: countBy(mathResults.map((record) => record.status)),
    },
    computation: {
      active: false,
      note: "No reasoning computation is running or scheduled. Records listed here are stored results.",
    },
  };
}
