import { resolveEffectiveOutcome, type EvidenceReference } from "../contracts/index.ts";
import { projectCases } from "./cases.ts";
import { missionDependencies, type MissionSnapshot } from "./mission-dependencies.ts";
import { measureCorrections, indexRevisions } from "./mission-decisions.ts";

type ReviewReason = "case-review" | "conflict" | "unknown" | "reversal" | "superseded" | "retired" |
  "missing-observation" | "unresolved-evidence" | "shared-evidence" | "open-gap" |
  "changed-dependency" | "source-overlap" | "source-conflict" | "expired" | "undated" | "corrected-outcome" | "ambiguous-outcome";

/** Local operator view. Flags describe recorded relationships. They never revise a verdict. */
export function projectMission(snapshot: MissionSnapshot, now: number) {
  const { mission, records, ledger, decisions } = snapshot;
  const missionId = mission.missionId;
  const inspect = missionDependencies(snapshot, now);
  const cases=projectCases(snapshot);
  const caseHolds = new Set(cases.filter(c => c.hold).map(c => c.head.data.resultId));
  const heldClaims = snapshot.results.filter(r => r.claimId && caseHolds.has(r.resultId));
  const hashes = new Map(snapshot.acquisitions.map(e => [e.evidenceId, e.contentHash]));
  const unresolved = (ref: EvidenceReference) => hashes.get(ref.evidenceId) !== ref.contentHash;
  const observations = records.filter(r => r.kind === "observation");
  const byId = new Map(observations.map(o => [o.observationId, o]));
  const revisions = indexRevisions(records.filter(r => r.kind === "assessment-revision"));
  const outcomes = ledger.filter(r => r.kind === "verified-outcome");
  const targets = ledger.filter(r => r.kind === "prediction-target").map(target => {
    const { outcome, ambiguous } = resolveEffectiveOutcome(outcomes, target.targetId);
    return {
      targetId: target.targetId, hypothesisId: target.hypothesisId, event: target.eventDefinition,
      ambiguous, outcomeId: outcome?.outcomeId ?? null, status: outcome?.outcomeStatus ?? null,
      verification: outcome?.verificationKind ?? null, correction: outcome?.correction ?? null,
      evidenceIds: outcome?.evidenceRefs.map(ref => ref.evidenceId) ?? [],
    };
  });
  const relationships = ledger.filter(r => r.kind === "hypothesis-relationship");
  const byRevision = new Map(decisions.filter(d => d.revisionId).map(d => [d.revisionId, d]));
  const assessments = records.filter(r => r.kind === "hypothesis").map(hypothesis => {
    const { hypothesisId } = hypothesis;
    const history = revisions.get(hypothesisId) ?? [];
    const head = history.at(-1);
    const current = head ?? hypothesis;
    const state = current.evidenceState.state;
    const decision = head && byRevision.get(head.revisionId);
    // Compare against the last definitive position even across a gap. Restating
    // a reversal in a new revision never counts as independent verification.
    let polarity = hypothesis.evidenceState.state;
    let pending = false;
    let priorHold = false;
    for (const rev of history) {
      const next = rev.evidenceState.state;
      const review = byRevision.get(rev.revisionId);
      if (review) priorHold = review.disposition !== "approve";
      if (next !== "supported" && next !== "contradicted") continue;
      if ((polarity === "supported" || polarity === "contradicted") && polarity !== next) pending = true;
      if (review?.disposition === "approve") pending = false;
      polarity = next;
    }
    const dependency = inspect(current, [], current.runId, decision?.maxAgeDays ?? null);
    const previous = history.at(-2)?.evidenceState.state ?? hypothesis.evidenceState.state;
    const reasons = new Set<ReviewReason>();
    if (head?.linkedClaimId && heldClaims.some(r => r.claimId === head.linkedClaimId && r.runId === head.runId))
      reasons.add("case-review");
    if (dependency.unresolved) reasons.add("unresolved-evidence");
    if (dependency.invalidatedBy.length) reasons.add("changed-dependency");
    if (dependency.conflict) reasons.add("source-conflict");
    if (dependency.independence === "overlap") reasons.add("source-overlap");
    if (dependency.freshness === "expired") reasons.add("expired");
    if (dependency.freshness === "unknown" && decision?.maxAgeDays != null) reasons.add("undated");
    if (state === "conflict" || state === "unknown") reasons.add(state);
    if (pending || (previous === "supported" && state === "contradicted") ||
        (previous === "contradicted" && state === "supported")) reasons.add("reversal");
    const supersededBy = relationships
      .filter(r => r.relation === "supersedes" && r.toHypothesisId === hypothesisId)
      .map(r => r.fromHypothesisId);
    if (supersededBy.length || head?.lifecycle === "superseded") reasons.add("superseded");
    if (head?.lifecycle === "retired" || hypothesis.status === "withdrawn") reasons.add("retired");
    if (current.gaps.length || head?.missingPrerequisites.length) reasons.add("open-gap");
    if (current.evidenceRefs.some(unresolved)) reasons.add("unresolved-evidence");
    let outcomeHold = false;
    for (const target of targets) {
      if (target.hypothesisId !== hypothesisId) continue;
      if (target.ambiguous) reasons.add("ambiguous-outcome");
      if (target.correction) reasons.add("corrected-outcome");
      const correction = target.correction && outcomes.find(o => o.outcomeId === target.outcomeId);
      if (target.ambiguous || (correction && !(decision?.disposition === "approve" &&
          Date.parse(decision.recordedAt) > Date.parse(correction.recordedAt)))) outcomeHold = true;
    }

    // Only explicit polarity is meaningful. Generic citations stay unclassified.
    function citations(ids: readonly string[], direct: readonly EvidenceReference[] = []) {
      const refs = [...direct];
      for (const id of ids) {
        const observation = byId.get(id);
        if (!observation) reasons.add("missing-observation");
        else refs.push(...observation.evidenceRefs);
      }
      if (refs.some(unresolved)) reasons.add("unresolved-evidence");
      return [...new Set(refs.map(ref => ref.evidenceId))].sort();
    }
    const supportingEvidenceIds = citations(current.supportingObservationIds, head?.supportingEvidenceRefs);
    const contradictingEvidenceIds = citations(current.contradictingObservationIds, head?.contradictingEvidenceRefs);
    const supportHashes = new Set(supportingEvidenceIds.map(id => hashes.get(id)).filter(hash => hash !== undefined));
    if (contradictingEvidenceIds.some(id => {
      const hash = hashes.get(id);
      return hash !== undefined && supportHashes.has(hash);
    })) reasons.add("shared-evidence");

    return {
      reuseHold: pending ? "unreviewed-reversal" : priorHold ? "prior-review" : outcomeHold ? "dependency-review" : null,
      dependency, disposition: decision?.disposition ?? null,
      basis: "inferred" as const, recordedAt: head?.recordedAt ?? hypothesis.createdAt,
      hypothesisId, statement: hypothesis.statement, questionId: hypothesis.questionId, state,
      revisionId: head?.revisionId ?? null, revisionNumber: head?.revisionNumber ?? 0,
      lifecycle: head?.lifecycle ?? null, certainty: head?.certainty ?? null,
      supportingEvidenceIds, contradictingEvidenceIds, supersededBy,
      supportingObservationIds: current.supportingObservationIds,
      contradictingObservationIds: current.contradictingObservationIds,
      gaps: current.gaps, missingPrerequisites: head?.missingPrerequisites ?? [],
      limitations: current.limitations, reviewReasons: [...reasons],
      history: history.map(r => ({
        revisionId: r.revisionId, revisionNumber: r.revisionNumber, previousRevisionId: r.previousRevisionId,
        state: r.evidenceState.state, rationale: r.rationale, runId: r.runId,
        recordedAt: r.recordedAt, attribution: r.attribution, claimId: r.linkedClaimId,
      })),
    };
  });

  return {
    timelineReviews: cases.filter(c => c.head.data.timeline).map(c => ({
      held:c.hold, events:c.hold ? 0 : c.timeline?.events.length ?? 0,
      links:c.hold ? 0 : c.timeline?.links.length ?? 0, intervals:c.hold ? 0 : c.timeline?.longIntervals ?? 0,
    })),
    findingReviews: cases.filter(c => c.head.data.finding).map(c => ({ held: c.hold, stale: c.stale })),
    pendingFacts:cases.reduce((n,c)=>n+c.gaps.length+(c.head.data.missing?.length??0),0),
    missionId, objective: mission.objective, snapshotId: snapshot.snapshotId, evidenceCount: hashes.size,
    decisions: [...decisions].reverse(), checkpoints: snapshot.checkpoints, metrics: measureCorrections(snapshot),
    results: snapshot.results.map(r => {
      const linked = r.claimId === null ? [] : assessments.filter(a => a.history.some(h => h.claimId === r.claimId && h.runId === r.runId));
      const decision = decisions.filter(d => d.resultId === r.resultId).at(-1);
      // Each linked decision remains binding. A separate approval cannot clear another hold.
      const limits = [decision?.maxAgeDays, ...linked.map(a => a.dependency.maxAgeDays)]
        .filter((days): days is number => days != null);
      const dependency = inspect(null, [...r.supporting, ...r.contradicting], r.runId,
        limits.length ? Math.min(...limits) : null);
      const hold = linked.find(a => a.disposition === "reject" || a.disposition === "reopen");
      const disposition = hold?.disposition ?? decision?.disposition ?? linked[0]?.disposition ?? null;
      const packageHold = snapshot.heldRuns?.includes(r.runId) ?? false;
      const caseHold = caseHolds.has(r.resultId);
      const withheld = caseHold || packageHold || dependency.requiresReview || disposition === "reject" || disposition === "reopen" ||
        linked.some(a => a.reuseHold || a.state === "conflict" || a.state === "unknown" || a.dependency.requiresReview || a.reviewReasons.some(reason =>
          reason === "retired" || reason === "superseded" || reason === "missing-observation") ||
          a.history.at(-1)?.claimId !== r.claimId || a.history.at(-1)?.runId !== r.runId);
      return { ...r, dependency, disposition, withheld, packageHold, caseHold };
    }),
    observations: observations.map(o => ({
      observationId: o.observationId, attribution: o.attribution.sourceKind, derivedFrom: o.derivedFrom, statement: o.statement, basis: o.basis, runId: o.runId,
      synthetic: o.synthetic, recordedAt: o.recordedAt, evidenceRefs: o.evidenceRefs,
      limitations: o.limitations,
    })),
    assessments, targets,
  };
}

export type MissionState = ReturnType<typeof projectMission>;

export function assessmentExclusion(item: MissionState["assessments"][number]) {
  if (item.disposition === "reject" || item.disposition === "reopen") return item.disposition;
  if (item.reuseHold) return item.reuseHold;
  if (item.reviewReasons.includes("superseded")) return "superseded";
  if (item.reviewReasons.includes("case-review")) return "case-review";
  if (item.reviewReasons.includes("retired")) return "retired";
  if (item.dependency.requiresReview || item.reviewReasons.includes("missing-observation")) return "dependency-review";
  return null;
}

/** Verification must refer to the current mission-wide head, including later runs. */
export function assessmentReviewBlocked(head: MissionState["assessments"][number] | undefined, revisionId: string | null) {
  return !head || !revisionId || head.revisionId !== revisionId || assessmentExclusion(head) !== null;
}
