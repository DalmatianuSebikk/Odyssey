import { createFieldWebAcquirer, type FieldWebAcquirerFactory, type FieldWebTransport } from "../../src/execution/field-web-executor.ts";
import type { FieldWebOriginalStore } from "../../src/execution/field-web-originals.ts";
import { HalRuntime } from "../../src/hal/index.ts";
import type { HalAssessmentChoice, HalDomainReasoningRequest, HalModelRequest, HalUntrustedOutput } from "../../src/hal/types.ts";

export const FIELD_PAGE = '<html><head><title>Target</title></head><body><p>Welcome to the target</p></body></html>';
export const FIELD_TLS = { version: "TLSv1.3", cipher: "TLS_AES_128_GCM_SHA256", authorized: true, authorizationError: null, subject: "CN=target.example",
  issuer: "CN=Public CA", validFrom: "Dec 20 22:27:46 2026 GMT", validTo: "Jun 20 22:27:46 2026 GMT", daysRemaining: 180, subjectAltNames: ["DNS:target.example"] };

export type FieldScript = (request: HalDomainReasoningRequest, contentHash: string) => HalUntrustedOutput;

/** A model that answers each step from a fixed script and records every request it saw. */
export function scriptedFieldModel(scripts: readonly FieldScript[], seen: HalDomainReasoningRequest[]) {
  let index = 0;
  const identity = { adapterId: "hal-a", providerKind: "mock" as const, modelIdentity: "scripted", syntheticMock: true };
  const hal = new HalRuntime({ identity, async invoke(request) {
    if (request.mode !== "domain-reasoning") throw new Error("Expected an assessment step request.");
    seen.push(request);
    const script = scripts[index++];
    if (!script) throw new Error("No scripted step " + index + ".");
    const state = JSON.parse(request.assessmentStep!.state) as { scopeEntries: { fixtureId: string; contentHash: string }[] };
    return { ok: true as const, adapterIdentity: identity, output: script(request, state.scopeEntries[0]!.contentHash), providerUsage: null };
  } });
  return { hal, identity };
}

/** A runtime whose replies skip HAL output validation, so the host's own gates are exercised on their own. */
export function unvalidatedFieldModel(scripts: readonly FieldScript[], seen: HalDomainReasoningRequest[]): HalRuntime {
  let index = 0;
  const identity = { adapterId: "hal-a", providerKind: "mock" as const, modelIdentity: "scripted", syntheticMock: true };
  return { identity, async execute(request: HalModelRequest) {
    if (request.mode !== "domain-reasoning") throw new Error("Expected an assessment step request.");
    seen.push(request);
    const script = scripts[index++];
    if (!script) throw new Error("No scripted step " + index + ".");
    const state = JSON.parse(request.assessmentStep!.state) as { scopeEntries: { contentHash: string }[] };
    return { ok: true as const, adapterIdentity: identity, output: script(request, state.scopeEntries[0]!.contentHash), providerUsage: null, telemetry: null };
  } } as unknown as HalRuntime;
}

export const fieldBase = () => ({ syntheticMock: true, message: "Next bounded step.", draftClaim: null, expansionRequests: [] as never[], notes: [] as string[] });
export const fieldRequestAction = (capabilityId: "web.fetch" | "web.inspect", path: string, method: "GET" | "HEAD" = "GET"): FieldScript =>
  (request, contentHash) => ({ ...fieldBase(), assessmentIntent: "continue", assessmentRationale: "Survey the approved surface.",
    capabilityProposals: [{ proposalId: "proposal-" + String(request.assessmentStep!.step), capabilityId, missionId: request.missionId, runId: request.runId,
      rationale: "Survey the approved surface.", parameters: { fixtureId: "scope-0", contentHash, path, method } }] });
export interface FieldMenu { readonly choices: readonly HalAssessmentChoice[]; readonly completionVerified: boolean }

/** A valid isolated analysis: reads every committed observation and prints one JSON object. */
export const FIELD_SCRIPT_SOURCE = 'import json, sys\nentries = json.load(sys.stdin)\nprint(json.dumps({"rows": len(entries)}))\n';

/** The listed offer that requests exactly this path; a standing request choice (ADR 0095) is never taken by a script. */
export const fieldChoiceFor = (path: string) => (menu: FieldMenu): HalAssessmentChoice => {
  const choice = menu.choices.find(item => !item.id.startsWith("request-") && item.parameters.path === path);
  if (!choice) throw new Error("No offered choice requests " + path + ".");
  return choice;
};
export const fieldChoice = (id: string) => (menu: FieldMenu): HalAssessmentChoice => {
  const choice = menu.choices.find(item => item.id === id);
  if (!choice) throw new Error("No offered choice " + id + ".");
  return choice;
};

/** A model that selects one offered menu entry, "done" or "review", with the exact offered parameters. */
export const fieldMenuChoice = (
  pick: (menu: FieldMenu) => HalAssessmentChoice | "done" | "review",
  options: { reason?: string; source?: string } = {},
): FieldScript =>
  request => {
    const step = request.assessmentStep!;
    if (!step.menu) throw new Error("Expected a field step menu.");
    const picked = pick(step.menu);
    const reason = options.reason ?? "Survey the approved surface.";
    if (picked === "done" || picked === "review")
      return { ...fieldBase(), assessmentIntent: picked === "done" ? "done" : "seek-review", assessmentRationale: reason, capabilityProposals: [] };
    const authoring = picked.capabilityId === "script.create" || picked.capabilityId === "script.revise";
    return { ...fieldBase(), assessmentIntent: "continue", assessmentRationale: reason,
      capabilityProposals: [{ proposalId: "proposal-" + String(step.step), capabilityId: picked.capabilityId, missionId: request.missionId, runId: request.runId,
        rationale: reason, parameters: authoring ? { ...picked.parameters, purpose: reason, source: options.source ?? FIELD_SCRIPT_SOURCE } : { ...picked.parameters } }] };
  };

export const fieldDone: FieldScript = () => ({ ...fieldBase(), assessmentIntent: "done", assessmentRationale: "The offered surface is covered.", capabilityProposals: [] });
/** A model that runs one shell line inside the survey's worker through the standing command choice (ADR 0093). */
export const fieldCommand = (command: string, reason = "Run a tool inside the worker against the origin."): FieldScript =>
  request => {
    const choice = fieldChoice("command")(request.assessmentStep!.menu as FieldMenu);
    return { ...fieldBase(), assessmentIntent: "continue", assessmentRationale: reason,
      capabilityProposals: [{ proposalId: "proposal-" + String(request.assessmentStep!.step), capabilityId: "shell.run", missionId: request.missionId, runId: request.runId,
        rationale: reason, parameters: { ...choice.parameters, command } }] };
  };
export const fieldSeekReview = (rationale: string): FieldScript => () => ({ ...fieldBase(), assessmentIntent: "seek-review", assessmentRationale: rationale, capabilityProposals: [] });

export const FIELD_FORM_PAGE = '<html><head><title>Target</title></head><body><p>Welcome to the target</p><a href="/about">About</a><a href="/private/page">Private</a>'
  + '<form method="POST" action="/login"><input name="user"><input name="password"></form></body></html>';

/** Serves one HTML page per path; a path ending in /.env answers with a secret. Records every URL requested and every request sent. */
export function fakeFieldWebTransport(robotsText?: string, html: string = FIELD_PAGE) {
  const fetches: string[] = [];
  const requests: { url: string; method: string; headers: Record<string, string>; body: string | null }[] = [];
  const transport: FieldWebTransport = {
    fetchImpl: (async (input: string | URL | { url: string }, init: RequestInit = {}) => {
      const url = String(input);
      fetches.push(url);
      const sent: Record<string, string> = {};
      const given = init.headers;
      if (given instanceof Headers) given.forEach((value, name) => { sent[name] = value; });
      else if (Array.isArray(given)) { for (const [name, value] of given) sent[name] = value; }
      else if (given) Object.assign(sent, given);
      requests.push({ url, method: init.method ?? "GET", headers: sent, body: init.body === undefined || init.body === null ? null : String(init.body) });
      if (robotsText !== undefined && url.endsWith("/robots.txt")) return new Response(robotsText, { status: 200, headers: { "content-type": "text/plain" } });
      if (url.endsWith("/.env")) return new Response("AWS_SECRET_ACCESS_KEY=abcdefghij1234567890", { status: 200, headers: { "content-type": "text/plain" } });
      return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "strict-transport-security": "max-age=31536000" } });
    }) as typeof fetch,
    tlsHandshake: async () => FIELD_TLS,
    resolveHost: async () => ["93.184.216.34"],
  };
  return { transport, fetches, requests };
}

/** The real acquirer over an injected transport: every rule except the socket is exercised. */
export function fieldFactory(transport: FieldWebTransport): FieldWebAcquirerFactory {
  return (scope, gate) => createFieldWebAcquirer(scope, gate, transport);
}

export function recordingOriginalStore() {
  const originals: { missionId: string; digest: string }[] = [];
  const store: FieldWebOriginalStore = async (missionId, original) => { originals.push({ missionId, digest: original.digest }); return { path: null }; };
  return { store, originals };
}
