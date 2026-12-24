# Status

_2026-12-24 · Post-`v0.1.1`: Chat History → MONOLITH Evidence Backfill (`/save-evidence` & Menu), Auto Chat Evidence Persistence, Interactive Scope Fix, SAL Status, Mission Methodologies, Python Repair Headroom & Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), added one-click & `/save-evidence` chat-history + historical tool-receipt backfill into MONOLITH mission evidence, unified under single-owner `src/harness/chat-evidence.ts`.

**Completed work**
- **Save Chat History & Receipts to MONOLITH Evidence (`src/harness/chat-evidence.ts`, `src/web/api.ts`, `src/web/static/chat-actions.js`, `src/web/static/app.js`)**:
  - Consolidated `persistChatToolEvidence` and added idempotent `saveConversationToEvidence` in `src/harness/chat-evidence.ts` (saves bounded `chat-conversation-history` + up to 32 historical `chat.command-receipt`/`chat.python-receipt` audit records into MONOLITH `evidence_records`, auto-detecting/creating the target mission when invoked from `General`).
  - Wired `POST /api/conversations/:id/save-evidence`, added **"Save to evidence…"** in every sidebar chat `"…"` menu (`chat-actions.js`), and added `/save-evidence` / `/capture` chat slash commands (`app.js`) with live MONOLITH Inspector refresh.
- **Prior post-`v0.1.1` local commits**: `41a3b8f` (auto chat tool evidence persistence, interactive scope fix, SAL configured/shared status), `4b2ba68` (mission-family methodology prompts), `308ca89` (60s Python timeout, 3 repairs, safe module/line diagnostics, companion `odyssey_command` repair), `11e328d` (live MCP health UI), `35d6bc8` (Cybermes & multi-client MCP auto-discovery, 10-tool multi-arch persistent Docker worker, auto-mission creation).

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 620 files. `bun test test/integration/cybermes-mcp-automission.test.ts test/integration/operational-chat.test.ts test/web/`: **257 pass, 0 fail** (4,768 assertions, 22 files).

**Next action.** Restart `odyssey serve` + hard-refresh browser (`Cmd+Shift+R`), then click `… → Save to evidence…` on any existing chat or type `/save-evidence`. Push only when operator requests.
