import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HOST_TOOL_GROUPS,
  HOST_TOOLS,
  HOST_MAX_LISTED,
  buildHostInventory,
  listCybermesBinaries,
  probeHostServices,
  scanHostTools,
  type HostCommandRunner,
  type HostInventory,
} from "../../src/cli/host-inventory.ts";
import { runCli, type CliExecutionResult, type CliRuntimeDeps } from "../../src/cli/main.ts";
import type { DoctorReport } from "../../src/cli/setup.ts";

interface Captured {
  readonly result: CliExecutionResult;
  readonly stdout: string;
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
  return { result, stdout: stdout.join("\n") + stderr.join("\n") };
}

function parseJson(text: string): unknown {
  const start = text.indexOf("{");
  if (start < 0) throw new Error(`no JSON object in CLI output: ${text.slice(0, 200)}`);
  return JSON.parse(text.slice(start));
}

function executable(root: string, ...segments: string[]): string {
  const path = join(root, ...segments);
  mkdirSync(join(root, ...segments.slice(0, -1)), { recursive: true });
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, 0o755);
  return path;
}

describe("host inventory", () => {
  test("PATH lookup finds executables in PATH order and never reports a data file or directory", () => {
    const root = mkdtempSync(join(tmpdir(), "odyssey-host-tools-"));
    try {
      const first = join(root, "first");
      const second = join(root, "second");
      mkdirSync(first);
      mkdirSync(second);
      const ffuf = executable(root, "first", "ffuf");
      executable(root, "second", "ffuf");
      executable(root, "second", "nuclei");
      writeFileSync(join(first, "nmap"), "not a program");
      mkdirSync(join(first, "sqlmap"));
      const pathEnv = ["", "relative/dir", first, second].join(":");
      const found = scanHostTools(pathEnv);
      expect(found.find((tool) => tool.name === "ffuf")?.path).toBe(ffuf);
      expect(found.find((tool) => tool.name === "nuclei")?.path).toBe(join(second, "nuclei"));
      expect(found.find((tool) => tool.name === "nmap")?.path).toBeNull();
      expect(found.find((tool) => tool.name === "sqlmap")?.path).toBeNull();
      expect(found.find((tool) => tool.name === "gitleaks")?.path).toBeNull();
      expect(scanHostTools(undefined).every((tool) => tool.path === null)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the catalog is well formed: unique names, a known group and a purpose for every entry", () => {
    const names = HOST_TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const tool of HOST_TOOLS) {
      expect(HOST_TOOL_GROUPS).toContain(tool.group);
      expect(tool.purpose.length).toBeGreaterThan(3);
    }
    expect(names).toEqual(expect.arrayContaining(["docker", "python3", "nuclei", "ffuf", "nmap", "sqlmap"]));
  });

  test("the inventory records Cybermes binary files by name only and tolerates a missing directory", () => {
    const root = mkdtempSync(join(tmpdir(), "odyssey-host-cybermes-"));
    try {
      expect(listCybermesBinaries(join(root, "absent"))).toEqual([]);
      mkdirSync(join(root, "bin"));
      writeFileSync(join(root, "bin", "cybermes-mcp-v3.5.1-darwin-arm64"), "");
      writeFileSync(join(root, "bin", "README.txt"), "");
      writeFileSync(join(root, "bin", "cybermes-mcp-v3.5.0-darwin-arm64"), "");
      const inventory = buildHostInventory({ PATH: undefined }, { cybermesDirectory: join(root, "bin") });
      expect(inventory.cybermesBinaries).toEqual(["cybermes-mcp-v3.5.0-darwin-arm64", "cybermes-mcp-v3.5.1-darwin-arm64"]);
      expect(inventory.probes).toBeNull();
      expect(inventory.tools).toHaveLength(HOST_TOOLS.length);
      expect(inventory.schemaVersion).toBe("host-inventory-v1");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("probes report what answers, cap what they list and never throw when nothing does", async () => {
    const calls: string[][] = [];
    const run: HostCommandRunner = async (argv) => {
      calls.push([...argv]);
      const text = argv.join(" ");
      if (text.includes("image ls")) return { cause: "completed", exitCode: 0, stdout: "debian:bookworm-slim\npython:3-slim\n\n" };
      if (text.endsWith("--version")) return { cause: "completed", exitCode: 0, stdout: "Python 3.13.1\n" };
      if (text.includes("version")) return { cause: "completed", exitCode: 0, stdout: "29.10.2\n" };
      return { cause: "not-found", exitCode: null, stdout: "" };
    };
    const paths = { pythonPath: "/usr/bin/python3", dockerPath: "/usr/local/bin/docker", dockerSocket: "/tmp/docker.sock" };
    const models = Array.from({ length: HOST_MAX_LISTED + 5 }, (_, index) => ({ name: `model-${index}:latest`, sizeBytes: index + 1 }));
    const probes = await probeHostServices(run, paths, async () => models);
    expect(probes.python).toEqual({ path: "/usr/bin/python3", version: "3.13.1" });
    expect(probes.docker).toEqual({
      status: "available",
      serverVersion: "29.10.2",
      imageCount: 2,
      images: ["debian:bookworm-slim", "python:3-slim"],
    });
    expect(probes.ollama.status).toBe("available");
    expect(probes.ollama.models).toHaveLength(HOST_MAX_LISTED);
    expect(calls[0]).toEqual(["/usr/bin/python3", "--version"]);
    expect(calls[1]).toContain("unix:///tmp/docker.sock");
    expect(calls.some((argv) => argv.includes("image"))).toBe(true);

    const dead = await probeHostServices(
      async () => ({ cause: "failed", exitCode: 1, stdout: "" }),
      { pythonPath: null, dockerPath: null, dockerSocket: null },
      async () => {
        throw new Error("refused");
      },
    );
    expect(dead).toEqual({
      python: { path: null, version: null },
      docker: { status: "unavailable", serverVersion: null, imageCount: null, images: [] },
      ollama: { status: "unavailable", models: [] },
    });

    const unanswered = await probeHostServices(
      async () => ({ cause: "completed", exitCode: 0, stdout: "Cannot connect to the Docker daemon\n" }),
      { pythonPath: "/usr/bin/python3", dockerPath: "/usr/local/bin/docker", dockerSocket: null },
      async () => [],
    );
    expect(unanswered.python).toEqual({ path: "/usr/bin/python3", version: null });
    expect(unanswered.docker.status).toBe("unavailable");
    expect(unanswered.ollama).toEqual({ status: "available", models: [] });
  });

  test("doctor lists host tools without running anything; --probe-host runs only the injected probes", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-doctor-host-"));
    const runs: string[][] = [];
    const deps: CliRuntimeDeps = {
      hostCommand: async (argv) => {
        runs.push([...argv]);
        return argv.includes("image")
          ? { cause: "completed", exitCode: 0, stdout: "python:3-slim\n" }
          : argv.includes("version") && argv[argv.length - 1] !== "--version"
            ? { cause: "completed", exitCode: 0, stdout: "29.10.2\n" }
            : { cause: "completed", exitCode: 0, stdout: "" };
      },
      transport: async () => ({ ok: false, errorCode: "egress-denied", message: "offline test", retryable: false, latencyMs: 0 }),
    };
    try {
      const dbPath = join(runtimeDir, "missing", "odyssey.sqlite");
      const plain = await cli(["doctor", "--db", dbPath, "--json"]);
      expect(plain.result.exitCode).toBe(0);
      const report = parseJson(plain.stdout) as DoctorReport;
      const tools = report.checks.find((check) => check.name === "host tools (optional)");
      expect(tools?.status).toBe("ok");
      expect(tools?.detail).toContain("nothing was executed");
      const inventory = report.inventory as HostInventory;
      expect(inventory.tools).toHaveLength(HOST_TOOLS.length);
      expect(inventory.probes).toBeNull();
      expect(report.checks.some((check) => check.name === "host services (optional)")).toBe(false);
      expect(runs).toHaveLength(0);

      const probed = await cli(["doctor", "--db", dbPath, "--json", "--probe-host"], deps);
      expect(probed.result.exitCode).toBe(0);
      const probedReport = parseJson(probed.stdout) as DoctorReport;
      const services = probedReport.checks.find((check) => check.name === "host services (optional)");
      expect(services?.status).toBe("warning");
      expect(services?.detail).toContain("docker server 29.10.2, 1 image(s)");
      expect(services?.detail).toContain("ollama unavailable");
      expect(probedReport.inventory.probes?.docker).toEqual({ status: "available", serverVersion: "29.10.2", imageCount: 1, images: ["python:3-slim"] });
      // Python, when present, is asked for its version; Docker for its server version and images.
      expect(runs).toHaveLength((probedReport.inventory.tools.find((entry) => entry.name === "python3")?.path ? 1 : 0) + 2);

      const text = await cli(["doctor", "--db", dbPath, "--probe-host"], deps);
      expect(text.stdout).toContain("host tools (optional)");
      expect(text.stdout).toContain("host services (optional)");
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
