# Development status

**2026-12-23 · Odyssey v0.1.0 public source MVP.**

**Milestone.** Public source MVP: LEARN-01–12, CTX-01–09, MCP-01–15, MAINT-01–12, the foundational M milestones, M5 local case workflows and ENG-01–15 assessment profiles ([milestone index](milestones/README.md) · [capability guide](MVP.md)).

**Completed work.**

- Authorized read-only field web surveys: pinned origins, CHANDRA target egress, local model only, derived redacted report ([ADR 0066](adr/0066-field-web-engagement.md)).
- Isolated Python analysis inside live field missions ([ADR 0081](adr/0081-field-web-isolated-python.md)): `script.create`, `script.revise` and `python.run` are pinned at creation only when a reviewed qualified Docker worker is present; scripts read committed redacted acquisitions only; results are derived interpretation, never verification.
- Stored field report totals verification in Docker ([ADR 0080](adr/0080-field-report-verification.md)).
- Local worker discovery at startup and Docker status routing ([ADR 0078](adr/0078-local-worker-discovery.md)), chat management ([ADR 0079](adr/0079-chat-management.md)), operator-approved HAL workflow proposals ([ADR 0076](adr/0076-operator-approved-workflow-proposals.md)), harness awareness and adaptive operational chat ([ADR 0074](adr/0074-operational-exploration.md)). Measurements are in the [benchmark record](BENCHMARKS.md).

**Active task.** None in progress. The field Python change set is complete and uncommitted in the working tree (`main` at `e80f19f`).

**Relevant files.** `src/contracts/{engagement,field-web}.ts`, `src/execution/tool-registry.ts`, `src/hal/{runtime,provider/adapter,provider/prompt}.ts`, `src/harness/{engagement-desk,engagement-workflow,field-web-workflow}.ts`, `src/monolith/engagement.ts`, `src/views/field-web-report.ts`, `src/cli/main.ts`, `src/web/static/{engagement,workflow-proposals}.js`; tests `test/monolith/engagement-field-python.test.ts`, `test/harness/engagement-desk-field.test.ts`, `test/hal/field-web-step.test.ts`, `test/cli/engagement-field.test.ts`.

**Validation.** `bun check`: no type errors in 591 files. `bun test`: 2,107 pass, 0 fail, 213 files. Field Python is proven with fake reviewed workers only; no Docker-backed or real-model field Python run was performed.

**Blockers.** None. Open: physical qualification of field Python on an owned loopback target, networked third-party scanner integration, broader local-model planning and operator qualification, the independent supervised external field run, signed distribution and supported-host CI/recovery.

**Next action.** Run one owned-loopback field survey with the real worker and local model and record it in `docs/BENCHMARKS.md`; restart the running workstation to load uncommitted changes. Then continue the v0.1.x stabilization sequence in [ROADMAP.md](ROADMAP.md#after-v01).

[Operational workflows](OPERATIONS.md) · [Changelog](../CHANGELOG.md) · [Future roadmap](ROADMAP.md#after-v01)
