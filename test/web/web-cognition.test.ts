/**
 * M3.1D Cognition workspace: read-model accuracy, mission isolation and web
 * boundaries. Offline; records are seeded through the production commit
 * workflow (CHANDRA validates, MONOLITH persists), never by hand-written rows.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import {
  evidenceReferenceFromRecord,
  hashCanonicalValue,
  sha256Digest,
  type AuditRecord,
  type AuthorizedTransition,
  type EvidenceRecord,
  type EvidenceReference,
  type MissionId,
  type MissionRecord,
  type NormalizedFeatureRecord,
  type RunRecord,
  type RunState,
  MISSION_FAMILIES,
} from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry, createReasoningRegistry } from "../../src/discovery/index.ts";
import { commitHeuristicEvaluation } from "../../src/harness/heuristic-workflow.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import {
  DEFAULT_MATH_PRIMITIVE_LIMITS,
  DEMO_DIGEST_MATCH,
  DEMO_DOCUMENT_INTEGRITY,
  DEMO_TOKEN_LENGTH_OUTLIER,
  HeuristicRegistry,
  MATH_PRIMITIVES,
  createDemoHeuristicRegistry,
  createHeuristicSession,
  type HeuristicRef,
} from "../../src/reasoning/index.ts";
import {
  SESSION_HEADER,
  createWebHandler,
  type WebDeps,
  type WebRequest,
  type WebResponse,
} from "../../src/web/api.ts";
import {
  buildCognitionEvidence,
  buildCognitionOverview,
  buildHeuristicInspection,
  buildMathematicsCatalogue,
} from "../../src/web/cognition.ts";
import { loadStaticAssets } from "../../src/web/server.ts";
import { DOMAIN, NOW, RAW, makeFeature, makeObservation, sizeFeatures, tokenFeatures } from "../helpers/heuristic-fixtures.ts";

const ALPHA = "mission-alpha";
const ALPHA_RUN = "run-alpha-2";
const BETA = "mission-beta";
const BETA_RUN = "run-beta-1";
const BETA_RAW = '{"version":"2.0.0"}';
const DIGEST_A = "a".repeat(64);
const DIGEST_B = "b".repeat(64);
const TOKEN = "test-session-token-cognition-0123456789";
const PORT = 4319;
const STATIC_DIR = resolve("src/web/static");
const VIEWS = ["overview", "mathematics", "heuristics", "evidence", "hypotheses", "learning"] as const;
const DEMO_REGISTRY = createDemoHeuristicRegistry();

/**
 * Names that would suggest a monitored quality or performance metric; none may be fabricated.
 * "score" matches as a whole word only: `zScore` is the z-score statistic a primitive returns.
 */
const MONITORING_METRIC = /accuracy|precision|recall|brier|calibrat|probab|uptime|success|(?<![A-Za-z])score|latency|throughput/i;

interface Scope {
  readonly missionId: string;
  readonly runId: string;
  readonly evidence: EvidenceRecord;
}

interface Response {
  readonly status: number;
  readonly body: any;
  readonly headers: Readonly<Record<string, string>>;
}

function makeMission(missionId: string): MissionRecord {
  return {
    missionId,
    title: "Cognition workspace",
    objective: "Inspect stored reasoning records",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makePinned() {
  const limits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };
  const allowedCapabilities = ["fixture.read", "persistence.local"];
  return {
    domainId: DOMAIN,
    domainRevision: "0.2",
    dcsVersion: "0.1",
    questionId: "applicability",
    limits,
    allowedCapabilities,
    effectiveSettingsHash: hashCanonicalValue({ limits, allowedCapabilities }),
  };
}

function makeRun(missionId: string, runId: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    runId,
    missionId,
    parentRunId: null,
    state: "pending",
    pinned: makePinned(),
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
    ...overrides,
  };
}

function makeTransition(missionId: string, runId: string, from: RunState, to: RunState): AuthorizedTransition {
  const audit: AuditRecord = {
    auditId: `audit_${runId}_${from}_${to}`,
    missionId,
    runId,
    category: "transition",
    action: `transition:${from}:${to}`,
    decision: "allow",
    reasonCode: "authorized-transition",
    reason: "ok",
    decidedAt: NOW,
    metadata: {},
  };
  return {
    missionId,
    runId,
    fromState: from,
    toState: to,
    authorized: true,
    reasonCode: "authorized-transition",
    reason: "ok",
    decidedAt: NOW,
    audit,
  };
}

function makeEvidence(missionId: string, runId: string, raw: string): EvidenceRecord {
  const contentHash = sha256Digest(raw);
  return {
    evidenceId: `ev_${missionId}_${contentHash}`,
    missionId,
    runId,
    artifactKind: "inventory",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash,
    byteLength: raw.length,
    rawContent: raw,
    provenance: {
      sourceId: "manifest.json",
      sourcePath: "/fixtures/manifest.json",
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: NOW,
      derivationLinks: [],
      relationships: [],
    },
  };
}

function openRunningRun(store: MonolithStore, missionId: string, runId: string, raw: string): Scope {
  store.createMission(makeMission(missionId));
  store.createRun(makeRun(missionId, runId));
  store.commitAuthorizedTransition({ transition: makeTransition(missionId, runId, "pending", "running") });
  store.ingestEvidence(missionId, runId, makeEvidence(missionId, runId, raw));
  const evidence = store.listEvidence(missionId, runId).at(0);
  if (evidence === undefined) throw new Error("fixture evidence was not stored");
  return { missionId, runId, evidence };
}

/** One observation per feature, each derived from the scope's evidence and citing it. */
function chain(features: readonly NormalizedFeatureRecord[], scope: Scope) {
  const ref = evidenceReferenceFromRecord(scope.evidence, "/version", "inventory");
  const derivedFrom = [{ nodeKind: "evidence" as const, nodeId: scope.evidence.evidenceId, relation: "derived-from" as const }];
  const observations = features.map((feature) =>
    makeObservation(feature.sourceObservationIds[0] ?? `obs_${feature.featureId}`, {
      missionId: scope.missionId,
      runId: scope.runId,
      propositionKey: `proposition.${feature.featureName}`,
      evidenceRefs: [ref],
      derivedFrom,
    }),
  );
  const cited = features.map((feature) => ({ ...feature, missionId: scope.missionId, runId: scope.runId, evidenceRefs: [ref] }));
  return { observations, features: cited };
}

/** Evaluates a registered heuristic and commits the whole chain through the production workflow. */
function commitChain(store: MonolithStore, scope: Scope, features: readonly NormalizedFeatureRecord[], heuristic: HeuristicRef): void {
  const { observations, features: cited } = chain(features, scope);
  const session = createHeuristicSession({
    registry: createDemoHeuristicRegistry(),
    missionId: scope.missionId,
    runId: scope.runId,
    domainId: DOMAIN,
    missionFamily: "blue-teaming",
    recordedAt: NOW,
  });
  const output = session.evaluate(heuristic, cited);
  // A computed evaluation is carried in `records`; a not-computed one is returned on its own.
  const records = output.records.includes(output.evaluation) ? output.records : [...output.records, output.evaluation];
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId: scope.missionId as MissionId, allowedFixtureRoots: ["/synthetic"] }));
  commitHeuristicEvaluation({
    store,
    supervisor,
    currentRun: makeRun(scope.missionId, scope.runId, { state: "running" }),
    records: [...observations, ...cited, ...records],
    scopedEvidence: [scope.evidence],
    locatorSyntax: "json-pointer",
    now: NOW,
  });
}

/** Declared and observed digest features with ids unique to the stem (MONOLITH rejects a reused id with another value). */
function digestFeatures(stem: string, declared: string, observed: string): NormalizedFeatureRecord[] {
  return [
    makeFeature(`feat_${stem}_declared`, { featureName: "document.declaredDigest", value: declared }),
    makeFeature(`feat_${stem}_observed`, { featureName: "document.observedDigest", value: observed }),
  ];
}

/**
 * Two missions, each with one run and one evidence artifact.
 * ALPHA: a supported digest match; a token-length outlier (one z-score result);
 * a composed integrity evaluation (two components + composition); a digest
 * match with no features (missing-observations). BETA: one mismatching digest match.
 * The outlier demonstration standardizes with the population variance convention.
 */
function seedStore(): MonolithStore {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const alpha = openRunningRun(store, ALPHA, ALPHA_RUN, RAW);
  commitChain(store, alpha, digestFeatures("a", DIGEST_A, DIGEST_A), DEMO_DIGEST_MATCH);
  commitChain(store, alpha, tokenFeatures([10, 12, 14, 16, 18], 40).all, DEMO_TOKEN_LENGTH_OUTLIER);
  commitChain(store, alpha, [...digestFeatures("b", DIGEST_B, DIGEST_B), ...sizeFeatures(128, 128)], DEMO_DOCUMENT_INTEGRITY);
  commitChain(store, alpha, [], DEMO_DIGEST_MATCH);
  const beta = openRunningRun(store, BETA, BETA_RUN, BETA_RAW);
  commitChain(store, beta, digestFeatures("beta", DIGEST_A, DIGEST_B), DEMO_DIGEST_MATCH);
  return store;
}

function expectCloseTo(actual: number | null | undefined, expected: number): void {
  expect(Math.abs((actual ?? Number.NaN) - expected)).toBeLessThan(1e-10);
}

/** The classification a stored evaluation carries, for exact comparison. */
function classificationOf(
  evaluation: { outcome?: unknown; evidenceSemantics?: unknown; unregistered?: unknown } | undefined,
): { outcome: unknown; evidenceSemantics: unknown; unregistered: unknown } {
  return { outcome: evaluation?.outcome, evidenceSemantics: evaluation?.evidenceSemantics, unregistered: evaluation?.unregistered };
}

function buildDeps(store: MonolithStore, options: { registry?: HeuristicRegistry | null; staticFiles?: WebDeps["staticFiles"] } = {}): WebDeps {
  const registry = options.registry ?? null;
  return {
    store,
    registry: createDefaultDomainRegistry(),
    allowedFixtureRoots: [],
    sessionToken: TOKEN,
    port: PORT,
    settingsStore: { load: () => ({ limits: null, defaultSal: false }), save: () => undefined },
    staticFiles: options.staticFiles ?? { "/": { body: "<!doctype html><title>odyssey</title>", contentType: "text/html" } },
    // Read-only Cognition views never build a mission runtime; only knowledge entry (M3.2B) does,
    // and it is exercised in test/web/web-knowledge.test.ts.
    openMission: () => {
      throw new Error("Read-only Cognition routes must not open a mission runtime");
    },
    planFixtureDir: () => ({ ok: false, error: "not used" }),
    // An absent registry (undefined or null) leaves the dependency out, as an embedding without one would.
    ...(registry === null ? {} : { heuristicRegistry: registry }),
  };
}

async function call(handle: (request: WebRequest) => Promise<WebResponse>, partial: Partial<WebRequest> & { path: string }): Promise<Response> {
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

/** HTTP header names are case-insensitive. */
function header(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/** Every key anywhere in a JSON payload. */
function allKeys(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) allKeys(item, found);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      found.add(key);
      allKeys(item, found);
    }
  }
  return found;
}

describe("mathematics catalogue", () => {
  test("lists every registered primitive in registry order under its declared version", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const catalogue = buildMathematicsCatalogue(store, DEMO_REGISTRY, null);
    expect(catalogue.registry).toBe("available");
    expect(catalogue.algorithmCount).toBe(14);
    expect(catalogue.entries.map((entry) => entry.algorithmId)).toEqual(
      MATH_PRIMITIVES.map((primitive) => primitive.algorithm.algorithmId),
    );
    expect(catalogue.versions).toEqual([{ version: "1.0.0", algorithms: 14 }]);
    expect(catalogue.groups).toEqual([
      { id: "statistics", label: "Statistics", algorithms: 8 },
      { id: "similarity", label: "Similarity", algorithms: 4 },
      { id: "information-theory", label: "Information theory", algorithms: 2 },
    ]);
    store.close();
  });

  test("reads formula, units and declared conditions from the registered implementation", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const entries = buildMathematicsCatalogue(store, DEMO_REGISTRY, null).entries;
    expect(entries).toHaveLength(MATH_PRIMITIVES.length);
    for (const [index, primitive] of MATH_PRIMITIVES.entries()) {
      const entry = entries[index]!;
      expect(entry.algorithmId).toBe(primitive.algorithm.algorithmId);
      expect(entry.version).toBe(primitive.algorithm.version);
      expect(entry.formula).toBe(primitive.method);
      expect(entry.output).toEqual({ unit: primitive.unit, scaleDescription: primitive.scaleDescription });
      expect(entry.input?.label).toBe(primitive.inputLabel);
      expect(entry.assumptions).toEqual(primitive.assumptions);
      expect(entry.applicabilityConditions).toEqual(primitive.applicabilityConditions);
      expect(entry.limitations).toEqual(primitive.limitations);
      expect(entry.purpose?.length ?? 0).toBeGreaterThan(20);
      expect(entry.input?.conventions?.length ?? 0).toBeGreaterThan(10);
      expect(entry.demonstration.envelope?.mathematical?.method).toBe(primitive.method);
    }
    store.close();
  });

  test("states the bounded-computation limits each primitive enforces, at their default values", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    expect(DEFAULT_MATH_PRIMITIVE_LIMITS).toEqual({
      maxSamples: 1_000_000,
      maxStringLength: 20_000,
      maxPairwiseCells: 4_000_000,
      maxSetSize: 100_000,
    });
    const applicable: Record<string, string[]> = {
      "odyssey.stats.mean": ["maxSamples"],
      "odyssey.stats.median": ["maxSamples"],
      "odyssey.stats.population-variance": ["maxSamples"],
      "odyssey.stats.sample-variance": ["maxSamples"],
      "odyssey.stats.population-standard-deviation": ["maxSamples"],
      "odyssey.stats.sample-standard-deviation": ["maxSamples"],
      "odyssey.stats.median-absolute-deviation": ["maxSamples"],
      "odyssey.stats.z-score": ["maxSamples"],
      "odyssey.similarity.levenshtein": ["maxStringLength", "maxPairwiseCells"],
      "odyssey.similarity.normalized-levenshtein": ["maxStringLength", "maxPairwiseCells"],
      "odyssey.similarity.hamming": ["maxStringLength"],
      "odyssey.similarity.jaccard": ["maxSetSize"],
      "odyssey.information.frequency-distribution": ["maxSamples", "maxStringLength"],
      "odyssey.information.shannon-entropy": ["maxSamples", "maxStringLength"],
    };
    const entries = buildMathematicsCatalogue(store, DEMO_REGISTRY, null).entries;
    expect(entries.map((entry) => entry.algorithmId).sort()).toEqual(Object.keys(applicable).sort());
    for (const entry of entries) {
      expect(entry.limits.map((limit) => limit.name)).toEqual(applicable[entry.algorithmId]);
      for (const limit of entry.limits) expect(limit.value).toBe(DEFAULT_MATH_PRIMITIVE_LIMITS[limit.name]);
    }
    store.close();
  });

  test("demonstrates each primitive on synthetic input, matching values derived here by hand", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    // Sample [4, 8, 15, 16, 23, 42]: sum 108, mean 18, squared deviations 196+100+9+4+25+576 = 910.
    // Levenshtein(kitten, sitting) = 3; "101101"/"111100" differ in two positions;
    // {a,b,c,d} ∩ {c,d,e,f} = 2 of 6; entropy of counts (4, 2, 1) over 7 symbols.
    const expected: Record<string, number> = {
      "odyssey.stats.mean": 18,
      "odyssey.stats.median": 15.5,
      "odyssey.stats.population-variance": 910 / 6,
      "odyssey.stats.sample-variance": 910 / 5,
      "odyssey.stats.population-standard-deviation": Math.sqrt(910 / 6),
      "odyssey.stats.sample-standard-deviation": Math.sqrt(910 / 5),
      "odyssey.stats.median-absolute-deviation": 7.5,
      "odyssey.stats.z-score": 24 / Math.sqrt(910 / 5),
      "odyssey.similarity.levenshtein": 3,
      "odyssey.similarity.normalized-levenshtein": (7 - 3) / 7,
      "odyssey.similarity.hamming": 2,
      "odyssey.similarity.jaccard": 2 / 6,
      "odyssey.information.frequency-distribution": 3,
      "odyssey.information.shannon-entropy": -((4 / 7) * Math.log2(4 / 7) + (2 / 7) * Math.log2(2 / 7) + (1 / 7) * Math.log2(1 / 7)),
    };
    const entries = buildMathematicsCatalogue(store, DEMO_REGISTRY, null).entries;
    expect(entries.map((entry) => entry.algorithmId).sort()).toEqual(Object.keys(expected).sort());
    for (const entry of entries) {
      const demonstration = entry.demonstration;
      expect(demonstration.synthetic).toBe(true);
      expect(demonstration.persisted).toBe(false);
      expect(typeof demonstration.note).toBe("string");
      expect(demonstration.input).not.toBeNull();
      const envelope = demonstration.envelope;
      if (envelope === null) throw new Error(`no demonstration for ${entry.algorithmId}`);
      expect({
        kind: envelope.kind,
        status: envelope.status,
        missionId: envelope.missionId,
        runId: envelope.runId,
        evidenceState: envelope.evidenceState,
        inputRefs: envelope.inputRefs,
        evidenceRefs: envelope.evidenceRefs,
      }).toEqual({
        kind: "reasoning-result",
        status: "computed",
        missionId: "cognition-demonstration",
        runId: "cognition-demonstration",
        evidenceState: null,
        inputRefs: [],
        evidenceRefs: [],
      });
      expect(envelope.algorithm).toEqual({ algorithmId: entry.algorithmId, version: entry.version, category: "measurement" });
      expectCloseTo(envelope.measurement?.value, expected[entry.algorithmId]!);
      expect(envelope.measurement?.unit).toBe(entry.output.unit);
    }
    store.close();
  });

  test("computes demonstrations for the response only and persists nothing", () => {
    const store = seedStore();
    const before = {
      missions: store.listMissions().length,
      alphaRecords: store.listReasoningRecords(ALPHA).length,
      betaRecords: store.listReasoningRecords(BETA).length,
      alphaEvidence: store.listEvidence(ALPHA).length,
    };
    buildMathematicsCatalogue(store, DEMO_REGISTRY, null);
    expect({
      missions: store.listMissions().length,
      alphaRecords: store.listReasoningRecords(ALPHA).length,
      betaRecords: store.listReasoningRecords(BETA).length,
      alphaEvidence: store.listEvidence(ALPHA).length,
    }).toEqual(before);
    expect(store.getMission("cognition-demonstration" as MissionId)).toBeNull();
    store.close();
  });

  test("lists stored mathematical results for the mission in focus only", () => {
    const store = seedStore();
    const alphaCatalogue = buildMathematicsCatalogue(store, DEMO_REGISTRY, ALPHA);
    expect(alphaCatalogue.focusMissionId).toBe(ALPHA);
    const alpha = alphaCatalogue.storedResults;
    expect({ missions: alpha.missions, total: alpha.total, truncatedMissions: alpha.truncatedMissions }).toEqual({
      missions: [ALPHA],
      total: 1,
      truncatedMissions: [],
    });
    expect(alpha.byStatus).toEqual([{ value: "computed", count: 1 }]);
    expect(alpha.results.map((result) => result.algorithm.algorithmId)).toEqual(["odyssey.stats.z-score"]);
    // Lengths [10, 12, 14, 16, 18] have mean 14 and squared deviations 40; the demonstration
    // declares the population variance convention (40 / 5 = 8). The subject is 40.
    expectCloseTo(alpha.results[0]?.measurement?.value, 26 / Math.sqrt(40 / 5));

    const betaCatalogue = buildMathematicsCatalogue(store, DEMO_REGISTRY, BETA);
    expect(betaCatalogue.focusMissionId).toBe(BETA);
    const beta = betaCatalogue.storedResults;
    expect({ missions: beta.missions, total: beta.total, truncatedMissions: beta.truncatedMissions }).toEqual({
      missions: [BETA],
      total: 0,
      truncatedMissions: [],
    });
    expect(beta.byStatus).toEqual([]);
    expect(beta.results).toEqual([]);
    store.close();
  });

  test("reports the registry as unavailable and lists nothing when none is supplied", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const catalogue = buildMathematicsCatalogue(store, null, null);
    expect(catalogue.registry).toBe("unavailable");
    expect(catalogue.algorithmCount).toBe(0);
    expect(catalogue.entries).toEqual([]);
    expect(catalogue.versions).toEqual([]);
    expect(catalogue.groups.map((group) => group.algorithms)).toEqual([0, 0, 0]);
    store.close();
  });
});

/** Every string value anywhere in a JSON payload. */
function stringValues(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") found.push(value);
  else if (Array.isArray(value)) {
    for (const item of value) stringValues(item, found);
  } else if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) stringValues(item, found);
  }
  return found;
}

/**
 * Monitoring metrics found in a JSON payload, as `key=value`. A key named after a
 * metric may only declare the metric absent: `probabilityAvailable: false` and
 * `probability: null` are how the reasoning contracts state that no probability
 * exists. Any measured value under such a key is reported.
 */
function makeMissionId(value: string): MissionId {
  return value as MissionId;
}

function pickProducer(producer: {
  producerId: string;
  domainId: string;
  domainRevision: string;
  applicableMissionFamilies: readonly string[];
  unspecifiedMissionFamily: string;
  heuristics: readonly { heuristicId: string; version: string }[];
  knowledge: readonly unknown[];
}): unknown {
  return {
    producerId: producer.producerId,
    domainId: producer.domainId,
    domainRevision: producer.domainRevision,
    applicableMissionFamilies: producer.applicableMissionFamilies,
    unspecifiedMissionFamily: producer.unspecifiedMissionFamily,
    heuristics: producer.heuristics.map((heuristic) => `${heuristic.heuristicId}@${heuristic.version}`),
    knowledgeCount: producer.knowledge.length,
  };
}

function metricMeasurements(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) metricMeasurements(item, found);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      // The literal "none" declares that a capability is unavailable; it is never a measurement.
      if (MONITORING_METRIC.test(key) && item !== false && item !== null && item !== "none") {
        found.push(`${key}=${JSON.stringify(item)}`);
      }
      metricMeasurements(item, found);
    }
  }
  return found;
}

describe("heuristic inspection", () => {
  test("describes every registered definition with its inputs, dependencies and propositions", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const inspection = buildHeuristicInspection(store, DEMO_REGISTRY, null);
    expect({
      registry: inspection.registry,
      focusMissionId: inspection.focusMissionId,
      evaluations: inspection.evaluations,
      unregisteredEvaluationCount: inspection.unregisteredEvaluationCount,
      truncatedMissions: inspection.truncatedMissions,
    }).toEqual({ registry: "available", focusMissionId: null, evaluations: [], unregisteredEvaluationCount: 0, truncatedMissions: [] });
    const definitions = Object.fromEntries(inspection.definitions.map((definition) => [definition.heuristicId, definition]));
    expect(Object.keys(definitions).sort()).toEqual([
      "demo.document.digest-match",
      "demo.document.integrity",
      "demo.document.size-match",
      "demo.token.length-outlier",
    ]);

    const digest = definitions["demo.document.digest-match"]!;
    expect({
      version: digest.version,
      kind: digest.kind,
      domainId: digest.domainId,
      dependencies: digest.dependencies,
      composition: digest.composition,
      evidenceSemantics: digest.evidenceSemantics,
      evaluation: digest.evaluation,
    }).toEqual({
      version: "1.0.0",
      kind: "deterministic",
      domainId: "cross-domain",
      dependencies: [],
      composition: null,
      evidenceSemantics: "observation-aggregation",
      evaluation: { state: "not-evaluated", recordCount: 0, byStatus: [], latestRecordedAt: null },
    });
    expect(digest.inputs.map((input) => input.featureName)).toEqual(["document.declaredDigest", "document.observedDigest"]);
    expect(digest.inputs.map((input) => input.schemaVersion)).toEqual(["sha256-hex-v1", "sha256-hex-v1"]);
    expect(digest.propositions.map((proposition) => proposition.propositionKey)).toEqual(["demo.document.digest-match"]);

    const size = definitions["demo.document.size-match"]!;
    expect(size.inputs.map((input) => input.featureName)).toEqual(["document.declaredByteLength", "document.observedByteLength"]);
    expect(size.evidenceSemantics).toBe("observation-aggregation");

    const token = definitions["demo.token.length-outlier"]!;
    expect(token.dependencies).toEqual([{ kind: "math-primitive", algorithmId: "odyssey.stats.z-score", version: "1.0.0" }]);
    expect(token.inputs.map((input) => input.featureName)).toEqual(["token.length", "subject.tokenLength"]);
    expect(token.propositions.map((proposition) => proposition.propositionKey)).toEqual(["demo.token.unusual-length"]);
    expect(token.evidenceSemantics).toBe("observation-aggregation");

    const integrity = definitions["demo.document.integrity"]!;
    expect(integrity.kind).toBe("composed");
    expect(integrity.composition?.operator).toBe("and");
    expect(integrity.composition?.components.map((component) => component.heuristicId).sort()).toEqual([
      "demo.document.digest-match",
      "demo.document.size-match",
    ]);
    expect(integrity.limits).toBeNull();
    expect(integrity.evidenceSemantics).toBe("four-valued-logical-composition");

    // Declared text is carried over from the registered definition, not restated.
    for (const definition of inspection.definitions) {
      const registered = DEMO_REGISTRY.resolve({ heuristicId: definition.heuristicId, version: definition.version });
      if (registered === null) throw new Error(`unregistered ${definition.heuristicId}`);
      expect({
        name: definition.name,
        description: definition.description,
        missionFamilies: definition.missionFamilies,
        requiredFeatureNames: definition.requiredFeatureNames,
        inputs: definition.inputs,
        dependencies: definition.dependencies,
        propositions: definition.propositions,
        evaluationMode: definition.evaluationMode,
        assumptions: definition.assumptions,
        applicabilityConditions: definition.applicabilityConditions,
        limitations: definition.limitations,
        outputSemantics: definition.outputSemantics,
        descriptorDigest: definition.descriptorDigest,
      }).toEqual({
        name: registered.heuristic.definition.name,
        description: registered.heuristic.definition.description,
        missionFamilies: registered.heuristic.definition.missionFamilies,
        requiredFeatureNames: registered.heuristic.definition.requiredFeatureNames,
        inputs: registered.heuristic.inputs,
        dependencies: registered.heuristic.dependencies,
        propositions: registered.heuristic.propositions,
        evaluationMode: registered.heuristic.evaluationMode,
        assumptions: registered.heuristic.definition.assumptions,
        applicabilityConditions: registered.heuristic.definition.applicabilityConditions,
        limitations: registered.heuristic.definition.limitations,
        outputSemantics: registered.heuristic.definition.outputSemantics,
        descriptorDigest: registered.descriptorDigest,
      });
      expect(/^sha256:[0-9a-f]{64}$/.test(definition.descriptorDigest)).toBe(true);
    }
    store.close();
  });

  test("distinguishes computed from missing evaluations, and measurements from evidence states", () => {
    const store = seedStore();
    const inspection = buildHeuristicInspection(store, DEMO_REGISTRY, ALPHA);
    expect(inspection.focusMissionId).toBe(ALPHA);
    expect(
      inspection.evaluations.map((evaluation) => `${evaluation.record.heuristicId}:${evaluation.record.status}:${evaluation.outcome}`).sort(),
    ).toEqual(
      [
        "demo.document.digest-match:computed:computed",
        "demo.document.digest-match:computed:computed",
        "demo.document.digest-match:missing-observations:not-computed",
        "demo.document.integrity:computed:computed",
        "demo.document.size-match:computed:computed",
        "demo.token.length-outlier:computed:computed",
      ].sort(),
    );

    // A numerical measurement is not an evidence state, and an evidence state is not a probability.
    const token = inspection.evaluations.find((evaluation) => evaluation.record.heuristicId === "demo.token.length-outlier");
    expect(classificationOf(token)).toEqual({ outcome: "computed", evidenceSemantics: "observation-aggregation", unregistered: false });
    expectCloseTo(token?.record.measurement?.value, 26 / Math.sqrt(40 / 5));
    expect(["unknown", "supported", "contradicted", "conflict"]).toContain(token?.record.evidenceState?.state);

    // A composed evaluation is a four-valued logical combination: it carries a state and no measurement.
    const integrity = inspection.evaluations.find((evaluation) => evaluation.record.heuristicId === "demo.document.integrity");
    expect(classificationOf(integrity)).toEqual({ outcome: "computed", evidenceSemantics: "four-valued-logical-composition", unregistered: false });
    expect(integrity?.record.measurement).toBeNull();
    expect(["unknown", "supported", "contradicted", "conflict"]).toContain(integrity?.record.evidenceState?.state);

    // A missing result explains itself; it is not a negative one.
    const missing = inspection.evaluations.filter((evaluation) => evaluation.record.status === "missing-observations");
    expect(missing).toHaveLength(1);
    expect(classificationOf(missing[0])).toEqual({ outcome: "not-computed", evidenceSemantics: "observation-aggregation", unregistered: false });
    expect(missing[0]?.record.measurement).toBeNull();
    expect(missing[0]?.record.evidenceState).toBeNull();
    expect(missing[0]?.record.contradictingObservationIds).toEqual([]);
    expect(missing[0]?.record.gaps.length).toBeGreaterThan(0);

    const evaluations = Object.fromEntries(inspection.definitions.map((definition) => [definition.heuristicId, definition.evaluation]));
    expect(evaluations["demo.document.digest-match"]).toEqual({
      state: "recorded",
      recordCount: 3,
      byStatus: [
        { value: "computed", count: 2 },
        { value: "missing-observations", count: 1 },
      ],
      latestRecordedAt: NOW,
    });
    expect(evaluations["demo.document.integrity"]).toEqual({
      state: "recorded",
      recordCount: 1,
      byStatus: [{ value: "computed", count: 1 }],
      latestRecordedAt: NOW,
    });
    expect(evaluations["demo.document.size-match"]).toEqual(evaluations["demo.document.integrity"]);
    expect(evaluations["demo.token.length-outlier"]).toEqual(evaluations["demo.document.integrity"]);

    // Records are passed through verbatim.
    const byId = (a: { evaluationId: string }, b: { evaluationId: string }) => a.evaluationId.localeCompare(b.evaluationId);
    expect([...inspection.evaluations.map((evaluation) => evaluation.record)].sort(byId)).toEqual(
      store.listReasoningRecords(ALPHA).filter((record) => record.kind === "heuristic-evaluation").sort(byId),
    );

    const beta = buildHeuristicInspection(store, DEMO_REGISTRY, BETA);
    expect(beta.evaluations).toHaveLength(1);
    expect(classificationOf(beta.evaluations[0])).toEqual({
      outcome: "computed",
      evidenceSemantics: "observation-aggregation",
      unregistered: false,
    });
    expect(beta.evaluations[0]?.record.heuristicId).toBe("demo.document.digest-match");
    store.close();
  });

  test("marks stored evaluations whose heuristic version is not registered in this process", () => {
    const store = seedStore();
    const empty = buildHeuristicInspection(store, new HeuristicRegistry(), ALPHA);
    expect(empty.registry).toBe("available");
    expect(empty.definitions).toEqual([]);
    expect(empty.evaluations).toHaveLength(6);
    expect(empty.unregisteredEvaluationCount).toBe(6);
    for (const evaluation of empty.evaluations) {
      expect({ evidenceSemantics: evaluation.evidenceSemantics, unregistered: evaluation.unregistered }).toEqual({
        unregistered: true,
        evidenceSemantics: "unknown",
      });
    }

    const none = buildHeuristicInspection(store, null, ALPHA);
    expect(none.registry).toBe("unavailable");
    expect(none.definitions).toEqual([]);
    expect(none.evaluations).toHaveLength(6);
    expect(none.unregisteredEvaluationCount).toBe(6);
    store.close();
  });
});

describe("cognition evidence and lineage", () => {
  test("shows evidence → observation → feature → result lineage for the mission in focus", () => {
    const store = seedStore();
    const cognition = buildCognitionEvidence(store, ALPHA);
    expect(cognition.focusMissionId).toBe(ALPHA);
    expect(cognition.missions).toHaveLength(1);
    const lineage = cognition.missions[0];
    if (lineage === undefined) throw new Error("no lineage");
    expect(lineage.missionId).toBe(ALPHA);
    expect(lineage.truncated).toBe(false);
    expect(lineage.counts).toEqual({
      evidence: 1,
      observation: 12,
      feature: 12,
      "heuristic-evaluation": 6,
      "reasoning-result": 1,
      hypothesis: 0,
      "assessment-revision": 0,
    });
    expect(lineage.nodes).toHaveLength(32);
    expect(new Set(lineage.nodes.map((node) => node.missionId))).toEqual(new Set([ALPHA]));

    const evidenceNodes = lineage.nodes.filter((node) => node.nodeKind === "evidence");
    expect(evidenceNodes).toHaveLength(1);
    expect(evidenceNodes[0]?.evidence).toEqual({
      artifactKind: "inventory",
      mediaType: "application/json",
      contentHash: sha256Digest(RAW),
      byteLength: RAW.length,
      synthetic: true,
      basis: "observed",
      trustClass: "untrusted-artifact",
    });
    for (const node of lineage.nodes.filter((item) => item.nodeKind !== "evidence")) expect(node.evidence).toBeNull();

    const relations = new Set(lineage.links.map((link) => `${link.from.nodeKind}-${link.relation}->${link.to.nodeKind}`));
    for (const relation of [
      "evidence-derived-from->observation",
      "observation-normalized-from->feature",
      "feature-evaluated-from->reasoning-result",
      "feature-evaluated-from->heuristic-evaluation",
      "heuristic-evaluation-derived-from->heuristic-evaluation",
      "evidence-cites->observation",
      "evidence-cites->feature",
      "evidence-cites->heuristic-evaluation",
      "evidence-cites->reasoning-result",
    ]) {
      expect(relations.has(relation)).toBe(true);
    }
    expect(lineage.links.every((link) => link.resolved)).toBe(true);

    // Every evidence reference on every stored record is checked against the stored artifact.
    const referenceCount = store
      .listReasoningRecords(ALPHA)
      .reduce((sum, record) => sum + record.evidenceRefs.length, 0);
    expect(referenceCount).toBe(30);
    expect(lineage.integrity).toEqual({ referencesChecked: 30, referencesIntact: 30, issues: [] });

    // Raw evidence content never leaves the mission partition through this model.
    expect(allKeys(cognition).has("rawContent")).toBe(false);
    expect(stringValues(cognition).some((text) => text.includes(RAW))).toBe(false);
    store.close();
  });

  test("keeps missions apart and reports an unknown mission as empty", () => {
    const store = seedStore();
    const beta = buildCognitionEvidence(store, BETA).missions[0];
    expect(beta?.missionId).toBe(BETA);
    expect(beta?.counts).toEqual({
      evidence: 1,
      observation: 2,
      feature: 2,
      "heuristic-evaluation": 1,
      "reasoning-result": 0,
      hypothesis: 0,
      "assessment-revision": 0,
    });
    expect(new Set(beta?.nodes.map((node) => node.missionId))).toEqual(new Set([BETA]));
    expect(beta?.nodes.find((node) => node.nodeKind === "evidence")?.evidence?.contentHash).toBe(sha256Digest(BETA_RAW));
    expect(stringValues(beta ?? {}).some((text) => text.includes(RAW))).toBe(false);

    const alpha = buildCognitionEvidence(store, ALPHA).missions[0];
    expect(stringValues(alpha ?? {}).some((text) => text.includes(BETA_RAW))).toBe(false);
    expect(buildCognitionEvidence(store, "mission-missing")).toEqual({ focusMissionId: "mission-missing", missions: [] });
    store.close();
  });

  test("reports references that fail the contract validator instead of hiding them", () => {
    const evidence = makeEvidence(ALPHA, ALPHA_RUN, RAW);
    const reference = evidenceReferenceFromRecord(evidence, "/version", "inventory");
    const lineageOf = (record: NormalizedFeatureRecord) =>
      buildCognitionEvidence(
        {
          getMission: () => makeMission(ALPHA),
          listMissions: () => [makeMission(ALPHA)],
          listReasoningRecords: () => [record],
          listEvidence: () => [evidence],
        } as unknown as MonolithStore,
        ALPHA,
      ).missions[0]!;

    // A well-formed digest that does not match the stored artifact.
    const tampered = lineageOf(
      makeFeature("feat_tampered", { evidenceRefs: [{ ...reference, contentHash: `sha256:${"0".repeat(64)}` }] }),
    );
    expect({ referencesChecked: tampered.integrity.referencesChecked, referencesIntact: tampered.integrity.referencesIntact }).toEqual({
      referencesChecked: 1,
      referencesIntact: 0,
    });
    expect(tampered.integrity.issues.map((issue) => issue.code)).toEqual(["evidence-hash-mismatch"]);
    expect(tampered.integrity.issues[0]?.nodeId).toBe("feat_tampered");

    // One malformed reference can raise several issues; it is still one reference checked.
    const unknown = lineageOf(
      makeFeature("feat_unknown", {
        evidenceRefs: [{ ...reference, evidenceId: "ev_missing", contentHash: "not-a-digest" as EvidenceReference["contentHash"] }],
      }),
    );
    expect(unknown.integrity.referencesChecked).toBe(1);
    expect(unknown.integrity.referencesIntact).toBe(0);
    expect(unknown.integrity.issues.map((issue) => issue.code).sort()).toEqual(["evidence-not-in-scope", "invalid-evidence-reference"]);
    expect(unknown.links.some((link) => link.relation === "cites" && !link.resolved)).toBe(true);
    expect(unknown.links.some((link) => link.relation === "normalized-from" && !link.resolved)).toBe(true);
  });

  test("reports a mission larger than the inspection bound as truncated, never as complete", () => {
    const many = Array.from({ length: 501 }, (_, index) => makeFeature(`feat_${index}`));
    const lineage = buildCognitionEvidence(
      {
        getMission: () => makeMission(ALPHA),
        listMissions: () => [makeMission(ALPHA)],
        listReasoningRecords: () => many,
        listEvidence: () => [],
      } as unknown as MonolithStore,
      ALPHA,
    ).missions[0]!;
    expect(lineage.truncated).toBe(true);
    expect(lineage.counts.feature).toBe(500);
  });
});

describe("cognition overview", () => {
  const IMPLEMENTED_SUBSYSTEMS = [
    "mathematics",
    "heuristic-registry",
    "heuristic-runtime",
    "reasoning-persistence",
    "chandra-validation",
    "cognition-inspection",
    "statistical-mathematics",
    "knowledge-ledger",
    "statistical-calibration",
    "brier-score-monitoring",
  ];
  const PLANNED_CAPABILITIES = [
    "bayesian-inference",
    "autonomous-hypothesis-evaluation",
    "expanded-independent-sal-review",
    "parallel-evaluation-status",
    "adaptive-learning",
    "formal-state-model-verification",
  ];

  test("reports what is registered, what is planned, and which subsystems take part in mission runs", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const overview = buildCognitionOverview(store, DEMO_REGISTRY, null);

    expect(Object.keys(overview).sort()).toEqual([
      "computation",
      "evaluationRecords",
      "focusMissionId",
      "heuristics",
      "limitations",
      "mathResultRecords",
      "mathematics",
      "missionScope",
      "missions",
      "producers",
      "subsystems",
    ]);
    // No domain registry supplied: no producer is claimed.
    expect(overview.producers).toEqual([]);
    expect(overview.focusMissionId).toBeNull();
    expect(overview.missionScope).toEqual([]);
    expect(overview.mathematics).toEqual({
      registry: "available",
      algorithms: 14,
      versions: [{ version: "1.0.0", algorithms: 14 }],
      groups: [
        { id: "statistics", label: "Statistics", algorithms: 8 },
        { id: "similarity", label: "Similarity", algorithms: 4 },
        { id: "information-theory", label: "Information theory", algorithms: 2 },
      ],
    });
    expect(overview.heuristics).toEqual({ registry: "available", definitions: 4, deterministic: 3, composed: 1 });

    const implemented = overview.subsystems.slice(0, IMPLEMENTED_SUBSYSTEMS.length);
    expect(implemented.map((subsystem) => subsystem.id)).toEqual(IMPLEMENTED_SUBSYSTEMS);
    expect(implemented.map((subsystem) => subsystem.state)).toEqual([
      "implemented",
      "available",
      "implemented",
      "implemented",
      "implemented",
      "implemented",
      "available",
      "implemented",
      "implemented",
      "implemented",
    ]);
    const planned = overview.subsystems.slice(IMPLEMENTED_SUBSYSTEMS.length);
    expect(planned.map((capability) => capability.id)).toEqual(PLANNED_CAPABILITIES);

    // Only the source-code-review producer is integrated; inspection itself, the experimental
    // statistical mathematics and every planned capability stay outside mission workflows.
    const OUTSIDE_MISSION_WORKFLOWS = ["cognition-inspection", "statistical-mathematics", "knowledge-ledger", "statistical-calibration", "brier-score-monitoring", ...PLANNED_CAPABILITIES];
    for (const subsystem of overview.subsystems) {
      expect(Object.keys(subsystem).sort()).toEqual(["id", "inMissionWorkflow", "label", "note", "state"]);
      expect(subsystem.inMissionWorkflow).toBe(!OUTSIDE_MISSION_WORKFLOWS.includes(subsystem.id));
      expect(subsystem.label.length).toBeGreaterThan(0);
      expect(subsystem.note.length).toBeGreaterThan(0);
    }
    // A planned capability is a statement of intent: it carries no measurement of any kind.
    for (const capability of planned) {
      expect(capability.state).toBe("planned");
      expect(String(capability.note).startsWith("Not implemented.")).toBe(true);
      expect(Object.values(capability).some((value) => typeof value === "number")).toBe(false);
    }
    expect(overview.computation.active).toBe(false);
    expect(overview.limitations.length).toBeGreaterThanOrEqual(5);
    store.close();
  });

  test("lists no record and no status count for an empty store", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const overview = buildCognitionOverview(store, DEMO_REGISTRY, null);
    expect(overview.evaluationRecords).toEqual({ total: 0, missions: [], byStatus: [] });
    expect(overview.mathResultRecords).toEqual({ total: 0, byStatus: [] });
    store.close();
  });

  test("counts stored evaluations and mathematical results for the mission in focus only", () => {
    const store = seedStore();
    const alpha = buildCognitionOverview(store, DEMO_REGISTRY, ALPHA);
    expect(alpha.missionScope).toEqual([ALPHA]);
    expect(alpha.evaluationRecords).toEqual({
      total: 6,
      missions: [ALPHA],
      byStatus: [
        { value: "computed", count: 5 },
        { value: "missing-observations", count: 1 },
      ],
    });
    expect(alpha.mathResultRecords).toEqual({ total: 1, byStatus: [{ value: "computed", count: 1 }] });

    const beta = buildCognitionOverview(store, DEMO_REGISTRY, BETA);
    expect(beta.missionScope).toEqual([BETA]);
    expect(beta.evaluationRecords).toEqual({ total: 1, missions: [BETA], byStatus: [{ value: "computed", count: 1 }] });
    expect(beta.mathResultRecords).toEqual({ total: 0, byStatus: [] });

    const all = buildCognitionOverview(store, DEMO_REGISTRY, null);
    expect([...all.missionScope].sort()).toEqual([ALPHA, BETA]);
    expect(all.evaluationRecords.total).toBe(7);

    const missing = buildCognitionOverview(store, DEMO_REGISTRY, "mission-missing");
    expect(missing.missionScope).toEqual([]);
    expect(missing.evaluationRecords).toEqual({ total: 0, missions: [], byStatus: [] });
    store.close();
  });

  test("reports the registries as unavailable and adds no definitions when none is supplied", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const overview = buildCognitionOverview(store, null, null);
    expect(overview.mathematics).toEqual({
      registry: "unavailable",
      algorithms: 0,
      versions: [],
      groups: [
        { id: "statistics", label: "Statistics", algorithms: 0 },
        { id: "similarity", label: "Similarity", algorithms: 0 },
        { id: "information-theory", label: "Information theory", algorithms: 0 },
      ],
    });
    expect(overview.heuristics).toEqual({ registry: "unavailable", definitions: 0, deterministic: 0, composed: 0 });
    const registrySubsystem = overview.subsystems.find((subsystem) => subsystem.id === "heuristic-registry");
    expect(registrySubsystem?.state).toBe("unavailable");
    store.close();
  });
});

describe("cognition routes", () => {
  test("serve each Cognition view as read-only JSON behind the session boundary", async () => {
    const store = seedStore();
    const handle = createWebHandler(buildDeps(store, { registry: DEMO_REGISTRY }));
    for (const view of VIEWS) {
      const response = await call(handle, { path: `/api/cognition/${view}` });
      expect(response.status).toBe(200);
      expect(response.body.ok).toBe(true);
      expect(response.body.cognition.focusMissionId).toBeNull();
      expect(header(response.headers, "cache-control")).toBe("no-store");
      expect(header(response.headers, "content-security-policy")).toContain("default-src 'self'");
      expect(header(response.headers, "x-content-type-options")).toBe("nosniff");
    }
    const mathematics = await call(handle, { path: "/api/cognition/mathematics" });
    expect(mathematics.body.cognition.algorithmCount).toBe(14);
    const heuristics = await call(handle, { path: "/api/cognition/heuristics" });
    expect(heuristics.body.cognition.definitions).toHaveLength(4);
    expect(heuristics.body.cognition.evaluations).toHaveLength(7);
    const evidence = await call(handle, { path: "/api/cognition/evidence" });
    const missions = evidence.body.cognition.missions.map((mission: { missionId: string }) => mission.missionId);
    expect([...missions].sort()).toEqual([ALPHA, BETA]);
    const overview = await call(handle, { path: "/api/cognition/overview" });
    expect(overview.body.cognition.evaluationRecords.total).toBe(7);
    store.close();
  });

  test("publish no cross-mission performance metric in unscoped views", async () => {
    const store = seedStore();
    const handle = createWebHandler(buildDeps(store, { registry: DEMO_REGISTRY }));
    for (const view of VIEWS) {
      const { status, body } = await call(handle, { path: `/api/cognition/${view}` });
      expect(status).toBe(200);
      expect(metricMeasurements(body)).toEqual([]);
    }
    store.close();
  });

  test("require the session token and a loopback Host for every view", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, { registry: DEMO_REGISTRY }));
    for (const view of VIEWS) {
      const anonymous = await call(handle, { path: `/api/cognition/${view}`, headers: { [SESSION_HEADER]: "" } });
      expect(anonymous.status).toBe(403);
      expect(anonymous.body.code).toBe("session-token-required");

      const remote = await call(handle, { path: `/api/cognition/${view}`, headers: { host: "evil.example" } });
      expect(remote.body.code).toBe("host-not-loopback");
    }
    store.close();
  });

  test("reject an invalid mission reference, an unknown view and a mutation", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, { registry: DEMO_REGISTRY }));
    for (const view of VIEWS) {
      const response = await call(handle, { path: `/api/cognition/${view}`, query: { mission: "bad id" } });
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ ok: false, code: "invalid-id", error: "Invalid mission reference." });
    }
    const unknown = await call(handle, { path: "/api/cognition/sal-review" });
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("not-found");
    for (const path of ["/api/cognition", "/api/cognition/overview/extra"]) {
      const response = await call(handle, { path });
      expect(response.status).toBe(404);
    }
    // The inspection views stay read-only: a mutation under a view name is not a route.
    const posted = await call(handle, { path: "/api/cognition/overview", method: "POST" });
    expect(posted.status).toBe(404);
    const postedHypotheses = await call(handle, { path: "/api/cognition/hypotheses", method: "POST" });
    expect(postedHypotheses.status).toBe(404);
    store.close();
  });

  test("report the registries as unavailable when the process was given none", async () => {
    const store = seedStore();
    const handle = createWebHandler(buildDeps(store));
    const overview = await call(handle, { path: "/api/cognition/overview" });
    expect(overview.body.cognition.mathematics.registry).toBe("unavailable");
    expect(overview.body.cognition.heuristics).toEqual({ registry: "unavailable", definitions: 0, deterministic: 0, composed: 0 });

    const mathematics = await call(handle, { path: "/api/cognition/mathematics" });
    expect({ registry: mathematics.body.cognition.registry, algorithmCount: mathematics.body.cognition.algorithmCount, entries: mathematics.body.cognition.entries }).toEqual({
      registry: "unavailable",
      algorithmCount: 0,
      entries: [],
    });

    // Stored records stay inspectable without a registry; their definitions are simply unknown here.
    const heuristics = await call(handle, { path: "/api/cognition/heuristics" });
    expect({
      registry: heuristics.body.cognition.registry,
      definitions: heuristics.body.cognition.definitions,
      unregisteredEvaluationCount: heuristics.body.cognition.unregisteredEvaluationCount,
    }).toEqual({ registry: "unavailable", definitions: [], unregisteredEvaluationCount: 7 });
    expect(heuristics.body.cognition.evaluations).toHaveLength(7);
    expect(heuristics.body.cognition.evaluations.every((item: { evidenceSemantics: string }) => item.evidenceSemantics === "unknown")).toBe(true);

    const evidence = await call(handle, { path: "/api/cognition/evidence" });
    expect(evidence.body.cognition.missions).toHaveLength(2);
    store.close();
  });

  test("keep missions apart", async () => {
    const store = seedStore();
    const handle = createWebHandler(buildDeps(store, { registry: DEMO_REGISTRY }));

    const betaEvidence = await call(handle, { path: "/api/cognition/evidence", query: { mission: BETA } });
    expect(betaEvidence.body.cognition.focusMissionId).toBe(BETA);
    const [lineage] = betaEvidence.body.cognition.missions;
    expect(lineage.missionId).toBe(BETA);
    expect(new Set(lineage.nodes.map((node: { missionId: string }) => node.missionId))).toEqual(new Set([BETA]));
    const betaText = stringValues(betaEvidence.body).join("\n");
    expect(betaText).toContain(BETA_RUN);
    expect(betaText).not.toContain(ALPHA_RUN);
    expect(betaText).not.toContain("demo.token.unusual-length");
    expect(betaText).not.toContain("odyssey.stats.z-score");

    const missing = await call(handle, { path: "/api/cognition/heuristics", query: { mission: "mission-missing" } });
    expect({
      focusMissionId: missing.body.cognition.focusMissionId,
      evaluations: missing.body.cognition.evaluations,
      unregisteredEvaluationCount: missing.body.cognition.unregisteredEvaluationCount,
    }).toEqual({ focusMissionId: "mission-missing", evaluations: [], unregisteredEvaluationCount: 0 });

    const alpha = await call(handle, { path: "/api/cognition/overview", query: { mission: ALPHA } });
    expect(alpha.body.cognition.evaluationRecords).toEqual({
      total: 6,
      missions: [ALPHA],
      byStatus: [
        { value: "computed", count: 5 },
        { value: "missing-observations", count: 1 },
      ],
    });
    store.close();
  });
});

describe("cognition navigation assets", () => {
  test("ship the Cognition view module as a static asset behind the same boundary", async () => {
    const assets = loadStaticAssets(STATIC_DIR);
    const module = assets["/cognition.js"];
    expect(module).toBeDefined();
    expect(module?.contentType).toContain("text/javascript");
    expect(module?.body).toContain("renderCognitionView");

    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, { registry: DEMO_REGISTRY, staticFiles: assets }));
    const response = await handle({
      method: "GET",
      path: "/cognition.js",
      query: {},
      body: null,
      headers: { host: `127.0.0.1:${PORT}`, [SESSION_HEADER]: TOKEN, "content-type": "application/json" },
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe(module?.body);
    expect(header(response.headers, "content-security-policy")).toContain("default-src 'self'");
    store.close();
  });

  test("register Cognition in the workstation navigation and workspace", () => {
    const html = readFileSync(resolve(STATIC_DIR, "index.html"), "utf8");
    const app = readFileSync(resolve(STATIC_DIR, "app.js"), "utf8");
    expect(html).toContain('id="view-cognition"');
    expect(app).toContain('"/cognition.js"');
    expect(app).toContain('id: "cognition"');
  });

  test("build the Cognition view without innerHTML or browser storage, like the rest of the shell", () => {
    for (const file of ["cognition.js", "laboratory.js", "hypotheses.js"]) {
      const source = readFileSync(resolve(STATIC_DIR, file), "utf8");
      expect(/innerHTML|outerHTML|document\.write|\beval\(|localStorage|sessionStorage/.test(source)).toBe(false);
      expect(/https?:\/\//.test(source)).toBe(false);
    }
  });

  test("ship the laboratory module as a static asset behind the same boundary", async () => {
    const assets = loadStaticAssets(STATIC_DIR);
    const module = assets["/laboratory.js"];
    expect(module).toBeDefined();
    expect(module?.contentType).toContain("text/javascript");
    expect(module?.body).toContain("renderLaboratory");
    expect(module?.body.includes("/api/cognition/laboratory")).toBe(false); // the page shell owns the route string
    const app = readFileSync(resolve(STATIC_DIR, "app.js"), "utf8");
    expect(app).toContain('"/laboratory.js"');
    expect(app).toContain("/api/cognition/laboratory");
  });
});

// M3.1E: mission integration of the reasoning runtime.

describe("cognition mission integration", () => {
  const DOMAINS = createDefaultDomainRegistry();
  const INTEGRATED_REGISTRY = createReasoningRegistry(DOMAINS);
  const CVE_PRODUCER = {
  producerId: "odyssey.cve-applicability.version-range-producer",
  domainId: "cve-research-applicability",
  domainRevision: "0.2",
  applicableMissionFamilies: [...MISSION_FAMILIES],
  unspecifiedMissionFamily: "evaluate",
  heuristics: [{ heuristicId: "cve-applicability.version-range", version: "1.0.0" }],
};
const PHISHING_PRODUCER = {
  producerId: "odyssey.phishing-website-analysis.suspicion-producer",
  domainId: "phishing-website-analysis",
  domainRevision: "0.1",
  applicableMissionFamilies: [...MISSION_FAMILIES],
  unspecifiedMissionFamily: "evaluate",
  heuristics: [{ heuristicId: "phishing-website-analysis.suspicion", version: "1.0.0" }],
};
const PRODUCER = {
    producerId: "odyssey.source-code-review.line-guard-producer",
    domainId: "source-code-review",
    domainRevision: "0.1",
    applicableMissionFamilies: [...MISSION_FAMILIES],
    unspecifiedMissionFamily: "evaluate",
    heuristics: [{ heuristicId: "source-code-review.py-line-guard", version: "1.0.0" }],
  };

  test("overview names only the integrated producer and marks exactly its scope", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const overview = buildCognitionOverview(store, INTEGRATED_REGISTRY, null, { domains: DOMAINS });

    const expectedProducers = [CVE_PRODUCER, PHISHING_PRODUCER, PRODUCER].map(
      (producer) => pickProducer({ ...producer, knowledge: [{}] }),
    );
    expect(overview.producers.map((producer: Parameters<typeof pickProducer>[0]) => pickProducer(producer))).toEqual(expectedProducers);
    expect(overview.heuristics).toEqual({ registry: "available", definitions: 7, deterministic: 6, composed: 1 });
    const flags = Object.fromEntries(overview.subsystems.map((subsystem) => [subsystem.id, subsystem.inMissionWorkflow]));
    expect(flags["mathematics"]).toBe(true);
    expect(flags["heuristic-runtime"]).toBe(true);
    expect(flags["reasoning-persistence"]).toBe(true);
    expect(flags["chandra-validation"]).toBe(true);
    expect(flags["heuristic-registry"]).toBe(true);
    expect(flags["cognition-inspection"]).toBe(false);
    const registryNote = overview.subsystems.find((subsystem) => subsystem.id === "heuristic-registry")?.note ?? "";
    expect(registryNote.includes("3 evaluated by a mission producer")).toBe(true);
    expect(registryNote.includes("4 offline demonstration")).toBe(true);
    // Every integrated note names the one producer; no note claims a second one.
    const integratedNotes = overview.subsystems
      .filter((subsystem) => subsystem.inMissionWorkflow)
      .map((subsystem) => subsystem.note)
      .join(" ");
    expect(integratedNotes.includes("odyssey.source-code-review.line-guard-producer")).toBe(true);
    expect(integratedNotes.includes("cve-applicability")).toBe(false);
    expect(integratedNotes.includes("phishing")).toBe(false);
    store.close();
  });

  test("the route derives the same integration from the domain registry it serves", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const handle = createWebHandler(buildDeps(store, { registry: INTEGRATED_REGISTRY }));
    const overview = await call(handle, { path: "/api/cognition/overview" });
    expect(overview.status).toBe(200);
    expect(overview.body.cognition.producers.map((producer: Parameters<typeof pickProducer>[0]) => pickProducer(producer))).toEqual(
      [CVE_PRODUCER, PHISHING_PRODUCER, PRODUCER].map((producer) => pickProducer({ ...producer, knowledge: [{}] })),
    );
    const heuristics = await call(handle, { path: "/api/cognition/heuristics" });
    expect(heuristics.body.cognition.definitions.length).toBe(7);
    const evidence = await call(handle, { path: "/api/cognition/evidence" });
    expect(evidence.body.cognition.missions).toEqual([]);
    store.close();
  });

  test("marks definitions as mission producer, demonstration only, or registered only", () => {
    const store = seedStore();
    const inspection = buildHeuristicInspection(store, INTEGRATED_REGISTRY, ALPHA, { domains: DOMAINS });
    const byId = new Map(inspection.definitions.map((definition) => [definition.heuristicId, definition]));
    expect(byId.get("source-code-review.py-line-guard")?.integration).toEqual({
      state: "mission-producer",
      producerId: PRODUCER.producerId,
      domainId: PRODUCER.domainId,
      domainRevision: PRODUCER.domainRevision,
      applicableMissionFamilies: PRODUCER.applicableMissionFamilies,
      unspecifiedMissionFamily: PRODUCER.unspecifiedMissionFamily,
    });
    for (const heuristicId of [
      "demo.document.digest-match",
      "demo.document.size-match",
      "demo.token.length-outlier",
      "demo.document.integrity",
    ]) {
      expect(byId.get(heuristicId)?.integration).toEqual({ state: "demonstration-only" });
    }
    // Without a domain registry the read model claims no integration.
    const unscoped = buildHeuristicInspection(store, INTEGRATED_REGISTRY, ALPHA);
    expect(
      unscoped.definitions.find((definition) => definition.heuristicId === "source-code-review.py-line-guard")?.integration,
    ).toEqual({ state: "registered-only" });

    // Every stored evaluation exposes the feature records it consumed.
    expect(inspection.evaluations.length).toBe(6);
    for (const evaluation of inspection.evaluations) {
      expect(evaluation.inputFeatures.map((feature) => feature.featureId).sort()).toEqual(
        [...evaluation.record.inputFeatureIds].sort(),
      );
      expect(evaluation.record.computationalMetadata.llmCallsUsed).toBe(0);
    }
    store.close();
  });

  test("derives provenance dependencies and never a statistical dependence", () => {
    const store = seedStore();
    const evidence = buildCognitionEvidence(store, ALPHA);
    expect(evidence.missions.length).toBe(1);
    const mission = evidence.missions[0];
    if (mission === undefined) throw new Error("seed mission missing from the evidence view");
    const report = mission.dependencies;

    expect(report.missionId).toBe(ALPHA);
    expect(report.truncated).toBe(false);
    expect(report.recordsIgnored).toBe(0);
    expect(report.recordsConsidered).toBe(31);
    expect(report.matchedPairs).toBe(report.dependencies.length);
    expect(report.dependencies.length).toBeGreaterThan(0);
    const kinds = new Set(report.dependencies.map((dependency) => dependency.kind));
    expect(kinds.has("declared")).toBe(true);
    expect(kinds.has("shared-originating-evidence")).toBe(true);
    expect(kinds.has("identical-mathematical-input")).toBe(false);
    for (const dependency of report.dependencies) {
      expect(dependency.statisticalDependence).toBe("unknown");
      expect(dependency.basis.length).toBeGreaterThan(0);
    }
    expect(report.note.toLowerCase().includes("statistical")).toBe(true);
    expect(report.note.toLowerCase().includes("unknown")).toBe(true);
    store.close();
  });
});

// A duplicate top-level declaration in a static module once broke the whole shell: the text
// scan above cannot see it, so every module is parsed with the real transpiler as well.
describe("cognition static modules parse", () => {
  test("every static JavaScript module parses", () => {
    for (const file of ["app.js", "icons.js", "markdown.js", "charts.js", "inspector.js", "views.js", "cognition.js", "laboratory.js", "hypotheses.js"]) {
      const source = readFileSync(join(STATIC_DIR, file), "utf8");
      let failure: string | null = null;
      try {
        // The repository's Bun typings do not declare Transpiler; the runtime provides it.
        const { Transpiler } = Bun as unknown as {
          Transpiler: new (options: { loader: string }) => { transformSync(source: string): string };
        };
        new Transpiler({ loader: "js" }).transformSync(source);
      } catch (error) {
        failure = `${file}: ${String(error)}`;
      }
      expect(failure).toBeNull();
    }
  });
});


describe("cognition knowledge and missions", () => {
  const DOMAINS = createDefaultDomainRegistry();
  const INTEGRATED_REGISTRY = createReasoningRegistry(DOMAINS);

  test("producers declare honest maturity: implemented, never empirically evaluated or calibrated", () => {
    const overview = buildCognitionOverview(new MonolithStore({ dbPath: ":memory:" }), INTEGRATED_REGISTRY, null, { domains: DOMAINS });
    expect(overview.producers.length).toBe(3);
    for (const producer of overview.producers) {
      expect(producer.knowledge.length).toBe(1);
      const entry = producer.knowledge[0];
      if (entry === undefined) throw new Error("missing knowledge entry");
      expect(entry.domainId).toBe(producer.domainId);
      expect(entry.version).toBe("1.0.0");
      expect(entry.maturity.status).toBe("implemented");
      expect(entry.maturity.basis.length).toBeGreaterThan(0);
      expect(entry.maturity.empiricalEvaluation).toBe("none");
      expect(entry.maturity.statisticalCalibration).toBe("none");
      expect(entry.requiredEvidence.length).toBeGreaterThan(0);
      expect(entry.provenance.length).toBeGreaterThan(0);
    }
  });

  test("definitions carry their declared knowledge; demonstration definitions report none", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const inspection = buildHeuristicInspection(store, INTEGRATED_REGISTRY, null, { domains: DOMAINS });
    const integrated = inspection.definitions.filter((definition) => definition.integration.state === "mission-producer");
    const demonstrations = inspection.definitions.filter((definition) => definition.integration.state === "demonstration-only");
    expect(integrated.length).toBe(3);
    expect(demonstrations.length).toBe(4);
    for (const definition of integrated) {
      expect(definition.knowledge?.heuristicId).toBe(definition.heuristicId);
      expect(definition.knowledge?.maturity.status).toBe("implemented");
    }
    for (const definition of demonstrations) expect(definition.knowledge).toBeNull();
  });

  test("the overview lists missions with their declared family and never infers one", () => {
    const empty = buildCognitionOverview(new MonolithStore({ dbPath: ":memory:" }), DEMO_REGISTRY, null);
    expect(empty.missions).toEqual([]);
    const store = new MonolithStore({ dbPath: ":memory:" });
    const stamp = "2026-12-14T00:00:00.000Z" as unknown as Parameters<typeof store.createMission>[0]["createdAt"];
    store.createMission({ missionId: makeMissionId("m-family-red"), title: "Red", objective: "o", createdAt: stamp, updatedAt: stamp, missionFamily: "red-teaming" });
    store.createMission({ missionId: makeMissionId("m-family-unspecified"), title: "Plain", objective: "o", createdAt: stamp, updatedAt: stamp });
    const overview = buildCognitionOverview(store, DEMO_REGISTRY, null);
    expect(overview.missions.map((mission) => [mission.missionId, mission.missionFamily]).sort()).toEqual([
      ["m-family-red", "red-teaming"],
      ["m-family-unspecified", null],
    ]);
  });
});
