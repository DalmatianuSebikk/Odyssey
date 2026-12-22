import { describe, expect, test } from "bun:test";
import { hashCanonicalValue, sha256Digest } from "../../src/contracts/index.ts";
import {
  parseEngagementRevision, parseAssessmentPlan, assertPlanWithinEngagement,
} from "../../src/contracts/engagement.ts";

const now = "2026-12-21T10:00:00.000Z";
const until = "2026-12-21T11:00:00.000Z";
const fixture = { fixtureId: "web-lab", contentHash: sha256Digest("fixture") };
export const draft = {
  schemaVersion: "engagement-v1", missionId: "mission-a", engagementId: "engagement-a",
  revision: 1, previousDigest: null, recordedAt: now, operatorIdentity: "operator",
  kind: "penetration-testing", objective: "Inspect synthetic evidence",
  authorization: { reference: "lab-authorization", validFrom: now, validUntil: until },
  profile: "laboratory-fixture", fixtures: [fixture],
  allowedCapabilities: ["fixture.fetch"], automation: "action",
  limits: { actions: 2, bytes: 1024, steps: 2, wallMs: 300000 },
  providerData: "local-only",
};

describe("ENG-01 engagement contracts", () => {
  test("normalizes and pins a revision with deterministic canonical digest", () => {
    const revision = parseEngagementRevision(draft);
    const { digest, ...body } = revision;
    expect(digest).toEqual(hashCanonicalValue(body));
    expect(parseEngagementRevision(revision)).toEqual(revision);
    expect(() => parseEngagementRevision({ ...revision, objective: "changed" })).toThrow();
  });

  test("refuses unknown properties, live profiles, forbidden operations and invalid limits", () => {
    for (const changes of [
      { extra: true }, { profile: "live" }, { allowedCapabilities: ["network.fetch"] },
      { limits: { ...draft.limits, actions: -1 } }, { authorization: { ...draft.authorization, validUntil: now } },
      { providerData: "remote" }, { fixtures: [{ fixtureId: "../secret", contentHash: fixture.contentHash }] },
      { previousDigest: fixture.contentHash },
    ]) {
      expect(() => parseEngagementRevision({ ...draft, ...changes })).toThrow();
    }
  });

  test("plan envelopes cannot broaden approved fixtures, capabilities, or budget", () => {
    const revision = parseEngagementRevision(draft);
    const raw = {
      schemaVersion: "assessment-plan-v1", missionId: revision.missionId,
      engagementId: revision.engagementId, engagementDigest: revision.digest,
      planId: "plan-a", revision: 1, previousDigest: null, recordedAt: now,
      phases: [{ phaseId: "phase-a", objective: "Acquire fixture", fixtureIds: ["web-lab"],
        capabilities: ["fixture.fetch"], maxActions: 2 }],
    };
    const plan = parseAssessmentPlan(raw);
    expect(() => assertPlanWithinEngagement(plan, revision)).not.toThrow();
    expect(() => assertPlanWithinEngagement(parseAssessmentPlan({
      ...raw, phases: [{ ...raw.phases[0], fixtureIds: ["other"] }],
    }), revision)).toThrow();
    expect(() => assertPlanWithinEngagement(parseAssessmentPlan({
      ...raw, phases: [{ ...raw.phases[0], maxActions: 3 }],
    }), revision)).toThrow();
  });
});
