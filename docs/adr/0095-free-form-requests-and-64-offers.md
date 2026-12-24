# ADR 0095 — Free-form requests and 64 offers

Amends [ADR 0090](0090-depth-methods-forms-and-headers.md). Accepted 24 December 2026 on the operator's decision, in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), row "Menu": 64 choices, 64 offers, probe list from a wordlist, free-form path and parameter proposals accepted.

## Context

A survey's model could only choose among listed offers (at most 40) and fill a listed form. It could not name a path it had in mind for a declared origin. The menu's bound was 64 choices.

## Decision

- **One standing request choice per declared origin.** After the command choice, the menu carries `request-0`, `request-1`, … for each origin in the scope. The choice carries the origin's pins (`fixtureId`, `contentHash`) and a placeholder path.
- **The reply names the request.** For a request choice the model returns `request: { path, method, body?, contentType?, headers? }`. Headers come as a lowercase name/value object of at most eight. The parser turns them into the parameter list and validates the parameters with the contract; a refusal reads `Free-form request refused: …`.
- **Pins come from the choice.** The proposed parameters keep the choice's `fixtureId` and `contentHash`, so the model cannot express another origin. The runtime admits the proposal when it is a request choice for `web.fetch`, carries only field parameter keys, keeps those pins and parses.
- **Scope, depth and exclusions are enforced before any request.** The workflow's pre-gate and CHANDRA decide, as for every action. A refused request fails its step with `Proposal refused (assessment-web-scope-denied): The operation does not match the approved field web scope.`, sends nothing, and the reason reaches the model in `previousSteps`.
- **64 offers.** `FIELD_WEB_MAX_OFFERS` is 64 and `FIELD_WEB_MENU_MAX_CHOICES` is 72 (64 offers plus the standing choices). The narrow fallback of 12 offers, used when the step budget cannot hold more, is unchanged. The probe list from the wordlist is unchanged at 20 paths.

## Consequences

The refusal point moved. Before, a path outside the scope or a method the depth refuses could not be expressed; now it can, and it is refused before it is sent. That is visible to the model and audited.

Validation: `bun check` (606 files); `bun test` (2,205 passed across 221 files), including a survey at depth `full` that sends a GET, a POST with a body and a header, and a DELETE through named requests, and a read-only survey where a POST and an excluded path are refused before any request.

[ADR 0096](0096-advisory-keyword-and-package-search.md) · [Code map](../CODEMAP.md#field-web-engagement)
