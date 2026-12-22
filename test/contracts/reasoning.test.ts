import { describe, expect, test } from "bun:test";
import {
  COMPUTATION_STATUSES,
  EVIDENCE_STATE_LABELS,
  MISSION_FAMILIES,
  createEvidenceState,
  createQualitativeUncertainty,
  createUnavailableUncertainty,
  deriveAssessmentRevisionId,
  deriveDependencyRecordId,
  deriveEvidenceStateLabel,
  deriveFeatureId,
  deriveHeuristicEvaluationId,
  deriveHypothesisId,
  deriveObservationId,
  deriveReasoningResultId,
  digestReasoningPayload,
  evidenceReferenceFromCitation,
  evidenceReferenceFromRecord,
  evidenceStateFromObservationIds,
  isEvidenceStateConsistent,
  isMandatoryBlockingStatus,
  serializeReasoningRecord,
  sha256Digest,
  validateAssessmentRevisionRecord,
  validateEvidenceDependencyRecord,
  validateEvidenceState,
  validateHeuristicDefinition,
  validateHeuristicEvaluationResult,
  validateHypothesisRecord,
  validateNormalizedFeatureRecord,
  validateObservationAttribution,
  validateObservationRecord,
  validateReasoningResultEnvelope,
  validateUncertaintyRepresentation,
  type AssessmentRevisionRecord,
  type DeterministicObservationAttribution,
  type EvidenceCitation,
  type EvidenceDependencyRecord,
  type EvidenceRecord,
  type EvidenceReference,
  type EvidenceState,
  type HeuristicDefinition,
  type HeuristicEvaluationResult,
  type HypothesisRecord,
  type ModelObservationAttribution,
  type NormalizedFeatureRecord,
  type ObservationRecord,
  type OperatorObservationAttribution,
  type ReasoningResultEnvelope,
  type UncertaintyRepresentation,
} from "../../src/contracts/index.ts";

const NOW = "2026-12-14T00:00:00.000Z";
const DIGEST_A = sha256Digest('{"component":{"version":"1.2.3"}}');
const DIGEST_B = sha256Digest('{"mitigation":{"disabled":true}}');
const PARAM_DIGEST = sha256Digest("calibration-params-v1");

const REF_A: EvidenceReference = {
  evidenceId: "ev_000000000000000000000001",
  contentHash: DIGEST_A,
  locator: "/component/version",
  role: "component-manifest",
  sourceId: "src-a",
};

const REF_B: EvidenceReference = {
  evidenceId: "ev_000000000000000000000002",
  contentHash: DIGEST_B,
  locator: "/mitigation/disabled",
  role: "runtime-config",
  sourceId: "src-b",
};

const DET_ATTR: DeterministicObservationAttribution = {
  sourceKind: "deterministic",
  producerId: "odyssey.discovery.cve",
  algorithmId: "semver-m0-v1",
  algorithmVersion: "1.0.0",
  inputDigest: DIGEST_A,
};

const OP_ATTR: OperatorObservationAttribution = {
  sourceKind: "operator",
  operatorId: "op-analyst-1",
  suppliedAt: NOW,
  verificationStatus: "unverified-operator-input",
  note: "Operator noted lab configuration.",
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

const MOCK_ATTR: ModelObservationAttribution = {
  sourceKind: "model-generated",
  actorKind: "mock-model",
  role: "hal",
  adapterId: "hal-mock:v0",
  providerKind: "mock",
  modelIdentity: null,
  syntheticMock: true,
  runtimeVerified: false,
};

function makeObservation(overrides: Partial<ObservationRecord> = {}): ObservationRecord {
  return {
    kind: "observation",
    observationId: deriveObservationId({
      missionId: "mission-1",
      runId: "run-1",
      domainId: "cve-research-applicability",
      propositionKey: "component.version",
      attributionSourceKind: "deterministic",
      contentKey: DIGEST_A,
    }),
    missionId: "mission-1",
    runId: "run-1",
    domainId: "cve-research-applicability",
    propositionKey: "component.version",
    statement: "Component version 1.2.3 observed in manifest.",
    basis: "observed",
    observedValue: "1.2.3",
    unit: null,
    evidenceRefs: [REF_A],
    derivedFrom: [],
    attribution: DET_ATTR,
    synthetic: true,
    limitations: [],
    recordedAt: NOW,
    ...overrides,
  };
}

describe("Four-valued evidence state (Belnap-style)", () => {
  test("maps all four independent Boolean combinations to canonical states", () => {
    expect(EVIDENCE_STATE_LABELS).toEqual(["unknown", "supported", "contradicted", "conflict"]);

    const unknown = createEvidenceState({ hasSupport: false, hasContradiction: false });
    const supported = createEvidenceState({ hasSupport: true, hasContradiction: false });
    const contradicted = createEvidenceState({ hasSupport: false, hasContradiction: true });
    const conflict = createEvidenceState({ hasSupport: true, hasContradiction: true });

    expect(unknown).toEqual({ hasSupport: false, hasContradiction: false, state: "unknown" });
    expect(supported).toEqual({ hasSupport: true, hasContradiction: false, state: "supported" });
    expect(contradicted).toEqual({
      hasSupport: false,
      hasContradiction: true,
      state: "contradicted",
    });
    expect(conflict).toEqual({ hasSupport: true, hasContradiction: true, state: "conflict" });

    for (const s of [unknown, supported, contradicted, conflict]) {
      expect(isEvidenceStateConsistent(s)).toBe(true);
      expect(validateEvidenceState(s).valid).toBe(true);
    }

    expect(deriveEvidenceStateLabel(false, false)).toBe("unknown");
    expect(deriveEvidenceStateLabel(true, false)).toBe("supported");
    expect(deriveEvidenceStateLabel(false, true)).toBe("contradicted");
    expect(deriveEvidenceStateLabel(true, true)).toBe("conflict");
  });

  test("rejects inconsistent label vs Boolean dimensions", () => {
    const inconsistent: EvidenceState = {
      hasSupport: true,
      hasContradiction: true,
      state: "supported",
    };
    expect(isEvidenceStateConsistent(inconsistent)).toBe(false);
    const result = validateEvidenceState(inconsistent);
    expect(result.valid).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain("inconsistent-evidence-state");
  });

  test("distinguishes missing evidence from negative evidence (evidence of absence)", () => {
    // Missing / unobserved evidence yields unknown (F,F) with an explicit gap, never contradicted (F,T).
    const missingState = evidenceStateFromObservationIds({
      supportingObservationIds: [],
      contradictingObservationIds: [],
    });
    expect(missingState).toEqual({ hasSupport: false, hasContradiction: false, state: "unknown" });

    // Explicit contradicting observation (evidence of absence / refuting artifact) yields contradicted (F,T).
    const refutedState = evidenceStateFromObservationIds({
      supportingObservationIds: [],
      contradictingObservationIds: ["obs_refuting_patch"],
    });
    expect(refutedState).toEqual({
      hasSupport: false,
      hasContradiction: true,
      state: "contradicted",
    });
  });

  test("preserves contradictions on hypotheses and blocks silent resolution or unsupported confirmation", () => {
    const qualitative = createQualitativeUncertainty({
      qualitativeLevel: "hypothesis",
      rationale: "Conflicting configuration and manifest observations remain unresolved.",
      unavailableReason: "No calibrated statistical model exists in M3.1A.",
    });

    const contestedHypothesis: HypothesisRecord = {
      kind: "hypothesis",
      hypothesisId: deriveHypothesisId({
        missionId: "mission-1",
        runId: "run-1",
        domainId: "cve-research-applicability",
        questionId: "q-applicable",
        statementKey: "component-affected",
      }),
      missionId: "mission-1",
      runId: "run-1",
      domainId: "cve-research-applicability",
      questionId: "q-applicable",
      missionFamily: "blue-teaming",
      statement: "Target component is affected under active deployment settings.",
      domainLabel: null,
      status: "contested",
      evidenceState: createEvidenceState({ hasSupport: true, hasContradiction: true }),
      supportingObservationIds: ["obs_1"],
      contradictingObservationIds: ["obs_2"],
      evidenceRefs: [REF_A, REF_B],
      gaps: [],
      uncertainty: qualitative,
      attribution: MODEL_ATTR,
      limitations: ["Contradicting config observation preserved without arbitrary resolution."],
      createdAt: NOW,
      updatedAt: NOW,
    };

    expect(validateHypothesisRecord(contestedHypothesis).valid).toBe(true);

    // Silently marking a conflicted hypothesis as "supported" or "refuted" must fail validation.
    const resolvedArbitrarily = validateHypothesisRecord({
      ...contestedHypothesis,
      status: "supported",
    });
    expect(resolvedArbitrarily.valid).toBe(false);
    expect(resolvedArbitrarily.issues.map((i) => i.code)).toContain(
      "unacknowledged-evidence-conflict",
    );

    // Assessment revision cannot claim "confirmed" when evidence is in conflict or missing prerequisites.
    const rev1Id = deriveAssessmentRevisionId({
      missionId: "mission-1",
      runId: "run-1",
      hypothesisId: contestedHypothesis.hypothesisId,
      revisionNumber: 1,
      previousRevisionId: null,
    });
    const badConfirmation: AssessmentRevisionRecord = {
      kind: "assessment-revision",
      revisionId: rev1Id,
      missionId: "mission-1",
      runId: "run-1",
      domainId: "cve-research-applicability",
      domainRevision: "0.2",
      dcsVersion: "0.1",
      questionId: "q-applicable",
      missionFamily: "purple-teaming",
      hypothesisId: contestedHypothesis.hypothesisId,
      previousRevisionId: null,
      revisionNumber: 1,
      certainty: "confirmed",
      evidenceState: createEvidenceState({ hasSupport: true, hasContradiction: true }),
      uncertainty: qualitative,
      supportingObservationIds: ["obs_1"],
      contradictingObservationIds: ["obs_2"],
      heuristicEvaluationIds: [],
      evidenceRefs: [REF_A, REF_B],
      missingPrerequisites: [],
      gaps: [],
      linkedClaimId: null,
      rationale: "Attempting premature confirmation despite contradiction.",
      limitations: [],
      attribution: MODEL_ATTR,
      recordedAt: NOW,
    };
    const revCheck = validateAssessmentRevisionRecord(badConfirmation);
    expect(revCheck.valid).toBe(false);
    expect(revCheck.issues.map((i) => i.code)).toContain("unsupported-confirmation");

    // Chained append-only revision 2 referencing revision 1 succeeds when certainty is honest.
    const rev1Valid = validateAssessmentRevisionRecord({
      ...badConfirmation,
      certainty: "unknown",
    });
    expect(rev1Valid.valid).toBe(true);

    const rev2Id = deriveAssessmentRevisionId({
      missionId: "mission-1",
      runId: "run-1",
      hypothesisId: contestedHypothesis.hypothesisId,
      revisionNumber: 2,
      previousRevisionId: rev1Id,
    });
    const rev2Valid = validateAssessmentRevisionRecord({
      ...badConfirmation,
      revisionId: rev2Id,
      previousRevisionId: rev1Id,
      revisionNumber: 2,
      certainty: "hypothesis",
    });
    expect(rev2Valid.valid).toBe(true);
  });
});

describe("Computation status vs evidence state separation and graceful degradation", () => {
  test("keeps computation errors, inapplicability and unavailable models separate from evidence states", () => {
    expect(COMPUTATION_STATUSES).toContain("inapplicable");
    expect(COMPUTATION_STATUSES).toContain("missing-observations");
    expect(COMPUTATION_STATUSES).toContain("insufficient-evidence");
    expect(COMPUTATION_STATUSES).toContain("unavailable-model");
    expect(COMPUTATION_STATUSES).toContain("invalid-input");
    expect(COMPUTATION_STATUSES).toContain("optional-subsystem-failed");
    expect(COMPUTATION_STATUSES).toContain("policy-violation");
    expect(COMPUTATION_STATUSES).toContain("integrity-violation");

    // Only policy/integrity violations are mandatory blockers; optional failures degrade gracefully.
    expect(isMandatoryBlockingStatus("policy-violation")).toBe(true);
    expect(isMandatoryBlockingStatus("integrity-violation")).toBe(true);
    expect(isMandatoryBlockingStatus("optional-subsystem-failed")).toBe(false);
    expect(isMandatoryBlockingStatus("unavailable-model")).toBe(false);
    expect(isMandatoryBlockingStatus("inapplicable")).toBe(false);
    expect(isMandatoryBlockingStatus("missing-observations")).toBe(false);

    const inputDigest = digestReasoningPayload({ heuristic: "py-line-guard-v1", features: [] });
    const baseEval: HeuristicEvaluationResult = {
      kind: "heuristic-evaluation",
      evaluationId: deriveHeuristicEvaluationId({
        missionId: "mission-1",
        runId: "run-1",
        domainId: "source-code-review",
        heuristicId: "py-line-guard-v1",
        heuristicVersion: "1.0.0",
        inputDigest,
      }),
      missionId: "mission-1",
      runId: "run-1",
      domainId: "source-code-review",
      heuristicId: "py-line-guard-v1",
      heuristicVersion: "1.0.0",
      status: "inapplicable",
      evidenceState: null,
      supportingObservationIds: [],
      contradictingObservationIds: [],
      inputFeatureIds: [],
      evidenceRefs: [REF_A],
      gaps: [
        {
          kind: "unsupported-representation",
          code: "unsupported-language",
          description: "Target artifact is Rust; py-line-guard-v1 applies only to Python.",
        },
      ],
      measurement: null,
      evaluationMode: "deterministic-heuristic",
      interpretation: "Heuristic inapplicable to non-Python source file.",
      assumptions: ["Requires space-indented Python source text."],
      applicabilityConditions: ["language === 'python'"],
      limitations: ["No code execution or semantic dataflow analysis performed."],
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
    };

    expect(validateHeuristicEvaluationResult(baseEval).valid).toBe(true);

    // Collapsing an inapplicable or failed computation into an EvidenceState MUST be rejected.
    const collapsedIntoContradicted = validateHeuristicEvaluationResult({
      ...baseEval,
      status: "invalid-input",
      evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: true }),
    });
    expect(collapsedIntoContradicted.valid).toBe(false);
    expect(collapsedIntoContradicted.issues.map((i) => i.code)).toContain(
      "error-collapsed-into-evidence-state",
    );

    const collapsedIntoUnknown = validateHeuristicEvaluationResult({
      ...baseEval,
      status: "optional-subsystem-failed",
      evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: false }),
    });
    expect(collapsedIntoUnknown.valid).toBe(false);
    expect(collapsedIntoUnknown.issues.map((i) => i.code)).toContain(
      "error-collapsed-into-evidence-state",
    );

    // Deterministic calculation claiming LLM calls is rejected.
    const deterministicWithLlm = validateHeuristicEvaluationResult({
      ...baseEval,
      computationalMetadata: { ...baseEval.computationalMetadata, llmCallsUsed: 1 },
    });
    expect(deterministicWithLlm.valid).toBe(false);
    expect(deterministicWithLlm.issues.map((i) => i.code)).toContain(
      "deterministic-computation-used-llm",
    );
  });

  test("validates stable ReasoningResultEnvelope across all four mission families", () => {
    expect(MISSION_FAMILIES).toEqual([
      "red-teaming",
      "penetration-testing",
      "blue-teaming",
      "purple-teaming",
    ]);

    const inputDigest = digestReasoningPayload({ refs: [REF_A] });
    for (const family of MISSION_FAMILIES) {
      const envelope: ReasoningResultEnvelope = {
        kind: "reasoning-result",
        resultId: deriveReasoningResultId({
          missionId: "mission-1",
          runId: "run-1",
          algorithmId: "example-symbolic-check",
          algorithmVersion: "0.1.0",
          inputDigest,
        }),
        missionId: "mission-1",
        runId: "run-1",
        domainId: "general-security-assessment",
        missionFamily: family,
        algorithm: {
          algorithmId: "example-symbolic-check",
          version: "0.1.0",
          category: "symbolic",
        },
        status: "computed",
        evaluationMode: "deterministic-symbolic",
        inputRefs: [{ nodeKind: "evidence", nodeId: REF_A.evidenceId, relation: "evaluated-from" }],
        evidenceRefs: [REF_A],
        evidenceState: createEvidenceState({ hasSupport: true, hasContradiction: false }),
        measurement: {
          value: 2,
          unit: "matched-conditions",
          scaleDescription: "Count of satisfied deterministic preconditions (not a probability).",
        },
        uncertainty: createQualitativeUncertainty({
          qualitativeLevel: "evidence-backed",
          rationale: "Two deterministic preconditions satisfied on inspected artifacts.",
          unavailableReason: "No calibrated statistical model configured.",
        }),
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
      };
      expect(validateReasoningResultEnvelope(envelope).valid).toBe(true);
    }
  });
});

describe("Observation attribution, provenance and evidence dependency metadata", () => {
  test("distinguishes deterministic, operator and model-generated observations and blocks spoofing", () => {
    expect(validateObservationAttribution(DET_ATTR).valid).toBe(true);
    expect(validateObservationAttribution(OP_ATTR).valid).toBe(true);
    expect(validateObservationAttribution(MODEL_ATTR).valid).toBe(true);
    expect(validateObservationAttribution(MOCK_ATTR).valid).toBe(true);

    // Model runtime output masquerading as deterministic or operator MUST be rejected.
    const expectedHal = {
      actorKind: "model" as const,
      role: "hal" as const,
      adapterId: MODEL_ATTR.adapterId,
      providerKind: "provider" as const,
      modelIdentity: "glm-5.4",
      syntheticMock: false,
    };

    const spoofDet = validateObservationAttribution(DET_ATTR, expectedHal);
    expect(spoofDet.valid).toBe(false);
    expect(spoofDet.issues.map((i) => i.code)).toContain("attribution-source-spoofing");

    const spoofOp = validateObservationAttribution(OP_ATTR, expectedHal);
    expect(spoofOp.valid).toBe(false);
    expect(spoofOp.issues.map((i) => i.code)).toContain("attribution-source-spoofing");

    // Wrong model identity rejected.
    const spoofModel = validateObservationAttribution(
      { ...MODEL_ATTR, modelIdentity: "other-model" },
      expectedHal,
    );
    expect(spoofModel.valid).toBe(false);
    expect(spoofModel.issues.map((i) => i.code)).toContain("attribution-identity-mismatch");

    // Unlabeled mock rejected.
    const unlabeledMock = validateObservationAttribution({
      ...MOCK_ATTR,
      syntheticMock: false,
    });
    expect(unlabeledMock.valid).toBe(false);
    expect(unlabeledMock.issues.map((i) => i.code)).toContain("unlabeled-mock-observation");

    // runtimeVerified is a trust stamp: self-asserted without a trusted runtime identity it is rejected.
    const selfAsserted = validateObservationAttribution({ ...MODEL_ATTR, runtimeVerified: true });
    expect(selfAsserted.valid).toBe(false);
    expect(selfAsserted.issues.map((i) => i.code)).toContain(
      "self-asserted-runtime-verification",
    );
  });

  test("enforces provenance attribution and rejects self-derivation cycles", () => {
    const validObs = makeObservation();
    expect(validateObservationRecord(validObs).valid).toBe(true);

    // Deterministic observation with zero evidenceRefs and zero derivedFrom fails.
    const ungrounded = validateObservationRecord(
      makeObservation({ evidenceRefs: [], derivedFrom: [] }),
    );
    expect(ungrounded.valid).toBe(false);
    expect(ungrounded.issues.map((i) => i.code)).toContain("missing-evidence-provenance");

    // Derived observation without originating evidenceRefs fails.
    const derivedMissingOrigin = validateObservationRecord(
      makeObservation({
        evidenceRefs: [],
        derivedFrom: [{ nodeKind: "observation", nodeId: "obs_parent", relation: "derived-from" }],
      }),
    );
    expect(derivedMissingOrigin.valid).toBe(false);
    expect(derivedMissingOrigin.issues.map((i) => i.code)).toContain(
      "missing-originating-evidence-ref",
    );

    // Self-derivation loop fails (DAG-compatible local invariant).
    const selfDerived = validateObservationRecord(
      makeObservation({
        derivedFrom: [
          { nodeKind: "observation", nodeId: validObs.observationId, relation: "derived-from" },
        ],
      }),
    );
    expect(selfDerived.valid).toBe(false);
    expect(selfDerived.issues.map((i) => i.code)).toContain("self-derivation-cycle");
  });

  test("represents unknown, shared-source, duplicate and justified-independence dependencies", () => {
    const baseDep = (
      overrides: Partial<EvidenceDependencyRecord>,
    ): EvidenceDependencyRecord => ({
      kind: "evidence-dependency",
      dependencyId: deriveDependencyRecordId({
        missionId: "mission-1",
        runId: "run-1",
        subjectKind: "observation",
        subjectId: "obs_1",
        relatedKind: "observation",
        relatedId: "obs_2",
        relation: overrides.relation ?? "unknown-dependency",
      }),
      missionId: "mission-1",
      runId: "run-1",
      subjectKind: "observation",
      subjectId: "obs_1",
      relatedKind: "observation",
      relatedId: "obs_2",
      relation: "unknown-dependency",
      statisticalStatus: "unknown",
      correlation: "unknown",
      justification: null,
      sharedEvidenceIds: [],
      recordedAt: NOW,
      ...overrides,
    });

    // Unknown dependency status is valid and distinct from explicit independence.
    expect(validateEvidenceDependencyRecord(baseDep({})).valid).toBe(true);

    // Shared evidence source requires sharedEvidenceIds and does NOT assume perfect correlation.
    const sharedSource = baseDep({
      relation: "shared-evidence-source",
      statisticalStatus: "dependent",
      correlation: "unmodeled",
      sharedEvidenceIds: [REF_A.evidenceId],
    });
    expect(validateEvidenceDependencyRecord(sharedSource).valid).toBe(true);

    // Explicit independence WITHOUT justification is rejected.
    const unjustifiedIndep = validateEvidenceDependencyRecord(
      baseDep({
        relation: "explicit-independence",
        statisticalStatus: "independent",
        justification: null,
      }),
    );
    expect(unjustifiedIndep.valid).toBe(false);
    expect(unjustifiedIndep.issues.map((i) => i.code)).toContain("unjustified-independence");

    // Explicit independence WITH documented justification is valid.
    const justifiedIndep = validateEvidenceDependencyRecord(
      baseDep({
        relation: "explicit-independence",
        statisticalStatus: "conditionally-independent",
        justification: "Measured by independent lab sensors with disjoint upstream artifacts.",
      }),
    );
    expect(justifiedIndep.valid).toBe(true);

    // Duplicate observation cannot claim statistical independence.
    const dupIndep = validateEvidenceDependencyRecord(
      baseDep({
        relation: "duplicate-observation",
        statisticalStatus: "independent",
        correlation: "identical-duplicate",
        justification: "Attempted override",
      }),
    );
    expect(dupIndep.valid).toBe(false);
    expect(dupIndep.issues.map((i) => i.code)).toContain("contradictory-dependency-status");

    // Self-dependency loop rejected.
    const selfLoop = validateEvidenceDependencyRecord(
      baseDep({ subjectId: "obs_1", relatedId: "obs_1" }),
    );
    expect(selfLoop.valid).toBe(false);
    expect(selfLoop.issues.map((i) => i.code)).toContain("self-dependency-cycle");
  });
});

describe("Uncertainty representations and absence of invented probability defaults", () => {
  test("qualitative and unavailable helpers produce null probabilities with zero fabricated defaults", () => {
    const qual = createQualitativeUncertainty({
      qualitativeLevel: "heuristic",
      rationale: "Line-level guard heuristic fired on Python source file.",
      unavailableReason: "No empirically calibrated model exists for py-line-guard-v1.",
    });
    expect(qual.probabilityAvailable).toBe(false);
    expect(qual.probability).toBeNull();
    expect(validateUncertaintyRepresentation(qual).valid).toBe(true);

    const unavail = createUnavailableUncertainty({
      reasonCode: "unavailable-model",
      reason: "Statistical calibration model has not been trained or approved.",
    });
    expect(unavail.probabilityAvailable).toBe(false);
    expect(unavail.probability).toBeNull();
    expect(validateUncertaintyRepresentation(unavail).valid).toBe(true);
  });

  test("rejects fabricated probabilities, implicit priors and uncalibrated empirical claims", () => {
    // Smuggled numeric probability in qualitative mode is rejected.
    const smuggled = validateUncertaintyRepresentation({
      mode: "qualitative",
      probabilityAvailable: false,
      probability: 0.75 as unknown as null,
      qualitativeLevel: "heuristic",
      rationale: "Fake confidence percentage.",
      unavailableReason: "None",
    });
    expect(smuggled.valid).toBe(false);
    expect(smuggled.issues.map((i) => i.code)).toContain(
      "fabricated-probability-in-qualitative-mode",
    );

    // Experimental probability without parameterProvenance or limitations is rejected.
    const implicitPrior: UncertaintyRepresentation = {
      mode: "experimental",
      probabilityAvailable: true,
      probability: 0.5,
      calibrated: false,
      modelVersion: {
        modelId: "exp-model",
        version: "0.1.0",
        lifecycleState: "candidate",
        parameterDigest: PARAM_DIGEST,
      },
      parameterProvenance: "",
      assumptions: [],
      limitations: [],
    };
    const expCheck = validateUncertaintyRepresentation(implicitPrior);
    expect(expCheck.valid).toBe(false);
    expect(expCheck.issues.map((i) => i.code)).toContain("missing-parameter-provenance");
    expect(expCheck.issues.map((i) => i.code)).toContain("missing-experimental-limitations");

    // Out-of-range probability rejected.
    const outOfRange = validateUncertaintyRepresentation({
      ...implicitPrior,
      probability: 1.25,
      parameterProvenance: "lab-seed-v1",
      limitations: ["Uncalibrated experimental score."],
    });
    expect(outOfRange.valid).toBe(false);
    expect(outOfRange.issues.map((i) => i.code)).toContain("invalid-probability-range");

    // Valid empirically evaluated probability requires cohort, calibrationReportId and provenance.
    const validEmpirical: UncertaintyRepresentation = {
      mode: "empirically-evaluated",
      probabilityAvailable: true,
      probability: 0.42,
      calibrated: true,
      modelVersion: {
        modelId: "phishing-calibrator",
        version: "1.0.0",
        lifecycleState: "approved-production",
        parameterDigest: PARAM_DIGEST,
      },
      cohort: {
        missionFamily: "blue-teaming",
        domainId: "phishing-website-analysis",
        cohortId: "cohort-2026-q4",
        datasetVersion: "v1",
      },
      calibrationReportId: "cal_000000000000000000000001",
      parameterProvenance: "offline-calibration-run-001",
      assumptions: ["Cohort distribution matches evaluation domain."],
      limitations: ["Not transferable to unrelated mission families."],
    };
    expect(validateUncertaintyRepresentation(validEmpirical).valid).toBe(true);

    // Retired statistical model rejected for empirical probabilities.
    const retiredCheck = validateUncertaintyRepresentation({
      ...validEmpirical,
      modelVersion: { ...validEmpirical.modelVersion, lifecycleState: "retired" },
    });
    expect(retiredCheck.valid).toBe(false);
    expect(retiredCheck.issues.map((i) => i.code)).toContain("retired-statistical-model");
  });
});

describe("Stable serialization, identifiers and M0–M2 contract compatibility", () => {
  test("produces deterministic IDs and canonical JSON independent of property insertion order", () => {
    const obsA = makeObservation();
    const obsB: ObservationRecord = {
      recordedAt: obsA.recordedAt,
      limitations: obsA.limitations,
      synthetic: obsA.synthetic,
      attribution: obsA.attribution,
      derivedFrom: obsA.derivedFrom,
      evidenceRefs: obsA.evidenceRefs,
      unit: obsA.unit,
      observedValue: obsA.observedValue,
      basis: obsA.basis,
      statement: obsA.statement,
      propositionKey: obsA.propositionKey,
      domainId: obsA.domainId,
      runId: obsA.runId,
      missionId: obsA.missionId,
      observationId: obsA.observationId,
      kind: obsA.kind,
    };

    expect(serializeReasoningRecord(obsA)).toBe(serializeReasoningRecord(obsB));
    expect(digestReasoningPayload(obsA)).toBe(digestReasoningPayload(obsB));

    // Feature ID derivation is deterministic and independent of sourceObservationIds order.
    const feat1 = deriveFeatureId({
      missionId: "mission-1",
      runId: "run-1",
      domainId: "cve-research-applicability",
      featureName: "version-in-range",
      schemaVersion: "1.0",
      normalizerId: "semver-normalizer",
      normalizerVersion: "1.0.0",
      sourceObservationIds: ["obs_b", "obs_a"],
    });
    const feat2 = deriveFeatureId({
      missionId: "mission-1",
      runId: "run-1",
      domainId: "cve-research-applicability",
      featureName: "version-in-range",
      schemaVersion: "1.0",
      normalizerId: "semver-normalizer",
      normalizerVersion: "1.0.0",
      sourceObservationIds: ["obs_a", "obs_b"],
    });
    expect(feat1).toBe(feat2);
    expect(feat1.startsWith("feat_")).toBe(true);
  });

  test("adapts existing M0–M2 EvidenceCitation and EvidenceRecord cleanly", () => {
    const citation: EvidenceCitation = {
      evidenceId: "ev_000000000000000000000001",
      contentHash: DIGEST_A,
      locator: "/component/version",
      role: "component-manifest",
    };
    const adaptedFromCitation = evidenceReferenceFromCitation(citation, "src-a");
    expect(adaptedFromCitation).toEqual(REF_A);

    const evidenceRecord: EvidenceRecord = {
      evidenceId: "ev_000000000000000000000001",
      missionId: "mission-1",
      runId: "run-1",
      artifactKind: "component-manifest",
      mediaType: "application/json",
      basis: "observed",
      synthetic: true,
      trustClass: "untrusted-artifact",
      contentHash: DIGEST_A,
      byteLength: 33,
      rawContent: '{"component":{"version":"1.2.3"}}',
      provenance: {
        sourceId: "src-a",
        sourcePath: "/fixtures/manifest.json",
        sourceRevision: null,
        acquisitionMethod: "local-fixture-read",
        capturedAt: null,
        ingestedAt: NOW,
        derivationLinks: [],
        relationships: [],
      },
    };
    const adaptedFromRecord = evidenceReferenceFromRecord(
      evidenceRecord,
      "/component/version",
      "component-manifest",
    );
    expect(adaptedFromRecord).toEqual(REF_A);
  });

  test("validates NormalizedFeatureRecord and HeuristicDefinition", () => {
    const feature: NormalizedFeatureRecord = {
      kind: "normalized-feature",
      featureId: "feat_000000000000000000000001",
      missionId: "mission-1",
      runId: "run-1",
      domainId: "source-code-review",
      featureName: "has-unguarded-sink",
      schemaVersion: "1.0",
      valueKind: "boolean",
      value: true,
      unit: null,
      sourceObservationIds: ["obs_1"],
      evidenceRefs: [REF_A],
      normalizer: {
        algorithmId: "code-feature-norm",
        version: "1.0.0",
        category: "normalizer",
      },
      status: "computed",
      assumptions: ["Static text only."],
      limitations: ["Does not trace runtime control flow."],
      recordedAt: NOW,
    };
    expect(validateNormalizedFeatureRecord(feature).valid).toBe(true);

    // Uncomputed feature must not carry a fabricated default value.
    const uncomputedWithValue = validateNormalizedFeatureRecord({
      ...feature,
      status: "missing-observations",
      value: false,
    });
    expect(uncomputedWithValue.valid).toBe(false);
    expect(uncomputedWithValue.issues.map((i) => i.code)).toContain(
      "value-present-on-uncomputed-feature",
    );

    const heuristicDef: HeuristicDefinition = {
      kind: "heuristic-definition",
      heuristicId: "py-line-guard-v1",
      version: "1.0.0",
      name: "Python line-level guard check",
      domainId: "source-code-review",
      missionFamilies: ["penetration-testing", "blue-teaming", "purple-teaming", "red-teaming"],
      description: "Checks whether a declared guard line precedes a declared sink.",
      requiredFeatureNames: ["has-unguarded-sink"],
      applicabilityConditions: ["language === 'python'"],
      assumptions: ["Space-indented single-file text."],
      limitations: ["Heuristic only; never confirms exploitability or code safety."],
      outputSemantics: "Produces a four-valued heuristic indicator, never a confirmed finding.",
    };
    expect(validateHeuristicDefinition(heuristicDef).valid).toBe(true);
  });
});
