# ADR 0091 — Longer surveys and a live mission report

Amends [ADR 0082](0082-field-step-menu.md), [ADR 0084](0084-required-field-analysis.md) and the chat rule noted in [ADR 0085](0085-field-surveys-on-the-configured-provider.md). Accepted 24 December 2026 on the operator's decision recorded in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), Stage 5.

Amended by [ADR 0093](0093-shell-commands-in-surveys-and-chat.md) (24 December 2026): each job reserves `FIELD_WEB_JOB_RESERVATION_BYTES`, and the survey byte budget is 1,000 actions times that unit.

## Context

A survey stopped after three failed steps in a row, waited for an operator review that the operator had asked not to be asked for, allowed 100 actions, 60 steps and one hour, and gave the operator nothing to read while it ran. Mission chat in a mission that has an engagement was withheld from the provider, whatever reasoner the engagement used.

## Decision

- **Longer missions.** A started survey allows 1,000 actions, 1,000 steps and twelve hours, and its authorization lasts twelve hours. The contract's limits were raised to match, including the phase bound, which was 200 and would have refused every such survey. Ten consecutive refused, malformed or failed steps stop a survey with a recorded reason. Laboratory engagements keep their limit of three.
- **Review never suspends a started survey.** The menu offers no `review` choice. A concern the model raises while an action executes, such as a sensitive exposure, still suspends the run for the operator.
- **Duplicates.** A saved script may run once more after its first run, then only a repaired revision. An acquired page is not requested again: the menu never offers it.
- **Mission report.** Each step the model rewrites a report: a summary, up to twelve findings with a severity and the evidence for each, and up to eight next steps. It is stored as evidence of the step and offered to the model at the next step with the instruction to keep what holds and correct what changed. A malformed report is dropped with a note and the step's action stands. The workstation shows the latest report while the survey runs, and `engagement status` and `engagement report` return it as `fieldProgress` and `progress`.
- **Output budget.** A survey's model requests allow 4,096 output tokens (was 1,536), which the report needs.
- **Workstation slices.** The workstation advances a survey in slices of fifteen seconds and asks for the next one while the run is still running. A closed tab leaves the survey waiting; Refresh status or Advance continues it. The CLI runs to the survey's own limits.
- **Chat follows the data flow.** Mission chat is withheld from the provider only when some engagement in the mission keeps its data on a local model. A mission whose survey reasons on the configured provider chats on that provider.

## Consequences

The mission report is the model's interpretation of what it has observed. It is not verification: the projected field report and its Docker verification remain the verified record, and the panel labels the mission report as model-written. Chat reads the mission's conversation, not the survey's original responses.

Validation: `bun check` (603 files); `bun test` (2,181 passed across 218 files). Tests cover the report contract, a report stored per step and returned in the status, nine failed steps continuing and the tenth stopping a survey, a slice that returns with the run still running, a review request refused, a script's second run, and mission chat allowed for a configured provider and withheld for a local model. The laboratory limit of three was left unchanged and was not re-tested.

[ADR 0090](0090-depth-methods-forms-and-headers.md) · [Code map](../CODEMAP.md#field-web-engagement)
