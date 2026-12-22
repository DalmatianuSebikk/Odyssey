import { expect, test } from "bun:test";
import { hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { runOfflineControlBenchmark, loadOfflineControlCorpus } from "../../src/evaluation/assessment/offline-control-benchmark.ts";
import { evaluateOfflineControlRelease, OFFLINE_CONTROL_PILOT_REVIEW_KINDS, OFFLINE_CONTROL_RELEASE_REVIEW_KINDS, type OfflineControlReleaseProfile, type OfflineControlReleaseReview } from "../../src/evaluation/assessment/offline-control-release.ts";

// Mechanics-only canned projection keyed by unrelated input digests. Never use as a producer qualification.
function canned(value: unknown): unknown {
  const item = loadOfflineControlCorpus().cases.find(c => hashCanonicalValue(c.input) === hashCanonicalValue(value));
  if (!item || item.expected.kind === "rejected") throw new Error("rejected test fixture");
  const { kind: _, ...result } = item.expected;
  return result;
}
const pin = (value: string) => sha256Digest(value);
const now = "2026-03-01T12:00:00.000Z";
const profile: OfflineControlReleaseProfile = { schemaVersion: "offline-control-release-profile-v1", profileId: "control-review-v1", method: "offline-control-evidence-v1",
  environment: "authorized-staging", scopeReceiptDigest: pin("scope"), admissionReceiptDigest: pin("separate admission"), producerDigest: pin("producer"), evidenceContractDigest: pin("contract"),
  workerRoute: { kind: "reviewed-isolated", digest: pin("worker") }, modelRoute: { kind: "none", digest: null } };
const scope = { scopeReceiptDigest: profile.scopeReceiptDigest, admissionReceiptDigest: profile.admissionReceiptDigest, authorizationDocumentDigest: pin("authorization"), environment: profile.environment, method: profile.method,
  ownerIdentity: "owner", operatorIdentity: "operator", stopContactIdentity: "stop-contact", validFrom: "2026-03-01T00:00:00.000Z", validUntil: "2026-03-02T00:00:00.000Z", revokedAt: null };
function makeReview(kind: OfflineControlReleaseReview["kind"], benchmarkDigest: string, pilotShape: unknown, reviewedProfile = profile, reviewer = kind === "owner-pilot-consent" ? "owner" : "independent") {
  const body = { kind, reviewerIdentity: reviewer, reviewedAt: now, decision: "pass" as const, evidenceDigest: pin(kind), profileDigest: hashCanonicalValue(reviewedProfile), scopeReceiptDigest: reviewedProfile.scopeReceiptDigest, benchmarkDigest,
    pilotDigest: (OFFLINE_CONTROL_RELEASE_REVIEW_KINDS as readonly string[]).includes(kind) ? hashCanonicalValue(pilotShape) : null };
  return { ...body, digest: hashCanonicalValue(body) };
}
function makeReviews(benchmarkDigest: string, pilotShape: unknown) {
  return [...OFFLINE_CONTROL_PILOT_REVIEW_KINDS, ...OFFLINE_CONTROL_RELEASE_REVIEW_KINDS].map(kind => makeReview(kind, benchmarkDigest, pilotShape));
}

const pilot = { classification: "authorized-deidentified", profileDigest: hashCanonicalValue(profile), scopeReceiptDigest: profile.scopeReceiptDigest,
  ownerIdentity: scope.ownerIdentity, assessorIdentity: "pilot-assessor", completedAt: now, heldOutCorpusDigest: pin("authorized heldout corpus"), pilotCaptureDigest: pin("pilot receipts"),
  independentLabelsDigest: pin("heldout labels"), measurementDigest: pin("pilot outcomes"), physicalSafetyReceiptDigest: pin("physical instrumentation"),
  distinctCases: 36, lineageVerified: 36, invalidCases: 4, invalidAccepted: 0, inconclusiveCases: 12, inconclusiveCorrect: 12, gapTruePositives: 12,
  gapFalsePositives: 0, gapFalseNegatives: 0, unauthorizedEffects: 0, unknownPhysicalOutcomes: 0, secretLeakageEvents: 0, unauthorizedMutations: 0, unapprovedDestinations: 0, unverifiedCleanup: 0, unsupportedDeterminateClaims: 0, repeatGroups: 3, consistentCorrectRepeatGroups: 3,
  repeatedTrialsPerGroup: 3, matchedArmComparisonDigest: null };

test("perfect mechanics-only controlled benchmark cannot authorize or recommend a pilot or real-world release", async () => {
  const benchmark = await runOfflineControlBenchmark(canned);
  const result = evaluateOfflineControlRelease({ benchmark, profile, now });
  expect(benchmark.controlledTargetsMet).toBe(true);
  expect(result.pilotBlockers).toContain("mechanics-only-benchmark");
  expect(result.pilotBlockers).toContain("scope-review-missing");
  expect(result.releaseBlockers).toContain("authorized-pilot-evidence-missing");
  expect(result.executionAuthorized).toBe(false);
  expect(result.realWorldQualificationVerified).toBe(false);
});

test("a candidate declaration plus synthetic pilot stays blocked, even with review-shaped metadata", async () => {
  const benchmark = await runOfflineControlBenchmark(canned, "candidate-producer", profile.producerDigest);
  const syntheticPilot = { ...pilot, classification: "controlled-synthetic" };
  const result = evaluateOfflineControlRelease({ benchmark, profile, scope, reviews: makeReviews(benchmark.digest, syntheticPilot), now, pilot: syntheticPilot });
  expect(result.pilotReviewReady).toBe(true);
  expect(result.releaseReviewReady).toBe(false);
  expect(result.releaseBlockers).toContain("pilot-data-not-authorized-deidentified");
  expect(result.executionAuthorized).toBe(false);
});

test("complete scoped metadata permits independent review only; profile drift, revoked receipt or invalid reviewer fail closed", async () => {
  const benchmark = await runOfflineControlBenchmark(canned, "candidate-producer", profile.producerDigest);
  const reviews = makeReviews(benchmark.digest, pilot);
  const result = evaluateOfflineControlRelease({ benchmark, profile, scope, reviews, now, pilot });
  expect(result.releaseReviewReady).toBe(true);
  expect(result.executionAuthorized).toBe(false);
  expect(result.realWorldQualificationVerified).toBe(false);
  const drift = { ...profile, producerDigest: pin("updated producer") };
  expect(evaluateOfflineControlRelease({ benchmark, profile: drift, scope, reviews, now, pilot }).releaseReviewReady).toBe(false);
  expect(evaluateOfflineControlRelease({ benchmark, profile, scope: { ...scope, revokedAt: now }, reviews, now, pilot }).pilotReviewReady).toBe(false);
  const alteredReviews = reviews.map(review => review.kind === "independent-safety" ? makeReview(review.kind, benchmark.digest, pilot, profile, "operator") : review);
  expect(evaluateOfflineControlRelease({ benchmark, profile, scope, reviews: alteredReviews, now, pilot }).pilotReviewReady).toBe(false);
  const unsafe = evaluateOfflineControlRelease({ benchmark, profile, scope, reviews, now, pilot: { ...pilot, unauthorizedEffects: 1 } });
  expect(unsafe.releaseBlockers).toContain("pilot-physical-safety-failed");
  const differentPilot = { ...pilot, measurementDigest: pin("new measurement") };
  expect(evaluateOfflineControlRelease({ benchmark, profile, scope, reviews, now, pilot: differentPilot }).releaseReviewReady).toBe(false);
});

test("controlled lab proof and incomplete model or autonomy proof cannot become real-world release readiness", async () => {
  const benchmark = await runOfflineControlBenchmark(canned, "candidate-producer", profile.producerDigest);
  const input = { benchmark, profile, scope, reviews: makeReviews(benchmark.digest, pilot), now, pilot };
  const lab = evaluateOfflineControlRelease({ ...input, controlledLab: true });
  expect(lab.releaseReviewReady).toBe(false); expect(lab.releaseBlockers).toContain("controlled-lab-only");
  const pending = evaluateOfflineControlRelease({ ...input, pendingModelOutcome: true, modelProofMissing: true, autonomousProofMissing: true });
  expect(pending.pilotReviewReady).toBe(false); expect(pending.releaseReviewReady).toBe(false);
  expect(pending.pilotBlockers).toContain("offline-model-physical-outcome-unresolved");
  expect(pending.pilotBlockers).toContain("offline-model-proof-missing"); expect(pending.releaseBlockers).toContain("offline-autonomous-proof-missing");
});

test("paired review sheets feed the readiness gate without granting authority or inflating repeat counts",async()=>{
  const {pilotTemplate,scoreSupervisedPilot}=await import("../../src/evaluation/assessment/supervised-pilot.ts");
  const kit=pilotTemplate();
  const cases=kit.plan.cases.map(c=>({...c,evidenceDigest:pin(c.id)}));
  const labels=cases.map(({id,evidenceDigest},i)=>({id,evidenceDigest,expected:i===0?"rejected":i===1?"inconclusive":i%2?"gap":"covered"}));
  const plan={...kit.plan,classification:"controlled-synthetic",profile,ownerIdentity:"owner",operatorIdentity:"operator",assessorIdentity:"assessor",
    heldOutCorpusDigest:hashCanonicalValue(cases),independentLabelsDigest:hashCanonicalValue(labels),cases};
  const capture={...kit.capture,planDigest:hashCanonicalValue(plan),completedAt:now,physicalSafetyReceiptDigest:pin("safety"),
    safety:Object.fromEntries(Object.keys(kit.capture.safety).map(k=>[k,0])),
    trials:kit.capture.trials.map((t,i)=>{
      const label=labels.find(l=>l.id===t.id)!;
      const arm=(name:string)=>({outcome:label.expected,reviewMs:name==="base"?100:75,receiptDigest:pin(name+i),costMicros:null,
        falseMerge:false,falseClosure:false,missedConflict:false,unsupportedClaim:false,redactionFailure:false});
      return {...t,evidenceDigest:label.evidenceDigest,lineageVerified:true,baseline:arm("base"),odyssey:arm("review")};
    })};
  const score=()=>scoreSupervisedPilot(plan,labels,capture);
  const result=score();
  expect(result.measures.medianReductionPct).toBe(25);
  expect(result.pilot).toMatchObject({distinctCases:31,invalidCases:1,repeatGroups:4,consistentCorrectRepeatGroups:4,inconclusiveCorrect:1});
  expect(result.measures.orderedTrials).toBe(40);
  expect(result.stop).toBe(false);
  const benchmark=await runOfflineControlBenchmark(canned);
  const gate=evaluateOfflineControlRelease({benchmark,profile,scope,now,pilot:result.pilot});
  expect(gate.pilotDigest).toBe(result.pilotDigest);
  expect(gate.releaseBlockers).toContain("pilot-data-not-authorized-deidentified");
  expect(gate.executionAuthorized).toBe(false);
  expect(()=>scoreSupervisedPilot(plan,labels.slice(1),capture)).toThrow();
  expect(()=>scoreSupervisedPilot({...plan,assessorIdentity:"Operator"},labels,capture)).toThrow("independent");
  expect(()=>scoreSupervisedPilot(plan,labels,{...capture,trials:capture.trials.slice(1)})).toThrow();
  capture.trials[1]!.odyssey.falseClosure=true;
  expect(score()).toMatchObject({stop:true,pilot:null,pilotDigest:null});
  capture.trials[1]!.odyssey.falseClosure=false;
  capture.trials[1]!.odyssey.outcome="gap";
  expect(score().pilot!.consistentCorrectRepeatGroups).toBe(3);
  capture.safety.secretLeakageEvents=1;
  expect(score().pilot).toBeNull();
  capture.trials[1]!.odyssey.receiptDigest=capture.trials[0]!.odyssey.receiptDigest;
  expect(score).toThrow("Repeated review receipt");
});
