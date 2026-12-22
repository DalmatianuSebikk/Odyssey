# ADR 0026 · Separate private case records from reusable cognition

Accepted for the local [M5](../milestones/M5.md) implementation on 17 December 2026.

Professional records include private narrative and judgments. Reusing these as evidence could disclose information or feed an operator's conclusion into a later answer. Re-rendering a corrected case could also change a document a reviewer had already issued.

## Decision

Use a mission-scoped append-only event table. Bind each event to its predecessor and keep the authorization audit and snapshot comparison in the write transaction. Store the exact approved outputs once. Validate the event chain when projecting a case. Bind review to the selected evidence, upstream dependencies, corrections, linked decisions, revisions and active source pins. An unrelated mission write invalidates an outstanding form without automatically reopening every case.

Only review holds affect the eligibility of linked results and assessments. Rejection, correction, dependency changes and explicit withholding can restrict reuse. No case can promote a claim or clear a separate review gate. Existing mission snapshots invalidate in-flight replies. Keep private case contents behind explicit inspection. Generate receipts from a small controlled vocabulary and counts.

## Consequences

The additional SQLite table leaves earlier runs intact. Older binaries ignore case holds. Avoid serving a populated M5 store with an older runtime. Preserve a matching database backup before rollback. The chain checks internal consistency. Independent tamper evidence and authenticated reviewer identity remain open. Local history, stored documents and repeated projections cost space and time. Measure larger stores before shared deployment.
