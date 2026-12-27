# Odyssey Command Cookbook

Copy-paste commands for everyday Odyssey workflows. All commands assume you installed Odyssey with [install.sh](../install.sh) (`odyssey` on `PATH`). If you are running from a source checkout, replace `odyssey` with `bun --no-env-file run odyssey`.

---

## 1. Install, Update & Uninstall

```sh
# Install or update in user-space (macOS & Linux, no sudo)
curl -fsSL https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
```

```sh
# Same with wget
wget -qO- https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
```

```sh
# Inspect before running
curl -fsSLO https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh
less install.sh
bash install.sh
```

```sh
# Lifecycle management after installation
odyssey --version              # check installed version
odyssey update --check         # check if a newer version is available on GitHub
odyssey update                 # pull & rebuild in-place (keeps .odyssey/ data; safe --ff-only on git checkouts)
odyssey update --skip-worker   # update app only, skip Docker worker rebuild
odyssey uninstall              # remove app & launcher (keeps .odyssey/ data)
odyssey uninstall --purge      # remove everything including .odyssey/ data

# Disable the non-intrusive 24h startup update check in `odyssey serve`:
odyssey serve --no-update-check
# or: ODYSSEY_NO_UPDATE_CHECK=1 odyssey serve
```

---

## 2. Start the Local Workstation

```sh
# Standard launch (auto-starts Docker Desktop / OrbStack / Colima if installed)
odyssey serve
```

```sh
# Enable online public CVE lookups & keyword/package search (NVD / OSV)
odyssey serve --online-advisories
```

```sh
# Start with a local Ollama model (no API key needed)
odyssey serve --hal-profile local-openai --model qwen2.5:7b-instruct-q4_K_M
```

```sh
# Custom port, or skip Docker auto-start for fast offline chat
odyssey serve --port 8787
odyssey serve --no-docker
```

Open the private `http://127.0.0.1:...#token=...` URL printed in your terminal. Stop with **Ctrl+C**.

---

## 3. Connect Odyssey to Claude Code, Codex, Gemini CLI & IDEs (MCP)

Use Odyssey's isolated Docker worker, MONOLITH mission store, CVSS v3.1 triage, AE-35 smart pipe, and 0-day scanner directly inside your existing AI CLI or IDE (using your existing Claude / ChatGPT / Gemini subscription).

```sh
# Check which AI clients are installed and connected
odyssey connect status
```

```sh
# Auto-detect and connect all installed clients (Claude Code, Claude Desktop,
# Codex CLI/App, Gemini CLI, Cursor, Antigravity, OpenCode)
odyssey connect
```

```sh
# Connect specific clients only
odyssey connect claude codex gemini
odyssey connect claude-desktop cursor
```

```sh
# Connect in strict offline mode (disables Docker worker & online advisories)
odyssey connect --offline
```

```sh
# Disconnect Odyssey cleanly (leaves all other MCP servers untouched)
odyssey disconnect             # disconnect all connected clients
odyssey disconnect claude      # disconnect one client
```

### Example prompts to paste into Claude Code / Codex / Gemini CLI

Once connected (restart the client once), paste prompts like:

> *"Create an Odyssey mission `mission-juice-shop` (`penetration-testing`), exclude `/contact`, and use `odyssey_worker_command` with `httpx` and `ffuf` against `http://host.docker.internal:3000`. Triage every candidate finding with `odyssey_triage_finding` and save verified PoCs with `odyssey_record_evidence`."*

> *"Scan these files with `odyssey_scan_zero_day_source`, check if `express` 4.17.1 has known advisories using `odyssey_advisory`, and verify our version range with `odyssey_parse_version`."*

> *"Run a Python probe inside `odyssey_worker_python` to check IDOR on `http://host.docker.internal:3000/rest/basket/1` vs `2`, then record the verified evidence in Odyssey mission `mission-juice-shop`."*

---

## 4. Isolated Docker Security Worker

The worker container (`odyssey/security-worker:local`) isolates `curl`, `dirb`, `ffuf`, `httpx`, `katana`, `subfinder`, `nuclei`, `sqlmap`, `python3`, `requests`, and `beautifulsoup4` with zero host filesystem access.

```sh
# Check Docker & worker image status
odyssey worker status

# Build or refresh the worker image (auto-starts Docker on macOS)
odyssey worker setup

# Force a clean rebuild even if Dockerfile is unchanged
odyssey worker setup --force
```

> **Tip for local targets:** Inside the Docker worker container, reach apps running on your host (like OWASP Juice Shop or WebGoat) via `http://host.docker.internal:<PORT>` instead of `127.0.0.1`.

---

## 5. Scoped Live Web Surveys (Field-Web)

Naming an origin authorizes a bounded survey. Depth controls allowed HTTP methods (`read-only` = GET/HEAD/OPTIONS, `active` adds POST/PUT/PATCH, `full` = all methods).

```sh
# Start a full survey against a local owned app
odyssey engagement start http://127.0.0.1:3000

# Start a non-mutating read-only survey
odyssey engagement start https://staging.example.internal --depth read-only

# Start with an explicit local Ollama model instead of the default HAL provider
odyssey engagement start http://127.0.0.1:3000 --local-model qwen2.5:7b-instruct-q4_K_M

# Check status, advance, view report, and verify report totals
odyssey engagement status
odyssey engagement advance
odyssey engagement report
```

---

## 6. Offline Demo, Missions & Chat Commands

```sh
# Run the built-in synthetic CVE applicability demo (no API key or Docker needed)
odyssey run --mission install-demo \
  --domain cve-research-applicability \
  --fixture-dir fixtures/m0-cve/case-01-affected

# List saved missions and inspect a run
odyssey missions
odyssey missions --json
odyssey graph --mission install-demo
odyssey chat --list
```

### Useful slash commands inside the Workstation Chat UI

| Command | What it does |
| --- | --- |
| `/capabilities` | Show active model, grants, Docker worker tools, and advisory mode |
| `/mission` | Preview current mission context & approve recall for one turn |
| `/plan <goal>` | Ask HAL to draft an operator-approved workflow proposal |
| `/save-evidence` | Backfill chat history and tool receipts into MONOLITH evidence |

---

## 7. Diagnostics, Models & Knowledge Packs

```sh
# Full health check + probe host Python, Docker daemon, and local Ollama models
odyssey doctor --probe-host

# Inspect configured AI provider profiles & test connectivity
odyssey hal profiles
odyssey hal status

# Enable built-in reviewed knowledge packs manually (done automatically by install.sh)
odyssey setup --enable-knowledge

# List installed skills, knowledge packs, and informational MCP servers
odyssey addons list
odyssey mcp list
```

---

## 8. Developer & Release Checks (from a source checkout)

```sh
bun --no-env-file check                          # strict TypeScript typecheck
bun --no-env-file test                           # full test suite
bun --no-env-file run verify:release             # reproducible offline release check
odyssey engagement offline-benchmark --json      # controlled corpus benchmark
```
