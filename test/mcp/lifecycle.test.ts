// M3.2B-3 — informational MCP lifecycle states derived from persisted records.
// Offline: the fixture server runs in-process through an injected fetch; the network tripwire stays armed.
import { afterEach, describe, expect, test } from "bun:test";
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
import { InformationalMcpClient } from "../../src/mcp/client.ts";
import { createFixtureMcpFetch, FIXTURE_MCP_RESOURCES, type FixtureMcpFailureMode } from "../../src/mcp/fixture.ts";
import { buildMcpLifecycle, buildMcpLifecycleReport, MCP_LIFECYCLE_STATES } from "../../src/mcp/lifecycle.ts";
import { buildExtension, createTempRoot, removeTempRoot } from "../helpers/extensions.ts";

const MISSION = "mission-mcp-lifecycle";
const SERVER = "mcp-server.synthetic";
const URIS = Object.keys(FIXTURE_MCP_RESOURCES);
const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) removeTempRoot(roots.pop() as string);
});

function serverEntry(overrides: Partial<ExtensionLockEntry> = {}): ExtensionLockEntry {
  const root = createTempRoot("mcp-lifecycle");
  roots.push(root);
  const built = buildExtension(root, "server", {
    extensionId: SERVER,
    type: "mcp-server",
    files: [
      { path: "README.md", content: "# synthetic informational server\n" },
      {
        path: "mcp.json",
        content: `${JSON.stringify({ transport: "http", url: "http://127.0.0.1:48123/mcp", approvedResourceUris: URIS, timeoutMs: 5000, maxResponseBytes: 65536 })}\n`,
      },
    ],
  });
  return {
    extensionId: SERVER,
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

function policy(options: { capability?: boolean } = {}): EngagementPolicy {
  const base = createDefaultM0Policy({ missionId: MISSION, allowedFixtureRoots: ["/fixtures"] });
  return {
    ...base,
    allowedCapabilities: options.capability === false ? base.allowedCapabilities : [...base.allowedCapabilities, MCP_INFORMATIONAL_CAPABILITY],
    informationalEgress: { optIn: true, allowedHosts: ["127.0.0.1:48123"], allowedDataClasses: [MCP_INFORMATIONAL_DATA_CLASS] },
  };
}

function rig(options: { policy?: EngagementPolicy; failure?: FixtureMcpFailureMode } = {}) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  store.createMission({ missionId: MISSION, title: "Informational MCP", objective: "Read an approved resource", createdAt: "2026-12-15T00:00:00.000Z", updatedAt: "2026-12-15T00:00:00.000Z" });
  const { fetchImpl, state } = createFixtureMcpFetch();
  if (options.failure !== undefined) state.failure = options.failure;
  const client = new InformationalMcpClient({ supervisor: new ChandraSupervisor(options.policy ?? policy()), store, fetchImpl, now: () => "2026-12-15T00:00:00.000Z" });
  return { store, client };
}

describe("informational MCP lifecycle states (M3.2B-3)", () => {
  test("a server that is not installed has no lifecycle beyond registration", () => {
    const { store } = rig();
    const lifecycle = buildMcpLifecycle(store, SERVER);
    expect(lifecycle.installed).toBe(false);
    expect(lifecycle.stage).toBe("not-installed");
    expect(lifecycle.config).toBeNull();
    for (const state of MCP_LIFECYCLE_STATES) expect(lifecycle.states[state].observed).toBe(false);
    expect(buildMcpLifecycleReport(store).servers).toEqual([]);
    expect(buildMcpLifecycleReport(store, [SERVER]).servers.map((server) => server.extensionId)).toEqual([SERVER]);
    store.close();
  });

  test("authorized, connected, invoked and response-received are separate recorded facts", async () => {
    const { store, client } = rig();
    const server = serverEntry();
    store.upsertExtension(server);
    expect(buildMcpLifecycle(store, SERVER).stage).toBe("configured");

    const listed = await client.listResources({ server, missionId: MISSION, runId: "run-1" });
    expect(listed.ok).toBe(true);
    const read = await client.readResource({ server, missionId: MISSION, runId: "run-1", resourceUri: URIS[0]! });
    expect(read.ok).toBe(true);

    const lifecycle = buildMcpLifecycle(store, SERVER);
    expect(lifecycle.stage).toBe("response-received");
    expect(lifecycle.config?.approvedResourceUris).toEqual(URIS);
    expect(lifecycle.states.configured).toMatchObject({ observed: true, count: URIS.length });
    expect(lifecycle.states.authorized).toMatchObject({ observed: true, count: 2, lastRecordedAt: "2026-12-15T00:00:00.000Z" });
    expect(lifecycle.states.connected.observed).toBe(true);
    expect(lifecycle.states.invoked.count).toBe(2);
    expect(lifecycle.states["response-received"]).toMatchObject({ observed: true, count: 1 });
    // No compiled context and no model output exist for this mission yet.
    expect(lifecycle.states["context-included"]).toMatchObject({ observed: false, count: 0 });
    expect(lifecycle.states.referenced).toMatchObject({ observed: false, count: 0 });
    expect(lifecycle.states.failed.observed).toBe(false);
    expect(lifecycle.failure).toBeNull();
    expect(lifecycle.serverIdentity).not.toBeNull();
    expect(lifecycle.missionsTouched).toEqual([MISSION]);
    const first = lifecycle.resources.find((resource) => resource.uri === URIS[0]);
    expect(first).toMatchObject({ approved: true, reads: 1, failedReads: 0, contextInclusions: 0, references: 0 });
    expect(first?.lastOutcome).toContain("bytes");
    store.close();
  });

  test("a capability denial records invoked-but-not-authorized with the exact reason", async () => {
    const { store, client } = rig({ policy: policy({ capability: false }) });
    const server = serverEntry();
    store.upsertExtension(server);
    const listed = await client.listResources({ server, missionId: MISSION, runId: "run-1" });
    expect(listed.ok).toBe(false);
    const lifecycle = buildMcpLifecycle(store, SERVER);
    expect(lifecycle.states.authorized.observed).toBe(false);
    expect(lifecycle.states.authorized.basis).toContain("mcp-list-capability-denied");
    expect(lifecycle.states.connected.observed).toBe(false);
    expect(lifecycle.states.invoked.count).toBe(1);
    expect(lifecycle.states.failed).toMatchObject({ observed: true, count: 1 });
    expect(lifecycle.failure?.reasonCode).toBe("mcp-list-capability-denied");
    expect(lifecycle.stage).toBe("invoked");
    store.close();
  });

  test("a disabled server is refused before policy is consulted: no authorization claim", async () => {
    const { store, client } = rig();
    const server = serverEntry({ activation: "disabled" });
    store.upsertExtension(server);
    const listed = await client.listResources({ server, missionId: MISSION, runId: "run-1" });
    expect(listed.ok).toBe(false);
    const lifecycle = buildMcpLifecycle(store, SERVER);
    expect(lifecycle.activation).toBe("disabled");
    expect(lifecycle.states.authorized).toMatchObject({ observed: false, count: 0 });
    expect(lifecycle.states.authorized.basis).toContain("never a standing grant");
    expect(lifecycle.failure?.reasonCode).toBe("mcp-list-server-disabled");
    expect(lifecycle.stage).toBe("invoked");
    store.close();
  });

  test("a transport failure after the gate keeps authorization but not connectivity", async () => {
    const { store, client } = rig({ failure: "http-500" });
    const server = serverEntry();
    store.upsertExtension(server);
    const read = await client.readResource({ server, missionId: MISSION, runId: "run-1", resourceUri: URIS[0]! });
    expect(read.ok).toBe(false);
    const lifecycle = buildMcpLifecycle(store, SERVER);
    expect(lifecycle.states.authorized.observed).toBe(true);
    expect(lifecycle.states.connected).toMatchObject({ observed: false });
    expect(lifecycle.states.connected.basis).toContain("mcp-read-http-error");
    expect(lifecycle.states["response-received"].observed).toBe(false);
    expect(lifecycle.failure?.reasonCode).toBe("mcp-read-http-error");
    expect(lifecycle.resources.find((resource) => resource.uri === URIS[0])).toMatchObject({ failedReads: 1, lastOutcome: "mcp-read-http-error" });
    expect(lifecycle.stage).toBe("invoked");
    store.close();
  });
});

test("M5.14 changed MCP configuration cannot grant a new resource", async () => {
  const { writeFileSync, readFileSync } = await import("node:fs");
  const { loadMcpServerConfig } = await import("../../src/mcp/client.ts");
  const server = serverEntry();
  const path = server.contentRoot + "/mcp.json";
  expect(loadMcpServerConfig(server)).not.toBeNull();
  writeFileSync(path, readFileSync(path,"utf8") + " ");
  expect(loadMcpServerConfig(server)).toBeNull();
});

test("M5.14 a resource returned for a different URI must not be relabelled", async () => {
  const { store } = rig();
  const { fetchImpl } = createFixtureMcpFetch();
  try {
    const client = new InformationalMcpClient({store, supervisor:new ChandraSupervisor(policy()),
      fetchImpl:(async (url, opts) => {
        const response = await fetchImpl(url,opts);
        return new Response((await response.text()).replaceAll(URIS[0]!, "wrong-uri"), {status:response.status, headers:{"content-type":"application/json"}});
      }) as typeof fetch});
    const result = await client.readResource({server:serverEntry(),missionId:MISSION,resourceUri:URIS[0]!});
    expect(result.ok ? "accepted" : result.errorCode).toBe("invalid-response");
  } finally { store.close(); }
});

import { OdysseyHarness } from "../../src/harness/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";

test("case modes preserve the informational allowlist and replay performs zero dispatches",async()=>{
  const {store}=rig();
  try {
    const server=serverEntry();
    store.upsertExtension(server);
    let calls=0;
    const {fetchImpl}=createFixtureMcpFetch();
    const supervisor=new ChandraSupervisor(policy());
    const harness=new OdysseyHarness({store,registry:createDefaultDomainRegistry(),supervisor,
      mcpFetchImpl:((...args:Parameters<typeof fetch>)=>{ calls++;return fetchImpl(...args); }) as typeof fetch});
    const read=(resourceUri:string)=>harness.readInformationalResource({missionId:MISSION,extensionId:SERVER,resourceUri});
    for (const mode of ["individual","collaborative","laboratory","replay"]) {
      harness.reviewEvidence(MISSION,{action:"mode",mode,snapshotId:store.getMissionBriefSource(MISSION)!.snapshotId});
      const before=calls;
      expect((await read(URIS[0]!)).ok).toBe(mode!=="replay");
      if (mode==="replay") expect(calls).toBe(before);
      else expect(calls).toBeGreaterThan(before);
      expect((await read("fixture://unknown")).ok).toBe(false);
    }
  }finally{store.close()}
});

test("P1 each informational request reserves its own shared mission slot",async()=>{
  const {store,client}=rig();
  try{
    const supervisor=new ChandraSupervisor(policy());
    const gate=supervisor.authorizeMissionContext(MISSION,null,new Date().toISOString(),true,"mission.cases");
    store.setRequestAllowance(MISSION,1,0,gate.audit);
    const server=serverEntry();
    store.upsertExtension(server);
    const result=await client.readResource({server,missionId:MISSION,resourceUri:URIS[0]!});
    expect(result.ok).toBe(false);
    expect(store.requestAllowance(MISSION).used).toBe(1);
    expect(store.reserveRequest(MISSION)).toBe(false);
  }finally{store.close();}
});
