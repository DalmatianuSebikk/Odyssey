import { hashCanonicalValue, sha256Digest } from "./canonical.ts";
import { engagementHash, engagementId, engagementInteger, engagementText, strictRecord } from "./engagement.ts";
import { parseWebAcquisition, WEB_LAB_RESOURCES, type WebCookieState } from "./web-assessment.ts";
import type { ScriptInputPin } from "./assessment-workspace.ts";
import type { ToolExecutionStatus } from "./assessment-tool.ts";
import type { Sha256Digest } from "./types.ts";

export const MCP_TOOL_ID = "cookie-metadata-summary" as const;
export const MCP_TOOL_VERSION = "1.0.0" as const;
export const MCP_SERVER_ID = "odyssey-assessment-cookie-metadata" as const;
export const MCP_PROTOCOL_VERSION = "2025-06-18" as const;
export const MCP_RESULT_SCHEMA = "assessment-mcp-cookie-summary-v1" as const;
export const MCP_SERVER_SOURCE_DIGEST = "sha256:eb84250e89ebb3a51118637f42919b34be3ad64edf235d8bd3811badd6bd41d9" as const;
export const MCP_CLIENT_SOURCE_DIGEST = "sha256:37e114456e01167629abaf1b30739bdc59c297abc4ec6077b8c287cb383e97d2" as const;
export const MCP_MAX_TIMEOUT_MS = 10000;
export const MCP_MAX_OUTPUT_BYTES = 8192;
export const MCP_EXECUTABLE = "/usr/local/bin/python3" as const;
const STATES = ["consistent", "conflicting", "absent", "unknown"] as const;

/** Reviewed schema includes every advertised field and forbids extra tools. */
export function reviewedMcpAdvertisement() {
  const closedObject = <T extends object>(properties: T) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
  const rows = { type: "array", minItems: 3, maxItems: 3, uniqueItems: true, items: closedObject({
    resourceId: { type: "string", enum: WEB_LAB_RESOURCES.map(resource => resource.fixtureId) },
    path: { type: "string", enum: WEB_LAB_RESOURCES.map(resource => resource.path) },
    cookieSecure: { type: ["boolean", "null"] }, cookieHttpOnly: { type: ["boolean", "null"] },
    cookieState: { type: "string", enum: STATES },
  }) };
  return { name: MCP_TOOL_ID, description: "Summarize exactly three normalized synthetic cookie metadata observations from the owned web laboratory.",
    inputSchema: closedObject({ rows }), outputSchema: closedObject({ schemaVersion: { type: "string", const: MCP_RESULT_SCHEMA }, rows,
      counts: closedObject(Object.fromEntries(STATES.map(state => [state, { type: "integer", minimum: 0, maximum: 3 }]))) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } };
}

const advertisement = reviewedMcpAdvertisement();
const REVIEWED_MANIFEST_FIELDS = {
  schemaVersion: "assessment-mcp-manifest-v1", serverId: MCP_SERVER_ID, toolId: MCP_TOOL_ID, version: MCP_TOOL_VERSION,
  protocolVersion: MCP_PROTOCOL_VERSION, executable: MCP_EXECUTABLE, platform: "linux-arm64",
  serverSourceDigest: MCP_SERVER_SOURCE_DIGEST, clientSourceDigest: MCP_CLIENT_SOURCE_DIGEST,
  advertisementDigest: hashCanonicalValue(advertisement), argumentSchemaDigest: hashCanonicalValue(advertisement.inputSchema), resultSchemaDigest: hashCanonicalValue(advertisement.outputSchema),
  destination: "isolated-guest-stdio", effect: "local-cookie-metadata-summary", inputClass: "synthetic-evidence", outputClass: "synthetic-derived",
  risk: "bounded-read-only", accounting: "one-action-one-invocation", cancellation: "isolated-worker-abort-and-cleanup",
  limits: { timeoutMs: MCP_MAX_TIMEOUT_MS, maxOutputBytes: MCP_MAX_OUTPUT_BYTES, inputCount: 3, maxInvocations: 1, maxWireBytes: 8192 },
  qualification: { workerIsolation: true, serverIdentity: true, advertisementPin: true, resultOracle: true },
} as const;

export type McpAssessmentManifest = Readonly<typeof REVIEWED_MANIFEST_FIELDS> & {
  readonly imageId: Sha256Digest;
  readonly environmentDigest: Sha256Digest;
  readonly runtimeDigest: Sha256Digest;
  readonly interpreterVersion: string;
  readonly digest: Sha256Digest;
};

export interface McpInvokeParameters {
  readonly toolId: typeof MCP_TOOL_ID;
  readonly version: typeof MCP_TOOL_VERSION;
  readonly manifestDigest: Sha256Digest;
  readonly environmentDigest: Sha256Digest;
  readonly inputs: readonly ScriptInputPin[];
  readonly timeoutMs: number;
  readonly maxOutputBytes: number;
  readonly objective: string;
}
export interface McpCookieRow {
  readonly resourceId: string;
  readonly path: string;
  readonly cookieSecure: boolean | null;
  readonly cookieHttpOnly: boolean | null;
  readonly cookieState: WebCookieState;
}
export interface McpCookieResult {
  readonly schemaVersion: typeof MCP_RESULT_SCHEMA;
  readonly rows: readonly McpCookieRow[];
  readonly counts: Readonly<Record<WebCookieState, number>>;
}
export interface McpExecutionEvidence {
  readonly schemaVersion: "mcp-execution-v1";
  readonly toolId: typeof MCP_TOOL_ID;
  readonly version: typeof MCP_TOOL_VERSION;
  readonly manifestDigest: Sha256Digest;
  readonly environmentDigest: Sha256Digest;
  readonly inputs: readonly ScriptInputPin[];
  readonly status: ToolExecutionStatus;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly cleanupVerified: boolean;
}

/** Only a first-party pinned server and checked worker can form the manifest.
 * This is a contract constructor, separate from runtime qualification and approval. */
export function createMcpAssessmentManifest(worker: Pick<McpAssessmentManifest, "imageId" | "environmentDigest" | "runtimeDigest" | "interpreterVersion">): McpAssessmentManifest {
  return parseMcpManifest({ ...REVIEWED_MANIFEST_FIELDS, imageId: worker.imageId,
    environmentDigest: worker.environmentDigest, runtimeDigest: worker.runtimeDigest, interpreterVersion: worker.interpreterVersion });
}

export function parseMcpManifest(value: unknown): McpAssessmentManifest {
  const r = strictRecord(value, [...Object.keys(REVIEWED_MANIFEST_FIELDS), "imageId", "environmentDigest", "runtimeDigest", "interpreterVersion", "digest"], "assessment MCP manifest");
  for (const [key, expected] of Object.entries(REVIEWED_MANIFEST_FIELDS)) {
    if (r[key] === undefined || hashCanonicalValue(r[key]) !== hashCanonicalValue(expected)) throw new Error("Unreviewed MCP manifest identity, schema, destination or effect.");
  }
  if (typeof r.interpreterVersion !== "string" || !/^3\.[0-9]+\.[0-9]+$/.test(r.interpreterVersion)) throw new Error("Unsupported MCP interpreter version.");
  const body: Omit<McpAssessmentManifest, "digest"> = { ...REVIEWED_MANIFEST_FIELDS,
    limits: { ...REVIEWED_MANIFEST_FIELDS.limits }, qualification: { ...REVIEWED_MANIFEST_FIELDS.qualification },
    imageId: engagementHash(r.imageId, "MCP image"), environmentDigest: engagementHash(r.environmentDigest, "MCP environment"),
    runtimeDigest: engagementHash(r.runtimeDigest, "MCP runtime"), interpreterVersion: r.interpreterVersion };
  const digest = hashCanonicalValue(body);
  if (r.digest !== undefined && r.digest !== digest) throw new Error("MCP manifest digest mismatch.");
  return { ...body, digest };
}

function parseInputs(value: unknown): ScriptInputPin[] {
  if (!Array.isArray(value) || value.length !== 3) throw new Error("MCP requires exactly three primary evidence pins.");
  const inputs = value.map(item => {
    const r = strictRecord(item, ["evidenceId", "runId", "contentHash"], "MCP input");
    return { evidenceId: engagementId(r.evidenceId, "input evidence"), runId: engagementId(r.runId, "input run"), contentHash: engagementHash(r.contentHash, "input hash") };
  });
  if (new Set(inputs.map(pin => pin.evidenceId)).size !== inputs.length || new Set(inputs.map(pin => pin.runId)).size !== 1) throw new Error("Duplicate MCP input or mixed input run.");
  return inputs;
}

export function parseMcpInvokeParameters(value: unknown): McpInvokeParameters {
  const r = strictRecord(value, ["toolId", "version", "manifestDigest", "environmentDigest", "inputs", "timeoutMs", "maxOutputBytes", "objective"], "MCP invocation");
  if (r.toolId !== MCP_TOOL_ID || r.version !== MCP_TOOL_VERSION) throw new Error("Unknown reviewed MCP tool or version.");
  const timeoutMs = engagementInteger(r.timeoutMs, MCP_MAX_TIMEOUT_MS, "MCP timeout");
  if (timeoutMs < 100) throw new Error("MCP timeout is below the worker minimum.");
  return { toolId: MCP_TOOL_ID, version: MCP_TOOL_VERSION, manifestDigest: engagementHash(r.manifestDigest, "MCP manifest"),
    environmentDigest: engagementHash(r.environmentDigest, "MCP environment"), inputs: parseInputs(r.inputs), timeoutMs,
    maxOutputBytes: engagementInteger(r.maxOutputBytes, MCP_MAX_OUTPUT_BYTES, "MCP output limit"), objective: engagementText(r.objective, "MCP objective", 1024) };
}

function parseRows(value: unknown): McpCookieRow[] {
  if (!Array.isArray(value) || value.length !== 3) throw new Error("MCP result requires exactly three resource observations.");
  const rows = value.map(item => {
    const r = strictRecord(item, ["resourceId", "path", "cookieSecure", "cookieHttpOnly", "cookieState"], "MCP cookie observation");
    const resource = WEB_LAB_RESOURCES.find(resource => resource.fixtureId === r.resourceId && resource.path === r.path);
    if (!resource || !STATES.some(state => state === r.cookieState) ||
      (r.cookieState === "consistent" ? typeof r.cookieSecure !== "boolean" || typeof r.cookieHttpOnly !== "boolean" : r.cookieSecure !== null || r.cookieHttpOnly !== null))
      throw new Error("Invalid resource or cookie metadata in MCP observation.");
    return { resourceId: resource.fixtureId, path: resource.path, cookieSecure: r.cookieSecure as boolean | null,
      cookieHttpOnly: r.cookieHttpOnly as boolean | null, cookieState: r.cookieState as WebCookieState };
  });
  if (new Set(rows.map(row => row.resourceId)).size !== rows.length) throw new Error("Duplicate MCP resource observation.");
  return rows;
}
function countRows(rows: readonly McpCookieRow[]): Record<WebCookieState, number> {
  const counts = { consistent: 0, conflicting: 0, absent: 0, unknown: 0 };
  for (const row of rows) counts[row.cookieState]++;
  return counts;
}

export function parseMcpResult(value: unknown): McpCookieResult {
  const r = strictRecord(value, ["schemaVersion", "rows", "counts"], "MCP structured result");
  if (r.schemaVersion !== MCP_RESULT_SCHEMA) throw new Error("Unknown MCP result schema.");
  const rows = parseRows(r.rows), counts = countRows(rows);
  const reported = strictRecord(r.counts, STATES, "MCP observation counts");
  if (STATES.some(state => reported[state] !== counts[state])) throw new Error("MCP counts disagree with the observation rows.");
  return { schemaVersion: MCP_RESULT_SCHEMA, rows, counts };
}

/** Host oracle consumes the actual normalized primary evidence, independently
 * of the isolated server and its claims. Input order is retained. */
export function expectedMcpResult(inputs: readonly { readonly rawContent: string }[]): McpCookieResult {
  const rows = parseRows(inputs.map(input => {
    const observation = parseWebAcquisition(JSON.parse(input.rawContent));
    if (observation.outcome !== "observed" || observation.cookieState === "unknown") throw new Error("MCP requires successfully observed resource metadata.");
    const { resourceId, path, cookieSecure, cookieHttpOnly, cookieState } = observation;
    return { resourceId, path, cookieSecure, cookieHttpOnly, cookieState };
  }));
  return { schemaVersion: MCP_RESULT_SCHEMA, rows, counts: countRows(rows) };
}

export function validateMcpInputBytes(parameters: McpInvokeParameters, inputs: readonly { evidenceId: string; contentHash: Sha256Digest; rawContent: string }[]): void {
  if (!Array.isArray(inputs) || inputs.length !== parameters.inputs.length) throw new Error("MCP input count differs from the authorized pins.");
  for (const [index, input] of inputs.entries()) {
    strictRecord(input, ["evidenceId", "contentHash", "rawContent"], "MCP input bytes");
    const pin = parameters.inputs[index];
    if (!pin || input.evidenceId !== pin.evidenceId || input.contentHash !== pin.contentHash || typeof input.rawContent !== "string" ||
      sha256Digest(input.rawContent) !== input.contentHash || new TextEncoder().encode(input.rawContent).length > 16384) throw new Error("MCP input bytes differ from the authorized pins.");
  }
  expectedMcpResult(inputs);
}

const STATUSES = ["succeeded", "failed", "timed-out", "cancelled", "output-limit", "worker-error"] as const;
export function parseMcpExecutionEvidence(value: unknown): McpExecutionEvidence {
  const r = strictRecord(value, ["schemaVersion", "toolId", "version", "manifestDigest", "environmentDigest", "inputs", "status", "exitCode", "stdout", "stderr", "durationMs", "cleanupVerified"], "MCP execution evidence");
  if (r.schemaVersion !== "mcp-execution-v1" || r.toolId !== MCP_TOOL_ID || r.version !== MCP_TOOL_VERSION || !STATUSES.some(status => status === r.status) ||
    (r.exitCode !== null && (typeof r.exitCode !== "number" || !Number.isInteger(r.exitCode) || r.exitCode < 0 || r.exitCode > 255)) ||
    typeof r.stdout !== "string" || typeof r.stderr !== "string" || new TextEncoder().encode(r.stdout + r.stderr).length > MCP_MAX_OUTPUT_BYTES ||
    typeof r.durationMs !== "number" || !Number.isSafeInteger(r.durationMs) || r.durationMs < 0 || typeof r.cleanupVerified !== "boolean") throw new Error("Invalid MCP execution evidence.");
  if (r.status === "succeeded") {
    if (r.exitCode !== 0 || r.stderr !== "" || !r.cleanupVerified) throw new Error("MCP success requires clean execution and verified cleanup.");
    parseMcpResult(JSON.parse(r.stdout));
  }
  return { schemaVersion: "mcp-execution-v1", toolId: MCP_TOOL_ID, version: MCP_TOOL_VERSION, manifestDigest: engagementHash(r.manifestDigest, "MCP manifest"),
    environmentDigest: engagementHash(r.environmentDigest, "MCP environment"), inputs: parseInputs(r.inputs), status: r.status as ToolExecutionStatus,
    exitCode: r.exitCode as number | null, stdout: r.stdout, stderr: r.stderr, durationMs: r.durationMs, cleanupVerified: r.cleanupVerified };
}
