import { expect, test } from "bun:test";
import { parseAssessmentAction } from "../../src/contracts/assessment-action.ts";
import { parseEngagementRevision } from "../../src/contracts/engagement.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { NOW, UNTIL, LAB_PIN } from "../helpers/engagement.ts";

const env = sha256Digest("qualified");
const raw = { schemaVersion: "engagement-v1", missionId: "m", engagementId: "e", revision: 1,
  previousDigest: null, recordedAt: NOW, operatorIdentity: "operator", kind: "penetration-testing",
  objective: "Synthetic analysis", authorization: { reference: "lab", validFrom: NOW, validUntil: UNTIL },
  profile: "laboratory-python", fixtures: [LAB_PIN], allowedCapabilities: ["fixture.fetch", "python.run"],
  automation: "phase", limits: { actions: 8, bytes: 65536, steps: 12, wallMs: 300000 }, providerData: "local-only",
  workerEnvironmentDigest: env };

test("Python execution requires a pinned qualified environment and a typed source revision", () => {
  const engagement = parseEngagementRevision(raw);
  expect(engagement.workerEnvironmentDigest).toBe(env);
  expect(() => parseEngagementRevision({ ...raw, workerEnvironmentDigest: undefined })).toThrow();
  expect(() => parseEngagementRevision({ ...raw, profile: "laboratory-fixture" })).toThrow();
  const action = parseAssessmentAction({ actionId: "a", missionId: "m", runId: "r", engagementDigest: engagement.digest,
    planDigest: sha256Digest("plan"), phaseId: "phase", actorRole: "hal", actorId: "model",
    capabilityId: "python.run", capabilityVersion: "1", parameters: { scriptId: "analysis", scriptDigest: sha256Digest("source"), environmentDigest: env },
    rationale: "Analyze fixture" });
  expect(action.capabilityId).toBe("python.run");
  expect(() => parseAssessmentAction({ ...action, parameters: { ...action.parameters, source: "print(1)" } })).toThrow();
});
