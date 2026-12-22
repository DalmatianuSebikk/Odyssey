/**
 * M3.2B-3 version-pinned remote informational synchronization through the CLI.
 * Offline: the package host is an in-memory fake `fetchImpl` (the test network
 * tripwire stays armed). Synchronization is authorized per mission policy, so
 * every case names an existing mission and its audits land under that mission.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, type CliExecutionResult, type CliRuntimeDeps } from "../../src/cli/main.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { REMOTE_REVISION_B, tamperedFiles, upstreamPackage, type UpstreamOptions, type UpstreamPackage } from "../helpers/remote-package.ts";

const MISSION = "acme-review";
const ID = "skill.remote-notes";
const NOW = "2026-12-15T12:00:00.000Z";
const tempDirs: string[] = [];

type FetchImpl = NonNullable<CliRuntimeDeps["fetchImpl"]>;

interface Captured {
  readonly result: CliExecutionResult;
  readonly stdout: string;
  readonly stderr: string;
}

async function cli(args: readonly string[], deps?: CliRuntimeDeps): Promise<Captured> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const result = await runCli(
    args,
    {
      stdout: (text) => stdout.push(text),
      stderr: (text) => stderr.push(text),
      writeRaw: (text) => stdout.push(text),
    },
    deps,
  );
  return { result, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

function parseJson<T>(text: string): T {
  const start = text.indexOf("{");
  if (start < 0) throw new Error(`no JSON object in CLI output: ${text.slice(0, 200)}`);
  return JSON.parse(text.slice(start)) as T;
}

/** The JSON document of a `--json` invocation, whichever stream carried it. */
function document(captured: Captured): Record<string, unknown> {
  return parseJson<Record<string, unknown>>(captured.stdout.includes("{") ? captured.stdout : captured.stderr);
}

interface SyncReport {
  readonly ok: boolean;
  readonly extensionId: string;
  readonly revision: string;
  readonly version: string | null;
  readonly stage: string;
  readonly files: readonly { readonly path: string }[];
  readonly failure: { readonly code: string; readonly message: string } | null;
  readonly activation: string;
  readonly reviewStatus: string | null;
}

interface World {
  readonly dir: string;
  readonly dbPath: string;
  readonly pinPath: string;
  readonly calls: string[];
}

function tracked(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function upstream(options: UpstreamOptions = {}): UpstreamPackage {
  return upstreamPackage(tracked("odyssey-remote-upstream-"), options);
}

/** A fresh runtime directory with a database that holds one mission and nothing else. */
function createWorld(): World {
  const dir = tracked("odyssey-remote-sync-");
  const dbPath = join(dir, "odyssey.sqlite");
  const store = new MonolithStore({ dbPath });
  store.createMission({ missionId: MISSION, title: "Acme review", objective: "Review the synthetic service", createdAt: NOW, updatedAt: NOW });
  store.close();
  return { dir, dbPath, pinPath: join(dir, "pin.json"), calls: [] };
}

/** An in-memory package host serving the given packages under their pinned base URLs. */
function host(calls: string[], packages: readonly UpstreamPackage[], firstPackageFiles?: ReadonlyMap<string, Uint8Array>): FetchImpl {
  const serve = async (input: string | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push(url);
    for (const [index, item] of packages.entries()) {
      const base = item.pin.baseUrl;
      if (!url.startsWith(`${base}/`)) continue;
      const path = url.slice(base.length + 1);
      const body = (index === 0 ? firstPackageFiles : undefined)?.get(path) ?? item.files.get(path);
      if (body === undefined) return new Response(null, { status: 404 });
      return new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            controller.enqueue(body);
            controller.close();
          },
        }),
        { status: 200 },
      );
    }
    return new Response(null, { status: 404 });
  };
  return serve as FetchImpl;
}

function writePin(path: string, pin: UpstreamPackage["pin"]): void {
  writeFileSync(path, JSON.stringify(pin, null, 2));
}

function syncArgs(world: World, extra: readonly string[] = []): readonly string[] {
  return ["knowledge", "sync-remote", "--pin", world.pinPath, "--mission", MISSION, ...extra, "--db", world.dbPath, "--json"];
}

function extension(dbPath: string, extensionId: string): { version: string; activation: string } | null {
  const store = new MonolithStore({ dbPath });
  try {
    const entry = store.getExtension(extensionId);
    return entry === null ? null : { version: entry.version, activation: entry.activation };
  } finally {
    store.close();
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("knowledge sync-remote (M3.2B-3)", () => {
  test("a pinned package is synchronized under a named mission, installs pending review and needs an explicit approval", async () => {
    const source = upstream();
    const world = createWorld();
    writePin(world.pinPath, source.pin);
    const deps = { fetchImpl: host(world.calls, [source]) };

    const synced = await cli(syncArgs(world), deps);
    expect(synced.result.exitCode).toBe(0);
    const report = document(synced).sync as SyncReport;
    expect(report.ok).toBe(true);
    expect(report.extensionId).toBe(ID);
    expect(report.stage).toBe("installed");
    expect(report.version).toBe("1.0.0");
    expect(report.files.map((file) => file.path).sort()).toEqual(["GUIDE.md", "LICENSE", "manifest.json"]);
    expect(report.activation).toBe("disabled");
    expect(report.reviewStatus).toBe("pending");
    expect(report.failure).toBeNull();
    expect(world.calls.length).toBe(source.pin.files.length);
    expect(existsSync(join(world.dir, "extensions", ID, "manifest.json"))).toBe(true);
    expect(existsSync(join(world.dir, ".remote-sync"))).toBe(false);

    // Authorization decisions are persisted under the named mission.
    const store = new MonolithStore({ dbPath: world.dbPath });
    const audits = store.listAudit(MISSION);
    const egress = audits.filter((audit) => audit.category === "egress");
    const events = store.listExtensionEvents().map((event) => `${event.action}:${event.decision}:${event.reasonCode}`);
    store.close();
    expect(audits.length).toBe(source.pin.files.length * 2);
    expect(egress.length).toBe(source.pin.files.length);
    expect(egress.every((audit) => audit.decision === "allow" && audit.action === "egress:knowledge.sync-remote")).toBe(true);
    expect(events).toContain("install:allow:remote-sync-pending-review");

    // It cannot enable itself; only an attributable operator decision unlocks it.
    const refused = await cli(["addons", "enable", ID, "--db", world.dbPath, "--json"], deps);
    expect(refused.result.exitCode).toBe(1);
    expect(extension(world.dbPath, ID)?.activation).toBe("disabled");

    const approved = await cli([
      "addons", "review", ID,
      "--decision", "approved",
      "--reviewer", "cli-operator",
      "--summary", "Reviewed the pinned guide line by line",
      "--db", world.dbPath,
      "--json",
    ], deps);
    expect(approved.result.exitCode).toBe(0);
    const enabled = await cli(["addons", "enable", ID, "--db", world.dbPath, "--json"], deps);
    expect(enabled.result.exitCode).toBe(0);
    expect(extension(world.dbPath, ID)?.activation).toBe("enabled");
  });

  test("text output names the stage and the next review step", async () => {
    const source = upstream();
    const world = createWorld();
    writePin(world.pinPath, source.pin);

    const synced = await cli([...syncArgs(world).filter((arg) => arg !== "--json")], { fetchImpl: host(world.calls, [source]) });

    expect(synced.result.exitCode).toBe(0);
    expect(synced.stdout).toContain("stage: installed");
    expect(synced.stdout).toContain("review: pending");
    expect(synced.stdout).toContain(`Next: odyssey addons review ${ID} --decision approved`);
  });

  test("a missing pin or mission is refused before anything is fetched or created", async () => {
    const world = createWorld();
    const fresh = join(world.dir, "fresh.sqlite");

    const noPin = await cli(["knowledge", "sync-remote", "--mission", MISSION, "--db", fresh, "--json"]);
    expect(noPin.result.exitCode).toBe(1);
    expect(String(document(noPin).error)).toContain("requires --pin");
    expect(existsSync(fresh)).toBe(false);

    const noMission = await cli(["knowledge", "sync-remote", "--pin", world.pinPath, "--db", fresh, "--json"]);
    expect(noMission.result.exitCode).toBe(1);
    expect(String(document(noMission).error)).toContain("requires --mission");
    expect(existsSync(fresh)).toBe(false);
    expect(world.calls.length).toBe(0);
  });

  test("an unknown mission is refused before any request", async () => {
    const source = upstream();
    const world = createWorld();
    writePin(world.pinPath, source.pin);

    const result = await cli(["knowledge", "sync-remote", "--pin", world.pinPath, "--mission", "unrecorded", "--db", world.dbPath, "--json"], { fetchImpl: host(world.calls, [source]) });

    expect(result.result.exitCode).toBe(1);
    expect((document(result).result as { code: string }).code).toBe("mission-not-found");
    expect(world.calls.length).toBe(0);
    expect(existsSync(join(world.dir, "extensions"))).toBe(false);
  });

  test("a pin that is not immutable is refused as invalid", async () => {
    const source = upstream();
    const world = createWorld();
    writePin(world.pinPath, { ...source.pin, revision: "main" });

    const result = await cli(syncArgs(world), { fetchImpl: host(world.calls, [source]) });

    expect(result.result.exitCode).toBe(1);
    const payload = document(result);
    expect((payload.result as { code: string }).code).toBe("invalid-pin");
    expect(String(payload.error)).toContain("Invalid pin");
    expect(String(payload.error)).toContain("revision");
    expect(world.calls.length).toBe(0);
  });

  test("tampered content is reported and installs nothing", async () => {
    const source = upstream();
    const world = createWorld();
    writePin(world.pinPath, source.pin);

    const result = await cli(syncArgs(world), { fetchImpl: host(world.calls, [source], tamperedFiles(source, "GUIDE.md")) });

    expect(result.result.exitCode).toBe(1);
    expect((document(result).result as { code: string }).code).toBe("hash-mismatch");
    expect(existsSync(join(world.dir, "extensions", ID))).toBe(false);
    expect(extension(world.dbPath, ID)).toBeNull();
  });

  test("an older pinned version needs an explicit downgrade allowance", async () => {
    const newer = upstream({ version: "1.1.0" });
    const older = upstream({ version: "1.0.0", revision: REMOTE_REVISION_B });
    const world = createWorld();
    const deps = { fetchImpl: host(world.calls, [newer, older]) };

    writePin(world.pinPath, newer.pin);
    expect((await cli(syncArgs(world), deps)).result.exitCode).toBe(0);

    writePin(world.pinPath, older.pin);
    const refused = await cli(syncArgs(world), deps);
    expect(refused.result.exitCode).toBe(1);
    expect((document(refused).result as { code: string }).code).toBe("downgrade");
    expect(extension(world.dbPath, ID)?.version).toBe("1.1.0");

    const allowed = await cli(syncArgs(world, ["--allow-downgrade"]), deps);
    expect(allowed.result.exitCode).toBe(0);
    expect((document(allowed).sync as SyncReport).version).toBe("1.0.0");
  });
});
