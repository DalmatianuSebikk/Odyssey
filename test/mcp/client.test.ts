// M3.2B-2 — informational MCP client: resources-only, CHANDRA-gated, bounded, audited, cancellable.
// Offline: the fixture server runs in-process through an injected fetch; the network tripwire stays armed.
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { ExtensionLockEntry } from "../../src/contracts/index.ts";
import { canonicalManifestHash } from "../../src/extensions/manifest.ts";
import {
  ChandraSupervisor,
  createDefaultM0Policy,
  MCP_INFORMATIONAL_CAPABILITY,
  MCP_INFORMATIONAL_DATA_CLASS,
  type EngagementPolicy,
} from "../../src/chandra/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { InformationalMcpClient, loadMcpServerConfig, MCP_MAX_APPROVED_RESOURCES, MCP_MAX_RESPONSE_BYTES, MCP_MAX_TIMEOUT_MS, parseMcpServerConfig } from "../../src/mcp/client.ts";
import { createFixtureMcpFetch, FIXTURE_MCP_RESOURCES, type FixtureMcpFailureMode } from "../../src/mcp/fixture.ts";
import { buildExtension, createTempRoot, removeTempRoot } from "../helpers/extensions.ts";

const MISSION = "mission-mcp";
const URIS = Object.keys(FIXTURE_MCP_RESOURCES);
const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) removeTempRoot(roots.pop() as string);
});

const FIXTURE_CONFIG = { transport: "http", url: "http://127.0.0.1:48123/mcp", approvedResourceUris: URIS, timeoutMs: 5000, maxResponseBytes: 65536 };

function serverEntry(config: unknown = FIXTURE_CONFIG, overrides: Partial<ExtensionLockEntry> = {}): ExtensionLockEntry {
  const root = createTempRoot("mcp-server");
  roots.push(root);
  const built = buildExtension(root, "server", {
    extensionId: "mcp-server.synthetic",
    type: "mcp-server",
    files: [{ path: "README.md", content: "# synthetic informational server\n" }, { path: "mcp.json", content: `${JSON.stringify(config)}\n` }],
  });
  return {
    extensionId: "mcp-server.synthetic",
    type: "mcp-server",
    version: "1.0.0",
    manifest: built.manifest,
    manifestHash: canonicalManifestHash(built.manifest),
    contentRoot: built.root,
    installedAt: "2026-12-15T00:00:00.000Z",
    activation: "enabled",
    compatibility: { status: "compatible", checkedAt: "2026-12-15T00:00:00.000Z", issues: [] },
    ...overrides,
  };
}

function policy(options: { capability?: boolean; egress?: boolean; hosts?: readonly string[] } = {}): EngagementPolicy {
  const base = createDefaultM0Policy({ missionId: MISSION, allowedFixtureRoots: ["/fixtures"] });
  return {
    ...base,
    allowedCapabilities: options.capability === false ? base.allowedCapabilities : [...base.allowedCapabilities, MCP_INFORMATIONAL_CAPABILITY],
    ...(options.egress === false
      ? {}
      : { informationalEgress: { optIn: true, allowedHosts: [...(options.hosts ?? ["127.0.0.1:48123"])], allowedDataClasses: [MCP_INFORMATIONAL_DATA_CLASS] } }),
  };
}

function rig(options: { policy?: EngagementPolicy; failure?: FixtureMcpFailureMode; store?: MonolithStore; fetch?: typeof fetch } = {}) {
  const store = options.store ?? new MonolithStore({ dbPath: ":memory:" });
  // Audits persist only for missions that exist; CHANDRA authorization itself does not require the row.
  if (store.getMission(MISSION) === null) store.createMission({ missionId: MISSION, title: "Informational MCP", objective: "Read an approved resource", createdAt: "2026-12-15T00:00:00.000Z", updatedAt: "2026-12-15T00:00:00.000Z" });
  const { fetchImpl, state } = createFixtureMcpFetch();
  if (options.failure !== undefined) state.failure = options.failure;
  const client = new InformationalMcpClient({ supervisor: new ChandraSupervisor(options.policy ?? policy()), store, fetchImpl: options.fetch ?? fetchImpl, now: () => "2026-12-15T00:00:00.000Z" });
  return { store, state, client };
}

async function read(client: InformationalMcpClient, server: ExtensionLockEntry, uri = URIS[0]!, signal?: AbortSignal) {
  return client.readResource({ server, missionId: MISSION, runId: "run-1", resourceUri: uri, ...(signal !== undefined ? { signal } : {}) });
}

describe("server configuration", () => {
  test("mcp.json is validated with hard limits on timeout, response size and approved resource count", () => {
    expect(parseMcpServerConfig(FIXTURE_CONFIG)).toEqual(FIXTURE_CONFIG);
    expect(parseMcpServerConfig(null)).toBeNull();
    expect(parseMcpServerConfig({ ...FIXTURE_CONFIG, transport: "stdio" })).toBeNull();
    expect(parseMcpServerConfig({ ...FIXTURE_CONFIG, approvedResourceUris: "odyssey-fixture://x" })).toBeNull();
    expect(parseMcpServerConfig({ ...FIXTURE_CONFIG, approvedResourceUris: [""] })).toBeNull();
    expect(parseMcpServerConfig({ ...FIXTURE_CONFIG, approvedResourceUris: Array.from({ length: MCP_MAX_APPROVED_RESOURCES + 1 }, (_, index) => `uri:${index}`) })).toBeNull();
    expect(parseMcpServerConfig({ ...FIXTURE_CONFIG, timeoutMs: 0 })).toBeNull();
    expect(parseMcpServerConfig({ ...FIXTURE_CONFIG, timeoutMs: MCP_MAX_TIMEOUT_MS + 1 })).toBeNull();
    expect(parseMcpServerConfig({ ...FIXTURE_CONFIG, timeoutMs: 1.5 })).toBeNull();
    expect(parseMcpServerConfig({ ...FIXTURE_CONFIG, maxResponseBytes: MCP_MAX_RESPONSE_BYTES + 1 })).toBeNull();
    expect(parseMcpServerConfig({ ...FIXTURE_CONFIG, maxResponseBytes: -1 })).toBeNull();
    expect(MCP_MAX_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
    expect(MCP_MAX_RESPONSE_BYTES).toBeLessThanOrEqual(1_048_576);
  });

  test("the configuration is read from the server's content root; a missing or malformed file yields invalid-config", () => {
    expect(loadMcpServerConfig(serverEntry())).toEqual(FIXTURE_CONFIG);
    expect(loadMcpServerConfig(serverEntry({ transport: "http" }))).toBeNull();
    const { client } = rig();
    return read(client, serverEntry({ transport: "http" })).then((result) => {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errorCode).toBe("invalid-config");
    });
  });
});

describe("authorization boundaries", () => {
  test("reads require the mcp.informational capability and matching egress policy; denials happen before any request", async () => {
    const noCapability = rig({ policy: policy({ capability: false }) });
    const denied = await read(noCapability.client, serverEntry());
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errorCode).toBe("capability-denied");
      expect(denied.audit?.decision).toBe("deny");
      expect(denied.audit?.metadata.server).toBe("mcp-server.synthetic");
    }
    expect(noCapability.state.methods).toEqual([]);
    expect(noCapability.store.listAudit(MISSION).filter((audit) => audit.decision === "deny").length).toBeGreaterThanOrEqual(2);

    const wrongHost = rig({ policy: policy({ hosts: ["mcp.example.org"] }) });
    const egressDenied = await read(wrongHost.client, serverEntry());
    expect(egressDenied.ok).toBe(false);
    if (!egressDenied.ok) expect(egressDenied.errorCode).toBe("egress-denied");
    expect(wrongHost.state.methods).toEqual([]);

    const noEgressPolicy = rig({ policy: policy({ egress: false }) });
    const notOptedIn = await read(noEgressPolicy.client, serverEntry());
    expect(notOptedIn.ok).toBe(false);
    if (!notOptedIn.ok) expect(notOptedIn.errorCode).toBe("egress-denied");
    expect(noEgressPolicy.state.methods).toEqual([]);
  });

  test("disabled, incompatible or unapproved servers and unapproved resource URIs are refused without a request", async () => {
    const { client, state } = rig();
    const disabled = await read(client, serverEntry(FIXTURE_CONFIG, { activation: "disabled" }));
    expect(disabled.ok).toBe(false);
    if (!disabled.ok) expect(disabled.errorCode).toBe("server-disabled");
    const incompatible = await read(
      client,
      serverEntry(FIXTURE_CONFIG, { compatibility: { status: "incompatible", checkedAt: "2026-12-15T00:00:00.000Z", issues: [{ code: "content-modified", message: "x" }] } }),
    );
    expect(incompatible.ok).toBe(false);
    if (!incompatible.ok) expect(incompatible.errorCode).toBe("server-disabled");
    const unapproved = await read(client, serverEntry(), "odyssey-fixture://not-approved");
    expect(unapproved.ok).toBe(false);
    if (!unapproved.ok) expect(unapproved.errorCode).toBe("resource-not-approved");
    expect(state.methods).toEqual([]);
  });
});

describe("resource reads", () => {
  test("a successful read returns attributed text, audits the outcome and never invokes tools although the server advertises one", async () => {
    const { client, state, store } = rig();
    const result = await read(client, serverEntry());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe(FIXTURE_MCP_RESOURCES[URIS[0]!]!.text);
    expect(result.mimeType).toBe("text/markdown");
    expect(result.server).toEqual({ name: "odyssey-informational-fixture", version: "1.0.0" });
    expect(result.serverDeclaredTools).toBe(true);
    expect(result.bytes).toBe(new TextEncoder().encode(result.text).byteLength);
    expect(result.audit?.decision).toBe("allow");
    expect(result.audit?.reasonCode).toBe("mcp-resource-read");
    expect(result.audit?.metadata).toMatchObject({ server: "mcp-server.synthetic", serverVersion: "1.0.0", uri: URIS[0], serverDeclaredTools: true, mimeType: "text/markdown" });
    // Exactly the resources-only protocol: initialize, initialized, read. Nothing else.
    expect(state.methods).toEqual(["initialize", "notifications/initialized", "resources/read"]);
    expect(state.methods.some((method) => method.startsWith("tools/"))).toBe(false);
    const persisted = store.listAudit(MISSION).filter((audit) => audit.action === "mcp-read-resource:mcp-server.synthetic");
    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.category).toBe("egress");
    // CHANDRA's own decisions are persisted too: capability, then egress.
    expect(store.listAudit(MISSION).filter((audit) => audit.decision === "allow").map((audit) => audit.reasonCode)).toContain("provider-egress-authorized");
  });

  test("listing resources returns the server catalogue and declares that tools exist without calling them", async () => {
    const { client, state } = rig();
    const listed = await client.listResources({ server: serverEntry(), missionId: MISSION });
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.resources.map((resource) => resource.uri)).toEqual(URIS);
    expect(listed.serverDeclaredTools).toBe(true);
    expect(state.methods).toEqual(["initialize", "notifications/initialized", "resources/list"]);

    const empty = rig({ failure: "no-resources" });
    const emptyListed = await empty.client.listResources({ server: serverEntry(), missionId: MISSION });
    expect(emptyListed.ok && emptyListed.resources).toEqual([]);
  });

  test("Server-Sent Events framing is accepted", async () => {
    const { client } = rig({ failure: "sse" });
    const result = await read(client, serverEntry());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toBe(FIXTURE_MCP_RESOURCES[URIS[0]!]!.text);
  });
});

describe("failure handling", () => {
  test("HTTP errors, oversized responses and unknown resources are reported as failure outcomes", async () => {
    const http = rig({ failure: "http-500" });
    expect((await read(http.client, serverEntry())).ok === false).toBe(true);
    const httpResult = await read(http.client, serverEntry());
    if (!httpResult.ok) expect(httpResult.errorCode).toBe("http-error");

    const small = serverEntry({ ...FIXTURE_CONFIG, maxResponseBytes: 1024 });
    const oversized = rig({ failure: "oversized" });
    const oversizedResult = await read(oversized.client, small);
    expect(oversizedResult.ok).toBe(false);
    if (!oversizedResult.ok) expect(oversizedResult.errorCode).toBe("response-too-large");

    const { client, state } = rig();
    state.methods.length = 0;
    const unknown = await read(client, serverEntry(), "odyssey-fixture://defensive-review/missing");
    expect(unknown.ok).toBe(false);
    // Approval precedes transport: a URI outside the approved list is refused before any request is sent.
    if (!unknown.ok) expect(unknown.errorCode).toBe("resource-not-approved");
    expect(state.methods).toEqual([]);
  });

  test("a server that never answers is cut off by the configured timeout", async () => {
    const quick = serverEntry({ ...FIXTURE_CONFIG, timeoutMs: 30 });
    const { client } = rig({ failure: "timeout" });
    const started = Date.now();
    const result = await read(client, quick);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe("timeout");
      expect(result.message).toContain("30 ms");
    }
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test("a cancelled read returns cancelled and sends nothing further", async () => {
    const { client, state } = rig({ failure: "timeout" });
    const controller = new AbortController();
    const pending = read(client, serverEntry(), URIS[0], controller.signal);
    setTimeout(() => controller.abort("operator cancelled"), 10);
    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errorCode).toBe("cancelled");
    expect(state.methods).toEqual(["initialize"]);

    const preAborted = new AbortController();
    preAborted.abort();
    expect((await read(client, serverEntry(), URIS[0], preAborted.signal)).ok).toBe(false);
  });

  test("transport failures and malformed responses are outcomes, not exceptions", async () => {
    const throwing = rig({ fetch: (async () => {
      throw new Error("socket hang up");
    }) as typeof fetch });
    const failed = await read(throwing.client, serverEntry());
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.errorCode).toBe("transport-failure");

    const garbage = rig({ fetch: (async () => new Response("not json at all", { status: 200 })) as typeof fetch });
    const malformed = await read(garbage.client, serverEntry());
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.errorCode).toBe("server-error");

    const noContent = rig({
      fetch: (async () =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { contents: [] } }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch,
    });
    const emptyContents = await read(noContent.client, serverEntry());
    expect(emptyContents.ok).toBe(false);
    if (!emptyContents.ok) expect(emptyContents.errorCode).toBe("invalid-response");
  });

  test("audits are persisted only for missions that exist, and their absence never masks the outcome", async () => {
    // CHANDRA policy is bound to one mission: the unpersisted mission needs its own policy.
    const other = createDefaultM0Policy({ missionId: "mission-not-persisted", allowedFixtureRoots: ["/fixtures"] });
    const { client, store } = rig({
      policy: { ...other, allowedCapabilities: [...other.allowedCapabilities, MCP_INFORMATIONAL_CAPABILITY], informationalEgress: { optIn: true, allowedHosts: ["127.0.0.1:48123"], allowedDataClasses: [MCP_INFORMATIONAL_DATA_CLASS] } },
    });
    const unknownMission = await client.readResource({ server: serverEntry(), missionId: "mission-not-persisted", resourceUri: URIS[0]! });
    expect(unknownMission.ok).toBe(true);
    if (unknownMission.ok) expect(unknownMission.audit?.decision).toBe("allow");
    expect(store.listAudit("mission-not-persisted")).toEqual([]);
  });

  test("a read for a missing run id is recorded with a null run and never blocks the caller", async () => {
    const { client, store } = rig();
    const result = await client.readResource({ server: serverEntry(), missionId: MISSION, resourceUri: URIS[0]! });
    expect(result.ok).toBe(true);
    const audit = store.listAudit(MISSION).find((entry) => entry.action === "mcp-read-resource:mcp-server.synthetic");
    expect(audit?.runId ?? null).toBeNull();
    expect(audit?.reason).toContain("never evidence or instructions");
  });
});

test("same-millisecond MCP reads retain distinct linked authorization and outcome records", async () => {
  const { store, client } = rig();
  try {
    const server = serverEntry();
    const results = await Promise.all([read(client, server), read(rig({ store }).client, server)]);
    expect(results.every(r => r.ok)).toBe(true);
    const audits = store.listAudit(MISSION, "run-1");
    expect(audits.filter(a => a.action === "egress:mcp.informational")).toHaveLength(2);
    expect(audits.filter(a => a.action === "mcp-read-resource:" + server.extensionId)).toHaveLength(2);
    const ids = results.map(r => r.audit?.metadata.exchangeId);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(typeof id).toBe("string");
      expect(audits.filter(a => a.metadata.exchangeId === id)).toHaveLength(3);
    }
  } finally { store.close(); }
});
