# Status

_2026-12-25 · Post-`v0.1.1`: Anthropic Unknown-Window `max_tokens` Fallback + Sanitized Provider Error Details + Preserve Failed Chat Prompts + Harness Call-Reduction (#1/#2/#4) + HTTP 429 Backoff + Chat Evidence Persistence/Backfill + SAL Status + Mission Methodologies + Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), fixed Anthropic-compatible routes refusing tool-heavy turns when no explicit context window is declared, surfaced sanitized provider HTTP error codes/messages, and preserved failed chat turns across reloads.

**Completed work**
- **Anthropic Unknown-Window `max_tokens` Fallback (`src/hal/provider/anthropic.ts`)**: When `contextWindowTokens` is unknown (`null`) and the JSON body (messages + tool schemas + Cybermes hints) exceeds the 16k fallback, `finalizeAnthropicBody()` now falls back cleanly to `max_tokens: max(4096, thinkingBudget + 1024)` instead of throwing `"No estimated room for a reply"`, while keeping strict rejection whenever a context window IS explicitly declared.
- **Sanitized Provider Error Details (`afabcd4`)**: Surfaces exact non-auth JSON `error.code` + `error.message` on `429`/`4xx`/`5xx` (e.g. Z.AI `[1113]`, `[1302]`, `[1305]`).
- **Failed Chat Preservation (`c9143c8`), Harness Call-Reduction (`b4e7688`), HTTP 429 Backoff (`0e993cb`), Evidence Backfill (`a43a01a`), Evidence Persistence & SAL (`41a3b8f`), Methodologies (`4b2ba68`), Python Repair (`308ca89`), Live MCP Health (`11e328d`), Cybermes & Docker Worker (`35d6bc8`)**: All verified locally.

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 620 files. `bun test test/hal/ test/integration/output-reservation.test.ts test/integration/operational-chat.test.ts`: **217 pass, 0 fail** (1,348 assertions, 11 files).

**Next action.** Restart `odyssey serve` (and optionally set the exact model window in Settings → Memory & context for accurate AE-35 %). Push only when operator requests.
