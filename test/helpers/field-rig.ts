import { createFieldWebAcquirer, type FieldWebAcquirerFactory, type FieldWebTransport } from "../../src/execution/field-web-executor.ts";
import type { FieldWebOriginalStore } from "../../src/execution/field-web-originals.ts";
import { HalRuntime } from "../../src/hal/index.ts";
import type { HalDomainReasoningRequest, HalUntrustedOutput } from "../../src/hal/types.ts";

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

export const fieldBase = () => ({ syntheticMock: true, message: "Next bounded step.", draftClaim: null, expansionRequests: [] as never[], notes: [] as string[] });
export const fieldRequestAction = (capabilityId: "web.fetch" | "web.inspect", path: string, method: "GET" | "HEAD" = "GET"): FieldScript =>
  (request, contentHash) => ({ ...fieldBase(), assessmentIntent: "continue", assessmentRationale: "Survey the approved surface.",
    capabilityProposals: [{ proposalId: "proposal-" + String(request.assessmentStep!.step), capabilityId, missionId: request.missionId, runId: request.runId,
      rationale: "Survey the approved surface.", parameters: { fixtureId: "scope-0", contentHash, path, method } }] });
export const fieldDone: FieldScript = () => ({ ...fieldBase(), assessmentIntent: "done", assessmentRationale: "The offered surface is covered.", capabilityProposals: [] });
export const fieldSeekReview = (rationale: string): FieldScript => () => ({ ...fieldBase(), assessmentIntent: "seek-review", assessmentRationale: rationale, capabilityProposals: [] });

/** Serves one HTML page per path; a path ending in /.env answers with a secret. Records every URL requested. */
export function fakeFieldWebTransport(robotsText?: string) {
  const fetches: string[] = [];
  const transport: FieldWebTransport = {
    fetchImpl: (async (input: string | URL | { url: string }) => {
      const url = String(input);
      fetches.push(url);
      if (robotsText !== undefined && url.endsWith("/robots.txt")) return new Response(robotsText, { status: 200, headers: { "content-type": "text/plain" } });
      if (url.endsWith("/.env")) return new Response("AWS_SECRET_ACCESS_KEY=abcdefghij1234567890", { status: 200, headers: { "content-type": "text/plain" } });
      return new Response(FIELD_PAGE, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "strict-transport-security": "max-age=31536000" } });
    }) as typeof fetch,
    tlsHandshake: async () => FIELD_TLS,
    resolveHost: async () => ["93.184.216.34"],
  };
  return { transport, fetches };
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
