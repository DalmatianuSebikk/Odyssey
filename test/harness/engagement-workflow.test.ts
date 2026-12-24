import { expect, test } from "bun:test";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { HalRuntime } from "../../src/hal/index.ts";
import { OdysseyHarness } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { LAB_CONTENT, NOW, UNTIL, setupEngagement } from "../helpers/engagement.ts";
import { setupFieldEngagement } from "../helpers/field-engagement.ts";

test("ENG-01 fixture acquisition flows through CHANDRA, MONOLITH and AE-35 with a cognitive observation", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { engagement, plan, supervisor, action } = setupEngagement(store);
    const harness = new OdysseyHarness({ store, supervisor, registry: createDefaultDomainRegistry(), now: () => NOW });
    const actor = { role: "hal" as const, id: "hal-a" };
    expect(() => harness.engagement.executeFixture("e", action, actor)).toThrow();
    expect(store.listEvidence("m", "r")).toEqual([]);
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    store.engagements.approveAction("m", "e", action, "operator", NOW, UNTIL);
    const outcome = harness.engagement.executeFixture("e", action, actor);
    expect(outcome.receipt.status).toBe("succeeded");
    expect(outcome.evidence.rawContent).toBe(LAB_CONTENT);
    expect(outcome.evidence.synthetic).toBe(true);
    expect(store.engagements.listActions("m", "e")[0]?.evidenceId).toBe(outcome.evidence.evidenceId);
    expect(store.listReasoningRecords("m", "r").some(record => record.kind === "observation" && record.observedValue === "text/plain")).toBe(true);
    expect(store.listContextSnapshots("m", "r").length).toBe(1);
    expect(outcome.context.untrustedEvidence[0]?.evidenceId).toBe(outcome.evidence.evidenceId);
    expect(() => harness.engagement.executeFixture("e", action, actor)).toThrow();
    expect(store.listEvidence("m", "r").length).toBe(1);
    expect(engagement.digest).toBe(action.engagementDigest);
  } finally { store.close(); }
});

test("ENG-01 rejects mismatched HAL proposal identity before execution", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { engagement, plan, supervisor, action } = setupEngagement(store);
    const harness = new OdysseyHarness({ store, supervisor, registry: createDefaultDomainRegistry(), now: () => NOW });
    const proposal = { proposalId: action.actionId, capabilityId: action.capabilityId, missionId: "m", runId: "r",
      rationale: action.rationale, parameters: { ...action.parameters } };
    expect(harness.engagement.fromHalProposal("e", "r", "phase", proposal, "hal-a")).toEqual(action);
    expect(() => harness.engagement.fromHalProposal("e", "r", "phase", { ...proposal, missionId: "other" }, "hal-a")).toThrow();
    expect(() => harness.engagement.fromHalProposal("e", "r", "phase", { ...proposal, runId: null }, "hal-a")).toThrow();
    expect(engagement.digest).toBe(plan.engagementDigest);
  } finally { store.close(); }
});


test("local-only engagement mission refuses a provider-linked chat before the adapter is invoked", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { supervisor } = setupEngagement(store);
    let calls = 0;
    const runtime = new HalRuntime({
      identity: { adapterId: "provider", providerKind: "provider", modelIdentity: "test", syntheticMock: false },
      async invoke() { calls++; throw new Error("Provider must not be invoked"); },
    });
    const harness = new OdysseyHarness({ store, supervisor, registry: createDefaultDomainRegistry(), halRuntime: runtime, now: () => NOW });
    const result = await harness.chat({ missionId: "m", linkedRunId: "r", message: "Summarize engagement evidence." });
    expect(result.ok).toBe(false);
    expect(result.errorMessage).toContain("chat stays local");
    expect(calls).toBe(0);
  } finally { store.close(); }
});

test("a mission whose survey reasons on the configured provider keeps its chat on that provider", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { supervisor } = setupFieldEngagement(store, { configuredProvider: true });
    let calls = 0;
    const runtime = new HalRuntime({
      identity: { adapterId: "provider", providerKind: "provider", modelIdentity: "test", syntheticMock: false },
      async invoke() { calls++; return { ok: true, providerUsage: null, adapterIdentity: { adapterId: "provider", providerKind: "provider", modelIdentity: "test", syntheticMock: false },
        output: { syntheticMock: false, message: "Survey discussed.", draftClaim: null, capabilityProposals: [], expansionRequests: [], notes: [] } }; },
    });
    const harness = new OdysseyHarness({ store, supervisor, registry: createDefaultDomainRegistry(), halRuntime: runtime, now: () => NOW });
    const result = await harness.chat({ missionId: "m", linkedRunId: "r", message: "Summarize the survey so far." });
    expect(result.ok).toBe(true);
    expect(calls).toBe(1);
  } finally { store.close(); }
});
