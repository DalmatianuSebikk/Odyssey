# Authoritative ownership

**Status:** v0.2 design contract; no runtime implementation. One owner per invariant, not one service per row.

| Invariant | Authority | Collaborators / boundary |
|---|---|---|
| Primary reasoning, hypotheses and action proposals | HAL | Operator input and domain rules inform proposals; no execution authority |
| Independent critical assessment | SAL | Separate evidence/context; no proof by agreement |
| Context selection, capability routing and resource accounting | AE-35 | Uses MONOLITH views and DISCOVERY metadata; CHANDRA enforces hard limits |
| Capability registration and domain interpretation/verification requirements | DISCOVERY | Supplies domain schemas, rules, adapters and fixtures; registration never authorizes |
| Authorization, execution controls, run/finding transitions and required approvals | CHANDRA | Gates actual boundaries; independent of models |
| Persistent data integrity, original evidence provenance and atomic history | MONOLITH | Scoped storage realizes isolation decisions; does not determine claim truth |

## Claim pipeline

1. **Generate:** HAL proposes a claim with basis, citations and limitations. Humans may propose/edit with distinct attribution.
2. **Structurally validate:** CHANDRA's deterministic boundary validates the shared envelope and reference membership/locators against pinned contracts. DISCOVERY supplies domain-specific schemas/label validators. One validation result is reused, not duplicated in competing authorities.
3. **Assess support:** DISCOVERY owns what counts as domain support/verification. M0 uses deterministic synthetic checks; HAL/SAL/operator interpretations are recorded assessments, not enforcement. Existing evidence IDs alone cannot satisfy support.
4. **Persist:** MONOLITH owns valid scoped records, revisions and atomic data integrity, not semantic endorsement.
5. **Authorize status:** CHANDRA applies domain verification results and required approvals before transitions; MONOLITH commits their history.

Structural correctness, semantic support, persistence and transition authorization are independent outcomes. Storage referential-integrity checks guard data corruption; they do not repeat or replace domain validation.

## Composition

The CLI/application flow composes these contracts; it is not a seventh intelligence or policy owner. Shared typed values are below modules. Adapters return data/errors, not permission decisions. Keep upper workflow dependencies out of storage, domain declarations and reasoning adapters; avoid circular imports and universal service interfaces.

See [component specifications](../ARCHITECTURE.md#components), [evidence](EVIDENCE.md), [run lifecycle](RUN-LIFECYCLE.md) and [security](SECURITY.md). Exact symbols and implementation locations belong in the approved M0 plan.
