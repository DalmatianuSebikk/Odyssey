# ADR 0094 — Whole page bodies, shown as far as the reasoner's context holds

Amends [ADR 0090](0090-depth-methods-forms-and-headers.md). Accepted 24 December 2026 on the operator's decision, in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), row "Response handling": the model sees full response bodies (up to 256 KiB) and all headers; originals still stored.

## Context

A stored acquisition kept 8,000 characters of derived page text. The model saw evidence as whole items: the context compiler drops an optional item that does not fit, so a larger body would have made the observation disappear instead of showing more. A survey's context was fixed at 16,000 units whatever the reasoner could hold.

## Decision

- **Storage.** An acquisition keeps up to 256 KiB of derived page text (`FIELD_WEB_MAX_TEXT_CHARS` is 262,144) and every response header except `set-cookie`.
- **Views.** What a step shows is a view of the stored record, not the record itself. The run's context budget decides the size: the text budget is the effective limit minus 8,000 units, times four bytes, shared between the observations of the step; the newest view may take what is left beyond a fair share for the older ones. A view carries `textView: { chars, total }` and its own content hash. The ledger refuses a view when a step tries to store it as evidence.
- **Whole records stay reachable.** A script or a command reads the whole stored record through its evidence input, whatever the view showed.
- **Fitting instead of failing.** A record that would exceed its reservation is fitted: the page text shrinks first, then trailing links and other lists go; checks never go. Before, such a record failed after the target had been contacted. `FIELD_WEB_EVIDENCE_MAX_BYTES` now equals one job reservation.
- **The context follows the declared window.** `fieldWebContextLimits(contextWindowTokens)` uses the deep-review profile (72,000 soft, 96,000 hard, 120,000 capacity) clamped to the reasoner's declared window minus its output reservation. An unknown window keeps today's limits: 6,000, 16,000 and 20,000.

## Consequences

With an unknown window a step shows 32,000 bytes of page text across its observations. A reasoner that declares a 200,000-token window shows a whole 256 KiB page. Larger contexts cost more tokens per step. The built-in provider profiles declare no window; the operator declares one in the profile (`contextWindowTokens`) to see whole pages. The prompt tells the model when an observation is a view and where the whole text is.

Validation: `bun check` (606 files); `bun test` (2,200 passed across 221 files), including a survey whose stored page has 40,000 characters while the step shows a 32,000-character view, and the limit calculation for declared and unknown windows.

[ADR 0095](0095-free-form-requests-and-64-offers.md) · [Code map](../CODEMAP.md#field-web-engagement)
