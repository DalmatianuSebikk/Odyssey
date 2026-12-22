# ADR 0015: Experimental probability mathematics and the Cognition laboratory (M3.2A)

- **Status:** Accepted
- **Date:** 2026-12-15
- **Related:** [M3.2A Specification](../milestones/M3.2A.md), [ADR 0010](0010-m31a1-reference-integrity-persistence-and-m31b-math-primitives.md), [ADR 0012](0012-m31d-trusted-identity-cognition-read-model.md), [REASONING](../contracts/REASONING.md)

## Context

The reasoning layer had deterministic measurement primitives, four-valued evidence states, heuristic
evaluation and uncertainty contracts, but no probability mathematics: no odds or log-odds, no Bayes
update, no sensitivity analysis, no prediction loss, no parameter estimation. The roadmap requires
those foundations before persistent hypotheses, calibration or learning, under hard constraints:
meaningful infinities must stay explicit rather than become arbitrary finite numbers, unknown
statistical dependency must stay unknown, no probability may be invented for a mission assessment,
and nothing may be calibrated or learned from production records. Two architectural questions
followed. First, `MathPrimitive` requires a finite quantitative measurement and its envelope
hard-codes the deterministic-symbolic mode, while a log-odds of p = 1 or an incorrect certain
forecast are legitimately infinite. Second, the Cognition workspace is read-only and its tests
forbid any metric in its read views, while the directive requires an inspectable laboratory.

## Decisions

1. **Statistical operations are a sibling of the math primitives under the same trusted registry,
   not an extension of `MathPrimitive` and not a parallel runtime.** `StatisticalOperation`
   (`src/reasoning/statistical-*.ts`) reuses the result envelope, computation statuses, versioning,
   canonical input identity, cancellation and bounded-computation mechanisms through
   `computeStatisticalOperation`. `HeuristicRegistry` holds them (`resolveStatisticalOperation`,
   `listStatisticalOperations`) so that callers name `id@version` and the registered implementation
   executes. `MATH_PRIMITIVES` is unchanged.
2. **Meaningful infinities are explicit serializable values.** `mathematical.result` carries an
   `ExtendedReal` (`finite` / `positive-infinity` / `negative-infinity`); the envelope `measurement`
   is `null` when no finite headline exists, with a normalization note stating the exact value.
   Computational overflow stays a failure (`invalid-input` or `null` with the exact log ratio) and
   is never confused with mathematical infinity.
3. **Only a Bayes update claims a probability, and only as experimental.** Its uncertainty is
   `experimental` (uncalibrated, candidate model) and carries a structured provenance record; every
   other operation returns `unavailable` uncertainty with a specific reason. `computeStatisticalOperation`
   requires an explicit parameter source; there is no default origin. No mission probability is
   produced and evidence semantics are unchanged.
4. **Sequential updates require an explicit dependency assumption.** Conditional likelihood ratios
   are applied in log-odds space with an inspectable trail; conditional independence needs a written
   justification and forbids repeated observation keys; an unknown dependency never aggregates two
   or more steps. Indeterminate combinations are `inapplicable`.
5. **A sensitivity range is labelled as an assumption.** Endpoint evaluation is valid only because
   the binary update is monotone; the result states that it is neither a confidence interval nor a
   credible interval and implies no joint distribution.
6. **Loss keeps its infinities and its exclusions visible.** An incorrect certain prediction keeps
   infinite log loss; unresolved outcomes are excluded and counted, never treated as negatives; an
   invalid item rejects the whole dataset.
7. **Parameter provenance becomes structured but optional.** `ParameterProvenanceRecord` is added
   to the two probability-carrying uncertainty types, validated by weakest parameter origin and
   against the model version. A valid record does not set `calibrated` and does not prove
   reliability; `parameterProvenance` remains as free-form text for compatibility.
8. **The Cognition read views stay read-only and number-free; one route computes.** The mathematics
   catalogue gained a declarative `statistical` section. A new Laboratory tab calls
   `POST /api/cognition/laboratory`, which resolves through the trusted registry, computes under the
   demonstration identity behind the existing loopback/session/Origin/JSON/body-size boundary, labels
   the source as synthetic or operator-supplied, and persists nothing. The Learning view lists the
   available loss mathematics beside the planned items, which stay planned.

## Consequences

- The subsystem is reusable across mission families and independent of the LLM: deterministic,
  offline, no provider calls, no persistence, no new privilege.
- Existing missions, producers, records and the fourteen measurement primitives are unaffected
  (`test/reasoning/envelope.test.ts`, `heuristic-trusted-primitive.test.ts` unchanged).
- Envelopes with a `null` measurement but a valid `mathematical.result` are now a normal outcome
  for infinite results; consumers must read `mathematical.result`, not only `measurement`.
- `empirically-evaluated` uncertainty still cannot be produced by any code: calibration, parameter
  estimation from records, hypothesis persistence and the learning ledger remain future milestones
  (M3.2B–M3.2D).
- Browser verification of the real workspace found one defect that the API and text tests missed:
  the laboratory re-rendered into the view container and removed the Cognition header and tabs after
  the first result. It was fixed (laboratory renders into its own root) before the checkpoint, which
  confirms the rule that the workstation is verified in a browser, not only by text scanning.
- The registry identifies an operation by id and version and does not fingerprint method bodies;
  this is unchanged from the primitives and remains a stated limitation.
