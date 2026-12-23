# ADR 0079 — Scoped chat management

## Decision

The Recent chats context menu exposes operator-controlled rename, delete and Add to mission. Its options button offers the same actions through keyboard or touch. The authenticated workstation API requires a confirmed exact mission and conversation identity and accepts mutations from its own origin while generation is idle.

MONOLITH performs each operation in a writer transaction and records an operator audit without retaining chat text. Deletion removes the conversation, transcript, working checkpoint and conversation-specific usage. A minimal deleted-identity record prevents a stale chat request from recreating the deleted conversation. Independent saved mission artifacts and the mission audit history remain intact.

Add to mission copies a standalone General transcript into an existing writable mission under new conversation and message IDs. Local artifact revision identities are rebased for the copy, and historical model attribution is preserved. Working context, usage records, mission-specific finding pins and permissions are scoped to their original conversation. The source remains available in General. Replay-only missions remain immutable.

## Validation

Bun regression: 2,092 passing tests across 212 files. Added persistence and API checks cover artifact identity, a reopened database, exact scope, confirmation, continued chat with the copy and deleted-ID protection. A disposable mock workstation and headless Chromium verified right-click, rename, adding a copy to a mission, cancellation, confirmed deletion and isolation of the other chat. No live chat data was changed.
