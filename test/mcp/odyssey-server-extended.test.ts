import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PythonWorker, PythonWorkerJob, PythonWorkerResult } from "../../src/execution/python-worker.ts";
import { ODYSSEY_MCP_TOOLS, OdysseyMcpServer } from "../../src/mcp/odyssey-server.ts";
import { MonolithStore } from "../../src/monolith/store.ts";

function makeFakeWorker(onExecute: (job: PythonWorkerJob) => PythonWorkerResult): PythonWorker {
  const zeroDigest = ("sha256:" + "a".repeat(64)) as `sha256:${string}`;
  return {
    qualification: {
      schemaVersion: "python-worker-v1",
      imageId: zeroDigest,
      runtimeDigest: zeroDigest,
      environmentDigest: zeroDigest,
      qualifiedAt: "2026-12-27T12:00:00.000Z",
      pythonVersion: "3.12.0",
      checks: { noNetwork: true, bridgeNetwork: true, commandShell: true },
    },
    async execute(job) {
      return onExecute(job);
    },
  };
}

function callToolSync(server: OdysseyMcpServer, name: string, args: Record<string, unknown>) {
  const reply = server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  const result = reply?.["result"] as { isError: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] };
  return { isError: result.isError, body: result.structuredContent ?? JSON.parse(result.content[0]!.text) };
}

async function callToolAsync(server: OdysseyMcpServer, name: string, args: Record<string, unknown>) {
  const reply = await server.handleMessageAsync({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  const result = reply?.["result"] as { isError: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] };
  return { isError: result.isError, body: result.structuredContent ?? JSON.parse(result.content[0]!.text) };
}

describe("OdysseyMcpServer extended tools", () => {
  test("exposes all 12 MCP tools and triages findings with FIRST.org CVSS v3.1 + Bayesian gate", () => {
    const server = new OdysseyMcpServer();
    expect(ODYSSEY_MCP_TOOLS).toHaveLength(12);

    const loginCsrf = callToolSync(server, "odyssey_triage_finding", {
      title: "Login CSRF on /login form",
      severity: "high",
      evidence: "POST /login accepts credentials without a CSRF token.",
      affectedPaths: ["/login"],
      hasVerifiedPoc: true,
    });
    expect(loginCsrf.isError).toBe(false);
    expect(loginCsrf.body.recommendedSeverity).toBe("low");
    expect((loginCsrf.body.cvss as { baseScore: number }).baseScore).toBeLessThanOrEqual(3.9);

    const unverifiedRce = callToolSync(server, "odyssey_triage_finding", {
      title: "Potential Remote Code Execution in upload handler",
      severity: "critical",
      evidence: "Endpoint appears to accept file uploads; exploitation not tested yet.",
      hasVerifiedPoc: false,
    });
    expect(unverifiedRce.isError).toBe(false);
    expect(unverifiedRce.body.recommendedSeverity).toBe("info");
    expect(unverifiedRce.body.verdict).toBe("needs-poc-verification");
  });

  test("manages MONOLITH missions, evidence, exclusions, and surface entries shared with Web UI", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-mcp-monolith-"));
    const dbPath = join(dir, "odyssey-v7.sqlite");
    try {
      const server = new OdysseyMcpServer({ dbPath });

      const created = callToolSync(server, "odyssey_mission", {
        action: "create",
        missionId: "mission-demo-target",
        title: "Demo Target Pentest",
        objective: "Assess https://demo.example",
        missionFamily: "penetration-testing",
      });
      expect(created.isError).toBe(false);
      expect(created.body.created).toBe(true);

      const listed = callToolSync(server, "odyssey_mission", { action: "list" });
      expect(listed.isError).toBe(false);
      expect((listed.body.missions as { missionId: string }[]).map((m) => m.missionId)).toContain("mission-demo-target");

      const saved = callToolSync(server, "odyssey_record_evidence", {
        missionId: "mission-demo-target",
        action: "save_evidence",
        kind: "poc",
        title: "Verified IDOR on /api/orders/42",
        content: "GET /api/orders/42 returned another user's order JSON with HTTP 200.",
      });
      expect(saved.isError).toBe(false);
      expect(saved.body.ok).toBe(true);
      expect(typeof saved.body.evidenceId).toBe("string");

      const excl = callToolSync(server, "odyssey_record_evidence", {
        missionId: "mission-demo-target",
        action: "add_exclusion",
        kind: "path-prefix",
        pattern: "/contact",
        reason: "Do not submit contact form",
      });
      expect(excl.isError).toBe(false);
      expect(excl.body.ok).toBe(true);

      const surface = callToolSync(server, "odyssey_record_evidence", {
        missionId: "mission-demo-target",
        action: "record_surface",
        kind: "api-endpoint",
        origin: "https://demo.example",
        path: "/api/orders",
        method: "GET",
        status: "tested",
      });
      expect(surface.isError).toBe(false);
      expect(surface.body.ok).toBe(true);

      const status = callToolSync(server, "odyssey_mission", {
        action: "status",
        missionId: "mission-demo-target",
      });
      expect(status.isError).toBe(false);
      expect(status.body.found).toBe(true);
      expect(status.body.evidenceCount).toBe(1);
      expect((status.body.surface as { exclusions: unknown[] }).exclusions).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("gates Docker worker by --enable-worker, auto-starts Docker lazily, enforces surgical exclusions, and persists worker evidence", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-mcp-worker-"));
    const dbPath = join(dir, "odyssey-v7.sqlite");
    try {
      // 1. Default offline server refuses worker execution cleanly.
      const offlineServer = new OdysseyMcpServer({ dbPath });
      const refused = await callToolAsync(offlineServer, "odyssey_worker_command", { command: "echo hi" });
      expect(refused.isError).toBe(false);
      expect(refused.body.status).toBe("worker-unavailable");
      expect(refused.body.workerEnabled).toBe(false);

      // 2. Enabled server auto-starts Docker on first call, enforces mission exclusions, and records evidence.
      const executedJobs: PythonWorkerJob[] = [];
      let dockerStarted = false;
      let discoverCalls = 0;

      const workerServer = new OdysseyMcpServer({
        dbPath,
        enableWorker: true,
        autoStartDocker: true,
        ensureDocker: async () => {
          dockerStarted = true;
          return { running: true, message: "Started OrbStack" };
        },
        discoverWorker: async () => {
          discoverCalls += 1;
          if (!dockerStarted) return undefined;
          return makeFakeWorker((job) => {
            executedJobs.push(job);
            return {
              status: "succeeded",
              exitCode: 0,
              stdout: job.command
                ? "https://demo.example/api/v1/users [200]\n"
                : '{"ok":true,"checked":1}\n',
              stderr: "",
              durationMs: 42,
              cleanupVerified: true,
              network: "bridge",
            };
          });
        },
      });

      // Seed mission + /contact exclusion.
      callToolSync(workerServer, "odyssey_mission", {
        action: "create",
        missionId: "mission-worker-test",
        missionFamily: "penetration-testing",
      });
      callToolSync(workerServer, "odyssey_record_evidence", {
        missionId: "mission-worker-test",
        action: "add_exclusion",
        kind: "path-prefix",
        pattern: "/contact",
        reason: "Out of scope",
      });

      // Blocked by exclusion BEFORE worker.execute is called.
      const blocked = await callToolAsync(workerServer, "odyssey_worker_command", {
        missionId: "mission-worker-test",
        command: "curl -i https://demo.example/contact",
      });
      expect(blocked.isError).toBe(false);
      expect(blocked.body.status).toBe("blocked-by-exclusion");
      expect(executedJobs).toHaveLength(0);
      expect(dockerStarted).toBe(true);
      expect(discoverCalls).toBe(2);

      // Allowed command runs inside worker with mission sessionKey and persists evidence + surface.
      const allowed = await callToolAsync(workerServer, "odyssey_worker_command", {
        missionId: "mission-worker-test",
        command: "httpx -u https://demo.example/api/v1/users",
      });
      expect(allowed.isError).toBe(false);
      expect(allowed.body.status).toBe("succeeded");
      expect(typeof allowed.body.evidenceId).toBe("string");
      expect(executedJobs).toHaveLength(1);
      expect(executedJobs[0]?.sessionKey).toBe("mission-worker-test");

      // Python execution wires /odyssey-tools/py and persists evidence.
      const py = await callToolAsync(workerServer, "odyssey_worker_python", {
        missionId: "mission-worker-test",
        source: "print('ok')",
        entrypoint: "script",
      });
      expect(py.isError).toBe(false);
      expect(py.body.status).toBe("succeeded");
      expect(executedJobs).toHaveLength(2);
      expect(executedJobs[1]?.source).toContain("/odyssey-tools/py");

      const store = new MonolithStore({ dbPath });
      try {
        expect(store.listEvidence("mission-worker-test").length).toBe(2);
      } finally {
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("odyssey_advisory respects offline default and supports online search with injected fetch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-mcp-advisory-"));
    const dbPath = join(dir, "odyssey-v7.sqlite");
    try {
      const offline = new OdysseyMcpServer({ dbPath, onlineAdvisories: false });
      const denied = await callToolAsync(offline, "odyssey_advisory", { mode: "keyword", query: "nginx" });
      expect(denied.isError).toBe(false);
      expect(denied.body.onlineEnabled).toBe(false);
      expect(String(denied.body.error)).toContain("--online-advisories");

      const online = new OdysseyMcpServer({
        dbPath,
        onlineAdvisories: true,
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              vulns: [{ id: "GHSA-1234", summary: "Sample issue", affected: [{ ranges: [{ events: [{ fixed: "1.2.3" }] }] }] }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          )) as unknown as typeof fetch,
      });
      const pkg = await callToolAsync(online, "odyssey_advisory", {
        mode: "package",
        query: "express",
        ecosystem: "npm",
      });
      expect(pkg.isError).toBe(false);
      expect(pkg.body.onlineEnabled).toBe(true);
      expect(pkg.body.result).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
