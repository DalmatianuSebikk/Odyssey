# Status

_2026-12-25 · Post-`v0.1.1`: Harness Call-Reduction & Rate-Limit Optimization (#1 Pre-injected Scope/Worker, #2 Pre-warmed MCP Signatures, #4 AE-35 Intra-Turn Compaction + Anti-Burst Pacing) + Automatic HTTP 429 Backoff + Chat Evidence Persistence/Backfill + SAL Status + Mission Methodologies + Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), moved mechanical harness orientation, MCP schema discovery, intra-turn tool compaction, and anti-burst pacing into deterministic harness code so multi-step missions burn far fewer LLM requests and tokens/min (preventing API/subscription HTTP 429 limits).

**Completed work**
- **#1 Deterministic Scope & Worker Pre-Injection (`src/harness/runtime-awareness.ts`, `src/mcp/operational-tools.ts`)**: `scopeFrame` pre-injects safe numeric inventory counts (`evidence=`, `engagements=`) and instructs HAL not to burn turns on `odyssey_harness_status`; `OperationalTools.plan()` injects compact Docker worker tool/bridge status directly into `odyssey_command` and `odyssey_python`.
- **#2 Startup MCP Warm-Up & Parameter Signatures (`src/mcp/operational-registry.ts`, `src/mcp/operational-tools.ts`, `src/cli/main.ts`)**: `probeTools()` caches compact `params` (`required*` + optional keys) from each MCP tool's `inputSchema`; `odyssey serve` runs a non-blocking background warm-up on enabled servers missing cached signatures; `OperationalTools.plan()` injects `tool(req*,opt)` directly into `odyssey_mcp_call` so HAL calls tools on Turn 1 without wasting an `odyssey_mcp_list` round-trip.
- **#4 AE-35 Intra-Turn Compaction & Anti-Burst Pacing (`src/hal/provider/report-tools.ts`, `src/hal/provider/adapter.ts`, `src/harness/provider.ts`)**: `compactPriorToolMessages()` shrinks oversized (`> 2 KiB`) tool results from earlier rounds of the same turn (preserving `status`, `exitCode`, `evidenceId`, `resultDigest`, head+tail excerpt) while keeping the newest round and small results untouched; `createProviderHalRuntime()` enables 1.2s minimum spacing (`minToolRoundGapMs: 1200`) between consecutive live remote HTTPS tool-loop LLM requests (abortable via `AbortSignal`).
- **Prior post-`v0.1.1` local commits**: `0e993cb` (HTTP 429 `Retry-After` + `2s -> 5s -> 10s` backoff), `a43a01a` (`Save to evidence…` + `/save-evidence`), `41a3b8f` (auto chat evidence persistence, interactive scope fix, SAL configured status), `4b2ba68` (mission-family methodology prompts), `308ca89` (60s Python timeout, 3 repairs, safe diagnostics), `11e328d` (live MCP health UI), `35d6bc8` (Cybermes & local MCP auto-discovery, 10-tool Docker worker, auto-mission).

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 620 files. `bun test` (`test/hal/`, `test/integration/{cybermes-mcp-automission,operational-chat,chat-consistency,m1-provider-workflow,redteam-mcp-cognition}.test.ts`, `test/mcp/`, `test/web/`): **603 pass, 0 fail** (7,228 assertions, 38 files).

**Next action.** Restart `odyssey serve` + hard-refresh browser (`Cmd+Shift+R`) and test a live mission to verify reduced LLM calls and smoother rate-limit behavior. Push only when operator requests.
