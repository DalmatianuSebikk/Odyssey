// M3.2B-2 — connectivity read model. Declared architectural connections are distinguished from
// observed runtime interactions; participation edges reflect the actual provider outcome; mission
// scopes never leak another mission's records; filters narrow the graph deterministically.
import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { createTempRoot, removeTempRoot } from "../helpers/extensions.ts";
import {
  ChandraSupervisor,
  SAL_REVIEW_CAPABILITY,
  createDefaultM0Policy,
  type EngagementPolicy,
} from "../../src/chandra/index.ts";
import {
  CODE_REVIEW_CAPABILITY,
  CODE_REVIEW_DCS_VERSION,
  CODE_REVIEW_DOMAIN_ID,
  CODE_REVIEW_DOMAIN_REVISION,
  StaticDomainRegistry,
  createReasoningRegistry,
} from "../../src/discovery/index.ts";
import { HalRuntime, createMockHalAdapter, type HalDomainReasoningRequest } from "../../src/hal/index.ts";
import { OdysseyHarness, createDefaultMockHalRuntime, type CalculationRequest } from "../../src/harness/index.ts";
import { createCatalogueKnowledgeSource } from "../../src/knowledge/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import type { SalCritic, SalReviewRequest, SalReviewResult } from "../../src/sal/index.ts";
import { buildConnectivityReport, type ConnectivityEdge, type ConnectivityEdgeState } from "../../src/views/index.ts";
import { createExtensionCatalogue, resolveExtensionSourceRoots } from "../../src/extensions/index.ts";

const ROOT = resolve("fixtures/m2-code-review");
const CASE = join(ROOT, "case-01-unguarded");
const ARTIFACTS = [
  { sourceId: "review-contract.json", sourcePath: join(CASE, "review-contract.json"), artifactKind: "review-contract", mediaType: "application/json" },
  { sourceId: "source-file-app.py", sourcePath: join(CASE, "source-file-app.py"), artifactKind: "source-file", mediaType: "text/x-python" },
];
const CRITIC_IDENTITY = { adapterId: "sal-critic-test", providerKind: "mock", modelIdentity: "odyssey-sal-test", syntheticMock: true } as const;

function policy(missionId: string): EngagementPolicy {
  const base = createDefaultM0Policy({ missionId, allowedFixtureRoots: [ROOT] });
  return { ...base, allowedCapabilities: [...base.allowedCapabilities, SAL_REVIEW_CAPABILITY] };
}

function fakeCritic(requests: SalReviewRequest[]): SalCritic {
  return {
    identity: CRITIC_IDENTITY,
    review: async (request) => {
      requests.push(request);
      const result: SalReviewResult = {
        ok: true,
        adapterIdentity: CRITIC_IDENTITY,
        output: { draftClaim: null, notes: ["SAL reviewed the primary evidence."], expansionRequests: [], capabilityProposals: [] },
        errorCode: null,
        message: null,
        providerUsage: null,
        telemetry: null,
      };
      return result;
    },
  };
}

function failingHalRuntime(): HalRuntime {
  return new HalRuntime(
    createMockHalAdapter({
      override: () => {
        throw new Error("synthetic provider outage");
      },
    }),
  );
}

interface Rig {
  readonly store: MonolithStore;
  readonly domains: StaticDomainRegistry;
  readonly harness: OdysseyHarness;
  readonly runtimeDir: string;
}

function createRig(missionId: string, options: { halFails?: boolean; store?: MonolithStore; mentionResultIds?: boolean } = {}): Rig {
  const store = options.store ?? new MonolithStore({ dbPath: ":memory:" });
  const runtimeDir = createTempRoot("connectivity");
  const domains = new StaticDomainRegistry([CODE_REVIEW_CAPABILITY]);
  const registry = createReasoningRegistry(domains);
  const harness = new OdysseyHarness({
    store,
    supervisor: new ChandraSupervisor(policy(missionId)),
    registry: domains,
    halRuntime: options.halFails ? failingHalRuntime() : options.mentionResultIds ? mentioningRuntime(createDefaultMockHalRuntime(domains)) : createDefaultMockHalRuntime(domains),
    salCritic: options.mentionResultIds ? mentioningCritic() : fakeCritic([]),
    heuristicRegistry: registry,
    now: () => "2026-12-14T00:00:00.000Z",
  });
  return { store, domains, harness, runtimeDir };
}

/** A mock whose output names every supplied result id verbatim (the "referenced" stage). */
function mentioningRuntime(base: HalRuntime): HalRuntime {
  return new Proxy(base, {
    get(target, property, receiver) {
      if (property !== "execute") return Reflect.get(target, property, receiver);
      return async (request: HalDomainReasoningRequest) => {
        const result = await target.execute(request);
        if (!result.ok || result.output === null) return result;
        const ids = (request.reasoningResults ?? []).map((item) => item.resultId);
        return { ...result, output: { ...result.output, notes: [...result.output.notes, ...ids] } };
      };
    },
  });
}

function mentioningCritic(): SalCritic {
  return {
    identity: CRITIC_IDENTITY,
    review: async (request) => ({
      ok: true,
      adapterIdentity: CRITIC_IDENTITY,
      output: { draftClaim: null, notes: (request.reasoningResults ?? []).map((item) => item.resultId), expansionRequests: [], capabilityProposals: [] },
      errorCode: null,
      message: null,
      providerUsage: null,
      telemetry: null,
    }),
  };
}

async function run(rig: Rig, missionId: string, options: { calculations?: readonly CalculationRequest[] } = {}) {
  const outcome = await rig.harness.runAssessment({
    missionId,
    objective: "Offline secure-code review",
    domainId: CODE_REVIEW_DOMAIN_ID,
    domainRevision: CODE_REVIEW_DOMAIN_REVISION,
    dcsVersion: CODE_REVIEW_DCS_VERSION,
    questionId: "trust-boundary-path",
    artifacts: ARTIFACTS,
    ...(options.calculations === undefined ? {} : { calculations: options.calculations }),
  });
  if (outcome.runId === null) throw new Error("run has no id");
  return { outcome, runId: outcome.runId };
}

function reportFor(rig: Rig, filters?: { missionId?: string; runId?: string; component?: string; state?: ConnectivityEdgeState }) {
  return buildConnectivityReport({
    store: rig.store,
    domains: rig.domains,
    heuristicRegistry: createReasoningRegistry(rig.domains),
    ...(filters === undefined ? {} : { filters }),
    now: () => "2026-12-14T01:00:00.000Z",
  });
}

function runtimeEdges(edges: readonly ConnectivityEdge[]): ConnectivityEdge[] {
  return edges.filter((edge) => edge.evidenceKind === "runtime-record");
}

describe("connectivity report", () => {
  test("without a mission scope the report shows declared architectural connections only", () => {
    const rig = createRig("conn-declared");
    try {
      const report = reportFor(rig);
      expect(report.scope.missionId).toBeNull();
      expect(report.edges.length).toBeGreaterThan(0);
      expect(runtimeEdges(report.edges)).toEqual([]);
      for (const edge of report.edges) {
        expect(edge.missionId).toBeNull();
        expect(edge.recordRefs).toEqual([]);
      }
      expect(report.counts.observed).toBe(0);
      expect(report.counts.failed).toBe(0);
      // Declared connections carry a documented meaning for every state they use.
      for (const state of Object.keys(report.counts)) {
        if (report.counts[state as keyof typeof report.counts] > 0) {
          expect(report.legend.find((entry) => entry.state === state)?.meaning.length).toBeGreaterThan(0);
        }
      }
      // Integration acceptance rows exist for every audited subsystem and are honest about evaluation.
      expect(report.acceptance.length).toBe(10);
      for (const row of report.acceptance) {
        expect(row.implemented).toBe(true);
        expect(row.observedInContext).toBe(0);
        expect(row.empiricallyEvaluated).toBe(false);
      }
      const mathRow = report.acceptance.find((row) => row.capability.startsWith("Mathematical primitives"));
      expect(mathRow?.runtimeConsumer).toContain("operator calculation interface");
      // The calculation interface is declared, reachable from every registered operation, and
      // claims nothing about runs until a calculation-request audit exists.
      expect(report.nodes.map((node: { id: string }) => node.id)).toContain("cap:math-calculation-interface");
      const statEdges = report.edges.filter((edge) => edge.from.startsWith("stat:"));
      expect(statEdges.length).toBeGreaterThan(0);
      for (const edge of statEdges.filter((candidate) => candidate.to === "cap:math-calculation-interface")) {
        expect(edge.state).toBe("available");
        expect(edge.reason).toContain("parameter origin");
      }
      expect(statEdges.find((edge) => edge.to === "subsystem:ae35")?.state).toBe("disconnected");
      const interfaceRow = report.acceptance.find((row) => row.capability.startsWith("Operator calculation interface"));
      expect(interfaceRow?.runtimeConsumer).toContain("0 batch(es) audited in scope");
      expect(interfaceRow?.note).toContain("no result is evaluated");
      // Graph integrity: unique ids, serializable read model.
      expect(new Set(report.nodes.map((node) => node.id)).size).toBe(report.nodes.length);
      expect(new Set(report.edges.map((edge) => edge.id)).size).toBe(report.edges.length);
      const roundTrip = JSON.parse(JSON.stringify(report)) as typeof report;
      expect(roundTrip.edges.length).toBe(report.edges.length);
    } finally {
      removeTempRoot(rig.runtimeDir);
      rig.store.close();
    }
  });

  test("a completed run upgrades declared connections to observed runtime records with participation", async () => {
    const missionId = "conn-observed";
    const rig = createRig(missionId);
    try {
      const { outcome, runId } = await run(rig, missionId);
      expect(outcome.state).toBe("completed");
      const report = reportFor(rig, { missionId, runId });
      const observed = runtimeEdges(report.edges);
      expect(observed.length).toBeGreaterThan(0);
      for (const edge of observed) {
        expect(edge.missionId).toBe(missionId);
        expect(edge.runId).toBe(runId);
        expect(edge.recordRefs.length).toBeGreaterThan(0);
      }
      const snapshots = rig.store.listContextSnapshots(missionId, runId);
      expect(snapshots.length).toBe(2);
      // M3.2B-3: each consumer has its own persisted snapshot and its own participation edge.
      const snapshotFor = (consumer: "hal" | "sal") =>
        snapshots.find((snapshot) => (snapshot.consumer ?? "hal") === consumer)!.snapshotId;
      const halSnapshotId = snapshotFor("hal");
      const salSnapshotId = snapshotFor("sal");
      expect(halSnapshotId).not.toBe(salSnapshotId);

      // Participation edges are derived from the participation audits, one per consumer.
      const participation = report.edges.filter((edge) => edge.id.startsWith("part:"));
      expect(participation.map((edge) => edge.id).sort()).toEqual([`part:${halSnapshotId}>hal`, `part:${salSnapshotId}>sal`].sort());
      for (const edge of participation) {
        expect(edge.state).toBe("observed");
        expect(edge.to).toBe(edge.id.endsWith(">hal") ? "subsystem:hal" : "subsystem:sal");
      }
      // Both compiled contexts are nodes of the graph.
      expect(report.nodes.map((node) => node.id)).toContain(`context:${halSnapshotId}`);
      expect(report.nodes.map((node) => node.id)).toContain(`context:${salSnapshotId}`);
      // HAL and SAL nodes are present only because a runtime record touches them.
      expect(report.nodes.map((node) => node.id)).toContain("subsystem:hal");
      expect(report.nodes.map((node) => node.id)).toContain("subsystem:sal");

      // Declared producer connections of this mission are upgraded, not duplicated.
      const producerEdges = report.edges.filter((edge) => edge.id.startsWith("prod:"));
      expect(producerEdges.length).toBeGreaterThan(0);
      const producerIds = producerEdges.map((edge) => edge.id);
      expect(new Set(producerIds).size).toBe(producerIds.length);
      expect(producerEdges.some((edge) => edge.state === "observed")).toBe(true);

      // Acceptance rows reflect what the context actually contained.
      const heuristics = report.acceptance.find((row) => row.capability === "Heuristic evaluations");
      const math = report.acceptance.find((row) => row.capability.startsWith("Mathematical primitives"));
      expect(heuristics?.observedInContext).toBeGreaterThan(0);
      expect(math?.observedInContext).toBeGreaterThan(0);
      expect(report.acceptance.find((row) => row.capability === "Reviewed knowledge references")?.observedInContext).toBe(0);

      expect(new Set(report.nodes.map((node) => node.id)).size).toBe(report.nodes.length);
      expect(new Set(report.edges.map((edge) => edge.id)).size).toBe(report.edges.length);
    } finally {
      removeTempRoot(rig.runtimeDir);
      rig.store.close();
    }
  });

  test("a HAL provider failure is reported as a failed participation edge, never as observed", async () => {
    const missionId = "conn-failed";
    const rig = createRig(missionId, { halFails: true });
    try {
      const { outcome, runId } = await run(rig, missionId);
      expect(outcome.state).toBe("failed");
      const report = reportFor(rig, { missionId, runId });
      const participation = report.edges.filter((edge) => edge.id.startsWith("part:"));
      const halEdge = participation.find((edge) => edge.id.endsWith(">hal"));
      expect(halEdge?.state).toBe("failed");
      expect(halEdge?.reason).toContain("adapter-error");
      expect(report.counts.failed).toBeGreaterThan(0);
      // No observed participation toward HAL exists for this run.
      expect(participation.filter((edge) => edge.id.endsWith(">hal") && edge.state === "observed")).toEqual([]);
    } finally {
      removeTempRoot(rig.runtimeDir);
      rig.store.close();
    }
  });

  test("mission scopes are isolated: another mission never sees this run's records", async () => {
    const missionA = "conn-mission-a";
    const missionB = "conn-mission-b";
    // One store, two missions: CHANDRA policy is per mission, so each mission has its own harness.
    const sharedStore = new MonolithStore({ dbPath: ":memory:" });
    const rigA = createRig(missionA, { store: sharedStore });
    const rigB = createRig(missionB, { store: sharedStore });
    try {
      const { runId: runA } = await run(rigA, missionA);
      const { runId: runB } = await run(rigB, missionB);
      expect(runA).not.toBe(runB);
      const reportA = reportFor(rigA, { missionId: missionA });
      const reportB = reportFor(rigB, { missionId: missionB });
      expect(runtimeEdges(reportA.edges).length).toBeGreaterThan(0);
      expect(runtimeEdges(reportB.edges).length).toBeGreaterThan(0);
      for (const edge of runtimeEdges(reportA.edges)) {
        expect(edge.missionId).toBe(missionA);
        expect(edge.runId).toBe(runA);
      }
      for (const edge of runtimeEdges(reportB.edges)) {
        expect(edge.missionId).toBe(missionB);
        expect(edge.runId).toBe(runB);
      }
      const refsA = new Set(runtimeEdges(reportA.edges).flatMap((edge) => edge.recordRefs));
      const refsB = new Set(runtimeEdges(reportB.edges).flatMap((edge) => edge.recordRefs));
      expect([...refsA].some((ref) => refsB.has(ref))).toBe(false);
      const idsA = new Set(runtimeEdges(reportA.edges).map((edge) => edge.id));
      // Architectural (declared) edge ids are mission-independent by design; when the same
      // declared connection is observed in both missions each report still carries its own scope.
      for (const edge of runtimeEdges(reportB.edges)) {
        if (idsA.has(edge.id)) {
          expect(edge.id.startsWith("decl:")).toBe(true);
          const twin = runtimeEdges(reportA.edges).find((candidate) => candidate.id === edge.id);
          expect(twin?.missionId).toBe(missionA);
          expect(twin?.runId).toBe(runA);
          expect(edge.missionId).toBe(missionB);
          expect(edge.runId).toBe(runB);
        }
      }
      // Record nodes of one mission never appear in the other mission's graph.
      const nodesA = new Set(reportA.nodes.filter((node) => node.kind === "record" || node.kind === "context").map((node) => node.id));
      for (const node of reportB.nodes) {
        if (node.kind === "record" || node.kind === "context") expect(nodesA.has(node.id)).toBe(false);
      }
    } finally {
      removeTempRoot(rigA.runtimeDir);
      removeTempRoot(rigB.runtimeDir);
      sharedStore.close();
    }
  });

  test("filters narrow the graph to a component and a state", async () => {
    const missionId = "conn-filters";
    const rig = createRig(missionId);
    try {
      const { runId } = await run(rig, missionId);
      const byComponent = reportFor(rig, { missionId, runId, component: "hal" });
      expect(byComponent.edges.length).toBeGreaterThan(0);
      const nodeById = new Map(byComponent.nodes.map((node) => [node.id, node]));
      for (const edge of byComponent.edges) {
        const touches = (id: string) => {
          const node = nodeById.get(id);
          return node !== undefined && (node.subsystem === "hal" || node.id === "hal" || node.id === "subsystem:hal");
        };
        expect(touches(edge.from) || touches(edge.to)).toBe(true);
      }
      const observedOnly = reportFor(rig, { missionId, runId, state: "observed" });
      expect(observedOnly.edges.length).toBeGreaterThan(0);
      for (const edge of observedOnly.edges) expect(edge.state).toBe("observed");
      expect(observedOnly.counts.declared).toBe(0);
    } finally {
      removeTempRoot(rig.runtimeDir);
      rig.store.close();
    }
  });

  // M3.2B-3 — section selection, historical interpretations and dependency summaries per consumer.
  test("a context-profile run exposes section nodes, historical interpretations and the dependency summary per consumer", async () => {
    const missionId = "conn-profiles";
    const store = new MonolithStore({ dbPath: ":memory:" });
    const runtimeDir = createTempRoot("connectivity-profiles");
    const catalogue = createExtensionCatalogue({
      store,
      sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory: runtimeDir }),
    });
    for (const extensionId of ["knowledge-pack.odyssey-native", "skill.owasp-secure-code-review"]) {
      const installed = catalogue.install(extensionId);
      if (!installed.ok) throw new Error(installed.message);
      const enabled = catalogue.enable(extensionId);
      if (!enabled.ok) throw new Error(enabled.message);
    }
    const domains = new StaticDomainRegistry([CODE_REVIEW_CAPABILITY]);
    const harness = new OdysseyHarness({
      store,
      supervisor: new ChandraSupervisor(policy(missionId)),
      registry: domains,
      halRuntime: createDefaultMockHalRuntime(domains),
      salCritic: fakeCritic([]),
      knowledgeSource: createCatalogueKnowledgeSource({ listExtensions: () => store.listExtensions() }),
      // Configured TEST values (economy: whole OWASP sheet exceeds the knowledge allocation).
      contextConfiguration: { hal: { profile: "economy" }, sal: { profile: "economy" } },
      providerContextWindowTokens: { hal: 131_072, sal: 131_072 },
      now: () => "2026-12-15T00:00:00.000Z",
    });
    try {
      const first = await run({ store, domains, harness, runtimeDir }, missionId);
      const firstSnapshots = store.listContextSnapshots(missionId, first.runId);
      expect(firstSnapshots.map((snapshot) => snapshot.consumer)).toEqual(["hal", "sal"]);

      harness.recordKnowledge({
        missionId,
        operatorId: "operator-1",
        questionId: "trust-boundary-path",
        locatorSyntax: "json-pointer",
        evidence: [],
        actions: [{ type: "hypothesis", statement: "Graph test: earlier interpretation of the trust-boundary path." }],
      });
      const second = await run({ store, domains, harness, runtimeDir }, missionId);

      const report = reportFor({ store, domains, harness, runtimeDir }, { missionId });
      const nodeById = new Map(report.nodes.map((node) => [node.id, node]));
      const sections = report.nodes.filter((node) => node.kind === "section");
      expect(sections.length).toBeGreaterThan(0);
      // The oversized OWASP sheet is represented by sections rather than omitted whole.
      expect(sections.some((section) => String(section.detail.referenceId).includes("Secure_Code_Review_Cheat_Sheet.md"))).toBe(true);
      for (const section of sections) {
        expect(section.label).toMatch(/\(L\d+-L\d+\)/);
        expect(String(section.detail.referenceId)).toMatch(/^(skill|knowledge-pack)\.[^#]+#/);
        expect(typeof section.detail.headingPath).toBe("string");
        expect(typeof section.detail.selected).toBe("boolean");
        // Selection is derived from every context that selected or omitted the section, not the first visited.
        const into = report.edges.filter((edge) => edge.from === section.id && edge.to.startsWith("context:") && edge.label.startsWith("selected"));
        const out = report.edges.filter((edge) => edge.from === section.id && edge.to.startsWith("context:") && edge.label.startsWith("omitted"));
        expect(section.detail.selectedContexts).toBe(into.length);
        expect(section.detail.omittedFromContexts).toBe(out.length);
        expect(section.detail.selected).toBe(into.length > 0);
      }
      // Section nodes sit between their extension and each consumer's compiled context.
      for (const section of sections) {
        const parent = report.edges.find((edge) => edge.id === `ext:${section.detail.extensionId}>${section.id}`);
        expect(parent?.label).toBe("section of");
        expect(parent?.from).toBe(`extension:${section.detail.extensionId}`);
        const selected = report.edges.filter((edge) => edge.from === section.id && edge.to.startsWith("context:"));
        expect(selected.length).toBeGreaterThan(0);
        for (const edge of selected) {
          expect(["selected", "omitted"]).toContain(edge.label.split(" (")[0]);
          expect(edge.recordRefs).toContain(section.id.slice("section:".length));
        }
      }
      const contexts = report.nodes.filter((node) => node.kind === "context");
      expect(contexts.length).toBe(4);
      for (const context of contexts) {
        expect(context.label.startsWith("HAL ") || context.label.startsWith("SAL ")).toBe(true);
        expect(context.detail.contextProfile).toBe("economy");
        expect(context.detail.sectionsIncluded).toBeGreaterThan(0);
        expect(context.detail.dependencySummary).toBe("included");
      }
      const firstContextIds = new Set(firstSnapshots.map((snapshot) => `context:${snapshot.snapshotId}`));
      const secondContextIds = new Set(store.listContextSnapshots(missionId, second.runId).map((snapshot) => `context:${snapshot.snapshotId}`));
      const historical = report.edges.filter((edge) => edge.id.startsWith("ctxh:"));
      expect(historical.length).toBeGreaterThan(0);
      for (const edge of historical) {
        expect(edge.from).toBe("ledger:knowledge-records");
        expect(edge.state).toBe("observed");
        expect(secondContextIds.has(edge.to)).toBe(true);
        expect(firstContextIds.has(edge.to)).toBe(false);
      }
      for (const contextId of firstContextIds) {
        expect(historical.some((edge) => edge.to === contextId)).toBe(false);
      }
      const dependencyEdges = report.edges.filter((edge) => edge.id.startsWith("ctxd:"));
      expect(dependencyEdges.length).toBe(4);
      for (const edge of dependencyEdges) {
        expect(edge.from).toBe("cap:evidence-dependency-derivation");
        expect(edge.state).toBe("observed");
        expect(edge.label).toContain("dependency summary");
      }
      // Declared architecture still distinguishes itself from these observations.
      const declaredLedger = report.edges.find((edge) => edge.id === "decl:ledger:knowledge-records>subsystem:ae35:historical context");
      expect(declaredLedger?.evidenceKind).toBe("declared");
      expect(declaredLedger?.recordRefs).toEqual([]);
      const acceptance = (prefix: string) => report.acceptance.find((row) => row.capability.startsWith(prefix));
      expect(acceptance("Markdown section selection")?.observedInContext).toBeGreaterThan(0);
      expect(acceptance("Knowledge ledger")?.observedInContext).toBeGreaterThan(0);
      expect(acceptance("Evidence dependency derivation")?.observedInContext).toBe(4);
      expect(acceptance("SAL independent context")?.observedInContext).toBe(2);
      expect(report.acceptance.every((row) => row.empiricallyEvaluated === false)).toBe(true);
      expect(new Set(report.edges.map((edge) => edge.id)).size).toBe(report.edges.length);
    } finally {
      removeTempRoot(runtimeDir);
      store.close();
    }
  });

  test("an operator-requested calculation records computed, persisted, included and referenced stages without claiming evaluation", async () => {
    const missionId = "conn-calculation";
    const rig = createRig(missionId, { mentionResultIds: true });
    try {
      const { outcome, runId } = await run(rig, missionId, {
        calculations: [
          { algorithmId: "odyssey.stats.mean", version: null, input: [2, 4, 4, 5] },
          { algorithmId: "odyssey.probability.to-odds", version: null, input: { probability: 0.25 }, parameterSource: { kind: "operator-supplied", source: "unit test" } },
        ],
      });
      expect(outcome.state).toBe("completed");
      const audit = rig.store.listAudit(missionId, runId).find((record) => record.action === "calculation-request:source-code-review");
      expect(audit?.metadata.persisted).toBe(2);
      const resultIds = String(audit?.metadata.resultIds).split(",");
      expect(resultIds.length).toBe(2);
      const reasoningRecords = rig.store.listReasoningRecords(missionId, runId);
      const resultIdOf = (algorithmId: string): string => {
        const record = reasoningRecords.find((candidate) => candidate.kind === "reasoning-result" && candidate.algorithm.algorithmId === algorithmId);
        if (record === undefined || record.kind !== "reasoning-result") throw new Error(`no persisted ${algorithmId} result`);
        return record.resultId;
      };
      const meanId = resultIdOf("odyssey.stats.mean");
      const oddsId = resultIdOf("odyssey.probability.to-odds");
      expect(new Set(resultIds)).toEqual(new Set([meanId, oddsId]));
      const report = reportFor(rig, { missionId, runId });
      const byId = new Map(report.edges.map((edge) => [edge.id, edge]));
      for (const resultId of resultIds) {
        const computed = byId.get(`calc:record:${resultId}`);
        expect(computed?.from).toBe("cap:math-calculation-interface");
        expect(computed?.state).toBe("observed");
        expect(computed?.recordRefs).toContain(audit?.auditId);
        expect(computed?.label).toBe("requested calculation (computed)");
        const snapshots = rig.store.listContextSnapshots(missionId, runId);
        expect(snapshots.length).toBe(2);
        for (const snapshot of snapshots) {
          const included = byId.get(`calcctx:${resultId}>${snapshot.snapshotId}`);
          expect(included?.state).toBe("observed");
          expect(included?.reason).toContain("Inclusion does not prove the model used it");
          const consumer = snapshot.consumer ?? "hal";
          const mentioned = byId.get(`mention:${resultId}>${consumer}`);
          expect(mentioned?.state).toBe("observed");
          expect(mentioned?.to).toBe(`subsystem:${consumer}`);
          expect(mentioned?.reason).toContain("not evidence that the result was interpreted correctly");
        }
      }
      // Each result is produced by its own registry node: a primitive by `math:`, a statistical
      // operation by `stat:` (never by a primitive node that does not represent it).
      expect(byId.get(`prod:math:odyssey.stats.mean@1.0.0>record:${meanId}`)?.state).toBe("observed");
      expect(byId.get(`prod:stat:odyssey.probability.to-odds@1.0.0>record:${oddsId}`)?.state).toBe("observed");
      expect(report.nodes.find((node) => node.id === `record:${oddsId}`)?.detail.calculatedBy).toBe("operator-request");
      // The declared interface connections the batch exercised are now observed runtime records.
      const requested = byId.get("decl:subsystem:harness>cap:math-calculation-interface:explicit calculation request");
      expect(requested?.evidenceKind).toBe("runtime-record");
      expect(requested?.state).toBe("observed");
      expect(requested?.recordRefs).toContain(audit?.auditId);
      expect(byId.get("decl:cap:math-calculation-interface>subsystem:monolith:reasoning records of the run")?.reason).toContain("2 reasoning result(s) persisted");
      const acceptance = (prefix: string) => report.acceptance.find((row) => row.capability.startsWith(prefix));
      expect(acceptance("Operator calculation interface")?.runtimeConsumer).toContain("1 batch(es) audited in scope, 2 operation(s) computed and persisted");
      expect(acceptance("Operator calculation interface")?.observedInContext).toBe(2);
      expect(acceptance("Operator calculation interface")?.note).toContain("2 requested operation(s) were named verbatim");
      expect(acceptance("Operator calculation interface")?.empiricallyEvaluated).toBe(false);
      expect(acceptance("Statistical operations")?.observedInContext).toBe(1);
      expect(acceptance("Statistical operations")?.persisted).toContain("1 statistical result(s) in scope");
      expect(acceptance("Mathematical primitives")?.observedInContext ?? 0).toBeGreaterThan(0);
      expect(new Set(report.edges.map((edge) => edge.id)).size).toBe(report.edges.length);
      const roundTrip = JSON.parse(JSON.stringify(report)) as typeof report;
      expect(roundTrip.edges.length).toBe(report.edges.length);
    } finally {
      removeTempRoot(rig.runtimeDir);
      rig.store.close();
    }
  });
});
