# ADR 0090 — The methods a depth permits, with forms and headers

Amends [ADR 0066](0066-field-web-engagement.md): a field survey is no longer limited to GET and HEAD, and an observed `robots.txt` is advisory. Accepted 24 December 2026 on the operator's decision recorded in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), Stage 3. Builds on the depth recorded by [ADR 0086](0086-operator-start-authorizes-the-survey.md).

Amended by [ADR 0093](0093-shell-commands-in-surveys-and-chat.md) (the field policy and the survey's non-goals), [ADR 0094](0094-whole-page-bodies-and-declared-context.md) (whole stored pages and step views) and [ADR 0095](0095-free-form-requests-and-64-offers.md) (free-form requests; scope refusals move to the workflow and CHANDRA gate) (24 December 2026).

## Context

Odyssey's own fetch path sent only GET and HEAD, ten times a minute per origin, and refused any path an observed `robots.txt` disallowed. The operator chose three depths when starting a survey; nothing enforced the difference.

## Decision

- **Depth decides the methods.** `read-only` permits GET, HEAD and OPTIONS. `active` adds POST, PUT and PATCH. `full`, the default, permits every method. The contract refuses a target whose method the scope's depth does not permit, and CHANDRA's field policy carries the same set and denies anything else as `target-method-denied`. The worker proxy applies the same set to a script's requests ([ADR 0088](0088-worker-egress-through-an-allowlist-proxy.md)).
- **Requests with content.** A field action may carry a body up to 16 KiB with one of three content types (form, JSON, plain text), and up to eight request headers. Reserved headers are refused and never sent, including `cookie` and `authorization`: the credential rule is unchanged. The acquisition records the request that was sent, and response headers other than `set-cookie` reach the model.
- **Forms and discovery in the menu.** Each step offers up to 64 choices: roots, `robots.txt`, sitemap, the forms of acquired pages, the standard sensitive locations, in-scope links, a wordlist of common paths and JSON endpoint probes. A form is offered only to a depth that permits its method, with its fields submitted empty; the model may fill the form's own fields, replace a non-form body or add admitted headers. A form submitted successfully is not offered again, while other field values remain distinct requests. When the step budget cannot hold every offer, the menu falls back to the twelve narrowest.
- **robots is advisory.** A path an observed `robots.txt` disallows stays selectable and is marked. The refusal is removed. `--ignore-robots` remains and the report states the rule that applied.
- **Rates.** 120 requests per minute per origin and 240 overall, from 10 and 20.

## Consequences

A started survey can change the target by default. An operator who needs a survey that never does selects `read-only`, and the Start panel names the methods of each depth. An HTTPS tunnel used by a script hides its methods from the proxy; for Odyssey's own requests the rule is exact.

Validation: `bun check` (601 files); `bun test` (2,173 passed across 217 files). Tests cover the parameter and receipt contracts, the CHANDRA method gate at each depth, the executor sending a body and headers, the offers at each depth, a filled form submitted through the workflow, and the advisory marker in the prompt.

[ADR 0091](0091-longer-surveys-and-live-mission-report.md) · [Code map](../CODEMAP.md#field-web-engagement)
