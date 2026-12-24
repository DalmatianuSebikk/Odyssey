# Status

_2026-12-24 · Released Odyssey `v0.1.1` (pushed to `origin/main` + tag `v0.1.1`)_

**Milestone.** Consolidated all post-`v0.1.0` work (guardrail softening ADR 0085–0097, multi-model HAL & custom endpoints, live thinking/tool streaming, GFM Markdown + wider `1040px` UI + live per-chat AE-35 inspector, Docker bridge/proxy hardening, Cybermes unblock & hardened Operational MCP client, AE-35 smart pipe, 0-day surface & scanner, Cognition/SAL field-web reconnection, Odyssey MCP Server, and 24+ independent code-review fixes) and published as **`v0.1.1`**.

**Completed work**
- **Live UI, Markdown & Inspector**: OpenAI/Anthropic SSE streams live reasoning + tool-call cards + live final-round text deltas (`turn-activity.js`, `api.ts`, `openai-compatible.ts`), DOM-only GFM Markdown (`markdown.js`: tables, nested/loose/task lists, recursive inline formatting, `h1`–`h6`, `requestAnimationFrame`-coalesced repaints, zero-loop heading guard) in a `1040px` flush layout (`styles.css`), live per-chat AE-35 context used/remaining + active HAL status in System Inspector (`inspect.ts`, `inspector.js`), and non-blocking workflow kickoffs (`workflow-proposal.ts`).
- **Docker Worker & Local Targets**: Confined Docker worker (`shell.run`, `odyssey_command`, `odyssey_python`), allowlist egress proxy with DNS-rebinding/private-IP enforcement, and `host.docker.internal` local target access (verified live against OWASP Juice Shop).
- **MCP, AE-35 Smart Pipe, 0-Day Scanner & Cognition/SAL**: Cybermes unblocked, hardened `OperationalMcpClient` (`src/mcp/tool-client.ts`), `OdysseyMcpServer` (`odyssey mcp-server`), `smartPipeOutput`, HTML/JS attack-surface extraction, multi-language `zero-day-scanner.ts`, tolerant version parser, and Cognition/SAL `field-web` reconnection.

**Active task.** None (`v0.1.1` released and pushed).

**Validation.** `bun check`: 0 errors in 615 files. Full `bun test`: **2,236 pass, 0 fail** (28,658 assertions, 225 files). Python `unittest`: 6 + 11 pass. `python3 -B scripts/verify-release.py`: exit 0 on `0.1.1` (`source`: `sha256:99fc598acce55ef3b1ef9faba21ad1b9370fb8a964c8a3eadcee3d6e88f49a58`).

**Next action.** Plan post-`v0.1.1` roadmap items: Cybermes binary tool integration, expanded multi-arch Docker worker image (`httpx`/`katana`/`subfinder`/`nuclei`/`semgrep`), persistent per-mission Docker sessions, and authenticated cookie jars on `web.fetch`.
