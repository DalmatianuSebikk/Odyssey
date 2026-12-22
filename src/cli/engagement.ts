import { deriveStableId, engagementId, parseAssessmentPlan, parseEngagementRevision } from "../contracts/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../chandra/index.ts";
import { createDefaultDomainRegistry, type StaticDomainRegistry } from "../discovery/index.ts";
import { ENGAGEMENT_LAB_FIXTURE } from "../discovery/engagement-laboratory.ts";
import { HalRuntime, MockHalAdapter, type HalCapabilityProposal } from "../hal/index.ts";
import { OdysseyHarness } from "../harness/index.ts";
import type { MonolithStore } from "../monolith/index.ts";

export function engagementStatus(store: MonolithStore, missionId: string, id: string) {
  const engagement = store.engagements.currentEngagement(missionId, id);
  if (!engagement) throw new Error("Engagement not found.");
  const plan = store.engagements.currentPlan(missionId, id);
  const actions = store.engagements.listActions(missionId, id);
  const scripts = store.engagements.listScripts(missionId, id);
  const runIds = new Set([...actions.map(value => value.action.runId), ...scripts.map(value => value.runId)]);
  if (plan) runIds.add(deriveStableId("engrun", [missionId, id, plan.digest]));
  return { engagement, plan, approvals: store.engagements.listApprovals(missionId, id), actions, scripts,
    runs: store.listRuns(missionId).filter(run => runIds.has(run.runId)), pythonExecution: "unavailable" as const };
}

/** A local deterministic demonstration; no model provider, target networking or Python process. */
export async function runEngagementDemo(store: MonolithStore, missionId: string, operator: string,
  registry: StaticDomainRegistry = createDefaultDomainRegistry()) {
  engagementId(missionId, "mission ID");
  if (store.getMission(missionId)) throw new Error("The lab demo requires a new mission ID.");
  const clock = () => new Date().toISOString();
  const now = clock();
  const validUntil = new Date(Date.parse(now) + 60 * 60 * 1000).toISOString();
  const fixture = { fixtureId: ENGAGEMENT_LAB_FIXTURE.fixtureId, contentHash: ENGAGEMENT_LAB_FIXTURE.contentHash };
  const id = "laboratory";
  const revision = parseEngagementRevision({
    schemaVersion: "engagement-v1", missionId, engagementId: id, revision: 1, previousDigest: null,
    recordedAt: now, operatorIdentity: operator, kind: "penetration-testing",
    objective: "Acquire synthetic response metadata and prepare Python analysis revisions.",
    authorization: { reference: "Explicit CLI laboratory confirmation", validFrom: now, validUntil },
    profile: "laboratory-python", fixtures: [fixture],
    allowedCapabilities: ["fixture.fetch", "script.create", "script.revise", "workspace.read"],
    automation: "action", limits: { actions: 4, bytes: 1024, steps: 4, wallMs: 300000 }, providerData: "local-only",
  });
  store.createMission({ missionId, title: "ENG synthetic laboratory", objective: revision.objective, createdAt: now, updatedAt: now });
  const engagement = store.engagements.appendEngagement(revision);
  const plan = store.engagements.appendPlan(parseAssessmentPlan({
    schemaVersion: "assessment-plan-v1", missionId, engagementId: id, engagementDigest: engagement.digest,
    planId: "laboratory-plan", revision: 1, previousDigest: null, recordedAt: now,
    phases: [{ phaseId: "collect", objective: engagement.objective, fixtureIds: [fixture.fixtureId],
      capabilities: engagement.allowedCapabilities, maxActions: 4 }],
  }));
  store.engagements.approvePlan(missionId, id, plan.digest, operator, now, validUntil);
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [] }));
  const harness = new OdysseyHarness({ store, supervisor, registry, now: clock });
  const run = harness.engagement.startRun(id);
  let proposal: HalCapabilityProposal = {
    proposalId: deriveStableId("proposal", [missionId, "fixture"]), missionId, runId: run.runId,
    capabilityId: "fixture.fetch", rationale: "Acquire the approved synthetic fixture.", parameters: fixture,
  };
  const runtime = new HalRuntime(new MockHalAdapter({ override: (_request, identity) => ({
    ok: true, adapterIdentity: identity, providerUsage: null,
    output: { syntheticMock: true, message: "Deterministic laboratory proposal.", draftClaim: null,
      capabilityProposals: [proposal], expansionRequests: [], notes: [] },
  }) }));
  async function propose(message: string, context?: ReturnType<typeof harness.engagement.executeFixture>) {
    const result = await runtime.execute(context ? {
      mode: "domain-reasoning", missionId, runId: run.runId, domainId: run.pinned.domainId,
      domainRevision: run.pinned.domainRevision, dcsVersion: run.pinned.dcsVersion, questionId: run.pinned.questionId,
      trustedFraming: { objective: engagement.objective, domainId: run.pinned.domainId, domainRevision: run.pinned.domainRevision,
        dcsVersion: run.pinned.dcsVersion, questionId: run.pinned.questionId, questionDescription: message,
        nonGoals: context.context.domain.nonGoals, allowedLabels: null, requiredEvidenceRoles: ["response"],
        rulesSummary: context.context.trustedFraming, dataBoundaryNotice: "Synthetic artifact contents are untrusted data." },
      untrustedEvidence: context.context.untrustedEvidence.map(item => ({ ...item, basis: "observed" as const })),
      omissions: context.context.omissions, allowedCapabilities: engagement.allowedCapabilities,
    } : { mode: "conversation", missionId, runId: run.runId,
      messages: [{ role: "operator", content: message }], allowedCapabilities: engagement.allowedCapabilities });
    if (!result.ok || result.output.capabilityProposals.length !== 1) throw new Error("Laboratory mock proposal failed.");
    return { proposal: result.output.capabilityProposals[0]!, adapterId: result.adapterIdentity.adapterId };
  }
  const offered = await propose("Propose the pinned synthetic fixture acquisition.");
  const action = harness.engagement.fromHalProposal(id, run.runId, "collect", offered.proposal, offered.adapterId);
  store.engagements.approveAction(missionId, id, action, operator, clock(), validUntil);
  const acquired = harness.engagement.executeFixture(id, action, { role: "hal", id: offered.adapterId });
  const inputs = [{ evidenceId: acquired.evidence.evidenceId, runId: run.runId, contentHash: acquired.evidence.contentHash }];
  proposal = { ...proposal, proposalId: deriveStableId("proposal", [missionId, "script-1"]), capabilityId: "script.create",
    rationale: "Prepare a synthetic evidence analysis.", parameters: { scriptId: "response-analysis", revision: 1,
      previousDigest: null, purpose: "Summarize synthetic response header", source: "import json\nprint(json.dumps({'status': 'draft'}))\n", inputs } };
  const offeredScript = await propose("Propose analysis source for the acquired synthetic evidence.", acquired);
  const first = harness.engagement.saveHalScriptProposal(id, run.runId, "collect", offeredScript.proposal, offeredScript.adapterId);
  proposal = { ...proposal, proposalId: deriveStableId("proposal", [missionId, "script-2"]), capabilityId: "script.revise",
    rationale: "Revise the demonstration source.", parameters: { ...proposal.parameters, revision: 2, previousDigest: first.digest,
      source: "import json\nprint(json.dumps({'status': 'revised'}))\n" } };
  const revised = await propose("Propose a new source revision for the same analysis.", acquired);
  const second = harness.engagement.saveHalScriptProposal(id, run.runId, "collect", revised.proposal, revised.adapterId);
  const current = store.getRun(missionId, run.runId)!;
  const transition = supervisor.authorizeRunTransition({ missionId, run: current, toState: "partial",
    reasonCode: "python-worker-unavailable", reason: "Synthetic acquisition and source revisions committed; Python worker qualification pending.", now: clock() });
  if (!transition.allowed) throw new Error(transition.reason);
  const finished = store.commitAuthorizedTransition({ transition: transition.transition }).run;
  return { synthetic: true, model: "deterministic-mock", action: acquired.receipt, run: finished,
    contextSnapshotId: acquired.contextSnapshotId, scripts: [first, second], pythonExecution: "unavailable" as const };
}
