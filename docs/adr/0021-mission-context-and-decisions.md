# 0021. Pin mission context and preserve review decisions

Accepted 17 December 2026 for [M3.2B-21 to 23](../milestones/M3.2B-21-23.md). Extends [ADR 0020](0020-local-mission-brief.md) and preserves [independent context compilation](0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md) and [acquisition scope](0019-run-local-evidence-and-resume.md).

A relevant previous interpretation can help a reviewer. An obsolete rationale, later outcome or second conversation can contaminate the answer. Preserve a shared evidence and revision model while selecting different views at each boundary.

MONOLITH reads a single SQLite snapshot. Its digest covers mission metadata, acquisitions, reasoning, knowledge, result summaries, checkpoints and operator decisions. Usage, chat messages and ordinary audit writes do not invalidate it. Each accepted result or revision decision is immutable and linked to its predecessor. The decision and its CHANDRA audit commit together under a writer lock. Operator names document attribution within one trusted local session. They provide no authentication across people.

The workstation shows paginated records locally. The explicit chat attachment includes bounded structured status and slot numbers only. Its digest commits to both selection and snapshot. An ordinary chat has no implicit attachment. Linked conversations retain their earlier run-specific context subject to the current review gate. Mission-bound deltas wait for a successful commit to avoid exposing a reply already known to be stale. This delays first display. Standard unlinked chat retains live streaming.

Assessment runs with a history allocation already authorize historical interpretations. HAL and SAL each obtain their own current filtered view and AE-35 budget. The pipeline withholds all outcome rows and stale revisions before ranking. Historical interpretations retain their original attribution and remain untrusted. Neither model may cite them as current evidence. A review decision cannot change the measured state or grant execution rights. Legacy runs without history allocations retain their existing prompt path.

A page limits output rows. Projection and digest computation still read the complete ledger to identify dependencies and corrections that may be on other pages. Deployment-scale performance, independent operator identity and natural-language adjudication require separate evaluation. No model quality or latency claim follows from these checks.
