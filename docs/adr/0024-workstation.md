# 0024 · Bind local export to the reviewed mission snapshot

Accepted 17 December 2026 · [M3.7](../milestones/M3.7.md)

A brief digest alone does not capture every usage record. A chat turn or review can change the accounting without changing a hypothesis.

Read the mission, runs, contexts, reviews and usage within one MONOLITH read transaction. Reuse the mission projection for dependency flags, withholding and corrected outcomes. Keep independent and post-draft reviews distinct. Count each recorded provider operation once. Never infer a missing token field or price.

The workstation hashes the canonical JSON projection including the mission digest and usage. The local export request supplies only that fingerprint and an explicit review acknowledgement. Rebuild the projection under the same mission scope and reject changes with HTTP 409. Download the server response in the browser. The acknowledgement records a UI choice and provides no independent evidence of human review.

This is an additive read path with no schema migration, model call, target access or new authorization. The full in-memory projection trades memory for a consistent preview. The conversation bar requests a separate compact usage summary. A rollback can restore the prior web bundle and server together without changing stored missions.
