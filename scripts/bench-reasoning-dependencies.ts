// Development-time benchmark for deriveEvidenceDependencies. NOT part of the test suite.
// Usage: bun scripts/bench-reasoning-dependencies.ts
//
// Synthetic, seeded record sets mirror the shape the integrated producers persist: observations that
// cite a small pool of evidence, features normalized from observations, evaluations and mathematical
// results derived from those features. Nothing here touches a mission, a provider or the network.
import {
  DEFAULT_MATH_PRIMITIVE_LIMITS,
  FREQUENCY_DISTRIBUTION,
  computeMathPrimitive,
  deriveEvidenceDependencies,
  type FoundationalReasoningRecord,
  type HeuristicEvaluationResult,
  type NormalizedFeatureRecord,
  type ObservationRecord,
  type ReasoningResultEnvelope,
} from "../src/reasoning/index.ts";
import { hashCanonicalValue, type IsoTimestamp } from "../src/contracts/index.ts";

const MISSION = "bench-mission";
const RUN = "bench-run";
const DOMAIN = "bench-domain";
const NOW = "2026-12-14T00:00:00.000Z" as IsoTimestamp;
const EVIDENCE_POOL = 12;
const DET_ATTR = {
  sourceKind: "deterministic",
  producerId: "odyssey.benchmark",
  algorithmId: "bench-producer",
  algorithmVersion: "0.0.0",
  inputDigest: hashCanonicalValue("bench"),
} as const;

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function buildRecords(count: number, seed: number): FoundationalReasoningRecord[] {
  const random = rng(seed);
  const records: FoundationalReasoningRecord[] = [];
  const observations: ObservationRecord[] = [];
  for (let index = 0; index < Math.ceil(count / 2) && records.length < count; index += 1) {
    const evidenceIndex = Math.floor(random() * EVIDENCE_POOL);
    // Every seventh statement repeats, so exact duplicate observations occur.
    const statement = index % 7 === 0 ? "Repeated observation statement" : `Observation ${index}`;
    const observation: ObservationRecord = {
      kind: "observation",
      observationId: `obs_bench_${index}`,
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      propositionKey: `bench.proposition.${evidenceIndex}`,
      statement,
      basis: "observed",
      observedValue: index % 7 === 0 ? 7 : index,
      unit: null,
      evidenceRefs: [
        { evidenceId: `ev_pool_${evidenceIndex}`, contentHash: hashCanonicalValue(`ev${evidenceIndex}`), locator: "/value" },
      ],
      derivedFrom: [{ nodeKind: "evidence", nodeId: `ev_pool_${evidenceIndex}`, relation: "derived-from" }],
      attribution: DET_ATTR,
      synthetic: true,
      limitations: [],
      recordedAt: NOW,
    };
    observations.push(observation);
    records.push(observation);
  }
  const features: NormalizedFeatureRecord[] = [];
  for (let index = 0; index < observations.length && records.length < count; index += 1) {
    const source = observations[index];
    if (source === undefined) continue;
    const feature: NormalizedFeatureRecord = {
      kind: "normalized-feature",
      featureId: `feat_bench_${index}`,
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      featureName: `bench.feature.${index % 5}`,
      schemaVersion: "unsigned-integer-v1",
      valueKind: "number",
      value: index,
      unit: "count",
      sourceObservationIds: [source.observationId],
      evidenceRefs: source.evidenceRefs,
      normalizer: { algorithmId: "bench-normalizer", version: "0.0.0", category: "normalizer" },
      status: "computed",
      assumptions: [],
      limitations: [],
      recordedAt: NOW,
    };
    features.push(feature);
    records.push(feature);
  }
  for (let index = 0; index < features.length && records.length < count; index += 2) {
    const left = features[index];
    const right = features[index + 1];
    if (left === undefined || right === undefined) continue;
    const sourceFeatures = [left, right];
    const envelope = computeMathPrimitive(FREQUENCY_DISTRIBUTION, { source: "categories", categories: ["a", "b"] }, {
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      inputRefs: sourceFeatures.map((feature) => ({ nodeKind: "feature", nodeId: feature.featureId, relation: "evaluated-from" })),
      evidenceRefs: sourceFeatures.flatMap((feature) => [...feature.evidenceRefs]),
      recordedAt: NOW,
      limits: DEFAULT_MATH_PRIMITIVE_LIMITS,
    }) as ReasoningResultEnvelope;
    records.push(envelope);
    if (records.length < count) {
      const evaluation: HeuristicEvaluationResult = {
        kind: "heuristic-evaluation",
        evaluationId: `eval_bench_${index}`,
        missionId: MISSION,
        runId: RUN,
        domainId: DOMAIN,
        heuristicId: "bench.heuristic",
        heuristicVersion: "0.0.0",
        status: "computed",
        evidenceState: { hasSupport: false, hasContradiction: false, state: "unknown" },
        supportingObservationIds: [],
        contradictingObservationIds: [],
        inputFeatureIds: sourceFeatures.map((feature) => feature.featureId),
        derivedFrom: [{ nodeKind: "reasoning-result", nodeId: envelope.resultId, relation: "derived-from" }],
        evidenceRefs: sourceFeatures.flatMap((feature) => [...feature.evidenceRefs]),
        gaps: [],
        measurement: envelope.measurement,
        evaluationMode: "deterministic-symbolic",
        interpretation: "Bench evaluation.",
        assumptions: [],
        applicabilityConditions: [],
        limitations: [],
        computationalMetadata: { deterministic: true, inputDigest: hashCanonicalValue(`eval${index}`), cacheKey: null, durationMs: 0, boundedLimitApplied: false, llmCallsUsed: 0 },
        attribution: DET_ATTR,
        recordedAt: NOW,
      };
      records.push(evaluation);
    }
  }
  return records.slice(0, count);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

console.log(`bun ${Bun.version} | ${process.platform} ${process.arch}`);
for (const count of [20, 100, 500]) {
  const records = buildRecords(count, 20261214);
  // Warm-up so JIT effects do not distort the first sample.
  for (let warm = 0; warm < 3; warm += 1) deriveEvidenceDependencies(MISSION, records);
  const samples: number[] = [];
  let report = deriveEvidenceDependencies(MISSION, records);
  for (let run = 0; run < 9; run += 1) {
    const started = performance.now();
    report = deriveEvidenceDependencies(MISSION, records);
    samples.push(performance.now() - started);
  }
  const pairs = (report.recordsConsidered * (report.recordsConsidered - 1)) / 2;
  console.log(
    `records=${String(count).padStart(3)} considered=${report.recordsConsidered} pairsConsidered=${report.pairsConsidered}` +
      ` (n(n-1)/2=${pairs}) matched=${report.matchedPairs} listed=${report.dependencies.length} truncated=${report.truncated}` +
      ` | ms median=${median(samples).toFixed(2)} min=${Math.min(...samples).toFixed(2)} max=${Math.max(...samples).toFixed(2)}`,
  );
}
