# ENG-02 · Programmable Python workspace and execution

**Status:** complete and autonomously qualified for the synthetic laboratory using local Qwen 2.5 7B and the pinned isolated Python worker. [Full implementation plan](../plans/2026-12-21-odyssey-eng.md) · [Decision](../adr/0052-isolated-python-assessment-worker.md) · [Autonomous verification](../BENCHMARKS.md#eng-02-real-model-autonomous-qualification)

| Package | Delivered |
|---|---|
| ENG-02.1 | Immutable source revisions, exact synthetic evidence pins, current scoped artifact manifest and bounded byte-range projections. Source, author, purpose, previous revision, input hashes and resulting digest retained in MONOLITH. |
| ENG-02.2 | Immutable local Docker Desktop worker pinned to image and runtime environment, trusted guest watchdog, isolated per-attempt lifecycle, bounded protocol, runtime checks and actual qualification probes. |
| ENG-02.3 | Actual Python execution with exact approval and current script/input/environment pins, output import, exit/error/timeout/cancellation states, verified cleanup and durable charged receipts. |
| ENG-02.4 | HAL generates source and revisions, receives prior execution outcome and evidence, proposes a repair, reruns under the budget, and independently verifies the two synthetic fixtures. HAL selects compact host-bound actions, authors source, receives the precise decoded input representation, actual execution feedback and independent verification mismatch paths, and regenerates source after a duplicate proposal or repeated invalid result. Duplicate attempts and unchanged revisions are blocked. The local provider route is restricted to the configured Ollama endpoint and installed non-remote models. |
| ENG-02.5 | CLI and authenticated workstation expose immutable revisions, input pins, worker qualification, action/step histories, bounded logs, original fixture, verified coverage, observations and usage. Status reopens recorded state without re-executing. |

## Run the qualified laboratory

The image must already exist locally. The following CLI uses the actual qualified worker and deterministic HAL demonstration, whose first script intentionally fails and whose second script repairs it. Use a fresh mission/database for each demonstration.

~~~sh
bun --no-env-file run scripts/verify-engagement-isolation.ts sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75
bun --no-env-file run src/cli/index.ts engagement demo --db /tmp/odyssey-python-lab.sqlite --mission eng-python-lab --operator local-operator --confirm-lab --worker-image sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 --json
~~~

For autonomous model qualification, use an already installed local Ollama model. The final checkout completed two fresh autonomous Qwen assessments with verified coverage and zero operator concerns. A controlled recovery test reused an earlier model-authored incorrect analysis and independently completed after HAL authored and executed a corrected revision. Run with a fresh mission and database:

~~~sh
bun --no-env-file run src/cli/index.ts engagement demo --db /tmp/odyssey-qwen-lab.sqlite --mission eng-qwen-lab --operator local-operator --confirm-lab --worker-image sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 --local-model qwen2.5:7b-instruct-q4_K_M --json
~~~

Independent completion is established for the measured model/worker configuration. Other models, inputs and success rates require separate evaluation. The same model can be selected in the Missions engagement form. Model replies remain proposals. No network access from Python and no host terminal are enabled. ENG-03 establishes bounded target acquisition and ENG-04 establishes typed terminal commands.
