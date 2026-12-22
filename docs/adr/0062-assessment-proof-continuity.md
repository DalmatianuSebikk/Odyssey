# 0062 · Current verification and immutable assessment history

Accepted 2026-12-22. Extends [0061](0061-reviewed-autonomous-offline-control.md).

A historical decision remains evidence of what happened. Current verification also depends on the latest mission revision, active review holds and the exact execution environment.

- A new verified edition requires an accepted verification against the current supported revision. Approval checks mission state under the writer lock. The approval audit binds the structured report digest, renderer version, reviewer, time and both exports. Older editions require exact deterministic reproduction of the exports.
- Python, command and MCP must agree on image, environment, runtime and interpreter. An existing sealed assessment prevents standalone replacement. A second explicit review may link the first deterministic edition to a later proof. Retention covers both. Old receipts without runtime pins cannot supply current autonomous qualification.
- Version 2 records named states alongside the nine digests. HAL and SAL receive bounded counts and separate citations. The offline ledger stays separate from ordinary mission learning. Unscored forecasts remain unscored.
- Reuse reads only within a desk transaction or between synchronous checks in a single replay. Refresh after asynchronous work and verify the proof again under the final transaction. Matched model comparisons require scoped inventory and weight records for each applicable consumer.

[Regression results](../BENCHMARKS.md#assessment-integrity-and-replay)
