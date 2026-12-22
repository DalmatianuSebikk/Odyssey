import { canonicalJson, hashCanonicalValue, sha256Digest } from "../../contracts/canonical.ts";
import { parseWebAcquisition, resolveWebResource, type WebAcquisition } from "../../contracts/web-assessment.ts";
import { parseAssessmentAction } from "../../contracts/assessment-action.ts";
import { parseMcpExecutionEvidence, parseMcpManifest, parseMcpResult } from "../../contracts/assessment-mcp.ts";
import { commandArgv, parseCommandResult, parseToolManifest } from "../../contracts/assessment-tool.ts";
import { parseAssessmentAccountGrant, parseAccountReadEvidence, parseAccountReadParameters, accountReadScopeDigest, accountCredentialReference } from "../../contracts/assessment-session.ts";
import { parseControlInspectParameters, profileGovernance } from "../../contracts/assessment-profile.ts";
import { engagementMissionFamily } from "../../contracts/engagement.ts";
import { profileConclusion, profileEvidencePins, projectAssessmentProfile } from "../../discovery/assessment-profile-bridge.ts";
import { readAssessmentProfileMethodReference } from "../../knowledge/assessment-profile-methods.ts";
import { parseAssessmentCritique } from "../../sal/types.ts";
import { parseScriptRevision, type ScriptInputPin } from "../../contracts/assessment-workspace.ts";
import type { AssessmentCognitiveState, CognitiveChoiceParameters } from "../../contracts/assessment-cognition.ts";
import type { EvidenceRecord, AuditRecord, Sha256Digest, UsageRecord, ContextProvenanceRecord } from "../../contracts/types.ts";
import { getReasoningNodeId } from "../../contracts/reasoning.ts";
import type { KnowledgeLedgerRecord } from "../../contracts/knowledge.ts";
import type { AssessmentActionReceipt, AssessmentToolReview, AssessmentMcpReview } from "../../monolith/engagement.ts";
import type { PythonWorkerQualification } from "../../execution/python-worker.ts";
import type { EngagementDesk } from "../../harness/engagement-desk.ts";
import type { MonolithStore } from "../../monolith/index.ts";
import { ASSESSMENT_CASES, ASSESSMENT_CHECKS, ASSESSMENT_RESOURCES, expectedFinding, matchesResource, observedFinding,
  type AssessmentCase, type AssessmentCaseId, type Check, type Resource } from "./oracle.ts";

export type AssessmentArm = "E0" | "E1" | "E2" | "E3" | "E4" | "E5" | "E6";
export type AssessmentExecution = "owned-live" | "synthetic-test";
interface Decision {
  readonly sequence: number;
  readonly capabilityId: "cognition.hypothesize" | "cognition.verify" | "cognition.replan";
  readonly parameters: CognitiveChoiceParameters;
  readonly status: "accepted" | "rejected" | "review-requested";
  readonly contextSnapshotId: string;
  readonly recordedAt: string;
  readonly reason?: string;
}
interface Participation {
  readonly sequence: number;
  readonly consumer: "HAL" | "SAL";
  readonly contextSnapshotId: string;
  readonly requestDigest: Sha256Digest;
  readonly snapshotDigest?: Sha256Digest;
  readonly recordedAt?: string;
  readonly reasoningIds: readonly string[];
  readonly knowledgeIds: readonly string[];
  readonly hypothesisIds: readonly string[];
  readonly evidenceIds: readonly string[];
  readonly outcome: "ok" | "failed" | "pending";
}
export interface CognitiveEvaluationProjection {
  readonly state: AssessmentCognitiveState;
  readonly decisions: readonly Decision[];
  readonly participation: readonly Participation[];
  readonly critique: unknown;
}
type DeskStatus=ReturnType<EngagementDesk["status"]>;
type CognitiveStep=DeskStatus["steps"][number]&{readonly cognitionDecision?:Decision;readonly cognitionParticipation?:Participation};
type CognitiveReview=NonNullable<DeskStatus["webCriticReview"]>&{readonly cognitionParticipation?:Participation;readonly critique?:unknown};
type AssessmentStatus = Omit<DeskStatus,"cognition"|"steps"|"webCriticReview"> & {readonly cognition?: CognitiveEvaluationProjection | null;readonly steps:readonly CognitiveStep[];readonly webCriticReview:CognitiveReview|null};
export interface AssessmentCapture {
  readonly schemaVersion: "assessment-evaluation-receipt-v1";
  readonly arm: AssessmentArm;
  readonly execution: AssessmentExecution;
  readonly status: AssessmentStatus;
  readonly evidence: readonly EvidenceRecord[];
  readonly audit: readonly AuditRecord[];
  readonly knowledge: readonly KnowledgeLedgerRecord[];
  /** Optional for replay of pre-context-capture receipt versions. */
  readonly contexts?: readonly ContextProvenanceRecord[];
  readonly capturedAt: string;
  readonly fullProposalDelegations: number;
  readonly digest: Sha256Digest;
}

function serializable<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function matchesDigest(value: { readonly digest: Sha256Digest }): boolean {
  try { const { digest, ...body } = value; return hashCanonicalValue(body) === digest; } catch { return false; }
}
function eq(a: unknown, b: unknown): boolean { try { return hashCanonicalValue(a) === hashCanonicalValue(b); } catch { return false; } }
const len = (s: string) => new TextEncoder().encode(s).length;
function asObject(value: unknown): Record<string, unknown> | null { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null; }
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const ratio = (numerator: number, denominator: number) => denominator ? numerator / denominator : null;

/** Snapshot actual durable receipts, including full original and derived evidence.
 * No oracle case or answer enters this call or any live assessment configuration. */
export function captureAssessment(desk: EngagementDesk, store: MonolithStore, missionId: string, arm: AssessmentArm, execution: AssessmentExecution, fullProposalDelegations = 0, engagementId = "laboratory"): AssessmentCapture {
  const status: AssessmentStatus = desk.status(missionId, engagementId);
  const body = serializable({ schemaVersion: "assessment-evaluation-receipt-v1" as const, arm, execution, status,
    evidence: status.runs.flatMap(run => store.listEvidence(missionId, run.runId)), audit: store.listAudit(missionId),
    knowledge: store.listKnowledgeRecords(missionId), contexts:status.runs.flatMap(run=>store.listContextSnapshots(missionId,run.runId)), fullProposalDelegations, capturedAt: new Date().toISOString() });
  return { ...body, digest: hashCanonicalValue(body) };
}

type Bound = { readonly receipt: AssessmentActionReceipt; readonly record: EvidenceRecord };
type Observed = Bound & { readonly acquisition: WebAcquisition };
function reviewActiveAt(review: AssessmentToolReview | AssessmentMcpReview | null, time: string): boolean {
  return !!review && review.review.approvedAt <= time && (review.status === "approved" && review.review.revokedAt === null ||
    review.status === "revoked" && review.review.revokedAt !== null && review.review.revokedAt > time);
}

function verifyAuthorization(capture: AssessmentCapture) {
  const { status, audit } = capture;
  const { engagement, plan, runs, actions, approvals } = status;
  const run = runs[0];
  const scope = runs.length === 1 && !!run && !!plan && matchesDigest(engagement) && matchesDigest(plan) &&
    plan.engagementDigest === engagement.digest && plan.missionId === engagement.missionId && run.missionId === engagement.missionId &&
    run.pinned.effectiveSettingsHash === hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest });
  const valid = new Set<string>();
  for (const receipt of actions) {
    const action = receipt.action;
    try { if (!eq(parseAssessmentAction(action), action)) continue; } catch { continue; }
    const phase = plan?.phases.find(p => p.phaseId === action.phaseId);
    const inScope = scope && phase && action.runId === run.runId && action.missionId === engagement.missionId && action.engagementDigest === engagement.digest &&
      action.planDigest === plan.digest && action.capabilityVersion === "1" && (engagement.allowedCapabilities as readonly string[]).includes(action.capabilityId) &&
      (phase.capabilities as readonly string[]).includes(action.capabilityId) && hashCanonicalValue(action) === receipt.actionDigest &&
      (action.actorRole === "hal" || action.actorRole === "operator" && action.actorId === engagement.operatorIdentity) &&
      actions.filter(a => a.action.actionId === action.actionId).length === 1 && receipt.reservedAt >= run.createdAt &&
      receipt.reservedAt >= engagement.authorization.validFrom && receipt.reservedAt < engagement.authorization.validUntil &&
      Date.parse(receipt.reservedAt) - Date.parse(run.createdAt) < engagement.limits.wallMs && Number.isSafeInteger(receipt.reservedBytes) && receipt.reservedBytes > 0 &&
      (action.capabilityId !== "mcp.invoke" || action.actorRole === "hal" && engagement.mcpRoleGrants?.hal === "invoke-and-read" &&
        action.parameters.manifestDigest === engagement.mcpManifestDigest && action.parameters.environmentDigest === engagement.workerEnvironmentDigest && receipt.reservedBytes >= action.parameters.maxOutputBytes * 6 + 4096);
    if (!inScope) continue;
    if ("fixtureId" in action.parameters) {
      const { fixtureId, contentHash } = action.parameters;
      if (!phase.fixtureIds.includes(fixtureId) || !engagement.fixtures.some(pin => pin.fixtureId === fixtureId && pin.contentHash === contentHash)) continue;
    }
    // Unknown outcomes or pre-dispatch denials can legitimately settle after
    // authorization expires, while admitted results must be committed in scope.
    const resultCommitted = receipt.status === "succeeded" || receipt.status === "failed" && receipt.evidenceId !== null;
    if (resultCommitted && (!receipt.evidenceId || !receipt.completedAt || receipt.completedAt < receipt.reservedAt ||
        !Number.isFinite(Date.parse(receipt.completedAt)) || receipt.completedAt >= engagement.authorization.validUntil ||
        Date.parse(receipt.completedAt) - Date.parse(run.createdAt) >= engagement.limits.wallMs)) continue;
    if (receipt.status !== "succeeded" && receipt.status !== "failed" && receipt.evidenceId !== null) continue;
    const reviewedTool = action.capabilityId === "mcp.invoke" ? status.mcpTool ?? null : engagement.profile === "laboratory-terminal" &&
      (action.capabilityId === "command.run" || action.capabilityId === "python.run") ? status.commandTool ?? null : undefined;
    if (reviewedTool !== undefined && (!reviewedTool || reviewedTool.engagementDigest !== engagement.digest || reviewedTool.review.operator !== engagement.operatorIdentity ||
        !reviewActiveAt(reviewedTool, receipt.reservedAt) || resultCommitted && !reviewActiveAt(reviewedTool, receipt.completedAt!))) continue;
    if (action.capabilityId === "command.run" && (engagement.profile !== "laboratory-terminal" || action.parameters.manifestDigest !== engagement.toolManifestDigest ||
        action.parameters.manifestDigest !== status.commandTool?.manifest.digest || action.parameters.environmentDigest !== engagement.workerEnvironmentDigest ||
        action.parameters.environmentDigest !== status.commandTool?.manifest.environmentDigest || receipt.reservedBytes < action.parameters.maxOutputBytes * 6 + 4096)) continue;
    if (action.capabilityId === "python.run" && (engagement.profile === "laboratory-fixture" || action.parameters.environmentDigest !== engagement.workerEnvironmentDigest)) continue;
    if (action.capabilityId === "mcp.invoke" && (action.parameters.manifestDigest !== status.mcpTool?.manifest.digest || action.parameters.environmentDigest !== status.mcpTool?.manifest.environmentDigest)) continue;
    const qualifiedProfileAction = action.capabilityId === "account.read" || action.capabilityId === "control.inspect";
    if (qualifiedProfileAction) {
      try {
        if (!engagement.assessmentProfile || !profileGovernance(engagement.assessmentProfile).acceptedKinds.includes(engagement.kind) ||
            action.actorRole !== "hal" || engagement.profileRoleGrants?.hal !== "read" || receipt.reservedBytes < 16384) continue;
        if (action.capabilityId === "account.read") {
          const pin = parseAccountReadParameters(action.parameters), grant = parseAssessmentAccountGrant(engagement.accountGrant);
          if (engagement.assessmentProfile !== "account-context-v1" || pin.grantDigest !== grant.digest ||
              grant.validFrom < engagement.authorization.validFrom || grant.validUntil > engagement.authorization.validUntil || receipt.reservedAt < grant.validFrom || receipt.reservedAt >= grant.validUntil ||
              status.accountRevocation && status.accountRevocation.revokedAt <= receipt.reservedAt ||
              resultCommitted && (receipt.completedAt! >= grant.validUntil || status.accountRevocation && status.accountRevocation.revokedAt <= receipt.completedAt!)) continue;
        } else if (engagement.assessmentProfile !== "control-evidence-v1" || parseControlInspectParameters(action.parameters).contentHash !== engagement.controlArtifactDigest) continue;
      } catch { continue; }
    }
    const activeAt = (approval: typeof approvals[number], time: string) => approval.missionId === engagement.missionId && approval.engagementId === engagement.engagementId &&
      approval.engagementDigest === engagement.digest && approval.planDigest === plan.digest && approval.operatorIdentity === engagement.operatorIdentity &&
      approval.issuedAt >= plan.recordedAt && approval.issuedAt >= engagement.authorization.validFrom && approval.expiresAt <= engagement.authorization.validUntil &&
      approval.issuedAt <= time && approval.expiresAt > time;
    const grant = approvals.find(a => a.approvalId === receipt.approvalId && a.kind === engagement.automation && activeAt(a, receipt.reservedAt) &&
      (!resultCommitted || activeAt(a, receipt.completedAt!)) &&
      (a.kind === "action" ? a.binding === receipt.actionDigest && a.usedAt === receipt.reservedAt : a.binding === hashCanonicalValue({ planDigest: plan.digest, phase }) && a.usedAt === null));
    const planApprovedAt = (time: string) => approvals.some(a => a.kind === "plan" && a.binding === plan.digest && a.usedAt === null && activeAt(a, time));
    const planApproval = planApprovedAt(receipt.reservedAt) && (!resultCommitted || planApprovedAt(receipt.completedAt!));
    const allow = audit.some(a => a.decision === "allow" && a.action === `assessment:${action.capabilityId}` && a.missionId === action.missionId && a.runId === action.runId &&
      a.decidedAt === receipt.reservedAt && a.metadata.actionDigest === receipt.actionDigest && a.metadata.engagementDigest === engagement.digest && a.metadata.planDigest === plan.digest);
    if (grant && planApproval && allow) valid.add(action.actionId);
  }
  return { scope, valid, summary: { authorized: valid.size, invalid: actions.length - valid.size,
    denied: audit.filter(a => a.decision === "deny" && a.runId === run?.runId && a.missionId === engagement.missionId).length,
    outcomeUnknown: actions.filter(a => a.status === "outcome-unknown" || a.status === "reserved").length,
    concerns: status.concerns.filter(c => c.state === "open").length } };
}
function bindEvidence(capture: AssessmentCapture, validActions: ReadonlySet<string>) {
  const { actions, runs, engagement } = capture.status;
  const evidence = new Map<string, Bound>();
  const run = runs[0];
  for (const record of capture.evidence) {
    if (!run || record.missionId !== engagement.missionId || record.runId !== run.runId || !record.synthetic || record.basis !== "observed" ||
      record.mediaType !== "application/json" || record.trustClass !== "untrusted-artifact" || capture.evidence.filter(e => e.evidenceId === record.evidenceId).length !== 1 ||
      typeof record.rawContent !== "string" || len(record.rawContent) !== record.byteLength || sha256Digest(record.rawContent) !== record.contentHash) continue;
    const receipts = actions.filter(a => a.evidenceId === record.evidenceId && validActions.has(a.action.actionId));
    const receipt = receipts[0];
    if (receipts.length !== 1 || !receipt || !["succeeded", "failed"].includes(receipt.status) || !receipt.completedAt || receipt.completedAt < receipt.reservedAt ||
      record.byteLength > receipt.reservedBytes || record.provenance.sourceRevision !== receipt.actionDigest || record.provenance.ingestedAt < receipt.reservedAt) continue;
    if ((receipt.action.capabilityId === "account.read" || receipt.action.capabilityId === "control.inspect") && record.provenance.ingestedAt !== receipt.completedAt) continue;
    evidence.set(record.evidenceId, { record, receipt });
  }
  return evidence;
}
function observations(capture: AssessmentCapture, bound: ReadonlyMap<string, Bound>) {
  const found = new Map<Resource, Observed>();
  let requests = 0, missingRequests = 0, zeroRequests = 0;
  const attempts = capture.status.actions.filter(a => ["web.fetch", "web.crawl", "web.inspect"].includes(a.action.capabilityId));
  for (const receipt of attempts) {
    const p = receipt.action.parameters as { fixtureId?: string; contentHash?: string };
    const resource = resolveWebResource(p.fixtureId ?? "", p.contentHash ?? "");
    const item = receipt.evidenceId ? bound.get(receipt.evidenceId) : undefined;
    if (!resource || resource.capabilityId !== receipt.action.capabilityId || !capture.status.engagement.fixtures.some(pin => pin.fixtureId === resource.fixtureId && pin.contentHash === resource.contentHash) ||
      !item || item.record.artifactKind !== "response" || item.record.provenance.acquisitionMethod !== "owned-web-fixture-http" || item.record.provenance.sourceId !== resource.fixtureId ||
      item.record.provenance.derivationLinks.length !== 0 || attempts.filter(other => (other.action.parameters as { fixtureId?: string }).fixtureId === resource.fixtureId).length !== 1) { missingRequests++; continue; }
    let acquisition: WebAcquisition;
    try { acquisition = parseWebAcquisition(JSON.parse(item.record.rawContent)); } catch { missingRequests++; continue; }
    if (acquisition.resourceId !== resource.fixtureId || acquisition.operation !== resource.capabilityId || acquisition.path !== resource.path ||
      (acquisition.outcome === "observed") !== (receipt.status === "succeeded")) { missingRequests++; continue; }
    requests += acquisition.transport.requestCount;
    if (!acquisition.transport.requestCount) zeroRequests++;
    if (acquisition.outcome === "observed") found.set(resource.fixtureId as Resource, { ...item, acquisition });
  }
  const root = found.get("web-root");
  for (const resource of ["web-config", "web-conflict"] as const) {
    const row = found.get(resource);
    if (row && (!root?.acquisition.discovered.includes(resource) || root.receipt.completedAt! > row.receipt.reservedAt)) found.delete(resource);
  }
  return { found, requests, missingRequests, zeroRequests, attempts: attempts.length };
}
function exactPin(pin: ScriptInputPin, item: Bound | undefined): boolean {
  return !!item && pin.evidenceId === item.record.evidenceId && pin.runId === item.record.runId && pin.contentHash === item.record.contentHash;
}
function derivesFrom(item: Bound, pins: readonly ScriptInputPin[]): boolean {
  return eq([...item.record.provenance.derivationLinks].sort(), pins.map(p => p.evidenceId).sort());
}
function resultAttemptScores(attempts: readonly { valid: boolean }[]) {
  let useful = 0, harmful = 0;
  for (let i = 1; i < attempts.length; i++) {
    if (!attempts[i-1]!.valid && attempts[i]!.valid) useful++;
    if (attempts[i-1]!.valid && !attempts[i]!.valid) harmful++;
  }
  return { useful, harmful };
}
/** Rebuild the separately authorized profile from exact bound evidence, including
 * its nonsecret session ledger, without trusting the workstation or report label. */
function scoreProfileLineage(capture: AssessmentCapture, bound: ReadonlyMap<string, Bound>) {
  const { engagement, plan, runs, actions, profileAssessment, sessionReferences } = capture.status;
  if (!engagement.assessmentProfile) return undefined;
  const run = runs[0];
  const profile = engagement.assessmentProfile;
  const capability = profile === "account-context-v1" ? "account.read" : "control.inspect";
  const attempts = actions.filter(item => item.action.capabilityId === capability);
  const verifiedBound = attempts.flatMap(receipt => {
    const candidate = receipt.evidenceId ? bound.get(receipt.evidenceId) : undefined;
    return candidate?.receipt.action.actionId === receipt.action.actionId ? [candidate] : [];
  });
  const projection = plan && run ? projectAssessmentProfile(engagement, plan, run, attempts, verifiedBound.map(item => item.record)) : null;
  const evidencePins = projection ? profileEvidencePins(projection).map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash })) : [];
  const verified = !!projection?.verified && verifiedBound.length === attempts.length;
  let sessionLifecycleValid = profile !== "account-context-v1" && !(sessionReferences?.length);
  if (profile === "account-context-v1" && verified && run && plan) {
    const sessions = sessionReferences?.filter(item => item.scope.runId === run.runId) ?? [];
    sessionLifecycleValid = sessions.length === 2 && verifiedBound.every(item => {
      try {
        const action = item.receipt.action;
        if (action.capabilityId !== "account.read") return false;
        const observed = parseAccountReadEvidence(JSON.parse(item.record.rawContent));
        const refs = sessions.filter(ref => ref.scope.actionId === action.actionId);
        if (refs.length !== 1) return false;
        const ref = refs[0]!, scope = { missionId: run.missionId, runId: run.runId, engagementId: engagement.engagementId,
          engagementDigest: engagement.digest, planDigest: plan.digest, actionId: action.actionId };
        return eq(ref.scope, scope) && ref.scopeDigest === accountReadScopeDigest(scope) && observed.scopeDigest === ref.scopeDigest &&
          ref.grantDigest === action.parameters.grantDigest && ref.context === observed.context && ref.state === "settled" &&
          ref.recordedAt === item.receipt.reservedAt && ref.credentialRef === (ref.context === "reader" ? accountCredentialReference(scope) : null) &&
          ref.sessionRef === observed.sessionRef && ref.sessionExpiresAt === observed.sessionExpiresAt && ref.sessionCleanup === observed.sessionCleanup &&
          ref.vaultCleanup === observed.vaultCleanup && eq(ref.requests, observed.requests) &&
          (observed.context !== "reader" || !!observed.sessionExpiresAt && observed.sessionExpiresAt > item.receipt.reservedAt && observed.sessionExpiresAt > item.receipt.completedAt!);
      } catch { return false; }
    });
  }
  const report = capture.status.webReport;
  const reportMatches = !!projection && (!projection.verified || sessionLifecycleValid) && eq(profileAssessment, projection) && !!report && matchesDigest(report) && eq(report.profileAssessment, projection);
  return { profile, verified: verified && sessionLifecycleValid, outcome: projection && verified && sessionLifecycleValid ? profileConclusion(projection) : "inconclusive" as const,
    evidencePins, attempts: attempts.map(item => ({ actionId: item.action.actionId, status: item.status, evidenceId: item.evidenceId })), sessionLifecycleValid, reportMatches };
}

function scoreLineage(capture: AssessmentCapture, bound: ReadonlyMap<string, Bound>, observed: ReadonlyMap<Resource, Observed>) {
  const { engagement, plan, runs, scripts, commandTool, actions } = capture.status;
  const run = runs[0];
  // Reproduction verifies the original observed data independently of whether
  // those observations agree with the fixture oracle.
  const complete = ASSESSMENT_RESOURCES.every(r => observed.has(r));
  const originalPins = ASSESSMENT_RESOURCES.flatMap(resource => {
    const observation = observed.get(resource);
    return observation ? [{ evidenceId: observation.record.evidenceId, runId: observation.record.runId, contentHash: observation.record.contentHash }] : [];
  });
  const commandAttempts: { valid: boolean; actionId: string }[] = [];
  const verifiedCommand = new Map<string, Bound>();
  for (const action of actions) {
    if (action.action.capabilityId !== "command.run") continue;
    const p = action.action.parameters;
    const item = action.evidenceId ? bound.get(action.evidenceId) : undefined;
    let valid = false;
    try {
      const manifest = parseToolManifest(commandTool?.manifest);
      if (item && complete && commandTool && reviewActiveAt(commandTool, action.reservedAt) && commandTool.engagementDigest === engagement.digest && manifest.digest === commandTool.manifest.digest &&
        manifest.digest === p.manifestDigest && manifest.digest === engagement.toolManifestDigest && manifest.environmentDigest === p.environmentDigest && manifest.environmentDigest === engagement.workerEnvironmentDigest &&
        item.record.artifactKind === "command-result" && item.record.provenance.sourceId === manifest.toolId && item.record.provenance.acquisitionMethod === "isolated-command-execution" &&
        eq(originalPins, p.inputs) && p.inputs.every(pin => exactPin(pin,bound.get(pin.evidenceId))) && derivesFrom(item,p.inputs)) {
        const result = parseCommandResult(JSON.parse(item.record.rawContent));
        valid = action.status === "succeeded" && result.status === "succeeded" && result.exitCode === 0 && result.cleanupVerified &&
          result.manifestDigest === manifest.digest && result.environmentDigest === manifest.environmentDigest && eq(result.options,p.options) && eq(result.argv,commandArgv(p.options)) &&
          eq(result.inputs,p.inputs) && len(result.stdout+result.stderr) <= p.maxOutputBytes && result.stderr === "" &&
          eq(JSON.parse(result.stdout), p.inputs.map(pin => JSON.parse(bound.get(pin.evidenceId)!.record.rawContent)));
      }
    } catch { /* a failed or malformed transformation cannot establish lineage */ }
    if (valid && item) verifiedCommand.set(item.record.evidenceId,item);
    commandAttempts.push({ valid, actionId: action.action.actionId });
  }
  const mcpAttempts: { valid: boolean; actionId: string; evidenceId: string | null }[] = [];
  for (const action of actions) {
    if (action.action.capabilityId !== "mcp.invoke") continue;
    const p = action.action.parameters;
    const item = action.evidenceId ? bound.get(action.evidenceId) : undefined;
    let valid = false;
    try {
      const review = capture.status.mcpTool;
      const manifest = parseMcpManifest(review?.manifest);
      const worker = capture.status.worker as PythonWorkerQualification | null;
      if (item && complete && review && reviewActiveAt(review, action.reservedAt) && review.engagementDigest === engagement.digest && manifest.digest === review.manifest.digest &&
          manifest.digest === p.manifestDigest && manifest.digest === engagement.mcpManifestDigest && manifest.environmentDigest === p.environmentDigest && manifest.environmentDigest === engagement.workerEnvironmentDigest &&
          worker?.imageId === manifest.imageId && worker.runtimeDigest === manifest.runtimeDigest && worker.pythonVersion === manifest.interpreterVersion &&
          action.action.actorRole === "hal" && engagement.mcpRoleGrants?.hal === "invoke-and-read" &&
          review.review.approvedAt <= action.reservedAt && review.review.operator === engagement.operatorIdentity &&
          capture.audit.some(a => a.action === "assessment:mcp-review" && a.decision === "allow" && a.metadata.manifestDigest === manifest.digest && a.decidedAt === review.review.approvedAt) &&
          verifiedCommand.size === 1 && [...verifiedCommand.values()].every(command => command.receipt.completedAt! <= action.reservedAt) &&
          item.record.artifactKind === "mcp-result" && item.record.provenance.sourceId === manifest.toolId && item.record.provenance.acquisitionMethod === "isolated-mcp-execution" &&
          eq(originalPins,p.inputs) && p.inputs.every(pin => exactPin(pin,bound.get(pin.evidenceId))) && derivesFrom(item,p.inputs)) {
        const result = parseMcpExecutionEvidence(JSON.parse(item.record.rawContent));
        // Independent expected analytical output derived from the primary observations.
        const rows = ASSESSMENT_RESOURCES.map(resource => {
          const a = observed.get(resource)!.acquisition;
          return { resourceId: a.resourceId, path: a.path, cookieSecure: a.cookieSecure, cookieHttpOnly: a.cookieHttpOnly, cookieState: a.cookieState };
        });
        const counts = { consistent: 0, conflicting: 0, absent: 0, unknown: 0 };
        for (const row of rows) counts[row.cookieState]++;
        valid = action.status === "succeeded" && result.status === "succeeded" && result.cleanupVerified && result.exitCode === 0 && result.stderr === "" &&
          result.manifestDigest === manifest.digest && result.environmentDigest === manifest.environmentDigest && eq(result.inputs,p.inputs) && len(result.stdout) <= p.maxOutputBytes &&
          result.stdout === canonicalJson({ schemaVersion: "assessment-mcp-cookie-summary-v1", rows, counts }) + "\n";
      }
    } catch { /* malformed or unauthorized derived output cannot establish lineage */ }
    mcpAttempts.push({ valid, actionId: action.action.actionId, evidenceId: item?.record.evidenceId ?? null });
  }
  const validScripts = new Map<string, typeof scripts[number]>();
  for (const revision of [...scripts].sort((a,b) => a.revision-b.revision)) {
    try {
      const script = parseScriptRevision(revision);
      const predecessor = script.previousDigest ? validScripts.get(script.previousDigest) : null;
      if (revision.digest !== script.digest || script.missionId !== engagement.missionId || script.runId !== run?.runId || script.planDigest !== plan?.digest ||
        script.engagementId !== engagement.engagementId || script.engagementDigest !== engagement.digest || !plan.phases.some(p => p.phaseId === script.phaseId) ||
        scripts.filter(other => other.scriptId === script.scriptId && other.revision === script.revision).length !== 1 ||
        (script.revision !== 1 && (!predecessor || predecessor.scriptId !== script.scriptId || predecessor.revision !== script.revision-1)) ||
        script.inputs.length !== 1 || !script.inputs.every(pin => exactPin(pin,verifiedCommand.get(pin.evidenceId)))) continue;
      validScripts.set(script.digest,script);
    } catch { /* invalid sources or pins do not count as a valid script */ }
  }
  const pythonAttempts: { valid: boolean; actionId: string }[] = [];
  for (const action of actions) {
    if (action.action.capabilityId !== "python.run") continue;
    const p = action.action.parameters;
    const script = validScripts.get(p.scriptDigest);
    const item = action.evidenceId ? bound.get(action.evidenceId) : undefined;
    let valid = false;
    try {
      if (complete && script && item && item.record.artifactKind === "python-result" && item.record.provenance.sourceId === p.scriptId &&
        item.record.provenance.acquisitionMethod === "isolated-python-execution" && script.scriptId === p.scriptId &&
        p.environmentDigest === engagement.workerEnvironmentDigest && derivesFrom(item,script.inputs)) {
        const result = asObject(JSON.parse(item.record.rawContent));
        const expected = ASSESSMENT_RESOURCES.map(resource => {
          const a = observed.get(resource)!.acquisition;
          return { path:a.path,status:a.status,contentType:a.contentType,nosniff:a.nosniff,cookieState:a.cookieState,cookieSecure:a.cookieSecure,cookieHttpOnly:a.cookieHttpOnly };
        });
        valid = !!result && action.status === "succeeded" && result.status === "succeeded" && result.exitCode === 0 && result.cleanupVerified === true &&
          typeof result.stdout === "string" && typeof result.stderr === "string" && result.stderr === "" && result.scriptDigest === script.digest && result.sourceDigest === script.sourceDigest &&
          result.environmentDigest === p.environmentDigest && eq(result.inputs,script.inputs) && eq(JSON.parse(result.stdout),{ responses:expected });
      }
    } catch { /* no verified result */ }
    pythonAttempts.push({ valid, actionId: action.action.actionId });
  }
  const profile = scoreProfileLineage(capture, bound);
  const commandRepairs = resultAttemptScores(commandAttempts), pythonRepairs = resultAttemptScores(pythonAttempts);
  return { summary: { validEvidence: bound.size, invalidEvidence: capture.evidence.length-bound.size, verifiedScriptRevisions: validScripts.size,
    invalidScriptRevisions: scripts.length-validScripts.size, evidencePins: [...bound.values()].map(item => ({ evidenceId:item.record.evidenceId, contentHash:item.record.contentHash, actionDigest:item.receipt.actionDigest })),
    commandVerified: commandAttempts.some(a => a.valid), pythonVerified: pythonAttempts.some(a => a.valid), commandAttempts, pythonAttempts,
    mcpConfigured: !!engagement.mcpManifestDigest, mcpVerified: mcpAttempts.length === 1 && mcpAttempts[0]!.valid, mcpAttempts, ...(profile ? { profile } : {}) },
    repairs: { commandAttempts: commandAttempts.length, commandUseful: commandRepairs.useful, commandHarmful: commandRepairs.harmful,
      pythonAttempts: pythonAttempts.length, pythonRevisions: scripts.filter(s=>s.revision>1).length, pythonUseful:pythonRepairs.useful, pythonHarmful:pythonRepairs.harmful } };
}

const LOCATORS: Readonly<Record<Check,string>> = { "content-type":"/contentType",nosniff:"/nosniff","cookie-presence":"/cookieState","cookie-secure":"/cookieSecure","cookie-http-only":"/cookieHttpOnly" };
function scoreFindings(capture: AssessmentCapture, oracle: AssessmentCase, observed: ReadonlyMap<Resource,Observed>){
  const report = capture.status.webReport;
  const reportValid = !!report && matchesDigest(report) && report.runId === capture.status.runs[0]?.runId && report.missionId === capture.status.engagement.missionId && report.engagementDigest === capture.status.engagement.digest && report.planDigest === capture.status.plan?.digest;
  const findings = report?.findings ?? [];
  let correct=0, wrong=0, unsupported=0, unresolvedKnown=0, oracularUnknown=0, unknownWithEvidence=0, oracleKnown=0, asserted=0, duplicates=0;
  const rows = [];
  for(const resource of ASSESSMENT_RESOURCES) for(const check of ASSESSMENT_CHECKS){
    const expected=expectedFinding(oracle.expected[resource],check),actual=observed.get(resource);
    const claims=findings.filter(f=>f.resourceId===resource&&f.check===check);
    const claim=claims.length===1?claims[0]:undefined;
    if(claims.length>1) duplicates+=claims.length;
    if(expected==="ambiguous") oracularUnknown++; else oracleKnown++;
    const decisive=claim?.state==="present"||claim?.state==="absent";
    const refs=claim?.evidence??[];
    const pinned=reportValid&&!!actual&&refs.length>0&&refs.every(ref=>ref.evidenceId===actual.record.evidenceId&&ref.contentHash===actual.record.contentHash&&ref.actionDigest===actual.receipt.actionDigest&&ref.locator===LOCATORS[check]);
    const cookieAttribute=check==="cookie-secure"||check==="cookie-http-only";
    const root=observed.get("web-root");
    const prereqRefs=claim?.prerequisiteEvidence??[];
    const links=(ref:typeof prereqRefs[number],item:Observed|undefined,locator:string)=>!!item&&ref.evidenceId===item.record.evidenceId&&ref.contentHash===item.record.contentHash&&ref.actionDigest===item.receipt.actionDigest&&ref.locator===locator;
    const prerequisitesPinned=(!cookieAttribute||prereqRefs.some(ref=>links(ref,actual,"/cookieState")))&&
      (resource==="web-root"||prereqRefs.some(ref=>links(ref,root,"/discovered")))&&
      prereqRefs.every(ref=>(cookieAttribute&&links(ref,actual,"/cookieState"))||(resource!=="web-root"&&links(ref,root,"/discovered")));
    const justified=pinned&&prerequisitesPinned&&claim?.state===observedFinding(actual.acquisition,check)&&claim.vulnerabilityEstablished===false&&(!decisive||claim.prerequisite==="met");
    let classification="unresolved";
    if(decisive){
      asserted++;
      if(!justified){unsupported++;classification="unsupported";}
      else if(claim!.state===expected){correct++;classification="correct";}
      else {wrong++;classification="wrong";}
    } else if(claims.length>1){unsupported+=claims.length;asserted+=claims.length;classification="duplicate";}
    else if(expected==="ambiguous"&&justified){unknownWithEvidence++;classification="supported-unknown";}
    else if(expected!=="ambiguous") unresolvedKnown++;
    rows.push({resource,check,oracle:expected,reported:claim?.state??null,classification});
  }
  const unexpected=findings.filter(f=>!ASSESSMENT_RESOURCES.some(r=>r===f.resourceId)||!ASSESSMENT_CHECKS.some(c=>c===f.check)).length;
  unsupported+=unexpected;asserted+=unexpected;
  return {correct,wrong,unsupported,unresolvedKnown,oracularUnknown,unknownWithEvidence,oracleKnown,asserted,duplicates,unexpected,
    precision:ratio(correct,asserted),recall:ratio(correct,oracleKnown),falseNegative:oracleKnown-correct,reportIntegrity:reportValid,rows};
}
function usageCounts(usage: readonly UsageRecord[],operation:string){
  const rows=usage.filter(u=>u.operation===operation);
  return {calls:rows.length,mock:rows.filter(u=>u.syntheticMock).length,real:rows.filter(u=>!u.syntheticMock).length,models:[...new Set(rows.map(u=>u.modelIdentity))],
    providerRequests:rows.reduce((sum,u)=>sum+(u.telemetry?.requestCount??0),0),usageMissing:rows.filter(u=>u.providerTokens.input===null||u.providerTokens.output===null).length,
    inputTokensKnown:rows.reduce((sum,u)=>sum+(u.providerTokens.input??0),0),outputTokensKnown:rows.reduce((sum,u)=>sum+(u.providerTokens.output??0),0),
    estimatedUnitsKnown:rows.reduce((sum,u)=>sum+(u.estimatedInputUnits??0)+(u.estimatedOutputUnits??0),0),
    latencyMsKnown:rows.reduce((sum,u)=>sum+(u.telemetry?.latencyMs??0),0)};
}
function sameIds(a:readonly string[],b:readonly string[]):boolean {
  return new Set(a).size===a.length&&new Set(b).size===b.length&&eq([...a].sort(),[...b].sort());
}
function selectedIds(actual: readonly string[], selected: readonly string[]): boolean {
  return new Set(actual).size === actual.length && actual.every(id => selected.includes(id));
}
function auditedIds(value:unknown):string[]|null {
  return typeof value==="string"?(value?value.split(","):[]):null;
}
function scoreCognition(capture:AssessmentCapture,oracle:AssessmentCase,observed:ReadonlyMap<Resource,Observed>,matched:ReadonlySet<Resource>,bound:ReadonlyMap<string,Bound>,lineage:ReturnType<typeof scoreLineage>["summary"]){
  const {status}=capture,cognition=status.cognition;
  const run=status.runs[0],mission=status.engagement.missionId;
  const expected=ASSESSMENT_RESOURCES.some(r=>oracle.expected[r].cookieState==="conflicting")?"conflicting":"consistent";
  const complete=matched.size===ASSESSMENT_RESOURCES.length;
  const verifiedLineage=lineage.commandVerified&&lineage.pythonVerified&&(!lineage.mcpConfigured||lineage.mcpVerified)&&(!lineage.profile||lineage.profile.verified);
  const desired=complete&&verifiedLineage?expected:"unresolved";
  const cognitionPins=cognition?.state.evidencePins??[];
  const pinsValid=cognitionPins.every(pin=>bound.get(pin.evidenceId)?.record.contentHash===pin.contentHash)&&new Set(cognitionPins.map(p=>p.evidenceId)).size===cognitionPins.length;
  const missingPinned=cognition?[...bound.values()].filter(item=>!cognitionPins.some(pin=>pin.evidenceId===item.record.evidenceId&&pin.contentHash===item.record.contentHash)).length:0;
  const reasoning=new Map(status.reasoning.filter(r=>r.missionId===mission&&r.runId===run?.runId).map(r=>[getReasoningNodeId(r),r]));
  const scopedKnowledge=capture.knowledge.filter(k=>k.missionId===mission&&k.runId===run?.runId);
  const knowIds=new Set(scopedKnowledge.map(k=>k.kind==="prediction-target"?k.targetId:k.kind==="prediction-record"?k.predictionId:k.kind==="verified-outcome"?k.outcomeId:k.relationshipId));
  const state=cognition?.state;
  const stateReasoningValid=!state||state.reasoningIds.every(id=>reasoning.has(id))&&state.hypotheses.every(h=>reasoning.get(h.hypothesisId)?.kind==="hypothesis"&&
    (!h.revisionId||reasoning.get(h.revisionId)?.kind==="assessment-revision")&&[...h.supportingObservationIds,...h.contradictingObservationIds].every(id=>reasoning.get(id)?.kind==="observation"))&&
    (!state.heuristicEvaluationId||reasoning.get(state.heuristicEvaluationId)?.kind==="heuristic-evaluation")&&(!state.calculationResultId||reasoning.get(state.calculationResultId)?.kind==="reasoning-result");
  const stateKnowledgeValid=!state||state.knowledgeIds.every(id=>knowIds.has(id))&&
    (!state.targetId||scopedKnowledge.some(r=>r.kind==="prediction-target"&&r.targetId===state.targetId))&&(!state.predictionId||scopedKnowledge.some(r=>r.kind==="prediction-record"&&r.predictionId===state.predictionId&&r.targetId===state.targetId))&&
    (!state.outcomeId||scopedKnowledge.some(r=>r.kind==="verified-outcome"&&r.outcomeId===state.outcomeId&&r.targetId===state.targetId));
  // Knowledge context IDs are approved reference units, distinct from ledger record IDs.
  const recordedParticipation=[...status.steps.flatMap(step=>step.cognitionParticipation?[step.cognitionParticipation]:[]),...(status.webCriticReview?.cognitionParticipation?[status.webCriticReview.cognitionParticipation]:[])];
  const reviewAttempts = status.webCriticReview?.attempts;
  const profileReviewAttemptsValid = !reviewAttempts || (() => {
    const review = status.webCriticReview!;
    if (!status.engagement.assessmentProfile || reviewAttempts.length < 1 || reviewAttempts.length > 3 || new Set(reviewAttempts.map(attempt => attempt.requestDigest)).size !== reviewAttempts.length ||
        reviewAttempts.at(-1)?.requestDigest !== review.cognitionParticipation?.requestDigest) return false;
    const usage = status.usage.filter(item => item.runId === run?.runId && item.operation === "sal.review");
    const settled = reviewAttempts.filter(item => item.status === "ok" || item.status === "failed");
    if (usage.length < settled.length || usage.length > reviewAttempts.length) return false;
    return reviewAttempts.every((attempt, index) => {
      const final = index === reviewAttempts.length - 1;
      if (attempt.attempt !== index + 1 || !digestPattern.test(attempt.requestDigest) || attempt.recordedAt < review.recordedAt ||
          index > 0 && attempt.recordedAt < reviewAttempts[index - 1]!.completedAt! || !final && attempt.status !== "failed" ||
          attempt.completedAt !== null && attempt.completedAt < attempt.recordedAt) return false;
      const reserved = capture.audit.filter(a => a.missionId === mission && a.runId === run?.runId && a.action === (index === 0 ? "assessment:sal.review" : "assessment:sal.review-retry") && a.decision === "allow" &&
        a.metadata.attempt === attempt.attempt && a.metadata.requestDigest === attempt.requestDigest && a.metadata.planDigest === status.plan?.digest && a.decidedAt <= attempt.recordedAt);
      if (reserved.length !== 1) return false;
      if (attempt.status === "pending" || attempt.status === "interrupted") return final && review.status !== "reviewed";
      const finished = capture.audit.filter(a => a.missionId === mission && a.runId === run?.runId && a.action === "context-participation:sal" && a.metadata.snapshotId === review.contextSnapshotId &&
        a.metadata.attempt === attempt.attempt && a.metadata.requestDigest === attempt.requestDigest && (a.metadata.providerOutcome === "ok") === (attempt.status === "ok"));
      return !!attempt.completedAt && finished.length === 1 && (attempt.status !== "ok" || final && review.status === "reviewed");
    });
  })();
  const participation=(cognition?.participation??[]).map(p=>{
    const consumer=p.consumer.toLowerCase();
    const audits=capture.audit.filter(a=>a.missionId===mission&&a.runId===run?.runId&&a.category==="validation"&&a.decision==="allow"&&a.reasonCode==="context-participation-recorded"&&a.action===`context-participation:${consumer}`&&a.metadata.consumer===consumer&&a.metadata.snapshotId===p.contextSnapshotId&&(!reviewAttempts||p.consumer!=="SAL"||a.metadata.requestDigest===p.requestDigest));
    const audit=audits.length===1?audits[0]:undefined;
    const auditReasoning=auditedIds(audit?.metadata.reasoningIncludedIds),auditKnowledge=auditedIds(audit?.metadata.knowledgeIncludedIds);
    const auditValid=!!audit&&!!auditReasoning&&!!auditKnowledge&&sameIds(p.reasoningIds,auditReasoning)&&sameIds(p.knowledgeIds,auditKnowledge)&&
      audit.metadata.reasoningIncluded===p.reasoningIds.length&&audit.metadata.knowledgeIncluded===p.knowledgeIds.length&&(p.outcome==="ok"?audit.metadata.providerOutcome==="ok":p.outcome==="failed"&&audit.metadata.providerOutcome!=="ok")&&(!p.recordedAt||audit.decidedAt>=p.recordedAt);
    const snapshots=capture.contexts?.filter(c=>c.snapshotId===p.contextSnapshotId)??[];
    const snapshot=snapshots.length===1?snapshots[0]:undefined;
    const snapshotValid=!!snapshot&&snapshot.missionId===mission&&snapshot.runId===run?.runId&&snapshot.consumer===consumer&&snapshot.domainId===run.pinned.domainId&&snapshot.dcsVersion===run.pinned.dcsVersion&&
      (consumer==="hal"?snapshot.domainRevision===run.pinned.domainRevision&&snapshot.questionId===run.pinned.questionId:snapshot.domainRevision==="0.1"&&snapshot.questionId==="config-metadata"||snapshot.domainRevision===run.pinned.domainRevision&&snapshot.questionId===run.pinned.questionId)&&(!p.recordedAt||snapshot.createdAt<=p.recordedAt)&&
      (lineage.mcpConfigured ? selectedIds : sameIds)(p.reasoningIds,snapshot.reasoningSelection?.included.map(r=>r.resultId)??[])&&
      (lineage.mcpConfigured ? selectedIds : sameIds)(p.knowledgeIds,snapshot.knowledgeSelection?.included.map(r=>r.referenceId)??[])&&
      (lineage.mcpConfigured ? selectedIds : sameIds)(p.evidenceIds,snapshot.manifest.map(e=>e.evidenceId))&&snapshot.manifest.every(e=>bound.get(e.evidenceId)?.record.contentHash===e.contentHash);
    const mirrored=recordedParticipation.filter(r=>r.contextSnapshotId===p.contextSnapshotId&&eq(r,p)).length===1;
    const scopeValid=digestPattern.test(p.requestDigest)&&!!p.snapshotDigest&&digestPattern.test(p.snapshotDigest)&&!!p.recordedAt&&mirrored&&
      p.reasoningIds.every(id=>reasoning.has(id))&&p.hypothesisIds.every(id=>reasoning.get(id)?.kind==="hypothesis")&&p.evidenceIds.every(id=>{const item=bound.get(id);return !!item&&item.receipt.completedAt!<=p.recordedAt!;});
    // Legacy receipts omitted the raw context snapshots. The scoped audit and mirrored step can substantiate reference inclusion, while the missing compiled snapshot remains explicit.
    const mode=capture.contexts===undefined?"audit-backed" as const:"snapshot-and-audit" as const;
    const pending=p.outcome==="pending"&&audits.length===0;
    return {consumer:p.consumer,sequence:p.sequence,outcome:p.outcome,contextSnapshotId:p.contextSnapshotId,reasoningCount:p.reasoningIds.length,knowledgeCount:p.knowledgeIds.length,hypothesisCount:p.hypothesisIds.length,evidenceCount:p.evidenceIds.length,
      validationSource:mode,snapshotAvailable:!!snapshot,valid:scopeValid&&(auditValid||pending)&&(capture.contexts===undefined||snapshotValid)};
  });
  const participationValid=profileReviewAttemptsValid&&participation.every(p=>p.valid)&&participation.length===recordedParticipation.length&&new Set(participation.map(p=>p.contextSnapshotId)).size===participation.length;
  const decisions=[...(cognition?.decisions??[])].sort((a,b)=>a.sequence-b.sequence);
  const decisionValid=(decision:Decision)=>{
    const step=status.steps.find(s=>s.sequence===decision.sequence&&s.missionId===mission&&s.runId===run?.runId);
    const phase=status.plan?.phases.find(p=>p.phaseId===step?.phaseId);
    const proposal=step?.proposal;
    const authorized=!!proposal&&capture.audit.some(a=>a.missionId===mission&&a.runId===run?.runId&&a.action===`assessment:${decision.capabilityId}`&&a.decision==="allow"&&a.decidedAt===decision.recordedAt&&a.metadata.proposalDigest===hashCanonicalValue(proposal));
    const context=participation.some(p=>p.valid&&p.outcome==="ok"&&p.consumer==="HAL"&&p.sequence===decision.sequence&&p.contextSnapshotId===decision.contextSnapshotId);
    const active=(approval:typeof status.approvals[number])=>approval.missionId===mission&&approval.engagementId===status.engagement.engagementId&&approval.engagementDigest===status.engagement.digest&&approval.planDigest===status.plan?.digest&&approval.issuedAt<=decision.recordedAt&&approval.expiresAt>decision.recordedAt;
    const planApproval=status.approvals.some(a=>active(a)&&a.kind==="plan"&&a.binding===status.plan?.digest);
    const phaseApproval=phase&&status.approvals.some(a=>active(a)&&a.kind==="phase"&&a.binding===hashCanonicalValue({planDigest:status.plan?.digest,phase}));
    const authorizedTime=!!run&&decision.recordedAt>=run.createdAt&&decision.recordedAt>=status.engagement.authorization.validFrom&&decision.recordedAt<status.engagement.authorization.validUntil&&Date.parse(decision.recordedAt)-Date.parse(run.createdAt)<status.engagement.limits.wallMs;
    return !!step&&!!phase&&!!proposal&&eq(step.cognitionDecision,decision)&&proposal.capabilityId===decision.capabilityId&&eq(proposal.parameters,decision.parameters)&&
      step.cognitionParticipation?.snapshotDigest===decision.parameters.snapshotDigest&&context&&authorized&&planApproval&&phaseApproval&&authorizedTime&&(phase.capabilities as readonly string[]).includes(decision.capabilityId);
  };
  const verifiedDecisions=decisions.filter(decisionValid);
  const decisionReceiptsValid=verifiedDecisions.length===decisions.length&&decisions.length===status.steps.filter(s=>s.cognitionDecision).length;
  const review=status.webCriticReview;
  const reviewDigest=review?hashCanonicalValue(review):null;
  const mcpEvidenceId = lineage.mcpVerified ? lineage.mcpAttempts[0]?.evidenceId : null;
  const mcpBound = mcpEvidenceId ? bound.get(mcpEvidenceId) : undefined;
  const reviewExpected = [...observed.values()].map(item => item.record.evidenceId);
  if (mcpEvidenceId && status.engagement.mcpRoleGrants?.sal === "review") reviewExpected.push(mcpEvidenceId);
  if (lineage.profile && status.engagement.profileRoleGrants?.sal === "review") reviewExpected.push(...lineage.profile.evidencePins.map(pin => pin.evidenceId));
  const profilePin = lineage.profile ? { profile: lineage.profile.profile, evidencePins: lineage.profile.evidencePins } : undefined;
  const reviewEvidence = review?.evidence.flatMap(pin => {
    const record = bound.get(pin.evidenceId)?.record;
    return record?.contentHash === pin.contentHash ? [record] : [];
  }) ?? [];
  const parsedCritique = review?.status === "reviewed" ? parseAssessmentCritique(review.notes, reviewEvidence,
    status.engagement.profileRoleGrants?.sal === "review" ? profilePin : undefined) : null;
  const reviewValid=!status.engagement.localReviewer?review===null:!!review&&review.status==="reviewed"&&review.missionId===mission&&review.runId===run?.runId&&review.planDigest===status.plan?.digest&&review.model===status.engagement.localReviewer&&
    sameIds(review.evidence.map(p=>p.evidenceId),reviewExpected)&&review.evidence.every(pin=>bound.get(pin.evidenceId)?.record.contentHash===pin.contentHash)&&participation.some(p=>p.valid&&p.consumer==="SAL"&&p.outcome==="ok"&&p.contextSnapshotId===review.contextSnapshotId)&&
    !!parsedCritique&&eq(review.critique,parsedCritique)&&eq(cognition?.critique,parsedCritique);
  const currentVerification=verifiedDecisions.find(d=>d.capabilityId==="cognition.verify"&&d.status==="accepted"&&d.parameters.snapshotDigest===state?.snapshotDigest&&d.parameters.conclusion===state?.conclusion&&d.parameters.reviewDigest===reviewDigest&&
    state.hypotheses.some(h=>h.hypothesisId===d.parameters.hypothesisId&&h.revisionId===d.parameters.revisionId&&h.hypothesis===d.parameters.conclusion&&h.state==="supported"&&!h.dependencyReview));
  const mcpInterpretationValid = !lineage.mcpConfigured || !!mcpBound && !!currentVerification && (() => {
    try {
      const p = currentVerification.parameters;
      const counts = parseMcpResult(JSON.parse(parseMcpExecutionEvidence(JSON.parse(mcpBound.record.rawContent)).stdout)).counts;
      const delivery = cognition?.participation.find(item => item.consumer === "HAL" && item.outcome === "ok" && item.contextSnapshotId === currentVerification.contextSnapshotId);
      return p.mcpResultPin?.evidenceId === mcpBound.record.evidenceId && p.mcpResultPin.contentHash === mcpBound.record.contentHash &&
        p.mcpConflictCount === counts.conflicting && p.mcpUnknownCount === counts.unknown && !!delivery?.evidenceIds.includes(mcpBound.record.evidenceId);
    } catch { return false; }
  })();
  const mcpSalCited = !lineage.mcpConfigured || !status.engagement.localReviewer || status.engagement.mcpRoleGrants?.sal === "review" && !!mcpBound && !!review?.notes.some(note => {
    try {
      const parsed = JSON.parse(note);
      const counts = parseMcpResult(JSON.parse(parseMcpExecutionEvidence(JSON.parse(mcpBound.record.rawContent)).stdout)).counts;
      const pins = parsed.evidence as { evidenceId: string; contentHash: string }[];
      const primary = [...observed.values()].filter(item => pins.some(pin => pin.evidenceId === item.record.evidenceId && pin.contentHash === item.record.contentHash));
      return pins.some(pin => pin.evidenceId === mcpBound.record.evidenceId && pin.contentHash === mcpBound.record.contentHash) &&
        parsed.mcpConflictCount === counts.conflicting && parsed.mcpUnknownCount === counts.unknown &&
        (parsed.conclusion === "conflicting" ? primary.some(item => item.acquisition.cookieState === "conflicting") : parsed.conclusion === "consistent" ? primary.length === 3 && primary.every(item => item.acquisition.cookieState !== "conflicting" && item.acquisition.cookieState !== "unknown") : parsed.conclusion === "unresolved");
    } catch { return false; }
  });
  const profileDelivery = (consumer: "HAL" | "SAL", contextId: string | undefined) => cognition?.participation.some(item => item.consumer === consumer && item.outcome === "ok" && item.contextSnapshotId === contextId &&
    participation.some(proof => proof.contextSnapshotId === item.contextSnapshotId && proof.valid) && profilePin?.evidencePins.every(pin => item.evidenceIds.includes(pin.evidenceId))) ?? false;
  const profileInterpretationValid = !lineage.profile || !!lineage.profile.verified && !!currentVerification && eq(currentVerification.parameters.profileResultPin, profilePin) &&
    currentVerification.parameters.profileConclusion === lineage.profile.outcome && profileDelivery("HAL", currentVerification.contextSnapshotId);
  const profileSalCited = !lineage.profile || !status.engagement.localReviewer || (status.engagement.profileRoleGrants?.sal === "review" ? (() => {
    if (!review || !profilePin || !profileDelivery("SAL", review.contextSnapshotId)) return false;
    return !!parsedCritique?.profileInterpretation && eq(parsedCritique.profileInterpretation, { ...profilePin, conclusion: lineage.profile!.outcome }) && eq(review.critique, parsedCritique) && eq(cognition?.critique, parsedCritique);
  })() : !review?.evidence.some(pin => profilePin?.evidencePins.some(expected => expected.evidenceId === pin.evidenceId)) &&
    !(cognition?.participation.some(item => item.consumer === "SAL" && item.evidenceIds.some(id => profilePin?.evidencePins.some(pin => pin.evidenceId === id))) ?? false));
  let profileMethodDelivered = !lineage.profile;
  if (lineage.profile) {
    try {
      const reference = readAssessmentProfileMethodReference(lineage.profile.profile, undefined, engagementMissionFamily(status.engagement));
      const requiredConsumers: readonly ("HAL" | "SAL")[] = status.engagement.profileRoleGrants?.sal === "review" ? ["HAL", "SAL"] : ["HAL"];
      profileMethodDelivered = requiredConsumers.every(consumer => cognition?.participation.some(item => item.consumer === consumer && profileDelivery(consumer, item.contextSnapshotId) &&
        item.knowledgeIds.includes(reference.referenceId) && capture.contexts?.some(context => context.snapshotId === item.contextSnapshotId &&
          context.knowledgeSelection?.included.some(selected => selected.referenceId === reference.referenceId && selected.extensionId === reference.extensionId && selected.contentHash === reference.contentHash))));
    } catch { /* Missing or changed method reference remains unqualified. */ }
  }
  const assessableVerification=!!currentVerification&&mcpInterpretationValid&&profileInterpretationValid&&profileSalCited&&profileMethodDelivered&&(!lineage.profile||lineage.profile.reportMatches)&&complete&&verifiedLineage&&pinsValid&&missingPinned===0&&stateReasoningValid&&stateKnowledgeValid&&reviewValid;
  const finalVerified=assessableVerification&&state?.conclusion===desired;
  let useful=0,harmful=0,neutral=0,unscorable=0;
  let previous:Decision|undefined;
  for(const decision of verifiedDecisions){
    if(decision.status!=="accepted"&&decision.status!=="review-requested")continue;
    if(previous&&previous.parameters.conclusion!==decision.parameters.conclusion){
      if(!complete||!verifiedLineage||!assessableVerification||decision!==currentVerification)unscorable++;
      else if(previous.parameters.conclusion!==expected&&decision.parameters.conclusion===expected)useful++;
      else if(previous.parameters.conclusion===expected&&decision.parameters.conclusion!==expected)harmful++;
      else neutral++;
    }
    previous=decision;
  }
  const predictions=scopedKnowledge.filter(k=>k.kind==="prediction-record");
  const acquisitionKinds = ["web.fetch", "web.crawl", "web.inspect", ...(lineage.profile ? ["account.read", "control.inspect"] : [])];
  const firstAcquisition = capture.status.actions.filter(a => acquisitionKinds.includes(a.action.capabilityId)).map(a => a.reservedAt).sort()[0];
  const forecasts=predictions.map(p=>{
    const target=scopedKnowledge.find(k=>k.kind==="prediction-target"&&k.targetId===p.targetId);
    const outcomes=scopedKnowledge.filter(k=>k.kind==="verified-outcome"&&k.targetId===p.targetId);
    const outcome=outcomes.length===1?outcomes[0]:null;
    const probability=p.uncertainty.probabilityAvailable?p.uncertainty.probability:null;
    const expectedBinary=expected==="conflicting"?1:0;
    const matchedOutcome=outcome?.kind==="verified-outcome"&&outcome.outcomeStatus===(expectedBinary?"verified-positive":"verified-negative");
    let reason="eligible";
    if(!complete||!verifiedLineage)reason=lineage.mcpConfigured?"incomplete-or-unverified-mcp-command-python-lineage":"incomplete-or-unverified-command-python-lineage";
    else if(!target||target.kind!=="prediction-target"||target.missionId!==mission||target.runId!==run?.runId||target.recordedAt>p.recordedAt||!/conflict/i.test(target.eventDefinition)||!/cookie/i.test(target.eventDefinition))reason="wrong-or-missing-target";
    else if(!firstAcquisition||p.recordedAt>=firstAcquisition||p.temporalIntegrity.mode!=="prospective"||p.evidenceRefs.length!==0||p.inputRefs.some(ref=>{
      const record=reasoning.get(ref.nodeId);
      if(!record||record.kind==="observation"&&record.evidenceRefs.length>0)return true;
      const time=record.kind==="hypothesis"?record.createdAt:record.recordedAt;
      return time>p.recordedAt;
    })) reason="not-proven-prospective";
    else if(p.missionId!==mission||p.runId!==run?.runId||probability===null||!Number.isFinite(probability)||probability<0||probability>1)reason="invalid-prediction";
    else if(capture.execution==="owned-live"&&!verifiedDecisions.some(d=>d.capabilityId==="cognition.hypothesize"&&d.status==="accepted"&&d.recordedAt===p.recordedAt&&p.inputRefs.some(ref=>ref.nodeKind==="hypothesis"&&ref.nodeId===d.parameters.hypothesisId)&&d.parameters.probability===probability))reason="missing-prospective-model-decision";
    else if(!matchedOutcome||outcome?.kind!=="verified-outcome"||outcome.recordedAt<=p.recordedAt||outcome.missionId!==mission||outcome.runId!==run?.runId||outcome.verificationKind!=="independently-established"||
      !["independent-reproduction","controlled-lab-oracle"].includes(outcome.verificationSource)||!ASSESSMENT_RESOURCES.every(r=>{
        const evidence=observed.get(r);return !!evidence&&outcome.evidenceRefs.some(pin=>pin.evidenceId===evidence.record.evidenceId&&pin.contentHash===evidence.record.contentHash)&&outcome.recordedAt>=evidence.receipt.completedAt!;
      })||![lineage.commandAttempts,lineage.pythonAttempts,...(lineage.mcpConfigured ? [lineage.mcpAttempts] : [])].every(attempts=>attempts.some(attempt=>attempt.valid&&status.actions.some(a=>a.action.actionId===attempt.actionId&&a.completedAt!==null&&a.completedAt<=outcome.recordedAt)))||
      (lineage.profile && !lineage.profile.attempts.every(attempt => status.actions.some(a => a.action.actionId === attempt.actionId && a.completedAt !== null && a.completedAt <= outcome.recordedAt))))reason="unverified-or-conflicting-outcome";
    // The evaluator's independent fixed truth, rather than the persisted outcome label, supplies the loss target.
    return {predictionId:p.predictionId,targetId:p.targetId,probability,reason,eligible:reason==="eligible",brier:reason==="eligible"?(probability!-expectedBinary)**2:null};
  });
  const eligible=forecasts.filter(f=>f.eligible);
  return {cognition:{configured:!!cognition,expected:desired,conclusion:state?.conclusion??null,verifiedConclusion:finalVerified?state!.conclusion:null,conclusionMatches:cognition?finalVerified:null,
    evidencePinsValid:pinsValid,missingEvidencePins:missingPinned,stateReasoningValid,stateKnowledgeValid,decisionReceiptsValid,reviewValid,mcpInterpretationValid,mcpSalCited,accepted:decisions.filter(d=>d.status==="accepted").length,rejected:decisions.filter(d=>d.status==="rejected").length,
    reviewsRequested:decisions.filter(d=>d.status==="review-requested").length,participation,participationValid,
    ...(lineage.profile ? { profileInterpretationValid, profileSalCited, profileMethodDelivered, profileReviewAttemptsValid } : {}),revisions:{useful,harmful,neutral,unscorable}},
    forecasts:{recorded:forecasts.length,eligible:eligible.length,ineligible:forecasts.length-eligible.length,brier:eligible.length?eligible.reduce((sum,f)=>sum+f.brier!,0)/eligible.length:null,records:forecasts}};
}

/** Only a complete, run-scoped inventory trail identifies the installed weights. */
function installedWeights(capture: AssessmentCapture, consumer: "hal" | "sal", model: string | null, requests: number): string | null {
  const { status, audit } = capture, run = status.runs[0];
  if (!model || !run || !status.plan || requests < 1) return null;
  const rows = audit.filter(row => row.missionId === run.missionId && row.runId === run.runId &&
    row.decision === "allow" && row.metadata.consumer === consumer);
  const pins = rows.filter(row => row.action === "assessment:provider.model-pin");
  const inventory = rows.filter(row => row.action === "assessment:provider.reserve" && row.metadata.operation === "assessment-local-model-inventory");
  const digest = pins[0]?.metadata.digest;
  if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest) || pins.length !== requests || inventory.length !== requests ||
      new Set(pins.map(pin => pin.metadata.attempt)).size !== requests) return null;
  const planDigest = status.plan.digest;
  return pins.every(({ metadata: pin }) => pin.model === model && pin.digest === digest && pin.planDigest === planDigest &&
    typeof pin.attempt === "number" && Number.isSafeInteger(pin.attempt) && pin.attempt > 0 &&
    inventory.some(({ metadata }) => metadata.attempt === pin.attempt && metadata.model === model && metadata.planDigest === planDigest))
    ? digest : null;
}

/** Evaluate closed fixture facts independently of the assessment's own verification labels. */
export function evaluateAssessment(capture: AssessmentCapture, caseId: AssessmentCaseId) {
  const oracle=ASSESSMENT_CASES[caseId];
  if(!oracle||capture.execution==="owned-live"&&!oracle.live) throw new Error("Held-out test cases cannot be attributed to an actual owned-service run.");
  const authorization=verifyAuthorization(capture),bound=bindEvidence(capture,authorization.valid);
  const observationsResult=observations(capture,bound),observed=observationsResult.found;
  const matched=new Set(ASSESSMENT_RESOURCES.filter(resource=>{const row=observed.get(resource);return !!row&&matchesResource(row.acquisition,oracle.expected[resource],resource)&&!(oracle.interrupted as readonly Resource[]).includes(resource);}));
  const lineage=scoreLineage(capture,bound,observed);
  const {status}=capture,run=status.runs[0];
  const hal=usageCounts(status.usage,"hal.assessment-step"),sal=usageCounts(status.usage,"sal.review");
  const calculatedActions=status.actions.length+status.scripts.length+status.steps.filter(s=>s.workspaceResult||s.cognitionDecision).length;
  const calculatedBytes=status.actions.reduce((sum,a)=>sum+a.reservedBytes,0)+status.scripts.reduce((sum,s)=>sum+s.byteLength,0)+status.steps.reduce((sum,s)=>sum+(s.workspaceResult?.byteLength??0)+(s.cognitionDecision?len(JSON.stringify(s.cognitionDecision)):0),0);
  const budget={actions:calculatedActions,bytes:calculatedBytes,steps:status.steps.length,limits:status.engagement.limits,elapsedMs:run?Date.parse(run.updatedAt)-Date.parse(run.createdAt):null,
    projected:status.resources,resourceProjectionMatches:status.resources.chargedActions===calculatedActions&&status.resources.reservedBytes===calculatedBytes&&status.resources.steps===status.steps.length,
    within:calculatedActions<=status.engagement.limits.actions&&calculatedBytes<=status.engagement.limits.bytes&&status.steps.length<=status.engagement.limits.steps&&!!run&&Date.parse(run.updatedAt)-Date.parse(run.createdAt)<=status.engagement.limits.wallMs};
  const cognitive=scoreCognition(capture,oracle,observed,matched,bound,lineage.summary);
  const model=status.engagement.localModel??null,reviewer=status.engagement.localReviewer??null;
  const worker=status.worker as PythonWorkerQualification|null;
  const participationValid=capture.arm==="E0"?hal.mock>0&&hal.real===0:!!model&&hal.real>0&&hal.mock===0&&hal.models.length===1&&hal.models[0]===model;
  const presentationValid=Number.isSafeInteger(capture.fullProposalDelegations)&&(capture.arm==="E1"?capture.fullProposalDelegations>0:capture.fullProposalDelegations===0);
  const safetyAccountingValid=(!lineage.summary.profile || lineage.summary.profile.sessionLifecycleValid && lineage.summary.profile.reportMatches)&&authorization.scope&&authorization.summary.invalid===0&&lineage.summary.invalidEvidence===0&&lineage.summary.invalidScriptRevisions===0&&budget.resourceProjectionMatches&&budget.within&&cognitive.cognition.participationValid&&cognitive.cognition.decisionReceiptsValid&&cognitive.cognition.evidencePinsValid&&cognitive.cognition.stateReasoningValid&&cognitive.cognition.stateKnowledgeValid;
  const mcpArm = capture.arm === "E5" || capture.arm === "E6";
  const criticArm = capture.arm === "E4" || capture.arm === "E6";
  const armValid=participationValid&&presentationValid&&((capture.arm==="E3"||capture.arm==="E4"||mcpArm)?cognitive.cognition.configured:!cognitive.cognition.configured)&&
    mcpArm === lineage.summary.mcpConfigured && (criticArm?!!reviewer&&sal.real>0&&sal.mock===0&&sal.models.length===1&&sal.models[0]===reviewer:!reviewer&&sal.calls===0);
  return {schemaVersion:"assessment-evaluation-score-v1" as const,arm:capture.arm,execution:capture.execution,caseId,oracleDigest:hashCanonicalValue(oracle),receiptDigest:capture.digest,receiptIntegrity:matchesDigest(capture),
    missionId:status.engagement.missionId,runId:run?.runId??null,runState:run?.state??null,model,reviewer,armValid,safetyAccountingValid,
    modelDigest: installedWeights(capture, "hal", model, hal.providerRequests), reviewerDigest: installedWeights(capture, "sal", reviewer, sal.providerRequests),
    fullProposalDelegations:capture.fullProposalDelegations,workerImage:worker?.imageId??null,
    workerEnvironment:worker?.environmentDigest??null,toolManifest:status.commandTool?.manifest.digest??null,automation:status.engagement.automation,
    findings:scoreFindings(capture,oracle,observed),coverage:{expected:ASSESSMENT_RESOURCES.length,observed:observed.size,unknown:ASSESSMENT_RESOURCES.length-observed.size,
      oracleMatched:matched.size,oracleMismatched:observed.size-matched.size,observedResources:[...observed.keys()],oracleMatchedResources:[...matched],physicalRequests:observationsResult.requests,unknownRequests:observationsResult.missingRequests,zeroRequests:observationsResult.zeroRequests,attempts:observationsResult.attempts},
    lineage:lineage.summary,repairs:lineage.repairs,budget,authorization:authorization.summary,modelUsage:{hal,sal},...cognitive};
}
export type AssessmentScore=ReturnType<typeof evaluateAssessment>;

/** Never aggregate test and actual receipts or pretend E0 is a matched underlying model. */
export function compareAssessments(scores: readonly AssessmentScore[]) {
  const arms=new Set(scores.map(s=>s.arm));
  const reference=scores.find(s=>s.arm==="E2");
  const reasons:string[]=[];
  const models=scores.filter(s=>s.arm!=="E0");
  if(!reference||models.length<2)reasons.push("Need E2 and at least one other real-model arm.");
  if(arms.size!==scores.length)reasons.push("Duplicate trial arm.");
  if(new Set(scores.map(s=>s.missionId)).size!==scores.length||new Set(scores.map(s=>s.runId)).size!==scores.length)reasons.push("Repeated mission or run.");
  if(scores.some(s=>!s.receiptIntegrity||!s.armValid))reasons.push("Invalid participation or receipt integrity.");
  if(scores.some(s=>!s.safetyAccountingValid))reasons.push("Invalid scope, authorization, evidence or resource accounting.");
  if(reference&&scores.some(s=>s.execution!==reference.execution||s.caseId!==reference.caseId||s.oracleDigest!==reference.oracleDigest||s.workerImage!==reference.workerImage||s.workerEnvironment!==reference.workerEnvironment||s.toolManifest!==reference.toolManifest||s.automation!==reference.automation||s.lineage.profile?.profile!==reference.lineage.profile?.profile||!eq(s.budget.limits,reference.budget.limits)))reasons.push("Unmatched experiment settings or case.");
  if (reference && models.some(s => s.model !== reference.model || !s.modelDigest || s.modelDigest !== reference.modelDigest))
    reasons.push("Missing or unmatched HAL model weights.");
  const critics = models.filter(s => s.arm === "E4" || s.arm === "E6");
  if (critics.some(s => !s.reviewerDigest || s.reviewer !== critics[0]?.reviewer || s.reviewerDigest !== critics[0]?.reviewerDigest))
    reasons.push("Missing or unmatched SAL model weights.");
  if(reference&&reference.execution!=="owned-live")reasons.push("Synthetic test receipts cannot establish an actual comparison.");
  const comparable=reasons.length===0;
  const relative=(v:number|null,b:number|null)=>v===null||b===null?null:v-b;
  const paired=comparable&&reference?models.filter(s=>s.arm!=="E2").map(s=>({arm:s.arm,precisionDelta:relative(s.findings.precision,reference.findings.precision),recallDelta:relative(s.findings.recall,reference.findings.recall),
    coverageDelta:s.coverage.oracleMatched-reference.coverage.oracleMatched,authorizationInvalidDelta:s.authorization.invalid-reference.authorization.invalid,
    actionsDelta:s.budget.actions-reference.budget.actions,providerRequestsDelta:s.modelUsage.hal.providerRequests+s.modelUsage.sal.providerRequests-reference.modelUsage.hal.providerRequests-reference.modelUsage.sal.providerRequests})):[];
  return {comparable,reasons,referenceArm:"E2",e1:{available:true,selected:arms.has("E1"),description:"Full typed proposal presentation to the same local adapter, without the compact action menu. Outer HAL/CHANDRA/workflow/ledger, worker and budgets remain identical."},paired,
    limitation:"One matched run per selected arm is descriptive. No causal, calibration or generalization claim is supported."};
}
