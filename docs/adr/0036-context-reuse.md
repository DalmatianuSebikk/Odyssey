# 0036 · Scoped reuse and verified reconstruction

18 December 2026 · [Working context](0035-working-context.md) · [Results](../BENCHMARKS.md#context-reuse-with-local-qwen4)

## Decision

Default to local reuse in ordinary conversation. Keep the existing prompt, scope, accounting, authorization, retention and review rules. Recompute query matches, budget selection, active constraints, corrections, mission state and final rendering each turn. Reuse only content-dependent calculations.

**CTX-07** indexes curated Markdown only after selection has passed the current mission and catalogue checks. Key on the mission snapshot, catalogue digest, run and canonical document including its bytes, hash, revision, licence and limitations. Recheck declared content hashes. Re-read and reauthorize on every turn. Inline observations and informational tools cannot populate this index. Indexes contain source text and remain process-local. Revocation prevents reuse on the next access. Entries can remain resident until replacement, eviction or store close.

**CTX-09** binds a private working set to the store, mission, conversation, task, policy, model identity, system prompt and linked run. The immediately preceding committed sequence must match. A task edit, completion boundary or marked correction discards previous dependencies. Validate each history message by sequence, ID and digest of role and content before reusing its estimated units. Use the resulting digests for duplicate exchange checks. Keep at most the loaded tail, 32 indexes and 512 KiB of serialized index data per conversation. Limit each store to 16 conversations. Expire reuse after five minutes without extending the deadline on a hit. Publish the new generation only after the exchange commits. Closing the store discards cache access.

Verification compiles from the same authorized input again with reuse disabled. Compare canonical hashes of the complete compiler results, including messages, omissions, selections and estimates, before adding operational counters. Abort on disagreement before sending a model request. The comparison shares the compiler and input snapshot. It cannot catch a mistake common to both paths.

## Provider prefixes

**CTX-08** is opt-in. Exclude source turns, inline observations, handoffs, linked conversations and the turn immediately after a source observation. The adapter derives an opaque key from a fresh session identifier and the endpoint, model, options and system messages. Loopback OpenAI-compatible requests can carry `x-odyssey-prefix-scope`. The native OpenAI origin can receive `prompt_cache_key`. The native Anthropic origin can receive an ephemeral system block. Avoid replacing a configured hint. Other compatible origins get no synthesized hint. Provider retention and automatic caching remain outside the control of this switch. A hint cannot authorize a request.

For a serialized, isolated MLX worker, instantiate `ScopedPrefixes` from `scripts/odyssey_mlx_cache.py` once per loaded model. Pass the received header or None to `options` for every generation and pass its result as keyword arguments to mlx_vlm.generate. Report the returned prompt_tokens and cached_tokens. The original optional helper used four in-memory checkpoints and a 128-token interval. [ADR 0037](0037-corrections-and-prefill.md) supersedes this interval with alignment to the generation step. Missing or changed scope and expiry reset it. It installs no runtime and launches no server. A generic local endpoint can ignore the header.

## Limitations

Provider evidence is separate from local counters. Cache reads above total input are inconsistent and excluded from normalized OpenAI-compatible counts. A zero is a measured miss. Missing fields are unknown. Cache writes and reasoning can overlap other categories. Never subtract cache reads from the model's context capacity.

Provider prefix caching remains experimental. Identical tokenized input can produce different answers under different prefill execution paths. Full context equality cannot guarantee equivalent generation. CTX-10 through CTX-12 and provider-specific acceptance remain open.
