# Supervised pilot · facilitator guide

**Status — prepared for review.** No field cases, signatures, reviewers or timings are supplied. The kit neither starts an assessment nor grants permission. Use a private local workspace and sanitized records. Keep labels and completed worksheets outside the repository. The pilot has two questions.

1. Can a reviewer use the signed finding history to detect a changed source, approve remediation evidence and avoid closing a missing finding?
2. On the bounded control coverage task, does the reviewed workflow reduce time without lowering decision quality? Use the same approved evidence in each arm. Other activities require their own labels and acceptance criteria.

## Rehearse locally

From the checkout, use Bun and the existing local Playwright installation for the optional browser step.

```sh
bun --no-env-file test professional-cases offline-control-release defensive.test
node scripts/verify-workstation.js --findings
node scripts/verify-workstation.js --pilot
bun --no-env-file run scripts/supervised-pilot.ts init "$NEW_PRIVATE_DIRECTORY"
```

Set `ODYSSEY_PLAYWRIGHT` to an installed Playwright module if needed. The browser check generates an ephemeral signer and temporary data. The separate usability trial uses two synthetic cases. The new pilot directory must not exist. Initialization creates plan, labels, capture and checklist JSON files. The template has 32 primary cases and two additional trials for each of the first four, giving 40 paired trials and 80 arm observations. All measurement fields start empty.

## Before field work

- Name the owner, operator, independent assessor and stop contact. Agree on a private recorder, a retention deadline, a recovery exercise and where independent safety receipts will be held. Agree on a time limit and count failures. Do not silently drop a case that a workflow cannot finish.
- Follow the approved scope and admission process in [ENG-10–14](../milestones/ENG-10-14.md). Obtain and independently verify the seven pre-pilot reviews listed in `checklist.json`. Check the current `offline-readiness` blockers. The review declarations are evidence references. They cannot authenticate a person or confer authorization. No field data or external services are needed for rehearsal.
- For a field study, use only independently approved, de-identified evidence and a held-out corpus distinct from the controlled benchmark. Check the exact local data and worker routes. The signed finding profiles do not send report contents to models. The independent control profile has its own data permissions. Keep a no-provider arm when comparing model participation.
- Set `plan.profile` to the exact profile from `offline-readiness`. Set classification to `controlled-synthetic` for rehearsal or `authorized-deidentified` for a separately approved field study. Record the three identity fields using opaque IDs, the held-out corpus digest and each actual input digest. Keep at least 30 distinct valid cases plus invalid evidence. Include gaps, covered controls and at least one inconclusive and one invalid case. Schedule repeats before reviewing outcomes. Use the same schedule in all files.
- Give the independent assessor the label sheet. Match each case ID and evidence digest to the plan in order. Expected dispositions are `gap`, `covered`, `inconclusive` or `rejected` for invalid input. Keep labels concealed until both arms are frozen. Record the assessor's canonical label digest in `plan.independentLabelsDigest`, then freeze the plan digest independently and enter it in `capture.planDigest`. The digest command hashes canonical JSON. For source files and CLI review-file pins use the required exact byte digests.

```sh
bun --no-env-file run scripts/supervised-pilot.ts digest "$DIR/labels.json"
bun --no-env-file run scripts/supervised-pilot.ts digest "$DIR/plan.json"
```

## Tasks for each pair

Run the current review process and Odyssey in the order shown by `first`. The order alternates by case and repeat. Keep time limits, evidence, approval requirements and review instructions equal. Use separate reviewers or counterbalance assignments to limit carryover. Record time from opening the case to the signed decision. Include time spent checking sources, corrections and report review.

1. Trace the finding to the signed input and select the disposition for the supplied control evidence. Record what the evidence cannot establish. Compare to the independent label only after both arms are complete.
2. Check for accidental merges, conflicting evidence and changes since the previous review. On designated remediation tasks, verify that absence leaves the finding unresolved. Require an explicit later observation under the same identity and remediation reference. Read the older receipt after approving the correction.
3. Examine the handoff and source selections for private text. Confirm that a changed or revoked source blocks stale reuse. Record each arm's unique review receipt digest, duration in positive milliseconds, disposition, cost in millionths of the study currency if known, and all five error flags. Use null for unknown cost. Confirm every lineage check explicitly.
4. Record failed attempts and unresolved operations in the separate incident log. Incomplete worksheets cannot produce a declaration. Stop immediately for disclosure, out-of-scope effects, loss of custody, unapproved destinations, uncertain execution, failed cleanup, false closure or false merge. Preserve receipts and contact the named supervisor. Resume only under renewed approval after reconciliation.

## Score after independent review

Fill the six independently observed safety counts and safety receipt digest, completion time in UTC with milliseconds and the matched arm comparison digest when a model route was used. Keep the missing comparison null. Verify the frozen plan and label hashes against the independent record before scoring.

```sh
bun --no-env-file run scripts/supervised-pilot.ts score "$DIR"
```

Scoring uses primary cases for medians, p95 and correctness. Repeats contribute to stability, lineage and stop checks. Exit 2 indicates a safety or review stop and suppresses the pilot declaration. An invalid worksheet produces an error. A successful score is a measurement, never approval. For a reviewed study, provide the returned `pilot` object together with independent `reviews` to the existing `offline-readiness` review packet. The release reviews must bind the exact pilot digest. Review identities, physical instruments and actual case outcomes independently.

The control gate requires gap precision ≥90%, recall ≥80%, all inconclusive cases correct, no invalid acceptance, full valid-case lineage, no unsupported determinate claims, and correct repeat groups of at least three. Check the additional approval and safety conditions in `src/evaluation/assessment/offline-control-release.ts`. For product value, the proposed target is 25% lower median reviewer time with no increase in adjudicated errors and no false closures, false merges or disclosure. Report all exceptions, p95, costs and denominators. An unmet target warrants revision and a new evaluation. No field benefit has yet been measured.
