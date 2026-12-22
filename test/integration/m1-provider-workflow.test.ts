import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  ChandraSupervisor,
  createM1ProviderPolicy,
} from "../../src/chandra/index.ts";
import { runCli, type CliIo } from "../../src/cli/main.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import {
  assessCveApplicability,
} from "../../src/discovery/cve-applicability/index.ts";
import {
  resolveProviderProfile,
  type HalHttpRequest,
  type HalTransport,
  type HalTransportDecision,
} from "../../src/hal/index.ts";
import {
  OdysseyHarness,
  createProviderHalRuntime,
} from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { loadFixtures } from "../helpers/fixtures.ts";
import { NETWORK_TRIPWIRE_MESSAGE } from "../helpers/no-network.ts";

const FAKE_ZAI_SECRET = "FAKE_ZAI_CODING_SECRET_DO_NOT_PERSIST_999";
const FAKE_OPENAI_SECRET = "FAKE_OPENAI_SECRET_DO_NOT_PERSIST_888";

const networkTripwire: typeof fetch = async () => {
  throw new Error(NETWORK_TRIPWIRE_MESSAGE);
};

describe("offline test-suite guard (no real network, no real keys)", () => {
  test("preloaded global fetch trips instead of leaving the machine", async () => {
    await expect(fetch("https://example.invalid/never-reached")).rejects.toThrow(
      NETWORK_TRIPWIRE_MESSAGE,
    );
  });

  test("CLI threads deps.fetchImpl into the live-fetch path, so a dropped transport cannot reach the network", async () => {
    const lines: string[] = [];
    const io: CliIo = {
      stdout: (text) => lines.push(text),
      stderr: (text) => lines.push(text),
    };
    // No injected transport on purpose: the command must use the injected fetchImpl (tripwire).
    const res = await runCli(["models", "--hal-profile", "zai-coding", "--json"], io, {
      env: { ZAI_API_KEY: FAKE_ZAI_SECRET },
      fetchImpl: networkTripwire,
      sleep: async () => {},
    });
    expect(res.exitCode).toBe(1);
    expect(lines.join("\n")).toContain(NETWORK_TRIPWIRE_MESSAGE);
  });
});

function makeStream(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(enc.encode(chunk));
      }
      controller.close();
    },
  });
}

function jsonResponse(
  status: number,
  payload: unknown,
  headers: Record<string, string> = {},
): HalTransportDecision {
  return {
    ok: true,
    response: {
      status,
      headers: { "content-type": "application/json", ...headers },
      body: makeStream([JSON.stringify(payload)]),
    },
    latencyMs: 14,
  };
}

function sseResponse(chunks: readonly string[]): HalTransportDecision {
  return {
    ok: true,
    response: {
      status: 200,
      headers: { "content-type": "text/event-stream" },
      body: makeStream(chunks),
    },
    latencyMs: 22,
  };
}

function captureCliIo(): {
  readonly io: CliIo;
  readonly stdout: string[];
  readonly stderr: string[];
  readonly rawChunks: string[];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const rawChunks: string[] = [];
  return {
    stdout,
    stderr,
    rawChunks,
    io: {
      stdout: (text) => stdout.push(text),
      stderr: (text) => stderr.push(text),
      writeRaw: (text) => rawChunks.push(text),
    },
  };
}

/**
 * Builds a deterministic fake Z.AI Coding Plan provider response carrying a valid
 * `DraftClaim` matching the exact citations of `case-01-affected`.
 */
function buildCase01ModelDraftJson(params: {
  readonly missionId: string;
  readonly runId: string;
  readonly adapterId: string;
  readonly modelIdentity: string;
  readonly mutateHallucination?: boolean;
}): string {
  const loaded = loadFixtures(
    [
      {
        path: "case-01-affected/inventory.json",
        artifactKind: "inventory",
        mediaType: "application/json",
      },
      {
        path: "case-01-affected/advisory.json",
        artifactKind: "advisory",
        mediaType: "application/json",
      },
      {
        path: "case-01-affected/configuration.json",
        artifactKind: "configuration",
        mediaType: "application/json",
      },
      {
        path: "case-01-affected/background-notes.json",
        artifactKind: "background-notes",
        mediaType: "application/json",
      },
    ],
    { missionId: params.missionId, runId: params.runId },
  );
  const assessed = assessCveApplicability(loaded.evidence);
  if (!assessed.ok) {
    throw new Error("Unexpected case-01 assessment failure");
  }

  const supportingCitations = params.mutateHallucination
    ? [
        {
          evidenceId: "ev_fabricated_hallucination",
          contentHash: "sha256:" + "f".repeat(64),
          locator: "/component/version",
          role: "inventory",
        },
      ]
    : assessed.requiredSupportingCitations;

  return JSON.stringify({
    message: "Assessed synthetic case-01-affected via GLM-5.4.",
    draftClaim: {
      claimId: `claim_provider_${params.runId}`,
      missionId: params.missionId,
      runId: params.runId,
      domainId: "cve-research-applicability",
      domainRevision: "0.2",
      dcsVersion: "0.1",
      questionId: "applicability",
      statement:
        "Synthetic inventory version 1.4.2 satisfies SYN-CVE-2026-0001 range >=1.0.0,<1.5.0 and prerequisite legacyXmlParser=true.",
      domainLabel: params.mutateHallucination ? "unaffected" : assessed.expectedLabel,
      basis: "inferred",
      certainty: "evidence-backed",
      severity: "unknown",
      exploitability: "unknown",
      synthetic: true,
      supportingCitations,
      contradictoryCitations: assessed.requiredContradictoryCitations,
      missingPrerequisites: assessed.missingPrerequisites,
      environmentalConditions: [],
      limitations: assessed.limitations,
      attribution: {
        actorKind: "model",
        actorId: params.adapterId,
        modelIdentity: params.modelIdentity,
        syntheticMock: false,
      },
    },
    capabilityProposals: [],
    expansionRequests: [],
    notes: ["Provider model JSON draft"],
  });
}

describe("M1 end-to-end provider workflow (Z.AI Coding Plan & OpenAI, offline fake transport)", () => {
  test("executes full synthetic assessment with zai-coding provider, verifies CHANDRA egress/validation and secret hygiene", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-m1-run-"));
    const dbPath = join(dir, "odyssey.sqlite");
    const store = new MonolithStore({ dbPath });
    try {
      const missionId = "m1-zai-assess";
      const runId = "run-zai-01";
      const profile = resolveProviderProfile({ profileId: "zai-coding", overrides: { maxRetries: 1 } });
      const policy = createM1ProviderPolicy({
        missionId,
        allowedFixtureRoots: [resolve("fixtures/m0-cve")],
        allowedProviderHosts: ["api.z.ai"],
      });
      const supervisor = new ChandraSupervisor(policy);
      const seenRequests: HalHttpRequest[] = [];

      let attempt = 0;
      const fakeTransport: HalTransport = async (req) => {
        seenRequests.push(req);
        attempt += 1;
        // Inject one transient 429 to confirm retry counting and CHANDRA per-attempt audit
        if (attempt === 1) {
          return jsonResponse(429, { error: { message: "rate limited" } });
        }
        const content = buildCase01ModelDraftJson({
          missionId,
          runId,
          adapterId: "hal-provider:openai-compatible:zai-coding",
          modelIdentity: "glm-5.4",
        });
        return jsonResponse(
          200,
          {
            id: "chatcmpl_zai_001",
            choices: [{ message: { content }, finish_reason: "stop" }],
            usage: {
              prompt_tokens: 420,
              completion_tokens: 185,
              prompt_tokens_details: { cached_tokens: 120 },
              completion_tokens_details: { reasoning_tokens: 45 },
            },
          },
          { "x-request-id": "zai-req-001" },
        );
      };

      const { runtime } = createProviderHalRuntime({
        profile,
        supervisor,
        store,
        env: { ZAI_API_KEY: FAKE_ZAI_SECRET },
        transport: fakeTransport,
        sleep: async () => {},
      });

      const harness = new OdysseyHarness({
        store,
        supervisor,
        registry: createDefaultDomainRegistry(),
        halRuntime: runtime,
      });

      const outcome = await harness.runAssessment({
        missionId,
        runId,
        objective: "M1 provider-backed synthetic CVE applicability assessment",
        domainId: "cve-research-applicability",
        domainRevision: "0.2",
        dcsVersion: "0.1",
        questionId: "applicability",
        artifacts: [
          {
            sourceId: "case-01-affected/inventory.json",
            sourcePath: resolve("fixtures/m0-cve/case-01-affected/inventory.json"),
            artifactKind: "inventory",
            mediaType: "application/json",
          },
          {
            sourceId: "case-01-affected/advisory.json",
            sourcePath: resolve("fixtures/m0-cve/case-01-affected/advisory.json"),
            artifactKind: "advisory",
            mediaType: "application/json",
          },
          {
            sourceId: "case-01-affected/configuration.json",
            sourcePath: resolve("fixtures/m0-cve/case-01-affected/configuration.json"),
            artifactKind: "configuration",
            mediaType: "application/json",
          },
        ],
      });

      expect(outcome.ok).toBe(true);
      expect(outcome.state).toBe("completed");
      expect(outcome.acceptedResult).not.toBeNull();
      expect(outcome.acceptedResult?.syntheticMock).toBe(false);
      expect(outcome.acceptedResult?.modelIdentity).toBe("glm-5.4");
      expect(outcome.acceptedResult?.draft?.domainLabel).toBe("affected");
      expect(outcome.acceptedResult?.draft?.attribution.actorKind).toBe("model");

      // Both attempts hit the dedicated Z.AI Coding Plan URL (not pay-as-you-go /api/paas/v4)
      expect(seenRequests).toHaveLength(2);
      expect(seenRequests[0]!.url).toBe("https://api.z.ai/api/coding/paas/v4/chat/completions");

      // Provider usage + retry telemetry recorded faithfully
      const halUsage = outcome.usage.find((u) => u.operation === "hal.domain-reasoning");
      expect(halUsage).toBeDefined();
      expect(halUsage?.syntheticMock).toBe(false);
      expect(halUsage?.providerTokens.input).toBe(420);
      expect(halUsage?.providerTokens.uncachedInput).toBe(300);
      expect(halUsage?.providerTokens.cacheRead).toBe(120);
      expect(halUsage?.providerTokens.output).toBe(185);
      expect(halUsage?.providerTokens.reasoning).toBe(45);
      expect(halUsage?.telemetry?.requestCount).toBe(2);
      expect(halUsage?.telemetry?.httpStatus).toBe(200);

      // CHANDRA persisted egress audits for BOTH attempts
      const view = store.getRunInspectionView(missionId, runId);
      expect(view).not.toBeNull();
      const egressAudits = view!.audit.filter((a) => a.category === "egress");
      expect(egressAudits).toHaveLength(2);
      expect(egressAudits.every((a) => a.decision === "allow")).toBe(true);

      // Secret hygiene: credential must NEVER appear anywhere in SQLite bytes
      store.close();
      const rawDbBytes = readFileSync(dbPath, "utf8");
      expect(rawDbBytes).not.toContain(FAKE_ZAI_SECRET);
    } finally {
      try {
        store.close();
      } catch {
        // already closed
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("rejects hallucinated provider draft while persisting rejected diagnostics and provider usage", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const missionId = "m1-hallucination";
      const runId = "run-hallucination-01";
      const profile = resolveProviderProfile({ profileId: "openai" });
      const supervisor = new ChandraSupervisor(
        createM1ProviderPolicy({
          missionId,
          allowedFixtureRoots: [resolve("fixtures/m0-cve")],
          allowedProviderHosts: ["api.openai.com"],
        }),
      );

      const { runtime } = createProviderHalRuntime({
        profile,
        supervisor,
        store,
        env: { OPENAI_API_KEY: FAKE_OPENAI_SECRET },
        transport: async () =>
          jsonResponse(200, {
            id: "chatcmpl_bad",
            choices: [
              {
                message: {
                  content: buildCase01ModelDraftJson({
                    missionId,
                    runId,
                    adapterId: "hal-provider:openai-compatible:openai",
                    modelIdentity: "gpt-4.1-mini",
                    mutateHallucination: true,
                  }),
                },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 300, completion_tokens: 90 },
          }),
      });

      const harness = new OdysseyHarness({
        store,
        supervisor,
        registry: createDefaultDomainRegistry(),
        halRuntime: runtime,
      });

      const outcome = await harness.runAssessment({
        missionId,
        runId,
        objective: "Verify provider hallucination rejection",
        domainId: "cve-research-applicability",
        domainRevision: "0.2",
        dcsVersion: "0.1",
        questionId: "applicability",
        artifacts: [
          {
            sourceId: "case-01-affected/inventory.json",
            sourcePath: resolve("fixtures/m0-cve/case-01-affected/inventory.json"),
            artifactKind: "inventory",
            mediaType: "application/json",
          },
          {
            sourceId: "case-01-affected/advisory.json",
            sourcePath: resolve("fixtures/m0-cve/case-01-affected/advisory.json"),
            artifactKind: "advisory",
            mediaType: "application/json",
          },
          {
            sourceId: "case-01-affected/configuration.json",
            sourcePath: resolve("fixtures/m0-cve/case-01-affected/configuration.json"),
            artifactKind: "configuration",
            mediaType: "application/json",
          },
        ],
      });

      expect(outcome.ok).toBe(false);
      expect(outcome.state).toBe("failed");
      expect(outcome.acceptedResult).toBeNull();
      expect(outcome.rejectedResult).not.toBeNull();
      expect(outcome.rejectedResult?.status).toBe("rejected");
      expect(
        outcome.usage.some(
          (u) =>
            u.operation === "hal.domain-reasoning" && u.providerTokens.input === 300,
        ),
      ).toBe(true);
    } finally {
      store.close();
    }
  });

  test("CLI supports hal status/test, models, persistent streaming chat, run linking, usage and egress denial", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-m1-cli-"));
    const dbPath = join(dir, "cli.sqlite");
    const halConfigPath = join(dir, "hal.json");
    const badConfigPath = join(dir, "bad-hal.json");
    try {
      writeFileSync(
        halConfigPath,
        JSON.stringify({
          defaultProfile: "zai-coding",
          profiles: {
            "my-coding": {
              id: "my-coding",
              label: "Custom Coding Plan",
              protocol: "openai-compatible",
              baseUrl: "https://api.z.ai/api/coding/paas/v4",
              model: "glm-5.4",
              apiKeyEnv: "ZAI_API_KEY",
              extraBody: { thinking: { type: "enabled" } },
            },
          },
        }),
      );
      writeFileSync(
        badConfigPath,
        JSON.stringify({
          profiles: {
            leaked: {
              id: "leaked",
              label: "Leaked",
              protocol: "openai-compatible",
              baseUrl: "https://api.z.ai/api/coding/paas/v4",
              model: "glm-5.4",
              apiKeyEnv: "ZAI_API_KEY",
              apiKey: "should-be-rejected",
            },
          },
        }),
      );

      const seenRequests: Array<{ url: string; body: string | null }> = [];
      const fakeTransport: HalTransport = async (req) => {
        seenRequests.push({ url: req.url, body: req.body });

        if (req.method === "GET" && req.url.endsWith("/models")) {
          if (req.url.includes("/api/anthropic/")) {
            return jsonResponse(404, { error: "not supported" });
          }
          return jsonResponse(200, {
            data: [
              { id: "glm-5.4", owned_by: "z.ai" },
              { id: "glm-5.3-flash", owned_by: "z.ai" },
            ],
          });
        }

        const parsedBody = req.body ? (JSON.parse(req.body) as Record<string, unknown>) : {};
        if (req.url.includes("/api/anthropic/")) {
          return sseResponse([
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_cli","usage":{"input_tokens":40,"cache_read_input_tokens":10,"cache_creation_input_tokens":0,"output_tokens":0}}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Anthropic "}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"reply"}}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":8}}\n\n',
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ]);
        }

        if (parsedBody.stream === true) {
          const messages = parsedBody.messages as Array<{ role: string; content: string }>;
          const turnCount = messages.filter((m) => m.role === "user").length;
          return sseResponse([
            `data: {"id":"stream_${turnCount}","choices":[{"delta":{"content":"Turn ${turnCount}: "}}]}\n\n`,
            `data: {"id":"stream_${turnCount}","choices":[{"delta":{"content":"streaming works."}}]}\n\n`,
            `data: {"id":"stream_${turnCount}","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":${50 * turnCount},"completion_tokens":12,"prompt_tokens_details":{"cached_tokens":10}}}\n\n`,
            "data: [DONE]\n\n",
          ]);
        }

        return jsonResponse(200, {
          id: "probe_1",
          choices: [{ message: { content: "OK glm-5.4" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 18, completion_tokens: 4 },
        });
      };

      const fakeEnv = {
        ZAI_API_KEY: FAKE_ZAI_SECRET,
        OPENAI_API_KEY: FAKE_OPENAI_SECRET,
      };
      const deps = {
        env: fakeEnv,
        transport: fakeTransport,
        sleep: async () => {},
        // Any CLI path that falls through to real fetch fails loudly instead of leaving the machine.
        fetchImpl: networkTripwire,
      };

      // 1. Secret-containing config is rejected
      const badCfgIo = captureCliIo();
      const badCfgRes = await runCli(
        ["hal", "status", "--hal-config", badConfigPath],
        badCfgIo.io,
        deps,
      );
      expect(badCfgRes.exitCode).toBe(1);
      expect(badCfgIo.stderr.join("\n")).toContain("apiKey");

      // 2. hal status lists custom profile + built-in presets without reading secrets
      const statusIo = captureCliIo();
      const statusRes = await runCli(
        ["hal", "status", "--hal-config", halConfigPath, "--json"],
        statusIo.io,
        deps,
      );
      expect(statusRes.exitCode).toBe(0);
      const statusJson = JSON.parse(statusIo.stdout.join("\n")) as {
        profiles: Array<{ id: string }>;
        defaultProfile: string;
      };
      expect(statusJson.defaultProfile).toBe("zai-coding");
      expect(statusJson.profiles.some((p) => p.id === "my-coding")).toBe(true);

      // 3. hal test probes zai-coding cleanly
      const testIo = captureCliIo();
      const testRes = await runCli(
        ["hal", "test", "--hal-profile", "zai-coding", "--json"],
        testIo.io,
        deps,
      );
      expect(testRes.exitCode).toBe(0);
      const testJson = JSON.parse(testIo.stdout.join("\n")) as {
        ok: boolean;
        reply: string;
      };
      expect(testJson.ok).toBe(true);
      expect(testJson.reply).toBe("OK glm-5.4");

      // 4. models discovery (live on zai-coding, explicit profile-fallback on 404 zai-coding-anthropic)
      const modelsIo = captureCliIo();
      const requestsBeforeModels = seenRequests.length;
      const modelsRes = await runCli(
        ["models", "--hal-profile", "zai-coding", "--json"],
        modelsIo.io,
        deps,
      );
      expect(modelsRes.exitCode).toBe(0);
      // Regression: the injected transport must serve the request (a dropped transport would reach real fetch).
      expect(seenRequests.length).toBe(requestsBeforeModels + 1);
      expect(seenRequests[requestsBeforeModels]!.url).toContain("api.z.ai");
      expect(seenRequests[requestsBeforeModels]!.url.endsWith("/models")).toBe(true);
      const modelsJson = JSON.parse(modelsIo.stdout.join("\n")) as {
        result: { source: string; models: Array<{ id: string }> };
      };
      expect(modelsJson.result.source).toBe("provider-api");
      expect(modelsJson.result.models.map((m) => m.id)).toEqual([
        "glm-5.3-flash",
        "glm-5.4",
      ]);

      const fallbackModelsIo = captureCliIo();
      const fallbackModelsRes = await runCli(
        ["models", "--hal-profile", "zai-coding-anthropic", "--json"],
        fallbackModelsIo.io,
        deps,
      );
      expect(fallbackModelsRes.exitCode).toBe(0);
      const fallbackModelsJson = JSON.parse(fallbackModelsIo.stdout.join("\n")) as {
        result: { source: string };
      };
      expect(fallbackModelsJson.result.source).toBe("profile-fallback");

      // 5. Run an offline M0 assessment so we can link a conversation to it
      const runIo = captureCliIo();
      const runRes = await runCli(
        [
          "run",
          "--db",
          dbPath,
          "--mission",
          "m-chat",
          "--run-id",
          "run-linked-1",
          "--domain",
          "cve-research-applicability",
          "--fixture-dir",
          "fixtures/m0-cve/case-01-affected",
        ],
        runIo.io,
        deps,
      );
      expect(runRes.exitCode).toBe(0);

      // 6. Persistent streaming chat Turn 1 (linked to run-linked-1, custom profile my-coding)
      const chat1Io = captureCliIo();
      const chat1Res = await runCli(
        [
          "chat",
          "--db",
          dbPath,
          "--mission",
          "m-chat",
          "--run",
          "run-linked-1",
          "--hal-config",
          halConfigPath,
          "--hal-profile",
          "my-coding",
          "--message",
          "Explain the accepted finding.",
        ],
        chat1Io.io,
        deps,
      );
      expect(chat1Res.exitCode).toBe(0);
      // Incremental raw streaming deltas emitted live
      expect(chat1Io.rawChunks.slice(0, 2)).toEqual(["Turn 1: ", "streaming works."]);

      // Extract conversation ID from list
      const listIo = captureCliIo();
      const listRes = await runCli(
        ["chat", "--list", "--db", dbPath, "--mission", "m-chat", "--json"],
        listIo.io,
        deps,
      );
      expect(listRes.exitCode).toBe(0);
      const listJson = JSON.parse(listIo.stdout.join("\n")) as {
        conversations: Array<{ conversationId: string; linkedRunId: string | null }>;
      };
      expect(listJson.conversations).toHaveLength(1);
      const convId = listJson.conversations[0]!.conversationId;
      expect(listJson.conversations[0]!.linkedRunId).toBe("run-linked-1");

      // Verify linked run summary was framed into system prompt on Turn 1
      const turn1Body = JSON.parse(
        seenRequests[seenRequests.length - 1]!.body!,
      ) as { messages: Array<{ role: string; content: string }>; thinking?: unknown };
      expect(turn1Body.thinking).toEqual({ type: "enabled" });
      expect(
        turn1Body.messages.some(
          (m) => m.role === "system" && m.content.includes("run-linked-1"),
        ),
      ).toBe(true);

      // 7. Turn 2 resumes the same persisted conversation — switching to Anthropic protocol mid-conversation!
      const chat2Io = captureCliIo();
      const chat2Res = await runCli(
        [
          "chat",
          "--db",
          dbPath,
          "--mission",
          "m-chat",
          "--conversation",
          convId,
          "--hal-profile",
          "zai-coding-anthropic",
          "--message",
          "Now verify in Anthropic mode.",
        ],
        chat2Io.io,
        deps,
      );
      expect(chat2Res.exitCode).toBe(0);
      expect(chat2Io.rawChunks.slice(0, 2)).toEqual(["Anthropic ", "reply"]);

      // Verify Turn 2 sent Turn 1 history to Anthropic
      const turn2Body = JSON.parse(
        seenRequests[seenRequests.length - 1]!.body!,
      ) as { messages: Array<{ role: string; content: string }> };
      expect(turn2Body.messages).toHaveLength(3);
      expect(turn2Body.messages[0]!.content).toBe("Explain the accepted finding.");
      expect(turn2Body.messages[1]!.content).toBe("Turn 1: streaming works.");
      expect(turn2Body.messages[2]!.content).toBe("Now verify in Anthropic mode.");

      // 8. Show full persisted conversation history
      const showIo = captureCliIo();
      const showRes = await runCli(
        ["chat", "--show", convId, "--db", dbPath, "--mission", "m-chat", "--json"],
        showIo.io,
        deps,
      );
      expect(showRes.exitCode).toBe(0);
      const showJson = JSON.parse(showIo.stdout.join("\n")) as {
        messages: Array<{ sequence: number; role: string }>;
      };
      expect(showJson.messages.map((m) => [m.sequence, m.role])).toEqual([
        [1, "operator"],
        [2, "assistant"],
        [3, "operator"],
        [4, "assistant"],
      ]);

      // 9. Usage accounting covers BOTH the offline run AND both provider chat turns
      const usageIo = captureCliIo();
      const usageRes = await runCli(
        ["usage", "--db", dbPath, "--mission", "m-chat", "--json"],
        usageIo.io,
        deps,
      );
      expect(usageRes.exitCode).toBe(0);
      const usageJson = JSON.parse(usageIo.stdout.join("\n")) as {
        summary: {
          providerOperationsCount: number;
          reportedProviderInputTokens: number;
          reportedProviderOutputTokens: number;
          totalProviderRequests: number;
        };
      };
      expect(usageJson.summary.providerOperationsCount).toBe(2);
      expect(usageJson.summary.reportedProviderInputTokens).toBe(100); // 50 (OpenAI) + 50 (Anthropic 40+10)
      expect(usageJson.summary.reportedProviderOutputTokens).toBe(20); // 12 + 8
      expect(usageJson.summary.totalProviderRequests).toBe(2);

      // 10. Egress host denial blocks call BEFORE reaching underlying transport
      const callsBeforeDenied = seenRequests.length;
      const deniedIo = captureCliIo();
      const deniedRes = await runCli(
        [
          "chat",
          "--db",
          dbPath,
          "--mission",
          "m-chat",
          "--hal-profile",
          "zai-coding",
          "--allow-host",
          "allowed.example.internal",
          "--message",
          "Should be blocked by CHANDRA",
        ],
        deniedIo.io,
        deps,
      );
      expect(deniedRes.exitCode).toBe(1);
      expect(seenRequests.length).toBe(callsBeforeDenied);
      expect(deniedIo.stdout.join("\n")).toContain("egress-denied");

      // 11. Secret hygiene across ALL CLI output and SQLite file
      const allOutput = [
        ...statusIo.stdout,
        ...testIo.stdout,
        ...modelsIo.stdout,
        ...chat1Io.stdout,
        ...chat1Io.rawChunks,
        ...chat2Io.stdout,
        ...chat2Io.rawChunks,
        ...showIo.stdout,
        ...usageIo.stdout,
        ...deniedIo.stdout,
        ...deniedIo.stderr,
        readFileSync(dbPath, "utf8"),
      ].join("\n");
      expect(allOutput).not.toContain(FAKE_ZAI_SECRET);
      expect(allOutput).not.toContain(FAKE_OPENAI_SECRET);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("provider completion and context boundaries", () => {
  for (const [label,reply,stream] of [
    ["blank stop",jsonResponse(200,{choices:[{finish_reason:"stop", message:{content:"  "}}]}),false],
    ["empty cutoff",jsonResponse(200,{choices:[{finish_reason:"length", message:{content:""}}]}),false],
    ["partial cutoff",jsonResponse(200,{choices:[{finish_reason:"length", message:{content:"Half"}}],usage:{completion_tokens:32}}),true],
    ["null cutoff",jsonResponse(200,{choices:[{finish_reason:"length", message:{content:null}}],usage:{completion_tokens:32}}),true],
    ["premature EOF",sseResponse(['data: {"choices":[{"delta":{"content":"Half"}}]}\n\n']),true],
    ["stream cutoff",sseResponse(['data: {"choices":[{"delta":{"content":"Half"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n']),true],
  ] as const) {
    test(label+" is not committed and a later turn succeeds", async () => {
      const store = new MonolithStore({dbPath:":memory:"});
      try {
        const missionId="completion";
        const supervisor=new ChandraSupervisor(createM1ProviderPolicy({missionId,allowedFixtureRoots:[],allowedProviderHosts:["api.z.ai"]}));
        let calls=0;
        const {runtime}=createProviderHalRuntime({profile:resolveProviderProfile({profileId:"zai-coding"}),
          env:{ZAI_API_KEY:FAKE_ZAI_SECRET}, supervisor,store,transport:async()=>++calls===1?reply:
            jsonResponse(200,{choices:[{message:{content:"Complete"},finish_reason:"stop"}]})});
        const h=new OdysseyHarness({store,supervisor,halRuntime:runtime,registry:createDefaultDomainRegistry(),
          now:()=>"2026-12-17T00:00:00Z"});
        const chat={missionId,conversationId:"thread",message:"Question"};
        const deltas:string[]=[];
        const first=await h.chat({...chat,...(stream?{onDelta:(s:string)=>deltas.push(s)}:{})});
        expect(first.ok).toBe(false);
        expect(store.listConversationMessages(missionId,"thread")).toHaveLength(0);
        if(label==="partial cutoff" || label==="null cutoff"){
          expect(first.result?.providerUsage?.output).toBe(32);
          expect(deltas).toEqual([]);
        }
        const second = await h.chat(chat);
        expect(second.errorMessage).toBeNull();
        expect(second.ok).toBe(true);
        expect(store.listConversationMessages(missionId,"thread").map(x=>x.content)).toEqual(["Question","Complete"]);
      } finally {store.close()}
    });
  }

  test("CLI chat forwards the operator's profile and window to the harness", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-chat-cap-"));
    try {
      const capture = captureCliIo();
      const result = await runCli(["chat", "--db", join(dir,"db.sqlite"), "--json",
        "--hal-context-profile", "balanced", "--provider-context-window", "4097", "--message", "Hello"],
        capture.io);
      expect(result.exitCode).toBe(1);
      expect(JSON.parse(capture.stdout.join("")).errorMessage).toContain("model context capacity (1)");
    } finally { rmSync(dir, {recursive:true, force:true}); }
  });

  test("persistent chat observes the profile input ceiling before transport", async()=>{
    const store=new MonolithStore({dbPath:":memory:"});
    try {
      const missionId="chat-cap";
      const supervisor=new ChandraSupervisor(createM1ProviderPolicy({missionId,allowedFixtureRoots:[],allowedProviderHosts:["api.z.ai"]}));
      let calls=0;
      const {runtime}=createProviderHalRuntime({profile:resolveProviderProfile({profileId:"zai-coding"}),
        env:{ZAI_API_KEY:FAKE_ZAI_SECRET},supervisor,store,transport:async()=>{
          ++calls;
          return jsonResponse(200,{choices:[{message:{content:"ok"},finish_reason:"stop"}]});
        }});
      const h=new OdysseyHarness({store,supervisor,halRuntime:runtime,registry:createDefaultDomainRegistry(),
        contextConfiguration:{hal:{profile:"balanced"}},providerContextWindowTokens:{hal:8192}});
      const result=await h.chat({missionId,message:"Review. ".repeat(2300)});
      expect(calls).toBe(0);
      expect(result.ok).toBe(false);
      expect(result.errorMessage).toContain("4096");
    } finally {store.close()}
  });
});
