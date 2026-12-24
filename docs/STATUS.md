# Status

_2026-12-24 · Odyssey v0.3.0 — worker network, shell commands and whole pages_

**Milestone.** v0.3.0 released on local `main` (release commit above `6510a28`); tag `v0.3.0` created locally. Not pushed: `origin/main` is at `e77112d`.

**Completed this release**, each as its own commit with a green suite ([ADR 0092](adr/0092-worker-network-shell-and-plan-limits.md) to [ADR 0097](adr/0097-chat-turn-completes-on-its-terminal-frame.md)):

- `098e413` A worker job with no declared scope runs on Docker's default network; a job may be one shell line; limits follow the plan.
- `67a9701` `shell.run`: one shell line inside the qualified worker, from a survey's `command` choice and from chat.
- `c2356fb` Stored pages keep up to 256 KiB of text; a step shows a view sized to the reasoner's declared context window.
- `8ab95ef` A `request-<n>` choice per declared origin for free-form requests; 64 offers.
- `cdf2d34` `odyssey_advisory_search` searches NVD by keyword and OSV by package.
- `6510a28` A chat turn ends on its `done` frame; a stream that delivers nothing for 30 s is abandoned with diagnostics.

**Active task.** None.

**Relevant files.** `src/execution/{python-worker,egress-proxy}.ts`, `src/contracts/{field-web,assessment-action}.ts`, `src/harness/{engagement-workflow,field-web-workflow}.ts`, `src/chandra/{policy,assessment-policy}.ts`, `src/mcp/operational-tools.ts`, `src/knowledge/public-advisories.ts`, `src/web/static/{chat-stream,app}.js`, [CHANGELOG.md](../CHANGELOG.md), [OPERATIONS.md](OPERATIONS.md).

**Validation.** `bun check`: no type errors in 608 files. `bun test`: 2,217 pass, 0 fail, 223 files. `python3 -B scripts/verify-release.py`: exit 0 on version 0.3.0; fingerprints are in the CHANGELOG. Real Docker measurements: [BENCHMARKS.md](BENCHMARKS.md#v030-worker-network-shell-and-commands).

**Open items.** Verification is offline with scripted models and loopback targets; no survey ran against a remote provider or target. The field trigger of the chat freeze is unobserved; the page now completes on `done` or reports a stall. A command's stdout and stderr both return to the model. HTTPS tunnels are opaque to method and path rules. `network.scan` and `credential.collect` stay forbidden; no advisory search runs from inside a survey's steps. A built-in provider profile declares no context window. A laboratory exact-action suspension cannot be resumed.

**Next action.** Restart the workstation to load the release. Push `main` and the tags only on the operator's word.
