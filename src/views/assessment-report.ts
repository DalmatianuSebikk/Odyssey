import { hashCanonicalValue } from "../contracts/canonical.ts";
import { parseCommandParameters, parseCommandResult, parseToolManifest, type ToolManifest } from "../contracts/assessment-tool.ts";
import { parseScriptRevision, type ScriptInputPin, type ScriptRevision } from "../contracts/assessment-workspace.ts";
import type { AssessmentPlanRevision } from "../contracts/engagement.ts";
import type { AuditRecord, RunRecord, Sha256Digest } from "../contracts/types.ts";
import { WEB_LAB_RESOURCES, type WebAcquisition } from "../contracts/web-assessment.ts";
import { assessmentReceiptDigestMatches, isAssessmentDigest, linkedAssessmentEvidence, projectWebCoverage,
  projectWebReceipts, scopedAssessmentAction, type WebCoverage, type WebCoverageInput, type WebEvidenceReference,
  type WebReceiptProjection } from "../knowledge/assessment-coverage.ts";
import { currentCognitiveVerification, type AssessmentCognitiveState, type AssessmentCognitiveDecision, type AssessmentCognitiveParticipation, type AssessmentCritique } from "../contracts/assessment-cognition.ts";
import type { AssessmentMcpReview, AssessmentStepRecord, WebCriticReview } from "../monolith/engagement.ts";
import { projectAssessmentMcpParticipation } from "./participation.ts";
import { summaryPdf } from "./summary-pdf.ts";
import { projectAssessmentProfile, profileConclusion, profileEvidencePins, profileReviewMatches, type ProfileAssessment } from "../discovery/assessment-profile-bridge.ts";
import type { AssessmentRetestComparison } from "../contracts/assessment-retest.ts";

export interface WebReportInput extends WebCoverageInput {
  readonly plan: AssessmentPlanRevision;
  readonly retest?: AssessmentRetestComparison;
  readonly scripts: readonly ScriptRevision[];
  readonly criticReview?: WebCriticReview | null;
  readonly toolManifest?: ToolManifest | null;
  /** Independent host verification of the committed tool output. */
  readonly commandVerified?: boolean;
  readonly mcpReview?: AssessmentMcpReview | null;
  readonly mcpSteps?: readonly AssessmentStepRecord[];
  readonly mcpAudits?: readonly AuditRecord[];
  readonly cognition?: { readonly state: AssessmentCognitiveState; readonly decisions: readonly AssessmentCognitiveDecision[]; readonly participation: readonly AssessmentCognitiveParticipation[]; readonly critique: AssessmentCritique | null };
}
export type WebFindingCheck = "content-type" | "nosniff" | "cookie-presence" | "cookie-secure" | "cookie-http-only";
export interface WebReportFinding {
  readonly resourceId: string;
  readonly check: WebFindingCheck;
  readonly state: "present" | "absent" | "ambiguous";
  readonly prerequisite: "met" | "missing" | "not-applicable" | "conflicting";
  readonly evidence: readonly (WebEvidenceReference & { readonly locator: string })[];
  readonly prerequisiteEvidence: readonly (WebEvidenceReference & { readonly locator: string })[];
  readonly summary: string;
  readonly vulnerabilityEstablished: false;
}
export interface WebScriptLineage {
  readonly scriptId: string;
  readonly revision: number;
  readonly digest: Sha256Digest;
  readonly previousDigest: Sha256Digest | null;
  readonly sourceDigest: Sha256Digest;
  readonly byteLength: number;
  readonly inputs: readonly ScriptInputPin[];
  readonly inputEvidenceVerified: boolean;
  readonly revisionChainVerified: boolean;
}
export interface WebPythonAttempt {
  readonly actionId: string;
  readonly actionDigest: Sha256Digest;
  readonly receiptStatus: string;
  readonly scriptId: string;
  readonly scriptDigest: Sha256Digest;
  readonly sourceDigest: Sha256Digest | null;
  readonly environmentDigest: Sha256Digest;
  readonly evidence: WebEvidenceReference | null;
  readonly inputs: readonly ScriptInputPin[];
  readonly resultStatus: string | null;
  readonly lineageVerified: boolean;
}
export interface WebCommandAttempt {
  readonly actionId: string;
  readonly actionDigest: Sha256Digest;
  readonly receiptStatus: string;
  readonly manifestDigest: Sha256Digest;
  readonly environmentDigest: Sha256Digest;
  readonly inputs: readonly ScriptInputPin[];
  readonly evidence: WebEvidenceReference | null;
  readonly resultStatus: string | null;
  readonly lineageVerified: boolean;
  readonly outputVerified: boolean;
}
export interface WebCommandLineage {
  readonly manifestDigest: Sha256Digest | null;
  readonly environmentDigest: Sha256Digest | null;
  readonly verification: "verified" | "not-verified" | "unresolved";
  readonly attempts: readonly WebCommandAttempt[];
}
export interface WebReport {
  readonly schemaVersion: "web-report-v1";
  readonly digest: Sha256Digest;
  readonly missionId: string;
  readonly engagementId: string;
  readonly runId: string;
  readonly engagementRevision: number;
  readonly engagementDigest: Sha256Digest;
  readonly planRevision: number;
  readonly planDigest: Sha256Digest;
  readonly runSettingsDigest: Sha256Digest;
  readonly runState: RunRecord["state"];
  readonly runUpdatedAt: string;
  readonly coverage: WebCoverage;
  readonly findings: readonly WebReportFinding[];
  readonly python: { readonly verification: "verified" | "not-verified" | "unresolved";
    readonly scripts: readonly WebScriptLineage[]; readonly attempts: readonly WebPythonAttempt[] };
  readonly command?: WebCommandLineage;
  readonly mcp?: ReturnType<typeof projectAssessmentMcpParticipation>;
  readonly cognition?: NonNullable<WebReportInput["cognition"]> & { readonly verified: boolean; readonly critiqueRelation: "corroborating" | "disagreeing" | "unavailable" | "skipped" };
  readonly critic: { readonly status: "not-configured" | "not-run" | "pending" | WebCriticReview["status"]; readonly reviewDigest: Sha256Digest | null };
  readonly profileAssessment?: ProfileAssessment;
  readonly retest?: AssessmentRetestComparison;
  readonly vulnerabilityEstablished: false;
  readonly limitations: readonly string[];
}

const checks: readonly WebFindingCheck[] = ["content-type", "nosniff", "cookie-presence", "cookie-secure", "cookie-http-only"];
const checkLabels: Readonly<Record<WebFindingCheck, string>> = {
  "content-type": "Content-Type indication", nosniff: "Nosniff indication", "cookie-presence": "Cookie indication",
  "cookie-secure": "Cookie Secure indication", "cookie-http-only": "Cookie HttpOnly indication",
};
const resourceLabels = { "web-root": "Root resource", "web-config": "Configuration resource", "web-conflict": "Conflicting resource" } as const;
function flag(acquisition: WebAcquisition, check: WebFindingCheck): boolean | null {
  switch (check) {
    case "content-type": return acquisition.contentType === null ? false : acquisition.contentType.trim().length > 0 ? true : null;
    case "nosniff": return acquisition.nosniff;
    case "cookie-presence": return acquisition.cookieState === "unknown" ? null : acquisition.cookieState !== "absent";
    case "cookie-secure": return acquisition.cookieState === "consistent" ? acquisition.cookieSecure : null;
    case "cookie-http-only": return acquisition.cookieState === "consistent" ? acquisition.cookieHttpOnly : null;
  }
}
function locator(check: WebFindingCheck): string {
  switch (check) {
    case "content-type": return "/contentType";
    case "nosniff": return "/nosniff";
    case "cookie-presence": return "/cookieState";
    case "cookie-secure": return "/cookieSecure";
    case "cookie-http-only": return "/cookieHttpOnly";
  }
}

/** Findings describe fixed synthetic observations and their prerequisites, without claiming a vulnerability. */
function projectFindings(coverage: WebCoverage, attempts: readonly WebReceiptProjection[]): WebReportFinding[] {
  return coverage.rows.flatMap(row => checks.map(check => {
    const observed = attempts.filter(item => item.receipt.resourceId === row.resourceId && item.acquisition?.outcome === "observed");
    const values = observed.map(item => flag(item.acquisition!, check));
    const cookies = check === "cookie-secure" || check === "cookie-http-only";
    let prerequisite: WebReportFinding["prerequisite"] = "missing";
    let state: WebReportFinding["state"] = "ambiguous";
    if (observed.length && (new Set(values).size > 1 || (cookies && observed.some(item => item.acquisition!.cookieState === "conflicting")))) {
      prerequisite = "conflicting";
    } else if (row.state === "observed" && observed.length && cookies && observed.every(item => item.acquisition!.cookieState === "absent")) {
      prerequisite = "not-applicable";
    } else if (row.state === "observed" && values.length && values[0] !== null && values[0] !== undefined) {
      prerequisite = "met";
      state = values[0] ? "present" : "absent";
    }
    const refs = observed.flatMap(item => item.receipt.evidence ? [{ ...item.receipt.evidence, locator: locator(check) }] : []);
    const evidence = [...new Map(refs.map(ref => [ref.evidenceId + "|" + ref.actionDigest, ref])).values()]
      .sort((a, b) => a.evidenceId.localeCompare(b.evidenceId) || a.actionDigest.localeCompare(b.actionDigest));
    const prerequisiteRefs = [
      ...(cookies ? observed.flatMap(item => item.receipt.evidence ? [{ ...item.receipt.evidence, locator: "/cookieState" }] : []) : []),
      ...(row.resourceId !== "web-root" ? attempts.filter(item => item.receipt.resourceId === "web-root" && item.acquisition?.outcome === "observed")
        .flatMap(item => item.receipt.evidence ? [{ ...item.receipt.evidence, locator: "/discovered" }] : []) : []),
    ];
    const prerequisiteEvidence = [...new Map(prerequisiteRefs.map(ref => [ref.evidenceId + "|" + ref.actionDigest + "|" + ref.locator, ref])).values()]
      .sort((a, b) => a.evidenceId.localeCompare(b.evidenceId) || a.actionDigest.localeCompare(b.actionDigest) || a.locator.localeCompare(b.locator));
    const detail = prerequisite === "not-applicable" ? "not applicable: no cookie indication" : prerequisite === "conflicting" ?
      "ambiguous: conflicting observations" : prerequisite === "missing" ? "ambiguous: prerequisite not established" : state;
    return { resourceId: row.resourceId, check, state, prerequisite, evidence, prerequisiteEvidence,
      summary: `${checkLabels[check]} - ${detail}. Synthetic laboratory observation.`, vulnerabilityEstablished: false };
  }));
}
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function hashMatches(value: { readonly digest: Sha256Digest }): boolean {
  const { digest, ...body } = value;
  return isAssessmentDigest(digest) && hashCanonicalValue(body) === digest;
}

function terminalProfile(input: WebReportInput): boolean {
  return String(input.engagement.profile) === "laboratory-terminal";
}
function coversObservedResources(coverage: WebCoverage, inputs: readonly ScriptInputPin[]): boolean {
  const coveredResources = coverage.rows.filter(row => row.authorized && row.state === "observed");
  return coveredResources.length > 0 && coveredResources.every(row => row.evidence.some(ref => inputs.some(pin =>
    pin.evidenceId === ref.evidenceId && pin.contentHash === ref.contentHash)));
}

/** A result is linked only to the scoped receipt, qualified manifest and exact original response pins. */
function commandLineage(input: WebReportInput, coverage: WebCoverage, receipts: readonly WebReceiptProjection[]): WebCommandLineage {
  let manifest: ToolManifest | null = null;
  try {
    if (input.toolManifest && hashMatches(input.toolManifest)) {
      const parsed = parseToolManifest(input.toolManifest);
      if (parsed.environmentDigest === input.engagement.workerEnvironmentDigest && parsed.digest === object(input.engagement)?.toolManifestDigest) manifest = parsed;
    }
  } catch { /* Invalid tool identity cannot grant verification. */ }
  const observed = receipts.filter(item => item.receipt.evidence !== null && item.acquisition?.outcome === "observed");
  const original = new Map(observed.map(item => [item.receipt.evidence!.evidenceId, item.receipt.evidence!]));
  const attempts: WebCommandAttempt[] = [];
  for (const receipt of input.actions) {
    const action = scopedAssessmentAction(input, receipt);
    if (!action || action.capabilityId !== "command.run") continue;
    try {
      const parameters = parseCommandParameters(action.parameters);
      const pins = parameters.inputs;
      const exactInputs = pins.every(pin => pin.runId === input.run.runId && original.get(pin.evidenceId)?.contentHash === pin.contentHash);
      const identity = manifest !== null && parameters.manifestDigest === manifest.digest && parameters.environmentDigest === manifest.environmentDigest &&
        parameters.toolId === manifest.toolId && parameters.version === manifest.version;
      const uniqueAction = input.actions.filter(other => scopedAssessmentAction(input, other)?.actionId === action.actionId).length === 1;
      let evidence = uniqueAction && identity ? linkedAssessmentEvidence(input, receipt, parameters.toolId, "command-result", "isolated-command-execution") : null;
      let resultStatus: string | null = null;
      let outputVerified = false;
      if (evidence) {
        try {
          const parsed = parseCommandResult(JSON.parse(evidence.rawContent));
          const valid = parsed.manifestDigest === parameters.manifestDigest && parsed.environmentDigest === parameters.environmentDigest &&
            hashCanonicalValue(parsed.options) === hashCanonicalValue(parameters.options) && hashCanonicalValue(parsed.inputs) === hashCanonicalValue(pins) &&
            hashCanonicalValue([...evidence.provenance.derivationLinks].sort()) === hashCanonicalValue(pins.map(pin => pin.evidenceId).sort()) &&
            (receipt.status === "succeeded") === (parsed.status === "succeeded" && parsed.exitCode === 0) &&
            new TextEncoder().encode(parsed.stdout + parsed.stderr).length <= parameters.maxOutputBytes;
          if (valid) {
            resultStatus = parsed.status;
            if (parsed.status === "succeeded" && exactInputs) {
              const records = pins.map(pin => input.evidence.find(item => item.evidenceId === pin.evidenceId &&
                item.runId === pin.runId && item.contentHash === pin.contentHash && item.missionId === input.engagement.missionId)!);
              const rendered = JSON.parse(parsed.stdout);
              outputVerified = Array.isArray(rendered) && hashCanonicalValue(rendered) === hashCanonicalValue(records.map(item => JSON.parse(item.rawContent)));
            }
          }
        } catch { /* Malformed output cannot verify a transformation. */ }
        if (resultStatus === null) evidence = null;
      }
      attempts.push({ actionId: action.actionId as string, actionDigest: receipt.actionDigest, receiptStatus: receipt.status,
        manifestDigest: parameters.manifestDigest, environmentDigest: parameters.environmentDigest, inputs: pins,
        evidence: evidence ? { evidenceId: evidence.evidenceId, contentHash: evidence.contentHash, actionDigest: receipt.actionDigest } : null,
        resultStatus, lineageVerified: Boolean(evidence && exactInputs), outputVerified });
    } catch { /* A malformed authorization cannot establish tool lineage. */ }
  }
  attempts.sort((a, b) => a.actionId.localeCompare(b.actionId) || a.actionDigest.localeCompare(b.actionDigest));
  const eligible = coverage.rows.every(row => !row.authorized || row.state === "observed") &&
    attempts.some(attempt => attempt.lineageVerified && attempt.outputVerified && coversObservedResources(coverage, attempt.inputs));
  return { manifestDigest: manifest?.digest ?? null, environmentDigest: manifest?.environmentDigest ?? null,
    verification: input.commandVerified === true && eligible ? "verified" : attempts.length ? "not-verified" : "unresolved", attempts };
}

const resultStatuses = ["succeeded", "failed", "timed-out", "cancelled", "output-limit", "worker-error"] as const;
function pythonLineage(input: WebReportInput, coverage: WebCoverage, receipts: readonly WebReceiptProjection[], command?: WebCommandLineage): WebReport["python"] {
  const observed = receipts.filter(item => item.acquisition?.outcome === "observed" && item.receipt.evidence !== null);
  const verifiedCommands = command?.verification === "verified" ? command.attempts.filter(attempt => attempt.lineageVerified && attempt.outputVerified &&
    attempt.evidence && coversObservedResources(coverage, attempt.inputs)) : [];
  const terminal = terminalProfile(input);
  const verifiedInputs = terminal ? new Map(verifiedCommands.map(item => [item.evidence!.evidenceId, item.evidence!.contentHash])) :
    new Map(observed.map(item => [item.receipt.evidence!.evidenceId, item.receipt.evidence!.contentHash]));
  const revisions: Omit<WebScriptLineage, "revisionChainVerified">[] = input.scripts.flatMap(raw => {
    try {
      const script = parseScriptRevision(raw);
      if (script.missionId !== input.engagement.missionId || script.engagementId !== input.engagement.engagementId ||
          script.runId !== input.run.runId || script.engagementDigest !== input.engagement.digest || script.planDigest !== input.plan.digest ||
          !input.plan.phases.some(phase => phase.phaseId === script.phaseId)) return [];
      return [{ scriptId: script.scriptId, revision: script.revision, digest: script.digest, previousDigest: script.previousDigest,
        sourceDigest: script.sourceDigest, byteLength: script.byteLength,
        inputs: script.inputs.map(pin => ({ ...pin })), inputEvidenceVerified: (terminal ? script.inputs.length === 1 : script.inputs.length > 0) &&
          script.inputs.every(pin => pin.runId === input.run.runId && verifiedInputs.get(pin.evidenceId) === pin.contentHash) }];
    } catch { return []; }
  }).sort((a, b) => a.scriptId.localeCompare(b.scriptId) || a.revision - b.revision || a.digest.localeCompare(b.digest));
  const scripts: WebScriptLineage[] = [];
  for (const revision of revisions) {
    const sameRevision = revisions.filter(item => item.scriptId === revision.scriptId && item.revision === revision.revision);
    const predecessor = scripts.filter(item => item.scriptId === revision.scriptId && item.revision === revision.revision - 1);
    const revisionChainVerified = sameRevision.length === 1 && (revision.revision === 1 ? revision.previousDigest === null :
      predecessor.length === 1 && predecessor[0]!.revisionChainVerified && predecessor[0]!.digest === revision.previousDigest);
    scripts.push({ ...revision, revisionChainVerified });
  }
  const actions: WebPythonAttempt[] = [];
  for (const receipt of input.actions) {
    const action = scopedAssessmentAction(input, receipt);
    if (!action || action.capabilityId !== "python.run" || action.planDigest !== input.plan.digest || !assessmentReceiptDigestMatches(receipt) ||
        !input.plan.phases.some(phase => phase.phaseId === action.phaseId && phase.capabilities.includes("python.run"))) continue;
    const parameters = object(action.parameters);
    if (!parameters || Object.keys(parameters).length !== 3 || typeof parameters.scriptId !== "string" || !isAssessmentDigest(parameters.scriptDigest) ||
        !isAssessmentDigest(parameters.environmentDigest) || parameters.environmentDigest !== input.engagement.workerEnvironmentDigest) continue;
    const matches = scripts.filter(script => script.scriptId === parameters.scriptId && script.digest === parameters.scriptDigest);
    const script = matches.length === 1 ? matches[0]! : null;
    let evidence = script ? linkedAssessmentEvidence(input, receipt, script.scriptId, "python-result", "isolated-python-execution") : null;
    let status: string | null = null;
    if (evidence && script) {
      try {
        const result = object(JSON.parse(evidence.rawContent));
        if (result && Object.keys(result).length === 10 && Object.keys(result).every(key =>
            ["status", "exitCode", "stdout", "stderr", "durationMs", "cleanupVerified", "scriptDigest", "sourceDigest", "environmentDigest", "inputs"].includes(key)) &&
            resultStatuses.some(value => value === result.status) && result.cleanupVerified === true &&
            (result.exitCode === null || (typeof result.exitCode === "number" && Number.isSafeInteger(result.exitCode))) &&
            typeof result.durationMs === "number" && Number.isFinite(result.durationMs) && result.durationMs >= 0 &&
            typeof result.stdout === "string" && typeof result.stderr === "string" &&
            result.scriptDigest === script.digest && result.sourceDigest === script.sourceDigest && result.environmentDigest === parameters.environmentDigest &&
            hashCanonicalValue(result.inputs ?? null) === hashCanonicalValue(script.inputs) &&
            hashCanonicalValue([...evidence.provenance.derivationLinks].sort()) === hashCanonicalValue(script.inputs.map(pin => pin.evidenceId).sort()) &&
            (receipt.status === "succeeded") === (result.status === "succeeded" && result.exitCode === 0)) status = result.status as string;
      } catch { /* Retain the action without claiming a linked result. */ }
      if (status === null) evidence = null;
    }
    actions.push({ actionId: action.actionId as string, actionDigest: receipt.actionDigest, receiptStatus: receipt.status,
      scriptId: parameters.scriptId, scriptDigest: parameters.scriptDigest, sourceDigest: script?.sourceDigest ?? null,
      environmentDigest: parameters.environmentDigest, evidence: evidence ? { evidenceId: evidence.evidenceId, contentHash: evidence.contentHash,
        actionDigest: receipt.actionDigest } : null, inputs: script?.inputs ?? [], resultStatus: status,
      lineageVerified: Boolean(evidence && script?.inputEvidenceVerified && script.revisionChainVerified) });
  }
  actions.sort((a, b) => a.actionId.localeCompare(b.actionId) || a.actionDigest.localeCompare(b.actionDigest));
  const eligible = actions.some(attempt => attempt.lineageVerified && attempt.resultStatus === "succeeded" &&
    (terminal ? attempt.inputs.length === 1 && verifiedInputs.get(attempt.inputs[0]!.evidenceId) === attempt.inputs[0]!.contentHash :
      coversObservedResources(coverage, attempt.inputs)));
  return { verification: coverage.pythonVerified && eligible ? "verified" : actions.length ? "not-verified" : "unresolved", scripts, attempts: actions };
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

/** Deterministic local projection. External disclosure requires a separately recorded reviewer decision. */
export function projectWebReport(input: WebReportInput): WebReport {
  if (input.run.missionId !== input.engagement.missionId || input.plan.missionId !== input.engagement.missionId ||
      input.plan.engagementId !== input.engagement.engagementId || input.plan.engagementDigest !== input.engagement.digest ||
      !hashMatches(input.engagement) || !hashMatches(input.plan) ||
      input.run.pinned.effectiveSettingsHash !== hashCanonicalValue({ engagement: input.engagement.digest, plan: input.plan.digest })) {
    throw new Error("Web report scope or immutable revision mismatch.");
  }
  const planScoped: WebReportInput = { ...input, actions: input.actions.filter(receipt => {
    const action = scopedAssessmentAction(input, receipt);
    if (!action || action.planDigest !== input.plan.digest) return false;
    const phase = input.plan.phases.find(value => value.phaseId === action.phaseId);
    if (!phase || !(phase.capabilities as readonly unknown[]).includes(action.capabilityId)) return false;
    const parameters = object(action.parameters);
    return action.capabilityId === "python.run" || (input.engagement.assessmentProfile === "account-context-v1" && action.capabilityId === "account.read") || (input.engagement.assessmentProfile === "control-evidence-v1" && action.capabilityId === "control.inspect") || (terminalProfile(input) && (action.capabilityId === "command.run" || action.capabilityId === "mcp.invoke")) || (parameters !== null && typeof parameters.fixtureId === "string" && phase.fixtureIds.includes(parameters.fixtureId));
  }) };
  const projected = projectWebCoverage(planScoped);
  const receipts = projectWebReceipts(planScoped);
  const command = terminalProfile(planScoped) ? commandLineage(planScoped, projected, receipts) : undefined;
  const python = pythonLineage(planScoped, projected, receipts, command);
  const coverage = { ...projected, pythonVerified: python.verification === "verified" };
  const review = input.criticReview;
  const scopedReview = review && review.missionId === input.engagement.missionId && review.engagementId === input.engagement.engagementId && review.runId === input.run.runId && review.planDigest === input.plan.digest && review.model === input.engagement.localReviewer ? review : null;
  const mcp = input.engagement.mcpManifestDigest ? projectAssessmentMcpParticipation({ engagement: planScoped.engagement, run: planScoped.run,
    review: input.mcpReview ?? null, actions: planScoped.actions, evidence: planScoped.evidence, steps: input.mcpSteps ?? [], critic: scopedReview, audits: input.mcpAudits ?? [] }) : undefined;
  const profileAssessment = projectAssessmentProfile(input.engagement, input.plan, input.run, planScoped.actions, planScoped.evidence);
  const retest = input.retest;
  if (retest && (retest.engagementId !== input.engagement.engagementId || retest.engagementDigest !== input.engagement.digest ||
      retest.planDigest !== input.plan.digest || retest.runId !== input.run.runId || retest.parentRunId !== input.engagement.retestOf?.parentRunId ||
      retest.remediationId !== input.engagement.retestOf?.remediationId || retest.originalReportDigest !== input.engagement.retestOf?.reportDigest)) {
    throw new Error("Retest report lineage mismatch.");
  }
  const critic = input.engagement.localReviewer ? { status: scopedReview?.status ?? (["completed", "partial", "failed", "cancelled"].includes(input.run.state) ? "not-run" as const : "pending" as const), reviewDigest: scopedReview ? hashCanonicalValue(scopedReview) : null } : { status: "not-configured" as const, reviewDigest: null };
  const cognition = input.cognition && input.engagement.cognitiveMode ? {
    state: input.cognition.state, decisions: input.cognition.decisions, participation: input.cognition.participation, critique: input.cognition.critique,
    critiqueRelation: input.cognition.critique ? input.cognition.critique.conclusion === input.cognition.state.conclusion ? "corroborating" as const : "disagreeing" as const :
      input.engagement.localReviewer ? "unavailable" as const : "skipped" as const,
    verified: (!input.engagement.assessmentProfile || profileAssessment?.verified === true) &&
      (input.engagement.profileRoleGrants?.sal !== "review" || profileReviewMatches(profileAssessment, scopedReview)) && python.verification === "verified" && command?.verification === "verified" && (!input.engagement.mcpManifestDigest || mcp?.verified === true) && input.cognition.state.conclusion !== "unresolved" &&
      input.cognition.decisions.some(decision => currentCognitiveVerification(input.cognition!.state, decision, critic.reviewDigest) &&
        (!profileAssessment || (decision.parameters.profileConclusion === profileConclusion(profileAssessment) && decision.parameters.profileResultPin?.profile === profileAssessment.profile &&
          hashCanonicalValue(decision.parameters.profileResultPin.evidencePins) === hashCanonicalValue(profileEvidencePins(profileAssessment).map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash }))) &&
          profileEvidencePins(profileAssessment).every(pin => input.cognition!.state.evidencePins.some(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash))))) ,
  } : undefined;
  const body: Omit<WebReport, "digest"> = {
    schemaVersion: "web-report-v1", missionId: input.engagement.missionId, engagementId: input.engagement.engagementId,
    runId: input.run.runId, engagementRevision: input.engagement.revision, engagementDigest: input.engagement.digest,
    planRevision: input.plan.revision, planDigest: input.plan.digest, runSettingsDigest: input.run.pinned.effectiveSettingsHash,
    runState: input.run.state, runUpdatedAt: input.run.updatedAt, critic, coverage, findings: projectFindings(coverage, receipts), python, ...(command ? { command } : {}), ...(mcp ? { mcp } : {}), ...(cognition ? { cognition } : {}),
    ...(profileAssessment ? { profileAssessment } : {}), ...(retest ? { retest } : {}),
    vulnerabilityEstablished: false, limitations: ["Synthetic registered HTTP fixture only.",
      "Missing or conflicting evidence cannot establish an absent control.", "TLS is not applicable to this owned plain HTTP fixture.",
      "Python host verification requires a scoped result and input lineage.",
      ...(command ? ["Terminal verification requires exact command, manifest, and original response pins."] : []),
      ...(profileAssessment ? (profileAssessment.profile === "account-context-v1" ? profileAssessment.account.limitations : profileAssessment.control.limitations) : []),
      "No vulnerabilities established."],
  };
  return freeze({ ...body, digest: hashCanonicalValue(body) });
}

const coverageLabels = { observed: "observed", blocked: "blocked", failed: "failed", incomplete: "incomplete", unresolved: "unresolved" } as const;
const stateLabels = { pending: "pending", running: "running", suspended: "suspended", completed: "completed", partial: "partial", failed: "failed", cancelled: "cancelled" } as const;
const pythonLabels = { verified: "verified", "not-verified": "not verified", unresolved: "unresolved" } as const;
function closedLabel<T extends Record<string, string>>(labels: T, candidate: unknown): string {
  return typeof candidate === "string" && Object.hasOwn(labels, candidate) ? labels[candidate]! : "unknown";
}
function count(value: unknown): string { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : "unknown"; }

function renderProfileAssessment(assessment: ProfileAssessment): string[] {
  if (assessment.profile === "account-context-v1") {
    const { account } = assessment;
    const visibility = (context: "anonymous" | "reader") => {
      const observed = account.attempts.filter(attempt => attempt.verified && attempt.context === context);
      const values = new Set(observed.map(attempt => attempt.protectedControlVisible));
      return values.size === 1 ? values.has(true) ? "visible" : values.has(false) ? "protected" : "unknown" : "unknown";
    };
    return ["## Synthetic account-context assessment",
      "- Anonymous metadata " + visibility("anonymous"), "- Reader metadata " + visibility("reader"),
      "- Independently verified contexts " + count(account.observed) + " of " + count(account.required),
      "- Account physical requests " + count(account.attempts.reduce((sum, attempt) => sum + (attempt.requests ? attempt.requests.login + attempt.requests.read + attempt.requests.logout : 0), 0)) +
        " (unknown count for " + count(account.attempts.filter(attempt => attempt.requests === null).length) + " attempts)",
      "- Reader cleanup verified " + count(account.attempts.filter(attempt => attempt.context === "reader" && attempt.verified && attempt.sessionCleanup === "verified" && attempt.vaultCleanup === "verified").length),
      "- Account control outcome " + (assessment.verified ? closedLabel({ exposed: "exposed", protected: "protected", inconclusive: "inconclusive" }, account.outcome) : "inconclusive")];
  }
  const { control } = assessment;
  const verified = control.attempts.filter(attempt => attempt.verified);
  const totals = (field: "expectedEventCount" | "observedEventCount" | "matchedDetectionCount") =>
    verified.length === 1 ? count(verified[0]![field]) : "unknown";
  return ["## Supplied synthetic control evidence",
    "- Expected events " + totals("expectedEventCount"), "- Observed events " + totals("observedEventCount"),
    "- Matched detections " + totals("matchedDetectionCount"),
    "- Control outcome " + (assessment.verified ? closedLabel({ covered: "covered", gap: "gap", inconclusive: "inconclusive" }, control.outcome) : "inconclusive")];
}

/** Closed-vocabulary disclosure projection. No identifiers, paths, raw content or model prose. */
export function renderReviewedWebReport(report: WebReport): string {
  if (!hashMatches(report)) throw new Error("Web report digest mismatch.");
  const coverage = report.coverage;
  const observed = report.findings.filter(item => item.state === "present").length;
  const absent = report.findings.filter(item => item.state === "absent").length;
  const ambiguous = report.findings.filter(item => item.state === "ambiguous").length;
  const excluded = coverage.excluded.discovered;
  return [
    "# Synthetic web assessment review", "", "Redacted fixture report. Identifiers and content excluded.", "",
    "## Scope and coverage", `- Run state ${closedLabel(stateLabels, report.runState)}`,
    ...WEB_LAB_RESOURCES.map(resource => `- ${resourceLabels[resource.fixtureId as keyof typeof resourceLabels]} ${closedLabel(coverageLabels,
      coverage.rows.find(row => row.resourceId === resource.fixtureId)?.state)}`),
    `- Authorized resources ${count(coverage.counts.authorized)}`, `- Observed resources ${count(coverage.counts.observed)}`,
    `- Unresolved or incomplete resources ${count(coverage.counts.unknown)}`,
    `- ${report.profileAssessment?.profile === "account-context-v1" ? "Observed web resource requests" : "Observed physical requests"} ${count(coverage.physicalRequests.observed)}`, `- Confirmed zero-request receipts ${count(coverage.physicalRequests.zero)}`,
    `- Attempts with unknown physical request count ${count(coverage.physicalRequests.unknown)}`,
    `- Excluded scope paths ${count(coverage.excluded.scopePaths.length)}`,
    `- Observed excluded-path links ${count(excluded.filter(link => link.reason === "excluded-path").length)}`,
    `- Observed outside-scope links ${count(excluded.filter(link => link.reason === "outside-scope").length)}`,
    `- Observed invalid links ${count(excluded.filter(link => link.reason === "invalid-link").length)}`,
    "- TLS not applicable to this plain HTTP fixture", "- DNS not used", "",
    "## Findings and Python verification", `- Observed present indications ${count(observed)}`,
    `- Observed absent indications ${count(absent)}`, `- Ambiguous indications ${count(ambiguous)}`,
    `- Scoped script revisions ${count(report.python.scripts.length)}`, `- Scoped Python attempts ${count(report.python.attempts.length)}`,
    `- Python verification ${closedLabel(pythonLabels, report.python.verification)}`,
    ...(report.command ? [`- Scoped terminal command attempts ${count(report.command.attempts.length)}`,
      `- Independently matched terminal outputs ${count(report.command.attempts.filter(attempt => attempt.lineageVerified && attempt.outputVerified).length)}`,
      `- Terminal verification ${closedLabel(pythonLabels, report.command.verification)}`] : []),
    ...(report.mcp ? [`- Scoped MCP invocation reservations ${count(report.mcp.attempts.length)}`,
      `- Verified MCP output ${report.mcp.verified ? "verified" : "unresolved"}`,
      `- MCP output delivered in HAL contexts ${count(report.mcp.attempts.flatMap(item => item.contextIncluded).filter(item => item.consumer === "HAL" && item.outcome === "ok").length)}`,
      `- MCP output delivered in SAL contexts ${count(report.mcp.attempts.flatMap(item => item.contextIncluded).filter(item => item.consumer === "SAL" && item.outcome === "ok").length)}`] : []),
    ...(report.cognition ? [
      `- Alternative hypotheses ${count(report.cognition.state.hypotheses.length)}`,
      `- Cognitive decisions ${count(report.cognition.decisions.length)}`,
      `- Verified cookie metadata conclusion ${report.cognition.verified ? closedLabel({ consistent: "consistent", conflicting: "conflicting", unresolved: "unresolved" }, report.cognition.state.conclusion) : "unresolved"}`,
      `- Independent critique ${closedLabel({ supports: "supports consistency", disputes: "disputes consistency", unresolved: "unresolved" }, report.cognition.critique?.disposition)} (${closedLabel({ corroborating: "corroborating", disagreeing: "disagreeing", unavailable: "unavailable", skipped: "skipped" }, report.cognition.critiqueRelation)})`,
    ] : []),
    ...(report.profileAssessment ? renderProfileAssessment(report.profileAssessment) : []),
    ...(report.retest ? [`- Linked retest ${closedLabel({ resolved: "resolved", persists: "persists", inconclusive: "inconclusive", untested: "untested" }, report.retest.status)}`] : []),
    `- SAL review ${closedLabel({ "not-configured":"not configured","not-run":"not run",pending:"pending",reserved:"pending",reviewed:"recorded",unavailable:"unavailable",interrupted:"interrupted" }, report.critic.status)}`, "", "Synthetic observations only. No vulnerabilities established.",
    "Unknown physical request counts are excluded from observed totals.",
    "Aggregate counts may identify small cohorts. Review before sharing.", "",
  ].join("\n");
}
export function renderReviewedWebReportPdf(report: WebReport): string { return summaryPdf(renderReviewedWebReport(report)); }
