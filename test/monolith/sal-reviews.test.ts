/**
 * MONOLITH SAL review persistence (M3): one review row per run, mission isolation,
 * and the agreement that is only ever written together with an accepted claim.
 */

import { describe, expect, test } from "bun:test";
import { hashCanonicalValue } from "../../src/contracts/index.ts";
import type {
  AuditRecord,
  AuthorizedTransition,
  ContextLimits,
  MissionRecord,
  PinnedRunSettings,
  RunRecord,
  SalReviewRecord,
} from "../../src/contracts/index.ts";
import { MonolithPersistenceError, MonolithStore } from "../../src/monolith/index.ts";

const NOW = "2026-12-12T00:00:00.000Z";

const LIMITS: ContextLimits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };

function makeMission(missionId: MissionRecord["missionId"]): MissionRecord {
  return { missionId, title: "SAL mission", objective: "Review independently", createdAt: NOW, updatedAt: NOW };
}

function makePinned(): PinnedRunSettings {
  const allowedCapabilities = ["fixture.read", "persistence.local", "sal.review"];
  return {
    domainId: "cve-research-applicability",
    domainRevision: "0.2",
    dcsVersion: "0.1",
    questionId: "applicability",
    limits: LIMITS,
    allowedCapabilities,
    effectiveSettingsHash: hashCanonicalValue({ limits: LIMITS, allowedCapabilities }),
  };
}

function makeRun(missionId: MissionRecord["missionId"], runId: RunRecord["runId"]): RunRecord {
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
  };
}

function makeTransition(
  missionId: MissionRecord["missionId"],
  runId: RunRecord["runId"],
  fromState: RunRecord["state"],
  toState: RunRecord["state"],
): AuthorizedTransition {
  const decidedAt = NOW;
  const audit: AuditRecord = {
    auditId: `aud_${runId}_${toState}`,
    missionId,
    runId,
    category: "transition",
    action: `transition:${fromState}:${toState}`,
    decision: "allow",
    reasonCode: "authorized-transition",
    reason: "Permitted by the run-state contract.",
    decidedAt,
    metadata: {},
  };
  return { missionId, runId, fromState, toState, authorized: true, reasonCode: "authorized-transition", reason: "ok", decidedAt, audit };
}

function makeReview(missionId: SalReviewRecord["missionId"], runId: SalReviewRecord["runId"], extra: Partial<SalReviewRecord> = {}): SalReviewRecord {
  return {
    reviewId: `sal_${runId}`,
    missionId,
    runId,
    status: "reviewed",
    reason: null,
    adapterId: "sal-fake-critic",
    modelIdentity: "fake-critic-v1",
    syntheticMock: true,
    evidenceReviewedIds: ["ev_00000000000000000000000001" as SalReviewRecord["evidenceReviewedIds"][number]],
    contextOmissions: [],
    assessmentStatus: "supported",
    assessment: {
      label: "affected",
      statement: "SAL agrees with the evidence.",
      certainty: "evidence-backed",
      supportingCitations: [],
      contradictoryCitations: [],
      missingRequirements: [],
      limitations: [],
    },
    validationIssues: [],
    notes: [],
    expansionRequestCount: 0,
    agreement: null,
    comparedLabel: null,
    contextUsageId: null,
    reviewUsageId: null,
    recordedAt: NOW,
    ...extra,
  };
}

describe("MONOLITH SAL reviews (M3)", () => {
  test("persists one review per run and an upsert replaces it", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    store.createMission(makeMission("mission-sal-a" as MissionRecord["missionId"]));
    store.createRun(makeRun("mission-sal-a" as MissionRecord["missionId"], "run-sal-1" as RunRecord["runId"]));

    store.recordSalReview("mission-sal-a" as never, makeReview("mission-sal-a" as never, "run-sal-1" as never, { status: "skipped" }));
    expect(store.getSalReview("mission-sal-a" as never, "run-sal-1" as never)?.status).toBe("skipped");

    store.recordSalReview("mission-sal-a" as never, makeReview("mission-sal-a" as never, "run-sal-1" as never));
    const stored = store.getSalReview("mission-sal-a" as never, "run-sal-1" as never);

    expect(stored?.status).toBe("reviewed");
    expect(stored?.assessmentStatus).toBe("supported");
    expect(stored?.modelIdentity).toBe("fake-critic-v1");
    expect(stored?.evidenceReviewedIds).toHaveLength(1);
    expect(store.listSalReviews("mission-sal-a" as never)).toHaveLength(1);
    store.close();
  });

  test("refuses a review whose mission does not match the target mission", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    store.createMission(makeMission("mission-sal-b" as MissionRecord["missionId"]));

    expect(() => store.recordSalReview("mission-sal-b" as never, makeReview("mission-sal-other" as never, "run-x" as never))).toThrow(
      MonolithPersistenceError,
    );
    expect(store.listSalReviews("mission-sal-b" as never)).toHaveLength(0);
    store.close();
  });

  test("keeps reviews isolated per mission", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    store.createMission(makeMission("mission-sal-c1" as MissionRecord["missionId"]));
    store.createMission(makeMission("mission-sal-c2" as MissionRecord["missionId"]));
    // Run ids are globally unique (a run belongs to exactly one mission).
    store.createRun(makeRun("mission-sal-c1" as MissionRecord["missionId"], "run-sal-c1" as RunRecord["runId"]));
    store.createRun(makeRun("mission-sal-c2" as MissionRecord["missionId"], "run-sal-c2" as RunRecord["runId"]));
    expect(() => store.createRun(makeRun("mission-sal-c2" as MissionRecord["missionId"], "run-sal-c1" as RunRecord["runId"]))).toThrow(MonolithPersistenceError);

    store.recordSalReview("mission-sal-c1" as never, makeReview("mission-sal-c1" as never, "run-sal-c1" as never, { modelIdentity: "critic-one" }));

    expect(store.getSalReview("mission-sal-c1" as never, "run-sal-c1" as never)?.modelIdentity).toBe("critic-one");
    // The same run id asked for under another mission resolves to nothing: no cross-mission read.
    expect(store.getSalReview("mission-sal-c2" as never, "run-sal-c1" as never)).toBeNull();
    expect(store.listSalReviews("mission-sal-c2" as never)).toHaveLength(0);
    store.close();
  });

  test("writes the agreement only through an authorized transition, atomically with it", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-sal-d" as MissionRecord["missionId"];
    const runId = "run-sal-d1" as RunRecord["runId"];
    store.createMission(makeMission(missionId));
    store.createRun(makeRun(missionId, runId));
    store.recordSalReview(missionId, makeReview(missionId, runId));

    const committed = store.commitAuthorizedTransition({
      transition: makeTransition(missionId, runId, "pending", "cancelled"),
      salAgreement: { agreement: "differs", comparedLabel: "affected" },
    });

    expect(committed.run.state).toBe("cancelled");
    const stored = store.getSalReview(missionId, runId);
    expect(stored?.agreement).toBe("differs");
    expect(stored?.comparedLabel).toBe("affected");
    expect(stored?.status).toBe("reviewed");
    store.close();
  });

  test("leaves the agreement untouched when a transition carries none, and exposes the review in the inspection view", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const missionId = "mission-sal-e" as MissionRecord["missionId"];
    const runId = "run-sal-e1" as RunRecord["runId"];
    store.createMission(makeMission(missionId));
    store.createRun(makeRun(missionId, runId));
    store.recordSalReview(missionId, makeReview(missionId, runId, { status: "unavailable", assessmentStatus: null, assessment: null }));

    store.commitAuthorizedTransition({ transition: makeTransition(missionId, runId, "pending", "cancelled") });

    expect(store.getSalReview(missionId, runId)?.agreement).toBeNull();
    const view = store.getRunInspectionView(missionId, runId);
    expect(view?.salReview?.status).toBe("unavailable");
    expect(view?.salReview?.reviewId).toBe(`sal_${runId}`);
    store.close();
  });
});
