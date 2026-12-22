import { authorizeOfflineModelWire, OFFLINE_MODEL_INVENTORY_ENDPOINT } from "../chandra/offline-model-route.ts";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import { parseOpenAiChatResponse } from "../hal/provider/openai-compatible.ts";
import { createFetchHalTransport, readBoundedResponseText, type HalHttpRequest, type HalTransport, type HalTransportDecision } from "../hal/provider/transport.ts";
import type { OfflineAssessmentLedger } from "../monolith/offline-assessment.ts";
import { offlineModelParticipantPins, type OfflineModelOperation, type OfflineModelPhysicalCompletion } from "../monolith/offline-model-execution.ts";
import { buildOfflineControlLocalBody, invokeOfflineControlLocal, runOfflineControlParticipant, validateOfflineControlModelReply,
  type OfflineControlModelRequest, type OfflineControlModelResponse } from "./offline-control-cognition.ts";

/** Inventory remains host-owned and supplies a fresh installed local digest before every inference. */
function inventoryMatches(raw: string, model: { name: string; digest: string }): boolean {
  try {
    const parsed: unknown = strictJson(raw);
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { models?: unknown }).models)) return false;
    const entries = (parsed as { models: unknown[] }).models.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry) && (entry as Record<string, unknown>).name === model.name);
    const entry = entries[0];
    return entries.length === 1 && !!entry && (entry.model === undefined || entry.model === model.name) && `sha256:${entry.digest}` === model.digest &&
      typeof entry.size === "number" && Number.isSafeInteger(entry.size) && entry.size > 0 && !entry.remote_model && !entry.remote_host;
  } catch { return false; }
}

export async function runOfflineModelAssessment(ledger: OfflineAssessmentLedger, operation: OfflineModelOperation, clock: () => string, injectedTransport?: HalTransport) {
  const session = ledger.models.begin(operation, clock), { sessionId, basis } = session;
  const participants = [];
  const cancelled = new AbortController();
  const metadata = { missionId: operation.qualificationId, runId: sessionId, conversationId: null, dataClass: "minimized-control-aggregate" as const };
  async function physical(request: OfflineControlModelRequest, kind: "inventory" | "inference", wire: HalHttpRequest): Promise<{ decision: HalTransportDecision; identityVerified: boolean }> {
    const call = ledger.models.reserve(operation, sessionId, request, kind, clock);
    const authorized = () => ledger.models.dispatchAllowed(operation, sessionId, call.call_id, clock());
    const expectedBody = kind === "inventory" ? null : buildOfflineControlLocalBody(request);
    const gate = (actual: HalHttpRequest) => authorizeOfflineModelWire({ route: basis.route, kind, role: request.role, sessionId, expectedBody, request: actual, authorized });
    const cancellation = new AbortController();
    const onCancel = () => cancellation.abort();
    wire.signal?.addEventListener("abort", onCancel, { once: true });
    if (wire.signal?.aborted) cancellation.abort();
    const watchdog = setInterval(() => { if (!authorized()) cancellation.abort(); }, 100);
    let result: HalTransportDecision = { ok: false, errorCode: "adapter-error", message: "Offline model physical response unavailable.", retryable: false, latencyMs: 0 };
    let completion: OfflineModelPhysicalCompletion = { status: "failed", identityVerified: false, envelopeDigest: null, responseDigest: null, verdictDigest: null };
    try {
      const outgoing = { ...wire, signal: cancellation.signal };
      if (!gate(outgoing).allowed) { result = { ok: false, errorCode: "egress-denied", message: "Offline model route denied.", retryable: false, latencyMs: 0 }; return { decision: result, identityVerified: false }; }
      const transport = injectedTransport ?? createFetchHalTransport({ authorizeEgress: gate });
      completion = { ...completion, status: "uncertain" };
      result = await transport(outgoing);
      if (!result.ok) {
        if (result.errorCode === "egress-denied") completion = { ...completion, status: "failed" };
        return { decision: result, identityVerified: false };
      }
      const raw = await readBoundedResponseText(result.response, 128 * 1024);
      completion = { ...completion, status: "completed", envelopeDigest: sha256Digest(raw) };
      if (kind === "inventory") completion = { ...completion, identityVerified: result.response.status === 200 && inventoryMatches(raw, request.model) };
      else if (result.response.status === 200) {
        const parsed = parseOpenAiChatResponse(raw, result.response.headers);
        if (parsed.ok && parsed.parsed.finishReason === "stop" && (strictJson(raw) as Record<string, unknown>)?.model === request.model.name) {
          const checked = validateOfflineControlModelReply(parsed.parsed.text, request);
          completion = { ...completion, responseDigest: sha256Digest(parsed.parsed.text), verdictDigest: hashCanonicalValue(checked) };
        }
      }
      return { decision: { ...result, response: { ...result.response, body: null, textBody: raw } }, identityVerified: completion.identityVerified };
    } catch { return { decision: { ok: false, errorCode: cancellation.signal.aborted ? "cancelled" : "adapter-error", message: "Offline local model call failed or was interrupted.", retryable: false, latencyMs: 0 }, identityVerified: false }; }
    finally {
      clearInterval(watchdog); wire.signal?.removeEventListener("abort", onCancel);
      ledger.models.complete(sessionId, call.call_id, completion, clock);
    }
  }
  try {
    for (const role of ["hal", "sal"] as const) {
      const participant = await runOfflineControlParticipant({ ...offlineModelParticipantPins(basis, role), signal: cancelled.signal,
        invoke: async (request, signal): Promise<OfflineControlModelResponse> => {
          const inventory = await physical(request, "inventory", { url: OFFLINE_MODEL_INVENTORY_ENDPOINT, method: "GET", headers: {}, body: null, timeoutMs: 10000,
            metadata: { ...metadata, operation: "offline-control-inventory", model: request.model.name }, ...(signal ? { signal } : {}) });
          if (!inventory.identityVerified) return { status: signal?.aborted ? "cancelled" : "failed", errorCode: signal?.aborted ? "cancelled" : "model-pin-mismatch", model: request.model, providerUsage: null, telemetry: null };
          return await invokeOfflineControlLocal(request, { metadata, ...(signal ? { signal } : {}), transport: async wire => (await physical(request, "inference", wire)).decision });
        } });
      participants.push(participant);
    }
    return ledger.models.finish(operation, sessionId, participants, clock);
  } catch (error) {
    cancelled.abort(); ledger.models.interrupt(sessionId, clock); throw error;
  }
}
