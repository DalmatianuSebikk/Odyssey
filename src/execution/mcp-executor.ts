import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { canonicalJson, hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { engagementId, strictRecord } from "../contracts/engagement.ts";
import { createMcpAssessmentManifest, expectedMcpResult, MCP_CLIENT_SOURCE_DIGEST, MCP_MAX_OUTPUT_BYTES, MCP_MAX_TIMEOUT_MS, MCP_PROTOCOL_VERSION,
  MCP_SERVER_SOURCE_DIGEST, parseMcpExecutionEvidence, parseMcpInvokeParameters, parseMcpManifest, reviewedMcpAdvertisement, validateMcpInputBytes,
  type McpAssessmentManifest, type McpInvokeParameters } from "../contracts/assessment-mcp.ts";
import { WEB_LAB_RESOURCES, WEB_LAB_SERVICE } from "../contracts/web-assessment.ts";
import type { Sha256Digest } from "../contracts/types.ts";
import type { PythonWorker, PythonWorkerJob, PythonWorkerResult } from "./python-worker.ts";
import { requireReviewedToolWorker } from "./tool-registry.ts";

/** Only these two repository-owned source files are eligible. Resolve from the
 * source checkout or the standalone distribution, then verify exact bytes. */
function reviewedSource(name: "cookie_metadata_client.py" | "cookie_metadata_server.py", digest: Sha256Digest): string {
  const directory = (import.meta as { dir: string }).dir;
  let bytes: Uint8Array;
  try { bytes = readFileSync(join(directory, "../../fixtures/engagement/mcp", name)); }
  catch { bytes = readFileSync(join(directory, "fixtures/engagement/mcp", name)); }
  if (sha256Digest(bytes) !== digest) throw new Error("Reviewed MCP source drift.");
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** The guest sees host-owned method and schema metadata, plus exact data pins.
 * It never receives supplied executable paths, servers, methods or objectives. */
function adapterSource(manifest: McpAssessmentManifest, parameters: McpInvokeParameters): string {
  const serverSource = reviewedSource("cookie_metadata_server.py", MCP_SERVER_SOURCE_DIGEST);
  const clientSource = reviewedSource("cookie_metadata_client.py", MCP_CLIENT_SOURCE_DIGEST);
  const config = { executable: manifest.executable, interpreterVersion: manifest.interpreterVersion,
    serverSource, serverSourceDigest: manifest.serverSourceDigest, protocolVersion: manifest.protocolVersion,
    identity: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: { tools: { listChanged: false } }, serverInfo: { name: manifest.serverId, version: manifest.version } },
    advertisement: reviewedMcpAdvertisement(), toolId: manifest.toolId,
    inputs: parameters.inputs.map(pin => ({ evidenceId: pin.evidenceId, contentHash: pin.contentHash })) };
  return `${clientSource}\nrun(json.loads(${JSON.stringify(JSON.stringify(config))}))\n`;
}

const STATUSES = new Set(["succeeded", "failed", "timed-out", "cancelled", "output-limit", "worker-error"]);
function empty(status: "cancelled" | "worker-error" | "output-limit", cleanupVerified: boolean, durationMs = 0): PythonWorkerResult {
  return { status, exitCode: null, stdout: "", stderr: "", durationMs, cleanupVerified };
}

function validateResult(value: unknown, parameters: McpInvokeParameters, inputs: PythonWorkerJob["inputs"], signal?: AbortSignal): PythonWorkerResult {
  let r: Record<string, unknown>;
  try { r = strictRecord(value, ["status", "exitCode", "stdout", "stderr", "durationMs", "cleanupVerified"], "MCP worker result"); }
  catch { return empty("worker-error", false); }
  if (typeof r.status !== "string" || !STATUSES.has(r.status) || (r.exitCode !== null && (typeof r.exitCode !== "number" || !Number.isInteger(r.exitCode) || r.exitCode < 0 || r.exitCode > 255)) ||
    typeof r.stdout !== "string" || typeof r.stderr !== "string" || typeof r.durationMs !== "number" || !Number.isSafeInteger(r.durationMs) || r.durationMs < 0 ||
    typeof r.cleanupVerified !== "boolean") return empty("worker-error", false);
  if (!r.cleanupVerified) return empty("worker-error", false, r.durationMs);
  if (new TextEncoder().encode(r.stdout + r.stderr).length > parameters.maxOutputBytes) return empty("output-limit", true, r.durationMs);
  const result: PythonWorkerResult = { status: r.status as PythonWorkerResult["status"], exitCode: r.exitCode as number | null,
    stdout: r.stdout, stderr: r.stderr, durationMs: r.durationMs, cleanupVerified: true };
  if (result.status === "failed") {
    if (result.exitCode === 78) return { ...result, status: "output-limit" };
    if (result.exitCode === 76 || result.exitCode === 77) return { ...result, status: "worker-error" };
  }
  if (result.status !== "succeeded") return result;
  if (signal?.aborted) return empty("cancelled", true, result.durationMs);
  try {
    parseMcpExecutionEvidence({ schemaVersion: "mcp-execution-v1", toolId: parameters.toolId, version: parameters.version,
      manifestDigest: parameters.manifestDigest, environmentDigest: parameters.environmentDigest, inputs: parameters.inputs, ...result });
    // The guest prints exactly one canonical object. Verify its values from
    // primary evidence rather than trusting its claims or content structure.
    if (result.stdout === canonicalJson(expectedMcpResult(inputs)) + "\n") return result;
  } catch { /* malformed response; never admit it as a successful result */ }
  return { ...result, status: "worker-error" };
}

/** A distinct operational adapter; the informational HTTP client remains a
 * resources-only path. No arbitrary MCP configuration is accepted here. */
export class McpDispatchDenied extends Error {}

export async function executeAssessmentMcp(worker: PythonWorker, manifestInput: McpAssessmentManifest, parametersInput: McpInvokeParameters,
  inputs: PythonWorkerJob["inputs"], jobId: string, signal?: AbortSignal, authorized?: () => boolean): Promise<PythonWorkerResult> {
  let manifest: McpAssessmentManifest, parameters: McpInvokeParameters, source: string, sourceDigest: Sha256Digest, pinnedInputs: PythonWorkerJob["inputs"];
  try {
    manifest = parseMcpManifest(manifestInput); parameters = parseMcpInvokeParameters(parametersInput);
    const q = requireReviewedToolWorker(worker);
    engagementId(jobId, "MCP attempt identity");
    if (manifestInput.digest !== manifest.digest || parameters.manifestDigest !== manifest.digest || parameters.toolId !== manifest.toolId ||
      parameters.version !== manifest.version || parameters.environmentDigest !== manifest.environmentDigest || q.environmentDigest !== manifest.environmentDigest ||
      q.imageId !== manifest.imageId || q.runtimeDigest !== manifest.runtimeDigest || q.pythonVersion !== manifest.interpreterVersion) throw new Error("MCP review or worker identity pin mismatch.");
    validateMcpInputBytes(parameters, inputs);
    if (signal?.aborted) return empty("cancelled", true);
    source = adapterSource(manifest, parameters); sourceDigest = sha256Digest(source);
    pinnedInputs = inputs.map(input => ({ evidenceId: input.evidenceId, contentHash: input.contentHash, rawContent: input.rawContent }));
  } catch (error) {
    throw new McpDispatchDenied(error instanceof Error ? error.message : "MCP pre-invocation gate denied dispatch.");
  }
  const started = Date.now();
  try {
    const result = await worker.execute({ jobId, scriptDigest: hashCanonicalValue({ kind: "reviewed-assessment-mcp-v1", manifestDigest: manifest.digest, sourceDigest, inputs: parameters.inputs }),
      sourceDigest, source, inputs: pinnedInputs, timeoutMs: parameters.timeoutMs, maxOutputBytes: parameters.maxOutputBytes }, signal, authorized);
    return validateResult(result, parameters, pinnedInputs, signal);
  } catch { return empty("worker-error", false, Math.max(0, Date.now() - started)); }
}

/** Qualification exercises all admitted calls over actual guest stdio, including
 * a controlled nonuniform cookie sample. It has no target interaction. */
export async function qualifyAssessmentMcp(worker: PythonWorker): Promise<McpAssessmentManifest> {
  const q = requireReviewedToolWorker(worker);
  const manifest = createMcpAssessmentManifest({ imageId: q.imageId, environmentDigest: q.environmentDigest, runtimeDigest: q.runtimeDigest, interpreterVersion: q.pythonVersion });
  const inputs = WEB_LAB_RESOURCES.map((resource, index) => {
    const rawContent = JSON.stringify({ schemaVersion: "web-acquisition-v1", serviceId: WEB_LAB_SERVICE,
      resourceId: resource.fixtureId, path: resource.path, operation: resource.capabilityId, outcome: "observed", status: 200,
      contentType: "application/json", nosniff: true, cookieSecure: index === 0 ? true : null, cookieHttpOnly: index === 0 ? false : null,
      cookieState: ["consistent", "absent", "conflicting"][index], discovered: [], excluded: [], bodyBytes: 2, bodyDigest: sha256Digest("{}"),
      transport: { kind: "owned-loopback-http", address: "127.0.0.1", port: 1, requestCount: 1, tls: "not-applicable", dns: "not-used" } });
    return { evidenceId: `ev-mcp-qualification-${index}`, contentHash: sha256Digest(rawContent), rawContent };
  });
  const parameters = parseMcpInvokeParameters({ toolId: manifest.toolId, version: manifest.version, manifestDigest: manifest.digest,
    environmentDigest: manifest.environmentDigest, inputs: inputs.map(input => ({ evidenceId: input.evidenceId, contentHash: input.contentHash, runId: "mcp-qualification" })),
    timeoutMs: MCP_MAX_TIMEOUT_MS, maxOutputBytes: MCP_MAX_OUTPUT_BYTES, objective: "Verify the reviewed synthetic MCP tool identity and result." });
  // No mission attempt identity is allocated for this operator setup probe.
  const jobId = `mcp-qualify-${randomUUID()}`;
  const result = await executeAssessmentMcp(worker, manifest, parameters, inputs, jobId);
  if (result.status !== "succeeded" || !result.cleanupVerified) throw new Error("Reviewed MCP tool qualification failed.");
  return manifest;
}
