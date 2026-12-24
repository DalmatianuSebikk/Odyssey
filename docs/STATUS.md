# Status

_2026-12-25 · Post-`v0.1.1`: Persistent Docker Session `output-limit` Fix, Auto `/odyssey-tools/py`, 32 KiB Python Output & 2-Call Repair Batch + 16k Anthropic Fallback + Explicit Tool Diagnostics + Failed Chat Preservation + Harness Call-Reduction (#1/#2/#4) + HTTP 429 Backoff + Chat Evidence + SAL Status + Mission Methodologies + Live MCP Health UI (local commits above `fb77374`, not pushed)_

**Milestone.** Above published `v0.1.1` (`fb77374`), fixed `output-limit` wiping installed pip packages in the persistent mission Docker container, auto-injected `/odyssey-tools/py` into `sys.path`, doubled default Python output headroom to 32 KiB, and allowed 2-call companion repair batches (`odyssey_command` + `odyssey_python`).

**Completed work**
- **Docker Session & Python Repair Hardening (`src/execution/python-worker.ts`, `src/mcp/operational-tools.ts`)**:
  - Kept the persistent mission container alive on `output-limit` (only recycling on `timed-out`, `cancelled`, `worker-error`) so `/odyssey-tools/py` packages (e.g. `httpx`) and `/tmp` artifacts survive output-limit retries.
  - Auto-prepended `/odyssey-tools/py` to `sys.path` in both `odyssey_python` entrypoints (`script` and `analyze`).
  - Raised default `odyssey_python` `maxOutputBytes` to `32768` (32 KiB) and allowed 2-call paired companion repair batches during worker repair.
- **Prior post-`v0.1.1` local commits**: `287d2a1` (16k Anthropic fallback + explicit tool failure diagnostics), `230aa97` (Anthropic unsigned `thinking`), `5391754`, `afabcd4` (sanitized provider error code/message), `c9143c8` (failed chat preservation), `b4e7688` (harness call-reduction #1/#2/#4), `0e993cb` (HTTP 429 backoff), `a43a01a` (`/save-evidence` backfill), `41a3b8f` (auto chat evidence + interactive scope + SAL status), `4b2ba68` (mission-family methodologies), `308ca89`, `11e328d`, `35d6bc8`.

**Active task.** None (committed locally above `v0.1.1`, not pushed per operator request).

**Validation.** `bun check`: 0 errors in 620 files. `bun test test/integration/operational-chat.test.ts test/execution/python-worker.test.ts test/hal/`: **208 pass, 0 fail** (1,347 assertions, 11 files).

**Next action.** Restart `odyssey serve` to apply all fixes. Push only when operator requests.
