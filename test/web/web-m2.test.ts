import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import type { MissionId, PlannedArtifactRef } from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { HalRuntime } from "../../src/hal/runtime.ts";
import type {
  HalAdapterIdentity,
  HalAdapterResult,
  HalModelAdapter,
  HalModelRequest,
  HalStreamHandlers,
} from "../../src/hal/types.ts";
import { OdysseyHarness, createDefaultMockHalRuntime } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { SESSION_HEADER, createWebHandler, type WebDeps, type WebSettings } from "../../src/web/api.ts";

const FIXTURES_ROOT = resolve("fixtures");
const STATIC_DIR = resolve("src/web/static");
const TOKEN = "m2-session-token-0123456789abcdef";
const PORT = 4321;

function makeMemorySettingsStore() {
  let current: WebSettings = { limits: null, defaultSal: false };
  return {
    load: () => current,
    save: (next: WebSettings) => {
      current = next;
    },
  };
}

function createStreamingAdapter(options?: {
  chunks?: readonly string[];
  delayMs?: number;
  failMessage?: string;
}): HalModelAdapter {
  const chunks = options?.chunks ?? ["Analysis ", "complete: ", "no live exploit."];
  const delayMs = options?.delayMs ?? 0;
  const identity: HalAdapterIdentity = {
    adapterId: "test-streaming-adapter",
    providerKind: "provider",
    modelIdentity: "glm-test-live",
    syntheticMock: false,
  };

  async function runModel(
    request: HalModelRequest,
    handlers?: HalStreamHandlers,
  ): Promise<HalAdapterResult> {
    if (options?.failMessage) {
      return {
        ok: false,
        adapterIdentity: identity,
        errorCode: "provider-http-error",
        message: options.failMessage,
        retryable: false,
        providerUsage: null,
      };
    }

    let combined = "";
    for (const chunk of chunks) {
      if (handlers?.signal?.aborted) {
        return {
          ok: false,
          adapterIdentity: identity,
          errorCode: "cancelled",
          message: "Generation cancelled by operator.",
          retryable: false,
          providerUsage: null,
        };
      }
      if (delayMs > 0) {
        await new Promise<void>((resolveDelay) => {
          const timer = setTimeout(() => resolveDelay(), delayMs);
          handlers?.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolveDelay();
            },
            { once: true },
          );
        });
        if (handlers?.signal?.aborted) {
          return {
            ok: false,
            adapterIdentity: identity,
            errorCode: "cancelled",
            message: "Generation cancelled by operator.",
            retryable: false,
            providerUsage: null,
          };
        }
      }
      combined += chunk;
      handlers?.onDelta?.(chunk);
    }

    return {
      ok: true,
      adapterIdentity: identity,
      output: {
        syntheticMock: false,
        message: combined,
        draftClaim: null,
        capabilityProposals: [],
        expansionRequests: [],
        notes: [],
      },
      providerUsage: {
        input: 42,
        uncachedInput: 42,
        output: 18,
        cacheRead: 8,
        cacheWrite: null,
        reasoning: null,
      },
      telemetry: {
        latencyMs: 120,
        requestCount: 1,
        httpStatus: 200,
        streamed: Boolean(handlers?.onDelta),
        providerRequestId: null,
        rawUsage: { prompt_tokens: 42, completion_tokens: 18 },
      },
    };
  }

  return {
    identity,
    invoke: (request) => runModel(request),
    stream: (request, handlers) => runModel(request, handlers),
  };
}

function buildTestHandler(adapter?: HalModelAdapter) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const registry = createDefaultDomainRegistry();
  const settingsStore = makeMemorySettingsStore();
  const isMock = adapter === undefined;

  const deps: WebDeps = {
    store,
    registry,
    allowedFixtureRoots: [FIXTURES_ROOT],
    settingsStore,
    sessionToken: TOKEN,
    port: PORT,
    staticFiles: {
      "/": { body: "<!doctype html><title>odyssey</title>", contentType: "text/html" },
      "/app.js": { body: "/* app */", contentType: "text/javascript" },
      "/styles.css": { body: "/* css */", contentType: "text/css" },
    },
    listProviderProfiles: () => [
      {
        name: "zai-coding",
        protocol: "openai-chat-completions",
        model: "glm-5.1",
        baseUrlHost: "api.z.ai",
        authKind: "bearer",
        credentialEnvVar: "ZAI_API_KEY",
        credentialConfigured: false,
        builtIn: true,
        active: false,
      },
    ],
    dbPath: ":memory:",
    openMission: (missionId, options) => {
      const base = createDefaultM0Policy({
        missionId: missionId as MissionId,
        allowedFixtureRoots: [FIXTURES_ROOT],
      });
      const supervisor = new ChandraSupervisor(options.limits === null ? base : { ...base, limits: options.limits });
      const halRuntime = adapter ? new HalRuntime(adapter) : createDefaultMockHalRuntime(registry);
      const harness = new OdysseyHarness({ store, supervisor, registry, halRuntime });
      return {
        harness,
        halModel: adapter ? adapter.identity.modelIdentity : "odyssey-mock-deterministic-v1",
        halIsMock: isMock,
        salAvailable: false,
        halProvider: isMock ? "mock" : "test-provider",
        halProfileName: isMock ? null : "test-profile",
        halProtocol: isMock ? null : "openai-chat-completions",
        halEndpointHost: isMock ? null : "api.example.invalid",
        halCredentialEnvVar: isMock ? null : "TEST_PROVIDER_API_KEY",
        ...(isMock ? {} : { halCredentialConfigured: true }),
        allowedCapabilities: ["fs:read", "hal:invoke"],
      };
    },
    planFixtureDir: (directory) => {
      if (directory.startsWith(FIXTURES_ROOT + "/") === false) return { ok: false, error: "not allowed" };
      const kinds = registry.listCapabilities().flatMap((c) => c.declaration.supportedArtifactKinds);
      let names: string[];
      try {
        names = readdirSync(directory).sort();
      } catch {
        return { ok: false, error: "unreadable" };
      }
      const artifacts: PlannedArtifactRef[] = names.map((name) => {
        const stem = basename(name).replace(/\.[^.]+$/, "");
        return {
          sourceId: name,
          sourcePath: join(directory, name),
          artifactKind: kinds.includes(stem) ? stem : "artifact",
          mediaType: "application/json",
        };
      });
      return artifacts.length === 0 ? { ok: false, error: "empty" } : { ok: true, artifacts };
    },
  };

  return { handle: createWebHandler(deps), store };
}

function authedHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    host: `127.0.0.1:${PORT}`,
    origin: `http://127.0.0.1:${PORT}`,
    [SESSION_HEADER]: TOKEN,
    ...extra,
  };
}

async function readStreamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

describe("M2 Web Application API & Interface", () => {
  test("GET /api/system exposes honest status for all six ODYSSEY components", async () => {
    const { handle } = buildTestHandler();
    const res = await handle({
      method: "GET",
      path: "/api/system",
      query: {},
      headers: authedHeaders(),
      body: null,
    });

    expect(res.status).toBe(200);
    const data = JSON.parse(res.body);
    expect(data.ok).toBe(true);
    expect(Object.keys(data.components).sort()).toEqual(["ae35", "chandra", "discovery", "hal", "monolith", "sal"]);

    expect(data.components.hal.mode).toBe("mock");
    expect(data.components.sal.available).toBe(false);
    expect(data.components.sal.status).toBe("not-configured");
    expect(data.components.sal.reviewCount).toBe(0);
    expect(data.components.discovery.skills.status).toBe("not-implemented");
    expect(data.components.discovery.mcp.status).toBe("not-configured");
    expect(data.components.discovery.mcp.servers).toEqual([]);
    expect(data.components.discovery.mcp.note).toContain("Settings");
    expect(data.components.chandra.policyEnforcement).toBe("deterministic-active");
    expect(data.components.monolith.persistenceMode).toBe("in-memory-sqlite");
  });

  test("GET /api/providers returns non-secret metadata only and never leaks credentials", async () => {
    const { handle } = buildTestHandler(createStreamingAdapter());
    const res = await handle({
      method: "GET",
      path: "/api/providers",
      query: {},
      headers: authedHeaders(),
      body: null,
    });

    expect(res.status).toBe(200);
    const data = JSON.parse(res.body);
    expect(data.active.mode).toBe("provider");
    expect(data.active.provider).toBe("test-provider");
    expect(data.active.credentialEnvVar).toBe("TEST_PROVIDER_API_KEY");
    expect(data.active.credentialConfigured).toBe(true);
    expect(data.profiles.length).toBe(1);
    expect(res.body.includes("sk-")).toBe(false);
    expect(res.body.includes("apiKey")).toBe(false);
  });

  test("chat progress sends only tool identity and state before reply text", async () => {
    const adapter=createStreamingAdapter();
    const stream=adapter.stream!;
    const { handle }=buildTestHandler({...adapter,stream:(request,handlers)=>{
      const event={kind:"tool" as const,name:"odyssey_percentage",state:"running" as const,
        arguments:"SENSITIVE_ARGUMENT",result:"SENSITIVE_RESULT",thinking:"SENSITIVE_THOUGHT"};
      handlers.onTool?.(event);
      return stream(request,handlers);
    }});
    const response=await handle({method:"POST",path:"/api/chat/stream",query:{},
      headers:authedHeaders({"content-type":"application/json"}),
      body:JSON.stringify({missionId:"general",message:"Review the report."})});
    const raw=await readStreamText(response.stream!);
    expect(raw).not.toContain("SENSITIVE_");
    expect(raw.indexOf("event: activity")).toBeGreaterThan(raw.indexOf("event: start"));
    expect(raw.indexOf("event: delta")).toBeGreaterThan(raw.indexOf("event: activity"));
    expect(raw).toContain('"name":"odyssey_percentage"');
  });

  test("POST /api/chat/stream emits SSE start, delta, and done events and persists conversation", async () => {
    const { handle } = buildTestHandler(createStreamingAdapter({ chunks: ["Hello ", "from ", "HAL."] }));
    const res = await handle({
      method: "POST",
      path: "/api/chat/stream",
      query: {},
      headers: authedHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({
        missionId: "general",
        message: "Summarize our telemetry.",
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers["Content-Type"]).toContain("text/event-stream");
    expect(res.headers["X-Odyssey-Request-Id"]).toBeDefined();
    expect(res.stream).toBeDefined();

    const rawSse = await readStreamText(res.stream!);
    expect(rawSse).toContain("event: start");
    expect(rawSse).toContain("event: delta");
    expect(rawSse).toContain("Hello ");
    expect(rawSse).toContain("HAL.");
    expect(rawSse).toContain("event: done");
    expect(rawSse).toContain('"omittedMessages":0');

    const convs = await handle({
      method: "GET",
      path: "/api/conversations",
      query: { all: "1" },
      headers: authedHeaders(),
      body: null,
    });
    expect(convs.status).toBe(200);
    const convData = JSON.parse(convs.body);
    expect(convData.conversations.length).toBe(1);

    const tel = await handle({
      method: "GET",
      path: "/api/telemetry",
      query: {},
      headers: authedHeaders(),
      body: null,
    });
    const telData = JSON.parse(tel.body).telemetry;
    expect(telData.providerReported.inputTokens).toBe(42);
    expect(telData.providerReported.outputTokens).toBe(18);
    expect(telData.providerReported.cachedReadTokens).toBe(8);
    expect(telData.providerReported.reasoningTokens).toBeNull();
    expect(telData.providerReported.costUsd).toBeNull();
    expect(telData.series.length).toBeGreaterThanOrEqual(1);
  });

  test("POST /api/chat/cancel aborts an active streaming generation cleanly", async () => {
    const { handle } = buildTestHandler(
      createStreamingAdapter({ chunks: ["Part 1 ", "Part 2 ", "Part 3"], delayMs: 60 }),
    );
    const res = await handle({
      method: "POST",
      path: "/api/chat/stream",
      query: {},
      headers: authedHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({
        missionId: "general",
        message: "Stream slowly so we can cancel.",
      }),
    });

    expect(res.status).toBe(200);
    expect(res.stream).toBeDefined();
    const requestId = res.headers["X-Odyssey-Request-Id"]!;

    const readPromise = readStreamText(res.stream!);
    await new Promise<void>((resolveWait) => {
      setTimeout(() => resolveWait(), 25);
    });

    const cancelRes = await handle({
      method: "POST",
      path: "/api/chat/cancel",
      query: {},
      headers: authedHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ requestId }),
    });
    expect(cancelRes.status).toBe(200);
    expect(JSON.parse(cancelRes.body).cancelled).toBe(1);

    const rawSse = await readPromise;
    expect(rawSse).toContain("event: error");
    expect(rawSse).toContain("cancelled");
  });

  test("Streaming inference errors surface truthfully via SSE error event and system inspector", async () => {
    const { handle } = buildTestHandler(createStreamingAdapter({ failMessage: "Upstream 503 service unavailable" }));
    const res = await handle({
      method: "POST",
      path: "/api/chat/stream",
      query: {},
      headers: authedHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({
        missionId: "general",
        message: "Trigger upstream failure.",
      }),
    });

    expect(res.status).toBe(200);
    const rawSse = await readStreamText(res.stream!);
    expect(rawSse).toContain("event: error");
    expect(rawSse).toContain("Upstream 503 service unavailable");
    const errLine = rawSse.split("\n").find((line) => line.startsWith("data:") && line.includes("Upstream 503"));
    expect(errLine).toBeTruthy();
    const errPayload = JSON.parse(errLine!.slice(5));
    expect(errPayload.conversation?.conversationId).toBeTruthy();
    expect(errPayload.failedAttempt?.prompt).toBe("Trigger upstream failure.");
    expect(errPayload.failedAttempt?.errorMessage).toContain("Upstream 503 service unavailable");

    // Conversation and failed prompt persist across reload without polluting committed messages
    const convId = errPayload.conversation.conversationId as string;
    const convList = await handle({
      method: "GET",
      path: "/api/conversations",
      query: { all: "1" },
      headers: authedHeaders(),
      body: null,
    });
    expect(JSON.parse(convList.body).conversations.some((c: { conversationId: string }) => c.conversationId === convId)).toBe(true);

    const convDetail = await handle({
      method: "GET",
      path: `/api/conversations/${encodeURIComponent(convId)}`,
      query: { mission: "general" },
      headers: authedHeaders(),
      body: null,
    });
    const detailData = JSON.parse(convDetail.body);
    expect(detailData.messages).toEqual([]);
    expect(detailData.failedAttempts).toHaveLength(1);
    expect(detailData.failedAttempts[0].prompt).toBe("Trigger upstream failure.");
    expect(detailData.failedAttempts[0].afterSequence).toBe(0);

    // Deleting the conversation cleans up failed attempts cleanly
    const delRes = await handle({
      method: "POST",
      path: `/api/conversations/${encodeURIComponent(convId)}/delete`,
      query: {},
      headers: authedHeaders({ "content-type": "application/json", host: `127.0.0.1:${PORT}`, origin: `http://127.0.0.1:${PORT}` }),
      body: JSON.stringify({ missionId: "general", confirm: true }),
    });
    expect(delRes.status).toBe(200);

    const sys = await handle({
      method: "GET",
      path: "/api/system",
      query: {},
      headers: authedHeaders(),
      body: null,
    });
    const sysData = JSON.parse(sys.body);
    expect(sysData.components.hal.status).toBe("failed");
    expect(sysData.components.hal.lastError.message).toContain("Upstream 503");
  });

  test("Missions, investigation, evidence, and logs enforce mission isolation and real contract data", async () => {
    const { handle } = buildTestHandler();

    const createM1 = await handle({
      method: "POST",
      path: "/api/missions",
      query: {},
      headers: authedHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({
        missionId: "mission-alpha",
        title: "Alpha Investigation",
        objective: "Evaluate CVE applicability on synthetic fixture.",
      }),
    });
    expect(createM1.status).toBe(201);

    const createM2 = await handle({
      method: "POST",
      path: "/api/missions",
      query: {},
      headers: authedHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({
        missionId: "mission-beta",
        title: "Beta Investigation",
        objective: "Isolated second mission.",
      }),
    });
    expect(createM2.status).toBe(201);

    const runRes = await handle({
      method: "POST",
      path: "/api/runs",
      query: {},
      headers: authedHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({
        missionId: "mission-alpha",
        domainId: "cve-research-applicability",
        questionId: "applicability",
        fixtureDir: "m0-cve/case-01-affected",
      }),
    });
    expect(runRes.status).toBe(200);

    const invAlpha = await handle({
      method: "GET",
      path: "/api/missions/mission-alpha/investigation",
      query: {},
      headers: authedHeaders(),
      body: null,
    });
    expect(invAlpha.status).toBe(200);
    const invData = JSON.parse(invAlpha.body).investigation;
    expect(invData.mission.missionId).toBe("mission-alpha");
    expect(invData.findings.length).toBeGreaterThanOrEqual(1);
    expect(invData.observations.length).toBeGreaterThanOrEqual(1);
    expect(invData.capabilities.operatorAnnotations.supported).toBe(false);
    expect(invData.capabilities.operatorAnnotations.status).toBe("planned");
    const firstFinding = invData.findings[0];
    expect("certainty" in firstFinding).toBe(true);
    expect("severity" in firstFinding).toBe(true);
    expect("exploitability" in firstFinding).toBe(true);

    const evAlpha = await handle({
      method: "GET",
      path: "/api/evidence",
      query: { mission: "mission-alpha" },
      headers: authedHeaders(),
      body: null,
    });
    const evBeta = await handle({
      method: "GET",
      path: "/api/evidence",
      query: { mission: "mission-beta" },
      headers: authedHeaders(),
      body: null,
    });
    const alphaEvidence = JSON.parse(evAlpha.body).evidence;
    const betaEvidence = JSON.parse(evBeta.body).evidence;
    expect(alphaEvidence.length).toBeGreaterThan(0);
    expect(betaEvidence.length).toBe(0);

    // Cross-mission evidence lookup must fail closed (404)
    const crossMission = await handle({
      method: "GET",
      path: `/api/evidence/mission-beta/${encodeURIComponent(alphaEvidence[0].evidenceId)}`,
      query: {},
      headers: authedHeaders(),
      body: null,
    });
    expect(crossMission.status).toBe(404);

    // Operational logs filtered by mission must never leak cross-mission events
    const logsBeta = await handle({
      method: "GET",
      path: "/api/logs",
      query: { mission: "mission-beta" },
      headers: authedHeaders(),
      body: null,
    });
    expect(logsBeta.status).toBe(200);
    const betaLogs = JSON.parse(logsBeta.body).logs;
    for (const row of betaLogs) {
      expect(row.missionId).toBe("mission-beta");
    }
  });

  test("Frontend static assets enforce zero-HTML-injection and zero-external-CDN security boundaries", () => {
    const jsFiles = ["app.js", "artifact-pane.js", "artifact-renderers.js", "turn-activity.js", "navigation.js", "icons.js", "markdown.js", "charts.js", "inspector.js", "views.js", "cognition.js", "laboratory.js", "hypotheses.js"];
    for (const file of jsFiles) {
      const content = readFileSync(resolve(STATIC_DIR, file), "utf8");
      expect(content.includes("innerHTML")).toBe(false);
      expect(content.includes("outerHTML")).toBe(false);
      expect(content.includes("document.write")).toBe(false);
      expect(content.includes("eval(")).toBe(false);
      expect(content.includes("localStorage")).toBe(false);
      expect(content.includes("sessionStorage")).toBe(false);
    }

    const html = readFileSync(resolve(STATIC_DIR, "index.html"), "utf8");
    expect(/https?:\/\//.test(html)).toBe(false);
    expect(html.includes("hal-lens")).toBe(true);
    expect(html.includes("ODYSSEY")).toBe(true);
    expect(html.includes("CYBERSECURITY INTELLIGENCE HARNESS")).toBe(true);
    expect(/\sonclick=/i.test(html)).toBe(false);

    const appJs = readFileSync(resolve(STATIC_DIR, "app.js"), "utf8");
    expect(appJs.includes("/api/session")).toBe(false);
    expect(appJs.includes("window.location.hash")).toBe(true);

    const css = readFileSync(resolve(STATIC_DIR, "styles.css"), "utf8");
    expect(css.includes("#0C1014")).toBe(true);
    expect(css.includes("#141A21")).toBe(true);
    expect(css.includes("#E64B3C")).toBe(true);
    expect(css.includes("#6CA8DC")).toBe(true);
    expect(css.includes("prefers-reduced-motion")).toBe(true);
  });

  test("GET /favicon.ico returns 204 with security headers without requiring a session token", async () => {
    const { handle } = buildTestHandler();
    const res = await handle({
      method: "GET",
      path: "/favicon.ico",
      query: {},
      headers: { host: `127.0.0.1:${PORT}` },
      body: null,
    });
    expect(res.status).toBe(204);
    expect(res.headers["Content-Security-Policy"]).toContain("default-src 'self'");
  });

  test("GET /api/system reflects latest ae35.conversation-compile context instead of staying pinned to stale snapshots", async () => {
    const { handle, store } = buildTestHandler();
    try {
      const chatRes = await handle({
        method: "POST",
        path: "/api/chat/stream",
        query: {},
        headers: authedHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({ message: "Summarize the current target scope." }),
      });
      expect(chatRes.status).toBe(200);
      if (chatRes.stream) {
        const reader = chatRes.stream.getReader();
        while (!(await reader.read()).done) {}
      }

      const sysRes = await handle({
        method: "GET",
        path: "/api/system",
        query: {},
        headers: authedHeaders(),
        body: null,
      });
      expect(sysRes.status).toBe(200);
      const sys = JSON.parse(sysRes.body);
      expect(sys.components.ae35.lastEstimatedUnits).toBeGreaterThan(0);
      expect(sys.components.ae35.utilizationPct).toBeGreaterThan(0);
      expect(sys.components.ae35.utilizationPct).toBeLessThan(100);
    } finally {
      store.close();
    }
  });
});

test("P1 missing cancellation ID cannot stop unrelated conversations",async()=>{
  const {handle,store}=buildTestHandler();
  try{
    const res=await handle({method:"POST",path:"/api/chat/cancel",query:{},
      headers:authedHeaders({"content-type":"application/json"}),body:"{}"});
    expect(res.status).toBe(400);
  } finally {store.close();}
});

test("P1 stopping an assessment interrupts the active adapter across harness instances and exposes only partial progress",async()=>{
  const base=createStreamingAdapter();
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
  let active=0,stopped=false;
  const adapter:HalModelAdapter={...base,stream:async(request,handlers)=>{
    active++;
    try{
      entered.resolve();
      await release.promise;
      const answer=await base.invoke(request);
      stopped=!!handlers.signal?.aborted;
      return answer;
    }finally{active--;}
  }};
  const {handle,store}=buildTestHandler(adapter);
  const post=(path:string,data:object)=>handle({method:"POST",path,query:{},
    headers:authedHeaders({"content-type":"application/json"}),body:JSON.stringify(data)});
  try{
    const controller=new AbortController();
    const res=handle({method:"POST",path:"/api/runs",query:{},headers:authedHeaders({"content-type":"application/json"}),
      signal:controller.signal,body:JSON.stringify({missionId:"cancel-test",domainId:"cve-research-applicability",
        fixtureDir:"m0-cve/case-02-unaffected",clientRunId:"run-cancel-test"})});
    await Promise.race([res,entered.promise]);
    expect(active).toBe(1);
    const stop=post("/api/runs/cancel-test/run-cancel-test/cancel",{});
    await stop;
    release.resolve();
    await res;
    expect(active).toBe(0);
    expect(stopped).toBe(true);
    expect(store.getRun("cancel-test","run-cancel-test")?.state).toBe("cancelled");
    const report=await handle({method:"GET",path:"/api/missions/cancel-test/workstation",query:{},body:null,headers:authedHeaders()});
    const w=JSON.parse(report.body).workspace;
    expect(w.runs[0].partialReport.qualified).toBe(false);
    expect(w.runs[0].answer).toBeNull();
  }finally{store.close();}
});
