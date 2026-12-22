import { deriveStableId, evidenceReferenceFromRecord, hashCanonicalValue, sha256Digest,
  type DcsDeclaration, type DcsQuestionSpec, type EvidenceRecord, type IsoTimestamp,
  type NormalizedFeatureRecord, type ObservationRecord } from "../../contracts/index.ts";
import { parseWebAcquisition, type WebAcquisition } from "../../contracts/web-assessment.ts";

export const WEB_ENGAGEMENT_QUESTION: DcsQuestionSpec = {
  questionId: "config-metadata", description: "Observe and compare the approved synthetic HTTP response configuration metadata.",
  outputLabels: null, nonGoals: ["External target requests", "Vulnerability confirmation", "Executing response content"],
};

// The engagement scheduler uses this declaration explicitly. Generic offline runs cannot dispatch web capabilities.
export const WEB_ENGAGEMENT_DECLARATION: DcsDeclaration = {
  domainId: "web-engagement", domainRevision: "0.1", dcsVersion: "0.1", status: "m2-synthetic",
  implementedQuestionIds: [WEB_ENGAGEMENT_QUESTION.questionId], questions: [WEB_ENGAGEMENT_QUESTION],
  supportedArtifactKinds: ["response", "python-result"], supportedMediaTypes: ["application/json"],
  requiredEvidenceRoles: ["response"], optionalEvidenceRoles: ["python-result"],
  allowedOperations: ["web.fetch", "web.crawl", "web.inspect", "persistence.local", "python.run"],
  forbiddenOperations: ["network.fetch", "shell.exec", "subprocess.exec"],
  contextPriorityOrder: ["response", "python-result"], locatorSyntax: "json-pointer", versionSemanticsId: "not-applicable",
};

export const WEB_PYTHON_OUTPUT_SCHEMA = "Read the JSON input array from sys.stdin. Each input has a rawContent string containing one JSON web acquisition object. Decode it with json.loads(input_item['rawContent']). Copy exactly the following seven top-level keys, preserving values and input order: path, status, contentType, nosniff, cookieSecure, cookieHttpOnly, cookieState. They are case-sensitive. path and cookieState are strings; status is an integer; contentType is a string or null; nosniff, cookieSecure and cookieHttpOnly are booleans or null. A conflicting cookieState has null cookieSecure and cookieHttpOnly. Preserve nulls (Python None); do not infer missing values or vulnerability labels. Print exactly one JSON object with the responses array using print(json.dumps({'responses': rows})).";

type WebResponseSummary = Pick<WebAcquisition, "path" | "status" | "contentType" | "nosniff" | "cookieSecure" | "cookieHttpOnly" | "cookieState">;

function requireSyntheticRecord(evidence: EvidenceRecord, artifactKind: string, method: string): void {
  if (!evidence.synthetic || evidence.basis !== "observed" || evidence.artifactKind !== artifactKind ||
      evidence.mediaType !== "application/json" || evidence.trustClass !== "untrusted-artifact" ||
      evidence.provenance.acquisitionMethod !== method || evidence.contentHash !== sha256Digest(evidence.rawContent) ||
      evidence.byteLength !== new TextEncoder().encode(evidence.rawContent).length) {
    throw new Error("Evidence does not match the observed synthetic acquisition contract.");
  }
}

function readResponse(evidence: EvidenceRecord): WebAcquisition {
  requireSyntheticRecord(evidence, "response", "owned-web-fixture-http");
  const response = parseWebAcquisition(JSON.parse(evidence.rawContent));
  if (response.resourceId !== evidence.provenance.sourceId || evidence.provenance.derivationLinks.length !== 0 ||
      !["absent", "consistent", "conflicting", "unknown"].some(state => state === response.cookieState)) {
    throw new Error("Web response provenance or cookie state is invalid.");
  }
  if (response.cookieState === "consistent") {
    if (typeof response.cookieSecure !== "boolean" || typeof response.cookieHttpOnly !== "boolean") {
      throw new Error("Consistent cookie metadata is incomplete.");
    }
  } else if (response.cookieSecure !== null || response.cookieHttpOnly !== null) {
    throw new Error("Ambiguous or absent cookie metadata cannot establish attribute values.");
  }
  return response;
}

function summary(response: WebAcquisition): WebResponseSummary {
  return { path: response.path, status: response.status, contentType: response.contentType, nosniff: response.nosniff,
    cookieSecure: response.cookieSecure, cookieHttpOnly: response.cookieHttpOnly, cookieState: response.cookieState };
}

/** Derive factual response metadata only from committed, normalized, owned laboratory acquisitions. */
export function observeWebResponseRecords(evidence: EvidenceRecord, now: IsoTimestamp): ObservationRecord[] {
  const response = readResponse(evidence);
  const fields = response.outcome === "observed" ? { outcome: response.outcome, ...summary(response) }
    : { outcome: response.outcome, status: response.status, path: response.path };
  const limitations = ["Owned synthetic HTTP laboratory metadata only."];
  if (response.outcome !== "observed") limitations.push("Configuration metadata is unavailable for this acquisition outcome.");
  if (response.cookieState === "conflicting") limitations.push("Conflicting cookie attributes remain ambiguous.");
  return Object.entries(fields).map(([field, value]) => ({
    kind: "observation", observationId: deriveStableId("obs", [evidence.missionId, evidence.runId, evidence.evidenceId, field]),
    missionId: evidence.missionId, runId: evidence.runId, domainId: WEB_ENGAGEMENT_DECLARATION.domainId,
    propositionKey: `engagement.web.${response.resourceId}.${field}`,
    statement: `Observed normalized ${field} for the owned synthetic HTTP response at ${response.path}.`,
    basis: "observed", observedValue: value, unit: null,
    evidenceRefs: [evidenceReferenceFromRecord(evidence, `/${field}`, "response")],
    derivedFrom: [{ nodeKind: "evidence", nodeId: evidence.evidenceId, relation: "derived-from" }],
    attribution: { sourceKind: "deterministic", producerId: WEB_ENGAGEMENT_DECLARATION.domainId,
      algorithmId: "owned-http-response-observation", algorithmVersion: "1", inputDigest: hashCanonicalValue([evidence.evidenceId, evidence.contentHash]) },
    synthetic: true, limitations, recordedAt: now,
  }));
}

interface PythonResultDescription { readonly verified: boolean; readonly reason: string; readonly mismatchPaths: string[] }

function invalid(reason: string, mismatchPaths: string[] = []): PythonResultDescription {
  return { verified: false, reason, mismatchPaths };
}

function readPythonResult(evidence: EvidenceRecord): Record<string, unknown> {
  requireSyntheticRecord(evidence, "python-result", "isolated-python-execution");
  const raw: unknown = JSON.parse(evidence.rawContent);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid Python result envelope.");
  return raw as Record<string, unknown>;
}

function scopedResponses(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): Map<string, WebAcquisition> {
  const responses = new Map<string, WebAcquisition>();
  const resourceIds = new Set<string>();
  for (const original of originals) {
    if (original.missionId !== evidence.missionId || original.runId !== evidence.runId || responses.has(original.evidenceId)) {
      throw new Error("Python result references an invalid or duplicate original in the current run.");
    }
    const response = readResponse(original);
    if (resourceIds.has(response.resourceId)) throw new Error("Duplicate original HTTP resource acquisition.");
    resourceIds.add(response.resourceId);
    responses.set(original.evidenceId, response);
  }
  return responses;
}

/** Verify only complete observed 200 acquisitions with exact worker input pins, independent of HAL. */
export function describeWebPythonResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): PythonResultDescription {
  try {
    const result = readPythonResult(evidence);
    const responses = scopedResponses(evidence, originals);
    const links = evidence.provenance.derivationLinks;
    if (!originals.length || links.length !== originals.length || new Set(links).size !== links.length ||
        links.some(id => !responses.has(id))) return invalid("Python evidence input coverage does not match the authorized originals.");
    const pins = links.map(id => {
      const original = originals.find(item => item.evidenceId === id)!;
      return { evidenceId: id, runId: original.runId, contentHash: original.contentHash };
    });
    if (!Array.isArray(result.inputs) || hashCanonicalValue(result.inputs) !== hashCanonicalValue(pins)) {
      return invalid("Python result input pins do not match the committed original response evidence.");
    }
    const ordered = links.map(id => responses.get(id)!);
    if (ordered.some(response => response.outcome !== "observed" || response.status !== 200 || response.cookieState === "unknown")) {
      return invalid("Required HTTP response metadata was unavailable; independent verification is incomplete.");
    }
    const expected = ordered.map(summary);
    if (result.status !== "succeeded" || result.exitCode !== 0 || result.cleanupVerified !== true || typeof result.stdout !== "string") {
      return invalid("Execution was unsuccessful. Use the actual error to correct the program.");
    }
    let actual: unknown;
    try { actual = JSON.parse(result.stdout); } catch { return invalid("stdout failed independent JSON verification: print one valid JSON object."); }
    if (hashCanonicalValue(actual) === hashCanonicalValue({ responses: expected })) {
      return { verified: true, reason: "Output independently matches the required synthetic HTTP metadata.", mismatchPaths: [] };
    }
    const root = actual && typeof actual === "object" && !Array.isArray(actual) ? actual as Record<string, unknown> : null;
    if (!root || !Array.isArray(root.responses) || root.responses.length !== expected.length || Object.keys(root).length !== 1) {
      return invalid("stdout failed independent JSON result verification: expected exactly a responses array with one row per pinned input.", ["/responses"]);
    }
    const paths: string[] = [];
    const rows = root.responses;
    expected.forEach((row, index) => {
      const actualRow = rows[index];
      if (!actualRow || typeof actualRow !== "object" || Array.isArray(actualRow)) { paths.push(`/responses/${index}`); return; }
      const actualFields = actualRow as Record<string, unknown>;
      for (const [field, value] of Object.entries(row)) {
        if (!Object.hasOwn(actualFields, field) || actualFields[field] !== value) paths.push(`/responses/${index}/${field}`);
      }
      if (Object.keys(actualFields).some(key => !Object.hasOwn(row, key))) paths.push(`/responses/${index}`);
    });
    return invalid("stdout failed independent result verification: listed output paths differ from the original response metadata. Check exact field paths and preserve nulls.", paths);
  } catch { return invalid("Python result or original HTTP evidence could not be independently verified."); }
}

export function assessWebPythonResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): boolean {
  return describeWebPythonResult(evidence, originals).verified;
}

export function observeWebPythonResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): [ObservationRecord, NormalizedFeatureRecord] {
  const result = readPythonResult(evidence);
  scopedResponses(evidence, originals);
  const verification = describeWebPythonResult(evidence, originals);
  const observation: ObservationRecord = {
    kind: "observation", observationId: deriveStableId("obs", [evidence.missionId, evidence.runId, evidence.evidenceId, "python-verified"]),
    missionId: evidence.missionId, runId: evidence.runId, domainId: WEB_ENGAGEMENT_DECLARATION.domainId,
    propositionKey: "engagement.web.python-output-matches", statement: "Independently compared Python output with the pinned owned synthetic HTTP response metadata.",
    basis: "observed", observedValue: verification.verified, unit: null,
    evidenceRefs: [evidenceReferenceFromRecord(evidence, typeof result.stdout === "string" ? "/stdout" : "", "python-result"),
      ...originals.map(original => evidenceReferenceFromRecord(original, "", "response"))],
    derivedFrom: [evidence, ...originals].map(item => ({ nodeKind: "evidence", nodeId: item.evidenceId, relation: "derived-from" })),
    attribution: { sourceKind: "deterministic", producerId: WEB_ENGAGEMENT_DECLARATION.domainId,
      algorithmId: "owned-http-output-comparison", algorithmVersion: "1",
      inputDigest: hashCanonicalValue([evidence.contentHash, ...originals.map(item => item.contentHash)]) },
    synthetic: true, limitations: ["Verification covers the approved synthetic HTTP metadata and declared output only.", verification.reason],
    recordedAt: evidence.provenance.ingestedAt,
  };
  const feature: NormalizedFeatureRecord = {
    kind: "normalized-feature", featureId: deriveStableId("feat", [observation.observationId]), missionId: observation.missionId,
    runId: observation.runId, domainId: observation.domainId, featureName: observation.propositionKey,
    schemaVersion: "boolean-v1", valueKind: "boolean", value: verification.verified, unit: null,
    sourceObservationIds: [observation.observationId], evidenceRefs: observation.evidenceRefs,
    normalizer: { algorithmId: "owned-http-output-comparison", version: "1", category: "normalizer" },
    status: "computed", assumptions: [], limitations: observation.limitations, recordedAt: observation.recordedAt,
  };
  return [observation, feature];
}
