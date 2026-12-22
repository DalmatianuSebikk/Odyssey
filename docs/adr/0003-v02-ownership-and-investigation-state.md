# ADR 0003 — v0.2 ownership and persistent investigation state

- Status: accepted architecture direction, not implemented functionality
- Date: 2026-12-12
- Source: consolidated v0.2 architecture; maintained specifications in [architecture](../ARCHITECTURE.md)

## Context

The v0.1 overview emphasized bounded HAL drafts and optional SAL review, left run orchestration open in DCS and concentrated shared rules in one architecture file. The authoritative v0.2 describes broader future cognitive roles, persistent investigations and explicit deterministic transition authority. This is reconciliation of that source, not a new redesign.

## Decision

- [OWNERSHIP](../contracts/OWNERSHIP.md) assigns one authority per invariant. CHANDRA owns run/finding transitions and privileged-operation enforcement. Application composition wires the modules without adding a service.
- HAL's long-term scope includes conversation, investigation, adaptive reasoning/recovery and strategy experience; SAL is independent critical intelligence with selectively authorized capability access, not only a validator. These replace any permanent narrow-role reading of v0.1, **not** its M0 mock/deferred-SAL limits.
- Missions persist evidence and attributable, revision-aware investigation objects across conversations. Context is not the database; storage is not truth.
- Structural validity and existing references cannot prove semantic support. Domain requirements govern verification, CHANDRA enforces transitions and MONOLITH preserves data/history.
- Quality-first runtime context management distinguishes targets from enforced limits; it permits justified expansion under policy, not mandatory token-reduction percentages.

## Supersession and preservation

Supersedes conflicting v0.1 role/authority assumptions and resolves its unspecified lifecycle owner. Earlier product decisions are retained. The [0002](0002-local-web-application-and-settings.md) local-only web/settings remain accepted. Existing DCS/domain identities, safety limits, CLI-first M0 and M1–M3 sequencing remain.

The CVE declaration advances to revision 0.2: missing evidence still yields unknown, but required context blocked by a hard limit now follows the explicit suspension/terminal contract rather than a completed unknown assessment. This supersedes its earlier budget-shortfall shorthand; DCS version 0.1 remains unchanged.

## Consequences

Detailed authority lives in linked component/contracts, mission journeys in MLS and domain semantics in DCS. The consolidated source becomes historical after transfer verification, not automatically injected instructions. No generic registries, graph services, advanced agents, live MCPs or UI are implemented by this record. M0 needs exact typed contracts, transaction/checkpoint behavior and executable fixtures in a small implementation plan; future cognition/security research remains deferred.
