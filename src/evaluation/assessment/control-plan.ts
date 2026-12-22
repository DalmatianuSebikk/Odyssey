import { hashCanonicalValue } from "../../contracts/canonical.ts";
import type { Sha256Digest } from "../../contracts/types.ts";
import { summarizeOfflineControlTelemetry, type OfflineControlOutcome } from "../../contracts/offline-control-evidence.ts";
import type { OfflineControlProjection } from "../../harness/offline-control-cognition.ts";
import { loadOfflineControlCorpus } from "./offline-control-benchmark.ts";

export const caseIds = ["control-02", "control-07", "control-15", "control-22", "control-26", "control-32"] as const;
export const repeatedIds = ["control-02", "control-15", "control-26"] as const;
export function controlledPlan() {
  const corpus = loadOfflineControlCorpus();
  function caseById(id: string) {
    const item = corpus.cases.find(entry => entry.caseId === id);
    if (!item || item.expected.kind !== "assessed") throw new Error("Preregistered rehearsal case unavailable.");
    const summary = summarizeOfflineControlTelemetry(item.input);
    const projection = { expectedEventCount: summary.expectedEventCount, observedEventCount: summary.observedEventCount, matchedDetectionCount: summary.matchedDetectionCount, missingArtifactCount: 0 };
    return { caseId: id, projection, sourceDigest: summary.evidenceDigest, expected: item.expected.outcome };
  }
  const plannedCases: { caseId: string; projection: OfflineControlProjection; sourceDigest: Sha256Digest; expected: OfflineControlOutcome; trial: number }[] = [
    ...caseIds.map(id => ({ ...caseById(id), trial: 1 })), ...repeatedIds.map(id => ({ ...caseById(id), trial: 2 })),
    { caseId: "synthetic-missing-source", projection: { expectedEventCount: 8, observedEventCount: 8, matchedDetectionCount: 8, missingArtifactCount: 1 }, sourceDigest: hashCanonicalValue({ synthetic: true, reason: "missing-source", E: 8, O: 8, D: 8, M: 1 }), expected: "inconclusive", trial: 1 },
    { caseId: "synthetic-empty-observation", projection: { expectedEventCount: 0, observedEventCount: 0, matchedDetectionCount: 0, missingArtifactCount: 0 }, sourceDigest: hashCanonicalValue({ synthetic: true, reason: "empty-observation", E: 0, O: 0, D: 0, M: 0 }), expected: "inconclusive", trial: 1 },
  ];
  return plannedCases;
}
