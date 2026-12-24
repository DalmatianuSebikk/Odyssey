import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compactPriorToolMessages } from "../../src/hal/provider/report-tools.ts";
import { parseRetryAfterMs } from "../../src/hal/provider/transport.ts";
import {
  BUILTIN_PROVIDER_PROFILES,
  HalConfigError,
  HalRuntime,
  ProviderHalAdapter,
  buildAnthropicMessagesBody,
  buildEffectiveProviderSnapshot,
  PROVIDER_IDLE_TIMEOUT_MS,
  buildOpenAiChatBody,
  listAvailableProfiles,
  listProviderModels,
  loadHalConfigFile,
  parseHalConfigJson,
  parseSseStream,
  resolveProfileCredential,
  resolveProviderProfile,
  type HalHttpRequest,
  type HalTransport,
  type HalTransportDecision,
} from "../../src/hal/index.ts";

function makeStreamFromChunks(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

function makeTextResponse(
  status: number,
  body: string,
  headers: Record<string, string> = {},
): HalTransportDecision {
  return {
    ok: true,
    response: {
      status,
      headers: { "content-type": "application/json", ...headers },
      body: makeStreamFromChunks([body]),
    },
    latencyMs: 12,
  };
}

function makeSseResponse(
  chunks: readonly string[],
  headers: Record<string, string> = {},
): HalTransportDecision {
  return {
    ok: true,
    response: {
      status: 200,
      headers: { "content-type": "text/event-stream", ...headers },
      body: makeStreamFromChunks(chunks),
    },
    latencyMs: 18,
  };
}

describe("HAL M1 provider profiles & secret hygiene", () => {
  test("built-in presets pin Z.AI GLM Coding Plan endpoints (not pay-as-you-go) and OpenAI", () => {
    const zai = BUILTIN_PROVIDER_PROFILES["zai-coding"]!;
    expect(zai.protocol).toBe("openai-compatible");
    expect(zai.baseUrl).toBe("https://api.z.ai/api/coding/paas/v4");
    expect(zai.baseUrl).not.toContain("/api/paas/v4");
    expect(zai.model).toBe("glm-5.4");
    expect(zai.apiKeyEnv).toBe("ZAI_API_KEY");

    const zaiAnth = BUILTIN_PROVIDER_PROFILES["zai-coding-anthropic"]!;
    expect(zaiAnth.protocol).toBe("anthropic");
    expect(zaiAnth.baseUrl).toBe("https://api.z.ai/api/anthropic");
    expect(zaiAnth.apiKeyEnv).toBe("ZAI_API_KEY");

    const openai = BUILTIN_PROVIDER_PROFILES["openai"]!;
    expect(openai.protocol).toBe("openai-compatible");
    expect(openai.baseUrl).toBe("https://api.openai.com/v1");
    expect(openai.apiKeyEnv).toBe("OPENAI_API_KEY");

    const local = BUILTIN_PROVIDER_PROFILES["local-openai"]!;
    expect(local.baseUrl).toBe("http://127.0.0.1:11434/v1");
    expect(local.apiKeyEnv).toBeNull();
  });

  test("config parser rejects inline secrets, secret headers and URL userinfo", () => {
    expect(() =>
      parseHalConfigJson(
        JSON.stringify({
          profiles: {
            bad: {
              id: "bad",
              label: "Bad",
              protocol: "openai-compatible",
              baseUrl: "https://api.z.ai/api/coding/paas/v4",
              model: "glm-5.4",
              apiKeyEnv: "ZAI_API_KEY",
              apiKey: "sk-never-allowed",
            },
          },
        }),
      ),
    ).toThrow(HalConfigError);

    expect(() =>
      parseHalConfigJson(
        JSON.stringify({
          profiles: {
            badhdr: {
              id: "badhdr",
              label: "Bad Header",
              protocol: "openai-compatible",
              baseUrl: "https://api.z.ai/api/coding/paas/v4",
              model: "glm-5.4",
              apiKeyEnv: "ZAI_API_KEY",
              headers: { Authorization: "Bearer inline-secret" },
            },
          },
        }),
      ),
    ).toThrow(HalConfigError);

    expect(() =>
      parseHalConfigJson(
        JSON.stringify({
          profiles: {
            userinfo: {
              id: "userinfo",
              label: "Embedded Creds",
              protocol: "openai-compatible",
              baseUrl: "https://user:pass@api.example.com/v1",
              model: "m1",
              apiKeyEnv: "MY_KEY",
            },
          },
        }),
      ),
    ).toThrow(HalConfigError);
  });

  test("custom config file loads cleanly, merges overrides, and snapshots exclude secrets", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-hal-cfg-"));
    try {
      const cfgPath = join(dir, "hal.json");
      writeFileSync(
        cfgPath,
        JSON.stringify({
          defaultProfile: "my-zai",
          profiles: {
            "my-zai": {
              id: "my-zai",
              label: "Custom Z.AI Coding Profile",
              protocol: "openai-compatible",
              baseUrl: "https://api.z.ai/api/coding/paas/v4",
              model: "glm-5.3",
              apiKeyEnv: "CUSTOM_ZAI_TOKEN",
              extraBody: { thinking: { type: "enabled" } },
              headers: { "X-Client-Name": "odyssey" },
            },
          },
        }),
      );
      const cfg = loadHalConfigFile(cfgPath);
      expect(cfg).not.toBeNull();
      expect(cfg!.defaultProfile).toBe("my-zai");
      expect(listAvailableProfiles(cfg).some((p) => p.id === "my-zai")).toBe(true);

      const resolved = resolveProviderProfile({
        config: cfg,
        overrides: { model: "glm-5.4", extraBody: { max_tokens: 512 } },
      });
      expect(resolved.model).toBe("glm-5.4");
      expect(resolved.extraBody).toEqual({
        thinking: { type: "enabled" },
        max_tokens: 512,
      });

      const snapshot = buildEffectiveProviderSnapshot(resolved);
      expect(snapshot.host).toBe("api.z.ai");
      expect(snapshot.apiKeyEnv).toBe("CUSTOM_ZAI_TOKEN");
      expect(snapshot.extraHeaderNames).toEqual(["X-Client-Name"]);

      const missing = resolveProfileCredential(resolved, {});
      expect(missing.ok).toBe(false);

      const present = resolveProfileCredential(resolved, {
        CUSTOM_ZAI_TOKEN: "fake-token-123",
      });
      expect(present.ok).toBe(true);
      if (present.ok) {
        expect(present.headerName).toBe("Authorization");
        expect(present.headerValue).toBe("Bearer fake-token-123");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("HAL M1 SSE parser and protocol codecs", () => {
  test("parseSseStream handles CRLF, split chunks, multi-line data and byte limits", async () => {
    const stream = makeStreamFromChunks([
      "event: message\r\nda",
      "ta: line1\r\ndata: line2\r\n\r\n",
      "data: [DONE]\n\n",
    ]);
    const events: Array<{ event: string | null; data: string }> = [];
    await parseSseStream(stream, {
      maxBytes: 4096,
      onEvent: (ev) => {
        events.push({ event: ev.event, data: ev.data });
      },
    });
    expect(events).toEqual([
      { event: "message", data: "line1\nline2" },
      { event: null, data: "[DONE]" },
    ]);

    const huge = makeStreamFromChunks(["data: " + "x".repeat(200) + "\n\n"]);
    let threw = false;
    try {
      await parseSseStream(huge, {
        maxBytes: 64,
        onEvent: () => {},
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  test("OpenAI-compatible and Anthropic request builders merge extraBody while keeping protocol fields authoritative", () => {
    const zai = resolveProviderProfile({
      profileId: "zai-coding",
      overrides: {
        extraBody: {
          thinking: { type: "enabled" },
          model: "spoofed-model-must-not-win",
          stream: false,
        },
      },
    });
    const openAiBody = JSON.parse(
      buildOpenAiChatBody({
        profile: zai,
        messages: [
          { role: "system", content: "Sys" },
          { role: "operator", content: "Hi" },
        ],
        stream: true,
      }),
    ) as Record<string, unknown>;
    expect(openAiBody.model).toBe("glm-5.4");
    expect(openAiBody.stream).toBe(true);
    expect(openAiBody.thinking).toEqual({ type: "enabled" });
    expect(openAiBody.messages).toEqual([
      { role: "system", content: "Sys" },
      { role: "user", content: "Hi" },
    ]);

    const zaiAnth = resolveProviderProfile({
      profileId: "zai-coding-anthropic",
      overrides: { extraBody: { max_tokens: 1024 } },
    });
    const anthBody = JSON.parse(
      buildAnthropicMessagesBody({
        profile: zaiAnth,
        messages: [
          { role: "system", content: "System rules" },
          { role: "operator", content: "Explain SemVer" },
        ],
        stream: true,
      }),
    ) as Record<string, unknown>;
    expect(anthBody.model).toBe("glm-5.4");
    expect(anthBody.max_tokens).toBe(1024);

    // When contextWindowTokens is unknown (null) and payload exceeds the 16k fallback (e.g. tool schemas + history),
    // Anthropic requests fall back to a generous 16384 max_tokens so reasoning models don't truncate mid-tool-call.
    const zaiAnthUnknown = resolveProviderProfile({ profileId: "zai-coding-anthropic" });
    const largeAnthBody = JSON.parse(
      buildAnthropicMessagesBody({
        profile: zaiAnthUnknown,
        messages: [
          { role: "system", content: "System rules" },
          { role: "operator", content: "x".repeat(80_000) },
        ],
        stream: true,
      }),
    ) as Record<string, unknown>;
    expect(largeAnthBody.max_tokens).toBe(16384);
    expect(anthBody.system).toBe("System rules");
    expect(anthBody.messages).toEqual([{ role: "user", content: "Explain SemVer" }]);
  });
});

describe("HAL M1 ProviderHalAdapter + HalRuntime", () => {
  test("local structured investigation mode requires one complete JSON object and sends the constraint", async () => {
    const seen: HalHttpRequest[] = [];
    let answer = '{"attribution":"unknown"}';
    const transport: HalTransport = async req => { seen.push(req); return makeTextResponse(200, JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } })); };
    const runtime = new HalRuntime(new ProviderHalAdapter({ profile: BUILTIN_PROVIDER_PROFILES["local-openai"]!, transport, env: {} }));
    const request = { mode: "conversation" as const, missionId: "m", runId: null, responseFormat: "json-object" as const, messages: [{ role: "operator" as const, content: "Return one JSON object." }] };
    expect((await runtime.execute(request)).ok).toBe(true);
    expect(JSON.parse(seen[0]!.body!).response_format).toEqual({ type: "json_object" });
    answer = '{"a":1},{"b":2}';
    expect((await runtime.execute(request)).ok).toBe(false);
    answer = '{"a":1,"a":2}';
    expect((await runtime.execute(request)).ok).toBe(false);
    answer = '[1,2]';
    expect((await runtime.execute(request)).ok).toBe(false);
  });

  test("OpenAI-compatible (zai-coding) streaming conversation delivers deltas, usage and telemetry", async () => {
    const seenRequests: HalHttpRequest[] = [];
    const transport: HalTransport = async (req) => {
      seenRequests.push(req);
      return makeSseResponse(
        [
          'data: {"id":"req_zai_1","choices":[{"delta":{"content":"Hello "}}]}\n\n',
          'data: {"id":"req_zai_1","choices":[{"delta":{"content":"from GLM-5.4!"}}]}\n\n',
          'data: {"id":"req_zai_1","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":120,"completion_tokens":30,"prompt_tokens_details":{"cached_tokens":40},"completion_tokens_details":{"reasoning_tokens":10}}}\n\n',
          "data: [DONE]\n\n",
        ],
        { "x-request-id": "hdr_zai_1" },
      );
    };

    const profile = resolveProviderProfile({ profileId: "zai-coding" });
    const adapter = new ProviderHalAdapter({
      profile,
      transport,
      env: { ZAI_API_KEY: "test-coding-plan-key" },
    });
    const runtime = new HalRuntime(adapter);

    expect(runtime.identity.providerKind).toBe("provider");
    expect(runtime.identity.syntheticMock).toBe(false);
    expect(runtime.identity.modelIdentity).toBe("glm-5.4");

    const deltas: string[] = [];
    const result = await runtime.execute(
      {
        mode: "conversation",
        missionId: "general",
        runId: null,
        messages: [{ role: "operator", content: "Hello" }],
      },
      { onDelta: (d) => deltas.push(d) },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(deltas).toEqual(["Hello ", "from GLM-5.4!"]);
      expect(result.output.message).toBe("Hello from GLM-5.4!");
      expect(result.output.syntheticMock).toBe(false);
      expect(result.providerUsage?.input).toBe(120);
      expect(result.providerUsage?.cacheRead).toBe(40);
      expect(result.providerUsage?.uncachedInput).toBe(80);
      expect(result.providerUsage?.output).toBe(30);
      expect(result.providerUsage?.reasoning).toBe(10);
      expect(result.telemetry?.streamed).toBe(true);
      expect(result.telemetry?.requestCount).toBe(1);
      expect(result.telemetry?.httpStatus).toBe(200);
    }

    expect(seenRequests).toHaveLength(1);
    expect(seenRequests[0]!.url).toBe("https://api.z.ai/api/coding/paas/v4/chat/completions");
    expect(seenRequests[0]!.headers["Authorization"]).toBe("Bearer test-coding-plan-key");
  });

  test("Anthropic-compatible (zai-coding-anthropic) streaming conversation parses cache usage and deltas", async () => {
    const seenRequests: HalHttpRequest[] = [];
    const transport: HalTransport = async (req) => {
      seenRequests.push(req);
      return makeSseResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":50,"cache_read_input_tokens":20,"cache_creation_input_tokens":10,"output_tokens":0}}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Anthropic "}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"stream OK"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":15}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]);
    };

    const profile = resolveProviderProfile({ profileId: "zai-coding-anthropic" });
    const runtime = new HalRuntime(
      new ProviderHalAdapter({
        profile,
        transport,
        env: { ZAI_API_KEY: "test-anth-key" },
      }),
    );

    const deltas: string[] = [];
    const result = await runtime.execute(
      {
        mode: "conversation",
        missionId: "general",
        runId: null,
        messages: [{ role: "operator", content: "Ping" }],
      },
      { onDelta: (d) => deltas.push(d) },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(deltas).toEqual(["Anthropic ", "stream OK"]);
      expect(result.output.message).toBe("Anthropic stream OK");
      expect(result.providerUsage?.uncachedInput).toBe(50);
      expect(result.providerUsage?.cacheRead).toBe(20);
      expect(result.providerUsage?.cacheWrite).toBe(10);
      expect(result.providerUsage?.input).toBe(80);
      expect(result.providerUsage?.output).toBe(15);
    }

    expect(seenRequests[0]!.url).toBe("https://api.z.ai/api/anthropic/v1/messages");
    expect(seenRequests[0]!.headers["x-api-key"]).toBe("test-anth-key");
    expect(seenRequests[0]!.headers["anthropic-version"]).toBe("2023-06-01");
  });

  test("retries transient 429 once and counts all attempts; never retries 401 or egress-denied", async () => {
    let calls = 0;
    const retryTransport: HalTransport = async () => {
      calls += 1;
      if (calls === 1) {
        return makeTextResponse(429, '{"error":"rate limit"}');
      }
      return makeTextResponse(
        200,
        JSON.stringify({
          id: "req_retry_ok",
          choices: [{ message: { content: "Recovered after retry" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 20, completion_tokens: 5 },
        }),
      );
    };

    const profile = resolveProviderProfile({
      profileId: "openai",
      overrides: { maxRetries: 2 },
    });
    const runtime = new HalRuntime(
      new ProviderHalAdapter({
        profile,
        transport: retryTransport,
        env: { OPENAI_API_KEY: "fake-openai" },
        sleep: async () => {},
      }),
    );

    const res = await runtime.execute({
      mode: "conversation",
      missionId: "m-retry",
      runId: null,
      messages: [{ role: "operator", content: "Retry test" }],
    });
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
    expect(res.telemetry?.requestCount).toBe(2);

    let deniedCalls = 0;
    const egressDeniedTransport: HalTransport = async () => {
      deniedCalls += 1;
      return {
        ok: false,
        errorCode: "egress-denied",
        message: "Blocked by CHANDRA",
        retryable: false,
        latencyMs: 0,
      };
    };
    const deniedRuntime = new HalRuntime(
      new ProviderHalAdapter({
        profile,
        transport: egressDeniedTransport,
        env: { OPENAI_API_KEY: "fake-openai" },
        sleep: async () => {},
      }),
    );
    const denied = await deniedRuntime.execute({
      mode: "conversation",
      missionId: "m-retry",
      runId: null,
      messages: [{ role: "operator", content: "Blocked" }],
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errorCode).toBe("egress-denied");
    }
    expect(deniedCalls).toBe(1);
  });

  test("automatically retries HTTP 429 with Retry-After and exponential backoff even when profile maxRetries is 0", async () => {
    expect(parseRetryAfterMs({ "Retry-After": "4" })).toBe(4000);
    expect(parseRetryAfterMs({ "retry-after": "120" })).toBe(30000);
    expect(parseRetryAfterMs({ "retry-after": "0" })).toBe(500);
    expect(parseRetryAfterMs({ "Retry-After": "Wed, 21 Oct 2026 07:28:10 GMT" }, Date.parse("Wed, 21 Oct 2026 07:28:00 GMT"))).toBe(10000);
    expect(parseRetryAfterMs({})).toBeNull();

    let calls = 0;
    const sleeps: number[] = [];
    const rateLimitTransport: HalTransport = async () => {
      calls += 1;
      if (calls === 1) {
        return { ok: true, latencyMs: 5, response: { status: 429, headers: { "retry-after": "3" }, body: null, textBody: '{"error":"rpm"}' } };
      }
      if (calls === 2) {
        return { ok: true, latencyMs: 5, response: { status: 429, headers: {}, body: null, textBody: '{"error":"rpm"}' } };
      }
      if (calls === 3) {
        return { ok: true, latencyMs: 5, response: { status: 429, headers: {}, body: null, textBody: '{"error":"rpm"}' } };
      }
      return makeTextResponse(
        200,
        JSON.stringify({
          id: "req_429_recovered",
          choices: [{ message: { content: "Recovered after 3 rate limits" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 15, completion_tokens: 6 },
        }),
      );
    };

    // Built-in zai-coding has maxRetries: 0; HTTP 429 still backs off cleanly up to 3 retries.
    const profile = resolveProviderProfile({ profileId: "zai-coding" });
    expect(profile.maxRetries).toBe(0);
    const runtime = new HalRuntime(
      new ProviderHalAdapter({
        profile,
        transport: rateLimitTransport,
        env: { ZAI_API_KEY: "fake-zai" },
        sleep: async (ms) => { sleeps.push(ms); },
      }),
    );

    const res = await runtime.execute({
      mode: "conversation",
      missionId: "m-429-backoff",
      runId: null,
      messages: [{ role: "operator", content: "Continue pentest" }],
    });
    expect(res.ok).toBe(true);
    expect(calls).toBe(4);
    expect(sleeps).toEqual([3000, 5000, 10000]);
    expect(res.telemetry?.requestCount).toBe(4);

    // Non-429 500 still respects maxRetries: 0 (no blind double-billing)
    let fiveHundredCalls = 0;
    const err500Runtime = new HalRuntime(
      new ProviderHalAdapter({
        profile,
        transport: async () => {
          fiveHundredCalls += 1;
          return makeTextResponse(500, '{"error":"internal"}');
        },
        env: { ZAI_API_KEY: "fake-zai" },
        sleep: async () => {},
      }),
    );
    const errRes = await err500Runtime.execute({
      mode: "conversation",
      missionId: "m-500-no-retry",
      runId: null,
      messages: [{ role: "operator", content: "Test 500" }],
    });
    expect(errRes.ok).toBe(false);
    expect(fiveHundredCalls).toBe(1);
  });

  test("AE-35 intra-turn compaction shrinks oversized prior tool results and anti-burst pacing separates consecutive tool rounds", async () => {
    const small = { role: "tool", tool_call_id: "c1", content: JSON.stringify({ status: "succeeded", stdout: "ok\n" }) };
    const hugeStdout = "A".repeat(4500) + "\nFINAL_FINDING_LINE\n";
    const largeOpenAi = {
      role: "tool",
      tool_call_id: "c2",
      content: JSON.stringify({ status: "succeeded", exitCode: 0, evidenceId: "ev-chat-123456789012", resultDigest: "sha256:abc", stdout: hugeStdout }),
    };
    const largeAnthropic = {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "t1", content: JSON.stringify({ status: "succeeded", server: "cybermes", tool: "cybermes_http_probe", evidenceId: "ev-chat-abcdef123456", text: "B".repeat(4200) + "TAIL_MARKER" }) }],
    };

    const compacted = compactPriorToolMessages([small, largeOpenAi, largeAnthropic]) as Array<Record<string, unknown>>;
    expect(compacted[0]).toBe(small);
    const openAiBody = JSON.parse(String(compacted[1]!["content"]));
    expect(openAiBody.status).toBe("succeeded");
    expect(openAiBody.evidenceId).toBe("ev-chat-123456789012");
    expect(openAiBody.stdout).toContain("AE-35 compacted");
    expect(openAiBody.stdout).toContain("FINAL_FINDING_LINE");
    expect(openAiBody.ae35CompactedInTurn.originalBytes).toBeGreaterThan(4500);
    expect(String(compacted[1]!["content"]).length).toBeLessThan(1800);

    const anthBlocks = compacted[2]!["content"] as Array<{ content: string }>;
    const anthBody = JSON.parse(anthBlocks[0]!.content);
    expect(anthBody.server).toBe("cybermes");
    expect(anthBody.evidenceId).toBe("ev-chat-abcdef123456");
    expect(anthBody.text).toContain("TAIL_MARKER");
    expect(anthBody.ae35CompactedInTurn.originalBytes).toBeGreaterThan(4200);

    // Verify anti-burst pacing invokes sleep between recursive tool-loop rounds on remote HTTPS providers
    const paceSleeps: number[] = [];
    let round = 0;
    const toolReplies = [
      {
        choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "call_p1", type: "function", function: { name: "ping", arguments: "{}" } }] } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      },
      {
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Done after pacing." } }],
        usage: { prompt_tokens: 20, completion_tokens: 6 },
      },
    ];
    const profile = resolveProviderProfile({ profileId: "zai-coding" });
    const adapter = new ProviderHalAdapter({
      profile,
      transport: async () => makeTextResponse(200, JSON.stringify(toolReplies[round++])),
      env: { ZAI_API_KEY: "fake-zai" },
      sleep: async (ms) => { paceSleeps.push(ms); },
      minToolRoundGapMs: 1200,
      utilities: () => ({
        definitions: [{ name: "ping", description: "Ping", inputSchema: { type: "object", properties: {} } }],
        operational: true,
        maxToolSteps: 4,
        remainingToolSteps: () => 3,
        call: async () => ({ result: { status: "succeeded", stdout: "pong" }, current: () => true }),
      }),
    });
    const out = await new HalRuntime(adapter).execute({
      mode: "conversation",
      missionId: "m-pace",
      runId: null,
      messages: [{ role: "operator", content: "Run ping" }],
    });
    expect(out.ok).toBe(true);
    expect(round).toBe(2);
    expect(paceSleeps.length).toBe(1);
    expect(paceSleeps[0]!).toBeGreaterThan(0);
    expect(paceSleeps[0]!).toBeLessThanOrEqual(1200);
  });

  test("listProviderModels returns live models on 200 and explicit profile-fallback on 404", async () => {
    const profile = resolveProviderProfile({ profileId: "zai-coding" });
    const live = await listProviderModels({
      profile,
      missionId: "general",
      env: { ZAI_API_KEY: "fake" },
      transport: async () =>
        makeTextResponse(
          200,
          JSON.stringify({
            data: [
              { id: "glm-5.4", owned_by: "z.ai" },
              { id: "glm-5.3", owned_by: "z.ai" },
            ],
          }),
        ),
    });
    expect(live.ok).toBe(true);
    if (live.ok) {
      expect(live.source).toBe("provider-api");
      expect(live.models.map((m) => m.id)).toEqual(["glm-5.3", "glm-5.4"]);
    }

    const fallback = await listProviderModels({
      profile,
      missionId: "general",
      env: { ZAI_API_KEY: "fake" },
      transport: async () => makeTextResponse(404, '{"error":"not found"}'),
    });
    expect(fallback.ok).toBe(true);
    if (fallback.ok) {
      expect(fallback.source).toBe("profile-fallback");
      expect(fallback.models.some((m) => m.id === "glm-5.4")).toBe(true);
      expect(fallback.note).toContain("404");
    }
  });
});

describe("HAL provider context window declaration (M3.2B-3)", () => {
  test("built-in profiles never declare a window; a declared window is validated and surfaced", () => {
    // ODYSSEY never infers a model's context window: every built-in profile leaves it unknown.
    for (const profile of Object.values(BUILTIN_PROVIDER_PROFILES)) {
      expect(profile.contextWindowTokens ?? null).toBeNull();
      expect(buildEffectiveProviderSnapshot(profile).contextWindowTokens).toBeNull();
    }

    const config = parseHalConfigJson(
      JSON.stringify({
        profiles: {
          "my-zai": {
            protocol: "openai-compatible",
            baseUrl: "https://api.example.test/v1",
            model: "synthetic-model",
            apiKeyEnv: "EXAMPLE_KEY",
            contextWindowTokens: 200000,
          },
          "my-unknown": {
            protocol: "openai-compatible",
            baseUrl: "https://api.example.test/v1",
            model: "synthetic-model",
            apiKeyEnv: "EXAMPLE_KEY",
            contextWindowTokens: null,
          },
        },
      }),
    );
    const declared = resolveProviderProfile({ profileId: "my-zai", config });
    expect(declared.contextWindowTokens).toBe(200000);
    expect(buildEffectiveProviderSnapshot(declared).contextWindowTokens).toBe(200000);
    const unknown = resolveProviderProfile({ profileId: "my-unknown", config });
    expect(unknown.contextWindowTokens ?? null).toBeNull();

    // A CLI-style override wins over the profile declaration and can declare "unknown" explicitly.
    const overridden = resolveProviderProfile({
      profileId: "my-zai",
      config,
      overrides: { contextWindowTokens: 50_000 },
    });
    expect(overridden.contextWindowTokens).toBe(50_000);
    const forcedUnknown = resolveProviderProfile({
      profileId: "my-zai",
      config,
      overrides: { contextWindowTokens: null },
    });
    expect(forcedUnknown.contextWindowTokens ?? null).toBeNull();
  });

  test("invalid declarations are rejected with actionable errors", () => {
    const invalid = (raw: unknown): string => {
      try {
        parseHalConfigJson(
          JSON.stringify({
            profiles: {
              bad: { protocol: "openai-compatible", baseUrl: "https://api.example.test/v1", model: "m", contextWindowTokens: raw },
            },
          }),
        );
      } catch (error) {
        expect(error).toBeInstanceOf(HalConfigError);
        return error instanceof Error ? error.message : String(error);
      }
      throw new Error("expected HalConfigError");
    };
    expect(invalid(0)).toContain("contextWindowTokens");
    expect(invalid(-5)).toContain("contextWindowTokens");
    expect(invalid(12.5)).toContain("contextWindowTokens");
    expect(invalid("200k")).toContain("contextWindowTokens");
    try {
      resolveProviderProfile({ profileId: "zai-coding", overrides: { contextWindowTokens: 0 } });
      throw new Error("expected HalConfigError");
    } catch (error) {
      expect(error).toBeInstanceOf(HalConfigError);
      expect((error as HalConfigError).code).toBe("invalid-profile");
    }
  });
});

test("CTX-08 prefix hints respect endpoint, protocol, linked scope and explicit configuration",async()=>{
  async function send(baseUrl:string,anthropic=false,runId:string|null=null,extraBody={}){
    const requests:HalHttpRequest[]=[];
    const profile={...resolveProviderProfile({profileId:"openai"}),baseUrl,extraBody,
      protocol:anthropic?"anthropic" as const:"openai-compatible" as const};
    const adapter=new ProviderHalAdapter({profile,env:{OPENAI_API_KEY:"fixture"},transport:async req=>{
      requests.push(req);
      return makeTextResponse(200,JSON.stringify(anthropic?
        {content:[{type:"text",text:"OK"}],stop_reason:"end_turn",usage:{input_tokens:3,cache_creation_input_tokens:9,cache_read_input_tokens:8}}:
        {choices:[{message:{content:"OK"},finish_reason:"stop"}],usage:{prompt_tokens:20,prompt_tokens_details:{cached_tokens:8}}}));
    }});
    const result=await adapter.invoke({mode:"conversation",missionId:"test",runId,prefixScope:"private-id",
      messages:[{role:"system",content:"Stable"},{role:"operator",content:"Variable"}]});
    expect(result.ok).toBe(true);
    expect(result.providerUsage?.input).toBe(20);
    expect(result.providerUsage?.uncachedInput).toBe(anthropic?3:12);
    expect(result.providerUsage?.cacheWrite).toBe(anthropic?9:null);
    expect(JSON.stringify(requests)).not.toContain("private-id");
    return {body:JSON.parse(requests[0]!.body!),hint:result.telemetry?.prefixHint};
  }
  const url="https://api.openai.com/v1";
  const a=await send(url);
  expect(a.hint).toBe("openai");
  expect(a.body.prompt_cache_key).toMatch(/^[a-f0-9]{64}$/);
  expect((await send(url,false,null,{prompt_cache_key:"existing"})).body.prompt_cache_key).toBe("existing");
  expect((await send(url,false,"linked")).body.prompt_cache_key).toBeUndefined();
  expect((await send("https://api.openai.com.example/v1")).hint).toBeUndefined();
  const b=await send("https://api.anthropic.com/v1",true);
  expect(b.body.system).toEqual([{type:"text",text:"Stable",cache_control:{type:"ephemeral"}}]);
  expect(b.body.messages[0].content).toBe("Variable");
  expect((await send("https://api.z.ai/api/anthropic",true)).body.system).toBe("Stable");
});

test("CTX-08 absent or contradictory cache counters never manufacture a hit or savings",async()=>{
  const {extractOpenAiUsage}=await import("../../src/hal/provider/openai-compatible.ts");
  for(const cached_tokens of [11,-1,undefined,"2"]){
    const {usage}=extractOpenAiUsage({prompt_tokens:10,prompt_tokens_details:{cached_tokens}});
    expect(usage?.cacheRead).toBeNull();
    expect(usage?.uncachedInput).toBeNull();
  }
  expect(extractOpenAiUsage({prompt_tokens:10,prompt_tokens_details:{cached_tokens:0}}).usage?.uncachedInput).toBe(10);
});

test("the loopback profile waits fifteen minutes in total and counts streamed usage", () => {
  const messages = [{ role: "system", content: "s" }, { role: "operator", content: "o" }] as const;
  expect(BUILTIN_PROVIDER_PROFILES["local-openai"]).toMatchObject({ timeoutMs: 900_000, includeStreamUsage: true });
  expect(PROVIDER_IDLE_TIMEOUT_MS).toBe(120_000);
  expect(JSON.parse(buildOpenAiChatBody({ profile: BUILTIN_PROVIDER_PROFILES["local-openai"]!, messages, stream: true })).stream_options).toEqual({ include_usage: true });
});
