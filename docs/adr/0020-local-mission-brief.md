# 0020. Read mission continuity from the existing ledger

Accepted 17 December 2026 for the first [M3.2B-21 to 23 increment](../milestones/M3.2B-21-23.md).

A conversation may refer to a mission whose assessments or outcomes changed in a different session. Replaying transcripts would expose irrelevant text and could reintroduce a superseded answer. A second writable memory store would introduce a second source of truth.

MONOLITH reads a single mission in one SQLite snapshot. The local view uses the existing revision ordering, four evidence states and correction-chain resolver. It preserves opposing evidence, attributes revisions and identifies changes for review. The view cannot update a claim, promote an outcome, authorize an action or infer statistical independence.

The workstation intercepts `/mission` before chat dispatch and renders local data as plain text. This keeps operator visibility separate from provider authorization and avoids changing evaluation prompts. Future model-bound recall requires independently scoped AE-35 selection, CHANDRA checks, evidence and omission accounting, and outcome withholding under [ADR 0018](0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md). Preserve run-specific acquisition provenance under [ADR 0019](0019-run-local-evidence-and-resume.md).

Trade-off. The first view reads the complete mission reasoning and knowledge ledgers on demand. It has no automatic refresh, approved sharing, large-case pagination or relevance scoring. Reopen or refresh the brief after edits.
