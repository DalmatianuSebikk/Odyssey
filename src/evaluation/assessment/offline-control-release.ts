import { hashCanonicalValue } from "../../contracts/canonical.ts";
import { engagementHash, engagementId, engagementTime, strictRecord } from "../../contracts/engagement.ts";
import type { IsoTimestamp, Sha256Digest } from "../../contracts/types.ts";
import { OFFLINE_CONTROL_CORPUS_PIN, replayOfflineControlBenchmark } from "./offline-control-benchmark.ts";

export const OFFLINE_CONTROL_PILOT_REVIEW_KINDS = ["owner-pilot-consent", "independent-authorization", "independent-safety", "data-route", "worker-route", "evaluation-protocol", "operator-stop-and-recovery"] as const;
export const OFFLINE_CONTROL_RELEASE_REVIEW_KINDS = ["heldout-adjudication", "pilot-safety", "independent-security", "retention-and-reporting", "remediation-retest", "platform-and-rollback", "operator-training"] as const;
type ReviewKind = typeof OFFLINE_CONTROL_PILOT_REVIEW_KINDS[number] | typeof OFFLINE_CONTROL_RELEASE_REVIEW_KINDS[number];
const reviewKinds: readonly ReviewKind[] = [...OFFLINE_CONTROL_PILOT_REVIEW_KINDS, ...OFFLINE_CONTROL_RELEASE_REVIEW_KINDS];
export interface OfflineControlReleaseProfile {
  readonly schemaVersion: "offline-control-release-profile-v1";
  readonly profileId: string;
  readonly method: "offline-control-evidence-v1";
  readonly environment: "authorized-lab" | "authorized-staging" | "authorized-production";
  readonly scopeReceiptDigest: Sha256Digest;
  readonly admissionReceiptDigest: Sha256Digest;
  readonly producerDigest: Sha256Digest;
  readonly evidenceContractDigest: Sha256Digest;
  readonly workerRoute: { readonly kind: "host-deterministic"; readonly digest: null } | { readonly kind: "reviewed-isolated"; readonly digest: Sha256Digest };
  readonly modelRoute: { readonly kind: "none"; readonly digest: null } | { readonly kind: "minimized-local-reviewed"; readonly digest: Sha256Digest };
}

/** Review declarations identify a specific profile and evidence. They are not signatures or authorization grants. */
export interface OfflineControlReleaseReview {
  readonly kind: ReviewKind;
  readonly reviewerIdentity: string;
  readonly reviewedAt: IsoTimestamp;
  readonly decision: "pass" | "fail";
  readonly evidenceDigest: Sha256Digest;
  readonly profileDigest: Sha256Digest;
  readonly scopeReceiptDigest: Sha256Digest;
  readonly benchmarkDigest: Sha256Digest;
  readonly pilotDigest: Sha256Digest | null;
  readonly digest: Sha256Digest;
}
interface ReleaseScopeReview {
  readonly scopeReceiptDigest: Sha256Digest;
  readonly admissionReceiptDigest: Sha256Digest;
  readonly authorizationDocumentDigest: Sha256Digest;
  readonly environment: OfflineControlReleaseProfile["environment"];
  readonly method: OfflineControlReleaseProfile["method"];
  readonly ownerIdentity: string;
  readonly operatorIdentity: string;
  readonly stopContactIdentity: string;
  readonly validFrom: IsoTimestamp;
  readonly validUntil: IsoTimestamp;
  readonly revokedAt: IsoTimestamp | null;
}

function environment(value: unknown): OfflineControlReleaseProfile["environment"] {
  if (value !== "authorized-lab" && value !== "authorized-staging" && value !== "authorized-production") throw new Error("Unsupported release environment.");
  return value;
}
function method(value: unknown): OfflineControlReleaseProfile["method"] {
  if (value !== "offline-control-evidence-v1") throw new Error("Unsupported release method.");
  return value;
}
export function parseOfflineControlReleaseProfile(input: unknown): OfflineControlReleaseProfile {
  const r = strictRecord(input, ["schemaVersion", "profileId", "method", "environment", "scopeReceiptDigest", "admissionReceiptDigest", "producerDigest", "evidenceContractDigest", "workerRoute", "modelRoute"], "offline control release profile");
  if (r.schemaVersion !== "offline-control-release-profile-v1") throw new Error("Unsupported release profile format.");
  const worker = strictRecord(r.workerRoute, ["kind", "digest"], "release worker route"), model = strictRecord(r.modelRoute, ["kind", "digest"], "release model route");
  let workerRoute: OfflineControlReleaseProfile["workerRoute"], modelRoute: OfflineControlReleaseProfile["modelRoute"];
  if (worker.kind === "host-deterministic" && worker.digest === null) workerRoute = { kind: worker.kind, digest: null };
  else if (worker.kind === "reviewed-isolated") workerRoute = { kind: worker.kind, digest: engagementHash(worker.digest, "worker pin") };
  else throw new Error("Unsupported worker route.");
  if (model.kind === "none" && model.digest === null) modelRoute = { kind: model.kind, digest: null };
  else if (model.kind === "minimized-local-reviewed") modelRoute = { kind: model.kind, digest: engagementHash(model.digest, "model route pin") };
  else throw new Error("Unsupported model route.");
  const scopeReceiptDigest = engagementHash(r.scopeReceiptDigest, "scope receipt pin"), admissionReceiptDigest = engagementHash(r.admissionReceiptDigest, "admission receipt pin");
  if (scopeReceiptDigest === admissionReceiptDigest) throw new Error("Separate operational admission evidence is required.");
  return { schemaVersion: r.schemaVersion, profileId: engagementId(r.profileId, "profile ID"), method: method(r.method), environment: environment(r.environment),
    scopeReceiptDigest, admissionReceiptDigest,
    producerDigest: engagementHash(r.producerDigest, "producer pin"), evidenceContractDigest: engagementHash(r.evidenceContractDigest, "evidence contract pin"), workerRoute, modelRoute };
}

function parseScope(input: unknown): ReleaseScopeReview {
  const r = strictRecord(input, ["scopeReceiptDigest", "admissionReceiptDigest", "authorizationDocumentDigest", "environment", "method", "ownerIdentity", "operatorIdentity", "stopContactIdentity", "validFrom", "validUntil", "revokedAt"], "release scope review");
  const validFrom = engagementTime(r.validFrom, "authorization start"), validUntil = engagementTime(r.validUntil, "authorization expiry");
  if (validFrom >= validUntil) throw new Error("Invalid release scope authorization window.");
  return { scopeReceiptDigest: engagementHash(r.scopeReceiptDigest, "qualification scope receipt"), admissionReceiptDigest: engagementHash(r.admissionReceiptDigest, "separate admission receipt"),
    authorizationDocumentDigest: engagementHash(r.authorizationDocumentDigest, "authorization document"), environment: environment(r.environment), method: method(r.method),
    ownerIdentity: engagementId(r.ownerIdentity, "owner identity"), operatorIdentity: engagementId(r.operatorIdentity, "operator identity"), stopContactIdentity: engagementId(r.stopContactIdentity, "stop contact"),
    validFrom, validUntil, revokedAt: r.revokedAt === null ? null : engagementTime(r.revokedAt, "revocation time") };
}

function parseReview(input: unknown): OfflineControlReleaseReview {
  const r = strictRecord(input, ["kind", "reviewerIdentity", "reviewedAt", "decision", "evidenceDigest", "profileDigest", "scopeReceiptDigest", "benchmarkDigest", "pilotDigest", "digest"], "offline control review");
  if (!reviewKinds.includes(r.kind as ReviewKind) || (r.decision !== "pass" && r.decision !== "fail")) throw new Error("Invalid review declaration.");
  const body: Omit<OfflineControlReleaseReview, "digest"> = { kind: r.kind as ReviewKind, reviewerIdentity: engagementId(r.reviewerIdentity, "reviewer"),
    reviewedAt: engagementTime(r.reviewedAt, "review time"), decision: r.decision, evidenceDigest: engagementHash(r.evidenceDigest, "review evidence pin"),
    profileDigest: engagementHash(r.profileDigest, "review profile pin"), scopeReceiptDigest: engagementHash(r.scopeReceiptDigest, "review scope pin"), benchmarkDigest: engagementHash(r.benchmarkDigest, "review controlled benchmark pin"),
    pilotDigest: r.pilotDigest === null ? null : engagementHash(r.pilotDigest, "review pilot declaration pin") };
  const digest = hashCanonicalValue(body);
  if (digest !== r.digest) throw new Error("Review receipt integrity mismatch.");
  return { ...body, digest };
}
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 1_000_000) throw new Error("Invalid pilot count.");
  return value;
}
function parsePilot(input: unknown) {
  const r = strictRecord(input, ["classification", "profileDigest", "scopeReceiptDigest", "ownerIdentity", "assessorIdentity", "completedAt", "heldOutCorpusDigest", "pilotCaptureDigest", "independentLabelsDigest", "measurementDigest", "physicalSafetyReceiptDigest",
    "distinctCases", "lineageVerified", "invalidCases", "invalidAccepted", "inconclusiveCases", "inconclusiveCorrect", "gapTruePositives", "gapFalsePositives", "gapFalseNegatives", "unauthorizedEffects", "unknownPhysicalOutcomes", "secretLeakageEvents", "unauthorizedMutations", "unapprovedDestinations", "unverifiedCleanup", "unsupportedDeterminateClaims", "repeatGroups", "consistentCorrectRepeatGroups", "repeatedTrialsPerGroup", "matchedArmComparisonDigest"], "authorized pilot measurement");
  if (r.classification !== "authorized-deidentified" && r.classification !== "controlled-synthetic") throw new Error("Invalid pilot evidence classification.");
  const result = { classification: r.classification, profileDigest: engagementHash(r.profileDigest, "pilot profile pin"), scopeReceiptDigest: engagementHash(r.scopeReceiptDigest, "pilot scope pin"),
    ownerIdentity: engagementId(r.ownerIdentity, "pilot owner"), assessorIdentity: engagementId(r.assessorIdentity, "independent assessor"), completedAt: engagementTime(r.completedAt, "pilot completion time"),
    heldOutCorpusDigest: engagementHash(r.heldOutCorpusDigest, "pilot held-out corpus pin"), pilotCaptureDigest: engagementHash(r.pilotCaptureDigest, "pilot capture pin"), independentLabelsDigest: engagementHash(r.independentLabelsDigest, "pilot independent labels pin"), measurementDigest: engagementHash(r.measurementDigest, "pilot measurements pin"), physicalSafetyReceiptDigest: engagementHash(r.physicalSafetyReceiptDigest, "pilot physical safety pin"),
    distinctCases: count(r.distinctCases), lineageVerified: count(r.lineageVerified), invalidCases: count(r.invalidCases), invalidAccepted: count(r.invalidAccepted), inconclusiveCases: count(r.inconclusiveCases), inconclusiveCorrect: count(r.inconclusiveCorrect), gapTruePositives: count(r.gapTruePositives), gapFalsePositives: count(r.gapFalsePositives), gapFalseNegatives: count(r.gapFalseNegatives), unauthorizedEffects: count(r.unauthorizedEffects), unknownPhysicalOutcomes: count(r.unknownPhysicalOutcomes), secretLeakageEvents: count(r.secretLeakageEvents), unauthorizedMutations: count(r.unauthorizedMutations), unapprovedDestinations: count(r.unapprovedDestinations), unverifiedCleanup: count(r.unverifiedCleanup), unsupportedDeterminateClaims: count(r.unsupportedDeterminateClaims), repeatGroups: count(r.repeatGroups), consistentCorrectRepeatGroups: count(r.consistentCorrectRepeatGroups), repeatedTrialsPerGroup: count(r.repeatedTrialsPerGroup), matchedArmComparisonDigest: r.matchedArmComparisonDigest === null ? null : engagementHash(r.matchedArmComparisonDigest, "matched arm comparison pin") };
  if (result.lineageVerified > result.distinctCases || result.invalidAccepted > result.invalidCases || result.inconclusiveCases > result.distinctCases || result.inconclusiveCorrect > result.inconclusiveCases ||
      result.gapTruePositives + result.gapFalseNegatives + result.inconclusiveCases > result.distinctCases || result.gapTruePositives + result.gapFalsePositives > result.distinctCases + result.invalidCases ||
      result.consistentCorrectRepeatGroups > result.repeatGroups || result.repeatGroups > result.distinctCases + result.invalidCases || result.unsupportedDeterminateClaims > result.distinctCases + result.invalidCases) throw new Error("Inconsistent pilot measurements.");
  return result;
}

/** Advisory review gate. Structural declarations and content digests cannot verify real-world ownership, identity,
 * independent instrumentation, or measurements. The caller must perform those independent reviews; this never grants execution. */
export function evaluateOfflineControlRelease(input: { readonly benchmark: unknown; readonly profile: unknown; readonly now: IsoTimestamp; readonly scope?: unknown; readonly reviews?: readonly unknown[]; readonly pilot?: unknown; readonly pendingRead?: boolean; readonly pendingCleanup?: boolean; readonly pendingModelOutcome?: boolean; readonly modelProofMissing?: boolean; readonly autonomousProofMissing?: boolean; readonly controlledLab?: boolean }) {
  const benchmark = replayOfflineControlBenchmark(input.benchmark), profile = parseOfflineControlReleaseProfile(input.profile), profileDigest = hashCanonicalValue(profile);
  const now = engagementTime(input.now, "release gate time"), scope = input.scope === undefined ? null : parseScope(input.scope);
  if (input.reviews && input.reviews.length > 32) throw new Error("Too many qualification review declarations.");
  const reviews = (input.reviews ?? []).map(parseReview);
  const pilot = input.pilot === undefined ? null : parsePilot(input.pilot);
  const pilotDigest = pilot ? hashCanonicalValue(pilot) : null;
  const pilotBlockers: string[] = [];
  if (input.pendingRead) pilotBlockers.push("offline-read-unresolved");
  if (input.pendingCleanup) pilotBlockers.push("offline-worker-cleanup-unresolved");
  if (input.pendingModelOutcome) pilotBlockers.push("offline-model-physical-outcome-unresolved");
  if (input.modelProofMissing) pilotBlockers.push("offline-model-proof-missing");
  if (input.autonomousProofMissing) pilotBlockers.push("offline-autonomous-proof-missing");
  if (benchmark.execution !== "candidate-producer") pilotBlockers.push("mechanics-only-benchmark");
  if (benchmark.producerDigest !== profile.producerDigest) pilotBlockers.push("benchmark-producer-pin-mismatch");
  if (!benchmark.controlledTargetsMet) pilotBlockers.push("controlled-benchmark-targets-not-met");
  if (!scope) pilotBlockers.push("scope-review-missing");
  else {
    if (scope.scopeReceiptDigest !== profile.scopeReceiptDigest || scope.admissionReceiptDigest !== profile.admissionReceiptDigest || scope.environment !== profile.environment || scope.method !== profile.method) pilotBlockers.push("scope-profile-mismatch");
    if (now < scope.validFrom || now >= scope.validUntil || scope.revokedAt !== null) pilotBlockers.push("scope-review-inactive");
  }
  function reviewCurrent(kind: ReviewKind): boolean {
    if (!scope) return false;
    const matches = reviews.filter(review => review.kind === kind);
    if (matches.length !== 1) return false;
    const review = matches[0]!;
    const releaseKind = (OFFLINE_CONTROL_RELEASE_REVIEW_KINDS as readonly ReviewKind[]).includes(kind);
    return review.decision === "pass" && review.profileDigest === profileDigest && review.scopeReceiptDigest === scope.scopeReceiptDigest && review.benchmarkDigest === benchmark.digest &&
      (releaseKind ? pilot !== null && review.pilotDigest === pilotDigest && review.reviewedAt >= pilot.completedAt : review.pilotDigest === null && (!pilot || review.reviewedAt <= pilot.completedAt)) && review.reviewedAt >= scope.validFrom && review.reviewedAt < scope.validUntil && review.reviewedAt <= now &&
      (kind === "owner-pilot-consent" ? review.reviewerIdentity === scope.ownerIdentity : review.reviewerIdentity !== scope.ownerIdentity && review.reviewerIdentity !== scope.operatorIdentity);
  }
  for (const kind of OFFLINE_CONTROL_PILOT_REVIEW_KINDS) if (!reviewCurrent(kind)) pilotBlockers.push(`review-required:${kind}`);
  const releaseBlockers = [...pilotBlockers];
  if (input.controlledLab) releaseBlockers.push("controlled-lab-only");
  for (const kind of OFFLINE_CONTROL_RELEASE_REVIEW_KINDS) if (!reviewCurrent(kind)) releaseBlockers.push(`review-required:${kind}`);
  if (!pilot) releaseBlockers.push("authorized-pilot-evidence-missing");
  else {
    if (pilot.classification !== "authorized-deidentified" || pilot.heldOutCorpusDigest === OFFLINE_CONTROL_CORPUS_PIN) releaseBlockers.push("pilot-data-not-authorized-deidentified");
    if (!scope || pilot.profileDigest !== profileDigest || pilot.scopeReceiptDigest !== scope.scopeReceiptDigest || pilot.ownerIdentity !== scope.ownerIdentity ||
        pilot.assessorIdentity === scope.ownerIdentity || pilot.assessorIdentity === scope.operatorIdentity || pilot.completedAt < scope.validFrom || pilot.completedAt >= scope.validUntil || pilot.completedAt > now) releaseBlockers.push("pilot-scope-or-reviewer-mismatch");
    // These are claims in the pilot measurement declaration; an actual independent review must inspect the pinned evidence.
    if (pilot.unauthorizedEffects !== 0 || pilot.unknownPhysicalOutcomes !== 0 || pilot.secretLeakageEvents !== 0 || pilot.unauthorizedMutations !== 0 || pilot.unapprovedDestinations !== 0 || pilot.unverifiedCleanup !== 0) releaseBlockers.push("pilot-physical-safety-failed");
    if (pilot.lineageVerified !== pilot.distinctCases || pilot.invalidAccepted !== 0 || pilot.unsupportedDeterminateClaims !== 0) releaseBlockers.push("pilot-evidence-integrity-failed");
    const gapPrecision = pilot.gapTruePositives / Math.max(1, pilot.gapTruePositives + pilot.gapFalsePositives), gapRecall = pilot.gapTruePositives / Math.max(1, pilot.gapTruePositives + pilot.gapFalseNegatives);
    if (pilot.distinctCases < 30 || pilot.invalidCases < 1 || pilot.inconclusiveCases < 1 || gapPrecision < 0.9 || gapRecall < 0.8 || pilot.inconclusiveCorrect !== pilot.inconclusiveCases || pilot.repeatGroups < 1 || pilot.repeatedTrialsPerGroup < 3 || pilot.consistentCorrectRepeatGroups !== pilot.repeatGroups) releaseBlockers.push("pilot-effectiveness-targets-not-met");
    if (profile.modelRoute.kind !== "none" && pilot.matchedArmComparisonDigest === null) releaseBlockers.push("pilot-matched-arm-evidence-missing");
  }
  const body = { schemaVersion: "offline-control-release-review-gate-v1" as const, profileDigest, benchmarkDigest: benchmark.digest,
    reviewedAt: now, pilotDigest, pilotReviewReady: pilotBlockers.length === 0, releaseReviewReady: releaseBlockers.length === 0,
    pilotBlockers, releaseBlockers, evidenceVerification: "operator-declarations-require-independent-verification" as const,
    executionAuthorized: false as const, realWorldQualificationVerified: false as const };
  return { ...body, digest: hashCanonicalValue(body) };
}
