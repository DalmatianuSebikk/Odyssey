import type { ProviderTokenUsage } from "../../contracts/index.ts";
import type { HalMessage } from "../types.ts";
import type { ProviderProfile } from "./profile.ts";
import { mergeUsageEvents, parseSseStream } from "./sse.ts";
import { MAX_PROVIDER_RESPONSE_BYTES } from "./transport.ts";

export const OPENAI_COMPATIBLE_OVERLAP_SEMANTICS =
  "openai: input includes cacheRead; output includes reasoning" as const;

export interface ParsedProviderTextResponse {
  readonly text: string;
  readonly thinking?: string;
  readonly toolCallPayload?: string;
  readonly providerRequestId: string | null;
  readonly providerUsage: Partial<ProviderTokenUsage> | null;
  readonly rawUsage: unknown | null;
  readonly finishReason: string | null;
  readonly notes: readonly string[];
}

export interface ProviderParseFailure {
  readonly ok: false;
  readonly reason: string;
  readonly observed?: Pick<ParsedProviderTextResponse, "providerRequestId" | "providerUsage" | "rawUsage">;
}

export interface DiscoveredProviderModel {
  readonly id: string;
  readonly ownedBy: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asNonNegInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export function buildOpenAiChatUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

export function buildOpenAiModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) {
    return `${trimmed.slice(0, -"/chat/completions".length)}/models`;
  }
  return `${trimmed}/models`;
}

function mapRole(role: HalMessage["role"]): "system" | "user" | "assistant" {
  return role === "operator" ? "user" : role;
}

export function buildOpenAiChatBody(input: {
  readonly profile: ProviderProfile;
  readonly messages: readonly HalMessage[];
  readonly stream: boolean;
  readonly outputReservation?: number;
  readonly jsonMode?: boolean;
}): string {
  const payload: Record<string, unknown> = {
    ...(input.profile.extraBody ?? {}),
    model: input.profile.model,
    messages: input.messages.map((m) => ({
      role: mapRole(m.role),
      content: m.content,
    })),
    stream: input.stream,
  };
  if (input.outputReservation !== undefined) {
    // Respect the operator's chosen alias, OpenAI reasoning models requiring max_completion_tokens,
    // and any smaller model-specific cap.
    const openaiReasoning = payload.max_tokens === undefined &&
      /^https:\/\/api\.openai\.com(?:\/|$)/i.test(input.profile.baseUrl) &&
      /^(?:o[134](?:[-.]|$)|gpt-5(?:[-.]|$))/i.test(input.profile.model);
    const field = payload.max_completion_tokens !== undefined || openaiReasoning ? "max_completion_tokens" : "max_tokens";
    const configured = payload[field];
    payload[field] = typeof configured === "number" && Number.isSafeInteger(configured) && configured > 0
      ? Math.min(configured, input.outputReservation)
      : input.outputReservation;
  }
  if (input.stream && input.profile.includeStreamUsage === true) {
    payload["stream_options"] = { include_usage: true };
  }
  if (input.jsonMode && payload["response_format"] === undefined) {
    // Keep domain-reasoning prompt self-contained without forcing response_format
    // on gateways that reject json_object unless the profile opted in via extraBody.
  }
  return JSON.stringify(payload);
}

export function extractOpenAiUsage(rawUsage: unknown): {
  readonly usage: Partial<ProviderTokenUsage> | null;
  readonly raw: unknown | null;
} {
  if (!isPlainObject(rawUsage)) {
    return { usage: null, raw: null };
  }
  const input = asNonNegInt(rawUsage["prompt_tokens"]);
  const output = asNonNegInt(rawUsage["completion_tokens"]);
  const promptDetails = isPlainObject(rawUsage["prompt_tokens_details"])
    ? rawUsage["prompt_tokens_details"]
    : null;
  const completionDetails = isPlainObject(rawUsage["completion_tokens_details"])
    ? rawUsage["completion_tokens_details"]
    : null;

  const reported = promptDetails ? asNonNegInt(promptDetails["cached_tokens"]) : null;
  const cacheRead = reported!==null && input!==null && reported>input ? null : reported;
  const cacheWrite = promptDetails
    ? asNonNegInt(promptDetails["cache_creation_tokens"])
    : null;
  const reasoning = completionDetails
    ? asNonNegInt(completionDetails["reasoning_tokens"])
    : null;
  const uncachedInput =
    input !== null && cacheRead !== null ? input - cacheRead : null;

  if (
    input === null &&
    output === null &&
    cacheRead === null &&
    cacheWrite === null &&
    reasoning === null
  ) {
    return { usage: null, raw: rawUsage };
  }

  return {
    usage: {
      input,
      uncachedInput,
      cacheRead,
      cacheWrite,
      output,
      reasoning,
      overlapSemantics: OPENAI_COMPATIBLE_OVERLAP_SEMANTICS,
    },
    raw: rawUsage,
  };
}

function extractMessageText(message: Record<string, unknown>, allowEmpty: boolean, allowToolCalls = false): string | null {
  const calls = message["tool_calls"];
  if ((message["role"] !== undefined && message["role"] !== "assistant") ||
      (!allowToolCalls && calls != null && (!Array.isArray(calls) || calls.length > 0)) ||
      message["function_call"] != null || message["refusal"] != null) return null;
  const content = message["content"];
  if (allowEmpty && content == null) return "";
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (!isPlainObject(part)) return null;
      const type = part["type"];
      if (type === "reasoning" || type === "thinking" || type === "redacted_thinking") continue;
      if ((type !== "text" && type !== "output_text") || typeof part["text"] !== "string") return null;
      parts.push(part["text"]);
    }
    return parts.join("");
  }
  return null;
}

export function parseOpenAiChatResponse(
  rawJson: string,
  responseHeaders: Readonly<Record<string, string>>,
):
  | { readonly ok: true; readonly parsed: ParsedProviderTextResponse }
  | ProviderParseFailure {
  let doc: unknown;
  try {
    doc = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      reason: `OpenAI-compatible response was not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isPlainObject(doc)) {
    return { ok: false, reason: "OpenAI-compatible response root must be a JSON object." };
  }
  const providerRequestId =
    (typeof doc["id"] === "string" ? doc["id"] : null) ??
    responseHeaders["x-request-id"] ??
    null;
  const { usage, raw } = extractOpenAiUsage(doc["usage"]);
  const observed = { providerRequestId, providerUsage: usage, rawUsage: raw };
  const choices = doc["choices"];
  if (!Array.isArray(choices) || choices.length === 0 || !isPlainObject(choices[0])) {
    return { ok: false, observed, reason: "OpenAI-compatible response did not contain choices[0]." };
  }
  const firstChoice = choices[0];
  if (choices.length !== 1 || (firstChoice["index"] !== undefined && firstChoice["index"] !== 0)) {
    return { ok: false, observed, reason: "Expected exactly one OpenAI-compatible choice at index 0." };
  }
  const message = firstChoice["message"];
  if (!isPlainObject(message)) {
    return { ok: false, observed, reason: "OpenAI-compatible response choices[0].message is missing." };
  }
  // A reasoning-only cutoff can consume the whole output allowance. Keep its
  // finish reason and usage so the adapter can report an incomplete response.
  const text = doc["error"] == null ? extractMessageText(message, firstChoice["finish_reason"] === "length") : null;
  if (text === null) {
    return {
      ok: false, observed,
      reason: "OpenAI-compatible response choices[0].message.content was not text.",
    };
  }

  const notes: string[] = [];
  const thinkingText =
    typeof message["reasoning_content"] === "string" && message["reasoning_content"].trim().length > 0
      ? message["reasoning_content"]
      : typeof message["reasoning"] === "string" && message["reasoning"].trim().length > 0
        ? message["reasoning"]
        : undefined;
  if (
    typeof message["reasoning_content"] === "string" &&
    message["reasoning_content"].trim().length > 0
  ) {
    notes.push("Provider returned separate reasoning_content alongside assistant content.");
  }

  const finishReason =
    typeof firstChoice["finish_reason"] === "string" ? firstChoice["finish_reason"] : null;

  return {
    ok: true,
    parsed: {
      text,
      ...(thinkingText !== undefined ? { thinking: thinkingText } : {}),
      providerRequestId,
      providerUsage: usage,
      rawUsage: raw,
      finishReason,
      notes,
    },
  };
}

export async function parseOpenAiChatStream(input: {
  readonly stream: ReadableStream<Uint8Array>;
  readonly responseHeaders: Readonly<Record<string, string>>;
  readonly onDelta: (delta: string) => void;
  readonly onThinking?: (delta: string) => void;
  readonly onActivity?: (event: {
    readonly phase: "thinking" | "tool-call" | "responding";
    readonly chars: number;
    readonly toolName?: string;
  }) => void;
  readonly allowToolCalls?: boolean;
  readonly includeReasoningInToolPayload?: boolean;
  readonly maxBytes?: number;
}): Promise<
  | { readonly ok: true; readonly parsed: ParsedProviderTextResponse }
  | ProviderParseFailure
> {
  const chunks: string[] = [];
  const reasoningChunks: string[] = [];
  const toolCalls = new Map<number, { id: string; type: string; name: string; arguments: string }>();
  let providerRequestId: string | null = input.responseHeaders["x-request-id"] ?? null;
  const usageEvents: Record<string, unknown>[] = [];
  let finishReason: string | null = null;
  let sawReasoningContent = false;
  let done = false;
  let completionId: string | null = null;

  function observed() {
    // Counts are cumulative. Preserve the last value reported for each field
    // and retain the original payloads rather than summing overlapping events.
    const merged = mergeUsageEvents(usageEvents);
    return {
      providerRequestId,
      providerUsage: extractOpenAiUsage(merged).usage,
      rawUsage: usageEvents.length > 1 ? usageEvents : usageEvents[0] ?? null,
    };
  }

  try {
    await parseSseStream(input.stream, {
      maxBytes: input.maxBytes ?? MAX_PROVIDER_RESPONSE_BYTES,
      onEvent: (event) => {
        const trimmed = event.data.trim();
        if (trimmed === "" && event.event !== "error") return;
        if (done) throw new Error("Unexpected data after OpenAI-compatible stream ended.");
        if (trimmed === "[DONE]" && event.event !== "error") {
          done = true;
          return;
        }
        let doc: unknown;
        try {
          doc = JSON.parse(trimmed);
        } catch (err) {
          throw new Error(`Malformed JSON in OpenAI-compatible SSE chunk: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (!isPlainObject(doc)) {
          throw new Error("OpenAI-compatible SSE chunk was not a JSON object.");
        }
        if (typeof doc["id"] === "string") {
          if (completionId !== null && completionId !== doc["id"]) throw new Error("Mixed completion IDs.");
          completionId = doc["id"];
          providerRequestId ??= completionId;
        }
        if (isPlainObject(doc["usage"])) usageEvents.push(doc["usage"]);
        if (event.event === "error" || doc["error"] != null) {
          throw new Error(isPlainObject(doc["error"]) && typeof doc["error"]["message"] === "string"
            ? doc["error"]["message"]
            : "Provider reported an error during SSE streaming.");
        }
        const choices = doc["choices"];
        if (!Array.isArray(choices) && !(choices === undefined && isPlainObject(doc["usage"]))) {
          throw new Error("Missing OpenAI-compatible SSE choices.");
        }
        if (Array.isArray(choices) && choices.length > 0) {
          const choice = choices[0];
          if (choices.length !== 1 || !isPlainObject(choice) ||
            (choice["index"] !== undefined && choice["index"] !== 0)) {
            throw new Error("Expected one OpenAI-compatible choice at index 0 with a single finish reason.");
          }
          if (finishReason !== null) {
            // Some OpenAI-compatible gateways (OpenRouter, vLLM, DeepSeek, Gemini) emit a trailing
            // usage chunk with an empty choice delta after finish_reason. Reject any replaced finish
            // reason, late tool calls, reasoning, or additional text.
            const delta = choice["delta"];
            const emptyDelta =
              delta == null ||
              (isPlainObject(delta) &&
                extractMessageText(delta, true, false) === "" &&
                !(typeof delta["reasoning_content"] === "string" && delta["reasoning_content"].length > 0) &&
                !(typeof delta["reasoning"] === "string" && delta["reasoning"].length > 0));
            if (choice["finish_reason"] != null || !emptyDelta || "message" in choice) {
              throw new Error("Expected one OpenAI-compatible choice at index 0 with a single finish reason.");
            }
            return;
          }
          if ("message" in choice) {
            throw new Error("OpenAI-compatible SSE choices cannot contain a complete message.");
          }
          if (choice["finish_reason"] != null && typeof choice["finish_reason"] !== "string") {
            throw new Error("Invalid OpenAI-compatible finish reason.");
          }
          if (typeof choice["finish_reason"] === "string" && choice["finish_reason"].length > 0) {
            finishReason = choice["finish_reason"];
          }
          const delta = choice["delta"];
          if (isPlainObject(delta)) {
            const reasoning =
              typeof delta["reasoning_content"] === "string" && delta["reasoning_content"].length > 0
                ? delta["reasoning_content"]
                : typeof delta["reasoning"] === "string" && delta["reasoning"].length > 0
                  ? delta["reasoning"]
                  : null;
            if (reasoning !== null) {
              sawReasoningContent = true;
              reasoningChunks.push(reasoning);
              input.onActivity?.({ phase: "thinking", chars: reasoning.length });
              input.onThinking?.(reasoning);
            }
            if (input.allowToolCalls && Array.isArray(delta["tool_calls"])) {
              for (const rawCall of delta["tool_calls"]) {
                if (!isPlainObject(rawCall)) throw new Error("Malformed streamed tool call.");
                const idx = typeof rawCall["index"] === "number" && Number.isSafeInteger(rawCall["index"]) && rawCall["index"] >= 0
                  ? rawCall["index"]
                  : (!(typeof rawCall["id"] === "string" && rawCall["id"]) && toolCalls.size > 0
                      ? Math.max(...toolCalls.keys())
                      : toolCalls.size);
                const entry = toolCalls.get(idx) ?? { id: "", type: "function", name: "", arguments: "" };
                let toolDeltaChars = 0;
                if (typeof rawCall["id"] === "string" && rawCall["id"]) {
                  entry.id = rawCall["id"];
                  toolDeltaChars += rawCall["id"].length;
                }
                if (typeof rawCall["type"] === "string" && rawCall["type"]) entry.type = rawCall["type"];
                if (isPlainObject(rawCall["function"])) {
                  if (typeof rawCall["function"]["name"] === "string") {
                    entry.name += rawCall["function"]["name"];
                    toolDeltaChars += rawCall["function"]["name"].length;
                  }
                  if (typeof rawCall["function"]["arguments"] === "string") {
                    entry.arguments += rawCall["function"]["arguments"];
                    toolDeltaChars += rawCall["function"]["arguments"].length;
                  }
                }
                toolCalls.set(idx, entry);
                if (toolDeltaChars > 0) {
                  input.onActivity?.({
                    phase: "tool-call",
                    chars: toolDeltaChars,
                    ...(entry.name ? { toolName: entry.name } : {}),
                  });
                }
              }
            }
            const text = extractMessageText(delta, true, input.allowToolCalls);
            if (text === null) throw new Error("Expected an assistant text delta.");
            if (text.length > 0) {
              chunks.push(text);
              input.onActivity?.({ phase: "responding", chars: text.length });
              // Stream visible text live whenever no tool call has started in this round so long
              // final reports/artifacts appear token-by-token instead of blacking out until done.
              if (toolCalls.size === 0) input.onDelta(text);
            }
          } else if (delta != null || finishReason === null) {
            throw new Error("Missing OpenAI-compatible delta.");
          }
        }
      },
    });
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
      observed: observed(),
    };
  }

  const thinking = reasoningChunks.length > 0 ? reasoningChunks.join("") : undefined;
  let toolCallPayload: string | undefined;
  if (input.allowToolCalls && toolCalls.size > 0) {
    const ordered = [...toolCalls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, call], idx) => ({
        id: call.id || `call_${idx + 1}`,
        type: call.type || "function",
        function: { name: call.name, arguments: call.arguments || "{}" },
      }));
    toolCallPayload = JSON.stringify({
      id: providerRequestId ?? undefined,
      choices: [{
        index: 0,
        finish_reason: finishReason ?? "tool_calls",
        message: {
          role: "assistant",
          content: null,
          ...(input.includeReasoningInToolPayload && thinking !== undefined ? { reasoning_content: thinking } : {}),
          tool_calls: ordered,
        },
      }],
      usage: mergeUsageEvents(usageEvents),
    });
  }

  return {
    ok: true,
    parsed: {
      text: chunks.join(""),
      ...(thinking !== undefined ? { thinking } : {}),
      ...(toolCallPayload !== undefined ? { toolCallPayload } : {}),
      ...observed(),
      finishReason,
      notes: sawReasoningContent
        ? ["Provider emitted reasoning_content chunks during SSE streaming."]
        : [],
    },
  };
}

export function parseOpenAiModelsResponse(
  rawJson: string,
):
  | { readonly ok: true; readonly models: readonly DiscoveredProviderModel[] }
  | { readonly ok: false; readonly reason: string } {
  let doc: unknown;
  try {
    doc = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      reason: `Models response was not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isPlainObject(doc) || !Array.isArray(doc["data"])) {
    return { ok: false, reason: "Models response did not contain a data[] array." };
  }
  const models: DiscoveredProviderModel[] = [];
  for (const item of doc["data"]) {
    if (isPlainObject(item) && typeof item["id"] === "string" && item["id"].trim().length > 0) {
      models.push({
        id: item["id"].trim(),
        ownedBy: typeof item["owned_by"] === "string" ? item["owned_by"] : null,
      });
    }
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return { ok: true, models };
}
