# ENG-15 field web engagement

An operator with written authorization can point Odyssey at live web origins and get a read-only survey report. This is the first profile that leaves the laboratory. It sends only `GET` and `HEAD` requests, only to the origins declared at creation, and it is the subject of [ADR 0066](../adr/0066-field-web-engagement.md).

> Later changes (v0.1.1 and v0.2.0): the sections below describe the original release. A survey now starts with `odyssey engagement start <origin>`, sends the methods its depth permits, runs on the configured HAL provider and lets its scripts reach the declared origins; see [ADR 0086](../adr/0086-operator-start-authorizes-the-survey.md) to [ADR 0091](../adr/0091-longer-surveys-and-live-mission-report.md).

## What an operator does

```sh
odyssey setup --enable-knowledge            # optional: enable the method packs
odyssey doctor --probe-host                 # list local tools, Docker and Ollama models; nothing is run
odyssey engagement create --db <path> --mission <newId> --operator <name> --confirm-live \
  --field-web https://example.com --objective "<what to assess>" \
  --authorization "<written authorization reference>" --local-model <installed Ollama model> \
  [--automation phase|action] [--exclude-path <path>]... [--ignore-robots] \
  [--allow-private-addresses] [--max-actions <1..150>]
odyssey engagement advance --db <path> --mission <id> --engagement field   # repeat while the run is running
odyssey engagement status  --db <path> --mission <id> --engagement field
odyssey engagement report  --db <path> --mission <id> --engagement field
odyssey engagement approve --db <path> --mission <id> --engagement field --concern <id> --operator <name>
odyssey engagement verify-report --db <path> --mission <id> --engagement field --operator <name> \
  --report-digest <sha256> --confirm-verify   # reconciles the stored report totals; suspended or finished survey
```

`advance` runs up to sixty steps and stops when the run is no longer running. A suspended run with an open review request continues after `approve`; `pause`, `resume` and `stop` work as in the laboratory. `--db` is optional and defaults to the default database.

## How the assessment runs

- One phase, `survey`. With `--automation phase` (the default) the operator approves the phase at creation and actions inside it run; with `action` every action raises an approval request first.
- The model selects one listed action per step. The host compiles a menu of at most sixteen choices: for each origin its root (`web.inspect`: `GET /` plus a TLS handshake), then `/robots.txt` and `/sitemap.xml`, then the standard sensitive locations `/.env`, `/.git/HEAD`, `/.htaccess` and `/.DS_Store`, then in-scope links found on fetched pages, with at most twelve web offers per step. A reply names a listed choice; an unlisted action is refused before any request. `done` is offered only when every scope entry was surveyed and no saved program is waiting for its first run. With `--ignore-robots` omitted, a path that an observed `robots.txt` disallows stays visible in the state but is not selectable, under the conservative prefix interpretation. Acquiring `robots.txt` is the model's choice among the offers; until that file has been observed, no robots rule is applied. [ADR 0082](../adr/0082-field-step-menu.md).
- Each request passes two gates: the action gate (engagement, plan, phase, pinned scope entries) and CHANDRA target egress (capability, scheme, exact host). An out-of-scope proposal fails one step and sends nothing. Path exclusions are matched against the canonical, once-decoded pathname independently of its query. Ambiguous path encodings are refused, and the executor checks the pinned URL again. Redirects are recorded, not followed. Each attempt resolves once, rejects prohibited or malformed addresses, and pins one admitted numeric peer through certificate inspection and HTTP dispatch. The original origin is retained for HTTP Host and TLS certificate verification, proxies are disabled, and CHANDRA authorizes and records the pin.
- Requests are sequential, at most ten per minute per origin and twenty overall. Limits: 150 actions, 20 MiB of reserved evidence, 60 steps and 60 minutes of wall clock; the authorization is valid for 120 minutes after creation. A target that fails is attempted twice.

## What the model sees and what stays local

Each response is reduced to a derived observation: allowlisted headers, cookie names and flags without values, text reduced from HTML and cut to 8,000 characters with secrets redacted, links, form field names, scripts, a TLS summary and seventeen check results. Only this reaches the model, through an installed local Ollama model that Odyssey verifies before every call. CHANDRA refuses the data class `derived-target-evidence` for any provider that is not loopback. Original bytes are written to `field-evidence/<mission>/<sha256>.bin` beside the database with owner-only permissions. When a sensitive path (for example `.git/HEAD`, `.env`, a backup or a key file) answers with content, the exposure is recorded without its content reaching the model and the run suspends for review.

## Checks, review requests and report

`src/discovery/web-engagement/field.ts` runs deterministic checks: HTTPS redirect, HSTS, `X-Content-Type-Options`, frame protection, `Referrer-Policy`, cookie `Secure`/`HttpOnly`/`SameSite`, TLS trust and expiry, version disclosure, directory listing, sensitive-file exposure, robots rules, server errors, authentication challenge and CORS. A failed check becomes an observation ranked high, medium, low or info. The model may raise a review request naming paths and its confidence; it cannot confirm a vulnerability. The report is projected from the evidence on every call: scope, request counts, open review requests, findings with evidence identifiers, observations and limitations. No field report is signed or stored as approved in this version.

## Isolated Python analysis

With `--require-analysis` at creation the operator requires one isolated Python analysis before the survey can finish; the menu withholds `done` and `review` until a program has run ([ADR 0084](../adr/0084-required-field-analysis.md)).

When a reviewed qualified Docker worker is installed, creation pins `script.create`, `script.revise` and `python.run` to the mission together with the worker environment digest; the CLI prints `Isolated Python analysis pinned to the qualified local worker`, and the status reports `pythonExecution: "qualified"`. Without such a worker the mission stays a read-only survey.

The local model selects `create` to save a Python revision, `run` to execute a saved revision once per step and `repair` after a run that failed; the menu shows the exact input contract with a working skeleton. The script reads only the redacted observations already committed by the run, never original bytes, inside the same network-isolated, read-only container used in the laboratory. CHANDRA authorizes each action against the engagement, plan, phase and pinned worker; MONOLITH refuses inputs that are not committed acquisitions and results with unverified cleanup. Output returns to the local model as derived data and is listed in the report under Local Python analyses as interpretation, not verification: findings still come only from the deterministic checks. A refused proposal fails one step, and the same source and inputs cannot be attempted twice. [ADR 0081](../adr/0081-field-web-isolated-python.md).

## Not included

Third-party tools and the container network gateway, packet-level tools, private-network targets (unless explicitly allowed at creation), authenticated testing, state-changing requests, a SAL critic review, and a creation form in the web workstation. The [tooling survey](../reviews/2026-12-22-offensive-tooling-survey.md) lists candidates for a later decision.

## Verification

- `bun run check`: no type errors in 574 files. `bun test`: 2,011 pass, 0 fail, 208 files. `python3 -B -m unittest discover -s test -p 'test_*.py'`: 6 tests; `-s evaluation/long-horizon`: 11 tests.
- `test/harness/engagement-workflow-field.test.ts` and `test/harness/engagement-desk-field.test.ts` drive the loop with a scripted model and an injected transport: only authorized paths are requested, an out-of-scope proposal sends nothing and fails one step, a sensitive file suspends the run with its content withheld, observations and originals are recorded, and the report projects. `test/cli/engagement-field.test.ts` covers validation, the model pre-check and the commands.
- A generated owned loopback HTTP target completed a normal field run with a real local model. Physical HTTP/HTTPS pinning and rebinding denials passed separately. The independent supervised external field run is open. See [P1 measurements](../BENCHMARKS.md#p1-specialist-methods-peer-pinning-and-checked-investigations).
- Isolated Python: covered with fake reviewed workers in `test/harness/engagement-desk-field.test.ts`, `test/monolith/engagement-field-python.test.ts`, `test/hal/field-web-step.test.ts`, `test/contracts/field-web.test.ts` and `test/cli/engagement-field.test.ts` (full suite 2,123 tests across 213 files). `scripts/verify-field-python.ts` passed on an owned loopback target with the real Docker worker and a scripted model. With the step menu ([ADR 0082](../adr/0082-field-step-menu.md)) the installed 7B model saved and ran a correct program in two of six runs; two free-form surveys before the menu had saved one program and run none. Report totals are verified from the workstation and from `engagement verify-report`. See [measurements](../BENCHMARKS.md#field-survey-step-menu). Two other installed models ran the same objectives: a 27B thinking build timed out on 12 of 17 steps and saved no program; a Qwen4 35B-A3B 2-bit lab build, served outside Ollama by `scripts/benchmark-field-menu-model.ts`, saved and ran a correct program in four of four runs. See [model comparison](../BENCHMARKS.md#other-local-models-on-the-field-menu).
- Known limits: the rate limiter and the single in-flight rule live in one process; each new attempt resolves and reauthorizes its numeric peer, and no transport fallback is performed; HTML is reduced with expressions rather than a parser; `robots.txt` is read with a simplified rule.
