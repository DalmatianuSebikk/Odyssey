import { hashCanonicalValue, sha256Digest, type RunRecord } from "../../src/contracts/index.ts";
import { parseEngagementRevision, parseAssessmentPlan } from "../../src/contracts/engagement.ts";
import { parseAssessmentAction } from "../../src/contracts/assessment-action.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import type { MonolithStore } from "../../src/monolith/index.ts";

export const NOW = "2026-12-21T10:00:00.000Z";
export const UNTIL = "2026-12-21T11:00:00.000Z";
export const LAB_CONTENT = '{"headers":{"content-type":"text/plain"}}';
export const LAB_PIN = { fixtureId: "web-lab", contentHash: sha256Digest(LAB_CONTENT) };

export function setupEngagement(store: MonolithStore, profile: "laboratory-fixture" | "laboratory-python" = "laboratory-fixture") {
  store.createMission({ missionId: "m", title: "Synthetic engagement", objective: "Inspect fixture", createdAt: NOW, updatedAt: NOW });
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId: "m", allowedFixtureRoots: [] }));
  const engagement = store.engagements.appendEngagement(parseEngagementRevision({
    schemaVersion: "engagement-v1", missionId: "m", engagementId: "e", revision: 1, previousDigest: null,
    recordedAt: NOW, operatorIdentity: "operator", kind: "penetration-testing", objective: "Inspect fixture",
    authorization: { reference: "lab", validFrom: NOW, validUntil: UNTIL },
    profile, fixtures: [LAB_PIN], allowedCapabilities: profile === "laboratory-fixture" ? ["fixture.fetch"] :
      ["fixture.fetch", "script.create", "script.revise", "workspace.list", "workspace.read"],
    automation: "action", limits: { actions: profile === "laboratory-fixture" ? 2 : 4, bytes: 1024, steps: profile === "laboratory-fixture" ? 2 : 4, wallMs: 300000 }, providerData: "local-only",
  }));
  const plan = store.engagements.appendPlan(parseAssessmentPlan({
    schemaVersion: "assessment-plan-v1", missionId: "m", engagementId: "e", engagementDigest: engagement.digest,
    planId: "p", revision: 1, previousDigest: null, recordedAt: NOW,
    phases: [{ phaseId: "phase", objective: "Read synthetic fixture", fixtureIds: ["web-lab"],
      capabilities: engagement.allowedCapabilities, maxActions: profile === "laboratory-fixture" ? 1 : 4 }],
  }));
  const pinned = { domainId: "engagement-laboratory", domainRevision: "0.1", dcsVersion: "0.1",
    questionId: "fixture", limits: supervisor.getPolicy().limits, allowedCapabilities: ["fixture.read"],
    effectiveSettingsHash: hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest }) };
  const run: RunRecord = store.createRun({
    runId: "r", missionId: "m", parentRunId: null, state: "pending", pinned,
    createdAt: NOW, updatedAt: NOW, completedAt: null, failure: null,
    cancellationRequestedAt: null, cancellationReason: null,
  });
  const gate = supervisor.authorizeRunTransition({ missionId: "m", run, toState: "running",
    reasonCode: "engagement-start", reason: "Synthetic test", now: NOW });
  if (!gate.allowed) throw new Error(gate.reason);
  store.commitAuthorizedTransition({ transition: gate.transition });
  const action = parseAssessmentAction({ actionId: "a", missionId: "m", runId: "r", engagementDigest: engagement.digest,
    planDigest: plan.digest, phaseId: "phase", actorRole: "hal", actorId: "hal-a",
    capabilityId: "fixture.fetch", capabilityVersion: "1", parameters: LAB_PIN, rationale: "Acquire evidence" });
  if (action.capabilityId !== "fixture.fetch") throw new Error("Fixture action expected.");
  return { supervisor, engagement, plan, action };
}
