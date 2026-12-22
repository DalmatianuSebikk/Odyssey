/**
 * Shared fixtures for the M3.1C heuristic runtime tests: one evidence reference and
 * contract-shaped observations and normalized features derived from it.
 */

import { expect } from "bun:test";
import {
  sha256Digest,
  validateFoundationalReasoningRecord,
  type DeterministicObservationAttribution,
  type EvidenceReference,
  type NormalizedFeatureRecord,
  type ObservationRecord,
} from "../../src/contracts/index.ts";
import type { HeuristicEvaluationOutput } from "../../src/reasoning/index.ts";

export const NOW = "2026-12-14T00:00:00.000Z";
export const MISSION = "mission-alpha";
export const RUN = "run-alpha-2";
export const DOMAIN = "cve-research-applicability";
export const RAW = '{"version":"1.0.0"}';
export const CONTENT_HASH = sha256Digest(RAW);

export const REF: EvidenceReference = {
  evidenceId: `ev_${MISSION}_${CONTENT_HASH}`,
  contentHash: CONTENT_HASH,
  locator: "/version",
  role: "inventory",
  sourceId: "manifest.json",
};

export const DET_ATTR: DeterministicObservationAttribution = {
  sourceKind: "deterministic",
  producerId: "odyssey.test.fixture",
  algorithmId: "manifest-reader",
  algorithmVersion: "1.0.0",
  inputDigest: CONTENT_HASH,
};

export function makeObservation(
  observationId: string,
  overrides: Partial<ObservationRecord> = {},
): ObservationRecord {
  return {
    kind: "observation",
    observationId,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    propositionKey: `proposition.${observationId}`,
    statement: `Observation ${observationId}.`,
    basis: "observed",
    observedValue: "1.0.0",
    unit: null,
    evidenceRefs: [REF],
    derivedFrom: [{ nodeKind: "evidence", nodeId: REF.evidenceId, relation: "derived-from" }],
    attribution: DET_ATTR,
    synthetic: true,
    limitations: [],
    recordedAt: NOW,
    ...overrides,
  };
}

export function makeFeature(
  featureId: string,
  overrides: Partial<NormalizedFeatureRecord> = {},
): NormalizedFeatureRecord {
  return {
    kind: "normalized-feature",
    featureId,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    featureName: "document.declaredDigest",
    schemaVersion: "sha256-hex-v1",
    valueKind: "string",
    value: "a".repeat(64),
    unit: null,
    sourceObservationIds: [`obs_${featureId}`],
    evidenceRefs: [REF],
    normalizer: { algorithmId: "test-normalizer", version: "1.0.0", category: "normalizer" },
    status: "computed",
    assumptions: ["Static text only."],
    limitations: ["Test fixture."],
    recordedAt: NOW,
    ...overrides,
  };
}

/** Declared and observed digest features for the digest-match demonstration. */
export function digestFeatures(
  declared: string,
  observed: string,
): [NormalizedFeatureRecord, NormalizedFeatureRecord] {
  return [
    makeFeature("feat_declared", { value: declared }),
    makeFeature("feat_observed", { featureName: "document.observedDigest", value: observed }),
  ];
}

/** Declared and observed byte-length features for the size-match demonstration. */
export function sizeFeatures(
  declared: number,
  observed: number,
): [NormalizedFeatureRecord, NormalizedFeatureRecord] {
  const shape = { schemaVersion: "unsigned-integer-v1", valueKind: "number" as const };
  return [
    makeFeature("feat_size_declared", { ...shape, featureName: "document.declaredByteLength", value: declared }),
    makeFeature("feat_size_observed", { ...shape, featureName: "document.observedByteLength", value: observed }),
  ];
}

/** Token-length reference features and a subject feature for the outlier demonstration. */
export function tokenFeatures(lengths: readonly number[], subject: number): {
  references: NormalizedFeatureRecord[];
  subject: NormalizedFeatureRecord;
  all: NormalizedFeatureRecord[];
} {
  const shape = { schemaVersion: "unsigned-integer-v1", valueKind: "number" as const };
  const references = lengths.map((value, index) =>
    makeFeature(`feat_ref_${String(index).padStart(2, "0")}`, { ...shape, featureName: "token.length", value }),
  );
  const subjectFeature = makeFeature("feat_subject", { ...shape, featureName: "subject.tokenLength", value: subject });
  return { references, subject: subjectFeature, all: [...references, subjectFeature] };
}

/** Every record the runtime emits must satisfy the shared reasoning contracts. */
export function expectContractRecords(output: HeuristicEvaluationOutput): void {
  for (const record of [...output.records, output.evaluation]) {
    expect(validateFoundationalReasoningRecord(record).issues).toEqual([]);
  }
}

/** A non-computed evaluation carries no evidence state, no measurement and no observations. */
export function expectNotComputed(output: HeuristicEvaluationOutput, status: string): void {
  const { evaluation } = output;
  expect(evaluation.status).toBe(status);
  expect(evaluation.evidenceState).toBeNull();
  expect(evaluation.measurement).toBeNull();
  expect(evaluation.supportingObservationIds).toEqual([]);
  expect(evaluation.contradictingObservationIds).toEqual([]);
  expectContractRecords(output);
}
