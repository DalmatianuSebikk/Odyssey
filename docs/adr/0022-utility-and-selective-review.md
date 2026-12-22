# ADR 0022 · Protect evidence and separate criticism from acceptance

Accepted for offline operation, 17 December 2026. Extends [ADR 0018](0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md) and [ADR 0021](0021-mission-context-and-decisions.md).

## Decision

Preserve explicit contradictions under pressure. Rank discretionary items deterministically and expose each consumer's selections, omissions and usage. Keep the first SAL pass independent. Allow a separately authorized second pass on an already adjudicated draft, charging its entire request. Store the resulting annotation with the assessment in the same commit.

## Consequences

The extra call can cost more. The SAL window may fit the evidence alone and block the additional draft. Preserve both sides of the evidence in that case and report the block. The independent assessment remains distinct from the informed second opinion. No model vote changes a label. This limits the intervention to surfacing uncertainty in the report. An accuracy effect is unmeasured.

Cheaper routes require complete paired reports and no lost quality dimension on any matched trial. The comparator makes no routing change. [Implementation and measurement boundaries](../milestones/M3.4-M3.5.md).
