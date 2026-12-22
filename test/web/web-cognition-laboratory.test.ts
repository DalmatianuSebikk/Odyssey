/**
 * M3.2A Cognition laboratory: the declarative statistical catalogue and the one
 * route that evaluates a registered experimental statistical operation. Offline;
 * nothing is persisted, no mission runtime is opened and no provider is called.
 */

import { describe, expect, test } from "bun:test";
import {
  hashCanonicalValue,
  reasoningRecordSemanticDigest,
  validateFoundationalReasoningRecord,
} from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import {
  BAYES_UPDATE,
  DEFAULT_STATISTICAL_OPERATION_LIMITS,
  HeuristicRegistry,
  STATISTICAL_OPERATIONS,
  type HeuristicRegistry as Registry,
  type StatisticalOperation,
} from "../../src/reasoning/index.ts";
import {
  SESSION_HEADER,
  createWebHandler,
  type WebDeps,
  type WebRequest,
  type WebResponse,
} from "../../src/web/api.ts";
import { buildMathematicsCatalogue, evaluateInLaboratory } from "../../src/web/cognition.ts";
import { expectClose } from "../helpers/approx.ts";

const TOKEN = "test-session-token-laboratory-9876543210";
const PORT = 4321;
const DEMO_REGISTRY = new HeuristicRegistry({ mathPrimitives: [] });
const DEMONSTRATION_MISSION = "cognition-demonstration";

/** Names that would suggest a monitored quality metric; the declarative catalogue publishes none. */
const MONITORING_METRIC = /accuracy|precision|recall|brier|calibrat|probab|uptime|success|(?<![A-Za-z])score|latency|throughput/i;

interface Response {
  readonly status: number;
  readonly body: any;
  readonly headers: Readonly<Record<string, string>>;
}

function buildDeps(store: MonolithStore, registry: Registry | null): WebDeps {
  return {
    store,
    registry: createDefaultDomainRegistry(),
    allowedFixtureRoots: [],
    sessionToken: TOKEN,
    port: PORT,
    settingsStore: { load: () => ({ limits: null, defaultSal: false }), save: () => undefined },
    staticFiles: { "/": { body: "<!doctype html><title>odyssey</title>", contentType: "text/html" } },
    openMission: () => {
      throw new Error("Laboratory routes must not open a mission runtime");
    },
    planFixtureDir: () => ({ ok: false, error: "not used" }),
    ...(registry === null ? {} : { heuristicRegistry: registry }),
  };
}

async function call(
  handle: (request: WebRequest) => Promise<WebResponse>,
  partial: Partial<WebRequest> & { path: string },
): Promise<Response> {
  const defaults = { host: `127.0.0.1:${PORT}`, [SESSION_HEADER]: TOKEN, "content-type": "application/json" };
  const { headers: extra, ...rest } = partial;
  const response = await handle({
    method: "GET",
    query: {},
    body: null,
    ...rest,
    headers: extra === undefined ? defaults : { ...defaults, ...extra },
  });
  return { status: response.status, body: JSON.parse(response.body), headers: response.headers };
}

function post(handle: (request: WebRequest) => Promise<WebResponse>, payload: unknown, headers?: Record<string, string>) {
  return call(handle, { method: "POST", path: "/api/cognition/laboratory", body: JSON.stringify(payload), ...(headers ? { headers } : {}) });
}

/** Every key anywhere in a JSON value, so that no monitoring metric is published under a nested name. */
function keysOf(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => keysOf(item, prefix));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => [`${prefix}${key}`, ...keysOf(item, `${prefix}${key}.`)]);
  }
  return [];
}

function issuesOf(record: unknown): readonly string[] {
  return validateFoundationalReasoningRecord(record as any).issues.map((issue) => `${issue.code}: ${issue.message}`);
}

describe("statistical catalogue", () => {
  test("describes every registered operation accurately and publishes no metric", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const catalogue = buildMathematicsCatalogue(store, DEMO_REGISTRY, null).statistical;
    expect(catalogue.registry).toBe("available");
    expect(catalogue.operationCount).toBe(13);
    expect(catalogue.versions).toEqual([{ version: "1.0.0", operations: 13 }]);
    expect(catalogue.families).toEqual([
      { id: "probability-odds", label: "Probability, odds and log-odds", operations: 5 },
      { id: "bayesian-inference", label: "Bayesian inference", operations: 2 },
      { id: "sensitivity-analysis", label: "Sensitivity analysis", operations: 1 },
      { id: "prediction-loss", label: "Statistical prediction loss", operations: 3 },
      { id: "parameter-estimation", label: "Statistical parameter estimation", operations: 2 },
    ]);
    expect(catalogue.limits).toEqual([
      { name: "maxDatasetItems", value: DEFAULT_STATISTICAL_OPERATION_LIMITS.maxDatasetItems },
      { name: "maxSequentialSteps", value: DEFAULT_STATISTICAL_OPERATION_LIMITS.maxSequentialSteps },
      { name: "maxTextLength", value: DEFAULT_STATISTICAL_OPERATION_LIMITS.maxTextLength },
    ]);
    expect(catalogue.statusConvention.length).toBeGreaterThan(40);
    expect(catalogue.entries.map((entry) => entry.operationId)).toEqual(
      STATISTICAL_OPERATIONS.map((operation) => operation.algorithm.algorithmId),
    );
    for (const entry of catalogue.entries) {
      const operation = STATISTICAL_OPERATIONS.find((candidate) => candidate.algorithm.algorithmId === entry.operationId) as StatisticalOperation;
      expect(entry.version).toBe("1.0.0");
      expect(entry.family).toBe(operation.family);
      expect(entry.title).toBe(operation.title);
      expect(entry.purpose).toBe(operation.purpose);
      expect(entry.purpose.length).toBeGreaterThan(20);
      expect(entry.formula).toBe(operation.method);
      expect(entry.inputLabel).toBe(operation.inputLabel);
      expect(entry.fields).toEqual(
        operation.fields.map((field) => ({
          name: field.name,
          label: field.label,
          kind: field.kind,
          description: field.description,
          example: field.example,
          options: field.options ?? null,
        })),
      );
      expect(entry.fields.length).toBeGreaterThan(0);
      for (const field of entry.fields) {
        expect(field.label.length).toBeGreaterThan(0);
        expect(field.description.length).toBeGreaterThan(10);
        expect(field.example.length).toBeGreaterThan(0);
      }
      expect(entry.output).toEqual({ unit: operation.unit, scaleDescription: operation.scaleDescription });
      expect(entry.numericalBoundaries).toEqual(operation.numericalBoundaries);
      expect(entry.assumptions).toEqual(operation.assumptions);
      expect(entry.applicabilityConditions).toEqual(operation.applicabilityConditions);
      expect(entry.limitations).toEqual(operation.limitations);
    }
    expect(keysOf(catalogue).filter((key) => MONITORING_METRIC.test(key))).toEqual([]);
    store.close();
  });

  test("reports an absent registry as unavailable and publishes no operation", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const catalogue = buildMathematicsCatalogue(store, null, null).statistical;
    expect(catalogue.registry).toBe("unavailable");
    expect(catalogue.operationCount).toBe(0);
    expect(catalogue.versions).toEqual([]);
    expect(catalogue.families.map((family) => family.operations)).toEqual([0, 0, 0, 0, 0]);
    expect(catalogue.limits).toEqual([]);
    expect(catalogue.entries).toEqual([]);
    store.close();
  });
});

describe("laboratory evaluation", () => {
  test("runs the registered synthetic demonstration and returns a valid experimental envelope", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, DEMO_REGISTRY));
    const response = await post(handle, { operation: "odyssey.bayes.update", demonstration: true });
    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    const evaluation = response.body.cognition;
    expect(Object.keys(evaluation).sort()).toEqual([
      "demonstrationNote",
      "envelope",
      "experimental",
      "family",
      "input",
      "operation",
      "persisted",
      "source",
      "title",
      "version",
    ]);
    expect(evaluation.operation).toBe("odyssey.bayes.update");
    expect(evaluation.version).toBe("1.0.0");
    expect(evaluation.family).toBe("bayesian-inference");
    expect(typeof evaluation.title).toBe("string");
    expect(evaluation.source).toBe("synthetic-demonstration");
    expect(typeof evaluation.demonstrationNote).toBe("string");
    expect(evaluation.experimental).toBe(true);
    expect(evaluation.persisted).toBe(false);
    expect(evaluation.input).toEqual({ priorProbability: 0.2, likelihoodRatio: 3, evidenceScope: "single-observation", hypothesisLabel: "Synthetic hypothesis", evidenceLabel: "Synthetic evidence" });

    const envelope = evaluation.envelope;
    expect(issuesOf(envelope)).toEqual([]);
    expect(envelope.kind).toBe("reasoning-result");
    expect(envelope.status).toBe("computed");
    expect(envelope.missionId).toBe(DEMONSTRATION_MISSION);
    expect(envelope.runId).toBe(DEMONSTRATION_MISSION);
    expect(envelope.domainId).toBe(DEMONSTRATION_MISSION);
    expect(envelope.evidenceState).toBeNull();
    expect(envelope.inputRefs).toEqual([]);
    expect(envelope.evidenceRefs).toEqual([]);
    expect(envelope.algorithm).toEqual({ algorithmId: "odyssey.bayes.update", version: "1.0.0", category: "probabilistic" });
    expect(envelope.evaluationMode).toBe("experimental-probabilistic");
    expectClose(envelope.measurement.value, 0.4285714286, 1e-9);
    expect(envelope.measurement.unit).toBe("probability");
    expect(envelope.computationalMetadata.deterministic).toBe(true);
    expect(envelope.computationalMetadata.llmCallsUsed).toBe(0);
    expect(envelope.computationalMetadata.boundedLimitApplied).toBe(false);
    const uncertainty = envelope.uncertainty;
    expect(uncertainty.mode).toBe("experimental");
    if (uncertainty.mode === "experimental") {
      expect(uncertainty.calibrated).toBe(false);
      expectClose(uncertainty.probability, 0.4285714286, 1e-9);
      expect(uncertainty.modelVersion).toEqual({
        modelId: "odyssey.bayes.update",
        version: "1.0.0",
        lifecycleState: "candidate",
        parameterDigest: hashCanonicalValue([
          ["priorProbability", 0.2],
          ["evidenceScope", "single-observation"],
          ["likelihoodRatio", 3],
        ]),
      });
      expect(uncertainty.provenance ? uncertainty.provenance.kind : null).toBe("experimental-assumption");
      expect(uncertainty.provenance ? uncertainty.provenance.source : null).toBe("cognition-laboratory synthetic demonstration input");
      expect(uncertainty.provenance ? uncertainty.provenance.estimation : "set").toBeNull();
    }
    expect(header(response.headers, "cache-control")).toContain("no-store");
    expect(header(response.headers, "content-security-policy")).toContain("default-src 'self'");
    store.close();
  });

  test("identifies the source by invocation provenance: a demonstration run is synthetic, an identical operator input is not", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, DEMO_REGISTRY));

    // An actual demonstration run is identified as synthetic by how it was invoked.
    const demonstration = await post(handle, { operation: "odyssey.bayes.update", demonstration: true });
    expect(demonstration.status).toBe(200);
    expect(demonstration.body.cognition.source).toBe("synthetic-demonstration");
    expect(demonstration.body.cognition.demonstrationNote).not.toBeNull();
    const demonstrationProvenance = demonstration.body.cognition.envelope.uncertainty.provenance;
    expect(demonstrationProvenance.kind).toBe("experimental-assumption");
    expect(demonstrationProvenance.source).toBe("cognition-laboratory synthetic demonstration input");

    // The numerically identical input, supplied by the operator without the demonstration flag,
    // remains operator-supplied. Key order is irrelevant: both inputs canonicalize to the same value.
    const identical = await post(handle, {
      operation: "odyssey.bayes.update",
      input: {
        evidenceLabel: "Synthetic evidence",
        likelihoodRatio: 3,
        hypothesisLabel: "Synthetic hypothesis",
        evidenceScope: "single-observation",
        priorProbability: 0.2,
      },
    });
    expect(identical.status).toBe(200);
    const evaluation = identical.body.cognition;
    expect(evaluation.source).toBe("operator-supplied");
    expect(evaluation.demonstrationNote).toBeNull();
    expect(evaluation.input).toEqual(demonstration.body.cognition.input);
    expect(evaluation.envelope.computationalMetadata.inputDigest).toBe(
      demonstration.body.cognition.envelope.computationalMetadata.inputDigest,
    );
    expect(evaluation.envelope.measurement).toEqual(demonstration.body.cognition.envelope.measurement);
    const uncertainty = evaluation.envelope.uncertainty;
    expect(uncertainty.mode).toBe("experimental");
    if (uncertainty.mode === "experimental") {
      expect(uncertainty.calibrated).toBe(false);
      expect(uncertainty.provenance ? uncertainty.provenance.kind : null).toBe("operator-supplied");
      expect(uncertainty.provenance ? uncertainty.provenance.source : null).toBe("cognition-laboratory operator-supplied input");
      expect(uncertainty.parameterProvenance.length).toBeGreaterThan(10);
    }

    // Conversely, the demonstration flag always runs and labels the registered demonstration, whatever input accompanies it.
    const overridden = await post(handle, {
      operation: "odyssey.bayes.update",
      demonstration: true,
      input: { priorProbability: 0.9, likelihoodRatio: 9 },
    });
    expect(overridden.status).toBe(200);
    expect(overridden.body.cognition.source).toBe("synthetic-demonstration");
    expect(overridden.body.cognition.input).toEqual(demonstration.body.cognition.input);

    const supplied = await post(handle, { operation: "odyssey.bayes.update", input: { priorProbability: 0.5, likelihoodRatio: 2 } });
    expect(supplied.status).toBe(200);
    expect(supplied.body.cognition.source).toBe("operator-supplied");
    expect(supplied.body.cognition.input).toEqual({ priorProbability: 0.5, likelihoodRatio: 2 });
    expectClose(supplied.body.cognition.envelope.measurement.value, 2 / 3, 1e-12);
    store.close();
  });

  test("returns the operation's own status for invalid, missing and undefined input instead of a value", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, DEMO_REGISTRY));
    const cases: readonly [unknown, string][] = [
      [{ priorProbability: 1.5, likelihoodRatio: 3 }, "invalid-input"],
      [{}, "missing-observations"],
      [{ priorProbability: 1, likelihoodRatio: 0 }, "inapplicable"],
    ];
    for (const [input, status] of cases) {
      const response = await post(handle, { operation: "odyssey.bayes.update", input });
      expect(response.status).toBe(200);
      expect(response.body.ok).toBe(true);
      const envelope = response.body.cognition.envelope;
      expect(issuesOf(envelope)).toEqual([]);
      expect(envelope.status).toBe(status);
      expect(envelope.measurement).toBeNull();
      expect(envelope.mathematical).toBeUndefined();
      expect(envelope.interpretation.startsWith(`No value was computed (${status})`)).toBe(true);
      expect(envelope.uncertainty.mode).toBe("unavailable");
      if (envelope.uncertainty.mode === "unavailable") {
        expect(envelope.uncertainty.probability).toBeNull();
        expect(envelope.uncertainty.probabilityAvailable).toBe(false);
        expect(envelope.uncertainty.reasonCode).toBe(status);
      }
    }
    store.close();
  });

  test("keeps an exact mathematical infinity serializable and distinct from a value", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, DEMO_REGISTRY));
    const finite = await post(handle, { operation: "odyssey.loss.log-loss", input: { prediction: 0.9, outcome: "negative" } });
    expectClose(finite.body.cognition.envelope.measurement.value, 2.302585092994046, 1e-12);
    const infinite = await post(handle, { operation: "odyssey.loss.log-loss", input: { prediction: 1, outcome: "negative" } });
    const envelope = infinite.body.cognition.envelope;
    expect(envelope.status).toBe("computed");
    expect(envelope.measurement).toBeNull();
    expect(envelope.mathematical.result.logLoss).toEqual({ kind: "positive-infinity" });
    expect(issuesOf(envelope)).toEqual([]);
    expect(JSON.stringify(infinite.body).includes("Infinity")).toBe(false);
    store.close();
  });

  test("refuses unknown operations and versions, an absent registry and malformed requests", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, DEMO_REGISTRY));
    const unknown = await post(handle, { operation: "odyssey.probability.posterior" });
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ ok: false, code: "operation-not-found", error: "No such registered statistical operation." });
    const wrongVersion = await post(handle, { operation: "odyssey.bayes.update", version: "9.9.9" });
    expect(wrongVersion.status).toBe(404);
    expect(wrongVersion.body.code).toBe("operation-not-found");

    const bare = createWebHandler(buildDeps(new MonolithStore({ dbPath: ":memory:" }), null));
    const absent = await post(bare, { operation: "odyssey.bayes.update" });
    expect(absent.status).toBe(503);
    expect(absent.body.code).toBe("registry-unavailable");

    const malformed: readonly unknown[] = [
      {},
      { operation: "bad operation!" },
      { operation: "odyssey.bayes.update", input: [] },
      { operation: "odyssey.bayes.update", input: "prior" },
      { operation: "odyssey.bayes.update", input: null },
      { operation: "odyssey.bayes.update", version: 1 },
      { operation: "odyssey.bayes.update", demonstration: "yes" },
    ];
    for (const payload of malformed) {
      const response = await post(handle, payload);
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("invalid-request");
    }
    const broken = await call(handle, { method: "POST", path: "/api/cognition/laboratory", body: "{not json" });
    expect(broken.status).toBe(400);
    expect(broken.body.code).toBe("invalid-json");
    store.close();
  });

  test("applies the browser trust boundary", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, DEMO_REGISTRY));
    const payload = { operation: "odyssey.bayes.update", demonstration: true };
    const noToken = await post(handle, payload, { [SESSION_HEADER]: "" });
    expect(noToken.status).toBe(403);
    expect(noToken.body.code).toBe("session-token-required");
    const remoteHost = await post(handle, payload, { host: "evil.example" });
    expect(remoteHost.status).toBe(403);
    expect(remoteHost.body.code).toBe("host-not-loopback");
    const crossOrigin = await post(handle, payload, { origin: "http://evil.example" });
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.body.code).toBe("cross-origin-denied");
    const notJson = await post(handle, payload, { "content-type": "text/plain" });
    expect(notJson.status).toBe(403);
    expect(notJson.body.code).toBe("json-required");
    const sameOrigin = await post(handle, payload, { origin: `http://127.0.0.1:${PORT}` });
    expect(sameOrigin.status).toBe(200);
    store.close();
  });

  test("stores nothing and opens no mission runtime", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, DEMO_REGISTRY));
    const before = { missions: store.listMissions().length, records: store.listReasoningRecords(DEMONSTRATION_MISSION).length };
    for (const operation of ["odyssey.bayes.update", "odyssey.loss.score-dataset", "odyssey.beta-bernoulli.posterior-parameters"]) {
      expect((await post(handle, { operation, demonstration: true })).status).toBe(200);
    }
    expect(store.listMissions().length).toBe(before.missions);
    expect(store.listReasoningRecords(DEMONSTRATION_MISSION).length).toBe(before.records);
    expect(store.getMission(DEMONSTRATION_MISSION)).toBeNull();
    expect(buildMathematicsCatalogue(store, DEMO_REGISTRY, null).storedResults.total).toBe(0);
    store.close();
  });

  test("is deterministic for the same input and distinguishes different inputs", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, DEMO_REGISTRY));
    const input = { priorProbability: 0.2, likelihoodRatio: 3 };
    const first = (await post(handle, { operation: "odyssey.bayes.update", input })).body.cognition.envelope;
    const second = (await post(handle, { operation: "odyssey.bayes.update", input })).body.cognition.envelope;
    const other = (await post(handle, { operation: "odyssey.bayes.update", input: { priorProbability: 0.2, likelihoodRatio: 4 } })).body.cognition.envelope;
    expect(second.resultId).toBe(first.resultId);
    expect(second.computationalMetadata.inputDigest).toBe(first.computationalMetadata.inputDigest);
    expect(second.computationalMetadata.cacheKey).toBe(first.computationalMetadata.cacheKey);
    expect(second.measurement).toEqual(first.measurement);
    expect(reasoningRecordSemanticDigest(second)).toBe(reasoningRecordSemanticDigest(first));
    expect(other.resultId.length).toBe(first.resultId.length);
    expect(other.computationalMetadata.cacheKey === first.computationalMetadata.cacheKey).toBe(false);
    store.close();
  });

  test("selects a version explicitly and refuses an ambiguous or unregistered operation", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const secondVersion: StatisticalOperation = { ...BAYES_UPDATE, algorithm: { ...BAYES_UPDATE.algorithm, version: "2.0.0" } };
    const twoVersions = createWebHandler(buildDeps(store, new HeuristicRegistry({ statisticalOperations: [BAYES_UPDATE, secondVersion] })));
    const ambiguous = await post(twoVersions, { operation: "odyssey.bayes.update", demonstration: true });
    expect(ambiguous.status).toBe(404);
    expect(ambiguous.body.code).toBe("operation-not-found");
    const chosen = await post(twoVersions, { operation: "odyssey.bayes.update", version: "2.0.0", demonstration: true });
    expect(chosen.status).toBe(200);
    expect(chosen.body.cognition.version).toBe("2.0.0");
    expect(chosen.body.cognition.envelope.algorithm.version).toBe("2.0.0");
    const explicit = await post(twoVersions, { operation: "odyssey.bayes.update", version: "1.0.0", demonstration: true });
    expect(explicit.body.cognition.version).toBe("1.0.0");

    const empty = createWebHandler(buildDeps(store, new HeuristicRegistry({ statisticalOperations: [] })));
    const refused = await post(empty, { operation: "odyssey.bayes.update", demonstration: true });
    expect(refused.status).toBe(404);
    store.close();
  });

  test("honours cancellation with a cancelled envelope and no value", () => {
    const controller = new AbortController();
    controller.abort();
    const resolution = evaluateInLaboratory(
      DEMO_REGISTRY,
      { operation: "odyssey.bayes.update", version: null, input: {}, demonstration: true },
      controller.signal,
    );
    expect(resolution.ok).toBe(true);
    if (!resolution.ok) return;
    const envelope = resolution.evaluation.envelope;
    expect(envelope.status).toBe("cancelled");
    expect(envelope.measurement).toBeNull();
    expect(envelope.mathematical).toBeUndefined();
    expect(envelope.computationalMetadata.cacheKey).toBeNull();
    expect(issuesOf(envelope)).toEqual([]);
  });
});

function header(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}
