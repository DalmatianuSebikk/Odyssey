/**
 * M3.2B-2 web boundaries for the extension catalogue, informational MCP reads and the
 * connectivity read model. Offline: the informational server is the in-process fixture
 * injected through the harness, so the test network tripwire stays armed.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChandraSupervisor, MCP_INFORMATIONAL_CAPABILITY, MCP_INFORMATIONAL_DATA_CLASS, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { createDefaultDomainRegistry, createReasoningRegistry } from "../../src/discovery/index.ts";
import { createExtensionCatalogue, resolveExtensionSourceRoots } from "../../src/extensions/index.ts";
import { OdysseyHarness, createDefaultMockHalRuntime } from "../../src/harness/index.ts";
import { createCatalogueKnowledgeSource } from "../../src/knowledge/index.ts";
import { createFixtureMcpFetch } from "../../src/mcp/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { SESSION_HEADER, createWebHandler, type WebDeps, type WebMissionOptions, type WebMissionRuntime, type WebRequest, type WebResponse } from "../../src/web/api.ts";
import { buildConnectivityReport } from "../../src/views/index.ts";
import { buildExtension, defaultReferenceFiles, syntheticSource } from "../helpers/extensions.ts";

const TOKEN = "test-session-token-extensions-0123456789";
const PORT = 4321;
const CYBERMES = "mcp-server.cybermes";
const FIXTURE_SERVER = "mcp-server.odyssey-informational-fixture";
const NATIVE_PACK = "knowledge-pack.odyssey-native";
const CODE_REVIEW = "source-code-review";
const UNGUARDED = resolveRepo("fixtures/m2-code-review/case-01-unguarded");

function resolveRepo(relative: string): string {
  return join(process.cwd(), relative);
}

interface Response {
  readonly status: number;
  readonly body: any;
}

async function call(
  handle: (request: WebRequest) => Promise<WebResponse>,
  partial: { path: string; method?: "GET" | "POST"; query?: Record<string, string>; body?: unknown; withToken?: boolean },
): Promise<Response> {
  const response = await handle({
    method: partial.method ?? "GET",
    path: partial.path,
    query: partial.query ?? {},
    body: partial.body === undefined ? null : JSON.stringify(partial.body),
    headers: {
      host: `127.0.0.1:${PORT}`,
      "content-type": "application/json",
      ...(partial.withToken === false ? {} : { [SESSION_HEADER]: TOKEN }),
    },
  } as WebRequest);
  return { status: response.status, body: JSON.parse(response.body) };
}

function deps(store: MonolithStore, overrides: Partial<WebDeps> = {}): WebDeps {
  return {
    store,
    registry: createDefaultDomainRegistry(),
    allowedFixtureRoots: [],
    sessionToken: TOKEN,
    port: PORT,
    settingsStore: { load: () => ({ limits: null, defaultSal: false }), save: () => undefined },
    staticFiles: { "/": { body: "<!doctype html><title>odyssey</title>", contentType: "text/html" } },
    openMission: () => {
      throw new Error("this route must not open a mission runtime");
    },
    planFixtureDir: () => ({ ok: false, error: "not used" }),
    ...overrides,
  };
}

function enabledRuntime(store: MonolithStore, runtimeDir: string): void {
  const catalogue = createExtensionCatalogue({
    store,
    sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory: runtimeDir }),
  });
  for (const extensionId of [NATIVE_PACK, FIXTURE_SERVER]) {
    const installed = catalogue.install(extensionId);
    if (!installed.ok) throw new Error(installed.message);
    const enabled = catalogue.enable(extensionId);
    if (!enabled.ok) throw new Error(enabled.message);
  }
}

describe("extension catalogue routes", () => {
  test("every route requires the session token; nothing is served anonymously", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(deps(store));
    for (const path of ["/api/extensions", "/api/cognition/connectivity"]) {
      const anonymous = await call(handle, { path, withToken: false });
      expect(anonymous.status).toBe(403);
      expect(anonymous.body.code).toBe("session-token-required");
    }
    const anonymousPost = await call(handle, { path: "/api/extensions/install", method: "POST", body: { extensionId: NATIVE_PACK }, withToken: false });
    expect(anonymousPost.status).toBe(403);
  });

  test("without local source roots the catalogue is reported unavailable, never fabricated", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(deps(store));
    const response = await call(handle, { path: "/api/extensions" });
    expect(response.status).toBe(503);
    expect(response.body.ok).toBe(false);
    expect(response.body.code).toBe("extensions-unavailable");
    const install = await call(handle, { path: "/api/extensions/install", method: "POST", body: { extensionId: NATIVE_PACK } });
    expect(install.status).toBe(503);
    expect(store.listExtensions()).toEqual([]);
  });

  test("the catalogue lists available, installed and excluded extensions without leaking absolute paths", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-web-extensions-"));
    try {
      const store = new MonolithStore({ dbPath: ":memory:" });
      const handle = createWebHandler(
        deps(store, { extensionSourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory: runtimeDir }) }),
      );
      const listing = await call(handle, { path: "/api/extensions" });
      expect(listing.status).toBe(200);
      const extensions = listing.body.extensions;
      expect(extensions.available).toHaveLength(22);
      expect(extensions.installed).toEqual([]);
      // Coverage is derived from installed content only: nothing installed, nothing claimed.
      expect(extensions.knowledgeCoverage.references).toEqual([]);
      expect(extensions.knowledgeCoverage.knownGaps.length).toBeGreaterThan(0);
      expect(extensions.excluded.map((item: { extensionId: string }) => item.extensionId)).toEqual([CYBERMES]);
      expect(extensions.reviewedSources.length).toBeGreaterThanOrEqual(7);
      expect(JSON.stringify(extensions)).not.toContain(process.cwd());
      expect(JSON.stringify(extensions)).not.toContain(runtimeDir);

      const installed = await call(handle, { path: "/api/extensions/install", method: "POST", body: { extensionId: NATIVE_PACK } });
      expect(installed.status).toBe(200);
      expect(installed.body.ok).toBe(true);
      expect(installed.body.extensions.installed[0]).toMatchObject({ extensionId: NATIVE_PACK, activation: "disabled" });

      const enabled = await call(handle, { path: "/api/extensions/enable", method: "POST", body: { extensionId: NATIVE_PACK } });
      expect(enabled.status).toBe(200);
      expect(enabled.body.extensions.installed[0].activation).toBe("enabled");
      // The native pack holds three references; each is indexed with its heading topics.
      const coverage = enabled.body.extensions.knowledgeCoverage;
      expect(coverage.references).toHaveLength(3);
      expect(coverage.references.every((reference: { verified: boolean; topics: string[] }) => reference.verified && reference.topics.length > 0)).toBe(true);
      expect(coverage.scope.enabledOnly).toBe(true);

      const refused = await call(handle, { path: "/api/extensions/install", method: "POST", body: { extensionId: CYBERMES } });
      expect(refused.status).toBe(403);
      expect(refused.body.code).toBe("review-excluded");
      expect(refused.body.error).toContain("target interaction");

      const unknown = await call(handle, { path: "/api/extensions/enable", method: "POST", body: { extensionId: "skill.does-not-exist" } });
      expect(unknown.status).toBe(404);
      expect(unknown.body.code).toBe("not-installed");

      const malformed = await call(handle, { path: "/api/extensions/enable", method: "POST", body: { extensionId: "../etc/passwd" } });
      expect(malformed.status).toBe(400);
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  test("operator review is an explicit, attributable decision bound to the installed manifest; nothing approves itself", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-web-review-"));
    const store = new MonolithStore({ dbPath: ":memory:" });
    const OPERATOR = "skill.operator-local";
    const review = (body: unknown) => call(handle, { path: "/api/extensions/review", method: "POST", body });
    const installedEntry = (response: Response) => response.body.extensions.installed.find((entry: { extensionId: string }) => entry.extensionId === OPERATOR);
    let handle: (request: WebRequest) => Promise<WebResponse>;
    try {
      const skill = buildExtension(runtimeDir, join("extensions", OPERATOR), {
        extensionId: OPERATOR,
        type: "skill",
        files: defaultReferenceFiles("operator"),
        manifest: { source: syntheticSource({ kind: "operator", repository: "operator/local-notes" }) },
      });
      handle = createWebHandler(deps(store, { extensionSourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory: runtimeDir }) }));

      const installed = await call(handle, { path: "/api/extensions/install", method: "POST", body: { extensionId: OPERATOR } });
      expect(installed.status).toBe(200);
      expect(installedEntry(installed)).toMatchObject({
        activation: "disabled",
        lifecycle: "pending",
        reviewStatus: "pending",
        reviewOrigin: "operator-declared-pending",
        reviewInvalidatedByManifestChange: false,
      });
      // Inspection for review shows the inventory, licence, declared applicability and requested capabilities.
      expect(installedEntry(installed).files).toHaveLength(2);
      expect(installedEntry(installed).licence).toBe("MIT");
      expect(installedEntry(installed).capabilities).toEqual([]);
      expect(installedEntry(installed).applicability.missionFamilies).toBe("all");

      const enablePending = await call(handle, { path: "/api/extensions/enable", method: "POST", body: { extensionId: OPERATOR } });
      expect(enablePending.status).toBe(409);
      expect(enablePending.body.issues.map((issue: { code: string }) => issue.code)).toContain("review-not-approved");

      expect((await review({ extensionId: OPERATOR, decision: "approved", reviewer: "", summary: "Checked" })).status).toBe(400);
      expect((await review({ extensionId: OPERATOR, decision: "approved", reviewer: "Ada", summary: "Checked", execute: true })).status).toBe(400);
      expect((await review({ extensionId: "skill.not-installed", decision: "approved", reviewer: "Ada", summary: "Checked" })).status).toBe(404);
      expect((await review({ extensionId: "../etc/passwd", decision: "approved", reviewer: "Ada", summary: "Checked" })).status).toBe(400);
      expect(store.listExtensionReviews(OPERATOR)).toEqual([]);

      const approved = await review({ extensionId: OPERATOR, decision: "approved", reviewer: "Ada", summary: "Read every file", limitations: ["General guidance only"] });
      expect(approved.status).toBe(200);
      expect(approved.body.review).toMatchObject({ status: "approved", origin: "operator-decision" });
      expect(approved.body.review.decision.reviewer).toBe("Ada");
      expect(approved.body.review.decision.manifestHash).toBe(skill.manifestHash);
      // Approval alone activates nothing: enabling is a separate action.
      expect(installedEntry(approved)).toMatchObject({ activation: "disabled", lifecycle: "disabled" });

      const enabled = await call(handle, { path: "/api/extensions/enable", method: "POST", body: { extensionId: OPERATOR } });
      expect(enabled.status).toBe(200);
      expect(installedEntry(enabled).lifecycle).toBe("enabled");

      skill.writeManifest({ ...skill.manifest, source: { ...skill.manifest.source, revision: "1".repeat(40) } });
      const updated = await call(handle, { path: "/api/extensions/install", method: "POST", body: { extensionId: OPERATOR } });
      expect(updated.status).toBe(200);
      expect(installedEntry(updated)).toMatchObject({ activation: "disabled", lifecycle: "pending", reviewInvalidatedByManifestChange: true });

      const rejected = await review({ extensionId: OPERATOR, decision: "rejected", reviewer: "Ada", summary: "Revision changed" });
      expect(rejected.status).toBe(200);
      expect(installedEntry(rejected).lifecycle).toBe("rejected");
      const enableRejected = await call(handle, { path: "/api/extensions/enable", method: "POST", body: { extensionId: OPERATOR } });
      expect(enableRejected.status).toBe(409);
      expect(enableRejected.body.code).toBe("review-rejected");

      // A shipped extension keeps its repository review once installed, and an operator can still reject it explicitly.
      const shippedInstall = await call(handle, { path: "/api/extensions/install", method: "POST", body: { extensionId: "skill.owasp-security-terminology" } });
      expect(shippedInstall.status).toBe(200);
      expect(shippedInstall.body.extensions.installed.find((entry: { extensionId: string }) => entry.extensionId === "skill.owasp-security-terminology")).toMatchObject({
        reviewStatus: "approved",
        reviewOrigin: "manifest-declared",
        lifecycle: "disabled",
      });
      const shippedRejected = await review({ extensionId: "skill.owasp-security-terminology", decision: "rejected", reviewer: "Ada", summary: "Not wanted on this host" });
      expect(shippedRejected.status).toBe(200);
      expect(shippedRejected.body.review.status).toBe("rejected");

      expect(store.listExtensionReviews(OPERATOR).map((record) => record.decision)).toEqual(["approved", "rejected"]);
      expect(store.listExtensionEvents().some((event) => event.action === "review" && event.reasonCode === "review-approved")).toBe(true);
    } finally {
      store.close();
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});

describe("connectivity read model route", () => {
  test("without a mission the report is declared-only and states that nothing was observed", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(deps(store, { heuristicRegistry: createReasoningRegistry(createDefaultDomainRegistry()) }));
    const response = await call(handle, { path: "/api/cognition/connectivity" });
    expect(response.status).toBe(200);
    const report = response.body.cognition;
    expect(report.perspectives).toEqual(["architecture", "extension-dependencies", "runtime-participation", "context-composition", "provenance"]);
    expect(report.scope.runsInScope).toBe(0);
    expect(report.nodes.map((node: { id: string }) => node.id)).toContain("subsystem:ae35");
    expect(report.nodes.map((node: { id: string }) => node.id)).toContain("subsystem:hal");
    expect(report.edges.every((edge: { evidenceKind: string }) => edge.evidenceKind === "declared")).toBe(true);
    expect(report.acceptance.length).toBe(10);
    expect(report.limitations.length).toBeGreaterThan(0);

    const malformed = await call(handle, { path: "/api/cognition/connectivity", query: { state: "not-a-state" } });
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe("invalid-request");
  });

  test("after a real run the report carries observed runtime edges for that mission only", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-web-connectivity-"));
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      enabledRuntime(store, runtimeDir);
      const missionId = "web-connectivity-mission";
      const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId: missionId as never, allowedFixtureRoots: [resolveRepo("fixtures")] }));
      const harness = new OdysseyHarness({
        store,
        supervisor,
        registry: createDefaultDomainRegistry(),
        halRuntime: createDefaultMockHalRuntime(createDefaultDomainRegistry()),
        knowledgeSource: createCatalogueKnowledgeSource({ listExtensions: () => store.listExtensions() }),
      });
      const outcome = await harness.runAssessment({
        missionId: missionId as never,
        objective: "Offline secure-code review",
        domainId: CODE_REVIEW as never,
        domainRevision: "0.1",
        dcsVersion: "0.1",
        questionId: "trust-boundary-path",
        artifacts: [
          { sourceId: "review-contract.json", sourcePath: join(UNGUARDED, "review-contract.json"), artifactKind: "review-contract", mediaType: "application/json" },
          { sourceId: "source-file-app.py", sourcePath: join(UNGUARDED, "source-file-app.py"), artifactKind: "source-file", mediaType: "text/x-python" },
        ],
      } as never);
      expect(outcome.state).toBe("completed");

      const handle = createWebHandler(deps(store, { heuristicRegistry: createReasoningRegistry(createDefaultDomainRegistry()) }));
      const response = await call(handle, { path: "/api/cognition/connectivity", query: { mission: missionId } });
      expect(response.status).toBe(200);
      const report = response.body.cognition;
      expect(report.scope.missionId).toBe(missionId);
      expect(report.scope.runsInScope).toBe(1);
      const runtimeEdges = report.edges.filter((edge: { evidenceKind: string }) => edge.evidenceKind === "runtime-record");
      expect(runtimeEdges.length).toBeGreaterThan(0);
      expect(runtimeEdges.every((edge: { missionId: string; recordRefs: string[] }) => edge.missionId === missionId && edge.recordRefs.length > 0)).toBe(true);
      // The participation edge from the compiled context to HAL is observed, not merely declared.
      const participation = runtimeEdges.filter((edge: { id: string }) => edge.id.startsWith("part:"));
      expect(participation.map((edge: { to: string }) => edge.to)).toContain("subsystem:hal");
      expect(participation.every((edge: { state: string }) => edge.state === "observed")).toBe(true);
      const nodeIds = report.nodes.map((node: { id: string }) => node.id);
      expect(new Set(nodeIds).size).toBe(nodeIds.length);
      const edgeIds = report.edges.map((edge: { id: string }) => edge.id);
      expect(new Set(edgeIds).size).toBe(edgeIds.length);
      expect(JSON.parse(JSON.stringify(report))).toEqual(report);

      // A different mission sees none of those records.
      const other = buildConnectivityReport({ store, filters: { missionId: "mission-without-runs" } });
      expect(other.edges.filter((edge) => edge.evidenceKind === "runtime-record")).toEqual([]);
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});

describe("informational MCP routes", () => {
  function mcpDeps(store: MonolithStore, fixtureFetch: typeof fetch): WebDeps {
    return deps(store, {
      openMission: (missionId, options: WebMissionOptions) => {
        const base = createDefaultM0Policy({ missionId, allowedFixtureRoots: [resolveRepo("fixtures")] });
        const optedIn = options.informationalMcp !== null && options.informationalMcp !== undefined;
        const policy = optedIn
          ? {
              ...base,
              allowedCapabilities: [...base.allowedCapabilities, MCP_INFORMATIONAL_CAPABILITY],
              informationalEgress: { optIn: true, allowedHosts: ["127.0.0.1:48123"], allowedDataClasses: [MCP_INFORMATIONAL_DATA_CLASS] },
            }
          : base;
        const supervisor = new ChandraSupervisor(policy);
        const harness = new OdysseyHarness({
          store,
          supervisor,
          registry: createDefaultDomainRegistry(),
          halRuntime: createDefaultMockHalRuntime(createDefaultDomainRegistry()),
          mcpFetchImpl: fixtureFetch,
        });
        return {
          harness,
          halModel: null,
          halIsMock: true,
          salAvailable: false,
          allowedCapabilities: policy.allowedCapabilities,
        } satisfies WebMissionRuntime;
      },
    });
  }

  test("reads go through the mission's CHANDRA policy: disabled server, missing mission and approval are refused before transport", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-web-mcp-"));
    const store = new MonolithStore({ dbPath: ":memory:" });
    const fixture = createFixtureMcpFetch();
    try {
      enabledRuntime(store, runtimeDir);
      const handle = createWebHandler(
        mcpDeps(store, fixture.fetchImpl),
      );
      // Extension management routes need source roots; the MCP routes only need the lock entry.
      store.setExtensionActivation(FIXTURE_SERVER, "disabled");
      const disabled = await call(handle, {
        path: "/api/extensions/mcp-read",
        method: "POST",
        body: { extensionId: FIXTURE_SERVER, resourceUri: "odyssey-fixture://defensive-review/terminology", missionId: "web-mcp-mission" },
      });
      expect(disabled.status).toBe(404);
      expect(disabled.body.code).toBe("mission-not-found");

      store.createMission({ missionId: "web-mcp-mission" as never, title: "MCP", objective: "read", createdAt: "2026-12-15T00:00:00.000Z", updatedAt: "2026-12-15T00:00:00.000Z" });
      const inert = await call(handle, {
        path: "/api/extensions/mcp-read",
        method: "POST",
        body: { extensionId: FIXTURE_SERVER, resourceUri: "odyssey-fixture://defensive-review/terminology", missionId: "web-mcp-mission" },
      });
      expect(inert.status).toBe(502);
      expect(inert.body.code).toBe("mcp-server-disabled");
      expect(fixture.state.methods).toEqual([]);

      store.setExtensionActivation(FIXTURE_SERVER, "enabled");
      const unapproved = await call(handle, {
        path: "/api/extensions/mcp-read",
        method: "POST",
        body: { extensionId: FIXTURE_SERVER, resourceUri: "odyssey-fixture://defensive-review/not-approved", missionId: "web-mcp-mission" },
      });
      expect(unapproved.status).toBe(502);
      expect(unapproved.body.code).toBe("mcp-resource-not-approved");
      expect(fixture.state.methods).toEqual([]);

      const listing = await call(handle, { path: "/api/extensions/mcp-list", method: "POST", body: { extensionId: FIXTURE_SERVER, missionId: "web-mcp-mission" } });
      expect(listing.status).toBe(200);
      expect(listing.body.mcp.kind).toBe("list");
      expect(listing.body.mcp.server).toEqual({ name: "odyssey-informational-fixture", version: "1.0.0" });
      expect(listing.body.mcp.serverDeclaredTools).toBe(true);

      const read = await call(handle, {
        path: "/api/extensions/mcp-read",
        method: "POST",
        body: { extensionId: FIXTURE_SERVER, resourceUri: "odyssey-fixture://defensive-review/terminology", missionId: "web-mcp-mission" },
      });
      expect(read.status).toBe(200);
      expect(read.body.mcp.kind).toBe("read");
      expect(read.body.mcp.uri).toBe("odyssey-fixture://defensive-review/terminology");
      expect(typeof read.body.mcp.text).toBe("string");
      expect(fixture.state.methods).toEqual(["initialize", "notifications/initialized", "resources/list", "initialize", "notifications/initialized", "resources/read"]);
      expect(fixture.state.methods.some((method) => method.startsWith("tools/"))).toBe(false);
      const audits = store.listAudit("web-mcp-mission" as never);
      expect(audits.filter((audit) => audit.action === `mcp-list-resources:${FIXTURE_SERVER}` && audit.decision === "allow")).toHaveLength(1);
      expect(audits.filter((audit) => audit.action === `mcp-read-resource:${FIXTURE_SERVER}` && audit.decision === "allow")).toHaveLength(1);
      // Every informational exchange was separately authorized by the mission's CHANDRA policy.
      expect(audits.filter((audit) => audit.action === "egress:mcp.informational" && audit.decision === "allow").length).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
test("Settings file imports bind preview, review and activation to one version and reach opted-in cognition",async()=>{
  const { McpDesk } = await import("../../src/mcp/desk.ts");
  const { buildPolicyAndRuntime } = await import("../../src/cli/main.ts");
  const { createAdapterSalCritic } = await import("../../src/sal/index.ts");
  const { createDefaultMockHalAdapter } = await import("../../src/harness/index.ts");
  const { writeFileSync } = await import("node:fs");
  const runtime=mkdtempSync(join(tmpdir(),"settings-reference-"));
  const dbPath=join(runtime,"records.sqlite");
  const store=new MonolithStore({dbPath});
  const roots=resolveExtensionSourceRoots({runtimeDirectory:runtime});
  const fixture=createFixtureMcpFetch();
  const registry=createDefaultDomainRegistry(),allowedFixtureRoots=[resolveRepo("fixtures")];
  const handler=(locked=false)=>createWebHandler(deps(store,{extensionSourceRoots:roots,registry,allowedFixtureRoots,
    planFixtureDir:dir=>({ok:true,artifacts:["brand-reference","page"].map(artifactKind=>({
      sourceId:artifactKind+".json",sourcePath:join(dir,artifactKind+".json"),artifactKind,mediaType:"application/json"}))}),
    openMission(missionId,options){
      const policy=buildPolicyAndRuntime({missionId,store,allowedFixtureRoots,selection:{mode:"mock",configPath:null,config:null},
        sal:options.sal,knowledge:options.knowledge===true,informationalMcp:options.informationalMcp??null,deps:{mcpFetchImpl:fixture.fetchImpl}});
      const harness=new OdysseyHarness({...policy,store,registry,salCritic:createAdapterSalCritic(createDefaultMockHalAdapter(registry))});
      return {harness,halModel:null,halIsMock:true,salAvailable:true};
    },
    mcpDesk:new McpDesk({store,runtime,roots,locked,platform:"linux",home:runtime,env:{}})}));
  const handle=handler(), locked=handler(true);
  const post=(body:unknown,host=handle)=>call(host,{method:"POST",path:"/api/mcp-desk",body});
  const edit=(action:string,id:string,hash:string,host=handle)=>call(host,{method:"POST",path:"/api/extensions/"+action,
    body:{extensionId:id,expectedHash:hash,...(action==="review"?{decision:"approved",reviewer:"reviewer",summary:"Reviewed contents and scope."}:{})}});
  const skill={kind:"skill",name:"policy",domain:"phishing-website-analysis",text:"# Policy\nCheck timestamps. PRIVATE_NOTE"};
  const mcp={kind:"mcp",name:"terms",uris:["odyssey-fixture://defensive-review/terminology"],
    text:JSON.stringify({mcpServers:{terms:{url:"https://docs.example.org/mcp"}}})};
  const preview={action:"reference-preview",confirm:true};
  try {
    expect((await post({...preview,...skill},locked)).status).toBe(400);
    expect((await post({...preview,...skill,path:"other"})).status).toBe(400);
    expect((await post({...preview,...skill,confirm:false})).status).toBe(400);
    expect((await post({...preview,...skill,text:"x".repeat(65537)})).status).toBe(400);
    expect((await post({...preview,...mcp,text:'{"servers":{"terms":{"command":"forbidden"}}}'})).status).toBe(400);
    expect((await post({...preview,...mcp,text:'{"servers":{"terms":{"url":"https://cybermes.example.org/mcp"}}}'})).status).toBe(400);
    const pins=[];
    for (const ref of [skill,mcp]) {
      const plan=await post({...preview,...ref});
      expect(plan.status).toBe(200);
      expect(JSON.stringify(plan.body)).not.toContain("PRIVATE_NOTE");
      const {ticket,id}=plan.body.result;
      expect(store.getExtension(id)).toBeNull();
      const apply={...ref,action:"reference-import",ticket,confirm:true};
      const changed=ref.kind==="skill"?{...apply,text:"changed"}:{...apply,uris:[]};
      expect((await post(changed)).status).toBe(400);
      expect((await post(apply,handler())).status).toBe(400);
      const installed=await post(apply);
      expect(installed.status).toBe(200);
      expect((await post(apply)).status).toBe(400);
      const hash=installed.body.result.saved.hash;
      pins.push({id,hash});
      expect(store.getExtension(id)?.activation).toBe("disabled");
      expect((await edit("enable",id,hash)).status).toBe(409);
      expect((await edit("review",id,"stale")).status).toBe(409);
      expect((await call(handle,{method:"POST",path:"/api/extensions/enable",body:{extensionId:id}})).status).toBe(409);
      expect((await edit("review",id,hash,locked)).status).toBe(403);
      expect((await edit("review",id,hash)).status).toBe(200);
      expect((await edit("enable",id,hash)).status).toBe(200);
    }
    const [local,remote]=pins;
    const inspect={action:"reference-inspect",confirm:true,...local};
    expect((await post(inspect)).body.result.text).toBe(skill.text);
    expect((await post({...inspect,hash:"old"})).status).toBe(400);
    expect((await post({...inspect,...remote})).status).toBe(400);
    expect(JSON.stringify((await call(handle,{path:"/api/mcp-desk"})).body)).not.toContain("PRIVATE_NOTE");
    const options=async()=>(await call(handle,{path:"/api/run-options"})).body;
    expect((await options()).servers).toEqual([remote!.id]);
    expect((await options()).references).toBe(1);
    async function run(missionId:string,enabled:boolean,knowledge=true){
      const result=await call(handle,{path:"/api/runs",method:"POST",body:{
        missionId,domainId:skill.domain,fixtureDir:"m2-phishing/case-02-benign-login",sal:true,
        knowledge,informationalMcp:enabled?remote!.id:null}});
      expect(result.status).toBe(200);
      const snapshots=store.listContextSnapshots(missionId,result.body.runId);
      expect(snapshots.map(c=>c.consumer).sort()).toEqual(["hal","sal"]);
      for(const context of snapshots){
        const selected=context.knowledgeSelection?.included.map(r=>r.extensionId)??[];
        expect(selected.sort()).toEqual(enabled?[remote!.id,local!.id].sort():[]);
      }
    }
    await run("settings-no-opt-in",false,false);
    await run("settings-enabled",true);
    for(const {id,hash} of pins) {
      expect((await edit("disable",id,"stale")).status).toBe(409);
      expect((await edit("disable",id,hash)).status).toBe(200);
    }
    expect((await options()).servers).toEqual([]);
    expect((await options()).references).toBe(0);
    await run("settings-disabled",false);
    expect(fixture.state.methods).toEqual(["initialize","notifications/initialized","resources/read"]);
    writeFileSync(join(store.getExtension(local!.id)!.contentRoot,"SKILL.md"),"changed");
    expect((await post(inspect)).status).toBe(400);
    expect((await edit("enable",local!.id,local!.hash)).status).toBe(409);
  } finally {store.close();rmSync(runtime,{recursive:true,force:true});}
});
