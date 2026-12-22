# M5.11–M5.19 · Source participation and matched evaluation

17 December 2026 · [Roadmap](../ROADMAP-V0.3.md) · [Decision](../adr/0027-source-participation.md) · [Results](../BENCHMARKS.md#offline-source-diagnostic)

## Dated record follow-up

With a selected knowledge pack, use the [scoped record syntax](../adr/0029-scoped-source-verification.md) for a dated decision. The chat compiler keeps the supplied evidence order from affecting source selection. A failed verification withholds the response before it becomes conversation history. The [Qwen4 comparison](../BENCHMARKS.md#qwen4-record-review) scores raw replies under the original protocol and audits this refusal behavior separately.

## Conflict and revision follow-up

See [ADR 0028](../adr/0028-conflict-and-revision-review.md) and the [paired reruns](../BENCHMARKS.md#conflict-and-revision-investigation). Requested sources now precede optional history in the budget. A relevant incomplete comparison or empty selection stops the turn. Extra material remains available in a separate field. Linked history is withheld while its answer is held for review.

Use `bun --no-env-file run verify:interop --transfer` for the second dry plan. Append `--confirm-local` only for local inference. The workstation retains strict scoring and separately shows exact values, accepting equivalent unsigned JSON integers. Older reports have only the strict score. The transfer schedule contains eight scenarios including a source-order reversal of the first question.

## Use the workstation

1. Select an existing mission with a recorded run and open **Workstation → Sources** or type `/sources`. The panel loads local data. Review current registration separately from past context counts.
2. Select the run whose domain and question apply. Check the reviewed reference option for eligible skills, knowledge packs and active mission packages. Optionally select one approved informational URI. Approve for the next message. This permits supplying the selected data to the configured model. Remove the choice in the composer to cancel.
3. Ask the question in that conversation. The interface clears the choice after submission or a scope switch. Open Sources again for counts, limitations and the selected IDs, versions, content hashes, reasons and omissions. **Context** retains individual assessment snapshots. **Resources** reports provider usage separately from estimated units.
4. Under **Matched source diagnostic**, open a local JSON report from the command below. The browser checks the paired schedule and recomputes comparisons from rows. Reports are self-reported, unsigned and separate from mission evidence. They are never uploaded.

## Delivery and limits

| Milestone | What runs |
| --- | --- |
| M5.11 | Inventory of installed extensions, mission packages and historical source IDs. Shows HAL, SAL, chat, calculation, history and review activity. Metadata plugins have no executable role. |
| M5.12 | One-turn scoped chat uses the existing catalogue, signed references, section selection and an optional CHANDRA-gated informational read. HAL and SAL retain separate budgets. |
| M5.13 | Generic chat references can be omitted on a positive topic match. Domain-specific records, explicit informational reads, signed records and competing mentions remain eligible. The selector falls back to ordinary ranking if it lacks a positive match. |
| M5.14 | Verify content, collection identity, MCP configuration bytes and response URI. Check consumer editions and catalogue changes before accepting an answer. |
| M5.15 | Tests cover conflicting IDs, contradictory text, changed editions, withdrawal during generation, missing sources and partial delivery. |
| M5.16 | Compare selected context with direct, all annotated, and three leave-one-type-out conditions. Score exact answers and paired reversals. |
| M5.17 | Skip informational reads when even mandatory hash framing cannot fit. Chat prioritizes the question and history. Compact rendering retains the reference ID, type, title, text, limitations and applicable section ID. |
| M5.18 | Sources shows compiled counts, units, successful assessment request participation, omissions, failed or unmatched reads and local file comparisons. |
| M5.19 | Reproducible dry schedule and optional pinned local inference on fictional records. |

An unmatched read has no corresponding run, resource ID and digest in the retained contexts. It may have been a manual inspection. Repeated reads of identical bytes in one run cannot be individually attributed. Omitted units are estimates over candidate records. They are not a provider bill. Stored chat can still contain the model's answer about a reference.

## Reproduce the diagnostic

Use fresh output paths. The first command performs no inference. The second explicitly requests 96 local generations from the pinned Qwen 2.5 7B on loopback port 11439. Start only with an isolated local instance and the verified model already available. No hosted flag is accepted.

```sh
bun --no-env-file run verify:interop > plan.json
bun --no-env-file run verify:interop --confirm-local > local.json
```

Check that the plan hashes match. The eight fictional questions include an unresolved conflict, absent detail, revised record, irrelevant instruction and a two-record lookup. The same set is repeated in reverse arm order. The direct condition supplies all facts as plain records. The other conditions use the actual chat source compiler with synthetic typed records. Individual removals happen after selection. The MCP data in this diagnostic is a synthetic record. Separate in-process MCP, mocked HAL/SAL and browser tests cover actual transport and persistence.

An incomplete, malformed or wrong answer scores zero. A transport failure stops the run and leaves no complete report. Missing token categories remain unknown. No answer key is provided to the reader. These are development controls and cannot establish general cognition gains on independent cases. The six [mission-v1](M3.6.md) arms remain a different offline study.
