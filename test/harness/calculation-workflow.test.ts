/**
 * M3.2B-3 generic bounded mathematical calculation interface: identity resolution
 * against the trusted registry, honest computation statuses, CHANDRA validation
 * and MONOLITH persistence of a calculation session, all offline.
 */
import { describe, expect, test } from "bun:test";
import { hashCanonicalValue, sha256Digest, type EvidenceRecord, type MissionRecord, type RunRecord } from "../../src/contracts/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { createDefaultDomainRegistry, createReasoningRegistry } from "../../src/discovery/index.ts";
import {
  CALCULATION_DOMAIN_ID,
  CalculationWorkflowError,
  OdysseyHarness,
  calculate,
  createDefaultMockHalRuntime,
  parseCalculationRequest,
  resolveCalculation,
  runRequestedCalculationsStep,
  type CalculationRequest,
  type CalculationSessionRequest,
} from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { expectClose } from "../helpers/approx.ts";

const BASE = Date.parse("2026-12-15T10:00:00.000Z");
const MISSION = "mission-calculation";
const SAMPLE = [2, 4, 4, 4, 5, 5, 7, 9];

function capture(run: () => unknown): CalculationWorkflowError {
  try {
    run();
  } catch (error) {
    if (error instanceof CalculationWorkflowError) return error;
    throw error;
  }
  throw new Error("expected the calculation workflow to reject the request");
}

describe("calculation request parsing and registry resolution", () => {
  const registry = createReasoningRegistry(createDefaultDomainRegistry());

  test("a request names an identity and data; unknown keys and malformed origins are rejected", () => {
    expect(parseCalculationRequest({ algorithmId: "odyssey.stats.mean", input: SAMPLE })).toEqual({
      algorithmId: "odyssey.stats.mean",
      version: null,
      input: SAMPLE,
    });
    expect(parseCalculationRequest({ algorithmId: "odyssey.stats.mean", input: [1], evidenceIds: ["ev_a", "ev_b", "ev_a"] }).evidenceIds).toEqual(["ev_a", "ev_b"]);
    expect(parseCalculationRequest({ algorithmId: "odyssey.stats.mean" }).input).toBeNull();
    expect(capture(() => parseCalculationRequest({ algorithmId: "odyssey.stats.mean", input: 1, implementation: Math.min })).code).toBe("invalid-request");
    expect(capture(() => parseCalculationRequest({ algorithmId: "odyssey.stats.mean", input: 1, implementation: Math.min })).message).toContain("implementation");
    expect(capture(() => parseCalculationRequest([])).message).toContain("object");
    expect(capture(() => parseCalculationRequest({ input: SAMPLE })).message).toContain("algorithmId");
    expect(capture(() => parseCalculationRequest({ algorithmId: "odyssey.probability.to-odds", input: { probability: 0.2 }, parameterSource: { kind: "empirical", source: "data" } })).message).toContain("operator-supplied");
    expect(capture(() => parseCalculationRequest({ algorithmId: "odyssey.stats.mean", input: 1, evidenceIds: "ev_a" })).message).toContain("evidenceIds");
  });

  test("resolution returns the registered implementation or an explicit failure; nothing is executed", () => {
    const versioned = resolveCalculation(registry, { algorithmId: "odyssey.stats.mean", version: "1.0.0", input: SAMPLE });
    expect(versioned.ok && versioned.kind).toBe("math-primitive");
    const unversioned = resolveCalculation(registry, { algorithmId: "odyssey.probability.to-odds", version: null, input: { probability: 0.2 } });
    expect(unversioned.ok && unversioned.kind).toBe("statistical-operation");
    const unknown = resolveCalculation(registry, { algorithmId: "odyssey.stats.nonexistent", version: null, input: SAMPLE });
    expect(!unknown.ok && unknown.code).toBe("algorithm-not-found");
    const wrongVersion = resolveCalculation(registry, { algorithmId: "odyssey.stats.mean", version: "9.9.9", input: SAMPLE });
    expect(!wrongVersion.ok && wrongVersion.code).toBe("version-not-found");
  });

  test("a primitive computes deterministically; invalid input is an honest uncomputed record, not an exception", () => {
    const context = { missionId: MISSION, runId: "run-calc", domainId: CALCULATION_DOMAIN_ID, recordedAt: new Date(BASE).toISOString() };
    const computed = calculate(registry, { algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE }, context);
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    expect(computed.envelope.status).toBe("computed");
    expect(computed.envelope.evaluationMode).toBe("deterministic-symbolic");
    expect(computed.envelope.measurement?.value).toBe(5);
    expect(computed.envelope.algorithm).toEqual({ algorithmId: "odyssey.stats.mean", version: "1.0.0", category: "measurement" });
    expect(computed.envelope.computationalMetadata.deterministic).toBe(true);
    expect(computed.envelope.computationalMetadata.llmCallsUsed).toBe(0);

    const invalid = calculate(registry, { algorithmId: "odyssey.stats.mean", version: null, input: "not a sample" }, context);
    expect(invalid.ok).toBe(true);
    if (!invalid.ok) return;
    expect(invalid.envelope.status).not.toBe("computed");
    expect(invalid.envelope.measurement).toBeNull();

    const again = calculate(registry, { algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE }, context);
    expect(again.ok && again.envelope.resultId).toBe(computed.envelope.resultId);
  });

  test("experimental statistical operations need an explicit operator-supplied parameter origin", () => {
    const context = { missionId: MISSION, runId: "run-calc", domainId: CALCULATION_DOMAIN_ID, recordedAt: new Date(BASE).toISOString() };
    const request: CalculationRequest = { algorithmId: "odyssey.probability.to-odds", version: null, input: { probability: 0.2 } };
    const missing = calculate(registry, request, context);
    expect(!missing.ok && missing.code).toBe("parameter-source-required");
    const supplied = calculate(registry, { ...request, parameterSource: { kind: "operator-supplied", source: "operator-stated probability 0.2 for a unit test" } }, context);
    expect(supplied.ok).toBe(true);
    if (!supplied.ok) return;
    expect(supplied.envelope.status).toBe("computed");
    expect(supplied.envelope.evaluationMode).toBe("experimental-probabilistic");
    expectClose(supplied.envelope.measurement?.value ?? Number.NaN, 0.25);
    expect(typeof supplied.envelope.interpretation).toBe("string");
    expect(supplied.envelope.limitations.length).toBeGreaterThan(0);
  });
});

interface World {
  readonly store: MonolithStore;
  readonly supervisor: ChandraSupervisor;
  readonly harness: OdysseyHarness;
  readonly clock: () => string;
}

function openWorld(missionId = MISSION, options: { forbiddenCapabilities?: readonly string[] } = {}): World {
  const store = new MonolithStore({ dbPath: ":memory:" });
  let tick = 0;
  const clock = (): string => new Date(BASE + tick++ * 60_000).toISOString();
  const mission: MissionRecord = { missionId, title: "Calculation", objective: "Exercise the calculation interface", createdAt: clock(), updatedAt: clock(), missionFamily: "blue-teaming" };
  store.createMission(mission);
  const policy = createDefaultM0Policy({ missionId, allowedFixtureRoots: ["/synthetic"] });
  const supervisor = new ChandraSupervisor(
    options.forbiddenCapabilities === undefined
      ? policy
      : { ...policy, forbiddenCapabilities: [...policy.forbiddenCapabilities, ...options.forbiddenCapabilities] },
  );
  const registry = createDefaultDomainRegistry();
  const harness = new OdysseyHarness({ store, supervisor, registry, halRuntime: createDefaultMockHalRuntime(registry), now: clock });
  return { store, supervisor, harness, clock };
}

function evidenceOf(missionId: string, runId: string, evidenceId: string, at: string): EvidenceRecord {
  const raw = '{"port":8443,"listener":"public"}';
  return {
    evidenceId,
    missionId,
    runId,
    artifactKind: "inventory",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash: sha256Digest(raw),
    byteLength: raw.length,
    rawContent: raw,
    provenance: {
      sourceId: `${evidenceId}.json`,
      sourcePath: `/synthetic/${evidenceId}.json`,
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: at,
      derivationLinks: [],
      relationships: [],
    },
  };
}

/** A source run holding one evidence record that calculations may cite (completed, or still running for in-run steps). */
function openWorldWithSource(missionId = MISSION, options: { forbiddenCapabilities?: readonly string[]; sourceState?: "running" | "completed" } = {}): World & { readonly sourceRunId: string } {
  const world = openWorld(missionId, options);
  const { store, supervisor, clock } = world;
  const sourceRunId = `run-source-${missionId}`;
  const limits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };
  const run: RunRecord = {
    runId: sourceRunId,
    missionId,
    parentRunId: null,
    state: "pending",
    pinned: {
      domainId: "fixture-ingest",
      domainRevision: "1.0.0",
      dcsVersion: "test",
      questionId: "ingest",
      limits,
      allowedCapabilities: [],
      effectiveSettingsHash: hashCanonicalValue({ limits, allowedCapabilities: [] }),
    },
    createdAt: clock(),
    updatedAt: clock(),
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
  };
  store.createRun(run);
  const transitions: readonly RunRecord["state"][] = options.sourceState === "running" ? ["running"] : ["running", "completed"];
  for (const toState of transitions) {
    const current = store.getRun(missionId, sourceRunId);
    if (current === null) throw new Error("source run missing");
    const decision = supervisor.authorizeRunTransition({ missionId, run: current, toState, reasonCode: "test-transition", reason: "test", now: clock() });
    if (!decision.allowed || !decision.transition) throw new Error(`transition to ${toState} denied`);
    store.commitAuthorizedTransition({ transition: decision.transition });
  }
  store.ingestEvidence(missionId, sourceRunId, evidenceOf(missionId, sourceRunId, "ev_listener", clock()));
  return { ...world, sourceRunId };
}

function sessionRequest(world: World, calculations: readonly CalculationRequest[], overrides: Partial<CalculationSessionRequest> = {}): CalculationSessionRequest {
  return {
    missionId: world.store.listMissions()[0]?.missionId ?? MISSION,
    operatorId: "operator-1",
    questionId: "q-exposure",
    calculations,
    locatorSyntax: "json-pointer",
    ...overrides,
  };
}

describe("calculation session (no model invoked)", () => {
  test("persists validated records as a completed child run of the mission's latest terminal run", () => {
    const world = openWorldWithSource();
    try {
      const result = world.harness.runCalculation(
        sessionRequest(world, [
          { algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE, evidenceIds: ["ev_listener"] },
          { algorithmId: "odyssey.information.shannon-entropy", version: "1.0.0", input: ["a", "b", "b"] },
        ]),
      );
      expect(result.missionId).toBe(MISSION);
      expect(result.outcomes).toHaveLength(2);
      expect(result.persisted).toHaveLength(2);
      expect(result.recorded).toBe(2);

      const run = world.store.getRun(MISSION, result.runId);
      expect(run?.state).toBe("completed");
      expect(run?.parentRunId).toBe(world.sourceRunId);
      expect(run?.pinned.domainId).toBe(CALCULATION_DOMAIN_ID);
      expect(run?.pinned.allowedCapabilities).toEqual([]);

      const records = world.store.listReasoningRecords(MISSION, result.runId);
      expect(records).toHaveLength(2);
      for (const record of records) {
        if (record.kind !== "reasoning-result") throw new Error("expected reasoning results");
        expect(record.runId).toBe(result.runId);
        expect(record.evaluationMode).toBe("deterministic-symbolic");
      }
      const mean = records.find((record) => record.kind === "reasoning-result" && record.algorithm.algorithmId === "odyssey.stats.mean");
      expect(mean?.kind === "reasoning-result" && mean.evidenceRefs.map((ref) => ref.evidenceId)).toEqual(["ev_listener"]);
      // The cited evidence is linked to the session run so the reference resolves inside it.
      expect(world.store.getEvidence(MISSION, "ev_listener")?.runId).toBe(world.sourceRunId);
      expect(world.store.listEvidence(MISSION, result.runId).map((record) => record.evidenceId)).toEqual(["ev_listener"]);

      // CHANDRA validated the record set before persistence; the decision is audited.
      const audits = world.store.listAudit(MISSION, result.runId);
      expect(audits.some((audit) => audit.decision === "allow" && audit.action === "reasoning.validate-record-set")).toBe(true);
      // The session writes the same runtime connectivity record as an in-run batch: computed
      // and persisted stages, with the algorithm identity and the result ids.
      const request = audits.find((audit) => audit.action === "calculation-request:operator-calculation");
      expect(request?.reasonCode).toBe("calculation-request-recorded");
      // Two calculations were requested and persisted; the entropy request had an input the
      // operation cannot score, so its record is honestly reported as uncomputed, not as zero.
      expect(request?.metadata).toMatchObject({ requested: 2, resolved: 2, persisted: 2, computed: 1, uncomputed: 1, unresolved: 0 });
      expect(String(request?.metadata.resultIds).split(",")).toEqual(result.persisted.map((envelope) => envelope.resultId));
      expect(String(request?.metadata.algorithmIds).split(",")).toEqual(["odyssey.stats.mean@1.0.0", "odyssey.information.shannon-entropy@1.0.0"]);
    } finally {
      world.store.close();
    }
  });

  test("result identities are run-scoped: a second session is a separate child run with its own records", () => {
    const world = openWorldWithSource();
    try {
      const calculations: readonly CalculationRequest[] = [{ algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE }];
      const first = world.harness.runCalculation(sessionRequest(world, calculations));
      const second = world.harness.runCalculation(sessionRequest(world, calculations));
      expect(second.runId).not.toBe(first.runId);
      expect(second.persisted[0]?.resultId).not.toBe(first.persisted[0]?.resultId);
      expect(world.store.listReasoningRecords(MISSION, second.runId)).toHaveLength(1);
      expect(world.store.listReasoningRecords(MISSION, first.runId)).toHaveLength(1);
      // The latest terminal run of the mission (the first session) is the parent of the second.
      expect(world.store.getRun(MISSION, second.runId)?.parentRunId).toBe(first.runId);
    } finally {
      world.store.close();
    }
  });

  test("failures before a session exists leave no run behind", () => {
    const world = openWorldWithSource();
    try {
      expect(capture(() => world.harness.runCalculation(sessionRequest(world, [], { missionId: "missing" }))).code).toBe("invalid-request");
      expect(capture(() => world.harness.runCalculation(sessionRequest(world, [{ algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE }], { missionId: "missing" }))).code).toBe("mission-not-found");
      expect(
        capture(() =>
          world.harness.runCalculation(
            sessionRequest(world, [{ algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE, evidenceIds: ["ev_absent"] }]),
          ),
        ).code,
      ).toBe("invalid-request");
      expect(world.store.listRuns(MISSION).map((run) => run.runId)).toEqual([world.sourceRunId]);
    } finally {
      world.store.close();
    }
  });

  test("a request that resolves to nothing closes the session as failed and persists no record", () => {
    const world = openWorldWithSource();
    try {
      const error = capture(() => world.harness.runCalculation(sessionRequest(world, [{ algorithmId: "odyssey.probability.to-odds", version: null, input: { probability: 0.2 } }])));
      expect(error.code).toBe("calculation-rejected");
      const failed = world.store.getRun(MISSION, error.runId ?? "");
      expect(failed?.state).toBe("failed");
      expect(failed?.failure?.code).toBe("calculation-rejected");
      expect(world.store.listReasoningRecords(MISSION, error.runId ?? "")).toEqual([]);
    } finally {
      world.store.close();
    }
  });

  test("CHANDRA denial of local persistence stops the session before any run exists", () => {
    const world = openWorldWithSource(MISSION, { forbiddenCapabilities: ["persistence.local"] });
    try {
      const error = capture(() => world.harness.runCalculation(sessionRequest(world, [{ algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE }])));
      expect(error.code).toBe("capability-denied");
      expect(world.store.listRuns(MISSION).map((run) => run.runId)).toEqual([world.sourceRunId]);
    } finally {
      world.store.close();
    }
  });
});

describe("calculations requested inside an assessment run", () => {
  test("unresolvable requests are reported and skipped; identical requests persist one record", () => {
    const world = openWorldWithSource(MISSION, { sourceState: "running" });
    try {
      const run = world.store.getRun(MISSION, world.sourceRunId);
      if (run === null) throw new Error("source run missing");
      const registry = createReasoningRegistry(createDefaultDomainRegistry());
      const base = {
        store: world.store,
        supervisor: world.supervisor,
        heuristicRegistry: registry,
        run,
        domainId: "fixture-ingest",
        locatorSyntax: "json-pointer" as const,
        evidence: world.store.listEvidence(MISSION),
        now: world.clock(),
      };
      const skipped = runRequestedCalculationsStep({
        ...base,
        calculations: [{ algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE, evidenceIds: ["ev_not_admitted"] }],
      });
      expect(skipped.state).toBe("failed");
      expect(skipped.outcomes[0]?.ok === false && skipped.outcomes[0].code).toBe("evidence-not-admitted");
      expect(skipped.persisted).toEqual([]);

      const repeated = runRequestedCalculationsStep({
        ...base,
        calculations: [
          { algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE },
          { algorithmId: "odyssey.stats.mean", version: "1.0.0", input: SAMPLE },
          { algorithmId: "odyssey.stats.nonexistent", version: null, input: SAMPLE },
        ],
      });
      expect(repeated.state).toBe("partial");
      expect(repeated.persisted).toHaveLength(1);
      expect(repeated.outcomes[2]?.ok === false && repeated.outcomes[2].code).toBe("algorithm-not-found");
      expect(world.store.listReasoningRecords(MISSION, world.sourceRunId).filter((record) => record.kind === "reasoning-result")).toHaveLength(1);
    } finally {
      world.store.close();
    }
  });
});

test("same numeric input retains distinct evidence on replay of an existing result", () => {
  const world = openWorldWithSource(MISSION, { sourceState: "running" });
  try {
    const { store, supervisor, sourceRunId } = world;
    const run = store.getRun(MISSION, sourceRunId)!;
    const heuristicRegistry = createReasoningRegistry(createDefaultDomainRegistry());
    const apply = (calculations: CalculationRequest[]) => runRequestedCalculationsStep({
      store, supervisor, run, heuristicRegistry, domainId: "fixture-ingest", locatorSyntax: "json-pointer",
      evidence: store.listEvidence(MISSION), now: world.clock(), calculations,
    });
    const plain = { algorithmId: "odyssey.stats.mean", version: null, input: SAMPLE };
    const cited = { ...plain, evidenceIds: ["ev_listener"] };
    const original = apply([cited]).persisted[0]!;
    const expanded = apply([plain, cited, plain]);
    expect(expanded.persisted).toHaveLength(2);
    expect(expanded.persisted[1]?.resultId).toBe(original.resultId);
    expect(expanded.persisted[0]?.evidenceRefs).toEqual([]);
    const replay = apply([cited, plain]);
    expect(replay.persisted.map(item => item.resultId)).toEqual(expanded.persisted.map(item => item.resultId).reverse());
    expect(store.listReasoningRecords(MISSION, sourceRunId)).toHaveLength(2);
  } finally {
    world.store.close();
  }
});

test("a calculation session preserves distinct posterior parameter sources with identical values", () => {
  const world = openWorldWithSource();
  try {
    const result = world.harness.runCalculation(sessionRequest(world, ["first", "second", "first"].map(source => ({
      algorithmId: "odyssey.bayes.update", version: null, input: { priorProbability: 0.2, likelihoodRatio: 3 },
      parameterSource: { kind: "operator-supplied", source },
    }))));
    expect(result.recorded).toBe(2);
    expect(result.persisted.map(item => item.computationalMetadata.cacheKey)).toEqual([
      result.persisted[0]!.computationalMetadata.cacheKey, result.persisted[0]!.computationalMetadata.cacheKey,
    ]);
    expect(result.outcomes.map(item => item.ok && item.envelope.resultId)).toEqual([
      result.persisted[0]!.resultId, result.persisted[1]!.resultId, result.persisted[0]!.resultId,
    ]);
  } finally {
    world.store.close();
  }
});
