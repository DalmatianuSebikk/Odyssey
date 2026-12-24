# Status

_2026-12-24 · Post-`v0.1.1`: Live MCP Health Monitoring (`online`/`offline`/`error`), Cybermes + Local MCP Auto-Discovery, Multi-Arch Docker Worker + Persistent Sessions, Auto-Mission Creation (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), implemented live executable MCP health tracking & UI visibility (System Inspector + Settings → Integrations), Cybermes & multi-client local MCP auto-discovery/chat execution, expanded multi-arch Docker `security-worker` (10 tools) with persistent per-mission sessions, and deterministic automatic mission creation.

**Completed work**
- **Live MCP Health Monitoring & UI**: Added `OperationalMcpHealth` (`online` / `offline` / `error` / `unprobed` / `disabled`), `classifyMcpError`, `probeAllEnabled`, and automatic health/latency/error updates on both `probeTools()` and `callTool()` in `src/mcp/operational-registry.ts`; added `operational-probe-all` in `src/mcp/desk.ts`; exposed live operational MCP status in `/api/system` (`src/web/inspect.ts`, `src/web/api.ts`); upgraded the right-hand **System Inspector → DISCOVERY** (`src/web/static/inspector.js`, `src/web/static/app.js`) with live colored MCP pills, per-server health/latency/error cards, **"Check active MCPs"** and **"Manage MCPs"** buttons; upgraded **Settings → Integrations** (`src/web/static/mcp-desk.js`, `src/web/static/settings.js`) with Detected/Enabled/Online/Offline-Error counters, colored health pills, red error notes, and live inspector sync.
- **Cybermes & Local MCP Auto-Discovery**: `OperationalMcpRegistry` scans `~/.cybermes/bin` (auto-enabling native `cybermes-mcp-v3.5.1`) plus OpenCode, Claude Code, Claude Desktop, Cursor, Codex, VS Code and Antigravity; wired `odyssey_mcp_list` & `odyssey_mcp_call` (`CHAT_MCP_CAPABILITY`) with AE-35 `smartPipeOutput`.
- **Multi-Arch Docker Worker & Persistent Sessions**: Rebuilt `odyssey/security-worker:local` with all 10 qualified tools (`curl`, `requests`, `beautifulsoup4`, `sqlmap`, `ffuf`, `dirb`, `httpx`, `katana`, `subfinder`, `nuclei`) and persistent per-mission bridge session containers (`sessionKey`, 15 min idle TTL).
- **Automatic Mission Creation**: Deterministic `detectAutoMission` wired into `/api/chat/stream`, `/api/chat` and `app.js`.

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 618 files. Full `bun test`: **2,240 pass, 0 fail** (2,237 pass in sandbox + 7/7 `test/execution/egress-proxy.test.ts` with localhost socket bind; 226 files).

**Next action.** Restart `odyssey serve` + hard-refresh browser (`Cmd+Shift+R`) to see live MCP health in the right-hand System Inspector (`DISCOVERY`) and **Settings → Integrations**. Push only when operator requests.
