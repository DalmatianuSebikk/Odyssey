/**
 * M3.2B — authorized knowledge workflow: hypotheses, immutable assessment
 * revisions, relationships, prediction targets, predictions, verified
 * outcomes and corrections persisted through CHANDRA validation into
 * MONOLITH, entirely offline (the no-network tripwire is preloaded).
 */
import { describe, expect, test } from "bun:test";
import {
  hashCanonicalValue,
  resolveEffectiveOutcome,
  resolveEvaluationEligibility,
  sha256Digest,
  type AssessmentRevisionRecord,
  type EvidenceRecord,
  type EvidenceReference,
  type HypothesisRecord,
  type MissionRecord,
  type ObservationRecord,
  type PredictionRecord,
  type PredictionTargetRecord,
  type RunRecord,
  type VerifiedOutcomeRecord,
} from "../../src/contracts/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import {
  KNOWLEDGE_DOMAIN_ID,
  KNOWLEDGE_DOMAIN_REVISION,
  KnowledgeWorkflowError,
  OdysseyHarness,
  createDefaultMockHalRuntime,
  type KnowledgeRequest,
} from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const BASE = Date.parse("2026-12-15T10:00:00.000Z");
const DOMAIN = "operator-knowledge";

const EVIDENCE: Record<string, string> = {
  ev_support: '{"finding":"public-listener"}',
  ev_contradict: '{"finding":"internal-only-listener"}',
  ev_outcome: '{"scan":"public-port-open"}',
};

function evidenceOf(evidenceId: string, tick: number): EvidenceRecord {
  const raw = EVIDENCE[evidenceId] ?? "";
  const at = new Date(BASE + tick * 60_000).toISOString();
  return {
    evidenceId,
    missionId: world.missionId,
    runId: world.sourceRunId,
    artifactKind: "inventory",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash: sha256Digest(raw),
    byteLength: raw.length,
    rawContent: raw,
    provenance: {
      sourceId: `${evidenceId}.json`,
      sourcePath: `/synthetic/${evidenceId}.json`,
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: at,
      derivationLinks: [],
      relationships: [],
    },
  };
}

function ref(evidenceId: string): EvidenceReference {
  const record = world.store.getEvidence(world.missionId, evidenceId);
  if (!record) throw new Error(`evidence ${evidenceId} missing`);
  return { evidenceId, contentHash: record.contentHash, locator: "/finding", sourceId: record.provenance.sourceId };
}

function observation(observationId: string, statement: string, evidenceId: string): ObservationRecord {
  const evidenceRef = ref(evidenceId);
  return {
    kind: "observation",
    observationId,
    missionId: world.missionId,
    runId: world.sourceRunId,
    domainId: DOMAIN,
    propositionKey: `proposition.${observationId}`,
    statement,
    basis: "observed",
    observedValue: statement,
    unit: null,
    evidenceRefs: [evidenceRef],
    derivedFrom: [{ nodeKind: "evidence", nodeId: evidenceId, relation: "derived-from" }],
    attribution: {
      sourceKind: "deterministic",
      producerId: "odyssey.test.knowledge-workflow",
      algorithmId: "fixture-reader",
      algorithmVersion: "1.0.0",
      inputDigest: evidenceRef.contentHash,
    },
    synthetic: true,
    limitations: [],
    recordedAt: new Date(BASE).toISOString(),
  };
}

interface World {
  readonly store: MonolithStore;
  readonly supervisor: ChandraSupervisor;
  readonly harness: OdysseyHarness;
  readonly missionId: string;
  readonly sourceRunId: string;
  readonly clock: () => string;
}

let world: World;

function openWorld(missionId = "mission-knowledge", missionFamily: "blue-teaming" | null = "blue-teaming", store?: MonolithStore): World {
  const owned = store ?? new MonolithStore({ dbPath: ":memory:" });
  let tick = 0;
  const clock = (): string => new Date(BASE + tick++ * 60_000).toISOString();
  const mission: MissionRecord = {
    missionId,
    title: "Knowledge workflow",
    objective: "Verify the authorized knowledge lifecycle",
    createdAt: clock(),
    updatedAt: clock(),
    ...(missionFamily === null ? {} : { missionFamily }),
  };
  owned.createMission(mission);
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: ["/synthetic"] }));
  const registry = createDefaultDomainRegistry();
  const harness = new OdysseyHarness({ store: owned, supervisor, registry, halRuntime: createDefaultMockHalRuntime(registry), now: clock });
  return { store: owned, supervisor, harness, missionId, sourceRunId: `run-source-${missionId}`, clock };
}

function pinned() {
  return {
    domainId: "fixture-ingest",
    domainRevision: "1.0.0",
    dcsVersion: "test",
    questionId: "ingest",
    limits: { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 },
    allowedCapabilities: [],
    effectiveSettingsHash: hashCanonicalValue({ limits: { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 }, allowedCapabilities: [] }),
  };
}

function transition(run: RunRecord, toState: RunRecord["state"]): void {
  const decision = world.supervisor.authorizeRunTransition({
    missionId: run.missionId,
    run,
    toState,
    reasonCode: "test-transition",
    reason: "test",
    now: world.clock(),
  });
  if (!decision.allowed || !decision.transition) {
    throw new Error(`transition to ${toState} denied: ${"code" in decision ? decision.code : "unspecified"}`);
  }
  world.store.commitAuthorizedTransition({ transition: decision.transition });
}

/** A completed source run holding evidence and two observations that a knowledge session may cite. */
function openWorldWithSource(
  missionId = "mission-knowledge",
  missionFamily: "blue-teaming" | null = "blue-teaming",
  store?: MonolithStore,
): World {
  const next = openWorld(missionId, missionFamily, store);
  world = next;
  const createdAt = next.clock();
  const sourceRunId = `run-source-${missionId}`;
  const run: RunRecord = {
    runId: sourceRunId,
    missionId,
    parentRunId: null,
    state: "pending",
    pinned: pinned(),
    createdAt,
    updatedAt: createdAt,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
  };
  next.store.createRun(run);
  transition(run, "running");
  for (const evidenceId of Object.keys(EVIDENCE)) {
    next.store.ingestEvidence(missionId, sourceRunId, evidenceOf(evidenceId, 0));
  }
  next.store.recordReasoningRecords({
    missionId,
    runId: sourceRunId,
    records: [
      observation("obs_support", "A public listener was observed.", "ev_support"),
      observation("obs_contradict", "Only an internal listener was observed.", "ev_contradict"),
    ],
  });
  transition(next.store.getRun(missionId, sourceRunId)!, "completed");
  return next;
}

function request(actions: KnowledgeRequest["actions"], evidenceIds: readonly string[] = [], overrides: Partial<KnowledgeRequest> = {}): KnowledgeRequest {
  return {
    missionId: world.missionId,
    operatorId: "operator-1",
    questionId: "q-exposure",
    missionFamily: "blue-teaming",
    locatorSyntax: "json-pointer",
    evidence: evidenceIds.map((evidenceId) => ({ evidenceId })),
    actions,
    ...overrides,
  };
}

function ledger<T extends VerifiedOutcomeRecord | PredictionRecord>(kind: "verified-outcome" | "prediction-record"): T[] {
  return world.store.listKnowledgeRecords(world.missionId, kind) as T[];
}

function revisionsOf(hypothesisId: string): AssessmentRevisionRecord[] {
  return world.store
    .listReasoningRecords(world.missionId)
    .filter((record): record is AssessmentRevisionRecord => record.kind === "assessment-revision" && record.hypothesisId === hypothesisId)
    .sort((a, b) => a.revisionNumber - b.revisionNumber);
}

function hypotheses(): HypothesisRecord[] {
  return hypothesesIn(world.missionId);
}

function hypothesesIn(missionId: string): HypothesisRecord[] {
  return world.store.listReasoningRecords(missionId).filter((record): record is HypothesisRecord => record.kind === "hypothesis");
}

function capture(run: () => unknown): KnowledgeWorkflowError {
  try {
    run();
  } catch (error) {
    if (error instanceof KnowledgeWorkflowError) return error;
    throw error;
  }
  throw new Error("expected the knowledge workflow to reject the request");
}

const H1_STATEMENT = "Component A is exposed to the public internet.";
const H2_STATEMENT = "Component A is reachable only from the internal network.";
const EVENT = "Component A answers on a public TCP port within 30 days.";

describe("knowledge workflow — full authorized lifecycle", () => {
  test("hypotheses, revisions, relationships, targets, predictions, outcomes and corrections persist in order", () => {
    openWorldWithSource();
    const { store, harness } = world;

    // Hypotheses receive stable identities independent of the recording session.
    const first = harness.recordKnowledge(request([{ type: "hypothesis", statement: H1_STATEMENT }]));
    const h1 = first.hypothesisIds[0]!;
    const second = harness.recordKnowledge(request([{ type: "hypothesis", statement: H2_STATEMENT, domainLabel: "network" }]));
    const h2 = second.hypothesisIds[0]!;
    expect(h1).not.toBe(h2);
    expect(h1.startsWith("hyp_")).toBe(true);
    expect(first.runId).not.toBe(second.runId);
    for (const [index, result] of [first, second].entries()) {
      const run = store.getRun(world.missionId, result.runId)!;
      expect(run.state).toBe("completed");
      expect(run.pinned.domainId).toBe(KNOWLEDGE_DOMAIN_ID);
      expect(run.pinned.domainRevision).toBe(KNOWLEDGE_DOMAIN_REVISION);
      expect(run.pinned.allowedCapabilities).toEqual([]);
      // Each session descends from the latest terminal run of its mission.
      expect(run.parentRunId).toBe(index === 0 ? world.sourceRunId : first.runId);
    }
    // Re-proposing the same proposition is idempotent: the proposition is never rewritten.
    const again = harness.recordKnowledge(request([{ type: "hypothesis", statement: H1_STATEMENT }]));
    expect(again.reasoning.recorded).toHaveLength(0);
    expect(hypotheses()).toHaveLength(2);
    expect(hypotheses().find((h) => h.hypothesisId === h1)?.statement).toBe(H1_STATEMENT);

    // Revision 1: proposed lifecycle, unknown evidence state, no probability.
    harness.recordKnowledge(
      request([
        {
          type: "assessment",
          hypothesisId: h1,
          lifecycle: "under-assessment",
          certainty: "hypothesis",
          rationale: "Assessment opened; nothing observed yet.",
        },
      ]),
    );
    const [r1] = revisionsOf(h1);
    expect(r1?.revisionNumber).toBe(1);
    expect(r1?.previousRevisionId).toBeNull();
    expect(r1?.lifecycle).toBe("under-assessment");
    expect(r1?.evidenceState).toEqual({ hasSupport: false, hasContradiction: false, state: "unknown" });
    expect(r1?.uncertainty.probabilityAvailable).toBe(false);
    expect(r1?.uncertainty.probability).toBeNull();

    // Revision 2: support and contradiction are both preserved as conflict, with attributable evidence.
    harness.recordKnowledge(
      request(
        [
          {
            type: "assessment",
            hypothesisId: h1,
            lifecycle: "under-assessment",
            certainty: "heuristic",
            supportingObservationIds: ["obs_support"],
            contradictingObservationIds: ["obs_contradict"],
            supportingEvidenceIds: ["ev_support"],
            contradictingEvidenceIds: ["ev_contradict"],
            rationale: "Both a public and an internal-only listener were reported.",
          },
        ],
        ["ev_support", "ev_contradict"],
      ),
    );
    const r2 = revisionsOf(h1)[1]!;
    expect(r2.revisionNumber).toBe(2);
    expect(r2.previousRevisionId).toBe(r1?.revisionId);
    expect(r2.evidenceState).toEqual({ hasSupport: true, hasContradiction: true, state: "conflict" });
    expect(r2.supportingObservationIds).toEqual(["obs_support"]);
    expect(r2.contradictingObservationIds).toEqual(["obs_contradict"]);
    expect(r2.supportingEvidenceRefs?.map((reference) => `${reference.evidenceId}:${reference.role}`)).toEqual(["ev_support:supports"]);
    expect(r2.contradictingEvidenceRefs?.map((reference) => `${reference.evidenceId}:${reference.role}`)).toEqual(["ev_contradict:contradicts"]);
    expect(r2.uncertainty.probabilityAvailable).toBe(false);

    // Revision 3: reviewed with an operator-supplied experimental probability; review is not truth.
    harness.recordKnowledge(
      request([
        {
          type: "assessment",
          hypothesisId: h1,
          lifecycle: "reviewed",
          certainty: "heuristic",
          supportingObservationIds: ["obs_support"],
          contradictingObservationIds: ["obs_contradict"],
          rationale: "Reviewed with the conflict left unresolved.",
          probability: { value: 0.35, basis: "Operator judgment from two conflicting reports." },
        },
      ]),
    );
    const revisions = revisionsOf(h1);
    const r3 = revisions[2]!;
    expect(revisions.map((revision) => revision.revisionNumber)).toEqual([1, 2, 3]);
    expect(r3.lifecycle).toBe("reviewed");
    expect(r3.previousRevisionId).toBe(r2.revisionId);
    expect(r3.uncertainty.mode).toBe("experimental");
    expect(r3.uncertainty.mode === "experimental" ? { probability: r3.uncertainty.probability, calibrated: r3.uncertainty.calibrated } : { mode: r3.uncertainty.mode }).toEqual({ probability: 0.35, calibrated: false });
    expect(r3.uncertainty.probabilityAvailable).toBe(true);
    expect(r3.uncertainty.mode === "experimental" && r3.uncertainty.provenance?.kind).toBe("operator-supplied");
    // Historical revisions are immutable: the first revision is unchanged after two more.
    expect(revisionsOf(h1)[0]).toEqual(r1);
    // The hypothesis record keeps its creation state; lifecycle and evidence state live on the head revision.
    const h1Record = hypotheses().find((h) => h.hypothesisId === h1)!;
    expect(h1Record.status).toBe("proposed");
    expect(h1Record.evidenceState.state).toBe("unknown");
    // An identical reassessment of the head is idempotent and does not append a revision.
    const identical = harness.recordKnowledge(
      request([
        {
          type: "assessment",
          hypothesisId: h1,
          lifecycle: "reviewed",
          certainty: "heuristic",
          supportingObservationIds: ["obs_support"],
          contradictingObservationIds: ["obs_contradict"],
          rationale: "Reviewed with the conflict left unresolved.",
          probability: { value: 0.35, basis: "Operator judgment from two conflicting reports." },
        },
      ]),
    );
    expect(identical.reasoning.recorded).toHaveLength(0);
    expect(revisionsOf(h1)).toHaveLength(3);

    // Relationship: competing explanations, with no exclusivity implied.
    harness.recordKnowledge(
      request([{ type: "relationship", fromHypothesisId: h1, toHypothesisId: h2, relation: "competing", rationale: "Both explain the listener reports." }]),
    );
    const relationships = store.listKnowledgeRecords(world.missionId, "hypothesis-relationship");
    expect(relationships).toHaveLength(1);
    const relationship = relationships[0];
    expect(
      relationship?.kind === "hypothesis-relationship"
        ? { from: relationship.fromHypothesisId, to: relationship.toHypothesisId, relation: relationship.relation, domain: relationship.domainId }
        : { kind: relationship?.kind },
    ).toEqual({ from: h1, to: h2, relation: "competing", domain: DOMAIN });

    // Target and a prospective prediction.
    const targetResult = harness.recordKnowledge(
      request([
        {
          type: "target",
          eventDefinition: EVENT,
          evaluationPopulation: "The single deployed instance of component A.",
          verificationCriteria: "External reachability scan confirms an open public TCP port.",
          temporalConditions: "Assessed 30 days after the prediction date.",
          hypothesisId: h1,
        },
      ]),
    );
    const targetId = targetResult.ledgerRecordIds[0]!;
    expect(targetId.startsWith("tgt_")).toBe(true);
    const predictionResult = harness.recordKnowledge(
      request(
        [
          {
            type: "prediction",
            targetId,
            probability: 0.35,
            probabilityBasis: "Operator judgment recorded in the reviewed assessment.",
            temporalMode: "prospective",
            temporalBasis: "Declared before any outcome for this target was recorded.",
            evidenceIds: ["ev_support"],
          },
        ],
        ["ev_support"],
      ),
    );
    const [prediction] = ledger<PredictionRecord>("prediction-record");
    expect(predictionResult.ledgerRecordIds).toEqual([prediction?.predictionId]);
    expect(prediction && {
      targetId: prediction.targetId,
      hypothesisId: prediction.hypothesisId,
      calculationMode: prediction.calculationMode,
      missionFamily: prediction.missionFamily,
      domain: prediction.domainId,
      cohort: prediction.cohort,
    }).toEqual({
      targetId,
      hypothesisId: h1,
      calculationMode: "experimental",
      missionFamily: "blue-teaming",
      domain: DOMAIN,
      cohort: null,
    });
    expect(prediction?.uncertainty.mode === "experimental" ? { probability: prediction.uncertainty.probability, calibrated: prediction.uncertainty.calibrated } : { mode: prediction?.uncertainty.mode }).toEqual({ probability: 0.35, calibrated: false });
    expect(prediction?.uncertainty.probabilityAvailable).toBe(true);
    expect(prediction?.algorithm).toEqual({ algorithmId: "operator-judgment", version: "1.0.0", category: "other" });
    expect(prediction?.modelVersion).toEqual({ modelId: "operator-judgment", version: "1.0.0", lifecycleState: "candidate", parameterDigest: prediction?.modelVersion?.parameterDigest });
    expect(prediction?.temporalIntegrity.mode).toBe("prospective");
    expect(prediction?.evidenceRefs.map((reference) => reference.evidenceId)).toEqual(["ev_support"]);

    // Verified outcome, then corrections that retain every earlier record.
    harness.recordKnowledge(
      request(
        [
          {
            type: "outcome",
            targetId,
            outcomeStatus: "verified-positive",
            verificationSource: "operator-verified-artifact",
            verificationMethod: "Compared the ingress configuration with the network policy.",
            evidenceIds: ["ev_outcome"],
            observedAt: "2026-12-20T10:00:00.000Z",
          },
        ],
        ["ev_outcome"],
      ),
    );
    const original = ledger<VerifiedOutcomeRecord>("verified-outcome")[0]!;
    expect(original && {
      targetId: original.targetId,
      outcomeStatus: original.outcomeStatus,
      verificationKind: original.verificationKind,
      verifiedBy: original.verifiedBy,
      correction: original.correction,
      observedAt: original.observedAt,
      domain: original.domainId,
    }).toEqual({
      targetId,
      outcomeStatus: "verified-positive",
      verificationKind: "operator-declared",
      verifiedBy: "operator-1",
      correction: null,
      observedAt: "2026-12-20T10:00:00.000Z",
      domain: DOMAIN,
    });

    // Once an outcome exists, another prediction can only be retrospective.
    const leaked = capture(() =>
      harness.recordKnowledge(
        request([
          {
            type: "prediction",
            targetId,
            probability: 0.8,
            probabilityBasis: "Looks likely now.",
            temporalMode: "prospective",
            temporalBasis: "Claimed prospective.",
          },
        ]),
      ),
    );
    expect(leaked.code).toBe("validation-rejected");
    expect(leaked.issues.map((issue) => issue.code)).toContain("prospective-prediction-after-outcome");
    expect(ledger("prediction-record")).toHaveLength(1);
    expect(store.getRun(world.missionId, leaked.runId!)?.state).toBe("failed");

    harness.recordKnowledge(
      request([
        {
          type: "prediction",
          targetId,
          probability: 0.8,
          probabilityBasis: "Recorded with the outcome known.",
          temporalMode: "retrospective",
          temporalBasis: "The verified outcome was already recorded when this prediction was made.",
        },
      ]),
    );
    const predictions = ledger<PredictionRecord>("prediction-record");
    expect(predictions).toHaveLength(2);
    // The first prediction keeps its original probability; the later one is a separate record.
    expect(predictions[0]?.uncertainty.probability).toBe(0.35);
    expect(predictions[1]?.uncertainty.probability).toBe(0.8);
    const eligibleFirst = resolveEvaluationEligibility({ prediction: predictions[0]!, outcomes: ledger("verified-outcome") });
    expect(eligibleFirst.prospectiveEvaluation).toBe("eligible");
    expect(eligibleFirst.effectiveOutcomeStatus).toBe("verified-positive");
    const eligibleSecond = resolveEvaluationEligibility({ prediction: predictions[1]!, outcomes: ledger("verified-outcome") });
    expect(eligibleSecond.prospectiveEvaluation).toBe("excluded");
    // Both exclusion reasons are preserved: the declaration is retrospective and the outcome predates it.
    expect(eligibleSecond.exclusionReasons).toEqual(["retrospective-prediction", "outcome-not-later-than-prediction"]);
    expect(eligibleSecond.retrospectiveEvaluation).toBe("eligible");
    expect(eligibleSecond.effectiveOutcomeStatus).toBe("verified-positive");

    // Corrections: disputed, then a verified negative; nothing is deleted.
    harness.recordKnowledge(
      request([
        {
          type: "outcome",
          targetId,
          outcomeStatus: "disputed",
          verificationSource: "operator-verified-artifact",
          verificationMethod: "A second operator disputed the policy reading.",
          correction: { previousOutcomeId: original.outcomeId, reason: "Verification evidence was misread." },
        },
      ]),
    );
    const disputed = ledger<VerifiedOutcomeRecord>("verified-outcome")[1]!;
    expect(disputed.outcomeStatus).toBe("disputed");
    expect(disputed.correction).toEqual({ previousOutcomeId: original.outcomeId, reason: "Verification evidence was misread." });
    const duringDispute = resolveEvaluationEligibility({ prediction: predictions[0]!, outcomes: ledger("verified-outcome") });
    expect(duringDispute.exclusionReasons).toEqual(["outcome-disputed"]);
    expect(duringDispute.effectiveOutcomeId).toBe(disputed.outcomeId);

    harness.recordKnowledge(
      request([
        {
          type: "outcome",
          targetId,
          outcomeStatus: "verified-negative",
          verificationSource: "operator-verified-artifact",
          verificationMethod: "Re-verified against the live ingress configuration.",
          evidenceIds: ["ev_outcome"],
          correction: { previousOutcomeId: disputed.outcomeId, reason: "Dispute resolved by re-verification." },
        },
      ], ["ev_outcome"]),
    );
    const outcomes = ledger<VerifiedOutcomeRecord>("verified-outcome");
    expect(outcomes.map((outcome) => outcome.outcomeStatus)).toEqual(["verified-positive", "disputed", "verified-negative"]);
    expect(outcomes[0]).toEqual(original);
    expect(outcomes[2]?.correction).toEqual({ previousOutcomeId: disputed.outcomeId, reason: "Dispute resolved by re-verification." });
    const effective = resolveEffectiveOutcome(outcomes, targetId);
    expect(effective.ambiguous).toBe(false);
    expect(effective.outcome?.outcomeId).toBe(outcomes[2]?.outcomeId);
    const finalEligibility = resolveEvaluationEligibility({ prediction: predictions[0]!, outcomes });
    expect(finalEligibility.effectiveOutcomeStatus).toBe("verified-negative");
    expect(finalEligibility.prospectiveEvaluation).toBe("eligible");
    // Reproducing the earlier evaluation against the original input records gives the original answer.
    expect(resolveEvaluationEligibility({ prediction: predictions[0]!, outcomes: [original] })).toEqual(eligibleFirst);

    // Correcting an outcome that a later record already corrected is refused.
    const doubleCorrection = capture(() =>
      harness.recordKnowledge(
        request([
          {
            type: "outcome",
            targetId,
            outcomeStatus: "unresolved",
            verificationSource: "operator-verified-artifact",
            verificationMethod: "Late attempt to re-correct the original.",
            correction: { previousOutcomeId: original.outcomeId, reason: "Second correction of the same record." },
          },
        ]),
      ),
    );
    expect(doubleCorrection.issues.map((issue) => issue.code)).toContain("outcome-already-corrected");
    expect(ledger("verified-outcome")).toHaveLength(3);
  });

  test("a target holds one effective outcome: an independent second outcome is refused and a correction replaces the head", () => {
    openWorldWithSource();
    const { store, harness } = world;
    const targetId = harness.recordKnowledge(
      request([{ type: "target", eventDefinition: EVENT, evaluationPopulation: "One instance.", verificationCriteria: "Scan.", temporalConditions: "30 days." }]),
    ).ledgerRecordIds[0]!;
    harness.recordKnowledge(
      request([
        {
          type: "outcome",
          targetId,
          outcomeStatus: "verified-positive",
          verificationSource: "operator-verified-artifact",
          verificationMethod: "Compared the deployed ingress configuration with the network policy.",
          evidenceIds: ["ev_outcome"],
        },
      ], ["ev_outcome"]),
    );
    const original = ledger<VerifiedOutcomeRecord>("verified-outcome")[0]!;

    // An outcome that names no record to correct would leave the target with two effective outcomes.
    const independent = capture(() =>
      harness.recordKnowledge(
        request([
          {
            type: "outcome",
            targetId,
            outcomeStatus: "disputed",
            verificationSource: "operator-verified-artifact",
            verificationMethod: "A second operator disputed the policy reading.",
            correction: null,
          },
        ]),
      ),
    );
    expect(independent.code).toBe("validation-rejected");
    expect(independent.issues.map((issue) => issue.code)).toContain("outcome-requires-correction");
    expect(ledger("verified-outcome")).toEqual([original]);
    expect(store.getRun(world.missionId, independent.runId!)!.state).toBe("failed");

    // The same statement is accepted as a correction of the current head.
    harness.recordKnowledge(
      request([
        {
          type: "outcome",
          targetId,
          outcomeStatus: "disputed",
          verificationSource: "operator-verified-artifact",
          verificationMethod: "A second operator disputed the policy reading.",
          correction: { previousOutcomeId: original.outcomeId, reason: "Disputed after a second reading." },
        },
      ]),
    );
    const outcomes = ledger<VerifiedOutcomeRecord>("verified-outcome");
    expect(outcomes.map((outcome) => outcome.outcomeStatus)).toEqual(["verified-positive", "disputed"]);
    expect(outcomes[0]).toEqual(original);
    const effective = resolveEffectiveOutcome(outcomes, targetId);
    expect(effective.ambiguous).toBe(false);
    expect(effective.outcome?.outcomeId).toBe(outcomes[1]?.outcomeId);
  });

  test("rejections leave no record behind, fail the session run and keep a denied audit", () => {
    openWorldWithSource();
    const { store, harness } = world;
    const base = harness.recordKnowledge(request([{ type: "hypothesis", statement: H1_STATEMENT }]));
    const h1 = base.hypothesisIds[0]!;
    const targetId = harness.recordKnowledge(
      request([{ type: "target", eventDefinition: EVENT, evaluationPopulation: "One instance.", verificationCriteria: "Scan.", temporalConditions: "30 days." }]),
    ).ledgerRecordIds[0]!;

    // A verified outcome without verification evidence is refused.
    const unverified = capture(() =>
      harness.recordKnowledge(
        request([
          {
            type: "outcome",
            targetId,
            outcomeStatus: "verified-negative",
            verificationSource: "operator-verified-artifact",
            verificationMethod: "Asserted without an artifact.",
          },
        ]),
      ),
    );
    expect(unverified.code).toBe("validation-rejected");
    expect(unverified.issues.map((issue) => issue.code)).toContain("missing-verification-evidence");
    const failedRun = store.getRun(world.missionId, unverified.runId!)!;
    expect(failedRun.state).toBe("failed");
    expect(failedRun.failure?.code).toBe("validation-rejected");
    expect(ledger("verified-outcome")).toHaveLength(0);
    const audits = store.listAudit(world.missionId, unverified.runId!);
    expect(audits.some((audit) => audit.decision === "deny" && audit.action === "knowledge.validate-record-set")).toBe(true);
    expect(audits.find((audit) => audit.decision === "deny")?.metadata["issueCount"]).toBe(1);
    // Successful sessions leave an allow audit for the same boundary.
    const allowedAudits = store.listAudit(world.missionId, base.runId);
    expect(allowedAudits.some((audit) => audit.decision === "allow" && audit.action === "reasoning.validate-record-set")).toBe(true);
    expect(allowedAudits.some((audit) => audit.decision === "deny")).toBe(false);

    // Self-relationships and references to unknown hypotheses are refused.
    const selfRelation = capture(() =>
      harness.recordKnowledge(request([{ type: "relationship", fromHypothesisId: h1, toHypothesisId: h1, relation: "alternative", rationale: "nonsense" }])),
    );
    expect(selfRelation.issues.map((issue) => issue.code)).toContain("self-relationship");
    const unknownHypothesis = capture(() =>
      harness.recordKnowledge(request([{ type: "assessment", hypothesisId: "hyp_missing", lifecycle: "reviewed", certainty: "heuristic", rationale: "Unknown." }])),
    );
    expect(unknownHypothesis.issues.map((issue) => issue.code)).toContain("dangling-reference");
    expect(hypotheses()).toHaveLength(1);
    expect(revisionsOf(h1)).toHaveLength(0);
    expect(store.listKnowledgeRecords(world.missionId, "hypothesis-relationship")).toHaveLength(0);
  });

  test("requests that cannot be admitted leave no run behind", () => {
    openWorldWithSource();
    const { store, harness } = world;
    const runsBefore = store.listRuns(world.missionId).length;

    // Evidence cited by an action must be selected explicitly.
    const unselected = capture(() =>
      harness.recordKnowledge(
        request([{ type: "outcome", targetId: "tgt_x", outcomeStatus: "unresolved", verificationSource: "operator-verified-artifact", verificationMethod: "None.", evidenceIds: ["ev_support"] }]),
      ),
    );
    expect(unselected.code).toBe("invalid-request");
    expect(unselected.runId).toBeNull();
    expect(unselected.issues[0]?.code).toBe("invalid-knowledge-request");

    // Unknown evidence, unknown mission, malformed probability.
    const missingEvidence = capture(() =>
      harness.recordKnowledge(request([{ type: "hypothesis", statement: H1_STATEMENT }], ["ev_missing"])),
    );
    expect(missingEvidence.code).toBe("evidence-not-found");
    const missingMission = capture(() =>
      harness.recordKnowledge(request([{ type: "hypothesis", statement: H1_STATEMENT }], [], { missionId: "mission-absent" })),
    );
    expect(missingMission.code).toBe("mission-not-found");
    expect(missingMission.runId).toBeNull();
    const badProbability = capture(() =>
      harness.recordKnowledge(
        request(
          [
            {
              type: "prediction",
              targetId: "tgt_x",
              probability: 1.4,
              probabilityBasis: "nonsense",
              temporalMode: "prospective",
              temporalBasis: "nonsense",
            },
          ],
          [],
        ),
      ),
    );
    expect(badProbability.code).toBe("invalid-request");
    expect(store.listRuns(world.missionId)).toHaveLength(runsBefore);
    expect(store.listKnowledgeRecords(world.missionId)).toHaveLength(0);
  });

  test("targets, predictions and outcomes require a mission family; hypotheses do not", () => {
    openWorldWithSource("mission-familyless", null);
    const { harness } = world;
    const hypothesis = harness.recordKnowledge(
      request([{ type: "hypothesis", statement: H1_STATEMENT }], [], { missionFamily: null }),
    );
    expect(hypothesis.hypothesisIds).toHaveLength(1);
    const familyless = capture(() =>
      harness.recordKnowledge(
        request(
          [
            {
              type: "target",
              eventDefinition: EVENT,
              evaluationPopulation: "One instance.",
              verificationCriteria: "Scan.",
              temporalConditions: "30 days.",
            },
          ],
          [],
          { missionFamily: null },
        ),
      ),
    );
    expect(familyless.code).toBe("mission-family-unspecified");
    expect(familyless.runId).toBeNull();
  });

  test("a request that names no family (omitted or null) uses the mission's recorded family", () => {
    // The Cognition entry form sends missionFamily: null when the operator leaves the family blank; the
    // browser verification of M3.2B found that null was read as an override instead of "not chosen".
    world = openWorld("mission-family-fallback", "blue-teaming");
    const { harness } = world;
    const target = { type: "target" as const, eventDefinition: EVENT, evaluationPopulation: "One instance.", verificationCriteria: "Scan.", temporalConditions: "30 days." };
    const explicitNull = harness.recordKnowledge(request([target], [], { missionFamily: null }));
    const { missionFamily: _omitted, ...withoutFamily } = request([target]);
    const omitted = harness.recordKnowledge(withoutFamily as KnowledgeRequest);
    expect(explicitNull.runId).not.toBe(omitted.runId);
    const targets = world.store
      .listKnowledgeRecords(world.missionId, "prediction-target")
      .filter((record): record is PredictionTargetRecord => record.kind === "prediction-target");
    expect(targets).toHaveLength(1); // the same target is idempotent: identity does not depend on the run
    expect(targets[0]?.missionFamily).toBe("blue-teaming");
    expect(explicitNull.knowledge.recorded).toHaveLength(1);
    expect(omitted.knowledge.recorded).toHaveLength(0);
    expect(omitted.knowledge.alreadyRecorded).toBe(1);
  });

  test("records are partitioned by mission: another mission in the same database cannot reference this mission's hypotheses", () => {
    const own = openWorldWithSource("mission-alpha");
    const store = own.store;
    const h1 = own.harness.recordKnowledge(request([{ type: "hypothesis", statement: H1_STATEMENT }])).hypothesisIds[0]!;
    const before = store.listReasoningRecords("mission-alpha").length;
    const ledgerBefore = store.listKnowledgeRecords("mission-alpha").length;

    const other = openWorldWithSource("mission-beta", "blue-teaming", store);
    expect(other.store).toBe(store);
    const betaBefore = store.listReasoningRecords("mission-beta").length;
    const betaLedgerBefore = store.listKnowledgeRecords("mission-beta").length;
    const foreign = capture(() =>
      other.harness.recordKnowledge(
        request([
          { type: "hypothesis", statement: H2_STATEMENT },
          { type: "relationship", fromHypothesisId: h1, toHypothesisId: "hyp_in_batch", relation: "related", rationale: "cross-mission" },
        ]),
      ),
    );
    expect(foreign.code).toBe("validation-rejected");
    // The whole batch, including its otherwise-valid hypothesis, is refused.
    expect(store.listReasoningRecords("mission-beta")).toHaveLength(betaBefore);
    expect(store.listKnowledgeRecords("mission-beta")).toHaveLength(betaLedgerBefore);
    expect(hypothesesIn("mission-beta")).toHaveLength(0);
    // Mission alpha is untouched.
    expect(store.listReasoningRecords("mission-alpha")).toHaveLength(before);
    expect(store.listKnowledgeRecords("mission-alpha")).toHaveLength(ledgerBefore);
    // The same proposition in another mission receives its own identity.
    const beta = other.harness.recordKnowledge(request([{ type: "hypothesis", statement: H1_STATEMENT }]));
    expect(beta.hypothesisIds[0]).not.toBe(h1);
    expect(hypothesesIn("mission-beta").map((hypothesis) => hypothesis.hypothesisId)).toEqual([beta.hypothesisIds[0]]);
  });
});
