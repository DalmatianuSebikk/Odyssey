/**
 * Catalog of deterministic mathematical primitives (M3.1B).
 *
 * Every primitive is domain-independent and reusable across Red Teaming,
 * Penetration Testing, Blue Teaming and Purple Teaming assessments. The
 * library measures; it does not interpret for a domain, classify security
 * impact, assign probabilities or call a provider.
 *
 * Adding a primitive: define it in a focused group module, add it here and
 * cover it with reference-value tests. Changing a formula, convention or
 * bound behaviour of an existing primitive requires a version change.
 */
import type { MathPrimitive } from "./primitive-types.ts";
export * from "./primitive-types.ts";
export * from "./primitives-statistics.ts";
export * from "./primitives-similarity.ts";
export * from "./primitives-information.ts";
import { JACCARD, HAMMING, LEVENSHTEIN, NORMALIZED_LEVENSHTEIN } from "./primitives-similarity.ts";
import {
  MEAN,
  MEDIAN,
  MEDIAN_ABSOLUTE_DEVIATION,
  POPULATION_STANDARD_DEVIATION,
  POPULATION_VARIANCE,
  SAMPLE_STANDARD_DEVIATION,
  SAMPLE_VARIANCE,
  Z_SCORE,
} from "./primitives-statistics.ts";
import { FREQUENCY_DISTRIBUTION, SHANNON_ENTROPY } from "./primitives-information.ts";

/** Descriptive statistics, string and set similarity, information theory. */
export const MATH_PRIMITIVES: readonly MathPrimitive[] = [
  MEAN,
  MEDIAN,
  POPULATION_VARIANCE,
  SAMPLE_VARIANCE,
  POPULATION_STANDARD_DEVIATION,
  SAMPLE_STANDARD_DEVIATION,
  MEDIAN_ABSOLUTE_DEVIATION,
  Z_SCORE,
  LEVENSHTEIN,
  NORMALIZED_LEVENSHTEIN,
  HAMMING,
  JACCARD,
  FREQUENCY_DISTRIBUTION,
  SHANNON_ENTROPY,
];

/** Static input type of a specific primitive. */
export type MathPrimitiveInput<P> = P extends MathPrimitive<infer TInput> ? TInput : never;
