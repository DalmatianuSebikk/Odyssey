# Status

_2026-12-25 · Post-`v0.1.1` Hotfixes (pushed to `origin/main`): Semantic Token-Activity Liveness Monitor (Sliding Deadline + Anthropic Tool SSE + Live UI Progress/Stall Detection), Persistent Docker Session `output-limit` Fix, 16k Anthropic Fallback, Failed Chat Preservation, Harness Call-Reduction (#1/#2/#4), HTTP 429 Backoff, Chat Evidence, SAL Status, Mission Methodologies, Cybermes/MCP Auto-Discovery & Live MCP Health UI_

**Milestone.** Above `v0.1.1` (`fb77374`), pushed 16 verified post-`v0.1.1` hotfixes to `origin/main` covering Cybermes & local MCP auto-discovery + live health monitoring, multi-arch Docker worker + persistent per-mission sessions, mission-family methodologies, MONOLITH chat evidence persistence & backfill, HTTP 429 recovery + sanitized provider errors, harness call-reduction (#1/#2/#4), failed chat turn preservation, Anthropic-compatible thinking/tool fixes, persistent worker `output-limit` protection, and semantic token-activity liveness monitoring with live UI progress/stall indicators.

**Completed work**
- **Semantic Token-Activity Liveness & Anthropic Tool SSE (`src/hal/provider/{transport,openai-compatible,anthropic,adapter}.ts`, `src/hal/{types,runtime,index}.ts`, `src/harness/runner.ts`, `src/web/{api.ts,static/{app,turn-activity}.js,static/styles.css}`)**:
  - Added `maxStreamTimeoutMs` (`900s` safety ceiling) + `response.signalActivity()` + `response.abortReason()` in `createFetchHalTransport()`: semantic tokens (`thinking`, `tool-call`, `responding`) slide the stream deadline forward up to `900s` so actively thinking/generating models are never cut off mid-stream, while empty `: keep-alive` comments and true stalls still time out deterministically.
  - Added live Anthropic SSE `tool_use` / `input_json_delta` / `thinking_delta` streaming (matching OpenAI-compatible tool rounds) and exact diagnostic timeout summaries (`last phase`, received char count, `last token Ns ago`).
  - Wired `HalStreamProgress` (`onProgress` -> SSE `progress` -> `turn-activity.js`) showing live phase (`Waiting for provider…`, `Thinking · live (2.4k)`, `Preparing odyssey_python · live (1.2k)`, `Responding · live`) and automatic stall warning (`waiting for next token (10s+ idle)`).

**Active task.** None (`main` synced with `origin/main`).

**Validation.** `bun check`: 0 errors in 620 files. `bun test test/hal/ test/integration/operational-chat.test.ts test/integration/chat-consistency.test.ts test/web/`: **545 pass, 0 fail** (6,674 assertions, 31 files).

**Next action.** Restart `odyssey serve` and hard-refresh (`Cmd+Shift+R`) to run the latest hotfixes.
