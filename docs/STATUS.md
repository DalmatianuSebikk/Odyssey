# Status

_2026-12-27 · Native `odyssey update --check`, 24h Advisory Auto-Update Check, Simplified Workstation UI & AE-35 Smart Context/Caching_

**Milestone.** Post-`v0.1.1` lazy-proof ergonomic simplification. Levels 1 (`d3e6080`), 2 (`bf7b45e`), and 3–4 + AE-35 Smart Context (`011db7f`) pushed to `origin/main`; `odyssey update --check` + 24h auto-update check ready to commit & push.

**Completed work**
- **Level 1 (`d3e6080`) & Level 2 (`bf7b45e`, pushed)**: `install.sh` one-liner, Docker auto-start, `odyssey connect`/`disconnect`, 12-tool Odyssey MCP server, and `README.md` / `docs/COMMANDS.md` / `docs/TECHNICAL.md` split.
- **Levels 3 & 4 + AE-35 Smart Context/Caching (`011db7f`, pushed)**: Projects-style Missions + compact Web Survey bar, Smart Evidence Viewer, Tabbed Investigation, clean 48px header & collapsed Inspector, crisp `Activity · Target` chat titles, wider active chat with AE-35 controls relocated to Inspector, bounded opening Goal Anchor, structured Pruned-Turn Digests, automatic KV prefix caching with dual Anthropic breakpoints, and idle-window `ConversationMemoryDistiller` with strict 512-token output cap & MONOLITH usage accounting.
- **Native `odyssey update` & 24h Auto-Update Check (`src/cli/update.ts`, `src/cli/main.ts`, `install.sh`, `test/cli/update.test.ts`)**:
  - Added `odyssey update [--check] [--repo <url>] [--ref <branch>] [--skip-worker] [--json]` supporting both `install.sh` managed installs (delegating atomic updates + tracking `SAVED_COMMIT`) and git checkouts (dirty-tree refusal + `--ff-only` pull + Dockerfile change notice).
  - Added non-blocking, advisory-only 24h startup check (`update-check.json`, 3s timeout) in `odyssey serve` — disabled in mock/offline/CI or with `--no-update-check` / `ODYSSEY_NO_UPDATE_CHECK=1`.

**Active task.** Committing and pushing `odyssey update --check` + 24h auto-update check to `origin/main`.

**Validation.** `bash -n install.sh`: exit 0. `bun check`: **0 errors in 636 files**. `bun test test/cli/update.test.ts test/cli/install-script.test.ts`: **6 pass, 0 fail** (107 assertions). `scripts/verify-release.py` `sources()`: **987 files OK**.

**Next action.** Commit and push the update checker commit to `origin/main`.
