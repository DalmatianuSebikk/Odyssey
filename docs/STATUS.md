# Status

_2026-12-25 · Post-`v0.1.1`: Automatic HTTP 429 `Retry-After` & Backoff, Chat Evidence Backfill (`/save-evidence`), Auto Chat Evidence Persistence, Interactive Scope Fix, SAL Status, Mission Methodologies, Python Repair Headroom & Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), added automatic HTTP `429` rate-limit recovery (`Retry-After` + `2s -> 5s -> 10s` exponential backoff) so transient provider bursts during multi-step pentests recover cleanly instead of aborting turns.

**Completed work**
- **HTTP 429 Rate-Limit Recovery (`src/hal/provider/transport.ts`, `src/hal/provider/adapter.ts`)**: Added `parseRetryAfterMs` (numeric seconds + HTTP-date, clamped `500ms..30s`) and dedicated `rateLimitRetries: 3` (`2s -> 5s -> 10s` backoff, interruptible by `AbortSignal`) strictly for unbilled HTTP `429` rejections — including tool-enabled chat turns and `maxRetries: 0` built-in profiles (`zai-coding`, `openai`, etc.) — while leaving `maxRetries: 0` intact for 5xx/network errors.
- **Prior post-`v0.1.1` local commits**: `a43a01a` (`Save to evidence…` + `/save-evidence` chat-history/receipt backfill), `41a3b8f` (auto chat tool evidence persistence, interactive scope fix, SAL configured/shared status), `4b2ba68` (mission-family methodology prompts), `308ca89` (60s Python timeout, 3 repairs, safe module/line diagnostics, companion `odyssey_command` repair), `11e328d` (live MCP health UI), `35d6bc8` (Cybermes & multi-client MCP auto-discovery, 10-tool multi-arch persistent Docker worker, auto-mission creation).

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 620 files. `bun test test/hal/ test/integration/chat-consistency.test.ts test/integration/m1-provider-workflow.test.ts test/integration/operational-chat.test.ts`: **340 pass, 0 fail** (2,370 assertions, 12 files).

**Next action.** Restart `odyssey serve` to apply automatic HTTP 429 backoff. Push only when operator requests.
