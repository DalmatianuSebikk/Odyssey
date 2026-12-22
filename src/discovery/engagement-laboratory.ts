import { deriveStableId, evidenceReferenceFromRecord, hashCanonicalValue, sha256Digest,
  type DcsDeclaration, type DcsQuestionSpec, type EvidenceRecord, type IsoTimestamp, type ObservationRecord, type NormalizedFeatureRecord } from "../contracts/index.ts";

/** A controlled, immutable synthetic response with no live destination. */
const fixtureContent = '{"headers":{"content-type":"text/plain"}}';
export const ENGAGEMENT_LAB_FIXTURE = {
  fixtureId: "web-lab", contentHash: sha256Digest(fixtureContent), byteLength: new TextEncoder().encode(fixtureContent).length,
  mediaType: "application/json", content: fixtureContent,
} as const;

const comparisonContent = '{"headers":{"content-type":"application/json"},"cookie":{"secure":true,"httpOnly":true}}';
export const ENGAGEMENT_LAB_COMPARISON_FIXTURE = {
  fixtureId: "web-lab-comparison", contentHash: sha256Digest(comparisonContent),
  byteLength: new TextEncoder().encode(comparisonContent).length, mediaType: "application/json", content: comparisonContent,
} as const;
export const ENGAGEMENT_LAB_FIXTURES = [ENGAGEMENT_LAB_FIXTURE, ENGAGEMENT_LAB_COMPARISON_FIXTURE] as const;

export const LAB_PYTHON_OUTPUT_SCHEMA = "Print exactly one JSON object with a responses array in input order using print(json.dumps({\"responses\": rows})). Each item must have contentType (string), cookieSecure (boolean or null), cookieHttpOnly (boolean or null). Null means the cookie attribute was absent. The decoded input representation is a JSON object with a top-level headers mapping (exact key content-type) and an optional separate top-level cookie mapping (exact keys secure and httpOnly). Read those case-sensitive paths. A missing cookie mapping or attribute yields null.";

function fixtureFor(evidence: EvidenceRecord) {
  return ENGAGEMENT_LAB_FIXTURES.find(f => f.fixtureId === evidence.provenance.sourceId &&
    f.contentHash === evidence.contentHash && f.content === evidence.rawContent && evidence.synthetic);
}

function fixtureValues(evidence: EvidenceRecord) {
  if (!fixtureFor(evidence)) throw new Error("Unrecognized laboratory evidence.");
  const value = JSON.parse(evidence.rawContent) as { headers: { "content-type": string }; cookie?: { secure?: boolean; httpOnly?: boolean } };
  return { contentType: value.headers["content-type"], cookieSecure: value.cookie?.secure ?? null, cookieHttpOnly: value.cookie?.httpOnly ?? null };
}

export const ENGAGEMENT_LAB_QUESTION: DcsQuestionSpec = {
  questionId: "fixture", description: "Observe the supplied synthetic response metadata.", outputLabels: null,
  nonGoals: ["Live web requests", "Vulnerability confirmation", "Executing target content"],
};

export const ENGAGEMENT_LAB_DECLARATION: DcsDeclaration = {
  domainId: "engagement-laboratory", domainRevision: "0.1", dcsVersion: "0.1", status: "m2-synthetic",
  implementedQuestionIds: ["fixture"], supportedArtifactKinds: ["response", "python-result"], supportedMediaTypes: ["application/json"],
  questions: [ENGAGEMENT_LAB_QUESTION], requiredEvidenceRoles: ["response"], optionalEvidenceRoles: ["python-result"],
  allowedOperations: ["fixture.read", "persistence.local"], forbiddenOperations: ["network.fetch", "shell.exec", "subprocess.exec"],
  contextPriorityOrder: ["response", "python-result"], locatorSyntax: "json-pointer", versionSemanticsId: "not-applicable",
};

export function observeLabResponse(evidence: EvidenceRecord, now: IsoTimestamp): ObservationRecord {
  const value = fixtureValues(evidence).contentType;
  return {
    kind: "observation", observationId: deriveStableId("obs", [evidence.missionId, evidence.runId, evidence.evidenceId, "content-type"]),
    missionId: evidence.missionId, runId: evidence.runId, domainId: ENGAGEMENT_LAB_DECLARATION.domainId,
    propositionKey: "engagement.lab.content-type", statement: "The supplied synthetic response has a content-type value.",
    basis: "observed", observedValue: value, unit: null,
    evidenceRefs: [evidenceReferenceFromRecord(evidence, "/headers/content-type", "response")],
    derivedFrom: [{ nodeKind: "evidence", nodeId: evidence.evidenceId, relation: "derived-from" }],
    attribution: { sourceKind: "deterministic", producerId: "engagement-laboratory", algorithmId: "synthetic-response-observation",
      algorithmVersion: "0.1", inputDigest: hashCanonicalValue([evidence.evidenceId, evidence.contentHash]) },
    synthetic: true, limitations: ["Synthetic fixture metadata only."], recordedAt: now,
  };
}

export function observeLabResponseRecords(evidence: EvidenceRecord, now: IsoTimestamp): ObservationRecord[] {
  const header = observeLabResponse(evidence, now);
  const values = fixtureValues(evidence);
  return [header, ...(["cookieSecure", "cookieHttpOnly"] as const).map(key => ({
    ...header, observationId: deriveStableId("obs", [evidence.missionId, evidence.runId, evidence.evidenceId, key]),
    propositionKey: "engagement.lab." + key, statement: "Observed the supplied synthetic cookie attribute.",
    observedValue: values[key] === null ? "absent" : values[key], evidenceRefs: [evidenceReferenceFromRecord(evidence,
      values[key] === null ? "" : key === "cookieSecure" ? "/cookie/secure" : "/cookie/httpOnly", "response")],
  }))];
}

/** Independently compare the claimed analysis output with its original synthetic inputs in pinned order. */
export function describeLabPythonResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): { verified: boolean; reason: string; mismatchPaths: string[] } {
  const invalid = (reason: string, mismatchPaths: string[] = []) => ({ verified: false, reason, mismatchPaths });
  if (!evidence.synthetic || evidence.artifactKind !== "python-result" ||
      !originals.length || evidence.provenance.derivationLinks.length !== originals.length) return invalid("Python evidence input coverage is incomplete.");
  try {
    const ordered = evidence.provenance.derivationLinks.map(id => originals.find(item => item.evidenceId === id));
    if (ordered.some(item => !item)) return invalid("Python evidence input pins do not match the authorized originals.");
    const expected = ordered.map(item => fixtureValues(item!));
    const result = JSON.parse(evidence.rawContent) as { status?: string; stdout?: string; exitCode?: number; cleanupVerified?: boolean };
    if (result.status !== "succeeded" || result.exitCode !== 0 || !result.cleanupVerified || typeof result.stdout !== "string") {
      return invalid("Execution was unsuccessful. Use the actual error to correct the program.");
    }
    let actual: unknown;
    try { actual = JSON.parse(result.stdout); } catch { return invalid("stdout failed independent JSON verification: print one valid JSON object."); }
    if (hashCanonicalValue(actual) === hashCanonicalValue({ responses: expected })) return { verified: true, reason: "Output independently matches the required result.", mismatchPaths: [] };
    const root = actual && typeof actual === "object" && !Array.isArray(actual) ? actual as Record<string, unknown> : null;
    if (!root || !Array.isArray(root.responses) || root.responses.length !== expected.length || Object.keys(root).length !== 1) {
      return invalid("stdout failed independent JSON result verification: expected exactly a responses array with one row per pinned input.", ["/responses"]);
    }
    const paths: string[] = [];
    expected.forEach((row, index) => {
      const output = root.responses as unknown[];
      const actualRow = output[index];
      if (!actualRow || typeof actualRow !== "object" || Array.isArray(actualRow)) { paths.push(`/responses/${index}`); return; }
      const actualFields = actualRow as Record<string, unknown>;
      for (const [field, value] of Object.entries(row)) {
        if (!Object.hasOwn(actualFields, field) || actualFields[field] !== value) paths.push(`/responses/${index}/${field}`);
      }
      if (Object.keys(actualFields).some(key => !Object.hasOwn(row, key))) paths.push(`/responses/${index}`);
    });
    return invalid("stdout failed independent result verification: the listed output paths differ from the original input fields. Check the exact input representation and field paths.", paths);
  } catch { return invalid("Python result or original fixture could not be independently verified."); }
}

export function assessLabPythonResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): boolean {
  return describeLabPythonResult(evidence, originals).verified;
}

export function observeLabPythonResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): [ObservationRecord, NormalizedFeatureRecord] {
  const valid = assessLabPythonResult(evidence, originals);
  const observation: ObservationRecord = {
    kind: "observation", observationId: deriveStableId("obs", [evidence.missionId, evidence.runId, evidence.evidenceId, "python-verified"]),
    missionId: evidence.missionId, runId: evidence.runId, domainId: ENGAGEMENT_LAB_DECLARATION.domainId,
    propositionKey: "engagement.lab.python-output-matches", statement: "Independently compared Python output with the pinned synthetic response headers and cookie attributes.",
    basis: "observed", observedValue: valid, unit: null,
    evidenceRefs: [evidenceReferenceFromRecord(evidence, "/stdout", "python-result"),
      ...originals.map(original => evidenceReferenceFromRecord(original, "", "response"))],
    derivedFrom: [evidence, ...originals].map(item => ({ nodeKind: "evidence", nodeId: item.evidenceId, relation: "derived-from" })),
    attribution: { sourceKind: "deterministic", producerId: "engagement-laboratory", algorithmId: "synthetic-output-comparison",
      algorithmVersion: "1", inputDigest: hashCanonicalValue([evidence.contentHash, ...originals.map(item => item.contentHash)]) },
    synthetic: true, limitations: ["Verification concerns the supplied synthetic fixtures and declared output only."],
    recordedAt: evidence.provenance.ingestedAt,
  };
  const feature: NormalizedFeatureRecord = {
    kind: "normalized-feature", featureId: deriveStableId("feat", [observation.observationId]), missionId: observation.missionId,
    runId: observation.runId, domainId: observation.domainId, featureName: observation.propositionKey,
    schemaVersion: "boolean-v1", valueKind: "boolean", value: valid, unit: null,
    sourceObservationIds: [observation.observationId], evidenceRefs: observation.evidenceRefs,
    normalizer: { algorithmId: "synthetic-output-comparison", version: "1", category: "normalizer" },
    status: "computed", assumptions: [], limitations: observation.limitations, recordedAt: observation.recordedAt,
  };
  return [observation, feature];
}
