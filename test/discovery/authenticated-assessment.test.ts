import { describe, expect, test } from "bun:test";
import { hashCanonicalValue, sha256Digest, type EvidenceRecord } from "../../src/contracts/index.ts";
import { ASSESSMENT_ACCOUNT_METHOD, ASSESSMENT_ACCOUNT_SERVICE, ASSESSMENT_ACCOUNT_IDENTITY,
  parseAssessmentAccountGrant, accountReadScopeDigest, type AccountReadEvidence, type AssessmentAccountGrant } from "../../src/contracts/assessment-session.ts";
import { projectAccountAssessment, observeAccountAssessment, type ProfileAssessmentScope, type ProfileEvidenceAttempt } from "../../src/discovery/assessment-profiles.ts";

const scope: ProfileAssessmentScope = { missionId: "mission-a", engagementId: "engagement-a", engagementDigest: sha256Digest("engagement"), planDigest: sha256Digest("plan"), runId: "run-a" };
const now = "2026-12-21T12:00:00.000Z";
const grant = (variant: AssessmentAccountGrant["variant"]) => parseAssessmentAccountGrant({ schemaVersion: "assessment-account-grant-v1", serviceId: ASSESSMENT_ACCOUNT_SERVICE,
  method: ASSESSMENT_ACCOUNT_METHOD, identityId: ASSESSMENT_ACCOUNT_IDENTITY, variant, validFrom: now, validUntil: "2026-12-21T13:00:00.000Z" });

function attempt(grant: AssessmentAccountGrant, context: "anonymous" | "reader", visible: boolean, patch: Partial<AccountReadEvidence> = {}): ProfileEvidenceAttempt {
  const actionId = `action-${context}`, actionDigest = hashCanonicalValue({ actionId, runId: scope.runId });
  const parameters = { serviceId: ASSESSMENT_ACCOUNT_SERVICE, method: ASSESSMENT_ACCOUNT_METHOD, context, grantDigest: grant.digest };
  const reader = context === "reader";
  const receipt: AccountReadEvidence = { ...parameters, schemaVersion: "assessment-account-read-v1", scopeDigest: accountReadScopeDigest({ ...scope, actionId }),
    identityId: reader ? ASSESSMENT_ACCOUNT_IDENTITY : null, sessionRef: reader ? "session-0123456789abcdef0123456789abcdef" : null,
    sessionExpiresAt: reader ? "2026-12-21T12:01:00.000Z" : null, outcome: "observed", status: 200, protectedControlVisible: visible,
    requests: { login: reader ? 1 : 0, read: 1, logout: reader ? 1 : 0 }, sessionCleanup: reader ? "verified" : "not-required", vaultCleanup: reader ? "verified" : "not-required", ...patch };
  const rawContent = JSON.stringify(receipt);
  const evidence: EvidenceRecord = { evidenceId: `evidence-${context}`, missionId: scope.missionId, runId: scope.runId, artifactKind: "account-result", mediaType: "application/json", basis: "observed", synthetic: true,
    trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent), byteLength: new TextEncoder().encode(rawContent).byteLength, rawContent,
    provenance: { sourceId: ASSESSMENT_ACCOUNT_SERVICE, sourcePath: null, sourceRevision: actionDigest, acquisitionMethod: "owned-account-fixture-http" as EvidenceRecord["provenance"]["acquisitionMethod"],
      capturedAt: null, ingestedAt: "2026-12-21T12:00:01.000Z", derivationLinks: [], relationships: [] } };
  return { actionId, actionDigest, status: "succeeded", parameters, evidence };
}

describe("qualified account-context assessment", () => {
  test("separate complete anonymous and reader contexts establish exposed or protected only from the actual receipts", () => {
    for (const [variant, visible, expected] of [["initial", true, "exposed"], ["remediated", false, "protected"]] as const) {
      const g = grant(variant);
      const attempts = [attempt(g, "reader", true), attempt(g, "anonymous", visible)];
      const assessment = projectAccountAssessment(g, scope, attempts);
      expect(assessment.verified).toBe(true);
      expect(assessment.outcome).toBe(expected);
      expect(assessment.required).toBe(2);
      expect(assessment.observed).toBe(2);
      expect(assessment.evidencePins).toHaveLength(2);
      expect(assessment.attempts.find(a => a.context === "reader")?.requests).toEqual({ login: 1, read: 1, logout: 1 });
      expect(assessment.attempts.find(a => a.context === "anonymous")?.requests).toEqual({ login: 0, read: 1, logout: 0 });
      const records = observeAccountAssessment(assessment, attempts.map(a => a.evidence!));
      expect(records).toHaveLength(6);
      const observations = records.filter(record => record.kind === "observation");
      expect(observations.map(row => row.observedValue)).toEqual([visible, true, visible]);
      expect(observations.map(row => row.evidenceRefs.length)).toEqual([1, 1, 2]);
      expect(observations[2]?.evidenceRefs[0]?.evidenceId).toBe("evidence-anonymous");
      expect(JSON.stringify(assessment)).not.toContain('"variant"');
    }
  });

  test("incomplete, duplicate, hidden reader, foreign identity, expired, failed cleanup and invalid pins stay inconclusive", () => {
    const g = grant("initial"), reader = attempt(g, "reader", true), anonymous = attempt(g, "anonymous", true);
    const variants: readonly (readonly ProfileEvidenceAttempt[])[] = [
      [anonymous], [reader, reader], [reader, anonymous, anonymous], [attempt(g, "reader", false), anonymous],
      [attempt(g, "reader", true, { identityId: null }), anonymous],
      [attempt(g, "reader", true, { sessionCleanup: "unknown" }), anonymous],
      [attempt(g, "reader", true, { sessionExpiresAt: "2026-12-21T12:00:00.500Z" }), anonymous],
      [attempt(g, "reader", true, { vaultCleanup: "unknown" }), anonymous],
      [{ ...reader, status: "failed" }, anonymous],
      [{ ...reader, evidence: { ...reader.evidence!, runId: "foreign-run" } }, anonymous],
      [{ ...reader, evidence: { ...reader.evidence!, synthetic: false } }, anonymous],
      [{ ...reader, evidence: { ...reader.evidence!, rawContent: "{}" } }, anonymous],
      [{ ...reader, evidence: { ...reader.evidence!, provenance: { ...reader.evidence!.provenance, sourceRevision: sha256Digest("another-action") } } }, anonymous],
      [{ ...reader, evidence: { ...reader.evidence!, provenance: { ...reader.evidence!.provenance, ingestedAt: "2026-12-21T13:00:00.000Z" } } }, anonymous],
      [attempt(g, "reader", true, { scopeDigest: sha256Digest("foreign-scope") }), anonymous],
      [attempt(grant("remediated"), "reader", true), anonymous],
    ];
    for (const attempts of variants) {
      const assessment = projectAccountAssessment(g, scope, attempts);
      expect(assessment.verified).toBe(false);
      expect(assessment.observed).toBeLessThanOrEqual(2);
      expect(assessment.outcome).toBe("inconclusive");
      expect(observeAccountAssessment(assessment, attempts.flatMap(a => a.evidence ? [a.evidence] : []))).toEqual([]);
    }
  });
});
