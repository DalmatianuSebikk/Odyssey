import { expect, test } from "bun:test";
import { MonolithStore } from "../../src/monolith/index.ts";
import { authorizeAssessmentAction } from "../../src/chandra/assessment-policy.ts";
import { NOW, UNTIL, setupEngagement } from "../helpers/engagement.ts";

test("durable lease fences concurrent scheduler and reconciles abandoned reservation without refund", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { engagement, plan, action, supervisor } = setupEngagement(store);
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    store.engagements.approveAction("m", "e", action, "operator", NOW, UNTIL);
    const first = store.engagements.acquireLease("m", "e", "r", plan.digest, "lease-a", NOW, 1000);
    expect(first.generation).toBe(1);
    expect(() => store.engagements.acquireLease("m", "e", "r", plan.digest, "lease-b", NOW, 1000)).toThrow();
    const gate = authorizeAssessmentAction({ supervisor, engagement, plan, action, actor: { role: "hal", id: "hal-a" }, now: NOW });
    expect(() => store.engagements.reserveAction("m", "e", action, gate, 64, NOW)).toThrow();
    store.engagements.reserveAction("m", "e", action, gate, 64, NOW, "lease-a");
    const later = "2026-12-21T10:00:02.000Z";
    const second = store.engagements.acquireLease("m", "e", "r", plan.digest, "lease-b", later, 1000);
    expect(second.generation).toBe(2);
    expect(store.engagements.listActions("m", "e")[0]?.status).toBe("outcome-unknown");
    expect(store.engagements.listActions("m", "e")[0]?.reservedBytes).toBe(64);
    expect(() => store.engagements.releaseLease("m", "r", "lease-a")).toThrow();
    store.engagements.releaseLease("m", "r", "lease-b");
  } finally { store.close(); }
});

test("model steps are durable, count bounded attempts, and a pending concern is operator-resolved", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { plan, action } = setupEngagement(store);
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    store.engagements.acquireLease("m", "e", "r", plan.digest, "lease-a", NOW, 10000);
    const step = store.engagements.beginStep("m", "e", "r", "phase", "lease-a", NOW);
    expect(step.sequence).toBe(1);
    store.engagements.recordStepProposal("m", "r", step.sequence, "lease-a", NOW, {
      intent: "continue", rationale: "Acquire", actorId: "hal-a",
      proposal: { proposalId: action.actionId, missionId: "m", runId: "r", capabilityId: "fixture.fetch",
        rationale: "Acquire", parameters: { ...action.parameters } }, action,
    });
    const concern = store.engagements.requireConcern("m", "e", "r", step.sequence, "lease-a", NOW, "approval", "Action approval required.");
    expect(store.engagements.listConcerns("m", "e")[0]?.state).toBe("open");
    expect(() => store.engagements.resolveConcern("m", "e", concern.concernId, "foreign", NOW)).toThrow();
    store.engagements.releaseLease("m", "r", "lease-a");
    store.engagements.resolveConcern("m", "e", concern.concernId, "operator", NOW);
    expect(store.engagements.listConcerns("m", "e")[0]?.state).toBe("resolved");
    expect(store.engagements.listSteps("m", "r")[0]?.action).toEqual(action);
    expect(store.engagements.listApprovals("m", "e").some(a => a.kind === "action")).toBe(true);
  } finally { store.close(); }
});
