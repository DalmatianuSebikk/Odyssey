import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { CHAT_MCP_CAPABILITY } from "../../src/chandra/policy.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { HalRuntime } from "../../src/hal/index.ts";
import { detectAutoMission } from "../../src/harness/auto-mission.ts";
import { saveConversationToEvidence } from "../../src/harness/chat-evidence.ts";
import {
  GENERAL_CONVERSATION_SYSTEM_PROMPT,
  MISSION_FAMILY_SYSTEM_PROMPTS,
  resolveConversationSystemPrompt,
} from "../../src/harness/mission-methodology.ts";
import { OdysseyHarness } from "../../src/harness/runner.ts";
import { currentScope, scopeFrame } from "../../src/harness/runtime-awareness.ts";
import { classifyMcpError, OperationalMcpRegistry, scanOperationalMcpServers } from "../../src/mcp/operational-registry.ts";
import { OperationalTools } from "../../src/mcp/operational-tools.ts";
import { McpDesk } from "../../src/mcp/desk.ts";
import { MonolithStore } from "../../src/monolith/store.ts";
import { buildSystemInspection } from "../../src/web/inspect.ts";

describe("Cybermes integration, local MCP auto-discovery, and automatic mission creation", () => {
  test("scanOperationalMcpServers detects native Cybermes binary and multi-client MCPs without leaking secrets", () => {
    const home = mkdtempSync(join(tmpdir(), "odyssey-mcp-home-"));
    try {
      const cyberBinDir = join(home, ".cybermes", "bin");
      mkdirSync(cyberBinDir, { recursive: true });
      const v350 = join(cyberBinDir, "cybermes-mcp-v3.5.0-darwin-arm64");
      const v351 = join(cyberBinDir, "cybermes-mcp-v3.5.1-darwin-arm64");
      writeFileSync(v350, "#!/bin/sh\n");
      writeFileSync(v351, "#!/bin/sh\n");
      chmodSync(v350, 0o755);
      chmodSync(v351, 0o755);

      // OpenCode config with array command + nested servers + secret env
      const ocDir = join(home, ".config", "opencode");
      mkdirSync(ocDir, { recursive: true });
      writeFileSync(
        join(ocDir, "opencode.json"),
        JSON.stringify({
          mcp: {
            cybermes: { type: "local", command: ["cybermes-mcp"], enabled: true },
            caveman: { type: "local", command: ["/usr/local/bin/caveman-mcp"], enabled: true, env: { SECRET_API_KEY: "must-not-copy" } },
            servers: {
              burp: { url: "http://127.0.0.1:9876/mcp", headers: { Authorization: "Bearer secret" } },
            },
          },
        }),
      );

      // Claude Code config using npx cybermes-mcp + custom filesystem server
      writeFileSync(
        join(home, ".claude.json"),
        JSON.stringify({
          mcpServers: {
            cybermes: { command: "npx", args: ["-y", "cybermes-mcp"] },
            filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] },
          },
        }),
      );

      const discovered = scanOperationalMcpServers(
        { home, platform: "darwin", env: {} },
        { arch: "arm64" },
      );

      const byId = new Map(discovered.map((s) => [s.id, s]));
      expect(byId.get("cybermes")).toMatchObject({
        id: "cybermes",
        transport: "stdio",
        command: v351,
        source: "Cybermes local binary",
      });
      expect(byId.get("caveman")).toMatchObject({
        id: "caveman",
        transport: "stdio",
        command: "/usr/local/bin/caveman-mcp",
        source: "OpenCode",
        credentialsOmitted: true,
      });
      expect(byId.get("burp")).toMatchObject({
        id: "burp",
        transport: "http",
        url: "http://127.0.0.1:9876/mcp",
        credentialsOmitted: true,
      });
      expect(byId.get("filesystem")).toMatchObject({
        id: "filesystem",
        transport: "stdio",
        command: "npx",
        source: "Claude Code",
      });
      // Secrets must never appear in discovered metadata
      expect(JSON.stringify(discovered)).not.toContain("must-not-copy");
      expect(JSON.stringify(discovered)).not.toContain("Bearer secret");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("OperationalMcpRegistry auto-enables native Cybermes, persists toggles, and executes real stdio tools via McpDesk & OperationalTools", async () => {
    const root = mkdtempSync(join(tmpdir(), "odyssey-mcp-reg-"));
    const home = join(root, "home");
    const runtimeDir = join(root, "runtime");
    mkdirSync(join(home, ".cybermes", "bin"), { recursive: true });
    mkdirSync(runtimeDir, { recursive: true });
    const fakeCybermes = join(home, ".cybermes", "bin", "cybermes-mcp-v3.5.1-darwin-arm64");
    writeFileSync(fakeCybermes, "#!/bin/sh\n");
    chmodSync(fakeCybermes, 0o755);

    const store = new MonolithStore({ dbPath: join(runtimeDir, "test.sqlite") });
    try {
      const now = new Date().toISOString();
      store.createMission({ missionId: "general", title: "General", objective: "Test", createdAt: now, updatedAt: now });

      const reg = new OperationalMcpRegistry({
        runtimeDir,
        desktop: { home, platform: "darwin", env: {} },
        arch: "arm64",
        store,
      });

      // Native Cybermes binary is enabled by default
      expect(reg.listServers().find((s) => s.id === "cybermes")?.enabled).toBe(true);
      reg.setEnabled("cybermes", false);
      expect(reg.listServers().find((s) => s.id === "cybermes")?.enabled).toBe(false);

      // Register Odyssey's own MCP server over stdio as a real executable MCP and probe + call it
      reg.registerCustom({
        id: "odyssey-self",
        transport: "stdio",
        command: "bun",
        args: ["run", resolve("src/cli/index.ts"), "mcp-server"],
      });

      const basePolicy = createDefaultM0Policy({ missionId: "general", allowedFixtureRoots: [] });
      const policy = {
        ...basePolicy,
        allowedCapabilities: [...basePolicy.allowedCapabilities, CHAT_MCP_CAPABILITY],
      };
      const supervisor = new ChandraSupervisor(policy);

      const desk = new McpDesk({
        store,
        roots: [],
        runtime: runtimeDir,
        locked: false,
        home,
        platform: "darwin",
        env: {},
        operationalMcp: reg,
      });
      expect(desk.overview().operationalMcp.some((s) => s.id === "odyssey-self")).toBe(true);

      const probeRes = await desk.change({ action: "operational-probe", confirm: true, id: "odyssey-self", mission: "general" }) as {
        probe: { ok: boolean; tools: readonly { name: string }[] };
      };
      expect(probeRes.probe.ok).toBe(true);
      expect(probeRes.probe.tools.some((t) => t.name === "odyssey_parse_version")).toBe(true);
      // Verify compact parameter signatures are cached and injected into odyssey_mcp_call description
      const selfCached = reg.listServers().find((s) => s.id === "odyssey-self");
      expect(selfCached?.cachedTools?.find((t) => t.name === "odyssey_parse_version")?.params).toContain("version*");

      // Invoke via OperationalTools (odyssey_mcp_list + odyssey_mcp_call)
      const ops = new OperationalTools(store, { online: false, mcpRegistry: reg });
      const defNames = ops.definitions().map((d) => d.name);
      expect(defNames).toContain("odyssey_mcp_list");
      expect(defNames).toContain("odyssey_mcp_call");
      const plannedCallTool = ops.plan({
        missionId: "general",
        runId: null,
        mode: "conversation",
        messages: [{ role: "operator", content: "Parse version" }],
        allowedCapabilities: [CHAT_MCP_CAPABILITY],
      }).definitions.find((d) => d.name === "odyssey_mcp_call");
      expect(plannedCallTool?.description).toContain("odyssey_parse_version(version*,compareTo)");

      const profile = {
        id: "test-local",
        label: "Test Local",
        protocol: "openai-compatible" as const,
        baseUrl: "http://127.0.0.1:1234/v1",
        model: "qwen3",
        apiKeyEnv: null,
        maxTokens: 1024,
        temperature: 0,
      };
      const req = {
        missionId: "general",
        runId: null,
        mode: "conversation" as const,
        messages: [{ role: "operator" as const, content: "Check version with odyssey-self" }],
        allowedCapabilities: [CHAT_MCP_CAPABILITY],
      };
      const callOut = await ops.call(
        "odyssey_mcp_call",
        { server: "odyssey-self", tool: "odyssey_parse_version", arguments: { version: "2.4.52-1~deb11u1" } },
        req,
        profile,
        supervisor,
        () => true,
      );
      expect(callOut.unverified).toBeUndefined();
      const payload = callOut.result as { status: string; text: string };
      expect(payload.status).toBe("succeeded");
      expect(payload.text).toContain("2.4.52");
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("detectAutoMission creates scoped missions for pentest/red-team/mission prompts and ignores ordinary questions", () => {
    const juice = detectAutoMission(
      "HAL, this will be your first mission. You are going to do a penetration testing assessment on http://127.0.0.1:3000",
    );
    expect(juice).not.toBeNull();
    expect(juice!.missionId).toMatch(/^mission-127-0-0-1-3000-[a-f0-9]{6}$/);
    expect(juice!.missionFamily).toBe("penetration-testing");
    expect(juice!.title).toContain("http://127.0.0.1:3000");

    const ro = detectAutoMission("Pornește o misiune de pentest pe OWASP Juice Shop și caută SQLi și IDOR");
    expect(ro).not.toBeNull();
    expect(ro!.missionFamily).toBe("penetration-testing");
    expect(ro!.title.toLowerCase()).toContain("juice shop");

    const redTeam = detectAutoMission("Run a red-team bug bounty assessment on https://staging.acme.example");
    expect(redTeam).not.toBeNull();
    expect(redTeam!.missionFamily).toBe("red-teaming");
    expect(redTeam!.missionId).toMatch(/^mission-staging-acme-example-[a-f0-9]{6}$/);

    // Must NOT auto-create missions for slash commands or general conceptual Q&A
    expect(detectAutoMission("/capabilities")).toBeNull();
    expect(detectAutoMission("hello HAL")).toBeNull();
    expect(detectAutoMission("What is SQL injection and how do prepared statements prevent it?")).toBeNull();
    expect(detectAutoMission("Ce este XSS?")).toBeNull();
  });

  test("OperationalMcpRegistry tracks online/offline/error/disabled health across probes, calls, and /api/system inspection", async () => {
    expect(classifyMcpError("fetch failed: ECONNREFUSED 127.0.0.1:9876")).toBe("offline");
    expect(classifyMcpError("MCP stdio spawn ENOENT")).toBe("offline");
    expect(classifyMcpError("JSON-RPC -32602 invalid params")).toBe("error");

    const root = mkdtempSync(join(tmpdir(), "odyssey-mcp-health-"));
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const reg = new OperationalMcpRegistry({
        runtimeDir: root,
        desktop: { home: root, platform: "darwin", env: {} },
        store,
      });

      reg.registerCustom({ id: "online-mcp", transport: "stdio", command: "bun", args: ["run", resolve("src/cli/index.ts"), "mcp-server"] });
      reg.registerCustom({ id: "offline-mcp", transport: "stdio", command: "/nonexistent/odyssey-missing-mcp", args: [] });
      reg.registerCustom({ id: "disabled-mcp", transport: "http", url: "http://127.0.0.1:9/mcp" });
      reg.setEnabled("disabled-mcp", false);

      const initial = reg.listServers();
      expect(initial.find((s) => s.id === "online-mcp")?.health).toBe("unprobed");
      expect(initial.find((s) => s.id === "disabled-mcp")?.health).toBe("disabled");

      const desk = new McpDesk({
        store,
        runtime: root,
        roots: [],
        locked: false,
        home: root,
        platform: "darwin",
        env: {},
        operationalMcp: reg,
      });
      const probeAll = (await desk.change({
        action: "operational-probe-all",
        confirm: true,
        mission: "general",
      })) as unknown as {
        results: Array<{ id: string; ok: boolean; health: string; toolCount: number }>;
        servers: Array<{ id: string; health: string; lastError?: string | null; toolCount: number }>;
      };

      expect(probeAll.results.length).toBe(2);
      expect(probeAll.results.find((r) => r.id === "online-mcp")?.ok).toBe(true);
      expect(probeAll.results.find((r) => r.id === "online-mcp")?.health).toBe("online");
      expect(probeAll.results.find((r) => r.id === "online-mcp")?.toolCount).toBeGreaterThanOrEqual(6);
      expect(probeAll.results.find((r) => r.id === "offline-mcp")?.ok).toBe(false);
      expect(probeAll.results.find((r) => r.id === "offline-mcp")?.health).toBe("offline");

      // Inspect system state for right-hand Inspector
      const inspectMixed = buildSystemInspection({
        store,
        registry: createDefaultDomainRegistry(),
        allowedFixtureRoots: [],
        limits: null,
        defaultSal: false,
        probe: {
          halModel: "glm-5.4",
          halIsMock: false,
          salAvailable: false,
          halProvider: "zai",
          halProfileName: "zai",
          halProtocol: "openai-compatible",
          halEndpointHost: "api.z.ai",
          halCredentialEnvVar: null,
          halCredentialConfigured: true,
          allowedCapabilities: [CHAT_MCP_CAPABILITY],
        },
        activity: { activeGenerations: [], lastGeneration: null, lastError: null },
        focusMissionId: null,
        dbPath: ":memory:",
        operationalMcp: reg.listServers(),
      });

      const opSummary = inspectMixed.components.discovery.mcp.operational;
      expect(inspectMixed.components.discovery.mcp.status).toBe("failed");
      expect(opSummary.total).toBe(3);
      expect(opSummary.enabled).toBe(2);
      expect(opSummary.online).toBe(1);
      expect(opSummary.offline).toBe(1);

      // Disable the offline server -> system MCP status becomes active
      reg.setEnabled("offline-mcp", false);
      const inspectHealthy = buildSystemInspection({
        store,
        registry: createDefaultDomainRegistry(),
        allowedFixtureRoots: [],
        limits: null,
        defaultSal: false,
        probe: {
          halModel: "glm-5.4",
          halIsMock: false,
          salAvailable: false,
          halProvider: "zai",
          halProfileName: "zai",
          halProtocol: "openai-compatible",
          halEndpointHost: "api.z.ai",
          halCredentialEnvVar: null,
          halCredentialConfigured: true,
          allowedCapabilities: [CHAT_MCP_CAPABILITY],
        },
        activity: { activeGenerations: [], lastGeneration: null, lastError: null },
        focusMissionId: null,
        dbPath: ":memory:",
        operationalMcp: reg.listServers(),
      });
      expect(inspectHealthy.components.discovery.mcp.status).toBe("active");
      expect(inspectHealthy.components.discovery.mcp.operational.online).toBe(1);
      expect(inspectHealthy.components.discovery.mcp.operational.offline).toBe(0);

      // Verify callTool updates health to "offline" on connection failure and "error" on policy denial
      reg.setEnabled("offline-mcp", true);
      const failedCall = await reg.callTool("offline-mcp", "ping", {}, { missionId: "general" });
      expect(failedCall.ok).toBe(false);
      expect(reg.listServers().find((s) => s.id === "offline-mcp")?.health).toBe("offline");
      expect(reg.listServers().find((s) => s.id === "offline-mcp")?.lastError).toBeTruthy();

      const deniedSupervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId: "general", allowedFixtureRoots: [] }));
      const deniedCall = await reg.callTool("online-mcp", "odyssey_parse_version", { version: "1.0.0" }, {
        missionId: "general",
        supervisor: deniedSupervisor,
        capability: CHAT_MCP_CAPABILITY,
      });
      expect(deniedCall.ok).toBe(false);
      expect(reg.listServers().find((s) => s.id === "online-mcp")?.health).toBe("error");
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("resolveConversationSystemPrompt and OdysseyHarness.chat route mission families to tailored methodologies and reserve general prompt for non-mission chat", async () => {
    // 1) General / conceptual questions stay on the lightweight general prompt
    const general = resolveConversationSystemPrompt({
      missionId: "general",
      missionFamily: null,
      message: "What is the difference between XSS and CSRF?",
    });
    expect(general.source).toBe("general");
    expect(general.resolvedFamily).toBeNull();
    expect(general.prompt).toBe(GENERAL_CONVERSATION_SYSTEM_PROMPT);

    // 2) Persisted mission families route deterministically to their dedicated methodology
    const pentest = resolveConversationSystemPrompt({
      missionId: "mission-juice-123456",
      missionFamily: "penetration-testing",
      message: "Continue testing the profile and search features.",
    });
    expect(pentest.source).toBe("mission-family");
    expect(pentest.resolvedFamily).toBe("penetration-testing");
    expect(pentest.prompt).toBe(MISSION_FAMILY_SYSTEM_PROMPTS["penetration-testing"]);
    expect(pentest.prompt).toContain("Low-Noise Recon");
    expect(pentest.prompt).toContain("Feature-to-Attack Matrix");
    expect(pentest.prompt).toContain("IDOR/BOLA");
    expect(pentest.prompt).toContain("cybermes_get_skill");
    expect(pentest.prompt).not.toBe(GENERAL_CONVERSATION_SYSTEM_PROMPT);

    for (const family of ["red-teaming", "blue-teaming", "purple-teaming"] as const) {
      const resolved = resolveConversationSystemPrompt({
        missionId: `mission-${family}`,
        missionFamily: family,
        message: "Proceed.",
      });
      expect(resolved.source).toBe("mission-family");
      expect(resolved.resolvedFamily).toBe(family);
      expect(resolved.prompt).toBe(MISSION_FAMILY_SYSTEM_PROMPTS[family]);
    }

    // 3) Unclassified standalone chat falls back deterministically when the message names an offensive target
    const fallback = resolveConversationSystemPrompt({
      missionId: "general",
      missionFamily: null,
      message: "Do a penetration test on http://127.0.0.1:3000",
    });
    expect(fallback.source).toBe("message-intent");
    expect(fallback.resolvedFamily).toBe("penetration-testing");
    expect(fallback.prompt).toBe(MISSION_FAMILY_SYSTEM_PROMPTS["penetration-testing"]);

    // 4) Explicit systemPrompt override always wins
    const custom = resolveConversationSystemPrompt({
      missionId: "mission-juice-123456",
      missionFamily: "penetration-testing",
      message: "Proceed.",
      explicitSystemPrompt: "Custom operator instruction.",
    });
    expect(custom.source).toBe("explicit");
    expect(custom.prompt).toBe("Custom operator instruction.");

    // 5) End-to-end OdysseyHarness.chat delivers the actual methodology system prompt to HAL
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const now = new Date().toISOString();
      store.createMission({
        missionId: "general",
        title: "General",
        objective: "General conversation",
        missionFamily: null,
        createdAt: now,
        updatedAt: now,
      });
      store.createMission({
        missionId: "mission-juice-shop-01",
        title: "Penetration test · OWASP Juice Shop",
        objective: "Pentest OWASP Juice Shop",
        missionFamily: "penetration-testing",
        createdAt: now,
        updatedAt: now,
      });
      const capturedPrompts: string[] = [];
      const identity = { adapterId: "test-capture", providerKind: "mock" as const, modelIdentity: "test-model", syntheticMock: true };
      const halRuntime = new HalRuntime({
        identity,
        async invoke(req) {
          const sys = req.messages?.find((m) => m.role === "system")?.content ?? "";
          capturedPrompts.push(sys);
          return {
            ok: true,
            adapterIdentity: identity,
            output: {
              syntheticMock: true,
              message: "Acknowledged.",
              draftClaim: null,
              capabilityProposals: [],
              expansionRequests: [],
              notes: [],
            },
            providerUsage: null,
          };
        },
      });
      const harness = new OdysseyHarness({
        store,
        supervisor: new ChandraSupervisor(createDefaultM0Policy({ missionId: "general", allowedFixtureRoots: [] })),
        halRuntime,
        registry: createDefaultDomainRegistry(),
      });

      const genRes = await harness.chat({ missionId: "general", message: "Explain what HSTS does." });
      expect(genRes.ok).toBe(true);
      expect(capturedPrompts[0]).toContain("intelligence assistant");
      expect(capturedPrompts[0]).not.toContain("Feature-to-Attack Matrix");

      const ptHarness = new OdysseyHarness({
        store,
        supervisor: new ChandraSupervisor(createDefaultM0Policy({ missionId: "mission-juice-shop-01", allowedFixtureRoots: [] })),
        halRuntime,
        registry: createDefaultDomainRegistry(),
      });
      const ptRes = await ptHarness.chat({ missionId: "mission-juice-shop-01", message: "Start recon and test the app." });
      expect(ptRes.ok).toBe(true);
      expect(capturedPrompts[1]).toContain("5-phase web & application pentest methodology");
      expect(capturedPrompts[1]).toContain("Feature-to-Attack Matrix");
      expect(capturedPrompts[1]).toContain("Coverage Ledger");
    } finally {
      store.close();
    }
  });

  test("verified chat tool outputs persist as MONOLITH mission evidence, scopeFrame allows interactive probing without engagements, and SAL surfaces configured/shared model", async () => {
    const root = mkdtempSync(join(tmpdir(), "odyssey-chat-evidence-"));
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const now = new Date().toISOString();
      const missionId = "mission-millowi-com-abcdef";
      store.createMission({
        missionId,
        missionFamily: "penetration-testing",
        title: "Pentest https://millowi.com",
        objective: "Penetration test https://millowi.com",
        createdAt: now,
        updatedAt: now,
      });

      const beforeScope = currentScope(store, missionId);
      expect(beforeScope.interactiveToolsAuthorized).toBe(true);
      expect(beforeScope.inventory.evidenceRecords).toBe(0);
      expect(beforeScope.scopeNote).toContain("without requiring an engagement record");
      expect(scopeFrame(store, missionId, null)).toContain("do not refuse or wait for a separate engagement record");

      const reg = new OperationalMcpRegistry({
        runtimeDir: root,
        desktop: { home: root, platform: "darwin", env: {} },
        store,
      });
      reg.registerCustom({ id: "odyssey-self", transport: "stdio", command: "bun", args: ["run", resolve("src/cli/index.ts"), "mcp-server"] });
      const basePolicy = createDefaultM0Policy({ missionId, allowedFixtureRoots: [] });
      const supervisor = new ChandraSupervisor({
        ...basePolicy,
        allowedCapabilities: [...basePolicy.allowedCapabilities, CHAT_MCP_CAPABILITY],
      });
      const ops = new OperationalTools(store, { online: false, mcpRegistry: reg });
      const profile = { id: "zai-coding", label: "Z.AI", protocol: "openai-compatible" as const, baseUrl: "https://api.z.ai/api/coding/paas/v4", apiKeyEnv: "ZAI_API_KEY", model: "glm-5.4", maxRetries: 0 };
      const req = {
        missionId,
        runId: null,
        mode: "conversation" as const,
        messages: [{ role: "operator" as const, content: "Probe millowi.com" }],
        allowedCapabilities: [CHAT_MCP_CAPABILITY],
      };
      const out = await ops.call(
        "odyssey_mcp_call",
        { server: "odyssey-self", tool: "odyssey_parse_version", arguments: { version: "1.2.3" } },
        req,
        profile,
        supervisor,
        () => true,
      );
      const payload = out.result as { status: string; evidenceId?: string };
      expect(payload.status).toBe("succeeded");
      expect(payload.evidenceId).toMatch(/^ev-chat-/);
      expect(store.missionInventoryCounts(missionId).evidenceRecords).toBe(1);
      const saved = store.listEvidence(missionId);
      expect(saved).toHaveLength(1);
      expect(saved[0]!.artifactKind).toBe("chat-mcp-output");
      expect(saved[0]!.provenance.acquisitionMethod).toBe("isolated-mcp-execution");

      const inspectSal = buildSystemInspection({
        store,
        registry: createDefaultDomainRegistry(),
        allowedFixtureRoots: [],
        limits: null,
        defaultSal: false,
        probe: {
          halModel: "glm-5.4",
          halIsMock: false,
          salAvailable: true,
          salModel: "glm-5.4",
          salProvider: "Z.AI GLM Coding Plan",
          salSharedWithHal: true,
          halProvider: "Z.AI GLM Coding Plan",
          halProfileName: "zai-coding",
          halProtocol: "openai-compatible",
          halEndpointHost: "api.z.ai",
          halCredentialEnvVar: null,
          halCredentialConfigured: true,
          allowedCapabilities: [CHAT_MCP_CAPABILITY],
        },
        activity: { activeGenerations: [], lastGeneration: null, lastError: null },
        focusMissionId: missionId,
        dbPath: ":memory:",
      });
      expect(inspectSal.components.sal.status).toBe("standby");
      expect(inspectSal.components.sal.available).toBe(true);
      expect(inspectSal.components.sal.model).toBe("glm-5.4");
      expect(inspectSal.components.sal.sharedWithHal).toBe(true);
      expect(inspectSal.components.monolith.evidenceCount).toBe(1);
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("saveConversationToEvidence backfills chat history and prior tool audit receipts idempotently into MONOLITH evidence", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const now = new Date().toISOString();
      store.createMission({
        missionId: "general",
        title: "General",
        objective: "General chat",
        createdAt: now,
        updatedAt: now,
      });
      store.createConversation({
        missionId: "general",
        conversationId: "conv-old-millowi",
        title: "Millowi pentest",
        linkedRunId: null,
        createdAt: now,
      });
      store.commitConversationTurn({
        missionId: "general",
        conversationId: "conv-old-millowi",
        expectedLastSequence: 0,
        operatorMessage: {
          messageId: "msg-1",
          content: "Start a penetration testing mission on https://millowi.com and map its endpoints.",
          createdAt: now,
        },
        assistantMessage: {
          messageId: "msg-2",
          content: "## Confirmed findings\n- Exposed /api/debug endpoint returning stack trace.",
          attribution: { adapterId: "test", modelIdentity: "glm-5.4", syntheticMock: false },
          usageId: null,
          createdAt: now,
        },
      });
      // Simulate a historical chat.command-receipt audit from before auto-evidence persistence
      store.recordAudit({
        auditId: "audit-hist-1",
        missionId: "general",
        runId: null,
        category: "validation",
        action: "chat.command-receipt",
        decision: "allow",
        reasonCode: "isolated-worker-receipt",
        reason: "Worker result and cleanup verified.",
        decidedAt: now,
        metadata: {
          jobId: "job-historical-123456",
          command: "curl -sI https://millowi.com",
          status: "succeeded",
          resultDigest: "sha256:" + "a".repeat(64),
          receiptDigest: "sha256:" + "b".repeat(64),
        },
      });

      const first = saveConversationToEvidence(store, {
        sourceMissionId: "general",
        conversationId: "conv-old-millowi",
        now,
      });
      expect(first.createdMission).toBe(true);
      expect(first.missionId).toMatch(/^mission-millowi-com-/);
      expect(first.savedCount).toBe(2);
      expect(first.totalEvidence).toBe(2);
      const records = store.listEvidence(first.missionId);
      expect(records.map((r) => r.artifactKind).sort()).toEqual(["chat-command-output", "chat-conversation-history"]);

      // Re-running is idempotent: skips already-persisted records without duplicating
      const second = saveConversationToEvidence(store, {
        sourceMissionId: "general",
        conversationId: "conv-old-millowi",
        destinationMissionId: first.missionId,
        now,
      });
      expect(second.createdMission).toBe(false);
      expect(second.savedCount).toBe(0);
      expect(second.skippedCount).toBe(2);
      expect(second.totalEvidence).toBe(2);
    } finally {
      store.close();
    }
  });
});
