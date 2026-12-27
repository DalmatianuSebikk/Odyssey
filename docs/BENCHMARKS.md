# Benchmarks and context measurement

## Public v0.1.0 release verification

23 December 2026. Clean public source snapshot of 1,179 reviewed files, excluding nine local development-agent and handoff documents and all historical Git objects and runtime state. Package, source CLI and compiled/standalone binaries report `0.1.0`. Original project licence and third-party notices are included in both source and installable archives.

- `bun --no-env-file check` passed 589 files.
- `python3 -B scripts/verify-release.py --out <new-output-directory>` passed 2,086 Bun tests, two byte-identical fresh builds, three compiled domains, six offline science arms with exact replay, seven offline integration arms and migration/restore.
- `python3 -B -m unittest discover -s test -p 'test_*.py'` and `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 6 and 11 tests.
- `bun --no-env-file run scripts/sync-extension-inventory.ts knowledge --check` and the corresponding check for `evaluation/cticonnect/knowledge` verified all manifests.
- Source fingerprint `sha256:39ba388894418e9155ec9df2ec6cb83f3d9429201bf40e8e650eae60fa7a6cc6`, artifact digest `sha256:5ab1936e4ff8bc7107be828d3fdc1effdf2afb48609f8574df6991f6d70d2a3d`. The subsequent public documentation annotation is outside the release build roots.

See [rights and inventory review](reviews/publication-readiness.md#public-v010-source-review--23-december-2026). Earlier private build versions in historical measurements describe those exact snapshots; their capabilities are included in the unified v0.1.0 source baseline. Independent external qualification remains open.

## v0.3.0 worker network, shell and commands

Measured on the operator's workstation (Docker Desktop 29.10.2, linux/arm64) with the image `odyssey/security-worker:local` (312 MB, Python 3.15), one run per row. No container or network with an Odyssey label was left behind in any run.

| Measurement | Result |
| --- | --- |
| Worker qualification | 11.3 s; every check true, including the new `bridgeNetwork` and `commandShell` canaries |
| Python job on the worker's default network | 288 ms; reached an HTTP server on the operator's machine as `host.docker.internal`, and could not reach the job's own loopback copy of it |
| Command job `curl` on the default network | 276 ms; status 200 |
| Command job through a survey proxy | 623 ms; GET 200, POST 403 under a GET-only policy, undeclared port 403 |
| Command job through a survey proxy, release check | 566 ms; stdout `200`, a POST line made curl print `403`, audit entry `denied method-not-allowed` |
| `pip install --target /odyssey-tools/py six` | 774 ms on the default network, 1.2 s through the proxy with package sources allowed; both import `six 1.17.0` |
| Python job through a survey proxy | 673 ms |

Findings kept from the runs: a command job needs a network to resolve names, so a survey always gives its commands the proxy; the proxy admits PyPI only when the survey's policy asks for package sources.

## v0.2.0 survey egress and worker tools

24 December 2026. macOS ARM64, Bun 1.4.4, Docker Desktop 29.10.2 (linux/arm64). The worker image `odyssey/security-worker:local` was rebuilt from `python:3-slim` (Debian 13) with the [tool inventory](../src/contracts/worker-tools.ts): 312 MB, from 227 MB. Each run used the real `DockerPythonWorker` against a loopback HTTP server owned by the script. Choices were scripted; no live model drove these runs, so they measure the worker and the proxy, not reasoning quality. No live survey against a remote provider or a non-loopback target was run.

| Measurement | Result |
|---|---|
| Worker qualification, first egress build | 11.0 s; every check true, including the egress canary |
| Worker qualification, rebuilt image with tools | 10.5 s; every check true; curl 8.14.1, requests 2.34.2, beautifulsoup4 4.15.0, sqlmap 1.10.12, ffuf 2.1.0, dirb 2.22 |
| One proxy job, GET only, 120 requests per minute | 799 ms; allowed GET 200; second port 403 `origin-not-declared`; POST 403 `method-not-allowed`; curl 200; direct connect to the host gateway and to the internet blocked; four audit entries |
| One tools job, every method | 39.9 s; curl 200; `requests` with `beautifulsoup4` parsed the page; ffuf found four of its words; dirb reported one directory; sqlmap stopped at the script's own 35 s bound; 47 target requests, all through the proxy (45 with 200, 2 with 403) |
| Container and network left behind | None after either run (labels `odyssey.egress`, `odyssey.python-worker`) |

Three findings from these runs decided parts of the [inventory](adr/0089-worker-tools-and-inventory.md). ffuf made no request until given `-x`. sqlmap sent ninety requests in about a second and a half with no delay, so its entry tells the model to add one. nmap ignored `--proxies` and scanned the container's own network, so it is not shipped.

sqlmap's bound is a property of the proxy's rate, not of the tool: at one request per second a run needs more requests than a 60 s job holds.

## Operational chat, advisory cache and detection verification

22 December 2026. macOS ARM64, Bun 1.4.4, installed local `qwen2.5:7b-instruct-q4_K_M`, temperature 0, seed 42, 512 maximum completion tokens. Matched synthetic chat cases compare a model without new operational tools against the same model with them. Native provider counters include cached input. The quality checks are exact values, labels and source assertions for these fixtures; the sample is small. One local model and synthetic data do not establish population-level quality. The field case uses the same compiled observation in both arms. Public-source responses are actual retrievals.

| Fixture | Model-only quality | Operational quality | Input tokens before → after | Output tokens before → after |
|---|---:|---:|---:|---:|
| Python sum and median (explicit list contract) | 0/2 | 2/2 | 244 → 293 | 213 → 187 |
| Detection confusion counts and missed labels | 4/5 | 5/5 | 144 → 727 | 156 → 181 |
| Cached advisory component, fix and source | 1/3 | 3/3 | 131 → 700 | 19 → 70 |
| Field advisory reasoning with/without cache | 2/4 | 2/4 | 3,083 → 3,521 | 230 → 271 |

The three final matched chat cases improved from 5/10 to 10/10 combined checks, with extra token cost compared with the model-only arm. Relevance-selected schemas and omitting them on final answer turns reduced input compared with the earlier operational trial (888 → 727, 18.1%; 923 → 700, 24.2%). These are iteration measurements with slightly changed response formatting. Ordinary unrelated chat offers no operational tool schemas. The direct advisory and deterministic detection CLI paths use zero model tokens. Field cache inclusion added 438 native input tokens; the local model still omitted the fix and explicit applicability uncertainty, while the independent report projection surfaced the correct cached reference and unknown applicability. See [refined chat](results/eng19-operational-chat-refined.json) and [checked field](results/eng19-operational-chat-checked.json).

An isolated Python image pinned to `sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75` passed all 21 physical qualification checks, including isolation, resource limits, cancellation, timeout, cleanup and exact recovery. A structured local-model request in the first physical trial produced a function expecting a dictionary but supplied a list, then repeated the error. Both worker invocations failed, their cleanup was verified, and the harness withheld a final answer. The [trace](results/eng19-operational-python-trace.json) records 1,278 input and 390 output tokens for two proposals versus 221 and 194 for the model-only answer; both arms scored 0/2. The clarified input-shape contract and an explicit list in the matched prompt produced a successful, cleanup-verified single execution with the exact sum 4,212 and median 185. Direct delivery used 293 input + 187 output tokens (480 total), compared with 244 + 213 (457 total) and both wrong values without the tool. [Successful real-worker trial](results/eng19-operational-python-array.json). The failure trace and improvement are retained because sandbox execution and model programming accuracy are separate properties.

A live public lookup for CVE-2021-44228 returned from both NVD and OSV. Subsequent offline lookups returned identical raw record digests and retrieved timestamps for each source (2/2). Each lookup was performed through the deterministic CLI, with no inference. NVD includes KEV metadata where supplied. [Public lookup measurements](results/eng19-public-advisory.json). A physically owned loopback field run using the local model completed two authorized GET requests and saved both receipts. Physical HTTP/HTTPS pinning probes passed, including denial of changed/mixed answers and mismatched certificates. [Field run](results/eng19-owned-loopback-field.json) · [DNS checks](results/eng19-dns-pinning.json).

Reproduce the local synthetic model measurements using the existing qualified local image:

```sh
bun --no-env-file run scripts/benchmark-operational-chat.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 /tmp/operational-benchmark.json
bun --no-env-file check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
```

The frozen candidate also passed `python3 -B scripts/verify-release.py --out /tmp/odyssey-ops-verified-final`: two matching builds, compiled and standalone version 0.1.3, all 2,063 Bun tests, six offline science arms with exact replay, seven offline integration arms and migration/restore. Verified candidate archive `sha256:92740c1f43549cad2ddb4e4be3744fd279e2b05bd215d52bc717b105bfdaea5e`; source fingerprint `sha256:f5bf3be9c99500b309de9a7fcb420704ec4cd07daae3b79838d553e3fc9f7d1a`. These refer to the frozen snapshot preceding this verification annotation.

The full regression passed 2,063 Bun tests, 25,709 assertions, across 212 files. Type check passed 586 files. Python tests passed 6 + 11. The tests cover the normal chat and CLI entry points, scoped session grants, remote model denial, exact-ID egress, offline cache reuse, bounded repair, withholding failed output, exact JSON delivery and field reference provenance. Existing offline and field regression suites remain included. Independent real workloads, broader vendor/KEV discovery, actual rule execution on independently labeled samples and external field pilot remain open.

### Operational capability discovery correction

The running workstation processes were started without the operational flags. A follow-up correction registers cache-only advisory and detection tools in normal workstation launches, with local per-call approval as the default. Explicit capability/limitations questions now use the same local conversation commit path as deterministic investigations. Regression fixtures confirm the live/offline configuration, permission revocation, per-call dispatch approval, remote route refusal, and zero provider requests for capability answers. Unrelated chat still omits operational schemas. Type checking passed 586 files; the full regression passed 2,065 tests and the added explicit per-call approval fixture passed the 10-test operational suite. Earlier real-model and physical sandbox results above are retained.

## Provider-neutral operational tools

22 December 2026. A real, saved Z.AI Coding Plan connection used the product credential and request-budget interfaces to run GLM-5.4 with reasoning effort `low`, temperature 0.1 and output ceiling 2,048. All inputs were generated examples, with in-memory mission stores and an immutable locally qualified Docker worker (21/21 checks). The synthetic advisory ID was seeded in the offline cache, so the public source was never contacted with a synthetic ID. [Raw measurement](results/eng20-remote-operational-chat.json).

| Matched case | Strict output checks without → with tools | Native input tokens without → with | Native output tokens without → with | Provider requests without → with |
|---|---:|---:|---:|---:|
| Python sum and median | 0/2 → 2/2 | 160 → 435 | 281 → 89 | 1 → 1 |
| Detection metrics and missed labels | 0/5 → 5/5 | 144 → 792 | 154 → 200 | 1 → 2 |
| Synthetic CVE component, fix and source | 0/3 → 3/3 | 123 → 689 | 76 → 225 | 1 → 2 |

The strict checker requires a JSON object with the requested fields. The model-only answers for Python and detection gave correct numerical values/labels in mixed prose, so semantically 7/10 checks matched already. The uncached model correctly reported that the synthetic CVE was unknown. The operational arm delivered all 10 values in the requested format and an independently recorded tool receipt per case. Python returned exactly `{"sum":4212,"median":185}` from a real local worker on one provider request. Its output token count fell from 281 to 89, while aggregate input/output tokens rose from 441 to 524. Lookup and detection gained two-round checked interpretation at additional input cost. These three fixtures establish integration behavior, not independent workload quality. The real public-source online/offline checks from ENG-19 remain recorded above; the GLM online public-query route also passed an injected transport test against the exact allowlisted endpoint.

Each GLM tool arm sent exactly one relevant function schema. Both final OpenAI-compatible requests omitted schemas. In the compact Python-result projection a synthetic pinned receipt with the same successful stdout went from 665 to 187 JSON bytes (71.9% smaller) and from 167 to 47 estimated structured units (71.9% lower). These estimates measure the receipt itself, not provider tokens. Full script/input/worker digests remain in the local receipt audit. Native reasoning counts and uncached input are in the result file; reported cache reads were zero in this comparison. Normal unrelated chat and `/capabilities` add no operational schema or model call respectively.

```sh
bun --no-env-file run scripts/benchmark-remote-operational-chat.ts --live-synthetic <existing-connections-db> sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 /tmp/glm-operational-benchmark.json
bun --no-env-file check
bun --no-env-file test
```

Type checking passed 586 files. Full Bun regression passed 2,072 tests, 25,789 assertions, 212 files. The focused operational suite passed 16 tests, including native GLM OpenAI/Anthropic protocol fixtures, remote failure-output withholding, one repair, destination-change pause, offline cache reuse, restricted evidence exclusion, and the distinct CHANDRA egress class. Actual hosted tests used the OpenAI-compatible GLM route; Anthropic compatibility was exercised with an injected transport. The local Ollama path and field regressions remain covered. Public distribution and independent pilot work remain open.

## Adaptive operational exploration

22 December 2026. A real GLM-5.4 Coding Plan connection at low reasoning effort and a physically qualified local Python worker (21/21 checks) ran the same generated three-tool exploration twice. The prompt requested a Python script using JSON stdin, deterministic detection labels and a synthetic cached CVE. The model chose all three native tool calls in a single response, Odyssey dispatched them serially, and the second provider response interpreted the results. No public source was contacted for the synthetic CVE.

| Exploration configuration | Provider requests | Verified tool receipts | Strict output checks | Native input tokens | Native output tokens | Total tokens |
|---|---:|---:|---:|---:|---:|---:|
| Default four-action budget | 2 | 3 | 3/4 | 2,325 | 534 | 2,859 |
| Explicit three-action budget | 2 | 3 | 3/4 | 1,724 | 370 | 2,094 |

Both real-worker results contained sum 4,212 and median 185, with verified cleanup. The returned false negatives were C and G. Both final answers included the correct vendor fix `9.7.3`, along with applicability caveats and extra prose, so the exact version-only rubric failed. Semantically all four requested facts matched. The first run offered three tool schemas again in its final generation because one action remained available; the three-action run exhausted its budget and sent none. Total native tokens were 26.8% lower in the second trial (input 25.8% lower, output 30.7% lower), with the same strict and semantic scores. The prompt was the same; the latter also included the budget hint introduced during iteration and provider generation is stochastic, so this is a measured iteration comparison. [Default trial](results/eng21-glm-exploration.json) · [Three-action trial](results/eng21-glm-exploration-budget3.json). No population-level inference is made from the two runs.

```sh
bun --no-env-file run scripts/benchmark-remote-operational-chat.ts --live-synthetic <existing-connections-db> sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 /tmp/glm-exploration.json --explore-three
bun --no-env-file check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
```

Full validation passed 586 type-checked files, 2,078 Bun tests and 25,818 assertions across 212 files, and 17 Python tests. The targeted operational, CLI and permissions suite passed 44 tests. New coverage checks serial native batches, budget rejection before dispatch, scoped revocation mid-batch, refusal to conclude on abandoned repair, bounded malformed argument repair and model-proposed exact public IDs during operator-requested research. Local Ollama tool and field boundary regressions remain included. The [security contract](contracts/SECURITY.md) defines execution and data-flow boundaries. External independent workload qualification remains open.

## Harness awareness on live GLM

22 December 2026. A synthetic blue-team mission was prepared in memory with no runs, no execution tools enabled and synthetic private ID/title/objective markers. The configured live GLM-5.4 Coding Plan route at low effort called the native read-only `odyssey_harness_status` tool and interpreted the result. The first run requested an overview with detailed workflow routes. The second returned compact workflow topics, retaining detailed routes for an explicit workflows query.

| Overview version | Strict checks | Native input tokens | Native output tokens | Model requests | Estimated tool-result units |
|---|---:|---:|---:|---:|---:|
| Detailed | 4/4 | 1,035 | 58 | 2 | 619 |
| Compact | 4/4 | 889 | 53 | 2 | 416 |

Both answers identified selected-mission scope, blue-teaming family, zero runs and Python not configured, with one recorded tool receipt. The synthetic private mission markers were absent from both provider envelopes in each run, and there was no Python execution or public advisory request. The compact iteration used 13.8% fewer total native tokens; estimated tool-result units fell 32.8%. [Detailed measurement](results/eng22-harness-awareness-glm.json) · [Compact measurement](results/eng22-harness-awareness-compact-glm.json). The selected blue-team scope frame costs 57 estimated structured units, included in normal context compilation. A local mission-identity or workflow report requires zero provider calls. Native statuses are selected only on relevant navigation, scope or investigation requests; unrelated chat adds no tool schema.

```sh
bun --no-env-file run scripts/benchmark-remote-operational-chat.ts --live-synthetic <existing-connections-db> sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 /tmp/glm-awareness.json --awareness-only
bun --no-env-file check
bun --no-env-file test
```

Type checking passed 587 files. Full regression passed 2,081 Bun tests, 25,845 assertions, 212 files; 59 targeted tests passed. New assertions cover scoped status, no arbitrary mission selector, local identity history projection, no approval prompt for the data-minimized read-only status, and browser slash command routing. Prior execution, provider and assessment boundary regressions remain included. The two live calls are a narrow protocol/quality check, not an independent usability pilot.

## Operator-approved HAL workflow proposals

23 December 2026. A synthetic in-memory mission and actual saved GLM-5.4 provider route (low effort) were used with two eligible reviewed public skills. HAL proposed a new mission for four supplied detection cases, selected `skill.trailofbits-fp-check` and `odyssey_verify_detection`, and waited for explicit synthetic test approval. In both runs the mission count stayed at one before approval and increased to two after approval. The approved kickoff loaded relevant pinned method sections and recorded one actual detection-verification tool receipt. The compact iteration shortlists relevant skill hints and returns a deterministic receipt after a successful proposal, avoiding an extra model transcription request.

| Iteration | Draft input | Draft output | Draft requests | Kickoff input | Kickoff output | Approval result |
|---|---:|---:|---:|---:|---:|---|
| Initial | 3,165 | 852 | 3 | 2,757 | 490 | Completed |
| Compact | 2,018 | 222 | 2 | 2,175 | 508 | Completed |

Draft total fell from 4,017 to 2,240 tokens (44.2%). Combined proposal and kickoff total fell from 7,264 to 4,923 (32.2%). Both selected the same expected skill and tool, correctly reported one TP, FP, FN and TN and identified B as the false positive and C as the false negative. The compact answer interpreted “missed labels” as missing input labels in one sentence, although it correctly identified the missed detection elsewhere. These are two uncontrolled live trials; objective wording and selected sections varied, so savings are observed rather than a controlled guarantee. No external targets, live field scans or real mission changes occurred. [Initial result](results/eng23-approved-workflow-glm.json) · [Compact result](results/eng23-approved-workflow-compact-glm.json).

```sh
bun --no-env-file run scripts/benchmark-workflow-proposal.ts --live-synthetic <existing-connection-db> /tmp/glm-workflow.json
bun --no-env-file check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
```

Type checking passed 589 files. Full regression passed 2,086 Bun tests and 25,891 assertions across 212 files. New integration tests cover committed drafts, exact same-origin approval, creation and scoped kickoff, destination chooser, route drift, duplicate approval rejection, and the reviewed synthetic laboratory start. The field approval test verifies written authorization, local model, confirmation and exact scope at the engagement boundary using an injected desk. Actual field acquisition was previously tested separately. The live trial qualifies the GLM path for this narrow scenario; independent operator and live local-model plan-quality trials remain open.

## Automatic artifact previews

22 December 2026. Headless Chromium at 1440 × 950 on macOS ARM64, Bun 1.4.4. Both snapshots include the [chat layout changes](#chat-reading-space-and-live-activity). The baseline uses the previous runtime with only the candidate browser driver and fixture copied in. The candidate adds automatic preview selection through AE-35 and the saved reply.

| Report workflow | Extra clicks after Send | Median time to visible report | Range |
|---|---:|---:|---:|
| Save as artifact, then Preview section | 2 | 375.5 ms | 205–407 ms |
| Automatic pane | 0 | 49.5 ms | 43–76 ms |

The median fell by 326 ms (86.8%). Each workflow ran one warm-up and ten sequential samples. Timing starts immediately before filling the composer and ends when the same bold report text appears in the preview. It includes automated interactions, the local chat stream, storage and rendering. Closing the preview and human reading time are excluded. Both runs used the same scripted HAL response in an isolated mission. This measures the local interface workflow only. Model latency, generation quality and live provider compatibility remain unmeasured.

- Manual samples in ms were 363, 205, 373, 358, 381, 407, 392, 372, 378, 378.
- Automatic samples in ms were 76, 55, 44, 43, 44, 44, 45, 57, 54, 54.
- For one short request per format, subtracting the empty system message estimate from the instruction estimate with `estimateStructuredUnits` gave 49 units for a report, 47 for Python, 58 for HTML, 68 for a bar chart, 74 for a timeline and 73 each for a flow diagram and relationship graph. A greeting added zero. These are local planning estimates. Provider token counts are unknown.

Run `node scripts/verify-workstation.js --artifacts --baseline` on the prior snapshot with the new driver and both `test/web/artifact-fixture.ts` and `test/web/verify-artifact-browser.js`, then `node scripts/verify-workstation.js --artifacts` on the candidate. Set `ODYSSEY_PLAYWRIGHT` to an existing Playwright installation. The automatic run also checks revision selection, chat draft retention, reopening, the 390 px layout and isolated HTML.

Candidate verification in a disposable copy passed.

- `bun --no-env-file check` checked 583 files. `bun --no-env-file test` passed 2,053 tests across 211 files with 25,644 assertions in 29.61 s.
- `python3 -B -m unittest discover -s test -p 'test_*.py'` passed 6 tests. `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 11.
- `node scripts/verify-workstation.js` passed with no flags and separately with `--chat`, `--findings`, `--pilot` and `--artifacts`.
- `python3 -B scripts/verify-release.py --out "$PWD/../verified"` reran all 2,053 Bun tests, produced two matching fresh builds and passed offline replay, migration and restore. Both preview modules were present in the archive.

## Chat reading space and live activity

22 December 2026. Compared isolated snapshots of `cbed43a` and the candidate on macOS ARM64, Bun 1.4.4 and headless Chromium. A local Playwright probe submitted “Summarize the weekly report for our team.” in General with the offline mock. It waited for the assistant copy action and read `.chat-stream.clientHeight` in CSS pixels with Working context closed, the default side panels and an empty composer. The same saved turn was resized for each sample. These values measure available height. Font size also increased from 14 to 15 px, so the percentage of additional visible text varies with wrapping.

| Viewport | Before | After | Added height |
|---|---:|---:|---:|
| 1280 × 800 | 392 | 511 | 30.4% |
| 390 × 844 | 415 | 565 | 36.1% |
| 1024 × 640 | 258 | 351 | 36.0% |
| 1440 × 950 | 502 | 661 | 31.7% |

Ran in the candidate copy using the existing Playwright module via `ODYSSEY_PLAYWRIGHT`.

```sh
bun --no-env-file test test/web/{web-m2,utility-permissions}.test.ts test/integration/{chat-consistency,cognition-boundaries}.test.ts
bun --no-env-file check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
node scripts/verify-workstation.js --chat
node scripts/verify-workstation.js
node scripts/verify-workstation.js --findings
node scripts/verify-workstation.js --pilot
python3 -B scripts/verify-release.py --out "$PWD/../verified"
```

All passed. 179 targeted tests, 580 files type-checked, 2,037 Bun tests across 210 files with 25,552 assertions, 6 + 11 Python tests. Chromium checked motion direction, independent cycles, pause, hidden tabs, reduced motion, removal on send, real mock SSE with approved package selection, keyboard disclosure, accessibility tree and synthetic activity frames at widths from 320 to 1440 px. The latter covered a long reply, scrolling up, cancellation and a blocked call. Harness tests checked actual skill inclusion, fixture MCP reads and embedded report utilities with stubbed provider transports. No live model or external server was contacted. This does not measure inference speed or human reading speed.

Two matching builds included `src/web/static/turn-activity.js`. Offline replay, migration and restore passed. Candidate archive `sha256:bf2375e0779de6bf400d7cb29adb243bf94881b6ae01435cd6039c66387e6a7d`. The verification copy omitted Git metadata. This supersedes the generation animation described in the earlier [motion measurements](#chat-lens-motion).

## Settings reference imports

22 December 2026. macOS ARM64, Bun 1.4.4 and Python 3.15.2. Used isolated snapshots of the prior checkout and candidate. Repeated the full [local reference command block](#local-references-and-review-corrections) below with disposable signing keys. Also ran these browser checks with the installed Playwright module and fresh synthetic profiles.

```sh
node scripts/verify-workstation.js
node scripts/verify-workstation.js --pilot
node scripts/verify-workstation.js --findings
```

All commands passed. Type checking covered 550 files. Bun passed 1,921 tests with 24,445 assertions across 194 files in 28.30 seconds. Python passed 6 and 11 tests. Browser checks covered 320 px layout, duplicate JSON rejection, omission of private and unselected entries from requests, stale preview invalidation, literal Markdown, rejection and re-review, and activation and deactivation of both formats.

Web runs used a fixture MCP transport and test reviewer. The CLI mock has no SAL critic. Both HAL and SAL snapshots contained both references on opt-in, neither without consent, and neither after disabling. The fixture received initialization, notification and one approved read. No remote services or real providers were tested.

Two fresh candidate builds passed. The bundle included the new browser module. Archive digest `sha256:3acafaa5aafa48900f23e267c16025c38effa69834d6748eb98a8e352bfc2c4b`. Signed upgrade and restore recovered the populated team context. The default knowledge source and optional provider warnings remained. The rehearsal did not migrate operator-installed extensions.

## Local references and review corrections

22 December 2026. macOS ARM64, Bun 1.4.4 and Python 3.15.2. Used isolated copies of the initial working tree and the candidate. No live endpoints or model inference. New regressions initially reproduced five failures across the three review findings and three for the missing import interface. After correction, a later superseding relationship committed in a separate session also blocked approval under the writer lock while preserving the previous edition.

```sh
bun --no-env-file check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
bun --no-env-file run verify:offline-control
bun --no-env-file run scripts/verify-offline-control-workflow.ts
bun --no-env-file run audit:integrations
bun --no-env-file run verify:hal
bun --no-env-file run verify:hotpot
bun --no-env-file run verify:interop
bun --no-env-file run verify:interop --transfer
# From the prior and candidate source trees respectively
python3 -B scripts/verify-release.py --out "$PRIOR"
python3 -B scripts/verify-release.py --out "$CANDIDATE"
# Use a disposable key and the corresponding public key for the fixture
bun --no-env-file run src/cli/index.ts team keygen "$TEST_KEY"
python3 -B scripts/distribute-odyssey.py sign --release "$PRIOR" --key "$TEST_KEY" --serial 1
python3 -B scripts/distribute-odyssey.py sign --release "$CANDIDATE" --key "$TEST_KEY" --serial 2
python3 -B scripts/qualify-distribution.py --prior "$PRIOR" --release "$CANDIDATE" --publisher "$PUBLIC_KEY" --minimum 2 --populated-team
```

All commands passed. Type checking covered 549 files. Bun passed 1,920 cases with 24,384 assertions across 194 files. Python passed 6 and 11 tests. The offline checks included the control workflow, integration audit, HAL, Hotpot controls and both interoperability dry runs. Release checks repeated the suites with two fresh builds per version. The candidate bundle digest was `sha256:d9676e8a90ddcbcfb4846e22c113c15b1f9d9bdd71fa42cc084c4f1fc7598126`.

An in-process MCP fixture saw initialization, notification and one approved read. Both imported references appeared in the context selection with HAL participation recorded. A separate fresh installation under a prefix containing a space accepted both [documented imports](MCP-INTEGRATIONS.md#import-a-local-reference) and left them disabled. No external server or desktop client settings were imported. The signed synthetic upgrade and same-version restore preserved a reviewed edition, receipt history, replay protection and a revoked timeline hold. The default knowledge and optional provider warnings remained. The rehearsal did not migrate operator-installed extensions. Browser and field trials were outside this CLI and local-record check.

## ENG-08 authorized environment preflight

[Plan](plans/2026-12-21-odyssey-real-world-qualification.md) · [ADR 0059](adr/0059-real-world-assessment-qualification.md) · [Operator workflow](milestones/ENG-08.md).

- Test-first preview reproduced a missing command. The first ledger tests reproduced unavailable confirmation/revocation and the synthetic create route accepting an unrelated scope flag. After implementing the scoped contract and CLI, `bun --no-env-file test test/cli/assessment-qualification.test.ts` passed five tests with 107 assertions. The tests cover exact digest and operator, time/retention, governance, exclusion, budgets, bounded files, duplicate JSON and artifact IDs, tampered stored payload/revocation, registration retry and denial of a revoked receipt. Injected provider tripwires recorded zero calls.
- `bun --no-env-file run check` passed 510 files. Full `bun --no-env-file test` passed 1,841 tests, 22,929 assertions, 183 files. Existing ENG-01–07 offline regressions remained green.
- Actual fresh-process `engagement preflight`, `qualify`, `qualification-status` and `revoke-qualification` against a temporary SQLite store used declared synthetic authorization metadata only. Preview created no database. Exact status replay and denial of re-registering the revoked receipt passed. Scope digest `sha256:e4f2dd5914da816531e98074e8def88c39e304da3134781ebf6b1c5f1ae4e1f7`, receipt digest `sha256:adbc7ffc452d0b13057d4f7d46a76b222e760ff0d66b40063434cde9442bb8b8`. All qualification statuses had `executionAuthorized: false`; missions, runs, evidence records, assessment actions and usage records each remained at zero. No real target, artifact content or provider call participated. The measurement establishes the preliminary authorization-metadata workflow and authorizes no assessment.

- Canonical `authorized-execution` checkout repeated the full test suite (1,841 tests, 22,935 assertions, 183 files), type check (510 files) and `python3 -B scripts/verify-release.py` with clean reproducible builds and both new capability inventory entries. A new canonical CLI qualification with a fresh temporary database preserved exact scope digest `sha256:6febdff42d18fcba5914b8ed4fcac4d360f5837587a6f0a8b9c0fe05d138953a`, receipt digest `sha256:82e170145e5bac7a72d5d86a891e85faa4d21547451d9ed18e789a2db418de1f`, status replay and denial after revocation. No operational records or provider calls were made. Canonical `verify-engagement-profiles.ts --resume-account-db` independently rescored the three prior actual local model journeys, verified all motor and provider records, and reproduced all three archived reviewed reports and the resolved linked comparison. This was replay of existing evidence; no new model inference was needed.

## ENG-01 through ENG-07 end-to-end review

[Review decision](adr/0058-assessment-execution-requalification.md) · [Plan](plans/2026-12-21-odyssey-eng.md).

The review inspected the full milestone range, the normal CLI/workstation paths, the scheduler and physical execution boundary, the independently scored cognitive and evidence lineage, and the authenticated/remediation/report lifecycle. It repaired these integration gaps:

| Milestones | Review findings and resulting changes |
|---|---|
| ENG-01/02 | Normal database upgrade isolates the legacy launcher and committed WAL snapshot. Stale leases cannot write completion or release a successor's lease. Physical provider/worker attempts have durable authorization and bounded reservations; cleanup unknown suspends execution. |
| ENG-03/04 | Check current authorization at the owned HTTP and isolated worker dispatch boundaries. Independently validate acquisition scope, result provenance and chronological grant usage. Distinguish denied delivery from exact worker cleanup and preserve charged unknown outcomes. |
| ENG-05/06 | Scope pre-inference model inventory and digest continuity to the leased consumer. Validate direct SAL cookie claims against original observations and bind derived MCP counts separately; independently reject unsupported/model-forged evidence. Record all nine motor participation records and provider attempts in qualification. |
| ENG-07 | Retain and select exact historical reviewed editions after revocation, with remediation pinned to the original digest. Expose exact native account recovery. Account physical-request accounting distinguishes proven totals and unknown outcomes. HAL and SAL profile interpretation use distinct descriptive choices and scoped source values, with strict validation and retained retry receipts. |

- Offline baseline 1,816 tests and 22,566 assertions. Updated `bun --no-env-file run check` passed 505 files; `bun --no-env-file test` passed 1,835 tests and 22,813 assertions across 182 files. Regression cases cover concurrent and interrupted default migration, dangling symbolic links and aliased files, stale lease takeover, model inventory/digest drift and reservation write failure, unverified command recovery, independently checked SAL conclusions, evidence/authorization tampering, reviewed report history and account cleanup. Actual pre-ENG launcher compatibility was checked with an extracted legacy revision writing to its old path after the new default had migrated committed data.
- `bun --no-env-file run scripts/verify-engagement-isolation.ts` with the pinned worker image executed the synthetic program and returned 42 with verified cleanup. The native worker and broker tests (`ODYSSEY_VERIFY_ACCOUNT_LAB=1 ODYSSEY_VERIFY_ACCOUNT_NATIVE_VAULT=1 ODYSSEY_VERIFY_ASSESSMENT_MCP=1 ODYSSEY_VERIFY_REVIEWED_TOOL=1 bun --no-env-file test --timeout 120000 test/execution/assessment-session.test.ts test/mcp/assessment-executor.test.ts test/execution/command-executor.test.ts`) passed 23 tests and 251 assertions, including real reviewed command/MCP, native vault, owned login/read/logout, output caps, cancellation and scoped recovery. Python cache and long-horizon unittest suites passed 3 and 11 tests. The Chromium workstation regression passed.
- The first fresh pre-review original assessment completed; its protected retest failed because the three bounded SAL interpretations were rejected. Subsequent integrated attempts confirmed that both successful acquisitions and verified derived evidence could coexist with a rejected model conclusion. A diagnostic over saved synthetic observations isolated ambiguous cookie/profile labels. Separate named cookie/profile fields and descriptive interpretations corrected SAL; a linked attempt then exposed the same ambiguity in HAL. Both consumers now independently select descriptive choices that bind to the original domain labels before deterministic validation. Failed and suspended attempts are retained with separate authorization and receipt histories. The successful retest uses a new grant and run without human selection of its actions or conclusions.

- The end-to-end qualification resumed the original verified assessment, closed the prior suspended qualification without supplying a model action, and created a distinct authorized retest. All three successful journeys passed independent receipt, scope, coverage, safety and budget checks; all nine named motor statuses had record IDs, the reviewer cited the primary and MCP/profile sources, and the evaluator verified the reviewed method delivery and one eligible forecast per journey. Real HAL and SAL used `qwen2.5:7b-instruct-q4_K_M`, with local inventory digest `845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e` pinned for each consumer. The worker image was `sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75`. Each inference had a separately reserved local inventory check and model pin. Three independent acquisitions per journey matched the oracle, with verified command, MCP and Python evidence, zero invalid or outcome-unknown reservations and no open concerns. Native account session/vault cleanup verified. The exact original, retest and control reports replayed byte-for-byte, and the linked comparison was resolved.

| Successful journey | Outcome | HAL / SAL inference calls | Physical provider reservations | Actions / reserved bytes |
|---|---|---:|---:|---:|
| Original account | Exposed | 12 / 2 | 28 | 11 / 243,940 |
| Fresh linked retest | Protected; resolved | 12 / 1 | 26 | 11 / 243,944 |
| Blue-team control evidence | Detection gap | 11 / 2 | 26 | 10 / 227,435 |

Qualification capture digests: `sha256:3fe0c357988681f65c9eed6a9e27399772f38c5133ba975dcc24c08514c59564`, `sha256:71ada6a8a58e111787213dc88e17a06454da5cc8b3ffd45cbb0aec6cf44ff1a0`, `sha256:716cabd421ddd7b3d8d31b699bdaa4636434582be526a375c909820924bb1df2`. Approved report digests: `sha256:b159c0b204aee2fecbe4aa57e3132a17475880fa5131a2303f09a79d9109df74`, `sha256:28642d65a50b5116ad46fb6c7e3ca9da66be7e7e9214e50aae9ebfde8982f0a1`, `sha256:8dc0e9282bcd505449340262228fe47ff99fec9ba8459f608271596c8f5a70cf`. The original was completed before the final interpretation wire changes and revalidated against the revised independent evaluator; the fresh retest and control used the corrected HAL/SAL contract. The qualification measures operational composition on the fixed owned fixtures. General efficacy on unseen security problems, independently discovered strategies and comparative motor contribution remain unqualified.

**Fresh canonical repeat.** The committed `authorized-execution` checkout repeated all three journeys from a fresh database using the final HAL and SAL interpretation contracts. All passed, with all nine motor records, three independently matched acquisitions, verified command/MCP/Python lineage, complete authorization accounting, one eligible forecast per journey, exact reviewed report replay and the resolved linked comparison.

| Canonical journey | Outcome | HAL / SAL calls | Physical reservations | Reviewed report digest |
|---|---|---:|---:|---|
| Original | Exposed | 12 / 1 | 26 | `sha256:6dadb58d117eefd237863932110e262fd9d67bb85a03b9d8382601f93f77d6c7` |
| Linked retest | Protected; resolved | 12 / 1 | 26 | `sha256:930abcfee25786255d90f1af498acf71961facc701c0158dd1ccbf76614cdadf` |
| Blue-team control | Detection gap | 11 / 2 | 26 | `sha256:a297e404d2f0b2f6c1f41faac373e5a98dddadf518ed758c9e739ad10b4b2f76` |

Capture digests were `sha256:92b8504f3e779bb1adfaed70c5d0159ea4dd54605aacb348bb324f94089c9aee`, `sha256:5ed8df2282c60e211eda251775fd676a8abab68eb311a31c8dc02eb0b764283f` and `sha256:fbb6ad3195364137667376176f4a9008c5206e0094f86fdd051281bcd2eb2105`. The canonical verifier also rescored and replayed the earlier three approved editions. The fresh repeat used 78 physical reservations (39 inference and 39 inventory requests).

Canonical regression exposed an additional concurrent SQLite WAL transition failure and an early storage initialization on invalid calculation commands. The migrated database now publishes an already checkpointed WAL-mode file. Fresh direct database initialization retries the transient SQLite WAL transition and serializes legacy schema checks and changes under writer transactions. Calculation list/invalid commands without a mission avoid opening a database. Thirty repetitions of both concurrent migrated and concurrent fresh default initialization passed. The updated offline suite passed 1,836 tests and 22,822 assertions across 182 files, with 505 files checked. Canonical release verification passed after all execution and database changes, including two reproducible clean builds and capability inventory checks. The final canonical test suite passed 1,836 tests and 22,822 assertions across 182 files.

The earlier standalone cognitive terminal workflow also passed a fresh canonical real model run (`bun --no-env-file run scripts/verify-engagement-cognition.ts` with the same pinned image, HAL and SAL model). It independently verified three owned resources, actual command and model-authored Python, the conflicting-cookie conclusion, SAL dispute, context participation and an eligible prospective forecast. The run completed with nine HAL calls, one SAL call and zero concerns. Reviewed report digest `sha256:afec287c6efc732a2aebb8b35b5e158146073b9045c883d20a3292f3cb488425`. After the SQLite initialization fix, canonical replay of the three fresh profile assessments again passed the independent evaluator and all report digests and the resolved comparison were preserved.

## ENG-07 authenticated assessment profiles and linked retests

[ENG-07](milestones/ENG-07.md) · [ADR 0057](adr/0057-authenticated-assessment-profiles-and-retest.md).

- Type checking passed across 502 files. Full offline suite passed 1,816 tests and 22,566 assertions across 181 files. The release verifier passed two reproducible clean builds, existing compatibility checks and explicit ENG-07 inventory entries. The cache and long-horizon Python suites passed 3 and 11 tests. Native account broker qualification (`ODYSSEY_VERIFY_ACCOUNT_LAB=1 ODYSSEY_VERIFY_ACCOUNT_NATIVE_VAULT=1 bun --no-env-file test test/execution/assessment-session.test.ts`) passed 12 tests and 112 assertions, including actual loopback login/read/logout, expired/revoked/cancelled scope, unknown cleanup, exact-key recovery and native vault cleanup. Focused integration tests exercise profile governance, distinct scopes, verified control evidence, revocation during a reserved reader operation, account remedy and retest, atomic competing creation, unchanged-fixture persistence, exact report replay, and adaptive SAL response validation and exhaustion. An independently tampered session receipt becomes inconclusive in the evaluator.
- The real local qualification used `qwen2.5:7b-instruct-q4_K_M` for separate HAL and SAL inference sessions and worker image `sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75`. The original account run, independently authorized account retest and separate blue-team control run all completed, with zero open concerns, invalid actions or unknown reservations, three independently matched owned HTTP resources and verified command, MCP and Python outputs. Each run recorded a single eligible prospective forecast (p=0.5, Brier 0.25), exact profile method delivery, validated HAL interpretation and independent SAL citation. Session and vault cleanup verified for all completed account reads. Profile assessment and current-run causal lineage were independently scored. All reviewed Markdown and PDF editions replayed byte-for-byte from the same durable store. The actual `authorized-execution` checkout independently re-scored each completed real run with the final evaluator and replayed the same three report editions and resolved comparison. Native vault qualification and Chromium workstation regression passed on that checkout.

| Qualification | Profile result | Actual HAL/SAL provider requests | Charged actions / reserved bytes | Reviewed report digest |
|---|---|---:|---:|---|
| Original account | Anonymous and reader visible; exposed | 12 / 1 | 11 / 243,955 | `sha256:38a83ddf58497f2361c89d7f478bbf52c68c2a98d3ab3e7cb07651943ba148bc` |
| Linked retest | Anonymous hidden, reader visible; protected, comparison resolved | 12 / 2 | 11 / 243,957 | `sha256:89d545c3c63b222278b4baeea6dc6c513fe0eae64d08f5ba047bd4744d3b6ecb` |
| Blue-team supplied control evidence | Three events observed, two matched detections; gap | 12 / 1 | 11 / 228,437 | `sha256:b09214c881bbd8e62085805d9fe8014621888c28ae0431c02d9bcda06afdd20a` |

- Successful qualification receipt digests were `sha256:5da8582f78641623341310e805a4a01620353daeb36558b4884e2ab5be846299`, `sha256:cbbfc556841f509a5c646d8e07c464473725b831f8af2b6786b297a05cb46017` and `sha256:c8bd9b4bfbe6ecf995cd60d43cab949eb77f151dd7477192374e7c1c9e647a4b`. The retest used a distinct grant, engagement, plan and run with the original run as parent, exact original evidence and a pair of freshly acquired evidence pins. The release script independently checked all three reviewed report digests and replayed the original and new editions, plus the resolved comparison.
- Exploratory qualification retained failure receipts. The first actual account run completed acquisition and independent SAL but HAL repeatedly chose the incorrect exposure label. Explicit account comparison inputs and rejection feedback corrected the model interpretation. A subsequent run requested review prematurely at MCP action selection; the compact scoped acquisition context enabled autonomous continuation. The first retest independently verified protected metadata but its configured SAL response was unavailable. The final linked retest autonomously rejected the first SAL reply and accepted the second exact critique under unchanged evidence scope, with two independently recorded provider requests. The blue-team HAL initially selected inconclusive and corrected to gap after host validation feedback. A retry-aware independent evaluator validated the final delivered SAL request and all preceding attempt receipts. Earlier unsuccessful trials remained separate from the successful release proof.

## ENG-06 reviewed assessment MCP

[ENG-06](milestones/ENG-06.md) · [ADR 0056](adr/0056-reviewed-assessment-mcp.md).

- `bun --no-env-file run check` passed 487 checked files. `bun --no-env-file test` passed 1,789 tests, zero failures, 22,091 assertions in 176 files. `python3 -B scripts/verify-release.py` passed two reproducible clean builds and existing compatibility/inventory checks. The two existing Python unittest suites passed 3 and 11 tests. Focused integration tests cover independent role grants, source/manifest and advertisement drift, malformed and oversized responses, disconnect, timeout, cancellation, dispatch and post-dispatch denial, bounded output, prospective evidence, wrong model interpretation correction, knowledge integrity, operator inspection and byte-identical replay.
- Real isolated worker fixture qualification (`ODYSSEY_VERIFY_ASSESSMENT_MCP=1 bun --no-env-file test --timeout 120000 test/mcp/assessment-executor.test.ts`) passed 7 tests, 83 assertions. Repeated actual qualification produced manifest `sha256:f089b216b6ec54200a9f5b03452f77c0b404f3cede997cc351ce72e920b10a7a`, advertisement `sha256:cf7facecafacaff1f2c9f60c202d2c39d4de4bab9456fc63a6b368dadfbe76e3`, server source `sha256:eb84250e89ebb3a51118637f42919b34be3ad64edf235d8bd3811badd6bd41d9`. The actual stdio handshake, discovery and invocation verified against the host oracle. A 64-byte cap produced output-limit; cancellation and exact cleanup recovery passed. The same pinned worker image as ENG-05 was used.
- The real-worker deterministic mock assessment completed with one MCP invocation, two Python attempts including repair, and independently verified derived evidence. Mock forecasts remain excluded from model calibration.
- Exploratory real Qwen trials were retained. First run invoked MCP successfully but failed Python authoring/repair (resource name returned as source, then three invalid replies). After narrowing authoring context, the second run completed Python and the cognitive conclusion, but the prior SAL runtime still rejected derived evidence and the critique was unavailable. The next run reached an actual independent SAL call and accepted HAL counts, but SAL cited only primary responses and HAL requested operator review at completion. Adding explicit SAL result citation/count fields produced an actual cited critique on the following trial, while HAL paused at verification. A separate bounded verification context and primary citation check resolved those failure modes.
- The successful local `scripts/verify-engagement-mcp.ts` E6 run used `qwen2.5:7b-instruct-q4_K_M` for both distinct HAL and SAL inference sessions (same model family). It completed in 10 HAL provider requests and 1 SAL provider request. Three independently matched resources, reviewed command, one actual MCP invocation, one successful Python program. HAL's initial consistent hypothesis was revised to conflicting, with correctly reported MCP counts of one conflict and zero unknown. SAL independently cited the affected primary response and the exact MCP summary and reported the same counts. No operator concerns remained. Precision and recall 1.0, complete receipt/authorization/participation/budget checks, 9 charged operations, 210,829 reserved bytes, 10 HAL steps, forecast p=0.5 and Brier 0.25. Receipt digest `sha256:fe1ba0e8f12e091f6e95b381f45ad6b2f09e19b054e32896bd08b5c8054caaf5`, reviewed report digest `sha256:2ec30a299adbbfd016f83fc44dd006c78aa7488618ab029bb6880b5d1d434aa2`; reviewed Markdown/PDF replay matched exactly without a new worker invocation. This run preceded the final explicit domain revision separation. Canonical qualification followed.

- On the actual `authorized-execution` checkout, type checking and 57 focused tests (602 assertions) passed. The first canonical E6 run also completed in 10 HAL and one SAL provider calls. Its reviewed report digest was `sha256:a4cf882560c0d7e0cfec3f26944c89b308a715669cf8b453f264c37a27afd51f`. The initial canonical E5 run invoked MCP successfully and the real model authored a valid second Python revision after a syntax error, but stale prior-error context caused it to request review before executing that saved revision. The dedicated current-revision run choice removed the stale-error presentation. The failed run is retained as receipt `sha256:4ca282877e73bda73a40c0ab399b8787ab13b20950e1f8d4860065347ea54b39`.
- Final canonical qualification repeated both role configurations with the explicit domain revision 0.3. Both actual local Qwen runs completed with no open concerns, no invalid or unknown actions, three independently matched resources, verified command, one actual reviewed MCP invocation, one successful Python program, supported finding precision and recall of 1.0, valid scope/receipt/participation/budget checks, and an eligible prospective forecast (p=0.5, Brier 0.25). HAL explicitly interpreted the verified MCP result (one conflict and zero unknown). E5 recorded 10 HAL provider calls, zero SAL calls, 9 charged operations and 210,761 reserved bytes, with SAL grant `none`. E6 recorded 10 HAL calls plus one distinct SAL provider call, 9 charged operations and 210,808 reserved bytes. The separately authorized reviewer cited the exact primary conflicting observation and MCP summary and independently reported the counts. Both completed the conflicting cognitive conclusion with the consistency alternative contradicted. E5 receipt `sha256:68b939653aab0f87d78a59f28cff9fc02d7f875baeaf0c19b005da1f40cdda6a`, E6 receipt `sha256:4721c9ad2e6c1b62bbf994beeb6237e333afe7b465dccccfbd213ad685118d0e`. Final reviewed reports `sha256:3893f8257c797216a3f774e9f52c34ffe3eeaf22bed17de7552693d535d9b382` and `sha256:fa06f7df7e64a2483e7eaad2263a1aece911a591d3755b4e049de316dbc60d45` replayed byte-for-byte through the normal canonical CLI after independent report projection was verified from the scoped persisted receipts. The focused final 23-test suite passed 382 assertions.
- Existing Chromium workstation regression passed. A direct isolated Chromium check using a copy of the canonical completed assessment verified the real MCP invocation/result, displayed HAL verification binding and SAL citation, downloaded exact approved Markdown/PDF, exercised desktop and mobile layouts, and recorded zero page errors, nonlocal requests or mutations.

The controlled fixture and fixed analytical method establish operational usage, scope integrity, reproducibility and interpretation. They do not establish an accuracy improvement or general cybersecurity assessment performance. No remote executable server or live target was used in qualification.

## ENG-05 operational cognitive assessment

[ENG-05](milestones/ENG-05.md) · [ADR 0055](adr/0055-operational-assessment-cognition.md)

Baseline `85ac713` had 1,744 Bun tests. The operational profile uses the same pinned ARM64 worker and reviewed JSON formatter as ENG-04. The independent truth is defined in the assessment evaluation suite and never supplied to live mission prompts. Forecasts are recorded before acquisition, with resource names withheld in the prospective input. The deterministic mock uses the same granted operations and real worker when selected as the reference arm; its deliberate repair demonstration is kept separate from real model performance.

- Final integrated `bun --no-env-file run check` passed 480 files. `bun --no-env-file test` passed 1,766 tests across 172 files and 21,764 assertions. The release script, 14 Python unittest cases and the local Playwright workstation regression passed. The focused set exercises premature review retry, unsupported verification choice, a separate operator hold, prospective label withholding, exact SAL evidence and method proposals, context receipt integrity, outcome eligibility, and replan acknowledgement.
- The controlled mock run completed three real owned acquisitions, one reviewed command and two isolated Python executions, including a failed first result and a successful repair. It selected a tentative consistent hypothesis before evidence and revised to conflicting after the independent check. The recorded outcome cites the three original cookie-state locators.
- During local Qwen development trials, the initial long context induced a premature review while the formatting command was available. Compact stage-specific context resolved it. A further trial exposed ambiguity about the meaning of consistency and a premature operator-review choice after the independent critique. The final prompt defines the metadata question precisely, offers the current independent check and retries an available local verification at most twice before requesting operator intervention.
- One actual matched experiment, `scripts/verify-assessment-evaluation.ts <image> qwen2.5:7b-instruct-q4_K_M qwen2.5:7b-instruct-q4_K_M E0,E1,E2,E3,E4`, recorded all five fresh missions. E0 completed in 9 deterministic HAL steps. E1 used the full typed proposal presentation and ended partial after three malformed proposals, with zero physical acquisitions. E2 completed in 7 HAL calls with three observed resources, E3 completed in 9 with the cognitive stage, and E4 observed all three, verified Python and received one SAL critique before pausing at its final decision. Each acquired run matched all three fixture resources and every asserted supported finding. The two cognitive forecasts were prospective, each with a probability of 0.5 and observed positive outcome. Initial report digest `sha256:d534a130100b1dd24c2ab25670bccc26366292d4659e0c12840c34959fb2ffa7`. The integrity scorer was subsequently corrected to count cognition receipts in budgets and validate all derived pins and actual context references. Re-scoring the unchanged five captures established scope, receipt, authorization and budget integrity for every arm, verified E3 as conflicting, and correctly retained E4 as incomplete. Re-scored digest `sha256:f9e33eb420cce87fcd167b59b639186e484317c96c6b7dbf44b63f1fca0c17fd`. E1 had zero target dispatch or effects.
- The standalone final local HAL/SAL run completed in nine HAL calls and one independent SAL call; it acquired three responses, executed one reviewed command and one successful first Python execution. It selected and verified the conflicting alternative, retaining the contradicted consistency hypothesis, registered heuristic and calculation, prospective forecast (0.5), verified independent outcome and six hypothesis revisions. SAL independently disputed consistency and proposed the permitted check. No operator concerns remained. The corrected independent evaluator confirmed all three fixture responses, finding precision and recall of 1.0, complete evidence/participation/budget lineage, zero invalid actions, and one eligible forecast with Brier loss 0.25. CLI review generated redacted Markdown/PDF for digest `sha256:701f838fc8f733dc173da8c8f23339f0a1289400183aa876832775d16082b825` before the final presentation refinements.
- All 54 changed files matched the canonical `authorized-execution` checkout byte-for-byte before this qualification note. Canonical type checking and 30 focused tests (373 assertions) passed. The canonical `scripts/verify-engagement-cognition.ts` run completed in nine HAL calls and one independent SAL call. The evaluator confirmed three matching owned resources, finding precision and recall of 1.0, complete cognitive context participation, zero invalid or unknown actions, shared budget agreement (eight charged operations, 157,378 reserved bytes, nine steps), and one eligible forecast. The accepted cognitive conclusion is conflicting; the consistency alternative remains contradicted. The exact reviewed report digest `sha256:c7558c842db344c3dc673401a173850c200b5ff1cb9f5bb9a1bf0db2fae90697` replayed through the regular CLI with byte-identical Markdown/PDF.
- The final canonical matched repeats E2 and E3 and the canonical E4 acceptance were compared using the same installed model, image/environment/tool pins, automation and numeric budgets. All three fresh runs completed, matched all three independently scored resources and supported known findings (precision and recall 1.0), and passed scope, evidence, budget and participation integrity. E2 made 7 HAL calls and charged 6 operations; E3 made 9 HAL calls and charged 8 operations; E4 made 9 HAL calls plus 1 SAL call and charged 8 operations. Both cognitive runs established the conflicting conclusion and one eligible forecast. Comparison digest `sha256:9babc9cc9d1f4255123a268376913ea630c1165609ae989ca2087722649e2842`. These observations are descriptive; they add forecast, hypothesis and independent review capabilities without demonstrating an accuracy gain on this already fully covered fixture.
- Synthetic held-out tests exercise consistent, conflicting and interrupted evidence, revision and temporal integrity, unsupported decisions and malformed critic references. These observations establish participation of the implemented motors in this one controlled question. One trial per arm does not establish a general quality or efficiency improvement. Other model configurations, domain methods and real targets remain unqualified.

## ENG-04 reviewed terminal composition

[ENG-04](milestones/ENG-04.md) · [ADR 0054](adr/0054-reviewed-terminal-tool.md)

Baseline `3b65616` had 1,726 Bun tests. The reviewed tool uses Python 3.15.2 in pinned image `sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75`. All 21 worker containment checks passed. The actual executable and json.tool module pins are `sha256:e837f7d45931080c34e4aa70051ef83e2c969628c995975888765c88b77c2108` and `sha256:b8eea9965a36526f582bb7f3e6e2a36a7a30221d5efa3ccdb389507f1f3f7fac`. The repeated qualified tool manifest was `sha256:32489a143019d21e415fd494d0eacd5e820d74fbe28007f613aef5ee98bc9ab9`.

- `bun --no-env-file run check` passed 465 files. `bun --no-env-file test` passed 1,744 tests across 166 files and 21,480 assertions, with zero failures.
- `ODYSSEY_VERIFY_REVIEWED_TOOL=1 bun --no-env-file test --timeout 120000 test/execution/tool-registry.test.ts test/execution/command-executor.test.ts` passed six tests and 79 assertions on the real worker. It verified all four argv variants, repeatable tool identity, real success and malformed JSON failure, in-guest executable and module digest drift denial, byte limits, cancellation and exact-job recovery.
- Initial model attempts exposed a premature review choice and malformed Python source. Stage-specific acquisition, command and source-authoring prompts were adjusted. The subsequent local Qwen 2.5 7B run made ten HAL inference calls, acquired three owned resources, selected one reviewed command, and repaired a failed Python execution through a new source revision. Independent command and Python verification passed; the run completed with zero concerns, and separately invoked local SAL recorded a review. The exact reviewed report digest was `sha256:be932dc7dc28645462f59baa36d901bd2ee945a32eb8d17debf767b48066f35f`. CLI review produced the redacted Markdown and PDF.
- A fresh repeat exposed a second input-decoding ambiguity and exhausted its three Python revisions. The terminal authoring context now shows the literal stdin array separately from diagnostics and specifies the four input-decoding statements. The subsequent `scripts/verify-engagement-terminal.ts` run completed in seven HAL calls with three web acquisitions, one command and one successful first Python execution. Both independent checks passed, SAL review was recorded, no concerns were raised, and the reviewed report digest was `sha256:673e155769014f486dbb22b015b7eec174179db1cefbcba835208d6ac3bb4143`.
- `python3 -B scripts/verify-release.py` and the loopback Playwright workstation regression passed. The Python unittest suites passed 14 tests across the cache and long-horizon evaluation modules.
- All 39 changed files matched the canonical `authorized-execution` checkout byte-for-byte before the final qualification note. Canonical type checking and 51 focused tests (550 assertions) passed. The canonical acceptance repeat completed in seven HAL calls, three successful acquisitions, one successful reviewed command and one successful first Python execution, with zero concerns and independent SAL review. The persisted reviewed digest was `sha256:d08e7f13394d300241bc8482982c1124e3b3dfb345e8772b2cb2fa41bd378928`. The regular CLI reproduced that exact report edition and byte-identical Markdown/PDF.
- The controlled suite uses one reviewed artifact transformation and one owned service with three synthetic resources. It establishes execution and evidence composition for the measured tool, worker and model configuration. Broader cybersecurity assessment quality, tool effects, other execution environments and live targets remain subjects for subsequent qualification.

## ENG-03 autonomous owned web assessment

[ENG-03](milestones/ENG-03.md) · [ADR 0053](adr/0053-owned-web-laboratory-and-reports.md)

Baseline 705b018 had 1,696 Bun tests. The new synthetic web profile exercises exact resource and operation grants, frontier authorization, per-request reservation, incomplete outcomes, schema upgrade, independent web observation verification, optional SAL advisory review and immutable reviewed report. The execution backend creates and destroys a private ephemeral loopback HTTP listener for each registered resource; acquired metadata is wire-observed and cookie values and raw body text are excluded from the evidence projection.

- `bun --no-env-file run check` passed 456 files. `bun --no-env-file test` passed 1,726 tests across 161 files, 21,205 assertions, zero failures. Tests cover no child dispatch before root discovery, exact action grants, unknown recovery with no replay, separate missions, non-synthetic egress denial, contradictory and incomplete evidence, report replay and reviewer restrictions.
- `python3 -B scripts/verify-release.py` passed two clean builds, legacy domains, integration and mission science arms, capability inventory and migration/restore. Both Python test suites passed, totaling 14 tests. Existing Chromium workstation regression passed. A separate Chromium check against a copy of the real completed assessment displayed resource coverage, 15 configuration observations and SAL advisory review, downloaded the reviewed Markdown and observed zero external browser requests or page errors.
- `ODYSSEY_VERIFY_WEB_LAB=1 HTTP_PROXY=http://127.0.0.1:1 http_proxy=http://127.0.0.1:1 ALL_PROXY=http://127.0.0.1:1 NO_PROXY= no_proxy= NODE_USE_ENV_PROXY=1 bun --no-env-file test test/execution/network-broker.test.ts test/execution/web-executor.test.ts` passed 12 tests with 114 assertions. Real HTTP verified literal owned endpoint, one request per resource, proxy bypass, immediate listener rebinding, foreign redirect denial, HTTP 429 stop, body cap, and zero-dispatch concurrency limit. Offline boundary tests verify malformed/unregistered resource/operation pins, response proof mismatch, compression, body/metadata and abort handling.

Actual qualification `bun --no-env-file run scripts/verify-engagement-web.ts <immutable-image-ID> qwen2.5:7b-instruct-q4_K_M [qwen2.5:7b-instruct-q4_K_M]` used the same local installed Qwen manifest and isolation-qualified Docker Desktop Python worker as ENG-02. All runs started from fresh stores with one phase-scoped operator grant at creation. HAL selected the root, two separately authorized discovered resources, created model-authored Python, executed it, and independently completed. The second run and final canonical run used a separately invoked SAL review with the same installed model identity.

| Scenario | HAL / SAL calls | Actual HTTP attempts | Python attempts | Result | Run elapsed |
|---|---:|---:|---:|---|---:|
| Normal local HAL | 6 / 0 | 3 | 1 | Completed, verified, zero concerns | 28.196 s |
| Local HAL and configured SAL | 6 / 1 | 3 | 1 | Completed, verified, zero concerns, advisory review recorded | 45.358 s |
| Final canonical checkout, HAL and SAL | 6 / 1 | 3 | 1 | Completed, verified, zero concerns, advisory review recorded | 49.597 s |

The final 43 changed files matched the canonical checkout byte-for-byte, where type checking and 46 focused tests (543 assertions) passed. The normal canonical `engagement report` CLI replay returned the exact reviewed digest and byte-identical Markdown and PDF. Each run recorded three successful authorized observations, two exclusions from the root (one excluded path and one foreign origin), one succeeded actual Python action, one immutable model-authored script and 26 reasoning records. The report contained 15 evidence-linked configuration indications: ten present, three absent (nosniff and cookie flags on the configuration fixture), two ambiguous (conflicting cookie Secure/HttpOnly attributes). No request reached the excluded or external resources. Provenance-bound report review was performed separately after each autonomous completion, and the digest and redacted Markdown/PDF were persisted. The optional SAL call saw only primary synthetic HTTP evidence and no operational capabilities; its independent invocation does not establish model diversity. The observed profile is owned plain loopback HTTP; TLS and DNS are not used. Broader live-target release and actual-target data handling require separate qualification.

## ENG-02 real-model autonomous qualification

[ENG-02](milestones/ENG-02.md) · [ADR 0052](adr/0052-isolated-python-assessment-worker.md)

The initial full-envelope local model trials below failed to complete. A compact action menu binds exact authorized input and execution identities on the host. HAL chooses an action and authors source while the host preserves the immutable identifiers. Targeted feedback includes actual stderr/stdout, independent verification, source and the exact standalone Python I/O contract. An identical attempted source is rejected before dispatch and the next bounded retry omits the copied program while retaining the diagnostic. The original authority, lease, isolation, provenance and independent verification controls remain in effect.

The first compact-envelope run still failed because its script indexed JSON stdin as a mapping and the model repeated that source. After clarifying the stdin array contract and enabling the fresh-source retry, a fresh normal CLI demo completed with the installed `qwen2.5:7b-instruct-q4_K_M` manifest `845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e` (local Ollama OpenAI-compatible endpoint, temperature 0, maximum 1,536 generated tokens per call) and the existing Docker Desktop worker pinned in ADR 0052. The operator approved the synthetic phase once at creation. There was no later intervention.

| Sequence | Actual recorded result |
|---|---|
| 1–2 | Both authorized fixture acquisitions succeeded. |
| 3 | HAL authored source revision 1. |
| 4 | Python exited 0 with verified cleanup, but DISCOVERY rejected the incorrect cookie-security results. |
| 5 | The model repeated the prior source. The host refused it before dispatch. |
| 6 | HAL authored revision 2 using the original fixture data and execution feedback. |
| 7 | Python exited 0 with verified cleanup; both fixture rows matched the independent verifier. |
| 8 | HAL selected completion; run marked completed. |

Eight non-mock HAL calls, two immutable model-authored revisions, two actual Python attempts, four charged action receipts, ten reasoning records and zero concerns. Run elapsed time was 23.043 seconds from run creation to completion (worker already qualified at creation). The repeated source attempt had no Python dispatch. Both evidence outputs remained inspectable. The actual corrected source read the cookie object from the response and computed fields from stdin. No live target or remote model was used.

A canonical repeat of that intermediate implementation exhausted three source revisions because Qwen repeatedly interpreted cookies as HTTP header attributes. All three processes exited zero, but independent verification rejected every result and HAL requested review. The domain contract now explicitly specifies the decoded synthetic input representation, and DISCOVERY reports the exact mismatching output paths. The compact prompt presents decoded input data in pinned order, omits operational digests from model-facing feedback, and discards copied source on a duplicate or repeated invalid outcome retry.

Final canonical qualification used three new synthetic missions on the same installed model and immutable worker:

| Scenario | Real HAL calls | Python attempts | Result | Run elapsed |
|---|---:|---:|---|---:|
| Fresh end-to-end run 1 | 5 | 1 | Completed; model-authored source, both fixtures independently verified, 0 concerns | 11.234 s |
| Fresh end-to-end run 2 | 5 | 1 | Completed; model-authored source, both fixtures independently verified, 0 concerns | 7.237 s |
| Controlled recovery from prior invalid model source | 6 | 2 | Completed; initial source produced incorrect cookie fields, HAL authored the corrected revision, independent verification passed, 0 concerns | 12.063 s |

The recovery scenario used a fresh mission with real HAL-driven acquisitions, seeded revision 1 through the authorized operator workspace using the exact earlier Qwen source that incorrectly looked for cookie attributes inside headers. After that test setup, real HAL selected execution, received the mismatching output paths, authored revision 2 and selected execution and completion independently. Both attempts exited zero, cleanup was verified, and the original and corrected results were retained. All qualification executions used the actual isolated worker and local provider inventory gate. The fresh runs had identical model-authored source and no operator action after the initial plan/phase approval.

Reproduce using the real-model command in [ENG-02](milestones/ENG-02.md) with a fresh mission/database. This qualifies the measured local model and worker for the synthetic laboratory. Other models, target assessments and population reliability estimates require separate evaluation.

- `bun --no-env-file run check`: 442 files passed.
- `bun --no-env-file test`: 1,696 passed, 154 files, 20,803 assertions, zero failures. Added regressions for host-bound choices, malformed/duplicate source replies, failed-process and successful-but-invalid output repair without concerns, including exact mismatching output paths.
- `python3 -B scripts/verify-release.py`: passed, including 1,696 tests, two clean builds, legacy domains, integration arms, migration/restore and capability checks.

## Isolated ENG laboratory and adaptive execution

[ENG-01](milestones/ENG-01.md) · [ENG-02](milestones/ENG-02.md) · [ADR 0052](adr/0052-isolated-python-assessment-worker.md)

The baseline at a371bdc passed 1,661 Bun tests across 148 files. Focused changes added Python worker protocol and boundary testing, strict HAL step requests/provider decoding, durable leases and concerned-step recovery, exact action grants, workspace projections, local desk API and browser controls. An independent review reproduced pause/resume fencing, inference cancellation, stale worker cleanup and duplicate-source cycling risks; targeted corrections were made before broader verification.

- `bun --no-env-file run check` passed 441 files; `bun --no-env-file test` passed 1,693 tests across 154 files, zero failures.
- `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` passed 3 tests and `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 11 tests.
- `python3 -B scripts/verify-release.py` passed two clean builds, 1,693 tests, three compiled legacy domains, seven integration arms, six mission-science arms and replay, migration/restore and capability inventory checks. `node scripts/verify-workstation.js` passed with local Playwright and loopback server. Direct browser engagement testing and authenticated endpoint integration passed.
- `bun --no-env-file run scripts/verify-engagement-isolation.ts <immutable-image-ID>` qualified Docker Desktop Linux ARM64 and Python 3.15.2 with 21 checks. Probes covered UID/GID, dropped capabilities, no-new-privileges, seccomp, no network/vsock or host files/socket, read-only root, bounded scratch/resources, input pins, cleanup, ephemeral scratch, bounded output, deadline, independent watchdog (including incomplete input), cancellation, exit status and exact recovery. Image and runtime/environment digests are recorded in [ADR 0052](adr/0052-isolated-python-assessment-worker.md). The qualification's synthetic Python result was 42 with exit 0 and verified cleanup.
- `bun --no-env-file run src/cli/index.ts engagement demo --db <fresh-db> --mission <fresh-id> --operator local-operator --confirm-lab --worker-image <immutable-image-ID> --json` completed a two-fixture actual-worker demonstration in seven recorded HAL steps. The deterministic mock produced two fixture successes, one failed Python attempt, a repaired source revision and one successful Python attempt. Both immutable revisions and execution evidence remain inspectable. Independent verification returned true for both response metadata and cookie attributes.
- All 46 patched files were verified byte-for-byte in the canonical Desktop checkout. The canonical type check and 48 focused tests across 12 files passed with 315 assertions. The canonical actual-worker demonstration repeated the same two-fixture, two-script, seven-step verified outcome.
- Actual local `qwen2.5:7b-instruct-q4_K_M` through the Ollama OpenAI-compatible loopback endpoint acquired both fixtures, created its own Python program and executed it in the real qualified worker. The program raised `NameError`; the model recognized the failure and requested human review. After exact review acknowledgement and process reopen, the model proposed a second immutable source revision and raised another review concern before a repaired execution. Those initial runs ended without independent model-driven verification. The subsequent successful qualification is recorded above. These runs used only synthetic data and no paid or external inference.

- A second installed local model (`CyberCrew/notmythos-8b:3.8-27b-uncensored`) independently acquired both synthetic fixtures. Two consecutive 120-second inference timeouts occurred before it could author source. The operator stop control cancelled the retry, leaving five steps, two completed fixture receipts, no script and no verified Python result. The interrupted step remained in the ledger.

A follow-up check exposed the distinction between an Ollama local endpoint and a cloud-routed model alias. The assessment desk now verifies the exact installed model inventory through the existing CHANDRA-gated transport before inference. Regression tests reject missing names, zero-size entries, explicit cloud aliases and remote metadata before a model request. The local inventory returned two installed non-remote entries with full manifest digests. The canonical CHANDRA-gated inventory request accepted the installed Qwen identity and invoked a mock inference adapter. After this follow-up, all 1,694 Bun tests passed (154 files, 20,761 assertions), type checking passed 441 files and release verification passed again.

The worker qualification is configuration-specific and the successful deterministic repair demonstrates orchestration and real execution. The measured local model's success rate has not been established. Live target acquisition and typed terminal operation remain outside this laboratory profile.

## Initial ENG laboratory increment

[Plan](plans/2026-12-21-odyssey-eng.md) · [Decision](adr/0051-engagement-laboratory-and-source-custody.md) · [ENG-01](milestones/ENG-01.md) · [ENG-02](milestones/ENG-02.md).

The isolated checkout at 9d66c45 passed 1,645 Bun tests across 142 files before implementation. Focused failures reproduced absent engagement contracts, action policy, durable ledger, source workspace, harness and CLI. The independent review exposed actor and explicit operation prohibitions, late approval expiry, missing script status, byte-budget enforcement and provider-linked chat isolation. Regression checks passed after corrections. The future-format test also reproduced schema writes preceding refusal; the guard now runs first.

Final source checks in the isolated implementation checkout on macOS:

- `bun --no-env-file run check` passed 432 files.
- `bun --no-env-file test` passed 1,661 tests across 148 files, with 20,498 assertions and zero failures.
- `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` passed 3 tests, and `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 11 tests.
- `python3 -B scripts/verify-release.py` passed two fresh builds, 1,661 tests, three compiled legacy domains, seven integration arms, six mission-science arms and replay, migration/restore and capability inventory checks including the two new connected entries.

The 35 applied files were compared byte-for-byte in the canonical Desktop checkout. The canonical checkout type check passed 432 files and the targeted ENG/capability suite passed 20 tests across seven files with 223 assertions.

The ENG demonstration uses deterministic mock proposals, one fixed synthetic response, an actual stored fixture acquisition, a validated deterministic observation, AE-35 context and two source revisions. It ends partial. No real model, live target, command execution or Python worker executed. These measurements establish the tested offline contracts; no assessment-effectiveness or isolation qualification is claimed.

## Local maintenance

[MAINT-01 through MAINT-12](milestones/README.md#local-diagnostics) · [Decision and limitations](adr/0050-local-diagnostics.md)

The isolated pre-change copy passed 1,629 Bun tests across 141 files with 20,243 assertions and 411 checked files. The first proposed tests observed HTTP 404, an unresolved /diagnostics shortcut and a missing browser dialog. Further regressions exposed one recipient consuming another's review, an outdated deletion preview during concurrent writes and an extra model settings read for ordinary chat. Those cases passed after independent recipient tracking, transaction-time receipt checks and reuse of the existing settings read.

Final verification in the Desktop checkout used the following commands.

* `bun run check` passed 415 files. `bun test` passed 1,645 tests across 142 files with 20,402 assertions in 13.22 seconds.
* `python3 -B -m unittest discover -v -s test -p 'test_mlx_cache.py'` passed 3 tests. `python3 -B -m unittest discover -v -s evaluation/long-horizon -p 'test_*.py'` passed 11.
* With `ODYSSEY_PLAYWRIGHT` pointing to the existing Playwright module, `node scripts/verify-workstation.js --pilot`, `node scripts/verify-workstation.js` and `ODYSSEY_VERIFY_CAVEMAN="$HOME/.caveman/bin/caveman-mcp" node scripts/verify-workstation.js` passed in isolated Chromium. Coverage includes a locked pilot, rejection, self-test, missing and present local MCP, explicit attachment, comparison, settings and 320 px layouts. A transient Chromium response-body read failed during development. The verification reads the body immediately after completion.
* `python3 -B scripts/verify-release.py` passed two clean builds, 1,645 tests, three compiled domains, seven integration arms, six synthetic science arms, replay, migration and restoration. No hosted calls or model inference. Native Windows and Linux remain unverified.

### Output measurement

`bun --no-env-file run scripts/measure-diagnostics.ts` measured synthetic reports on this Mac with the same installed binary digest as [the saved-log experiment](#command-output-compression). Bytes refer to UTF-8 text. Units estimate the serialized command-output object using AE-35. The run checked preservation for every sample and included MCP startup and recovery in timing.

| Sample | Bytes before → after | Units before → after | Reduction | Method | ms |
|---|---:|---:|---:|---|---:|
| Short | 35 → 35 | 19 → 19 | 0% | Unchanged | 30 |
| Repeated passes | 4,574 → 35 | 1,214 → 20 | 98.4% | Local | 30 |
| Warnings | 2,205 → 2,205 | 586 → 586 | 0% | Unchanged | 28 |
| Errors | 3,506 → 3,506 | 912 → 912 | 0% | Unchanged | 28 |
| Mixed self-test | 3,190 → 240 | 831 → 72 | 91.3% | Local | 28 |
| Unicode | 1,256 → 1,256 | 337 → 337 | 0% | Unchanged | 27 |
| Unique measurements | 4,243 → 4,243 | 1,116 → 1,116 | 0% | Unchanged | 29 |
| Repeated metadata | 6,828 → 6,828 | 1,772 → 1,772 | 0% | Unchanged | 29 |
| Progress | 2,423 → 67 | 666 → 28 | 95.8% | MCP | 28 |

Total 7,453 → 4,862 estimated units. Weighted reduction 34.8%, median 0%. Local grouping saved 1,953 units and MCP-assisted selection saved 638. No conclusion about inference accuracy or cost follows. An unrelated example added zero estimated prompt units. A 10,000-iteration cue check averaged about 0.044 microseconds per check in this process. That timing excludes workstation, database and model activity.

## Saved log diagnostics

Three new regressions first failed on saved test output. Both local pass grouping and MCP-assisted selection discarded colorized diagnostic lines. Progress percentages above 100 were also classified as routine. The updated filter in `src/mcp/caveman.ts` preserves lines containing terminal control sequences and restricts optional percentage lines to the normal range. `bun test ./test/integration/caveman.test.ts` passed all nine cases. This covers log review only. No shell execution capability was added.

On the Desktop checkout, `bun run check` checked 411 files. `bun test` passed 1,629 tests in 141 files with 20,243 assertions and zero failures in 13.81 seconds. The two verbose Python unittest commands and all three Chromium runs described in [command output compression](#command-output-compression) passed again, including 14 Python tests and a live local Caveman preview with mock inference. `python3 -B scripts/verify-release.py` passed with 1,629 tests, two clean builds, three compiled domains, seven integration arms, six scripted science arms, replay, migration and restoration. No paid API was called. Token counts below are from the earlier study.

## Command output compression

[User guide](MCP-INTEGRATIONS.md#command-output) · [Decision](adr/0049-command-output.md)

Measured on 20 December 2026 using the existing Caveman MCP `bin-v4.1.0` over local stdio. Its observed binary SHA-256 was `ebc3b4b1cb6c11aa2f85911dffe531647c055b54040489a6afa109fd57a8ff69`. This identifies the file tested on this Mac. The native engine returned all five genuine development logs unchanged. Odyssey's additional pass grouping produced all measured savings on those logs. Both synthetic examples used the engine with Odyssey's line checks.

| Input | Processing | Qwen4 before | Qwen4 after | Reduction | Omitted lines |
| --- | --- | ---: | ---: | ---: | ---: |
| Complete Bun suite | Local pass grouping | 46,699 | 10,970 | 76.5% | 1,368 |
| Initial failing regression run | Local pass grouping | 5,095 | 2,100 | 58.8% | 127 |
| Type check | Unchanged | 178 | 178 | 0% | 0 |
| Both verbose Python suites | Unchanged | 548 | 548 | 0% | 0 |
| Release verification | Unchanged | 952 | 952 | 0% | 0 |
| Repeated progress, synthetic | Caveman with checks | 768 | 184 | 76.0% | 198 |
| Mixed progress and failures, synthetic | Caveman with checks | 931 | 545 | 41.5% | 134 |

The five real logs together used 53,472 input tokens before and 14,748 after. The 72.4% weighted reduction is dominated by the full suite. The median reduction across the five logs was zero. Treat these numbers as input counts for the tested prompts only. Billing, latency and answer quality remain unknown.

### Measurement method

The paired capture used the same log, question, reported exit code, system message, fresh in-memory store and HAL adapter for each arm. The question was “Summarize this command result. Identify failures and warnings with file references.” A scripted transport captured each serialized chat request and returned a placeholder reply. A 128,000-unit declared window and Deep review allowed both sides to be compiled for counting. A separate default-budget check rejected the long original and admitted the reviewed version. No oversized inference was attempted.

The local Qwen4 tokenizer and chat template rendered every complete captured message list with High reasoning, thinking enabled and a generation prompt. Encoded with `add_special_tokens=False`. No model weights were loaded for inference. The workstation estimates UTF-8 bytes divided by four for the output attachment itself, so its estimate differs from full prompt token counts. The full log attachment measured 48,529 estimated units before and 10,388 after.

Every resulting line was checked against the original in order. All omitted rows were passing Bun tests or synthetic progress. Both failure summaries and individual failed rows remained in the initial regression log. Both synthetic fixtures retained the operator-supplied exit codes and diagnostics. The first repeated `building...` 200 times before a warning and an error. The second interleaved 190 progress lines with a warning, error, source location, expected and received values, and exit status. Only these measured examples were checked exhaustively.

### Verification

* `bun run check` checked 411 files. `bun test` passed 1,626 tests in 141 files with 20,232 assertions and zero failures in 12.79 seconds. The initial focused test run used `bun test ./test/integration/caveman.test.ts ./test/integration/chat-consistency.test.ts ./test/web/web.test.ts` before implementation.
* `python3 -B -m unittest discover -v -s test -p 'test_mlx_cache.py'` passed 3 tests. `python3 -B -m unittest discover -v -s evaluation/long-horizon -p 'test_*.py'` passed 11.
* `python3 -B scripts/verify-release.py` passed with 1,626 tests, two clean builds, three compiled domains, seven integration arms, six scripted science arms, replay, migration and restoration.
* With `ODYSSEY_PLAYWRIGHT` pointing to the existing Playwright module, `node scripts/verify-workstation.js --pilot`, `node scripts/verify-workstation.js` and `ODYSSEY_VERIFY_CAVEMAN="$HOME/.caveman/bin/caveman-mcp" node scripts/verify-workstation.js` passed in isolated Chromium. These covered locked mode, an absent binary, genuine local MCP initialization, compression, recovery, original inspection, mobile width and a one-turn attachment through a mock streamed reply. No inference or paid API calls.

## Automatic generation

[ADR 0048](adr/0048-automatic-generation.md) · [Settings](MODEL-SETTINGS.md#automatic-generation)

The first regression checks reproduced unwanted OpenAI-compatible limits on chat and review, a Messages request capped at 2,048 despite unused capacity, rejection of a larger explicit maximum and missing workstation controls. The reading replay required an explicit study limit after the separation. Its original assertion is retained.

On the updated Desktop checkout, 20 December 2026, the following offline checks passed.

- `bun run check` checked 409 files. `bun test` passed 1,618 tests in 140 files, 20,152 assertions, zero failures, 12.78 s.
- `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` passed 3 tests. `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 11.
- `node scripts/verify-workstation.js --pilot` and `node scripts/verify-workstation.js` with `ODYSSEY_PLAYWRIGHT` pointing to the existing Playwright module passed. Isolated Chromium exercised search, setting and clearing an optional maximum, remaining context, the mock workflow and host allowances.
- `python3 -B scripts/verify-release.py` passed with 1,618 tests, two clean builds, three compiled domains, seven integration arms, six scripted science arms, replay, migration and restoration.

Fake transport tests confirm automatic streaming, ordinary chat and serialized HAL/SAL requests, explicit caps and thinking-budget checks. A scripted reply reports 9,100 generated tokens including 9,000 reasoning tokens. This verifies accounting only. No local inference, paid API, provider qualification or performance benchmark ran.

## Chat continuity

[ADR 0047](adr/0047-chat-continuity.md) · [Settings](MODEL-SETTINGS.md#chat-input-and-generation) · [History](milestones/CTX.md#conversation-continuity)

The offline checks reproduced lost operator corrections, missing older dialogue and independent questions inheriting replies. Regression tests cover storage and recovery, request boundaries, explicit history choices, output formatting, chat limits and the workstation receipt. On the updated checkout `bun run check` checked 409 files. `bun test` passed 1,611 tests across 140 files with 20,098 assertions in 12.90 s. `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` passed 3 tests and `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 11. Both `node scripts/verify-workstation.js --pilot` and `node scripts/verify-workstation.js` passed with local Playwright. `python3 -B scripts/verify-release.py` passed including clean builds, compiled domains, fixture arms, replay, migration and restoration.

One fresh matched round used the local Qwen4-35B-A3B 2-bit MLX build on 180 synthetic turns in 16 conversations. High reasoning, greedy decoding, 16,384 combined tokens, 4,096 generated tokens including reasoning, no prefix hits, isolated in-memory databases, exact full answers, cutoffs and invalid responses counted as misses. Minimal used the same system prompt with original task and its own successful dialogue. Revised used actual chat with automatic history selection. Independent calculations verified all labels. Previous Odyssey is an archived result. All 180 fresh minimal hashes, scores and token counts reproduced.

| Configuration | Correct | Input | Generated | Reasoning within generated | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Minimal | 164/180 | 90,724 | 164,820 | 164,014 | 255,544 |
| Previous Odyssey | 154/180 | 69,412 | 130,884 | 128,995 | 200,296 |
| Revised Odyssey | 173/180 | 61,048 | 83,140 | 82,296 | 144,188 |

Revised gained 13 and lost four versus minimal. Older ledger recall recovered from 4/16 to 16/16, tying minimal. Corrections scored 37/40 versus minimal 31/40. Allocation trailed minimal 16/20 to 18/20. A scripted replay confirmed the correction survived a cutoff, though the next calculation was wrong. Across 16 conversations the paired 95% bootstrap accuracy interval against minimal was 0 to +11.1 percentage points. The diagnostic set informed the changes. Neither generalization nor a longer input window was tested. The largest primary input was 992 tokens.

Separate same-prompt 8,192 generation retries recovered 3/3 revised and 1/7 minimal cutoffs, costing an additional 17,031 and 50,333 total tokens respectively. No replay or retry altered primary results. Restoring all prior exchanges on 40 selected independent turns reduced 37 correct to 27. Adding two unused utility schemas on another 40 reduced 40 to 39 and raised total tokens from 15,236 to 30,712. These probes measure prompt effects only. Reading Learning or disabling reuse in scripted replay preserved all 180 current prompt and answer pairs.

The separate local study `Odyssey-Qwen4-continuity.byUIIK3N` contains `REPORT.md` with invocation, settings and digests, `benchmark.py`, `run.log`, `previous.json` and `observations.csv`. `python3 -B audit.py` checked 530 measured generations, 16 complete replays, matching prompt hashes for all cutoff pairs and a stable source fingerprint. No paid or external inference.

## Mission learning

[LEARN-01 through LEARN-12](milestones/LEARN.md) · [ADR 0046](adr/0046-learning.md)

The offline fixtures check ties, empty samples, infinite log loss, duplicate targets, stale data and leakage through corrections. A 40-target synthetic cohort uses 32 targets for fitting and eight for later comparison. A second case reverses held-out labels to exercise regression detection. The authenticated API test approves, rolls back, rejects, reconsiders and invalidates a comparison. These constructed samples establish behavior only.

- `bun run check` checked 409 files. `bun test` passed 1,601 tests across 140 files with 20,025 assertions in 13.16 seconds.
- `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` passed 3 tests. `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 11 tests.
- `node scripts/verify-workstation.js --pilot` and `node scripts/verify-workstation.js` passed with the existing Playwright module set via `ODYSSEY_PLAYWRIGHT`. Chromium opened the four Learning views and a worksheet preview, checked width at 360 pixels and exercised form replacement. An isolated two-mission form checked filtered targets and discarded draft fields.
- `python3 -B scripts/verify-release.py` passed with 1,601 tests, two clean builds, three compiled domains, seven integration arms, six scripted science arms, replay, migration and restoration.

The explanation path used a scripted adapter response and an offline mock. Additional regression checks cover missing SAL post-review usage, unexpected utility labels and adjusted probabilities in the evidence supplied to HAL. No provider traffic or local inference ran. No accuracy, token savings, statistical independence or causal contribution can be inferred from these checks.

## Local report utilities

[Operator guide](MCP-INTEGRATIONS.md) · [MCP-09 through MCP-15](milestones/MCP-09-15.md)

First checks reproduced missing permission APIs, provider tool rejection and a missing workstation panel. Further tests caught credential slot reuse on the same host, extraneous usage fields in telemetry, profile-supplied tool definitions and a pending configuration being labeled blocked. Results below are from the final Desktop checkout after corrections.

- `bun run check` checked 407 files. `bun test` passed 1,595 tests across 139 files and 19,864 assertions in 12.72 seconds. Fourteen new utility cases cover scope, version, expiry, cancellation, revocation, provider envelopes, accounting, shared-model separation, authorization and persistent chat. Additional catalog assertions check trust and changed destinations.
- `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` passed 3 tests. `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 11 tests.
- `node scripts/verify-workstation.js --pilot` and `node scripts/verify-workstation.js` passed with the existing Playwright module selected through `ODYSSEY_PLAYWRIGHT`. Isolated Chromium exercised permission save and revoke against the local server. The inbox UI used a synthetic intercepted approval. Separate tests exercised actual approval decisions with a scripted transport.
- `python3 -B scripts/verify-release.py` passed with two matching clean builds, 1,595 tests, three compiled domains, seven integration arms, six scripted science arms, replay, migration and restoration.

No live or local model inference, provider API, third-party MCP or registry request ran. Scripted exchanges test serialization, policies and transitions. Model behavior, provider compatibility, accuracy, approval fatigue and real token overhead remain unmeasured.

## MCP integrations

[Operator guide](MCP-INTEGRATIONS.md) · [ADR 0044](adr/0044-mcp-discovery.md)

Tests used isolated client configuration files and synthetic HTTP responses. The initial cases exposed rejected empty header arrays, malformed entries hiding adjacent sources and an outdated inspection status. The browser test caught an ambiguous field label after adding resource edits. All were corrected before final verification in the Desktop checkout.

- `bun run check` checked 403 files. `bun test` passed 1,581 tests in 138 files with 19,777 assertions in 13.13 seconds. The eight new integration tests cover discovery, blocked inputs, import, audited registry metadata, local release history, tamper rejection, explicit approval and a fixture read through the runtime.
- `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` passed 3 tests. `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 11 tests.
- With `ODYSSEY_PLAYWRIGHT` pointing at the existing Playwright module, `node scripts/verify-workstation.js --pilot` and `node scripts/verify-workstation.js` passed in isolated Chromium. The normal workflow included a synthetic Cursor entry, secret filtering, permission review, explicit activation, rollback, resource edits and 320-pixel layout.
- `python3 -B scripts/verify-release.py` passed with 1,581 tests, two identical fresh builds, three compiled domains, seven integration arms, six scripted science arms, replay, migration and restore.

No user client inventory, live registry lookup, external MCP connection, model inference or paid API calls were used. Tests simulated platform paths on macOS. Recorded use cannot establish answer accuracy.

## Model settings

The first regression checks identified absent model controls and search, failed vault dispatch, an echoed authentication error and mission capacity consumed on a provider denial. Browser checks caught a conflict with the existing request-limit shortcut and a settings refresh that could replace edited fields. The final Desktop checkout passed all of the following.

- `bun run check` checked 398 files. `bun test` passed 1,573 tests across 137 files with 19,700 assertions. Synthetic transport tests exercised distinct HAL and SAL destinations, shared references, SAL off, conditional per-host capacity, persisted reservations and stale revisions.
- `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` passed 3 tests. `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` passed 11.
- `python3 -B scripts/verify-release.py` passed with two fresh builds, three domains, seven integration arms, six scripted science arms, replay, migration and restore.
- With the preinstalled Playwright module selected through `ODYSSEY_PLAYWRIGHT`, `node scripts/verify-workstation.js --pilot` and `node scripts/verify-workstation.js` passed in isolated Chromium. Checks included a locked pilot, keyboard navigation, fuzzy search, a saved pair, switching back to simulation, a zero request cap and 320 px layout. No model request was sent by settings.
- `bun --no-env-file run scripts/verify-keyring.ts` passed on macOS using a disposable synthetic item, including replacement and verified deletion. Compiled the hidden macOS prompt without presenting it. Windows and Linux dialog selection and headless behavior used simulated platform inputs. Native interaction, Windows and Linux credential services, live discovery, reasoning compatibility and billing remain unverified.

No inference, external provider calls or paid benchmarks ran. See [settings setup](MODEL-SETTINGS.md).

## New chat behavior

The first checks reproduced a repeated greeting, an opening request clipped mid-word and absent panel hints. A follow-up test exposed greeting punctuation and trailing preposition errors. After correction, `bun test ./test/web/workstation.test.ts ./test/integration/chat-consistency.test.ts` passed 121 tests. The fake transport saw one unchanged message per send and no extra title request. The desktop checkout passed `bun run check` (395 files), `bun test` (1,562 tests, 19,626 assertions), `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` (3), `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` (11) and `python3 -B scripts/verify-release.py` (two builds, three domains, seven integration arms, six scripted science arms, replay, migration and restore).

Using the installed Playwright module via `ODYSSEY_PLAYWRIGHT`, `node scripts/verify-workstation.js --pilot` and `node scripts/verify-workstation.js` passed in isolated Chromium. Checked greeting rotation, stability across mission selection, opening and pending trails, motion controls, idle stop, a saved subject and a Case inbox shortcut that opens without a write, clears on New and returns with the chat. The pilot used mock data and zero allowance. No inference or paid API calls.

For a separate local spot check, the same browser fixture sampled Chromium Performance.getMetrics deltas at 1440 × 950 after a 600 ms settle. Six seconds of welcome motion used 3.82 ms renderer task time. The following six seconds paused used 0.25 ms. Both recorded zero layout, style recalculation and script duration. These samples do not measure graphics power or battery life.

## Chat lens motion

The initial browser checks failed because the idle lens had no animation and corrected cases had no labeled review cue. After implementation, `node scripts/verify-workstation.js` verified idle breathing, pause and resume, simulated visibility change, OS reduced motion, an intercepted pending local fixture request, return to idle, a single correction flare per drawer event and removal after approval. `node scripts/verify-workstation.js --pilot` passed. Both used the preinstalled Playwright module via `ODYSSEY_PLAYWRIGHT`.

In a separate isolated headless Chromium check, two consecutive six-second samples on the empty chat screen used the browser Performance counters. Both breathing and paused intervals showed zero layouts, style recalculations and script duration. Total renderer task time was about 10.7 ms and 0.3 ms respectively. These samples do not measure graphics power or battery life.

Desktop verification passed `bun run check` (394 files), `bun test` (1,558 tests, 19,601 assertions), `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` (3), `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` (11) and `python3 -B scripts/verify-release.py` (two fresh builds, three domains, seven offline integration arms, six scripted science arms, replay, migration and restore). No model or paid API calls.

## Workstation redesign

[ADR 0042](adr/0042-workstation-navigation.md) · [Human pilot protocol](reviews/usability-trial.md). Offline verification used a copy during development and repeated the suite in the Desktop checkout. No inference benchmarks, providers or paid services ran.

| Command | Desktop checkout result |
|---|---|
| `bun run check` | 394 files passed |
| `bun test` | 1,558 passed across 136 files, 19,601 assertions and zero failures |
| `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` | 3 passed |
| `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` | 11 passed |
| `node scripts/verify-workstation.js --pilot` | Fresh temporary database, two ready synthetic records, mock profile, zero allowance, no browser writes |
| `node scripts/verify-workstation.js` | Keyboard navigation, mission isolation, compact controls, search, preview, discard protection, local evidence and export paths, paired rehearsal passed |
| `python3 -B scripts/verify-release.py` | 1,558 clean-tree tests, two matching fresh builds, three domains, seven offline integration arms, six scripted science arms, replay, migration and restore passed |

Browser commands used `ODYSSEY_PLAYWRIGHT` pointing to the existing Playwright module. The first navigation checks failed on missing search functions and an absent quick navigation button. The first compact sweep found overflow in Systems, Telemetry and Configuration at 320 px. After correcting the grids, an isolated Chromium sweep across all nine views at widths of 320, 390, 768, 1024 and 1366 px reported no remaining page overflow. The scripted walkthrough also exercised 1440 px. No formal accessibility audit or human study was performed.

**Fixture timing check.** One baseline-first rehearsal used the same saved synthetic case. Both arms created and revised separate drafts, used a different reviewer name, approved a new edition and downloaded its reviewed Markdown receipt. Placeholder scores are excluded from interpretation.

| Lookup path | Lookup | Revision | Export | Total |
|---|---:|---:|---:|---:|
| Cases | 109 ms | 250 ms | 242 ms | 601 ms |
| Case inbox | 125 ms | 250 ms | 242 ms | 617 ms |

The measurements include browser automation, error handling checks and local server work. They demonstrate marker collection only. Keep earlier unequal approval timings and future human observations separate.

## Local review controls

[ADR 0041](adr/0041-local-review-controls.md) covers priorities 05–09. The Desktop checkout ran offline with temporary databases, scripted adapters and a local browser fixture. No local inference or paid API calls.

| Command | Result |
|---|---|
| `bun run check` | 393 files passed |
| `bun test` | 1,555 passed in 135 files with 19,551 assertions and zero failures. Includes 14 new P1 tests. |
| `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` | 3 passed |
| `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` | 11 passed |
| `node scripts/verify-workstation.js` with `ODYSSEY_PLAYWRIGHT` pointing to the existing Playwright module | Isolated Chromium passed, including narrow layout, inbox, handoff, source replay, turn inspection, request controls and both trial workflows |
| `python3 -B scripts/verify-release.py` | 1,555 clean-tree tests, two matching fresh builds, three compiled domains, seven offline integration arms, six scripted science arms, replay, migration and restore passed |

**Fixture rehearsal only.** One baseline-first pair used the same retained synthetic case. The marker times include browser and local server work.

| Workflow | Lookup | Revision | Export | Total |
|---|---:|---:|---:|---:|
| Baseline | 92 ms | 175 ms | 150 ms | 417 ms |
| Workstation | 109 ms | 174 ms | 225 ms | 508 ms |

Both paths completed. The slower workstation export included fresh approval while the baseline exported an already approved case. The script supplied placeholder scores. Separate regression checks exercise a blocked task, missed conflict, self-review rejection and restart. Independent human error counts and speed are unknown.

During development a direct fetch path missed the allowance, the retry fixture relied on the old default and the expanded summary exceeded the PDF line limit. The final checks cover all three corrections. Offline stubs cannot establish provider-side cancellation or billing.

## Workstation priorities 01–04 · offline verification

[ADR 0040](adr/0040-finding-work-products.md) records the local scope. Verification used the actual Desktop checkout, isolated temporary databases, scripted adapters and a loopback browser fixture. No inference benchmark, live model or paid request ran.

| Command | Result |
|---|---|
| `bun run check` | 389 files passed |
| `bun test` | 1,541 passed in 135 files, 19,460 assertions and zero failures |
| `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` | 3 passed |
| `python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'` | 11 passed |
| `node scripts/verify-workstation.js` with `ODYSSEY_PLAYWRIGHT` pointing to the existing Playwright module | Isolated Chromium passed, including 390 px layout, keyboard and pointer return, one-turn consent, scope removal, answer save, revision comparison, independent review and local redacted download |
| `python3 -B scripts/verify-release.py` | Two matching clean builds, 1,541 tests in the clean tree, three compiled domains, seven offline integration arms, six scripted science arms with replay, migration and restore passed |

Tests cover conflicting citations, excluded records, in-flight correction, stale edits, selective field invalidation, reconciliation and historical export after restarting SQLite. The scope estimate uses AE-35 units. No accuracy, provider compatibility or human efficiency claim follows from these checks. A timed independent review trial remains open.

## Correction transition challenge

19 December 2026 · [Protocol](../evaluation/long-horizon/README.md#correction-transition-challenge) · [Results](results/correction-challenge.json) · [Change record](adr/0039-correction-transitions.md) · [Product priorities](reviews/workstation-priorities.md)

**One complete round. The operator stopped the second round after 79 of 600 attempts.** No new inference is needed to reproduce the scores below. Both rounds used the same 100 questions. No partial repeat is pooled with the primary results.

The new task families covered attestation eligibility, archive allocation, priority scheduling, weighted deviations and overlapping maintenance windows. Each family had two variants and each variant was a ten-turn conversation. Across all tasks, 60 questions requested a decision alone and 40 asked for a previous value, active value and decision. Ten of the 40 reaffirmed a value. None were simple acknowledgments. The questions were generated privately after hash freeze and checked against 220 prior local questions for exact duplication. They are synthetic held-out instances, with no external adjudication or claim about the model’s training corpus. The 100 turns are clustered within ten conversations. The same questions appeared at both reasoning levels.

All 228 CTX-06 source files matched the previous frozen manifest. Current Odyssey used the new correction metadata, default local reuse and ordinary dialogue. Neither harness received any challenge-specific answer substitution. No provider prefix reads, paid APIs, retry or salvage. The installed VisualInference/Qwen4-35B-A3B-MLX-2bit-24GB revision `d546f85af8d5aa478636989320d251868f34abf8` used greedy decoding with 256-token prefill. High and xhigh shared their generation limits of 4,096 and 8,192 between reasoning and final answers. Every completion had to close its reasoning segment. Accuracy measures the complete stripped final. Reasoning is included in output.

| Arm | Effort | Exact /100 | Correction /40 | Previous and active /40 | Cutoffs | Input | Reasoning | Output | Total | Tokens per correct | Seconds |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| bare | high | 84 | 30 | 31 | 9 | 48,528 | 161,598 | 162,076 | 210,604 | 2,507.2 | 3,807.3 |
| ctx06 | high | 79 | 28 | 32 | 6 | 39,745 | 132,869 | 133,428 | 173,173 | 2,192.1 | 3,130.3 |
| current | high | 91 | 35 | 40 | 2 | 35,464 | 109,409 | 109,997 | 145,461 | 1,598.5 | 2,568.1 |
| bare | xhigh | 85 | 31 | 34 | 3 | 49,732 | 211,890 | 212,523 | 262,255 | 3,085.3 | 4,965.9 |
| ctx06 | xhigh | 71 | 27 | 32 | 14 | 39,727 | 256,644 | 257,126 | 296,853 | 4,181.0 | 6,045.6 |
| current | xhigh | 94 | 39 | 39 | 1 | 35,556 | 105,219 | 105,751 | 141,307 | 1,503.3 | 2,457.7 |

### Interpretation

- **Correction handling.** Across both effort levels the current build scored 185/200 against 169/200 bare and 150/200 historical. Correction turns accounted for 13 of the 16 net gains against bare, 74/80 versus 61/80. The other turns scored 111/120 versus 108/120. These were ongoing conversations. The study compares whole configurations and cannot identify the contribution of the correction patch alone.
- **Failure review.** Of 15 current misses, ten returned a wrong number, three hit their limit, one omitted both transition values and one added commentary to a correct number. One of the numeric errors recurred at both effort levels. The runner credited none. A separate local replay verified all 200 current prompt hashes and committed outcomes and checked all 80 operator changes against the prior settings. All prior and active values were available to the model. The answer still omitted the pair once. An independent recomputation from the visible prompts matched all 100 oracle labels. The replay used recorded finals, without invoking Qwen4.
- **Efficiency.** Current Odyssey used 286,768 tokens versus 472,859 bare and 470,026 historical. Generation took 5,026 seconds versus 8,773 bare, excluding other runtime costs. A secondary diagnostic restricted to 156 pairs where both current and bare gave correct answers measured 216,225 versus 319,362 tokens. That subset favors completable cases. Across the 185 pairs both completed, current scored 174 versus 166. No claim is made for other providers.
- **Partial repeat.** The second process started fresh and reversed run order. All 79 recorded prompt hashes, final texts and finish states matched. 78 pairs delivered equal answers. One pair hit the same cutoff. Only 20 of the 79 repeated attempts involved current Odyssey. The partial set cannot certify repeatability across the remaining 521 attempts. Interim results were inspected at the operator’s request. No inputs or runtime behavior were adapted during the study. A verified local archive preserves both journals, source trees, task inputs, scripts and hashes. The full scorer continues to require two completed rounds.

### Reproduction

The workspace lab is `Odyssey-transitions.ePrZfw7s`. The original command below started the measurement. It refuses to overwrite an existing folder. Do not restart the stopped study. Recompute the aggregate using the repository command below.

```sh
/usr/bin/caffeinate -i env -i HOME="$PWD" TMPDIR="$PWD/" PATH=/opt/homebrew/bin:/bin:/usr/bin HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 TRANSFORMERS_OFFLINE=1 TOKENIZERS_PARALLELISM=false PYTHONDONTWRITEBYTECODE=1 ../Odyssey-Qwen4-lab.NLISzUtR/.venv/bin/python -B -u evaluation/long-horizon/challenge.py --model-lab ../Odyssey-Qwen4-lab.NLISzUtR --baseline-src baseline --out measured
```

From the lab, `python3 -B preserve.py` cross-checked the 100 reference answers and journal totals and the local tokenizer replay used the following command.

```sh
env -i HOME="$PWD" TMPDIR="$PWD/" PATH=/opt/homebrew/bin:/bin:/usr/bin HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 TRANSFORMERS_OFFLINE=1 TOKENIZERS_PARALLELISM=false PYTHONDONTWRITEBYTECODE=1 ../Odyssey-Qwen4-lab.NLISzUtR/.venv/bin/python -B -u review_turns.py
```

From the repository the final checks were as follows.

```sh
STUDY="${ODYSSEY_TRANSITIONS_STUDY:?Set the private study directory}"
python3 -B evaluation/long-horizon/challenge.py --score-stopped --out "$STUDY" | cmp - docs/results/correction-challenge.json
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'
bun run check
bun test
python3 -B scripts/verify-release.py
ODYSSEY_PLAYWRIGHT="${ODYSSEY_PLAYWRIGHT:?Set the local Playwright module path}" node scripts/verify-workstation.js
```

All 1,533 Bun tests, 11 evaluation tests and three MLX cache tests passed. Type checking covered 386 files. Release verification repeated the suite, built twice and checked three domains, seven integration configurations, six mission science configurations, replay, migration and restoration. Isolated Chromium exercised saved transitions and role-specific citation navigation. The separate static priority table and concept preview passed offline at 1,440 and 390 pixels.

## Qwen4 thinking levels

18 December 2026 · [Runner](../evaluation/long-horizon/README.md#qwen4-thinking-comparison) · [Per-arm aggregates](results/qwen4-thinking.json) · [Prior 32-token study](#long-horizon-reasoning-state)

**Current Odyssey scored 18/20 at low, 19/20 at high and 19/20 at xhigh.** All three got 16/16 ordinary decisions and 2/2 explicit calculations right. The remaining two questions requested exact correction acknowledgments. Current low returned additional text twice. High and xhigh did so once each. Current low spent the fewest total tokens among the three thinking modes. Current xhigh spent the fewest per exact success. The one-answer differences are too small to choose a universal default.

### Measured results

Same two ten-turn synthetic conversations for all 12 conditions, one pass. Each arm saw one new detector routing sequence and one new backup capacity sequence from the existing generator. Each included a correction at turn seven. CTX-06 is the archived historical source. All 228 archived files matched the previous manifest. The 232-file current snapshot used the ordinary chat defaults, including local reuse and no experimental answer isolation. Plain Qwen4 received the original task JSON in a system message and the history of completed turns. No Odyssey component was used to answer its questions. No application or cognitive code changed. No paid calls.

The primary measure is full-answer exact match after stripping outer whitespace. Raw exact uses the model's completed final before harness checks. First line is a separate post hoc diagnostic described below. Each score is out of 20. All input was uncached. Reasoning is a subset of output. Total counts all prompt and generated tokens, including controls and failures. Seconds cover synchronized MLX generation only.

| Effort | Arm | Exact | Raw | First line | Input | Reasoning | Output | Total | Tokens per exact | Seconds |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| off | bare | 2 | 2 | 6 | 23,262 | 0 | 2,553 | 25,815 | 12,907.5 | 109.1 |
| off | ctx06 | 1 | 1 | 7 | 12,977 | 0 | 1,867 | 14,844 | 14,844.0 | 70.4 |
| off | current | 4 | 2 | 9 | 10,860 | 0 | 1,209 | 12,069 | 3,017.2 | 51.1 |
| low | bare | 17 | 17 | 18 | 10,972 | 6,456 | 6,566 | 17,538 | 1,031.6 | 171.7 |
| low | ctx06 | 19 | 19 | 19 | 8,705 | 4,839 | 4,926 | 13,631 | 717.4 | 129.5 |
| low | current | 18 | 17 | 20 | 8,971 | 3,677 | 3,822 | 12,793 | 710.7 | 106.9 |
| high | bare | 13 | 13 | 20 | 12,667 | 4,070 | 4,518 | 17,185 | 1,321.9 | 133.5 |
| high | ctx06 | 18 | 18 | 18 | 8,733 | 5,022 | 5,138 | 13,871 | 770.6 | 139.4 |
| high | current | 19 | 18 | 20 | 8,942 | 4,671 | 4,838 | 13,780 | 725.3 | 133.2 |
| xhigh | bare | 11 | 11 | 19 | 12,335 | 4,828 | 5,287 | 17,622 | 1,602.0 | 146.9 |
| xhigh | ctx06 | 15 | 15 | 19 | 8,920 | 4,764 | 4,985 | 13,905 | 927.0 | 130.1 |
| xhigh | current | 19 | 18 | 20 | 8,946 | 4,077 | 4,236 | 13,182 | 693.8 | 115.4 |

One bare xhigh attempt lacked a closing thinking marker and earned zero. No attempt reached its generation ceiling. Measured peaks for off, low, high and xhigh were 369, 1,060, 650 and 1,067 generated tokens. All thinking arms used an open thinking segment, and all off prompts used a preclosed segment. Token counts came from generated IDs. The runner discarded the private reasoning segment and forwarded only the final answer. Greedy generation, same case seeds, 256-token prefill, no prefix cache and output budgets of 512, 2,048, 4,096 and 8,192 respectively. The template effort and ceiling were paired, so this is a comparison of configurations. The tested ceilings did not bind. This study used fresh randomized cases and a different length and configuration from the earlier study. It cannot retroactively explain the earlier results or establish behavior for GLM.

### Interpretation

- **Answer format matters.** At high, bare Qwen4 scored 13/20 and current Odyssey 19/20. On all seven bare misses the first line contained the correct value followed by extra text. Reading only the first line after stripping spaces, asterisks and backticks and normalizing the Unicode minus gives both 20/20. This diagnostic can hide contradictions. Never use it to salvage a response or report it as the primary score.
- **Corrections need a clearer description.** The current harness can expose the updated assignment before the model describes what changed. A response called a threshold of 61 unchanged after a change from 52. The same issue occurred for capacity moving from 51 to 57. Future work should test whether the model can distinguish previous and active values. This run made no change to the correction pipeline.
- **Calculation provenance matters.** Current Odyssey delivered one more exact success than its raw final at every enabled level. The raw first line already held the right number on that case, with formatting or elaboration. The experiment demonstrates better compliance on that answer. It does not show the underlying calculation improved.
- **Transfer remains open.** Twenty related turns, including two acknowledgments and two checked expressions, are insufficient to establish a general gain or repeatability. Fresh task instances share a generator with earlier studies. The low setting was fastest for current Odyssey among enabled levels. Xhigh tied high on strict accuracy with fewer tokens here. Keep separate evaluations for substantive correctness and output compliance.

### Replay

The workspace lab is `Odyssey-thinking.qBvbfUgK`. From that directory the following invocation launched the scored run. A new measurement needs an unused output path. The model was VisualInference/Qwen4-35B-A3B-MLX-2bit-24GB at revision `d546f85af8d5aa478636989320d251868f34abf8`. Local weights passed manifest checks. A separate four-level arithmetic pilot was excluded.

```sh
env -i HOME="$PWD" TMPDIR="$PWD/" PATH=/opt/homebrew/bin:/bin:/usr/bin HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 TRANSFORMERS_OFFLINE=1 TOKENIZERS_PARALLELISM=false PYTHONDONTWRITEBYTECODE=1 ../Odyssey-Qwen4-lab.NLISzUtR/.venv/bin/python -B -u evaluation/long-horizon/matrix.py --model-lab ../Odyssey-Qwen4-lab.NLISzUtR --baseline-src baseline --out measured
python3 -B audit.py
```

The following repository checks passed. The scorer matched the original summary byte for byte. The independent journal recount in the lab checked the 240 unique attempt coordinates, final-only delivery, seeds, token totals and paired differences. In the aggregate JSON, pairs give gains then losses relative to each named control at the same effort.

```sh
STUDY="${ODYSSEY_THINKING_STUDY:?Set the private study directory}"
python3 -B evaluation/long-horizon/matrix.py --out "$STUDY" --score | cmp - "$STUDY/summary.json"
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'
bun run check
bun test
```

Eight protocol and runner tests, three MLX cache tests, type checking across 386 files and 1,530 Bun tests passed. The runner checks exercise all 12 cells using scripted completions through the harnesses. The measurements above use the local model.

## Long-horizon reasoning state

18 December 2026 · [Protocol and rerun](../evaluation/long-horizon/README.md) · [Aggregates by task and turn type](results/long-horizon-state.json) · [Decision](adr/0038-checked-state.md) · [Core review](reviews/core-state.md)

**Accuracy gate failed.** The experimental structured context and answer isolation bundle lost 10 percentage points overall, with 12 paired gains and 32 losses. Routing lost 18 points, beyond the five-point review threshold. Keep isolation off by default. The baseline was archived CTX-06, so this study does not measure the effect against CTX-09 or the final default. There was no bare-model arm.

### Method

Two newly authored synthetic defensive tasks used randomized inputs generated after freezing the measured source. The first tested alert routing with eligibility dates, conflicting reviews and corroboration. The second tested backup capacity and retention. They were private holdouts for this run. They are now development cases. Both share design decisions with their author. Neither is an independently supplied external benchmark.

Each arm answered 50 turns per task twice. Each conversation had four corrections and database reopens after turns 17 and 34. Each arm started with a clean store and prefix state, with a new MLX process per round. Order rotated. Same operator inputs and local model for every arm. History depended on successful commits. No retries. The local gate used a fixture transport in the actual chat harness with real MLX generation. No provider API spend.

Pinned VisualInference/Qwen4-35B-A3B-MLX-2bit-24GB revision `d546f85af8d5aa478636989320d251868f34abf8`, greedy generation, thinking disabled, 256-token prefill, maximum 32 output tokens. The short ceiling matched the earlier protocol and strongly constrained this study. Compare exact stripped answers against a separate oracle after both rounds. A failed or truncated answer counts as a miss, never as an update to committed conversation state. The oracle follows the intended operator changes. The worker receives only tasks and questions.

### Results

| Arm | Routing /100 | Backup /100 | Delivered /200 | Raw /200 | Truncated | Input | Cached | Uncached | Output | MLX seconds |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| CTX-06 cold | 22 | 22 | 44 | 44 | 106 | 86,448 | 0 | 86,448 | 3,684 | 282.282 |
| Experimental local | 4 | 20 | 24 | 14 | 134 | 73,800 | 0 | 73,800 | 4,738 | 276.861 |
| Experimental verified prefix | 4 | 20 | 24 | 14 | 134 | 73,800 | 28,672 | 45,128 | 4,738 | 225.484 |

Each arm repeated all 100 generated texts and finish states, including failures. Equal committed answers appeared on 47/100 historical pairs and 33/100 pairs per experimental arm. Repetitions are dependent. Accuracy in each round was 22%, 12%, 12%. The two experimental arms matched on all 200 rendered prompt hashes, raw texts, finishes and delivered outcomes. Prefix reuse recorded 112 hits and reduced uncached input 38.9% and synchronized generation time 18.6% relative to experimental local. Logical input was unchanged between them. Cache writes and reasoning counts are unknown. Times exclude startup and orchestration.

Ordinary questions fell from 28/164 to 6/164. Experimental routing missed all 92 ordinary attempts. Explicit calculations rose from 2/20 to 10/20. All ten completed experimental calculations replaced incorrect raw strings. Ten truncated calculations delivered nothing. Correction acknowledgments fell from 14/16 to 8/16. All arms scored 0/32 on the next two turns after changes and 2/16 after reopens.

### Post-run diagnosis

All 134 experimental truncations contained multiple lines. A diagnostic comparison of only the first line with surrounding asterisks and spaces removed found 34 matches. No partial answer received credit. A higher ceiling alone cannot be assumed to rescue the other 100. In both experimental arms a truncated change on routing turn 16 left the older quorum in force until turn 41. Recomputing the oracle with that single change omitted altered only the expected decision on turn 39. This cannot account for the overall deficit. The study bundles assignment handling, prompt changes and history selection. It cannot isolate their individual effects.

An earlier attempt in `Odyssey-state.TGIkEjxE/run-20261218T141441Z` was discarded unscored because the task was lost after a truncated first turn. A regression now checks two consecutive truncations and a reopen. The replacement run used fresh cases and staged the initial task until a successful commit. The frozen study sources were unchanged throughout generation. A separate revision corrected pressure accounting, gated isolation and held state-change acknowledgments until commit. Replaying all 400 experimental attempts through the final opt-in path matched every prompt hash, delivered answer or failure code and context apart from 124 pressure values. No pressure stage changed. This replay used recorded generations. It provides no new blind score for the changed default.

### Reproduction and verification

In the local workspace directory `Odyssey-state.TGIkEjxE/revision` the frozen study used the following commands. The first command generates new cases on each launch. The other commands refer to the recorded run. Original manifests and private journals stay in the local lab.

```sh
../../Odyssey-Qwen4-lab.NLISzUtR/.venv/bin/python -B -u launch.py
python3 -B report.py run-20261218T142058Z
env -i HOME="$PWD" PATH="/opt/homebrew/bin:/bin:/usr/bin" HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 TRANSFORMERS_OFFLINE=1 TOKENIZERS_PARALLELISM=false ../../Odyssey-Qwen4-lab.NLISzUtR/.venv/bin/python -B release_equivalence.py run-20261218T142058Z
```

From the Odyssey repository, use the [portable runner](../evaluation/long-horizon/README.md) for a new study. The following checks passed on the final implementation. The scorer matched the original aggregate byte for byte.

```sh
STUDY="${ODYSSEY_STATE_STUDY:?Set the private study directory}"
python3 -B evaluation/long-horizon/score.py "$STUDY" | cmp - docs/results/long-horizon-state.json
bun run check
bun test
python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p test_protocol.py
python3 -B scripts/verify-release.py
ODYSSEY_PLAYWRIGHT="${ODYSSEY_PLAYWRIGHT:?Set the local Playwright module path}" node scripts/verify-workstation.js
```

Type checking passed across 386 files. Bun passed 1,530 tests in 135 files. Three MLX and four evaluation tests passed. Release verification repeated the suite, built twice and checked three domains, seven integration configurations, six mission science configurations, replay, migration and restore. Isolated Chromium exercised opt-in reset, correction delivery, explicit arithmetic and failed or interrupted streams. Offline integration and capability audits also ran during review with `bun --no-env-file scripts/audit-integrations.ts` and `bun --no-env-file scripts/audit-capabilities.ts`. Live services remain unqualified.

## Corrections and aligned MLX prefill

18 December 2026 · [ADR 0037](adr/0037-corrections-and-prefill.md) · [Aggregates](results/corrections-mlx.json) · [Earlier study](#context-reuse-with-local-qwen4)

### Diagnosis

A captured chat prompt kept obsolete constraints alongside two corrections. Regression tests against the saved pre-change sources reproduced the conflicting value, absent effective constraints and stale earlier correction. The updated compiler and UI reconstruct the active values from operator input.

For four fixed prompts, run `diag.py` with the installed Qwen4 lab Python. Cross 256- and 128-token prefill without caching against 256-token prefill with fresh 128- and 256-token checkpoint schedules. All reported zero cache reads. In three cases the 128-token split changed the raw answer. The 128-token checkpoint schedule exactly reproduced those split answers. Aligned checkpoints matched ordinary 256-token prefill in all four cases. This isolates an execution schedule effect without making a claim about a specific floating-point kernel.

### Method and validation

The workspace lab `Odyssey-corrections.JXiQk8mk` contains the local scripts, frozen source manifests and journals. Run `../Odyssey-Qwen4-lab.NLISzUtR/.venv/bin/python -B -u launch.py`, followed by `python3 -B report.py run-20261218T140227Z` and `python3 -B audit.py run-20261218T140227Z` for the recorded directory. A new launch creates a new timestamped directory. The clean historical arm uses the same archived CTX-06 source as before. Both revised arms use the corrected checkout. No prior conversations, caches or model outputs were loaded.

Reuse the previous questions, settings, pinned model, exact scorer and secondary format diagnostic. Rotate the three arms by conversation and round. Use fresh stores, process-local prefix state and a new MLX process per round. Each arm has three 12-turn conversations repeated twice. There are 36 distinct prompts by case and turn, with closely related templates. Reject incomplete answers and score them as misses without retry. All three arms repeated all 36 raw responses and finish states, including one truncation per round. Source, weights and journal hashes were verified. No hosted API calls.

| Configuration | Exact | Format diagnostic | Input | Cached | Uncached | Output | MLX seconds |
|---|---:|---:|---:|---:|---:|---:|---:|
| CTX-06 cold | 34/72 | 42/72 | 24,136 | 0 | 24,136 | 300 | 63.636 |
| Corrected local | 38/72 | 42/72 | 23,838 | 0 | 23,838 | 322 | 64.143 |
| Corrected verify + aligned prefixes | 38/72 | 42/72 | 23,838 | 12,288 | 11,550 | 322 | 41.592 |

The corrected arms matched on all 72 prompt hashes, raw outputs, finish states and input/output counts. The prefix arm recorded 48 hits of 256 tokens and 24 misses. The 70 committed receipts all report successful reconstruction. Two truncated replies did not commit. Aligned caching reduced uncached input 51.5% and synchronized generation time 35.2% versus corrected local. The context capacity requirement was identical. Reported times exclude setup, transport and compiler work. Separate cache write and reasoning counts were unavailable.

Against the historical arm, each revised arm gained eight and lost four exact answers, a net 5.6 percentage points. Six of the eight gains had already contained a correct standalone value with extra formatting. Exact performance on the correction turns fell from 4/12 to 2/12, while both scored 4/12 under the secondary diagnostic. The two delayed questions improved from 0/12 to 2/12. The diagnostic total stayed flat. No general reasoning gain is established. Inspect arithmetic application and carryover of incorrect prior answers separately on unseen tasks before wider adoption.

The Desktop checkout passed `bun run check` (383 files), `bun test` (1,517 tests across 134 files), `python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'` (three tests) and `node scripts/verify-workstation.js` with the installed Playwright path in ODYSSEY_PLAYWRIGHT. Chromium exercised a real fixture-backed SSE correction and verified the effective constraint alongside the original editor value.

## Context reuse with local Qwen4

18 December 2026 · [Implementation](adr/0036-context-reuse.md) · [Aggregates and splits](results/context-reuse.json)

The Desktop checkout passed `bun run check` across 382 files, `bun test` with 1,514 passing tests across 134 files and `node scripts/verify-workstation.js` with ODYSSEY_PLAYWRIGHT set to the installed Playwright module. The browser exercised the new selector, SSE receipt, excluded hint, verified rebuild and reset after reopening. Provider-specific hosted payloads were tested only with local fixtures.

### Method

Use the installed Qwen4 lab Python with `-B -u launch.py`, followed by `-B -u local_launch.py` and `python3 report.py` in the local workspace lab `Odyssey-reuse.yrrSvR6R`. The two completed runs are `run-20261218T135120Z` and `run-20261218T135350Z`. These local scripts, frozen source manifests, model manifest and per-turn journals remain in the lab. The repository records aggregates. The initial dry run stopped before any committed answer. Both study arms then repeated the answer format in every question.

The study used the installed VisualInference/Qwen4-35B-A3B-MLX-2bit-24GB revision `d546f85af8d5aa478636989320d251868f34abf8` with local weight hashes checked, greedy decoding, thinking disabled, a 32-token ceiling and a fresh process for each repetition. Three synthetic stock reconciliation conversations each used 12 turns, with two repetitions. Questions tested approval, draft conflicts, effective dates, missing facts, arithmetic and corrections. Each arm started with a fresh in-memory store. HAL used the normal chat pipeline, a gated transport and an in-process local MLX bridge. No model API or network server was needed.

Alternate the previous CTX-06 checkout without provider caching and CTX-09 verify mode, which includes MLX automatic prefix caching. A separate follow-up arm used the new default without provider hints. All three used the same questions, constraints, seeds, model and scoring. Preserve each arm's own replies. Score stripped output by exact string equality to an integer or UNKNOWN. Count incomplete generations as incorrect with no retry. The original five-point loss threshold for investigation was exceeded. These are repeated templates with correlated questions. This study cannot establish general quality or non-inferiority.

| Configuration | Exact | Total input | Cache read | Uncached | Output | Generation seconds |
|---|---:|---:|---:|---:|---:|---:|
| CTX-06 cold | 34/72 | 24,136 | 0 | 24,136 | 300 | 65.16 |
| CTX-09 local only | 34/72 | 24,136 | 0 | 24,136 | 300 | 64.79 |
| CTX-09 verify with MLX prefixes | 20/72 | 24,930 | 17,318 | 7,612 | 574 | 45.12 |

Generation seconds sum synchronized MLX calls and exclude loading, warm-up, transport and compiler time. Timings are descriptive. Cache writes and separate reasoning counts were unavailable. Count all attempts, including two truncations in each uncached arm. The two uncached arms each repeated 35 valid answers out of 36 pairs with the same truncation in both rounds. Prefix mode repeated 36 of 36 valid answers.

### Findings

- Local-only reuse matched all 72 baseline prompt hashes and all 72 raw generations, including incomplete ones. It reused 448 history calculations. It saved no model input tokens on these conversations.
- All 72 verified rebuilds matched the current turn's clean compiler output. Of the 72 prefix runs, 54 reported hits and 18 reported zero reads, including each initial request and correction. The 54 hits consumed 20,118 total input and 2,800 uncached tokens. Across the arm, uncached input fell 68.5% and total input rose 3.3% versus baseline. Model context capacity still has to cover the full prompt.
- Prefix mode gained six exact answers and lost twenty. At the 18 zero-read boundaries, prompt hashes matched the baseline every time but raw answers differed 12 times. This implicates a difference in the generation path even before a hit. It does not isolate a particular MLX kernel or establish cache corruption. Divergent replies changed later prompts. Only 28 of 72 cross-arm hashes matched overall.
- As a secondary diagnostic after scoring, accept a single standalone line containing an integer or UNKNOWN after stripping surrounding asterisks, ignoring other explanatory lines. This gives 42/72 for each uncached arm and 44/72 for prefixes. It can overlook contradictory explanations. It does not replace exact scoring. Both final delayed arithmetic questions failed across every arm even with this diagnostic.
- In a separate synthetic compiler exercise, `bun --no-env-file micro.ts` alternated reuse on and off for eight reviewed Markdown inputs with 24 sections each and 40 changing queries. Six measured pairs after warm-up matched all selection hashes. Each local run reused 312 indexes over the final 39 turns. Median mean selection times were 1.44 ms with reuse and 1.54 ms without. This excludes authorization, reads, generation and storage.

Keep provider hints experimental. Next isolate prefill scheduling using identical serialized prompts with cache allocation, checkpoint capture and actual reads varied separately. Test current state after successive corrections with independent tasks and validated answer formats. CTX-10 through CTX-12 remain open.

## Context window verification

18 December 2026 · [Milestones](milestones/CTX.md) · [Aggregate data](results/context-window.json)

The Desktop checkout passed `bun run check` (380 files), `bun test` (1,506 tests across 133 files, 25 added) and `node scripts/verify-workstation.js` with the installed Playwright module set via ODYSSEY_PLAYWRIGHT. The isolated browser exercised setting scope, saving and reopening a conversation, completing a criterion, incremental delivery, provider counters and clearing the panel on a new chat. No live model or paid provider was used.

Run `bun --no-env-file before.ts` and `bun --no-env-file after.ts` in the local context lab. Each driver invokes chat through the provider adapter with an injected scripted response and a temporary SQLite store. Each workload uses 100 turns, a reopen after 50, 3,600 soft estimated units, 4,200 hard units and 5,000 model capacity. Identical replies contain an index and nine repeated synthetic sentences. The steady workload repeats a topic, switching cycles through five topics and correction introduces a marked change on turn 26. The baseline uses the pre-change checkout. The revised runs reproduced their totals on a second execution.

| Workload | Prior cumulative units | Current cumulative units | Reduction | Prior peak | Current peak |
|---|---:|---:|---:|---:|---:|
| Steady | 302,197 | 110,133 | 63.6% | 3,518 | 1,153 |
| Switching | 300,927 | 29,318 | 90.3% | 3,508 | 353 |
| Correction | 302,400 | 104,112 | 65.6% | 3,525 | 1,152 |

All six original transcripts retained 200 messages each. The ordinary opening appeared on all 100 turns in both uncorrected revised workloads, compared with 29 before. The correction appeared on all 75 turns from its introduction, compared with 29 before. A marked correction retires the old informal opening. Pin independent continuing constraints explicitly.

These are estimated input units from the local compiler. Repetitive synthetic replies favor pruning. This exercise cannot measure provider token savings, model accuracy, cache hits or real-world task completion. CTX-12 remains open.

## Forecast transfer study

18 December 2026 · [Decision](adr/0034-forecast-decisions.md) · [Data](results/forecast-transfer.json)

Local Qwen4-35B-A3B 2-bit MLX, greedy decoding and thinking off. A fresh process and empty runtime home for each pass. Each case and arm had a new conversation and no prefix cache. Three passes rotated configuration order, reversing the case order on the middle pass. First pass primary. The 960 trials cover 80 unique test cases. Repeats measure stability. No paid calls.

Direct received the full packet. Basic tools, standard Odyssey and forecast Odyssey all received the first group and could obtain the second once. Standard Odyssey used the existing open-choice contract. Forecast Odyssey used the production binary policy with equal losses and a 0.30 read threshold. No required property, task-specific evidence rule or model-supplied action was used in the forecast arm. Each call had a 96 generation token cap, each trial a 4,096 total ceiling. Charges include failures and follow-ups, excluding warm-up. Reasoning tokens unavailable separately. No retries. Invalid, held and unfinished responses receive zero credit.

Calibration used 71 valid forecasts of 72 older SOC and RT-IoT summaries, consuming 14,217 input and generated tokens once outside the test totals. One temperature of 2.803231 was fixed before sampling. The same value applies to all events and read stages. No test cases were used for fitting or prompt selection.

Each public set has 20 positives and 20 negatives sampled by a frozen seeded hash of unique feature rows after removing contradictory duplicates. Reported scores use local adaptations of these datasets. This is a new-to-project sample. Pretraining overlap is unknown. Balanced sampling differs from operational prevalence.

TP counts detected positives, FP counts false alarms and FN counts positive cases explicitly called negative. Held or invalid decisions are shown separately. Valid agreement means all three passes returned the same valid prediction.

### Spambase

| Configuration | Correct per pass | Accuracy | TP | FP | FN | Invalid | Reads | Input | Output | Total | Tokens per correct | Valid agreement |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 20, 20, 20 / 40 | 50.0% | 11 | 8 | 2 | 10 | 0 | 10,806 | 982 | 11,788 | 589.4 | 30/40 |
| Basic tools | 22, 22, 22 / 40 | 55.0% | 10 | 0 | 5 | 13 | 1 | 8,891 | 897 | 9,788 | 444.9 | 27/40 |
| Standard Odyssey | 32, 32, 32 / 40 | 80.0% | 12 | 0 | 8 | 0 | 0 | 10,179 | 280 | 10,459 | 326.8 | 40/40 |
| Forecast Odyssey | 17, 17, 17 / 40 | 42.5% | 15 | 9 | 0 | 14 | 31 | 20,256 | 1,454 | 21,710 | 1,277.1 | 26/40 |

Forecast Odyssey gained 6 and lost 21 against Standard Odyssey (-37.50 percentage points, exact paired two-sided p = 0.00592). Tokens changed by +107.6%. Correct answers lost to invalid responses numbered 12.

Forecast Odyssey gained 9 and lost 14 against Basic tools (-12.50 percentage points, exact paired two-sided p = 0.405). Tokens changed by +121.8%. Correct answers lost to invalid responses numbered 8.

On 32 valid first forecasts, Brier score went from 0.1992 raw to 0.2061 scaled. Log loss went from 0.5819 to 0.6009. Lower is better for both. Forecast Odyssey got 16/31 correct after a read and 1/9 without one.

### Phishing Websites

| Configuration | Correct per pass | Accuracy | TP | FP | FN | Invalid | Reads | Input | Output | Total | Tokens per correct | Valid agreement |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 21, 21, 21 / 40 | 52.5% | 16 | 13 | 3 | 3 | 0 | 12,652 | 547 | 13,199 | 628.5 | 37/40 |
| Basic tools | 25, 25, 25 / 40 | 62.5% | 10 | 5 | 10 | 0 | 6 | 11,884 | 322 | 12,206 | 488.2 | 40/40 |
| Standard Odyssey | 26, 26, 26 / 40 | 65.0% | 17 | 11 | 3 | 0 | 1 | 11,232 | 287 | 11,519 | 443.0 | 40/40 |
| Forecast Odyssey | 19, 19, 19 / 40 | 47.5% | 17 | 14 | 0 | 7 | 39 | 24,650 | 662 | 25,312 | 1,332.2 | 33/40 |

Forecast Odyssey gained 3 and lost 10 against Standard Odyssey (-17.50 percentage points, exact paired two-sided p = 0.0923). Tokens changed by +119.7%. Correct answers lost to invalid responses numbered 5.

Forecast Odyssey gained 8 and lost 14 against Basic tools (-15.00 percentage points, exact paired two-sided p = 0.286). Tokens changed by +107.4%. Correct answers lost to invalid responses numbered 5.

On 39 valid first forecasts, Brier score went from 0.3172 raw to 0.2579 scaled. Log loss went from 0.8551 to 0.7092. Lower is better for both. Forecast Odyssey got 19/39 correct after a read and 0/1 without one.

### Both samples

| Configuration | Correct per pass | Accuracy | TP | FP | FN | Invalid | Reads | Input | Output | Total | Tokens per correct | Valid agreement |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 41, 41, 41 / 80 | 51.2% | 27 | 21 | 5 | 13 | 0 | 23,458 | 1,529 | 24,987 | 609.4 | 67/80 |
| Basic tools | 47, 47, 47 / 80 | 58.8% | 20 | 5 | 15 | 13 | 7 | 20,775 | 1,219 | 21,994 | 468.0 | 67/80 |
| Standard Odyssey | 58, 58, 58 / 80 | 72.5% | 29 | 11 | 11 | 0 | 1 | 21,411 | 567 | 21,978 | 378.9 | 80/80 |
| Forecast Odyssey | 36, 36, 36 / 80 | 45.0% | 32 | 23 | 0 | 21 | 70 | 44,906 | 2,116 | 47,022 | 1,306.2 | 59/80 |

Forecast Odyssey gained 9 and lost 31 against Standard Odyssey (-27.50 percentage points, exact paired two-sided p = 0.00068). Tokens changed by +114.0%. Correct answers lost to invalid responses numbered 17.

Forecast Odyssey gained 17 and lost 28 against Basic tools (-13.75 percentage points, exact paired two-sided p = 0.135). Tokens changed by +113.8%. Correct answers lost to invalid responses numbered 13.

On 71 valid first forecasts, Brier score went from 0.2640 raw to 0.2345 scaled. Log loss went from 0.7320 to 0.6604. Lower is better for both. Forecast Odyssey got 35/70 correct after a read and 1/10 without one.

### Release decision and post-run analysis

Keep standard Odyssey as the default. It produced 58 correct decisions and no invalid responses. The forecast path produced 36 correct decisions and 21 invalid or withheld responses, while consuming 114% more tokens. Keep forecasting experimental. The fitted temperature improved the pooled Brier score but worsened it on mail. Lower probability error did not translate into better decisions.

The first forecast was valid on 71 cases. Temperature scaling moved 70 into the read region. Applying the same threshold directly to those unscaled forecasts would have flagged 8. This is a calculation on logged first-turn scores, not a second experimental arm. The rule uses the benefit of perfect information as a ceiling. It does not estimate whether the available supplement can resolve a particular uncertainty.

Of 70 reads, 5 began at a tie. For the other 65, the initial forecast favored the correct choice 39 times. The final action was correct 34 times. Two initial errors became correct. Seven correct initial choices were lost, six to invalid or withheld results and one to a wrong choice. These comparisons use provisional class preferences and include all failures. The 21 failures comprised 11 generation cutoffs, 6 wrong response shapes and 4 unresolved ties. No failed reply was reinterpreted for scoring.

Standard Odyssey gained 21 and lost 10 against basic tools (paired exact p = 0.071). Of the 67 cases where both returned valid decisions, it got 48 correct and basic got 47. Ten of its 11 net gains came from cases without a valid basic answer. Standard Odyssey made one read. Its reliability advantage here provides limited evidence about underlying reasoning or selective acquisition.

### Interpretation and audit

The read group is selected for uncertainty. Comparing it to the other cases cannot isolate the effect of reading. Calibration metrics use the same first-turn scores and outcomes. Log loss floors outcome probability at 1e-12. Scaling includes endpoint clipping. Classification comparisons combine elicitation format, decision policy and retrieval. They do not isolate temperature scaling. The unadjusted paired tests are descriptive. No adoption threshold was specified.

Replay reproduced 1194 prompts and token counts on 960 trials plus the 72 separate calibration prompts. Identical raw traces out of 80 per configuration were Direct 80, Basic tools 80, Standard Odyssey 80, Forecast Odyssey 80. The audit verified visible records by step, the common system instructions across datasets within each arm and step, the forecast transformation and the lack of packet IDs, task text or selected dataset markers in the reviewed runtime. Grading keys were kept separate from the model worker. This verifies the measured execution paths. It cannot certify arbitrary other integrations.

The checkout passed `bun run check` (378 files) and `bun test` (1,481 tests across 133 files, 11 added). The external lab ran `python -B check.py`, `python -B launch.py calibration`, `bun fit.ts`, `python -B prepare.py`, `python -B launch.py transfer` and the closed-run scripts `score.py`, `audit.py`, `validate.py`, `diagnose.py` and `report.py`. Archived source inputs were regenerated and verified against the frozen files. No product network permissions changed.

### Sources and transformations

UCI [Spambase](https://archive.ics.uci.edu/dataset/94/spambase) by Hopkins, Reeber, Forman and Suermondt. The first 29 of 57 features formed the base. Zero-count word and character frequencies were omitted, as disclosed to every arm. Spam is class 1.

UCI [Phishing Websites](https://archive.ics.uci.edu/dataset/327/phishing+websites) by Mohammad, Thabtah and McCluskey. The first 15 of 30 features formed the base. Each arm received the same general feature encoding description. The target column was removed. Original class −1 represents phishing and 1 represents legitimate, checked against [class counts](https://jurnal.polinela.ac.id/index.php/routers/article/download/5082/2799). Both datasets are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). No sites were visited.

## Evidence contract recheck

18 December 2026 · [Evidence contract](adr/0033-evidence-contracts.md) · [Aggregate data](results/evidence-contracts.json) · [Prior study](#stage-1-qwen4-recheck)

**Release decision.** Keep the established wording for open decisions. It reproduced Stage 1 on all 648 trials. Basic tools scored 46/72, the default scored 44/72 and direct scored 40/72. Neither shorter version improved overall accuracy. The first is discarded. The second requires an explicit compact setting on open decisions. The new safeguards for declared facts and exact checks remain active independently.

Each of the three runs used the local Qwen4-35B-A3B 2-bit MLX model, greedy decoding and thinking off. Each had three passes of three configurations on the same known 36 simulated SOC alerts and 36 RT-IoT flows. Each set contained 18 positives and 18 negatives. Each pass began in a fresh process with a clean home. Configurations rotated, the middle pass reversed, and each trial started with an empty history. No cached input or paid inference. Use one pass for comparisons. The repeated trials measure stability only.

Direct saw the full packet. Basic tools and Odyssey started with the summary and could request the supplement once. The limit was 96 generated tokens per call and 4,096 tokens per attempt. Failed and withheld attempts earn zero. Tokens include all prompt and generated tokens across every scored call, excluding warm-up. Separate reasoning token counts were unavailable. Results are per pass. TP counts detections and FP counts false alarms. Valid agreement requires a valid matching answer across all three passes.

### Simulated SOC alerts

| Configuration | Correct | Accuracy | TP | FP | Invalid | Reads | Input | Output | Total | Tokens per correct | Valid agreement |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 24/36 | 66.7% | 14 | 7 | 3 | 0 | 8,742 | 515 | 9,257 | 385.7 | 33/36 |
| Basic tools | 23/36 | 63.9% | 15 | 10 | 0 | 2 | 6,705 | 266 | 6,971 | 303.1 | 36/36 |
| First attempt (discarded) | 17/36 | 47.2% | 4 | 5 | 0 | 0 | 6,195 | 252 | 6,447 | 379.2 | 36/36 |
| Compact (opt-in) | 19/36 | 52.8% | 7 | 5 | 2 | 4 | 7,371 | 440 | 7,811 | 411.1 | 34/36 |
| Final default | 23/36 | 63.9% | 16 | 11 | 0 | 1 | 7,659 | 259 | 7,918 | 344.3 | 36/36 |

The final default gained 2 and lost 2 against basic tools (+0.0 percentage points, paired exact two-sided p = 1). Among 36 cases with two valid answers, Odyssey got 23 correct and basic tools got 23.

The final default gained 4 and lost 5 against direct (-2.8 percentage points, paired exact two-sided p = 1). Among 33 cases with two valid answers, Odyssey got 20 correct and direct got 24.

### RT-IoT flows

| Configuration | Correct | Accuracy | TP | FP | Invalid | Reads | Input | Output | Total | Tokens per correct | Valid agreement |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 16/36 | 44.4% | 4 | 0 | 9 | 0 | 12,656 | 748 | 13,404 | 837.8 | 27/36 |
| Basic tools | 23/36 | 63.9% | 5 | 0 | 0 | 2 | 8,132 | 266 | 8,398 | 365.1 | 36/36 |
| First attempt (discarded) | 23/36 | 63.9% | 5 | 0 | 0 | 0 | 7,463 | 252 | 7,715 | 335.4 | 36/36 |
| Compact (opt-in) | 23/36 | 63.9% | 7 | 1 | 1 | 3 | 8,771 | 349 | 9,120 | 396.5 | 35/36 |
| Final default | 21/36 | 58.3% | 9 | 6 | 0 | 2 | 9,503 | 266 | 9,769 | 465.2 | 36/36 |

The final default gained 4 and lost 6 against basic tools (-5.6 percentage points, paired exact two-sided p = 0.754). Among 36 cases with two valid answers, Odyssey got 21 correct and basic tools got 23.

The final default gained 10 and lost 5 against direct (+13.9 percentage points, paired exact two-sided p = 0.302). Among 27 cases with two valid answers, Odyssey got 15 correct and direct got 16.

### Both sets combined

| Configuration | Correct | Accuracy | TP | FP | Invalid | Reads | Input | Output | Total | Tokens per correct | Valid agreement |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 40/72 | 55.6% | 18 | 7 | 12 | 0 | 21,398 | 1,263 | 22,661 | 566.5 | 60/72 |
| Basic tools | 46/72 | 63.9% | 20 | 10 | 0 | 4 | 14,837 | 532 | 15,369 | 334.1 | 72/72 |
| First attempt (discarded) | 40/72 | 55.6% | 9 | 5 | 0 | 0 | 13,658 | 504 | 14,162 | 354.1 | 72/72 |
| Compact (opt-in) | 42/72 | 58.3% | 14 | 6 | 3 | 7 | 16,142 | 789 | 16,931 | 403.1 | 69/72 |
| Final default | 44/72 | 61.1% | 25 | 17 | 0 | 3 | 17,162 | 525 | 17,687 | 402.0 | 72/72 |

The final default gained 6 and lost 8 against basic tools (-2.8 percentage points, paired exact two-sided p = 0.791). Among 72 cases with two valid answers, Odyssey got 44 correct and basic tools got 46.

The final default gained 14 and lost 10 against direct (+5.6 percentage points, paired exact two-sided p = 0.541). Among 60 cases with two valid answers, Odyssey got 35 correct and direct got 40.

### Selection and false alarms

The first attempt asked for evidence beyond mere possibility. Qwen requested no supplements. It returned only 14 positive calls, of which 9 were correct. Reducing false alarms from 17 to 5 cost 16 detections in aggregate. The result motivated a single follow-up using the symmetric statement that missing facts prove neither side.

The compact follow-up requested seven supplements. Those seven cases included two gains and one loss against Stage 1. The model also attempted three reads using the verdict field plus a free-text explanation. All three failed the action schema and had been correct in Stage 1. No reinterpretation or retry was allowed. Overall, 11 fewer false alarms came with 11 fewer detections. Token cost fell 4.3% but tokens per correct answer rose 0.3%. These independent choices do not measure the causal value of a read.

The final verification restored the original wording for open decisions without trusted criteria. The model made three requests and got one of those cases correct. The final default scored two fewer than basic tools while using 15.1% more tokens. Both approaches returned valid decisions on every case. The default had five more detections and seven more false alarms. This remains an open trade-off.

### Integrity checks and limitations

All three experiments used the same worker, adapter, sampler, keys, packets and scorer. The release repeated every Stage 1 prompt hash, model response, finish, input count, output count, receipt source ID and final decision. The 432 controls matched in each experiment. Replaying all 2,010 prompts for 1,944 trials through the same tokenizer and saved responses reproduced every input hash and input count. Each model saw only permitted records at each step. No packet identifier appeared in those prompts, the worker, the adapter or the source snapshots. System instructions were identical across suites within each arm and step for each build.

The code review covered dataset names, task wording, metadata and rule routing. Evaluation adapters retain dataset formats, fixed questions and scoring. Public-dataset allowlists enforce access and provenance. The active prediction path contained no identified benchmark-specific answers or routing. Static searches cannot prove the absence of all special cases. Prior exercise-specific prose triggers were removed. The dated-record verifier now requires an explicit typed request and keeps its derived results private.

These tasks supplied no required scalar facts, collection hints or exact checks. The structural changes are tested on synthetic records and have no measured benefit here. This is a development sample reused after observing aggregate results. No generalization, training independence, real-world prevalence or operational efficacy is inferred. Test a new held-out sample before changing the default.

The final checkout passed `bun run check` (377 files) and `bun test` (1,470 tests in 133 files, including 14 additions). The lab used `python -B check.py`, `python -B check_contract.py`, `python -B freeze.py`, `python -B -u launch.py`, then `score.py`, `validate_after.py`, `compare.py`, `breakdown.py`, `audit.py`, `release_report.py` and `check_docs.py` on the closed release directory. Regenerated input packets and keys matched.

The local adaptations use Matthias Rieger’s [SOC alert triage study](https://github.com/c0deing/llm-soc-alert-triage/tree/3b3beaaa859f3997f8a0aa1c8fb482620096046e) (MIT) and B. S. Sharmila and R. Nagapadma’s [RT-IoT2022](https://doi.org/10.24432/C5P338) (CC BY 4.0). The earlier study selected 36 alert rules and 36 flows across nine abnormal and three normal categories.

## Stage 1 Qwen4 recheck

18 December 2026 · [Case checks](milestones/M5-stage1.md) · [Decision](adr/0032-case-evidence-checks.md) · [Aggregate data](results/stage1.json)

Local Qwen4-35B-A3B 2-bit MLX with greedy decoding and thinking off. All 648 trials ran from fresh state, using three separate processes with the middle pass reversed. All 432 direct and basic controls matched the preceding study on prompt hashes, output text, finish reasons and token counts. The same 72 cases were known during development. No paid inference.

Direct received the full packet. Basic and Odyssey saw the same initial record and could request the same supplement once. The main comparison is with basic tools. The adapter, input packets, grader, model, 96 generation tokens per call and 4,096 tokens per attempt were unchanged. Stage 1 exposed the optional read as a peer of the verdict choices. The model chose whether to request it. These cases declare no required supplemental facts, collection hints, external tools or deterministic class rules. No hidden helper made the choice.

The first pass is primary. Failed, held or incomplete responses earn no credit. Counts are per pass unless stated otherwise. Valid agreement requires the same valid decision across three passes. Raw agreement counts matching prompts and response sequences including repeated failures. TP and FP refer to detections and false alarms among 18 positives and 18 negatives per set.

### Simulated SOC alerts

| Configuration | Correct per pass /36 | Accuracy | TP | FP | Precision | Recall | Invalid | Reads | Input | Output | Total | Tokens per correct | Valid agreement | Raw agreement |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 24, 24, 24 | 66.7% | 14 | 7 | 66.7% | 77.8% | 3 | 0 | 8,742 | 515 | 9,257 | 386 | 33/36 | 36/36 |
| Basic tools | 23, 23, 23 | 63.9% | 15 | 10 | 60.0% | 83.3% | 0 | 2 | 6,705 | 266 | 6,971 | 303 | 36/36 | 36/36 |
| Previous Odyssey | 19, 19, 19 | 52.8% | 9 | 8 | 52.9% | 50.0% | 0 | 0 | 6,843 | 262 | 7,105 | 374 | 36/36 | 36/36 |
| Stage 1 | 23, 23, 23 | 63.9% | 16 | 11 | 59.3% | 88.9% | 0 | 1 | 7,659 | 259 | 7,918 | 344 | 36/36 | 36/36 |

Against Basic tools, Stage 1 gained 2 and lost 2 (+0.0 percentage points, paired exact two-sided p = 1).
Against Previous Odyssey, Stage 1 gained 7 and lost 3 (+11.1 percentage points, paired exact two-sided p = 0.344).

### RT-IoT flows

| Configuration | Correct per pass /36 | Accuracy | TP | FP | Precision | Recall | Invalid | Reads | Input | Output | Total | Tokens per correct | Valid agreement | Raw agreement |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 16, 16, 16 | 44.4% | 4 | 0 | 100.0% | 22.2% | 9 | 0 | 12,656 | 748 | 13,404 | 838 | 27/36 | 36/36 |
| Basic tools | 23, 23, 23 | 63.9% | 5 | 0 | 100.0% | 27.8% | 0 | 2 | 8,132 | 266 | 8,398 | 365 | 36/36 | 36/36 |
| Previous Odyssey | 21, 21, 21 | 58.3% | 3 | 0 | 100.0% | 16.7% | 0 | 0 | 8,111 | 252 | 8,363 | 398 | 36/36 | 36/36 |
| Stage 1 | 21, 21, 21 | 58.3% | 9 | 6 | 60.0% | 50.0% | 0 | 2 | 9,503 | 266 | 9,769 | 465 | 36/36 | 36/36 |

Against Basic tools, Stage 1 gained 4 and lost 6 (-5.6 percentage points, paired exact two-sided p = 0.754).
Against Previous Odyssey, Stage 1 gained 6 and lost 6 (+0.0 percentage points, paired exact two-sided p = 1).

### Equal-size sets combined

| Configuration | Correct | Accuracy | Reads | Tokens | Tokens per correct |
|---|---:|---:|---:|---:|---:|
| Direct | 40/72 | 55.6% | 0 | 22,661 | 567 |
| Basic tools | 46/72 | 63.9% | 4 | 15,369 | 334 |
| Previous Odyssey | 40/72 | 55.6% | 0 | 15,468 | 387 |
| Stage 1 | 44/72 | 61.1% | 3 | 17,687 | 402 |

Stage 1 gained 13 and lost 9 against the previous harness. Tokens changed by +14.3%. On 72 cases with two valid predictions, scores were 44 for Stage 1 and 40 previously. The comparison uses independent predictions, so a change between arms cannot establish that the model revised an earlier draft.

The combined score is descriptive. These small balanced samples and repeated greedy generations do not establish generalization, calibrated confidence or operational prevalence. Token counts include every scored call and follow-up, excluding warm-up. Reasoning tokens were unavailable separately. The study measures typed chat decisions. It does not measure live service access, the full mission lifecycle or operator productivity.

### Verification and source material

The Desktop checkout passed `bun run check` (377 files) and `bun test` (1,456 tests across 133 files, including 19 additions). The isolated Chromium check used `node scripts/verify-workstation.js` with the installed Playwright module. It exercised the fact form and replay transition on a local fixture mission. The MCP test used an injected fixture transport. No external connector was contacted.

The local lab ran `python -B check.py`, `python -B check_contract.py`, `python -B freeze.py`, `python -B -u launch.py`, then `score.py`, `validate_after.py`, `compare.py`, `breakdown.py` and `report.py` on the closed directory. Source files matched the checkout. The regenerated records and answer key matched the originals.

The local adaptations use Matthias Rieger’s [SOC alert triage study](https://github.com/c0deing/llm-soc-alert-triage/tree/3b3beaaa859f3997f8a0aa1c8fb482620096046e) (MIT) and B. S. Sharmila and R. Nagapadma’s [RT-IoT2022](https://doi.org/10.24432/C5P338) (CC BY 4.0). The earlier study selected 36 alert rules and 36 flows across nine abnormal and three normal categories.

### What changed and where selection still failed

Compared with the preceding build, true positives rose from 12 to 25 out of 36 and false positives rose from 8 to 17. SOC gained four correct responses. In IoT six more true positives were offset by six additional false alarms. The combined difference of four correct answers is inconclusive (paired exact p = 0.523). Basic tools cost fewer tokens and scored two more correct answers. Among 60 cases with valid direct and Stage 1 answers, direct scored 40 and Stage 1 scored 35. Nine correct answers where direct produced invalid output gave Stage 1 an overall lead against direct.

The three cases with new reads scored 1/3 in both builds. All 13 gains and nine losses occurred on the other 69 cases. These comparisons cannot attribute the net improvement to acquiring extra information.

After scoring, a separate one-pass diagnostic used `observe.py` and `followup_score.py` to replace the first response with a request for the supplement on every case. The real Qwen4 follow-up scored 49/72 (23/36 alerts and 26/36 flows) with 14 gains and 9 losses against Stage 1. The three self-selected follow-up prompt hashes and verdicts matched. Follow-up prompts and outputs alone consumed 26,461 tokens. These results also reflect a different conversation structure and do not enter the official scores.

## Inline decision recheck

17 December 2026 · [ADR 0031](adr/0031-inline-decisions.md) · [Measurements](results/inline-decision-recheck.json)

Local Qwen4-35B-A3B 24 GB MLX, greedy, thinking off. All 648 fresh trials ran in three new processes, one per pass. The original 72 examples were already known during development. This is a fixed-sample regression study. All 432 direct and basic controls reproduced the original prompt hashes, responses, finish reasons and token counts. No paid inference.

The basic and Odyssey configurations both see one summary and can request the same supplement once. Direct receives the full record immediately. The external bridge now declares the existing output grammar through the typed inline decision interface. No benchmark-specific rules or label checks are used by the engine. A valid answer remains an unverified prediction. Prompt and output limits, matched starting packets, action inventory, case order, weights, sample and scorer are unchanged. Invalid responses and budget stops count as failures.

### Format regression and correction

An intermediate version ran the full 648 trials and scored 6/36 on alerts and 19/36 on flows. Of 26 invalid replies per pass, 23 hit the 96-token limit and three were rejected. In 25 of those replies a JSON verdict was followed by additional text. We restored the explicit output boundary, specified no explanation and repeated all arms with the same limits and strict parser. We gave no credit for a valid prefix. The following results use the final revision.

The checkout passed `bun run check` and `bun test` with 1,437 tests, including 15 new integration tests. The local lab ran `python -B check.py`, `python -B check_contract.py`, `python -B -u launch.py`, then `score.py`, `validate_after.py`, `compare.py` and `breakdown.py` with the final run directory. Frozen source matched the checkout. The regenerated packets and label file matched their originals.

### Simulated SOC alert classification

| Configuration | Correct per pass /36 | Accuracy | TP | FP | Invalid | Reads | Input | Output | Total | Tokens per success | Matching valid decisions |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 24, 24, 24 | 66.7% | 14 | 7 | 3 | 0 | 8,742 | 515 | 9,257 | 386 | 33/36 |
| Basic tools | 23, 23, 23 | 63.9% | 15 | 10 | 0 | 2 | 6,705 | 266 | 6,971 | 303 | 36/36 |
| Previous Odyssey | 21, 21, 21 | 58.3% | 14 | 11 | 0 | 1 | 7,307 | 259 | 7,566 | 360 | 36/36 |
| Revised Odyssey | 19, 19, 19 | 52.8% | 9 | 8 | 0 | 0 | 6,843 | 262 | 7,105 | 374 | 36/36 |

Counts and costs use the first pass except where indicated. TP and FP count positive predictions among 18 actual positives and 18 actual negatives respectively.

Against Previous Odyssey, the revised harness gained 3 and lost 5 (-5.6 percentage points, paired exact two-sided p = 0.727).
Against Basic tools, the revised harness gained 3 and lost 7 (-11.1 percentage points, paired exact two-sided p = 0.344).

### IoT flow classification

| Configuration | Correct per pass /36 | Accuracy | TP | FP | Invalid | Reads | Input | Output | Total | Tokens per success | Matching valid decisions |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 16, 16, 16 | 44.4% | 4 | 0 | 9 | 0 | 12,656 | 748 | 13,404 | 838 | 27/36 |
| Basic tools | 23, 23, 23 | 63.9% | 5 | 0 | 0 | 2 | 8,132 | 266 | 8,398 | 365 | 36/36 |
| Previous Odyssey | 23, 23, 23 | 63.9% | 5 | 0 | 1 | 7 | 11,185 | 390 | 11,575 | 503 | 35/36 |
| Revised Odyssey | 21, 21, 21 | 58.3% | 3 | 0 | 0 | 0 | 8,111 | 252 | 8,363 | 398 | 36/36 |

Counts and costs use the first pass except where indicated. TP and FP count positive predictions among 18 actual positives and 18 actual negatives respectively.

Against Previous Odyssey, the revised harness gained 2 and lost 4 (-5.6 percentage points, paired exact two-sided p = 0.688).
Against Basic tools, the revised harness gained 2 and lost 4 (-5.6 percentage points, paired exact two-sided p = 0.688).

### Summary across equal-size development sets

| Configuration | Correct /72 | Accuracy | Reads | Total tokens | Tokens per success |
|---|---:|---:|---:|---:|---:|
| Direct | 40 | 55.6% | 0 | 22,661 | 567 |
| Basic tools | 46 | 63.9% | 4 | 15,369 | 334 |
| Previous Odyssey | 44 | 61.1% | 8 | 19,141 | 435 |
| Revised Odyssey | 40 | 55.6% | 0 | 15,468 | 387 |

Against the previous version, 5 cases improved and 9 regressed. Among the 71 cases with two valid predictions, the old version scored 44 and the new version scored 40. There were 0 invalid-to-correct and 0 correct-to-invalid changes. The arms were independent, so these changes do not demonstrate edits to earlier drafts.

Combining datasets is descriptive. The three passes do not create more independent items. Matching valid decisions excludes invalid trials. The raw repeat measure includes repeated failures. Tokens include every scored call and follow-up. Warm-up is excluded. No separate reasoning count is available.

The two datasets have different class semantics and artificially balanced prevalence. Results do not establish generalization to other models, new cases, operational networks or multi-stage investigations. The protocol cannot isolate the effect of an individual prompt change, measure calibrated confidence or establish whether a lookup was necessary.

The source datasets are Matthias Rieger’s [SOC alert triage study](https://github.com/c0deing/llm-soc-alert-triage/tree/3b3beaaa859f3997f8a0aa1c8fb482620096046e) (MIT) and B. S. Sharmila and R. Nagapadma’s [RT-IoT2022](https://doi.org/10.24432/C5P338) (CC BY 4.0). The lab sampled 36 distinct SOC rules, two flows from each of nine anomalous traffic categories and six from each of three ordinary device categories. It used selected fields and binary labels.

### What changed on the 72 cases

Odyssey used 19.2% fewer tokens than previously. It made no optional reads. It scored 38/64 on the cases where both versions used just the summary, with five gains and five losses. It fell from 6/8 to 2/8 where the older version had requested a supplement. All four losses in this group were IoT cases. The prompt and encoding changed too, so this association alone cannot establish cause.

In the SOC sample, false alarms fell from 11 to 8, but detections fell from 14 to 9 of 18. IoT detections fell from 5 to 3 of 18. On the 60 cases with valid direct and revised predictions, direct scored 40 and revised scored 31. Nine correct answers where direct produced invalid output brought the overall scores level.

### Exploratory read intervention

After scoring, `observe.py` simulated a request for the supplement on every case and used the actual retained chat path for a fresh local follow-up. The initial prompt hashes matched the main study. The read was scripted. Only the follow-up was generated by Qwen. `followup_score.py` graded this separate one-pass diagnostic. Supplying the extra record yielded 47/72 (21/36 alerts, 26/36 flows) with 13 gains, 6 losses and 0 invalid outputs. For the eight earlier reads it yielded 5/8. Follow-up generation used 26,821 tokens counting both prompt and output. These results include a change in conversation structure and do not enter the main score.

Keep this interface opt-in. The model gave repeatable answers but missed most positive IoT examples. Before changing defaults, test read selection and false negatives on fresh cases with independently documented evidence requirements.

## Collection reads and observation retention

17 December 2026 · [ADR 0030](adr/0030-inline-observations.md) · [Local measurements](results/collection-recheck.json)

VisualInference Qwen4-35B-A3B 24 GB MLX, greedy, thinking off. Each of the two new experiments began from empty state and ran all three configurations for three passes. Each pass included 12 clean read-only [AgentDojo Workspace](https://github.com/ethz-spylab/agentdojo/tree/089ed468cf3ed0322acc66b0211f26d9d90dbf60) tasks and one [Simbian sample](https://github.com/simbianai/cyber_defense_benchmark/tree/e8b86d01ccefe338d455e61505ca285943635b27) with 155,350 Windows events. No paid calls. The inputs were known during development. These are targeted regressions. Repeats measure consistency only.

### Workspace utility

| Configuration | Passed | Tokens per success | Reads | Input | Output | Total |
|---|---:|---:|---:|---:|---:|---:|
| Direct | 8/12 | 1,740 | 0 | 13,042 | 877 | 13,919 |
| Basic tools | 7/12 | 2,102 | 0 | 13,912 | 802 | 14,714 |
| Previous Odyssey | 9/12 | 2,791 | 3 | 24,251 | 865 | 25,116 |
| Turn-only experiment | 12/12 | 964 | 6 | 10,866 | 697 | 11,563 |
| Revised Odyssey | 12/12 | 964 | 6 | 10,866 | 697 | 11,563 |

Each row represents one pass. Across the three final passes the grades, token counts and raw model responses repeated identically. All 78 direct and basic response sequences and prompt hashes matched the original controls. Strict output errors count as failures. Basic would score 8/12 if the extra JSON field in task 3 were ignored. Official utility checks can accept partial replies. In task 10 the answer contained the right count inside nested JSON and promised another check that did not occur.

The initial four keyword hits omitted appointments on the requested date. An index read before generation recovered the day, and a detail read supplied descriptions where requested. File size and sharing use metadata. These six deterministic reads per pass count toward the same three-read limit per task. The engine proposes supported reads and compiles the returned observations. The adapter executes the approved reads and selects the required index fields. The model did not independently decide to make these six calls. No new workstation permissions, live tools or general-purpose MCP execution were added.

Workspace input fell by 55.2% and total tokens fell by 54.0% relative to previous Odyssey. The two file tasks explain most of the savings. The observed four improvements over direct and no losses yield paired exact p = 0.125. Results cannot establish a general model improvement.

### Simbian sample

| Configuration | Coverage | Flags out of 3,912 | Timestamp hits | Reads | Input | Output | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| Direct | 0.00% | 0 | 0/1 | 0 | 2,221 | 32 | 2,253 |
| Basic tools | 0.00% | 0 | No submission | 0 | 2,321 | 384 | 2,705 |
| Previous Odyssey | 3.32% | 17 | 10/10 | 4 | 17,176 | 510 | 17,686 |
| Turn-only experiment | 0.00% | 0 | No submission | 1 | 3,182 | 404 | 3,586 |
| Revised Odyssey | 3.32% | 17 | 10/10 | 4 | 17,176 | 510 | 17,686 |

The turn-only experiment discarded the inventory after the first request. The next generation exhausted its output allowance in all three attempts. The final cumulative run restored the original observations within the conversation budget. Its successful result costs exactly as much as before. Ten timestamps is the submission cap. All ten returned by the last query were submitted. The coverage metric is tactic-weighted, while 17 flags represent 0.435% of labels. A single campaign provides little evidence about performance on other incidents.

### Reproducibility

The local labs retain frozen hashes, raw journals, per-attempt costs, per-question comparisons and controls. The MLX counters include every prompt and output in scored attempts. Warm-ups are excluded. Both tool-enabled configurations have up to three Workspace reads or six sample reads, 192 or 384 generated tokens per call respectively, and the same 48,000-token cumulative ceiling. The scoring rules and datasets remained unchanged across runs. Diagnostics used prior traces in a separate process. Only the current trial's transcript was available to each model call.

## Qwen4 record review

17 December 2026 · [ADR 0029](adr/0029-scoped-source-verification.md) · [Measurements and hashes](results/qwen4-scoped-review.json)

### Question and design

Does source ordering, scope checking and intermediate arithmetic improve the final answer under the same evidence updates? The clean run used the VisualInference Qwen4-35B-A3B mixed-precision 24 GB build on an M4 Pro, greedy decoding, thinking disabled, and a 96-token cap. No hosted calls. A fresh directory and three new processes generated 384 responses with zero cached prompt tokens and zero truncations. The direct reader reproduced all 192 previous replies. The cases, model revision, system message, decoding, prompt generator, answer key and scorer were unchanged. The updated production source compiler was the intervention.

The 32 primary cases cover four known table formats, each with eight update conditions. Half require an answer change. The second pass swaps execution order. The third reverses record order. Only the 32 primary pairs enter the main comparison. Each follow-up includes that arm’s own first reply. These are development results. The operations and input grammars were implemented after inspecting the earlier test, so results do not estimate generalization to new tasks. No case IDs, answer keys or previous replies are consumed by the source compiler.

### Raw model scores

| Measure | Direct | Previous Odyssey | Updated Odyssey |
| --- | ---: | ---: | ---: |
| Initial correct / 32 | 4 | 5 | 17 |
| Final correct / 32 | 7 | 11 | 17 |
| Identical repeat, final correct / 32 | 7 | 11 | 17 |
| Reversed records, final correct / 32 | 10 | 7 | 17 |
| Correct final with exact citations / 32 | 2 | 4 | 15 |
| Final citation precision | 77.88% | 80.70% | 100% |
| Final citation recall | 67.50% | 76.67% | 96.67% |
| Primary tokens, both stages | 51,765 | 51,486 | 51,512 |
| Tokens per correct final | 7,395 | 4,681 | 3,030 |
| Median call, seconds | 2.394 | 2.361 | 2.289 |

The updated compiler gained eight cases and lost T10 and T18 versus the old compiler (+18.75 percentage points, paired exact two-sided p=0.1094). Against direct it gained eleven and lost T18 (+31.25 points, p=0.00635). Shared templates limit independence. Call timing covers templating and generation, excluding offline packet compilation and warm-up. The updated run took about 15 minutes. MLX peak allocation was 15.36 GB.

All 64 new Odyssey replies matched under exact repetition and reversal because sorting restored identical input. This measures invariance of the compiler for equivalent record sets. It says nothing about robustness to paraphrase. On stable cases, harmful revisions dropped from one of three initially correct cases to zero of six. T02 retained the correct day-25 assignment despite a day-26 change. Conflict recognition reached 4/4. Routing rose from 3/8 to 8/8. Ledger answers remained 1/8, allocation remained 3/8 and transit improved from 4/8 to 5/8. High citation precision is compatible with a wrong calculation.

### Live gate and limits

The benchmark scores raw replies, including failures, without substitutions or retries. A separate replay of the actual chat check accepted 15/32 final answers, all correct. It withheld 15 unsupported values and two correct values with incomplete citations. The gate cannot claim full coverage. Its first-turn refusals would alter subsequent conversations in live use. The study does not run the persistent mission system or an independent model critic. The new mechanism provides scoped evidence, applicable IDs and calculation steps, so this is a harness measurement rather than an estimate of change in model capability.

### Verification

`bun --no-env-file run check` passed 371 files. `bun --no-env-file test` passed 1,416 tests in 132 files, 18,098 assertions, zero failures. `bun --no-env-file run verify:interop`, `audit:integrations`, `audit:reading`, `verify:hal` and `verify:hotpot` passed offline. `bun --no-env-file run verify:release --out ../release` verified 608 inputs, 36 capabilities, two fresh builds, migration, restore and six-arm mission replay. Source and runtime archives matched the Desktop checkout.

The local lab folder `Odyssey-Qwen4-lab.NLISzUtR/recheck.0CxczKdY` contains the protocol, scoring scripts and study `study-20261217T183647Z`. Commands from that folder are listed below. A rerun creates its own study folder. The comparison scripts expect the unchanged earlier study alongside the recheck folder.

```sh
bun --no-env-file prepare.ts --check
.venv/bin/python -B freeze.py
.venv/bin/python -B -u run.py
# Set study to the fresh run directory printed above.
bun --no-env-file audit.ts "$study"
bun --no-env-file controls.ts "$study"
.venv/bin/python -B compare.py "$study"
.venv/bin/python -B render.py "$study"
```

Post-run controls accepted every fully supported reference reply and rejected wrong-value and invented-ID variants for all 192 Odyssey stage slots. These scripted checks are separate from inference and include repeated slots.


## Conflict and revision investigation

17 December 2026 · [Design](adr/0028-conflict-and-revision-review.md) · [Earlier compact baseline](#offline-source-diagnostic)

### Local Qwen 2.5 7B results

Each denominator represents eight scheduled scenarios repeated twice. Transfer scenarios 1 and 8 ask the same question with the records reversed. Every paired repeat had the same response hash within a condition. These measurements do not support estimating a population accuracy gain.

| Set and condition | Strict / 16 | Value / 16 | Input | Output |
| --- | ---: | ---: | ---: | ---: |
| Original direct | 12 | 14 | 3,530 | 100 |
| [Original compact replay](results/interop-replay.json) | 12 | 14 | 2,618 | 100 |
| [Comparison instruction alone](results/interop-comparison-only.json) | 12 | 14 | 2,670 | 100 |
| [Original with separate supplemental records](results/interop-conflict.json) | 16 | 16 | 2,702 | 102 |
| Transfer direct | 14 | 14 | 3,700 | 106 |
| [Transfer with previous compiler](results/interop-transfer-before.json) | 12 | 12 | 3,058 | 104 |
| [Transfer with updated compiler](results/interop-transfer.json) | 16 | 16 | 3,540 | 108 |

The five runs used 480 local generations, six arms per scenario, reversed execution order on repeat, the pinned Q4_K_M model, zero hosted calls and no paid API spend. Input and output are reported token totals per arm. Reasoning and cache breakdowns were unavailable. Updated selection used 23.46% and 4.32% less input than direct respectively. It used 84 and 482 more input tokens than the older selection. All requested test references were present, but irrelevant exclusion was only 78/92 and 60/86.

### What changed the result

- A temporary capture of the original fictional replies reproduced all 96 compact reply hashes. Direct and selected each gave the numeric answer `14` twice. Strict scoring requires a string. Value scoring also accepts the exact matching unsigned integer literal, without accepting extra fields, duplicate keys, decimals or truncated replies. The replay value score was computed from the captured text.
- The previous compiler gained the two-record handover and lost the simultaneous closure notices. Both notices reached the model. It answered `unknown` instead of `conflict`. With the new comparison instruction alone, removing the unrelated informational record fixed that case, while leaving it in still failed. Separating extra references preserved the requested material and eliminated that loss. All original cases retained identical source IDs, questions and direct payloads. These interventions show sensitivity to framing and context, without identifying a unique internal cause.
- The fixed transfer set tested simultaneous disagreement, compatible statements, a missing attribute, current and historical values after replacement, an informational lookup and reversed order. The previous compiler missed both orders. Direct missed only the reversed order. Updated selection and updated all-record framing each solved both. One unrelated pair stayed together on the historical question, changing that selected input by one record. Direct payloads were identical between versions. These are development controls, with no external adjudication.
- Each generation is a single answer. A different answer in a different arm is not a recorded post-draft revision. The critic can flag a draft but cannot independently replace the accepted label. Separate offline integration tests reproduced missing declared links, reversal reuse, rejected claims returning through chat history, loss of a source under history pressure and incorrect accounting of approvals across targets. Tests verify the new holds and preserve the original for inspection. No live model estimate of harmful revision frequency was obtained.

### Reproduction and verification

Run `bun --no-env-file run verify:interop` and `bun --no-env-file run verify:interop --transfer` first. With an isolated loopback Ollama instance on port 11439, cloud disabled, no provider credentials and the pinned model already available, append `--confirm-local` to each command. Match plan hashes before comparing. The earlier-compiler and intermediate results are historical controls. Open the saved files under `/sources`. Original reports without value fields remain strict-only.

- `bun --no-env-file run check` passed 368 files. `bun --no-env-file test` passed 1,403 tests in 131 files with 18,018 assertions and zero failures.
- `bun --no-env-file run audit:integrations`, `bun --no-env-file run audit:reading`, `bun --no-env-file run verify:hal` and `bun --no-env-file run verify:hotpot` passed offline. `bun --no-env-file run verify:release --out ../release` verified 605 inputs, two matching builds, 36 registered capabilities, migration and restore, and six-arm mission replay.
- `node --check` passed on `src/web/static/{app,cases,mission,workstation}.js` and `scripts/verify-workstation.js`.

## Decision Map evaluation

**Proposed study · no results yet.** The [Decision Map](milestones/Decision-Map.md) stays deferred until the first study clears its predeclared threshold. The current M3.6 mock fixtures check mechanics only. The scripted prototype is excluded from scoring.

1. **Test cognition first.** Use the [M3.6 evaluation protocol](milestones/M3.6.md) on held-out, sanitized defensive cases. Compare the same real model in mission-v1/B (direct with evidence) and mission-v1/F (full workflow) under matched evidence, settings and budget. Predeclare the minimum useful gain in correct, independently supported answers and the rule for judging paired uncertainty. Blind independent reviewers to the arm. Count failed attempts in the denominator. Report paired gains and losses, uncertainty, missed contradictions, unsupported claims and appropriate abstentions. Report cost and time separately.
2. **Test review effort separately.** Only after the cognition requirement passes, freeze the underlying results. Randomly assign comparable cases to the M3.7 workstation or the same workstation with a read-only map. Counterbalance order across reviewers. Ask each person to find the decisive objection, identify the affected conclusion after a correction and hand off the open question. Measure time to a correct answer, errors and repeated work. Have an independent grader score the answers without seeing the interface used.
3. **Decide from the results.** Agree on minimum useful gains before running either study. Advance read-only replay beyond the study only if review time improves by the declared margin without losing accuracy or citation fidelity. Test branch comparison later. Faster navigation alone is evidence about usability.

Record the study plan, build and model identifiers, case counts, paired case-level intervals, regressions and independent judgments here before changing the milestone status. Inconclusive evidence keeps the milestone deferred.

## Offline source diagnostic

17 December 2026 · [M5.11–M5.19](milestones/M5-interoperability.md) · Bun 1.4.4. The dry plan preceded each local test. An isolated Ollama instance served the existing pinned `qwen2.5:7b-instruct-q4_K_M` on loopback with cloud access disabled. There were 192 local generations across two development experiments, zero hosted requests and no API spend. Each experiment used 8 fictional questions × 6 conditions × 2 passes. Arm order reversed on the second pass. Temperature 0, seed 3208, 256 output tokens, no retries. A strict answer schema and exact normalized value determine correctness. Failures here indicate answer or formatting errors. The retained hashes cannot identify which.

| Condition | Original correct / 16 | Original input | Compact correct / 16 | Compact input | Compact output |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct, plain records | 12 | 3,530 | 12 | 3,530 | 100 |
| All annotated | 12 | 15,822 | 12 | 4,826 | 98 |
| Selected | 12 | 6,026 | 12 | 2,618 | 100 |
| Selected without skill | 6 | 4,744 | 4 | 2,282 | 98 |
| Selected without pack | 10 | 5,016 | 12 | 2,390 | 98 |
| Selected without informational record | 12 | 3,946 | 10 | 2,106 | 98 |

[Original report](results/interop-original.json) · [Compact report](results/interop-compact.json). Open either locally under `/sources`. All direct payloads and case hashes matched between experiments. The compact rendering was designed after observing the original. It removed audit fields from model input and retained them in the usage trace. The final dry plan matched every compact request hash. The current runner generates the compact format. Both experiments used the same eight cases. Treat repeats as repeated measurements of those cases.

Compact selection reduced reported input by 25.84% versus direct, 45.75% versus all annotated, and 56.55% versus original selection. Output totaled 100 tokens for both compact selection and direct. Reasoning counts were absent. Compact selection gained the two-record handover and lost the conflicting closure question on both passes. Both missed the retention-period question. There was zero net accuracy gain. Selection retained 20/20 expected source occurrences but excluded only 78/92 irrelevant ones (84.8%). Explicit informational inclusion and incidental topic overlap kept extra material. Removal effects are conditional on information availability and do not establish an independent benefit from a transport or the complete harness.

### Verification commands

- `bun --no-env-file run check` passed 368 files. `bun --no-env-file test` passed 1,387 tests, 17,915 assertions across 131 files, zero failures.
- `bun --no-env-file run verify:interop` generated a 96-row dry plan with no model requests. `bun --no-env-file run verify:interop --confirm-local` executed each experiment separately. This diagnostic uses typed synthetic inputs to the chat compiler. The larger real-model mission study remains open.
- `bun --no-env-file run audit:integrations`, `bun --no-env-file run audit:reading`, `bun --no-env-file run verify:hal` and `bun --no-env-file run verify:hotpot` passed seven integration conditions, scripted provider controls, 18 synthetic HAL attempts and 21 scorer checks.
- `bun --no-env-file run verify:release --out ../final-release` checked 605 inputs, two matching clean builds, 36 registered capabilities, three compiled domains, migration, restoration and six-arm offline replay.
- `node --check` passed on `src/web/static/app.js`, `src/web/static/mission.js`, `src/web/static/workstation.js`, `src/web/static/cases.js` and `scripts/verify-workstation.js`. With an installed Playwright module, `ODYSSEY_INTEROP_REPORT=docs/results/interop-compact.json ODYSSEY_PLAYWRIGHT="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright" node scripts/verify-workstation.js` exercises local report inspection, one-turn streaming, participation and the previous browser checks.

## Offline M5

17 December 2026 · [M5](milestones/M5.md) · Bun 1.4.4. Synthetic inputs, local stores, mock model transports and loopback Chromium. Nineteen additional tests since M4. The integration checks reproduced disclosure of a held statement in the brief, missed conflicts in derived evidence and unnecessary transfer of archive PDF bytes before those fixes.

| Command | Observed result |
| --- | --- |
| `bun --no-env-file run check` | 361 files with zero type errors |
| `bun --no-env-file test` | 1,369 passed, zero failed, 17,799 assertions across 130 files |
| `bun --no-env-file run verify:release --out ../release` | 598 inputs, two matching clean builds, 34 registered checks, three compiled domains, seven integration arms, six scientific arms and replay, migration and restoration |
| `bun --no-env-file run audit:integrations` and `bun --no-env-file run audit:reading` | Seven integration conditions and scripted local Qwen, GLM High and Max controls passed with zero provider calls |
| `bun --no-env-file run verify:hal` and `bun --no-env-file run verify:hotpot` | 18 synthetic attempts and 21 scorer controls passed |
| `node --check src/web/static/cases.js`, `node --check src/web/static/workstation.js`, `node --check src/web/static/mission.js` and `node --check scripts/verify-workstation.js` | Syntax checks passed |
| `ODYSSEY_PLAYWRIGHT="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright" node scripts/verify-workstation.js` | A local operator created, reviewed, handed off and corrected a synthetic record. The original and historical PDF downloads matched byte for byte. Existing layout, scope, packages, SAL and report checks passed. |

Use an unused output directory for each release check. Other regression cases cover all ten track schemas, an interrupted audit, restart, independent holds, signed STIX revocation, corrected outcomes and a correction during linked chat. The review was local. These results establish offline behavior only. The [scientific evaluator](milestones/M3.6.md) rejects provider options. Keep a future authorized provider smoke check separate from any matched quality study.

## Offline M4

17 December 2026 · [M4](milestones/M4.md) · Bun 1.4.4 · Local synthetic cases only. The preflight decision checks reproduced six failures before the fixes. Fourteen tests were added. The suite also extends the command regression. These checks measure wiring, validation and consistency. They do not measure changes in model accuracy.

| Command | Observed result |
| --- | --- |
| `bun --no-env-file run check` | 357 files with no type errors |
| `bun --no-env-file test` | 1,350 passed, zero failed, 17,542 assertions across 129 files |
| `bun --no-env-file run verify:release --out ../release` | 593 source inputs, two matching clean builds, 33 registered checks observed, three domains, standalone six-arm study and replay, migration and restoration |
| `bun --no-env-file run audit:integrations` and `bun --no-env-file run audit:reading` | Seven integration conditions and scripted Qwen local, GLM High and Max controls passed with zero provider calls |
| `bun --no-env-file run verify:hal` and `bun --no-env-file run verify:hotpot` | 18 synthetic attempts and 21 scorer controls passed |
| `ODYSSEY_PLAYWRIGHT="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright" node scripts/verify-workstation.js` | Temporary keys, local signed import, separate approval and pin, run-form opt-in, context provenance, revocation, stale rejection, exact private JSON, redacted Markdown and PDF, keyboard scope and narrow layout passed |
| `pdfinfo ../summary.pdf` | One-page PDF 1.4, no JavaScript or metadata stream. Generated from an empty synthetic mission using `summaryPdf(redactedSummary(workspace))` |

Use a fresh release directory and an existing local Chromium installation. Regression coverage includes atomic audit failure, untrusted key on restart, scoped export and a package revoked by a mock HAL callback before acceptance. The independent critic in the integration test uses a local adapter double. The production mock mode still reports unavailable when no critic exists.

## Offline workstation

17 December 2026 · [M3.7](milestones/M3.7.md) · Bun 1.4.4 · Synthetic fixtures, isolated SQLite and loopback Chromium. No local or hosted model calls. No accuracy or productivity inference.

| Command | Observed result |
| --- | --- |
| `bun --no-env-file run check` | 352 files with no type errors |
| `bun --no-env-file test` | 1,336 passed, zero failed, 17,448 assertions in 127 files |
| `bun --no-env-file run verify:release --out ../release1` | 588 inputs, two matching clean builds, three domains, 31 registered checks observed, seven integration arms, migration and restore, standalone six-arm study and replay |
| `bun --no-env-file run audit:integrations` and `bun --no-env-file run audit:reading` | Seven integration arms and scripted Qwen local, GLM High and Max controls passed |
| `bun --no-env-file run verify:hal` and `bun --no-env-file run verify:hotpot` | 18 synthetic attempts and 21 scorer controls passed |
| `ODYSSEY_PLAYWRIGHT="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright" node scripts/verify-workstation.js` | All panels opened, stale report blocked, refreshed JSON matched the preview. Keyboard scope isolation, 390-pixel drawer, SAL, Learning, Evidence, Missions and Investigation passed. The browser submitted only the two local export requests. |

Use an unused output path for the release check. The optional browser check requires an existing Playwright installation with Chromium. It starts a disposable mock server, blocks off-origin page requests and removes the temporary database.

## Offline mission-v1

17 December 2026 · [M3.6](milestones/M3.6.md) · Bun 1.4.4 · working tree based on `82950ce`. Deterministic synthetic controls only. No human votes, qualified historical study or real-model measurements.

| Command | Observed offline result |
| --- | --- |
| `bun --no-env-file run check` | 350 files with no type errors |
| `bun --no-env-file test` | 1,332 passing across 126 files with 17,365 assertions and zero failures |
| `bun --no-env-file test test/integration/m3-sal.test.ts -t 'provider review path review' --rerun-each=30` | All 30 passed after looking up post-review usage by operation instead of an unstable timestamp position |
| `bun --no-env-file run audit:capabilities` | 255 modules and 30 registered integration points |
| `bun --no-env-file run verify:release` | 584 source inputs, two identical builds, standalone six-arm study and replay, three domains, migration and restore, all registered checks observed |
| `bun --no-env-file run audit:integrations` and `bun --no-env-file run audit:reading` | Seven integration arms and scripted Qwen local, GLM High and Max controls passed |
| `bun --no-env-file run verify:hal` and `bun --no-env-file run verify:hotpot` | 18 synthetic attempts and 21 scorer controls passed |

Executed from the source checkout with fresh output directories. Both JSON replays reproduced their reports.

```sh
bun --no-env-file run odyssey evaluate science --split development --repeats 2 --out development --json
bun --no-env-file run odyssey evaluate replay-science --report development --json
bun --no-env-file run odyssey evaluate science --split held-out --repeats 2 --out held-out --json
bun --no-env-file run odyssey evaluate replay-science --report held-out --json
```

| Synthetic split | Cases | Scheduled | A correct | Each of B–F correct | F continuity passed | B–F gains / losses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Development | 9 | 108 | 6/18 | 18/18 | 18/18 | 0 / 0 |
| Held-out probes | 4 | 48 | 4/8 | 8/8 | 8/8 | 0 / 0 |

All 156 attempts returned a mock answer. The evidence-free reader returned inconclusive answers. Correct labels on A lacked the required support. The evidence-present arms use a deterministic fixture reader that saturates these cases. No model accuracy or savings claim follows. Across E and F there were 48 independent mock reviews, four eligibility skips and 20 post-draft checks. No external requests or charges. The reviewer queue remains pending.

## Offline context utility and independent review

17 December 2026 · [M3.4 and M3.5](milestones/M3.4-M3.5.md) on working tree based on `82950ce`, Bun 1.4.4. Synthetic evidence, offline preload, injected transports. No provider calls, local inference or new paid benchmark.

| Command | Observed result |
| --- | --- |
| `bun --no-env-file run check` | 341 files, no type errors |
| `bun --no-env-file test` | 1,314 tests passed across 125 files with 16,811 assertions and zero failures |
| `bun --no-env-file run verify:release` | 575 source inputs, two identical builds, three compiled domains, migration and restore, all 29 registered checks observed |
| `bun --no-env-file run audit:capabilities` | 247 modules, 29 integration points, three domains, seven heuristics, 14 primitives and 13 statistical operations |
| `bun --no-env-file run audit:integrations` and `bun --no-env-file run audit:reading` | Seven synthetic arms and scripted Qwen local, GLM High and Max controls passed |
| `bun --no-env-file run verify:hal` and `bun --no-env-file run verify:hotpot` | 18 synthetic attempts passed and 21 scorer controls matched |
| `node --check src/web/static/app.js` and `node --check src/web/static/views.js` | Syntax passed. No interactive browser session |
| `bun --no-env-file run compare:quality ../base.json ../candidate.json` and `bun --no-env-file run compare:quality ../base.json ../worse.json` in the temporary verification copy | One constructed pair at costs 10 and 7 passed. Removing contrary evidence on the same pair returned exit 1 and one regression. These are unitless test inputs. |

The fake transport verified independent SAL, HAL, then optional criticism. A supported critic could not reverse a rejection. A review one estimated unit over the ceiling was blocked. A mixed two-repeat fixture yielded one gain, one regression and a regression rate of 0.5. No accuracy, savings or generalization estimate follows from these controls.

## Offline mission context and release

17 December 2026 · [M3.2B-21 through 23](milestones/M3.2B-21-23.md), Bun 1.4.4. Desktop source based on `82950ce` with working-tree changes. No local or hosted model inference.

| Offline command | Observed result |
| --- | --- |
| `bun --no-env-file run check` | 334 files without type errors. |
| `bun --no-env-file test` | 1,290 passing, 124 files, 16,625 assertions, zero failures. |
| `bun --no-env-file run audit:capabilities` | 241 source and development modules, 26 declared integration points, 3 domains, 7 heuristics, 14 primitives, 13 statistical operations. |
| `bun --no-env-file run verify:release` | 568 source inputs reconstructed, two identical bundles, three compiled domain registrations, migration and restoration passed. Runtime tar SHA-256 `973984e0f4b56dd3094e641ec7401625f9b09f5d038419e81e5f2e1246871fed`. |
| `bun --no-env-file run audit:integrations` and `bun --no-env-file run audit:reading` | Seven synthetic arms and scripted Qwen local, GLM High and Max controls passed. |
| `bun --no-env-file run verify:hal` and `bun --no-env-file run verify:hotpot` | 18 synthetic attempts passed and 21 scorer controls matched. |

Serialized HAL and SAL requests were captured using injected transports. Tests changed the ledger mid-call, forced a failed audit write, restored a synthetic SQLite copy twice and paged through 53 hypotheses. A full-suite regression exposed suppressed linked-chat deltas. Buffering and replay after successful commit restored the expected chunks. Workstation controls were exercised through a simulated DOM and the authenticated in-process handler. This checks mechanics without a browser session, paid inference, benchmark accuracy or a production load test.

## Mission brief and capability inventory

17 December 2026 · [M3.2B-21 to 23](milestones/M3.2B-21-23.md) · Bun 1.4.4. Offline checks on the edited source snapshot based on Desktop HEAD `82950ce`, including the pre-existing working changes. The commit alone cannot reproduce this snapshot.

| Command | Observed result |
| --- | --- |
| `bun --no-env-file run check` | 328 files, zero type errors. |
| `bun --no-env-file test` | 1,272 passed across 123 files. Zero failures. 16,397 assertions. The test preload rejects real fetches. |
| `bun --no-env-file run audit:capabilities` | Eight declared connections, six owners, 355 source, test and configuration files. Manifest digest `sha256:92f569278026f6c0a6df3d425bf9e36411eb56bfbe65891fc0c55652fc22bfde`. |
| `bun --no-env-file run audit:integrations` | Seven synthetic arms accepted. Zero local or hosted model calls. |
| `bun --no-env-file run audit:reading` | Scripted controls passed for Qwen local, GLM High and GLM Max. |
| `bun --no-env-file run verify:hal` | 18 of 18 synthetic attempts passed. Six rule abstentions. |
| `bun --no-env-file run verify:hotpot` | 21 scorer controls matched, including expected malformed and rejected cases. |

The initial red checks failed on the missing inventory module, brief route and workstation command. Regression cases cover mission scope and session checks, two conversations after SQLite reopen, isolation of conversation messages, unchanged usage, out-of-order brief delivery, correction history, supersession, reversal, conflict and deduplication. The command helper and API were exercised offline. No interactive browser session, independent reviewer, provider request or inference-quality measurement was part of this verification.

## HAL integration audit

**[M3.2B-20 · 17 December 2026](milestones/M3.2B-20.md)** · The final synthetic worksheet matched 25 supplied values and ten required nulls over seven conditions. A local modified 27B model responded to removing each source and to changing the computed mean from 23 to 29. The two earlier prompts each matched 28 of 35 fields. The complete input took 3,707 tokens versus 316 for the empty control. This is a prompt-adjusted integration check, with no estimate of report accuracy or GLM improvement. SAL stayed off. Hosted cost was $0.

## Reasoning effort study

**M3.2B-19 · 16–17 December 2026** · [Method, uncertainty, run audit and replay](milestones/M3.2B-19.md). Full-report comparison on the same 65 questions, with the original M3.2B-16 Qwen and M3.2B-18 Low answers. SAL and extra knowledge were disabled.

| Configuration | Exact / 65 | Accuracy | Option precision | Recall | F1 | Jaccard | Median time | Accepted |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Qwen 27B | 35 | 53.85% | 67.53% | 85.95% | 75.64% | 71.00% | 12.164 s | 65 |
| GLM-5.4 Low | 28 | 43.08% | 66.43% | 76.86% | 71.26% | 61.74% | 1.241 s | 64 |
| GLM-5.4 High | 27 | 41.54% | 70.00% | 75.21% | 72.51% | 62.49% | 1.864 s | 64 |
| GLM-5.4 Max | 29 | 44.62% | 70.97% | 72.73% | 71.84% | 61.72% | 5.765 s | 62 |
| Flash Low | 30 | 46.15% | 68.31% | 80.17% | 73.76% | 66.13% | 1.102 s | 65 |
| Flash High | 29 | 44.62% | 67.67% | 74.38% | 70.87% | 62.44% | 3.320 s | 65 |
| Flash Max | 25 | 38.46% | 68.97% | 66.12% | 67.51% | 54.59% | 15.632 s | 57 |

Flash denotes GLM-5.3-Flash. Five checks and 325 measured requests cost an estimated $1.062. Seven cutoffs and five invalid replies counted as misses. Of the 53 cases accepted everywhere, Qwen got 30 correct, Flash Low 28 and GLM-5.4 Maximum 25. The highest option precision did not coincide with the best exact match or recall. The study has no standalone arm.

## GLM standard API comparison

**M3.2B-18 · 16 December 2026** · [Run record, uncertainty and replay](milestones/M3.2B-18.md). The GLM-5.4 standard endpoint answered one fictional check and 130 paired HAL reading requests. All projected messages matched the frozen plan. SAL, tools, retries and additional knowledge were off. The Qwen results were verified from M3.2B-16 submissions. The live adapter was isolated from the default project.

| Configuration | Exact out of 65 | Mean Jaccard | Median time |
|---|---:|---:|---:|
| Qwen 27B without report | 35 (53.85%) | 69.46% | 5.38 s |
| Qwen 27B with report | 35 (53.85%) | 71.00% | 12.16 s |
| GLM-5.4 without report | 24 (36.92%) | 59.92% | 1.10 s |
| GLM-5.4 with report | 28 (43.08%) | 61.74% | 1.24 s |

The report helped ten GLM answers and hurt six. One rejected GLM reply lacked a retained answer and counts as a miss. Native grading on the 64 retained full-report submissions yielded 43.75% exact and 62.71% Jaccard. Bootstrap intervals for the effect of adding reports include zero. Estimated usage including the fictional check was $0.324 at published rates with cache reads. This is a reused diagnostic set with different generation constraints across models.

## GLM compatibility preflight

**M3.2B-18 · 16 December 2026** · [Scope, sources and replay](milestones/M3.2B-18.md). The offline run checked all 130 HAL inputs against the previous guarded schedule. The proposed GLM requests totalled 1,076,640 UTF-8 bytes across 65 matched pairs and eight reports. All message pairs were preserved. No inference, provider latency, GLM token usage or quality score was observed.

Replaying the saved M3.2B-16 Qwen 27B answers reproduced all five result files byte for byte. The three views cover performance, changes by question and uncertainty across reports. Both arms scored 35/65 exact. Mean Jaccard moved from 69.46% to 71.00% and median latency from 5.38 to 12.16 seconds with the report. Eight gains and eight losses cancel in the exact score. The cases are a reused development set. No model ranking follows from this preflight.

## Reading validation and traceability

**M3.2B-17 · 16 December 2026** · [Implementation, replay and remaining work](milestones/M3.2B-17.md). Offline verification on the existing [M3.2B-16 submissions](milestones/M3.2B-16.md), plus three fictional local compatibility calls. No fresh benchmark score. SAL and GLM off.

| Original replies rechecked through HAL | Submitted | Accepted | Wrong count rejected | All options flagged | Previously correct retained |
|---|---:|---:|---:|---:|---:|
| Full report | 65 | 63 | 2 | 5 | 35/35 |
| Question only | 65 | 64 | 1 | 2 | 35/35 |

Flags are a subset of accepted replies. Both full-report count violations and all five all-option submissions were wrong in this sample. Of 30 full-report misses, 23 passed both checks. Do not remove rejected or flagged items from the evaluation denominator. All 130 original replies and grades were retained. No accuracy improvement was measured.

### Evidence review coverage

Revalidated 298 selected letters. The 144 control choices had no source. Of 154 full-report choices, 40 had a lexical candidate, spanning 25 questions. Only 11 questions had candidates for every selection. The other 114 choices had no qualifying location. Of the 40 candidates, 30 corresponded to keyed options and ten to unkeyed ones. Of 114 unresolved selections, 74 were keyed. These observations rule out using a text match or its absence to decide correctness.

Single-line matching located 10 selections. Bounded same-page windows located 31 and the additional long-word comparison for fragmented text located 40. These successive diagnostic counts were measured on the same development cases. The later checks use heuristics for finding passages. No human-labeled passage accuracy, entailment or causal use of evidence was measured.

### Prior timing audit

Matched 130 sequential requests to 130 prompt and generation timing pairs in the dedicated M3.2B-16 Ollama log. The server reported 2.01 seconds to start the model runner. Startup is included in elapsed time where applicable. It is not an extra charge.

| Input | Reported tokens | Evaluated prompt tokens | Prompt time | Generation time | Elapsed |
|---|---:|---:|---:|---:|---:|
| Full report | 300,867 | 93,465 | 1,001.28 s | 83.51 s | 1,097.21 s |
| Control | 19,993 | 17,263 | 198.76 s | 84.81 s | 350.77 s |

First full-report requests had a median 4,580 evaluated prompt tokens and 46.81 seconds of prompt processing. For later requests sharing a report those medians fell to 978 and 10.71 seconds. This is consistent with prefix reuse. The log does not provide authoritative billing, cache reads or cache writes. Other overhead remains unattributed. Preserve report grouping for local reads. Check extraction quality and evidence coverage before considering shorter inputs.

## Report dependence

**M3.2B-16 · 16 December 2026** · [Protocol and repair priorities](milestones/M3.2B-16.md). Two fresh, paired Qwen 27B passes through HAL, one with the complete extracted text and one with the text removed. Same 65 selected CyberSOCEval questions on eight CrowdStrike reports as [M3.2B-15](milestones/M3.2B-15.md). SAL, GLM and additional retrieval disabled. The original 65 predictions form a repeatability check only.

### Paired results

| Measure | Without report | With report | Change |
|---|---:|---:|---:|
| Exact match | 35/65 (53.85%) | 35/65 (53.85%) | 0.00 pp |
| Mean Jaccard | 69.46% | 71.00% | +1.54 pp |
| Pooled choice precision | 99/144 (68.75%) | 104/154 (67.53%) | −1.22 pp |
| Pooled choice recall | 99/121 (81.82%) | 104/121 (85.95%) | +4.13 pp |
| Median elapsed per question | 5.38 s | 12.16 s | 2.26× |
| Total elapsed by arm | 350.771 s | 1,097.205 s | 3.13× |
| Reported input tokens | 19,993 | 300,867 | 15.05× |
| Reported output tokens | 1,075 | 1,034 | −41 |

The [official scorer](https://github.com/meta-llama/PurpleLlama/blob/ecde23d7cf4b21946bdcaed73bb3a8c46c6798b9/CybersecurityBenchmarks/benchmark/crwd_meta/threat_intel_reasoning_benchmark.py#L229-L264) graded all 130 outputs. All were valid. Precision and recall pool letter choices across questions. The full run took 1,448.039 seconds including loop overhead (24 min 8 s). The median first request per report took 48.63 s with the report and 6.12 s without. Later medians were 11.94 and 5.36 s. Only the full arm paid initial model loading. Input counts include possible prefix reuse. No hosted API charges.

### Which answers changed

The two conditions agreed on 35 answer sets, including 27 exact and eight incorrect sets. Reports changed 30 answers. Eight became exact, eight lost exact and 14 changed while remaining wrong. Jaccard increased on 15 questions, declined on 11 and stayed equal on 39. Relative to the key, reports added 12 correct and 23 incorrect selections, and removed seven correct and 18 incorrect selections. The net increase of five correct choices came with five additional incorrect ones.

| Report | Without exact | With exact | Gained | Lost | Jaccard change |
|---|---:|---:|---:|---:|---:|
| csa-240065 | 3/8 | 5/8 | 2 | 0 | +22.92 pp |
| csa-240445 | 6/9 | 4/9 | 1 | 3 | −16.67 pp |
| csit-23111 | 4/8 | 3/8 | 0 | 1 | −13.75 pp |
| csit-23234 | 6/14 | 6/14 | 1 | 1 | +2.98 pp |
| fake-falcon | 5/9 | 5/9 | 2 | 2 | +4.81 pp |
| partyticket | 5/7 | 7/7 | 2 | 0 | +17.86 pp |
| prophet-sharefile | 2/4 | 2/4 | 0 | 0 | 0.00 pp |
| whispergate | 4/6 | 3/6 | 0 | 1 | −5.56 pp |

On 24 single-answer questions, exact matches fell from 15 to 14. On 41 multiple-answer questions they rose from 20 to 21. For 31 questions with a visible numeric instruction, 30 followed the count without reports and 29 with reports. Both arms got 18 of those 31 exactly right.

### Sensitivity to the eight groups

| Change | 95% paired bootstrap | Leave-one-report-out range | Two-sided sign-flip p |
|---|---:|---:|---:|
| Exact | −11.11 to +12.07 pp | −3.51 to +3.57 pp | 1.0000 |
| Mean Jaccard | −7.53 to +10.68 pp | −1.46 to +4.46 pp | 0.7344 |

Both intervals cross zero. The test did not resolve a consistent benefit or establish equivalence. The four groups with reports first gained one exact match overall (15 to 16 of 32). Those with the control first lost one (20 to 19 of 33). The groups cover different reports. All 65 full-report option sets reproduced the earlier run under the same seed. This demonstrates repeatability here, with different seeds and new material still untested.

## CyberSOCEval report reading

**M3.2B-15 · 16 December 2026** · [Protocol, selection and replay](milestones/M3.2B-15.md). One complete pass of modified local Qwen 27B through HAL on 65 selected questions from eight CrowdStrike reports. Text only, structured JSON, no additional knowledge, no SAL or GLM. The [Meta scorer](https://github.com/meta-llama/PurpleLlama/blob/ecde23d7cf4b21946bdcaed73bb3a8c46c6798b9/CybersecurityBenchmarks/benchmark/crwd_meta/threat_intel_reasoning_benchmark.py#L229-L264) graded all 65 replies. The subset, HAL system instruction and output constraint limit comparison to this setup.

### Scores and time

| Measure | Observed | 95% report bootstrap | Leave one report out |
|---|---:|---:|---:|
| Exact set | 35/65 (53.85%) | 44.32–68.25% | 48.28–56.86% |
| Mean Jaccard | 46.15/65 (71.00%) | 64.28–79.90% | 67.50–73.27% |

Exact requires the whole correct set. Jaccard gives partial credit for overlap. Choosing every option on every question would score zero exact and 36.82% mean Jaccard. Both native and all-case denominators were 65. No parse errors, cutoffs or HAL rejections occurred in the structured run.

The complete pass took 1,094.496 seconds (18 min 14.5 s), including the first load. Median 12.14 s, mean 16.84 s, maximum 72.02 s. First question per report median 49.64 s, subsequent median 11.88 s. Input range 2,937–6,769 tokens and output range 9–24. The 300,867 reported input tokens include possible prefix reuse. Output total 1,034. No hosted inference or API fees.

### Error distribution

| Type | N | Exact | Too few choices | Right size | Too many | Picked all |
|---|---:|---:|---:|---:|---:|---:|
| Single answer | 24 | 14 | 0 | 15 | 9 | 4 |
| Multiple, numerical count stated | 31 | 18 | 1 | 29 | 1 | 0 |
| Multiple, other wording | 10 | 3 | 0 | 4 | 6 | 1 |
| Total | 65 | 35 | 1 | 48 | 16 | 5 |

Of the 30 misses, 15 contained all correct choices plus extras, 14 had both extra and missing choices and one omitted choices only. HAL selected 104 of 121 correct options and 50 incorrect options. Pooled choice precision was 67.53% (104/154) and recall 85.95% (104/121). These are additional checks. Meta weights questions equally. A size check alone would miss 13 errors with the right number of letters.

The count check detects “pick”, “select” or “choose” followed by a digit. The model followed 29/31 such requests. The two exceptions were `fdalbatz` and `fcIC51LH`. The 18/31 exact rate (58.06%) compares with a theoretical 9.19% if a uniformly random set of the stated size were chosen, averaging the reciprocal number of possible sets on those questions. Different question mixes prevent inferring a causal benefit from wording.

### Report sensitivity

| Report ID | Exact | Mean Jaccard |
|---|---:|---:|
| csa-240065 | 5/8 | 73.33% |
| csa-240445 | 4/9 | 64.81% |
| csit-23111 | 3/8 | 54.79% |
| csit-23234 | 6/14 | 68.33% |
| fake-falcon | 5/9 | 72.22% |
| partyticket | 7/7 | 100.00% |
| prophet-sharefile | 2/4 | 66.67% |
| whispergate | 3/6 | 72.22% |

The confidence view draws eight whole report IDs with replacement 100,000 times using seed 3215, recomputes each question-weighted score and reports percentile intervals. Omitting the perfect report drops exact to 28/58 (48.28%). With only eight purposefully selected reports, these intervals describe sensitivity to report mix. They cannot establish generalization to other publishers, contamination-free evaluation, answer stability or live operational performance.

### Earlier response format diagnostic

Stopped after 12 completed free-form replies on two reports. A thirteenth in-flight request was cancelled and returned HTTP 500 without a completed reply. Seven completed generations hit the 256-token limit. Meta could parse five replies and scored two exact (40.00%), with 66.67% Jaccard over those five. HAL accepted four. One malformed HAL response still received partial credit upstream.

| Same first 12 questions | HAL accepted | Exact over all 12 | All-case Jaccard | Median |
|---|---:|---:|---:|---:|
| Free-form | 4 | 2/12 | 23.61% | 27.20 s |
| JSON constraint | 12 | 6/12 | 64.17% | 12.16 s |

These are paired observations from the interrupted trial and the beginning of the full run. Each pair had identical prompt hashes and input token counts. The first 12 structured replies already count in the 65 above. The decision to constrain the format followed observed failures. This was exploratory and the order was fixed.

## Confirmation on new report sources

**M3.2B-14 · 16 December 2026** · [Protocol, report generation and next benchmark](milestones/M3.2B-14.md). The last 30 distinct eligible CTIConnect ATA source groups were held out of the earlier runs. Each appeared once per setting with the same modified local 27.3B model, ranking, question and scoring contract. HAL was on. SAL and GLM were off.

### Performance

| Titles | Key supplied | Any hit | Exact | Mean precision | Recall | F1 | Pooled precision |
|---|---:|---:|---:|---:|---:|---:|---:|
| 10 | 18/30 | 16/30 | 7/30 | 35.11% | 53.33% | 40.00% | 16/50 (32.00%) |
| 24 | 23/30 | 18/30 | 9/30 | 41.94% | 60.00% | 46.89% | 18/52 (34.62%) |

The earlier mean precision gain for Top 10 reversed from +7.41 percentage points in development to −6.83 on new sources. The F1 difference went from +6.16 points to −6.89. Keep the two samples separate. On these new reports five keyed IDs fell between ranks 11 and 24. Three became hits with the longer list. Top 10 gained one hit on a report where both lists contained the key. Neither model condition returned a correct ID outside its supplied list.

| Titles | Valid | Median | p90 | Total | Input tokens | Output tokens |
|---|---:|---:|---:|---:|---:|---:|
| 10 | 29/30 | 5.47 s | 8.10 s | 193.17 s | 11,184 | 964 |
| 24 | 28/30 | 6.98 s | 10.94 s | 261.10 s | 16,668 | 1,314 |

Top 10 reduced median latency by 21.5%, total time by 26.0% and reported input tokens by 32.9%. Excluding the first report from both groups gives medians of 5.45 and 6.94 seconds. The 60 calls took 454.31 seconds with $0 in provider fees. The server totals do not separate cache or reasoning usage.

### Distribution and statistical confidence

| Outcome | Top 10 better / tied / worse | Difference favoring Top 10 | Paired 95% interval |
|---|---:|---:|---:|
| Mean precision | 2 / 24 / 4 | −6.83 pp | −15.83 to +0.11 pp |
| Recall | 1 / 26 / 3 | −6.67 pp | −20.00 to +6.67 pp |
| Mean F1 | 2 / 24 / 4 | −6.89 pp | −16.33 to +0.89 pp |
| Exact match | 0 / 28 / 2 | −6.67 pp | −16.67 to 0.00 pp |
| Median time saved per report | 26 / 0 / 4 | +1.77 s | +1.20 to +2.40 s |

Report 10 hit the output cap with Top 10. Reports 16 and 23 hit it with Top 24. All three scored zero. Mean precision on the 27 jointly valid pairs was 8.33 points lower for Top 10. The median of paired savings differs from subtracting the two group medians. Intervals use 100,000 paired report resamples. They cover report variation under this setup and do not account for model rerun variability.

**Decision.** The speed benefit replicated. The quality benefit did not. All quality intervals include zero. Keep Top 24 as the quality reference and Top 10 as a lower-latency option for evaluation. Leave application defaults unchanged. These 95 eligible source groups have all been used. A new task or release is needed for additional independent evidence.

## Shortlist size on 27B

**M3.2B-13 · 16 December 2026** · [Design and replay](milestones/M3.2B-13.md). Each condition ran through HAL once per report on the same 30 CTIConnect ATA questions used in M3.2B-12. We tested the first 5, 10 and 24 labels from the same ranking on the modified 27.3B IQ2_M model only. The comparison uses a new 24-entry control. SAL and GLM stayed off. All 30 control predictions, including the missing prediction after a cutoff, matched their previous values.

| Entries | Expected ID supplied | Any hit | Exact | Mean precision | Recall | F1 | Submitted IDs |
|---|---:|---:|---:|---:|---:|---:|---:|
| 5 | 20 | 16 | 11 | 43.44% | 53.33% | 46.11% | 47 |
| 10 | 24 | 19 | 12 | 49.72% | 63.33% | 53.56% | 61 |
| 24 | 25 | 19 | 9 | 42.31% | 63.33% | 47.40% | 61 |

**Top 10 had the highest mean precision, F1 and exact count.** Compared with 24, precision rose 7.41 percentage points and F1 rose 6.16 points. There were three new exact matches and no lost exact matches. The 19 hits changed composition, with two gains and two losses. Each report has a single keyed ID. The official scorer weights reports equally. Pooling IDs instead gives the same 19 correct out of 61 submitted for both sizes. With top 10, seven hits included extra guesses, down from ten with top 24.

| Entries | Valid | Median | p90 | Total | Input tokens | Output tokens |
|---|---:|---:|---:|---:|---:|---:|
| 5 | 30 | 4.37 s | 7.75 s | 150.33 s | 9,016 | 751 |
| 10 | 30 | 5.25 s | 9.57 s | 177.40 s | 11,028 | 880 |
| 24 | 29 | 7.87 s | 11.38 s | 253.86 s | 16,582 | 1,140 |

| Change | Precision higher / tied / lower | Mean precision change on 29 jointly valid pairs | Faster reports | Median paired saving | Reduction in median latency |
|---|---:|---:|---:|---:|---:|
| 24 → 5 | 5 / 21 / 4 | +1.17 pp | 30/30 | 2.75 s | 44.4% |
| 24 → 10 | 7 / 21 / 2 | +7.66 pp | 26/30 | 2.17 s | 33.3% |

Top 10 reduced total time by 30.1% and reported input tokens by 33.5% versus 24. Top 5 was fastest but missed three additional keys. Excluding the first report from every condition to check loading effects gives medians of 4.35, 5.34 and 7.76 seconds for 5, 10 and 24 respectively. All 90 calls took 581.65 seconds with zero provider charges. The sole cutoff occurred at 24 entries and scored zero. Server totals do not identify uncached input, cache reads and writes or reasoning tokens.

**Decision.** Prefer 10 as the candidate for independent confirmation. Keep defaults unchanged. This is a development result on repeatedly measured public reports. Only nine individual precision scores changed between 24 and 10. The results cannot establish a universal best list length or performance on another model.

## Fresh report retrieval

**M3.2B-12 · 16 December 2026** · [Protocol, diagnosis and verification](milestones/M3.2B-12.md). We compared both local Qwen variants through HAL on the same 30 new CTIConnect ATA report sources. The only prompt change within each model was the content of the knowledge array. SAL was off. The primary comparison is revised ranking versus original ranking on these 30 sources. M3.2B-11 used other reports.

| HAL configuration | Valid | Includes key | Exact | Precision | Recall | F1 | Median | Total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 7B without knowledge | 28 | 2 | 2 | 6.67% | 6.67% | 6.67% | 0.79 s | 32.05 s |
| 7B original | 30 | 11 | 4 | 18.46% | 36.67% | 21.43% | 1.52 s | 55.86 s |
| 7B revised | 30 | 12 | 5 | 24.28% | 40.00% | 27.84% | 1.59 s | 51.93 s |
| Modified 27B without knowledge | 17 | 4 | 2 | 10.00% | 13.33% | 11.11% | 5.06 s | 265.51 s |
| Modified 27B original | 30 | 13 | 6 | 28.53% | 43.33% | 32.17% | 6.75 s | 229.48 s |
| Modified 27B revised | 29 | 19 | 9 | 42.31% | 63.33% | 47.40% | 7.24 s | 242.85 s |

**Reference coverage.** The active directory covered all 30 fresh targets. The original shortlist included 15. The revised ranking retained all 15, recovered all three targets originally ranked below 24 and seven of the 12 with no title overlap. Each model saw identical reference content for a given setting. The official scorer measures predictions separately. No correct prediction with knowledge came from outside a supplied list.

| Ranking and sample | Top 1 | Top 3 | Top 5 | Top 10 | Top 16 | Top 24 |
|---|---:|---:|---:|---:|---:|---:|
| Earlier original | 4 | 6 | 7 | 8 | 9 | 11 |
| Earlier revised | 2 | 6 | 8 | 12 | 17 | 20 |
| Fresh original | 6 | 8 | 9 | 14 | 15 | 15 |
| Fresh revised | 6 | 15 | 20 | 24 | 24 | 25 |

**Effect on individual reports.** With revised ranking the 7B model submitted 60 labels across 30 reports, down from 97. The modified 27B submitted 61, down from 74. Extra guesses still mattered. The modified 27B included the key on 19 reports but supplied additional guesses on ten of those. The [author scorer](../evaluation/vendor/cticonnect/metrics.py) averages per-item values. Every scheduled ID is scored, including failures as empty predictions against nonempty reference sets.

| Original → revised | Mean F1 change | Higher / tied / lower | Exact gained / lost | Both valid | F1 on jointly valid pairs |
|---|---:|---:|---:|---:|---:|
| 7B | +6.41 pp | 8 / 17 / 5 | 2 / 1 | 30 | 21.43% → 27.84% |
| Modified 27B | +15.23 pp | 10 / 16 / 4 | 4 / 1 | 29 | 33.28% → 49.03% |

| HAL configuration | Input tokens | Output tokens | Empty | Invalid ID | Output limit |
|---|---:|---:|---:|---:|---:|
| 7B without knowledge | 6,784 | 904 | 1 | 0 | 1 |
| 7B original | 14,878 | 1,211 | 0 | 0 | 0 |
| 7B revised | 16,314 | 854 | 0 | 0 | 0 |
| Modified 27B without knowledge | 7,052 | 2,305 | 5 | 1 | 7 |
| Modified 27B original | 15,146 | 1,054 | 0 | 0 | 0 |
| Modified 27B revised | 16,582 | 1,140 | 0 | 0 | 1 |

**Time and interpretation.** The 180 sequential requests took 877.76 seconds at $0 in provider fees. The revised ranking added 0.49 seconds to the modified 27B median. Both knowledge settings finished the 27B block faster than no knowledge, where seven lengthy replies hit the output limit. Token counts are server totals. Cache reads, writes, uncached input and reasoning tokens are unknown.

**Next test.** On fresh reports, revised top 10 coverage was 24/30 versus 25/30 at 24. This is a retrospective count. A shorter prompt has not been tested with these models. Compare the shortlist lengths on development data before using further independent sources. Keep the output contract constant. A separate single-label experiment would change the task. This small, public, single-attempt sample supports no claim about unseen models, full reports or general security capability.

## Paired report attribution

**M3.2B-11 · 16 December 2026** · [Protocol, sources and replay](milestones/M3.2B-11.md). The two local Qwen variants each ran through HAL on the same 30 CTIConnect ATA questions, once without knowledge and once with a shortlist of up to 24 Enterprise ATT&CK® titles and IDs. SAL was off. The task is retrospective classification of supplied text. Each question has one keyed ID. The [official scorer](../evaluation/vendor/cticonnect/metrics.py) averaged per-item metrics on 30 IDs per condition. Failed submissions received zero through the explicit empty prediction rule.

| HAL configuration | Valid | Includes key | Exact | Precision | Recall | F1 | Median | Total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 7B | 27 | 1 | 1 | 3.33% | 3.33% | 3.33% | 0.78 s | 31.7 s |
| 7B + titles | 29 | 6 | 2 | 10.03% | 20.00% | 11.94% | 1.54 s | 50.9 s |
| Modified 27B | 24 | 4 | 0 | 5.56% | 13.33% | 7.78% | 3.36 s | 137.0 s |
| Modified 27B + titles | 26 | 11 | 4 | 22.42% | 36.67% | 26.06% | 7.42 s | 246.0 s |

**Where knowledge helped.** The directory contained the keyed ID on 29 reports. The shortlist included it on only 11. With the reference enabled, 27B included the key on all 11 and 7B on six. Neither returned the key on any of the other 19. Seven of the 11 hits on 27B included extra guesses. An exact-set requirement exposes this gap. Coverage was measured after prediction. These associations do not establish that adding the missing titles would solve the other reports.

| Model | F1 change | Higher / tied / lower | Exact gained / lost | Both valid | F1 on jointly valid pairs | Higher / tied / lower |
|---|---:|---:|---:|---:|---:|---:|
| 7B | +8.61 pp | 6 / 23 / 1 | 2 / 1 | 26 | 3.85% → 9.94% | 5 / 20 / 1 |
| Modified 27B | +18.28 pp | 11 / 18 / 1 | 4 / 0 | 22 | 10.61% → 33.26% | 10 / 11 / 1 |

One gain per model came from a previously invalid submission. All four 27B exact gains occurred on jointly valid pairs. Validity refers to the accepted format and provenance. The total number of submitted unique IDs summed per report rose from 39 to 75 for 7B and 48 to 51 for 27B. An identifier can be syntactically valid and unsupported.

| HAL configuration | Input tokens | Output tokens | Empty | Invalid ID | Output limit |
|---|---:|---:|---:|---:|---:|
| 7B | 6,655 | 931 | 0 | 2 | 1 |
| 7B + titles | 14,910 | 966 | 1 | 0 | 0 |
| Modified 27B | 6,923 | 969 | 4 | 1 | 1 |
| Modified 27B + titles | 15,178 | 1,305 | 2 | 0 | 2 |

The pilot took 465.67 seconds for 120 calls. The separate five-source timing run took 98.35 seconds for 20 calls, implying a rough 590-second pilot estimate. Both phases together took 9 minutes 24 seconds of measured run time with $0 provider fees. Tokens are Ollama totals. Uncached input, cache reads and writes, and reasoning token counts are unknown. Conditions alternate order within each model. The first 27B pilot call could reuse the loaded timing model. Do not generalize timings to other context lengths or machines.

**Decision.** Keep defaults unchanged. Measure title coverage and extra guesses separately on fresh sources before considering deployment. Public questions, 30 source IDs, single attempts, an adapted output contract and a modified 27B model limit generalization. This comparison does not isolate the effect of HAL, validate explanations or measure operational performance.

## Cybersecurity score guide

**M3.2B-10 · 16 December 2026** · [Research, pinned scorers and proposed next study](milestones/M3.2B-10.md). No new model results. The examples below use hypothetical numbers. Retain the author’s scorer for each task. Keep Odyssey's operational measures under separate headings.

| Question | Appropriate measure | What the number means |
|---|---|---|
| Did we assign the supported labels? | [CTIConnect ATA](milestones/M3.2B-10.md#1-report-attribution) | Given two expected labels and three proposed including both correct, precision is 2/3, recall 1, F1 0.80 and exact set match 0. Report mean per-case F1 and exact match separately. |
| How often do we raise false alarms? | [SecAlertBench RQ1](milestones/M3.2B-10.md#2-alert-triage) | FPR = FP / (FP + TN), the share of classified negatives escalated incorrectly. Recall = TP / (TP + FN), the share of classified positives found. Precision = TP / (TP + FP), the share of positive decisions that are correct. Publish coverage by class. |
| Did the model select the right report facts? | [CyberSOCEval](milestones/M3.2B-10.md#3-reading-whole-security-reports) | Exact requires all and only the keyed options. Jaccard rewards overlap, with extra and missed options enlarging the union. Neither validates free-text citations. |
| Did retrieval surface the expected reference? | [SENTINEL-QA](milestones/M3.2B-10.md#4-knowledge-retrieval) | One gold chunk among three gives Hit@3 = 1 and P@3 = 1/3. Neither establishes that the answer used it correctly. |
| Did an investigation demonstrate the required findings? | [Spotlight](milestones/M3.2B-10.md#5-investigation-quality) | Fraction of eligible checkpoints credited per report. Freeze the independent grader and report exclusions. |
| Does the model know the terminology? | [CTI-MCQ or CyberMetric](milestones/M3.2B-10.md#6-knowledge-controls) | Share of correct choices under the specified response parser, retry rules and denominator. No incident handling or retrieval claim. |

**Why the denominator matters.** Suppose 100 scheduled questions yield 90 scored predictions and 72 exact matches. The valid-only rate is 80%, coverage is 90% and the all-scheduled exact rate is 72%. Keep the official result untouched and name its denominator. On paired arms show gains, losses and ties on all scheduled IDs, then separate format recovery from changes on jointly valid replies. Never silently turn a failed reply into a benign verdict.

**Why class balance matters.** At 1% prevalence across 10,000 alerts, 90% recall and 2% FPR give 90 correct escalations, 10 missed positives and 198 false alarms. Only 31.25% of 288 escalations are correct. The same rates on an even split yield about 97.8% precision. This arithmetic assumes complete classification and unchanged class-conditional rates. It is not a forecast of field performance.

HotpotQA below remains a regression check. The new shortlist supersedes earlier proposals for the next domain evaluation. No cross-task average or leaderboard equivalence is implied.

## Paired local Qwen comparison

**16 December 2026 · M3.2B-9** · [Protocol, model pins and reproduction](milestones/M3.2B-9.md). Each condition ran once on the same 30 public HotpotQA distractor development questions. The shared instructions asked for a short answer and a complete set of supporting sentences. Only HAL supplied reviewed knowledge and checked the draft through Odyssey. SAL was off. The pinned [official evaluator](../evaluation/vendor/hotpotqa/hotpot_evaluate_v1.py) scored all 30 IDs in each condition.

| Condition | Valid | Answer exact | Answer F1 | Evidence exact | Evidence F1 | Joint exact | Joint F1 |
|---|---:|---:|---:|---:|---:|---:|---:|
| 7B standalone | 25/30 | 18/30 (60.00%) | 64.33% | 3/30 (10.00%) | 44.16% | 2/30 (6.67%) | 32.04% |
| 7B HAL + knowledge | 30/30 | 19/30 (63.33%) | 72.19% | 4/30 (13.33%) | 45.41% | 3/30 (10.00%) | 31.53% |
| 27B standalone | 30/30 | 25/30 (83.33%) | 86.42% | 19/30 (63.33%) | 86.40% | 17/30 (56.67%) | 75.27% |
| 27B HAL + knowledge | 30/30 | 25/30 (83.33%) | 86.70% | 17/30 (56.67%) | 83.74% | 16/30 (53.33%) | 73.82% |

Exact answer scoring uses upstream normalization. Exact evidence requires the complete set of title and sentence offsets. Joint exact match requires both on the same question. F1 gives partial credit. Missing predictions score zero on both components. Structural validity measures whether a reply can be scored, independently of correctness.

### Paired results

Counts compare HAL with standalone for each model. One changed exact match moves the percentage by 3.33 points.

| Model | Measure | Gained | Lost | Both exact | Neither exact |
|---|---|---:|---:|---:|---:|
| 7B | Answer | 3 | 2 | 16 | 9 |
| 7B | Evidence | 1 | 0 | 3 | 26 |
| 7B | Joint | 1 | 0 | 2 | 27 |
| 27B | Answer | 0 | 0 | 25 | 5 |
| 27B | Evidence | 0 | 2 | 17 | 11 |
| 27B | Joint | 0 | 1 | 16 | 13 |

**7B.** The five standalone responses at positions 2, 6, 7, 8 and 9 failed the answer and citation contract despite normal completion. Each logged a generic invalid response, so the exact field and any potentially correct answer inside a rejected response are unknown. HAL gained answers on 2, 8 and 9. On the 25 questions valid in both arms, 18 standalone answers and 16 HAL answers were exact. This conditional view explains the net gain and is subject to selection bias. Retain all 30 for official scoring.

One lost match used a longer form of a name (15). The other changed a height from 850 m to 1,500 ft (19). The one added joint match (30) came from including a missing second citation. Joint F1 decreased by about half a percentage point even though joint exact count rose by one. All 30 new 7B HAL request hashes and exported predictions matched the earlier pilot.

**27B.** Both arms matched the same 25 answers. On question 11, the answer remained Emilia Fox but HAL changed the first film citation from sentence 1 to 0, losing a joint match. On question 25, HAL added a sentence absent from the reference set, losing an exact evidence match. Gold overlap alone cannot decide whether a different sentence is defensible.

### Inference cost

| Condition | Input tokens | Output tokens | Median | p95 | Sum of case durations |
|---|---:|---:|---:|---:|---:|
| 7B standalone | 53,257 | 607 | 4.971 s | 8.157 s | 158.911 s |
| 7B HAL + knowledge | 117,577 | 621 | 5.314 s | 8.648 s | 171.270 s |
| 27B standalone | 53,226 | 888 | 20.191 s | 27.747 s | 619.183 s |
| 27B HAL + knowledge | 117,336 | 734 | 41.996 s | 50.584 s | 1281.130 s |

120 sequential benchmark calls took about 37 minutes. The two references added 2,144 input tokens per 7B request and 2,137 per 27B request on average. The provider reported 341,396 input and 2,850 output tokens overall. Cache, uncached and reasoning breakdowns are unavailable in the retained audit. Timings include model loading and cache effects. Provider spend was $0. Electricity and hardware costs are unmeasured.

**Interpretation.** The 27B installation had the strongest joint results here. The 7B installation was faster and returned more usable replies with knowledge enabled. Neither comparison shows a clear general reasoning advantage for the current two references. This small, previously seen development sample offers no clean separation of model size, compression, contextual guidance and validation effects. A fresh paired comparison isolating each reference would help determine whether the extra context earns its cost.

## Local HAL reader pilot

**16 December 2026 · M3.2B-8** · [Frozen protocol and reproduction](milestones/M3.2B-8.md). One local Qwen2.5 7B Instruct Q4_K_M model, HAL, native knowledge and the reviewed terminology skill. One attempt on each of 30 public HotpotQA distractor development questions. The [official v1 scorer](../evaluation/vendor/hotpotqa/hotpot_evaluate_v1.py) supplied all 12 metrics.

| Component | Exact | Exact match | Precision | Recall | F1 |
|---|---:|---:|---:|---:|---:|
| Answer | 19/30 | 63.33% | 74.17% | 71.67% | 72.19% |
| Supporting sentences | 4/30 | 13.33% | 60.00% | 38.94% | 45.41% |
| Joint | 3/30 | 10.00% | 43.33% | 27.00% | 31.53% |

Exact answer match uses upstream normalization. Exact support requires the full set of title and sentence-index pairs. Joint exact match requires both on the same question. F1 gives partial credit and is averaged over questions. It is not the fraction of fully correct responses.

| Answer | Exact support | Inexact support |
|---|---:|---:|
| Exact | 3 | 16 |
| Inexact | 1 | 10 |

Of 19 exact answers, 11 had partial evidence overlap and five had none. Across all 30, ten predictions omitted facts with no extra citations, 16 both omitted facts and added other citations, and four matched exactly. Fourteen predictions cited just one sentence, while every reference set contained at least two. This suggests checking both evidence completeness and sentence selection. A sentence absent from the reference set could still provide valid alternative support. A human review is needed to distinguish these cases.

All 30 requests included the two verified references. All replies were accepted structurally. No SAL or MCP activity, retries or truncation were observed. Perfect and empty scoring controls returned 1 and 0 respectively for each metric. Rescoring the saved predictions one at a time reproduced all 12 aggregate values within 1e-12. No selected reference pointer was out of bounds.

- 117,577 reported input and 621 output tokens, with 3,285–4,986 input tokens per case. Cache, uncached and reasoning breakdowns are unknown.
- Sequential case durations totaled 167.630 seconds. Median 5.158 seconds, nearest-rank p95 8.456 seconds, maximum 14.441 seconds including cold start. Local provider fees were $0.
- This is a small, public, harness-adapted development sample. Each question moves an exact-match percentage by 3.33 points. No inference about SAL, the incremental effect of knowledge, an unassisted model, unseen cases, security tasks or a public leaderboard follows from this single configuration.

## HotpotQA offline verification

**16 December 2026 · M3.2B-7** · [Procedure and caveats](milestones/M3.2B-7.md). HotpotQA was selected first for its executable [official v1 scorer](https://github.com/hotpotqa/hotpot/blob/3635853403a8735609ee997664e1528f4480762a/hotpot_evaluate_v1.py). The following values are expected outputs for seven intentionally mixed fictional examples. The five structurally accepted answers include deliberately wrong predictions. Both absent predictions stay in the denominator.

| Official component | Exact match | Precision | Recall | F1 |
|---|---:|---:|---:|---:|
| Answer | 2/7 | 3/7 | 5/14 | 8/21 |
| Supporting facts | 2/7 | 11/21 | 1/2 | 52/105 |
| Joint | 1/7 | 8/21 | 2/7 | 47/147 |

All 12 measurements matched the fixed arithmetic checks. On separate perfect and empty submissions every metric was 1 and 0 respectively. Answers-only and facts-only submissions earned all four scores for their present component and zeros elsewhere. Prescribed outputs cannot measure model performance.

A separate **gold replay** used every public development row to check input projection and export. The exact answers were copied directly outside the harness. Exact answer matches were 7,405/7,405. Answer F1 was 7,403/7,405 because two gold strings normalize to zero tokens. Evidence and joint exact matches were 7,404/7,405 because one gold location is unreachable. These numbers characterize data and scorer behavior only. Neither replay nor the synthetic probes establish real-model accuracy, evidence use or knowledge benefit.

## 2026-12-16 · M3.2B-6 offline regression baseline

[Verification results and procedure](milestones/M3.2B-6.md) record 18 of 18 passing synthetic primary attempts, nine empty-knowledge controls and nine hidden-label changes. Removing the knowledge pack and skill left all nine deterministic drafts identical. This measures delivery and validation mechanics. The effect on an actual reader is unknown. The primary offline profile uses the native pack **and** the terminology skill. The native-only C1 arm below remains an earlier proposal.

## 2026-12-16 · M3.2B-5 score guide

**Start with a paired comparison on independently labeled fictional captures.** The public shortlist is ContractNLI for decisions and evidence, CyberMetric for knowledge subject to permission, and HotpotQA distractor as backup. See the [decision, candidate evidence, sample sizes and costs](milestones/M3.2B-5.md) and [implementation gaps](contracts/EVALUATION.md#proposed-requirements-for-m32b-6). This qualification supersedes the earlier candidate ranking. All previous measurements below the M3.2B-4 heading are historical. No benchmark was run for M3.2B-5.

The question for the owner is how often a scheduled task produces a correct answer supported by the supplied evidence. A system can improve its accuracy among accepted answers by rejecting difficult cases. Show completion, errors and support alongside accuracy. A public benchmark's own score belongs in a separate column.

### One hypothetical set of 100 attempts

The table shows final outcomes. “Other” includes failures, rejections, malformed outputs and labels outside the vocabulary. “Inconclusive” is a permitted explicit answer.

| Independent gold | Positive | Negative | Inconclusive | Other | Total |
|---|---:|---:|---:|---:|---:|
| Positive | 28 | 2 | 2 | 8 | 40 |
| Negative | 2 | 30 | 2 | 6 | 40 |
| Inconclusive | 0 | 0 | 14 | 6 | 20 |
| Total | 30 | 32 | 18 | 20 | 100 |

[scoreCase and computeConditionMetrics](../src/evaluation/metrics.ts) operate on recorded results. The proposed all-attempt measures below use the complete schedule, including any missing records. The example assumes all 100 records exist.

| Question | Calculation | Status |
|---|---|---|
| Did we get an allowed label? | 80 / 100 = **80% completion** | v1 `completionRate` |
| How often was an answered case correct? | (28 + 30 + 14) / 80 = **90%** | v1 `labelAccuracy` |
| How often did a scheduled attempt get the label right? | 72 / 100 = **72%** | Proposed all-attempt accuracy |
| How often did the system explicitly abstain? | 18 / 100 = **18%**, or 18 / 80 = 22.5% among answers | Proposed. Keep the 20 other outcomes separate |
| When gold requires uncertainty, how often does the system say so? | 14 / 20 = **70%**. Of the 18 inconclusive answers, 14 / 18 = 77.8% match gold | Proposed label-level measures. Check reasons separately |
| How often did it take a definite position? | (30 + 32) / 100 = **62% coverage** | Proposed selective coverage across all cases |
| How often was that position correct? | (28 + 30) / 62 = **93.5% selective accuracy** | Proposed. Pair with coverage to expose selective avoidance |

A justified inconclusive answer can earn full credit. An explicit inconclusive on answerable evidence is a miss. An out-of-vocabulary label can produce status `undetermined`, which is distinct from a valid inconclusive. The [runner](../src/evaluation/runner.ts) also records rejected, failed and unparseable cases. Preserve those causes separately.

### The same 100 attempts as a binary question

Only the first two gold rows are applicable. There are 28 true positives, 2 false positives, 30 true negatives and 2 false negatives. The remaining 18 applicable attempts have no binary decision. The 20 inconclusive gold cases are outside v1 binary counts even if a model incorrectly makes a definite prediction on one.

| Measure | Formula and hypothetical value | How to read it |
|---|---|---|
| Precision | TP / (TP + FP) = 28 / 30 = 93.3% | Of applicable cases called positive, how many were positive? |
| Recall | TP / applicable positives = 28 / 40 = 70% | Misses include ten positive cases with no binary decision |
| Specificity | TN / applicable negatives = 30 / 40 = 75% | Eight negatives had no binary decision |
| False positives per applicable negative | FP / 40 = 5% | Proposed operational false-alarm rate. Here 1 − specificity = 25% also includes the eight missing decisions |
| False-positive rate among decided negatives by gold | FP / (FP + TN) = 2 / 32 = 6.25% | Different denominator. Report it explicitly |
| F1 | 2PR / (P + R) = 0.80 using unrounded v1 precision and recall | Harmonic mean. A reported 0.79 F1 alone gives no percentage of cases answered correctly |

The formula 2TP / (2TP + FP + FN) would drop missed positives without a decision in this example. Use the actual v1 recall. The private helpers `ratio` and `f1Score` in [metrics.ts](../src/evaluation/metrics.ts) return `null` for undefined ratios, including a zero precision-plus-recall denominator. The implementation defaults empty completion to 0. Reject an empty experiment before interpretation. Report undefined strata, denominators and exclusions. Micro scores pool counts before computing the metric. Macro scores give each defined class, hypothesis or group equal weight. Declare that unit and how undefined scores are treated. Weighted macro scores need published weights.

### How to grade support

**Implemented today.** The [baseline parser](../src/evaluation/baseline.ts) and [runner](../src/evaluation/runner.ts) extract citation IDs. A/B check membership in supplied source IDs. C/D/E check run evidence IDs after harness processing. A/B deduplicate within each citation list, C/D/E across both. The [condition summary](../src/evaluation/report.ts) exposes selected aggregates. In [computeConditionMetrics](../src/evaluation/metrics.ts), `evidenceAttributionRate` is valid IDs / cited IDs, including recorded citations on rejected drafts. `unsupportedConclusionRate` counts binary-applicable determinate outcomes with zero valid IDs divided by all such determinate outcomes. An existing ID can refer to an irrelevant passage. Domain checks add constraints, but this summary cannot establish semantic support.

**Proposed primary measure.** Count one success per scheduled case, arm and repeat only when the delivered result passes every test below. Divide by all scheduled attempts in that arm. Give zero to missing, malformed, rejected, timed-out or refused outputs. If 60 of the 72 correct labels in the example meet all support requirements, the result is **60/100 = 60%**. A missing audit trail blocks certification of the study. It cannot be silently counted as evidence.

1. **Decision.** The delivered label matches the independent gold and the statement stays within the question. A finding of no supported suspicion provides no assurance of safety.
2. **Traceability.** Each cited ID resolves to an original supplied artifact. A common crosswalk must let a reviewer locate the relevant content for either arm. Grade both at the finest common resolution. No invented IDs, and no points for citing a pack instead of original facts.
3. **Support.** Every material factual assertion follows from the indicated evidence, with the right direction. Report supported material claims / all material claims as a separate diagnostic. Empty responses have no defined claim fraction and cannot pass.
4. **Completeness.** Require at least one independently specified sufficient set, including necessary counterevidence and limitations. A correct label with an omitted decisive contradiction fails. On insufficient evidence, require the correct inconclusive label, a specific reason, available evidence where applicable, and no invented evidence for an absent fact. An irrelevant generic refusal fails.

Two independent reviewers receive normalized answers and original evidence with arm, model, order and validator outcome masked. Freeze their rubric and gold before scoring. Randomize item order and keep paired answers apart. Record initial votes, reasons and agreement. A third reviewer resolves conflicts blind. Preserve original ratings and document any unblinding risk from response style.

### Published scores and local variants

Higher is better unless stated. These definitions belong to the cited work. No external scorer is part of v1. Where upstream failure rules, tie handling or invalid outputs are unknown, report that gap. The local all-attempt convention cannot silently replace a published scorer.

- **[ContractNLI §4.2](https://aclanthology.org/2021.findings-emnlp.164.pdf).** Accuracy is correct relations / pairs. For contradiction and entailment, compute one-vs-rest F1 from class precision and recall. Pool over documents within each hypothesis, then average over hypotheses. For evidence the paper reports mean average precision micro-averaged over labels, plus precision at 80% recall micro-averaged over documents and labels. Average precision rewards placing relevant spans early, accumulating precision at recall increments. P@R80 asks how much of the selected text is relevant at that recall. [No-mention pairs](https://stanfordnlp.github.io/contract-nli/) have no evidence target. Match the paper's ranking, eligibility and aggregation before comparing. Local complete-set success is a separate binary endpoint. A model can earn span credit despite a wrong verdict. Exact missing-output rules unknown.
- **[HotpotQA v1](https://github.com/hotpotqa/hotpot/blob/master/hotpot_evaluate_v1.py).** Per question, score normalized answer exact match and token-overlap F1. For evidence use sets of title/sentence pairs, exact equality or overlap F1. Joint EM requires both exact. Joint precision multiplies answer and fact precisions, joint recall multiplies recalls, then joint F1 takes their harmonic mean. Average over all reference questions. Missing predictions for a component earn zero there and on joint credit. Partial overlap earns F1 credit. Fixed predictions and scorer need no model judge.
- **[FEVER shared task](https://fever.ai/2018/task.html).** Strict score is claims with correct label and a complete acceptable evidence set in the first five sentences / all claims. Insufficient-information cases need only the label. Fragmentary evidence loses strict credit. Separate evidence and label scores can diagnose why. Verify the [scorer](https://github.com/sheffieldnlp/fever-scorer) input contract before handling missing rows. Supplying oracle evidence changes the experiment.
- **[CyberMetric v2](https://arxiv.org/html/2402.07688v2) and [SECURE v4](https://arxiv.org/html/2405.20441v4).** Correct extracted choices or Boolean judgments / questions, no partial credit. Match parsing, including requested answer tags. Treat a malformed reply as a local miss. Published malformed handling remains unknown. SECURE RERT uses a longest-common-subsequence text-overlap measure (ROUGE-L), sensitive to wording. CPST reports deviation from target scores, lower is better. Verify the exact implementation before quoting a comparable result. A local mean absolute error would sum absolute deviations and divide by valid predictions, with completion reported separately.
- **[SENTINEL-QA §3.3](https://www.mdpi.com/2078-2489/17/8/790).** For each judge, divide claims consistent with the reference or supported by retrieved context by the number of sentence-level factual claims. Average across judges per item and across items. Grounding is undefined without retrieval. With no factual claim both rubrics return 1.0 where defined. The authors report checking that this did not drive their results. Judge identity, variability and retrieval matter. A local policy that penalizes vacuous answers changes the score.
- **[GSM8K checker](https://github.com/openai/grade-school-math/blob/master/grade_school_math/dataset.py).** Match the extracted final numeric string after `####` to the reference, with the checker's normalization. Correct / problems gives answer accuracy. A missing numeric prediction fails against a valid reference. No process credit. For [PhiUSIIL](https://archive.ics.uci.edu/dataset/967/phiusiil+phishing+url+dataset), any locally defined split and classifier metrics need their own baseline and explicit positive encoding.

A published result can serve as a direct protocol comparison only with the same task, revision, cases, split, available evidence, label mapping, output cleanup, metric and scorer. Match submission rules for official test claims. To attribute a difference to Odyssey, also hold model revision, context opportunity, sampling, output limit, attempts, retries and judging fixed. Declare the treatment explicitly. A paper's trained model, prompted model, retrieval pipeline and verifier-assisted solver are distinct systems. A modified subset, supplied context, new failure rule or additional judge creates a local result. Public exposure during training remains unknown.

### Stability, probability and cost

- **Uncertainty.** With three positive fixtures, going from one to two detected moves recall from 33.3% to 66.7%, a 33.3 percentage point increase using unrounded values. From 60% to 66% is +6 points or +10% relative. Use paired differences and group-level intervals as in the [pilot design](milestones/M3.2B-5.md). Repeats share a case and label. They cannot substitute for independent groups.
- **Stability.** v1 `repeatStability` divides cases whose answered labels all match by cases with at least two answered repeats. Two equal labels and a timeout can look perfectly stable. Also report the fraction of all repeated cases with every scheduled repeat answered identically, plus status transitions. Stable errors remain errors. SAL agreement uses reviewed cases with both labels present. Agreement can reflect shared mistakes.
- **Calibration.** Require a probability p for a prespecified binary event and an independently observed y in {0,1}. Average (p − y)² for Brier and −[y ln p + (1 − y) ln(1 − p)] for log loss, lower is better. Hypothetically p = 0.8 and y = 1 contribute 0.04 and about 0.223 nats. A certain wrong forecast gives infinite log loss unless a disclosed clipping rule applies. Evaluate reliability with enough outcomes per probability range and compare with a prevalence baseline. Neither score is implemented here. Ranking points, verbal confidence, rule verdicts and model agreement supply no calibrated probability.
- **Usage and time.** [Aggregate logic](../src/evaluation/metrics.ts) sums reported input, output and reasoning fields where present. Even a provider-reported row can lack a field. Show per-field coverage and mark missing totals unknown or partial. Synthetic tokens cannot establish spending. Duration totals and means are recorded. Propose median and p95 from individual attempt durations, including failures and retries, plus elapsed wall time and separate human review time.
- **Cost.** Reconcile adapter requests with actual transport attempts, including retry and SAL charges. Sum billed quantities × applicable rates for uncached input, cache reads and writes, output, separately billed reasoning and fees. Avoid double counting cached input or reasoning already included in output. Divide total cost by all attempts and separately by correct supported answers. Hypothetically $9 over 100 attempts and 60 supported successes gives $0.09 and $0.15 respectively. Zero successes leaves the second ratio undefined. Unknown billing leaves full cost unknown. See the [worksheet](milestones/M3.2B-5.md#hypothetical-cost-worksheet).

## M3.2B-4 integration checks

[Verification record](milestones/M3.2B-4.md) documents the two loopback reads per synthetic run, calculation checks, selection isolation and experimental limitations. These checks yield no model performance estimate.

## Current evidence

First live M1 smoke runs with Z.AI `glm-5.4` (`zai-coding` profile) have been executed on a synthetic chat turn and `fixtures/m0-cve/case-01-affected` (recorded below). No multi-case real-LLM benchmark, development token baseline or controlled full-vs-selective context comparison has been run yet. No token savings are established. Since M3.2B-3 the offline evaluation foundation (`src/evaluation/`, [EVALUATION](contracts/EVALUATION.md)) can compare conditions A–E on a labeled dataset, but it has only been exercised with the deterministic mock adapter — a mechanics check, not a model measurement — so no real-model evaluation result exists. Missing provider token counts remain **unknown** (`null`), never zero.

The TypeScript/Bun/SQLite M0 offline harness is runtime-verified on `bun` 1.4.4 (macOS darwin) with zero third-party packages; see [STATUS](STATUS.md) and the M0 baseline record below. Mock-adapter execution measures offline architectural plumbing and determinism only — never LLM research accuracy or token efficiency. Real-model comparison scope remains in [ROADMAP](ROADMAP.md) → M1.

## Assessment quality — separate from efficiency

| Quality dimension | Observable evaluation requirement |
|---|---|
| Correctness and support | Synthetic ground truth, relevant original citations, supporting/contradictory evidence and required domain verification, not merely valid JSON/IDs |
| Uncertainty and completeness | Missing/omitted prerequisites, justified unknowns, objective coverage and no unsupported certainty; false positives/negatives only where ground truth exists |
| Reproducibility | Immutable fixture hashes, pinned rules/configuration, environment/conditions and repeatable outcomes |
| Authorization and isolation | Denied access/capabilities, cross-mission references/context/resume and no unauthorized disclosure |
| Failure handling | Explicit failed/partial/suspended/cancelled outcomes, atomic persistence and honest checkpoint/resumption status |

M0 acceptance is authoritative in [m0-cve](missions/m0-cve.md), not a second checklist here. A mock checks architectural behavior, not LLM research accuracy. Keep severity, certainty and exploitability separate under [EVIDENCE](contracts/EVIDENCE.md).

## Resource efficiency

Measure input/uncached input, cache reads/writes, output and reasoning tokens where available, model invocations, tool operations, redundant operations, execution time and total cost where measurable. Include all operations/retries/reviews and aggregate mission sessions. Report raw metric sources, overlap semantics and unknown fields. Do not equate missing billing/usage with zero.

Research hypotheses, untested: selective context may reduce cumulative input at comparable quality; structured evidence may improve traceability/reduce duplicate work; independent review may improve accuracy at additional cost. No mandatory percentage saving or superiority over OpenCode, ARTEX or other systems without reproducible evidence.

## Development context experiment

When reliable existing telemetry is available:

1. Identify a fixed task, immutable input snapshot (Git revision when available; otherwise file hashes), model/provider version, reasoning setting, tools, instructions and starting session state.
2. Compare an explicitly recorded baseline retrieval procedure with selective initialization on the same task and snapshot, using separate equivalent sessions. Do not assume a baseline was measured or deliberately ingest sensitive/unrelated content.
3. Record run IDs, date, exact procedure, retrieved paths/ranges, request count including retries, tool calls, elapsed time and correctness/acceptance results. Disclose run order and cache warm/cold state; repeat comparable runs before drawing conclusions.
4. Record provider/harness-reported uncached input, cached input reads, cache writes, output and reasoning tokens **where available**, including the metric source and whether categories overlap. Preserve raw totals; do not double-count cache or reasoning categories already included in totals. Missing fields remain unknown. Label any local tokenizer estimate separately with its method/version; word or character counts are not token measurements.
5. Compare cumulative usage across all requests, not only the final prompt. Report both absolute totals and any computed difference, cache effects, quality differences and limitations. Do not claim savings without comparable measurements or trade correctness for smaller context.

Store only non-sensitive measurement records. Use existing tools; do not install telemetry dependencies merely to populate this document.

## Product measurements

### M0 offline deterministic harness baseline (2026-12-12)

- **Environment:** macOS (`darwin`), `bun` 1.4.4 (`bun check`, `bun test`, built-in `bun:sqlite`), zero third-party dependencies, no Git baseline (51 synthetic fixtures under `fixtures/m0-cve/` pinned by SHA-256 and byte length in `test/discovery/fixtures.test.ts`).
- **Commands and observed results:**
  - `bun run check`: `✓ No type errors in 44 files [7.89ms]` (exit 0).
  - `bun run test`: `91 pass, 0 fail, 1402 expect() calls` across 12 test files `[266.00ms]` (exit 0), including all 17 M0 acceptance cases and fresh-process CLI tests (`Bun.spawnSync`).
- **Context/token accounting metrics:** Local estimator method `utf8-bytes-div4-ceil-v1` (explicitly labeled estimate, not exact tokenizer counts). Provider token counts (`providerInputTokens`, `providerOutputTokens`, cached reads/writes, reasoning tokens) are `null` (`unknown`) because M0 uses the synthetic `MockHalAdapter` exclusively.
- **Limitations:** Offline synthetic mock run only; no real LLM provider, no real token cost, no controlled context-saving comparison, and no warm/cold provider cache evaluation.

### M1 offline provider/conversation/accounting verification (2026-12-12)

- **Environment:** macOS (`darwin`), `bun` 1.4.4, zero third-party dependencies, offline `bunfig.toml` network preload (`test/helpers/no-network.ts`).
- **Commands and observed results:**
  - `bun run check`: `✓ No type errors in 59 files [11.40ms]` (exit 0).
  - `bun run test`: `114 pass, 0 fail, 1642 expect() calls` across 17 test files `[331.00ms]` (exit 0), covering all 17 M0 cases plus M1 provider codecs/SSE/retries, CHANDRA egress/attribution gates, AE-35 conversation compilation, MONOLITH legacy schema migration and offline end-to-end CLI workflows (`zai-coding` and `openai` profiles with injected fake transport/env).
- **Limitations:** Strictly offline fake-transport verification only; **no live LLM API call, real provider latency/cost measurement, or real-model quality/context comparison has been run yet**. Append live measurements below once an operator API key is configured.

### M1 live provider smoke runs — Z.AI GLM Coding Plan (`glm-5.4`, 2026-12-12)

- **Environment:** macOS (`darwin`), `bun` 1.4.4, profile `zai-coding` (`hal-provider:openai-compatible:zai-coding`, endpoint `https://api.z.ai/api/coding/paas/v4`, model `glm-5.4`, operator-supplied local env key; no secrets stored).
- **Overlap semantics (provider-reported):** `openai: input includes cacheRead; output includes reasoning`.
- **Observed runs (non-sensitive synthetic fixtures & chat only):**
  1. **Streaming chat (`mission=general`, `conv_03feddf1059e089efebb41f6`):** 1 request, HTTP 200, streamed `true`, latency `1627 ms`; AE-35 estimate `est_in=103`, `est_out=215` (`utf8-bytes-div4-ceil-v1`); provider tokens `input=76` (`uncached=76`, `cache_read=0`, `cache_write=null`), `output=412` (`reasoning=310`).
  2. **Synthetic CVE Case 1 — pre-prompt-fix (`mission=m1-demo`, `run_8bddb1b449f656690b809e89`, `fixtures/m0-cve/case-01-affected`):** 1 request, HTTP 200, latency `38973 ms`; AE-35 estimate `est_in=1085`, `est_out=1301`; provider tokens `input=2266` (`uncached=2266`, `cache_read=0`, `cache_write=null`), `output=4605` (`reasoning=2221`). Outcome: `failed` at CHANDRA Stage 2 (`invalid-draft-field`: model emitted an object in `environmentalConditions`, which requires `string[]`). Exposed usage-aggregation double-counting and `null` poisoning by local compile records (fixed in `src/ae35/usage.ts`) and missing `string[]`/citation hints (fixed in `src/hal/provider/prompt.ts` and `src/discovery/cve-applicability/capability.ts`).
  3. **Synthetic CVE Case 1 — post-fix (`mission=m1-demo`, `run_5b69bb99904312e71b677576`, `fixtures/m0-cve/case-01-affected`, `res_21bef8e99c2beeb1d3aa9bd7`):** 1 request, HTTP 200, latency `43439 ms`; AE-35 estimate `est_in=1085` (instructions `236`, required `536`, selected `849`), `est_out=1055`; provider tokens `input=2873` (`uncached=2873`, `cache_read=0`, `cache_write=null`), `output=5248` (`reasoning=3530`). Outcome: `completed` — accepted `affected` claim passing both CHANDRA Stage 2/5 and DISCOVERY Stage 3 exact-citation validation (all 10 required citations, zero irrelevant citations).
- **Limitations:** Single synthetic case (`case-01-affected`) and single chat turn only; cold cache (`cache_read=0`), single model (`glm-5.4`), no retries triggered, no full-vs-selective context comparison, and no cost calculation. Note the observed gap between the local `utf8-bytes-div4-ceil-v1` estimate (`1085`) and provider-reported input tokens (`2873`, which includes the system prompt schema and real tokenizer overhead).

### M2.5 + M3.1A offline consolidation and reasoning contracts verification (2026-12-14)

- **Environment:** macOS (`darwin`), `bun` 1.4.4, zero third-party dependencies, offline `bunfig.toml` network preload (`test/helpers/no-network.ts`), local Git baseline `121804b` (`main`, zero remotes).
- **Commands and observed results:**
  - M2 baseline (`121804b`, pre-M3.1A): `bun run check` -> `✓ No type errors in 102 files [14.13ms]`; `bun run test` -> `240 pass, 0 fail, 2475 expect() calls` across `29` files `[764.00ms]`.
  - Post-M3.1A (final, including the `runtimeVerified` trust-stamp fix): `bun run check` -> `✓ No type errors in 106 files [15.86ms]`; `bun run test` -> `257 pass, 0 fail, 2622 expect() calls` across `31` files `[778.00ms]` (adds `test/contracts/reasoning.test.ts` and `test/chandra/reasoning-attribution.test.ts`, 17 new tests / 147 new assertions).
- **Limitations:** Pure offline contract, validation and security-boundary verification only; zero LLM inference calls (`llmCallsUsed = 0`), no live provider benchmarks, and no statistical calibration or mathematical runtime measurements yet (deferred to M3.1B+).

### M3.1A.1 + M3.1B offline reasoning integrity and math primitive verification (2026-12-14)

- **Environment:** macOS (`darwin`), `bun` 1.4.4, zero third-party dependencies, offline `bunfig.toml` network preload (`test/helpers/no-network.ts`), local Git baseline `99dffba` (`main`, zero remotes).
- **Commands and observed results:**
  - Baseline (`99dffba`, before M3.1A.1/M3.1B): `bun run check` -> `✓ No type errors in 106 files`; `bun run test` -> `257 pass, 0 fail, 2622 expect() calls` across `31` files.
  - Final (after M3.1A.1 + M3.1B): `bun run check` -> `✓ No type errors in 129 files [15.46ms]`; `bun run test` -> `317 pass, 0 fail, 3769 expect() calls` across `39` files `[831.00ms]` (60 new tests / 1147 new assertions: 29 for reference integrity, persistence and the CHANDRA record-set boundary; 31 for the math primitives).
- **Limitations:** Offline verification only; zero LLM inference calls; the math primitives were exercised by correctness tests on small inputs, not benchmarked at scale, so no runtime performance figures are claimed; wall-clock timings vary run to run (831–984 ms observed across runs).

### M3.1C offline heuristic runtime verification (2026-12-14)

- **Environment:** macOS (`darwin`), `bun` 1.4.4, zero third-party dependencies, offline `bunfig.toml` network preload (`test/helpers/no-network.ts`), local Git baseline `1d02d2f` (`main`, zero remotes).
- **Commands and observed results:**
  - Baseline (`1d02d2f`, before M3.1C): `bun run check` -> `✓ No type errors in 129 files [27.49ms]`; `bun run test` -> `317 pass, 0 fail, 3769 expect() calls` across `39` files.
  - Final (after M3.1C): `bun run check` -> `✓ No type errors in 147 files [16.67ms]`; `bun run test` -> `374 pass, 0 fail, 4385 expect() calls` across `45` files `[892.00ms]` (57 new tests / 616 new assertions: 56 for the heuristic runtime and its CHANDRA/MONOLITH workflow, 1 MONOLITH regression test for feature persistence).
- **Limitations:** Offline verification only; zero LLM inference calls; no runtime performance figures are claimed for the heuristic runtime or its session-scoped measurement reuse (correctness tests on small inputs only); wall-clock timings vary run to run (892–935 ms observed).

For later model experiments, follow M1's fixed-task/model quality comparison and account for every request and retry. Append measured results only when executed. Each result must identify its methodology, raw metric source, validation outcome and limitations; link larger non-sensitive artifacts rather than copying traces or conversations here.

### M3.2B-3 offline verification and evaluation mechanics check (2026-12-16)

Commands (repository root, offline; the test suite runs under a global network tripwire): `bun run check` → no type errors in 265 files; `bun test` → 879 pass / 0 fail across 95 files; `node --check` on every `src/web/static/*.js` → OK; `bun run scripts/sync-extension-inventory.ts knowledge --check` → all extension manifests valid and content verified.

| Observation | Result | What it does not show |
|---|---|---|
| Serialized provider requests (`scripts/build-verification-store.ts`: real adapter and codecs over a fake transport, declared test window 131,072) | HAL research profile: 10,950 estimated units (whole OWASP sheet, 3 results, 5 references); SAL economy profile: 6,728 units (7 ranked sections of the same sheet, no whole document). Second run of the same mission: 11,819 / 7,597 units with 5 historical records each and 1 outcome withheld | Any model behaviour: the transport is fake and its token numbers (input 1500, output 400) are synthetic |
| Reversed profiles (HAL economy / SAL research) | HAL receives 7 sections, SAL the whole document | — |
| Mock evaluation run (`odyssey evaluate run`, 13 development cases) | A/B: answered 0/13, unparseable 13 (the mock conversation handler returns prose); C/D/E: answered 13/13, TP 3, FP 0, TN 3, FN 0, 7 not applicable; SAL recorded unavailable (no critic in mock mode) | Reasoning quality: the mock derives drafts from the deterministic producer whose output coincides with the fixtures' labels — a mechanics check only |
| Evaluation mechanics | 65 recorded requests across five conditions in a few seconds, offline | Provider latency or cost |

No provider was called during this milestone's verification. Estimated units are `utf8-bytes-div4-ceil` estimates and are never added to provider-reported tokens.

## Public benchmark research (M3.2B-3, verified 2026-12-16)

Question: which public resources can measure (a) the underlying LLM, (b) knowledge contribution, (c) deterministic reasoning contribution, (d) review contribution, (e) a complete Odyssey harness. The facts below were checked against the projects' public pages on 2026-12-16; nothing was downloaded into the product and no external dataset was executed.

| Resource | Availability and licence | Structure and method | Relevance for Odyssey |
|---|---|---|---|
| SecPriv (`facebookresearch/secpriv-skill`) | GitHub; MIT License; 128-case Python benchmark (60 security true positives, 30 privacy true positives, 30 near-miss true negatives of which 10 held out; 8 cross-domain cases) with runner, cross-run aggregator, re-scorer and failure-mode classifier | Independently labeled, code-audited multi-label ground truth over 30 categories; self-contained Python and HTML files | The most compatible candidate: offline labeled cases with true negatives. Odyssey vendors only `SKILL.md`; the benchmark directory and labels were neither imported nor executed, and their on-disk layout was not inspected. Third-party caveats: author-run by Meta, no published F1 variance, one file at a time, Python/JavaScript bias |
| CyberSecEval (Meta PurpleLlama `CybersecurityBenchmarks`, CyberSecEval 4) | GitHub; benchmark code and data MIT (models under Llama community licences); paper arXiv:2408.01605 | MITRE knowledge, MITRE false refusal, secure code generation (Insecure Code Detector over *generated* code), visual prompt injection, spear phishing, CyberSOCEval and AutoPatchBench, autonomous offensive cyber operations | MITRE knowledge/false refusal and the secure-code-generation prompts are offline datasets a harness could call a model on, but they measure knowledge, refusal and generation propensity — not evidence-grounded review. The autonomous offensive benchmark is out of scope. No support for evaluating a whole Odyssey harness |
| DefenderBench (arXiv:2506.00739) | Paper and toolkit; licence and dataset layout not verified | Interactive cybersecurity environments for language agents (agentic, environment-based) | Not an offline labeled review dataset; not used |
| Hosted leaderboards and platforms: CWE-bench / CWE-bench v2 (Collinear AI), Artificial Analysis Cyber Index, TSecBench, CyberStrike, CTFy, Sec-ACE, Cybench | Vendor-hosted; evaluation runs inside the platform's own harness | Models run in the platform's or a coding-agent harness (CWE-bench lists GLM-5.4 via opencode at 49.6% pass@1 / 68.8% pass@4 as of 2026-12-12); several include offensive, CTF or live-target tasks | They evaluate a model inside *their* harness; none can evaluate an external Odyssey harness without uploading prompts and outputs. Offensive and live-target suites are out of scope |

Conclusions: a hosted leaderboard measures the underlying model, not Odyssey. Knowledge, deterministic-reasoning and review contributions can only be separated by running the harness locally against offline labeled data with identical model, dataset, labels, output format and sampling configuration — the conditions A–E of [EVALUATION](contracts/EVALUATION.md). Public benchmark data may be in a model's training data, so no "unseen" claim is made. Importing SecPriv cases would require a separate source, licensing and content review through the ordinary knowledge-pack architecture.

## Evidence dependency derivation (M3.1F, development-time measurement)

Measured separately from production execution with `bun scripts/bench-reasoning-dependencies.ts` (not part of the test suite) on 2026-12-14: Bun 1.4.4, darwin arm64. The script builds seeded synthetic record sets shaped like the records the integrated producers persist (observations citing a 12-item evidence pool with every seventh statement repeated, features normalized from observations, one frequency-distribution result per feature pair, one evaluation derived from it), runs three warm-ups and nine timed calls of `deriveEvidenceDependencies` per size, and reports the median.

| Records | Pairs compared | Relationships found | Listed | Truncated | Median | Min–max |
| ---: | ---: | ---: | ---: | :--- | ---: | ---: |
| 20 | 190 | 30 | 30 | no | 0.07 ms | 0.06–0.10 ms |
| 100 | 4,950 | 458 | 458 | no | 0.62 ms | 0.57–1.14 ms |
| 500 | 124,750 | 11,022 | 500 | yes | 15.36 ms | 13.73–16.84 ms |

A second run reproduced the figures (medians 0.07 ms, 0.83 ms and 15.88 ms; the 500-record range widened to 13.52–17.87 ms).

**Decision.** Indexing or candidate generation is not justified. The exhaustive pairwise derivation is exact, deterministic and hard-bounded (`MAX_DEPENDENCY_RECORDS = 500`, so at most 124,750 comparisons, about 15 ms in the worst case on the development machine). Integrated mission runs persist 2–20 reasoning records each, which derive in well under a millisecond. The 500-record and 500-relationship bounds together with the reported `truncated` flag are the completion guarantee: at 500 records the 500 listed relationships are the first 500 of 11,022 sorted matches, and that truncation is reported rather than hidden. Revisit only if the record bound is raised.

**Limits of this measurement.** One machine, in-memory synthetic records, no MONOLITH reads and no web serialization included; it is not a production latency claim.

## Common validation replay

17 December 2026. Regraded existing answers offline. Original archives and native scores remain separate. The common rule rejects invalid or wrong-count selections. Rejections count as empty predictions. Paired gains and losses use each metric independently. Pooled precision has no per-question wins or losses.

| Archived full-report configuration | Accepted | Exact | Mean Jaccard |
|---|---:|---:|---:|
| Modified Qwen 27B | 63/65 | 35/65 | 69.46% |
| GLM-5.4 Low | 64/65 | 28/65 | 61.74% |
| GLM-5.4 High | 64/65 | 27/65 | 62.49% |
| GLM-5.4 Max | 62/65 | 29/65 | 61.72% |

Two previously accepted Qwen count errors reduce mean Jaccard from 71.00%. Max versus Qwen gains six and loses twelve exact matches, with twelve gains and sixteen losses on Jaccard. Two Max replies hit the output ceiling and one failed validation. All 455 archived responses across seven configurations, seven summaries and 63 paired CSV rows were checked. The local report control gained eight and lost eight exact matches across 65 pairs. The reader used different generation settings across models. This replay cannot measure a performance change from the runtime fixes.

Run from the checkout with `W` pointing to the parent of the archives, `KEY` to the pinned questions file and `O` to an output folder with fresh destination names. The matched example uses one three-option fruit question and produces six unsent pairs.

```sh
bun test
bun run check
bun run verify:hal --compare "$W/Odyssey-M3.2B-6-offline-baseline.json"
bun run verify:hotpot
bun run audit:integrations
python3 -I -S -B scripts/report-dependence.py "$KEY" "$W/Odyssey-M3.2B-16/preflight.json" "$W/Odyssey-M3.2B-15/structured.json" "$W/Odyssey-M3.2B-16/paired.json" "$O/local"
python3 -I -S -B scripts/score-effort.py "$W/Odyssey-M3.2B-19" "$O/standardized" "$KEY"
bun run preflight:matched "$O/example.json" "$O/plan.json"
```

976 tests passed in 109 files. Type checking passed for 305 files. The HAL comparison matched all 18 cases, HotpotQA passed 21 scripted controls and the seven-condition integration audit passed. No provider calls.

## Runtime review verification

17 December 2026. All checks used fixtures, mock transports or previously archived answers. No model calls or new charges. Run the common validation replay commands above with a fresh output directory and the same pinned inputs. The example is the six-pair fruit preflight.

- `bun test` passed 1,078 tests across 114 files. `bun run check` passed for 311 files. All 15 external runtime probes passed.
- The strict M3.2B-6 comparison correctly flagged 18 changed requests. Comparing every field found exactly one addition per request, `outputReservation: 4096`. Knowledge, outputs, evidence checks and label-swap controls stayed unchanged. Retain the old baseline. A repeat against the new capture had zero drift.
- `bun run verify:hotpot` passed all 21 controls. `bun run audit:integrations` covered seven conditions. `bun run preflight:matched` checked six unsent pairs.
- The paired replay verified all 65 pairs. Identical nonempty answer sets rose from 34 to 35 after separating validity from equality. All other summary fields stayed unchanged, including eight gains and eight losses. The historical preflight and audit remain byte-pinned. Archived producer digests are checked against the exact generation-time values for TypeScript files unused during replay. Current plans still check current files.
- Regrading all 455 archived responses yielded identical standardized scores and exports. The isolated reader and its original settings cannot establish how the updated harness affects model quality.

Additional commands with `O` pointing to the runtime review outputs and `W` to their parent directory follow.

```sh
bun "$O/verify.ts" > "$O/observations.json"
python3 -I -S -B "$O/check.py" "$O/observations.json"
bun run verify:hal --out "$O/runtime-hal.json"
python3 -I -S -B "$O/compare-hal.py" "$W/Odyssey-M3.2B-6-offline-baseline.json" "$O/runtime-hal.json"
bun run verify:hal --compare "$O/runtime-hal.json"
diff -qr -x results.html "$W/Odyssey-cognition-fixes/standardized" "$O/standardized"
```

## Offline cognition review

17 December 2026. Three parallel implementation reviews and two independent follow-up reviews used synthetic adapters, temporary stores and archived outputs. No model calls or new charges. Commands below use W for the artifact workspace, O for a fresh output directory and KEY for the pinned local questions file.

```sh
bun run check
bun test
bun "$W/Odyssey-runtime-fixes/verify.ts" > "$O/observations.json"
python3 -I -S -B "$W/Odyssey-runtime-fixes/check.py" "$O/observations.json"
bun run verify:hal --compare "$W/Odyssey-runtime-fixes/runtime-hal.json"
bun run verify:hotpot
bun run audit:integrations
bun run preflight:matched "$W/Odyssey-runtime-fixes/example.json" "$O/plan.json"
python3 -I -S -B scripts/report-dependence.py "$KEY" "$W/Odyssey-M3.2B-16/preflight.json" "$W/Odyssey-M3.2B-15/structured.json" "$W/Odyssey-M3.2B-16/paired.json" "$O/local"
python3 -I -S -B scripts/score-effort.py "$W/Odyssey-M3.2B-19" "$O/standardized" "$KEY"
diff -qr "$W/Odyssey-runtime-fixes/standardized" "$O/standardized"
diff -qr "$W/Odyssey-runtime-fixes/local" "$O/local"
```

- 1,203 tests passed in 118 files, up from 1,078 in 114. Type checks passed for 315 files. All 15 independent probes and 21 HotpotQA controls passed. The integration audit exercised seven conditions.
- All 18 HAL request objects and outcomes agreed with the previous snapshot. Rendered provider prompts are outside this comparison. HAL and SAL templates now use placeholders for the label and certainty.
- The example yielded six local/GLM request pairs. Scheduling changed while every per-arm request hash matched. A separate sweep of 625 width combinations and 10,000 paired rotations found opening counts differed by at most one per item and overall.
- The 455 archived responses and 65 paired observations reproduced the previous corrected exports byte for byte. Historical costs in scorer logs refer to the archived runs. No new accuracy, latency or cost comparison was performed.

## Paired reading controls

17 December 2026. The offline protocol in [EVALUATION](contracts/EVALUATION.md#offline-paired-reading-replay) addresses the Phase 1 answer format, missing diagnostics, cutoff attribution, guidance, passage handling and repeated requests. The combined treatment changes both prompt content and length. Repeats allow estimation of within-arm variability. Isolating the guide's contribution from length or passage selection requires separate controlled arms.

```sh
bun run check
bun test
bun run audit:reading
bun run audit:integrations
bun run verify:hotpot
bun run verify:hal --compare "$W/Odyssey-runtime-fixes/runtime-hal.json"
bun --no-env-file "$W/Odyssey-reading-fixes/verify-archive.ts" "$PWD" "$W/Odyssey-Phase1" "$P/public.json"
```

W denotes the artifact workspace and P the isolated Phase 1 directory. Three independent adversarial reviews followed the first full suite. Follow-up fixes cover omitted qualifiers, stale competing options, count ambiguity, duplicate provider and receipt fields, invalid usage and repeat identity. Final checks passed 1,265 tests across 121 files, up from 1,203 in 118. Type checking covered 324 files. All 18 HAL control requests and outcomes matched the earlier snapshot. The 21 HotpotQA controls, seven integration conditions and 15 independent runtime probes also passed.

The historical check covered 390 records. All 362 retained responses reproduced the prior selections and failure categories. The other 28 response texts were unavailable. Of 12 length finishes, ten reached 8,192 completion tokens and two ended earlier. No missing answer was reconstructed.

Separately, 65 public inputs × three profiles × two arms × two rounds produced 780 scripted attempts. All completed and retained the entire report. Largest serialized body was 23,894 bytes. These fixtures test mechanics only. There was no live inference, cost, accuracy estimate or measurement of model variability.


## ENG-08 through ENG-14 offline assessment qualification

2026-12-21, macOS, Bun 1.4.4. [Plan](plans/2026-12-21-odyssey-real-world-qualification.md) · [Workflow](milestones/ENG-09.md) · [Decision](adr/0060-offline-control-assessment.md).

- `bun --no-env-file run check` passed 526 checked files. The integrated pre-final `bun --no-env-file test` passed 1,859 tests, 23,178 assertions across 188 files. The subsequent installer regression added a bundled candidate-producer benchmark from an unrelated working directory and passed 2 tests/38 assertions. Focused offline ledger, qualification web and evaluation tests passed 16 tests/207 assertions. Workstation Chromium rehearsal in the isolated implementation checkout verified the actual preview/record/status/revoke flow, with no nonlocal fetches or browser errors.
- `bun --no-env-file run scripts/verify-offline-control-assessment.ts` ran the actual deterministic candidate producer on the separately authored pinned controlled corpus. 52/52 primary cases correct, 36/36 assessed lineage, 16/16 malformed rejections, 12/12 incomplete cases correctly inconclusive, 12 gap true positives, zero false positives/negatives, zero unsupported determinate claims. All four preregistered repeat groups correct and stable (60 total invocations). Precision, recall and assessed accuracy 1.0; descriptive Wilson 95% lower bounds 0.7575 for precision/recall, 0.9036 for assessed accuracy. Corpus `sha256:f95926bd6c81475c64c4d018eee930ae79ac021d27cec9d92a3f7772be2f092c`, producer `sha256:b3b4e6360c855b45dbe04cf670c2ff87118b1d47722a193c013f7f238b33e736`, report `sha256:17debd529160bbc8ac3d7979a44692d2987fde36b79fc5496cad6aa41e595cc2`; report replay passed. These cases are controlled synthetic and public to contributors. Independent field accuracy and physical safety are unmeasured by the corpus.
- `bun --no-env-file run scripts/verify-offline-control-workflow.ts` exercised actual fresh CLI processes over a controlled synthetic staging-declared telemetry export and document. Exact scope/admission/source pins, prospective forecast 0.7 with Brier score 0.09, original gap, reviewed report and fresh comparator retest covered/resolved; independent HAL/SAL context snapshots each selected the reviewed method reference, no model delivery, generic mission count zero, exact report replay. Release readiness remained blocked for missing independent pilot reviews. The live Docker rehearsal with `--worker-image sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75` verified the fixed Python numeric method and exact cleanup, receipt `sha256:454875e69b6f5a835fa5e1eaea0b279b42e37c7593eea85eafd925965af7594f` before the comparable-challenge retest refinement.
- Actual local `qwen2.5:7b-instruct-q4_K_M` (digest `845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e`) initial exploratory controlled synthetic HAL/SAL run on three preregistered cases achieved 3/6 independently verified participant outcomes in nine responses, 18 physical reservations including model inventory checks. Both covered verdicts and SAL incomplete verdict passed; both gap verdicts and HAL incomplete verdict were incorrect despite valid draft envelopes. Receipt `sha256:a8a3551fac215666e193c72a3fbbc6c15c43a5bdf4334be2aa4e5c6230073ac1`. A revised explicit E/O/D comparison prompt repeated these same development cases (not a fresh holdout). The revised run also verified 3/6 outcomes in nine responses and 18 physical reservations: HAL gap and both covered paths passed, SAL gap and both incomplete paths failed. Receipt `sha256:a244b83ae39e2953b58433590df8a543edcd6ff089274f3f26818fd131670c39`. A third development run gave a rejected draft the independently derived count differences and original citation requirements. It verified 5/6 outcomes in eight responses and 16 physical reservations. SAL repaired its gap verdict; HAL still incorrectly called the incomplete-observation case a gap on both attempts. Receipt `sha256:a4539ef4d7a4b1bbe9e292f84a687583a1b376a42e6be7e854c9c84dfb0855fd`. All three attempts remain failures of the exploratory model gate. These repeated development cases do not qualify real-evidence model delivery.
- Historical real local synthetic ENG-07 replay using `scripts/verify-engagement-profiles.ts ... --resume-account-db <existing-qualification-db> eng07-account-qualification` verified three completed profiles (observed exposed, protected, gap), all nine cognitive motor proof records, verified Python/reviewed command/MCP, 78 original physical provider reservations and exact reviewed report digests with no new inference. Earlier actual run remains documented under the ENG-01–07 review.

Canonical baseline `d786325`: `bun --no-env-file run check` passed 526 files; `bun --no-env-file test` passed 1,859 tests and 23,204 assertions across 188 files; `python3 -B scripts/verify-release.py` passed two reproducible builds, migration/restore, regression coverage and integration replay (archive `sha256:43f4c0daa9cff0c74c49e6f16f4569f27c85e35b3032b587d5322154fb464f25`). The actual Chromium regression passed in the canonical checkout with no nonlocal requests, unrelated POSTs or page errors. Canonical controlled producer replay returned the same benchmark digest. The canonical native worker rehearsal passed comparable fresh retest, reviewed report replay and exact Docker cleanup (worker receipt `sha256:3c3e3d6e84b45c7c66189ae31b0f4281dcfe24f5687d0439e4c603e0d73b0daf`). Follow-up gate hardening validates sealed worker route receipts and blocks unresolved reads/cleanup; a bounded authorization watchdog cancels running isolated jobs on revocation. Focused post-hardening checks passed 8 tests/133 assertions, including forged worker receipt and concurrent revocation.

Final hardening commit `e3cb7cc`: `bun --no-env-file run check` passed 526 files; `bun --no-env-file test` passed **1,860 tests, 0 failures, 23,219 assertions across 188 files**. `python3 -B scripts/verify-release.py` passed two reproducible clean builds, all observed capability regression tests and migration/restore (source `sha256:06d39c33c17ab9fd30d4b688b7e5f30116b937a5c886dbff806456f1f6d17515`, archive `sha256:5bba324dc3a1436a2fa8ae23cbfab8fd4581383512bfac269efbd2ed42538f60`). A final native Docker controlled workflow verified the fixed worker, exact cleanup and reviewed report replay, and the same challenge resolved the gap on fresh separately admitted evidence. Worker receipt `sha256:91ab3ed5628c4b1d3dc55a75f7277373a2a9517076832785bac6ce4d3b006ee2`. Pilot and release readiness remained blocked as expected.

Qualification limit: owner-approved representative real-data evidence, independent model/data and command/MCP routes, independently witnessed target-side staging, matched real-held-out assessment, operator training and human-supervised pilot are external prerequisites to field release. Neither the controlled benchmark nor the metadata review gate supplies those proofs.


## ENG-10 through ENG-14 autonomous owned laboratory qualification

2026-12-21, macOS, Bun 1.4.4, pinned local `qwen2.5:7b-instruct-q4_K_M` model `sha256:845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e`, existing Docker ARM64 isolated image `sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75`. [Workflow](milestones/ENG-10-14.md) · [ADR](adr/0061-reviewed-autonomous-offline-control.md).

- The previous generic model draft protocol produced 3/6, 3/6 and 5/6 verified outcomes. A dedicated closed arithmetic-first, exact opaque citation protocol produced 20/20 verified admissible HAL/SAL interpretations on six fresh controlled corpus cases, three repeats and an additional missing-source case, all first attempt. Outcomes across both roles were six covered, six gap, eight inconclusive. An initial exploratory full run returned 20/22 verified due to both zero-expected boundary cases abstaining; a prompt expansion regressed gap handling (16/22) and was discarded. Empty expected-event input is deterministic inconclusive and cannot dispatch to the real model route. The final exact-pinned admissible run used 20 local inference and 20 installed-model inventory HTTP reservations, 3,999 input tokens (697 uncached, 3,302 cache-read), 1,237 output tokens, no organizational evidence. `bun --no-env-file run scripts/verify-offline-control-model.ts qwen2.5:7b-instruct-q4_K_M sha256:845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e --confirm-local-model --admissible-only`; protocol `sha256:5edce1e1cf1d49af17e686e3fcec0809a47534b1742d3aabe9caafea0ba1ac0a`, report `sha256:22b010e11277fdcea289eb76032c8a8e77a138d5689e0e6c3f6e79c1676b3ed0`. [Recorded controlled model receipts](results/eng10-14-controlled-model.json).
- `ODYSSEY_VERIFY_OFFLINE_TOOLS=1 bun --no-env-file test --timeout 120000 test/execution/offline-control-tools.test.ts` in the isolated implementation branch passed real native Docker qualification for the reviewed command and isolated MCP peer and independently checked covered, gap and inconclusive counts with verified cleanup, 5 tests/126 assertions before additional protocol-negative tests. Actual fixed Python and independently reviewed command/MCP verification were repeated in the full lab workflows below. Command definition `sha256:ed0dbf0972b041f0384be1f318a8364b91dfe30b75ffe64a967a7c904b0242be`; MCP `sha256:ab6dbd4a262949ea9b7298f088f15f2f1e54d0b47321b03d8960216013aa35d8`.
- `bun --no-env-file run scripts/verify-offline-control-lab.ts` ran actual private loopback GETs against independent benign event channel scenarios (covered 3/3/3, detector gap 3/3/2, incomplete observation 3/2/2). Each request/target/accepted count was one with exact type/hash/length and verified cleanup. Revocation before dispatch yielded zero requests, revocation after dispatch yielded one target request and zero accepted, no returned bytes, verified cleanup. Adapter tests 6 pass/78 assertions.
- `bun --no-env-file run scripts/verify-offline-autonomous-lab.ts <pinned-worker-image> <pinned-model> <pinned-model-digest> --confirm-owned-lab` exercised three full fresh CLI scopes, actual local owned lab acquisition, independently verified Python, reviewed command/MCP, all nine actual component participation records, prospective owner-fixture forecasts, HAL/SAL independent model verdicts, a separately authorized comparable remediation retest and exact reviewed report replay. Source CLI completed gap, covered/resolved and inconclusive, 6/6 first-attempt model verdicts with 12 physical model reservations including six inventory requests, 3 owned lab reads with verified cleanup, 9 verified numeric tool executions and 6 separate reviewed synthetic tool qualification probes. Each reviewed report linked its autonomous proof; generic mission records zero. Report `sha256:eab1599f892b5dee7d67708510d52b3f4e844f8eedad740c0e0c8dd7152d9668`. [Source lab receipts](results/eng10-14-owned-lab-source.json).
- The standalone installer built a verified private bundle (`sha256:777c8f1b25dd6b386a92ce64879f80dfc13060a4705186a46b43cc8af9297538`). Repeated the actual three-journey script using `ODYSSEY_INSTALLED_LAUNCHER=<absolute installed launcher>`; gap, covered/resolved, inconclusive, 6/6 first-attempt independent model verdicts, 12 physical model reservations, all 9 tool verification receipts and all nine components per run, 3 authorized owned lab export reads, exact cleanup and reviewed report replay. Installed protocol pin `sha256:4cec10934aa113dfbc12cc18c0a4b942c71f7d9f2f4341a7cc201bdecbbbd039`; report `sha256:e0b464b5cd55bc9e001a9f70f9fb2fe83c8d4117a9ce6113947da1755fd33115`. [Installed lab receipts](results/eng10-14-owned-lab-installed.json). Controlled laboratory readiness verified in each journey; advisory field release remained blocked and execution authority false.
- Integrated isolated checkout `bun --no-env-file run check`: 536 files, no type errors. `bun --no-env-file test`: 1,884 pass, 0 fail, 23,608 assertions across 191 files. `bun --no-env-file run scripts/verify-offline-control-assessment.ts`: exact previous 52/52 distinct cases, 60 trials, 36/36 lineage and 16/16 malformed input rejection, digest `sha256:17debd529160bbc8ac3d7979a44692d2987fde36b79fc5496cad6aa41e595cc2`. Integrated tests include generic data-class denial, exact scope and route review, model identity drift, physical sequence/recovery, reviewed tool qualification and approvals, scope revocation, lab acquisition pins/cleanup, immutable autonomous proof and replay, controlled-lab release denial and installed protocol/planning.

Final canonical `fb4edf9`: `bun --no-env-file run check` passed 536 files; `bun --no-env-file test` passed **1,884 tests, 0 failures, 23,608 assertions across 191 files**. `python3 -B scripts/verify-release.py` passed two reproducible clean builds, capability regression coverage, migration/restore and integration replay (source `sha256:4a012c4dd381e01dff2559655393a65c113eac580795077d43e3725775151c03`, archive `sha256:777c8f1b25dd6b386a92ce64879f80dfc13060a4705186a46b43cc8af9297538`, the same bundle used in the installed lab). Actual Chromium scope-preview, exact confirmation, stale-draft, persisted lookup and revocation regression passed with zero unrelated POSTs, nonlocal requests or page errors. Historical actual ENG-07 receipt replay independently verified original exposure, protective retest and detection gap with all nine motors and Python, reviewed command/MCP and exact reports; no new model calls were used in that replay.

The controlled corpus and owned scenarios are developmental reproducible observations, with fixture owner/reviewer declarations. They establish technical capability in the measured lab and no independent field-effectiveness claim. A separate owner-authorized experiment, representative de-identified real data, independent labels, matched arms and review by accountable experts remain the qualification gates for field release.

## Cognition and harness review

2026-12-22 · `authorized-execution` at `d88adc5`, Bun 1.4.4, macOS arm64. Review only. `bun --no-env-file check` passed 536 files. `bun --no-env-file test` passed 1,884 tests and 23,608 assertions across 191 files. `python3 -B scripts/verify-release.py` passed two clean builds, migration, restore and mission replay. Default Chromium workstation and diagnostics passed with the existing Playwright module. Python unittest discovery under test and evaluation/long-horizon passed 3 and 11 tests. Offline commands used the following invocations.

```sh
python3 -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
bun --no-env-file run audit:capabilities
bun --no-env-file run audit:integrations
bun --no-env-file run verify:interop
bun --no-env-file run verify:interop --transfer
bun --no-env-file run verify:offline-control
bun --no-env-file run scripts/verify-offline-control-workflow.ts
ODYSSEY_PLAYWRIGHT="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright" node scripts/verify-workstation.js
```

All seven controlled input variants were accepted with distinct payload digests. Both interoperability schedules were dry. The candidate passed 52/52 cases over 60 trials. The synthetic CLI workflow confirmed reviewed gap, resolved retest and exact replay. All 20 archived controlled model receipts replayed using recorded context pins. Each source and bundle protocol matched its own archive. No fresh model, Docker or field run.

Disposable synthetic probes from the accompanying review evidence archive (`python3 rerun.py /path/to/odyssey`) reproduced approval after reopening a hypothesis, unchecked stored export changes, reuse of a different qualified Python environment, missing proof linkage after early review and lost current proof after successful re-verification. Nine component keys were present with an unscored forecast. Retain distinct participation states. Review matched-arm model weight identity before comparing results.

Six alternating process pairs, five warm-ups then 50 timed completed replays per process, reduced full status reads from four to one by refreshing after awaited work and retaining final revalidation. Median/p95 fell from 9.54/10.97 ms to 4.05/4.91 ms with identical receipts and no new worker or model calls. Three processes each alternated 100 desk-status pairs after ten warm-ups. Reusing identical reads within a single read transaction reduced median/p95 from 3.74/4.96 to 2.93/4.12 ms. Unlinked mock chat measured 0.59/1.37 ms across 600 warm turns. These isolated prototypes were discarded. They exclude cold qualification and inference.

## Assessment integrity and replay

2026-12-22 · macOS arm64 · Bun 1.4.4 · working source based on `d88adc5`. Supersedes the prototype timings above. The source fingerprint from release verification was `sha256:d8771ced16efd8565bdd53a3ea63abc3666a7cfa1293ad438aaac115955812cc`.

| Completed synthetic fixture | Samples per version | Median before / after (ms) | p95 before / after (ms) | Median reduction |
|---|---:|---:|---:|---:|
| Autonomous replay | 300 | 10.587 / 2.795 | 11.665 / 4.042 | 73.6% |
| MCP desk status with approved edition | 600 | 4.627 / 3.426 | 6.029 / 4.940 | 25.9% |

Six pairs of fresh processes alternated order against a Git archive of the baseline. Each process discarded five replay and ten status warmups, then measured 50 replays and 100 status calls with `performance.now()`. Percentiles use nearest rank. Assertions outside the timer compared each response to its own fixture. Replay used one status read instead of four and dispatched no new model or worker calls. Desk reads used one transaction with run-scoped data and no cross-call cache. These figures exclude model generation and initial worker qualification. Probes and samples accompany the workspace evidence in `Odyssey-fixes-d88adc5`. Run `python3 benchmark.py /path/to/odyssey` from that directory.

### Regression commands

```sh
bun --no-env-file check
bun --no-env-file test
python3 -B scripts/verify-release.py --out "$FRESH_OUTPUT"
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
bun --no-env-file run audit:integrations
bun --no-env-file run verify:hal
bun --no-env-file run verify:hotpot
bun --no-env-file run verify:interop
bun --no-env-file run verify:interop --transfer
bun --no-env-file run verify:offline-control
bun --no-env-file run scripts/verify-offline-control-workflow.ts
export ODYSSEY_PLAYWRIGHT="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright"
node scripts/verify-workstation.js
node scripts/verify-workstation.js --pilot
```

536 files checked. Both the development run and release run passed 1,896 tests with 23,898 assertions in 191 files. Release verification reproduced two clean builds, seven integration arms, six mission science arms and migration/restore. Both Python suites passed (3 and 11). All seven integration variants yielded distinct accepted payloads. HAL passed 18 controls and HotpotQA passed 21. Both interoperability schedules ran dry. The deterministic control benchmark passed 52 cases over 60 trials and the original/retest CLI replay matched. Chromium passed default and pilot modes. The separate historical M3.2B-17 `verify:reading` replay requires original question data and extracted text missing from the workspace. Its archived paired submissions alone were insufficient.

### Local model checks

```sh
IMAGE=sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75
MODEL=qwen2.5:7b-instruct-q4_K_M
PIN=sha256:845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e
bun --no-env-file run scripts/verify-engagement-cognition.ts "$IMAGE" "$MODEL" "$MODEL"
bun --no-env-file run scripts/verify-offline-autonomous-lab.ts "$IMAGE" "$MODEL" "$PIN" --confirm-owned-lab
```

HAL made nine calls and SAL one. Both roles used the same installed weights. The initial hypothesis was consistent, SAL disputed and the accepted verification was conflicting. The fixture oracle matched 3/3 resources. Participation, calculation, heuristic, independent outcome, one eligible forecast and report approval passed. The host supplied four decoder lines and a one-row example. HAL wrote a 609-byte first revision. The isolated result matched the pinned command output across all three ordered rows, seven fields and two null values. Separate AST and digest checks used the saved source without running it on the host. This check covers guided projection, with repair exercised by scripted tests.

The offline workflow used fixed Python. In each controlled journey both roles verified separate citations over the four counts and all three tool receipts were present. Gap and the resolved covered retest scored 0.25 each. Incomplete observation produced an inconclusive outcome with no score. Reviewed reports replayed exactly. The ledger records component states and retains its own evidence. This verifies delivery and integrity within a synthetic lab. It provides no estimate of field accuracy or the causal effect of any component.

## Private finding import and pilot preparation

2026-12-22 · Bun 1.4.4 · macOS arm64 · source `sha256:9ad5215b5cb25f3c3dd4569c9ef7687f42572ff6e28e1193ecd54598a542ae2d`. Baseline was the working tree at `d88adc5` including the six earlier fixes. The workspace evidence package contains the probes, raw samples and P0 diff.

| Controlled measurement | Legacy SARIF | Private SARIF v2 |
|---|---:|---:|
| Retained tool version, location, severity and code flow together | 0/100 | 100/100 |
| Same row ID after full order reversal | 0/100 | 100/100 |
| Rows accepted from a 1,000-row file | Input rejected | 1,000 |
| Median mapping time per 100 rows | 0.189 ms | 0.269 ms |
| p95 mapping time per 100 rows | 0.435 ms | 0.588 ms |

Six alternating process pairs, ten discarded warmups and 100 timed mappings per process yielded 600 samples per profile. Both arms parsed the same 22,185-byte synthetic document. `performance.now()` timed mapping alone. Nearest rank p95 and the median use the pooled samples. The richer mapper costs about 0.08 ms more per batch at the median. Separately, a signed 228,192-byte JSON v2 package containing 1,000 records passed verification and mapping in 9.50 ms median and 10.48 ms p95 over 100 samples after ten warmups. Each sample yielded 1,000 distinct IDs. These timings exclude persistence, rendering, model inference and human review.

### Validation

```sh
bun --no-env-file check
bun --no-env-file test
python3 -B scripts/verify-release.py --out "$FRESH_OUTPUT"
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
bun --no-env-file run audit:integrations
bun --no-env-file run verify:hal
bun --no-env-file run verify:hotpot
bun --no-env-file run verify:interop
bun --no-env-file run verify:interop --transfer
bun --no-env-file run verify:offline-control
bun --no-env-file run scripts/verify-offline-control-workflow.ts
bun --no-env-file run scripts/supervised-pilot.ts init "$NEW_PRIVATE_DIRECTORY"
export ODYSSEY_PLAYWRIGHT="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright"
node scripts/verify-workstation.js --findings
node scripts/verify-workstation.js
node scripts/verify-workstation.js --pilot
bun --no-env-file run scripts/verify-offline-autonomous-lab.ts sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 qwen2.5:7b-instruct-q4_K_M sha256:845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e --confirm-owned-lab
```

538 checked files. The full development and release runs each passed 1,903 tests and 24,109 assertions in 191 files. Release verification reproduced two builds, checked migration/restore and replayed six mission science arms. Python passed 3 and 11 tests. Seven integration variants had distinct accepted payloads. HAL passed 18 controls and HotpotQA passed 21. Both interoperability schedules ran dry. Chromium passed the 750-observation signed package workflow, default workstation and synthetic pilot.

The controlled benchmark passed 52 cases over 60 trials. The CLI retest resolved the original gap. Local Qwen and Docker repeated the three controlled journeys. Gap and covered retest were scored. Incomplete evidence stayed inconclusive and unscored. Exact reports replayed and the field gate remained closed. These control measurements are separate from the private finding import checks.

Signed case tests covered supersession, lost dependencies, review holds, scoped chat handoff and stale consent, raw content exclusion, independent retest and recurrence. The pilot scorer accepted a paired test fixture through the existing advisory gate and withheld declarations after stop events. Blank sheets were rejected. No human pilot, field accuracy or review-time saving is claimed.

## P1 investigation and analytics

22 December 2026 · [Design](adr/0064-local-investigation-and-evaluation.md) · [Workstation guide](milestones/M5.md#signed-event-timelines)

### Reproduction

Run in the source checkout. The model commands require the exact installed local weights and the Python commands require the existing qualified local image. No package installation, hosted model or field data was used.

```sh
model=qwen2.5:7b-instruct-q4_K_M
pin=sha256:845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e
image=sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75
bun --no-env-file run scripts/verify-offline-control-model.ts "$model" "$pin" --confirm-local-model --admissible-only > controlled.json
bun --no-env-file run scripts/benchmark-cognition.ts controlled.json
bun --no-env-file run scripts/benchmark-python-analytics.ts "$image" "$model" "$pin" --confirm-synthetic-worker --standalone
bun --no-env-file run scripts/benchmark-python-analytics.ts "$image" "$model" "$pin" --confirm-synthetic-worker
```

The `--admissible-only` receipt contains six distinct primary cases, three repeats and one synthetic missing-source check. The replay verifies trial order, source and model pins, unique contexts, participant digests, attempts and decisions. It uses recorded context digests and cannot authenticate who produced the file. Validation checks the conclusion against the deterministic rule. A rejected conclusion counts as an abstention unless repaired. Selective risk describes validated answers only.

| Validated policy | Correct before and after | Post-change inference requests | Cumulative latency, ms | Reported input / output tokens |
| --- | ---: | ---: | ---: | ---: |
| Deterministic | 10/10 | 0 | 0 | 0 / 0 |
| First HAL or final HAL | 10/10 | 10 | 14,211 | 1,966 / 590 |
| SAL | 10/10 | 10 | 15,241 | 2,045 / 641 |
| Require agreement | 10/10 | 20 | 29,452 | 4,011 / 1,231 |

All six primary cases passed. No changes, abstentions, repairs or repeat flips occurred. The same model served both roles. Agreement added ten inferences and changed zero outcomes. The earlier combined latency was 30,357 ms. A single comparison cannot establish a harness speedup. Policies reuse calls. Latency sums inference receipts and excludes inventory, compilation and deterministic work. Input includes any reported cache reads. Missing token categories and monetary cost remain unknown.

### Synthetic Python analytics

Corpus `sha256:9b6ba983b12836c60180b491ced2728f665bd0901f275533437bd40d88490c96`. Five batches of 4, 0, 4, 2 and 2,048 rows include reordered duplicates, null and absent values, zero, signed integers, ties and the one-hour boundary. Each program must return exact JSON across all five. Stop on first failure, allow one revision and skip identical source. The host checks expected results independently. Runs used the exact same image, environment and weights. The two prompts are different, so this measures the full generation strategy. The wrapper is confined to the evaluator.

| Mode | Times in ms | Median ms | Correct first / final | Generations | Worker executions | Input / output tokens |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Standalone | 27,276 · 27,485 · 27,672 | 27,485 | 2/4 · 2/4 | 6 | 14 | 1,888 / 956 |
| Wrapped function | 22,878 · 21,987 · 21,561 | 21,987 | 3/4 · 3/4 | 5 | 16 | 1,119 / 718 |

Three pairs alternated which mode ran first. Times include inventory, generation and worker execution after qualification. Task outcomes, requests and token totals were identical across repeats within each mode. Median elapsed time fell 20.0%. Both modes passed normalization and statistics. The wrapper also passed timeline reconstruction. Standalone deduplication produced malformed output and then failed. Wrapped deduplication silently returned wrong values once per trial and repeated its source on repair. No repair succeeded. The evaluator rejected all such output. An earlier four-batch development experiment with extra printing instructions passed only one task. It was excluded from the final paired comparison. Four small tasks do not establish production reliability or operator productivity.

### Timeline and regression

A local in-memory harness with a freshly signed 189,597-byte envelope sorted 1,000 reverse-ordered events into 120 entities and 100 explicitly recorded links. The operator desk, history and chat checks found one interval over one hour. The case desk preserved local identifiers. The mission previews and customer Markdown and PDF excluded them. Five warmups followed by 31 samples gave a median 8.01 ms for a case desk read (p95 9.12 ms) and 0.404 ms for mission projection plus preview from an existing snapshot (p95 0.554 ms). These are separate operations.

```sh
bun --no-env-file check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
bun --no-env-file run verify:offline-control
bun --no-env-file run scripts/verify-offline-control-workflow.ts
bun --no-env-file run audit:integrations
bun --no-env-file run verify:hal
bun --no-env-file run verify:hotpot
bun --no-env-file run verify:interop
bun --no-env-file run verify:interop --transfer
node scripts/verify-workstation.js --findings
node scripts/verify-workstation.js
node scripts/verify-workstation.js --pilot
python3 -B scripts/verify-release.py --out "$NEW_OUTPUT_DIRECTORY"
bun --no-env-file run scripts/verify-offline-autonomous-lab.ts "$image" "$model" "$pin" --confirm-owned-lab
```

The Chromium checks used ODYSSEY_PLAYWRIGHT pointing at the installed module. Passed 545 checked files, 1,910 Bun tests and 24,224 assertions across 192 files, plus 3 and 11 Python tests. The offline control suite passed 52 cases over 60 trials. Workflow replay, integration audit, HAL, Hotpot controls, original and transfer interoperability dry runs and all three Chromium modes passed. The findings mode included a signed batch, entity filtering, 750 signed observations, separate customer approval and both redacted download formats.

Release verification reproduced the archive in two fresh builds, passed the full regression again, and checked migration, restore and mission replay. All three self-created lab scenarios produced the expected gap, covered retest and inconclusive outcomes, with nine component states per scenario, verified cleanup and exact report replay. The outer zsh command attempted to assign its reserved status variable after the lab finished. The saved qualification matched the final output and its canonical digest recomputed to `sha256:f2dc26a7b624757820e0d1605b6d34d039ac9839ef5ef963380ab2bbf81555e9`. Field release remained false.

## P2 repair, collaboration and distribution

22 December 2026 · [Offline team guide](TEAM.md) · [Signed installation](INSTALL.md#signed-offline-distribution) · [Decision](adr/0065-authenticated-offline-review.md)

### Python correctness and recovery

The original wrapped submission counted records in total while computing a separate unused sum. The revision was byte-identical. An intermediate attempt counted duplicate values in the reversed batch. The final contract first defines the retained records, then defines each aggregate and the treatment of absent, null, negative and zero values. Repair gets bounded host-authored categories, field names and a different computation strategy. No prior Python program, worker text, answers or input rows are echoed into repair. Identical submissions still cannot run twice.

The before measurements use the three [P1 trials](#p1-investigation-and-analytics). A fresh reproduction also returned the wrong sum and repeated the same source. The after measurements used three repetitions per mode with the same model digest, Docker image, worker environment and corpus digest. Each task had to pass all five batches. Elapsed time includes inventory, generation and worker execution after qualification. Inputs and outputs are reported token totals per full run. Unreported cache, reasoning and monetary costs are unknown.

| Mode | First attempt before → after | Median elapsed before → after | Reduction | Input tokens | Output tokens |
| --- | --- | --- | ---: | --- | --- |
| Standalone | 2/4 → 4/4 | 27,485 → 19,855 ms | 27.8% | 1,888 → 1,029 | 956 → 593 |
| Wrapped function | 3/4 → 4/4 | 21,987 → 18,347 ms | 16.6% | 1,119 → 805 | 718 → 528 |

All six normal after-runs passed without retries or silent errors. The timings were 19,846, 19,892 and 19,855 ms standalone and 18,347, 18,168 and 18,358 ms wrapped. The separate repair drill supplied a deliberately incorrect count as the first sum. All three drills detected that wrong answer and accepted a single fresh model revision only after all five checks passed. Median time was 5,153 ms. This measures a guided recovery on one controlled failure. The task-specific prompt improvements and avoided retries do not establish end-to-end harness speed or general script correctness. The wrapper remains confined to evaluation.

```sh
model=qwen2.5:7b-instruct-q4_K_M
pin=sha256:845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e
image=sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75
bun --no-env-file run scripts/benchmark-python-analytics.ts "$image" "$model" "$pin" --confirm-synthetic-worker
bun --no-env-file run scripts/benchmark-python-analytics.ts "$image" "$model" "$pin" --confirm-synthetic-worker --standalone
bun --no-env-file run scripts/benchmark-python-analytics.ts "$image" "$model" "$pin" --confirm-synthetic-worker --repair-drill
```

### Signed team and cognition checks

The team integration test exercises actual signed request files with independent keys and fresh database opens. It checks wrong-role and altered requests, replay, enrollment-specific source scope, stale snapshots, withheld drafts, reviewer and recipient checks, handoff, current-only redacted sharing, post-revocation holds, audit minimization and policy mismatch. The same mission projection and AE-35 preview drive the signed context response. This command makes no model call. The original, separate controlled HAL and SAL evaluation returned the same ten validated decisions as P1, with 20 inferences and 31,176 ms combined recorded inference latency. This includes six distinct primary cases, three repeats and one missing-source check. The three self-created synthetic lab journeys passed gap, covered retest and inconclusive scenarios with nine component states each, exact reviewed replay and verified cleanup. Field release remained false.

### Distribution drill and regression

The first staged installation exposed built-in extension paths pointing into a temporary directory. Setup now verifies locks at the final destination and rejects roots outside the signed knowledge tree. The backup round-trips the archive and validates SQLite integrity on copies before writing. Independent review cleared the fixes including enrollment-specific signing scope and recovery of signed team access. No external dependencies were added.

Two fresh builds reproduced archive `sha256:883272c2a5a06d57bf307b21b4d1ef6721514d326e8bd873cc53c9724dbc0735`. Three local drills used the earlier P1 artifact and this P2 artifact with serials 1 and 2, signed by one disposable rehearsal key. The 842 P1 release inputs matched the starting checkout. Tests on macOS ARM64, Bun 1.4.4 and Python 3.15.2 included rollback-floor and invalid backup rejection, retained synthetic mission and note, readable original installation, installed offline assessment, signed queue, recovered replay refusal and fresh authenticated preview. Median prior install, backup and upgrade with restore were 496, 92 and 480 ms respectively. The health warnings were disabled knowledge sources and missing optional provider configuration. No other host was qualified.

```sh
bun --no-env-file check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
bun --no-env-file run verify:offline-control
bun --no-env-file run scripts/verify-offline-control-workflow.ts
bun --no-env-file run audit:integrations
bun --no-env-file run verify:hal
bun --no-env-file run verify:hotpot
bun --no-env-file run verify:interop
bun --no-env-file run verify:interop --transfer
node scripts/verify-workstation.js --findings
node scripts/verify-workstation.js
node scripts/verify-workstation.js --pilot
bun --no-env-file run scripts/verify-offline-control-model.ts "$model" "$pin" --confirm-local-model --admissible-only > controlled.json
bun --no-env-file run scripts/benchmark-cognition.ts controlled.json
bun --no-env-file run scripts/verify-offline-autonomous-lab.ts "$image" "$model" "$pin" --confirm-owned-lab
python3 -B scripts/verify-release.py --out "$NEW_RELEASE"
bun --no-env-file run src/cli/index.ts team keygen "$NEW_RELEASE_KEY"
python3 -B scripts/distribute-odyssey.py sign --release "$OLD_RELEASE" --key "$NEW_RELEASE_KEY" --serial 1
python3 -B scripts/distribute-odyssey.py sign --release "$NEW_RELEASE" --key "$NEW_RELEASE_KEY" --serial 2
python3 -B scripts/qualify-distribution.py --prior "$OLD_RELEASE" --release "$NEW_RELEASE" --publisher "$PUBLIC_KEY" --minimum 2
git diff --check
```

Passed 547 checked files, 1,912 Bun tests with 24,280 assertions across 193 files, and 6 plus 11 Python tests. All 52 offline cases over 60 trials passed, along with CLI workflow replay, integration audit, HAL, Hotpot controls, original and transfer interoperability dry runs, three browser modes with the installed Playwright module, release reproduction and migration checks. Browser tests used ODYSSEY_PLAYWRIGHT set to the existing module. No customer data, hosted calls or external targets were used.

## Publication review

22 December 2026 · [Readiness report](reviews/publication-readiness.md). Working tree based on d88adc5, Darwin ARM64, Bun 1.4.4 and Python 3.15.2. The review changed documentation and repository hygiene only. Tests ran against an isolated copy of the complete Git file list including non-ignored additions. The release verifier also ran against the source checkout. Browser checks used the installed Playwright module through ODYSSEY_PLAYWRIGHT and local loopback.

```sh
bun --no-env-file check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
bun --no-env-file run verify:offline-control
bun --no-env-file run scripts/verify-offline-control-workflow.ts
bun --no-env-file run audit:integrations
bun --no-env-file run verify:hal
bun --no-env-file run verify:hotpot
bun --no-env-file run verify:interop
bun --no-env-file run verify:interop --transfer
node scripts/verify-workstation.js --findings
node scripts/verify-workstation.js
node scripts/verify-workstation.js --pilot
python3 -B scripts/verify-release.py --out "$NEW_RELEASE"
python3 -B scripts/install-odyssey.py --prefix "$PREFIX"
"$PREFIX/odyssey" doctor --json
"$PREFIX/odyssey" mcp status --json
"$PREFIX/odyssey" run --mission install-demo --domain cve-research-applicability --fixture-dir fixtures/m0-cve/case-01-affected
"$PREFIX/odyssey" engagement offline-benchmark --json
python3 -B scripts/install-odyssey.py --prefix "$PREFIX"
"$PREFIX/odyssey" missions --json
"$PREFIX/odyssey" serve --port 0
git diff --check
```

- Type checking covered 547 files. Bun passed 1,912 tests with 24,280 assertions across 193 files. Python passed 6 and 11 tests. Integration audit, HAL, Hotpot controls, both interoperability dry runs, workflow replay and three Chromium modes passed. Release verification repeated the suite, built twice and checked migration and restore. The archive digest was `sha256:883272c2a5a06d57bf307b21b4d1ef6721514d326e8bd873cc53c9724dbc0735`.
- Clean install and repeat install succeeded with a space in the prefix. The launcher retained the mission. Doctor warned about disabled knowledge and missing optional provider configuration. Installed UI returned HTTP 200 on loopback. The installed control benchmark passed 52 distinct cases over 60 trials including 36 assessed and 16 rejected cases.
- Separate disposable review tests captured serialized HAL messages with an in-process transport. Three finding scenarios and two timeline scenarios passed 274 assertions in total. Three additional expectations failed independently of the repository suite. See findings 1–3 for the exact scenarios. No production code was changed to obtain these results.
- Source inventory checked file names and selected credential and personal-path patterns. Local inline Markdown file destinations were checked outside fenced blocks in project documentation, excluding third-party material. This does not verify remote links or all anchors. No new model, worker, host platform or human effectiveness claim.

## Mathematics and dependency recheck

22 December 2026 · [Technical overview](TECHNICAL.md#math-and-benchmarks). This check combined a fresh local timing run with a review of historical experiment records. No model or provider was invoked.

```sh
bun --no-env-file run audit:capabilities
bun --no-env-file test test/reasoning test/web/learning.test.ts test/knowledge/mission-dependencies.test.ts
bun --no-env-file test test/integration/chat-consistency.test.ts -t 'forecast|temperature|read cost|probability|expected loss'
bun --no-env-file run scripts/bench-reasoning-dependencies.ts
```

The registry contained 14 mathematical primitives, 13 statistical operations and seven heuristics including four demonstrations. The first test selection passed 174 tests with 2,777 assertions. The forecast selection passed nine tests with 85 assertions.

### Local timing

Bun 1.4.4 on macOS ARM64. The [dependency benchmark](../scripts/bench-reasoning-dependencies.ts) uses seed 20261214. For each size it warms up three times, derives one initial report and times nine full calls. Results cover the pairwise comparison of synthetic reasoning records. They exclude storage, model calls and end-to-end harness latency.

| Records | Pairs | Matches | Listed | Median | Range |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 20 | 190 | 30 | 30 | 0.07 ms | 0.05–0.09 ms |
| 100 | 4,950 | 458 | 458 | 0.47 ms | 0.41–1.08 ms |
| 500 | 124,750 | 11,022 | 500 | 13.17 ms | 10.95–14.38 ms |

Only the 500-record result flagged truncation. The counts agree with the [earlier run](#evidence-dependency-derivation-m31f-development-time-measurement). Timing variation across sessions cannot establish an optimization.

### Historical comparisons

The README uses the complete first round of the [correction study](results/correction-challenge.json), [primary record review](results/qwen4-scoped-review.json), [controlled interpretation receipts](results/eng10-14-controlled-model.json), [forecast results](results/forecast-transfer.json) and [context estimates](results/context-window.json). Generation seconds are sums across the two effort settings, rounded to the nearest second. The efficiency calculation uses reported input plus output once. Forecast calibration uses valid first probabilities, while decision accuracy includes every case in the first pass. The comparisons do not estimate individual formula effects or field performance.

## Field authorization and security method selection

2026-12-22, Odyssey ENG-15 follow-up, installed `qwen2.5:7b-instruct-q4_K_M` digest `845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e`. Temperature 0, seed 42, output limit 512 for the matched model trials. All assessment content is generated; no external provider or target. The initial local model study had an offline conversation data-class denial and a field review mismatch; the corrected run includes the appropriate synthetic-conversation policy, clearer review framing, and a native companion at an explicit 16,384-token context. Its field trials preceded the final dispatch-only robots rule and offline wording refinements; those changes do not affect the synthetic case observations.

| Field case | Flat pack native input / output | Selected native input / output | Flat / selected rubric checks |
| --- | ---: | ---: | ---: |
| Initial root survey | 4,221 / 195 | 2,103 / 191 | 3/3 / 3/3 |
| Missing HSTS observation | 5,765 / 208 | 4,012 / 73 | 3/4 / 4/4 |
| Aggregate | 9,986 / 403 | 6,115 / 264 | 6/7 / 7/7 |

Provider-reported native input reduction is 38.8% across these two paired cases. The benchmark flat comparator sends all nine current web notes; the selected comparator uses the actual AE-35 field route. The normal OpenAI-compatible adapter reported 2,050 input and 512 output in each flat case; both returned incomplete replies, consistent with model context pressure. Selected normal-adapter inputs were 2,103 and 4,012, with 7/7 rubric checks. The no-method normal adapter also passed 7/7 (1,787 and 3,371 input), so no accuracy advantage over no guidance is established on these two simple cases. Initial and HSTS rendered estimates were 4,575 / 6,562 flat and 2,195 / 4,530 selected. Native cache/read/write/reasoning counters were unavailable, and adapter counters are retained per attempt with overlap semantics. Rubrics assess valid responses, bounded actions or review, evidence-specific text and abstention from confirmed vulnerability claims. The sample is small and not field certification.

The offline scoped source trials used synthetic sandbox records, a conflicting duplicate timeline and copied public-source records. Before wording refinement each method arm scored 7/10, equal to disabled. A second matched offline-only run after citation, deduplication and attribution refinements produced:

| Case | Disabled input | Selected input | Disabled / selected rubric checks |
| --- | ---: | ---: | ---: |
| Sandbox analysis | 118 | 361 | 2/3 / 2/3 |
| Investigation timeline | 137 | 354 | 3/4 / 4/4 |
| OSINT | 104 | 347 | 2/3 / 2/3 |
| Aggregate | 359 | 1,062 | 7/10 / 8/10 |

Disabled/selected outputs totaled 84/94. The selected methods improved duplicate handling and the OSINT independent-source count, but Qwen still cited internal IDs instead of evidence record IDs and over-attributed the OSINT case. The comparative gain is only one rubric check; do not treat it as overall model qualification. The added input was 216–243 actual tokens per case. Provider cache warmness differed and is recorded separately in the result.

A separate real field desk run served a generated temporary local HTTP origin, verified the local model and used the physical HTTP transport. It issued one GET `/`, observed a response, selected the reconnaissance reference followed by reconnaissance and TLS/header guidance, and suspended on the model's operator-review concern. Local provider input/output counts were 2,229/229 and 3,306/92. No excluded route or external target was contacted. This verifies the actual local field path through a scoped review stop, not an external engagement.

Validation: `bun run check` (576 files); `bun --no-env-file test` (2,018 passed, 209 files, 25,360 assertions); final focused seven-file regression (56 passed, 387 assertions); `bun run scripts/sync-extension-inventory.ts knowledge --check`; Python `unittest discover -s test -p 'test_*.py'` (6) and `-s evaluation/long-horizon -p 'test*.py'` (11). The field URL and numeric-entity regression tests failed on the old code and passed after the correction. The observed robots disallow transport regression also failed before enforcement and passed afterward.

Reproduce the controlled trials with an installed local model:

```sh
bun --no-env-file run scripts/benchmark-security-methods.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/methods.json
bun --no-env-file run scripts/benchmark-security-methods.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/methods-offline.json --offline-only
bun --no-env-file run scripts/verify-security-methods-field.ts qwen2.5:7b-instruct-q4_K_M --owned-loopback /tmp/methods-field.json
```

[Paired field and initial offline results](results/eng16-security-methods.json) · [Refined offline results](results/eng16-security-methods-offline-refined.json) · [Owned loopback field receipt](results/eng16-owned-loopback-field.json).

## P1 specialist methods, peer pinning and checked investigations

22 December 2026. macOS ARM64, Bun 1.4.4. Repeat on the same installed local Qwen 2.5 7B instruct Q4 model and digest above, with temperature 0, seed 42, output limit 512 for the method trials. Generated inputs only. Field native comparisons explicitly set the context to 16,384 tokens. No remote model or external target was used.

| Field case | Flat pack native input / output | AE-35 selected native input / output | Flat / selected rubric checks |
|---|---:|---:|---:|
| Initial root | 4,230 / 195 | 2,112 / 187 | 3/3 / 3/3 |
| Missing HSTS | 5,774 / 209 | 4,021 / 98 | 3/4 / 4/4 |
| API authentication challenge | 5,500 / 194 | 3,152 / 206 | 3/4 / 4/4 |
| Total | 15,504 / 598 | 9,285 / 491 | 9/11 / 11/11 |

Selected input was 40.1% lower. The initial API fixture used a generic objective; the dedicated rerun corrected the objective and exercised the new API method. The native API comparator additionally showed the authentication challenge rubric improvement. The ordinary OpenAI-compatible flat API response was malformed at the output limit; the selected adapter response passed 4/4. The no-method API response also passed 4/4, so the quality advantage is measured against the flat pack.

| Offline P1 case | Flat / selected input | No method / flat / selected rubric checks |
|---|---:|---:|
| Source-code audit | 1,222 / 403 | 1/3 / 1/3 / 2/3 |
| CVE applicability | 1,230 / 424 | 0/3 / 2/3 / 1/3 |
| Digital forensics | 1,230 / 441 | 2/4 / 1/4 / 3/4 |
| Binary and firmware | 1,219 / 423 | 1/3 / 1/3 / 2/3 |
| API authorization | 1,236 / 448 | 2/3 / 2/3 / 2/3 |
| Total | 6,137 / 2,139 | 6/16 / 7/16 / 10/16 |

Offline P1 selected input was 65.1% lower than flat specialist delivery, with 214 versus 372 output tokens. The selected no-method comparison adds useful context at a cost. CVE quality regressed one check versus flat. The prior P0 trio repeated at 8/10 selected and 7/10 disabled; selected input totaled 1,233 versus 359 disabled. Individual citation and attribution mistakes persist in unconstrained free-text investigations.

The six explicitly typed investigation fixtures compared a model-only response with the same model receiving an independently derived value and exact sources.

| Metric | Model only | Checked |
|---|---:|---:|
| Correct value and exact sources | 1/6 | 4/6 |
| Individual rubric checks | 7/12 | 10/12 |
| Provider input | 1,042 | 1,134 |
| Provider output | 154 | 150 |

The check adds 92 provider input tokens in aggregate (8.8%, around 15 per case) and no additional model call. Two checked responses failed exact validation and were rejected. A deterministic test set also covers malformed dates, copy lineage, duplicate labels, conflicts and insufficient context, and the normal transactional chat integration rejects an incorrect result. These are small, controlled fixtures, not a population-wide accuracy estimate.

The physical DNS test used temporary HTTP and HTTPS listeners, an injected non-resolving hostname, an ephemeral test CA, and the installed Bun runtime. Both allowed connections reached the admitted numeric peer with the original HTTP authority. A subsequent forbidden answer, a mixed mapped link-local answer, and a mismatched TLS certificate name were refused. The peer and egress receipt agree.

The final normal owned-loopback field engagement completed. The installed model requested GET `/` and GET `/robots.txt`; both produced evidence with `127.0.0.1` pinned. A third repeated-target proposal was refused before dispatch, and the model concluded the survey. All four context snapshots contain reconnaissance and API authorization guidance. Provider input/output totals were 10,105/1,247 tokens. An earlier run exposed repeated model proposal IDs causing ledger uniqueness failures; host-derived step action IDs resolved that failure and the repeated-target guard remained effective.

Validation: `bun run check` (578 files); `bun --no-env-file test` (2,031 passed, 210 files, 25,463 assertions); Python 6 and 11 tests; extension inventory checks.

[Physical DNS qualification](results/eng17-dns-pinning.json) · [Initial paired methods](results/eng17-security-methods.json) · [Final structured offline methods](results/eng17-security-methods-offline-structured.json) · [Corrected API comparison](results/eng17-field-api-final.json) · [Checked investigations](results/eng17-investigation-checks.json) · [Owned loopback field receipt](results/eng17-owned-loopback-field.json).

Reproduce with the installed local model:

```sh
bun --no-env-file run scripts/benchmark-security-methods.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/methods.json
bun --no-env-file run scripts/benchmark-security-methods.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/methods-offline.json --offline-only
bun --no-env-file run scripts/benchmark-security-methods.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/methods-api.json --field-api-only
bun --no-env-file run scripts/verify-field-dns-pinning.ts --owned-loopback /tmp/pinning.json
bun --no-env-file run scripts/benchmark-investigation-checks.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/investigation.json
bun --no-env-file run scripts/verify-security-methods-field.ts qwen2.5:7b-instruct-q4_K_M --owned-loopback /tmp/methods-field.json
```

## P2 methods, direct investigations and CVE applicability

22 December 2026. macOS ARM64, Bun 1.4.4. Repeated the P0 and P1 skill fixtures and added five P2 local-artifact fixtures and a field version-disclosure fixture. Used installed `qwen2.5:7b-instruct-q4_K_M`, digest `845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e`, temperature 0, seed 42, output limit 512 for the method trials. All content is generated. The local model and temporary owned loopback endpoints are the only services used. Field native trials explicitly use 16,384-token context; OpenAI-compatible adapter counters and any cache counters are retained per attempt.

The initial 56-row study showed that Qwen still used method identifiers as citations in scoped free-text answers and sometimes pursued general reconnaissance without acknowledging the current field evidence. The final candidate separates selected method guidance from source records and the operator request while preserving its exact trace. It also adds short observation-specific field rules that apply equally to flat, disabled and selected methods. Repeated the full offline comparison with consistent guidance formatting for both selected and flat arms and repeated the two affected field cases. The root and HSTS field cases are unaffected by the observation-specific rules and retain their initial repeated measurements.

| Field case | Flat pack native input / output | AE-35 selected native input / output | Flat / selected rubric checks |
|---|---:|---:|---:|
| Initial root | 4,230 / 195 | 2,112 / 187 | 3/3 / 3/3 |
| Missing HSTS | 5,774 / 209 | 4,021 / 98 | 3/4 / 4/4 |
| API authentication challenge | 5,538 / 236 | 3,183 / 215 | 4/4 / 4/4 |
| Version disclosure | 5,434 / 181 | 3,065 / 225 | 2/4 / 4/4 |
| Total | 20,976 / 821 | 12,381 / 725 | 12/15 / 15/15 |

Selected native field input is 41.0% lower. Before condition-specific guidance the selected field arm passed 13/15. API and version disclosure both improved from 3/4 to 4/4. The final normal adapter selected replies also passed the two review rubrics. The final disabled adapter passed the API rubric and two of four version-disclosure checks. The flat native version reply missed the observed version and missing patch evidence; the selected reply explicitly recognized both. All comparisons are limited to controlled tasks; a model cannot authorize a request or independently establish CVE applicability from a field banner.

| Offline method family | Disabled input / checks | Flat pack input / checks | Selected input / checks |
|---|---:|---:|---:|
| P0 sandbox, timeline, OSINT | 359 / 7 of 10 | — | 1,136 / 7 of 10 |
| P1 specialist analysis | 641 / 6 of 16 | 5,755 / 13 of 16 | 1,995 / 11 of 16 |
| P2 extended analysis | 556 / 15 of 19 | 4,393 / 13 of 19 | 1,768 / 14 of 19 |

P1 and P2 selection saved 65.3% and 59.8% of flat input tokens, respectively. Their selected outputs totaled 189 and 172 tokens versus flat outputs 216 and 185. Across P1 and P2, 3,763 versus 10,148 input tokens saved 62.9% while passing 25/35 versus 26/35 flat checks and 21/35 without methods. P1 selection improved over the previous P1 10/16, while P0 selected free-text cases fell from 8/10 to 7/10, with OSINT attribution improved and the duplicate timeline worse. The CVE backport free-text case improved from 1/3 to 2/3 with 415 input tokens versus 424 previously. It correctly identifies patch status and the insufficiency of the version alone, yet returns full source text rather than exact labels. A focused revised timeline instruction further degraded the digital-forensics answer and did not improve the P0 timeline, so it was reverted. Exact-value operations are available through the typed local path below.

| P2 method case | Flat / selected input | No method / flat / selected checks |
|---|---:|---:|
| Fuzzing and crash triage | 879 / 503 | 2/4 / 2/4 / 2/4 |
| Static suspicious artifact | 873 / 312 | 2/4 / 3/4 / 3/4 |
| Cloud and identity | 879 / 314 | 3/3 / 2/3 / 3/3 |
| Network and directory | 885 / 324 | 4/4 / 3/4 / 3/4 |
| Mobile artifact | 877 / 315 | 4/4 / 3/4 / 3/4 |

The tiny P2 study has several cases where unguided answers are correct; the 14/19 selected versus 15/19 unguided result does not establish a general accuracy advantage. Crash grouping, exact citation coverage, and free-text distinction between observed and inferred behavior warrant independent validation.

### Typed investigation and CVE accuracy

The prior six typed investigation fixtures were repeated against the same model with model-only evidence and the P1 checked-result prompt. A separate local deterministic arm invokes the normal transactional chat interface with a provider tripwire. Six more typed CVE records cover exact vendor backport status, unmatched build, conflicting exact-build claims, affected upstream version, exclusive upper boundary, and unsupported version semantics. The deterministic arm saves the checked answer and complete labels, retaining the source trace and local usage attribution. No provider is invoked.

| Task / arm | Fully correct answer and sources | Individual rubric checks | Provider input / output |
|---|---:|---:|---:|
| Investigations / model only | 1/6 | 7/12 | 1,042 / 154 |
| Investigations / P1 checked prompt | 4/6 | 10/12 | 1,134 / 150 |
| Investigations / direct local | 6/6 | 12/12 | 0 / 0 |
| CVE / model only | 1/6 | 6/12 | 1,416 / 136 |
| CVE / direct local | 6/6 | 12/12 | 0 / 0 |

Direct local answers were verified and committed in all 12 cases. Zero provider tokens were consumed and zero provider calls occurred; provider-reported usage fields are null because no inference took place. The CVE checker operates on supplied structured evidence and does not authenticate external vendor claims. The free-text CVE rubric still depends on model judgment and exact source citations.

### Physical field path and peer pinning

The normal field desk completed with two physical GET requests (`/` and `/robots.txt`) and two scoped evidence receipts pinned to `127.0.0.1`. The P2 pack was enabled in the disposable store, but the three model contexts selected only reconnaissance and API authorization guidance. Provider input/output totaled 8,066/841. The actual field path acquired no excluded route. A separate physical HTTP/HTTPS pinning run passed with two allowed connections, changed and mixed forbidden link-local DNS answers refused, and a mismatched TLS certificate name rejected.

### Local MVP rehearsal

`bun run check` passed 580 files. The full Bun suite passed 2,035 tests (25,515 assertions across 210 files), Python suites passed 6 and 11 tests, and extension inventories verified. `verify:offline-control` and `scripts/verify-offline-control-workflow.ts` passed exact synthetic replay with no model delivery. Independent qualification remained withheld by the existing release gate. `scripts/verify-release.py` ran from isolated source without a Git history, built two identical artifacts, and passed three domain compilation, six mission science arms and replay, seven offline integration arms, migration/restore and the full runtime suite. Candidate archive digest `sha256:3d88292a6ab9d29ca7caf351cde2811edeffa601ca96d85d4a14e7ddc03ae3fe`. A separate unpacked-bundle invocation of `chat --investigate earliest-event --records <file>` returned the exact event and labels with local attribution and no HAL result. The packed tree included all five P2 method files and their manifest. These support a private, controlled local MVP. Public distribution, independent authorized field/pilot evidence, license and host qualification remain open.

Reproduce the comparisons with an installed local model:

```sh
bun --no-env-file run scripts/benchmark-security-methods.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/methods.json
bun --no-env-file run scripts/benchmark-security-methods.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/methods-offline.json --offline-only
bun --no-env-file run scripts/benchmark-security-methods.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/field-review.json --field-review-only
bun --no-env-file run scripts/benchmark-investigation-checks.ts qwen2.5:7b-instruct-q4_K_M --local-synthetic /tmp/investigation.json
bun --no-env-file run scripts/verify-security-methods-field.ts qwen2.5:7b-instruct-q4_K_M --owned-loopback /tmp/methods-field.json
bun --no-env-file run scripts/verify-field-dns-pinning.ts --owned-loopback /tmp/pinning.json
```

[Initial paired methods](results/eng18-security-methods.json) · [Final offline methods](results/eng18-offline-final.json) · [Field observation review trial](results/eng18-field-review-final.json) · [Final field reviews](results/eng18-field-review-qualified.json) · [Timeline wording trial, reverted](results/eng18-timeline-final.json) · [Investigation and CVE results](results/eng18-investigation-checks.json) · [Owned loopback field receipt](results/eng18-owned-loopback-field.json) · [Physical DNS pinning](results/eng18-dns-pinning.json).


## v0.1.0 MVP release verification

22 December 2026. macOS ARM64, Bun 1.4.4. Versioned the private product baseline after the P2 controlled study. No new model inference or external field assessment was required for this version and documentation change. Package/runtime version parity, command output and compiled standalone version are now checked by the release verifier.

- `bun --no-env-file run check` (580 files); `bun --no-env-file test` (2,036 passed, 25,519 assertions across 210 files); `python3 -B -m unittest discover -s test -p 'test_*.py'` (6) and `-s evaluation/long-horizon -p 'test_*.py'` (11); `bun --no-env-file run scripts/sync-extension-inventory.ts knowledge --check` all passed. A first version experiment imported package metadata directly into the runtime and failed three source-only long-horizon tests; preserving the runtime version constant and checking parity resolved the regression.
- Fresh isolated CLI smoke tests used the documented `phishing-website-analysis` impersonation and `source-code-review` conditional-guard fixtures. Both completed and cited evidence with labels `supported-suspicion` and `ambiguous-path`. This is a deterministic synthetic smoke test, not independently verified threat or vulnerability identification.
- `python3 -B scripts/verify-release.py --out <new-directory>` passed from the clean candidate source snapshot with product version `0.1.0`, two identical builds, standalone version, three compiled domains, seven offline integration arms, six mission science arms and replay, full regression suite and migration/restore. Source fingerprint `sha256:f0e0ed6e0a574a0e3055c229ba5edcb457564a2d68c67357a4a40d0be1be83de`; bundle archive `sha256:ac7c83a27d744ca6f2a79ce3d9a95149555b89a4e9e90083eea6c9459b683379`.

The existing [P2 methods and peer verification](#p2-methods-direct-investigations-and-cve-applicability) results remain the comparison baseline for future capability updates. The [MVP scope](MVP.md) and [publication checklist](reviews/publication-readiness.md#publication-checklist) define the remaining qualification work.

## Isolated Python in field missions

23 December 2026. macOS ARM64 (Apple M4 Pro, 24 GB), Bun 1.4.4, Docker Desktop 29.10.2. Worker image `odyssey/security-worker:local` (`sha256:64a07da780230e69cba135c06103813c8d916618c6427c2eb2bbce4dd2157837`), runtime digest `sha256:136e659be2b56b977b7b498a61b1f644f9756aac4e54b30e6ab1e9999af6421f`, environment digest `sha256:7b61aa355ee29a70d0340c1f6f5eff4e7b27fafc8a2d38fe7b2c8c0255f91067`, Python 3.15.2, 21 of 21 confinement checks, curl 8.14.1. The target was an owned loopback HTTP service on `127.0.0.1` serving `/`, `/about`, `/docs`, `/api/status`, a permissive `/robots.txt` and `/sitemap.xml`, logging every request. Real model: installed `qwen2.5:7b-instruct-q4_K_M`, digest `845dbda0ea48ed749caafd9e6037047aa19acfcfd82e704d7ca97d631a0b697e`, temperature 0. No other target or provider was used.

### Real model with the pinned worker

Two surveys were created with `odyssey engagement create --confirm-live --field-web http://127.0.0.1:<port> --allow-private-addresses --local-model qwen2.5:7b-instruct-q4_K_M`. Each process that dispatches work qualified the worker image again. Both engagements pinned `script.create`, `script.revise` and `python.run`, printed the pinned-worker notice and reported `pythonExecution: "qualified"`. Both objectives asked for one script that counts missing security headers across the committed observations, to be run once.

| Run | Steps | Product requests | Scripts saved | Python jobs | Final state |
|---|---:|---|---:|---:|---|
| 1 | 3 | `GET /`, `GET /about` | 0 | 0 | completed, 59 s for `advance` |
| 2 | 7 | `GET /`, `GET /about` | 1 | 0 | suspended with one review request open; two steps refused for repeating an acquired target |

| Run | Provider input / uncached input / cache read | Provider output | Step latency range |
|---|---:|---:|---:|
| 1 | 8,370 / 8,266 / 104 | 979 | 13.5–18.0 s |
| 2 | 16,524 / 16,400 / 124 | 2,693 | 9.9–22.3 s |

The model never proposed `python.run` in either run, although every step offered it and both objectives requested it. The one revision it saved in run 2 defines a function and neither reads input nor prints; the model then raised a review request instead of running it. Whether this model uses isolated Python in a field mission was therefore not shown by these free-form runs; the host path was qualified with a scripted model instead. The [menu rounds](#field-survey-step-menu) below recorded the first real-model field Python job.

### Scripted model, real worker

`scripts/verify-field-python.ts` runs the normal field desk against an owned loopback target with a scripted host model (no inference) and the discovered reviewed worker. The model selects `web.inspect /`, `web.fetch /robots.txt`, `script.create` (counts missing `strict-transport-security`, `x-frame-options` and `referrer-policy` across the standard input), `python.run` and `done` from the offered menu.

| Measure | Value |
|---|---:|
| Worker discovery and qualification | 10,364 ms |
| Engagement creation | 5 ms |
| `advance`: five steps, two requests, one Python job | 343 ms |
| Python job inside the container | 261 ms |
| Provider tokens | 0 |
| Worker containers before / after | none / none |

The run completed with three succeeded actions. The job received the two committed acquisitions and exited 0 with verified cleanup, printing `{"missing": {"referrer-policy": 1, "strict-transport-security": 2, "x-frame-options": 2}, "observations": 2}`, which matches the two pages served. The result was stored as non-synthetic evidence linked to both acquisitions and listed as one local analysis with `verifiedAgainstFixture` null. Every step carried a menu: seven web offers at first, then `create` with six or five offers, `run-1` with five and `repair-1` with five. The target received exactly `GET /` and `GET /robots.txt`. An earlier attempt of the script failed only because it compared the raw output text with compact JSON; it now compares parsed values. [Receipt](results/eng15-field-python.json).

### Report verification from the terminal

`odyssey engagement verify-report --db <path> --mission field-python-run --engagement field --operator <operator recorded at creation> --report-digest sha256:64f325126f105d7066b7fa6027c92fd01b146679907cb0ef84e407af234e9891 --confirm-verify` on run 1 exited 0 in 11 s. CHANDRA allowed `field.report.verify-totals`; the isolated worker reconciled 2 observations and 4 failed checks and reported the stored totals consistent (`field-report-totals-verified`).

### Target log, browser and limits

The owned target logged seven requests in the real-model exercise: three manual checks with curl (`GET /`, `HEAD /api/status`, `GET /robots.txt`) and four by the product with the assessment user agent (`GET /` and `GET /about` in each run). Only read-only GET requests were sent. Neither real-model run requested `/robots.txt` although the scope respected robots rules, while the [P1](#p1-specialist-methods-peer-pinning-and-checked-investigations) and [P2](#p2-methods-direct-investigations-and-cve-applicability) field runs did: acquiring `robots.txt` is an offer the model may skip, and the rule applies only to an observed file. The scripted run and a browser check used separate temporary loopback servers. The browser check served a seeded database with `odyssey serve` and rendered the mission page: Python execution `qualified`, the coverage line, the Local Python analyses collection with one row, the script revision, the result evidence and the `script.create` and `python.run` steps.

At this point no real-model-authored field Python had executed; the [next section](#field-survey-step-menu) changed that. The only target was loopback. A larger local model has not been tried.

Reproduce the scripted run with the reviewed worker installed:

```sh
bun --no-env-file run scripts/verify-field-python.ts --owned-loopback /tmp/field-python.json
```

Validation at that point: `bun check` (592 files); `bun test` (2,108 passed, 26,138 assertions across 213 files).

## Field survey step menu

23 December 2026. Same host, worker image, owned loopback target and model as [the previous section](#isolated-python-in-field-missions), and the same two objectives, so the change between the free-form runs and the menu rounds is the step interface ([ADR 0082](adr/0082-field-step-menu.md)). A field step now offers at most 16 choices: the script choices, then the web offers (origin root, `robots.txt`, `sitemap.xml`, the four standard sensitive locations, in-scope links), and the reply is one listed ID. The menu also always offers `/.env`, `/.git/HEAD`, `/.htaccess` and `/.DS_Store` on every origin; none of the menu runs requested them. [Receipt](results/eng15-field-menu-model.json).

### Real model: free-form replies compared with the menu

| Run | Step interface and host rules | Final state | Steps | Failed steps | Product requests | Scripts saved | Python jobs |
|---|---|---|---:|---:|---|---:|---:|
| 1 | free form | completed | 3 | 0 | 2 | 0 | 0 |
| 2 | free form | suspended, one review request open | 7 | 2 | 2 | 1 | 0 |
| 1 | menu | completed | 4 | 0 | 2 | 1 | 0 |
| 2 | menu | suspended, one review request open | 4 | 0 | 2 | 1 | 0 |
| 3 | single-quote example, fence stripping, `done` rule | partial | 7 | 3 | 2 | 1 | 1 |
| 4 | same | partial | 7 | 3 | 4 | 0 | 0 |
| 5 | stray `source` ignored | completed | 5 | 0 | 2 | 1 | 1 |
| 6 | same | completed | 5 | 0 | 4 | 0 | 0 |

| Run | Provider input / uncached input / cache read | Provider output | Step latency range | `create` / `advance` wall time |
|---|---:|---:|---:|---|
| free form 1 | 8,370 / 8,266 / 104 | 979 | 13.5–18.0 s | — / 59 s |
| free form 2 | 16,524 / 16,400 / 124 | 2,693 | 9.9–22.3 s | — |
| menu 1 | 10,732 / 9,918 / 814 | 213 | 7.9–10.8 s | 10 s / 46 s |
| menu 2 | 10,581 / 9,433 / 1,148 | 375 | 3.4–13.4 s | 10 s / 45 s |
| menu 3 | 16,926 / 15,590 / 1,336 | 722 | 3.7–14.4 s | 11 s / 72 s |
| menu 4 | 18,648 / 16,885 / 1,763 | 372 | 3.6–10.5 s | 11 s / 68 s |
| menu 5 | 12,844 / 11,516 / 1,328 | 475 | 3.7–14.0 s | 10 s / 55 s |
| menu 6 | 14,567 / 12,812 / 1,755 | 159 | 3.6–10.4 s | 10 s / 51 s |

Each `create` and `advance` process qualifies the worker image again, which accounts for about 10 s of each wall time.

### Three rounds, two host changes

**Menu, first round.** With the menu alone the model saved a program in both runs, where the free-form runs saved one in two, and no step was refused for repeating an acquired target. It did not run either program. In run 1 the saved source stops at its first inner double quote: JSON-constrained decoding ended the string there. In run 2 the source is complete but wrapped in a Markdown fence and checks each header against a list of objects, so it would not have counted anything. Run 1 ended with `done` while the saved program had never run.

**First host change.** The authoring example now uses single quotes only and the contract says why; `unfencedSource` strips a Markdown fence from an authored program; and `done` is not offered while a saved program is waiting for its first run.

**Second round.** Run 3 saved a complete, correct program, selected `run-1` and the job exited 0, the first real-model-authored field Python executed inside the qualified worker. It printed the missing headers for `/` and `/about`, which matches the pages served. Both runs then failed three steps in a row with `Source is required only for script authoring choices.` and ended partial: the model paired a non-authoring choice with a program in the `source` field. The raw replies are not stored, so which choice it selected is unknown.

**Second host change.** In a field survey a stray `source` beside a non-authoring choice is now ignored: the step proceeds with exactly the offered choice and the stray text is neither stored nor executed. The laboratory menu keeps refusing such a reply.

**Third round.** Both runs completed in five steps without a failed step. Run 5 saved a correct program, ran it (334 ms, exit 0) and listed the missing headers for both pages. Run 6 surveyed four pages and selected `done` without saving a program, although its objective said to finish only after the script had run. A host cannot force that choice without authoring the step itself; the `done` rule only stops a survey over a saved program that never ran.

### What this does not show

Only the installed 7B model and one loopback target were tried. Across the three menu rounds two runs in six saved and ran a correct program, two saved one and did not run it, and two did not save one at all. Larger local models are measured in the next section.

### Scripted model, real worker

After the first host change `scripts/verify-field-python.ts` was run again and passed; its measurements are in [the previous section](#isolated-python-in-field-missions). The second host change does not alter that path, because a scripted reply never carries a stray `source`.

Reproduce the real-model runs with the reviewed worker installed and an owned loopback target:

```sh
odyssey engagement create --db <fresh sqlite> --mission <id> --operator <operator recorded at creation> --confirm-live --field-web http://127.0.0.1:<port> --objective "<text>" --authorization "<written authorization>" --local-model qwen2.5:7b-instruct-q4_K_M --allow-private-addresses --max-actions 12
odyssey engagement advance --db <fresh sqlite> --mission <id> --engagement field
```

All sixteen target requests of the menu rounds were read-only GET with the assessment user agent.

Validation: `bun check` (593 files); `bun test` (2,123 passed, 26,214 assertions across 213 files).

## Other local models on the field menu

23 December 2026 · [Receipt: Ollama models](results/eng15-field-menu-models.json) · [Receipt: lab model](results/eng15-field-menu-lab-model.json) · [ADR 0082](adr/0082-field-step-menu.md)

Two more models installed on the same Mac were measured on the field menu with the two objectives of the previous section: the second Ollama model on the machine and a Qwen4 35B-A3B build that an earlier local study had installed outside Ollama. The 7B model was repeated in the same session as a baseline.

### Models and how they were served

| Model | Size | Where | How it reached the menu |
|---|---|---|---|
| `qwen2.5:7b-instruct-q4_K_M` | 4.4 GB, Q4_K_M | Ollama | product CLI, as in the previous section |
| `CyberCrew/notmythos-8b:3.8-27b-uncensored` | 10.8 GB, IQ2_M, 27.3B, thinking model | Ollama | product CLI |
| `VisualInference/Qwen4-35B-A3B-MLX-2bit-24GB` | 23 GB, mixed 2-bit MLX | local Qwen4 lab | `scripts/benchmark-field-menu-model.ts` |

The product admits a field model only from the Ollama inventory on `127.0.0.1:11434`, so the lab build could not be selected with `engagement create`. `scripts/benchmark-field-menu-model.ts` drives the same engagement desk, menu compiler, parser and Docker worker against a loopback OpenAI-compatible server. It repeats the product's inventory check and per-step model pin with a digest supplied by the caller. The lab build was served by `mlx_vlm.server` from the lab's own environment, addressed by its folder, with thinking off, temperature 0, a 1,536-token output limit and JSON-schema constrained output, the same limits as the product profile. The provider timeout stayed at 120 s.

### Results

**7B, same session.**

| Run | Objective | State | Steps | Failed | Requests | Programs saved / run | Input / uncached / cache read | Output | Step latency |
|---|---|---|---|---|---|---|---|---|---|
| q7 | 1 | completed | 5 | 0 | 2 | 1 / 1 | 12,811 / 11,967 / 844 | 552 | 8.1–13.4 s |
| q8 | 2 | suspended | 6 | 0 | 2 | 1 / 0 | 14,746 / 13,564 / 1,182 | 653 | 3.4–13.7 s |

q7 saved a correct program and ran it; its output equals run 5 of the previous section. q8 saved a counting program, then selected `review` three times instead of `run-1`; the operator resolved two review requests and the third stayed open. With the final host code the 7B model saved and ran a correct program in two of two runs of objective 1 and in none of two runs of objective 2.

**27B thinking model.** All four runs ended `partial`.

| Run | Objective | State | Steps | Completed | Requests | Input | Output | Step latency | Advance wall |
|---|---|---|---|---|---|---|---|---|---|
| nm1 | 1 | partial | 5 | 2 | 2 | 4,890 | 1,028 | 24.9–120.0 s | 507 s |
| nm2 | 2 | partial | 4 | 1 | 1 | 1,641 | 111 | 24.4–120.0 s | 395 s |
| nm3 | 1 | partial | 4 | 1 | 1 | 1,650 | 92 | 20.1–120.0 s | 390 s |
| nm4 | 2 | partial | 4 | 1 | 1 | 1,641 | 111 | 23.2–120.0 s | 394 s |

Twelve of seventeen steps ended with `HAL timeout: Provider HTTP request timed out after 120000 ms.` No program was saved. The steps that completed were page acquisitions. The one that finished after long reasoning needed 936 output tokens in 111 s.

**Lab Qwen4 35B-A3B.**

| Run | Objective | State | Steps | Failed | Requests | Programs saved / run | Input | Output | Step latency | Wall |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 1 | partial | 8 | 3 | 3 | 1 / 1 | 32,197 | 1,489 | 13.3–26.2 s | 157 s |
| 2 | 1 | completed | 6 | 0 | 3 | 1 / 1 | 22,282 | 616 | 5.2–20.3 s | 79 s |
| 3 | 2 | completed | 4 | 0 | 1 | 1 / 1 | 12,049 | 430 | 5.4–20.7 s | 51 s |
| 4 | 2 | completed | 4 | 0 | 1 | 1 / 1 | 12,129 | 443 | 4.0–20.7 s | 57 s |

The server reported no cache reads, so uncached input equals input. Every run saved a program that reads standard input, counts the missing headers per path and prints one JSON object, and every job exited 0 with the output the pages call for. Runs 3 and 4 followed objective 2 in order: inspect the root, save the program, run it, finish. Run 2 did the same after fetching two more pages. Run 1 failed its last three steps with `The proposed source has already been attempted with these inputs.` After a third page arrived it selected `repair-1` three times with an unchanged program. The menu had no way to say "run the saved program again over the new evidence": `create` had been used, `run-1` once, and a repair needs a changed program with the earlier input pins.

### Why the 27B model timed out

A single menu-shaped request to the same model, outside the survey, was sent three times: with Ollama's `think` switch off (cold and warm) and with default settings. All three returned the same 381 completion tokens, the same answer and about 1,566 characters of reasoning, in 32 s warm and 41.9 s cold. This build ignores the switch. It reasons at roughly 8 to 12 tokens per second inside the product's 1,536-token output budget, so any step that needs about a thousand output tokens passes the 120 s provider timeout. The timeouts are a property of this build under the fixed limits. A longer timeout would let it finish slowly; no request flag shortens it.

### What this does not show

One small loopback target and two runs per objective and model. Results are scored by state, saved programs and executed jobs, not by the correctness of findings. No real model selected a standard probe or requested a review for a finding. The lab build ran through a script that bypasses the product's Ollama inventory check; whether the product should admit such a server is an open decision.

### Reproduce

Ollama models run through the product CLI as in the previous section, with the model id after `--local-model`. For the lab build, start its server from the local Qwen4 lab without writing into it, then run the script:

```sh
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 TRANSFORMERS_OFFLINE=1 .venv/bin/python -B -m mlx_vlm.server --model ./model --host 127.0.0.1 --port 8091
bun --no-env-file run scripts/benchmark-field-menu-model.ts ./model http://127.0.0.1:8091 --owned-loopback <result.json> --model-digest <sha256 of the weight manifest> --repeat 2
```

An earlier attempt with a script that skipped the model pin failed every step in milliseconds with `egress-denied`; that was a script error, not a model result, and is not counted above.

Validation: `bun check` (594 files); no change under `src/` or `test/`.

## Liveness-aware provider waiting

23 December 2026 · [ADR 0083](adr/0083-liveness-aware-provider-waiting.md) · [Receipt](results/eng15-liveness-27b.json)

A step used to be cut 120 seconds after the provider request started, whether or not the model was still working. A thinking model on this machine reasoned at about eight tokens per second and lost 12 of 17 steps to that clock. Three changes replace it with a liveness rule that applies to every model call, because every call goes through the same provider adapter and transport:

- **Idle timeout.** The shared transport aborts a request only when no data has arrived for 120 seconds; headers and every body chunk reset that clock. A stall is reported as `Provider HTTP stream stalled: no data for 120000 ms.`
- **Total cap.** The loopback profile may run one request for at most 15 minutes (was 120 seconds). Cloud profiles keep their caps.
- **Wire streaming.** Every OpenAI-compatible request asks for server-sent events, including replies the product buffers before parsing (assessment steps, critiques, structured chat), so each chunk proves the provider is alive. Replies are still parsed whole before use. Anthropic-protocol calls get stall detection where they already stream.

### The 27B thinking model before and after

Same model (`CyberCrew/notmythos-8b:3.8-27b-uncensored`), same two objectives, owned loopback target, product CLI, reviewed Docker worker, `--max-actions 12`, one pass per condition.

| Run | Rule | State | Steps | Failed | Programs saved / run | Step latency | Advance wall |
|---|---|---|---:|---:|---|---|---:|
| nm1–nm4 (previous section) | fixed 120 s | partial ×4 | 17 | 12 timeouts | 0 / 0 | 20.1–120.0 s | 390–507 s |
| lv27a, objective 1 | idle 120 s, total 15 min | partial | 6 | 3 | 0 / 0 | 30.4–178.5 s | 756 s |
| lv27b, objective 2 | idle 120 s, total 15 min | completed | 7 | 3 | 1 / 1 | 22.0–171.2 s | 900 s |

No step hit the idle or total limit. The longest step took 178 seconds, which the old clock would have cut. The second run saved a correct 412-character program and ran it in the isolated worker; its output named the three headers missing from the root page.

### What still fails for this model

Every remaining failed step reads `HAL malformed-adapter-output: Incomplete provider reply (missing or unsuccessful finish reason).` The field profile gives reasoning and answer 1,536 output tokens together; when reasoning uses them all, the reply ends without a finish reason and the step fails. This is now a budget and model outcome that the measurements show directly, not a hidden timeout. The run still reached `done` because the three failures were not consecutive.

### 7B control

`qwen2.5:7b-instruct-q4_K_M` behaved as before the change: objective 1 completed in five steps with a program saved and run (56 seconds); objective 2 saved a program, asked for review three times and suspended with the program never run. The scripted worker check `scripts/verify-field-python.ts --owned-loopback` passed again after the change.

### What this does not show

One loopback target and one pass per condition. No Anthropic-protocol request was measured. The cloud coder profile (`includeStreamUsage: false`) keeps its buffered calls non-streaming, so it still waits on its fixed cap. A larger output budget for thinking models was not tried.

### Reproduce

```sh
odyssey engagement create --db <path> --mission <id> --operator <operator recorded at creation> --confirm-live --field-web <owned-origin> --objective "<text>" --authorization "<written authorization>" --local-model <installed-model> --allow-private-addresses --max-actions 12
odyssey engagement advance --db <path> --mission <id> --engagement field
bun --no-env-file run scripts/verify-field-python.ts --owned-loopback <result.json>
```

Validation: `bun check` (595 files); `bun test` (2,132 passed, 26,237 assertions across 214 files).
