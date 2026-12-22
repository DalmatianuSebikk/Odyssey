/**
 * Cross-record reference integrity for foundational reasoning records (M3.1A.1):
 * acyclic multi-record derivations, mission and run scope, bounded multi-hop
 * cycle detection, append-only revision chains and the single computation
 * status system.
 */

import { describe, expect, test } from "bun:test";
import {
  COMPUTATION_STATUSES,
  DEFAULT_REASONING_INTEGRITY_LIMITS,
  MAX_RUN_LINEAGE_DEPTH,
  RECORD_KIND_TO_NODE_KIND,
  createEvidenceState,
  createQualitativeUncertainty,
  createUnavailableUncertainty,
  digestReasoningPayload,
  isInputDeterminedStatus,
  isMandatoryBlockingStatus,
  resolvePermittedHistoricalRuns,
  sha256Digest,
  toReasoningNodeIndexEntry,
  validateFoundationalReasoningRecord,
  validateReasoningRecordIntegrity,
  type AssessmentRevisionRecord,
  type DeterministicObservationAttribution,
  type EvidenceNodeIndexEntry,
  type EvidenceReference,
  type FoundationalReasoningRecord,
  type HeuristicEvaluationResult,
  type HypothesisRecord,
  type ModelObservationAttribution,
  type NormalizedFeatureRecord,
  type ObservationRecord,
  type ReasoningNodeIndexEntry,
  type ReasoningReferenceScope,
  type ReasoningResultEnvelope,
  type RunRecord,
  type RunState,
} from "../../src/contracts/index.ts";

const NOW = "2026-12-14T00:00:00.000Z";
const MISSION = "mission-1";
const RUN = "run-1";

const DIGEST_A = sha256Digest('{"component":{"version":"1.2.3"}}');

const REF_A: EvidenceReference = {
  evidenceId: "ev_000000000000000000000001",
  contentHash: DIGEST_A,
  locator: "/component/version",
  role: "component-manifest",
  sourceId: "src-a",
};

const DET_ATTR: DeterministicObservationAttribution = {
  sourceKind: "deterministic",
  producerId: "odyssey.contracts.test",
  algorithmId: "test-extractor",
  algorithmVersion: "1.0.0",
  inputDigest: DIGEST_A,
};

const MODEL_ATTR: ModelObservationAttribution = {
  sourceKind: "model-generated",
  actorKind: "model",
  role: "hal",
  adapterId: "hal-provider:openai-compatible:test",
  providerKind: "provider",
  modelIdentity: "test-model",
  syntheticMock: false,
  runtimeVerified: false,
};

const CONFLICT = createEvidenceState({ hasSupport: true, hasContradiction: true });
const SUPPORTED = createEvidenceState({ hasSupport: true, hasContradiction: false });
const QUALITATIVE = createQualitativeUncertainty({
  qualitativeLevel: "hypothesis",
  rationale: "No calibrated statistical model is configured.",
  unavailableReason: "Deterministic reasoning only.",
});

const EVIDENCE_NODE: EvidenceNodeIndexEntry = {
  nodeKind: "evidence",
  nodeId: REF_A.evidenceId,
  missionId: MISSION,
  producingRunId: RUN,
  contentHash: DIGEST_A,
  linkedToCurrentRun: true,
};

function makeObservation(
  observationId: string,
  overrides: Partial<ObservationRecord> = {},
): ObservationRecord {
  return {
    kind: "observation",
    observationId,
    missionId: MISSION,
    runId: RUN,
    domainId: "cve-research-applicability",
    propositionKey: `proposition.${observationId}`,
    statement: `Observation ${observationId}.`,
    basis: "observed",
    observedValue: observationId,
    unit: null,
    evidenceRefs: [REF_A],
    derivedFrom: [{ nodeKind: "evidence", nodeId: REF_A.evidenceId, relation: "derived-from" }],
    attribution: DET_ATTR,
    synthetic: true,
    limitations: [],
    recordedAt: NOW,
    ...overrides,
  };
}

function makeFeature(
  featureId: string,
  sourceObservationIds: readonly string[],
  overrides: Partial<NormalizedFeatureRecord> = {},
): NormalizedFeatureRecord {
  return {
    kind: "normalized-feature",
    featureId,
    missionId: MISSION,
    runId: RUN,
    domainId: "cve-research-applicability",
    featureName: "version-in-range",
    schemaVersion: "1.0",
    valueKind: "boolean",
    value: true,
    unit: null,
    sourceObservationIds,
    evidenceRefs: [REF_A],
    normalizer: { algorithmId: "test-normalizer", version: "1.0.0", category: "normalizer" },
    status: "computed",
    assumptions: ["Static text only."],
    limitations: ["Does not trace runtime control flow."],
    recordedAt: NOW,
    ...overrides,
  };
}

function makeEvaluation(
  evaluationId: string,
  overrides: Partial<HeuristicEvaluationResult> = {},
): HeuristicEvaluationResult {
  const inputDigest = digestReasoningPayload({ evaluationId });
  return {
    kind: "heuristic-evaluation",
    evaluationId,
    missionId: MISSION,
    runId: RUN,
    domainId: "cve-research-applicability",
    heuristicId: "test-heuristic",
    heuristicVersion: "1.0.0",
    status: "computed",
    evidenceState: SUPPORTED,
    supportingObservationIds: [],
    contradictingObservationIds: [],
    inputFeatureIds: [],
    evidenceRefs: [REF_A],
    gaps: [],
    measurement: {
      value: 1,
      unit: "matched-conditions",
      scaleDescription: "Count of satisfied deterministic preconditions (not a probability).",
    },
    evaluationMode: "deterministic-heuristic",
    interpretation: "One structural precondition matched.",
    assumptions: ["Static artifacts reflect the inspected state."],
    applicabilityConditions: ["Structured manifest available."],
    limitations: ["Heuristic only; never a confirmed finding."],
    computationalMetadata: {
      deterministic: true,
      inputDigest,
      cacheKey: inputDigest,
      durationMs: 1,
      boundedLimitApplied: false,
      llmCallsUsed: 0,
    },
    attribution: DET_ATTR,
    recordedAt: NOW,
    ...overrides,
  };
}

function makeEnvelope(
  resultId: string,
  inputRefs: ReasoningResultEnvelope["inputRefs"],
  overrides: Partial<ReasoningResultEnvelope> = {},
): ReasoningResultEnvelope {
  const inputDigest = digestReasoningPayload({ resultId });
  return {
    kind: "reasoning-result",
    resultId,
    missionId: MISSION,
    runId: RUN,
    domainId: "cve-research-applicability",
    missionFamily: "blue-teaming",
    algorithm: { algorithmId: "test-symbolic-check", version: "0.1.0", category: "symbolic" },
    status: "computed",
    evaluationMode: "deterministic-symbolic",
    inputRefs,
    evidenceRefs: [REF_A],
    evidenceState: SUPPORTED,
    measurement: {
      value: 2,
      unit: "matched-conditions",
      scaleDescription: "Count of satisfied deterministic preconditions (not a probability).",
    },
    uncertainty: QUALITATIVE,
    assumptions: ["Artifacts reflect active target state."],
    applicabilityConditions: ["Structured manifest available."],
    interpretation: "Two structural preconditions matched.",
    limitations: ["Offline static analysis only."],
    computationalMetadata: {
      deterministic: true,
      inputDigest,
      cacheKey: inputDigest,
      durationMs: 0.4,
      boundedLimitApplied: false,
      llmCallsUsed: 0,
    },
    recordedAt: NOW,
    ...overrides,
  };
}

function makeHypothesis(
  hypothesisId: string,
  overrides: Partial<HypothesisRecord> = {},
): HypothesisRecord {
  return {
    kind: "hypothesis",
    hypothesisId,
    missionId: MISSION,
    runId: RUN,
    domainId: "cve-research-applicability",
    questionId: "q-applicable",
    statement: `Hypothesis ${hypothesisId}.`,
    domainLabel: null,
    status: "proposed",
    evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: false }),
    supportingObservationIds: [],
    contradictingObservationIds: [],
    evidenceRefs: [REF_A],
    gaps: [],
    uncertainty: QUALITATIVE,
    attribution: MODEL_ATTR,
    limitations: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeRevision(
  hypothesisId: string,
  revisionNumber: number,
  previousRevisionId: string | null,
  overrides: Partial<AssessmentRevisionRecord> = {},
): AssessmentRevisionRecord {
  return {
    kind: "assessment-revision",
    revisionId: `${hypothesisId}:r${revisionNumber}`,
    missionId: MISSION,
    runId: RUN,
    domainId: "cve-research-applicability",
    domainRevision: "0.2",
    dcsVersion: "0.1",
    questionId: "q-applicable",
    hypothesisId,
    previousRevisionId,
    revisionNumber,
    certainty: "unknown",
    evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: false }),
    uncertainty: QUALITATIVE,
    supportingObservationIds: [],
    contradictingObservationIds: [],
    heuristicEvaluationIds: [],
    evidenceRefs: [REF_A],
    missingPrerequisites: [],
    gaps: [],
    linkedClaimId: null,
    rationale: "No observation bears on the hypothesis yet.",
    limitations: [],
    attribution: MODEL_ATTR,
    recordedAt: NOW,
    ...overrides,
  };
}

function scope(overrides: Partial<ReasoningReferenceScope> = {}): ReasoningReferenceScope {
  return {
    missionId: MISSION,
    currentRunId: RUN,
    permittedHistoricalRunIds: new Set(),
    knownNodes: [EVIDENCE_NODE],
    ...overrides,
  };
}

function codes(records: readonly FoundationalReasoningRecord[], overrides: Partial<ReasoningReferenceScope> = {}): string[] {
  return validateReasoningRecordIntegrity(records, scope(overrides)).issues.map((issue) => issue.code);
}

describe("Cross-record reference integrity (M3.1A.1)", () => {
  test("accepts a valid acyclic derivation across every record kind", () => {
    const A = makeObservation("obs_a");
    const B = makeObservation("obs_b", {
      derivedFrom: [{ nodeKind: "observation", nodeId: A.observationId, relation: "derived-from" }],
    });
    const F = makeFeature("feat_f", [A.observationId, B.observationId]);
    const E = makeEvaluation("heval_e", {
      inputFeatureIds: [F.featureId],
      supportingObservationIds: [A.observationId],
    });
    const R = makeEnvelope("rres_r", [
      { nodeKind: "evidence", nodeId: REF_A.evidenceId, relation: "evaluated-from" },
      { nodeKind: "heuristic-evaluation", nodeId: E.evaluationId, relation: "evaluated-from" },
    ]);
    const H = makeHypothesis("hyp_h", {
      status: "contested",
      evidenceState: CONFLICT,
      supportingObservationIds: [A.observationId],
      contradictingObservationIds: [B.observationId],
    });
    const V1 = makeRevision(H.hypothesisId, 1, null, {
      evidenceState: CONFLICT,
      rationale: "Evidence remains in conflict.",
      supportingObservationIds: [A.observationId],
      contradictingObservationIds: [B.observationId],
      heuristicEvaluationIds: [E.evaluationId],
    });
    const batch = [A, B, F, E, R, H, V1];

    // Every fixture is also structurally valid on its own.
    for (const record of batch) {
      expect(validateFoundationalReasoningRecord(record).valid).toBe(true);
    }

    const result = validateReasoningRecordIntegrity(batch, scope());

    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.cycles).toEqual([]);
    expect(result.newRecords).toHaveLength(batch.length);
    // 1 (A) + 1 (B) + 2 (F) + 2 (E) + 2 (R) + 2 (H) + 4 (V1) resolved references, causal and assertional.
    expect(result.resolvedReferences).toHaveLength(14);
    for (const reference of result.resolvedReferences) {
      expect(reference.to.producingRunId).toBe(RUN);
      expect(reference.causal).toBe(reference.relation !== "supports" && reference.relation !== "contradicts");
    }
    expect(result.historicalReferences).toEqual([]);
  });

  test("rejects dangling references and references of the wrong kind", () => {
    // Unknown target.
    expect(codes([makeFeature("feat_x", ["obs_missing"])])).toEqual(["dangling-reference"]);

    // Existing target but not a permitted kind for the relation.
    const A = makeObservation("obs_a");
    const wrongKind = makeObservation("obs_b", {
      derivedFrom: [{ nodeKind: "feature", nodeId: A.observationId, relation: "derived-from" }],
    });
    expect(codes([A, wrongKind])).toEqual(["invalid-derivation-target-kind"]);

    // Assertional relations are not computation inputs.
    const assertionalInput = makeEnvelope("rres_x", [
      { nodeKind: "observation", nodeId: A.observationId, relation: "supports" },
    ]);
    expect(codes([A, assertionalInput])).toEqual(["invalid-derivation-relation"]);
  });

  test("keeps missions isolated at every layer", () => {
    const A = makeObservation("obs_a");
    const persistedA: ReasoningNodeIndexEntry = { ...toReasoningNodeIndexEntry(A), missionId: "mission-2" };
    const derived = makeObservation("obs_b", {
      derivedFrom: [{ nodeKind: "observation", nodeId: A.observationId, relation: "derived-from" }],
    });

    // A caller that supplies another mission's nodes is told so, and the reference is refused.
    const foreignKnown = validateReasoningRecordIntegrity([derived], scope({ knownNodes: [EVIDENCE_NODE, persistedA] }));
    expect(foreignKnown.valid).toBe(false);
    expect(foreignKnown.issues.map((issue) => issue.code)).toEqual([
      "known-node-outside-mission",
      "cross-mission-reference",
    ]);

    // Without foreign nodes nothing is resolvable across the mission boundary.
    expect(codes([derived])).toEqual(["dangling-reference"]);

    // A record of another mission is never admitted.
    expect(codes([makeObservation("obs_c", { missionId: "mission-2" })])).toEqual(["mission-scope-mismatch"]);
  });

  test("resolves permitted historical runs along the terminal ancestor chain only", () => {
    type LineageRun = Pick<RunRecord, "runId" | "missionId" | "parentRunId" | "state">;
    function lineage(runs: Record<string, { parent: string | null; state: RunState; mission?: string }>) {
      const table: Record<string, LineageRun> = Object.fromEntries(
        Object.entries(runs).map(([runId, value]) => [
          runId,
          { runId, missionId: value.mission ?? MISSION, parentRunId: value.parent, state: value.state },
        ]),
      );
      return (runId: string) => table[runId] ?? null;
    }

    // run-1 <- run-2 <- run-3 <- current.
    const complete = resolvePermittedHistoricalRuns({
      currentRun: { missionId: MISSION, parentRunId: "run-3" },
      lookupRun: lineage({
        "run-1": { parent: null, state: "completed" },
        "run-2": { parent: "run-1", state: "completed" },
        "run-3": { parent: "run-2", state: "partial" },
      }),
    });
    expect([...complete.permittedRunIds]).toEqual(["run-3", "run-2", "run-1"]);
    expect(complete.truncated).toBe(false);
    expect(complete.blockedAt).toBeNull();

    // A still-running ancestor (and everything above it) is not history yet.
    const nonTerminal = resolvePermittedHistoricalRuns({
      currentRun: { missionId: MISSION, parentRunId: "run-3" },
      lookupRun: lineage({
        "run-1": { parent: null, state: "completed" },
        "run-2": { parent: "run-1", state: "running" },
        "run-3": { parent: "run-2", state: "completed" },
      }),
    });
    expect([...nonTerminal.permittedRunIds]).toEqual(["run-3"]);
    expect(nonTerminal.blockedAt).toBe("run-2");

    // A missing or foreign ancestor stops the chain as well.
    const missing = resolvePermittedHistoricalRuns({
      currentRun: { missionId: MISSION, parentRunId: "run-gone" },
      lookupRun: () => null,
    });
    expect([...missing.permittedRunIds]).toEqual([]);
    expect(missing.blockedAt).toBe("run-gone");

    const foreign = resolvePermittedHistoricalRuns({
      currentRun: { missionId: MISSION, parentRunId: "run-x" },
      lookupRun: lineage({ "run-x": { parent: null, state: "completed", mission: "mission-2" } }),
    });
    expect([...foreign.permittedRunIds]).toEqual([]);
    expect(foreign.blockedAt).toBe("run-x");

    // The lineage is bounded: deeper ancestors are not permitted once the limit is hit.
    const deep = resolvePermittedHistoricalRuns({
      currentRun: { missionId: MISSION, parentRunId: "run-5" },
      lookupRun: lineage({
        "run-1": { parent: null, state: "completed" },
        "run-2": { parent: "run-1", state: "completed" },
        "run-3": { parent: "run-2", state: "completed" },
        "run-4": { parent: "run-3", state: "completed" },
        "run-5": { parent: "run-4", state: "completed" },
      }),
      maxDepth: 3,
    });
    expect([...deep.permittedRunIds]).toEqual(["run-5", "run-4", "run-3"]);
    expect(deep.truncated).toBe(true);
    expect(MAX_RUN_LINEAGE_DEPTH).toBeGreaterThan(3);
  });

  test("authorizes cross-run references only to permitted ancestor runs and keeps their attribution", () => {
    const historical = makeObservation("obs_hist", { runId: "run-0" });
    const persisted: ReasoningNodeIndexEntry = toReasoningNodeIndexEntry(historical);
    const current = makeObservation("obs_now", {
      derivedFrom: [{ nodeKind: "observation", nodeId: "obs_hist", relation: "derived-from" }],
    });

    // The ancestor run is permitted: the reference is authorized and reported as historical.
    const permitted = validateReasoningRecordIntegrity(
      [current],
      scope({ knownNodes: [EVIDENCE_NODE, persisted], permittedHistoricalRunIds: new Set(["run-0"]) }),
    );
    expect(permitted.valid).toBe(true);
    expect(permitted.historicalReferences).toHaveLength(1);
    expect(permitted.historicalReferences[0]?.to).toEqual({
      nodeKind: "observation",
      nodeId: "obs_hist",
      producingRunId: "run-0",
    });
    expect(permitted.historicalReferences[0]?.from).toEqual({ kind: "observation", id: "obs_now" });
    expect(permitted.historicalReferences[0]?.relation).toBe("derived-from");

    // Without lineage permission the same reference is unauthorized.
    expect(codes([current], { knownNodes: [EVIDENCE_NODE, persisted] })).toEqual([
      "unauthorized-cross-run-reference",
    ]);

    // A historical record is referenced, never re-recorded by the current run.
    const reRecorded = makeObservation("obs_hist", { runId: "run-0", recordedAt: "2026-12-15T00:00:00.000Z" });
    expect(codes([reRecorded], { knownNodes: [EVIDENCE_NODE, persisted] })).toEqual(["producing-run-mismatch"]);
  });

  test("detects multi-hop derivation cycles inside a batch", () => {
    // A derives from B, B from C, C from A.
    const A = makeObservation("obs_a", { derivedFrom: [{ nodeKind: "observation", nodeId: "obs_b", relation: "derived-from" }] });
    const B = makeObservation("obs_b", { derivedFrom: [{ nodeKind: "observation", nodeId: "obs_c", relation: "derived-from" }] });
    const C = makeObservation("obs_c", { derivedFrom: [{ nodeKind: "observation", nodeId: "obs_a", relation: "derived-from" }] });

    const cycle = validateReasoningRecordIntegrity([A, B, C], scope());
    expect(cycle.valid).toBe(false);
    expect(cycle.issues.map((issue) => issue.code)).toEqual(["derivation-cycle"]);
    expect(cycle.cycles).toHaveLength(1);
    expect(cycle.cycles[0]?.path).toEqual([
      "observation:obs_a",
      "observation:obs_b",
      "observation:obs_c",
      "observation:obs_a",
    ]);

    // A cycle hidden behind an acyclic tail is still found.
    const tail = makeObservation("obs_tail", { derivedFrom: [{ nodeKind: "observation", nodeId: "obs_c", relation: "derived-from" }] });
    const hidden = validateReasoningRecordIntegrity([tail, A, B, C], scope());
    expect(hidden.valid).toBe(false);
    expect(hidden.cycles).toHaveLength(1);

    // A two-node cycle across record kinds: a result computed from an observation that is itself derived from it.
    const closed = makeObservation("obs_p", {
      derivedFrom: [{ nodeKind: "reasoning-result", nodeId: "rres_r", relation: "derived-from" }],
    });
    const crossKind = validateReasoningRecordIntegrity(
      [
        closed,
        makeEnvelope("rres_r", [{ nodeKind: "observation", nodeId: "obs_p", relation: "evaluated-from" }]),
      ],
      scope(),
    );
    expect(crossKind.valid).toBe(false);
    expect(crossKind.cycles[0]?.path).toEqual([
      "observation:obs_p",
      "reasoning-result:rres_r",
      "observation:obs_p",
    ]);

    // The same shape without the closing edge is acyclic.
    const open = makeObservation("obs_q");
    const acyclic = validateReasoningRecordIntegrity(
      [open, makeEnvelope("rres_r", [{ nodeKind: "observation", nodeId: "obs_q", relation: "evaluated-from" }])],
      scope(),
    );
    expect(acyclic.valid).toBe(true);
    expect(acyclic.cycles).toEqual([]);
  });

  test("does not treat assertional relationships as derivation cycles", () => {
    // An evaluation computed first, an observation derived from it, and the evaluation citing that
    // observation as support: a loop in the general relationship graph, but a well-defined derivation order.
    const A = makeObservation("obs_a", {
      derivedFrom: [{ nodeKind: "heuristic-evaluation", nodeId: "heval_e", relation: "derived-from" }],
    });
    const evaluation = makeEvaluation("heval_e", { supportingObservationIds: [A.observationId] });
    const mutual = validateReasoningRecordIntegrity([evaluation, A], scope());
    expect(mutual.valid).toBe(true);
    expect(mutual.cycles).toEqual([]);
    expect(mutual.resolvedReferences).toHaveLength(2);
    expect(mutual.resolvedReferences.map((reference) => reference.causal)).toEqual([false, true]);
    expect(mutual.resolvedReferences[0]?.relation).toBe("supports");
    expect(mutual.resolvedReferences[1]?.relation).toBe("derived-from");

    // Relationship edges are kind-typed: a hypothesis id is not an observation id.
    const H1 = makeHypothesis("hyp_1", { supportingObservationIds: ["hyp_2" as never] });
    expect(codes([H1, makeHypothesis("hyp_2")])).toEqual(["dangling-reference"]);
  });

  test("fails closed when the bounded traversal budget is exceeded", () => {
    const chain: ObservationRecord[] = [];
    for (let index = 0; index < 6; index += 1) {
      const previous = chain[index - 1];
      chain.push(
        previous === undefined
          ? makeObservation("obs_0")
          : makeObservation(`obs_${index}`, {
              derivedFrom: [{ nodeKind: "observation", nodeId: previous.observationId, relation: "derived-from" }],
            }),
      );
    }

    // Acyclic, and well inside the default budget.
    expect(validateReasoningRecordIntegrity(chain, scope()).valid).toBe(true);
    expect(DEFAULT_REASONING_INTEGRITY_LIMITS.maxTraversalNodes).toBeGreaterThan(chain.length);

    // The same batch is refused, not accepted, when it cannot be fully traversed.
    const exhausted = validateReasoningRecordIntegrity(chain, scope(), { maxTraversalNodes: 3 });
    expect(exhausted.valid).toBe(false);
    expect(exhausted.issues.map((issue) => issue.code)).toEqual(["derivation-traversal-limit-exceeded"]);
  });

  test("keeps assessment revisions append-only, linear and single-hypothesis", () => {
    const H = makeHypothesis("hyp_h");
    const V1 = makeRevision(H.hypothesisId, 1, null);
    const V2 = makeRevision(H.hypothesisId, 2, V1.revisionId);
    const V3 = makeRevision(H.hypothesisId, 3, V2.revisionId);

    const chained = validateReasoningRecordIntegrity([H, V1, V2, V3], scope());
    expect(chained.valid).toBe(true);
    expect(chained.cycles).toEqual([]);

    // Skipping a revision.
    expect(codes([H, V1, makeRevision(H.hypothesisId, 3, V1.revisionId)])).toEqual([
      "revision-chain-number-mismatch",
    ]);

    // Chaining onto a revision of another hypothesis.
    const H_OTHER = makeHypothesis("hyp_other");
    const other = makeRevision(H_OTHER.hypothesisId, 1, null);
    const crossHypothesis = makeRevision(H.hypothesisId, 2, other.revisionId);
    expect(codes([H, H_OTHER, other, crossHypothesis])).toEqual(["revision-chain-hypothesis-mismatch"]);

    // Two revisions claiming the same number.
    expect(codes([H, V1, makeRevision(H.hypothesisId, 1, null, { revisionId: "dup" })])).toEqual([
      "duplicate-revision-number",
    ]);

    // A revision that does not follow the persisted head of its chain.
    const persistedH: ReasoningNodeIndexEntry = toReasoningNodeIndexEntry(H);
    const persistedV1: ReasoningNodeIndexEntry = toReasoningNodeIndexEntry(V1);
    const known = [EVIDENCE_NODE, persistedH, persistedV1];
    const stale = makeRevision(H.hypothesisId, 1, null, { revisionId: "stale" });
    expect(codes([stale], { knownNodes: known })).toEqual(["revision-number-not-monotonic"]);

    // The persisted head is a valid predecessor for the next revision.
    const next = makeRevision(H.hypothesisId, 2, V1.revisionId);
    expect(validateReasoningRecordIntegrity([next], scope({ knownNodes: known })).valid).toBe(true);
  });

  test("treats persisted records as immutable and identical re-derivation as idempotent", () => {
    const A = makeObservation("obs_a");
    const persisted: ReasoningNodeIndexEntry = toReasoningNodeIndexEntry(A);

    // Only the recording timestamp differs: same semantic content, nothing new to write.
    const rederived = makeObservation("obs_a", { recordedAt: "2026-12-15T00:00:00.000Z" });
    const idempotent = validateReasoningRecordIntegrity([rederived], scope({ knownNodes: [EVIDENCE_NODE, persisted] }));
    expect(idempotent.valid).toBe(true);
    expect(idempotent.newRecords).toEqual([]);

    // Different content under the same id is a conflict, in the store or inside one batch.
    const changed = makeObservation("obs_a", { statement: "Silently rewritten." });
    expect(codes([changed], { knownNodes: [EVIDENCE_NODE, persisted] })).toEqual(["reasoning-record-conflict"]);
    expect(codes([A, changed])).toEqual(["reasoning-record-conflict"]);

    // One node id cannot be shared by two kinds.
    const kindClash = makeFeature("obs_a", []);
    expect(codes([A, kindClash])).toEqual(["node-kind-conflict"]);
    expect(RECORD_KIND_TO_NODE_KIND["normalized-feature"]).toBe("feature");

    // Non-foundational records (definitions, dependency metadata) are out of scope here.
    expect(codes([{ kind: "heuristic-definition" } as unknown as FoundationalReasoningRecord])).toEqual([
      "unsupported-record-kind",
    ]);

    // Evidence must be linked to the current run before it can be derived from.
    const unlinked: EvidenceNodeIndexEntry = { ...EVIDENCE_NODE, linkedToCurrentRun: false };
    expect(codes([A], { knownNodes: [unlinked] })).toEqual(["evidence-not-linked-to-run"]);
  });

  test("keeps computation status unambiguous: cancelled is a status, never an evidence state", () => {
    expect(COMPUTATION_STATUSES).toContain("cancelled");
    expect(isMandatoryBlockingStatus("cancelled")).toBe(false);

    // Only outcomes determined by the inputs alone may be cached.
    for (const status of ["computed", "missing-observations", "insufficient-evidence", "inapplicable", "invalid-input"] as const) {
      expect(isInputDeterminedStatus(status)).toBe(true);
    }
    for (const status of ["cancelled", "unavailable-model", "optional-subsystem-failed", "policy-violation", "integrity-violation"] as const) {
      expect(isInputDeterminedStatus(status)).toBe(false);
    }

    const inputRefs: ReasoningResultEnvelope["inputRefs"] = [
      { nodeKind: "evidence", nodeId: REF_A.evidenceId, relation: "evaluated-from" },
    ];
    const base = makeEnvelope("rres_r", inputRefs);
    expect("cancelled" in base.computationalMetadata).toBe(false);

    const cancelled: ReasoningResultEnvelope = {
      ...base,
      status: "cancelled",
      evidenceState: null,
      measurement: null,
      uncertainty: createUnavailableUncertainty({ reasonCode: "cancelled", reason: "Aborted before completion." }),
      computationalMetadata: { ...base.computationalMetadata, cacheKey: null },
    };
    expect(validateFoundationalReasoningRecord(cancelled).valid).toBe(true);

    // A cancelled computation must not become negative evidence, a result, a cache entry or a mathematical result.
    const asEvidence = validateFoundationalReasoningRecord({
      ...cancelled,
      evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: true }),
    });
    expect(asEvidence.issues.map((issue) => issue.code)).toContain("error-collapsed-into-evidence-state");

    const withResult = validateFoundationalReasoningRecord({ ...cancelled, measurement: base.measurement });
    expect(withResult.issues.map((issue) => issue.code)).toContain("measurement-present-on-uncomputed");

    const cacheable = validateFoundationalReasoningRecord({
      ...cancelled,
      computationalMetadata: { ...base.computationalMetadata, cacheKey: base.computationalMetadata.cacheKey },
    });
    expect(cacheable.issues.map((issue) => issue.code)).toContain("cache-key-on-nondeterministic-outcome");

    const withMath = validateFoundationalReasoningRecord({
      ...cancelled,
      mathematical: { result: { value: 0 }, normalization: [], method: "none" },
    });
    expect(withMath.issues.map((issue) => issue.code)).toContain("mathematical-detail-on-uncomputed");
  });
});
