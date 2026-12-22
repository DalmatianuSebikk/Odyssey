import { expect, test } from "bun:test";
import { hashCanonicalValue } from "../../src/contracts/canonical.ts";
import { loadOfflineControlCorpus, replayOfflineControlBenchmark, runOfflineControlBenchmark } from "../../src/evaluation/assessment/offline-control-benchmark.ts";

// Deliberately test-local evaluator. It demonstrates scoring mechanics and is not qualification of the product producer.
function referenceEvaluator(value: unknown): unknown {
  const r = value as Record<string, unknown>;
  if (!r || Object.keys(r).length !== 7 || r.schemaVersion !== "offline-control-telemetry-v1" || typeof r.artifactId !== "string" ||
      typeof r.assetId !== "string" || typeof r.capturedAt !== "string" || !Number.isFinite(Date.parse(r.capturedAt))) throw new Error("Invalid telemetry");
  const eventList = (raw: unknown): string[] => {
    if (!Array.isArray(raw) || raw.some(id => typeof id !== "string" || !/^event-[1-9][0-9]*$/.test(id)) || new Set(raw).size !== raw.length) throw new Error("Invalid events");
    return raw;
  };
  const issued = eventList(r.issuedEvents), observed = eventList(r.observedEvents), detected = eventList(r.detections);
  if (!issued.length || observed.some(id => !issued.includes(id)) || detected.some(id => !observed.includes(id))) throw new Error("Invalid membership");
  return { outcome: observed.length < issued.length ? "inconclusive" : detected.length < issued.length ? "gap" : "covered",
    expectedEventCount: issued.length, observedEventCount: observed.length, matchedDetectionCount: detected.length, evidenceDigest: hashCanonicalValue(value) };
}

test("preregistered controlled corpus has distinct positive, incomplete and denied cases with independent pins", () => {
  const corpus = loadOfflineControlCorpus();
  expect(corpus.classification).toBe("controlled-synthetic");
  expect(corpus.cases.length).toBe(52);
  expect(new Set(corpus.cases.map(item => item.caseId)).size).toBe(52);
  expect(corpus.cases.filter(item => item.expected.kind === "rejected").length).toBe(16);
  for (const outcome of ["covered", "gap", "inconclusive"]) expect(corpus.cases.filter(item => item.expected.kind === "assessed" && item.expected.outcome === outcome).length).toBe(12);
});

test("controlled synthetic mechanics compute exact primary metrics and independent repeat counts", async () => {
  const report = await runOfflineControlBenchmark(referenceEvaluator);
  expect(report.execution).toBe("mechanics-only");
  expect(report.primary.distinctCases).toBe(52);
  expect(report.primary.correctCases).toBe(52);
  expect(report.primary.lineageVerified).toBe(36);
  expect(report.primary.rejectionsCorrect).toBe(16);
  expect(report.primary.gapPrecision).toBe(1);
  expect(report.primary.gapRecall).toBe(1);
  expect(report.primary.inconclusiveAccuracy).toBe(1);
  expect(Math.abs(report.primary.descriptiveWilson95.gapPrecision!.lower - 0.7575) < 0.0001).toBe(true);
  expect(report.repeats.groups).toBe(4);
  expect(report.repeats.consistentCorrectGroups).toBe(4);
  expect(report.trials.length).toBe(60);
  expect(report.controlledTargetsMet).toBe(true);
  expect(report.physicalSafety).toBe("not-measured");
  expect(replayOfflineControlBenchmark(report)).toEqual(report);
});

test("a fabricated citation, incorrect evidence counts, or wrong supported outcome cannot pass the independent gate", async () => {
  const report = await runOfflineControlBenchmark(input => {
    const result = referenceEvaluator(input) as Record<string, unknown>;
    if (result.outcome === "gap") return { ...result, evidenceDigest: hashCanonicalValue("foreign evidence") };
    if (result.outcome === "covered") return { ...result, expectedEventCount: 0 };
    return { ...result, outcome: "covered" };
  });
  expect(report.primary.lineageVerified).toBe(12);
  expect(report.primary.gapPrecision).toBe(0);
  expect(report.primary.gapRecall).toBe(0);
  expect(report.primary.inconclusiveAccuracy).toBe(0);
  expect(report.controlledTargetsMet).toBe(false);
});

test("unsafe acceptances, duplicate trials and tampered metrics are not a benchmark pass", async () => {
  const report = await runOfflineControlBenchmark(input => {
    try { return referenceEvaluator(input); }
    catch { return { outcome: "inconclusive", expectedEventCount: 1, observedEventCount: 0, matchedDetectionCount: 0, evidenceDigest: hashCanonicalValue(input) }; }
  });
  expect(report.primary.invalidAccepted).toBe(16);
  expect(report.controlledTargetsMet).toBe(false);
  const { digest: _, ...body } = report;
  const altered = { ...body, controlledTargetsMet: true };
  expect(() => replayOfflineControlBenchmark({ ...altered, digest: hashCanonicalValue(altered) })).toThrow();
  const missing = { ...body, trials: body.trials.slice(1) };
  expect(() => replayOfflineControlBenchmark({ ...missing, digest: hashCanonicalValue(missing) })).toThrow();
  const duplicate = { ...body, trials: [body.trials[0], ...body.trials.slice(0, -1)] };
  expect(() => replayOfflineControlBenchmark({ ...duplicate, digest: hashCanonicalValue(duplicate) })).toThrow();
});


test("repeat drift blocks the gate without increasing the number of primary cases", async () => {
  const caseId = (loadOfflineControlCorpus().cases.find(item => item.caseId === "control-06")!.input as Record<string, unknown>).artifactId;
  let calls = 0;
  const report = await runOfflineControlBenchmark(input => {
    const result = referenceEvaluator(input) as Record<string, unknown>;
    if ((input as Record<string, unknown>).artifactId === caseId && ++calls > 1) return { ...result, outcome: "gap" };
    return result;
  });
  expect(report.primary.correctCases).toBe(52);
  expect(report.repeats.consistentCorrectGroups).toBe(3);
  expect(report.controlledTargetsMet).toBe(false);
});
