import { expect, test } from "bun:test";
import { missionDependencies, type MissionSnapshot } from "../../src/knowledge/mission-dependencies.ts";
import { sha256Digest, type ObservationRecord } from "../../src/contracts/index.ts";

const capturedAt = "2026-01-01T00:00:00Z";
const now = Date.parse("2026-01-10T00:00:00Z");
function acquired(evidenceId: string, sourceId: string, derivationLinks: string[] = []) {
  return { evidenceId, runId: "run", sourceId, synthetic: true, contentHash: sha256Digest(evidenceId),
    capturedAt, ingestedAt: capturedAt, derivationLinks, relationships: [] };
}
const original = acquired("one", "report");
const derived = acquired("two", "summary", ["one"]);
const ref = (a: typeof original) => ({ evidenceId: a.evidenceId, contentHash: a.contentHash, locator: "" as const });
test("staleness and replacement propagate through nested evidence, with explicit capture-time policy", () => {
  const update = { ...acquired("three", "new"), relationships: [{ kind: "supersedes", order: 0, targetSourceId: "report" }] };
  const inspection = missionDependencies({ acquisitions: [original, derived, update], records: [] } as unknown as MissionSnapshot, now);
  const assessment = inspection(null, [ref(derived)], "run", 7);
  expect(assessment.invalidatedBy).toEqual(["three"]);
  expect(assessment.freshness).toBe("expired");
  expect(assessment.requiresReview).toBe(true);
  expect(inspection(null, [ref(derived)], "run", 10).freshness).toBe("within-policy");
  expect(inspection(null, [ref(derived)], "run", null).freshness).toBe("no-policy");
});
test("shared upstream origin is not independent confirmation, and a missing edge never passes", () => {
  const alias = acquired("alias", "report");
  const source = { acquisitions: [original, alias, derived], records: [] } as unknown as MissionSnapshot;
  const inspect = missionDependencies(source, now);
  expect(inspect(null, [ref(alias), ref(derived)], "run", null).independence).toBe("overlap");
  expect(inspect(null, [ref(acquired("missing", "no"))], "run", null).requiresReview).toBe(true);
  const row = { kind: "observation", observationId: "a", runId: "run", evidenceRefs: [],
    derivedFrom: [{ nodeKind: "observation", nodeId: "absent", relation: "derived-from" }] } as unknown as ObservationRecord;
  expect(inspect(row, [], "run", null).unresolved).toBe(true);
});

test("dependency review traverses normalized features and observations and respects acquisition scope", () => {
  const update = { ...acquired("three", "new"), relationships: [{ kind: "supersedes", order: 0, targetSourceId: "report" }] };
  const duplicate = { ...original, runId: "other", sourceId: "separate", capturedAt: null };
  const observation = { kind: "observation", observationId: "o", runId: "run", evidenceRefs: [ref(original)], derivedFrom: [] };
  const feature = { kind: "normalized-feature", featureId: "f", runId: "run", sourceObservationIds: ["o"], evidenceRefs: [] };
  const root = { kind: "observation", observationId: "derived", runId: "run", evidenceRefs: [],
    derivedFrom: [{ nodeKind: "feature", nodeId: "f", relation: "derived-from" }] } as unknown as ObservationRecord;
  const inspect = missionDependencies({ acquisitions: [duplicate, original, update], records: [observation, feature] } as unknown as MissionSnapshot, now);
  const dependent = inspect(root, [], "run", 30);
  expect(dependent.invalidatedBy).toEqual(["three"]);
  expect(dependent.upstream).toContain("observation:o");
  expect(dependent.unresolved).toBe(false);
  const other = inspect(null, [ref(original)], "other", 30);
  expect(other.invalidatedBy).toEqual([]);
  expect(other.freshness).toBe("unknown");
  expect(other.requiresReview).toBe(true);
});
