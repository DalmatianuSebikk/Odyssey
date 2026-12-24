# STATUS

_2026-12-24 · Odyssey v0.1.1 — field surveys on the configured model_

**Milestone:** v0.1.1: an authorized field survey reasons on an installed local model or on the HAL provider the operator configured ([ADR 0085](adr/0085-field-surveys-on-the-configured-provider.md), amending ADR 0066). Stage 2 of `docs/plans/2026-12-24-v0.1.1-guardrail-softening.md`. Tagged `v0.1.1` locally; not pushed.

**Completed work**
- Desk `fieldOptions.provider` builds the provider runtime; the contract pins `providerData` (`local-only` or `configured-provider`); the ledger reserves one model request per step without inventory or model pin; CHANDRA admits `derived-target-evidence` to the configured provider host; the adapter's loopback rule is gone and the transport gate decides egress.
- CLI: `--local-model` and `--authorization` optional; the provider is resolved at creation and at every dispatch. Workstation card: local model optional.

**Active task:** none. Next releases, one 0.1.X each: Stage 1 (one-command start), scope, execution, model loop. **Do not push until told.**

**Relevant files:** `src/harness/engagement-desk.ts`, `src/hal/provider/{adapter,assessment-menu}.ts`, `src/chandra/supervisor.ts`, `src/contracts/engagement.ts`, `src/monolith/engagement.ts`, `src/cli/main.ts`, `src/web/workflow-proposal.ts`, `docs/OPERATIONS.md`.

**Validation:** `bun check`: no type errors in 595 files. `bun test`: 2,145 passed, 26,400 assertions across 214 files, 0 failed. `python3 -B scripts/verify-release.py`: passed (source `sha256:7065f537…`, two identical builds, compiled and standalone version parity). Offline only: a scripted provider and target; no live survey against a remote provider or a non-loopback target.

**Blockers / open items:** mission chat in a mission that has an engagement is still withheld from the provider (`src/harness/runner.ts` `engagementProviderBlocked`, left for the model-loop stage); `advance` needs the same `--hal-profile` flags as `create` unless `.odyssey/hal.json` sets `defaultProfile`; README, SECURITY, MVP, ROADMAP, INSTALL and ARCHITECTURE still name v0.1.0, and `docs/MVP.md` still says derived data is restricted to the loopback model; carried over: robots rules apply only to an observed `robots.txt`; the 27B local build exhausts its 1,536-token output budget; no second local provider ADR.

**Next action:** on the operator's word, push `main` and `v0.1.1`; then begin Stage 1.

See [OPERATIONS](OPERATIONS.md), [CHANGELOG](../CHANGELOG.md) and [ROADMAP](ROADMAP.md).
