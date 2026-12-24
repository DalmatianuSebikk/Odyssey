import { describe, expect, test } from "bun:test";
import { BUILTIN_PROVIDER_PROFILES, buildOpenAiChatBody, parseOpenAiChatStream } from "../../src/hal/index.ts";
import { resolveReportCall } from "../../src/hal/provider/report-tools.ts";
import { buildAssessmentMenuMessages, parseAssessmentMenuResponse } from "../../src/hal/provider/assessment-menu.ts";
import { localLoopbackProfile, operationalProviderProfile, OperationalTools } from "../../src/mcp/operational-tools.ts";
import { fieldMenu, fieldWebOffers } from "../../src/harness/field-web-workflow.ts";
import { fieldScopeEntries, FIELD_WEB_JSON_PROBES } from "../../src/contracts/field-web.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { parseEgressAudit } from "../../src/execution/egress-proxy.ts";
import { EngagementWorkspace } from "../../src/execution/workspace.ts";
import { projectFieldWebReport, FIELD_WEB_REPORT_LIMITATIONS } from "../../src/views/field-web-report.ts";
import { MonolithStore } from "../../src/monolith/store.ts";
import { FIELD_NOW, FIELD_UNTIL, fieldAcquisition, setupFieldEngagement } from "../helpers/field-engagement.ts";
import type { HalDomainReasoningRequest } from "../../src/hal/types.ts";

describe("HAL multi-model, Qwen and tool-call fixes", () => {
  test("resolveReportCall handles >64 KiB responses, colon/dot tool IDs, and stop finish_reason with tool_calls", async () => {
    const seen: Array<{ name: string; args: unknown }> = [];
    const bigCommand = "echo " + "a".repeat(70000);
    const raw = JSON.stringify({
      choices: [{
        index: 0,
        finish_reason: "stop",
        message: {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: "functions.odyssey_command:0",
            type: "function",
            function: { name: "odyssey_command", arguments: JSON.stringify({ command: bigCommand }) },
          }],
        },
      }],
    });
    expect(raw.length).toBeGreaterThan(65536);
    const continuation = await resolveReportCall(raw, false, {
      definitions: [{ name: "odyssey_command", description: "run", inputSchema: { type: "object" } }],
      operational: true,
      maxArgumentBytes: 262144,
      remainingToolSteps: () => 4,
      call: async (name, args) => {
        seen.push({ name, args });
        return { result: { status: "succeeded", stdout: "ok" }, current: () => true };
      },
    });
    expect(seen).toEqual([{ name: "odyssey_command", args: { command: bigCommand } }]);
    expect(continuation.messages).toHaveLength(2);
  });

  test("buildOpenAiChatBody uses max_completion_tokens for OpenAI reasoning models and parseOpenAiChatStream allows trailing usage chunk", async () => {
    const body = JSON.parse(buildOpenAiChatBody({
      profile: { ...BUILTIN_PROVIDER_PROFILES.openai!, model: "gpt-5-mini" },
      messages: [{ role: "operator", content: "hi" }],
      stream: false,
      outputReservation: 1024,
    }));
    expect(body.max_completion_tokens).toBe(1024);
    expect(body.max_tokens).toBeUndefined();

    const sse = [
      'data: {"id":"cmpl-1","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":null}]}\n\n',
      'data: {"id":"cmpl-1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: {"id":"cmpl-1","choices":[{"index":0,"delta":{},"finish_reason":null}],"usage":{"prompt_tokens":10,"completion_tokens":2}}\n\n',
      "data: [DONE]\n\n",
    ].join("");
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode(sse)); controller.close(); },
    });
    const parsed = await parseOpenAiChatStream({ stream, responseHeaders: {}, onDelta: () => {} });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.parsed.text).toBe("ok");
      expect(parsed.parsed.providerUsage?.input).toBe(10);
      expect(parsed.parsed.providerUsage?.output).toBe(2);
    }
  });

  test("local loopback presets (LM Studio, MLX) are admitted by operationalProviderProfile and odyssey_python accepts omitted data", () => {
    expect(localLoopbackProfile(BUILTIN_PROVIDER_PROFILES["local-lmstudio"]!)).toBe(true);
    expect(localLoopbackProfile(BUILTIN_PROVIDER_PROFILES["local-mlx"]!)).toBe(true);
    expect(operationalProviderProfile(BUILTIN_PROVIDER_PROFILES["local-lmstudio"]!)).toBe(true);
    expect(operationalProviderProfile(BUILTIN_PROVIDER_PROFILES["local-mlx"]!)).toBe(true);
    expect(operationalProviderProfile(BUILTIN_PROVIDER_PROFILES.openrouter!)).toBe(true);
    expect(operationalProviderProfile(BUILTIN_PROVIDER_PROFILES["google-gemini"]!)).toBe(true);
    expect(operationalProviderProfile({ ...BUILTIN_PROVIDER_PROFILES["local-mlx"]!, model: "qwen:cloud" })).toBe(false);

    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const worker = { qualification: { schemaVersion: "python-worker-v1" as const, imageId: sha256Digest("img"), runtimeDigest: sha256Digest("rt"), environmentDigest: sha256Digest("env"), qualifiedAt: "2026-12-24T00:00:00.000Z", pythonVersion: "3.12.0", checks: { noNetwork: true } }, execute: async () => { throw new Error("unused"); } };
      const ops = new OperationalTools(store, { worker, online: false });
      const validated = ops.validate("odyssey_python", { source: "print(1)", entrypoint: "script" });
      expect(validated.data).toBe("{}");
      expect(validated.entrypoint).toBe("script");
    } finally { store.close(); }
  });

  test("field survey menu strips <think> blocks and fenced JSON, and does not say standard library only when worker tools exist", () => {
    const scope = { origins: ["https://target.example"], excludePaths: [], respectRobots: false, allowPrivateAddresses: false, depth: "full" as const };
    const entry = fieldScopeEntries(scope)[0]!;
    const request: HalDomainReasoningRequest = {
      mode: "domain-reasoning",
      missionId: "m1",
      runId: "r1",
      domainId: "field-web",
      domainRevision: "1",
      dcsVersion: "1",
      questionId: "q1",
      trustedFraming: { objective: "Survey", domainId: "field-web", domainRevision: "1", dcsVersion: "1", questionId: "q1", questionDescription: "Survey", nonGoals: [], allowedLabels: null, requiredEvidenceRoles: ["response"], rulesSummary: [], dataBoundaryNotice: "notice" },
      untrustedEvidence: [],
      omissions: [],
      allowedCapabilities: ["script.create", "web.inspect"],
      assessmentStep: {
        step: 1,
        phaseId: "surface",
        state: JSON.stringify({
          mode: "field-web",
          scope,
          scopeEntries: [entry],
          offers: [{ id: "offer-0", reason: "Origin root", robots: "allowed" }],
          fetched: [],
          previousSteps: [],
          raisedReviews: [],
          attemptedSources: [],
          python: { workerEnvironmentDigest: sha256Digest("w"), evidence: [], scripts: [], feedback: null, network: true, tools: ["curl 8.14: HTTP requests"], attemptedSources: [] },
        }),
        menu: {
          choices: [
            { id: "create", capabilityId: "script.create", parameters: { scriptId: "response-analysis", revision: 1, previousDigest: null, inputs: [] } },
            { id: "offer-0", capabilityId: "web.inspect", parameters: { fixtureId: entry.fixtureId, contentHash: entry.contentHash, path: "/", method: "GET" } },
          ],
          completionVerified: false,
          reviewOffered: false,
        },
      },
    };
    const messages = buildAssessmentMenuMessages(request);
    expect(messages[0]!.content).not.toContain("standard library only");
    expect(messages[0]!.content).toContain("WORKER TOOLS");

    const parsed = parseAssessmentMenuResponse('<think>Let me inspect the root first.</think>\nHere is the action:\n```json\n{"choice":"offer-0","source":"","reason":"Inspect root"}\n```', request);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.output.capabilityProposals[0]?.capabilityId).toBe("web.inspect");
  });
});

describe("field survey, MONOLITH, proxy and report fixes", () => {
  test("fieldWebOffers includes JSON probes at default depth full and in-scope redirect targets; repair refreshes inputs", () => {
    const scope = { origins: ["https://target.example"], excludePaths: [], respectRobots: false, allowPrivateAddresses: false, depth: "full" as const };
    const entries = fieldScopeEntries(scope);
    const acq = fieldAcquisition({
      scopeId: entries[0]!.fixtureId, operation: "web.inspect", status: 302,
      redirectTarget: "https://target.example/dashboard", redirectInScope: true,
    });
    const offers = fieldWebOffers({
      scope, entries,
      phase: { phaseId: "surface", objective: "Survey", capabilities: ["web.inspect", "web.fetch"], fixtureIds: [entries[0]!.fixtureId], maxActions: 10 },
      receipts: [], acquisitions: [acq],
    });
    expect(offers.some(o => o.parameters.path === "/dashboard")).toBe(true);
    for (const jsonPath of FIELD_WEB_JSON_PROBES) {
      expect(offers.some(o => o.parameters.path === jsonPath && o.parameters.method === "POST")).toBe(true);
    }

    const menu = fieldMenu({
      runId: "r1", offers: [], verified: false,
      python: {
        workerEnvironmentDigest: sha256Digest("w"),
        evidence: [
          { evidenceId: "ev-1", contentHash: sha256Digest("a"), path: "/", method: "GET", status: 200 },
          { evidenceId: "ev-2", contentHash: sha256Digest("b"), path: "/api", method: "GET", status: 200 },
        ],
        scripts: [{
          scriptId: "response-analysis", revision: 1, digest: sha256Digest("s1"), source: "print(1)",
          inputs: [{ evidenceId: "ev-1", runId: "r1", contentHash: sha256Digest("a") }], runs: 1,
        }],
        feedback: null, attemptedSources: [sha256Digest("s1")],
      },
    });
    const repair = menu.choices.find(c => c.id === "repair-1");
    expect((repair?.parameters.inputs as unknown[])?.length).toBe(2);
  });

  test("MONOLITH allows >3 script revisions in field-web and renewLease extends an active lease", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const setup = setupFieldEngagement(store, { depth: "full", python: sha256Digest("worker-env") });
      store.engagements.approvePlan("m", "e", setup.plan.digest, "operator", FIELD_NOW, FIELD_UNTIL);
      const lease = store.engagements.acquireLease("m", "e", "r", setup.plan.digest, "tok-1", FIELD_NOW, 60000);
      expect(lease.token).toBe("tok-1");
      const later = new Date(Date.parse(FIELD_NOW) + 30000).toISOString();
      expect(store.engagements.renewLease("m", "r", "tok-1", later, 180000)).toBe(true);
      expect(store.engagements.renewLease("m", "r", "wrong-tok", later, 180000)).toBe(false);
      expect(store.engagements.hasActiveLease("m", "r", new Date(Date.parse(FIELD_NOW) + 120000).toISOString())).toBe(true);

      const workspace = new EngagementWorkspace(store, setup.supervisor);
      let prev: ReturnType<typeof sha256Digest> | null = null;
      for (let rev = 1; rev <= 4; rev++) {
        const saved = workspace.save({
          missionId: "m", engagementId: "e", runId: "r", phaseId: "surface",
          engagementDigest: setup.engagement.digest, planDigest: setup.plan.digest,
          scriptId: "response-analysis", revision: rev, previousDigest: prev,
          purpose: `Revision ${rev}`, source: `print(${rev})\n`, inputs: [],
          authorRole: "hal", authorId: "hal-a", recordedAt: FIELD_NOW,
        }, { role: "hal", id: "hal-a" }, FIELD_NOW, "tok-1");
        prev = saved.digest;
      }
      expect(store.engagements.listScriptRevisions("m", "e", "response-analysis")).toHaveLength(4);
    } finally { store.close(); }
  });

  test("parseEgressAudit preserves timestamps up to 700s and field report reflects active/full depth", () => {
    const parsed = parseEgressAudit(JSON.stringify({ kind: "http", method: "GET", origin: "http://target:80", path: "/", status: 200, requestBytes: 0, responseBytes: 5, at: 615.25 }));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.at).toBe(615.25);

    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const setup = setupFieldEngagement(store, { depth: "full" });
      const report = projectFieldWebReport({
        engagement: setup.engagement, plan: setup.plan, run: { runId: "r", state: "completed" },
        actions: [], evidence: [], concerns: [], steps: [],
      });
      expect(report.limitations).not.toEqual(FIELD_WEB_REPORT_LIMITATIONS);
      expect(report.limitations[1]).toContain("full depth");
    } finally { store.close(); }
  });
});
