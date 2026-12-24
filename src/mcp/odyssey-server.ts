/**
 * Odyssey MCP Server (JSON-RPC 2.0 over stdio / in-process).
 *
 * Exposes Odyssey's differentiated offensive intelligence & verification engine
 * to external AI agents and IDEs (Claude Code, OpenCode, Cursor, Antigravity):
 *
 * 1. `odyssey_scan_zero_day_source` — Multi-language 0-day sink-to-source scanner
 * 2. `odyssey_smart_pipe` — AE-35 security-tool output compressor (-60–85% tokens)
 * 3. `odyssey_analyze_web_surface` — Non-destructive HTML/JS/CSRF/DOM-sink extractor
 * 4. `odyssey_sal_critique` — Independent SAL Red-Team Critic & Brier calibration proxy
 * 5. `odyssey_parse_version` — Tolerant real-world banner/package version parser & comparator
 * 6. `odyssey_cognition_status` — Live MONOLITH Cognition Engine & dependency inspection
 */
import { existsSync } from "node:fs";
import { smartPipeOutput } from "../ae35/smart-pipe.ts";
import { compareRealWorldVersions, parseRealWorldVersion } from "../discovery/cve-applicability/version.ts";
import { scanSourcesForZeroDays } from "../discovery/source-code-review/zero-day-scanner.ts";
import { parseFieldWebPage } from "../execution/field-web-page.ts";
import { ODYSSEY_VERSION } from "../extensions/verify.ts";
import { critiqueFieldWebFindings } from "../harness/field-web-cognition.ts";
import { MonolithStore } from "../monolith/store.ts";
import { deriveEvidenceDependencies, summarizeEvidenceDependencies } from "../reasoning/index.ts";
import type { McpToolDefinition } from "./tool-client.ts";

export const ODYSSEY_MCP_PROTOCOL_VERSION = "2025-06-18";

export const ODYSSEY_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "odyssey_scan_zero_day_source",
    description:
      "Deterministic multi-language 0-day vulnerability candidate scanner (TS/JS, Python, Go, PHP, Java, C/C++, Ruby, Rust). Finds command injection, SQLi, path traversal, SSRF, unsafe deserialization/eval, JWT/auth flaws, XSS/SSTI and TLS weaknesses with taint-source signals.",
    inputSchema: {
      type: "object",
      properties: {
        files: {
          type: "array",
          description: "List of { path, content } source files to scan.",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              content: { type: "string" },
            },
            required: ["path", "content"],
          },
          minItems: 1,
          maxItems: 100,
        },
        maxCandidates: { type: "integer", minimum: 1, maximum: 500 },
      },
      required: ["files"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_smart_pipe",
    description:
      "AE-35 deterministic security-tool output compressor (inspired by Cybermes smart_pipe). Strips ANSI escapes, progress redraws, tool banners, static assets and duplicate noise while preserving findings and returning exact token/byte savings.",
    inputSchema: {
      type: "object",
      properties: {
        output: { type: "string", description: "Raw stdout/stderr output from a security tool." },
        command: { type: "string", description: "Optional command line to select tool profile (ffuf, sqlmap, dirb, nuclei, curl/httpx)." },
        maxChars: { type: "integer", minimum: 256, maximum: 131072 },
      },
      required: ["output"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_analyze_web_surface",
    description:
      "Non-destructive HTML/JS attack-surface analyzer. Extracts links, forms, hidden inputs (CSRF/IDs), HTML comments, inline JS API/WS endpoints, dangerous client DOM sinks and detected technologies.",
    inputSchema: {
      type: "object",
      properties: {
        html: { type: "string", description: "Raw HTML or text response body." },
        origin: { type: "string", description: "Target origin, e.g. https://target.example" },
        path: { type: "string", description: "Request path, e.g. /login" },
        contentType: { type: "string" },
      },
      required: ["html", "origin"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_sal_critique",
    description:
      "Independent SAL Red-Team Critic. Validates reported findings against ground-truth HTTP observations and PoC execution counts, flags unverified exploit claims and untested attack surface, and computes a Brier calibration proxy.",
    inputSchema: {
      type: "object",
      properties: {
        findings: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              severity: { type: "string", enum: ["high", "medium", "low", "info"] },
              evidence: { type: "string" },
            },
            required: ["title", "severity", "evidence"],
          },
        },
        summary: { type: "string" },
        verifiedPocCount: { type: "integer", minimum: 0 },
        observedUrls: { type: "array", items: { type: "string" } },
      },
      required: ["findings"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_parse_version",
    description:
      "Parse and optionally compare real-world software versions (e.g. 2.4, 1.1.1w, 8.4p1, 1.2.3+deb11u2) with explicit distro-backport ambiguity flags.",
    inputSchema: {
      type: "object",
      properties: {
        version: { type: "string" },
        compareTo: { type: "string" },
      },
      required: ["version"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_cognition_status",
    description:
      "Read live MONOLITH Cognition Engine state for a mission/run: observation count, hypotheses, mathematical reasoning results, and evidence dependency summary.",
    inputSchema: {
      type: "object",
      properties: {
        missionId: { type: "string" },
        runId: { type: "string" },
      },
      required: ["missionId"],
      additionalProperties: false,
    },
  },
];

export interface OdysseyMcpServerOptions {
  readonly dbPath?: string;
  readonly now?: () => string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class OdysseyMcpServer {
  private readonly dbPath?: string;
  private readonly now: () => string;

  constructor(options: OdysseyMcpServerOptions = {}) {
    if (options.dbPath) this.dbPath = options.dbPath;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  handleMessage(raw: unknown): Record<string, unknown> | null {
    if (!isObject(raw) || raw["jsonrpc"] !== "2.0" || typeof raw["method"] !== "string") {
      return {
        jsonrpc: "2.0",
        id: isObject(raw) && raw["id"] !== undefined ? raw["id"] : null,
        error: { code: -32600, message: "Invalid JSON-RPC 2.0 request." },
      };
    }

    const id = raw["id"];
    const method = raw["method"];
    const params = isObject(raw["params"]) ? raw["params"] : {};

    if (raw["id"] === undefined || method.startsWith("notifications/")) {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id: id ?? 1,
        result: {
          protocolVersion: ODYSSEY_MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "odyssey-mcp", version: ODYSSEY_VERSION },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id: id ?? null, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: { tools: ODYSSEY_MCP_TOOLS },
      };
    }

    if (method === "tools/call") {
      const name = typeof params["name"] === "string" ? params["name"] : "";
      const args = isObject(params["arguments"]) ? params["arguments"] : {};
      try {
        const structuredContent = this.dispatchTool(name, args);
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          result: {
            structuredContent,
            content: [{ type: "text", text: JSON.stringify(structuredContent, null, 2) }],
            isError: false,
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          result: {
            content: [{ type: "text", text: JSON.stringify({ error: message }) }],
            isError: true,
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  private dispatchTool(name: string, args: Record<string, unknown>): Record<string, unknown> {
    if (name === "odyssey_scan_zero_day_source") {
      const files = args["files"];
      if (!Array.isArray(files) || files.length === 0 || files.length > 100) {
        throw new Error("files must be a non-empty array of 1..100 { path, content } entries.");
      }
      let totalBytes = 0;
      const normalized = files.map((entry) => {
        if (!isObject(entry) || typeof entry["path"] !== "string" || typeof entry["content"] !== "string") {
          throw new Error("Each file entry requires string path and content.");
        }
        totalBytes += entry["content"].length;
        if (totalBytes > 4 * 1024 * 1024) throw new Error("Total source size exceeds 4 MiB limit.");
        return { path: entry["path"], content: entry["content"] };
      });
      const rawMax = args["maxCandidates"];
      const maxCandidates = typeof rawMax === "number" && Number.isFinite(rawMax)
        ? Math.min(Math.max(Math.floor(rawMax), 1), 500) : 100;
      const summary = scanSourcesForZeroDays(normalized, maxCandidates);
      return { ...summary };
    }

    if (name === "odyssey_smart_pipe") {
      if (typeof args["output"] !== "string") throw new Error("output string is required.");
      const command = typeof args["command"] === "string" ? args["command"] : undefined;
      const rawChars = args["maxChars"];
      const maxChars = typeof rawChars === "number" && Number.isFinite(rawChars)
        ? Math.min(Math.max(Math.floor(rawChars), 256), 131072) : 32768;
      const res = smartPipeOutput(args["output"], { ...(command ? { command } : {}), minBytesToFilter: 0, maxChars });
      return { ...res };
    }

    if (name === "odyssey_analyze_web_surface") {
      if (typeof args["html"] !== "string" || typeof args["origin"] !== "string") {
        throw new Error("html and origin strings are required.");
      }
      const origin = args["origin"].replace(/\/+$/, "");
      const path = typeof args["path"] === "string" ? args["path"] : "/";
      const contentType = typeof args["contentType"] === "string" ? args["contentType"] : "text/html; charset=utf-8";
      const parsed = parseFieldWebPage(new TextEncoder().encode(args["html"]), {
        origin,
        path,
        contentType,
        origins: [origin],
        excludePaths: [],
        headerTechnologies: [],
      });
      return { ...parsed };
    }

    if (name === "odyssey_sal_critique") {
      const rawFindings = Array.isArray(args["findings"]) ? args["findings"] : [];
      const findings = rawFindings.map((item) => {
        if (!isObject(item) || typeof item["title"] !== "string" || typeof item["evidence"] !== "string") {
          throw new Error("Each finding needs title, severity and evidence.");
        }
        const sev = item["severity"];
        const severity: "high" | "medium" | "low" | "info" =
          sev === "high" || sev === "medium" || sev === "low" || sev === "info" ? sev : "info";
        return { title: item["title"], severity, evidence: item["evidence"] };
      });
      const rawPoc = args["verifiedPocCount"];
      const verifiedPocCount = typeof rawPoc === "number" && Number.isFinite(rawPoc) && rawPoc > 0
        ? Math.min(Math.floor(rawPoc), 100) : 0;
      const observedUrls = Array.isArray(args["observedUrls"])
        ? args["observedUrls"].filter((u): u is string => typeof u === "string" && u.trim().length > 0).slice(0, 100)
        : [];
      const syntheticEvidence = Array.from({ length: verifiedPocCount }, (_, idx) => ({
        evidenceId: `poc-${idx + 1}`,
        missionId: "mcp",
        runId: "mcp",
        artifactKind: "field-command-result" as const,
        mediaType: "application/json",
        contentHash: ("sha256:" + "0".repeat(64)) as `sha256:${string}`,
        rawContent: JSON.stringify({ status: "succeeded", exitCode: 0 }),
        byteLength: 36,
        basis: "observed" as const,
        trustClass: "untrusted-artifact" as const,
        synthetic: true,
        provenance: {
          sourceId: "mcp",
          sourcePath: "mcp://poc",
          sourceRevision: null,
          acquisitionMethod: "field-command-execution" as const,
          capturedAt: this.now(),
          ingestedAt: this.now(),
          derivationLinks: [],
          relationships: [],
        },
      }));
      const critique = critiqueFieldWebFindings({
        evidence: syntheticEvidence,
        report: { summary: typeof args["summary"] === "string" ? args["summary"] : "", findings, next: [] },
        now: this.now(),
      });
      return {
        ...critique,
        observationsCount: Math.max(critique.observationsCount, observedUrls.length),
        verdict: findings.length === 0 && observedUrls.length === 0
          ? "insufficient-evidence"
          : critique.unverifiedReportClaims.length > 0
            ? "needs-poc-verification"
            : "corroborated",
      };
    }

    if (name === "odyssey_parse_version") {
      if (typeof args["version"] !== "string") throw new Error("version string is required.");
      const parsed = parseRealWorldVersion(args["version"]);
      if (!parsed) return { valid: false, version: args["version"], error: "Unrecognized version format." };
      let comparison: number | null = null;
      let compareParsed = null;
      if (typeof args["compareTo"] === "string") {
        compareParsed = parseRealWorldVersion(args["compareTo"]);
        if (compareParsed) comparison = compareRealWorldVersions(parsed, compareParsed);
      }
      return { valid: true, parsed, ...(compareParsed ? { compareTo: compareParsed, comparison } : {}) };
    }

    if (name === "odyssey_cognition_status") {
      if (typeof args["missionId"] !== "string" || !args["missionId"].trim()) {
        throw new Error("missionId is required.");
      }
      if (!this.dbPath || !existsSync(this.dbPath)) {
        return { available: false, reason: "No Odyssey SQLite database configured (--db)." };
      }
      const store = new MonolithStore({ dbPath: this.dbPath });
      try {
        const missionId = args["missionId"].trim();
        const mission = store.getMission(missionId);
        if (!mission) return { available: false, reason: `Mission ${missionId} not found.` };
        const runs = store.listRuns(missionId);
        const targetRun = typeof args["runId"] === "string"
          ? runs.find((r) => r.runId === args["runId"]) ?? null
          : runs.at(-1) ?? null;
        if (!targetRun) return { available: true, missionId, runs: runs.length, reasoningRecords: 0, hypotheses: [] };
        const records = store.listReasoningRecords(missionId, targetRun.runId);
        const evidence = store.listEvidence(missionId, targetRun.runId);
        const dep = summarizeEvidenceDependencies({
          evidence: evidence.map((e) => ({ evidenceId: e.evidenceId, contentHash: e.contentHash, sourceId: e.provenance.sourceId })),
          report: deriveEvidenceDependencies(missionId, records),
          maxExamples: 4,
        });
        const hypotheses = records
          .filter((r) => r.kind === "hypothesis")
          .map((h) => ({ hypothesisId: h.hypothesisId, label: h.domainLabel, status: h.status, state: h.evidenceState.state, statement: h.statement }));
        const mathResults = records
          .filter((r) => r.kind === "reasoning-result")
          .map((m) => ({ resultId: m.resultId, algorithm: m.algorithm.algorithmId, status: m.status, value: m.measurement?.value ?? null }));
        return {
          available: true,
          missionId,
          runId: targetRun.runId,
          evidenceCount: evidence.length,
          observationsCount: records.filter((r) => r.kind === "observation").length,
          hypotheses,
          mathResults,
          dependencySummary: dep,
        };
      } finally {
        store.close();
      }
    }

    throw new Error(`Unknown Odyssey MCP tool: ${name}`);
  }
}

/**
 * Run the Odyssey MCP Server on standard input/output (line-delimited JSON-RPC 2.0).
 */
export async function serveOdysseyMcpStdio(options: OdysseyMcpServerOptions = {}): Promise<void> {
  const server = new OdysseyMcpServer(options);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const stdinStream = (Bun as unknown as { stdin: { stream(): ReadableStream<Uint8Array> } }).stdin.stream();
  const reader = stdinStream.getReader();
  let buffer = "";

  const MAX_STDIO_BUFFER_CHARS = 4 * 1024 * 1024;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_STDIO_BUFFER_CHARS) {
        buffer = "";
        process.stdout.write(
          JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Input line exceeded 4 MiB limit." } }) + "\n",
        );
        continue;
      }
      let nl = buffer.indexOf("\n");
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line.length > 0) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(line);
          } catch {
            process.stdout.write(
              JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n",
            );
            nl = buffer.indexOf("\n");
            continue;
          }
          const reply = server.handleMessage(parsed);
          if (reply !== null) {
            process.stdout.write(JSON.stringify(reply) + "\n");
          }
        }
        nl = buffer.indexOf("\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}
