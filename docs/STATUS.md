# Development status

**2026-12-23 · Odyssey v0.1.0 public source MVP.**

**Milestone.** Public source MVP: LEARN-01–12, CTX-01–09, MCP-01–15, MAINT-01–12, the foundational M milestones, M5 local case workflows and ENG-01–15 assessment profiles ([milestone index](milestones/README.md) · [capability guide](MVP.md)).

**Completed work.**

- Authorized read-only field web surveys: pinned origins, CHANDRA target egress, local model only, derived redacted report ([ADR 0066](adr/0066-field-web-engagement.md)).
- Isolated Python analysis inside live field missions ([ADR 0081](adr/0081-field-web-isolated-python.md)), committed in `69a0741`: `script.create`, `script.revise` and `python.run` are pinned at creation only when a reviewed qualified Docker worker is present; scripts read committed redacted acquisitions only; results are derived interpretation, never verification. Qualified on an owned loopback target with the real worker.
- Stored field report totals verification in Docker ([ADR 0080](adr/0080-field-report-verification.md)), from the workstation and from `engagement verify-report`.
- Local worker discovery at startup and Docker status routing ([ADR 0078](adr/0078-local-worker-discovery.md)), chat management ([ADR 0079](adr/0079-chat-management.md)), operator-approved HAL workflow proposals ([ADR 0076](adr/0076-operator-approved-workflow-proposals.md)), harness awareness and adaptive operational chat ([ADR 0074](adr/0074-operational-exploration.md)). Measurements are in the [benchmark record](BENCHMARKS.md).

**Active task.** None in progress. The follow-ups to `69a0741` are committed in `8b132a5`: `engagement verify-report`, `scripts/verify-field-python.ts`, the benchmark record and documentation corrections. Both commits are on `main` and pushed to GitHub.

**Relevant files.** `src/cli/main.ts`, `src/harness/{engagement-desk,engagement-workflow,field-web-workflow}.ts`, `src/monolith/engagement.ts`, `scripts/verify-field-python.ts`, `docs/results/eng15-field-python.json`; tests `test/cli/engagement-field.test.ts`, `test/harness/engagement-desk-field.test.ts`, `test/monolith/engagement-field-python.test.ts`.

**Validation.** `bun check`: no type errors in 592 files. `bun test`: 2,108 pass, 0 fail, 213 files. Real worker: `scripts/verify-field-python.ts --owned-loopback` passed; `engagement verify-report` reconciled a stored report; the mission page rendered the analyses in a browser check.

**Blockers.** None. Open: two real-model surveys (`qwen2.5:7b`) never proposed `python.run`, so no real model has used field Python yet; robots rules apply only to an observed `robots.txt`, which the model may skip acquiring; networked third-party scanner integration, broader local-model planning and operator qualification, the independent supervised external field run, signed distribution and supported-host CI/recovery.

**Next action.** Decide whether the host must acquire `robots.txt` before other paths (needs an ADR) and whether to try a larger local model for field Python. Restart the running workstation, then continue the v0.1.x sequence in [ROADMAP.md](ROADMAP.md#after-v01).

[Operational workflows](OPERATIONS.md) · [Changelog](../CHANGELOG.md) · [Future roadmap](ROADMAP.md#after-v01)
