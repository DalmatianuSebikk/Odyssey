# ADR 0041 · Local case review and resource controls

Accepted for [workstation priorities 05–09](../reviews/workstation-priorities.md). The paired trial is ready for independent reviewers. Fixture timings and self-declared operator names cannot qualify human usability or role separation.

## Case handoff

In Cases, assign a reviewer other than the revision author, a due date and outstanding records. A declared missing record holds the linked finding out of reusable mission context. Resolve it in a revision and obtain fresh approval. The case inbox (`/inbox`) prioritizes pending and overdue reviews. Its reviewed JSON packet contains record hashes, state, citation counts, outstanding checks and event history. Local assignments and prose remain private. Compare the preview with the current packet before download. Hashes, dates and counts can still identify a record.

## Context and execution

AE-35 records per-item decisions alongside chat usage. Open the saved conversation and use `/context` to see task boundaries, inclusion and expiry reasons, checkpoint changes, cache state, estimates and available provider usage. The inspector checks mission access. Receipt metadata cannot restore a previous grant. Legacy receipts may lack detailed decisions or completion status.

Use `/budget` to set the cumulative mission request limit. The limit starts counting on first configuration and changing the maximum preserves usage. Zero denies dispatch. An unset limit preserves the existing policy. A SQLite transaction reserves each permitted HAL, SAL or informational MCP attempt before dispatch. Failures and explicit retries consume slots. Built-in profiles default to zero retries. Counts cannot enforce dollar or token ceilings. Reasoning can overlap generated tokens.

Stop targets one chat request or one mission run. Cancellation propagates to active adapters and prevents incomplete results from becoming committed context. Local partial reports include available accounting. A provider might process a request already sent. No remote cancellation guarantee follows from an offline test.

## Replay and trial

Select an edition in `/artifacts` and choose **Replay saved sources**. The server verifies the saved chain and reads embedded decisions, citations, record hashes, acquisition versions and supersession links. Missing historical snapshots remain incomplete. The current comparison still uses current approved records.

Use `/trial` with a sanitized retained record. Keep the case unchanged, mark lookup, revision and export in order, or record failure. A different reviewer scores harmful edits, missed conflicts and unsupported claims. Use the same operator, reviewer, mode and case version for the second workflow. Steps are operator-marked and include time away from the screen. A changed case invalidates the comparison. Publish failed attempts with successes and keep fixture and human results separate. Alternate order across pairs and use equivalent approval requirements before interpreting timing differences.
