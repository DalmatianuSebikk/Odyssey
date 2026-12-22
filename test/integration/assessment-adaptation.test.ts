import { expect, test } from "bun:test";
import { MonolithStore } from "../../src/monolith/index.ts";
import { HalRuntime } from "../../src/hal/runtime.ts";
import { createLabAssessmentMock } from "../../src/harness/engagement-desk.ts";
import { cognitiveFixture } from "./assessment-fixture.ts";

test("HAL corrects a supported-menu but contradicted cognitive conclusion after the independent check", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const base = createLabAssessmentMock();
    let wrong = false;
    const hal = new HalRuntime({ identity: base.identity, async invoke(request, signal) {
      const result = await base.execute(request, { ...(signal ? { signal } : {}), onDelta: () => {} });
      if (result.ok && request.mode === "domain-reasoning" && !wrong &&
          result.output.capabilityProposals[0]?.capabilityId === "cognition.verify") {
        wrong = true;
        const inconsistent = request.assessmentStep!.menu!.choices.find(choice => choice.parameters.conclusion === "consistent")!;
        return { ...result, output: { ...result.output, capabilityProposals: [{ ...result.output.capabilityProposals[0]!, parameters: inconsistent.parameters }] } };
      }
      return result;
    } });
    const { advance, calls } = await cognitiveFixture(store, "adaptive-cognition", { hal });
    const result = await advance();
    expect(result.runs[0]?.state).toBe("completed");
    expect(result.cognition?.decisions.map(decision => [decision.capabilityId, decision.status, decision.parameters.conclusion])).toEqual([
      ["cognition.hypothesize", "accepted", "consistent"],
      ["cognition.verify", "rejected", "consistent"],
      ["cognition.verify", "accepted", "conflicting"],
    ]);
    expect(result.cognition?.state.hypotheses.find(h => h.hypothesis === "consistent")?.state).toBe("contradicted");
    expect(calls).toEqual({ web: 3, command: 1, python: 2 });
    expect(result.webReport?.cognition?.verified).toBe(true);
  } finally { store.close(); }
});

test("incomplete command lineage blocks cognitive completion and requests a new reviewed plan", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { desk, advance, calls } = await cognitiveFixture(store, "cognition-blocked", { commandValid: false });
    const result = await advance();
    expect(result.runs[0]?.state).toBe("suspended");
    expect(result.cognition?.state.outcomeId).toBeNull();
    expect(result.cognition?.decisions.at(-1)?.status).toBe("review-requested");
    expect(result.concerns.some(item => item.state === "open" && item.kind === "review")).toBe(true);
    expect(result.webReport?.cognition?.verified).toBe(false);
    expect(calls).toEqual({ web: 3, command: 1, python: 0 });
    const concern = result.concerns.find(item => item.state === "open")!;
    await desk.approve("cognition-blocked", "laboratory", concern.concernId, "op");
    const halted = await advance();
    expect(halted.runs[0]?.state).toBe("partial");
    expect(halted.cognition?.decisions.filter(item => item.status === "review-requested")).toHaveLength(1);
    expect(calls).toEqual({ web: 3, command: 1, python: 0 });
  } finally { store.close(); }
});

test("premature operator-review intent is retried when the independent local verification is available", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const base = createLabAssessmentMock();
    let asked = false;
    const hal = new HalRuntime({ identity: base.identity, async invoke(request, signal) {
      const result = await base.execute(request, { ...(signal ? { signal } : {}), onDelta: () => {} });
      if (result.ok && !asked && result.output.capabilityProposals[0]?.capabilityId === "cognition.verify") {
        asked = true;
        return { ...result, output: { ...result.output, capabilityProposals: [], assessmentIntent: "seek-review",
          assessmentRationale: "Re-evaluate the hypothesis.", message: "Request re-evaluation." } };
      }
      return result;
    } });
    const { advance } = await cognitiveFixture(store, "cognition-review-retry", { hal });
    const result = await advance();
    expect(result.runs[0]?.state).toBe("completed");
    expect(result.steps.some(item => item.status === "failed" && item.intent === "seek-review" && item.reason?.includes("verification check is available"))).toBe(true);
    expect(result.concerns).toEqual([]);
    expect(result.cognition?.decisions.at(-1)?.status).toBe("accepted");
  } finally { store.close(); }
});

test("operator review of the current hypothesis holds completion until a new authorized assessment", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { desk, workflow, advance } = await cognitiveFixture(store, "cognition-operator-hold");
    let result = desk.status("cognition-operator-hold", "laboratory");
    for (let count = 0; count < 10; count++) {
      await workflow.advance("laboratory");
      result = desk.status("cognition-operator-hold", "laboratory");
      if (result.cognition?.state.hypotheses.some(h => h.hypothesis === "conflicting" && h.state === "supported")) break;
    }
    const hypothesis = result.cognition!.state.hypotheses.find(h => h.hypothesis === "conflicting")!;
    expect(hypothesis.revisionId).toBeTruthy();
    const snapshot = store.getMissionBriefSource("cognition-operator-hold")!;
    const recordedAt = new Date().toISOString();
    const { reviewDecision } = await import("../../src/knowledge/mission-decisions.ts");
    const { ChandraSupervisor, createDefaultM0Policy } = await import("../../src/chandra/index.ts");
    const decision = reviewDecision(snapshot, { operatorId: "op", disposition: "reopen", reason: "Recheck the conflicting attributes.", revisionId: hypothesis.revisionId }, recordedAt);
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId: "cognition-operator-hold", allowedFixtureRoots: [], allowedCapabilities: ["persistence.local"] }));
    const gate = supervisor.authorizeCapability({ missionId: "cognition-operator-hold", runId: null, capability: "persistence.local", now: recordedAt });
    store.appendMissionDecision(decision, { ...gate.audit, action: "mission.review", metadata: { decisionId: decision.decisionId } });
    const blocked = await advance();
    expect(blocked.runs[0]?.state).toBe("suspended");
    expect(blocked.cognition?.state.hypotheses.find(h => h.hypothesis === "conflicting")?.dependencyReview).toBe(true);
    expect(blocked.cognition?.decisions.at(-1)?.status).toBe("review-requested");
    expect(blocked.webReport?.cognition?.verified).toBe(false);
  } finally { store.close(); }
});

for (const disposition of ["reopen", "reject", "supersession"] as const) test(`a later ${disposition} blocks fresh approval and preserves the historical edition`, async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { desk, advance } = await cognitiveFixture(store, "cognition-operator-hold");
    const result = await advance();
    expect(result.runs[0]?.state).toBe("completed");
    const approved = disposition !== "reopen" ? desk.reviewReport("cognition-operator-hold", "laboratory", result.webReport!.digest, "op").reviewedReport! : null;
    const hypothesis = result.cognition!.state.hypotheses.find(h => h.hypothesis === "conflicting")!;
    expect(hypothesis.revisionId).toBeTruthy();
    const snapshot = store.getMissionBriefSource("cognition-operator-hold")!;
    const recordedAt = new Date().toISOString();
    const { reviewDecision } = await import("../../src/knowledge/mission-decisions.ts");
    const { ChandraSupervisor, createDefaultM0Policy } = await import("../../src/chandra/index.ts");
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId: "cognition-operator-hold", allowedFixtureRoots: [], allowedCapabilities: ["persistence.local"] }));
    const gate = supervisor.authorizeCapability({ missionId: "cognition-operator-hold", runId: null, capability: "persistence.local", now: recordedAt });
    if (disposition === "supersession") {
      const { OdysseyHarness } = await import("../../src/harness/index.ts");
      const { createDefaultDomainRegistry } = await import("../../src/discovery/index.ts");
      const h = new OdysseyHarness({ store, registry: createDefaultDomainRegistry(), supervisor: new ChandraSupervisor(
        createDefaultM0Policy({ missionId: snapshot.mission.missionId, allowedFixtureRoots: [] })) });
      h.recordKnowledge({missionId:snapshot.mission.missionId, operatorId:"op", questionId:"review", locatorSyntax:"json-pointer",
        evidence:[], actions:[{type:"relationship", relation:"supersedes", rationale:"Replacement assessment",
          fromHypothesisId:result.cognition!.state.hypotheses.find(h => h.hypothesis === "consistent")!.hypothesisId,
          toHypothesisId:hypothesis.hypothesisId}]});
    } else {
      const decision = reviewDecision(snapshot, { operatorId: "op", disposition, reason: "Recheck the conflicting attributes.", revisionId: hypothesis.revisionId }, recordedAt);
      store.appendMissionDecision(decision, { ...gate.audit, action: "mission.review", metadata: { decisionId: decision.decisionId } });
    }
    const fresh = desk.status("cognition-operator-hold", "laboratory");
    expect(fresh.cognition!.state.hypotheses.find(h => h.hypothesis === "conflicting")!.dependencyReview).toBe(true);
    expect(fresh.webReport?.cognition?.verified).toBe(false);
    expect(() => desk.reviewReport("cognition-operator-hold", "laboratory", fresh.webReport!.digest, "op")).toThrow();
    const preview = result.webReport!;
    expect(() => desk.reviewReport("cognition-operator-hold", "laboratory", preview.digest, "op")).toThrow();
    const audit = { ...gate.audit, runId: preview.runId, action: "assessment:web-report-review", metadata: { reportDigest: preview.digest } };
    expect(() => store.engagements.approveWebReport(() => preview, "op", recordedAt, audit)).toThrow("Current supported mission revision");
    expect(store.engagements.reviewedWebReports(preview.missionId, preview.engagementId)).toEqual(approved ? [approved] : []);
  } finally { store.close(); }
});
