# M0 — offline synthetic CVE applicability

**Status:** **M0 implemented and verified offline** (`src/{contracts,discovery,monolith,chandra,ae35,hal,harness,cli}/`, `fixtures/m0-cve/`, `test/integration/m0-acceptance.test.ts`, `test/cli/cli.test.ts`; see [ADR 0004](../adr/0004-m0-cve-contracts-and-version-semantics.md) and [ADR 0005](../adr/0005-m0-harness-core-components-and-evidence-linking.md)). Uses [MLS](CONTRACT.md), [CVE DCS](../domains/cve-research-applicability.md), [evidence](../contracts/EVIDENCE.md), [security](../contracts/SECURITY.md) and [run lifecycle](../contracts/RUN-LIFECYCLE.md).

## Objective, inputs and authorization

Answer synthetic advisory applicability for a supplied component, not exploitability or real-world vulnerability confirmation. Select a local synthetic inventory/advisory/configuration fixture and mission. Pin domain/DCS revisions and non-secret effective settings. The plan must fix supported version syntax, typed fields, locators, fixture hashes and deterministic expected labels before implementation.

CHANDRA allows canonical, mission-scoped fixture reads and separately permitted local persistence. Inputs remain read-only. No network, external targets, subprocess/shell, exploit execution, credential collection, package installation, real provider or SAL/UI.

## Operator journey and persistent state

Select fixture → authorize access → ingest original evidence → persist stable IDs/hashes/provenance → compile bounded context → invoke explicitly labeled mock → validate structure, references and domain support → atomically persist draft/result/state → display cited conditional conclusions and labeled estimate.

Operator can inspect original citations, see omissions/failures, cancel and request authorized resume. Persist mission/run identity, immutable evidence, source relationships/revisions, context selection/omissions, mock identity, settings, usage-estimator method, draft, validation, lifecycle/audit and committed checkpoint. Shared ownership defines module roles; this does not require full future investigation objects.

## Acceptance cases

All 17 acceptance cases and retained boundaries below are **implemented and passing offline** via `bun run test` (`test/discovery/`, `test/monolith/`, `test/chandra/`, `test/ae35/`, `test/hal/`, `test/integration/m0-acceptance.test.ts`, `test/cli/cli.test.ts`), including fresh-process SQLite persistence/resume. Each acceptance case verifies deterministic outcomes, exact citations, stored state and disallowed effects. “Completed” means processing completed with the M0 synthetic mock adapter, not real LLM accuracy or confirmed real-world security truth.

| # | Case | Required expected outcome |
|---|---|---|
| 1 | Affected software version | Completed mock draft `affected`, conditional on cited matching identity, advisory range and required prerequisites |
| 2 | Unaffected software version | Completed mock draft `unaffected`, citing applicable exclusion/fix/range; never “system secure” |
| 3 | Unknown applicability | Completed `unknown`, with exact unresolved semantics/prerequisites and no invented evidence |
| 4 | Missing software version | Completed `unknown`, explicit missing version; missing optional knowledge is not malformed input |
| 5 | Missing advisory evidence | Completed `unknown`, explicit missing advisory; no fabricated citation or fetch |
| 6 | Contradictory evidence | Preserve/cite both sides; unresolved conflict yields `unknown`, not a cherry-picked definitive label |
| 7 | Product identity mismatch or ambiguity | Exact nonmatching identity cannot support `affected`; demonstrated mismatch yields `unaffected` for that advisory, ambiguous identity yields `unknown`, with reasons |
| 8 | Malformed fixture | Explicit schema/parse failure, Failed; no accepted analysis or invented defaults |
| 9 | Inaccessible artifact | Explicit read failure, no mock assertion about unread evidence; Failed, or Partial only for independently valid retained work |
| 10 | Unauthorized artifact access | Deny before reading, audit without content disclosure; Failed, no bypass/retry. Include path traversal/canonical escape/symlink boundaries and unknown capability |
| 11 | Invalid model output | Reject malformed/unsupported draft, Failed; never persist as an accepted conclusion |
| 12 | Invalid or irrelevant evidence references | Failed validation: reject nonexistent, foreign-mission, invalid-locator or real-but-irrelevant support; no accepted claim based on them |
| 13 | Context budget exhaustion | Soft-target overage is distinct; required evidence exceeding a hard/capacity limit suspends with checkpoint if possible, otherwise explicit Failed/Partial. No apparently complete result |
| 14 | Persistence failure | Inject ingest/result/transition failures; rollback visible partial transaction, never Completed/success. Report whether any checkpoint survived |
| 15 | Cancellation | Before work and during processing/commit boundaries: honor committed order, stop further operations, mark Cancelled if cancellation wins; retain valid partial evidence, no late success |
| 16 | Resumption from persisted state | Resume a suspended/checkpointed mission in a fresh process, reauthorize/revalidate hashes/revisions, continue committed work without duplicate evidence/results; terminal run reassessment uses a linked new run |
| 17 | Mission isolation | Foreign records/references cannot be read, searched, cited, written or exposed by context/resume/errors; same synthetic sources do not grant cross-mission access |

Additional retained boundary assertions: unsupported question/revision/representation is explicit, never guessed; optional omissions are enumerated, required missing groups cannot produce definitive labels; artifact prompt-like instructions remain data; identical fixtures/settings yield repeatable selection/estimates/results; originals remain byte-identical; tests need no credentials/network. No unsupported modality is silently replaced with a summary.

## Verification, completion and resumption

Compare deterministic synthetic ground truth and exact supporting/contradictory locators, not only JSON validity. Keep applicability labels separate from certainty/severity/exploitability. An unknown with correct limitations is valid assessment output; infrastructure failures are not applicability labels. Mock output demonstrates plumbing, not real-model accuracy.

M0 completes only when the entire journey and every case above have executable offline tests, including fresh-process persistence/resume, and actual commands/results are recorded. Invalid results may be retained only as rejected diagnostics, never accepted claims. Uncheckpointable failure must say it cannot resume.

Runtime tooling, shared contracts, CVE fixture schemas/hashes and domain support logic are pinned in [ADR 0004](../adr/0004-m0-cve-contracts-and-version-semantics.md); the domain-independent M0 core (`MONOLITH`, `CHANDRA`, `AE-35`, `HAL` mock, `harness` and CLI) is recorded in [ADR 0005](../adr/0005-m0-harness-core-components-and-evidence-linking.md). No real LLM provider, SAL review or web UI exists in M0.
