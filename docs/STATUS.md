# Status

_2026-12-25 · Post-`v0.1.1`: Preserve Failed Chat Prompts & Errors Across Reloads + Harness Call-Reduction (#1/#2/#4) + HTTP 429 Backoff + Chat Evidence Persistence/Backfill + SAL Status + Mission Methodologies + Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), ensured chats, operator prompts, errors, and tool/thinking activity are never wiped when a turn fails (including Turn 1 failures), persisting failed attempts in MONOLITH separately from committed AE-35 context.

**Completed work**
- **Preserve Failed Chat Prompts & Errors (`src/monolith/store.ts`, `src/web/api.ts`, `src/web/static/app.js`)**:
  - Added `conversation_failed_attempts` table + `recordFailedConversationAttempt` / `listFailedConversationAttempts` (cleaned up on `deleteConversation`, strictly excluded from AE-35 committed context).
  - `/api/chat/stream` and `/api/chat` now always return `conversation` + persisted `failedAttempt` on error, and `GET /api/conversations/:id` returns `failedAttempts`.
  - Frontend (`app.js`) no longer deletes `pendingMessage` on error/cancel/disconnect; binds `activeConversationId` on Turn 1 failures so the chat stays in **Recent chats**, renders failed prompts inline with their exact error + captured thinking/tool trace + **Retry prompt** and **Edit in composer** buttons, and restores them on reload/switch.
- **Prior post-`v0.1.1` local commits**: `b4e7688` (harness call-reduction #1/#2/#4), `0e993cb` (HTTP 429 `Retry-After` + backoff), `a43a01a` (`Save to evidence…` + `/save-evidence`), `41a3b8f` (auto chat evidence persistence, interactive scope fix, SAL status), `4b2ba68` (mission-family methodology prompts), `308ca89` (60s Python timeout, 3 repairs, safe diagnostics), `11e328d` (live MCP health UI), `35d6bc8` (Cybermes & local MCP auto-discovery, 10-tool Docker worker, auto-mission).

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 620 files. `bun test test/web/ test/monolith/ test/integration/chat-consistency.test.ts`: **392 pass, 0 fail** (5,764 assertions, 32 files).

**Next action.** Restart `odyssey serve` + hard-refresh browser (`Cmd+Shift+R`). Push only when operator requests.
