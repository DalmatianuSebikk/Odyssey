/**
 * String and set similarity for the deterministic mathematical primitive library.
 *
 * String conventions (declared in every result's normalization notes):
 * - Units are Unicode code points; a surrogate pair counts as one unit.
 * - No Unicode normalization is applied (neither NFC nor NFD) and strings are
 *   not segmented into grapheme clusters; combining marks count separately.
 * - Comparison is exact code point equality; no case folding.
 *
 * Empty and unequal-length behavior is explicit: Hamming requires equal lengths,
 * and a 0/0 ratio is `inapplicable` rather than an invented 0 or 1. None of
 * these values is a probability, a security classification or a verdict.
 *
 * Pure functions only: no provider, network, persistence or external execution.
 */
import {
  type CancelCheck,
  type NumericResult,
  cancelledResult,
  numericFailure,
  safeDivide,
  shouldAbort,
} from "./numerical.ts";

/** One Unicode code point per element; astral characters stay intact. */
export function toCodePoints(text: string): string[] {
  return Array.from(text);
}

/** True when the text contains an unpaired UTF-16 surrogate. */
export function containsLoneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        index += 1;
      } else {
        return true;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** Short, escaped, length-bounded rendering of text for interpretation strings. */
export function previewText(text: string, maxCodePoints = 60): string {
  const points = Array.from(text);
  const head = points.slice(0, maxCodePoints).join("");
  return JSON.stringify(head) + (points.length > maxCodePoints ? "…" : "");
}

export const STRING_NORMALIZATION_NOTES: readonly string[] = [
  "alphabet: Unicode code points (a surrogate pair counts as one unit)",
  "no Unicode normalization is applied (neither NFC nor NFD)",
  "not grapheme clusters: combining marks and some scripts count as separate units",
  "comparison is exact code point equality; no case folding",
];

function cell(row: Uint32Array, index: number): number {
  const value = row[index];
  if (value === undefined) {
    throw new RangeError(`levenshtein: row index ${index} is out of bounds (${row.length} cells).`);
  }
  return value;
}

/**
 * Levenshtein edit distance with unit costs (insert = delete = substitute = 1),
 * computed with a two-row dynamic program over code point sequences.
 * Work is O(m · n) and is bounded by the caller through `maxPairwiseCells`.
 */
export function levenshteinDistance(
  aUnits: readonly string[],
  bUnits: readonly string[],
  cancel?: CancelCheck,
): NumericResult<number> {
  const rows = aUnits.length;
  const columns = bUnits.length;
  if (rows === 0) {
    return { ok: true, value: columns, notes: [] };
  }
  if (columns === 0) {
    return { ok: true, value: rows, notes: [] };
  }
  if (shouldAbort(cancel)) {
    return cancelledResult("Levenshtein computation");
  }
  let previous = new Uint32Array(columns + 1);
  for (let column = 0; column <= columns; column++) {
    previous[column] = column;
  }
  let current = new Uint32Array(columns + 1);
  for (let row = 1; row <= rows; row++) {
    if ((row & 0x3ff) === 0 && shouldAbort(cancel)) {
      return cancelledResult("Levenshtein computation");
    }
    current[0] = row;
    let diagonal = cell(previous, 0);
    let left = row;
    for (let column = 1; column <= columns; column++) {
      const up = cell(previous, column);
      const substitutionCost = aUnits[row - 1] === bUnits[column - 1] ? 0 : 1;
      const best = Math.min(up + 1, left + 1, diagonal + substitutionCost);
      current[column] = best;
      diagonal = up;
      left = best;
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return { ok: true, value: cell(previous, columns), notes: [] };
}

/**
 * Normalized Levenshtein similarity: 1 − d / max(m, n), in [0, 1]
 * (1 = identical). Two empty strings give 0/0 and are `inapplicable`.
 */
export function normalizedLevenshteinSimilarity(
  aUnits: readonly string[],
  bUnits: readonly string[],
  cancel?: CancelCheck,
): NumericResult<number> {
  const distance = levenshteinDistance(aUnits, bUnits, cancel);
  if (!distance.ok) {
    return distance;
  }
  const longest = Math.max(aUnits.length, bUnits.length);
  const division = safeDivide(longest - distance.value, longest);
  if (!division.ok) {
    return numericFailure(
      "inapplicable",
      "Both strings are empty, so the normalized similarity would be 0/0; neither 0 nor 1 is substituted.",
    );
  }
  return {
    ok: true,
    value: division.value,
    notes: [
      `levenshtein distance: d = ${distance.value}`,
      `longest input length: max(m, n) = ${longest} code points`,
      "similarity = (max(m, n) - d) / max(m, n); 1 = identical, 0 = no shared structure under unit costs",
    ],
  };
}

/** Hamming distance: positions with different code points. Equal lengths required. */
export function hammingDistance(aUnits: readonly string[], bUnits: readonly string[]): NumericResult<number> {
  if (aUnits.length !== bUnits.length) {
    return numericFailure(
      "invalid-input",
      `Hamming distance requires equal lengths; received ${aUnits.length} and ${bUnits.length} code points. The shorter input is not padded.`,
    );
  }
  let distance = 0;
  for (let index = 0; index < aUnits.length; index++) {
    if (aUnits[index] !== bUnits[index]) {
      distance += 1;
    }
  }
  return { ok: true, value: distance, notes: [] };
}

/**
 * Jaccard index |A ∩ B| / |A ∪ B| over sets of strings. Duplicates are removed
 * before counting. Two empty sets give 0/0 and are `inapplicable`; one empty
 * set gives exactly 0.
 */
export function jaccardIndex(a: readonly string[], b: readonly string[]): NumericResult<number> {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 && setB.size === 0) {
    return numericFailure(
      "inapplicable",
      "Both sets are empty, so the Jaccard index would be 0/0; neither 0 nor 1 is substituted.",
    );
  }
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return {
    ok: true,
    value: intersection / union,
    notes: [
      `duplicates removed: a has ${a.length} element(s) and ${setA.size} distinct; b has ${b.length} element(s) and ${setB.size} distinct`,
      `sizes: |A intersect B| = ${intersection}, |A union B| = ${union}`,
      "index = |A intersect B| / |A union B|; 1 = identical sets, 0 = disjoint sets",
      ...(intersection === 0 ? ["The sets are disjoint; the index is exactly 0."] : []),
    ],
  };
}
