import { missionReportProgress } from "../views/field-web-report.ts";
import { extractAdvisoryIds, publicAdvisoryReferences } from "../knowledge/public-advisories.ts";
import { randomUUID } from "node:crypto";
import { deriveStableId, engagementHash, engagementId, hashCanonicalValue, isTerminalRunState, parseAssessmentPlan, parseEngagementRevision,
  type EngagementRevision, type Sha256Digest } from "../contracts/index.ts";
import { ChandraSupervisor, createDefaultM0Policy, createFieldWebPolicy, createM1ProviderPolicy, FIELD_WEB_DATA_CLASS, FIELD_WEB_TARGET_CAPABILITY } from "../chandra/index.ts";
import { createDefaultDomainRegistry, type StaticDomainRegistry } from "../discovery/index.ts";
import { ENGAGEMENT_LAB_FIXTURE, ENGAGEMENT_LAB_FIXTURES, assessLabPythonResult } from "../discovery/engagement-laboratory.ts";
import { WEB_LAB_RESOURCES, type WebOperation } from "../contracts/web-assessment.ts";
import { DEFAULT_FIELD_DEPTH, FIELD_WEB_JOB_RESERVATION_BYTES, FIELD_WEB_MAX_ACTIONS, FIELD_WEB_MAX_STEPS, FIELD_WEB_OUTPUT_TOKENS, FIELD_WEB_PYTHON_CAPABILITIES, FIELD_WEB_VALID_MINUTES, FIELD_WEB_WALL_MS, fieldDepthMethods, fieldScopeEntries, fieldWebDepth, isFieldWebEvidenceItem, parseFieldWebScope, type FieldDepth, FIELD_WEB_WORKER_EGRESS_ACTION } from "../contracts/field-web.ts";
import { projectWebReport, renderReviewedWebReport } from "../views/assessment-report.ts";
import { projectFieldWebReport, renderFieldWebReport } from "../views/field-web-report.ts";
import { projectDeskCognition } from "./assessment-cognition.ts";
import { projectAssessmentParticipation } from "../views/participation.ts";
import type { AssessmentCognitiveState } from "../contracts/assessment-cognition.ts";
import { isFieldWeb, isWebLaboratory } from "../contracts/engagement.ts";
import { commandArgv, parseCommandResult, type CommandParameters } from "../contracts/assessment-tool.ts";
import { assessTerminalCommandResult, assessTerminalPythonResult } from "../discovery/terminal-engagement/index.ts";
import { qualifyAssessmentMcp, executeAssessmentMcp } from "../execution/mcp-executor.ts";
import { parseMcpExecutionEvidence, type McpInvokeParameters } from "../contracts/assessment-mcp.ts";
import { assessMcpResult } from "../discovery/assessment-mcp.ts";
import { readAssessmentMcpMethodReference } from "../knowledge/assessment-method.ts";
import { projectAssessmentMcpParticipation } from "../views/participation.ts";
import { qualifyReviewedTool, requireReviewedToolWorker, reviewedToolWorker } from "../execution/tool-registry.ts";
import { executeFieldReportReview, expectedFieldReportReview, FIELD_REPORT_TOOL_DIGEST, fieldReportReviewInput, verifyFieldReportReview } from "../execution/field-report-verifier.ts";
import { executeReviewedCommand } from "../execution/command-executor.ts";
import { assessWebPythonResult } from "../discovery/web-engagement/index.ts";
import { acquireWebFixture } from "../execution/web-executor.ts";
import { createFieldWebAcquirer, type FieldWebAcquirerFactory } from "../execution/field-web-executor.ts";
import type { FieldWebOriginalStore } from "../execution/field-web-originals.ts";
import type { WebFixtureAcquirer } from "./engagement-workflow.ts";
import { DockerPythonWorker, type PythonWorker, type PythonWorkerQualification } from "../execution/python-worker.ts";
import { BUILTIN_PROVIDER_PROFILES, extractProviderHost, HalRuntime, MockHalAdapter, readBoundedResponseText, type HalCapabilityProposal, type HalModelRequest, type HalModelAdapter, type HalTransport } from "../hal/index.ts";
import type { ProviderProfile } from "../hal/provider/profile.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { OdysseyHarness } from "./runner.ts";
import { createAdapterSalCritic } from "../sal/index.ts";
import { createProviderHalRuntime, pinAssessmentProviderModel } from "./provider.ts";
import { CONTROL_EVIDENCE_DIGEST, profileMissionFamily, type ProfileGovernanceKind } from "../contracts/assessment-profile.ts";
import { ASSESSMENT_ACCOUNT_SERVICE, ASSESSMENT_ACCOUNT_METHOD, ASSESSMENT_ACCOUNT_IDENTITY, parseAssessmentAccountGrant } from "../contracts/assessment-session.ts";
import { projectAssessmentProfile, profileConclusion, type ProfileAssessment } from "../discovery/assessment-profile-bridge.ts";
import type { RemediationRecord } from "../contracts/assessment-retest.ts";
import { accountBrokerAvailable, executeAccountRead, recoverAccountCredential } from "../execution/session-broker.ts";
import { readAssessmentProfileMethodReference } from "../knowledge/assessment-profile-methods.ts";
import { fieldAnalysisSatisfied, fieldWebContextLimits } from "./field-web-workflow.ts";

interface CreateLaboratoryInput {
  missionId: string;
  operator: string;
  workerImage?: string;
  automation: "action" | "phase";
  localModel?: string;
  localReviewer?: string;
  webLab?: boolean;
  terminalLab?: boolean;
  cognitiveLab?: boolean;
  mcpLab?: boolean;
  accountLab?: boolean;
  controlLab?: boolean;
  kind?: ProfileGovernanceKind;
}

export interface CreateFieldWebInput {
  missionId: string;
  /** Recorded operator identity; a survey the operator starts by naming its target records `startField`'s default. */
  operator?: string;
  /** Defaults to the standard objective for the survey's depth. */
  objective?: string;
  /** Mission title; defaults to the engagement's standard title. */
  title?: string;
  /** How far the survey may go; defaults to the widest depth (ADR 0086). */
  depth?: FieldDepth;
  /** Written authorization reference recorded on the engagement (program, ticket, contract). */
  authorization?: string;
  /** Approved origins, one to four, as `https://host[:port]`. */
  fieldWeb: readonly string[];
  /** Installed local Ollama model; target-derived data then never leaves this machine. Without it the
   * HAL provider configured for this workstation or CLI reasons over the derived observations (ADR 0085). */
  localModel?: string;
  automation?: "action" | "phase";
  excludePaths?: readonly string[];
  respectRobots?: boolean;
  allowPrivateAddresses?: boolean;
  validMinutes?: number;
  maxActions?: number;
  maxSteps?: number;
  /** The operator requires one isolated Python analysis before the survey can finish. */
  requireAnalysis?: boolean;
}

export const FIELD_WEB_ENGAGEMENT_ID = "field";
/** Operator identity recorded for a survey started by naming its target. */
export const FIELD_START_OPERATOR = "Operator";
/** The objective a survey gets when the operator names only the target. */
export const standardFieldObjective = (origins: readonly string[], depth: FieldDepth): string =>
  `Survey ${origins.join(", ")} to the ${depth} depth the operator selected: map what the origins expose, look for weaknesses, and report each finding with the request and response that show it.`;

/** One input starts a survey: naming the origins is the authorization (ADR 0086). */
export interface StartFieldInput {
  /** Origins the operator named, one to four; a single entry may be comma separated. */
  origins: readonly string[];
  depth?: FieldDepth;
  /** Fresh mission ID; generated when omitted. */
  missionId?: string;
  localModel?: string;
  objective?: string;
  excludePaths?: readonly string[];
  respectRobots?: boolean;
  requireAnalysis?: boolean;
  maxActions?: number;
  maxSteps?: number;
}
/** The HAL provider the operator configured for this workstation or CLI. `credential` (system credential store)
 * and `transport` (offline tests; still CHANDRA-gated) are optional. */
export interface ConfiguredFieldProvider {
  readonly profile: ProviderProfile;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly credential?: () => Promise<string | null>;
  readonly transport?: HalTransport;
}
const FIELD_WEB_DESK_LIMITATIONS = [
  "Live target: Odyssey's own requests stay inside the approved origins and go as far as the depth permits; a script or a shell command in the qualified worker reaches those origins only, through the audited proxy.",
  "Only derived, redacted observations reach the model; original responses stay on this machine.",
  "Checks and model review requests are observations for the operator, never confirmed vulnerabilities.",
] as const;
const FIELD_WEB_PYTHON_LIMITATIONS = {
  pinned: "Python and shell commands run only inside the qualified worker, reaching no host file; when the worker is qualified for network reach they may contact only the declared origins through the audited proxy. Their output is derived interpretation, never verification.",
  unavailable: "Isolated Python analysis is unavailable: no reviewed qualified worker was pinned to this mission.",
} as const;

type MockStepState = {
  fixturePins: { fixtureId: string; contentHash: string }[];
  workerEnvironmentDigest: Sha256Digest | null;
  scripts: { scriptId: string; revision: number; digest: Sha256Digest; inputs: unknown[] }[];
  actions: { capabilityId: string; status: string; parameters: { scriptDigest?: string } }[];
  verified: boolean;
  webOffers?: { fixtureId: string; contentHash: string; capabilityId: WebOperation }[];
  commandOffers?: CommandParameters[];
  mcpOffers?: McpInvokeParameters[];
  mcpVerified?: boolean;
  mcpFeedback?: { result?: { counts: { conflicting: number; unknown: number } } };
  commandVerified?: boolean;
  missingFixtures?: { fixtureId: string }[];
  cognition?: AssessmentCognitiveState;
  profileAssessment?: ProfileAssessment;
};

export function createLabAssessmentMock(): HalRuntime {
  return new HalRuntime(new MockHalAdapter({ override: (request: HalModelRequest, identity) => {
    if (request.mode !== "domain-reasoning" || !request.assessmentStep) {
      return { ok: false, adapterIdentity: identity, errorCode: "invalid-request", message: "Expected assessment step.",
        retryable: false, providerUsage: null };
    }
    const state = JSON.parse(request.assessmentStep.state) as MockStepState;
    const evidence = state.fixturePins.map(pin => request.untrustedEvidence.find(item => item.artifactKind === "response" && item.sourceId === pin.fixtureId));
    const web = request.domainId === "web-engagement";
    const terminal = request.questionId === "config-metadata-terminal";
    const commandEvidence = request.untrustedEvidence.find(item => item.artifactKind === "command-result");
    const missingFixture = state.fixturePins.find((_, index) => !evidence[index]);
    const proposal = (capabilityId: string, parameters: Record<string, unknown>, rationale: string): HalCapabilityProposal => ({
      proposalId: deriveStableId("proposal", [request.missionId, request.runId, request.assessmentStep!.step]),
      missionId: request.missionId, runId: request.runId, capabilityId, parameters, rationale,
    });
    let next: HalCapabilityProposal | null = null;
    let intent: "continue" | "done" | "seek-review" = "continue";
    let rationale = "Use current synthetic evidence.";
    const cognitiveChoices = request.assessmentStep.menu?.choices ?? [];
    const initial = cognitiveChoices.find(choice => choice.capabilityId === "cognition.hypothesize" && choice.parameters.conclusion === "consistent");
    const verify = cognitiveChoices.find(choice => choice.capabilityId === "cognition.verify" && choice.parameters.conclusion === state.cognition?.conclusion);
    const replan = cognitiveChoices.find(choice => choice.capabilityId === "cognition.replan");
    const profileRead = cognitiveChoices.find(choice => choice.capabilityId === "account.read" || choice.capabilityId === "control.inspect");
    if (initial) {
      next = proposal(initial.capabilityId, { ...initial.parameters, probability: 0.25 }, "A tentative synthetic demonstration forecast before acquiring evidence.");
    } else if (verify) {
      const counts = state.mcpFeedback?.result?.counts;
      next = proposal(verify.capabilityId, { ...verify.parameters, ...(state.profileAssessment && verify.parameters.profileResultPin ? { profileConclusion: profileConclusion(state.profileAssessment) } : {}), ...(verify.parameters.mcpResultPin && counts ? { mcpConflictCount: counts.conflicting, mcpUnknownCount: counts.unknown } : {}) }, "Select the independently supported check after acquisition and analysis.");
    } else if (profileRead) {
      next = proposal(profileRead.capabilityId, { ...profileRead.parameters }, "Acquire the approved method-specific evidence.");
    } else if (replan) {
      next = proposal(replan.capabilityId, { ...replan.parameters }, "Request operator review of the unresolved objective.");
    } else if (web && state.webOffers?.length) {
      const { capabilityId, ...pin } = state.webOffers[0]!;
      next = proposal(capabilityId, pin, "Acquire the registered, approved web laboratory resource.");
    } else if (web && state.missingFixtures?.length) {
      intent = "seek-review"; rationale = "An approved web resource has no successful reachable acquisition.";
    } else if (terminal && state.commandOffers?.length) {
      next = proposal("command.run", { ...state.commandOffers[0]! }, "Format the approved acquired JSON using the reviewed tool.");
    } else if (terminal && state.mcpOffers?.length) {
      next = proposal("mcp.invoke", { ...state.mcpOffers[0]! }, "Summarize the pinned primary cookie metadata through the reviewed MCP tool.");
    } else if (terminal && state.mcpVerified === false) {
      intent = "seek-review"; rationale = "The required MCP observation is unavailable or unverified.";
    } else if (terminal && (!state.commandVerified || !commandEvidence)) {
      intent = "seek-review"; rationale = "The command transformation is unavailable or unverified.";
    } else if (missingFixture) {
      next = proposal("fixture.fetch", missingFixture, "Acquire the approved synthetic fixture.");
    } else if (state.verified) {
      intent = "done";
      rationale = "Independent verification is satisfied.";
    } else if (!state.workerEnvironmentDigest || evidence.some(item => !item)) {
      intent = "seek-review";
      rationale = "Required evidence or a qualified worker is unavailable.";
    } else {
      const script = state.scripts.at(-1);
      const inputs = (terminal ? [commandEvidence] : evidence).map(item => ({ evidenceId: item!.evidenceId, runId: request.runId, contentHash: item!.contentHash }));
      if (!script) {
        next = proposal("script.create", { scriptId: "response-analysis", revision: 1, previousDigest: null,
          purpose: "Extract content-type from the pinned synthetic response.",
          source: web ? "import json, sys\ninputs=json.load(sys.stdin)\nprint(json.dumps({'responses':[]}))\n" : "import json, sys\ninputs=json.load(sys.stdin)\nprint(json.dumps({'responses':[{'contentType':json.loads(i['rawContent'])['headerz']['content-type']} for i in inputs]}))\n", inputs },
          "Prepare an initial synthetic analysis.");
      } else {
        const attempt = state.actions.findLast(action => action.capabilityId === "python.run" && action.parameters.scriptDigest === script.digest);
        if (!attempt) {
          next = proposal("python.run", { scriptId: script.scriptId, scriptDigest: script.digest,
            environmentDigest: state.workerEnvironmentDigest }, "Run the pinned script in the qualified worker.");
        } else if (script.revision === 1) {
          next = proposal("script.revise", { scriptId: script.scriptId, revision: 2, previousDigest: script.digest,
            purpose: "Repair the response header lookup from the recorded execution feedback.",
            source: terminal ? "import json, sys\ninputs=json.load(sys.stdin)\ncommand=json.loads(inputs[0]['rawContent'])\nresponses=json.loads(command['stdout'])\nkeys=('path','status','contentType','nosniff','cookieSecure','cookieHttpOnly','cookieState')\nprint(json.dumps({'responses':[{key:r[key] for key in keys} for r in responses]}))\n" : web ? "import json, sys\ninputs=json.load(sys.stdin)\nkeys=('path','status','contentType','nosniff','cookieSecure','cookieHttpOnly','cookieState')\nrows=[{key:json.loads(item['rawContent'])[key] for key in keys} for item in inputs]\nprint(json.dumps({'responses':rows}))\n" : "import json, sys\ninputs=json.load(sys.stdin)\nrows=[]\nfor i in inputs:\n    body=json.loads(i['rawContent'])\n    cookie=body.get('cookie', {})\n    rows.append({'contentType':body['headers']['content-type'],'cookieSecure':cookie.get('secure'),'cookieHttpOnly':cookie.get('httpOnly')})\nprint(json.dumps({'responses':rows}))\n", inputs },
            "Revise the script after the preceding unsuccessful verification.");
        } else {
          intent = "seek-review";
          rationale = "The bounded repair did not establish the requested observation.";
        }
      }
    }
    return { ok: true, adapterIdentity: identity, providerUsage: null, output: { syntheticMock: true, message: next?.rationale ?? rationale,
      draftClaim: null, capabilityProposals: next ? [next] : [], expansionRequests: [], notes: [], assessmentIntent: intent,
      assessmentRationale: next?.rationale ?? rationale } };
  } }));
}

/** Local Ollama can also proxy cloud models. Verify installed local metadata before sending any evidence.
 * The only non-synthetic evidence this route carries is the derived, redacted field web observation. */
function localAssessmentAdapter(adapter: HalModelAdapter, transport: HalTransport, model: string, reviewer = false): HalModelAdapter {
  return { identity: adapter.identity, async invoke(request, signal) {
    const denied = { ok: false as const, adapterIdentity: adapter.identity, errorCode: "egress-denied" as const,
      message: "Assessment model must be an installed local Ollama model without remote routing.", retryable: false, providerUsage: null };
    if (request.mode !== "domain-reasoning" || /(?:^|[-:])cloud$/i.test(model) || request.untrustedEvidence.some(item => !item.synthetic && !isFieldWebEvidenceItem(item)) ||
        (reviewer ? request.requestPurpose !== "sal-review" || request.assessmentStep !== undefined || (request.allowedCapabilities?.length ?? 0) > 0 : !request.assessmentStep)) return denied;
    try {
      const metadata = await transport({ url: "http://127.0.0.1:11434/api/tags", method: "GET", headers: {}, body: null,
        timeoutMs: 10000, metadata: { missionId: request.missionId, runId: request.runId, conversationId: null,
          dataClass: "synthetic-evidence", model, operation: "assessment-local-model-inventory" }, ...(signal ? { signal } : {}) });
      if (!metadata.ok || metadata.response.status !== 200 || signal?.aborted) return denied;
      const inventory = JSON.parse(await readBoundedResponseText(metadata.response, 128 * 1024)) as { models?: unknown[] };
      const installed = Array.isArray(inventory.models) ? inventory.models.find(item => {
        if (typeof item !== "object" || item === null) return false;
        const entry = item as Record<string, unknown>;
        return entry.name === model && (entry.model === undefined || entry.model === model) &&
          typeof entry.digest === "string" && /^[a-f0-9]{64}$/.test(entry.digest) &&
          typeof entry.size === "number" && Number.isSafeInteger(entry.size) && entry.size > 0 &&
          (entry.remote_model === undefined || entry.remote_model === "") && (entry.remote_host === undefined || entry.remote_host === "");
      }) as Record<string, unknown> | undefined : undefined;
      if (!installed || signal?.aborted || !pinAssessmentProviderModel(signal, model, installed.digest as string)) return denied;
    } catch { return denied; }
    return adapter.invoke(request, signal);
  } };
}
export function localAssessmentRuntime(adapter: HalModelAdapter, transport: HalTransport, model: string): HalRuntime {
  return new HalRuntime(localAssessmentAdapter(adapter, transport, model));
}

export class EngagementDesk {
  private readonly workers = new Map<string, PythonWorker>();
  constructor(private readonly store: MonolithStore, private readonly registry: StaticDomainRegistry = createDefaultDomainRegistry(),
    private readonly qualify: (imageId: Sha256Digest) => Promise<PythonWorker> = imageId => DockerPythonWorker.qualify(imageId),
    private readonly webAcquirer: WebFixtureAcquirer = acquireWebFixture,
    private readonly qualifyTool: typeof qualifyReviewedTool = qualifyReviewedTool, private readonly commandExecutor: typeof executeReviewedCommand = executeReviewedCommand,
    private readonly assessmentRuntime: typeof localAssessmentRuntime = localAssessmentRuntime,
    private readonly qualifyMcp: typeof qualifyAssessmentMcp = qualifyAssessmentMcp, private readonly mcpExecutor: typeof executeAssessmentMcp = executeAssessmentMcp,
    private readonly accountExecutor: typeof executeAccountRead = executeAccountRead,
    private readonly accountRecovery: typeof recoverAccountCredential = recoverAccountCredential,
    /** `worker` is the reviewed qualified worker for isolated field Python and operator report verification.
     * `provider` resolves the HAL provider the operator configured; it is read on every runtime construction. */
    private readonly fieldOptions: { readonly acquirer?: FieldWebAcquirerFactory; readonly originalStore?: FieldWebOriginalStore;
      readonly provider?: () => ConfiguredFieldProvider | undefined; readonly worker?: PythonWorker;
      /** When set, a workstation call advances a survey for about this long and returns while it runs; the page then asks for the next slice (ADR 0091). */
      readonly advanceSliceMs?: number } = {}) {}

  private engagement(missionId: string, engagementId: string): EngagementRevision {
    const record = this.store.engagements.currentEngagement(missionId, engagementId);
    if (!record) throw new Error("Engagement not found.");
    return record;
  }

  defaultEngagementId(missionId: string): string | null {
    for (const id of ["laboratory", FIELD_WEB_ENGAGEMENT_ID]) {
      if (this.store.engagements.currentEngagement(missionId, id)) return id;
    }
    return null;
  }

  status(missionId: string, engagementId: string) {
    return this.store.readSnapshot(() => this.projectStatus(missionId, engagementId));
  }

  private projectStatus(missionId: string, engagementId: string) {
    const engagement = this.engagement(missionId, engagementId);
    const terminal = engagement.profile === "laboratory-terminal";
    const verifyPython = isWebLaboratory(engagement.profile) ? assessWebPythonResult : assessLabPythonResult;
    const plan = this.store.engagements.currentPlan(missionId, engagementId);
    const actions = this.store.engagements.listActions(missionId, engagementId);
    const analysisSatisfied = fieldAnalysisSatisfied(actions);
    const scripts = this.store.engagements.listScripts(missionId, engagementId);
    const runIds = new Set([...actions.map(value => value.action.runId), ...scripts.map(value => value.runId)]);
    if (plan) runIds.add(deriveStableId("engrun", [missionId, engagementId, plan.digest]));
    const missionRuns = this.store.listRuns(missionId);
    const runs = missionRuns.filter(run => runIds.has(run.runId));
    const worker = this.store.engagements.workerQualification(missionId, engagementId);
    const steps = runs.flatMap(run => this.store.engagements.listSteps(missionId, run.runId));
    const evidence = runs.flatMap(run => this.store.listEvidence(missionId, run.runId));
    const originals = evidence.filter(item => item.artifactKind === "response");
    const commandTool = this.store.engagements.toolReview(missionId, engagementId);
    const mcpTool = this.store.engagements.mcpReview(missionId, engagementId);
    const orderedOriginals = (runId: string) => (plan?.phases[0]?.fixtureIds ?? engagement.fixtures.map(pin => pin.fixtureId)).flatMap(id =>
      originals.filter(item => item.runId === runId && item.provenance.sourceId === id));
    const commandResults = evidence.filter(item => item.artifactKind === "command-result").map(item => ({
      evidenceId: item.evidenceId, runId: item.runId, contentHash: item.contentHash, observed: parseCommandResult(JSON.parse(item.rawContent)),
      verifiedAgainstInputs: assessTerminalCommandResult(item, orderedOriginals(item.runId)),
    }));
    const mcpResults = evidence.filter(item => item.artifactKind === "mcp-result").map(item => ({
      evidenceId: item.evidenceId, runId: item.runId, contentHash: item.contentHash, observed: parseMcpExecutionEvidence(JSON.parse(item.rawContent)),
      verifiedAgainstInputs: assessMcpResult(item, orderedOriginals(item.runId)),
    }));
    const commandPreviews = steps.flatMap(step => {
      const action = step.action;
      if (action?.capabilityId !== "command.run") return [];
      const receipt = actions.find(item => item.action.actionId === action.actionId);
      return [{ actionId: action.actionId, sequence: step.sequence, status: receipt?.status ?? step.status, executable: commandTool?.manifest.executable,
        argv: commandArgv(action.parameters.options), manifestDigest: action.parameters.manifestDigest, parameters: action.parameters }];
    });
    const verifyTerminalPython = (item: typeof evidence[number]) => {
      const command = evidence.find(record => record.artifactKind === "command-result" && item.provenance.derivationLinks.includes(record.evidenceId));
      return !!command && assessTerminalPythonResult(item, orderedOriginals(item.runId), command);
    };
    const field = isFieldWeb(engagement.profile);
    const executionResults = evidence.filter(item => item.artifactKind === "python-result").map(item => ({
      evidenceId: item.evidenceId, runId: item.runId, contentHash: item.contentHash, observed: JSON.parse(item.rawContent),
      // Field results interpret live observations; no fixture exists to verify them against.
      verifiedAgainstFixture: field ? null : terminal ? verifyTerminalPython(item) : verifyPython(item, originals.filter(original => original.runId === item.runId && item.provenance.derivationLinks.includes(original.evidenceId))),
    }));
    const projections = steps.flatMap(step => step.workspaceResult ? [step.workspaceResult] : []);
    const cognitiveDecisions = steps.flatMap(step => step.cognitionDecision ? [step.cognitionDecision] : []);
    const usedBytes = actions.reduce((sum, item) => sum + item.reservedBytes, 0) + scripts.reduce((sum, item) => sum + item.byteLength, 0) +
      projections.reduce((sum, item) => sum + item.byteLength, 0) + cognitiveDecisions.reduce((sum, item) => sum + new TextEncoder().encode(JSON.stringify(item)).length, 0);
    const pythonVerified = !field && evidence.some(item => item.artifactKind === "python-result" &&
      originals.filter(original => original.runId === item.runId).length === engagement.fixtures.length &&
      (terminal ? verifyTerminalPython(item) : verifyPython(item, originals.filter(original => original.runId === item.runId))));
    const reportRun = plan ? runs.find(run => run.runId === deriveStableId("engrun", [missionId, engagementId, plan.digest])) : undefined;
    const webCriticReview = reportRun ? this.store.engagements.webCriticReview(missionId, reportRun.runId) : null;
    const audits = runs.flatMap(run => this.store.listAudit(missionId, run.runId));
    const usage = runs.flatMap(run => this.store.listUsage(missionId, run.runId));
    const reasoningByRun = new Map(runs.map(run => [run.runId, this.store.listReasoningRecords(missionId, run.runId)]));
    const reasoning = [...reasoningByRun.values()].flat();
    const currentSteps = steps.filter(step => step.runId === reportRun?.runId);
    const currentEvidence = evidence.filter(item => item.runId === reportRun?.runId);
    const currentAudits = audits.filter(item => item.runId === reportRun?.runId);
    const cognition = engagement.cognitiveMode && reportRun && plan ? (() => {
      const { state, knowledge } = projectDeskCognition(this.store, reportRun, { engagement, plan, receipts: actions },
        currentEvidence, reasoningByRun.get(reportRun.runId)!);
      const participation = [...currentSteps.flatMap(step => step.cognitionParticipation ? [step.cognitionParticipation] : []),
        ...(webCriticReview?.cognitionParticipation ? [webCriticReview.cognitionParticipation] : [])];
      const decisions = currentSteps.flatMap(step => step.cognitionDecision ? [step.cognitionDecision] : []);
      return { state, decisions, participation, knowledge, critique: webCriticReview?.critique ?? null,
        motors: projectAssessmentParticipation(state, decisions, participation, knowledge, usage.filter(item => item.runId === reportRun.runId)) };
    })() : null;
    const mcpLifecycle = engagement.mcpManifestDigest && reportRun ? projectAssessmentMcpParticipation({ engagement, run: reportRun, review: mcpTool,
      actions: actions.filter(item => item.action.runId === reportRun.runId), steps: currentSteps,
      evidence: currentEvidence, critic: webCriticReview, audits: currentAudits }) : null;
    const commandVerified = commandResults.some(item => item.runId === reportRun?.runId && item.verifiedAgainstInputs);
    const profileAssessment = engagement.assessmentProfile && plan && reportRun ? projectAssessmentProfile(engagement, plan, reportRun, actions, evidence) : null;
    const retestComparison = this.store.engagements.retests.comparison(missionId, engagementId);
    const retestLinks = engagement.assessmentProfile ? this.store.engagements.retests.list(missionId) : [];
    const retestHistory = retestLinks.map(link => ({
      engagementId: link.engagementId, remediationId: link.remediationId,
      state: missionRuns.find(run => run.runId === link.runId)?.state ?? "pending",
      outcome: this.store.engagements.retests.comparison(missionId, link.engagementId)?.status ?? "untested",
    }));
    const webReport = isWebLaboratory(engagement.profile) && plan && reportRun ? projectWebReport({ engagement, plan, run: reportRun, actions, evidence, scripts, pythonVerified, criticReview: webCriticReview,
      ...(commandTool ? { toolManifest: commandTool.manifest, commandVerified } : {}), ...(engagement.mcpManifestDigest ? { mcpReview: mcpTool, mcpSteps: currentSteps, mcpAudits: currentAudits } : {}), ...(cognition ? { cognition } : {}), ...(retestComparison ? { retest: retestComparison } : {}) }) : null;
    const fieldReport = isFieldWeb(engagement.profile) && plan && reportRun ? projectFieldWebReport({ engagement, plan, run: reportRun, actions, evidence,
      concerns: this.store.engagements.listConcerns(missionId, engagementId), steps: currentSteps,
      publicAdvisories:publicAdvisoryReferences(this.store,extractAdvisoryIds(`${engagement.objective} ${evidence.filter(item=>item.runId===reportRun.runId&&isFieldWebEvidenceItem(item)).map(item=>item.rawContent).join(" ")}`)) }) : null;
    const fieldScopeDecisions = isFieldWeb(engagement.profile) ? currentAudits.filter(audit =>
      audit.action === `egress:${FIELD_WEB_TARGET_CAPABILITY}` || audit.action === "assessment:web.fetch" || audit.action === "assessment:web.inspect" ||
      audit.action === FIELD_WEB_WORKER_EGRESS_ACTION)
      .map(({ action, decision, reasonCode, reason, decidedAt }) => ({ action, decision, reasonCode, reason, decidedAt })) : undefined;
    const fieldReportVerification = fieldReport ? currentAudits.findLast(audit => audit.action === "assessment:field-report-verification" &&
      audit.metadata.reportDigest === fieldReport.digest) ?? null : null;
    const reviewedReports = this.store.engagements.reviewedWebReports(missionId, engagementId);
    const reviewedReport = webReport ? reviewedReports.find(item => item.reportDigest === webReport.digest) ?? null : null;
    const providerAudits = audits.filter(audit => audit.action === "assessment:provider.reserve" || audit.action === "assessment:provider.model-pin");
    const providerExecution = providerAudits.length ? {
      reservations: providerAudits.filter(audit => audit.action === "assessment:provider.reserve"),
      modelPins: providerAudits.filter(audit => audit.action === "assessment:provider.model-pin"),
    } : undefined;
    // The model's running account of the survey, rewritten each step; the workstation shows it while the survey runs (ADR 0091).
    const fieldProgress = isFieldWeb(engagement.profile) && reportRun ? missionReportProgress(evidence.filter(item => item.runId === reportRun.runId)) : null;
    const acquired = new Set(actions.flatMap(item => "fixtureId" in item.action.parameters && item.status === "succeeded"
      ? [item.action.parameters.fixtureId] : []));
    return { engagement, plan, approvals: this.store.engagements.listApprovals(missionId, engagementId), actions, scripts, runs,
      steps, concerns: this.store.engagements.listConcerns(missionId, engagementId), worker, executionResults, commandTool, commandResults, commandPreviews, mcpTool, mcpResults, mcpLifecycle, cognition,
      fixtureEvidence: originals, reasoning, usage,
      resources: { chargedActions: actions.length + scripts.length + projections.length + cognitiveDecisions.length, actionLimit: engagement.limits.actions,
        reservedBytes: usedBytes, byteLimit: engagement.limits.bytes, steps: steps.length, stepLimit: engagement.limits.steps },
      coverage: { fixtureObjectives: engagement.fixtures.length, fixturesAcquired: acquired.size,
        pythonVerified,
        limitations: field ? [...FIELD_WEB_DESK_LIMITATIONS, ...(engagement.requiredAnalysis === true && !analysisSatisfied ? ["The operator requires one isolated Python analysis before this survey can finish."] : []), engagement.allowedCapabilities.includes("python.run")
          ? FIELD_WEB_PYTHON_LIMITATIONS.pinned : FIELD_WEB_PYTHON_LIMITATIONS.unavailable]
          : ["Synthetic laboratory data only.", "Verification covers the approved fixture and declared Python result."] },
      ...(engagement.assessmentProfile ? { profileAssessment,
        accountRevocation: this.store.engagements.accountRevocation(missionId, engagementId),
        sessionReferences: this.store.engagements.sessionReferences(missionId, engagementId),
        remediations: this.store.engagements.retests.remediations(missionId, engagementId),
        retestLinks, retestHistory, retestComparison } : {}),
      ...(providerExecution ? { providerExecution } : {}), webCriticReview, webReport, webReportPreview: reviewedReport?.markdown ?? (webReport ? renderReviewedWebReport(webReport) : null), reviewedReport, reviewedReports,
      ...(fieldProgress ? { fieldProgress } : {}),
      fieldReport, fieldReportPreview: fieldReport ? renderFieldWebReport(fieldReport) : null,
      ...(fieldReport ? { fieldReportWorkerAvailable: !!this.fieldOptions.worker, fieldReportVerification } : {}),
      ...(fieldScopeDecisions ? { fieldScopeDecisions } : {}),
      pythonExecution: worker ? "qualified" as const : "unavailable" as const,
      requiredAnalysis: engagement.requiredAnalysis === true,
      analysisSatisfied };
  }

  private key(missionId: string, engagementId: string) { return JSON.stringify([missionId, engagementId]); }

  private async runtime(missionId: string, engagementId: string, prepareWorker: boolean) {
    const engagement = this.engagement(missionId, engagementId);
    const key = this.key(missionId, engagementId);
    let worker = this.workers.get(key);
    if (prepareWorker && engagement.workerEnvironmentDigest && !worker) {
      const qualification = this.store.engagements.workerQualification(missionId, engagementId) as PythonWorkerQualification | null;
      if (!qualification || qualification.environmentDigest !== engagement.workerEnvironmentDigest) throw new Error("Pinned worker qualification is missing.");
      worker = await this.qualify(qualification.imageId);
      if (worker.qualification.environmentDigest !== engagement.workerEnvironmentDigest) throw new Error("Worker environment changed. New engagement authorization is required.");
      this.workers.set(key, worker);
    }
    return this.runtimeFor(engagement, worker);
  }

  private runtimeFor(engagement: EngagementRevision, worker: PythonWorker | undefined) {
    const missionId = engagement.missionId;
    const field = isFieldWeb(engagement.profile) ? engagement.fieldScope : undefined;
    const allowed = field ? ["network.fetch", "persistence.local"] : [isWebLaboratory(engagement.profile) ? "web.lab.read" : "fixture.read", "persistence.local", ...(worker ? ["python.run"] : []), ...(engagement.localReviewer ? ["sal.review"] : []), ...(engagement.toolManifestDigest && worker ? ["command.run"] : []), ...(engagement.mcpManifestDigest && worker ? ["mcp.invoke"] : []), ...(engagement.accountGrant ? ["account.read"] : []), ...(engagement.controlArtifactDigest ? ["control.inspect"] : [])];
    const configured = field && !engagement.localModel ? this.fieldOptions.provider?.() : undefined;
    // A survey step's context follows its reasoner's declared window (ADR 0094); everything else keeps the conservative limits.
    const limits = field ? fieldWebContextLimits(configured?.profile.contextWindowTokens ?? null) : { softBudget: 6000, hardLimit: 16000, modelContextCapacity: 20000 };
    // A field engagement may contact exactly its approved origins and may send only
    // synthetic or derived target data to the model endpoint (local Ollama or the configured provider). CHANDRA grants python.run
    // only when the pinned qualified worker is loaded for this runtime.
    // A survey pinned to the configured provider never falls back to the laboratory mock.
    if (field && !engagement.localModel && !configured) throw new Error("The configured HAL provider is unavailable for this field mission.");
    const supervisor = field ? new ChandraSupervisor(createFieldWebPolicy({ missionId, providerHosts: configured ? [extractProviderHost(configured.profile.baseUrl)] : ["127.0.0.1:11434"],
      targetHosts: field.origins.map(origin => new URL(origin).host), allowPrivateAddresses: field.allowPrivateAddresses,
      allowedSchemes: [...new Set(field.origins.map(origin => new URL(origin).protocol.replace(/:$/, "")))] as ("http" | "https")[],
      allowedMethods: fieldDepthMethods(fieldWebDepth(field)),
      allowedDataClasses: ["synthetic-evidence", FIELD_WEB_DATA_CLASS], limits, maxRetries: 0,
      // A survey command runs inside the same pinned worker (ADR 0093); a revision that does not admit it never offers it.
      extraCapabilities: [...(worker && engagement.workerEnvironmentDigest ? ["python.run"] : []),
        ...(worker && engagement.workerEnvironmentDigest && engagement.allowedCapabilities.includes("shell.run") ? ["shell.run"] : [])] }))
      : new ChandraSupervisor(engagement.localModel || engagement.localReviewer ? createM1ProviderPolicy({
        missionId, allowedFixtureRoots: [], allowedProviderHosts: ["127.0.0.1:11434"], allowedDataClasses: ["synthetic-evidence"],
        allowedCapabilities: allowed, limits, maxRetries: 0,
      }) : createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: allowed, limits }));
    const provider = engagement.localModel ? createProviderHalRuntime({
      profile: { ...BUILTIN_PROVIDER_PROFILES["local-openai"]!, model: engagement.localModel, maxRetries: 0, extraBody: { temperature: 0, max_tokens: field ? FIELD_WEB_OUTPUT_TOKENS : 1536 } },
      supervisor, env: {}, store: this.store,
    }) : null;
    const configuredRuntime = configured ? createProviderHalRuntime({ profile: { ...configured.profile, maxRetries: 0, extraBody: { ...(configured.profile.extraBody ?? {}), temperature: 0, max_tokens: FIELD_WEB_OUTPUT_TOKENS } },
      supervisor, env: configured.env, store: this.store, ...(configured.credential ? { credential: configured.credential } : {}),
      ...(configured.transport ? { transport: configured.transport } : {}) }) : null;
    const halRuntime = configuredRuntime ? new HalRuntime(configuredRuntime.adapter) : provider && engagement.localModel ? this.assessmentRuntime(provider.adapter, provider.transport, engagement.localModel) : createLabAssessmentMock();
    const reviewerProvider = engagement.localReviewer ? createProviderHalRuntime({ profile: { ...BUILTIN_PROVIDER_PROFILES["local-openai"]!, model: engagement.localReviewer, maxRetries: 0, extraBody: {temperature:0,max_tokens:1536} }, supervisor, env: {}, store: this.store }) : null;
    const webReviewer = reviewerProvider && engagement.localReviewer ? createAdapterSalCritic(localAssessmentAdapter(reviewerProvider.adapter, reviewerProvider.transport, engagement.localReviewer, true)) : null;
    return new OdysseyHarness({ store: this.store, supervisor, registry: this.registry, halRuntime, ...(webReviewer ? { engagementWebReviewer: webReviewer } : {}), ...(worker ? { engagementWorker: worker } : {}), ...(isWebLaboratory(engagement.profile) ? { engagementWebAcquirer: this.webAcquirer } : {}),
      ...(field ? { engagementFieldWebAcquirer: this.fieldOptions.acquirer ?? createFieldWebAcquirer } : {}),
      ...(field && this.fieldOptions.originalStore ? { engagementFieldOriginalStore: this.fieldOptions.originalStore } : {}),
      engagementCommandExecutor: this.commandExecutor, engagementMcpExecutor: this.mcpExecutor, engagementAccountExecutor: this.accountExecutor, engagementAccountRecovery: this.accountRecovery }).engagement;
  }

  /** An authorized read-only survey of live web origins. Original responses stay in the
   * local restricted store; only derived, redacted observations reach the reasoner. */
  async createField(input: CreateFieldWebInput) {
    const missionId = engagementId(input.missionId, "mission ID");
    if (this.store.getMission(missionId)) throw new Error("An engagement requires a fresh mission ID.");
    if (!this.fieldOptions.originalStore) throw new Error("Field web assessment requires local original storage.");
    // The reasoner is fixed before anything is created: an installed local model, or the configured HAL provider.
    if (!input.localModel && !this.fieldOptions.provider?.()) throw new Error("Field web assessment requires an installed local model or a configured HAL provider.");
    const depth = input.depth ?? DEFAULT_FIELD_DEPTH;
    const scope = parseFieldWebScope({ origins: input.fieldWeb, excludePaths: input.excludePaths ?? [],
      respectRobots: input.respectRobots ?? true, allowPrivateAddresses: input.allowPrivateAddresses ?? false, depth });
    const objective = input.objective ?? standardFieldObjective(scope.origins, depth);
    const now = new Date().toISOString();
    const validUntil = new Date(Date.parse(now) + (input.validMinutes ?? FIELD_WEB_VALID_MINUTES) * 60 * 1000).toISOString();
    const actions = input.maxActions ?? FIELD_WEB_MAX_ACTIONS;
    const fixtures = fieldScopeEntries(scope);
    // Isolated Python joins the approved scope only when a reviewed qualified worker is present, and is then pinned to the engagement.
    const worker = this.fieldWorker();
    if (input.requireAnalysis && !worker) throw new Error("Required analysis requires a reviewed qualified local Docker worker.");
    // A pinned worker brings scripts and the shell choice (ADR 0093).
    const capabilities = ["web.fetch", "web.inspect", ...(worker ? [...FIELD_WEB_PYTHON_CAPABILITIES, "shell.run"] : [])];
    const revision = parseEngagementRevision({
      schemaVersion: "engagement-v1", missionId, engagementId: FIELD_WEB_ENGAGEMENT_ID, revision: 1, previousDigest: null,
      recordedAt: now, operatorIdentity: input.operator ?? FIELD_START_OPERATOR, kind: "penetration-testing", objective,
      authorization: { reference: input.authorization ?? `Operator started this field mission for ${input.fieldWeb.join(", ")}.`, validFrom: now, validUntil },
      profile: "field-web", fixtures, allowedCapabilities: capabilities, ...(worker ? { workerEnvironmentDigest: worker.qualification.environmentDigest } : {}),
      automation: input.automation ?? "phase",
      limits: { actions, // Each action may reserve a whole worker job, so the byte budget covers that (ADR 0092).
      bytes: actions * FIELD_WEB_JOB_RESERVATION_BYTES, steps: input.maxSteps ?? FIELD_WEB_MAX_STEPS, wallMs: FIELD_WEB_WALL_MS },
      providerData: input.localModel ? "local-only" : "configured-provider", ...(input.localModel ? { localModel: input.localModel } : {}), fieldScope: scope,
      ...(input.requireAnalysis ? { requiredAnalysis: true } : {}),
    });
    this.store.createMission({ missionId, title: input.title ?? "ENG field web assessment", objective: revision.objective, createdAt: now, updatedAt: now });
    const engagement = this.store.engagements.appendEngagement(revision);
    if (worker) this.store.engagements.recordWorkerQualification(missionId, FIELD_WEB_ENGAGEMENT_ID, worker.qualification);
    const plan = this.store.engagements.appendPlan(parseAssessmentPlan({
      schemaVersion: "assessment-plan-v1", missionId, engagementId: FIELD_WEB_ENGAGEMENT_ID, engagementDigest: engagement.digest,
      planId: "field-plan", revision: 1, previousDigest: null, recordedAt: now,
      phases: [{ phaseId: "survey", objective: engagement.objective, fixtureIds: fixtures.map(fixture => fixture.fixtureId),
        capabilities, maxActions: engagement.limits.actions }],
    }));
    const operator = input.operator ?? FIELD_START_OPERATOR;
    this.store.engagements.approvePlan(missionId, FIELD_WEB_ENGAGEMENT_ID, plan.digest, operator, now, validUntil);
    if (revision.automation === "phase") this.store.engagements.approvePhase(missionId, FIELD_WEB_ENGAGEMENT_ID, plan.digest, "survey", operator, now, validUntil);
    if (worker) this.workers.set(this.key(missionId, FIELD_WEB_ENGAGEMENT_ID), worker);
    this.runtimeFor(engagement, worker ?? undefined).startRun(FIELD_WEB_ENGAGEMENT_ID);
    return this.status(missionId, FIELD_WEB_ENGAGEMENT_ID);
  }

  /** Creates the mission and runs the survey: the origins the operator named are the authorization (ADR 0086).
   * A private or loopback origin is part of what was named, so it is in scope. */
  async startField(input: StartFieldInput) {
    // The scope is validated before anything is created, so a mistyped origin leaves no mission behind.
    const named = input.origins.flatMap(item => item.split(",").map(item => item.trim()).filter(item => item !== ""));
    const scope = parseFieldWebScope({ origins: named, excludePaths: input.excludePaths ?? [], respectRobots: input.respectRobots ?? true,
      allowPrivateAddresses: true, depth: input.depth ?? DEFAULT_FIELD_DEPTH });
    const missionId = engagementId(input.missionId ?? `field-${randomUUID().replace(/-/g, "").slice(0, 12)}`, "mission ID");
    const title = `Field survey of ${scope.origins[0]}${scope.origins.length > 1 ? ` and ${scope.origins.length - 1} more` : ""}`.slice(0, 160);
    await this.createField({ missionId, fieldWeb: scope.origins, depth: input.depth ?? DEFAULT_FIELD_DEPTH, allowPrivateAddresses: true, title,
      ...(input.localModel ? { localModel: input.localModel } : {}), ...(input.objective ? { objective: input.objective } : {}),
      excludePaths: scope.excludePaths, respectRobots: scope.respectRobots,
      ...(input.requireAnalysis ? { requireAnalysis: true } : {}), ...(input.maxActions !== undefined ? { maxActions: input.maxActions } : {}),
      ...(input.maxSteps !== undefined ? { maxSteps: input.maxSteps } : {}) });
    const status = await this.advance(missionId, FIELD_WEB_ENGAGEMENT_ID);
    return { ...status, missionId, engagementId: FIELD_WEB_ENGAGEMENT_ID, origins: scope.origins, depth: scope.depth };
  }

  /** Only a reviewed qualified worker may carry field Python; any other worker leaves the capability unpinned. */
  private fieldWorker(): PythonWorker | undefined {
    return reviewedToolWorker(this.fieldOptions.worker);
  }

  async create(input: CreateLaboratoryInput) {
    if (this.store.getMission(engagementId(input.missionId, "mission ID"))) throw new Error("An engagement requires a fresh synthetic mission ID.");
    return this.createLab(input);
  }

  private async createLab(input: CreateLaboratoryInput, retest?: RemediationRecord, retestVariant: "initial" | "remediated" = "remediated") {
    const missionId = engagementId(input.missionId, "mission ID");
    if (input.accountLab && input.controlLab) throw new Error("Select exactly one qualified assessment profile.");
    const assessmentProfile = input.accountLab ? "account-context-v1" : input.controlLab ? "control-evidence-v1" : undefined;
    if (input.kind && !assessmentProfile) throw new Error("Governance selection requires a qualified assessment profile.");
    const kind = input.kind ?? "penetration-testing";
    const missionFamily = assessmentProfile ? profileMissionFamily(assessmentProfile, kind) : "penetration-testing";
    if (assessmentProfile) {
      readAssessmentProfileMethodReference(assessmentProfile, undefined, missionFamily);
      if (assessmentProfile === "account-context-v1" && this.accountExecutor === executeAccountRead && !accountBrokerAvailable()) throw new Error("The native synthetic account broker is unavailable on this host.");
      input = { ...input, webLab: true, terminalLab: true, cognitiveLab: true, mcpLab: true };
    }
    const previousRetests = retest ? this.store.engagements.retests.list(missionId, retest.engagementId).filter(link => link.remediationId === retest.remediationId) : [];
    if (retest && previousRetests.some(link => !["completed", "partial", "failed", "cancelled"].includes(this.store.listRuns(missionId).find(run => run.runId === link.runId)?.state ?? "pending"))) throw new Error("A retest is already active.");
    // The next serial engagement identity is shared by concurrent requests.
    const id = retest ? deriveStableId("engretest", [missionId, retest.remediationId, previousRetests.length]) : "laboratory";
    if (this.store.engagements.currentEngagement(missionId, id)) throw new Error("This retest engagement is already registered.");
    if (input.mcpLab && !input.cognitiveLab) throw new Error("Reviewed MCP requires the operational cognitive laboratory.");
    if (input.cognitiveLab && !input.terminalLab) throw new Error("Operational cognition requires the reviewed terminal laboratory.");
    if (input.terminalLab && (!input.webLab || !input.workerImage)) throw new Error("Terminal laboratory requires the owned web laboratory and pinned worker.");
    if (input.localReviewer && !input.webLab) throw new Error("Local reviewer requires the web laboratory.");
    if (input.webLab && !input.workerImage) throw new Error("Web laboratory requires a pinned Python worker image.");
    const worker = input.workerImage ? await this.qualify(engagementHash(input.workerImage, "immutable worker image ID")) : null;
    const manifest = input.terminalLab && worker ? await this.qualifyTool(worker) : null;
    if (input.mcpLab) readAssessmentMcpMethodReference();
    const mcpManifest = input.mcpLab && worker ? await this.qualifyMcp(worker) : null;
    const now = new Date().toISOString();
    const validUntil = new Date(Date.parse(now) + 60 * 60 * 1000).toISOString();
    const fixtures = (input.webLab ? WEB_LAB_RESOURCES : worker ? ENGAGEMENT_LAB_FIXTURES : [ENGAGEMENT_LAB_FIXTURE]).map(item => ({ fixtureId: item.fixtureId, contentHash: item.contentHash }));
    const revision = parseEngagementRevision({
      schemaVersion: "engagement-v1", missionId, engagementId: id, revision: 1, previousDigest: null,
      recordedAt: now, operatorIdentity: input.operator, kind,
      objective: input.accountLab ? "Compare the visibility of the synthetic protected-control metadata under separate anonymous and approved reader contexts. Complete the owned HTTP, terminal, isolated Python, approved MCP and cognitive evidence chain." : input.controlLab ? "Assess the supplied synthetic event observation and detection coverage, independently verify the control evidence and complete the owned HTTP, terminal, isolated Python, approved MCP and cognitive evidence chain." : input.mcpLab ? "Investigate cookie metadata consistency across the three approved owned HTTP responses. Review the terminal transformation, invoke the pinned isolated MCP cookie summary, independently analyze the command data with Python and verify the shared evidence chain." : input.cognitiveLab ? "Investigate the alternative hypotheses about cookie metadata consistency across the three approved owned HTTP responses. Acquire and independently analyze evidence using reviewed terminal execution and Python, then verify the conclusion." : input.terminalLab ? "Assess the three owned HTTP configuration records, run the reviewed JSON formatter, analyze its verified output using isolated Python, and verify the full evidence chain." : input.webLab ? "Assess observed web configuration metadata of the registered synthetic service, compare header and cookie indicators using isolated Python, and verify coverage." : worker ? "Compare the approved synthetic response content-type and cookie security attributes with Python and independently verify each result." :
        "Acquire and independently observe the approved synthetic response metadata.",
      authorization: { reference: "Explicit operator synthetic laboratory confirmation", validFrom: now, validUntil },
      profile: input.terminalLab ? "laboratory-terminal" : input.webLab ? "laboratory-web" : worker ? "laboratory-python" : "laboratory-fixture", fixtures,
      allowedCapabilities: input.webLab ? ["web.fetch", "web.crawl", "web.inspect", "script.create", "script.revise", "workspace.list", "workspace.read", "python.run", ...(manifest ? ["command.run"] : []), ...(mcpManifest ? ["mcp.invoke"] : []), ...(input.cognitiveLab ? ["cognition.hypothesize", "cognition.verify", "cognition.replan"] : []), ...(input.accountLab ? ["account.read"] : []), ...(input.controlLab ? ["control.inspect"] : [])] : worker ? ["fixture.fetch", "script.create", "script.revise", "workspace.list", "workspace.read", "python.run"] : ["fixture.fetch"],
      automation: input.automation, limits: { actions: assessmentProfile ? 24 : input.terminalLab ? 18 : input.webLab ? 16 : 12, bytes: 512 * 1024, steps: assessmentProfile ? 32 : 24, wallMs: 900000 }, providerData: "local-only",
      ...(worker ? { workerEnvironmentDigest: worker.qualification.environmentDigest } : {}),
      ...(manifest ? { toolManifestDigest: manifest.digest } : {}),
      ...(input.cognitiveLab ? { cognitiveMode: "operational-v1" } : {}),
      ...(mcpManifest ? { mcpManifestDigest: mcpManifest.digest, mcpRoleGrants: { hal: "invoke-and-read", sal: input.localReviewer ? "review" : "none" } } : {}),
      ...(assessmentProfile ? { assessmentProfile, profileRoleGrants: { hal: "read", sal: input.localReviewer ? "review" : "none" } } : {}),
      ...(input.accountLab ? { accountGrant: parseAssessmentAccountGrant({ schemaVersion: "assessment-account-grant-v1",
        serviceId: ASSESSMENT_ACCOUNT_SERVICE, method: ASSESSMENT_ACCOUNT_METHOD, identityId: ASSESSMENT_ACCOUNT_IDENTITY,
        variant: retest ? retestVariant : "initial", validFrom: now, validUntil }) } : {}),
      ...(input.controlLab ? { controlArtifactDigest: CONTROL_EVIDENCE_DIGEST } : {}),
      ...(retest ? { retestOf: { remediationId: retest.remediationId, parentRunId: retest.runId, reportDigest: retest.reportDigest } } : {}),
      ...(input.localModel ? { localModel: input.localModel } : {}),
      ...(input.localReviewer ? { localReviewer: input.localReviewer } : {}),
    });
    const persist = () => {
      if (!retest) this.store.createMission({ missionId, title: assessmentProfile === "account-context-v1" ? "ENG account-context laboratory" : assessmentProfile === "control-evidence-v1" ? "ENG control-evidence laboratory" : input.cognitiveLab ? "ENG operational cognition laboratory" : input.webLab ? "ENG owned web laboratory" : "ENG synthetic laboratory", ...(input.cognitiveLab ? { missionFamily } : {}), objective: revision.objective, createdAt: now, updatedAt: now });
      const engagement = this.store.engagements.appendEngagement(revision);
      if (worker) {
        this.store.engagements.recordWorkerQualification(missionId, id, worker.qualification);
      }
      if (manifest) {
        const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: ["persistence.local"] }));
        const gate = supervisor.authorizeCapability({ missionId, runId: null, capability: "persistence.local", now });
        if (!gate.allowed) throw new Error(gate.reason);
        this.store.engagements.reviewTool(missionId, id, manifest, input.operator, now, { ...gate.audit, action: "assessment:tool-review", metadata: { manifestDigest: manifest.digest } });
      }
      if (mcpManifest) {
        const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: ["persistence.local"] }));
        const gate = supervisor.authorizeCapability({ missionId, runId: null, capability: "persistence.local", now });
        if (!gate.allowed) throw new Error(gate.reason);
        this.store.engagements.reviewMcp(missionId, id, mcpManifest, input.operator, now, { ...gate.audit, action: "assessment:mcp-review", metadata: { manifestDigest: mcpManifest.digest } });
      }
      const plan = this.store.engagements.appendPlan(parseAssessmentPlan({
        schemaVersion: "assessment-plan-v1", missionId, engagementId: id, engagementDigest: engagement.digest,
        planId: "laboratory-plan", revision: 1, previousDigest: null, recordedAt: now,
        phases: [{ phaseId: "collect", objective: engagement.objective, fixtureIds: fixtures.map(f => f.fixtureId),
          capabilities: engagement.allowedCapabilities, maxActions: engagement.limits.actions }],
      }));
      this.store.engagements.approvePlan(missionId, id, plan.digest, input.operator, now, validUntil);
      if (input.automation === "phase") this.store.engagements.approvePhase(missionId, id, plan.digest, "collect", input.operator, now, validUntil);
      if (retest) {
        const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: ["persistence.local"] }));
        const gate = supervisor.authorizeCapability({ missionId, runId: null, capability: "persistence.local", now });
        if (!gate.allowed) throw new Error(gate.reason);
        const metadata = { remediationId: retest.remediationId, engagementDigest: engagement.digest, planDigest: plan.digest };
        this.store.engagements.retests.registerRetest({ missionId, engagementId: id, operator: input.operator, ...metadata }, now,
          { ...gate.audit, action: "assessment:retest-register", metadata });
      }
      this.runtimeFor(engagement, worker ?? undefined).startRun(id);
    };
    if (retest) this.store.engagements.retests.commitCreation(persist);
    else persist();
    if (worker) this.workers.set(this.key(missionId, id), worker);
    return this.status(missionId, id);
  }

  async advance(missionId: string, engagementId: string) {
    const workflow = await this.runtime(missionId, engagementId, true);
    // A survey runs to its own step budget. A workstation slices it (advanceSliceMs) so the page can show the
    // mission report while the survey runs; the page then asks for the next slice (ADR 0091).
    const engagement = this.engagement(missionId, engagementId);
    const sliceMs = isFieldWeb(engagement.profile) ? this.fieldOptions.advanceSliceMs : undefined;
    const steps = engagement.limits.steps;
    const started = Date.now();
    for (let count = 0; count < steps; count++) {
      const run = await workflow.advance(engagementId);
      if (run.state !== "running" || run.cancellationRequestedAt !== null) break;
      if (sliceMs !== undefined && Date.now() - started >= sliceMs) break;
    }
    return this.status(missionId, engagementId);
  }

  async approve(missionId: string, engagementId: string, concernId: string, operator: string) {
    this.store.engagements.resolveConcern(missionId, engagementId, concernId, operator, new Date().toISOString());
    const workflow = await this.runtime(missionId, engagementId, false);
    const state = this.status(missionId, engagementId);
    if (state.runs.at(-1)?.state === "suspended" && !state.concerns.some(c => c.state === "open")) await workflow.control(engagementId, "resume", operator);
    return this.status(missionId, engagementId);
  }

  revokeTool(missionId: string, engagementId: string, toolDigest: string, operator: string) {
    const digest = engagementHash(toolDigest, "tool manifest digest");
    const now = new Date().toISOString();
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: ["persistence.local"] }));
    const gate = supervisor.authorizeCapability({ missionId, runId: null, capability: "persistence.local", now });
    if (!gate.allowed) throw new Error(gate.reason);
    if (this.store.engagements.mcpReview(missionId, engagementId)?.manifest.digest === digest)
      this.store.engagements.revokeMcp(missionId, engagementId, digest, operator, now, { ...gate.audit, action: "assessment:mcp-revoke", metadata: { manifestDigest: digest } });
    else this.store.engagements.revokeTool(missionId, engagementId, digest, operator, now, { ...gate.audit, action: "assessment:tool-revoke", metadata: { manifestDigest: digest } });
    return this.status(missionId, engagementId);
  }

  reviewReport(missionId: string, engagementId: string, reportDigest: string, operator: string) {
    const { webReport } = this.status(missionId, engagementId);
    if (!webReport || webReport.digest !== engagementHash(reportDigest, "report digest")) throw new Error("Current exact web report required.");
    const now = new Date().toISOString();
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: ["persistence.local"] }));
    const gate = supervisor.authorizeCapability({ missionId, runId: webReport.runId, capability: "persistence.local", now });
    if (!gate.allowed) throw new Error(gate.reason);
    this.store.engagements.approveWebReport(() => this.projectStatus(missionId, engagementId).webReport, operator, now, { ...gate.audit, action: "assessment:web-report-review", metadata: { reportDigest: webReport.digest } });
    return this.status(missionId, engagementId);
  }

  /** Operator-only verification of report counts. This local review has no field, shell, or provider egress grant. */
  async verifyFieldReport(missionId: string, engagementId: string, reportDigest: string, operator: string, signal?: AbortSignal) {
    const { engagement, fieldReport: report } = this.status(missionId, engagementId);
    const worker = this.fieldOptions.worker;
    if (!worker || !report || report.digest !== engagementHash(reportDigest, "report digest") ||
        engagement.operatorIdentity !== operator || this.store.replayOnly(missionId)) throw new Error("An exact writable field report and its authorized operator are required.");
    const run = this.store.getRun(missionId, report.runId);
    if (!run || !(isTerminalRunState(run.state) || run.state === "suspended")) throw new Error("Pause or finish the survey before verifying its report.");
    const qualification = requireReviewedToolWorker(worker);
    const input = fieldReportReviewInput(report);
    const expected = expectedFieldReportReview(input);
    const inputDigest = hashCanonicalValue(input);
    const jobId = randomUUID();
    const capability = "field.report.verify-totals";
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: ["persistence.local", capability] }));
    const gate = supervisor.authorizeCapability({ missionId, runId: report.runId, capability, now: new Date().toISOString() });
    const metadata = { reportDigest: report.digest, toolDigest: FIELD_REPORT_TOOL_DIGEST, inputDigest, environmentDigest: qualification.environmentDigest, jobId };
    this.store.recordAudit({ ...gate.audit, action: "assessment:field-report-verification-authorize", metadata });
    if (!gate.allowed) throw new Error(gate.reason);
    const current = () => !signal?.aborted && !this.store.replayOnly(missionId) &&
      this.store.engagements.currentEngagement(missionId, engagementId)?.digest === engagement.digest &&
      this.store.engagements.currentPlan(missionId, engagementId)?.digest === report.planDigest && this.store.getRun(missionId, report.runId)?.state === run.state;
    for (const prior of this.store.unresolvedChatPython(missionId)) {
      if (!current() || !worker.recover || prior.environment !== qualification.environmentDigest || Date.now() - Date.parse(prior.stamp) <= 120000 || !await worker.recover(prior.job_id)) {
        throw new Error("An earlier isolated worker outcome must be resolved before another review.");
      }
      this.store.finishChatPython(missionId, prior.job_id, "recovered", null);
    }
    if (!current() || !this.store.reserveChatPython(missionId, jobId, qualification.environmentDigest, new Date().toISOString(), FIELD_REPORT_TOOL_DIGEST)) throw new Error("The field report verification could not be reserved.");
    const abort = new AbortController();
    const stop = () => abort.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const authorized = () => !abort.signal.aborted && current();
    const timer = setInterval(() => { try { if (!authorized()) stop(); } catch { stop(); } }, 100);
    try {
      const result = await executeFieldReportReview(worker, jobId, input, authorized, abort.signal);
      if (result.cleanupVerified !== true) throw new Error("Docker worker cleanup could not be verified.");
      const resultDigest = hashCanonicalValue(result);
      this.store.finishChatPython(missionId, jobId, "completed", resultDigest);
      const matched = verifyFieldReportReview(result, input) && authorized() && this.status(missionId, engagementId).fieldReport?.digest === report.digest;
      const consistent = matched && expected.consistent;
      this.store.recordAudit({ ...gate.audit, auditId: randomUUID(), decidedAt: new Date().toISOString(), action: "assessment:field-report-verification",
        decision: consistent ? "allow" : "deny", reasonCode: consistent ? "field-report-totals-verified" : "field-report-totals-unverified",
        reason: consistent ? "The isolated worker independently reconciled the selected report totals." : matched ? "The isolated worker identified inconsistent report totals." : "The worker output or current report identity could not be verified.",
        metadata: { ...metadata, resultDigest, ...(matched ? { ...expected } : {}) } });
      return this.status(missionId, engagementId);
    } catch (error) {
      this.store.finishChatPython(missionId, jobId, "unknown", null);
      throw error;
    } finally { clearInterval(timer); signal?.removeEventListener("abort", stop); }
  }

  revokeAccount(missionId: string, engagementId: string, grantDigest: string, operator: string) {
    const digest = engagementHash(grantDigest, "account grant digest");
    const now = new Date().toISOString();
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: ["persistence.local"] }));
    const gate = supervisor.authorizeCapability({ missionId, runId: null, capability: "persistence.local", now });
    if (!gate.allowed) throw new Error(gate.reason);
    this.store.engagements.revokeAccount(missionId, engagementId, digest, operator, now, { ...gate.audit, action: "assessment:account-revoke", metadata: { grantDigest: digest } });
    return this.status(missionId, engagementId);
  }

  recordRemediation(missionId: string, engagementId: string, reportDigest: string, owner: string, mitigation: string, operator: string, dueDate?: string) {
    const digest = engagementHash(reportDigest, "report digest");
    const edition = this.store.engagements.reviewedWebReports(missionId, engagementId).find(item => item.reportDigest === digest);
    if (!edition) throw new Error("Exact original reviewed account report required.");
    const now = new Date().toISOString();
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [], allowedCapabilities: ["persistence.local"] }));
    const gate = supervisor.authorizeCapability({ missionId, runId: edition.runId, capability: "persistence.local", now });
    if (!gate.allowed) throw new Error(gate.reason);
    this.store.engagements.retests.recordRemediation({ missionId, engagementId, runId: edition.runId, reportDigest: digest, owner, mitigation, operator,
      ...(dueDate ? { dueDate } : {}) }, now, { ...gate.audit, action: "assessment:remediation-record", metadata: { reportDigest: digest } });
    return this.status(missionId, engagementId);
  }

  async createRetest(missionId: string, engagementId: string, remediationId: string, operator: string, automation?: "action" | "phase", variant: "initial" | "remediated" = "remediated") {
    if (variant !== "initial" && variant !== "remediated") throw new Error("Choose a reviewed synthetic retest fixture.");

    const original = this.engagement(missionId, engagementId);
    const remediation = this.store.engagements.retests.remediations(missionId, engagementId).find(item => item.remediationId === remediationId);
    const qualification = this.store.engagements.workerQualification(missionId, engagementId) as PythonWorkerQualification | null;
    if (!remediation || !qualification || original.assessmentProfile !== "account-context-v1" || original.operatorIdentity !== operator) throw new Error("An exact reviewed account remediation and operator are required.");
    return this.createLab({ missionId, operator, workerImage: qualification.imageId, automation: automation ?? original.automation,
      accountLab: true, kind: original.kind as ProfileGovernanceKind, ...(original.localModel ? { localModel: original.localModel } : {}),
      ...(original.localReviewer ? { localReviewer: original.localReviewer } : {}) }, remediation, variant);
  }

  async recoverAccount(missionId: string, engagementId: string, operator: string) {
    const workflow = await this.runtime(missionId, engagementId, false);
    await workflow.recoverAccount(engagementId, operator);
    return this.status(missionId, engagementId);
  }

  async control(missionId: string, engagementId: string, operation: "pause" | "resume" | "stop", operator: string) {
    const workflow = await this.runtime(missionId, engagementId, operation === "resume");
    await workflow.control(engagementId, operation, operator);
    // Cold-process stop still succeeds if requalification is unavailable; the durable unknown receipt remains visible.
    if (operation === "stop" && this.engagement(missionId, engagementId).workerEnvironmentDigest) {
      try {
        const recovered = await this.runtime(missionId, engagementId, true);
        await recovered.control(engagementId, "stop", operator);
      } catch { /* Do not claim worker cleanup; preserve the unknown receipt. */ }
    }
    return this.status(missionId, engagementId);
  }
}
