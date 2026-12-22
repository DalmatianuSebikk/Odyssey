import { hashCanonicalValue, type MissionId, type UsageRecord } from "../contracts/index.ts";
import { investigationState } from "../knowledge/investigation.ts";
import { participation } from "../views/participation.ts";
import { projectCases } from "../knowledge/cases.ts";
import { projectMission } from "../knowledge/mission-state.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { describeContexts, describeUsage, selectionDetails } from "../views/context.ts";

// Count provider operations once across the whole mission, including standalone chat.
// Output and reasoning may overlap. Never add them together or infer a price.
export function resourcesFor(usage: readonly UsageRecord[]) {
  const operations = usage.flatMap(u => {
    const row = describeUsage([u])[0];
    return row ? [{ ...row, runId: u.runId, recordedAt: u.recordedAt, mock: u.syntheticMock,
      requests: u.telemetry?.requestCount ?? null, partialUsage: u.telemetry?.usagePartial === true }] : [];
  });
  const live = operations.filter(o => !o.mock);
  function sum(field: "input" | "output" | "reasoning" | "uncachedInput" | "cacheRead" | "cacheWrite") {
    if (!live.length || live.some(o => o.exact[field] == null)) return null;
    return live.reduce((n, o) => n + o.exact[field]!, 0);
  }
  return { operations, input: sum("input"), output: sum("output"), reasoning: sum("reasoning"),
    uncachedInput: sum("uncachedInput"), cacheRead: sum("cacheRead"), cacheWrite: sum("cacheWrite"),
    requests: live.length && live.every(o => o.requests != null) ? live.reduce((n, o) => n + o.requests!, 0) : null,
    mockCount: operations.length - live.length, costUsd: null,
    pricing: "No provider prices recorded. Token categories may overlap." };
}

export function buildWorkstation(store: MonolithStore, missionId: MissionId, now = Date.now()) {
  const data = store.getWorkstationSource(missionId);
  if (!data) return null;
  const { snapshot, views, usage } = data;
  const state = projectMission(snapshot, now);
  const resources = {...resourcesFor(usage),allowance:store.requestAllowance(missionId)};
  const runs = views.map(({ run, accepted, rejectedPost, contexts, review }) => {
    const { runId, parentRunId, state: status, createdAt, updatedAt, pinned, failure } = run;
    const { domainId, domainRevision, questionId, limits, effectiveSettingsHash } = pinned;
    const result = accepted && state.results.find(r => r.resultId === accepted.resultId && r.runId === runId);
    const draft = result && !result.withheld ? accepted?.draft : null;
    const post = accepted ? accepted.postReview : rejectedPost;
    const checkpoint = snapshot.checkpoints.filter(c => c.runId === runId).sort((a,b) => b.sequence - a.sequence)[0];
    return {
      partialReport:status==="completed"?null:{qualified:false,status,stage:checkpoint?.stage??null,
        recordedAt:updatedAt,checkpointId:checkpoint?.checkpointId??null,contexts:contexts.length,
        evidence:snapshot.acquisitions.filter(a=>a.runId===runId).length,reason:failure?.code??null,
        usage:resources.operations.filter(o=>o.runId===runId).map(o=>o.usageId)},
      runId, parentRunId, status, createdAt, updatedAt, domainId, domainRevision, questionId, limits, effectiveSettingsHash,
      resumable: status === "suspended" && Boolean(checkpoint?.resumable), failureCode: failure?.code ?? null,
      resultId: accepted?.resultId ?? null, withheld: Boolean(accepted && !draft),
      caseHold: result?.caseHold ?? false, packageHold: result?.packageHold ?? false, disposition: result?.disposition ?? null, dependency: result?.dependency ?? null,
      answer: draft ? { statement: post?.finalWording ?? draft.statement, label: draft.domainLabel, certainty: draft.certainty,
        model: accepted!.modelIdentity, synthetic: draft.synthetic || accepted!.syntheticMock, basis: draft.basis,
        supporting: draft.supportingCitations, contrary: draft.contradictoryCitations,
        gaps: draft.missingPrerequisites, limitations: draft.limitations } : null,
      contexts: contexts.map(c => ({
        ...(describeContexts(c)[0] ?? selectionDetails(c)),
        explicitOmissions: c.knowledgeSelection?.explicitOmissions ?? [],
        budget: c.budget ?? null, snapshotId: c.snapshotId, consumer: c.consumer ?? "hal", createdAt: c.createdAt,
        estimatedUnits: c.estimatedTotalUnits, softBudget: c.softBudget, hardLimit: c.hardLimit,
        capacity: c.modelContextCapacity, blockedReason: c.blockedReason, manifest: c.manifest,
        omissions: c.omissions, measurements: c.reasoningSelection?.included ?? [],
      })),
      review: review && {
        reviewId: review.reviewId, recordedAt: review.recordedAt, status: review.status, reason: review.reason,
        model: review.modelIdentity, mock: review.syntheticMock, agreement: review.agreement,
        assessmentStatus: review.assessmentStatus, assessment: review.assessmentStatus === "supported" ? review.assessment : null,
        evidenceIds: review.evidenceReviewedIds, omissions: review.contextOmissions,
        notes: review.notes, usageId: review.reviewUsageId,
      },
      postReview: post ? { status: post.status, reason: post.reason, triggers: post.triggers, disposition: post.disposition,
        objections: post.objections, citations: post.citations, contrary: post.contrary,
        usageId: post.usageId, snapshotId: post.snapshotId, wordingChanged: post.original !== post.finalWording } : null,
    };
  });
  const outcomes = snapshot.ledger.filter(r => r.kind === "verified-outcome").map(o => ({
    outcomeId: o.outcomeId, targetId: o.targetId, recordedAt: o.recordedAt, status: o.outcomeStatus,
    verification: o.verificationKind, correction: o.correction, runId: o.runId,
  }));
  const corrections = outcomes.filter(o => o.correction);
  const timeline: { at: string; kind: string; id: string; detail: string; runId: string | null }[] = [];
  function event(at: string, kind: string, id: string, detail: string, runId: string | null = null) {
    timeline.push({ at, kind, id, detail, runId });
  }
  for (const e of snapshot.packages.history) event(e.at, "package", e.digest, e.action + " " + e.id + "@" + e.version);
  for (const r of runs) {
    event(r.createdAt, "run", r.runId, r.questionId, r.runId);
    event(r.updatedAt, "state", r.runId, r.status, r.runId);
    if (r.review) event(r.review.recordedAt, "SAL", r.review.reviewId, r.review.status, r.runId);
    for (const c of r.contexts) event(c.createdAt, "context", c.snapshotId, c.consumer, r.runId);
  }
  for (const r of snapshot.results) event(r.recordedAt, "result", r.resultId, r.status, r.runId);
  for (const e of snapshot.acquisitions) event(e.ingestedAt, "evidence", e.evidenceId, e.sourceId, e.runId);
  for (const c of snapshot.checkpoints) event(c.createdAt, "checkpoint", c.checkpointId, c.stage, c.runId);
  for (const o of state.observations) event(o.recordedAt, "observation", o.observationId, o.basis, o.runId);
  for (const h of state.assessments) for (const r of h.history) event(r.recordedAt, "revision", r.revisionId, r.state, r.runId);
  for (const d of state.decisions) event(d.recordedAt, "decision", d.decisionId, d.disposition);
  for (const o of outcomes) event(o.recordedAt, o.correction ? "correction" : "outcome", o.outcomeId, o.status, o.runId);
  for (const u of resources.operations) event(u.recordedAt, "usage", u.usageId, u.operation, u.runId);
  for (const e of snapshot.investigations) event(e.recordedAt,"evidence review",e.eventId,e.action+" · "+e.status);
  timeline.sort((a,b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));

  const cases = projectCases(snapshot);
  const caseSummary = { total: cases.length, closed: cases.filter(c => c.status === "closed").length,
    reopened: cases.filter(c => c.status === "reopened").length, holds: cases.filter(c => c.hold).length };
  const review=investigationState(snapshot.investigations,cases.map(c=>c.head));
  // Actor and rationale belong to the separate case inspection route.
  const redact=<T extends {actor?:string;reason?:string}>({actor,reason,...safe}:T)=>safe;
  const report = {
    investigation:{...review,checks:review.checks.map(redact),
      events:review.events.map(e=>e.action==="check"?redact(e):e),
      cases:cases.map(c=>({caseId:c.head.caseId,revision:c.head.revision,evidence:c.head.data.evidence,stale:c.stale}))},
    caseSummary, participation: participation(data),
    schema: "odyssey-workstation-v1", missionId, objective: state.objective, missionSnapshot: state.snapshotId,
    packages: snapshot.packages.packages, packageHistory: snapshot.packages.history,
    runs, resources, evidence: snapshot.acquisitions, assessments: state.assessments, observations: state.observations,
    decisions: state.decisions, targets: state.targets, metrics: state.metrics, corrections, timeline,
    selections:usage.flatMap(u=>u.inlineDecision?[{usageId:u.usageId,status:u.inlineDecision.status,
      selection:u.inlineDecision.selection,observations:u.inlineDecision.observations.length}]:[]),
    incompleteTurns:usage.flatMap(u=>{
      const c=u.conversationLayers;
      if(!c?.status || c.status==="committed") return [];
      const operation=resources.operations.find(o=>o.usageId===c.resultUsageId);
      return [{status:c.status,qualified:false,attempt:u.usageId,at:u.recordedAt,
        inputEstimate:u.estimatedInputUnits,included:c.includedIds.length,excluded:c.excludedIds.length,
        requests:operation?.requests??null,exact:operation?.exact??null,partial:operation?.partial??null}];
    }),
    chatContexts: usage.flatMap(u => {
      const c = u.conversationLayers;
      return c ? [{ usageId: u.usageId, recordedAt: u.recordedAt, system: c.system, current: c.current,
        history: c.history, mission: c.mission, missionSnapshot: c.missionSnapshot, links: c.links, sources:c.sources ?? null,
        included: c.includedIds.length, omitted: c.excludedIds.length }] : [];
    }),
  };
  // Bind the exact JSON preview, including usage and time-dependent review flags.
  return { ...report, snapshotId: hashCanonicalValue(JSON.parse(JSON.stringify(report))) };
}
