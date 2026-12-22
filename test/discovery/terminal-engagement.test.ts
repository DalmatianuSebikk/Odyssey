import { expect, test } from "bun:test";
import { sha256Digest, validateNormalizedFeatureRecord, validateObservationRecord, type EvidenceRecord } from "../../src/contracts/index.ts";
import { JSON_FORMAT_TOOL_ID, JSON_FORMAT_TOOL_VERSION, JSON_FORMAT_EXECUTABLE, commandArgv, type CommandResultEvidence } from "../../src/contracts/assessment-tool.ts";
import { WEB_LAB_RESOURCES, WEB_LAB_SERVICE, type WebAcquisition } from "../../src/contracts/web-assessment.ts";
import { TERMINAL_ENGAGEMENT_DECLARATION, TERMINAL_ENGAGEMENT_QUESTION, TERMINAL_PYTHON_OUTPUT_SCHEMA,
  assessTerminalCommandResult, describeTerminalCommandResult, observeTerminalCommandResult,
  assessTerminalPythonResult, describeTerminalPythonResult, observeTerminalPythonResult } from "../../src/discovery/terminal-engagement/index.ts";

const now = "2026-12-21T00:00:00.000Z";
const environmentDigest = sha256Digest("worker-environment");
const options = { sortKeys: true, indent: 2 } as const;

function record(id: string, value: unknown, kind: string, acquisitionMethod: EvidenceRecord["provenance"]["acquisitionMethod"],
  sourceId: string, inputs: readonly EvidenceRecord[] = []): EvidenceRecord {
  const rawContent = JSON.stringify(value);
  return { evidenceId: id, missionId: "mission-web", runId: "run-web", artifactKind: kind, mediaType: "application/json",
    basis: "observed", synthetic: true, trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent),
    byteLength: new TextEncoder().encode(rawContent).length, rawContent, provenance: { sourceId, sourceRevision: sha256Digest(id),
      sourcePath: null, acquisitionMethod, capturedAt: null, ingestedAt: now, derivationLinks: inputs.map(item => item.evidenceId), relationships: [] } };
}

function response(index: number, overrides: Partial<WebAcquisition> = {}): EvidenceRecord {
  const resource = WEB_LAB_RESOURCES[index]!;
  const value: WebAcquisition = { schemaVersion: "web-acquisition-v1", serviceId: WEB_LAB_SERVICE, resourceId: resource.fixtureId,
    path: resource.path, operation: resource.capabilityId, outcome: "observed", status: 200,
    contentType: index === 1 ? "application/json" : "text/plain", nosniff: index === 1,
    cookieSecure: index === 1 ? true : null, cookieHttpOnly: index === 1 ? false : null,
    cookieState: index === 1 ? "consistent" : index === 2 ? "conflicting" : "absent",
    discovered: index === 0 ? ["web-config", "web-conflict"] : [], excluded: index === 0 ? [{ target: "/private", reason: "excluded-path" }] : [],
    bodyBytes: 4, bodyDigest: sha256Digest("body"),
    transport: { kind: "owned-loopback-http", address: "127.0.0.1", port: 43210, requestCount: 1, tls: "not-applicable", dns: "not-used" },
    ...overrides };
  return record(resource.fixtureId, value, "response", "owned-web-fixture-http", resource.fixtureId);
}

function pins(evidence: readonly EvidenceRecord[]) {
  return evidence.map(item => ({ evidenceId: item.evidenceId, runId: item.runId, contentHash: item.contentHash }));
}

function command(originals: readonly EvidenceRecord[], overrides: Partial<CommandResultEvidence> = {}, id = "command-result"): EvidenceRecord {
  const value: CommandResultEvidence = { schemaVersion: "command-result-v1", toolId: JSON_FORMAT_TOOL_ID, version: JSON_FORMAT_TOOL_VERSION,
    manifestDigest: sha256Digest("manifest"), environmentDigest, options, inputs: pins(originals), executable: JSON_FORMAT_EXECUTABLE,
    argv: commandArgv(options), status: "succeeded", exitCode: 0, stdout: JSON.stringify(originals.map(item => JSON.parse(item.rawContent)), null, 2),
    stderr: "", durationMs: 1, cleanupVerified: true, ...overrides };
  return record(id, value, "command-result", "isolated-command-execution", JSON_FORMAT_TOOL_ID, originals);
}

const expected = [
  { path: "/", status: 200, contentType: "text/plain", nosniff: false, cookieSecure: null, cookieHttpOnly: null, cookieState: "absent" },
  { path: "/config", status: 200, contentType: "application/json", nosniff: true, cookieSecure: true, cookieHttpOnly: false, cookieState: "consistent" },
  { path: "/conflict", status: 200, contentType: "text/plain", nosniff: false, cookieSecure: null, cookieHttpOnly: null, cookieState: "conflicting" },
];

function python(commandEvidence: EvidenceRecord, overrides: Record<string, unknown> = {}, inputs: readonly EvidenceRecord[] = [commandEvidence]): EvidenceRecord {
  return record("python-result", { status: "succeeded", exitCode: 0, stdout: JSON.stringify({ responses: expected }), stderr: "", durationMs: 1,
    cleanupVerified: true, scriptDigest: sha256Digest("script"), sourceDigest: sha256Digest("source"), environmentDigest,
    inputs: pins(inputs), ...overrides }, "python-result", "isolated-python-execution", "response-analysis", inputs);
}

const originals = () => WEB_LAB_RESOURCES.map((_resource, index) => response(index));

test("terminal domain declaration and explicit single-command Python representation", () => {
  expect(TERMINAL_ENGAGEMENT_DECLARATION.domainId).toBe("web-engagement");
  expect(TERMINAL_ENGAGEMENT_DECLARATION.domainRevision).toBe("0.2");
  expect(TERMINAL_ENGAGEMENT_QUESTION.questionId).toBe("config-metadata-terminal");
  expect(TERMINAL_ENGAGEMENT_DECLARATION.supportedArtifactKinds).toEqual(["response", "command-result", "python-result"]);
  expect(TERMINAL_ENGAGEMENT_DECLARATION.allowedOperations).toContain("command.run");
  expect(TERMINAL_ENGAGEMENT_DECLARATION.forbiddenOperations).toContain("shell.exec");
  expect(TERMINAL_PYTHON_OUTPUT_SCHEMA).toContain("json.loads(inputs[0]['rawContent'])");
  expect(TERMINAL_PYTHON_OUTPUT_SCHEMA).toContain("json.loads(command['stdout'])");
});

test("reviewed command independently preserves every field of the original response objects in approved order", () => {
  const all = originals();
  const result = command(all);
  expect(describeTerminalCommandResult(result, all).verified).toBe(true);
  const differentlyFormatted = command(all, { stdout: JSON.stringify(all.map(item => Object.fromEntries(Object.entries(JSON.parse(item.rawContent)).reverse()))) });
  expect(assessTerminalCommandResult(differentlyFormatted, all)).toBe(true);
  expect(assessTerminalCommandResult(result, [...all].reverse())).toBe(false);
  expect(assessTerminalCommandResult(command(all.slice(0, 2)), all)).toBe(false);
  expect(assessTerminalCommandResult(command(all.slice(0, 2)), all.slice(0, 2))).toBe(false);
  expect(assessTerminalCommandResult(command(all, { inputs: pins([...all].reverse()) }), all)).toBe(false);
  expect(assessTerminalCommandResult({ ...result, provenance: { ...result.provenance, derivationLinks: [...result.provenance.derivationLinks].reverse() } }, all)).toBe(false);
  expect(assessTerminalCommandResult(command(all, { inputs: pins(all).map(pin => ({ ...pin, contentHash: sha256Digest("wrong") })) }), all)).toBe(false);
  const modified = all.map(item => JSON.parse(item.rawContent));
  modified[0].discovered = []; // not one of the seven later Python fields; still must be preserved
  expect(describeTerminalCommandResult(command(all, { stdout: JSON.stringify(modified) }), all).mismatchPaths).toEqual(["/stdout"]);
  expect(assessTerminalCommandResult(command(all, { stdout: "invalid JSON" }), all)).toBe(false);
});

test("failed and unauthentic command evidence and unavailable originals cannot qualify", () => {
  const all = originals();
  const result = command(all);
  expect(assessTerminalCommandResult(command(all, { status: "failed", exitCode: 1 }), all)).toBe(false);
  expect(assessTerminalCommandResult(command(all, { cleanupVerified: false }), all)).toBe(false);
  expect(assessTerminalCommandResult(command(all, { argv: ["-c", "print(1)"] }), all)).toBe(false);
  for (const bad of [
    { ...result, synthetic: false }, { ...result, basis: "inferred" as const }, { ...result, byteLength: 0 },
    { ...result, contentHash: sha256Digest("wrong") }, { ...result, provenance: { ...result.provenance, sourceId: "unreviewed" } },
    { ...result, provenance: { ...result.provenance, acquisitionMethod: "isolated-python-execution" as const } },
  ]) expect(assessTerminalCommandResult(bad, all)).toBe(false);
  const unobserved = [response(0), response(1, { outcome: "rate-limited", status: 429, nosniff: null, cookieSecure: null, cookieHttpOnly: null,
    cookieState: "unknown", bodyBytes: 0, bodyDigest: null }), response(2)];
  expect(assessTerminalCommandResult(command(unobserved), unobserved)).toBe(false);
  const foreign = [{ ...all[0]!, missionId: "foreign" }, ...all.slice(1)];
  expect(assessTerminalCommandResult(command(foreign), foreign)).toBe(false);
  const ambiguous = [response(0), response(1), response(2, { cookieSecure: true })];
  expect(assessTerminalCommandResult(command(ambiguous), ambiguous)).toBe(false);
});

test("derived Python verification requires one exact successful command artifact and full originals", () => {
  const all = originals();
  const formatted = command(all);
  const result = python(formatted);
  expect(describeTerminalPythonResult(result, all, formatted).verified).toBe(true);
  const independentlyEquivalent = command(all, { durationMs: 2 });
  expect(assessTerminalCommandResult(independentlyEquivalent, all)).toBe(true);
  expect(assessTerminalPythonResult(result, all, independentlyEquivalent)).toBe(false);
  expect(assessTerminalPythonResult(result, all, command(all, {}, "other-attempt"))).toBe(false);
  expect(assessTerminalPythonResult(result, all, { ...formatted, runId: "foreign" })).toBe(false);
  expect(assessTerminalPythonResult(result, all, { ...formatted, missionId: "foreign" })).toBe(false);
  expect(assessTerminalPythonResult(result, all.slice(0, 2), formatted)).toBe(false);
  expect(assessTerminalPythonResult(python(formatted, {}, all), all, formatted)).toBe(false);
  expect(assessTerminalPythonResult(python(formatted, {}, [formatted, all[0]!]), all, formatted)).toBe(false);
  expect(assessTerminalPythonResult(python(formatted, { inputs: [] }), all, formatted)).toBe(false);
  expect(assessTerminalPythonResult({ ...result, provenance: { ...result.provenance, derivationLinks: [] } }, all, formatted)).toBe(false);
  const badCommand = command(all, { stdout: JSON.stringify(expected) });
  expect(assessTerminalPythonResult(python(badCommand), all, badCommand)).toBe(false);
  expect(assessTerminalPythonResult({ ...result, synthetic: false }, all, formatted)).toBe(false);
  expect(assessTerminalPythonResult({ ...result, contentHash: sha256Digest("wrong") }, all, formatted)).toBe(false);
});

test("Python output diagnostics preserve exact fields, ambiguity and unsuccessful execution", () => {
  const all = originals();
  const formatted = command(all);
  const invalid = python(formatted, { stdout: JSON.stringify({ responses: [expected[0], { ...expected[1], status: "200", vulnerability: true },
    { ...expected[2], cookieSecure: false, cookieHttpOnly: false }] }) });
  const description = describeTerminalPythonResult(invalid, all, formatted);
  expect(description.verified).toBe(false);
  expect(description.mismatchPaths).toEqual(["/responses/1/status", "/responses/1", "/responses/2/cookieSecure", "/responses/2/cookieHttpOnly"]);
  expect(assessTerminalPythonResult(python(formatted, { status: "failed", exitCode: 1 }), all, formatted)).toBe(false);
  expect(assessTerminalPythonResult(python(formatted, { cleanupVerified: false }), all, formatted)).toBe(false);
  expect(assessTerminalPythonResult(python(formatted, { stdout: "not JSON" }), all, formatted)).toBe(false);
  expect(assessTerminalPythonResult(python(formatted, { stdout: JSON.stringify({ responses: expected, extra: true }) }), all, formatted)).toBe(false);
});

test("command and Python verification observations/features preserve all genuine evidence references", () => {
  const all = originals();
  for (const successful of [true, false]) {
    const formatted = command(all, successful ? {} : { status: "failed", exitCode: 1 });
    const result = python(formatted);
    const scope = { scopedEvidence: [formatted, result, ...all], locatorSyntax: "json-pointer" as const };
    for (const [records, ids] of [
      [observeTerminalCommandResult(formatted, all), [formatted.evidenceId, ...all.map(item => item.evidenceId)]],
      [observeTerminalPythonResult(result, all, formatted), [result.evidenceId, formatted.evidenceId, ...all.map(item => item.evidenceId)]],
    ] as const) {
      const [observation, feature] = records;
      expect(observation.observedValue).toBe(successful);
      expect(feature.value).toBe(successful);
      expect(observation.evidenceRefs.map(ref => ref.evidenceId)).toEqual(ids);
      expect(feature.evidenceRefs).toEqual(observation.evidenceRefs);
      expect(feature.sourceObservationIds).toEqual([observation.observationId]);
      expect(validateObservationRecord(observation, scope).valid).toBe(true);
      expect(validateNormalizedFeatureRecord(feature, scope).valid).toBe(true);
    }
  }
});
