# HAL — primary cognitive intelligence

**Status:** M0 runtime + labeled synthetic mock adapter ([ADR 0005](../adr/0005-m0-harness-core-components-and-evidence-linking.md)) and M1 opt-in OpenAI-compatible/Anthropic streaming provider adapters (`src/hal/provider/`, [ADR 0006](../adr/0006-m1-provider-adapters-egress-and-conversations.md)) are implemented and verified offline with fake transport. Live provider benchmarking awaits an operator API key; advanced cognition/strategy memory remains deferred. M3.2B-3: domain-reasoning requests carry the reference, informational, historical and dependency sections for HAL and SAL alike, `ProviderProfile.contextWindowTokens` is an operator-declared validated value (absent means unknown; never inferred), and a verbatim mention of a supplied result or reference id in a model output is recorded as a mention only — never as correct interpretation.

## Purpose

Primary LLM intelligence and operator-facing technical collaborator, operating through a lightweight model-independent cognitive runtime, not merely a structured-claim generator.

## Authoritative responsibilities

Own primary reasoning: environment understanding, domain interpretation, research questions, hypotheses, investigation plans and explanations. Recognize uncertainty, adapt reasoning effort, collaborate with humans, discover relevant tools/skills and request authorized capabilities. Eventually retain structured objectives, assumptions, competing explanations and unresolved questions, retrieving validated operational experience to improve strategy without fine-tuning.

Persist significant suggestions as attributable investigation objects, not chat-only assertions. Reason about suspicious information without being the security enforcement mechanism.

## Explicit non-responsibilities

No self-granted permissions, unrestricted execution, direct persistence management, boundary enforcement, resource bypass or confidence-based verification. Model output remains untrusted. Domain rules are supplied by DISCOVERY, not hard-coded HAL domain branches.

## Dependencies and interactions

Receive compiled requests and expansion responses from AE-35; ask the application flow for CHANDRA-authorized capabilities. Return interpretations/proposals for validation and MONOLITH persistence through that flow. Consult SAL selectively later; its agreement is not proof. Operator additions and disagreements retain attribution.

## Required interfaces

Logical contracts, not implemented symbols: compiled request → draft/explicit adapter error; request for additional evidence or reasoning with rationale; capability/action proposal with mission/run scope; proposed investigation-object revision. Adapters identify mock/provider/model and expose available usage/error metadata without secrets.

## Relevant cross-component contracts

[Ownership](../contracts/OWNERSHIP.md), [evidence](../contracts/EVIDENCE.md), [security](../contracts/SECURITY.md), [engagement](../contracts/ENGAGEMENT.md), [context economy](../contracts/CONTEXT-ECONOMY.md), [run lifecycle](../contracts/RUN-LIFECYCLE.md) and [mission contract](../missions/CONTRACT.md).

## M0 implementation requirements

One explicitly labeled deterministic mock adapter consumes bounded synthetic CVE context and emits conditional cited drafts, or an explicit failure. Output crosses deterministic schema/reference/domain-support checks before result persistence. No real LLM accuracy claims, planning loop, live tools or general cognitive state implementation. Exact signatures belong in the M0 implementation plan.

## Deferred capabilities

Real provider integration starts in M1. Full cognitive runtime, adaptive planning/reasoning, skills/MCP use, strategy memory, non-linear investigation and adaptive recovery require later fixtures and authorization. HAL may propose corrected parameters or an alternative only within existing policy; it cannot retry a denial by circumventing restrictions.
