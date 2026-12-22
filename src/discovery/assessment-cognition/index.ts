import { engagementMissionFamily } from "../../contracts/engagement.ts";
import { MISSION_FAMILIES, type MissionFamily } from "../../contracts/reasoning.ts";
import { projectAssessmentProfile, profileEvidencePins } from "../assessment-profile-bridge.ts";
import { assessmentActionDigest, assertPlanWithinEngagement, parseAssessmentPlan, parseEngagementRevision, createEvidenceState, createQualitativeUncertainty, deriveHypothesisId, deriveOutcomeId,
  derivePredictionId, derivePredictionTargetId, deriveRelationshipId, deriveStableId, evidenceReferenceFromRecord,
  hashCanonicalValue, sha256Digest, type AssessmentPlanRevision, type EngagementRevision, type EvidenceRecord,
  type HypothesisRecord, type HypothesisRelationshipRecord, type IsoTimestamp, type KnowledgeLedgerRecord, type NormalizedFeatureRecord,
  type ObservationRecord, type PredictionRecord, type PredictionTargetRecord, type RunRecord, type VerifiedOutcomeRecord } from "../../contracts/index.ts";
import { ASSESSMENT_COGNITION_METHOD, type AssessmentCognitiveState, type AssessmentHypothesis, type CognitiveChoiceParameters } from "../../contracts/assessment-cognition.ts";
import { isWebOperation, WEB_LAB_RESOURCES, type WebAcquisition } from "../../contracts/web-assessment.ts";
import { parseMcpExecutionEvidence } from "../../contracts/assessment-mcp.ts";
import { assessMcpResult } from "../assessment-mcp.ts";
import { parseCommandResult } from "../../contracts/assessment-tool.ts";
import type { AssessmentActionReceipt } from "../../monolith/engagement.ts";
import type { DomainReasoningProducer } from "../types.ts";
import { assessTerminalCommandResult, assessTerminalPythonResult, TERMINAL_ENGAGEMENT_DECLARATION } from "../terminal-engagement/index.ts";
import { observeWebResponseRecords } from "../web-engagement/index.ts";
import type { DeterministicHeuristic } from "../../reasoning/index.ts";

export const ASSESSMENT_COGNITION_PRODUCER = "odyssey.owned-cookie-consistency";
export const ASSESSMENT_COGNITION_HEURISTIC = "web-engagement.cookie-consistency";
const DOMAIN = TERMINAL_ENGAGEMENT_DECLARATION.domainId;
const QUESTION = TERMINAL_ENGAGEMENT_DECLARATION.implementedQuestionIds[0]!;
const FAMILY = "penetration-testing" as const;
const LIMITATIONS = ["Owned synthetic response metadata only; no live-service or population-level inference."];
const conflictStatement = "At least one approved HTTP response has conflicting cookie metadata.";
const consistentStatement = "Every approved HTTP response has unambiguous cookie metadata.";
const eventDefinition = "At least one approved synthetic HTTP response in this assessment has conflicting cookie metadata.";
const COUNT_FIELDS = ["observed", "conflicting"] as const;
const countName = (field: typeof COUNT_FIELDS[number]) => `engagement.cognition.cookie-${field}`;

export interface AssessmentCognitionScope {
  readonly engagement: EngagementRevision;
  readonly plan: AssessmentPlanRevision;
  readonly receipts: readonly AssessmentActionReceipt[];
}

export function assertAssessmentCognitionScope(run: RunRecord, scope: AssessmentCognitionScope): void {
  const { engagement, plan } = scope;
  parseEngagementRevision(engagement);
  parseAssessmentPlan(plan);
  assertPlanWithinEngagement(plan, engagement);
  if (engagement.cognitiveMode !== "operational-v1" || engagement.profile !== "laboratory-terminal" ||
      engagement.missionId !== run.missionId || plan.missionId !== run.missionId || plan.engagementId !== engagement.engagementId ||
      plan.engagementDigest !== engagement.digest || run.pinned.domainId !== DOMAIN || run.pinned.domainRevision !== (engagement.assessmentProfile === "account-context-v1" ? "0.4" : engagement.assessmentProfile === "control-evidence-v1" ? "0.5" : engagement.mcpManifestDigest ? "0.3" : "0.2") ||
      run.pinned.questionId !== QUESTION || run.pinned.effectiveSettingsHash !== hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest }) ||
      run.runId !== deriveStableId("engrun", [run.missionId, engagement.engagementId, plan.digest])) throw new Error("Cognition requires the pinned operational synthetic terminal run.");
}

export function assessmentHypothesisId(run: RunRecord, hypothesis: AssessmentHypothesis) {
  return deriveHypothesisId({ missionId: run.missionId, runId: run.runId, domainId: DOMAIN, questionId: QUESTION, statementKey: hypothesis });
}

export function assessmentTargetId(run: RunRecord) {
  return derivePredictionTargetId({ missionId: run.missionId, questionId: QUESTION, eventDefinition: `${eventDefinition} (${run.runId})` });
}

function attribution(inputDigest: ReturnType<typeof hashCanonicalValue> | null = null) {
  return { sourceKind: "deterministic" as const, producerId: ASSESSMENT_COGNITION_PRODUCER,
    algorithmId: ASSESSMENT_COGNITION_METHOD, algorithmVersion: "1", inputDigest };
}

function base(run: RunRecord, family: MissionFamily = FAMILY) { return { missionId: run.missionId, runId: run.runId, domainId: DOMAIN, missionFamily: family }; }
export function defineAssessmentHypotheses(run: RunRecord, now: IsoTimestamp, family: MissionFamily = FAMILY): HypothesisRecord[] {
  return (["consistent", "conflicting"] as const).map(hypothesis => ({ ...base(run, family), kind: "hypothesis", hypothesisId: assessmentHypothesisId(run, hypothesis),
    questionId: QUESTION, statement: hypothesis === "consistent" ? consistentStatement : conflictStatement, domainLabel: hypothesis, status: "proposed",
    evidenceState: createEvidenceState({ hasSupport: false, hasContradiction: false }), supportingObservationIds: [], contradictingObservationIds: [],
    evidenceRefs: [], gaps: [], uncertainty: createQualitativeUncertainty({ qualitativeLevel: "hypothesis", rationale: "Testable alternative before independent evidence review.", unavailableReason: "No numerical certainty is inferred." }),
    attribution: attribution(), limitations: LIMITATIONS, createdAt: now, updatedAt: now }));
}

export function defineAssessmentLedger(run: RunRecord, now: IsoTimestamp, family: MissionFamily = FAMILY): [HypothesisRelationshipRecord, PredictionTargetRecord] {
  const fromHypothesisId = assessmentHypothesisId(run, "consistent"), toHypothesisId = assessmentHypothesisId(run, "conflicting");
  return [{ kind: "hypothesis-relationship", relationshipId: deriveRelationshipId({ missionId: run.missionId, fromHypothesisId, toHypothesisId, relation: "competing" }),
    missionId: run.missionId, runId: run.runId, domainId: DOMAIN, fromHypothesisId, toHypothesisId, relation: "competing",
    rationale: "Either all observed cookie metadata is unambiguous or at least one approved response conflicts; incomplete coverage leaves the objective unresolved.", attribution: attribution(), recordedAt: now },
    { ...base(run, family), kind: "prediction-target", targetId: assessmentTargetId(run), questionId: QUESTION, eventDefinition: `${eventDefinition} (${run.runId})`,
      evaluationPopulation: "The three exact approved owned HTTP response resources of this assessment run.", verificationCriteria: run.pinned.allowedCapabilities.includes("mcp.invoke") ? "Observe all three approved HTTP resources, confirm the reviewed command, MCP summary and Python derivations, and inspect original cookieState fields independently." :
        "Observe all three approved HTTP resources, confirm their command and Python derivation chain, and inspect original cookieState fields independently.",
      temporalConditions: "Prediction supplied before any acquisition attempt; independently verify against committed observed responses after full coverage.",
      hypothesisId: toHypothesisId, limitations: LIMITATIONS, attribution: attribution(), recordedAt: now }];
}

export interface AssessmentSnapshot {
  readonly digest: ReturnType<typeof hashCanonicalValue>;
  readonly primaryDigest: ReturnType<typeof hashCanonicalValue>;
  readonly originals: readonly EvidenceRecord[];
  readonly responses: readonly WebAcquisition[];
  readonly admitted: readonly EvidenceRecord[];
  readonly coverage: AssessmentCognitiveState["coverage"];
  readonly conclusion: AssessmentCognitiveState["conclusion"];
  readonly executionVerified: boolean;
  readonly attemptedAcquisition: boolean;
}

/** Consume only artifacts directly attributable to the current durable action receipts. */
export function assessmentSnapshot(run: RunRecord, scope: AssessmentCognitionScope, evidence: readonly EvidenceRecord[]): AssessmentSnapshot {
  assertAssessmentCognitionScope(run, scope);
  const { engagement, plan } = scope;
  const expected = [...new Set(plan.phases.flatMap(phase => phase.fixtureIds))];
  if (expected.length !== WEB_LAB_RESOURCES.length || !WEB_LAB_RESOURCES.every(r => expected.includes(r.fixtureId))) throw new Error("Incomplete pinned cognitive assessment scope.");
  const receipts = scope.receipts.filter(r => r.action.missionId === run.missionId && r.action.runId === run.runId &&
    r.action.engagementDigest === engagement.digest && r.action.planDigest === plan.digest && r.actionDigest === assessmentActionDigest(r.action));
  const admitted: EvidenceRecord[] = [], originals: EvidenceRecord[] = [], responses: WebAcquisition[] = [];
  const findEvidence = (receipt: AssessmentActionReceipt, kind: string): EvidenceRecord | undefined => evidence.find(e =>
    e.evidenceId === receipt.evidenceId && e.runId === run.runId && e.missionId === run.missionId && e.artifactKind === kind &&
    e.synthetic && e.basis === "observed" && e.mediaType === "application/json" && e.trustClass === "untrusted-artifact" &&
    e.provenance.sourceRevision === receipt.actionDigest && e.contentHash === sha256Digest(e.rawContent) && e.byteLength === new TextEncoder().encode(e.rawContent).length);
  for (const id of expected) {
    const resource = WEB_LAB_RESOURCES.find(r => r.fixtureId === id)!;
    for (const receipt of receipts) {
      const a = receipt.action;
      if (a.capabilityId !== resource.capabilityId || !("fixtureId" in a.parameters) || a.parameters.fixtureId !== id ||
          a.parameters.contentHash !== resource.contentHash || !engagement.fixtures.some(pin => pin.fixtureId === id && pin.contentHash === resource.contentHash) ||
          !plan.phases.some(p => p.phaseId === a.phaseId && p.fixtureIds.includes(id) && p.capabilities.includes(a.capabilityId))) continue;
      const e = findEvidence(receipt, "response");
      if (!e || e.provenance.sourceId !== id || (receipt.status !== "succeeded" && receipt.status !== "failed")) continue;
      try {
        observeWebResponseRecords(e, e.provenance.ingestedAt);
        const row = JSON.parse(e.rawContent) as WebAcquisition;
        if (row.operation !== resource.capabilityId || row.resourceId !== id) continue;
        admitted.push(e);
        if (receipt.status === "succeeded" && row.outcome === "observed" && row.status === 200) { originals.push(e); responses.push(row); break; }
      } catch { continue; }
    }
  }
  let executionVerified = false;
  let mcpVerified = !engagement.mcpManifestDigest;
  const commands: EvidenceRecord[] = [];
  for (const receipt of receipts) {
    const a = receipt.action;
    if (!plan.phases.some(p => p.phaseId === a.phaseId && p.capabilities.includes(a.capabilityId)) || (receipt.status !== "succeeded" && receipt.status !== "failed")) continue;
    if (a.capabilityId === "command.run") {
      const e = findEvidence(receipt, "command-result");
      if (!e) continue;
      try {
        const result = parseCommandResult(JSON.parse(e.rawContent));
        if (e.provenance.acquisitionMethod !== "isolated-command-execution" || e.provenance.sourceId !== result.toolId || result.manifestDigest !== a.parameters.manifestDigest ||
            result.environmentDigest !== a.parameters.environmentDigest || result.manifestDigest !== engagement.toolManifestDigest || result.environmentDigest !== engagement.workerEnvironmentDigest ||
            hashCanonicalValue(result.inputs) !== hashCanonicalValue(a.parameters.inputs) || hashCanonicalValue(result.options) !== hashCanonicalValue(a.parameters.options)) continue;
        admitted.push(e);
        if (receipt.status === "succeeded" && assessTerminalCommandResult(e, originals)) commands.push(e);
      } catch { continue; }
    }
    if (a.capabilityId === "mcp.invoke") {
      const e = findEvidence(receipt, "mcp-result");
      if (!e) continue;
      try {
        const result = parseMcpExecutionEvidence(JSON.parse(e.rawContent));
        if (result.manifestDigest !== a.parameters.manifestDigest || result.manifestDigest !== engagement.mcpManifestDigest ||
            result.environmentDigest !== a.parameters.environmentDigest || result.environmentDigest !== engagement.workerEnvironmentDigest ||
            hashCanonicalValue(result.inputs) !== hashCanonicalValue(a.parameters.inputs) || e.provenance.sourceId !== result.toolId ||
            e.provenance.acquisitionMethod !== "isolated-mcp-execution") continue;
        admitted.push(e);
        if (receipt.status === "succeeded" && assessMcpResult(e, originals)) mcpVerified = true;
      } catch { continue; }
    }
    if (a.capabilityId === "python.run") {
      const e = findEvidence(receipt, "python-result");
      if (!e) continue;
      try {
        const result = JSON.parse(e.rawContent);
        if (e.provenance.acquisitionMethod !== "isolated-python-execution" || e.provenance.sourceId !== a.parameters.scriptId || result.scriptDigest !== a.parameters.scriptDigest ||
            result.environmentDigest !== a.parameters.environmentDigest || result.environmentDigest !== engagement.workerEnvironmentDigest) continue;
        const command = commands.find(c => e.provenance.derivationLinks.length === 1 && e.provenance.derivationLinks[0] === c.evidenceId);
        if (!command) continue;
        admitted.push(e);
        if (receipt.status === "succeeded" && assessTerminalPythonResult(e, originals, command)) executionVerified = true;
      } catch { continue; }
    }
  }
  const profile = projectAssessmentProfile(engagement, plan, run, receipts, evidence);
  if (profile) for (const pin of profileEvidencePins(profile)) {
    const artifact = evidence.find(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash);
    if (artifact) admitted.push(artifact);
  }
  const conflicting = responses.filter(r => r.cookieState === "conflicting").length;
  const consistent = responses.filter(r => r.cookieState === "consistent" || r.cookieState === "absent").length;
  const coverage = { expected: expected.length, observed: responses.length, consistent, conflicting,
    unknown: expected.length - consistent - conflicting, missing: expected.filter(id => !responses.some(r => r.resourceId === id)) };
  const conclusion = coverage.observed === coverage.expected && coverage.unknown === 0 ? conflicting ? "conflicting" : "consistent" : "unresolved";
  const pins = (records: readonly EvidenceRecord[]) => records.map(e => ({ evidenceId: e.evidenceId, contentHash: e.contentHash }));
  const primaryDigest = hashCanonicalValue({ runId: run.runId, plan: plan.digest, pins: pins(originals), coverage });
  const digest = hashCanonicalValue({ primaryDigest, pins: pins(admitted), attempts: receipts.map(r => [r.actionDigest, r.status]) });
  return { digest, primaryDigest, originals, responses, admitted, coverage, conclusion, executionVerified: executionVerified && mcpVerified && (!engagement.assessmentProfile || profile?.verified === true),
    attemptedAcquisition: receipts.some(r => isWebOperation(r.action.capabilityId) || r.action.capabilityId === "account.read" || r.action.capabilityId === "control.inspect") };
}

export function defineAssessmentOutcome(run: RunRecord, snapshot: AssessmentSnapshot, now: IsoTimestamp, family: MissionFamily = FAMILY): VerifiedOutcomeRecord | null {
  if (!snapshot.executionVerified || snapshot.conclusion === "unresolved") return null;
  const outcome = { ...base(run, family), kind: "verified-outcome" as const, targetId: assessmentTargetId(run),
    outcomeStatus: snapshot.conclusion === "conflicting" ? "verified-positive" as const : "verified-negative" as const,
    verificationSource: "controlled-lab-oracle" as const, verificationKind: "independently-established" as const,
    verificationMethod: run.pinned.allowedCapabilities.includes("mcp.invoke") ? "Exact independently verified owned HTTP command, MCP summary and Python lineage with direct original cookieState observations." :
      "Exact independently verified owned HTTP command/Python lineage and direct original cookieState observations.",
    verifiedBy: ASSESSMENT_COGNITION_PRODUCER, observedAt: snapshot.originals.map(e => e.provenance.capturedAt ?? e.provenance.ingestedAt).sort().at(-1) ?? null,
    evidenceRefs: snapshot.originals.map(e => evidenceReferenceFromRecord(e, "/cookieState", "verifies-outcome")),
    notes: "The event is decided by factual configuration metadata from all approved responses.", limitations: LIMITATIONS, correction: null, recordedAt: now };
  return { ...outcome, outcomeId: deriveOutcomeId(outcome) };
}

export function defineAssessmentPrediction(run: RunRecord, parameters: CognitiveChoiceParameters, modelIdentity: string,
  now: IsoTimestamp, family: MissionFamily = FAMILY): PredictionRecord {
  const probability = parameters.probability;
  if (typeof probability !== "number" || !Number.isFinite(probability) || probability < 0 || probability > 1 || !modelIdentity.trim()) throw new Error("Explicit prospective model probability required.");
  const modelVersion = { modelId: modelIdentity, version: "assessment-forecast-v1", lifecycleState: "candidate" as const,
    parameterDigest: hashCanonicalValue({ probability, modelIdentity }) };
  const basis = `Explicit experimental forecast from HAL model ${modelIdentity} before any acquisition attempt.`;
  const assumptions = ["Forecast concerns the declared synthetic cookie-conflict event only."];
  const limitations = ["Uncalibrated model-supplied probability; synthetic results do not establish predictive performance."];
  const record: Omit<PredictionRecord, "predictionId"> = { ...base(run, family), kind: "prediction-record", targetId: assessmentTargetId(run),
    hypothesisId: assessmentHypothesisId(run, "conflicting"), assessmentRevisionId: null, calculationMode: "experimental", algorithm: null, modelVersion, cohort: null,
    uncertainty: { mode: "experimental", probabilityAvailable: true, calibrated: false, probability, modelVersion, parameterProvenance: basis,
      provenance: { kind: "experimental-assumption", source: `HAL:${modelIdentity}`, model: modelVersion,
        parameters: [{ name: "probability", value: probability, origin: "experimental-assumption", note: basis }], estimation: null, assumptions, limitations, reason: null }, assumptions, limitations },
    assumptions, evidenceRefs: [], inputRefs: [{ nodeKind: "hypothesis", nodeId: parameters.hypothesisId, relation: "derived-from" }],
    temporalIntegrity: { mode: "prospective", basis }, recordedAt: now };
  return { ...record, predictionId: derivePredictionId(record) };
}

/** Deterministic availability proof for the explicit operational CHANDRA ledger path. */
export function assessmentLedgerAllowed(record: KnowledgeLedgerRecord, run: RunRecord, scope: AssessmentCognitionScope,
  evidence: readonly EvidenceRecord[], now: IsoTimestamp, prediction?: { parameters: CognitiveChoiceParameters; modelIdentity: string }): boolean {
  try {
    assertAssessmentCognitionScope(run, scope);
    if (run.state !== "running" || run.cancellationRequestedAt !== null || now < scope.engagement.authorization.validFrom || now >= scope.engagement.authorization.validUntil ||
        record.runId !== run.runId || record.missionId !== run.missionId || record.recordedAt !== now ||
        Date.parse(now) - Date.parse(run.createdAt) >= scope.engagement.limits.wallMs) return false;
    const snapshot = assessmentSnapshot(run, scope, evidence);
    const family = engagementMissionFamily(scope.engagement);
    const definitions = defineAssessmentLedger(run, record.recordedAt, family);
    if (record.kind === "prediction-target" || record.kind === "hypothesis-relationship") return definitions.some(value => hashCanonicalValue(value) === hashCanonicalValue(record));
    if (record.kind === "verified-outcome") return hashCanonicalValue(defineAssessmentOutcome(run, snapshot, record.recordedAt, family)) === hashCanonicalValue(record);
    if (!prediction || snapshot.attemptedAcquisition || snapshot.admitted.length !== 0 || prediction.parameters.snapshotDigest !== snapshot.digest || prediction.parameters.revisionId !== null ||
        prediction.parameters.method !== ASSESSMENT_COGNITION_METHOD || prediction.parameters.conclusion === "unresolved" ||
        prediction.parameters.hypothesisId !== assessmentHypothesisId(run, prediction.parameters.conclusion)) return false;
    return hashCanonicalValue(defineAssessmentPrediction(run, prediction.parameters, prediction.modelIdentity, record.recordedAt, family)) === hashCanonicalValue(record);
  } catch { return false; }
}

export const COOKIE_CONSISTENCY_HEURISTIC: DeterministicHeuristic = {
  kind: "deterministic", evaluationMode: "deterministic-symbolic", definition: {
    kind: "heuristic-definition", heuristicId: ASSESSMENT_COGNITION_HEURISTIC, version: "1", name: "Owned cookie configuration consistency", domainId: DOMAIN,
    missionFamilies: MISSION_FAMILIES, description: "Check whether any observed approved cookie metadata conflicts.", requiredFeatureNames: COUNT_FIELDS.map(countName),
    applicabilityConditions: ["Observed normalized owned HTTP responses."], assumptions: ["An absent cookie is unambiguous metadata."], limitations: LIMITATIONS,
    outputSemantics: "Evidence-state verdict about a conflict in this fixed three-resource synthetic assessment." },
  inputs: COUNT_FIELDS.map(field => ({ featureName: countName(field), schemaVersion: "unsigned-integer-v1", valueKind: "number" })),
  dependencies: [], propositions: [{ propositionKey: "engagement.cognition.cookie-conflict", description: conflictStatement }], applicableDomainIds: [DOMAIN],
  evaluate(input) {
    const observed = input.features.get(countName("observed"))![0]!, conflicts = input.features.get(countName("conflicting"))![0]!;
    const hasConflict = Number(conflicts.value) > 0, complete = Number(observed.value) === WEB_LAB_RESOURCES.length;
    const state = hasConflict ? "supported" : complete ? "contradicted" : "unknown";
    return { kind: "computed", measurement: null, interpretation: "Observed cookie metadata evaluated against the fixed resource scope.", gaps: [], verdict: {
      propositionKey: "engagement.cognition.cookie-conflict", state, supportingFeatureIds: hasConflict ? [conflicts.featureId] : [],
      contradictingFeatureIds: !hasConflict && complete ? [observed.featureId, conflicts.featureId] : [], justification: hasConflict ? "At least one observed response has conflicting metadata." : complete ? "All approved responses have unambiguous metadata." : "Unobserved resources prevent ruling out a conflict." } };
  },
};

export function assessmentProducer(snapshot: AssessmentSnapshot): DomainReasoningProducer {
  return { producerId: ASSESSMENT_COGNITION_PRODUCER, applicableMissionFamilies: MISSION_FAMILIES, unspecifiedMissionFamily: "skip", heuristics: [COOKIE_CONSISTENCY_HEURISTIC],
    knowledge: [], derive(input) {
      const observations: ObservationRecord[] = [], features: NormalizedFeatureRecord[] = [];
      if (snapshot.originals.length) for (const field of COUNT_FIELDS) {
        const observationId = deriveStableId("obs", [input.missionId, input.runId, snapshot.primaryDigest, field]);
        const observation: ObservationRecord = { kind: "observation", observationId, missionId: input.missionId, runId: input.runId, domainId: DOMAIN,
          propositionKey: countName(field), statement: `Number of ${field} cookie metadata responses in approved evidence.`, basis: "observed",
          observedValue: snapshot.coverage[field], unit: "responses", evidenceRefs: snapshot.originals.map(e => evidenceReferenceFromRecord(e, "/cookieState", "response")),
          derivedFrom: snapshot.originals.map(e => ({ nodeKind: "evidence", nodeId: e.evidenceId, relation: "derived-from" })),
          attribution: attribution(snapshot.primaryDigest), synthetic: true, limitations: LIMITATIONS, recordedAt: input.recordedAt };
        observations.push(observation);
        features.push({ kind: "normalized-feature", featureId: deriveStableId("feat", [observationId]), missionId: input.missionId, runId: input.runId, domainId: DOMAIN,
          featureName: countName(field), schemaVersion: "unsigned-integer-v1", valueKind: "number", value: observation.observedValue, unit: observation.unit,
          sourceObservationIds: [observationId], evidenceRefs: observation.evidenceRefs, normalizer: { algorithmId: ASSESSMENT_COGNITION_METHOD, version: "1", category: "normalizer" },
          status: "computed", assumptions: [], limitations: LIMITATIONS, recordedAt: input.recordedAt });
      }
      return { observations, features, heuristic: { heuristicId: ASSESSMENT_COGNITION_HEURISTIC, version: "1" } };
    } };
}
