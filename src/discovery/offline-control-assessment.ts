import { compileContext } from "../ae35/compiler.ts";
import { deriveStableId, hashCanonicalValue, sha256Digest, canonicalJson } from "../contracts/canonical.ts";
import { controlCoverageOutcome, type OfflineControlSummary } from "../contracts/offline-control-evidence.ts";
import type { AssessmentQualificationScope } from "../contracts/assessment-qualification.ts";
import type { DcsDeclaration, EvidenceRecord, KnowledgeReferenceSource, Sha256Digest } from "../contracts/index.ts";
import { MEAN, DEFAULT_MATH_PRIMITIVE_LIMITS, BRIER_SCORE, DEFAULT_STATISTICAL_OPERATION_LIMITS } from "../reasoning/index.ts";

const question = { questionId: "offline-control-coverage", description: "Review detection coverage of the supplied, minimized control observation counts.",
  nonGoals: ["Live acquisition", "Generalizing beyond the supplied observations", "Vulnerability or impact assertions"], outputLabels: ["covered", "gap", "inconclusive"] };
export const OFFLINE_CONTROL_DECLARATION: DcsDeclaration = { domainId: "offline-control-assessment", domainRevision: "1", dcsVersion: "1", status: "offline-authorized",
  implementedQuestionIds: [question.questionId], questions: [question], supportedArtifactKinds: ["offline-control-summary"], supportedMediaTypes: ["application/json"],
  requiredEvidenceRoles: ["offline-control-summary"], optionalEvidenceRoles: [], allowedOperations: ["persistence.local"], forbiddenOperations: ["provider.inference", "network.fetch", "shell.exec"],
  contextPriorityOrder: ["offline-control-summary"], locatorSyntax: "json-pointer", versionSemanticsId: "not-applicable" };
const methodContent = "Compare issued challenge events with observed events and matching detections from the explicitly pinned minimized export. Missing observations or artifacts leave the coverage conclusion inconclusive. Only complete observation with missed detection supports a bounded gap; complete observation and detection supports covered for the supplied challenge. These results establish neither broader effectiveness nor causality.";
export const OFFLINE_CONTROL_METHOD_REFERENCE: KnowledgeReferenceSource = { referenceId: "odyssey-native:offline-control-method-v1", extensionId: "odyssey-native:offline-control", extensionType: "knowledge-pack", extensionVersion: "1",
  title: "Offline control coverage method", sourceId: "odyssey-native:offline-control-method-v1", sourceRevision: "1", licence: "NOASSERTION", contentHash: sha256Digest(methodContent), content: methodContent,
  domains: [OFFLINE_CONTROL_DECLARATION.domainId] };

export interface ControlEvidenceProjection {
  readonly artifactId: string;
  readonly sourceDigest: Sha256Digest;
  readonly capturedAt: string;
  readonly issuedSetDigest: Sha256Digest;
  readonly summary: OfflineControlSummary;
}

/** Independent deterministic methods and context compilation consume only the numeric projection. */
export function assessOfflineControl(scope: AssessmentQualificationScope, inputs: readonly ControlEvidenceProjection[], inputDigest: Sha256Digest, now: string, prediction?: number) {
  const expectedEventCount = inputs.reduce((sum, item) => sum + item.summary.expectedEventCount, 0);
  const observedEventCount = inputs.reduce((sum, item) => sum + item.summary.observedEventCount, 0);
  const matchedDetectionCount = inputs.reduce((sum, item) => sum + item.summary.matchedDetectionCount, 0);
  const missingArtifacts = scope.artifacts.filter(pin => !inputs.some(item => item.artifactId === pin.artifactId)).map(pin => pin.artifactId);
  const outcome = missingArtifacts.length ? "inconclusive" as const : controlCoverageOutcome(expectedEventCount, observedEventCount, matchedDetectionCount);
  const runId = deriveStableId("offline-context", [scope.qualificationId, inputDigest]);
  const evidence: EvidenceRecord[] = inputs.map(item => {
    const rawContent = canonicalJson({ expectedEventCount: item.summary.expectedEventCount, observedEventCount: item.summary.observedEventCount, matchedDetectionCount: item.summary.matchedDetectionCount });
    return { evidenceId: deriveStableId("ev", [scope.qualificationId, item.artifactId, item.sourceDigest]), missionId: scope.qualificationId, runId, artifactKind: "offline-control-summary",
      mediaType: "application/json", basis: "observed", synthetic: scope.dataHandling.classification === "controlled-synthetic", trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent), byteLength: new TextEncoder().encode(rawContent).length,
      rawContent, provenance: { sourceId: item.artifactId, sourceRevision: item.sourceDigest, sourcePath: null, acquisitionMethod: "operator-pinned-minimized-projection", capturedAt: item.capturedAt,
        ingestedAt: now, derivationLinks: [], relationships: [] } };
  });
  const prepareContext = (consumer: "hal" | "sal") => compileContext({ missionId: scope.qualificationId, runId, domainDeclaration: OFFLINE_CONTROL_DECLARATION, question,
    attemptId: `offline-${consumer}`, limits: { softBudget: 6000, hardLimit: 12000, modelContextCapacity: 16000 }, evidence, unsupportedRepresentations: [], knowledgeReferences: [OFFLINE_CONTROL_METHOD_REFERENCE], compiledAt: now,
    assessmentObjective: question.description, consumer, missionFamily: scope.kind === "bug-bounty" ? "penetration-testing" : scope.kind });
  const contextReceipt = (context: ReturnType<typeof prepareContext>) => context.ok ? {
    snapshotId: context.provenance.snapshotId, digest: hashCanonicalValue(context.request), selectedEvidenceIds: context.request.untrustedEvidence.map(item => item.evidenceId),
    methodSelected: context.request.knowledgeReferences?.some(item => item.referenceId === OFFLINE_CONTROL_METHOD_REFERENCE.referenceId && item.contentHash === OFFLINE_CONTROL_METHOD_REFERENCE.contentHash) ?? false,
    requiredContextBlocked: context.metrics.requiredContextBlocked, estimatedUnits: context.metrics.estimatedTotalUnits,
  } : { status: "unavailable", errorCode: context.errorCode };
  const contexts = { hal: contextReceipt(prepareContext("hal")), sal: contextReceipt(prepareContext("sal")) };
  const observationRatio = MEAN.evaluate(Array.from({ length: expectedEventCount }, (_, index) => index < observedEventCount ? 1 : 0), DEFAULT_MATH_PRIMITIVE_LIMITS, () => false);
  const detectionRatio = MEAN.evaluate(Array.from({ length: expectedEventCount }, (_, index) => index < matchedDetectionCount ? 1 : 0), DEFAULT_MATH_PRIMITIVE_LIMITS, () => false);
  const forecast = prediction === undefined || outcome === "inconclusive" ? null : BRIER_SCORE.evaluate({ prediction, outcome: outcome === "gap" ? "positive" : "negative" }, DEFAULT_STATISTICAL_OPERATION_LIMITS, () => false);
  const summary = { outcome, expectedEventCount, observedEventCount, matchedDetectionCount, missingArtifacts, evidencePins: inputs.map(item => ({ artifactId: item.artifactId,
    sourceDigest: item.sourceDigest, evidenceDigest: item.summary.evidenceDigest, issuedSetDigest: item.issuedSetDigest, expectedEventCount: item.summary.expectedEventCount, capturedAt: item.capturedAt })), evidenceClass: scope.dataHandling.classification === "controlled-synthetic" ? "controlled-synthetic" as const : "operator-minimized" as const };
  return { summary, cognition: { discovery: { domain: OFFLINE_CONTROL_DECLARATION.domainId, revision: OFFLINE_CONTROL_DECLARATION.domainRevision, question: question.questionId },
    mathematics: { algorithm: MEAN.algorithm, observationRatio: observationRatio.status === "computed" ? observationRatio.measurement.value : null,
      detectionRatio: detectionRatio.status === "computed" ? detectionRatio.measurement.value : null },
    context: contexts,
    knowledge: { referenceId: OFFLINE_CONTROL_METHOD_REFERENCE.referenceId, contentHash: OFFLINE_CONTROL_METHOD_REFERENCE.contentHash }, hal: scope.dataHandling.providerDelivery === "none" ? "provider-delivery-denied" : "separate-reviewed-model-route-required", sal: scope.dataHandling.providerDelivery === "none" ? "provider-delivery-denied" : "separate-reviewed-model-route-required",
    learning: forecast?.status === "computed" ? "prospective-owner-forecast-scored" : "unscored", chandra: "scope-bound-offline-admission", monolith: "immutable-evidence-and-result-receipts" },
    forecast: prediction === undefined ? null : { probability: prediction, outcome: outcome === "inconclusive" ? "unresolved" : outcome === "gap" ? "positive" : "negative",
      brierScore: forecast?.status === "computed" ? forecast.primary?.kind === "finite" ? forecast.primary.value : null : null }, limitations: ["Counts describe only the supplied pinned control challenge.",
      "The operator and reviewer attest authorization; independent organizational verification is outside the application.", scope.dataHandling.providerDelivery === "none" ? "The declared no-provider route keeps HAL and SAL inference disabled." : "Model interpretations require a separately reviewed local route and independent verification."] };
}
