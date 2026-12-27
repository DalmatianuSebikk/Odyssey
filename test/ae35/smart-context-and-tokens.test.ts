import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aggregateUsageRecords,
  ConversationMemoryDistiller,
  extractTurnDigest,
  parseDistilledMemoryReply,
} from "../../src/ae35/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { HalRuntime, ProviderHalAdapter, resolveProviderProfile } from "../../src/hal/index.ts";
import type { HalHttpRequest, HalTransportDecision } from "../../src/hal/provider/transport.ts";
import type { HalConversationRequest, HalModelAdapter, HalModelRequest, HalAdapterResult } from "../../src/hal/types.ts";
import { OdysseyHarness } from "../../src/harness/runner.ts";
import { MonolithStore } from "../../src/monolith/store.ts";

function makeHttpOk(body: string): HalTransportDecision {
  return {
    ok: true,
    response: {
      status: 200,
      headers: { "content-type": "application/json" },
      body: new Response(body).body,
    },
    latencyMs: 1,
  };
}

function makeOkResult(
  adapterId: string,
  modelIdentity: string,
  message: string,
  usage: { input: number; uncachedInput: number; cacheRead: number; cacheWrite: number; output: number; reasoning: number },
): HalAdapterResult {
  return {
    ok: true,
    adapterIdentity: {
      adapterId,
      providerKind: "provider",
      modelIdentity,
      syntheticMock: false,
    },
    output: {
      syntheticMock: false,
      message,
      draftClaim: null,
      capabilityProposals: [],
      expansionRequests: [],
      notes: [],
    },
    providerUsage: usage,
  };
}

function makeHarness(
  store: MonolithStore,
  onCall: (req: HalConversationRequest) => Promise<HalAdapterResult>,
  options?: { memoryDistiller?: ConversationMemoryDistiller | null },
) {
  let tick = 0;
  const now = () => new Date(Date.parse("2026-12-27T19:00:00.000Z") + (tick += 1000)).toISOString();
  const missionId = "smart-ctx-mission";
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [] }));
  const adapter: HalModelAdapter = {
    identity: {
      adapterId: "test-smart-ctx",
      providerKind: "provider",
      modelIdentity: "test-model-v1",
      syntheticMock: false,
    },
    invoke: (req: HalModelRequest) => {
      if (req.mode !== "conversation") throw new Error("Expected conversation request");
      return onCall(req);
    },
  };
  const halRuntime = new HalRuntime(adapter);
  const harness = new OdysseyHarness({
    store,
    supervisor,
    registry: createDefaultDomainRegistry(),
    halRuntime,
    now,
    ...(options?.memoryDistiller !== undefined ? { memoryDistiller: options.memoryDistiller } : {}),
  });
  return { harness, halRuntime, missionId, now };
}

describe("AE-35 smart pruning, goal anchor, KV caching, background distiller & token accounting", () => {
  test("long opening goal (>360 chars) survives pruning & SQLite restart without breaking checkpoint integrity", async () => {
    const dir = mkdtempSync(join(tmpdir(), "smart-goal-"));
    const dbPath = join(dir, "chat.sqlite");
    let store = new MonolithStore({ dbPath });
    const captured: string[][] = [];
    const sampleUsage = { input: 240, uncachedInput: 120, cacheRead: 120, cacheWrite: 0, output: 45, reasoning: 0 };
    try {
      const longOpening =
        "Perform a comprehensive, authorized, non-destructive web penetration test against http://host.docker.internal:8080/WebGoat focusing on authentication bypass, JWT validation, CSRF on state-changing routes, IDOR across lesson parameters, and Spring Actuator exposure. Document every confirmed finding with exact HTTP receipts, CVSS v3.1 vector, and clear reproduction steps while avoiding any destructive payload or logout disruption across the training instance.";
      expect(longOpening.length).toBeGreaterThan(360);

      let { harness, missionId } = makeHarness(store, async (req) => {
        captured.push(req.messages.map((m) => m.content));
        return makeOkResult("test-smart-ctx", "test-model-v1", "## Authentication & JWT Review\n- F-1: Checked /WebGoat/login CSRF behavior.", sampleUsage);
      });

      const first = await harness.chat({ missionId, conversationId: "webgoat", message: longOpening });
      expect(first.ok).toBe(true);

      for (let i = 1; i <= 5; i++) {
        const step = await harness.chat({
          missionId,
          conversationId: "webgoat",
          message: `Inspect lesson module ${i} on /WebGoat/lesson-${i} for IDOR and XSS.`,
          limits: { softBudget: 420, hardLimit: 600, modelContextCapacity: 1000 },
        });
        expect(step.ok).toBe(true);
        expect(step.context!.profile.total).toBeLessThanOrEqual(420);
      }

      // Reopen SQLite from disk to verify MONOLITH WorkingCheckpoint integrity verification passes cleanly.
      store.close();
      store = new MonolithStore({ dbPath });
      ({ harness, missionId } = makeHarness(store, async (req) => {
        captured.push(req.messages.map((m) => m.content));
        return makeOkResult("test-smart-ctx", "test-model-v1", "Final consolidated report ready.", sampleUsage);
      }));

      const reportTurn = await harness.chat({
        missionId,
        conversationId: "webgoat",
        message: "Give me a detailed report with everything you have found so far.",
        limits: { softBudget: 420, hardLimit: 600, modelContextCapacity: 1000 },
      });
      expect(reportTurn.ok).toBe(true);
      expect(reportTurn.context!.profile.total).toBeLessThanOrEqual(420);
      const lastPrompt = captured.at(-1)!.join("\n");
      expect(lastPrompt).toContain("WebGoat");
      expect(lastPrompt).toContain("penetration test");
      // Structured pruned turn digest preserves technical headings/entities without raw unverified prose replay.
      expect(lastPrompt).toContain("prunedTurns");
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("automatic prefix reuse keeps [system, ...includedHistory] byte-identical across turns & Anthropic sets dual cache_control breakpoints cleanly", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const wireRequests: HalConversationRequest[] = [];
    try {
      const { harness, missionId } = makeHarness(store, async (req) => {
        wireRequests.push(req);
        return makeOkResult(
          "test-smart-ctx",
          "test-model-v1",
          `Checked turn ${wireRequests.length} on /WebGoat/csrf`,
          { input: 300, uncachedInput: 60, cacheRead: 240, cacheWrite: 0, output: 40, reasoning: 0 },
        );
      });

      const t1 = await harness.chat({ missionId, conversationId: "kv", message: "Inspect /WebGoat/csrf endpoint" });
      const t2 = await harness.chat({ missionId, conversationId: "kv", message: "Check /WebGoat/csrf response headers" });
      const t3 = await harness.chat({ missionId, conversationId: "kv", message: "Summarize everything you found so far" });

      expect(t1.ok && t2.ok && t3.ok).toBe(true);
      // Default reuseMode is automatically "prefix" with a stable prefixScope across turns.
      expect(t1.context?.profile.reuse?.mode).toBe("prefix");
      expect(wireRequests[0]!.prefixScope).toBeDefined();
      expect(wireRequests[1]!.prefixScope).toBe(wireRequests[0]!.prefixScope);
      expect(wireRequests[2]!.prefixScope).toBe(wireRequests[0]!.prefixScope);

      // Prefix messages [0..2] of turn 3 must match turn 2 verbatim (stable KV cache prefix!).
      expect(wireRequests[2]!.messages[0]).toEqual(wireRequests[1]!.messages[0]);
      expect(wireRequests[2]!.messages[1]).toEqual(wireRequests[1]!.messages[1]);
      expect(wireRequests[2]!.messages[2]).toEqual(wireRequests[1]!.messages[2]);

      // Verify Anthropic adapter adds cache_control on both system and last stable assistant message,
      // and finalizeAnthropicBody preserves exact input/output token accounting.
      const sentHttp: HalHttpRequest[] = [];
      const anthropicAdapter = new ProviderHalAdapter({
        profile: resolveProviderProfile({
          profileId: "anthropic",
          overrides: { contextWindowTokens: 200_000 },
        }),
        env: { ANTHROPIC_API_KEY: "fixture-key" },
        transport: async (req) => {
          sentHttp.push(req);
          return makeHttpOk(
            JSON.stringify({
              content: [{ type: "text", text: "Verified" }],
              stop_reason: "end_turn",
              usage: { input_tokens: 45, cache_creation_input_tokens: 100, cache_read_input_tokens: 855, output_tokens: 120 },
            }),
          );
        },
      });
      const res = await anthropicAdapter.invoke({
        mode: "conversation",
        missionId,
        runId: null,
        prefixScope: "stable-conv-scope",
        outputReservation: 4096,
        messages: [
          { role: "system", content: "Static system prompt" },
          { role: "operator", content: "Turn 1 prompt" },
          { role: "assistant", content: "Turn 1 reply" },
          { role: "operator", content: "Turn 2 prompt" },
        ],
      });
      expect(res.ok).toBe(true);
      expect(res.telemetry?.prefixHint).toBe("anthropic");
      expect(res.providerUsage?.input).toBe(1000);
      expect(res.providerUsage?.uncachedInput).toBe(45);
      expect(res.providerUsage?.cacheWrite).toBe(100);
      expect(res.providerUsage?.cacheRead).toBe(855);
      expect(res.providerUsage?.output).toBe(120);

      const parsedBody = JSON.parse(sentHttp[0]!.body!) as {
        system: unknown;
        messages: Array<{ role: string; content: unknown }>;
        max_tokens: number;
      };
      expect(parsedBody.system).toEqual([{ type: "text", text: "Static system prompt", cache_control: { type: "ephemeral" } }]);
      expect(parsedBody.messages[1]).toEqual({
        role: "assistant",
        content: [{ type: "text", text: "Turn 1 reply", cache_control: { type: "ephemeral" } }],
      });
      expect(parsedBody.messages[2]!.content).toBe("Turn 2 prompt");
      expect(parsedBody.max_tokens).toBe(4096);
    } finally {
      store.close();
    }
  });

  test("idle-window background AI Memory Distiller respects output cap, records transparent usage, injects within budget, and invalidates on correction", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const distillerCalls: HalConversationRequest[] = [];
    const halCalls: HalConversationRequest[] = [];
    try {
      const distillAdapter: HalModelAdapter = {
        identity: {
          adapterId: "test-distiller",
          providerKind: "provider",
          modelIdentity: "distill-model-v1",
          syntheticMock: false,
        },
        invoke: async (req: HalModelRequest) => {
          if (req.mode !== "conversation") throw new Error("Expected conversation request");
          distillerCalls.push(req);
          return makeOkResult(
            "test-distiller",
            "distill-model-v1",
            JSON.stringify({
              goal: "Pentest /WebGoat authentication and CSRF controls",
              confirmed: ["F-2: Missing CSRF token on /WebGoat/csrf endpoint"],
              hypotheses: ["H6: JWT signing key weakness under /WebGoat/JWT"],
              ruledOut: ["Registration validation tested clean"],
              nextSteps: ["Verify JWT secret strength"],
            }),
            { input: 420, uncachedInput: 420, cacheRead: 0, cacheWrite: 0, output: 85, reasoning: 0 },
          );
        },
      };
      const memoryDistiller = new ConversationMemoryDistiller({
        store,
        runtime: new HalRuntime(distillAdapter),
        idleDelayMs: 5,
      });

      const { harness, missionId } = makeHarness(
        store,
        async (req) => {
          halCalls.push(req);
          return makeOkResult(
            "test-smart-ctx",
            "test-model-v1",
            `## Finding Update ${halCalls.length}\nAnalyzed /WebGoat/step-${halCalls.length} CSRF and JWT.`,
            { input: 200, uncachedInput: 100, cacheRead: 100, cacheWrite: 0, output: 50, reasoning: 0 },
          );
        },
        { memoryDistiller },
      );

      // Run 6 tight-budget turns so older turns are pruned out of the sliding window.
      const tight = { softBudget: 540, hardLimit: 720, modelContextCapacity: 1024 };
      for (let i = 1; i <= 6; i++) {
        const res = await harness.chat({
          missionId,
          conversationId: "distill-conv",
          message: `Probe WebGoat endpoint /WebGoat/step-${i} for CSRF and JWT issues with details ${"x".repeat(60)}`,
          limits: tight,
        });
        expect(res.ok).toBe(true);
        expect(res.context!.profile.total).toBeLessThanOrEqual(tight.softBudget);
      }

      await memoryDistiller.flushForTests();

      // Background distiller ran with strict output cap (512) and zero tool capabilities.
      expect(distillerCalls.length).toBeGreaterThanOrEqual(1);
      expect(distillerCalls[0]!.outputReservation).toBe(512);
      expect(distillerCalls[0]!.generationWindow).toBe(512);
      expect(distillerCalls[0]!.allowedCapabilities).toEqual([]);

      // Memory persisted independently in conversation_memory without breaking WorkingCheckpoint hash integrity.
      const savedMemory = store.getConversationMemory(missionId, "distill-conv");
      expect(savedMemory).not.toBeNull();
      expect(savedMemory!.confirmed).toContain("F-2: Missing CSRF token on /WebGoat/csrf endpoint");
      expect(store.getConversationContext(missionId, "distill-conv")).not.toBeNull();

      // Next turn receives the advisory workingMemory while strictly staying <= softBudget.
      const afterDistill = await harness.chat({
        missionId,
        conversationId: "distill-conv",
        message: "Give me a report of everything you found on WebGoat",
        limits: tight,
      });
      expect(afterDistill.ok).toBe(true);
      expect(afterDistill.context!.profile.total).toBeLessThanOrEqual(tight.softBudget);
      const sentAfterDistill = halCalls.at(-1)!.messages.map((m) => m.content).join("\n");
      expect(sentAfterDistill).toContain("workingMemory");
      expect(sentAfterDistill).toContain("F-2: Missing CSRF token on /WebGoat/csrf endpoint");

      // Token accounting transparency: every HAL turn + background distiller call is recorded in MONOLITH.
      const allUsage = store.listUsage(missionId);
      const distillUsage = allUsage.filter((u) => u.operation === "ae35.memory-distill");
      expect(distillUsage.length).toBeGreaterThanOrEqual(1);
      expect(distillUsage[0]!.providerTokens.input).toBe(420);
      expect(distillUsage[0]!.providerTokens.output).toBe(85);

      const aggregated = aggregateUsageRecords(allUsage);
      const expectedProviderInput = 7 * 200 + distillUsage.length * 420;
      const expectedProviderOutput = 7 * 50 + distillUsage.length * 85;
      expect(aggregated.reportedProviderInputTokens).toBe(expectedProviderInput);
      expect(aggregated.reportedProviderOutputTokens).toBe(expectedProviderOutput);

      // Correction advances floor -> stale aiMemory is immediately suppressed!
      const afterCorrection = await harness.chat({
        missionId,
        conversationId: "distill-conv",
        message: "Correction: focus only on GraphQL endpoints now",
        limits: tight,
      });
      expect(afterCorrection.ok).toBe(true);
      const sentAfterCorrection = halCalls.at(-1)!.messages.map((m) => m.content).join("\n");
      expect(sentAfterCorrection).not.toContain("workingMemory");
      expect(sentAfterCorrection).not.toContain("F-2: Missing CSRF token");

      // Deleting conversation cleanly removes conversation_memory (no FK error).
      store.deleteConversation(missionId, "distill-conv", "2026-12-27T19:30:00.000Z");
      expect(store.getConversationMemory(missionId, "distill-conv")).toBeNull();
    } finally {
      store.close();
    }
  });

  test("extractTurnDigest and parseDistilledMemoryReply reject unstructured noise and malformed JSON", () => {
    expect(extractTurnDigest(1, "Check status", "UNVERIFIED-OLD-CLAIM")).toBeNull();
    expect(extractTurnDigest(1, "A".repeat(500), "## Heading")).toBeNull();
    const valid = extractTurnDigest(
      3,
      "Inspect /WebGoat/login for CSRF issues",
      "## Confirmed Findings\nF-1: CSRF on /WebGoat/login (CVE-2024-12345)",
    );
    expect(valid).not.toBeNull();
    expect(valid!.entities).toContain("CSRF");
    expect(valid!.entities).toContain("CVE-2024-12345");
    expect(valid!.entities).toContain("F-1");

    expect(parseDistilledMemoryReply("not json at all")).toBeNull();
    expect(parseDistilledMemoryReply("{}")).toBeNull();
    const parsed = parseDistilledMemoryReply('```json\n{"goal":"Audit auth","confirmed":["A","a","B"]}\n```');
    expect(parsed).toEqual({
      goal: "Audit auth",
      confirmed: ["A", "B"],
      hypotheses: [],
      ruledOut: [],
      nextSteps: [],
    });
  });
});
