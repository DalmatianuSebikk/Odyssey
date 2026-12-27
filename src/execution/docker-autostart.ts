/**
 * Deterministic, opt-in host Docker daemon auto-start helper.
 *
 * Single component owner for waking a locally installed Docker runtime
 * (OrbStack, Colima, Docker Desktop, Rancher Desktop on macOS; rootless
 * systemd Docker on Linux) when Odyssey needs the isolated security worker.
 *
 * Design invariants:
 * - Never installs software, never runs `sudo`, never pulls images.
 * - Background launch on macOS (`open -g -a ...`) so it does not steal focus.
 * - Strictly bounded wait timeout with clean non-fatal reporting if no runtime
 *   is installed or if Docker fails to come up in time.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type DockerRuntimeId =
  | "orbstack"
  | "colima"
  | "docker-desktop"
  | "rancher-desktop"
  | "systemd-user";

export interface DockerAutostartResult {
  readonly running: boolean;
  readonly started: boolean;
  readonly runtime: DockerRuntimeId | null;
  readonly elapsedMs: number;
  readonly message: string;
}

export interface DockerAutostartCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface DockerAutostartDeps {
  readonly platform?: string;
  readonly homeDir?: string;
  readonly exists?: (path: string) => boolean;
  readonly run?: (cmd: readonly string[], timeoutMs?: number) => Promise<DockerAutostartCommandResult>;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

export interface EnsureDockerRunningOptions {
  /** Whether to attempt launching a stopped local Docker runtime (default true). */
  readonly autoStart?: boolean;
  /** Maximum milliseconds to wait for `docker info` after launching (default 30_000). */
  readonly timeoutMs?: number;
  /** Poll interval while waiting for the daemon to become ready (default 1_500). */
  readonly pollIntervalMs?: number;
  /** Optional progress logger (e.g. `io.stderr`). */
  readonly onProgress?: (line: string) => void;
  /** Injectable test/environment dependencies. */
  readonly deps?: DockerAutostartDeps;
}

interface RuntimeCandidate {
  readonly id: DockerRuntimeId;
  readonly label: string;
  readonly startCommand: readonly string[];
}

async function defaultRun(cmd: readonly string[], timeoutMs = 10_000): Promise<DockerAutostartCommandResult> {
  try {
    const proc = Bun.spawn({
      cmd: [...cmd],
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // Ignore already-exited process.
      }
    }, timeoutMs);
    try {
      const stderrStream = (proc as unknown as { stderr?: ReadableStream<Uint8Array> }).stderr;
      const [exitCode, stdout, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).text(),
        stderrStream ? new Response(stderrStream).text() : Promise.resolve(""),
      ]);
      return { exitCode, stdout, stderr };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      exitCode: 127,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
    };
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function commandExists(
  name: string,
  run: (cmd: readonly string[], timeoutMs?: number) => Promise<DockerAutostartCommandResult>,
): Promise<boolean> {
  const res = await run(["which", name], 3_000);
  return res.exitCode === 0 && res.stdout.trim().length > 0;
}

async function isDockerDaemonReady(
  run: (cmd: readonly string[], timeoutMs?: number) => Promise<DockerAutostartCommandResult>,
): Promise<{ readonly ready: boolean; readonly cliMissing: boolean }> {
  const res = await run(["docker", "info", "--format", "{{.ServerVersion}}"], 5_000);
  if (res.exitCode === 0) return { ready: true, cliMissing: false };
  const err = res.stderr.toLowerCase();
  const cliMissing = res.exitCode === 127 && (err.includes("enoent") || err.includes("not found") || err.includes("no such file"));
  return { ready: false, cliMissing };
}

async function detectLocalDockerRuntime(params: {
  readonly platform: string;
  readonly homeDir: string;
  readonly exists: (path: string) => boolean;
  readonly run: (cmd: readonly string[], timeoutMs?: number) => Promise<DockerAutostartCommandResult>;
}): Promise<RuntimeCandidate | null> {
  if (params.platform === "darwin") {
    if (params.exists("/Applications/OrbStack.app") || params.exists(join(params.homeDir, "Applications", "OrbStack.app"))) {
      return { id: "orbstack", label: "OrbStack", startCommand: ["open", "-g", "-a", "OrbStack"] };
    }
    if (params.exists(join(params.homeDir, ".colima")) && (await commandExists("colima", params.run))) {
      return { id: "colima", label: "Colima", startCommand: ["colima", "start"] };
    }
    if (params.exists("/Applications/Docker.app") || params.exists(join(params.homeDir, "Applications", "Docker.app"))) {
      return { id: "docker-desktop", label: "Docker Desktop", startCommand: ["open", "-g", "-a", "Docker"] };
    }
    if (
      params.exists("/Applications/Rancher Desktop.app") ||
      params.exists(join(params.homeDir, "Applications", "Rancher Desktop.app"))
    ) {
      return { id: "rancher-desktop", label: "Rancher Desktop", startCommand: ["open", "-g", "-a", "Rancher Desktop"] };
    }
    return null;
  }

  if (params.platform === "linux") {
    const unitCheck = await params.run(["systemctl", "--user", "list-unit-files", "docker.service"], 3_000);
    if (unitCheck.exitCode === 0 && unitCheck.stdout.includes("docker.service")) {
      return {
        id: "systemd-user",
        label: "Docker (rootless systemd)",
        startCommand: ["systemctl", "--user", "start", "docker"],
      };
    }
    return null;
  }

  return null;
}

/**
 * Verify that the local Docker daemon responds; if stopped and `autoStart` is
 * enabled, wake an installed local Docker runtime and wait up to `timeoutMs`.
 */
export async function ensureDockerRunning(
  options: EnsureDockerRunningOptions = {},
): Promise<DockerAutostartResult> {
  const platform = options.deps?.platform ?? process.platform;
  const homeDir = options.deps?.homeDir ?? homedir();
  const exists = options.deps?.exists ?? existsSync;
  const run = options.deps?.run ?? defaultRun;
  const sleep = options.deps?.sleep ?? defaultSleep;
  const now = options.deps?.now ?? (() => Date.now());
  const autoStart = options.autoStart ?? true;
  const timeoutMs = Math.max(1_000, Math.min(options.timeoutMs ?? 30_000, 120_000));
  const pollIntervalMs = Math.max(50, Math.min(options.pollIntervalMs ?? 1_500, 5_000));
  const startedAt = now();

  const initial = await isDockerDaemonReady(run);
  if (initial.ready) {
    return {
      running: true,
      started: false,
      runtime: null,
      elapsedMs: Math.max(0, now() - startedAt),
      message: "Docker daemon is already running.",
    };
  }

  if (initial.cliMissing) {
    return {
      running: false,
      started: false,
      runtime: null,
      elapsedMs: Math.max(0, now() - startedAt),
      message: "Docker CLI not found. Install OrbStack, Docker Desktop, or Docker Engine to enable the isolated security worker.",
    };
  }

  if (!autoStart) {
    return {
      running: false,
      started: false,
      runtime: null,
      elapsedMs: Math.max(0, now() - startedAt),
      message: "Docker daemon is not running (auto-start disabled).",
    };
  }

  const candidate = await detectLocalDockerRuntime({ platform, homeDir, exists, run });
  if (!candidate) {
    const hint = platform === "linux"
      ? "Start Docker with `sudo systemctl start docker` (or rootless Docker) to enable the isolated security worker."
      : "Start Docker Desktop, OrbStack, or Colima to enable the isolated security worker.";
    return {
      running: false,
      started: false,
      runtime: null,
      elapsedMs: Math.max(0, now() - startedAt),
      message: `Docker daemon is not running and no auto-startable runtime was detected. ${hint}`,
    };
  }

  options.onProgress?.(`Docker is stopped — starting ${candidate.label}…`);
  const launch = await run(candidate.startCommand, candidate.id === "colima" ? timeoutMs : 10_000);
  if (launch.exitCode !== 0) {
    return {
      running: false,
      started: false,
      runtime: candidate.id,
      elapsedMs: Math.max(0, now() - startedAt),
      message: `Failed to launch ${candidate.label}: ${launch.stderr.trim() || `exit ${launch.exitCode}`}`,
    };
  }

  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    const check = await isDockerDaemonReady(run);
    if (check.ready) {
      const elapsedMs = Math.max(0, now() - startedAt);
      options.onProgress?.(`${candidate.label} ready (${(elapsedMs / 1000).toFixed(1)}s).`);
      return {
        running: true,
        started: true,
        runtime: candidate.id,
        elapsedMs,
        message: `Started ${candidate.label} and verified Docker daemon.`,
      };
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(pollIntervalMs, remaining));
  }

  // One final check at the deadline boundary.
  const finalCheck = await isDockerDaemonReady(run);
  const elapsedMs = Math.max(0, now() - startedAt);
  if (finalCheck.ready) {
    options.onProgress?.(`${candidate.label} ready (${(elapsedMs / 1000).toFixed(1)}s).`);
    return {
      running: true,
      started: true,
      runtime: candidate.id,
      elapsedMs,
      message: `Started ${candidate.label} and verified Docker daemon.`,
    };
  }

  return {
    running: false,
    started: false,
    runtime: candidate.id,
    elapsedMs,
    message: `Launched ${candidate.label}, but Docker daemon did not respond within ${Math.round(timeoutMs / 1000)}s.`,
  };
}
