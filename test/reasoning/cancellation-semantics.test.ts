/**
 * M3.2B §18 — what cancellation of a statistical computation actually means in
 * this architecture. Every operation runs synchronously on the event loop, so
 * cancellation is cooperative: the signal is read before the computation and at
 * poll points the operation chooses to honour. These tests pin the three
 * distinct situations (checked before, observed during, interrupted by the
 * runtime) and document that the third is not supported, rather than claimed.
 */
import { describe, expect, test } from "bun:test";
import type { IsoTimestamp, MissionId, ReasoningResultEnvelope, RunId } from "../../src/contracts/index.ts";
import { BRIER_SCORE, SCORE_DATASET, createDemoHeuristicRegistry, computeStatisticalOperation } from "../../src/reasoning/index.ts";
import { finite } from "../../src/reasoning/extended-real.ts";
import {
  statisticalComputed,
  statisticalIdentity,
  statisticalNotComputed,
  type StatisticalEvaluation,
  type StatisticalOperation,
} from "../../src/reasoning/statistical-types.ts";
import type { CancelCheck } from "../../src/reasoning/numerical.ts";
import { evaluateInLaboratory } from "../../src/web/cognition.ts";

interface CountdownInput {
  readonly count: number;
}

interface CountdownTrace {
  readonly evaluateCalls: number;
  readonly polls: boolean[];
  stoppedAt: number | null;
}

const CONTEXT = {
  missionId: "mission-cancellation" as MissionId,
  runId: "run-cancellation" as RunId,
  domainId: "test",
  recordedAt: "2026-12-15T13:00:00.000Z" as IsoTimestamp,
  parameterSource: { kind: "operator-supplied" as const, source: "cancellation-semantics test" },
};

/**
 * An operation that loops `count` times and polls `cancel` once per iteration,
 * before the iteration's work. `abortAtIteration` lets the operation itself
 * abort the controller mid-loop after that iteration's poll — the only way a
 * signal can change while synchronous code is running — so the abort is
 * observed at the next poll point.
 */
function countdown(
  behaviour: {
    readonly abortAtIteration?: number;
    readonly poll?: boolean;
    readonly computedValue?: number;
  } = {},
): { readonly operation: StatisticalOperation<CountdownInput>; readonly trace: CountdownTrace; readonly controller: AbortController } {
  const controller = new AbortController();
  const trace: { evaluateCalls: number; polls: boolean[]; stoppedAt: number | null } = { evaluateCalls: 0, polls: [], stoppedAt: null };
  const operation: StatisticalOperation<CountdownInput> = {
    algorithm: statisticalIdentity("odyssey.test.countdown"),
    family: "prediction-loss",
    title: "Countdown",
    purpose: "Cancellation test double",
    inputLabel: "countdown input",
    fields: [{ name: "count", label: "Count", kind: "integer", description: "Iterations", example: "10" }],
    demonstrationInput: { count: 10 },
    demonstrationNote: "Test double.",
    unit: "count",
    scaleDescription: "integer",
    method: "Counts down, polling cancellation",
    numericalBoundaries: [],
    assumptions: [],
    applicabilityConditions: [],
    limitations: [],
    probabilityClaim: { kind: "none", reason: "A count is not a probability." },
    evaluate(input, _limits, cancel: CancelCheck): StatisticalEvaluation {
      trace.evaluateCalls += 1;
      let remaining = input.count;
    // Poll points come first in each iteration, so an abort raised after the poll is seen at the next one.
      for (let iteration = 0; iteration < input.count; iteration += 1) {
        if (behaviour.poll ?? true) {
          trace.polls.push(cancel());
          if (cancel()) {
            trace.stoppedAt = iteration;
            return statisticalNotComputed("cancelled", "Stopped at a poll point after cancellation.", false);
          }
        }
        if (behaviour.abortAtIteration === iteration) controller.abort();
        remaining -= 1;
      }
      return statisticalComputed({
        primary: finite(behaviour.computedValue ?? remaining),
        unit: "count",
        scaleDescription: "integer",
        method: "Countdown",
        result: remaining,
        normalization: [],
        interpretation: "Counted down.",
        parameters: [{ name: "count", value: input.count, note: null }],
      });
    },
  };
  return { operation, trace, controller };
}

function run(operation: StatisticalOperation<CountdownInput>, input: CountdownInput, signal?: AbortSignal): ReasoningResultEnvelope {
  return computeStatisticalOperation(operation, input, signal === undefined ? CONTEXT : { ...CONTEXT, signal });
}

function expectCancelled(envelope: ReasoningResultEnvelope): void {
  expect(envelope.status).toBe("cancelled");
  expect(envelope.measurement).toBeNull();
  expect(envelope.mathematical).toBeUndefined();
  expect(envelope.computationalMetadata.cacheKey).toBeNull();
  expect(envelope.evidenceState).toBeNull();
  expect(envelope.uncertainty.mode).toBe("unavailable");
  expect(envelope.uncertainty.probabilityAvailable).toBe(false);
  expect(envelope.uncertainty.probability).toBeNull();
  if (envelope.uncertainty.mode === "unavailable") {
    expect(envelope.uncertainty.reasonCode).toBe("cancelled");
  }
  expect(envelope.interpretation.startsWith("No value was computed (cancelled)")).toBe(true);
}

describe("cancellation is checked before the computation", () => {
  test("an already aborted signal skips the evaluation entirely and reports a cancelled envelope", () => {
    const { operation, trace, controller } = countdown();
    controller.abort();
    const envelope = run(operation, { count: 5 }, controller.signal);
    expect(trace.evaluateCalls).toBe(0);
    expect(trace.stoppedAt).toBeNull();
    expectCancelled(envelope);
    // A cancelled computation keeps its identity fields but is never a cacheable value.
    expect(envelope.resultId.startsWith("rres_")).toBe(true);
    expect(envelope.computationalMetadata.inputDigest.startsWith("sha256:")).toBe(true);
    expect(envelope.computationalMetadata.llmCallsUsed).toBe(0);
  });

  test("the registered loss operations honour the same pre-computation check", () => {
    const abortedSignal = new AbortController();
    abortedSignal.abort();
    const aborted = computeStatisticalOperation(
      SCORE_DATASET,
      { items: [
        { prediction: 0.8, outcome: "positive" },
        { prediction: 0.3, outcome: "negative" },
      ] },
      { ...CONTEXT, signal: abortedSignal.signal },
    );
    expect(aborted.status).toBe("cancelled");
    expect(aborted.mathematical).toBeUndefined();
    expect(aborted.computationalMetadata.cacheKey).toBeNull();

    const brier = computeStatisticalOperation(BRIER_SCORE, { prediction: 0.9, outcome: "negative" }, { ...CONTEXT, signal: abortedSignal.signal });
    expect(brier.status).toBe("cancelled");
    expect(brier.measurement).toBeNull();
  });

  test("an aborted request reaches the laboratory as a cancelled envelope that persists nothing", () => {
    const aborted = new AbortController();
    aborted.abort();
    const evaluation = evaluateInLaboratory(
      createDemoHeuristicRegistry(),
      { operation: "odyssey.loss.brier-score", version: null, input: { prediction: 0.8, outcome: "positive" }, demonstration: false },
      aborted.signal,
    );
    expect(evaluation.ok).toBe(true);
    if (!evaluation.ok) throw new Error(evaluation.message);
    expect(evaluation.evaluation.envelope.status).toBe("cancelled");
    expect(evaluation.evaluation.envelope.measurement).toBeNull();
    expect(evaluation.evaluation.persisted).toBe(false);
    expect(evaluation.evaluation.experimental).toBe(true);
  });
});

describe("cancellation observed during the synchronous computation", () => {
  test("an operation that polls sees the abort at its next poll point, stops there and publishes nothing", () => {
    const { operation, trace, controller } = countdown({ abortAtIteration: 5 });
    const envelope = run(operation, { count: 100 }, controller.signal);
    expect(trace.evaluateCalls).toBe(1);
    // The abort happened inside iteration 5; the signal is read again at iteration 6.
    expect(trace.stoppedAt).toBe(6);
    expect(trace.polls.slice(0, 7)).toEqual([false, false, false, false, false, false, true]);
    expect(controller.signal.aborted).toBe(true);
    expectCancelled(envelope);
  });

  test("a computed value returned after the signal aborted is discarded by the post-computation check", () => {
    const { operation, trace, controller } = countdown({ abortAtIteration: 2, poll: false, computedValue: 42 });
    const envelope = run(operation, { count: 10 }, controller.signal);
    expect(trace.evaluateCalls).toBe(1);
    expect(trace.stoppedAt).toBeNull();
    expect(controller.signal.aborted).toBe(true);
    // The operation itself never noticed; the envelope builder refuses to publish the value.
    expectCancelled(envelope);
  });

  test("the signal is read only at poll points; an abort after the last poll is still caught by the post-computation check", () => {
    const { operation, trace, controller } = countdown({ abortAtIteration: 3 });
    const envelope = run(operation, { count: 4 }, controller.signal);
    // Every poll during the loop preceded the abort; the loop then ran to its end.
    expect(trace.polls).toEqual([false, false, false, false]);
    expect(trace.stoppedAt).toBeNull();
    // The operation produced a value, but the signal was aborted when the computation ended.
    expect(controller.signal.aborted).toBe(true);
    expectCancelled(envelope);
  });
});

describe("effective interruption by the runtime", () => {
  test("is not available: a timer or microtask scheduled abort cannot run while the computation is on the stack", async () => {
    // Timer path: the abort is scheduled before the computation and fires only after it returns.
    const timerCase = countdown({ computedValue: 0 });
    let timerFired = false;
    const timer = setTimeout(() => {
      timerFired = true;
      timerCase.controller.abort();
    }, 0);
    const timerEnvelope = run(timerCase.operation, { count: 3_000_000 }, timerCase.controller.signal);
    expect(timerFired).toBe(false);
    expect(timerCase.controller.signal.aborted).toBe(false);
    expect(timerEnvelope.status).toBe("computed");
    expect(timerCase.trace.stoppedAt).toBeNull();
    expect(timerCase.trace.polls.every((poll) => poll === false)).toBe(true);
    await new Promise<void>((resolve) => setTimeout(() => resolve(), 5));
    clearTimeout(timer);
    expect(timerFired).toBe(true);
    expect(timerCase.controller.signal.aborted).toBe(true);
    // The completed envelope is unaffected: the abort came too late to mean anything.
    expect(timerEnvelope.status).toBe("computed");

    // Microtask path: same result — microtasks drain only when the stack is empty.
    const microCase = countdown({ computedValue: 0 });
    let microtaskRan = false;
    void Promise.resolve().then(() => {
      microtaskRan = true;
      microCase.controller.abort();
    });
    const microEnvelope = run(microCase.operation, { count: 1_000_000 }, microCase.controller.signal);
    expect(microtaskRan).toBe(false);
    expect(microEnvelope.status).toBe("computed");
    await Promise.resolve();
    expect(microtaskRan).toBe(true);
  });

  test("keeps the guarantee the architecture does make: bounded work between poll points", () => {
    // After the abort is observed the operation does at most one more iteration of work.
    const { operation, trace, controller } = countdown({ abortAtIteration: 1_000 });
    run(operation, { count: 10_000_000 }, controller.signal);
    expect(trace.stoppedAt).toBe(1_001);
    // And a computation that is never cancelled runs to its bound.
    const full = countdown({ computedValue: 0 });
    const envelope = run(full.operation, { count: 1_000 }, full.controller.signal);
    expect(full.trace.stoppedAt).toBeNull();
    expect(full.trace.polls).toHaveLength(1_000);
    expect(envelope.status).toBe("computed");
  });
});
