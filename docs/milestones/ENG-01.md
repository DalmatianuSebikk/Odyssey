# ENG-01 · Durable engagement foundation

**Status:** synthetic laboratory implementation delivered. [Full implementation plan](../plans/2026-12-21-odyssey-eng.md) · [Decision](../adr/0052-isolated-python-assessment-worker.md) · [Verification](../BENCHMARKS.md#isolated-eng-laboratory-and-adaptive-execution)

| Package | Delivered |
|---|---|
| ENG-01.1 | Strict v1 synthetic-only engagement/plan schemas and canonical revision digests |
| ENG-01.2 | Assessment schema v2 additive migration, scoped revisions, approvals, step and concern ledgers, transactional resource reservations, audit, exclusive scheduler leases and interrupted-attempt recovery |
| ENG-01.3 | Typed action validation, exact pins, phase and operator approval, execution window, CHANDRA authorization and resource checks |
| ENG-01.4 | Dedicated run control with pause, stop, resume and stale-lease fencing. Fixture receipt and acquired evidence committed atomically. Missing cognitive processing is reconstructed from committed evidence. |
| ENG-01.5 | Bounded HAL assessment-step mode, strict local provider decoding and deterministic mock. DISCOVERY observation, AE-35 context/usage, deterministic validation and adaptive state feedback. |
| ENG-01.6 | Authenticated local Missions engagement panel and equivalent CLI create, advance, approve, status, pause, resume and stop. Displays plan, concerns, original evidence, script revisions, execution outcomes, coverage and cognitive records. |

## Local demonstration

Create a fresh synthetic mission and use a temporary database. Action mode requires an exact operator approval before dispatch.

~~~sh
bun --no-env-file run src/cli/index.ts engagement create --db /tmp/odyssey-eng-demo.sqlite --mission eng-lab-01 --operator local-operator --confirm-lab --automation action --json
bun --no-env-file run src/cli/index.ts engagement advance --db /tmp/odyssey-eng-demo.sqlite --mission eng-lab-01 --engagement laboratory --json
~~~

Use the returned concern ID with `engagement approve --concern <id> --operator local-operator`, then continue with `engagement advance`. CLI help and the authenticated workstation expose the same workflow. The legacy `engagement demo` with no worker or local model remains the initial source-custody example for compatibility. Live target execution is reserved for later milestones.
