# Development status

**2026-12-23 · Odyssey v0.1.0 public source MVP.**

**Milestone.** Public source MVP: LEARN-01–12, CTX-01–09, MCP-01–15, MAINT-01–12, the foundational M milestones, M5 local case workflows and ENG-01–15 assessment profiles ([milestone index](milestones/README.md) · [capability guide](MVP.md)).

**Completed work.**

- Authorized read-only field web surveys: pinned origins, CHANDRA target egress, local model only, derived redacted report ([ADR 0066](adr/0066-field-web-engagement.md)).
- Isolated Python analysis inside live field missions ([ADR 0081](adr/0081-field-web-isolated-python.md)), `69a0741`; `engagement verify-report` and the loopback qualification script in `8b132a5`.
- Field survey step menu ([ADR 0082](adr/0082-field-step-menu.md)), commits `f45acbe` to `c00e52e` and the documentation commit that follows: every field step offers at most 16 listed choices (script choices, then the origin root, `robots.txt`, `sitemap.xml`, the standard sensitive locations `/.env`, `/.git/HEAD`, `/.htaccess` and `/.DS_Store`, then in-scope links); the free-form field prompt is removed. Measurement added four host rules: a single-quote authoring example, Markdown fence stripping, `done` withheld while a saved program has never run, and a stray `source` ignored in field surveys.
- Stored field report totals verification in Docker ([ADR 0080](adr/0080-field-report-verification.md)), from the workstation and from the terminal.
- Local worker discovery ([ADR 0078](adr/0078-local-worker-discovery.md)), chat management ([ADR 0079](adr/0079-chat-management.md)), operator-approved workflow proposals ([ADR 0076](adr/0076-operator-approved-workflow-proposals.md)), harness awareness and operational chat ([ADR 0074](adr/0074-operational-exploration.md)). Measurements are in the [benchmark record](BENCHMARKS.md).

**Active task.** None in progress. The step menu work is committed on `main` and pushed to GitHub.

**Relevant files.** `src/hal/provider/{field-web-menu,assessment-menu}.ts`, `src/harness/field-web-workflow.ts`, `src/contracts/field-web.ts`, `scripts/verify-field-python.ts`, `docs/results/eng15-field-python.json`, `docs/results/eng15-field-menu-model.json`; tests `test/hal/field-web-step.test.ts`, `test/harness/field-web-workflow.test.ts`, `test/harness/engagement-workflow-field.test.ts`.

**Validation.** `bun check`: no type errors in 593 files. `bun test`: 2,123 pass, 0 fail, 213 files. Real Docker worker on an owned loopback target: `scripts/verify-field-python.ts --owned-loopback` passed. Installed 7B model (`qwen2.5:7b-instruct-q4_K_M`): after the menu and the host rules both survey runs completed in five steps with no failed step; two of six menu runs saved and ran a correct program.

**Blockers.** None. Open: a 7B model runs a script only when it recognises the task (two of six runs), so a larger local model is undecided; robots rules apply only to an observed `robots.txt`, which the model may skip acquiring; networked third-party scanner integration, broader local-model planning and operator qualification, the independent supervised external field run, signed distribution and supported-host CI/recovery.

**Next action.** Decide whether the host must acquire `robots.txt` before other paths (needs an ADR) and whether to try a larger local model for field Python. Restart the running workstation, then continue the v0.1.x sequence in [ROADMAP.md](ROADMAP.md#after-v01).

[Operational workflows](OPERATIONS.md) · [Changelog](../CHANGELOG.md) · [Future roadmap](ROADMAP.md#after-v01)
