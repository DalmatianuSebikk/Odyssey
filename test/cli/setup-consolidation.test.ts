/**
 * M3.2B-3 installation consolidation through the CLI, in isolated temporary
 * directories: configuration initialisation (provider profile, HAL/SAL context
 * profiles), explicit knowledge and MCP selection, the optional pinned remote
 * synchronization and the final health report. Offline: the only remote party is
 * an in-memory fake package host injected through `fetchImpl` (the test network
 * tripwire stays armed). Existing configuration is never overwritten.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, type CliExecutionResult, type CliRuntimeDeps } from "../../src/cli/main.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { buildExtension, defaultReferenceFiles, syntheticSource } from "../helpers/extensions.ts";
import { tamperedFiles, upstreamPackage, type UpstreamOptions, type UpstreamPackage } from "../helpers/remote-package.ts";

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

function tracked(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface SetupReport {
  readonly offline: boolean;
  readonly changed: boolean;
  readonly database: { readonly path: string; readonly created: boolean };
  readonly verification: { readonly verified: number; readonly failed: readonly unknown[] };
  readonly knowledgeCatalogue: {
    readonly installed: readonly string[];
    readonly alreadyInstalled: readonly string[];
    readonly enabled: readonly string[];
    readonly failed: readonly { readonly extensionId: string; readonly code: string; readonly message: string }[];
    readonly selected: readonly string[];
    readonly selectionMode: string;
    readonly operatorSupplied: readonly { readonly extensionId: string; readonly state: string }[];
  };
  readonly remoteSync: {
    readonly requested: boolean;
    readonly missionId: string | null;
    readonly report: { readonly ok: boolean; readonly extensionId: string; readonly stage: string } | null;
    readonly failure: { readonly code: string; readonly message: string } | null;
  };
  readonly providerConfiguration: {
    readonly path: string;
    readonly present: boolean;
    readonly action: string;
    readonly profileId: string | null;
    readonly model: string | null;
    readonly contextWindowTokens: number | null;
  };
  readonly contextConfiguration: {
    readonly path: string;
    readonly action: string;
    readonly halProfile: string | null;
    readonly salProfile: string | null;
  };
  readonly informationalMcp: { readonly installed: readonly string[]; readonly enabledBySetup: false | readonly string[] };
  readonly health: DoctorReport;
  readonly nextSteps: readonly string[];
}

interface DoctorReport {
  readonly status: "ok" | "warning" | "failed";
  readonly checks: readonly { readonly name: string; readonly status: "ok" | "warning" | "failed"; readonly detail: string }[];
}

function check(report: DoctorReport, name: string): { readonly name: string; readonly status: string; readonly detail: string } {
  const found = report.checks.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`doctor has no check named "${name}": ${report.checks.map((entry) => entry.name).join(", ")}`);
  return found;
}

function activations(dbPath: string): Record<string, string> {
  const store = new MonolithStore({ dbPath });
  const result: Record<string, string> = {};
  for (const entry of store.listExtensions()) result[entry.extensionId] = entry.activation;
  store.close();
  return result;
}

interface World {
  readonly dir: string;
  readonly dbPath: string;
  readonly pinPath: string;
  readonly calls: string[];
}

function createWorld(): World {
  const dir = tracked("odyssey-setup-sync-");
  const dbPath = join(dir, "odyssey.sqlite");
  const store = new MonolithStore({ dbPath });
  store.createMission({
    missionId: "acme-review",
    title: "Acme review",
    objective: "Review the synthetic service",
    createdAt: "2026-12-15T12:00:00.000Z",
    updatedAt: "2026-12-15T12:00:00.000Z",
  });
  store.close();
  return { dir, dbPath, pinPath: join(dir, "pin.json"), calls: [] };
}

/** An in-memory package host serving the given package under its pinned base URL. */
function host(calls: string[], item: UpstreamPackage, files: ReadonlyMap<string, Uint8Array> = item.files): FetchImpl {
  const serve = async (input: string | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push(url);
    const base = item.pin.baseUrl;
    if (!url.startsWith(`${base}/`)) return new Response(null, { status: 404 });
    const body = files.get(url.slice(base.length + 1));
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
  };
  return serve as FetchImpl;
}

function upstream(options: UpstreamOptions = {}): UpstreamPackage {
  return upstreamPackage(tracked("odyssey-setup-upstream-"), options);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("odyssey setup consolidation (M3.2B-3)", () => {
  test("a clean installation in an isolated directory initialises the runtime, database and built-ins, reports health, and repeats without changes", async () => {
    const runtimeDir = tracked("odyssey-setup-consolidated-");
    const dbPath = join(runtimeDir, "odyssey-v7.sqlite");

    const first = await cli(["setup", "--runtime-dir", runtimeDir, "--json"]);
    expect(first.stderr).toBe("");
    expect(first.result.exitCode).toBe(0);
    const report = parseJson<SetupReport>(first.stdout);
    expect(report.offline).toBe(true);
    expect(report.changed).toBe(true);
    expect(report.verification.verified).toBe(22);
    expect(report.verification.failed).toEqual([]);
    expect(report.knowledgeCatalogue.installed).toHaveLength(22);
    expect(report.knowledgeCatalogue.enabled).toEqual([]);
    expect(report.knowledgeCatalogue.selectionMode).toBe("none");
    expect(report.providerConfiguration.action).toBe("not-requested");
    expect(report.providerConfiguration.present).toBe(false);
    expect(report.contextConfiguration.action).toBe("not-requested");
    expect(report.informationalMcp.enabledBySetup).toBe(false);
    expect(report.health.status === "ok" || report.health.status === "warning").toBe(true);
    expect(check(report.health, "runtime").status).toBe("ok");
    expect(check(report.health, "database").status).toBe("ok");
    expect(check(report.health, "extensions").status).toBe("ok");
    expect(check(report.health, "context configuration").status).toBe("ok");
    expect(check(report.health, "context configuration").detail).toContain("legacy limits");
    expect(report.nextSteps.length).toBeGreaterThan(0);
    expect(report.nextSteps.some((step) => step.includes("odyssey setup --hal-profile"))).toBe(true);
    expect(report.nextSteps.some((step) => step.includes("odyssey setup --context-profile"))).toBe(true);
    // Every installed package is disabled until it is selected explicitly.
    const installed = activations(dbPath);
    expect(Object.keys(installed)).toHaveLength(22);
    expect(Object.values(installed).every((activation) => activation === "disabled")).toBe(true);

    const again = await cli(["setup", "--runtime-dir", runtimeDir]);
    expect(again.result.exitCode).toBe(0);
    expect(again.stderr).toBe("");
    expect(again.stdout).toContain("Setup changed nothing: installation is already up to date.");
    expect(again.stdout).toContain("Health report:");
    expect(again.stdout).toContain("Remote sync:    not requested (offline)");
    expect(again.stdout).toContain("Next steps (all optional):");
    const repeated = parseJson<SetupReport>((await cli(["setup", "--runtime-dir", runtimeDir, "--json"])).stdout);
    expect(repeated.changed).toBe(false);
    expect(repeated.database.created).toBe(false);
    expect(repeated.knowledgeCatalogue.alreadyInstalled).toHaveLength(22);
  });

  test("provider and context configuration are created only when requested and an existing file is never overwritten", async () => {
    const runtimeDir = tracked("odyssey-setup-config-");
    const dbPath = join(runtimeDir, "odyssey-v7.sqlite");
    const halPath = join(runtimeDir, "hal.json");
    const settingsPath = join(runtimeDir, "odyssey-web-settings.json");

    const created = await cli([
      "setup",
      "--runtime-dir",
      runtimeDir,
      "--hal-profile",
      "zai-coding",
      "--provider-context-window",
      "200000",
      "--context-profile",
      "research",
      "--json",
    ]);
    expect(created.stderr).toBe("");
    expect(created.result.exitCode).toBe(0);
    const report = parseJson<SetupReport>(created.stdout);
    expect(report.providerConfiguration).toMatchObject({
      path: halPath,
      present: true,
      action: "created",
      profileId: "zai-coding",
      model: "glm-5.4",
      contextWindowTokens: 200000,
    });
    expect(report.contextConfiguration).toMatchObject({
      path: settingsPath,
      action: "created",
      halProfile: "research",
      salProfile: "research",
    });
    const hal = JSON.parse(readFileSync(halPath, "utf8")) as {
      defaultProfile: string;
      profiles: Record<string, { contextWindowTokens?: number }>;
    };
    // Only a declaration and an environment variable NAME are written: never a credential.
    expect(hal.defaultProfile).toBe("zai-coding");
    expect(hal.profiles["zai-coding"]?.contextWindowTokens).toBe(200000);
    expect(readFileSync(halPath, "utf8")).not.toContain("ZAI_API_KEY");
    const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
      limits: unknown;
      defaultSal: boolean;
      contextConfiguration: { hal: { profile: string }; sal: { profile: string } };
    };
    expect(settings.limits).toBeNull();
    expect(settings.defaultSal).toBe(false);
    expect(settings.contextConfiguration).toEqual({ hal: { profile: "research" }, sal: { profile: "research" } });

    const halBytes = readFileSync(halPath, "utf8");
    const settingsBytes = readFileSync(settingsPath, "utf8");
    const kept = await cli([
      "setup",
      "--runtime-dir",
      runtimeDir,
      "--hal-profile",
      "openai",
      "--provider-context-window",
      "8000",
      "--context-profile",
      "economy",
      "--json",
    ]);
    expect(kept.result.exitCode).toBe(0);
    const keptReport = parseJson<SetupReport>(kept.stdout);
    expect(keptReport.providerConfiguration.action).toBe("kept");
    expect(keptReport.providerConfiguration.profileId).toBeNull();
    expect(keptReport.contextConfiguration.action).toBe("kept");
    expect(readFileSync(halPath, "utf8")).toBe(halBytes);
    expect(readFileSync(settingsPath, "utf8")).toBe(settingsBytes);

    const doctor = await cli(["doctor", "--db", dbPath, "--json"]);
    expect(doctor.result.exitCode).toBe(0);
    const diagnosis = parseJson<DoctorReport>(doctor.stdout);
    const provider = check(diagnosis, "provider config (optional)");
    expect(provider.status).toBe("ok");
    expect(provider.detail).toContain("default profile zai-coding");
    expect(provider.detail).toContain("model glm-5.4");
    expect(provider.detail).toContain("declared context window 200000");
    expect(provider.detail).toContain("credential env ZAI_API_KEY");
    expect(doctor.stdout).not.toContain("sk-");
    const context = check(diagnosis, "context configuration");
    expect(context.status).toBe("ok");
    expect(context.detail).toContain("HAL research, SAL research");
    expect(context.detail).toContain("operator declarations, never verified here");
  });

  test("HAL and SAL context profiles are configured independently for the workstation", async () => {
    const runtimeDir = tracked("odyssey-setup-context-");
    const result = await cli([
      "setup",
      "--runtime-dir",
      runtimeDir,
      "--context-profile",
      "balanced",
      "--hal-context-profile",
      "research",
      "--sal-context-profile",
      "economy",
      "--json",
    ]);
    expect(result.stderr).toBe("");
    expect(result.result.exitCode).toBe(0);
    const report = parseJson<SetupReport>(result.stdout);
    expect(report.contextConfiguration.halProfile).toBe("research");
    expect(report.contextConfiguration.salProfile).toBe("economy");
    const settings = JSON.parse(readFileSync(join(runtimeDir, "odyssey-web-settings.json"), "utf8")) as {
      contextConfiguration: { hal: { profile: string }; sal: { profile: string } };
    };
    expect(settings.contextConfiguration).toEqual({ hal: { profile: "research" }, sal: { profile: "economy" } });
    const doctor = await cli(["doctor", "--db", join(runtimeDir, "odyssey-v7.sqlite"), "--json"]);
    expect(check(parseJson<DoctorReport>(doctor.stdout), "context configuration").detail).toContain("HAL research, SAL economy");
  });

  test("invalid configuration requests fail before anything is written", async () => {
    const missingKey = tracked("odyssey-setup-invalid-key-");
    const noKey = await cli([
      "setup",
      "--runtime-dir",
      missingKey,
      "--provider-model",
      "m-test",
      "--provider-base-url",
      "https://provider.example/v1",
      "--provider-protocol",
      "openai-compatible",
      "--json",
    ]);
    expect(noKey.result.exitCode).toBe(1);
    expect(noKey.stderr).toContain("--provider-api-key-env");
    expect(existsSync(join(missingKey, "odyssey-v7.sqlite"))).toBe(false);
    expect(existsSync(join(missingKey, "hal.json"))).toBe(false);

    const literal = tracked("odyssey-setup-invalid-secret-");
    const literalResult = await cli([
      "setup",
      "--runtime-dir",
      literal,
      "--provider-model",
      "m",
      "--provider-base-url",
      "https://provider.example/v1",
      "--provider-protocol",
      "openai-compatible",
      "--provider-api-key-env",
      "sk-literal-secret",
    ]);
    expect(literalResult.result.exitCode).toBe(1);
    expect(literalResult.stderr).toContain("environment variable name");

    const badProtocol = tracked("odyssey-setup-invalid-protocol-");
    const protocolResult = await cli([
      "setup",
      "--runtime-dir",
      badProtocol,
      "--provider-model",
      "m",
      "--provider-base-url",
      "https://provider.example/v1",
      "--provider-protocol",
      "grpc",
      "--provider-api-key-env",
      "PROVIDER_KEY",
    ]);
    expect(protocolResult.result.exitCode).toBe(1);
    expect(protocolResult.stderr).toContain("Invalid --provider-protocol");

    const unknownProfile = tracked("odyssey-setup-invalid-profile-");
    const profileResult = await cli(["setup", "--runtime-dir", unknownProfile, "--hal-profile", "not-a-profile"]);
    expect(profileResult.result.exitCode).toBe(1);
    expect(profileResult.stderr).toContain('Unknown built-in provider profile "not-a-profile"');
    expect(profileResult.stderr).toContain("zai-coding");

    const badWindow = tracked("odyssey-setup-invalid-window-");
    expect((await cli(["setup", "--runtime-dir", badWindow, "--hal-profile", "openai", "--provider-context-window", "0"])).result.exitCode).toBe(1);
    expect(
      (await cli(["setup", "--runtime-dir", badWindow, "--provider-model", "m", "--provider-base-url", "https://h.example/v1", "--provider-protocol", "anthropic", "--provider-api-key-env", "K", "--provider-context-window", "200k"])).result.exitCode,
    ).toBe(1);
    expect((await cli(["setup", "--runtime-dir", badWindow, "--provider-context-window", "200000"])).result.exitCode).toBe(1);

    const badContext = tracked("odyssey-setup-invalid-context-");
    const contextResult = await cli(["setup", "--runtime-dir", badContext, "--context-profile", "nope", "--json"]);
    expect(contextResult.result.exitCode).toBe(1);
    expect(contextResult.stderr).toContain('Invalid --context-profile "nope"');
    expect((await cli(["setup", "--runtime-dir", badContext, "--context-profile", "custom"])).result.exitCode).toBe(1);
    expect((await cli(["setup", "--runtime-dir", badContext, "--sal-context-profile", "custom"])).result.exitCode).toBe(1);
    expect(existsSync(join(badContext, "odyssey-web-settings.json"))).toBe(false);
  });

  test("a custom provider profile is validated with the real config parser before it is written", async () => {
    const runtimeDir = tracked("odyssey-setup-custom-");
    const result = await cli([
      "setup",
      "--runtime-dir",
      runtimeDir,
      "--provider-model",
      "m-test",
      "--provider-base-url",
      "https://provider.example/v1",
      "--provider-protocol",
      "anthropic",
      "--provider-api-key-env",
      "TEST_PROVIDER_KEY",
      "--provider-context-window",
      "128000",
      "--provider-label",
      "Test provider",
      "--json",
    ]);
    expect(result.stderr).toBe("");
    expect(result.result.exitCode).toBe(0);
    const report = parseJson<SetupReport>(result.stdout);
    expect(report.providerConfiguration).toMatchObject({ action: "created", profileId: "custom", model: "m-test", contextWindowTokens: 128000 });
    const hal = JSON.parse(readFileSync(join(runtimeDir, "hal.json"), "utf8")) as {
      defaultProfile: string;
      profiles: Record<string, Record<string, unknown>>;
    };
    expect(hal.defaultProfile).toBe("custom");
    expect(hal.profiles["custom"]).toEqual({
      label: "Test provider",
      protocol: "anthropic",
      baseUrl: "https://provider.example/v1",
      model: "m-test",
      apiKeyEnv: "TEST_PROVIDER_KEY",
      contextWindowTokens: 128000,
    });
    const doctor = await cli(["doctor", "--db", join(runtimeDir, "odyssey-v7.sqlite"), "--json"]);
    expect(check(parseJson<DoctorReport>(doctor.stdout), "provider config (optional)").detail).toContain("default profile custom — model m-test, protocol anthropic");

    // A loopback server needs no credential; the profile then declares none.
    const local = tracked("odyssey-setup-local-");
    const localResult = await cli([
      "setup",
      "--runtime-dir",
      local,
      "--provider-model",
      "local-model",
      "--provider-base-url",
      "http://127.0.0.1:11434/v1",
      "--provider-protocol",
      "openai-compatible",
      "--json",
    ]);
    expect(localResult.result.exitCode).toBe(0);
    const localHal = JSON.parse(readFileSync(join(local, "hal.json"), "utf8")) as { profiles: Record<string, { apiKeyEnv: string | null }> };
    expect(localHal.profiles["custom"]?.apiKeyEnv).toBeNull();
  });

  test("explicit knowledge selection activates the selected pack with its dependencies; MCP servers are activated only on explicit request", async () => {
    const runtimeDir = tracked("odyssey-setup-select-");
    const dbPath = join(runtimeDir, "odyssey-v7.sqlite");
    const pack = "knowledge-pack.reviewed-defensive-security";

    const selected = await cli(["setup", "--runtime-dir", runtimeDir, "--select-knowledge", pack, "--json"]);
    expect(selected.stderr).toBe("");
    expect(selected.result.exitCode).toBe(0);
    const report = parseJson<SetupReport>(selected.stdout);
    expect(report.knowledgeCatalogue.selectionMode).toBe("explicit");
    expect(report.knowledgeCatalogue.selected[0]).toBe(pack);
    expect(report.knowledgeCatalogue.selected).toHaveLength(12);
    expect(report.knowledgeCatalogue.enabled).toHaveLength(12);
    expect(report.knowledgeCatalogue.enabled).toContain("skill.cwe-weakness-reference");
    expect(report.knowledgeCatalogue.enabled).not.toContain("knowledge-pack.odyssey-native");
    const state = activations(dbPath);
    expect(state[pack]).toBe("enabled");
    expect(state["skill.owasp-secure-code-review"]).toBe("enabled");
    expect(state["knowledge-pack.odyssey-native"]).toBe("disabled");
    expect(state["plugin.ae35-knowledge-selection"]).toBe("disabled");
    expect(state["mcp-server.odyssey-informational-fixture"]).toBe("disabled");
    // Repeating the selection changes nothing.
    const repeated = parseJson<SetupReport>((await cli(["setup", "--runtime-dir", runtimeDir, "--select-knowledge", pack, "--json"])).stdout);
    expect(repeated.changed).toBe(false);
    expect(repeated.knowledgeCatalogue.enabled).toEqual([]);

    const mcp = await cli(["setup", "--runtime-dir", runtimeDir, "--enable-mcp", "mcp-server.odyssey-informational-fixture", "--json"]);
    expect(mcp.result.exitCode).toBe(0);
    const mcpReport = parseJson<SetupReport>(mcp.stdout);
    expect(mcpReport.informationalMcp.enabledBySetup).toEqual(["mcp-server.odyssey-informational-fixture"]);
    expect(activations(dbPath)["mcp-server.odyssey-informational-fixture"]).toBe("enabled");
    const mcpAgain = parseJson<SetupReport>((await cli(["setup", "--runtime-dir", runtimeDir, "--enable-mcp", "mcp-server.odyssey-informational-fixture", "--json"])).stdout);
    expect(mcpAgain.informationalMcp.enabledBySetup).toBe(false);
    expect(mcpAgain.changed).toBe(false);
    const doctor = await cli(["doctor", "--db", dbPath, "--json"]);
    expect(check(parseJson<DoctorReport>(doctor.stdout), "informational MCP").detail).toContain("furthest recorded stage");

    const unknown = parseJson<SetupReport>((await cli(["setup", "--runtime-dir", runtimeDir, "--select-knowledge", "skill.unknown", "--json"])).stdout);
    expect(unknown.knowledgeCatalogue.failed).toEqual([
      { extensionId: "skill.unknown", code: "not-available", message: "skill.unknown is not available in any extension source root" },
    ]);
    const wrongFlag = await cli(["setup", "--runtime-dir", runtimeDir, "--select-knowledge", "mcp-server.odyssey-informational-fixture", "--json"]);
    expect(wrongFlag.result.exitCode).toBe(1);
    expect(parseJson<SetupReport>(wrongFlag.stdout).knowledgeCatalogue.failed[0]?.message).toContain("--enable-mcp");
    expect((await cli(["setup", "--runtime-dir", runtimeDir, "--enable-mcp", "plugin.ae35-knowledge-selection", "--json"])).result.exitCode).toBe(1);
    expect((await cli(["setup", "--runtime-dir", runtimeDir, "--enable-knowledge", "--select-knowledge", pack, "--json"])).result.exitCode).toBe(1);
  });

  test("setup never selects operator-supplied content and reports it by review state", async () => {
    const runtimeDir = tracked("odyssey-setup-operator-");
    buildExtension(runtimeDir, join("extensions", "skill.operator-local"), {
      extensionId: "skill.operator-local",
      type: "skill",
      files: defaultReferenceFiles("operator"),
      manifest: { source: syntheticSource({ kind: "operator", repository: "operator/local-notes" }) },
    });
    const result = await cli(["setup", "--runtime-dir", runtimeDir, "--select-knowledge", "skill.operator-local", "--json"]);
    expect(result.result.exitCode).toBe(1);
    const report = parseJson<SetupReport>(result.stdout);
    expect(report.knowledgeCatalogue.failed[0]?.code).toBe("review-not-approved");
    expect(report.knowledgeCatalogue.failed[0]?.message).toContain("setup never installs it");
    expect(report.knowledgeCatalogue.operatorSupplied).toEqual([{ extensionId: "skill.operator-local", state: "not installed" }]);
    expect(activations(join(runtimeDir, "odyssey-v7.sqlite"))["skill.operator-local"]).toBeUndefined();
  });

  test("setup runs an explicitly pinned remote synchronization only under an existing mission and lands the package pending review", async () => {
    const world = createWorld();
    const item = upstream();

    const noMission = await cli(["setup", "--db", world.dbPath, "--remote-pin", world.pinPath, "--json"]);
    expect(noMission.result.exitCode).toBe(1);
    expect(noMission.stderr).toContain("authorized per mission policy");

    writeFileSync(world.pinPath, JSON.stringify(item.pin, null, 2));
    const unknownMission = await cli(["setup", "--db", world.dbPath, "--remote-pin", world.pinPath, "--mission", "no-such-mission", "--json"], {
      fetchImpl: host(world.calls, item),
    });
    expect(unknownMission.result.exitCode).toBe(1);
    const unknown = parseJson<SetupReport>(unknownMission.stdout);
    expect(unknown.remoteSync.requested).toBe(true);
    expect(unknown.remoteSync.failure?.code).toBe("mission-not-found");
    expect(world.calls).toEqual([]);

    const synced = await cli(["setup", "--db", world.dbPath, "--remote-pin", world.pinPath, "--mission", "acme-review", "--json"], {
      fetchImpl: host(world.calls, item),
    });
    expect(synced.stderr).toBe("");
    expect(synced.result.exitCode).toBe(0);
    const report = parseJson<SetupReport>(synced.stdout);
    expect(report.offline).toBe(false);
    expect(report.changed).toBe(true);
    expect(report.remoteSync).toMatchObject({ requested: true, missionId: "acme-review", failure: null });
    expect(report.remoteSync.report?.ok).toBe(true);
    expect(report.remoteSync.report?.stage).toBe("installed");
    expect(report.knowledgeCatalogue.operatorSupplied).toContainEqual({ extensionId: "skill.remote-notes", state: "pending" });
    expect(activations(world.dbPath)["skill.remote-notes"]).toBe("disabled");
    expect(world.calls.length).toBe(item.pin.files.length);
    expect(report.nextSteps.some((step) => step.includes("odyssey addons review skill.remote-notes"))).toBe(true);

    // A tampered update is refused and reported; the previously installed package stays in place.
    const tampered = tamperedFiles(item, item.pin.files.find((file) => file.path !== "manifest.json")?.path ?? "");
    const failed = await cli(["setup", "--db", world.dbPath, "--remote-pin", world.pinPath, "--mission", "acme-review"], {
      fetchImpl: host(world.calls, item, tampered),
    });
    expect(failed.result.exitCode).toBe(1);
    expect(failed.stderr).toContain("Remote synchronization failed [hash-mismatch]");
    expect(activations(world.dbPath)["skill.remote-notes"]).toBe("disabled");
  });

  test("doctor reports unusable configuration files as failures instead of hiding them", async () => {
    const runtimeDir = tracked("odyssey-doctor-invalid-");
    const dbPath = join(runtimeDir, "odyssey-v7.sqlite");
    expect((await cli(["setup", "--runtime-dir", runtimeDir, "--json"])).result.exitCode).toBe(0);

    writeFileSync(join(runtimeDir, "hal.json"), "{ not json");
    writeFileSync(join(runtimeDir, "odyssey-web-settings.json"), "{ also not json");
    const broken = await cli(["doctor", "--db", dbPath, "--json"]);
    expect(broken.result.exitCode).toBe(1);
    const diagnosis = parseJson<DoctorReport>(broken.stdout);
    expect(diagnosis.status).toBe("failed");
    expect(check(diagnosis, "provider config (optional)").status).toBe("failed");
    expect(check(diagnosis, "provider config (optional)").detail).toContain("not usable (invalid-config-json)");
    expect(check(diagnosis, "context configuration").status).toBe("failed");
    expect(check(diagnosis, "context configuration").detail).toContain("falls back to the legacy limits");

    // An unknown profile is reported as ignored: the legacy limits apply instead of a guessed budget.
    writeFileSync(join(runtimeDir, "hal.json"), JSON.stringify({ defaultProfile: "zai-coding" }));
    writeFileSync(
      join(runtimeDir, "odyssey-web-settings.json"),
      JSON.stringify({ contextConfiguration: { hal: { profile: "enormous" } } }),
    );
    const ignored = await cli(["doctor", "--db", dbPath, "--json"]);
    expect(ignored.result.exitCode).toBe(0);
    const ignoredDiagnosis = parseJson<DoctorReport>(ignored.stdout);
    const context = check(ignoredDiagnosis, "context configuration");
    expect(context.status).toBe("warning");
    expect(context.detail).toContain("HAL legacy limits");
    expect(context.detail).toContain("ignored: contextConfiguration:");
  });
});
