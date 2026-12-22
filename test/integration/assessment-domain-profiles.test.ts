import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashCanonicalValue, sha256Digest, type EvidenceRecord } from "../../src/contracts/index.ts";
import { CONTROL_EVIDENCE_ARTIFACT_ID, CONTROL_EVIDENCE_DIGEST, CONTROL_EVIDENCE_METHOD, isAssessmentProfile, parseControlEvidence, parseControlInspectParameters,
  profileGovernance, profileMissionFamily } from "../../src/contracts/assessment-profile.ts";
import { executeControlEvidence } from "../../src/execution/control-evidence.ts";
import { projectControlAssessment, observeControlAssessment, type ProfileEvidenceAttempt, type ProfileAssessmentScope } from "../../src/discovery/assessment-profiles.ts";
import { readAssessmentProfileMethodManifest, readAssessmentProfileMethodReference, ASSESSMENT_PROFILE_METHOD_PACK_ID } from "../../src/knowledge/assessment-profile-methods.ts";

const scope: ProfileAssessmentScope = { missionId: "mission-b", engagementId: "engagement-b", engagementDigest: sha256Digest("engagement"), planDigest: sha256Digest("plan"), runId: "run-b" };
const parameters = { artifactId: CONTROL_EVIDENCE_ARTIFACT_ID, contentHash: CONTROL_EVIDENCE_DIGEST, method: CONTROL_EVIDENCE_METHOD };

function attempt(receipt: unknown): ProfileEvidenceAttempt {
  const actionId = "control-action", actionDigest = hashCanonicalValue({ actionId, scope, parameters });
  const rawContent = JSON.stringify(receipt);
  const evidence: EvidenceRecord = { evidenceId: "control-evidence", missionId: scope.missionId, runId: scope.runId, artifactKind: "control-evidence", mediaType: "application/json", basis: "observed", synthetic: true,
    trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent), byteLength: new TextEncoder().encode(rawContent).byteLength, rawContent,
    provenance: { sourceId: CONTROL_EVIDENCE_ARTIFACT_ID, sourcePath: null, sourceRevision: actionDigest, acquisitionMethod: "local-control-evidence-read" as EvidenceRecord["provenance"]["acquisitionMethod"],
      capturedAt: null, ingestedAt: "2026-12-21T12:00:01.000Z", derivationLinks: [], relationships: [] } };
  return { actionId, actionDigest, status: "succeeded", parameters, evidence };
}

describe("explicit assessment domain profiles", () => {
  test("governance scopes the qualified read-oriented account and supplied control methods", () => {
    expect(isAssessmentProfile("account-context-v1")).toBe(true);
    expect(isAssessmentProfile("live-testing")).toBe(false);
    expect(profileGovernance("account-context-v1").capabilityIds).toEqual(["account.read"]);
    expect(profileGovernance("account-context-v1").acceptedKinds).toContain("red-teaming");
    expect(profileMissionFamily("account-context-v1", "bug-bounty")).toBe("penetration-testing");
    expect(profileGovernance("control-evidence-v1").capabilityIds).toEqual(["control.inspect"]);
    expect(profileGovernance("control-evidence-v1").acceptedKinds).toContain("blue-teaming");
    expect(profileMissionFamily("control-evidence-v1", "purple-teaming")).toBe("purple-teaming");
    expect(profileGovernance("control-evidence-v1").unavailable).toContain("live-scanning");
    expect(() => profileMissionFamily("account-context-v1", "blue-teaming")).toThrow();
  });

  test("actual supplied control artifact has independently reproducible event counts and scoped evidence", () => {
    const receipt = executeControlEvidence(parameters);
    expect(receipt.expectedEventCount).toBe(3);
    expect(receipt.observedEventCount).toBe(3);
    expect(receipt.matchedDetectionCount).toBe(2);
    expect(parseControlEvidence(receipt)).toEqual(receipt);
    const observed = attempt(receipt);
    const assessment = projectControlAssessment(scope, [observed]);
    expect(assessment.verified).toBe(true);
    expect(assessment.outcome).toBe("gap");
    expect(assessment.evidencePins[0]?.evidenceId).toBe(observed.evidence?.evidenceId!);
    expect(assessment.observed).toBe(1);
    const records = observeControlAssessment(assessment, [observed.evidence!]);
    expect(records).toHaveLength(8);
    const features = records.filter(record => record.kind === "normalized-feature");
    expect(features.map(value => value.value)).toEqual([3,3,2,1]);
    expect(features[3]?.featureName).toContain("missing-detection-count");
  });

  test("unknown paths, changed source data, inflated counts, replayed or foreign acquisitions fail closed", () => {
    expect(() => parseControlInspectParameters({ ...parameters, path: "/etc/passwd" })).toThrow();
    expect(() => executeControlEvidence({ ...parameters, contentHash: sha256Digest("foreign fixture") })).toThrow();
    const receipt = executeControlEvidence(parameters);
    expect(() => parseControlEvidence({ ...receipt, matchedDetectionCount: 3 })).toThrow();
    expect(() => parseControlEvidence({ ...receipt, telemetry: { ...receipt.telemetry, detections: receipt.telemetry.issuedEvents }, matchedDetectionCount: 3 })).toThrow();
    const valid = attempt(receipt), invalid = [attempt({ ...receipt, observedEventCount: 1 }), attempt({ ...receipt, contentHash: sha256Digest("another fixture") }),
      { ...valid, status: "failed" as const }, { ...valid, evidence: { ...valid.evidence!, missionId: "foreign" } },
      { ...valid, evidence: { ...valid.evidence!, provenance: { ...valid.evidence!.provenance, sourceRevision: sha256Digest("wrong action") } } }];
    for (const entry of invalid) {
      const assessment = projectControlAssessment(scope, [entry]);
      expect(assessment.verified).toBe(false);
      expect(assessment.outcome).toBe("inconclusive");
      expect(observeControlAssessment(assessment, [entry.evidence!])).toEqual([]);
    }
    expect(projectControlAssessment(scope, [valid, valid]).verified).toBe(false);
  });

  test("reviewed method selection is profile-bound and drift is rejected", () => {
    const original = "knowledge/packs/odyssey-assessment-profiles";
    const temp = mkdtempSync(join(tmpdir(), "odyssey-profile-pack-"));
    const copied = join(temp, "pack");
    try {
      cpSync(original, copied, { recursive: true });
      expect(readAssessmentProfileMethodManifest(copied).extensionId).toBe(ASSESSMENT_PROFILE_METHOD_PACK_ID);
      const account = readAssessmentProfileMethodReference("account-context-v1", copied, "red-teaming");
      const control = readAssessmentProfileMethodReference("control-evidence-v1", copied, "purple-teaming");
      expect(account.referenceId).toContain("#account-context.md");
      expect(control.referenceId).toContain("#control-evidence.md");
      expect(account.referenceId).not.toEqual(control.referenceId);
      expect(() => readAssessmentProfileMethodReference("account-context-v1", copied, "blue-teaming")).toThrow();
      writeFileSync(join(copied, "account-context.md"), "Changed unreviewed content");
      expect(() => readAssessmentProfileMethodReference("account-context-v1", copied)).toThrow();
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });
});
