import { randomBytes } from "node:crypto";
/**
 * M3.2B-3 generic bounded mathematical calculation interface.
 *
 * One explicit request names a registered implementation (`algorithmId`, optional
 * `version`) and supplies the data it runs on. The trusted registry resolves the
 * identity; the caller never supplies an implementation. Every computation runs
 * through the existing envelope builders (`computeMathPrimitive`,
 * `computeStatisticalOperation`), so algorithm identity and version, input
 * validation, computational bounds, deterministic behaviour, cancellation,
 * structured statuses, numerical boundaries, provenance, assumptions and
 * limitations are those of the registered mathematics, unchanged.
 *
 * Two ways to use it:
 *
 * - Inside an assessment run (`runRequestedCalculationsStep`): the operator
 *   supplies calculations with the run; they are computed, validated by CHANDRA
 *   and persisted as reasoning results of that run, so HAL and SAL receive them
 *   as validated deterministic data next to the evidence and reference material.
 * - As a calculation session (`commitCalculation`): a deterministic child run of a
 *   mission that persists the envelopes without invoking any model. Its results
 *   are stored records of the mission; they enter a later model context only when
 *   the same calculation is requested for that run (context inclusion is
 *   run-scoped, see ADR 0017).
 *
 * Nothing here interprets a measurement for a domain, assigns a probability to a
 * cybersecurity conclusion, grants target access or executes anything a model
 * asked for. Experimental statistical operations stay experimental: they require
 * an explicit operator-supplied parameter origin and are never calibrated here.
 */
import {
  type AuditRecord,
  type EvidenceId,
  type EvidenceReference,
  type EvidenceRecord,
  type FailureDetail,
  type FoundationalReasoningRecord,
  type IsoTimestamp,
  type LocatorSyntax,
  type MissionFamily,
  type MissionId,
  type PinnedRunSettings,
  type ReasoningResultEnvelope,
  type RunId,
  type RunRecord,
  type RunState,
  type ValidationIssue,
  deriveStableId,
  evidenceReferenceFromRecord,
  hashCanonicalValue,
  isNonEmptyString,
  isTerminalRunState,
} from "../contracts/index.ts";
import type { ReasoningRecordSetValidationDecision } from "../chandra/index.ts";
import type { ChandraSupervisor } from "../chandra/supervisor.ts";
import { MonolithPersistenceError, type MonolithStore } from "../monolith/index.ts";
import {
  computeMathPrimitive,
  computeStatisticalOperation,
  type HeuristicRegistry,
  type MathPrimitive,
  type StatisticalOperation,
  type ParameterSource,
} from "../reasoning/index.ts";
import { commitHeuristicEvaluation, HeuristicWorkflowError } from "./heuristic-workflow.ts";

/** Domain label of calculation sessions; not a registered analysis domain. */
export const CALCULATION_DOMAIN_ID = "operator-calculation";
export const CALCULATION_DOMAIN_REVISION = "m3.2b-3";
export const CALCULATION_DCS_VERSION = "operator-calculation";
/** Upper bound on calculations per request; work stays bounded and auditable. */
export const MAX_CALCULATIONS_PER_REQUEST = 16;
const MAX_SESSION_ID_ATTEMPTS = 8;

export type CalculationWorkflowErrorCode =
  | "invalid-request"
  | "mission-not-found"
  | "capability-denied"
  | "transition-denied"
  | "validation-rejected"
  | "calculation-rejected";

export class CalculationWorkflowError extends Error {
  readonly code: CalculationWorkflowErrorCode;
  readonly runId: RunId | null;
  readonly issues: readonly ValidationIssue[];

  constructor(
    code: CalculationWorkflowErrorCode,
    message: string,
    extra: { runId?: RunId | null; issues?: readonly ValidationIssue[] } = {},
  ) {
    super(message);
    this.name = "CalculationWorkflowError";
    this.code = code;
    this.runId = extra.runId ?? null;
    this.issues = extra.issues ?? [];
  }
}

/**
 * Origin of every parameter of an experimental statistical operation. Empirical
 * estimation from records is not available in this increment (M3.2C), so it is
 * not an accepted origin here.
 */
export interface CalculationParameterSource {
  readonly kind: "operator-supplied";
  readonly source: string;
}

/** One explicit request to compute a registered implementation on supplied data. */
export interface CalculationRequest {
  readonly algorithmId: string;
  /** Null selects the algorithm when exactly one version of it is registered. */
  readonly version: string | null;
  readonly input: unknown;
  /** Mandatory for experimental statistical operations; ignored for primitives. */
  readonly parameterSource?: CalculationParameterSource;
  /** Evidence of the run the calculation is about; it must be admitted to that run. */
  readonly evidenceIds?: readonly EvidenceId[];
}

export type CalculationResolution =
  | { readonly ok: true; readonly kind: "math-primitive"; readonly primitive: MathPrimitive }
  | { readonly ok: true; readonly kind: "statistical-operation"; readonly operation: StatisticalOperation }
  | {
      readonly ok: false;
      readonly code: "algorithm-not-found" | "version-ambiguous" | "version-not-found" | "parameter-source-required" | "invalid-parameter-source";
      readonly message: string;
    };

export type CalculationOutcome =
  | { readonly ok: true; readonly envelope: ReasoningResultEnvelope }
  | { readonly ok: false; readonly code: string; readonly message: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && Array.isArray(value) === false;
}

/** Structural validation of a request that arrived as data (CLI, web, API). */
export function parseCalculationRequest(value: unknown): CalculationRequest {
  if (!isPlainObject(value)) {
    throw new CalculationWorkflowError("invalid-request", "A calculation request must be an object.");
  }
  const allowed = new Set(["algorithmId", "version", "input", "parameterSource", "evidenceIds"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new CalculationWorkflowError("invalid-request", `Unknown calculation request key "${key}".`);
    }
  }
  const { algorithmId, version, input, parameterSource, evidenceIds } = value;
  if (!isNonEmptyString(algorithmId)) {
    throw new CalculationWorkflowError("invalid-request", "A calculation request requires a non-empty algorithmId.");
  }
  if (version !== null && version !== undefined && !isNonEmptyString(version)) {
    throw new CalculationWorkflowError("invalid-request", "version must be a non-empty string or null.");
  }
  let parsedSource: CalculationParameterSource | undefined;
  if (parameterSource !== undefined && parameterSource !== null) {
    if (
      !isPlainObject(parameterSource) ||
      parameterSource["kind"] !== "operator-supplied" ||
      !isNonEmptyString(parameterSource["source"])
    ) {
      throw new CalculationWorkflowError(
        "invalid-request",
        'parameterSource must be { kind: "operator-supplied", source } with a non-empty source; parameters have no default origin.',
      );
    }
    parsedSource = { kind: "operator-supplied", source: parameterSource["source"] };
  }
  let parsedEvidence: readonly EvidenceId[] | undefined;
  if (evidenceIds !== undefined && evidenceIds !== null) {
    if (!Array.isArray(evidenceIds) || evidenceIds.some((id) => !isNonEmptyString(id))) {
      throw new CalculationWorkflowError("invalid-request", "evidenceIds must be an array of non-empty evidence ids.");
    }
    parsedEvidence = [...new Set(evidenceIds)] as readonly EvidenceId[];
  }
  return {
    algorithmId,
    version: version === undefined ? null : (version as string | null),
    input: input === undefined ? null : input,
    ...(parsedSource !== undefined ? { parameterSource: parsedSource } : {}),
    ...(parsedEvidence !== undefined ? { evidenceIds: parsedEvidence } : {}),
  };
}

/** Shared run input contract. Validate the entire batch before starting a mission. */
export function parseCalculationBatch(value: unknown, registry?: HeuristicRegistry): readonly CalculationRequest[] {
  const list = Array.isArray(value) ? value : [value];
  if (list.length > MAX_CALCULATIONS_PER_REQUEST) {
    throw new CalculationWorkflowError("invalid-request", `At most ${MAX_CALCULATIONS_PER_REQUEST} calculations per request; received ${list.length}.`);
  }
  return list.map((item) => {
    const request = parseCalculationRequest(item);
    if (!isPlainObject(item) || !("input" in item)) {
      throw new CalculationWorkflowError("invalid-request", "Each calculation requires input.");
    }
    if (registry) {
      const resolved = resolveCalculation(registry, request);
      if (!resolved.ok) throw new CalculationWorkflowError("invalid-request", resolved.message);
      if (resolved.kind === "statistical-operation" && !request.parameterSource) {
        throw new CalculationWorkflowError("invalid-request", `${request.algorithmId} requires an operator-supplied parameterSource.`);
      }
    }
    return request;
  });
}

/** Resolve a request against the trusted registry. Nothing is executed here. */
export function resolveCalculation(registry: HeuristicRegistry, request: CalculationRequest): CalculationResolution {
  const algorithmId = request.algorithmId;
  if (request.version !== null) {
    const primitive = registry.resolveMathPrimitive(algorithmId, request.version);
    if (primitive !== null) return { ok: true, kind: "math-primitive", primitive };
    const operation = registry.resolveStatisticalOperation(algorithmId, request.version);
    if (operation !== null) return { ok: true, kind: "statistical-operation", operation };
    return {
      ok: false,
      code: "version-not-found",
      message: `No registered implementation carries identity "${algorithmId}@${request.version}".`,
    };
  }
  const primitives = registry.listMathPrimitives().filter((identity) => identity.algorithmId === algorithmId);
  const operations = registry.listStatisticalOperations().filter((identity) => identity.algorithmId === algorithmId);
  const held = [...primitives.map((identity) => ({ kind: "math-primitive" as const, ...identity })), ...operations.map((identity) => ({ kind: "statistical-operation" as const, ...identity }))];
  if (held.length === 0) {
    return { ok: false, code: "algorithm-not-found", message: `No registered implementation carries identity "${algorithmId}".` };
  }
  if (held.length > 1) {
    return {
      ok: false,
      code: "version-ambiguous",
      message: `"${algorithmId}" is registered in ${held.length} versions (${held.map((identity) => identity.version).join(", ")}); name the version explicitly.`,
    };
  }
  const only = held[0];
  return only?.kind === "math-primitive"
    ? { ok: true, kind: "math-primitive", primitive: registry.resolveMathPrimitive(algorithmId, only.version) as MathPrimitive }
    : { ok: true, kind: "statistical-operation", operation: registry.resolveStatisticalOperation(algorithmId, only?.version ?? "") as StatisticalOperation };
}

export interface CalculationExecutionContext {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly missionFamily?: MissionFamily | null;
  readonly evidenceRefs?: readonly EvidenceReference[];
  readonly recordedAt: IsoTimestamp;
  readonly signal?: AbortSignal;
}

/**
 * Compute one request through the registered implementation. The envelope is the
 * result: a status other than `computed` (invalid input, bound exceeded,
 * cancelled) is an honest record, not an exception.
 */
export function calculate(
  registry: HeuristicRegistry,
  request: CalculationRequest,
  context: CalculationExecutionContext,
): CalculationOutcome {
  const resolution = resolveCalculation(registry, request);
  if (!resolution.ok) return resolution;
  const shared = {
    missionId: context.missionId,
    runId: context.runId,
    domainId: context.domainId,
    ...(context.missionFamily === undefined || context.missionFamily === null ? {} : { missionFamily: context.missionFamily }),
    evidenceRefs: context.evidenceRefs ?? [],
    recordedAt: context.recordedAt,
    ...(context.signal !== undefined ? { signal: context.signal } : {}),
  };
  if (resolution.kind === "math-primitive") {
    return {
      ok: true,
      envelope: computeMathPrimitive(resolution.primitive, request.input, shared),
    };
  }
  const source = request.parameterSource;
  if (source === undefined) {
    return {
      ok: false,
      code: "parameter-source-required",
      message: `"${request.algorithmId}" is an experimental statistical operation: every parameter needs an explicit operator-supplied origin (parameterSource { kind: "operator-supplied", source }); parameters have no default origin and empirical estimation is not available in this increment.`,
    };
  }
  if (source.kind !== "operator-supplied" || !isNonEmptyString(source.source)) {
    return {
      ok: false,
      code: "invalid-parameter-source",
      message: "parameterSource must be { kind: \"operator-supplied\", source } with a non-empty source.",
    };
  }
  return {
    ok: true,
    envelope: computeStatisticalOperation(resolution.operation, request.input, {
      ...shared,
      parameterSource: source as ParameterSource,
    }),
  };
}

/** Default locator of a whole cited artifact, following the knowledge-session convention. */
function defaultLocator(locatorSyntax: LocatorSyntax): "" | "L1" {
  return locatorSyntax === "json-pointer" ? "" : "L1";
}

function evidenceRefsFor(
  request: CalculationRequest,
  scopedEvidence: readonly EvidenceRecord[],
  locatorSyntax: LocatorSyntax,
): { refs: EvidenceReference[]; missing: EvidenceId[] } {
  const byId = new Map(scopedEvidence.map((record) => [record.evidenceId, record] as const));
  const refs: EvidenceReference[] = [];
  const missing: EvidenceId[] = [];
  for (const evidenceId of request.evidenceIds ?? []) {
    const stored = byId.get(evidenceId);
    if (stored === undefined) {
      missing.push(evidenceId);
      continue;
    }
    refs.push(evidenceReferenceFromRecord(stored, defaultLocator(locatorSyntax), "calculation-subject"));
  }
  return { refs, missing };
}

// ---------------------------------------------------------------------------
// Inside an assessment run
// ---------------------------------------------------------------------------

export interface RequestedCalculationsStepInput {
  readonly missionFamily?: MissionFamily | null;
  readonly store: MonolithStore;
  readonly supervisor: ChandraSupervisor;
  readonly heuristicRegistry: HeuristicRegistry;
  /** The running run that produces the records. */
  readonly run: RunRecord;
  readonly domainId: string;
  readonly locatorSyntax: LocatorSyntax;
  /** Evidence committed to the run (mission-scoped). */
  readonly evidence: readonly EvidenceRecord[];
  readonly calculations: readonly CalculationRequest[];
  readonly now: IsoTimestamp;
}

export interface RequestedCalculationsStepResult {
  /** `none`: nothing was requested. `partial`: some requests did not resolve and were skipped. */
  readonly state: "none" | "recorded" | "partial" | "rejected" | "failed";
  readonly outcomes: readonly CalculationOutcome[];
  /** Envelopes CHANDRA accepted and MONOLITH stored. */
  readonly persisted: readonly ReasoningResultEnvelope[];
  /** CHANDRA decision code of a rejected record set. */
  readonly code: string | null;
  readonly reason: string | null;
}

/** One operator-requested calculation batch, as the runtime connectivity record describes it. */
export interface CalculationBatchAuditInput {
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly requested: number;
  readonly outcomes: readonly CalculationOutcome[];
  readonly persisted: readonly ReasoningResultEnvelope[];
  /** Present when CHANDRA rejected the record set; nothing was persisted then. */
  readonly rejected?: { readonly code: string; readonly reason: string };
}

/**
 * Runtime connectivity record of one operator-requested calculation batch (M3.2B-3): the
 * resolved, computed and persisted stages of every mathematical operation it named. Inclusion
 * in a model context is recorded by the AE-35 snapshot and the participation audit; a model
 * mentioning a result is recorded there too. Both entry points (inside an assessment run and
 * as a calculation session) write this record, so the two are inspectable the same way.
 * Follows the audit id scheme of the CHANDRA supervisor with its own reason code.
 */
export function calculationRequestAudit(batch: CalculationBatchAuditInput, decidedAt: IsoTimestamp): AuditRecord {
  const { missionId, runId, domainId, outcomes, persisted } = batch;
  const action = `calculation-request:${domainId}`;
  const computed = persisted.filter((envelope) => envelope.status === "computed").length;
  const uncomputed = persisted.length - computed;
  const unresolved = outcomes.filter((outcome) => !outcome.ok).length;
  const rejected = batch.rejected;
  return {
    auditId: deriveStableId("aud", [
      missionId,
      runId,
      "validation",
      action,
      rejected === undefined ? "allow" : "deny",
      rejected === undefined ? "calculation-request-recorded" : "calculation-records-rejected",
      decidedAt,
      randomBytes(16).toString("hex"),
    ]) as AuditRecord["auditId"],
    missionId,
    runId,
    category: "validation",
    action,
    decision: rejected === undefined ? "allow" : "deny",
    reasonCode: rejected === undefined ? "calculation-request-recorded" : "calculation-records-rejected",
    reason:
      rejected !== undefined
        ? `CHANDRA rejected the requested calculation batch of run "${runId}" (${rejected.code}): ${rejected.reason} No result was persisted; the assessment of the run is unaffected.`
        : `Requested calculation batch for run "${runId}": ${computed} computed and ${uncomputed} uncomputed result(s) persisted; ${unresolved} request(s) did not resolve and were skipped.`,
    decidedAt,
    metadata: {
      domainId,
      requested: batch.requested,
      resolved: outcomes.filter((outcome) => outcome.ok).length,
      persisted: persisted.length,
      computed,
      uncomputed,
      unresolved,
      resultIds: persisted.map((envelope) => envelope.resultId).join(","),
      algorithmIds: [...new Set(persisted.map((envelope) => `${envelope.algorithm.algorithmId}@${envelope.algorithm.version}`))].join(","),
      ...(rejected !== undefined ? { chandraCode: rejected.code } : {}),
    },
  };
}

/**
 * A numeric digest identifies the computation, but equal inputs can be
 * attributed to different evidence or posterior parameter origins. Keep any
 * existing record on its original ID, including on resume. For a new batch
 * choose that ID deterministically, independently of request order.
 */
function identifyBatchResults(outcomes: CalculationOutcome[], store: MonolithStore): ReasoningResultEnvelope[] {
  const attribution = (record: ReasoningResultEnvelope) => hashCanonicalValue([
    record.inputRefs, record.evidenceRefs,
    record.uncertainty.mode === "experimental" ? record.uncertainty.provenance ?? null : null,
  ]);
  const owners = new Map<string, string>();
  const stored = new Set<string>();
  for (const outcome of outcomes) {
    if (!outcome.ok) continue;
    const { missionId, resultId } = outcome.envelope;
    if (!owners.has(resultId)) {
      const prior = store.getReasoningRecord(missionId, resultId);
      if (prior?.kind === "reasoning-result") {
        owners.set(resultId, attribution(prior));
        stored.add(resultId);
      }
    }
    const key = attribution(outcome.envelope);
    const owner = owners.get(resultId);
    if (owner === undefined || (!stored.has(resultId) && key < owner)) owners.set(resultId, key);
  }
  const unique = new Map<string, ReasoningResultEnvelope>();
  outcomes.forEach((outcome, index) => {
    if (!outcome.ok) return;
    let { envelope } = outcome;
    const key = attribution(envelope);
    if (owners.get(envelope.resultId) !== key) {
      envelope = { ...envelope, resultId: deriveStableId("rres", [envelope.resultId, key]) };
      outcomes[index] = { ok: true, envelope };
    }
    if (!unique.has(envelope.resultId)) unique.set(envelope.resultId, envelope);
  });
  return [...unique.values()];
}

/**
 * Compute, validate and persist the calculations an operator requested for a run.
 *
 * Failure policy follows the reasoning producer: a request that does not resolve
 * (unknown identity, missing parameter origin, evidence not admitted to the run)
 * is recorded and skipped; envelopes are persisted whatever their status; a
 * record set CHANDRA rejects is never persisted and the run continues; only a
 * MONOLITH persistence error is rethrown for the runner's persistence-failure path.
 */
export function runRequestedCalculationsStep(input: RequestedCalculationsStepInput): RequestedCalculationsStepResult {
  if (input.calculations.length === 0) {
    return { state: "none", outcomes: [], persisted: [], code: null, reason: null };
  }
  const { run } = input;
  const missionId = run.missionId;
  const runId = run.runId;
  const missionFamily = input.missionFamily ?? null;

  const outcomes: CalculationOutcome[] = [];
  let skipped = 0;
  for (const request of input.calculations) {
    const { refs, missing } = evidenceRefsFor(request, input.evidence, input.locatorSyntax);
    if (missing.length > 0) {
      skipped += 1;
      outcomes.push({
        ok: false,
        code: "evidence-not-admitted",
        message: `Evidence ${missing.map((id) => `"${id}"`).join(", ")} is not admitted to run "${runId}"; the calculation was not performed.`,
      });
      continue;
    }
    const outcome = calculate(input.heuristicRegistry, request, {
      missionId,
      runId,
      domainId: input.domainId,
      missionFamily,
      evidenceRefs: refs,
      recordedAt: input.now,
    });
    outcomes.push(outcome);
    if (!outcome.ok) {
      skipped += 1;
      continue;
    }
  }

  const envelopes = identifyBatchResults(outcomes, input.store);
  if (envelopes.length === 0) {
    return { state: skipped > 0 ? "failed" : "none", outcomes, persisted: [], code: null, reason: null };
  }
  try {
    commitHeuristicEvaluation({
      store: input.store,
      supervisor: input.supervisor,
      currentRun: run,
      records: envelopes as readonly FoundationalReasoningRecord[],
      scopedEvidence: input.evidence,
      locatorSyntax: input.locatorSyntax,
      now: input.now,
      onDecision: (decision) => {
        input.store.recordAudit(decision.audit);
      },
    });
  } catch (error) {
    if (error instanceof HeuristicWorkflowError) {
      return { state: "rejected", outcomes, persisted: [], code: error.decision.code, reason: error.message };
    }
    if (error instanceof MonolithPersistenceError) throw error;
    throw error;
  }
  return {
    state: skipped > 0 ? "partial" : "recorded",
    outcomes,
    persisted: envelopes,
    code: null,
    reason: null,
  };
}

// ---------------------------------------------------------------------------
// Calculation session (no model)
// ---------------------------------------------------------------------------

export interface CalculationSessionRequest {
  readonly missionId: MissionId;
  readonly operatorId: string;
  /** Domain label recorded on the session; defaults to "operator-calculation". */
  readonly domainId?: string;
  readonly questionId: string;
  readonly calculations: readonly CalculationRequest[];
  readonly locatorSyntax: LocatorSyntax;
  readonly signal?: AbortSignal;
}

export interface CalculationCommitResult {
  readonly missionId: MissionId;
  readonly runId: RunId;
  /** One outcome per requested calculation, in request order. */
  readonly outcomes: readonly CalculationOutcome[];
  /** Envelopes CHANDRA accepted and MONOLITH stored (unique result identities). */
  readonly persisted: readonly ReasoningResultEnvelope[];
  readonly recorded: number;
}

function createCalculationRun(input: {
  readonly runId: RunId;
  readonly missionId: MissionId;
  readonly parentRunId: RunId | null;
  readonly domainId: string;
  readonly questionId: string;
  readonly limits: PinnedRunSettings["limits"];
  readonly now: IsoTimestamp;
}): RunRecord {
  const pinned: PinnedRunSettings = {
    domainId: input.domainId,
    domainRevision: CALCULATION_DOMAIN_REVISION,
    dcsVersion: CALCULATION_DCS_VERSION,
    questionId: input.questionId,
    limits: input.limits,
    // A calculation session invokes no capability and no model: it only persists records.
    allowedCapabilities: [],
    effectiveSettingsHash: hashCanonicalValue({
      domainId: input.domainId,
      domainRevision: CALCULATION_DOMAIN_REVISION,
      dcsVersion: CALCULATION_DCS_VERSION,
      questionId: input.questionId,
      limits: input.limits,
      allowedCapabilities: [],
    }),
  };
  return {
    runId: input.runId,
    missionId: input.missionId,
    parentRunId: input.parentRunId,
    state: "pending",
    pinned,
    createdAt: input.now,
    updatedAt: input.now,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
  };
}

function transitionRun(
  store: MonolithStore,
  supervisor: ChandraSupervisor,
  run: RunRecord,
  toState: RunState,
  reasonCode: string,
  reason: string,
  now: IsoTimestamp,
  failure?: FailureDetail,
): RunRecord {
  const authorization = supervisor.authorizeRunTransition({ missionId: run.missionId, run, toState, reasonCode, reason, now });
  if (!authorization.allowed) {
    store.recordAudit(authorization.audit);
    throw new CalculationWorkflowError(
      "transition-denied",
      `CHANDRA denied session transition "${run.state}" -> "${toState}" for run "${run.runId}" (${authorization.code}): ${authorization.reason}`,
      { runId: run.runId },
    );
  }
  return store.commitAuthorizedTransition({ transition: authorization.transition, ...(failure === undefined ? {} : { failure }) }).run;
}

function requestIssues(request: CalculationSessionRequest): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isNonEmptyString(request.missionId)) issues.push({ code: "invalid-request", message: "missionId is required." });
  if (!isNonEmptyString(request.operatorId)) issues.push({ code: "invalid-request", message: "operatorId is required." });
  if (!isNonEmptyString(request.questionId)) issues.push({ code: "invalid-request", message: "questionId is required." });
  if (!Array.isArray(request.calculations) || request.calculations.length === 0) {
    issues.push({ code: "invalid-request", message: "At least one calculation is required." });
  } else if (request.calculations.length > MAX_CALCULATIONS_PER_REQUEST) {
    issues.push({ code: "invalid-request", message: `At most ${MAX_CALCULATIONS_PER_REQUEST} calculations per request; received ${request.calculations.length}.` });
  }
  if (request.locatorSyntax !== "json-pointer" && request.locatorSyntax !== "line-range") {
    issues.push({ code: "invalid-request", message: 'locatorSyntax must be "json-pointer" or "line-range".' });
  }
  return issues;
}

/**
 * Validate and persist one operator calculation batch as a calculation-session run.
 *
 * Failures before step 4 (invalid request, unknown mission, denied persistence,
 * evidence not found) leave no trace. A record set CHANDRA rejects closes the
 * session as `failed` and persists no record; the CHANDRA deny audit remains
 * inspectable. Requests that do not resolve are reported, not persisted.
 */
export function commitCalculation(input: {
  readonly store: MonolithStore;
  readonly supervisor: ChandraSupervisor;
  readonly registry: HeuristicRegistry;
  readonly request: CalculationSessionRequest;
  readonly runId: RunId;
  readonly now: IsoTimestamp;
}): CalculationCommitResult {
  const { store, supervisor, registry, request, now } = input;
  let runId = input.runId;
  const missionId = request.missionId;

  // 1. Request shape.
  const shapeIssues = requestIssues(request);
  if (shapeIssues.length > 0) {
    throw new CalculationWorkflowError(
      "invalid-request",
      `Invalid calculation request for mission "${missionId}" (${shapeIssues.length} issue(s)): ${shapeIssues.map((issue) => issue.message).join(" ")}`,
      { issues: shapeIssues },
    );
  }

  // 2. Mission boundary and CHANDRA authorization of local persistence.
  const mission = store.getMission(missionId);
  if (!mission) {
    throw new CalculationWorkflowError("mission-not-found", `Mission "${missionId}" was not found.`);
  }
  const persistCapability = supervisor.authorizeCapability({ missionId, runId: null, capability: "persistence.local", now });
  if (!persistCapability.allowed) {
    if (supervisor.getPolicy().missionId === missionId) store.recordAudit(persistCapability.audit);
    throw new CalculationWorkflowError(
      "capability-denied",
      `CHANDRA denied local persistence for mission "${missionId}" (${persistCapability.reasonCode}): ${persistCapability.reason}`,
    );
  }

  // 3. Cited evidence resolves before a session exists.
  const cited = [...new Set(request.calculations.flatMap((calculation) => [...(calculation.evidenceIds ?? [])]))];
  const evidenceById = new Map<EvidenceId, EvidenceRecord>();
  for (const evidenceId of cited) {
    const stored = store.getEvidence(missionId, evidenceId);
    if (!stored) {
      throw new CalculationWorkflowError(
        "invalid-request",
        `Evidence "${evidenceId}" was not found in mission "${missionId}".`,
      );
    }
    evidenceById.set(evidenceId, stored);
  }

  // 4. Open the session run (child of the latest terminal run of the mission).
  const domainId = request.domainId ?? CALCULATION_DOMAIN_ID;
  const terminalRuns = store.listRuns(missionId).filter((run) => isTerminalRunState(run.state));
  const sessionInput = {
    missionId,
    parentRunId: terminalRuns.at(-1)?.runId ?? null,
    domainId,
    questionId: request.questionId,
    limits: supervisor.getPolicy().limits,
    now,
  };
  let sessionRun: RunRecord | null = null;
  for (let attempt = 0; sessionRun === null; attempt += 1) {
    if (attempt >= MAX_SESSION_ID_ATTEMPTS) {
      throw new CalculationWorkflowError(
        "transition-denied",
        `Could not open a calculation session run for mission "${missionId}": every candidate run id already exists.`,
        { runId: null },
      );
    }
    const candidate = createCalculationRun({ runId, ...sessionInput });
    try {
      store.createRun(candidate);
      sessionRun = candidate;
    } catch (error) {
      if (!(error instanceof MonolithPersistenceError) || error.code !== "run-already-exists") throw error;
      runId = `${input.runId}-${attempt + 2}` as RunId;
    }
  }
  const runningSession = transitionRun(
    store,
    supervisor,
    sessionRun,
    "running",
    "calculation-session-opened",
    `Calculation session opened for operator "${request.operatorId}".`,
    now,
  );

  // 5. Link the cited evidence to the session and compute.
  for (const stored of evidenceById.values()) {
    store.ingestEvidence(missionId, runId, { ...stored, runId });
  }
  const scopedEvidence = store.listEvidence(missionId, runId);
  const outcomes: CalculationOutcome[] = [];
  let decision: ReasoningRecordSetValidationDecision | null = null;
  try {
    for (const calculation of request.calculations) {
      const { refs, missing } = evidenceRefsFor(calculation, scopedEvidence, request.locatorSyntax);
      if (missing.length > 0) {
        outcomes.push({
          ok: false,
          code: "evidence-not-admitted",
          message: `Evidence ${missing.map((id) => `"${id}"`).join(", ")} could not be linked to run "${runId}"; the calculation was not performed.`,
        });
        continue;
      }
      const outcome = calculate(registry, calculation, {
        missionId,
        runId,
        domainId,
        missionFamily: mission.missionFamily ?? null,
        evidenceRefs: refs,
        recordedAt: now,
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
      });
      outcomes.push(outcome);
    }
    const envelopes = identifyBatchResults(outcomes, store);
    if (envelopes.length === 0) {
      const failures = outcomes
        .filter((outcome): outcome is Extract<CalculationOutcome, { ok: false }> => !outcome.ok)
        .map((outcome) => `[${outcome.code}] ${outcome.message}`);
      throw new CalculationWorkflowError(
        "calculation-rejected",
        `No calculation of the batch resolved to a registered implementation for run "${runId}".${failures.length > 0 ? ` ${failures.join(" ")}` : ""}`,
        { runId },
      );
    }

    // 6. CHANDRA validates the record set; the decision is audited.
    const runs = store.listRuns(missionId);
    decision = supervisor.validateReasoningRecordSet({
      records: envelopes as readonly FoundationalReasoningRecord[],
      currentRun: runningSession,
      lookupRun: (candidateRunId) => runs.find((candidate) => candidate.runId === candidateRunId) ?? null,
      knownNodes: store.getReasoningNodeIndex(missionId),
      // A calculation session records deterministic envelopes only; no model-generated records exist.
      modelOriginatedNodeIds: new Set<string>(),
      scopedEvidence,
      locatorSyntax: request.locatorSyntax,
      now,
    });
    store.recordAudit(decision.audit);
    if (!decision.valid) {
      throw new CalculationWorkflowError(
        "validation-rejected",
        `CHANDRA rejected the calculation batch for run "${runId}" (${decision.code}): ${decision.reason}`,
        { runId, issues: decision.issues },
      );
    }

    // 7. Atomic persistence inside MONOLITH, then close the session.
    const persisted = store.recordReasoningRecords({ missionId, runId, records: decision.records });
    transitionRun(
      store,
      supervisor,
      runningSession,
      "completed",
      "calculation-session-completed",
      `Calculation session recorded ${persisted.recorded.length} reasoning result(s) (${persisted.alreadyRecorded} identical re-derivation(s) ignored).`,
      now,
    );
    // 8. Runtime connectivity record: the session computed and persisted stages.
    store.recordAudit(
      calculationRequestAudit({ missionId, runId, domainId, requested: request.calculations.length, outcomes, persisted: envelopes }, now),
    );
    return { missionId, runId, outcomes, persisted: envelopes, recorded: persisted.recorded.length };
  } catch (error) {
    const reasonCode =
      error instanceof CalculationWorkflowError
        ? error.code
        : "persistence-failed";
    const message = error instanceof Error ? error.message : String(error);
    try {
      transitionRun(store, supervisor, runningSession, "failed", reasonCode, message, now, {
        code: reasonCode,
        message,
        stage: "calculation-persistence",
        retryable: false,
        resumable: false,
        occurredAt: now,
      });
    } catch {
      // Storage itself is unavailable: the caller re-throws the original error.
    }
    throw error;
  }
}
