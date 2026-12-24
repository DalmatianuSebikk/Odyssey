# ADR 0087 — A started mission's phase approval covers every action

Amends the approval rules of [ADR 0066](0066-field-web-engagement.md) and [ADR 0081](0081-field-web-isolated-python.md) for operator-started missions: no command, MCP tool or Python run in such a mission waits for a per-command approval. Accepted 24 December 2026 on the operator's decision recorded in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), Stage 4.

Amended by [ADR 0092](0092-worker-network-shell-and-plan-limits.md) and [ADR 0093](0093-shell-commands-in-surveys-and-chat.md) (24 December 2026): the worker chat uses is no longer networkless, and the phase approved at start also covers shell commands (`shell.run`).

## Context

An engagement has one of two automation modes. In `phase` mode a reservation needs the active plan approval and a phase approval that covers every action of that phase; in `action` mode it needs an exact per-action approval that is consumed on use. Both plans have one phase, and the desk approves the plan and that phase when the mission is created. In the default mode, therefore, an operator-started mission already ran without further approvals. What remained were an automation flag on `engagement start` that could park a survey in a state nothing could resume, a per-call question for chat Python, and a cap on script revisions.

## Decision

- **One approval at start.** `odyssey engagement start` refuses `--automation`. A survey runs on the plan and phase approved at start, under the operator identity. Every fetch, form submission, script revision and Python run is reserved under that phase and audited: the ledger requires an allow audit for the capability before it reserves, and each receipt names the approval it used.
- **Chat Python.** The `odyssey_python` tool runs inside the qualified networkless worker, so it is marked isolated. Isolated and read-only tools default to the `session` permission on the workstation; every other operational tool still asks per call. The Tool permissions panel can restore `ask` for Python. Each run is audited.
- **No revision cap.** A field script that has run is always offered a repair; the step and action budgets bound the loop.

## Consequences

Exact-action approval has no operator path: only the built-in demo grants it, and a run suspended for an action approval cannot be resumed from the CLI or the workstation. Laboratory engagements still accept `--automation action`; that is a known limitation, unchanged here.

Less ceremony means the scope is the control. The phase approval covers exactly the origins, the depth, the excluded paths and the budget pinned at start, and CHANDRA still authorizes each action against them.

Validation: `bun check` (601 files); `bun test` (2,162 passed across 217 files). A desk survey's receipts all carry the phase approval, every action has an allow audit, and a chat Python run creates a receipt and no approval request.

[ADR 0086](0086-operator-start-authorizes-the-survey.md) · [Code map](../CODEMAP.md#field-web-engagement)
