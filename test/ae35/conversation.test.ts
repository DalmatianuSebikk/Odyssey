import { describe, expect, test } from "bun:test";
import {
  ANTHROPIC_OVERLAP_SEMANTICS,
  OPENAI_OVERLAP_SEMANTICS,
  aggregateUsageRecords,
  compileConversationContext,
  createUsageRecord,
} from "../../src/ae35/index.ts";
import type { ConversationMessage } from "../../src/contracts/index.ts";

function makeMessage(
  seq: number,
  role: "operator" | "assistant",
  content: string,
  missionId = "general",
): ConversationMessage {
  return {
    messageId: `msg_${seq}`,
    conversationId: "conv_1",
    missionId,
    sequence: seq,
    role,
    content,
    attribution:
      role === "assistant"
        ? {
            adapterId: "hal-provider:openai-compatible:zai-coding",
            modelIdentity: "glm-5.4",
            syntheticMock: false,
          }
        : null,
    usageId: null,
    createdAt: `2026-12-12T12:00:0${seq}Z`,
  };
}

describe("AE-35 M1 conversation context compilation", () => {
  test("preserves system framing and latest operator turn while trimming oldest history under softBudget", () => {
    const history: ConversationMessage[] = [
      makeMessage(1, "operator", "Old message one: " + "A".repeat(320)),
      makeMessage(2, "assistant", "Old reply one: " + "B".repeat(320)),
      makeMessage(3, "operator", "Recent question"),
      makeMessage(4, "assistant", "Recent answer"),
    ];

    const compiled = compileConversationContext({
      missionId: "general",
      conversationId: "conv_1",
      systemPrompt: "You are ODYSSEY HAL.",
      history,
      operatorMessage: "What should we check next?",
      limits: { softBudget: 80, hardLimit: 400, modelContextCapacity: 1000 },
      compiledAt: "2026-12-12T12:01:00Z",
    });

    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    // System prompt + recent history + latest operator message preserved; oldest dropped explicitly
    expect(compiled.messages[0]!.role).toBe("system");
    expect(compiled.messages[compiled.messages.length - 1]!.content).toBe(
      "What should we check next?",
    );
    expect(compiled.omissions.length).toBeGreaterThanOrEqual(1);
    expect(compiled.omissions.some((o) => o.sourceId === "msg_1")).toBe(true);
    expect(compiled.metrics.requiredContextBlocked).toBe(false);
    expect(compiled.usage.operation).toBe("ae35.conversation-compile");
    expect(compiled.usage.conversationId).toBe("conv_1");
    expect(compiled.usage.runId).toBeNull();
    const layers = compiled.usage.conversationLayers!;
    expect(layers.system + layers.current + layers.history).toBe(compiled.metrics.estimatedTotalUnits);
    expect(layers.excludedIds).toEqual(compiled.omissions.map(o => o.sourceId));
  });

  test("flags requiredContextBlocked when system framing + latest operator turn exceed hardLimit and modelContextCapacity", () => {
    const compiled = compileConversationContext({
      missionId: "general",
      conversationId: "conv_2",
      systemPrompt: "System framing: " + "S".repeat(400),
      history: [],
      operatorMessage: "Huge prompt: " + "P".repeat(400),
      limits: { softBudget: 50, hardLimit: 100, modelContextCapacity: 200 },
      compiledAt: "2026-12-12T12:02:00Z",
    });

    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.metrics.requiredContextBlocked).toBe(true);
    expect(compiled.metrics.blockedReason).toContain("hardLimit");
    expect(compiled.metrics.blockedReason).toContain("modelContextCapacity");
  });

  test("rejects foreign-mission history messages defensively", () => {
    const compiled = compileConversationContext({
      missionId: "mission-a",
      conversationId: "conv_a",
      systemPrompt: "Sys",
      history: [makeMessage(1, "operator", "Leaked from B", "mission-b")],
      operatorMessage: "Hi",
      limits: { softBudget: 500, hardLimit: 1000, modelContextCapacity: 2000 },
      compiledAt: "2026-12-12T12:03:00Z",
    });
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      expect(compiled.errorCode).toBe("scope-mismatch");
    }
  });
});

describe("AE-35 M1 extended usage accounting", () => {
  test("aggregates reported breakdown, retries, latency and preserves null for mixed unknown totals", () => {
    const rec1 = createUsageRecord({
      missionId: "m1",
      runId: null,
      conversationId: "conv_1",
      operation: "hal.conversation",
      rawSource: "hal-provider",
      adapterId: "hal-provider:openai-compatible:zai-coding",
      modelIdentity: "glm-5.4",
      syntheticMock: false,
      estimatedInputUnits: 40,
      estimatedOutputUnits: 15,
      providerUsage: {
        input: 100,
        uncachedInput: 60,
        cacheRead: 40,
        output: 35,
        reasoning: 10,
        overlapSemantics: OPENAI_OVERLAP_SEMANTICS,
      },
      telemetry: {
        requestCount: 2,
        latencyMs: 320,
        httpStatus: 200,
        providerRequestId: "req_1",
        streamed: true,
        rawUsage: { prompt_tokens: 100 },
      },
      recordedAt: "2026-12-12T12:00:00Z",
    });

    const rec2 = createUsageRecord({
      missionId: "m1",
      runId: null,
      conversationId: "conv_1",
      operation: "hal.conversation",
      rawSource: "hal-provider",
      adapterId: "hal-provider:anthropic:zai-coding-anthropic",
      modelIdentity: "glm-5.4",
      syntheticMock: false,
      estimatedInputUnits: 50,
      estimatedOutputUnits: 20,
      providerUsage: {
        input: 80,
        uncachedInput: 50,
        cacheRead: 20,
        cacheWrite: 10,
        output: 25,
        overlapSemantics: ANTHROPIC_OVERLAP_SEMANTICS,
      },
      telemetry: {
        requestCount: 1,
        latencyMs: 180,
        httpStatus: 200,
        providerRequestId: "msg_2",
        streamed: true,
        rawUsage: { input_tokens: 50 },
      },
      recordedAt: "2026-12-12T12:01:00Z",
    });

    const bothReported = aggregateUsageRecords([rec1, rec2]);
    expect(bothReported.providerOperationsCount).toBe(2);
    expect(bothReported.providerReportedOperations).toBe(2);
    expect(bothReported.unreportedProviderOperationsCount).toBe(0);
    expect(bothReported.totalProviderInputTokens).toBe(180);
    expect(bothReported.totalProviderOutputTokens).toBe(60);
    expect(bothReported.reportedProviderUncachedInputTokens).toBe(110);
    expect(bothReported.reportedProviderCacheReadTokens).toBe(60);
    expect(bothReported.reportedProviderCacheWriteTokens).toBe(10);
    expect(bothReported.reportedProviderReasoningTokens).toBe(10);
    expect(bothReported.totalProviderRequests).toBe(3);
    expect(bothReported.totalProviderLatencyMs).toBe(500);
    expect(bothReported.overlapSemanticsSeen).toHaveLength(2);

    // Local AE-35 compile records never call a provider: they do not invalidate exact provider totals
    // and do not double-count estimatedInputUnits alongside the matching HAL invocation.
    const compileRec = createUsageRecord({
      missionId: "m1",
      runId: null,
      conversationId: "conv_1",
      operation: "ae35.conversation-compile",
      rawSource: "ae35-estimator",
      adapterId: "ae35",
      modelIdentity: null,
      syntheticMock: true,
      estimatedInputUnits: 40,
      estimatedOutputUnits: null,
      providerUsage: null,
      recordedAt: "2026-12-12T12:00:00Z",
    });
    const withCompile = aggregateUsageRecords([compileRec, rec1]);
    expect(withCompile.totalEstimatedInputUnits).toBe(40);
    expect(withCompile.totalProviderInputTokens).toBe(100);
    expect(withCompile.totalProviderOutputTokens).toBe(35);
    expect(withCompile.reportedProviderInputTokens).toBe(100);
    expect(withCompile.reportedProviderOutputTokens).toBe(35);
    expect(withCompile.providerOperationsCount).toBe(1);
    expect(withCompile.unreportedProviderOperationsCount).toBe(0);
    expect(withCompile.totalProviderRequests).toBe(2);

    // Mixing with an unreported HAL provider operation keeps exact totals null while preserving reported breakdown
    const unreportedProviderRec = createUsageRecord({
      missionId: "m1",
      runId: null,
      conversationId: "conv_1",
      operation: "hal.conversation",
      rawSource: "hal-provider",
      adapterId: "hal-provider:openai-compatible:zai-coding",
      modelIdentity: "glm-5.4",
      syntheticMock: false,
      estimatedInputUnits: 30,
      estimatedOutputUnits: null,
      providerUsage: null,
      telemetry: {
        requestCount: 1,
        latencyMs: 90,
        httpStatus: 500,
        providerRequestId: null,
        streamed: false,
        rawUsage: null,
      },
      recordedAt: "2026-12-12T12:02:00Z",
    });
    const mixed = aggregateUsageRecords([compileRec, rec1, unreportedProviderRec]);
    expect(mixed.totalEstimatedInputUnits).toBe(70);
    expect(mixed.totalProviderInputTokens).toBeNull();
    expect(mixed.totalProviderOutputTokens).toBeNull();
    expect(mixed.reportedProviderInputTokens).toBe(100);
    expect(mixed.reportedProviderOutputTokens).toBe(35);
    expect(mixed.providerOperationsCount).toBe(2);
    expect(mixed.unreportedProviderOperationsCount).toBe(1);
    expect(mixed.totalProviderRequests).toBe(3);
  });
});

test("history is a contiguous suffix of whole exchanges, even when a correction is long", () => {
  const turn = [
    makeMessage(1,"operator","Use dollars"), makeMessage(2,"assistant","OK"),
    makeMessage(3,"operator","Use euros instead. " + "x".repeat(900)), makeMessage(4,"assistant","OK"),
    makeMessage(5,"operator","Add tax?"), makeMessage(6,"assistant","Yes"),
  ];
  const compile = (history: ConversationMessage[]) => compileConversationContext({
    missionId:"general", conversationId:"conv_1", history, systemPrompt:"Calculate",
    operatorMessage:"Total?", compiledAt:"2026-12-17T00:00:00Z",
    limits:{softBudget:100, hardLimit:400, modelContextCapacity:900},
  });
  const gap = compile([turn[0]!,turn[1]!,turn[4]!,turn[5]!]);
  if (!gap.ok) throw Error(gap.message);
  expect(gap.messages.map(x=>x.content)).toEqual(["Calculate","Add tax?","Yes","Total?"]);
  const result = compile(turn);
  if (!result.ok) throw Error(result.message);
  expect(result.messages.map(x=>x.content)).toEqual(["Calculate","Add tax?","Yes","Total?"]);
  expect(result.omissions.map(x=>x.sourceId)).toEqual(["msg_1","msg_2","msg_3","msg_4"]);
});

test("old blank answers do not poison a conversation or restore superseded instructions", () => {
  const result = compileConversationContext({missionId:"general", conversationId:"conv_1",
    history:[makeMessage(1,"operator","Old"),makeMessage(2,"assistant","  ")],
    systemPrompt:"Record", operatorMessage:"Retry", compiledAt:"2026-12-17T00:00:00Z",
    limits:{softBudget:100,hardLimit:400,modelContextCapacity:900}});
  if (!result.ok) throw Error(result.message);
  expect(result.messages.map(x=>x.content)).toEqual(["Record","Retry"]);
  expect(result.omissions).toHaveLength(2);
});

test("repeat history IDs cannot inflate the budget or smuggle a different message", () => {
  const first = makeMessage(1, "operator", "First");
  const second = makeMessage(2, "assistant", "Second");
  const request = { missionId: "general", conversationId: "conv_1", systemPrompt: "system", operatorMessage: "Now",
    limits: { softBudget: 500, hardLimit: 700, modelContextCapacity: 900 }, compiledAt: "2026-12-17T00:00:00Z" };
  const clean = compileConversationContext({ ...request, history: [first, second] });
  expect(compileConversationContext({ ...request, history: [first, first, second] })).toEqual(clean);
  expect(compileConversationContext({ ...request, history: [first, { ...first, content: "conflict" }, second] }).ok).toBe(false);
});
test("CTX pressure boundaries select deterministic history recovery stages",async()=>{
  const {stageFor}=await import("../../src/ae35/working-context.ts");
  expect([0,.399,.4,.6,.75,.85,1.3].map(stageFor)).toEqual(["normal","normal","prune","compact","rebuild","recover","recover"]);
});
