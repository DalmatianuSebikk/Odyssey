// M3.1E — reasoning integration and evidence dependencies.
//
// Every record inspected here was produced by the real OdysseyHarness workflow against the
// offline source-code-review fixtures: evidence -> observations -> mathematical evaluation ->
// CHANDRA validation -> MONOLITH persistence -> Cognition read model. Nothing is seeded by hand.

import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { getReasoningNodeId } from "../../src/contracts/index.ts";
import type {
  FoundationalReasoningRecord,
  HeuristicEvaluationResult,
  NormalizedFeatureRecord,
  ObservationRecord,
  ReasoningResultEnvelope,
} from "../../src/contracts/index.ts";
import { ChandraSupervisor, createDefaultM0Policy, type ReasoningRecordSetValidationDecision } from "../../src/chandra/index.ts";
import {
  CODE_REVIEW_CAPABILITY,
  CODE_REVIEW_DCS_VERSION,
  CODE_REVIEW_DOMAIN_ID,
  CODE_REVIEW_DOMAIN_REVISION,
  CODE_REVIEW_LINE_GUARD_HEURISTIC_ID,
  CODE_REVIEW_REASONING_PRODUCER,
  StaticDomainRegistry,
  createDefaultDomainRegistry,
  createReasoningRegistry,
  type DomainReasoningDerivationInput,
} from "../../src/discovery/index.ts";
import { OdysseyHarness, createDefaultMockHalRuntime } from "../../src/harness/index.ts";
import { HeuristicWorkflowError, commitHeuristicEvaluation } from "../../src/harness/heuristic-workflow.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { deriveEvidenceDependencies } from "../../src/reasoning/index.ts";
import { buildCognitionEvidence, buildHeuristicInspection } from "../../src/web/cognition.ts";

const ROOT = resolve("fixtures/m2-code-review");
const CONTRACT: [string, string, string] = ["review-contract.json", "review-contract", "application/json"];
const SOURCE: [string, string, string] = ["source-file-app.py", "source-file", "text/x-python"];
const START = Date.parse("2026-12-12T12:00:00.000Z");

interface Rig {
  readonly store: MonolithStore;
  readonly supervisor: ChandraSupervisor;
  readonly harness: OdysseyHarness;
  readonly decisions: ReasoningRecordSetValidationDecision[];
}

type Artifact = [string, string, string];

function artifacts(caseName: string, files: readonly Artifact[] = [CONTRACT, SOURCE]): { sourceId: string; sourcePath: string; artifactKind: string; mediaType: string }[] {
  return files.map(([file, artifactKind, mediaType]) => ({
    sourceId: file,
    sourcePath: join(ROOT, caseName, file),
    artifactKind,
    mediaType,
  }));
}

function createRig(missionId: string, domains = createDefaultDomainRegistry()): Rig {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [ROOT] }));
  const decisions: ReasoningRecordSetValidationDecision[] = [];
  const original = supervisor.validateReasoningRecordSet.bind(supervisor);
  supervisor.validateReasoningRecordSet = (input) => {
    const decision = original(input);
    if (input.records.some((record) => record.kind === "heuristic-evaluation")) decisions.push(decision);
    return decision;
  };
  let tick = 0;
  const harness = new OdysseyHarness({
    store,
    supervisor,
    registry: domains,
    halRuntime: createDefaultMockHalRuntime(domains),
    now: () => new Date(START + (tick += 1) * 1000).toISOString(),
  });
  return { store, supervisor, harness, decisions };
}

function run(rig: Rig, missionId: string, caseName: string, files?: readonly Artifact[], extra: Record<string, unknown> = {}) {
  return rig.harness.runAssessment({
    missionId,
    objective: "Review the supplied function for an unguarded path from its input to a dangerous operation.",
    domainId: CODE_REVIEW_DOMAIN_ID,
    domainRevision: CODE_REVIEW_DOMAIN_REVISION,
    dcsVersion: CODE_REVIEW_DCS_VERSION,
    questionId: "trust-boundary-path",
    artifacts: artifacts(caseName, files),
    ...extra,
  });
}

function runIdOf(outcome: { runId: string | null }): string {
  if (outcome.runId === null) throw new Error("run has no id");
  return outcome.runId;
}

function labelOf(outcome: { acceptedResult: unknown }): string {
  const result = outcome.acceptedResult as { draft?: { domainLabel?: string } | null } | null | undefined;
  return result?.draft?.domainLabel ?? "none";
}

function byKind<TKind extends FoundationalReasoningRecord["kind"]>(records: readonly FoundationalReasoningRecord[], kind: TKind) {
  return records.filter((record): record is Extract<FoundationalReasoningRecord, { kind: TKind }> => record.kind === kind);
}

function evaluationIn(records: readonly FoundationalReasoningRecord[]): HeuristicEvaluationResult {
  const found = byKind(records, "heuristic-evaluation");
  expect(found.length).toBe(1);
  return found[0] ?? (null as never);
}

function stateOf(evaluation: HeuristicEvaluationResult): string | null {
  return evaluation.evidenceState === null ? null : evaluation.evidenceState.state;
}

describe("M3.1E mission reasoning integration (source-code-review producer)", () => {
  test("records a computed, supported evaluation with its mathematical result through the real workflow", async () => {
    const missionId = "m31e-unguarded";
    const rig = createRig(missionId);
    const outcome = await run(rig, missionId, "case-01-unguarded");
    const { store } = rig;

    // Existing assessment semantics are untouched.
    expect(outcome.state).toBe("completed");
    expect(labelOf(outcome)).toBe("unguarded-path");

    // CHANDRA validated the record set before MONOLITH stored it.
    expect(rig.decisions.length).toBe(1);
    expect(rig.decisions[0]?.valid).toBe(true);
    const audits = store.listAudit(missionId, runIdOf(outcome));
    expect(audits.some((audit) => audit.decision === "allow" && audit.reasonCode === "reasoning-record-set-valid")).toBe(true);

    const records = store.listReasoningRecords(missionId, runIdOf(outcome));
    const observations = byKind(records, "observation");
    const features = byKind(records, "normalized-feature");
    const results = byKind(records, "reasoning-result");
    expect(observations.length).toBe(9);
    expect(features.length).toBe(9);
    expect(results.length).toBe(1);
    for (const record of records) {
      expect(record.missionId).toBe(missionId);
      expect(record.runId).toBe(runIdOf(outcome));
    }

    const evaluation = evaluationIn(records);
    expect(evaluation.heuristicId).toBe(CODE_REVIEW_LINE_GUARD_HEURISTIC_ID);
    expect(evaluation.status).toBe("computed");
    expect(stateOf(evaluation)).toBe("supported");
    expect(evaluation.evidenceState?.hasSupport).toBe(true);
    expect(evaluation.evidenceState?.hasContradiction).toBe(false);
    expect(evaluation.supportingObservationIds.length).toBe(1);
    expect(evaluation.contradictingObservationIds).toEqual([]);
    expect(evaluation.measurement?.value).toBe(1);
    expect(evaluation.computationalMetadata.deterministic).toBe(true);
    expect(evaluation.computationalMetadata.llmCallsUsed).toBe(0);
    expect(evaluation.inputFeatureIds.length).toBe(9);

    const result = results[0] as ReasoningResultEnvelope;
    expect(result.algorithm.algorithmId).toBe("odyssey.information.frequency-distribution");
    expect(result.algorithm.version).toBe("1.0.0");
    expect(result.status).toBe("computed");
    expect(result.computationalMetadata.llmCallsUsed).toBe(0);
    expect(result.mathematical?.result).toEqual({ distinctObserved: 1, listedCategories: 1, observations: 1, entries: [{ category: "unprotected", count: 1 }] });

    // Provenance: evidence -> observation -> feature -> evaluation / result, every link resolvable.
    const evidenceIds = new Set(store.listEvidence(missionId).map((record) => record.evidenceId));
    const hashes = new Map(store.listEvidence(missionId).map((record) => [record.evidenceId, record.contentHash] as const));
    const observationIds = new Set(observations.map((record) => record.observationId));
    const featureIds = new Set(features.map((record) => record.featureId));
    for (const observation of observations) {
      expect(observation.evidenceRefs.length).toBeGreaterThan(0);
      for (const ref of observation.evidenceRefs) {
        expect(evidenceIds.has(ref.evidenceId)).toBe(true);
        expect(hashes.get(ref.evidenceId)).toBe(ref.contentHash);
      }
      for (const parent of observation.derivedFrom) {
        expect(parent.nodeKind).toBe("evidence");
        expect(evidenceIds.has(parent.nodeId)).toBe(true);
      }
    }
    for (const feature of features) {
      expect(feature.status).toBe("computed");
      for (const source of feature.sourceObservationIds) expect(observationIds.has(source)).toBe(true);
    }
    for (const input of evaluation.inputFeatureIds) expect(featureIds.has(input)).toBe(true);
    for (const input of result.inputRefs) {
      expect(input.nodeKind).toBe("feature");
      expect(featureIds.has(input.nodeId)).toBe(true);
    }
    const unprotected = observations.find((record) => record.propositionKey === "code.guard.unprotected-sink-count");
    expect(unprotected?.observedValue).toBe(1);
  });
});
describe("M3.1E mission reasoning integration (states, provenance, dependencies)", () => {
  const CASES: readonly (readonly [string, string, string | null])[] = [
    ["case-02-conditional-guard", "ambiguous-path", "unknown"],
    ["case-03-unconditional-guard", "guarded-path", "contradicted"],
    ["case-04-indirect-flow", "unguarded-path", "supported"],
    ["case-05-no-path-observed", "no-path-observed", "contradicted"],
    ["case-06-missing-context", "inconclusive", null],
  ];

  for (const [caseName, expectedLabel, expectedState] of CASES) {
    test(`mirrors the ${caseName} assessment without changing it`, async () => {
      const missionId = `m31e-${caseName}`;
      const rig = createRig(missionId);
      const outcome = await run(rig, missionId, caseName);
      const runId = runIdOf(outcome);

      expect(outcome.state).toBe("completed");
      expect(labelOf(outcome)).toBe(expectedLabel);
      expect(rig.decisions).toHaveLength(1);
      expect(rig.decisions[0]?.valid).toBe(true);

      const records = rig.store.listReasoningRecords(missionId, runId);
      expect(byKind(records, "observation")).toHaveLength(9);
      expect(byKind(records, "normalized-feature")).toHaveLength(9);
      const evaluation = evaluationIn(records);
      expect(stateOf(evaluation)).toBe(expectedState);

      const results = byKind(records, "reasoning-result");
      if (caseName === "case-05-no-path-observed") {
        // No dangerous operation references the input: an explicit observation with value 0.
        // That is negative evidence for the proposition, not a missing measurement.
        expect(evaluation.status).toBe("computed");
        expect(evaluation.measurement).toBeNull();
        expect(results).toHaveLength(0);
        const sinkCount = byKind(records, "observation").find((record) => record.propositionKey === "code.guard.sink-count");
        expect(sinkCount?.observedValue).toBe(0);
      } else if (caseName === "case-06-missing-context") {
        expect(evaluation.status).toBe("missing-observations");
        expect(evaluation.evidenceState).toBeNull();
        expect(evaluation.measurement).toBeNull();
        expect(evaluation.gaps.map((gap) => gap.code)).toContain("missing-context");
        expect(results).toHaveLength(0);
      } else {
        expect(evaluation.status).toBe("computed");
        expect(results).toHaveLength(1);
      }
      for (const record of records) {
        expect(record.runId).toBe(runId);
        expect(record.missionId).toBe(missionId);
      }
    });
  }

  test("keeps missing prerequisites distinguishable from negative evidence", async () => {
    // case-07 supplies its contract, so the absent target function is the first unmet prerequisite;
    // case-10 supplies the source only, so the absent contract is the first unmet prerequisite.
    const cases: readonly (readonly [string, string, readonly Artifact[] | undefined])[] = [
      ["case-07-function-not-found", "missing-target-function", undefined],
      ["case-10-missing-contract", "missing-review-contract", [SOURCE]],
    ];
    for (const [caseName, prerequisite, files] of cases) {
      const missionId = `m31e-${caseName}`;
      const rig = createRig(missionId);
      const outcome = await run(rig, missionId, caseName, files);
      const runId = runIdOf(outcome);

      expect(outcome.state).toBe("completed");
      expect(labelOf(outcome)).toBe("inconclusive");
      expect(rig.decisions[0]?.valid).toBe(true);

      const records = rig.store.listReasoningRecords(missionId, runId);
      const observations = byKind(records, "observation");
      const features = byKind(records, "normalized-feature");
      const evaluation = evaluationIn(records);
      expect(observations).toHaveLength(1);
      expect(features).toHaveLength(1);
      expect(observations[0]?.propositionKey).toBe("code.review.prerequisite-status");
      expect(observations[0]?.observedValue).toBe(prerequisite);
      expect(evaluation.status).toBe("missing-observations");
      expect(evaluation.evidenceState).toBeNull();
      expect(evaluation.measurement).toBeNull();
      expect(evaluation.gaps.map((gap) => gap.code)).toContain("required-feature-missing");
      expect(evaluation.inputFeatureIds).toEqual([features[0]?.featureId]);
      expect(byKind(records, "reasoning-result")).toHaveLength(0);
    }
  });

  test("attributes every record to its producing run and derives cross-run relationships", async () => {
    const missionId = "m31e-two-runs";
    const rig = createRig(missionId);
    const first = await run(rig, missionId, "case-01-unguarded");
    const second = await run(rig, missionId, "case-03-unconditional-guard", undefined, { parentRunId: runIdOf(first) });

    expect(first.state).toBe("completed");
    expect(second.state).toBe("completed");
    expect(labelOf(first)).toBe("unguarded-path");
    expect(labelOf(second)).toBe("guarded-path");

    const firstRecords = rig.store.listReasoningRecords(missionId, runIdOf(first));
    const secondRecords = rig.store.listReasoningRecords(missionId, runIdOf(second));
    expect(firstRecords).toHaveLength(20);
    expect(secondRecords).toHaveLength(20);
    for (const record of firstRecords) expect(record.runId).toBe(runIdOf(first));
    for (const record of secondRecords) expect(record.runId).toBe(runIdOf(second));
    // Run 2 does not rewrite run 1: historical attribution is preserved.
    expect(stateOf(evaluationIn(firstRecords))).toBe("supported");

    const firstEvidence = new Set(rig.store.listEvidence(missionId, runIdOf(first)).map((record) => record.evidenceId));
    const secondEvidence = new Set(rig.store.listEvidence(missionId, runIdOf(second)).map((record) => record.evidenceId));
    const sharedEvidence = [...firstEvidence].filter((id) => secondEvidence.has(id));
    expect(sharedEvidence).toHaveLength(1);

    const report = deriveEvidenceDependencies(missionId, rig.store.listReasoningRecords(missionId));
    expect(report.recordsConsidered).toBe(40);
    expect(report.recordsIgnored).toBe(0);
    expect(report.pairsConsidered).toBe(780);
    expect(report.matchedPairs).toBe(286);
    expect(report.dependencies).toHaveLength(286);
    expect(report.truncated).toBe(false);

    const count = (kind: string): number => report.dependencies.filter((dependency) => dependency.kind === kind).length;
    expect(count("declared")).toBe(46);
    expect(count("identical-observation")).toBe(2);
    expect(count("shared-derivation-ancestor")).toBe(46);
    expect(count("shared-originating-evidence")).toBe(191);
    expect(count("identical-algorithm")).toBe(1);
    expect(count("identical-mathematical-input")).toBe(0);

    for (const dependency of report.dependencies) {
      // Provenance overlap is all that is derived; no correlation is ever asserted.
      expect(dependency.statisticalDependence).toBe("unknown");
    }

    const byId = new Map(
      [...firstRecords, ...secondRecords].map((record) => [getReasoningNodeId(record), record] as const),
    );
    for (const dependency of report.dependencies.filter((item) => item.kind === "identical-observation")) {
      const left = byId.get(dependency.left.nodeId);
      const right = byId.get(dependency.right.nodeId);
      expect(left?.kind).toBe("observation");
      expect(right?.kind).toBe("observation");
      if (left?.kind !== "observation" || right?.kind !== "observation") continue;
      expect(left.propositionKey).toBe(right.propositionKey);
      expect(left.observedValue).toBe(right.observedValue);
      expect(left.runId).not.toBe(right.runId);
    }
    const algorithmPair = report.dependencies.find((dependency) => dependency.kind === "identical-algorithm");
    expect(algorithmPair?.left.nodeKind).toBe("reasoning-result");
    expect(algorithmPair?.right.nodeKind).toBe("reasoning-result");
  });
});
function withoutDurations(records: readonly FoundationalReasoningRecord[]): unknown {
  return records.map((record) =>
    record.kind === "heuristic-evaluation" || record.kind === "reasoning-result"
      ? { ...record, computationalMetadata: { ...record.computationalMetadata, durationMs: 0 } }
      : record,
  );
}

describe("M3.1E mission reasoning integration (boundaries, failure isolation, reproducibility, read model)", () => {
  test("rejects records of another mission at the persistence boundary and keeps missions isolated", async () => {
    const missionA = "m31e-iso-a";
    const missionB = "m31e-iso-b";
    const rigA = createRig(missionA);
    const rigB = createRig(missionB);
    const outcomeA = await run(rigA, missionA, "case-01-unguarded");
    const outcomeB = await run(rigB, missionB, "case-01-unguarded");
    expect(outcomeA.state).toBe("completed");
    expect(outcomeB.state).toBe("completed");

    const recordsA = rigA.store.listReasoningRecords(missionA);
    const recordsB = rigB.store.listReasoningRecords(missionB);
    expect(recordsA.length).toBe(20);
    expect(recordsB.length).toBe(20);
    expect(recordsA.every((record) => record.missionId === missionA)).toBe(true);
    expect(recordsB.every((record) => record.missionId === missionB)).toBe(true);

    // Mission A's records presented under mission B's run and supervisor: CHANDRA must reject them.
    const storedRunB = rigB.store.getRun(missionB, runIdOf(outcomeB));
    if (storedRunB === null) throw new Error("run B is missing");
    let rejected: HeuristicWorkflowError | null = null;
    try {
      commitHeuristicEvaluation({
        store: rigB.store,
        supervisor: rigB.supervisor,
        currentRun: { ...storedRunB, state: "running" },
        records: recordsA,
        scopedEvidence: rigB.store.listEvidence(missionB, runIdOf(outcomeB)),
        locatorSyntax: "line-range",
        now: new Date(START).toISOString(),
      });
    } catch (error) {
      rejected = error instanceof HeuristicWorkflowError ? error : null;
    }
    expect(rejected).not.toBeNull();
    expect(rejected?.decision.valid).toBe(false);
    expect(rejected?.decision.code).toBe("mission-scope-mismatch");
    expect(rejected?.decision.records.length).toBe(0);
    // Nothing leaked into mission B.
    expect(rigB.store.listReasoningRecords(missionB).length).toBe(20);
    expect(rigB.store.listReasoningRecords(missionB).every((record) => record.missionId === missionB)).toBe(true);

    // The read model never crosses the mission scope either.
    expect(buildCognitionEvidence(rigB.store, missionA).missions).toEqual([]);
    const foreignInspection = buildHeuristicInspection(rigA.store, createReasoningRegistry(), missionB, {
      domains: createDefaultDomainRegistry(),
    });
    expect(foreignInspection.evaluations).toEqual([]);
    expect(deriveEvidenceDependencies(missionA, recordsB).recordsConsidered).toBe(0);
  });

  test("keeps an invalid reference and a failing producer from changing the mission outcome", async () => {
    // (a) A producer that cites evidence which does not exist: CHANDRA rejects the record set and
    //     nothing is persisted, while the run completes with its original assessment.
    const danglingDomains = new StaticDomainRegistry([
      {
        ...CODE_REVIEW_CAPABILITY,
        reasoningProducer: {
          ...CODE_REVIEW_REASONING_PRODUCER,
          derive: (input: DomainReasoningDerivationInput) => {
            const base = CODE_REVIEW_REASONING_PRODUCER.derive(input);
            const first = base.observations[0];
            if (first === undefined) return base;
            return {
              ...base,
              observations: [
                { ...first, derivedFrom: [{ nodeKind: "evidence", nodeId: "ev_missing", relation: "derived-from" }] },
                ...base.observations.slice(1),
              ],
            };
          },
        },
      },
    ]);
    const dangling = createRig("m31e-dangling", danglingDomains);
    const danglingOutcome = await run(dangling, "m31e-dangling", "case-01-unguarded");
    expect(danglingOutcome.state).toBe("completed");
    expect(labelOf(danglingOutcome)).toBe("unguarded-path");
    expect(dangling.decisions.length).toBe(1);
    expect(dangling.decisions[0]?.valid).toBe(false);
    expect(dangling.decisions[0]?.issues.length).toBeGreaterThan(0);
    expect(dangling.store.listReasoningRecords("m31e-dangling").length).toBe(0);
    // The rejection itself is on the audit trail of the run.
    const denyAuditId = dangling.decisions[0]?.audit.auditId;
    expect(
      dangling.store
        .listAudit("m31e-dangling", runIdOf(danglingOutcome))
        .some((audit) => audit.auditId === denyAuditId && audit.decision === "deny"),
    ).toBe(true);

    // (b) A producer that throws: an optional-subsystem failure is audited and the run is unaffected.
    const throwingDomains = new StaticDomainRegistry([
      {
        ...CODE_REVIEW_CAPABILITY,
        reasoningProducer: {
          ...CODE_REVIEW_REASONING_PRODUCER,
          derive: () => {
            throw new Error("producer failure");
          },
        },
      },
    ]);
    const throwing = createRig("m31e-throwing", throwingDomains);
    const throwingOutcome = await run(throwing, "m31e-throwing", "case-01-unguarded");
    expect(throwingOutcome.state).toBe("completed");
    expect(labelOf(throwingOutcome)).toBe("unguarded-path");
    expect(throwing.decisions.length).toBe(0);
    expect(throwing.store.listReasoningRecords("m31e-throwing").length).toBe(0);
    const failureAudits = throwing.store
      .listAudit("m31e-throwing", runIdOf(throwingOutcome))
      .filter((audit) => audit.reasonCode === "optional-subsystem-failed");
    expect(failureAudits.length).toBe(1);
    expect(failureAudits[0]?.decision).toBe("deny");
    expect(failureAudits[0]?.category).toBe("validation");
    expect(failureAudits[0]?.action).toBe("reasoning-producer:source-code-review");
  });

  test("reproduces the same records for the same evidence, mission, run and clock", async () => {
    const missionId = "m31e-determinism";
    const firstRig = createRig(missionId);
    const secondRig = createRig(missionId);
    const first = await run(firstRig, missionId, "case-01-unguarded", undefined, { runId: "run-determinism" });
    const second = await run(secondRig, missionId, "case-01-unguarded", undefined, { runId: "run-determinism" });
    expect(runIdOf(first)).toBe(runIdOf(second));

    const firstRecords = firstRig.store.listReasoningRecords(missionId);
    const secondRecords = secondRig.store.listReasoningRecords(missionId);
    // Only the measured wall-clock duration may differ between two identical evaluations.
    expect(JSON.stringify(withoutDurations(firstRecords))).toBe(JSON.stringify(withoutDurations(secondRecords)));
    const firstEvaluation = evaluationIn(firstRecords);
    const secondEvaluation = evaluationIn(secondRecords);
    expect(firstEvaluation.evaluationId).toBe(secondEvaluation.evaluationId);
    expect(firstEvaluation.computationalMetadata.inputDigest).toBe(secondEvaluation.computationalMetadata.inputDigest);
    expect(firstEvaluation.computationalMetadata.deterministic).toBe(true);
    expect(firstEvaluation.computationalMetadata.llmCallsUsed).toBe(0);
    // No probability is invented anywhere in the persisted records.
    expect(/"probability":\s*[\d.]/.test(JSON.stringify(firstRecords))).toBe(false);
  });

  test("exposes the records of the real workflow through the Cognition read model", async () => {
    const missionId = "m31e-read-model";
    const rig = createRig(missionId);
    const outcome = await run(rig, missionId, "case-01-unguarded");

    const inspection = buildHeuristicInspection(rig.store, createReasoningRegistry(), missionId, {
      domains: createDefaultDomainRegistry(),
    });
    const definition = inspection.definitions.find((entry) => entry.heuristicId === CODE_REVIEW_LINE_GUARD_HEURISTIC_ID);
    expect(definition?.integration.state).toBe("mission-producer");
    expect(definition?.evaluation.state).toBe("recorded");
    expect(definition?.evaluation.recordCount).toBe(1);
    expect(inspection.evaluations.length).toBe(1);
    expect(inspection.evaluations[0]?.record.runId).toBe(runIdOf(outcome));
    expect(inspection.evaluations[0]?.record.missionId).toBe(missionId);
    expect(inspection.evaluations[0]?.outcome).toBe("computed");
    expect(inspection.evaluations[0]?.inputFeatures.length).toBe(9);
    expect(inspection.evaluations[0]?.record.computationalMetadata.llmCallsUsed).toBe(0);

    const evidence = buildCognitionEvidence(rig.store, missionId);
    const mission = evidence.missions[0];
    expect(mission?.counts.evidence).toBe(2);
    expect(mission?.counts.observation).toBe(9);
    expect(mission?.counts.feature).toBe(9);
    expect(mission?.counts["heuristic-evaluation"]).toBe(1);
    expect(mission?.counts["reasoning-result"]).toBe(1);
    expect(mission?.integrity.referencesChecked).toBe(mission?.integrity.referencesIntact);
    expect(mission?.integrity.referencesChecked).toBeGreaterThan(0);
    expect(mission?.integrity.issues).toEqual([]);
    expect(mission?.links.every((link) => link.resolved)).toBe(true);
    expect(mission?.dependencies.matchedPairs).toBeGreaterThan(0);
    expect(mission?.dependencies.matchedPairs).toBe(mission?.dependencies.dependencies.length);
    expect(mission?.dependencies.dependencies.every((dependency) => dependency.statisticalDependence === "unknown")).toBe(
      true,
    );
    const kinds = new Set(mission?.dependencies.dependencies.map((dependency) => dependency.kind));
    expect(kinds.has("declared")).toBe(true);
    expect(kinds.has("shared-originating-evidence")).toBe(true);
  });
});
