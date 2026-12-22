/**
 * `odyssey evaluate` — the offline evaluation foundation command line (M3.2B-3).
 *
 *   odyssey evaluate run     run comparison conditions A–E over an offline labelled dataset
 *   odyssey evaluate show    print a stored report
 *   odyssey evaluate list    list stored reports
 *
 * Evaluation is not mission execution: it uses its own store and report directory
 * (`--out`, default `.odyssey/evaluation`), never an operator mission database.
 * (`--select-knowledge`, repeatable) in the evaluation store.
 * It is offline and mock-backed by default. Calling a real provider requires an
 * explicit `--confirm-provider-calls` in addition to the provider flags, so no
 * paid call can happen by accident. Labels never reach a model (see
 * `src/evaluation/runner.ts`).
 */

import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { ParsedArgs, ContextRuntimeOptions, CliHalSelection, CliIo } from "./main.ts";
import { createFixtureMcpFetch } from "../mcp/index.ts";
import { installSelectable } from "./setup.ts";
import { resolveInformationalMcp, createInformationalMcpClient } from "./informational.ts";
import { ChandraSupervisor, MCP_INFORMATIONAL_CAPABILITY, SAL_REVIEW_CAPABILITY, createDefaultM0Policy, createM1ProviderPolicy } from "../chandra/index.ts";
import type { ContextLimits } from "../contracts/index.ts";
import { createDefaultDomainRegistry } from "../discovery/index.ts";
import { ODYSSEY_VERSION, createExtensionCatalogue, resolveExtensionSourceRoots } from "../extensions/index.ts";
import { ProviderHalAdapter } from "../hal/index.ts";
import type { HalModelAdapter } from "../hal/index.ts";
import { createChandraGatedHalTransport } from "../harness/provider.ts";
import { createDefaultMockHalAdapter } from "../harness/index.ts";
import { createCatalogueKnowledgeSource, createMcpInformationalSource } from "../knowledge/index.ts";
import { M0_DEFAULT_LIMITS } from "../chandra/policy.ts";
import { MonolithStore } from "../monolith/index.ts";
import { createReasoningRegistry } from "../discovery/index.ts";
import {
  EVALUATION_REPORTS_DIRECTORY,
  EVALUATION_STORE_FILENAME,
  EvaluationDatasetError,
  EvaluationRunError,
  EvaluationReportError,
  MAX_EVALUATION_REPEATS,
  METRIC_CONVENTIONS,
  MIN_EVALUATION_REPEATS,
  createEvaluationId,
  listEvaluationReports,
  readEvaluationDatasetFile,
  readEvaluationReportFile,
  runEvaluation,
  writeEvaluationRun,
} from "../evaluation/index.ts";
import type {
  EvaluationConditionId,
  EvaluationConditionMetrics,
  EvaluationKnowledgeEntry,
  EvaluationReport,
  EvaluationSplit,
} from "../contracts/index.ts";
import { isEvaluationConditionId } from "../contracts/index.ts";

export const EVALUATE_USAGE = `odyssey evaluate run --dataset <file> [--dataset-root <dir>] [--conditions a,b,c,d,e]
                 [--repeats 1..${MAX_EVALUATION_REPEATS}] [--split development|held-out|all] [--out <dir>]
                 [--select-knowledge <extensionId>]... [--context-profile <id>] [--provider-context-window <n>]
                 [--hal-context-profile <id>] [--sal-context-profile <id>] [--mcp mcp-server.odyssey-informational-fixture]
                 [provider flags] [--confirm-provider-calls] [--json]
odyssey evaluate show --report <file> [--json]
odyssey evaluate list [--out <dir>] [--json]
odyssey evaluate science --out <new-directory> [--split development|held-out] [--repeats 1..5] [--control <prior-directory>] [--json]
odyssey evaluate replay-science --report <directory> [--votes <json-file>] [--json]
The mission-v1 commands are offline only. They reject provider options.

Conditions (experimental comparisons, not rankings):
  a  underlying model, minimal task instruction
  b  underlying model + reviewed reference material (Odyssey's section ranking)
  c  Odyssey HAL + reviewed knowledge
  d  Odyssey + dataset-declared deterministic calculations
  e  Odyssey HAL + SAL independent review
Offline and mock-backed by default. A real provider is called only with provider flags
AND --confirm-provider-calls. Dataset labels never enter a model request.`;

export const DEFAULT_EVALUATION_DIRECTORY = ".odyssey/evaluation";

export interface EvaluateRuntimeDeps {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => string;
}

export interface EvaluateCommandContext {
  readonly jsonOutput: boolean;
  readonly deps?: EvaluateRuntimeDeps;
  readonly selection: CliHalSelection;
  readonly datasetRoot?: string;
  readonly resolveContext: () => ContextRuntimeOptions;
}

const CONDITION_ORDER: readonly EvaluationConditionId[] = ["a", "b", "c", "d", "e"];

function getOne(parsed: ParsedArgs, name: string): string | undefined {
  const values = parsed.flags.get(name);
  return values === undefined || values.length === 0 ? undefined : values[values.length - 1];
}

function getAll(parsed: ParsedArgs, name: string): readonly string[] {
  return parsed.flags.get(name) ?? [];
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

function num(value: number | null): string {
  return value === null ? "n/a" : Number.isInteger(value) ? String(value) : value.toFixed(3);
}

export function formatConditionMetrics(metrics: EvaluationConditionMetrics): string {
  const confusion = metrics.confusion;
  return [
    `${metrics.label} (${metrics.condition})`,
    `  cases ${metrics.cases} · answered ${metrics.answered} (completion ${pct(metrics.completionRate)}) · undetermined ${metrics.undetermined} · rejected ${metrics.rejected} · failed ${metrics.failed} · unparseable ${metrics.unparseable}`,
    `  label accuracy ${pct(metrics.labelAccuracy)} (${metrics.labelCorrect}/${metrics.answered})`,
    `  TP ${confusion.truePositive} · FP ${confusion.falsePositive} · TN ${confusion.trueNegative} · FN ${confusion.falseNegative} · without determinate decision ${confusion.undeterminedAnswers}`,
    `  precision ${num(metrics.precision)} · recall ${num(metrics.recall)} · F1 ${num(metrics.f1)} · specificity ${num(metrics.specificity)}`,
    `  evidence citations ${metrics.citedEvidence}, valid ${metrics.validEvidence} (attribution ${pct(metrics.evidenceAttributionRate)}) · unsupported conclusions ${metrics.unsupportedConclusions}/${metrics.determinateDecisions} (${pct(metrics.unsupportedConclusionRate)})`,
    `  tokens ${metrics.tokens.source}: input ${num(metrics.tokens.input)} · output ${num(metrics.tokens.output)} · reasoning ${num(metrics.tokens.reasoning)}`,
    `  duration ${metrics.durationMsTotal} ms total · ${num(metrics.durationMsMean)} ms mean`,
    metrics.salReviews === null
      ? "  SAL: no review recorded for this condition"
      : `  SAL review statuses: ${Object.entries(metrics.salReviews).map(([status, count]) => `${status} ${count}`).join(", ")} · label agreement with HAL ${pct(metrics.salLabelAgreement)}`,
    `  repeat stability ${metrics.repeatStability === null ? "n/a (needs at least two answered repeats per case)" : pct(metrics.repeatStability)}`,
  ].join("\n");
}

function formatReport(report: EvaluationReport): string {
  const lines = [
    `Evaluation ${report.evaluationId} · ${report.createdAt} · Odyssey ${report.odysseyVersion}`,
    report.synthetic
      ? "SYNTHETIC MOCK RUN: every answer came from the deterministic mock adapter. This report shows evaluation mechanics, not model behaviour."
      : `Model: ${report.model === null ? "unknown" : `${report.model.adapterId} · ${report.model.modelIdentity}`}`,
    `Dataset: ${report.dataset.datasetId} ${report.dataset.version} (${report.dataset.contentHash.slice(0, 23)}…) · ${report.dataset.caseCount} case(s) · split "${report.split}" · ${report.repeats} repeat(s)`,
    `Domain: ${report.domain.domainId}@${report.domain.domainRevision} / DCS ${report.domain.dcsVersion} · question ${report.domain.questionId}`,
    `Knowledge: ${report.knowledge.length === 0 ? "none" : report.knowledge.map((entry) => `${entry.extensionId}@${entry.version}`).join(", ")}`,
    `Context configuration: ${report.contextConfiguration === null ? "legacy limits" : JSON.stringify(report.contextConfiguration)} · declared provider windows ${JSON.stringify(report.providerContextWindowTokens)}`,
    "",
    ...report.metrics.flatMap((metrics) => [formatConditionMetrics(metrics), ""]),
    "Notes:",
    ...report.notes.map((note) => `- ${note}`),
    "",
    "Limitations:",
    ...report.limitations.map((limitation) => `- ${limitation}`),
  ];
  return lines.join("\n");
}

function emit(io: CliIo, json: boolean, payload: unknown, text: string): void {
  if (json) {
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }
  io.stdout(`${text}\n`);
}

function fail(io: CliIo, json: boolean, message: string, payload?: Record<string, unknown>): number {
  if (json) {
    io.stderr(`${JSON.stringify({ ok: false, error: message, ...(payload === undefined ? {} : { result: payload }) }, null, 2)}\n`);
  } else {
    io.stderr(`${message}\n`);
  }
  return 1;
}

function parseConditions(raw: string | undefined): EvaluationConditionId[] | string {
  if (raw === undefined) {
    return [...CONDITION_ORDER];
  }
  const ids: EvaluationConditionId[] = [];
  for (const token of raw.split(",")) {
    const id = token.trim().toLowerCase();
    if (!isEvaluationConditionId(id)) {
      return `Unknown condition "${token.trim()}"; expected a comma-separated subset of a,b,c,d,e.`;
    }
    if (!ids.includes(id)) {
      ids.push(id);
    }
  }
  return ids.length === 0 ? "At least one condition is required." : CONDITION_ORDER.filter((id) => ids.includes(id));
}

type SplitSelection = EvaluationSplit | "all";

function parseSplit(raw: string | undefined): { readonly ok: true; readonly split: SplitSelection } | { readonly ok: false; readonly error: string } {
  if (raw === undefined) {
    return { ok: true, split: "development" };
  }
  return raw === "development" || raw === "held-out" || raw === "all"
    ? { ok: true, split: raw }
    : { ok: false, error: `Unknown split "${raw}"; expected development, held-out or all.` };
}

async function runEvaluate(
  parsed: ParsedArgs,
  io: CliIo,
  context: EvaluateCommandContext,
): Promise<number> {
  const json = context.jsonOutput;
  const datasetPath = getOne(parsed, "dataset");
  if (datasetPath === undefined) {
    return fail(io, json, "evaluate run requires --dataset <file>.", { code: "invalid-request" });
  }
  const conditions = parseConditions(getOne(parsed, "conditions"));
  if (typeof conditions === "string") {
    return fail(io, json, conditions, { code: "invalid-request" });
  }
  const splitSelection = parseSplit(getOne(parsed, "split"));
  if (!splitSelection.ok) {
    return fail(io, json, splitSelection.error, { code: "invalid-request" });
  }
  const split = splitSelection.split;
  const repeatsRaw = getOne(parsed, "repeats");
  const repeats = repeatsRaw === undefined ? 1 : /^\d+$/.test(repeatsRaw) ? Number(repeatsRaw) : Number.NaN;
  if (!Number.isInteger(repeats) || repeats < MIN_EVALUATION_REPEATS || repeats > MAX_EVALUATION_REPEATS) {
    return fail(io, json, `--repeats must be an integer between ${MIN_EVALUATION_REPEATS} and ${MAX_EVALUATION_REPEATS}.`, {
      code: "invalid-request",
    });
  }

  // A paid provider call is never the default: require the explicit confirmation first.
  const provider = context.selection.mode === "provider";
  if (provider && !parsed.booleans.has("confirm-provider-calls")) {
    return fail(
      io,
      json,
      "Provider flags select a real model, and evaluation would call it for every case, condition and repeat. Re-run with --confirm-provider-calls to authorize these calls, or run without provider flags for the offline mock evaluation.",
      { code: "provider-calls-not-confirmed" },
    );
  }

  const datasetRoot = resolve(context.datasetRoot ?? process.cwd());
  let dataset;
  try {
    dataset = readEvaluationDatasetFile(resolve(datasetPath), { root: datasetRoot });
  } catch (error) {
    const detail = error instanceof EvaluationDatasetError ? error.message : error instanceof Error ? error.message : String(error);
    return fail(io, json, `Invalid dataset: ${detail}`, {
      code: error instanceof EvaluationDatasetError ? error.code : "invalid-dataset",
    });
  }

  let runtime: ContextRuntimeOptions;
  try {
    runtime = context.resolveContext();
  } catch (error) {
    return fail(io, json, error instanceof Error ? error.message : String(error), { code: "invalid-context-profile" });
  }
  if (runtime.explicitReferenceIds.length > 0) {
    return fail(io, json, "Evaluation selects extensions using --select-knowledge. Individual reference overrides are unavailable.", { code: "invalid-request" });
  }
  const { contextConfiguration, providerContextWindowTokens } = runtime;
  if (parsed.booleans.has("knowledge") || parsed.booleans.has("sal")) {
    return fail(io, json, "Use explicit --select-knowledge IDs and condition E for independent review.", { code: "invalid-request" });
  }
  const knowledgeIds = getAll(parsed, "select-knowledge");
  const fixtureId = getOne(parsed, "mcp") ?? null;
  if (fixtureId !== null && (fixtureId !== "mcp-server.odyssey-informational-fixture" ||
      getAll(parsed, "mcp").length !== 1 || knowledgeIds.includes(fixtureId) ||
      !conditions.some((id) => id === "c" || id === "d" || id === "e"))) {
    return fail(io, json, "Evaluation accepts only the in-process informational fixture for C, D or E.", { code: "invalid-request" });
  }
  if (getOne(parsed, "calculate") !== undefined) {
    return fail(io, json, "Declare calculations in the dataset for condition D.", { code: "invalid-request" });
  }
  if (conditions.includes("b") && knowledgeIds.length === 0) {
    // Validated before anything is created on disk.
    return fail(
      io,
      json,
      "Condition B compares the underlying model with reviewed knowledge: pass at least one --select-knowledge <extensionId> (see `odyssey knowledge list`).",
      { code: "knowledge-required" },
    );
  }

  const outDirectory = resolve(getOne(parsed, "out") ?? DEFAULT_EVALUATION_DIRECTORY);
  mkdirSync(outDirectory, { recursive: true });
  const store = new MonolithStore({ dbPath: resolve(outDirectory, EVALUATION_STORE_FILENAME) });
  try {
    const registry = createDefaultDomainRegistry();
    const heuristicRegistry = createReasoningRegistry(registry);
    // A persisted catalogue is an installation cache. Only this invocation's
    // dependency closure participates in the experiment.
    const catalogue = createExtensionCatalogue({
      store, sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd() }),
    });
    const available = catalogue.listAvailable();
    const selected = new Set<string>();
    for (const id of [...knowledgeIds, ...(fixtureId ? [fixtureId] : [])]) {
      const fixture = id === fixtureId;
      const selection = installSelectable(catalogue, available, id,
        fixture ? new Set(["mcp-server"]) : new Set(["skill", "knowledge-pack"]),
        fixture ? "--mcp" : "--select-knowledge", fixture ? "--select-knowledge" : "--mcp");
      if (!selection.ok || !selection.approved) return fail(io, json, selection.message, { code: selection.code });
      for (const dependency of selection.closure) {
        const entry = store.getExtension(dependency);
        if (!entry || (fixture ? dependency !== fixtureId : !["skill", "knowledge-pack"].includes(entry.type))) {
          return fail(io, json, "Unexpected extension type in selection.", { code: "invalid-request" });
        }
        if (selected.has(dependency)) continue;
        const enabled = catalogue.enable(dependency);
        if (!enabled.ok) return fail(io, json, enabled.message, { code: enabled.code });
        selected.add(dependency);
      }
    }
    const entries = store.listExtensions().filter((entry) => selected.has(entry.extensionId));
    const references = entries.filter((entry) => entry.type === "skill" || entry.type === "knowledge-pack");
    const knowledge: readonly EvaluationKnowledgeEntry[] = references.map(({extensionId, version, manifestHash}) =>
      ({extensionId, version, manifestHash}));
    const knowledgeSource = knowledge.length ? createCatalogueKnowledgeSource({ listExtensions: () => references }) : null;
    const mcp = resolveInformationalMcp(fixtureId, store);
    // No network access for the evaluator's informational fixture, including provider mode.
    const fixtureFetch = createFixtureMcpFetch().fetchImpl;

    const now = context.deps?.now ?? (() => new Date().toISOString());
    const createdAt = now();
    // Runs started within the same second must never share missions or report files.
    const evaluationId = `${createEvaluationId(createdAt, dataset.identity.contentHash)}-${randomBytes(8).toString("hex")}`;
    const providerProfile = provider ? context.selection.profile : null;

    const run = await runEvaluation({
      dataset,
      world: {
        store,
        registry,
        heuristicRegistry,
        knowledgeSource,
        contextConfiguration,
        providerContextWindowTokens,
        legacyLimits: M0_DEFAULT_LIMITS as ContextLimits,
        now,
        // Mock evaluation never simulates a reviewer: SAL is recorded as unavailable.
        ...(providerProfile === null ? { salCriticFor: () => null } : {}),
        fixtureId,
        runtimeFor(missionId) {
          const sources = (supervisor: ChandraSupervisor) => mcp ? {
            informationalSource: createMcpInformationalSource({
              client: createInformationalMcpClient({ supervisor, store, now, fetchImpl: fixtureFetch }),
              listExtensions: () => entries, extensionIds: [mcp.extensionId],
            }),
          } : {};
          if (providerProfile === null) {
            const base = createDefaultM0Policy({ missionId, allowedFixtureRoots: [datasetRoot] });
            const supervisor = new ChandraSupervisor({
              ...base,
              allowedCapabilities: [...base.allowedCapabilities, SAL_REVIEW_CAPABILITY, ...(mcp ? [MCP_INFORMATIONAL_CAPABILITY] : [])],
              ...(mcp ? { informationalEgress: mcp.egress } : {}),
            });
            const halAdapter: HalModelAdapter = createDefaultMockHalAdapter(registry);
            return { supervisor, halAdapter, ...sources(supervisor) };
          }
          const base = createM1ProviderPolicy({
            missionId,
            allowedFixtureRoots: [datasetRoot],
            allowedProviderHosts: context.selection.mode === "provider" ? context.selection.allowedProviderHosts : [],
            allowedDataClasses: ["synthetic-evidence", "operator-conversation"],
          });
          const supervisor = new ChandraSupervisor({
            ...base,
            allowedCapabilities: [...base.allowedCapabilities, SAL_REVIEW_CAPABILITY, ...(mcp ? [MCP_INFORMATIONAL_CAPABILITY] : [])],
            ...(mcp ? { informationalEgress: mcp.egress } : {}),
          });
          const transport = createChandraGatedHalTransport({
            supervisor,
            store,
            ...(context.deps?.fetchImpl !== undefined ? { fetchImpl: context.deps.fetchImpl } : {}),
            now,
          });
          const halAdapter: HalModelAdapter = new ProviderHalAdapter({
            profile: providerProfile,
            transport,
            env: context.deps?.env ?? process.env,
            ...(context.deps?.sleep !== undefined ? { sleep: context.deps.sleep } : {}),
          });
          return { supervisor, halAdapter, ...sources(supervisor) };
        },
      },
      conditions,
      repeats,
      split,
      evaluationId,
      odysseyVersion: ODYSSEY_VERSION,
      knowledge,
    });

    const files = writeEvaluationRun(outDirectory, run);
    const payload = {
      ok: true,
      evaluationId,
      // The report as stored, so the printed document and the file never disagree.
      report: files.report,
      reportPath: files.reportPath,
      requestsPath: files.requestsPath,
    };
    emit(io, json, payload, `${formatReport(files.report)}\n\nReport: ${files.reportPath}\nCaptured requests: ${files.requestsPath}`);
    return 0;
  } catch (error) {
    const code = error instanceof EvaluationRunError ? error.code : "evaluation-failed";
    const message = error instanceof Error ? error.message : String(error);
    return fail(io, json, `Evaluation failed [${code}]: ${message}`, { code });
  } finally {
    store.close();
  }
}

function showReport(parsed: ParsedArgs, io: CliIo, json: boolean): number {
  const reportPath = getOne(parsed, "report");
  if (reportPath === undefined) {
    return fail(io, json, "evaluate show requires --report <file>.", { code: "invalid-request" });
  }
  try {
    const report = readEvaluationReportFile(resolve(reportPath));
    emit(io, json, { ok: true, report }, formatReport(report));
    return 0;
  } catch (error) {
    const code = error instanceof EvaluationReportError ? error.code : "report-unreadable";
    return fail(io, json, `Could not read the report: ${error instanceof Error ? error.message : String(error)}`, { code });
  }
}

function listReports(parsed: ParsedArgs, io: CliIo, json: boolean): number {
  const outDirectory = resolve(getOne(parsed, "out") ?? DEFAULT_EVALUATION_DIRECTORY);
  const listing = listEvaluationReports(resolve(outDirectory, EVALUATION_REPORTS_DIRECTORY));
  if (json) {
    emit(io, true, { ok: true, ...listing }, "");
    return 0;
  }
  if (!listing.present || listing.reports.length === 0) {
    io.stdout(`No evaluation reports found in ${listing.directory}.\nRun \`odyssey evaluate run --dataset <file>\` to create one.\n`);
  } else {
    const lines = [`Evaluation reports in ${listing.directory} (newest first):`];
    for (const report of listing.reports) {
      lines.push(
        `- ${report.evaluationId} · ${report.createdAt} · ${report.synthetic ? "SYNTHETIC MOCK" : report.modelIdentity ?? "unknown model"} · ${report.datasetId} ${report.datasetVersion} · split "${report.split}" · ${report.repeats} repeat(s)`,
      );
      for (const condition of report.conditions) {
        lines.push(
          `    ${condition.label}: answered ${condition.answered}/${condition.cases}, label accuracy ${pct(condition.labelAccuracy)}, F1 ${num(condition.f1)}, precision ${num(condition.precision)}, recall ${num(condition.recall)}, unsupported ${pct(condition.unsupportedConclusionRate)}, tokens ${condition.tokens.source}`,
        );
      }
    }
    if (listing.errors.length > 0) {
      lines.push("Unreadable files:", ...listing.errors.map((entry) => `- ${entry}`));
    }
    io.stdout(`${lines.join("\n")}\n`);
  }
  return 0;
}

export async function runEvaluateCommand(parsed: ParsedArgs, io: CliIo, context: EvaluateCommandContext): Promise<number> {
  const sub = parsed.subcommand ?? "list";
  if (sub === "run") {
    return runEvaluate(parsed, io, context);
  }
  if (sub === "show") {
    return showReport(parsed, io, context.jsonOutput);
  }
  if (sub === "list") {
    return listReports(parsed, io, context.jsonOutput);
  }
  return fail(io, context.jsonOutput, `Unknown \`odyssey evaluate\` subcommand "${sub}". Supported: run, show, list.`, {
    code: "invalid-request",
  });
}
