import { expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const INSTALLER = resolve("scripts/install-odyssey.py");

function command(cmd: readonly string[], cwd: string) {
  const result = Bun.spawnSync({ cmd, cwd, stdout: "pipe", stderr: "pipe" });
  const decoder = new TextDecoder();
  return { code: result.exitCode, stdout: decoder.decode(result.stdout), stderr: decoder.decode(result.stderr) };
}

function successful(result: ReturnType<typeof command>) {
  if (result.code !== 0) throw new Error(result.stderr || `Command failed (${result.code}): ${result.stdout}`);
  expect(result.code).toBe(0);
}

function install(prefix: string, cwd: string) {
  return command(["python3", "-B", INSTALLER, "--prefix", prefix], cwd);
}

test("offline installer publishes a private standalone launcher, keeps configuration and missions on repeat, and refuses changed assets", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "odyssey-install-")));
  const prefix = join(root, "installed Odyssey");
  const caller = join(root, "caller elsewhere");
  mkdirSync(caller);
  try {
    const first = install(prefix, caller);
    successful(first);
    const report = JSON.parse(first.stdout);
    const launcher = join(prefix, "odyssey");
    const runtime = join(prefix, ".odyssey");
    expect(report).toMatchObject({ installation: "created", launcher, runtimeDirectory: runtime, offline: true });
    expect(["ok", "warning"]).toContain(report.doctor.status);
    expect((statSync(prefix) as unknown as { mode: number }).mode & 0o077).toBe(0);
    expect((statSync(runtime) as unknown as { mode: number }).mode & 0o077).toBe(0);
    expect(existsSync(join(caller, ".odyssey"))).toBe(false);
    expect(existsSync(join(prefix, "src", "cli", "index.ts"))).toBe(false);
    expect(existsSync(join(prefix, "src", "web", "static", "index.html"))).toBe(true);
    const doctor = command([launcher, "doctor", "--json"], caller);
    successful(doctor);
    expect(["ok", "warning"]).toContain(JSON.parse(doctor.stdout).status);
    const run = command([launcher, "run", "--mission", "installed-fixture", "--domain", "cve-research-applicability", "--fixture-dir", "fixtures/m0-cve/case-01-affected"], caller);
    successful(run);
    expect(run.stdout).toContain("AFFECTED");
    const benchmark = command([launcher, "engagement", "offline-benchmark", "--json"], caller);
    successful(benchmark);
    expect(JSON.parse(benchmark.stdout)).toMatchObject({ classification: "controlled-synthetic", execution: "candidate-producer", controlledTargetsMet: true });
    const protocol = command([launcher, "engagement", "offline-model-protocol"], caller);
    successful(protocol);
    expect(JSON.parse(protocol.stdout)).toMatchObject({ projection: "offline-control-counts-v1", executionAuthorized: false, inferenceEndpoint: "http://127.0.0.1:11434/v1/chat/completions" });
    const labSpec = JSON.stringify({ scenario: "observer-limited-v1", artifactId: "lab-artifact", assetId: "lab-asset", capturedAt: "2026-12-21T12:00:00.000Z" }), labFile = join(caller, "lab-spec.json");
    writeFileSync(labFile, labSpec);
    const labPlan = command([launcher, "engagement", "offline-lab-plan", "--lab-spec-file", labFile, "--lab-spec-file-digest", sha256Digest(labSpec)], caller);
    successful(labPlan);
    const installedPlan = JSON.parse(labPlan.stdout);
    expect(installedPlan).toMatchObject({ classification: "controlled-synthetic", executionAuthorized: false, pin: { artifactId: "lab-artifact" } });
    expect(installedPlan.pin.labSpecDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(existsSync(join(prefix, "fixtures", "engagement", "offline-tools", "control_aggregate_server.py"))).toBe(true);
    const setup = command([launcher, "setup", "--hal-profile", "local-openai", "--json"], caller);
    successful(setup);
    const configPath = join(runtime, "hal.json");
    const originalConfig = readFileSync(configPath, "utf8");
    const userFile = join(runtime, "operator-note.txt");
    writeFileSync(userFile, "Do not overwrite.\n");
    const originalBinary = readFileSync(join(prefix, "odyssey.js"));
    const repeat = install(prefix, caller);
    successful(repeat);
    expect(JSON.parse(repeat.stdout).installation).toBe("existing");
    expect(readFileSync(configPath, "utf8")).toBe(originalConfig);
    expect(readFileSync(userFile, "utf8")).toBe("Do not overwrite.\n");
    expect(readFileSync(join(prefix, "odyssey.js"))).toEqual(originalBinary);
    const missions = command([launcher, "missions", "--json"], caller);
    successful(missions);
    expect(JSON.parse(missions.stdout).missions.map((entry: { mission: { missionId: string } }) => entry.mission.missionId)).toContain("installed-fixture");
    expect(existsSync(join(caller, ".odyssey"))).toBe(false);
    // Setup must preserve a malformed operator config while reporting failure.
    writeFileSync(configPath, "invalid JSON");
    const failedSetup = install(prefix, caller);
    expect(failedSetup.code).toBe(1);
    expect(failedSetup.stderr).toContain("provider config (optional)");
    expect(readFileSync(configPath, "utf8")).toBe("invalid JSON");
    expect(readFileSync(userFile, "utf8")).toBe("Do not overwrite.\n");
    writeFileSync(configPath, originalConfig);
    const asset = join(prefix, "src", "web", "static", "index.html");
    writeFileSync(asset, "operator changed asset\n");
    const drift = install(prefix, caller);
    expect(drift.code).toBe(1);
    expect(drift.stderr).toContain("integrity");
    expect(readFileSync(asset, "utf8")).toBe("operator changed asset\n");
    expect(readFileSync(configPath, "utf8")).toBe(originalConfig);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("offline installer refuses unmanaged data and linked install roots without writing them", () => {
  const root = mkdtempSync(join(tmpdir(), "odyssey-install-refuse-"));
  const existing = join(root, "existing");
  mkdirSync(existing);
  const note = join(existing, "user.txt");
  writeFileSync(note, "keep this");
  const alias = join(root, "alias");
  symlinkSync(existing, alias);
  try {
    const result = install(existing, root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("unmanaged");
    const linked = install(alias, root);
    expect(linked.code).toBe(1);
    expect(linked.stderr).toContain("symbolic link");
    expect(readFileSync(note, "utf8")).toBe("keep this");
    expect(existsSync(join(existing, ".odyssey"))).toBe(false);
    expect(existsSync(join(existing, "odyssey"))).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
