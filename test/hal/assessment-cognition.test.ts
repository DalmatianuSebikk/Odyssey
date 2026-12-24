import { expect, test } from "bun:test";
import { ASSESSMENT_COGNITION_METHOD } from "../../src/contracts/assessment-cognition.ts";
import { canonicalJson, sha256Digest } from "../../src/contracts/canonical.ts";
import { WEB_LAB_RESOURCES, WEB_LAB_SERVICE, type WebCookieState } from "../../src/contracts/web-assessment.ts";
import { expectedMcpResult, MCP_TOOL_ID, MCP_TOOL_VERSION } from "../../src/contracts/assessment-mcp.ts";
import { HalRuntime, ProviderHalAdapter, resolveProviderProfile, type HalDomainReasoningRequest, type HalEvidenceItem, type HalTransport } from "../../src/hal/index.ts";
import { ChandraSupervisor, createM1ProviderPolicy } from "../../src/chandra/index.ts";
import { createProviderHalRuntime } from "../../src/harness/provider.ts";
import type { HalAssessmentChoice } from "../../src/hal/types.ts";
import { assessmentMenuSchema, buildAssessmentMenuMessages, parseAssessmentMenuResponse } from "../../src/hal/provider/assessment-menu.ts";
import { assessmentCritiqueSchema, buildAssessmentCritiqueMessages, parseAssessmentCritiqueResponse } from "../../src/hal/provider/prompt.ts";
import { validateAssessmentCritiqueRequest, validateAssessmentStepOutput, validateAssessmentStepRequest } from "../../src/hal/runtime.ts";
import { collectReview, createAdapterSalCritic, parseAssessmentCritique, type SalReviewRequest } from "../../src/sal/index.ts";

const digest = sha256Digest("snapshot");
const reviewDigest = sha256Digest("review");
const pins = { missionId: "mission-a", runId: "run-a", domainId: "engagement-laboratory", domainRevision: "0.1", dcsVersion: "0.1", questionId: "config-metadata-terminal" };
const framing = { ...pins, objective: "Owned cookie metadata assessment", questionDescription: "Inspect the observed metadata", nonGoals: [],
  allowedLabels: null, requiredEvidenceRoles: ["response"], rulesSummary: [], dataBoundaryNotice: "Synthetic data only" };
const state = { cognition: { snapshotDigest: digest, hypotheses: [{ hypothesisId: "hypothesis-consistent", revisionId: "revision-consistent" },
  { hypothesisId: "hypothesis-conflicting", revisionId: "revision-conflicting" }], conclusion: "unresolved" },
  cognitionContext: { reasoningResults: [{ resultId: "calculation-result-test" }], knowledgeReferences: [{ referenceId: "knowledge-ref-test" }] },
  initialDecision: { decisionId: "initial-decision-test", probability: 0.37 }, salReview: { reviewId: "typed-critic-test", conclusion: "conflicting" } };
const baseParams = { snapshotDigest: digest, method: ASSESSMENT_COGNITION_METHOD };
const hypothetical = [
  { id: "choose-consistent", capabilityId: "cognition.hypothesize", parameters: { ...baseParams, hypothesisId: "hypothesis-consistent", revisionId: null, conclusion: "consistent" } },
  { id: "choose-conflicting", capabilityId: "cognition.hypothesize", parameters: { ...baseParams, hypothesisId: "hypothesis-conflicting", revisionId: null, conclusion: "conflicting" } },
];
const finalChoices = [
  { id: "verify-conflicting", capabilityId: "cognition.verify", parameters: { ...baseParams, hypothesisId: "hypothesis-conflicting", revisionId: "revision-conflicting", conclusion: "conflicting", reviewDigest } },
  { id: "verify-consistent", capabilityId: "cognition.verify", parameters: { ...baseParams, hypothesisId: "hypothesis-consistent", revisionId: "revision-consistent", conclusion: "consistent", reviewDigest } },
  { id: "replan", capabilityId: "cognition.replan", parameters: { ...baseParams, hypothesisId: "hypothesis-conflicting", revisionId: "revision-conflicting", conclusion: "unresolved" } },
];
function evidence(rawContent: string, id = "evidence-a", artifactKind = "response"): HalEvidenceItem {
  return { evidenceId: id, artifactKind, mediaType: "application/json", sourceId: "web-root", sourceRevision: null, contentHash: sha256Digest(rawContent),
    basis: "observed", synthetic: true, trustClass: "untrusted-artifact", rawContent };
}
function webEvidence(index: number, cookieState: WebCookieState = "consistent"): HalEvidenceItem {
  const resource = WEB_LAB_RESOURCES[index]!;
  return evidence(JSON.stringify({ schemaVersion: "web-acquisition-v1", serviceId: WEB_LAB_SERVICE, resourceId: resource.fixtureId,
    path: resource.path, operation: resource.capabilityId, outcome: cookieState === "unknown" ? "unavailable" : "observed",
    status: cookieState === "unknown" ? null : 200, contentType: "application/json", nosniff: cookieState === "unknown" ? null : true,
    cookieState, cookieSecure: cookieState === "consistent" ? true : null, cookieHttpOnly: cookieState === "consistent" ? true : null,
    discovered: [], excluded: [], bodyBytes: 2, bodyDigest: sha256Digest("{}"),
    transport: { kind: "owned-loopback-http", address: "127.0.0.1", port: 43210, requestCount: 1, tls: "not-applicable", dns: "not-used" } }), `evidence-${index}`);
}
const raw = webEvidence(0, "conflicting");
function request(choices: readonly HalAssessmentChoice[],
  overrides: Partial<HalDomainReasoningRequest> = {}): HalDomainReasoningRequest {
  return { mode: "domain-reasoning", ...pins, trustedFraming: framing, untrustedEvidence: [raw], omissions: [],
    allowedCapabilities: [...new Set(choices.map(choice => choice.capabilityId))], assessmentStep: { step: 3, phaseId: "phase-a",
      state: JSON.stringify(state), menu: { choices, completionVerified: false } }, ...overrides };
}
const reply = { choice: "choose-conflicting", reason: "Provisional forecast given the limited observations", source: "", probability: 0.37 };

// Egress is decided once, at the CHANDRA transport gate (ADR 0085). A remote profile runs behind the
// laboratory reviewer policy, which names the loopback model server only.
function provider(wire: unknown, seen: { body: unknown; operation: string }[], overrides: { remote?: boolean; rawText?: string } = {}) {
  const transport: HalTransport = async req => {
    seen.push({ body: JSON.parse(req.body!), operation: req.metadata.operation });
    const body = { choices: [{ message: { role: "assistant", content: overrides.rawText ?? JSON.stringify(wire) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10 } };
    return { ok: true, response: { status: 200, headers: { "content-type": "application/json" }, body: null, textBody: JSON.stringify(body) }, latencyMs: 1 };
  };
  const profile = resolveProviderProfile({ profileId: overrides.remote ? "openai" : "local-openai" });
  const utilities = () => { throw new Error("Cognitive actions cannot offer report utilities"); };
  return overrides.remote ? createProviderHalRuntime({ profile, supervisor: new ChandraSupervisor(createM1ProviderPolicy({ missionId: pins.missionId, allowedFixtureRoots: [],
    allowedProviderHosts: ["127.0.0.1:11434"], allowedDataClasses: ["synthetic-evidence"] })), transport, env: { OPENAI_API_KEY: "synthetic-test" }, utilities }).adapter
    : new ProviderHalAdapter({ profile, transport, env: { OPENAI_API_KEY: "synthetic-test" }, utilities });
}

test("initial hypothesis selection binds exact host pins and requires a prospective event probability", async () => {
  const req = request(hypothetical, { untrustedEvidence: [] });
  expect(validateAssessmentStepRequest(req)).toBeNull();
  const schema = assessmentMenuSchema(req);
  expect(schema.required).toEqual(["choice", "source", "reason", "probability"]);
  const messages = buildAssessmentMenuMessages(req);
  expect(messages[0]?.content).toContain("subjective forecast probability");
  expect(messages[0]?.content).toContain("conflicting cookie metadata is observed");
  for (const probability of [0, 0.37, 1]) {
    const parsed = parseAssessmentMenuResponse(JSON.stringify({ ...reply, probability }), req);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.output.capabilityProposals[0]?.parameters).toEqual({ ...hypothetical[1]!.parameters, probability });
    const proposal = parsed.output.capabilityProposals[0]!;
    expect(validateAssessmentStepOutput({ ...parsed.output, capabilityProposals: [{ ...proposal, parameters: { ...proposal.parameters, hypothesisId: "invented-hypothesis" } }] }, req)).not.toBeNull();
    expect(validateAssessmentStepOutput({ ...parsed.output, capabilityProposals: [{ ...proposal, parameters: { ...proposal.parameters, snapshotDigest: reviewDigest } }] }, req)).not.toBeNull();
  }
  for (const invalid of [{ ...reply, probability: -0.01 }, { ...reply, probability: 1.01 }, { ...reply, probability: "0.5" }, { ...reply, probability: null },
    { ...reply, probability: undefined }, { ...reply, choice: "unlisted" }, { ...reply, source: "pass" }, { ...reply, conclusion: "consistent" }]) {
    expect(parseAssessmentMenuResponse(JSON.stringify(invalid), req).ok).toBe(false);
  }
  expect(parseAssessmentMenuResponse('{"choice":"choose-conflicting","source":"","reason":"test","probability":0.3,"probability":0.9}', req).ok).toBe(false);
  expect(parseAssessmentMenuResponse(JSON.stringify({ ...reply, choice: "review" }), req).ok).toBe(true);
  expect(validateAssessmentStepRequest(request([{ ...hypothetical[0]!, parameters: { ...hypothetical[0]!.parameters, probability: 0.5 } }]))).not.toBeNull();
  expect(validateAssessmentStepRequest(request([...hypothetical, ...finalChoices]))).not.toBeNull();
  const seen: { body: unknown; operation: string }[] = [];
  const result = await new HalRuntime(provider(reply, seen)).execute(req);
  expect(result.ok).toBe(true);
  expect(seen[0]?.operation).toBe("hal.assessment-step");
  const serialized = JSON.stringify(seen[0]?.body);
  expect(serialized).toContain("probability");
  expect(serialized).toContain("calculation-result-test");
  expect(serialized).toContain("knowledge-ref-test");
});

test("noninitial verification and replan remain three-field replies using committed cognitive and review state", () => {
  const req = request(finalChoices);
  expect(validateAssessmentStepRequest(req)).toBeNull();
  expect(assessmentMenuSchema(req).required).toEqual(["choice", "source", "reason"]);
  const messages = buildAssessmentMenuMessages(req);
  expect(messages[0]?.content).toContain("consistent, conflicting or unresolved");
  expect(messages[0]?.content).toContain("hypothesis-conflicting");
  for (const term of ["calculation-result-test", "knowledge-ref-test", "initial-decision-test", "typed-critic-test", "revision-conflicting"]) expect(messages[1]?.content).toContain(term);
  for (const choice of finalChoices) {
    const wire = { choice: choice.id, reason: "Consult current scope and critique", source: "" };
    const parsed = parseAssessmentMenuResponse(JSON.stringify(wire), req);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.output.capabilityProposals[0]?.parameters).toEqual(choice.parameters);
    expect(parseAssessmentMenuResponse(JSON.stringify({ ...wire, probability: 0.7 }), req).ok).toBe(false);
    const action = parsed.output.capabilityProposals[0]!;
    expect(validateAssessmentStepOutput({ ...parsed.output, capabilityProposals: [{ ...action, parameters: { ...action.parameters, extra: true } }] }, req)).not.toBeNull();
  }
  expect(parseAssessmentMenuResponse(JSON.stringify({ choice: "done", source: "", reason: "done" }), req).ok).toBe(false);
});

test("terminal Python authoring carries cognition in diagnostics without changing the exact stdin contract", () => {
  const command = evidence(JSON.stringify({ stdout: JSON.stringify([{ cookieState: "unknown" }, { cookieState: "conflicting" }]) }), "command-a", "command-result");
  const req = request([{ id: "create", capabilityId: "script.create", parameters: { scriptId: "analysis", revision: 1, previousDigest: null,
    inputs: [{ evidenceId: command.evidenceId, runId: pins.runId, contentHash: command.contentHash }] } }], { untrustedEvidence: [command] });
  const messages = buildAssessmentMenuMessages(req);
  expect(messages[0]?.content).toContain("entries = json.load(sys.stdin)");
  expect(messages[0]?.content).toContain("command = json.loads(entries[0]['rawContent'])");
  const stdin = /_STDIN_BEGIN\n(.*)\nENG_TERMINAL_AUTHOR_.*_STDIN_END/.exec(messages[1]!.content);
  const diagnostic = /_DIAGNOSTICS_BEGIN\n(.*)\nENG_TERMINAL_AUTHOR_.*_DIAGNOSTICS_END/.exec(messages[1]!.content);
  expect(JSON.parse(stdin![1]!)).toEqual([{ rawContent: JSON.stringify({ stdout: JSON.stringify([{ cookieState: "unknown" }]) }) }]);
  const decoded = JSON.parse(diagnostic![1]!);
  expect(decoded.cognition).toEqual(state.cognition);
  expect(decoded.cognitionContext).toEqual(state.cognitionContext);
  expect(decoded.initialDecision).toEqual(state.initialDecision);
  expect(decoded.salReview).toEqual(state.salReview);
});

const salRequest: SalReviewRequest = { assessmentCritique: true, ...pins, trustedFraming: framing, untrustedEvidence: [raw], omissions: [], allowedCapabilities: [] };
const salHal: HalDomainReasoningRequest = { ...salRequest, mode: "domain-reasoning", requestPurpose: "sal-review" };
const criticism = { conclusion: "conflicting", proposedCheck: "owned-cookie-consistency-v1", note: "Cookie metadata conflicts; compare the exact primary attributes.", evidence: [1] };

test("SAL receives only independent primary-data framing and returns exact pinned typed advisory criticism", async () => {
  const messages = buildAssessmentCritiqueMessages(salHal);
  expect(messages[0]?.content).toContain("independently reviewing");
  expect(messages[1]?.content).toContain(raw.evidenceId);
  expect(messages[1]?.content).toContain(raw.contentHash);
  expect(messages[1]?.content).not.toContain("initial-decision-test");
  const seen: { body: unknown; operation: string }[] = [];
  const result = await collectReview(createAdapterSalCritic(provider(criticism, seen)), salRequest);
  expect(result.ok).toBe(true);
  expect(seen[0]?.operation).toBe("sal.assessment-critique");
  expect(JSON.stringify(seen[0]?.body)).toContain("odyssey_assessment_critique");
  expect(result.output?.draftClaim).toBeNull();
  expect(result.output?.capabilityProposals).toEqual([]);
  expect(result.output?.expansionRequests).toEqual([]);
  expect(JSON.parse(result.output!.notes[0]!).evidence).toEqual([{ evidenceId: raw.evidenceId, contentHash: raw.contentHash }]);
  expect(parseAssessmentCritique(result.output!.notes, [raw])).toEqual({ disposition: "disputes", conclusion: "conflicting", proposedCheck: "owned-cookie-consistency-v1", note: criticism.note });
  expect(parseAssessmentCritique(result.output!.notes, [{ ...raw, rawContent: "{}" }])).toBeNull();
  expect(parseAssessmentCritique(result.output!.notes, [])).toBeNull();
  expect(parseAssessmentCritique([...result.output!.notes, "other"], [raw])).toBeNull();
  const unresolved = parseAssessmentCritiqueResponse(JSON.stringify({ conclusion: "unresolved", proposedCheck: null, note: "Evidence unavailable", evidence: [] }), salHal);
  expect(unresolved.ok).toBe(true);
});

test("SAL rejects forged references, unsupported checks, actions, nonlocal providers and foreign or modified evidence", async () => {
  for (const invalid of [{ ...criticism, proposedCheck: "shell" }, { ...criticism, evidence: [2] }, { ...criticism, evidence: [1, 1] },
    { ...criticism, evidence: [] }, { ...criticism, evidence: ["1"] }, { ...criticism, capabilityProposals: [] }, { ...criticism, conclusion: "vulnerable" }])
    expect(parseAssessmentCritiqueResponse(JSON.stringify(invalid), salHal).ok).toBe(false);
  expect(parseAssessmentCritiqueResponse('{"conclusion":"consistent","conclusion":"conflicting","proposedCheck":null,"evidence":[1],"note":"test"}', salHal).ok).toBe(false);
  const seen: { body: unknown; operation: string }[] = [];
  const runtime = new HalRuntime(provider(criticism, seen));
  for (const overrides of [{ allowedCapabilities: ["command.run"] }, { untrustedEvidence: [{ ...raw, synthetic: false }] },
    { untrustedEvidence: [{ ...raw, rawContent: "{}" }] }, { untrustedEvidence: [{ ...raw, artifactKind: "python-result" }] }]) {
    expect((await runtime.execute({ ...salHal, ...overrides })).ok).toBe(false);
  }
  expect(seen).toHaveLength(0);
  // The remote profile is stopped at the transport gate: the laboratory reviewer policy names the loopback model server only.
  const remote = await new HalRuntime(provider(criticism, seen, { remote: true })).execute(salHal);
  expect(remote.ok ? "accepted" : remote.errorCode).toBe("egress-denied");
  expect(remote.ok ? "" : remote.message).toContain("egress-host-not-allowed");
  expect(seen).toHaveLength(0);
});

test("SAL cookie conclusions require primary citations that establish the asserted state without an MCP summary", () => {
  const observations = [webEvidence(0), webEvidence(1, "absent"), webEvidence(2)];
  const reply = (conclusion: string, cited: HalEvidenceItem[]) => [JSON.stringify({ conclusion, proposedCheck: null, note: "Cookie metadata check.",
    evidence: cited.map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash })) })];

  expect(parseAssessmentCritique(reply("consistent", observations), observations)?.conclusion).toBe("consistent");
  expect(parseAssessmentCritique(reply("consistent", observations.slice(0, 2)), observations)).toBeNull();
  expect(parseAssessmentCritique(reply("conflicting", observations), observations)).toBeNull();
  const conflict = [raw, ...observations.slice(1)];
  expect(parseAssessmentCritique(reply("consistent", conflict), conflict)).toBeNull();
  expect(parseAssessmentCritique(reply("conflicting", [raw]), conflict)?.conclusion).toBe("conflicting");
  const interrupted = [webEvidence(2, "unknown"), ...observations.slice(0, 2)];
  expect(parseAssessmentCritique(reply("consistent", interrupted), interrupted)).toBeNull();
  expect(parseAssessmentCritique(reply("unresolved", [interrupted[0]!]), interrupted)?.disposition).toBe("unresolved");
});

test("pre-acquisition forecast hides resource names and missing prerequisite labels", () => {
  const req = request(hypothetical, { untrustedEvidence: [] });
  const assessment = req.assessmentStep!;
  const state = JSON.parse(assessment.state);
  state.cognition = { ...state.cognition, coverage: { expected: 3, observed: 0, missing: ["web-conflict"] },
    hypotheses: [{ hypothesisId: "hypothesis-consistent", missingPrerequisites: ["web-conflict"] }] };
  const rendered = buildAssessmentMenuMessages({ ...req, assessmentStep: { ...assessment, state: JSON.stringify(state) } });
  expect(JSON.stringify(rendered)).not.toContain("web-conflict");
  expect(JSON.stringify(rendered)).toContain("hypothesis-consistent");
});

test("reviewed MCP Python execution presents the unattempted repaired revision without stale error prose", () => {
  const scriptDigest = sha256Digest("new-revision"), oldDigest = sha256Digest("old-revision");
  const ready = { id: "run-1", capabilityId: "python.run", parameters: { scriptId: "analysis", scriptDigest, environmentDigest: digest } };
  const base = request([ready]);
  const req = { ...base, assessmentStep: { ...base.assessmentStep!, state: JSON.stringify({ ...state, mcpVerified: true, commandVerified: true,
    scripts: [{ scriptId: "analysis", revision: 2, digest: scriptDigest }], pythonFeedback: { scriptDigest: oldDigest, verified: false, stderr: "old syntax error" } }) } };
  const messages = buildAssessmentMenuMessages(req);
  expect(messages[0]?.content).toContain("The listed saved Python revisions have never been executed");
  expect(messages[1]?.content).toContain(scriptDigest);
  expect(messages[1]?.content).not.toContain(oldDigest);
  expect(messages[1]?.content).not.toContain("old syntax error");
  expect(parseAssessmentMenuResponse(JSON.stringify({ choice: "run-1", source: "", reason: "Test the repaired revision." }), req).ok).toBe(true);
});

test("profile verification binds exact receipts and requires an independently model-reported conclusion", async () => {
  const { CONTROL_EVIDENCE_ARTIFACT_ID, CONTROL_EVIDENCE_METHOD, CONTROL_EVIDENCE_DIGEST } = await import("../../src/contracts/assessment-profile.ts");
  const { executeControlEvidence } = await import("../../src/execution/control-evidence.ts");
  const receipt = executeControlEvidence({ artifactId: CONTROL_EVIDENCE_ARTIFACT_ID, method: CONTROL_EVIDENCE_METHOD, contentHash: CONTROL_EVIDENCE_DIGEST });
  const row = evidence(JSON.stringify(receipt), "control-row", "control-evidence");
  const profileResultPin = { profile: "control-evidence-v1" as const, evidencePins: [{ evidenceId: row.evidenceId, contentHash: row.contentHash }] };
  const choice = { ...finalChoices[0]!, parameters: { ...finalChoices[0]!.parameters, profileResultPin } };
  const req = request([choice], { untrustedEvidence: [raw, row] });
  expect(validateAssessmentStepRequest(req)).toBeNull();
  expect(assessmentMenuSchema(req).required).toEqual(["choice", "source", "reason", "profileConclusion"]);
  const messages = buildAssessmentMenuMessages(req);
  expect(messages[0]?.content).toContain("Compare issuedEvents, observedEvents and detections");
  expect(messages[1]?.content).toContain('"matchedDetectionCount":2');
  expect(messages[1]?.content).not.toContain('"profileConclusion"');
  const wire = { choice: choice.id, reason: "One controlled event lacks its detection", source: "", profileConclusion: "some-observed-events-without-detections" };
  const parsed = parseAssessmentMenuResponse(JSON.stringify(wire), req);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.reason);
  expect(parsed.output.capabilityProposals[0]?.parameters).toEqual({ ...choice.parameters, profileConclusion: "gap" });
  for (const invalid of [{ ...wire, profileConclusion: undefined }, { ...wire, profileConclusion: "exposed" }, { ...wire, profileResultPin }])
    expect(parseAssessmentMenuResponse(JSON.stringify(invalid), req).ok).toBe(false);
  expect(validateAssessmentStepRequest({ ...req, untrustedEvidence: [raw, { ...row, contentHash: digest }] })).not.toBeNull();
  expect(validateAssessmentStepRequest({ ...req, untrustedEvidence: [raw, { ...row, artifactKind: "account-result" }] })).not.toBeNull();
  const seen: { body: unknown; operation: string }[] = [];
  expect((await new HalRuntime(provider(wire, seen)).execute(req)).ok).toBe(true);
  expect(seen).toHaveLength(1);
});

test("SAL profile critique binds all independently interpreted profile references separately from cookies", async () => {
  const { ASSESSMENT_ACCOUNT_METHOD, ASSESSMENT_ACCOUNT_SERVICE, ASSESSMENT_ACCOUNT_IDENTITY } = await import("../../src/contracts/assessment-session.ts");
  const grantDigest = sha256Digest("account grant");
  function accountReceipt(context: "anonymous" | "reader", visible: boolean) {
    const reader = context === "reader";
    return evidence(JSON.stringify({ schemaVersion: "assessment-account-read-v1", serviceId: ASSESSMENT_ACCOUNT_SERVICE, method: ASSESSMENT_ACCOUNT_METHOD,
      grantDigest, scopeDigest: sha256Digest(context), context, identityId: reader ? ASSESSMENT_ACCOUNT_IDENTITY : null,
      sessionRef: reader ? "session-0123456789abcdef0123456789abcdef" : null, sessionExpiresAt: reader ? "2026-12-21T12:01:00.000Z" : null,
      outcome: "observed", status: 200, protectedControlVisible: visible, requests: { login: reader ? 1 : 0, read: 1, logout: reader ? 1 : 0 },
      sessionCleanup: reader ? "verified" : "not-required", vaultCleanup: reader ? "verified" : "not-required" }), context, "account-result");
  }
  const anonymous = accountReceipt("anonymous", false), reader = accountReceipt("reader", true);
  const profilePin = { profile: "account-context-v1" as const, evidencePins: [anonymous, reader].map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash })) };
  const halChoice = { ...finalChoices[0]!, parameters: { ...finalChoices[0]!.parameters, profileResultPin: profilePin } };
  const accountRequest = request([halChoice], { untrustedEvidence: [raw, anonymous, reader] });
  const accountMessages = buildAssessmentMenuMessages(accountRequest);
  expect(accountMessages[1]?.content).toContain('"anonymousVisibility":"hidden"');
  expect(accountMessages[1]?.content).toContain('"readerVisibility":"visible"');
  expect(accountMessages[1]?.content).not.toContain('"profileConclusion"');
  const accountWire = { choice: halChoice.id, source: "", reason: "Anonymous hidden, reader visible; conflicting cookie observation.", profileConclusion: "anonymous-hidden-reader-visible" };
  const accountResponse = parseAssessmentMenuResponse(JSON.stringify(accountWire), accountRequest);
  expect(accountResponse.ok).toBe(true);
  if (!accountResponse.ok) throw new Error(accountResponse.reason);
  expect(accountResponse.output.capabilityProposals[0]?.parameters).toEqual({ ...halChoice.parameters, profileConclusion: "protected" });
  expect(parseAssessmentMenuResponse(JSON.stringify({ ...accountWire, profileConclusion: "protected" }), accountRequest).ok).toBe(false);
  const review = { ...salRequest, assessmentProfileReview: profilePin, untrustedEvidence: [raw, anonymous, reader] };
  const halReview: HalDomainReasoningRequest = { ...review, mode: "domain-reasoning", requestPurpose: "sal-review" };
  const rendered = buildAssessmentCritiqueMessages(halReview);
  expect(rendered[0]?.content).toContain("Compare the two account observations");
  expect(rendered[1]?.content).toContain('"protectedControlVisible":false');
  expect(rendered[1]?.content).not.toContain("session-0123456789abcdef0123456789abcdef");
  const { conclusion, ...criticismFields } = criticism;
  const wire = { ...criticismFields, cookieConclusion: conclusion, profileConclusion: "anonymous-hidden-reader-visible", profileEvidence: [2,3] };
  const seen: { body: unknown; operation: string }[] = [];
  const result = await collectReview(createAdapterSalCritic(provider(wire, seen)), review);
  expect(result.ok).toBe(true);
  expect(parseAssessmentCritique(result.output!.notes, review.untrustedEvidence, profilePin)?.profileInterpretation).toEqual({ ...profilePin, conclusion: "protected" });
  expect(parseAssessmentCritique(result.output!.notes, review.untrustedEvidence)).toBeNull();
  for (const invalid of [{ ...wire, profileConclusion: "anonymous-visible-reader-visible" }, { ...wire, profileEvidence: [1,3] }, { ...wire, profileEvidence: [2,2] }, { ...wire, profileEvidence: [2] }, { ...wire, evidence: [2] }])
    expect(parseAssessmentCritiqueResponse(JSON.stringify(invalid), halReview).ok).toBe(false);
  expect((await collectReview(createAdapterSalCritic(provider(wire, seen)), { ...review, untrustedEvidence: [raw, { ...anonymous, rawContent: "{}" }, reader] })).ok).toBe(false);

  const primary = [raw, webEvidence(1), webEvidence(2, "absent")];
  const manifestDigest = sha256Digest("reviewed manifest");
  const mcp = evidence(JSON.stringify({ schemaVersion: "mcp-execution-v1", toolId: MCP_TOOL_ID, version: MCP_TOOL_VERSION, manifestDigest,
    environmentDigest: digest, inputs: primary.map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash, runId: pins.runId })),
    status: "succeeded", exitCode: 0, stdout: canonicalJson(expectedMcpResult(primary)) + "\n", stderr: "", durationMs: 1, cleanupVerified: true }), "mcp-summary", "mcp-result");
  const methodReference = { referenceId: "profile-method", extensionId: "knowledge-pack.profile", extensionType: "knowledge-pack" as const, extensionVersion: "1",
    title: "Account method", sourceId: "profile", sourceRevision: "1", licence: "NOASSERTION", contentHash: sha256Digest("Text describing the method."), content: "Text describing the method." };
  const scopedReview = { ...halReview, untrustedEvidence: [anonymous, primary[0]!, mcp, reader, ...primary.slice(1)], knowledgeReferences: [methodReference],
    assessmentMcpReview: { manifestDigest, evidenceId: mcp.evidenceId, contentHash: mcp.contentHash } };
  const prompts = [], facts = [];
  const response = { ...wire, evidence: [2, 5, 6], profileEvidence: [1, 4], mcpEvidence: 3, mcpConflictCount: 1, mcpUnknownCount: 0 };
  const schema = assessmentCritiqueSchema(scopedReview);
  for (const attempt of [1, 2, 3] as const) {
    const req = { ...scopedReview, assessmentCritiqueAttempt: attempt };
    expect(validateAssessmentCritiqueRequest(req)).toBeNull();
    expect(assessmentCritiqueSchema(req)).toEqual(schema);
    const messages = buildAssessmentCritiqueMessages(req);
    prompts.push(messages[0]!.content);
    expect(messages[0]!.content).toContain("evidence=[2,5,6]");
    expect(messages[0]!.content).toContain("profileEvidence=[1,4]");
    expect(messages[0]!.content).toContain("mcpEvidence=3");
    expect(messages[0]!.content).not.toContain('"<integer>"');
    const { reviewAttempt, ...data } = JSON.parse(messages[1]!.content.split("\n")[1]!);
    expect(reviewAttempt).toBe(attempt);
    expect(data.cookieInputs.map((item: { cookieState: string }) => item.cookieState)).toContain("conflicting");
    expect(data.profileInputs.anonymousReadVisible).toBe(false);
    expect(data.profileInputs.readerReadVisible).toBe(true);
    expect(data.reviewedMcpEvidence[0].counts).toEqual({ consistent: 1, conflicting: 1, absent: 1, unknown: 0 });
    expect(data.primaryEvidence.map((item: { evidenceId: string }) => item.evidenceId)).toEqual(primary.map(item => item.evidenceId));
    expect(data.knowledgeReferences[0].referenceId).toBe(methodReference.referenceId);
    expect(messages[1]!.content).not.toContain('"profileConclusion"');
    facts.push(data);
    expect(parseAssessmentCritiqueResponse(JSON.stringify(response), req).ok).toBe(true);
    for (const rejected of [{ ...response, profileConclusion: "anonymous-visible-reader-visible" }, { ...response, cookieConclusion: "consistent" },
      { ...response, mcpConflictCount: "1" }, { ...response, mcpUnknownCount: 1 }, { ...response, profileEvidence: [1, 3] }])
      expect(parseAssessmentCritiqueResponse(JSON.stringify(rejected), req).ok).toBe(false);
  }
  expect(new Set(prompts).size).toBe(3);
  expect(prompts[1]).toContain("decision table");
  expect(prompts[2]).toContain("Final validation retry");
  expect(facts[0]).toEqual(facts[1]);
  expect(facts[0]).toEqual(facts[2]);
});
