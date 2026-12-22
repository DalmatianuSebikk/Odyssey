// Descriptive statistics: reference values, degenerate inputs and numerical edge cases.
// Reference values come from textbook examples and were recomputed by hand.
import { describe, expect, test } from "bun:test";
import { expectClose } from "../helpers/approx.ts";
import type { NumericResult } from "../../src/reasoning/numerical.ts";
import {
  computeMean,
  computeMedian,
  computeMedianAbsoluteDeviation,
  computeVariance,
  computeZScore,
} from "../../src/reasoning/statistics.ts";

const SAMPLE = [2, 4, 4, 4, 5, 5, 7, 9];
const ODD = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const EVEN = [1, 2, 3, 4, 5, 6, 7, 8];

function valueOf<T>(result: NumericResult<T>): T {
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

function notesOf(result: NumericResult<unknown>): readonly string[] {
  return result.ok ? result.notes : [];
}

function failureOf(result: NumericResult<unknown>): { status: string; reason: string } {
  if (result.ok) throw new Error("expected a failure result");
  return { status: result.status, reason: result.reason };
}

describe("descriptive statistics", () => {
  test("reference dataset: mean 5, population variance 4, sample variance 32/7", () => {
    expectClose(valueOf(computeMean(SAMPLE)), 5);

    const population = valueOf(computeVariance(SAMPLE, "population"));
    expect(population.count).toBe(8);
    expect(population.convention).toBe("population");
    expectClose(population.mean, 5);
    expectClose(population.variance, 32 / 8);
    expectClose(population.standardDeviation, 2);

    const sample = valueOf(computeVariance(SAMPLE, "sample"));
    expect(sample.convention).toBe("sample");
    expectClose(sample.variance, 32 / 7);
    expectClose(sample.standardDeviation, Math.sqrt(32 / 7));
    expect(sample.variance).toBeGreaterThan(population.variance);
  });

  test("median and median absolute deviation", () => {
    expect(valueOf(computeMedian(ODD))).toBe(5);
    expect(valueOf(computeMedian(EVEN))).toBe(4.5);
    expect(valueOf(computeMedian([7]))).toBe(7);
    expect(valueOf(computeMedian([3, 1, 2]))).toBe(2);

    const oddMad = computeMedianAbsoluteDeviation(ODD);
    expect(valueOf(oddMad)).toBe(2);
    expect(valueOf(computeMedianAbsoluteDeviation(EVEN))).toBe(2);
    expect(notesOf(oddMad).join("\n")).toContain("unscaled");

    const flat = computeMedianAbsoluteDeviation([4, 4, 4]);
    expect(valueOf(flat)).toBe(0);
    expect(notesOf(flat).join("\n")).toContain("zero-spread");
  });

  test("constant data: zero variance carries an explicit note and the z-score is inapplicable", () => {
    const constant = computeVariance([4, 4, 4], "population");
    expect(valueOf(constant).variance).toBe(0);
    expect(notesOf(constant).join("\n")).toContain("zero-variance");

    const z = failureOf(computeZScore(4, [4, 4, 4], "population"));
    expect(z.status).toBe("inapplicable");
    expect(z.reason).toContain("divide by zero");
  });

  test("z-score depends on the declared variance convention", () => {
    const populationZ = valueOf(computeZScore(9, SAMPLE, "population"));
    expectClose(populationZ, 2);

    const sampleZ = valueOf(computeZScore(9, SAMPLE, "sample"));
    expectClose(sampleZ, 4 / Math.sqrt(32 / 7));

    const notes = notesOf(computeZScore(9, SAMPLE, "sample")).join("\n");
    expect(notes).toContain("variance-convention: sample");
    expect(notes).toContain("not an out-of-sample measurement");

    const outside = notesOf(computeZScore(10, SAMPLE, "sample")).join("\n");
    expect(outside).not.toContain("not an out-of-sample measurement");
  });

  test("empty and undersized samples are rejected, never defaulted", () => {
    for (const result of [
      computeMean([]),
      computeMedian([]),
      computeMedianAbsoluteDeviation([]),
      computeVariance([], "population"),
      computeVariance([], "sample"),
    ]) {
      const failure = failureOf(result);
      expect(failure.status).toBe("invalid-input");
      expect(failure.reason).toContain("not substituted");
    }

    const single = failureOf(computeVariance([5], "sample"));
    expect(single.status).toBe("invalid-input");
    expect(single.reason).toContain("at least two observations");

    expect(valueOf(computeVariance([5], "population")).variance).toBe(0);
  });

  test("non-finite and non-numeric elements are rejected and named by index", () => {
    expect(failureOf(computeMean([1, 2, Number.NaN])).reason).toContain("values[2] is NaN");
    expect(failureOf(computeMean([1, 2, Number.POSITIVE_INFINITY])).reason).toContain(
      "values[2] is Infinity",
    );
    expect(failureOf(computeVariance([1, "abc", 3] as never, "population")).reason).toContain('values[1] is "abc"');
    expect(failureOf(computeMedian("1,2,3" as never)).reason).toContain("must be an array of finite numbers");
  });

  test("overflow is reported as invalid input, not as a finite substitute", () => {
    const overflow = failureOf(computeVariance([1e200, 2e200], "population"));
    expect(overflow.status).toBe("invalid-input");
    expect(overflow.reason).toContain("overflow");
    expect(Number.isFinite(valueOf(computeMean([1e200, 2e200])))).toBe(true);
  });

  test("underflow is flagged instead of presented as exact zero variance", () => {
    const underflow = valueOf(computeVariance([0, 1e-200], "population"));
    const underflowNotes = notesOf(computeVariance([0, 1e-200], "population")).join("\n");
    expect(underflow.variance).toBe(0);
    expect(underflowNotes).toContain("possible-underflow");

    const representable = valueOf(computeVariance([1, 1 + 2 ** -52], "population"));
    expect(representable.variance).toBeGreaterThan(0);
    expect(notesOf(computeVariance([1, 1 + 2 ** -52], "population")).join("\n")).not.toContain(
      "possible-underflow",
    );
  });

  test("offset data: mean and variance stay accurate around 1e9", () => {
    const offset = [1e9, 1e9 + 1, 1e9 + 2];
    expect(valueOf(computeMean(offset))).toBe(1e9 + 1);

    const variance = valueOf(computeVariance(offset, "population")).variance;
    expectClose(variance, 2 / 3);
  });

  test("cancellation is polled during long computations and leaves no partial value", () => {
    let polls = 0;
    const cancelAfterTwoPolls = (): boolean => {
      polls += 1;
      return polls >= 3;
    };
    const large = new Array(200_000).fill(1) as number[];

    const mean = failureOf(computeMean(large, cancelAfterTwoPolls));
    expect(mean.status).toBe("cancelled");
    expect(mean.reason).toContain("Mean computation was cancelled");
    expect(polls).toBe(3);

    let smallPolls = 0;
    expect(valueOf(computeMean([1, 2, 3], () => (smallPolls += 1) > 0))).toBe(2);
    expect(smallPolls).toBe(0);

    expect(failureOf(computeMedian([1, 2, 3], () => true)).status).toBe("cancelled");
    const huge = new Array(200_000).fill(1) as number[];
    expect(failureOf(computeVariance(huge, "population", cancelAfterTwoPolls)).status).toBe("cancelled");
  });
});
