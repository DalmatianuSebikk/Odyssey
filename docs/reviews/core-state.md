# Odyssey core review · 18 December 2026

[Decision record](../adr/0038-checked-state.md) · [Local study](../BENCHMARKS.md#long-horizon-reasoning-state) · [Roadmap](../ROADMAP-V0.3.md)

## Review boundary

This is a focused implementation review of conversation cognition, model delivery, evidence selection, persistent state and offline verification. It includes a review of the patch against the initial working tree and the original failing cases. It is a self-review. It does not certify every line of Odyssey, production readiness, external service behavior or real-world security performance. Existing changes in the working tree remain in place.

## Release decision

**Hold the broad isolation change behind an explicit setting.** The new synthetic test showed 12 gains and 32 losses per revised arm against archived CTX-06. It did not establish the performance of the final default. A 32-token ceiling produced 134 incomplete replies per revised arm. The engine can reproduce a bad decision reliably. Prefix reuse matched all local generations and lowered uncached work, so it remains a separate opt-in optimization. Keep precise arithmetic available by explicit request. Do not claim improved general reasoning, or infer operational quality from fixture coverage.

## What was traced

| Boundary | What the code does | Evidence or open issue |
|---|---|---|
| Workstation and API | Both chat routes carry the task and reuse mode into the harness. The streamed route returns the committed pair and last profile. | Chromium exercises the task, correction, checked response, reopening, stale rejection and retained original editor. |
| Task and authorization | `src/harness/runner.ts` gates persistence and mission access, loads the current sequence and resolves active scope. | New task updates still require the current sequence. Tests cover a competing correction while a calculation is in flight. |
| Context compiler | `src/ae35/working-context.ts` projects corrections, separates inputs and prior replies, and charges required context before optional history. | The clean rebuild check uses the same compiler. It detects divergence between paths and cannot detect an error common to both. |
| Computation | `src/reasoning/checked-expression.ts` uses exact arithmetic, bounded parsing and typed dependencies. | Cross-checked 5,000 generated expressions against Python fractions. No semantic proof for arbitrary prose. |
| Evidence and decisions | `src/knowledge/inline-decision.ts` validates required records, facts and declared decision checks. The new scalar path cannot consume source bodies or propose a read. | Without explicit decision checks, a well-formed answer can still be unverified. Preserve that distinction through reporting. |
| Model and delivery | `src/hal/provider/adapter.ts` produces the provider result. The harness selects the accepted answer before publishing calculated output. | Consumers must use the committed message. Display both raw and accepted scores in offline studies. |
| Storage | `src/monolith/store.ts` validates checkpoint continuity and referenced excerpts, then atomically commits the pair, checkpoint and receipts. | Hashes check consistency within one trust boundary. Separate role and deployment work remains. |
| Extensions | The offline integration audit exercised seven configurations and rejected all seven altered controls in the full fixture. | That is fixture evidence only. No live MCP or hosted provider qualification was attempted. |
| Evaluation | The new generator, oracle, local bridge and replay checks live in `evaluation/long-horizon/`. | Two synthetic scenarios repeated with related turns. Require independent human and external evidence before product claims. |

## Findings addressed

1. A previous model error could reappear in the next independent task decision. Typed operator state now has a separate path from conversation history. Isolation is opt-in and explicit follow-ups can retain dialogue.
2. Excluded assistant output still altered recall through its length. When the alternate reply grew from eleven characters to 9,900 characters, only 82 of 200 subsequent prompt pairs stayed identical across two scripted missions. After removing excluded dialogue from pressure accounting, 200 of 200 pairs matched. The test varied only the reply body. Four reopens per conversation exercised persistence.
3. An unresolved retraction could show an obsolete computed field during the retraction itself. The current change now participates in invalidation before dispatch.
4. A retained one-turn observation could accompany an unrelated exact calculation. The calculation now excludes it even if conversational continuity would otherwise be allowed.
5. The first study driver submitted task setup only on the first attempt. A truncated first reply meant that subsequent questions lacked the task. The first attempt was abandoned unscored. Fresh runs carry the pending setup to the next distinct question until a successful commit. The scorer rejects partial or duplicated runs.
6. A wrong raw number could reach a stream or become a future answer. Explicit checked responses now use a separate attribution and publish only after commit. A forced concurrent correction caused the stale request to return no deltas.

7. A failed correction looked like a normal operator message in the workstation. The new code holds correction and task acknowledgments until persistence succeeds, removes unconfirmed messages from the visible transcript and warns about the saved state. A regression proves the prior value survives a truncated response and that a subsequent successful callback observes the committed pair. Chromium covered an explicit error and a stream ending without a terminal event. Further work is needed to reconcile a client disconnect after a server commit.
8. The structured-context default failed the routing accuracy gate. Both API routes now validate a per-request opt-in. Browser reopening resets the control. Verified reuse invalidates cached state when the operator switches the mode. Experimental and ordinary requests coexist without silently changing later turns.

## Prioritized revision plan

**Release blocker.** Use a fresh set of independently written tasks to compare the last qualified release, the final default and a direct model control. Vary one factor at a time. First compare 32 and 128 output tokens with the same model and history. Next vary label projection and then answer isolation. Measure committed answers, truncated attempts, missed corrections and raw answers separately. Predeclare accuracy and token thresholds. Retire the existing questions from blind testing. A larger ceiling cannot repair evidence selection on its own.



**First, preserve evidence and operator control.** Expose which task fields and retained excerpts a decision used, why each conflicted field was withheld and which historical answer the operator requested. Link the receipt to the exact task version. A reviewer should be able to reproduce the delivered value without reading internal model reasoning. Extend CTX-10 with overlapping cancellations, parallel missions, store shutdown and provider-worker isolation. Exercise different users and roles before any shared service.

**Second, separate four responsibilities in the harness.** At review time the harness runner was 4,288 lines, the store 2,919 and the web API 2,242. Extract preparation, provider invocation, answer review and commit as typed steps behind the existing public interface. Keep one owner for policy decisions, one storage transaction and one dispatch budget. First capture golden fixtures for stale turns, cancellation, correction edits, source selection, streaming and exact replies. Require unchanged privacy behavior, prompts and accounting during extraction.

**Third, strengthen independent decision checks.** Keep arithmetic, evidence-backed classifications, prose answers and recommendations separate in scorecards. Add explicit human adjudication for ambiguous claims. Measure false positives, missed evidence and abstentions on new sanitized defensive investigations. Include a plain-model baseline and a last-qualified-release control. Use task clusters for inference. Repeating a conversation does not create independent cases.

**Fourth, measure operational value.** Compare identical local incident packets and operator decisions end to end. Record time to first useful answer, rework after a correction, unsupported claims per case, source freshness and final operator acceptance. Exercise a clean restore and second-reviewer handoff. Keep the existing M5 connected workflow, M6 role separation, M7 deployment safeguards and independent review requirements open.
