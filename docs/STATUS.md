# Status

_2026-12-25 · Post-`v0.1.1`: Anthropic Unsigned `thinking` Tool-Call Fix + Anthropic Unknown-Window Fallback + Sanitized Error Details + Failed Chat Preservation + Harness Call-Reduction (#1/#2/#4) + HTTP 429 Backoff + Chat Evidence Persistence/Backfill + SAL Status + Mission Methodologies + Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), fixed `zai-coding-anthropic` tool calls failing on unsigned `thinking` blocks and unknown context windows, surfaced exact provider HTTP error codes, and preserved failed chat prompts across reloads.

**Completed work**
- **Anthropic-Compatible Unsigned `thinking` Tool Calls (`src/hal/provider/report-tools.ts`)**: Accepted `thinking` blocks without `signature` (forwarding `onThinking` without echoing unsigned blocks back), defaulted undefined `tool_use.input` to `"{}"`, and accepted `stop_reason: "end_turn"` with `tool_use` blocks — fixing `"Tool request declined, expired or invalid"` on `zai-coding-anthropic`.
- **Prior post-`v0.1.1` local commits**: `5391754` (Anthropic unknown-window `max_tokens` fallback), `afabcd4` (sanitized provider error code/message), `c9143c8` (failed chat preservation), `b4e7688` (harness call-reduction #1/#2/#4), `0e993cb` (HTTP 429 backoff), `a43a01a` (`/save-evidence` backfill), `41a3b8f` (auto chat evidence + interactive scope + SAL status), `4b2ba68` (mission-family methodologies), `308ca89` (60s Python timeout + 3 repairs), `11e328d` (live MCP health UI), `35d6bc8` (Cybermes & Docker worker).

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 620 files. `bun test test/hal/ test/integration/operational-chat.test.ts`: **204 pass, 0 fail** (1,284 assertions, 10 files).

**Next action.** Restart `odyssey serve` and click **Retry prompt**. Push only when operator requests.
