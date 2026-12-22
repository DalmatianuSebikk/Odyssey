import { hashCanonicalValue, type EvidenceCitation } from "../contracts/index.ts";
import type { RunInspectionView } from "../monolith/index.ts";

export interface ReportRubric {
  readonly caseId: string;
  readonly repeat: number;
  readonly expectedLabel: string;
  readonly requiredSupport: readonly EvidenceCitation[];
  readonly requiredContrary: readonly EvidenceCitation[];
  readonly requiredLimitations: readonly string[];
  readonly requiredGapCodes: readonly string[];
}

function includesAll<T>(actual: readonly T[], required: readonly T[]) {
  const values = new Set(actual.map(value => hashCanonicalValue(value)));
  return required.every(value => values.has(hashCanonicalValue(value)));
}

// Grade completed local reports only. A case rubric and a total price from the
// external accounting ledger are never made part of a provider request.
export function scoreReport(view: RunInspectionView, rubric: ReportRubric, cost: number | null): ReportTrial {
  const result = view.acceptedResults[0];
  const draft = result?.draft;
  const { domainId, domainRevision, dcsVersion, questionId, objective } = view.run.pinned;
  const evidence = view.evidence.map(e => hashCanonicalValue({
    source: e.provenance.sourceId, revision: e.provenance.sourceRevision, kind: e.artifactKind,
    content: e.contentHash, relationships: e.provenance.relationships,
  })).sort();
  const unavailable = view.unsupportedRepresentations.map(r => [r.sourceId, r.artifactKind, r.mediaType]).sort();
  const { caseId, repeat, ...criteria } = rubric;
  return {
    caseId, repeat, cost, model: result?.modelIdentity ?? "",
    inputHash: hashCanonicalValue({ domainId, domainRevision, dcsVersion, questionId,
      objective: objective ?? view.mission.objective, criteria }),
    evidenceHash: hashCanonicalValue({ evidence, unavailable }),
    complete: view.run.state === "completed" && view.acceptedResults.length === 1 && !!draft &&
      result?.status === "accepted" && (!result.postReview || ["reviewed", "skipped"].includes(result.postReview.status)),
    correct: draft?.domainLabel === rubric.expectedLabel,
    supported: result?.domainSupport?.supported === true && includesAll(draft?.supportingCitations ?? [], rubric.requiredSupport),
    contraryRetained: includesAll(draft?.contradictoryCitations ?? [], rubric.requiredContrary),
    limitationsRetained: includesAll(draft?.limitations ?? [], rubric.requiredLimitations) &&
      includesAll(draft?.missingPrerequisites.map(p => p.code) ?? [], rubric.requiredGapCodes),
  };
}

/** Adjudicated *after* generation. Never import labels into the context compiler. */
const dimensions = ["correct", "supported", "contraryRetained", "limitationsRetained"] as const;
export type ReportTrial = Readonly<Record<typeof dimensions[number], boolean> & {
  caseId: string; repeat: number; inputHash: string; evidenceHash: string; model: string;
  complete: boolean; cost: number | null;
}>;

function valid(row: ReportTrial) {
  return row && [row.caseId, row.inputHash, row.evidenceHash, row.model].every(v => typeof v === "string" && v.trim()) &&
    Number.isSafeInteger(row.repeat) && row.repeat >= 1 && row.complete === true &&
    dimensions.every(k => typeof row[k] === "boolean");
}
const key = (r: ReportTrial) => JSON.stringify([r.caseId, r.repeat]);

function scores(rows: readonly ReportTrial[]) {
  const total = rows.reduce((sum, r) => r.cost !== null && Number.isFinite(r.cost) && r.cost >= 0 ? sum + r.cost : NaN, 0);
  return {
    cost: Number.isFinite(total) ? total : null,
    rates: Object.fromEntries(dimensions.map(k => [k, rows.filter(r => r[k]).length / rows.length])),
    passRate: rows.filter(r => dimensions.every(k => r[k])).length / rows.length,
  };
}

export function compareMatchedReports(baseline: readonly ReportTrial[], candidate: readonly ReportTrial[]) {
  const invalid = (reason: string) => ({
    eligible: false, reason, pairs: 0, improvements: null, regressions: null, regressionRate: null,
    baseline: null, candidate: null, changes: [],
  });
  if (!Array.isArray(baseline) || !Array.isArray(candidate) || !baseline.length ||
      baseline.length !== candidate.length || !baseline.every(valid) || !candidate.every(valid))
    return invalid("Incomplete or invalid trial set.");
  const byKey = new Map(candidate.map(r => [key(r), r]));
  if (new Set(baseline.map(key)).size !== baseline.length || byKey.size !== candidate.length)
    return invalid("Duplicate trial.");
  const changes = [];
  for (const before of baseline) {
    const after = byKey.get(key(before));
    if (!after || after.inputHash !== before.inputHash || after.model !== before.model ||
        after.evidenceHash !== before.evidenceHash) return invalid("Unmatched case, repeat, model, input or evidence.");
    const lost = dimensions.filter(k => before[k] && !after[k]);
    const gained = dimensions.filter(k => !before[k] && after[k]);
    if (lost.length || gained.length) changes.push({ caseId: before.caseId, repeat: before.repeat, lost, gained });
  }
  const regressions = changes.filter(c => c.lost.length).length;
  const improvements = changes.filter(c => c.gained.length && !c.lost.length).length;
  const a = scores(baseline);
  const b = scores(candidate);
  const reason = regressions ? "Quality regression." : a.cost === null || b.cost === null ? "Cost unavailable."
    : b.cost >= a.cost ? "No cost reduction." : null;
  return { eligible: reason === null, reason, pairs: baseline.length, baseline: a, candidate: b,
    improvements, regressions, regressionRate: regressions / baseline.length, changes };
}
