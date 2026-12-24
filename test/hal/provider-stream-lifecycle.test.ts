import { expect, test } from "bun:test";
import { aggregateUsageRecords, createUsageRecord } from "../../src/ae35/usage.ts";
import {
  createFetchHalTransport,
  listProviderModels,
  ProviderHalAdapter,
  resolveProviderProfile,
  type HalTransport,
  type ProviderProfile,
} from "../../src/hal/index.ts";

const profile = resolveProviderProfile({ profileId: "local-openai" });
const request = {
  mode: "conversation", missionId: "general", runId: null,
  messages: [{ role: "operator", content: "Hello" }],
} as const;
const event = (doc: unknown) => `data: ${JSON.stringify(doc)}\n\n`;
const choice = (index: number, content: string, finish_reason: string | null) =>
  ({ index, delta: { content }, finish_reason });
const usage = { prompt_tokens: 120, completion_tokens: 12 };
const part = event({ id: "p1", choices: [choice(0, "USD", null)], usage });

function setup(
  body: string,
  options: {
    stall?: boolean;
    status?: number;
    json?: boolean;
    timeoutMs?: number;
    settings?: Partial<ProviderProfile>;
  } = {},
) {
  const signals: AbortSignal[] = [];
  let cancelled = false;
  const fetchTransport = createFetchHalTransport({
    authorizeEgress: () => ({
      allowed: true, canonicalEndpoint: "https://fake.invalid", reason: "test", reasonCode: "test",
    }),
    fetchImpl: async (_url, init) => {
      signals.push(init!.signal!);
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          if (body) controller.enqueue(new TextEncoder().encode(body));
          if (!options.stall) controller.close();
        },
        cancel() { cancelled = true; },
      }), {
        status: options.status ?? 200,
        headers: { "content-type": options.json ? "application/json" : "text/event-stream" },
      });
    },
  });
  const transport: HalTransport = (req) => fetchTransport({
    ...req, timeoutMs: options.timeoutMs ?? 1000,
  });
  const adapter = new ProviderHalAdapter({
    profile: { ...profile, ...options.settings }, env: {}, transport,
  });
  return { adapter, signals, transport, cancelled: () => cancelled };
}

for (const json of [true, false]) {
  test(`deadline interrupts a stalled ${json ? "JSON" : "SSE"} body after headers`, async () => {
    const fake = setup(json ? "{" : part, { stall: true, json, timeoutMs: 20 });
    const result = await fake.adapter.stream(request, { onDelta() {} });
    expect(result).toMatchObject({ ok: false, errorCode: "timeout" });
    expect(fake.signals[0]?.aborted).toBe(true);
    expect(fake.cancelled()).toBe(true);
    if (!json) expect(result.providerUsage?.input).toBe(120);
  });
}

test("caller abort after the first token interrupts a pending body and preserves usage", async () => {
  const fake = setup(part, { stall: true });
  const caller = new AbortController();
  const result = await fake.adapter.stream(request, {
    signal: caller.signal, onDelta: () => caller.abort(),
  });
  expect(result).toMatchObject({ ok: false, errorCode: "cancelled" });
  expect(fake.signals[0]?.aborted).toBe(true);
  expect(fake.cancelled()).toBe(true);
  expect(result.providerUsage?.output).toBe(12);
});

test("normal EOF removes the caller abort listener", async () => {
  const fake = setup(event({ choices: [choice(0, "USD", "stop")] }));
  const caller = new AbortController();
  const result = await fake.adapter.stream(request, { signal: caller.signal, onDelta() {} });
  expect(result.ok).toBe(true);
  caller.abort();
  expect(fake.signals[0]?.aborted).toBe(false);
});

test("model discovery cancels an unread fallback response", async () => {
  const fake = setup("", { status: 404, stall: true });
  await listProviderModels({ transport: fake.transport, profile, missionId: "general", env: {} });
  expect(fake.cancelled()).toBe(true);
});

test("a request for multiple choices is refused before dispatch", async () => {
  const fake = setup(part, { settings: { extraBody: { n: 2 } } });
  const result = await fake.adapter.stream(request, { onDelta() {} });
  expect(result).toMatchObject({ ok: false, errorCode: "invalid-request" });
  expect(fake.signals).toHaveLength(0);
});

const cutoff = choice(0, "USD", "length");
const second = choice(1, "EUR", "stop");
for (const [name, body] of [
  ["switched index", event({ choices: [cutoff] }) + event({ choices: [second] })],
  ["mixed alternatives", event({ choices: [choice(0, "USD", "stop"), second] })],
  ["replaced finish reason", event({ choices: [cutoff] }) + event({ choices: [choice(0, "EUR", "stop")] })],
] as const) {
  test(`rejects a provider stream with ${name} without forwarding alternative text`, async () => {
    const deltas: string[] = [];
    const result = await setup(body).adapter.stream(request, { onDelta: d => deltas.push(d) });
    expect(result.ok).toBe(false);
    expect(deltas).not.toContain("EUR");
  });
}

test("a JSON response with multiple choices is rejected", async () => {
  const answer = { message: { content: "USD" }, finish_reason: "stop" };
  const fake = setup(JSON.stringify({ choices: [answer, answer] }), { json: true });
  expect((await fake.adapter.invoke(request)).ok).toBe(false);
});

for (const [name, failure] of [
  ["provider error", event({ error: { message: "Interrupted" } })],
  ["invalid JSON", "data: {\n\n"],
] as const) {
  test(`OpenAI retains reported usage and unknown fields on ${name}`, async () => {
    const result = await setup(part + failure).adapter.stream(request, { onDelta() {} });
    expect(result.ok).toBe(false);
    expect(result.providerUsage).toMatchObject({ input: 120, output: 12, cacheRead: null, reasoning: null });
    expect(result.telemetry).toMatchObject({ rawUsage: usage, usagePartial: true, providerRequestId: "p1" });
  });
}

test("Anthropic retains cumulative partial usage on failure", async () => {
  const start = { input_tokens: 44, output_tokens: 1 };
  const update = { output_tokens: 12 };
  const fake = setup(
    event({ type: "message_start", message: { id: "a1", usage: start } }) +
    event({ type: "message_delta", usage: update }) +
    event({ type: "error", error: { message: "Interrupted" } }),
    { settings: { protocol: "anthropic" } },
  );
  const result = await fake.adapter.stream(request, { onDelta() {} });
  expect(result.ok).toBe(false);
  expect(result.providerUsage).toMatchObject({ uncachedInput: 44, output: 12, cacheRead: null });
  expect(result.telemetry).toMatchObject({ rawUsage: [start, update], usagePartial: true, providerRequestId: "a1" });
});

test("SSE parse failure cancels a source that stays open", async () => {
  const fake = setup(part + "data: {\n\n", { stall: true });
  const result = await fake.adapter.stream(request, { onDelta() {} });
  expect(result).toMatchObject({ ok: false, errorCode: "malformed-adapter-output" });
  expect(fake.cancelled()).toBe(true);
});

test("a solicited single answer cannot begin with an alternative index", async () => {
  const fake = setup(event({ choices: [second] }));
  expect((await fake.adapter.stream(request, { onDelta() {} })).ok).toBe(false);
});

test("JSON size errors cancel an open body", async () => {
  const fake = setup("x".repeat(9000), { stall: true, status: 400, json: true });
  const result = await fake.adapter.invoke(request);
  expect(result).toMatchObject({ ok: false, errorCode: "provider-http-error" });
  expect(fake.cancelled()).toBe(true);
});

test("separate OpenAI usage events survive an error in the last event", async () => {
  const first = { prompt_tokens: 120 };
  const last = { completion_tokens: 12 };
  const fake = setup(event({ usage: first }) + event({ usage: last, error: { message: "Failed" } }));
  const result = await fake.adapter.stream(request, { onDelta() {} });
  expect(result.ok).toBe(false);
  expect(result.providerUsage).toMatchObject({ input: 120, output: 12 });
  expect(result.telemetry?.rawUsage).toEqual([first, last]);
});

test("partial model usage contributes to reported counts and prevents exact totals", async () => {
  const fake = setup(part + event({ error: { message: "Failed" } }));
  const result = await fake.adapter.stream(request, { onDelta() {} });
  const record = createUsageRecord({
    missionId: request.missionId, runId: null, operation: "hal.conversation",
    rawSource: "provider", adapterId: result.adapterIdentity.adapterId,
    modelIdentity: result.adapterIdentity.modelIdentity, syntheticMock: false,
    estimatedInputUnits: null, estimatedOutputUnits: null,
    providerUsage: { ...result.providerUsage, overlapSemantics: "openai" },
    telemetry: result.telemetry ?? null, recordedAt: "2026-12-17T00:00:00Z",
  });
  expect(aggregateUsageRecords([record])).toMatchObject({
    totalProviderInputTokens: null, totalProviderOutputTokens: null,
    reportedProviderInputTokens: 120, reportedProviderOutputTokens: 12,
  });
});

test("aborting on a delta suppresses remaining deltas from the same chunk", async () => {
  const fake = setup(part + event({ choices: [choice(0, "later", "stop")] }));
  const caller = new AbortController();
  const deltas: string[] = [];
  const result = await fake.adapter.stream(request, {
    signal: caller.signal,
    onDelta(text) { deltas.push(text); caller.abort(); },
  });
  expect(result).toMatchObject({ ok: false, errorCode: "cancelled" });
  expect(deltas).toEqual(["USD"]);
});

test("structured streaming fallback keeps the caller's signal for its JSON body", async () => {
  const fake = setup("{", { json: true, stall: true, timeoutMs: 100 });
  const caller = new AbortController();
  const pins = { domainId: "test", domainRevision: "1", dcsVersion: "1", questionId: "q" };
  const pending = fake.adapter.stream({
    mode: "domain-reasoning", missionId: "general", runId: "run", ...pins,
    trustedFraming: {
      ...pins, objective: "Check", questionDescription: "Check", nonGoals: [],
      allowedLabels: null, requiredEvidenceRoles: [], rulesSummary: [], dataBoundaryNotice: "Test",
    },
    untrustedEvidence: [], omissions: [],
  }, { signal: caller.signal, onDelta() {} });
  caller.abort();
  expect(await pending).toMatchObject({ ok: false, errorCode: "cancelled" });
});

test("model discovery reports a body deadline as a timeout", async () => {
  const fake = setup("", { json: true, stall: true, timeoutMs: 20 });
  const result = await listProviderModels({ transport: fake.transport, profile, missionId: "general", env: {} });
  expect(result).toMatchObject({ ok: false, errorCode: "timeout" });
});

test("deadline during HTTP error body consumption is reported", async () => {
  const fake = setup("", { status: 400, stall: true, timeoutMs: 20 });
  expect(await fake.adapter.invoke(request)).toMatchObject({ ok: false, errorCode: "timeout" });
});

test("fetch latency includes time spent waiting on the response body", async () => {
  const fake = setup(part, { stall: true, timeoutMs: 35 });
  const result = await fake.adapter.stream(request, { onDelta() {} });
  expect(result).toMatchObject({ ok: false, errorCode: "timeout" });
  expect(result.telemetry?.latencyMs ?? 0).toBeGreaterThan(15);
});

test("injected transport timings remain authoritative", async () => {
  const adapter = new ProviderHalAdapter({
    profile, env: {},
    transport: async () => ({
      ok: true, latencyMs: 57,
      response: {
        status: 200, headers: {}, body: null,
        textBody: JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }),
      },
    }),
  });
  const result = await adapter.invoke(request);
  expect(result.telemetry?.latencyMs).toBe(57);
});

test("EOF without a terminal reason marks observed usage partial", async () => {
  const result = await setup(part).adapter.stream(request, { onDelta() {} });
  expect(result.ok).toBe(false);
  expect(result.telemetry?.usagePartial).toBe(true);
});

test("later sparse OpenAI usage does not erase previously reported counters", async () => {
  const first = {prompt_tokens:120, prompt_tokens_details:{cached_tokens:30}};
  const next = {prompt_tokens:null, completion_tokens:12, prompt_tokens_details:{cache_creation_tokens:5}};
  const result = await setup(event({usage:first})+event({usage:next})+event({error:{message:"Stopped"}}))
    .adapter.stream(request, {onDelta() {}});
  expect(result.providerUsage).toMatchObject({input:120,cacheRead:30,cacheWrite:5,output:12});
  expect(result.telemetry?.rawUsage).toEqual([first,next]);
});

test("null Anthropic counters leave previous observations intact", async () => {
  const first = {input_tokens:44,output_tokens:1};
  const next = {input_tokens:null,output_tokens:8};
  const body = event({type:"message_start",message:{usage:first}}) + event({type:"message_delta",usage:next}) +
    event({type:"error",error:{message:"Interrupted"}});
  const result = await setup(body,{settings:{protocol:"anthropic"}}).adapter.stream(request, {onDelta() {}});
  expect(result.providerUsage).toMatchObject({input:null,uncachedInput:44,output:8});
  expect(result.telemetry?.rawUsage).toEqual([first,next]);
});

test("cancellation during the JSON fallback delta cannot return success", async () => {
  const answer = { message: { content: "USD" }, finish_reason: "stop" };
  const fake = setup(JSON.stringify({ choices: [answer], usage }), { json: true });
  const caller = new AbortController();
  const result = await fake.adapter.stream(request, { signal: caller.signal, onDelta: () => caller.abort() });
  expect(result).toMatchObject({ ok: false, errorCode: "cancelled" });
  expect(result.providerUsage?.output).toBe(12);
});

for (const protocol of ["openai-compatible", "anthropic"] as const) {
  test(protocol + " retains JSON usage and request ID on a malformed answer", async () => {
    const counts = protocol === "anthropic" ? {input_tokens:120, output_tokens:12} : usage;
    const fake = setup(JSON.stringify({id:"p1", usage:counts}), {json:true, settings:{protocol}});
    const result = await fake.adapter.invoke(request);
    expect(result.ok).toBe(false);
    expect(result.providerUsage?.output).toBe(12);
    expect(result.telemetry?.providerRequestId).toBe("p1");
  });
}

const textBlock = { type: "text", text: "OK" };
const stop = event({ choices: [choice(0, "OK", "stop")] });
const textDelta = event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } });
const endTurn = event({ type: "message_delta", delta: { stop_reason: "end_turn" } });
const anthropic = { settings: { protocol: "anthropic" } } as const;

for (const json of [true, false]) {
  test(`OpenAI excludes reasoning blocks from ${json ? "JSON" : "SSE"} answers and callbacks`, async () => {
    const message = { role: "assistant", content: [{ type: "reasoning", text: "private" }, textBlock] };
    const doc = { choices: [{ [json ? "message" : "delta"]: message, finish_reason: "stop" }] };
    const fake = setup(json ? JSON.stringify(doc) : event(doc), { json });
    const deltas: string[] = [];
    const result = await fake.adapter.stream(request, { onDelta: d => deltas.push(d) });
    expect(result).toMatchObject({ ok: true, output: { message: "OK" } });
    expect(deltas).toEqual(["OK"]);
  });
}

for (const [name, message] of [
  ["tool", { tool_calls: [{}] }], ["function", { function_call: {} }],
  ["refusal", { refusal: "declined" }], ["wrong role", { role: "user" }],
  ["broken part", { content: [textBlock, { type: "text", text: 3 }] }],
] as const) {
  test(`OpenAI rejects ${name} paired with a successful stop`, async () => {
    const doc = { choices: [{ message: { content: "OK", ...message }, finish_reason: "stop" }], usage };
    const result = await setup(JSON.stringify(doc), { json: true }).adapter.invoke(request);
    expect(result).toMatchObject({ ok: false, providerUsage: { output: 12 } });
  });
}

for (const [name, body] of [
  ["a terminal message", part + event({ choices: [
    { message: { content: "EUR", refusal: "no" }, finish_reason: "stop" },
  ] })],
  ["a message beside a delta", part + event({ choices: [
    { message: { content: "EUR" }, delta: { content: "extra" } },
  ] }) + stop],
  ["a chunk after DONE", part + "data: [DONE]\n\n" + stop],
  ["mixed response IDs", part + event({ id: "p2", choices: [choice(0, "OK", "stop")] })],
  ["an SSE error event", part + "event: error\n" + event({ message: "failure" }) + stop],
  ["a tool delta", part + event({ choices: [{ delta: { tool_calls: [{}] } }] }) + stop],
  ["a malformed delta", part + event({ choices: [{ delta: { content: {} } }] }) + stop],
] as const) {
  test(`OpenAI rejects ${name} without forwarding a second answer`, async () => {
    const deltas: string[] = [];
    const result = await setup(body).adapter.stream(request, { onDelta: d => deltas.push(d) });
    expect(result).toMatchObject({ ok: false, providerUsage: { output: 12 } });
    expect(deltas).toEqual(["USD"]);
  });
}

test("Anthropic rejects partial text with a tool block despite end_turn", async () => {
  const doc = { content: [textBlock, { type: "tool_use" }], stop_reason: "end_turn" };
  expect((await setup(JSON.stringify(doc), { ...anthropic, json: true }).adapter.invoke(request)).ok).toBe(false);
});

const blockStart = (type: string, text = "") => event({ type: "content_block_start", index: 0, content_block: { type, text } });
const blockStop = event({ type: "content_block_stop", index: 0 });
const messageStop = event({ type: "message_stop" });
for (const [name, body, expected] of [
  ["replaced cutoff", textDelta + event({ type: "message_delta", delta: { stop_reason: "max_tokens" } }) + endTurn, ["OK"]],
  ["late text", textDelta + endTurn + textDelta, ["OK"]],
  ["early message stop", textDelta + messageStop + endTurn, ["OK"]],
  ["second response", textDelta + endTurn + messageStop + textDelta + endTurn, ["OK"]],
  ["tool block", blockStart("tool_use") + blockStop + textDelta + endTurn, []],
  ["thinking block with text delta", blockStart("thinking") + textDelta + blockStop + endTurn, []],
  ["a declared block after a bare delta", textDelta + blockStart("text", "B") + blockStop + endTurn, ["OK"]],
  ["unfinished block", blockStart("text") + textDelta + endTurn, ["OK"]],
] as const) {
  test(`Anthropic rejects ${name} and suppresses conflicting deltas`, async () => {
    const deltas: string[] = [];
    const result = await setup(body, anthropic).adapter.stream(request, { onDelta: d => deltas.push(d) });
    expect(result.ok).toBe(false);
    expect(deltas).toEqual([...expected]);
  });
}

const bareDelta = (index?: unknown) =>
  event({ type: "content_block_delta", index, delta: { type: "text_delta", text: "B" } });
for (const index of [-1, 0.5, "0", null, 2]) {
  test("Anthropic rejects invalid bare delta index " + JSON.stringify(index), async () => {
    const deltas: string[] = [];
    const result = await setup(textDelta + bareDelta(index) + endTurn, anthropic).adapter.stream(request, {
      onDelta: d => deltas.push(d),
    });
    expect(result.ok).toBe(false);
    expect(deltas).toEqual(["OK"]);
  });
}

test("Anthropic accepts consecutive bare blocks or consistently unindexed deltas", async () => {
  for (const body of [bareDelta(0) + bareDelta(1), bareDelta() + bareDelta()]) {
    const result = await setup(body + endTurn, anthropic).adapter.stream(request, { onDelta() {} });
    expect(result).toMatchObject({ ok: true, output: { message: "BB" } });
  }
});

test("Anthropic includes initial text before subsequent deltas", async () => {
  const body = blockStart("text", "Prefix ") + textDelta + blockStop + endTurn + messageStop;
  const result = await setup(body, anthropic).adapter.stream(request, { onDelta() {} });
  expect(result).toMatchObject({ ok: true, output: { message: "Prefix OK" } });
});

for (const json of [true, false]) {
  test("invalid UTF-8 cannot become replacement characters in " + (json ? "JSON" : "SSE"), async () => {
    const doc = { choices: [{ [json ? "message" : "delta"]: { content: "@" }, finish_reason: "stop" }] };
    const bytes = new TextEncoder().encode(json ? JSON.stringify(doc) : event(doc));
    bytes[bytes.indexOf(64)] = 255;
    const adapter = new ProviderHalAdapter({
      profile, env: {}, transport: async () => ({
        ok: true, latencyMs: 1, response: {
          status: 200, headers: { "content-type": json ? "application/json" : "text/event-stream" },
          body: new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }),
        },
      }),
    });
    expect((await adapter.stream(request, { onDelta() {} })).ok).toBe(false);
  });
}

test("Anthropic cannot replace a cutoff or discard content from message_start", async () => {
  for (const message of [{ stop_reason: "max_tokens" }, { content: [textBlock] }]) {
    const body = event({ type: "message_start", message }) + textDelta + endTurn;
    const result = await setup(body, anthropic).adapter.stream(request, { onDelta() {} });
    expect(result.ok).toBe(false);
  }
});

for (const protocol of ["openai-compatible", "anthropic"] as const) {
  test(protocol + " JSON does not truncate fractional or unsafe counts into telemetry", async () => {
    const body = protocol === "anthropic"
      ? { content: [textBlock], stop_reason: "end_turn", usage: { input_tokens: 3.9, output_tokens: 1e20 } }
      : { choices: [{ message: { content: "OK" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 3.9, completion_tokens: 1e20 } };
    const result = await setup(JSON.stringify(body), { json: true, settings: { protocol } }).adapter.invoke(request);
    expect(result.ok).toBe(true);
    expect(result.providerUsage).toBeNull();
    expect(result.telemetry?.rawUsage).toEqual(body.usage);
  });
}

for (const counts of [
  { input_tokens: 7 },
  { input_tokens: 40, cache_read_input_tokens: 10 },
  { input_tokens: 7, cache_read_input_tokens: 0.5, cache_creation_input_tokens: 2 },
  {input_tokens:Number.MAX_SAFE_INTEGER,cache_read_input_tokens:2,cache_creation_input_tokens:0},
]) {
  test("Anthropic cannot claim an exact input total from incomplete or overflowing counters "+JSON.stringify(counts), async () => {
    const doc = {content:[textBlock],stop_reason:"end_turn",usage:{...counts,output_tokens:1}};
    const res = await setup(JSON.stringify(doc), {...anthropic,json:true}).adapter.invoke(request);
    expect(res.providerUsage?.uncachedInput).toBe(counts.input_tokens);
    expect(res.providerUsage?.input).toBeNull();
  });
}

// --- Idle timeout: a stream that stops sending data is cut; steady streams are not.
const encoder = new TextEncoder();
const sleepUnlessAborted = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
// delays[0] is the wait before the response headers; delays[i] precedes chunk i.
function delayedChunks(chunks: readonly string[], delays: readonly number[]) {
  return async (_url: string | URL, init?: RequestInit) => {
    const signal = init!.signal!;
    await sleepUnlessAborted(delays[0] ?? 0, signal);
    return new Response(new ReadableStream<Uint8Array>({
      async start(controller) {
        for (let index = 0; index < chunks.length; index += 1) {
          if (index > 0) await sleepUnlessAborted(delays[index] ?? 0, signal);
          controller.enqueue(encoder.encode(chunks[index]!));
        }
        controller.close();
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
}
async function idleRequest(
  idleTimeoutMs: number | undefined,
  chunks: readonly string[],
  delays: readonly number[],
) {
  const transport = createFetchHalTransport({
    authorizeEgress: () => ({
      allowed: true, canonicalEndpoint: "https://fake.invalid", reason: "test", reasonCode: "test",
    }),
    fetchImpl: delayedChunks(chunks, delays),
  });
  const decision = await transport({
    url: "https://fake.invalid/v1/chat/completions",
    method: "POST",
    headers: {},
    body: "{}",
    timeoutMs: 5000,
    ...(idleTimeoutMs === undefined ? {} : { idleTimeoutMs }),
    metadata: {
      missionId: "general", runId: null, conversationId: null,
      dataClass: "synthetic-evidence", model: "test-model", operation: "hal.conversation",
    },
  });
  if (!decision.ok) return decision;
  try {
    return { ok: true as const, text: await new Response(decision.response.body).text() };
  } catch (error) {
    return { ok: false as const, aborted: decision.response.bodySignal?.aborted ?? false, message: String(error) };
  }
}

test("a provider that sends nothing before its headers is cut by the idle timeout", async () => {
  const decision = await idleRequest(100, ["{\"a\":1}"], [400]);
  expect(decision).toMatchObject({
    ok: false, errorCode: "timeout", message: "Provider HTTP stream stalled: no data for 100 ms.",
  });
});

test("a reply that stops arriving mid-stream is cut by the idle timeout", async () => {
  const decision = await idleRequest(100, ["{\"a\":", "1}"], [0, 400]);
  expect(decision).toMatchObject({
    ok: false, aborted: true, message: "Error: Provider HTTP stream stalled: no data for 100 ms.",
  });
});

test("a steady stream outlives the idle timeout and is delivered whole", async () => {
  const decision = await idleRequest(100, ["a", "b", "c", "d", "e", "f"], [0, 60, 60, 60, 60, 60]);
  expect(decision).toEqual({ ok: true, text: "abcdef" });
});

test("without an idle timeout only the total cap applies", async () => {
  const decision = await idleRequest(undefined, ["{\"a\":", "1}"], [0, 400]);
  expect(decision).toEqual({ ok: true, text: "{\"a\":1}" });
});

test("actively thinking SSE stream slides past timeoutMs via semantic token activity and emits live progress", async () => {
  const sseChunks = [
    event({ choices: [{ index: 0, delta: { reasoning_content: "Step 1: checking headers. " }, finish_reason: null }] }),
    event({ choices: [{ index: 0, delta: { reasoning_content: "Step 2: checking auth. " }, finish_reason: null }] }),
    event({ choices: [{ index: 0, delta: { reasoning_content: "Step 3: finalizing. " }, finish_reason: null }] }),
    event({ choices: [{ index: 0, delta: { content: "All checks completed." }, finish_reason: null }] }),
    event({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 } }),
    "data: [DONE]\n\n",
  ];
  const rawTransport = createFetchHalTransport({
    authorizeEgress: () => ({
      allowed: true, canonicalEndpoint: "https://fake.invalid/v1/chat/completions", reason: "test", reasonCode: "test",
    }),
    fetchImpl: async (_url, init) => {
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          for (const chunk of sseChunks) {
            await new Promise<void>((r) => setTimeout(r, 35));
            if (init?.signal?.aborted) return;
            controller.enqueue(encoder.encode(chunk));
          }
          controller.close();
        },
      }), { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  });
  const transport: HalTransport = (req) => rawTransport({
    ...req,
    timeoutMs: 95,
    idleTimeoutMs: 500,
    maxStreamTimeoutMs: 500,
  });
  const adapter = new ProviderHalAdapter({
    profile: { ...profile, timeoutMs: 2_000 },
    env: {},
    transport,
  });
  const phases: string[] = [];
  const thinking: string[] = [];
  const deltas: string[] = [];
  const result = await adapter.stream(request, {
    onDelta: (d) => deltas.push(d),
    onThinking: (t) => thinking.push(t),
    onProgress: (p) => phases.push(p.phase),
  });
  expect(result.ok).toBe(true);
  expect(deltas.join("")).toBe("All checks completed.");
  expect(thinking.join("")).toContain("Step 3: finalizing.");
  expect(phases).toContain("waiting");
  expect(phases).toContain("thinking");
  expect(phases).toContain("responding");
});

test("SSE keep-alive comments without semantic tokens do not extend timeoutMs and report no tokens received", async () => {
  const rawTransport = createFetchHalTransport({
    authorizeEgress: () => ({
      allowed: true, canonicalEndpoint: "https://fake.invalid/v1/chat/completions", reason: "test", reasonCode: "test",
    }),
    fetchImpl: async (_url, init) => {
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          for (let i = 0; i < 12; i += 1) {
            await new Promise<void>((r) => setTimeout(r, 25));
            if (init?.signal?.aborted) return;
            controller.enqueue(encoder.encode(": keep-alive\n\n"));
          }
          controller.close();
        },
      }), { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  });
  const transport: HalTransport = (req) => rawTransport({
    ...req,
    timeoutMs: 70,
    idleTimeoutMs: 500,
    maxStreamTimeoutMs: 500,
  });
  const adapter = new ProviderHalAdapter({
    profile: { ...profile, timeoutMs: 2_000 },
    env: {},
    transport,
  });
  const result = await adapter.stream(request, { onDelta() {} });
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.errorCode).toBe("timeout");
    expect(result.message).toContain("no tokens received yet");
  }
});

test("stalled thinking stream reports exact last phase and received thinking char count", async () => {
  const thinkingEvent = event({
    choices: [{ index: 0, delta: { reasoning_content: "Analyzing target response headers..." }, finish_reason: null }],
  });
  const fake = setup(thinkingEvent, { stall: true, json: false, timeoutMs: 30 });
  const result = await fake.adapter.stream(request, { onDelta() {}, onThinking() {} });
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.errorCode).toBe("timeout");
    expect(result.message).toContain("last phase: thinking");
    expect(result.message).toContain("36 chars received");
  }
});

test("Anthropic SSE tool round streams thinking_delta and input_json_delta with live tool-call progress", async () => {
  const anthropicSse = [
    "event: message_start\ndata: " + JSON.stringify({ type: "message_start", message: { id: "msg_stream_tool_1", role: "assistant", content: [], usage: { input_tokens: 100, output_tokens: 1 } } }) + "\n\n",
    "event: content_block_start\ndata: " + JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } }) + "\n\n",
    "event: content_block_delta\ndata: " + JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Need to inspect status." } }) + "\n\n",
    "event: content_block_stop\ndata: " + JSON.stringify({ type: "content_block_stop", index: 0 }) + "\n\n",
    "event: content_block_start\ndata: " + JSON.stringify({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_1", name: "odyssey_harness_status", input: {} } }) + "\n\n",
    "event: content_block_delta\ndata: " + JSON.stringify({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{\"scope\":" } }) + "\n\n",
    "event: content_block_delta\ndata: " + JSON.stringify({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "\"current\"}" } }) + "\n\n",
    "event: content_block_stop\ndata: " + JSON.stringify({ type: "content_block_stop", index: 1 }) + "\n\n",
    "event: message_delta\ndata: " + JSON.stringify({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 28 } }) + "\n\n",
    "event: message_stop\ndata: " + JSON.stringify({ type: "message_stop" }) + "\n\n",
  ].join("");
  const finalAnthropicSse = [
    "event: message_start\ndata: " + JSON.stringify({ type: "message_start", message: { id: "msg_stream_tool_2", role: "assistant", content: [], usage: { input_tokens: 120, output_tokens: 1 } } }) + "\n\n",
    "event: content_block_start\ndata: " + JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "text", text: "Harness verified." } }) + "\n\n",
    "event: content_block_stop\ndata: " + JSON.stringify({ type: "content_block_stop", index: 0 }) + "\n\n",
    "event: message_delta\ndata: " + JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 6 } }) + "\n\n",
    "event: message_stop\ndata: " + JSON.stringify({ type: "message_stop" }) + "\n\n",
  ].join("");
  let callIdx = 0;
  const transport: HalTransport = async () => {
    const bodyText = callIdx++ === 0 ? anthropicSse : finalAnthropicSse;
    return {
      ok: true,
      latencyMs: 5,
      response: {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(bodyText));
            controller.close();
          },
        }),
      },
    };
  };
  let invokedTool = "";
  const adapter = new ProviderHalAdapter({
    profile: { ...profile, protocol: "anthropic", baseUrl: "https://api.anthropic.com/v1" },
    env: { ANTHROPIC_API_KEY: "test-key" },
    transport,
    utilities: () => ({
      operational: true,
      maxToolSteps: 2,
      definitions: [{ name: "odyssey_harness_status", description: "status", inputSchema: { type: "object", properties: { scope: { type: "string" } } } }],
      call: async (name) => {
        invokedTool = name;
        return { result: { status: "ok" }, current: () => true };
      },
    }),
  });
  const thinking: string[] = [];
  const progressEvents: Array<{ phase: string; toolName?: string }> = [];
  const deltas: string[] = [];
  const result = await adapter.stream(request, {
    onDelta: (d) => deltas.push(d),
    onThinking: (t) => thinking.push(t),
    onProgress: (p) => progressEvents.push({ phase: p.phase, ...(p.toolName ? { toolName: p.toolName } : {}) }),
  });
  expect(result.ok).toBe(true);
  expect(invokedTool).toBe("odyssey_harness_status");
  expect(thinking.join("")).toBe("Need to inspect status.");
  expect(deltas.join("")).toBe("Harness verified.");
  expect(progressEvents.some((e) => e.phase === "tool-call" && e.toolName === "odyssey_harness_status")).toBe(true);
});
