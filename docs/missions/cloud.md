# Cloud and identity assessment journey

**Status:** future, unimplemented; no cloud API or identity execution during M0. Uses [MLS](CONTRACT.md), [engagement](../contracts/ENGAGEMENT.md) and shared [evidence](../contracts/EVIDENCE.md).

## Objective and inputs

Assess explicit configuration/identity questions for authorized cloud environments. Inputs are scoped sanitized configuration snapshots, policy documents, entity/relationship descriptions, intended access constraints and attributable audit evidence. Do not collect credentials or infer authorization from a supplied account name.

## Interaction and persistent evidence

Operator identifies permitted tenants/accounts/resources, explains intended access and reviews inferred relationships, hypotheses and approval needs. Preserve source/revision, relevant policy conditions, resource/identity links, timestamps where known, annotations and verification results; unknown provenance stays unknown.

HAL reasons over supplied conditions; AE-35 selects related policy/context groups; DISCOVERY must define supported provider semantics and verification requirements. CHANDRA gates supported operations, MONOLITH stores scoped evidence and SAL may independently assess significant findings.

## Outputs and verification

Cited configuration observations, conditional access/exposure concerns, hypotheses and coverage gaps. A policy statement alone may not establish effective access; preserve missing contextual conditions and contrary controls. Separate certainty, environmental severity and demonstrated exploitability. Do not treat stale snapshots as current runtime proof.

## Failure, completion and resume

Unsupported provider semantics, incomplete relationships, stale revisions or absent approvals yield explicit limitations/denials. Complete when selected questions have evidence-qualified answers or documented unresolved requirements. Resume with revalidated scope and configuration/evidence identity; changes require attributable reassessment.

Proposed evaluation includes permissive/restricted/condition-dependent synthetic policies and missing-context cases; no fixtures ran. Provider API adapters, credentials, live validation and broader identity analysis remain future tasks needing explicit authorization, isolation and evaluation; this document specifies no operational attack procedure.
