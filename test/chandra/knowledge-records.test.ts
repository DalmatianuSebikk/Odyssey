/**
 * CHANDRA knowledge record-set boundary (M3.2B): mission scope, structural
 * validation, cross-record integrity, M3.2B availability refusals (no
 * calibrated prediction, no independent verification, operator attribution
 * only), explicit permitted historical runs and audit. Every rejection
 * returns no trusted records (fail closed).
 */

import { describe, expect, test } from "bun:test";
import {
  ChandraSupervisor,
  KNOWLEDGE_AVAILABILITY_RULES,
  M0_DEFAULT_ALLOWED_CAPABILITIES,
  M0_DEFAULT_LIMITS,
  createDefaultM0Policy,
} from "../../src/chandra/index.ts";
import {
  createEvidenceState,
  createQualitativeUncertainty,
  derivePersistentHypothesisId,
  deriveRelationshipId,
  hashCanonicalValue,
  sha256Digest,
  toKnowledgeLedgerIndexEntry,
  toReasoningNodeIndexEntry,
  type AssessmentRevisionRecord,
  type DeterministicObservationAttribution,
  type EvidenceRecord,
  type HypothesisRecord,
  type HypothesisRelationshipRecord,
  type KnowledgeLedgerRecord,
  type ObservationAttribution,
  type PredictionRecord,
  type PredictionTargetRecord,
  type RunRecord,
  type VerifiedOutcomeRecord,
} from "../../src/contracts/index.ts";

const NOW = "2026-12-15T12:00:00.000Z";
const MISSION = "mission-alpha";
const RUN = "run-alpha-2";
const PARENT = "run-alpha-1";
const FAMILY = "red-teaming" as const;
const DOMAIN = "operator-knowledge";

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
      domainId: DOMAIN,
      domainRevision: "m3.2b",
      dcsVersion: "operator-knowledge",
      questionId: "listener-exposure",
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
    artifactKind: "inventory",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash: sha256Digest(rawContent),
    byteLength: new TextEncoder().encode(rawContent).byteLength,
    rawContent,
    provenance: {
      sourceId: `src-${evidenceId}`,
      sourcePath: `/synthetic/${evidenceId}.json`,
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: NOW,
      derivationLinks: [],
      relationships: [],
    },
  };
}

const OPERATOR: ObservationAttribution = {
  sourceKind: "operator",
  operatorId: "operator-a",
  suppliedAt: NOW,
  verificationStatus: "unverified-operator-input",
};

const DETERMINISTIC: DeterministicObservationAttribution = {
  sourceKind: "deterministic",
  producerId: "odyssey.test",
  algorithmId: "test-reader",
  algorithmVersion: "1.0.0",
  inputDigest: sha256Digest("{}"),
};

const EV = makeEvidence(MISSION, RUN, "ev_1", '{"finding":"public-listener"}');

function makeHypothesis(statement: string, runId = PARENT, attribution: ObservationAttribution = OPERATOR): HypothesisRecord {
  return {
    kind: "hypothesis",
    hypothesisId: derivePersistentHypothesisId({ missionId: MISSION, domainId: DOMAIN, questionId: "listener-exposure", statement }),
    missionId: MISSION,
    runId,
    domainId: DOMAIN,
    questionId: "listener-exposure",
    missionFamily: FAMILY,
    statement,
    domainLabel: null,
    status: "proposed",
    evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: false }),
    supportingObservationIds: [],
    contradictingObservationIds: [],
    evidenceRefs: [],
    gaps: [],
    uncertainty: createQualitativeUncertainty({ qualitativeLevel: "hypothesis", rationale: "Proposed.", unavailableReason: "Not assessed." }),
    attribution,
    limitations: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const H1 = makeHypothesis("The service is exposed to the public network.");
const H2 = makeHypothesis("The listener is restricted to an internal interface.");
const KNOWN_NODES = [toReasoningNodeIndexEntry(H1), toReasoningNodeIndexEntry(H2)];

function makeRelationship(relation: HypothesisRelationshipRecord["relation"] = "competing", overrides: Partial<HypothesisRelationshipRecord> = {}): HypothesisRelationshipRecord {
  return {
    kind: "hypothesis-relationship",
    relationshipId: deriveRelationshipId({ missionId: MISSION, fromHypothesisId: H1.hypothesisId, relation, toHypothesisId: H2.hypothesisId }),
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    fromHypothesisId: H1.hypothesisId,
    toHypothesisId: H2.hypothesisId,
    relation,
    rationale: "Both explain the same observation.",
    attribution: OPERATOR,
    recordedAt: NOW,
    ...overrides,
  };
}

function makeTarget(overrides: Partial<PredictionTargetRecord> = {}): PredictionTargetRecord {
  return {
    kind: "prediction-target",
    targetId: "tgt_1",
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: FAMILY,
    questionId: "listener-exposure",
    eventDefinition: "The service listens on a public interface at the next verification.",
    evaluationPopulation: "Single service under mission scope.",
    verificationCriteria: "An inventory artifact shows the public listener binding.",
    temporalConditions: "Verified after the prediction is recorded.",
    hypothesisId: H1.hypothesisId,
    limitations: [],
    attribution: OPERATOR,
    recordedAt: NOW,
    ...overrides,
  };
}

function makePrediction(overrides: Partial<PredictionRecord> = {}): PredictionRecord {
  const modelVersion = { modelId: "operator-judgment", version: "1.0.0", lifecycleState: "candidate", parameterDigest: sha256Digest("p=0.7") } as const;
  return {
    kind: "prediction-record",
    predictionId: "pred_1",
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: FAMILY,
    targetId: "tgt_1",
    hypothesisId: H1.hypothesisId,
    assessmentRevisionId: null,
    calculationMode: "experimental",
    algorithm: { algorithmId: "operator-judgment", version: "1.0.0", category: "other" },
    modelVersion,
    cohort: null,
    uncertainty: {
      mode: "experimental",
      probabilityAvailable: true,
      probability: 0.7,
      calibrated: false,
      modelVersion,
      parameterProvenance: "operator-supplied",
      assumptions: [],
      limitations: ["Uncalibrated operator judgment."],
    },
    assumptions: [],
    evidenceRefs: [{ evidenceId: EV.evidenceId, contentHash: EV.contentHash, locator: "", sourceId: EV.provenance.sourceId, role: "available-at-prediction" }],
    inputRefs: [],
    temporalIntegrity: { mode: "prospective", basis: "No outcome is recorded for this target yet." },
    recordedAt: NOW,
    ...overrides,
  };
}

function makeOutcome(overrides: Partial<VerifiedOutcomeRecord> = {}): VerifiedOutcomeRecord {
  return {
    kind: "verified-outcome",
    outcomeId: "outc_1",
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: FAMILY,
    targetId: "tgt_1",
    outcomeStatus: "verified-positive",
    verificationSource: "operator-verified-artifact",
    verificationKind: "operator-declared",
    verificationMethod: "Read the inventory artifact.",
    verifiedBy: "operator-a",
    observedAt: NOW,
    evidenceRefs: [{ evidenceId: EV.evidenceId, contentHash: EV.contentHash, locator: "", sourceId: EV.provenance.sourceId, role: "verifies-outcome" }],
    notes: "",
    limitations: [],
    correction: null,
    recordedAt: NOW,
    ...overrides,
  };
}

function evaluate(records: readonly KnowledgeLedgerRecord[], options: { knownLedger?: readonly KnowledgeLedgerRecord[]; permitted?: readonly string[]; run?: RunRecord; scopedEvidence?: readonly EvidenceRecord[]; persistedTarget?: boolean } = {}) {
  // The target `tgt_1` is persisted by default so that target-bound records resolve.
  const persisted = options.persistedTarget === false ? [] : [makeTarget()];
  return supervisor.validateKnowledgeRecordSet({
    records,
    currentRun: options.run ?? makeRun(MISSION, RUN),
    permittedHistoricalRunIds: new Set(options.permitted ?? [PARENT]),
    knownNodes: KNOWN_NODES,
    knownLedger: [...persisted, ...(options.knownLedger ?? [])].map(toKnowledgeLedgerIndexEntry),
    scopedEvidence: options.scopedEvidence ?? [EV],
    locatorSyntax: "json-pointer",
    now: NOW,
  });
}

describe("CHANDRA knowledge record-set boundary (M3.2B)", () => {
  test("accepts a valid relationship, target and experimental prediction and audits the decision", () => {
    const records = [makeRelationship(), makeTarget(), makePrediction()];
    const decision = evaluate(records, { persistedTarget: false });
    expect(decision.valid).toBe(true);
    expect(decision.code).toBe("knowledge-record-set-valid");
    expect(decision.records).toEqual(records);
    expect(decision.alreadyRecorded).toEqual([]);
    // Both hypotheses were produced by the earlier terminal run: historical references, explicitly permitted.
    expect(decision.historicalReferences.map((reference) => [reference.toKind, reference.toId, reference.toProducingRunId])).toEqual([
      ["hypothesis", H1.hypothesisId, PARENT],
      ["hypothesis", H2.hypothesisId, PARENT],
      ["hypothesis", H1.hypothesisId, PARENT],
      ["hypothesis", H1.hypothesisId, PARENT],
    ]);
    expect(decision.audit.missionId).toBe(MISSION);
    expect(decision.audit.runId).toBe(RUN);
    expect(decision.audit.category).toBe("validation");
    expect(decision.audit.action).toBe("knowledge.validate-record-set");
    expect(decision.audit.decision).toBe("allow");
    expect(decision.audit.metadata.recordCount).toBe(3);
    expect(decision.audit.metadata.newRecordCount).toBe(3);
    expect(decision.audit.metadata.alreadyRecordedCount).toBe(0);
    expect(decision.audit.metadata.permittedHistoricalRunCount).toBe(1);
    expect(decision.audit.metadata.historicalReferenceCount).toBe(4);
  });

  test("fails closed outside the mission: no records, deny audit without a run", () => {
    const decision = evaluate([makeRelationship()], { run: makeRun("mission-beta", RUN) });
    expect(decision.valid).toBe(false);
    expect(decision.code).toBe("mission-scope-mismatch");
    expect(decision.records).toEqual([]);
    expect(decision.audit.decision).toBe("deny");
    expect(decision.audit.action).toBe("knowledge.validate-record-set");
    expect(decision.audit.runId).toBeNull();
    expect(decision.audit.metadata.issueCount).toBe(1);
  });

  test("refuses to mark a prediction calibrated or an outcome independently verified before those capabilities exist", () => {
    expect(KNOWLEDGE_AVAILABILITY_RULES.length).toBeGreaterThan(0);
    expect(KNOWLEDGE_AVAILABILITY_RULES.map((rule) => rule.code)).toEqual(["knowledge-attribution-not-operator", "calibrated-prediction-not-available", "independent-verification-unavailable"]);

    const evaluatedModel = { modelId: "evaluated-model", version: "1.0.0", lifecycleState: "candidate", parameterDigest: sha256Digest("m") } as const;
    const evaluatedCohort = { missionFamily: FAMILY, domainId: DOMAIN, cohortId: "c1", datasetVersion: "d1" } as const;
    const calibrated = evaluate([
      makePrediction({
        calculationMode: "empirically-evaluated",
        modelVersion: evaluatedModel,
        cohort: evaluatedCohort,
        uncertainty: {
          mode: "empirically-evaluated",
          probabilityAvailable: true,
          probability: 0.7,
          calibrated: true,
          modelVersion: evaluatedModel,
          cohort: evaluatedCohort,
          calibrationReportId: "cal_1",
          parameterProvenance: "operator-supplied",
          assumptions: [],
          limitations: [],
        },
      }),
    ]);
    expect(calibrated.valid).toBe(false);
    expect(calibrated.code).toBe("calibrated-prediction-not-available");
    expect(calibrated.issues.map((issue) => issue.code)).toEqual(["calibrated-prediction-not-available"]);
    expect(calibrated.records).toEqual([]);
    expect(calibrated.audit.decision).toBe("deny");

    const independent = evaluate([makeOutcome({ verificationKind: "independently-established" })]);
    expect(independent.valid).toBe(false);
    expect(independent.code).toBe("independent-verification-unavailable");
    expect(independent.issues.map((issue) => issue.code)).toEqual(["independent-verification-unavailable"]);

    const deterministic = evaluate([makeRelationship("alternative", { attribution: DETERMINISTIC })]);
    expect(deterministic.valid).toBe(false);
    expect(deterministic.code).toBe("knowledge-attribution-not-operator");
    expect(deterministic.issues.map((issue) => issue.code)).toEqual(["knowledge-attribution-not-operator"]);
  });

  test("still applies the structural contract before the availability rules", () => {
    const disputedWithoutMethod = evaluate([makeOutcome({ outcomeStatus: "disputed", verificationMethod: "" })]);
    expect(disputedWithoutMethod.valid).toBe(false);
    expect(disputedWithoutMethod.code).toBe("invalid-outcome-fields");
    expect(disputedWithoutMethod.records).toEqual([]);

    const unresolved = evaluate([makeOutcome({ outcomeStatus: "unresolved", evidenceRefs: [] })]);
    expect(unresolved.valid).toBe(true);
    expect(unresolved.records).toHaveLength(1);
  });

  test("authorizes earlier terminal runs only when they are explicitly permitted", () => {
    const denied = evaluate([makeRelationship()], { permitted: [] });
    expect(denied.valid).toBe(false);
    expect(denied.code).toBe("unauthorized-cross-run-reference");
    expect(denied.records).toEqual([]);
    expect(denied.audit.decision).toBe("deny");
    expect(denied.audit.metadata.permittedHistoricalRunCount).toBe(0);

    const allowed = evaluate([makeRelationship()], { permitted: [PARENT] });
    expect(allowed.valid).toBe(true);
    expect(allowed.historicalReferences).toHaveLength(2);
  });

  test("treats an identical resubmission as already recorded and a changed payload as a conflict", () => {
    const relationship = makeRelationship();
    const persisted = evaluate([relationship]);
    expect(persisted.valid).toBe(true);

    const resubmitted = evaluate([relationship], { knownLedger: [relationship] });
    expect(resubmitted.valid).toBe(true);
    expect(resubmitted.records).toEqual([]);
    expect(resubmitted.alreadyRecorded).toEqual([relationship]);
    expect(resubmitted.audit.metadata.newRecordCount).toBe(0);
    expect(resubmitted.audit.metadata.alreadyRecordedCount).toBe(1);

    const conflicting = evaluate([{ ...relationship, rationale: "Changed." }], { knownLedger: [relationship] });
    expect(conflicting.valid).toBe(false);
    expect(conflicting.code).toBe("knowledge-record-conflict");
    expect(conflicting.records).toEqual([]);
  });

  test("requires cited evidence to be in scope with a resolvable locator and matching hash", () => {
    const outOfScope = evaluate([makePrediction()], { scopedEvidence: [] });
    expect(outOfScope.valid).toBe(false);
    expect(outOfScope.code).toBe("evidence-not-in-scope");

    const badLocator = evaluate([makePrediction({ evidenceRefs: [{ evidenceId: EV.evidenceId, contentHash: EV.contentHash, locator: "/missing", sourceId: EV.provenance.sourceId }] })]);
    expect(badLocator.valid).toBe(false);
    expect(badLocator.code).toBe("invalid-citation-locator");

    const wrongHash = evaluate([makePrediction({ evidenceRefs: [{ evidenceId: EV.evidenceId, contentHash: sha256Digest("other"), locator: "", sourceId: EV.provenance.sourceId }] })]);
    expect(wrongHash.valid).toBe(false);
    expect(wrongHash.code).toBe("evidence-hash-mismatch");
  });

  test("refuses a prospective prediction once an outcome exists for the target", () => {
    const target = makeTarget();
    const outcome = makeOutcome();
    const prospective = makePrediction();
    const decision = evaluate([target, outcome, prospective], { persistedTarget: false });
    expect(decision.valid).toBe(false);
    expect(decision.code).toBe("prospective-prediction-after-outcome");
    expect(decision.records).toEqual([]);
    expect(decision.audit.decision).toBe("deny");

    const retrospective = evaluate([target, outcome, makePrediction({ temporalIntegrity: { mode: "retrospective", basis: "The outcome was already recorded." } })], { persistedTarget: false });
    expect(retrospective.valid).toBe(true);
  });

  test("validateReasoningRecordSet honours an explicit permitted-run override in place of the ancestor lineage", () => {
    const currentRun = makeRun(MISSION, RUN, { parentRunId: null });
    const revision: AssessmentRevisionRecord = {
      kind: "assessment-revision",
      revisionId: "arev_1",
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      domainRevision: "m3.2b",
      dcsVersion: "operator-knowledge",
      questionId: "listener-exposure",
      missionFamily: FAMILY,
      hypothesisId: H1.hypothesisId,
      previousRevisionId: null,
      revisionNumber: 1,
      lifecycle: "under-assessment",
      certainty: "unknown",
      evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: false }),
      uncertainty: createQualitativeUncertainty({ qualitativeLevel: "unknown", rationale: "Not assessed.", unavailableReason: "No observation yet." }),
      supportingObservationIds: [],
      contradictingObservationIds: [],
      heuristicEvaluationIds: [],
      evidenceRefs: [],
      missingPrerequisites: [],
      gaps: [],
      linkedClaimId: null,
      rationale: "Assessment opened.",
      limitations: [],
      attribution: OPERATOR,
      recordedAt: NOW,
    };
    const base = {
      records: [revision] as const,
      currentRun,
      lookupRun: (runId: string) => (runId === PARENT ? makeRun(MISSION, PARENT, { state: "completed" }) : null),
      knownNodes: KNOWN_NODES,
      modelOriginatedNodeIds: new Set<string>(),
      scopedEvidence: [] as EvidenceRecord[],
      locatorSyntax: "json-pointer" as const,
      now: NOW,
    };
    const runs = new Map<string, RunRecord | null>([[PARENT, makeRun(MISSION, PARENT, { state: "completed" })]]);

    // Without the override the lineage is the run's own (absent) parent chain: the reference is unauthorized.
    const denied = supervisor.validateReasoningRecordSet({ ...base, lookupRun: (runId: string) => runs.get(runId) ?? null });
    expect(denied.valid).toBe(false);
    expect(denied.code).toBe("unauthorized-cross-run-reference");

    const allowed = supervisor.validateReasoningRecordSet({ ...base, lookupRun: (runId: string) => runs.get(runId) ?? null, permittedHistoricalRunIds: new Set([PARENT]) });
    expect(allowed.valid).toBe(true);
    expect([...allowed.permittedHistoricalRunIds]).toEqual([PARENT]);
    expect(allowed.historicalReferences).toHaveLength(1);
    expect(allowed.audit.metadata.permittedHistoricalRunCount).toBe(1);

    // The override never admits a run that is not named, and the mission boundary still holds.
    const otherRun = supervisor.validateReasoningRecordSet({ ...base, lookupRun: (runId: string) => runs.get(runId) ?? null, permittedHistoricalRunIds: new Set(["run-alpha-9"]) });
    expect(otherRun.valid).toBe(false);
    expect(otherRun.code).toBe("unauthorized-cross-run-reference");
  });
});
