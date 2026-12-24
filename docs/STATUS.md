# Status

_2026-12-24 · Post-`v0.1.1`: Cybermes + Local MCP Auto-Discovery, Multi-Arch Expanded Docker Worker + Persistent Sessions, Auto-Mission Creation (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), implemented live Cybermes + multi-client local MCP auto-discovery & chat execution, expanded multi-arch Docker `security-worker` (`httpx`, `katana`, `subfinder`, `nuclei`, `ffuf`, `sqlmap`, `dirb`, `curl`, `requests`, `beautifulsoup4`) with persistent per-mission Docker sessions, and deterministic automatic mission creation when an opening chat prompt declares a mission/pentest on a target.

**Completed work**
- **Cybermes & Local MCP Auto-Discovery**: Added `OperationalMcpRegistry` (`src/mcp/operational-registry.ts`) scanning `~/.cybermes/bin` (auto-enabling native `cybermes-mcp-v3.5.1`), OpenCode, Claude Code, Claude Desktop, Cursor, Codex, VS Code and Antigravity (stdio + HTTP, omitting third-party secrets); wired `odyssey_mcp_list` & `odyssey_mcp_call` (`CHAT_MCP_CAPABILITY`) into `OperationalTools` with AE-35 `smartPipeOutput` and added the **"Executable MCP servers"** management card to `mcp-desk.js` / `McpDesk`.
- **Multi-Arch Docker Worker & Persistent Sessions**: Upgraded `scripts/security-worker/Dockerfile` (`TARGETARCH` arm64/amd64 checksum-pinned `ffuf`, `httpx`, `katana`, `subfinder`, `nuclei` + `sqlmap`, `dirb`, `curl`, `requests`, `beautifulsoup4`) and `WORKER_TOOLS`; rebuilt `odyssey/security-worker:local` live (all 10 tools verified by `DockerPythonWorker.qualify`); added bounded persistent per-mission bridge session containers (`sessionKey`) in `DockerPythonWorker` (`executeInSession`, 15 min idle TTL, clean teardown on timeout/cancel/close).
- **Automatic Mission Creation**: Added deterministic `detectAutoMission` (`src/harness/auto-mission.ts`) wired into `/api/chat/stream`, `/api/chat` and `app.js` so starting a pentest/red-team/mission prompt in `general` automatically creates and scopes a MONOLITH mission.

**Active task.** None (verified locally, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 618 files. Full `bun test`: **2,239 pass, 0 fail** (28,742 assertions, 226 files). Python `unittest`: 6 + 11 pass. Live macOS Docker + Cybermes verification: all 10 worker tools qualified (`CHECKS: []`), persistent session reused container (`201ms` -> `118ms`), 5 local MCPs auto-detected (`cybermes` [ON], `burp`, `caveman`, `filesystem`, `node_repl`), Cybermes `v3.5.1` probed (18 tools) and called live (`cybermes_list_skills`).

**Next action.** Restart `odyssey serve` + hard-refresh browser (`Cmd+Shift+R`) to use Cybermes, other detected MCPs, the expanded 10-tool persistent Docker worker, and auto-created missions. Push only when operator requests.
