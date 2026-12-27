/**
 * Odyssey MCP Server (JSON-RPC 2.0 over stdio / in-process).
 *
 * Exposes Odyssey's offensive intelligence, isolated Docker worker, MONOLITH
 * mission/evidence/exclusion ledger, deterministic CVSS v3.1 + Bayesian triage,
 * and public advisory lookup to external AI agents and IDEs (Claude Code,
 * Claude Desktop, Codex CLI, Gemini CLI, Cursor, Antigravity, OpenCode):
 *
 * Analytical & cognition tools (always available offline):
 *  1. `odyssey_scan_zero_day_source` — Multi-language 0-day sink-to-source scanner
 *  2. `odyssey_smart_pipe`           — AE-35 security-tool output compressor (-60–85% tokens)
 *  3. `odyssey_analyze_web_surface`  — Non-destructive HTML/JS/CSRF/DOM-sink extractor
 *  4. `odyssey_sal_critique`         — Independent SAL Red-Team Critic & Brier proxy
 *  5. `odyssey_parse_version`        — Tolerant real-world banner/package version parser
 *  6. `odyssey_cognition_status`     — Live MONOLITH Cognition Engine & dependency inspection
 *  7. `odyssey_triage_finding`       — Deterministic FIRST.org CVSS v3.1 + Bayesian finding triage
 *
 * MONOLITH shared memory tools (shared live with Odyssey Web UI):
 *  8. `odyssey_mission`              — List, create, or inspect MONOLITH missions & surface ledger
 *  9. `odyssey_record_evidence`      — Save verified evidence, exclusions, or surface entries
 *
 * Public advisory & isolated Docker worker tools (explicit opt-in flags):
 * 10. `odyssey_advisory`             — Public CVE lookup & keyword/package search (NVD / OSV)
 * 11. `odyssey_worker_command`       — Run shell tools inside Odyssey's isolated Docker worker
 * 12. `odyssey_worker_python`        — Run Python scripts inside Odyssey's isolated Docker worker
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { smartPipeOutput } from "../ae35/smart-pipe.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../chandra/index.ts";
import {
  PUBLIC_ADVISORY_CAPABILITY,
  PUBLIC_ADVISORY_DATA_CLASS,
  PUBLIC_ADVISORY_HOSTS,
  PUBLIC_ADVISORY_SEARCH_DATA_CLASS,
} from "../chandra/policy.ts";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import {
  checkActionTextAgainstExclusions,
  EXCLUSION_KINDS,
  extractSurfaceFromToolOutput,
  normalizeSurfacePath,
  SURFACE_ENTRY_KINDS,
  SURFACE_ENTRY_STATUSES,
  type MissionExclusionKind,
  type SurfaceEntryKind,
  type SurfaceEntryStatus,
} from "../contracts/surface-ledger.ts";
import type { MissionFamily } from "../contracts/reasoning.ts";
import type { MissionId } from "../contracts/types.ts";
import { compareRealWorldVersions, parseRealWorldVersion } from "../discovery/cve-applicability/version.ts";
import { scanSourcesForZeroDays } from "../discovery/source-code-review/zero-day-scanner.ts";
import { ensureDockerRunning } from "../execution/docker-autostart.ts";
import { parseFieldWebPage } from "../execution/field-web-page.ts";
import { DockerPythonWorker, type PythonWorker } from "../execution/python-worker.ts";
import { ODYSSEY_VERSION } from "../extensions/verify.ts";
import { persistChatToolEvidence } from "../harness/chat-evidence.ts";
import { critiqueFieldWebFindings } from "../harness/field-web-cognition.ts";
import {
  ADVISORY_ECOSYSTEMS,
  advisoryIdPattern,
  lookupPublicAdvisory,
  searchPublicAdvisories,
  type AdvisorySource,
} from "../knowledge/public-advisories.ts";
import { MonolithStore } from "../monolith/store.ts";
import {
  deriveEvidenceDependencies,
  FINDING_SEVERITIES,
  summarizeEvidenceDependencies,
  triageCandidateFinding,
  type FindingSeverity,
} from "../reasoning/index.ts";
import type { McpToolDefinition } from "./tool-client.ts";

export const ODYSSEY_MCP_PROTOCOL_VERSION = "2025-06-18";

const ALLOWED_MISSION_FAMILIES: readonly MissionFamily[] = [
  "red-teaming",
  "penetration-testing",
  "blue-teaming",
  "purple-teaming",
];

const DEFAULT_WORKER_TIMEOUT_MS = 60_000;
const MAX_WORKER_TIMEOUT_MS = 600_000;
const DEFAULT_COMMAND_OUTPUT_BYTES = 16_384;
const DEFAULT_PYTHON_OUTPUT_BYTES = 32_768;
const MAX_WORKER_OUTPUT_BYTES = 65_536;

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
  {
    name: "odyssey_triage_finding",
    description:
      "Deterministic Bayesian + FIRST.org CVSS v3.1 finding triage gate. Computes exact CVSS v3.1 score/vector, updates finding confidence sequentially, caps unverified claims/public marketing pages/Login CSRF inflation, and flags whether independent SAL review is needed.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        severity: { type: "string", enum: [...FINDING_SEVERITIES] },
        evidence: { type: "string" },
        affectedPaths: { type: "array", items: { type: "string" } },
        hasVerifiedPoc: { type: "boolean" },
        crossesAuthBoundary: { type: "boolean" },
        exposesSecretsOrCredentials: { type: "boolean" },
        missionFamily: { type: "string" },
      },
      required: ["title", "severity", "evidence"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_mission",
    description:
      "List, create, or inspect Odyssey MONOLITH missions shared live with the Odyssey Web UI. Status returns run count, evidence count, active surgical exclusions, and discovered/untested attack surface summary.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "status"] },
        missionId: { type: "string", description: "Mission identifier (required for create and status, e.g. mission-acme-web)." },
        title: { type: "string", description: "Human-readable mission title (for create)." },
        objective: { type: "string", description: "Scope or objective summary (for create)." },
        missionFamily: {
          type: "string",
          enum: [...ALLOWED_MISSION_FAMILIES],
          description: "Optional mission family (penetration-testing, red-teaming, blue-teaming, purple-teaming).",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_record_evidence",
    description:
      "Persist verified evidence/findings, surgical scope exclusions, or discovered attack surface entries directly into Odyssey's MONOLITH database so they appear in the Web UI and are enforced by subsequent worker runs.",
    inputSchema: {
      type: "object",
      properties: {
        missionId: { type: "string" },
        action: {
          type: "string",
          enum: ["save_evidence", "add_exclusion", "record_surface"],
          description: "Defaults to save_evidence.",
        },
        title: { type: "string", description: "Short title or source label (for save_evidence)." },
        content: { type: "string", description: "Verified finding, observation, or PoC output (for save_evidence)." },
        kind: {
          type: "string",
          description: "For save_evidence: finding|observation|poc|note. For add_exclusion: path-prefix|form|parameter|keyword. For record_surface: url|form|input|api-endpoint.",
        },
        pattern: { type: "string", description: "Excluded path prefix, form, parameter, or keyword (for add_exclusion)." },
        reason: { type: "string", description: "Exclusion reason (for add_exclusion)." },
        origin: { type: "string", description: "Target origin, e.g. https://target.example (for record_surface)." },
        path: { type: "string", description: "Endpoint path, e.g. /api/login (for record_surface)." },
        method: { type: "string", description: "HTTP method, e.g. GET or POST (for record_surface)." },
        inputName: { type: "string", description: "Optional form/query parameter name (for record_surface)." },
        status: { type: "string", enum: [...SURFACE_ENTRY_STATUSES], description: "Surface entry status (for record_surface)." },
        note: { type: "string", description: "Optional short note (for record_surface)." },
      },
      required: ["missionId"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_advisory",
    description:
      "Query Odyssey's local advisory cache and public NVD/OSV endpoints by exact CVE ID, keyword (NVD), or package name + ecosystem (OSV). Online lookups require --online-advisories.",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["cve", "keyword", "package"] },
        query: { type: "string", description: "Exact CVE ID (e.g. CVE-2024-3094), product keyword, or package name." },
        source: { type: "string", enum: ["nvd", "osv"], description: "Source for cve mode (defaults to nvd)." },
        ecosystem: { type: "string", enum: [...ADVISORY_ECOSYSTEMS], description: "Package ecosystem for package mode (e.g. npm, PyPI, Go)." },
        missionId: { type: "string", description: "Optional mission ID for caching and audit attribution (defaults to general)." },
      },
      required: ["mode", "query"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_worker_command",
    description:
      "Run a shell command inside Odyssey's isolated Docker security worker (ffuf, httpx, katana, subfinder, nuclei, sqlmap, dirb, curl, python3). No host filesystem access. Use host.docker.internal:<PORT> to reach local host targets. Requires --enable-worker; automatically enforces MONOLITH mission exclusions and compresses noisy output with AE-35.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", maxLength: 16384 },
        missionId: { type: "string", description: "Optional MONOLITH mission ID for persistent session reuse, exclusion checks, and automatic evidence persistence." },
        timeoutMs: { type: "integer", minimum: 100, maximum: MAX_WORKER_TIMEOUT_MS },
        maxOutputBytes: { type: "integer", minimum: 128, maximum: MAX_WORKER_OUTPUT_BYTES },
        compress: { type: "boolean", description: "Apply AE-35 smart_pipe compression to large outputs (default true)." },
      },
      required: ["command"],
      additionalProperties: false,
    },
  },
  {
    name: "odyssey_worker_python",
    description:
      "Run Python inside Odyssey's isolated Docker security worker (requests, beautifulsoup4, /odyssey-tools/py pre-wired). No host filesystem access. Use host.docker.internal:<PORT> for local host targets. Requires --enable-worker.",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", maxLength: 65536 },
        data: { type: "string", maxLength: 65536, description: "Optional JSON string passed to stdin (script) or analyze(data) (function)." },
        entrypoint: { type: "string", enum: ["script", "function"], description: "Defaults to script." },
        missionId: { type: "string", description: "Optional MONOLITH mission ID for persistent session reuse, exclusion checks, and automatic evidence persistence." },
        timeoutMs: { type: "integer", minimum: 100, maximum: MAX_WORKER_TIMEOUT_MS },
        maxOutputBytes: { type: "integer", minimum: 128, maximum: MAX_WORKER_OUTPUT_BYTES },
        compress: { type: "boolean", description: "Apply AE-35 smart_pipe compression to large outputs (default true)." },
      },
      required: ["source"],
      additionalProperties: false,
    },
  },
];

export interface OdysseyMcpServerOptions {
  readonly dbPath?: string;
  readonly enableWorker?: boolean;
  readonly onlineAdvisories?: boolean;
  readonly autoStartDocker?: boolean;
  readonly worker?: PythonWorker;
  readonly discoverWorker?: () => Promise<PythonWorker | undefined>;
  readonly ensureDocker?: () => Promise<{ readonly running: boolean; readonly message: string }>;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function wrapPythonSource(source: string, entrypoint: "script" | "function"): string {
  const pathSetup = 'import sys\nif "/odyssey-tools/py" not in sys.path: sys.path.insert(0, "/odyssey-tools/py")\n';
  if (entrypoint === "script") {
    return `${pathSetup}${source}\n`;
  }
  return `${pathSetup}import json\n${source}\nif "analyze" not in globals() or not callable(analyze):\n    raise RuntimeError("Define callable analyze(data) or set entrypoint='script'.")\nraw = sys.stdin.read() or "{}"\nresult = analyze(raw)\nprint(json.dumps(result) if not isinstance(result, str) else result)\n`;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.floor(value), min), max);
}

export class OdysseyMcpServer {
  private readonly dbPath?: string;
  private readonly enableWorker: boolean;
  private readonly onlineAdvisories: boolean;
  private readonly autoStartDocker: boolean;
  private readonly discoverWorker: () => Promise<PythonWorker | undefined>;
  private readonly ensureDocker: () => Promise<{ readonly running: boolean; readonly message: string }>;
  private readonly fetchImpl?: typeof fetch;
  private readonly now: () => string;
  private cachedWorker: PythonWorker | null;

  constructor(options: OdysseyMcpServerOptions = {}) {
    if (options.dbPath) this.dbPath = options.dbPath;
    this.enableWorker = options.enableWorker === true;
    this.onlineAdvisories = options.onlineAdvisories === true;
    this.autoStartDocker = options.autoStartDocker ?? true;
    this.cachedWorker = options.worker ?? null;
    this.discoverWorker = options.discoverWorker ?? (() => DockerPythonWorker.discover());
    this.ensureDocker = options.ensureDocker ?? (() => ensureDockerRunning({ autoStart: this.autoStartDocker }));
    if (options.fetchImpl) this.fetchImpl = options.fetchImpl;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private resolveDbPath(): string {
    return this.dbPath ?? resolve(".odyssey", "odyssey-v7.sqlite");
  }

  private openStore(createIfMissing: boolean): MonolithStore | null {
    const path = this.resolveDbPath();
    if (!createIfMissing && path !== ":memory:" && !existsSync(path)) {
      return null;
    }
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true });
    }
    return new MonolithStore({ dbPath: path });
  }

  private async resolveWorker(): Promise<{ readonly worker: PythonWorker | null; readonly error?: string }> {
    if (!this.enableWorker) {
      return {
        worker: null,
        error:
          "Isolated Docker worker is disabled on this MCP server. Start `odyssey mcp-server --enable-worker` or re-run `odyssey connect`.",
      };
    }
    if (this.cachedWorker) return { worker: this.cachedWorker };

    let worker = await this.discoverWorker();
    if (worker) {
      this.cachedWorker = worker;
      return { worker };
    }

    if (this.autoStartDocker) {
      const dockerState = await this.ensureDocker();
      if (!dockerState.running) {
        return { worker: null, error: dockerState.message };
      }
      worker = await this.discoverWorker();
      if (worker) {
        this.cachedWorker = worker;
        return { worker };
      }
    }

    return {
      worker: null,
      error:
        "No qualified Odyssey Docker security worker image found. Run `odyssey worker setup` to build `odyssey/security-worker:local`.",
    };
  }

  /**
   * Synchronous JSON-RPC 2.0 message handler (preserves compatibility with
   * synchronous callers/tests for all offline & MONOLITH tools).
   */
  handleMessage(raw: unknown): Record<string, unknown> | null {
    const pre = this.handleProtocolMessage(raw);
    if (pre.handled) return pre.reply;

    const { id, name, args } = pre;
    if (name === "odyssey_advisory" || name === "odyssey_worker_command" || name === "odyssey_worker_python") {
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          content: [{ type: "text", text: JSON.stringify({ error: `Tool ${name} requires async dispatch (handleMessageAsync).` }) }],
          isError: true,
        },
      };
    }

    try {
      const structuredContent = this.dispatchSyncTool(name, args);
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

  /**
   * Full asynchronous JSON-RPC 2.0 message handler supporting all 12 tools
   * (including isolated Docker worker execution and public advisory lookups).
   */
  async handleMessageAsync(raw: unknown): Promise<Record<string, unknown> | null> {
    const pre = this.handleProtocolMessage(raw);
    if (pre.handled) return pre.reply;

    const { id, name, args } = pre;
    try {
      const structuredContent =
        name === "odyssey_advisory" || name === "odyssey_worker_command" || name === "odyssey_worker_python"
          ? await this.dispatchAsyncTool(name, args)
          : this.dispatchSyncTool(name, args);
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

  private handleProtocolMessage(
    raw: unknown,
  ):
    | { readonly handled: true; readonly reply: Record<string, unknown> | null }
    | { readonly handled: false; readonly id: unknown; readonly name: string; readonly args: Record<string, unknown> } {
    if (!isObject(raw) || raw["jsonrpc"] !== "2.0" || typeof raw["method"] !== "string") {
      return {
        handled: true,
        reply: {
          jsonrpc: "2.0",
          id: isObject(raw) && raw["id"] !== undefined ? raw["id"] : null,
          error: { code: -32600, message: "Invalid JSON-RPC 2.0 request." },
        },
      };
    }

    const id = raw["id"];
    const method = raw["method"];
    const params = isObject(raw["params"]) ? raw["params"] : {};

    if (raw["id"] === undefined || method.startsWith("notifications/")) {
      return { handled: true, reply: null };
    }

    if (method === "initialize") {
      return {
        handled: true,
        reply: {
          jsonrpc: "2.0",
          id: id ?? 1,
          result: {
            protocolVersion: ODYSSEY_MCP_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "odyssey-mcp", version: ODYSSEY_VERSION },
          },
        },
      };
    }

    if (method === "ping") {
      return { handled: true, reply: { jsonrpc: "2.0", id: id ?? null, result: {} } };
    }

    if (method === "tools/list") {
      return {
        handled: true,
        reply: {
          jsonrpc: "2.0",
          id: id ?? null,
          result: { tools: ODYSSEY_MCP_TOOLS },
        },
      };
    }

    if (method === "tools/call") {
      const name = typeof params["name"] === "string" ? params["name"] : "";
      const args = isObject(params["arguments"]) ? params["arguments"] : {};
      return { handled: false, id, name, args };
    }

    return {
      handled: true,
      reply: {
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
    };
  }

  private dispatchSyncTool(name: string, args: Record<string, unknown>): Record<string, unknown> {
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
      const maxCandidates = clampInt(args["maxCandidates"], 100, 1, 500);
      const summary = scanSourcesForZeroDays(normalized, maxCandidates);
      return { ...summary };
    }

    if (name === "odyssey_smart_pipe") {
      if (typeof args["output"] !== "string") throw new Error("output string is required.");
      const command = typeof args["command"] === "string" ? args["command"] : undefined;
      const maxChars = clampInt(args["maxChars"], 32768, 256, 131072);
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

    if (name === "odyssey_triage_finding") {
      if (typeof args["title"] !== "string" || !args["title"].trim()) {
        throw new Error("title is required.");
      }
      if (typeof args["evidence"] !== "string" || !args["evidence"].trim()) {
        throw new Error("evidence is required.");
      }
      const rawSeverity = args["severity"];
      if (typeof rawSeverity !== "string" || !(FINDING_SEVERITIES as readonly string[]).includes(rawSeverity)) {
        throw new Error(`severity must be one of: ${FINDING_SEVERITIES.join(", ")}.`);
      }
      const affectedPaths = Array.isArray(args["affectedPaths"])
        ? args["affectedPaths"].filter((p): p is string => typeof p === "string" && p.trim().length > 0).slice(0, 32)
        : undefined;
      const triaged = triageCandidateFinding(
        {
          title: args["title"].trim(),
          claimedSeverity: rawSeverity as FindingSeverity,
          evidence: args["evidence"].trim(),
          ...(affectedPaths ? { affectedPaths } : {}),
          ...(typeof args["hasVerifiedPoc"] === "boolean" ? { hasVerifiedPoc: args["hasVerifiedPoc"] } : {}),
          ...(typeof args["crossesAuthBoundary"] === "boolean" ? { crossesAuthBoundary: args["crossesAuthBoundary"] } : {}),
          ...(typeof args["exposesSecretsOrCredentials"] === "boolean"
            ? { exposesSecretsOrCredentials: args["exposesSecretsOrCredentials"] }
            : {}),
        },
        {
          ...(typeof args["hasVerifiedPoc"] === "boolean" && args["hasVerifiedPoc"]
            ? { verifiedToolExecutionsCount: 1 }
            : {}),
          ...(typeof args["missionFamily"] === "string" ? { missionFamily: args["missionFamily"] } : {}),
        },
      );
      return { ...triaged };
    }

    if (name === "odyssey_mission") {
      const action = args["action"];
      if (action !== "list" && action !== "create" && action !== "status") {
        throw new Error("action must be 'list', 'create', or 'status'.");
      }

      if (action === "list") {
        const store = this.openStore(false);
        if (!store) return { dbPath: this.resolveDbPath(), missions: [] };
        try {
          const missions = store.listMissions().map((m) => ({
            missionId: m.missionId,
            title: m.title,
            objective: m.objective,
            missionFamily: m.missionFamily ?? null,
            runs: store.listRuns(m.missionId).length,
            evidenceCount: store.listEvidence(m.missionId).length,
            exclusions: store.listMissionExclusions(m.missionId).length,
            updatedAt: m.updatedAt,
          }));
          return { dbPath: this.resolveDbPath(), missions };
        } finally {
          store.close();
        }
      }

      const rawId = typeof args["missionId"] === "string" ? args["missionId"].trim() : "";
      if (!rawId || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(rawId)) {
        throw new Error("missionId must be 1..128 alphanumeric/._- characters starting with a letter or digit.");
      }

      if (action === "create") {
        const familyRaw = args["missionFamily"];
        let missionFamily: MissionFamily | null = null;
        if (familyRaw !== undefined) {
          if (typeof familyRaw !== "string" || !(ALLOWED_MISSION_FAMILIES as readonly string[]).includes(familyRaw)) {
            throw new Error(`missionFamily must be one of: ${ALLOWED_MISSION_FAMILIES.join(", ")}.`);
          }
          missionFamily = familyRaw as MissionFamily;
        }
        const store = this.openStore(true)!;
        try {
          const existing = store.getMission(rawId as MissionId);
          if (existing) {
            return { created: false, mission: existing, dbPath: this.resolveDbPath() };
          }
          const stamp = this.now();
          const created = store.createMission({
            missionId: rawId as MissionId,
            title: typeof args["title"] === "string" && args["title"].trim() ? args["title"].trim().slice(0, 160) : rawId,
            objective:
              typeof args["objective"] === "string" && args["objective"].trim()
                ? args["objective"].trim().slice(0, 500)
                : `Security assessment mission ${rawId}`,
            missionFamily,
            createdAt: stamp,
            updatedAt: stamp,
          });
          return { created: true, mission: created, dbPath: this.resolveDbPath() };
        } finally {
          store.close();
        }
      }

      // action === "status"
      const store = this.openStore(false);
      if (!store) return { found: false, reason: `Database not initialized at ${this.resolveDbPath()}.` };
      try {
        const mission = store.getMission(rawId as MissionId);
        if (!mission) return { found: false, reason: `Mission "${rawId}" not found.` };
        const runs = store.listRuns(mission.missionId);
        const evidence = store.listEvidence(mission.missionId);
        const surface = store.summarizeMissionSurface(mission.missionId, 12);
        return {
          found: true,
          mission,
          runs: runs.length,
          evidenceCount: evidence.length,
          recentEvidence: evidence.slice(-8).map((e) => ({
            evidenceId: e.evidenceId,
            artifactKind: e.artifactKind,
            sourceId: e.provenance.sourceId,
            capturedAt: e.provenance.capturedAt,
          })),
          surface,
        };
      } finally {
        store.close();
      }
    }

    if (name === "odyssey_record_evidence") {
      const missionId = typeof args["missionId"] === "string" ? args["missionId"].trim() : "";
      if (!missionId) throw new Error("missionId is required.");
      const action = typeof args["action"] === "string" ? args["action"] : "save_evidence";
      if (action !== "save_evidence" && action !== "add_exclusion" && action !== "record_surface") {
        throw new Error("action must be 'save_evidence', 'add_exclusion', or 'record_surface'.");
      }

      const store = this.openStore(true)!;
      try {
        if (!store.getMission(missionId as MissionId)) {
          const stamp = this.now();
          store.createMission({
            missionId: missionId as MissionId,
            title: missionId,
            objective: `Security assessment mission ${missionId}`,
            missionFamily: "penetration-testing",
            createdAt: stamp,
            updatedAt: stamp,
          });
        }

        if (action === "add_exclusion") {
          const kindRaw = typeof args["kind"] === "string" ? args["kind"] : "path-prefix";
          if (!(EXCLUSION_KINDS as readonly string[]).includes(kindRaw)) {
            throw new Error(`kind must be one of: ${EXCLUSION_KINDS.join(", ")}.`);
          }
          const pattern = typeof args["pattern"] === "string" ? args["pattern"].trim() : "";
          if (!pattern) throw new Error("pattern is required for add_exclusion.");
          const reason = typeof args["reason"] === "string" && args["reason"].trim()
            ? args["reason"].trim()
            : "Operator exclusion recorded via MCP";
          const record = store.recordMissionExclusion(
            missionId as MissionId,
            { kind: kindRaw as MissionExclusionKind, pattern, reason, source: "manual" },
            this.now(),
          );
          return { ok: true, action, exclusion: record };
        }

        if (action === "record_surface") {
          const kindRaw = typeof args["kind"] === "string" ? args["kind"] : "url";
          if (!(SURFACE_ENTRY_KINDS as readonly string[]).includes(kindRaw)) {
            throw new Error(`kind must be one of: ${SURFACE_ENTRY_KINDS.join(", ")}.`);
          }
          const origin = typeof args["origin"] === "string" && args["origin"].trim() ? args["origin"].trim() : "";
          const path = typeof args["path"] === "string" && args["path"].trim() ? normalizeSurfacePath(args["path"]) : "";
          if (!origin || !path) throw new Error("origin and path are required for record_surface.");
          const statusRaw = typeof args["status"] === "string" ? args["status"] : "discovered";
          if (!(SURFACE_ENTRY_STATUSES as readonly string[]).includes(statusRaw)) {
            throw new Error(`status must be one of: ${SURFACE_ENTRY_STATUSES.join(", ")}.`);
          }
          const result = store.upsertSurfaceEntries(
            missionId as MissionId,
            [
              {
                kind: kindRaw as SurfaceEntryKind,
                origin,
                path,
                method: typeof args["method"] === "string" ? args["method"] : "GET",
                inputName: typeof args["inputName"] === "string" ? args["inputName"] : null,
                status: statusRaw as SurfaceEntryStatus,
                note: typeof args["note"] === "string" ? args["note"].slice(0, 240) : null,
              },
            ],
            this.now(),
          );
          return { ok: true, action, ...result, summary: store.summarizeMissionSurface(missionId as MissionId, 6) };
        }

        // action === "save_evidence"
        const content = typeof args["content"] === "string" ? args["content"].trim() : "";
        if (!content) throw new Error("content is required for save_evidence.");
        const title = typeof args["title"] === "string" && args["title"].trim()
          ? args["title"].trim().slice(0, 120)
          : "mcp-evidence";
        const kind = typeof args["kind"] === "string" && args["kind"].trim() ? args["kind"].trim().slice(0, 40) : "observation";
        const evidenceId = persistChatToolEvidence(store, missionId, {
          artifactKind: "chat-mcp-output",
          acquisitionMethod: "isolated-mcp-execution",
          sourceId: `mcp:${kind}:${title}`,
          payload: {
            tool: "odyssey_record_evidence",
            kind,
            title,
            recordedAt: this.now(),
            content: content.slice(0, 48_000),
          },
        });
        if (!evidenceId) {
          return { ok: false, reason: `Mission "${missionId}" cannot accept new evidence (general or replay-only).` };
        }
        return {
          ok: true,
          action,
          missionId,
          evidenceId,
          totalEvidence: store.listEvidence(missionId as MissionId).length,
        };
      } finally {
        store.close();
      }
    }

    throw new Error(`Unknown Odyssey MCP tool: ${name}`);
  }

  private async dispatchAsyncTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (name === "odyssey_advisory") {
      const mode = args["mode"];
      const query = typeof args["query"] === "string" ? args["query"].trim() : "";
      if (!query) throw new Error("query is required.");
      const missionId = (typeof args["missionId"] === "string" && args["missionId"].trim()
        ? args["missionId"].trim()
        : "general") as MissionId;

      const store = this.openStore(true)!;
      try {
        if (!store.getMission(missionId)) {
          const stamp = this.now();
          store.createMission({
            missionId,
            title: missionId,
            objective: "Public advisory lookup",
            createdAt: stamp,
            updatedAt: stamp,
          });
        }
        const supervisor = new ChandraSupervisor({
          ...createDefaultM0Policy({
            missionId,
            allowedFixtureRoots: [],
            allowedCapabilities: this.onlineAdvisories ? [PUBLIC_ADVISORY_CAPABILITY] : [],
          }),
          publicAdvisoryEgress: {
            optIn: this.onlineAdvisories,
            allowedHosts: [...PUBLIC_ADVISORY_HOSTS],
            allowedDataClasses: [PUBLIC_ADVISORY_DATA_CLASS, PUBLIC_ADVISORY_SEARCH_DATA_CLASS],
          },
        });

        if (mode === "cve") {
          const cveId = query.toUpperCase();
          if (!advisoryIdPattern.test(cveId)) {
            throw new Error(`Invalid CVE identifier: ${query}`);
          }
          const source: AdvisorySource = args["source"] === "osv" ? "osv" : "nvd";
          const lookup = await lookupPublicAdvisory({
            store,
            supervisor,
            missionId,
            id: cveId,
            source,
            online: this.onlineAdvisories,
            ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
          });
          return {
            mode,
            onlineEnabled: this.onlineAdvisories,
            status: lookup.status,
            stale: lookup.stale,
            record: lookup.record,
          };
        }

        if (mode === "keyword" || mode === "package") {
          if (!this.onlineAdvisories) {
            return {
              mode,
              onlineEnabled: false,
              error: "Advisory search requires --online-advisories (or connect via `odyssey connect`).",
            };
          }
          const ecosystem = typeof args["ecosystem"] === "string" ? args["ecosystem"] : undefined;
          const search = await searchPublicAdvisories({
            store,
            supervisor,
            missionId,
            kind: mode === "package" ? "product" : "keyword",
            query,
            ...(ecosystem ? { ecosystem } : {}),
            ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
          });
          return { mode, onlineEnabled: true, result: search };
        }

        throw new Error("mode must be 'cve', 'keyword', or 'package'.");
      } finally {
        store.close();
      }
    }

    if (name === "odyssey_worker_command" || name === "odyssey_worker_python") {
      const resolved = await this.resolveWorker();
      if (!resolved.worker) {
        return { status: "worker-unavailable", workerEnabled: this.enableWorker, error: resolved.error };
      }
      const worker = resolved.worker;
      const missionId = typeof args["missionId"] === "string" && args["missionId"].trim()
        ? args["missionId"].trim()
        : undefined;
      const compress = args["compress"] !== false;

      const isCommand = name === "odyssey_worker_command";
      const command = isCommand ? (typeof args["command"] === "string" ? args["command"] : "") : undefined;
      const rawSource = !isCommand ? (typeof args["source"] === "string" ? args["source"] : "") : "";
      if (isCommand && !command?.trim()) throw new Error("command string is required.");
      if (!isCommand && !rawSource.trim()) throw new Error("source string is required.");

      const timeoutMs = clampInt(args["timeoutMs"], DEFAULT_WORKER_TIMEOUT_MS, 100, MAX_WORKER_TIMEOUT_MS);
      const maxOutputBytes = clampInt(
        args["maxOutputBytes"],
        isCommand ? DEFAULT_COMMAND_OUTPUT_BYTES : DEFAULT_PYTHON_OUTPUT_BYTES,
        128,
        MAX_WORKER_OUTPUT_BYTES,
      );

      // Enforce MONOLITH surgical exclusions before execution when bound to a mission.
      if (missionId && missionId !== "general") {
        const store = this.openStore(false);
        if (store) {
          try {
            const exclusions = store.listMissionExclusions(missionId as MissionId);
            const actionText = isCommand ? command! : rawSource;
            const blocked = checkActionTextAgainstExclusions(actionText, exclusions);
            if (blocked) {
              store.recordAudit({
                auditId: randomUUID(),
                missionId: missionId as MissionId,
                runId: null,
                category: "access",
                action: "mcp.exclusion-blocked",
                decision: "deny",
                reasonCode: "operator-exclusion-enforced",
                reason: `Blocked MCP worker action by exclusion ${blocked.kind}:${blocked.pattern}.`,
                decidedAt: this.now(),
                metadata: { tool: name, exclusionKind: blocked.kind, exclusionPattern: blocked.pattern },
              });
              return {
                status: "blocked-by-exclusion",
                exclusion: `${blocked.kind}:${blocked.pattern}`,
                message: `Blocked by mission exclusion (${blocked.kind}:${blocked.pattern} — ${blocked.reason}).`,
              };
            }
          } finally {
            store.close();
          }
        }
      }

      const jobId = randomUUID();
      const bridgeReady = worker.qualification.checks.bridgeNetwork === true;
      let reply;

      if (isCommand) {
        const commandDigest = sha256Digest(command!);
        reply = await worker.execute({
          jobId,
          scriptDigest: commandDigest,
          sourceDigest: sha256Digest(""),
          source: "",
          command: command!,
          inputs: [],
          timeoutMs,
          maxOutputBytes,
          ...(bridgeReady ? { network: "bridge" as const, ...(missionId ? { sessionKey: missionId } : {}) } : {}),
        });
      } else {
        const entrypoint: "script" | "function" = args["entrypoint"] === "function" ? "function" : "script";
        const dataText = typeof args["data"] === "string" ? args["data"] : "{}";
        const wrappedSource = wrapPythonSource(rawSource, entrypoint);
        const sourceDigest = sha256Digest(wrappedSource);
        const dataDigest = sha256Digest(dataText);
        reply = await worker.execute({
          jobId,
          scriptDigest: hashCanonicalValue({ sourceDigest, dataDigest, entrypoint }),
          sourceDigest,
          source: wrappedSource,
          inputs: [{ evidenceId: "mcp-input", contentHash: dataDigest, rawContent: dataText }],
          timeoutMs,
          maxOutputBytes,
          ...(bridgeReady ? { network: "bridge" as const, ...(missionId ? { sessionKey: missionId } : {}) } : {}),
        });
      }

      const utf8Bytes = (text: string): number => new TextEncoder().encode(text).byteLength;
      const stdoutView = compress
        ? smartPipeOutput(reply.stdout, { ...(command ? { command } : {}), minBytesToFilter: 2048, maxChars: maxOutputBytes })
        : { text: reply.stdout, originalBytes: utf8Bytes(reply.stdout), filteredBytes: utf8Bytes(reply.stdout) };
      const stderrView = compress
        ? smartPipeOutput(reply.stderr, { ...(command ? { command } : {}), minBytesToFilter: 2048, maxChars: maxOutputBytes })
        : { text: reply.stderr, originalBytes: utf8Bytes(reply.stderr), filteredBytes: utf8Bytes(reply.stderr) };
      const resultDigest = hashCanonicalValue(reply);

      // Persist verified output & extract surface into MONOLITH when bound to a mission.
      let evidenceId: string | null = null;
      let surfaceAdded = 0;
      if (missionId && missionId !== "general" && reply.status === "succeeded") {
        const store = this.openStore(true)!;
        try {
          if (!store.getMission(missionId as MissionId)) {
            const stamp = this.now();
            store.createMission({
              missionId: missionId as MissionId,
              title: missionId,
              objective: `Security assessment mission ${missionId}`,
              missionFamily: "penetration-testing",
              createdAt: stamp,
              updatedAt: stamp,
            });
          }
          evidenceId = persistChatToolEvidence(store, missionId, {
            artifactKind: isCommand ? "chat-command-output" : "chat-python-output",
            acquisitionMethod: isCommand ? "isolated-command-execution" : "isolated-python-execution",
            sourceId: isCommand ? `mcp-cmd:${command!.trim().slice(0, 120)}` : `mcp-py:${sha256Digest(rawSource).slice(0, 20)}`,
            payload: {
              tool: name,
              ...(isCommand ? { command } : { sourceDigest: sha256Digest(rawSource) }),
              exitCode: reply.exitCode,
              durationMs: reply.durationMs,
              resultDigest,
              stdout: stdoutView.text,
              stderr: stderrView.text,
            },
          });
          if (!store.replayOnly(missionId as MissionId)) {
            const extracted = extractSurfaceFromToolOutput({
              text: reply.stdout,
              ...(command ? { command } : {}),
              evidenceId,
            });
            if (extracted.length > 0) {
              const up = store.upsertSurfaceEntries(missionId as MissionId, extracted, this.now());
              surfaceAdded = up.inserted;
            }
          }
        } finally {
          store.close();
        }
      }

      return {
        status: reply.status,
        exitCode: reply.exitCode,
        durationMs: reply.durationMs,
        cleanupVerified: reply.cleanupVerified,
        network: reply.network ?? (bridgeReady ? "bridge" : "none"),
        stdout: stdoutView.text,
        stderr: stderrView.text,
        resultDigest,
        ...(evidenceId ? { evidenceId } : {}),
        ...(surfaceAdded > 0 ? { surfaceEntriesAdded: surfaceAdded } : {}),
      };
    }

    throw new Error(`Unknown async Odyssey MCP tool: ${name}`);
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
          const reply = await server.handleMessageAsync(parsed);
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
