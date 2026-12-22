/**
 * Input validation shared by the statistical operations (M3.2A).
 *
 * Conventions (the same as the measurement primitives):
 * - Numeric inputs must be finite binary64 numbers. NaN, ±Infinity,
 *   `undefined` and wrong-typed values are rejected; nothing is substituted.
 * - An absent required field is `missing-observations`; a present but invalid
 *   field is `invalid-input`. Ordinary numbers outside a closed domain are
 *   rejected, never clamped.
 * - Mathematical infinities are never accepted as numbers; where an operation
 *   is closed under them (odds, log-odds) they are accepted only as explicit
 *   extended-real kinds.
 */
import { NEGATIVE_INFINITY, POSITIVE_INFINITY, finite, type ExtendedReal } from "./extended-real.ts";
import { describeValue } from "./numerical.ts";
import { isPlainRecord } from "./statistical-types.ts";

export type InputCheck<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly status: "invalid-input" | "missing-observations";
      readonly reason: string;
    };

export function invalidInput(reason: string): InputCheck<never> {
  return { ok: false, status: "invalid-input", reason };
}

export function missingInput(reason: string): InputCheck<never> {
  return { ok: false, status: "missing-observations", reason };
}

const NO_SUBSTITUTION = "No value is substituted for missing or invalid input.";

export function isAbsent(value: unknown): boolean {
  return value === undefined || value === null;
}

export function requireObject(value: unknown, label: string): InputCheck<Record<string, unknown>> {
  return isPlainRecord(value)
    ? { ok: true, value }
    : invalidInput(`${label} must be an object with the declared fields; received ${describeValue(value)}. ${NO_SUBSTITUTION}`);
}

export function requireProbability(value: unknown, label: string): InputCheck<number> {
  if (isAbsent(value)) {
    return missingInput(`${label} is missing; a finite probability in the closed interval [0, 1] is required. ${NO_SUBSTITUTION}`);
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return invalidInput(`${label} is ${describeValue(value)}; a finite probability in the closed interval [0, 1] is required. ${NO_SUBSTITUTION}`);
  }
  if (value < 0 || value > 1) {
    return invalidInput(`${label} is ${String(value)}, outside the closed interval [0, 1]. Values are rejected, never clamped. ${NO_SUBSTITUTION}`);
  }
  return { ok: true, value };
}

export type FiniteDomain = "any" | "non-negative" | "positive";

const DOMAIN_TEXT: Record<FiniteDomain, string> = {
  any: "a finite number",
  "non-negative": "a finite number >= 0",
  positive: "a finite number > 0",
};

export function requireFinite(value: unknown, label: string, domain: FiniteDomain): InputCheck<number> {
  if (isAbsent(value)) {
    return missingInput(`${label} is missing; ${DOMAIN_TEXT[domain]} is required. ${NO_SUBSTITUTION}`);
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return invalidInput(`${label} is ${describeValue(value)}; ${DOMAIN_TEXT[domain]} is required. ${NO_SUBSTITUTION}`);
  }
  if ((domain === "non-negative" && value < 0) || (domain === "positive" && value <= 0)) {
    return invalidInput(`${label} is ${String(value)}; ${DOMAIN_TEXT[domain]} is required. Values are rejected, never clamped. ${NO_SUBSTITUTION}`);
  }
  return { ok: true, value };
}

export function requireCount(value: unknown, label: string): InputCheck<number> {
  if (isAbsent(value)) {
    return missingInput(`${label} is missing; a non-negative integer count is required. ${NO_SUBSTITUTION}`);
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    return invalidInput(`${label} is ${describeValue(value)}; a non-negative integer count is required. ${NO_SUBSTITUTION}`);
  }
  if (!Number.isSafeInteger(value)) {
    return invalidInput(`${label} is ${String(value)}, above the largest exact integer 2^53 - 1. ${NO_SUBSTITUTION}`);
  }
  return { ok: true, value };
}

export function requireOneOf<T extends string>(
  value: unknown,
  label: string,
  allowed: readonly T[],
): InputCheck<T> {
  if (isAbsent(value)) {
    return missingInput(`${label} is missing; one of ${allowed.join(", ")} is required. ${NO_SUBSTITUTION}`);
  }
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? { ok: true, value: value as T }
    : invalidInput(`${label} is ${describeValue(value)}; one of ${allowed.join(", ")} is required. ${NO_SUBSTITUTION}`);
}

/** Optional free text: absent or blank becomes null; longer than the bound is rejected, never truncated. */
export function requireText(value: unknown, label: string, maxLength: number): InputCheck<string | null> {
  if (isAbsent(value)) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return invalidInput(`${label} is ${describeValue(value)}; optional free text is required. ${NO_SUBSTITUTION}`);
  }
  if (value.length > maxLength) {
    return statisticalTextTooLong(label, maxLength, value.length);
  }
  return { ok: true, value: value.trim().length === 0 ? null : value };
}

export function statisticalTextTooLong(label: string, maxLength: number, observed: number): InputCheck<never> {
  return invalidInput(
    `${label} has ${observed} characters, above the configured bound maxTextLength = ${maxLength}. The input is rejected, never truncated; raise the limit explicitly if the input is legitimate.`,
  );
}

/**
 * A non-negative extended real supplied either as a finite number or as an
 * explicit infinity kind. Infinity as a JSON number is rejected.
 */
export function requireExtendedNonNegative(
  value: unknown,
  label: string,
  options: { readonly allowNegativeInfinity: boolean },
): InputCheck<ExtendedReal> {
  if (isAbsent(value)) {
    return missingInput(`${label} is missing; a finite number or an explicit extended-real kind is required. ${NO_SUBSTITUTION}`);
  }
  if (typeof value === "number") {
    const finiteCheck = requireFinite(value, label, options.allowNegativeInfinity ? "any" : "non-negative");
    return finiteCheck.ok ? { ok: true, value: finite(finiteCheck.value) } : finiteCheck;
  }
  if (isPlainRecord(value)) {
    if (value["kind"] === "positive-infinity") {
      return { ok: true, value: POSITIVE_INFINITY };
    }
    if (value["kind"] === "negative-infinity" && options.allowNegativeInfinity) {
      return { ok: true, value: NEGATIVE_INFINITY };
    }
  }
  return invalidInput(
    `${label} is ${describeValue(value)}; supply a finite ${options.allowNegativeInfinity ? "number" : "number >= 0"}${
      options.allowNegativeInfinity ? ' or the explicit kind { "kind": "positive-infinity" } or { "kind": "negative-infinity" }' : ' or the explicit kind { "kind": "positive-infinity" }'
    }. Infinity as a JSON number is not accepted. ${NO_SUBSTITUTION}`,
  );
}
