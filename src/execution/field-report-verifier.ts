import { canonicalJson, hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import type { FieldWebReport } from "../views/field-web-report.ts";
import type { PythonWorker, PythonWorkerResult } from "./python-worker.ts";
import { requireReviewedToolWorker } from "./tool-registry.ts";

/** Fixed offline review code. The worker receives counts and flags only. */
const SOURCE = `import json,sys
inputs=json.load(sys.stdin)
if len(inputs)!=1: raise ValueError('input count')
x=json.loads(inputs[0]['rawContent'])
if set(x)!={'attempted','reportedObserved','reportedCheckFindings','rows'}: raise ValueError('schema')
a,o,f=(x[k] for k in ('attempted','reportedObserved','reportedCheckFindings'))
if not all(type(v) is int and v>=0 for v in (a,o,f)) or a>150 or o>150 or f>9600: raise ValueError('counts')
rows=x['rows']
if type(rows) is not list or len(rows)>150: raise ValueError('rows')
for row in rows:
    if set(row)!={'observed','failedChecks'} or type(row['observed']) is not bool or type(row['failedChecks']) is not int or not 0<=row['failedChecks']<=64: raise ValueError('row')
observed=sum(row['observed'] for row in rows)
findings=sum(row['failedChecks'] for row in rows)
print(json.dumps({'observations':len(rows),'observed':observed,'failedChecks':findings,'consistent':observed==o and findings==f and observed<=a},sort_keys=True,separators=(',',':')))
`;

export const FIELD_REPORT_TOOL_SOURCE_DIGEST = sha256Digest(SOURCE);
export const FIELD_REPORT_TOOL_DIGEST = hashCanonicalValue({ id: "field-report-totals", version: 1, sourceDigest: FIELD_REPORT_TOOL_SOURCE_DIGEST, timeoutMs: 10000, maxOutputBytes: 2048 });

export interface FieldReportReviewInput {
  readonly attempted: number;
  readonly reportedObserved: number;
  readonly reportedCheckFindings: number;
  readonly rows: readonly { readonly observed: boolean; readonly failedChecks: number }[];
}

export function fieldReportReviewInput(report: FieldWebReport): FieldReportReviewInput {
  const input = {
    attempted: report.requests.attempted,
    reportedObserved: report.requests.observed,
    reportedCheckFindings: report.findings.filter(finding => finding.source === "deterministic-check").length,
    rows: report.observations.map(observation => ({ observed: observation.outcome === "observed", failedChecks: observation.failedChecks.length })),
  };
  expectedFieldReportReview(input);
  return input;
}

export function expectedFieldReportReview(input: FieldReportReviewInput) {
  const bounded = (value: number, limit: number) => Number.isSafeInteger(value) && value >= 0 && value <= limit;
  if (!bounded(input.attempted, 150) || !bounded(input.reportedObserved, 150) || !bounded(input.reportedCheckFindings, 9600) || input.rows.length > 150 ||
      input.rows.some(row => typeof row.observed !== "boolean" || !bounded(row.failedChecks, 64))) throw new Error("Invalid bounded field report totals.");
  const observed = input.rows.filter(row => row.observed).length;
  const failedChecks = input.rows.reduce((total, row) => total + row.failedChecks, 0);
  return { observations: input.rows.length, observed, failedChecks,
    consistent: observed === input.reportedObserved && failedChecks === input.reportedCheckFindings && observed <= input.attempted };
}

export async function executeFieldReportReview(worker: PythonWorker, jobId: string, input: FieldReportReviewInput, authorized: () => boolean, signal?: AbortSignal): Promise<PythonWorkerResult> {
  requireReviewedToolWorker(worker);
  expectedFieldReportReview(input);
  if (!authorized() || signal?.aborted) return { status: "cancelled", exitCode: null, stdout: "", stderr: "", durationMs: 0, cleanupVerified: true };
  const rawContent = canonicalJson(input);
  return worker.execute({ jobId, source: SOURCE, sourceDigest: FIELD_REPORT_TOOL_SOURCE_DIGEST, scriptDigest: FIELD_REPORT_TOOL_DIGEST,
    inputs: [{ evidenceId: "field-report-totals", contentHash: sha256Digest(rawContent), rawContent }], timeoutMs: 10000, maxOutputBytes: 2048 }, signal, authorized);
}

export function verifyFieldReportReview(result: PythonWorkerResult, input: FieldReportReviewInput): boolean {
  if (result.status !== "succeeded" || result.exitCode !== 0 || !result.cleanupVerified || result.stderr !== "" || typeof result.stdout !== "string") return false;
  try { return hashCanonicalValue(strictJson(result.stdout, 2048)) === hashCanonicalValue(expectedFieldReportReview(input)); }
  catch { return false; }
}
