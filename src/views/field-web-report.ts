import { MISSION_REPORT_ARTIFACT, parseMissionReport, type MissionReportFinding } from "../contracts/mission-report.ts";
import { hashCanonicalValue } from "../contracts/canonical.ts";
import type { AssessmentPlanRevision, EngagementRevision } from "../contracts/engagement.ts";
import { FIELD_WEB_MAX_ATTEMPTS, fieldWebAttemptKey, isFieldWebParameters, parseFieldWebAcquisition, type FieldWebParameters } from "../contracts/field-web.ts";
import type { KnowledgeReferenceSource } from "../contracts/context-integration.ts";
import type { EvidenceRecord, Sha256Digest } from "../contracts/types.ts";
import { isWebOperation } from "../contracts/web-scope.ts";
import { fieldWebCheckSeverity, type FieldWebSeverity } from "../discovery/web-engagement/field.ts";
import type { AssessmentActionReceipt, AssessmentConcern, AssessmentStepRecord } from "../monolith/engagement.ts";

/** Human titles for deterministic checks. A failed check is an observation for the operator, never a confirmed vulnerability. */
export const FIELD_WEB_CHECK_TITLES: Readonly<Record<string, string>> = {
  "https-redirect": "HTTP origin does not redirect to HTTPS",
  hsts: "Strict-Transport-Security is missing or short",
  "x-content-type-options": "X-Content-Type-Options is missing",
  "frame-protection": "Clickjacking protection is missing",
  "referrer-policy": "Referrer-Policy is missing or unsafe",
  "cookie-secure": "Cookie set without the Secure flag",
  "cookie-httponly": "Cookie set without the HttpOnly flag",
  "cookie-samesite": "Cookie set without a SameSite attribute",
  "tls-trust": "TLS certificate is not trusted",
  "tls-expiry": "TLS certificate expires soon or has expired",
  "version-disclosure": "Software version disclosed in headers",
  "directory-listing": "Directory listing served",
  "sensitive-exposure": "Sensitive file exposed",
  robots: "robots.txt observation",
  "server-error": "Server error response",
  "authentication-challenge": "Authentication challenge observed",
  cors: "Cross-origin policy observation",
  unreachable: "Target did not answer",
};

export const FIELD_WEB_REPORT_LIMITATIONS: readonly string[] = [
  "Every item is an observation for the operator. Nothing in this report is a confirmed vulnerability.",
  "Only read-only GET and HEAD requests inside the approved origins were made.",
  "Original responses stay on this machine; the model saw derived, redacted text only.",
  "Checks are deterministic header, cookie and certificate rules; they do not replace manual testing.",
  "Links were extracted with a textual parser; script-only navigation and authenticated areas were not assessed.",
];
const FIELD_WEB_PYTHON_LIMITATION = "Local Python analyses are model-authored interpretations of redacted observations from the isolated worker; they are not verification.";

export type FieldWebFindingSeverity = FieldWebSeverity | "unassessed";
/** One isolated Python analysis of the run. It interpreted redacted observations only and verifies nothing. */
export interface FieldWebAnalysis {
  readonly evidenceId: string;
  readonly scriptId: string;
  readonly scriptDigest: Sha256Digest;
  readonly status: string;
  readonly exitCode: number | null;
  /** Bounded head of the isolated worker's standard output and tail of its error output. */
  readonly stdout: string;
  readonly stderr: string;
  /** Evidence identifiers of the acquisitions the script read. */
  readonly inputs: readonly string[];
}
export interface FieldWebFinding {
  readonly id: string;
  readonly source: "deterministic-check" | "model-review-request" | "availability";
  readonly severity: FieldWebFindingSeverity;
  readonly title: string;
  /** Observed by a rule, raised by the model and awaiting a person, or reviewed by the operator. */
  readonly status: "observed" | "raised" | "reviewed";
  readonly origin: string | null;
  readonly path: string | null;
  readonly evidenceId: string | null;
  readonly detail: string;
}
export interface FieldWebObservation {
  readonly origin: string;
  readonly path: string;
  readonly method: string;
  readonly operation: string;
  readonly outcome: string;
  readonly status: number | null;
  readonly title: string | null;
  readonly failedChecks: readonly string[];
  readonly evidenceId: string;
}
/** One shell line the survey's model ran inside the worker, with the bounded output the worker returned. */
export interface FieldWebCommand {
  readonly evidenceId: string;
  readonly command: string;
  readonly status: string;
  readonly exitCode: number | null;
  readonly output: string;
}

export interface FieldWebReport {
  readonly schemaVersion: "field-web-report-v1";
  readonly engagementDigest: Sha256Digest;
  readonly revision: number;
  readonly operator: string;
  readonly planDigest: Sha256Digest;
  readonly runId: string;
  readonly runState: string;
  readonly scope: { readonly origins: readonly string[]; readonly excludePaths: readonly string[]; readonly respectRobots: boolean };
  readonly requests: { readonly attempted: number; readonly observed: number; readonly failed: number; readonly outcomeUnknown: number;
    readonly responseBytes: number; readonly sensitiveExposures: number };
  readonly observations: readonly FieldWebObservation[];
  /** Ranked: high, unassessed, medium, low, info. */
  readonly findings: readonly FieldWebFinding[];
  /** Review concerns of the run. `model` means the model asked for a review; `host` means Odyssey stopped on something it observed itself. */
  readonly reviewRequests: readonly { readonly concernId: string; readonly step: number; readonly state: AssessmentConcern["state"]; readonly message: string;
    readonly origin: "model" | "host" }[];
  readonly publicAdvisories?: readonly {referenceId:string;source:string;sourceDigest:string|null;content:string;applicability:"unknown"}[];
  /** Isolated Python results of this run, oldest first. */
  readonly analyses: readonly FieldWebAnalysis[];
  /** Shell commands this run executed inside the worker, oldest first (ADR 0093). Kept outside the hashed body:
   * a report projected before commands existed keeps its digest. */
  readonly commands?: readonly FieldWebCommand[];
  readonly limitations: readonly string[];
  readonly digest: Sha256Digest;
}

// An unassessed review request follows high findings: nothing has ruled it out yet.
const RANK: Readonly<Record<FieldWebFindingSeverity, number>> = { high: 0, unassessed: 1, medium: 2, low: 3, info: 4 };
const GROUPS: readonly FieldWebFindingSeverity[] = ["high", "unassessed", "medium", "low", "info"];

function fieldEvidenceOf(evidence: readonly EvidenceRecord[], runId: string) {
  return evidence.filter(item => item.runId === runId && item.artifactKind === "response" && item.synthetic === false).flatMap(item => {
    let parsed: unknown;
    try { parsed = JSON.parse(item.rawContent); } catch { return []; }
    if (!parsed || typeof parsed !== "object" || (parsed as { schemaVersion?: unknown }).schemaVersion !== "field-web-acquisition-v1") return [];
    try { return [{ evidenceId: item.evidenceId, ingestedAt: item.provenance.ingestedAt, acquisition: parseFieldWebAcquisition(parsed) }]; } catch { return []; }
  }).sort((a, b) => a.ingestedAt.localeCompare(b.ingestedAt) || a.evidenceId.localeCompare(b.evidenceId));
}

/** Only the bounded command receipt is read: the line, its status and the output the worker returned. */
function commandsOf(evidence: readonly EvidenceRecord[], runId: string): FieldWebCommand[] {
  return evidence.filter(item => item.runId === runId && item.artifactKind === "field-command-result")
    .slice().sort((a, b) => a.provenance.ingestedAt.localeCompare(b.provenance.ingestedAt) || a.evidenceId.localeCompare(b.evidenceId))
    .flatMap(item => {
      let parsed: unknown;
      try { parsed = JSON.parse(item.rawContent); } catch { return []; }
      if (!parsed || typeof parsed !== "object") return [];
      const result = parsed as Record<string, unknown>;
      if (typeof result.command !== "string" || typeof result.status !== "string" || typeof result.stdout !== "string" || typeof result.stderr !== "string") return [];
      return [{ evidenceId: item.evidenceId, command: result.command.slice(0, 400), status: result.status,
        exitCode: typeof result.exitCode === "number" ? result.exitCode : null,
        output: [result.stdout, result.stderr].filter(part => part !== "").join(" … ").replace(/\s+/g, " ").trim().slice(0, 1024) }];
    });
}

/** Only the bounded worker receipt is read; the script source and its input acquisitions never enter the report. */
function analysesOf(evidence: readonly EvidenceRecord[], runId: string): FieldWebAnalysis[] {
  return evidence.filter(item => item.runId === runId && item.artifactKind === "python-result")
    .slice().sort((a, b) => a.provenance.ingestedAt.localeCompare(b.provenance.ingestedAt) || a.evidenceId.localeCompare(b.evidenceId))
    .flatMap(item => {
      let parsed: unknown;
      try { parsed = JSON.parse(item.rawContent); } catch { return []; }
      if (!parsed || typeof parsed !== "object") return [];
      const result = parsed as Record<string, unknown>;
      if (typeof result.status !== "string" || typeof result.scriptDigest !== "string" || typeof result.stdout !== "string" || typeof result.stderr !== "string") return [];
      return [{ evidenceId: item.evidenceId, scriptId: item.provenance.sourceId, scriptDigest: result.scriptDigest as Sha256Digest, status: result.status,
        exitCode: typeof result.exitCode === "number" && Number.isSafeInteger(result.exitCode) ? result.exitCode : null,
        stdout: result.stdout.slice(0, 256), stderr: result.stderr.slice(-256), inputs: item.provenance.derivationLinks }];
    });
}

/** Project the field web evidence of one run into an operator report. Pure: no store, no model, no network. */
export function projectFieldWebReport(input: {
  readonly engagement: EngagementRevision;
  readonly plan: AssessmentPlanRevision;
  readonly run: { readonly runId: string; readonly state: string };
  readonly actions: readonly AssessmentActionReceipt[];
  readonly evidence: readonly EvidenceRecord[];
  readonly concerns: readonly AssessmentConcern[];
  readonly steps: readonly AssessmentStepRecord[];
  readonly publicAdvisories?:readonly KnowledgeReferenceSource[];
}): FieldWebReport {
  const { engagement, plan, run } = input;
  const scope = engagement.fieldScope ?? { origins: [], excludePaths: [], respectRobots: false };
  const receipts = input.actions.filter(receipt => receipt.action.runId === run.runId && isWebOperation(receipt.action.capabilityId) &&
    isFieldWebParameters(receipt.action.parameters));
  const acquired = fieldEvidenceOf(input.evidence, run.runId);
  const analyses = analysesOf(input.evidence, run.runId);
  const commands = commandsOf(input.evidence, run.runId);
  const originOf = (scopeId: string) => scope.origins[Number(scopeId.slice("scope-".length))] ?? scopeId;

  const observations: FieldWebObservation[] = acquired.map(({ evidenceId, acquisition }) => ({
    origin: acquisition.origin, path: acquisition.path, method: acquisition.method, operation: acquisition.operation, outcome: acquisition.outcome,
    status: acquisition.status, title: acquisition.title,
    failedChecks: acquisition.checks.filter(check => check.status === "fail")
      .map(check => ({ id: check.id, rank: RANK[fieldWebCheckSeverity(check.id)] }))
      .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id)).map(check => check.id),
    evidenceId,
  }));

  const findings: FieldWebFinding[] = [];
  for (const { evidenceId, acquisition } of acquired) {
    for (const check of acquisition.checks) {
      if (check.status !== "fail") continue;
      findings.push({ id: `check:${acquisition.scopeId}:${check.id}:${acquisition.method} ${acquisition.path}`,
        source: "deterministic-check", severity: fieldWebCheckSeverity(check.id), title: FIELD_WEB_CHECK_TITLES[check.id] ?? check.id,
        status: "observed", origin: acquisition.origin, path: acquisition.path, evidenceId, detail: check.detail });
    }
  }
  const attempts = new Map<string, { parameters: FieldWebParameters; receipts: AssessmentActionReceipt[]; succeeded: boolean }>();
  for (const receipt of receipts) {
    if (receipt.status === "reserved") continue;
    const parameters = receipt.action.parameters;
    if (!isFieldWebParameters(parameters)) continue;
    const key = fieldWebAttemptKey(parameters);
    const entry = attempts.get(key) ?? { parameters, receipts: [], succeeded: false };
    if (receipt.status === "succeeded") entry.succeeded = true;
    if (receipt.status !== "succeeded") entry.receipts.push(receipt);
    attempts.set(key, entry);
  }
  for (const [key, entry] of attempts) {
    if (entry.succeeded || entry.receipts.length < FIELD_WEB_MAX_ATTEMPTS) continue;
    const outcomes = [...new Set(entry.receipts.map(receipt => receipt.reason ?? receipt.status))];
    findings.push({ id: `availability:${key.replace("\u0000", ":")}`, source: "availability", severity: "info", title: FIELD_WEB_CHECK_TITLES["unreachable"]!,
      status: "observed", origin: originOf(entry.parameters.fixtureId), path: entry.parameters.path, evidenceId: null,
      detail: `No response after ${entry.receipts.length} attempt(s): ${outcomes.join("; ")}.` });
  }
  // A review concern raised by the model is unassessed; one Odyssey raised itself
  // (a sensitive exposure) already has its own deterministic finding.
  const modelRaised = new Set(input.steps.filter(step => step.runId === run.runId && step.intent === "seek-review").map(step => step.sequence));
  const reviewRequests = input.concerns.filter(concern => concern.runId === run.runId && concern.kind === "review")
    .map(concern => ({ concernId: concern.concernId, step: concern.step, state: concern.state, message: concern.message,
      origin: modelRaised.has(concern.step) ? "model" as const : "host" as const }));
  for (const request of reviewRequests.filter(item => item.origin === "model")) {
    findings.push({ id: `review:${request.concernId}`, source: "model-review-request", severity: "unassessed", title: "Model review request",
      status: request.state === "resolved" ? "reviewed" : "raised", origin: null, path: null, evidenceId: null, detail: request.message });
  }
  findings.sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.origin ?? "").localeCompare(b.origin ?? "") || (a.path ?? "").localeCompare(b.path ?? "") ||
    a.title.localeCompare(b.title));

  const depth = engagement.fieldScope?.depth ?? "read-only";
  const baseLimitations = depth === "read-only"
    ? FIELD_WEB_REPORT_LIMITATIONS
    : [
        FIELD_WEB_REPORT_LIMITATIONS[0]!,
        depth === "full"
          ? "Requests followed the approved full depth (every HTTP method) inside the approved origins."
          : "Requests followed the approved active depth (GET, HEAD, OPTIONS, POST, PUT, PATCH) inside the approved origins.",
        ...FIELD_WEB_REPORT_LIMITATIONS.slice(2),
      ];
  const body = {
    schemaVersion: "field-web-report-v1" as const, engagementDigest: engagement.digest, revision: engagement.revision, operator: engagement.operatorIdentity,
    planDigest: plan.digest, runId: run.runId, runState: run.state,
    scope: { origins: scope.origins, excludePaths: scope.excludePaths, respectRobots: scope.respectRobots },
    requests: {
      attempted: receipts.filter(receipt => receipt.status !== "reserved").length,
      observed: acquired.filter(item => item.acquisition.outcome === "observed").length,
      failed: receipts.filter(receipt => receipt.status === "failed").length,
      outcomeUnknown: receipts.filter(receipt => receipt.status === "outcome-unknown").length,
      responseBytes: acquired.reduce((sum, item) => sum + item.acquisition.bodyBytes, 0),
      sensitiveExposures: acquired.filter(item => item.acquisition.sensitive).length,
    },
    observations, findings, reviewRequests, ...(input.publicAdvisories?.length?{publicAdvisories:input.publicAdvisories.map(ref=>({referenceId:ref.referenceId,source:ref.sourceId,sourceDigest:ref.sourceRevision,content:ref.content,applicability:"unknown" as const}))}:{}), analyses, limitations: analyses.length ? [...baseLimitations, FIELD_WEB_PYTHON_LIMITATION] : baseLimitations,
  };
  return { ...body, ...(commands.length ? { commands } : {}), digest: hashCanonicalValue(body) };
}

export function renderFieldWebReport(report: FieldWebReport): string {
  const lines: string[] = ["# Field web assessment report", ""];
  lines.push(`- Engagement: \`${report.engagementDigest}\` (revision ${report.revision}, operator ${report.operator})`);
  lines.push(`- Plan: \`${report.planDigest}\` · Run: \`${report.runId}\` (${report.runState})`);
  lines.push(`- Scope: ${report.scope.origins.join(", ") || "none"}${report.scope.excludePaths.length ? ` · excluded: ${report.scope.excludePaths.join(", ")}` : ""} · robots.txt ${report.scope.respectRobots ? "advisory" : "advisory, markers withheld by the operator"}`);
  const r = report.requests;
  lines.push(`- Requests: ${r.attempted} attempted · ${r.observed} observed · ${r.failed} failed · ${r.outcomeUnknown} outcome unknown · ${r.responseBytes} response bytes · ${r.sensitiveExposures} sensitive exposure(s)`, "");
  lines.push("## Open review requests");
  const open = report.reviewRequests.filter(request => request.state !== "resolved");
  lines.push(...(open.length ? open.map(request => `- Step ${request.step} (${request.origin === "model" ? "raised by the model" : "raised by Odyssey"}): ${request.message}`) : ["- None"]), "");
  lines.push("## Findings");
  if (!report.findings.length) lines.push("- None observed by the deterministic checks or raised by the model.");
  for (const group of GROUPS) {
    const items = report.findings.filter(finding => finding.severity === group);
    if (!items.length) continue;
    lines.push(`### ${group[0]!.toUpperCase()}${group.slice(1)}`);
    for (const finding of items) {
      const where = [finding.origin, finding.path].filter(part => part !== null).join("");
      lines.push(`- **${finding.title}**${where ? ` — ${where}` : ""}${finding.evidenceId ? ` (evidence \`${finding.evidenceId}\`)` : ""} [${finding.status}]: ${finding.detail}`);
    }
  }
  lines.push("", "## Observations", "| Path | Method | Outcome | Status | Failed checks |", "|---|---|---|---|---|");
  if (!report.observations.length) lines.push("| — | — | — | — | — |");
  for (const item of report.observations) {
    lines.push(`| \`${item.path}\` | ${item.method} | ${item.outcome} | ${item.status ?? "—"} | ${item.failedChecks.join(", ") || "—"} |`);
  }
  if(report.publicAdvisories?.length){
    lines.push("", "## Cached public advisory references", "Applicability to the assessed target is unknown without matched inventory and patch evidence.");
    for(const advisory of report.publicAdvisories)lines.push(`- ${advisory.referenceId} · ${advisory.source} · ${advisory.sourceDigest??"unknown"}`,"```json",advisory.content.replace(/\r?\n/g," "),"```");
  }
  if (report.analyses.length) {
    lines.push("", "## Local Python analyses", "Model-authored scripts ran inside the isolated local worker on redacted observations. Their output is interpretation, not verification.");
    for (const item of report.analyses) {
      lines.push(`- \`${item.scriptId}\` (revision digest \`${item.scriptDigest}\`): ${item.status}${item.exitCode !== null ? `, exit ${item.exitCode}` : ""} · read ${item.inputs.length} acquisition(s) · evidence \`${item.evidenceId}\``);
      const output = [item.stdout, item.stderr].filter(part => part !== "").join(" … ").replace(/\s+/g, " ").trim();
      if (output) lines.push(`  - Output: ${output.slice(0, 512)}`);
    }
  }
  if (report.commands?.length) {
    lines.push("", "## Commands", "Model-authored shell lines ran inside the isolated worker. Their output is data from the target, not verification.");
    for (const item of report.commands) {
      lines.push(`- \`${item.command.replace(/`/g, "'")}\`: ${item.status}${item.exitCode !== null ? `, exit ${item.exitCode}` : ""} · evidence \`${item.evidenceId}\``);
      if (item.output) lines.push(`  - Output: ${item.output.slice(0, 512)}`);
    }
  }
  lines.push("", "## Limitations");
  for (const limitation of report.limitations) lines.push(`- ${limitation}`);
  lines.push("", `Report digest: \`${report.digest}\``);
  return lines.join("\n") + "\n";
}


/** The model's running account of a survey: the latest mission report it wrote, with the step it followed (ADR 0091). */
export interface FieldWebProgress {
  readonly step: number;
  /** When the report was stored. */
  readonly at: string;
  readonly summary: string;
  readonly findings: readonly MissionReportFinding[];
  readonly next: readonly string[];
}

/** Read the latest mission report of a survey from its evidence; null when the model has not written one. */
export function missionReportProgress(evidence: readonly EvidenceRecord[]): FieldWebProgress | null {
  let latest: FieldWebProgress | null = null;
  for (const item of evidence) {
    if (item.artifactKind !== MISSION_REPORT_ARTIFACT) continue;
    // A record that does not parse is not a report.
    try {
      const payload = JSON.parse(item.rawContent) as { step?: unknown; report?: unknown };
      const parsed = parseMissionReport(payload.report);
      const step = typeof payload.step === "number" && Number.isSafeInteger(payload.step) ? payload.step : 0;
      if (!parsed.ok || (latest !== null && latest.step >= step)) continue;
      latest = { step, at: item.provenance.ingestedAt, summary: parsed.report.summary, findings: parsed.report.findings, next: parsed.report.next };
    } catch { /* Not a report. */ }
  }
  return latest;
}
