# ENG-03 · Bounded web assessment and reviewed report

**Status:** isolated web laboratory implemented and qualified with actual Qwen inference, owned HTTP acquisition and the qualified ENG-02 Python worker. [Implementation plan](../plans/2026-12-21-odyssey-eng.md) · [Decision](../adr/0053-owned-web-laboratory-and-reports.md) · [Verification](../BENCHMARKS.md#eng-03-autonomous-owned-web-assessment).

| Package | Delivered |
|---|---|
| ENG-03.1 | Registered immutable service/resource scope, host-owned ephemeral HTTP listener, exact literal loopback destination, authenticated one-response receipt, no redirect following or DNS, proxy bypass, timeout, byte caps and one active acquisition per application process. Releases the listener after every attempt. |
| ENG-03.2 | `web.fetch` selects the registered root, `web.crawl` selects one approved discovered child, and `web.inspect` acquires another approved discovered resource for metadata inspection. Ledger reservation and frontier checks precede each physical attempt. Excluded and foreign links never dispatch. |
| ENG-03.3 | Dedicated `web-engagement@0.1` DISCOVERY question on response configuration. Evidence-linked content-type, nosniff, cookie attributes, status and ambiguity observations; independently verified ordered Python results. |
| ENG-03.4 | Synthetic-only input and provider gates, bounded normalized observations, immutable receipt/evidence/source lineage and coverage for acquired, excluded, incomplete, failed and ambiguous checks. Actual target originals are outside this profile. |
| ENG-03.5 | Versioned deterministic local report with configuration observations, precisely cited evidence, coverage, optional SAL advisory review, and operator approval bound to the exact report digest. Reviewed Markdown and PDF exports use closed-vocabulary redaction. |
| ENG-03.6 | Phase grants and exact per-action approval share ENG-01 scheduler, checkpoint and recovery. Actual local Qwen performed the complete assessment, Python analysis and independent verification; a separate optional local SAL invocation produced advisory notes. |

## Run the owned laboratory

Use an already available immutable local worker image and installed local Ollama model. Explicitly confirm the synthetic engagement. The verification command creates a fresh temporary database and writes the local assessment and reviewed exports there.

~~~sh
bun --no-env-file run scripts/verify-engagement-web.ts sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 qwen2.5:7b-instruct-q4_K_M qwen2.5:7b-instruct-q4_K_M
~~~

The second model argument enables a separate advisory SAL review. A normal mission can also be created and inspected using the Missions engagement form or the CLI.

~~~sh
bun --no-env-file run src/cli/index.ts engagement demo --db /tmp/odyssey-web-lab.sqlite --mission eng-web-lab --operator local-operator --confirm-lab --web-lab --worker-image sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 --local-model qwen2.5:7b-instruct-q4_K_M --json
bun --no-env-file run src/cli/index.ts engagement report --db /tmp/odyssey-web-lab.sqlite --mission eng-web-lab --engagement laboratory
~~~

After inspecting the report, use `engagement review-report` with the same mission/database, authorized operator and exact `--report-digest`. The workstation exposes the equivalent approval and reviewed downloads.

The verified profile uses a fixed owned service and three registered resources. The missing cookie attributes and conflicting observations are configuration indications. They do not establish vulnerabilities. The actual local HTTP fixture needs neither DNS nor TLS. Live target acquisition, arbitrary origin/path selection, DNS/address and TLS qualification for real environments, and actual target data handling require a separate profile enablement decision. ENG-04 remains the typed terminal milestone.
