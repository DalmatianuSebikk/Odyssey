import { canonicalJson, hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { controlCoverageOutcome } from "../contracts/offline-control-evidence.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import { strictRecord } from "../contracts/engagement.ts";
import type { PythonWorker, PythonWorkerResult } from "./python-worker.ts";
import { requireReviewedToolWorker } from "./tool-registry.ts";

/** Fixed reviewed code; no operator/model source, paths or opaque identifiers
 * are interpolated. Only bounded numeric aggregate counts enter the guest. */
const SOURCE = `import json,sys
inputs=json.load(sys.stdin)
if len(inputs)!=1: raise ValueError('input count')
x=json.loads(inputs[0]['rawContent'])
if set(x)!={'expectedEventCount','observedEventCount','matchedDetectionCount','missingArtifactCount'}: raise ValueError('schema')
e,o,d,m=(x[k] for k in ('expectedEventCount','observedEventCount','matchedDetectionCount','missingArtifactCount'))
if not all(type(v) is int and v>=0 for v in (e,o,d,m)) or not d<=o<=e: raise ValueError('counts')
outcome='inconclusive' if m or e==0 or o<e else 'gap' if d<o else 'covered'
print(json.dumps({'expectedEventCount':e,'observedEventCount':o,'matchedDetectionCount':d,'outcome':outcome},sort_keys=True,separators=(',',':')))
`;
export const OFFLINE_CONTROL_WORKER_SOURCE_DIGEST = sha256Digest(SOURCE);
export const OFFLINE_CONTROL_TOOL_MANIFEST = { toolId: "offline-control-count-verifier", version: "1", sourceDigest: OFFLINE_CONTROL_WORKER_SOURCE_DIGEST,
  effect: "isolated-read-only-numeric-verification", inputClass: "minimized-control-aggregate", timeoutMs: 10000, maxOutputBytes: 2048 } as const;
export const OFFLINE_CONTROL_TOOL_DIGEST = hashCanonicalValue(OFFLINE_CONTROL_TOOL_MANIFEST);
export interface OfflineWorkerInput { readonly expectedEventCount: number; readonly observedEventCount: number; readonly matchedDetectionCount: number; readonly missingArtifactCount: number }

export function expectedOfflineWorkerOutput(counts: OfflineWorkerInput) {
  const { expectedEventCount, observedEventCount, matchedDetectionCount, missingArtifactCount } = counts;
  if (!Number.isSafeInteger(missingArtifactCount) || missingArtifactCount < 0 || missingArtifactCount > 32) throw new Error("Invalid missing artifact count.");
  const coverage = controlCoverageOutcome(expectedEventCount, observedEventCount, matchedDetectionCount);
  return { expectedEventCount, observedEventCount, matchedDetectionCount, outcome: missingArtifactCount ? "inconclusive" : coverage };
}

export async function executeOfflineControlWorker(worker: PythonWorker, jobId: string, counts: OfflineWorkerInput, authorized: () => boolean, signal?: AbortSignal): Promise<PythonWorkerResult> {
  requireReviewedToolWorker(worker);
  expectedOfflineWorkerOutput(counts);
  if (!authorized() || signal?.aborted) return { status: "cancelled", exitCode: null, stdout: "", stderr: "", durationMs: 0, cleanupVerified: true };
  const rawContent = canonicalJson(counts);
  return await worker.execute({ jobId, source: SOURCE, sourceDigest: OFFLINE_CONTROL_WORKER_SOURCE_DIGEST, scriptDigest: OFFLINE_CONTROL_TOOL_DIGEST,
    inputs: [{ evidenceId: "offline-aggregate", contentHash: sha256Digest(rawContent), rawContent }], timeoutMs: OFFLINE_CONTROL_TOOL_MANIFEST.timeoutMs,
    maxOutputBytes: OFFLINE_CONTROL_TOOL_MANIFEST.maxOutputBytes }, signal, authorized);
}

export function verifyOfflineWorkerOutput(result: PythonWorkerResult, counts: OfflineWorkerInput): boolean {
  if (result.status !== "succeeded" || result.exitCode !== 0 || result.cleanupVerified !== true || result.stderr !== "" ||
      typeof result.stdout !== "string" || new TextEncoder().encode(result.stdout).length > OFFLINE_CONTROL_TOOL_MANIFEST.maxOutputBytes) return false;
  try {
    const value = strictRecord(strictJson(result.stdout), ["expectedEventCount", "observedEventCount", "matchedDetectionCount", "outcome"], "offline worker output");
    return hashCanonicalValue(value) === hashCanonicalValue(expectedOfflineWorkerOutput(counts));
  } catch { return false; }
}
