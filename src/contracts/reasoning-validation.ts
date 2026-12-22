/**
 * Pure deterministic contract validation for M3.1A shared reasoning records.
 *
 * Enforces structural integrity, four-valued evidence consistency, separation of
 * computation status from evidence states, provenance/dependency invariants,
 * observation attribution rules and absence of fabricated probability defaults.
 * Cross-record reference integrity lives in reasoning-integrity.ts.
 *
 * Pure value validation only: zero filesystem, database, network or model side effects.
 */

import { isValidEvidenceLocatorSyntax } from "./locators.ts";
import {
  COMPUTATION_STATUSES,
  EVIDENCE_STATE_LABELS,
  HYPOTHESIS_LIFECYCLES,
  MISSION_FAMILIES,
  deriveEvidenceStateLabel,
  isInputDeterminedStatus,
  isParameterProvenanceKind,
  weakestParameterOrigin,
  type AlgorithmIdentity,
  type AssessmentRevisionRecord,
  type ComputationStatus,
  type ComputationalMetadata,
  type CorrelationCharacterization,
  type DependencyRelationKind,
  type DerivationRef,
  type DerivationRelation,
  type EvidenceDependencyRecord,
  type EvidenceReference,
  type EvidenceState,
  type ExpectedModelObservationAttribution,
  type FeatureValueKind,
  type FoundationalReasoningRecord,
  type HeuristicDefinition,
  type HeuristicEvaluationResult,
  type HypothesisRecord,
  type HypothesisStatus,
  type MissionFamily,
  type NormalizedFeatureRecord,
  type ObservationAttribution,
  type ObservationRecord,
  type ParameterProvenanceRecord,
  type QuantitativeMeasurement,
  type ReasoningNodeKind,
  type ReasoningResultEnvelope,
  type StatisticalDependencyStatus,
  type StatisticalModelLifecycleState,
  type StatisticalModelVersionRef,
  type UncertaintyRepresentation,
} from "./reasoning.ts";
import { CERTAINTY_CLASSIFICATIONS } from "./types.ts";
import type {
  CertaintyClassification,
  EvidenceBasis,
  EvidenceRecord,
  LocatorSyntax,
  MissionId,
  ValidationIssue,
} from "./types.ts";

export interface ContractValidationResult {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
}

export interface EvidenceScopeValidationOptions {
  readonly missionId?: MissionId;
  readonly scopedEvidence?: readonly EvidenceRecord[];
  readonly locatorSyntax?: LocatorSyntax;
}

const SHA256_RE = /^sha256:[0-9a-f]{64}$/;
const VALID_BASES: readonly EvidenceBasis[] = ["observed", "inferred", "unknown"];
const VALID_CERTAINTIES: readonly CertaintyClassification[] = CERTAINTY_CLASSIFICATIONS;
const VALID_NODE_KINDS: readonly ReasoningNodeKind[] = [
  "evidence",
  "observation",
  "feature",
  "heuristic-evaluation",
  "reasoning-result",
  "hypothesis",
  "assessment-revision",
];
const VALID_DERIVATION_RELATIONS: readonly DerivationRelation[] = [
  "derived-from",
  "normalized-from",
  "evaluated-from",
  "supports",
  "contradicts",
  "revises",
];
const VALID_DEPENDENCY_RELATIONS: readonly DependencyRelationKind[] = [
  "derived-from",
  "duplicate-observation",
  "shared-evidence-source",
  "shared-measurement",
  "explicit-statistical-dependency",
  "explicit-independence",
  "unknown-dependency",
];
const VALID_STATISTICAL_STATUSES: readonly StatisticalDependencyStatus[] = [
  "unknown",
  "dependent",
  "conditionally-independent",
  "independent",
];
const VALID_CORRELATIONS: readonly CorrelationCharacterization[] = [
  "unknown",
  "unmodeled",
  "partial-bounded",
  "identical-duplicate",
];
const VALID_MODEL_LIFECYCLES: readonly StatisticalModelLifecycleState[] = [
  "candidate",
  "approved-production",
  "retired",
];
const VALID_FEATURE_VALUE_KINDS: readonly FeatureValueKind[] = [
  "boolean",
  "number",
  "string",
  "categorical",
  "null",
];
const VALID_HYPOTHESIS_STATUSES: readonly HypothesisStatus[] = [
  "proposed",
  "under-evaluation",
  "supported",
  "contested",
  "weakened",
  "refuted",
  "unresolved",
  "withdrawn",
];

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isValidSha256(value: unknown): boolean {
  return typeof value === "string" && SHA256_RE.test(value);
}

export function isValidMissionFamily(value: unknown): value is MissionFamily {
  return typeof value === "string" && MISSION_FAMILIES.includes(value as MissionFamily);
}

function isValidComputationStatus(value: unknown): value is ComputationStatus {
  return typeof value === "string" && COMPUTATION_STATUSES.includes(value as ComputationStatus);
}

function toResult(issues: readonly ValidationIssue[]): ContractValidationResult {
  return { valid: issues.length === 0, issues };
}

export function validateAlgorithmIdentity(
  algorithm: AlgorithmIdentity,
  fieldPrefix: string,
  issues: ValidationIssue[],
): void {
  if (!isNonEmptyString(algorithm.algorithmId)) {
    issues.push({
      code: "invalid-algorithm-identity",
      message: `${fieldPrefix}.algorithmId must be a non-empty string.`,
    });
  }
  if (!isNonEmptyString(algorithm.version)) {
    issues.push({
      code: "invalid-algorithm-identity",
      message: `${fieldPrefix}.version must be a non-empty string.`,
    });
  }
}

function validateMeasurement(
  measurement: QuantitativeMeasurement,
  issues: ValidationIssue[],
): void {
  if (typeof measurement.value !== "number" || !Number.isFinite(measurement.value)) {
    issues.push({
      code: "invalid-measurement",
      message: "Quantitative measurement value must be a finite number.",
    });
  }
  if (!isNonEmptyString(measurement.unit)) {
    issues.push({
      code: "invalid-measurement",
      message: "Quantitative measurement must declare an explicit non-empty unit.",
    });
  }
  if (!isNonEmptyString(measurement.scaleDescription)) {
    issues.push({
      code: "invalid-measurement",
      message: "Quantitative measurement must declare a non-empty scaleDescription.",
    });
  }
}

/** Reject any non-finite or undefined number anywhere inside a structured mathematical result. */
function collectUnserializableNumbers(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (value === undefined) {
    issues.push({
      code: "unserializable-mathematical-result",
      message: `mathematical.result${path} is undefined; represent unavailable values as null with a normalization note.`,
    });
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      issues.push({
        code: "unserializable-mathematical-result",
        message: `mathematical.result${path} must be a finite number.`,
      });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectUnserializableNumbers(item, `${path}[${index}]`, issues));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      collectUnserializableNumbers(item, `${path}.${key}`, issues);
    }
  }
}

function validateMathematicalDetail(
  envelope: ReasoningResultEnvelope,
  issues: ValidationIssue[],
): void {
  const detail = envelope.mathematical;
  if (detail === undefined) {
    return;
  }
  if (envelope.status !== "computed") {
    issues.push({
      code: "mathematical-detail-on-uncomputed",
      message: `ReasoningResultEnvelope with status "${envelope.status}" must omit mathematical detail; only computed results carry structured output.`,
    });
    return;
  }
  if (!isNonEmptyString(detail.method)) {
    issues.push({
      code: "invalid-mathematical-detail",
      message: "mathematical.method must be a non-empty human-readable formula or evaluation method.",
    });
  }
  if (!Array.isArray(detail.normalization) || detail.normalization.some((note) => typeof note !== "string")) {
    issues.push({
      code: "invalid-mathematical-detail",
      message: "mathematical.normalization must be an array of convention declarations.",
    });
  }
  collectUnserializableNumbers(detail.result, "", issues);
}

function validateComputationalMetadata(
  meta: ComputationalMetadata,
  issues: ValidationIssue[],
  status: ComputationStatus,
): void {
  if (!isValidSha256(meta.inputDigest)) {
    issues.push({
      code: "invalid-computational-metadata",
      message: "computationalMetadata.inputDigest must be a valid sha256 digest.",
    });
  }
  if (meta.cacheKey !== null && !isValidSha256(meta.cacheKey)) {
    issues.push({
      code: "invalid-computational-metadata",
      message: "computationalMetadata.cacheKey must be null or a valid sha256 digest.",
    });
  }
  if (meta.cacheKey !== null && !isInputDeterminedStatus(status)) {
    issues.push({
      code: "cache-key-on-nondeterministic-outcome",
      message: `Status "${status}" depends on runtime circumstances and cannot carry a cacheKey; only input-determined outcomes are reusable.`,
    });
  }
  if (
    meta.durationMs !== null &&
    (typeof meta.durationMs !== "number" || !Number.isFinite(meta.durationMs) || meta.durationMs < 0)
  ) {
    issues.push({
      code: "invalid-computational-metadata",
      message: "computationalMetadata.durationMs must be null or a non-negative finite number.",
    });
  }
  if (
    typeof meta.llmCallsUsed !== "number" ||
    !Number.isInteger(meta.llmCallsUsed) ||
    meta.llmCallsUsed < 0
  ) {
    issues.push({
      code: "invalid-computational-metadata",
      message: "computationalMetadata.llmCallsUsed must be a non-negative integer.",
    });
  }
  if (meta.deterministic && meta.llmCallsUsed !== 0) {
    issues.push({
      code: "deterministic-computation-used-llm",
      message: "Deterministic mathematical calculations must not invoke LLM calls (llmCallsUsed must be 0).",
    });
  }
}

export function validateStatisticalModelVersionRef(
  ref: StatisticalModelVersionRef,
  issues: ValidationIssue[],
): void {
  if (!isNonEmptyString(ref.modelId)) {
    issues.push({
      code: "invalid-statistical-model-ref",
      message: "Statistical modelVersion.modelId must be a non-empty string.",
    });
  }
  if (!isNonEmptyString(ref.version)) {
    issues.push({
      code: "invalid-statistical-model-ref",
      message: "Statistical modelVersion.version must be a non-empty string.",
    });
  }
  if (!VALID_MODEL_LIFECYCLES.includes(ref.lifecycleState)) {
    issues.push({
      code: "invalid-statistical-model-ref",
      message: `Statistical modelVersion.lifecycleState must be one of ${VALID_MODEL_LIFECYCLES.join(", ")}.`,
    });
  }
  if (!isValidSha256(ref.parameterDigest)) {
    issues.push({
      code: "invalid-statistical-model-ref",
      message: "Statistical modelVersion.parameterDigest must be a valid sha256 digest.",
    });
  }
}

/**
 * Evidence-integrity issues for one set of references against the evidence scoped to a
 * mission. A read-only projection of `validateEvidenceRefs` for operator inspection
 * (M3.1D Cognition workspace): it reports what the validator would reject and takes
 * no part in any decision path.
 */
export function inspectEvidenceReferenceIntegrity(
  refs: readonly EvidenceReference[],
  options: EvidenceScopeValidationOptions,
): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  validateEvidenceRefs(refs, options, issues);
  return issues;
}

export function validateEvidenceRefs(
  refs: readonly EvidenceReference[],
  options: EvidenceScopeValidationOptions | undefined,
  issues: ValidationIssue[],
): void {
  const byId = new Map<string, EvidenceRecord>();
  if (options?.scopedEvidence) {
    for (const ev of options.scopedEvidence) {
      byId.set(ev.evidenceId, ev);
    }
  }

  for (const ref of refs) {
    if (!isNonEmptyString(ref.evidenceId)) {
      issues.push({
        code: "invalid-evidence-reference",
        message: "EvidenceReference.evidenceId must be a non-empty string.",
      });
      continue;
    }
    if (!isValidSha256(ref.contentHash)) {
      issues.push({
        code: "invalid-evidence-reference",
        message: `EvidenceReference "${ref.evidenceId}" has an invalid sha256 contentHash.`,
        evidenceId: ref.evidenceId,
      });
    }
    if (options?.locatorSyntax && !isValidEvidenceLocatorSyntax(options.locatorSyntax, ref.locator)) {
      issues.push({
        code: "invalid-evidence-locator",
        message: `EvidenceReference "${ref.evidenceId}" locator "${ref.locator}" is invalid for syntax "${options.locatorSyntax}".`,
        evidenceId: ref.evidenceId,
        locator: ref.locator,
      });
    }
    if (options?.scopedEvidence) {
      const record = byId.get(ref.evidenceId);
      if (!record) {
        issues.push({
          code: "evidence-not-in-scope",
          message: `EvidenceReference "${ref.evidenceId}" is not present in the scoped mission evidence.`,
          evidenceId: ref.evidenceId,
        });
        continue;
      }
      if (options.missionId !== undefined && record.missionId !== options.missionId) {
        issues.push({
          code: "cross-mission-evidence-reference",
          message: `EvidenceReference "${ref.evidenceId}" belongs to a different mission and is forbidden.`,
          evidenceId: ref.evidenceId,
        });
      }
      if (record.contentHash !== ref.contentHash) {
        issues.push({
          code: "evidence-hash-mismatch",
          message: `EvidenceReference "${ref.evidenceId}" contentHash does not match the persisted artifact hash.`,
          evidenceId: ref.evidenceId,
        });
      }
    }
  }
}

export function validateDerivationRefs(
  selfKind: ReasoningNodeKind,
  selfId: string,
  refs: readonly DerivationRef[],
  issues: ValidationIssue[],
): void {
  for (const ref of refs) {
    if (!VALID_NODE_KINDS.includes(ref.nodeKind)) {
      issues.push({
        code: "invalid-derivation-ref",
        message: `Invalid derivation nodeKind "${String(ref.nodeKind)}".`,
      });
    }
    if (!isNonEmptyString(ref.nodeId)) {
      issues.push({
        code: "invalid-derivation-ref",
        message: "DerivationRef.nodeId must be a non-empty string.",
      });
    }
    if (!VALID_DERIVATION_RELATIONS.includes(ref.relation)) {
      issues.push({
        code: "invalid-derivation-ref",
        message: `Invalid derivation relation "${String(ref.relation)}".`,
      });
    }
    if (ref.nodeKind === selfKind && ref.nodeId === selfId) {
      issues.push({
        code: "self-derivation-cycle",
        message: `Node ${selfKind}:${selfId} cannot derive from itself.`,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Public contract validators
// ---------------------------------------------------------------------------

/** Validate four-valued `EvidenceState` internal consistency. */
export function validateEvidenceState(state: EvidenceState): ContractValidationResult {
  const issues: ValidationIssue[] = [];
  if (typeof state.hasSupport !== "boolean" || typeof state.hasContradiction !== "boolean") {
    issues.push({
      code: "invalid-evidence-state",
      message: "EvidenceState.hasSupport and hasContradiction must be booleans.",
    });
    return toResult(issues);
  }
  if (!EVIDENCE_STATE_LABELS.includes(state.state)) {
    issues.push({
      code: "invalid-evidence-state",
      message: `EvidenceState.state must be one of ${EVIDENCE_STATE_LABELS.join(", ")}.`,
    });
    return toResult(issues);
  }
  const expected = deriveEvidenceStateLabel(state.hasSupport, state.hasContradiction);
  if (state.state !== expected) {
    issues.push({
      code: "inconsistent-evidence-state",
      message: `EvidenceState label "${state.state}" contradicts (hasSupport=${state.hasSupport}, hasContradiction=${state.hasContradiction}); expected "${expected}".`,
    });
  }
  return toResult(issues);
}

/** Validate observation attribution and optional trusted model-runtime anti-spoofing expectation. */
export function validateObservationAttribution(
  attribution: ObservationAttribution,
  expectedModel?: ExpectedModelObservationAttribution,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (expectedModel && attribution.sourceKind !== "model-generated") {
    issues.push({
      code: "attribution-source-spoofing",
      message: `Model-runtime output cannot claim sourceKind "${attribution.sourceKind}"; expected "model-generated".`,
    });
  }

  switch (attribution.sourceKind) {
    case "deterministic":
      if (!isNonEmptyString(attribution.producerId)) {
        issues.push({
          code: "invalid-observation-attribution",
          message: "Deterministic attribution requires a non-empty producerId.",
        });
      }
      if (!isNonEmptyString(attribution.algorithmId)) {
        issues.push({
          code: "invalid-observation-attribution",
          message: "Deterministic attribution requires a non-empty algorithmId.",
        });
      }
      if (!isNonEmptyString(attribution.algorithmVersion)) {
        issues.push({
          code: "invalid-observation-attribution",
          message: "Deterministic attribution requires a non-empty algorithmVersion.",
        });
      }
      if (attribution.inputDigest !== null && !isValidSha256(attribution.inputDigest)) {
        issues.push({
          code: "invalid-observation-attribution",
          message: "Deterministic attribution inputDigest must be null or a valid sha256 digest.",
        });
      }
      break;

    case "operator":
      if (!isNonEmptyString(attribution.operatorId)) {
        issues.push({
          code: "invalid-observation-attribution",
          message: "Operator attribution requires a non-empty operatorId.",
        });
      }
      if (!isNonEmptyString(attribution.suppliedAt)) {
        issues.push({
          code: "invalid-observation-attribution",
          message: "Operator attribution requires a non-empty suppliedAt timestamp.",
        });
      }
      if (
        attribution.verificationStatus !== "unverified-operator-input" &&
        attribution.verificationStatus !== "independently-verified"
      ) {
        issues.push({
          code: "invalid-observation-attribution",
          message: "Operator attribution verificationStatus is invalid.",
        });
      }
      break;

    case "model-generated":
      // `runtimeVerified` is a trust stamp, not an input field: it may only be true
      // when the caller supplies the trusted runtime identity and it matches below.
      if (attribution.runtimeVerified && !expectedModel) {
        issues.push({
          code: "self-asserted-runtime-verification",
          message:
            "Model observation claims runtimeVerified: true without a trusted runtime identity to verify against.",
        });
      }
      if (attribution.actorKind !== "model" && attribution.actorKind !== "mock-model") {
        issues.push({
          code: "invalid-observation-attribution",
          message: 'Model attribution actorKind must be "model" or "mock-model".',
        });
      }
      if (!isNonEmptyString(attribution.adapterId)) {
        issues.push({
          code: "invalid-observation-attribution",
          message: "Model attribution requires a non-empty adapterId.",
        });
      }
      if (attribution.actorKind === "mock-model") {
        if (attribution.syntheticMock !== true || attribution.providerKind !== "mock") {
          issues.push({
            code: "unlabeled-mock-observation",
            message: 'Mock-model observations must set syntheticMock: true and providerKind: "mock".',
          });
        }
      }
      if (attribution.actorKind === "model") {
        if (attribution.syntheticMock !== false || attribution.providerKind !== "provider") {
          issues.push({
            code: "invalid-observation-attribution",
            message: 'Provider model observations must set syntheticMock: false and providerKind: "provider".',
          });
        }
        if (!isNonEmptyString(attribution.modelIdentity)) {
          issues.push({
            code: "invalid-observation-attribution",
            message: "Provider model observations must include a non-empty modelIdentity.",
          });
        }
      }
      if (expectedModel) {
        const roleMismatch =
          expectedModel.role !== undefined && attribution.role !== expectedModel.role;
        if (
          attribution.actorKind !== expectedModel.actorKind ||
          attribution.adapterId !== expectedModel.adapterId ||
          attribution.providerKind !== expectedModel.providerKind ||
          attribution.modelIdentity !== expectedModel.modelIdentity ||
          attribution.syntheticMock !== expectedModel.syntheticMock ||
          roleMismatch
        ) {
          issues.push({
            code: "attribution-identity-mismatch",
            message:
              "Observation attribution does not match the active trusted HAL/SAL adapter identity.",
          });
        }
      }
      break;

    default:
      issues.push({
        code: "invalid-observation-attribution",
        message: "Unknown observation attribution sourceKind.",
      });
  }

  return toResult(issues);
}

/** Reject any non-finite or undefined number anywhere inside a declared parameter value. */
function collectNonFiniteParameterValues(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (value === undefined) {
    issues.push({
      code: "unserializable-parameter-value",
      message: `parameter value${path} is undefined; declare an unavailable value as null.`,
    });
    return;
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    issues.push({
      code: "unserializable-parameter-value",
      message: `parameter value${path} must be a finite number.`,
    });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectNonFiniteParameterValues(item, `${path}[${index}]`, issues));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      collectNonFiniteParameterValues(item, `${path}.${key}`, issues);
    }
  }
}

export function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * Validate structured parameter provenance (M3.2A). A valid record only shows
 * that each parameter's origin was declared consistently; it never makes a
 * parameter reliable and never substitutes for a calibration report.
 */
export function validateParameterProvenanceRecord(
  record: ParameterProvenanceRecord,
  issues: ValidationIssue[],
): void {
  const reject = (message: string): void => {
    issues.push({ code: "invalid-parameter-provenance", message });
  };

  if (!isParameterProvenanceKind(record.kind)) {
    reject('ParameterProvenanceRecord.kind must be one of "experimental-assumption", "operator-supplied", "empirically-estimated", "unavailable".');
  }
  if (record.source !== null && !isNonEmptyString(record.source)) {
    reject("ParameterProvenanceRecord.source must be a non-empty string or null.");
  }
  if (record.kind !== "unavailable" && !isNonEmptyString(record.source)) {
    reject("Declared parameter provenance requires a non-empty source identity.");
  }
  if (record.reason !== null && !isNonEmptyString(record.reason)) {
    reject("ParameterProvenanceRecord.reason must be a non-empty string or null.");
  }

  if (!Array.isArray(record.parameters)) {
    reject("ParameterProvenanceRecord.parameters must be an array.");
  } else {
    if (record.parameters.length === 0 && record.kind !== "unavailable") {
      reject("Declared parameter provenance requires at least one parameter.");
    }
    record.parameters.forEach((parameter, index) => {
      if (!isNonEmptyString(parameter.name)) {
        reject(`parameters[${index}].name must be a non-empty string.`);
      }
      if (!isParameterProvenanceKind(parameter.origin)) {
        reject(`parameters[${index}].origin must be a declared ParameterProvenanceKind.`);
      }
      if (parameter.note !== null && typeof parameter.note !== "string") {
        reject(`parameters[${index}].note must be a string or null.`);
      }
      collectNonFiniteParameterValues(parameter.value, `[${index}].value`, issues);
    });
    if (isParameterProvenanceKind(record.kind) && record.kind !== weakestParameterOrigin(record.parameters)) {
      reject("ParameterProvenanceRecord.kind must be the weakest origin among its parameters.");
    }
  }

  if (!isStringArray(record.assumptions) || !isStringArray(record.limitations)) {
    reject("ParameterProvenanceRecord.assumptions and limitations must be arrays of strings.");
  }

  if (record.model !== null) {
    validateStatisticalModelVersionRef(record.model as StatisticalModelVersionRef, issues);
  }

  if (record.kind === "unavailable") {
    if (!isNonEmptyString(record.reason)) {
      reject("Unavailable parameter provenance requires a non-empty reason.");
    }
    if (record.estimation !== null) {
      reject("Unavailable parameter provenance cannot carry estimation details.");
    }
  } else if (record.reason !== null) {
    reject("ParameterProvenanceRecord.reason must be null unless the kind is \"unavailable\".");
  }

  if (record.kind === "empirically-estimated") {
    const estimation = record.estimation;
    if (estimation === null) {
      reject("Empirically estimated parameters require estimation details.");
    } else {
      if (!isNonEmptyString(estimation.method) || !isNonEmptyString(estimation.algorithmVersion)) {
        reject("Parameter estimation requires a non-empty method and algorithmVersion.");
      }
      if (!isStringArray(estimation.datasetReferences) || estimation.datasetReferences.length === 0) {
        reject("Parameter estimation requires at least one dataset reference.");
      } else if (estimation.datasetReferences.some((reference) => !isNonEmptyString(reference))) {
        reject("Parameter estimation dataset references must be non-empty strings.");
      }
      if (
        estimation.sampleSize !== null &&
        (typeof estimation.sampleSize !== "number" ||
          !Number.isInteger(estimation.sampleSize) ||
          estimation.sampleSize < 0)
      ) {
        reject("Parameter estimation sampleSize must be a non-negative integer or null.");
      }
      if (estimation.evaluationPopulation !== null && !isNonEmptyString(estimation.evaluationPopulation)) {
        reject("Parameter estimation evaluationPopulation must be a non-empty string or null.");
      }
    }
  } else if (record.estimation !== null) {
    reject("Parameter estimation details are only allowed when every parameter is empirically estimated.");
  }
}

function validateUncertaintyProvenance(
  uncertainty: { readonly provenance?: ParameterProvenanceRecord; readonly modelVersion: StatisticalModelVersionRef },
  mode: "experimental" | "empirically-evaluated",
  issues: ValidationIssue[],
): void {
  if (uncertainty.provenance === undefined) {
    return;
  }
  validateParameterProvenanceRecord(uncertainty.provenance, issues);
  if (uncertainty.provenance.kind === "empirically-estimated" && mode === "experimental") {
    issues.push({
      code: "empirical-provenance-on-experimental-probability",
      message:
        "Experimental (uncalibrated) probability must not declare empirically estimated parameters; empirical claims require an evaluated, calibrated representation.",
    });
  }
  if (uncertainty.provenance.kind !== "empirically-estimated" && mode === "empirically-evaluated") {
    issues.push({
      code: "non-empirical-provenance-on-empirical-probability",
      message: "Empirically evaluated probability must not declare assumed, operator-supplied or unavailable parameters.",
    });
  }
  const model = uncertainty.provenance.model;
  if (model !== null) {
    const declared = uncertainty.modelVersion;
    if (
      model.modelId !== declared.modelId ||
      model.version !== declared.version ||
      model.lifecycleState !== declared.lifecycleState ||
      model.parameterDigest !== declared.parameterDigest
    ) {
      issues.push({
        code: "provenance-model-mismatch",
        message: "Parameter provenance model must match the uncertainty's modelVersion.",
      });
    }
  }
}

/** Validate uncertainty representation; blocks fabricated probabilities and ungrounded estimates. */
export function validateUncertaintyRepresentation(
  uncertainty: UncertaintyRepresentation,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  switch (uncertainty.mode) {
    case "qualitative":
      if (uncertainty.probabilityAvailable !== false || uncertainty.probability !== null) {
        issues.push({
          code: "fabricated-probability-in-qualitative-mode",
          message: "Qualitative uncertainty must set probabilityAvailable: false and probability: null.",
        });
      }
      if (!VALID_CERTAINTIES.includes(uncertainty.qualitativeLevel)) {
        issues.push({
          code: "invalid-uncertainty",
          message: "Qualitative uncertainty requires a valid CertaintyClassification.",
        });
      }
      if (!isNonEmptyString(uncertainty.rationale)) {
        issues.push({
          code: "invalid-uncertainty",
          message: "Qualitative uncertainty requires a non-empty rationale.",
        });
      }
      if (!isNonEmptyString(uncertainty.unavailableReason)) {
        issues.push({
          code: "invalid-uncertainty",
          message: "Qualitative uncertainty must state why no calibrated probability is available.",
        });
      }
      break;

    case "unavailable":
      if (uncertainty.probabilityAvailable !== false || uncertainty.probability !== null) {
        issues.push({
          code: "fabricated-probability-in-unavailable-mode",
          message: "Unavailable uncertainty must set probabilityAvailable: false and probability: null.",
        });
      }
      if (
        !isValidComputationStatus(uncertainty.reasonCode) ||
        (uncertainty.reasonCode as string) === "computed"
      ) {
        issues.push({
          code: "invalid-uncertainty",
          message: 'Unavailable uncertainty reasonCode must be a non-"computed" ComputationStatus.',
        });
      }
      if (!isNonEmptyString(uncertainty.reason)) {
        issues.push({
          code: "invalid-uncertainty",
          message: "Unavailable uncertainty requires a non-empty reason.",
        });
      }
      break;

    case "experimental":
      if (uncertainty.probabilityAvailable !== true || uncertainty.calibrated !== false) {
        issues.push({
          code: "invalid-experimental-probability",
          message: "Experimental uncertainty must set probabilityAvailable: true and calibrated: false.",
        });
      }
      if (
        typeof uncertainty.probability !== "number" ||
        !Number.isFinite(uncertainty.probability) ||
        uncertainty.probability < 0 ||
        uncertainty.probability > 1
      ) {
        issues.push({
          code: "invalid-probability-range",
          message: "Experimental probability must be a finite number in [0, 1].",
        });
      }
      validateStatisticalModelVersionRef(uncertainty.modelVersion, issues);
      if (!isNonEmptyString(uncertainty.parameterProvenance)) {
        issues.push({
          code: "missing-parameter-provenance",
          message: "Experimental probability requires explicit parameterProvenance (no implicit priors).",
        });
      }
      if (uncertainty.limitations.length === 0) {
        issues.push({
          code: "missing-experimental-limitations",
          message: "Experimental probability must declare explicit non-empty limitations.",
        });
      }
      validateUncertaintyProvenance(uncertainty, "experimental", issues);
      break;

    case "empirically-evaluated":
      if (uncertainty.probabilityAvailable !== true || uncertainty.calibrated !== true) {
        issues.push({
          code: "invalid-empirical-probability",
          message:
            "Empirically evaluated uncertainty must set probabilityAvailable: true and calibrated: true.",
        });
      }
      if (
        typeof uncertainty.probability !== "number" ||
        !Number.isFinite(uncertainty.probability) ||
        uncertainty.probability < 0 ||
        uncertainty.probability > 1
      ) {
        issues.push({
          code: "invalid-probability-range",
          message: "Empirically evaluated probability must be a finite number in [0, 1].",
        });
      }
      validateStatisticalModelVersionRef(uncertainty.modelVersion, issues);
      if (uncertainty.modelVersion.lifecycleState === "retired") {
        issues.push({
          code: "retired-statistical-model",
          message: "Empirically evaluated probability must not reference a retired statistical model.",
        });
      }
      if (!isValidMissionFamily(uncertainty.cohort.missionFamily)) {
        issues.push({
          code: "invalid-statistical-cohort",
          message: "Empirically evaluated cohort requires a valid MissionFamily.",
        });
      }
      if (!isNonEmptyString(uncertainty.cohort.domainId) || !isNonEmptyString(uncertainty.cohort.cohortId)) {
        issues.push({
          code: "invalid-statistical-cohort",
          message: "Empirically evaluated cohort requires non-empty domainId and cohortId.",
        });
      }
      if (!isNonEmptyString(uncertainty.calibrationReportId)) {
        issues.push({
          code: "missing-calibration-report",
          message: "Empirically evaluated probability requires a non-empty calibrationReportId.",
        });
      }
      if (!isNonEmptyString(uncertainty.parameterProvenance)) {
        issues.push({
          code: "missing-parameter-provenance",
          message: "Empirically evaluated probability requires explicit parameterProvenance.",
        });
      }
      validateUncertaintyProvenance(uncertainty, "empirically-evaluated", issues);
      break;

    default:
      issues.push({
        code: "invalid-uncertainty",
        message: "Unknown UncertaintyRepresentation mode.",
      });
  }

  return toResult(issues);
}

/** Validate evidence dependency metadata (forbids unjustified independence and self-loops). */
export function validateEvidenceDependencyRecord(
  record: EvidenceDependencyRecord,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (record.kind !== "evidence-dependency") {
    issues.push({
      code: "invalid-record-kind",
      message: 'EvidenceDependencyRecord.kind must be "evidence-dependency".',
    });
  }
  if (
    !isNonEmptyString(record.dependencyId) ||
    !isNonEmptyString(record.missionId) ||
    !isNonEmptyString(record.runId) ||
    !isNonEmptyString(record.subjectId) ||
    !isNonEmptyString(record.relatedId) ||
    !isNonEmptyString(record.recordedAt)
  ) {
    issues.push({
      code: "invalid-dependency-fields",
      message: "EvidenceDependencyRecord requires non-empty identifiers and recordedAt.",
    });
  }
  if (!VALID_NODE_KINDS.includes(record.subjectKind) || !VALID_NODE_KINDS.includes(record.relatedKind)) {
    issues.push({
      code: "invalid-dependency-node-kind",
      message: "EvidenceDependencyRecord node kinds must be valid ReasoningNodeKind values.",
    });
  }
  if (record.subjectKind === record.relatedKind && record.subjectId === record.relatedId) {
    issues.push({
      code: "self-dependency-cycle",
      message: "A reasoning node cannot record a dependency edge to itself.",
    });
  }
  if (!VALID_DEPENDENCY_RELATIONS.includes(record.relation)) {
    issues.push({
      code: "invalid-dependency-relation",
      message: `Invalid dependency relation "${String(record.relation)}".`,
    });
  }
  if (!VALID_STATISTICAL_STATUSES.includes(record.statisticalStatus)) {
    issues.push({
      code: "invalid-statistical-status",
      message: `Invalid statisticalStatus "${String(record.statisticalStatus)}".`,
    });
  }
  if (!VALID_CORRELATIONS.includes(record.correlation)) {
    issues.push({
      code: "invalid-correlation-characterization",
      message: `Invalid correlation "${String(record.correlation)}".`,
    });
  }
  if (record.relation === "unknown-dependency" && record.statisticalStatus !== "unknown") {
    issues.push({
      code: "contradictory-dependency-status",
      message: 'Relation "unknown-dependency" must carry statisticalStatus "unknown".',
    });
  }
  if (
    (record.statisticalStatus === "independent" ||
      record.statisticalStatus === "conditionally-independent") &&
    !isNonEmptyString(record.justification)
  ) {
    issues.push({
      code: "unjustified-independence",
      message:
        'Statistical independence ("independent" or "conditionally-independent") requires explicit non-empty justification.',
    });
  }
  if (
    record.relation === "duplicate-observation" &&
    record.statisticalStatus === "independent"
  ) {
    issues.push({
      code: "contradictory-dependency-status",
      message: "Duplicate observations cannot be marked statistically independent.",
    });
  }
  if (
    (record.relation === "shared-evidence-source" || record.relation === "shared-measurement") &&
    record.sharedEvidenceIds.length === 0
  ) {
    issues.push({
      code: "missing-shared-evidence-ids",
      message: `Relation "${record.relation}" must list at least one sharedEvidenceId.`,
    });
  }

  return toResult(issues);
}

/** Validate an `ObservationRecord` including attribution, provenance and optional evidence scope. */
export function validateObservationRecord(
  record: ObservationRecord,
  options?: EvidenceScopeValidationOptions & {
    readonly expectedModel?: ExpectedModelObservationAttribution;
  },
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (record.kind !== "observation") {
    issues.push({
      code: "invalid-record-kind",
      message: 'ObservationRecord.kind must be "observation".',
    });
  }
  if (
    !isNonEmptyString(record.observationId) ||
    !isNonEmptyString(record.missionId) ||
    !isNonEmptyString(record.runId) ||
    !isNonEmptyString(record.domainId) ||
    !isNonEmptyString(record.propositionKey) ||
    !isNonEmptyString(record.statement) ||
    !isNonEmptyString(record.recordedAt)
  ) {
    issues.push({
      code: "invalid-observation-fields",
      message: "ObservationRecord requires non-empty identifiers, propositionKey, statement and recordedAt.",
    });
  }
  if (!VALID_BASES.includes(record.basis)) {
    issues.push({
      code: "invalid-observation-basis",
      message: `ObservationRecord.basis must be one of ${VALID_BASES.join(", ")}.`,
    });
  }
  if (typeof record.observedValue === "number" && !Number.isFinite(record.observedValue)) {
    issues.push({
      code: "invalid-observation-value",
      message: "ObservationRecord.observedValue must be finite when numeric.",
    });
  }

  issues.push(
    ...validateObservationAttribution(record.attribution, options?.expectedModel).issues,
  );
  validateDerivationRefs("observation", record.observationId, record.derivedFrom, issues);
  validateEvidenceRefs(
    record.evidenceRefs,
    options ? { ...options, missionId: options.missionId ?? record.missionId } : undefined,
    issues,
  );

  if (
    (record.basis === "observed" || record.attribution.sourceKind === "deterministic") &&
    record.evidenceRefs.length === 0 &&
    record.derivedFrom.length === 0
  ) {
    issues.push({
      code: "missing-evidence-provenance",
      message:
        "Observed or deterministic observations must reference originating evidence or upstream derivations.",
    });
  }
  if (record.derivedFrom.length > 0 && record.evidenceRefs.length === 0) {
    issues.push({
      code: "missing-originating-evidence-ref",
      message:
        "Derived observations must retain originating evidenceRefs for end-to-end provenance attribution.",
    });
  }

  return toResult(issues);
}

/** Validate a `NormalizedFeatureRecord` and enforce null value on non-computed status. */
export function validateNormalizedFeatureRecord(
  record: NormalizedFeatureRecord,
  options?: EvidenceScopeValidationOptions,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (record.kind !== "normalized-feature") {
    issues.push({
      code: "invalid-record-kind",
      message: 'NormalizedFeatureRecord.kind must be "normalized-feature".',
    });
  }
  if (
    !isNonEmptyString(record.featureId) ||
    !isNonEmptyString(record.missionId) ||
    !isNonEmptyString(record.runId) ||
    !isNonEmptyString(record.domainId) ||
    !isNonEmptyString(record.featureName) ||
    !isNonEmptyString(record.schemaVersion) ||
    !isNonEmptyString(record.recordedAt)
  ) {
    issues.push({
      code: "invalid-feature-fields",
      message: "NormalizedFeatureRecord requires non-empty identifiers, featureName, schemaVersion and recordedAt.",
    });
  }
  if (!VALID_FEATURE_VALUE_KINDS.includes(record.valueKind)) {
    issues.push({
      code: "invalid-feature-value-kind",
      message: `Invalid feature valueKind "${String(record.valueKind)}".`,
    });
  }
  if (!isValidComputationStatus(record.status)) {
    issues.push({
      code: "invalid-computation-status",
      message: `Invalid computation status "${String(record.status)}".`,
    });
  }
  validateAlgorithmIdentity(record.normalizer, "normalizer", issues);
  validateEvidenceRefs(
    record.evidenceRefs,
    options ? { ...options, missionId: options.missionId ?? record.missionId } : undefined,
    issues,
  );

  if (record.status !== "computed") {
    if (record.value !== null) {
      issues.push({
        code: "value-present-on-uncomputed-feature",
        message: "Uncomputed normalized features must set value: null rather than inventing defaults.",
      });
    }
  } else {
    if (record.sourceObservationIds.length === 0) {
      issues.push({
        code: "missing-source-observations",
        message: "Computed normalized features must reference at least one sourceObservationId.",
      });
    }
    if (record.evidenceRefs.length === 0) {
      issues.push({
        code: "missing-originating-evidence-ref",
        message: "Computed normalized features must retain originating evidenceRefs.",
      });
    }
    if (record.valueKind === "null" && record.value !== null) {
      issues.push({
        code: "feature-value-type-mismatch",
        message: 'Feature with valueKind "null" must have value: null.',
      });
    }
    if (record.valueKind === "boolean" && typeof record.value !== "boolean") {
      issues.push({
        code: "feature-value-type-mismatch",
        message: 'Feature with valueKind "boolean" must carry a boolean value.',
      });
    }
    if (
      record.valueKind === "number" &&
      (typeof record.value !== "number" || !Number.isFinite(record.value))
    ) {
      issues.push({
        code: "feature-value-type-mismatch",
        message: 'Feature with valueKind "number" must carry a finite numeric value.',
      });
    }
    if (
      (record.valueKind === "string" || record.valueKind === "categorical") &&
      typeof record.value !== "string"
    ) {
      issues.push({
        code: "feature-value-type-mismatch",
        message: `Feature with valueKind "${record.valueKind}" must carry a string value.`,
      });
    }
  }

  return toResult(issues);
}

/** Validate a declarative `HeuristicDefinition`. */
export function validateHeuristicDefinition(
  definition: HeuristicDefinition,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (definition.kind !== "heuristic-definition") {
    issues.push({
      code: "invalid-record-kind",
      message: 'HeuristicDefinition.kind must be "heuristic-definition".',
    });
  }
  if (
    !isNonEmptyString(definition.heuristicId) ||
    !isNonEmptyString(definition.version) ||
    !isNonEmptyString(definition.name) ||
    !isNonEmptyString(definition.domainId) ||
    !isNonEmptyString(definition.description) ||
    !isNonEmptyString(definition.outputSemantics)
  ) {
    issues.push({
      code: "invalid-heuristic-definition",
      message: "HeuristicDefinition requires non-empty identity, domainId, description and outputSemantics.",
    });
  }
  if (definition.missionFamilies.length === 0) {
    issues.push({
      code: "missing-mission-families",
      message: "HeuristicDefinition must declare at least one applicable MissionFamily.",
    });
  } else {
    for (const family of definition.missionFamilies) {
      if (!isValidMissionFamily(family)) {
        issues.push({
          code: "invalid-mission-family",
          message: `Invalid mission family "${String(family)}" in HeuristicDefinition.`,
        });
      }
    }
  }
  if (definition.limitations.length === 0) {
    issues.push({
      code: "missing-heuristic-limitations",
      message: "HeuristicDefinition must declare explicit limitations.",
    });
  }

  return toResult(issues);
}

/**
 * Validate a `HeuristicEvaluationResult`.
 * Strictly enforces separation between `ComputationStatus` and `EvidenceState`.
 */
export function validateHeuristicEvaluationResult(
  result: HeuristicEvaluationResult,
  options?: EvidenceScopeValidationOptions,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (result.kind !== "heuristic-evaluation") {
    issues.push({
      code: "invalid-record-kind",
      message: 'HeuristicEvaluationResult.kind must be "heuristic-evaluation".',
    });
  }
  if (
    !isNonEmptyString(result.evaluationId) ||
    !isNonEmptyString(result.missionId) ||
    !isNonEmptyString(result.runId) ||
    !isNonEmptyString(result.domainId) ||
    !isNonEmptyString(result.heuristicId) ||
    !isNonEmptyString(result.heuristicVersion) ||
    !isNonEmptyString(result.interpretation) ||
    !isNonEmptyString(result.recordedAt)
  ) {
    issues.push({
      code: "invalid-heuristic-evaluation",
      message: "HeuristicEvaluationResult requires non-empty identifiers, interpretation and recordedAt.",
    });
  }
  if (!isValidComputationStatus(result.status)) {
    issues.push({
      code: "invalid-computation-status",
      message: `Invalid computation status "${String(result.status)}".`,
    });
  }
  if (result.attribution.sourceKind !== "deterministic") {
    issues.push({
      code: "non-deterministic-heuristic-attribution",
      message: 'HeuristicEvaluationResult attribution must have sourceKind "deterministic".',
    });
  } else {
    issues.push(...validateObservationAttribution(result.attribution).issues);
  }

  if (result.status !== "computed") {
    if (result.evidenceState !== null) {
      issues.push({
        code: "error-collapsed-into-evidence-state",
        message: `Heuristic evaluation with status "${result.status}" must set evidenceState: null so computation errors/inapplicability are never confused with evidence states.`,
      });
    }
  } else if (result.evidenceState !== null) {
    // A computed evaluation may carry evidenceState null: the heuristic produced a measurement
    // without an explicitly justified proposition verdict (M3.1C). A measurement is never an evidence state.
    issues.push(...validateEvidenceState(result.evidenceState).issues);
    const expectedSupport = result.supportingObservationIds.length > 0;
    const expectedContradiction = result.contradictingObservationIds.length > 0;
    if (
      result.evidenceState.hasSupport !== expectedSupport ||
      result.evidenceState.hasContradiction !== expectedContradiction
    ) {
      issues.push({
        code: "evidence-state-observation-mismatch",
        message:
          "evidenceState booleans must match the presence of supportingObservationIds and contradictingObservationIds.",
      });
    }
  }

  if (result.status !== "computed" && result.measurement !== null) {
    issues.push({
      code: "measurement-present-on-uncomputed",
      message: `Heuristic evaluation with status "${result.status}" must set measurement: null rather than reporting a default or partial value.`,
    });
  }
  if (result.measurement !== null) {
    validateMeasurement(result.measurement, issues);
  }
  validateComputationalMetadata(result.computationalMetadata, issues, result.status);
  validateEvidenceRefs(
    result.evidenceRefs,
    options ? { ...options, missionId: options.missionId ?? result.missionId } : undefined,
    issues,
  );
  // Causal upstream records consumed by the evaluation (mathematical results, component
  // evaluations). Reference resolution is checked by the cross-record integrity validator.
  if (result.derivedFrom !== undefined) {
    validateDerivationRefs("heuristic-evaluation", result.evaluationId, result.derivedFrom, issues);
  }

  return toResult(issues);
}

/** Validate a stable `ReasoningResultEnvelope` for future math/symbolic engines. */
export function validateReasoningResultEnvelope(
  envelope: ReasoningResultEnvelope,
  options?: EvidenceScopeValidationOptions,
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (envelope.kind !== "reasoning-result") {
    issues.push({
      code: "invalid-record-kind",
      message: 'ReasoningResultEnvelope.kind must be "reasoning-result".',
    });
  }
  if (
    !isNonEmptyString(envelope.resultId) ||
    !isNonEmptyString(envelope.missionId) ||
    !isNonEmptyString(envelope.runId) ||
    !isNonEmptyString(envelope.domainId) ||
    !isNonEmptyString(envelope.interpretation) ||
    !isNonEmptyString(envelope.recordedAt)
  ) {
    issues.push({
      code: "invalid-reasoning-result",
      message: "ReasoningResultEnvelope requires non-empty identifiers, interpretation and recordedAt.",
    });
  }
  if (envelope.missionFamily !== undefined && !isValidMissionFamily(envelope.missionFamily)) {
    issues.push({
      code: "invalid-mission-family",
      message: `Invalid missionFamily "${String(envelope.missionFamily)}".`,
    });
  }
  if (!isValidComputationStatus(envelope.status)) {
    issues.push({
      code: "invalid-computation-status",
      message: `Invalid computation status "${String(envelope.status)}".`,
    });
  }
  validateAlgorithmIdentity(envelope.algorithm, "algorithm", issues);
  if (envelope.status !== "computed" && envelope.evidenceState !== null) {
    issues.push({
      code: "error-collapsed-into-evidence-state",
      message: `ReasoningResultEnvelope with status "${envelope.status}" must set evidenceState: null.`,
    });
  }
  if (envelope.evidenceState !== null) {
    issues.push(...validateEvidenceState(envelope.evidenceState).issues);
  }
  if (envelope.status !== "computed" && envelope.measurement !== null) {
    issues.push({
      code: "measurement-present-on-uncomputed",
      message: `ReasoningResultEnvelope with status "${envelope.status}" must set measurement: null rather than reporting a default or partial value.`,
    });
  }
  if (envelope.measurement !== null) {
    validateMeasurement(envelope.measurement, issues);
  }
  validateMathematicalDetail(envelope, issues);
  issues.push(...validateUncertaintyRepresentation(envelope.uncertainty).issues);
  validateComputationalMetadata(envelope.computationalMetadata, issues, envelope.status);
  validateEvidenceRefs(
    envelope.evidenceRefs,
    options ? { ...options, missionId: options.missionId ?? envelope.missionId } : undefined,
    issues,
  );

  return toResult(issues);
}

/** Validate a `HypothesisRecord` including contradiction preservation and uncertainty honesty. */
export function validateHypothesisRecord(
  record: HypothesisRecord,
  options?: EvidenceScopeValidationOptions & {
    readonly expectedModel?: ExpectedModelObservationAttribution;
  },
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (record.kind !== "hypothesis") {
    issues.push({
      code: "invalid-record-kind",
      message: 'HypothesisRecord.kind must be "hypothesis".',
    });
  }
  if (
    !isNonEmptyString(record.hypothesisId) ||
    !isNonEmptyString(record.missionId) ||
    !isNonEmptyString(record.runId) ||
    !isNonEmptyString(record.domainId) ||
    !isNonEmptyString(record.questionId) ||
    !isNonEmptyString(record.statement) ||
    !isNonEmptyString(record.createdAt) ||
    !isNonEmptyString(record.updatedAt)
  ) {
    issues.push({
      code: "invalid-hypothesis-fields",
      message: "HypothesisRecord requires non-empty identifiers, questionId, statement and timestamps.",
    });
  }
  if (record.missionFamily !== undefined && !isValidMissionFamily(record.missionFamily)) {
    issues.push({
      code: "invalid-mission-family",
      message: `Invalid missionFamily "${String(record.missionFamily)}".`,
    });
  }
  if (!VALID_HYPOTHESIS_STATUSES.includes(record.status)) {
    issues.push({
      code: "invalid-hypothesis-status",
      message: `Invalid hypothesis status "${String(record.status)}".`,
    });
  }

  issues.push(...validateEvidenceState(record.evidenceState).issues);
  const expectedSupport = record.supportingObservationIds.length > 0;
  const expectedContradiction = record.contradictingObservationIds.length > 0;
  if (
    record.evidenceState.hasSupport !== expectedSupport ||
    record.evidenceState.hasContradiction !== expectedContradiction
  ) {
    issues.push({
      code: "evidence-state-observation-mismatch",
      message:
        "Hypothesis evidenceState booleans must match supportingObservationIds and contradictingObservationIds.",
    });
  }
  if (
    record.evidenceState.state === "conflict" &&
    (record.status === "supported" || record.status === "refuted")
  ) {
    issues.push({
      code: "unacknowledged-evidence-conflict",
      message: `Hypothesis with conflicting evidence cannot use status "${record.status}"; preserve conflict via "contested", "under-evaluation" or "unresolved".`,
    });
  }

  issues.push(...validateUncertaintyRepresentation(record.uncertainty).issues);
  issues.push(
    ...validateObservationAttribution(record.attribution, options?.expectedModel).issues,
  );
  validateEvidenceRefs(
    record.evidenceRefs,
    options ? { ...options, missionId: options.missionId ?? record.missionId } : undefined,
    issues,
  );

  return toResult(issues);
}

/** Validate an append-only `AssessmentRevisionRecord`. */
export function validateAssessmentRevisionRecord(
  record: AssessmentRevisionRecord,
  options?: EvidenceScopeValidationOptions & {
    readonly expectedModel?: ExpectedModelObservationAttribution;
  },
): ContractValidationResult {
  const issues: ValidationIssue[] = [];

  if (record.kind !== "assessment-revision") {
    issues.push({
      code: "invalid-record-kind",
      message: 'AssessmentRevisionRecord.kind must be "assessment-revision".',
    });
  }
  if (
    !isNonEmptyString(record.revisionId) ||
    !isNonEmptyString(record.missionId) ||
    !isNonEmptyString(record.runId) ||
    !isNonEmptyString(record.domainId) ||
    !isNonEmptyString(record.domainRevision) ||
    !isNonEmptyString(record.dcsVersion) ||
    !isNonEmptyString(record.questionId) ||
    !isNonEmptyString(record.hypothesisId) ||
    !isNonEmptyString(record.rationale) ||
    !isNonEmptyString(record.recordedAt)
  ) {
    issues.push({
      code: "invalid-assessment-revision-fields",
      message: "AssessmentRevisionRecord requires non-empty identifiers, pin fields, rationale and recordedAt.",
    });
  }
  if (record.missionFamily !== undefined && !isValidMissionFamily(record.missionFamily)) {
    issues.push({
      code: "invalid-mission-family",
      message: `Invalid missionFamily "${String(record.missionFamily)}".`,
    });
  }
  if (!Number.isInteger(record.revisionNumber) || record.revisionNumber < 1) {
    issues.push({
      code: "invalid-revision-number",
      message: "AssessmentRevisionRecord.revisionNumber must be an integer >= 1.",
    });
  }
  if (record.revisionNumber === 1 && record.previousRevisionId !== null) {
    issues.push({
      code: "invalid-revision-chain",
      message: "Initial assessment revision (revisionNumber=1) must have previousRevisionId: null.",
    });
  }
  if (record.revisionNumber > 1 && !isNonEmptyString(record.previousRevisionId)) {
    issues.push({
      code: "invalid-revision-chain",
      message: "Subsequent assessment revisions (revisionNumber>1) must link to previousRevisionId.",
    });
  }
  if (record.previousRevisionId === record.revisionId) {
    issues.push({
      code: "self-revision-cycle",
      message: "AssessmentRevisionRecord.previousRevisionId cannot equal revisionId.",
    });
  }
  if (!VALID_CERTAINTIES.includes(record.certainty)) {
    issues.push({
      code: "invalid-certainty",
      message: `AssessmentRevisionRecord.certainty must be one of ${VALID_CERTAINTIES.join(", ")}.`,
    });
  }
  if (record.lifecycle !== undefined && !HYPOTHESIS_LIFECYCLES.includes(record.lifecycle)) {
    issues.push({
      code: "invalid-hypothesis-lifecycle",
      message: `AssessmentRevisionRecord.lifecycle must be one of ${HYPOTHESIS_LIFECYCLES.join(", ")}.`,
    });
  }

  issues.push(...validateEvidenceState(record.evidenceState).issues);
  // Four-valued aggregation keeps both dimensions: an observation or a cited
  // artifact supports, an observation or a cited artifact contradicts, and the
  // two never cancel. Operator-cited evidence (M3.2B) counts through the
  // role-specific lists; absent evidence is never evidence of absence.
  const expectedSupport =
    record.supportingObservationIds.length > 0 ||
    (record.supportingEvidenceRefs?.length ?? 0) > 0;
  const expectedContradiction =
    record.contradictingObservationIds.length > 0 ||
    (record.contradictingEvidenceRefs?.length ?? 0) > 0;
  if (
    record.evidenceState.hasSupport !== expectedSupport ||
    record.evidenceState.hasContradiction !== expectedContradiction
  ) {
    issues.push({
      code: "evidence-state-observation-mismatch",
      message:
        "Assessment revision evidenceState booleans must match supportingObservationIds/supportingEvidenceRefs and contradictingObservationIds/contradictingEvidenceRefs.",
    });
  }
  if (
    record.certainty === "confirmed" &&
    (record.evidenceState.state !== "supported" || record.missingPrerequisites.length > 0)
  ) {
    issues.push({
      code: "unsupported-confirmation",
      message:
        'Assessment revision cannot claim certainty "confirmed" while evidence is not uniquely supported or prerequisites remain missing.',
    });
  }

  issues.push(...validateUncertaintyRepresentation(record.uncertainty).issues);
  issues.push(
    ...validateObservationAttribution(record.attribution, options?.expectedModel).issues,
  );
  const revisionEvidenceOptions = options
    ? { ...options, missionId: options.missionId ?? record.missionId }
    : undefined;
  validateEvidenceRefs(record.evidenceRefs, revisionEvidenceOptions, issues);
  // M3.2B: role-specific evidence lists name supporting and contradicting
  // evidence separately; both must be part of the complete citation list.
  const cited = new Set(record.evidenceRefs.map((ref) => ref.evidenceId));
  for (const [field, refs] of [
    ["supportingEvidenceRefs", record.supportingEvidenceRefs],
    ["contradictingEvidenceRefs", record.contradictingEvidenceRefs],
  ] as const) {
    if (refs === undefined) {
      continue;
    }
    validateEvidenceRefs(refs, revisionEvidenceOptions, issues);
    for (const ref of refs) {
      if (!cited.has(ref.evidenceId)) {
        issues.push({
          code: "evidence-role-not-cited",
          message: `Assessment revision ${field} cites evidence "${ref.evidenceId}" that is not in evidenceRefs.`,
          evidenceId: ref.evidenceId,
        });
      }
    }
  }

  return toResult(issues);
}

// ---------------------------------------------------------------------------
// Record-set dispatch (structural validation of one foundational record)
// ---------------------------------------------------------------------------

export type FoundationalReasoningValidationOptions = EvidenceScopeValidationOptions & {
  readonly expectedModel?: ExpectedModelObservationAttribution;
};

/**
 * Structural validation of any foundational reasoning record.
 * Cross-record reference integrity and derivation acyclicity are checked
 * separately by `validateReasoningRecordIntegrity` (reasoning-integrity.ts).
 */
export function validateFoundationalReasoningRecord(
  record: FoundationalReasoningRecord,
  options?: FoundationalReasoningValidationOptions,
): ContractValidationResult {
  switch (record.kind) {
    case "observation":
      return validateObservationRecord(record, options);
    case "normalized-feature":
      return validateNormalizedFeatureRecord(record, options);
    case "heuristic-evaluation":
      return validateHeuristicEvaluationResult(record, options);
    case "reasoning-result":
      return validateReasoningResultEnvelope(record, options);
    case "hypothesis":
      return validateHypothesisRecord(record, options);
    case "assessment-revision":
      return validateAssessmentRevisionRecord(record, options);
    default:
      return toResult([
        {
          code: "invalid-record-kind",
          message: `Unknown foundational reasoning record kind "${String((record as { kind?: unknown }).kind)}".`,
        },
      ]);
  }
}
