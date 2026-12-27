import { describe, expect, test } from "bun:test";
import { ensureDockerRunning, type DockerAutostartCommandResult } from "../../src/execution/docker-autostart.ts";

describe("ensureDockerRunning", () => {
  test("returns immediately when Docker daemon is already running", async () => {
    const calls: string[] = [];
    const res = await ensureDockerRunning({
      deps: {
        platform: "darwin",
        homeDir: "/Users/test",
        exists: () => true,
        run: async (cmd) => {
          calls.push(cmd.join(" "));
          return { exitCode: 0, stdout: "27.0.0\n", stderr: "" };
        },
        sleep: async () => {},
      },
    });
    expect(res.running).toBe(true);
    expect(res.started).toBe(false);
    expect(res.runtime).toBeNull();
    expect(calls).toEqual(["docker info --format {{.ServerVersion}}"]);
  });

  test("auto-starts OrbStack in background on macOS and waits until daemon responds", async () => {
    const calls: string[] = [];
    const progress: string[] = [];
    let infoChecks = 0;
    let clock = 1_000;

    const res = await ensureDockerRunning({
      onProgress: (line) => progress.push(line),
      pollIntervalMs: 100,
      timeoutMs: 5_000,
      deps: {
        platform: "darwin",
        homeDir: "/Users/test",
        exists: (p) => p === "/Applications/OrbStack.app" || p === "/Applications/Docker.app",
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
        run: async (cmd): Promise<DockerAutostartCommandResult> => {
          calls.push(cmd.join(" "));
          if (cmd[0] === "docker") {
            infoChecks += 1;
            return infoChecks >= 3
              ? { exitCode: 0, stdout: "27.1.0\n", stderr: "" }
              : { exitCode: 1, stdout: "", stderr: "Cannot connect to the Docker daemon" };
          }
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
    });

    expect(res.running).toBe(true);
    expect(res.started).toBe(true);
    expect(res.runtime).toBe("orbstack");
    expect(calls[1]).toBe("open -g -a OrbStack");
    expect(progress.some((l) => l.includes("starting OrbStack"))).toBe(true);
    expect(progress.some((l) => l.includes("OrbStack ready"))).toBe(true);
  });

  test("falls back to Docker Desktop on macOS when OrbStack and Colima are absent", async () => {
    const calls: string[] = [];
    let infoChecks = 0;
    const res = await ensureDockerRunning({
      pollIntervalMs: 50,
      deps: {
        platform: "darwin",
        homeDir: "/Users/test",
        exists: (p) => p === "/Applications/Docker.app",
        sleep: async () => {},
        run: async (cmd) => {
          calls.push(cmd.join(" "));
          if (cmd[0] === "docker") {
            infoChecks += 1;
            return infoChecks >= 2
              ? { exitCode: 0, stdout: "27.0.0\n", stderr: "" }
              : { exitCode: 1, stdout: "", stderr: "daemon not running" };
          }
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
    });

    expect(res.running).toBe(true);
    expect(res.started).toBe(true);
    expect(res.runtime).toBe("docker-desktop");
    expect(calls).toContain("open -g -a Docker");
  });

  test("starts rootless systemd Docker on Linux when user unit exists", async () => {
    const calls: string[] = [];
    let started = false;
    const res = await ensureDockerRunning({
      pollIntervalMs: 50,
      deps: {
        platform: "linux",
        homeDir: "/home/test",
        exists: () => false,
        sleep: async () => {},
        run: async (cmd) => {
          calls.push(cmd.join(" "));
          if (cmd[0] === "docker") {
            return started
              ? { exitCode: 0, stdout: "27.0.0\n", stderr: "" }
              : { exitCode: 1, stdout: "", stderr: "Cannot connect" };
          }
          if (cmd[0] === "systemctl" && cmd[2] === "list-unit-files") {
            return { exitCode: 0, stdout: "docker.service enabled\n", stderr: "" };
          }
          if (cmd[0] === "systemctl" && cmd[2] === "start") {
            started = true;
            return { exitCode: 0, stdout: "", stderr: "" };
          }
          return { exitCode: 1, stdout: "", stderr: "" };
        },
      },
    });

    expect(res.running).toBe(true);
    expect(res.started).toBe(true);
    expect(res.runtime).toBe("systemd-user");
    expect(calls).toContain("systemctl --user start docker");
  });

  test("does not launch anything when Docker CLI is missing or autoStart is false", async () => {
    const missing = await ensureDockerRunning({
      deps: {
        platform: "darwin",
        homeDir: "/Users/test",
        exists: () => true,
        run: async () => ({ exitCode: 127, stdout: "", stderr: "ENOENT: docker not found" }),
        sleep: async () => {},
      },
    });
    expect(missing.running).toBe(false);
    expect(missing.message).toContain("Docker CLI not found");

    const disabledCalls: string[] = [];
    const disabled = await ensureDockerRunning({
      autoStart: false,
      deps: {
        platform: "darwin",
        homeDir: "/Users/test",
        exists: () => true,
        run: async (cmd) => {
          disabledCalls.push(cmd.join(" "));
          return { exitCode: 1, stdout: "", stderr: "stopped" };
        },
        sleep: async () => {},
      },
    });
    expect(disabled.running).toBe(false);
    expect(disabledCalls).toHaveLength(1);
  });

  test("returns cleanly if launched runtime times out before daemon responds", async () => {
    let clock = 0;
    const res = await ensureDockerRunning({
      timeoutMs: 1_000,
      pollIntervalMs: 300,
      deps: {
        platform: "darwin",
        homeDir: "/Users/test",
        exists: (p) => p === "/Applications/Docker.app",
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
        run: async (cmd) => {
          if (cmd[0] === "docker") return { exitCode: 1, stdout: "", stderr: "still starting" };
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
    });
    expect(res.running).toBe(false);
    expect(res.runtime).toBe("docker-desktop");
    expect(res.message).toContain("did not respond");
  });
});
