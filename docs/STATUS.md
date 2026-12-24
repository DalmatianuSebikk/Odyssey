_2026-12-24 · Odyssey v0.2.0 — operator-started surveys_

**Milestone:** v0.2.0: an operator starts a field survey by naming the origin; the survey sends the methods its depth permits, runs Python that reaches only the declared origins with the image's tools, runs without per-command approval and shows a live mission report. Stages 1 and 3–5 of `docs/plans/2026-12-24-v0.1.1-guardrail-softening.md`; ADR 0086–0091. Tagged `v0.2.0` locally; not pushed.

**Completed work**
- Chat offers every granted tool on every turn (`6d88eef`).
- `odyssey engagement start <origin>` and the workstation Start panel replace the approval card (`b156352`).
- A private Docker network and allowlist proxy for a survey's scripts (`ca620d5`).
- Tool inventory (curl, requests, beautifulsoup4, sqlmap, ffuf, dirb) and raised worker limits (`8145936`).
- The phase approved at start covers every action; chat Python is granted per session (`bee9a1b`).
- Methods, forms and headers by depth; robots advisory; rates 120 and 240 (`a891ebb`).
- 1,000 actions and steps, twelve hours, ten-failure limit, mission report each step, chat follows the pinned data flow (`2ee06f9`).
- Release docs: CHANGELOG, ADRs 0086–0091, OPERATIONS, CODEMAP, README, MVP, BENCHMARKS.

**Active task:** none.

**Relevant files:** `src/harness/{engagement-desk,engagement-workflow,field-web-workflow,runner}.ts`, `src/contracts/{field-web,worker-tools,mission-report,engagement}.ts`, `src/execution/{egress-proxy,python-worker,field-web-executor}.ts`, `src/chandra/{policy,supervisor}.ts`, `src/hal/provider/{assessment-menu,field-web-menu}.ts`, `src/web/field-start.ts`, `scripts/security-worker/Dockerfile`, `docs/OPERATIONS.md`.

**Validation:** `bun check`: no type errors in 603 files. `bun test`: 2,181 passed across 218 files. `python3 -B scripts/verify-release.py`: exit 0 on version 0.2.0 (fingerprints in the CHANGELOG). Real Docker on this machine: qualification with the egress canary, one proxy job and one tools job against loopback servers (`docs/BENCHMARKS.md`).

**Blockers / open items:** no live survey against a remote provider or a non-loopback target was run. HTTPS tunnels are opaque to the proxy's method and path rules. A laboratory engagement suspended for an exact-action approval cannot be resumed. The mission report is the model's interpretation. Plan items not implemented: 256 KiB bodies to the model, 64 offers and free-form path proposals, the inventory's larger worker limits, tools installed inside a running worker, the `command.run`, `network.scan` and `exploit.exec` capabilities, keyword advisory searches, a 16 MiB provider response cap. No code review was run.

**Next action:** rebuild `odyssey/security-worker:local` and restart the workstation. On the operator's word, push `main` and `v0.2.0`; until then nothing is pushed.
