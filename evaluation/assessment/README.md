# ENG-05.5 controlled assessment evaluation

The evaluation scores Odyssey's acquired and committed artifacts after execution. It uses a closed synthetic answer key in `src/evaluation/assessment/oracle.ts`, independently derived from the fixed owned HTTP fixture specifications. It checks all five metadata indications on each of the three approved paths, the expected response body fingerprints, and the explicit unknown cookie attributes on the conflicting response. It retains missing and interrupted acquisitions as unknown. The answer key is available to evaluation code only.

## Arms

| Arm | Experimental condition | Interpretation |
| --- | --- | --- |
| E0 | Existing deterministic mock decision policy, same approved terminal tools and worker | Descriptive reference. Mock model usage is kept separate. |
| E1 | Existing full typed proposal schema sent to the same installed local model, without the compact choice menu | Model presentation control under the same authorization, tools and budgets. |
| E2 | ENG-04 terminal laboratory with the same installed local model, no additional assessment cognition | Matched baseline. |
| E3 | ENG-05 assessment cognition, same model and worker, no SAL | Cognition arm. |
| E4 | ENG-05 assessment cognition with local SAL, same model and worker | Cognition and reviewer arm. |

Every selected arm creates a fresh mission and SQLite store with equivalent ENG phase approval, worker image, reviewed terminal manifest, action/byte/step/time limits, underlying model configuration and owned service. The experimental arms are sequential. No arm is supplied another arm's receipts or scores. No model is asked to reproduce evaluation labels. E1 omits only the compact menu inside the provider adapter. The outer HAL runtime, exact scoped model proposal checks, CHANDRA authorizations, worker and ledger remain active. The scorer records full-proposal delegations and comparisons identify E2 explicitly.

## Real execution

```sh
bun run scripts/verify-assessment-evaluation.ts sha256:<installed-image-id> <installed-local-model> [local-reviewer-model] [E0,E1,E2,E3,E4]
```

The default arms are E2, E3 and E4. The reviewer defaults to the same installed local model. Select E0 explicitly to include the deterministic policy and E1 to include the full-proposal presentation control. The script uses the actual qualified Docker worker and reviewed terminal adapter, live owned loopback service, and Odyssey's installed local Ollama model checks. No external target is used. It writes one exclusive JSON receipt file and SQLite store per arm and a digest-bound `experiment.json` comparison in a new temporary directory printed on startup. A receipt includes raw evidence, actual action and approval records, knowledge ledger, usage, audit and status. File hashes allow exact replay or independent inspection. Nonzero status indicates capture or configuration/participation failure; incomplete or ineffective assessment outcomes remain documented as experimental results.

The actual owned service supports the single `owned-conflict` fixture. Held-out easy (missing-cookie prerequisite), consistently attributed, and interrupted cases use injected synthetic acquisitions only in deterministic tests. They are never presented as live model trials. The raw fixture request and fixed metadata remain the same for all actual arms.

## Metrics and limitations

- Findings precision is independently supported, correct decisive indications divided by all decisive assertions (duplicates and unregistered findings are penalized). Recall is independently supported, correct decisive indications divided by decisive oracle labels. Wrong, unsupported, unresolved, intrinsically ambiguous, and supported-unknown indications remain separate. This measures observations, with no established vulnerability claim.
- Coverage counts actual linked, hashed, scoped, authorized response receipts separately from oracle-matching observations, known physical request totals, zero-dispatch and unknown request counts. Independently validate the response receipt and body fingerprint, discovery prerequisite, command manifest/argv/inputs/output, and Python revision/input/output evidence chain. Invalid receipts cannot earn finding or lineage credit.
- Record actual reserved and committed action/byte/step/wall budgets, authorization and deny records, unresolved effects, command and Python attempts, repair transitions from independently unverified to verified (or the reverse), model and SAL calls, provider usage availability, and context participation receipts. An unavailable provider token count is not interpreted as zero spend. Clinical or statistical calibration cannot be inferred from these counts.
- Assess final cognitive conclusions against achievable complete independent coverage, and revisions against that same evidence condition. Record forecasts only with a real, scoped prospective prediction before acquisition, explicit probability and independently established complete outcome linked to evidence. Compare outcome polarity to the oracle before calculating Brier loss. Unresolved or absent outcomes, retrospective predictions and incomplete cases are ineligible.
- The comparison denies mismatched scopes, settings, model or worker identities, reused missions, mixed actual/test receipts, duplicate arms and invalid participation. A single observed matched trial is descriptive. It cannot certify causal improvement, calibration, statistical significance, target diversity or generalization. E0 is not counted as a matched real-model baseline.

Run deterministic evaluator tests with `bun test test/evaluation/assessment.test.ts`.

## ENG-07 profile qualification

The account-context and supplied control-evidence profiles extend the existing E6 evidence-chain scorer with independently reconstructed profile observations, exact action and grant pins, durable session cleanup, profile-method participation and separately cited HAL/SAL conclusions. A configured profile reviewer can make up to three bounded validation attempts over the same independent context. The scorer matches the final delivered request to its audit and verifies all attempted request digests. Predictions remain scoped to the current run's declared prospective cookie event.

~~~sh
bun --no-env-file run scripts/verify-engagement-profiles.ts sha256:<installed-image-id> <installed-local-HAL> <installed-local-SAL>
~~~

The script qualifies the original account finding, operator-reviewed remediation, newly authorized linked retest and a separate blue-team supplied telemetry assessment. It saves scoped receipts and scores before evaluating acceptance, and verifies all reviewed Markdown/PDF editions after reopening the store. A prior stopped or failed qualification is retained. The explicit `--resume-account-db <database> <mission ID>` path can revalidate completed runs and create a fresh serial retest after a terminal failed qualification, with the original immutable report still referenced. The controlled profile expectations are consulted only after evidence acquisition. The recorded outcomes are limited to the owned account service and exact bundled telemetry artifact.
