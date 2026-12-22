# ADR 0009: M2.5 recoverable local Git baseline and M3.1A foundational reasoning contracts

- **Status:** Accepted (implemented and verified offline)
- **Date:** 2026-12-14
- **Related:** [ADR 0004](0004-m0-cve-contracts-and-version-semantics.md), [ADR 0005](0005-m0-harness-core-components-and-evidence-linking.md), [ADR 0007](0007-m2-domain-generalization-and-operator-read-models.md), [ADR 0008](0008-m2-local-web-interface-and-streaming.md), [REASONING](../contracts/REASONING.md), [M2.5–M3.1A Milestone Spec](../milestones/M2.5-M3.1A.md), [ROADMAP](../ROADMAP.md)

## Context

Prior to M2.5, ODYSSEY completed M0, M1 core and M2 without local version control (noted as a blocker in `docs/STATUS.md`), leaving no recoverable snapshot before beginning M3 mathematical and symbolic reasoning work.

M3 introduces shared, domain-independent reasoning contracts that must support four-valued proposition evidence, provenance and statistical dependency metadata, strict observation attribution, honest uncertainty representations, graceful degradation, four first-class cybersecurity mission families (Red Teaming, Penetration Testing, Blue Teaming, Purple Teaming), and long-term compatibility with an offline parallel learning plane and dedicated Cognition workspace — while preserving the six-component architecture, zero third-party dependencies, offline-first operation and full M0–M2 compatibility.

## Decisions

1. **Local-only Git baseline with explicit secret/runtime ignore rules (M2.5).**
   - Add `.gitignore` excluding `.odyssey/`, SQLite runtime files, `.env*`, key/certificate files and OS/editor noise.
   - Initialize local Git on `main` without configuring any remote repository, and commit the untouched M0–M2 tree as a recoverable baseline (`121804b`) before any M3.1A changes.
2. **Place foundational reasoning contracts in `src/contracts/` below all six components.**
   - Add `src/contracts/reasoning.ts` (typed records, `MISSION_FAMILIES`, four-valued `EvidenceState` helpers, `UncertaintyRepresentation` constructors, deterministic serialization and `deriveStableId`-based ID helpers) and `src/contracts/reasoning-validation.ts` (pure deterministic validators), re-exported through `src/contracts/index.ts`.
   - Reuse existing `EvidenceId`, `Sha256Digest`, `EvidenceLocator`, `EvidenceCitation`, `CertaintyClassification`, `EvidenceBasis`, `ValidationIssue`, `canonicalJson` and `deriveStableId` rather than duplicating primitives.
   - Use explicit `kind` discriminants on every reasoning record so evidence, observations, normalized features, heuristic evaluations, hypotheses and assessment revisions cannot be silently substituted for one another.
3. **Model proposition-level evidence with two independent Booleans decoupled from computation status.**
   - `EvidenceState` pairs `(hasSupport, hasContradiction)` with its canonical `EvidenceStateLabel` (`unknown`, `supported`, `contradicted`, `conflict`).
   - Missing/unobserved evidence is represented by `EvidenceGap` with `unknown` state, never `contradicted`.
   - `ComputationStatus` is strictly separated from `EvidenceState`: any non-`"computed"` heuristic evaluation or reasoning result envelope MUST set `evidenceState: null`. Only `policy-violation` and `integrity-violation` are mandatory blockers (`isMandatoryBlockingStatus`).
4. **Enforce three-source observation attribution and CHANDRA boundary anti-spoofing.**
   - `ObservationAttribution` distinguishes `deterministic`, `operator` (explicitly preserving `unverified-operator-input` vs `independently-verified`) and `model-generated` (`model` vs `mock-model`).
   - Add `ChandraSupervisor.validateReasoningObservation` in `src/chandra/supervisor.ts` to deterministically enforce mission/run scoping, evidence membership, content-hash equality, locator resolution (`json-pointer` / `line-range`), runtime model anti-spoofing (preventing models from claiming `deterministic` or `operator` attribution or spoofing adapter/model identity) and audit logging.
5. **Forbid invented probability defaults via discriminated `UncertaintyRepresentation`.**
   - `qualitative` and `unavailable` modes enforce `probabilityAvailable: false, probability: null`.
   - `experimental` requires explicit `calibrated: false`, finite `[0, 1]` probability, `modelVersion`, non-empty `parameterProvenance` and non-empty `limitations`.
   - `empirically-evaluated` requires `calibrated: true`, non-retired `modelVersion`, `StatisticalCohortScope` (mission family + domain + cohort), `calibrationReportId` and `parameterProvenance`.
   - Compatibility types `PredictionRecord`, `VerifiedOutcomeRecord` (excluding model agreement as a verification source and separating `unresolved` from `verified-negative`) and `CalibrationReportSummary` are included as static contracts only.
6. **Defer unused MONOLITH SQLite tables and preserve M2 web read-model names.**
   - Do not add empty SQLite tables in `src/monolith/store.ts` before M3.1B introduces runtime producers of reasoning records; keep all M3.1A records mission/run-scoped and canonically JSON-serializable for additive `payload_json` persistence in M3.1B.
   - Keep `src/web/inspect.ts`'s existing `observations` field (`objectType: "evidence-observation"`) unchanged for M2 UI compatibility and document the naming boundary for M3.1B+/Cognition.
7. **Consolidate M2.5, M3.1A and the three architectural addenda into persistent specs.**
   - Reconcile the Cognition workspace view lists from Addenda 1 and 3 into the six-view superset (`Overview`, `Heuristics`, `Hypotheses`, `Mathematical and symbolic reasoning`, `SAL independent review`, `Learning and statistical evaluation`) in `docs/milestones/M2.5-M3.1A.md`.

## Consequences

- M2 is preserved as a clean local Git commit (`121804b`) with zero leaked runtime DBs or secrets.
- All M0–M2 contracts, domains, persistence, CLI commands and local web workstation behavior remain unchanged and backward-compatible.
- M3.1B+ engines (deterministic math primitives, heuristic libraries, DAG validation, persistence and later calibration/Cognition) have a typed, tested, domain-independent foundation without speculative plugin frameworks or premature runtime scaffolding.
