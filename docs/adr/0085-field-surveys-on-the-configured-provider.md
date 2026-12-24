# ADR 0085 — Field surveys on the configured HAL provider

Amends [ADR 0066](0066-field-web-engagement.md): its requirement for an installed local model and its rule that target-derived data never leaves the machine. Accepted 24 December 2026 on the operator's decision recorded in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md).

## Context

ADR 0066 let a field survey reason only on an installed local model, and CHANDRA denied `derived-target-evidence` to every provider that is not on loopback. A survey therefore needed a local model large enough to follow the step menu: small models failed steps (ADR 0084), and the largest local build spent its output budget on reasoning. The operator already runs HAL on a configured provider and decided that field surveys use that model for any target the operator names.

## Decision

- **Reasoner.** A field engagement names one of two reasoners when it is created. `--local-model <id>` keeps the ADR 0066 route: the model is verified against the Ollama inventory before anything is created and pinned as before. Without it, the engagement uses the HAL provider the host has configured. `--authorization` becomes optional; the reference defaults to `Operator started this field mission for <origins>`.
- **Recorded choice.** The revision carries `providerData`: `local-only` with a local model, `configured-provider` without one. The contract admits `configured-provider` only for a field-web revision without a local model and requires `local-only` for a field-web revision with one; every other profile is `local-only`. The choice is pinned with the rest of the scope.
- **Provider resolution.** The host resolves the profile at creation and again whenever a step is dispatched. The CLI uses its normal HAL selection (`--hal-profile`, `--hal-config` or the `defaultProfile` of `.odyssey/hal.json`, or `--base-url` with `--model`); the workstation uses its active HAL connection. There is no inventory audit and no model pin. A missing profile refuses the command before any state changes; there is no fallback to the laboratory mock.
- **Data flow.** The derived, redacted observation of ADR 0066 may now reach the configured provider's host, and only that host, as `derived-target-evidence`. CHANDRA's field policy names the host, and the transport gate authorizes and audits every model request. Original responses stay in the local restricted store and are never model input. Raw responses, other sensitive data and every other provider host remain denied.
- **Ledger.** For a `configured-provider` engagement the ledger reserves one `hal.assessment-step` request per step, up to the engagement's step limit, and records the requested model in the audit metadata. The inventory reservation and the model pin that the local route requires do not apply.
- **One egress decision.** The provider adapter's own loopback rule for assessment inference is removed. The CHANDRA transport gate that wraps every provider runtime decides which endpoint may receive which data class. Laboratory runtimes are still built only for loopback Ollama or the laboratory mock, so laboratory engagements are unchanged.
- **Prompt.** The field step menu prompt is used for the configured provider as well (verified with an OpenAI-compatible profile). The JSON schema response format stays limited to the local profile, and a reply wrapped in a Markdown fence is accepted.
- **Workstation.** The field-web approval card keeps the authorization text and the confirmations, and makes the local model optional: a blank field selects the active HAL connection.

## Consequences

Derived observations from an authorized target now leave the machine to the operator's provider whenever a survey uses it. An operator who needs them local names an installed local model; the engagement records which reasoner a mission uses.

The audit names the model that was requested. Without a pin, the identity a provider actually serves is not verified.

Mission conversation in a mission that has an engagement is still withheld from the provider by the chat runner. That is a separate rule, left for the model-loop stage of the plan.

Validation: `bun check` (595 files); `bun test` (2,145 passed, 26,400 assertions across 214 files); `python3 -B scripts/verify-release.py` passed on the same inputs with compiled and standalone version `0.1.1`. Tests cover the contract pairing, the CHANDRA host rule, the ledger limits, the CLI with and without `--local-model`, the workstation form and a complete survey against a scripted provider and target. No live survey against a remote provider or a non-loopback target was run.

Amended by [ADR 0086](0086-operator-start-authorizes-the-survey.md) and [ADR 0091](0091-longer-surveys-and-live-mission-report.md) (24 December 2026): the approval card is replaced by `engagement start` and the Start panel, and mission chat follows the data flow pinned in the revision.

[Milestone](../milestones/ENG-15-field-web.md) · [Code map](../CODEMAP.md#field-web-engagement) · [ADR 0084](0084-required-field-analysis.md)
