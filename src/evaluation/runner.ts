import { checkedReferences } from "../knowledge/interoperability.ts";
import { artifactTechnologies } from "../knowledge/technologies.ts";
/**
 * Offline evaluation runner (M3.2B-3).
 *
 * Runs experimental comparison conditions over an offline labelled dataset in a
 * store that is separate from operator missions:
 *
 *   A  underlying model, minimal task instruction (baseline)
 *   B  underlying model + reviewed reference material (baseline, Odyssey's ranking)
 *   C  Odyssey HAL with reviewed knowledge
 *   D  Odyssey HAL + dataset-declared deterministic calculations
 *   E  Odyssey HAL + SAL independent review
 *
 * Invariants:
 *   - Preflight checks label vocabulary. Expected answers never enter prompt
 *     construction. The scorer compares them only after recording the outputs.
 *   - One mission per case, condition and repeat, so no condition can see another
 *     condition's records (mission isolation is MONOLITH's own rule).
 *   - Every model request is captured (deep copy) before it is sent, so label
 *     isolation and context composition can be audited from real request bodies.
 *   - Conditions run sequentially and never in parallel (bounded provider load).
 *   - Failures, refusals (as unparsable text) and rejected outputs are recorded,
 *     never dropped.
 *   - Nothing here trains, calibrates or promotes anything.
 */

import type {
  ContextBudgetConfiguration,
  ContextLimits,
  EvaluationCaseResult,
  EvaluationCaseStatus,
  EvaluationConditionId,
  EvaluationConditionSpec,
  EvaluationKnowledgeEntry,
  EvaluationRequestRecord,
  EvaluationReport,
  EvaluationSalObservation,
  EvaluationSplit,
  EvaluationTokenSource,
  EvaluationTokenUsage,
  IsoTimestamp,
  KnowledgeReferenceSourceProvider,
  SalReviewRecord,
  UsageRecord,
} from "../contracts/index.ts";
import {
  EVALUATION_CONDITIONS,
  EVALUATION_LIMITATIONS,
  EVALUATION_METHOD,
  EVALUATION_REPORT_SCHEMA,
  isEvaluationConditionId,
} from "../contracts/index.ts";
import { estimateStructuredUnits, generationOptions, resolveContextBudget } from "../ae35/index.ts";
import type { ChandraSupervisor } from "../chandra/index.ts";
import type { StaticDomainRegistry } from "../discovery/index.ts";
import {
  HalRuntime,
  type HalAdapterIdentity,
  type HalAdapterResult,
  type HalModelAdapter,
  type HalModelRequest,
} from "../hal/index.ts";
import { OdysseyHarness, parseCalculationBatch } from "../harness/index.ts";
import type { CalculationRequest } from "../harness/index.ts";
import { selectKnowledgeUnits, type InformationalResponseSource } from "../knowledge/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import type { HeuristicRegistry } from "../reasoning/index.ts";
import { createAdapterSalCritic } from "../sal/index.ts";
import type { SalCritic } from "../sal/index.ts";
import {
  BASELINE_METHOD,
  baselineEvidenceItem,
  buildBaselineMessages,
  parseBaselineDecision,
} from "./baseline.ts";
import { computeConditionMetrics, isDeterminateDecision, scoreCase } from "./metrics.ts";
import { readEvaluationArtifactText, selectEvaluationCases, type ParsedEvaluationDataset } from "./dataset.ts";

export const EVALUATION_RUNNER_VERSION = "1";
export const MIN_EVALUATION_REPEATS = 1;
export const MAX_EVALUATION_REPEATS = 5;

export class EvaluationRunError extends Error {
  readonly code: "invalid-evaluation-request" | "unknown-domain" | "unknown-question" | "knowledge-required" | "model-identity-changed";

  constructor(
    code: EvaluationRunError["code"],
    message: string,
  ) {
    super(message);
    this.name = "EvaluationRunError";
    this.code = code;
  }
}

export interface EvaluationCaseRuntime {
  readonly informationalSource?: InformationalResponseSource;
  readonly supervisor: ChandraSupervisor;
  readonly halAdapter: HalModelAdapter;
}

export interface EvaluationWorld {
  readonly fixtureId?: string | null;
  readonly store: MonolithStore;
  readonly registry: StaticDomainRegistry;
  readonly heuristicRegistry: HeuristicRegistry;
  /** Reviewed knowledge source; null means no reference material is available (condition B then fails). */
  readonly knowledgeSource: KnowledgeReferenceSourceProvider | null;
  readonly contextConfiguration: ContextBudgetConfiguration | null;
  readonly providerContextWindowTokens: Partial<Record<"hal" | "sal", number | null>>;
  readonly legacyLimits: ContextLimits;
  /** Builds the mission-scoped policy and model adapter for one evaluation mission. */
  runtimeFor(missionId: string): EvaluationCaseRuntime;
  /**
   * Builds the SAL critic for condition E from the recording adapter. When it returns
   * null (the default for mock evaluation) SAL is recorded as unavailable, never
   * simulated by a mock reviewer.
   */
  readonly salCriticFor?: (adapter: HalModelAdapter) => SalCritic | null;
  readonly now: () => IsoTimestamp;
  readonly clock?: () => number;
}

export interface RunEvaluationInput {
  readonly dataset: ParsedEvaluationDataset;
  readonly world: EvaluationWorld;
  readonly conditions: readonly EvaluationConditionId[];
  readonly repeats: number;
  readonly split: EvaluationSplit | "all";
  readonly evaluationId: string;
  readonly odysseyVersion: string;
  readonly knowledge: readonly EvaluationKnowledgeEntry[];
}

export interface EvaluationRun {
  readonly report: EvaluationReport;
  /** Captured model request bodies, in call order (labels never appear in them). */
  readonly requestRecords: readonly EvaluationRequestRecord[];
}

interface CaseContext {
  readonly condition: EvaluationConditionId;
  readonly caseId: string;
  readonly split: EvaluationSplit;
  readonly repeat: number;
}

function cloneRequest(request: HalModelRequest): unknown {
  return JSON.parse(JSON.stringify(request)) as unknown;
}

function recordingAdapter(inner: HalModelAdapter, capture: (request: HalModelRequest) => void): HalModelAdapter {
  const adapter: HalModelAdapter = {
    identity: inner.identity,
    invoke: (request) => {
      capture(request);
      return inner.invoke(request);
    },
  };
  if (typeof inner.stream === "function") {
    adapter.stream = (request, handlers) => {
      capture(request);
      return inner.stream!(request, handlers);
    };
  }
  return adapter;
}

function tokenSource(result: HalAdapterResult): EvaluationTokenSource {
  if (result.providerUsage != null && Object.values(result.providerUsage).some((value) => typeof value === "number")) {
    return result.telemetry?.usagePartial || result.providerUsage.input == null || result.providerUsage.output == null
      ? "partially-reported" : "provider-reported";
  }
  return result.adapterIdentity.syntheticMock ? "synthetic-mock" : "not-reported";
}

function tokensFromAdapter(result: HalAdapterResult): EvaluationTokenUsage {
  const usage = result.providerUsage;
  const number = (value: number | null | undefined): number | null => (typeof value === "number" ? value : null);
  return {
    source: tokenSource(result),
    input: usage ? number(usage.input) : null,
    output: usage ? number(usage.output) : null,
    reasoning: usage ? number(usage.reasoning) : null,
  };
}

const MODEL_OPERATIONS = new Set(["hal.conversation", "hal.domain-reasoning", "sal.review", "sal.post-review"]);

export function tokensFromUsage(usage: readonly UsageRecord[]): EvaluationTokenUsage {
  const modelUsage = usage.filter((record) => MODEL_OPERATIONS.has(record.operation));
  const synthetic = modelUsage.some((record) => record.syntheticMock);
  const reported = modelUsage.filter(
    (record) =>
      record.providerTokens.input !== null ||
      record.providerTokens.output !== null ||
      record.providerTokens.reasoning !== null,
  );
  if (reported.length === 0) {
    return { source: synthetic ? "synthetic-mock" : "not-reported", input: null, output: null, reasoning: null };
  }
  const sum = (pick: (record: UsageRecord) => number | null): number | null => {
    let total: number | null = null;
    for (const record of reported) {
      const value = pick(record);
      if (value !== null) {
        total = (total ?? 0) + value;
      }
    }
    return total;
  };
  return {
    source: reported.length === modelUsage.length && reported.every((record) =>
      !record.telemetry?.usagePartial && record.providerTokens.input !== null && record.providerTokens.output !== null &&
      (reported.every(r => r.providerTokens.reasoning === null) || record.providerTokens.reasoning !== null)
    )
      ? "provider-reported" : "partially-reported",
    input: sum((record) => record.providerTokens.input),
    output: sum((record) => record.providerTokens.output),
    reasoning: sum((record) => record.providerTokens.reasoning),
  };
}

function preview(text: string, max = 300): string {
  const compact = text.trim().replace(/\s+/g, " ");
  return compact.length > max ? `${compact.slice(0, max)}…` : compact;
}

function salObservation(review: SalReviewRecord | null): EvaluationSalObservation | null {
  if (review === null) return null;
  return {
    status: review.status,
    draftLabel: review.assessment?.label ?? null,
    noteCount: review.notes.length,
    message: review.reason,
  };
}

function isIdentityEqual(
  left: { adapterId: string; providerKind: string; modelIdentity: string; syntheticMock: boolean },
  right: { adapterId: string; providerKind: string; modelIdentity: string; syntheticMock: boolean },
): boolean {
  return (
    left.adapterId === right.adapterId &&
    left.providerKind === right.providerKind &&
    left.modelIdentity === right.modelIdentity &&
    left.syntheticMock === right.syntheticMock
  );
}

export async function runEvaluation(input: RunEvaluationInput): Promise<EvaluationRun> {
  const { dataset, world } = input;
  if (input.conditions.length === 0) {
    throw new EvaluationRunError("invalid-evaluation-request", "At least one evaluation condition is required.");
  }
  if (new Set(input.conditions).size !== input.conditions.length) {
    throw new EvaluationRunError("invalid-evaluation-request", "Use repeats instead of duplicate evaluation conditions.");
  }
  for (const condition of input.conditions) {
    if (!isEvaluationConditionId(condition)) {
      throw new EvaluationRunError("invalid-evaluation-request", `Unknown evaluation condition "${String(condition)}".`);
    }
  }
  if (!Number.isInteger(input.repeats) || input.repeats < MIN_EVALUATION_REPEATS || input.repeats > MAX_EVALUATION_REPEATS) {
    throw new EvaluationRunError(
      "invalid-evaluation-request",
      `repeats must be an integer between ${MIN_EVALUATION_REPEATS} and ${MAX_EVALUATION_REPEATS}.`,
    );
  }
  const wantsKnowledge = input.conditions.some((condition) => condition === "b" || condition === "c" || condition === "d" || condition === "e");
  if (input.conditions.includes("b") && world.knowledgeSource === null) {
    throw new EvaluationRunError(
      "knowledge-required",
      "Condition B compares the underlying model with reviewed knowledge: enable at least one knowledge extension.",
    );
  }

  const capability = world.registry.get(dataset.public.domainId);
  if (capability === null) {
    throw new EvaluationRunError("unknown-domain", `Domain "${dataset.public.domainId}" is not registered.`);
  }
  const { domainId, domainRevision, dcsVersion, questionId } = dataset.public;
  const pin = capability.resolvePin({ domainId, domainRevision, dcsVersion, questionId });
  if (!pin.ok) {
    throw new EvaluationRunError(pin.code === "unsupported-question" ? "unknown-question" : "invalid-evaluation-request", pin.message);
  }
  const question = pin.question;
  const allowedLabels = question.outputLabels;
  const { positive, negative } = dataset.labels.semantics;
  if (!allowedLabels?.length || [...positive, ...negative].some(label => !allowedLabels.includes(label))) {
    throw new EvaluationRunError("invalid-evaluation-request", "Evaluation requires categorical labels matching the pinned question.");
  }

  const cases = selectEvaluationCases(dataset, input.split);
  if (cases.length === 0) {
    throw new EvaluationRunError("invalid-evaluation-request", `The dataset has no case in split "${input.split}".`);
  }

  for (const item of cases) {
    const label = dataset.labels.labels.get(item.caseId);
    if (!label || !allowedLabels.includes(label.expectedLabel)) {
      throw new EvaluationRunError("invalid-evaluation-request", `Expected label outside the question vocabulary for ${item.caseId}.`);
    }
  }

  const batches = new Map<string, readonly CalculationRequest[]>();
  if (input.conditions.includes("d")) {
    for (const item of cases) {
      try {
        batches.set(item.caseId, parseCalculationBatch(dataset.labels.labels.get(item.caseId)?.calculations ?? [], world.heuristicRegistry));
      } catch (error) {
        throw new EvaluationRunError("invalid-evaluation-request", `Invalid calculations for ${item.caseId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  const missionFor = (condition: EvaluationConditionId, caseIndex: number, repeat: number) =>
    `eval-${input.evaluationId}-${condition}-item${caseIndex + 1}-r${repeat}`;
  // Reject the whole schedule before dispatch if any case would reuse prior history.
  for (const condition of input.conditions) {
    for (const index of cases.keys()) {
      for (let repeat = 1; repeat <= input.repeats; repeat++) {
        if (world.store.getMission(missionFor(condition, index, repeat)) !== null) {
          throw new EvaluationRunError("invalid-evaluation-request", "Evaluation mission already exists. Use a fresh evaluation ID.");
        }
      }
    }
  }
  const createdAt = world.now();
  const clock = world.clock ?? (() => Date.now());
  const requestRecords: EvaluationRequestRecord[] = [];
  const results: EvaluationCaseResult[] = [];
  const specs = input.conditions.map(
    (id): EvaluationConditionSpec => EVALUATION_CONDITIONS.find((entry) => entry.id === id) as EvaluationConditionSpec,
  );
  const identityHolder: { value: HalAdapterIdentity | null } = { value: null };
  let declaredCalculations = 0;
  let salCriticCreated = false;
  let baselineSelection: { method: string; knowledgeUnits: number; mode: string } | null = null;

  const participation = { references: 0, informational: 0, calculations: 0, sal: 0 };
  const captureFor = (context: CaseContext) => (request: HalModelRequest): void => {
    if (request.mode === "domain-reasoning") {
      const items = request.knowledgeReferences ?? [];
      if (items.some((entry) => entry.extensionType !== "mcp-server")) participation.references++;
      if (items.some((entry) => entry.extensionType === "mcp-server")) participation.informational++;
      if (request.requestPurpose === "sal-review") participation.sal++;
      if (context.condition === "d" && batches.get(context.caseId)?.length) {
        const ids = new Set(world.store.listAudit(request.missionId)
          .filter((record) => record.runId === request.runId && record.action.startsWith("calculation-request:") && record.decision === "allow")
          .flatMap((record) => String(record.metadata.resultIds ?? "").split(",")));
        if (request.reasoningResults?.some((result) => result.status === "computed" && ids.has(result.resultId))) {
          participation.calculations++;
        }
      }
    }
    requestRecords.push({
      condition: context.condition,
      caseId: context.caseId,
      repeat: context.repeat,
      purpose:
        "requestPurpose" in request && typeof request.requestPurpose === "string"
          ? request.requestPurpose
          : request.mode === "conversation"
            ? "baseline-conversation"
            : "domain-reasoning",
      body: cloneRequest(request),
    });
  };

  const ensureIdentity = (candidate: HalAdapterIdentity): void => {
    if (identityHolder.value === null) {
      identityHolder.value = candidate;
      return;
    }
    if (!isIdentityEqual(identityHolder.value, candidate)) {
      throw new EvaluationRunError(
        "model-identity-changed",
        "The model identity changed between evaluation cases; an evaluation must hold one model identity.",
      );
    }
  };

  const finish = (context: CaseContext, partial: Omit<EvaluationCaseResult, "requestRecordIndexes">, firstRecord: number): EvaluationCaseResult => {
    const indexes: number[] = [];
    for (let index = firstRecord; index < requestRecords.length; index += 1) {
      indexes.push(index);
    }
    return { ...partial, requestRecordIndexes: indexes };
  };

  for (const condition of input.conditions) {
    for (const [caseIndex, evaluationCase] of cases.entries()) {
      const label = dataset.labels.labels.get(evaluationCase.caseId);
      const artifactFiles = dataset.artifactFiles.get(evaluationCase.caseId) ?? [];
      const sourceIds = new Set(evaluationCase.artifacts.map((artifact) => artifact.sourceId));

      for (let repeat = 1; repeat <= input.repeats; repeat += 1) {
        const context: CaseContext = { condition, caseId: evaluationCase.caseId, split: label?.split ?? "development", repeat };
        const missionId = missionFor(condition, caseIndex, repeat);
        const firstRecord = requestRecords.length;
        const startedAt = clock();
        const duration = (): number => Math.max(0, clock() - startedAt);

        const stamp = world.now();
        world.store.createMission({
          missionId,
          title: `Evaluation ${input.evaluationId} ${condition} ${evaluationCase.caseId}`,
          objective: dataset.public.objective,
          missionFamily: dataset.public.missionFamily,
          createdAt: stamp,
          updatedAt: stamp,
        });
        const runtime = world.runtimeFor(missionId);
        ensureIdentity(runtime.halAdapter.identity);
        const adapter = recordingAdapter(runtime.halAdapter, captureFor(context));

        if (condition === "a" || condition === "b") {
          const budget = resolveContextBudget({
            consumer: "hal",
            configuration: world.contextConfiguration,
            legacyLimits: world.legacyLimits,
            ...(world.providerContextWindowTokens.hal !== undefined ? { providerContextWindowTokens: world.providerContextWindowTokens.hal } : {}),
          });
          const effectiveCap = Math.min(budget.limits.hardLimit, budget.limits.modelContextCapacity);
          let references: readonly ReturnType<typeof selectKnowledgeUnits>["included"][number]["item"][] = [];
          if (condition === "b" && world.knowledgeSource !== null) {
            const { documents } = checkedReferences(world.knowledgeSource.selectReferences({
              missionId,
              missionFamily: dataset.public.missionFamily,
              domainId: dataset.public.domainId,
              questionId: dataset.public.questionId,
              consumer: "hal",
              objective: dataset.public.objective,
              questionDescription: question.description,
            }));
            const knowledgeUnits =
              budget.allocations === null
                ? Math.min(budget.limits.softBudget, effectiveCap)
                : Math.min(budget.allocations.knowledge, effectiveCap);
            const informationalUnits =
              budget.allocations === null ? knowledgeUnits : Math.min(budget.allocations.informational, effectiveCap);
            const selection = selectKnowledgeUnits({
              documents,
              query: {
                domainId: dataset.public.domainId,
                missionFamily: dataset.public.missionFamily,
                questionId: dataset.public.questionId,
                assessmentObjective: dataset.public.objective,
                questionDescription: question.description,
                technologies: artifactTechnologies(artifactFiles.map(file => ({
                  mediaType: file.mediaType, sourcePath: file.absolutePath,
                }))),
              },
              budget: {
                knowledgeUnits,
                informationalUnits,
                sectionMaxUnits: Math.max(1, Math.floor(knowledgeUnits / 2)),
              },
              affectedQuestionId: dataset.public.questionId,
            });
            references = selection.included.map((unit) => unit.item);
            baselineSelection = { method: selection.method, knowledgeUnits, mode: budget.mode };
          }

          const evidence = evaluationCase.artifacts.map((artifact) => {
            const file = artifactFiles.find((candidate) => candidate.sourceId === artifact.sourceId);
            return baselineEvidenceItem({
              sourceId: artifact.sourceId,
              artifactKind: artifact.artifactKind,
              mediaType: artifact.mediaType,
              text: file === undefined ? "" : readEvaluationArtifactText(file),
            });
          });
          const messages = buildBaselineMessages({
            missionId,
            objective: dataset.public.objective,
            taskInstruction: dataset.public.taskInstruction ?? "",
            question: { description: question.description, nonGoals: question.nonGoals },
            allowedLabels,
            evidence,
            references,
          });

          let partial: Omit<EvaluationCaseResult, "requestRecordIndexes">;
          try {
            if (estimateStructuredUnits(messages) > effectiveCap) {
              throw new Error("Rendered baseline exceeds the HAL input capacity.");
            }
            if (references.length) participation.references++;
            const result = await new HalRuntime(adapter).execute({
              mode: "conversation", missionId, runId: null, messages,
              ...generationOptions(budget),
            });
            if (!result.ok) {
              partial = {
                condition,
                caseId: evaluationCase.caseId,
                split: context.split,
                repeat,
                status: "failed",
                decisionLabel: null,
                modelLabel: null,
                outcome: "not-scored",
                citedEvidenceIds: [],
                validEvidenceIds: [],
                unsupportedConclusion: false,
                tokens: tokensFromAdapter(result),
                durationMs: duration(),
                errorCode: result.errorCode,
                message: preview(result.message),
                runId: null,
                sal: null,
              };
            } else {
              const parsed = parseBaselineDecision(result.output.message);
              if (!parsed.ok) {
                partial = {
                  condition,
                  caseId: evaluationCase.caseId,
                  split: context.split,
                  repeat,
                  status: "unparseable",
                  decisionLabel: null,
                  modelLabel: null,
                  outcome: "not-scored",
                  citedEvidenceIds: [],
                  validEvidenceIds: [],
                  unsupportedConclusion: false,
                  tokens: tokensFromAdapter(result),
                  durationMs: duration(),
                  errorCode: "unparseable-output",
                  message: preview(parsed.reason),
                  runId: null,
                  sal: null,
                };
              } else {
                const inVocabulary = allowedLabels.includes(parsed.decision.domainLabel);
                const cited = [...new Set([...parsed.decision.supportingEvidenceIds, ...parsed.decision.contradictoryEvidenceIds])];
                const valid = cited.filter((id) => sourceIds.has(id));
                partial = {
                  condition,
                  caseId: evaluationCase.caseId,
                  split: context.split,
                  repeat,
                  status: inVocabulary ? "answered" : "undetermined",
                  decisionLabel: inVocabulary ? parsed.decision.domainLabel : null,
                  modelLabel: parsed.decision.domainLabel,
                  outcome: "not-scored",
                  citedEvidenceIds: cited,
                  validEvidenceIds: valid,
                  unsupportedConclusion: false,
                  tokens: tokensFromAdapter(result),
                  durationMs: duration(),
                  errorCode: null,
                  message: null,
                  runId: null,
                  sal: null,
                };
              }
            }
          } catch (error) {
            partial = {
              condition,
              caseId: evaluationCase.caseId,
              split: context.split,
              repeat,
              status: "failed",
              decisionLabel: null,
              modelLabel: null,
              outcome: "not-scored",
              citedEvidenceIds: [],
              validEvidenceIds: [],
              unsupportedConclusion: false,
              tokens: { source: "not-reported", input: null, output: null, reasoning: null },
              durationMs: duration(),
              errorCode: "evaluation-error",
              message: preview(error instanceof Error ? `${error.name}: ${error.message}` : String(error)),
              runId: null,
              sal: null,
            };
          }
          results.push(finish(context, partial, firstRecord));
          continue;
        }

        // Conditions C, D, E: the Odyssey assessment pipeline.
        const runId = `${missionId}-run`;
        const calculations = condition === "d" ? batches.get(evaluationCase.caseId) ?? [] : [];
        if (condition === "d" && calculations.length > 0) {
          declaredCalculations += 1;
        }

        const critic =
          condition === "e"
            ? (world.salCriticFor ?? ((recording: HalModelAdapter) => createAdapterSalCritic(recording)))(adapter)
            : null;
        if (critic !== null) {
          salCriticCreated = true;
        }
        try {
          const harness = new OdysseyHarness({
            store: world.store,
            supervisor: runtime.supervisor,
            registry: world.registry,
            heuristicRegistry: world.heuristicRegistry,
            halRuntime: new HalRuntime(adapter),
            ...(critic !== null ? { salCritic: critic } : {}),
            ...(runtime.informationalSource ? { informationalSource: runtime.informationalSource } : {}),
            ...(world.knowledgeSource !== null ? { knowledgeSource: world.knowledgeSource } : {}),
            contextConfiguration: world.contextConfiguration ?? null,
            providerContextWindowTokens: world.providerContextWindowTokens,
            now: world.now,
          });
          const outcome = await harness.runAssessment({
            missionId,
            missionFamily: dataset.public.missionFamily,
            objective: dataset.public.objective,
            domainId: dataset.public.domainId,
            domainRevision: dataset.public.domainRevision,
            dcsVersion: dataset.public.dcsVersion,
            questionId: dataset.public.questionId,
            runId,
            artifacts: artifactFiles.map((file) => ({
              sourceId: file.sourceId,
              artifactKind: file.artifactKind,
              mediaType: file.mediaType,
              sourcePath: file.absolutePath,
            })),
            ...(calculations.length > 0 ? { calculations } : {}),
          });
          const usage = world.store.listUsage(missionId, runId);
          const tokens = tokensFromUsage(usage);
          const validIds = new Set(world.store.listEvidence(missionId, runId).map((record) => record.evidenceId));
          const review = salObservation(world.store.getSalReview(missionId, runId));

          let partial: Omit<EvaluationCaseResult, "requestRecordIndexes">;
          const base = {
            condition,
            caseId: evaluationCase.caseId,
            split: context.split,
            repeat,
            tokens,
            durationMs: duration(),
            runId,
            sal: review,
          } as const;
          const accepted = outcome.acceptedResult;
          const rejected = outcome.rejectedResult;
          if (accepted !== null && accepted.status === "accepted" && accepted.draft !== null) {
            const cited = [
              ...accepted.draft.supportingCitations.map((citation) => citation.evidenceId),
              ...accepted.draft.contradictoryCitations.map((citation) => citation.evidenceId),
            ].filter((id, index, all) => all.indexOf(id) === index);
            const valid = cited.filter((id) => validIds.has(id));
            const status: EvaluationCaseStatus = allowedLabels.includes(accepted.draft.domainLabel) ? "answered" : "undetermined";
            partial = {
              ...base,
              status,
              decisionLabel: status === "answered" ? accepted.draft.domainLabel : null,
              modelLabel: accepted.draft.domainLabel,
              outcome: "not-scored",
              citedEvidenceIds: cited,
              validEvidenceIds: valid,
              unsupportedConclusion: false,
              errorCode: null,
              message: null,
            };
          } else if (rejected !== null) {
            const modelLabel = rejected.draft !== null ? rejected.draft.domainLabel : null;
            const cited =
              rejected.draft !== null
                ? [
                    ...rejected.draft.supportingCitations.map((citation) => citation.evidenceId),
                    ...rejected.draft.contradictoryCitations.map((citation) => citation.evidenceId),
                  ].filter((id, index, all) => all.indexOf(id) === index)
                : [];
            partial = {
              ...base,
              status: "rejected",
              decisionLabel: null,
              modelLabel,
              outcome: "not-scored",
              citedEvidenceIds: cited,
              validEvidenceIds: cited.filter((id) => validIds.has(id)),
              unsupportedConclusion: false,
              errorCode: "validation-rejected",
              message: preview(
                rejected.structuralIssues.map((issue) => `${issue.code}: ${issue.message}`).join("; ") || "Odyssey validation rejected the model output.",
              ),
            };
          } else {
            const failure = outcome.failure;
            partial = {
              ...base,
              status: "failed",
              decisionLabel: null,
              modelLabel: null,
              outcome: "not-scored",
              citedEvidenceIds: [],
              validEvidenceIds: [],
              unsupportedConclusion: false,
              errorCode: failure?.code ?? "no-accepted-result",
              message: preview(failure?.message ?? `Run ended in state "${outcome.state}" without an accepted result.`),
            };
          }
          results.push(finish(context, partial, firstRecord));
        } catch (error) {
          results.push(
            finish(context, {
              condition,
              caseId: evaluationCase.caseId,
              split: context.split,
              repeat,
              status: "failed",
              decisionLabel: null,
              modelLabel: null,
              outcome: "not-scored",
              citedEvidenceIds: [],
              validEvidenceIds: [],
              unsupportedConclusion: false,
              tokens: { source: "not-reported", input: null, output: null, reasoning: null },
              durationMs: duration(),
              errorCode: "evaluation-error",
              message: preview(error instanceof Error ? `${error.name}: ${error.message}` : String(error)),
              runId,
              sal: null,
            }, firstRecord),
          );
        }
      }
    }
  }

  // Compare expected labels with recorded decisions only after all conditions finish.
  const expectedLabels = new Map<string, string>();
  for (const [caseId, label] of dataset.labels.labels) {
    expectedLabels.set(caseId, label.expectedLabel);
  }
  const scored: EvaluationCaseResult[] = results.map((result) => {
    const { outcome } = scoreCase(result.status, result.decisionLabel, expectedLabels.get(result.caseId) ?? "", dataset.labels);
    const determinate = isDeterminateDecision(result, dataset.labels);
    return { ...result, outcome, unsupportedConclusion: determinate && result.validEvidenceIds.length === 0 };
  });

  const metrics = input.conditions.map((condition) =>
    computeConditionMetrics(
      condition,
      scored.filter((result) => result.condition === condition),
      expectedLabels,
      dataset.labels,
    ),
  );

  const notes = [
    `Runner version ${EVALUATION_RUNNER_VERSION}; baseline prompt method ${BASELINE_METHOD}; ${cases.length} case(s) per condition, ${input.repeats} repeat(s), split "${input.split}".`,
    ...(world.fixtureId ? [`In-process MCP fixture ${world.fixtureId} selected for Odyssey conditions only. No live MCP access.`] : []),
    "Each case, condition and repeat ran in its own mission inside the evaluation store; conditions ran sequentially.",
    `${requestRecords.length} model request(s) captured before they were sent.`,
    `Requests with references ${participation.references}, informational MCP ${participation.informational}, computed D operations ${participation.calculations}, SAL requests ${participation.sal}.`,
    ...(wantsKnowledge && input.knowledge.length && !participation.references
      ? ["Warning: no captured request contained a reviewed reference."] : []),
    ...(world.fixtureId && !participation.informational
      ? ["Warning: no captured request contained an informational resource."] : []),
    ...(declaredCalculations && !participation.calculations
      ? ["Warning: no captured request contained a computed result for a declared operation."] : []),
    wantsKnowledge && world.knowledgeSource === null
      ? "No knowledge source was available: Odyssey conditions ran without reference material."
      : `Reviewed knowledge source available (${input.knowledge.length} extension(s) enabled).`,
    baselineSelection === null
      ? "Condition B was not run."
      : `Condition B reference selection: ${baselineSelection.method} under a knowledge allocation of ${baselineSelection.knowledgeUnits} estimated units (${baselineSelection.mode} budget mode).`,
    `Condition D: ${declaredCalculations} case run(s) declared deterministic calculations.`,
    "Baselines are parsed, not CHANDRA-validated; Odyssey decisions are accepted claims only.",
    salCriticCreated
      ? "Condition E (when run): SAL reviewed independently through the same recorded model adapter; SAL runs before HAL and reviews no HAL draft, so no review-change metric exists."
      : "Condition E (when run): no SAL critic was configured, so SAL review is recorded as unavailable, never simulated.",
    ...(identityHolder.value?.syntheticMock
      ? [
          "Synthetic mock run: the mock adapter derives its drafts from the deterministic domain producer, whose evaluation of these fixtures coincides with their labels. Perfect scores here are a mechanics check of the evaluation pipeline, not a measurement of any model.",
        ]
      : []),
  ];

  const report: EvaluationReport = {
    schema: EVALUATION_REPORT_SCHEMA,
    method: EVALUATION_METHOD,
    evaluationId: input.evaluationId,
    createdAt,
    odysseyVersion: input.odysseyVersion,
    synthetic: identityHolder.value?.syntheticMock ?? true,
    dataset: dataset.identity,
    domain: {
      domainId: dataset.public.domainId,
      domainRevision: dataset.public.domainRevision,
      dcsVersion: dataset.public.dcsVersion,
      questionId: dataset.public.questionId,
      objective: dataset.public.objective,
    },
    model: identityHolder.value === null ? null : { ...identityHolder.value },
    conditions: specs,
    repeats: input.repeats,
    split: input.split,
    contextConfiguration: world.contextConfiguration ?? null,
    providerContextWindowTokens: { hal: world.providerContextWindowTokens.hal ?? null, sal: world.providerContextWindowTokens.sal ?? null },
    participation,
    knowledge: input.knowledge,
    results: scored,
    metrics,
    limitations: EVALUATION_LIMITATIONS,
    notes,
    exercised: {
      knowledgeExtensions: input.knowledge.length,
      declaredCalculationCases: declaredCalculations,
      salCriticConfigured: salCriticCreated,
    },
  };
  return { report, requestRecords };
}
