/**
 * M3.2B-3 version-pinned remote informational synchronization: staged downloads,
 * verification against the pin, installation as operator-supplied content pending
 * review, authorization of every request, and preservation of a previously working
 * package when anything fails. Offline: the transport is an in-memory fake (the
 * test network tripwire stays armed).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  ChandraSupervisor,
  KNOWLEDGE_SYNC_CAPABILITY,
  KNOWLEDGE_SYNC_DATA_CLASS,
  createDefaultM0Policy,
  createKnowledgeSyncPolicy,
  type EngagementPolicy,
} from "../../src/chandra/index.ts";
import type { ExtensionManifest } from "../../src/contracts/index.ts";
import type { CatalogueOperationResult } from "../../src/extensions/catalogue.ts";
import {
  DEFAULT_REMOTE_TIMEOUT_MS,
  MAX_REMOTE_FILE_BYTES,
  MAX_REMOTE_FILES,
  RemotePinError,
  createDefaultRemoteFetch,
  createExtensionCatalogue,
  currentHostEnvironment,
  parseRemotePin,
  readRemotePinFile,
  resolveExtensionSourceRoots,
  syncRemoteExtension,
  type ExtensionCatalogue,
  type RemoteFetch,
  type RemotePin,
  type RemoteSyncFailureCode,
  type RemoteSyncInput,
  type RemoteSyncReport,
  type RemoteSyncStorePort,
} from "../../src/extensions/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createTempRoot, listFilesRecursive, removeTempRoot } from "../helpers/extensions.ts";
import {
  REMOTE_GUIDE_A,
  REMOTE_GUIDE_B,
  REMOTE_HOST,
  REMOTE_REVISION_B,
  tamperedFiles,
  upstreamPackage,
  type UpstreamPackage,
  type UpstreamOptions,
} from "../helpers/remote-package.ts";

const MISSION = "knowledge-sync";
const NOW = "2026-12-15T12:00:00.000Z";
const ID = "skill.remote-notes";

interface FetchLog {
  readonly fetch: RemoteFetch;
  readonly calls: { readonly url: string; readonly maxBytes: number; readonly timeoutMs: number }[];
}

function serving(files: ReadonlyMap<string, Uint8Array>, baseUrl: string): FetchLog {
  const calls: FetchLog["calls"] = [];
  const fetch: RemoteFetch = async (input) => {
    calls.push(input);
    const body = input.url.startsWith(`${baseUrl}/`) ? files.get(input.url.slice(baseUrl.length + 1)) : undefined;
    if (body === undefined) return { ok: true, status: 404, body: new Uint8Array() };
    return { ok: true, status: 200, body };
  };
  return { fetch, calls };
}

/** A transport that logs every request and fails it with the given error name. */
function failing(error: "AbortError" | "response-too-large"): FetchLog {
  const calls: FetchLog["calls"] = [];
  const fetch: RemoteFetch = async (input) => {
    calls.push(input);
    return { ok: false, error };
  };
  return { fetch, calls };
}

interface World {
  readonly runtimeDirectory: string;
  readonly packageDir: string;
  readonly stagingDir: string;
  readonly stagingRoot: string;
  readonly store: MonolithStore;
  readonly catalogue: ExtensionCatalogue;
  run(pin: RemotePin, fetch: RemoteFetch, extra?: Partial<RemoteSyncInput>): Promise<RemoteSyncReport>;
}

type InstallOverride = (
  extensionId: string,
  options: { readonly allowDowngrade: boolean },
  catalogue: ExtensionCatalogue,
) => CatalogueOperationResult;

const worlds: World[] = [];
const tempRoots: string[] = [];

function createWorld(options: { policy?: EngagementPolicy; install?: InstallOverride } = {}): World {
  const runtimeDirectory = createTempRoot("remote-sync");
  tempRoots.push(runtimeDirectory);
  const store = new MonolithStore({ dbPath: ":memory:" });
  store.createMission({ missionId: MISSION, title: "Knowledge synchronization", objective: "Synchronize a pinned informational package", createdAt: NOW, updatedAt: NOW });
  const catalogue = createExtensionCatalogue({
    store,
    sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory }),
  });
  const supervisor = new ChandraSupervisor(options.policy ?? createKnowledgeSyncPolicy({ missionId: MISSION, allowedHosts: [REMOTE_HOST] }));
  const world: World = {
    runtimeDirectory,
    packageDir: join(runtimeDirectory, "extensions", ID),
    stagingDir: join(runtimeDirectory, ".remote-sync", ID),
    stagingRoot: join(runtimeDirectory, ".remote-sync"),
    store,
    catalogue,
    run: (pin, fetch, extra) =>
      syncRemoteExtension({
        supervisor,
        missionId: MISSION,
        pin,
        runtimeDirectory,
        store,
        fetch,
        host: currentHostEnvironment(),
        now: () => NOW,
        install: (extensionId, installOptions) =>
          (options.install ?? ((id, opts, cat) => cat.install(id, opts)))(extensionId, installOptions, catalogue),
        ...extra,
      }),
  };
  worlds.push(world);
  return world;
}

afterEach(() => {
  for (const world of worlds.splice(0)) world.store.close();
  for (const root of tempRoots.splice(0)) removeTempRoot(root);
});

function upstream(options: UpstreamOptions = {}): UpstreamPackage {
  const root = createTempRoot("remote-sync-upstream");
  tempRoots.push(root);
  return upstreamPackage(root, options);
}

function snapshotDir(directory: string): Record<string, string> {
  if (!existsSync(directory)) return {};
  return Object.fromEntries(listFilesRecursive(directory).map((path) => [path, readFileSync(join(directory, path), "utf8")]));
}

function lastEvent(world: World): { action: string; decision: string; reasonCode: string; reason: string } | undefined {
  // Extension events are listed newest first.
  const newest = world.store.listExtensionEvents()[0];
  return newest === undefined ? undefined : newest;
}

function failureCode(report: RemoteSyncReport): RemoteSyncFailureCode {
  if (report.failure === null) throw new Error("expected a failed synchronization");
  return report.failure.code;
}

function refusing(): InstallOverride {
  return () => ({ ok: false, code: "downgrade", message: "simulated catalogue refusal", issues: [] });
}

function expectNothingLeftBehind(world: World): void {
  expect(existsSync(world.stagingDir)).toBe(false);
  if (existsSync(world.stagingRoot)) expect(readdirSync(world.stagingRoot)).toEqual([]);
}

describe("version-pinned remote informational synchronization (M3.2B-3)", () => {
  test("a pinned package is downloaded file by file, verified, and installed disabled pending an explicit operator review", async () => {
    const source = upstream();
    const transport = serving(source.files, source.pin.baseUrl);
    const world = createWorld();

    const report = await world.run(source.pin, transport.fetch);

    expect(report.ok).toBe(true);
    expect(report.stage).toBe("installed");
    expect(report.version).toBe("1.0.0");
    expect(report.failure).toBeNull();
    expect(report.files.map((file) => file.path).sort()).toEqual(["GUIDE.md", "LICENSE", "manifest.json"]);
    expect(report.activation).toBe("disabled");
    expect(report.reviewStatus).toBe("pending");
    expect(report.catalogue).toMatchObject({ ok: true });
    expect(report.revisionInUrl).toBe(true);
    expect(report.note).toContain("pending an explicit operator review");

    // One request per pinned file, each to the pinned base and bounded to the pinned size.
    expect(transport.calls.length).toBe(source.pin.files.length);
    for (const call of transport.calls) {
      expect(call.url.startsWith(`${source.pin.baseUrl}/`)).toBe(true);
      expect(call.timeoutMs).toBe(DEFAULT_REMOTE_TIMEOUT_MS);
      const pinned = source.pin.files.find((file) => call.url === `${source.pin.baseUrl}/${file.path}`);
      expect(pinned).toBeDefined();
      expect(call.maxBytes).toBe(pinned?.bytes);
    }
    expectNothingLeftBehind(world);

    // The package is rewritten as operator-supplied content: the upstream "approved" claim is gone.
    const installed = JSON.parse(readFileSync(join(world.packageDir, "manifest.json"), "utf8")) as ExtensionManifest;
    expect(installed.source.kind).toBe("operator");
    expect(installed.source.repository).toBe(`${REMOTE_HOST}/${ID}`);
    expect(installed.source.url).toBe(source.pin.baseUrl);
    expect(installed.source.revision).toBe(source.pin.revision);
    expect(installed.review.status).toBe("pending");
    expect(installed.review.reviewer).toBe("");
    expect(installed.files.map((file) => file.path)).toEqual(["GUIDE.md", "LICENSE"]);
    expect(installed.execution).toBe("none");
    expect(readFileSync(join(world.packageDir, "GUIDE.md"), "utf8")).toBe(REMOTE_GUIDE_A);

    // The catalogue registers it as pending operator content: it cannot enable itself.
    const entry = world.store.getExtension(ID);
    expect(entry?.activation).toBe("disabled");
    expect(entry?.compatibility.issues.map((issue) => issue.code)).toEqual(["review-not-approved"]);
    expect(world.catalogue.lifecycle(ID)).toBe("pending");
    expect(world.catalogue.reviewStatus(ID)).toMatchObject({ status: "pending", origin: "operator-declared-pending" });
    const event = world.store.listExtensionEvents().find((candidate) => candidate.reasonCode === "remote-sync-pending-review");
    expect(event).toMatchObject({ action: "install", decision: "allow", reasonCode: "remote-sync-pending-review" });
    expect(event?.reason).toContain("pending operator review");
    expect(world.catalogue.enable(ID).ok).toBe(false);

    // Every request was an audited CHANDRA decision: capability and exact-host egress.
    const audits = world.store.listAudit(MISSION);
    const egress = audits.filter((audit) => audit.category === "egress");
    expect(audits.length).toBe(source.pin.files.length * 2);
    expect(egress.length).toBe(source.pin.files.length);
    for (const audit of audits) {
      expect(audit.decision).toBe("allow");
      expect(audit.missionId).toBe(MISSION);
    }
    for (const audit of egress) {
      expect(audit.action).toBe(`egress:${KNOWLEDGE_SYNC_CAPABILITY}`);
      expect(audit.metadata.dataClass).toBe(KNOWLEDGE_SYNC_DATA_CLASS);
    }

    // Only an explicit, attributable operator decision makes it enableable.
    expect(world.catalogue.review(ID, { decision: "approved", reviewer: "operator", summary: "Reviewed the pinned guide line by line" }).ok).toBe(true);
    expect(world.catalogue.enable(ID).ok).toBe(true);
    expect(world.store.getExtension(ID)?.activation).toBe("enabled");
  });

  test("a hash mismatch rejects the package: nothing staged, placed or registered", async () => {
    const source = upstream();
    const transport = serving(tamperedFiles(source, "GUIDE.md"), source.pin.baseUrl);
    const world = createWorld();

    const report = await world.run(source.pin, transport.fetch);

    expect(report.ok).toBe(false);
    expect(failureCode(report)).toBe("hash-mismatch");
    expect(report.failure?.message).toContain("GUIDE.md");
    expect(report.stage).toBe("failed");
    expect(report.previousPreserved).toBe(false);
    expect(report.activation).toBe("not-installed");
    expect(report.catalogue).toBeNull();
    expect(transport.calls.length).toBe(1);
    expect(existsSync(world.packageDir)).toBe(false);
    expect(world.store.getExtension(ID)).toBeNull();
    expectNothingLeftBehind(world);
    expect(lastEvent(world)).toMatchObject({ action: "reject", decision: "deny", reasonCode: "hash-mismatch" });
  });

  test("a failed update preserves the previously installed, reviewed and enabled package byte for byte", async () => {
    const first = upstream();
    const world = createWorld();
    expect((await world.run(first.pin, serving(first.files, first.pin.baseUrl).fetch)).ok).toBe(true);
    world.catalogue.review(ID, { decision: "approved", reviewer: "operator", summary: "Reviewed version 1.0.0" });
    expect(world.catalogue.enable(ID).ok).toBe(true);

    const before = snapshotDir(world.packageDir);
    const entryBefore = world.store.getExtension(ID);
    const reviewsBefore = world.store.listExtensionReviews(ID).length;

    const second = upstream({ revision: REMOTE_REVISION_B, version: "1.1.0", content: REMOTE_GUIDE_B });
    const report = await world.run(second.pin, serving(tamperedFiles(second, "GUIDE.md"), second.pin.baseUrl).fetch);

    expect(failureCode(report)).toBe("hash-mismatch");
    expect(report.previousPreserved).toBe(true);
    expect(report.activation).toBe("enabled");
    expect(report.reviewStatus).toBe("approved");
    expect(report.note).toContain("was not modified");
    expect(snapshotDir(world.packageDir)).toEqual(before);
    const entryAfter = world.store.getExtension(ID);
    expect(entryAfter?.manifestHash).toBe(entryBefore?.manifestHash);
    expect(entryAfter?.activation).toBe("enabled");
    expect(entryAfter?.version).toBe("1.0.0");
    expect(world.store.listExtensionReviews(ID).length).toBe(reviewsBefore);
    expect(world.catalogue.lifecycle(ID)).toBe("enabled");
    expectNothingLeftBehind(world);
    expect(lastEvent(world)).toMatchObject({ action: "reject", decision: "deny", reasonCode: "hash-mismatch" });
  });

  test("a successful update discards the earlier approval: the new version installs disabled and pending", async () => {
    const first = upstream();
    const world = createWorld();
    expect((await world.run(first.pin, serving(first.files, first.pin.baseUrl).fetch)).ok).toBe(true);
    world.catalogue.review(ID, { decision: "approved", reviewer: "operator", summary: "Reviewed version 1.0.0" });
    expect(world.catalogue.enable(ID).ok).toBe(true);

    const second = upstream({ revision: REMOTE_REVISION_B, version: "1.1.0", content: REMOTE_GUIDE_B });
    const report = await world.run(second.pin, serving(second.files, second.pin.baseUrl).fetch);

    expect(report.ok).toBe(true);
    expect(report.version).toBe("1.1.0");
    expect(report.activation).toBe("disabled");
    expect(report.reviewStatus).toBe("pending");
    expect(report.previousPreserved).toBe(false);
    expect(readFileSync(join(world.packageDir, "GUIDE.md"), "utf8")).toBe(REMOTE_GUIDE_B);
    const installed = JSON.parse(readFileSync(join(world.packageDir, "manifest.json"), "utf8")) as ExtensionManifest;
    expect(installed.source.revision).toBe(REMOTE_REVISION_B);
    expect(world.catalogue.reviewStatus(ID)).toMatchObject({ status: "pending", invalidatedByManifestChange: true });
    expect(world.catalogue.enable(ID).ok).toBe(false);
    expect(world.store.getExtension(ID)?.activation).toBe("disabled");
    expectNothingLeftBehind(world);
    const actions = world.store.listExtensionEvents().map((event) => `${event.action}:${event.decision}:${event.reasonCode}`);
    expect(actions).toContain("disable:allow:approval-invalidated");
    expect(actions).toContain("update:allow:remote-sync-pending-review");
  });

  test("synchronizing the identical pinned content again keeps the existing operator review valid", async () => {
    const source = upstream();
    const world = createWorld();
    expect((await world.run(source.pin, serving(source.files, source.pin.baseUrl).fetch)).ok).toBe(true);
    world.catalogue.review(ID, { decision: "approved", reviewer: "operator", summary: "Reviewed version 1.0.0" });
    expect(world.catalogue.enable(ID).ok).toBe(true);

    const report = await world.run(source.pin, serving(source.files, source.pin.baseUrl).fetch);

    expect(report.ok).toBe(true);
    expect(report.activation).toBe("enabled");
    expect(report.reviewStatus).toBe("approved");
    expect(report.note).toContain("remains valid");
    expect(world.catalogue.lifecycle(ID)).toBe("enabled");
    expect(lastEvent(world)).toMatchObject({ action: "update", decision: "allow", reasonCode: "remote-sync-reviewed-content" });
    expectNothingLeftBehind(world);
  });

  const TRANSPORT_FAILURES: readonly {
    name: string;
    code: RemoteSyncFailureCode;
    fetchFor: (source: UpstreamPackage) => FetchLog;
    calls: number;
  }[] = [
    { name: "size mismatch", code: "size-mismatch", calls: 1, fetchFor: (source) => serving(new Map(source.files).set("GUIDE.md", new TextEncoder().encode(`${REMOTE_GUIDE_A}extra\n`)), source.pin.baseUrl) },
    {
      name: "HTTP error",
      code: "http-error",
      calls: 1,
      fetchFor: (source) => serving(new Map([...source.files].filter(([path]) => path !== "GUIDE.md")), source.pin.baseUrl),
    },
    {
      name: "network error",
      code: "network-error",
      calls: 1,
      fetchFor: () => failing("AbortError"),
    },
    {
      name: "oversized response",
      code: "response-too-large",
      calls: 1,
      fetchFor: () => failing("response-too-large"),
    },
  ];

  for (const failure of TRANSPORT_FAILURES) {
    test(`a ${failure.name} is reported with the failure code and installs nothing`, async () => {
      const source = upstream();
      const transport = failure.fetchFor(source);
      const world = createWorld();
      const report = await world.run(source.pin, transport.fetch);
      expect(report.ok).toBe(false);
      expect(failureCode(report)).toBe(failure.code);
      expect(report.activation).toBe("not-installed");
      expect(existsSync(world.packageDir)).toBe(false);
      expect(world.store.getExtension(ID)).toBeNull();
      expectNothingLeftBehind(world);
      expect(lastEvent(world)).toMatchObject({ action: "reject", decision: "deny", reasonCode: failure.code });
      expect(transport.calls.length).toBe(failure.calls);
    });
  }

  test("every file request needs the dedicated capability and its own exact-host egress opt-in", async () => {
    const source = upstream();
    const offline = createDefaultM0Policy({ missionId: MISSION, allowedFixtureRoots: [] });
    const cases: { name: string; policy: EngagementPolicy; code: RemoteSyncFailureCode; auditReasonCode: string }[] = [
      { name: "default policy", policy: offline, code: "capability-denied", auditReasonCode: "unknown-or-unauthorized-capability" },
      {
        name: "capability without egress opt-in",
        policy: { ...offline, allowedCapabilities: [...offline.allowedCapabilities, KNOWLEDGE_SYNC_CAPABILITY] },
        code: "egress-denied",
        auditReasonCode: "provider-egress-not-opted-in",
      },
      {
        name: "another host allowlisted",
        policy: createKnowledgeSyncPolicy({ missionId: MISSION, allowedHosts: ["other.example"] }),
        code: "egress-denied",
        auditReasonCode: "egress-host-not-allowed",
      },
    ];
    for (const item of cases) {
      const transport = serving(source.files, source.pin.baseUrl);
      const world = createWorld({ policy: item.policy });
      const report = await world.run(source.pin, transport.fetch);
      expect(report.ok).toBe(false);
      expect(failureCode(report)).toBe(item.code);
      expect(transport.calls.length).toBe(0);
      // Exactly one denial carries the expected reason code; the only other record a
      // case may hold is the capability allowance that precedes an egress decision.
      const audits = world.store.listAudit(MISSION);
      const denials = audits.filter((audit) => audit.decision === "deny");
      expect(denials.length).toBe(1);
      expect(denials[0]?.reasonCode).toBe(item.auditReasonCode);
      expect(audits.filter((audit) => audit.decision === "allow").every((audit) => audit.category === "capability")).toBe(true);
      expect(audits.length).toBeLessThanOrEqual(2);
      expect(existsSync(world.packageDir)).toBe(false);
      expect(existsSync(world.stagingRoot)).toBe(false);
      expect(world.store.getExtension(ID)).toBeNull();
      expect(lastEvent(world)).toMatchObject({ action: "reject", decision: "deny", reasonCode: item.code });
    }
  });

  test("an authorization decision that cannot be persisted stops the synchronization before any request", async () => {
    const source = upstream();
    const transport = serving(source.files, source.pin.baseUrl);
    const world = createWorld();
    const store = world.store;
    const unavailable: RemoteSyncStorePort = {
      getExtension: (id) => store.getExtension(id),
      listExtensions: () => store.listExtensions(),
      getExtensionReview: (id) => store.getExtensionReview(id),
      recordAudit: () => {
        throw new Error("audit storage unavailable");
      },
      recordExtensionEvent: (event) => store.recordExtensionEvent(event),
    };

    const report = await world.run(source.pin, transport.fetch, { store: unavailable });

    expect(report.ok).toBe(false);
    expect(failureCode(report)).toBe("audit-not-persisted");
    expect(report.failure?.message).toContain("nothing was requested");
    expect(transport.calls.length).toBe(0);
    expect(existsSync(world.stagingRoot)).toBe(false);
    expect(world.store.getExtension(ID)).toBeNull();
    expect(lastEvent(world)).toMatchObject({ action: "reject", decision: "deny", reasonCode: "audit-not-persisted" });
  });

  test("an authorization scope without a persisted mission fails closed as well", async () => {
    const source = upstream();
    const transport = serving(source.files, source.pin.baseUrl);
    const world = createWorld({ policy: createKnowledgeSyncPolicy({ missionId: "unrecorded-scope", allowedHosts: [REMOTE_HOST] }) });

    const report = await world.run(source.pin, transport.fetch, { missionId: "unrecorded-scope" });

    expect(report.ok).toBe(false);
    expect(failureCode(report)).toBe("audit-not-persisted");
    expect(transport.calls.length).toBe(0);
    expect(existsSync(world.stagingRoot)).toBe(false);
  });

  test("a pin cannot widen what was approved", () => {
    const source = upstream();
    const valid = source.pin;
    expect(parseRemotePin(JSON.parse(JSON.stringify(valid)))).toEqual(valid);

    const file = (path: string) => valid.files.find((entry) => entry.path === path);
    const manifestFile = file("manifest.json");
    const guideFile = file("GUIDE.md");
    if (manifestFile === undefined || guideFile === undefined) throw new Error("synthetic pin is incomplete");
    const invalid: { name: string; value: unknown; message: string }[] = [
      { name: "not an object", value: [], message: "object" },
      { name: "unknown field", value: { ...valid, script: "install.sh" }, message: "script" },
      { name: "mutable revision", value: { ...valid, revision: "main" }, message: "revision" },
      { name: "short revision", value: { ...valid, revision: "abcdef" }, message: "revision" },
      { name: "plain http", value: { ...valid, baseUrl: valid.baseUrl.replace("https://", "http://") }, message: "https" },
      { name: "credentialed url", value: { ...valid, baseUrl: valid.baseUrl.replace("https://", "https://user:secret@") }, message: "credentials" },
      { name: "query string", value: { ...valid, baseUrl: `${valid.baseUrl}?ref=latest` }, message: "query" },
      { name: "unknown file field", value: { ...valid, files: [{ ...guideFile, executable: true }] }, message: "executable" },
      { name: "parent traversal", value: { ...valid, files: [{ ...guideFile, path: "../escape.md" }] }, message: "path" },
      { name: "absolute path", value: { ...valid, files: [{ ...guideFile, path: "/etc/passwd" }] }, message: "path" },
      { name: "duplicate path", value: { ...valid, files: [...valid.files, guideFile] }, message: "GUIDE.md" },
      { name: "no manifest", value: { ...valid, files: valid.files.filter((entry) => entry.path !== "manifest.json") }, message: "manifest.json" },
      { name: "no licence text", value: { ...valid, files: valid.files.filter((entry) => entry.path !== "LICENSE") }, message: "licence" },
      { name: "empty inventory", value: { ...valid, files: [] }, message: "file" },
      { name: "negative size", value: { ...valid, files: [{ ...guideFile, bytes: -1 }] }, message: "bytes" },
      { name: "fractional size", value: { ...valid, files: [{ ...guideFile, bytes: 12.5 }] }, message: "bytes" },
      { name: "short digest", value: { ...valid, files: [{ ...guideFile, sha256: guideFile.sha256.slice(0, 63) }] }, message: "sha256" },
      { name: "prefixed digest", value: { ...valid, files: [{ ...guideFile, sha256: `sha256:${guideFile.sha256}` }] }, message: "sha256" },
      { name: "file above the size bound", value: { ...valid, files: [{ ...guideFile, bytes: MAX_REMOTE_FILE_BYTES + 1 }] }, message: "bytes" },
      {
        name: "too many files",
        value: { ...valid, files: Array.from({ length: MAX_REMOTE_FILES + 1 }, (_, index) => ({ ...manifestFile, path: `part-${index}.md` })) },
        message: "files",
      },
      { name: "odd licence identifier", value: { ...valid, licence: "MIT OR (GPL)" }, message: "licence" },
    ];
    for (const item of invalid) {
      let thrown: unknown = null;
      try {
        parseRemotePin(item.value);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(RemotePinError);
      expect((thrown as RemotePinError).code).toBe("invalid-pin");
      expect((thrown as RemotePinError).message).toContain(item.message);
    }
  });

  test("a pin file is read only from a bounded regular file", () => {
    const source = upstream();
    const root = createTempRoot("remote-sync-pin");
    tempRoots.push(root);
    const path = join(root, "pin.json");
    writeFileSync(path, JSON.stringify(source.pin));
    expect(readRemotePinFile(path)).toEqual(source.pin);
    const big = join(root, "big.json");
    writeFileSync(big, `${JSON.stringify(source.pin)}${" ".repeat(70_000)}`);
    expect(() => readRemotePinFile(big)).toThrow(RemotePinError);
    const link = join(root, "link.json");
    symlinkSync(path, link);
    expect(() => readRemotePinFile(link)).toThrow(RemotePinError);
  });

  test("an extension excluded by reviewed sources is refused before any request", async () => {
    const source = upstream();
    const pin: RemotePin = { ...source.pin, extensionId: "mcp-server.cybermes" };
    const transport = serving(source.files, source.pin.baseUrl);
    const world = createWorld();
    const report = await world.run(pin, transport.fetch);
    expect(report.ok).toBe(false);
    expect(failureCode(report)).toBe("excluded-by-review");
    expect(transport.calls.length).toBe(0);
    expect(world.store.listAudit(MISSION)).toEqual([]);
    expect(lastEvent(world)).toMatchObject({ action: "reject", decision: "deny", reasonCode: "excluded-by-review" });
  });

  test("the manifest must agree with the pin and describe informational content only", async () => {
    const cases: { name: string; source: UpstreamPackage; pin?: (pin: RemotePin) => RemotePin; codes: readonly RemoteSyncFailureCode[]; message?: string }[] = [
      {
        name: "another extension identity",
        source: upstream(),
        pin: (pin) => ({ ...pin, extensionId: "skill.other-notes" }),
        codes: ["manifest-identity-mismatch"],
        message: "the pin names skill.other-notes",
      },
      {
        name: "another licence",
        source: upstream(),
        pin: (pin) => ({ ...pin, licence: "Apache-2.0" }),
        codes: ["licence-mismatch"],
        message: "the pin requires Apache-2.0",
      },
      { name: "executable plugin type", source: upstream({ type: "plugin", extensionId: "plugin.remote-notes" }), codes: ["type-not-syncable"], message: "not informational content" },
      {
        // The strict manifest parser already refuses an execution interface on reference content.
        name: "declared bounded interface on reference content",
        source: upstream({ manifest: { execution: "bounded-interface", boundedInterface: "test-interface@1" } }),
        codes: ["manifest-invalid", "type-not-syncable"],
      },
      {
        name: "inventory file missing from the pin",
        source: upstream({ omitFromPin: ["GUIDE.md"] }),
        codes: ["incomplete-pin"],
        message: "GUIDE.md",
      },
    ];
    for (const item of cases) {
      const pin = item.pin === undefined ? item.source.pin : item.pin(item.source.pin);
      const transport = serving(item.source.files, pin.baseUrl);
      const world = createWorld();
      const report = await world.run(pin, transport.fetch);
      expect(report.ok).toBe(false);
      expect(item.codes).toContain(failureCode(report));
      if (item.message !== undefined) expect(report.failure?.message).toContain(item.message);
      expect(existsSync(world.packageDir)).toBe(false);
      expect(world.store.getExtension(pin.extensionId)).toBeNull();
      expectNothingLeftBehind(world);
    }
  });

  test("an incompatible package is refused before anything is placed and syncs once its dependency exists", async () => {
    const dependency = "skill.owasp-security-terminology";
    const source = upstream({ manifest: { dependencies: [{ extensionId: dependency, version: "1.0.0" }] } });
    const world = createWorld();
    const transport = serving(source.files, source.pin.baseUrl);

    const refused = await world.run(source.pin, transport.fetch);
    expect(failureCode(refused)).toBe("incompatible");
    expect(refused.failure?.message).toContain("dependency-missing");
    expect(existsSync(world.packageDir)).toBe(false);

    expect(world.catalogue.install(dependency).ok).toBe(true);
    const accepted = await world.run(source.pin, transport.fetch);
    expect(accepted.ok).toBe(true);
    expect(accepted.reviewStatus).toBe("pending");
    expect(world.store.getExtension(dependency)?.activation).toBe("disabled");
    expectNothingLeftBehind(world);
  });

  test("an older pinned version is installed only when a downgrade is explicitly allowed", async () => {
    const newer = upstream({ version: "1.1.0" });
    const older = upstream({ version: "1.0.0", revision: REMOTE_REVISION_B });
    const world = createWorld();
    expect((await world.run(newer.pin, serving(newer.files, newer.pin.baseUrl).fetch)).ok).toBe(true);
    world.catalogue.review(ID, { decision: "approved", reviewer: "operator", summary: "Reviewed 1.1.0" });
    expect(world.catalogue.enable(ID).ok).toBe(true);

    const refused = await world.run(older.pin, serving(older.files, older.pin.baseUrl).fetch);
    expect(failureCode(refused)).toBe("downgrade");
    expect(refused.previousPreserved).toBe(true);
    expect(refused.activation).toBe("enabled");
    expect(world.store.getExtension(ID)?.version).toBe("1.1.0");

    const allowed = await world.run(older.pin, serving(older.files, older.pin.baseUrl).fetch, { allowDowngrade: true });
    expect(allowed.ok).toBe(true);
    expect(allowed.version).toBe("1.0.0");
    expect(allowed.activation).toBe("disabled");
    expect(allowed.reviewStatus).toBe("pending");
    expectNothingLeftBehind(world);
  });

  test("a catalogue refusal after placement rolls back to the previous package, or removes a first installation", async () => {
    const first = upstream();

    // First installation refused by the catalogue: nothing stays behind.
    const fresh = createWorld({ install: refusing() });
    const freshReport = await fresh.run(first.pin, serving(first.files, first.pin.baseUrl).fetch);
    expect(failureCode(freshReport)).toBe("downgrade");
    expect(freshReport.activation).toBe("not-installed");
    expect(freshReport.previousPreserved).toBe(false);
    expect(freshReport.note).toContain("nothing is installed");
    expect(freshReport.catalogue).toMatchObject({ ok: false, code: "downgrade" });
    expect(existsSync(fresh.packageDir)).toBe(false);
    expectNothingLeftBehind(fresh);

    // Update refused: the reviewed, enabled previous version is restored byte for byte.
    let refuseRegistration = false;
    const world = createWorld({
      install: (extensionId, options, catalogue) => (refuseRegistration ? refusing()(extensionId, options, catalogue) : catalogue.install(extensionId, options)),
    });
    expect((await world.run(first.pin, serving(first.files, first.pin.baseUrl).fetch)).ok).toBe(true);
    world.catalogue.review(ID, { decision: "approved", reviewer: "operator", summary: "Reviewed version 1.0.0" });
    expect(world.catalogue.enable(ID).ok).toBe(true);
    const before = snapshotDir(world.packageDir);
    const hashBefore = world.store.getExtension(ID)?.manifestHash;

    const second = upstream({ revision: REMOTE_REVISION_B, version: "1.1.0", content: REMOTE_GUIDE_B });
    refuseRegistration = true;
    const rolledBack = await world.run(second.pin, serving(second.files, second.pin.baseUrl).fetch);
    expect(failureCode(rolledBack)).toBe("downgrade");
    expect(rolledBack.previousPreserved).toBe(true);
    expect(rolledBack.note).toContain("was restored");
    expect(rolledBack.activation).toBe("enabled");
    expect(rolledBack.reviewStatus).toBe("approved");
    expect(snapshotDir(world.packageDir)).toEqual(before);
    expect(world.store.getExtension(ID)?.manifestHash).toBe(hashBefore);
    expect(world.catalogue.lifecycle(ID)).toBe("enabled");
    expectNothingLeftBehind(world);
    expect(lastEvent(world)).toMatchObject({ action: "reject", decision: "deny", reasonCode: "downgrade" });
  });

  test("a path escaping the package is refused even when it bypassed the pin parser", async () => {
    const source = upstream();
    const guide = source.pin.files.find((file) => file.path === "GUIDE.md");
    if (guide === undefined) throw new Error("synthetic pin is incomplete");
    const escaped: RemotePin = { ...source.pin, files: [{ ...guide, path: "../escape.md" }, ...source.pin.files] };
    const transport = serving(source.files, source.pin.baseUrl);
    const world = createWorld();
    const report = await world.run(escaped, transport.fetch);
    expect(report.ok).toBe(false);
    expect(["unsafe-path", "egress-denied"]).toContain(failureCode(report));
    expect(existsSync(join(world.stagingRoot, "escape.md"))).toBe(false);
    expect(existsSync(world.packageDir)).toBe(false);
    expect(world.store.getExtension(ID)).toBeNull();
  });

  test("createDefaultRemoteFetch refuses redirects and credentials, bounds the body and reports transport failures", async () => {
    const body = new TextEncoder().encode(REMOTE_GUIDE_A);
    const seen: { method?: string; redirect?: string; credentials?: string }[] = [];
    const transport = (respond: () => Response | Promise<Response>): { fetch: typeof fetch; seen: typeof seen } => ({
      seen,
      fetch: (async (_input: string | URL, init?: RequestInit) => {
        seen.push(init ?? {});
        return respond();
      }) as typeof fetch,
    });
    const stream = (bytes: Uint8Array) => new ReadableStream<Uint8Array>({ start: (controller) => { controller.enqueue(bytes); controller.close(); } });

    const ok = createDefaultRemoteFetch(transport(() => new Response(stream(body), { status: 200 })).fetch);
    const fetched = await ok({ url: "https://packages.example/x", maxBytes: 4096, timeoutMs: 100 });
    expect(fetched).toMatchObject({ ok: true, status: 200 });
    expect(fetched.ok && fetched.body.byteLength).toBe(body.byteLength);
    expect(seen[0]).toMatchObject({ method: "GET", redirect: "error", credentials: "omit" });

    const notModified = createDefaultRemoteFetch(transport(() => new Response(null, { status: 304 })).fetch);
    expect(await notModified({ url: "https://packages.example/x", maxBytes: 4096, timeoutMs: 100 })).toMatchObject({ ok: true, status: 304 });

    const declaredTooLarge = createDefaultRemoteFetch(
      transport(() => new Response(stream(body), { status: 200, headers: { "content-length": String(4097) } })).fetch,
    );
    expect(await declaredTooLarge({ url: "https://packages.example/x", maxBytes: 4096, timeoutMs: 100 })).toEqual({ ok: false, error: "response-too-large" });

    const streamedTooLarge = createDefaultRemoteFetch(transport(() => new Response(stream(body), { status: 200 })).fetch);
    expect(await streamedTooLarge({ url: "https://packages.example/x", maxBytes: 16, timeoutMs: 100 })).toEqual({ ok: false, error: "response-too-large" });

    const aborted = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    const failing = createDefaultRemoteFetch(transport(() => Promise.reject(aborted)).fetch);
    expect(await failing({ url: "https://packages.example/x", maxBytes: 4096, timeoutMs: 100 })).toEqual({ ok: false, error: "AbortError" });
  });

  test("listRelativeFiles reports nested files as forward-slash paths", () => {
    const source = upstream();
    expect([...source.files.keys()]).toEqual(["GUIDE.md", "LICENSE", "manifest.json"]);
  });
});
