# ENG-05 · Operational cognitive assessments

**Scope** Owned synthetic terminal laboratory with reviewed JSON processing and qualified isolated Python. [Plan](../plans/2026-12-21-odyssey-eng.md) · [Decision](../adr/0055-operational-assessment-cognition.md) · [Measurements](../BENCHMARKS.md#eng-05-operational-cognitive-assessment).

## Delivered

| Package | Implementation |
|---|---|
| ENG-05.1 | DISCOVERY domain producer, registered deterministic cookie-consistency heuristic, applicable mean calculation, evidence-linked alternatives and revisions, validated knowledge batch |
| ENG-05.2 | AE-35 selected current results, method reference, evidence dependency summary and bounded cognitive context. HAL proposes a prospective hypothesis and chooses an independent check or requests a new approved plan. CHANDRA checks current evidence and authorization. |
| ENG-05.3 | Separate local SAL inference over the primary acquisitions and its own selected deterministic context, exact evidence citations, typed critique and a supported proposed verification. Malformed or unavailable reviews remain visible. |
| ENG-05.4 | MONOLITH durable decision/context receipts, prospective model forecasts and independently established outcomes, existing learning and connectivity projections, reviewed report lineage and explicit uncertainty |
| ENG-05.5 | Matched isolated assessment arms, independent fixture oracle outside model context, receipt-based coverage, quality, policy, usage and forecast metrics |

A cognitive mission begins with two testable alternatives for the same configuration question. A model selects a provisional hypothesis and supplies an explicit probability of observed conflicting cookie metadata before any acquisition. The models receive no fixture answer labels at prediction time. DISCOVERY evaluates the original normalized observations, retains partial coverage, and records append-only revisions. The application calculates the observed proportion of conflicting cookie metadata as a measurement. It preserves conflicting and unknown states without assigning vulnerability certainty.

The existing terminal and Python operations verify reproducibility of the acquired metadata using exact pins. HAL receives current hypothesis and evidence context and selects the independent consistency check. If configured, SAL independently examines the primary acquisition records. Its review is advisory and may propose the bounded cookie-consistency method. The scheduler records the critique, verifies the final decision against current evidence, and requires operator review for any requested plan reconsideration. New or reversed evidence, revoked authorization and operator review holds prevent stale completion. Context and execution receipts survive restart.

## Operator workflow

Select **Cognitive assessment laboratory** in the Missions engagement form. Confirm the bounded laboratory, supply the immutable worker image, and choose a local HAL model and optional local SAL reviewer. The assessment shows the competing hypotheses, actual step decisions, verified coverage, Python and terminal receipts, context delivery and cognitive participation. The reviewed Markdown/PDF includes closed-vocabulary cognition results.

The equivalent CLI demo is available with `--cognitive-lab`, which implies the terminal and owned web laboratory.

~~~sh
bun --no-env-file run src/cli/index.ts engagement demo \
  --db /tmp/odyssey-cognitive-lab.sqlite --mission eng-cognition \
  --operator local-operator --confirm-lab --cognitive-lab \
  --worker-image sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 \
  --local-model qwen2.5:7b-instruct-q4_K_M \
  --local-reviewer qwen2.5:7b-instruct-q4_K_M --json
~~~

Use a fresh mission ID. The reproducible acceptance command independently checks the actual autonomous run, evidence chain, cognitive records, forecast eligibility and exact reviewed report.

~~~sh
bun --no-env-file run scripts/verify-engagement-cognition.ts \
  sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 \
  qwen2.5:7b-instruct-q4_K_M qwen2.5:7b-instruct-q4_K_M
~~~

To run matched evaluation, use the same local setup and the distinct arm selections.

~~~sh
bun --no-env-file run scripts/verify-assessment-evaluation.ts \
  sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 \
  qwen2.5:7b-instruct-q4_K_M qwen2.5:7b-instruct-q4_K_M E0,E1,E2,E3,E4
~~~

The evaluator stores raw synthetic receipts and a scored experiment report in the printed directory. It records misses, unsupported conclusions, partial runs, policy denials, usage and unknown measurements. E0 is the deterministic demonstration policy. E1 delegates the full typed proposal schema directly to the local model under the same runtime policy and exact menu validation. E2 uses the ENG-04 compact action presentation. E3 enables operational cognition. E4 also enables independent SAL. Results apply only to the measured controlled fixture and local configuration.

The qualified cognitive mode uses a single cookie metadata question and the registered owned three-resource service. Further domains, reviewed tools and live target operation require their corresponding qualification. No effectiveness improvement or statistical calibration is inferred from this small experiment.
