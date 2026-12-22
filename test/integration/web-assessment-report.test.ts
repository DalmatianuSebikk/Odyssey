import { expect, test } from "bun:test";
import { hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { commandArgv, parseToolManifest, type CommandResultEvidence, type ToolManifest } from "../../src/contracts/assessment-tool.ts";
import { parseScriptRevision } from "../../src/contracts/assessment-workspace.ts";
import type { AssessmentPlanRevision, EngagementRevision } from "../../src/contracts/engagement.ts";
import type { EvidenceRecord, RunRecord } from "../../src/contracts/types.ts";
import { WEB_LAB_RESOURCES, WEB_LAB_SERVICE, type WebAcquisition, type WebLabResource } from "../../src/contracts/web-assessment.ts";
import { projectWebCoverage } from "../../src/knowledge/assessment-coverage.ts";
import type { AssessmentActionReceipt } from "../../src/monolith/engagement.ts";
import { projectWebReport, renderReviewedWebReport, renderReviewedWebReportPdf, type WebReportInput } from "../../src/views/assessment-report.ts";

const NOW = "2026-12-21T12:00:00.000Z";
const LATER = "2026-12-21T12:01:00.000Z";
const workerEnvironmentDigest = sha256Digest("PRIVATE-WORKER-ENVIRONMENT");
const privateTarget = "https://outside.invalid/PRIVATE-TARGET";
const resource = (index: number) => WEB_LAB_RESOURCES[index]!;
const bytes = (value: string) => new TextEncoder().encode(value).length;
function pin<T extends object>(body: T) { return { ...body, digest: hashCanonicalValue(body) }; }

function base(manifest?: ToolManifest): WebReportInput {
  // The shared web action capability and acquisition type are added to the contracts by the root integration.
  const engagement = pin({ schemaVersion: "engagement-v1", missionId: "PRIVATE-MISSION", engagementId: "PRIVATE-ENGAGEMENT",
    revision: 1, previousDigest: null, recordedAt: NOW, operatorIdentity: "PRIVATE-OPERATOR", kind: "penetration-testing",
    objective: "PRIVATE-OBJECTIVE", authorization: { reference: "PRIVATE-AUTHORIZATION", validFrom: NOW, validUntil: LATER },
    profile: manifest ? "laboratory-terminal" : "laboratory-python", ...(manifest ? { toolManifestDigest: manifest.digest } : {}), fixtures: WEB_LAB_RESOURCES.map(r => ({ fixtureId: r.fixtureId, contentHash: r.contentHash })),
    allowedCapabilities: ["web.fetch", "web.crawl", "web.inspect", "python.run", ...(manifest ? ["command.run"] : [])], automation: "phase",
    limits: { actions: 8, bytes: 100000, steps: 8, wallMs: 300000 }, providerData: "local-only", workerEnvironmentDigest,
  }) as unknown as EngagementRevision;
  const plan = pin({ schemaVersion: "assessment-plan-v1", missionId: engagement.missionId, engagementId: engagement.engagementId,
    engagementDigest: engagement.digest, planId: "PRIVATE-PLAN", revision: 1, previousDigest: null, recordedAt: NOW,
    phases: [{ phaseId: "phase", objective: "PRIVATE-PLAN-OBJECTIVE", fixtureIds: WEB_LAB_RESOURCES.map(r => r.fixtureId),
      capabilities: engagement.allowedCapabilities, maxActions: 8 }],
  }) as unknown as AssessmentPlanRevision;
  const run: RunRecord = { runId: "PRIVATE-RUN", missionId: engagement.missionId, parentRunId: null, state: "completed", createdAt: NOW,
    updatedAt: LATER, completedAt: LATER, failure: null, cancellationRequestedAt: null, cancellationReason: null,
    pinned: { domainId: "engagement-laboratory", domainRevision: "0.1", dcsVersion: "0.1", questionId: "fixture",
      limits: { softBudget: 10, hardLimit: 20, modelContextCapacity: 30 }, allowedCapabilities: [],
      effectiveSettingsHash: hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest }) } };
  return { engagement, plan, run, scripts: [], actions: [], evidence: [], pythonVerified: false, ...(manifest ? { toolManifest: manifest, commandVerified: false } : {}) };
}

function observed(r: WebLabResource, patch: Partial<WebAcquisition> = {}): WebAcquisition {
  return { schemaVersion: "web-acquisition-v1", serviceId: WEB_LAB_SERVICE, resourceId: r.fixtureId, path: r.path, operation: r.capabilityId,
    outcome: "observed", status: 200, contentType: "text/plain; PRIVATE-CONTENT", nosniff: true, cookieSecure: true, cookieHttpOnly: false,
    cookieState: "consistent", discovered: r.fixtureId === "web-root" ? ["web-config", "web-conflict"] : [],
    excluded: r.fixtureId === "web-root" ? [{ target: "/private", reason: "excluded-path" }, { target: privateTarget, reason: "outside-scope" }] : [],
    bodyBytes: 15, bodyDigest: sha256Digest("PRIVATE-BODY"), transport: { kind: "owned-loopback-http", address: "127.0.0.1", port: 43171,
      requestCount: 1, tls: "not-applicable", dns: "not-used" }, ...patch };
}

function nonobserved(r: WebLabResource, outcome: WebAcquisition["outcome"], requestCount: 0 | 1 = 1): WebAcquisition {
  return observed(r, { outcome, status: null, contentType: null, nosniff: null, cookieSecure: null, cookieHttpOnly: null, cookieState: "unknown",
    discovered: [], excluded: [], bodyBytes: 0, bodyDigest: null, transport: { kind: "owned-loopback-http", address: "127.0.0.1", port: 43171,
      requestCount, tls: "not-applicable", dns: "not-used" } });
}

function attempt(input: WebReportInput, r: WebLabResource, acquisition: WebAcquisition | null, actionId: string,
  overrides: Partial<AssessmentActionReceipt> = {}) {
  const action = { actionId, missionId: input.engagement.missionId, runId: input.run.runId, engagementDigest: input.engagement.digest,
    planDigest: input.plan.digest, phaseId: "phase", actorRole: "hal", actorId: "PRIVATE-ACTOR", capabilityId: r.capabilityId,
    capabilityVersion: "1", parameters: { fixtureId: r.fixtureId, contentHash: r.contentHash }, rationale: "PRIVATE-REASON" };
  const actionDigest = hashCanonicalValue(action);
  const evidenceId = `PRIVATE-EVIDENCE-${actionId}`;
  const receipt = { action, actionDigest, approvalId: "PRIVATE-APPROVAL", reservedBytes: 16384, reservedAt: NOW,
    status: acquisition === null ? "outcome-unknown" : acquisition.outcome === "observed" ? "succeeded" : "failed",
    evidenceId: acquisition ? evidenceId : null, completedAt: LATER, reason: "PRIVATE-RECEIPT-REASON", ...overrides } as unknown as AssessmentActionReceipt;
  const rawContent = acquisition ? JSON.stringify(acquisition) : "";
  const evidence = acquisition ? { evidenceId, missionId: input.engagement.missionId, runId: input.run.runId, artifactKind: "response", mediaType: "application/json",
    basis: "observed", synthetic: true, trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent), byteLength: bytes(rawContent), rawContent,
    provenance: { sourceId: r.fixtureId, sourceRevision: actionDigest, sourcePath: null, acquisitionMethod: "owned-web-fixture-http", capturedAt: null,
      ingestedAt: LATER, derivationLinks: [], relationships: [] } } as unknown as EvidenceRecord : null;
  return { receipt, evidence };
}

function withAttempts(input: WebReportInput, values: readonly ReturnType<typeof attempt>[]): WebReportInput {
  return { ...input, actions: values.map(item => item.receipt), evidence: values.flatMap(item => item.evidence ? [item.evidence] : []) };
}
function completed(manifest?: ToolManifest) {
  const input = base(manifest);
  return withAttempts(input, [attempt(input, resource(0), observed(resource(0)), "a"), attempt(input, resource(1), observed(resource(1)), "b"),
    attempt(input, resource(2), observed(resource(2), { cookieState: "conflicting", cookieSecure: null, cookieHttpOnly: null }), "c")]);
}

test("coverage records registered resource observations, approved frontier exclusions and physical receipts", () => {
  const coverage = projectWebCoverage(completed());
  expect(coverage.rows.map(row => [row.resourceId, row.state, row.prerequisite])).toEqual([
    ["web-root", "observed", "not-required"], ["web-config", "observed", "met"], ["web-conflict", "observed", "met"],
  ]);
  expect(coverage.counts).toEqual({ total: 3, authorized: 3, observed: 3, blocked: 0, failed: 0, incomplete: 0, unresolved: 0, unknown: 0 });
  expect(coverage.physicalRequests.observed).toBe(3);
  expect(coverage.physicalRequests.unknown).toBe(0);
  expect(coverage.physicalRequests.receipts.map(row => row.requestCount)).toEqual([1, 1, 1]);
  expect(coverage.excluded.scopePaths).toEqual(["/private"]);
  expect(coverage.excluded.discovered.map(item => [item.target, item.reason])).toEqual([["/private", "excluded-path"], [privateTarget, "outside-scope"]]);
  expect(coverage.excluded.discovered.every(item => item.evidence.length === 1)).toBe(true);
  expect(coverage.tls).toBe("not-applicable");
  expect(coverage.dns).toBe("not-used");
});

test("coverage distinguishes blocked, failed, incomplete, unattempted and unknown physical counts", () => {
  const input = base();
  const root = attempt(input, resource(0), observed(resource(0)), "root");
  const redirect = attempt(input, resource(1), nonobserved(resource(1), "redirect-denied"), "redirect");
  const unavailable = attempt(input, resource(2), nonobserved(resource(2), "unavailable", 0), "unavailable");
  let coverage = projectWebCoverage(withAttempts(input, [root, redirect, unavailable]));
  expect(coverage.rows.map(row => row.state)).toEqual(["observed", "blocked", "failed"]);
  expect(coverage.physicalRequests.observed).toBe(2);
  expect(coverage.physicalRequests.zero).toBe(1);
  expect(coverage.physicalRequests.unknown).toBe(0);
  const limited = attempt(input, resource(1), nonobserved(resource(1), "output-limit"), "limited");
  const interrupted = attempt(input, resource(2), null, "interrupted");
  coverage = projectWebCoverage(withAttempts(input, [limited, interrupted]));
  expect(coverage.rows.map(row => row.state)).toEqual(["unresolved", "incomplete", "incomplete"]);
  expect(coverage.physicalRequests.observed).toBe(1);
  expect(coverage.physicalRequests.unknown).toBe(1);
  expect(coverage.physicalRequests.receipts.find(row => row.actionId === "interrupted")?.requestCount).toBeNull();
  coverage = projectWebCoverage(withAttempts(input, [attempt(input, resource(1), observed(resource(1)), "without-root")]));
  expect(coverage.rows[1]?.state).toBe("incomplete");
  expect(coverage.rows[1]?.reason).toBe("missing-frontier");
  expect(coverage.excluded.discovered).toEqual([]);
});

test("foreign actions and evidence, digest drift and mismatched provenance cannot establish coverage", () => {
  const input = base();
  const valid = attempt(input, resource(0), observed(resource(0)), "valid");
  const foreign = attempt(input, resource(0), observed(resource(0)), "foreign");
  const foreignAction = { ...foreign.receipt.action, planDigest: sha256Digest("foreign plan") };
  const foreignReceipt = { ...foreign.receipt, action: foreignAction, actionDigest: hashCanonicalValue(foreignAction) };
  let coverage = projectWebCoverage({ ...input, actions: [foreignReceipt], evidence: [foreign.evidence!] });
  expect(coverage.physicalRequests.receipts).toEqual([]);
  expect(coverage.rows.every(row => row.state === "unresolved")).toBe(true);
  for (const evidence of [
    { ...valid.evidence!, missionId: "foreign" }, { ...valid.evidence!, runId: "foreign" }, { ...valid.evidence!, synthetic: false },
    { ...valid.evidence!, contentHash: sha256Digest("tampered") }, { ...valid.evidence!, rawContent: "{}" },
    { ...valid.evidence!, provenance: { ...valid.evidence!.provenance, sourceRevision: sha256Digest("wrong") } },
  ]) {
    coverage = projectWebCoverage({ ...input, actions: [valid.receipt], evidence: [evidence] });
    expect(coverage.rows[0]?.state).toBe("unresolved");
    expect(coverage.physicalRequests.observed).toBe(0);
    expect(coverage.physicalRequests.unknown).toBe(1);
    expect(coverage.excluded.discovered).toEqual([]);
  }
  coverage = projectWebCoverage({ ...input, actions: [valid.receipt, valid.receipt], evidence: [valid.evidence!] });
  expect(coverage.physicalRequests.receipts).toHaveLength(1);
  expect(coverage.physicalRequests.unknown).toBe(1);
});

test("conflicting observations and missing prerequisites cannot establish control absence", () => {
  const input = base();
  const duplicate = withAttempts(input, [attempt(input, resource(0), observed(resource(0)), "a"),
    attempt(input, resource(0), observed(resource(0), { nosniff: false }), "b")]);
  const report = projectWebReport(duplicate);
  expect(report.coverage.rows[0]?.state).toBe("incomplete");
  const nosniff = report.findings.find(item => item.resourceId === "web-root" && item.check === "nosniff");
  expect(nosniff?.state).toBe("ambiguous");
  expect(nosniff?.prerequisite).toBe("conflicting");
  expect(nosniff?.evidence).toHaveLength(2);
  expect(report.findings.filter(item => item.resourceId !== "web-root").every(item => item.state === "ambiguous" && item.prerequisite === "missing")).toBe(true);
  const complete = projectWebReport(completed());
  expect(complete.findings.find(item => item.resourceId === "web-root" && item.check === "nosniff")?.state).toBe("present");
  expect(complete.findings.find(item => item.resourceId === "web-root" && item.check === "cookie-http-only")?.state).toBe("absent");
  expect(complete.findings.find(item => item.resourceId === "web-conflict" && item.check === "cookie-secure")?.state).toBe("ambiguous");
  expect(complete.findings.every(item => item.vulnerabilityEstablished === false)).toBe(true);
});

function withPython(input: WebReportInput, sources: readonly EvidenceRecord[] = input.evidence): WebReportInput {
  const pins = sources.map(item => ({ evidenceId: item.evidenceId, runId: item.runId, contentHash: item.contentHash }));
  const script = parseScriptRevision({ missionId: input.engagement.missionId, engagementId: input.engagement.engagementId,
    runId: input.run.runId, engagementDigest: input.engagement.digest, planDigest: input.plan.digest, phaseId: "phase", scriptId: "PRIVATE-SCRIPT",
    revision: 1, previousDigest: null, authorRole: "hal", authorId: "PRIVATE-AUTHOR", purpose: "PRIVATE-PURPOSE", source: "print('PRIVATE-SOURCE')", inputs: pins, recordedAt: NOW });
  const action = { actionId: "python-action", missionId: input.engagement.missionId, runId: input.run.runId, engagementDigest: input.engagement.digest,
    planDigest: input.plan.digest, phaseId: "phase", actorRole: "hal", actorId: "PRIVATE-ACTOR", capabilityId: "python.run", capabilityVersion: "1",
    parameters: { scriptId: script.scriptId, scriptDigest: script.digest, environmentDigest: workerEnvironmentDigest }, rationale: "PRIVATE-REASON" };
  const actionDigest = hashCanonicalValue(action);
  const rawContent = JSON.stringify({ status: "succeeded", exitCode: 0, stdout: "PRIVATE-STDOUT", stderr: "PRIVATE-STDERR", durationMs: 100,
    cleanupVerified: true, scriptDigest: script.digest, sourceDigest: script.sourceDigest, environmentDigest: workerEnvironmentDigest, inputs: pins });
  const evidence: EvidenceRecord = { evidenceId: "PRIVATE-PYTHON-EVIDENCE", missionId: input.engagement.missionId, runId: input.run.runId,
    artifactKind: "python-result", mediaType: "application/json", basis: "observed", synthetic: true, trustClass: "untrusted-artifact",
    contentHash: sha256Digest(rawContent), byteLength: bytes(rawContent), rawContent, provenance: { sourceId: script.scriptId, sourceRevision: actionDigest,
      sourcePath: null, acquisitionMethod: "isolated-python-execution", capturedAt: null, ingestedAt: LATER, derivationLinks: pins.map(pin => pin.evidenceId), relationships: [] } };
  const receipt = { action, actionDigest, approvalId: "PRIVATE-PYTHON-APPROVAL", reservedBytes: 16384, reservedAt: NOW, status: "succeeded", evidenceId: evidence.evidenceId,
    completedAt: LATER, reason: null } as AssessmentActionReceipt;
  return { ...input, scripts: [script], actions: [...input.actions, receipt], evidence: [...input.evidence, evidence], pythonVerified: true };
}

test("report pins revisions, projects scoped Python lineage, and produces deterministic content-free review outputs", () => {
  const input = withPython(completed());
  const report = projectWebReport(input);
  expect(report.engagementDigest).toBe(input.engagement.digest);
  expect(report.planDigest).toBe(input.plan.digest);
  expect(report.runSettingsDigest).toBe(input.run.pinned.effectiveSettingsHash);
  expect(report.python.verification).toBe("verified");
  expect(report.python.attempts[0]?.lineageVerified).toBe(true);
  expect(report.python.attempts[0]?.inputs).toHaveLength(3);
  expect(report.python.scripts[0]?.sourceDigest).toBe(input.scripts[0]?.sourceDigest);
  const reordered = projectWebReport({ ...input, actions: [...input.actions].reverse(), evidence: [...input.evidence].reverse() });
  expect(reordered.digest).toBe(report.digest);
  expect(Object.isFrozen(report)).toBe(true);
  expect(Object.isFrozen(report.coverage.rows[0])).toBe(true);
  const markdown = renderReviewedWebReport(report);
  const pdf = renderReviewedWebReportPdf(report);
  expect(markdown).toContain("- Python verification verified");
  expect(markdown).toContain("No vulnerabilities established.");
  expect(pdf.startsWith("%PDF-1.4")).toBe(true);
  for (const output of [markdown, pdf]) {
    for (const hidden of ["PRIVATE-", "sha256:", privateTarget, "/private", "127.0.0.1", "43171"]) expect(output).not.toContain(hidden);
  }
  expect(renderReviewedWebReport(reordered)).toBe(markdown);
  expect(renderReviewedWebReportPdf(reordered)).toBe(pdf);
  expect(() => renderReviewedWebReport({ ...report, runUpdatedAt: "tampered" })).toThrow();
  expect(() => projectWebReport({ ...input, plan: { ...input.plan, objective: "foreign" } as unknown as AssessmentPlanRevision })).toThrow();
  const withoutResult = projectWebReport({ ...input, evidence: input.evidence.filter(item => item.artifactKind !== "python-result") });
  expect(withoutResult.python.verification).toBe("not-verified");
  expect(withoutResult.python.attempts[0]?.lineageVerified).toBe(false);
});

function terminalManifest(): ToolManifest {
  return parseToolManifest({ schemaVersion: "assessment-tool-v1", toolId: "json-format", version: "1.0.0", imageId: sha256Digest("PRIVATE-IMAGE"),
    environmentDigest: workerEnvironmentDigest, executable: "/usr/local/bin/python3", executableDigest: sha256Digest("PRIVATE-EXECUTABLE"),
    moduleDigest: sha256Digest("PRIVATE-MODULE"), interpreterVersion: "3.12.0", platform: "linux-arm64", argumentSchema: "json-format-options-v1",
    resultSchema: "json-array-v1", effect: "local-json-format", inputClass: "synthetic-evidence", outputClass: "synthetic-derived", risk: "bounded-read-only",
    limits: { timeoutMs: 10000, maxOutputBytes: 8192, maxInputs: 3 }, qualification: { executablePin: true, modulePin: true, commandOutput: true } });
}
function withCommand(input: WebReportInput, manifest: ToolManifest, patch: Partial<CommandResultEvidence> = {}): WebReportInput {
  const pins = input.evidence.map(item => ({ evidenceId: item.evidenceId, runId: item.runId, contentHash: item.contentHash }));
  const options = { sortKeys: true, indent: 2 as const };
  const parameters = { toolId: manifest.toolId, version: manifest.version, manifestDigest: manifest.digest, environmentDigest: workerEnvironmentDigest,
    options, inputs: pins, timeoutMs: 10000, maxOutputBytes: 8192, objective: "PRIVATE-COMMAND-OBJECTIVE" };
  const action = { actionId: "command-action", missionId: input.engagement.missionId, runId: input.run.runId, engagementDigest: input.engagement.digest,
    planDigest: input.plan.digest, phaseId: "phase", actorRole: "hal", actorId: "PRIVATE-ACTOR", capabilityId: "command.run", capabilityVersion: "1",
    parameters, rationale: "PRIVATE-REASON" };
  const actionDigest = hashCanonicalValue(action);
  const result: CommandResultEvidence = { schemaVersion: "command-result-v1", toolId: manifest.toolId, version: manifest.version,
    manifestDigest: manifest.digest, environmentDigest: workerEnvironmentDigest, options, inputs: pins, executable: manifest.executable, argv: commandArgv(options),
    status: "succeeded", exitCode: 0, stdout: JSON.stringify(input.evidence.map(item => JSON.parse(item.rawContent)), null, 2),
    stderr: "", durationMs: 200, cleanupVerified: true, ...patch };
  const rawContent = JSON.stringify(result);
  const evidence = { evidenceId: "PRIVATE-COMMAND-EVIDENCE", missionId: input.engagement.missionId, runId: input.run.runId,
    artifactKind: "command-result", mediaType: "application/json", basis: "observed", synthetic: true, trustClass: "untrusted-artifact",
    contentHash: sha256Digest(rawContent), byteLength: bytes(rawContent), rawContent, provenance: { sourceId: manifest.toolId, sourceRevision: actionDigest,
      sourcePath: null, acquisitionMethod: "isolated-command-execution", capturedAt: null, ingestedAt: LATER, derivationLinks: pins.map(pin => pin.evidenceId), relationships: [] } } as unknown as EvidenceRecord;
  const receipt = { action, actionDigest, approvalId: "PRIVATE-COMMAND-APPROVAL", reservedBytes: 16384, reservedAt: NOW,
    status: result.status === "succeeded" ? "succeeded" : "failed", evidenceId: evidence.evidenceId, completedAt: LATER, reason: null } as unknown as AssessmentActionReceipt;
  return { ...input, actions: [...input.actions, receipt], evidence: [...input.evidence, evidence], commandVerified: true };
}

test("terminal report verifies exact command transformation and transitive Python lineage without disclosure", () => {
  const manifest = terminalManifest();
  const command = withCommand(completed(manifest), manifest);
  const input = withPython(command, [command.evidence.at(-1)!]);
  const report = projectWebReport(input);
  expect(report.command?.manifestDigest).toBe(manifest.digest);
  expect(report.command?.verification).toBe("verified");
  expect(report.command?.attempts[0]?.lineageVerified).toBe(true);
  expect(report.command?.attempts[0]?.outputVerified).toBe(true);
  expect(report.command?.attempts[0]?.inputs).toHaveLength(3);
  expect(report.python.verification).toBe("verified");
  expect(report.python.attempts[0]?.inputs).toEqual([{ evidenceId: command.evidence.at(-1)!.evidenceId, runId: input.run.runId, contentHash: command.evidence.at(-1)!.contentHash }]);
  expect(report.coverage.pythonVerified).toBe(true);
  expect(report.coverage.physicalRequests.observed).toBe(3);
  expect(report.coverage.rows.every(row => row.state === "observed")).toBe(true);
  expect(projectWebReport({ ...input, evidence: [...input.evidence].reverse(), actions: [...input.actions].reverse() }).digest).toBe(report.digest);
  const markdown = renderReviewedWebReport(report);
  const pdf = renderReviewedWebReportPdf(report);
  expect(markdown).toContain("Scoped terminal command attempts 1");
  expect(markdown).toContain("Terminal verification verified");
  expect(markdown).toContain("Python verification verified");
  for (const output of [markdown, pdf]) for (const hidden of ["PRIVATE-", "sha256:", "json.tool", manifest.executable, "--sort-keys", "127.0.0.1", "43171"]) expect(output).not.toContain(hidden);
  expect(projectWebReport(withPython(completed())).command).toBeUndefined();
  expect(renderReviewedWebReport(projectWebReport(withPython(completed())))).not.toContain("Terminal verification");
});

test("terminal report refuses substituted tool evidence, incomplete derivation and direct-response Python bypass", () => {
  const manifest = terminalManifest();
  const original = completed(manifest);
  const linked = withCommand(original, manifest);
  const input = withPython(linked, [linked.evidence.at(-1)!]);
  const wrongResult = withCommand(original, manifest, { stdout: "[{}]" });
  const wrongManifest = parseToolManifest({ ...manifest, executableDigest: sha256Digest("other"), digest: undefined });
  const invalidCases = [
    { ...input, commandVerified: false }, { ...input, toolManifest: wrongManifest },
    withPython(wrongResult, [wrongResult.evidence.at(-1)!]),
    { ...input, evidence: input.evidence.map(evidence => evidence.artifactKind !== "command-result" ? evidence : { ...evidence, synthetic: false }) },
    { ...input, evidence: input.evidence.map(evidence => evidence.artifactKind !== "command-result" ? evidence : { ...evidence, provenance: { ...evidence.provenance, derivationLinks: [] } }) },
    { ...input, evidence: input.evidence.filter(evidence => evidence.evidenceId !== original.evidence[0]!.evidenceId) },
    { ...input, actions: [...input.actions, linked.actions.at(-1)!] },
  ];
  for (const invalid of invalidCases) {
    const report = projectWebReport(invalid);
    expect(report.command?.verification).not.toBe("verified");
    expect(report.python.verification).not.toBe("verified");
    expect(report.coverage.pythonVerified).toBe(false);
  }
  const bypass = projectWebReport(withPython(linked, original.evidence));
  expect(bypass.command?.verification).toBe("verified");
  expect(bypass.python.verification).toBe("not-verified");
  expect(bypass.python.scripts[0]?.inputEvidenceVerified).toBe(false);
});
