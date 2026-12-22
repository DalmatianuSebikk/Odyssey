# SAL — independent critical intelligence

**Status:** implemented as an independent selective reviewer in `src/sal/` since M2 (`SalCritic` with separate context compilation and usage accounting; invoked per mission only when enabled, never a routine validation step). M3.2B-2 supplied validated measurements only. M3.2B-3 established cognitive parity ([ADR 0018](../adr/0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md)): SAL receives the reviewed references, informational responses, historical context and dependency summaries selected under its own context profile, and interprets independently **before** HAL runs. [M3.5](../milestones/M3.4-M3.5.md) adds an optional separate pass after adjudication. Only this pass receives draft fields. It can qualify the wording and cannot change the accepted label.

## Purpose

An independent critical objective, not a deterministic validator or HAL repeated with the same objective. Different model providers/configurations may be used, but difference alone does not establish independence or truth.

## Authoritative responsibilities

Own independent critical assessment: interpret primary evidence, challenge unsupported conclusions, find missing/contradictory material, review significant findings, examine reproducibility and reasoning inconsistencies. Identify decisive information absent from HAL's context. Ask HAL why it selected an approach. For ambiguous, repeated or significant failures, question methodology, assumptions, retry value and alternative information sources.

Where practical inspect primary evidence before HAL's conclusion to reduce anchoring. Record support, disagreement, limitations and the evidence actually reviewed.

## Explicit non-responsibilities

No permission grants, execution bypass, persistent truth promotion, lifecycle enforcement or automatic confirmation by agreement. Not a substitute for deterministic checks, human approvals or domain-required verification. Do not trigger SAL for every error or ordinary validation.

## Dependencies and interactions

AE-35 independently compiles relevant evidence/rules and accepts SAL's justified expansion requests. SAL can discover/use relevant skills, domain knowledge and authorized tools through the same controlled architecture as HAL. DISCOVERY registration is not permission; CHANDRA applies identical boundary checks. MONOLITH preserves assessment provenance and separate usage through the application flow.

## Required interfaces

Logical only: scoped review/failure-analysis request → attributable assessment with citations, contradictions, missing requirements and limitations; question to HAL/operator; context-expansion request; authorized capability proposal. Keep SAL's reviewed evidence set and model/configuration identifiable, separate from HAL's context and results.

## Relevant cross-component contracts

[Ownership](../contracts/OWNERSHIP.md), [evidence](../contracts/EVIDENCE.md), [run lifecycle](../contracts/RUN-LIFECYCLE.md), [security](../contracts/SECURITY.md) and [context economy](../contracts/CONTEXT-ECONOMY.md).

## M0 implementation requirements

None. Deterministic claim/support validation and explicit error reporting must work without SAL. Do not create an empty reviewer agent or perform extra model calls for architectural symmetry.

## Deferred capabilities

M3 introduces selective important/disputed-evidence review with separately measured context/cost. Full independent capability access, failure questioning, adaptive review and experimentation with model diversity remain later work, requiring engagement policy, evidence fixtures and demonstrated value. HAL–SAL conversation is not a mandatory loop.
