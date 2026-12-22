# ADR 0010: M3.1A.1 reasoning reference integrity and persistence with M3.1B deterministic mathematical primitives

- **Status:** Accepted (implemented and verified offline)
- **Date:** 2026-12-14
- **Related:** [ADR 0009](0009-m25-baseline-and-m31a-reasoning-contracts.md), [ADR 0005](0005-m0-harness-core-components-and-evidence-linking.md), [REASONING](../contracts/REASONING.md), [M3.1A.1–M3.1B Milestone Spec](../milestones/M3.1A.1-M3.1B.md), [ROADMAP](../ROADMAP.md)

## Context

M3.1A delivered shared reasoning contracts but left three gaps before any engine could be built on them: nothing checked that references between reasoning records resolve inside the mission, no store persisted reasoning records, and a cancelled computation was described by a metadata flag separate from the computation status.

At the same time M3.1B needed a deterministic mathematical library that returns measurements without inventing probabilities, stays reproducible for identical inputs and never blocks or weakens the investigation pipeline.

## Decisions

1. **Reference integrity is a pure contract; CHANDRA decides; MONOLITH re-checks.**
   - `src/contracts/reasoning-integrity.ts` validates a batch of foundational records against a supplied scope with no I/O.
   - `ChandraSupervisor.validateReasoningRecordSet` is the policy boundary and emits the audit record.
   - `MonolithStore.recordReasoningRecords` repeats the integrity check inside its own transaction, because storage must not trust that a caller validated.
2. **The producing run is immutable and historical records are referenced, never re-recorded.**
   - Each record's `runId` is its producing run. A write requires new records to belong to the current run.
   - A record may reference another run's records only when that run is a terminal same-mission ancestor reached through the `parentRunId` chain, with depth bounded at 64 and truncation failing closed.
   - `reasoning_run_links` records which runs reference a record, mirroring the existing `evidence_run_links` convention. Run identity validation is therefore strengthened rather than relaxed.
3. **Derivation relations split into causal and assertional classes.**
   - Causal relations (`derived-from`, `normalized-from`, `evaluated-from`, `revises`) must be acyclic. Assertional relations (`supports`, `contradicts`) are never cycle-checked, and no rule is imposed on general graphs, behavioral models or future automata.
   - Cycle detection traverses causal edges within the write batch under a budget (default 10,000 nodes) and fails closed when the budget is exceeded. Persisted nodes are not re-traversed because immutable records cannot reference nodes created later.
4. **Stored records are immutable and first-write-wins.**
   - The semantic digest excludes timestamps, wall-clock duration and the runtime trust stamp, so re-deriving the same record is idempotent.
   - The same node ID with a different digest is `reasoning-record-conflict`.
5. **A record set must declare which records are model-originated.**
   - Record sets mix deterministic, operator and model-produced records. A single trusted identity applied to every record would either flag each deterministic record or let raw model output claim a deterministic source.
   - The producer supplies `modelOriginatedNodeIds`; the trusted identity is applied only there and to records that carry model-generated attribution.
6. **Cancellation is a computation status, not a flag.**
   - `cancelled` joined `ComputationStatus` and the `ComputationalMetadata.cancelled` flag was removed, leaving one status system.
   - Only computed results carry a measurement or mathematical detail. A cache key is allowed only for statuses determined by the input alone.
7. **The mathematical library lives in `src/reasoning/` behind `ReasoningResultEnvelope`.**
   - Primitives are pure functions with a versioned `AlgorithmIdentity`; they make no provider call and depend on no component.
   - `computeMathPrimitive` is the only bridge to the contract. Nothing in `OdysseyHarness` calls it yet.
8. **Undefined and inapplicable results are reported, never substituted.**
   - Empty input, an undersized sample, a non-finite element and a non-finite result are `invalid-input`.
   - A zero-variance z-score and a 0/0 ratio are `inapplicable`. Hamming distance is not padded.
   - Exceeding a size bound is `invalid-input` with `boundedLimitApplied: true`; inputs are never truncated.
9. **Conventions are explicit in every result.**
   - Population and sample variance are separate algorithm IDs; `z-score` requires `varianceConvention`.
   - Strings are measured in Unicode code points without normalization. Entropy is in bits (base 2) with a zero-frequency limit of 0, and code-point and byte alphabets are separate measurements.
   - A computed measurement carries `unavailable-model` uncertainty: no statistical model assigns it a probability.
10. **Input validation is owned by the numerical kernels.**
    - Finiteness and shape checks run in the kernels before any size check, so every caller, direct or through a composite primitive, receives the same rejection.
11. **Identity and reuse keys are separated.**
    - `resultId` includes mission and run. `cacheKey` includes only algorithm, version and input digest, so identical inputs share a cache key across runs without sharing identity.
12. **Stale status wording and milestone labels were corrected; the domain trace was not migrated.**
    - `docs/ARCHITECTURE.md` and `docs/contracts/EVIDENCE.md` no longer describe all behavior as unimplemented.
    - `package.json` version and the CLI usage header reflect the current state instead of M0/M1.
    - `py-line-guard-v1` still emits its existing trace; migrating it is left for a milestone with a heuristic runtime.

## Consequences

- A future math, symbolic, graph or statistical engine can emit records that are reference-checked, attributable to a producing run and persisted atomically without changing HAL, SAL, DISCOVERY or AE-35.
- Operators can distinguish a deterministic measurement from a model interpretation and from an unavailable or inapplicable computation.
- Cycle detection is batch-scoped and dependency records remain declared rather than derived; both are recorded as limitations.
- Reasoning records have no read model and no runtime producer, so nothing user-visible changes in M0–M2 behavior.
- Adding a persisted record kind later requires extending the node-kind check, the integrity grammar and the semantic digest rules together.
