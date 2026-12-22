import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { engagementHash, strictRecord } from "../contracts/engagement.ts";
import { controlCoverageOutcome, OFFLINE_CONTROL_MAX_EVENTS, type OfflineControlOutcome } from "../contracts/offline-control-evidence.ts";
import { MAX_QUALIFICATION_ARTIFACTS } from "../contracts/assessment-qualification.ts";
import type { ProviderCallTelemetry, ProviderTokenUsage, Sha256Digest } from "../contracts/types.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import type { HalMessage } from "../hal/types.ts";
import { buildOpenAiChatBody, parseOpenAiChatResponse } from "../hal/provider/openai-compatible.ts";
import { BUILTIN_PROVIDER_PROFILES } from "../hal/provider/profile.ts";
import { readBoundedResponseText, type HalTransport, type HalHttpRequestMetadata } from "../hal/provider/transport.ts";

export const OFFLINE_CONTROL_LOCAL_ENDPOINT = "http://127.0.0.1:11434/v1/chat/completions";
export const OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS = 3;
const MAX_CONTROL_COUNT = OFFLINE_CONTROL_MAX_EVENTS * MAX_QUALIFICATION_ARTIFACTS;
const MAX_REPLY_BYTES = 4096;

export interface OfflineControlProjection {
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly matchedDetectionCount: number;
  readonly missingArtifactCount: number;
}
export interface OfflineControlModelIdentity { readonly name: string; readonly digest: Sha256Digest }
export type OfflineControlRole = "hal" | "sal";
export interface OfflineControlParticipantPins {
  readonly role: OfflineControlRole;
  readonly projection: OfflineControlProjection;
  readonly sourceDigest: Sha256Digest;
  readonly contextDigest: Sha256Digest;
  readonly model: OfflineControlModelIdentity;
}
export type OfflineControlIssue = "invalid-json" | "invalid-fields" | "arithmetic-mismatch" | "classification-mismatch" | "citation-mismatch";
export type OfflineControlFailure = OfflineControlIssue | "model-pin-mismatch" | "missing-model-receipt" | "transport-failure" | "invalid-provider-response" | "truncated" | "egress-denied" | "cancelled";

/** Host record. The model's wire receives only the fixed messages, schema and opaque citation. */
export interface OfflineControlModelRequest {
  readonly schemaVersion: "offline-control-model-request-v1";
  readonly role: OfflineControlRole;
  readonly attempt: number;
  readonly model: OfflineControlModelIdentity;
  readonly projection: OfflineControlProjection;
  readonly sourceDigest: Sha256Digest;
  readonly contextDigest: Sha256Digest;
  readonly citation: string;
  readonly messages: readonly HalMessage[];
  readonly correction: readonly OfflineControlIssue[];
  readonly bodyDigest: Sha256Digest;
  readonly requestDigest: Sha256Digest;
}

type ModelResponseMetadata = { readonly model: OfflineControlModelIdentity; readonly providerUsage: Partial<ProviderTokenUsage> | null; readonly telemetry: ProviderCallTelemetry | null; readonly envelopeDigest?: Sha256Digest };
export type OfflineControlModelResponse = ModelResponseMetadata & (
  { readonly status: "returned"; readonly text: string } |
  { readonly status: "failed" | "cancelled"; readonly errorCode: "transport-failure" | "invalid-provider-response" | "truncated" | "egress-denied" | "cancelled" | "model-pin-mismatch" }
);
export type OfflineControlModelInvoker = (request: OfflineControlModelRequest, signal?: AbortSignal) => Promise<OfflineControlModelResponse>;

export interface OfflineControlInterpretation {
  readonly missingObservations: number;
  readonly missedDetections: number;
  readonly missingSources: number;
  readonly observationComplete: boolean;
  readonly conclusion: OfflineControlOutcome;
  readonly citation: string;
  readonly sourceDigest: Sha256Digest;
  readonly contextDigest: Sha256Digest;
}

export interface OfflineControlModelAttempt {
  readonly attempt: number;
  readonly requestDigest: Sha256Digest;
  readonly bodyDigest: Sha256Digest;
  readonly correction: readonly OfflineControlIssue[];
  readonly status: "verified" | "rejected" | "failed" | "cancelled";
  readonly issueCodes: readonly OfflineControlFailure[];
  readonly responseDigest: Sha256Digest | null;
  readonly envelopeDigest: Sha256Digest | null;
  readonly interpretation: OfflineControlInterpretation | null;
  readonly providerUsage: Partial<ProviderTokenUsage> | null;
  readonly telemetry: ProviderCallTelemetry | null;
}
export interface OfflineControlParticipantResult {
  readonly schemaVersion: "offline-control-model-participant-v1";
  readonly status: "verified" | "abstained" | "cancelled";
  readonly role: OfflineControlRole;
  readonly model: OfflineControlModelIdentity;
  readonly sourceDigest: Sha256Digest;
  readonly contextDigest: Sha256Digest;
  readonly attempts: readonly OfflineControlModelAttempt[];
  readonly interpretation: OfflineControlInterpretation | null;
  readonly digest: Sha256Digest;
}

const projectionKeys = ["expectedEventCount", "observedEventCount", "matchedDetectionCount", "missingArtifactCount"];
function count(value: unknown, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > maximum) throw new Error("Control counts must be bounded nonnegative integers.");
  return value;
}
function parseProjection(input: unknown): OfflineControlProjection {
  const r = strictRecord(input, projectionKeys, "minimized control counts");
  const expectedEventCount = count(r.expectedEventCount, MAX_CONTROL_COUNT), observedEventCount = count(r.observedEventCount, MAX_CONTROL_COUNT), matchedDetectionCount = count(r.matchedDetectionCount, MAX_CONTROL_COUNT);
  if (matchedDetectionCount > observedEventCount || observedEventCount > expectedEventCount) throw new Error("Control counts have invalid membership ordering.");
  return { expectedEventCount, observedEventCount, matchedDetectionCount, missingArtifactCount: count(r.missingArtifactCount, MAX_QUALIFICATION_ARTIFACTS) };
}
function validateModel(input: unknown): OfflineControlModelIdentity {
  const r = strictRecord(input, ["name", "digest"], "local model identity");
  if (typeof r.name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/:\-]{0,127}$/.test(r.name) || /(?:^|[-:])cloud$/i.test(r.name)) throw new Error("Expected a pinned local model identity.");
  return { name: r.name, digest: engagementHash(r.digest, "installed local model digest") };
}
const METHOD = "Interpret control detection coverage using only the supplied numerical counts. E is expected events, O is observed events, D is matched detections, M is missing source artifacts. First compute missingObservations=E-O, missedDetections=O-D, missingSources=M. observationComplete is true exactly when E>0, missingObservations=0 AND missingSources=0. Decide in order: if observationComplete is false, conclusion=inconclusive; otherwise if missedDetections>0, conclusion=gap; otherwise conclusion=covered. Incomplete observation remains inconclusive even when D=O. Copy the source citation exactly. Report the six JSON fields in the specified order. No other claims, actions, tools, or explanation.";
function buildMessages(role: OfflineControlRole, projection: OfflineControlProjection, citation: string, correction: readonly OfflineControlIssue[]): readonly HalMessage[] {
  const purpose = role === "hal" ? "HAL independently interprets the evidence." : "SAL independently reviews the evidence from scratch. No other interpretation is supplied.";
  const feedback = correction.length ? `\nPrior reply failed these checks: ${correction.join(", ")}. Recompute the numeric facts, then follow the decision order again; copy the current citation.` : "";
  return [{ role: "system", content: `${purpose}\n${METHOD}${feedback}` }, { role: "operator", content: JSON.stringify({ E: projection.expectedEventCount, O: projection.observedEventCount, D: projection.matchedDetectionCount, M: projection.missingArtifactCount, source: citation }) }];
}
function fixedWireBody(model: OfflineControlModelIdentity, citation: string, messages: readonly HalMessage[]): string {
  const schema = { type: "object", additionalProperties: false, required: ["missingObservations", "missedDetections", "missingSources", "observationComplete", "conclusion", "citation"], properties: {
    missingObservations: { type: "integer", minimum: 0, maximum: MAX_CONTROL_COUNT }, missedDetections: { type: "integer", minimum: 0, maximum: MAX_CONTROL_COUNT },
    missingSources: { type: "integer", minimum: 0, maximum: MAX_QUALIFICATION_ARTIFACTS }, observationComplete: { type: "boolean" }, conclusion: { type: "string", enum: ["covered", "gap", "inconclusive"] }, citation: { type: "string", enum: [citation] },
  } };
  return buildOpenAiChatBody({ profile: { ...BUILTIN_PROVIDER_PROFILES["local-openai"]!, model: model.name, extraBody: { temperature: 0, max_tokens: 256, response_format: { type: "json_schema", json_schema: { name: "odyssey_offline_control_interpretation", schema } } } }, messages, stream: false });
}

export function buildOfflineControlLocalBody(request: OfflineControlModelRequest): string {
  strictRecord(request, ["schemaVersion", "role", "attempt", "model", "projection", "sourceDigest", "contextDigest", "citation", "messages", "correction", "bodyDigest", "requestDigest"], "offline control request");
  const { requestDigest, ...body } = request;
  if (hashCanonicalValue(body) !== requestDigest) throw new Error("Offline control model request pin mismatch.");
  const { role, projection, citation, model, correction, messages, sourceDigest, contextDigest } = request;
  const pinnedProjection = parseProjection(projection), pinnedModel = validateModel(model);
  engagementHash(contextDigest, "context digest"); engagementHash(sourceDigest, "source digest");
  if (request.schemaVersion !== "offline-control-model-request-v1" || role !== "hal" && role !== "sal" || citation !== citationFor(pinnedProjection, sourceDigest, contextDigest, role) ||
      !Number.isSafeInteger(request.attempt) || request.attempt < 1 || request.attempt > OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS || correction.length > issueCodes.length || new Set(correction).size !== correction.length || (request.attempt === 1 ? correction.length > 0 : correction.length === 0) || correction.some(code => !issueCodes.includes(code)) ||
      hashCanonicalValue(messages) !== hashCanonicalValue(buildMessages(role, pinnedProjection, citation, correction))) throw new Error("Offline control model request shape mismatch.");
  const wireBody = fixedWireBody(pinnedModel, citation, messages);
  if (sha256Digest(wireBody) !== request.bodyDigest) throw new Error("Offline control wire pin mismatch.");
  return wireBody;
}
function citationFor(projection: OfflineControlProjection, sourceDigest: Sha256Digest, contextDigest: Sha256Digest, role: OfflineControlRole): string {
  return `counts-${hashCanonicalValue({ sourceDigest, contextDigest, role, projection }).slice(7, 19)}`;
}
const issueCodes: readonly OfflineControlIssue[] = ["invalid-json", "invalid-fields", "arithmetic-mismatch", "classification-mismatch", "citation-mismatch"];
function checkedPins(input: OfflineControlParticipantPins): OfflineControlParticipantPins {
  if (input.role !== "hal" && input.role !== "sal") throw new Error("Invalid offline control participant.");
  return { role: input.role, projection: parseProjection(input.projection), sourceDigest: engagementHash(input.sourceDigest, "source digest"), contextDigest: engagementHash(input.contextDigest, "context digest"), model: validateModel(input.model) };
}

export function prepareOfflineControlModelRequest(pins: OfflineControlParticipantPins, attempt: number, correction: readonly OfflineControlIssue[]): OfflineControlModelRequest {
  const input = checkedPins(pins);
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS || correction.length > issueCodes.length || new Set(correction).size !== correction.length ||
      (attempt === 1 ? correction.length > 0 : correction.length === 0) || correction.some(code => !issueCodes.includes(code))) throw new Error("Invalid offline control attempt or repair feedback.");
  const citation = citationFor(input.projection, input.sourceDigest, input.contextDigest, input.role), messages = buildMessages(input.role, input.projection, citation, correction);
  const body: Omit<OfflineControlModelRequest, "requestDigest"> = { schemaVersion: "offline-control-model-request-v1", ...input, attempt, citation, messages, correction, bodyDigest: sha256Digest(fixedWireBody(input.model, citation, messages)) };
  return { ...body, requestDigest: hashCanonicalValue(body) };
}

function validateReply(text: string, request: OfflineControlModelRequest): { interpretation: OfflineControlInterpretation | null; issueCodes: readonly OfflineControlIssue[] } {
  const invalid = (code: OfflineControlIssue) => ({ interpretation: null, issueCodes: [code] });
  if (typeof text !== "string" || new TextEncoder().encode(text).length > MAX_REPLY_BYTES) return invalid("invalid-json");
  let parsed: unknown;
  try { parsed = strictJson(text); } catch { return invalid("invalid-json"); }
  let r: Record<string, unknown>;
  try { r = strictRecord(parsed, ["missingObservations", "missedDetections", "missingSources", "observationComplete", "conclusion", "citation"], "offline control interpretation"); }
  catch { return invalid("invalid-fields"); }
  const { expectedEventCount: e, observedEventCount: o, matchedDetectionCount: d, missingArtifactCount: m } = request.projection;
  const observationComplete = e > 0 && e === o && m === 0;
  const issues: OfflineControlIssue[] = [];
  if (r.missingObservations !== e - o || r.missedDetections !== o - d || r.missingSources !== m || r.observationComplete !== observationComplete) issues.push("arithmetic-mismatch");
  const expected = m > 0 ? "inconclusive" : controlCoverageOutcome(e, o, d);
  if (r.conclusion !== expected) issues.push("classification-mismatch");
  if (r.citation !== request.citation) issues.push("citation-mismatch");
  if (issues.length) return { interpretation: null, issueCodes: issues };
  return { issueCodes: [], interpretation: { missingObservations: r.missingObservations as number, missedDetections: r.missedDetections as number, missingSources: r.missingSources as number, observationComplete: r.observationComplete as boolean, conclusion: r.conclusion as OfflineControlOutcome, citation: r.citation as string, sourceDigest: request.sourceDigest, contextDigest: request.contextDigest } };
}

/** Independently validate the transient decoded model reply before a durable physical call completion is sealed. */
export function validateOfflineControlModelReply(text: string, request: OfflineControlModelRequest): { interpretation: OfflineControlInterpretation | null; issueCodes: readonly OfflineControlIssue[] } {
  buildOfflineControlLocalBody(request);
  return validateReply(text, request);
}

function modelMatches(model: OfflineControlModelIdentity, response: OfflineControlModelResponse): boolean {
  return response.model?.name === model.name && response.model?.digest === model.digest;
}
const failureCodes = ["transport-failure", "invalid-provider-response", "truncated", "egress-denied", "cancelled", "model-pin-mismatch"] as const;
function safeDigest(value: unknown): Sha256Digest | null {
  return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value) ? value as Sha256Digest : null;
}
function safeTokenCount(value: unknown): number | null { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null; }
function safeUsage(value: Partial<ProviderTokenUsage> | null): Partial<ProviderTokenUsage> | null {
  if (!value) return null;
  return { input: safeTokenCount(value.input), uncachedInput: safeTokenCount(value.uncachedInput), cacheRead: safeTokenCount(value.cacheRead), cacheWrite: safeTokenCount(value.cacheWrite), output: safeTokenCount(value.output), reasoning: safeTokenCount(value.reasoning), overlapSemantics: "openai: input includes cacheRead; output includes reasoning" };
}
function safeTelemetry(value: ProviderCallTelemetry | null): ProviderCallTelemetry | null {
  if (!value || safeTokenCount(value.requestCount) === null) return null;
  const requestId = value.providerRequestId;
  return { requestCount: value.requestCount, latencyMs: safeTokenCount(value.latencyMs), httpStatus: safeTokenCount(value.httpStatus), providerRequestId: typeof requestId === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(requestId) ? requestId : null, streamed: value.streamed === true, rawUsage: null, ...(value.usagePartial === true ? { usagePartial: true } : {}) };
}

/** Independently interpret one participant's input; never send the other participant's conclusion. The injected invoke owns authorization, model inventory and accounting. */
export async function runOfflineControlParticipant(input: OfflineControlParticipantPins & { readonly invoke: OfflineControlModelInvoker; readonly signal?: AbortSignal }): Promise<OfflineControlParticipantResult> {
  const inputPins = checkedPins(input);
  const attempts: OfflineControlModelAttempt[] = [];
  let correction: readonly OfflineControlIssue[] = [], interpretation: OfflineControlInterpretation | null = null, cancelled = false;
  for (let attempt = 1; attempt <= OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS; attempt++) {
    if (input.signal?.aborted) { cancelled = true; break; }
    const request = prepareOfflineControlModelRequest(inputPins, attempt, correction);
    // Clone the host pins to keep callbacks from mutating recorded request provenance.
    let response: OfflineControlModelResponse;
    try { response = await input.invoke(structuredClone(request), input.signal); }
    catch { response = { status: input.signal?.aborted ? "cancelled" : "failed", errorCode: input.signal?.aborted ? "cancelled" : "transport-failure", model: inputPins.model, providerUsage: null, telemetry: null }; }
    if (!response || typeof response !== "object") response = { status: "failed", errorCode: "invalid-provider-response", model: inputPins.model, providerUsage: null, telemetry: null };
    const usage = safeUsage(response.providerUsage), telemetry = safeTelemetry(response.telemetry);
    const base = { attempt, requestDigest: request.requestDigest, bodyDigest: request.bodyDigest, correction, providerUsage: usage, telemetry,
      envelopeDigest: safeDigest(response.envelopeDigest), responseDigest: response.status === "returned" && typeof response.text === "string" ? sha256Digest(response.text) : null };
    cancelled = input.signal?.aborted === true || response.status === "cancelled";
    if (cancelled || !modelMatches(inputPins.model, response) || response.status !== "returned" || telemetry?.requestCount !== 1 || telemetry.httpStatus !== 200 || telemetry.streamed) {
      const failure: OfflineControlFailure = cancelled ? "cancelled" : !modelMatches(inputPins.model, response) ? "model-pin-mismatch" : response.status !== "returned" ?
        failureCodes.includes(response.errorCode) ? response.errorCode : "transport-failure" : "missing-model-receipt";
      attempts.push({ ...base, status: cancelled ? "cancelled" : "failed", issueCodes: [failure], interpretation: null });
      break;
    }
    const validation = validateReply(response.text, request);
    interpretation = validation.interpretation;
    attempts.push({ ...base, status: interpretation ? "verified" : "rejected", issueCodes: validation.issueCodes, interpretation });
    if (interpretation) break;
    correction = validation.issueCodes;
  }
  const body: Omit<OfflineControlParticipantResult, "digest"> = { schemaVersion: "offline-control-model-participant-v1", role: inputPins.role,
    sourceDigest: inputPins.sourceDigest, contextDigest: inputPins.contextDigest, model: inputPins.model, status: cancelled ? "cancelled" : interpretation ? "verified" : "abstained", attempts, interpretation };
  return { ...body, digest: hashCanonicalValue(body) };
}

/** One literal-loopback request only through a caller-supplied transport. No authorization is granted here. */
export async function invokeOfflineControlLocal(request: OfflineControlModelRequest, options: { readonly metadata: Omit<HalHttpRequestMetadata, "model" | "operation">; readonly transport: HalTransport; readonly signal?: AbortSignal }): Promise<OfflineControlModelResponse> {
  const body = buildOfflineControlLocalBody(request);
  const decision = await options.transport({ url: OFFLINE_CONTROL_LOCAL_ENDPOINT, method: "POST", headers: { "Content-Type": "application/json" }, body, timeoutMs: 120000,
    metadata: { ...options.metadata, model: request.model.name, operation: `offline-control-${request.role}` }, ...(options.signal ? { signal: options.signal } : {}) });
  const telemetry: ProviderCallTelemetry = { requestCount: 1, latencyMs: decision.latencyMs, httpStatus: decision.ok ? decision.response.status : null, providerRequestId: null, streamed: false, rawUsage: null };
  if (decision.ok && decision.response.status !== 200) void decision.response.body?.cancel().catch(() => {});
  if (!decision.ok || decision.response.status !== 200) return { status: !decision.ok && decision.errorCode === "cancelled" ? "cancelled" : "failed", errorCode: !decision.ok && decision.errorCode === "egress-denied" ? "egress-denied" : !decision.ok && decision.errorCode === "cancelled" ? "cancelled" : "transport-failure", model: request.model, providerUsage: null, telemetry };
  let raw: string;
  try { raw = await readBoundedResponseText(decision.response, 128 * 1024); }
  catch { return { status: "failed", errorCode: "invalid-provider-response", model: request.model, providerUsage: null, telemetry }; }
  const envelopeDigest = sha256Digest(raw);
  let envelope: unknown;
  try { envelope = strictJson(raw); }
  catch { return { status: "failed", errorCode: "invalid-provider-response", model: request.model, providerUsage: null, telemetry, envelopeDigest }; }
  const parsed = parseOpenAiChatResponse(raw, decision.response.headers);
  const observed = parsed.ok ? parsed.parsed : parsed.observed;
  const providerUsage = observed?.providerUsage ?? null;
  const observedTelemetry = { ...telemetry, providerRequestId: observed?.providerRequestId ?? null };
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) || (envelope as Record<string, unknown>).model !== request.model.name) return { status: "failed", errorCode: "model-pin-mismatch", model: request.model, providerUsage, telemetry: observedTelemetry, envelopeDigest };
  if (!parsed.ok || parsed.parsed.finishReason !== "stop") return { status: "failed", errorCode: parsed.ok && parsed.parsed.finishReason === "length" ? "truncated" : "invalid-provider-response", model: request.model, providerUsage, telemetry: observedTelemetry, envelopeDigest };
  return { status: "returned", text: parsed.parsed.text, model: request.model, providerUsage, telemetry: observedTelemetry, envelopeDigest };
}

/** A result receipt retains only the checked numeric verdict and content digests. Replay independently reconstructs
 * the wire, sequenced feedback and exact verdict from host-supplied pins. Response content digests must additionally
 * be matched against the caller's durable physical call records; a hash cannot independently prove provider execution. */
export function replayOfflineControlParticipant(value: unknown, pins: OfflineControlParticipantPins): OfflineControlParticipantResult {
  const expected = checkedPins(pins);
  const r = strictRecord(value, ["schemaVersion", "status", "role", "model", "sourceDigest", "contextDigest", "attempts", "interpretation", "digest"], "offline control participant receipt");
  const { digest, ...body } = r;
  if (digest !== hashCanonicalValue(body) || r.schemaVersion !== "offline-control-model-participant-v1" || r.role !== expected.role ||
      r.sourceDigest !== expected.sourceDigest || r.contextDigest !== expected.contextDigest || hashCanonicalValue(r.model) !== hashCanonicalValue(expected.model) ||
      !Array.isArray(r.attempts) || r.attempts.length > OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS) throw new Error("Participant receipt integrity or pins mismatch.");
  let correction: readonly OfflineControlIssue[] = [], interpretation: OfflineControlInterpretation | null = null;
  const attempts: OfflineControlModelAttempt[] = [];
  for (const [index, raw] of r.attempts.entries()) {
    const a = strictRecord(raw, ["attempt", "requestDigest", "bodyDigest", "correction", "status", "issueCodes", "responseDigest", "envelopeDigest", "interpretation", "providerUsage", "telemetry"], "offline control attempt receipt");
    const request = prepareOfflineControlModelRequest(expected, index + 1, correction);
    if (index && attempts[index - 1]?.status !== "rejected" || a.attempt !== request.attempt || a.requestDigest !== request.requestDigest || a.bodyDigest !== request.bodyDigest ||
        hashCanonicalValue(a.correction) !== hashCanonicalValue(correction) || !Array.isArray(a.issueCodes)) throw new Error("Offline control attempt sequence or wire digest mismatch.");
    const responseDigest = a.responseDigest === null ? null : engagementHash(a.responseDigest, "response digest"), envelopeDigest = a.envelopeDigest === null ? null : engagementHash(a.envelopeDigest, "envelope digest");
    const providerUsage = a.providerUsage === null ? null : safeUsage(a.providerUsage as Partial<ProviderTokenUsage>), telemetry = a.telemetry === null ? null : safeTelemetry(a.telemetry as ProviderCallTelemetry);
    if (hashCanonicalValue(providerUsage) !== hashCanonicalValue(a.providerUsage) || hashCanonicalValue(telemetry) !== hashCanonicalValue(a.telemetry)) throw new Error("Offline control usage or telemetry receipt malformed.");
    const issueList = a.issueCodes as OfflineControlFailure[];
    if (a.status === "verified" || a.status === "rejected") {
      if (!responseDigest || telemetry?.requestCount !== 1 || telemetry.httpStatus !== 200 || telemetry.streamed) throw new Error("Offline control model response is not bound to a single completed call.");
      if (a.status === "verified") {
        const v = strictRecord(a.interpretation, ["missingObservations", "missedDetections", "missingSources", "observationComplete", "conclusion", "citation", "sourceDigest", "contextDigest"], "offline control verdict");
        const { sourceDigest, contextDigest, ...reply } = v;
        const validated = validateReply(JSON.stringify(reply), request);
        if (issueList.length || sourceDigest !== expected.sourceDigest || contextDigest !== expected.contextDigest || !validated.interpretation ||
            hashCanonicalValue(validated.interpretation) !== hashCanonicalValue(v)) throw new Error("Offline control verified verdict does not match pinned counts and citation.");
        interpretation = validated.interpretation;
      } else {
        if (a.interpretation !== null || !issueList.length || issueList.some(code => !issueCodes.includes(code as OfflineControlIssue)) || new Set(issueList).size !== issueList.length) throw new Error("Invalid bounded feedback receipt.");
        correction = issueList as OfflineControlIssue[];
      }
    } else if (a.status === "failed" || a.status === "cancelled") {
      if (a.interpretation !== null || issueList.length !== 1 || !(failureCodes.includes(issueList[0] as typeof failureCodes[number]) || issueList[0] === "missing-model-receipt") ||
          (a.status === "cancelled") !== (issueList[0] === "cancelled")) throw new Error("Invalid terminal model failure receipt.");
    } else throw new Error("Invalid offline control attempt status.");
    attempts.push({ attempt: request.attempt, requestDigest: request.requestDigest, bodyDigest: request.bodyDigest, correction: request.correction, status: a.status,
      issueCodes: issueList, responseDigest, envelopeDigest, interpretation: a.status === "verified" ? interpretation : null, providerUsage, telemetry });
  }
  const last = attempts.at(-1);
  const status = last?.status === "verified" ? "verified" : last?.status === "cancelled" || r.status === "cancelled" && (!last || last.status === "rejected" && attempts.length < OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS) ? "cancelled" : "abstained";
  if (r.status !== status || status === "abstained" && (!last || last.status === "rejected" && attempts.length !== OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS) ||
      hashCanonicalValue(interpretation) !== hashCanonicalValue(r.interpretation)) throw new Error("Offline control participant termination or verdict mismatch.");
  const rebuilt: Omit<OfflineControlParticipantResult, "digest"> = { schemaVersion: "offline-control-model-participant-v1", status, role: expected.role, model: expected.model, sourceDigest: expected.sourceDigest, contextDigest: expected.contextDigest, attempts, interpretation };
  if (hashCanonicalValue(rebuilt) !== digest) throw new Error("Offline control participant receipt reconstruction mismatch.");
  return { ...rebuilt, digest };
}

export const OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST = hashCanonicalValue({ version: "offline-control-model-request-v1", method: METHOD,
  maxAttempts: OFFLINE_CONTROL_INTERPRETATION_MAX_ATTEMPTS, maxReplyBytes: MAX_REPLY_BYTES, maxCount: MAX_CONTROL_COUNT, endpoint: OFFLINE_CONTROL_LOCAL_ENDPOINT,
  body: fixedWireBody.toString(), messages: buildMessages.toString(), citation: citationFor.toString(), validate: validateReply.toString(), replay: replayOfflineControlParticipant.toString(),
  parseProjection: parseProjection.toString(), validateModel: validateModel.toString(), prepare: prepareOfflineControlModelRequest.toString(), buildBody: buildOfflineControlLocalBody.toString(),
  execute: runOfflineControlParticipant.toString(), invoke: invokeOfflineControlLocal.toString(), verifyTransient: validateOfflineControlModelReply.toString(),
  safeUsage: safeUsage.toString(), safeTelemetry: safeTelemetry.toString(), openAiWire: buildOpenAiChatBody.toString(), openAiResponse: parseOpenAiChatResponse.toString() });
