# ADR 0084 — Required field analysis

## Context

With the step menu of ADR 0082, small local models complete field steps, but they do not always do what the objective asks. In a measured survey a 7B model saved a program and then asked for review three times instead of running it; in another it surveyed four pages and finished without a program. The menu always offered `review`, and `done` only waited for the first run of a program that had already been saved.

## Decision

- The operator declares the requirement when the field engagement is created (`engagement create … --require-analysis`). It is pinned into the engagement revision as `requiredAnalysis: true`, which the contract admits only for a field web engagement with the Python capabilities and a pinned worker environment.
- Creation is refused without a reviewed qualified local Docker worker. Nothing is written to the mission.
- Until a `python.run` receipt of the run has succeeded, the step menu offers neither `done` nor `review`: the response schema enum, the parser and the output validation refuse them, and the prompt states the requirement and names the create or run choice.
- Status reports `requiredAnalysis` and `analysisSatisfied` and lists the unmet requirement as a limitation until the analysis has run.

## Consequences

A survey with a required analysis cannot pause for review or finish before the analysis ran. The menu returns to normal once one program has run. A model that never satisfies the requirement ends the run by the existing step limits. The laboratory menu is unchanged.

Validation: `bun check` (595 files); `bun test` (2,140 passed, 26,268 assertions across 214 files). Tests cover the contract rule, the creation refusal, the status fields, the menu withholding and an end-to-end survey where a review reply is refused before the run and the survey then completes with the program run.

Amended by [ADR 0091](0091-longer-surveys-and-live-mission-report.md) (24 December 2026): `review` is no longer offered, so a started survey never pauses for review. A required analysis still withholds `done` until a program has run.

[Milestone](../milestones/ENG-15-field-web.md) · [Code map](../CODEMAP.md#field-web-engagement)
