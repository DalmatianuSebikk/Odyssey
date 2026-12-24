import { estimateTextUnits } from "../../ae35/estimator.ts";
import { UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS, type ProviderTokenUsage } from "../../contracts/index.ts";
import type { HalMessage } from "../types.ts";
import type {
  DiscoveredProviderModel,
  ParsedProviderTextResponse,
  ProviderParseFailure,
} from "./openai-compatible.ts";
import type { ProviderProfile } from "./profile.ts";
import { mergeUsageEvents, parseSseStream } from "./sse.ts";
import { MAX_PROVIDER_RESPONSE_BYTES } from "./transport.ts";

export const ANTHROPIC_COMPATIBLE_OVERLAP_SEMANTICS =
  "anthropic: input = uncachedInput + cacheRead + cacheWrite; output is completion tokens" as const;

export const ANTHROPIC_API_VERSION = "2023-06-01" as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asNonNegInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export function buildAnthropicMessagesUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (trimmed.endsWith("/messages")) {
    return trimmed;
  }
  if (trimmed.endsWith("/v1")) {
    return `${trimmed}/messages`;
  }
  return `${trimmed}/v1/messages`;
}

export function buildAnthropicModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (trimmed.endsWith("/v1/messages")) {
    return `${trimmed.slice(0, -"/messages".length)}/models`;
  }
  if (trimmed.endsWith("/v1")) {
    return `${trimmed}/models`;
  }
  return `${trimmed}/v1/models`;
}

interface AnthropicBodyInput {
  readonly profile: ProviderProfile;
  readonly messages: readonly HalMessage[];
  readonly stream: boolean;
  readonly outputReservation?: number;
  readonly generationWindow?: number | null;
}

/** Assemble the envelope first so utility schemas and any continuation are measured too. */
export function anthropicEnvelope(input: AnthropicBodyInput): string {
  const systemParts: string[] = [];
  const conversationMessages: Array<{ role: "user" | "assistant"; content: string }> = [];

  for (const msg of input.messages) {
    if (msg.role === "system") {
      systemParts.push(msg.content);
    } else {
      conversationMessages.push({
        role: msg.role === "operator" ? "user" : "assistant",
        content: msg.content,
      });
    }
  }

  const extra = input.profile.extraBody ?? {};
  const payload: Record<string, unknown> = {
    ...extra,
    model: input.profile.model,
    messages: conversationMessages,
    stream: input.stream,
  };
  if (systemParts.length > 0) {
    payload["system"] = systemParts.join("\n\n");
  }
  return JSON.stringify(payload);
}

/** Messages requires max_tokens. Use the remaining estimated window unless a
 * smaller maximum was specified. An explicit maximum takes precedence over
 * the fallback estimate when no verified window is available. */
export function finalizeAnthropicBody(body: string, input: Pick<AnthropicBodyInput,
  "profile" | "generationWindow" | "outputReservation">): string {
  const payload = JSON.parse(body) as Record<string, unknown>;
  const window = input.generationWindow === undefined ? input.profile.contextWindowTokens : input.generationWindow;
  const explicit = Math.min(input.outputReservation ?? Infinity,
    typeof payload.max_tokens === "number" ? payload.max_tokens : Infinity);
  delete payload.max_tokens;
  const estimate = estimateTextUnits(JSON.stringify(payload));
  const thinking = payload.thinking;
  const thinkingBudget =
    thinking && typeof thinking === "object" && "budget_tokens" in thinking &&
    typeof thinking.budget_tokens === "number" && Number.isSafeInteger(thinking.budget_tokens) && thinking.budget_tokens > 0
      ? thinking.budget_tokens
      : 0;
  let available: number;
  if (window == null) {
    if (Number.isFinite(explicit)) {
      available = explicit;
    } else {
      const fallbackRemaining = UNKNOWN_PROVIDER_FALLBACK_CAPACITY_TOKENS - estimate;
      // When the provider window is unknown (not explicitly declared), large tool schemas /
      // history can exceed the 16k conservative fallback even though real models support 128k-200k.
      // Use a generous 16k completion ceiling so reasoning models (thinking + tool calls) don't truncate mid-tool.
      available = fallbackRemaining > Math.max(4096, thinkingBudget)
        ? fallbackRemaining
        : Math.max(16384, thinkingBudget + 4096);
    }
  } else {
    available = window - estimate;
  }
  const maximum = Math.min(explicit, available);
  if (!Number.isSafeInteger(maximum) || maximum <= 0) {
    throw new RangeError("No estimated room for a reply. Check the context window or reduce the input.");
  }
  if (thinking && typeof thinking === "object" && "budget_tokens" in thinking) {
    const budget = thinking.budget_tokens;
    if (typeof budget !== "number" || !Number.isSafeInteger(budget) || budget <= 0 || budget >= maximum) {
      throw new RangeError("Thinking budget must be a positive integer below the completion limit of "+maximum+".");
    }
  }
  payload.max_tokens = maximum;
  return JSON.stringify(payload);
}

export function buildAnthropicMessagesBody(input: AnthropicBodyInput): string {
  return finalizeAnthropicBody(anthropicEnvelope(input), input);
}

export function extractAnthropicUsage(rawUsage: unknown): {
  readonly usage: Partial<ProviderTokenUsage> | null;
  readonly raw: unknown | null;
} {
  if (!isPlainObject(rawUsage)) {
    return { usage: null, raw: null };
  }
  const uncachedInput = asNonNegInt(rawUsage["input_tokens"]);
  const cacheRead = asNonNegInt(rawUsage["cache_read_input_tokens"]);
  const cacheWrite = asNonNegInt(rawUsage["cache_creation_input_tokens"]);
  const output = asNonNegInt(rawUsage["output_tokens"]);

  if (
    uncachedInput === null &&
    cacheRead === null &&
    cacheWrite === null &&
    output === null
  ) {
    return { usage: null, raw: rawUsage };
  }

  // Missing cache categories cannot be treated as known zeroes.
  const total = uncachedInput !== null && cacheRead !== null && cacheWrite !== null
    ? uncachedInput + cacheRead + cacheWrite
    : null;
  const input = Number.isSafeInteger(total) ? total : null;

  return {
    usage: {
      input,
      uncachedInput,
      cacheRead,
      cacheWrite,
      output,
      reasoning: null,
      overlapSemantics: ANTHROPIC_COMPATIBLE_OVERLAP_SEMANTICS,
    },
    raw: rawUsage,
  };
}

export function parseAnthropicMessagesResponse(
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
      reason: `Anthropic-compatible response was not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isPlainObject(doc)) {
    return { ok: false, reason: "Anthropic-compatible response root must be a JSON object." };
  }
  const providerRequestId =
    (typeof doc["id"] === "string" ? doc["id"] : null) ??
    responseHeaders["request-id"] ??
    responseHeaders["x-request-id"] ??
    null;
  const { usage, raw } = extractAnthropicUsage(doc["usage"]);
  const observed = { providerRequestId, providerUsage: usage, rawUsage: raw };
  const content = doc["content"];
  if (doc["error"] != null || (doc["role"] !== undefined && doc["role"] !== "assistant")) {
    return { ok: false, observed, reason: "Expected an Anthropic-compatible assistant message." };
  }
  if (!Array.isArray(content)) {
    return { ok: false, observed, reason: "Anthropic-compatible response did not contain content[]." };
  }
  const parts: string[] = [];
  const thinkingParts: string[] = [];
  const notes: string[] = [];
  for (const block of content) {
    if (isPlainObject(block) && block["type"] === "text" && typeof block["text"] === "string") {
      parts.push(block["text"]);
    } else if (isPlainObject(block) && (block["type"] === "thinking" || block["type"] === "redacted_thinking")) {
      if (block["type"] === "thinking" && typeof block["thinking"] === "string" && block["thinking"].length > 0) {
        thinkingParts.push(block["thinking"]);
      }
      notes.push("Provider returned a thinking content block alongside assistant text.");
    } else {
      return { ok: false, observed, reason: "Unsupported or malformed Anthropic content block." };
    }
  }
  const finishReason =
    typeof doc["stop_reason"] === "string" ? doc["stop_reason"] : null;

  return {
    ok: true,
    parsed: {
      text: parts.join(""),
      ...(thinkingParts.length > 0 ? { thinking: thinkingParts.join("\n") } : {}),
      providerRequestId,
      providerUsage: usage,
      rawUsage: raw,
      finishReason,
      notes,
    },
  };
}

export async function parseAnthropicMessagesStream(input: {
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
  readonly maxBytes?: number;
}): Promise<
  | { readonly ok: true; readonly parsed: ParsedProviderTextResponse }
  | ProviderParseFailure
> {
  const chunks: string[] = [];
  const thinkingChunks: string[] = [];
  type StreamBlock =
    | { readonly kind: "text"; text: string }
    | { readonly kind: "thinking"; thinking: string; signature: string }
    | { readonly kind: "redacted_thinking"; data: unknown }
    | { readonly kind: "tool_use"; id: string; name: string; initialInput: unknown; partialJson: string };
  const streamBlocks: StreamBlock[] = [];
  let activeBlock: StreamBlock | null = null;
  let toolUseCount = 0;
  let providerRequestId: string | null =
    input.responseHeaders["request-id"] ?? input.responseHeaders["x-request-id"] ?? null;
  let finishReason: string | null = null;
  let sawThinking = false;
  let started = false;
  let stopped = false;
  let blockType: string | null = null;
  let nextIndex = 0;
  let bareIndex: number | null = null;

  function append(text: string) {
    if (!text) return;
    chunks.push(text);
    input.onActivity?.({ phase: "responding", chars: text.length });
    if (toolUseCount === 0) input.onDelta(text);
  }

  const rawUsageEvents: Record<string, unknown>[] = [];
  function observed() {
    const merged = mergeUsageEvents(rawUsageEvents);
    return {
      providerRequestId,
      providerUsage: extractAnthropicUsage(merged).usage,
      rawUsage: rawUsageEvents.length > 0 ? rawUsageEvents : null,
    };
  }

  try {
    await parseSseStream(input.stream, {
      maxBytes: input.maxBytes ?? MAX_PROVIDER_RESPONSE_BYTES,
      onEvent: (event) => {
        const trimmed = event.data.trim();
        if (trimmed === "" && event.event !== "error") {
          return;
        }
        let doc: unknown;
        try {
          doc = JSON.parse(trimmed);
        } catch (err) {
          throw new Error(`Malformed JSON in Anthropic-compatible SSE event: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (!isPlainObject(doc)) {
          throw new Error("Anthropic-compatible SSE event was not a JSON object.");
        }
        const eventType =
          (typeof doc["type"] === "string" ? doc["type"] : null) ?? event.event;

        if (stopped) throw new Error("Unexpected data after Anthropic message_stop.");
        if (isPlainObject(doc["usage"])) rawUsageEvents.push(doc["usage"]);
        if (eventType === "error" || event.event === "error" || doc["error"] != null) {
          const errObj = isPlainObject(doc["error"]) ? doc["error"] : null;
          throw new Error(
            (errObj && typeof errObj["message"] === "string" ? errObj["message"] : null) ??
            "Provider reported an error during Anthropic SSE streaming.");
        }

        if (eventType === "ping") return;
        if (eventType === "message_stop") {
          if (finishReason === null) throw new Error("Anthropic message ended before a finish reason.");
          stopped = true;
          return;
        }
        if (eventType === "message_start") {
          const msg = doc["message"];
          if (started || !isPlainObject(msg) || (msg["role"] !== undefined && msg["role"] !== "assistant")) {
            throw new Error("Expected one Anthropic assistant message.");
          }
          started = true;
          if (providerRequestId === null && typeof msg["id"] === "string") {
            providerRequestId = msg["id"];
          }
          if (isPlainObject(msg["usage"])) {
            rawUsageEvents.push(msg["usage"]);
          }
          if (msg["stop_reason"] != null ||
            (msg["content"] !== undefined && (!Array.isArray(msg["content"]) || msg["content"].length > 0))) {
            throw new Error("Anthropic message_start must precede content and completion.");
          }
          return;
        }

        started = true;
        if (eventType === "message_delta") {
          const reason = isPlainObject(doc["delta"]) ? doc["delta"]["stop_reason"] : null;
          if (reason != null) {
            if (blockType !== null || finishReason !== null || typeof reason !== "string") {
              throw new Error("Expected a single Anthropic finish reason after the last block.");
            }
            finishReason = reason;
          }
          return;
        }
        if (finishReason !== null) throw new Error("Unexpected content after Anthropic finish reason.");
        if (eventType === "content_block_start") {
          const block = doc["content_block"];
          if (bareIndex !== null || blockType !== null || doc["index"] !== nextIndex || !isPlainObject(block)) {
            throw new Error("Malformed Anthropic block start.");
          }
          if (block["type"] === "text" && typeof block["text"] === "string") {
            blockType = "text";
            activeBlock = { kind: "text", text: block["text"] };
            streamBlocks.push(activeBlock);
            append(block["text"]);
          } else if (block["type"] === "thinking" || block["type"] === "redacted_thinking") {
            blockType = block["type"];
            sawThinking = true;
            if (block["type"] === "thinking") {
              const initialThinking = typeof block["thinking"] === "string" ? block["thinking"] : "";
              const initialSignature = typeof block["signature"] === "string" ? block["signature"] : "";
              activeBlock = { kind: "thinking", thinking: initialThinking, signature: initialSignature };
              streamBlocks.push(activeBlock);
              if (initialThinking.length > 0) {
                thinkingChunks.push(initialThinking);
                input.onActivity?.({ phase: "thinking", chars: initialThinking.length });
                input.onThinking?.(initialThinking);
              }
            } else {
              activeBlock = { kind: "redacted_thinking", data: block["data"] };
              streamBlocks.push(activeBlock);
            }
          } else if (
            input.allowToolCalls &&
            block["type"] === "tool_use" &&
            typeof block["id"] === "string" &&
            typeof block["name"] === "string"
          ) {
            blockType = "tool_use";
            toolUseCount += 1;
            activeBlock = {
              kind: "tool_use",
              id: block["id"],
              name: block["name"],
              initialInput: block["input"],
              partialJson: "",
            };
            streamBlocks.push(activeBlock);
            input.onActivity?.({
              phase: "tool-call",
              chars: block["name"].length,
              ...(block["name"] ? { toolName: block["name"] } : {}),
            });
          } else {
            throw new Error("Unsupported Anthropic content block.");
          }
          return;
        }
        if (eventType === "content_block_stop") {
          if (blockType === null || doc["index"] !== nextIndex) throw new Error("Unexpected Anthropic block stop.");
          blockType = null;
          activeBlock = null;
          nextIndex++;
          return;
        }
        if (eventType === "content_block_delta") {
          const delta = doc["delta"];
          if (!isPlainObject(delta)) throw new Error("Malformed Anthropic content delta.");
          // Gateways may omit block boundaries for the entire response. Bare
          // deltas stay on the current block or advance by one, starting at 0.
          if (blockType === null) {
            const index = doc["index"] === undefined ? bareIndex ?? 0 : doc["index"];
            const nextBareIndex = bareIndex === null ? 0 : bareIndex + 1;
            if (nextIndex !== 0 || typeof index !== "number" || (index !== bareIndex && index !== nextBareIndex)) {
              throw new Error("Unexpected Anthropic delta outside a declared block.");
            }
            bareIndex = index;
          } else if (doc["index"] !== nextIndex) {
            throw new Error("Anthropic delta does not match the declared block.");
          }
          if (delta["type"] === "text_delta" && typeof delta["text"] === "string" &&
              (blockType === null || blockType === "text")) {
            if (activeBlock?.kind === "text") activeBlock.text += delta["text"];
            append(delta["text"]);
          } else if ((delta["type"] === "thinking_delta" || delta["type"] === "signature_delta") &&
                     (blockType === null || blockType === "thinking")) {
            sawThinking = true;
            if (delta["type"] === "thinking_delta" && typeof delta["thinking"] === "string" && delta["thinking"].length > 0) {
              if (activeBlock?.kind === "thinking") activeBlock.thinking += delta["thinking"];
              thinkingChunks.push(delta["thinking"]);
              input.onActivity?.({ phase: "thinking", chars: delta["thinking"].length });
              input.onThinking?.(delta["thinking"]);
            } else if (delta["type"] === "signature_delta" && typeof delta["signature"] === "string") {
              if (activeBlock?.kind === "thinking") activeBlock.signature += delta["signature"];
            }
          } else if (
            input.allowToolCalls &&
            delta["type"] === "input_json_delta" &&
            typeof delta["partial_json"] === "string" &&
            blockType === "tool_use" &&
            activeBlock?.kind === "tool_use"
          ) {
            activeBlock.partialJson += delta["partial_json"];
            if (delta["partial_json"].length > 0) {
              input.onActivity?.({
                phase: "tool-call",
                chars: delta["partial_json"].length,
                ...(activeBlock.name ? { toolName: activeBlock.name } : {}),
              });
            }
          } else if (delta["type"] !== "citations_delta" || blockType !== "text") {
            throw new Error("Unexpected Anthropic content delta.");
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

  let toolCallPayload: string | undefined;
  if (input.allowToolCalls && toolUseCount > 0) {
    const reconstructedContent: Record<string, unknown>[] = [];
    for (const block of streamBlocks) {
      if (block.kind === "text") {
        if (block.text.length > 0) reconstructedContent.push({ type: "text", text: block.text });
      } else if (block.kind === "thinking") {
        reconstructedContent.push({
          type: "thinking",
          thinking: block.thinking,
          ...(block.signature ? { signature: block.signature } : {}),
        });
      } else if (block.kind === "redacted_thinking") {
        reconstructedContent.push({ type: "redacted_thinking", data: block.data });
      } else if (block.kind === "tool_use") {
        let parsedInput: unknown = block.initialInput;
        if (block.partialJson.trim().length > 0) {
          try {
            parsedInput = JSON.parse(block.partialJson);
          } catch {
            return {
              ok: false,
              reason: `Malformed streamed Anthropic tool_use input JSON for ${block.name}.`,
              observed: observed(),
            };
          }
        } else if (parsedInput === undefined) {
          parsedInput = {};
        }
        reconstructedContent.push({
          type: "tool_use",
          id: block.id,
          name: block.name,
          input: parsedInput,
        });
      }
    }
    toolCallPayload = JSON.stringify({
      id: providerRequestId ?? undefined,
      role: "assistant",
      stop_reason: finishReason ?? "tool_use",
      content: reconstructedContent,
      usage: mergeUsageEvents(rawUsageEvents),
    });
  }

  return {
    ok: true,
    parsed: {
      text: chunks.join(""),
      ...(thinkingChunks.length > 0 ? { thinking: thinkingChunks.join("") } : {}),
      ...(toolCallPayload !== undefined ? { toolCallPayload } : {}),
      ...observed(),
      finishReason,
      notes: sawThinking ? ["Provider emitted thinking_delta blocks during SSE streaming."] : [],
    },
  };
}

export function parseAnthropicModelsResponse(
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
      reason: `Anthropic models response was not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isPlainObject(doc) || !Array.isArray(doc["data"])) {
    return { ok: false, reason: "Anthropic models response did not contain a data[] array." };
  }
  const models: DiscoveredProviderModel[] = [];
  for (const item of doc["data"]) {
    if (isPlainObject(item) && typeof item["id"] === "string" && item["id"].trim().length > 0) {
      models.push({
        id: item["id"].trim(),
        ownedBy: typeof item["display_name"] === "string" ? item["display_name"] : null,
      });
    }
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return { ok: true, models };
}
