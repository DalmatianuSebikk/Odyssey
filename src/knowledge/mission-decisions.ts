import { hashCanonicalValue, resolveEffectiveOutcome, type AssessmentRevisionRecord } from "../contracts/index.ts";
import type { MissionDecision } from "../contracts/mission-review.ts";
import type { MissionSnapshot } from "./mission-dependencies.ts";

export class InvalidDecision extends Error {
  constructor(message: string, readonly stale = false) { super(message); }
}

export function indexRevisions(revisions: readonly AssessmentRevisionRecord[]) {
  const histories = new Map<string, AssessmentRevisionRecord[]>();
  for (const revision of revisions) {
    const list = histories.get(revision.hypothesisId) ?? [];
    list.push(revision);
    histories.set(revision.hypothesisId, list);
  }
  for (const list of histories.values()) list.sort((a, b) => a.revisionNumber - b.revisionNumber);
  return histories;
}

export function reviewDecision(snapshot: MissionSnapshot, input: Record<string, unknown>, now: string): MissionDecision {
  const { operatorId, reason, disposition, revisionId, resultId, targetId = null, maxAgeDays = null } = input;
  if (typeof operatorId !== "string" || !operatorId.trim() || operatorId.length > 128 ||
      typeof reason !== "string" || !reason.trim() || reason.length > 1000 ||
      (disposition !== "approve" && disposition !== "reject" && disposition !== "reopen") ||
      !(maxAgeDays === null || (typeof maxAgeDays === "number" && Number.isSafeInteger(maxAgeDays) && maxAgeDays >= 1 && maxAgeDays <= 36500))) {
    throw new InvalidDecision("Supply a reviewer, reason, current revision, disposition and optional positive age in days.");
  }
  if (typeof resultId === "string") {
    const claim = snapshot.results.find(r => r.resultId === resultId);
    if (!claim || !claim.attribution || claim.status !== "accepted" || targetId !== null || revisionId !== undefined) {
      throw new InvalidDecision("Choose an accepted claim from this mission without a prediction target.");
    }
    const previous = snapshot.decisions.filter(d => d.resultId === resultId).at(-1);
    const data = {
      missionId: snapshot.mission.missionId, snapshotId: snapshot.snapshotId, resultId,
      previousDecisionId: previous?.decisionId ?? null, proposedBy: claim.attribution,
      hypothesisId: null, revisionId: null, previousRevisionId: null, targetId: null, maxAgeDays,
      original: "unknown" as const, proposed: "unknown" as const,
      operatorId: operatorId.trim(), reason: reason.trim(), recordedAt: now,
    };
    return { ...data, disposition, decisionId: hashCanonicalValue({ ...data, disposition }) };
  }
  if (typeof revisionId !== "string" || resultId !== undefined) throw new InvalidDecision("Choose a single revision.");
  const histories = indexRevisions(snapshot.records.filter(r => r.kind === "assessment-revision"));
  const history = [...histories.values()].find(rows => rows.at(-1)?.revisionId === revisionId);
  const head = history?.at(-1);
  if (!head) throw new InvalidDecision("Revision is no longer current.", true);
  const hypothesisId = head.hypothesisId;
  const initial = snapshot.records.find(r => r.kind === "hypothesis" && r.hypothesisId === hypothesisId);
  if (!initial || initial.kind !== "hypothesis") throw new InvalidDecision("Missing original hypothesis.");
  const previous = snapshot.decisions.filter(d => d.hypothesisId === hypothesisId).at(-1);
  if (targetId !== null) {
    if (typeof targetId !== "string" || disposition !== "approve" ||
        !snapshot.ledger.some(t => t.kind === "prediction-target" && t.targetId === targetId && t.hypothesisId === hypothesisId) ||
        snapshot.ledger.some(o => o.kind === "verified-outcome" && o.targetId === targetId)) {
      throw new InvalidDecision("Select an unresolved target explicitly linked to this hypothesis before its first outcome.");
    }
  }
  const data = {
    missionId: snapshot.mission.missionId, snapshotId: snapshot.snapshotId,
    resultId: null, revisionId, hypothesisId, previousDecisionId: previous?.decisionId ?? null,
    previousRevisionId: head.previousRevisionId, proposedBy: head.attribution,
    original: history?.at(-2)?.evidenceState.state ?? initial.evidenceState.state, proposed: head.evidenceState.state,
    operatorId: operatorId.trim(), reason: reason.trim(), recordedAt: now, targetId, maxAgeDays,
  };
  return { ...data, disposition, decisionId: hashCanonicalValue({ ...data, disposition }) };
}

/** One latest eligible decision per target. Never infer label polarity from prose. */
export function measureCorrections(snapshot: MissionSnapshot) {
  const outcomes = snapshot.ledger.filter(r => r.kind === "verified-outcome");
  // Freeze the approval at first resolution. Later annotation must not erase a scored mistake.
  const decisions = new Map<string, MissionDecision[]>();
  for (const d of snapshot.decisions) {
    if (!d.hypothesisId) continue;
    const list = decisions.get(d.hypothesisId) ?? [];
    list.push(d);
    decisions.set(d.hypothesisId, list);
  }
  let helpful = 0, harmful = 0, operatorDeclared = 0, excluded = 0;
  const attribution = [];
  for (const decision of snapshot.decisions) {
    if (!decision.targetId || !decision.hypothesisId) continue;
    const { outcome } = resolveEffectiveOutcome(outcomes, decision.targetId);
    const label = outcome?.outcomeStatus === "verified-positive" ? "supported" :
      outcome?.outcomeStatus === "verified-negative" ? "contradicted" : null;
    const { original, proposed } = decision;
    const first = outcomes.find(o => o.targetId === decision.targetId && o.correction === null);
    const cutoff = Date.parse(first?.recordedAt ?? "");
    const effectiveApproval = decisions.get(decision.hypothesisId)?.filter(d =>
      (d.targetId === decision.targetId || (d.targetId === null && d.disposition !== "approve")) && Date.parse(d.recordedAt) < cutoff).at(-1);
    const eligible = decision.disposition === "approve" && effectiveApproval === decision && first && outcome && label &&
      Date.parse(outcome.recordedAt) >= cutoff &&
      (first.observedAt === null || Date.parse(first.observedAt) > Date.parse(decision.recordedAt)) &&
      (outcome.observedAt === null || Date.parse(outcome.observedAt) > Date.parse(decision.recordedAt)) &&
      (original === "supported" || original === "contradicted") &&
      (proposed === "supported" || proposed === "contradicted") && original !== proposed;
    if (!eligible) excluded++;
    else {
      if (outcome.verificationKind === "operator-declared") operatorDeclared++;
      if (proposed === label) helpful++;
      else harmful++;
    }
    attribution.push({ decisionId: decision.decisionId, outcomeId: outcome?.outcomeId ?? null,
      verification: outcome?.verificationKind ?? null, effect: !eligible ? "excluded" : proposed === label ? "helpful" : "harmful" });
  }
  return { helpful, harmful, net: helpful - harmful, scored: helpful + harmful, operatorDeclared, excluded, attribution };
}

/** Evaluate a recorded assessment decision change against the independently established outcome.
 * This is a retrospective correction measure, separate from prospective forecast calibration. */
export function assessmentDecisionLearning(decisions: readonly import("../contracts/assessment-cognition.ts").AssessmentCognitiveDecision[],
  ledger: readonly import("../contracts/knowledge.ts").KnowledgeLedgerRecord[]) {
  const initial = decisions.find(item => item.capabilityId === "cognition.hypothesize" && item.status === "accepted");
  const final = decisions.findLast(item => item.capabilityId === "cognition.verify" && item.status === "accepted");
  const prediction = ledger.find(item => item.kind === "prediction-record");
  const outcomes = ledger.filter((item): item is import("../contracts/knowledge.ts").VerifiedOutcomeRecord => item.kind === "verified-outcome" && item.targetId === prediction?.targetId);
  const outcome = prediction ? resolveEffectiveOutcome(outcomes, prediction.targetId).outcome : null;
  const truth = outcome?.verificationKind === "independently-established" ?
    outcome.outcomeStatus === "verified-positive" ? "conflicting" : outcome.outcomeStatus === "verified-negative" ? "consistent" : null : null;
  const eligible = !!initial && !!final && !!prediction && !!outcome && !!truth &&
    initial.recordedAt < outcome.recordedAt && (outcome.observedAt === null || initial.recordedAt < outcome.observedAt) &&
    final.recordedAt >= outcome.recordedAt && prediction.temporalIntegrity.mode === "prospective";
  const helpful = eligible && initial.parameters.conclusion !== truth && final.parameters.conclusion === truth;
  const harmful = eligible && initial.parameters.conclusion === truth && final.parameters.conclusion !== truth;
  return { eligible, helpful: Number(helpful), harmful: Number(harmful),
    unchanged: Number(eligible && initial.parameters.conclusion === final.parameters.conclusion),
    initial: initial?.parameters.conclusion ?? null, final: final?.parameters.conclusion ?? null,
    outcomeId: outcome?.outcomeId ?? null, predictionId: prediction?.predictionId ?? null };
}
