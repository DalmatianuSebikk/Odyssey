# Status

_2026-12-25 · Post-`v0.1.1`: 240s Hosted Streaming Timeout & Explicit Timeout Error Reporting + Persistent Docker Session `output-limit` Fix + 16k Anthropic Fallback + Explicit Tool Diagnostics + Failed Chat Preservation + Harness Call-Reduction (#1/#2/#4) + HTTP 429 Backoff + Chat Evidence + SAL Status + Mission Methodologies + Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), raised hosted provider `timeoutMs` from `90s` (`60s` on `openai`) to `240s` so long streaming reasoning/report rounds do not abort mid-stream, and fixed `ProviderHalAdapter` reporting a streaming timeout honestly instead of the misleading `"Tool request declined, expired or invalid."` message.

**Completed work**
- **Hosted Provider Streaming Timeout & Honest Reporting (`src/hal/provider/profile.ts`, `src/hal/provider/adapter.ts`)**:
  - Raised `timeoutMs` to `240_000` (4 min) across all 7 hosted presets (`zai-coding`, `zai-coding-anthropic`, `openai`, `anthropic`, `openrouter`, `google-gemini`, `deepseek`), keeping the 60s idle-stall detector active while preventing premature termination of long reasoning/report generations.
  - Checked `timedOut` (`!wasCancelled && response.bodySignal?.aborted === true`) before `offer` in `ProviderHalAdapter` so streaming timeouts report `Provider response timed out while streaming (${timeoutSecs}s limit).` instead of `"Tool request declined, expired or invalid. Check Integrations for activity."`.
- **Prior post-`v0.1.1` local commits**: `b7962cd` (preserve persistent Docker session on `output-limit` + auto `/odyssey-tools/py` + 32 KiB Python output + 2-call companion repair batch), `287d2a1` (16k Anthropic fallback + explicit tool failure diagnostics), `230aa97` (Anthropic unsigned `thinking`), `5391754`, `afabcd4` (sanitized provider error code/message), `c9143c8` (failed chat preservation), `b4e7688` (harness call-reduction #1/#2/#4), `0e993cb` (HTTP 429 backoff), `a43a01a` (`/save-evidence` backfill), `41a3b8f` (auto chat evidence + interactive scope + SAL status), `4b2ba68` (mission-family methodologies), `308ca89`, `11e328d`, `35d6bc8`.

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 620 files. `bun test test/hal/ test/integration/operational-chat.test.ts test/integration/chat-consistency.test.ts`: **328 pass, 0 fail** (2,277 assertions, 11 files).

**Next action.** Restart `odyssey serve` to apply all fixes and click **Retry prompt**. Push only when operator requests.
