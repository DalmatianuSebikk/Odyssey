# ODYSSEY — architecture v0.2

The architecture document version is independent of product version `0.1.0`. See the [MVP scope](MVP.md) and [post-MVP roadmap](ROADMAP.md#after-v01) for current delivery. The [historical v0.3 planning reference](ROADMAP-V0.3.md) records the original proposed extensions. The [milestone index](milestones/README.md) identifies their current status. [ADR 0020](adr/0020-local-mission-brief.md) adds an operator-only mission projection over the existing ledger. [ADR 0021](adr/0021-mission-context-and-decisions.md) connects approved summaries and scoped history to the cognitive pipeline. The original v0.2 design and responsibilities below remain available.

## Vision and status

An independent, model-interchangeable, evidence-driven cybersecurity intelligence harness and persistent investigation workspace, not just a report generator. OpenCode is development tooling, never a required runtime. Implemented and verified workflows for the private v0.1 MVP are tracked in [STATUS.md](STATUS.md), [MVP.md](MVP.md) and [CODEMAP.md](CODEMAP.md). Earlier architecture descriptions below retain their original scope and planned capabilities.

Planned domains: web/API and authorized bug bounty research, source security review, CVE research/applicability, authorized enterprise/red-team assessment, purple-team detection validation, cloud/identity, phishing/malicious websites and isolated binary/malware research. M0 covers offline synthetic CVE applicability. Later milestones added the phishing and code-review domains, qualified laboratories and the authorized field-web profile. [Roadmap](ROADMAP.md) governs further sequencing and qualification.

## Architectural principles (M3.2B-3)

[ADR 0018](adr/0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md) records four principles:

- **Cognitive parity:** HAL and SAL have equivalent access to applicable authorized analytical capabilities. Independence comes from separate analytical responsibilities and context construction, not from withholding technical knowledge.
- **Quality-first context management:** assessment correctness, relevant information and evidence completeness take priority over minimizing token consumption; discretionary allocations never displace mandatory instructions or required evidence, and discretionary selections are recorded with omission reasons.
- **Functional connectivity:** a capability is integrated only when its consumers, runtime accessibility and actual participation are independently inspectable from persisted records — implemented, registered, connected, observed in use and empirically evaluated are distinct states.
- **Empirical effectiveness:** implementation, connectivity, model reference and measured effectiveness are distinct properties. No reasoning-accuracy claim is made without an appropriate evaluation, and context inclusion is never reported as successful reasoning.

## Components

| Component specification | Authoritative concern |
|---|---|
| [HAL](components/HAL.md) | Primary LLM reasoning, hypotheses and operator collaboration |
| [SAL](components/SAL.md) | Independent critical LLM assessment |
| [AE-35](components/AE-35.md) | Context compilation, selection and resource accounting |
| [MONOLITH](components/MONOLITH.md) | Persistent mission knowledge, evidence and data integrity |
| [CHANDRA](components/CHANDRA.md) | Deterministic authorization, enforcement and permitted transitions |
| [DISCOVERY](components/DISCOVERY.md) | Domain/capability registration and interpretation/verification requirements |

These are module responsibilities, not six services or six automatically initialized agents. [Ownership](contracts/OWNERSHIP.md) separates generation, structural validity, evidence support, storage and status authorization. [Evidence](contracts/EVIDENCE.md) defines shared records and truth limitations.

## Interactions and dependency direction

M0: operator selects fixture → CHANDRA authorizes → evidence is ingested into MONOLITH → AE-35 compiles mission evidence and selected DISCOVERY rules → HAL mock emits a draft → deterministic validation → authorized result/transition persisted → CLI displays cited conclusions. Failure paths follow [run lifecycle](contracts/RUN-LIFECYCLE.md). SAL is later selective review, not a routine validation step.

Keep a single application composition flow (initially CLI), not an additional orchestration service. It connects modules through small explicit contracts. Shared value contracts sit below components; reasoning adapters consume compiled requests and return untrusted outputs, never storage or unrestricted execution handles. DISCOVERY supplies declarations/rules without depending on HAL. AE-35 consumes authorized mission views and capability metadata, not internal model state. CHANDRA decides access/transitions; MONOLITH provides scoped persistence and atomicity, not policy. Neither storage nor adapters import the upper application workflow. Interaction arrows describe data flow, not circular imports.

## Missions, conversations and extensions

A mission persists objectives, authorization, evidence and investigation state; a conversation is a temporary reasoning context, not the mission database. General conversation need not initialize a mission. Multiple authorized conversations may share mission knowledge without loading full transcripts. See [mission contract](missions/CONTRACT.md) and its [template](missions/TEMPLATE.md).

[DCS](domains/DCS.md) describes supported artifacts/questions/rules; mission specifications describe operator journeys. DISCOVERY extends domain knowledge without hard-coded domain branches in HAL. Load only relevant declarations, not all packages. New representations require explicit contract revision when justified; compatibility across preliminary domains is not proven. Detailed declarations retain the earlier web comparison, CVE version/backport and phishing capture/modality design challenges.

## Integration acceptance principle

Every new cognitive subsystem — math library, heuristic, producer, ledger, knowledge source or
integration — must document, before it is called integrated: its **responsibility**, its
**consumers**, how it is **registered**, its **authorized access**, what it **persists**, its **context
entry** (how, if at all, its output reaches HAL or SAL), how its **participation is observed** at
runtime, how the operator **inspects** that, its **limitations**, and its **evaluation status**.
Implemented, registered, connected, observed in use and empirically evaluated are distinct states;
integration is never inferred from imports, registry presence, UI or tests, and an intentional
disconnection is documented with its reason. Inclusion in a context is recorded as inclusion, never
as proof that a model used it. The Cognition **Connectivity** workspace shows these states per mission
and run ([M3.2B-2](milestones/M3.2B-2.md), [ADR 0017](adr/0017-m32b2-extension-catalogue-knowledge-connectivity-and-informational-mcp.md)).

## Extensions and external knowledge

Skills, knowledge packs, plugins and informational MCP servers share one versioned catalogue with
manifests, lock entries, integrity and compatibility verification and audited lifecycle events
(`src/extensions/`). Types stay semantically distinct: a Markdown skill is reference material, not
code; an MCP connection is not authorization; a manifest is not a capability list. No third-party
code is executed, no server process is launched, activation grants nothing by itself, and CHANDRA
remains the only authority over capability and egress. Reviewed external content is vendored
unmodified with attribution and reaches a model only as untrusted reference data inside
digest-tagged delimiters, never as evidence, instruction or policy. Installation is offline,
idempotent and never overwrites operator configuration.

Since M3.2B-3, HAL and SAL both receive reviewed references, each under an independently configured context profile; large references are indexed by Markdown section and selected by documented deterministic ranking points (never probabilities). Operator-supplied and remotely synchronized packages require an explicit, attributable operator review bound to the exact manifest hash: a package cannot approve itself, and a changed manifest ends the approval. Version-pinned remote synchronization of informational content is an explicit, per-mission authorized operation under a dedicated egress policy — staged download, exact inventory and hash verification, compatibility checks, review before activation and rollback on failure; nothing downloaded is executed or activated automatically. Cybermes remains excluded because it offers no bounded informational interface separate from its operational tooling. Informational MCP lifecycle states (configured, authorized, connected, invoked, response received, context included, referenced, failed) are derived from persisted records, never from server annotations ([M3.2B-3](milestones/M3.2B-3.md)).

## Evaluation

Evaluation is separate from mission execution ([EVALUATION](contracts/EVALUATION.md)): an offline labeled dataset whose labels are read only by the scorer and never enter a prompt; comparison conditions A–E (underlying model, with reviewed knowledge, Odyssey HAL, Odyssey with deterministic results, Odyssey with SAL review) run through the same adapters and CHANDRA-gated transports with recorded requests; metric conventions with explicit null values for undefined denominators; a separate evaluation store; mock-backed and offline by default, with paid provider calls only after explicit confirmation. Results are experimental comparison records: public benchmark data may be in a model's training data, context inclusion is not successful reasoning, and no evaluation trains, calibrates or promotes anything ([BENCHMARKS](BENCHMARKS.md)).

## Product and stack decisions retained

Proposed, locally unverified: TypeScript, Bun, built-in SQLite driver and local artifact files; CLI first, one process, no service dependencies or graph database. Verify available tooling before the M0 plan. Models remain behind interchangeable adapters; the first real provider is opt-in M1.

The approved product is a local-only, single-user web application around an independent core, not a plugin. M0 CLI precedes M3 UI; no framework is selected. No hosting, remote/LAN access or multi-user infrastructure. Future servers bind only to loopback and enforce browser trust boundaries in [security](contracts/SECURITY.md). [UI principles and application settings](UI-PRINCIPLES.md) preserve the HAL 9000 direction and first-class settings. [ADR 0002](adr/0002-local-web-application-and-settings.md) remains accepted.

## Detailed requirements and rationale

- [Engagement](contracts/ENGAGEMENT.md): explicit objectives, scope, permitted operations and approvals.
- [Runtime context economy](contracts/CONTEXT-ECONOMY.md): quality-first resource management.
- [Benchmarks](BENCHMARKS.md): quality and resource methodology; no measured superiority or savings.
- [ADR 0003](adr/0003-v02-ownership-and-investigation-state.md): v0.2 ownership and persistent investigation consequences.
