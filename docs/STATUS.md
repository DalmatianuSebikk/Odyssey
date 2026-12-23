# Development status

**2026-12-23 · Odyssey v0.1.0 public source MVP.**

**Milestone.** Public source MVP: LEARN-01–12, CTX-01–09, MCP-01–15, MAINT-01–12, the foundational M milestones, M5 local case workflows and ENG-01–15 assessment profiles ([milestone index](milestones/README.md) · [capability guide](MVP.md)).

**Completed work.**

- Authorized read-only field web surveys: pinned origins, CHANDRA target egress, local model only, derived redacted report ([ADR 0066](adr/0066-field-web-engagement.md)).
- Isolated Python analysis inside live field missions ([ADR 0081](adr/0081-field-web-isolated-python.md)), `69a0741`; `engagement verify-report` and the loopback qualification script in `8b132a5`.
- Field survey step menu ([ADR 0082](adr/0082-field-step-menu.md)), `f45acbe` to `c00e52e` plus its documentation commit: each field step offers at most 16 listed choices (script choices, origin root, `robots.txt`, `sitemap.xml`, the standard sensitive locations `/.env`, `/.git/HEAD`, `/.htaccess`, `/.DS_Store`, in-scope links); the free-form field prompt is removed. Measurement added four host rules: a single-quote authoring example, Markdown fence stripping, `done` withheld while a saved program never ran, a stray `source` ignored.
- Stored field report totals verification in Docker ([ADR 0080](adr/0080-field-report-verification.md)), from the workstation and the terminal.
- Local worker discovery ([ADR 0078](adr/0078-local-worker-discovery.md)), chat management ([ADR 0079](adr/0079-chat-management.md)), operator-approved workflow proposals ([ADR 0076](adr/0076-operator-approved-workflow-proposals.md)), harness awareness and operational chat ([ADR 0074](adr/0074-operational-exploration.md)). Measurements are in the [benchmark record](BENCHMARKS.md).

**Active task.** None in progress. The step menu work and the local model comparison are committed on `main` and pushed to GitHub.

**Relevant files.** `src/hal/provider/{field-web-menu,assessment-menu}.ts`, `src/harness/field-web-workflow.ts`, `scripts/{verify-field-python,benchmark-field-menu-model}.ts`, `docs/results/eng15-field-*.json`; tests `test/hal/field-web-step.test.ts`, `test/harness/{field-web-workflow,engagement-workflow-field}.test.ts`.

**Validation.** `bun check`: no type errors in 594 files. `bun test`: 2,123 pass, 0 fail, 213 files (nothing under `src/` or `test/` changed since). Real Docker worker on an owned loopback target: `scripts/verify-field-python.ts --owned-loopback` passed. Three installed models on the same two objectives: the 7B model saved and ran a correct program in two of two runs of the first objective and none of two of the second; a 27B thinking build timed out on 12 of 17 steps and saved none; a Qwen4 35B-A3B 2-bit lab build served outside Ollama saved and ran one in four of four runs, three completed ([measurements](BENCHMARKS.md#other-local-models-on-the-field-menu)).

**Blockers.** None. Open: field missions admit only Ollama-inventory models, so the lab build needs a reviewed second local provider (an ADR); the menu cannot re-run an unchanged program over new evidence, and `review` stays open while an objective's script has not run; the 27B build ignores Ollama's `think` switch under the fixed 120 s step timeout; robots rules apply only to an observed `robots.txt`, which the model may skip acquiring; networked scanner integration, broader local-model planning, the supervised external field run, signed distribution and supported-host CI/recovery.

**Next action.** Decide whether field missions may use a reviewed loopback MLX server and whether the host must acquire `robots.txt` before other paths (an ADR). Restart the running workstation, then continue the v0.1.x sequence in [ROADMAP.md](ROADMAP.md#after-v01).

[Operational workflows](OPERATIONS.md) · [Changelog](../CHANGELOG.md) · [Future roadmap](ROADMAP.md#after-v01)
