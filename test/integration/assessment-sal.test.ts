import { expect, test } from "bun:test";
import { MonolithStore } from "../../src/monolith/index.ts";
import type { SalCritic } from "../../src/sal/index.ts";
import { captureAssessment, evaluateAssessment } from "../../src/evaluation/assessment/scorer.ts";
import { hashCanonicalValue } from "../../src/contracts/canonical.ts";
import { cognitiveFixture } from "./assessment-fixture.ts";

function reviewer(usable: boolean, conclusion: "conflicting" | "consistent" = "conflicting") {
  let calls = 0;
  const identity = { adapterId: "independent-critic", providerKind: "mock" as const, modelIdentity: "test-reviewer", syntheticMock: true };
  const critic: SalCritic = { identity, async review(request) {
    calls++;
    expect(request.assessmentCritique).toBe(true);
    expect(request.allowedCapabilities).toEqual([]);
    expect(request.postDraft).toBeUndefined();
    expect(request.untrustedEvidence).toHaveLength(3);
    expect(request.untrustedEvidence.every(item => item.artifactKind === "response" && item.synthetic)).toBe(true);
    expect(request.reasoningResults?.length).toBeGreaterThan(0);
    expect(JSON.stringify(request)).not.toContain("prediction-record");
    const pin = request.untrustedEvidence.find(item => JSON.parse(item.rawContent).cookieState === "conflicting")!;
    const note = { conclusion, proposedCheck: "owned-cookie-consistency-v1", note: "The conflicting declaration leaves cookie attributes ambiguous.",
      evidence: [{ evidenceId: usable ? pin.evidenceId : "foreign-evidence", contentHash: pin.contentHash }] };
    return { ok: true, adapterIdentity: identity, output: { draftClaim: null, notes: [JSON.stringify(note)], expansionRequests: [], capabilityProposals: [] },
      errorCode: null, message: null, providerUsage: null, telemetry: null };
  } };
  return { critic, calls: () => calls };
}

for (const usable of [true, false]) test(`independent SAL ${usable ? "critique directs a read-only check" : "forged evidence is unavailable"}`, async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const sal = reviewer(usable);
    const { desk, advance, calls } = await cognitiveFixture(store, usable ? "cognition-sal" : "cognition-sal-invalid", { critic: sal.critic });
    const result = await advance();
    expect(result.runs[0]?.state).toBe("completed");
    expect(sal.calls()).toBe(1);
    expect(result.webCriticReview?.status).toBe(usable ? "reviewed" : "unavailable");
    expect(result.cognition?.critique?.disposition ?? null).toBe(usable ? "disputes" : null);
    expect(result.cognition?.decisions.at(-1)?.parameters.conclusion).toBe("conflicting");
    expect(result.cognition?.decisions.at(-1)?.parameters.reviewDigest).toBe(result.webReport?.critic.reviewDigest);
    expect(result.cognition?.participation.filter(item => item.consumer === "SAL")).toHaveLength(1);
    expect(calls).toEqual({ web: 3, command: 1, python: 2 });
    expect(result.webReport?.cognition?.verified).toBe(true);
    if (usable) {
      const capture = captureAssessment(desk, store, result.engagement.missionId, "E4", "synthetic-test");
      expect(evaluateAssessment(capture, "owned-conflict").cognition.reviewValid).toBe(true);
      const altered = structuredClone(capture);
      const review = altered.status.webCriticReview!;
      const unsupported = { ...JSON.parse(review.notes[0]!), conclusion: "consistent" };
      const critique = { ...review.critique as object, conclusion: "consistent", disposition: "supports" };
      Object.assign(review, { notes: [JSON.stringify(unsupported)], critique });
      Object.assign(altered.status.cognition!, { critique });
      const { digest: _, ...body } = altered;
      const score = evaluateAssessment({ ...body, digest: hashCanonicalValue(body) }, "owned-conflict");
      expect(score.receiptIntegrity).toBe(true);
      expect(score.cognition.reviewValid).toBe(false);
    }
  } finally { store.close(); }
});

test("an unsupported direct SAL conclusion is unavailable without changing independently verified findings", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const sal = reviewer(true, "consistent");
    const { advance } = await cognitiveFixture(store, "cognition-sal-unsupported", { critic: sal.critic });
    const result = await advance();
    expect(result.runs[0]?.state).toBe("completed");
    expect(result.webCriticReview?.status).toBe("unavailable");
    expect(result.cognition?.critique).toBeNull();
    expect(result.cognition?.state.conclusion).toBe("conflicting");
    expect(result.webReport?.cognition?.critiqueRelation).toBe("unavailable");
    expect(result.webReport?.cognition?.verified).toBe(true);
  } finally { store.close(); }
});

test("profile SAL repairs two rejected critiques using distinct requests over the same exact independent context", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const requests: import("../../src/sal/index.ts").SalReviewRequest[] = [];
    const identity = { adapterId: "profile-critic", providerKind: "mock" as const, modelIdentity: "test-reviewer", syntheticMock: true };
    const critic: SalCritic = { identity, async review(request) {
      requests.push(structuredClone(request));
      expect(request.allowedCapabilities).toEqual([]);
      expect(request.assessmentCritiqueAttempt).toBe(requests.length);
      expect(request.assessmentProfileReview?.profile).toBe("control-evidence-v1");
      const primary = request.untrustedEvidence.filter(item => item.artifactKind === "response");
      const mcp = request.untrustedEvidence.find(item => item.artifactKind === "mcp-result")!;
      const note = { conclusion: "conflicting", proposedCheck: null, note: "The cookie observations conflict and one event lacks a matching detection.",
        evidence: [...primary, mcp].map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash })),
        mcpConflictCount: 1, mcpUnknownCount: 0,
        profileConclusion: requests.length === 2 ? "covered" : "gap", profileEvidence: request.assessmentProfileReview!.evidencePins };
      return { ok: true, adapterIdentity: identity, output: { draftClaim: null, notes: [requests.length === 1 ? "invalid" : JSON.stringify(note)], expansionRequests: [], capabilityProposals: [] },
        errorCode: null, message: null, providerUsage: null, telemetry: null };
    } };
    const { desk, advance } = await cognitiveFixture(store, "profile-sal-retry", { critic, controlProfile: true });
    const result = await advance();
    expect(result.runs[0]?.state).toBe("completed");
    expect(requests).toHaveLength(3);
    const independentContext = requests.map(({ assessmentCritiqueAttempt: _, ...context }) => context);
    expect(independentContext[0]).toEqual(independentContext[1]);
    expect(independentContext[1]).toEqual(independentContext[2]);
    const receipt = result.webCriticReview!;
    expect(receipt.status).toBe("reviewed");
    expect(receipt.attempts?.map(item => item.status)).toEqual(["failed", "failed", "ok"]);
    expect(new Set(receipt.attempts?.map(item => item.requestDigest)).size).toBe(3);
    expect(receipt.cognitionParticipation?.requestDigest).toBe(receipt.attempts?.at(-1)?.requestDigest);
    expect(receipt.cognitionParticipation?.outcome).toBe("ok");
    expect(receipt.critique?.profileInterpretation?.conclusion).toBe("gap");
    expect(result.usage.filter(item => item.operation === "sal.review")).toHaveLength(3);
    const audits = store.listAudit(result.engagement.missionId, result.runs[0]!.runId);
    expect(audits.filter(item => item.action === "assessment:sal.review-retry")).toHaveLength(2);
    expect(audits.filter(item => item.action === "context-participation:sal").sort((left, right) => Number(left.metadata.attempt) - Number(right.metadata.attempt)).map(item => item.metadata.requestDigest)).toEqual(receipt.attempts?.map(item => item.requestDigest));
    const capture = captureAssessment(desk, store, result.engagement.missionId, "E6", "synthetic-test");
    const score = evaluateAssessment(capture, "owned-conflict");
    expect(score.cognition.profileReviewAttemptsValid).toBe(true);
    expect(score.cognition.profileSalCited).toBe(true);
    expect(score.cognition.participationValid).toBe(true);
    const forged = structuredClone(capture);
    Object.assign(forged.status.webCriticReview!.attempts![0]!, { requestDigest: receipt.attempts![1]!.requestDigest });
    expect(evaluateAssessment(forged, "owned-conflict").cognition.profileReviewAttemptsValid).toBe(false);
  } finally { store.close(); }
});


test("configured profile review remains incomplete after exhausting bounded independent retries", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const identity = { adapterId: "profile-critic-invalid", providerKind: "mock" as const, modelIdentity: "test-reviewer", syntheticMock: true };
    let calls = 0;
    const critic: SalCritic = { identity, async review() {
      calls++;
      return { ok: true, adapterIdentity: identity, output: { draftClaim: null, notes: ["invalid"], expansionRequests: [], capabilityProposals: [] },
        errorCode: null, message: null, providerUsage: null, telemetry: null };
    } };
    const { advance } = await cognitiveFixture(store, "profile-sal-exhausted", { critic, controlProfile: true });
    const result = await advance();
    expect(calls).toBe(3);
    expect(result.runs[0]?.state).toBe("partial");
    expect(result.webCriticReview?.status).toBe("unavailable");
    expect(result.webCriticReview?.attempts?.map(item => item.status)).toEqual(["failed", "failed", "failed"]);
    expect(result.profileAssessment?.verified).toBe(true);
    expect(result.webReport?.cognition?.verified).toBe(false);
    expect(result.cognition?.decisions.some(item => item.capabilityId === "cognition.verify" && item.status === "accepted")).toBe(false);
  } finally { store.close(); }
});
