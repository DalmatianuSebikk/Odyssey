/**
 * M3.2B-3 — evidence dependency summary: concise attributable counts and bounded
 * examples instead of the full pairwise graph, with the distinction between
 * provenance overlap and statistical dependence preserved and no probability
 * derived from unresolved or truncated information.
 */
import { describe, expect, test } from "bun:test";
import { hashCanonicalValue, type EvidenceReference, type FoundationalReasoningRecord } from "../../src/contracts/index.ts";
import {
  DEPENDENCY_NOTE,
  DEPENDENCY_SUMMARY_MAX_EXAMPLES,
  MAX_DEPENDENCIES,
  type EvidenceDependencySummary,
  deriveEvidenceDependencies,
  summarizeEvidenceDependencies,
} from "../../src/reasoning/index.ts";

const MISSION = "dep-summary-mission";
const RUN = "dep-summary-run";
const DOMAIN = "dep-summary-domain";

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

describe("evidence dependency summary", () => {
  test("groups duplicate and shared-source evidence and counts established relationships by kind", () => {
    const report = deriveEvidenceDependencies(MISSION, [observation("obs-1", "ev-shared", "same"), observation("obs-2", "ev-shared", "same")]);
    expect(report.dependencies[0]?.kind).toBe("identical-observation");
    const summary = summarizeEvidenceDependencies({
      evidence: [
        { evidenceId: "ev-1", contentHash: "hash-a", sourceId: "artifact-a.json" },
        { evidenceId: "ev-2", contentHash: "hash-a", sourceId: "artifact-a.json" },
        { evidenceId: "ev-3", contentHash: "hash-b", sourceId: "artifact-b.json" },
        { evidenceId: "ev-4", contentHash: "hash-c", sourceId: "artifact-b.json" },
      ],
      report,
    });
    expect(summary.dependencyKinds).toEqual({ "identical-observation": 1 });
    expect(summary.matchedPairs).toBe(1);
    expect(summary.recordsConsidered).toBe(2);
    expect(summary.truncated).toBe(false);
    const payload = summary.summary as EvidenceDependencySummary;
    expect(payload.duplicateEvidence).toEqual([["ev-1", "ev-2"]]);
    expect(payload.sharedSourceEvidence).toEqual([
      ["ev-1", "ev-2"],
      ["ev-3", "ev-4"],
    ]);
    expect(payload.dependencyKinds).toEqual({ "identical-observation": 1 });
    expect(payload.examples).toEqual([{ kind: "identical-observation", left: "obs-1", right: "obs-2" }]);
    expect(payload.unlistedPairs).toBe(0);
    expect(payload.note).toBe(DEPENDENCY_NOTE);
    expect(payload.pairsConsidered).toBe(1);
  });

  test("the full pairwise graph is never rendered: examples are bounded and the truncation is flagged", () => {
    const records = Array.from({ length: 8 }, (_, index) => observation(`obs-${index}`, "ev-shared", "identical statement"));
    const report = deriveEvidenceDependencies(MISSION, records);
    expect(report.matchedPairs).toBe(28);
    const summary = summarizeEvidenceDependencies({ evidence: [], report, maxExamples: 5 });
    const payload = summary.summary as EvidenceDependencySummary;
    expect(payload.examples).toHaveLength(5);
    expect(summary.truncated).toBe(true);
    expect(payload.truncated).toBe(true);
    expect(summary.dependencyKinds).toEqual({ "identical-observation": 28 });
    expect(payload.unlistedPairs).toBe(0);
    expect(MAX_DEPENDENCIES).toBeGreaterThanOrEqual(report.dependencies.length);
  });

  test("unlisted pairs are reported as unknown dependence, never as independence, and no probability is produced", () => {
    const report = deriveEvidenceDependencies(MISSION, [observation("obs-1", "ev-1", "one"), observation("obs-2", "ev-2", "two"), observation("obs-3", "ev-3", "same"), observation("obs-4", "ev-3", "same")]);
    const summary = summarizeEvidenceDependencies({ evidence: [], report });
    const payload = summary.summary as EvidenceDependencySummary;
    expect(payload.unlistedPairs).toBe(5);
    expect(payload.matchedPairs).toBe(1);
    const serialized = JSON.stringify(summary);
    // No numeric probability or correlation field is produced; the note itself states that none is derived.
    expect(serialized).not.toMatch(/"probability":|"coefficient":|"correlation":/);
    expect(payload.note).toContain("No coefficient, likelihood ratio or probability is derived");
    expect(DEPENDENCY_NOTE).toMatch(/dependence|independence/i);
  });

  test("a report truncated by the derivation bounds is reported as truncated", () => {
    const records = Array.from({ length: 501 }, (_, index) => observation(`obs-${index}`, "ev-shared", "same"));
    const report = deriveEvidenceDependencies(MISSION, records);
    expect(report.truncated).toBe(true);
    const summary = summarizeEvidenceDependencies({ evidence: [], report });
    expect(summary.truncated).toBe(true);
    expect(summary.recordsConsidered).toBe(500);
    expect(DEPENDENCY_SUMMARY_MAX_EXAMPLES).toBe(12);
  });
});
