# Conversation context management

## Automatic generation

Implemented in chat, HAL and SAL. See [settings](../MODEL-SETTINGS.md#automatic-generation), [decision](../adr/0048-automatic-generation.md) and [offline checks](../BENCHMARKS.md#automatic-generation). Input packing and reply limits are separate.

## Command output preview

Implemented for pasted or uploaded command logs via the local Caveman MCP. Odyssey verifies recovery, preserves diagnostic lines, explains omissions and shows the original for inspection before optional one-turn use. [Guide](../MCP-INTEGRATIONS.md#command-output) · [Decision](../adr/0049-command-output.md) · [Checks and savings](../BENCHMARKS.md#command-output-compression). No shell runner or automatic evidence compression. Model accuracy on compressed logs remains unmeasured.

## Conversation continuity

[ADR 0047](../adr/0047-chat-continuity.md) · [Budgets](../MODEL-SETTINGS.md#chat-input-and-generation) · [Checks](../BENCHMARKS.md#chat-continuity)

**Working context → Prior answers** starts on **Automatic**. Explicitly independent task instructions can omit past exchanges. **Keep relevant dialogue** overrides that automatic isolation. **Isolate independent questions** requests additional isolation for structured tasks. Follow-ups can retain dialogue. Reopening the conversation resets the preference. History remains bounded by relevance and context limits.

After a cutoff or timeout, look for a **Saved update** receipt. This records a recognized change to an existing task. The attempted answer failed. Check the effective value and ask the outstanding question again without repeating the change. A cancelled request, a blocked request or a stale write cannot silently commit this receipt.

[Product roadmap](../ROADMAP-V0.3.md) · [Decision](../adr/0035-working-context.md) · [Measurements](../BENCHMARKS.md#context-window-verification)

## How to use it

Open **Working context** above the conversation. Enter the objective, constraints and at least one completion criterion. List one item per line. Select **Apply with next message** and send a message. The task becomes persistent when that exchange commits. To mark progress, copy finished criteria into the completed list. Each item must exactly match a criterion. A queued edit can be discarded. A new conversation starts with no queued task.

Use **Clear task with next message** to deliberately start fresh within the same transcript. Replacing the objective, constraints or criteria also resets the active window. Carry forward any still-applicable instructions. Marking partial progress preserves prior corrections. Completing all criteria retires the task after the exchange. Reopen a conversation to recover the last committed checkpoint. A stale edit needs a reload.

The panel shows the last compiled prompt's estimated units, stage, soft and hard limits, kept and excluded message counts, recalled requests and source lifetime. Separate provider fields show input, output, uncached input, cache reads, cache writes and reasoning when available. Unknown values stay unknown. The archive is still available to the operator.

For a simple task constraint such as `Transit time is 14 hours.`, send `Correction: Transit time is now 8 hours.` in a standalone operator turn. Working context displays the effective values separately from the original editable task. Change the task directly for ambiguous or multi-part rules. See [recognition limits](../adr/0037-corrections-and-prefill.md) and the [aligned MLX rerun](../BENCHMARKS.md#corrections-and-aligned-mlx-prefill).

## Implemented phase

| Milestone | Outcome | Offline acceptance evidence |
|---|---|---|
| CTX-01 | Account for system, mission, task and recall, raw history, current request and added source rendering. Record provider counters separately. | Layer sum equals the compiler estimate. Browser renders missing cache counters as unknown. |
| CTX-02 | Version operator scope and completion criteria per mission and conversation. Commit atomically with a successful reply. | Stale edits, forged criteria and failed commits cannot advance scope. |
| CTX-03 | Trim duplicate, off-topic, expired and oversized history. Preserve whole exchanges and bound transcript reads. | Duplicate and distraction checks, hard-budget recovery and long conversation exercise. |
| CTX-04 | Update a structured checkpoint on every commit. Retain short operator requests as exact excerpts. Carry explicit constraints, active criteria and corrections independently of history length. | File-backed restart, recall, progress, completion and scope-reset checks. |
| CTX-05 | Verify checkpoint digest, sequence, scope, last pair and archived text. Prevent a retained follow-up from proceeding after eviction of required context. | Corruption, missing receipt, changed original, rollback, concurrency, omission and required-budget tests. |
| CTX-06 | Expire source access and manage the limited lifetime of inline observations. Retain source provenance in existing usage records. | Replacement, expiry, echoed body, source handoff and bounded follow-up checks. |
| CTX-07 | Reuse content-addressed curated indexes within the current authorization and task. | Changed inputs, revocation, TTL, scope, byte limit and eviction tests. |
| CTX-08 | Opt into endpoint-specific prefix hints and inspect observed provider reads. | Paired local Qwen4 cold and warm runs, offline payload checks and nullable accounting tests. |
| CTX-09 | Incrementally reuse unchanged history calculations. | Full compiler comparison before dispatch and paired cold transcripts across corrections and pruning. |

In **Working context**, select **Local only** for the default. **Rebuild every turn** disables Odyssey reuse. **Local + provider prefix** also requests provider support. **Provider prefix + verify rebuild** checks a clean rebuild before requesting one answer. Opening another chat resets the control to local. The displayed receipt belongs to the last committed turn. Provider options remain experimental after the [local comparison](../BENCHMARKS.md#context-reuse-with-local-qwen4). See [scope and expiration](../adr/0036-context-reuse.md).

## Checked reasoning and CTX-12 exercise

Use `amount = 12` and `rate = 0.25` in the task constraints. Set `fee := amount * rate` to make the derived field available to ordinary questions. Send `Calculate: fee` to check a numeric response against exact arithmetic. This remains a model request. The workstation marks independently computed results. Read the [supported grammar](../adr/0038-checked-state.md) before relying on a calculation.

The [new synthetic benchmark protocol](../../evaluation/long-horizon/README.md) exercises 50-turn missions with corrections, conflicting observations and database reopens. [Results](../BENCHMARKS.md#long-horizon-reasoning-state) separate raw and committed answers. The experimental isolation bundle missed the accuracy gate and remains opt-in. Independent evaluation on cases supplied and adjudicated by others is still required.

## Further qualification

[Local workstation controls](../adr/0041-local-review-controls.md) add CTX-10 tests for concurrent turns, permission changes and cancellation, and CTX-11 item receipts, checkpoint deltas and cache inspection. Shared provider caches and independent CTX-12 evaluation remain unqualified. The timed review rehearsal measures workflow plumbing only.

| Priority | Milestone | Acceptance criteria |
|---|---|---|
| P1 | CTX-10 · Concurrent task isolation | Prove separation of parallel tasks, cancelled work and inherited context, including shared caches. |
| P1 | CTX-11 · Full workstation inspector | Explain individual inclusion decisions, costs, checkpoint differences and cache invalidations with existing disclosure controls. |
| P1 | CTX-12 · Long-horizon evaluation | Use independently scored, previously unseen tasks. Test corrections, conflicts, interruptions, distractions and multiple missions. Compare quality as well as cumulative tokens and latency. |

The initial target is a 40–60% reduction in cumulative input tokens on long-running tasks. Require no lost mandatory instructions, stale evidence reuse or cross-mission disclosure in regression checks. Establish an accuracy non-inferiority margin before the model study. The short deterministic exercise does not satisfy this release gate. Existing M5, M6 and M7 commitments remain open.
