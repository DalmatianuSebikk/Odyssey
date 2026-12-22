import { engagementMissionFamily } from "../contracts/engagement.ts";
import { createEvidenceState, createQualitativeUncertainty, deriveAssessmentRevisionId, deriveStableId, evidenceReferenceFromRecord,
  getKnowledgeRecordId, getReasoningNodeId, hashCanonicalValue, toReasoningNodeIndexEntry,
  type AssessmentRevisionRecord, type EvidenceRecord, type FoundationalReasoningRecord, type HypothesisRecord, type IsoTimestamp,
  type KnowledgeLedgerRecord, type RunRecord } from "../contracts/index.ts";
import { ASSESSMENT_COGNITION_METHOD, parseCognitiveParameters, type AssessmentCognitiveState, type CognitiveChoiceParameters } from "../contracts/assessment-cognition.ts";
import type { ChandraSupervisor } from "../chandra/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { ASSESSMENT_COGNITION_HEURISTIC, ASSESSMENT_COGNITION_PRODUCER, COOKIE_CONSISTENCY_HEURISTIC, assessmentHypothesisId,
  assessmentProducer, assessmentSnapshot, assessmentTargetId, defineAssessmentHypotheses, defineAssessmentLedger,
  defineAssessmentOutcome, defineAssessmentPrediction, type AssessmentCognitionScope, type AssessmentSnapshot } from "../discovery/assessment-cognition/index.ts";
import { ACCOUNT_ENGAGEMENT_DECLARATION, CONTROL_ENGAGEMENT_DECLARATION, MCP_ENGAGEMENT_DECLARATION, TERMINAL_ENGAGEMENT_DECLARATION } from "../discovery/terminal-engagement/index.ts";
import { assessmentReviewBlocked, projectMission } from "../knowledge/mission-state.ts";
import { HeuristicRegistry, MEAN } from "../reasoning/index.ts";
import { runReasoningProducerStep } from "./reasoning-producer.ts";
import { calculationRequestAudit, runRequestedCalculationsStep } from "./calculation-workflow.ts";

type BridgeInput = { store: MonolithStore; supervisor: ChandraSupervisor; run: RunRecord; engagementId: string; now: IsoTimestamp };

function load(store: MonolithStore, inputRun: RunRecord, engagementId: string) {
  const run = store.getRun(inputRun.missionId, inputRun.runId), engagement = store.engagements.currentEngagement(inputRun.missionId, engagementId),
    plan = store.engagements.currentPlan(inputRun.missionId, engagementId);
  if (!run || !engagement || !plan || store.getMission(run.missionId)?.missionFamily !== engagementMissionFamily(engagement) ||
      run.pinned.effectiveSettingsHash !== inputRun.pinned.effectiveSettingsHash) throw new Error("Operational cognition run or mission pins unavailable.");
  const scope: AssessmentCognitionScope = { engagement, plan, receipts: store.engagements.listActions(run.missionId, engagementId) };
  const evidence = store.listEvidence(run.missionId, run.runId), snapshot = assessmentSnapshot(run, scope, evidence);
  return { run, scope, evidence, snapshot };
}

type Loaded = ReturnType<typeof load>;

function readRecords(store: MonolithStore, run: RunRecord, snapshot: AssessmentSnapshot,
  records = store.listReasoningRecords(run.missionId, run.runId), knowledge = store.listKnowledgeRecords(run.missionId)) {
  const hypotheses = records.filter((r): r is HypothesisRecord => r.kind === "hypothesis" && r.runId === run.runId &&
    (r.hypothesisId === assessmentHypothesisId(run, "consistent") || r.hypothesisId === assessmentHypothesisId(run, "conflicting")));
  const revisions = records.filter((r): r is AssessmentRevisionRecord => r.kind === "assessment-revision" && r.runId === run.runId &&
    hypotheses.some(h => h.hypothesisId === r.hypothesisId));
  const heads = hypotheses.map(h => revisions.filter(r => r.hypothesisId === h.hypothesisId).sort((a,b) => a.revisionNumber - b.revisionNumber).at(-1) ?? null);
  const featureIds = ["observed", "conflicting"].map(field => deriveStableId("feat", [deriveStableId("obs", [run.missionId, run.runId, snapshot.primaryDigest, field])]));
  const evaluation = records.find(r => r.kind === "heuristic-evaluation" && r.heuristicId === ASSESSMENT_COGNITION_HEURISTIC &&
    r.inputFeatureIds.length === featureIds.length && featureIds.every(id => r.inputFeatureIds.includes(id)));
  const sameEvidence = (refs: readonly { evidenceId: string; contentHash: string }[]) => refs.length === snapshot.originals.length &&
    snapshot.originals.every(e => refs.some(ref => ref.evidenceId === e.evidenceId && ref.contentHash === e.contentHash));
  const calculation = records.find(r => r.kind === "reasoning-result" && r.algorithm.algorithmId === MEAN.algorithm.algorithmId && r.status === "computed" &&
    snapshot.coverage.observed > 0 && sameEvidence(r.evidenceRefs) && r.measurement?.value === snapshot.coverage.conflicting / snapshot.coverage.observed);
  const ledger = knowledge.filter(r => r.runId === run.runId &&
    (r.kind === "hypothesis-relationship" ? hypotheses.some(h => h.hypothesisId === r.fromHypothesisId) && hypotheses.some(h => h.hypothesisId === r.toHypothesisId) :
      r.targetId === assessmentTargetId(run)));
  return { records, hypotheses, revisions, heads, featureIds, evaluation, calculation, ledger };
}

function project(store: MonolithStore, loaded: Loaded, mission = store.getMissionBriefSource(loaded.run.missionId),
  records = store.listReasoningRecords(loaded.run.missionId, loaded.run.runId)): AssessmentCognitiveState {
  const { run, snapshot } = loaded, read = readRecords(store, run, snapshot, records, mission?.ledger);
  const missionState = mission ? projectMission(mission, Date.now()) : null;
  const hypotheses = read.hypotheses.map((hypothesis, index) => {
    const revision = read.heads[index];
    const stale = snapshot.originals.length > 0 && (!revision || revision.attribution.sourceKind !== "deterministic" || revision.attribution.inputDigest !== snapshot.primaryDigest);
    const interpretation = missionState?.assessments.find(item => item.hypothesisId === hypothesis.hypothesisId);
    const reviewBlocked = assessmentReviewBlocked(interpretation, revision?.revisionId ?? null);
    return { hypothesis: hypothesis.domainLabel === "conflicting" ? "conflicting" as const : "consistent" as const,
      hypothesisId: hypothesis.hypothesisId, revisionId: revision?.revisionId ?? null, statement: hypothesis.statement,
      state: stale ? "unknown" as const : revision?.evidenceState.state ?? hypothesis.evidenceState.state,
      supportingObservationIds: revision?.supportingObservationIds ?? [], contradictingObservationIds: revision?.contradictingObservationIds ?? [],
      missingPrerequisites: stale ? ["New primary evidence requires an assessment revision."] : reviewBlocked ? ["Current evidence dependency or operator review requires reassessment."] : revision?.missingPrerequisites.map(p => p.description) ?? snapshot.coverage.missing,
      dependencyReview: stale || reviewBlocked };
  });
  const target = read.ledger.find(r => r.kind === "prediction-target"), prediction = read.ledger.find(r => r.kind === "prediction-record"),
    outcome = read.ledger.find(r => r.kind === "verified-outcome");
  const currentReasoning = read.records.filter(r => read.hypotheses.some(h => h.hypothesisId === getReasoningNodeId(r)) ||
    read.heads.some(h => h?.revisionId === getReasoningNodeId(r)) || read.featureIds.includes(getReasoningNodeId(r)) ||
    (r.kind === "observation" && r.attribution.sourceKind === "deterministic" && r.attribution.producerId === ASSESSMENT_COGNITION_PRODUCER && r.attribution.inputDigest === snapshot.primaryDigest) ||
    read.evaluation === r || read.calculation === r);
  return { snapshotDigest: snapshot.digest, evidencePins: snapshot.admitted.map(e => ({ evidenceId: e.evidenceId, contentHash: e.contentHash })),
    coverage: snapshot.coverage, hypotheses, conclusion: snapshot.conclusion,
    heuristicEvaluationId: read.evaluation?.kind === "heuristic-evaluation" ? read.evaluation.evaluationId : null,
    calculationResultId: read.calculation?.kind === "reasoning-result" ? read.calculation.resultId : null,
    reasoningIds: currentReasoning.map(getReasoningNodeId), knowledgeIds: read.ledger.map(getKnowledgeRecordId),
    targetId: target?.kind === "prediction-target" ? target.targetId : null, predictionId: prediction?.kind === "prediction-record" ? prediction.predictionId : null,
    outcomeId: outcome?.kind === "verified-outcome" ? outcome.outcomeId : null };
}

/** Read-only projection from one desk transaction. Execution always reloads current pins. */
export function projectDeskCognition(store: MonolithStore, run: RunRecord, scope: AssessmentCognitionScope,
  evidence: EvidenceRecord[], records: readonly FoundationalReasoningRecord[]) {
  const mission = store.getMissionBriefSource(run.missionId);
  if (!mission || mission.mission.missionFamily !== engagementMissionFamily(scope.engagement)) throw new Error("Operational mission unavailable.");
  const snapshot = assessmentSnapshot(run, scope, evidence);
  return { state: project(store, { run, scope, evidence, snapshot }, mission, records), knowledge: mission.ledger.filter(r => r.runId === run.runId) };
}

export function readAssessmentCognition(store: MonolithStore, run: RunRecord, engagementId: string): AssessmentCognitiveState {
  return project(store, load(store, run, engagementId));
}

function commit(input: BridgeInput, loaded: Loaded, reasoningRecords: readonly FoundationalReasoningRecord[], ledgerRecords: readonly KnowledgeLedgerRecord[],
  prediction?: { parameters: CognitiveChoiceParameters; modelIdentity: string }) {
  if (reasoningRecords.length === 0 && ledgerRecords.length === 0) return;
  const { store, supervisor, now } = input, { run, scope, snapshot } = loaded;
  const missionId = run.missionId;
  const permission = supervisor.authorizeCapability({ missionId, runId: run.runId, capability: "persistence.local", now });
  store.recordAudit(permission.audit);
  if (!permission.allowed) throw new Error(permission.reason);
  const knownNodes = store.getReasoningNodeIndex(missionId);
  const reasoning = reasoningRecords.length ? supervisor.validateReasoningRecordSet({ records: reasoningRecords, currentRun: run,
    lookupRun: id => store.getRun(missionId, id), knownNodes, scopedEvidence: snapshot.admitted, locatorSyntax: "json-pointer", now,
    modelOriginatedNodeIds: new Set<string>() }) : null;
  if (reasoning) { store.recordAudit(reasoning.audit); if (!reasoning.valid) throw new Error(`Operational reasoning rejected: ${JSON.stringify(reasoning.issues)}`); }
  const ledger = ledgerRecords.length ? supervisor.validateKnowledgeRecordSet({ records: ledgerRecords, currentRun: run,
    knownNodes: [...knownNodes, ...reasoningRecords.map(toReasoningNodeIndexEntry)], knownLedger: store.getKnowledgeLedgerIndex(missionId),
    permittedHistoricalRunIds: new Set(), scopedEvidence: snapshot.admitted, locatorSyntax: "json-pointer", now,
    assessmentCognition: { ...scope, now, ...(prediction ? { prediction } : {}) } }) : null;
  if (ledger) { store.recordAudit(ledger.audit); if (!ledger.valid) throw new Error(`Operational knowledge rejected: ${JSON.stringify(ledger.issues)}`); }
  store.recordKnowledgeBatch({ missionId, runId: run.runId, reasoningRecords: reasoning?.records ?? [],
    ledgerRecords: ledger ? [...ledger.records, ...ledger.alreadyRecorded] : [], permittedHistoricalRunIds: [] });
}

function active(input: BridgeInput, loaded: Loaded): void {
  if (loaded.run.state !== "running" || loaded.run.cancellationRequestedAt !== null || input.now < loaded.scope.engagement.authorization.validFrom ||
      input.now >= loaded.scope.engagement.authorization.validUntil || Date.parse(input.now) - Date.parse(loaded.run.createdAt) >= loaded.scope.engagement.limits.wallMs) {
    throw new Error("Cognitive assessment requires an active authorized run.");
  }
  input.store.engagements.requireApprovedPlan(loaded.run.missionId, input.engagementId, loaded.scope.plan.digest, input.now);
}

function makeRevisions(input: BridgeInput, loaded: Loaded): AssessmentRevisionRecord[] {
  const { run, snapshot } = loaded, read = readRecords(input.store, run, snapshot);
  if (!snapshot.originals.length || !read.evaluation || read.evaluation.kind !== "heuristic-evaluation") return [];
  const evaluation = read.evaluation;
  const conflict = snapshot.coverage.conflicting > 0;
  const complete = snapshot.coverage.unknown === 0;
  const decisive = conflict || complete;
  const conflictEvidence = snapshot.originals.filter((_e, index) => snapshot.responses[index]?.cookieState === "conflicting");
  const decisiveEvidence = conflict ? conflictEvidence : complete ? snapshot.originals : [];
  return read.hypotheses.flatMap((hypothesis, index) => {
    const previous = read.heads[index];
    if (previous?.attribution.sourceKind === "deterministic" && previous.attribution.inputDigest === snapshot.primaryDigest) return [];
    const supports = decisive && (hypothesis.domainLabel === "conflicting" ? conflict : !conflict);
    const contradicts = decisive && !supports;
    const observations = [...evaluation.supportingObservationIds, ...evaluation.contradictingObservationIds];
    const evidenceState = createEvidenceState({ hasSupport: supports, hasContradiction: contradicts });
    const certainty = supports ? "evidence-backed" : contradicts ? "refuted" : "unknown";
    const rationale = conflict ? "At least one original response has conflicting cookie metadata." : complete ? "All approved original responses have unambiguous cookie metadata." : "Unobserved resources prevent an assessment of the alternatives.";
    const revisionNumber = (previous?.revisionNumber ?? 0) + 1, previousRevisionId = previous?.revisionId ?? null;
    const roleRefs = (role: string) => decisiveEvidence.map(e => evidenceReferenceFromRecord(e, "/cookieState", role));
    const record: AssessmentRevisionRecord = { kind: "assessment-revision", revisionId: deriveAssessmentRevisionId({ missionId: run.missionId, runId: run.runId,
      hypothesisId: hypothesis.hypothesisId, revisionNumber, previousRevisionId }), missionId: run.missionId, runId: run.runId, domainId: run.pinned.domainId,
      domainRevision: run.pinned.domainRevision, dcsVersion: run.pinned.dcsVersion, questionId: run.pinned.questionId, missionFamily: engagementMissionFamily(loaded.scope.engagement),
      hypothesisId: hypothesis.hypothesisId, previousRevisionId, revisionNumber, lifecycle: complete ? "reviewed" : "under-assessment", certainty,
      evidenceState, uncertainty: createQualitativeUncertainty({ qualitativeLevel: certainty, rationale, unavailableReason: "Independent metadata observations do not produce a numerical probability." }),
      supportingObservationIds: supports ? observations : [], contradictingObservationIds: contradicts ? observations : [], heuristicEvaluationIds: [evaluation.evaluationId],
      evidenceRefs: snapshot.originals.map(e => evidenceReferenceFromRecord(e, "/cookieState", "response")), supportingEvidenceRefs: supports ? roleRefs("supports") : [],
      contradictingEvidenceRefs: contradicts ? roleRefs("contradicts") : [], missingPrerequisites: snapshot.coverage.missing.map(id => ({ code: "missing-response",
        description: `Observed response required for ${id}.`, affectedQuestionId: run.pinned.questionId })), gaps: [], linkedClaimId: null, rationale,
      limitations: ["Only the declared owned synthetic response metadata has been considered."], attribution: { sourceKind: "deterministic", producerId: ASSESSMENT_COGNITION_PRODUCER,
        algorithmId: ASSESSMENT_COGNITION_METHOD, algorithmVersion: "1", inputDigest: snapshot.primaryDigest }, recordedAt: input.now };
    return [record];
  });
}

export function syncAssessmentCognition(input: BridgeInput): AssessmentCognitiveState {
  const loaded = load(input.store, input.run, input.engagementId);
  active(input, loaded);
  const { run, snapshot } = loaded;
  let records = readRecords(input.store, run, snapshot);
  const initial = defineAssessmentHypotheses(run, input.now, engagementMissionFamily(loaded.scope.engagement)).filter(h => !records.hypotheses.some(saved => saved.hypothesisId === h.hypothesisId));
  if (initial.length && snapshot.attemptedAcquisition) throw new Error("Prospective hypotheses were not committed before acquisition.");
  const definitions = defineAssessmentLedger(run, input.now, engagementMissionFamily(loaded.scope.engagement)).filter(r => !records.ledger.some(saved => getKnowledgeRecordId(saved) === getKnowledgeRecordId(r)));
  commit(input, loaded, initial, definitions);
  if (snapshot.originals.length) {
    const registry = new HeuristicRegistry(); registry.register(COOKIE_CONSISTENCY_HEURISTIC);
    if (!records.evaluation) {
      const evaluation = runReasoningProducerStep({ store: input.store, supervisor: input.supervisor, heuristicRegistry: registry, run,
        domain: { declaration: loaded.scope.engagement.assessmentProfile === "account-context-v1" ? ACCOUNT_ENGAGEMENT_DECLARATION : loaded.scope.engagement.assessmentProfile === "control-evidence-v1" ? CONTROL_ENGAGEMENT_DECLARATION : input.run.pinned.allowedCapabilities.includes("mcp.invoke") ? MCP_ENGAGEMENT_DECLARATION : TERMINAL_ENGAGEMENT_DECLARATION, reasoningProducer: assessmentProducer(snapshot) }, missionFamily: engagementMissionFamily(loaded.scope.engagement),
        questionId: run.pinned.questionId, evidence: snapshot.originals, unsupportedRepresentations: [], now: input.now });
      if (evaluation.state !== "recorded") throw new Error(`Operational heuristic failed: ${evaluation.reason ?? evaluation.state}`);
    }
    if (!records.calculation) {
      const calculation = runRequestedCalculationsStep({ store: input.store, supervisor: input.supervisor, heuristicRegistry: registry, run,
        missionFamily: engagementMissionFamily(loaded.scope.engagement), domainId: run.pinned.domainId, locatorSyntax: "json-pointer", evidence: snapshot.originals, now: input.now,
        calculations: [{ algorithmId: MEAN.algorithm.algorithmId, version: MEAN.algorithm.version,
          input: snapshot.responses.map(row => row.cookieState === "conflicting" ? 1 : 0), evidenceIds: snapshot.originals.map(e => e.evidenceId) }] });
      input.store.recordAudit(calculationRequestAudit({ missionId: run.missionId, runId: run.runId, domainId: run.pinned.domainId,
        requested: 1, outcomes: calculation.outcomes, persisted: calculation.persisted,
        ...(calculation.state === "rejected" ? { rejected: { code: calculation.code ?? "unknown", reason: calculation.reason ?? "Rejected" } } : {}) }, input.now));
      if (calculation.state !== "recorded" || !calculation.persisted.some(r => r.status === "computed")) throw new Error(`Operational calculation failed: ${calculation.reason ?? calculation.state}`);
    }
  }
  records = readRecords(input.store, run, snapshot);
  const outcome = defineAssessmentOutcome(run, snapshot, input.now, engagementMissionFamily(loaded.scope.engagement));
  commit(input, loaded, makeRevisions(input, loaded), outcome && !records.ledger.some(r => r.kind === "verified-outcome") ? [outcome] : []);
  return project(input.store, loaded);
}

export function recordAssessmentPrediction(input: BridgeInput & { parameters: CognitiveChoiceParameters; modelIdentity: string }): void {
  const loaded = load(input.store, input.run, input.engagementId);
  active(input, loaded);
  const parameters = parseCognitiveParameters("cognition.hypothesize", input.parameters), state = project(input.store, loaded);
  if (loaded.snapshot.attemptedAcquisition || loaded.snapshot.admitted.length || parameters.snapshotDigest !== state.snapshotDigest || !state.targetId ||
      !state.hypotheses.some(h => h.hypothesisId === parameters.hypothesisId && h.hypothesis === parameters.conclusion && h.revisionId === parameters.revisionId)) throw new Error("Prediction requires the current prospective hypothesis before any acquisition.");
  const prediction = defineAssessmentPrediction(loaded.run, parameters, input.modelIdentity, input.now, engagementMissionFamily(loaded.scope.engagement));
  if (state.predictionId) { if (state.predictionId !== prediction.predictionId) throw new Error("The prospective model forecast is immutable."); return; }
  commit(input, loaded, [], [prediction], { parameters, modelIdentity: input.modelIdentity });
}
