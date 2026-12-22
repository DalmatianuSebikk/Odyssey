import { expect, test } from "bun:test";
import { deriveStableId, sha256Digest } from "../../src/contracts/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { EngagementWorkspace } from "../../src/execution/workspace.ts";
import { NOW, UNTIL, LAB_CONTENT, setupEngagement } from "../helpers/engagement.ts";

test("ENG-02 stores immutable, approved source revisions and pins synthetic evidence", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { engagement, plan, supervisor } = setupEngagement(store, "laboratory-python");
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    const contentHash = sha256Digest(LAB_CONTENT);
    const evidenceId = deriveStableId("ev", ["m", "web-lab", contentHash]);
    store.ingestEvidence("m", "r", {
      evidenceId, missionId: "m", runId: "r", artifactKind: "response", mediaType: "application/json",
      basis: "observed", synthetic: true, trustClass: "untrusted-artifact", contentHash,
      rawContent: LAB_CONTENT, byteLength: new TextEncoder().encode(LAB_CONTENT).length,
      provenance: { sourceId: "web-lab", sourceRevision: null, sourcePath: null, acquisitionMethod: "local-fixture-read",
        capturedAt: null, ingestedAt: NOW, derivationLinks: [], relationships: [] },
    });
    const workspace = new EngagementWorkspace(store, supervisor);
    const draft = { missionId: "m", engagementId: "e", runId: "r", engagementDigest: engagement.digest,
      planDigest: plan.digest, phaseId: "phase", scriptId: "analysis", revision: 1, previousDigest: null,
      authorRole: "hal", authorId: "hal-a", purpose: "Parse synthetic evidence", source: "print('first')",
      inputs: [{ evidenceId, runId: "r", contentHash }], recordedAt: NOW };
    const actor = { role: "hal" as const, id: "hal-a" };
    const first = workspace.save(draft, actor, NOW);
    expect(first.sourceDigest).toBe(sha256Digest(draft.source));
    const second = workspace.save({ ...draft, revision: 2, previousDigest: first.digest, source: "print('second')" }, actor, NOW);
    expect(second.digest).not.toBe(first.digest);
    expect(() => workspace.save({ ...draft, revision: 3, previousDigest: second.digest, source: second.source }, actor, NOW)).toThrow();
    expect(store.engagements.listScriptRevisions("m", "e", "analysis")).toEqual([first, second]);
    expect(() => workspace.save({ ...draft, revision: 2, previousDigest: first.digest }, actor, NOW)).toThrow();
    expect(() => workspace.save({ ...draft, scriptId: "foreign", inputs: [{ evidenceId, runId: "other", contentHash }] }, actor, NOW)).toThrow();
    expect(() => workspace.save({ ...draft, scriptId: "spoof" }, { role: "hal", id: "other" }, NOW)).toThrow();
    expect(() => workspace.save({ ...draft, scriptId: "../other" }, actor, NOW)).toThrow();
    expect(() => workspace.save({ ...draft, scriptId: "over-budget", source: "x".repeat(1024) }, actor, NOW)).toThrow();
    const forbidden = new EngagementWorkspace(store, new ChandraSupervisor(createDefaultM0Policy({
      missionId: "m", allowedFixtureRoots: [], forbiddenCapabilities: ["script.create"],
    })));
    expect(() => forbidden.save({ ...draft, scriptId: "denied" }, actor, NOW)).toThrow();
  } finally { store.close(); }
});

test("bounded workspace projections are pinned, scoped, charged and recoverable from the step ledger", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { engagement, plan, supervisor } = setupEngagement(store, "laboratory-python");
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    const workspace = new EngagementWorkspace(store, supervisor);
    const source = "print('first')";
    const script = workspace.save({ missionId: "m", engagementId: "e", runId: "r", engagementDigest: engagement.digest,
      planDigest: plan.digest, phaseId: "phase", scriptId: "analysis", revision: 1, previousDigest: null,
      authorRole: "hal", authorId: "hal-a", purpose: "Inspect synthetic data", source, inputs: [], recordedAt: NOW }, { role: "hal", id: "hal-a" }, NOW);
    store.engagements.acquireLease("m", "e", "r", plan.digest, "lease", NOW, 10000);
    const propose = (parameters: Record<string, unknown>, capabilityId = "workspace.read") => {
      const step = store.engagements.beginStep("m", "e", "r", "phase", "lease", NOW);
      const proposal = { proposalId: "p-" + step.sequence, missionId: "m", runId: "r", capabilityId, parameters, rationale: "Inspect the saved source" };
      store.engagements.recordStepProposal("m", "r", step.sequence, "lease", NOW, { intent: "continue", rationale: proposal.rationale, actorId: "hal-a", proposal, action: null });
      return { step: store.engagements.setStepStatus("m", "r", step.sequence, "lease", NOW, "executing"), proposal };
    };
    const first = propose({ kind: "script", id: script.scriptId, digest: script.digest, start: 0, length: 5 });
    workspace.project(first.step, first.proposal, NOW, "lease");
    const result = store.engagements.listSteps("m", "r")[0]!.workspaceResult!;
    expect(JSON.parse(result.content).rawContent).toBe("print");
    expect(result.digest).toBe(sha256Digest(result.content));
    expect(() => workspace.project(first.step, first.proposal, NOW, "lease")).toThrow();
    const denied = propose({ kind: "script", id: script.scriptId, digest: sha256Digest("stale"), start: 0, length: 5 });
    expect(() => workspace.project(denied.step, denied.proposal, NOW, "lease")).toThrow();
    store.engagements.setStepStatus("m", "r", denied.step.sequence, "lease", NOW, "failed");
    const second = propose({ kind: "script", id: script.scriptId, digest: script.digest, start: 0, length: 5 });
    const forbidden = new EngagementWorkspace(store, new ChandraSupervisor(createDefaultM0Policy({ missionId: "m", allowedFixtureRoots: [], forbiddenCapabilities: ["workspace.read"] })));
    expect(() => forbidden.project(second.step, second.proposal, NOW, "lease")).toThrow();
    workspace.project(second.step, second.proposal, NOW, "lease");
    const listing = propose({}, "workspace.list");
    workspace.project(listing.step, listing.proposal, NOW, "lease");
    const listed = JSON.parse(store.engagements.listSteps("m", "r").at(-1)!.workspaceResult!.content);
    expect(listed.entries[0].digest).toBe(script.digest);
    expect(store.engagements.listSteps("m", "r").filter(s => s.workspaceResult).length).toBe(3);
  } finally { store.close(); }
});
