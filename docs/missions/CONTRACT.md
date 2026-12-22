# Universal mission contract

**Status:** proposed Mission Lifecycle Specification (MLS); M0 implements [m0-cve](m0-cve.md), and M1 adds persistent bounded conversations (`MONOLITH` + `AE-35` + `odyssey chat`) optionally linked to runs ([ADR 0006](../adr/0006-m1-provider-adapters-egress-and-conversations.md)). Future journeys describe intent, not available capabilities or execution authorization.

## Mission versus conversation

A mission persists objectives, authorization, evidence and investigation state. A conversation is a temporary reasoning environment, optionally associated with an authorized mission. Multiple conversations may use the same scoped knowledge without full-transcript retrieval. General technical conversation/greetings need not create a mission.

Persistent investigation objects include assets/relationships, questions, observations, hypotheses, findings, annotations and validation records where implemented. HAL suggestions must become attributable revision-aware objects rather than disappearing into chat. Human edits/additions/rejections retain distinct attribution and history.

## Universal journey

Objective/input definition → authorization → evidence ingestion → environment representation → context compilation → HAL reasoning/hypotheses → operator collaboration → controlled validation → selective independent review → persistence/reporting → suspension/resumption/reassessment.

This is non-linear: new evidence or questions may reopen earlier analysis, but never bypass authorization or verification. Optional later stages are not mandatory M0 scaffolding. Mission completion means objectives are addressed or explicitly left unresolved with limitations; one completed run does not mean an environment is secure.

## Operator collaboration

Support inspection of entities/relationships and original evidence; review HAL suggestions, edit/reject/add hypotheses, introduce questions, annotate observations, request explanations and examine validation outcomes. Resume previous investigations from persisted state, not reconstructed model memory. Missing or unsupported capabilities/questions produce explicit limitations/errors.

## Component interactions

[Ownership](../contracts/OWNERSHIP.md) is authoritative: HAL reasons, SAL selectively critiques, AE-35 compiles scoped context, DISCOVERY supplies domain requirements, CHANDRA controls permissions/transitions and MONOLITH preserves data/history. Do not copy component responsibilities into each journey.

Each journey uses the [template](TEMPLATE.md), selected [DCS](../domains/DCS.md), [engagement](../contracts/ENGAGEMENT.md), [evidence](../contracts/EVIDENCE.md) and [run lifecycle](../contracts/RUN-LIFECYCLE.md). Shared rules are referenced, not redefined.

## Completion and resumption

Retain non-secret engagement/settings/declaration revisions, source identities/hashes, context provenance/omissions, results, approvals, failures and limitations. Reauthorize and check persisted evidence/configuration before resume; changed conditions require an attributable reassessment. Keep independently valid partial results without implying success.

Detailed M0/M1 schemas, checkpoint layout and CLI commands are implemented in `src/` (see [CODEMAP](../CODEMAP.md)). Future domains and full collaborative investigation objects remain deferred to M2+.
