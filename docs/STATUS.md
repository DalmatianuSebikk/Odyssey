# Status

_2026-12-25 · Post-`v0.1.1` Pushed to `origin/main`: Bayesian + CVSS v3.1 Triage Gate, Shared MONOLITH Surface & Surgical Exclusion Ledger, Async SAL Verification Queue, Persistent Worker `site-packages` Fix & Prompt-Cache Optimization_

**Milestone.** Above `v0.1.1` (`fb77374` + `7b5cb3f`), implemented, verified, and pushed to `origin/main`: deterministic Bayesian + FIRST.org CVSS v3.1 finding triage, shared MONOLITH Surface & Surgical Exclusion Ledger across Chat and Field-Web, Asynchronous SAL Verification Queue, persistent Docker worker Python `site-packages`/`PYTHONPATH` fix, false-exclusion regex fix, and cross-turn + intra-turn prompt-cache preservation.

**Completed work**
- **Bayesian + FIRST.org CVSS v3.1 Triage Gate & Parser Fix (`src/reasoning/{cvss,finding-triage,index}.ts`, `src/harness/mission-methodology.ts`)**:
  - Connected `BAYES_SEQUENTIAL_UPDATE`, `SCORE_DATASET` (Brier loss), and exact FIRST.org CVSS v3.1 Base Score (`roundupCvss31`, `parseCvss31Vector`, `calculateCvss31BaseScore`, `estimateFindingCvss31`) to both Chat and Field-Web.
  - Deterministically caps public commercial/offer/pricing pages to `info`, Login/Registration CSRF without high-impact state change to `CVSS 3.1 (Low)`, unverified high-impact claims without PoC to `info`, and cosmetic/404 noise to `info`.
  - Fixed Markdown heading parser so administrative sections (`Unconfirmed Hypotheses`, `Tested & Clean`, `Coverage Ledger`, `By-Design`) are never parsed as findings, stripped model-forged triage blocks, and clarified that proven technical vulnerabilities on training apps are real findings.
- **Shared Surface & Surgical Exclusion Ledger + Async SAL Verification Queue (`src/contracts/{surface-ledger,sal-queue,index}.ts`, `src/monolith/store.ts`, `src/sal/{review-queue,index}.ts`, `src/harness/{runner,runtime-awareness,field-web-cognition,field-web-workflow}.ts`, `src/mcp/operational-tools.ts`, `src/cli/main.ts`, `src/web/inspect.ts`)**:
  - Added additive SQLite tables `mission_exclusions`, `mission_surface_entries`, and `sal_review_queue`.
  - Enforces EN/RO surgical exclusions deterministically (fixing false capture on `"Non-Excluded Traversal"` / `"input fields"`), auto-ingests sitemaps/forms/inputs, and drains queued unverified findings/hypotheses in true parallel (separate SAL model) or idle-window (shared provider, yielding cleanly on active HAL turns).
- **Worker & Prompt-Cache Token Optimization (`src/execution/python-worker.ts`, `src/harness/runner.ts`, `src/hal/provider/{report-tools,adapter}.ts`, `src/harness/mission-methodology.ts`)**:
  - Removed `-I -S` on `SESSION_EXEC_RUNNER` child Python (matching disposable worker semantics) so pre-installed `requests`/`bs4` and `PYTHONPATH=/odyssey-tools/py` import on Call #1 (eliminating 9 failed runs + redundant `pip install` calls).
  - Moved dynamic `scopeFrame` / Surface Ledger / SAL Queue out of `systemPrompt` into the volatile tail of the current operator message so `systemPrompt` stays 100% static across turns.
  - Made multi-round tool transcripts strictly append-only (`boundToolMessagesAtEntry`, bounding `> 6 KiB` outputs once at creation without mutating prior rounds) and added Python batching discipline (`requests.Session()`, 2–4 batch probes/turn).

**Active task.** None (`main` synced with `origin/main`).

**Validation.** `bun check`: **0 errors in 626 files**. `bun test` (77 files incl. `surface-ledger-and-triage.test.ts`, `caveman.test.ts`, `python-worker.test.ts`, `harness/`, `reasoning/`, `hal/`, `monolith/`, `web/`, operational/cybermes/redteam/chat-consistency): **905 pass, 0 fail** (12,089 assertions).

**Next action.** Restart `odyssey serve` tonight to verify lower uncached input tokens, higher prompt-cache hit rate, working `requests`/`bs4` on Call #1, CVSS v3.1 triage, and Async SAL Queue live.
