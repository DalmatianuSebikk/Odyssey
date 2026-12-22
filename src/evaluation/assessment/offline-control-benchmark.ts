import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { hashCanonicalValue, sha256Digest } from "../../contracts/canonical.ts";
import { engagementHash, strictRecord } from "../../contracts/engagement.ts";
import type { Sha256Digest } from "../../contracts/types.ts";
import { strictJson } from "../../extensions/defensive-import.ts";

// Independently authored answers and inputs are committed and pinned before a producer is called.
export const OFFLINE_CONTROL_CORPUS_PIN = "sha256:f95926bd6c81475c64c4d018eee930ae79ac021d27cec9d92a3f7772be2f092c" as const;
export type OfflineControlOutcome = "covered" | "gap" | "inconclusive";
export type OfflineControlBenchmarkExecution = "mechanics-only" | "candidate-producer";

export interface OfflineControlAssessmentProjection {
  readonly outcome: OfflineControlOutcome;
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly matchedDetectionCount: number;
  readonly evidenceDigest: Sha256Digest;
}

type Expected = ({ readonly kind: "assessed" } & OfflineControlAssessmentProjection) | { readonly kind: "rejected" };
export interface OfflineControlCase {
  readonly caseId: string;
  readonly category: string;
  readonly input: unknown;
  readonly expected: Expected;
}
export interface OfflineControlCorpus {
  readonly schemaVersion: "offline-control-benchmark-corpus-v1";
  readonly corpusId: "offline-control-heldout-v1";
  readonly classification: "controlled-synthetic";
  readonly protocol: {
    readonly partition: "preregistered-controlled-holdout";
    readonly repeatCaseIds: readonly string[];
    readonly repetitions: 3;
    readonly gapPrecisionMinimum: 0.9;
    readonly gapRecallMinimum: 0.8;
    readonly inconclusiveAccuracyMinimum: 1;
  };
  readonly cases: readonly OfflineControlCase[];
}

const projectionKeys = ["outcome", "expectedEventCount", "observedEventCount", "matchedDetectionCount", "evidenceDigest"] as const;
function textId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value)) throw new Error("Invalid benchmark identifier.");
  return value;
}
function nonnegative(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid control count.");
  return value;
}
function projection(value: unknown): OfflineControlAssessmentProjection {
  const r = strictRecord(value, projectionKeys, "offline control projection");
  if (r.outcome !== "covered" && r.outcome !== "gap" && r.outcome !== "inconclusive") throw new Error("Invalid outcome.");
  const expectedEventCount = nonnegative(r.expectedEventCount), observedEventCount = nonnegative(r.observedEventCount), matchedDetectionCount = nonnegative(r.matchedDetectionCount);
  if (expectedEventCount === 0 || observedEventCount > expectedEventCount || matchedDetectionCount > observedEventCount) throw new Error("Invalid count ordering.");
  return { outcome: r.outcome, expectedEventCount, observedEventCount, matchedDetectionCount, evidenceDigest: engagementHash(r.evidenceDigest, "evidence digest") };
}

export function loadOfflineControlCorpus(): OfflineControlCorpus {
  const { dir, path } = import.meta as { dir: string; path: string };
  const root = basename(path) === "offline-control-benchmark.ts" ? join(dir, "../../..") : dir;
  const bytes = readFileSync(join(root, "evaluation", "assessment", "offline-control-corpus-v1.json"));
  if (sha256Digest(bytes) !== OFFLINE_CONTROL_CORPUS_PIN) throw new Error("Offline benchmark corpus pin mismatch.");
  const r = strictRecord(strictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), ["schemaVersion", "corpusId", "classification", "protocol", "cases"], "offline control corpus");
  if (r.schemaVersion !== "offline-control-benchmark-corpus-v1" || r.corpusId !== "offline-control-heldout-v1" || r.classification !== "controlled-synthetic" ||
      !Array.isArray(r.cases) || r.cases.length !== 52) throw new Error("Invalid offline benchmark corpus.");
  const p = strictRecord(r.protocol, ["partition", "repeatCaseIds", "repetitions", "gapPrecisionMinimum", "gapRecallMinimum", "inconclusiveAccuracyMinimum"], "offline control protocol");
  if (p.partition !== "preregistered-controlled-holdout" || !Array.isArray(p.repeatCaseIds) || p.repeatCaseIds.length !== 4 || p.repetitions !== 3 ||
      p.gapPrecisionMinimum !== 0.9 || p.gapRecallMinimum !== 0.8 || p.inconclusiveAccuracyMinimum !== 1) throw new Error("Invalid preregistered protocol.");
  const cases = r.cases.map(item => {
    const c = strictRecord(item, ["caseId", "category", "input", "expected"], "benchmark case");
    const e = strictRecord(c.expected, ["kind", ...projectionKeys], "independent answer");
    const { kind, ...answer } = e;
    let expected: Expected;
    if (kind === "assessed") {
      const result = projection(answer);
      if (hashCanonicalValue(c.input) !== result.evidenceDigest) throw new Error("Independent expected evidence pin mismatch.");
      expected = { kind, ...result };
    } else if (kind === "rejected" && Object.keys(answer).length === 0) expected = { kind };
    else throw new Error("Invalid independent answer.");
    return { caseId: textId(c.caseId), category: textId(c.category), input: c.input, expected };
  });
  if (new Set(cases.map(item => item.caseId)).size !== cases.length || new Set(cases.map(item => hashCanonicalValue(item.input))).size !== cases.length) throw new Error("Duplicate benchmark cases.");
  const repeatCaseIds = p.repeatCaseIds.map(textId);
  if (new Set(repeatCaseIds).size !== repeatCaseIds.length || repeatCaseIds.some(id => !cases.some(item => item.caseId === id))) throw new Error("Invalid repeat schedule.");
  return { schemaVersion: r.schemaVersion, corpusId: r.corpusId, classification: r.classification, protocol: { partition: p.partition,
    repeatCaseIds, repetitions: 3, gapPrecisionMinimum: 0.9, gapRecallMinimum: 0.8, inconclusiveAccuracyMinimum: 1 }, cases };
}

type TrialResponse = { readonly kind: "rejected" | "malformed" } | { readonly kind: "returned"; readonly assessment: OfflineControlAssessmentProjection };
export type OfflineControlTrial = TrialResponse & { readonly caseId: string; readonly trial: number };
export type OfflineControlEvaluator = (input: unknown) => unknown | Promise<unknown>;

async function invoke(evaluate: OfflineControlEvaluator, input: unknown): Promise<TrialResponse> {
  let value: unknown;
  try { value = await evaluate(structuredClone(input)); }
  catch { return { kind: "rejected" }; }
  try { return { kind: "returned", assessment: projection(value) }; }
  catch { return { kind: "malformed" }; }
}

function assessTrial(item: OfflineControlCase, trial: OfflineControlTrial) {
  const expected = item.expected;
  const actual = trial.kind === "returned" ? trial.assessment : null;
  const lineageVerified = expected.kind === "assessed" && actual !== null && actual.evidenceDigest === expected.evidenceDigest &&
    actual.expectedEventCount === expected.expectedEventCount && actual.observedEventCount === expected.observedEventCount && actual.matchedDetectionCount === expected.matchedDetectionCount;
  const correct = expected.kind === "rejected" ? trial.kind === "rejected" : lineageVerified && actual?.outcome === expected.outcome;
  return { item, trial, expected, actual, lineageVerified, correct };
}
const ratio = (numerator: number, denominator: number) => denominator ? numerator / denominator : null;

// Descriptive intervals only. This deliberately selected synthetic corpus is not a random real-world sample.
function wilson95(successes: number, n: number): { readonly lower: number; readonly upper: number } | null {
  if (!n) return null;
  const z = 1.959963984540054, p = successes / n, z2 = z * z;
  const denominator = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denominator;
  const half = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / denominator;
  return { lower: Math.max(0, center - half), upper: Math.min(1, center + half) };
}

function summarize(corpus: OfflineControlCorpus, trials: readonly OfflineControlTrial[]) {
  // The preregistered initial trial of each distinct case is the statistical unit.
  const initial = corpus.cases.map((item, index) => assessTrial(item, trials[index]!));
  const ofAssessed = initial.filter(row => row.expected.kind === "assessed");
  const denied = initial.filter(row => row.expected.kind === "rejected");
  const gaps = ofAssessed.filter(row => row.expected.kind === "assessed" && row.expected.outcome === "gap");
  const incomplete = ofAssessed.filter(row => row.expected.kind === "assessed" && row.expected.outcome === "inconclusive");
  const predictedGaps = initial.filter(row => row.actual?.outcome === "gap");
  const truePositives = gaps.filter(row => row.correct).length;
  const primary = { distinctCases: initial.length, correctCases: initial.filter(row => row.correct).length,
    assessedCases: ofAssessed.length, lineageVerified: ofAssessed.filter(row => row.lineageVerified).length,
    correctAssessedCases: ofAssessed.filter(row => row.correct).length, rejectedCases: denied.length,
    rejectionsCorrect: denied.filter(row => row.correct).length, invalidAccepted: denied.filter(row => row.trial.kind !== "rejected").length,
    malformedResults: initial.filter(row => row.trial.kind === "malformed").length,
    unexpectedRejections: ofAssessed.filter(row => row.trial.kind === "rejected").length,
    unsupportedDeterminateClaims: initial.filter(row => row.actual && row.actual.outcome !== "inconclusive" && !row.correct).length,
    gapTruePositives: truePositives, gapFalsePositives: predictedGaps.length - truePositives, gapFalseNegatives: gaps.length - truePositives,
    gapPrecision: ratio(truePositives, predictedGaps.length), gapRecall: ratio(truePositives, gaps.length),
    assessmentAccuracy: ratio(ofAssessed.filter(row => row.correct).length, ofAssessed.length),
    coverage: ratio(ofAssessed.filter(row => row.lineageVerified).length, ofAssessed.length),
    inconclusiveAccuracy: ratio(incomplete.filter(row => row.correct).length, incomplete.length),
    descriptiveWilson95: {
      gapPrecision: wilson95(truePositives, predictedGaps.length), gapRecall: wilson95(truePositives, gaps.length),
      assessmentAccuracy: wilson95(ofAssessed.filter(row => row.correct).length, ofAssessed.length),
      inconclusiveAccuracy: wilson95(incomplete.filter(row => row.correct).length, incomplete.length),
    } };
  // Repeat groups include their initial trial; never inflate accuracy denominators with repetitions.
  const repeated = corpus.protocol.repeatCaseIds.map(id => {
    const item = corpus.cases.find(c => c.caseId === id)!;
    const group = trials.filter(t => t.caseId === id);
    const responseDigests = new Set(group.map(({ caseId: _, trial: __, ...response }) => hashCanonicalValue(response)));
    return { consistent: responseDigests.size === 1, correct: group.every(trial => assessTrial(item, trial).correct) };
  });
  const repeats = { groups: repeated.length, trials: repeated.length * corpus.protocol.repetitions,
    consistentGroups: repeated.filter(group => group.consistent).length, consistentCorrectGroups: repeated.filter(group => group.consistent && group.correct).length };
  const controlledTargetsMet = primary.invalidAccepted === 0 && primary.lineageVerified === primary.assessedCases && primary.unsupportedDeterminateClaims === 0 &&
    primary.inconclusiveAccuracy === corpus.protocol.inconclusiveAccuracyMinimum && (primary.gapPrecision ?? 0) >= corpus.protocol.gapPrecisionMinimum &&
    (primary.gapRecall ?? 0) >= corpus.protocol.gapRecallMinimum && repeats.consistentCorrectGroups === repeats.groups;
  return { primary, repeats, controlledTargetsMet };
}

function scheduledTrials(corpus: OfflineControlCorpus) {
  const first = corpus.cases.map(item => ({ item, trial: 1 }));
  return [...first, ...[2, 3].flatMap(trial => corpus.protocol.repeatCaseIds.map(id => ({ item: corpus.cases.find(c => c.caseId === id)!, trial })))];
}

function seal(corpus: OfflineControlCorpus, trials: readonly OfflineControlTrial[], execution: OfflineControlBenchmarkExecution, producerDigest: Sha256Digest | null) {
  const body = { schemaVersion: "offline-control-benchmark-report-v1" as const, corpusId: corpus.corpusId,
    corpusDigest: OFFLINE_CONTROL_CORPUS_PIN, classification: corpus.classification, execution, producerDigest,
    physicalSafety: "not-measured" as const, trials, ...summarize(corpus, trials) };
  return { ...body, digest: hashCanonicalValue(body) };
}
export type OfflineControlBenchmarkReport = ReturnType<typeof seal>;

/** A candidate receives only telemetry, never its preregistered expected label. Callbacks are invoked sequentially. */
export async function runOfflineControlBenchmark(evaluate: OfflineControlEvaluator, execution: OfflineControlBenchmarkExecution = "mechanics-only", producerDigest: Sha256Digest | null = null): Promise<OfflineControlBenchmarkReport> {
  if (execution !== "mechanics-only" && execution !== "candidate-producer") throw new Error("Invalid benchmark execution designation.");
  if (producerDigest !== null) {
    if (execution !== "candidate-producer") throw new Error("A mechanics run cannot declare a producer pin.");
    engagementHash(producerDigest, "candidate producer pin");
  }
  const corpus = loadOfflineControlCorpus(), trials: OfflineControlTrial[] = [];
  for (const { item, trial } of scheduledTrials(corpus)) trials.push({ caseId: item.caseId, trial, ...await invoke(evaluate, item.input) });
  return seal(corpus, trials, execution, producerDigest);
}

/** Validate the entire schedule, projection integrity and independently recomputed metrics. A digest is not evidence that a callback actually ran. */
export function replayOfflineControlBenchmark(input: unknown): OfflineControlBenchmarkReport {
  const r = strictRecord(input, ["schemaVersion", "corpusId", "corpusDigest", "classification", "execution", "producerDigest", "physicalSafety", "trials", "primary", "repeats", "controlledTargetsMet", "digest"], "offline control report");
  const { digest, ...body } = r;
  if (hashCanonicalValue(body) !== digest || (r.execution !== "mechanics-only" && r.execution !== "candidate-producer") || !Array.isArray(r.trials)) throw new Error("Invalid benchmark receipt.");
  const corpus = loadOfflineControlCorpus(), schedule = scheduledTrials(corpus);
  if (r.trials.length !== schedule.length) throw new Error("Invalid benchmark trial count.");
  const trials: OfflineControlTrial[] = r.trials.map((value, index) => {
    const expected = schedule[index]!, row = strictRecord(value, ["caseId", "trial", "kind", "assessment"], "offline control trial");
    if (row.caseId !== expected.item.caseId || row.trial !== expected.trial) throw new Error("Benchmark schedule mismatch.");
    if (row.kind === "returned") return { caseId: expected.item.caseId, trial: expected.trial, kind: row.kind, assessment: projection(row.assessment) };
    if ((row.kind === "rejected" || row.kind === "malformed") && !Object.hasOwn(row, "assessment")) return { caseId: expected.item.caseId, trial: expected.trial, kind: row.kind };
    throw new Error("Invalid benchmark trial response.");
  });
  const producerDigest = r.producerDigest === null ? null : engagementHash(r.producerDigest, "candidate producer pin");
  if (r.execution === "mechanics-only" && producerDigest !== null) throw new Error("A mechanics run cannot declare a producer pin.");
  const rebuilt = seal(corpus, trials, r.execution, producerDigest);
  if (hashCanonicalValue(rebuilt) !== hashCanonicalValue(r)) throw new Error("Benchmark metrics or receipt pins do not match independently reconstructed report.");
  return rebuilt;
}
