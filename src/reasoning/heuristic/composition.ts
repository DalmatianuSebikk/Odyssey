/**
 * M3.1C four-valued evidence composition.
 *
 * Minimal, explicitly specified logical composition over the four approved evidence
 * states (unknown, supported, contradicted, conflict). The rules are the truth tables of
 * Belnap's four-valued logic, expressed through the two independent dimensions of
 * `EvidenceState` (hasSupport, hasContradiction):
 *
 *   NOT a : support := a.hasContradiction, contradiction := a.hasSupport
 *   a AND b: support := a.hasSupport AND b.hasSupport, contradiction := a.hasContradiction OR b.hasContradiction
 *   a OR b : support := a.hasSupport OR b.hasSupport, contradiction := a.hasContradiction AND b.hasContradiction
 *
 * This is logical composition of evidence states. It is NOT probabilistic inference: no
 * weights, no numeric conversion and no confidence are involved. A non-computed evaluation
 * never reaches this module; it is propagated as a status by the runtime, never treated as
 * "unknown" or "contradicted" evidence.
 */

import { createEvidenceState, type EvidenceState, type ObservationId } from "../../contracts/index.ts";

export type CompositionOperator = "and" | "or" | "not";

/** An evaluation's proposition-level outcome together with the observations that carry it. */
export interface VerdictBasis {
  readonly evidenceState: EvidenceState;
  readonly supportingObservationIds: readonly ObservationId[];
  readonly contradictingObservationIds: readonly ObservationId[];
}

export interface ComposedVerdict extends VerdictBasis {
  readonly operator: CompositionOperator;
  readonly operandCount: number;
}

export const COMPOSITION_OPERATORS: readonly CompositionOperator[] = ["and", "or", "not"];

/** Human-readable operator name used in evaluation interpretations. */
export function describeCompositionOperator(operator: CompositionOperator): string {
  switch (operator) {
    case "and":
      return "Conjunction (AND)";
    case "or":
      return "Disjunction (OR)";
    case "not":
      return "Negation (NOT)";
  }
}

/**
 * Compose evidence states. "and" and "or" accept one or more operands and generalise the
 * binary truth tables associatively; "not" accepts exactly one operand.
 */
export function composeEvidenceStates(
  operator: CompositionOperator,
  operands: readonly EvidenceState[],
): EvidenceState {
  if (operands.length === 0) {
    throw new RangeError("Evidence composition requires at least one operand.");
  }
  if (operator === "not") {
    if (operands.length !== 1) {
      throw new RangeError('Evidence composition "not" requires exactly one operand.');
    }
    const operand = operands[0] as EvidenceState;
    return createEvidenceState({
      hasSupport: operand.hasContradiction,
      hasContradiction: operand.hasSupport,
    });
  }
  const hasSupport =
    operator === "and"
      ? operands.every((operand) => operand.hasSupport)
      : operands.some((operand) => operand.hasSupport);
  const hasContradiction =
    operator === "and"
      ? operands.some((operand) => operand.hasContradiction)
      : operands.every((operand) => operand.hasContradiction);
  return createEvidenceState({ hasSupport, hasContradiction });
}

function unique(values: readonly ObservationId[]): ObservationId[] {
  return [...new Set(values)];
}

/**
 * Compose complete verdict bases. The composed state decides which observations are carried:
 * supporting observations are taken from every operand only when the result has support, and
 * contradicting observations only when the result has contradiction, so the result always
 * satisfies the contract rule "evidenceState booleans match the observation id lists".
 */
export function composeVerdicts(
  operator: CompositionOperator,
  operands: readonly VerdictBasis[],
): ComposedVerdict {
  for (const operand of operands) {
    const consistent =
      operand.evidenceState.hasSupport === (operand.supportingObservationIds.length > 0) &&
      operand.evidenceState.hasContradiction === (operand.contradictingObservationIds.length > 0);
    if (!consistent) {
      throw new TypeError("Cannot compose a verdict whose evidence state does not match its observation lists.");
    }
  }
  const evidenceState = composeEvidenceStates(operator, operands.map((operand) => operand.evidenceState));
  const negated = operator === "not";
  const supporting = evidenceState.hasSupport
    ? unique(
        operands.flatMap((operand) =>
          negated ? [...operand.contradictingObservationIds] : [...operand.supportingObservationIds],
        ),
      )
    : [];
  const contradicting = evidenceState.hasContradiction
    ? unique(
        operands.flatMap((operand) =>
          negated ? [...operand.supportingObservationIds] : [...operand.contradictingObservationIds],
        ),
      )
    : [];
  return { operator, operandCount: operands.length, evidenceState, supportingObservationIds: supporting, contradictingObservationIds: contradicting };
}
