# Changelog

Product versions identify public releases. Component, schema, domain and reviewed extension versions continue to identify their own interfaces and evidence pins.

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
