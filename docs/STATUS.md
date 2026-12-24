# Status

_2026-12-24 · Post-`v0.1.1`: Chat Tool Evidence Persistence, Interactive Scope Authorization & SAL Configured Status + Mission Methodologies + Python Repair Headroom + Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), fixed chat mission evidence persistence (`MONOLITH` + `inventory.evidenceRecords`), prevented HAL from refusing to probe operator-named chat targets when `engagements: 0`, and fixed SAL falsely displaying `"Not configured"` when configured on demand or shared with HAL.

**Completed work**
- **Auto-Persist Chat Tool Evidence (`src/mcp/operational-tools.ts`)**: Verified `odyssey_command`, `odyssey_python`, and `odyssey_mcp_call` outputs in any non-`general` writable mission now automatically persist as real MONOLITH `EvidenceRecord`s (under a mission chat-ops run, returning `evidenceId`), incrementing `inventory.evidenceRecords`, `MONOLITH` evidence count, and populating the Evidence view.
- **Interactive Chat Scope Clarification (`src/harness/runtime-awareness.ts`, `src/mcp/operational-tools.ts`)**: `scopeFrame`, `currentScope`, `workflowGuide`, and `odyssey_harness_status` now explicitly state that `inventory.engagements === 0` tracks structured field-web surveys only and never blocks operator-granted chat tools (`odyssey_command`, `odyssey_python`, `odyssey_mcp_call`) from probing the operator-named target.
- **SAL Configured / Shared Status (`src/cli/main.ts`, `src/web/api.ts`, `src/web/inspect.ts`, `src/web/static/inspector.js`)**: `openMission` now reports `salAvailable: true`, `salModel`, `salProvider`, and `salSharedWithHal` whenever SAL is configured (separate or shared with HAL), even while `defaultSal` is `false` — showing `Standby · Available on demand · <model>` instead of `"Not configured"`.
- **Prior post-`v0.1.1` local commits**: `4b2ba68` (mission-family methodology prompts), `308ca89` (60s Python timeout, 3 repairs, safe module/line diagnostics, companion `odyssey_command` repair), `11e328d` (live MCP health UI), `35d6bc8` (Cybermes & multi-client MCP auto-discovery, 10-tool multi-arch persistent Docker worker, auto-mission creation).

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 619 files. `bun test test/integration/cybermes-mcp-automission.test.ts test/integration/operational-chat.test.ts test/web/ test/harness/`: **355 pass, 0 fail** (6,630 assertions, 32 files).

**Next action.** Restart `odyssey serve` + hard-refresh browser (`Cmd+Shift+R`). Push only when operator requests.
