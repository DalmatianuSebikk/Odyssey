import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { CHAT_MCP_CAPABILITY } from "../../src/chandra/policy.ts";
import { detectAutoMission } from "../../src/harness/auto-mission.ts";
import { OperationalMcpRegistry, scanOperationalMcpServers } from "../../src/mcp/operational-registry.ts";
import { OperationalTools } from "../../src/mcp/operational-tools.ts";
import { McpDesk } from "../../src/mcp/desk.ts";
import { MonolithStore } from "../../src/monolith/store.ts";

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

      // Invoke via OperationalTools (odyssey_mcp_list + odyssey_mcp_call)
      const ops = new OperationalTools(store, { online: false, mcpRegistry: reg });
      const defNames = ops.definitions().map((d) => d.name);
      expect(defNames).toContain("odyssey_mcp_list");
      expect(defNames).toContain("odyssey_mcp_call");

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
});
