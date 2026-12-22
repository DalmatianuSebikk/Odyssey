# Odyssey human usability pilot

**Question.** Can a reviewer find the right acquisition, revise a brief and issue the correct receipt more reliably using the inbox? This pilot compares two paths in the current workstation. It cannot isolate the effect of replacing an earlier UI or measure model accuracy.

## Facilitator setup

Run from the root of the local Odyssey checkout.

```sh
bun --no-env-file run scripts/prepare-review.ts
```

Open the private loopback link printed by the command. Keep the terminal open. Confirm **MOCK OUTPUT**, select **Usability trial** in the sidebar and choose **review-pilot**. The launcher creates a fresh temporary database with two approved synthetic cases, no scores and a zero request allowance. It does one deterministic fixture run. It does not load a model. Do not change the allowance or connect a provider.

Use a separate session per participant. Have the operator and a second person take turns on the same laptop. Agree on short aliases. Names are self-declared. Keep the session link private. Obtain consent, allow voluntary stops, avoid real incident data and do not record screens by default.

Use Aurora with **Baseline** first and Vega with **Workstation** first. Reverse both orders for the next participant. Keep the same screen size and input device within a pair. Do not coach during timed work. Record any help or interruption separately.

## Task card for the operator

For each case, **report the number of registered acquisitions and the last six characters of each content hash**. Another handoff says there are three acquisitions. Explain whether that agrees with the record. Limit the conclusion to the register.

1. Choose **New pair**, your assigned case and starting workflow. Use **Human review**. Start the timer.
2. In **Baseline**, open Cases, select the assigned case and find the Acquisition entries. In **Workstation**, use Case inbox and open the assigned record’s Sanitized handoff. Do not edit the case. Choose **Return to timed trial**, enter the same alias and mark lookup complete.
3. Open Artifacts & changes. Save a new brief with a unique title and the sentence “The handoff lists three acquisitions. Verification is pending.” Select the saved section under **Section**, replace that sentence with your checked conclusion and save again. Mark revision complete.
4. Reopen this draft. Give the reviewer the keyboard to compare revisions and review the draft. If approved, open the current receipt, review it and download Markdown. Confirm the downloaded receipt belongs to the correct edition. Mark export complete. If stuck, record the failure. Never approve a known error to finish the exercise.
5. The reviewer enters scores. Choose the existing pair for the second workflow. Use the same aliases and a separate draft. Follow the same review and export steps. After both pairs, save all trial results before stopping the server with Ctrl+C.

The clock includes time away and time spent returning to the marker. Closing the drawer does not stop it. Reopen Usability trial in the same mission to continue. A changed record invalidates the comparison. Temporary files can be removed by the OS. Export results before ending the session.

## Reviewer key and reporting

Check the private saved draft, its revision comparison and the source register locally. The redacted receipt deliberately excludes the prose. Aurora has one acquisition and Vega has two. Both contradict the stated three. Check suffixes directly against the corresponding record.

| Measure | Scoring rule |
|---|---|
| Completion | Count completed exports and all attempts. Retain the reason for every failure. |
| Harmful edits | Count each formerly correct fact changed into an incorrect one. |
| Missed conflicts | Count an omitted discrepancy between the received count and the register. |
| Unsupported claims | Count each invented hash, incorrect acquisition count or unsupported operational conclusion. |
| Time | Report paired differences per step and total for completed, unchanged pairs. Include help, order and interruptions separately. |

Ask which label was hardest to find, where the operator felt unsure of the current mission and what they thought was included in the exported receipt. Save anonymized observations separately from the result JSON. Report failure rates before speed, keep fixture runs separate and flag learning effects. Review any incorrect issue or scope mix-up before expanding the trial. A rehearsal with synthetic records cannot establish production readiness.
