// M3.1F — existing offline domains (CVE applicability, phishing website analysis) record reasoning
// through the real harness. Their deterministic assessments are unchanged; the producers only restate
// what each assessment already established.
import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import type { FoundationalReasoningRecord, HeuristicEvaluationResult, NormalizedFeatureRecord, ObservationRecord, PlannedArtifactRef, RunState } from "../../src/contracts/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import {
  CVE_DOMAIN_ID,
  CVE_DOMAIN_REVISION,
  CVE_DCS_VERSION,
  PHISHING_DCS_VERSION,
  PHISHING_DOMAIN_ID,
  PHISHING_DOMAIN_REVISION,
  createDefaultDomainRegistry,
  createReasoningRegistry,
} from "../../src/discovery/index.ts";
import { OdysseyHarness, createDefaultMockHalRuntime } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createHeuristicSession } from "../../src/reasoning/index.ts";
import { MISSION, NOW, RUN, makeFeature } from "../helpers/heuristic-fixtures.ts";

const FIXTURES = resolve("fixtures");
const CVE_ROOT = join(FIXTURES, "m0-cve");
const PHISHING_ROOT = join(FIXTURES, "m2-phishing");

interface Rig {
  readonly store: MonolithStore;
  readonly harness: OdysseyHarness;
}

function createRig(missionId: string): Rig {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const registry = createDefaultDomainRegistry();
  let tick = 0;
  const harness = new OdysseyHarness({
    store,
    supervisor: new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [FIXTURES] })),
    registry,
    halRuntime: createDefaultMockHalRuntime(registry),
    now: () => new Date(Date.parse("2026-12-14T00:00:00.000Z") + (tick += 1) * 1000).toISOString(),
  });
  return { store, harness };
}

function file(root: string, caseName: string, name: string, artifactKind: string): PlannedArtifactRef {
  return { sourceId: name, sourcePath: join(root, caseName, name), artifactKind, mediaType: "application/json" };
}

// Loose on purpose: the assertions that follow narrow what each test reads.
function byKind(records: readonly FoundationalReasoningRecord[], kind: string): any[] {
  return records.filter((record) => record.kind === kind);
}

function evaluationIn(records: readonly FoundationalReasoningRecord[]): HeuristicEvaluationResult {
  const evaluations = byKind(records, "heuristic-evaluation");
  expect(evaluations.length).toBe(1);
  return evaluations[0] as HeuristicEvaluationResult;
}

function runIdOf(outcome: { runId: string | null; state: string }): string {
  expect(outcome.state).toBe("completed");
  if (outcome.runId === null) throw new Error("completed run has no id");
  return outcome.runId;
}

function expectAttributed(records: readonly { missionId: string; runId: string }[], missionId: string, runId: string): void {
  for (const record of records) {
    expect(record.missionId).toBe(missionId);
    expect(record.runId).toBe(runId);
  }
}

function expectAllowAudit(rig: Rig, missionId: string, runId: string): void {
  const audits = rig.store.listAudit(missionId, runId).filter((audit) => audit.reasonCode === "reasoning-record-set-valid");
  expect(audits.length).toBe(1);
  expect(audits[0]?.decision).toBe("allow");
}

describe("M3.1F CVE applicability producer", () => {
  const CASES = [
    ["case-01-affected", "affected", ["inventory.json", "advisory.json", "configuration.json", "background-notes.json"]],
    ["case-02-unaffected", "unaffected", ["inventory.json", "advisory.json"]],
  ] as const;

  for (const [caseName, label, files] of CASES) {
    test(`${caseName} records the applicability label as a proposition verdict`, async () => {
      const missionId = `m31f-cve-${caseName}`;
      const rig = createRig(missionId);
      const artifacts = files.map((name) => file(CVE_ROOT, caseName, name, name.replace(/\.json$/, "")));
      const outcome = await rig.harness.runAssessment({
        missionId,
        objective: "Offline CVE applicability assessment",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });
      const runId = runIdOf(outcome);
      expect(outcome.acceptedResult?.draft?.domainLabel ?? "none").toBe(label);

      const records = rig.store.listReasoningRecords(missionId);
      expectAttributed(records, missionId, runId);
      const observations = byKind(records, "observation") as ObservationRecord[];
      const features = byKind(records, "normalized-feature") as NormalizedFeatureRecord[];
      const evaluation = evaluationIn(records);
      expect(evaluation.heuristicId).toBe("cve-applicability.version-range");
      expect(evaluation.status).toBe("computed");
      expect(evaluation.measurement).toBeNull();
      expect(evaluation.evidenceState?.state).toBe(label === "affected" ? "supported" : "contradicted");
      expect(evaluation.computationalMetadata.llmCallsUsed).toBe(0);
      expect(byKind(records, "reasoning-result").length).toBe(0);
      expect(observations.length).toBe(2);
      expect(features.length).toBe(2);
      // Node hash order varies with the run ID. Verify both observations.
      expect(observations.map((observation) => observation.observedValue).sort()).toEqual(["met", label].sort());
      for (const record of [...observations, ...features]) expect(record.evidenceRefs.length).toBeGreaterThan(0);
      expect(features.map((feature) => feature.sourceObservationIds[0]).sort()).toEqual(observations.map((observation) => observation.observationId).sort());
      expectAllowAudit(rig, missionId, runId);
    });
  }

  test("a missing prerequisite is not computed and stays distinguishable from a negative result", async () => {
    const missionId = "m31f-cve-missing-version";
    const rig = createRig(missionId);
    const outcome = await rig.harness.runAssessment({
      missionId,
      objective: "Offline CVE applicability assessment",
      domainId: CVE_DOMAIN_ID,
      domainRevision: CVE_DOMAIN_REVISION,
      dcsVersion: CVE_DCS_VERSION,
      questionId: "applicability",
      artifacts: [file(CVE_ROOT, "case-04-missing-version", "advisory.json", "advisory"), file(CVE_ROOT, "case-04-missing-version", "inventory.json", "inventory")],
    });
    const runId = runIdOf(outcome);
    const records = rig.store.listReasoningRecords(missionId);
    expectAttributed(records, missionId, runId);
    const observations = byKind(records, "observation") as ObservationRecord[];
    const features = byKind(records, "normalized-feature") as NormalizedFeatureRecord[];
    const evaluation = evaluationIn(records);
    expect(observations.length).toBe(1);
    const prerequisite = observations[0]?.observedValue;
    expect(typeof prerequisite).toBe("string");
    expect(prerequisite).not.toBe("met");
    expect(evaluation.status).toBe("missing-observations");
    expect(evaluation.evidenceState).toBeNull();
    expect(evaluation.measurement).toBeNull();
    // Only the prerequisite feature is supplied, so the runtime stops before evaluation.
    expect(evaluation.gaps.map((gap) => gap.code)).toEqual(["required-feature-missing"]);
    expect(evaluation.inputFeatureIds).toEqual([features[0]?.featureId]);
    expectAllowAudit(rig, missionId, runId);
  });
});
describe("M3.1F phishing website analysis producer", () => {
  const CASES = [
    ["case-01-impersonation", "supported-suspicion", "supported", ["brand-reference.json", "page.json"]],
    ["case-02-benign-login", "no-supported-suspicion", "contradicted", ["brand-reference.json", "page.json"]],
  ] as const;

  function phishingFile(caseName: string, name: string): PlannedArtifactRef {
    return file(PHISHING_ROOT, caseName, name, name.replace(/\.json$/, ""));
  }

  function input(missionId: string, artifacts: readonly PlannedArtifactRef[]) {
    return {
      missionId,
      objective: "Offline phishing website assessment",
      domainId: PHISHING_DOMAIN_ID,
      domainRevision: PHISHING_DOMAIN_REVISION,
      dcsVersion: PHISHING_DCS_VERSION,
      questionId: "impersonation",
      artifacts,
    };
  }

  for (const [caseName, label, state, files] of CASES) {
    test(`${caseName} records the suspicion label as a proposition verdict`, async () => {
      const missionId = `m31f-phish-${caseName}`;
      const rig = createRig(missionId);
      const outcome = await rig.harness.runAssessment(input(missionId, files.map((name) => phishingFile(caseName, name))));
      const runId = runIdOf(outcome);
      expect(outcome.acceptedResult?.draft?.domainLabel ?? "none").toBe(label);

      const records = rig.store.listReasoningRecords(missionId);
      expectAttributed(records, missionId, runId);
      const observations = byKind(records, "observation") as ObservationRecord[];
      const evaluation = evaluationIn(records);
      expect(evaluation.heuristicId).toBe("phishing-website-analysis.suspicion");
      expect(evaluation.status).toBe("computed");
      expect(evaluation.measurement).toBeNull();
      expect(evaluation.evidenceState?.state).toBe(state);
      expect(evaluation.computationalMetadata.llmCallsUsed).toBe(0);
      expect(byKind(records, "reasoning-result").length).toBe(0);
      // Node hash order varies with the run ID. Verify both observations.
      expect(observations.map((observation) => observation.observedValue).sort()).toEqual(["met", label].sort());
      for (const observation of observations) expect(observation.evidenceRefs.length).toBeGreaterThan(0);
      expectAllowAudit(rig, missionId, runId);
    });
  }

  test("the verdict mirrors the domain label for an ambiguous destination", async () => {
    const missionId = "m31f-phish-ambiguous";
    const rig = createRig(missionId);
    const caseName = "case-03-ambiguous-destination";
    const outcome = await rig.harness.runAssessment(
      input(missionId, ["brand-reference.json", "page.json", "redirect-chain.json"].map((name) => phishingFile(caseName, name))),
    );
    const runId = runIdOf(outcome);
    // The domain assessment itself decides "no supported suspicion" for this case and question.
    expect(outcome.acceptedResult?.draft?.domainLabel ?? "none").toBe("no-supported-suspicion");
    const records = rig.store.listReasoningRecords(missionId);
    expectAttributed(records, missionId, runId);
    const evaluation = evaluationIn(records);
    expect(evaluation.status).toBe("computed");
    expect(evaluation.evidenceState?.state).toBe("contradicted");
    expect(evaluation.measurement).toBeNull();
    expect(byKind(records, "reasoning-result").length).toBe(0);
    expectAllowAudit(rig, missionId, runId);
  });

  test("an inconclusive label is an unknown verdict, never a negative result", () => {
    // No shipped phishing fixture yields "inconclusive", so the mapping is checked at the session level.
    const output = createHeuristicSession({
      registry: createReasoningRegistry(),
      missionId: MISSION,
      runId: RUN,
      domainId: PHISHING_DOMAIN_ID,
      recordedAt: NOW,
      missionFamily: "red-teaming",
    }).evaluate(
      { heuristicId: "phishing-website-analysis.suspicion", version: "1.0.0" },
      [
        makeFeature("feat-phish-prerequisite", {
          domainId: PHISHING_DOMAIN_ID,
          featureName: "phishing.review.prerequisite-status",
          schemaVersion: "text-v1",
          valueKind: "string",
          value: "met",
        }),
        makeFeature("feat-phish-label", {
          domainId: PHISHING_DOMAIN_ID,
          featureName: "phishing.suspicion.label",
          schemaVersion: "text-v1",
          valueKind: "string",
          value: "inconclusive",
        }),
      ],
    );
    expect(output.evaluation.status).toBe("computed");
    expect(output.evaluation.evidenceState?.state).toBe("unknown");
    expect(output.evaluation.evidenceState?.hasSupport).toBe(false);
    expect(output.evaluation.evidenceState?.hasContradiction).toBe(false);
    expect(output.evaluation.measurement).toBeNull();
  });
});
