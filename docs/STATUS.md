# Status

_2026-12-27 · Lazy-Proof Simplification Level 2: Docker Auto-Start, `odyssey connect`/`disconnect`, and 12-Tool Odyssey MCP Server_

**Milestone.** Post-`v0.1.1` ergonomic simplification (bottom-up, metal to UI). Level 1 (`d3e6080`) and Level 2 + documentation split implemented, verified, committed, and pushed to `origin/main`.

**Completed work**
- **Level 1 (`install.sh`, `test/cli/install-script.test.ts`, pushed `d3e6080`)**: One-liner user-space installer (`curl`/`wget | bash`), zero `sudo`/Python, atomic in-place `odyssey update`, `odyssey worker setup|status`, safe `odyssey uninstall`.
- **Level 2 — Docker Auto-Start (`src/execution/docker-autostart.ts`, `src/cli/main.ts`, `install.sh`, `test/execution/docker-autostart.test.ts`)**:
  - Automatically wakes OrbStack / Colima / Docker Desktop / Rancher Desktop on macOS (background `-g`) or rootless `systemd --user` Docker on Linux before `odyssey serve` (unless `--no-docker`), `odyssey worker setup`, and lazy MCP worker execution.
- **Level 2 — `odyssey connect` / `odyssey disconnect` (`src/cli/connect.ts`, `src/cli/main.ts`, `test/cli/connect.test.ts`)**:
  - Auto-detects and cleanly configures Odyssey MCP across Claude Code CLI, Claude Desktop GUI, OpenAI Codex CLI/App (managed TOML block), Gemini CLI, Cursor IDE, Antigravity, and OpenCode — preserving all existing MCP servers and refusing malformed JSON.
- **Level 2 — 12-Tool Odyssey MCP Server (`src/mcp/odyssey-server.ts`, `src/cli/main.ts`, `test/mcp/odyssey-server-extended.test.ts`)**:
  - Added 6 tools alongside the 6 analytical tools: `odyssey_triage_finding` (FIRST.org CVSS v3.1 + Bayesian), `odyssey_mission` (`list|create|status`), `odyssey_record_evidence` (`save_evidence|add_exclusion|record_surface`), `odyssey_advisory` (NVD/OSV, opt-in `--online-advisories`), `odyssey_worker_command`, and `odyssey_worker_python` (opt-in `--enable-worker`, enforces surgical exclusions, AE-35 smart pipe, MONOLITH evidence persistence, lazy Docker auto-start).
- **Documentation Split (`README.md`, `docs/COMMANDS.md`, `docs/TECHNICAL.md`, `docs/CODEMAP.md`)**:
  - Split `README.md` from a 423-line wall of text into a concise ~125-line quick-start with copy-paste commands, moved the full command reference into `docs/COMMANDS.md`, and moved cognitive architecture, Mermaid diagrams, math, benchmarks, and MCP fixture tutorials into `docs/TECHNICAL.md` with zero lost content.

**Active task.** Bottom-up simplification — Levels 1 & 2 shipped on `origin/main`; awaiting operator review of UI & mission workflow for Levels 3–4.

**Validation.** `bash -n install.sh`: exit 0. `bun check`: **0 errors in 632 files**. `bun test test/mcp/ test/cli/ test/execution/docker-autostart.test.ts test/integration/redteam-mcp-cognition.test.ts` (24 files): **157 pass, 0 fail** (2,535 assertions). `scripts/audit-capabilities.ts`: exit 0. `scripts/verify-release.py` `sources()`: ok (983 files).

**Next action.** Review workstation UI and mission ergonomics with operator, then simplify UI/onboarding (Levels 3–4).
