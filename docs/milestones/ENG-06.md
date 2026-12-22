# ENG-06 · Reviewed executable assessment MCP

**Scope** Owned synthetic cognitive laboratory and one reviewed first-party, read-oriented analytical MCP tool. [Plan](../plans/2026-12-21-odyssey-eng.md) · [Decision](../adr/0056-reviewed-assessment-mcp.md) · [Measurements](../BENCHMARKS.md#eng-06-reviewed-assessment-mcp).

| Package | Implementation |
|---|---|
| ENG-06.1 | Immutable server, method, version, advertisement, schema, client/server source, isolated worker and effect pins. Current engagement review and separate role grants. Informational MCP and report utilities retain their existing permissions. |
| ENG-06.2 | Real MCP stdio protocol inside the qualified ephemeral worker. Exact primary evidence input validation, strict initialize/list/call, bounded response, timeout/cancellation/cleanup, reservation accounting, independent pre-delivery validation and durable denial or failure receipts. |
| ENG-06.3 | Shipped reviewed `knowledge-pack.odyssey-mcp-assessment` method manifest and applicable reference. Exact version, content, prerequisite lineage and interpretation limits. DISCOVERY observed comparison and feature, AE-35 selected method and verified derived evidence, HAL interpretation, SAL independent criticism, CHANDRA evidence/role gates and MONOLITH durable records. |
| ENG-06.4 | Workstation exact proposal, qualified advertisement, review and revocation, per-role grant, invocation/worker receipt/response state, context participation, explicit numeric interpretations, evidence citations and reviewed report/replay. Connectivity and independent evaluation expose the same receipts. |

## Qualified workflow

1. An operator explicitly selects the reviewed MCP cognitive laboratory and confirms its plan with an immutable worker image. The setup probe exercises the fixed tool in the real qualified worker against synthetic known input. The manifest is reviewed and pinned to the engagement.
2. HAL prospectively selects a testable cookie metadata hypothesis. The owned HTTP broker acquires the three authorized responses. The existing terminal tool independently reproduces their normalized JSON.
3. HAL selects the offered `mcp.invoke` for `odyssey-assessment-cookie-metadata` / `cookie-metadata-summary` v1.0.0. CHANDRA and the ledger require the exact role, current manifest, phase or action approval and three original same-run evidence pins. The guest negotiates MCP `2025-06-18`, compares the complete advertised tool contract with its reviewed pin, then invokes one method over stdio. The adapter projects only permitted metadata fields. The server returns a structured ordered row/count summary. The host checks it against the original observations before evidence is delivered.
4. Model-authored Python still consumes the verified command result. The host checks Python against original records. DISCOVERY records the MCP comparison with derivation links. The established cognitive snapshot and forecast outcome require the full composition. HAL's final independent check binds the MCP evidence ID and hash and records its model-reported conflict/unknown counts, checked against the actual result. Invalid counts can be corrected without invoking the tool again.
5. A separately selected local SAL reviewer receives the verified result and primary evidence under its review grant. SAL has no invocation authority. Its bounded reply explicitly cites the MCP summary, reproduces the observed counts and cites primary evidence supporting its conclusion. Advisory criticism does not alter independently verified truth. HAL concludes once the approved question has been answered.
6. Reviewed report includes invocation, output verification and actual context participation counts. Replay reads durable evidence, decisions and exact reviewed Markdown/PDF without invoking a worker.

The MCP action uses one reserved action with bounded bytes. Advertisement or identity drift, malformed response, disconnect, output limit and timeout have distinct receipts. A revoked manifest or role prevents dispatch and result delivery. Unknown outcomes remain incomplete. No raw failed tool payload enters a model request. The server is a local fixed-source adapter inside the existing worker with an isolated stdio destination. The summary and Python share primary evidence and establish reproducibility of the observed metadata. The explicit `web-engagement` revision 0.3 declaration preserves the prior 0.2 terminal scope.

## Operator entry points

Open **Missions → Engagement → Reviewed MCP cognitive laboratory**. Select a pinned worker image, local HAL model and optional local SAL reviewer. The confirmation states the separate HAL invocation/read and SAL read-only review grants. The active engagement and Settings → Integrations show the fixed reviewed tool capability. Exact manifest revocation is available in the engagement workspace. Remote informational server import, report utilities and assessment execution retain distinct permissions.

Equivalent CLI command

~~~sh
bun --no-env-file run src/cli/index.ts engagement demo \
  --db /tmp/odyssey-mcp-lab.sqlite --mission eng-mcp \
  --operator local-operator --confirm-lab --mcp-lab \
  --worker-image sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 \
  --local-model qwen2.5:7b-instruct-q4_K_M \
  --local-reviewer qwen2.5:7b-instruct-q4_K_M --json
~~~

Use a fresh mission ID. The acceptance script independently evaluates the actual lineage, model usage, forecast, MCP interpretations and role-specific context receipts, then verifies reviewed Markdown/PDF replay.

~~~sh
bun --no-env-file run scripts/verify-engagement-mcp.ts \
  sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 \
  qwen2.5:7b-instruct-q4_K_M qwen2.5:7b-instruct-q4_K_M
~~~

Omit the final reviewer model to qualify HAL-only mode. In `verify-assessment-evaluation.ts`, E5 selects the MCP cognitive laboratory and E6 also selects SAL. See the [benchmark record](../BENCHMARKS.md#eng-06-reviewed-assessment-mcp) for measured results. Qualification covers this controlled tool, worker and synthetic domain. General external server execution and live targets require separate effect, destination and disclosure qualification.
