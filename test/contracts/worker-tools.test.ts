import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { WORKER_TOOLS, workerToolLines, workerToolSummary } from "../../src/contracts/worker-tools.ts";

const DOCKERFILE = readFileSync(resolve("scripts/security-worker/Dockerfile"), "utf8");

describe("worker tool inventory", () => {
  test("names each tool once, with a one-group version pattern that reads its version line", () => {
    const samples: Record<string, string> = {
      curl: "curl 8.14.1 (aarch64-unknown-linux-gnu)",
      requests: "2.34.2",
      beautifulsoup4: "4.15.0",
      sqlmap: "1.10.12#pip",
      ffuf: "ffuf version: 2.1.0",
      dirb: "DIRB v2.22",
      httpx: "[INF] Current Version: v1.13.1",
      katana: "[INF] Current Version: v1.9.0",
      subfinder: "[INF] Current Version: v2.17.0",
      nuclei: "[INF] Nuclei Engine Version: v3.11.1",
    };
    expect(new Set(WORKER_TOOLS.map(tool => tool.id)).size).toBe(WORKER_TOOLS.length);
    for (const tool of WORKER_TOOLS) {
      expect(Object.keys(samples)).toContain(tool.id);
      for (const value of [tool.source, tool.executable, tool.versionPattern, tool.purpose, tool.viaProxy, tool.notUsefulFor]) {
        expect(value.trim().length).toBeGreaterThan(0);
      }
      expect(tool.executable.startsWith("/")).toBe(true);
      expect(tool.versionPattern.replace(/\\\(/g, "").match(/\(/g)?.length).toBe(1);
      expect(new RegExp(tool.versionPattern).exec(samples[tool.id]!)?.[1]).toBe(samples[tool.id]!.match(/[0-9][0-9.]*/)?.[0]);
    }
  });

  test("the image build names the source of every tool", () => {
    const apt = DOCKERFILE.split("\n").find(line => line.includes("apt-get install")) ?? "";
    const pip = DOCKERFILE.split("\n").find(line => line.includes("pip install")) ?? "";
    for (const tool of WORKER_TOOLS) {
      if (tool.source.startsWith("apt:")) expect(apt.split(" ")).toContain(tool.source.slice(4));
      else if (tool.source.startsWith("pip:")) expect(pip.split(" ")).toContain(tool.source.slice(4));
      else {
        // Multi-arch downloaded binaries are verified with pinned arm64 and amd64 SHA-256 checksums.
        expect(DOCKERFILE).toContain(tool.source);
        expect(DOCKERFILE).toMatch(/sha256sum -c -/);
        const arm64Count = (DOCKERFILE.match(/[0-9a-f]{64}/g) ?? []).length;
        expect(arm64Count).toBeGreaterThanOrEqual(10);
      }
    }
  });

  test("the model is shown only the tools the qualification found", () => {
    const lines = workerToolLines({ curl: "8.14.1", ffuf: "2.1.0", dirb: null, sqlmap: "", requests: "1".repeat(41) });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("curl 8.14.1: single HTTP requests with exact control of method, headers and body. Proxy: uses HTTP_PROXY by default. Not useful for: parsing responses or multi-step logic; use Python.");
    expect(lines[1]!.startsWith("ffuf 2.1.0: ")).toBe(true);
    expect(lines[1]!.endsWith("Not useful for: origins outside the survey; long wordlists exceed the job time, so use short lists and -rate.")).toBe(true);
    expect(workerToolLines({})).toEqual([]);
    expect(workerToolSummary({ curl: "8.14.1", ffuf: "2.1.0", dirb: null })).toBe("curl 8.14.1, ffuf 2.1.0");
    expect(workerToolSummary({})).toBe("no tools verified");
  });
});
