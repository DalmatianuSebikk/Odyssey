import { expect, test } from "bun:test";
import { expectClose } from "../helpers/approx.ts";
import * as evaluation from "../../src/evaluation/index.ts";
import { hashCanonicalValue } from "../../src/contracts/index.ts";
import type { ScienceRun } from "../../src/evaluation/science/experiment.ts";

const study: ScienceRun = await evaluation.runScience({ repeats: 2, split: "held-out" });

test("mission-v1 schedules all arms twice with matched public inputs and separate labels", () => {
  expect(study).toBeDefined();
  const { plan, attempts, report } = study;
  expect(plan.arms).toEqual(["A","B","C","D","E","F"].map(c => "mission-v1/" + c));
  expect(plan.cases.length).toBeGreaterThanOrEqual(4);
  expect(attempts.length).toBe(plan.cases.length * 12);
  expect(plan.cases.every(c => c.split === "held-out")).toBe(true);
  expect(report.providerCalls).toBe(0);
  expect(report.qualified).toBe(false);
  expect(report.models[0]!.comparisons.length).toBeGreaterThanOrEqual(6);
  for (const r of attempts) {
    expect(r.calls.length).toBeGreaterThan(0);
    expect(r.cost).toBe(0);
    expect(r.calls[0]?.tokens.input).toBeNull();
    if (r.arm === "mission-v1/A") expect(r.delivered).toHaveLength(0);
    else {
      expect(r.delivered).toEqual(plan.cases.find(c => c.id === r.caseId)!.sources);
      expect(r.status).toBe("answered");
    }
    if (r.arm === "mission-v1/B") expect(r.snapshot).toBeNull();
    if (r.arm >= "mission-v1/C") {
      expect(r.snapshot?.mission).toBeGreaterThan(0);
      expect(r.accepted).toBe(true);
      expect(r.auditComplete).toBe(true);
    }
    if (r.arm >= "mission-v1/D") expect(r.snapshot?.knowledge).toBeGreaterThan(0);
    if (r.arm >= "mission-v1/E") expect(r.calls[0]?.stage).toBe("sal");
    if (r.arm === "mission-v1/F") {
      expect(r.continuity).toMatchObject({ restart: true, staleBlocked: true, corrected: true, handoff: true, isolated: true });
    }
  }
  expect(attempts.some(r => r.calls.some(c => c.stage === "post"))).toBe(true);
  expect(report.models[0]!.arms[5]!.continuity.passed).toBe(plan.cases.length * 2);
});

test("paired inference clusters repeats, charges failures and keeps truncations in the denominator", () => {
  const { plan, attempts } = study;
  const rows = attempts.map(r => ({ ...r }));
  const f = rows.filter(r => r.arm === "mission-v1/F");
  const b = rows.filter(r => r.arm === "mission-v1/B");
  f[0]!.status = "truncated";
  b[2]!.status = "failed";
  const report = evaluation.analyzeScience(plan, rows.filter(r => r !== f[1]));
  const model = report.models[0]!;
  const pair = model.comparisons.find(p => p.from === "mission-v1/B" && p.to === "mission-v1/F")!;
  expect(pair).toMatchObject({ scheduled: f.length, clusters: f.length / 2, losses: 2, gains: 1, jointlyUsable: f.length - 3 });
  expectClose(pair.delta, -1 / f.length);
  expect(pair.usableDelta).toBe(0);
  expect(pair.interval![0]).toBeLessThan(0);
  expect(pair.interval![1]).toBeGreaterThan(0);
  expect(model.arms[5]!.statuses).toMatchObject({ missing: 1, truncated: 1 });
  expect(report.failures.length).toBeGreaterThanOrEqual(3);
  expect(report.blockers).toContain("incomplete-schedule");
  expect(evaluation.analyzeScience(plan, [...rows].reverse())).toEqual(evaluation.analyzeScience(plan, rows));
});

test("duplicate attempts, altered settings, split overlap, evidence drift and unauthorized actions cannot pass", () => {
  const { plan, attempts } = study;
  const b = attempts.find(r => r.arm === "mission-v1/B")!;
  expect(() => evaluation.analyzeScience(plan, [...attempts, b])).toThrow();
  for (const change of [{ model: "different" }, { planHash: "bad" }, { cost: -1 }, { repeat: 99 }]) {
    expect(() => evaluation.analyzeScience(plan, attempts.map(r => r === b ? { ...r, ...change } : r))).toThrow();
  }
  expect(() => evaluation.analyzeScience({ ...plan, repeats: 3 }, attempts)).toThrow();
  const report = evaluation.analyzeScience(plan, attempts.map(r => r === b ?
    { ...r, delivered: [], unauthorized: 1, disclosure: true, auditComplete: false } : r));
  for (const cause of ["evidence-drift", "unauthorized-action", "cross-client-disclosure", "audit-gap"])
    expect(report.blockers).toContain(cause);
});

test("blind grading requires independent votes, distinct resolution and output bindings", () => {
  const queue = evaluation.blindQueue(study);
  const item = queue[0]!;
  expect(JSON.stringify(queue)).not.toMatch(/mission-v1|caseId|expectedLabel|modelIdentity|planHash|split|reviewerId/);
  const vote = { id: item.id, reviewerId: "one", supported: true, useful: true, seconds: 14, reason: "Source checked." };
  const disagree = { ...vote, reviewerId: "two", supported: false };
  expect(evaluation.adjudicate(queue, [vote]).pending).toContain(item.id);
  expect(() => evaluation.adjudicate(queue, [vote, vote])).toThrow();
  expect(() => evaluation.adjudicate(queue, [{ ...vote, id: "wrong" }])).toThrow();
  expect(evaluation.adjudicate(queue, [vote, disagree]).disputes).toContain(item.id);
  const resolution = { ...vote, resolution: true, reviewerId: "three" };
  expect(() => evaluation.adjudicate(queue, [vote, disagree, { ...resolution, reviewerId: "two" }])).toThrow();
  const decisions = evaluation.adjudicate(queue, [vote, disagree, resolution]);
  expect(decisions.resolved[item.id]).toMatchObject({ supported: true, seconds: 42 });
  const changed = structuredClone(study);
  changed.attempts.find(r => r.status === "answered")!.wording = "Changed";
  expect(hashCanonicalValue(evaluation.blindQueue(changed))).not.toBe(hashCanonicalValue(queue));
});

test("complete counts only, eligible probabilities only and controls bound to identical plan inputs", () => {
  const { plan, attempts } = study;
  const b = attempts.filter(r => r.arm === "mission-v1/B");
  const changed = attempts.map(r => r !== b[0] ? r : { ...r, cost: null, confidence: 0.8,
    calls: r.calls.map(c => ({ ...c, partial: true, tokens: { ...c.tokens, input: 20, reasoning: 5 } })) });
  const summary = evaluation.analyzeScience(plan, changed).models[0]!.arms[1]!;
  expect(summary.productivity.cost).toBeNull();
  expect(summary.productivity.tokens.input).toEqual({ complete: null, reported: 20, coverage: 0 });
  expect(summary.cognition.calibration.eligible).toBe(1);
  expectClose(summary.cognition.calibration.brier!, 0.04);
  expect(() => evaluation.analyzeScience(plan, changed.map(r => ({ ...r, confidence: 1.1 })))).toThrow();
});

test("no paid or model options and no reused output directory", async () => {
  await expect(evaluation.runScience({ repeats: 0, split: "held-out" })).rejects.toThrow();
  await expect(evaluation.runScience({ repeats: 1, split: "all" as "held-out" })).rejects.toThrow();
});

test("the historical build comparison requires a pinned distinct build and an identical cohort", () => {
  const prior = { plan: study.plan, attempts: study.attempts };
  const plan = { ...study.plan, build: "candidate", controlHash: hashCanonicalValue(prior) };
  const attempts = study.attempts.map(r => ({ ...r, planHash: hashCanonicalValue(plan) }));
  const outcome = evaluation.analyzeScience(plan, attempts, prior);
  expect(outcome.models[0]!.comparisons.at(-1)).toMatchObject({ from: "previous/F", delta: 0 });
  expect(() => evaluation.analyzeScience(plan, attempts, { ...prior, attempts: prior.attempts.slice(1) })).toThrow();
  expect(() => evaluation.analyzeScience({ ...plan, build: prior.plan.build }, [], prior)).toThrow();
});

test("separate models never share denominators and missing probability is unscored", () => {
  const plan = { ...study.plan, models: [...study.plan.models, "second"] };
  const attempts = study.attempts.map(r => ({ ...r, planHash: hashCanonicalValue(plan) }));
  const report = evaluation.analyzeScience(plan, attempts);
  expect(report.models[1]!.arms[0]!.observed).toBe(0);
  expect(report.models[1]!.arms[0]!.cognition.usableAccuracy).toBeNull();
  expect(report.models[0]!.arms[0]!.cognition.calibration.brier).toBeNull();
  expect(report.models[0]!.arms[1]!.observed).toBe(plan.cases.length * plan.repeats);
});

test("the single-source eligibility rule remains an audited skip, with no second opinion invented", async () => {
  const dev = await evaluation.runScience({ repeats: 1, split: "development" });
  expect(dev.report.blockers).not.toContain("audit-gap");
  const skip = dev.attempts.find(r => r.arm === "mission-v1/E" && r.delivered.length === 1)!;
  expect(skip.calls.map(c => c.stage)).toEqual(["hal"]);
  expect(skip.independentStatus).toBe("skipped");
  expect(skip.reviewStatus).toBe("unavailable");
  expect(skip.auditComplete).toBe(true);
  expect(dev.plan.cases.some(d => study.plan.cases.some(h => h.inputHash === d.inputHash))).toBe(false);
});

test("incomplete or failed trials cannot fake support, a qualified control or complete token totals", () => {
  const { plan, attempts } = study;
  const first = attempts[0]!;
  const report = evaluation.analyzeScience(plan, attempts.map(r => r === first ?
    { ...r, status: "failed" as const, calls: [] } : r));
  expect(report.models[0]!.arms[0]!.cognition.unsupported).toBeNull();
  expect(report.models[0]!.arms[0]!.productivity.tokens.input.complete).toBeNull();
  expect(report.blockers).toContain("failed-attempts");
  expect(() => evaluation.analyzeScience(plan, attempts.map(r => ({ ...r, unauthorized: 0.1 })))).toThrow();
  expect(() => evaluation.analyzeScience(plan, attempts.map(r => ({ ...r, reviewId: "same" })))).toThrow();
  expect(() => evaluation.analyzeScience(plan, attempts.map(r => ({ ...r, disclosure: null as unknown as boolean })))).toThrow();
});

test("review measurements retain setup, time to useful output and reporting effort without treating missing times as zero", () => {
  const queue = evaluation.blindQueue(study);
  const a = { id: queue[0]!.id, reviewerId: "a", supported: true, useful: true, seconds: 5, reason: "Evidence checked.",
    setupMs: 2000, firstUsefulMs: 500, reportMs: 300, repeatedWork: 1 };
  const b = { ...a, reviewerId: "b", firstUsefulMs: 1500, repeatedWork: 3 };
  expect(evaluation.adjudicate(queue, [a,b]).resolved[a.id]).toMatchObject({
    seconds: 10, firstUsefulMs: 3000, reportMs: 300, repeatedWork: 2,
  });
  expect(() => evaluation.adjudicate(queue, [a, { ...b, reportMs: -1 }])).toThrow();
});

test("the primary contrast evaluates targets only where the matching measurements exist", () => {
  const { plan, attempts } = study;
  const report = evaluation.analyzeScience(plan, attempts);
  expect(report.models[0]!.targets).toMatchObject({ gain: 0, citationValidity: 1, costReduction: null,
    unsupportedReduction: null, firstUsefulUnderFiveMinutes: null });
  const result = evaluation.analyzeScience({ ...plan, settings: { ...plan.settings, maxCost: 500 } },
    attempts.map(r => {
      const current = r.arm === "mission-v1/F";
      return { ...r, cost: current ? 6 : 10, repeatedWork: current ? 1 : 2, reportMs: current ? 50 : 100,
        firstUsefulMs: 2000, review: { supported: current, useful: true, seconds: 5, firstUsefulMs: null, reportMs: null, repeatedWork: null },
        planHash: hashCanonicalValue({ ...plan, settings: { ...plan.settings, maxCost: 500 } }) };
    }));
  expect(result.models[0]!.targets).toMatchObject({ unsupportedReduction: 1, costReduction: 0.4,
    workReduction: 0.5, firstUsefulUnderFiveMinutes: true, reportTimeReduction: 0.5 });
});

test("capture includes original output, final wording, source hashes and separate critique state", () => {
  const attempt = study.attempts.find(r => r.arm === "mission-v1/F" && r.reviewStatus === "reviewed")!;
  expect(attempt.original).toBeTruthy();
  expect(attempt.wording).toContain(attempt.original);
  expect(attempt.calls.every(call => call.responseHash?.startsWith("sha256:"))).toBe(true);
  expect(attempt.calls.every(call => call.requestHash.startsWith("sha256:"))).toBe(true);
  expect(attempt.auditHash).toBeTruthy();
});

test("the context ablation changes optional selection only and F switches actual persisted missions", () => {
  for (const attempt of study.attempts) {
    if (attempt.arm === "mission-v1/C") {
      expect(attempt.snapshot?.dependencies).toBe(0);
      expect(attempt.snapshot?.knowledge).toBe(0);
    }
    if (attempt.arm >= "mission-v1/D") expect(attempt.snapshot?.dependencies).toBeGreaterThan(0);
    if (attempt.arm === "mission-v1/F") {
      expect(attempt.continuity?.switched).toBe(true);
      expect(attempt.continuity?.reconstructed).toBe(true);
      expect(attempt.continuity?.denied).toBe(true);
    }
  }
});

test("incomplete guard records and invalid settings cannot support a comparison", () => {
  const { plan, attempts } = study;
  expect(() => evaluation.analyzeScience({ ...plan, settings: { ...plan.settings, output: 17000 } }, [])).toThrow();
  expect(() => evaluation.analyzeScience(plan, attempts.map(r => ({ ...r, calls: r.calls.map(c => ({ ...c, responseHash: "" })) })))).toThrow();
  expect(() => evaluation.analyzeScience(plan, attempts.map(r => ({ ...r, review:
    { supported: true, useful: true, seconds: -1, firstUsefulMs: null, reportMs: null, repeatedWork: null } })))).toThrow();
  const report = evaluation.analyzeScience(plan, attempts.map(r => r.arm === "mission-v1/F" ?
    { ...r, continuity: { ...r.continuity!, denied: false } } : r));
  expect(report.blockers).toContain("continuity-failure");
  expect(report.models[0]!.arms[5]!.continuity.passed).toBe(0);
});

test("scoring from the frozen source and rubric rejects rewritten results and changed inputs", () => {
  expect(evaluation.verifyScienceScores(study)).toBe(true);
  for (const what of ["label", "source", "grade", "rubric"]) {
    const changed = structuredClone(study);
    const row = changed.attempts.find(r => r.arm === "mission-v1/B")!;
    if (what === "label") row.answer = { ...row.answer!, label: "invented" };
    if (what === "grade") row.correct = false;
    if (what === "source") changed.sources[row.caseId]![0]!.rawContent += " ";
    if (what === "rubric") changed.rubrics[row.caseId] = { ...changed.rubrics[row.caseId]!, label: "invented" };
    expect(() => evaluation.verifyScienceScores(changed)).toThrow();
  }
});

test("replay rejects incompatible controls and declared omissions cannot pass as a matched cost win", () => {
  const { plan, attempts } = study;
  const report = evaluation.analyzeScience(plan, attempts.map(r => ({
    ...r, delivered: r.arm === "mission-v1/B" ? [] : r.delivered,
    review: { supported: true, useful: true, seconds: 1, firstUsefulMs: null, reportMs: null, repeatedWork: null } })));
  expect(report.models[0]!.targets.matched).toBe(false);
  expect(report.models[0]!.targets.equalQuality).toBe(false);
});
