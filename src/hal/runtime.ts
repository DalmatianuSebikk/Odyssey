import { parseMissionReport } from "../contracts/mission-report.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import { WEB_OPERATIONS, resolveWebResource, isWebOperation } from "../contracts/web-scope.ts";
import { isCognitiveCapability, parseCognitiveParameters, readProfileInterpretation } from "../contracts/assessment-cognition.ts";
import { parseAssessmentCritique } from "../sal/types.ts";
import { parseAccountReadParameters } from "../contracts/assessment-session.ts";
import { parseControlInspectParameters } from "../contracts/assessment-profile.ts";
import { expectedMcpResult, parseMcpExecutionEvidence, parseMcpInvokeParameters, parseMcpResult } from "../contracts/assessment-mcp.ts";
import { parseCommandParameters } from "../contracts/assessment-tool.ts";
import { parseShellParameters } from "../contracts/assessment-action.ts";
import { FIELD_WEB_CAPABILITIES, FIELD_WEB_MENU_MAX_CHOICES, FIELD_WEB_REQUEST_CHOICE_PREFIX, formFieldNames, isFieldWebEvidenceItem, parseFieldWebParameters } from "../contracts/field-web.ts";
import { canonicalJson, sha256Digest } from "../contracts/index.ts";
import type {
  HalAdapterIdentity,
  HalAdapterResult,
  HalCapabilityProposal,
  HalDomainReasoningRequest,
  HalModelAdapter,
  HalModelRequest,
  HalStreamHandlers,
  HalUntrustedOutput,
} from "./types.ts";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

const ASSESSMENT_STATE_BYTES = 64 * 1024;
export const ASSESSMENT_REPLY_BYTES = 128 * 1024;
export const ASSESSMENT_ACTIONS = ["fixture.fetch", "script.create", "script.revise", "python.run", "command.run", "shell.run", "mcp.invoke", "account.read", "control.inspect", "workspace.list", "workspace.read", ...WEB_OPERATIONS, "cognition.hypothesize", "cognition.verify", "cognition.replan"] as const;

function exactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  const ownKeys = Object.keys(value);
  return ownKeys.length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

/** Keys a field action may carry; the optional ones describe a request body and extra headers (ADR 0090). */
const FIELD_WEB_PARAMETER_KEYS: readonly string[] = ["fixtureId", "contentHash", "path", "method", "body", "contentType", "headers"];

/** A body-bearing field action may differ from the offered one only in what it sends: the values of a form's own fields,
 * the text of a non-form body, and extra headers the parser admits. */
function fieldRequestVariant(offered: unknown, proposed: unknown): boolean {
  if (typeof offered !== "object" || offered === null || typeof proposed !== "object" || proposed === null) return false;
  const { body: offeredBody, contentType: offeredType, headers: offeredHeaders, ...offeredRest } = offered as Record<string, unknown>;
  const { body: proposedBody, contentType: proposedType, headers: proposedHeaders, ...proposedRest } = proposed as Record<string, unknown>;
  if (offeredType === undefined || proposedType !== offeredType || canonicalJson(offeredRest) !== canonicalJson(proposedRest)) return false;
  if (typeof offeredBody !== "string" || typeof proposedBody !== "string") return false;
  // The same request with the same headers is no variant; the offer already names it.
  if (offeredBody === proposedBody && canonicalJson(offeredHeaders ?? null) === canonicalJson(proposedHeaders ?? null)) return false;
  // A form keeps its own fields; the model may only fill them.
  if (offeredType === "application/x-www-form-urlencoded" && canonicalJson(formFieldNames(offeredBody)) !== canonicalJson(formFieldNames(proposedBody))) return false;
  try { parseFieldWebParameters(proposed); return true; } catch { return false; }
}

/** A standing request choice (ADR 0095) carries one origin's pins only: the model's path, method, body and headers
 * complete it. Scope, depth and excluded paths are decided by the workflow and CHANDRA before a request is sent. */
function freeFormRequest(choice: { readonly id: string; readonly capabilityId: string; readonly parameters: unknown }, proposed: unknown): boolean {
  if (!choice.id.startsWith(FIELD_WEB_REQUEST_CHOICE_PREFIX) || choice.capabilityId !== "web.fetch" || typeof proposed !== "object" || proposed === null || Array.isArray(proposed)) return false;
  const offered = choice.parameters as Record<string, unknown> | null;
  const record = proposed as Record<string, unknown>;
  if (offered === null || typeof offered !== "object" || Object.keys(record).some(key => !FIELD_WEB_PARAMETER_KEYS.includes(key)) || record.fixtureId !== offered.fixtureId || record.contentHash !== offered.contentHash) return false;
  try { parseFieldWebParameters(record); return true; } catch { return false; }
}

function boundedText(value: unknown, bytes: number): value is string {
  return isNonEmptyString(value) && typeof value === "string" && !value.includes("\u0000") &&
    new TextEncoder().encode(value).byteLength <= bytes;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(value);
}

function digest(value: unknown): boolean {
  return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value);
}

export function validateAssessmentStepRequest(request: HalDomainReasoningRequest): string | null {
  const step = request.assessmentStep;
  if (!exactObject(step, step?.menu === undefined ? ["step", "phaseId", "state"] : ["step", "phaseId", "state", "menu"]) || !Number.isSafeInteger(step.step) || step.step < 0 ||
      !identifier(step.phaseId) || !boundedText(step.state, ASSESSMENT_STATE_BYTES)) {
    return "Invalid bounded assessment-step state.";
  }
  try {
    const parsed: unknown = JSON.parse(step.state);
    if (parsed === null || typeof parsed !== "object") return "Assessment-step state must be a JSON object or array.";
  } catch {
    return "Assessment-step state is not valid JSON.";
  }
  if (request.requestPurpose === "sal-review" || request.assessmentCritique !== undefined || request.assessmentMcpReview !== undefined || request.assessmentProfileReview !== undefined || request.postDraft !== undefined || (request.messages?.length ?? 0) > 0) {
    return "Assessment-step requests use independent HAL framing without conversation or review messages.";
  }
  if (!Array.isArray(request.allowedCapabilities) || request.allowedCapabilities.length > 16 ||
      new Set(request.allowedCapabilities).size !== request.allowedCapabilities.length ||
      request.allowedCapabilities.some(value => !boundedText(value, 96))) {
    return "Assessment-step request requires a bounded capability list.";
  }
  if (!identifier(request.missionId) || !identifier(request.runId) || !request.trustedFraming ||
      request.trustedFraming.domainId !== request.domainId || request.trustedFraming.domainRevision !== request.domainRevision ||
      request.trustedFraming.dcsVersion !== request.dcsVersion || request.trustedFraming.questionId !== request.questionId) {
    return "Assessment-step request requires exact mission, run and domain pins.";
  }
  // Field Python analysis is offered only against the worker pinned inside the step state.
  const field = fieldWebStep(request);
  if (request.allowedCapabilities.includes("python.run") && field && !field.python?.workerEnvironmentDigest) return "Field web Python execution requires a pinned qualified worker.";
  // Field web steps additionally carry intact target-derived records; nothing else non-synthetic passes.
  if (!Array.isArray(request.untrustedEvidence) || request.untrustedEvidence.some(value =>
    value.trustClass !== "untrusted-artifact" || (!value.synthetic && !(field && isFieldWebEvidenceItem(value))))) {
    return "Assessment-step evidence must be synthetic laboratory data.";
  }
  if (step.menu !== undefined) {
    if (!(exactObject(step.menu, ["choices", "completionVerified"]) || exactObject(step.menu, ["choices", "completionVerified", "reviewOffered"])) ||
        typeof step.menu.completionVerified !== "boolean" || (step.menu.reviewOffered !== undefined && typeof step.menu.reviewOffered !== "boolean") ||
        !Array.isArray(step.menu.choices) || step.menu.choices.length > FIELD_WEB_MENU_MAX_CHOICES) return "Invalid assessment action menu.";
    const hypothesisChoices = step.menu.choices.filter(choice => choice?.capabilityId === "cognition.hypothesize");
    if (hypothesisChoices.length > 0 && (hypothesisChoices.length !== step.menu.choices.length || step.menu.completionVerified)) {
      return "Initial hypothesis choices must be offered independently of other actions or completion.";
    }
    const ids = new Set<string>();
    for (const choice of step.menu.choices) {
      if (!exactObject(choice, ["id", "capabilityId", "parameters"]) || !identifier(choice.id) ||
          ids.has(choice.id) || choice.id === "done" || choice.id === "review" || typeof choice.capabilityId !== "string") return "Invalid assessment action choice.";
      ids.add(choice.id);
      const authoring = choice.capabilityId === "script.create" || choice.capabilityId === "script.revise";
      if (authoring && !exactObject(choice.parameters, ["scriptId", "revision", "previousDigest", "inputs"])) return "Invalid assessment source choice.";
      if (choice.capabilityId === "shell.run" && !(exactObject(choice.parameters, ["command", "environmentDigest"]) && choice.parameters.command === ""))
        return "The offered command choice carries no line of its own.";
      // The command choice is offered with an empty line: the model supplies the text (ADR 0093).
      const parameters = authoring ? { ...(choice.parameters as Record<string, unknown>), purpose: "Validate choice", source: "pass" }
        : choice.capabilityId === "shell.run" ? { ...(choice.parameters as Record<string, unknown>), command: "offered line" } : choice.parameters;
      const error = validateAssessmentProposal({ proposalId: "validate-choice", capabilityId: choice.capabilityId, missionId: request.missionId,
        runId: request.runId, rationale: "Validate choice", parameters }, request, true);
      if (error !== null) return error;
    }
  }
  return null;
}

/** The isolated Python surface of a field step, as pinned by the host: the worker, the acquisitions a
 * script may read and the saved script revisions. Absent when the run pins no worker. */
interface FieldPythonState {
  readonly workerEnvironmentDigest: string | null;
  readonly evidence: readonly { readonly evidenceId: string; readonly contentHash: string }[];
  readonly scripts: readonly { readonly scriptId: string; readonly revision: number; readonly digest: string }[];
}

function fieldPython(state: Record<string, unknown>): FieldPythonState | null {
  const python: unknown = state.python;
  if (python === null || typeof python !== "object" || Array.isArray(python)) return null;
  const record = python as Record<string, unknown>;
  // Only the pins matter here; the host may add descriptive fields (paths, sources, feedback) for the model.
  const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
  return {
    workerEnvironmentDigest: typeof record.workerEnvironmentDigest === "string" && digest(record.workerEnvironmentDigest) ? record.workerEnvironmentDigest : null,
    evidence: Array.isArray(record.evidence) ? record.evidence.filter((pin): pin is { evidenceId: string; contentHash: string } =>
      isRecord(pin) && identifier(pin.evidenceId) && digest(pin.contentHash)) : [],
    scripts: Array.isArray(record.scripts) ? record.scripts.filter((script): script is { scriptId: string; revision: number; digest: string } =>
      isRecord(script) && identifier(script.scriptId) && Number.isSafeInteger(script.revision) && digest(script.digest)) : [],
  };
}

/** A field web step declares its mode inside the pinned step state. */
function fieldWebStep(request: HalDomainReasoningRequest): {
  readonly scopeEntries: readonly { readonly fixtureId: string; readonly contentHash: string }[];
  readonly python: FieldPythonState | null;
} | null {
  if (!request.assessmentStep) return null;
  try {
    const state: unknown = JSON.parse(request.assessmentStep.state);
    if (typeof state !== "object" || state === null || Array.isArray(state) || (state as { mode?: unknown }).mode !== "field-web") return null;
    const entries: unknown = (state as { scopeEntries?: unknown }).scopeEntries;
    if (!Array.isArray(entries)) return null;
    return {
      scopeEntries: entries.filter((entry): entry is { fixtureId: string; contentHash: string } =>
        exactObject(entry, ["fixtureId", "contentHash"]) && identifier(entry.fixtureId) && digest(entry.contentHash)),
      python: fieldPython(state as Record<string, unknown>),
    };
  } catch {
    return null;
  }
}

function validateAssessmentProposal(value: unknown, request: HalDomainReasoningRequest, menu = false): string | null {
  if (!exactObject(value, ["proposalId", "capabilityId", "missionId", "runId", "rationale", "parameters"])) {
    return "Assessment proposal has unexpected or missing fields.";
  }
  if (!identifier(value.proposalId) || value.missionId !== request.missionId || value.runId !== request.runId || !boundedText(value.rationale, 1024)) {
    return "Assessment proposal requires exact mission and run pins and a short rationale.";
  }
  const { capabilityId, parameters } = value;
  if (typeof capabilityId !== "string" || !request.allowedCapabilities?.includes(capabilityId)) {
    return "Assessment proposal capability was not offered.";
  }
  if (isCognitiveCapability(capabilityId)) {
    if (!request.assessmentStep?.menu) return "Cognitive decisions require an exact invocation menu.";
    try {
      const parsed = parseCognitiveParameters(capabilityId, parameters, menu);
      if (parsed.profileResultPin) readProfileInterpretation(parsed.profileResultPin, request.untrustedEvidence);
      return null;
    }
    catch { return "Invalid assessment cognition parameters."; }
  }
  const field = fieldWebStep(request);
  switch (capabilityId) {
    case "fixture.fetch":
    case "web.fetch":
    case "web.crawl":
    case "web.inspect": {
      if (field) {
        // Field proposals carry an exact scope pin plus a path and method; scope resolution stays with CHANDRA and MONOLITH.
        if (!(FIELD_WEB_CAPABILITIES as readonly string[]).includes(capabilityId)) return "Field web assessment does not offer this action.";
        if (typeof parameters !== "object" || parameters === null || Array.isArray(parameters) || Object.keys(parameters).some(key => !FIELD_WEB_PARAMETER_KEYS.includes(key))) return "Invalid field web action parameters.";
        try { parseFieldWebParameters(parameters); } catch { return "Invalid field web action parameters."; }
        const fieldParameters = parameters as Record<string, unknown>;
        if (capabilityId === "web.inspect" && (fieldParameters.path !== "/" || fieldParameters.method !== "GET")) return "Invalid field web action parameters.";
        return field.scopeEntries.some(entry => entry.fixtureId === fieldParameters.fixtureId && entry.contentHash === fieldParameters.contentHash)
          ? null : "Invalid field web action parameters.";
      }
      return exactObject(parameters, ["fixtureId", "contentHash"]) && identifier(parameters.fixtureId) && digest(parameters.contentHash) &&
        (!isWebOperation(capabilityId) || !!resolveWebResource(parameters.fixtureId, parameters.contentHash as string, capabilityId))
        ? null : "Invalid assessment fixture.fetch parameters.";
    }
    case "account.read":
      try { parseAccountReadParameters(parameters); return null; } catch { return "Invalid approved account read proposal."; }
    case "control.inspect":
      try { parseControlInspectParameters(parameters); return null; } catch { return "Invalid approved control evidence proposal."; }
    case "mcp.invoke":
      try {
        return parseMcpInvokeParameters(parameters).inputs.every(pin => pin.runId === request.runId) ? null : "MCP inputs must match the current run.";
      } catch { return "Invalid reviewed MCP proposal."; }
    case "command.run":
      try {
        return parseCommandParameters(parameters).inputs.every(pin => pin.runId === request.runId) ? null : "Command inputs must match the current run.";
      } catch { return "Invalid reviewed command proposal."; }
    case "shell.run": {
      // A survey command runs only inside the worker this mission pinned; its text is the model's own line (ADR 0093).
      const shell = (() => { try { return parseShellParameters(parameters); } catch { return null; } })();
      if (shell === null) return "Invalid assessment shell.run parameters.";
      if (field?.python?.workerEnvironmentDigest !== shell.environmentDigest) return "Field shell.run must reference the pinned qualified worker of this mission.";
      return null;
    }
    case "python.run": {
      if (!(exactObject(parameters, ["scriptId", "scriptDigest", "environmentDigest"]) && identifier(parameters.scriptId) &&
          digest(parameters.scriptDigest) && digest(parameters.environmentDigest))) return "Invalid assessment python.run parameters.";
      // A field run may only execute a revision the host saved and inside the worker it pinned.
      if (field && !(field.python?.workerEnvironmentDigest === parameters.environmentDigest &&
          field.python?.scripts.some(script => script.scriptId === parameters.scriptId && script.digest === parameters.scriptDigest))) {
        return "Field python.run must reference a saved script and the pinned qualified worker of this mission.";
      }
      return null;
    }
    case "workspace.list":
      return exactObject(parameters, []) ? null : "Invalid assessment workspace.list parameters.";
    case "workspace.read":
      return exactObject(parameters, ["kind", "id", "digest", "start", "length"]) &&
        (parameters.kind === "script" || parameters.kind === "evidence") && identifier(parameters.id) && digest(parameters.digest) &&
        typeof parameters.start === "number" && Number.isSafeInteger(parameters.start) && parameters.start >= 0 && parameters.start <= 2 * 1024 * 1024 &&
        typeof parameters.length === "number" && Number.isSafeInteger(parameters.length) && parameters.length >= 1 && parameters.length <= 4096
        ? null : "Invalid assessment workspace.read parameters.";
    case "script.create":
    case "script.revise": {
      if (!exactObject(parameters, ["scriptId", "revision", "previousDigest", "purpose", "source", "inputs"]) ||
          !identifier(parameters.scriptId) || !Number.isSafeInteger(parameters.revision) ||
          !boundedText(parameters.purpose, 4096) || !boundedText(parameters.source, 64 * 1024) ||
          !Array.isArray(parameters.inputs) || parameters.inputs.length > 64 ||
          (capabilityId === "script.create" ? parameters.revision !== 1 || parameters.previousDigest !== null
            : typeof parameters.revision !== "number" || parameters.revision < 2 || !digest(parameters.previousDigest))) {
        return "Invalid assessment script revision parameters.";
      }
      if (new TextDecoder().decode(new TextEncoder().encode(parameters.source)) !== parameters.source) return "Invalid UTF-8 Python source.";
      const evidenceIds = new Set<string>();
      for (const pin of parameters.inputs) {
        if (!exactObject(pin, ["evidenceId", "runId", "contentHash"]) || !identifier(pin.evidenceId) ||
            pin.runId !== request.runId || !digest(pin.contentHash) || evidenceIds.has(pin.evidenceId)) {
          return "Invalid or repeated assessment script input pin.";
        }
        evidenceIds.add(pin.evidenceId);
      }
      if (field) {
        // A field script reads only acquisitions the host committed in this run, and extends the saved revisions.
        if (parameters.inputs.some((pin: { evidenceId: string; contentHash: string }) =>
          !field.python?.evidence.some(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash))) {
          return "Field script inputs must be acquisitions committed by this run.";
        }
        const python = field.python;
        if (capabilityId === "script.create" ? python?.scripts.some(script => script.scriptId === parameters.scriptId)
          : !python?.scripts.some(script => script.scriptId === parameters.scriptId && script.digest === parameters.previousDigest && script.revision === (parameters.revision as number) - 1)) {
          return "Field script revision must extend the saved revisions of this mission.";
        }
      }
      return null;
    }
    default:
      return "Unsupported assessment proposal capability.";
  }
}

/** Shared strict boundary for decoded provider replies and all HAL adapters. */
export function validateAssessmentStepOutput(candidate: unknown, request: HalDomainReasoningRequest): string | null {
  // A field survey step may also carry the mission report the model rewrote (ADR 0091); it is bounded separately.
  const base = candidate !== null && typeof candidate === "object" && !Array.isArray(candidate) ? candidate as Record<string, unknown> : {};
  const { assessmentReport, ...output } = base;
  if (!exactObject(output, ["syntheticMock", "message", "draftClaim", "capabilityProposals", "expansionRequests", "notes", "assessmentIntent", "assessmentRationale"]) ||
      typeof output.syntheticMock !== "boolean" || !boundedText(output.message, 4096) || !boundedText(output.assessmentRationale, 1024) ||
      output.draftClaim !== null || !Array.isArray(output.capabilityProposals) ||
      !Array.isArray(output.expansionRequests) || output.expansionRequests.length !== 0 ||
      !Array.isArray(output.notes) || output.notes.length > 8 || output.notes.some(note => !boundedText(note, 512))) {
    return "Invalid bounded assessment-step response fields.";
  }
  if (assessmentReport !== undefined && (request.assessmentStep === undefined || !parseMissionReport(assessmentReport).ok)) return "Invalid mission report.";
  const intent = output.assessmentIntent;
  if (intent !== "continue" && intent !== "done" && intent !== "seek-review") return "Invalid assessment-step intent.";
  if (output.capabilityProposals.length !== (intent === "continue" ? 1 : 0)) {
    return "Assessment-step continue requires exactly one proposal; terminal intents require none.";
  }
  const menu = request.assessmentStep?.menu;
  if (intent === "done" && menu && !menu.completionVerified) return "Assessment completion was not offered.";
  if (intent === "seek-review" && menu && menu.reviewOffered === false) return "Assessment review was not offered.";
  if (intent === "continue") {
    const proposal = output.capabilityProposals[0] as HalCapabilityProposal;
    const proposalError = validateAssessmentProposal(proposal, request);
    if (proposalError !== null) return proposalError;
    if (menu) {
      let boundParameters = proposal.parameters;
      if (proposal.capabilityId === "script.create" || proposal.capabilityId === "script.revise") {
        const { purpose: _purpose, source: _source, ...pins } = boundParameters;
        boundParameters = pins;
      } else if (proposal.capabilityId === "cognition.hypothesize") {
        const { probability: _probability, ...pins } = boundParameters;
        boundParameters = pins;
      } else if (proposal.capabilityId === "cognition.verify") {
        const { mcpConflictCount: _conflicts, mcpUnknownCount: _unknown, profileConclusion: _profileConclusion, ...pins } = boundParameters;
        boundParameters = pins;
      }
      // The command choice is offered with an empty line; the proposal carries the model's own text.
      const offeredPins = (value: Record<string, unknown>): Record<string, unknown> => { const { command: _command, ...pins } = value; return pins; };
      if (!menu.choices.some(choice => choice.capabilityId === proposal.capabilityId && (canonicalJson(offeredPins(choice.parameters)) === canonicalJson(offeredPins(boundParameters)) || fieldRequestVariant(choice.parameters, boundParameters) || freeFormRequest(choice, boundParameters)))) {
        return "Assessment proposal did not match an exact offered action.";
      }
    }
  }
  if (new TextEncoder().encode(canonicalJson(output)).byteLength > ASSESSMENT_REPLY_BYTES) return "Assessment-step response exceeded the byte limit.";
  return null;
}

/** A dedicated cognitive critic receives primary synthetic evidence and grants no capability. */
export function validateAssessmentCritiqueRequest(request: HalDomainReasoningRequest): string | null {
  if (request.assessmentCritiqueAttempt !== undefined && (!request.assessmentProfileReview || ![1, 2, 3].includes(request.assessmentCritiqueAttempt))) return "Invalid profile critic retry attempt.";
  if (request.assessmentCritique !== true || request.requestPurpose !== "sal-review" || request.assessmentStep !== undefined ||
      request.postDraft !== undefined || (request.messages?.length ?? 0) > 0 || !Array.isArray(request.allowedCapabilities) || request.allowedCapabilities.length !== 0 ||
      !identifier(request.missionId) || !identifier(request.runId) || !request.trustedFraming ||
      request.trustedFraming.domainId !== request.domainId || request.trustedFraming.domainRevision !== request.domainRevision ||
      request.trustedFraming.dcsVersion !== request.dcsVersion || request.trustedFraming.questionId !== request.questionId || !Array.isArray(request.untrustedEvidence) || request.untrustedEvidence.length > 6 ||
      new Set(request.untrustedEvidence.map(item => item.evidenceId)).size !== request.untrustedEvidence.length ||
      request.untrustedEvidence.some(item => !item.synthetic || (!["response", "mcp-result", "account-result", "control-evidence"].includes(item.artifactKind)) || item.trustClass !== "untrusted-artifact" || !identifier(item.evidenceId) || !digest(item.contentHash) || typeof item.rawContent !== "string" || sha256Digest(item.rawContent) !== item.contentHash)) {
    return "Cognitive critic requires independent framing, primary synthetic responses, and no capabilities.";
  }
  const primary = request.untrustedEvidence.filter(item => item.artifactKind === "response");
  const derived = request.untrustedEvidence.filter(item => item.artifactKind === "mcp-result");
  const profileEvidence = request.untrustedEvidence.filter(item => item.artifactKind === "account-result" || item.artifactKind === "control-evidence");
  if (Boolean(request.assessmentProfileReview) !== Boolean(profileEvidence.length)) return "Profile review requires explicitly authorized, pinned profile evidence.";
  if (request.assessmentProfileReview) {
    try {
      if (profileEvidence.length !== request.assessmentProfileReview.evidencePins.length) throw new Error("Unbound profile evidence.");
      readProfileInterpretation(request.assessmentProfileReview, profileEvidence);
    } catch { return "Profile critic evidence does not match the reviewed profile and exact receipt pins."; }
  }
  if (primary.length > 3 || derived.length > 1 || Boolean(request.assessmentMcpReview) !== Boolean(derived.length)) return "MCP review requires one explicitly authorized derived result.";
  if (derived.length) {
    try {
      const artifact = derived[0]!, pin = request.assessmentMcpReview!;
      if (!exactObject(pin, ["manifestDigest", "evidenceId", "contentHash"]) || !digest(pin.manifestDigest) ||
          pin.evidenceId !== artifact.evidenceId || pin.contentHash !== artifact.contentHash || primary.length !== 3) throw new Error("Review pin mismatch.");
      const result = parseMcpExecutionEvidence(JSON.parse(artifact.rawContent));
      const originals = result.inputs.map(input => {
        const source = primary.find(item => item.evidenceId === input.evidenceId && item.contentHash === input.contentHash && input.runId === request.runId);
        if (!source) throw new Error("Missing primary review evidence.");
        return source;
      });
      if (result.manifestDigest !== pin.manifestDigest || result.status !== "succeeded" ||
          canonicalJson(parseMcpResult(JSON.parse(result.stdout))) !== canonicalJson(expectedMcpResult(originals))) throw new Error("MCP review output mismatch.");
    } catch { return "MCP critic input is not the exact verified derived result of the primary review evidence."; }
  }
  return null;
}

function validateAdapterIdentity(identity: HalAdapterIdentity): void {
  if (!isNonEmptyString(identity.adapterId)) {
    throw new Error("HAL adapter requires a non-empty adapterId.");
  }
  if (!isNonEmptyString(identity.modelIdentity)) {
    throw new Error("HAL adapter requires a non-empty modelIdentity.");
  }
  if (identity.providerKind === "mock" && !identity.syntheticMock) {
    throw new Error("HAL mock adapter must declare syntheticMock: true.");
  }
  if (identity.providerKind === "provider" && identity.syntheticMock) {
    throw new Error("HAL provider adapter must declare syntheticMock: false.");
  }
}

function validateRequest(request: HalModelRequest): string | null {
  if (!isNonEmptyString(request.missionId)) {
    return "HAL request requires a non-empty missionId.";
  }

  if (request.mode === "conversation") {
    if (request.responseFormat !== undefined && request.responseFormat !== "json-object") return "Unsupported conversation response format.";
    if (!Array.isArray(request.messages) || request.messages.length === 0) {
      return "HAL conversation request requires at least one message.";
    }
    for (const msg of request.messages) {
      if (!isNonEmptyString(msg.content)) {
        return "HAL conversation messages must have non-empty content.";
      }
    }
    return null;
  }

  if (request.mode === "domain-reasoning") {
    if (!isNonEmptyString(request.runId)) {
      return "HAL domain-reasoning request requires a non-empty runId.";
    }
    if (
      !isNonEmptyString(request.domainId) ||
      !isNonEmptyString(request.domainRevision) ||
      !isNonEmptyString(request.dcsVersion) ||
      !isNonEmptyString(request.questionId)
    ) {
      return "HAL domain-reasoning request requires pinned domainId, domainRevision, dcsVersion, and questionId.";
    }
    if (request.assessmentStep !== undefined) return validateAssessmentStepRequest(request);
    if (request.assessmentCritique !== undefined) {
      const error = validateAssessmentCritiqueRequest(request);
      if (error !== null) return error;
    }
    const framing = request.trustedFraming;
    if (
      framing.domainId !== request.domainId ||
      framing.domainRevision !== request.domainRevision ||
      framing.dcsVersion !== request.dcsVersion ||
      framing.questionId !== request.questionId
    ) {
      return "HAL domain-reasoning trustedFraming pin does not match request pin.";
    }
    for (const item of request.untrustedEvidence) {
      if (item.trustClass !== "untrusted-artifact") {
        return `Evidence "${item.evidenceId}" must carry trustClass "untrusted-artifact".`;
      }
    }
    return null;
  }

  return "Unsupported HAL request mode.";
}

function validateCapabilityProposal(
  proposal: HalCapabilityProposal,
  request: HalModelRequest,
): string | null {
  if (!proposal || !isNonEmptyString(proposal.proposalId) || !isNonEmptyString(proposal.capabilityId)) {
    return "Capability proposal must include non-empty proposalId and capabilityId.";
  }
  if (proposal.missionId !== request.missionId) {
    return `Capability proposal "${proposal.proposalId}" targets foreign mission "${proposal.missionId}".`;
  }
  if (request.runId !== null && proposal.runId !== null && proposal.runId !== request.runId) {
    return `Capability proposal "${proposal.proposalId}" targets mismatched run "${proposal.runId}".`;
  }
  if (!isNonEmptyString(proposal.rationale)) {
    return `Capability proposal "${proposal.proposalId}" must include a rationale.`;
  }
  if (
    proposal.parameters === null ||
    typeof proposal.parameters !== "object" ||
    Array.isArray(proposal.parameters)
  ) {
    return `Capability proposal "${proposal.proposalId}" parameters must be a plain object.`;
  }
  return null;
}

function validateAdapterOutput(
  output: HalUntrustedOutput,
  identity: HalAdapterIdentity,
  request: HalModelRequest,
): string | null {
  if (!output || typeof output.syntheticMock !== "boolean") {
    return "HAL adapter output requires a boolean syntheticMock flag.";
  }
  if (identity.syntheticMock && !output.syntheticMock) {
    return "Mock HAL adapter emitted output with syntheticMock: false.";
  }
  if (!identity.syntheticMock && output.syntheticMock) {
    return "Provider HAL adapter emitted output with syntheticMock: true.";
  }
  if (request.mode === "domain-reasoning" && request.assessmentStep !== undefined) {
    return validateAssessmentStepOutput(output, request);
  }
  if (request.mode === "domain-reasoning" && request.assessmentCritique === true) {
    if (!exactObject(output, ["syntheticMock", "message", "draftClaim", "notes", "capabilityProposals", "expansionRequests"]) ||
        !boundedText(output.message, 1024) || output.draftClaim !== null || !Array.isArray(output.capabilityProposals) || output.capabilityProposals.length !== 0 ||
        !Array.isArray(output.expansionRequests) || output.expansionRequests.length !== 0 || !Array.isArray(output.notes) ||
        parseAssessmentCritique(output.notes, request.untrustedEvidence, request.assessmentProfileReview) === null) return "Invalid independent assessment critique.";
    return null;
  }
  if (typeof output.message !== "string" || (request.mode === "conversation" && !output.message.trim())) {
    return "HAL adapter output requires a string message and chat answers must be non-empty.";
  }
  if (!Array.isArray(output.capabilityProposals) || !Array.isArray(output.expansionRequests) || !Array.isArray(output.notes)) {
    return "HAL adapter output arrays (capabilityProposals, expansionRequests, notes) must be arrays.";
  }
  if (request.mode === "conversation" && request.responseFormat === "json-object") {
    try {
      const object = strictJson(output.message);
      if (!object || typeof object !== "object" || Array.isArray(object)) return "HAL did not return the requested JSON object.";
    } catch { return "HAL did not return one strict JSON object."; }
  }
  for (const proposal of output.capabilityProposals) {
    const err = validateCapabilityProposal(proposal, request);
    if (err !== null) {
      return err;
    }
  }
  return null;
}

/**
 * HAL model-independent cognitive runtime.
 *
 * Wraps any HalModelAdapter (deterministic mock in M0, real LLM providers in M1+).
 * Enforces identity/mock honesty, mission-scoped capability proposal boundaries,
 * and fail-closed error handling without performing persistence, policy enforcement,
 * or domain-specific reasoning itself.
 */
export class HalRuntime {
  private readonly adapter: HalModelAdapter;

  constructor(adapter: HalModelAdapter) {
    validateAdapterIdentity(adapter.identity);
    this.adapter = adapter;
  }

  get identity(): HalAdapterIdentity {
    return this.adapter.identity;
  }

  async execute(
    request: HalModelRequest,
    handlers?: HalStreamHandlers,
  ): Promise<HalAdapterResult> {
    const requestError = validateRequest(request);
    if (requestError !== null) {
      return {
        ok: false,
        adapterIdentity: this.adapter.identity,
        errorCode: "invalid-request",
        message: requestError,
        retryable: false,
        providerUsage: null,
        telemetry: null,
      };
    }

    if (handlers?.signal?.aborted) {
      return {
        ok: false,
        adapterIdentity: this.adapter.identity,
        errorCode: "cancelled",
        message: "Generation cancelled by operator.",
        retryable: false,
        providerUsage: null,
        telemetry: null,
      };
    }

    let result: HalAdapterResult;
    let streamedByAdapter = false;
    try {
      if (handlers && typeof this.adapter.stream === "function" &&
          !(request.mode === "domain-reasoning" && (request.assessmentStep !== undefined || request.assessmentCritique === true)) &&
          !(request.mode === "conversation" && request.responseFormat === "json-object")) {
        streamedByAdapter = true;
        result = await this.adapter.stream(request, {
          ...handlers,
          onDelta: text => { if (!handlers.signal?.aborted) handlers.onDelta(text); },
          ...(handlers.onThinking ? { onThinking: text => { if (!handlers.signal?.aborted) handlers.onThinking?.(text); } } : {}),
          ...(handlers.onProgress ? { onProgress: progress => { if (!handlers.signal?.aborted) handlers.onProgress?.(progress); } } : {}),
        });
      } else {
        result = await this.adapter.invoke(request,handlers?.signal,handlers?.onTool);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        adapterIdentity: this.adapter.identity,
        errorCode: handlers?.signal?.aborted ? "cancelled" : "adapter-error",
        message: handlers?.signal?.aborted ? "Generation cancelled by operator." : `HAL adapter execution threw an exception: ${detail}`,
        retryable: false,
        providerUsage: null,
        telemetry: null,
      };
    }

    if (
      !result?.adapterIdentity || typeof result.ok !== "boolean" ||
      result.adapterIdentity.adapterId !== this.adapter.identity.adapterId ||
      result.adapterIdentity.providerKind !== this.adapter.identity.providerKind ||
      result.adapterIdentity.modelIdentity !== this.adapter.identity.modelIdentity ||
      result.adapterIdentity.syntheticMock !== this.adapter.identity.syntheticMock
    ) {
      return {
        ok: false,
        adapterIdentity: this.adapter.identity,
        errorCode: "malformed-adapter-output",
        message: "HAL adapter returned an invalid result or mismatched identity.",
        retryable: false,
        providerUsage: null,
        telemetry: result?.telemetry ?? null,
      };
    }

    const cancelled = (): HalAdapterResult => ({
      ok: false, adapterIdentity: this.adapter.identity, errorCode: "cancelled",
      message: "Generation cancelled by operator.", retryable: false,
      providerUsage: result.providerUsage, telemetry: result.telemetry ?? null,
    });
    if (handlers?.signal?.aborted) return cancelled();
    if (!result.ok) {
      return result;
    }

    let outputError: string | null;
    try {
      outputError = validateAdapterOutput(result.output, this.adapter.identity, request);
      if (!outputError) canonicalJson(result.output);
    } catch {
      outputError = "HAL returned output that cannot be represented as finite JSON.";
    }
    if (outputError !== null) {
      return {
        ok: false,
        adapterIdentity: this.adapter.identity,
        errorCode: "malformed-adapter-output",
        message: outputError,
        retryable: false,
        providerUsage: result.providerUsage,
        telemetry: result.telemetry ?? null,
      };
    }

    if (handlers && !streamedByAdapter && result.output.message.length > 0) {
      handlers.onDelta(result.output.message);
      if (handlers.signal?.aborted) return cancelled();
    }

    return result;
  }
}
