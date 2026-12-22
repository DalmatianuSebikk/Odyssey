/**
 * Helpers shared by the envelope builders (`computeMathPrimitive` and
 * `computeStatisticalOperation`). Pure functions; no provider, network,
 * persistence or external execution.
 */

export interface ComputeIdentity {
  readonly missionId: string;
  readonly runId: string;
  readonly domainId: string;
  readonly recordedAt: string;
}

/**
 * An envelope without identity cannot be attributed; a missing identity field
 * is a caller programming error, not a property of the measured input.
 */
export function requireComputeIdentity(context: ComputeIdentity, caller: string): void {
  const required: readonly (readonly [string, string])[] = [
    ["missionId", context.missionId],
    ["runId", context.runId],
    ["domainId", context.domainId],
    ["recordedAt", context.recordedAt],
  ];
  for (const [name, value] of required) {
    if (typeof value !== "string" || value.length === 0) {
      throw new TypeError(`${caller} requires a non-empty ${name}.`);
    }
  }
}

/** Elapsed wall-clock milliseconds; null when the clock source is not usable. */
export function durationBetween(clock: () => number, startedAt: number): number | null {
  const elapsed = clock() - startedAt;
  return Number.isFinite(elapsed) ? Math.max(0, elapsed) : null;
}
