/**
 * `odyssey calculate` (M3.2B-3): the operator-facing generic mathematical
 * calculation interface over the trusted registry.
 *
 *   odyssey calculate list [--db <path>] [--mission <id>] [--json]
 *       Every registered implementation (14 deterministic primitives and 13
 *       experimental statistical operations) with its identity, version, mode,
 *       the registered heuristics that use it as a producer dependency, and —
 *       for a mission — the runtime stages actually observed for it (persisted
 *       results, context inclusions, verbatim model references).
 *
 *   odyssey calculate run --mission <id> --algorithm <id>[@<version>] --input <json>|@<file>
 *                      [--parameter-source <text>] [--evidence <id>]... [--question <id>]
 *                      [--domain <id>] [--operator <id>] [--locator <syntax>] [--db <path>] [--json]
 *       A bounded calculation session: no model is invoked. CHANDRA validates
 *       the record set and MONOLITH stores it as a child run of the mission. The
 *       result enters a model context only when the same calculation is
 *       requested for that run (`odyssey run --calculate`), where HAL and SAL
 *       receive it as validated deterministic data next to the evidence.
 *
 * The caller names an identity and supplies data; it never supplies an
 * implementation. Experimental statistical operations require an explicit
 * operator-supplied parameter origin; nothing here estimates parameters,
 * calibrates, assigns probabilities to security conclusions or touches a target.
 */
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { ChandraSupervisor, createDefaultM0Policy } from "../chandra/index.ts";
import type { StaticDomainRegistry } from "../discovery/index.ts";
import {
  CalculationWorkflowError,
  parseCalculationBatch,
  OdysseyHarness,
  parseCalculationRequest,
  type CalculationCommitResult,
  type CalculationRequest,
  type CalculationSessionRequest,
} from "../harness/index.ts";
import { MonolithStore } from "../monolith/index.ts";
import type { HeuristicRegistry } from "../reasoning/index.ts";
import { type CliExecutionResult, type CliIo, type ParsedArgs } from "./main.ts";

export const CALCULATE_USAGE = `odyssey calculate — generic bounded mathematical calculations (M3.2B-3)

  odyssey calculate list [--db <path>] [--mission <id>] [--json]
  odyssey calculate run --mission <id> --algorithm <id>[@<version>] --input <json>|@<file>
                        [--parameter-source <text>] [--evidence <id>]...
                        [--question <id>] [--domain <id>] [--operator <id>]
                        [--locator <json-pointer|line-range>] [--db <path>] [--json]

list   Registered implementations with identity, version, mode, producer heuristics
       and (with --db and --mission) the runtime stages observed for that mission.
run    Compute through the registered implementation (no model call). The result is a
       persisted reasoning record of a child run of the mission. Experimental
       statistical operations require --parameter-source (the origin of every
       parameter); they never receive a default origin.

--input accepts inline JSON or @<path> (regular file, at most 1 MiB).
`;

/** Largest accepted input document; larger inputs are rejected, never truncated. */
export const MAX_CALCULATION_INPUT_BYTES = 1_048_576;

export interface CalculateCommandContext {
  readonly jsonOutput: boolean;
  readonly databasePath: () => string;
  readonly registry: StaticDomainRegistry;
  readonly heuristicRegistry: HeuristicRegistry;
  readonly now?: () => string;
}

export interface CalculationCatalogueEntry {
  readonly kind: "math-primitive" | "statistical-operation";
  readonly algorithmId: string;
  readonly version: string;
  readonly category: string;
  readonly evaluationMode: "deterministic-symbolic" | "experimental-probabilistic";
  readonly title: string;
  readonly method: string;
  readonly unit: string;
  readonly inputLabel: string;
  /** Declarative input fields (statistical operations); primitives document their input in `method`. */
  readonly fields: readonly { readonly name: string; readonly label: string; readonly example: string }[];
  readonly requiresParameterSource: boolean;
  readonly assumptions: readonly string[];
  readonly applicabilityConditions: readonly string[];
  readonly limitations: readonly string[];
  /** Registered heuristics that declare this implementation as a dependency. */
  readonly producerHeuristics: readonly string[];
  /** Stages that are properties of the registry, not of a particular run. */
  readonly stages: {
    readonly registered: true;
    readonly laboratory: true;
    readonly analyticalAccessibility: "calculation-interface" | "producer-and-calculation-interface";
  };
  /** Observed runtime stages of a mission; present only with --db and --mission. */
  readonly runtime?: {
    readonly persistedResults: number;
    readonly contextInclusions: number;
    readonly verbatimModelReferences: number;
  };
}

export interface CalculationCatalogue {
  readonly registry: "available";
  readonly counts: { readonly mathPrimitives: number; readonly statisticalOperations: number };
  readonly entries: readonly CalculationCatalogueEntry[];
  readonly missionId: string | null;
  readonly note: string;
}

const CATALOGUE_NOTE =
  "Registration, producer use, accessibility, persisted results, context inclusion and verbatim model references are distinct observed stages; none of them measures whether a result was interpreted correctly.";

function producers(registry: HeuristicRegistry): Map<string, string[]> {
  const producers = new Map<string, string[]>();
  for (const ref of registry.list()) {
    const heuristic = registry.resolve(ref)?.heuristic;
    if (heuristic === undefined || heuristic === null) continue;
    for (const dependency of heuristic.dependencies) {
      if (dependency.kind !== "math-primitive") continue;
      const key = `${dependency.algorithmId}@${dependency.version}`;
      const list = producers.get(key) ?? [];
      list.push(`${ref.heuristicId}@${ref.version}`);
      producers.set(key, list);
    }
  }
  return producers;
}

function runtimeStages(store: MonolithStore, missionId: string): Map<string, CalculationCatalogueEntry["runtime"]> {
  const stages = new Map<string, { persistedResults: number; contextInclusions: number; verbatimModelReferences: number }>();
  const bump = (key: string, field: "persistedResults" | "contextInclusions" | "verbatimModelReferences"): void => {
    const entry = stages.get(key) ?? { persistedResults: 0, contextInclusions: 0, verbatimModelReferences: 0 };
    entry[field] += 1;
    stages.set(key, entry);
  };
  const resultAlgorithm = new Map<string, string>();
  for (const record of store.listReasoningRecords(missionId)) {
    if (record.kind !== "reasoning-result") continue;
    const key = `${record.algorithm.algorithmId}@${record.algorithm.version}`;
    resultAlgorithm.set(record.resultId, key);
    bump(key, "persistedResults");
  }
  for (const audit of store.listAudit(missionId)) {
    if (audit.action !== "context-participation:hal" && audit.action !== "context-participation:sal") continue;
    for (const field of ["reasoningIncludedIds", "reasoningReferencedIds"] as const) {
      const raw = audit.metadata[field];
      if (typeof raw !== "string" || raw.length === 0) continue;
      for (const resultId of raw.split(",")) {
        const key = resultAlgorithm.get(resultId);
        if (key !== undefined) bump(key, field === "reasoningIncludedIds" ? "contextInclusions" : "verbatimModelReferences");
      }
    }
  }
  return stages;
}

export function buildCalculationCatalogue(registry: HeuristicRegistry, store: MonolithStore | null, missionId: string | null): CalculationCatalogue {
  const producerMap = producers(registry);
  const stageMap = store !== null && missionId !== null ? runtimeStages(store, missionId) : null;
  const entries: CalculationCatalogueEntry[] = [];
  for (const identity of registry.listMathPrimitives()) {
    const primitive = registry.resolveMathPrimitive(identity.algorithmId, identity.version);
    if (primitive === null) continue;
    const used = producerMap.get(`${identity.algorithmId}@${identity.version}`) ?? [];
    const key = `${identity.algorithmId}@${identity.version}`;
    entries.push({
      kind: "math-primitive",
      algorithmId: identity.algorithmId,
      version: identity.version,
      category: primitive.algorithm.category,
      evaluationMode: "deterministic-symbolic",
      title: identity.algorithmId,
      method: primitive.method,
      unit: primitive.unit,
      inputLabel: primitive.inputLabel,
      fields: [],
      requiresParameterSource: false,
      assumptions: primitive.assumptions,
      applicabilityConditions: primitive.applicabilityConditions,
      limitations: primitive.limitations,
      producerHeuristics: used,
      stages: {
        registered: true,
        laboratory: true,
        analyticalAccessibility: used.length > 0 ? "producer-and-calculation-interface" : "calculation-interface",
      },
      ...(stageMap !== null ? { runtime: stageMap.get(key) ?? { persistedResults: 0, contextInclusions: 0, verbatimModelReferences: 0 } } : {}),
    });
  }
  for (const identity of registry.listStatisticalOperations()) {
    const operation = registry.resolveStatisticalOperation(identity.algorithmId, identity.version);
    if (operation === null) continue;
    const key = `${identity.algorithmId}@${identity.version}`;
    entries.push({
      kind: "statistical-operation",
      algorithmId: identity.algorithmId,
      version: identity.version,
      category: operation.algorithm.category,
      evaluationMode: "experimental-probabilistic",
      title: operation.title,
      method: operation.method,
      unit: operation.unit,
      inputLabel: operation.inputLabel,
      fields: operation.fields.map((field) => ({ name: field.name, label: field.label, example: field.example })),
      requiresParameterSource: true,
      assumptions: operation.assumptions,
      applicabilityConditions: operation.applicabilityConditions,
      limitations: operation.limitations,
      producerHeuristics: producerMap.get(key) ?? [],
      stages: {
        registered: true,
        laboratory: true,
        analyticalAccessibility: "calculation-interface",
      },
      ...(stageMap !== null ? { runtime: stageMap.get(key) ?? { persistedResults: 0, contextInclusions: 0, verbatimModelReferences: 0 } } : {}),
    });
  }
  return {
    registry: "available",
    counts: {
      mathPrimitives: entries.filter((entry) => entry.kind === "math-primitive").length,
      statisticalOperations: entries.filter((entry) => entry.kind === "statistical-operation").length,
    },
    entries,
    missionId,
    note: CATALOGUE_NOTE,
  };
}

function formatCatalogue(catalogue: CalculationCatalogue): string {
  const lines: string[] = [
    `Registered mathematical implementations: ${catalogue.counts.mathPrimitives} deterministic primitives, ${catalogue.counts.statisticalOperations} experimental statistical operations.`,
    "",
  ];
  for (const entry of catalogue.entries) {
    const identity = `${entry.algorithmId}@${entry.version}`;
    const kind = entry.kind === "math-primitive" ? "primitive " : "statistical";
    const producersText = entry.producerHeuristics.length > 0 ? entry.producerHeuristics.join(", ") : "none";
    lines.push(`  [${kind}] ${identity}`);
    lines.push(`      ${entry.title} — ${entry.method}`);
    lines.push(`      mode: ${entry.evaluationMode}; input: ${entry.inputLabel}; unit: ${entry.unit}`);
    lines.push(
      `      producer heuristics: ${producersText}; parameter source: ${entry.requiresParameterSource ? "required" : "not applicable"}`,
    );
    if (entry.runtime !== undefined) {
      lines.push(
        `      mission runtime: persisted ${entry.runtime.persistedResults}, in context ${entry.runtime.contextInclusions}, referenced verbatim ${entry.runtime.verbatimModelReferences}`,
      );
    }
  }
  lines.push("", `NOTE: ${catalogue.note}`);
  return lines.join("\n");
}

/**
 * Parse the `--calculate` value of `run`/`resume` and `--input` of `calculate run`:
 * one request object or an array of request objects.
 */
export function parseCalculationRequests(raw: string, registry?: HeuristicRegistry): readonly CalculationRequest[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CalculationWorkflowError(
      "invalid-request",
      `The calculation request is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseCalculationBatch(parsed, registry);
}

function readInputSpec(raw: string): string {
  if (!raw.startsWith("@")) return raw;
  const path = raw.slice(1);
  if (path.length === 0) {
    throw new CalculationWorkflowError("invalid-request", "--input @ requires a file path.");
  }
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    throw new CalculationWorkflowError(
      "invalid-request",
      `--input file "${path}" could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new CalculationWorkflowError("invalid-request", `--input file "${path}" must be a regular file (symlinks are not accepted).`);
  }
  if (stat.size > MAX_CALCULATION_INPUT_BYTES) {
    throw new CalculationWorkflowError(
      "invalid-request",
      `--input file "${path}" is ${stat.size} bytes; at most ${MAX_CALCULATION_INPUT_BYTES} bytes are accepted (the input is rejected, never truncated).`,
    );
  }
  return readFileSync(path, "utf8");
}

function usageError(io: CliIo, message: string): CliExecutionResult {
  io.stderr(message);
  return { exitCode: 1 };
}

interface ParsedRunFlags {
  readonly request: CalculationSessionRequest;
  readonly algorithmSpec: string;
}

function parseRunFlags(parsed: ParsedArgs): ParsedRunFlags {
  const get = (name: string): string | undefined => parsed.flags.get(name)?.at(-1);
  const missionId = get("mission");
  const algorithmSpec = get("algorithm");
  const inputSpec = get("input");
  if (!missionId || !algorithmSpec || inputSpec === undefined) {
    throw new CalculationWorkflowError(
      "invalid-request",
      "`odyssey calculate run` requires --mission <id>, --algorithm <id>[@<version>] and --input <json>|@<file>.",
    );
  }
  let input: unknown;
  const text = readInputSpec(inputSpec);
  try {
    input = JSON.parse(text);
  } catch (error) {
    throw new CalculationWorkflowError(
      "invalid-request",
      `--input is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const separator = algorithmSpec.lastIndexOf("@");
  const algorithmId = separator > 0 ? algorithmSpec.slice(0, separator) : algorithmSpec;
  const version = separator > 0 ? algorithmSpec.slice(separator + 1) : null;
  const parameterSource = get("parameter-source");
  const request = parseCalculationRequest({
    algorithmId,
    version,
    input,
    ...(parameterSource !== undefined ? { parameterSource: { kind: "operator-supplied", source: parameterSource } } : {}),
    ...(parsed.flags.has("evidence") ? { evidenceIds: parsed.flags.get("evidence") } : {}),
  });
  const locator = get("locator") ?? "line-range";
  if (locator !== "json-pointer" && locator !== "line-range") {
    throw new CalculationWorkflowError("invalid-request", '--locator must be "json-pointer" or "line-range".');
  }
  const domain = get("domain");
  return {
    request: {
      missionId,
      operatorId: get("operator") ?? "operator",
      ...(domain !== undefined ? { domainId: domain } : {}),
      questionId: get("question") ?? "calculation",
      calculations: [request],
      locatorSyntax: locator,
    },
    algorithmSpec,
  };
}

export interface CalculationRunReport {
  readonly ok: boolean;
  readonly missionId: string;
  readonly runId: string;
  readonly runState: "completed" | "failed";
  readonly outcomes: readonly {
    readonly algorithmId: string;
    readonly version: string | null;
    readonly status: string;
    readonly resultId: string | null;
    readonly evaluationMode: string | null;
    readonly measurement: unknown;
    readonly mathematical: unknown;
    readonly interpretation: string | null;
    readonly assumptions: readonly string[];
    readonly applicabilityConditions: readonly string[];
    readonly limitations: readonly string[];
    readonly errorCode: string | null;
    readonly message: string | null;
  }[];
  readonly persisted: number;
  readonly note: string;
}

const RUN_NOTE =
  "Results are persisted reasoning records of a child run of the mission. They enter a model context only when the same calculation is requested for that run (odyssey run --calculate); a measurement is not a security verdict.";

function runReport(result: CalculationCommitResult, store: MonolithStore): CalculationRunReport {
  const run = store.getRun(result.missionId, result.runId);
  return {
    ok: true,
    missionId: result.missionId,
    runId: result.runId,
    runState: run?.state === "failed" ? "failed" : "completed",
    outcomes: result.outcomes.map((outcome) => {
      if (!outcome.ok) {
        return {
          algorithmId: "",
          version: null,
          status: "not-performed",
          resultId: null,
          evaluationMode: null,
          measurement: null,
          mathematical: null,
          interpretation: null,
          assumptions: [],
          applicabilityConditions: [],
          limitations: [],
          errorCode: outcome.code,
          message: outcome.message,
        };
      }
      const { envelope } = outcome;
      return {
        algorithmId: envelope.algorithm.algorithmId,
        version: envelope.algorithm.version,
        status: envelope.status,
        resultId: envelope.resultId,
        evaluationMode: envelope.evaluationMode,
        measurement: envelope.measurement,
        mathematical: envelope.mathematical ?? null,
        interpretation: envelope.interpretation,
        assumptions: envelope.assumptions,
        applicabilityConditions: envelope.applicabilityConditions,
        limitations: envelope.limitations,
        errorCode: null,
        message: null,
      };
    }),
    persisted: result.persisted.length,
    note: RUN_NOTE,
  };
}

function formatRunReport(report: CalculationRunReport): string {
  const lines = [`Calculation session ${report.ok ? "recorded" : "not recorded"} for mission "${report.missionId}" (run ${report.runId}, ${report.runState}).`];
  for (const outcome of report.outcomes) {
    if (outcome.status === "not-performed") {
      lines.push(`  ${outcome.algorithmId || "request"}: not performed (${outcome.errorCode}) — ${outcome.message}`);
      continue;
    }
    const value = (outcome.measurement as { value?: unknown } | null)?.value;
    lines.push(`  ${outcome.algorithmId}@${outcome.version} [${outcome.status}] ${String(value ?? "-")} ${outcome.status === "computed" ? "" : `— ${outcome.message ?? ""}`}`.trim());
    lines.push(`      resultId ${outcome.resultId}; mode ${outcome.evaluationMode}`);
    lines.push(`      ${outcome.interpretation ?? ""}`);
  }
  lines.push(`  persisted records: ${report.persisted}`, "", `NOTE: ${report.note}`);
  return lines.join("\n");
}

export async function runCalculateCommand(
  parsed: ParsedArgs,
  io: CliIo,
  context: CalculateCommandContext,
): Promise<CliExecutionResult> {
  const sub = parsed.subcommand ?? "list";
  const get = (name: string): string | undefined => parsed.flags.get(name)?.at(-1);

  if (sub === "list") {
    const missionId = get("mission") ?? null;
    let store: MonolithStore | null = null;
    try {
      if (missionId !== null) {
        store = new MonolithStore({ dbPath: context.databasePath() });
      }
      const catalogue = buildCalculationCatalogue(context.heuristicRegistry, store, missionId);
      if (context.jsonOutput) {
        io.stdout(JSON.stringify(catalogue, null, 2));
      } else {
        io.stdout(formatCatalogue(catalogue));
      }
      return { exitCode: 0 };
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    } finally {
      store?.close();
    }
  }

  if (sub === "run") {
    let flags: ParsedRunFlags;
    try {
      flags = parseRunFlags(parsed);
    } catch (error) {
      if (error instanceof CalculationWorkflowError) {
        io.stderr(`[${error.code}] ${error.message}`);
        return { exitCode: 1 };
      }
      throw error;
    }
    const missionId = flags.request.missionId;
    // Same default allow-list as every other offline CLI command: the repository fixture root.
    const allowedFixtureRoots = [resolve("fixtures")];
    let store: MonolithStore | null = null;
    try {
      store = new MonolithStore({ dbPath: context.databasePath() });
      const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots }));
      const harness = new OdysseyHarness({
        store,
        supervisor,
        registry: context.registry,
        heuristicRegistry: context.heuristicRegistry,
        ...(context.now !== undefined ? { now: context.now } : {}),
      });
      const result = harness.runCalculation(flags.request);
      const report = runReport(result, store);
      if (context.jsonOutput) {
        io.stdout(JSON.stringify(report, null, 2));
      } else {
        io.stdout(formatRunReport(report));
      }
      return { exitCode: 0 };
    } catch (error) {
      if (error instanceof CalculationWorkflowError) {
        io.stderr(`[${error.code}] ${error.message}`);
      } else {
        io.stderr(error instanceof Error ? error.message : String(error));
      }
      return { exitCode: 1 };
    } finally {
      store?.close();
    }
  }

  return usageError(io, `Unknown \`odyssey calculate\` subcommand "${sub}". Supported: list, run.`);
}
