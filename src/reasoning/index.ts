/**
 * Deterministic mathematical primitive library (M3.1B) and statistical
 * operation catalog (M3.2A).
 *
 * Pure, dependency-free measurement: descriptive statistics, string and set
 * similarity, frequency distributions and Shannon entropy. The library is
 * domain-independent, performs no provider inference, network access or
 * external execution, and never substitutes a default for an undefined value.
 *
 * Persistence, domain interpretation and presentation are outside this
 * module; envelopes are validated and recorded by the owning components.
 */
export * from "./primitives.ts";
export * from "./envelope.ts";
export * from "./dependencies.ts";
export {
  DEFAULT_MATH_PRIMITIVE_LIMITS,
  type CancelCheck,
  type MathPrimitiveLimits,
  toCanonicalInput,
} from "./numerical.ts";

// M3.2A experimental probability mathematics: conversions, Bayes updates,
// sensitivity ranges, prediction loss and Beta-Bernoulli estimation.
export * from "./statistical.ts";

// M3.1C modular heuristic runtime (consumes the primitives above).
export * from "./heuristic/index.ts";

// Deterministic finding triage, CVSS v3.1 calculator & anti-false-positive gate.
export * from "./cvss.ts";
export * from "./finding-triage.ts";
