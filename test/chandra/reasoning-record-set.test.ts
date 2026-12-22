/**
 * CHANDRA reasoning record-set boundary (M3.1A.1): mission scope, declared
 * model origin and attribution anti-spoofing, cross-record integrity, evidence
 * locator resolution, ancestor-run (historical) reference authorization and
 * audit. Every rejection returns no trusted records (fail closed).
 */

import { describe, expect, test } from "bun:test";
import {
  ChandraSupervisor,
  M0_DEFAULT_ALLOWED_CAPABILITIES,
  M0_DEFAULT_LIMITS,
  createDefaultM0Policy,
} from "../../src/chandra/index.ts";
import {
  MAX_RUN_LINEAGE_DEPTH,
  createEvidenceState,
  createQualitativeUncertainty,
  digestReasoningPayload,
  evidenceReferenceFromRecord,
  hashCanonicalValue,
  sha256Digest,
  toReasoningNodeIndexEntry,
  type AssessmentRevisionRecord,
  type DeterministicObservationAttribution,
  type EvidenceNodeIndexEntry,
  type EvidenceRecord,
  type ExpectedModelObservationAttribution,
  type FoundationalReasoningRecord,
  type HeuristicEvaluationResult,
  type HypothesisRecord,
  type ModelObservationAttribution,
  type NormalizedFeatureRecord,
  type ObservationRecord,
  type ReasoningNodeIndexEntry,
  type RunRecord,
} from "../../src/contracts/index.ts";

const NOW = "2026-12-14T00:00:00.000Z";
const MISSION = "mission-alpha";
const RUN = "run-alpha-2";
const PARENT = "run-alpha-1";
const JSON_TEXT = '{"component":{"name":"widget","version":"1.4.2"}}';

const supervisor = new ChandraSupervisor(
  createDefaultM0Policy({ missionId: MISSION, allowedFixtureRoots: ["/synthetic"] }),
);

function makeRun(missionId: string, runId: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    runId,
    missionId,
    parentRunId: null,
    state: "running",
    pinned: {
      domainId: "cve-research-applicability",
      domainRevision: "0.2",
      dcsVersion: "0.1",
      questionId: "is-cve-applicable",
      limits: M0_DEFAULT_LIMITS,
      allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
      effectiveSettingsHash: hashCanonicalValue({ limits: M0_DEFAULT_LIMITS }),
    },
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
    ...overrides,
  };
}

function makeEvidence(missionId: string, runId: string, evidenceId: string, rawContent: string): EvidenceRecord {
  return {
    evidenceId,
    missionId,
    runId,
    artifactKind: "component-manifest",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash: sha256Digest(rawContent),
    byteLength: new TextEncoder().encode(rawContent).byteLength,
    rawContent,
    provenance: {
      sourceId: `src-${evidenceId}`,
      sourcePath: `/synthetic/${evidenceId}`,
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: NOW,
      derivationLinks: [],
      relationships: [],
    },
  };
}

function evidenceNode(ev: EvidenceRecord, linkedToCurrentRun = true): EvidenceNodeIndexEntry {
  return {
    nodeKind: "evidence",
    nodeId: ev.evidenceId,
    missionId: ev.missionId,
    producingRunId: ev.runId,
    contentHash: ev.contentHash,
    linkedToCurrentRun,
  };
}

const run = makeRun(MISSION, RUN);
const manifest = makeEvidence(MISSION, RUN, "ev_manifest", JSON_TEXT);
const foreignManifest = makeEvidence("mission-beta", "run-beta-1", "ev_beta", '{"secret":"x"}');
const REF = evidenceReferenceFromRecord(manifest, "/component/version", "manifest");

const EXPECTED: ExpectedModelObservationAttribution = {
  actorKind: "model",
  role: "hal",
  adapterId: "hal-provider:openai-compatible:zai-coding",
  providerKind: "provider",
  modelIdentity: "glm-5.4",
  syntheticMock: false,
};

const DET_ATTR: DeterministicObservationAttribution = {
  sourceKind: "deterministic",
  producerId: "odyssey.contracts.test",
  algorithmId: "manifest-extractor",
  algorithmVersion: "1.0.0",
  inputDigest: manifest.contentHash,
};

const MODEL_ATTR: ModelObservationAttribution = {
  sourceKind: "model-generated",
  actorKind: "model",
  role: "hal",
  adapterId: "hal-provider:openai-compatible:zai-coding",
  providerKind: "provider",
  modelIdentity: "glm-5.4",
  syntheticMock: false,
  runtimeVerified: false,
};

const UNKNOWN = createEvidenceState({ hasSupport: false, hasContradiction: false });
const SUPPORTED = createEvidenceState({ hasSupport: true, hasContradiction: false });
const QUALITATIVE = createQualitativeUncertainty({
  qualitativeLevel: "hypothesis",
  rationale: "No calibrated statistical model is configured.",
  unavailableReason: "Deterministic reasoning only.",
});

function makeObservation(observationId: string, overrides: Partial<ObservationRecord> = {}): ObservationRecord {
  return {
    kind: "observation",
    observationId,
    missionId: MISSION,
    runId: RUN,
    domainId: "cve-research-applicability",
    propositionKey: `proposition.${observationId}`,
    statement: `Observation ${observationId}.`,
    basis: "observed",
    observedValue: "1.4.2",
    unit: null,
    evidenceRefs: [REF],
    derivedFrom: [{ nodeKind: "evidence", nodeId: manifest.evidenceId, relation: "derived-from" }],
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
    evidenceRefs: [REF],
    normalizer: { algorithmId: "test-normalizer", version: "1.0.0", category: "normalizer" },
    status: "computed",
    assumptions: ["Static text only."],
    limitations: ["Does not trace runtime control flow."],
    recordedAt: NOW,
  };
}

function makeEvaluation(evaluationId: string, overrides: Partial<HeuristicEvaluationResult> = {}): HeuristicEvaluationResult {
  const inputDigest = digestReasoningPayload({ evaluationId });
  return {
    kind: "heuristic-evaluation",
    evaluationId,
    missionId: MISSION,
    runId: RUN,
    domainId: "cve-research-applicability",
    heuristicId: "range-heuristic",
    heuristicVersion: "1.0.0",
    status: "computed",
    evidenceState: SUPPORTED,
    supportingObservationIds: [],
    contradictingObservationIds: [],
    inputFeatureIds: [],
    evidenceRefs: [REF],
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

function makeHypothesis(hypothesisId: string, overrides: Partial<HypothesisRecord> = {}): HypothesisRecord {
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
    evidenceState: UNKNOWN,
    supportingObservationIds: [],
    contradictingObservationIds: [],
    evidenceRefs: [REF],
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
    evidenceState: UNKNOWN,
    uncertainty: QUALITATIVE,
    supportingObservationIds: [],
    contradictingObservationIds: [],
    heuristicEvaluationIds: [],
    evidenceRefs: [REF],
    missingPrerequisites: [],
    gaps: [],
    linkedClaimId: null,
    rationale: "No observation bears on the hypothesis yet.",
    limitations: [],
    attribution: MODEL_ATTR,
    recordedAt: NOW,
  };
}

/** Observation produced by the model, derived from a deterministic observation. */
function makeModelObservation(observationId: string, derivedFromId: string): ObservationRecord {
  return makeObservation(observationId, {
    basis: "inferred",
    observedValue: null,
    derivedFrom: [{ nodeKind: "observation", nodeId: derivedFromId, relation: "derived-from" }],
    attribution: MODEL_ATTR,
    limitations: ["Model-generated semantic interpretation."],
  });
}

function validate(
  records: readonly FoundationalReasoningRecord[],
  options: Partial<{
    currentRun: RunRecord;
    lookupRun: (runId: string) => RunRecord | null;
    knownNodes: readonly ReasoningNodeIndexEntry[];
    modelOriginatedNodeIds: ReadonlySet<string>;
    scopedEvidence: readonly EvidenceRecord[];
    expectedModelAttribution: ExpectedModelObservationAttribution;
  }> = {},
) {
  const { expectedModelAttribution, ...rest } = options;
  return supervisor.validateReasoningRecordSet({
    records,
    currentRun: run,
    lookupRun: () => null,
    knownNodes: [evidenceNode(manifest)],
    modelOriginatedNodeIds: new Set(),
    scopedEvidence: [manifest],
    locatorSyntax: "json-pointer",
    now: NOW,
    ...rest,
    ...(expectedModelAttribution !== undefined ? { expectedModelAttribution } : {}),
  });
}

describe("CHANDRA reasoning record-set boundary (M3.1A.1)", () => {
  test("accepts a mixed record set, stamps runtime trust only on model-attributed records and audits", () => {
    const A = makeObservation("obs_version");
    const B = makeModelObservation("obs_semantic", A.observationId);
    const F = makeFeature("feat_in_range", [A.observationId]);
    const E = makeEvaluation("heval_range", { inputFeatureIds: [F.featureId], supportingObservationIds: [A.observationId] });
    const H = makeHypothesis("hyp_applicable");
    const R = makeRevision(H.hypothesisId, 1, null);
    const records = [A, B, F, E, H, R];

    const decision = validate(records, {
      modelOriginatedNodeIds: new Set([B.observationId, H.hypothesisId, R.revisionId]),
      expectedModelAttribution: EXPECTED,
    });

    expect(decision.valid).toBe(true);
    expect(decision.code).toBe("reasoning-record-set-valid");
    expect(decision.issues).toHaveLength(0);
    expect(decision.records.map((record) => record.kind)).toEqual([
      "observation",
      "observation",
      "normalized-feature",
      "heuristic-evaluation",
      "hypothesis",
      "assessment-revision",
    ]);
    expect(decision.permittedHistoricalRunIds).toEqual([]);
    expect(decision.historicalReferences).toEqual([]);

    const stamped = decision.records[1];
    if (stamped?.kind === "observation" && stamped.attribution.sourceKind === "model-generated") {
      expect(stamped.attribution.runtimeVerified).toBe(true);
    } else {
      throw new Error("expected a model-generated observation at index 1");
    }
    for (const index of [4, 5]) {
      const record = decision.records[index];
      if (
        record !== undefined &&
        (record.kind === "hypothesis" || record.kind === "assessment-revision") &&
        record.attribution.sourceKind === "model-generated"
      ) {
        expect(record.attribution.runtimeVerified).toBe(true);
      } else {
        throw new Error(`expected a model-attributed record at index ${index}`);
      }
    }
    const deterministic = decision.records[0];
    if (deterministic?.kind !== "observation" || deterministic.attribution.sourceKind !== "deterministic") {
      throw new Error("expected a deterministic observation at index 0");
    }
    expect(deterministic.attribution).toEqual(DET_ATTR);

    expect(decision.audit.missionId).toBe(MISSION);
    expect(decision.audit.runId).toBe(RUN);
    expect(decision.audit.category).toBe("validation");
    expect(decision.audit.action).toBe("reasoning.validate-record-set");
    expect(decision.audit.decision).toBe("allow");
    expect(decision.audit.metadata.recordCount).toBe(6);
    expect(decision.audit.metadata.historicalReferenceCount).toBe(0);
  });

  test("leaves model-attributed records unverified when no trusted identity is supplied", () => {
    const H = makeHypothesis("hyp_unverified");
    const decision = validate([H]);
    expect(decision.valid).toBe(true);
    const record = decision.records[0];
    if (record?.kind === "hypothesis" && record.attribution.sourceKind === "model-generated") {
      expect(record.attribution.runtimeVerified).toBe(false);
    } else {
      throw new Error("expected the model-attributed hypothesis record");
    }
  });

  test("requires a trusted identity for records declared model-originated", () => {
    const A = makeObservation("obs_version");
    const B = makeModelObservation("obs_semantic", A.observationId);
    const decision = validate([A, B], { modelOriginatedNodeIds: new Set([B.observationId]) });
    expect(decision.valid).toBe(false);
    expect(decision.code).toBe("missing-trusted-model-identity");
    expect(decision.records).toEqual([]);
    expect(decision.audit.decision).toBe("deny");
  });

  test("rejects attribution spoofing by records declared model-originated", () => {
    const A = makeObservation("obs_version");

    // Model output claiming a deterministic measurement.
    const spoofedSource = validate([A, makeObservation("obs_semantic", { attribution: DET_ATTR })], {
      modelOriginatedNodeIds: new Set(["obs_semantic"]),
      expectedModelAttribution: EXPECTED,
    });
    expect(spoofedSource.valid).toBe(false);
    expect(spoofedSource.code).toBe("attribution-source-spoofing");
    expect(spoofedSource.records).toEqual([]);

    // Model output claiming an operator source is equally rejected.
    const spoofedOperator = validate(
      [
        makeObservation("obs_operator_claim", {
          attribution: {
            sourceKind: "operator",
            operatorId: "analyst-1",
            suppliedAt: NOW,
            verificationStatus: "unverified-operator-input",
          },
        }),
      ],
      {
        modelOriginatedNodeIds: new Set(["obs_operator_claim"]),
        expectedModelAttribution: EXPECTED,
      },
    );
    expect(spoofedOperator.valid).toBe(false);
    expect(spoofedOperator.code).toBe("attribution-source-spoofing");

    // Model output claiming another adapter or model identity.
    const spoofedIdentity = validate(
      [makeHypothesis("hyp_spoof", { attribution: { ...MODEL_ATTR, modelIdentity: "spoofed-model" } })],
      {
        modelOriginatedNodeIds: new Set(["hyp_spoof"]),
        expectedModelAttribution: EXPECTED,
      },
    );
    expect(spoofedIdentity.valid).toBe(false);
    expect(spoofedIdentity.code).toBe("attribution-identity-mismatch");

    // Model output dressed up as a deterministic-only record kind.
    const spoofedKind = validate([A, makeFeature("feat_forged", [A.observationId])], {
      modelOriginatedNodeIds: new Set(["feat_forged"]),
      expectedModelAttribution: EXPECTED,
    });
    expect(spoofedKind.valid).toBe(false);
    expect(spoofedKind.code).toBe("attribution-source-spoofing");

    // A pre-stamped trust flag without a trusted identity to verify it against.
    const selfStamped = validate([makeHypothesis("hyp_stamped", { attribution: { ...MODEL_ATTR, runtimeVerified: true } })]);
    expect(selfStamped.valid).toBe(false);
    expect(selfStamped.code).toBe("self-asserted-runtime-verification");

    // Stale origin bookkeeping: the declared record is not in the set.
    const stale = validate([A], {
      modelOriginatedNodeIds: new Set(["obs_nonexistent"]),
      expectedModelAttribution: EXPECTED,
    });
    expect(stale.valid).toBe(false);
    expect(stale.code).toBe("unknown-model-originated-record");
  });

  test("enforces the mission boundary before inspecting any record", () => {
    const foreign = makeObservation("obs_foreign", { missionId: "mission-beta" });
    const foreignRecord = validate([makeObservation("obs_version"), foreign]);
    expect(foreignRecord.valid).toBe(false);
    expect(foreignRecord.code).toBe("mission-scope-mismatch");
    expect(foreignRecord.issues.every((issue) => issue.code === "mission-scope-mismatch")).toBe(true);
    expect(foreignRecord.issues).toHaveLength(1);
    expect(foreignRecord.records).toEqual([]);
    expect(foreignRecord.permittedHistoricalRunIds).toEqual([]);
    expect(foreignRecord.audit.decision).toBe("deny");

    const foreignRun = validate([makeObservation("obs_version")], {
      currentRun: makeRun("mission-beta", "run-beta-9"),
    });
    expect(foreignRun.valid).toBe(false);
    expect(foreignRun.code).toBe("mission-scope-mismatch");
    expect(foreignRun.audit.runId).toBeNull();
  });

  test("rejects dangling references, derivation cycles and re-recorded historical records", () => {
    const dangling = validate([
      makeObservation("obs_dangling", {
        derivedFrom: [{ nodeKind: "observation", nodeId: "obs_missing", relation: "derived-from" }],
      }),
    ]);
    expect(dangling.valid).toBe(false);
    expect(dangling.code).toBe("dangling-reference");
    expect(dangling.records).toEqual([]);
    expect(dangling.audit.decision).toBe("deny");
    expect(dangling.audit.metadata.issueCount).toBe(1);

    const cycle = validate([
      makeObservation("obs_x", {
        derivedFrom: [{ nodeKind: "observation", nodeId: "obs_y", relation: "derived-from" }],
      }),
      makeObservation("obs_y", {
        derivedFrom: [{ nodeKind: "observation", nodeId: "obs_x", relation: "derived-from" }],
      }),
    ]);
    expect(cycle.valid).toBe(false);
    expect(cycle.code).toBe("derivation-cycle");

    const reRecorded = validate([makeObservation("obs_parent_rec", { runId: PARENT })]);
    expect(reRecorded.valid).toBe(false);
    expect(reRecorded.code).toBe("producing-run-mismatch");
  });

  test("resolves evidence locators and rejects tampered or foreign evidence", () => {
    const unresolved = validate([
      makeObservation("obs_locator", { evidenceRefs: [{ ...REF, locator: "/component/missing" }] }),
    ]);
    expect(unresolved.valid).toBe(false);
    expect(unresolved.code).toBe("invalid-citation-locator");
    expect(unresolved.issues[0]?.message.startsWith(
      'observation "obs_locator" reference "ev_manifest" locator "/component/missing": ',
    )).toBe(true);

    const tampered = validate([makeObservation("obs_hash", { evidenceRefs: [{ ...REF, contentHash: sha256Digest("tampered") }] })]);
    expect(tampered.valid).toBe(false);
    expect(tampered.code).toBe("evidence-hash-mismatch");

    const foreign = validate([makeObservation("obs_foreign_ev", { evidenceRefs: [evidenceReferenceFromRecord(foreignManifest, "/secret")] })], {
      scopedEvidence: [manifest, foreignManifest],
    });
    expect(foreign.valid).toBe(false);
    expect(foreign.code).toBe("cross-mission-evidence-reference");

    // Evidence CHANDRA admitted to this run's scope is linked; a caller entry that
    // denies it contradicts the trusted attribution instead of overriding it (M3.1D).
    const deniedLink = validate([makeObservation("obs_unlinked")], {
      knownNodes: [evidenceNode(manifest, false)],
    });
    expect(deniedLink.valid).toBe(false);
    expect(deniedLink.code).toBe("evidence-attribution-conflict");
  });

  test("admitted scoped evidence is authoritative over caller-declared evidence entries", () => {
    // Agreement is redundant, and scoped evidence resolves even without any caller entry.
    const agree = validate([makeObservation("obs_agree")], { knownNodes: [evidenceNode(manifest)] });
    expect(agree.valid).toBe(true);
    const derived = validate([makeObservation("obs_derived")], { knownNodes: [] });
    expect(derived.valid).toBe(true);
    expect(derived.code).toBe("reasoning-record-set-valid");

    const forgedHash = validate([makeObservation("obs_forged_hash")], {
      knownNodes: [{ ...evidenceNode(manifest), contentHash: sha256Digest("forged") }],
    });
    expect(forgedHash.valid).toBe(false);
    expect(forgedHash.code).toBe("evidence-attribution-conflict");
    expect(forgedHash.records).toEqual([]);
    expect(forgedHash.audit.decision).toBe("deny");
    expect(forgedHash.issues[0]?.message).toContain('"ev_manifest"');

    const forgedRun = validate([makeObservation("obs_forged_run")], {
      knownNodes: [{ ...evidenceNode(manifest), producingRunId: PARENT }],
    });
    expect(forgedRun.valid).toBe(false);
    expect(forgedRun.code).toBe("evidence-attribution-conflict");

    // A caller entry cannot admit evidence that is outside the run's evidence scope.
    const other = makeEvidence(MISSION, RUN, "ev_other", '{"other":1}');
    const otherRef = evidenceReferenceFromRecord(other, "/other");
    const citesOther = {
      evidenceRefs: [otherRef],
      derivedFrom: [{ nodeKind: "evidence" as const, nodeId: other.evidenceId, relation: "derived-from" as const }],
    };
    const bypass = validate([makeObservation("obs_bypass", citesOther)], { knownNodes: [evidenceNode(other, true)] });
    expect(bypass.valid).toBe(false);
    expect(bypass.records).toEqual([]);
    expect(bypass.issues.map((issue) => issue.code)).toContain("evidence-not-in-scope");

    // Evidence outside the scope that the caller declares unlinked keeps its diagnostic.
    const unlinked = validate([makeObservation("obs_unlinked", citesOther)], { knownNodes: [evidenceNode(other, false)] });
    expect(unlinked.valid).toBe(false);
    expect(unlinked.issues.map((issue) => issue.code)).toContain("evidence-not-linked-to-run");
  });

  test("authorizes references to ancestor-run records and reports them as historical", () => {
    const parent = makeRun(MISSION, PARENT, { state: "completed", completedAt: NOW });
    const childRun = makeRun(MISSION, RUN, { parentRunId: PARENT });
    // Evidence first produced by the ancestor keeps that producing run when the child run
    // admits it; the caller's index and the scoped evidence agree.
    const parentEvidence = makeEvidence(MISSION, PARENT, "ev_manifest", JSON_TEXT);
    const parentObservation = makeObservation("obs_parent", { runId: PARENT });
    const knownNodes: ReasoningNodeIndexEntry[] = [
      evidenceNode(parentEvidence),
      toReasoningNodeIndexEntry(parentObservation),
    ];
    const child = makeObservation("obs_child", {
      derivedFrom: [{ nodeKind: "observation", nodeId: parentObservation.observationId, relation: "derived-from" }],
    });
    const scoped = { scopedEvidence: [parentEvidence] };

    const decision = validate([child], {
      currentRun: childRun,
      lookupRun: (runId) => (runId === PARENT ? parent : null),
      knownNodes,
      ...scoped,
    });
    expect(decision.valid).toBe(true);
    expect(decision.permittedHistoricalRunIds).toEqual([PARENT]);
    expect(decision.historicalReferences).toHaveLength(1);
    expect(decision.historicalReferences[0]?.to).toEqual({
      nodeKind: "observation",
      nodeId: "obs_parent",
      producingRunId: PARENT,
    });
    expect(decision.historicalReferences[0]?.from).toEqual({ kind: "observation", id: "obs_child" });
    expect(decision.audit.metadata.historicalReferenceCount).toBe(1);
    expect(decision.audit.metadata.permittedHistoricalRunCount).toBe(1);

    // The same reference is rejected when the ancestor is not a permitted terminal same-mission run.
    const nonTerminal = validate([child], {
      currentRun: childRun,
      lookupRun: (runId) => (runId === PARENT ? makeRun(MISSION, PARENT, { state: "suspended" }) : null),
      knownNodes,
      ...scoped,
    });
    expect(nonTerminal.valid).toBe(false);
    expect(nonTerminal.code).toBe("unauthorized-cross-run-reference");
    expect(nonTerminal.historicalReferences).toEqual([]);

    const missingAncestor = validate([child], {
      currentRun: childRun,
      lookupRun: () => null,
      knownNodes,
      ...scoped,
    });
    expect(missingAncestor.valid).toBe(false);
    expect(missingAncestor.code).toBe("unauthorized-cross-run-reference");

    const foreignAncestor = validate([child], {
      currentRun: childRun,
      lookupRun: (runId) => (runId === PARENT ? makeRun("mission-beta", PARENT, { state: "completed" }) : null),
      knownNodes,
      ...scoped,
    });
    expect(foreignAncestor.valid).toBe(false);
    expect(foreignAncestor.code).toBe("unauthorized-cross-run-reference");

    // A sibling run's record is never permitted, terminal or not.
    const siblingRun = makeRun(MISSION, "run-sibling", { state: "completed" });
    const sibling = validate([child], {
      currentRun: makeRun(MISSION, RUN),
      lookupRun: (runId) => (runId === siblingRun.runId ? siblingRun : null),
      knownNodes: [toReasoningNodeIndexEntry(parentObservation)],
    });
    expect(sibling.valid).toBe(false);
    expect(sibling.code).toBe("unauthorized-cross-run-reference");
  });

  test("walks the whole ancestor chain but fails closed when it is too deep", () => {
    const grand = makeRun(MISSION, "run-alpha-0", { state: "completed" });
    const parent = makeRun(MISSION, PARENT, { state: "completed", parentRunId: grand.runId });
    const childRun = makeRun(MISSION, RUN, { parentRunId: PARENT });
    const grandObservation = makeObservation("obs_grand", { runId: grand.runId });
    const deepChild = makeObservation("obs_deep_child", {
      derivedFrom: [{ nodeKind: "observation", nodeId: grandObservation.observationId, relation: "derived-from" }],
    });
    const runs = new Map([
      [PARENT, parent],
      [grand.runId, grand],
    ]);
    const lookupRun = (runId: string) => runs.get(runId) ?? null;

    const decision = validate([deepChild], {
      currentRun: childRun,
      lookupRun,
      knownNodes: [toReasoningNodeIndexEntry(grandObservation)],
    });
    expect(decision.valid).toBe(true);
    expect(decision.permittedHistoricalRunIds).toEqual([PARENT, grand.runId]);
    expect(decision.historicalReferences[0]?.to.producingRunId).toBe(grand.runId);

    // A non-terminal grandparent cuts the chain: the parent stays permitted, the grandparent does not.
    runs.set(grand.runId, makeRun(MISSION, grand.runId, { state: "suspended" }));
    const cut = validate([deepChild], {
      currentRun: childRun,
      lookupRun,
      knownNodes: [toReasoningNodeIndexEntry(grandObservation)],
    });
    expect(cut.valid).toBe(false);
    expect(cut.code).toBe("unauthorized-cross-run-reference");
    expect(cut.permittedHistoricalRunIds).toEqual([PARENT]);

    // Depth limit: a chain longer than the bound is never partially trusted.
    const deep = new Map<string, RunRecord>();
    const depth = MAX_RUN_LINEAGE_DEPTH + 3;
    for (let index = 0; index <= depth; index += 1) {
      deep.set(
        `run-deep-${index}`,
        makeRun(MISSION, `run-deep-${index}`, {
          state: "completed",
          parentRunId: index < depth ? `run-deep-${index + 1}` : null,
        }),
      );
    }
    const truncated = validate([makeObservation("obs_deep_root")], {
      currentRun: makeRun(MISSION, RUN, { parentRunId: "run-deep-0" }),
      lookupRun: (runId) => deep.get(runId) ?? null,
    });
    expect(truncated.valid).toBe(false);
    expect(truncated.code).toBe("historical-lineage-truncated");
    expect(truncated.records).toEqual([]);
    expect(truncated.permittedHistoricalRunIds).toHaveLength(MAX_RUN_LINEAGE_DEPTH);
    expect(truncated.audit.decision).toBe("deny");
  });

  test("keeps the single-observation boundary report format after sharing locator resolution", () => {
    const decision = supervisor.validateReasoningObservation({
      observation: makeObservation("obs_single", { evidenceRefs: [{ ...REF, locator: "/component/missing" }] }),
      run,
      scopedEvidence: [manifest],
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(decision.valid).toBe(false);
    expect(decision.code).toBe("invalid-citation-locator");
    expect(decision.issues[0]?.message.startsWith(
      'Observation reference "ev_manifest" locator "/component/missing": ',
    )).toBe(true);
  });
});
