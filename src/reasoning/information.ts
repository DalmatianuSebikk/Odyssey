/**
 * Frequency and information-theoretic measurements for the deterministic
 * mathematical primitive library.
 *
 * - Frequency distributions are sorted by UTF-16 code unit order. An optional
 *   category universe lists declared categories with zero observations.
 * - Shannon entropy uses logarithm base 2 and is reported in bits per symbol.
 *   A zero-frequency category contributes 0 because lim(p→0) p·log₂(p) = 0;
 *   this is a mathematical limit, not an invented default.
 * - Text can be measured over Unicode code points or over UTF-8 bytes; the
 *   same text yields different values and the alphabet is always declared.
 *
 * Entropy describes symbol unpredictability under an independent-symbol model.
 * High entropy does not indicate maliciousness, encryption or randomness, and
 * low entropy does not indicate benign content.
 *
 * Pure functions only: no provider, network, persistence or external execution.
 */
import { type NumericResult, numericFailure } from "./numerical.ts";
import { containsLoneSurrogate, toCodePoints } from "./similarity.ts";

export type TextAlphabet = "unicode-code-point" | "utf8-byte";

export interface FrequencyEntry {
  readonly category: string;
  readonly count: number;
}

export function describeTextAlphabet(alphabet: TextAlphabet): string {
  return alphabet === "unicode-code-point"
    ? "alphabet: unicode-code-point (one category per Unicode code point)"
    : "alphabet: utf8-byte (one category per UTF-8 byte, labelled by decimal byte value 0-255)";
}

/** Text to a categorical sequence under the declared alphabet. */
export function textToCategories(text: string, alphabet: TextAlphabet): string[] {
  if (alphabet === "unicode-code-point") {
    return toCodePoints(text);
  }
  return Array.from(new TextEncoder().encode(text), (byte) => String(byte));
}

function compareEntries(left: FrequencyEntry, right: FrequencyEntry): number {
  if (left.category < right.category) {
    return -1;
  }
  return left.category > right.category ? 1 : 0;
}

/**
 * Counted, sorted frequency distribution. `categoryUniverse` adds declared
 * categories that were not observed, with count 0.
 */
export function computeFrequencyDistribution(
  categories: readonly string[],
  categoryUniverse?: readonly string[],
): NumericResult<readonly FrequencyEntry[]> {
  if (categories.length === 0) {
    return numericFailure(
      "invalid-input",
      "A frequency distribution of zero observations is undefined; 0 is not substituted.",
    );
  }
  const counts = new Map<string, number>();
  for (const category of categories) {
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  if (categoryUniverse !== undefined) {
    for (const category of categoryUniverse) {
      if (!counts.has(category)) {
        counts.set(category, 0);
      }
    }
  }
  const entries: FrequencyEntry[] = [];
  for (const [category, count] of counts.entries()) {
    entries.push({ category, count });
  }
  entries.sort(compareEntries);
  let zeroFrequency = 0;
  for (const entry of entries) {
    if (entry.count === 0) {
      zeroFrequency += 1;
    }
  }
  return {
    ok: true,
    value: entries,
    notes: [
      "categories sorted by UTF-16 code unit order",
      categoryUniverse === undefined
        ? "no category universe declared: only observed categories are listed"
        : `category universe declared: ${zeroFrequency} zero-frequency categor${zeroFrequency === 1 ? "y" : "ies"} included with count 0`,
    ],
  };
}

/**
 * Shannon entropy H = −Σ pᵢ · log₂(pᵢ) in bits per symbol over the counted
 * distribution. Zero observations are `invalid-input`; a single category gives
 * exactly 0 bits.
 */
export function computeShannonEntropy(distribution: readonly FrequencyEntry[]): NumericResult<number> {
  let total = 0;
  for (const entry of distribution) {
    if (typeof entry.count !== "number" || !Number.isInteger(entry.count) || entry.count < 0) {
      return numericFailure(
        "invalid-input",
        `Frequency counts must be non-negative integers; category ${JSON.stringify(entry.category)} has count ${String(entry.count)}.`,
      );
    }
    total += entry.count;
  }
  if (total === 0) {
    return numericFailure(
      "invalid-input",
      "Entropy of zero observations is undefined; 0 is not substituted.",
    );
  }
  let entropy = 0;
  let observed = 0;
  for (const entry of distribution) {
    if (entry.count === 0) {
      continue;
    }
    observed += 1;
    const probability = entry.count / total;
    entropy -= probability * Math.log2(probability);
  }
  if (!Number.isFinite(entropy)) {
    return numericFailure(
      "invalid-input",
      "Entropy is not representable as a finite double; no value is reported.",
    );
  }
  return {
    ok: true,
    value: entropy,
    notes: [
      `observed categories: ${observed}; maximum entropy for that count is log2(${observed}) = ${String(Math.log2(observed))} bits`,
    ],
  };
}

/** Notes shared by every text-derived distribution. */
export function textNormalizationNotes(text: string, alphabet: TextAlphabet): readonly string[] {
  const notes = [describeTextAlphabet(alphabet)];
  if (alphabet === "utf8-byte" && containsLoneSurrogate(text)) {
    notes.push(
      "the text contains unpaired UTF-16 surrogates; the UTF-8 encoder replaces each with U+FFFD (bytes EF BF BD)",
    );
  }
  return notes;
}
