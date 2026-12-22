# ADR 0013: Domain reasoning producer and bounded evidence dependencies (M3.1E)

- **Status:** Accepted
- **Date:** 2026-12-14
- **Related:** [ADR 0011](0011-m31c-heuristic-evaluation-runtime.md), [ADR 0012](0012-m31d-trusted-identity-cognition-read-model.md), [REASONING](../contracts/REASONING.md), [M3.1E](../milestones/M3.1E.md)

## Context

The heuristic evaluation runtime (M3.1C) had no caller inside a mission run: `createHeuristicSession` and `commitHeuristicEvaluation` existed, but every real store held no reasoning record. The Cognition workspace (M3.1D) could therefore inspect only synthetic demonstration records. M3.1E connects the existing deterministic reasoning infrastructure to one existing offline assessment workflow without adding any operational cybersecurity capability.

Two constraints shaped the design. First, the reasoning session requires a declared mission family while missions, runs and the CLI carry none. Second, the user requires that evidence dependencies describe provenance without inventing statistical parameters.

## Decisions

1. **A domain declares its producer.** `DomainCapability.reasoningProducer` is optional. A producer restates what the domain's own offline assessment already established as observation and feature records and names the registered heuristic to evaluate. It never changes the assessment, its labels, its citations or the acceptance gate.

2. **The producer runs before any model or critic.** The harness evaluates the producer as pipeline step 3a, after evidence ingest and the context-budget decision and before SAL and HAL, while the run is `running`. Records therefore exist independently of the model draft.

3. **Optional computation never fails the run; integrity still holds.** A not-computed evaluation or a producer exception never fails or alters the run. A CHANDRA rejection persists nothing and persists CHANDRA's own deny audit. A producer exception persists a harness-built audit with reason code `optional-subsystem-failed`. Only a MONOLITH persistence error follows the existing persistence-failure path.

4. **The producer declares the mission family.** The session rule that the family must be declared is kept. Because missions carry no family, each producer declares the family under which its offline workflow evaluates; the static code review evaluates under `blue-teaming`.

5. **Fresh records per run.** No observation or measurement is reused across runs. Two runs that read identical evidence produce identical canonical observations under different producing runs; this duplication is surfaced as a derived `identical-observation` relationship rather than hidden.

6. **Evidence dependencies are derived, bounded and non-statistical.** `deriveEvidenceDependencies` compares records pairwise at read time, within 500 records and 500 relationships per mission, and assigns at most one kind per pair by precedence: declared, identical mathematical input, identical observation, shared derivation ancestor, shared originating evidence, identical algorithm. Every relationship carries `statisticalDependence: "unknown"`. No correlation coefficient, likelihood ratio or probability is derived.

7. **One registry composition root.** `createReasoningRegistry` registers every integrated producer's heuristics and then the offline demonstration definitions. The harness and the web server share one instance, so Cognition inspects the registry the runs use. Cognition marks each definition `mission-producer`, `demonstration-only` or `registered-only`, and reports a subsystem as part of mission runs only within the scope of the integrated producer.

8. **No additional model calls and no persistent cache.** Every record reports `llmCallsUsed: 0`. Session-local measurement reuse is unchanged; persistent reuse across runs is not introduced because no consumer justifies its integrity semantics.

## Consequences

- Exactly one producer is integrated: `odyssey.source-code-review.line-guard-producer` evaluates heuristic `source-code-review.py-line-guard@1.0.0` through primitive `odyssey.information.frequency-distribution@1.0.0` for the `source-code-review` domain.
- Other domains, the demonstration definitions, composed reasoning, hypothesis evaluation and probabilistic reasoning remain outside mission workflows, and the Cognition overview says so.
- A missing prerequisite yields a not-computed evaluation; an observed zero count yields negative evidence. The two are distinguishable in every record.
- Mission family remains a producer-level declaration until missions declare one. Amended by [ADR 0014](0014-m31f-mission-family-domain-knowledge.md): since M3.1F missions declare an optional family and producers declare applicability.
