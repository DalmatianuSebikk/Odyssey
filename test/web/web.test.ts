import { createAdapterSalCritic } from "../../src/sal/index.ts";
import { generateKeyPairSync, sign } from "node:crypto";
import { canonicalJson } from "../../src/contracts/index.ts";
import type { TrustKey } from "../../src/extensions/defensive.ts";
import { Buffer } from "node:buffer";
/**
 * M3 web workspace: the pure request handler (no network, no Bun.serve).
 * Covers the browser-request trust boundary, the mission/graph/run/evidence
 * routes, settings hygiene and static-asset safety. Offline; mock HAL only.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { ChandraSupervisor, M0_DEFAULT_LIMITS, createDefaultM0Policy } from "../../src/chandra/index.ts";
import type { MissionId, PlannedArtifactRef } from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry, createReasoningRegistry } from "../../src/discovery/index.ts";
import { readEvaluationDatasetFile, runEvaluation, writeEvaluationRun } from "../../src/evaluation/index.ts";
import { buildPolicyAndRuntime, runCli } from "../../src/cli/main.ts";
import { createExtensionCatalogue } from "../../src/extensions/index.ts";
import { createFixtureMcpFetch } from "../../src/mcp/index.ts";
import { ODYSSEY_VERSION } from "../../src/extensions/verify.ts";
import { OdysseyHarness, createDefaultMockHalAdapter, createDefaultMockHalRuntime } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import {
  SESSION_HEADER,
  createWebHandler,
  loopbackHosts,
  resolveFixtureDirectory,
  tokensMatch,
  type WebDeps,
  type WebRequest,
  type WebResponse,
} from "../../src/web/api.ts";

const TOKEN = "test-session-token-0123456789abcdef";
const PORT = 4317;
const FIXTURES = resolve("fixtures");

interface TestContext {
  readonly deps: WebDeps;
  readonly handle: (request: WebRequest) => Promise<WebResponse>;
  readonly store: MonolithStore;
  readonly saved: unknown[];
}

function buildContext(
  options: { packageTrust?: TrustKey[]; persistSettings?: boolean; activeWindowTokens?: number | null } = {},
): TestContext {
  const store = new MonolithStore({ dbPath: ":memory:", packageTrust: options.packageTrust ?? [] });
  const registry = createDefaultDomainRegistry();
  const saved: unknown[] = [];
  let stored: { limits: null; defaultSal: boolean } = { limits: null, defaultSal: false };
  const deps: WebDeps = {
    store,
    registry,
    allowedFixtureRoots: [FIXTURES],
    sessionToken: TOKEN,
    port: PORT,
    settingsStore: {
      load: () => (options.persistSettings === true ? stored : { limits: null, defaultSal: false }),
      save: (settings) => {
        saved.push(settings);
        if (options.persistSettings === true) stored = settings as typeof stored;
      },
    },
    staticFiles: {
      "/": { body: "<!doctype html><title>odyssey</title>", contentType: "text/html" },
      "/app.js": { body: "/* app */", contentType: "text/javascript" },
      "/styles.css": { body: "/* css */", contentType: "text/css" },
    },
    openMission: (missionId, options_) => {
      const base = createDefaultM0Policy({ missionId: missionId as MissionId, allowedFixtureRoots: [FIXTURES] });
      const supervisor = new ChandraSupervisor(options_.limits === null ? base : { ...base, limits: options_.limits });
      const harness = new OdysseyHarness({ store, supervisor, registry, halRuntime: createDefaultMockHalRuntime(registry) });
      return {
        harness,
        halModel: "odyssey-mock-deterministic-v1",
        halIsMock: true,
        salAvailable: false,
        halContextWindowTokens: options.activeWindowTokens ?? null,
        providerLimits:{hal:null,sal:24000},
      };
    },
    planFixtureDir: (directory) => {
      // The handler only forwards directories it has already resolved inside an allowed root.
      const dir = directory;
      if (dir.startsWith(FIXTURES + "/") === false) return { ok: false, error: "not allowed" };
      const kinds = registry.listCapabilities().flatMap((capability) => capability.declaration.supportedArtifactKinds);
      let names: string[];
      try {
        names = readdirSync(dir).sort();
      } catch {
        return { ok: false, error: "unreadable" };
      }
      const artifacts: PlannedArtifactRef[] = names.map((name) => {
        const stem = basename(name).replace(/\.[^.]+$/, "");
        return {
          sourceId: name,
          sourcePath: join(dir, name),
          artifactKind: kinds.includes(stem) ? stem : "artifact",
          mediaType: "application/json",
        };
      });
      return artifacts.length === 0 ? { ok: false, error: "empty" } : { ok: true, artifacts };
    },
  };
  return { deps, handle: createWebHandler(deps), store, saved };
}

function request(partial: Partial<WebRequest> & { path: string }): WebRequest {
  const defaults = { host: `127.0.0.1:${PORT}`, [SESSION_HEADER]: TOKEN, "content-type": "application/json" };
  const { headers: extra, ...rest } = partial;
  return {
    method: "GET",
    query: {},
    body: null,
    ...rest,
    headers: extra === undefined ? defaults : { ...defaults, ...extra },
  };
}

/** HTTP header names are case-insensitive. */
function header(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

async function call(ctx: TestContext, partial: Partial<WebRequest> & { path: string }): Promise<{ status: number; payload: any; headers: Record<string, string> }> {
  const response = await ctx.handle(request(partial));
  return { status: response.status, payload: JSON.parse(response.body), headers: response.headers };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Partial<WebRequest> & { path: string } {
  return { method: "POST", path, body: JSON.stringify(body), headers };
}

describe("web request trust boundary", () => {
  test("API calls need the per-process session token and a loopback Host", async () => {
    const ctx = buildContext();
    const missing = await call(ctx, { path: "/api/state", headers: { [SESSION_HEADER]: "" } });
    expect(missing.status).toBe(403);
    expect(missing.payload.code).toBe("session-token-required");

    const wrongHost = await call(ctx, { path: "/api/state", headers: { host: "evil.example:4317" } });
    expect(wrongHost.payload.code).toBe("host-not-loopback");

    const ok = await call(ctx, { path: "/api/state" });
    expect(ok.status).toBe(200);
    expect(ok.payload.ok).toBe(true);
    expect(header(ok.headers, "cache-control")).toBe("no-store");
    expect(header(ok.headers, "content-security-policy")).toContain("default-src 'self'");
    expect(header(ok.headers, "x-content-type-options")).toBe("nosniff");
  });

  test("mutations must be same-origin JSON", async () => {
    const ctx = buildContext();
    const crossOrigin = await call(ctx, post("/api/chat", { missionId: "general", message: "hi" }, { origin: "http://evil.example" }));
    expect(crossOrigin.payload.code).toBe("cross-origin-denied");

    const notJson = await call(ctx, post("/api/chat", { missionId: "general", message: "hi" }, { "content-type": "text/plain" }));
    expect(["json-required", "invalid-json"]).toContain(notJson.payload.code);

    const localhost = await call(ctx, { path: "/api/state", headers: { host: `localhost:${PORT}` } });
    expect(localhost.status).toBe(200);
    expect(loopbackHosts(PORT)).toEqual([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
    expect(tokensMatch("a".repeat(TOKEN.length), TOKEN)).toBe(false);
    expect(tokensMatch(TOKEN, TOKEN)).toBe(true);
  });

  test("fixture folders must stay inside an allowed root", () => {
    expect(resolveFixtureDirectory("m0-cve/case-01-affected", [FIXTURES])).toBe(resolve("fixtures/m0-cve/case-01-affected"));
    expect(resolveFixtureDirectory("../src/cli", [FIXTURES])).toBeNull();
    expect(resolveFixtureDirectory("/etc", [FIXTURES])).toBeNull();
  });
});

describe("web workspace routes", () => {
  test("CLI and workstation deliver the same requested pack, skill, MCP reads and mean with SAL off", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-surfaces-"));
    const dbPath = join(dir, "cli.sqlite");
    const ctx = buildContext();
    const mcp = "mcp-server.odyssey-informational-fixture", pack = "knowledge-pack.odyssey-native";
    const skill = "skill.owasp-security-terminology", missionId = "surface-check";
    const calculation = { algorithmId: "odyssey.stats.mean", version: null, input: [11, 22, 36] };
    const fixtureDir = "m2-phishing/case-02-benign-login", domainId = "phishing-website-analysis";
    const fixture = createFixtureMcpFetch();
    const install = (store: MonolithStore) => {
      const catalogue = createExtensionCatalogue({ store });
      for (const id of [pack, skill, mcp]) {
        expect(catalogue.install(id).ok).toBe(true);
        expect(catalogue.enable(id).ok).toBe(true);
      }
    };
    const inspect = (store: MonolithStore) => {
      const run = store.listRuns(missionId)[0]!;
      const snapshot = store.listContextSnapshots(missionId, run.runId).at(-1)!;
      const ids = snapshot.knowledgeSelection!.included.map(x => x.extensionId).sort();
      expect(ids).toEqual([pack, pack, skill, mcp, mcp].sort());
      const mean = snapshot.reasoningSelection!.included.find(x => x.algorithmId === calculation.algorithmId);
      expect(store.listReasoningRecords(missionId, run.runId).some(r => r.kind === "reasoning-result" &&
        r.resultId === mean?.resultId && r.measurement?.value === 23 && r.status === "computed")).toBe(true);
      expect(store.getSalReview(missionId, run.runId)).toBeNull();
      return snapshot.knowledgeSelection!.included.map(x => x.referenceId).sort();
    };
    try {
      const db = new MonolithStore({ dbPath });
      try { install(db); } finally { db.close(); }
      const result = await runCli(["run", "--db", dbPath, "--mission", missionId, "--domain", domainId,
        "--fixture-dir", "fixtures/" + fixtureDir, "--knowledge", "--mcp", mcp, "--calculate", JSON.stringify(calculation),
        "--context-profile", "balanced"], { stdout() {}, stderr() {}, writeRaw() {} }, { mcpFetchImpl: fixture.fetchImpl });
      expect(result.exitCode).toBe(0);
      expect(fixture.state.methods.filter(m => m === "resources/read")).toHaveLength(2);
      install(ctx.store);
      const handle = createWebHandler({ ...ctx.deps, openMission(id, options) {
        expect(options.sal).toBe(false);
        const runtime = buildPolicyAndRuntime({ missionId: id, store: ctx.store, allowedFixtureRoots: [FIXTURES],
          selection: { mode: "mock", configPath: null, config: null }, deps: { mcpFetchImpl: fixture.fetchImpl },
          sal: options.sal, knowledge: options.knowledge === true, informationalMcp: options.informationalMcp ?? null });
        const harness = new OdysseyHarness({ ...runtime, store: ctx.store, registry: ctx.deps.registry,
          contextConfiguration: { hal: { profile: "balanced" } } });
        return { harness, halModel: null, halIsMock: true, salAvailable: false };
      } });
      const response = await call({ ...ctx, handle }, post("/api/runs", { missionId, domainId, fixtureDir,
        knowledge: true, informationalMcp: mcp, calculations: [calculation], sal: false }));
      expect(response.status).toBe(200);
      expect(fixture.state.methods.filter(m => m === "resources/read")).toHaveLength(4);
      expect(fixture.state.methods.some(m => m.startsWith("tools/"))).toBe(false);
      const cli = new MonolithStore({ dbPath });
      try { expect(inspect(cli)).toEqual(inspect(ctx.store)); } finally { cli.close(); }
    } finally { ctx.store.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  test("run options expose every versioned operation and both batches persist through the shared engine", async () => {
    const ctx = buildContext();
    try {
      const options = await call(ctx, { path: "/api/run-options" });
      expect(options.status).toBe(200);
      expect(options.payload.primitives).toHaveLength(14);
      expect(options.payload.statistics).toHaveLength(13);
      expect(options.payload.servers).toEqual([]);
      const base = { domainId: "phishing-website-analysis", fixtureDir: "m2-phishing/case-02-benign-login" };
      for (const kind of ["primitives", "statistics"]) {
        const calculations = options.payload[kind].map((item: { algorithmId: string; version: string; example: unknown }) => ({
          algorithmId: item.algorithmId, version: item.version, input: item.example,
          ...(kind === "statistics" ? { parameterSource: { kind: "operator-supplied", source: "Synthetic catalogue example" } } : {}),
        }));
        const run = await call(ctx, post("/api/runs", { ...base, missionId: kind, calculations }));
        expect(run.status).toBe(200);
        const records = ctx.store.listReasoningRecords(kind, run.payload.runId);
        for (const request of calculations) {
          expect(records.some((r) => r.kind === "reasoning-result" && r.status === "computed" &&
            r.algorithm.algorithmId === request.algorithmId && r.algorithm.version === request.version)).toBe(true);
        }
      }
      for (const invalid of [
        { calculations: [{ algorithmId: "odyssey.probability.to-odds", input: { probability: 0.3 } }] },
        { calculations: [{ algorithmId: "odyssey.stats.mean", version: "9.0.0", input: [1,2] }] },
        { calculations: Array(17).fill({ algorithmId: "odyssey.stats.mean", input: [1] }) },
        { informationalMcp: "mcp-server.unknown" },
      ]) {
        const run = await call(ctx, post("/api/runs", { ...base, missionId: "invalid-options", ...invalid }));
        expect(run.status).toBe(400);
        const resume = await call(ctx, post("/api/runs/invalid-options/old-run/resume", invalid));
        expect(resume.status).toBe(400);
        expect(ctx.store.getMission("invalid-options")).toBeNull();
      }
    } finally { ctx.store.close(); }
  });

  test("a run started from the workspace produces a readable answer, graph and original evidence", async () => {
    const ctx = buildContext();
    const run = await call(ctx, post("/api/runs", { missionId: "mission-web", domainId: "cve-research-applicability", questionId: "applicability", fixtureDir: "m0-cve/case-01-affected" }));
    expect(run.status).toBe(200);
    expect(run.payload.state).toBe("completed");
    expect(run.payload.summary.answer.label).toBe("affected");
    expect(run.payload.text).toContain("AFFECTED");
    expect(run.payload.text).toContain("Synthetic mock");

    const mission = await call(ctx, { path: "/api/missions/mission-web" });
    expect(mission.payload.runs).toHaveLength(1);
    const types = mission.payload.graph.nodes.map((node: { type: string }) => node.type);
    expect(types).toContain("claim");
    expect(types).toContain("artifact");

    const detail = await call(ctx, { path: `/api/runs/mission-web/${run.payload.runId}` });
    expect(detail.payload.evidence).toHaveLength(4);
    expect(detail.payload.text.includes("sha256:")).toBe(false);

    const inventory = detail.payload.evidence.find((record: { sourceId: string }) => record.sourceId === "inventory.json");
    const original = await call(ctx, { path: `/api/evidence/mission-web/${inventory.evidenceId}` });
    expect(original.payload.evidence.rawContent).toBe(readFileSync(resolve("fixtures/m0-cve/case-01-affected/inventory.json"), "utf8"));

    const state = await call(ctx, { path: "/api/state" });
    expect(state.payload.hal.mode).toBe("mock");
    expect(state.payload.domains.map((domain: { id: string }) => domain.id)).toEqual([
      "cve-research-applicability",
      "phishing-website-analysis",
      "source-code-review",
    ]);
  });

  test("bad run requests are refused before anything is read", async () => {
    const ctx = buildContext();
    const outside = await call(ctx, post("/api/runs", { missionId: "mission-bad", domainId: "cve-research-applicability", fixtureDir: "../src/cli" }));
    expect(outside.status).toBe(400);
    expect(outside.payload.code).toBe("fixture-dir-not-allowed");

    const unknownDomain = await call(ctx, post("/api/runs", { missionId: "mission-bad", domainId: "web-application-security", fixtureDir: "m0-cve/case-01-affected" }));
    expect(unknownDomain.payload.code).toBe("unsupported-domain");

    const badId = await call(ctx, post("/api/runs", { missionId: "'; drop table", domainId: "cve-research-applicability", fixtureDir: "m0-cve/case-01-affected" }));
    expect(badId.status).toBe(400);

    const missing = await call(ctx, { path: "/api/runs/mission-web/run_missing" });
    expect(missing.status).toBe(404);
  });

  test("settings accept only implemented controls and never credentials", async () => {
    const ctx = buildContext();
    const secret = await call(ctx, post("/api/settings", { apiKey: "should-never-be-stored" }));
    expect(secret.status).toBe(400);
    expect(secret.payload.error).toContain("credentials");

    const inverted = await call(ctx, post("/api/settings", { limits: { softBudget: 100, hardLimit: 50, modelContextCapacity: 400 } }));
    expect(inverted.status).toBe(400);

    const saved = await call(ctx, post("/api/settings", { limits: { softBudget: 1000, hardLimit: 2000, modelContextCapacity: 4000 }, defaultSal: true }));
    expect(saved.status).toBe(200);
    expect(JSON.stringify(ctx.saved)).not.toContain("should-never-be-stored");

    // M3.2B-3: context profiles are configurable per consumer; unknown profiles and consumers are rejected.
    const badProfile = await call(ctx, post("/api/settings", { contextConfiguration: { hal: { profile: "maximum" } } }));
    expect(badProfile.status).toBe(400);
    expect(badProfile.payload.error).toContain("contextConfiguration");
    const badConsumer = await call(ctx, post("/api/settings", { contextConfiguration: { critic: { profile: "research" } } }));
    expect(badConsumer.status).toBe(400);
    const impossible = await call(ctx, post("/api/settings", {
      contextConfiguration: { hal: { profile: "balanced" } }, providerContextWindowTokens: { hal: 4096 },
    }));
    expect(impossible.status).toBe(400);
    expect(impossible.payload.error).toContain("output reservation");
    const profiled = await call(ctx, post("/api/settings", {
      contextConfiguration: { hal: { profile: "research", outputReservation: 2048 }, sal: { profile: "custom", custom: { knowledge: 6000 } } },
    }));
    expect(profiled.status).toBe(200);
    expect(profiled.payload.settings.contextConfiguration).toEqual({
      hal: { profile: "research", outputReservation: 2048 },
      sal: { profile: "custom", custom: { knowledge: 6000 } },
    });
    // An absent profile never changes budgets: a null configuration is a no-op.
    const cleared = await call(ctx, post("/api/settings", { contextConfiguration: null }));
    expect(cleared.status).toBe(200);
    expect(cleared.payload.settings).toEqual({ limits: null, defaultSal: false });

    const reset = await call(ctx, post("/api/settings/reset", {}));
    expect(reset.payload.settings).toEqual({ limits: null, defaultSal: false, contextConfiguration: null, providerContextWindowTokens: null });
  });

  test("optional generation limits round trip without turning on input profiles",async()=>{
    const ctx=buildContext({persistSettings:true});
    const config={hal:{profile:"automatic",generationLimit:9700},sal:{profile:"research",outputReservation:1250}};
    const saved=await call(ctx,post("/api/settings",{contextConfiguration:config,providerContextWindowTokens:{hal:32000}}));
    expect(saved.status).toBe(200);
    expect(saved.payload.settings.contextConfiguration).toEqual(config);
    const view=(await call(ctx,{path:"/api/context-budget"})).payload.contextBudget.consumers;
    expect(view.hal).toMatchObject({mode:"legacy",generationLimit:9700,chatLimits:{hardLimit:27904}});
    expect(view.sal).toMatchObject({generationLimit:null,outputReservation:1250,providerLimit:24000});
    for(const bad of [0,-1,"5",1.3,1e30]){
      expect((await call(ctx,post("/api/settings",{contextConfiguration:{hal:{profile:"balanced",generationLimit:bad}}}))).status).toBe(400);
    }
  });

  test("the context-budget report separates requested from effective budgets and estimated from reported consumption", async () => {
    const ctx = buildContext({ persistSettings: true });
    const empty = await call(ctx, { path: "/api/context-budget" });
    expect(empty.status).toBe(200);
    const report = empty.payload.contextBudget;
    expect(report.consumers.hal).toMatchObject({
      configured: false,
      mode: "legacy",
      profile: "legacy",
      providerWindowSource: "unknown",
      fallbackApplied: false,
    });
    expect(report.consumers.hal.limits).toEqual({ softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 });
    expect(report.consumers.hal.chatLimits).toEqual({softBudget:8000,hardLimit:11904,modelContextCapacity:11904});
    expect(report.consumers.sal.chatLimits).toBeUndefined();
    expect(report.recommended).toBeNull();
    expect(report.observations).toEqual([]);

    const badWindow = await call(ctx, post("/api/settings", { providerContextWindowTokens: { hal: 0 } }));
    expect(badWindow.status).toBe(400);
    expect(badWindow.payload.error).toContain("providerContextWindowTokens");
    const badConsumer = await call(ctx, post("/api/settings", { providerContextWindowTokens: { critic: 50000 } }));
    expect(badConsumer.status).toBe(400);

    const configured = await call(ctx, post("/api/settings", {
      contextConfiguration: { hal: { profile: "research" }, sal: { profile: "deep-review" } },
      providerContextWindowTokens: { hal: 200000 },
    }));
    expect(configured.status).toBe(200);
    expect(configured.payload.settings.providerContextWindowTokens).toEqual({ hal: 200000 });

    const resolved = await call(ctx, { path: "/api/context-budget" });
    const hal = resolved.payload.contextBudget.consumers.hal;
    expect(hal).toMatchObject({
      configured: true,
      mode: "profile",
      profile: "research",
      providerContextWindowTokens: 200000,
      providerWindowSource: "workspace-setting",
      fallbackApplied: false,
    });
    expect(hal.requested).toEqual(hal.effective);
    expect(hal.limits).toEqual({ softBudget: 48000, hardLimit: 64000, modelContextCapacity: 80000 });
    const sal = resolved.payload.contextBudget.consumers.sal;
    expect(sal).toMatchObject({
      profile: "deep-review",
      providerContextWindowTokens: null,
      providerWindowSource: "unknown",
      fallbackApplied: true,
    });
    expect(sal.requested?.knowledge).toBe(48000);
    expect(sal.effective?.knowledge).toBe(16000);
    expect(sal.notes.join(" ")).toContain("not a verified limit of any model");

    // A workspace run persists a HAL snapshot: estimated units are reported, provider tokens honestly are not (mock).
    const run = await call(ctx, post("/api/runs", { missionId: "mission-budget", domainId: "cve-research-applicability", questionId: "applicability", fixtureDir: "m0-cve/case-01-affected" }));
    expect(run.status).toBe(200);
    const observed = await call(ctx, { path: "/api/context-budget", query: { mission: "mission-budget" } });
    const observations = observed.payload.contextBudget.observations;
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({ consumer: "hal", profile: "legacy", providerReported: null, usage: "synthetic-mock" });
    expect(observations[0].estimatedUnits.total).toBeGreaterThan(0);
    expect(observations[0].limitation).toContain("never added together");
  });

  test("chat persists a turn through the harness", async () => {
    const ctx = buildContext();
    const chat = await call(ctx, post("/api/chat", { missionId: "mission-web-chat", message: "hello there" }));
    expect(chat.status).toBe(200);
    expect(chat.payload.omittedMessages).toBe(0);
    const roles = chat.payload.messages.map((message: { role: string }) => message.role);
    expect(roles).toContain("operator");
    expect(roles).toContain("assistant");
    const list = await call(ctx, { path: "/api/conversations", query: { mission: "mission-web-chat" } });
    expect(list.payload.conversations).toHaveLength(1);
  });

  test("static assets are served with the security headers and contain no inline code", async () => {
    const ctx = buildContext();
    const page = await ctx.handle(request({ path: "/" }));
    expect(page.status).toBe(200);
    expect(page.body).toContain("odyssey");
    const response = await ctx.handle(request({ path: "/app.js" }));
    expect(response.status).toBe(200);
    expect(header(response.headers, "content-security-policy")).toContain("frame-ancestors 'none'");
    expect(header(response.headers, "x-content-type-options")).toBe("nosniff");

    const appJs = readFileSync(resolve("src/web/static/app.js"), "utf8");
    const html = readFileSync(resolve("src/web/static/index.html"), "utf8");
    expect(appJs.includes("innerHTML")).toBe(false);
    expect(appJs.includes("outerHTML")).toBe(false);
    expect(/\son[a-z]+="/i.test(html)).toBe(false);
    expect(/<script(?![^>]*src=)/i.test(html)).toBe(false);
    expect(/localStorage|sessionStorage/.test(appJs)).toBe(false);
  });
});

describe("evaluation workspace route (M3.2B-3)", () => {
  test("the route lists stored evaluation reports honestly and exposes nothing when none exists", async () => {
    // No database path configured: nothing to list, and the page must not invent an example.
    const bare = buildContext();
    const absent = await call(bare, { path: "/api/evaluation" });
    expect(absent.status).toBe(200);
    expect(absent.payload.ok).toBe(true);
    expect(absent.payload.evaluation.present).toBe(false);
    expect(absent.payload.evaluation.reports).toEqual([]);
    expect(absent.payload.evaluation.errors).toEqual([]);
    expect(absent.payload.evaluation.limitations.length).toBeGreaterThan(0);
    expect(header(absent.headers, "cache-control")).toBe("no-store");
    bare.store.close();

    // A database beside which no evaluation was ever run.
    const quiet = mkdtempSync(join(tmpdir(), "odyssey-evaluation-quiet-"));
    const quietCtx = buildContext();
    const quietHandle = createWebHandler({ ...quietCtx.deps, dbPath: join(quiet, "odyssey.sqlite") });
    const quietResponse = await quietHandle(request({ path: "/api/evaluation" }));
    expect(quietResponse.status).toBe(200);
    expect(JSON.parse(quietResponse.body).evaluation.present).toBe(false);
    quietCtx.store.close();
    rmSync(quiet, { recursive: true, force: true });

    // A real report written by the evaluation runner beside a mission database.
    const directory = mkdtempSync(join(tmpdir(), "odyssey-evaluation-route-"));
    try {
      const registry = createDefaultDomainRegistry();
      const store = new MonolithStore({ dbPath: ":memory:" });
      const dataset = readEvaluationDatasetFile(resolve("evaluation/datasets/odyssey-synthetic-code-review-v1.json"), { root: resolve(".") });
      const run = await runEvaluation({
        dataset,
        world: {
          store,
          registry,
          heuristicRegistry: createReasoningRegistry(registry),
          knowledgeSource: null,
          contextConfiguration: null,
          providerContextWindowTokens: {},
          legacyLimits: M0_DEFAULT_LIMITS,
          now: () => "2026-12-15T12:00:00.000Z",
          clock: () => 0,
          // Mock evaluation never simulates a reviewer.
          salCriticFor: () => null,
          runtimeFor(missionId) {
            const supervisor = new ChandraSupervisor(
              createDefaultM0Policy({ missionId: missionId as MissionId, allowedFixtureRoots: [resolve("fixtures")] }),
            );
            return { supervisor, halAdapter: createDefaultMockHalAdapter(registry) };
          },
        },
        conditions: ["a"],
        repeats: 1,
        split: "development",
        evaluationId: "eval-route-test",
        odysseyVersion: ODYSSEY_VERSION,
        knowledge: [],
      });
      store.close();
      // Reports live in `<runtime directory>/evaluation/reports`, beside (never inside) the mission database.
      writeEvaluationRun(join(directory, "evaluation"), run);
      // A damaged file is reported as an error: never hidden, never rendered as a report.
      writeFileSync(join(directory, "evaluation", "reports", "damaged.json"), "{ not json");
      expect(readdirSync(join(directory, "evaluation", "reports")).sort()).toEqual([
        "damaged.json",
        "eval-route-test.json",
        "eval-route-test.requests.json",
      ]);

      const ctx = buildContext();
      const handle = createWebHandler({ ...ctx.deps, dbPath: join(directory, "odyssey.sqlite") });
      const response = await handle(request({ path: "/api/evaluation" }));
      expect(response.status).toBe(200);
      const payload = JSON.parse(response.body);
      expect(payload.ok).toBe(true);
      expect(payload.evaluation.present).toBe(true);
      expect(payload.evaluation.reports.map((report: { evaluationId: string }) => report.evaluationId)).toEqual(["eval-route-test"]);
      const [summary] = payload.evaluation.reports;
      expect(summary.synthetic).toBe(true);
      expect(summary.datasetId).toBe("odyssey-synthetic-code-review");
      expect(summary.contextProfiles).toEqual({ hal: "legacy", sal: "legacy" });
      // Nothing was exercised beyond the baseline condition.
      expect(summary.components).toEqual({ reviewedKnowledge: false, deterministicCalculations: false, salReview: false });
      expect(summary.conditions.map((condition: { id: string }) => condition.id)).toEqual(["a"]);
      // The mock answers conversation mode with prose: recorded, never dropped.
      expect(summary.conditions[0].unparseable).toBe(13);
      expect(summary.conditions[0].answered).toBe(0);
      expect(payload.evaluation.errors).toHaveLength(1);
      expect(payload.evaluation.errors[0]).toContain("damaged.json");
      expect(payload.evaluation.errors[0]).toContain("<reports>");
      // The route summarizes; it never recomputes metrics and never leaks filesystem paths.
      expect(response.body).not.toContain(directory);
      expect(response.body).not.toContain(tmpdir());
      ctx.store.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("the evaluation route keeps the session and loopback host trust boundary", async () => {
    const ctx = buildContext();
    const anonymous = await call(ctx, { path: "/api/evaluation", headers: { [SESSION_HEADER]: "" } });
    expect(anonymous.status).toBe(403);
    expect(anonymous.payload.code).toBe("session-token-required");
    const wrongHost = await call(ctx, { path: "/api/evaluation", headers: { host: "evil.example:4317" } });
    expect(wrongHost.payload.code).toBe("host-not-loopback");
    ctx.store.close();
  });
});

test("resuming with the current workspace limits requires explicit opt-in", async () => {
  const ctx = buildContext({persistSettings: true});
  try {
    const limits = {softBudget:700, hardLimit:1800, modelContextCapacity:3500};
    await call(ctx, post("/api/settings", {limits}));
    const run = await call(ctx, post("/api/runs", {
      missionId:"resume-web", domainId:"cve-research-applicability", questionId:"applicability",
      fixtureDir:"m0-cve/case-01-affected",
    }));
    expect(run.payload.state).toBe("suspended");
    const readDesk = async () => (await call(ctx, { path: "/api/missions/resume-web/workstation" })).payload.workspace;
    const suspended = await readDesk();
    expect(suspended.runs[0].resumable).toBe(true);
    expect(suspended.runs[0].limits).toEqual(limits);
    const path = "/api/runs/resume-web/" + run.payload.runId + "/resume";
    await call(ctx, post("/api/settings/reset", {}));
    expect((await call(ctx, post(path, {}))).payload.state).toBe("suspended");
    expect((await call(ctx, post(path, {useCurrentLimits:true}))).payload.state).toBe("completed");
    const finished = await readDesk();
    expect(finished.runs[0].resumable).toBe(false);
    expect(finished.snapshotId).not.toBe(suspended.snapshotId);
  } finally {ctx.store.close();}
});

test("only explicit boolean opt-in enables the additional web review", async () => {
  const ctx = buildContext();
  const flags: boolean[][] = [];
  try {
    const handle = createWebHandler({ ...ctx.deps, openMission(id, options) {
      flags.push([options.sal, options.salPost === true]);
      return ctx.deps.openMission(id, options);
    } });
    for (const [i, salPost] of [false, "true", true].entries()) {
      const response = await call({ ...ctx, handle }, post("/api/runs", { missionId: "review-toggle-" + i,
        domainId: "phishing-website-analysis", fixtureDir: "m2-phishing/case-02-benign-login", sal: false, salPost }));
      expect(response.status).toBe(200);
    }
    expect(flags).toEqual([[false, false], [false, false], [true, true]]);
  } finally { ctx.store.close(); }
});

describe("M3.7 local workstation", () => {
  test("scopes a real pipeline report and requires a fresh explicit review even after a chat-only change", async () => {
    const ctx = buildContext();
    const path = "/api/missions/desk/workstation";
    const download = (snapshotId: string, reviewed: boolean) =>
      call(ctx, post("/api/missions/desk/export", { snapshotId, reviewed }));
    try {
      expect((await call(ctx, { path, headers: { [SESSION_HEADER]: "" } })).status).toBe(403);
      expect((await call(ctx, { path })).status).toBe(404);
      const run = await call(ctx, post("/api/runs", { missionId: "desk", domainId: "phishing-website-analysis",
        fixtureDir: "m2-phishing/case-02-benign-login", sal: false }));
      expect(run.status).toBeLessThan(300);
      const result = await call(ctx, { path });
      expect(result.status).toBe(200);
      const w = result.payload.workspace;
      expect(w.missionId).toBe("desk");
      expect(w.runs[0].answer.statement.length).toBeGreaterThan(0);
      expect(w.runs[0].contexts[0].consumer).toBe("hal");
      expect(w.runs[0].review).toBeNull();
      expect(w.resources.operations.length).toBeGreaterThan(0);
      expect(w.evidence.length).toBeGreaterThan(0);
      expect(w.timeline.some((e: any) => e.kind === "checkpoint")).toBe(true);
      expect((await download(w.snapshotId, false)).status).toBe(400);
      expect((await download(w.snapshotId, true)).payload.report).toEqual(w);
      await call(ctx, post("/api/chat", { missionId: "elsewhere", message: "other conversation" }));
      expect((await download(w.snapshotId, true)).status).toBe(200);
      expect((await call(ctx, post("/api/chat", { missionId: "desk", message: "PRIVATE-TURN" }))).status).toBe(200);
      expect((await download(w.snapshotId, true)).status).toBe(409);
      const fresh = (await call(ctx, { path })).payload.workspace;
      expect(fresh.resources.operations.length).toBeGreaterThan(w.resources.operations.length);
      expect(JSON.stringify(fresh)).not.toMatch(/PRIVATE-TURN|elsewhere|rawContent|sourcePath|telemetry|rawResponse/);
      expect((await download(fresh.snapshotId, true)).payload.report).toEqual(fresh);
      const bar = (await call(ctx, { path: "/api/missions/desk/resources" })).payload.resources;
      expect(bar.operationCount).toBe(fresh.resources.operations.length);
      expect(bar.operations).toBeUndefined();
      expect(bar.costUsd).toBeNull();
      expect(fresh.chatContexts.length).toBeGreaterThan(0);
      expect(fresh.runs[0].contexts[0].explicitOmissions).toEqual([]);
      const decision = await call(ctx, post("/api/missions/desk/decisions", {
        operatorId: "reviewer", disposition: "reject", reason: "Needs review",
        resultId: fresh.runs[0].resultId, snapshotId: fresh.missionSnapshot,
      }));
      expect(decision.status).toBe(201);
      expect((await download(fresh.snapshotId, true)).status).toBe(409);
      const revised = (await call(ctx, { path })).payload.workspace;
      expect(revised.runs[0]).toMatchObject({ answer: null, withheld: true, disposition: "reject" });
      expect(revised.timeline.some((e: any) => e.kind === "decision")).toBe(true);
      expect(JSON.stringify(revised)).not.toContain(fresh.runs[0].answer.statement);
    } finally { ctx.store.close(); }
  });
});

test("M4 mission packages reach both budgeted contexts only with consent and become unusable on revocation", async () => {
  const keys = generateKeyPairSync("ed25519");
  const missionId = "case-private";
  const domainId = "phishing-website-analysis";
  const manifest = { missionId, id: "local-guide", version: "1.0.0", domain: domainId, interfaceVersion: "1.0.0",
    signer: "review", dependencies: [], format: "json", data: '[{"id":"R1","summary":"Private-Reference"}]' };
  const envelope = JSON.stringify({ manifest, signature: sign(null, Buffer.from(canonicalJson(manifest)), keys.privateKey).toString("base64") });
  const ctx = buildContext({ packageTrust: [{ missionId, signer: "review",
    publicKey: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64") }] });
  const handle = createWebHandler({ ...ctx.deps, openMission(id, options) {
    const runtime = buildPolicyAndRuntime({ missionId: id, store: ctx.store, allowedFixtureRoots: [FIXTURES],
      selection: { mode: "mock", configPath: null, config: null }, sal: options.sal, knowledge: options.knowledge === true });
    const harness = new OdysseyHarness({ ...runtime, store: ctx.store, registry: ctx.deps.registry,
      salCritic: createAdapterSalCritic(createDefaultMockHalAdapter(ctx.deps.registry)),
      contextConfiguration: { hal: { profile: "balanced" }, sal: { profile: "balanced" } } });
    return { harness, halModel: null, halIsMock: true, salAvailable: true };
  } });
  const path = "/api/missions/" + missionId;
  const read = async () => (await call(ctx, { path: path + "/workstation" })).payload.workspace;
  const act = async (action: string, args: object, version?: string) => call({ ...ctx, handle }, post(path + "/packages",
    { action, ...args, reviewer: "private-reviewer", reason: "private-reason", snapshotId: version ?? (await read()).missionSnapshot }));
  async function run(knowledge: boolean) {
    const res = await call({ ...ctx, handle }, post("/api/runs", { missionId, domainId, knowledge,
      fixtureDir: "m2-phishing/case-02-benign-login", sal: true }));
    expect(res.status).toBe(200);
    return ctx.store.listContextSnapshots(missionId, res.payload.runId);
  }
  try {
    await call(ctx, post("/api/missions", { missionId, objective: "Private objective" }));
    const first = await read();
    expect((await act("import", { envelope })).status).toBe(201);
    const imported = await read();
    expect(imported.packages[0].active).toBe(false);
    expect(imported.packages[0].rows[0].locator).toBe("/0");
    const digest = imported.packages[0].digest;
    expect((await act("approve", { digest }, first.missionSnapshot)).status).toBe(409);
    expect((await act("approve", { digest })).status).toBe(201);
    expect((await act("pin", { digest })).status).toBe(201);
    const options = async (mission: string) => (await call(ctx, { path: "/api/run-options", query: { mission } })).payload;
    expect((await options(missionId)).packageDomains).toEqual([domainId]);
    expect((await options("another")).packageDomains).toEqual([]);
    const includes = (c: ReturnType<typeof ctx.store.listContextSnapshots>[number]) =>
      c.knowledgeSelection?.included.some(k => k.sourceRevision === digest);
    expect((await run(false)).some(includes)).toBe(false);
    const used = await run(true);
    expect(used.filter(includes).map(c => c.consumer).sort()).toEqual(["hal","sal"]);
    const preview = await read();
    expect(preview.packageHistory).toHaveLength(3);
    const download = (format: string) => call(ctx, post(path + "/export", { snapshotId: preview.snapshotId, reviewed: true, format }));
    for (const format of ["markdown","pdf"]) {
      const file = await download(format);
      expect(file.status).toBe(200);
      expect(file.payload.content).toContain("Mission review");
      expect(file.payload.content).not.toMatch(/case-private|Private|private-reviewer|private-reason|local-guide|sha256:/);
      if (format === "pdf") expect(file.payload.content.startsWith("%PDF-1.4")).toBe(true);
    }
    expect((await download("html")).status).toBe(400);
    expect((await act("revoke", { digest })).status).toBe(201);
    expect((await download("pdf")).status).toBe(409);
    expect((await options(missionId)).packageDomains).toEqual([]);
    const after = await read();
    expect(after.runs.find((r: any) => r.runId === used[0]!.runId).withheld).toBe(true);
    expect((await run(true)).some(includes)).toBe(false);
    expect(ctx.store.listAudit(missionId).filter(a => a.action === "mission.packages" && a.decision === "allow")).toHaveLength(4);
    await call(ctx, post("/api/missions", { missionId: "another" }));
    const other = (await call(ctx, { path: "/api/missions/another/workstation" })).payload.workspace;
    expect(other.packages).toEqual([]);
    expect((await call(ctx, post("/api/missions/another/packages", { action: "import", envelope,
      reviewer: "r", reason: "check", snapshotId: other.missionSnapshot }))).status).toBe(400);
  } finally { ctx.store.close(); }
});

test("M5 case archive requires scoped review, reproduces prior editions and excludes private text", async () => {
  const ctx = buildContext();
  const base = "/api/missions/desk";
  const path = base + "/cases";
  const read = async () => (await call(ctx,{path})).payload.desk;
  const change = async (action: string, extra: object = {}) => call(ctx, post(path, { action, actor: "author",
    reason: "secret note", caseId: "local", snapshotId: (await read()).snapshotId, ...extra }));
  try {
    expect((await call(ctx, { path, headers: { [SESSION_HEADER]: "" } })).status).toBe(403);
    expect((await call(ctx, { path })).status).toBe(404);
    await call(ctx, post("/api/runs", { missionId: "desk", domainId: "phishing-website-analysis",
      fixtureDir: "m2-phishing/case-02-benign-login", sal: false }));
    const first = await read();
    expect(Object.keys(first.tracks)).toHaveLength(10);
    const source = ctx.store.getMissionBriefSource("desk")!;
    const { runId, evidenceId, contentHash } = source.acquisitions[0]!;
    const data = { track: "intelligence", owner: "private-owner", scope: "private-scope", evidence: [{runId,evidenceId,contentHash}],
      resultId: source.results[0]!.resultId, uncertainty: "low", limitations: "summary",
      fields: { source: "private-source", confidence: "Uncertain", corroboration: "Unconfirmed" } };
    expect((await change("open", {data})).status).toBe(201);
    expect((await change("approve", { actor: "reviewer", disposition: "retain", reviewed: true })).status).toBe(201);
    const current = await read();
    const eventId = current.cases[0].head.eventId;
    const download = (format: string, extra: object = {}) => call(ctx, post(path + "/export",
      { snapshotId: current.snapshotId, eventId, format, reviewed: true, ...extra }));
    expect((await download("markdown",{ reviewed:false })).status).toBe(400);
    expect((await download("json")).status).toBe(400);
    const pdf = await download("pdf");
    expect(pdf.status).toBe(200);
    expect(pdf.payload.content).toContain("%PDF-1.4");
    expect(JSON.stringify(current)).not.toContain("%PDF-");
    expect(current.cases[0].head.archive.pdfDigest).toBe((await import("../../src/contracts/canonical.ts")).sha256Digest(pdf.payload.content));
    for (const format of ["pdf","markdown","stix"]) {
      const file = await download(format);
      expect(file.status).toBe(200);
      expect(file.payload.content).not.toMatch(/private-|secret note|sha256:|desk/);
    }
    await call(ctx, post("/api/missions", { missionId: "foreign" }));
    const foreign = (await call(ctx,{path:"/api/missions/foreign/cases"})).payload.desk;
    expect(foreign.cases).toHaveLength(0);
    expect((await call(ctx, post("/api/missions/foreign/cases/export", { eventId, snapshotId:foreign.snapshotId,
      format:"pdf", reviewed:true }))).status).toBe(404);
    expect((await change("handoff",{ actor:data.owner })).status).toBe(201);
    expect((await change("correct",{data})).status).toBe(201);
    expect((await download("pdf")).status).toBe(409);
    const snapshotId = (await read()).snapshotId;
    expect((await download("pdf",{ snapshotId })).status).toBe(409);
    const old = await download("pdf",{ snapshotId, historical:true });
    expect(old.payload.content).toBe(pdf.payload.content);
    const w = (await call(ctx,{path:base + "/workstation"})).payload.workspace;
    expect(w.caseSummary).toMatchObject({total:1,reopened:1,holds:1});
    expect(w.runs[0].answer).toBeNull();
    expect(JSON.stringify(w)).not.toMatch(/private-|secret note/);
    expect(ctx.store.listUsage("desk").length).toBeGreaterThan(0);
  } finally {ctx.store.close();}
});

test("M5.12 both chat routes reject implicit, foreign or general source approvals before dispatch", async () => {
  const ctx=buildContext();
  try {
    for(const route of ["/api/chat","/api/chat/stream"]) {
      for (const sources of [{}, {approved:true,missionId:"other"}, {approved:true,missionId:"general"}]) {
        const response=await call(ctx,post(route,{missionId:"general",message:"Question",sources}));
        expect(response.status).toBe(400);
      }
    }
  } finally {ctx.store.close();}
});

test("CTX workstation persists the task, rejects malformed edits and reports a stale tab",async()=>{
 const ctx=buildContext();
 const task={objective:"Check shipments",constraints:["Local only"],criteria:["Review"],completed:[]};
 try {
  for(const path of ["/api/chat","/api/chat/stream"]){
   expect((await call(ctx,post(path,{message:"Hello",reuse:"global"}))).status).toBe(400);
   expect((await call(ctx,post(path,{message:"Hello",independent:"false"}))).status).toBe(400);
   const bad=await call(ctx,post(path,{message:"Hello",taskUpdate:{through:0,task:{...task,extra:true}}}));
   expect(bad.status).toBe(400);
  }
  const input={missionId:"general",conversationId:"task-check",reuse:"verify",message:"First",taskUpdate:{through:0,task}};
  const turn=await call(ctx,post("/api/chat",input));
  expect(turn.status).toBe(200);
  expect(turn.payload.context.profile.reuse.verified).toBe(true);
  expect(turn.payload.context.task).toEqual(task);
  expect(turn.payload.context.profile.total).toBeGreaterThan(0);
  expect((await call(ctx,post("/api/chat",input))).status).toBe(409);
  const history=await call(ctx,{path:"/api/conversations/task-check",query:{mission:"general"}});
  expect(history.payload.context).toEqual(turn.payload.context);
 }finally{ctx.store.close()}
});
test("CTX incremental workstation response sends the committed pair and refreshes stale views",async()=>{
 const ctx=buildContext();
 const input={missionId:"general",conversationId:"compact-view",message:"Question"};
 try{
  await call(ctx,post("/api/chat",input));
  const next=await call(ctx,post("/api/chat",{...input,afterSequence:2}));
  expect(next.payload.incremental).toBe(true);
  expect(next.payload.messages.map((m:{sequence:number})=>m.sequence)).toEqual([3,4]);
  const stale=await call(ctx,post("/api/chat",{...input,afterSequence:2}));
  expect(stale.payload.incremental).toBe(false);
  expect(stale.payload.messages).toHaveLength(6);
 }finally{ctx.store.close()}
});

test("chat actions require exact operator scope and retain a General transcript in its destination mission",async()=>{
  const ctx=buildContext();
  const origin={origin:`http://127.0.0.1:${PORT}`};
  const source={missionId:"general",conversationId:"chat-actions-source",message:"Keep this transcript"};
  const route=`/api/conversations/${source.conversationId}`;
  const confirmed={missionId:"general",confirm:true};
  try{
    expect((await call(ctx,post("/api/missions",{missionId:"review-mission"}))).status).toBe(201);
    expect((await call(ctx,post("/api/missions",{missionId:"other-mission"}))).status).toBe(201);
    const saved=await call(ctx,post("/api/chat",source));expect(saved.status).toBe(200);
    const history=ctx.store.listConversationMessages("general",source.conversationId);
    expect(history).toHaveLength(2);expect(ctx.store.getConversationContext("general",source.conversationId)).not.toBeNull();
    expect(ctx.store.listUsage("general",{conversationId:source.conversationId}).length).toBeGreaterThan(0);
    expect((await call(ctx,post(`${route}/rename`,{...confirmed,title:"Renamed"}))).status).toBe(403);
    expect((await call(ctx,post(`${route}/rename`,{...confirmed,missionId:"other-mission",title:"Renamed"},origin))).status).toBe(404);
    expect((await call(ctx,post(`${route}/rename`,{...confirmed,title:" ",confirm:true},origin))).status).toBe(400);
    const renamed=await call(ctx,post(`${route}/rename`,{...confirmed,title:"  Local review  "},origin));
    expect(renamed.status).toBe(200);expect(renamed.payload.conversation.title).toBe("Local review");
    expect(ctx.store.listConversationMessages("general",source.conversationId)).toEqual(history);
    const copied=await call(ctx,post(`${route}/add-to-mission`,{...confirmed,destinationMissionId:"review-mission"},origin));
    expect(copied.status).toBe(201);
    const copyId=copied.payload.conversation.conversationId as string;
    expect(copyId).not.toBe(source.conversationId);
    const copiedMessages=ctx.store.listConversationMessages("review-mission",copyId);
    expect(copiedMessages.map(message=>[message.role,message.content])).toEqual(history.map(message=>[message.role,message.content]));
    expect(copiedMessages.every(message=>message.missionId==="review-mission"&&message.usageId===null)).toBe(true);
    expect(ctx.store.getConversationContext("review-mission",copyId)).toBeNull();
    expect(ctx.store.listUsage("review-mission",{conversationId:copyId})).toEqual([]);
    expect((await call(ctx,post(`/api/conversations/${copyId}/add-to-mission`,{missionId:"review-mission",confirm:true,destinationMissionId:"other-mission"},origin))).status).toBe(403);
    expect((await call(ctx,post("/api/chat",{missionId:"review-mission",conversationId:copyId,message:"Continue this chat"}))).status).toBe(200);
    expect((await call(ctx,post(`${route}/delete`,{...confirmed,confirm:false},origin))).status).toBe(400);
    expect((await call(ctx,post(`${route}/delete`,confirmed,{origin:"https://foreign.invalid"}))).status).toBe(403);
    expect((await call(ctx,post(`${route}/delete`,confirmed,origin))).status).toBe(200);
    expect(ctx.store.getConversation("general",source.conversationId)).toBeNull();
    expect(ctx.store.listConversationMessages("general",source.conversationId)).toEqual([]);
    expect(ctx.store.getConversationContext("general",source.conversationId)).toBeNull();
    expect(ctx.store.listUsage("general",{conversationId:source.conversationId})).toEqual([]);
    expect(ctx.store.getConversation("review-mission",copyId)).not.toBeNull();
    expect(ctx.store.listConversationMessages("review-mission",copyId)).toHaveLength(4);
    expect((await call(ctx,post("/api/chat",source))).status).toBe(404);
    expect(ctx.store.getConversation("general",source.conversationId)).toBeNull();
  }finally{ctx.store.close();}
});

test("command output requires local preview and explicit approval for one matching chat only",async()=>{
  const base=buildContext();
  const input={missionId:"general",text:"building...\\n".repeat(150),exitCode:2,digest:"v1",confirm:true};
  const preview="/api/caveman/preview";
  let calls=0;
  const ctx={...base,handle:createWebHandler({...base.deps,caveman:{
    status:()=>({digest:"v1"}),
    preview:async()=>{calls++;return {text:"building...",exitCode:2,omitted:149,before:450,after:3,version:"local",method:"mcp"};}
  }})};
  expect((await call(base,post(preview,input))).status).toBe(503);
  expect((await call(ctx,post(preview,{...input,command:"invalid"}))).status).toBe(400);
  expect((await call(ctx,post(preview,{...input,confirm:false}))).status).toBe(400);
  expect(calls).toBe(0);
  const a=await call(ctx,post(preview,input));
  expect(a.status).toBe(200);
  expect(calls).toBe(1);
  const chat={message:"Review the build",missionId:"general",commandPreview:a.payload.ticket,approveOutput:true};
  expect((await call(ctx,post("/api/chat",{...chat,approveOutput:false}))).status).toBe(409);
  expect((await call(ctx,post("/api/chat/stream",{...chat,missionId:"other"}))).status).toBe(409);
  expect((await call(ctx,post("/api/chat",chat))).status).toBe(200);
  expect((await call(ctx,post("/api/chat",chat))).status).toBe(409);
  expect(calls).toBe(1);
});

describe("local diagnostics",()=>{
  const send=(ctx:TestContext,action:string,data:Record<string,unknown>={})=>
    call(ctx,post("/api/diagnostics",{missionId:"general",action,...data}));
  const plan=async(ctx:TestContext,kind:string,more:Record<string,unknown>={})=>{
    const res=await send(ctx,"preview",{kind,source:"operator",compress:false,...more});
    expect(res.status).toBe(200);
    return res.payload;
  };
  const approve=(ctx:TestContext,id:string,more:Record<string,unknown>={})=>
    send(ctx,"approve",{id,confirm:true,...more});

  test("previews are inert, scoped, rejectable, single-use and closed to arbitrary input",async()=>{
    const ctx=buildContext();
    const p=await plan(ctx,"health");
    expect((await send(ctx,"list")).payload.history).toEqual([]);
    expect((await send(ctx,"preview",{kind:"unknown",source:"operator",compress:false})).status).toBe(400);
    expect((await approve(ctx,p.id,{text:"override"})).status).toBe(400);
    expect((await approve(ctx,p.id,{confirm:false})).status).toBe(400);
    expect((await approve(ctx,p.id,{missionId:"other"})).status).toBe(409);
    expect((await send(ctx,"reject",{id:p.id})).status).toBe(200);
    expect((await approve(ctx,p.id)).status).toBe(409);
    const next=await plan(ctx,"health");
    const results=await Promise.all([approve(ctx,next.id),approve(ctx,next.id)]);
    expect(results.map(x=>x.status).sort()).toEqual([200,409]);
    expect(ctx.store.listUsage("general")).toEqual([]);
    ctx.store.close();
  });
  test("real inspections, derived summary refresh, maintenance and scoped metadata only",async()=>{
    const ctx=buildContext();
    const saved=await call(ctx,post("/api/chat",{message:"private sentinel",missionId:"general"}));
    const conversationId=saved.payload.conversation.conversationId;
    const scope={conversationId};
    const before=ctx.store.listUsage("general");
    for(const kind of ["health","providers","context","cognition","usage","integrity","storage","selftest","refresh","cleanup"]){
      const p=await plan(ctx,kind,scope);
      const result=await approve(ctx,p.id,scope);
      expect(result.status).toBe(200);
      expect(result.payload.original).not.toContain("private sentinel");
      expect(result.payload.original.length).toBeGreaterThan(30);
      if(kind==="context")expect(result.payload.original).toContain("Committed turns · 1");
      if(kind==="integrity")expect(result.payload.original).toContain("Messages · 2");
      if(kind==="refresh")expect(result.payload.original).toContain("Usage summary");
    }
    const reloaded={...ctx,handle:createWebHandler(ctx.deps)};
    const list=await send(reloaded,"list",scope);
    expect(list.payload.history.length).toBe(10);
    expect(JSON.stringify(list.payload.history)).not.toContain("original");
    expect((await send(ctx,"list")).payload.history.length).toBe(0);
    const deletion=await plan(ctx,"forget",scope);
    expect(deletion.count).toBe(11); // ten receipts and the derived snapshot
    expect((await approve(ctx,deletion.id,scope)).status).toBe(200);
    expect((await send(ctx,"list",scope)).payload.history.length).toBe(0);
    expect(ctx.store.listUsage("general")).toEqual(before);
    expect(ctx.store.listConversationMessages("general",conversationId).length).toBe(2);
    ctx.store.close();
  });
  test("approved local fixture uses Caveman once, keeps warnings and supports one HAL turn only",async()=>{
    const ctx=buildContext();
    let calls=0;
    const desk={...ctx,handle:createWebHandler({...ctx.deps,caveman:{status:()=>({digest:"test"}),
      preview:async(text,code,digest)=>{
        calls++;expect(digest).toBe("test");
        return (await import("../../src/mcp/caveman.ts")).reviewOutput(text,code,text,"fixture");
      }}})};
    const p=await plan(desk,"selftest",{compress:true,source:"hal"});
    expect(calls).toBe(0);
    const {payload:r}=await approve(desk,p.id);
    expect(calls).toBe(1);
    expect(r.review.method).toBe("local");
    expect(r.review.text).toContain("WARN");
    expect(r.review.after).toBeLessThan(r.review.before);
    expect(r.original.length).toBeGreaterThan(r.review.text.length);
    expect((await send(desk,"sal",{ticket:r.ticket,claim:"claim",confirm:true})).status).toBe(409);
    const chat={message:"Explain the report",commandPreview:r.ticket,approveOutput:true};
    expect((await call(desk,post("/api/chat",{...chat,missionId:"other"}))).status).toBe(409);
    const sent=await call(desk,post("/api/chat",chat));
    expect(sent.status).toBe(200);
    expect(sent.payload.messages[0].content).toBe("Explain the report");
    expect((await call(desk,post("/api/chat",chat))).status).toBe(409);
    expect((await send(desk,"list")).payload.history[0].hal).toBe(true);
    ctx.store.close();
  });
  test("compression failure retains original and cancellation leaves no result or maintenance write",async()=>{
    const ctx=buildContext();
    const controller=new AbortController();
    const desk={...ctx,handle:createWebHandler({...ctx.deps,caveman:{status:()=>({digest:"test"}),
      preview:async()=>{throw Error("private sentinel");}}})};
    const p=await plan(desk,"health",{compress:true});
    const {payload:r}=await approve(desk,p.id);
    expect(r.compression).toBe("failed");
    expect(r.review.text).toBe(r.original);
    expect(JSON.stringify(r)).not.toContain("private sentinel");
    const cancel=await plan(desk,"refresh");
    controller.abort();
    const result=await call(desk,{...post("/api/diagnostics",{action:"approve",confirm:true,id:cancel.id}),signal:controller.signal});
    expect(result.status).toBe(409);
    expect((await send(desk,"list")).payload.history.length).toBe(1);
    ctx.store.close();
  });
  test("settings revisions and frozen pilots invalidate approval, retention is explicit",async()=>{
    const ctx=buildContext();
    const p=await plan(ctx,"usage");
    const settings=(await send(ctx,"list")).payload.preferences;
    expect((await send(ctx,"settings",{preferences:{...settings,days:0},confirm:true})).status).toBe(200);
    expect((await approve(ctx,p.id)).status).toBe(409);
    const p2=await plan(ctx,"usage");
    expect((await approve(ctx,p2.id)).status).toBe(200);
    expect((await send(ctx,"list")).payload.history).toEqual([]);
    const locked={...ctx,handle:createWebHandler({...ctx.deps,connections:{
      state:()=>({locked:true,revision:"1",route:{hal:"mock",sal:"off"}}),change:async()=>({})}})};
    expect((await send(locked,"list")).status).toBe(403);
    ctx.store.close();
  });
});

test("local diagnostics SAL receives the selected claim and result alone with separate usage",async()=>{
  const ctx=buildContext();
  const saved=await call(ctx,post("/api/chat",{message:"private sentinel",missionId:"general"}));
  const scope={missionId:"general",conversationId:saved.payload.conversation.conversationId};
  let seen="";
  const adapter=createDefaultMockHalAdapter(ctx.deps.registry);
  const reviewer=createAdapterSalCritic({...adapter,identity:adapter.identity,invoke:async(req:any)=>{
    seen=JSON.stringify(req);
    return adapter.invoke(req);
  }});
  const base=createDefaultM0Policy({missionId:"general",allowedFixtureRoots:[FIXTURES]});
  const supervisor=new ChandraSupervisor({...base,allowedCapabilities:[...base.allowedCapabilities,"sal.review"]});
  const desk={...ctx,handle:createWebHandler({...ctx.deps,openMission:(id,opts)=>({
    ...ctx.deps.openMission(id,opts),salAvailable:true,harness:new OdysseyHarness({
      store:ctx.store,supervisor,registry:ctx.deps.registry,halRuntime:createDefaultMockHalRuntime(ctx.deps.registry),
      salCritic:reviewer})})})};
  const send=(data:Record<string,unknown>)=>call(desk,post("/api/diagnostics",{...scope,...data}));
  const p=await send({action:"preview",kind:"usage",source:"operator",compress:false});
  expect(p.status).toBe(200);
  const result=await send({action:"approve",id:p.payload.id,confirm:true});
  const ask={action:"sal",ticket:result.payload.ticket,claim:"Token savings are exact"};
  const turn=post("/api/chat",{...scope,message:"Explain the report",commandPreview:result.payload.ticket,approveOutput:true});
  expect((await call(desk,turn)).status).toBe(200);
  expect((await call(desk,turn)).status).toBe(409);
  expect((await send(ask)).status).toBe(400);
  expect(seen).toBe("");
  expect((await send({...ask,confirm:true})).status).toBe(200);
  expect(seen).toContain("Token savings are exact");
  expect(seen).not.toContain("private sentinel");
  expect((await send({...ask,confirm:true})).status).toBe(409);
  expect(ctx.store.listUsage("general").filter(u=>u.operation==="sal.diagnostic")).toHaveLength(1);
  ctx.store.close();
});

test("local diagnostics cleanup removes only expired receipts and preserves active approvals",async()=>{
  const ctx=buildContext();
  const send=async(data:Record<string,unknown>)=>(await call(ctx,post("/api/diagnostics",data))).payload;
  const preview=(kind:string)=>send({action:"preview",kind,source:"operator",compress:false});
  const run=(id:string)=>send({action:"approve",confirm:true,id});
  const original=await run((await preview("health")).id);
  expect(original.original).toContain("Odyssey version");
  const key=JSON.stringify(["general",null]);
  ctx.store.updateDiagnostics(key,[],{...original.receipt,id:"past",expires:1});
  const keep=await preview("usage");
  const clean=await preview("cleanup");
  expect(clean.count).toBe(1);
  expect((await run(clean.id)).ok).toBe(true);
  expect(ctx.store.diagnosticHistory(key).some(x=>x.id==="past")).toBe(false);
  expect(ctx.store.diagnosticHistory(key).some(x=>x.id===original.receipt.id)).toBe(true);
  expect((await run(keep.id)).ok).toBe(true);
  const stale=await preview("forget");
  await run((await preview("storage")).id);
  expect((await run(stale.id)).ok).toBe(false);
  expect((await preview("cleanup")).count).toBe(0);
  ctx.store.close();
});

test("local diagnostics model changes during verification cannot issue a ticket or write a stale result",async()=>{
  const ctx=buildContext();
  let rev="1";
  const desk={...ctx,handle:createWebHandler({...ctx.deps,connections:{state:()=>({revision:rev,route:{hal:"mock",sal:"off"}}),change:async()=>({})},
    caveman:{status:()=>({digest:"fixture"}),preview:async()=>{rev="2";throw Error("cancel");}}})};
  const send=(data:Record<string,unknown>)=>call(desk,post("/api/diagnostics",data,{"x-odyssey-model-revision":rev}));
  const p=await send({action:"preview",kind:"refresh",compress:true,source:"operator"});
  expect((await send({action:"approve",confirm:true,id:p.payload.id})).status).toBe(409);
  expect((await send({action:"list"})).payload.history).toEqual([]);
  expect((await send({action:"list"})).payload.cached).toBeNull();
  expect((await send({action:"preview",kind:"forget",compress:false,source:"hal"})).status).toBe(400);
  ctx.store.close();
});

test("local diagnostics HAL gets selective framing through chat, no automatic follow-up or leakage",async()=>{
  const ctx=buildContext();
  const {HalRuntime}=await import("../../src/hal/index.ts");
  const adapter=createDefaultMockHalAdapter(ctx.deps.registry);
  const seen:string[]=[];
  const runtime=new HalRuntime({identity:adapter.identity,invoke:async req=>{
    seen.push(JSON.stringify(req));
    const reply=await adapter.invoke(req);
    return reply.ok?{...reply,output:{...reply.output,message:"Inspect the current context. [inspect:context]"}}:reply;
  }});
  const supervisor=new ChandraSupervisor(createDefaultM0Policy({missionId:"general",allowedFixtureRoots:[FIXTURES]}));
  const desk={...ctx,handle:createWebHandler({...ctx.deps,openMission:(id,opts)=>({
    ...ctx.deps.openMission(id,opts),harness:new OdysseyHarness({store:ctx.store,supervisor,registry:ctx.deps.registry,halRuntime:runtime})
  })})};
  const turn=await call(desk,post("/api/chat",{message:"Why is Odyssey consuming so much context?"}));
  expect(turn.payload.messages[1].content).toContain("[inspect:context]");
  expect(seen[0]).toContain("Available IDs");
  const scope={conversationId:turn.payload.conversation.conversationId};
  const send=async(data:Record<string,unknown>)=>(await call(desk,post("/api/diagnostics",{...scope,...data}))).payload;
  const p=await send({action:"preview",kind:"context",source:"hal",compress:false});
  const r=await send({action:"approve",confirm:true,id:p.id});
  expect(seen.length).toBe(1);
  expect((await send({action:"reopen",ticket:r.ticket})).hal).toBe(true);
  await call(desk,post("/api/chat",{...scope,message:"Explain this.",commandPreview:r.ticket,approveOutput:true}));
  expect(seen[1]).toContain("Committed turns · 1");
  expect((await send({action:"reopen",ticket:r.ticket})).hal).toBe(false);
  await call(desk,post("/api/chat",{...scope,message:"Write a short note."}));
  expect(seen[2]).not.toContain("Committed turns · 1");
  expect(seen[2]).not.toContain("Available IDs");
  expect(seen.length).toBe(3);
  ctx.store.close();
});

test("local diagnostics scope changes during compression do not produce stale deletion reports",async()=>{
  const ctx=buildContext();
  const scope=JSON.stringify(["general",null]);
  let injected=false;
  const desk={...ctx,handle:createWebHandler({...ctx.deps,caveman:{
    status:()=>({digest:"test"}),
    preview:async(text,code)=>{
      const [old]=ctx.store.diagnosticHistory(scope);
      if(old){ctx.store.updateDiagnostics(scope,[],{...old,id:"concurrent"});injected=true;}
      return (await import("../../src/mcp/caveman.ts")).reviewOutput(text,code,text,"fixture");
    },
  }})};
  const send=(data:Record<string,unknown>)=>call(desk,post("/api/diagnostics",data));
  for(const kind of ["health","forget"]){
    const p=await send({action:"preview",kind,source:"operator",compress:kind==="forget"});
    const result=await send({action:"approve",confirm:true,id:p.payload.id});
    expect(result.status).toBe(kind==="forget"?409:200);
  }
  expect(injected).toBe(true);
  expect(ctx.store.diagnosticHistory(scope)).toHaveLength(2);
  ctx.store.close();
});

test("local diagnostics reports actual Caveman verification phase, then retires progress",async()=>{
  const ctx=buildContext();
  let resolve!:()=>void;
  const started=new Promise<void>(r=>resolve=r);
  let finish!:()=>void;
  const gate=new Promise<void>(r=>finish=r);
  const desk={...ctx,handle:createWebHandler({...ctx.deps,caveman:{
    status:()=>({digest:"test"}),preview:async(text,code)=>{
      resolve();await gate;
      return (await import("../../src/mcp/caveman.ts")).reviewOutput(text,code,text,"fixture");
    },
  }})};
  const send=(data:Record<string,unknown>)=>call(desk,post("/api/diagnostics",data));
  const p=await send({action:"preview",kind:"health",source:"operator",compress:true});
  const id=p.payload.id;
  const result=send({action:"approve",id,confirm:true});
  await started;
  const phase=await send({action:"progress",id});
  finish();
  expect((await result).status).toBe(200);
  expect(phase.payload.phase).toBe("Verifying output with Caveman");
  expect((await send({action:"progress",id})).status).toBe(409);
  ctx.store.close();
});

test("local diagnostics adds no model database reread to ordinary chat and refuses old model approval",async()=>{
  const ctx=buildContext();
  let reads=0;
  let revision="a";
  const desk={...ctx,handle:createWebHandler({...ctx.deps,connections:{
    state:()=>{reads++;return {revision,route:{hal:"mock",sal:"off"}};},change:async()=>({})}})};
  expect((await call(desk,post("/api/chat",{message:"Hello"}))).status).toBe(200);
  expect(reads).toBe(1);
  const p=await call(desk,post("/api/diagnostics",{action:"preview",kind:"usage",source:"operator",compress:false}));
  revision="b";
  expect((await call(desk,post("/api/diagnostics",{action:"approve",confirm:true,id:p.payload.id}))).status).toBe(409);
  ctx.store.close();
});
