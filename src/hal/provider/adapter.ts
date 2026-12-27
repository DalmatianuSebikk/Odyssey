import { assessmentMenuSchema, buildAssessmentMenuMessages, fieldSurveyMenu, parseAssessmentMenuResponse } from "./assessment-menu.ts";
import { isFieldWebEvidenceItem } from "../../contracts/field-web.ts";
import {reportCounters,prepareReportBody,resolveReportCall,resolvePythonProposal,joinReportUsage,boundToolMessagesAtEntry,type Continuation} from "./report-tools.ts";
import type {UtilityOffer} from "../../mcp/utilities.ts";
import {hashCanonicalValue} from "../../contracts/canonical.ts";
import { validateAssessmentCritiqueRequest, validateAssessmentStepRequest } from "../runtime.ts";
import type {
  ConversationId,
  MissionId,
  ProviderCallTelemetry,
  ProviderEgressDataClass,
} from "../../contracts/index.ts";
import type {
  HalAdapterErrorCode,
  HalAdapterIdentity,
  HalAdapterResult,
  HalModelAdapter,
  HalModelRequest,
  HalStreamHandlers,
} from "../types.ts";
import {
  ANTHROPIC_API_VERSION,
  anthropicEnvelope,
  finalizeAnthropicBody,
  buildAnthropicMessagesUrl,
  buildAnthropicModelsUrl,
  parseAnthropicMessagesResponse,
  parseAnthropicMessagesStream,
  parseAnthropicModelsResponse,
} from "./anthropic.ts";
import {
  buildOpenAiChatBody,
  buildOpenAiChatUrl,
  buildOpenAiModelsUrl,
  parseOpenAiChatResponse,
  parseOpenAiChatStream,
  parseOpenAiModelsResponse,
  type DiscoveredProviderModel,
  type ProviderParseFailure,
} from "./openai-compatible.ts";
import {
  DEFAULT_PROVIDER_MAX_RETRIES,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  MAX_PROVIDER_TIMEOUT_MS,
  PROVIDER_IDLE_TIMEOUT_MS,
  resolveProfileCredential,
  validateProviderProfile,
  type ProviderProfile,
} from "./profile.ts";
import {
  buildDomainReasoningMessages,
  parseDomainReasoningResponse,
  parseAssessmentStepResponse,
  assessmentResponseSchema,
  assessmentCritiqueSchema,
  parseAssessmentCritiqueResponse,
} from "./prompt.ts";
import {
  executeWithRetries,
  readBoundedResponseText,
  type HalHttpRequest,
  type HalTransport,
} from "./transport.ts";

export interface ProviderHalAdapterOptions {
  readonly utilities?:import("../../mcp/utilities.ts").UtilitySelector;
  readonly credential?:()=>Promise<string|null>;
  readonly profile: ProviderProfile;
  readonly transport: HalTransport;
  /** Explicit environment mapping used strictly at request time to read profile.apiKeyEnv. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Optional conversation identifier attached to outbound transport metadata. */
  readonly conversationId?: ConversationId | null;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Minimum delay (ms) before firing a recursive tool-loop LLM request on remote HTTPS providers to avoid RPM bursts. */
  readonly minToolRoundGapMs?: number;
}

function extractSafeProviderErrorDetail(rawText: string | undefined, secret: string | null): string | null {
  if (!rawText) return null;
  let code: string | null = null;
  let message: string | null = null;
  try {
    const parsed = JSON.parse(rawText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const root = parsed as Record<string, unknown>;
      const errObj = root["error"] && typeof root["error"] === "object" && !Array.isArray(root["error"])
        ? (root["error"] as Record<string, unknown>)
        : root;
      const rawCode = errObj["code"] ?? errObj["type"];
      if (typeof rawCode === "string" || typeof rawCode === "number") code = String(rawCode).trim().slice(0, 48);
      const rawMsg = errObj["message"] ?? errObj["msg"] ?? root["message"];
      if (typeof rawMsg === "string") message = rawMsg.trim().replace(/\s+/g, " ").slice(0, 200);
    }
  } catch {
    return null;
  }
  const combined = [code ? `[${code}]` : "", message ?? ""].filter(Boolean).join(" ").trim();
  if (!combined) return null;
  if (secret && secret.length >= 4 && combined.includes(secret)) return null;
  if (/\b(?:Bearer\s+\S+|sk-[A-Za-z0-9_-]{8,}|api[_-]?key\s*[:=]\s*\S+)/i.test(combined)) return null;
  return combined;
}

function classifyHttpError(
  status: number,
  bodySignal?: AbortSignal,
  caller?: AbortSignal,
  safeDetail?: string | null,
): {
  readonly errorCode: HalAdapterErrorCode;
  readonly retryable: boolean;
  readonly message: string;
} {
  if (caller?.aborted) {
    return { errorCode: "cancelled", retryable: false, message: "Generation cancelled by operator." };
  }
  if (bodySignal?.aborted) {
    return { errorCode: "timeout", retryable: false, message: "Provider HTTP error body timed out." };
  }
  // Provider error bodies can echo authorization headers. Never include them on auth errors.
  if (status === 401 || status === 403) {
    return {
      errorCode: "auth-error",
      retryable: false,
      message: `Provider rejected authentication/authorization (HTTP ${status})`,
    };
  }
  const suffix = safeDetail ? ` — ${safeDetail}` : "";
  if (status === 429) {
    return {
      errorCode: "rate-limited",
      retryable: true,
      message: `Provider rate limit reached (HTTP 429)${suffix}`,
    };
  }
  const retryable = status >= 500 && status <= 599;
  return {
    errorCode: "provider-http-error",
    retryable,
    message: `Provider returned HTTP ${status}${suffix}`,
  };
}

/** Field-derived target records form their own data class; any other non-synthetic item stays the most restricted class. */
export function classifyRequestDataClass(request: HalModelRequest): ProviderEgressDataClass {
  if (request.mode === "conversation") {
    return "operator-conversation";
  }
  let fieldDerived = false;
  for (const item of request.untrustedEvidence) {
    if (item.synthetic) continue;
    if (!isFieldWebEvidenceItem(item)) return "non-synthetic-evidence";
    fieldDerived = true;
  }
  // A field step's state carries target-derived text (page titles, script output), so the whole step is
  // target-derived even when no acquisition rides along.
  if (!fieldDerived && request.assessmentStep !== undefined) {
    try { fieldDerived = (JSON.parse(request.assessmentStep.state) as { mode?: unknown } | null)?.mode === "field-web"; } catch { /* not a field step */ }
  }
  return fieldDerived ? "derived-target-evidence" : "synthetic-evidence";
}

function buildRequestHeaders(
  profile: ProviderProfile,
  credential: { readonly headerName: string | null; readonly headerValue: string | null },
  includeJsonContentType: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {
    ...(profile.headers ?? {}),
  };
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }
  if (profile.protocol === "anthropic") {
    headers["anthropic-version"] = ANTHROPIC_API_VERSION;
  }
  if (credential.headerName !== null && credential.headerValue !== null) {
    headers[credential.headerName] = credential.headerValue;
  }
  return headers;
}

function outputConfigurationError(profile: ProviderProfile, reservation?: number): string | null {
  const extra = profile.extraBody ?? {};
  if(["tools","functions","tool_choice","function_call","mcp_servers"].some(key=>Object.hasOwn(extra,key)))
    return "Select tool permissions in Integrations. Profile tools are unavailable.";
  if (reservation !== undefined && (!Number.isSafeInteger(reservation) || reservation <= 0)) {
    return "The explicit generation limit must be a positive integer.";
  }
  if (extra.max_tokens !== undefined && extra.max_completion_tokens !== undefined) {
    return "Configure only one completion limit field.";
  }
  if (profile.protocol === "anthropic" && extra.max_completion_tokens !== undefined) {
    return "Use max_tokens for Anthropic-compatible providers.";
  }
  const cap = extra.max_tokens !== undefined ? extra.max_tokens : extra.max_completion_tokens;
  if (cap !== undefined) {
    if (typeof cap !== "number" || !Number.isSafeInteger(cap) || cap <= 0) {
      return "The completion limit must be a positive integer.";
    }
    if (reservation !== undefined && cap > reservation) {
      return `Configured completion limit ${cap} exceeds the explicit generation limit of ${reservation}.`;
    }
  }
  return null;
}

function isLocalOpenAiProfile(profile: ProviderProfile): boolean {
  if (profile.protocol !== "openai-compatible") return false;
  if (profile.id === "local-openai") return true;
  if (profile.apiKeyEnv !== null) return false;
  try {
    const { hostname } = new URL(profile.baseUrl);
    return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]" || hostname === "::1";
  } catch { return false; }
}

function cancelledReply(identity: HalAdapterIdentity, providerUsage: HalAdapterResult["providerUsage"],
  telemetry: HalAdapterResult["telemetry"]): HalAdapterResult {
  return {
    ok: false, adapterIdentity: identity, errorCode: "cancelled", retryable: false,
    message: "Generation cancelled by operator.", providerUsage, telemetry: telemetry ?? null,
  };
}

/**
 * Model-independent HAL adapter for real HTTP LLM providers
 * (OpenAI-compatible and Anthropic-compatible, including Z.AI GLM Coding Plan,
 * OpenAI, custom coding-plan gateways, and local loopback OpenAI-compatible servers).
 *
 * Contains zero domain-specific logic and never performs direct policy decisions:
 * outbound requests flow exclusively through the injected CHANDRA-gated `transport`.
 */
export class ProviderHalAdapter implements HalModelAdapter {
  readonly identity: HalAdapterIdentity;
  private readonly utilities:ProviderHalAdapterOptions["utilities"];
  private readonly credential:ProviderHalAdapterOptions["credential"];
  private readonly profile: ProviderProfile;
  private readonly transport: HalTransport;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly conversationId: ConversationId | null;
  private readonly sleep: ((ms: number) => Promise<void>) | undefined;
  private readonly minToolRoundGapMs: number;
  private lastRequestCompletedAt = 0;

  constructor(options: ProviderHalAdapterOptions) {
    this.utilities=options.utilities;
    this.credential=options.credential;
    this.profile = validateProviderProfile(options.profile);
    this.transport = options.transport;
    this.env = options.env;
    this.conversationId = options.conversationId ?? null;
    this.sleep = options.sleep;
    this.minToolRoundGapMs = Math.max(0, options.minToolRoundGapMs ?? 0);
    this.identity = {
      adapterId: `hal-provider:${this.profile.protocol}:${this.profile.id}`,
      providerKind: "provider",
      modelIdentity: this.profile.model,
      syntheticMock: false,
    };
  }

  getProfile(): ProviderProfile {
    return this.profile;
  }

  async invoke(request: HalModelRequest,signal?:AbortSignal,onTool?:HalStreamHandlers["onTool"]): Promise<HalAdapterResult> {
    return this.executeRequest(request, null,signal,undefined,onTool);
  }

  async stream(
    request: HalModelRequest,
    handlers: HalStreamHandlers,
  ): Promise<HalAdapterResult> {
    if (request.mode === "domain-reasoning") {
      // Structured JSON draft claims must be parsed in full before validation;
      // fall back to non-streaming invoke and deliver summary text once parsed.
      const res = await this.executeRequest(request, null, handlers.signal);
      if (res.ok && res.output.message.length > 0) {
        handlers.onDelta(res.output.message);
        if (handlers.signal?.aborted) return cancelledReply(this.identity, res.providerUsage, res.telemetry);
      }
      return res;
    }
    return this.executeRequest(request, handlers);
  }

  private async executeRequest(
    request: HalModelRequest,
    streamHandlers: HalStreamHandlers | null,
    signal = streamHandlers?.signal,
    follow?:{offer:UtilityOffer;step:Continuation;rounds:number},
    onTool = streamHandlers?.onTool,
  ): Promise<HalAdapterResult> {
    const assessmentStep = request.mode === "domain-reasoning" && request.assessmentStep !== undefined;
    const assessmentCritique = request.mode === "domain-reasoning" && request.assessmentCritique !== undefined;
    if (assessmentStep || assessmentCritique) {
      const validationError = assessmentCritique ? validateAssessmentCritiqueRequest(request) : validateAssessmentStepRequest(request);
      if (validationError !== null) {
        return { ok: false, adapterIdentity: this.identity, errorCode: "invalid-request",
          message: validationError, retryable: false, providerUsage: null };
      }
    }
    // Which provider endpoint may receive which data class is decided once, by the CHANDRA transport gate that
    // createProviderHalRuntime wraps around every production adapter (ADR 0085); the adapter does not decide egress.
    const slot=this.profile.apiKeyEnv;
    const value=this.credential ? await this.credential().catch(()=>null) : null;
    const credential = this.credential && !value
      ? {ok:false as const,reason:"System credential missing or locked. Check Connections."}
      : resolveProfileCredential(this.profile, this.credential && slot ? {[slot]:value??undefined} : this.env);
    const n = this.profile.extraBody?.["n"];
    const invalidChoiceCount = this.profile.protocol === "openai-compatible" && n !== undefined && n !== 1;
    const configurationError = outputConfigurationError(this.profile, request.outputReservation);
    if (!credential.ok || invalidChoiceCount || configurationError !== null) {
      return {
        ok: false,
        adapterIdentity: this.identity,
        errorCode: credential.ok ? "invalid-request" : "auth-error",
        message: !credential.ok ? credential.reason
          : invalidChoiceCount ? "HAL requires exactly one OpenAI-compatible choice (n = 1)."
          : configurationError ?? "Invalid provider configuration.",
        retryable: false,
        providerUsage: null,
        telemetry: {
          requestCount: 0,
          latencyMs: 0,
          httpStatus: null,
          providerRequestId: null,
          streamed: streamHandlers !== null,
          rawUsage: null,
        },
      };
    }

    // A field survey always uses its reviewed menu prompt, whichever profile the operator configured; the
    // strict json_schema body stays limited to local OpenAI-compatible servers that prove it (below).
    const localOpenAi = isLocalOpenAiProfile(this.profile);
    const compactAssessment = assessmentStep && request.assessmentStep?.menu !== undefined && (localOpenAi || fieldSurveyMenu(request));
    const offer=assessmentStep || assessmentCritique ? undefined : follow?.offer??this.utilities?.(request);
    if(offer?.preflight&&!follow){
      try{await offer.preflight(signal);}catch{return {ok:false,adapterIdentity:this.identity,errorCode:"egress-denied",message:"Operational tools require a verified configured model route.",retryable:false,providerUsage:null};}
    }
    // Stream SSE live on both OpenAI-compatible and Anthropic-compatible routes even when tools
    // are offered, so thinking / tool-call deltas stream immediately and keep active turns alive.
    const structuredConversation = request.mode === "conversation" && request.responseFormat === "json-object" && !offer;
    const toolRound = Boolean(offer && (!follow || follow.step.retryTool || follow.step.continueTools));
    const exactPythonProposal=!!offer?.preflight&&localOpenAi&&request.mode==="conversation"&&request.responseFormat==="json-object"&&(!follow||follow.step.retryTool==="odyssey_python")&&offer.definitions.some(definition=>definition.name==="odyssey_python")&&/(?:actual|exact|verified) (?:python|tool) (?:stdout|output|result)/i.test(request.messages.findLast(message=>message.role==="operator")?.content??"");
    const canStreamToolRound = !exactPythonProposal;
    const isStreaming = !assessmentStep && !assessmentCritique && !structuredConversation && streamHandlers !== null && (!toolRound || canStreamToolRound);
    // Buffered replies still travel as SSE so every chunk proves the provider is alive (ADR 0083).
    const wireStream = this.profile.protocol === "openai-compatible" && !exactPythonProposal && (streamHandlers !== null || (!offer && this.profile.includeStreamUsage === true));
    const messages =
      request.mode === "conversation"
        ? request.messages
        : compactAssessment ? buildAssessmentMenuMessages(request) : buildDomainReasoningMessages(request, this.identity);

    const url =
      this.profile.protocol === "anthropic"
        ? buildAnthropicMessagesUrl(this.profile.baseUrl)
        : buildOpenAiChatUrl(this.profile.baseUrl);
    const reservation = request.outputReservation === undefined ? {} : {outputReservation: request.outputReservation};
    let body =
      this.profile.protocol === "anthropic"
        ? anthropicEnvelope({
            ...reservation,
            profile: this.profile,
            messages,
            stream: isStreaming,
          })
        : buildOpenAiChatBody({
            ...reservation,
            profile: (assessmentStep || assessmentCritique) && request.mode === "domain-reasoning" && localOpenAi
              ? { ...this.profile, extraBody: { ...this.profile.extraBody, response_format: {
                type: "json_schema", json_schema: { name: assessmentCritique ? "odyssey_assessment_critique" : "odyssey_assessment_step",
                  schema: assessmentCritique ? assessmentCritiqueSchema(request) : compactAssessment ? assessmentMenuSchema(request) : assessmentResponseSchema(request) },
              } } } : structuredConversation && localOpenAi ? { ...this.profile, extraBody: { ...this.profile.extraBody, response_format: { type: "json_object" } } } : this.profile,
            messages,
            stream: wireStream,
            jsonMode: request.mode === "domain-reasoning",
          });

    // Granted tools are always offered; this path replaces them with a schema-bound proposal.
    if(offer)body=prepareReportBody(body,this.profile.protocol==="anthropic",offer,follow?.step);
    if(exactPythonProposal){
      const payload=JSON.parse(body);delete payload.tools;delete payload.tool_choice;
      payload.response_format={type:"json_schema",json_schema:{name:"odyssey_python_proposal",schema:offer!.definitions.find(tool=>tool.name==="odyssey_python")!.inputSchema}};
      payload.messages.push({role:"user",content:"Return a JSON object containing source and data. By default define analyze(data), parse JSON text and return a dictionary. For entrypoint script, read JSON from stdin and print the result. The isolated worker runs the selected entrypoint."});
      body=JSON.stringify(payload);
    }
    if(offer?.preflight&&follow&&!follow.step.retryTool&&!follow.step.continueTools&&request.mode==="conversation"&&request.responseFormat==="json-object"&&localOpenAi){
      const payload=JSON.parse(body);payload.response_format={type:"json_object"};body=JSON.stringify(payload);
    }
    const glmOperational=!!offer?.operational&&this.profile.protocol==="openai-compatible"&&new URL(url).hostname==="api.z.ai"&&/^glm-(?:4\.[67]|5(?:\.|$))/i.test(this.profile.model);
    if(glmOperational){
      const payload=JSON.parse(body);
      // GLM defaults to preserved historical thinking for newer models. Tool
      // continuations retain the visible call/result and omit prior reasoning.
      if(payload.thinking?.clear_thinking===undefined)payload.thinking={...payload.thinking,clear_thinking:true};
      // Deterministic lookups/label checking need little model reasoning. Retain
      // an explicitly selected effort and let Python proposals use the normal setting.
      if(payload.reasoning_effort===undefined&&/^glm-5\.[34](?:-|$)/i.test(this.profile.model)&&offer?.definitions.every(definition=>definition.name!=="odyssey_python"))payload.reasoning_effort="low";
      if(follow&&!follow.step.retryTool&&!follow.step.continueTools&&request.mode==="conversation"&&request.responseFormat==="json-object"&&/^glm-5\.[34](?:-|$)/i.test(this.profile.model))payload.response_format={type:"json_object"};
      body=JSON.stringify(payload);
    }
    const headers=buildRequestHeaders(this.profile,credential,true);
    let prefixHint:ProviderCallTelemetry["prefixHint"];
    if(request.mode==="conversation" && request.prefixScope && request.runId===null){
      const endpoint=new URL(url);
      const key=hashCanonicalValue({scope:request.prefixScope,model:this.profile.model,url,extra:this.profile.extraBody,
        system:messages.filter(m=>m.role==="system")}).slice(7);
      const payload=JSON.parse(body) as Record<string,unknown>;
      if(this.profile.protocol==="openai-compatible"){
        if(["127.0.0.1","[::1]","localhost"].includes(endpoint.hostname) &&
           !Object.keys(headers).some(h=>h.toLowerCase()==="x-odyssey-prefix-scope")){
          headers["x-odyssey-prefix-scope"]=key;
          prefixHint="loopback";
        }else if(endpoint.origin==="https://api.openai.com" && payload.prompt_cache_key===undefined){
          body=JSON.stringify({...payload,prompt_cache_key:key});
          prefixHint="openai";
        }
      }else if(endpoint.origin==="https://api.anthropic.com" && typeof payload.system==="string" &&
          payload.system && payload.cache_control===undefined){
        const nextPayload:Record<string,unknown>={
          ...payload,
          system:[{type:"text",text:payload.system,cache_control:{type:"ephemeral"}}],
        };
        if(Array.isArray(payload.messages) && payload.messages.length>=3){
          const msgs=[...(payload.messages as Array<Record<string,unknown>>)];
          for(let i=msgs.length-2;i>=0;i--){
            const msg=msgs[i];
            if(msg && msg.role==="assistant" && typeof msg.content==="string" && msg.content.length>0){
              msgs[i]={...msg,content:[{type:"text",text:msg.content,cache_control:{type:"ephemeral"}}]};
              break;
            }
          }
          nextPayload.messages=msgs;
        }
        body=JSON.stringify(nextPayload);
        prefixHint="anthropic";
      }
    }
    if (this.profile.protocol === "anthropic") {
      try {
        body = finalizeAnthropicBody(body, {
          profile: this.profile, ...reservation,
          ...(request.generationWindow === undefined ? {} : {generationWindow:request.generationWindow}),
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return {ok:false,adapterIdentity:this.identity,errorCode:"invalid-request",message:error.message,
          retryable:false,providerUsage:null,telemetry:{requestCount:0,latencyMs:0,httpStatus:null,
            providerRequestId:null,streamed:isStreaming,rawUsage:null}};
      }
    }
    const configuredTimeoutMs = this.profile.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
    const httpRequest: HalHttpRequest = {
      url,
      method: "POST",
      headers,
      body,
      timeoutMs: configuredTimeoutMs,
      idleTimeoutMs: PROVIDER_IDLE_TIMEOUT_MS,
      ...((wireStream || isStreaming) && configuredTimeoutMs < MAX_PROVIDER_TIMEOUT_MS
        ? { maxStreamTimeoutMs: MAX_PROVIDER_TIMEOUT_MS }
        : {}),
      metadata: {
        missionId: request.missionId,
        runId: request.runId,
        conversationId: this.conversationId,
        dataClass: follow?.offer.operational ? "operator-tool-result" : classifyRequestDataClass(request),
        model: this.profile.model,
        operation: request.mode === "conversation" ? (request.diagnosticReviewer==="sal"?"sal.diagnostic":"hal.conversation") : assessmentStep ? "hal.assessment-step" : assessmentCritique ? "sal.assessment-critique" : "hal.domain-reasoning",
      },
      ...(signal !== undefined ? { signal } : {}),
    };

    if(follow&&!follow.step.current()){
      return {ok:false,adapterIdentity:this.identity,errorCode:"egress-denied",message:"Permission changed before the follow-up.",retryable:false,providerUsage:null};
    }
    const roundNumber = (follow?.rounds ?? 0) + 1;
    const roundStartedAt = Date.now();
    const liveness = {
      phase: "waiting" as "waiting" | "thinking" | "tool-call" | "responding",
      toolName: "",
      thinkingChars: 0,
      toolChars: 0,
      textChars: 0,
      tokenEvents: 0,
      lastTokenAt: 0,
      lastEmittedAt: 0,
    };
    const emitProgress = (force: boolean) => {
      if (!streamHandlers?.onProgress || signal?.aborted) return;
      const now = Date.now();
      if (!force && now - liveness.lastEmittedAt < 350) return;
      liveness.lastEmittedAt = now;
      streamHandlers.onProgress({
        phase: liveness.phase,
        ...(liveness.toolName ? { toolName: liveness.toolName } : {}),
        thinkingChars: liveness.thinkingChars,
        toolChars: liveness.toolChars,
        textChars: liveness.textChars,
        tokenEvents: liveness.tokenEvents,
        round: roundNumber,
        elapsedMs: now - roundStartedAt,
      });
    };
    emitProgress(true);
    const execResult = await executeWithRetries({
      request: httpRequest,
      transport: this.transport,
      maxRetries: assessmentStep || assessmentCritique || offer ? 0 : this.profile.maxRetries ?? DEFAULT_PROVIDER_MAX_RETRIES,
      rateLimitRetries: assessmentStep || assessmentCritique ? 1 : 3,
      ...(this.sleep !== undefined ? { sleep: this.sleep } : {}),
    });

    if (!execResult.decision.ok) {
      this.lastRequestCompletedAt = Date.now();
      return {
        ok: false,
        adapterIdentity: this.identity,
        errorCode: execResult.decision.errorCode,
        message: execResult.decision.message,
        retryable: execResult.decision.retryable,
        providerUsage: null,
        telemetry: {
          requestCount: execResult.requestCount,
          latencyMs: execResult.totalLatencyMs,
          httpStatus: null,
          providerRequestId: null,
          streamed: isStreaming,
          rawUsage: null,
        },
      };
    }

    const response = execResult.decision.response;
    this.lastRequestCompletedAt = Date.now();
    const secret=slot?(value??this.env[slot])?.trim():null;
    const safeId=(id?:string|null)=>id && !(secret && id.includes(secret)) ? id : null;
    if (response.status < 200 || response.status >= 300) {
      const errBody = await readBoundedResponseText(response, 8192).catch(()=>undefined);
      const safeDetail = response.status === 401 || response.status === 403 ? null : extractSafeProviderErrorDetail(errBody, secret ?? null);
      const classified = classifyHttpError(response.status, response.bodySignal, signal, safeDetail);
      return {
        ok: false,
        adapterIdentity: this.identity,
        errorCode: classified.errorCode,
        message: classified.message,
        retryable: classified.retryable,
        providerUsage: null,
        telemetry: {
          requestCount: execResult.requestCount,
          latencyMs: execResult.totalLatencyMs,
          httpStatus: response.status,
          providerRequestId:
            safeId(response.headers["x-request-id"] ?? response.headers["request-id"]),
          streamed: isStreaming,
          rawUsage: null,
        },
      };
    }

    // Parse successful response (streaming SSE or non-streaming JSON).
    const contentType = (response.headers["content-type"] ?? "").toLowerCase();
    const isSseResponse =
      (wireStream || isStreaming) &&
      response.body !== null &&
      (contentType.includes("text/event-stream") || !contentType.includes("application/json"));

    const onDelta = (text: string) => {
      if (isStreaming && !signal?.aborted) streamHandlers?.onDelta(text);
    };
    const onThinking = (text: string) => {
      if (!signal?.aborted && text.length > 0) streamHandlers?.onThinking?.(text);
    };
    const onStreamActivity = (ev: {
      readonly phase: "thinking" | "tool-call" | "responding";
      readonly chars: number;
      readonly toolName?: string;
    }) => {
      const phaseChanged =
        ev.phase !== liveness.phase ||
        (ev.toolName !== undefined && ev.toolName !== liveness.toolName);
      liveness.phase = ev.phase;
      if (ev.toolName) liveness.toolName = ev.toolName;
      if (ev.phase === "thinking") liveness.thinkingChars += ev.chars;
      else if (ev.phase === "tool-call") liveness.toolChars += ev.chars;
      else liveness.textChars += ev.chars;
      liveness.tokenEvents += 1;
      liveness.lastTokenAt = Date.now();
      response.signalActivity?.();
      emitProgress(phaseChanged);
    };
    const preserveReasoning = glmOperational && (JSON.parse(body).thinking?.clear_thinking === false);
    let candidate="";
    const parsedOutcome = isSseResponse
      ? this.profile.protocol === "anthropic"
        ? await parseAnthropicMessagesStream({
            stream: response.body!,
            responseHeaders: response.headers,
            onDelta,
            onThinking,
            onActivity: onStreamActivity,
            allowToolCalls: toolRound,
          })
        : await parseOpenAiChatStream({
            stream: response.body!,
            responseHeaders: response.headers,
            onDelta,
            onThinking,
            onActivity: onStreamActivity,
            allowToolCalls: toolRound,
            includeReasoningInToolPayload: preserveReasoning,
          })
      : await (async () => {
          let rawText: string;
          try {
            rawText = await readBoundedResponseText(response);
          } catch (err) {
            const failure: ProviderParseFailure = {
              ok: false,
              reason: err instanceof Error ? err.message : String(err),
            };
            return failure;
          }
          if(offer&&(!follow||follow.step.retryTool||follow.step.continueTools))candidate=rawText;
          const parsed =
            this.profile.protocol === "anthropic"
              ? parseAnthropicMessagesResponse(rawText, response.headers)
              : parseOpenAiChatResponse(rawText, response.headers);
          if (parsed.ok && parsed.parsed.thinking) onThinking(parsed.parsed.thinking);
          return parsed;
        })();

    const streamedToolPayload = parsedOutcome.ok ? parsedOutcome.parsed.toolCallPayload : undefined;
    if (streamedToolPayload) candidate = streamedToolPayload;

    if (!parsedOutcome.ok || Boolean(streamedToolPayload) || exactPythonProposal || follow?.step.retryTool) {
      const observed=parsedOutcome.ok?parsedOutcome.parsed:parsedOutcome.observed;
      let toolFailureReason: string | null = null;
      if(offer&&(!follow||follow.step.retryTool||follow.step.retryTools||follow.step.continueTools)&&candidate&&!signal?.aborted){
        try{
          const allowedRetry=follow?.step.retryTools??(follow?.step.retryTool?[follow.step.retryTool]:null);
          const activeOffer=allowedRetry?{...offer,definitions:offer.definitions.filter(definition=>allowedRetry.includes(definition.name)),call:async(name:string,args:unknown,abort?:AbortSignal,notify?:HalStreamHandlers["onTool"])=>{if(!allowedRetry.includes(name))throw Error("Only the failed tool or its approved repair companion may retry.");return offer.call(name,args,abort,notify);}}:offer;
          const next=exactPythonProposal&&parsedOutcome.ok&&parsedOutcome.parsed.finishReason==="stop"?await resolvePythonProposal(parsedOutcome.parsed.text,activeOffer,signal,onTool):await resolveReportCall(candidate,this.profile.protocol==="anthropic",activeOffer,signal,onTool,glmOperational&&(JSON.parse(body).thinking?.clear_thinking===false),streamedToolPayload ? undefined : onThinking);
          if(next.directReply&&next.current()){
            streamHandlers?.onDelta(next.directReply);
            return {ok:true,adapterIdentity:this.identity,output:{syntheticMock:false,message:next.directReply,draftClaim:null,capabilityProposals:[],expansionRequests:[],notes:[next.directNote??"Exact isolated Python output returned from a verified execution receipt. Semantic correctness depends on the authored script and input."]},providerUsage:observed?.providerUsage??null,telemetry:{requestCount:execResult.requestCount,latencyMs:execResult.totalLatencyMs,httpStatus:response.status,providerRequestId:safeId(observed?.providerRequestId),streamed:false,rawUsage:reportCounters(observed?.rawUsage)}};
          }
          const rounds=(follow?.rounds??0)+1;
          const maxRounds=(offer.maxToolSteps??1)*((offer.maxRepairs??3)+2);
          if(next.unverified&&(!next.retryTool||rounds>=maxRounds)){
            return {ok:false,adapterIdentity:this.identity,errorCode:"adapter-error",message:"The operational tool did not produce a verified result within the approved attempts. No conclusion was generated from the failed action.",retryable:false,providerUsage:observed?.providerUsage??null,telemetry:{requestCount:execResult.requestCount,latencyMs:execResult.totalLatencyMs,httpStatus:response.status,providerRequestId:safeId(observed?.providerRequestId),streamed:false,rawUsage:reportCounters(observed?.rawUsage)}};
          }
          // Keep prior tool rounds strictly append-only (never mutate earlier messages mid-turn)
          // so provider KV prompt caching stays hot; bound only newly appended oversized outputs once.
          const priorMessages=follow?.step.messages??[];
          const boundedNext=offer.operational?boundToolMessagesAtEntry(next.messages):next.messages;
          const accumulated=[...priorMessages,...boundedNext];
          if(offer.operational&&new TextEncoder().encode(JSON.stringify(accumulated)).byteLength>256*1024){
            return {ok:false,adapterIdentity:this.identity,errorCode:"adapter-error",message:"Operational tool transcript limit reached. Receipts were retained; narrow the next request.",retryable:false,providerUsage:observed?.providerUsage??null,telemetry:{requestCount:execResult.requestCount,latencyMs:execResult.totalLatencyMs,httpStatus:response.status,providerRequestId:safeId(observed?.providerRequestId),streamed:false,rawUsage:reportCounters(observed?.rawUsage)}};
          }
          const step={messages:accumulated,current:()=>next.current()&&(!follow||follow.step.current()),...(rounds<maxRounds&&next.retryTool?{retryTool:next.retryTool}:{}),...(rounds<maxRounds&&next.retryTools?{retryTools:next.retryTools}:{}),...(rounds<maxRounds&&next.continueTools?{continueTools:true}:{})};
          if(step.current()){
            if(this.minToolRoundGapMs>0&&!isLocalOpenAiProfile(this.profile)&&!signal?.aborted){
              const elapsed=Date.now()-this.lastRequestCompletedAt;
              const waitMs=this.lastRequestCompletedAt>0?Math.max(0,this.minToolRoundGapMs-elapsed):this.minToolRoundGapMs;
              if(waitMs>0){
                if(this.sleep){
                  await this.sleep(waitMs);
                }else{
                  await new Promise<void>((resolveWait)=>{
                    if(signal?.aborted){resolveWait();return;}
                    const timer=setTimeout(()=>{signal?.removeEventListener("abort",onAbort);resolveWait();},waitMs);
                    const onAbort=()=>{clearTimeout(timer);resolveWait();};
                    signal?.addEventListener("abort",onAbort,{once:true});
                  });
                }
                if(signal?.aborted){
                  return cancelledReply(this.identity,observed?.providerUsage??null,{requestCount:execResult.requestCount,latencyMs:execResult.totalLatencyMs,httpStatus:response.status,providerRequestId:safeId(observed?.providerRequestId),streamed:false,rawUsage:reportCounters(observed?.rawUsage)});
                }
              }
            }
            const final=await this.executeRequest(request,streamHandlers,signal,{offer,step,rounds});
            return joinReportUsage(observed,execResult.requestCount,execResult.totalLatencyMs,final);
          }
        }catch(toolErr){
          // Malformed replies, unapproved capabilities and expired requests cannot be replayed.
          const rawReason = toolErr instanceof Error ? toolErr.message.trim() : "";
          if (rawReason && rawReason.length <= 220 && (!secret || !rawReason.includes(secret))) {
            toolFailureReason = rawReason;
          }
        }
      }
      const wasCancelled = signal?.aborted === true;
      const timedOut = !wasCancelled && response.bodySignal?.aborted === true;
      const partial = observed?.rawUsage != null;
      const baseToolMsg = toolFailureReason
        ? `Tool request declined, expired or invalid (${toolFailureReason}). Check Integrations for activity.`
        : "Tool request declined, expired or invalid. Check Integrations for activity.";
      const abortCause = timedOut ? (response.abortReason?.() ?? "timeout") : null;
      const timeoutSecs = Math.round(configuredTimeoutMs / 1000);
      const idleSecs = Math.round(PROVIDER_IDLE_TIMEOUT_MS / 1000);
      const maxStreamSecs = Math.round(MAX_PROVIDER_TIMEOUT_MS / 1000);
      const totalChars = liveness.thinkingChars + liveness.toolChars + liveness.textChars;
      const lastTokenAgeSecs = liveness.lastTokenAt > 0
        ? Math.max(0, Math.round((Date.now() - liveness.lastTokenAt) / 1000))
        : null;
      const livenessSummary = liveness.tokenEvents === 0
        ? "no tokens received yet"
        : `last phase: ${liveness.phase}${liveness.toolName ? ` (${liveness.toolName})` : ""}, ${totalChars} chars received${lastTokenAgeSecs !== null ? `, last token ${lastTokenAgeSecs}s ago` : ""}`;
      const timeoutMessage =
        abortCause === "max-duration"
          ? `Provider stream reached maximum active duration (${maxStreamSecs}s cap; ${livenessSummary}).`
          : abortCause === "idle"
            ? `Provider stream stalled: no tokens received for ${idleSecs}s (${livenessSummary}).`
            : liveness.tokenEvents === 0
              ? `Provider did not send any tokens within ${timeoutSecs}s (${livenessSummary}).`
              : `Provider stream timed out after ${timeoutSecs}s without new tokens (${livenessSummary}).`;
      const message = wasCancelled
        ? "Generation cancelled by operator."
        : timedOut
          ? timeoutMessage
          : offer
            ? baseToolMsg
            : parsedOutcome.ok ? "Operational proposal invalid." : parsedOutcome.reason;
      return {
        ok: false,
        adapterIdentity: this.identity,
        errorCode: wasCancelled ? "cancelled"
          : timedOut ? "timeout" : "malformed-adapter-output",
        message: partial ? `${message} Reported usage is partial.` : message,
        retryable: false,
        providerUsage: observed?.providerUsage ?? null,
        telemetry: {
          requestCount: execResult.requestCount,
          latencyMs: execResult.totalLatencyMs,
          httpStatus: response.status,
          providerRequestId: safeId(observed?.providerRequestId) ??
            safeId(response.headers["x-request-id"] ?? response.headers["request-id"]),
          streamed: isSseResponse,
          rawUsage: offer?reportCounters(observed?.rawUsage):observed?.rawUsage ?? null,
          ...(partial ? { usagePartial: true } : {}),
        },
      };
    }

    const parsed = parsedOutcome.parsed;
    const telemetry: ProviderCallTelemetry = {
      ...(prefixHint?{prefixHint}:{}),
      requestCount: execResult.requestCount,
      latencyMs: execResult.totalLatencyMs,
      httpStatus: response.status,
      providerRequestId: safeId(parsed.providerRequestId),
      streamed: isSseResponse,
      rawUsage: offer?reportCounters(parsed.rawUsage):parsed.rawUsage,
      ...(isSseResponse && parsed.rawUsage != null && (parsed.finishReason === null || signal?.aborted)
        ? { usagePartial: true } : {}),
    };

    // Streaming deltas are provisional. A complete JSON object can also arrive
    // with a length or filter stop, so validate completion before parsing a draft.
    const completed = this.profile.protocol === "anthropic"
      ? parsed.finishReason === "end_turn" || parsed.finishReason === "stop_sequence"
      : parsed.finishReason === "stop";
    if (!completed || !parsed.text.trim() || signal?.aborted) {
      const cancelled = signal?.aborted === true;
      return {
        ok: false,
        adapterIdentity: this.identity,
        errorCode: cancelled ? "cancelled" : "malformed-adapter-output",
        ...(!cancelled && parsed.finishReason===(this.profile.protocol==="anthropic"?"max_tokens":"length")
          ? {outputLimitReached:true} : {}),
        message: cancelled ? "Generation cancelled by operator."
          : !completed ? "Incomplete provider reply (missing or unsuccessful finish reason)."
          : "Provider returned an empty answer.",
        retryable: false,
        providerUsage: parsed.providerUsage,
        telemetry,
      };
    }

    if (request.mode === "conversation") {
      if (!isSseResponse) {
        streamHandlers?.onDelta(parsed.text);
        if (signal?.aborted) return cancelledReply(this.identity, parsed.providerUsage, telemetry);
      }
      return {
        ok: true,
        adapterIdentity: this.identity,
        output: {
          syntheticMock: false,
          message: parsed.text,
          draftClaim: null,
          capabilityProposals: [],
          expansionRequests: [],
          notes: parsed.notes,
        },
        providerUsage: parsed.providerUsage,
        telemetry,
      };
    }

    const domainParsed = assessmentCritique ? parseAssessmentCritiqueResponse(parsed.text, request) : assessmentStep
      ? compactAssessment ? parseAssessmentMenuResponse(parsed.text, request, parsed.notes) : parseAssessmentStepResponse(parsed.text, request, parsed.notes)
      : parseDomainReasoningResponse(parsed.text, parsed.notes);
    if (!domainParsed.ok) {
      return {
        ok: false,
        adapterIdentity: this.identity,
        errorCode: "malformed-adapter-output",
        message: domainParsed.reason,
        retryable: false,
        providerUsage: parsed.providerUsage,
        telemetry,
      };
    }

    return {
      ok: true,
      adapterIdentity: this.identity,
      output: domainParsed.output,
      providerUsage: parsed.providerUsage,
      telemetry,
    };
  }
}

export type ProviderModelDiscoveryResult =
  | {
      readonly ok: true;
      readonly source: "provider-api" | "profile-fallback";
      readonly models: readonly DiscoveredProviderModel[];
      readonly latencyMs: number;
      readonly note: string | null;
    }
  | {
      readonly ok: false;
      readonly errorCode: HalAdapterErrorCode;
      readonly message: string;
      readonly fallbackModels: readonly DiscoveredProviderModel[];
      readonly latencyMs: number;
    };

/**
 * Query a provider's `/models` endpoint through the same CHANDRA-gated transport.
 * Never fabricates live discovery: falls back to `profile.suggestedModels` with explicit
 * `source: "profile-fallback"` ONLY when the provider returns 404/405 for `/models`.
 */
export async function listProviderModels(input: {
  readonly profile: ProviderProfile;
  readonly transport: HalTransport;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly missionId: MissionId;
  readonly sleep?: (ms: number) => Promise<void>;
}): Promise<ProviderModelDiscoveryResult> {
  const profile = validateProviderProfile(input.profile);
  const fallbackModels: readonly DiscoveredProviderModel[] = (
    profile.suggestedModels ?? [profile.model]
  ).map((id) => ({ id, ownedBy: "profile-configured" }));

  const credential = resolveProfileCredential(profile, input.env);
  if (!credential.ok) {
    return {
      ok: false,
      errorCode: "auth-error",
      message: credential.reason,
      fallbackModels,
      latencyMs: 0,
    };
  }

  const url =
    profile.protocol === "anthropic"
      ? buildAnthropicModelsUrl(profile.baseUrl)
      : buildOpenAiModelsUrl(profile.baseUrl);

  const execResult = await executeWithRetries({
    request: {
      url,
      method: "GET",
      headers: buildRequestHeaders(profile, credential, false),
      body: null,
      timeoutMs: profile.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      metadata: {
        missionId: input.missionId,
        runId: null,
        conversationId: null,
        dataClass: "operator-conversation",
        model: profile.model,
        operation: "hal.models.list",
      },
    },
    transport: input.transport,
    maxRetries: profile.maxRetries ?? DEFAULT_PROVIDER_MAX_RETRIES,
    ...(input.sleep !== undefined ? { sleep: input.sleep } : {}),
  });

  if (!execResult.decision.ok) {
    return {
      ok: false,
      errorCode: execResult.decision.errorCode,
      message: execResult.decision.message,
      fallbackModels,
      latencyMs: execResult.totalLatencyMs,
    };
  }

  const response = execResult.decision.response;
  if (response.status === 404 || response.status === 405) {
    void response.body?.cancel().catch(() => {});
    return {
      ok: true,
      source: "profile-fallback",
      models: fallbackModels,
      latencyMs: execResult.totalLatencyMs,
      note: `Provider endpoint returned HTTP ${response.status} for model listing; showing non-live models configured in profile "${profile.id}".`,
    };
  }

  if (response.status < 200 || response.status >= 300) {
    await readBoundedResponseText(response, 4096).catch(()=>undefined);
    const classified = classifyHttpError(response.status, response.bodySignal);
    return {
      ok: false,
      errorCode: classified.errorCode,
      message: classified.message,
      fallbackModels,
      latencyMs: execResult.totalLatencyMs,
    };
  }

  let rawText: string;
  try {
    rawText = await readBoundedResponseText(response);
  } catch (err) {
    return {
      ok: false,
      errorCode: response.bodySignal?.aborted ? "timeout" : "malformed-adapter-output",
      message: err instanceof Error ? err.message : String(err),
      fallbackModels,
      latencyMs: execResult.totalLatencyMs,
    };
  }

  const parsed =
    profile.protocol === "anthropic"
      ? parseAnthropicModelsResponse(rawText)
      : parseOpenAiModelsResponse(rawText);

  if (!parsed.ok) {
    return {
      ok: false,
      errorCode: "malformed-adapter-output",
      message: parsed.reason,
      fallbackModels,
      latencyMs: execResult.totalLatencyMs,
    };
  }

  return {
    ok: true,
    source: "provider-api",
    models: parsed.models,
    latencyMs: execResult.totalLatencyMs,
    note: null,
  };
}
