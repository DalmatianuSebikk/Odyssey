import { canonicalJson } from "../contracts/index.ts";

/**
 * Explicit M0 estimator identifier.
 * Always labeled as an estimate — never represented as exact provider tokens.
 */
export const AE35_ESTIMATOR_METHOD = "utf8-bytes-div4-ceil-v1" as const;

const utf8Encoder = new TextEncoder();

/**
 * Deterministically estimate context size units from UTF-8 byte length.
 * Uses ceil(byteLength / 4) as a repeatable, monotonic heuristic estimate.
 */
export function estimateTextUnits(text: string): number {
  const bytes = utf8Encoder.encode(text).byteLength;
  if (bytes === 0) {
    return 0;
  }
  return Math.ceil(bytes / 4);
}

/**
 * Deterministically estimate context size units from canonical JSON serialization.
 */
export function estimateStructuredUnits(value: unknown): number {
  return estimateTextUnits(canonicalJson(value));
}
