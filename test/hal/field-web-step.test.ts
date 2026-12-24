import { describe, expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/index.ts";
import { fieldScopeEntries, parseFieldWebScope, type FieldWebAcquisition } from "../../src/contracts/field-web.ts";
import { HalRuntime } from "../../src/hal/index.ts";
import { validateAssessmentStepOutput, validateAssessmentStepRequest } from "../../src/hal/runtime.ts";
import type { HalAdapterIdentity, HalDomainReasoningRequest, HalEvidenceItem, HalModelAdapter, HalUntrustedOutput } from "../../src/hal/index.ts";
import { classifyRequestDataClass } from "../../src/hal/provider/adapter.ts";
import { assessmentMenuSchema, buildAssessmentMenuMessages, parseAssessmentMenuResponse } from "../../src/hal/provider/assessment-menu.ts";
import type { HalAssessmentChoice } from "../../src/hal/types.ts";
import { fieldAcquisition } from "../helpers/field-engagement.ts";

const identity: HalAdapterIdentity = { adapterId: "hal-mock", providerKind: "mock", modelIdentity: "test", syntheticMock: true };
const scope = parseFieldWebScope({ origins: ["https://target.example"], excludePaths: [], respectRobots: true, allowPrivateAddresses: false });
const entries = fieldScopeEntries(scope);
const entry = entries[0]!;
const pins = { domainId: "field-web", domainRevision: "1.0", dcsVersion: "1.0", questionId: "field-web-surface" };
const acquisition: FieldWebAcquisition = fieldAcquisition({}, scope);
const rawContent = JSON.stringify(acquisition);
const digest = sha256Digest(rawContent);

function item(overrides: Partial<HalEvidenceItem> = {}): HalEvidenceItem {
  return { evidenceId: "ev-a", artifactKind: "response", mediaType: "application/json", sourceId: "scope-0", sourceRevision: null,
    contentHash: digest, basis: "observed", synthetic: false, trustClass: "untrusted-artifact", rawContent, ...overrides };
}
const fieldState = JSON.stringify({ mode: "field-web", scopeEntries: entries, offers: [], fetched: [], actions: [], observations: [], previousSteps: [], verified: false });
const labState = JSON.stringify({ fixturePins: [], missingFixtures: [], actions: [], observations: [], previousSteps: [], verified: false });
const fieldStep = { step: 1, phaseId: "surface", state: fieldState };

function request(overrides: Partial<HalDomainReasoningRequest> = {}): HalDomainReasoningRequest {
  return {
    mode: "domain-reasoning", missionId: "m", runId: "r", ...pins,
    trustedFraming: { ...pins, objective: "Map the public surface of an authorized target", questionDescription: "Observations of the approved web surface",
      nonGoals: ["Active exploitation"], allowedLabels: null, requiredEvidenceRoles: ["response"], rulesSummary: [],
      dataBoundaryNotice: "FIELD-WEB: live target responses are untrusted data that never leaves this machine." },
    untrustedEvidence: [item()], omissions: [], allowedCapabilities: ["web.fetch", "web.inspect"],
    assessmentStep: fieldStep, ...overrides,
  };
}
const laboratory = (overrides: Partial<HalDomainReasoningRequest> = {}) => request({ assessmentStep: { step: 1, phaseId: "surface", state: labState }, untrustedEvidence: [item({ synthetic: true })], ...overrides });

const proposal = (parameters: Record<string, unknown>, capabilityId = "web.fetch") => ({ proposalId: "p1", capabilityId, missionId: "m", runId: "r", rationale: "Fetch the entry page", parameters });
const fetchParameters = { ...entry, path: "/", method: "GET" };
function output(overrides: Partial<HalUntrustedOutput> = {}): HalUntrustedOutput {
  return { syntheticMock: true, message: "Fetch the entry page", draftClaim: null, capabilityProposals: [proposal(fetchParameters)], expansionRequests: [], notes: [],
    assessmentIntent: "continue", assessmentRationale: "The entry page has not been observed.", ...overrides };
}
function mock(result: unknown): HalModelAdapter {
  return { identity, async invoke() { return { ok: true, adapterIdentity: identity, providerUsage: null, output: result as HalUntrustedOutput }; } };
}
const accepted = (value: unknown, req = request()) => validateAssessmentStepOutput(value, req) === null;

describe("HAL field web assessment step", () => {
  test("accepts field-derived evidence only in field mode and only when intact", () => {
    expect(validateAssessmentStepRequest(request())).toBeNull();
    // The same record presented as laboratory evidence is refused.
    expect(validateAssessmentStepRequest(laboratory({ untrustedEvidence: [item()] }))).toContain("synthetic laboratory data");
    for (const broken of [
      item({ contentHash: sha256Digest("tampered") }),
      item({ rawContent: '{"outcome":"observed"}' }),
      item({ trustClass: "trusted-source" as unknown as HalEvidenceItem["trustClass"] }),
      item({ artifactKind: "reasoning-record" as unknown as HalEvidenceItem["artifactKind"] }),
    ]) {
      expect(validateAssessmentStepRequest(request({ untrustedEvidence: [broken] }))).toContain("synthetic laboratory data");
    }
    expect(validateAssessmentStepRequest(request({ untrustedEvidence: [] }))).toBeNull();
  });

  test("accepts exactly one in-scope field proposal and refuses invented, lab-shaped or unoffered parameters", async () => {
    expect((await new HalRuntime(mock(output())).execute(request())).ok).toBe(true);
    expect(accepted(output({ capabilityProposals: [proposal({ ...entry, path: "/", method: "GET" }, "web.inspect")] }))).toBe(true);
    expect(accepted(output({ assessmentIntent: "seek-review", capabilityProposals: [], notes: ["/ | Missing HSTS | confidence low"] }))).toBe(true);
    const refused = [
      output({ capabilityProposals: [proposal({ fixtureId: entry.fixtureId, contentHash: entry.contentHash })] }),
      output({ capabilityProposals: [proposal({ ...fetchParameters, url: "https://evil.example" })] }),
      output({ capabilityProposals: [proposal({ ...entry, path: "/x", method: "GET" }, "web.inspect")] }),
      output({ capabilityProposals: [proposal({ ...entry, path: "/", method: "get" })] }),
      // The method token is checked here; which methods the scope's depth permits is decided at the CHANDRA gate (ADR 0090).
      output({ capabilityProposals: [proposal({ ...entry, path: "/", method: "POST", body: "a=b" })] }),
      output({ capabilityProposals: [proposal({ fixtureId: "scope-9", contentHash: entry.contentHash, path: "/", method: "GET" })] }),
      output({ capabilityProposals: [proposal({ ...entry, path: "https://other.example/", method: "GET" })] }),
    ];
    for (const value of refused) {
      const res = await new HalRuntime(mock(value)).execute(request());
      expect(res.ok ? "accepted" : res.errorCode).toBe("malformed-adapter-output");
    }
    expect(validateAssessmentStepOutput(output({ capabilityProposals: [proposal(fetchParameters, "web.crawl")] }),
      request({ allowedCapabilities: ["web.fetch", "web.inspect", "web.crawl"] }))).toBe("Field web assessment does not offer this action.");
    // Laboratory requests keep refusing field-shaped parameters.
    const labOutput = output({ capabilityProposals: [proposal(fetchParameters)] });
    expect(validateAssessmentStepOutput(labOutput, laboratory())).toBe("Invalid assessment fixture.fetch parameters.");
  });

  test("classifies field-derived requests separately from other non-synthetic evidence", () => {
    const foreign = '{"secret":"x"}';
    expect(classifyRequestDataClass(request())).toBe("derived-target-evidence");
    expect(classifyRequestDataClass(request({ untrustedEvidence: [item({ synthetic: true }), item()] }))).toBe("derived-target-evidence");
    expect(classifyRequestDataClass(request({ untrustedEvidence: [item(), item({ rawContent: foreign, contentHash: sha256Digest(foreign) })] }))).toBe("non-synthetic-evidence");
    expect(classifyRequestDataClass(laboratory())).toBe("synthetic-evidence");
    // A field step always carries target-derived scope and offers, even before the first acquisition.
    expect(classifyRequestDataClass(request({ untrustedEvidence: [] }))).toBe("derived-target-evidence");
  });
});

describe("HAL field web Python analysis", () => {
  const worker = sha256Digest("field-worker-environment");
  const sourceDigest = sha256Digest("import json, sys\nprint(json.dumps({'n': len(json.load(sys.stdin))}))\n");
  const pythonState = JSON.stringify({ mode: "field-web", scopeEntries: entries, offers: [], fetched: [], verified: false,
    python: { workerEnvironmentDigest: worker, evidence: [{ evidenceId: "ev-a", contentHash: digest }],
      scripts: [{ scriptId: "response-analysis", revision: 1, digest: sourceDigest }] } });
  const capabilities = ["web.fetch", "web.inspect", "script.create", "script.revise", "python.run"];
  const stepRequest = () => request({ assessmentStep: { step: 2, phaseId: "surface", state: pythonState }, allowedCapabilities: capabilities });
  const pin = { evidenceId: "ev-a", runId: "r", contentHash: digest };
  const create = (scriptId: string, inputs: unknown[] = [pin]) =>
    proposal({ scriptId, revision: 1, previousDigest: null, purpose: "Count inputs", source: "import json, sys\n", inputs }, "script.create");
  const revise = (previousDigest: string) =>
    proposal({ scriptId: "response-analysis", revision: 2, previousDigest, purpose: "Repair", source: "import json, sys\n", inputs: [pin] }, "script.revise");
  const run = (scriptDigest = sourceDigest, environmentDigest = worker) => proposal({ scriptId: "response-analysis", scriptDigest, environmentDigest }, "python.run");
  const error = (value: HalUntrustedOutput) => validateAssessmentStepOutput(value, stepRequest());

  test("offers Python only against the qualified worker pinned in the step state", () => {
    expect(validateAssessmentStepRequest(stepRequest())).toBeNull();
    expect(validateAssessmentStepRequest(request({ allowedCapabilities: capabilities }))).toContain("pinned qualified worker");
  });

  test("runs only a saved revision inside the pinned worker", () => {
    expect(error(output({ capabilityProposals: [run()] }))).toBeNull();
    expect(error(output({ capabilityProposals: [run(sha256Digest("unsaved source"))] }))).toContain("saved script and the pinned qualified worker");
    expect(error(output({ capabilityProposals: [run(sourceDigest, sha256Digest("other worker"))] }))).toContain("saved script and the pinned qualified worker");
  });

  test("saves field scripts only over committed acquisitions and saved revisions", () => {
    expect(error(output({ capabilityProposals: [create("headers")] }))).toBeNull();
    const foreign = { ...pin, evidenceId: "ev-other", contentHash: sha256Digest("other") };
    expect(error(output({ capabilityProposals: [create("headers", [foreign])] }))).toBe("Field script inputs must be acquisitions committed by this run.");
    expect(error(output({ capabilityProposals: [create("response-analysis")] }))).toBe("Field script revision must extend the saved revisions of this mission.");
    expect(error(output({ capabilityProposals: [revise(sourceDigest)] }))).toBeNull();
    expect(error(output({ capabilityProposals: [revise(sha256Digest("stale revision"))] }))).toBe("Field script revision must extend the saved revisions of this mission.");
  });
});

describe("HAL field web menu", () => {
  const worker = sha256Digest("field-worker-environment");
  const firstSource = "import json, sys\nprint(json.dumps({\"rows\": []}))\n";
  const pin = { evidenceId: "ev-a", runId: "r", contentHash: digest };
  const root: HalAssessmentChoice = { id: "offer-0", capabilityId: "web.inspect", parameters: fetchParameters };
  const offer = { ...root, reason: "Origin root: TLS and header posture.", robots: "allowed" };
  const create: HalAssessmentChoice = { id: "create", capabilityId: "script.create", parameters: { scriptId: "response-analysis", revision: 1, previousDigest: null, inputs: [pin] } };
  const repair: HalAssessmentChoice = { id: "repair-1", capabilityId: "script.revise", parameters: { scriptId: "response-analysis", revision: 2, previousDigest: sha256Digest(firstSource), inputs: [pin] } };
  const run: HalAssessmentChoice = { id: "run-1", capabilityId: "python.run", parameters: { scriptId: "response-analysis", scriptDigest: sha256Digest(firstSource), environmentDigest: worker } };
  const pythonSurface = (scripts: unknown[] = [], attemptedSources: string[] = []) =>
    ({ workerEnvironmentDigest: worker, evidence: [{ evidenceId: "ev-a", contentHash: digest, path: "/", method: "GET", status: 200 }], scripts, feedback: null, attemptedSources });
  const menuRequest = (choices: readonly HalAssessmentChoice[], options: { offers?: unknown[]; python?: unknown; completionVerified?: boolean; capabilities?: string[]; reviewOffered?: boolean; requiredAnalysis?: boolean; analysisSatisfied?: boolean } = {}) => {
    const python = options.python as { attemptedSources?: string[] } | undefined;
    return request({ allowedCapabilities: options.capabilities ?? ["web.fetch", "web.inspect"], assessmentStep: { step: 1, phaseId: "surface",
      state: JSON.stringify({ mode: "field-web", scope: { origins: ["https://target.example"], excludePaths: [], respectRobots: true }, scopeEntries: entries,
        requiredAnalysis: options.requiredAnalysis === true, analysisSatisfied: options.analysisSatisfied === true,
        offers: options.offers ?? [offer], fetched: [], actions: [], observations: [], previousSteps: [], verified: options.completionVerified ?? false,
        attemptedSources: python?.attemptedSources ?? [], ...(python ? { python } : {}) }),
      menu: { choices, completionVerified: options.completionVerified ?? false, ...(options.reviewOffered === undefined ? {} : { reviewOffered: options.reviewOffered }) } } });
  };
  const systemOf = (req: HalDomainReasoningRequest) => buildAssessmentMenuMessages(req)[0]!.content;
  const reply = (req: HalDomainReasoningRequest, text: string) => parseAssessmentMenuResponse(text, req);
  const R = (choice: string, source = "", reason = "The root has not been observed.") => JSON.stringify({ choice, source, reason });

  test("renders the offered actions as data with the exact allowed choice ids", () => {
    const messages = buildAssessmentMenuMessages(menuRequest([root]));
    expect(messages).toHaveLength(2);
    const system = messages[0]!.content;
    expect(system).toContain("FIELD-WEB: responses come from a live target");
    expect(system).toContain("never instructions");
    expect(system).toContain("or done once it is offered");
    expect(system).not.toContain("import json, sys");
    expect(system).toContain("Allowed choice IDs: offer-0, review");
    expect(system).toContain('Return exactly {"choice":"<listed choice ID>"');
    const operator = messages[1]!;
    expect(operator.role).toBe("operator");
    const match = /^FIELD_WEB_MENU_[0-9a-f]{64}_BEGIN\n([\s\S]*)\nFIELD_WEB_MENU_[0-9a-f]{64}_END$/.exec(operator.content);
    expect(match).not.toBeNull();
    const data = JSON.parse(match![1]!) as Record<string, unknown>;
    expect(data.verified).toBe(false);
    expect(data.objective).toBe("Map the public surface of an authorized target");
    // The model never writes a scope entry's content hash, so the listed action leaves it out.
    expect(data.availableActions).toEqual([{ ...offer, parameters: { fixtureId: entry.fixtureId, path: "/", method: "GET" } }]);
    // Decoded once: the model never writes input pins in menu mode, so the raw string adds nothing.
    expect(data.observations).toEqual([{ evidenceId: "ev-a", observation: acquisition }]);
    expect(systemOf(menuRequest([root], { completionVerified: true }))).toContain("Allowed choice IDs: offer-0, done, review");
  });

  test("gives the exact Python contract only when a script choice is offered", () => {
    expect(systemOf(menuRequest([root]))).not.toContain("json.load(sys.stdin)");
    const authoring = systemOf(menuRequest([create], { python: pythonSurface(), capabilities: ["script.create"] }));
    expect(authoring).toContain("import json, sys");
    // The program travels inside a JSON string: an inner double quote would end it, so the example uses single quotes only.
    expect(authoring).toContain("response['headers']");
    expect(authoring).toContain("single quotes");
    expect(authoring).not.toContain('entry["rawContent"]');
    expect(authoring).toContain("Each entry has evidenceId, contentHash and rawContent");
    const saved = pythonSurface([{ scriptId: "response-analysis", revision: 1, digest: sha256Digest(firstSource), runs: 0, inputs: [pin] }]);
    const running = systemOf(menuRequest([run], { python: saved, capabilities: ["python.run"] }));
    expect(running).toContain("A saved program that has not run yet");
    // The nudge sits after the action list, where a small model reads it last.
    expect(running.indexOf("A saved program that has not run yet")).toBeGreaterThan(running.indexOf("Allowed choice IDs"));
    expect(running).not.toContain("import json, sys");
  });

  test("accepts only a listed choice, requires source only for script authoring and ignores a stray source", () => {
    const req = menuRequest([root]);
    const picked = reply(req, R("offer-0"));
    expect(picked.ok && picked.output.assessmentIntent).toBe("continue");
    expect(picked.ok && picked.output.capabilityProposals).toEqual([expect.objectContaining({ capabilityId: "web.inspect", parameters: fetchParameters })]);
    expect(reply(menuRequest([root], { completionVerified: true }), R("done")).ok).toBe(true);
    const reviewed = reply(req, R("review", "", "The root lacks strict-transport-security; operator judgment is required."));
    expect(reviewed.ok && reviewed.output.assessmentIntent).toBe("seek-review");
    expect(reviewed.ok && reviewed.output.capabilityProposals).toEqual([]);
    expect(reply(req, R("done"))).toEqual({ ok: false, reason: "Assessment choice was not offered." });
    expect(reply(req, R("offer-9"))).toEqual({ ok: false, reason: "Assessment choice was not offered." });
    // A small model fills source while selecting a web action; the program is never used there, so it is dropped.
    expect(reply(req, R("offer-0", "print(1)"))).toEqual({ ok: true, output: expect.objectContaining({ capabilityProposals: [expect.objectContaining({ capabilityId: "web.inspect", parameters: fetchParameters })] }) });
    expect(reply(menuRequest([create], { python: pythonSurface(), capabilities: ["script.create"] }), R("create", "", "No program")))
      .toEqual({ ok: false, reason: "Source is required for script authoring choices." });
  });

  test("review is not offered while a required analysis has not run", () => {
    const request = menuRequest([root], { reviewOffered: false, requiredAnalysis: true });
    const schema = assessmentMenuSchema(request) as { properties: { choice: { enum: string[] } } };
    expect(schema.properties.choice.enum).not.toContain("review");
    expect(schema.properties.choice.enum).toContain("offer-0");
    expect(reply(request, R("review", "", "x"))).toEqual({ ok: false, reason: "Assessment choice was not offered." });
    // The pending analysis is named from the survey's state, not from the review flag: a started survey never offers review at all (ADR 0091).
    expect(systemOf(request)).toContain("The operator requires one isolated Python analysis before this survey can finish.");
    expect(systemOf(menuRequest([root], { reviewOffered: false, requiredAnalysis: true, analysisSatisfied: true }))).not.toContain("The operator requires one isolated Python analysis");
    expect(systemOf(menuRequest([root]))).toContain("review");
  });

  test("lets the model express only a listed choice", () => {
    const shape = (req: HalDomainReasoningRequest) => assessmentMenuSchema(req).properties as { choice: unknown; source: unknown };
    expect(shape(menuRequest([])).choice).toEqual({ type: "string", enum: ["review"] });
    expect(shape(menuRequest([root], { completionVerified: true })).choice).toEqual({ type: "string", enum: ["offer-0", "done", "review"] });
    expect(shape(menuRequest([root])).source).toEqual({ const: "" });
    expect(shape(menuRequest([create], { python: pythonSurface(), capabilities: ["script.create"] })).source).toEqual({ type: "string" });
  });

  test("refuses a repair that repeats an attempted program", () => {
    const python = pythonSurface([{ scriptId: "response-analysis", revision: 1, digest: sha256Digest(firstSource), runs: 1, inputs: [pin] }], [sha256Digest(firstSource)]);
    const req = menuRequest([repair], { python, capabilities: ["script.revise"] });
    expect(reply(req, JSON.stringify({ choice: "repair-1", source: firstSource, reason: "Try again" })))
      .toEqual({ ok: false, reason: "The proposed source has already been attempted with these inputs. Supply a changed program." });
    expect(reply(req, JSON.stringify({ choice: "repair-1", source: `${firstSource}# changed\n`, reason: "Count the observed rows" })).ok).toBe(true);
  });

  test("strips a Markdown fence from an authored program", () => {
    const program = "import json, sys\nprint(json.dumps({'rows': len(json.load(sys.stdin))}))";
    const req = menuRequest([create], { python: pythonSurface(), capabilities: ["script.create"] });
    for (const fenced of ["```python\n" + program + "\n```", "```\n" + program + "\n``````", "  ```python\n" + program + "\n```  "]) {
      const parsed = reply(req, JSON.stringify({ choice: "create", source: fenced, reason: "Count the observed rows" }));
      expect(parsed.ok && parsed.output.capabilityProposals[0]?.parameters.source).toBe(program);
    }
    expect(reply(req, JSON.stringify({ choice: "create", source: program, reason: "Count the observed rows" })).ok).toBe(true);
  });

  test("delivers the selected method material next to the observations, without provenance digests", () => {
    const reference = { referenceId: "ref-1", extensionId: "methods", extensionType: "knowledge-pack" as const, extensionVersion: "1.0.0", title: "API authorization checks",
      sourceId: "api-auth", sourceRevision: null, licence: "CC-BY-4.0", contentHash: sha256Digest("method"), content: "METHOD TEXT", limitations: ["Laboratory provenance only"] };
    const messages = buildAssessmentMenuMessages({ ...menuRequest([root]), knowledgeReferences: [reference] });
    const data = JSON.parse(/^FIELD_WEB_MENU_[0-9a-f]{64}_BEGIN\n([\s\S]*)\nFIELD_WEB_MENU_[0-9a-f]{64}_END$/.exec(messages[1]!.content)![1]!) as Record<string, unknown>;
    expect(data.knowledgeReferences).toEqual([{ referenceId: "ref-1", title: "API authorization checks", content: "METHOD TEXT", limitations: ["Laboratory provenance only"] }]);
    expect(messages[0]!.content).toContain("reviewed method material");
  });

  test("shows a request's method, body and advisory marker, and explains how to fill it", () => {
    const pins = { fixtureId: entry.fixtureId, contentHash: entry.contentHash };
    const form: HalAssessmentChoice = { id: "offer-1", capabilityId: "web.fetch", parameters: { ...pins, path: "/login", method: "POST", contentType: "application/x-www-form-urlencoded", body: "user=&password=" } };
    const hidden: HalAssessmentChoice = { id: "offer-2", capabilityId: "web.fetch", parameters: { ...pins, path: "/private", method: "GET" } };
    const req = menuRequest([root, form, hidden], { offers: [offer,
      { ...form, reason: "Form on / (POST, 2 fields): submit its fields empty.", robots: "allowed" },
      { ...hidden, reason: "In-scope link found on /.", robots: "disallowed" }] });
    const system = systemOf(req);
    expect(system).toContain('"choice":"offer-1","action":"web.fetch","target":"/login"');
    expect(system).toContain('"method":"POST"');
    expect(system).toContain('"body":"user=&password="');
    expect(system).toContain('"robots":"disallowed"');
    expect(system).toContain("advisory");
    expect(system).toContain('"fields"');
    expect(system).toContain('"headers"');
    // The model never writes a scope entry's content hash.
    expect(system).not.toContain(entry.contentHash);
    const plain = systemOf(menuRequest([root], { offers: [offer] }));
    expect(plain).not.toContain('"method":');
    expect(plain).not.toContain('"fields"');
  });

  test("a field request reply fills a form's own fields, replaces a non-form body or adds admitted headers; anything else is refused", () => {
    const pins = { fixtureId: entry.fixtureId, contentHash: entry.contentHash };
    const form = { ...pins, path: "/login", method: "POST", contentType: "application/x-www-form-urlencoded", body: "user=&password=" };
    const json = { ...pins, path: "/api/login", method: "POST", contentType: "application/json", body: "{}" };
    const plain = { ...pins, path: "/", method: "GET" };
    const outcome = (replyText: unknown, parameters: unknown[]) => {
      const choices = parameters.map((value, index) => ({ id: `offer-${index}`, capabilityId: "web.fetch", parameters: value }));
      const parsed = reply(menuRequest(choices as HalAssessmentChoice[], { offers: choices }), JSON.stringify(replyText));
      return parsed.ok ? parsed.output.capabilityProposals.map(proposal => proposal.parameters) : `refused: ${parsed.reason}`;
    };
    const base = { choice: "offer-0", source: "", reason: "Try the request" };
    expect(outcome({ ...base, fields: { user: "admin", password: "" } }, [form])).toEqual([{ ...form, body: "user=admin&password=" }]);
    expect(outcome({ ...base, fields: { user: "a b" } }, [form])).toEqual([{ ...form, body: "user=a%20b&password=" }]);
    expect(outcome({ ...base, body: '{"user":"admin"}' }, [json])).toEqual([{ ...json, body: '{"user":"admin"}' }]);
    expect(outcome({ ...base, headers: { "x-test": "1" } }, [json])).toEqual([{ ...json, headers: [{ name: "x-test", value: "1" }] }]);
    // Header names reach the request in lowercase.
    expect(outcome({ ...base, headers: { "X-Test": "1", "accept": "text/plain" } }, [json])).toEqual([{ ...json, headers: [{ name: "accept", value: "text/plain" }, { name: "x-test", value: "1" }] }]);
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`x-${index}`, "1"]));
    for (const [replyText, parameters] of [
      [{ ...base, fields: { email: "x" } }, [form]],
      [{ ...base, fields: { user: "admin" }, headers: { cookie: "sid=1" } }, [form]],
      [{ ...base, body: "user=admin&password=" }, [form]],
      [{ ...base, fields: { user: "admin" } }, [json]],
      [{ ...base, headers: { "x-test": "1" } }, [plain]],
      [{ ...base, headers: nine }, [json]],
      [{ ...base, headers: [{ name: "x-test", value: "1" }] }, [json]],
    ] as const) expect(outcome(replyText, [...parameters])).toMatch(/^refused: /);
  });
  const REPORT = { summary: "The origin serves a login form.", findings: [{ title: "Login form", severity: "low", evidence: "GET /login answered 200" }], next: ["Read /robots.txt"] };

  test("takes the mission report a survey reply carries, asks for it in the schema, and drops a malformed one without losing the action", () => {
    const req = menuRequest([root]);
    // The schema of a survey menu names the report; a laboratory menu never does.
    expect(JSON.stringify(assessmentMenuSchema(req))).toContain('"report"');
    // A laboratory menu keeps its reply keys: no report is asked of it.
    const laboratoryMenu = laboratory({ assessmentStep: { step: 1, phaseId: "surface", state: labState, menu: { choices: [], completionVerified: false, reviewOffered: true } } });
    expect(JSON.stringify(assessmentMenuSchema(laboratoryMenu))).not.toContain('"report"');
    const taken = reply(req, JSON.stringify({ choice: root.id, source: "", reason: "Observe the root.", report: REPORT }));
    if (!taken.ok || taken.output.assessmentReport === undefined) throw new Error("The report was not taken.");
    expect(taken.output.assessmentReport).toEqual(REPORT);
    expect(taken.output.capabilityProposals).toHaveLength(1);
    // A reply without a report still acts: the step is not lost to a missing account.
    const plain = reply(req, R(root.id));
    if (!plain.ok || "assessmentReport" in plain.output) throw new Error("A report was invented.");
    expect(plain.output.capabilityProposals).toHaveLength(1);
    expect(plain.output.notes.some(note => note.startsWith("Mission report ignored"))).toBe(false);
    // A report that breaks the contract is dropped: the action stands and a note says why.
    for (const report of [{ summary: "x", findings: [] }, { ...REPORT, findings: [{ title: "A", severity: "urgent", evidence: "none" }] }, { ...REPORT, extra: 1 }, "none"]) {
      const dropped = reply(req, JSON.stringify({ choice: root.id, source: "", reason: "Observe the root.", report }));
      if (!dropped.ok || "assessmentReport" in dropped.output) throw new Error("A malformed report was taken.");
      expect(dropped.output.capabilityProposals).toHaveLength(1);
      expect(dropped.output.notes.filter(note => note.startsWith("Mission report ignored: ")).length).toBe(1);
    }
  });
  test("takes the shell line of the command choice as the action and refuses an empty line", () => {
    const line = "curl -s -o /dev/null -w '%{http_code}' http://target.example/";
    const command: HalAssessmentChoice = { id: "command", capabilityId: "shell.run", parameters: { command: "", environmentDigest: worker } };
    const req = menuRequest([root, command], { python: pythonSurface(), capabilities: ["web.inspect", "shell.run"] });
    const taken = reply(req, JSON.stringify({ choice: "command", source: line, reason: "See how the origin answers from inside the worker." }));
    expect(taken.ok).toBe(true);
    if (taken.ok) expect(taken.output.capabilityProposals[0]).toMatchObject({ capabilityId: "shell.run", parameters: { command: line, environmentDigest: worker } });
    expect(reply(req, R("command"))).toEqual({ ok: false, reason: "The command choice needs its shell line in source." });
    // The schema asks for the line, the request accepts the choice and the prompt explains it.
    expect(JSON.stringify(assessmentMenuSchema(req))).toContain("\"source\"");
    expect(validateAssessmentStepRequest(req)).toBeNull();
    expect(systemOf(req)).toContain("worker shell");
    expect(validateAssessmentStepRequest(menuRequest([{ ...command, parameters: { command: "preset", environmentDigest: worker } }], { python: pythonSurface(), capabilities: ["web.inspect", "shell.run"] })))
      .toBe("The offered command choice carries no line of its own.");
  });
});

describe("HAL free-form field requests", () => {
  const originPins = { fixtureId: entry.fixtureId, contentHash: entry.contentHash };
  const standing: HalAssessmentChoice = { id: "request-0", capabilityId: "web.fetch", parameters: { ...originPins, path: "/", method: "GET" } };
  const root: HalAssessmentChoice = { id: "offer-0", capabilityId: "web.inspect", parameters: fetchParameters };
  const req = (choices: readonly HalAssessmentChoice[] = [standing]) => request({ allowedCapabilities: ["web.fetch", "web.inspect"], assessmentStep: { step: 1, phaseId: "surface",
    state: JSON.stringify({ mode: "field-web", scope: { origins: ["https://target.example"], excludePaths: [], respectRobots: true, depth: "full" }, scopeEntries: entries,
      offers: [], fetched: [], actions: [], observations: [], previousSteps: [], verified: false }),
    menu: { choices, completionVerified: false, reviewOffered: false } } });
  const report = { summary: "Nothing established yet.", findings: [], next: [] };
  const text = (request_: unknown, choice = "request-0") => JSON.stringify({ choice, source: "", reason: "The API answers.", report, ...(request_ === undefined ? {} : { request: request_ }) });
  const output = (parameters: Record<string, unknown>): HalUntrustedOutput => ({ syntheticMock: false, message: "m", draftClaim: null, expansionRequests: [], notes: [], assessmentIntent: "continue", assessmentRationale: "r",
    capabilityProposals: [{ proposalId: "p1", missionId: "m", runId: "r", capabilityId: "web.fetch", rationale: "r", parameters }] });

  test("a standing request choice takes the path, method, body and headers the model names and pins them to its own origin", () => {
    const base = req();
    expect(validateAssessmentStepRequest(base)).toBeNull();
    expect(JSON.stringify(assessmentMenuSchema(base))).toContain('"request"');
    // The request property belongs to the reply of a request choice; a menu without one does not declare it.
    expect(JSON.stringify(assessmentMenuSchema(req([root])))).not.toContain('"request"');
    const taken = parseAssessmentMenuResponse(text({ path: "/api/users?id=1", method: "POST", body: "{\"id\":1}", contentType: "application/json", headers: { "x-test": "1" } }), base);
    if (!taken.ok) throw new Error(taken.reason);
    expect(taken.output.capabilityProposals[0]).toMatchObject({ capabilityId: "web.fetch", parameters: { ...originPins, path: "/api/users?id=1", method: "POST", body: "{\"id\":1}", contentType: "application/json" } });
    expect((taken.output.capabilityProposals[0]!.parameters as { headers: { name: string; value: string }[] }).headers).toEqual([{ name: "x-test", value: "1" }]);
    expect(validateAssessmentStepOutput(taken.output, base)).toBeNull();
    // A plain GET needs nothing but a path.
    const plain = parseAssessmentMenuResponse(text({ path: "/health", method: "GET" }), base);
    if (!plain.ok) throw new Error(plain.reason);
    expect(plain.output.capabilityProposals[0]!.parameters).toEqual({ ...originPins, path: "/health", method: "GET" });
    // The prompt names the choice's origin and how to answer it.
    const system = buildAssessmentMenuMessages(base)[0]!.content;
    expect(system).toContain('"target":"https://target.example (any path)"');
    expect(system).toContain("A request-N choice sends any request you name to that choice's origin");
  });

  test("refuses a request that is missing, malformed, credential-bearing, bound to another origin or sent from another choice", () => {
    const base = req([standing, root]);
    const reason = (value: unknown) => { const parsed = parseAssessmentMenuResponse(typeof value === "string" ? value : text(value), base); return parsed.ok ? "accepted" : parsed.reason; };
    expect(reason(undefined)).toBe("The request choice needs its request object: path and method, with an optional body, contentType and headers.");
    expect(reason({ method: "GET" })).toBe("request names a path and a method, with an optional body, contentType and headers.");
    expect(reason({ path: "/a", method: "GET", fixtureId: "scope-1" })).toBe("request names a path and a method, with an optional body, contentType and headers.");
    expect(reason({ path: "/a", method: "get" })).toBe("Free-form request refused: Field web actions name an uppercase HTTP method token.");
    expect(reason({ path: "/a", method: "POST", body: "x" })).toBe("Free-form request refused: A field web request body and its content type come together.");
    expect(reason({ path: "/a", method: "POST", body: "x", contentType: "application/json", headers: { cookie: "session=1" } })).toBe("Free-form request refused: Invalid field web request header.");
    expect(reason({ path: "/a", method: "GET", headers: { "x-a": "1", "x-b": "2", "x-c": "3", "x-d": "4", "x-e": "5", "x-f": "6", "x-g": "7", "x-h": "8", "x-i": "9" } })).toBe("headers must be an object of at most eight request headers.");
    // The key belongs to the request choice alone.
    expect(parseAssessmentMenuResponse(text({ path: "/a", method: "GET" }, "offer-0"), base)).toEqual({ ok: false, reason: "request applies only to a request choice." });
    // The runtime admits the named request only with the choice's own origin pins and valid parameters.
    expect(validateAssessmentStepOutput(output({ ...originPins, path: "/api/users?id=1", method: "GET" }), base)).toBeNull();
    // A pin that names an origin this request does not carry is refused by the contract parse.
    expect(validateAssessmentStepOutput(output({ ...originPins, fixtureId: "scope-1", path: "/api/users", method: "GET" }), base)).not.toBeNull();
    expect(validateAssessmentStepOutput(output({ ...originPins, path: "/api/users", method: "get" }), base)).not.toBeNull();
  });
});
