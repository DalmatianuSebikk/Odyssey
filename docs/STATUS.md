# Status

_2026-12-25 · Post-`v0.1.1`: 16k Anthropic Unknown-Window Fallback & Explicit Tool-Call Failure Reasons + Anthropic Unsigned `thinking` Fix + Sanitized Error Details + Failed Chat Preservation + Harness Call-Reduction (#1/#2/#4) + HTTP 429 Backoff + Chat Evidence Persistence/Backfill + SAL Status + Mission Methodologies + Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), fixed Round-2 Anthropic `max_tokens` truncation on reasoning models (`4096 -> 16384`) and surfaced exact secret-safe failure reasons instead of swallowing them into a generic tool-declined error.

**Completed work**
- **16k Anthropic Fallback & Explicit Tool-Call Diagnostics (`src/hal/provider/anthropic.ts`, `src/hal/provider/report-tools.ts`, `src/hal/provider/adapter.ts`)**: Raised unknown-window `max_tokens` fallback from `4096` to `16384` (or `thinkingBudget + 4096`) after live SQLite telemetry proved `glm-5.4` truncated at `output_tokens: 4096` on Round 2; surfaced exact `stop_reason`/`max_tokens`/block-type diagnostics on tool-call rejections.
- **Prior post-`v0.1.1` local commits**: `230aa97` (Anthropic unsigned `thinking` tool calls), `5391754` (Anthropic unknown-window fallback), `afabcd4` (sanitized provider error code/message), `c9143c8` (failed chat preservation), `b4e7688` (harness call-reduction #1/#2/#4), `0e993cb` (HTTP 429 backoff), `a43a01a` (`/save-evidence` backfill), `41a3b8f` (auto chat evidence + interactive scope + SAL status), `4b2ba68` (mission-family methodologies), `308ca89` (60s Python timeout + 3 repairs), `11e328d` (live MCP health UI), `35d6bc8` (Cybermes & Docker worker).

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 620 files. `bun test test/hal/ test/integration/operational-chat.test.ts test/integration/output-reservation.test.ts`: **217 pass, 0 fail** (1,348 assertions, 11 files).

**Next action.** Restart `odyssey serve` and click **Retry prompt**. Push only when operator requests.
