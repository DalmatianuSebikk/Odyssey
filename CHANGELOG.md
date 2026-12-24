# Changelog

Product versions identify public releases. Component, schema, domain and reviewed extension versions continue to identify their own interfaces and evidence pins.

## 0.1.1 — red-team harness, live streaming, isolated worker, cognition & Odyssey MCP · 24 December 2026

Consolidates the guardrail-softening track ([ADR 0085](docs/adr/0085-field-surveys-on-the-configured-provider.md) to [ADR 0097](docs/adr/0097-chat-turn-completes-on-its-terminal-frame.md)) together with multi-model hardening, live thinking/tool UI streaming, AE-35 smart pipe compression, 0-day attack-surface analysis, Cognition/SAL field-web reconnection, the Odyssey MCP server, full GFM Markdown rendering, live per-chat AE-35 inspector metrics, and two-stage independent code-review fixes.

### Delivered

- **Operator-started field surveys, depth control & configured HAL provider.** Name an origin via `odyssey engagement start <origin>` or the workstation Start panel to run surveys on an installed local model or the configured HAL provider ([ADR 0085](docs/adr/0085-field-surveys-on-the-configured-provider.md)–[ADR 0091](docs/adr/0091-longer-surveys-and-live-mission-report.md)). Depth controls permitted methods (`read-only`, `active`, `full`), offers up to 64 choices plus free-form requests per declared origin ([ADR 0095](docs/adr/0095-free-form-requests-and-64-offers.md)), keeps up to 256 KiB derived page text ([ADR 0094](docs/adr/0094-whole-page-bodies-and-declared-context.md)), renews leases during long steps, and runs up to 1,000 steps with a live mission report.
- **Confined Docker worker, shell commands & allowlist egress proxy.** Chat and survey Python/shell jobs (`odyssey_command`, `odyssey_python`, `shell.run`) run inside the qualified container ([ADR 0088](docs/adr/0088-worker-egress-through-an-allowlist-proxy.md), [ADR 0089](docs/adr/0089-worker-tools-and-inventory.md), [ADR 0092](docs/adr/0092-worker-network-shell-and-plan-limits.md), [ADR 0093](docs/adr/0093-shell-commands-in-surveys-and-chat.md)) shipping curl, `requests`, `beautifulsoup4`, sqlmap, ffuf and dirb. Survey jobs route exclusively through the per-job allowlist proxy (with DNS-rebinding/private-IP enforcement and normalized path exclusions); chat bridge jobs block cloud metadata (`metadata.google.internal`) while keeping `host.docker.internal` reachable for local targets (e.g. local Docker apps on macOS) with automatic loopback `networkHint`.
- **Multi-model HAL, custom endpoints & advisory search.** Added presets for Anthropic, OpenRouter, Google Gemini, DeepSeek, LM Studio and MLX plus custom `baseUrl` registration/deletion in `ConnectionDesk` and Settings UI; generalized local OpenAI-compatible routing, `max_completion_tokens` routing for `o1`/`o3`/`o4`/`gpt-5*`, tolerant tool-call parsing for Qwen/Ollama/DeepSeek/Gemini, and NVD keyword + OSV package search via `odyssey_advisory_search` ([ADR 0096](docs/adr/0096-advisory-keyword-and-package-search.md)).
- **Live thinking/tool streaming, GFM Markdown & responsive System Inspector.** OpenAI-compatible and Anthropic SSE streams deliver live reasoning (`reasoning_content`/`thinking_delta`), live tool-call cards, and live text deltas on final tool-enabled rounds ([ADR 0097](docs/adr/0097-chat-turn-completes-on-its-terminal-frame.md)). Fixed the workflow-approval deadlock (`workflowKickoffs` single-use ticket + active `watchToolInbox` + Cancel button), fixed the `renderMarkdown` bare-heading infinite loop, added `requestAnimationFrame`-coalesced repaints, upgraded DOM-only GFM Markdown (tables with alignment, nested/loose/task lists, recursive bold/italic/code/strikethrough, `h1`–`h6`, multiline blockquotes) inside a wider `1040px` layout flush with the composer, and wired live per-chat AE-35 context used/remaining + active HAL status into the System Inspector.
- **AE-35 Smart Pipe, 0-day attack-surface extraction & Cognition/SAL reconnection.** Added `smartPipeOutput` (`src/ae35/smart-pipe.ts`) to compress noisy scanner logs in `odyssey_command`; non-destructive HTML/JS attack-surface extraction (`inlineEndpoints`, `jsSinks`, `htmlComments`, `hiddenInputs`) with strict redaction and bounds; multi-language 0-day sink-to-source scanner (`zero-day-scanner.ts` covering JS/TS, Python, PHP, Go, Java, C/C++, Rust) and tolerant real-world version parser; and reconnected MONOLITH hypotheses, mathematical `MEAN`, dependency tracking and SAL Red-Team Critic to `field-web` surveys (`field-web-cognition.ts`).
- **Cybermes unblock, hardened Operational MCP client & Odyssey MCP server.** Removed hardcoded `/cybermes/i` regex blocks, added CHANDRA-audited `OperationalMcpClient` (`src/mcp/tool-client.ts`) over Streamable HTTP and stdio (hardened against stdio `stderr` pipe deadlocks and host env-var leaks), and exposed `OdysseyMcpServer` (`odyssey mcp-server [--db <path>]`) with 6 differentiated security tools.

### Checked and deferred

- `bun check`: 0 type errors across 615 files.
- `bun test`: **2,236 pass, 0 fail** (28,658 assertions across 225 files).
- Python `unittest`: `test` (6 pass) and `evaluation/long-horizon` (11 pass).
- `python3 -B scripts/verify-release.py`: exit 0 on `productVersion: "0.1.1"` (`source`: `sha256:99fc598acce55ef3b1ef9faba21ad1b9370fb8a964c8a3eadcee3d6e88f49a58`, `archive`: `sha256:34edcca450ca9088e2bd9660d2f967f04012adca0ae5cdb273f14c17308ecae5`, `testNames`: `sha256:4c5f0a446d3039e8e2a030f1b13c5dc00ad3dd1902904e0182cdc919a83a323a`, 2 identical clean builds, 3 compiled domains, 7 offline integration arms, 6 mission-science arms with replay, migration and restore).
- Live macOS Docker verification against running OWASP Juice Shop (`127.0.0.1:3000`): `DockerPythonWorker.qualify` passed 25/25 checks, bridge (`host.docker.internal:3000`) and egress proxy (`127.0.0.1:3000`) both succeeded, and live GLM-5.4 pentest sessions ran end-to-end.
- Deferred: HTTPS tunnel method/path inspection inside the proxy, automatic advisory searches inside survey steps, `network.scan`/`credential.collect`, Cybermes binary tool schema integration, expanded multi-arch Docker worker image (`httpx`/`katana`/`subfinder`/`nuclei`/`semgrep`), and persistent per-mission Docker sessions + authenticated cookie jars on `web.fetch`.

## 0.1.0 — first public source baseline · 23 December 2026

First public source MVP, incorporating the previously verified private baseline and all subsequent operational work. See the [capability guide](docs/MVP.md), [milestone status](docs/milestones/README.md) and [current roadmap](docs/ROADMAP.md#after-v01).

### Delivered

- **Liveness-aware provider waiting.** Model calls are cut only when the provider sends nothing for two minutes; loopback requests may run up to fifteen minutes in total and buffered OpenAI-compatible replies stream on the wire ([ADR 0083](docs/adr/0083-liveness-aware-provider-waiting.md)).
- **Required field analysis.** `engagement create --require-analysis` withholds `done` and `review` until an isolated Python analysis has run ([ADR 0084](docs/adr/0084-required-field-analysis.md)).
- DISCOVERY domains for CVE applicability, phishing website evidence and bounded Python source review, plus reviewed local assessment profiles.
- CHANDRA authorization and audit, MONOLITH persistence, AE-35 budgeted evidence and method routing, HAL reasoning and selective SAL review.
- Mission learning (LEARN-01–12), including prospective forecast scores, correction and usage metrics, calculation worksheets and operator-approved chronological holdout comparisons; local context management (CTX-01–09), reviewed MCP resources/report tools (MCP-01–15) and local diagnostics (MAINT-01–12).
- Qualified owned laboratory assessments and bounded local Python, command and MCP analysis. Reviewed evidence, remediation, retest, team workflows, diagnostics and recovery.
- Authorized field-web GET/HEAD acquisition with scope checks, private data flow, DNS peer pinning and restricted local model review, plus isolated Python analysis of committed observations when a reviewed qualified worker is pinned. Field steps select from a listed action menu that always offers the standard sensitive locations on every origin.
- P0 operational, P1 specialist and P2 extended analysis methods. Exact typed investigation and CVE operations through CLI, with deterministic results and no provider calls.
- Matching package and runtime product versions, `odyssey --version`, release metadata and standalone compiled-version verification.

- Standalone operational chat with qualified isolated Python, exact public advisory retrieval and offline cache reads, deterministic detection verification, scoped tool grants and bounded repair. Local Ollama and approved HTTPS providers (including GLM) support adaptive multi-tool orchestration, script/function entrypoints and compact result egress.
- HAL harness awareness, approved mission creation or switching, reviewed skill selection and configured tool selection, workflow kickoff, and chat artifact previews. Reviewed laboratory and field-web workflows use the existing independent authorization gates.
- Apache-2.0 project license and third-party notices, consolidated product version `0.1.0` and clean public source inventory. Earlier private development snapshots remain historical verification records.

### Checked and deferred

Controlled P2 comparisons, offline replay, physical loopback HTTP/HTTPS tests and release rehearsals are recorded in [benchmarks](docs/BENCHMARKS.md). Independent external field and pilot, signed distribution qualification and multi-host recovery remain open. The public source license and publication inventory are complete. Broader active assessments, authenticated external web testing, repository analysis automation and suspicious-message ingestion remain on the roadmap.
