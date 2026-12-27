import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(".");
const INSTALL_SCRIPT = resolve("install.sh");
const PRODUCT_VERSION = JSON.parse(readFileSync(resolve("package.json"), "utf8")).version as string;
const BUN_BIN = new TextDecoder()
  .decode(Bun.spawnSync({ cmd: ["sh", "-c", "command -v bun"], cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" }).stdout)
  .trim();

function fileMode(path: string): number {
  return (statSync(path) as unknown as { mode: number }).mode;
}

function runCmd(
  cmd: readonly string[],
  options: { cwd?: string; env?: Record<string, string | undefined> } = {},
) {
  const result = Bun.spawnSync({
    cmd: [...cmd],
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ? { ...process.env, ...options.env } : process.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const decoder = new TextDecoder();
  return {
    code: result.exitCode,
    stdout: decoder.decode(result.stdout),
    stderr: decoder.decode(result.stderr),
  };
}

function assertOk(result: ReturnType<typeof runCmd>) {
  if (result.code !== 0) {
    throw new Error(`Command failed (${result.code}):\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`);
  }
  expect(result.code).toBe(0);
}

test("install.sh installs in user-space, enables knowledge, upgrades in-place preserving data, configures PATH once, and uninstalls safely", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "odyssey-quick-install-")));
  const fakeHome = join(root, "home user");
  const prefix = join(root, "installed odyssey");
  const binDir = join(root, "user bin");
  const caller = join(root, "caller elsewhere");
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(caller, { recursive: true });
  const env = {
    HOME: fakeHome,
    SHELL: "/bin/zsh",
    NO_COLOR: "1",
    ODYSSEY_BUN: BUN_BIN,
  };

  try {
    // 1. Fresh install from local checkout (offline, zero sudo).
    const first = runCmd(
      [
        "bash",
        INSTALL_SCRIPT,
        "--source-dir",
        REPO_ROOT,
        "--prefix",
        prefix,
        "--bin-dir",
        binDir,
        "--no-worker",
        "--no-bun-install",
      ],
      { cwd: caller, env },
    );
    assertOk(first);
    expect(first.stdout).toContain(`Odyssey v${PRODUCT_VERSION} installed successfully.`);

    const launcher = join(binDir, "odyssey");
    const runtime = join(prefix, ".odyssey");
    expect(existsSync(launcher)).toBe(true);
    expect(existsSync(join(prefix, "odyssey.js"))).toBe(true);
    expect(existsSync(join(prefix, "src", "web", "static", "index.html"))).toBe(true);
    expect(existsSync(join(prefix, "src", "cli", "index.ts"))).toBe(false);
    expect(existsSync(join(prefix, "manage", "install.sh"))).toBe(true);
    expect(existsSync(join(prefix, "manage", "security-worker", "Dockerfile"))).toBe(true);
    expect(fileMode(prefix) & 0o077).toBe(0);
    expect(fileMode(runtime) & 0o077).toBe(0);
    expect(fileMode(launcher) & 0o077).toBe(0);

    // PATH written once to ~/.zshrc.
    const zshrc = join(fakeHome, ".zshrc");
    expect(existsSync(zshrc)).toBe(true);
    const zshrcFirst = readFileSync(zshrc, "utf8");
    expect(zshrcFirst).toContain("# Odyssey CLI");
    expect(zshrcFirst).toContain(binDir);

    // Version, doctor (with built-in knowledge active), and offline run from unrelated cwd.
    const version = runCmd([launcher, "--version", "--json"], { cwd: caller, env });
    assertOk(version);
    expect(JSON.parse(version.stdout)).toEqual({ name: "odyssey", version: PRODUCT_VERSION });

    const doctor = runCmd([launcher, "doctor", "--json"], { cwd: caller, env });
    assertOk(doctor);
    const doctorReport = JSON.parse(doctor.stdout);
    expect(["ok", "warning"]).toContain(doctorReport.status);
    const knowledgeCheck = doctorReport.checks.find((c: { name: string }) => c.name === "knowledge source");
    expect(knowledgeCheck?.status).toBe("ok");

    const run = runCmd(
      [
        launcher,
        "run",
        "--mission",
        "quick-install-demo",
        "--domain",
        "cve-research-applicability",
        "--fixture-dir",
        "fixtures/m0-cve/case-01-affected",
      ],
      { cwd: caller, env },
    );
    assertOk(run);
    expect(run.stdout).toContain("AFFECTED");
    expect(existsSync(join(caller, ".odyssey"))).toBe(false);

    // 2. Create operator config & note inside .odyssey, then run `odyssey update` in-place.
    assertOk(runCmd([launcher, "setup", "--hal-profile", "local-openai", "--json"], { cwd: caller, env }));
    const halConfigPath = join(runtime, "hal.json");
    const originalHalConfig = readFileSync(halConfigPath, "utf8");
    const operatorNotePath = join(runtime, "operator-note.txt");
    writeFileSync(operatorNotePath, "preserve across updates\n");

    const updated = runCmd([launcher, "update", "--no-worker", "--no-bun-install"], { cwd: caller, env });
    assertOk(updated);
    expect(updated.stdout).toContain(`Odyssey v${PRODUCT_VERSION} updated successfully.`);
    expect(readFileSync(halConfigPath, "utf8")).toBe(originalHalConfig);
    expect(readFileSync(operatorNotePath, "utf8")).toBe("preserve across updates\n");
    // ~/.zshrc must not be duplicated on update.
    expect(readFileSync(zshrc, "utf8")).toBe(zshrcFirst);

    const missions = runCmd([launcher, "missions", "--json"], { cwd: caller, env });
    assertOk(missions);
    expect(
      JSON.parse(missions.stdout).missions.map((entry: { mission: { missionId: string } }) => entry.mission.missionId),
    ).toContain("quick-install-demo");

    // 3. Safe uninstall preserves .odyssey/ data while removing launcher & bundle.
    const uninstalled = runCmd([launcher, "uninstall"], { cwd: caller, env });
    assertOk(uninstalled);
    expect(existsSync(launcher)).toBe(false);
    expect(existsSync(join(prefix, "odyssey.js"))).toBe(false);
    expect(existsSync(runtime)).toBe(true);
    expect(readFileSync(operatorNotePath, "utf8")).toBe("preserve across updates\n");

    // 4. Re-installing over preserved .odyssey/ restores access to existing missions.
    const reinstalled = runCmd(
      [
        "bash",
        INSTALL_SCRIPT,
        "--source-dir",
        REPO_ROOT,
        "--prefix",
        prefix,
        "--bin-dir",
        binDir,
        "--no-worker",
        "--no-path",
        "--no-bun-install",
      ],
      { cwd: caller, env },
    );
    assertOk(reinstalled);
    const missionsAfter = runCmd([launcher, "missions", "--json"], { cwd: caller, env });
    assertOk(missionsAfter);
    expect(
      JSON.parse(missionsAfter.stdout).missions.map(
        (entry: { mission: { missionId: string } }) => entry.mission.missionId,
      ),
    ).toContain("quick-install-demo");

    // 5. Purge refuses without --yes in non-interactive mode, succeeds with --yes.
    const refusedPurge = runCmd([launcher, "uninstall", "--purge"], { cwd: caller, env });
    expect(refusedPurge.code).toBe(1);
    expect(existsSync(runtime)).toBe(true);

    const purged = runCmd([launcher, "uninstall", "--purge", "--yes"], { cwd: caller, env });
    assertOk(purged);
    expect(existsSync(launcher)).toBe(false);
    expect(existsSync(prefix)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("install.sh works when piped via stdin (curl/wget | bash) against a git remote", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "odyssey-pipe-install-")));
  const fakeHome = join(root, "home");
  const prefix = join(root, "odyssey-app");
  const binDir = join(root, "bin");
  const bareRepo = join(root, "origin.git");
  const seedRepo = join(root, "seed");
  mkdirSync(fakeHome, { recursive: true });

  try {
    // Create a local bare mirror containing the current install.sh to exercise
    // the real git clone/fetch path offline (including `odyssey update`).
    assertOk(runCmd(["git", "clone", "--no-hardlinks", "--depth", "1", "--quiet", `file://${REPO_ROOT}`, seedRepo]));
    const scriptBody = readFileSync(INSTALL_SCRIPT, "utf8");
    writeFileSync(join(seedRepo, "install.sh"), scriptBody, { mode: 0o755 });
    assertOk(runCmd(["git", "-C", seedRepo, "add", "install.sh"]));
    assertOk(
      runCmd([
        "git",
        "-C",
        seedRepo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--allow-empty",
        "-q",
        "-m",
        "test seed",
      ]),
    );
    assertOk(runCmd(["git", "clone", "--no-hardlinks", "--bare", "--quiet", `file://${seedRepo}`, bareRepo]));
    const env = {
      HOME: fakeHome,
      NO_COLOR: "1",
      ODYSSEY_BUN: BUN_BIN,
    };

    const piped = runCmd(
      [
        "sh",
        "-c",
        'cat "$1" | bash -s -- --repo "$2" --ref HEAD --prefix "$3" --bin-dir "$4" --no-worker --no-path --no-bun-install',
        "sh",
        INSTALL_SCRIPT,
        bareRepo,
        prefix,
        binDir,
      ],
      { cwd: root, env },
    );
    assertOk(piped);
    expect(piped.stdout).toContain(`Odyssey v${PRODUCT_VERSION} installed successfully.`);
    expect(existsSync(join(prefix, "repo", ".git"))).toBe(true);

    const launcher = join(binDir, "odyssey");
    const version = runCmd([launcher, "--version", "--json"], { cwd: root, env });
    assertOk(version);
    expect(JSON.parse(version.stdout)).toEqual({ name: "odyssey", version: PRODUCT_VERSION });

    // `odyssey update` fetches from the configured git remote and rebuilds cleanly.
    const updated = runCmd([launcher, "update", "--no-worker", "--no-path", "--no-bun-install"], { cwd: root, env });
    assertOk(updated);
    expect(updated.stdout).toContain(`Odyssey v${PRODUCT_VERSION} updated successfully.`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("install.sh refuses unmanaged non-empty directories, symlinks, and unsafe install roots", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "odyssey-install-guard-")));
  const fakeHome = join(root, "home");
  const existing = join(root, "unmanaged");
  const linked = join(root, "symlink-target");
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(existing, { recursive: true });
  writeFileSync(join(existing, "keep.txt"), "do not touch");
  symlinkSync(existing, linked);
  const env = { HOME: fakeHome, NO_COLOR: "1", ODYSSEY_BUN: BUN_BIN };

  try {
    const unmanaged = runCmd(
      [
        "bash",
        INSTALL_SCRIPT,
        "--source-dir",
        REPO_ROOT,
        "--prefix",
        existing,
        "--no-worker",
        "--no-path",
        "--no-bun-install",
      ],
      { env },
    );
    expect(unmanaged.code).toBe(1);
    expect(unmanaged.stderr).toContain("not managed by Odyssey");
    expect(readFileSync(join(existing, "keep.txt"), "utf8")).toBe("do not touch");

    const sym = runCmd(
      [
        "bash",
        INSTALL_SCRIPT,
        "--source-dir",
        REPO_ROOT,
        "--prefix",
        linked,
        "--no-worker",
        "--no-path",
        "--no-bun-install",
      ],
      { env },
    );
    expect(sym.code).toBe(1);
    expect(sym.stderr).toContain("symbolic link");

    const homeRefusal = runCmd(
      [
        "bash",
        INSTALL_SCRIPT,
        "--source-dir",
        REPO_ROOT,
        "--prefix",
        fakeHome,
        "--no-worker",
        "--no-path",
        "--no-bun-install",
      ],
      { env },
    );
    expect(homeRefusal.code).toBe(1);
    expect(homeRefusal.stderr).toContain("unsafe install directory");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("install.sh builds Docker worker once, skips unchanged rebuilds on update, and supports odyssey worker status/setup --force", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "odyssey-worker-install-")));
  const fakeHome = join(root, "home");
  const prefix = join(root, "odyssey");
  const binDir = join(root, "bin");
  const mockBin = join(root, "mock-bin");
  const dockerLog = join(root, "docker.log");
  const dockerState = join(root, "docker-built.flag");
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(mockBin, { recursive: true });

  // Deterministic fake docker CLI to verify TARGETARCH, build caching, and status/force paths.
  writeFileSync(
    join(mockBin, "docker"),
    `#!/usr/bin/env bash
set -eu
echo "$*" >> ${JSON.stringify(dockerLog)}
case "$1" in
  info)
    exit 0
    ;;
  image)
    if [ "$2" = "inspect" ]; then
      if [ -f ${JSON.stringify(dockerState)} ]; then
        echo "sha256:fakeworkerimage0001"
        exit 0
      fi
      exit 1
    fi
    ;;
  build)
    touch ${JSON.stringify(dockerState)}
    exit 0
    ;;
esac
exit 0
`,
    { mode: 0o755 },
  );

  const env = {
    HOME: fakeHome,
    NO_COLOR: "1",
    ODYSSEY_BUN: BUN_BIN,
    PATH: `${mockBin}:${process.env.PATH ?? ""}`,
  };

  try {
    // 1. First install builds the worker image automatically with TARGETARCH.
    const first = runCmd(
      [
        "bash",
        INSTALL_SCRIPT,
        "--source-dir",
        REPO_ROOT,
        "--prefix",
        prefix,
        "--bin-dir",
        binDir,
        "--no-path",
        "--no-bun-install",
      ],
      { env },
    );
    assertOk(first);
    expect(first.stdout).toContain("Docker security worker ready (odyssey/security-worker:local)");
    const firstLog = readFileSync(dockerLog, "utf8");
    expect(firstLog).toMatch(/build --build-arg TARGETARCH=(arm64|amd64) -t odyssey\/security-worker:local/);
    const buildCountAfterFirst = firstLog.split("\n").filter((line) => line.startsWith("build ")).length;
    expect(buildCountAfterFirst).toBe(1);

    const launcher = join(binDir, "odyssey");

    // 2. `odyssey worker status` reports installed and up to date.
    const status = runCmd([launcher, "worker", "status"], { env });
    assertOk(status);
    expect(status.stdout).toContain("Docker worker image installed: odyssey/security-worker:local");
    expect(status.stdout).toContain("up to date with current Dockerfile");

    // 3. `odyssey update` skips rebuilding the worker because Dockerfile hash matches.
    const updated = runCmd([launcher, "update", "--no-path", "--no-bun-install"], { env });
    assertOk(updated);
    expect(updated.stdout).toContain("Docker security worker is already up to date");
    const buildCountAfterUpdate = readFileSync(dockerLog, "utf8")
      .split("\n")
      .filter((line) => line.startsWith("build ")).length;
    expect(buildCountAfterUpdate).toBe(1);

    // 4. `odyssey worker setup --force` forces a rebuild.
    const forced = runCmd([launcher, "worker", "setup", "--force"], { env });
    assertOk(forced);
    const buildCountAfterForce = readFileSync(dockerLog, "utf8")
      .split("\n")
      .filter((line) => line.startsWith("build ")).length;
    expect(buildCountAfterForce).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
