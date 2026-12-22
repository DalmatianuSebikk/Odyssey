import { canonicalJson, deriveStableId, evidenceReferenceFromRecord, hashCanonicalValue, sha256Digest, type EvidenceRecord,
  type NormalizedFeatureRecord, type ObservationRecord } from "../contracts/index.ts";
import { expectedMcpResult, parseMcpExecutionEvidence } from "../contracts/assessment-mcp.ts";

/** Compare the isolated analytical output with the exact original observed acquisitions. */
export function assessMcpResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): boolean {
  try {
    const result = parseMcpExecutionEvidence(JSON.parse(evidence.rawContent));
    const pins = originals.map(item => ({ evidenceId: item.evidenceId, runId: item.runId, contentHash: item.contentHash }));
    return evidence.artifactKind === "mcp-result" && evidence.synthetic && evidence.basis === "observed" &&
      evidence.trustClass === "untrusted-artifact" && evidence.mediaType === "application/json" && evidence.contentHash === sha256Digest(evidence.rawContent) &&
      evidence.provenance.sourceId === result.toolId && evidence.provenance.acquisitionMethod === "isolated-mcp-execution" &&
      originals.length === 3 && originals.every(item => item.synthetic && item.artifactKind === "response" && item.missionId === evidence.missionId &&
        item.runId === evidence.runId && item.provenance.acquisitionMethod === "owned-web-fixture-http" && item.contentHash === sha256Digest(item.rawContent)) &&
      hashCanonicalValue(result.inputs) === hashCanonicalValue(pins) &&
      hashCanonicalValue(evidence.provenance.derivationLinks) === hashCanonicalValue(pins.map(pin => pin.evidenceId)) &&
      result.status === "succeeded" && result.stdout === canonicalJson(expectedMcpResult(originals)) + "\n";
  } catch { return false; }
}

/** DISCOVERY produces an observed reproducibility check with original and derived evidence dependencies. */
export function observeAssessmentMcp(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): readonly [ObservationRecord, NormalizedFeatureRecord] {
  const propositionKey = "engagement.web.mcp-cookie-summary-matches";
  const algorithmId = "owned-http-mcp-cookie-summary-comparison";
  const verified = assessMcpResult(evidence, originals);
  const records = [evidence, ...originals];
  const observation: ObservationRecord = {
    kind: "observation", observationId: deriveStableId("obs", [evidence.missionId, evidence.runId, evidence.evidenceId, propositionKey]),
    missionId: evidence.missionId, runId: evidence.runId, domainId: "web-engagement", propositionKey,
    statement: "Compared reviewed MCP cookie metadata summary with the original synthetic response observations.",
    basis: "observed", observedValue: verified, unit: null,
    evidenceRefs: records.map(item => evidenceReferenceFromRecord(item, item === evidence ? "/stdout" : "", item.artifactKind)),
    derivedFrom: records.map(item => ({ nodeKind: "evidence", nodeId: item.evidenceId, relation: "derived-from" })),
    attribution: { sourceKind: "deterministic", producerId: "web-engagement", algorithmId, algorithmVersion: "1",
      inputDigest: hashCanonicalValue(records.map(item => item.contentHash)) },
    synthetic: true, limitations: ["Derived from the same three approved primary records. No independent target acquisition or vulnerability conclusion."], recordedAt: evidence.provenance.ingestedAt,
  };
  const feature: NormalizedFeatureRecord = { kind: "normalized-feature", featureId: deriveStableId("feat", [observation.observationId]),
    missionId: evidence.missionId, runId: evidence.runId, domainId: observation.domainId, featureName: propositionKey,
    schemaVersion: "boolean-v1", valueKind: "boolean", value: verified, unit: null, sourceObservationIds: [observation.observationId],
    evidenceRefs: observation.evidenceRefs, normalizer: { algorithmId, version: "1", category: "normalizer" },
    status: "computed", assumptions: [], limitations: observation.limitations, recordedAt: observation.recordedAt };
  return [observation, feature];
}
