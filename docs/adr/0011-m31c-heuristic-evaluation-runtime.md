# ADR 0011: Deterministic heuristic evaluation runtime (M3.1C)

- **Status:** Accepted
- **Date:** 2026-12-14
- **Related:** [ADR 0010](0010-m31a1-reference-integrity-persistence-and-m31b-math-primitives.md), [REASONING](../contracts/REASONING.md), [M3.1C](../milestones/M3.1C.md)

## Context

M3.1A defined the reasoning records, M3.1A.1 added cross-record reference integrity and
MONOLITH persistence, and M3.1B added deterministic mathematical primitives. Nothing
evaluated a heuristic: records were built by hand in tests, and the source-code-review
domain kept its own ad-hoc trace. M3.1C adds the generic evaluation machinery — a
versioned registry, an evaluation lifecycle, explicit proposition verdicts, four-valued
composition and mathematical composition — without adding a cybersecurity knowledge
library or an execution framework.

## Decisions

1. **The runtime is pure.** `src/reasoning/heuristic/` holds no persistence, policy or
   provider access. It produces reasoning records; it does not store, authorize or
   explain them.
2. **Definitions are versioned and registered.** `HeuristicRegistry` keys heuristics by
   `heuristicId` + `version`, fingerprints the descriptor (definition, inputs,
   dependencies, propositions, applicability, limits or composition) and treats an
   identical re-registration as idempotent and a differing one as a conflict. Method
   bodies are not fingerprinted.
3. **Dependencies are declared and resolved at registration.** A mathematical dependency
   must exist in the primitive catalog with the same id and version; a heuristic
   dependency must already be registered.
4. **The evaluation lifecycle maps every outcome to one existing computation status.**
   Unknown heuristic → `unavailable-model`; foreign-mission or malformed input →
   `invalid-input`; an exceeded bound → `invalid-input` with `boundedLimitApplied`;
   cancellation → `cancelled`; family or domain not applicable → `inapplicable`; a
   missing required input → `missing-observations`; a method exception, an inconsistent
   verdict, an undeclared primitive or an exceeded call budget →
   `optional-subsystem-failed`.
5. **Evidence states come only from an explicit proposition verdict.** A heuristic must
   declare its propositions and return a justified `PropositionVerdict` over the features
   it consumed; the runtime derives the supporting and contradicting observations from
   those features' originating observations. A computed evaluation without a verdict keeps
   `evidenceState: null`. No non-computed outcome carries an evidence state, a measurement
   or observation lists, so missing input, inapplicability, cancellation and failure never
   become negative evidence.
6. **Composition is four-valued and truth-functional, over whole evaluations only.**
   `and`: supported iff every component is supported, contradicted iff any component is;
   `or`: supported iff any component is supported, contradicted iff every component is;
   `not` swaps support and contradiction. A composed evaluation carries no measurement.
   There is no expression language, arithmetic or weighted confidence.
7. **Mathematics is consumed through the M3.1B contract.** Heuristics call
   `computeMathPrimitive` through declared dependencies; the original envelope is kept as
   a record and linked from the evaluation through `derivedFrom`, preserving the algorithm
   identity, version and measurement.
8. **Reuse is session-scoped.** Identical measurements (same algorithm, canonical input and
   provenance) are computed once per session. Evaluation-level cache lookup is deferred.
9. **Identifiers stay mission-attributed.** `evaluationId` includes mission and run;
   `cacheKey` is content-only and emitted only for input-determined statuses.
10. **Limits compose conservatively.** The tighter of the heuristic-declared and
    session-declared bound wins for feature count, primitive calls, components and
    primitive limits.
11. **Persistence goes through one path.** `commitHeuristicEvaluation` validates the record
    set with CHANDRA (`validateReasoningRecordSet`, no model-originated records) and then
    writes through MONOLITH, which re-checks integrity in its transaction. No alternative
    policy supervisor was introduced.
12. **Two M3.1A.1 defects found by the runtime tests were fixed at their owners.**
    CHANDRA now derives evidence index entries from the `scopedEvidence` it admitted
    (caller-declared entries stayed authoritative until [ADR 0012](0012-m31d-trusted-identity-cognition-read-model.md)
    made admitted evidence authoritative), so observations citing evidence resolve
    instead of dangling. MONOLITH now stores the record kind in
    `reasoning_records.node_kind`, whose constraint lists record kinds, and maps it to the
    node kind on read; before, no feature record could be persisted.
13. **Milestone checkpoints are annotated tags, not rewritten history.** M3.1A.1 and
    M3.1B share one commit; both are recoverable by tag and by the file map in the M3.1C
    specification.
14. **No domain heuristic was migrated.** `py-line-guard-v1` keeps its existing trace;
    mapping domain declarations to registered heuristics is a later increment.

## Consequences

- Heuristic evaluation is reproducible offline, needs no provider, network, external
  execution or new privilege, and cannot produce a probability or a security
  classification.
- Historical note (added in M3.1E): the next consequence was superseded by [ADR 0013](0013-m31e-domain-reasoning-producer-and-evidence-dependencies.md); the runtime is now wired into `OdysseyHarness` for the `source-code-review` producer only.
- The runtime is not yet wired into `OdysseyHarness` mission workflows; it is exercised by
  four demonstration heuristics and tests only.
- Method bodies are trusted in-process code: the registry verifies declarations, not
  implementations.
- Amended by [ADR 0012](0012-m31d-trusted-identity-cognition-read-model.md) (M3.1D): the
  measurement broker runs the registered implementation for a declared mathematical identity
  instead of the object a heuristic passes, and evidence admitted to a run's scope is
  authoritative over caller-declared evidence entries.
- Composition stays deliberately small; richer logical forms require a new decision.
