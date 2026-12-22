import { AE35_ESTIMATOR_METHOD, UNKNOWN_PROVIDER_OVERLAP_SEMANTICS, createUsageRecord, estimateStructuredUnits } from "../ae35/index.ts";
import { SAL_POST_REVIEW_CAPABILITY, type ChandraSupervisor } from "../chandra/index.ts";
import { hashCanonicalValue } from "../contracts/index.ts";
import type { ContextProvenanceRecord, DraftClaim, EvidenceRecord, RunRecord, SalReviewRecord, UnsupportedRepresentationRecord } from "../contracts/index.ts";
import type { PostReview, ReviewDraft } from "../contracts/review.ts";
import type { DomainCapability } from "../discovery/index.ts";
import { buildDomainReasoningMessages } from "../hal/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { collectReview, type SalCritic, type SalReviewRequest } from "../sal/index.ts";

export interface IndependentContext {
  readonly request: SalReviewRequest;
  readonly snapshot: ContextProvenanceRecord;
  readonly missionSnapshot?: string;
}

interface ReviewInput {
  readonly signal?:AbortSignal;
  readonly run: RunRecord;
  readonly draft: DraftClaim;
  readonly accepted: boolean;
  readonly pre: SalReviewRecord | null;
  readonly context: IndependentContext | undefined;
  readonly critic: SalCritic | null;
  readonly supervisor: ChandraSupervisor;
  readonly domain: DomainCapability;
  readonly evidence: readonly EvidenceRecord[];
  readonly unsupported: readonly UnsupportedRepresentationRecord[];
  readonly store: MonolithStore;
  readonly extraForbidden: readonly string[];
  readonly now: () => string;
}

// Advisory only. Acceptance has already been decided. Never feed an objection back to HAL.
export async function reviewDraft(input: ReviewInput): Promise<PostReview> {
  const { run, draft, accepted, pre, context, critic, supervisor, store, domain, extraForbidden } = input;
  const { missionId, runId } = run;
  const independent = pre?.assessment;
  const triggers: string[] = [];
  if (independent && independent.label !== draft.domainLabel) triggers.push("label-disagreement");
  if (draft.missingPrerequisites.length || independent?.missingRequirements.length || input.unsupported.length ||
      context?.request.omissions.some(o => o.reason === "contrary-or-superseded-source-unavailable"))
    triggers.push("missing-evidence");
  if (draft.contradictoryCitations.length || independent?.contradictoryCitations.length ||
      input.evidence.some(e=>e.provenance.relationships.some(r=>r.kind==="conflicts-with")))
    triggers.push("contrary-evidence");
  if (!accepted || pre?.assessmentStatus === "unsupported") triggers.push("unsupported-assessment");

  const base: PostReview = {
    status: "skipped", original: draft.statement, triggers,
    finalWording: accepted ? draft.statement : "Rejected draft. No answer was accepted.",
    disposition: accepted ? "retain" : "rejected", objections: [], citations: [], contrary: [], proposal: null,
    independentReviewId: pre?.reviewId ?? null, snapshotId: context?.snapshot.snapshotId ?? null,
    usageId: null, requestHash: null, estimatedInputUnits: null, reason: null,
  };
  if (!context || !critic || !independent) {
    return { ...base, status: "unavailable", reason: "No validated independent assessment with a reproducible request for this attempt." };
  }
  if (!triggers.length) return { ...base, reason: "No unresolved evidence or material disagreement." };

  const authorization = supervisor.authorizeCapability({
    missionId, runId, capability: SAL_POST_REVIEW_CAPABILITY, extraForbidden, now: input.now(),
  });
  store.recordAudit(authorization.audit);
  if (!authorization.allowed) return { ...base, status: "denied", reason: authorization.reason };

  const { statement, domainLabel, certainty, missingPrerequisites, supportingCitations, contradictoryCitations, limitations } = draft;
  const ids = new Set(context.request.untrustedEvidence.map(item => item.evidenceId));
  if ([...supportingCitations, ...contradictoryCitations].some(c => !ids.has(c.evidenceId))) {
    return { ...base, status: "blocked", reason: "Draft cites material outside the independent review context." };
  }
  const postDraft: ReviewDraft = { statement, domainLabel, certainty, missingPrerequisites,
    supportingCitations, contradictoryCitations, limitations, triggers };
  const request = { ...context.request, postDraft, mode: "domain-reasoning" as const, requestPurpose: "sal-review" as const };
  const messages = buildDomainReasoningMessages(request, critic.identity);
  const requestHash = hashCanonicalValue(messages);
  const estimatedInputUnits = estimateStructuredUnits(messages);
  const { requiredEvidenceUnits, softBudget, hardLimit, modelContextCapacity } = context.snapshot;
  const blockedReason = estimatedInputUnits > modelContextCapacity ? "model-capacity-exceeded"
    : estimatedInputUnits > hardLimit ? "hard-limit-exceeded" : null;
  const budget = supervisor.evaluateContextBudget({
    missionId, runId, now: input.now(), accounting: { estimatedTotalUnits: estimatedInputUnits, requiredEvidenceUnits,
      softBudget, hardLimit, modelContextCapacity, requiredContextBlocked: blockedReason !== null, blockedReason },
  });
  store.recordAudit(budget.audit);
  if (!budget.allowed || blockedReason) return { ...base, requestHash, estimatedInputUnits, status: "blocked", reason: blockedReason ?? budget.reason };

  store.requireMissionSnapshot(missionId, context.missionSnapshot);
  const result = await collectReview(critic, request,input.signal);
  const recordedAt = input.now();
  const { adapterId, modelIdentity, syntheticMock } = result.adapterIdentity;
  const usage = createUsageRecord({
    missionId, runId, operation: SAL_POST_REVIEW_CAPABILITY, adapterId, modelIdentity, syntheticMock,
    rawSource: syntheticMock ? "sal-mock-estimator" : "sal-provider", estimatorId: AE35_ESTIMATOR_METHOD,
    estimatedInputUnits, estimatedOutputUnits: result.ok && result.output ? estimateStructuredUnits(result.output) : null,
    providerUsage: result.providerUsage ? { ...result.providerUsage,
      overlapSemantics: result.providerUsage.overlapSemantics ?? UNKNOWN_PROVIDER_OVERLAP_SEMANTICS } : null,
    telemetry: result.telemetry, recordedAt,
  });
  store.recordUsage(missionId, runId, usage);
  store.requireMissionSnapshot(missionId, context.missionSnapshot);
  const attempted = { ...base, requestHash, usageId: usage.usageId, estimatedInputUnits };
  if (!result.ok || !result.output) return { ...attempted, status: "failed", reason: result.errorCode ?? "critic-failed" };
  for (const proposal of result.output.capabilityProposals) {
    const capability = (proposal as { capabilityId?: unknown } | null)?.capabilityId;
    if (typeof capability === "string") store.recordAudit(supervisor.authorizeCapability({
      missionId, runId, capability, now: recordedAt, extraForbidden,
    }).audit);
  }
  const structural = supervisor.validateDraftEnvelope({
    rawDraft: result.output.draftClaim, run, scopedEvidence: input.evidence.filter(e => ids.has(e.evidenceId)),
    expectedAttribution: syntheticMock ? { actorKind: "mock-model", syntheticMock: true }
      : { actorKind: "model", actorId: adapterId, modelIdentity, syntheticMock: false },
    locatorSyntax: domain.declaration.locatorSyntax,
  });
  const assessment = structural.draft;
  if (!structural.valid || !assessment) return { ...attempted, status: "invalid",
    reason: structural.issues.map(i => i.code).join(", ") || "Missing review draft." };
  const support = domain.validateDraftSupport(assessment, input.evidence, input.unsupported);
  const objections = [...new Set([...result.output.notes, ...assessment.missingPrerequisites.map(p => p.description),
    ...assessment.limitations, ...support.issues.map(i => i.message)])];
  const reasons = [];
  if (triggers.includes("label-disagreement")) reasons.push("the independent assessment reached a different conclusion");
  if (triggers.includes("missing-evidence")) reasons.push("evidence is incomplete");
  if (triggers.includes("contrary-evidence")) reasons.push("the sources conflict");
  if (triggers.includes("unsupported-assessment")) reasons.push("an assessment failed its support check");
  const qualifier = "Review required because " + reasons.join(" and ") + "." +
    (support.supported ? "" : " The critic's assessment lacks verified support.");
  return {
    ...attempted, status: "reviewed", objections,
    proposal: { label: String(assessment.domainLabel), statement: assessment.statement, supported: support.supported },
    citations: assessment.supportingCitations, contrary: assessment.contradictoryCitations,
    disposition: accepted ? "retain-with-review" : "rejected",
    finalWording: accepted ? statement + "\n" + qualifier : base.finalWording,
  };
}
