import { expect, test } from "bun:test";
import { sha256Digest, validateNormalizedFeatureRecord, validateObservationRecord, type EvidenceRecord, type ObservationRecord } from "../../src/contracts/index.ts";
import { WEB_LAB_RESOURCES, WEB_LAB_SERVICE, type WebAcquisition } from "../../src/contracts/web-assessment.ts";
import { WEB_ENGAGEMENT_DECLARATION, WEB_ENGAGEMENT_QUESTION, WEB_PYTHON_OUTPUT_SCHEMA,
  assessWebPythonResult, describeWebPythonResult, observeWebPythonResult, observeWebResponseRecords } from "../../src/discovery/web-engagement/index.ts";

const now = "2026-12-21T00:00:00.000Z";

function webValue(index: number, overrides: Partial<WebAcquisition> = {}): WebAcquisition {
  const resource = WEB_LAB_RESOURCES[index]!;
  return { schemaVersion: "web-acquisition-v1", serviceId: WEB_LAB_SERVICE, resourceId: resource.fixtureId,
    path: resource.path, operation: resource.capabilityId, outcome: "observed", status: 200,
    contentType: index === 1 ? "application/json" : "text/plain", nosniff: index === 1,
    cookieSecure: index === 1 ? true : null, cookieHttpOnly: index === 1 ? false : null,
    cookieState: index === 1 ? "consistent" : index === 2 ? "conflicting" : "absent",
    discovered: [], excluded: [], bodyBytes: 4, bodyDigest: sha256Digest("body"),
    transport: { kind: "owned-loopback-http", address: "127.0.0.1", port: 43210, requestCount: 1, tls: "not-applicable", dns: "not-used" },
    ...overrides };
}

function record(id: string, value: unknown, overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  const rawContent = JSON.stringify(value);
  return { evidenceId: id, missionId: "mission-web", runId: "run-web", artifactKind: "response", mediaType: "application/json",
    basis: "observed", synthetic: true, trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent),
    byteLength: new TextEncoder().encode(rawContent).length, rawContent, provenance: { sourceId: id, sourceRevision: sha256Digest(id),
      sourcePath: null, acquisitionMethod: "owned-web-fixture-http", capturedAt: null, ingestedAt: now, derivationLinks: [], relationships: [] },
    ...overrides };
}

function response(index: number, overrides: Partial<WebAcquisition> = {}): EvidenceRecord {
  const value = webValue(index, overrides);
  return record(value.resourceId, value);
}

const rows = [
  { path: "/", status: 200, contentType: "text/plain", nosniff: false, cookieSecure: null, cookieHttpOnly: null, cookieState: "absent" },
  { path: "/config", status: 200, contentType: "application/json", nosniff: true, cookieSecure: true, cookieHttpOnly: false, cookieState: "consistent" },
  { path: "/conflict", status: 200, contentType: "text/plain", nosniff: false, cookieSecure: null, cookieHttpOnly: null, cookieState: "conflicting" },
];

function python(originals: readonly EvidenceRecord[], actual: unknown = { responses: rows }, extra: Record<string, unknown> = {}, links = originals.map(x => x.evidenceId)): EvidenceRecord {
  const evidence = record("python-result", { status: "succeeded", exitCode: 0, stdout: JSON.stringify(actual), stderr: "", durationMs: 1,
    cleanupVerified: true, inputs: originals.map(item => ({ evidenceId: item.evidenceId, runId: item.runId, contentHash: item.contentHash })),
    ...extra }, { artifactKind: "python-result" });
  return { ...evidence, provenance: { ...evidence.provenance, acquisitionMethod: "isolated-python-execution", derivationLinks: links } };
}

function observations(evidence: EvidenceRecord): Record<string, ObservationRecord> {
  return Object.fromEntries(observeWebResponseRecords(evidence, now).map(item => [item.propositionKey.split(".").at(-1), item]));
}

test("explicit web engagement domain pins and small-model Python input/output representation", () => {
  expect(WEB_ENGAGEMENT_DECLARATION.domainId).toBe("web-engagement");
  expect(WEB_ENGAGEMENT_DECLARATION.domainRevision).toBe("0.1");
  expect(WEB_ENGAGEMENT_DECLARATION.implementedQuestionIds).toEqual([WEB_ENGAGEMENT_QUESTION.questionId]);
  expect(WEB_ENGAGEMENT_DECLARATION.locatorSyntax).toBe("json-pointer");
  expect(WEB_ENGAGEMENT_DECLARATION.forbiddenOperations).toContain("network.fetch");
  expect(WEB_PYTHON_OUTPUT_SCHEMA).toContain("json.loads(input_item['rawContent'])");
  expect(WEB_PYTHON_OUTPUT_SCHEMA).toContain("cookieState");
});

test("response observations cite exact metadata and retain cookie conflict as ambiguity", () => {
  for (const index of [0, 1, 2]) {
    const evidence = response(index);
    const fields = observations(evidence);
    expect(fields.contentType?.observedValue).toBe(rows[index]?.contentType);
    expect(fields.cookieSecure?.observedValue).toBe(rows[index]?.cookieSecure);
    expect(fields.cookieHttpOnly?.observedValue).toBe(rows[index]?.cookieHttpOnly);
    expect(fields.cookieState?.observedValue).toBe(rows[index]?.cookieState);
    for (const observation of Object.values(fields)) {
      expect(observation?.propositionKey).toContain(evidence.provenance.sourceId);
      expect(observation?.evidenceRefs[0]?.locator).toBe(`/${observation?.propositionKey.split(".").at(-1)}`);
      expect(validateObservationRecord(observation!, { scopedEvidence: [evidence], locatorSyntax: "json-pointer" }).valid).toBe(true);
    }
  }
  expect(observations(response(2)).cookieSecure?.limitations.join(" ")).toContain("ambiguous");
  expect(() => observeWebResponseRecords(response(2, { cookieSecure: true }), now)).toThrow("Ambiguous");
});

test("non-observed responses expose only acquisition outcome, path and status", () => {
  const denied = response(0, { outcome: "redirect-denied", status: 302, contentType: null, nosniff: null,
    cookieState: "unknown", bodyBytes: 0, bodyDigest: null });
  const fields = observations(denied);
  expect(Object.keys(fields).sort()).toEqual(["outcome", "path", "status"]);
  expect(fields.outcome?.observedValue).toBe("redirect-denied");
  expect(assessWebPythonResult(python([denied, response(1), response(2)]), [denied, response(1), response(2)])).toBe(false);
});

test("verification binds ordered pins, complete scoped originals and exact typed output", () => {
  const originals = [response(0), response(1), response(2)];
  const valid = python(originals);
  expect(describeWebPythonResult(valid, originals)).toEqual({ verified: true, reason: "Output independently matches the required synthetic HTTP metadata.", mismatchPaths: [] });
  expect(assessWebPythonResult(valid, [...originals].reverse())).toBe(true); // worker derivation pins, not database read order
  const reversed = python([...originals].reverse(), { responses: [...rows].reverse() });
  expect(assessWebPythonResult(reversed, originals)).toBe(true);
  expect(assessWebPythonResult(python(originals, { responses: [...rows].reverse() }), originals)).toBe(false);
  expect(assessWebPythonResult(python(originals.slice(0, 2), { responses: rows.slice(0, 2) }), originals)).toBe(false);
  expect(assessWebPythonResult(python(originals, undefined, {}, [originals[0]!.evidenceId, originals[0]!.evidenceId, originals[2]!.evidenceId]), originals)).toBe(false);
  expect(assessWebPythonResult(python(originals, undefined, { inputs: [] }), originals)).toBe(false);
  expect(assessWebPythonResult(python(originals, undefined, { inputs: originals.map(e => ({ evidenceId: e.evidenceId, runId: e.runId, contentHash: sha256Digest("wrong") })) }), originals)).toBe(false);
  expect(assessWebPythonResult(python(originals, undefined, { inputs: undefined }), originals)).toBe(false);
  expect(assessWebPythonResult(valid, [...originals.slice(0, 2), { ...originals[2]!, missionId: "other" }])).toBe(false);
  expect(assessWebPythonResult(valid, [...originals.slice(0, 2), { ...originals[2]!, runId: "other" }])).toBe(false);
  expect(assessWebPythonResult(valid, [...originals.slice(0, 2), { ...originals[2]!, synthetic: false }])).toBe(false);
  expect(assessWebPythonResult({ ...valid, synthetic: false }, originals)).toBe(false);
  expect(assessWebPythonResult({ ...valid, basis: "inferred" }, originals)).toBe(false);
  expect(assessWebPythonResult({ ...valid, byteLength: 0 }, originals)).toBe(false);
});

test("mismatch paths identify incorrect and extraneous fields including ambiguous cookie values", () => {
  const originals = [response(0), response(1), response(2)];
  const wrong = { responses: [rows[0], { ...rows[1], status: "200", vulnerability: true }, { ...rows[2], cookieSecure: false, cookieHttpOnly: true }] };
  const mismatch = describeWebPythonResult(python(originals, wrong), originals);
  expect(mismatch.verified).toBe(false);
  expect(mismatch.mismatchPaths).toEqual(["/responses/1/status", "/responses/1", "/responses/2/cookieSecure", "/responses/2/cookieHttpOnly"]);
  expect(describeWebPythonResult(python(originals, { responses: [] }), originals).mismatchPaths).toEqual(["/responses"]);
  expect(assessWebPythonResult(python(originals, { responses: rows, extra: true }), originals)).toBe(false);
  expect(assessWebPythonResult(python(originals, undefined, { cleanupVerified: false }), originals)).toBe(false);
  expect(assessWebPythonResult(python(originals, undefined, { stdout: "invalid JSON" }), originals)).toBe(false);
});

test("rejection precedes response reasoning for invalid authenticity, provenance or metadata", () => {
  const good = response(0);
  for (const invalid of [
    { ...good, synthetic: false }, { ...good, basis: "inferred" as const }, { ...good, contentHash: sha256Digest("fake") },
    { ...good, provenance: { ...good.provenance, sourceId: "foreign-resource" } },
    { ...good, provenance: { ...good.provenance, acquisitionMethod: "local-fixture-read" as const } },
    response(0, { path: "/private" }), response(0, { cookieSecure: true }),
  ]) expect(() => observeWebResponseRecords(invalid, now)).toThrow();
});

test("Python reasoning records independently preserve verified and unsuccessful results with evidence references", () => {
  const originals = [response(0), response(1), response(2)];
  for (const verified of [true, false]) {
    const result = python(originals, undefined, verified ? {} : { status: "failed", exitCode: 1, stdout: "", stderr: "KeyError: path" });
    const [observation, feature] = observeWebPythonResult(result, originals);
    const scope = { scopedEvidence: [result, ...originals], locatorSyntax: "json-pointer" as const };
    expect(observation.observedValue).toBe(verified);
    expect(feature.value).toBe(verified);
    expect(feature.sourceObservationIds).toEqual([observation.observationId]);
    expect(observation.evidenceRefs.map(ref => ref.evidenceId)).toEqual([result.evidenceId, ...originals.map(x => x.evidenceId)]);
    expect(feature.evidenceRefs).toEqual(observation.evidenceRefs);
    expect(validateObservationRecord(observation, scope).valid).toBe(true);
    expect(validateNormalizedFeatureRecord(feature, scope).valid).toBe(true);
  }
});
