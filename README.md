![Odyssey — A harness for cybersecurity operations](docs/assets/odyssey-banner.jpg)

# Odyssey

**Odyssey v0.1.1 is an open-source, local-first cybersecurity intelligence and assessment harness.** Investigate security evidence in a local workspace and hand another reviewer the sources, decisions and open questions behind each finding.

[MVP capabilities](docs/MVP.md) · [Milestone status](docs/milestones/README.md) · [Future roadmap](docs/ROADMAP.md#after-v01) · [Operational chat and intelligence](docs/OPERATIONS.md) · [Install](#how-to-install) · [Run](#how-to-run) · [Math and benchmarks](#math-and-benchmarks) · [Skills and MCP](#skills-and-mcp) · [Components](#how-odyssey-works) · [Case review](#how-a-case-moves-through-odyssey) · [Chat](#what-reaches-a-model) · [Team review](docs/TEAM.md) · [Readiness review](docs/reviews/publication-readiness.md) · [Contributing](CONTRIBUTING.md) · [Apache-2.0](LICENSE)

## Quick start

### How to install

Install or update Odyssey in user-space (macOS & Linux, no `sudo`, no Python required):

```sh
curl -fsSL https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
```

Or with `wget`:

```sh
wget -qO- https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
```

Prefer to inspect the script first?

```sh
curl -fsSLO https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh
less install.sh
bash install.sh
```

The installer installs Bun automatically if missing, builds Odyssey into `~/.local/share/odyssey`, places the `odyssey` command in `~/.local/bin`, activates the reviewed built-in knowledge packs, and builds the optional Docker security worker (`odyssey/security-worker:local`) if Docker is running. Re-running it (or running `odyssey update`) upgrades in-place while preserving all data in `~/.local/share/odyssey/.odyssey`.

Lifecycle commands available after installation:

```sh
odyssey --version          # verify installation
odyssey serve              # start the local workstation
odyssey update             # pull & rebuild in-place (keeps .odyssey data)
odyssey worker setup       # build or refresh the Docker security worker
odyssey worker status      # check Docker worker image status
odyssey uninstall          # remove Odyssey (keeps .odyssey data; add --purge to delete data)
```

For strict offline or signed air-gapped installation from a local source checkout (`scripts/install-odyssey.py` and `scripts/distribute-odyssey.py`), see [docs/INSTALL.md](docs/INSTALL.md).

### How to run

Start the workstation from any directory:

```sh
odyssey serve
```

Open the **private localhost link** printed in your terminal. Keep the link private. The workstation runs locally until you press **Ctrl+C** in that terminal. You can also launch directly from a source checkout using `bun --no-env-file run odyssey serve`.

Right-click a saved chat in **Recent chats**, or use its `⋯` button, to rename it, delete it with confirmation, or add a copy of a General chat to an existing mission.

### Connect a model and enable skills

Odyssey starts with an offline mock adapter, which is sufficient for the synthetic demo. To use real AI:

- **Offline (Ollama):** Install and start Ollama, download a compatible local model, and check its exact ID with `ollama list`. For example, with the tested Qwen model installed, stop the workstation and run:

  ```sh
  odyssey serve --hal-profile local-openai --model qwen2.5:7b-instruct-q4_K_M
  ```

- **Online (GLM or another supported provider):** Start the normal workstation, open **Configuration → Connections**, add your provider connection and enter your key at the system password prompt. Under **AI models**, select the connection and model for HAL, optionally configure SAL, and apply the models. See [model settings](docs/MODEL-SETTINGS.md).

Built-in reviewed knowledge packs are enabled automatically on first install (`install.sh`). You can check your host environment and capabilities anytime:

```sh
odyssey doctor --probe-host
```

If Docker was not running during installation, start Docker later and build the isolated multi-arch worker image with one command:

```sh
odyssey worker setup
```

A normal workstation launch discovers the local worker image (or `python:3-slim`), pins its immutable ID and qualifies it automatically. Odyssey starts a restricted, temporary worker for each execution and verifies cleanup. The worker has no host filesystem access. Chat Python and chat shell commands run on the worker's default Docker network when the worker is qualified for it; a field survey's scripts and commands reach only the origins the operator declared, through an allowlist proxy ([0088](docs/adr/0088-worker-egress-through-an-allowlist-proxy.md)), plus PyPI for packages ([0092](docs/adr/0092-worker-network-shell-and-plan-limits.md)). An explicit `--chat-worker-image sha256:<image-id>` can select another qualified image. To enable public CVE lookups and keyword or package searches of NVD and OSV, also pass `--online-advisories` ([0096](docs/adr/0096-advisory-keyword-and-package-search.md)). In chat, `/capabilities` reports the actual configuration, grants, worker Python version and the versions of the tools in its image. Installed binaries do not confer network permission. See the [operational tool setup](docs/OPERATIONS.md#local-python-and-reviewed-tools).

For an owned web application, name its exact origin to start a survey: paste `http://127.0.0.1:3000` into the Start panel in Missions, or run `odyssey engagement start http://127.0.0.1:3000`. Naming the origin is the authorization. Choose the depth: `read-only` never changes the target, `active` also submits forms, and `full` (the default) sends every method. The mission shows the scope, budget, gate decisions and the model's live mission report beside the verified survey report. With a reviewed Docker worker the survey's model can write Python that uses curl, ffuf, sqlmap and the other tools in the image and reaches the declared origins through an audited allowlist proxy. The model can also run a shell line through the survey's `command` choice ([0093](docs/adr/0093-shell-commands-in-surveys-and-chat.md)), name any request for a declared origin ([0095](docs/adr/0095-free-form-requests-and-64-offers.md)), and reads whole stored pages when the provider profile declares its context window ([0094](docs/adr/0094-whole-page-bodies-and-declared-context.md)). See the [operating guide](docs/OPERATIONS.md#field-survey).

### Try an offline investigation

Run this synthetic CVE assessment from any directory, using the installed launcher:

```sh
"$HOME/Odyssey/odyssey" run --mission install-demo \
  --domain cve-research-applicability \
  --fixture-dir fixtures/m0-cve/case-01-affected
```

Look for **completed** in the output. Start or reopen the workstation, select `install-demo`, and enter `/mission` in chat to inspect the available context. The demo needs no API key, model, MCP server or container. Warnings about missing optional provider or knowledge configuration are expected on a fresh install.

[Installation and recovery](docs/INSTALL.md) · [Model settings](docs/MODEL-SETTINGS.md) · [Skills and MCP setup](#skills-and-mcp)

## The cognitive engine

**Two reports agree. Do you have two independent sources?** When the recorded evidence links both reports to the same log, Odyssey flags the overlap. Mark a corrected log as replacing the original and Odyssey holds affected conclusions for review while preserving the earlier decision.

- **Follow the evidence.** Trace a claim to its citations, compare competing hypotheses and see which facts are missing or contradictory.
- **Get a second opinion.** Enable SAL to assess the evidence before HAL drafts an answer. Inspect disagreements and see which sources each received.
- **Pick up where you left off.** AE-35 brings relevant evidence, corrections and reviewed findings into context without replaying the full conversation.
- **Measure your judgment.** [Compare forecasts with verified outcomes](docs/milestones/LEARN.md) to spot overconfidence and track false positives and missed cases.

> **Local benchmark** · With Odyssey, Qwen4 gave **185/200 exact answers** versus **169/200** on its own and used **39% fewer tokens**. The [completed round](docs/BENCHMARKS.md#correction-transition-challenge) covered 100 synthetic questions at two effort levels. A second round stopped early. Independent external field performance remains unmeasured.

> [!IMPORTANT]
> **v0.1.1 · early release.** Start with synthetic and owned-laboratory records. The field profile surveys operator-named origins at the depth the operator selects: `read-only` never changes the target and `full`, the default, sends every method. See the [capability guide](docs/MVP.md) and [publication checklist](docs/reviews/publication-readiness.md#publication-checklist) for its scope and remaining external qualification.

## What v0.1 can do

| Use case | Current support |
|---|---|
| Red teaming | Owned-laboratory exercises, control-evidence assessment and authorized reconnaissance. General live adversary emulation is future work. |
| Web penetration testing and bug bounty | Scoped live web surveys of operator-named origins at a chosen depth, with forms, headers and free-form requests, Python and shell commands with the image's tools through an audited proxy, a live mission report and deterministic findings. Authenticated external testing and orchestrated third-party scanners remain out of scope. |
| Source-code review and bug bounty | Supplied code, Python trust-boundary fixtures, CVE applicability and reviewed source-audit methods. Whole-repository semantic SAST remains future work. |
| Suspicious websites and messages | Offline phishing capture analysis and local review of supplied message, URL and artifact evidence. Automated mailbox ingestion, reputation checks and attachment processing remain open. |

The [MVP guide](docs/MVP.md) explains the qualified workflows, evidence formats and operating boundaries. The [changelog](CHANGELOG.md) identifies the release baseline.

## Milestones and future releases

**Already included in v0.1.0** are the M0–M3 cognitive foundations and workstation, M4 defensive interchange, M5 local professional case workflows, CTX-01–09 context management, MCP-01–15 reviewed resources and report tools, LEARN-01–12 mission learning, MAINT-01–12 local diagnostics, ENG-01–15 bounded assessment profiles, approved HAL workflow proposals and operational chat.

Several broader milestones have delivered foundations with remaining acceptance criteria. These include M3.2C/D empirical calibration and evaluation, CTX-10–12 independent cognition evaluation, connected investigations, team collaboration and distribution. The [milestone status index](docs/milestones/README.md) records the current implementation and remaining work for each track. Learning is available under **Cognition → Learning**, including scoring and operator-reviewed calibration comparisons. Independent validation remains open.

| Proposed release | Remaining work |
| --- | --- |
| v0.1.x | Reliability, citation accuracy, workflow usability and regression checks. |
| v0.2 | Offline suspicious-message ingestion, repository-aware source assurance and separately qualified active/authenticated web assessment. |
| v0.3 | Expanded qualified red/purple exercises and specialist execution, including cloud, identity, network and binary workflows. |
| Parallel qualification | Independent authorized field/pilot, supported-host CI, signed distribution and recovery. |

See the [future roadmap](docs/ROADMAP.md#after-v01) for the acceptance criteria. Earlier internal plans and proposed version labels are preserved in the [historical record](docs/ROADMAP-HISTORY.md) and [December 18 planning reference](docs/ROADMAP-V0.3.md).

## Operator-approved workflows

Ask HAL to create or switch a mission, choose reviewed skills and configured tools, and start an investigation. Odyssey displays a workflow proposal for explicit approval. For example, enter `/plan Create a mission to review synthetic phishing evidence and choose the appropriate methods.` The approved kickoff runs through the existing mission and permission interfaces. The field-web profile separately requires written authorization, declared origins and a local model. See [operational chat](docs/OPERATIONS.md#hal-proposed-mission-workflows).

## Artifacts beside chat

With a configured model, try **“Draw a bar chart with 32 reviewed requests, 14 in progress and 9 waiting.”** When HAL returns a supported result, Odyssey opens the preview beside chat, or above it on narrow screens. Select a bar to compare values, inspect **Source**, or choose **Revise in chat** and ask for changes. The revision picker keeps earlier versions available. Press **Esc** to close the pane and use the reply card to reopen it. Add “in chat only” to keep a response inline.

- **Documents and files** include Markdown reports, executive summaries, investigation notes and highlighted code or configuration. Code is display-only.
- **Interactive views** include bar charts, timelines, relationship graphs and flow diagrams. Select a node to inspect its connections.
- **HTML** renders a static subset in a sandbox. Scripts, author styles, forms and remote resources are disabled.

AE-35 checks that an earlier reply is still in context before revising it. Small examples and unsupported formats stay in chat. The default mock echoes requests and does not generate substantive reports. In a mission, **Save to mission** opens the draft editor with the complete original reply. Approval and export remain separate. [How previews work](docs/adr/0071-chat-artifact-previews.md) · [Local benchmark](docs/BENCHMARKS.md#automatic-artifact-previews)

## Math and benchmarks

**What changed, and how much should it change your conclusion?** Odyssey can recompute a total from the records in scope, flag two observations that share a source and score a forecast once the outcome is known. A reviewer can inspect the calculation method, input fingerprints, assumptions and limits.

For example, suppose a reviewer forecasts an **80%** chance of a coverage gap. If a later check confirms the gap, the Brier score is `(0.8 − 1)² = 0.04`. If it rules the gap out, the score is `(0.8 − 0)² = 0.64`. Lower is better. An inconclusive [coverage check](src/discovery/offline-control-assessment.ts) leaves the forecast unscored.

<details>
<summary><strong>Explore the math · 14 core calculations, 13 statistical operations and 7 registered heuristics</strong></summary>

| Question | How Odyssey answers it |
| --- | --- |
| Can I reproduce the arithmetic? | [Checked expressions](src/reasoning/checked-expression.ts) use exact fractions for bounded arithmetic. A correction changes the active value while preserving the previous value for comparison. |
| Is this value unusual? | [Descriptive statistics](src/reasoning/primitives-statistics.ts) include mean, median, population and sample variance and standard deviation, median absolute deviation and z-scores. The median and median absolute deviation give a baseline less sensitive to extreme values. |
| How similar are these records? | [Levenshtein distance](src/reasoning/primitives-similarity.ts) counts edits, its normalized form adjusts for length, Hamming distance counts differing positions and Jaccard measures set overlap. [Frequency counts and Shannon entropy](src/reasoning/primitives-information.ts) describe how concentrated a distribution is. |
| Do these observations corroborate each other? | [Dependency checks](src/reasoning/dependencies.ts) trace shared sources and derivations. Overlap alone cannot establish statistical dependence. [Heuristics](src/reasoning/heuristic/composition.ts) combine support and contradiction separately with AND, OR and NOT. This distinguishes conflicting evidence from missing evidence. Four of the seven registered heuristics are demos. |
| How much should new evidence change an estimate? | [Probability and Bayesian operations](docs/milestones/M3.2A.md) convert probabilities to odds or log-odds and back. A likelihood ratio multiplies prior odds. Sequential updates require an explicit dependence assumption. Sensitivity analysis varies the inputs to show how far the answer can move. |
| How uncertain is an estimated rate? | [Beta–Bernoulli estimation](src/reasoning/statistical-beta-bernoulli.ts) updates two prior parameters with observed positives and negatives, then reports the expected rate, variance and standard deviation. |
| Can I trust the confidence estimate? | [Forecast scoring](src/knowledge/learning.ts) tracks Brier score, log loss and calibration across resolved predictions. Log loss penalizes confidently wrong answers especially heavily. [Experimental decisions](src/knowledge/forecast.ts) adjust confidence using a separately fitted temperature and weigh false alarms, missed events and the cost of requesting more evidence. |
| What fits in a model request? | [AE-35](src/ae35/utility.ts) prioritizes required and contrary evidence over background, estimates the space each item needs and records omissions. This gives reviewers a way to check what the model received. |

Open **Cognition → Mathematics** to inspect methods, **Cognition → Laboratory** to try the statistical operations and **Cognition → Learning** to inspect resolved forecasts. The laboratory uses the assumptions you supply. Its calculations do not automatically assign probabilities to findings.

</details>

### What the measurements show

The following two local Qwen4 studies compared complete configurations. They show how the workflows performed together. They cannot isolate the contribution of any one formula.

| [Correction challenge](docs/BENCHMARKS.md#correction-transition-challenge) | Qwen4 alone | With Odyssey |
| --- | ---: | ---: |
| Exact answers | 169/200 | **185/200** |
| Correct on turns with corrections | 61/80 | **74/80** |
| Total tokens | 472,859 | **286,768** |
| Generation time | 8,773 s | **5,026 s** |
| Replies cut short | 12 | **3** |

Correction turns accounted for **13 of the 16 additional correct answers**. The completed round covered the same 100 synthetic questions at two effort levels. Generation time excludes other runtime costs. The partial second round is excluded.

In a separate [32-case record review](docs/BENCHMARKS.md#qwen4-record-review), Odyssey combined stable source ordering, date and scope checks, and intermediate arithmetic. Correct final answers rose from **7 to 17** versus the model alone. Correct answers with exact citations rose from **2 to 15**. A separate replay of the verification step accepted 15 answers, all correct, and withheld 17, including two correct answers with incomplete citations.

**Coverage arithmetic.** In a [controlled Qwen2.5 experiment](docs/results/eng10-14-controlled-model.json), HAL and SAL compared expected, observed and matched event counts and cited the underlying records. All **20/20** interpretations passed verification. That represents two roles on the same model across six primary cases, three repeats and one missing-source check. The [study](docs/BENCHMARKS.md#eng-10-through-eng-14-autonomous-owned-laboratory-qualification) excluded zero-expected-event cases from model delivery.

<details>
<summary><strong>Forecasting · Better probability scores did not guarantee better decisions</strong></summary>

The [forecast transfer study](docs/BENCHMARKS.md#forecast-transfer-study) used earlier cases to fit a single scaling factor for model confidence. Across 71 valid first forecasts, **Brier score fell from 0.2640 to 0.2345** and **log loss from 0.7320 to 0.6604**. Both improved on the phishing sample and worsened on the spam sample.

The full decision workflow had a different result. On the first pass through 40 Spambase and 40 Phishing Websites cases, the experimental policy requested more evidence 70 times and produced 21 invalid or withheld decisions.

| Configuration | Correct | Invalid or withheld | Total tokens |
| --- | ---: | ---: | ---: |
| Direct model | 41/80 | 13 | 24,987 |
| Standard Odyssey | **58/80** | **0** | **21,978** |
| Experimental forecast policy | 36/80 | 21 | 47,022 |

This is why the standard workflow remains the default. The samples contained equal numbers of positive and negative cases. A production queue may have a very different mix.

</details>

<details>
<summary><strong>Performance · Context size and evidence overlap</strong></summary>

In three [100-turn synthetic conversations](docs/BENCHMARKS.md#context-window-verification), the revised context compiler reduced cumulative estimated input units by **63.6%** for a steady task, **90.3%** for task switching and **65.6%** for corrections. These are compiler estimates. The token figures in the correction challenge came from a separate model run.

The [local dependency benchmark](docs/BENCHMARKS.md#mathematics-and-dependency-recheck) compared every pair of reasoning records, or `n × (n − 1) / 2` pairs. Median times cover only the dependency calculation.

| Records | Pairs checked | Relationships found | Median time |
| ---: | ---: | ---: | ---: |
| 20 | 190 | 30 | 0.07 ms |
| 100 | 4,950 | 458 | 0.47 ms |
| 500 | 124,750 | 11,022 | 13.17 ms |

At 500 records, the result listed the first 500 relationships and flagged truncation. Reproduce the timing locally with `bun --no-env-file run scripts/bench-reasoning-dependencies.ts`.

</details>

## How Odyssey works

The [harness](src/harness/runner.ts) coordinates six components inside one application. A **mission** keeps the evidence and decision history for an investigation. A **run** answers one question against a particular set of records. A **conversation** lets you discuss the work and choose which mission context to bring into a turn.

| Component | What it receives | What it passes on |
| --- | --- | --- |
| [**DISCOVERY**](src/discovery/index.ts) | The chosen domain and question | Rules for interpreting files and checking claims. The default registry covers advisory applicability, phishing records and source review. |
| [**CHANDRA**](src/chandra/supervisor.ts) | A requested action, current state and mission limits | An audited decision to allow or deny a read, a provider request or a change to run state. |
| [**MONOLITH**](src/monolith/store.ts) | Evidence, source locations, checkpoints, review decisions and results | A persistent SQLite record for each mission. The harness can reload a snapshot, resume eligible work and check whether evidence changed during review. |
| [**AE-35**](src/ae35/compiler.ts) | The question, rules, permitted evidence, history and context budget | A request for each reasoning role, plus a record of what fit, what was omitted and why. Required material that exceeds the hard limit blocks the request. |
| [**SAL**](src/sal/critic.ts) | Its own evidence selection when independent review is enabled | A separate assessment made **before HAL drafts**. A separately enabled [follow-up review](src/harness/post-review.ts) can inspect the draft for gaps, contradictions or disagreement. |
| [**HAL**](src/hal/runtime.ts) | The compiled question and evidence | A proposed answer with citations, uncertainties and missing prerequisites. The harness sends the draft through validation before it can become an accepted result. |

### Follow the quick-start run

The [demo inventory](fixtures/m0-cve/case-01-affected/inventory.json) lists `gateway-parser` version `1.4.2`. The [synthetic advisory](fixtures/m0-cve/case-01-affected/advisory.json) covers versions from `1.0.0` up to but excluding `1.5.0`, **only when** `legacyXmlParser` is enabled. The [configuration](fixtures/m0-cve/case-01-affected/configuration.json) supplies that last fact.

```mermaid
flowchart TD
    Rules[DISCOVERY<br/>Domain rules] --> Context[AE-35<br/>Build context for each role]
    Read[CHANDRA<br/>Authorize evidence reads] --> Store[(MONOLITH<br/>Save evidence)]
    Store --> Context
    Context -->|Optional first review| Critic[SAL<br/>Independent assessment]
    Context -->|Primary request| Draft[HAL<br/>Draft with citations]
    Draft --> Check[CHANDRA and DISCOVERY<br/>Check format and evidence]
    Check -->|Accepted| Saved[(MONOLITH<br/>Save result and checkpoint)]
    Check -->|Rejected| Rejected[Record reasons for rejection]
    Critic -.->|Compare labels| Saved
    classDef model fill:#321b21,stroke:#e96860,color:#fff
    classDef store fill:#192a3b,stroke:#7fa8cc,color:#fff
    class Draft,Critic model
    class Store,Saved store
```

With the supplied files, the mock HAL proposes `affected`. CHANDRA first checks the draft format and citations. DISCOVERY checks the claim against the records. CHANDRA then decides whether to accept it and whether the run may finish. MONOLITH saves the accepted result, final checkpoint and completed state together. **The result answers the applicability question.** Severity and exploitability remain `unknown`.

The harness keeps SAL’s independent answer separate from HAL’s prompt. It records how the two answers compare alongside an accepted result. SAL agreement cannot approve a claim. If you request review without a configured critic, the run records `unavailable`. Open **Cognition → Connectivity** for the mission and run to see which components participated. The request record shows which sources were included. It cannot establish how the model used them.

<details>
<summary><strong>Where the supporting modules fit</strong></summary>

| Module | Role in the workflow |
| --- | --- |
| [CLI](src/cli/) and [workstation](src/web/) | Collect operator choices and call the shared harness. [Views](src/views/) turn stored records into evidence, usage, participation and report screens. |
| [Contracts](src/contracts/) and [reasoning](src/reasoning/) | Define the records exchanged between components and compute observations, measurements and heuristic results. Validated results can enter the current run’s context before HAL or SAL sees it. |
| [Knowledge and cases](src/knowledge/mission-state.ts) | Combine evidence dependencies, revisions and reviewer decisions into the current mission view. A changed source can put a claim on hold while its earlier history stays available for inspection. |
| [Extensions](src/extensions/) and [MCP](src/mcp/) | Register reviewed references and track access. Enabling a source makes it eligible for selection. AE-35 records which material actually entered each request. |
| [Execution](src/execution/) | In workflows that permit a worker, the harness checks the requested operation and records the returned result for verification. The quick-start fixture needs no worker. |
| [Evaluation](src/evaluation/) | Replays controlled cases and compares recorded answers with expected outcomes. Benchmark scores stay separate from mission evidence. |

</details>

## How a case moves through Odyssey

A completed run and a reviewed customer report are separate decisions. A reviewer can request changes, withhold a case from reuse or retain a reviewed edition. A later source change can reopen review without rewriting an earlier edition.

```mermaid
flowchart TD
    A[Signed records] --> B[Check scope and source]
    B -->|Accepted| C[Case and timeline]
    B -->|Rejected| D[Stop and record reason]
    C --> E{Review}
    E -->|Needs changes| F[Hold for revision]
    F --> C
    E -->|Retain| G[Reviewed edition]
    F --> H[Mission preview shows hold]
    G --> I[Explicit export]
```

| Task | Where to start |
| --- | --- |
| Review a signed finding and track remediation | [Finding lifecycle](docs/milestones/M5.md#signed-finding-lifecycle) |
| Assemble an incident timeline and review an export | [Event timelines](docs/milestones/M5.md#signed-event-timelines) |
| Inspect what reached the reasoning layer | [Context and participation](docs/CODEMAP.md) |
| Rehearse a paired human review | [Supervised pilot](docs/reviews/supervised-pilot.md) |

## What reaches a model

An assessment builds context for its question. In **single-user chat**, you can instead inspect a mission with `/mission` and approve its preview for one turn. The [mission projection](src/knowledge/mission-state.ts) applies review holds, then [AE-35](src/ae35/mission.ts) summarizes eligible records and counts. Private finding descriptions and customer report text stay out of this preview.

```mermaid
sequenceDiagram
    actor Reviewer
    participant App as Harness
    participant Policy as CHANDRA
    participant Store as MONOLITH
    participant Context as AE-35
    participant HAL
    Reviewer->>App: Inspect mission
    App->>Store: Load mission snapshot
    Store-->>App: Records and review history
    App->>Context: Summarize current review state
    Context-->>App: Preview and digest
    App-->>Reviewer: Show selection and omissions
    Reviewer->>App: Approve this preview for one turn
    App->>Policy: Check recall permission
    alt Recall allowed
        App->>Store: Reload the snapshot
        App->>Context: Rebuild the preview
        Context-->>App: Current digest and selection
        alt Digest matches and context fits
            App->>HAL: Send question with approved context
            HAL-->>App: Proposed reply
            App->>Store: Save only if snapshot is still current
            App-->>Reviewer: Show saved reply or request a refresh
        else Changed or over budget
            App-->>Reviewer: Stop and explain why
        end
    else Recall denied
        App-->>Reviewer: Stop before sending
    end
```

If the mission changes while HAL is answering, the harness withholds the stale reply. The next turn requires fresh approval to include that preview again. The [offline team workflow](docs/TEAM.md) returns its preview to the custodian without calling a model. See the [wiring matrix](docs/reviews/publication-readiness.md#cognition-wiring) and [measurements](docs/BENCHMARKS.md).

## Skills and MCP

Use a **skill** for a checklist or reference you want to keep locally. Use a **Model Context Protocol (MCP) resource** when a service maintains the text. Odyssey reads both as untrusted reference material. The quick start works without either. The v0.1 catalogue includes opt-in [P0 operational, P1 specialist and P2 extended methods](knowledge/README.md), covering assessment, code/CVE review, investigation and local artifact workflows. AE-35 selects relevant guidance within budget; the [MVP guide](docs/MVP.md) describes the available execution profiles.

### Supported MCP integrations

| Integration | What it provides | How to start |
| --- | --- | --- |
| [Odyssey informational fixture](#try-the-bundled-mcp) | Synthetic terminology and a finding support checklist | Included and disabled by default. Try the two-terminal example below. |
| [Odyssey Reports](docs/MCP-INTEGRATIONS.md#local-report-tools) | Percentage and Days between dates | Built in. Under **Settings → Integrations → Tool permissions**, select a mission and choose **Ask every time** for the intended role. |
| [Caveman MCP](docs/MCP-INTEGRATIONS.md#command-output) | A shorter preview of a saved log | Requires a separately installed local binary. Use **Settings → Integrations → Caveman MCP → Check local binary**. |
| [Read-only HTTP resources](#create-or-import-a-reference) | Text from a compatible server you operate or trust | Import one endpoint and approve exact resource URIs. The server must already be running to read it. |

The fixture is the only informational MCP entry in a clean install. The [isolated assessment and control servers](docs/MCP-INTEGRATIONS.md#specialized-servers) require qualified workers. Use `"$HOME/Odyssey/odyssey" mcp list` for the local informational catalogue and `"$HOME/Odyssey/odyssey" addons list` for all extensions. Registry search results are candidates for review.

### Try the bundled MCP

After the [quick start](#quick-start) creates `install-demo`, start the local fixture in one terminal. Wait for the listening message on port 48123.

```sh
"$HOME/Odyssey/odyssey" mcp fixture
```

In a second terminal, enable the bundled entry, read one reference, then disable it.

```sh
ODY="$HOME/Odyssey/odyssey"
ID=mcp-server.odyssey-informational-fixture
"$ODY" addons enable "$ID"
"$ODY" mcp read "$ID" --mission install-demo \
  --uri odyssey-fixture://defensive-review/terminology
"$ODY" addons disable "$ID"
```

Look for **Defensive review terminology**. The fixture advertises a test tool. The client ignores it. The read makes no model call. Stop the fixture with Ctrl+C in the first terminal.

### Create or import a reference

Odyssey ships with 11 reviewed Markdown skills. To inspect one, run `"$HOME/Odyssey/odyssey" addons inspect skill.owasp-security-terminology`.

To add your own, open **Settings → Integrations → Import a reference** in the normal workstation. Choose a UTF-8 file up to 64 KiB. The examples below are in the source checkout.

- **Skill** · Write a short `.md` file or use [evidence-review.md](docs/examples/evidence-review.md). Enter `evidence-review` as the skill name and select `cve-research-applicability` for the demo. You can also import an existing `SKILL.md`. Only its text is copied. Scripts, linked files and hooks stay out.
- **MCP** · Choose [odyssey-guide.json](docs/examples/odyssey-guide.json), select `guide` and enter `odyssey-fixture://defensive-review/terminology` under **Approved resource URIs**. This creates a separate connection to the same local fixture. For your own server, see [how to build a compatible resource](docs/MCP-INTEGRATIONS.md#build-a-read-only-mcp-service). [Discover MCPs](docs/MCP-INTEGRATIONS.md#discovery-boundaries) also recognizes settings from Codex, Claude Code, Claude Desktop, Cursor, OpenCode and VS Code.

1. Check the publisher and version. Read all Markdown including comments and remove sensitive data before choosing **Preview reference**. For MCP, verify the host and resource list. Choose **Import as disabled**.
2. Open **Inspect Markdown** or **Permissions & integrity**. Enter the reviewer and summary. If satisfied, choose **Approve version**, then **Enable**.
3. Restart the fixture if you are trying the local MCP example. In a new run, open **References, MCP and calculations**. Select **Use applicable reviewed references** for skills or choose the server under **Informational MCP**.
4. Check **Cognition → Connectivity** for the run. Selection depends on scope and context budget. Disable the entry to stop future selection.

Selected text may reach the configured model. Imported servers support resource reads only. Configurations that require credentials or launch commands are unsupported. Tools-only servers cannot supply reference text.

[CLI import and review](docs/MCP-INTEGRATIONS.md#import-a-local-reference) · [Connection troubleshooting](docs/MCP-INTEGRATIONS.md#troubleshooting)

## Check a build

```sh
bun --no-env-file check
bun --no-env-file test
"$HOME/Odyssey/odyssey" engagement offline-benchmark --json
```

The installed benchmark scores a controlled corpus. The separate Python repair benchmark uses synthetic data. Its results do not establish reliability on new cases. See [contributor checks](CONTRIBUTING.md) for Python suites and release reproduction.

## Privacy and distribution

Keep runtime databases, evidence, keys, session links, packets, private studies and exports outside the source tree. Share only explicitly reviewed editions. Use a protected channel for team responses. Never post customer material in an issue.

The project is licensed under [Apache-2.0](LICENSE). For redistribution, retain [NOTICE](NOTICE) and the separate [knowledge notices](knowledge/licenses/), [data terms](evaluation/cticonnect/LICENSE-DATA.txt), [report terms](evaluation/cybersoc/LICENSE-REPORTS.md) and [vendor notices](evaluation/vendor/).

[Design background](docs/ARCHITECTURE.md) · [Development status](docs/STATUS.md) · [Code map](docs/CODEMAP.md) · [Decisions](docs/adr/)

## License

Original Odyssey code and documentation are available under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for individually licensed third-party knowledge and evaluation assets. See [Security](SECURITY.md) for private vulnerability reporting.
