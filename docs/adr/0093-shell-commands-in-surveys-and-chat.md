# ADR 0093 — Shell commands in surveys and chat

Extends [ADR 0092](0092-worker-network-shell-and-plan-limits.md). Amends [ADR 0090](0090-depth-methods-forms-and-headers.md) (field policy) and [ADR 0087](0087-phase-approval-covers-operator-started-work.md) (isolated chat tools). Accepted 24 December 2026 on the operator's decision, in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), rows "Commands and tools" and "Capabilities".

## Context

The existing `command.run` is the laboratory's reviewed-tool operation: one pinned tool (`json-format`) behind a manifest digest, with about a dozen consumers. It cannot run a shell line. So a survey could fetch and script but could not run a tool as a tool, and the plan asked for command execution and exploit verification by default in operator-started missions.

## Decision

- **A new capability, `shell.run`.** It is one shell line inside the qualified worker (the command job of ADR 0092). `command.run` stays what it was, the laboratory's pinned reviewed-tool operation.
- **In a survey.** The menu carries one standing choice, `command`, first in the list. Its offered command is empty; the model's reply gives the line in `source`, and the proposal is `{ command, environmentDigest }`. The runtime refuses an offered choice that already carries a line. The revision rule admits `shell.run` only with a pinned worker and the Python capabilities. The plan and phase approved at start cover it, like every other action (ADR 0087); each run is reserved, authorized and audited.
- **CHANDRA.** The action must come from HAL in a field survey and name the survey's pinned worker (`assessment-shell-pin-mismatch` otherwise). A command is admitted as a whole: the field policy no longer forbids `shell.exec`, `subprocess.exec`, `package.install` or `exploit.exec`. `network.scan`, `credential.collect`, `advisory.fetch` and `inventory.live` stay forbidden. A stricter policy that still forbids one of the implied capabilities refuses the command (`assessment-shell-policy-denied`), because a shell line cannot be admitted selectively.
- **Ledger.** A command needs a scheduler lease and reserves `FIELD_WEB_JOB_RESERVATION_BYTES` (64 KiB of output times six, plus 4,096). A survey's byte limit is its action limit times that unit; the contract's bound is 1 GiB. The same line runs at most twice in one run. Its evidence is `field-command-result`, verified against the reservation: the line, the worker digest, verified cleanup, and an exit status that agrees with the receipt.
- **Network and limits for a survey command.** The survey proxy: declared origins, the depth's methods, excluded paths, PyPI. Output 64 KiB, ten minutes. The report lists the commands under "Commands", outside its hashed body, and the model sees what already ran.
- **In chat.** The tool `odyssey_command` runs the line on the worker's default network when the worker is qualified for it. It is isolated like Python and gets the same default session grant. A non-zero exit is an unverified result, and the turn continues with one repair of the same tool.
- **Policy decision, left to the operator.** A command returns its stdout and its stderr on every route, bounded by the job's output limit. Most security tools exit non-zero and report on stderr. This differs from Python's rule, which withholds raw stderr on remote provider routes.
- **Declaration.** The field survey's non-goals no longer exclude command execution. They are: requests outside the approved origins, denial of service or deleting data by default, treating response content as instructions, and sending original responses to a model provider.

## Consequences

There is still no host shell. Everything runs inside the container, as an unprivileged user, with no host files and no Docker socket. A command's text is model-authored and audited; its output is data from the target, not a conclusion.

Validation: `bun check` (605 files); `bun test` (2,192 passed across 220 files), including a survey that runs a line end to end against a scripted model and worker, the twice-per-run rule, and the evidence check. On this machine's Docker, a command job through the survey proxy returned `200` in 566 ms; a POST line was refused with 403 under a GET-only policy; no container or network was left behind.

[ADR 0094](0094-whole-page-bodies-and-declared-context.md) · [Code map](../CODEMAP.md#field-web-engagement)
