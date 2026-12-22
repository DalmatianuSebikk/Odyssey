// String and set similarity: reference values, Unicode handling and degenerate inputs.
import { describe, expect, test } from "bun:test";
import { expectClose } from "../helpers/approx.ts";
import type { NumericResult } from "../../src/reasoning/numerical.ts";
import {
  STRING_NORMALIZATION_NOTES,
  containsLoneSurrogate,
  hammingDistance,
  jaccardIndex,
  levenshteinDistance,
  normalizedLevenshteinSimilarity,
  previewText,
  toCodePoints,
} from "../../src/reasoning/similarity.ts";

function valueOf<T>(result: NumericResult<T>): T {
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

function failureOf(result: NumericResult<unknown>): { status: string; reason: string } {
  if (result.ok) throw new Error("expected a failure result");
  return { status: result.status, reason: result.reason };
}

const cp = (text: string): string[] => toCodePoints(text);

describe("similarity", () => {
  test("Levenshtein reference value kitten -> sitting = 3, normalized = 4/7", () => {
    expect(valueOf(levenshteinDistance(cp("kitten"), cp("sitting")))).toBe(3);
    expectClose(
      valueOf(normalizedLevenshteinSimilarity(cp("kitten"), cp("sitting"))),
      4 / 7,
    );
    expect(valueOf(levenshteinDistance(cp("abc"), cp("abc")))).toBe(0);
    expect(valueOf(normalizedLevenshteinSimilarity(cp("abc"), cp("abc")))).toBe(1);
    expect(valueOf(levenshteinDistance(cp(""), cp("abc")))).toBe(3);
    expect(valueOf(normalizedLevenshteinSimilarity(cp(""), cp("abc")))).toBe(0);
  });

  test("Levenshtein is symmetric and obeys the triangle inequality", () => {
    const words = ["abc", "yabd", "abcde", "", "kitten"];
    for (const a of words) {
      for (const b of words) {
        expect(valueOf(levenshteinDistance(cp(a), cp(b)))).toBe(
          valueOf(levenshteinDistance(cp(b), cp(a))),
        );
      }
    }
    for (const a of words) {
      for (const b of words) {
        for (const c of words) {
          const direct = valueOf(levenshteinDistance(cp(a), cp(c)));
          const viaB =
            valueOf(levenshteinDistance(cp(a), cp(b))) + valueOf(levenshteinDistance(cp(b), cp(c)));
          expect(direct).toBeLessThanOrEqual(viaB);
        }
      }
    }
  });

  test("Hamming distance requires equal lengths and is not padded", () => {
    expect(valueOf(hammingDistance(cp("1011101"), cp("1001001")))).toBe(2);
    expect(valueOf(hammingDistance(cp("abc"), cp("abc")))).toBe(0);
    const unequal = failureOf(hammingDistance(cp("abc"), cp("ab")));
    expect(unequal.status).toBe("invalid-input");
    expect(unequal.reason).toContain("not padded");
  });

  test("Jaccard index: reference value 0.5, duplicates removed, disjoint sets are exactly 0", () => {
    expectClose(valueOf(jaccardIndex(["a", "b", "c"], ["b", "c", "d"])), 0.5);
    expect(valueOf(jaccardIndex(["a", "b"], ["b", "a"]))).toBe(1);
    const disjoint = jaccardIndex(["a"], ["b"]);
    expect(valueOf(disjoint)).toBe(0);
    expect(disjoint.ok && disjoint.notes.join("\n")).toContain("disjoint");
    expectClose(valueOf(jaccardIndex(["a", "a", "b"], ["a"])), 0.5);

    const bothEmpty = failureOf(jaccardIndex([], []));
    expect(bothEmpty.status).toBe("inapplicable");
    expect(bothEmpty.reason).toContain("0/0");
    expect(valueOf(jaccardIndex(["a"], []))).toBe(0);
  });

  test("strings are measured in Unicode code points without normalization", () => {
    expect(toCodePoints("😀").length).toBe(1);
    expect("😀".length).toBe(2);
    expect(valueOf(levenshteinDistance(cp("a😀b"), cp("axb")))).toBe(1);

    const precomposed = "é";
    const decomposed = "e\u0301";
    expect(cp(precomposed).length).toBe(1);
    expect(cp(decomposed).length).toBe(2);
    expect(valueOf(levenshteinDistance(cp(precomposed), cp(decomposed)))).toBe(2);

    expect(STRING_NORMALIZATION_NOTES.join("\n")).toContain("no Unicode normalization");
    expect(previewText("x".repeat(70))).toContain("…");
    expect(containsLoneSurrogate("\uD800")).toBe(true);
    expect(containsLoneSurrogate("é")).toBe(false);
  });

  test("cancellation during the dynamic-programming loop leaves no partial value", () => {
    const a = cp("a".repeat(1_500));
    const b = cp("b".repeat(1_500));
    const cancelled = failureOf(levenshteinDistance(a, b, () => true));
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.reason).toContain("Levenshtein computation was cancelled");
  });
});
