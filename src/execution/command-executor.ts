import { commandArgv, parseCommandParameters, parseToolManifest, validateCommandInputBytes,
  type CommandParameters, type ToolManifest } from "../contracts/assessment-tool.ts";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { engagementId, strictRecord } from "../contracts/engagement.ts";
import type { PythonWorker, PythonWorkerJob, PythonWorkerResult } from "./python-worker.ts";
import { requireReviewedToolWorker, REVIEWED_JSON_TOOL_PRELUDE } from "./tool-registry.ts";

const WORKER_STATUSES = new Set(["succeeded", "failed", "timed-out", "cancelled", "output-limit", "worker-error"]);
const IDENTITY_DRIFT = "Reviewed tool identity drift.\n";

function emptyResult(status: "cancelled" | "worker-error", cleanupVerified: boolean, durationMs = 0): PythonWorkerResult {
  return { status, exitCode: null, stdout: "", stderr: "", durationMs, cleanupVerified };
}

/** Source is constructed by the host from typed options and immutable pins.
 * Model objectives, source, paths, arbitrary commands and input bytes are not
 * interpolated. Only the single reviewed argv can reach subprocess.run. */
function adapterSource(manifest: ToolManifest, parameters: CommandParameters): string {
  const pins = parameters.inputs.map(pin => ({ evidenceId: pin.evidenceId, contentHash: pin.contentHash }));
  const argv = commandArgv(parameters.options);
  const expected = [manifest.executableDigest, manifest.moduleDigest, manifest.interpreterVersion];
  return `${REVIEWED_JSON_TOOL_PRELUDE}\n${String.raw`try:
    pins=executable_and_module_pins()
    if list(pins)!=EXPECTED_IDENTITY:
        raise ValueError("identity drift")
except Exception:
    print("Reviewed tool identity drift.",file=sys.stderr)
    sys.exit(77)
try:
    payload=command_input(EXPECTED_INPUTS)
except Exception:
    print("Reviewed command requires valid pinned JSON inputs.",file=sys.stderr)
    sys.exit(1)
try:
    result=run_reviewed(REVIEWED_ARGV,payload)
except Exception:
    print("Reviewed command could not start.",file=sys.stderr)
    sys.exit(76)
sys.exit(result.returncode if result.returncode>=0 else 128-result.returncode)`.replace("EXPECTED_IDENTITY", JSON.stringify(expected))
    .replace("EXPECTED_INPUTS", JSON.stringify(pins)).replace("REVIEWED_ARGV", JSON.stringify(argv))}`;
}

function validateResult(value: unknown, parameters: CommandParameters, inputs: PythonWorkerJob["inputs"], signal?: AbortSignal): PythonWorkerResult {
  let r: Record<string, unknown>;
  try { r = strictRecord(value, ["status", "exitCode", "stdout", "stderr", "durationMs", "cleanupVerified"], "reviewed command worker result"); }
  catch { return emptyResult("worker-error", false); }
  const durationMs = typeof r.durationMs === "number" && Number.isSafeInteger(r.durationMs) && r.durationMs >= 0 ? r.durationMs : 0;
  if (typeof r.status !== "string" || !WORKER_STATUSES.has(r.status) || (r.exitCode !== null && (typeof r.exitCode !== "number" ||
    !Number.isInteger(r.exitCode) || r.exitCode < 0 || r.exitCode > 255)) || typeof r.stdout !== "string" || typeof r.stderr !== "string" ||
    typeof r.durationMs !== "number" || !Number.isSafeInteger(r.durationMs) || r.durationMs < 0 || typeof r.cleanupVerified !== "boolean") return emptyResult("worker-error", false, durationMs);
  if (new TextEncoder().encode(r.stdout + r.stderr).length > parameters.maxOutputBytes) return emptyResult("worker-error", r.cleanupVerified, durationMs);
  const result: PythonWorkerResult = { status: r.status as PythonWorkerResult["status"], exitCode: r.exitCode as number | null,
    stdout: r.stdout, stderr: r.stderr, durationMs, cleanupVerified: r.cleanupVerified };
  if (!result.cleanupVerified || (result.status === "failed" && ((result.exitCode === 77 && result.stderr === IDENTITY_DRIFT) || result.exitCode === 76))) {
    return { ...result, status: "worker-error" };
  }
  if (result.status !== "succeeded") return result;
  if (signal?.aborted) return { ...result, status: "cancelled", exitCode: null };
  // Even the reviewed subprocess output remains untrusted evidence. Accept a
  // successful receipt only for a complete JSON array of the authorized data.
  try {
    const output: unknown = JSON.parse(result.stdout);
    const expected: unknown[] = inputs.map(input => JSON.parse(input.rawContent));
    if (result.exitCode === 0 && result.stderr === "" && Array.isArray(output) && hashCanonicalValue(output) === hashCanonicalValue(expected)) return result;
  } catch { /* malformed or unsupported evidence; preserve bounded diagnostics */ }
  return { ...result, status: "worker-error" };
}

/** Execute the single registered read-only tool through the existing isolated
 * interpreter. There is deliberately no host executable or arbitrary argv API. */
export async function executeReviewedCommand(worker: PythonWorker, manifestInput: ToolManifest, parametersInput: CommandParameters,
  inputs: PythonWorkerJob["inputs"], jobId: string, signal?: AbortSignal, authorized?: () => boolean): Promise<PythonWorkerResult> {
  const manifest = parseToolManifest(manifestInput), parameters = parseCommandParameters(parametersInput);
  const qualification = requireReviewedToolWorker(worker);
  engagementId(jobId, "command attempt identity");
  if (manifestInput.digest !== manifest.digest || parameters.manifestDigest !== manifest.digest || parameters.toolId !== manifest.toolId ||
    parameters.version !== manifest.version || parameters.environmentDigest !== manifest.environmentDigest || qualification.environmentDigest !== manifest.environmentDigest ||
    qualification.imageId !== manifest.imageId || qualification.pythonVersion !== manifest.interpreterVersion) throw new Error("Reviewed command manifest or worker environment pin mismatch.");
  if (!Array.isArray(inputs)) throw new Error("Invalid command input bytes.");
  for (const input of inputs) strictRecord(input, ["evidenceId", "contentHash", "rawContent"], "command input bytes");
  validateCommandInputBytes(parameters, inputs);
  if (signal?.aborted) return emptyResult("cancelled", true);
  const source = adapterSource(manifest, parameters), sourceDigest = sha256Digest(source);
  const pinnedInputs = inputs.map(input => ({ evidenceId: input.evidenceId, contentHash: input.contentHash, rawContent: input.rawContent }));
  const started = Date.now();
  try {
    const result = await worker.execute({ jobId, scriptDigest: hashCanonicalValue({ kind: "reviewed-command-adapter-v1", manifestDigest: manifest.digest,
      argv: commandArgv(parameters.options), sourceDigest, inputs: parameters.inputs }), sourceDigest, source, inputs: pinnedInputs,
      timeoutMs: parameters.timeoutMs, maxOutputBytes: parameters.maxOutputBytes }, signal, authorized);
    return validateResult(result, parameters, pinnedInputs, signal);
  } catch {
    return emptyResult("worker-error", false, Math.max(0, Date.now() - started));
  }
}
