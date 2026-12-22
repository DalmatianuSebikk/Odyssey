/**
 * End to end: a deterministic math result produced by the M3.1B library is validated by
 * the CHANDRA record-set boundary and persisted by MONOLITH without alteration.
 */
import { describe, expect, test } from "bun:test";
import {
  hashCanonicalValue,
  type AuditRecord,
  type AuthorizedTransition,
  type ContextLimits,
  type MissionRecord,
  type PinnedRunSettings,
  type RunRecord,
} from "../../src/contracts/index.ts";
import { evaluateReasoningRecordSet } from "../../src/chandra/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { POPULATION_VARIANCE, computeMathPrimitive } from "../../src/reasoning/index.ts";

const NOW = "2026-12-14T00:00:00.000Z";
const MISSION_ID = "mission_math";
const RUN_ID = "run_math";
const LIMITS: ContextLimits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };

function makeRun(): RunRecord {
  const allowedCapabilities = ["fixture.read", "persistence.local"];
  const pinned: PinnedRunSettings = {
    domainId: "cve-research-applicability",
    domainRevision: "0.2",
    dcsVersion: "0.1",
    questionId: "applicability",
    limits: LIMITS,
    allowedCapabilities,
    effectiveSettingsHash: hashCanonicalValue({ limits: LIMITS, allowedCapabilities }),
  };
  return {
    runId: RUN_ID,
    missionId: MISSION_ID,
    parentRunId: null,
    state: "pending",
    pinned,
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
  };
}

function makeTransition(run: RunRecord, toState: RunRecord["state"]): AuthorizedTransition {
  const audit: AuditRecord = {
    auditId: `aud_${run.runId}_${toState}`,
    missionId: run.missionId,
    runId: run.runId,
    category: "transition",
    action: `transition:${run.state}:${toState}`,
    decision: "allow",
    reasonCode: "authorized-transition",
    reason: "Permitted by the run-state contract.",
    decidedAt: NOW,
    metadata: {},
  };
  return {
    missionId: run.missionId,
    runId: run.runId,
    fromState: run.state,
    toState,
    authorized: true,
    reasonCode: "authorized-transition",
    reason: "ok",
    decidedAt: NOW,
    audit,
  };
}

describe("math results through the reasoning record pipeline", () => {
  test("validate, persist and read back a deterministic measurement unchanged", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const mission: MissionRecord = {
      missionId: MISSION_ID,
      title: "Math mission",
      objective: "Persist a deterministic measurement",
      createdAt: NOW,
      updatedAt: NOW,
    };
    store.createMission(mission);
    const pending = makeRun();
    store.createRun(pending);
    store.commitAuthorizedTransition({ transition: makeTransition(pending, "running") });
    const run: RunRecord = { ...pending, state: "running" };

    const envelope = computeMathPrimitive(POPULATION_VARIANCE, [2, 4, 4, 4, 5, 5, 7, 9], {
      missionId: MISSION_ID,
      runId: RUN_ID,
      domainId: "cve-research-applicability",
      recordedAt: NOW,
    });
    expect(envelope.status).toBe("computed");

    const evaluation = evaluateReasoningRecordSet({
      records: [envelope],
      currentRun: run,
      missionId: MISSION_ID,
      lookupRun: (runId) => (runId === RUN_ID ? run : null),
      knownNodes: store.getReasoningNodeIndex(MISSION_ID),
      modelOriginatedNodeIds: new Set<string>(),
      scopedEvidence: [],
      locatorSyntax: "json-pointer",
    });
    expect(evaluation.issues).toEqual([]);
    expect(evaluation.code).toBe("reasoning-record-set-valid");
    expect(evaluation.records).toEqual([envelope]);

    store.recordReasoningRecords({ missionId: MISSION_ID, runId: RUN_ID, records: evaluation.records });
    expect(store.getReasoningRecord(MISSION_ID, envelope.resultId)).toEqual(envelope);
    expect(store.listReasoningRecords(MISSION_ID, RUN_ID)).toHaveLength(1);
    expect(store.getReasoningNodeIndex(MISSION_ID).map((node) => node.nodeId)).toEqual([envelope.resultId]);

    // Re-deriving the same computation later is idempotent: the first record wins.
    store.recordReasoningRecords({
      missionId: MISSION_ID,
      runId: RUN_ID,
      records: [
        computeMathPrimitive(POPULATION_VARIANCE, [2, 4, 4, 4, 5, 5, 7, 9], {
          missionId: MISSION_ID,
          runId: RUN_ID,
          domainId: "cve-research-applicability",
          recordedAt: "2026-12-15T00:00:00.000Z",
        }),
      ],
    });
    expect(store.getReasoningRecord(MISSION_ID, envelope.resultId)).toEqual(envelope);
    expect(store.listReasoningRecords(MISSION_ID, RUN_ID)).toHaveLength(1);
    store.close();
  });
});
