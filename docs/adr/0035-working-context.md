# 0035 · Bounded conversation context and durable task scope

18 December 2026 · [Milestones](../milestones/CTX.md) · [Evidence contracts](0033-evidence-contracts.md) · [Runtime contract](../contracts/CONTEXT-ECONOMY.md)

## Decision

Use the existing MONOLITH transcript as the archive. Keep one rolling checkpoint per conversation. Commit its scope, sequence, source references, estimates and last-pair digest with the reply, usage and audit records. The corresponding usage contains the checkpoint digest. Check all referenced excerpts against the scoped operator messages before reuse. These hashes detect inconsistency. They do not authenticate a database controlled by another writer.

Generation reads at most 16 recent messages, the checkpoint, a bounded set of exact archive comparisons and the preceding usage record when needed. The compiler still accepts a complete transcript for independent callers. Existing chats without a checkpoint start from the available tail and gain a checkpoint on the next commit. There is no retroactive interpretation of the archive. History inspection remains available. The browser requests the committed pair after its known sequence and receives a transcript refresh if behind.

## Scope and compaction

The task is operator input and cannot authorize resource access. Put the checkpoint in an operator message, never in system instructions. Carry the exact objective, constraints, pending criteria and completion count. The current question and policy stay intact. Required context that exceeds a hard limit blocks dispatch.

For ordinary chat, preserve a short opening request and maintain up to 32 short operator excerpts of at most 360 characters. Rank eligible archived requests by exact term overlap with the current request and active objective and criteria. Break ties by recency. Include up to three within 256 additional estimated units and available room. Use no additional inference. Never promote assistant claims to facts. Exclude source payloads, mission handoffs and inline observations from excerpt creation. Linked claim holds prevent transcript recovery. A dropped or summarized exchange cannot satisfy evidence retention.

The recognized ordinary operator prefixes are `Correction:`, `Retraction:`, `Supersedes:` and `Replace previous:`, also with a hyphen delimiter. Each creates a new history boundary. Keep explicit corrections in order, at most eight before requiring scope consolidation. The new boundary retires earlier informal opening text. Put enduring constraints in the task. Long informal instructions, natural-language corrections without a marker and paraphrased references have no recall guarantee. Matching is lexical. Operator edits are the authority for task progress and completion.

Pressure uses estimated mandatory context and the candidate history window divided by the soft budget. The maximum is eight complete exchanges below 40%, five from 40%, three from 60%, two from 75% and one from 85%. Recovery drops optional excerpt retrieval. Recheck the rendered budget. Retain a contiguous suffix and stop at gaps, incomplete pairs, duplicates or irrelevant older turns. Recent clarifications may remain even when they share no keywords. Raw history and compact requests are accounted separately.

## Lifetime and validation

Approved references and handoffs expire after their exchange. The preceding approval never authorizes another read. Explicit conversation retention keeps an inline record available through the next exchange. Replacement of its ID suppresses the old pair. Turn-only records retain the original question and assistant answer in the transcript. A disjoint inline request can use that pair for continuity. A reply containing a complete verbatim turn-only body is excluded from subsequent prompts. This check is not a redaction guarantee for paraphrases or fragments. The full archive and existing mission retention controls remain unchanged.

On a failed reply, rejected update, stale sequence or persistence fault, keep the last committed checkpoint. A retained read must still be visible or resupplied before a dependent decision. The independent verifier can reject a reversal without granting the model access to expired material. No new tool access, provider cache configuration, result caching or automatic answer reuse is enabled.
