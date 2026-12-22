// Information theory: Shannon entropy (bits), frequency distributions and text alphabets.
import { describe, expect, test } from "bun:test";
import { expectClose } from "../helpers/approx.ts";
import type { NumericResult } from "../../src/reasoning/numerical.ts";
import {
  computeFrequencyDistribution,
  computeShannonEntropy,
  textNormalizationNotes,
  textToCategories,
} from "../../src/reasoning/information.ts";
import type { TextAlphabet } from "../../src/reasoning/information.ts";

function valueOf<T>(result: NumericResult<T>): T {
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

function failureOf(result: NumericResult<unknown>): { status: string; reason: string } {
  if (result.ok) throw new Error("expected a failure result");
  return { status: result.status, reason: result.reason };
}

const entry = (category: string, count: number): { category: string; count: number } => ({
  category,
  count,
});

function textEntropy(text: string, alphabet: TextAlphabet): number {
  return valueOf(computeShannonEntropy(valueOf(computeFrequencyDistribution(textToCategories(text, alphabet)))));
}

describe("information theory", () => {
  test("Shannon entropy reference values in bits (log base 2)", () => {
    expectClose(valueOf(computeShannonEntropy([entry("a", 3), entry("b", 1)])), 0.8112781244591328);
    expectClose(
      valueOf(computeShannonEntropy([entry("a", 1), entry("b", 1), entry("c", 1), entry("d", 1)])),
      2,
    );
    expect(valueOf(computeShannonEntropy([entry("a", 7)]))).toBe(0);
    expectClose(
      valueOf(computeShannonEntropy([entry("a", 4), entry("b", 2), entry("c", 1), entry("d", 1)])),
      1.75,
    );
    expectClose(valueOf(computeShannonEntropy([entry("a", 2), entry("b", 1)])), 0.9182958340544896);
    expectClose(valueOf(computeShannonEntropy([entry("a", 1), entry("b", 1), entry("c", 1)])), Math.log2(3));

    const twoCategories = computeShannonEntropy([entry("a", 2), entry("b", 1)]);
    expect(twoCategories.ok && twoCategories.notes.join("\n")).toContain("log2(2) = 1");
  });

  test("zero-count categories contribute nothing and invalid counts are rejected", () => {
    const withZero = computeShannonEntropy([entry("a", 3), entry("b", 1), entry("z", 0)]);
    expectClose(valueOf(withZero), 0.8112781244591328);

    for (const invalid of [[], [entry("a", 0), entry("b", 0)], [entry("a", -1), entry("b", 2)]]) {
      expect(failureOf(computeShannonEntropy(invalid)).status).toBe("invalid-input");
    }
  });

  test("frequency distributions are sorted and can declare zero-frequency categories", () => {
    const observed = valueOf(computeFrequencyDistribution(["b", "a", "b", "c"]));
    expect(observed).toEqual([entry("a", 1), entry("b", 2), entry("c", 1)]);

    const withUniverse = valueOf(computeFrequencyDistribution(["b", "a", "b", "c"], ["a", "b", "c", "d", "z"]));
    expect(withUniverse.map((item) => item.category)).toEqual(["a", "b", "c", "d", "z"]);
    expect(withUniverse.filter((item) => item.count > 0)).toHaveLength(3);
    expect(withUniverse.at(-1)).toEqual(entry("z", 0));

    const empty = failureOf(computeFrequencyDistribution([]));
    expect(empty.status).toBe("invalid-input");
    expect(empty.reason).toContain("not substituted");
  });

  test("text alphabets: code points and UTF-8 bytes are distinct category sets", () => {
    expect(textToCategories("é", "unicode-code-point")).toEqual(["é"]);
    expect(textToCategories("é", "utf8-byte")).toEqual(["195", "169"]);
    expect(textToCategories("😀", "unicode-code-point")).toEqual(["😀"]);
    expect(textToCategories("😀", "utf8-byte")).toHaveLength(4);

    expect(textEntropy("😀😀", "unicode-code-point")).toBe(0);
    expectClose(textEntropy("😀😀", "utf8-byte"), 2);
    expectClose(textEntropy("aaab", "unicode-code-point"), 0.8112781244591328);
    expect(textEntropy("éé", "utf8-byte")).toBe(1);
    expect(textEntropy("aabb", "unicode-code-point")).toBe(1);
  });

  test("unpaired surrogates are reported, not silently kept", () => {
    expect(textToCategories("\uD800", "utf8-byte")).toEqual(["239", "191", "189"]);
    expect(textNormalizationNotes("\uD800", "utf8-byte").join("\n")).toContain("U+FFFD");
    expect(textNormalizationNotes("é", "utf8-byte").join("\n")).not.toContain("U+FFFD");
  });
});
