import { expect, test } from "bun:test";
import { parseEngagementRevision, parseAssessmentPlan } from "../../src/contracts/engagement.ts";
import { parseAssessmentAction } from "../../src/contracts/assessment-action.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { authorizeAssessmentAction } from "../../src/chandra/assessment-policy.ts";

const now = "2026-12-21T10:00:00.000Z";
const fixture = { fixtureId: "web-lab", contentHash: sha256Digest("fixture") };
const engagement = parseEngagementRevision({
  schemaVersion: "engagement-v1", missionId: "m", engagementId: "e", revision: 1, previousDigest: null,
  recordedAt: now, operatorIdentity: "operator", kind: "penetration-testing", objective: "Inspect fixture",
  authorization: { reference: "lab", validFrom: now, validUntil: "2026-12-21T11:00:00.000Z" },
  profile: "laboratory-fixture", fixtures: [fixture], allowedCapabilities: ["fixture.fetch"], automation: "action",
  limits: { actions: 2, bytes: 1024, steps: 2, wallMs: 300000 }, providerData: "local-only",
});
const plan = parseAssessmentPlan({
  schemaVersion: "assessment-plan-v1", missionId: "m", engagementId: "e", engagementDigest: engagement.digest,
  planId: "p", revision: 1, previousDigest: null, recordedAt: now,
  phases: [{ phaseId: "phase", objective: "Read synthetic fixture", fixtureIds: ["web-lab"],
    capabilities: ["fixture.fetch"], maxActions: 1 }],
});
const raw = { actionId: "a", missionId: "m", runId: "r", engagementDigest: engagement.digest,
  planDigest: plan.digest, phaseId: "phase", actorRole: "hal", actorId: "hal-a", capabilityId: "fixture.fetch",
  capabilityVersion: "1", parameters: fixture, rationale: "Acquire evidence" };
const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId: "m", allowedFixtureRoots: [] }));

test("ENG-01 strict fixture action and scope grant are bound to pins and actual actor", () => {
  const authorize = (action: unknown, time = now, actorId = "hal-a") => authorizeAssessmentAction({
    supervisor, engagement, plan, action: parseAssessmentAction(action), now: time, actor: { role: "hal", id: actorId },
  });
  const result = authorize(raw);
  expect(result.allowed).toBe(true);
  expect(result.audit.missionId).toBe("m");
  expect(authorize({ ...raw, missionId: "foreign" }).allowed).toBe(false);
  expect(authorize({ ...raw, parameters: { ...fixture, contentHash: sha256Digest("different") } }).allowed).toBe(false);
  expect(authorize({ ...raw, phaseId: "unapproved" }).allowed).toBe(false);
  expect(authorize(raw, "2026-12-21T11:00:00.000Z").allowed).toBe(false);
  expect(authorize(raw, now, "different").allowed).toBe(false);
});

test("unknown capability, extra parameters and path-shaped fixture IDs fail parsing", () => {
  for (const changes of [
    { capabilityId: "python.run" }, { capabilityId: "network.fetch" },
    { parameters: { ...fixture, url: "https://example.invalid" } },
    { parameters: { ...fixture, fixtureId: "../other" } },
  ]) expect(() => parseAssessmentAction({ ...raw, ...changes })).toThrow();
});

test("foreign operator and explicitly forbidden assessment capability are denied", () => {
  const operation = parseAssessmentAction({ ...raw, actorRole: "operator", actorId: "foreign" });
  expect(authorizeAssessmentAction({ supervisor, engagement, plan, action: operation, now,
    actor: { role: "operator", id: "foreign" } }).allowed).toBe(false);
  const forbidding = new ChandraSupervisor(createDefaultM0Policy({ missionId: "m", allowedFixtureRoots: [],
    forbiddenCapabilities: ["fixture.fetch"] }));
  expect(authorizeAssessmentAction({ supervisor: forbidding, engagement, plan, action: parseAssessmentAction(raw), now,
    actor: { role: "hal", id: "hal-a" } }).allowed).toBe(false);
});
