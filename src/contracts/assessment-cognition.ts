import { engagementHash, engagementId, strictRecord } from "./engagement.ts";
import { sha256Digest } from "./canonical.ts";
import { isAssessmentProfile, parseControlEvidence, type AssessmentProfile } from "./assessment-profile.ts";
import { parseAccountReadEvidence } from "./assessment-session.ts";
import type { Sha256Digest } from "./types.ts";

export const ASSESSMENT_COGNITION_METHOD = "owned-cookie-consistency-v1" as const;
export type AssessmentHypothesis = "consistent" | "conflicting";
export type AssessmentConclusion = AssessmentHypothesis | "unresolved";

export type AssessmentProfileConclusion = "exposed" | "protected" | "gap" | "covered" | "inconclusive";
export interface AssessmentProfileResultPin {
  readonly profile: AssessmentProfile;
  readonly evidencePins: readonly { readonly evidenceId: string; readonly contentHash: Sha256Digest }[];
}

export function assessmentProfileConclusions(profile: AssessmentProfile): readonly AssessmentProfileConclusion[] {
  return profile === "account-context-v1" ? ["exposed", "protected", "inconclusive"] : ["gap", "covered", "inconclusive"];
}

export function parseAssessmentProfileResultPin(value: unknown): AssessmentProfileResultPin {
  const pin = strictRecord(value, ["profile", "evidencePins"], "assessment profile interpretation");
  if (!isAssessmentProfile(pin.profile) || !Array.isArray(pin.evidencePins) || pin.evidencePins.length !== (pin.profile === "account-context-v1" ? 2 : 1))
    throw new Error("Profile interpretation requires the complete qualified evidence set.");
  const evidencePins = pin.evidencePins.map(value => {
    const item = strictRecord(value, ["evidenceId", "contentHash"], "profile evidence pin");
    return { evidenceId: engagementId(item.evidenceId, "profile evidence"), contentHash: engagementHash(item.contentHash, "profile result content") };
  });
  if (new Set(evidencePins.map(item => item.evidenceId)).size !== evidencePins.length) throw new Error("Profile evidence pins must be distinct.");
  return { profile: pin.profile, evidencePins };
}

/** Select and validate exact synthetic, sanitized receipts before rendering either cognitive consumer. */
export function readProfileInterpretation(pinValue: AssessmentProfileResultPin,
  evidence: readonly { evidenceId: string; contentHash: string; rawContent: string; artifactKind?: string }[]) {
  const pin = parseAssessmentProfileResultPin(pinValue);
  const records = pin.evidencePins.map(expected => {
    const matches = evidence.filter(item => item.evidenceId === expected.evidenceId && item.contentHash === expected.contentHash &&
      sha256Digest(item.rawContent) === expected.contentHash && item.artifactKind === (pin.profile === "account-context-v1" ? "account-result" : "control-evidence"));
    if (matches.length !== 1) throw new Error("Profile interpretation evidence is missing or differs from its pin.");
    const record = matches[0]!;
    return { ...expected, value: JSON.parse(record.rawContent) as unknown };
  });
  if (pin.profile === "account-context-v1") {
    const receipts = records.map(record => ({ ...record, value: parseAccountReadEvidence(record.value) }));
    const anonymous = receipts.find(record => record.value.context === "anonymous")?.value;
    const reader = receipts.find(record => record.value.context === "reader")?.value;
    if (!anonymous || !reader || anonymous.grantDigest !== reader.grantDigest || anonymous.scopeDigest === reader.scopeDigest) throw new Error("Profile account evidence must bind one anonymous and one reader observation to the approved grant.");
    const conclusion: AssessmentProfileConclusion = anonymous.outcome === "observed" && reader.outcome === "observed" && reader.protectedControlVisible === true && anonymous.protectedControlVisible !== null
      ? anonymous.protectedControlVisible ? "exposed" : "protected" : "inconclusive";
    return { conclusion, observations: receipts.map(({ evidenceId, contentHash, value }) => ({ evidenceId, contentHash, context: value.context, outcome: value.outcome,
      protectedControlVisible: value.protectedControlVisible, requests: value.requests, sessionCleanup: value.sessionCleanup, vaultCleanup: value.vaultCleanup })) };
  }
  const record = records[0]!, value = parseControlEvidence(record.value);
  const conclusion: AssessmentProfileConclusion = value.expectedEventCount !== value.observedEventCount ? "inconclusive" : value.expectedEventCount === value.matchedDetectionCount ? "covered" : "gap";
  return { conclusion, observations: [{ evidenceId: record.evidenceId, contentHash: record.contentHash, expectedEventCount: value.expectedEventCount,
    observedEventCount: value.observedEventCount, matchedDetectionCount: value.matchedDetectionCount, telemetry: value.telemetry }] };
}

export function profileInterpretationInstructions(profile: AssessmentProfile): string {
  return profile === "account-context-v1"
    ? "Compare the two account observations. With both reads observed, verified reader cleanup and protectedControlVisible true for the reader, report exposed if anonymous protectedControlVisible is true, or protected if it is false. Use inconclusive when either observation or the reader comparator is unavailable. The labels apply only to the approved synthetic metadata."
    : "Compare issuedEvents, observedEvents and detections in the supplied telemetry. With every issued event observed, report gap if any observed event lacks a matching detection, covered if all have detections. Use inconclusive for incomplete observation. These labels concern the supplied telemetry only.";
}

export type CognitiveCapability = "cognition.hypothesize" | "cognition.verify" | "cognition.replan";

export interface CognitiveHypothesisView {
  readonly hypothesis: AssessmentHypothesis;
  readonly hypothesisId: string;
  readonly revisionId: string | null;
  readonly statement: string;
  readonly state: "supported" | "contradicted" | "conflict" | "unknown";
  readonly supportingObservationIds: readonly string[];
  readonly contradictingObservationIds: readonly string[];
  readonly missingPrerequisites: readonly string[];
  readonly dependencyReview: boolean;
}

export interface AssessmentCognitiveState {
  readonly snapshotDigest: Sha256Digest;
  readonly evidencePins: readonly { evidenceId: string; contentHash: Sha256Digest }[];
  readonly coverage: {
    readonly expected: number;
    readonly observed: number;
    readonly consistent: number;
    readonly conflicting: number;
    readonly unknown: number;
    readonly missing: readonly string[];
  };
  readonly hypotheses: readonly CognitiveHypothesisView[];
  readonly conclusion: AssessmentConclusion;
  readonly heuristicEvaluationId: string | null;
  readonly calculationResultId: string | null;
  readonly reasoningIds: readonly string[];
  readonly knowledgeIds: readonly string[];
  readonly targetId: string | null;
  readonly predictionId: string | null;
  readonly outcomeId: string | null;
}

export interface CognitiveChoiceParameters {
  readonly snapshotDigest: Sha256Digest;
  readonly hypothesisId: string;
  readonly revisionId: string | null;
  readonly conclusion: AssessmentConclusion;
  readonly method: typeof ASSESSMENT_COGNITION_METHOD;
  readonly probability?: number;
  readonly reviewDigest?: Sha256Digest | null;
  readonly mcpResultPin?: { readonly evidenceId: string; readonly contentHash: Sha256Digest };
  readonly mcpConflictCount?: number;
  readonly mcpUnknownCount?: number;
  readonly profileResultPin?: AssessmentProfileResultPin;
  readonly profileConclusion?: AssessmentProfileConclusion;
}

export function isCognitiveCapability(value: unknown): value is CognitiveCapability {
  return value === "cognition.hypothesize" || value === "cognition.verify" || value === "cognition.replan";
}

export function parseCognitiveParameters(capability: CognitiveCapability, value: unknown, menu = false): CognitiveChoiceParameters {
  const keys = ["snapshotDigest", "hypothesisId", "revisionId", "conclusion", "method",
    ...(capability === "cognition.hypothesize" && !menu ? ["probability"] : []),
    ...(capability === "cognition.verify" ? ["reviewDigest", "mcpResultPin", "profileResultPin", ...(!menu ? ["mcpConflictCount", "mcpUnknownCount", "profileConclusion"] : [])] : [])];
  const r = strictRecord(value, keys, "assessment cognition parameters");
  if (r.method !== ASSESSMENT_COGNITION_METHOD || (r.conclusion !== "consistent" && r.conclusion !== "conflicting" && r.conclusion !== "unresolved"))
    throw new Error("Unsupported assessment cognition method or conclusion.");
  if (capability === "cognition.hypothesize" && r.conclusion === "unresolved") throw new Error("Choose a testable alternative.");
  if (capability === "cognition.replan" && r.conclusion !== "unresolved") throw new Error("Replan requests require an unresolved objective.");
  if (capability === "cognition.hypothesize" && !menu &&
      (typeof r.probability !== "number" || !Number.isFinite(r.probability) || r.probability < 0 || r.probability > 1))
    throw new Error("A prospective prediction requires an explicit model probability.");
  const mcpPin = r.mcpResultPin === undefined ? undefined : strictRecord(r.mcpResultPin, ["evidenceId", "contentHash"], "MCP interpretation pin");
  const validCount = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 3;
  if ((!mcpPin && (r.mcpConflictCount !== undefined || r.mcpUnknownCount !== undefined)) ||
      (mcpPin && !menu && (!validCount(r.mcpConflictCount) || !validCount(r.mcpUnknownCount)))) throw new Error("An MCP interpretation requires the exact evidence pin and bounded model-reported counts.");
  const profilePin = r.profileResultPin === undefined ? undefined : parseAssessmentProfileResultPin(r.profileResultPin);
  if ((!profilePin && r.profileConclusion !== undefined) || (profilePin && !menu && !assessmentProfileConclusions(profilePin.profile).includes(r.profileConclusion as AssessmentProfileConclusion)))
    throw new Error("A profile interpretation requires an exact evidence pin and a qualified model-reported conclusion.");
  return {
    ...(profilePin ? { profileResultPin: profilePin, ...(!menu ? { profileConclusion: r.profileConclusion as AssessmentProfileConclusion } : {}) } : {}),
    snapshotDigest: engagementHash(r.snapshotDigest, "cognitive snapshot"),
    hypothesisId: engagementId(r.hypothesisId, "hypothesis"),
    revisionId: r.revisionId === null ? null : engagementId(r.revisionId, "hypothesis revision"),
    conclusion: r.conclusion, method: ASSESSMENT_COGNITION_METHOD,
    ...(capability === "cognition.hypothesize" && !menu ? { probability: r.probability as number } : {}),
    ...(capability === "cognition.verify" ? { reviewDigest: r.reviewDigest === null ? null : engagementHash(r.reviewDigest, "critic review") } : {}),
    ...(mcpPin ? { mcpResultPin: { evidenceId: engagementId(mcpPin.evidenceId, "MCP result evidence"), contentHash: engagementHash(mcpPin.contentHash, "MCP result content") },
      ...(!menu ? { mcpConflictCount: r.mcpConflictCount as number, mcpUnknownCount: r.mcpUnknownCount as number } : {}) } : {}),
  };
}

export interface AssessmentCognitiveParticipation {
  readonly sequence: number;
  readonly consumer: "HAL" | "SAL";
  readonly contextSnapshotId: string;
  readonly requestDigest: Sha256Digest;
  readonly snapshotDigest: Sha256Digest;
  readonly reasoningIds: readonly string[];
  readonly knowledgeIds: readonly string[];
  readonly hypothesisIds: readonly string[];
  readonly evidenceIds: readonly string[];
  readonly outcome: "pending" | "ok" | "failed";
  readonly recordedAt: string;
}

export interface AssessmentCognitiveDecision {
  readonly sequence: number;
  readonly capabilityId: CognitiveCapability;
  readonly parameters: CognitiveChoiceParameters;
  readonly status: "accepted" | "rejected" | "review-requested";
  readonly reason: string;
  readonly contextSnapshotId: string;
  readonly recordedAt: string;
}

export interface AssessmentCritique {
  readonly disposition: "supports" | "disputes" | "unresolved";
  readonly proposedCheck: typeof ASSESSMENT_COGNITION_METHOD | null;
  readonly conclusion: AssessmentConclusion;
  readonly note: string;
  readonly profileInterpretation?: AssessmentProfileResultPin & { readonly conclusion: AssessmentProfileConclusion };
  readonly mcpInterpretation?: { readonly evidenceId: string; readonly contentHash: Sha256Digest; readonly conflicts: number; readonly unknown: number };
}

/** A matching evidence digest alone cannot clear a later operator hold. */
export function currentCognitiveVerification(state: AssessmentCognitiveState, decision: AssessmentCognitiveDecision, reviewDigest: Sha256Digest | null) {
  const pin = decision.parameters;
  return decision.capabilityId === "cognition.verify" && decision.status === "accepted" &&
    pin.snapshotDigest === state.snapshotDigest && pin.conclusion === state.conclusion && pin.reviewDigest === reviewDigest &&
    pin.revisionId !== null && state.hypotheses.some(h => h.hypothesisId === pin.hypothesisId &&
      h.hypothesis === state.conclusion && h.revisionId === pin.revisionId && h.state === "supported" && !h.dependencyReview);
}
