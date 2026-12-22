# MONOLITH — persistent mission knowledge and evidence

**Status:** M0 implemented in `src/monolith/` (`MonolithStore` on `bun:sqlite`; see [ADR 0005](../adr/0005-m0-harness-core-components-and-evidence-linking.md)). M3.1A.1 added mission-partitioned reasoning-record persistence (`reasoning_records`, `reasoning_run_links`; see [REASONING](../contracts/REASONING.md) and [ADR 0010](../adr/0010-m31a1-reference-integrity-persistence-and-m31b-math-primitives.md)). Cross-session memory retrieval and the learning ledger remain deferred. M3.1C corrected `node_kind` to store the record kind (mapped to the node kind on read) and added a feature-persistence regression test. M3.2B added the additive, mission-partitioned knowledge ledger (`knowledge_records`: hypothesis relationships, prediction targets, immutable prediction records and verified outcomes) with `recordKnowledgeBatch` — one transaction for the reasoning and ledger records of a CHANDRA-authorized knowledge session, explicit permitted historical runs re-verified inside the transaction, fault point `record-knowledge` — and the reads `listKnowledgeRecords`, `getKnowledgeRecord` and `getKnowledgeLedgerIndex` ([ADR 0016](../adr/0016-m32b-persistent-hypotheses-predictions-and-outcomes.md)). M3.2B-2 added the `extensions`/`extension_events` tables; M3.2B-3 added the append-only `extension_reviews` table (operator review decisions bound to a manifest hash) and separate HAL and SAL context snapshots carrying `consumer` and `budget` ([ADR 0018](../adr/0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md)). Training, calibration, scoring jobs and the learning ledger itself remain deferred.

## Purpose

Authoritative persistent data integrity and evidence provenance, independent of temporary conversations. Storage is not an assertion of truth.

## Authoritative responsibilities

Persist mission objectives, assets/domain entities and relationships; observations, original artifacts, hypotheses, research questions, findings/classifications, annotations, revisions and validation records. Retain run results, failure/recovery history, context provenance and relevant operational experience.

Significant claims retain source references, environmental conditions, basis, verification status and revision information. Separate observed, inferred and unknown. Attribute operator edits and model suggestions; preserve history rather than silently overwrite. Permit authorized conversations to share mission knowledge without full transcript retrieval.

Own stable identity, immutable/versioned evidence, integrity hashes, scoped queries and atomic persistent changes. Cross-mission data must never leak through records, searches, citations or resumption.

## Explicit non-responsibilities

No reasoning, domain-truth judgment, permission grants or independent finding/run status policy. Persist only transitions authorized by CHANDRA. Data-integrity constraints do not replace evidence interpretation or authorization.

## Dependencies and interactions

The application flow supplies scoped requests and authorized transitions; MONOLITH returns mission views to AE-35/operator access paths. CHANDRA owns decisions, while MONOLITH owns transaction/data constraints. Storage must not import HAL/SAL or the upper workflow. DISCOVERY revisions and domain relationships are stored as referenced data.

## Required interfaces

Logical only: scoped ingest → stable evidence ID/hash/locator metadata; scoped retrieval → inspectable original/derived records; atomic run/result/checkpoint write; attributable revision/annotation write; authorized mission resume view. Every interface rejects mismatched scope and stale/inconsistent transitions without partial visible success.

## Relevant cross-component contracts

[Evidence](../contracts/EVIDENCE.md), [run lifecycle](../contracts/RUN-LIFECYCLE.md), [security](../contracts/SECURITY.md), [ownership](../contracts/OWNERSHIP.md), [mission persistence](../missions/CONTRACT.md) and [reasoning](../contracts/REASONING.md).

## M0 implementation requirements

Small local schema and artifact storage with stable IDs, hashes, source provenance and mission partitioning. Persist pinned declaration/settings, selected/omitted evidence, mock identity, usage estimates, draft outcome and failures/checkpoints. Ensure committed records never point to unavailable half-written evidence; failed persistence cannot leave a completed result. Resume from committed state, verify evidence identity and avoid duplicate ingestion/results.

## Deferred capabilities

Richer assets/relationships, editable investigation workspaces, multi-conversation retrieval, operational experience/strategy history and broader knowledge retrieval. No dedicated graph database, fine-tuning pipeline or storage service before an evidenced requirement; the minimal M0 schema need not instantiate every future entity.
