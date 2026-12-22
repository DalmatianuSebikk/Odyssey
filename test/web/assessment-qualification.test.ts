import { expect, test } from "bun:test";
import { hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createWebHandler, type WebDeps, type WebRequest } from "../../src/web/api.ts";
import { loadStaticAssets } from "../../src/web/server.ts";
import { resolve } from "node:path";

const HOST = "127.0.0.1:4317";
const TOKEN = "session-token";
const headers = { host: HOST, "x-odyssey-session": TOKEN, origin: `http://${HOST}`, "content-type": "application/json" };
const path = "/api/assessment-qualification";

function setup() {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const at = Date.now();
  const scope = {
    schemaVersion: "assessment-qualification-scope-v1", qualificationId: "control-review", operatorIdentity: "operator-a",
    ownerIdentity: "asset-owner", stopContactIdentity: "incident-contact", environment: "authorized-staging", kind: "blue-teaming",
    objectiveId: "coverage-review", method: "offline-control-evidence-v1",
    authorization: { referenceId: "approved-roe", documentDigest: sha256Digest("authorization document"), approvedBy: "asset-owner",
      validFrom: new Date(at - 60_000).toISOString(), validUntil: new Date(at + 60_000).toISOString() },
    assetIds: ["asset-a"], excludedAssetIds: ["asset-b"],
    artifacts: [{ artifactId: "control-1", assetId: "asset-a", contentHash: sha256Digest("declared evidence"), byteLength: 128, kind: "control-telemetry" }],
    dataHandling: { classification: "declared-sanitized", providerDelivery: "none", retainUntil: new Date(at + 120_000).toISOString() },
    limits: { artifacts: 1, bytes: 1024 },
  };
  const deps: WebDeps = {
    store, registry: createDefaultDomainRegistry(), allowedFixtureRoots: [], sessionToken: TOKEN, port: 4317,
    openMission: () => { throw new Error("Runtime must not be used by qualification planning"); },
    planFixtureDir: () => { throw new Error("Fixture access must not be used by qualification planning"); },
    settingsStore: { load: () => ({ limits: null, defaultSal: false }), save: () => {} }, staticFiles: {},
  };
  const handle = createWebHandler(deps);
  async function request(overrides: Partial<WebRequest> = {}) {
    const response = await handle({ method: "GET", path, query: { qualificationId: scope.qualificationId }, body: null, headers, ...overrides });
    return { status: response.status, payload: JSON.parse(response.body) };
  }
  const post = (body: Record<string, unknown>, overrides: Partial<WebRequest> = {}) => request({ method: "POST", query: {}, body: JSON.stringify(body), ...overrides });
  const record = { action: "record", scope, scopeDigest: hashCanonicalValue(scope), operator: scope.operatorIdentity, confirm: true };
  return { scope, at, store, request, post, record };
}

test("qualification workstation previews metadata only, records an exact reviewed scope, refreshes and revokes", async () => {
  const ctx = setup();
  try {
    const preview = await ctx.post({ action: "preview", scope: ctx.scope });
    expect(preview.status).toBe(200);
    expect(preview.payload.result).toMatchObject({ scope: ctx.scope, scopeDigest: ctx.record.scopeDigest,
      status: "preflight-valid", executionAuthorized: false, authorizationVerification: "operator-declaration" });
    expect((await ctx.request()).status).toBeGreaterThanOrEqual(400);
    const persisted = await ctx.post(ctx.record);
    expect(persisted.status).toBe(200);
    expect(persisted.payload.result).toMatchObject({ scope: ctx.scope, scopeDigest: ctx.record.scopeDigest,
      recordedBy: ctx.scope.operatorIdentity, status: "recorded", executionAuthorized: false, revocation: null });
    expect((await ctx.request()).payload.result).toEqual(persisted.payload.result);
    expect((await ctx.post(ctx.record)).payload.result).toEqual(persisted.payload.result);
    const revoke = { action: "revoke", qualificationId: ctx.scope.qualificationId, receiptDigest: persisted.payload.result.receiptDigest, operator: ctx.scope.operatorIdentity, confirm: true };
    for (const invalid of [{ ...revoke, receiptDigest: sha256Digest("wrong") }, { ...revoke, operator: "other" }, { ...revoke, confirm: false }, { ...revoke, qualificationId: "other" }]) {
      expect((await ctx.post(invalid)).status).toBeGreaterThanOrEqual(400);
    }
    expect((await ctx.request()).payload.result.status).toBe("recorded");
    const revoked = await ctx.post(revoke);
    expect(revoked.status).toBe(200);
    expect(revoked.payload.result).toMatchObject({ status: "revoked", executionAuthorized: false,
      receiptDigest: persisted.payload.result.receiptDigest, revocation: { revokedBy: ctx.scope.operatorIdentity, receiptDigest: persisted.payload.result.receiptDigest } });
    expect((await ctx.request()).payload.result).toEqual(revoked.payload.result);
    expect((await ctx.post(ctx.record)).status).toBeGreaterThanOrEqual(400);
    expect(ctx.store.listMissions()).toEqual([]);
  } finally { ctx.store.close(); }
});

test("qualification route rejects invalid scope, unsafe fields, duplicate JSON and stale or missing approval", async () => {
  const ctx = setup();
  try {
    const invalidScopes = [
      { ...ctx.scope, target: "https://untrusted.invalid" }, { ...ctx.scope, credentials: "forbidden" },
      { ...ctx.scope, artifacts: [{ ...ctx.scope.artifacts[0], path: "/tmp/private" }] },
      { ...ctx.scope, artifacts: [{ ...ctx.scope.artifacts[0], bytes: "forbidden" }] },
      { ...ctx.scope, dataHandling: { ...ctx.scope.dataHandling, providerDelivery: "hosted" } },
      { ...ctx.scope, authorization: { ...ctx.scope.authorization, validUntil: new Date(ctx.at - 1).toISOString() } },
      { ...ctx.scope, assetIds: [...ctx.scope.assetIds, ...ctx.scope.excludedAssetIds] },
      { ...ctx.scope, limits: { artifacts: 1, bytes: 1 } },
    ];
    for (const scope of invalidScopes) expect((await ctx.post({ action: "preview", scope })).status).toBe(400);
    for (const body of [
      { ...ctx.record, confirm: false }, { ...ctx.record, operator: "other" }, { ...ctx.record, scopeDigest: sha256Digest("wrong") },
      { ...ctx.record, scope: { ...ctx.scope, objectiveId: "changed" } }, { ...ctx.record, executionAuthorized: true },
      { ...ctx.record, provider: "forbidden" }, { ...ctx.record, action: "advance" }, { action: "preview", scope: ctx.scope, path: "/tmp/private" },
    ]) expect((await ctx.post(body)).status).toBeGreaterThanOrEqual(400);
    expect((await ctx.post(ctx.record, { body: '{"action":"record",' + JSON.stringify(ctx.record).slice(1) })).status).toBe(400);
    expect((await ctx.post(ctx.record, { body: JSON.stringify(ctx.record) + " ".repeat(130_000) })).status).toBe(400);
    expect((await ctx.request({ query: { qualificationId: "../foreign" } })).status).toBe(400);
    expect((await ctx.request({ query: { qualificationId: ctx.scope.qualificationId, scope: "extra" } })).status).toBe(400);
    expect((await ctx.request()).status).toBeGreaterThanOrEqual(400);
    expect(ctx.store.listMissions()).toEqual([]);
  } finally { ctx.store.close(); }
});

test("qualification route uses the local session boundary and exact origin and media type", async () => {
  const ctx = setup();
  try {
    for (const denied of [
      { host: HOST }, { ...headers, host: "untrusted.invalid:4317" }, { ...headers, origin: "https://untrusted.invalid" },
      { ...headers, origin: "" }, { ...headers, origin: "http://localhost:4317" },
      { ...headers, "content-type": "application/json-extra" },
    ]) expect((await ctx.post(ctx.record, { headers: denied })).status).toBe(403);
    expect((await ctx.request({ headers: { ...headers, origin: "https://untrusted.invalid" } })).status).toBe(403);
    expect((await ctx.post(ctx.record, { query: { qualificationId: ctx.scope.qualificationId } })).status).toBe(400);
    expect((await ctx.request({ method: "DELETE" })).status).toBe(405);
    expect((await ctx.request()).status).toBeGreaterThanOrEqual(400);
  } finally { ctx.store.close(); }
});

test("qualification panel ships as a text-only local module in the missions view", () => {
  const assets = loadStaticAssets(resolve("src/web/static"));
  const panel = assets["/assessment-qualification.js"]?.body ?? "";
  expect(panel).toContain("createQualificationPanel");
  expect(panel).toContain("Planning only");
  expect(/innerHTML|outerHTML|document\.write|\beval\(|localStorage|sessionStorage|https?:\/\//.test(panel)).toBe(false);
  expect(assets["/app.js"]?.body).toContain('from "/assessment-qualification.js"');
  expect(assets["/app.js"]?.body).toContain("qualificationPanel.element");
});
