# Operational chat and public intelligence (v0.1.1)

The v0.1.0 release introduced an explicit standalone operational chat route using a qualified local executor, public advisory lookup/cache, and checked detection-case results. v0.1.1 lets an authorized field survey reason on the configured HAL provider ([ADR 0085](adr/0085-field-surveys-on-the-configured-provider.md)). Existing assessment profiles, target authorization and sealed control proofs retain their original scope.

## Harness-aware chat and mission navigation

Right-click any saved chat or select its `⋯` menu to rename or delete it. Deletion requires confirmation and removes the selected conversation, messages, working context and conversation-specific usage. Separately saved mission artifacts and audit records remain. Use **Add to mission** on a standalone General chat to copy its transcript and local artifact revisions to a writable mission. The copy has its own identity, and the original stays in General. Mission-specific evidence, permissions and usage records stay in their original scope.

HAL receives a compact scope frame identifying General chat, the selected mission's family, or a linked run. When the request concerns Odyssey, a mission, its workflow, Docker availability or the execution channel, the model can call `odyssey_harness_status`. The read-only native tool returns the current scope and run/inventory counts, actual model and permission state, qualified worker isolation status, installed/enabled extension counts, and supported investigation workflow topics. It accepts a topic rather than a mission ID, file path, URL or arbitrary query. The full workflow guide is fetched only when requested. A supported model can inspect the harness even when the standalone CLI has left Python and advisory tools disabled.

Ask “Which mission am I working on?” or use `/whereami` to display the actual current mission ID, title and objective locally without a provider request. Ask “How do I use Odyssey?” or use `/workflow` for a local guide; `/capabilities` reflects current model and grants. In the workstation, `/mission` still opens the local mission brief and review/handoff controls. `/explore`, `/capabilities`, `/whereami` and `/workflow` pass through to HAL's chat entrypoint, preserving existing local panel shortcuts. You can ask natural-language questions about mission state or the right workflow rather than memorize these commands.

Remote introspection receives only the data-minimized selected-scope view, not mission names, objectives, target identities, raw evidence, other missions or file contents. Local identity reports remain visible to the operator; their assistant messages are projected to a short scope placeholder on future model context compilation. Evidence access still uses approved handoffs. HAL can propose mission changes and workflow kickoff for operator approval, as described below. Already-granted tools retain their existing scope. [ADR 0075](adr/0075-harness-awareness.md) records the data contract.

## HAL-proposed mission workflows

In the workstation, ask HAL to create a mission, switch to a mission, select relevant skills and tools, or start a workflow. For example, enter `/plan Create a mission for an offline phishing evidence investigation, choose reviewed skills and prepare a chat investigation for approval.` Ordinary workflow requests can also activate planning. HAL can inspect a compact list of eligible reviewed skills and configured tools, then call `odyssey_propose_workflow`. The proposal does not create a mission, run a tool or start an engagement. A separate approval card appears after the chat turn is saved.

Review the destination, objective, mission family, workflow, skill IDs and selected tools. Choose a destination mission locally when the model did not specify its ID. Approve or decline the displayed proposal. Approval creates or switches the mission as requested and opens the new conversation or workflow result. A proposal can also keep the current mission or prepare a mission without starting analysis.

| Workflow | Approval details |
|---|---|
| Chat investigation | The approved objective and bounded AE-35 sections from selected reviewed public skills are sent to the selected HAL route. Only selected configured operational tools are granted for this kickoff. Other permissions remain scoped as before. |
| Fixture assessment | Supply the approved relative fixture directory. The registered domain, question and selected compatible reviewed references drive the existing assessment. |
| Synthetic, Python or owned-web laboratory | A fresh mission, operator identity and the existing profile's reviewed methods/tools. Python and owned-web require a qualified local worker. An optional installed local model can replace the laboratory mock. |
| Field-web | A fresh mission, exact one-to-four origins, operator identity, written authorization and confirmation. The reasoner is the installed local Ollama model named in the card or, when that field is left blank, the configured HAL provider. The reviewed read-only survey uses GET/HEAD with up to 20 actions, 30 steps and 60 minutes. The model selects one listed action per step, and a reply that does not match a listed action fails that step without a request; the menu always offers the standard sensitive locations `/.env`, `/.git/HEAD`, `/.htaccess` and `/.DS_Store` on every origin, named before confirmation, and it refuses paths that an observed `robots.txt` disallows (acquiring that file is the model's choice). The workstation allows literal `127.0.0.1` origins only after an explicit ownership confirmation. Original responses stay on this machine; only derived, redacted observations reach the model, so a survey on the configured provider sends them to that provider. With a reviewed Docker worker available, isolated Python analysis of the redacted observations is pinned to the mission as well; the proposal states this before approval. |

Open the field mission after approval to inspect the scope, action budget, CHANDRA gate decisions and redacted report. Phase approval remains valid for routine actions within the approved envelope. A denied action or suspended run carries its recorded reason; the operator can review the scope and concerns in the same mission.

Chat and fixture planning surface enabled reviewed shipped skills with compatible public methods. HAL cannot activate an arbitrary extension or install software. Skill references are pinned and revalidated, and AE-35 budgets the selected sections rather than expanding the whole library. Laboratory and field profiles select their own qualified methods and tools. The originating chat pair must be committed, the provider route must still match, and approval binds the displayed plan digest. Proposals expire after ten minutes, are single-use, and an interrupted or failed start reports the available partial result. Pending drafts are workstation-session state; executed effects and approvals have durable audit records. This feature runs through both local and approved HTTPS HAL routes, with the existing execution and data-flow boundaries. [ADR 0076](adr/0076-operator-approved-workflow-proposals.md).

### Field survey on the configured model

A field survey reasons on an installed local Ollama model or on the HAL provider that is already configured; name one of them when the mission is created ([ADR 0085](adr/0085-field-surveys-on-the-configured-provider.md)).

```sh
odyssey engagement create --db <path> --mission <newId> --operator <name> --confirm-live \
  --field-web <origin> --objective <text> --hal-profile zai-coding --model glm-5.4
odyssey engagement advance --db <path> --mission <id> --engagement field --hal-profile zai-coding --model glm-5.4
odyssey engagement status --db <path> --mission <id> --engagement field
```

- `--authorization <text>` is optional. Without it the mission records `Operator started this field mission for <origins>`.
- `--local-model <id>` selects an installed local model instead. It is verified against the Ollama inventory before anything is created, and target-derived data then stays on this machine.
- Without `--local-model` the provider follows the normal HAL selection: `--hal-profile <id>` (with `--model`, `--base-url`, `--protocol` or `--api-key-env` as overrides), `--hal-config <path>`, or the `defaultProfile` of `.odyssey/hal.json` in the working directory. `--hal-profile mock` is refused.
- The provider is resolved again each time a step is dispatched, so pass the same selection to `advance`. A missing profile refuses the command before anything changes; the survey never falls back to the laboratory mock.
- What leaves the machine: only the derived, redacted observations, sent to that provider's host. Each model request is reserved by the engagement ledger (one per step, within the step limit), authorized by CHANDRA for that host and written to the audit with the requested model. Original responses stay in the local store.
- In the workstation, leave the local model field blank in the field-web approval card to survey on the active HAL connection. The authorization text and the confirmations stay required.

### Verify stored field report totals

In a paused, suspended or finished field mission, enter the authorized operator identity and select **Verify report totals in Docker** on its report. The exact report digest is approved for the fixed local reconciliation. CHANDRA authorizes this bounded capability, and the qualified network-isolated worker receives only counts and boolean flags. The result is checked against the locally computed totals and recorded against that report digest. This verification is separate from the mission's own isolated Python analysis (below) and does not acquire new target evidence. From a terminal, the same check is `odyssey engagement verify-report --db <path> --mission <id> --engagement field --operator <name> --report-digest <sha256> --confirm-verify`; it needs the reviewed local Docker worker and prints the recorded verification.

### Isolated Python analysis in a field mission

With `--require-analysis` the operator requires one isolated Python analysis before the survey can finish: creation is refused without a reviewed qualified local Docker worker, and the menu offers neither `done` nor `review` until a program has run. See [ADR 0084](adr/0084-required-field-analysis.md).

When a reviewed qualified Docker worker is installed, `odyssey engagement create --confirm-live --field-web …` pins isolated Python to the new mission and prints `Isolated Python analysis pinned to the qualified local worker` on standard error. The engagement then lists `script.create`, `script.revise` and `python.run` beside the two web capabilities, the status reports `pythonExecution: "qualified"` and the coverage note states that Python runs inside the qualified worker. Without such a worker the mission stays a read-only survey and the notice says so. The browser's field proposal shows the same condition before approval.

During the survey the menu offers the model a `create` choice once observations exist, a `run` choice for each saved revision and a `repair` choice after a run; the prompt carries a complete example program for the authoring choice, and `done` stays unoffered while a saved revision has never run. The script reads only the redacted observations already committed by the run, the same records the model sees and never original response bytes, inside the existing network-isolated, read-only container with no host access or dependencies. CHANDRA authorizes each run against the engagement, plan, phase and pinned worker; the ledger refuses inputs that are not committed acquisitions and results whose cleanup could not be verified. Script output returns to the survey's model as derived data and appears in the report under Local Python analyses. Treat it as interpretation to review, not verification: findings still come from the deterministic checks. A refused proposal fails one step, the same source and inputs cannot be attempted twice, and a changed worker image requires a new mission. [ADR 0081](adr/0081-field-web-isolated-python.md).

## Local Python and reviewed tools

Use an installed local Ollama model or a configured HTTPS model provider such as GLM. With Docker Desktop running on Apple Silicon, install the `odyssey/security-worker:local` image described in the README or `python:3-slim` locally once. Normal workstation launches discover the installed image, pin its immutable ID and run the existing confinement qualification before registering Docker tools; each job starts and cleans up its own restricted container. An explicit image ID overrides discovery. If qualification fails, Docker tools are unavailable and the workstation can still run. Live advisory egress remains opt-in. Discover installed host prerequisites with `odyssey doctor --probe-host`. Normal workstation launches register offline advisory-cache and detection case tools. With a supported HAL route, new tool permissions ask on the first and subsequent calls until the operator changes the mode.

```sh
odyssey chat --hal-profile local-openai --model <installed-model> --chat-tools \
  --chat-worker-image sha256:<local-image-id> \
  --message 'Run isolated Python to sum [4, 9, 12]. Define analyze(data) that parses the JSON text with json.loads(data) and returns a dictionary. Return only JSON object using the actual Python output exactly.' --json
```

Start the workstation with the same opt-ins if you want to use its persistent mission-scoped approvals:

```sh
odyssey serve --chat-tools --chat-worker-image sha256:<local-image-id> --online-advisories --chat-tool-steps 4
```

Ask `/capabilities` or “What are your limitations?” in a standalone chat. Odyssey records a deterministic answer based on the actual launch configuration, HAL route and mission grants, using zero provider calls. A qualified Docker image also reports its Python version and the result of a fixed offline curl version diagnostic. This inventory does not grant network access. Existing running processes need a restart/new launch to load changed startup flags and code.

In **Settings → Integrations → Tool permissions**, select the mission and enable only the desired operational tools for the selected HAL destination. `Ask every time` prompts for exact arguments, `For this session` expires at restart and `Remember` is tied to the mission, model route, worker environment and tool definition. Revoking or changing a permission blocks further dispatch and delivery. A CLI `--chat-tools` invocation grants the bounded tools for that standalone turn. No separate target authorization is needed for local computation on operator-supplied data. Remote chat may send those standalone-chat inputs and bounded results to its selected provider. Use the local route for confidential evidence.

The Python tool accepts model-authored source defining `analyze(data)`, where `data` is JSON text, or `entrypoint: "script"` for a program that reads the supplied JSON text from stdin and prints its output. The fixed guest wrapper executes the selected entrypoint. Source and data are byte-bounded and hash-pinned. Default execution limits are ten seconds and 2 KiB combined output; the model can request bounded `timeoutMs` up to 30 seconds and `maxOutputBytes` up to 8 KiB when justified by the task. The guest has no host files or network, a read-only root, ephemeral scratch and resource/process controls. The host checks cleanup, exit status, output limits and the result digest. One repair is allowed for each missing/failed output or invalid tool call. A model must complete a required repair before a final answer is accepted. Failed or unresolved executions cannot become accepted conclusions. An explicit request for exact JSON Python output uses the constrained proposal on Ollama or the native function-call protocol on HTTPS providers, then returns the checked object directly, avoiding a transcription round. Unresolved worker attempts block subsequent dispatch until exact recovery is verified.

The installed non-remote Ollama model is checked against its local inventory. HTTPS providers use the exact configured model/endpoint and existing provider request limits with CHANDRA authorizing each request. The remote interface receives compact success output or an error class and receipt digest; raw failed output and stderr stay local. Review mode, linked missions, source/attachment reads, retained scoped observations and field evidence cannot add operational tool capabilities. The existing isolated command/MCP assessment methods remain available through their qualified engagement profiles. There is no arbitrary host shell, target network routing inside Python or external tool installation.

A model call is cut only when the provider sends nothing for two minutes; a loopback request may also run at most fifteen minutes in total. Replies that arrive as a stream are assembled whole before the model's answer is used. Cloud profiles keep their shorter request limits. See [ADR 0083](adr/0083-liveness-aware-provider-waiting.md).

### Online models (GLM and other compatible providers)

In the workstation, choose the configured GLM connection in **AI Models**, then grant the desired tools for that mission in **Integrations**. Changing the model or destination pauses existing grants for review. The same worker and limits apply regardless of the inference provider. GLM's OpenAI-compatible Coding Plan and Anthropic-compatible routes use native function calls. A CLI using an already configured credential can also run:

```sh
odyssey chat --hal-profile zai-coding --model glm-5.4 --chat-tools \
  --chat-worker-image sha256:<local-image-id> --online-advisories \
  --message 'Run isolated Python to sum [4, 9, 12]. Return only JSON object using the actual Python output exactly.' --json
```

Ordinary single-action requests receive only relevant schemas. Start a request with `/explore` to expose all granted operational tools, or ask for a multi-step investigation to select a relevant subset. Exploratory and multi-tool requests default to four successful actions; `--chat-tool-steps 1–8` configures this budget. Compatible native batches execute serially after envelope validation, and each action passes its own tool grant. The model may stop earlier. The OpenAI-compatible final-answer request omits tool schemas when the budget is used up. Simple single-action tasks remain optimized. GLM operational requests default to clearing historical reasoning, and deterministic lookup/label tools default to low reasoning effort on supported GLM versions unless explicitly configured otherwise. Exact output avoids an additional provider request. See [ADR 0073](adr/0073-provider-neutral-operational-chat.md) and [ADR 0074](adr/0074-operational-exploration.md).

## Public CVE intelligence

Lookup public CVE IDs through the host's fixed NVD and OSV read-only endpoints. The exact ID is the only externally transmitted query value. An explicit online flag authorizes public-ID retrieval, independent of model and assessment target egress. An operator can name a CVE directly or request public CVE research or `/explore` so the model may propose an exact public ID. Each lookup still goes through the tool grant and the public endpoint gate. The response is byte-bounded, checked for an exact record identity and cached with timestamp, raw SHA-256 digest and source URL. The cache keeps prior snapshots and projects short selected fields. NVD includes CISA KEV enrichment where present; OSV returns bounded package and version-range hints. Vendor source links remain informational and are never followed automatically.

```sh
# Fetch a public record explicitly and populate this runtime's cache.
odyssey intelligence --cve CVE-2021-44228 --source nvd --online-advisories
odyssey intelligence --cve CVE-2021-44228 --source osv --online-advisories

# Offline: read the same cache, with staleness status and provenance.
odyssey intelligence --cve CVE-2021-44228 --source nvd

# Standalone chat: cache-only by default; the additional online flag permits a refresh
# for an exact CVE ID named by the operator or proposed during explicitly requested public advisory research or exploration.
odyssey chat --hal-profile local-openai --model <installed-model> --chat-tools \
  --message 'Look up CVE-2021-44228 using NVD.' --json
odyssey chat --hal-profile local-openai --model <installed-model> --chat-tools --online-advisories \
  --message 'Look up CVE-2021-44228 using OSV.' --json
```

Use the same runtime database (default or explicit `--db`) for the cache and field engagement. The field step may select compact cached records for exact CVE IDs appearing in its objective or derived observations. The field report projects matching current cached public references separately, with source digest, retrieval time and applicability `unknown`. A field engagement cannot refresh external advisory sources or invoke operational chat tools. Full ecosystem/package discovery, bulk feed ingestion, independently synchronized KEV and automated vendor-advisory collection remain future work.

## Detection verification

A report tool and a deterministic CLI command check the same bounded input: a JSON array of one to 64 distinct cases, each with a string `id`, boolean `expected` and boolean `observed`. For example:

```json
[{"id":"a","expected":true,"observed":true},{"id":"b","expected":false,"observed":true}]
```

```sh
odyssey intelligence --detection-file cases.json
```

The verifier computes true/false positives and negatives, precision, recall and exact false-positive/false-negative labels, including explicit null for undefined ratios. No model or target access is necessary for the direct CLI operation. The chat tool uses the same calculation with checked arguments and records a result digest. Case labels and recorded outcomes must come from an appropriate test or independently reviewed evidence; the helper does not execute a vendor detection rule or independently establish ground truth. Typed investigation and CVE applicability checks remain available through the existing `chat --investigate` interface.

## Context and permissions

Only matching operational tools are offered. Advisory responses are compact and exact-ID scoped; the Python result is bounded, with direct checked JSON output when explicitly requested. Unrelated chat receives no additional operational schemas. Provider usage accumulates across actual proposal, repair and continuation calls. Public lookups use their own CHANDRA egress policy; field network execution continues to enforce exact origins, path exclusions, rate and phase/action budgets.
