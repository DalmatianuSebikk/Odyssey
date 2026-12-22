# Future milestone · Decision Map

**Deferred · no release assigned.** Schedule implementation only after the [cognition study](../BENCHMARKS.md#decision-map-evaluation) demonstrates a meaningful improvement. See the [product roadmap](../ROADMAP-V0.3.md#future-milestone--decision-map).

## Try the idea

Open the [self-contained prototype](../prototypes/decision-map.html) locally in a browser. Replay the eight events, select **06 · Withhold verdict**, then choose **Explore alternative**. Compare a limited finding with an unsupported recovery claim. Both outcomes are scripted. The example uses fictional records and has no connection to a mission store.

## What should a reviewer be able to answer?

At 02:54, the reviewer withheld a verdict. The collector queued 120 events and the archive later counted 120 arrivals. SAL pointed out that a duplicate could hide a missing event. Without record IDs, the reviewer could report the backlog but could not establish full recovery.

The map should let a second person discover that distinction, check both source records and understand the consequences of changing the decision without reading the whole conversation.

## One run, two views

**Timeline** orders the recorded events. Scrubbing back hides later evidence, corrections and outcomes. A correction appears at the time it became available. The reviewer can still inspect the earlier version.

**Decision map** connects a conclusion to the records it used. Every arrow should have a recorded basis. If the data establishes only that two events occurred in sequence, keep them in the timeline and leave the dependency unknown. Distinguish an independent review from an objection to a draft.

| View | What stays visible |
| --- | --- |
| Mission | Major questions, decisions, reversals, unresolved gaps and outcomes. Collapse repeated activity with a count. |
| Decision | The selected choice, its immediate inputs, conflicting evidence and affected conclusions. Keep unrelated branches in place. |
| Record | Actor, time, source reference, recorded rationale, missing information and revision history. Link to the existing scoped evidence view. |

Zoom should reveal detail without moving the selected decision. Animate a new edge during replay, then let it settle. Preserve step labels and line styles when motion is reduced. Offer the timeline for keyboard navigation and dense cases.

## Change a choice without rewriting history

A reviewer can choose **Explore alternative** on a decision. Show the common history once, then put the original and alternative outcomes side by side. Keep the changed assumption visible. Mark affected later conclusions as needing review until they have independent support. Preserve unrelated findings.

In a future product, distinguish a hypothetical preview from a separately recorded follow-up run. A preview never changes evidence, launches work or resumes a checkpoint. Only describe a result as observed when its own run and evidence exist. A hypothetical improvement earns no benchmark credit.

## Evaluation and sequencing

The [evaluation plan](../BENCHMARKS.md#decision-map-evaluation) separates cognition from usability. First establish a real-model advantage on matched evidence. Then test a read-only replay against the existing workstation with the underlying answers fixed. Require faster correct review and preserved citation fidelity before adoption. Evaluate branch comparison separately after replay proves useful.

## First integration check, if justified

Use the M3.7 workstation snapshot as a starting point. Check which history, evidence references, reviews, corrections and parent-run links are actually available. Reconcile every displayed item to a source record. Preserve withheld results and missing fields. Test a long case, a corrected case, an incomplete case and a handoff before adding new persistence.

See the [UI principles](../UI-PRINCIPLES.md), [M3.6 evaluation](M3.6.md) and [M3.7 workstation](M3.7.md).
