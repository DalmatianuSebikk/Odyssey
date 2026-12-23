# M5.20–M5.34 · Connected investigations and evidence selection

Proposed 18 December 2026 · [Roadmap](../ROADMAP-V0.3.md) · [Current capabilities](../STATUS.md) · [Source participation](M5-interoperability.md)

[Stage 1 local implementation](M5-stage1.md) · [Measurements](../BENCHMARKS.md#stage-1-qwen4-recheck). Stage 1 is implemented; subsequent release work adds approved public advisory research, reviewed local tools and scoped mission workflows. The broader connected-service and `connected-v1` qualification criteria remain open. See the [milestone index](README.md) for current delivery.

**First deliverable** — A reviewer opens a defensive case with a missing record. Odyssey identifies the missing fact, requests an appropriate authorized source, shows what changed, and preserves the decision and citations across restart. A matched case containing the fact should finish without the extra read. A denied or incomplete read should leave a visible gap. Demonstrate all three in the actual workstation before expanding the number of integrations.

This plan covers defensive analysis, public reference research, incident records and remediation coordination. It grants no permissions. The existing offline baseline, resources-only MCP contract and execution deferrals remain in force. New connected functions require separate review of the relevant threat model, authorization, privacy and operational controls. M6 identity controls and M7 deployment safeguards apply before shared or customer use.

## Why this comes first

| Evidence from development | Risk to investigate | Test that distinguishes causes |
| --- | --- | --- |
| [Qwen4 recheck](../BENCHMARKS.md#inline-decision-recheck) scored 40/72 after 44/72 previously. Neither version read extra data on 64 cases and both scored 38. On the other eight, accuracy fell from 6/8 to 2/8. | The model may miss useful sources. The wording and representation also changed. | Hold wording, data and decoding fixed. Cross source availability with selection policy, and vary wording separately. Log offers, requests, denials, delivery and use. |
| A [separate intervention](../BENCHMARKS.md#exploratory-read-intervention) supplying every supplement scored 47/72 with 13 gains and six losses. Follow-ups alone used 26,821 tokens. | More information can introduce distractions and extra cost. | Compare selective reads against both summary-only and full evidence on the same cases. Count harm, benefit and cost for each. |
| The final 72 outputs were valid and repeatable. SOC detections fell from 14 to 9 of 18 and IoT detections from 5 to 3 of 18. | Fewer false alarms can mask missed incidents. Schema success and repetition can conceal systematic error. | Report positive recall, false positives, false negatives, precision, abstention, invalid outputs and support by task. Include realistic prevalence and an independently balanced slice. |
| [Record review](../BENCHMARKS.md#qwen4-record-review) reached 96.67% citation recall but ledger and allocation scores were 1/8 and 3/8. The gate held two correct answers with incomplete citations. | A cited fact can still lead to a bad calculation. A refusal can strand a correctable case. | Verify units, dates and calculations against authorized source fields. Run the next real turn after a hold and score both the original and the repair. |
| [Collection study](../BENCHMARKS.md#collection-reads-and-observation-retention) lost an inventory between turns. Restoring it recovered only 3.32% weighted coverage on one large sample. [Source selection](../BENCHMARKS.md#conflict-and-revision-investigation) retained irrelevant records. | Context loss, partial collections and distraction can coexist. | Track which records were available, retrieved, admitted, omitted, cited and influential. Exercise partial pages, duplicates, stale data and budget pressure. |
| [Inline decisions](../adr/0031-inline-decisions.md) are standalone. The [collection helper](../adr/0030-inline-observations.md) proposes narrow file or schedule reads. No production caller of that helper was found in the source review. | A lab adapter can succeed while the application never requests a record. Changed content alone does not establish a relevant correction. | Drive chat and mission tests through product entry points. Include scope changes, irrelevant revisions, denied reads, interrupted streaming and restarts. Keep current exclusions until equivalent controls pass. |

These observations come from known cases. Independent arms do not measure edits to an earlier draft. Do not encode case identifiers, labels, fixed retrieval rates or benchmark-specific thresholds into the product.

## How a decision should work

1. **Define the question.** DISCOVERY identifies the claim, time range, required facts and acceptable sources. HAL proposes alternatives and names the fact that could change the decision. Record a short user-facing reason and supporting references.
2. **Check the case first.** AE-35 checks authorized current records, freshness, contradictions, completeness and omitted material. Distinguish an unknown fact, an unavailable source, a partial result and a verified absence. Missing evidence cannot by itself justify a negative conclusion.
3. **Choose the least costly sufficient option.** Reuse an adequate record, request clarification, perform a verified calculation, consult an approved source, or defer. Compare optional reads on likely decision impact, independence, freshness, privacy, time and budget. A required fact stays open when exhausted. Learn no automatic policy from the development labels.
4. **Enforce the boundary.** CHANDRA checks the actual destination, permitted operation, data classification, current authorization and remaining budget at dispatch. HAL can propose a public question. Keep private identifiers, raw case content and secrets local. If no safe public query remains, withhold it and show the reason. Treat returned material as untrusted data.
5. **Verify and reconcile.** Validate scope, identity, version, coverage and provenance before use. Preserve material contradictions. SAL reviews contested, consequential or changed claims independently with the same eligible evidence. Require a relevant change in facts or a reproducible correction of an earlier error. Preserve original and new claims, objections and the reviewer decision. Keep unverified, contradicted and unresolved outcomes distinct.
6. **Stop and record.** Stop once requirements are met, no useful permitted source remains, or a limit is reached. MONOLITH preserves the decision, references, omissions, costs, approvals and outstanding work. Reopen dependent claims when a source changes. The workstation, handoff and report must show the same current state, including unresolved gaps.

## Delivery order and acceptance

Milestone numbers preserve the existing proposal. Build the first working path across milestones before completing the rest of each feature. A versioned case and decision ID must connect source choice, access receipt, observations, review, operator view and report. Include parent task, source edition, timestamps, failure state and usage where applicable.

| Milestone | Integration and evidence of completion |
| --- | --- |
| M5.20 · Modes | Laboratory, individual and collaborative investigation support approved online research. Laboratory also supports a separate frozen replay with zero outbound requests. Persist the mode and policy with the case. Verify a switch cannot reuse an old approval. |
| M5.21 · Public research | A current public vendor policy can resolve a dated question. Show the proposed disclosure, retrieval time, citation and expiry. Test private, unavailable and conflicting sources. No silent fallback to a different provider. |
| M5.22 · MCP | Inventory real approved capabilities and distinguish information retrieval from state changes. Demonstrate a real read from a controlled incident-record service and an explicitly approved test ticket update. Confirm the result by reading it back. Test denial, revoked permission, timeout and duplicate submission. |
| M5.23 · Plugins | An approved defensive integration reconciles case or remediation records. Return typed results through the same review and audit path. Test incompatible versions, malformed results, cancellation and recovery from an uncertain write. |
| M5.24 · Skills | Select a reviewed procedure for its declared task, show its version and applicability, and skip an irrelevant one. A procedure supplies guidance. It cannot grant permissions or count as evidence that a step succeeded. |
| M5.25 · Evidence selection | Connect the decision process above to standalone chat, mission assessment and the workstation. Retain the informational path and existing scope checks. Demonstrate the three first-deliverable cases, plus conflicting and already exhausted sources. |
| M5.26 · Specialist review | Support bounded defensive roles for evidence analysis, public research, incident review, remediation review and reporting. Compare one analyst with delegated review. Verify scope isolation, cancellation and a case that benefits from no delegation. |
| M5.27 · Coordination | A coordinator assigns a specific question with dependencies and a budget. A handoff carries citations, uncertainty, missing facts and status. Reconcile disagreement and duplicate work. Test interruption and resumption without duplicate side effects. |
| M5.28 · Case memory | Reopen a case across two conversations. Supersede one record and invalidate only affected claims. Preserve the original report, prevent cross-case reuse and keep rejected claims out of accepted memory. |
| M5.29 · Verification | Separate schema validity, supported facts, arithmetic, independence and final disposition. Show a held claim, a justified correction and a rejected reversal on unrelated content. Verify repair works through the actual next turn. |
| M5.30 · Context | Reserve room for required and competing records. Preserve locators and collection coverage during compaction. Test stale summaries, paraphrases, ordering, duplicate sources, incomplete pages and output cutoffs. |
| M5.31 · Models and costs | Share one mission allowance across models, retries, tools, delegated work and review. Show actual versus estimated usage and unknown counters. Verify hard stops, cancellation and no implicit paid fallback. |
| M5.32 · Workstation | Extend existing Sources, Context, Resources and mission review views. Show available, selected, skipped, denied, failed, used and superseded items, pending decisions and cost. Verify pause, approval, cancellation, restart, report and export agree with stored events. |
| M5.33 · Recording and replay | Capture permitted versioned records, source hashes and action receipts under retention rules. Replay from approved snapshots without network access or repeating writes. Report a missing snapshot as incomplete. Distinguish replay consistency from fresh inference. |
| M5.34 · Evaluation | Reproduce the workflow through real product entry points on unfamiliar defensive cases. Publish the matched comparisons, failure breakdown and connection evidence below. Keep unqualified capabilities opt-in. |

### Stages

- **First, prove selection locally.** Start M5.20, M5.25, M5.28 and M5.29 with the minimal budget, UI, recording and evaluation work from M5.30–M5.34. Use controlled records and independent grading. Preserve the older path as a control.
- **Then prove connected use.** Complete M5.21–M5.24 with separately approved real services and non-sensitive test records. Confirm successful, unnecessary and denied operations in each applicable mode. Mocks remain useful for failures. Qualifying a live connector requires actual service receipts.
- **Then compare collaboration.** Add M5.26–M5.27 once a single analyst can complete the case. Finish the cross-cutting work and independent M5.34 evaluation. Preserve M6–M8 and the [Decision Map gate](../BENCHMARKS.md#decision-map-evaluation).

## Proving that everything connects

Maintain a matrix of **mode × capability × entry point × outcome**. Each applicable row needs a named test, build and configuration, case ID, audit references, displayed result and report reference. Mark unsupported combinations explicitly. Record registered, reachable, exercised, verified and beneficial separately. A component can be correctly skipped. Exercise every capability across the suite without forcing every capability into each answer.

Use one non-sensitive fictional incident across the workstation, chat and mission review. Begin with a partial event record. A reviewed skill identifies the missing date. An approved MCP read supplies it. A public policy revision changes the interpretation. A reviewer challenges the date, and a checked calculation settles the discrepancy. After human approval a defensive plugin records the disposition in a test ticket. Reopen the case, correct one source and regenerate the report. Verify the prior edition remains available. Replay the history with no new external effect. Repeat with a denied request, a stale edition, conflicting sources and a cancelled review. No hidden benchmark adapter may make the decision for the product.

For each capability run a matched removal test. If removing it leaves the result unchanged, investigate redundancy, an unused integration or a legitimately unnecessary step. Count evidence used in decisions separately from successful calls. Block promotion on unauthorized effects, disclosure, lost required evidence, broken isolation or unreconciled writes.

## Qualification study

Use a distinct `connected-v1` namespace. Preserve historical A–E and `mission-v1` definitions.

| Arm | Configuration |
| --- | --- |
| A | Direct model |
| B | Same model with basic tools |
| C | Pinned current Odyssey |
| D | C with approved public research |
| E | D with approved MCP, plugins and skills |
| F | E with coordinated defensive specialists and independent review |

Run two comparisons. Measure practical utility with each arm's declared access. Separately give the same eligible evidence and budget to the competing decision policies to isolate reasoning quality. Include the last qualified build, summary-only, full-evidence and selective-read controls. Freeze the protocol before seeing held-out cases. Separate source discovery from reasoning over returned results. Record online source changes and compare models against common snapshots where needed.

Use fresh cases with human-reviewed evidence requirements, distractors, contradictions, unavailable sources, natural phrasing and legitimate uncertainty. Match model, reasoning settings and budgets. Rotate order, isolate cases and repeat from empty state. Cluster results by case. Record invalid and truncated attempts, withheld decisions, actual follow-ups, missed useful reads, unnecessary reads, net corrections, recall, precision, coverage, citation support, duplicate work, analyst time and total cost per supported outcome. Measure calibration only when confidence was elicited before grading.

Before promotion, predeclare acceptable recall, harm and cost limits per task with reviewers. Require a reproducible advantage over basic tools and the previous release at comparable quality and cost, with paired uncertainty reported. Do not trade away critical recall for fewer tokens. Keep inconclusive results visible. The roadmap's accuracy and cost targets remain provisional.
