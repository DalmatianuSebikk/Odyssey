# 0047 · Preserve operator changes and size chat independently

Accepted for local chat. Extends [working context](0035-working-context.md) and [correction transitions](0039-correction-transitions.md).

## Problem

The old eight-exchange transcript tail could force an older declaration into a compressed excerpt even with substantial context available. Questions, operator inputs and the assistant’s speculative replies then competed for attention. Complete history was also wasteful on tasks that explicitly separated requests. A generation cutoff discarded a valid operator correction and left older settings active.

## Decisions

* Use the existing short transcript read by default. When current terms overlap both recent and older short operator entries, read at most 32 pairs. Retain complete exchanges in order, within the active task, remaining input budget, source lifetime and compaction boundaries. The expanded read is disabled for one-turn sources, linked runs and changes in scope. Under the highest context pressure, allow one matching operator excerpt if space remains. Never manufacture a summary or add an assistant statement to the operator excerpts.
* Mark explicit formatting instructions in the task projection. Preserve the rest of each instruction and never search a generated explanation for a favorable answer. Keep the previous value, active value and transition type on the change turn only.
* Automatic history selection recognizes simple unconditional task instructions for independent work. References to previous answers retain dialogue. An operator can choose to keep dialogue instead. These cues are heuristic. Ambiguous requests need review.
* A recognized, unambiguous change to an existing task can outlive a provider output cutoff or timeout. When generation fails in one of these ways, commit the operator message and a local update receipt through the ordinary transactional sequence check. Keep the failed generation status and provider usage. Return an error with the receipt separately. Neither an incomplete answer nor a receipt can become a successful model answer. Expire this exchange before the following prompt. The corrected field stays in the task. Rejections, cancellation, concurrent changes, new task edits and restricted source turns do not use this path.
* Chat uses a separate automatic input budget while preserving pinned run defaults. Explicit settings remain authoritative. Token budgets do not guarantee actual tokenizer fit. Model output length and the input context ceiling serve different purposes.

## Limits

Operator statements are inputs, not external corroboration. Keyword overlap cannot establish a semantic match. Context, model and provider choices can change quality. A local comparison of tool schemas evaluates prompt overhead only. Decisions about external integrations need their own evidence. See [measurements](../BENCHMARKS.md#chat-continuity).
