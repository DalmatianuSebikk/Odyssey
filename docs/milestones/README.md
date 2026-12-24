# Milestone status

**Release baseline: Odyssey v0.1.0 MVP · 23 December 2026.** The internal milestone identifiers predate public product versioning. This index records what the tagged release contains, which milestone acceptance criteria remain open and which work is still proposed.

[MVP workflows](../MVP.md) · [Development status](../STATUS.md) · [Release verification](../BENCHMARKS.md#public-v010-release-verification) · [Future roadmap](../ROADMAP.md#after-v01)

- **Implemented** means the documented capability is present in v0.1.0 with verification for its stated scope. Research milestones record the completed study or review.
- **Partially completed** means some implementation or evaluation exists and the broader milestone still has open acceptance criteria.
- **Planned / deferred** means the broader deliverable remains proposed or dependent on an acceptance gate. Existing foundations are identified where applicable.

The release is a source MVP. Independent field effectiveness, production qualification and platform support are separate acceptance work.

## Implemented milestones

| Milestone | Delivered in v0.1.0 | Implementation and evidence |
| --- | --- | --- |
| M0–M2.5 | Synthetic CVE journey, core authorization, storage and context contracts, opt-in model adapters, domain generalization, selective SAL and local workstation | [M0 acceptance](../missions/m0-cve.md), [M2.5–M3.1A](M2.5-M3.1A.md) |
| M3.1A–M3.1F | Reasoning contracts, reference integrity, deterministic mathematical primitives and heuristics, Cognition views, dependency records and three domain producers | [Integrity and primitives](M3.1A.1-M3.1B.md), [heuristics](M3.1C.md), [Cognition](M3.1D.md), [dependencies](M3.1E.md), [domain knowledge](M3.1F.md) |
| M3.2A–M3.2B | Probability/statistics laboratory, persistent hypotheses, assessment revisions, prediction targets, immutable forecasts and corrected outcomes | [Mathematics](M3.2A.md), [knowledge ledger](M3.2B.md) |
| M3.2B-2–4 | Extension catalog, reviewed skills, informational MCP, independent HAL/SAL contexts, section retrieval, calculation/review controls and offline evaluation foundations | [Catalog](M3.2B-2.md), [integration](M3.2B-3.md), [retrieval](M3.2B-4.md) |
| M3.2B-5–20 | Completed development reviews, offline scorers, bounded local and GLM comparisons, retrieval and evidence-delivery audits within their recorded study scopes | [First qualification review](M3.2B-5.md), [HAL input audit](M3.2B-20.md), [benchmark history](../BENCHMARKS.md) |
| M3.2B-21–23 | Baseline consolidation, mission continuity, evidence and decision review | [Offline acceptance](M3.2B-21-23.md) |
| M3.4–M3.5 | Context utility and evidence prioritization, independent pre-draft SAL and selective post-draft criticism | [Implementation](M3.4-M3.5.md), [verification](../BENCHMARKS.md#offline-context-utility-and-independent-review) |
| M3.7 | Mission workstation, persisted intelligence and SAL review, timeline, local reports and export | [Workstation](M3.7.md) |
| M4 | Signed defensive interchange, dependency pins, rollback, revocation and reviewed redacted exports for the current supported formats | [Defensive data and reports](M4.md) |
| M5.1–M5.10 | Ten local professional records workflows, case review, remediation, timeline, signed finding lifecycle and handoff | [Cases](M5.md), [offline verification](../BENCHMARKS.md#offline-m5) |
| M5.11–M5.19 | Scoped source participation, relevance and provenance controls, inspection, context accounting and matched local diagnostic mechanics | [Interoperability](M5-interoperability.md) |
| M5.20, M5.25, M5.28, M5.29 (Stage 1) | Local case review modes, selective evidence checks, persisted case memory and verification/repair | [Stage 1](M5-stage1.md), [local measurements](../BENCHMARKS.md#stage-1-qwen4-recheck) |
| CTX-01–09 | Context accounting, task scope, relevant history, durable checkpoints, integrity, expiry, scoped indexes and opt-in/incremental reuse | [Context management](CTX.md), [verification](../BENCHMARKS.md#context-window-verification) |
| MCP-01–08 | Reviewed resource discovery, configuration review, registry metadata, local release history, explicit activation and audited read-only access | [MCP guide](../MCP-INTEGRATIONS.md), [ADR 0044](../adr/0044-mcp-discovery.md) |
| MCP-09–15 | Two embedded report tools, scoped permissions, separate HAL/SAL definitions, approval inbox and structured tool exchanges | [Local report tools](MCP-09-15.md), [ADR 0045](../adr/0045-report-utilities.md) |
| LEARN-01–12 | Mission forecast entry and scoring, Brier/log loss, classification, monthly cohorts, correction and usage measures, worksheets, chronological calibration fitting/holdout and operator review with rollback | [Learning](LEARN.md), [ADR 0046](../adr/0046-learning.md), [verification](../BENCHMARKS.md#mission-learning) |
| MAINT-01–12 | Local diagnostics, maintenance controls and reviewed Caveman previews with approval, audit, retention and searchable navigation | [Local diagnostics](#local-diagnostics) |
| Workstation priorities 01–08 | Finding detail, focused chat, persistent drafts, affected work, inbox, context inspection, resource controls and reproducible artifact history | [Workstation review](../reviews/workstation-priorities.md) |
| ENG-01–07 | Durable assessments, isolated Python, owned HTTP broker, reviewed terminal and MCP analysis, operational cognition, authenticated owned read-only profiles and linked retests | [ENG-01](ENG-01.md), [ENG-02](ENG-02.md), [ENG-03](ENG-03.md), [ENG-04](ENG-04.md), [ENG-05](ENG-05.md), [ENG-06](ENG-06.md), [ENG-07](ENG-07.md) |
| ENG-08–14 | Reviewed offline admission and custody, local HAL/SAL interpretation, reviewed numeric tools and controlled loopback acquisition. Three owned-laboratory journeys qualified on source and installed launchers | [ENG-08](ENG-08.md), [ENG-09](ENG-09.md), [ENG-10–14](ENG-10-14.md) |
| ENG-15 | Authorized field survey of declared origins at a chosen depth, started by naming the origin (v0.2.0): deterministic observations, egress pinning, an installed local or the configured model. Verified in controlled loopback tests; isolated Python analysis of committed observations when a reviewed worker is pinned (the installed 7B model saved and ran a program on loopback with the step menu, [ADR 0082](../adr/0082-field-step-menu.md)) | [Field-web](ENG-15-field-web.md) |

### Additional v0.1.0 release capabilities

| Capability | Delivered scope | Evidence |
| --- | --- | --- |
| P0–P2 reviewed methods | Operational, specialist and extended knowledge methods, deterministic typed investigations and exact CVE applicability | [MVP guide](../MVP.md), [P2 verification](../BENCHMARKS.md#p2-methods-direct-investigations-and-cve-applicability) |
| Operational chat | Qualified isolated Python, synchronous bounded multi-tool exploration, script/function entrypoints, native serial batch dispatch, exact CVE-ID lookup via NVD/OSV and cached records, supplied detection verification and scoped grants | [Operational guide](../OPERATIONS.md), [benchmark](../BENCHMARKS.md#operational-chat-advisory-cache-and-detection-verification) |
| HAL workflow proposals | Read-only harness awareness, approved mission creation/switching, reviewed skill and configured tool selection, workflow kickoff | [Operator workflow](../OPERATIONS.md#hal-proposed-mission-workflows), [verification](../BENCHMARKS.md#operator-approved-hal-workflow-proposals) |
| Chat artifact previews | Documents, code previews, safe static HTML, charts, relationships, timelines, revisions and explicit local saving | [ADR 0071](../adr/0071-chat-artifact-previews.md) |
| Team and local distribution foundations | Signed offline team review, role-scoped requests, local installer, distribution verification and populated recovery rehearsal | [Team guide](../TEAM.md), [installation guide](../INSTALL.md), [publication review](../reviews/publication-readiness.md) |

### Local diagnostics

[Operator guide](../MCP-INTEGRATIONS.md#local-diagnostics) · [Architecture](../adr/0050-local-diagnostics.md) · [Offline results](../BENCHMARKS.md#local-maintenance)

| Stage | Delivered capability |
| --- | --- |
| MAINT-01 | Health, provider configuration, context, cognition, usage, conversation integrity, storage and Caveman inspections |
| MAINT-02 | Refresh derived summaries, clean expired records and delete scoped diagnostic history |
| MAINT-03 and 04 | Selective HAL inspection suggestions and optional independent SAL review with suggestions |
| MAINT-05 and 06 | Scope and impact preview, approval, rejection, elapsed time, verification phase and cancellation of interruptible inspection work |
| MAINT-07 and 08 | Approved automatic Caveman preview, integrity status, original, reviewed and difference views |
| MAINT-09 and 10 | Restricted one-turn sharing and AE-35 accounting with overlapping fields kept separate |
| MAINT-11 and 12 | MONOLITH metadata history, retention, searchable settings and workstation navigation |

## Partially completed milestones

| Milestone | Already delivered | Remaining acceptance or implementation |
| --- | --- | --- |
| M3.2C · Calibration | LEARN-01–12 score prospective forecasts and fit/review a chronological holdout comparison; probability and statistical operations are available in the lab. | Independent labels, broader model/cohort uncertainty and generalizable empirical calibration. |
| M3.2D · Learning ledger and evaluation plane | M3.2B knowledge ledger, LEARN review history, retrospective scores and the separate scientific evaluation framework. | Broader independently qualified learning/evaluation process and human promotion criteria. Live policy adaptation and model training are separate future research. |
| M3.3 · Formal consistency | Reference integrity, dependency and provenance graphs, checked expressions and lifecycle checks. | Full graph reasoning engine, formal properties, lifecycle automata and defensible Bayesian networks. |
| M3.6 · Scientific evaluation | Offline A–E foundation, six science arms, seven integration arms, replay and bounded model studies. | Independent adjudication, held-out external cases and matched operator/productivity and quality assessment. |
| CTX-10–12 | Local concurrent-turn/cancellation and permission tests, item receipts, checkpoint deltas, cache inspection and synthetic long-horizon trials. | Shared provider cache isolation, broader inspection and independently adjudicated unseen long-horizon evaluation. [Acceptance](CTX.md#further-qualification) |
| M5.20–34 | Stage 1 and later reviewed resources, bounded tool execution, public advisory lookups, mission memory, correction checks, budgets, local review and replay. | Broader real connectors, coordinated specialist and collaborative modes and independent `connected-v1` evaluation. [Remaining criteria](M5-connected-investigations.md) |
| MCP-16–20 | Additional qualified local assessment and operational utilities, relevance filtering and recorded usage/permissions. | Larger-catalog cost and reliability qualification, upstream semantic permission changes, notification preferences and native platform packaging/isolation. [Follow-up](MCP-09-15.md#subsequent-mcp-work) |
| WORK-01–12 / Workstation priority 09 | Mission switching and scope, checkpoint recovery, tool inbox, artifacts and revisions, reviewed source access and signed offline handoff; local trial workflow. | Independent completion checks for each WORK item, consolidated activity, richer workflows, identity and sharing, platform upgrades and human usability/fatigue evaluation. [Criteria](MCP-09-15.md#work-01-through-work-12-review) |
| M6 · Collaboration | Signed offline team workflow, author/reviewer/recipient/curator/auditor roles and reviewed local handoff. | Broader authenticated collaborative workflows, access isolation and independently qualified shared deployment. |
| M7 · Production qualification | Public source and Apache-2.0 licensing, local installer, release scripts and recovery rehearsal. | Independent security review, supported-host CI, signed distribution qualification, recovery across intended hosts, operational support and shared deployment safeguards. |

### Remaining qualification for implemented capabilities

- Learning has deterministic offline tests and browser checks. Its displayed calibration comparison leaves original forecasts and model weights unchanged. Independent labels and fresh held-out evaluation remain open. See [Learning verification](../BENCHMARKS.md#mission-learning).
- ENG-01–15 has controlled laboratory and loopback verification. The selectively authorized external data experiment and independently adjudicated supervised field pilot remain open.
- Operational chat and workflow planning have bounded local/GLM verification. Broader provider compatibility, plan accuracy, actual rule engines, tool manifests and independent workload evaluation remain open.
- Context reuse, source utility, model calibration, SAL contribution, diagnostic suggestions and operator usability require independent evaluation. Native Windows/Linux and shared cache behavior remain unqualified where specified in their implementation records.

## Planned or deferred milestones

| Milestone | Future deliverable |
| --- | --- |
| M8 | Independently assess adoption, support effort, professional/team/enterprise offerings and willingness to continue before pricing or marketplace expansion. |
| [Decision Map](Decision-Map.md) | Full decision replay/graph product, subject to the independent cognition-gain gate. An offline prototype exists. |
| [Remaining product capability tracks](../ROADMAP.md#after-v01) | Suspicious-message ingestion, repository-wide assurance, separately qualified active/authenticated external web assessments, and expanded red/purple and specialist execution. |

Historical scope, original acceptance criteria and prior experiments remain in the [milestone plans](../ROADMAP-HISTORY.md) and [earlier v0.3 planning reference](../ROADMAP-V0.3.md). Current proposed release targets are in the [roadmap](../ROADMAP.md#after-v01).
