import { Database } from "bun:sqlite";
/**
 * M3.2B — knowledge routes and Cognition read models. Records are produced only
 * through the authorized operator workflow (`POST /api/cognition/knowledge`:
 * harness → CHANDRA → MONOLITH), never by seeded rows, and everything runs
 * offline (the no-network tripwire is preloaded).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import {
  hashCanonicalValue,
  sha256Digest,
  type AuditRecord,
  type AuthorizedTransition,
  type EvidenceRecord,
  type EvidenceReference,
  type MissionId,
  type MissionRecord,
  type ObservationRecord,
  type RunRecord,
  type RunState,
} from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { OdysseyHarness, createDefaultMockHalRuntime } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { SESSION_HEADER, createWebHandler, type WebDeps, type WebRequest, type WebResponse } from "../../src/web/api.ts";
import { buildHypothesisInspection } from "../../src/web/hypotheses.ts";
import { loadStaticAssets } from "../../src/web/server.ts";

const BASE = Date.parse("2026-12-15T12:00:00.000Z");
const TOKEN = "test-session-token-knowledge-0123456789";
const PORT = 4321;
const STATIC_DIR = resolve("src/web/static");
const MISSION = "mission-web-knowledge";
const OTHER = "mission-web-other";
const H1 = "Component A is exposed to the public internet.";
const H2 = "Component A is reachable only from the internal network.";
const EVENT = "Component A answers on a public TCP port within 30 days.";
const EVIDENCE: Record<string, string> = {
  ev_support: '{"finding":"public-listener"}',
  ev_contradict: '{"finding":"internal-only-listener"}',
  ev_outcome: '{"scan":"public-port-open"}',
};

interface Response {
  readonly status: number;
  readonly body: any;
  readonly headers: Readonly<Record<string, string>>;
}

interface World {
  readonly store: MonolithStore;
  readonly handle: (request: WebRequest) => Promise<WebResponse>;
  readonly supervisor: ChandraSupervisor;
}

let world: World;

function clockFactory(): () => string {
  let tick = 0;
  return () => new Date(BASE + tick++ * 1_000).toISOString();
}

function pinned() {
  const limits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };
  return {
    domainId: "fixture-ingest",
    domainRevision: "1.0.0",
    dcsVersion: "test",
    questionId: "ingest",
    limits,
    allowedCapabilities: [],
    effectiveSettingsHash: hashCanonicalValue({ limits, allowedCapabilities: [] }),
  };
}

function transition(missionId: string, runId: string, from: RunState, to: RunState, now: string): void {
  const audit: AuditRecord = {
    auditId: `audit_${runId}_${from}_${to}`,
    missionId,
    runId,
    category: "transition",
    action: `transition:${from}:${to}`,
    decision: "allow",
    reasonCode: "authorized-transition",
    reason: "ok",
    decidedAt: now,
    metadata: {},
  };
  world.store.commitAuthorizedTransition({
    transition: { missionId, runId, fromState: from, toState: to, authorized: true, reasonCode: "authorized-transition", reason: "ok", decidedAt: now, audit },
  });
}

function evidence(missionId: string, runId: string, evidenceId: string, raw: string, at: string): EvidenceRecord {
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

function observation(missionId: string, runId: string, observationId: string, statement: string, evidenceId: string, at: string): ObservationRecord {
  const raw = EVIDENCE[evidenceId] ?? "";
  return {
    kind: "observation",
    observationId,
    missionId,
    runId,
    domainId: "fixture-ingest",
    propositionKey: `proposition.${observationId}`,
    statement,
    basis: "observed",
    observedValue: statement,
    unit: null,
    evidenceRefs: [{ evidenceId, contentHash: sha256Digest(raw), locator: "/finding", sourceId: `${evidenceId}.json` }],
    derivedFrom: [{ nodeKind: "evidence", nodeId: evidenceId, relation: "derived-from" }],
    attribution: {
      sourceKind: "deterministic",
      producerId: "odyssey.test.web-knowledge",
      algorithmId: "fixture-reader",
      algorithmVersion: "1.0.0",
      inputDigest: sha256Digest(raw),
    },
    synthetic: true,
    limitations: [],
    recordedAt: at,
  };
}

/** A mission with a completed source run holding evidence and two observations. */
function seedMission(missionId: string): void {
  const at = new Date(BASE - 60_000).toISOString();
  const mission: MissionRecord = { missionId, title: "Knowledge web", objective: "Record knowledge", createdAt: at, updatedAt: at, missionFamily: "blue-teaming" };
  world.store.createMission(mission);
  const runId = `run-source-${missionId}`;
  const run: RunRecord = {
    runId,
    missionId,
    parentRunId: null,
    state: "pending",
    pinned: pinned(),
    createdAt: at,
    updatedAt: at,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
  };
  world.store.createRun(run);
  transition(missionId, runId, "pending", "running", at);
  for (const [evidenceId, raw] of Object.entries(EVIDENCE)) {
    world.store.ingestEvidence(missionId, runId, evidence(missionId, runId, evidenceId, raw, at));
  }
  world.store.recordReasoningRecords({
    missionId,
    runId,
    records: [
      observation(missionId, runId, "obs_support", "A public listener was observed.", "ev_support", at),
      observation(missionId, runId, "obs_contradict", "Only an internal listener was observed.", "ev_contradict", at),
    ],
  });
  transition(missionId, runId, "running", "completed", at);
}

function openWorld(assets?: WebDeps["staticFiles"], dbPath = ":memory:"): World {
  const store = new MonolithStore({ dbPath });
  const registry = createDefaultDomainRegistry();
  const clock = clockFactory();
  const deps: WebDeps = {
    store,
    registry,
    allowedFixtureRoots: [],
    sessionToken: TOKEN,
    port: PORT,
    settingsStore: { load: () => ({ limits: null, defaultSal: false }), save: () => undefined },
    staticFiles: assets ?? { "/": { body: "<!doctype html><title>odyssey</title>", contentType: "text/html" } },
    openMission: (missionId) => {
      // The web shell builds a fresh mission runtime per request, as the CLI does.
      const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId: missionId as MissionId, allowedFixtureRoots: ["/synthetic"] }));
      const harness = new OdysseyHarness({ store, supervisor, registry, halRuntime: createDefaultMockHalRuntime(registry), now: clock });
      return {
        harness,
        halModel: "odyssey-mock-deterministic-v1",
        halIsMock: true,
        salAvailable: false,
        halProvider: "mock",
        halProfileName: null,
        halProtocol: null,
        halEndpointHost: null,
        halCredentialEnvVar: null,
        allowedCapabilities: [],
      };
    },
    planFixtureDir: () => ({ ok: false, error: "not used" }),
  };
  const next = { store, handle: createWebHandler(deps), supervisor: new ChandraSupervisor(createDefaultM0Policy({ missionId: MISSION as MissionId, allowedFixtureRoots: ["/synthetic"] })) };
  world = next;
  return next;
}

async function call(partial: Partial<WebRequest> & { path: string }): Promise<Response> {
  const defaults = { host: `127.0.0.1:${PORT}`, [SESSION_HEADER]: TOKEN, "content-type": "application/json" };
  const { headers: extra, ...rest } = partial;
  const response = await world.handle({ method: "GET", query: {}, body: null, ...rest, headers: extra === undefined ? defaults : { ...defaults, ...extra } });
  return { status: response.status, body: JSON.parse(response.body), headers: response.headers };
}

function post(body: unknown, extra: Partial<WebRequest> = {}): Promise<Response> {
  return call({ path: "/api/cognition/knowledge", method: "POST", body: JSON.stringify(body), ...extra });
}

function knowledge(action: Record<string, unknown>, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    missionId: MISSION,
    operatorId: "operator-web",
    questionId: "q-exposure",
    missionFamily: "blue-teaming",
    locatorSyntax: "json-pointer",
    evidence: [],
    actions: [action],
    ...overrides,
  };
}

async function record(action: Record<string, unknown>, evidenceIds: readonly string[] = [], overrides: Record<string, unknown> = {}): Promise<Response> {
  return post({
    ...knowledge(action, overrides),
    evidence: evidenceIds.map((evidenceId) => ({ evidenceId })),
  });
}

function header(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/** Every string value anywhere in a JSON payload. */
function stringValues(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") found.push(value);
  else if (Array.isArray(value)) for (const item of value) stringValues(item, found);
  else if (value !== null && typeof value === "object") for (const item of Object.values(value)) stringValues(item, found);
  return found;
}

function listAudits(missionId: string): AuditRecord[] {
  return [...world.store.listAudit(missionId as MissionId)];
}

describe("knowledge entry route", () => {
  test("records the full lifecycle through the authorized workflow and exposes it to Cognition", async () => {
    openWorld();
    seedMission(MISSION);

    const first = await record({ type: "hypothesis", statement: H1 });
    expect(first.status).toBe(201);
    expect(first.body.ok).toBe(true);
    expect(first.body.cognition.missionId).toBe(MISSION);
    expect(first.body.cognition.reasoning.recorded).toHaveLength(1);
    expect(first.body.cognition.knowledge.recorded).toHaveLength(0);
    const h1: string = first.body.cognition.hypothesisIds[0];
    const sessionRunId: string = first.body.cognition.runId;
    const session = world.store.getRun(MISSION, sessionRunId)!;
    expect(session.state).toBe("completed");
    expect(session.parentRunId).toBe(`run-source-${MISSION}`);

    const second = await record({ type: "hypothesis", statement: H2, domainLabel: "network" });
    const h2: string = second.body.cognition.hypothesisIds[0];

    const revision1 = await record({
      type: "assessment",
      hypothesisId: h1,
      lifecycle: "under-assessment",
      certainty: "hypothesis",
      rationale: "Assessment opened; nothing observed yet.",
    });
    expect(revision1.status).toBe(201);
    const revision2 = await record(
      {
        type: "assessment",
        hypothesisId: h1,
        lifecycle: "under-assessment",
        certainty: "heuristic",
        supportingObservationIds: ["obs_support"],
        contradictingObservationIds: ["obs_contradict"],
        supportingEvidenceIds: ["ev_support"],
        contradictingEvidenceIds: ["ev_contradict"],
        rationale: "Both a public and an internal-only listener were reported.",
      },
      ["ev_support", "ev_contradict"],
    );
    expect(revision2.status).toBe(201);
    const revision3 = await record({
      type: "assessment",
      hypothesisId: h1,
      lifecycle: "reviewed",
      certainty: "heuristic",
      supportingObservationIds: ["obs_support"],
      contradictingObservationIds: ["obs_contradict"],
      rationale: "Reviewed with the conflict left unresolved.",
      probability: { value: 0.35, basis: "Operator judgment from two conflicting reports." },
    });
    expect(revision3.status).toBe(201);
    expect(revision3.body.cognition.revisionIds).toHaveLength(1);

    const relationship = await record({ type: "relationship", fromHypothesisId: h1, toHypothesisId: h2, relation: "competing", rationale: "Both explain the listener reports." });
    expect(relationship.status).toBe(201);
    expect(relationship.body.cognition.knowledge.recorded).toHaveLength(1);

    const target = await record({
      type: "target",
      eventDefinition: EVENT,
      evaluationPopulation: "The single deployed instance of component A.",
      verificationCriteria: "External reachability scan confirms an open public TCP port.",
      temporalConditions: "Assessed 30 days after the prediction date.",
      hypothesisId: h1,
    });
    expect(target.status).toBe(201);
    const targetId: string = target.body.cognition.ledgerRecordIds[0];
    expect(targetId.startsWith("tgt_")).toBe(true);

    const prediction = await record(
      {
        type: "prediction",
        targetId,
        probability: 0.35,
        probabilityBasis: "Operator judgment recorded in the reviewed assessment.",
        temporalMode: "prospective",
        temporalBasis: "Declared before any outcome for this target was recorded.",
        evidenceIds: ["ev_support"],
      },
      ["ev_support"],
    );
    expect(prediction.status).toBe(201);
    const predictionId: string = prediction.body.cognition.ledgerRecordIds[0];
    expect(predictionId.startsWith("pred_")).toBe(true);

    const outcome = await record(
      {
        type: "outcome",
        targetId,
        outcomeStatus: "verified-positive",
        verificationSource: "operator-verified-artifact",
        verificationMethod: "External reachability scan reviewed by the operator.",
        evidenceIds: ["ev_outcome"],
        observedAt: new Date(BASE + 86_400_000).toISOString(),
      },
      ["ev_outcome"],
    );
    expect(outcome.status).toBe(201);
    const outcomeId: string = outcome.body.cognition.ledgerRecordIds[0];

    const correction = await record(
      {
        type: "outcome",
        targetId,
        outcomeStatus: "disputed",
        verificationSource: "operator-verified-artifact",
        verificationMethod: "A second operator disputes the first reading of the scan.",
        evidenceIds: ["ev_outcome"],
        correction: { previousOutcomeId: outcomeId, reason: "The scan artifact was read against the wrong host." },
      },
      ["ev_outcome"],
    );
    expect(correction.status).toBe(201);

    const brief = (await call({ path: `/api/missions/${MISSION}/brief` })).body.brief;
    const assessment = brief.assessments.find((item: { hypothesisId: string }) => item.hypothesisId === h1);
    expect(assessment.revisionNumber).toBe(3);
    expect(assessment.history.map((item: { state: string }) => item.state)).toEqual(["unknown", "conflict", "conflict"]);
    expect(assessment.reviewReasons).toContain("conflict");
    expect(assessment.reviewReasons).toContain("corrected-outcome");
    expect(assessment.supportingEvidenceIds).toEqual(["ev_support"]);
    expect(assessment.contradictingEvidenceIds).toEqual(["ev_contradict"]);
    expect(brief.targets[0].status).toBe("disputed");
    expect(brief.targets[0].outcomeId).toBe(correction.body.cognition.ledgerRecordIds[0]);
    expect(brief.targets[0].correction.previousOutcomeId).toBe(outcomeId);

    // Every session closed cleanly and left an allow audit, never a deny audit.
    const audits = listAudits(MISSION).filter((audit) => audit.category === "validation");
    expect(audits.length).toBeGreaterThan(0);
    expect(audits.every((audit) => audit.decision === "allow")).toBe(true);

    // The Hypotheses read model exposes exactly what was persisted.
    const view = await call({ path: "/api/cognition/hypotheses", query: { mission: MISSION } });
    expect(view.status).toBe(200);
    const model = view.body.cognition;
    expect(model.focusMissionId).toBe(MISSION);
    expect(model.counts).toEqual({ hypotheses: 2, revisions: 3, relationships: 1, targets: 1, predictions: 1, outcomes: 2 });
    expect(model.emptyStateNotes).toEqual([]);

    const subject = model.hypotheses.find((item: { statement: string }) => item.statement === H1);
    expect(subject.hypothesisId).toBe(h1);
    expect(subject.lifecycle).toBe("reviewed");
    expect(subject.lifecycleBasis).toBe("latest-revision");
    // Lifecycle, evidence state and probability are separate dimensions of the head revision.
    expect(subject.evidenceState).toEqual({ hasSupport: true, hasContradiction: true, state: "conflict" });
    expect(subject.certainty).toBe("heuristic");
    expect(subject.assessmentCount).toBe(3);
    expect(subject.recordedStatus).toBe("proposed");
    expect(subject.probability.available).toBe(true);
    expect(subject.probability.value).toBe(0.35);
    expect(subject.probability.calibrated).toBe(false);
    expect(subject.probability.mode).toBe("experimental");
    expect(subject.probability.provenanceKind).toBe("operator-supplied");
    expect(subject.revisions.map((item: { revisionNumber: number }) => item.revisionNumber)).toEqual([1, 2, 3]);
    expect(subject.revisions[0].evidenceState.state).toBe("unknown");
    expect(subject.revisions[0].probability.available).toBe(false);
    expect(subject.revisions[1].evidenceState.state).toBe("conflict");
    expect(subject.revisions[1].supportingEvidenceIds).toEqual(["ev_support"]);
    expect(subject.revisions[1].contradictingEvidenceIds).toEqual(["ev_contradict"]);
    expect(subject.supporting.map((item: { observationId: string }) => item.observationId)).toEqual(["obs_support"]);
    expect(subject.contradicting.map((item: { observationId: string }) => item.observationId)).toEqual(["obs_contradict"]);
    expect(subject.relationships).toEqual([
      { relationshipId: subject.relationships[0].relationshipId, relation: "competing", direction: "outgoing", otherHypothesisId: h2, otherStatement: H2, rationale: "Both explain the listener reports.", recordedAt: subject.relationships[0].recordedAt },
    ]);
    const other = model.hypotheses.find((item: { statement: string }) => item.statement === H2);
    expect(other.lifecycle).toBe("not-recorded");
    expect(other.lifecycleBasis).toBe("no-revision");
    expect(other.evidenceState.state).toBe("unknown");
    expect(other.probability.available).toBe(false);
    expect(other.relationships[0].direction).toBe("incoming");

    // Targets carry their predictions, eligibility and outcome correction history.
    expect(model.targets).toHaveLength(1);
    const targetModel = model.targets[0];
    expect(targetModel.eventDefinition).toBe(EVENT);
    expect(targetModel.hypothesisId).toBe(h1);
    expect(targetModel.hypothesisStatement).toBe(H1);
    expect(targetModel.predictionIds).toEqual([predictionId]);
    expect(targetModel.outcome.outcomeId).toBe(correction.body.cognition.ledgerRecordIds[0]);
    expect(targetModel.outcome.outcomeStatus).toBe("disputed");
    expect(targetModel.outcome.effective).toBe(true);
    expect(targetModel.outcome.correctedBy).toBeNull();
    expect(targetModel.outcome.verificationKind).toBe("operator-declared");
    expect(targetModel.outcome.correction).toEqual({ previousOutcomeId: outcomeId, reason: "The scan artifact was read against the wrong host." });
    expect(targetModel.outcomeAmbiguous).toBe(false);
    expect(model.outcomes).toHaveLength(2);
    expect(model.outcomes[0]).toEqual({ ...model.outcomes[0], outcomeId: outcomeId, outcomeStatus: "verified-positive", correctedBy: correction.body.cognition.ledgerRecordIds[0], effective: false, correction: null });

    const predictionModel = model.predictions[0];
    expect(predictionModel.probability).toBe(0.35);
    expect(predictionModel.experimental).toBe(true);
    expect(predictionModel.calibrated).toBe(false);
    expect(predictionModel.algorithm).toEqual({ algorithmId: "operator-judgment", version: "1.0.0", category: "other" });
    expect(predictionModel.modelVersion.version).toBe("1.0.0");
    expect(predictionModel.modelVersion.lifecycleState).toBe("candidate");
    expect(predictionModel.temporalIntegrity).toEqual({ mode: "prospective", basis: "Declared before any outcome for this target was recorded." });
    expect(predictionModel.evidenceAvailableIds).toEqual(["ev_support"]);
    // A disputed outcome is never a negative label and never silently resolved.
    expect(predictionModel.eligibility.prospectiveEvaluation).toBe("excluded");
    expect(predictionModel.eligibility.exclusionReasons).toEqual(["outcome-disputed"]);
    expect(predictionModel.eligibility.effectiveOutcomeStatus).toBe("disputed");

    // The entry form renders from the read model's enumerations, and the evidence selector from stored evidence.
    expect(model.entry.recordTypes.map((item: { id: string }) => item.id)).toEqual(["hypothesis", "assessment", "relationship", "target", "prediction", "outcome"]);
    expect(model.entry.recordTypes.filter((item: { requiresMissionFamily: boolean }) => item.requiresMissionFamily).map((item: { id: string }) => item.id)).toEqual(["target", "prediction", "outcome"]);
    expect(model.entry.lifecycles).toEqual(["proposed", "under-assessment", "reviewed", "retired", "superseded"]);
    expect(model.entry.outcomeStatuses).toEqual(["verified-positive", "verified-negative", "unresolved", "disputed", "invalidated"]);
    expect(model.entry.temporalModes).toEqual(["prospective", "retrospective", "unknown"]);
    expect(model.entry.verificationSources).toEqual(["independent-reproduction", "authoritative-advisory", "operator-verified-artifact", "controlled-lab-oracle"]);
    expect(model.missions).toHaveLength(1);
    expect(model.missions[0].evidence.map((item: { evidenceId: string }) => item.evidenceId).sort()).toEqual(["ev_contradict", "ev_outcome", "ev_support"]);
    // Raw evidence content is never projected into the read model.
    expect(stringValues(model).some((text) => text.includes("public-port-open"))).toBe(false);

    // The Learning view distinguishes persisted infrastructure from the absent statistical worker.
    const learning = await call({ path: "/api/cognition/learning", query: { mission: MISSION } });
    expect(learning.status).toBe(200);
    expect(learning.body.cognition.learning.persistentPredictionInfrastructure).toBe("implemented");
    expect(learning.body.cognition.learning.evaluationEligibilityInspection).toBe("implemented");
    expect(learning.body.cognition.learning.notImplemented).toEqual(["statistical-training", "model-promotion"]);
    expect(learning.body.report.study.raw.n).toBe(0);
    expect(learning.body.report.study.raw.brier).toBeNull();
    expect(learning.body.cognition.learning.prospectiveEligiblePredictions).toBe(0);
    expect(learning.body.cognition.learning.prospectiveExcludedPredictions).toBe(1);
    // A disputed outcome leaves the prediction usable for neither kind of evaluation.
    expect(learning.body.cognition.learning.retrospectivelyEligiblePredictions).toBe(0);
    expect(learning.body.cognition.learning.excludedPredictions).toBe(1);
    expect(learning.body.cognition.counts).toEqual(model.counts);
  });

  test("keeps the eligible prospective prediction distinguishable from retrospective and unknown records", async () => {
    openWorld();
    seedMission(MISSION);
    const h1: string = (await record({ type: "hypothesis", statement: H1 })).body.cognition.hypothesisIds[0];
    const targetId: string = (await record({
      type: "target",
      eventDefinition: EVENT,
      evaluationPopulation: "One instance.",
      verificationCriteria: "Reachability scan.",
      temporalConditions: "Within 30 days.",
      hypothesisId: h1,
    })).body.cognition.ledgerRecordIds[0];
    const prospective = await record({ type: "prediction", targetId, probability: 0.3, probabilityBasis: "Judgment.", temporalMode: "prospective", temporalBasis: "Recorded before verification." });
    expect(prospective.status).toBe(201);

    // A prediction declared prospective cannot be recorded once an outcome exists for its target.
    const outcome = await record({ type: "outcome", targetId, outcomeStatus: "verified-positive", verificationSource: "operator-verified-artifact", verificationMethod: "Reviewed scan.", evidenceIds: ["ev_outcome"] }, ["ev_outcome"]);
    expect(outcome.status).toBe(201);
    const late = await record({ type: "prediction", targetId, probability: 0.7, probabilityBasis: "Hindsight.", temporalMode: "prospective", temporalBasis: "Claimed after the fact." });
    expect(late.status).toBe(422);
    expect(late.body.code).toBe("validation-rejected");
    expect(late.body.issues.some((issue: { code: string }) => issue.code === "prospective-prediction-after-outcome")).toBe(true);

    const retrospective = await record({ type: "prediction", targetId, probability: 0.7, probabilityBasis: "Hindsight.", temporalMode: "retrospective", temporalBasis: "Reconstructed after reading the verified outcome." });
    expect(retrospective.status).toBe(201);
    const unknown = await record({ type: "prediction", targetId, probability: 0.5, probabilityBasis: "Unattributed.", temporalMode: "unknown", temporalBasis: "The recording order cannot be established." });
    expect(unknown.status).toBe(201);

    const learning = await call({ path: "/api/cognition/learning" });
    const predictions = learning.body.cognition.predictions;
    expect(predictions.map((item: { eligibility: { prospectiveEvaluation: string; exclusionReasons: string[] } }) => [item.eligibility.prospectiveEvaluation, item.eligibility.exclusionReasons])).toEqual([
      ["eligible", []],
      ["excluded", ["retrospective-prediction", "outcome-not-later-than-prediction"]],
      ["excluded", ["temporal-integrity-unknown", "outcome-not-later-than-prediction"]],
    ]);
    const scoped=await call({path:"/api/cognition/learning",query:{mission:MISSION}});
    expect(scoped.body.report.study.raw.n).toBe(1);
    expect(Math.abs(scoped.body.report.study.raw.brier-.49)<1e-10).toBe(true);
    expect(scoped.body.report.excluded.length).toBe(2);
    expect(JSON.stringify(scoped.body.report.packets)).not.toContain(EVENT);
    expect(learning.body.cognition.learning.prospectiveEligiblePredictions).toBe(1);
    expect(learning.body.cognition.learning.prospectiveExcludedPredictions).toBe(2);
    // Retrospective research stays legitimate on every prediction with a resolved outcome, whatever its temporal mode.
    expect(learning.body.cognition.learning.retrospectivelyEligiblePredictions).toBe(3);
    expect(learning.body.cognition.learning.excludedPredictions).toBe(0);
    // Temporal-integrity limitations are spelled out for the operator.
    expect(stringValues(learning.body.cognition.limitations).some((text) => /prospective/i.test(text) && /leak|preced/i.test(text))).toBe(true);
  });

  test("rejects malformed requests, unknown missions and invalid records without storing anything", async () => {
    openWorld();
    seedMission(MISSION);
    const h1: string = (await record({ type: "hypothesis", statement: H1 })).body.cognition.hypothesisIds[0];

    // JSON shape (400) and unknown mission (404) are refused before any session opens.
    const malformed = await post(knowledge({ type: "hypothesis" }));
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe("invalid-request");
    const unknownType = await post(knowledge({ type: "speculation", statement: "Anything." }));
    expect(unknownType.status).toBe(400);
    const badLifecycle = await post(knowledge({ type: "assessment", hypothesisId: h1, lifecycle: "confirmed", certainty: "confirmed", rationale: "x" }));
    expect(badLifecycle.status).toBe(400);
    const noActions = await post(knowledge({}, { actions: [] }));
    expect(noActions.status).toBe(400);
    const badMission = await post(knowledge({ type: "hypothesis", statement: H2 }, { missionId: "bad id" }));
    expect(badMission.status).toBe(400);
    const missingMission = await post(knowledge({ type: "hypothesis", statement: H2 }, { missionId: "mission-missing" }));
    expect(missingMission.status).toBe(404);
    expect(missingMission.body.code).toBe("mission-not-found");
    const runsBefore = world.store.listRuns(MISSION).length;

    // An invalid record (verified without evidence) passes the JSON check, is built, and is
    // refused by CHANDRA: the session run fails, a denied audit remains, nothing is stored.
    const ungrounded = await record({ type: "outcome", targetId: "tgt_missing", outcomeStatus: "verified-negative", verificationSource: "operator-verified-artifact", verificationMethod: "Reviewed scan." });
    expect(ungrounded.status).toBe(422);
    expect(ungrounded.body.code).toBe("validation-rejected");
    expect(ungrounded.body.ok).toBe(false);
    expect(typeof ungrounded.body.runId).toBe("string");
    expect(ungrounded.body.issues.length).toBeGreaterThan(0);
    const failedRun = world.store.getRun(MISSION, ungrounded.body.runId)!;
    expect(failedRun.state).toBe("failed");
    expect(failedRun.failure?.code).toBe("validation-rejected");
    expect(world.store.listKnowledgeRecords(MISSION)).toHaveLength(0);
    const denied = listAudits(MISSION).filter((audit) => audit.decision === "deny");
    expect(denied.length).toBeGreaterThan(0);
    expect(denied.some((audit) => audit.action === "knowledge.validate-record-set")).toBe(true);

    // A cited evidence id that was not selected is a request error (400) with no session run.
    const unselected = await record({ type: "assessment", hypothesisId: h1, lifecycle: "reviewed", certainty: "hypothesis", rationale: "x", supportingEvidenceIds: ["ev_support"] });
    expect(unselected.status).toBe(400);
    expect(unselected.body.code).toBe("invalid-request");
    expect(unselected.body.issues.some((issue: { code: string }) => issue.code === "invalid-knowledge-request")).toBe(true);
    const missingEvidence = await record({ type: "target", eventDefinition: "e", evaluationPopulation: "p", verificationCriteria: "c", temporalConditions: "t" }, ["ev_missing"]);
    expect(missingEvidence.status).toBe(422);
    expect(missingEvidence.body.code).toBe("evidence-not-found");

    // Only the two failed sessions (ungrounded) were opened; shape errors and missing evidence open none.
    expect(world.store.listRuns(MISSION).length).toBe(runsBefore + 1);
  });

  test("enforces the workstation trust boundary", async () => {
    openWorld();
    seedMission(MISSION);
    for (const path of ["/api/cognition/hypotheses", "/api/cognition/learning"]) {
      const anonymous = await call({ path, headers: { [SESSION_HEADER]: "" } });
      expect(anonymous.status).toBe(403);
      expect(anonymous.body.code).toBe("session-token-required");
      const remote = await call({ path, headers: { host: "evil.example" } });
      expect(remote.body.code).toBe("host-not-loopback");
    }
    const body = JSON.stringify(knowledge({ type: "hypothesis", statement: H1 }));
    const anonymous = await call({ path: "/api/cognition/knowledge", method: "POST", body, headers: { [SESSION_HEADER]: "" } });
    expect(anonymous.status).toBe(403);
    const crossOrigin = await call({ path: "/api/cognition/knowledge", method: "POST", body, headers: { origin: "https://evil.example" } });
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.body.code).toBe("cross-origin-denied");
    const notJson = await call({ path: "/api/cognition/knowledge", method: "POST", body, headers: { "content-type": "text/plain" } });
    expect(notJson.body.code).toBe("json-required");
    const remoteHost = await call({ path: "/api/cognition/knowledge", method: "POST", body, headers: { host: "10.0.0.5:4321" } });
    expect(remoteHost.body.code).toBe("host-not-loopback");
    const invalidJson = await call({ path: "/api/cognition/knowledge", method: "POST", body: "{" });
    expect(invalidJson.status).toBe(400);
    expect(world.store.listRuns(MISSION)).toHaveLength(1);
    // A same-origin browser request is accepted.
    const sameOrigin = await call({ path: "/api/cognition/knowledge", method: "POST", body, headers: { origin: `http://127.0.0.1:${PORT}` } });
    expect(sameOrigin.status).toBe(201);
    const security = sameOrigin.headers;
    expect(header(security, "cache-control")).toBe("no-store");
    expect(header(security, "content-security-policy")).toContain("default-src 'self'");
  });

  test("keeps missions apart in the read models and in the workflow", async () => {
    openWorld();
    seedMission(MISSION);
    seedMission(OTHER);
    const h1: string = (await record({ type: "hypothesis", statement: H1 })).body.cognition.hypothesisIds[0];
    const otherHypothesis: string = (await record({ type: "hypothesis", statement: H2 }, [], { missionId: OTHER })).body.cognition.hypothesisIds[0];

    const all = await call({ path: "/api/cognition/hypotheses" });
    expect(all.body.cognition.missionScope.sort()).toEqual([MISSION, OTHER].sort());
    expect(all.body.cognition.hypotheses).toHaveLength(2);
    const focused = await call({ path: "/api/cognition/hypotheses", query: { mission: OTHER } });
    expect(focused.body.cognition.focusMissionId).toBe(OTHER);
    expect(focused.body.cognition.hypotheses.map((item: { hypothesisId: string }) => item.hypothesisId)).toEqual([otherHypothesis]);
    expect(stringValues(focused.body).includes(H1)).toBe(false);
    const missing = await call({ path: "/api/cognition/learning", query: { mission: "mission-nobody" } });
    expect(missing.body.cognition.focusMissionId).toBe("mission-nobody");
    expect(missing.body.cognition.counts.hypotheses).toBe(0);
    expect(missing.body.cognition.emptyStateNotes.length).toBeGreaterThan(0);

    // A relationship may not cross the mission boundary.
    const crossing = await record({ type: "relationship", fromHypothesisId: otherHypothesis, toHypothesisId: h1, relation: "alternative", rationale: "Crosses missions." }, [], { missionId: OTHER });
    expect(crossing.status).toBe(422);
    expect(world.store.listKnowledgeRecords(OTHER)).toHaveLength(0);
    expect(world.store.listKnowledgeRecords(MISSION)).toHaveLength(0);
  });
});

describe("knowledge read model and assets", () => {
  test("reports honest empty states when no relevant record exists", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    store.createMission({ missionId: "mission-empty", title: "Empty", objective: "Nothing recorded", createdAt: new Date(BASE).toISOString(), updatedAt: new Date(BASE).toISOString() });
    const model = buildHypothesisInspection(store, "mission-empty");
    expect(model.focusMissionId).toBe("mission-empty");
    expect(model.counts).toEqual({ hypotheses: 0, revisions: 0, relationships: 0, targets: 0, predictions: 0, outcomes: 0 });
    expect(model.hypotheses).toEqual([]);
    expect(model.targets).toEqual([]);
    expect(model.predictions).toEqual([]);
    expect(model.outcomes).toEqual([]);
    expect(model.emptyStateNotes.length).toBeGreaterThan(0);
    expect(model.emptyStateNotes.every((note) => typeof note === "string" && note.length > 0)).toBe(true);
    expect(model.learning).toEqual({
      persistentPredictionInfrastructure: "implemented",
      evaluationEligibilityInspection: "implemented",
      notImplemented: ["statistical-training", "model-promotion"],
      prospectiveEligiblePredictions: 0,
      prospectiveExcludedPredictions: 0,
      retrospectivelyEligiblePredictions: 0,
      excludedPredictions: 0,
      note: model.learning.note,
    });
    // An empty database reports no focus mission and still explains itself.
    const voidModel = buildHypothesisInspection(new MonolithStore({ dbPath: ":memory:" }), null);
    expect(voidModel.focusMissionId).toBeNull();
    expect(voidModel.missions).toEqual([]);
    expect(voidModel.emptyStateNotes.length).toBeGreaterThan(0);
    store.close();
  });

  test("serializes without raw evidence content or non-finite numbers", async () => {
    openWorld();
    seedMission(MISSION);
    await record({ type: "hypothesis", statement: H1 });
    const response = await call({ path: "/api/cognition/hypotheses" });
    expect(response.status).toBe(200);
    const text = JSON.stringify(response.body);
    expect(text.includes("public-port-open")).toBe(false);
    expect(text.includes("public-listener")).toBe(false);
    expect(text.includes("internal-only-listener")).toBe(false);
    expect(text.includes("NaN")).toBe(false);
    expect(text.includes("Infinity")).toBe(false);
  });

  test("ships the knowledge module as a static asset and keeps the route string in the page shell", async () => {
    const assets = loadStaticAssets(STATIC_DIR);
    const module = assets["/hypotheses.js"];
    expect(module).toBeDefined();
    expect(module?.contentType).toContain("text/javascript");
    expect(module?.body).toContain("renderHypotheses");
    expect(module?.body).toContain("renderLearning");
    expect(module?.body.includes("/api/cognition/knowledge")).toBe(false); // the page shell owns the route string
    const cognition = readFileSync(resolve(STATIC_DIR, "cognition.js"), "utf8");
    expect(cognition).toContain('"/hypotheses.js"');
    const app = readFileSync(resolve(STATIC_DIR, "app.js"), "utf8");
    expect(app).toContain("/api/cognition/knowledge");
    expect(app).toContain("/api/cognition/hypotheses");

    openWorld(assets);
    const response = await world.handle({
      method: "GET",
      path: "/hypotheses.js",
      query: {},
      body: null,
      headers: { host: `127.0.0.1:${PORT}`, [SESSION_HEADER]: TOKEN, "content-type": "application/json" },
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe(module?.body);
    expect(header(response.headers, "content-security-policy")).toContain("default-src 'self'");
    // The module is served like the rest of the page shell: on loopback, before any session token
    // exists, under the same security headers.
    const anonymous = await world.handle({
      method: "GET",
      path: "/hypotheses.js",
      query: {},
      body: null,
      headers: { host: `127.0.0.1:${PORT}`, "content-type": "application/json" },
    });
    expect(anonymous.status).toBe(200);
    expect(header(anonymous.headers, "content-security-policy")).toContain("default-src 'self'");
    const remote = await world.handle({
      method: "GET",
      path: "/hypotheses.js",
      query: {},
      body: null,
      headers: { host: "evil.example", "content-type": "application/json" },
    });
    expect(remote.status).toBe(403);
  });

  test("marks the Hypotheses and Learning tabs as active views in the Cognition module", () => {
    const cognition = readFileSync(resolve(STATIC_DIR, "cognition.js"), "utf8");
    expect(cognition).toContain('{ id: "hypotheses", label: "Hypotheses" }');
    expect(cognition).toContain('{ id: "learning", label: "Learning" }');
    expect(cognition).toContain('{ id: "sal", label: "SAL Review" }');
  });
});

describe("local mission brief", () => {
  test("two chats can reopen the same brief from disk without sharing their messages", async () => {
    const dir = mkdtempSync(resolve(tmpdir(), "odyssey-brief-"));
    const dbPath = resolve(dir, "brief.sqlite");
    const { showMissionBrief } = await import(resolve(STATIC_DIR, "mission.js"));
    openWorld(undefined, dbPath);
    try {
      seedMission(MISSION);
      const hypothesisId = (await record({ type: "hypothesis", statement: H1 })).body.cognition.hypothesisIds[0];
      await record({ type: "assessment", hypothesisId, lifecycle: "under-assessment", certainty: "heuristic",
        supportingObservationIds: ["obs_support"], rationale: "First observation." });
      for (const id of ["left", "right"]) {
        const response = await call({ method: "POST", path: "/api/chat",
          body: JSON.stringify({ missionId: MISSION, conversationId: id, message: "private-" + id }) });
        expect(response.status).toBe(200);
      }
      const path = "/api/missions/" + MISSION + "/brief";
      const before = (await call({ path })).body;
      world.store.close();
      openWorld(undefined, dbPath);
      expect((await call({ path })).body).toEqual(before);
      const usage = world.store.listUsage(MISSION);
      for (const id of ["left", "right"]) {
        const state = { activeConversationMissionId: MISSION, activeConversationId: id, systemEvents: [] as {detail: string}[] };
        await showMissionBrief(state, "/mission", async (path: string) => (await call({ path })).body);
        const detail = state.systemEvents[0]!.detail;
        expect(detail).toContain(H1);
        expect(detail).toContain("ev_support");
        expect(detail).toContain("First observation.");
        expect(detail).not.toContain("private-");
        expect(world.store.listConversationMessages(MISSION, id)).toHaveLength(2);
      }
      expect(world.store.listUsage(MISSION)).toEqual(usage);
    } finally {
      world.store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("requires a session, stays in one mission and carries neither raw artifacts nor transcripts", async () => {
    openWorld();
    try {
      seedMission(MISSION);
      seedMission(OTHER);
      const path = `/api/missions/${MISSION}/brief`;
      expect((await call({ path, headers: { [SESSION_HEADER]: "wrong" } })).status).toBe(403);
      expect((await call({ path: "/api/missions/absent/brief" })).status).toBe(404);
      await record({ type: "hypothesis", statement: H2 }, [], { missionId: OTHER });
      world.store.createConversation({ missionId: MISSION, conversationId: "private", title: "hidden-title", createdAt: new Date(BASE).toISOString() });
      const { body, status } = await call({ path });
      expect(status).toBe(200);
      expect(body.brief.missionId).toBe(MISSION);
      expect(body.brief.objective).toBe("Record knowledge");
      expect(body.brief.assessments).toEqual([]);
      expect(body.brief.evidenceCount).toBe(3);
      expect(body.brief.observations).toHaveLength(2);
      expect(body.brief.observations[0].basis).toBe("observed");
      expect(stringValues(body)).not.toContain(H2);
      expect(JSON.stringify(body)).not.toContain("hidden-title");
      for (const raw of Object.values(EVIDENCE)) expect(stringValues(body)).not.toContain(raw);
      expect((await call({ path })).body).toEqual(body);
      expect(world.store.listUsage(MISSION)).toHaveLength(0);
    } finally { world.store.close(); }
  });

  test("tracks reversals, deduplicates common citations and flags explicit supersession", async () => {
    openWorld();
    try {
      seedMission(MISSION);
      const path = `/api/missions/${MISSION}/brief`;
      const h1 = (await record({ type: "hypothesis", statement: H1 })).body.cognition.hypothesisIds[0];
      const read = async () => (await call({ path })).body.brief.assessments.find(
        (item: { hypothesisId: string }) => item.hypothesisId === h1);
      expect((await read()).state).toBe("unknown");
      const action = { type: "assessment", hypothesisId: h1, lifecycle: "under-assessment", certainty: "heuristic" };
      expect((await record({ ...action, supportingObservationIds: ["obs_support"], supportingEvidenceIds: ["ev_support"],
        rationale: "First report." }, ["ev_support"])).status).toBe(201);
      const first = await read();
      expect(first.state).toBe("supported");
      expect(first.supportingEvidenceIds).toEqual(["ev_support"]);
      expect((await record({ ...action, contradictingObservationIds: ["obs_contradict"],
        rationale: "Revision after review." })).status).toBe(201);
      const second = await read();
      expect(second.state).toBe("contradicted");
      expect(second.supportingEvidenceIds).toEqual([]);
      expect(second.reviewReasons).toContain("reversal");
      expect(second.history[0].revisionId).toBe(first.revisionId);
      expect(second.history[1].rationale).toBe("Revision after review.");
      const h2 = (await record({ type: "hypothesis", statement: H2 })).body.cognition.hypothesisIds[0];
      await record({ type: "relationship", fromHypothesisId: h2, toHypothesisId: h1,
        relation: "supersedes", rationale: "New proposition." });
      expect((await read()).supersededBy).toEqual([h2]);
      expect((await read()).reviewReasons).toContain("superseded");
      expect((await read()).state).toBe("contradicted");
    } finally { world.store.close(); }
  });
});

describe("mission continuity through the authenticated workstation", () => {
  const path = "/api/missions/" + MISSION;
  const read = async (query = {}) => (await call({ path: path + "/brief", query })).body.brief;
  const review = (input: unknown) => call({ method: "POST", path: path + "/decisions", body: JSON.stringify(input) });
  const chat = (handoff: unknown) => call({ method: "POST", path: "/api/chat",
    body: JSON.stringify({ missionId: MISSION, message: "Review this case.", handoff }) });
  async function setup() {
    openWorld();
    seedMission(MISSION);
    const id = (await record({ type: "hypothesis", statement: H1 })).body.cognition.hypothesisIds[0];
    const assessment = { type: "assessment", hypothesisId: id, lifecycle: "under-assessment", certainty: "heuristic" };
    await record({ ...assessment, supportingObservationIds: ["obs_support"], rationale: "Original assessment" });
    return assessment;
  }
  test("page cursors bind the mission snapshot, with explicit counts and no unbounded history", async () => {
    const assessment = await setup();
    try {
      const first = await read({ limit: "1" });
      expect(first.page.totals.observations).toBe(2);
      expect(first.observations).toHaveLength(1);
      expect(first.checkpoints.length).toBeLessThanOrEqual(1);
      const query = { limit: "1", offset: "1", snapshot: first.snapshotId };
      const next = await read(query);
      expect(next.observations[0].observationId).not.toBe(first.observations[0].observationId);
      await record({ ...assessment, contradictingObservationIds: ["obs_contradict"], rationale: "Revised" });
      expect((await call({ path: path + "/brief", query })).status).toBe(409);
      for (const limit of ["0", "9999", "-1", "1.5"]) {
        expect((await call({ path: path + "/brief", query: { limit } })).status).toBe(400);
      }
    } finally { world.store.close(); }
  });

  test("a failed decision audit rolls back the ledger append", async () => {
    const dir = mkdtempSync(resolve(tmpdir(), "mission-atomic-"));
    const dbPath = resolve(dir, "shared.sqlite");
    openWorld(undefined, dbPath);
    const store = new MonolithStore({ dbPath, faultInjector: point => {
      if (point === "write-audit") throw new Error("audit fault");
    } });
    try {
      seedMission(MISSION);
      const hypothesisId = (await record({ type: "hypothesis", statement: H1 })).body.cognition.hypothesisIds[0];
      await record({ type: "assessment", hypothesisId, lifecycle: "under-assessment", certainty: "hypothesis",
        rationale: "Original assessment" });
      const before = await read();
      const reviewer = new OdysseyHarness({ store, registry: createDefaultDomainRegistry(), supervisor: world.supervisor });
      expect(() => reviewer.recordMissionDecision(MISSION, {
        snapshotId: before.snapshotId, revisionId: before.assessments[0].revisionId,
        operatorId: "reviewer", disposition: "reject", reason: "Insufficient evidence",
      })).toThrow();
      expect((await read()).decisions).toEqual([]);
      expect((await read()).snapshotId).toBe(before.snapshotId);
    } finally {
      world.store.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a large mission pages all records, caps the handoff and reports every omission", async () => {
    await setup();
    try {
      for (let i = 1; i < 53; i++) expect((await record({ type: "hypothesis", statement: "Statement " + i })).status).toBe(201);
      const first = await read();
      expect(first.preview.selected).toHaveLength(8);
      expect(first.preview.omittedCount).toBe(45);
      expect(first.assessments).toHaveLength(25);
      const ids = new Set<string>();
      let omitted = 0;
      let page = first;
      for (;;) {
        for (const a of page.assessments) ids.add(a.hypothesisId);
        omitted += page.preview.omitted.length;
        if (page.page.next === null) break;
        page = await read({ snapshot: first.snapshotId, offset: String(page.page.next) });
      }
      expect(ids.size).toBe(53);
      expect(omitted).toBe(45);
    } finally { world.store.close(); }
  });

  test("handoff is explicit, scope-bound, stale-safe and excludes outcome labels and reviewer text", async () => {
    const assessment = await setup();
    try {
      const before = await read();
      expect(before.preview.selected).toHaveLength(1);
      expect(before.preview.text).toContain("supported");
      expect(before.preview.text).not.toContain("Original assessment");
      expect(before.preview.text).not.toContain("obs_support");
      const handoff = { digest: before.preview.digest, approved: true };
      expect((await chat({ ...handoff, approved: false })).status).toBe(400);
      expect((await chat(handoff)).status).toBe(200);
      const layers = world.store.listUsage(MISSION).find(r => r.conversationLayers)?.conversationLayers;
      expect(layers?.mission).toBeGreaterThan(0);
      expect(layers?.links?.selected).toEqual(before.preview.selected);
      expect(layers?.links?.omitted).toEqual(before.preview.omitted);
      expect(layers?.missionSnapshot).toBeTruthy();
      const desk = await call({ path: "/api/missions/" + MISSION + "/workstation" });
      expect(desk.body.workspace.chatContexts[0].links).toEqual(layers?.links);
      expect(desk.body.workspace.chatContexts[0].mission).toBe(layers?.mission);
      expect(JSON.stringify(desk.body.workspace)).not.toContain("Review this case.");
      await record({ ...assessment, contradictingObservationIds: ["obs_contradict"], rationale: "Changed" });
      expect((await chat(handoff)).status).toBe(409);
      expect((await read()).preview.text).toContain("reversal");
    } finally { world.store.close(); }
  });

  test("decisions are revision-bound, append-only and preserve the original when a correction is scored", async () => {
    const assessment = await setup();
    try {
      const before = await read();
      const input = { revisionId: before.assessments[0].revisionId, snapshotId: before.snapshotId,
        operatorId: "reader", reason: "Check source", disposition: "reject" };
      expect((await review({ ...input, disposition: "automatic" })).status).toBe(400);
      expect((await review(input)).status).toBe(201);
      expect((await review(input)).status).toBe(409);
      const rejected = await read();
      expect(rejected.preview.selected).toHaveLength(0);
      expect(rejected.preview.omitted[0].reason).toBe("reject");
      await record({ ...assessment, contradictingObservationIds: ["obs_contradict"], rationale: "Revised" });
      const target = await record({ type: "target", eventDefinition: EVENT, hypothesisId: assessment.hypothesisId,
        evaluationPopulation: "Single component", verificationCriteria: "Reviewed attestation", temporalConditions: "After review" });
      const targetId = target.body.cognition.ledgerRecordIds[0];
      const current = await read();
      expect((await review({ ...input, snapshotId: current.snapshotId })).status).toBe(409);
      const approved = { ...input, snapshotId: current.snapshotId, revisionId: current.assessments[0].revisionId,
        disposition: "approve", targetId, maxAgeDays: 30 };
      expect((await review({ ...approved, targetId: "other" })).status).toBe(400);
      expect((await review(approved)).status).toBe(201);
      expect((await read()).metrics.scored).toBe(0);
      const outcome = { type: "outcome", targetId, outcomeStatus: "verified-negative", verificationSource: "operator-verified-artifact",
        verificationMethod: "Recorded independent attestation", evidenceIds: ["ev_outcome"] };
      const saved = await record(outcome, ["ev_outcome"]);
      expect(saved.status).toBe(201);
      const after = await read();
      expect(after.decisions).toHaveLength(2);
      expect(after.metrics.net).toBe(1);
      expect(after.metrics.operatorDeclared).toBe(1);
      const measured=async()=> (await call({path:"/api/cognition/learning",query:{mission:MISSION}})).body.report.corrections;
      expect((await measured()).helpful).toBe(1);
      expect(after.preview.text).not.toContain("verified-negative");
      const acquisition = world.store.getMissionBriefSource(MISSION)!.acquisitions.find(e => e.evidenceId === "ev_outcome")!;
      const { runId, contentHash, evidenceId } = acquisition;
      const changeCase = async (action: string, actor: string, extra: object) => call({ method: "POST", path: path + "/cases",
        body: JSON.stringify({ action, actor, caseId:"outcome", reason:"Checked", snapshotId:(await read()).snapshotId, ...extra }) });
      const data = { track:"incident", evidence:[{ runId,contentHash,evidenceId }], owner:"recipient", scope:"Local",
        uncertainty:"Unknown", limitations:"Local sample", fields:{incident:"logged",disposition:"Unresolved",shift:"morning"} };
      expect((await changeCase("open","author",{data})).status).toBe(201);
      expect((await changeCase("approve","reviewer",{reviewed:true,disposition:"retain"})).status).toBe(201);
      expect((await changeCase("handoff","recipient",{})).status).toBe(201);
      const cases = async () => (await call({ path: path + "/cases" })).body.desk.cases;
      expect((await cases())[0].status).toBe("closed");
      const correction = await record({ ...outcome, outcomeStatus: "verified-positive",
        correction: { previousOutcomeId: saved.body.cognition.ledgerRecordIds[0], reason: "Reverified" } }, ["ev_outcome"]);
      expect(correction.status).toBe(201);
      const corrected = await read();
      expect(corrected.metrics.net).toBe(-1);
      expect((await measured()).harmful).toBe(1);
      expect(corrected.preview.selected).toEqual([]);
      expect(corrected.preview.text).not.toContain("verified-positive");
      const desk = await call({ path: "/api/missions/" + MISSION + "/workstation" });
      expect(desk.body.workspace.metrics.net).toBe(-1);
      expect(desk.body.workspace.corrections[0].correction.reason).toBe("Reverified");
      expect((await cases())[0].status).toBe("reopened");
      expect(desk.body.workspace.decisions).toHaveLength(2);
      expect(corrected.metrics.harmful).toBe(1);
      expect(corrected.decisions[0].reason).toBe("Check source");
      expect(corrected.assessments[0].state).toBe("contradicted");
      expect((await review({ ...approved, targetId: null, disposition: "reopen", snapshotId: corrected.snapshotId })).status).toBe(201);
      expect((await read()).metrics.net).toBe(-1);
    } finally { world.store.close(); }
  });
});

test("an older store migrates twice and a restored snapshot retains decisions and their audits", async () => {
  const dir = mkdtempSync(resolve(tmpdir(), "mission-migrate-"));
  const dbPath = resolve(dir, "store.sqlite");
  const restored = resolve(dir, "restore.sqlite");
  openWorld(undefined, dbPath);
  try {
    seedMission(MISSION);
    const id = (await record({ type: "hypothesis", statement: H1 })).body.cognition.hypothesisIds[0];
    await record({ type: "assessment", hypothesisId: id, lifecycle: "under-assessment", certainty: "heuristic",
      supportingObservationIds: ["obs_support"], rationale: "Original assessment" });
    world.store.close();
    const old = new Database(dbPath);
    old.exec("DROP TABLE mission_decisions");
    old.close();
    openWorld(undefined, dbPath);
    const brief = (await call({ path: "/api/missions/" + MISSION + "/brief" })).body.brief;
    expect(brief.assessments[0].statement).toBe(H1);
    const decision = await call({ path: "/api/missions/" + MISSION + "/decisions", method: "POST",
      body: JSON.stringify({ snapshotId: brief.snapshotId, revisionId: brief.assessments[0].revisionId,
        operatorId: "reviewer", disposition: "approve", reason: "Read original" }) });
    expect(decision.status).toBe(201);
    const expected = world.store.getMissionBriefSource(MISSION);
    world.store.close();
    const backup = new Database(dbPath);
    backup.query("VACUUM INTO ?").run(restored);
    backup.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      openWorld(undefined, restored);
      expect(world.store.getMissionBriefSource(MISSION)).toEqual(expected);
      expect(listAudits(MISSION).some(a => a.metadata.decisionId === decision.body.decision.decisionId)).toBe(true);
      world.store.close();
    }
  } finally {
    world.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Learning review keeps an immutable baseline, rejects stale approval and rolls back an accepted comparison", async()=>{
  openWorld();seedMission(MISSION);
  const read=async()=> (await call({path:"/api/cognition/learning",query:{mission:MISSION}})).body.report;
  const decide=(version:string,action:string)=>call({method:"POST",path:"/api/cognition/learning",body:JSON.stringify({
    missionId:MISSION,action,version,reviewer:"Analyst",reason:"Checked held-out metrics",confirm:true
  })});
  try{
    for(let i=0;i<40;i++){
      const target=await record({type:"target",eventDefinition:"Synthetic record "+i,evaluationPopulation:"One report",verificationCriteria:"Verified",temporalConditions:"After filing"});
      const targetId=target.body.cognition.ledgerRecordIds[0];
      const prediction=await record({type:"prediction",targetId,probability:i%2?.8:.2,probabilityBasis:"Judgment.",temporalMode:"prospective",temporalBasis:"Before verification."});
      expect(prediction.status).toBe(201);
      const outcome=await record({type:"outcome",targetId,outcomeStatus:i%2?"verified-positive":"verified-negative",verificationSource:"operator-verified-artifact",verificationMethod:"Checked",evidenceIds:["ev_outcome"]},["ev_outcome"]);
      expect(outcome.status).toBe(201);
    }
    const a=await read();
    expect(a.study.candidate.verdict).toBe("improved");
    const sheets=a.packets.filter((p:{topic:string})=>p.topic==="review").map((p:{text:string})=>JSON.parse(p.text));
    expect(sheets.length).toBe(2);
    expect(sheets[1].offset).toBe(20);
    expect(sheets[1].rows.at(-1)[3]).toBe(a.study.candidate.adjusted.at(-1));
    expect(JSON.stringify(sheets)).not.toContain("Synthetic record");
    expect((await decide(a.version,"approve")).status).toBe(200);
    expect((await decide(a.version,"approve")).status).toBe(409);
    const b=await read();
    expect(b.active).toBe(true);
    expect(b.study.raw).toEqual(a.study.raw);
    expect(b.display.brier<a.study.raw.brier).toBe(true);
    expect((await decide(b.version,"rollback")).status).toBe(200);
    const c=await read();
    expect(c.active).toBe(false);
    expect(c.display).toEqual(a.study.raw);
    expect(c.history.length).toBe(2);
    expect((await decide(c.version,"reject")).status).toBe(200);
    const rejected=await read();
    expect(rejected.history.at(-1).action).toBe("reject");
    expect(rejected.active).toBe(false);
    expect((await decide(rejected.version,"approve")).status).toBe(200);
    const prior=(await read()).study.rows.at(-1);
    expect((await record({type:"outcome",targetId:prior.target,outcomeStatus:"disputed",verificationSource:"operator-verified-artifact",verificationMethod:"Rechecked",evidenceIds:["ev_outcome"],correction:{previousOutcomeId:prior.outcome,reason:"Withdrawn"}},["ev_outcome"])).status).toBe(201);
    const updated=await read();
    expect(updated.active).toBe(false);
    expect(updated.stale).toBe(true);
    expect(updated.study.raw.n).toBe(39);
  }finally{world.store.close();}
});

test("Learning excludes backdated observations after correction and binds explanations to the requested mission", async()=>{
  openWorld();seedMission(MISSION);seedMission(OTHER);
  try{
    const target=await record({type:"target",eventDefinition:EVENT,evaluationPopulation:"One report",verificationCriteria:"Verified",temporalConditions:"After filing"});
    const targetId=target.body.cognition.ledgerRecordIds[0];
    const prediction=await record({type:"prediction",targetId,probability:.9,probabilityBasis:"Judgment.",temporalMode:"prospective",temporalBasis:"Before verification."});
    expect(prediction.status).toBe(201);
    const outcome={type:"outcome",targetId,outcomeStatus:"verified-negative",verificationSource:"operator-verified-artifact",verificationMethod:"Checked",evidenceIds:["ev_outcome"]};
    const first=await record({...outcome,observedAt:new Date(BASE-10_000).toISOString()},["ev_outcome"]);
    expect(first.status).toBe(201);
    expect((await record({...outcome,outcomeStatus:"verified-positive",correction:{previousOutcomeId:first.body.cognition.ledgerRecordIds[0],reason:"Corrected classification"}},["ev_outcome"])).status).toBe(201);
    world.store.recordUtility(MISSION,"PRIVATE_USER","PRIVATE_TOOL","PRIVATE_RESULT","test");
    const {report}= (await call({path:"/api/cognition/learning",query:{mission:MISSION}})).body;
    expect(report.study.raw.n).toBe(0);
    expect(report.excluded[0].reasons).toContain("outcome-known-or-undated");
    expect(JSON.stringify(report.packets)).not.toContain("PRIVATE_");
    const pin=report.packets[0].pin;
    const ask=(changes:Record<string,unknown>)=>call({method:"POST",path:"/api/chat/learning",body:JSON.stringify({missionId:MISSION,confirm:true,pin,...changes})});
    expect((await ask({confirm:false})).status).toBe(403);
    expect((await ask({message:"replace worksheet"})).status).toBe(400);
    expect((await ask({missionId:OTHER})).status).toBe(409);
    expect((await ask({})).status).toBe(200);
    expect((await ask({})).status).toBe(409);
  }finally{world.store.close();}
});
