// Approximate numeric equality for test assertions.
// bun:test in this repository exposes no toBeCloseTo matcher, so floating-point
// results are compared against an explicit tolerance instead.
import { expect } from "bun:test";

export function expectClose(actual: number, expected: number, tolerance = 1e-12): void {
  expect(Number.isFinite(actual)).toBe(true);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}
