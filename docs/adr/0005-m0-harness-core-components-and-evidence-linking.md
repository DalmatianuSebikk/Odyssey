# ADR 0005 — M0 domain-independent harness core, evidence-run linking and CLI

- Status: implemented and verified for M0 completion
- Date: 2026-12-12
- Context: complete offline M0 harness across `MONOLITH`, `CHANDRA`, `AE-35`, `HAL`, static `DISCOVERY` registry, application composition (`src/harness/`) and runnable CLI (`src/cli/`) without third-party dependencies

## Context

[ADR 0004](0004-m0-cve-contracts-and-version-semantics.md) established the shared contract layer and the static `cve-research-applicability` domain capability. Completing M0 required implementing the remaining domain-independent runtime components (`MONOLITH`, `CHANDRA`, `AE-35`, `HAL` mock and CLI) so future domains can reuse the core without rewriting persistence, authorization, context compilation, model runtime or command dispatch, while satisfying all 17 acceptance cases in [m0-cve](../missions/m0-cve.md).

## Decision

- **Strict domain-independence of core components:** `src/monolith/`, `src/chandra/`, `src/ae35/`, `src/hal/`, `src/harness/` and `src/cli/` contain zero CVE-specific logic or imports. Domain behavior is registered exclusively behind the static `DomainCapability` contract (`src/discovery/types.ts`) via `StaticDomainRegistry` (`src/discovery/index.ts`), where `CVE_APPLICABILITY_CAPABILITY` is the initial registered M0 domain. CLI `--fixture-dir` filename-to-kind mapping derives from the registered domain's `supportedArtifactKinds`.
- **MONOLITH (`src/monolith/` on `bun:sqlite`):** enforces mission-partitioned tables with `PRAGMA foreign_keys = ON`, WAL mode on file-backed stores, separate `accepted`/`rejected` assessment results, compare-and-swap CHANDRA-authorized transitions, atomic checkpoint + audit + result commits and deterministic fault hooks (`PersistenceFaultPoint`) for rollback testing.
- **Many-to-many evidence-to-run linking (`evidence_run_links`):** `evidence_records` retains `PRIMARY KEY (mission_id, evidence_id)` for mission-level content-addressed deduplication and stores `run_id` as the run that first ingested the record, while `evidence_run_links (mission_id, run_id, evidence_id)` associates each run with the exact evidence records it ingested or reused. `listEvidence(missionId, runId)`, accepted-result citation verification and checkpoint evidence verification all join through `evidence_run_links`. This prevents duplicate evidence rows while ensuring multi-run repeatability, cross-run isolation within a mission and reliable on-disk SHA-256 re-verification during fresh-process resume.
- **CHANDRA (`src/chandra/`):** enforces default-deny capabilities, forbidden-capability precedence, canonical/lexical/segment-by-segment symlink and traversal checks before opening files read-only (`openSync(..., "r")`), distinct `unauthorized` vs `inaccessible` vs `limit-exceeded` errors, Stage 2 envelope validation and Stage 5 claim acceptance, cancellation precedence at boundaries, soft vs hard/capacity budget evaluation and hash-verified resume reauthorization.
- **AE-35 (`src/ae35/`):** implements deterministic context compilation ordered by DCS `contextPriorityOrder` + `(contentHash, evidenceId)`, explicit instruction vs untrusted-evidence separation, labeled local estimation (`utf8-bytes-div4-ceil-v1`), soft-budget optional-background trimming without dropping required evidence groups, explicit `ContextOmission` recording and unknown-preserving provider token aggregation (`null`, never coerced to `0`).
- **HAL (`src/hal/`):** exposes a model-independent `HalModelAdapter` interface supporting both `conversation` and `domain-reasoning` modes plus untrusted `HalCapabilityProposal` and `HalExpansionRequest` outputs. `HalRuntime` enforces adapter identity honesty (`providerKind === "mock"` requires `syntheticMock: true`) and trust-class checks. `MockHalAdapter` dispatches domain-registered mock synthesizers strictly on AE-35's bounded compiled evidence and leaves provider token counts `null`.
- **Application harness and CLI (`src/harness/`, `src/cli/`):** `OdysseyHarness` coordinates the 5-stage claim pipeline, cancellation, atomic rollback reporting and fresh-process resume/reassessment. The CLI exposes `domains`, `run`, `resume`, `inspect`, `cancel`, `missions` and `converse` with human-readable and `--json` output and explicit exit codes (`0` completed/accepted, `2` suspended/resumable, `1` failed/cancelled/rejected/error).

## Consequences and unresolved issues

- All 17 M0 acceptance cases, retained security/representation/repeatability boundaries, fresh-process SQLite persistence/resume and a synthetic non-CVE test domain (`synthetic-tls-check`) are verified offline with zero network calls or external dependencies.
- Mock-adapter tests validate harness plumbing and invariants only; they do not demonstrate real LLM reasoning accuracy or token efficiency.
- Real model provider adapters, provider-reported token telemetry, SAL independent review, dynamic capability sandboxing and local web UI remain deferred to M1–M3 per [ROADMAP](../ROADMAP.md).
- Workspace still has no Git repository baseline (`git` initialized outside this scope).
