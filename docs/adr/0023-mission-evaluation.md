# ADR 0023 · Separate mission evaluation from historical comparisons

Accepted for offline operation, 17 December 2026. Extends [ADR 0022](0022-utility-and-selective-review.md).

## Decision

Use an isolated `mission-v1` study with six arms. Exercise production assessment, context, review and persistence paths through a deterministic adapter. Keep scoring keys outside the execution function. Freeze the complete schedule before the first call, rotate arm order and preserve all attempts. Rebuild scores from stored drafts before replay. Compare interventions within a model and uncertainty across cases. Track missed deliveries even for incomplete pairs.

## Consequences

The [study](../milestones/M3.6.md) can test wiring, validate provenance, reproduce grades and collect independent reviews without calling a model. Historical A–E records keep their original interpretation. A local archive digest cannot prove operator identity or independence. Only human and model measurements on appropriate held-out data can address the empirical targets. The evaluator has no authority to alter a mission, a model route or a release decision.
