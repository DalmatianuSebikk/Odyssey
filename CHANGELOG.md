# Changelog

Product versions identify public releases. Component, schema, domain and reviewed extension versions continue to identify their own interfaces and evidence pins.

## 0.3.0 — worker network, shell commands and whole pages · 24 December 2026

The remaining rows of the [guardrail softening plan](docs/plans/2026-12-24-v0.1.1-guardrail-softening.md), each as its own commit, and a fix for a chat page that could wait forever. The decisions are recorded in [ADR 0092](docs/adr/0092-worker-network-shell-and-plan-limits.md) to [ADR 0097](docs/adr/0097-chat-turn-completes-on-its-terminal-frame.md).

### Delivered

- **Worker network, a shell and the plan's limits.** A worker job with no declared scope runs on Docker's default network, on the operator's decision that the container is the boundary; a qualification canary proves it. A job may be one shell line. Source, payload, output, time, memory, process and CPU limits follow the plan, a job may install Python packages into a tools directory, a survey's proxy admits PyPI, and a provider response may be 16 MiB ([ADR 0092](docs/adr/0092-worker-network-shell-and-plan-limits.md)).
- **Shell commands from a survey and from chat.** A survey's model has a standing `command` choice and chat has `odyssey_command`: one shell line inside the qualified worker, reserved and audited like every other action, the same line at most twice per run. The laboratory's `command.run` stays its reviewed-tool operation. A field policy no longer forbids shell, subprocess, package and exploit execution; network scanning and credential collection stay forbidden ([ADR 0093](docs/adr/0093-shell-commands-in-surveys-and-chat.md)).
- **Whole pages.** A stored page keeps up to 256 KiB of derived text and every response header except credentials. A step shows each page as a view sized to the reasoner's declared context window, a script or command reads the whole record, and a record that would exceed its reservation is fitted instead of failing after the target was contacted ([ADR 0094](docs/adr/0094-whole-page-bodies-and-declared-context.md)).
- **Free-form requests and 64 offers.** The menu lists up to 64 offers and one request choice per declared origin, through which the model names a path, a method and an optional body; scope, depth and excluded paths are enforced before anything is sent ([ADR 0095](docs/adr/0095-free-form-requests-and-64-offers.md)).
- **Advisory keyword and package search.** Chat may search NVD by keyword and OSV by package name at the same fixed endpoints. The tool's grant is the authorization, it asks per call by default and it is not offered offline ([ADR 0096](docs/adr/0096-advisory-keyword-and-package-search.md)).
- **A chat turn ends on its `done` frame.** The page no longer waits for the connection to close, and it abandons a stream that delivers nothing for thirty seconds, records what it received and reloads the stored turn ([ADR 0097](docs/adr/0097-chat-turn-completes-on-its-terminal-frame.md)).

### Checked and deferred

Each change was committed with a green suite: 2,182, 2,192, 2,200, 2,205, 2,211 and 2,217 tests passed. On the release inputs `bun check` reports no type errors across 608 files; `bun test` passed 2,217 tests across 223 files; `python3 -B scripts/verify-release.py` passed (source fingerprint ``sha256:3a8465364a4354332c8af8322b17a7a4dab9f33dab214a7dca05dd2a584bcee5``): two identical clean builds, compiled and standalone version `0.3.0`, three compiled domains, seven offline integration arms, six mission-science arms with replay, and migration with restore. It ran on the tree above `6510a28`, and the release commit changes no release input. [Measurements](docs/BENCHMARKS.md#v030-worker-network-shell-and-commands) cover the worker's network modes, command jobs and package installs on this machine's Docker.

Verification is offline or against loopback servers with scripted models: no live survey ran against a remote provider or a remote target. The freeze that motivated the chat fix was reproduced as a mechanism, not in the field: the server delivered every frame and the page completed in a headless browser on every shape tried, so the trigger in the operator's browser is unobserved. A command's stdout and stderr return to the model on every route. The proxy still cannot inspect methods or paths inside an HTTPS tunnel. A built-in provider profile declares no context window, so its steps keep the smaller views until the operator declares one. An advisory search is not issued from inside a survey's steps, and a survey runs no MCP tools beyond its own scripts and commands.

## 0.2.0 — operator-started surveys · 24 December 2026

Stages 1, 3, 4 and 5 of the [guardrail softening plan](docs/plans/2026-12-24-v0.1.1-guardrail-softening.md), each as its own commit. An operator starts a survey by naming the origin; the survey sends the methods its depth permits, runs Python that reaches only the declared origins with real tools, goes on for up to 1,000 steps and shows a live mission report. The decisions are recorded in [ADR 0086](docs/adr/0086-operator-start-authorizes-the-survey.md) to [ADR 0091](docs/adr/0091-longer-surveys-and-live-mission-report.md).

### Delivered

- **Every granted chat tool on every turn.** The keyword router that decided which tools a message receives is removed. Each turn offers every tool the mission grants, so the model picks from their descriptions; wording never hides one ([ADR 0074](docs/adr/0074-operational-exploration.md), amended).
- **Start by naming the origin.** `odyssey engagement start <origin>` and the workstation Start panel create the mission, approve its plan and phase, and run. There is no proposal card, operator identity, authorization text or confirm flag, and a survey is never proposed in chat. The origin is normalized and echoed before anything is created ([ADR 0086](docs/adr/0086-operator-start-authorizes-the-survey.md)).
- **Scripts reach only the declared origins.** A survey's Python job that needs the target runs in its own private Docker network whose only exit is an allowlist proxy from the same pinned image. Every request, tunnel and refusal is audited, and a qualification canary proves the boundary on the real worker ([ADR 0088](docs/adr/0088-worker-egress-through-an-allowlist-proxy.md)).
- **Real tools, each with a purpose.** The worker image ships curl, `requests`, `beautifulsoup4`, sqlmap, ffuf and dirb. One inventory is the source for the image build, the qualification probe and the prompt, which lists each tool with its purpose and what it is not useful for. Memory, scratch, process and time limits are raised ([ADR 0089](docs/adr/0089-worker-tools-and-inventory.md)).
- **No per-command approval.** The plan and phase approved at start cover every fetch, form submission and Python run; each is reserved and audited. `engagement start` refuses `--automation`, and chat Python is granted for the session by default ([ADR 0087](docs/adr/0087-phase-approval-covers-operator-started-work.md)).
- **Methods, forms and headers by depth.** `read-only` sends GET, HEAD and OPTIONS; `active` adds POST, PUT and PATCH; `full`, the default, every method. A step offers up to 64 choices, including the forms of acquired pages, a wordlist and JSON endpoint probes. An observed `robots.txt` is advisory. Rates are 120 requests per minute per origin and 240 overall ([ADR 0090](docs/adr/0090-depth-methods-forms-and-headers.md)).
- **Longer surveys and a live mission report.** A survey allows 1,000 actions, 1,000 steps and twelve hours, and stops after ten refused, malformed or failed steps in a row. The model rewrites a mission report after each step; it is stored as evidence and shown in the workstation. Mission chat uses the configured provider when the survey does ([ADR 0091](docs/adr/0091-longer-surveys-and-live-mission-report.md)).

### Checked and deferred

Each change was committed with a green suite: 2,146, 2,149, 2,156, 2,160, 2,162, 2,173 and 2,181 tests passed. On the release inputs `bun check` reports no type errors across 603 files; `bun test` passed 2,181 tests across 218 files; `python3 -B scripts/verify-release.py` passed (source fingerprint `sha256:a5231cf1b23e330e124443002093dded04dc104d07e6ce82ca7772a2230a682d`): two identical clean builds, compiled and standalone version `0.2.0`, three compiled domains, seven offline integration arms, six mission-science arms with replay, and migration with restore. It ran on the tree above `2ee06f9`, and the release commit changes no release input. [Measurements](docs/BENCHMARKS.md#v020-survey-egress-and-worker-tools) cover the worker and proxy on this machine's Docker.

Verification is offline or against loopback servers: no live survey was run against a remote provider or a non-loopback target, and no live model drove the tool measurements. The proxy cannot inspect methods or paths inside an HTTPS tunnel. A laboratory engagement suspended for an exact-action approval still cannot be resumed, and laboratory runs keep their limit of three failed steps. The mission report is the model's interpretation, not verification.

Not in this release, although the plan's inventory names them: response bodies up to 256 KiB shown to the model, 64 offers and free-form path proposals, the inventory's larger worker limits, tools installed inside a running worker, the `command.run`, `network.scan` and `exploit.exec` capabilities themselves, keyword and product searches on the advisory endpoints, and a 16 MiB provider response cap.

After this release, rebuild `odyssey/security-worker:local` and restart a running workstation.

## 0.1.1 — field surveys on the configured model · 24 December 2026

Stage 2 of the [guardrail softening plan](docs/plans/2026-12-24-v0.1.1-guardrail-softening.md). An authorized field survey no longer needs an installed local model: it can reason on the HAL provider the operator already configured for the CLI or the workstation ([ADR 0085](docs/adr/0085-field-surveys-on-the-configured-provider.md), amending ADR 0066).

### Delivered

- **Configured model for field surveys.** `engagement create --confirm-live --field-web …` takes an installed `--local-model <id>` or the configured HAL provider, and `--authorization <text>` is optional. Without a local model the provider follows the normal HAL selection (`--hal-profile`, `--hal-config` or the `defaultProfile` in `.odyssey/hal.json`; in the workstation, the active HAL connection). The engagement records which reasoner it uses, and the provider is resolved again each time a step is dispatched, so a missing profile refuses before anything changes.
- **Audited egress for derived observations.** In such a survey the derived, redacted observations may reach the configured provider host. CHANDRA authorizes that host for the data class `derived-target-evidence`, the ledger reserves one model request per step within the step limit, and every request is audited with its endpoint and requested model. There is no Ollama inventory audit and no model pin for the configured provider. Original responses stay in the local store and are never model input.
- **One egress decision.** The provider adapter's own loopback rule for assessment inference is removed; the CHANDRA transport gate decides provider egress for every runtime. Laboratory engagements still reason only on loopback Ollama or the laboratory mock.
- The field step menu prompt is used for the configured provider as well (verified with an OpenAI-compatible profile), and a reply in a Markdown fence is accepted. In the workstation the field-web approval card makes the local model optional; authorization and the confirmations stay required.

### Checked and deferred

`bun check` reports no type errors across 595 files; `bun test` passed 2,145 tests across 214 files. `python3 -B scripts/verify-release.py` passed on the release inputs (source fingerprint `sha256:7065f537004156be0c8950773a3286f70f43690d1b003a4efd3467336e742879`): two identical clean builds, compiled and standalone version `0.1.1`, three compiled domains, seven offline integration arms, six mission-science arms with replay, and migration with restore. It ran on the uncommitted tree above `e77112d`, and the release commit changes no release input. The new path is verified offline with a scripted provider and a scripted target; no live survey against a remote provider or a non-loopback target was run. Mission conversation in a mission that has an engagement is still withheld from the provider. One-command start, wider request scope and execution without per-command approval remain open stages of the plan.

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
