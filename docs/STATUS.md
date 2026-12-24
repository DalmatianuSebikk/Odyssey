# Status

_2026-12-24 · Post-v0.3.0 stabilization (uncommitted local fixes above `79ec226`)_

**Milestone.** v0.3.0 (`79ec226`, local tag, not pushed; `origin/main` at `e77112d`) plus post-review stabilization fixes for multi-model/Qwen support, field surveys, Docker worker/proxy reliability, and Web UI/SSE bugs.

**Completed work (post-v0.3.0, uncommitted)**
- Multi-model & Qwen: raised tool-call raw cap & transcript cap (256 KiB), relaxed tool-call ID/finish_reason handling, added OpenAI `max_completion_tokens` and trailing SSE usage tolerance, `<think>`/fence extraction in field menus, built-in presets (`anthropic`, `openrouter`, `google-gemini`, `deepseek`, `local-lmstudio`, `local-mlx`), non-Ollama loopback support (`localLoopbackProfile`), optional `data` on `odyssey_python`, fixed `connections.ts` thinking/effort mapping.
- Field survey & MONOLITH: fixed `FIELD_WEB_JSON_PROBES` at `full` depth, in-scope redirect offers, refreshed `repair-1` inputs, removed `"standard library only"` prompt contradiction, lifted `revision > 3` cap for `field-web`, added `renewLease` with 60 s heartbeats, fixed `observeCommitted` $O(N^2)$ re-hashing.
- Docker worker & egress proxy: raised proxy `pids-limit` to 256, fixed cancelled-job `dropNetwork` leak and `recover()` proxy cleanup, non-fatal UTF-8 on output truncation, aligned `TUNNEL_MAX` and `parseEgressAudit` to 600–700 s, hardened `excluded()` and chunked/CL+TE HTTP parsing.
- Web UI & reports: fixed `app.js` missing `} else {` swallowing non-stall chat errors, server SSE `safeClose()`, `"step Unknown"`, multi-survey `continuing`, `<details>` persistence during polling, `tool-permissions.js` click drop, and depth-accurate report/UI text.

**Active task.** None (ready to commit fixes or discuss 0-day/novel vulnerability hunting & Cognition Engine integration).

**Relevant files.** `src/hal/provider/{report-tools,adapter,openai-compatible,assessment-menu,field-web-menu,profile}.ts`, `src/cli/connections.ts`, `src/mcp/operational-tools.ts`, `src/harness/{field-web-workflow,engagement-workflow}.ts`, `src/monolith/engagement.ts`, `src/execution/{python-worker,egress-proxy}.ts`, `src/views/field-web-report.ts`, `src/web/{api.ts,static/{app,engagement,tool-permissions}.js}`, `test/integration/code-review-fixes.test.ts`.

**Validation.** `bun check`: 0 errors in 609 files. `bun test`: 2,224 pass, 0 fail across 224 files (plus `bun test test/web/`: 211 pass after final `app.js` edit). Python `unittest`: 6 + 11 pass. Offline only.

**Blockers / open items.** Changes uncommitted. Remaining architecture items: streaming when chat tools are offered, chat Docker bridge host-port scoping, Docker Linux/x86_64 portability, connecting Cognition Engine / SAL to `field-web`, scanner output compression & incremental mission report for small Qwen models, and novel/0-day vulnerability discovery design.

**Next action.** Review/commit these fixes, restart the workstation, and design the 0-day / novel vulnerability hunting + Cognition Engine integration.
