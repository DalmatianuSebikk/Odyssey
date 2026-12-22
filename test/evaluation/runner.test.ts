/**
 * M3.2B-3 evaluation runner: offline, mock-backed, separate from operator missions. The checks that matter
 * most here are label isolation (labels never reach a model request), honest recording of refusals and
 * unavailable components, and condition D resolving dataset-declared calculations through the trusted registry.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { M0_DEFAULT_ALLOWED_CAPABILITIES, SAL_REVIEW_CAPABILITY } from "../../src/chandra/index.ts";
import type { KnowledgeReferenceSource } from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { createDefaultMockHalAdapter } from "../../src/harness/index.ts";
import type { EvaluationWorld } from "../../src/evaluation/index.ts";
import type {
  HalAdapterIdentity,
  HalModelAdapter,
  HalModelRequest,
  HalUntrustedOutput,
} from "../../src/hal/index.ts";
import { createAdapterSalCritic } from "../../src/sal/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { createReasoningRegistry } from "../../src/discovery/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import {
  EvaluationRunError,
  runEvaluation,
  parseEvaluationDataset,
  listEvaluationReports,
  writeEvaluationRun,
} from "../../src/evaluation/index.ts";
import { createTempRoot, removeTempRoot } from "../helpers/extensions.ts";
import { expectClose } from "../helpers/approx.ts";

const ROOT = join(process.cwd(), "fixtures/m2-code-review");
const STAMP = "2026-12-16T00:00:00.000Z";
const UNGUARDED = "case-01-unguarded";
const GUARDED = "case-03-unconditional-guard";

function artifacts(caseId: string) {
  return [
    { sourceId: "review-contract.json", path: `${caseId}/review-contract.json`, artifactKind: "review-contract", mediaType: "application/json" },
    { sourceId: "source-file-app.py", path: `${caseId}/source-file-app.py`, artifactKind: "source-file", mediaType: "text/x-python" },
  ];
}

function datasetValue(options: { swapLabels?: boolean } = {}): unknown {
  return {
    schema: "odyssey-evaluation-dataset-v1",
    datasetId: "synthetic-eval",
    version: "1.0.0",
    title: "Synthetic evaluation",
    synthetic: true,
    provenance: "Regression fixtures.",
    licensing: "Repository content.",
    domainId: "source-code-review",
    domainRevision: "0.1",
    dcsVersion: "0.1",
    questionId: "trust-boundary-path",
    missionFamily: "blue-teaming",
    objective: "Determine whether the trust-boundary path is guarded.",
    taskInstruction: "Answer with one allowed label.",
    labelSemantics: { positive: ["unguarded-path"], negative: ["guarded-path", "no-path-observed"] },
    cases: [
      {
        caseId: UNGUARDED,
        split: "development",
        artifacts: artifacts(UNGUARDED),
        expectedLabel: options.swapLabels ? "guarded-path" : "unguarded-path",
        expectedCategories: [],
        calculations: [{ algorithmId: "odyssey.stats.mean", version: null, input: [2, 4, 4, 4, 5, 5, 7, 9] }],
        notes: null,
      },
      {
        caseId: GUARDED,
        split: "development",
        artifacts: artifacts(GUARDED),
        expectedLabel: options.swapLabels ? "unguarded-path" : "guarded-path",
        expectedCategories: [],
        calculations: [],
        notes: null,
      },
    ],
  };
}

function dataset(options: { swapLabels?: boolean } = {}) {
  return parseEvaluationDataset(datasetValue(options), { root: ROOT });
}

interface WorldOptions {
  readonly adapter?: HalModelAdapter;
  readonly salCritic?: boolean;
  readonly knowledgeSource?: KnowledgeReferenceSourceProvider | null;
}

interface KnowledgeReferenceSourceProvider {
  readonly selectReferences: () => readonly KnowledgeReferenceSource[];
}

import { sha256Digest } from "../../src/contracts/canonical.ts";
function syntheticKnowledge(): KnowledgeReferenceSourceProvider {
  const content = "# Synthetic defensive review guide\n\n## Logging and validation\n\nValidate every input at the trust boundary before it reaches a security-sensitive operation. Log the decision without logging the secret.\n\n## Session handling\n\nRotate session identifiers after a privilege change.\n";
  return {
    selectReferences: () => [
      {
        referenceId: "skill.synthetic#guide.md",
        extensionId: "skill.synthetic",
        extensionType: "skill",
        extensionVersion: "1.0.0",
        title: "Synthetic defensive review guide",
        sourceId: "example/synthetic",
        sourceRevision: null,
        licence: "MIT",
        contentHash: sha256Digest(content),
        content,
      },
    ],
  };
}

function createWorld(options: WorldOptions = {}) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const registry = createDefaultDomainRegistry();
  const heuristicRegistry = createReasoningRegistry(registry);
  const adapter = options.adapter ?? createDefaultMockHalAdapter(registry);
  const world: EvaluationWorld = {
    store,
    registry,
    heuristicRegistry,
    knowledgeSource: options.knowledgeSource === undefined ? null : options.knowledgeSource,
    contextConfiguration: null,
    providerContextWindowTokens: {},
    legacyLimits: { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 },
    runtimeFor: (missionId) => ({
      supervisor: new ChandraSupervisor(
        createDefaultM0Policy({
          missionId,
          allowedFixtureRoots: [ROOT],
          allowedCapabilities: [...M0_DEFAULT_ALLOWED_CAPABILITIES, SAL_REVIEW_CAPABILITY],
        }),
      ),
      halAdapter: adapter,
    }),
    salCriticFor: options.salCritic ? (recording) => createAdapterSalCritic(recording) : () => null,
    now: () => STAMP,
    clock: () => 0,
  };
  return { world, store };
}

const SCRIPTED_IDENTITY: HalAdapterIdentity = {
  adapterId: "evaluation-scripted",
  providerKind: "mock",
  modelIdentity: "scripted-model",
  syntheticMock: true,
};

function draft(label: string) {
  return {
    statement: "Scripted statement.",
    domainLabel: label,
    basis: "scripted",
    certainty: "high",
    supportingCitations: [{ evidenceId: "source-file-app.py", role: "supporting" }],
    contradictoryCitations: [],
    missingPrerequisites: [],
    limitations: [],
  };
}

function scriptedAdapter(respond: (request: HalModelRequest) => HalUntrustedOutput | null): HalModelAdapter {
  const identity = SCRIPTED_IDENTITY;
  return {
    identity,
    invoke: async (request) => {
      const output = respond(request);
      if (output === null) {
        return { ok: false, adapterIdentity: identity, errorCode: "provider-http-error", message: "scripted failure", retryable: false, providerUsage: null };
      }
      return { ok: true, adapterIdentity: identity, output, providerUsage: null };
    },
  };
}

// A baseline answer is the model's text; the runner parses it like any provider reply.
const envelope = (claim: unknown): HalUntrustedOutput => ({
  syntheticMock: true,
  message: JSON.stringify({ draftClaim: claim }),
  draftClaim: null,
  capabilityProposals: [],
  expansionRequests: [],
  notes: [],
});

function run(world: EvaluationWorld, conditions: readonly ("a" | "b" | "c" | "d" | "e")[], options: { swapLabels?: boolean } = {}) {
  return runEvaluation({
    dataset: dataset(options),
    world,
    conditions,
    repeats: 1,
    split: "development",
    evaluationId: "eval-test",
    odysseyVersion: "test",
    knowledge: [],
  });
}

async function rejection(promise: Promise<unknown>): Promise<EvaluationRunError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof EvaluationRunError) return error;
    throw error;
  }
  throw new Error("expected an EvaluationRunError");
}

describe("evaluation runner", () => {
  test("A and B carry only the explicitly selected generation ceiling", async () => {
    const { world } = createWorld({ knowledgeSource: syntheticKnowledge() });
    const results = await run({...world, contextConfiguration: {hal:{profile:"balanced",outputReservation:3500,generationLimit:1500}}}, ["a","b"]);
    expect(results.requestRecords).toHaveLength(4);
    for(const record of results.requestRecords) expect(record.body).toMatchObject({outputReservation:1500});
  });

  test("baselines check the rendered prompt against the known input capacity before dispatch", async () => {
    const { world } = createWorld({ knowledgeSource: syntheticKnowledge() });
    const outcome = await run({
      ...world,
      contextConfiguration: { hal: { profile: "balanced" } },
      providerContextWindowTokens: { hal: 4496 },
    }, ["a", "b"]);
    expect(outcome.requestRecords).toHaveLength(0);
    expect(outcome.report.results).toHaveLength(4);
    expect(outcome.report.notes.join(" ")).toContain("Requests with references 0,");
    for (const result of outcome.report.results) {
      expect(result.status).toBe("failed");
      expect(result.message).toContain("input capacity");
    }
  });

  test("baselines A and B send public case data only; under the mock they are honestly unparseable", async () => {
    const { world } = createWorld();
    const outcome = await run(world, ["a"]);
    expect(outcome.report.results).toHaveLength(2);
    for (const result of outcome.report.results) {
      expect(result.status).toBe("unparseable");
      expect(result.outcome).toBe("not-scored");
      expect(result.decisionLabel).toBeNull();
    }
    expect(outcome.report.metrics[0]).toMatchObject({ condition: "a", answered: 0, unparseable: 2, completionRate: 0, precision: null });
    // The unanswered positive is a recall miss (one applicable positive, none found); it is not a false negative decision.
    expect(outcome.report.metrics[0]?.confusion).toMatchObject({ applicablePositives: 1, truePositive: 0, falseNegative: 0 });
    expect(outcome.report.metrics[0]?.recall).toBe(0);
    expect(outcome.requestRecords.map((record) => record.purpose)).toEqual(["baseline-conversation", "baseline-conversation"]);
    const body = JSON.stringify(outcome.requestRecords[0]?.body);
    expect(body).toContain("EVIDENCE_DATA_");
    expect(body).not.toContain("REFERENCE_DATA_");
    // The label vocabulary is part of the task; which label is expected for the case is not.
    for (const scorerOnly of ["expectedLabel", "labelSemantics", "expectedCategories", "calculations"]) {
      expect(body).not.toContain(scorerOnly);
    }
    expect(outcome.report.synthetic).toBe(true);
    expect(outcome.report.notes.join(" ")).toContain("mechanics check");
  });

  test("a scripted baseline answer is scored against labels that never entered its request", async () => {
    const { world } = createWorld({
      adapter: scriptedAdapter((request) =>
        request.mode === "conversation" ? envelope(draft("unguarded-path")) : null,
      ),
    });
    const outcome = await run(world, ["a"]);
    const byCase = new Map(outcome.report.results.map((result) => [result.caseId, result]));
    expect(byCase.get(UNGUARDED)).toMatchObject({ status: "answered", decisionLabel: "unguarded-path", outcome: "tp", unsupportedConclusion: false });
    expect(byCase.get(GUARDED)).toMatchObject({ status: "answered", decisionLabel: "unguarded-path", outcome: "fp" });
    expect(outcome.report.metrics[0]).toMatchObject({ precision: 0.5, recall: 1, specificity: 0, labelAccuracy: 0.5, evidenceAttributionRate: 1 });
    expectClose(outcome.report.metrics[0]?.f1 ?? 0, 2 / 3);
    // A baseline that invents an evidence id is an unsupported conclusion.
    const hallucinating = createWorld({
      adapter: scriptedAdapter(() => envelope({ ...draft("unguarded-path"), supportingCitations: [{ evidenceId: "nonexistent.py", role: "supporting" }] })),
    });
    const unsupported = await run(hallucinating.world, ["a"]);
    expect(unsupported.report.results.every((result) => result.unsupportedConclusion)).toBe(true);
    expect(unsupported.report.metrics[0]).toMatchObject({ validEvidence: 0, citedEvidence: 2, evidenceAttributionRate: 0, unsupportedConclusions: 2 });
  });

  test("labels are read only by the scorer: swapping them leaves every model request byte-identical", async () => {
    const first = await run(createWorld({ salCritic: true, knowledgeSource: syntheticKnowledge() }).world, ["a", "b", "c", "d", "e"]);
    const second = await run(createWorld({ salCritic: true, knowledgeSource: syntheticKnowledge() }).world, ["a", "b", "c", "d", "e"], { swapLabels: true });
    expect(second.requestRecords).toHaveLength(first.requestRecords.length);
    expect(JSON.stringify(second.requestRecords)).toBe(JSON.stringify(first.requestRecords));
    for (const record of first.requestRecords) {
      expect(JSON.stringify(record.body)).not.toContain("expectedLabel");
    }
    // … while the scores invert, which is only possible because labels stayed outside the requests.
    expect(first.report.metrics.find((entry) => entry.condition === "c")?.confusion).toMatchObject({ truePositive: 1, trueNegative: 1, falsePositive: 0, falseNegative: 0 });
    expect(second.report.metrics.find((entry) => entry.condition === "c")?.confusion).toMatchObject({ truePositive: 0, trueNegative: 0, falsePositive: 1, falseNegative: 1 });
  });

  test("condition B adds reviewed reference material to the same baseline prompt", async () => {
    const { world } = createWorld({ knowledgeSource: syntheticKnowledge() });
    const withKnowledge = await run(world, ["a", "b"]);
    const aRecord = withKnowledge.requestRecords.find((record) => record.condition === "a");
    const bRecord = withKnowledge.requestRecords.find((record) => record.condition === "b");
    expect(JSON.stringify(aRecord?.body)).not.toContain("REFERENCE_DATA_");
    expect(JSON.stringify(bRecord?.body)).toContain("REFERENCE_DATA_");
    expect(JSON.stringify(bRecord?.body)).toContain("Validate every input at the trust boundary");
    expect(withKnowledge.report.notes.join(" ")).toContain("Condition B reference selection");
    // Under the mock adapter the baseline reply is prose: recorded as unparseable, never as an answer.
    expect(
      withKnowledge.report.results.filter((result) => result.condition === "b").every((result) => result.status === "unparseable"),
    ).toBe(true);
    const missing = createWorld();
    expect((await rejection(run(missing.world, ["b"]))).code).toBe("knowledge-required");
  });

  test("conditions C, D and E run through the Odyssey harness; D resolves the declared calculation in the trusted registry", async () => {
    const { world, store } = createWorld({ salCritic: true, knowledgeSource: syntheticKnowledge() });
    const outcome = await run(world, ["c", "d", "e"]);
    const results = outcome.report.results;
    expect(results.filter((result) => result.condition === "c").map((result) => result.status)).toEqual(["answered", "answered"]);
    expect(results.filter((result) => result.condition === "c").map((result) => [result.caseId, result.outcome])).toEqual([
      [UNGUARDED, "tp"],
      [GUARDED, "tn"],
    ]);
    expect(results.find((result) => result.condition === "c" && result.caseId === UNGUARDED)?.citedEvidenceIds.every((id) => id.length > 0)).toBe(true);

    const dRecord = outcome.requestRecords.find((record) => record.condition === "d" && record.caseId === UNGUARDED);
    const cRecord = outcome.requestRecords.find((record) => record.condition === "c" && record.caseId === UNGUARDED);
    expect(JSON.stringify(dRecord?.body)).toContain("odyssey.stats.mean");
    expect(JSON.stringify(cRecord?.body)).not.toContain("odyssey.stats.mean");
    const dResult = results.find((result) => result.condition === "d" && result.caseId === UNGUARDED);
    expect(JSON.stringify(dRecord?.body)).not.toContain(UNGUARDED);
    const persisted = store.listReasoningRecords("eval-eval-test-d-item1-r1", dResult?.runId ?? "");
    const mean = persisted.find((record) => record.kind === "reasoning-result" && record.algorithm.algorithmId === "odyssey.stats.mean");
    expect(outcome.report.participation?.calculations).toBe(1);
    expect(outcome.report.participation?.sal).toBe(2);
    expect(mean).toMatchObject({ status: "computed", evaluationMode: "deterministic-symbolic" });
    expect(outcome.report.notes.join(" ")).toContain("Condition D: 1 case run(s) declared deterministic calculations");

    const e = results.filter((result) => result.condition === "e");
    expect(e.every((result) => result.sal?.status === "reviewed")).toBe(true);
    expect(outcome.report.metrics.find((entry) => entry.condition === "e")?.salReviews).toEqual({ reviewed: 2 });
    expect(outcome.report.notes.join(" ")).toContain("SAL reviewed independently");
    expect(outcome.report.metrics.every((entry) => entry.tokens.source === "synthetic-mock")).toBe(true);
  });

  test("without a SAL critic, condition E records SAL as unavailable and never simulates a review", async () => {
    const { world, store } = createWorld();
    const outcome = await run(world, ["e"]);
    expect(outcome.report.results.every((result) => result.sal?.status === "unavailable")).toBe(true);
    expect(outcome.report.metrics[0]?.salReviews).toEqual({ unavailable: 2 });
    expect(outcome.report.notes.join(" ")).toContain("no SAL critic was configured");
    for (const [index, result] of outcome.report.results.entries()) {
      const review = store.getSalReview(`eval-eval-test-e-item${index + 1}-r1`, result.runId === null ? "" : result.runId);
      expect(review?.status).toBe("unavailable");
    }
  });

  test("requests are validated before anything runs, and reports persist beside a separate evaluation store", async () => {
    const { world } = createWorld();
    expect((await rejection(run(world, []))).code).toBe("invalid-evaluation-request");
    expect((await rejection(runEvaluation({
      dataset: dataset(),
      world,
      conditions: ["c"],
      repeats: 6,
      split: "development",
      evaluationId: "eval-test",
      odysseyVersion: "test",
      knowledge: [],
    }))).code).toBe("invalid-evaluation-request");
    const heldOut = await rejection(
      runEvaluation({
        dataset: dataset(),
        world,
        conditions: ["c"],
        repeats: 1,
        split: "held-out",
        evaluationId: "eval-test",
        odysseyVersion: "test",
        knowledge: [],
      }),
    );
    expect(heldOut.code).toBe("invalid-evaluation-request");
    expect(heldOut.message).toContain("held-out");

    const outcome = await run(world, ["c"]);
    const directory = createTempRoot("eval-report");
    const written = writeEvaluationRun(directory, outcome);
    expect(written.reportPath.startsWith(directory)).toBe(true);
    writeFileSync(join(directory, "reports", "damaged.json"), "{not json");
    const listing = listEvaluationReports(join(directory, "reports"));
    expect(listing.present).toBe(true);
    expect(listing.errors).toHaveLength(1);
    expect(listing.reports).toHaveLength(1);
    expect(listing.reports[0]).toMatchObject({
      evaluationId: "eval-test",
      synthetic: true,
      datasetId: "synthetic-eval",
      datasetTitle: "Synthetic evaluation",
      contextProfiles: { hal: "legacy", sal: "legacy" },
      components: { reviewedKnowledge: false, deterministicCalculations: false, salReview: false },
    });
    expect(listing.reports[0]?.conditions[0]).toMatchObject({ id: "c", answered: 2, tokens: { source: "synthetic-mock" } });
    expect(JSON.stringify(listing.reports[0])).not.toContain(ROOT);
    removeTempRoot(directory);
  });

  test("a report written before dataset titles were recorded still summarizes with its dataset id, never 'undefined'", async () => {
    const { world } = createWorld();
    const outcome = await run(world, ["c"]);
    const directory = createTempRoot("eval-legacy");
    const legacy = JSON.parse(JSON.stringify(outcome.report)) as { dataset: Record<string, unknown> };
    delete legacy.dataset.title;
    mkdirSync(join(directory, "reports"), { recursive: true });
    writeFileSync(join(directory, "reports", "eval-legacy.json"), JSON.stringify(legacy));
    const listing = listEvaluationReports(join(directory, "reports"));
    expect(listing.errors).toEqual([]);
    const summary = listing.reports[0];
    expect(summary?.evaluationId).toBe("eval-test");
    expect(summary?.datasetTitle).toBe("synthetic-eval");
    expect(JSON.stringify(summary)).not.toContain("undefined");
    removeTempRoot(directory);
  });
});

test("evaluation preflight rejects duplicate conditions before any mission", async () => {
  const { world, store } = createWorld();
  expect((await rejection(run(world, ["a", "a"]))).code).toBe("invalid-evaluation-request");
  expect(store.getMission("eval-eval-test-a-item1-r1")).toBeNull();
});

for (const [name, patch] of Object.entries({
  revision: { domainRevision: "9.9" },
  dcs: { dcsVersion: "9.9" },
  unimplemented: { domainId: "cve-research-applicability", domainRevision: "0.2", questionId: "research-gaps" },
  semantics: { labelSemantics: { positive: ["not-a-label"], negative: ["guarded-path"] } },
  gold: { cases: [{caseId: UNGUARDED, artifacts: artifacts(UNGUARDED), split: "development", expectedLabel: "typo"}] },
})) {
  test("evaluation preflight rejects invalid " + name + " before baseline dispatch", async () => {
    const { world, store } = createWorld();
    const dataset = parseEvaluationDataset({ ...datasetValue() as object, ...patch }, { root: ROOT });
    const error = await rejection(runEvaluation({
      dataset, world, conditions: ["a", "c"], repeats: 1, split: "development",
      evaluationId: "pin", odysseyVersion: "test", knowledge: [],
    }));
    expect(error.code).toBe("invalid-evaluation-request");
    expect(store.getMission("eval-pin-a-item1-r1")).toBeNull();
  });
}

test("evaluation reports actual SAL labels, notes and reasons from stored reviews", async () => {
  const { world, store } = createWorld({ salCritic: true });
  const { report } = await run(world, ["e"]);
  expect(report.metrics[0]?.salLabelAgreement).toBe(1);
  for (const [i, row] of report.results.entries()) {
    const review = store.getSalReview("eval-eval-test-e-item" + (i + 1) + "-r1", row.runId!)!;
    expect(row.sal?.draftLabel).toBe(row.decisionLabel);
    expect(row.sal?.noteCount).toBe(review.notes.length);
  }
  const unavailable = await run(createWorld().world, ["e"]);
  expect(unavailable.report.results[0]?.sal?.message).toContain("No SAL critic");
});

test("evaluation deduplicates baseline IDs across supporting and contradictory citations", async () => {
  const claim = draft("guarded-path");
  const adapter = scriptedAdapter(() => envelope({ ...claim, contradictoryCitations: [
    ...claim.supportingCitations, { evidenceId: "unknown" },
  ] }));
  const outcome = await run(createWorld({adapter}).world, ["a"]);
  expect(outcome.report.metrics[0]).toMatchObject({ citedEvidence: 4, validEvidence: 2, evidenceAttributionRate: 0.5 });
});

for (const condition of ["a", "c"] as const) {
  test("evaluation retains partial provider telemetry in " + condition, async () => {
    const identity = { ...SCRIPTED_IDENTITY, providerKind: "provider", syntheticMock: false } as const;
    const adapter: HalModelAdapter = { identity, invoke: async () => ({
      ok: false, adapterIdentity: identity, errorCode: "timeout", message: "partial", retryable: false,
      providerUsage: { input: 120, output: 12 },
      telemetry: { usagePartial: true, requestCount: 1, latencyMs: 1, httpStatus: 200,
        providerRequestId: null, streamed: true, rawUsage: null },
    }) };
    const { report } = await run(createWorld({adapter}).world, [condition]);
    expect(report.results[0]?.tokens).toMatchObject({source:"partially-reported", input:120, output:12});
    expect(report.metrics[0]?.tokens).toEqual({source:"partially-reported", input:240, output:24, reasoning:null});
  });
}

test("condition B uses the same artifact technology hints as HAL", async () => {
  const guide=syntheticKnowledge().selectReferences()[0]!;
  const docs = ["ruby","python"].map((language,i)=>({...guide,referenceId:"guide-"+language,technologies:[language],
    content:"Short guide "+i,contentHash:sha256Digest("Short guide "+i)}));
  const {world}=createWorld({knowledgeSource:{selectReferences:()=>docs}});
  const r=await run({...world,contextConfiguration:{hal:{profile:"custom",custom:{knowledge:145}}}},["b","c"]);
  expect(r.requestRecords).toHaveLength(4);
  for (const call of r.requestRecords) {
    const body=JSON.stringify(call.body);
    expect(body.includes("guide-python")).toBe(true);
    expect(body.includes("guide-ruby")).toBe(false);
  }
});

for (const [kind, message] of Object.entries({
  refusal: 'I cannot answer. An example would be {"domainLabel":"guarded-path"}.',
  array: '[{"domainLabel":"guarded-path"}]',
  duplicate: '{"domainLabel":"unguarded-path","domain\\u004cabel":"guarded-path"}',
  conflict: '{"domainLabel":"unguarded-path","draftClaim":{"domainLabel":"guarded-path"}}',
})) {
  test("baseline leaves ambiguous output unscored for " + kind, async () => {
    const adapter = scriptedAdapter(() => ({...envelope(null), message}));
    const {report} = await run(createWorld({adapter}).world, ["a"]);
    expect(report.metrics[0]).toMatchObject({answered:0, unparseable:2, labelAccuracy:null});
  });
}

test("baseline preserves quoted braces and repeated keys in distinct citation objects", async () => {
  const message = JSON.stringify({...draft("guarded-path"), statement:'Example "domainLabel": {}',
    supportingCitations:[{evidenceId:"source-file-app.py"}, {evidenceId:"review-contract.json"}]});
  const adapter = scriptedAdapter(() => ({...envelope(null), message}));
  const {report} = await run(createWorld({adapter}).world, ["a"]);
  expect(report.metrics[0]).toMatchObject({answered:2, validEvidence:4});
});

test("evaluation rejects a previously occupied mission anywhere in the schedule before dispatch", async () => {
  const {world,store} = createWorld();
  await run(world, ["c"]);
  expect((await rejection(run(world, ["a","c"]))).code).toBe("invalid-evaluation-request");
  expect(store.getMission("eval-eval-test-a-item1-r1")).toBeNull();
});

test("case and aggregate unsupported decisions agree on non-binary questions", async () => {
  const adapter = scriptedAdapter(() => envelope({...draft("guarded-path"),supportingCitations:[]}));
  const {world} = createWorld({adapter});
  const dataset = parseEvaluationDataset({...datasetValue() as object, cases:[{
    caseId:UNGUARDED, artifacts:artifacts(UNGUARDED), split:"development", expectedLabel:"inconclusive",
  }]}, {root:ROOT});
  const {report} = await runEvaluation({dataset, world, conditions:["a"], repeats:1, split:"development",
    evaluationId:"non-binary", odysseyVersion:"test", knowledge:[]});
  expect(report.results[0]?.outcome).toBe("not-applicable");
  expect(report.results[0]?.unsupportedConclusion).toBe(true);
  expect(report.metrics[0]?.unsupportedConclusions).toBe(1);
});

for (const condition of ["a", "c"] as const) {
  test("a successful call with output counts alone remains partial in " + condition, async () => {
    const inner = scriptedAdapter(() => envelope(draft("guarded-path")));
    const adapter: HalModelAdapter = {
      ...inner,
      invoke: async (request) => ({
        ...await inner.invoke(request),
        providerUsage: { input: null, output: 12 },
      }),
    };
    const { report } = await run(createWorld({ adapter }).world, [condition]);
    expect(report.results[0]?.tokens).toMatchObject({ source: "partially-reported", input: null, output: 12 });
    expect(report.metrics[0]?.tokens).toMatchObject({ source: "partially-reported", input: null, output: 24 });
  });
}

test("M5.14 matched baseline excludes a reference whose bytes changed", async () => {
  const guide=syntheticKnowledge().selectReferences()[0]!;
  const {world}=createWorld({knowledgeSource:{selectReferences:()=>[{...guide,content:"UNVERIFIED_DATA"}]}});
  const result=await run(world,["b","c"]);
  expect(result.requestRecords).toHaveLength(4);
  expect(result.requestRecords.some(call=>JSON.stringify(call.body).includes("UNVERIFIED_DATA"))).toBe(false);
});
