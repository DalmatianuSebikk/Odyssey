/**
 * M3.2B — persistent knowledge contracts: structural validation of ledger
 * records, cross-record ledger integrity, hypothesis lifecycle separation,
 * effective-outcome resolution, evaluation eligibility and compatibility with
 * the M3.2A loss operations (independent reference values).
 */
import { describe, expect, test } from "bun:test";
import {
  createEvidenceState,
  createQualitativeUncertainty,
  deriveAssessmentRevisionId,
  deriveOutcomeId,
  derivePersistentHypothesisId,
  derivePredictionId,
  derivePredictionTargetId,
  deriveRelationshipId,
  hashCanonicalValue,
  isResolvedOutcomeStatus,
  knowledgeRecordSemanticDigest,
  resolveEffectiveOutcome,
  resolveEvaluationEligibility,
  sha256Digest,
  toEvidenceNodeIndexEntry,
  toLossDatasetItems,
  toReasoningNodeIndexEntry,
  validateAssessmentRevisionRecord,
  validateKnowledgeLedgerIntegrity,
  validateKnowledgeRecord,
  type AlgorithmIdentity,
  type AssessmentRevisionRecord,
  type EvidenceReference,
  type EvidenceRecord,
  type EvidenceState,
  type HypothesisLifecycle,
  type HypothesisRecord,
  type HypothesisRelationKind,
  type HypothesisRelationshipRecord,
  type KnowledgeLedgerIndexEntry,
  type KnowledgeLedgerRecord,
  type KnowledgeLedgerScope,
  type ObservationAttribution,
  type OperatorObservationAttribution,
  type PredictionRecord,
  type PredictionTargetRecord,
  type StatisticalModelVersionRef,
  type UncertaintyRepresentation,
  type VerifiedOutcomeRecord,
  type VerifiedOutcomeStatus,
  type EvidenceGap,
  type MissionFamily,
  type MissingPrerequisite,
} from "../../src/contracts/index.ts";
import {
  BRIER_SCORE,
  LOG_LOSS,
  SCORE_DATASET,
  computeStatisticalOperation,
  type StatisticalComputeContext,
} from "../../src/reasoning/index.ts";
import { expectClose } from "../helpers/approx.ts";

const NOW = "2026-12-15T10:00:00.000Z";
const LATER = "2026-12-16T10:00:00.000Z";
const MISSION = "mission-knowledge";
const OTHER_MISSION = "mission-other";
const RUN = "run-session-1";
const EARLIER_RUN = "run-session-0";
const FOREIGN_RUN = "run-foreign";
const DOMAIN = "operator-knowledge";
const FAMILY: MissionFamily = "blue-teaming";
const QUESTION = "q-exposure";
const RAW = '{"version":"1.0.0"}';
const HASH = sha256Digest(RAW);
const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/;

const REF: EvidenceReference = { evidenceId: "ev_1", contentHash: HASH, locator: "/version" };
const SUPPORT_REF: EvidenceReference = { ...REF, role: "supports" };
const CONTRADICT_REF: EvidenceReference = { ...REF, role: "contradicts" };

const OPERATOR: OperatorObservationAttribution = {
  sourceKind: "operator",
  operatorId: "operator-1",
  suppliedAt: NOW,
  verificationStatus: "unverified-operator-input",
};

const MODEL: StatisticalModelVersionRef = {
  modelId: "operator-judgment",
  version: "1.0.0",
  lifecycleState: "candidate",
  parameterDigest: hashCanonicalValue({ probability: 0.3, basis: "test" }),
};

const ALGORITHM: AlgorithmIdentity = { algorithmId: "operator-judgment", version: "1.0.0", category: "other" };

function evidence(runId = RUN): EvidenceRecord {
  return {
    evidenceId: "ev_1",
    missionId: MISSION,
    runId,
    artifactKind: "inventory",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash: HASH,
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

function experimentalUncertainty(probability: number): UncertaintyRepresentation {
  return {
    mode: "experimental",
    probabilityAvailable: true,
    probability,
    calibrated: false,
    modelVersion: MODEL,
    parameterProvenance: "operator:operator-1",
    provenance: {
      kind: "operator-supplied",
      source: "operator:operator-1",
      model: MODEL,
      parameters: [{ name: "probability", value: probability, origin: "operator-supplied", note: "operator judgment" }],
      estimation: null,
      assumptions: ["Independent reference example."],
      limitations: ["Operator-supplied experimental probability; not calibrated."],
      reason: null,
    },
    assumptions: ["Independent reference example."],
    limitations: ["Operator-supplied experimental probability; not calibrated."],
  };
}

function hypothesis(statement: string, overrides: Partial<HypothesisRecord> = {}): HypothesisRecord {
  const hypothesisId = derivePersistentHypothesisId({ missionId: MISSION, domainId: DOMAIN, questionId: QUESTION, statement });
  return {
    kind: "hypothesis",
    hypothesisId,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    questionId: QUESTION,
    missionFamily: FAMILY,
    statement,
    domainLabel: null,
    status: "proposed",
    evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: false }),
    supportingObservationIds: [],
    contradictingObservationIds: [],
    evidenceRefs: [],
    gaps: [],
    uncertainty: createQualitativeUncertainty({
      qualitativeLevel: "hypothesis",
      rationale: "Proposed by the operator; no assessment yet.",
      unavailableReason: "No probability has been estimated for this proposition.",
    }),
    attribution: OPERATOR,
    limitations: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const HYP_A = hypothesis("Component A is exposed to the public internet.");
const HYP_B = hypothesis("Component A is reachable only from the internal network.");

function relationship(
  from: HypothesisRecord,
  relation: HypothesisRelationKind,
  to: HypothesisRecord,
  overrides: Partial<HypothesisRelationshipRecord> = {},
): HypothesisRelationshipRecord {
  return {
    kind: "hypothesis-relationship",
    relationshipId: deriveRelationshipId({ missionId: MISSION, fromHypothesisId: from.hypothesisId, relation, toHypothesisId: to.hypothesisId }),
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    fromHypothesisId: from.hypothesisId,
    toHypothesisId: to.hypothesisId,
    relation,
    rationale: "Both account for the same limited observations.",
    attribution: OPERATOR,
    recordedAt: NOW,
    ...overrides,
  };
}

function target(overrides: Partial<PredictionTargetRecord> = {}): PredictionTargetRecord {
  const { targetId: _ignored, ...rest } = overrides;
  void _ignored;
  const record = {
    kind: "prediction-target" as const,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: FAMILY,
    questionId: QUESTION,
    eventDefinition: "Component A answers on a public TCP port within 30 days.",
    evaluationPopulation: "The single deployed instance of component A.",
    verificationCriteria: "An external reachability scan from outside the organization network confirms an open public TCP port.",
    temporalConditions: "Assessed 30 days after the prediction date.",
    hypothesisId: HYP_A.hypothesisId,
    limitations: ["Single-instance population; no statistical base rate exists."],
    attribution: OPERATOR,
    recordedAt: NOW,
    ...rest,
  };
  return { ...record, targetId: derivePredictionTargetId({ missionId: MISSION, questionId: QUESTION, eventDefinition: record.eventDefinition }) };
}

function prediction(
  overrides: Partial<PredictionRecord> = {},
): PredictionRecord {
  const base = {
    kind: "prediction-record" as const,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: FAMILY,
    targetId: target().targetId,
    hypothesisId: HYP_A.hypothesisId,
    assessmentRevisionId: null,
    calculationMode: "experimental" as const,
    algorithm: ALGORITHM,
    modelVersion: MODEL,
    cohort: null,
    uncertainty: experimentalUncertainty(0.3),
    assumptions: ["Independent reference example."],
    evidenceRefs: [REF],
    inputRefs: [{ nodeKind: "observation" as const, nodeId: "obs_1", relation: "derived-from" as const }],
    temporalIntegrity: { mode: "prospective" as const, basis: "Declared before any outcome was recorded." },
    recordedAt: NOW,
    ...overrides,
  };
  const { predictionId: _ignored, ...record } = base as Partial<PredictionRecord>;
  void _ignored;
  return { ...record, predictionId: derivePredictionId(record as Omit<PredictionRecord, "predictionId">) } as PredictionRecord;
}

function outcome(
  status: VerifiedOutcomeStatus,
  overrides: Partial<Omit<VerifiedOutcomeRecord, "outcomeId">> = {},
): VerifiedOutcomeRecord {
  const record = {
    kind: "verified-outcome" as const,
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: FAMILY,
    targetId: target().targetId,
    outcomeStatus: status,
    verificationSource: "operator-verified-artifact" as const,
    verificationKind: "operator-declared" as const,
    verificationMethod: "Compared the deployed ingress configuration with the network policy.",
    verifiedBy: "operator-1",
    observedAt: LATER,
    evidenceRefs: isResolvedOutcomeStatus(status) ? [REF] : [],
    notes: "",
    limitations: ["Operator-declared; structural validation only."],
    correction: null,
    recordedAt: LATER,
    ...overrides,
  };
  return { ...record, outcomeId: deriveOutcomeId(record) };
}

function codesOf(record: KnowledgeLedgerRecord): string[] {
  return validateKnowledgeRecord(record).issues.map((issue) => issue.code);
}

function scope(overrides: Partial<KnowledgeLedgerScope> = {}): KnowledgeLedgerScope {
  return {
    missionId: MISSION,
    currentRunId: RUN,
    permittedHistoricalRunIds: new Set([EARLIER_RUN]),
    knownNodes: [
      toReasoningNodeIndexEntry(HYP_A),
      toReasoningNodeIndexEntry({ ...HYP_B, runId: EARLIER_RUN }),
      { nodeKind: "observation", nodeId: "obs_1", missionId: MISSION, producingRunId: RUN, semanticDigest: null, chain: null },
    ],
    knownEvidence: [toEvidenceNodeIndexEntry(evidence())],
    knownLedger: [],
    ...overrides,
  };
}

function integrityCodes(records: readonly KnowledgeLedgerRecord[], overrides: Partial<KnowledgeLedgerScope> = {}): string[] {
  return validateKnowledgeLedgerIntegrity(records, scope(overrides)).issues.map((issue) => issue.code);
}

function persisted(record: KnowledgeLedgerRecord): KnowledgeLedgerIndexEntry {
  return {
    recordKind: record.kind,
    recordId: record.kind === "prediction-record" ? record.predictionId : record.kind === "verified-outcome" ? record.outcomeId : record.kind === "prediction-target" ? record.targetId : record.relationshipId,
    missionId: record.missionId,
    producingRunId: record.runId,
    semanticDigest: knowledgeRecordSemanticDigest(record),
    targetId: record.kind === "hypothesis-relationship" ? null : record.targetId,
    correctsOutcomeId: record.kind === "verified-outcome" ? (record.correction?.previousOutcomeId ?? null) : null,
  };
}

describe("hypothesis identities and relationships", () => {
  test("a proposition keeps its identity across runs; a different proposition receives a different identity", () => {
    const again = derivePersistentHypothesisId({ missionId: MISSION, domainId: DOMAIN, questionId: QUESTION, statement: HYP_A.statement });
    expect(again).toBe(HYP_A.hypothesisId);
    expect(again.startsWith("hyp_")).toBe(true);
    expect(HYP_B.hypothesisId).not.toBe(HYP_A.hypothesisId);
    expect(derivePersistentHypothesisId({ missionId: OTHER_MISSION, domainId: DOMAIN, questionId: QUESTION, statement: HYP_A.statement })).not.toBe(HYP_A.hypothesisId);
  });

  test("alternative, competing, related and supersession relationships are explicit and directed", () => {
    for (const relation of ["alternative", "competing", "related", "supersedes"] as const) {
      const record = relationship(HYP_A, relation, HYP_B);
      expect({ relation, valid: validateKnowledgeRecord(record).valid }).toEqual({ relation, valid: true });
      expect(codesOf(relationship(HYP_A, relation, HYP_B, { runId: RUN }))).toEqual([]);
    }
    expect(relationship(HYP_A, "competing", HYP_B).relationshipId).not.toBe(relationship(HYP_B, "competing", HYP_A).relationshipId);
    expect(relationship(HYP_A, "competing", HYP_B).relationshipId).not.toBe(relationship(HYP_A, "alternative", HYP_B).relationshipId);
    // Two competing hypotheses may both be recorded without any exclusivity being implied.
    const result = validateKnowledgeLedgerIntegrity(
      [relationship(HYP_A, "competing", HYP_B), relationship(HYP_B, "competing", HYP_A)],
      scope(),
    );
    expect(result.valid).toBe(true);
    expect(result.newRecords).toHaveLength(2);
  });

  test("rejects an unknown relation, a self-relationship and a relationship to an unknown hypothesis", () => {
    expect(codesOf(relationship(HYP_A, "implies" as unknown as HypothesisRelationKind, HYP_B))).toContain("invalid-hypothesis-relation");
    expect(codesOf(relationship(HYP_A, "related", HYP_A))).toContain("self-relationship");
    expect(integrityCodes([relationship(HYP_A, "related", hypothesis("Unrecorded proposition"))])).toContain("dangling-reference");
    expect(integrityCodes([relationship(HYP_A, "related", HYP_B, { missionId: OTHER_MISSION })])).toContain("mission-scope-mismatch");
  });
});

describe("lifecycle is separate from evidence state and probability", () => {
  function revision(
    lifecycle: HypothesisLifecycle | undefined,
    evidenceState: EvidenceState,
    uncertainty: UncertaintyRepresentation,
    overrides: Partial<AssessmentRevisionRecord> = {},
  ): AssessmentRevisionRecord {
    const record = {
      kind: "assessment-revision" as const,
      revisionId: "placeholder",
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      domainRevision: "m3.2b",
      dcsVersion: "operator-knowledge",
      questionId: QUESTION,
      missionFamily: FAMILY,
      hypothesisId: HYP_A.hypothesisId,
      previousRevisionId: null,
      revisionNumber: 1,
      ...(lifecycle === undefined ? {} : { lifecycle }),
      certainty: "hypothesis" as const,
      evidenceState,
      uncertainty,
      supportingObservationIds: [] as string[],
      contradictingObservationIds: [] as string[],
      heuristicEvaluationIds: [],
      evidenceRefs: [] as EvidenceReference[],
      missingPrerequisites: [] as MissingPrerequisite[],
      gaps: [] as EvidenceGap[],
      linkedClaimId: null,
      rationale: "Lifecycle recorded independently of the evidence state.",
      limitations: [],
      attribution: OPERATOR,
      recordedAt: NOW,
      ...overrides,
    };
    const revisionId = deriveAssessmentRevisionId({ missionId: MISSION, runId: RUN, hypothesisId: HYP_A.hypothesisId, revisionNumber: 1, previousRevisionId: null });
    return { ...record, revisionId };
  }

  const unknown = createEvidenceState({ hasSupport: false, hasContradiction: false });
  const conflict = createEvidenceState({ hasSupport: true, hasContradiction: true });
  const qualitative = createQualitativeUncertainty({ qualitativeLevel: "hypothesis", rationale: "No probability estimated.", unavailableReason: "Not computed." });

  test("every lifecycle value is accepted with an unknown evidence state and no probability", () => {
    for (const lifecycle of ["proposed", "under-assessment", "reviewed", "retired", "superseded"] as const) {
      const result = validateAssessmentRevisionRecord(revision(lifecycle, unknown, qualitative));
      expect([lifecycle, result.valid]).toEqual([lifecycle, true]);
    }
  });

  test("a reviewed lifecycle does not require support, and a retired lifecycle does not require contradiction", () => {
    expect(validateAssessmentRevisionRecord(revision("reviewed", unknown, qualitative)).valid).toBe(true);
    expect(
      validateAssessmentRevisionRecord(
        revision("retired", createEvidenceState({ hasSupport: true, hasContradiction: false }), qualitative, { supportingObservationIds: ["obs_1"] }),
      ).valid,
    ).toBe(true);
  });

  test("conflict preserves both dimensions: support and contradiction stay distinguishable from missing evidence", () => {
    // Support and contradiction are carried by role-tagged evidence; neither dimension is collapsed.
    const result = validateAssessmentRevisionRecord(
      revision("under-assessment", conflict, qualitative, {
        evidenceRefs: [SUPPORT_REF, CONTRADICT_REF],
        supportingEvidenceRefs: [SUPPORT_REF],
        contradictingEvidenceRefs: [CONTRADICT_REF],
      }),
    );
    expect(result.issues).toEqual([]);
    // A role-tagged reference must also be cited in the revision's evidence list.
    expect(
      validateAssessmentRevisionRecord(
        revision("under-assessment", conflict, qualitative, { supportingEvidenceRefs: [SUPPORT_REF], contradictingEvidenceRefs: [CONTRADICT_REF] }),
      ).issues.map((issue) => issue.code),
    ).toContain("evidence-role-not-cited");
    expect(conflict).toEqual({ hasSupport: true, hasContradiction: true, state: "conflict" });
    expect(unknown).toEqual({ hasSupport: false, hasContradiction: false, state: "unknown" });

    // Declaring conflict while listing no support or contradiction on either dimension is inconsistent,
    // as is claiming support without any supporting observation or evidence.
    expect(
      validateAssessmentRevisionRecord(revision("under-assessment", conflict, qualitative)).issues.map((issue) => issue.code),
    ).toContain("evidence-state-observation-mismatch");
    expect(
      validateAssessmentRevisionRecord(
        revision("under-assessment", createEvidenceState({ hasSupport: true, hasContradiction: false }), qualitative, { contradictingObservationIds: ["obs_c"] }),
      ).issues.map((issue) => issue.code),
    ).toContain("evidence-state-observation-mismatch");
    // Missing evidence is not negative evidence: the supported state needs no contradiction.
    expect(
      validateAssessmentRevisionRecord(
        revision("under-assessment", createEvidenceState({ hasSupport: true, hasContradiction: false }), qualitative, {
          evidenceRefs: [SUPPORT_REF],
          supportingEvidenceRefs: [SUPPORT_REF],
        }),
      ).valid,
    ).toBe(true);
  });

  test("an unknown lifecycle value is rejected; revisions without the field stay valid for existing rows", () => {
    const invalid = validateAssessmentRevisionRecord(revision("confirmed" as unknown as HypothesisLifecycle, unknown, qualitative));
    expect(invalid.valid).toBe(false);
    expect(invalid.issues.map((issue) => issue.code)).toContain("invalid-hypothesis-lifecycle");
    expect(validateAssessmentRevisionRecord(revision(undefined, unknown, qualitative)).valid).toBe(true);
  });
});

describe("prediction targets and immutable prediction records", () => {
  test("a target states a verifiable event, population, verification criteria and temporal conditions", () => {
    expect(validateKnowledgeRecord(target()).valid).toBe(true);
    expect(codesOf(target({ temporalConditions: "" }))).toContain("invalid-prediction-target-fields");
    expect(codesOf(target({ missionFamily: "offensive" as unknown as MissionFamily }))).toContain("invalid-mission-family");
    expect(target().targetId.startsWith("tgt_")).toBe(true);
    expect(
      derivePredictionTargetId({ missionId: MISSION, questionId: QUESTION, eventDefinition: "A different event." }),
    ).not.toBe(target().targetId);
  });

  test("a prediction is experimental, names its model version and algorithm and keeps its probability immutable by identity", () => {
    const record = prediction();
    expect(validateKnowledgeRecord(record).valid).toBe(true);
    expect(record.calculationMode).toBe("experimental");
    expect(record.uncertainty.mode).toBe("experimental");
    expect(record.uncertainty.mode === "experimental" && record.uncertainty.calibrated).toBe(false);
    expect(record.modelVersion).toEqual(MODEL);
    expect(record.algorithm).toEqual(ALGORITHM);
    // A changed prediction for the same target is a new record, never an overwrite.
    const revised = prediction({ uncertainty: experimentalUncertainty(0.6) });
    expect(revised.predictionId).not.toBe(record.predictionId);
    expect(revised.targetId).toBe(record.targetId);
    // The original is untouched and still carries its original probability.
    expect(record.uncertainty.probability).toBe(0.3);
    // Recording run and time do not change identity: the same declaration is idempotent.
    expect(prediction({ runId: EARLIER_RUN, recordedAt: LATER }).predictionId).toBe(record.predictionId);
  });

  test("rejects invalid predictions: mode mismatch, fabricated range, temporal gaps and invalid inputs", () => {
    expect(codesOf(prediction({ calculationMode: "empirically-evaluated" }))).toContain("calculation-mode-mismatch");
    expect(codesOf(prediction({ uncertainty: experimentalUncertainty(1.5) }))).toContain("invalid-probability-range");
    expect(codesOf(prediction({ temporalIntegrity: { mode: "later" as unknown as "prospective", basis: "x" } }))).toContain("invalid-temporal-integrity");
    expect(codesOf(prediction({ temporalIntegrity: { mode: "prospective", basis: "" } }))).toContain("invalid-temporal-integrity");
    expect(
      codesOf(prediction({ inputRefs: [{ nodeKind: "observation", nodeId: "obs_1", relation: "supports" as unknown as "derived-from" }] })),
    ).toContain("invalid-prediction-input-ref");
    expect(codesOf(prediction({ modelVersion: { ...MODEL, version: "2.0.0" } }))).toContain("model-version-mismatch");
    expect(codesOf(prediction({ uncertainty: createQualitativeUncertainty({ qualitativeLevel: "hypothesis", rationale: "r", unavailableReason: "u" }) }))).toContain("prediction-without-probability");
    // Against the mission's evidence scope, a reference whose hash does not match the stored artifact is refused.
    const tampered = validateKnowledgeRecord(prediction({ evidenceRefs: [{ ...REF, contentHash: sha256Digest("other") }] }), {
      missionId: MISSION,
      scopedEvidence: [evidence()],
    });
    expect(tampered.issues.map((issue) => issue.code)).toContain("evidence-hash-mismatch");
    expect(validateKnowledgeRecord(prediction(), { missionId: MISSION, scopedEvidence: [evidence()] }).valid).toBe(true);
  });

  test("ledger integrity: a prediction needs its target and consistent revision; a prospective prediction cannot follow an outcome", () => {
    const t = target();
    expect(integrityCodes([prediction()], { knownLedger: [] })).toContain("dangling-reference");

    const persistedTarget = persisted({ ...t, runId: EARLIER_RUN });
    const base = scope({ knownLedger: [persistedTarget] });
    expect(validateKnowledgeLedgerIntegrity([prediction()], base).valid).toBe(true);

    // A revision of a different hypothesis cannot be cited.
    const foreignRevision = {
      nodeKind: "assessment-revision" as const,
      nodeId: "arev_other",
      missionId: MISSION,
      producingRunId: RUN,
      semanticDigest: null,
      chain: { hypothesisId: HYP_B.hypothesisId, revisionNumber: 1 },
    };
    expect(
      validateKnowledgeLedgerIntegrity(
        [prediction({ assessmentRevisionId: "arev_other" })],
        { ...base, knownNodes: [...base.knownNodes, foreignRevision] },
      ).issues.map((issue) => issue.code),
    ).toContain("revision-hypothesis-mismatch");

    // Once an outcome for the target exists, a new prediction can only be retrospective.
    const recorded = outcome("verified-positive", { runId: EARLIER_RUN });
    const withOutcome = scope({ knownLedger: [persistedTarget, persisted(recorded)] });
    expect(integrityCodes([prediction()], withOutcome)).toContain("prospective-prediction-after-outcome");
    expect(
      validateKnowledgeLedgerIntegrity(
        [prediction({ temporalIntegrity: { mode: "retrospective", basis: "Outcome already recorded." } })],
        withOutcome,
      ).valid,
    ).toBe(true);
  });
});

describe("verified outcomes", () => {
  test("positive and negative outcomes need verification evidence; unresolved and disputed ones carry no label", () => {
    expect(validateKnowledgeRecord(outcome("verified-positive")).valid).toBe(true);
    expect(validateKnowledgeRecord(outcome("verified-negative")).valid).toBe(true);
    expect(codesOf(outcome("verified-negative", { evidenceRefs: [] }))).toContain("missing-verification-evidence");
    expect(codesOf(outcome("verified-positive", { evidenceRefs: [] }))).toContain("missing-verification-evidence");
    expect(validateKnowledgeRecord(outcome("unresolved")).valid).toBe(true);
    expect(validateKnowledgeRecord(outcome("disputed")).valid).toBe(true);
    expect(validateKnowledgeRecord(outcome("invalidated")).valid).toBe(true);
    expect(isResolvedOutcomeStatus("disputed")).toBe(false);
    expect(isResolvedOutcomeStatus("unresolved")).toBe(false);
  });

  test("rejects unknown statuses, non-verification sources, unknown verification kinds and self-corrections", () => {
    expect(codesOf(outcome("false" as unknown as VerifiedOutcomeStatus))).toContain("invalid-outcome-status");
    expect(codesOf(outcome("unresolved", { verificationSource: "model-agreement" as unknown as "operator-verified-artifact" }))).toContain("invalid-verification-source");
    expect(codesOf(outcome("unresolved", { verificationKind: "hal-agreement" as unknown as "operator-declared" }))).toContain("invalid-verification-kind");
    expect(codesOf(outcome("unresolved", { verificationMethod: "" }))).toContain("invalid-outcome-fields");
    const self = outcome("unresolved");
    expect(codesOf({ ...self, correction: { previousOutcomeId: self.outcomeId, reason: "self" } })).toContain("self-outcome-correction");
  });

  test("outcome identity includes the correction link, so a correction is always a distinct record", () => {
    const original = outcome("verified-negative");
    const correction = outcome("verified-positive", { correction: { previousOutcomeId: original.outcomeId, reason: "Verification method was wrong." } });
    expect(correction.outcomeId).not.toBe(original.outcomeId);
    // The original is retained unchanged.
    expect(original.outcomeStatus).toBe("verified-negative");
    expect(original.correction).toBeNull();
    expect(outcome("verified-negative").outcomeId).toBe(original.outcomeId);
  });

  test("effective outcome: the head of the correction chain, or an ambiguity that is never silently resolved", () => {
    const first = outcome("verified-negative");
    const second = outcome("verified-positive", { correction: { previousOutcomeId: first.outcomeId, reason: "Re-verified." } });
    const third = outcome("unresolved", { correction: { previousOutcomeId: second.outcomeId, reason: "Verification withdrawn." } });
    expect(resolveEffectiveOutcome([first], first.targetId)).toEqual({ outcome: first, ambiguous: false });
    expect(resolveEffectiveOutcome([first, second], first.targetId)).toEqual({ outcome: second, ambiguous: false });
    expect(resolveEffectiveOutcome([third, first, second], first.targetId)).toEqual({ outcome: third, ambiguous: false });
    const rival = outcome("verified-positive", { verificationMethod: "A second, independent declaration." });
    const ambiguous = resolveEffectiveOutcome([first, rival], first.targetId);
    expect(ambiguous.outcome).toBeNull();
    expect(ambiguous.ambiguous).toBe(true);
    expect(resolveEffectiveOutcome([], first.targetId)).toEqual({ outcome: null, ambiguous: false });
  });

  test("ledger integrity rejects corrections of the wrong target, of an already-corrected record and correction cycles", () => {
    const first = outcome("verified-negative");
    const second = outcome("verified-positive", { correction: { previousOutcomeId: first.outcomeId, reason: "Re-verified." } });
    const t = persisted({ ...target(), runId: EARLIER_RUN });
    const withFirst = scope({ knownLedger: [t, persisted({ ...first, runId: EARLIER_RUN })] });
    expect(validateKnowledgeLedgerIntegrity([second], withFirst).valid).toBe(true);
    expect(integrityCodes([second], withLeadAlreadyCorrected(withFirst, first))).toContain("outcome-already-corrected");

    const otherTarget = persisted({ ...target({ eventDefinition: "Another event." }), runId: EARLIER_RUN });
    const crossTarget = outcome("verified-positive", { targetId: otherTarget.recordId, correction: { previousOutcomeId: first.outcomeId, reason: "wrong" } });
    expect(integrityCodes([crossTarget], { ...withFirst, knownLedger: [...withFirst.knownLedger, otherTarget] })).toContain("correction-target-mismatch");

    const cycleA = outcome("verified-positive", { targetId: otherTarget.recordId, correction: { previousOutcomeId: "outc_missing", reason: "cycle" } });
    expect(integrityCodes([cycleA], { ...withFirst, knownLedger: [...withFirst.knownLedger, otherTarget] })).toContain("dangling-reference");

    // A two-record cycle inside one batch: each outcome claims to correct the other.
    const a = outcome("verified-positive", { targetId: otherTarget.recordId });
    const b = outcome("verified-negative", { targetId: otherTarget.recordId, correction: { previousOutcomeId: a.outcomeId, reason: "b" } });
    const aCorrectsB = { ...a, correction: { previousOutcomeId: b.outcomeId, reason: "a" } };
    expect(integrityCodes([aCorrectsB, b], { ...withFirst, knownLedger: [...withFirst.knownLedger, otherTarget] })).toContain("outcome-correction-cycle");
  });

  test("a target keeps one effective outcome: a further outcome must name the head it corrects", () => {
    const t = persisted({ ...target(), runId: EARLIER_RUN });
    const head = outcome("verified-positive", { runId: EARLIER_RUN });

    // The first outcome for a target needs no correction link.
    expect(validateKnowledgeLedgerIntegrity([outcome("verified-positive")], scope({ knownLedger: [t] })).valid).toBe(true);

    // An independent second outcome would leave two heads whose ambiguity no later correction could resolve.
    const withHead = scope({ knownLedger: [t, persisted(head)] });
    const independent = outcome("verified-negative");
    const rejected = validateKnowledgeLedgerIntegrity([independent], withHead);
    expect(rejected.valid).toBe(false);
    expect(rejected.issues.map((issue) => issue.code)).toEqual(["outcome-requires-correction"]);
    expect(rejected.issues[0]?.message.includes(head.outcomeId)).toBe(true);
    expect(rejected.newRecords).toHaveLength(0);

    // Two independent outcomes inside one batch are both refused, whichever is judged first.
    expect(integrityCodes([outcome("unresolved"), outcome("disputed")], scope({ knownLedger: [t] }))).toEqual([
      "outcome-requires-correction",
      "outcome-requires-correction",
    ]);

    // A correction of the head is accepted; the unresolved head it replaces stays recorded.
    const unresolvedHead = outcome("unresolved", { runId: EARLIER_RUN });
    const correction = outcome("verified-positive", { correction: { previousOutcomeId: unresolvedHead.outcomeId, reason: "Later verified." } });
    const corrected = validateKnowledgeLedgerIntegrity([correction], scope({ knownLedger: [t, persisted(unresolvedHead)] }));
    expect(corrected.valid).toBe(true);
    expect(resolveEffectiveOutcome([unresolvedHead, correction], correction.targetId).ambiguous).toBe(false);
  });

  function withLeadAlreadyCorrected(current: KnowledgeLedgerScope, corrected: VerifiedOutcomeRecord): KnowledgeLedgerScope {
    const rival = outcome("unresolved", { correction: { previousOutcomeId: corrected.outcomeId, reason: "rival" }, runId: EARLIER_RUN });
    return { ...current, knownLedger: [...current.knownLedger, persisted(rival)] };
  }
});

describe("ledger admission, scope and idempotence", () => {
  test("records from another mission or producing run are refused before anything resolves", () => {
    expect(integrityCodes([target({ missionId: OTHER_MISSION })])).toContain("mission-scope-mismatch");
    expect(integrityCodes([target({ runId: FOREIGN_RUN })])).toContain("producing-run-mismatch");
    expect(integrityCodes([target()], { knownLedger: [persisted({ ...target(), runId: EARLIER_RUN, eventDefinition: "Changed definition." })] })).toContain(
      "knowledge-record-conflict",
    );
    const same = target();
    const result = validateKnowledgeLedgerIntegrity([same], { ...scope(), knownLedger: [{ ...persisted(same), producingRunId: EARLIER_RUN }] });
    expect(result.valid).toBe(true);
    expect(result.alreadyRecorded).toHaveLength(1);
    expect(result.newRecords).toHaveLength(0);
  });

  test("references resolve only inside authorized mission boundaries and against evidence linked to the current run", () => {
    const otherMissionHypothesis = { ...HYP_B, missionId: OTHER_MISSION };
    const crossMission = relationship(HYP_A, "related", otherMissionHypothesis);
    expect(integrityCodes([crossMission], { knownNodes: [toReasoningNodeIndexEntry(HYP_A), { ...toReasoningNodeIndexEntry(otherMissionHypothesis), missionId: OTHER_MISSION }] })).toContain(
      "cross-mission-reference",
    );
    const fromUnpermittedRun = { ...toReasoningNodeIndexEntry(HYP_B), producingRunId: FOREIGN_RUN };
    expect(integrityCodes([relationship(HYP_A, "related", HYP_B)], { knownNodes: [toReasoningNodeIndexEntry(HYP_A), fromUnpermittedRun] })).toContain(
      "unauthorized-cross-run-reference",
    );
    expect(integrityCodes([prediction()], {
      knownLedger: [persisted({ ...target(), runId: EARLIER_RUN })],
      knownEvidence: [toEvidenceNodeIndexEntry(evidence(), false)],
    })).toContain("evidence-not-linked-to-run");
    expect(integrityCodes([prediction()], {
      knownLedger: [persisted({ ...target(), runId: EARLIER_RUN })],
      knownEvidence: [toEvidenceNodeIndexEntry({ ...evidence(), missionId: OTHER_MISSION })],
    })).toContain("cross-mission-evidence-reference");
    expect(integrityCodes([prediction()], {
      knownLedger: [persisted({ ...target(), runId: EARLIER_RUN })],
      knownEvidence: [toEvidenceNodeIndexEntry({ ...evidence(), contentHash: sha256Digest("tampered") })],
    })).toContain("evidence-hash-mismatch");
  });

  test("the batch bound refuses oversized batches and reports the limit", () => {
    const many = Array.from({ length: 501 }, (_, index) =>
      relationship(HYP_A, "related", hypothesis(`Proposition ${index}`)),
    );
    const issues = validateKnowledgeLedgerIntegrity(many, scope()).issues;
    expect(issues.map((issue) => issue.code)).toContain("knowledge-batch-limit-exceeded");
    expect(validateKnowledgeLedgerIntegrity(many.slice(0, 500), scope()).issues.map((issue) => issue.code)).not.toContain("knowledge-batch-limit-exceeded");
  });

  test("semantic digests exclude the recording run and time", () => {
    const t = target();
    expect(SHA256_PATTERN.test(knowledgeRecordSemanticDigest(t))).toBe(true);
    expect(knowledgeRecordSemanticDigest({ ...t, runId: EARLIER_RUN, recordedAt: LATER })).toBe(knowledgeRecordSemanticDigest(t));
    expect(knowledgeRecordSemanticDigest({ ...t, verificationCriteria: "Changed." })).not.toBe(knowledgeRecordSemanticDigest(t));
  });
});

describe("evaluation eligibility and loss compatibility", () => {
  const T = target();
  const P = prediction({ targetId: T.targetId });

  function eligibility(record: PredictionRecord, outcomes: readonly VerifiedOutcomeRecord[]) {
    return resolveEvaluationEligibility({ prediction: record, outcomes });
  }

  test("a prospective prediction scored against a later verified outcome is eligible both ways and names the outcome revision", () => {
    const verified = outcome("verified-positive", { targetId: T.targetId });
    const result = eligibility(P, [verified]);
    expect(result.prospectiveEvaluation).toBe("eligible");
    expect(result.retrospectiveEvaluation).toBe("eligible");
    expect(result.exclusionReasons).toEqual([]);
    expect(result.effectiveOutcomeId).toBe(verified.outcomeId);
    expect(result.effectiveOutcomeStatus).toBe("verified-positive");
    expect(result.experimental).toBe(true);
  });

  test("retrospective and unknown temporal integrity exclude a prediction from prospective scoring while keeping it for research", () => {
    const verified = outcome("verified-negative", { targetId: T.targetId });
    const retrospective = eligibility(prediction({ targetId: T.targetId, temporalIntegrity: { mode: "retrospective", basis: "Outcome known." } }), [verified]);
    expect(retrospective.prospectiveEvaluation).toBe("excluded");
    expect(retrospective.exclusionReasons).toEqual(["retrospective-prediction"]);
    expect(retrospective.retrospectiveEvaluation).toBe("eligible");
    const unknown = eligibility(prediction({ targetId: T.targetId, temporalIntegrity: { mode: "unknown", basis: "Not established." } }), [verified]);
    expect(unknown.prospectiveEvaluation).toBe("excluded");
    expect(unknown.exclusionReasons).toEqual(["temporal-integrity-unknown"]);
    expect(unknown.retrospectiveEvaluation).toBe("eligible");
  });

  test("missing, not-later, unresolved, disputed and ambiguous outcomes are excluded with preserved reasons and never become negative labels", () => {
    expect(eligibility(P, []).exclusionReasons).toEqual(["outcome-not-recorded"]);
    expect(eligibility(P, []).retrospectiveEvaluation).toBe("excluded");
    const sameInstant = outcome("verified-negative", { targetId: T.targetId, recordedAt: NOW });
    expect(eligibility(P, [sameInstant]).exclusionReasons).toContain("outcome-not-later-than-prediction");
    const unresolved = eligibility(P, [outcome("unresolved", { targetId: T.targetId })]);
    expect(unresolved.exclusionReasons).toEqual(["outcome-unresolved"]);
    expect(unresolved.retrospectiveEvaluation).toBe("excluded");
    const disputed = eligibility(P, [outcome("disputed", { targetId: T.targetId })]);
    expect(disputed.exclusionReasons).toEqual(["outcome-disputed"]);
    expect(disputed.retrospectiveEvaluation).toBe("excluded");
    const invalidated = eligibility(P, [outcome("invalidated", { targetId: T.targetId })]);
    expect(invalidated.exclusionReasons).toEqual(["outcome-invalidated"]);
    const rival = outcome("verified-positive", { targetId: T.targetId, verificationMethod: "Second declaration." });
    expect(eligibility(P, [outcome("verified-negative", { targetId: T.targetId }), rival]).exclusionReasons).toEqual(["outcome-correction-ambiguous"]);
    const items = toLossDatasetItems([
      { prediction: P, eligibility: unresolved },
      { prediction: P, eligibility: disputed },
      { prediction: P, eligibility: invalidated },
      { prediction: P, eligibility: eligibility(P, []) },
    ]);
    expect(items.map((item) => item.outcome)).toEqual(["unresolved", "unresolved", "unresolved", "unresolved"]);
  });

  test("a correction changes which outcome revision is consumed while the original record stays reproducible", () => {
    const first = outcome("verified-negative", { targetId: T.targetId });
    const second = outcome("verified-positive", { targetId: T.targetId, correction: { previousOutcomeId: first.outcomeId, reason: "Re-verified." } });
    const before = eligibility(P, [first]);
    const after = eligibility(P, [first, second]);
    expect(before.effectiveOutcomeStatus).toBe("verified-negative");
    expect(after.effectiveOutcomeStatus).toBe("verified-positive");
    expect(after.effectiveOutcomeId).toBe(second.outcomeId);
    // Reproducing the historical evaluation consumes the original input records only.
    const reproduced = resolveEvaluationEligibility({ prediction: P, outcomes: [first] });
    expect(reproduced).toEqual(before);
  });

  test("persistent records feed the M3.2A loss operations with independent reference values", () => {
    const items = toLossDatasetItems([
      { prediction: prediction({ targetId: T.targetId, uncertainty: experimentalUncertainty(0.8) }), eligibility: eligibility(prediction(), [outcome("verified-positive", { targetId: T.targetId })]) },
      { prediction: prediction({ targetId: T.targetId, uncertainty: experimentalUncertainty(0.3) }), eligibility: eligibility(prediction(), [outcome("verified-negative", { targetId: T.targetId })]) },
      { prediction: prediction({ targetId: T.targetId, uncertainty: experimentalUncertainty(0.5) }), eligibility: eligibility(prediction(), [outcome("disputed", { targetId: T.targetId })]) },
    ]);
    expect(items).toEqual([
      { prediction: 0.8, outcome: "positive" },
      { prediction: 0.3, outcome: "negative" },
      { prediction: 0.5, outcome: "unresolved" },
    ]);
    const context: StatisticalComputeContext = {
      missionId: MISSION,
      runId: RUN,
      domainId: DOMAIN,
      recordedAt: NOW,
      parameterSource: { kind: "operator-supplied", source: "test reference" },
    };
    const dataset = computeStatisticalOperation(SCORE_DATASET, { items }, context);
    expect(dataset.status).toBe("computed");
    // (0.8 - 1)^2 = 0.04; (0.3 - 0)^2 = 0.09; mean over the two resolved items = 0.065.
    const result = dataset.mathematical?.result as Record<string, unknown>;
    expectClose(result["meanBrier"] as number, 0.065);
    expect(result["scoredCount"]).toBe(2);
    expect(result["unresolvedCount"]).toBe(1);
    expect(result["aggregation"]).toBe("resolved-items-only");
    const logLoss = computeStatisticalOperation(LOG_LOSS, { prediction: 0.9, outcome: "negative" }, context);
    expect(logLoss.status).toBe("computed");
    expectClose(logLoss.mathematical?.result ? (logLoss.mathematical.result as { logLoss: { kind: string; value: number } }).logLoss.value : Number.NaN, -Math.log(0.1));
    const brier = computeStatisticalOperation(BRIER_SCORE, { prediction: 0.9, outcome: "negative" }, context);
    expectClose((brier.mathematical?.result as { brier: number }).brier, 0.81);
    const meanLogLoss = (result["meanLogLoss"] as { kind: string; value: number }).value;
    expectClose(meanLogLoss, (-Math.log(0.8) - Math.log(0.7)) / 2);
  });
});
