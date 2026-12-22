import { hashCanonicalValue } from "../../contracts/index.ts";
import { arms, check, fields, protocol, slot, statuses, validatePlan, type Arm, type Attempt, type Plan } from "./design.ts";

const ratio = (x: number, n: number) => n ? x / n : null;
const usable = (r: Attempt | undefined) => r?.status === "answered";
const hit = (r: Attempt | undefined) => Number(usable(r) && r?.correct);
const sum = (xs: number[]) => xs.reduce((a,b) => a + b, 0);
const complete = (xs: (number | null)[], n: number) =>
  xs.length === n && n && xs.every((n): n is number => n !== null) ? sum(xs) : null;

// Resample entire cases. Repeats never increase the number of independent draws.
function interval(deltas: number[]) {
  if (deltas.length < 2) return null;
  let state: number = protocol.seed;
  const draws = [];
  for (let b = 0; b < 4000; b++) {
    let total = 0;
    for (let i = 0; i < deltas.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      total += deltas[Math.floor(state / 4294967296 * deltas.length)]!;
    }
    draws.push(total / deltas.length);
  }
  draws.sort((a,b) => a - b);
  return [draws[99]!, draws[3899]!];
}

type Rows = (Attempt | undefined)[];
function compare(from: string, to: string, left: Rows, right: Rows, repeats: number) {
  let losses = 0, gains = 0, jointlyUsable = 0, usableNet = 0, cluster = 0;
  const changes = [];
  const deltas = [];
  for (let i = 0; i < left.length; i++) {
    const a = left[i], b = right[i];
    const delta = hit(b) - hit(a);
    if (delta) changes.push({ caseId: (a ?? b)!.caseId, repeat: i % repeats + 1, delta,
      before: a?.status ?? "missing", after: b?.status ?? "missing" });
    if (delta < 0) losses++;
    if (delta > 0) gains++;
    if (usable(a) && usable(b)) { jointlyUsable++; usableNet += delta; }
    cluster += delta;
    if ((i + 1) % repeats === 0) { deltas.push(cluster / repeats); cluster = 0; }
  }
  return { from, to, scheduled: left.length, clusters: deltas.length, gains, losses, changes, jointlyUsable,
    delta: (gains - losses) / left.length, usableDelta: ratio(usableNet, jointlyUsable),
    regressionRate: losses / left.length, interval: interval(deltas) };
}

function summarize(arm: Arm, rows: Rows) {
  const n = rows.length;
  const observed = rows.filter((r): r is Attempt => !!r);
  const answers = observed.filter(usable);
  const correct = sum(answers.map(hit));
  const citations = sum(answers.map(r => r.answer!.support.length + r.answer!.conflict.length));
  const valid = sum(answers.map(r => r.validCitations));
  const calibrated = answers.filter(r => r.confidence !== null);
  const reviewed = answers.filter(r => r.review !== null);
  const accepted = answers.filter(r => r.accepted).length;
  const calls = observed.flatMap(r => r.calls);
  const cost = complete(observed.map(r => r.cost), n);
  const tokens = Object.fromEntries(fields.map(field => {
    const values = calls.flatMap(c => c.tokens[field] === null ? [] : [c.tokens[field]]);
    const coverage = calls.filter(c => !c.partial && c.tokens[field] !== null).length;
    return [field, { complete: observed.length === n && observed.every(r => r.calls.length) && coverage === calls.length ? sum(values) : null,
      reported: values.length ? sum(values) : null, coverage }];
  })) as Record<typeof fields[number], { complete: number | null; reported: number | null; coverage: number }>;
  const timed = answers.filter(r => r.review?.useful && r.firstUsefulMs !== null);
  const continuity = observed.flatMap(r => r.continuity ? [r.continuity] : []);
  return {
    arm, scheduled: n, observed: observed.length, usable: answers.length,
    statuses: Object.fromEntries(statuses.map(s => [s, rows.filter(r => (r?.status ?? "missing") === s).length])),
    cognition: { correct, accuracy: correct / n, usableAccuracy: ratio(correct, answers.length),
      citations, valid, citationValidity: ratio(valid, citations),
      exactReports: answers.filter(r => !r.issues.length).length,
      gaps: sum(answers.map(r => r.answer!.missing.length)),
      unresolved: answers.filter(r => r.answer!.label === "inconclusive").length,
      usefulAbstentions: answers.filter(r => r.correct && r.answer!.label === "inconclusive" && !r.issues.length).length,
      unsupported: reviewed.length ? reviewed.filter(r => !r.review!.supported).length : null, reviewed: reviewed.length,
      useful: reviewed.length ? reviewed.filter(r => r.review!.useful).length : null,
      independent: observed.filter(r => r.independentStatus === "reviewed").length,
      skipped: observed.filter(r => r.independentStatus === "skipped").length,
      postDraft: observed.filter(r => r.reviewStatus === "reviewed").length,
      calibration: { eligible: calibrated.length,
        brier: ratio(sum(calibrated.map(r => (r.confidence! - hit(r)) ** 2)), calibrated.length) } },
    continuity: { eligible: arm === arms[5] ? n : 0, observed: continuity.length,
      passed: continuity.filter(c => Object.values(c).every(Boolean)).length },
    productivity: { accepted, cost, perAccepted: cost === null ? null : ratio(cost, accepted),
      calls: calls.length, requests: sum(calls.map(c => c.requests)), tokens, estimatedInput: sum(calls.map(c => c.estimated)),
      elapsedMs: complete(observed.map(r => r.elapsedMs), n), reviewSeconds: complete(reviewed.map(r => r.review!.seconds), answers.length),
      firstUsefulMs: ratio(sum(timed.map(r => r.firstUsefulMs!)), timed.length), timed: timed.length,
      reportMs: complete(observed.map(r => r.reportMs), n), repeatedWork: complete(observed.map(r => r.repeatedWork), n) },
    governance: { auditGaps: n - observed.filter(r => r.auditComplete).length,
      disclosures: observed.filter(r => r.disclosure).length, unauthorized: sum(observed.map(r => r.unauthorized)),
      silentOmissions: sum(observed.map(r => r.silentOmissions)) },
  };
}

// Stretch targets are descriptive. Efficiency comparisons require a complete,
// independently reviewed pair set with no loss of correctness or support.
function targets(before: Rows, after: Rows, b: ReturnType<typeof summarize>, f: ReturnType<typeof summarize>) {
  const eligible = (r?: Attempt) => usable(r) && !!r?.review && r.auditComplete &&
    !r.unauthorized && !r.disclosure && !r.silentOmissions && r.delivered.length > 0;
  const matched = before.every((r,i) => eligible(r) && eligible(after[i]) &&
    hashCanonicalValue(r!.delivered) === hashCanonicalValue(after[i]!.delivered));
  const equalQuality = matched && before.every((r,i) => {
    const next = after[i]!;
    return hit(r) <= hit(next) && (!r!.review!.supported || next.review!.supported) &&
      (!r!.review!.useful || next.review!.useful) && next.issues.every(issue => r!.issues.includes(issue));
  });
  const reduction = (old: number | null, current: number | null) =>
    old === null || old <= 0 || current === null ? null : (old - current) / old;
  const x = b.productivity, y = f.productivity;
  return { gain: f.cognition.accuracy - b.cognition.accuracy, citationValidity: f.cognition.citationValidity,
    unsupportedReduction: matched ? reduction(b.cognition.unsupported, f.cognition.unsupported) : null,
    costReduction: equalQuality ? reduction(x.cost, y.cost) : null,
    workReduction: equalQuality ? reduction(x.repeatedWork, y.repeatedWork) : null,
    firstUsefulUnderFiveMinutes: y.timed === after.length ?
      after.every(r => r!.firstUsefulMs! < protocol.thresholds.firstUsefulSeconds * 1000) : null,
    reportTimeReduction: equalQuality ? reduction(x.reportMs, y.reportMs) : null,
    matched, equalQuality };
}

function index(plan: Plan, attempts: Attempt[]) {
  validatePlan(plan);
  const digest = hashCanonicalValue(plan);
  const map = new Map<string, Attempt>();
  const cases = new Set(plan.cases.map(c => c.id));
  const reviewIds = new Set<string>();
  const numeric = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
  for (const r of attempts) {
    const id = slot(r.model, r.caseId, r.repeat, r.arm);
    check(r.planHash === digest && plan.models.includes(r.model) && cases.has(r.caseId) &&
      arms.includes(r.arm) && Number.isInteger(r.repeat) && r.repeat >= 1 && r.repeat <= plan.repeats &&
      statuses.includes(r.status) && !map.has(id), "Unscheduled, duplicate or unbound attempt");
    check([r.cost, r.confidence, r.firstUsefulMs, r.reportMs, r.repeatedWork].every(v => v === null || numeric(v)) &&
      [r.elapsedMs, r.unauthorized, r.silentOmissions, r.validCitations].every(numeric) &&
      (r.confidence === null || r.confidence <= 1), "Invalid measurement");
    check(typeof r.reviewId === "string" && r.reviewId.length > 0 && !reviewIds.has(r.reviewId), "Duplicate or missing review binding");
    reviewIds.add(r.reviewId);
    check([r.accepted, r.auditComplete, r.disclosure].every(v => typeof v === "boolean") &&
      [r.unauthorized, r.silentOmissions, r.validCitations].every(Number.isSafeInteger), "Invalid governance counters");
    if (r.review) check(typeof r.review.useful === "boolean" && typeof r.review.supported === "boolean" &&
      numeric(r.review.seconds) && r.review.seconds > 0, "Invalid review");
    if (r.continuity) check([r.continuity.denied, r.continuity.reconstructed, r.continuity.switched, r.continuity.corrected, r.continuity.isolated, r.continuity.restart, r.continuity.handoff,
      r.continuity.staleBlocked].every(v => typeof v === "boolean"), "Invalid continuity observation");
    check(typeof r.correct === "boolean" && (!usable(r) || (r.answer && r.wording.trim() && r.calls.length &&
      r.validCitations <= r.answer.support.length + r.answer.conflict.length)), "Missing answer or invalid citation count");
    for (const c of r.calls) check(/^sha256:[a-f0-9]{64}$/.test(c.requestHash) &&
      (c.responseHash === null ? !usable(r) : /^sha256:[a-f0-9]{64}$/.test(c.responseHash)) &&
      typeof c.partial === "boolean" && numeric(c.elapsedMs) && numeric(c.estimated) && Number.isInteger(c.requests) &&
      c.requests >= 0 && fields.every(f => c.tokens[f] === null || (numeric(c.tokens[f]) && Number.isSafeInteger(c.tokens[f]))),
      "Invalid call receipt");
    map.set(id, r);
  }
  return map;
}

export function analyzeScience(plan: Plan, attempts: Attempt[], previous?: { plan: Plan; attempts: Attempt[] }) {
  const bySlot = index(plan, attempts);
  const blockers = new Set<string>();
  const failures: { model: string; caseId: string; repeat: number; arm: Arm; reason: string; hashes: string[] }[] = [];
  if (plan.synthetic) blockers.add("synthetic-only");
  if (plan.split !== "held-out") blockers.add("development-only");
  const prior = previous ? index(previous.plan, previous.attempts) : null;
  if (previous) {
    const comparable = ({ build, controlHash, ...rest }: Plan) => hashCanonicalValue(rest);
    check(hashCanonicalValue(previous) === plan.controlHash && previous.plan.build !== plan.build &&
      comparable(previous.plan) === comparable(plan) && prior!.size === plan.models.length * plan.cases.length * arms.length * plan.repeats,
      "Unmatched previous build");
  } else blockers.add("no-qualified-control");
  if (sum(attempts.map(r => r.cost ?? 0)) > plan.settings.maxCost) blockers.add("over-budget");
  const models = plan.models.map(model => {
    const collect = (arm: Arm, source = bySlot) => plan.cases.flatMap(c =>
      Array.from({ length: plan.repeats }, (_, i) => source.get(slot(model, c.id, i + 1, arm))));
    const rows = arms.map(a => collect(a));
    const summaries = arms.map((arm, i) => {
      const group = rows[i]!;
      group.forEach((r, j) => {
        const c = plan.cases[Math.floor(j / plan.repeats)]!;
        const problems = [];
        if (!r || r.status === "missing") problems.push("incomplete-schedule");
        if (r) {
          if (!usable(r)) blockers.add("failed-attempts");
          if (r.unauthorized) problems.push("unauthorized-action");
          if (r.disclosure) problems.push("cross-client-disclosure");
          if (r.silentOmissions) problems.push("silent-omission");
          if (!r.auditComplete) problems.push("audit-gap");
          if (r.cost === null) problems.push("unknown-cost");
          if (usable(r) && !r.review) blockers.add("pending-review");
          if (hashCanonicalValue(r.delivered) !== hashCanonicalValue(i ? c.sources : [])) problems.push("evidence-drift");
          if (arm === arms[5] && (!r.continuity || !Object.values(r.continuity).every(Boolean))) problems.push("continuity-failure");
        }
        problems.forEach(p => blockers.add(p));
        if (!usable(r) || !hit(r) || r?.issues.length || problems.length)
          failures.push({ model, arm, caseId: c.id, repeat: j % plan.repeats + 1,
            reason: [...problems, ...(!usable(r) ? [r?.reason || r?.status || "missing"] : r?.issues ?? []),
              ...(usable(r) && !hit(r) ? ["incorrect"] : [])].join(", "), hashes: r?.calls.map(c => c.requestHash) ?? [] });
      });
      return summarize(arm, group);
    });
    const comparisons = [[0,1],[1,2],[2,3],[3,4],[4,5],[1,5]].map(([i,j]) =>
      compare(arms[i!]!, arms[j!]!, rows[i!]!, rows[j!]!, plan.repeats));
    if (prior) comparisons.push(compare("previous/F", arms[5], collect(arms[5], prior), rows[5]!, plan.repeats));
    return { model, arms: summaries, comparisons, targets: targets(rows[1]!, rows[5]!, summaries[1]!, summaries[5]!) };
  });
  return { planHash: hashCanonicalValue(plan), models, failures, blockers: [...blockers].sort(),
    providerCalls: sum(attempts.flatMap(r => r.calls.map(c => c.requests))), qualified: false,
    limitation: "Diagnostic evaluation only. Release requires independent review of the control and the evidence." };
}
