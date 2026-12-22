import { deriveStableId, evidenceReferenceFromRecord, hashCanonicalValue, sha256Digest, type EvidenceRecord,
  type NormalizedFeatureRecord, type ObservationRecord, type Sha256Digest, type JsonPointerLocator } from "../contracts/index.ts";
import { ASSESSMENT_ACCOUNT_METHOD, ASSESSMENT_ACCOUNT_SERVICE, accountReadScopeDigest, parseAccountReadEvidence, parseAccountReadParameters,
  parseAssessmentAccountGrant, type AccountReadEvidence, type AssessmentAccountGrant } from "../contracts/assessment-session.ts";
import { CONTROL_EVIDENCE_ARTIFACT_ID, CONTROL_EVIDENCE_METHOD, parseControlEvidence, parseControlInspectParameters,
  type ControlEvidence } from "../contracts/assessment-profile.ts";

export interface ProfileAssessmentScope {
  readonly missionId: string;
  readonly engagementId: string;
  readonly engagementDigest: Sha256Digest;
  readonly planDigest: Sha256Digest;
  readonly runId: string;
}

/** Only attempts delivered from the scoped authorized receipt ledger are eligible. */
export interface ProfileEvidenceAttempt {
  readonly actionId: string;
  readonly actionDigest: Sha256Digest;
  readonly status: "reserved" | "succeeded" | "failed" | "outcome-unknown";
  readonly evidence: EvidenceRecord | null;
  readonly parameters: unknown;
}

interface ProjectedAttempt {
  readonly actionId: string;
  readonly actionDigest: Sha256Digest;
  readonly status: ProfileEvidenceAttempt["status"];
  readonly evidenceId: string | null;
  readonly contentHash: Sha256Digest | null;
  readonly verified: boolean;
}

export interface AccountAssessmentAttempt extends ProjectedAttempt {
  readonly context: AccountReadEvidence["context"] | null;
  readonly protectedControlVisible: boolean | null;
  readonly sessionCleanup: AccountReadEvidence["sessionCleanup"] | null;
  readonly vaultCleanup: AccountReadEvidence["vaultCleanup"] | null;
  readonly requests: AccountReadEvidence["requests"] | null;
}

export interface ControlAssessmentAttempt extends ProjectedAttempt {
  readonly expectedEventCount: number | null;
  readonly observedEventCount: number | null;
  readonly matchedDetectionCount: number | null;
}

type EvidencePin = { readonly runId: string; readonly evidenceId: string; readonly contentHash: Sha256Digest };

export interface AccountAssessmentProjection {
  readonly profile: "account-context-v1";
  readonly method: typeof ASSESSMENT_ACCOUNT_METHOD;
  readonly grantDigest: Sha256Digest;
  readonly verified: boolean;
  readonly outcome: "exposed" | "protected" | "inconclusive";
  readonly required: 2;
  readonly observed: number;
  readonly attempts: readonly AccountAssessmentAttempt[];
  readonly evidencePins: readonly EvidencePin[];
  readonly limitations: readonly string[];
}

export interface ControlAssessmentProjection {
  readonly profile: "control-evidence-v1";
  readonly method: typeof CONTROL_EVIDENCE_METHOD;
  readonly verified: boolean;
  readonly outcome: "covered" | "gap" | "inconclusive";
  readonly required: 1;
  readonly observed: number;
  readonly attempts: readonly ControlAssessmentAttempt[];
  readonly evidencePins: readonly EvidencePin[];
  readonly limitations: readonly string[];
}

const ACCOUNT_LIMITATIONS = [
  "Only the owned synthetic protected-control metadata and the two approved account contexts are assessed.",
  "An authenticated visible response is the prerequisite comparator. No real-data or impact finding is established.",
] as const;
const CONTROL_LIMITATIONS = [
  "Detection observations are bounded to the pinned supplied telemetry and controlled synthetic test-event identities.",
  "A missed detection is a control-evidence gap for the supplied challenge only. No live operation or real target is assessed.",
] as const;

function boundEvidence(scope: ProfileAssessmentScope, attempt: ProfileEvidenceAttempt, sourceId: string, artifactKind: string, acquisitionMethod: string): EvidenceRecord | null {
  const evidence = attempt.evidence;
  if (!evidence || evidence.missionId !== scope.missionId || evidence.runId !== scope.runId || !evidence.synthetic ||
      evidence.basis !== "observed" || evidence.trustClass !== "untrusted-artifact" || evidence.mediaType !== "application/json" ||
      evidence.artifactKind !== artifactKind || evidence.provenance.sourceId !== sourceId || evidence.provenance.sourceRevision !== attempt.actionDigest ||
      evidence.provenance.sourcePath !== null || evidence.provenance.acquisitionMethod !== acquisitionMethod || evidence.provenance.derivationLinks.length !== 0 ||
      evidence.provenance.relationships.length !== 0 || evidence.byteLength !== new TextEncoder().encode(evidence.rawContent).byteLength ||
      evidence.byteLength > 16384 || evidence.contentHash !== sha256Digest(evidence.rawContent)) return null;
  return evidence;
}

function projectionBase(attempt: ProfileEvidenceAttempt, evidence: EvidenceRecord | null, verified: boolean): ProjectedAttempt {
  return { actionId: attempt.actionId, actionDigest: attempt.actionDigest, status: attempt.status,
    evidenceId: evidence?.evidenceId ?? null, contentHash: evidence?.contentHash ?? null, verified };
}

function pinsFor(scope: ProfileAssessmentScope, attempts: readonly ProjectedAttempt[]): EvidencePin[] {
  return attempts.flatMap(attempt => attempt.verified && attempt.evidenceId && attempt.contentHash
    ? [{ runId: scope.runId, evidenceId: attempt.evidenceId, contentHash: attempt.contentHash }] : []);
}

/** Evaluate anonymous and reader acquisitions only within the exact approved grant and run. */
export function projectAccountAssessment(grantValue: AssessmentAccountGrant, scope: ProfileAssessmentScope,
  attempts: readonly ProfileEvidenceAttempt[]): AccountAssessmentProjection {
  const grant = parseAssessmentAccountGrant(grantValue);
  const observations: AccountAssessmentAttempt[] = attempts.map(attempt => {
    let evidence: EvidenceRecord | null = null, result: AccountReadEvidence | null = null, context: AccountReadEvidence["context"] | null = null;
    try {
      const parameters = parseAccountReadParameters(attempt.parameters);
      context = parameters.context;
      if (parameters.grantDigest === grant.digest) {
        const candidate = boundEvidence(scope, attempt, ASSESSMENT_ACCOUNT_SERVICE, "account-result", "owned-account-fixture-http");
        if (candidate) {
          const parsed = parseAccountReadEvidence(JSON.parse(candidate.rawContent));
          const scopeDigest = accountReadScopeDigest({ ...scope, actionId: attempt.actionId });
          if (parsed.context === context && parsed.grantDigest === grant.digest && parsed.scopeDigest === scopeDigest &&
              candidate.provenance.ingestedAt >= grant.validFrom && (parsed.outcome !== "observed" || candidate.provenance.ingestedAt < grant.validUntil) &&
              (parsed.sessionExpiresAt === null || parsed.sessionExpiresAt <= grant.validUntil && (parsed.outcome !== "observed" || candidate.provenance.ingestedAt < parsed.sessionExpiresAt))) { result = parsed; evidence = candidate; }
        }
      }
    } catch { /* Invalid evidence stays an unverified attempt. */ }
    const verified = !!result && attempt.status === "succeeded" && result.outcome === "observed" && result.status === 200 && result.protectedControlVisible !== null;
    return { ...projectionBase(attempt, evidence, verified), context, protectedControlVisible: result?.protectedControlVisible ?? null,
      sessionCleanup: result?.sessionCleanup ?? null, vaultCleanup: result?.vaultCleanup ?? null, requests: result?.requests ?? null };
  });
  const anonymous = observations.find(attempt => attempt.context === "anonymous" && attempt.verified);
  const reader = observations.find(attempt => attempt.context === "reader" && attempt.verified);
  const observed = new Set(observations.filter(attempt => attempt.verified).map(attempt => attempt.context)).size;
  const verified = observations.length === 2 && !!anonymous && !!reader && reader.protectedControlVisible === true &&
    anonymous.actionId !== reader.actionId && anonymous.actionDigest !== reader.actionDigest && anonymous.evidenceId !== reader.evidenceId && anonymous.contentHash !== reader.contentHash;
  return { profile: "account-context-v1", method: ASSESSMENT_ACCOUNT_METHOD, grantDigest: grant.digest, verified,
    outcome: verified ? anonymous.protectedControlVisible ? "exposed" : "protected" : "inconclusive", required: 2, observed,
    attempts: observations, evidencePins: pinsFor(scope, observations), limitations: ACCOUNT_LIMITATIONS };
}

/** The reviewed original telemetry is included in the acquisition for independent replay. */
export function projectControlAssessment(scope: ProfileAssessmentScope, attempts: readonly ProfileEvidenceAttempt[]): ControlAssessmentProjection {
  const observations: ControlAssessmentAttempt[] = attempts.map(attempt => {
    let evidence: EvidenceRecord | null = null, result: ControlEvidence | null = null;
    try {
      const parameters = parseControlInspectParameters(attempt.parameters);
      const candidate = boundEvidence(scope, attempt, CONTROL_EVIDENCE_ARTIFACT_ID, "control-evidence", "local-control-evidence-read");
      if (candidate) {
        const parsed = parseControlEvidence(JSON.parse(candidate.rawContent));
        if (parsed.artifactId === parameters.artifactId && parsed.contentHash === parameters.contentHash && parsed.method === parameters.method) { result = parsed; evidence = candidate; }
      }
    } catch { /* Invalid evidence stays an unverified attempt. */ }
    return { ...projectionBase(attempt, evidence, !!result && attempt.status === "succeeded"), expectedEventCount: result?.expectedEventCount ?? null,
      observedEventCount: result?.observedEventCount ?? null, matchedDetectionCount: result?.matchedDetectionCount ?? null };
  });
  const attempt = observations[0];
  const verified = observations.length === 1 && !!attempt?.verified && attempt.expectedEventCount === attempt.observedEventCount;
  return { profile: "control-evidence-v1", method: CONTROL_EVIDENCE_METHOD, verified,
    outcome: verified ? attempt.matchedDetectionCount === attempt.expectedEventCount ? "covered" : "gap" : "inconclusive", required: 1,
    observed: observations.some(attempt => attempt.verified) ? 1 : 0, attempts: observations, evidencePins: pinsFor(scope, observations), limitations: CONTROL_LIMITATIONS };
}

function exactRecords(pins: readonly EvidencePin[], evidence: readonly EvidenceRecord[]): EvidenceRecord[] | null {
  const records = pins.map(pin => {
    const candidates = evidence.filter(row => row.evidenceId === pin.evidenceId && row.runId === pin.runId && row.contentHash === pin.contentHash && sha256Digest(row.rawContent) === pin.contentHash && row.synthetic);
    return candidates.length === 1 ? candidates[0]! : null;
  });
  return records.some(row => row === null) ? null : records as EvidenceRecord[];
}

function observedFeature(records: readonly EvidenceRecord[], propositionKey: string, statement: string, observedValue: boolean | number,
  algorithmId: string, limitations: readonly string[], locators: readonly JsonPointerLocator[]): readonly [ObservationRecord, NormalizedFeatureRecord] {
  const head = records[0]!;
  const evidenceRefs = records.map((record, index) => evidenceReferenceFromRecord(record, locators[index]!, record.artifactKind));
  const observation: ObservationRecord = { kind: "observation", observationId: deriveStableId("obs", [head.missionId, head.runId, propositionKey, ...records.map(row => row.evidenceId)]),
    missionId: head.missionId, runId: head.runId, domainId: "web-engagement", propositionKey, statement, basis: "observed", observedValue,
    unit: typeof observedValue === "number" ? "events" : null, evidenceRefs, derivedFrom: records.map(item => ({ nodeKind: "evidence", nodeId: item.evidenceId, relation: "derived-from" })),
    attribution: { sourceKind: "deterministic", producerId: "web-engagement", algorithmId, algorithmVersion: "1", inputDigest: hashCanonicalValue(records.map(item => item.contentHash)) },
    synthetic: true, limitations, recordedAt: records.map(row => row.provenance.ingestedAt).sort().at(-1)!,
  };
  const feature: NormalizedFeatureRecord = { kind: "normalized-feature", featureId: deriveStableId("feat", [observation.observationId]), missionId: observation.missionId,
    runId: observation.runId, domainId: observation.domainId, featureName: propositionKey, schemaVersion: typeof observedValue === "number" ? "count-v1" : "boolean-v1",
    valueKind: typeof observedValue === "number" ? "number" : "boolean", value: observedValue, unit: observation.unit, sourceObservationIds: [observation.observationId], evidenceRefs,
    normalizer: { algorithmId, version: "1", category: "normalizer" }, status: "computed", assumptions: [], limitations, recordedAt: observation.recordedAt };
  return [observation, feature];
}

/** Each independently attributed observation has its own evidence locator. */
export function observeAccountAssessment(projection: AccountAssessmentProjection, evidence: readonly EvidenceRecord[]): readonly (ObservationRecord | NormalizedFeatureRecord)[] {
  if (!projection.verified) return [];
  const originals = exactRecords(projection.evidencePins, evidence);
  if (!originals || originals.length !== 2 || new Set(originals.map(item => item.missionId)).size !== 1) return [];
  try {
    const anonymous = originals.find(item => parseAccountReadEvidence(JSON.parse(item.rawContent)).context === "anonymous");
    const reader = originals.find(item => parseAccountReadEvidence(JSON.parse(item.rawContent)).context === "reader");
    if (!anonymous || !reader) return [];
    const a = parseAccountReadEvidence(JSON.parse(anonymous.rawContent)), r = parseAccountReadEvidence(JSON.parse(reader.rawContent));
    if (a.outcome !== "observed" || r.outcome !== "observed" || a.protectedControlVisible === null || r.protectedControlVisible !== true ||
        a.grantDigest !== projection.grantDigest || r.grantDigest !== projection.grantDigest || projection.outcome !== (a.protectedControlVisible ? "exposed" : "protected")) return [];
    const key = "engagement.account-control";
    return [
      ...observedFeature([anonymous], `${key}.anonymous-visible`, "Anonymous visibility of the synthetic protected-control metadata.", a.protectedControlVisible, ASSESSMENT_ACCOUNT_METHOD, ACCOUNT_LIMITATIONS, ["/protectedControlVisible"]),
      ...observedFeature([reader], `${key}.reader-visible`, "Authorized reader visibility of the same synthetic protected-control metadata.", true, ASSESSMENT_ACCOUNT_METHOD, ACCOUNT_LIMITATIONS, ["/protectedControlVisible"]),
      ...observedFeature([anonymous, reader], `${key}.anonymous-exposure`, "Compared qualified anonymous and reader observations of the protected-control metadata.", a.protectedControlVisible, ASSESSMENT_ACCOUNT_METHOD, ACCOUNT_LIMITATIONS, ["/protectedControlVisible", "/protectedControlVisible"]),
    ];
  } catch { return []; }
}

export function observeControlAssessment(projection: ControlAssessmentProjection, evidence: readonly EvidenceRecord[]): readonly (ObservationRecord | NormalizedFeatureRecord)[] {
  if (!projection.verified) return [];
  const originals = exactRecords(projection.evidencePins, evidence);
  if (!originals || originals.length !== 1) return [];
  try {
    const value = parseControlEvidence(JSON.parse(originals[0]!.rawContent));
    const gap = value.expectedEventCount - value.matchedDetectionCount;
    if (value.expectedEventCount !== value.observedEventCount || projection.outcome !== (gap > 0 ? "gap" : "covered")) return [];
    const prefix = "engagement.control-coverage";
    return [
      ...observedFeature(originals, `${prefix}.expected-events`, "Issued controlled test events in supplied telemetry.", value.expectedEventCount, CONTROL_EVIDENCE_METHOD, CONTROL_LIMITATIONS, ["/expectedEventCount"]),
      ...observedFeature(originals, `${prefix}.observed-events`, "Matched observed controlled test events in supplied telemetry.", value.observedEventCount, CONTROL_EVIDENCE_METHOD, CONTROL_LIMITATIONS, ["/observedEventCount"]),
      ...observedFeature(originals, `${prefix}.detected-events`, "Matched detections for controlled test events.", value.matchedDetectionCount, CONTROL_EVIDENCE_METHOD, CONTROL_LIMITATIONS, ["/matchedDetectionCount"]),
      ...observedFeature(originals, `${prefix}.missing-detection-count`, "Issued and observed events lacking a supplied matching detection.", gap, CONTROL_EVIDENCE_METHOD, CONTROL_LIMITATIONS, ["/telemetry"]),
    ];
  } catch { return []; }
}
