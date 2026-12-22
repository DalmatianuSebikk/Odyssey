/**
 * String and set similarity primitives: Levenshtein distance, normalized
 * Levenshtein similarity, Hamming distance and Jaccard index.
 *
 * Strings are compared over Unicode code points without Unicode normalization.
 * Unequal lengths for Hamming and 0/0 ratios are reported as non-computed
 * statuses; the shorter input is never padded and no ratio is invented.
 */
import { type CancelCheck, describeValue, type MathPrimitiveLimits } from "./numerical.ts";
import {
  STRING_NORMALIZATION_NOTES,
  hammingDistance,
  jaccardIndex,
  levenshteinDistance,
  normalizedLevenshteinSimilarity,
  previewText,
  toCodePoints,
} from "./similarity.ts";
import {
  type MathPrimitive,
  type PrimitiveEvaluation,
  UNIT_CODE_POINTS,
  UNIT_RATIO,
  boundExceeded,
  computedDetail,
  isRecord,
  mathIdentity,
  notComputed,
} from "./primitive-types.ts";

export interface StringPairInput {
  readonly a: string;
  readonly b: string;
}

export interface StringSetPairInput {
  readonly a: readonly string[];
  readonly b: readonly string[];
}

const SCALE_DISTANCE = "Count of code point edit operations (non-negative integer).";
const SCALE_POSITIONS = "Count of differing code point positions (non-negative integer).";
const SCALE_RATIO = "Dimensionless ratio in [0, 1].";

const STRING_ASSUMPTIONS: readonly string[] = [
  "Inputs are Unicode text compared code point by code point; see the normalization notes of each result for the exact unit and for the absence of Unicode normalization.",
];

const STRING_LIMITATIONS: readonly string[] = [
  "Unit costs treat every substitution alike; no semantic, phonetic or visual similarity is measured.",
  "Work is quadratic in the product of the string lengths; long strings are rejected by the configured bound, never truncated.",
  "A string-similarity measurement is not evidence of relatedness, impersonation or malicious intent.",
];

type StringPair =
  | {
      readonly ok: true;
      readonly a: string;
      readonly b: string;
      readonly aUnits: readonly string[];
      readonly bUnits: readonly string[];
    }
  | { readonly ok: false; readonly rejection: PrimitiveEvaluation };

/** Validates and bounds a string pair; lengths are counted in code points. */
function stringPair(input: unknown, limits: MathPrimitiveLimits): StringPair {
  if (!isRecord(input)) {
    return {
      ok: false,
      rejection: notComputed(
        "invalid-input",
        `String pair input must be an object with "a" and "b"; received ${describeValue(input)}.`,
      ),
    };
  }
  if (typeof input.a !== "string" || typeof input.b !== "string") {
    return {
      ok: false,
      rejection: notComputed(
        "invalid-input",
        `Both "a" and "b" must be strings; received ${describeValue(input.a)} and ${describeValue(input.b)}.`,
      ),
    };
  }
  const aUnits = toCodePoints(input.a);
  const bUnits = toCodePoints(input.b);
  if (aUnits.length > limits.maxStringLength) {
    return {
      ok: false,
      rejection: boundExceeded("maxStringLength", limits.maxStringLength, aUnits.length, 'String "a" length in code points'),
    };
  }
  if (bUnits.length > limits.maxStringLength) {
    return {
      ok: false,
      rejection: boundExceeded("maxStringLength", limits.maxStringLength, bUnits.length, 'String "b" length in code points'),
    };
  }
  return { ok: true, a: input.a, b: input.b, aUnits, bUnits };
}

export const LEVENSHTEIN: MathPrimitive<StringPairInput> = {
  algorithm: mathIdentity("odyssey.similarity.levenshtein"),
  inputLabel: "a, b",
  unit: UNIT_CODE_POINTS,
  scaleDescription: SCALE_DISTANCE,
  method: "D[i][j] = min(D[i-1][j] + 1, D[i][j-1] + 1, D[i-1][j-1] + [a_i != b_j]); unit costs; two-row implementation",
  assumptions: STRING_ASSUMPTIONS,
  applicabilityConditions: ["Both strings within maxStringLength code points.", "The dynamic-programming matrix within maxPairwiseCells."],
  limitations: STRING_LIMITATIONS,
  evaluate(input, limits, cancel) {
    const pair = stringPair(input, limits);
    if (!pair.ok) {
      return pair.rejection;
    }
    const cells = (pair.aUnits.length + 1) * (pair.bUnits.length + 1);
    if (cells > limits.maxPairwiseCells) {
      return boundExceeded("maxPairwiseCells", limits.maxPairwiseCells, cells, "Dynamic-programming matrix size");
    }
    const distance = levenshteinDistance(pair.aUnits, pair.bUnits, cancel);
    if (!distance.ok) {
      return notComputed(distance.status, distance.reason);
    }
    return computedDetail({
      value: distance.value,
      unit: UNIT_CODE_POINTS,
      scaleDescription: SCALE_DISTANCE,
      method: LEVENSHTEIN.method,
      result: { distance: distance.value, lengthA: pair.aUnits.length, lengthB: pair.bUnits.length },
      normalization: [
        ...STRING_NORMALIZATION_NOTES,
        `lengths: a = ${pair.aUnits.length} code points, b = ${pair.bUnits.length} code points`,
        "costs: insert = delete = substitute = 1",
      ],
      interpretation: `Levenshtein distance between ${previewText(pair.a)} and ${previewText(pair.b)}: ${distance.value} edit operation(s). A string-edit distance; not a probability, a security classification or a verdict.`,
    });
  },
};

export const NORMALIZED_LEVENSHTEIN: MathPrimitive<StringPairInput> = {
  algorithm: mathIdentity("odyssey.similarity.normalized-levenshtein"),
  inputLabel: "a, b",
  unit: UNIT_RATIO,
  scaleDescription: SCALE_RATIO,
  method: "similarity = (max(m, n) - levenshtein(a, b)) / max(m, n)",
  assumptions: STRING_ASSUMPTIONS,
  applicabilityConditions: [
    "At least one non-empty string: two empty strings give 0/0.",
    "Both strings within maxStringLength code points.",
    "The dynamic-programming matrix within maxPairwiseCells.",
  ],
  limitations: STRING_LIMITATIONS,
  evaluate(input, limits, cancel) {
    const pair = stringPair(input, limits);
    if (!pair.ok) {
      return pair.rejection;
    }
    const cells = (pair.aUnits.length + 1) * (pair.bUnits.length + 1);
    if (cells > limits.maxPairwiseCells) {
      return boundExceeded("maxPairwiseCells", limits.maxPairwiseCells, cells, "Dynamic-programming matrix size");
    }
    const similarity = normalizedLevenshteinSimilarity(pair.aUnits, pair.bUnits, cancel);
    if (!similarity.ok) {
      return notComputed(similarity.status, similarity.reason);
    }
    return computedDetail({
      value: similarity.value,
      unit: UNIT_RATIO,
      scaleDescription: SCALE_RATIO,
      method: NORMALIZED_LEVENSHTEIN.method,
      result: {
        similarity: similarity.value,
        lengthA: pair.aUnits.length,
        lengthB: pair.bUnits.length,
      },
      normalization: [...STRING_NORMALIZATION_NOTES, ...similarity.notes],
      interpretation: `Normalized Levenshtein similarity of ${previewText(pair.a)} and ${previewText(pair.b)}: ${similarity.value} (1 = identical, 0 = no shared structure under unit costs). A string-similarity ratio; not a probability of relatedness, impersonation or maliciousness.`,
    });
  },
};

export const HAMMING: MathPrimitive<StringPairInput> = {
  algorithm: mathIdentity("odyssey.similarity.hamming"),
  inputLabel: "a, b",
  unit: UNIT_CODE_POINTS,
  scaleDescription: SCALE_POSITIONS,
  method: "hamming = number of positions i where a_i != b_i",
  assumptions: STRING_ASSUMPTIONS,
  applicabilityConditions: ["Strings of equal code-point length.", "Both strings within maxStringLength code points."],
  limitations: [
    ...STRING_LIMITATIONS,
    "Positions must already be aligned: one inserted character shifts every later position.",
  ],
  evaluate(input, limits) {
    const pair = stringPair(input, limits);
    if (!pair.ok) {
      return pair.rejection;
    }
    const distance = hammingDistance(pair.aUnits, pair.bUnits);
    if (!distance.ok) {
      return notComputed(distance.status, distance.reason);
    }
    return computedDetail({
      value: distance.value,
      unit: UNIT_CODE_POINTS,
      scaleDescription: SCALE_POSITIONS,
      method: HAMMING.method,
      result: { distance: distance.value, length: pair.aUnits.length },
      normalization: [...STRING_NORMALIZATION_NOTES, `lengths: a = b = ${pair.aUnits.length} code points`],
      interpretation: `Hamming distance between ${previewText(pair.a)} and ${previewText(pair.b)}: ${distance.value} differing position(s) of ${pair.aUnits.length}. A count of positional differences; not a probability or a security classification.`,
    });
  },
};

type StringSet =
  | { readonly ok: true; readonly items: readonly string[] }
  | { readonly ok: false; readonly rejection: PrimitiveEvaluation };

function stringSet(value: unknown, label: string, limits: MathPrimitiveLimits): StringSet {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      rejection: notComputed(
        "invalid-input",
        `"${label}" must be an array of strings; received ${describeValue(value)}.`,
      ),
    };
  }
  if (value.length > limits.maxSetSize) {
    return {
      ok: false,
      rejection: boundExceeded("maxSetSize", limits.maxSetSize, value.length, `Set "${label}" element count`),
    };
  }
  for (let index = 0; index < value.length; index++) {
    const item: unknown = value[index];
    if (typeof item !== "string") {
      return {
        ok: false,
        rejection: notComputed(
          "invalid-input",
          `"${label}"[${index}] is ${describeValue(item)}; every element must be a string. No element is dropped or replaced.`,
        ),
      };
    }
  }
  return { ok: true, items: value as readonly string[] };
}

export const JACCARD: MathPrimitive<StringSetPairInput> = {
  algorithm: mathIdentity("odyssey.similarity.jaccard"),
  inputLabel: "a, b",
  unit: UNIT_RATIO,
  scaleDescription: SCALE_RATIO,
  method: "J(A, B) = |A intersect B| / |A union B| over distinct elements",
  assumptions: ["Elements are compared by exact string equality.", "Inputs are interpreted as sets: duplicate elements carry no weight."],
  applicabilityConditions: ["At least one non-empty set: two empty sets give 0/0.", "Each input within maxSetSize elements."],
  limitations: [
    "Insensitive to element frequency and order.",
    "A set-overlap ratio is not evidence of common origin or malicious intent.",
  ],
  evaluate(input, limits) {
    if (!isRecord(input)) {
      return notComputed(
        "invalid-input",
        `Set pair input must be an object with "a" and "b"; received ${describeValue(input)}.`,
      );
    }
    const setA = stringSet(input.a, "a", limits);
    if (!setA.ok) {
      return setA.rejection;
    }
    const setB = stringSet(input.b, "b", limits);
    if (!setB.ok) {
      return setB.rejection;
    }
    const index = jaccardIndex(setA.items, setB.items);
    if (!index.ok) {
      return notComputed(index.status, index.reason);
    }
    return computedDetail({
      value: index.value,
      unit: UNIT_RATIO,
      scaleDescription: SCALE_RATIO,
      method: JACCARD.method,
      result: { index: index.value, distinctA: new Set(setA.items).size, distinctB: new Set(setB.items).size },
      normalization: [...index.notes, "comparison is exact string equality; no case folding or Unicode normalization"],
      interpretation: `Jaccard index of the two sets: ${index.value} (1 = identical sets, 0 = disjoint sets). A set-overlap ratio; not evidence of common origin or malicious intent.`,
    });
  },
};
