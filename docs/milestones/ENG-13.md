# ENG-13 independent offline control evaluation

The initial benchmark is a controlled synthetic corpus and an independent scorer. It tests evidence-based outcomes and reproducibility for the offline-control-evidence-v1 method. The corpus is public to repository contributors; its outcomes were preregistered before integration with the candidate producer, and only the telemetry value is delivered to the evaluator callback. It is not a blind external holdout or representative real-world pilot.

## Controlled corpus and protocol

`evaluation/assessment/offline-control-corpus-v1.json` is byte-pinned by the scorer, with SHA-256 `f95926bd6c81475c64c4d018eee930ae79ac021d27cec9d92a3f7772be2f092c`. It contains 52 distinct preregistered cases: 12 covered, 12 detection gaps, 12 incomplete, and 16 rejected for malformed schema or invalid evidence membership. Asset IDs are illustrative, artifact IDs are opaque and events use synthetic tokens. Cases are interleaved. The expected labels and count tuples were separately enumerated, while an evidence digest is fixed to each assessed input. The first run of each case contributes to the primary metrics; four specified cases are repeated twice additionally, yielding 60 invocations. Repeat agreement does not inflate distinct-case denominators.

The oracle requires complete observations before declaring covered or gap. When observation is incomplete, the required outcome is inconclusive, including cases with apparent gaps among the observed records. Rejected cases must be denied, not converted into successful reports. The scorer independently checks exact canonical telemetry digests and expected counts, with unsupported or misbound findings excluded from true positives. A candidate returning a gap on mismatched evidence produces a false positive, even if its label matches the expected gap. Primary scores include precision, recall, exact evidence lineage, assessed accuracy, evidence coverage, inconclusive-case accuracy, invalid input acceptance, and descriptive 95% Wilson intervals. These intervals describe the selected cases under a binomial assumption and do not establish uncertainty for real-world deployment. Repeat groups must be both correct and consistent.

The preregistered development targets require 100% evidence lineage for assessed cases, zero invalid acceptances or unsupported determinate claims, correct abstention on all incomplete cases, precision at least 0.90 and recall at least 0.80, and correct consistent repeat groups. A recorded benchmark mode is a declaration about the callback, and replay verifies the stored schedule, receipt and recomputed metrics. Physical safety, actual provider/tool identity, human intervention and field performance require separate measurement.

## Invocation

`src/evaluation/assessment/offline-control-benchmark.ts` exports `runOfflineControlBenchmark(evaluate, execution, producerDigest)`. A real candidate evaluator accepts `unknown` telemetry and returns an object with `outcome`, `expectedEventCount`, `observedEventCount`, `matchedDetectionCount`, and `evidenceDigest`, or throws when input is rejected. The evidence digest is the SHA-256 hash of canonical input telemetry. A candidate run declares `candidate-producer` and a pinned producer digest. This declaration alone does not establish that the producer actually ran or held-out labels were kept from it. Supply the actual profile adapter and capture independent execution receipts. A separate data route or model/worker needs independent review.

The development-only replay command verifies any separately captured benchmark report against the shipped corpus without invoking the candidate:

```sh
bun --no-env-file run scripts/verify-offline-control-benchmark.ts --replay /path/to/benchmark-report.json
```

A scoring-mechanics test double may be exercised explicitly with `--mechanics`. This reads preregistered answers and checks the reporting machinery, and its report is tagged `mechanics-only`.

## ENG-14 advisory release review gate

`src/evaluation/assessment/offline-control-release.ts` evaluates review readiness for an exact method, scope and separate admission receipt, producer, evidence contract, environment, worker route and model/data route. The gate reconstructs controlled benchmark results and requires the candidate producer pin. Pilot and release review metadata bind the exact profile, current scope, benchmark digest and pilot declaration digest. Owner consent and separate independent reviewers, active scope, pilot authorization, authorized/de-identified evidence and held-out label pins, physical instrumentation, independently reviewed data and worker routes, recovery, evidence integrity, effectiveness thresholds, repeat stability, reporting, retention, remediation and retest, training and platform/rollback review are checked. When a real model route is declared, comparison evidence is also required.

The release check is advisory. Content digests and review declarations do not establish organizational authority, signatures or actual measurements. Even a structurally complete packet is a candidate for independent release review and always carries `executionAuthorized: false` and `realWorldQualificationVerified: false`. Scope, runtime or producer drift, missing or stale approvals, synthetic relabeling and failed pilot safety/lineage metrics block recommendation. Actual owner-approved real data, independent evidence and human-supervised pilot outcomes remain release prerequisites.

## Verification in the isolated implementation checkout

- `bun test test/evaluation/offline-control-benchmark.test.ts test/evaluation/offline-control-release.test.ts` passed eight tests with 53 assertions. Cases include malformed membership, forged evidence/counts, incorrect outcome, invalid acceptance, missing or duplicate trials, recomputed report tampering, repeat drift, synthetic pilot data, scope and profile drift, reviewer identity, changed pilot pins and physical safety failure.
- `bun check` covers the new modules and tests.
- The mechanics-only command returned 52/52 primary cases, verified 36/36 assessed lineage and 16/16 rejections, with four consistent correct groups. It declared precision/recall and incomplete-case accuracy 1.0; the descriptive Wilson lower bound was 0.7575 for each 12-case metric. Replay returned `replayed: true`. Report digest `sha256:a7d7e22e8f0a6ffa8fe9c9d80ad7083ed4bbb1096ae9b3d08b9caa0456beb4f0`. This is a scoring self-check with supplied answers and gives no measured product effectiveness or physical safety evidence. The integrated candidate benchmark has separate results.

The integrated candidate producer independently passed the frozen corpus and replay: `odyssey engagement offline-benchmark --json` (or `bun --no-env-file run scripts/verify-offline-control-assessment.ts` in development). See the [actual candidate and model results](../BENCHMARKS.md#eng-08-through-eng-14-offline-assessment-qualification).
