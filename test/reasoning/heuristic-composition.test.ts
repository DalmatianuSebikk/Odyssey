/**
 * M3.1C four-valued evidence composition: complete truth tables for conjunction,
 * disjunction and negation, algebraic properties and observation-list consistency.
 * The composition is logical only: no weights, no numbers, no probabilistic inference.
 */

import { describe, expect, test } from "bun:test";
import { createEvidenceState, type EvidenceState, type EvidenceStateLabel } from "../../src/contracts/index.ts";
import {
  COMPOSITION_OPERATORS,
  composeEvidenceStates,
  composeVerdicts,
  describeCompositionOperator,
  type VerdictBasis,
} from "../../src/reasoning/index.ts";

type Label = EvidenceStateLabel;
const U: Label = "unknown";
const S: Label = "supported";
const C: Label = "contradicted";
const X: Label = "conflict";

/** Operand order used by every table below: unknown, supported, contradicted, conflict. */
const ORDER: readonly Label[] = [U, S, C, X];

const PAIRS: Readonly<Record<Label, readonly [boolean, boolean]>> = {
  unknown: [false, false],
  supported: [true, false],
  contradicted: [false, true],
  conflict: [true, true],
};

function stateOf(label: Label): EvidenceState {
  const [hasSupport, hasContradiction] = PAIRS[label];
  return createEvidenceState({ hasSupport, hasContradiction });
}

// Complete binary truth tables (row = first operand, column = second operand).
// AND: support iff both support; contradiction iff either contradicts.
const AND_TABLE: readonly (readonly Label[])[] = [
  [U, U, C, C],
  [U, S, C, X],
  [C, C, C, C],
  [C, X, C, X],
];
// OR: support iff either supports; contradiction iff both contradict.
// (Truth-functional disjunction: "supported OR contradicted" is supported, not conflict.)
const OR_TABLE: readonly (readonly Label[])[] = [
  [U, S, U, S],
  [S, S, S, S],
  [U, S, C, X],
  [S, S, X, X],
];
// NOT: swaps the two independent dimensions.
const NOT_TABLE: readonly Label[] = [U, C, S, X];

/** The written rule, evaluated directly on the two booleans. */
function rule(operator: "and" | "or", a: Label, b: Label): Label {
  const [as, ac] = PAIRS[a];
  const [bs, bc] = PAIRS[b];
  const hasSupport = operator === "and" ? as && bs : as || bs;
  const hasContradiction = operator === "and" ? ac || bc : ac && bc;
  return (
    ORDER.find((label) => {
      const [s, c] = PAIRS[label];
      return s === hasSupport && c === hasContradiction;
    }) ?? U
  );
}

const basisOf = (label: Label, supporting: readonly string[], contradicting: readonly string[]): VerdictBasis => ({
  evidenceState: stateOf(label),
  supportingObservationIds: [...supporting],
  contradictingObservationIds: [...contradicting],
});

const BASES: Readonly<Record<Label, VerdictBasis>> = {
  unknown: basisOf(U, [], []),
  supported: basisOf(S, ["o-support"], []),
  contradicted: basisOf(C, [], ["o-contradict"]),
  conflict: basisOf(X, ["o-support"], ["o-contradict"]),
};

describe("four-valued composition", () => {
  test("conjunction: complete truth table", () => {
    ORDER.forEach((a, i) =>
      ORDER.forEach((b, j) => {
        expect(composeEvidenceStates("and", [stateOf(a), stateOf(b)]).state).toBe(AND_TABLE[i]?.[j]);
      }),
    );
  });

  test("disjunction: complete truth table", () => {
    ORDER.forEach((a, i) =>
      ORDER.forEach((b, j) => {
        expect(composeEvidenceStates("or", [stateOf(a), stateOf(b)]).state).toBe(OR_TABLE[i]?.[j]);
      }),
    );
  });

  test("negation: complete truth table", () => {
    ORDER.forEach((a, i) => {
      expect(composeEvidenceStates("not", [stateOf(a)]).state).toBe(NOT_TABLE[i]);
    });
  });

  test("the tables match the documented rules over all sixteen operand pairs", () => {
    ORDER.forEach((a, i) =>
      ORDER.forEach((b, j) => {
        expect(AND_TABLE[i]?.[j]).toBe(rule("and", a, b));
        expect(OR_TABLE[i]?.[j]).toBe(rule("or", a, b));
      }),
    );
  });

  test("named cases from the specification", () => {
    const and = (a: Label, b: Label) => composeEvidenceStates("and", [stateOf(a), stateOf(b)]).state;
    const or = (a: Label, b: Label) => composeEvidenceStates("or", [stateOf(a), stateOf(b)]).state;
    expect(and(U, S)).toBe("unknown"); // no support for the conjunction
    expect(and(U, C)).toBe("contradicted"); // one contradicting member is enough
    expect(and(S, C)).toBe("contradicted");
    expect(and(S, X)).toBe("conflict");
    expect(or(U, C)).toBe("unknown"); // not every member is contradicted
    expect(or(U, S)).toBe("supported");
    expect(or(S, C)).toBe("supported"); // one supporting member is enough
    expect(or(X, C)).toBe("conflict"); // every member contradicts, one also supports
    expect(composeEvidenceStates("not", [stateOf(X)]).state).toBe("conflict");
  });

  test("commutativity, De Morgan and double negation hold for every operand pair", () => {
    const not = (state: EvidenceState) => composeEvidenceStates("not", [state]);
    ORDER.forEach((a) =>
      ORDER.forEach((b) => {
        const x = stateOf(a);
        const y = stateOf(b);
        expect(composeEvidenceStates("and", [x, y])).toEqual(composeEvidenceStates("and", [y, x]));
        expect(composeEvidenceStates("or", [x, y])).toEqual(composeEvidenceStates("or", [y, x]));
        expect(not(composeEvidenceStates("and", [x, y]))).toEqual(
          composeEvidenceStates("or", [not(x), not(y)]),
        );
        expect(not(composeEvidenceStates("or", [x, y]))).toEqual(
          composeEvidenceStates("and", [not(x), not(y)]),
        );
        expect(not(not(x))).toEqual(x);
      }),
    );
  });

  test("binary tables generalise to n operands and arity is enforced", () => {
    expect(composeEvidenceStates("and", [stateOf(S), stateOf(C), stateOf(U)]).state).toBe("contradicted");
    expect(composeEvidenceStates("or", [stateOf(S), stateOf(C), stateOf(U)]).state).toBe("supported");
    expect(() => composeEvidenceStates("and", [])).toThrow(RangeError);
    expect(() => composeEvidenceStates("not", [stateOf(S), stateOf(C)])).toThrow(RangeError);
    expect(COMPOSITION_OPERATORS).toEqual(["and", "or", "not"]);
    expect(describeCompositionOperator("and")).toBe("Conjunction (AND)");
    expect(describeCompositionOperator("or")).toBe("Disjunction (OR)");
    expect(describeCompositionOperator("not")).toBe("Negation (NOT)");
  });

  test("composed verdicts carry only the observations their state justifies", () => {
    const and = composeVerdicts("and", [BASES.supported, BASES.contradicted]);
    expect(and.operator).toBe("and");
    expect(and.operandCount).toBe(2);
    expect(and.evidenceState.state).toBe("contradicted");
    expect(and.supportingObservationIds).toEqual([]);
    expect(and.contradictingObservationIds).toEqual(["o-contradict"]);

    const both = composeVerdicts("and", [
      basisOf(S, ["o-1", "o-2"], []),
      basisOf(S, ["o-2", "o-3"], []),
    ]);
    expect(both.evidenceState.state).toBe("supported");
    expect(both.supportingObservationIds).toEqual(["o-1", "o-2", "o-3"]);

    const either = composeVerdicts("or", [BASES.supported, BASES.unknown]);
    expect(either.evidenceState.state).toBe("supported");
    expect(either.supportingObservationIds).toEqual(["o-support"]);

    const clash = composeVerdicts("or", [BASES.conflict, BASES.contradicted]);
    expect(clash.evidenceState.state).toBe("conflict");
    expect(clash.supportingObservationIds).toEqual(["o-support"]);
    expect(clash.contradictingObservationIds).toEqual(["o-contradict"]);

    const negated = composeVerdicts("not", [BASES.supported]);
    expect(negated.evidenceState.state).toBe("contradicted");
    expect(negated.supportingObservationIds).toEqual([]);
    expect(negated.contradictingObservationIds).toEqual(["o-support"]);

    const negatedClash = composeVerdicts("not", [BASES.conflict]);
    expect(negatedClash.evidenceState.state).toBe("conflict");
    expect(negatedClash.supportingObservationIds).toEqual(["o-contradict"]);
    expect(negatedClash.contradictingObservationIds).toEqual(["o-support"]);
  });

  test("an operand whose lists contradict its state is rejected", () => {
    const inconsistent: VerdictBasis = basisOf(S, [], []);
    expect(() => composeVerdicts("and", [inconsistent, BASES.supported])).toThrow(TypeError);
  });

  test("every composed result keeps its lists consistent with its state", () => {
    const operators = ["and", "or", "not"] as const;
    for (const operator of operators) {
      for (const a of ORDER) {
        const operands = operator === "not" ? [[BASES[a]]] : ORDER.map((b) => [BASES[a], BASES[b]]);
        for (const basisList of operands) {
          const result = composeVerdicts(operator, basisList);
          const { hasSupport, hasContradiction } = result.evidenceState;
          expect(result.supportingObservationIds.length > 0).toBe(hasSupport);
          expect(result.contradictingObservationIds.length > 0).toBe(hasContradiction);
        }
      }
    }
  });
});
