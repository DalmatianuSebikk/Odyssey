# DISCOVERY — domain and capability framework

**Status:** static registry with three implemented synthetic-milestone capabilities — CVE applicability (M0, `src/discovery/cve-applicability/`), phishing website analysis and source-code review (M2, `src/discovery/phishing/`, `src/discovery/source-code-review/`, shared helpers in `src/discovery/shared/`), verified by `test/discovery/`; dynamic plugin platform remains deferred.

## Purpose

Own reviewed domain extensions, capability registration and domain-specific interpretation/verification contracts, keeping HAL's cognitive architecture universal.

## Authoritative responsibilities

Register domain capability specifications, skills, MCP registrations/adapters, tool declarations and domain knowledge. Describe supported artifact types, structured entities, evidence interpretation requirements, output contracts, verification requirements, operational prerequisites, representative fixtures and evaluation criteria.

Maintain stable capability/domain identity and revision compatibility. Declarations expose what is supported and required; unsupported questions, revisions and representations must remain explicit rather than guessed. Supply deterministic domain validators where implementable and reviewed interpretation rules otherwise.

## Explicit non-responsibilities

Registration is not execution permission. DISCOVERY neither chooses every model request's context, grants access, promotes claims, manages mission storage nor owns the run lifecycle. A DCS is not an executable plugin or automatic tool-schema injection.

## Dependencies and interactions

AE-35 discovers/selects relevant declarations; HAL/SAL request capabilities; CHANDRA authorizes execution and transitions; MONOLITH persists resulting evidence. These are interaction roles, not mutual imports. Reviewed domain rules are distinct from untrusted artifacts and tool outputs. A compromised registered MCP must not bypass enforcement.

## Required interfaces

Logical contract: stable ID/revision → reviewed declaration and supported questions/artifacts; scoped capability lookup → metadata and operational/evidence requirements; declared adapter request → evidence/result or explicit error, behind CHANDRA; domain draft/support validation → checks with cited rationale and limitations. M0 static CVE code APIs live in `src/discovery/cve-applicability/`; general registry/adapter paths remain unassigned.

## Relevant cross-component contracts

[DCS and template](../domains/DCS.md), [ownership](../contracts/OWNERSHIP.md), [evidence](../contracts/EVIDENCE.md), [security](../contracts/SECURITY.md) and [engagement](../contracts/ENGAGEMENT.md). [Mission specifications](../missions/CONTRACT.md) describe journeys, not domain semantics.

## M0 implementation requirements

One statically selected synthetic CVE applicability declaration/adapter and its deterministic fixtures. Pin DCS/domain revisions and validate supported question, fields, labels and relevant evidence. Use only M0-needed representations/version semantics; do not build a generic schema/workflow engine, dynamic loading or empty registries for future integrations.

## Deferred capabilities

Live MCPs/tools, executable skills, broader domain implementations and new modalities require approved capability-specific authorization, isolation and evaluation. Earlier rejection of dynamic loading applies to the baseline, not a permanent ban on the v0.2 future capability direction. Extend only when fixtures demonstrate the need; do not add HAL-specific branches or unrestricted extension bags.
