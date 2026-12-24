# ADR 0086 — Operator start: naming the target authorizes the survey

Amends [ADR 0066](0066-field-web-engagement.md) and [ADR 0085](0085-field-surveys-on-the-configured-provider.md): the proposal card, the operator identity, the written authorization text and the confirm flags are no longer required to start a field survey. Accepted 24 December 2026 on the operator's decision recorded in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), Stage 1.

## Context

Starting a survey took a proposal in chat, an approval card, an operator identity, an authorization text and `--confirm-live`. The operator's rule is that naming the origin is the authorization: the operator owns the target and says so by typing it. The ceremony added no decision that the operator had not already made.

## Decision

- **One command.** `odyssey engagement start --db <path> <origin>[,<origin>...]` creates the mission, approves its plan and phase, and advances it. Options: `--depth read-only|active|full` (default `full`), `--mission <newId>` (otherwise `field-<12 hex>`), `--objective`, `--local-model` or the normal HAL selection, `--require-analysis`, `--exclude-path`, `--ignore-robots`, `--max-actions`. The flags `--confirm-live`, `--allow-private-addresses`, `--field-web` and `--authorization` are removed.
- **One panel.** The workstation Start panel posts `{ origins, depth }` to `POST /api/field/start` (same origin, JSON, session token; one to four origins). It accepts no other key, so the page cannot widen a scope by itself. The field-web branch is removed from the proposal flow: a live survey is never proposed in chat.
- **Recorded scope.** The origins are normalized before anything is stored and echoed back on standard error (`Surveying <origins> at the <depth> depth.`), because a mistyped origin starts a real survey. The scope records the depth. A revision without a depth field reads as `read-only`, never as more. The mission's operator is `Operator`, its authorization reference is `Operator started this field mission for <origins>`, and it gets a standard objective when none is given.
- **Existing operations.** `advance`, `resume`, `approve`, `status` and `report` find the survey without `--engagement`.

## Consequences

A survey starts from one input on the configured model, which is the plan's first acceptance criterion. The approval record still exists, as a plan approval and a phase approval written at start under the operator identity ([ADR 0087](0087-phase-approval-covers-operator-started-work.md)).

The depth tiers are enforced by [ADR 0090](0090-depth-methods-forms-and-headers.md); until that change a depth was recorded only.

Validation: `bun check` (597 files); `bun test` (2,149 passed across 215 files). Tests cover the route and its fourteen rejected request shapes, the CLI from one origin to a running survey, and the desk from `startField` to a completed run against a scripted provider and target.

[Milestone](../milestones/ENG-15-field-web.md) · [Code map](../CODEMAP.md#field-web-engagement)
