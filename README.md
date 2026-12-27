![Odyssey — A harness for cybersecurity operations](docs/assets/odyssey-banner.jpg)

# Odyssey

**Odyssey is an open-source, local-first cybersecurity intelligence and assessment harness.** Run isolated security tools in Docker, track evidence and exclusions in SQLite (MONOLITH), triage findings deterministically with FIRST.org CVSS v3.1 + Bayesian updates, and use Odyssey either through its local Web UI or directly inside Claude Code, Codex, Gemini CLI, and Cursor via MCP.

[Install](#quick-install) · [Commands](docs/COMMANDS.md) · [Architecture & Benchmarks](docs/TECHNICAL.md) · [Operations](docs/OPERATIONS.md) · [Model Settings](docs/MODEL-SETTINGS.md) · [Offline/Signed Install](docs/INSTALL.md) · [Roadmap](docs/ROADMAP.md) · [Apache-2.0](LICENSE)

---

## Quick install

Install or update Odyssey in user-space (macOS & Linux, **no `sudo`**, **no host Python**):

```sh
curl -fsSL https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
```

Or with `wget`:

```sh
wget -qO- https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
```

<details>
<summary>Prefer to inspect the script before running?</summary>

```sh
curl -fsSLO https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh
less install.sh
bash install.sh
```

</details>

What this sets up automatically:
- Installs Bun in `~/.bun` if missing and builds Odyssey into `~/.local/share/odyssey` (`0700`).
- Places `odyssey` in `~/.local/bin` and enables reviewed built-in knowledge packs on first install.
- Builds the multi-arch isolated Docker security worker (`odyssey/security-worker:local`: `ffuf`, `httpx`, `katana`, `subfinder`, `nuclei`, `sqlmap`, `dirb`, `curl`, `requests`, `beautifulsoup4`) when Docker is available.
- Re-running the installer (or running `odyssey update`) upgrades in-place without touching `~/.local/share/odyssey/.odyssey`.

---

## Copy-paste commands

### Start the workstation

```sh
odyssey serve                                                          # start local UI (auto-starts Docker)
odyssey serve --online-advisories                                      # + enable NVD/OSV CVE lookups
odyssey serve --hal-profile local-openai --model qwen2.5:7b-instruct-q4_K_M  # use local Ollama model
```

Open the private `http://127.0.0.1:...#token=...` link printed in your terminal. Configure cloud API keys under **Settings → Connections** (stored in your OS Keychain).

### Use Odyssey inside Claude Code, Codex, Gemini CLI & Cursor

Connect Odyssey's 12 MCP tools (Docker security worker, MONOLITH missions/evidence/exclusions, CVSS v3.1 triage, NVD/OSV advisories, 0-day scanner, AE-35 smart pipe, SAL critique) to your existing AI tools in one command:

```sh
odyssey connect                  # auto-detect & connect all installed clients
odyssey connect status           # see detected & connected clients
odyssey connect claude codex     # connect specific clients (claude, claude-desktop, codex, gemini, cursor, antigravity, opencode)
odyssey disconnect               # remove Odyssey MCP cleanly
```

Then restart your AI client and try a prompt like:
> *"Create an Odyssey mission `mission-lab`, exclude `/contact`, probe `http://host.docker.internal:3000` with `odyssey_worker_command`, triage any findings with `odyssey_triage_finding`, and save verified PoCs with `odyssey_record_evidence`."*

### Scoped web survey, offline demo & maintenance

```sh
# Start a scoped web survey (depths: read-only | active | full)
odyssey engagement start http://127.0.0.1:3000
odyssey engagement start https://staging.example.internal --depth read-only

# Try the offline CVE demo (no API key or Docker required)
odyssey run --mission install-demo \
  --domain cve-research-applicability \
  --fixture-dir fixtures/m0-cve/case-01-affected

# Worker, health check, updates & uninstall
odyssey doctor --probe-host      # check host tools, Docker & Ollama
odyssey worker status            # check Docker worker image
odyssey worker setup             # build or refresh Docker worker
odyssey update                   # update Odyssey in-place (keeps data)
odyssey uninstall                # remove app (keeps .odyssey/ data; add --purge to delete data)
```

For the full copy-paste command reference, see **[docs/COMMANDS.md](docs/COMMANDS.md)**.

---

## What Odyssey can do

| Use case | Current support |
| --- | --- |
| **Web pentesting & bug bounty** | Isolated Docker worker (`ffuf`, `httpx`, `katana`, `subfinder`, `nuclei`, `sqlmap`, `dirb`, Python), scoped field-web surveys with audited allowlist proxy, surgical scope exclusions, live coverage ledger, and deterministic CVSS v3.1 + Bayesian triage. |
| **AI agent offensive backend (MCP)** | Expose Odyssey's Docker worker, MONOLITH evidence store, AE-35 output compressor, and triage/SAL gates directly inside Claude Code, Codex, Gemini CLI, Cursor, Antigravity, and OpenCode. |
| **Source-code & CVE review** | Multi-language 0-day sink-to-source scanner, tolerant real-world version parser, NVD/OSV advisory lookup, and evidence-linked CVE applicability runs. |
| **Red / blue / purple investigations** | Persistent SQLite evidence custody (MONOLITH), independent SAL verification, contradiction/hold tracking, and reproducible offline case reviews. |

> **Local benchmark** · On the 100-question correction challenge, Odyssey raised Qwen4 exact answers from **169/200 to 185/200** while using **39% fewer tokens** (`286,768` vs `472,859`). See full methodology and caveats in [docs/TECHNICAL.md](docs/TECHNICAL.md#math-and-benchmarks).

> [!IMPORTANT]
> **v0.1.1 · early release.** Use on synthetic fixtures, owned labs, or explicitly authorized targets. See [docs/MVP.md](docs/MVP.md) and [publication readiness](docs/reviews/publication-readiness.md#publication-checklist) for boundaries and remaining external qualification.

---

## Documentation map

| Document | What is inside |
| --- | --- |
| **[docs/COMMANDS.md](docs/COMMANDS.md)** | Complete copy-paste command cookbook (workstation, MCP connect, Docker worker, web surveys, slash commands, dev checks). |
| **[docs/TECHNICAL.md](docs/TECHNICAL.md)** | Deep dive: cognitive architecture (DISCOVERY, CHANDRA, MONOLITH, AE-35, SAL, HAL), Mermaid diagrams, math engine, benchmarks, case lifecycle, and Skills/MCP reference. |
| **[docs/INSTALL.md](docs/INSTALL.md)** | Quick install options, strict offline installation (`scripts/install-odyssey.py`), signed air-gapped distribution, backup & recovery. |
| **[docs/OPERATIONS.md](docs/OPERATIONS.md)** | Operational chat, Docker worker boundaries, field surveys, and HAL workflow proposals. |
| **[docs/MODEL-SETTINGS.md](docs/MODEL-SETTINGS.md)** | Provider connections, Ollama setup, context budgets, and HAL/SAL model selection. |
| **[docs/CODEMAP.md](docs/CODEMAP.md)** · **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** | Source code map, ADRs ([docs/adr/](docs/adr/)), and contributor checks ([CONTRIBUTING.md](CONTRIBUTING.md)). |

---

## Privacy & License

Keep runtime databases, evidence, keys, session links, and exports outside the source tree. Odyssey code and documentation are licensed under [Apache-2.0](LICENSE). Retain [NOTICE](NOTICE) and third-party asset notices ([knowledge/licenses/](knowledge/licenses/), [evaluation/](evaluation/)) when redistributing. Report security issues privately via [SECURITY.md](SECURITY.md).
