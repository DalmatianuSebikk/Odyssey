// M3.1C — heuristic evaluation commit workflow: CHANDRA decides, MONOLITH persists.
import { describe, expect, test } from "bun:test";
import {
  evidenceReferenceFromRecord,
  hashCanonicalValue,
  sha256Digest,
  type AuditRecord,
  type AuthorizedTransition,
  type EvidenceRecord,
  type MissionRecord,
  type NormalizedFeatureRecord,
  type ObservationRecord,
  type RunRecord,
  type RunState,
} from "../../src/contracts/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { MonolithPersistenceError, MonolithStore } from "../../src/monolith/index.ts";
import { HeuristicWorkflowError, commitHeuristicEvaluation } from "../../src/harness/heuristic-workflow.ts";
import {
  DEMO_DIGEST_MATCH,
  createDemoHeuristicRegistry,
  createHeuristicSession,
} from "../../src/reasoning/index.ts";
import { DOMAIN, MISSION, NOW, RAW, makeFeature, makeObservation } from "../helpers/heuristic-fixtures.ts";

const PARENT = "run-parent";
const CHILD = "run-child";
const CONTENT_HASH = sha256Digest(RAW);
type CommitInput = Parameters<typeof commitHeuristicEvaluation>[0];

function makeMission(missionId: string): MissionRecord {
  return {
    missionId,
    title: "Heuristic workflow",
    objective: "Verify the commit boundary",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makePinned() {
  const limits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };
  const allowedCapabilities = ["fixture.read", "persistence.local"];
  return {
    domainId: DOMAIN,
    domainRevision: "0.2",
    dcsVersion: "0.1",
    questionId: "applicability",
    limits,
    allowedCapabilities,
    effectiveSettingsHash: hashCanonicalValue({ limits, allowedCapabilities }),
  };
}

function makeRun(runId: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    runId,
    missionId: MISSION,
    parentRunId: null,
    state: "pending",
    pinned: makePinned(),
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
    ...overrides,
  };
}

function makeTransition(runId: string, from: RunState, to: RunState): AuthorizedTransition {
  const audit: AuditRecord = {
    auditId: `audit_${runId}_${from}_${to}`,
    missionId: MISSION,
    runId,
    category: "transition",
    action: `transition:${from}:${to}`,
    decision: "allow",
    reasonCode: "authorized-transition",
    reason: "ok",
    decidedAt: NOW,
    metadata: {},
  };
  return {
    missionId: MISSION,
    runId,
    fromState: from,
    toState: to,
    authorized: true,
    reasonCode: "authorized-transition",
    reason: "ok",
    decidedAt: NOW,
    audit,
  };
}

function makeEvidence(runId: string): EvidenceRecord {
  return {
    evidenceId: `ev_${MISSION}_${CONTENT_HASH}`,
    missionId: MISSION,
    runId,
    artifactKind: "inventory",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash: CONTENT_HASH,
    byteLength: RAW.length,
    rawContent: RAW,
    provenance: {
      sourceId: "manifest.json",
      sourcePath: "/fixtures/manifest.json",
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: NOW,
      derivationLinks: [],
      relationships: [],
    },
  };
}

function digestRecords(value: string, runId: string, evidence: EvidenceRecord) {
  const ref = evidenceReferenceFromRecord(evidence, "/version", "inventory");
  const derivedFrom = [
    { nodeKind: "evidence" as const, nodeId: evidence.evidenceId, relation: "derived-from" as const },
  ];
  const observations: ObservationRecord[] = [
    makeObservation("obs_declared", { runId, observedValue: value, evidenceRefs: [ref], derivedFrom }),
    makeObservation("obs_observed", { runId, observedValue: value, evidenceRefs: [ref], derivedFrom }),
  ];
  const features: NormalizedFeatureRecord[] = [
    makeFeature("feat_declared", { runId, featureName: "document.declaredDigest", value, evidenceRefs: [ref], sourceObservationIds: ["obs_declared"] }),
    makeFeature("feat_observed", { runId, featureName: "document.observedDigest", value, evidenceRefs: [ref], sourceObservationIds: ["obs_observed"] }),
  ];
  return { observations, features };
}

function openRunningRun() {
  const store = new MonolithStore({ dbPath: ":memory:" });
  store.createMission(makeMission(MISSION));
  store.createRun(makeRun(PARENT));
  store.commitAuthorizedTransition({ transition: makeTransition(PARENT, "pending", "running") });
  store.ingestEvidence(MISSION, PARENT, makeEvidence(PARENT));
  const evidence = store.listEvidence(MISSION, PARENT).at(0);
  if (!evidence) {
    throw new Error("fixture evidence was not stored");
  }
  const supervisor = new ChandraSupervisor(
    createDefaultM0Policy({ missionId: MISSION, allowedFixtureRoots: ["/synthetic"] }),
  );
  return { store, supervisor, evidence };
}

function sessionFor(runId: string) {
  return createHeuristicSession({
    registry: createDemoHeuristicRegistry(),
    missionId: MISSION,
    runId,
    domainId: DOMAIN,
    missionFamily: "blue-teaming",
    recordedAt: NOW,
  });
}

function commit(input: CommitInput) {
  return commitHeuristicEvaluation(input);
}

function capture(run: () => unknown): unknown {
  try {
    run();
    return null;
  } catch (error) {
    return error;
  }
}

describe("heuristic evaluation commit workflow", () => {
  test("persists a validated observation → feature → evaluation chain in one transaction", () => {
    const { store, supervisor, evidence } = openRunningRun();
    const { observations, features } = digestRecords("a".repeat(64), PARENT, evidence);
    const output = sessionFor(PARENT).evaluate(DEMO_DIGEST_MATCH, features);

    const result = commit({
      store,
      supervisor,
      currentRun: makeRun(PARENT, { state: "running" }),
      records: [...observations, ...features, ...output.records],
      scopedEvidence: [evidence],
      locatorSyntax: "json-pointer",
      now: NOW,
    });

    expect(result.recorded).toHaveLength(5);
    expect(store.getReasoningRecord(MISSION, output.evaluation.evaluationId)).toEqual(output.evaluation);
    expect(store.listReasoningRecords(MISSION, PARENT)).toHaveLength(5);
    store.close();
  });

  test("rejects records with an unknown evidence reference and persists nothing", () => {
    const { store, supervisor, evidence } = openRunningRun();
    const { observations, features } = digestRecords("a".repeat(64), PARENT, evidence);
    const output = sessionFor(PARENT).evaluate(DEMO_DIGEST_MATCH, features);
    const tampered = features.map((feature) => ({
      ...feature,
      evidenceRefs: [{ ...feature.evidenceRefs[0]!, evidenceId: "ev_missing" }],
    }));

    const caught = capture(() =>
      commit({
        store,
        supervisor,
        currentRun: makeRun(PARENT, { state: "running" }),
        records: [...observations, ...tampered, ...output.records],
        scopedEvidence: [evidence],
        locatorSyntax: "json-pointer",
        now: NOW,
      }),
    );

    expect(caught instanceof HeuristicWorkflowError).toBe(true);
    const decision = (caught as HeuristicWorkflowError).decision;
    expect(decision.valid).toBe(false);
    expect(decision.issues.some((issue) => issue.code === "evidence-not-in-scope")).toBe(true);
    expect(store.listReasoningRecords(MISSION, PARENT)).toHaveLength(0);
    expect(store.getReasoningNodeIndex(MISSION)).toHaveLength(0);
    store.close();
  });

  test("a reassessment run references the completed parent's features without re-recording them", () => {
    const { store, supervisor, evidence } = openRunningRun();
    const parent = digestRecords("b".repeat(64), PARENT, evidence);
    commit({
      store,
      supervisor,
      currentRun: makeRun(PARENT, { state: "running" }),
      records: [...parent.observations, ...parent.features],
      scopedEvidence: [evidence],
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    store.commitAuthorizedTransition({ transition: makeTransition(PARENT, "running", "completed") });
    store.createRun(makeRun(CHILD, { parentRunId: PARENT }));
    store.commitAuthorizedTransition({ transition: makeTransition(CHILD, "pending", "running") });
    store.ingestEvidence(MISSION, CHILD, makeEvidence(CHILD));

    const output = sessionFor(CHILD).evaluate(DEMO_DIGEST_MATCH, parent.features);
    const result = commit({
      store,
      supervisor,
      currentRun: makeRun(CHILD, { state: "running", parentRunId: PARENT }),
      records: [...output.records],
      scopedEvidence: store.listEvidence(MISSION, CHILD),
      locatorSyntax: "json-pointer",
      now: NOW,
    });

    expect(result.historicalReferences.length).toBeGreaterThan(0);
    expect(store.getReasoningRecord(MISSION, "feat_declared")?.runId).toBe(PARENT);
    expect(store.getReasoningRecord(MISSION, "feat_declared")?.kind).toBe("normalized-feature");
    expect(store.getReasoningRecord(MISSION, output.evaluation.evaluationId)?.runId).toBe(CHILD);
    store.close();
  });

  test("a terminal run cannot receive new records", () => {
    const { store, supervisor, evidence } = openRunningRun();
    const { observations, features } = digestRecords("c".repeat(64), PARENT, evidence);
    const output = sessionFor(PARENT).evaluate(DEMO_DIGEST_MATCH, features);
    store.commitAuthorizedTransition({ transition: makeTransition(PARENT, "running", "completed") });

    const caught = capture(() =>
      commit({
        store,
        supervisor,
        currentRun: makeRun(PARENT, { state: "completed" }),
        records: [...observations, ...features, ...output.records],
        scopedEvidence: [evidence],
        locatorSyntax: "json-pointer",
        now: NOW,
      }),
    );

    expect(caught instanceof MonolithPersistenceError).toBe(true);
    expect((caught as MonolithPersistenceError).code).toBe("terminal-run-immutable");
    expect(store.listReasoningRecords(MISSION, PARENT)).toHaveLength(0);
    store.close();
  });

  test("records of another mission are rejected at the policy boundary", () => {
    const { store, supervisor, evidence } = openRunningRun();
    const foreign = makeObservation("obs_foreign", { missionId: "mission-beta", runId: "run-beta" });

    const caught = capture(() =>
      commit({
        store,
        supervisor,
        currentRun: makeRun(PARENT, { state: "running" }),
        records: [foreign],
        scopedEvidence: [evidence],
        locatorSyntax: "json-pointer",
        now: NOW,
      }),
    );

    expect(caught instanceof HeuristicWorkflowError).toBe(true);
    expect((caught as HeuristicWorkflowError).decision.code).toBe("mission-scope-mismatch");
    expect(store.getReasoningNodeIndex(MISSION)).toHaveLength(0);
    store.close();
  });
});
