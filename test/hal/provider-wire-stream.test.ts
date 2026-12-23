// Wire-level streaming lets every inference request carry a liveness signal.
// Buffered replies (assessment steps, structured chat) are streamed on the wire
// and still parsed whole; a server that ignores `stream` keeps the JSON path.
import { describe, expect, test } from "bun:test";
import {
  BUILTIN_PROVIDER_PROFILES,
  HalRuntime,
  PROVIDER_IDLE_TIMEOUT_MS,
  ProviderHalAdapter,
  type HalHttpRequest,
  type HalHttpResponse,
  type HalTransport,
  type HalTransportDecision,
} from "../../src/hal/index.ts";

type ExecuteRequest = Parameters<HalRuntime["execute"]>[0];

const makeTextResponse = (status: number, text: string): HalHttpResponse => ({
  status,
  headers: { "content-type": "application/json" },
  body: null,
  textBody: text,
});

const makeSseResponse = (lines: readonly string[]): HalHttpResponse => {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line));
      controller.close();
    },
  });
  return { status: 200, headers: { "content-type": "text/event-stream" }, body };
};

const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;

const stepRequest = {
  mode: "domain-reasoning",
  missionId: "m",
  runId: "r",
  domainId: "field-web",
  domainRevision: "1.0",
  dcsVersion: "1.0",
  questionId: "field-web-surface",
  trustedFraming: { domainId: "field-web", domainRevision: "1.0", dcsVersion: "1.0", questionId: "field-web-surface", objective: "Survey the owned origin.", questionDescription: "Which security headers are missing?", nonGoals: [], allowedLabels: null, requiredEvidenceRoles: [], rulesSummary: ["Report observations only."] },
  allowedCapabilities: [],
  untrustedEvidence: [],
  assessmentStep: { step: 1, phaseId: "survey", state: "{}" },
} as unknown as ExecuteRequest;

const conversationRequest = {
  mode: "conversation",
  missionId: "m",
  runId: null,
  responseFormat: "json-object",
  messages: [{ role: "operator", content: "Return one JSON object." }],
} as unknown as ExecuteRequest;

function capturingTransport(reply: HalHttpResponse) {
  const requests: HalHttpRequest[] = [];
  const transport = async (request: HalHttpRequest): Promise<HalTransportDecision> => {
    requests.push(request);
    return { ok: true, response: reply, latencyMs: 1 };
  };
  return { requests, transport };
}

const localRuntime = (transport: HalTransport) =>
  new HalRuntime(
    new ProviderHalAdapter({
      profile: BUILTIN_PROVIDER_PROFILES["local-openai"]!,
      transport,
      env: {},
    }),
  );

describe("wire streaming of buffered provider replies", () => {
  test("a buffered assessment step is streamed on the wire and parsed whole", async () => {
    const reply = '{"message":"Surveyed.","draftClaim":null,"assessmentIntent":"done","assessmentRationale":"Surveyed.","capabilityProposals":[],"expansionRequests":[],"notes":[]}';
    const pieces = reply.match(/.{1,12}/g) ?? [reply];
    const lines = [
      ...pieces.map(content =>
        sse({ id: "req_local_1", choices: [{ delta: { role: "assistant", content } }] }),
      ),
      sse({ id: "req_local_1", choices: [{ delta: {}, finish_reason: "stop" }] }),
      sse({
        id: "req_local_1",
        choices: [],
        usage: { prompt_tokens: 61, completion_tokens: 21, total_tokens: 82 },
      }),
      "data: [DONE]\n\n",
    ];
    const { requests, transport } = capturingTransport(makeSseResponse(lines));

    const result = await localRuntime(transport).execute(stepRequest);

    expect(result.ok).toBe(true);
    expect(result.telemetry?.streamed).toBe(true);
    const body = JSON.parse(requests[0]!.body ?? "{}") as Record<string, unknown>;
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    expect((body.response_format as { type: string }).type).toBe("json_schema");
    expect(requests[0]!.idleTimeoutMs).toBe(PROVIDER_IDLE_TIMEOUT_MS);
  });

  test("a server that ignores stream still answers a buffered step as JSON", async () => {
    const { requests, transport } = capturingTransport(
      makeTextResponse(200, JSON.stringify({ id: "req_local_2", choices: [{ message: { role: "assistant", content: JSON.stringify({ message: "Surveyed.", draftClaim: null, assessmentIntent: "done", assessmentRationale: "Surveyed.", capabilityProposals: [], expansionRequests: [], notes: [] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 61, completion_tokens: 21 } })),
    );

    const result = await localRuntime(transport).execute(stepRequest);

    expect(result.ok).toBe(true);
    expect(result.telemetry?.streamed).toBe(false);
    expect((JSON.parse(requests[0]!.body ?? "{}") as { stream: boolean }).stream).toBe(true);
    expect(requests[0]!.idleTimeoutMs).toBe(PROVIDER_IDLE_TIMEOUT_MS);
  });

  test("every loopback inference request waits on liveness", async () => {
    const { requests, transport } = capturingTransport(makeTextResponse(200, '{"id":"req_local_3","choices":[{"message":{"role":"assistant","content":"{\\"answer\\":\\"ok\\"}"},"finish_reason":"stop"}]}'));

    const result = await localRuntime(transport).execute(conversationRequest);

    expect(result.ok).toBe(true);
    expect((JSON.parse(requests[0]!.body ?? "{}") as { stream: boolean }).stream).toBe(true);
    expect(requests[0]!.idleTimeoutMs).toBe(PROVIDER_IDLE_TIMEOUT_MS);
  });

  test("Anthropic-protocol replies keep their own stream flag and still wait on liveness", async () => {
    const profile = BUILTIN_PROVIDER_PROFILES["zai-coding-anthropic"]!;
    if (!profile.apiKeyEnv) throw new Error("fixture profile needs an API key variable");
    const { requests, transport } = capturingTransport(makeTextResponse(200, "{}"));
    const runtime = new HalRuntime(
      new ProviderHalAdapter({ profile, transport, env: { [profile.apiKeyEnv]: "fixture-key" } }),
    );

    await runtime.execute(conversationRequest);

    expect(requests).toHaveLength(1);
    expect((JSON.parse(requests[0]!.body ?? "{}") as { stream: boolean }).stream).toBe(false);
    expect(requests[0]!.idleTimeoutMs).toBe(PROVIDER_IDLE_TIMEOUT_MS);
  });
});
