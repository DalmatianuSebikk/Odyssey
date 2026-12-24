# Changelog

Product versions identify public releases. Component, schema, domain and reviewed extension versions continue to identify their own interfaces and evidence pins.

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
