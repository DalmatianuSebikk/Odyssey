import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  deriveStableId,
  hashCanonicalValue,
  sha256Digest,
  type AssessmentResultRecord,
  type AuditRecord,
  type AuthorizedTransition,
  type DraftClaim,
  type EvidenceRecord,
  type MissionRecord,
  type PinnedRunSettings,
  type RunRecord,
  type RunState,
} from "../../src/contracts/index.ts";
import {
  MonolithPersistenceError,
  MonolithStore,
  type PersistenceFaultPoint,
} from "../../src/monolith/index.ts";

const NOW = "2026-12-12T00:00:00.000Z";

function makeMission(missionId: string): MissionRecord {
  return {
    missionId,
    title: `Mission ${missionId}`,
    objective: "Synthetic test objective",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makePinned(): PinnedRunSettings {
  const limits = { softBudget: 1000, hardLimit: 2000, modelContextCapacity: 4000 };
  const allowedCapabilities = ["fixture.read"];
  return {
    domainId: "test-domain",
    domainRevision: "0.1",
    dcsVersion: "0.1",
    questionId: "test-question",
    limits,
    allowedCapabilities,
    effectiveSettingsHash: hashCanonicalValue({ limits, allowedCapabilities }),
  };
}

function makeRun(
  missionId: string,
  runId: string,
  parentRunId: string | null = null,
): RunRecord {
  return {
    runId,
    missionId,
    parentRunId,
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

function makeEvidence(
  missionId: string,
  runId: string,
  sourceId: string,
  rawContent: string,
): EvidenceRecord {
  const contentHash = sha256Digest(rawContent);
  return {
    evidenceId: deriveStableId("ev", [missionId, sourceId, contentHash]),
    missionId,
    runId,
    artifactKind: "inventory",
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash,
    byteLength: new TextEncoder().encode(rawContent).length,
    rawContent,
    provenance: {
      sourceId,
      sourcePath: `/fixtures/${sourceId}`,
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: NOW,
      derivationLinks: [],
      relationships: [],
    },
  };
}

function makeTransition(
  missionId: string,
  runId: string,
  fromState: RunState,
  toState: RunState,
  seq = 1,
): AuthorizedTransition {
  const audit: AuditRecord = {
    auditId: deriveStableId("aud", [missionId, runId, fromState, toState, String(seq)]),
    missionId,
    runId,
    category: "transition",
    action: `run.transition:${fromState}->${toState}`,
    decision: "allow",
    reasonCode: "authorized-transition",
    reason: `Transition ${fromState} -> ${toState}`,
    decidedAt: NOW,
    metadata: { fromState, toState },
  };
  return {
    missionId,
    runId,
    fromState,
    toState,
    authorized: true,
    reasonCode: "authorized-transition",
    reason: `Transition ${fromState} -> ${toState}`,
    decidedAt: NOW,
    audit,
  };
}

function makeDraft(missionId: string, runId: string, ev: EvidenceRecord): DraftClaim {
  return {
    claimId: deriveStableId("clm", [missionId, runId, ev.evidenceId]),
    missionId,
    runId,
    domainId: "test-domain",
    domainRevision: "0.1",
    dcsVersion: "0.1",
    questionId: "test-question",
    statement: "Synthetic conditional claim",
    domainLabel: "matched",
    basis: "inferred",
    certainty: "evidence-backed",
    severity: "unknown",
    exploitability: "unknown",
    synthetic: true,
    supportingCitations: [
      {
        evidenceId: ev.evidenceId,
        contentHash: ev.contentHash,
        locator: "",
        role: ev.artifactKind,
      },
    ],
    contradictoryCitations: [],
    missingPrerequisites: [],
    environmentalConditions: [],
    limitations: [],
    attribution: {
      actorKind: "mock-model",
      actorId: "mock-hal",
      modelIdentity: "mock-v0",
      syntheticMock: true,
    },
  };
}

describe("MONOLITH SQLite persistence", () => {
  test("creates missions and runs, ingests deduplicated evidence, and commits atomic results", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      store.createMission(makeMission("m-1"));
      expect(store.getMission("m-1")?.title).toBe("Mission m-1");
      expect(() => store.createMission(makeMission("m-1"))).toThrow(MonolithPersistenceError);

      store.createRun(makeRun("m-1", "run-1"));
      store.commitAuthorizedTransition({
        transition: makeTransition("m-1", "run-1", "pending", "running", 1),
      });

      const ev = makeEvidence("m-1", "run-1", "inv.json", '{"v":"1.0.0"}');
      const firstIngest = store.ingestEvidence("m-1", "run-1", ev);
      const secondIngest = store.ingestEvidence("m-1", "run-1", ev);
      expect(firstIngest.inserted).toBe(true);
      expect(secondIngest.inserted).toBe(false);
      expect(store.listEvidence("m-1", "run-1")).toHaveLength(1);

      const draft = makeDraft("m-1", "run-1", ev);
      const acceptedResult: AssessmentResultRecord = {
        resultId: "res-1",
        missionId: "m-1",
        runId: "run-1",
        claimId: draft.claimId,
        status: "accepted",
        adapterId: "mock-hal",
        modelIdentity: "mock-v0",
        syntheticMock: true,
        draft,
        rawOutput: draft,
        structuralIssues: [],
        domainSupport: null,
        recordedAt: NOW,
      };

      const committed = store.commitAuthorizedTransition({
        transition: makeTransition("m-1", "run-1", "running", "completed", 2),
        result: acceptedResult,
        checkpoint: {
          checkpointId: "chk-1",
          stage: "completed",
          committedEvidenceIds: [ev.evidenceId],
          plannedArtifacts: [],
          resumable: false,
          createdAt: NOW,
          note: "Done",
        },
      });
      expect(committed.run.state).toBe("completed");
      expect(committed.run.completedAt).toBe(NOW);
      expect(committed.checkpoint?.sequence).toBe(1);

      const view = store.getRunInspectionView("m-1", "run-1");
      expect(view).not.toBeNull();
      expect(view!.acceptedResults).toHaveLength(1);
      expect(view!.rejectedResults).toHaveLength(0);
      expect(view!.audit).toHaveLength(2);

      // Terminal run cannot reopen
      expect(() =>
        store.commitAuthorizedTransition({
          transition: makeTransition("m-1", "run-1", "completed", "running", 3),
        }),
      ).toThrow(/terminal/i);

      // Linked reassessment run succeeds for terminal parent
      store.createRun(makeRun("m-1", "run-2", "run-1"));
      expect(store.getRun("m-1", "run-2")?.parentRunId).toBe("run-1");
    } finally {
      store.close();
    }
  });

  test("enforces strict mission isolation without leaking foreign records", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      store.createMission(makeMission("mission-a"));
      store.createMission(makeMission("mission-b"));
      store.createRun(makeRun("mission-a", "run-a"));
      store.createRun(makeRun("mission-b", "run-b"));

      store.commitAuthorizedTransition({
        transition: makeTransition("mission-a", "run-a", "pending", "running", 1),
      });
      store.commitAuthorizedTransition({
        transition: makeTransition("mission-b", "run-b", "pending", "running", 1),
      });

      const evA = makeEvidence("mission-a", "run-a", "secret.json", '{"secret":"alpha"}');
      store.ingestEvidence("mission-a", "run-a", evA);

      // Mission B cannot see Mission A's evidence, run, or inspection view
      expect(store.getEvidence("mission-b", evA.evidenceId)).toBeNull();
      expect(store.listEvidence("mission-b")).toHaveLength(0);
      expect(store.getRun("mission-b", "run-a")).toBeNull();
      expect(store.getRunInspectionView("mission-b", "run-a")).toBeNull();

      // Mission B cannot commit an accepted result citing Mission A's evidence ID
      const badDraft = makeDraft("mission-b", "run-b", evA);
      const foreignResult: AssessmentResultRecord = {
        resultId: "res-foreign",
        missionId: "mission-b",
        runId: "run-b",
        claimId: badDraft.claimId,
        status: "accepted",
        adapterId: "mock-hal",
        modelIdentity: "mock-v0",
        syntheticMock: true,
        draft: badDraft,
        rawOutput: badDraft,
        structuralIssues: [],
        domainSupport: null,
        recordedAt: NOW,
      };

      expect(() =>
        store.commitAuthorizedTransition({
          transition: makeTransition("mission-b", "run-b", "running", "completed", 2),
          result: foreignResult,
        }),
      ).toThrow(/is not linked to run "run-b" in mission "mission-b"/);
      // Run B remained running; no accepted result committed
      expect(store.getRun("mission-b", "run-b")?.state).toBe("running");
      expect(store.listAcceptedResults("mission-b", "run-b")).toHaveLength(0);

      // Mission B cannot link a reassessment to Mission A's run
      expect(() => store.createRun(makeRun("mission-b", "run-b2", "run-a"))).toThrow(
        /was not found in mission "mission-b"/,
      );
    } finally {
      store.close();
    }
  });

  test("rolls back full transaction atomically on injected persistence failures (Case 14)", () => {
    const faultPoints: PersistenceFaultPoint[] = [
      "commit-result",
      "write-checkpoint",
      "transition-run",
      "write-audit",
    ];

    for (const targetFault of faultPoints) {
      let armed = false;
      const store = new MonolithStore({
        dbPath: ":memory:",
        faultInjector: (point) => {
          if (armed && point === targetFault) {
            throw new Error(`Injected disk failure at ${point}`);
          }
        },
      });
      try {
        store.createMission(makeMission("m-fault"));
        store.createRun(makeRun("m-fault", "run-f"));
        store.commitAuthorizedTransition({
          transition: makeTransition("m-fault", "run-f", "pending", "running", 1),
        });
        const ev = makeEvidence("m-fault", "run-f", "inv.json", '{"v":"1.0.0"}');
        store.ingestEvidence("m-fault", "run-f", ev);
        store.commitCheckpoint("m-fault", "run-f", {
          checkpointId: "chk-ingested",
          stage: "ingested",
          committedEvidenceIds: [ev.evidenceId],
          plannedArtifacts: [],
          resumable: true,
          createdAt: NOW,
          note: "Pre-fault checkpoint",
        });

        armed = true;
        const draft = makeDraft("m-fault", "run-f", ev);
        expect(() =>
          store.commitAuthorizedTransition({
            transition: makeTransition("m-fault", "run-f", "running", "completed", 2),
            result: {
              resultId: "res-f",
              missionId: "m-fault",
              runId: "run-f",
              claimId: draft.claimId,
              status: "accepted",
              adapterId: "mock-hal",
              modelIdentity: "mock-v0",
              syntheticMock: true,
              draft,
              rawOutput: draft,
              structuralIssues: [],
              domainSupport: null,
              recordedAt: NOW,
            },
            checkpoint: {
              checkpointId: "chk-complete",
              stage: "completed",
              committedEvidenceIds: [ev.evidenceId],
              plannedArtifacts: [],
              resumable: false,
              createdAt: NOW,
              note: "Should rollback",
            },
          }),
        ).toThrow(MonolithPersistenceError);

        // Entire transaction rolled back: run is still running, no accepted result, only pre-fault checkpoint survived
        expect(store.getRun("m-fault", "run-f")?.state).toBe("running");
        expect(store.listAcceptedResults("m-fault", "run-f")).toHaveLength(0);
        expect(store.listCheckpoints("m-fault", "run-f")).toHaveLength(1);
        expect(store.getLatestCheckpoint("m-fault", "run-f")?.checkpointId).toBe("chk-ingested");
        expect(store.listAudit("m-fault", "run-f")).toHaveLength(1);
      } finally {
        store.close();
      }
    }

    // Also test rollback during evidence ingest
    const ingestFailStore = new MonolithStore({
      dbPath: ":memory:",
      faultInjector: (point) => {
        if (point === "ingest-evidence") {
          throw new Error("Simulated write failure during ingest");
        }
      },
    });
    try {
      ingestFailStore.createMission(makeMission("m-ing"));
      ingestFailStore.createRun(makeRun("m-ing", "run-ing"));
      const ev = makeEvidence("m-ing", "run-ing", "inv.json", '{"v":"1.0.0"}');
      expect(() => ingestFailStore.ingestEvidence("m-ing", "run-ing", ev)).toThrow(
        MonolithPersistenceError,
      );
      expect(ingestFailStore.listEvidence("m-ing", "run-ing")).toHaveLength(0);
    } finally {
      ingestFailStore.close();
    }
  });

  test("keeps rejected results separate from accepted results and preserves committed completion on late cancel", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      store.createMission(makeMission("m-sep"));
      store.createRun(makeRun("m-sep", "run-rej"));
      store.commitAuthorizedTransition({
        transition: makeTransition("m-sep", "run-rej", "pending", "running", 1),
      });
      store.commitAuthorizedTransition({
        transition: makeTransition("m-sep", "run-rej", "running", "failed", 2),
        result: {
          resultId: "res-rejected",
          missionId: "m-sep",
          runId: "run-rej",
          claimId: null,
          status: "rejected",
          adapterId: "mock-hal",
          modelIdentity: "mock-v0",
          syntheticMock: true,
          draft: null,
          rawOutput: { garbage: true },
          structuralIssues: [{ code: "invalid-envelope", message: "Missing required fields" }],
          domainSupport: null,
          recordedAt: NOW,
        },
      });
      expect(store.listAcceptedResults("m-sep", "run-rej")).toHaveLength(0);
      expect(store.listRejectedResults("m-sep", "run-rej")).toHaveLength(1);

      // Late cancellation after terminal completion does not overwrite state
      store.createRun(makeRun("m-sep", "run-done"));
      store.commitAuthorizedTransition({
        transition: makeTransition("m-sep", "run-done", "pending", "running", 3),
      });
      store.commitAuthorizedTransition({
        transition: makeTransition("m-sep", "run-done", "running", "completed", 4),
      });
      const lateCancel = store.requestRunCancellation("m-sep", "run-done", "Too late", NOW);
      expect(lateCancel.recorded).toBe(false);
      expect(lateCancel.run.state).toBe("completed");
    } finally {
      store.close();
    }
  });

  test("persists state durably across separate SQLite connections (fresh reload)", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-monolith-"));
    const dbPath = join(dir, "odyssey.sqlite");
    try {
      const store1 = new MonolithStore({ dbPath });
      store1.createMission(makeMission("m-disk"));
      store1.createRun(makeRun("m-disk", "run-disk"));
      store1.commitAuthorizedTransition({
        transition: makeTransition("m-disk", "run-disk", "pending", "running", 1),
      });
      const ev = makeEvidence("m-disk", "run-disk", "inv.json", '{"k":1}');
      store1.ingestEvidence("m-disk", "run-disk", ev);
      store1.commitAuthorizedTransition({
        transition: makeTransition("m-disk", "run-disk", "running", "suspended", 2),
        checkpoint: {
          checkpointId: "chk-susp",
          stage: "context-blocked",
          committedEvidenceIds: [ev.evidenceId],
          plannedArtifacts: [
            {
              sourceId: "inv.json",
              artifactKind: "inventory",
              mediaType: "application/json",
              sourcePath: "/fixtures/inv.json",
            },
          ],
          resumable: true,
          createdAt: NOW,
          note: "Hard limit reached",
        },
      });
      store1.close();

      // Reopen fresh instance
      const store2 = new MonolithStore({ dbPath });
      try {
        const view = store2.getRunInspectionView("m-disk", "run-disk");
        expect(view).not.toBeNull();
        expect(view!.run.state).toBe("suspended");
        expect(view!.evidence).toHaveLength(1);
        expect(view!.evidence[0]!.contentHash).toBe(ev.contentHash);
        expect(view!.latestCheckpoint?.resumable).toBe(true);
        expect(view!.latestCheckpoint?.stage).toBe("context-blocked");
      } finally {
        store2.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("links deduplicated evidence across multiple runs in the same mission without cross-run leakage", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      store.createMission(makeMission("m-multi"));
      store.createRun(makeRun("m-multi", "run-1"));
      store.createRun(makeRun("m-multi", "run-2"));
      store.createRun(makeRun("m-multi", "run-3"));
      store.commitAuthorizedTransition({
        transition: makeTransition("m-multi", "run-1", "pending", "running", 1),
      });
      store.commitAuthorizedTransition({
        transition: makeTransition("m-multi", "run-2", "pending", "running", 2),
      });
      store.commitAuthorizedTransition({
        transition: makeTransition("m-multi", "run-3", "pending", "running", 3),
      });

      const ev1 = makeEvidence("m-multi", "run-1", "inv.json", '{"version":"1.0.0"}');
      const first = store.ingestEvidence("m-multi", "run-1", ev1);
      expect(first.inserted).toBe(true);

      // Run 2 ingests identical content: deduplicates evidence row, links it to run-2.
      const ev2Same = makeEvidence("m-multi", "run-2", "inv.json", '{"version":"1.0.0"}');
      expect(ev2Same.evidenceId).toBe(ev1.evidenceId);
      const second = store.ingestEvidence("m-multi", "run-2", ev2Same);
      expect(second.inserted).toBe(false);
      expect(second.record.runId).toBe("run-1");

      // Run 2 also ingests a run-2-only artifact.
      const ev2Only = makeEvidence("m-multi", "run-2", "adv.json", '{"advisory":"A"}');
      const third = store.ingestEvidence("m-multi", "run-2", ev2Only);
      expect(third.inserted).toBe(true);

      // Mission-wide evidence has 2 distinct records (no duplicate rows).
      expect(store.listEvidence("m-multi")).toHaveLength(2);
      // Run-1 sees only ev1; Run-2 sees both ev1 and ev2Only; Run-3 sees none.
      expect(store.listEvidence("m-multi", "run-1").map((e) => e.evidenceId)).toEqual([
        ev1.evidenceId,
      ]);
      expect(store.listEvidence("m-multi", "run-2").map((e) => e.evidenceId).sort()).toEqual(
        [ev1.evidenceId, ev2Only.evidenceId].sort(),
      );
      expect(store.listEvidence("m-multi", "run-3")).toHaveLength(0);

      // Run-3 cannot reference ev1 in a checkpoint because ev1 is not linked to run-3.
      expect(() =>
        store.commitAuthorizedTransition({
          transition: makeTransition("m-multi", "run-3", "running", "suspended", 4),
          checkpoint: {
            checkpointId: "chk-cross-run",
            stage: "ingested",
            committedEvidenceIds: [ev1.evidenceId],
            plannedArtifacts: [],
            resumable: true,
            createdAt: NOW,
            note: "Should fail run-scoped integrity check",
          },
        }),
      ).toThrow(MonolithPersistenceError);
    } finally {
      store.close();
    }
  });
});
