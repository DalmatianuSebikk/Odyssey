import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { smartPipeOutput } from "../../src/ae35/smart-pipe.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { ConnectionDesk } from "../../src/cli/connections.ts";
import { parseRealWorldVersion, compareRealWorldVersions } from "../../src/discovery/cve-applicability/version.ts";
import { scanSourcesForZeroDays } from "../../src/discovery/source-code-review/zero-day-scanner.ts";
import { parseFieldWebPage } from "../../src/execution/field-web-page.ts";
import { pythonWorkerContainerArguments } from "../../src/execution/python-worker.ts";
import { parseAnthropicMessagesStream } from "../../src/hal/provider/anthropic.ts";
import { parseOpenAiChatStream } from "../../src/hal/provider/openai-compatible.ts";
import { critiqueFieldWebFindings, syncFieldWebCognition } from "../../src/harness/field-web-cognition.ts";
import { FIELD_WEB_ENGAGEMENT_DECLARATION, FIELD_WEB_QUESTION, observeFieldWebRecords, runFieldWebChecks } from "../../src/discovery/web-engagement/field.ts";
import { OperationalMcpClient } from "../../src/mcp/tool-client.ts";
import { OdysseyMcpServer, ODYSSEY_MCP_TOOLS } from "../../src/mcp/odyssey-server.ts";
import { MonolithStore } from "../../src/monolith/store.ts";
import { commitHeuristicEvaluation } from "../../src/harness/heuristic-workflow.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { FIELD_WEB_SERVICE, FIELD_WEB_USER_AGENT } from "../../src/contracts/field-web.ts";

function sseStream(events: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const ev of events) controller.enqueue(encoder.encode(ev));
      controller.close();
    },
  });
}

describe("Red-team UI streaming, AE-35 smart pipe, 0-day surface, Cognition/SAL and Odyssey MCP", () => {
  test("OpenAI SSE streams live reasoning_content and reconstructs streamed tool_calls", async () => {
    const thoughts: string[] = [];
    const deltas: string[] = [];
    const stream = sseStream([
      'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"reasoning_content":"Checking target headers first."}}]}\n\n',
      'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_cmd_1","type":"function","function":{"name":"odyssey_command","arguments":"{\\"command\\":"}}]}}]}\n\n',
      'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"curl -I https://example.com\\"}"}}]}}]}\n\n',
      'data: {"id":"chatcmpl-1","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      "data: [DONE]\n\n",
    ]);

    const res = await parseOpenAiChatStream({
      stream,
      responseHeaders: {},
      allowToolCalls: true,
      onDelta: (t) => deltas.push(t),
      onThinking: (t) => thoughts.push(t),
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(thoughts.join("")).toBe("Checking target headers first.");
    expect(deltas).toEqual([]);
    expect(res.parsed.toolCallPayload).toBeDefined();
    const reconstructed = JSON.parse(res.parsed.toolCallPayload!);
    expect(reconstructed.choices[0].message.tool_calls[0].function.name).toBe("odyssey_command");
    expect(JSON.parse(reconstructed.choices[0].message.tool_calls[0].function.arguments)).toEqual({
      command: "curl -I https://example.com",
    });

    // Final tool-enabled round without tool_calls must stream visible text deltas live
    // instead of blacking out the UI until the entire report finishes.
    const liveThoughts: string[] = [];
    const liveDeltas: string[] = [];
    const finalStream = sseStream([
      'data: {"id":"chatcmpl-2","choices":[{"index":0,"delta":{"reasoning_content":"Drafting report."}}]}\n\n',
      'data: {"id":"chatcmpl-2","choices":[{"index":0,"delta":{"content":"# "}}]}\n\n',
      'data: {"id":"chatcmpl-2","choices":[{"index":0,"delta":{"content":"Report"}}]}\n\n',
      'data: {"id":"chatcmpl-2","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ]);
    const finalRes = await parseOpenAiChatStream({
      stream: finalStream,
      responseHeaders: {},
      allowToolCalls: true,
      onDelta: (t) => liveDeltas.push(t),
      onThinking: (t) => liveThoughts.push(t),
    });
    expect(finalRes.ok).toBe(true);
    if (!finalRes.ok) return;
    expect(liveThoughts.join("")).toBe("Drafting report.");
    expect(liveDeltas).toEqual(["# ", "Report"]);
    expect(finalRes.parsed.toolCallPayload).toBeUndefined();
  });

  test("Anthropic SSE emits live thinking_delta chunks separately from text deltas", async () => {
    const thoughts: string[] = [];
    const deltas: string[] = [];
    const stream = sseStream([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","role":"assistant","content":[]}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Inspecting SQL sink..."}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Confirmed injection."}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);

    const res = await parseAnthropicMessagesStream({
      stream,
      responseHeaders: {},
      onDelta: (t) => deltas.push(t),
      onThinking: (t) => thoughts.push(t),
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(thoughts.join("")).toBe("Inspecting SQL sink...");
    expect(deltas.join("")).toBe("Confirmed injection.");
  });

  test("Docker bridge container blocks cloud metadata while keeping host.docker.internal reachable for local targets", () => {
    const spec = pythonWorkerContainerArguments(`sha256:${"a".repeat(64)}`, "job-bridge-guard-1", "b".repeat(32), "bridge");
    expect(spec.argv).toContain("--add-host=metadata.google.internal:0.0.0.0");
    expect(spec.argv).not.toContain("--add-host=host.docker.internal:0.0.0.0");
  });

  test("ConnectionDesk addCustom registers a custom local loopback baseUrl without editing hal.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-custom-url-"));
    try {
      const desk = new ConnectionDesk({ file: join(dir, "conn.sqlite"), locked: false, env: {}, hosts: [] });
      const initial = desk.state();
      const updated = await desk.change({
        action: "addCustom",
        revision: initial.revision,
        name: "Local Qwen MLX",
        protocol: "openai-compatible",
        baseUrl: "http://127.0.0.1:8088/v1",
        model: "qwen3-32b",
        requireKey: false,
      });
      const added = updated.connections.find((c) => c.name === "Local Qwen MLX");
      expect(added).toBeDefined();
      expect(added?.host).toBe("127.0.0.1:8088");
      expect(added?.ready).toBe(true);
      desk.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("AE-35 smartPipeOutput compresses noisy ffuf/sqlmap logs while keeping real findings", () => {
    const noisyFfuf = [
      "\x1b[32m        /'___\\  /'___\\           /'___\\\x1b[0m",
      ":: Method           : GET",
      ":: URL              : https://target.example/FUZZ",
      ...Array.from({ length: 120 }, (_, i) => `:: Progress: [${i}/120] :: Job [1/1] :: 20 req/sec\r:: Progress: [${i + 1}/120]`),
      ...Array.from({ length: 80 }, (_, i) => `static/img_${i}.png [Status: 404, Size: 12]`),
      "admin/debug          [Status: 200, Size: 4821, Words: 120]",
      "api/v1/export        [Status: 403, Size: 88, Words: 4]",
    ].join("\n");

    const piped = smartPipeOutput(noisyFfuf, { command: "ffuf -u https://target.example/FUZZ -w list.txt" });
    expect(piped.filtered).toBe(true);
    expect(piped.profile).toBe("ffuf");
    expect(piped.savedPercent).toBeGreaterThanOrEqual(70);
    expect(piped.text).toContain("admin/debug");
    expect(piped.text).toContain("api/v1/export");
    expect(piped.text).not.toContain("\x1b[32m");
  });

  test("parseFieldWebPage extracts inline JS API endpoints, DOM sinks, comments and hidden CSRF inputs", () => {
    const html = `<!doctype html><html><head><title>Portal</title></head><body>
      <!-- TODO: remove /internal/debug-export before launch -->
      <form method="POST" action="/checkout">
        <input type="hidden" name="csrf_token" value="abc123">
        <input type="hidden" name="role_id" value="user">
        <input type="text" name="amount">
      </form>
      <script>
        fetch("/api/v2/users/export");
        document.getElementById("out").innerHTML = location.hash;
      </script>
      <p>Welcome</p>
    </body></html>`;

    const page = parseFieldWebPage(new TextEncoder().encode(html), {
      origin: "https://shop.example",
      path: "/",
      contentType: "text/html",
      origins: ["https://shop.example"],
      excludePaths: [],
      headerTechnologies: [],
    });

    expect(page.surface).toBeDefined();
    expect(page.surface?.inlineEndpoints).toContain("/api/v2/users/export");
    expect(page.surface?.jsSinks).toContain("innerHTML");
    expect(page.surface?.jsSinks).toContain("location-source");
    expect(page.surface?.htmlComments[0]).toContain("debug-export");
    expect(page.surface?.hiddenInputs.some((i) => i.name === "csrf_token" && i.looksLikeCsrf)).toBe(true);
    expect(page.links.some((l) => l.target === "https://shop.example/api/v2/users/export")).toBe(true);
  });

  test("scanSourcesForZeroDays finds multi-language novel 0-day candidates and tolerant version parser handles non-SemVer", () => {
    const scan = scanSourcesForZeroDays([
      {
        path: "server/exec.ts",
        content: `export function run(req: any) {\n  const host = req.query.host;\n  return execSync(\`ping -c 1 \${host}\`);\n}`,
      },
      {
        path: "api/auth.py",
        content: `def check(request):\n    tok = request.headers["Authorization"]\n    return jwt.decode(tok, options={"verify_signature": False})\n`,
      },
      {
        path: "api/users.py",
        content: `def find(request):\n    q = request.args["name"]\n    return db.execute(f"SELECT * FROM users WHERE name = '{q}'")\n`,
      },
    ]);

    expect(scan.candidates.length).toBeGreaterThanOrEqual(3);
    expect(scan.candidates.some((c) => c.category === "command-injection" && c.confidenceHint === "elevated")).toBe(true);
    expect(scan.candidates.some((c) => c.category === "auth-jwt-flaw")).toBe(true);
    expect(scan.candidates.some((c) => c.category === "sql-injection")).toBe(true);

    const osslOld = parseRealWorldVersion("1.1.1k")!;
    const osslNew = parseRealWorldVersion("1.1.1w")!;
    expect(compareRealWorldVersions(osslOld, osslNew)).toBe(-1);

    const deb = parseRealWorldVersion("2.4.57+deb12u1")!;
    expect(deb.major).toBe(2);
    expect(deb.minor).toBe(4);
    expect(deb.ambiguousBackport).toBe(true);
    expect(deb.distroBackportTag).toBe("deb12u1");
  });

  test("Field-Web Cognition Engine persists MONOLITH hypotheses, math MEAN, dependencies and SAL critic verdict", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-field-cog-"));
    try {
      const store = new MonolithStore({ dbPath: join(dir, "odyssey.sqlite") });
      const now = "2026-12-24T12:00:00.000Z";
      const missionId = "m-field-cog";
      store.createMission({
        missionId,
        title: "Live Red Team",
        objective: "Find novel bugs",
        missionFamily: "red-teaming",
        createdAt: now,
        updatedAt: now,
      });
      const createdRun = store.createRun({
        runId: "r-field-cog",
        missionId,
        parentRunId: null,
        state: "pending",
        pinned: {
          domainId: FIELD_WEB_ENGAGEMENT_DECLARATION.domainId,
          domainRevision: FIELD_WEB_ENGAGEMENT_DECLARATION.domainRevision,
          dcsVersion: "1.0",
          questionId: FIELD_WEB_QUESTION.questionId,
          limits: { softBudget: 6000, hardLimit: 16000, modelContextCapacity: 20000 },
          effectiveSettingsHash: sha256Digest("settings"),
          allowedCapabilities: ["web.fetch", "web.inspect", "persistence.local", "python.run", "shell.run"],
        },
        createdAt: now,
        updatedAt: now,
        completedAt: null,
        failure: null,
        cancellationRequestedAt: null,
        cancellationReason: null,
      });
      const run = createdRun;
      const baseAcq = {
        schemaVersion: "field-web-acquisition-v1" as const,
        serviceId: FIELD_WEB_SERVICE,
        scopeId: "scope-0",
        origin: "https://app.example",
        path: "/portal",
        method: "GET",
        operation: "web.fetch" as const,
        outcome: "observed" as const,
        detail: null,
        status: 200,
        contentType: "text/html",
        headers: [],
        cookies: [],
        redirectTarget: null,
        redirectInScope: null,
        tls: null,
        addresses: ["93.184.216.34"],
        addressClass: "public" as const,
        title: "Portal",
        text: "Welcome",
        redactions: 0,
        sensitive: false,
        links: [],
        forms: [],
        scripts: [],
        technologies: [],
        surface: {
          inlineEndpoints: ["/api/admin/export"],
          htmlComments: ["debug endpoint"],
          hiddenInputs: [{ name: "csrf_token", hasValue: true, looksLikeCsrf: true }],
          jsSinks: ["innerHTML", "eval"],
        },
        checks: [] as ReturnType<typeof runFieldWebChecks>,
        bodyBytes: 120,
        bodyTruncated: false,
        originalDigest: sha256Digest("body"),
        originalBytes: 120,
        timingMs: 12,
        transport: { kind: "http-client" as const, requestCount: 1 as const, redirectFollowed: false as const, userAgent: FIELD_WEB_USER_AGENT },
      };
      baseAcq.checks = runFieldWebChecks(baseAcq);
      const rawContent = JSON.stringify(baseAcq);
      const ev = {
        evidenceId: "ev-field-1",
        missionId,
        runId: run.runId,
        artifactKind: "response" as const,
        mediaType: "application/json",
        contentHash: sha256Digest(rawContent),
        rawContent,
        byteLength: new TextEncoder().encode(rawContent).byteLength,
        basis: "observed" as const,
        trustClass: "untrusted-artifact" as const,
        synthetic: false,
        provenance: {
          sourceId: "scope-0",
          sourcePath: "https://app.example/portal",
          sourceRevision: null,
          acquisitionMethod: "field-web-fetch" as const,
          capturedAt: now,
          ingestedAt: now,
          derivationLinks: [],
          relationships: [],
        },
      };
      store.ingestEvidence(missionId, run.runId, ev);

      const supervisor = new ChandraSupervisor(createDefaultM0Policy({
        missionId,
        allowedFixtureRoots: [],
        allowedCapabilities: ["web.fetch", "web.inspect", "persistence.local", "python.run", "shell.run"],
      }));

      // Record deterministic field-web observations first (just like observeCommitted does).
      commitHeuristicEvaluation({
        store,
        supervisor,
        currentRun: run,
        records: observeFieldWebRecords(ev, now),
        scopedEvidence: [ev],
        locatorSyntax: "json-pointer",
        now,
      });

      const synced = syncFieldWebCognition({
        store,
        supervisor,
        run,
        engagement: {
          schemaVersion: "engagement-v1",
          engagementId: "eng-1",
          revision: 1,
          previousDigest: null,
          missionId,
          profile: "field-web",
          kind: "red-teaming",
          operatorIdentity: "op",
          objective: "Find novel bugs",
          fixtures: [],
          allowedCapabilities: ["web.fetch", "web.inspect"],
          authorization: { reference: "ref", validFrom: now, validUntil: "2026-12-25T12:00:00.000Z" },
          limits: { actions: 100, steps: 100, bytes: 1000000, wallMs: 3600000 },
          automation: "phase",
          providerData: "local-only",
          recordedAt: now,
          digest: sha256Digest("eng"),
        },
        now,
      });

      expect(synced.hypothesisCount).toBe(4);
      expect(synced.calculationPersisted).toBe(true);
      const records = store.listReasoningRecords(missionId, run.runId);
      expect(records.some((r) => r.kind === "hypothesis" && r.domainLabel === "client-side-dom-sink" && r.evidenceState.state === "supported")).toBe(true);
      expect(records.some((r) => r.kind === "assessment-revision")).toBe(true);
      expect(records.some((r) => r.kind === "reasoning-result" && r.status === "computed")).toBe(true);

      const critique = critiqueFieldWebFindings({
        evidence: [ev],
        report: {
          summary: "Found DOM XSS",
          findings: [{ title: "DOM XSS via innerHTML", severity: "high", evidence: "/portal" }],
          next: [],
        },
        now,
      });
      expect(critique.verdict).toBe("needs-poc-verification");
      expect(critique.unverifiedReportClaims.length).toBe(1);
      expect(critique.untestedAttackSurface.length).toBeGreaterThanOrEqual(1);
      expect(critique.brierCalibrationProxy).toBe(1);
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("OdysseyMcpServer and OperationalMcpClient complete real stdio JSON-RPC tools/list and tools/call", async () => {
    // 1. Direct in-process server verification
    const server = new OdysseyMcpServer();
    const listResp = server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect((listResp?.["result"] as { tools: unknown[] }).tools).toHaveLength(ODYSSEY_MCP_TOOLS.length);

    // 2. Real stdio subprocess round-trip through OperationalMcpClient -> `bun run src/cli/index.ts mcp-server`
    const client = new OperationalMcpClient();
    const stdioConfig = {
      id: "odyssey-local-mcp",
      transport: "stdio" as const,
      command: process.argv[0]!,
      args: ["run", "src/cli/index.ts", "mcp-server"],
      timeoutMs: 15_000,
    };

    const listed = await client.listTools(stdioConfig, { missionId: "m-mcp-test" });
    expect(listed.ok).toBe(true);
    expect(listed.server?.name).toBe("odyssey-mcp");
    expect(listed.tools.some((t) => t.name === "odyssey_scan_zero_day_source")).toBe(true);
    expect(listed.tools.some((t) => t.name === "odyssey_smart_pipe")).toBe(true);
    expect(listed.tools.some((t) => t.name === "odyssey_sal_critique")).toBe(true);

    const called = await client.callTool(
      stdioConfig,
      "odyssey_scan_zero_day_source",
      {
        files: [{ path: "app.js", content: "const x = req.query.cmd; execSync(`sh -c ${x}`);" }],
      },
      { missionId: "m-mcp-test" },
    );
    expect(called.ok).toBe(true);
    expect(called.isError).toBe(false);
    const body = JSON.parse(called.text);
    expect(body.candidates.length).toBe(1);
    expect(body.candidates[0].cwe).toBe("CWE-78");
  });

  test("code-review regressions: custom endpoint hygiene/delete, smartPipe maxChars, safe yaml.load, PHP/C/Rust scanner, version prerelease & OOM guard", async () => {
    // 1. Custom endpoint rejects query secrets & non-loopback http://, and allows deleting custom local endpoints.
    const dir = mkdtempSync(join(tmpdir(), "odyssey-review-reg-"));
    try {
      const desk = new ConnectionDesk({ file: join(dir, "conn.sqlite"), locked: false, env: {}, hosts: [] });
      await expect(desk.change({
        action: "addCustom", revision: desk.state().revision, name: "Leaky", protocol: "openai-compatible",
        baseUrl: "https://api.example.com/v1?api_key=sk-secret", model: "m", requireKey: false,
      })).rejects.toThrow(/query|fragment/i);
      await expect(desk.change({
        action: "addCustom", revision: desk.state().revision, name: "Metadata", protocol: "openai-compatible",
        baseUrl: "http://169.254.169.254/latest/meta-data", model: "m", requireKey: false,
      })).rejects.toThrow(/https|loopback/i);
      const added = await desk.change({
        action: "addCustom", revision: desk.state().revision, name: "Deletable Local", protocol: "openai-compatible",
        baseUrl: "http://127.0.0.1:8099/v1", model: "qwen", requireKey: false,
      });
      const entry = added.connections.find((c) => c.name === "Deletable Local")!;
      expect(entry).toBeDefined();
      const afterDelete = await desk.change({ action: "delete", revision: added.revision, id: entry.id });
      expect(afterDelete.connections.some((c) => c.id === entry.id)).toBe(false);
      desk.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // 2. AE-35 smartPipeOutput strictly obeys small maxChars and filters standard ffuf 404 lines.
    const smallCap = smartPipeOutput("a".repeat(2000), { maxChars: 128, minBytesToFilter: 4096 });
    expect(smallCap.text.length).toBeLessThanOrEqual(128);
    const ffuf404 = smartPipeOutput(
      ["miss1 [Status: 404, Size: 10]", "miss2 [Status: 404, Size: 10]", "admin [Status: 200, Size: 99]"].join("\n"),
      { command: "ffuf -u http://t/FUZZ", minBytesToFilter: 0 },
    );
    expect(ffuf404.text).toContain("admin");
    expect(ffuf404.text).not.toContain("miss1");

    // 3. 0-day scanner: PHP $_GET taint works, safe yaml.SafeLoader is NOT flagged, C/Rust rules fire.
    const scan = scanSourcesForZeroDays([
      { path: "index.php", content: `<?php\n$id = $_GET["id"];\nsystem("ping " . $id);\n` },
      { path: "safe.py", content: `import yaml\ndata = yaml.load(raw, Loader=yaml.SafeLoader)\n` },
      { path: "native.c", content: `void f(char *s) { system(s); strcpy(buf, s); }\n` },
      { path: "run.rs", content: `fn f() { Command::new("sh").arg("-c"); unsafe { ptr(); } }\n` },
    ]);
    expect(scan.candidates.some((c) => c.file === "index.php" && c.confidenceHint === "elevated")).toBe(true);
    expect(scan.candidates.some((c) => c.file === "safe.py")).toBe(false);
    expect(scan.candidates.some((c) => c.file === "native.c")).toBe(true);
    expect(scan.candidates.some((c) => c.file === "run.rs")).toBe(true);

    // 4. Real-world version parser handles Debian ~ backports and prerelease ordering.
    const tilde = parseRealWorldVersion("2.4.52-1~deb11u1")!;
    expect(tilde).not.toBeNull();
    expect(tilde.ambiguousBackport).toBe(true);
    expect(compareRealWorldVersions(parseRealWorldVersion("1.2.3-rc1")!, parseRealWorldVersion("1.2.3")!)).toBe(-1);
    expect(compareRealWorldVersions(parseRealWorldVersion("1.2.3.4")!, parseRealWorldVersion("1.2.3.5")!)).toBe(-1);

    // 5. OdysseyMcpServer clamps huge verifiedPocCount (no OOM) and honors notifications without error reply.
    const server = new OdysseyMcpServer();
    expect(server.handleMessage({ jsonrpc: "2.0", method: "notifications/progress", params: {} })).toBeNull();
    const oomSafe = server.handleMessage({
      jsonrpc: "2.0", id: 9, method: "tools/call",
      params: { name: "odyssey_sal_critique", arguments: { findings: [], verifiedPocCount: 1e9, observedUrls: ["https://t/"] } },
    });
    const res = (oomSafe?.["result"] as { structuredContent: { verifiedExecutionsCount: number; observationsCount: number } });
    expect(res.structuredContent.verifiedExecutionsCount).toBe(100);
    expect(res.structuredContent.observationsCount).toBe(1);
  });
});
