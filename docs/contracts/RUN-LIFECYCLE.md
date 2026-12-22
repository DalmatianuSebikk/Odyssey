# Run lifecycle and recovery

**Status:** behavioral contract, not implemented. A run is one bounded execution in a persistent mission; an operation failure is not automatically a mission outcome.

## States and permitted transitions

Only listed transitions are allowed, with CHANDRA authorization and recorded reasons. Use the smallest M0 subset; do not scaffold future states.

| State | Meaning / valid next states | M0 |
|---|---|---|
| Pending | Created, not executing → Running, Cancelled, Failed | Required |
| Running | Work in progress → Completed, Partial, Suspended, Failed, Cancelled; later Recovering, Awaiting input | Required |
| Recovering | Bounded authorized recovery → Running, Awaiting input, Suspended, Partial, Failed, Cancelled | Deferred |
| Awaiting input | Explicit operator prerequisite → Running, Suspended, Failed, Cancelled | Deferred |
| Suspended | Checkpointed, no operations executing → Running after reauthorization, or Cancelled/Failed | Required for hard-limit/interruption checkpoint |
| Completed | All requested M0 processing committed; assessment may legitimately be unknown | Terminal |
| Partial | Independently valid results committed but requested work incomplete; limitations explicit | Terminal |
| Failed | Required processing could not complete; no successful-result claim | Terminal |
| Cancelled | Operator stopped this run; retained partial evidence is not a completed result | Terminal |

Each new assessment pins its own objective. A linked reassessment inherits its parent's objective unless given a replacement. Resume, retrieval, HAL and SAL use the pinned value. Older records can fall back to the mission objective. Reassessing leaves the original mission and parent intact.

Terminal runs are not reopened; reassessment starts a linked new run. A suspended run resumes from its committed checkpoint, not a replay of an assumed transcript. A crashed/stale Running record is not success: reconcile to a safe checkpoint/outcome before further work. Mission completion is separately judged against objectives, not inferred from one run's state.

## Failure and recovery

- Deterministic: CHANDRA and the responsible adapter handle predictable errors only through documented bounded procedures. M0 must not have implicit unbounded retries.
- Adaptive: later HAL proposes corrected parameters or an alternative permitted approach with expected information value.
- Independent: later SAL questions ambiguous, repeated or significant failures, including assumptions and whether retry would help. Not every routine error invokes SAL.

Every retry records cause, changed information/parameters, justification, attempt history and an explicit applicable bound. It remains within scope, approval and remaining resources. Until a retry procedure is specified/tested, fail or suspend rather than auto-retry. Authorization denial is not a recoverable execution error; never retry to circumvent it. Irrecoverable external errors are reported, not repaired by silently modifying an assessed environment.

## Cancellation, budgets and persistence

Check cancellation and authorization at operation/commit boundaries; prevent a late adapter response from promoting a cancelled/suspended run. Report whichever state actually committed, including completion that preceded a cancellation request. No new work proceeds after suspension/cancellation.

Hard-limit exhaustion produces explicit suspension or a terminal failure/partial outcome with unresolved requirements. Preserve a resumable checkpoint where possible; optional-context omission alone is not exhaustion. Resume revalidates scope, limits, pinned configuration/declarations, source hashes and committed progress. Changes require explicit reassessment, never silent reinterpretation.

MONOLITH atomically commits critical run/result/status/audit changes; visible references cannot point to half-written artifacts. Preserve independently valid observations with attribution and partial markers. A failed result transaction cannot leave Completed or a success display. If storage cannot retain even the failure/checkpoint, report that loss honestly outside storage and retain the last committed state; never claim resumability.

AE-35 retrieves relevant failure/recovery history selectively. Exact transaction layout, cancellation checkpoints and injected-failure tests belong in the M0 plan; expected cases are in [m0-cve](../missions/m0-cve.md).

## Checkpoint and conversation consistency

A resumed compilation gets a distinct snapshot ID even when its selection hash stays the same. Use the saved limits unless the operator changes them. The CLI merges supplied fields onto the saved values. The workstation offers a separate opt-in to use current settings. A profile can lower the resulting ceilings. CHANDRA authorizes the limits stored for the run and used to compile HAL input. Only a suspended run with a resumable checkpoint advertises resume. If saving the snapshot fails, the harness attempts an authorized return to suspension. Continued storage failure can prevent that transition.

Record cancellation time and reason separately. A conversation retains its original run link. A conflicting explicit link fails before material reaches HAL. MONOLITH checks the last sequence used by the compiler inside the turn transaction. When another client has advanced the conversation, discard the stale turn, preserve accounting when storage permits and report a conflict. The operator can retry against the current history.

The harness checks the active HAL settings against the pinned hash before applying resume limit overrides. Mismatches leave the checkpoint suspended. Apply [run-specific acquisition metadata](../adr/0019-run-local-evidence-and-resume.md) when reloading evidence. Cancelled attempts stop before the next model stage. Retain observed usage when cancellation arrives during a call. Give each critic a private request copy. An unavailable or malformed critic cannot amend the primary question or draft.
