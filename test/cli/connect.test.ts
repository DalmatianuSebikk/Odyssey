import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connectClients,
  disconnectClients,
  discoverConnectClients,
  resolveOdysseyMcpLaunch,
} from "../../src/cli/connect.ts";

describe("odyssey connect / disconnect", () => {
  test("auto-detects installed CLI & GUI clients, writes JSON and Codex TOML cleanly, preserves other MCP servers, and disconnects safely", () => {
    const home = mkdtempSync(join(tmpdir(), "odyssey-connect-test-"));
    try {
      // Seed realistic existing configs across Claude Code, Codex, Gemini CLI, OpenCode.
      writeFileSync(
        join(home, ".claude.json"),
        JSON.stringify({ theme: "dark", mcpServers: { existing: { command: "npx", args: ["-y", "other"] } } }, null, 2),
      );
      mkdirSync(join(home, ".codex"), { recursive: true });
      writeFileSync(
        join(home, ".codex", "config.toml"),
        '# User Codex config\nmodel = "gpt-5"\n\n[mcp_servers.other]\ncommand = "other-mcp"\nargs = ["--stdio"]\n',
      );
      mkdirSync(join(home, ".gemini"), { recursive: true });
      writeFileSync(join(home, ".gemini", "settings.json"), JSON.stringify({ mcpServers: {} }, null, 2));
      mkdirSync(join(home, ".config", "opencode"), { recursive: true });
      writeFileSync(join(home, ".config", "opencode", "opencode.json"), JSON.stringify({ mcp: {} }, null, 2));
      mkdirSync(join(home, ".local", "bin"), { recursive: true });
      const fakeLauncher = join(home, ".local", "bin", "odyssey");
      writeFileSync(fakeLauncher, "#!/bin/sh\n", { mode: 0o700 });

      const envOpts = {
        homeDir: home,
        platform: "darwin",
        env: {},
        commandOnPath: () => null,
      };

      const launch = resolveOdysseyMcpLaunch({
        dbPath: join(home, ".local", "share", "odyssey", ".odyssey", "odyssey-v7.sqlite"),
        enableWorker: true,
        onlineAdvisories: true,
        env: envOpts,
      });
      expect(launch.command).toBe(fakeLauncher);
      expect(launch.args).toContain("--enable-worker");
      expect(launch.args).toContain("--online-advisories");

      // 1. Auto-connect all detected clients.
      const connected = connectClients({ requested: [], launch, env: envOpts });
      expect(connected.ok).toBe(true);
      if (!connected.ok) return;
      const ids = connected.outcomes.map((o) => o.id);
      expect(ids).toContain("claude");
      expect(ids).toContain("codex");
      expect(ids).toContain("gemini");
      expect(ids).toContain("opencode");
      expect(connected.outcomes.every((o) => o.status === "connected")).toBe(true);

      // Verify Claude Code JSON preserved existing keys & other MCP servers.
      const claudeJson = JSON.parse(readFileSync(join(home, ".claude.json"), "utf8"));
      expect(claudeJson.theme).toBe("dark");
      expect(claudeJson.mcpServers.existing).toEqual({ command: "npx", args: ["-y", "other"] });
      expect(claudeJson.mcpServers.odyssey.command).toBe(fakeLauncher);

      // Verify Codex TOML preserved comments & [mcp_servers.other].
      const codexToml = readFileSync(join(home, ".codex", "config.toml"), "utf8");
      expect(codexToml).toContain("# User Codex config");
      expect(codexToml).toContain("[mcp_servers.other]");
      expect(codexToml).toContain("[mcp_servers.odyssey]");
      expect(codexToml).toContain(`command = "${fakeLauncher}"`);

      // Verify OpenCode uses `mcp.odyssey` local schema.
      const opencodeJson = JSON.parse(readFileSync(join(home, ".config", "opencode", "opencode.json"), "utf8"));
      expect(opencodeJson.mcp.odyssey.type).toBe("local");
      expect(opencodeJson.mcp.odyssey.command[0]).toBe(fakeLauncher);
      expect(opencodeJson.mcp.odyssey.enabled).toBe(true);

      // 2. Re-running connect is idempotent (reports `updated`, zero duplicate TOML blocks).
      const second = connectClients({ requested: [], launch, env: envOpts });
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      expect(second.outcomes.every((o) => o.status === "updated")).toBe(true);
      const codexAfterUpdate = readFileSync(join(home, ".codex", "config.toml"), "utf8");
      expect(codexAfterUpdate.match(/\[mcp_servers\.odyssey\]/g)?.length).toBe(1);

      // 3. Discovery now marks all 4 as connected.
      const status = discoverConnectClients(envOpts);
      for (const id of ["claude", "codex", "gemini", "opencode"] as const) {
        expect(status.find((c) => c.id === id)?.connected).toBe(true);
      }

      // 4. Disconnect all removes ONLY Odyssey while keeping other servers intact.
      const disconnected = disconnectClients({ requested: [], env: envOpts });
      expect(disconnected.ok).toBe(true);
      if (!disconnected.ok) return;
      expect(disconnected.outcomes.every((o) => o.status === "disconnected")).toBe(true);

      const claudeAfter = JSON.parse(readFileSync(join(home, ".claude.json"), "utf8"));
      expect(claudeAfter.mcpServers.odyssey).toBeUndefined();
      expect(claudeAfter.mcpServers.existing).toEqual({ command: "npx", args: ["-y", "other"] });

      const codexAfter = readFileSync(join(home, ".codex", "config.toml"), "utf8");
      expect(codexAfter).not.toContain("[mcp_servers.odyssey]");
      expect(codexAfter).toContain("[mcp_servers.other]");
      expect(codexAfter).toContain("# User Codex config");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("refuses to overwrite malformed JSON configs and rejects unknown client names", () => {
    const home = mkdtempSync(join(tmpdir(), "odyssey-connect-guard-"));
    try {
      const brokenPath = join(home, ".claude.json");
      writeFileSync(brokenPath, "{ invalid json");
      const envOpts = { homeDir: home, platform: "darwin", env: {}, commandOnPath: () => null };
      const launch = { command: "/usr/local/bin/odyssey", args: ["mcp-server"] };

      const badJson = connectClients({ requested: ["claude"], launch, env: envOpts });
      expect(badJson.ok).toBe(true);
      if (badJson.ok) {
        expect(badJson.outcomes[0]?.status).toBe("error");
        expect(badJson.outcomes[0]?.detail).toContain("malformed JSON");
      }
      expect(readFileSync(brokenPath, "utf8")).toBe("{ invalid json");

      const unknown = connectClients({ requested: ["nonexistent-ide"], launch, env: envOpts });
      expect(unknown.ok).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
