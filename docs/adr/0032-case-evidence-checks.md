# 0032 · Stage 1 case evidence checks

18 December 2026 · [Workflow and limits](../milestones/M5-stage1.md) · [Local recheck](../BENCHMARKS.md#stage-1-qwen4-recheck)

## Decision

Use one mission-scoped, append-only sequence for review mode changes and evidence checks. Store resolution separately from the classification, historical model result and human disposition. A receipt can establish that a pinned field matched a proposed value. It cannot establish the authenticity of the source, prove that all relevant evidence was supplied, or certify an incident.

The decision to read depends on completeness, availability and the declared need. AE-35 owns that decision. The model may request one optional observation in a typed conversation. A known missing dependency or eligible partial collection requires a read. For professional case reviews, a human declares the fact and the primary and optional records. The harness checks the primary first. A missing fact or explicit comparison can require the second record. A request never authorizes itself. CHANDRA checks mission case access. Reference membership and digest are checked before using a supplied record. Each approval covers a single check on a current snapshot. This design deliberately leaves general public search, write-capable integrations and delegated execution to their respective milestones.

## State and verification

MONOLITH writes the event and audit together after rechecking the snapshot. History is chained by mission and event digest. A new review changes the digest used by the existing handoff and source-selection controls. Empty review histories retain the earlier snapshot format. The added SQLite table and index require no rewrite of existing case events. Back up the database before upgrading. An older reader cannot enforce the new holds. To roll back, restore the pre-upgrade backup and preserve the newer database separately.

Current obligations are keyed by case, top-level field and operation. An unresolved comparison cannot be dropped within the same revision. Changing a cited record makes the dependent check stale. Existing mission dependency and case review rules still apply. A case hold suppresses reuse of its linked claim in the mission projection, the approved preview, historical assessment selection and linked chat. The approved preview carries a count of unresolved facts. Neither raw case content nor expected values are added to the model's system message. Archived editions remain historical records.

Closed-choice chat keeps the single-object output boundary. A fresh, uniquely satisfying set of declared checks can correct a preceding unverified prediction. When the caller declares decision-bearing fields, unrelated field edits cannot justify a reversal. Free-form chat and scoped citation review retain their existing separate contracts. Numeric case totals are limited to nonempty arrays of safe integers with safe intermediate totals. This is a bounded check, not a general calculation engine.

## Scope

Laboratory, individual and collaborative are mission working modes with the same existing source permissions. Collaborative review still uses local recorded operator names. Multi-user authentication and role separation remain M6. Frozen replay displays recorded state and blocks new generation and resource requests through the mission runtime. It does not cancel requests already in flight, replay a historical provider session or isolate unrelated applications. No new external service or paid model is enabled.
