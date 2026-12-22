# 0037 · Active constraints and stable prefill boundaries

18 December 2026 · [Context reuse](0036-context-reuse.md) · [Local rerun](../BENCHMARKS.md#corrections-and-aligned-mlx-prefill)

## Operator corrections

The previous compiler kept the original task facts in the prompt while storing each correction as a separate past request. The model sometimes saw both values and the old reply. Whether the correction was in the checkpoint or in the conversation also varied with pruning.

Preserve the original task, messages and correction excerpts. After verifying the checkpoint, project eligible operator updates in sequence onto a copy of the active constraints. Include the current correction before selecting the history or calculating the budget. Recompute the same projection when reopening the workstation. A failed turn cannot persist an update. A progress-only edit keeps the prior corrections. A task replacement or reset starts fresh.

Recognize the established correction, supersedes and replace previous markers for ordinary operator turns. Match a single simple assignment to exactly one task field. Support a label followed by `is`, `=` or `:`, an optional `now`, and a single word or number with an optional unit. Match ordinary noun labels without a leading article and ignoring case. Preserve case for explicit identifiers. The most recent recognized replacement wins. A separate question after the statement remains local to the exchange. Retain trailing instructions. Leave ambiguous assignments, compound rules, retractions and unmatched free text as explicit operator corrections. These cases may still need an operator edit. The parser cannot infer arbitrary paraphrases or convert units.

Source content and assistant replies never enter the assignment interpreter. A task constraint remains operator material and has no access authority. The model can still misapply arithmetic or repeat an incorrect answer in recent history. No dataset names, answer patterns, numerical operations or evaluation-specific exceptions drive the projection.

## MLX checkpoint scheduling

In the installed hybrid model runtime, intermediate checkpoint requests can split a prefill chunk. On three of four fixed prompts, changing only the chunk size reproduced the earlier divergence with caching disabled. The original 128-token checkpoint schedule split a 256-token prefill. Reusing an incomplete final chunk can shift subsequent boundaries as well.

Use a per-worker subclass of the installed MLX APC manager. Disable extra checkpoints at arbitrary divergence positions. Keep exact snapshots at full prefill boundaries only, with one final guard token. Use the same positive step size in generation and in `ScopedPrefixes.options(scope, prefill_step_size=step)`. The default is 256. Steps that do not align with the configured 16-token blocks bypass reuse. Step changes, expiry and scope changes reset the manager. The four-entry memory-only limit remains. This trades some hits for stable execution. The worker must serialize requests and isolate models and tenants.

This applies to the tested MLX hybrid exact-checkpoint path. Other runtime versions, providers, quantizations, batching strategies and numerical precision modes need separate verification. The local-only default remains in place.
