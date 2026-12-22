// M3.1F — derived evidence dependencies: exact kinds and precedence, bounds, mission isolation,
// determinism, and the rule that provenance overlap never becomes a statistical claim.
import { describe, expect, test } from "bun:test";
import { hashCanonicalValue, type EvidenceReference, type FoundationalReasoningRecord } from "../../src/contracts/index.ts";
import {
  DEPENDENCY_NOTE,
  MAX_DEPENDENCIES,
  MAX_DEPENDENCY_RECORDS,
  deriveEvidenceDependencies,
  type EvidenceDependencyKind,
} from "../../src/reasoning/index.ts";

const MISSION = "dep-mission";
const RUN = "dep-run";
const DOMAIN = "dep-domain";

function ref(evidenceId: string): EvidenceReference {
  return { evidenceId, contentHash: hashCanonicalValue(evidenceId), locator: "/value" };
}

function observation(id: string, evidenceId: string, statement = `statement ${id}`): FoundationalReasoningRecord {
  return {
    kind: "observation",
    observationId: id,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    propositionKey: "dep.proposition",
    statement,
    basis: "observed",
    observedValue: 1,
    unit: null,
    evidenceRefs: [ref(evidenceId)],
    derivedFrom: [{ nodeKind: "evidence", nodeId: evidenceId, relation: "derived-from" }],
    synthetic: true,
    limitations: [],
  } as unknown as FoundationalReasoningRecord;
}

function result(
  id: string,
  options: { algorithm: string; digest: string; evidenceId: string; upstream?: readonly string[] },
): FoundationalReasoningRecord {
  return {
    kind: "reasoning-result",
    resultId: id,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    algorithm: { algorithmId: options.algorithm, version: "1.0.0", category: "measurement" },
    status: "computed",
    inputRefs: (options.upstream ?? []).map((nodeId) => ({ nodeKind: "feature", nodeId, relation: "evaluated-from" })),
    evidenceRefs: [ref(options.evidenceId)],
    computationalMetadata: { deterministic: true, inputDigest: hashCanonicalValue(options.digest), cacheKey: null, durationMs: 0, boundedLimitApplied: false, llmCallsUsed: 0 },
  } as unknown as FoundationalReasoningRecord;
}

function pair(records: readonly FoundationalReasoningRecord[]): EvidenceDependencyKind | null {
  const report = deriveEvidenceDependencies(MISSION, records);
  expect(report.dependencies.length).toBeLessThan(2);
  return report.dependencies[0]?.kind ?? null;
}

describe("evidence dependency derivation", () => {
  test("reports each provenance relationship exactly", () => {
    // Declared: the evaluation names the feature as upstream.
    const feature = observation("feat-a", "ev-1");
    const evaluation = {
      kind: "heuristic-evaluation",
      evaluationId: "eval-1",
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      heuristicId: "dep.heuristic",
      heuristicVersion: "1.0.0",
      inputFeatureIds: ["feat-a"],
      supportingObservationIds: [],
      contradictingObservationIds: [],
      evidenceRefs: [],
    } as unknown as FoundationalReasoningRecord;
    expect(pair([feature, evaluation])).toBe("declared");

    // Identical mathematical input: same algorithm identity, same input digest.
    expect(pair([result("res-1", { algorithm: "dep.mean", digest: "input", evidenceId: "ev-1" }), result("res-2", { algorithm: "dep.mean", digest: "input", evidenceId: "ev-2" })])).toBe(
      "identical-mathematical-input",
    );
    // Same algorithm, different input: only the algorithm identity is shared.
    expect(pair([result("res-1", { algorithm: "dep.mean", digest: "input-a", evidenceId: "ev-1" }), result("res-2", { algorithm: "dep.mean", digest: "input-b", evidenceId: "ev-2" })])).toBe(
      "identical-algorithm",
    );
    // Identical canonical observation, recorded separately.
    expect(pair([observation("obs-1", "ev-1", "same"), observation("obs-2", "ev-1", "same")])).toBe("identical-observation");
    // Shared derivation ancestor.
    expect(pair([result("res-1", { algorithm: "dep.mean", digest: "a", evidenceId: "ev-1", upstream: ["feat-shared"] }), result("res-2", { algorithm: "dep.median", digest: "b", evidenceId: "ev-2", upstream: ["feat-shared"] })])).toBe(
      "shared-derivation-ancestor",
    );
    // Shared originating evidence only.
    expect(pair([observation("obs-1", "ev-shared", "one"), result("res-2", { algorithm: "dep.mean", digest: "b", evidenceId: "ev-shared" })])).toBe(
      "shared-originating-evidence",
    );
    // No relationship at all.
    expect(pair([observation("obs-1", "ev-1", "one"), result("res-2", { algorithm: "dep.mean", digest: "b", evidenceId: "ev-2" })])).toBeNull();
  });

  test("applies the documented precedence when several relationships hold", () => {
    // A declared relationship outranks shared evidence.
    const declared = {
      kind: "heuristic-evaluation",
      evaluationId: "eval-1",
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      heuristicId: "dep.heuristic",
      heuristicVersion: "1.0.0",
      inputFeatureIds: ["feat-a"],
      supportingObservationIds: [],
      contradictingObservationIds: [],
      evidenceRefs: [ref("ev-shared")],
    } as unknown as FoundationalReasoningRecord;
    const report = deriveEvidenceDependencies(MISSION, [observation("feat-a", "ev-shared", "one"), declared]);
    expect(report.dependencies.length).toBe(1);
    expect(report.dependencies[0]?.kind).toBe("declared");
    // Identical mathematical input outranks shared evidence.
    expect(pair([result("res-1", { algorithm: "dep.mean", digest: "input", evidenceId: "ev-shared" }), result("res-2", { algorithm: "dep.mean", digest: "input", evidenceId: "ev-shared" })])).toBe(
      "identical-mathematical-input",
    );
  });

  test("never turns provenance overlap into a statistical claim", () => {
    const records = [
      observation("obs-1", "ev-1", "same"),
      observation("obs-2", "ev-1", "same"),
      result("res-3", { algorithm: "dep.mean", digest: "input", evidenceId: "ev-1" }),
      result("res-4", { algorithm: "dep.mean", digest: "input", evidenceId: "ev-2" }),
    ];
    const report = deriveEvidenceDependencies(MISSION, records);
    expect(report.dependencies.length).toBeGreaterThan(0);
    for (const dependency of report.dependencies) expect(dependency.statisticalDependence).toBe("unknown");
    expect(report.note).toBe(DEPENDENCY_NOTE);
    expect(report.note.toLowerCase().includes("unknown")).toBe(true);
    for (const dependency of report.dependencies) {
      expect(Object.keys(dependency).sort()).toEqual(["basis", "kind", "left", "right", "shared", "statisticalDependence"]);
    }
  });

  test("stays bounded and reports truncation instead of hiding it", () => {
    const many = Array.from({ length: MAX_DEPENDENCY_RECORDS + 100 }, (_, index) => observation(`obs-${String(index).padStart(4, "0")}`, `ev-${index % 10}`));
    const report = deriveEvidenceDependencies(MISSION, many);
    expect(report.recordsConsidered).toBe(MAX_DEPENDENCY_RECORDS);
    expect(report.pairsConsidered).toBe((MAX_DEPENDENCY_RECORDS * (MAX_DEPENDENCY_RECORDS - 1)) / 2);
    expect(report.truncated).toBe(true);
    expect(report.dependencies.length).toBe(MAX_DEPENDENCIES);
    expect(report.matchedPairs).toBeGreaterThan(MAX_DEPENDENCIES);
    expect(report.recordsIgnored).toBe(100);
  });

  test("ignores records of other missions and is deterministic for shuffled input", () => {
    const foreign = observation("obs-foreign", "ev-1", "same") as FoundationalReasoningRecord & { missionId: string };
    foreign.missionId = "other-mission";
    const records = [observation("obs-1", "ev-1", "same"), foreign, observation("obs-2", "ev-1", "same"), result("res-3", { algorithm: "dep.mean", digest: "input", evidenceId: "ev-1" })];
    const first = deriveEvidenceDependencies(MISSION, records);
    expect(first.recordsConsidered).toBe(3);
    // Records of another mission are filtered out before the bound applies; they are not "ignored".
    expect(first.recordsIgnored).toBe(0);
    for (const dependency of first.dependencies) {
      for (const node of [dependency.left, dependency.right]) expect(node.nodeId).not.toBe("obs-foreign");
    }
    const shuffled = deriveEvidenceDependencies(MISSION, [...records].reverse());
    expect(JSON.stringify(shuffled)).toBe(JSON.stringify(first));
  });
});
