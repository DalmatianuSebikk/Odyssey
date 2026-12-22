import { describe, expect, test } from "bun:test";
import {
  M0_PERMITTED_RUN_TRANSITIONS,
  isPermittedRunTransition,
  isTerminalRunState,
  type RunState,
} from "../../src/contracts/index.ts";

const ALL_M0_STATES: readonly RunState[] = [
  "pending",
  "running",
  "suspended",
  "completed",
  "partial",
  "failed",
  "cancelled",
];

const TERMINAL_STATES: readonly RunState[] = ["completed", "partial", "failed", "cancelled"];
const NON_TERMINAL_STATES: readonly RunState[] = ["pending", "running", "suspended"];

describe("M0 run lifecycle transition table (RUN-LIFECYCLE.md)", () => {
  test("contains exactly the strict 7-state M0 set (no deferred recovering/awaiting-input)", () => {
    expect(Object.keys(M0_PERMITTED_RUN_TRANSITIONS).sort()).toEqual([...ALL_M0_STATES].sort());
  });

  test("terminal states never reopen or transition anywhere", () => {
    for (const terminal of TERMINAL_STATES) {
      expect(isTerminalRunState(terminal)).toBe(true);
      for (const target of ALL_M0_STATES) {
        expect(isPermittedRunTransition(terminal, target)).toBe(false);
      }
    }
    for (const active of NON_TERMINAL_STATES) {
      expect(isTerminalRunState(active)).toBe(false);
    }
  });

  test("enforces exact permitted transitions for pending, running, and suspended", () => {
    const expected: Record<RunState, readonly RunState[]> = {
      pending: ["running", "cancelled", "failed"],
      running: ["completed", "partial", "suspended", "failed", "cancelled"],
      suspended: ["running", "cancelled", "failed"],
      completed: [],
      partial: [],
      failed: [],
      cancelled: [],
    };
    for (const from of ALL_M0_STATES) {
      for (const to of ALL_M0_STATES) {
        expect(isPermittedRunTransition(from, to)).toBe(expected[from].includes(to));
      }
    }
  });
});
