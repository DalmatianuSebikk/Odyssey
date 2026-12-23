import { expect, test } from "bun:test";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createWebHandler, type WebDeps, type WebRequest } from "../../src/web/api.ts";
import { loadStaticAssets } from "../../src/web/server.ts";
import { resolve } from "node:path";

const HOST = "127.0.0.1:4317";
const TOKEN = "session-token";
const IMAGE = `sha256:${"a".repeat(64)}`;

function setup(available = true) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const calls: unknown[] = [];
  const addMission = (missionId: string) => {
    const now = new Date().toISOString();
    store.createMission({ missionId, title: missionId, objective: "Synthetic laboratory", createdAt: now, updatedAt: now });
  };
  addMission("lab-existing");
  const deps: WebDeps = {
    store, registry: createDefaultDomainRegistry(), allowedFixtureRoots: [], sessionToken: TOKEN, port: 4317,
    openMission: () => { throw new Error("Ordinary mission runtime must not be used by engagement desk"); },
    planFixtureDir: () => ({ ok: false, error: "Not used" }),
    settingsStore: { load: () => ({ limits: null, defaultSal: false }), save: () => {} }, staticFiles: {},
    ...(available ? { engagementDesk: {
      status: (missionId: string, engagementId: string) => { calls.push(["status", missionId, engagementId]); return { pythonExecution: "unknown" }; },
      create: async (input: { missionId: string; operator: string; workerImage?: string; localModel?: string; automation: "action" | "phase" }) => {
        calls.push(["create", input]); addMission(input.missionId); return { engagement: { missionId: input.missionId, engagementId: "laboratory" } };
      },
      advance: async (missionId: string, engagementId: string) => { calls.push(["advance", missionId, engagementId]); return { run: { state: "running" } }; },
      approve: async (missionId: string, engagementId: string, concernId: string, operator: string) => { calls.push(["approve", missionId, engagementId, concernId, operator]); return { ok: true }; },
      reviewReport: async (missionId: string, engagementId: string, digest: string, operator: string) => { calls.push(["review-report",missionId,engagementId,digest,operator]); return {reviewed:true}; },
      verifyFieldReport: async (missionId: string, engagementId: string, digest: string, operator: string) => { calls.push(["verify-field-report",missionId,engagementId,digest,operator]); return {verified:true}; },
      recoverAccount: (missionId, engagementId, operator) => { calls.push(["recover-account", missionId, engagementId, operator]); return { recovered: true }; },
      revokeAccount: (missionId, engagementId, digest, operator) => { calls.push(["revoke-account", missionId, engagementId, digest, operator]); return { revoked: true }; },
      recordRemediation: (missionId, engagementId, digest, owner, mitigation, operator, dueDate) => { calls.push(["remediate", missionId, engagementId, digest, owner, mitigation, operator, dueDate]); return { recorded: true }; },
      createRetest: async (missionId, engagementId, remediationId, operator, automation, variant) => { calls.push(["retest", missionId, engagementId, remediationId, operator, automation, variant]); return { engagement: { missionId, engagementId: "linked-retest" } }; },
      control: async (missionId: string, engagementId: string, operation: "pause" | "resume" | "stop", operator: string) => { calls.push(["control", missionId, engagementId, operation, operator]); return { operation }; },
    } } : {}),
  };
  const handle = createWebHandler(deps);
  async function request(overrides: Partial<WebRequest> = {}) {
    const response = await handle({ method: "GET", path: "/api/engagement", query: {}, body: null,
      headers: { host: HOST, "x-odyssey-session": TOKEN, origin: `http://${HOST}`, "content-type": "application/json" },
      ...overrides });
    return { status: response.status, payload: JSON.parse(response.body) };
  }
  const post = (body: Record<string, unknown>, overrides: Partial<WebRequest> = {}) => request({ method: "POST", body: JSON.stringify(body), ...overrides });
  return { request, post, calls, store, deps };
}

const scope = { missionId: "lab-existing", engagementId: "laboratory" };
const create = { action: "create", missionId: "lab-new", operator: "operator", automation: "action", workerImage: IMAGE, confirm: true };

test("mission-only status resolves the persisted default engagement without starting work", async () => {
  const ctx=setup();
  try {
    const handle=createWebHandler({...ctx.deps, engagementDesk:{...ctx.deps.engagementDesk!, defaultEngagementId:()=>"field"}});
    const response=await handle({method:"GET",path:"/api/engagement",query:{missionId:scope.missionId},body:null,
      headers:{host:HOST,"x-odyssey-session":TOKEN,origin:`http://${HOST}`}});
    expect(response.status).toBe(200);
    expect(ctx.calls).toEqual([["status",scope.missionId,"field"]]);
  } finally {ctx.store.close();}
});

test("engagement route requires the local session, loopback and same origin for mutations", async () => {
  const ctx = setup();
  try {
    for (const headers of [
      { host: HOST },
      { host: "untrusted.invalid:4317", "x-odyssey-session": TOKEN, origin: `http://${HOST}`, "content-type": "application/json" },
      { host: HOST, "x-odyssey-session": TOKEN, origin: "https://untrusted.invalid", "content-type": "application/json" },
      { host: HOST, "x-odyssey-session": TOKEN, "content-type": "application/json" },
      { host: HOST, "x-odyssey-session": TOKEN, origin: "http://localhost:4317", "content-type": "application/json" },
      { host: HOST, "x-odyssey-session": TOKEN, origin: `http://${HOST}`, "content-type": "text/plain" },
    ]) expect((await ctx.post(create, { headers })).status).toBe(403);
    expect((await ctx.request({ query: scope, headers: { host: HOST, "x-odyssey-session": TOKEN, origin: "https://untrusted.invalid" } })).status).toBe(403);
    expect(ctx.calls).toEqual([]);
  } finally { ctx.store.close(); }
});

test("engagement route validates exact synthetic creation and existing mission scopes", async () => {
  const ctx = setup();
  try {
    for (const body of [
      { ...create, webLab: true, workerImage: undefined }, { ...create, webLab: "yes" }, { ...create, confirm: false }, { ...create, target: "https://untrusted.invalid" }, { ...create, workerImage: "latest" },
      { ...create, workerImage: "/local/path" }, { ...create, localModel: "https://example.invalid/path?secret=bad" }, { ...create, operator: "" }, { ...create, automation: "always" },
      { ...create, missionId: "../other" }, { ...create, missionId: "general" }, { ...create, missionId: "lab-existing" },
      { ...create, engagementId: "other" },
    ]) expect((await ctx.post(body)).status).toBeGreaterThanOrEqual(400);
    expect((await ctx.post(create, { query: { extra: "x" } })).status).toBe(400);
    expect((await ctx.request({ query: { ...scope, extra: "x" } })).status).toBe(400);
    expect((await ctx.request({ query: { ...scope, engagementId: "../foreign" } })).status).toBe(400);
    expect((await ctx.request({ query: { ...scope, missionId: "foreign" } })).status).toBe(404);
    expect((await ctx.post({ action: "advance", ...scope, missionId: "foreign", confirm: true })).status).toBe(404);
    expect(ctx.calls).toEqual([]);
    expect((await ctx.post(create)).status).toBe(200);
    expect(ctx.calls).toEqual([["create", { missionId: "lab-new", operator: "operator", automation: "action", workerImage: IMAGE }]]);
    expect((await ctx.post({ ...create, missionId: "lab-new-no-worker", workerImage: undefined })).status).toBe(200);
    expect(ctx.calls.at(-1)).toEqual(["create", { missionId: "lab-new-no-worker", operator: "operator", automation: "action" }]);
    expect((await ctx.post({ ...create, missionId: "lab-local-model", localModel: "qwen2.5:7b-instruct-q4_K_M" })).status).toBe(200);
    expect(ctx.calls.at(-1)).toEqual(["create", { missionId: "lab-local-model", operator: "operator", automation: "action", workerImage: IMAGE, localModel: "qwen2.5:7b-instruct-q4_K_M" }]);
    expect((await ctx.post({ ...create, missionId: "lab-web", webLab: true })).status).toBe(200);
    expect(ctx.calls.at(-1)).toEqual(["create", { missionId: "lab-web", operator: "operator", automation: "action", workerImage: IMAGE, webLab: true }]);
    expect((await ctx.post({ ...create, missionId: "lab-cognition-bad", cognitiveLab: true, webLab: true })).status).toBe(400);
    expect((await ctx.post({ ...create, missionId: "lab-cognition", cognitiveLab: true, webLab: true, terminalLab: true })).status).toBe(200);
    expect(ctx.calls.at(-1)).toEqual(["create", { missionId: "lab-cognition", operator: "operator", automation: "action",
      workerImage: IMAGE, webLab: true, terminalLab: true, cognitiveLab: true }]);
    expect((await ctx.post({ ...create, missionId: "lab-mcp-bad", mcpLab: true, webLab: true, terminalLab: true })).status).toBe(400);
    expect((await ctx.post({ ...create, missionId: "lab-mcp-bad2", mcpLab: true, webLab: true, terminalLab: true, cognitiveLab: true, serverUrl: "https://example.invalid" })).status).toBe(400);
    expect((await ctx.post({ ...create, missionId: "lab-mcp", mcpLab: true, webLab: true, terminalLab: true, cognitiveLab: true })).status).toBe(200);
    expect(ctx.calls.at(-1)).toEqual(["create", { missionId: "lab-mcp", operator: "operator", automation: "action", workerImage: IMAGE, webLab: true, terminalLab: true, cognitiveLab: true, mcpLab: true }]);

  } finally { ctx.store.close(); }
});

test("qualified profiles and retests require exact scoped, confirmed operator requests", async () => {
  const ctx = setup();
  try {
    for (const body of [
      { ...create, accountLab: true, controlLab: true }, { ...create, accountLab: "yes" },
      { ...create, accountLab: true, kind: "blue-teaming" }, { ...create, controlLab: true, kind: "red-teaming" },
      { ...create, kind: "red-teaming" }, { ...create, accountLab: true, accountGrant: {} },
      { ...create, accountLab: true, workerImage: undefined }, { ...create, accountLab: true, variant: "remediated" },
    ]) expect((await ctx.post(body)).status).toBe(400);
    expect(ctx.calls).toEqual([]);
    expect((await ctx.post({ ...create, accountLab: true, kind: "bug-bounty", localReviewer: "local:reviewer" })).status).toBe(200);
    expect(ctx.calls.at(-1)).toEqual(["create", { missionId: "lab-new", operator: "operator", automation: "action",
      workerImage: IMAGE, accountLab: true, kind: "bug-bounty", localReviewer: "local:reviewer" }]);
    expect((await ctx.post({ ...create, missionId: "lab-control", controlLab: true, kind: "purple-teaming" })).status).toBe(200);
    const revoke = { action: "revoke-account", ...scope, grantDigest: IMAGE, operator: "operator", confirm: true };
    const remediate = { action: "remediate", ...scope, reportDigest: IMAGE, owner: "owner", mitigation: "Reported account protection", dueDate: "2026-12-30", operator: "operator", confirm: true };
    const retest = { action: "retest", ...scope, remediationId: "remediation-1", operator: "operator", automation: "phase", variant: "initial", confirm: true };
    for (const body of [
      { ...revoke, grantDigest: "latest" }, { ...revoke, confirm: false }, { ...revoke, token: "secret" },
      { ...remediate, owner: "" }, { ...remediate, dueDate: "tomorrow" },
      { ...retest, remediationId: "../other" }, { ...retest, confirm: false }, { ...retest, variant: "external" }, { ...retest, workerImage: IMAGE },
    ]) expect((await ctx.post(body)).status).toBe(400);
    expect((await ctx.post(revoke)).status).toBe(200);
    expect((await ctx.post(remediate)).status).toBe(200);
    expect((await ctx.post(retest)).payload.result.engagement.engagementId).toBe("linked-retest");
    expect(ctx.calls.slice(-3)).toEqual([
      ["revoke-account", scope.missionId, scope.engagementId, IMAGE, "operator"],
      ["remediate", scope.missionId, scope.engagementId, IMAGE, "owner", "Reported account protection", "operator", "2026-12-30"],
      ["retest", scope.missionId, scope.engagementId, "remediation-1", "operator", "phase", "initial"],
    ]);
  } finally { ctx.store.close(); }
});

test("web report approval accepts only the confirmed exact scoped digest", async () => {
  const ctx=setup();
  try {
    const body={action:"review-report",...scope,operator:"operator",reportDigest:IMAGE,confirm:true};
    expect((await ctx.post({...body,reportDigest:"latest"})).status).toBe(400);
    expect((await ctx.post({...body,confirm:false})).status).toBe(400);
    expect((await ctx.post({...body,report:{}})).status).toBe(400);
    expect((await ctx.post(body)).status).toBe(200);
    expect(ctx.calls).toEqual([["review-report","lab-existing","laboratory",IMAGE,"operator"]]);
  } finally {ctx.store.close();}
});

test("field totals verification accepts only exact confirmed report scope and never caller-supplied scripts",async()=>{
  const ctx=setup();try{
    const body={action:"verify-field-report",missionId:scope.missionId,engagementId:"field",operator:"operator",reportDigest:IMAGE,confirm:true};
    expect((await ctx.post({...body,source:"print(1)"})).status).toBe(400);
    expect((await ctx.post({...body,confirm:false})).status).toBe(400);
    expect((await ctx.post({...body,reportDigest:"latest"})).status).toBe(400);
    expect(ctx.calls).toEqual([]);
    expect((await ctx.post(body)).status).toBe(200);
    expect(ctx.calls).toEqual([["verify-field-report",scope.missionId,"field",IMAGE,"operator"]]);
  }finally{ctx.store.close();}
});

test("engagement controls dispatch only confirmed exact concern and run actions", async () => {
  const ctx = setup();
  try {
    expect((await ctx.request({ query: scope })).payload.result.pythonExecution).toBe("unknown");
    for (const body of [
      { action: "advance", ...scope }, { action: "advance", ...scope, confirm: true, source: "print(1)" },
      { action: "approve", ...scope, confirm: true, operator: "operator" },
      { action: "approve", ...scope, confirm: true, operator: "operator", concernId: "../other" },
      { action: "resume", ...scope, confirm: true }, { action: "stop", ...scope, confirm: true, operator: "operator", command: "sh" },
      { action: "execute", ...scope, confirm: true },
    ]) expect((await ctx.post(body)).status).toBe(400);
    expect(ctx.calls).toEqual([["status", "lab-existing", "laboratory"]]);
    expect((await ctx.post({ action: "advance", ...scope, confirm: true })).status).toBe(200);
    expect((await ctx.post({ action: "approve", ...scope, concernId: "concern-1", operator: "operator", confirm: true })).status).toBe(200);
    for (const action of ["pause", "resume", "stop"]) expect((await ctx.post({ action, ...scope, operator: "operator", confirm: true })).status).toBe(200);
    expect(ctx.calls.slice(1)).toEqual([
      ["advance", "lab-existing", "laboratory"], ["approve", "lab-existing", "laboratory", "concern-1", "operator"],
      ...["pause", "resume", "stop"].map(op => ["control", "lab-existing", "laboratory", op, "operator"]),
    ]);
  } finally { ctx.store.close(); }
});

test("absent or failing engagement desk is reported without launching another runtime or leaking backend errors", async () => {
  const absent = setup(false);
  try {
    expect((await absent.request()).payload.available).toBe(false);
    expect((await absent.post(create)).status).toBe(503);
    expect((await absent.request({ query: scope })).status).toBe(503);
  } finally { absent.store.close(); }
  const ctx = setup();
  try {
    const handle = createWebHandler({ ...ctx.deps, engagementDesk: {
      ...ctx.deps.engagementDesk!, advance: async () => { throw new Error("PRIVATE_BACKEND_PATH"); },
    } });
    const response = await handle({ method: "POST", path: "/api/engagement", query: {}, body: JSON.stringify({ action: "advance", ...scope, confirm: true }),
      headers: { host: HOST, "x-odyssey-session": TOKEN, origin: `http://${HOST}`, "content-type": "application/json" } });
    expect(response.status).toBe(409);
    expect(response.body).not.toContain("PRIVATE_BACKEND_PATH");
  } finally { ctx.store.close(); }
});


test("engagement panel ships as a text-only local module and redirects legacy mission controls", () => {
  const assets = loadStaticAssets(resolve("src/web/static"));
  const panel = assets["/engagement.js"]?.body ?? "";
  expect(panel).toContain("createEngagementPanel");
  expect(/innerHTML|outerHTML|document\.write|\beval\(|localStorage|sessionStorage/.test(panel)).toBe(false);
  expect(assets["/app.js"]?.body).toContain('from "/engagement.js"');
  expect(assets["/views.js"]?.body).toContain('run.domainId === "engagement-laboratory"');
  expect(assets["/views.js"]?.body).toContain("Use engagement controls below");
});

test("real workstation desk creates a synthetic engagement, pauses for exact approval and completes the fixture", async () => {
  const ctx = setup(false);
  try {
    const handle = createWebHandler({ ...ctx.deps, engagementDesk: new EngagementDesk(ctx.store, ctx.deps.registry) });
    const post = async (data: Record<string, unknown>) => {
      const response = await handle({ method: "POST", path: "/api/engagement", query: {}, body: JSON.stringify(data),
        headers: { host: HOST, "x-odyssey-session": TOKEN, origin: `http://${HOST}`, "content-type": "application/json" } });
      expect(response.status).toBe(200);
      return JSON.parse(response.body).result;
    };
    const missionId = "actual-desk";
    const engagementId = "laboratory";
    const created = await post({ action: "create", missionId, operator: "operator", automation: "action", confirm: true });
    expect(created.runs[0].state).toBe("running");
    const pending = await post({ action: "advance", missionId, engagementId, confirm: true });
    expect(pending.runs[0].state).toBe("suspended");
    expect(pending.concerns[0].state).toBe("open");
    await post({ action: "approve", missionId, engagementId, concernId: pending.concerns[0].concernId, operator: "operator", confirm: true });
    const completed = await post({ action: "advance", missionId, engagementId, confirm: true });
    expect(completed.runs[0].state).toBe("completed");
    expect(completed.actions[0].status).toBe("succeeded");
    expect(completed.coverage.fixturesAcquired).toBe(1);
  } finally { ctx.store.close(); }
});


test("account cleanup recovery requires the exact confirmed operator request and mission", async () => {
  const ctx = setup();
  try {
    const body = { action: "recover-account", ...scope, operator: "operator", confirm: true };
    for (const invalid of [{ ...body, confirm: false }, { ...body, operator: "" }, { ...body, credential: "secret" }, { ...body, missionId: "absent" }]) {
      expect((await ctx.post(invalid)).status).toBeGreaterThanOrEqual(400);
    }
    expect((await ctx.post(body)).status).toBe(200);
    expect(ctx.calls).toEqual([["recover-account", scope.missionId, scope.engagementId, "operator"]]);
  } finally { ctx.store.close(); }
});
