# M5.20, M5.25, M5.28 and M5.29 · Local evidence review

18 December 2026 · [Plan](M5-connected-investigations.md) · [Decision](../adr/0032-case-evidence-checks.md) · [Results](../BENCHMARKS.md#stage-1-qwen4-recheck)

## Operator walkthrough

1. Select the mission and open **Cases**. Create a case with its authorized JSON evidence and, where applicable, a linked assessment. Use two distinct acquisitions for a comparison.
2. Enter `/checks` or open **Evidence checks** in the workstation. Select the review mode. Changing it invalidates a prior snapshot approval. The laboratory, individual and collaborative modes use existing approved informational resources. Frozen replay is for inspecting recorded decisions and reports.
3. Choose a case, a primary record and an optional second record. Enter a top-level field name and the proposed text, boolean or integer. For a list of safe integers select **Total of integer list** and an integer expectation. **Require both records** tests agreement. State who is checking the fact and why.
4. Start with **Show request**. A complete primary fact needs no additional read. Missing data can produce a request, a denied read, a budget stop or an unresolved gap. If a second record is needed, repeat the check on the refreshed snapshot with **Allow one additional read** or **Deny read**. Authorization is single-use. The control returns to asking after an edit.
5. Inspect current checks, references and review history. A contradiction or unresolved request reopens the case and holds the linked result. Resolve it by supplying the required evidence or correcting the underlying case and checking again. Review of the overall case stays separate. A confirmed field does not override other holds.
6. Use `/mission` to inspect and explicitly attach a current preview to a new conversation. Repeat in another conversation. Open **Timeline**, **Evidence**, **Resources** and **Report** to compare records, omissions and usage. Review a new report snapshot after any change. Private reports include check metadata, field names, references and hashes. Actor and reason remain in the scoped case history. Redacted summaries include unresolved counts only for these checks.

## Implementation and verification

| Milestone | Product path | Tested behavior |
| --- | --- | --- |
| M5.20 | Mode selection in the workstation, scoped MONOLITH receipts, provider and informational MCP dispatch gates | Mode change rejects stale approval. In-process MCP fixtures exercise the three active modes. Replay blocks new calls through this path. |
| M5.25 | AE-35 selection in typed HAL chat and case review, optional collection index hints, mission handoff and assessment history | Required, sufficient, denied, conflicting, exhausted and unavailable records. The chat host supplies the approved read. The workstation reads only pinned records. |
| M5.28 | MONOLITH history, professional cases, mission projection, explicit cross-conversation preview and reporting | Reopen after SQLite restart, stale dependent references, same-mission case separation, historical receipts and independent holds. |
| M5.29 | Closed response grammar, declared checks, integer totals, comparison holds, correction review and prior-answer checks | Extra text rejected, prediction separated from support, held decision repaired, unrelated change rejected. Source independence remains a separate dependency and review question. |

The browser check exercises a real local fixture server and an isolated Chromium window. The model benchmark measures the opt-in typed chat path. It does not measure operator time, autonomous discovery of case fields, multi-user identity enforcement or real external services. Stage 2 integrations, M6 and M7 remain separate. See the [original plan](M5-connected-investigations.md) for promotion criteria.
