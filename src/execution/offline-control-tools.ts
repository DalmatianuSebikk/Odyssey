import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_QUALIFICATION_ARTIFACTS } from "../contracts/assessment-qualification.ts";
import { commandArgv, JSON_FORMAT_EXECUTABLE } from "../contracts/assessment-tool.ts";
import { canonicalJson, hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { engagementHash, engagementId, strictRecord } from "../contracts/engagement.ts";
import { OFFLINE_CONTROL_MAX_EVENTS } from "../contracts/offline-control-evidence.ts";
import type { Sha256Digest } from "../contracts/types.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import { expectedOfflineWorkerOutput, type OfflineWorkerInput } from "./offline-control-worker.ts";
import type { PythonWorker, PythonWorkerJob, PythonWorkerResult } from "./python-worker.ts";
import { requireReviewedToolWorker, REVIEWED_JSON_TOOL_PRELUDE } from "./tool-registry.ts";

export type OfflineControlToolKind = "command" | "mcp";
const MAX_EVENTS = OFFLINE_CONTROL_MAX_EVENTS * MAX_QUALIFICATION_ARTIFACTS;
const INPUT_FIELDS = ["expectedEventCount", "observedEventCount", "matchedDetectionCount", "missingArtifactCount"] as const;
const RESULT_FIELDS = ["expectedEventCount", "observedEventCount", "matchedDetectionCount", "outcome"] as const;
const SERVER_ID = "odyssey-offline-control-aggregate";
const MCP_TOOL_ID = "offline-control-count-summary";
const VERSION = "1.0.0";
const PROTOCOL = "2025-06-18";
const COMMAND_ARGV = commandArgv({ sortKeys: true, indent: 2 });
const MCP_ARGV = ["-I", "-S", "-B", "-u", "-c"] as const;
const CLIENT_SOURCE_DIGEST = "sha256:8ba6a637c29a2979e0003f7cf86881f904e09d2ae7c37dd93de08aeef679ab33" as const;
const SERVER_SOURCE_DIGEST = "sha256:33a6615b4d3e891a8e9aa0a70941355f056d63f484e58f0b2e5aec749cd18411" as const;

// Independently pin the exact schema and advertisement expected from the
// reviewed guest service. The server authors its own advertised schema.
const closedObject = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const countSchema = (maximum: number) => ({ type: "integer", minimum: 0, maximum });
const inputSchema = closedObject(Object.fromEntries(INPUT_FIELDS.map(field => [field, countSchema(field === "missingArtifactCount" ? MAX_QUALIFICATION_ARTIFACTS : MAX_EVENTS)])));
const resultSchema = closedObject({ ...Object.fromEntries(INPUT_FIELDS.slice(0, 3).map(field => [field, countSchema(MAX_EVENTS)])), outcome: { type: "string", enum: ["covered", "gap", "inconclusive"] } });
const advertisement = { name: MCP_TOOL_ID, description: "Summarize exactly four bounded numeric offline control aggregates.",
  inputSchema, outputSchema: resultSchema, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } };
const identity = { protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: SERVER_ID, version: VERSION } };

// Shared host-owned adapter logic. The pinned input has only four integer
// counts. Source, argv, peer, and identity are never selected by a caller.
const NUMERIC_SOURCE = `${String.raw`
def numeric_counts(value):
    fields=("expectedEventCount","observedEventCount","matchedDetectionCount","missingArtifactCount")
    if type(value) is not dict or set(value)!=set(fields):
        raise ValueError("unsupported aggregate")
    e,o,d,m=(value[k] for k in fields)
    if not all(type(v) is int and v>=0 for v in (e,o,d,m)) or not d<=o<=e<=`}${MAX_EVENTS}${String.raw` or m>`}${MAX_QUALIFICATION_ARTIFACTS}${String.raw`:
        raise ValueError("invalid aggregate counts")
    return value


def summarize_counts(x):
    e,o,d,m=(x[k] for k in ("expectedEventCount","observedEventCount","matchedDetectionCount","missingArtifactCount"))
    outcome="inconclusive" if m or e==0 or o<e else "gap" if d<o else "covered"
    return {"expectedEventCount":e,"observedEventCount":o,"matchedDetectionCount":d,"outcome":outcome}
`}`;
const COMMAND_SOURCE = String.raw`
def tool_result(config, payload, counts):
    # Actually run the fixed reviewed JSON formatter, then verify the exact
    # count data returned by it before deriving a result in this guest.
    result=run_reviewed(config["argv"],payload,capture=True)
    if result.returncode!=0 or result.stderr or len(result.stdout)>2048:
        raise ValueError("reviewed command failed")
    rows=json.loads(result.stdout.decode("utf-8"),parse_constant=reject_constant,object_pairs_hook=unique_pairs)
    if type(rows) is not list or len(rows)!=1 or numeric_counts(rows[0])!=counts:
        raise ValueError("reviewed command changed aggregate")
    return summarize_counts(rows[0])
`;
const MCP_SOURCE = String.raw`
def tool_result(config, payload, counts):
    return invoke_aggregate_mcp(config,counts)
`;
const RUN_SOURCE = String.raw`
def run_offline_tool(config):
    try:
        binary,module,version=executable_and_module_pins()
        if version!=config["interpreterVersion"] or (config["identityPins"] is not None and [binary,module]!=config["identityPins"]):
            raise ValueError("tool identity drift")
    except Exception:
        print("Offline reviewed tool identity drift.",file=sys.stderr)
        sys.exit(77)
    try:
        payload=command_input(config["inputs"])
        rows=json.loads(payload,parse_constant=reject_constant,object_pairs_hook=unique_pairs)
        if type(rows) is not list or len(rows)!=1:
            raise ValueError("input count")
        counts=numeric_counts(rows[0])
        result=tool_result(config,payload,counts)
        if config["identityPins"] is None:
            result={"executable":sys.executable,"executableDigest":binary,"moduleDigest":module,"interpreterVersion":version,"result":result}
        print(json.dumps(result,ensure_ascii=True,allow_nan=False,sort_keys=True,separators=(",",":")),flush=True)
    except Exception:
        print("Offline reviewed tool failed inside the guest.",file=sys.stderr)
        sys.exit(76)
`;
const COMMON_SOURCE = `${REVIEWED_JSON_TOOL_PRELUDE}\n${NUMERIC_SOURCE}\n${RUN_SOURCE}`;
const commonDefinition = { schemaVersion: "offline-control-tool-v1", version: VERSION, executable: JSON_FORMAT_EXECUTABLE,
  inputClass: "minimized-control-aggregate", effect: "isolated-read-only-numeric-verification", timeoutMs: 10000, maxOutputBytes: 2048,
  argumentSchemaDigest: hashCanonicalValue(inputSchema), resultSchemaDigest: hashCanonicalValue(resultSchema) } as const;

/** Fixed definitions are separately digestible before a worker is selected.
 * Actual qualification adds the observed identities and environment pins. */
export const OFFLINE_CONTROL_TOOL_DEFINITIONS = {
  command: { ...commonDefinition, kind: "command", toolId: "offline-control-reviewed-json-format", argv: COMMAND_ARGV,
    sourceDigest: sha256Digest(`${COMMON_SOURCE}\n${COMMAND_SOURCE}`) },
  mcp: { ...commonDefinition, kind: "mcp", toolId: MCP_TOOL_ID, serverId: SERVER_ID, protocolVersion: PROTOCOL, argv: MCP_ARGV,
    sourceDigest: hashCanonicalValue({ common: sha256Digest(`${COMMON_SOURCE}\n${MCP_SOURCE}`), client: CLIENT_SOURCE_DIGEST, server: SERVER_SOURCE_DIGEST }),
    clientSourceDigest: CLIENT_SOURCE_DIGEST, serverSourceDigest: SERVER_SOURCE_DIGEST, advertisementDigest: hashCanonicalValue(advertisement),
    destination: "isolated-guest-stdio", maxInvocations: 1 },
} as const;
export const OFFLINE_CONTROL_TOOL_DEFINITION_DIGESTS = {
  command: hashCanonicalValue(OFFLINE_CONTROL_TOOL_DEFINITIONS.command), mcp: hashCanonicalValue(OFFLINE_CONTROL_TOOL_DEFINITIONS.mcp),
} as const;

type Definition = typeof OFFLINE_CONTROL_TOOL_DEFINITIONS[OfflineControlToolKind];
export type OfflineControlToolManifest = Definition & {
  readonly imageId: Sha256Digest; readonly environmentDigest: Sha256Digest; readonly runtimeDigest: Sha256Digest;
  readonly interpreterVersion: string; readonly executableDigest: Sha256Digest; readonly moduleDigest: Sha256Digest; readonly digest: Sha256Digest;
};

function definitionFor(kind: unknown): Definition {
  if (kind !== "command" && kind !== "mcp") throw new Error("Unreviewed offline control tool kind.");
  return OFFLINE_CONTROL_TOOL_DEFINITIONS[kind];
}

export function parseOfflineControlToolManifest(value: unknown): OfflineControlToolManifest {
  if (typeof value !== "object" || !value || !("kind" in value)) throw new Error("Missing offline tool manifest.");
  const definition = definitionFor(value.kind);
  const fields = ["imageId", "environmentDigest", "runtimeDigest", "interpreterVersion", "executableDigest", "moduleDigest", "digest"];
  const r = strictRecord(value, [...Object.keys(definition), ...fields], "offline tool manifest");
  for (const [key, expected] of Object.entries(definition)) {
    if (r[key] === undefined || hashCanonicalValue(r[key]) !== hashCanonicalValue(expected)) throw new Error("Unreviewed offline tool identity, schema, source or argument pin.");
  }
  if (typeof r.interpreterVersion !== "string" || !/^3\.[0-9]+\.[0-9]+$/.test(r.interpreterVersion)) throw new Error("Unsupported offline tool interpreter version.");
  const body = { ...definition, imageId: engagementHash(r.imageId, "worker image"), environmentDigest: engagementHash(r.environmentDigest, "worker environment"),
    runtimeDigest: engagementHash(r.runtimeDigest, "worker runtime"), interpreterVersion: r.interpreterVersion,
    executableDigest: engagementHash(r.executableDigest, "tool executable"), moduleDigest: engagementHash(r.moduleDigest, "reviewed module") };
  const digest = hashCanonicalValue(body);
  if (r.digest !== digest) throw new Error("Offline tool manifest digest mismatch.");
  return { ...body, digest };
}

function parseCounts(value: unknown): OfflineWorkerInput {
  const r = strictRecord(value, INPUT_FIELDS, "offline aggregate counts");
  const counts = { expectedEventCount: r.expectedEventCount as number, observedEventCount: r.observedEventCount as number,
    matchedDetectionCount: r.matchedDetectionCount as number, missingArtifactCount: r.missingArtifactCount as number };
  expectedOfflineWorkerOutput(counts);
  if (counts.expectedEventCount > MAX_EVENTS) throw new Error("Offline aggregate event count exceeds the reviewed limit.");
  return counts;
}

/** Resolve only reviewed repository-owned sources in source or bundle mode. */
function reviewedSource(name: "control_aggregate_client.py" | "control_aggregate_server.py", digest: Sha256Digest): string {
  const directory = (import.meta as { dir: string }).dir;
  let bytes: Uint8Array;
  try { bytes = readFileSync(join(directory, "../../fixtures/engagement/offline-tools", name)); }
  catch { bytes = readFileSync(join(directory, "fixtures/engagement/offline-tools", name)); }
  if (sha256Digest(bytes) !== digest) throw new Error("Reviewed offline MCP source drift.");
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function makeJob(kind: OfflineControlToolKind, jobId: string, counts: OfflineWorkerInput, interpreterVersion: string, manifest: OfflineControlToolManifest | null): PythonWorkerJob {
  const definition = definitionFor(kind);
  const rawContent = canonicalJson(parseCounts(counts));
  const input = { evidenceId: "offline-aggregate", contentHash: sha256Digest(rawContent), rawContent };
  const config = { inputs: [{ evidenceId: input.evidenceId, contentHash: input.contentHash }], interpreterVersion,
    identityPins: manifest ? [manifest.executableDigest, manifest.moduleDigest] : null,
    ...(kind === "command" ? { argv: COMMAND_ARGV } : { executable: JSON_FORMAT_EXECUTABLE, toolId: MCP_TOOL_ID, protocolVersion: PROTOCOL,
      serverSource: reviewedSource("control_aggregate_server.py", SERVER_SOURCE_DIGEST), serverSourceDigest: SERVER_SOURCE_DIGEST,
      advertisement, advertisementDigest: hashCanonicalValue(advertisement), argumentSchemaDigest: hashCanonicalValue(inputSchema), resultSchemaDigest: hashCanonicalValue(resultSchema), identity }) };
  const adapter = kind === "command" ? COMMAND_SOURCE : `${reviewedSource("control_aggregate_client.py", CLIENT_SOURCE_DIGEST)}\n${MCP_SOURCE}`;
  const source = `${COMMON_SOURCE}\n${adapter}\nrun_offline_tool(json.loads(${JSON.stringify(JSON.stringify(config))}))\n`;
  const sourceDigest = sha256Digest(source);
  return { jobId, source, sourceDigest, scriptDigest: hashCanonicalValue({ definitionDigest: OFFLINE_CONTROL_TOOL_DEFINITION_DIGESTS[kind],
    manifestDigest: manifest?.digest ?? null, sourceDigest, inputDigest: input.contentHash }), inputs: [input], timeoutMs: definition.timeoutMs, maxOutputBytes: definition.maxOutputBytes };
}

const STATUSES = ["succeeded", "failed", "timed-out", "cancelled", "output-limit", "worker-error"] as const;
function empty(status: "cancelled" | "worker-error" | "output-limit", cleanupVerified: boolean, durationMs = 0): PythonWorkerResult {
  return { status, exitCode: null, stdout: "", stderr: "", durationMs, cleanupVerified };
}

function normalizeResult(value: unknown, maxOutputBytes: number): PythonWorkerResult {
  try {
    const r = strictRecord(value, ["status", "exitCode", "stdout", "stderr", "durationMs", "cleanupVerified"], "offline tool worker result");
    if (!STATUSES.some(status => status === r.status) || (r.exitCode !== null && (typeof r.exitCode !== "number" || !Number.isInteger(r.exitCode) || r.exitCode < 0 || r.exitCode > 255)) ||
      typeof r.stdout !== "string" || typeof r.stderr !== "string" || typeof r.durationMs !== "number" || !Number.isSafeInteger(r.durationMs) || r.durationMs < 0 || typeof r.cleanupVerified !== "boolean") return empty("worker-error", false);
    if (!r.cleanupVerified) return empty("worker-error", false, r.durationMs);
    if (new TextEncoder().encode(r.stdout + r.stderr).length > maxOutputBytes) return empty("output-limit", true, r.durationMs);
    if (r.status === "succeeded") return { status: "succeeded", exitCode: r.exitCode as number | null, stdout: r.stdout, stderr: r.stderr, durationMs: r.durationMs, cleanupVerified: true };
    return { status: r.status as PythonWorkerResult["status"], exitCode: r.exitCode as number | null, stdout: "", stderr: "", durationMs: r.durationMs, cleanupVerified: true };
  } catch { return empty("worker-error", false); }
}

async function runTool(worker: PythonWorker, job: PythonWorkerJob, authorized: () => boolean, signal?: AbortSignal): Promise<PythonWorkerResult> {
  if (!authorized() || signal?.aborted) return empty("cancelled", true);
  const start = Date.now();
  let result: PythonWorkerResult;
  try { result = normalizeResult(await worker.execute(job, signal, authorized), job.maxOutputBytes); }
  catch { return empty("worker-error", false, Math.max(0, Date.now() - start)); }
  if (signal?.aborted || !authorized()) return empty("cancelled", result.cleanupVerified, result.durationMs);
  return result;
}

function matchingOutput(value: unknown, counts: OfflineWorkerInput): boolean {
  const result = strictRecord(value, RESULT_FIELDS, "offline tool output");
  return hashCanonicalValue(result) === hashCanonicalValue(expectedOfflineWorkerOutput(counts));
}

/** Independent verification from the exact aggregate. Guest claims and even
 * well-formed JSON cannot establish a result without matching the host oracle. */
export function verifyOfflineControlToolOutput(resultValue: PythonWorkerResult, countsValue: OfflineWorkerInput, manifestValue: unknown): boolean {
  try {
    const manifest = parseOfflineControlToolManifest(manifestValue), counts = parseCounts(countsValue), result = normalizeResult(resultValue, manifest.maxOutputBytes);
    return result.status === "succeeded" && result.exitCode === 0 && result.stderr === "" && result.cleanupVerified && matchingOutput(strictJson(result.stdout), counts);
  } catch { return false; }
}

export async function executeOfflineControlTool(worker: PythonWorker, jobId: string, manifestValue: unknown, counts: OfflineWorkerInput,
  authorized: () => boolean, signal?: AbortSignal): Promise<PythonWorkerResult> {
  const q = requireReviewedToolWorker(worker), manifest = parseOfflineControlToolManifest(manifestValue);
  engagementId(jobId, "offline control tool attempt");
  if (q.imageId !== manifest.imageId || q.environmentDigest !== manifest.environmentDigest || q.runtimeDigest !== manifest.runtimeDigest || q.pythonVersion !== manifest.interpreterVersion) throw new Error("Offline control tool worker identity drift.");
  const job = makeJob(manifest.kind, jobId, counts, q.pythonVersion, manifest);
  const result = await runTool(worker, job, authorized, signal);
  if (result.status === "succeeded" && !verifyOfflineControlToolOutput(result, counts, manifest)) return empty("worker-error", result.cleanupVerified, result.durationMs);
  return result;
}

export class OfflineControlToolQualificationError extends Error {
  constructor(message: string, readonly result: PythonWorkerResult) { super(message); }
}
const PROBE_COUNTS: OfflineWorkerInput = { expectedEventCount: 5, observedEventCount: 5, matchedDetectionCount: 3, missingArtifactCount: 0 };
/** Qualify the exact reviewed command or peer over a fixed synthetic numeric
 * probe. The caller supplies and reserves the durable job ID before dispatch. */
export async function qualifyOfflineControlTool(worker: PythonWorker, kind: OfflineControlToolKind, jobId: string, authorized: () => boolean,
  signal?: AbortSignal): Promise<OfflineControlToolManifest> {
  const q = requireReviewedToolWorker(worker), definition = definitionFor(kind);
  engagementId(jobId, "offline tool qualification attempt");
  const job = makeJob(kind, jobId, PROBE_COUNTS, q.pythonVersion, null);
  const result = await runTool(worker, job, authorized, signal);
  if (result.status !== "succeeded" || result.exitCode !== 0 || result.stderr !== "" || !result.cleanupVerified) throw new OfflineControlToolQualificationError("Reviewed offline tool qualification execution failed.", result);
  try {
    const receipt = strictRecord(strictJson(result.stdout), ["executable", "executableDigest", "moduleDigest", "interpreterVersion", "result"], "offline tool qualification receipt");
    if (receipt.executable !== JSON_FORMAT_EXECUTABLE || receipt.interpreterVersion !== q.pythonVersion || !matchingOutput(receipt.result, PROBE_COUNTS)) throw new Error("Unexpected qualification receipt.");
    const body = { ...definition, imageId: q.imageId, environmentDigest: q.environmentDigest, runtimeDigest: q.runtimeDigest, interpreterVersion: q.pythonVersion,
      executableDigest: engagementHash(receipt.executableDigest, "qualified executable"), moduleDigest: engagementHash(receipt.moduleDigest, "qualified module") };
    return parseOfflineControlToolManifest({ ...body, digest: hashCanonicalValue(body) });
  } catch { throw new OfflineControlToolQualificationError("Reviewed offline tool qualification result or identity mismatch.", empty("worker-error", result.cleanupVerified, result.durationMs)); }
}
