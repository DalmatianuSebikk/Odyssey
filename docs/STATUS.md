# Status

_2026-12-24 · Post-`v0.1.1`: Mission-Family Methodology System Prompts + Resilient Python Repair + Live MCP Health UI + Cybermes + Expanded Docker Worker + Auto-Mission (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), replaced the one-size-fits-all chat system prompt with deterministic mission-family methodologies (`penetration-testing`, `red-teaming`, `blue-teaming`, `purple-teaming`) while keeping the lightweight general prompt for non-mission chats, expanded Python/operational tool repair headroom, added live MCP health UI, integrated Cybermes & multi-client local MCP auto-discovery, expanded multi-arch Docker `security-worker` (10 tools) with persistent sessions, and added automatic mission creation.

**Completed work**
- **Deterministic Mission-Family System Prompts (`src/harness/mission-methodology.ts`, `src/harness/runner.ts`, `src/harness/index.ts`)**:
  - `resolveConversationSystemPrompt` routes `penetration-testing`, `red-teaming`, `blue-teaming`, and `purple-teaming` missions (from persisted `mission.missionFamily` or deterministic standalone intent fallback) to dedicated, cache-friendly operational methodologies — reserving `GENERAL_CONVERSATION_SYSTEM_PROMPT` strictly for general/non-mission chat.
  - `penetration-testing` methodology enforces the 5-phase web pentest flow: (1) Low-Noise Recon & JS/API Surface Mapping (WAF-safe), (2) Controlled Rate-Limited Enumeration, (3) Feature-to-Attack Matrix (Search, Auth/JWT/Mass Assignment, Profile/Upload/SSRF/XSS, IDOR/BOLA/BFLA/Business Logic, Versions/CVEs/0-days), (4) Verified Non-Destructive PoC & Chaining, (5) Coverage Ledger + on-demand Cybermes MCP skills (`cybermes_get_skill` / `cybermes_search_knowledge`) combined with isolated Docker tooling.
- **Resilient Python & Operational Tool Repair**: 60s default Python timeout, 16 KiB default output, 8 steps/turn (max 16), 3 repair attempts/action, companion `odyssey_command` repair, and safe structured `missingModule`/`errorLine` hints (`308ca89`).
- **Live MCP Health UI, Cybermes, 10-Tool Persistent Docker Worker & Auto-Mission**: Active locally (`35d6bc8`, `11e328d`).

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 619 files. `bun test test/integration/cybermes-mcp-automission.test.ts test/integration/operational-chat.test.ts test/harness/ test/web/`: **354 pass, 0 fail** (6,615 assertions, 32 files).

**Next action.** Restart `odyssey serve` to apply the mission-family methodologies on live chats. Push only when operator requests.
