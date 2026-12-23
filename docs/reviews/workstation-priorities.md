# Odyssey · What to build next

19 December 2026 · [Interactive table and preview](../prototypes/workstation-priorities.html) · [Measured results](../BENCHMARKS.md#correction-transition-challenge) · [Source roadmap](../ROADMAP.md) · [Delivery plan](../ROADMAP-V0.3.md)

**Start with one shorter path through an existing case.** Select a recorded finding, inspect the exact records on either side, ask a scoped question, save the result as a draft and reopen it after a correction. Give people a useful document they can keep. The proposed work below preserves the original milestones and release conditions.

## Why now

The full first round measured 100 new tasks under each of two reasoning settings. Current Odyssey gained 16 exact answers over bare Qwen4 in 200 attempts. Thirteen gains net came on correction turns. On other turns it scored 111/120 against 108/120. It also used 39.4% fewer total tokens. Those results favor continuity and transparent review. They do not establish an across-the-board reasoning advantage, the benefit of any single patch or real-world productivity. The partial repeat covers 79 attempts. Stop large inference sweeps until a product decision requires one.

## Suggested delivery order

Priorities 01–04 are implemented for the [local workstation](../adr/0040-finding-work-products.md). Priorities 05–08 and the trial workflow in 09 are [implemented locally](../adr/0041-local-review-controls.md). The [redesigned workstation](../adr/0042-workstation-navigation.md) includes a [fresh paired pilot](usability-trial.md). Independent human timing and scoring remain open. Items 10–13 retain their original scope and gates. Priority reflects the sequence for a local operator. Shared services still require the identity, isolation and deployment safeguards in the original plan.

| Order | Work | Existing foundation | First usable change | Completion check |
|---|---|---|---|---|
| 01 · Local | Finding list and detail | M2 Investigation, M3.7 Evidence, M5.32 | Keep list selection while inspecting a finding. Add filters for status, owner, age and disputed evidence where recorded. Preserve unknowns. | Open either citation type, then return to the same selection, filters and scroll position with keyboard or mouse. |
| 02 · Local | Focused conversation | M3.2B-22/23, M5.11–19, M5.25, CTX-02/06 | Add **Ask about this finding**. Show a removable scope chip and preview the approved excerpts, conflicts, omissions and budget before sending. | Switching cases clears the draft scope. A stale selection needs review. Opening a finding never calls a model. |
| 03 · Local | Persistent artifacts | M3.7, M4 reports, M5 case revisions | Start with a brief, timeline and remediation checklist in a side panel. Save explicitly, edit one section, compare revisions, reopen and export through existing review. | Restart preserves citations and edits. An unreviewed artifact cannot replace an issued report. Private notes stay out of redacted exports. |
| 04 · Local | Changes and affected work | M3.1E, M5.28–29, CTX-11 | Show before and after values with the affected findings and draft sections. Explain why an item needs review. | Change one record. Only dependent sections become stale. An old approved revision remains reproducible. |
| 05 · Local | Case inbox and handoff | M5.1–10, M6 | Collect assigned reviews, missing records, due dates and held claims from existing assessment, disclosure and incident records. Preserve each track’s private fields. | A second reviewer can reconstruct a sanitized case without opening chat. Authenticated roles precede shared deployment. |
| 06 · Local | Context inspector | CTX-10/11, M5.30/32 | Explain per-item inclusion, omission and expiry without exposing hidden reasoning. Show current task boundaries and test parallel isolation. | Two simultaneous cases, cancellation, a permission change and reopening cannot restore foreign or expired context. |
| 07 · Local | Resource controls | M5.31, M3.6 | Show declared limits, real input, generated tokens and reasoning as a subset. Add a visible stop action and a recoverable partial report. | Stopping leaves no worker alive. Incomplete runs never appear qualified. No silent retries or new paid defaults. |
| 08 · Local | Reproducible artifact history | M5.33, M4, M6 | Link a saved section to its approved record versions, reviewer decisions and superseded sources. | Reopening an old edition performs no new external reads. The current edition exposes differences. |
| 09 · Trial ready | Usability trial | CTX-12, M5.34, M8 | Compare today’s workflow with the new one on sanitized completed records. Time evidence lookup, revision and export with a second reviewer. | Track task completion, harmful edits, missed conflicts, unsupported claims and elapsed time. Publish failures as well as successes. |
| 10 · Later | Connected evidence | M5.20–24, M5.25 | Qualify one approved defensive records connector. Show provenance, expiry, consent and errors alongside evidence. Keep reviewed skills separate from evidence. | Verify real receipts for approved use, denial and cancellation. Frozen replay stays offline. Offline fixtures alone cannot qualify it. |
| 11 · Later | Specialist review | M3.5, M5.26/27, M6 | Add optional review requests for conflicting evidence with individual scopes and shared limits. Distinguish a reviewer’s opinion from a verified fact. | Compare added review time and corrected decisions against a single reviewer before widening use. |
| 12 · Later | Reliability and deployment | M3.2B-21, M6–8 | Split preparation, invocation, review and commit behind existing interfaces after capturing golden tests. Qualify restore, signed builds, access, retention and audit. | Prove reproducible builds, restore and role separation before customer use. Validate adoption before expanding packaging. |
| 13 · Partial / deferred | Calibration and learning | M3.2C/D, M3.3, Decision Map | LEARN-01–12 now provide local forecast scores and reviewed holdout comparisons in v0.1.0. Independent labels, broader empirical calibration, promotion research and the full graph remain open. | Check leakage, coverage and held-out value. Keep the existing Decision Map gate. |

## Keep, retire or revisit

| Earlier decision | Recommendation | Evidence and consequence |
|---|---|---|
| Fixed 32-token ceiling and forced thinking-off comparisons | Retire as a default comparison. Preserve the historical runner. | The [earlier study](../BENCHMARKS.md#long-horizon-reasoning-state) lost 134/200 revised replies to truncation. Use model-specific effort and complete-final accounting. |
| Historical CTX-06 and frozen early reading prompts | Retain as versioned controls only. | They answer historical comparison questions. Replacing the default with them would discard correction handling and change the evaluated product. |
| Blanket removal of prior answers | Keep experimental and disabled by default. | That bundle failed the earlier gate. The new comparison used normal dialogue and cannot prove which component caused the prior loss. |
| Automatic precomputation or revision of arbitrary prose | Defer expansion. Keep explicitly checked expressions and raw attribution. | The new challenge used no checked-answer substitution. Ten wrong numeric results merit checking the interpretation of a task before inventing new arithmetic rules. |
| Correction projection, provenance and selective evidence checks | Keep and make visible. | Current Odyssey returned 79/80 correct previous and active pairs. The replay confirmed 80/80 transitions in the model inputs. Wrong outcomes can still follow correct state. |
| Cached prefixes, forecast overrides and selective critique | Keep opt-in. Test separately when needed. | [Reuse](../BENCHMARKS.md#context-reuse-with-local-qwen4), [forecast](../BENCHMARKS.md#forecast-transfer-study) and [review](../milestones/M3.4-M3.5.md) have distinct limits. This study did not qualify these features. |
| Independent evidence, disclosure controls, role separation, review and replay | Keep as release conditions. | Better model scores cannot verify data isolation, reviewer identity, report accuracy or customer acceptance. |

## First implementation brief and acceptance criteria

**Example.** An operator selects a completed incident review. Its count came from a summary while a second record disputes it. The operator opens both source locations, selects **Ask about this finding**, checks the proposed scope, then saves a two-paragraph explanation as a brief. A later correction flags that section. The operator sees the diff and can return to the issued edition.

1. Reuse the existing finding objects in `src/web/inspect.ts` and `src/web/static/views.js`. When the same document appears on both sides, preserve both roles and their individual locators. The current fix already does this.
2. Connect `src/web/static/workstation.js` and `app.js` to an explicit mission, case, run and revision selection. Revalidate it at dispatch. Do not copy all case text into the prompt.
3. Store artifact identity and immutable revisions in MONOLITH. A draft section owns its text, cited record versions and review state. An edit creates a revision. The application renders plain text and safe Markdown locally. Generated content grants no permissions.
4. Reuse the case review and export controls in `cases.js`. Keep editing, approval, export and external sharing distinct. The first release stops at reviewed local export.
5. Exercise keyboard navigation, compact screens, stale tabs, interrupted streams and reopening after restart. Measure time to inspect a contradiction and revise a report. A simple fixture walkthrough can be run without loading Qwen.

## Coverage and limits

Reviewed both roadmap files and their linked [workstation](../milestones/M3.7.md), [interchange](../milestones/M4.md), [case](../milestones/M5.md), [source participation](../milestones/M5-interoperability.md), [Stage 1](../milestones/M5-stage1.md), [connected investigations](../milestones/M5-connected-investigations.md), [context](../milestones/CTX.md), [Decision Map](../milestones/Decision-Map.md), [UI principles](../UI-PRINCIPLES.md) and [core review](core-state.md). M0–M2.5 remain the storage, policy, runtime and interaction foundation. M3.1–M3.2B remain the evidence, reasoning, history and evaluation foundation. M3.4–M3.6 retain context selection, independent review and measurement. Existing M4 and M5 records and reviewer checks stay in place. Research experiments remain reproducible. No historical roadmap item has been removed. The personal logo and visual identity are reserved for a later design discussion.
