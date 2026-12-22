/**
 * Information-theoretic primitives: frequency distribution and Shannon entropy.
 *
 * A symbol sequence is either an explicit category array or text measured
 * under a declared alphabet (Unicode code points or UTF-8 bytes). Entropy is
 * reported in bits per symbol (logarithm base 2). Zero observations are
 * undefined, never 0, and a zero-frequency category contributes 0 by the
 * mathematical limit of p * log2(p).
 *
 * Entropy is a descriptive measurement of symbol unpredictability. It is not
 * interpreted as maliciousness, encryption or randomness.
 */
import { type CancelCheck, describeValue, type MathPrimitiveLimits, shouldAbort } from "./numerical.ts";
import {
  type TextAlphabet,
  computeFrequencyDistribution,
  computeShannonEntropy,
  textNormalizationNotes,
  textToCategories,
} from "./information.ts";
import { toCodePoints } from "./similarity.ts";
import {
  type MathPrimitive,
  type PrimitiveEvaluation,
  UNIT_BITS,
  UNIT_COUNT,
  boundExceeded,
  computedDetail,
  isRecord,
  mathIdentity,
  notComputed,
} from "./primitive-types.ts";

export type SymbolSequenceInput =
  | {
      readonly source: "categories";
      readonly categories: readonly string[];
      readonly categoryUniverse?: readonly string[];
    }
  | {
      readonly source: "text";
      readonly text: string;
      readonly alphabet: TextAlphabet;
      readonly categoryUniverse?: readonly string[];
    };

const SCALE_CATEGORIES = "Count of distinct observed categories (positive integer).";
const SCALE_ENTROPY = "Bits per symbol (non-negative real number).";

const SEQUENCE_ASSUMPTIONS: readonly string[] = [
  "Every symbol is one observation of a category; the order of symbols is not modelled.",
];

const SEQUENCE_APPLICABILITY: readonly string[] = [
  "At least one observation: a distribution of zero observations is undefined.",
  "Symbol count within maxSamples; a declared category universe within maxSetSize.",
];

const SEQUENCE_LIMITATIONS: readonly string[] = [
  "Only the per-symbol distribution is measured; repetition, runs and dependence between symbols are not represented.",
  "For text, the value depends on the declared alphabet: code-point and UTF-8-byte measurements of the same text differ.",
];

type StringArray =
  | { readonly ok: true; readonly items: readonly string[] }
  | { readonly ok: false; readonly rejection: PrimitiveEvaluation };

function stringArray(
  value: unknown,
  label: string,
  limitName: "maxSamples" | "maxSetSize",
  limits: MathPrimitiveLimits,
): StringArray {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      rejection: notComputed(
        "invalid-input",
        `"${label}" must be an array of strings; received ${describeValue(value)}.`,
      ),
    };
  }
  const limit = limits[limitName];
  if (value.length > limit) {
    return {
      ok: false,
      rejection: boundExceeded(limitName, limit, value.length, `"${label}" element count`),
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

type SymbolSequence =
  | {
      readonly ok: true;
      readonly categories: readonly string[];
      readonly universe: readonly string[] | undefined;
      readonly notes: readonly string[];
    }
  | { readonly ok: false; readonly rejection: PrimitiveEvaluation };

/** Validates and bounds a symbol sequence; text is measured in code points. */
function symbolSequence(input: unknown, limits: MathPrimitiveLimits): SymbolSequence {
  if (!isRecord(input)) {
    return {
      ok: false,
      rejection: notComputed(
        "invalid-input",
        `Symbol sequence input must be an object with source "categories" or "text"; received ${describeValue(input)}.`,
      ),
    };
  }
  let categories: readonly string[];
  let notes: readonly string[];
  if (input.source === "categories") {
    const declared = stringArray(input.categories, "categories", "maxSamples", limits);
    if (!declared.ok) {
      return declared;
    }
    categories = declared.items;
    notes = ["symbol source: explicit category sequence"];
  } else if (input.source === "text") {
    if (typeof input.text !== "string") {
      return {
        ok: false,
        rejection: notComputed(
          "invalid-input",
          `"text" must be a string; received ${describeValue(input.text)}.`,
        ),
      };
    }
    if (input.alphabet !== "unicode-code-point" && input.alphabet !== "utf8-byte") {
      return {
        ok: false,
        rejection: notComputed(
          "invalid-input",
          `"alphabet" must be "unicode-code-point" or "utf8-byte"; received ${describeValue(input.alphabet)}.`,
        ),
      };
    }
    const alphabet: TextAlphabet = input.alphabet;
    const codePoints = toCodePoints(input.text);
    if (codePoints.length > limits.maxStringLength) {
      return {
        ok: false,
        rejection: boundExceeded(
          "maxStringLength",
          limits.maxStringLength,
          codePoints.length,
          "Text length in code points",
        ),
      };
    }
    categories = textToCategories(input.text, alphabet);
    if (categories.length > limits.maxSamples) {
      return {
        ok: false,
        rejection: boundExceeded(
          "maxSamples",
          limits.maxSamples,
          categories.length,
          "Symbol count under the declared alphabet",
        ),
      };
    }
    notes = textNormalizationNotes(input.text, alphabet);
  } else {
    return {
      ok: false,
      rejection: notComputed(
        "invalid-input",
        `source must be "categories" or "text"; received ${describeValue(input.source)}.`,
      ),
    };
  }
  let universe: readonly string[] | undefined;
  if (input.categoryUniverse !== undefined) {
    const declared = stringArray(input.categoryUniverse, "categoryUniverse", "maxSetSize", limits);
    if (!declared.ok) {
      return declared;
    }
    universe = declared.items;
  }
  return { ok: true, categories, universe, notes };
}

function cancelled(operation: string): PrimitiveEvaluation {
  return notComputed(
    "cancelled",
    `${operation} was cancelled before completion; no value is reported.`,
  );
}

function entryList(
  distribution: readonly { readonly category: string; readonly count: number }[],
): { readonly category: string; readonly count: number }[] {
  return distribution.map((entry) => ({ category: entry.category, count: entry.count }));
}

export const FREQUENCY_DISTRIBUTION: MathPrimitive<SymbolSequenceInput> = {
  algorithm: mathIdentity("odyssey.information.frequency-distribution"),
  inputLabel: "symbol sequence",
  unit: UNIT_COUNT,
  scaleDescription: SCALE_CATEGORIES,
  method: "count[c] = number of occurrences of category c; categories listed in ascending UTF-16 code unit order",
  assumptions: SEQUENCE_ASSUMPTIONS,
  applicabilityConditions: SEQUENCE_APPLICABILITY,
  limitations: [
    ...SEQUENCE_LIMITATIONS,
    "A frequency distribution is a descriptive count; it is not a probability model of the source.",
  ],
  evaluate(input, limits, cancel) {
    const sequence = symbolSequence(input, limits);
    if (!sequence.ok) {
      return sequence.rejection;
    }
    if (shouldAbort(cancel)) {
      return cancelled("Frequency distribution");
    }
    const distribution = computeFrequencyDistribution(sequence.categories, sequence.universe);
    if (!distribution.ok) {
      return notComputed(distribution.status, distribution.reason);
    }
    if (shouldAbort(cancel)) {
      return cancelled("Frequency distribution");
    }
    let observations = 0;
    let distinctObserved = 0;
    for (const entry of distribution.value) {
      observations += entry.count;
      if (entry.count > 0) {
        distinctObserved += 1;
      }
    }
    return computedDetail({
      value: distinctObserved,
      unit: UNIT_COUNT,
      scaleDescription: SCALE_CATEGORIES,
      method: FREQUENCY_DISTRIBUTION.method,
      result: {
        observations,
        distinctObserved,
        listedCategories: distribution.value.length,
        entries: entryList(distribution.value),
      },
      normalization: [...sequence.notes, ...distribution.notes],
      interpretation: `Frequency distribution of ${observations} observation(s): ${distinctObserved} distinct observed category(ies), ${distribution.value.length} listed. A descriptive count; not a probability model or a security classification.`,
    });
  },
};

export const SHANNON_ENTROPY: MathPrimitive<SymbolSequenceInput> = {
  algorithm: mathIdentity("odyssey.information.shannon-entropy"),
  inputLabel: "symbol sequence",
  unit: UNIT_BITS,
  scaleDescription: SCALE_ENTROPY,
  method: "H = -sum over categories c of (count[c] / N) * log2(count[c] / N); zero-count categories contribute 0",
  assumptions: [
    ...SEQUENCE_ASSUMPTIONS,
    "Symbols are modelled as independent draws from the empirical per-symbol distribution; N is the total observation count.",
  ],
  applicabilityConditions: SEQUENCE_APPLICABILITY,
  limitations: [
    ...SEQUENCE_LIMITATIONS,
    "High entropy does not indicate maliciousness, encryption or randomness; low entropy does not indicate benign content.",
    "Math.log2 is implementation-approximated; results are reproducible on one runtime and may differ in the last digits across engines.",
  ],
  evaluate(input, limits, cancel) {
    const sequence = symbolSequence(input, limits);
    if (!sequence.ok) {
      return sequence.rejection;
    }
    if (shouldAbort(cancel)) {
      return cancelled("Shannon entropy");
    }
    const distribution = computeFrequencyDistribution(sequence.categories, sequence.universe);
    if (!distribution.ok) {
      return notComputed(distribution.status, distribution.reason);
    }
    const entropy = computeShannonEntropy(distribution.value);
    if (!entropy.ok) {
      return notComputed(entropy.status, entropy.reason);
    }
    if (shouldAbort(cancel)) {
      return cancelled("Shannon entropy");
    }
    let observations = 0;
    let observedCategories = 0;
    for (const entry of distribution.value) {
      observations += entry.count;
      if (entry.count > 0) {
        observedCategories += 1;
      }
    }
    return computedDetail({
      value: entropy.value,
      unit: UNIT_BITS,
      scaleDescription: SCALE_ENTROPY,
      method: SHANNON_ENTROPY.method,
      result: {
        entropy: entropy.value,
        observations,
        observedCategories,
        entries: entryList(distribution.value),
      },
      normalization: [
        ...sequence.notes,
        ...distribution.notes,
        ...entropy.notes,
        "logarithm base 2; unit is bits per symbol",
        "a zero-frequency category contributes 0 (limit of p * log2(p) as p approaches 0); no other default is substituted",
      ],
      interpretation: `Shannon entropy of ${observations} observation(s) across ${observedCategories} observed category(ies): ${entropy.value} bits per symbol. A descriptive measure of symbol unpredictability under an independent-symbol model; not evidence of encryption, randomness or maliciousness.`,
    });
  },
};
