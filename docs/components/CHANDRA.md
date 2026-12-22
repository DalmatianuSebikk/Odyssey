# CHANDRA — deterministic operational supervisor

**Status:** M0 implemented in `src/chandra/` (`ChandraSupervisor`; see [ADR 0005](../adr/0005-m0-harness-core-components-and-evidence-linking.md)). M3.1A added `validateReasoningObservation` and M3.1A.1 added `validateReasoningRecordSet` (see [REASONING](../contracts/REASONING.md) and [ADR 0010](../adr/0010-m31a1-reference-integrity-persistence-and-m31b-math-primitives.md)). OS/sandbox/network controls and live capability approvals remain deferred past M0. M3.1C: `validateReasoningRecordSet` derives evidence index entries from admitted `scopedEvidence` (since M3.1D the admitted evidence is authoritative and a contradicting caller entry is rejected as `evidence-attribution-conflict`, [ADR 0012](../adr/0012-m31d-trusted-identity-cognition-read-model.md)) and is the validation step of the heuristic runtime's `commitHeuristicEvaluation` ([ADR 0011](../adr/0011-m31c-heuristic-evaluation-runtime.md)). M3.2B added `validateKnowledgeRecordSet` (audit action `knowledge.validate-record-set`) for the operator knowledge ledger: structural validation, reference and correction-chain integrity inside the mission boundary, evidence scope, hash and locator resolution, and three availability refusals that keep the milestone honest — `knowledge-attribution-not-operator`, `calibrated-prediction-not-available` and `independent-verification-unavailable`; a rejected batch stores no record and keeps its denied audit. Both record-set validations accept an explicit `permittedHistoricalRunIds` for knowledge sessions while mission runs keep the ancestor lineage ([ADR 0016](../adr/0016-m32b-persistent-hypotheses-predictions-and-outcomes.md)). M3.2B-3 added `knowledge.sync-remote` with the separate `EngagementPolicy.knowledgeSyncEgress` policy (`createKnowledgeSyncPolicy`): each remote request is authorized and its decision persisted for an existing mission before it is sent, synchronization fails closed when a decision cannot be persisted, and `network.fetch` and `package.install` stay forbidden ([ADR 0018](../adr/0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md)).

## Purpose

Sole authoritative policy and enforcement owner, effective even when HAL/SAL misinterpret artifacts or make unsafe requests.

## Authoritative responsibilities

Own mission authorization, scope/capability/access/execution decisions, isolation requirements, hard resource limits, run lifecycle, retry limits, cancellation/suspension and recovery authorization. Enforce finding transitions and required domain verification/approval conditions. Produce operational audit decisions.

Mediate privileged operations **before** execution. Separate policy decisions from enforcing mechanisms: actual storage/path/adapter boundaries and later OS/sandbox/network controls must implement those decisions. Post-hoc observation and model instructions are insufficient.

## Explicit non-responsibilities

Not an LLM reasoner, storage engine, context selector, capability registry or author of domain evidence semantics. Model requests, registration, confidence, agreement and persisted claims cannot grant permissions or satisfy proof requirements.

## Dependencies and interactions

Consume explicit engagement policy, DISCOVERY declarations/verification rules, AE-35 usage and requested actions. Gate application flow operations and transitions; ask deterministic validators for structural/domain-support results. MONOLITH commits authorized state with audit history atomically. No HAL/SAL approval is required to deny an unsafe action.

## Required interfaces

Logical only: scoped action/resource request → allow/deny with reason and applicable limits; current state plus event/evidence/approval → permitted transition or rejection; retry proposal/history → bounded authorization; cancellation/suspension request → deterministic outcome. Shared structural validation occurs at this boundary, distinct from domain-owned support checks and storage-integrity checks.

## Relevant cross-component contracts

[Ownership](../contracts/OWNERSHIP.md), [security](../contracts/SECURITY.md), [engagement](../contracts/ENGAGEMENT.md), [run lifecycle](../contracts/RUN-LIFECYCLE.md), [evidence](../contracts/EVIDENCE.md), [context economy](../contracts/CONTEXT-ECONOMY.md) and [reasoning](../contracts/REASONING.md).

## M0 implementation requirements

Allowlisted synthetic fixture reads, canonical-path and mission-scope validation at actual reads, deny unknown capabilities, no product network/subprocess/shell. Independently validate untrusted mock outputs and required evidence support before accepted results. Enforce run/result transitions, cancellation, budget exhaustion and resumable checkpoints. Authorization denial is not a recoverable execution error and never triggers bypass retries. Test rejected paths, invalid references, isolation and persistence failures.

## Deferred capabilities

Live capability execution, impact/schedule controls, sandbox/network mechanisms, richer automation approvals and adaptive recovery authorization require future authorized laboratory work. Later HAL proposes alternative recovery; SAL may question methodology. Neither changes the governing policy.
