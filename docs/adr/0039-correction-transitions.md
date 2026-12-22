# 0039 · Distinguishing an operator change from the resulting state

18 December 2026 · [Assignment projection](0037-corrections-and-prefill.md) · [Checked state](0038-checked-state.md) · [Evaluation](../BENCHMARKS.md#correction-transition-challenge)

## Problem

The compiler already applied a recognized correction to the scope before model dispatch. This made calculations use the new value immediately. A model that saw the active assignment and the current request could reasonably infer that the operator had simply restated an existing value. In the previous local study, it described changes from 52 to 61 and 51 to 57 as unchanged.

## Decision

Keep one active assignment. While projecting the current operator correction, compare the incoming value with the most recently projected value of the unique matching field. Include a separate `changeThisTurn` object in required checkpoint material. Its fields are `field`, `previous`, `active` and `status`. The two statuses are `changed` and `reaffirmed`. Decimal spelling differences use exact string normalization. Units retain spelling and case. This does not convert units or infer equivalence of free text.

Only the new value enters current constraints, checked expressions and derived values. The previous value is historical context on this turn only. It never becomes a second active binding. A separate question in the same request remains available to the model. Transient metadata is included in the budget on each rendering path. It expires on the next request. The transcript retains committed messages as before.

The API reconstructs the last saved transition from validated operator excerpts when the most recent committed operator message is a correction. The workstation displays that record in Working context. It remains available when reopening the conversation, including when a change restores the original task value. There is no storage migration, additional model call or new access right. Corrections that fail to commit do not change the active value. A model can still give an incorrect explanation.

## Limits

Keep the existing single-assignment grammar, role checks and scope rules. Duplicate matching fields, unknown fields, unresolved changes, retractions and source turns cannot create a transition. A replacement task starts with its own assignments. Progress-only edits retain prior corrections. No benchmark identifiers, output strings, scoring rules or scenario-specific parsing enter production logic.
