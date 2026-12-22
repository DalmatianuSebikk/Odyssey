# ODYSSEY — Authorized Cybersecurity Assessment Execution

**Full revised implementation plan · ENG-01–ENG-07**
**Date:** 2026-12-21
**Status:** Adopted implementation roadmap. ENG-01 synthetic workflow and ENG-02 isolated Python execution are implemented and autonomously qualified in the measured local model/worker configuration. ENG-03 owned web acquisition and reviewed reporting are implemented and qualified with real local HAL and optional SAL. ENG-04 reviewed terminal execution and dependent Python are implemented and qualified in the owned synthetic laboratory. ENG-05 operational cognition is implemented in the qualified owned laboratory. See [ENG-05](../milestones/ENG-05.md), [ADR 0055](../adr/0055-operational-assessment-cognition.md), [ENG-04](../milestones/ENG-04.md), [ADR 0054](../adr/0054-reviewed-terminal-tool.md), [ENG-01](../milestones/ENG-01.md), [ENG-02](../milestones/ENG-02.md), [ENG-03](../milestones/ENG-03.md) and [ADR 0053](../adr/0053-owned-web-laboratory-and-reports.md) for verified scope and future profile qualification.

**Continuation** · ENG-08–14 real-world assessment qualification follows this qualified architecture. See the [real-world qualification plan](2026-12-21-odyssey-real-world-qualification.md).
**Repository baseline:** `authorized-execution` at `9d66c45`; clean working tree at inspection.
**Goal:** Enable Odyssey to carry out authorized cybersecurity assessments by reasoning, authoring and executing Python scripts, invoking assessment tools, acquiring and validating evidence, adapting its investigation, and producing defensible reports.

## 1. Product outcome

An operator creates a mission with an explicit authorized engagement, approves a bounded assessment plan, and starts an investigation. HAL uses the cognitive motors and available capabilities to decide which evidence is needed. It can generate a Python script, inspect its results, repair it, perform approved tool operations, or ask SAL to independently assess a claim. Odyssey presents progress, costs, evidence, coverage and unresolved concerns throughout the assessment. The operator can intervene, pause, stop, resume or prepare a report.

At the end, Odyssey can answer the following questions with inspectable records.

- What did the operator authorize, and what was outside the engagement?
- Which techniques, scripts and tools actually ran, against which authorized assets or artifacts?
- What did the assessment establish, what remains uncertain, and what was never tested?
- Which observations support or contradict each finding?
- Which model, deterministic producer, reviewer or operator contributed to each conclusion?
- Can the work be reproduced, reviewed and retested using pinned artifacts and appropriate renewed authorization?

This is a new operational mission workflow within Odyssey's existing local workstation. The current conversation, evidence, investigation, professional case, cognition and reporting workflows remain available. Existing offline mission capabilities retain their established restrictions.

### Delivery priorities

| Milestone | Main deliverable | Release dependency |
|---|---|---|
| ENG-01 | Engagement and approval contracts, durable execution loop, fixture fetch, evidence and minimal workstation | Baseline |
| ENG-02 | Isolated Python workspace, generated scripts, editing, execution and bounded repair | ENG-01 |
| ENG-03 | Controlled web assessment capabilities, scope-enforcing network broker, coverage and initial report | ENG-02 |
| ENG-04 | Sandboxed terminal, reviewed command adapters and tool environments | ENG-03 |
| ENG-05 | Full cognitive motor integration, adaptive assessment, independent verification and qualification | ENG-04 |
| ENG-06 | Specifically reviewed executable MCP integrations and expanded analytical packs | ENG-05 |
| ENG-07 | Authenticated read-oriented assessments, additional authorized domains, remediation and retesting | ENG-06 |

**First meaningful product target:** ENG-01 + ENG-02. A model must be observed authoring, executing, debugging and revising a real Python evidence-analysis script against a synthetic mission. ENG-03 completes the first bounded web assessment vertical slice. Every milestone includes cognitive participation and evidence provenance; ENG-05 consolidates and measures the entire investigation loop.

## 2. Baseline and architectural constraints

### Existing foundation

| Component or capability | Verified repository entry points | Extension required |
|---|---|---|
| HAL proposals | src/hal/types.ts (`HalCapabilityProposal`), src/hal/runtime.ts, src/harness/runner.ts | Promote validated operational proposals into a dedicated assessment workflow. Current proposal handling records authorization decisions. |
| Provider adapters | src/hal/provider/{prompt,adapter,report-tools}.ts | Introduce bounded assessment step contracts and continuation through the existing adapter/accounting boundary. The embedded report-utility round is limited to its intended use. |
| SAL | src/sal/{critic,types}.ts, src/harness/post-review.ts | Independent evidence selection, material-finding review and authorized verification proposals. |
| Context | src/ae35/{compiler,working-context,mission,reasoning-state,evidence-selection,budget,usage,reuse}.ts | Compile engagement constraints, coverage, action receipts, hypotheses, contradictions and limited artifact references. |
| Authorization | src/chandra/{policy,supervisor}.ts | Add explicit, versioned assessment authorization and dispatch checks. The current default operational capability deny list includes shell, subprocess and target network access. |
| Persistence | src/monolith/{store,reasoning,knowledge}.ts | Add immutable engagement, plan, approval, action, workspace and coverage records with atomic updates and recovery. |
| Intelligence | src/contracts/{reasoning,knowledge,knowledge-validation}.ts, src/reasoning/, src/knowledge/ | Register domain observations, features, heuristics, hypotheses, dependency links, predictions, outcomes and review participation. |
| Domain registration | src/discovery/{types,index}.ts and existing domain modules | Add web-engagement domain declarations, test objectives, evidence requirements and capability definitions. |
| MCP and extension catalogue | src/mcp/{utilities,report-server,client,lifecycle,desk,versions}.ts, src/extensions/ | Reuse role grants, version pins, integrity, local reviews and lifecycle evidence. External informational MCP access is currently separate from tool execution. |
| Workstation and reports | src/web/{api,server,workstation}.ts, src/web/static/, src/knowledge/{finding-focus,work-products,cases,review-desk}.ts, src/views/ | Add live engagement controls, concerns and workspace views through existing session, mission, findings and report surfaces. |
| Scientific evaluation | src/evaluation/, evaluation/, docs/BENCHMARKS.md | Add a separate assessment suite with action outcomes, known truth and cognitive participation measurements. |

### Stack and operating model

- Keep the established TypeScript/Bun application, SQLite persistence, local web workstation and model-interchangeable adapters. The local observation was Bun 1.4.4 on Darwin arm64. The host also has Python 3.15.2, a Docker CLI and QEMU executable. Their presence identifies candidate development tooling; a working isolation backend and guest Python version remain qualification tasks.
- Keep one composition root for the local application and one scheduler for operational assessment runs. The isolated execution worker is a separate security boundary, with a narrow protocol and no cognitive or authorization ownership.
- Use the existing canonical JSON and SHA-256 helpers in src/contracts/canonical.ts for pins and immutable record identities. Use the existing mission and run identifiers, evidence records, validation, audit and role boundaries.
- Keep the policy owner in CHANDRA. The executor, network broker, API and storage enforce its decisions at their respective boundaries. Models and extension manifests have proposal authority only.
- Restrict each released profile to its explicitly implemented capabilities. Introduce and review new data classes or operations as explicit contract revisions. Preserve old mission semantics and legacy database readability.
- Prioritize correctness, relevant evidence and reproducibility over arbitrary token minimization.
- Qualify isolation before permitting real generated-code execution. All assessment work uses specifically authorized assets or synthetic artifacts. Qualification fixtures remain isolated from real systems.
- Require explicit operator approval of dependency additions or worker image provisioning. Pin and record exact resolved dependencies before admitting them to an environment.

### Target architecture and dependency direction

~~~mermaid
flowchart TD
    O[Operator / Workstation and CLI] --> H[Assessment workflow in harness]
    M[MONOLITH: engagement, evidence, action ledger] --> A[AE-35: scoped context]
    D[DISCOVERY: capability and domain declarations] --> A
    H --> A
    A --> HAL[HAL: plan, hypotheses, actions]
    A --> SAL[SAL: independent review]
    HAL --> H
    SAL --> H
    H --> C[CHANDRA: authorize and enforce]
    C --> L[Atomic approvals and budget reservation]
    L --> M
    L --> R[Bounded assessment execution runtime]
    R --> P[Isolated Python worker]
    R --> T[Isolated reviewed command tools]
    R --> N[Scoped network broker]
    R --> X[Reviewed MCP adapter]
    P --> R
    T --> R
    N --> R
    X --> R
    R --> M
    M --> V[Findings, coverage, evidence, reports]
    V --> O
~~~

Place application coordination in src/harness/engagement-workflow.ts. Introduce src/execution/ for execution contracts and adapters, without giving it authority to set policy or store findings. Keep domain semantics in DISCOVERY. Host providers, UI, local vault and MONOLITH are outside the execution worker boundary.

### Qualification profiles

| Profile | Permitted work at release | Availability |
|---|---|---|
| Laboratory fixture | Read pinned synthetic fixture data and perform synthetic acquisitions | ENG-01 |
| Laboratory Python | Execute model-authored analytical Python with curated local inputs and outputs, no direct target networking | ENG-02 |
| Tier 1 web read | Explicitly scoped, low-impact HTTP reads and inspection, bounded crawl and initial checks | ENG-03, after lab and network-boundary qualification |
| Reviewed command / MCP | Precise versioned read-oriented capabilities, with effects constrained by the qualified worker and appropriate brokers | ENG-04 / ENG-06 |
| Tier 2 selected assessment | Specifically designed authenticated read-oriented methods using approved test identities and a reviewed domain policy | ENG-07 after laboratory and method qualification |
| Tier 3 future methods | Governance, recorded prerequisites and individually reviewed method design; unavailable in the ENG-01–07 runtime until a subsequent implementation and qualification decision | Future |

Engagement kind describes the operator's purpose. A penetration test, red-team exercise or bug bounty can use the capabilities actually implemented and permitted in the selected profile. Autonomous availability of additional techniques requires its own specification, authorization and acceptance cases. Initial ENG releases exclude exploit execution, credential collection, deceptive activity, destructive actions and uncontrolled scanners or target modifications.

## 3. Engagement, authorization and planning contracts

### 3.1 Immutable engagement revision

Add proposed contracts in src/contracts/engagement.ts. Version the contract as `engagement-v1`; reject unknown versions and properties. Canonicalize first and hash the normalized record. MONOLITH stores each revision with predecessor digest, mission identity and attributable approval history. Implement read projections for HAL, SAL, AE-35 and the operator. CHANDRA is the sole authority for enforcing permissions, and consumers receive only approved projections.

| Field group | Required data |
|---|---|
| Identity | missionId, engagementId, revision, previousDigest, digest, schemaVersion, recordedAt, operatorIdentity |
| Purpose | kind, title, explicit objectives, success/exit criteria, asset ownership and authorization reference |
| Authorization | authorized actor/role, scope source or program-rule reference, authorization validity interval, operator attestation, rules digest |
| Target selectors | stable asset IDs, canonical exact origins when applicable, explicit subdomain selectors, explicit ports and path boundaries, permitted artifact references, private-network address selectors only in approved environments |
| Exclusions | assets, origins, paths, methods, accounts, data types, schedules and technique IDs; exclusion wins |
| Operations | profile, exact allowed capability IDs and versions, applicable domain declarations, technique tier, environment pin |
| Impact | limits, rate/concurrency controls, side-effect restrictions, stop conditions, escalation rules, permitted execution windows and authorized emergency contact reference |
| Automation | action, phase or plan approval mode, scope of delegated low-impact authority, human-review requirements |
| Data | collection and retention policy, local-only/provider policy, disclosure restrictions, approved data classes, secret-handling policy |
| Resources | request and bytes ceilings, model budget, steps and attempts, worker quotas, file quotas, expiry and retry limits |

Program rules are retained as local reference data with source and date. The operator selects enforceable constraints into typed policy. Ambiguous authority or unenforceable scope prevents the affected capability from being offered. A change to effective authorization, scope, tool effects, profile, data sharing, actor, limits or relevant environment produces a new revision and revokes affected grants. Existing attempts retain their original attribution and charged resources. An updated revision cannot erase prior consumption or reopen a terminal run.

### 3.2 Plans and phase envelopes

HAL proposes an `AssessmentPlanRevision` containing engagement digest, plan ID and previous revision digest, objective and coverage item IDs, phase sequence, declared capability versions, input/evidence prerequisites, estimated resources, permitted targets and parameters, completion criteria, assumptions and unresolved concerns.

CHANDRA validates every phase envelope against current engagement authorization. The approved plan pins its exact digest. Every phase has a bounded action envelope comprising eligible capability identities, targets, methods and argument constraints, impact tier, budget allocation, validity window and actor role.

| Approval mode | Semantics |
|---|---|
| Draft | HAL may plan, reason and request review; execution is disabled. |
| Action | Exact action parameters and all applicable pins require an attributable, single-use grant. |
| Phase | Operator grants the exact phase envelope. Runtime actions still undergo complete parameter, scope, role, time and budget checks. |
| Plan | ENG-03 enables optional approve-once for qualified Tier 1 operations whose phase envelopes are fully defined in the approved plan. Each actual action undergoes the same boundary checks. |

Material replanning creates a plan revision and renews any affected approval. A parameter correction inside an already approved phase may run only when its new exact action independently satisfies that envelope. Scope changes require an engagement revision. Approvals expire and can be revoked. Higher-impact operations and ambiguous rules require human review through their specifically supported profile.

### 3.3 Durable concerns and approvals

Create a mission-scoped, persisted `ConcernRecord` projected into the existing Case inbox / engagement view. Types include missing authorization, scope discrepancy, action approval, plan revision, evidence review, contradictory evidence, sensitive-data concern, anomaly, budget exhausted, environment failure and advisory note. Concern status is open, resolved, dismissed or expired, with attribution, timestamps, severity, related IDs, required operator decision and resolution reason.

A concern is a request for attention. An `ApprovalReceipt` is an explicit grant separately bound to:

- Mission, engagement and plan revision digests.
- Actor role and identity, capability identity/version, applicable domain and environment digests.
- Exact action digest for action grants, or canonical phase/plan envelope digest for delegated low-impact grants.
- Approved target and argument bounds, data and resource limits, issued time, expiry and single-use or delegation semantics.

The existing in-memory report utility approval queue in src/mcp/utilities.ts is an implementation reference. Assessment approvals must survive restarts as records, with pending decisions revalidated before use. New authorization is required if a relevant pin, policy or identity has changed.

## 4. Run loop, action pipeline and durable execution

### 4.1 Run and action state

Preserve the existing `RunState` transition semantics in src/contracts/types.ts and docs/contracts/RUN-LIFECYCLE.md. Track operational plan status and suspension reasons in the assessment projection.

| Operator-facing state | Representation |
|---|---|
| Draft / planned / approved | Engagement and plan revision workflow, before the operational run begins |
| Running | Existing running state with active assessment lease |
| Awaiting approval / paused | Suspended plus a specific persisted reason and checkpoint |
| Interrupted | Suspended with an interruption or outcome-unknown reason after reconciliation |
| Completed | All requested assessment processing completed and committed, with explicit coverage/limitations |
| Partial | Independently valid results retained, planned work incomplete or required prerequisites unresolved |
| Stopped | Cancelled, with committed evidence and stop reason retained |
| Failed | Required work failed; a restart never converts it to successful completion |

An action moves through proposed, validated, denied or awaiting approval, authorized, reserved, dispatched, running and a terminal outcome (succeeded, failed, timed-out, cancelled, denied or outcome-unknown). A new attempt has a new attempt ID. Invalid proposals receive a bounded validation receipt. Use compare-and-swap revision checks and a single-run scheduler lease with fencing to prevent two workers from dispatching the same attempt concurrently.

### 4.2 Shared operational envelope

Proposed typed contracts in src/contracts/assessment-action.ts.

~~~ts
type AssessmentCapability =
  | "fixture.fetch"
  | "workspace.list"
  | "workspace.read"
  | "script.create"
  | "script.revise"
  | "python.run"
  | "web.fetch"
  | "web.crawl"
  | "web.inspect"
  | "command.run"
  | "mcp.invoke";

type ArtifactPin = {
  missionId: MissionId;
  acquisitionRunId: RunId;
  artifactId: string;
  artifactKind: "evidence" | "script" | "execution-output";
  contentHash: Sha256Digest;
};

type AssessmentAction = {
  actionId: string;
  missionId: MissionId;
  runId: RunId;
  engagementDigest: Sha256Digest;
  planDigest: Sha256Digest;
  phaseId: string;
  actorRole: "hal" | "sal" | "operator";
  actorId: string;
  capabilityId: AssessmentCapability;
  capabilityVersion: string;
  parameters: unknown; // Each version has a strict discriminated parser.
  inputPins: readonly ArtifactPin[];
  objectiveId: string;
  hypothesisIds: readonly string[];
  rationale: string;
};

type AuthorizedDispatch = {
  dispatchId: string;
  attemptId: string;
  action: AssessmentAction;
  actionDigest: Sha256Digest;
  environmentDigest: Sha256Digest;
  approvalReceiptId: string;
  reservationIds: readonly string[];
  leaseGeneration: number;
  expiresAt: IsoTimestamp;
};
~~~

Only the host scheduler can construct and claim an AuthorizedDispatch at the operation boundary. The privileged dispatch envelope stays inside the host; the worker receives the minimal job payload and its assigned identity. A receipt ID or serialized dispatch object alone never establishes an active grant.

The host constructs authoritative identity and revision fields from the authenticated session and actual model invocation. Model-supplied identity values are checked against the host; they never overwrite it. Store the canonical action digest and the immutable typed parameters. Capability registration declares argument schema, risk/effect profile, resource maximum, prerequisites, output schema, verification fixtures and qualified backends. Unknown capabilities and missing/extra parameters fail closed.

### 4.3 Dispatch sequence

1. **Compile and propose.** AE-35 prepares a scoped request; HAL returns a bounded `AssessmentStep` with objective, evidence gaps, rationale summary, action proposals, candidate observations/claims and completion or pause intent. Preserve the existing `capabilityProposals` envelope and extend validation for the dedicated assessment mode.
2. **Parse.** Validate step format, proposal/attempt bounds, typed capability parameters and identity/revision pins. Separate malformed output from a valid policy denial.
3. **Authorize.** CHANDRA verifies current policy, scope, profile, execution environment, actor grant, approved phase, resource availability and stop conditions. Record the decision.
4. **Approve if required.** Persist the exact pending action and concern. Suspend at a committed checkpoint. A grant is consumed atomically with dispatch reservation; a denial is recorded and no execution follows.
5. **Reserve and claim.** In one MONOLITH transaction, recheck active revision, lease, grant, cancellation, quotas and uniqueness, consume a single-use receipt where applicable, reserve bounded resources and commit the attempt/audit before an external effect is possible.
6. **Dispatch.** A bounded executor receives only an action-specific authorized request and scoped inputs. It rechecks active authorization at the actual boundary. For composite work, each governed sub-operation also encounters the appropriate gateway, reservation and audit.
7. **Collect.** Stream bounded display events, retain action status, measured resources, exit code or transport outcome and immutable artifact descriptors. Output remains untrusted. Commit final receipts and evidence references with scoped integrity checks.
8. **Interpret.** DISCOVERY normalizes admissible observations. AE-35 selects relevant observations and contradictions for the next step. HAL and, when authorized, SAL interpret them. CHANDRA gates knowledge and finding transitions.
9. **Advance or stop.** Commit progress and checkpoint, update coverage and counters, and check the remaining envelope. No new work proceeds after cancellation, suspension, expiry or revocation.

Persist an operator-readable decision summary and supporting references. Model internal reasoning traces are not a prerequisite for the protocol; use explicit rationale, hypotheses, observable actions and evidence.

### 4.4 Budget, cancellation and recovery

Resource counters are shared across steps, agents, tools, retries and child operations within an engagement. Reserve request/attempt units before dispatch. A dispatched attempt remains charged even if transport fails, times out or returns no evidence. For byte or CPU ceilings, use hard upper reservations and measured usage, retaining uncertain portions on crash. Release only proved-unused reservations where the resource's accounting contract permits it. Display reserved, used, unknown and remaining quantities separately. A crawl cannot hide hundreds of subrequests behind one action. Provider calls and follow-up rounds consume the existing request/spending allowance as well as the assessment model-call allowance.

Initial scheduler concurrency is one dispatched action per run. Use a host-global limiter across missions before adding parallel capability use. Enforce per-origin plus global rate/concurrency ceilings, elapsed wall time, execution windows, retry limits, process-tree timeouts, output size and aggregate storage. Do not retry an authorization denial. Retry ordinary execution failures only with a fresh attempt, recorded cause, bounded allowance and a materially justified correction or explicitly permitted transient retry.

On pause, stop issuing new work, revoke active dispatch eligibility and terminate/close interruptible work. The worker must report process-tree termination, or the host kills/discards the entire isolated workload and records uncertain outcome as necessary. Cancellation takes precedence over late completion. On restart, reconcile stale leases and unfinished reservations, invalidate stale dispatch tokens, terminate or quarantine orphaned workers and convert unknown outcomes to a checkpoint. Do not silently repeat possibly completed target interactions. A terminal run is immutable; retesting uses a linked reassessment.

Stop conditions include operator stop, expiration or outside execution window, exhausted hard caps, policy revoke, repeated malformed model responses, repeated transient failures, a target health warning, rate-limit instruction, sensitive-data threshold, worker isolation failure, inability to audit or persist, and verified completion. Define typed condition, source, threshold and resulting state. Soft limits create an advisory concern; hard limits suspend or finalize partial.

## 5. Programmable Python assessment runtime (ENG-02)

### 5.1 Mission workspace and script versioning

Expose a virtual workspace based on mission IDs and artifact handles. Create proposed src/contracts/assessment-workspace.ts and src/execution/workspace.ts. The worker receives a staged snapshot, not an unrestricted host directory.

| Workspace area | Access |
|---|---|
| Pinned inputs | Read-only, exact material approved for this action; reference by evidence/acquisition ID plus content digest |
| Script revisions | Immutable source and metadata in MONOLITH-governed storage, revision history visible to the operator |
| Scratch | Writable within ephemeral isolated job, dropped on job teardown |
| Outputs | Bounded candidate files, manifests and structured result objects; imported only after host validation |
| Private originals | Locally held evidence, inaccessible unless expressly included in a scoped action's snapshot |
| Worker environment | Read-only pinned image and reviewed dependencies |

A `ScriptRevision` records scriptId, revisionId, previousRevisionId/digest, missionId, origin action, author role/identity, title, purpose, source digest, byte length, references to exact inputs, expected output schema, dependency/environment requirements, and recordedAt. Source is a first-class artifact. A revision never overwrites an earlier one. UI can display diffs, source, execution results and provenance.

A `ScriptRun` pins the exact script revision, manifest/environment digest, artifact inputs, validated arguments, resource allocation, action/approval receipt, parent attempt if a repair, start/end timestamps, bounded stdout/stderr digests, exit status, output artifact pins, truncation status and measured usage.

### 5.2 Model-facing capability surface

| Capability | Proposed arguments and result |
|---|---|
| workspace.list | Scopes, pages and artifact kinds; returns allowed artifact summaries and pins |
| workspace.read | Artifact/revision pin and bounded range; returns approved content or redacted projection |
| script.create | Purpose, UTF-8 Python source, declared input pins, schema and environment reference; returns immutable revision |
| script.revise | Exact base revision digest and replacement source; returns new revision and diff |
| python.run | Script revision digest, typed arguments, approved input pins, bounded resource request; returns attempt receipt and validated artifact descriptors |

These actions use the common dispatcher, including local workspace reads. Reject stale, foreign or over-limit artifact handles, path escapes, invalid encodings, symlinks, unknown file IDs, unsupported content types and malformed output manifests. Support genuinely generated arbitrary Python source for local analytical purposes inside the qualified boundary. Source checks and compile checks catch mistakes and assist review; isolation and authorization enforce allowed effects.

Standard library only is the initial guest environment. Add reviewed packages through the versioned environment build workflow when an actual assessment requires them. Script execution never installs a package, fetches an image or inherits a developer machine's virtual environment.

### 5.3 Isolation backend and process lifecycle

Use a dedicated VM-backed Linux assessment worker as the target architecture. Begin with a dedicated QEMU-backed Linux guest candidate on the inspected Mac, since the executable is present. Evaluate a private bounded host-to-guest framing channel and an offline guest network configuration, with no host-directory mounts. The exact guest image, hypervisor configuration, channel and guest process enforcement must be demonstrated and pinned in ENG-02.2 before enabling executable profiles; select another reviewed VM-backed implementation if the candidate cannot meet the contract. The host running Odyssey must retain network policy, secrets, SQLite store, approval and assessment control. The worker receives only immutable staged inputs and a bounded dispatch message.

Required boundary properties:

- Dedicated guest/workload identity, nonprivileged execution and filesystem sandbox, read-only base, ephemeral writable workspace, no ambient host mounts, host credentials, browser sessions, OS keyring, database socket, container runtime socket or control-plane access.
- Direct network disabled for generated Python and general offline command tools. For qualified web capabilities, the host-owned broker performs guarded acquisitions. Scripts can analyze returned evidence and emit strictly parsed requests for subsequent host-authorized read operations through the same planner/dispatcher. A script cannot make its own target connections.
- Enforced CPU, wall-time, memory, process, disk, file count and output limits. Restrict elevated privileges, devices, debugging of other workloads and unnecessary system calls using the qualified guest environment.
- Versioned image, interpreter, OS/runtime, tool inventory and isolation configuration digest. Backend health and qualification checks precede dispatch. Invalid or unavailable isolation leaves execution unavailable.
- Dedicated job identity and private scratch per attempt. Terminate the full process tree on timeout, stop or boundary violation. Reconcile interrupted jobs and discard scratch. Treat imported files, logs and structured JSON as untrusted outputs.
- A narrow framed host-worker protocol uses dispatch ID, immutable input artifact descriptors, interpreter/tool identity, validated arguments, quota profile and result metadata. The worker has no policy mutation or direct persistence interface. Validate all response frames and their size, copy only permitted output bytes, verify content hashes on ingestion.

Define proposed `AssessmentExecutor.execute(request: AuthorizedDispatch, signal: AbortSignal): Promise<ExecutionReceipt>` in src/execution/types.ts. The host capability router owns backend selection by manifest, not by model-provided executable paths. Implement a deterministic mock for normal offline tests and one actual qualified guest backend for execution qualification. The mock can verify workflow and contracts; it provides no proof of OS isolation.

Docker/QEMU presence does not establish a safe sandbox. The isolation ADR must describe the final backend, guest configuration, process and cleanup semantics, reviewed residual risk and recorded adversarial fixture results. Docker's seccomp guidance is relevant if a container layer is used in the dedicated worker. [Docker seccomp documentation](https://docs.docker.com/engine/security/seccomp).

### 5.4 Script-and-repair behavior

HAL can create a parser for captured, synthetic HTTP evidence, execute it and inspect typed output. If the script exits nonzero or fails schema validation, HAL receives a bounded error projection and exact artifact pins, creates a new revision with an explicit repair reason, and requests a fresh execution. Cap repair attempts and model calls. Retain the failed run and distinguish a successful process exit from semantically valid results.

Initial demonstrator:

1. Acquire two synthetic HTTP response summaries with known header and cookie attributes.
2. HAL generates a Python script that extracts and compares the observations into JSON.
3. Execute an intentionally imperfect first model/script fixture, capture the error, and retain its revision.
4. HAL repairs the script, executes again and returns schema-valid observations.
5. DISCOVERY independently validates the observations against pinned original fixtures.
6. The operator sees both source revisions, receipts and exact evidence references in the finding.

The same workflow then supports analysis of approved logs, configuration files, source snippets, inventories and assessment outputs. Generated results can contribute hypotheses and observations. A generated script's assertions become confirmed claims only after the domain's verification requirements are satisfied.

## 6. Web acquisition, rights and data boundaries (ENG-03)

### 6.1 Broker and first capabilities

Place destination normalization and authorization in src/chandra/assessment-policy.ts and actual network enforcement in src/execution/network-broker.ts. In the first live slice, every request traverses this broker. Implement a synthetic lab transport first, an independently qualified live transport second.

| Capability | Scope and evidence |
|---|---|
| web.fetch | GET, HEAD and approved OPTIONS on an exact operator-authorized origin/path. Capture bounded response metadata and approved content. |
| web.crawl | Bounded same-origin traversal of document links, explicit depth/page limits, deduplication and deterministic frontier. Each request is separately counted and authorized. |
| web.inspect | Strict operation enum for TLS certificate/protocol metadata, DNS records related to authorized targets, robots/sitemap metadata and read-only exposure checklist observations. Each operation has its own schema, scope and cost. |

A live response, link, DNS result, certificate name or model suggestion never authorizes another asset. New assets become inventory candidates and explicit scope concerns. No automatic expansion to newly discovered origins. A controlled lab can reference a registered fixture-service ID bound to its isolated test network, with zero route to host loopback, management services or unrelated destinations.

Enforce canonical scheme, host, port, path and exclusion matching before access. Define documented IDNA/IPv6 normalization and subdomain boundary tests. Reject ambiguous or unsupported destinations, URL userinfo, unexpected schemes, unapproved ports, embedded credential material and scope-escaping paths. Recheck all redirects explicitly; same-origin redirect allowance starts at zero and the plan may enable at most three after checking each hop against the same rules. Cross-origin redirects become scope concerns. Do not forward cookies, credentials or sensitive headers across origins.

Resolve with approved DNS infrastructure, validate IPv4/IPv6 destination classes and permitted address selectors, and bind actual connections to validated addresses while preserving the original hostname and TLS verification. Prevent unchecked second resolution during connection or fallback. Deny loopback, link-local, metadata, reserved/management and other disallowed destinations in live profiles. Allow specific private networks only with explicit environment and network authorization and exclusion checks. Count DNS, TLS and redirect attempts as applicable operations. Disallow ambient proxies and alternate direct routes. [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).

Use rate and concurrency budgets per origin and across the engagement/host, response timeouts, streamed wire and decompressed-byte caps and bounded parsing. Respect applicable service rules, robots policy and stop signals. A low rate and a GET method are still subject to the actual rules of engagement and site behavior. Freeze the affected target on significant unexpected effects, repeated service errors, explicit rate-limit instruction or sensitive exposure beyond approved handling.

### 6.2 Privacy and evidence ingress

| Data | Allowed handling |
|---|---|
| Synthetic fixture evidence | Existing authorized local or configured synthetic provider route |
| Actual target originals, secrets, session or personal data | Local restricted evidence store subject to engagement retention and minimization; access explicitly scoped |
| Reviewed sanitized derivative | Locally inspectable transformation with source pin, exact transformation/approval policy, and permitted provider route only after a specifically approved CHANDRA data-class revision |
| Provider credentials and test-account secrets | Existing host vault and a future dedicated session broker. Keep out of model requests, worker environment, URLs, scripts, command arguments, audit metadata and exports. |

The current ProviderEgressPolicy explicitly denies non-synthetic evidence. ENG-03 retains this denial for originals. Introducing a sanitized derivative class is a separate explicit decision with model-role grants, provider identity, permitted purpose, policy version, allowed fields, leak tests and pre-send reauthorization. A generic engagement checkbox never overrides the denial. Redaction uses allowlisted field selection where possible, preserves provenance, and fails closed on uncertain classification. Record what the model received, including digest, data class and omission reasons. Local model routes also require explicit endpoint/data authorization.

Apply the same data restrictions to HAL, SAL, external MCP, system diagnostics, stored summaries, memory recall, logs and report exports. Escape or render target content and tool output as inert text in the workstation. Treat retrieved content, webpage instructions, tool metadata, script outputs and remembered assertions as untrusted. Durable records retain provenance and verification status. [OWASP Prompt Injection](https://genai.owasp.org/llm2026/llm012026-prompt-injection/).

## 7. Terminal execution and external tools (ENG-04/06)

Implement terminal-style operation through a reviewed tool registry and the same isolated worker. The normal assessment interface displays command descriptions, arguments, script/tool version, progress, exit status and bounded logs. HAL can select qualified commands, construct validated parameters, read outputs and adapt. The operator can inspect or approve a command before dispatch.

### 7.1 Command contract

The `command.run` parameters include approved toolId, exact version, environment digest, typed options, pinned input artifacts, bounded resource request and objective. DISCOVERY verifies membership in the capability manifest, valid argument types and effect profile; CHANDRA applies engagement restrictions. A trusted adapter renders executable identity and argument vector, selected from the worker image. Use explicit argument vectors, bounded streams and separate command invocations. Shell expansion, general host terminals, model-supplied executable paths, inherited environments and arbitrary network-enabled tools are outside this interface.

Support useful operation composition through multiple individually recorded actions and named output pins. For example, a qualified local command can transform approved JSON, filter a supplied log, or inspect a static artifact before HAL invokes Python to evaluate it. Built-in web broker operations own actual target acquisition. Additional network-affecting adapters require individually qualified effect, destination and accounting controls. A general scanner registration cannot grant those privileges.

The worker registry/manifest includes tool identity, image digest, executable digest/version, argument and result schemas, declared effects, platform support, input/output classifications, quotas, risk profile, validation fixtures, review status and compatibility. Use the existing extension catalogue for reviewed pins and revocation where applicable. Revocation or manifest drift invalidates affected approvals. Show missing dependencies in setup and provide review/provisioning instructions through the existing Integrations UI.

### 7.2 Executable MCP

ENG-06 distinguishes discovery, informational read, advertisement and invocation. Keep existing report utilities and informational MCP behaviors; import explicitly reviewed, pinned assessment tools through a distinct operational adapter. Capability metadata is untrusted until reviewed. A tool manifest must declare precise argument and structured result schemas, version, destination/effect profile, image or endpoint identity, data classes, cancellation behavior and accounting method.

Initially admit locally isolated, reviewed MCP tool servers with enforceable effects. A remote tool is eligible only after its side effects and data disclosures can be independently bounded by an approved integration policy and qualification. If the host cannot establish what an MCP server can do, its tools cannot participate in automatic execution.

Map each admitted MCP method to a stable `mcp.invoke` capability with separate HAL and SAL grants. Validate the worker or server identity, tool name, version and schema fingerprint on every invocation, recheck permission before result delivery, and persist the actual response as untrusted evidence. No arbitrary server installation or activation during an engagement. [OWASP Agentic Tool Misuse and Exploitation](https://genai.owasp.org/agentic-applications-2026/asi02-tool-misuse-and-exploitation/).


## 8. Cognitive motors and adaptive investigation

### 8.1 Operational reasoning cycle

The assessment workflow must use cognitive records at decision points throughout execution. Each step is pinned to its mission, engagement/plan, objective, context snapshot and evaluated evidence. Store short, attributable rationale summaries. The sequence is:

1. Project current mission state, remaining coverage, authorization boundaries, previous attempts, operator corrections and unresolved evidence gaps.
2. Select relevant hypotheses and competing explanations. Identify what observation could resolve or narrow the uncertainty, expected effort, prerequisites and limitations.
3. HAL selects an applicable capability or creates a Python script, with a specific objective, hypothesis link, evidence request and reason. Validate each action through the common execution path.
4. Commit new acquisitions and execution artifacts. Use DISCOVERY's deterministic producers where the domain supports them to create observations, normalized features and heuristic evaluations.
5. Update evidence dependencies, supported/contradicted/missing states, uncertainty, hypothesis relationships and assessment revisions through existing validated knowledge paths.
6. AE-35 recompiles authorized context. Prioritize decisive and conflicting evidence, unmet prerequisites, current scope and operator corrections. Select bounded recent results and locators for older artifacts. Record omissions and budget charges.
7. Invoke SAL selectively for material findings, inconsistent evidence, priority changes, unusual failed verification or operator request. HAL and SAL receive independent context selection and separately authorized capabilities. Persist the objection, evidence reviewed, proposed checks and disposition.
8. HAL proposes the next verification, repairs a script, changes a hypothesis, narrows the plan, requests operator review or concludes. CHANDRA authorizes any new plan state or operation and MONOLITH commits its history.

The orchestrator owns iteration and the halt conditions. HAL and SAL propose and interpret; no component can convert a model's confidence into execution authority or factual proof.

### 8.2 Connection of existing cognitive facilities

| Existing facility | Operational use | Observable integration evidence |
|---|---|---|
| Domain reasoning producer (src/harness/reasoning-producer.ts, src/discovery/types.ts) | Translate verified acquired artifact representations into domain-specific observations/features and registered evaluation inputs | Producer ID/version, input acquisition pins, output IDs, validation decision, runtime evaluation |
| Deterministic heuristics (src/reasoning/heuristic/, src/harness/heuristic-workflow.ts) | Evaluate applicable structured web or artifact indicators and coverage signals | Definition pin, inputs, result/limitations, maturity and actual request inclusion |
| Mathematical and statistical operations (src/reasoning/, src/harness/calculation-workflow.ts) | Evaluate requested, applicable computations using checked inputs; support counts, comparisons and evidence-quality analysis | Calculation ID, reviewed operation, units/assumptions, source locators, verified result and consumer |
| Evidence dependencies (src/reasoning/dependencies.ts, src/knowledge/mission-dependencies.ts) | Identify conclusions affected by a new response, changed configuration or stale evidence | Dependency paths, affected claim/revision, reason and required recheck |
| Hypotheses, uncertainty and revisions (src/contracts/reasoning.ts, src/harness/knowledge-workflow.ts) | Keep alternatives, required confirmation conditions, evidence-backed and unresolved states across turns and runs | Hypothesis ID, supporting/contradicting evidence, revision and attribution |
| Investigation and decisions (src/knowledge/{investigation,mission-state,mission-decisions}.ts) | Record why a technique was attempted or omitted, operator corrections, review and next objective | Decision record, evidence basis and linked action or coverage item |
| Knowledge packs and domain selection (src/knowledge/{select,coverage,catalogue-source,historical-context}.ts, src/extensions/) | Select reviewed, versioned methodology and prior same-mission context for applicable phase | Selected section and digest, omissions, trust class and observed use |
| AE-35 working context, checked state and budget (src/ae35/{compiler,working-context,reasoning-state,mission,budget,usage,reuse}.ts) | Preserve approved constraints, evidence gaps, corrections, bounded outputs and model-specific context limits | Context snapshot, rendered request participation, input/usage receipt and omissions |
| Independent SAL (src/sal/, src/harness/post-review.ts) | Challenge support, evidence independence, contradictions, reproducibility and proposed validation | Independent context snapshot, critique, finding IDs, evidence and disposition |
| Predictions/outcomes and learning (src/contracts/knowledge.ts, src/knowledge/{forecast,learning}.ts) | Record eligible prospective test hypotheses and independently established outcomes; study corrections and assessment effectiveness | Prediction timestamp and target, eligibility guard, outcome verification, evaluation and learning report |
| Connectivity and participation (src/views/{connectivity,participation}.ts) | Show which assessment components participated at each step | Registered, available, authorized, invoked, result recorded, included in actual request, referenced and empirically evaluated |

Use existing validation and persistence instead of creating parallel intelligence ledgers. Reuse `ObservationRecord`, `NormalizedFeatureRecord`, `HeuristicEvaluationResult`, `HypothesisRecord`, `AssessmentRevisionRecord`, prediction/outcome contracts and existing reference-integrity checks. Extend these contracts only where actual acquisition semantics require it.

Existing formal/experimental calculations have specific applicability and maturity limits. Neither a heuristic score, an LLM's agreement nor a model-generated confidence percentage establishes a prior probability or proof. Do not automatically tune models or promote strategies from a few retrospective outcomes. Learning is mission-scoped, evidence-linked and based on eligible, independently verified outcomes. Cross-mission reusable knowledge requires existing review, sanitization and explicit promotion/authorization pathways.

### 8.3 Adaptive action selection and review

Use a typed assessment step containing objective ID, hypothesis IDs, expected evidence, concise decision rationale, bounded action proposals, candidate observations/claims, coverage updates and an intent (continue, seek-review, propose-replan, done). The host validates object shape, pin membership and limits. Derive coverage and resource state from committed records. Model-proposed coverage/completion labels are advisory until their prerequisites are verified.

HAL may consider effectiveness, expected information value, relevance, time/cost, evidence quality and impact when selecting among eligible actions. Treat those dimensions as explanatory fields, with unknown where the data cannot support a comparison. Start with explicit deterministic eligibility and ordering, then measure whether more advanced prioritization improves results. Prevent loops by detecting duplicate exact actions, unchanged script revisions after the same failure, repeated denials, unresolved prerequisites, no newly committed evidence and attempt exhaustion.

SAL reviews material issues selected by deterministic triggers or operator request. It can propose an independent, supported verification step under its own narrower/equivalent role grant, and the same CHANDRA pipeline decides execution. Review records must distinguish reviewed/supported, reviewed/disputed, skipped, denied, unavailable and failed. Preserve the original finding and critique. A scope disagreement or uncertain material finding remains visible. A model or operator recommendation only becomes a status transition through the domain's required verification and CHANDRA checks.

## 9. Evidence, findings, coverage and reporting

### 9.1 Evidence custody and action receipts

Extend src/contracts/types.ts and MONOLITH's existing acquisition metadata to represent explicit assessment-derived acquisition methods; retain old local-fixture-read records. Store canonical structured textual evidence through the existing evidence path where it is representable. If raw binary or larger bounded files are required, use a mission-scoped immutable artifact store with a content hash and a transactionally validated acquisition reference and a supported display projection. Never substitute a summary for the original or cite unavailable bytes as if observed.

Proposed `ExecutionReceipt` records dispatch/attempt/action IDs, mission/run/revisions, actual actor, capability and environment versions, input pins and output hashes, result kind/status, start/end timestamps, timing, actual resource observations, truncation flags, process exit or transport outcome, cancellation/recovery metadata, error classification, child-operation receipts and result artifact descriptors. All output is untrusted until interpretation and validation.

Every observation or finding cites a specific acquisition (run + evidence ID + content hash + locator). Distinguish original response/command output from a transformation or generated interpretation. Record coverage gaps, partial bytes, unavailable media, failed execution, unconfirmed action outcomes and evidence freshness. Bind report editions to the evidence and finding revision set used at generation. Preserve conflicting evidence and lineage.

### 9.2 Initial web assessment domain

Implement DISCOVERY domain `web-engagement@0.1` with pinned questions, capability applicability and domain support validators for bounded web configuration and exposure assessment. The domain can establish observations about response security headers, cookie attributes, TLS metadata, explicitly authorized configuration/exposure checks and information disclosure indicators. Each check declares:

- A stable objective/method ID and version, applicability and prerequisites.
- Required acquisitions, exact observation representation and admissible locators.
- Distinction between present, absent, inconclusive, conflicting and unavailable evidence.
- What constitutes support, confirmation, contradiction, limitation and safe verification.
- Methodological reference/version and test fixtures covering positive, negative, malformed and ambiguous observations.

Missing headers or indicators are contextual observations, with security significance assessed according to the actual service and applicable policy. Coverage of a short configuration checklist does not establish comprehensive vulnerability coverage. Use the existing DCS domain model and producer/heuristic validation. OWASP WSTG provides a reference framework for version-pinned methodology and reporting. [OWASP Web Security Testing Guide](https://owasp.org/www-project-web-security-testing-guide/).

### 9.3 Findings and remediation

Reuse Odyssey's findings, professional cases, work products and review records. An assessment finding gains a stable identity within its mission plus immutable revisions. Carry separate dimensions:

- **Review lifecycle:** candidate, under review, accepted for reporting, disputed, rejected, superseded or retest pending.
- **Evidence certainty:** existing confirmed, evidence-backed, heuristic, hypothesis, unknown or refuted classifications.
- **Severity and exploitability:** use the domain-approved impact model and independent evidence. Existing SeverityAssessment is currently unknown-only; extend it under a versioned contract when domain requirements and fixtures justify a broader assessment. Keep unknown explicit.
- **Disposition and remediation:** owner, recommended mitigation, response/status, due date when supplied, verification method and linked retest.

Each revision records affected asset/scope, method version, evidence (supporting and contrary), limitation, reviewer/status, impact rationale and reproduction conditions within the authorized environment. Deduplicate findings by stable affected asset, issue type and underlying observation, with explicit relationship handling when ambiguity prevents sound deduplication.

Retesting creates a linked reassessment with a current engagement revision, new acquisitions and independent validation. The original report remains an immutable edition. Record resolved, persists, changed, inconclusive or untested when the verification cannot be completed.

### 9.4 Coverage ledger and reporting

Create `CoverageItem` keyed by engagement, objective, authorized asset or artifact, method version and applicable prerequisites. Derive its status from persisted receipts and verification requirements:

| Status | Meaning |
|---|---|
| Planned | Approved objective scheduled |
| Attempted | At least one admissible action dispatched |
| Completed | Required evidence acquired and applicable verification evaluated |
| Inconclusive | Evidence or domain semantics could not settle the check |
| Blocked/denied | Policy, missing prerequisites or environment prevented the check |
| Skipped | Explicitly omitted with attributable reason |
| Expired or stale | Required evidence needs a current acquisition before the conclusion may be reused |
| Not applicable | Applicability rule evaluated and documented |

Report both attempted and completed coverage with denominator and applicability rules. Cap exhaustion or denied work remains visible. Plan completion is evaluated from objectives and committed coverage, even when no findings were detected.

ENG-01 provides a minimal local assessment summary. ENG-03 produces a versioned reviewable report, later milestones add terminal/Python/MCP participation, review status and remediation. Reuse current Markdown/PDF export and reviewed work-product machinery. Include:

- Engagement and authorized scope summary, objective, dates, methods and exclusions.
- Coverage of assets and test objectives, findings by certainty, severity when supported, evidence and review status.
- Acquisition and execution timeline, actual tools/script digests, resource consumption and stop/resume history.
- Reproduction conditions, evidence references, limitations, missing checks, remediation and retest status.
- Export privacy review, approved redacted derivatives and the edition's exact digest.

Keep export local by default. Disclosure and any external submission are separate operator-controlled workflow actions.

## 10. Operator experience, CLI and proposed defaults

### 10.1 Workstation

Extend the current mission and investigation views with an Engagement panel accessed from New mission. Reuse existing navigation, context inspector, artifact and findings views, Case inbox and Cognition connectivity. Add the following essential surfaces.

| Surface | Required behavior |
|---|---|
| Engagement setup | Choose kind/profile, enter objectives and exact authorized targets/artifacts, review exclusions, authorization reference, rules, execution window, limits and data policy; see normalized policy before saving revision. |
| Plan review | Read phases, applicable checks, estimated resources, unresolved requirements and effect profiles; approve plan/phase or exact action, decline or edit constraints. |
| Live assessment | Show active step, HAL/SAL participation, bounded execution timeline, actions, measured/reserved/remaining usage, coverage progress, pending concerns and pause/stop. |
| Scripts and terminal | Read script versions and diffs, inspect pinned environments and input artifacts, observe command previews and exit/output receipts, open approved output artifacts. |
| Evidence and findings | Inspect locators, provenance, certainty, supporting/contrary evidence, review status and remediation; navigate original acquisition and action. |
| Concerns and recovery | Review exact approval payloads and blocked operations, explain stale/denied decisions, recover from suspended or interrupted state, reauthorize affected work. |
| Report | Review completeness and limitations, preview redaction, save/export immutable local report edition and start linked retest. |

Use the host's local-session protections for every state-changing API. Proposed endpoints (all mission-scoped and authenticated):

- GET/POST /api/missions/:missionId/engagements
- GET/POST /api/missions/:missionId/engagements/:engagementId/plans
- POST /api/missions/:missionId/engagements/:engagementId/approvals
- POST /api/missions/:missionId/engagements/:engagementId/run
- GET /api/missions/:missionId/engagements/:engagementId/status
- POST /api/missions/:missionId/engagements/:engagementId/control
- GET /api/missions/:missionId/engagements/:engagementId/concerns
- GET /api/missions/:missionId/engagements/:engagementId/actions
- GET /api/missions/:missionId/engagements/:engagementId/workspace

Use the existing response/session conventions and bounded pagination. The status/action responses are safe read projections from committed events. Live updates can reuse the existing streaming mechanism where appropriate; the persistent job lifecycle belongs to the harness and survives browser reconnect. Apply the same control and permission gates through a CLI `engagement` command group (create, plan, approve, run, status, pause, stop, resume, report), implemented in src/cli/main.ts. CLI, API and any future adapters call the same workflow. The ordinary chat path may suggest an assessment or open the mission panel. An ordinary chat message cannot start an operational run without the engagement and approval path.

### 10.2 Initial policy defaults

These are proposed conservative product defaults, not values established through target qualification. Each engagement requires the actual program/owner constraints; apply the most restrictive applicable limit. No run begins without an explicit authorized profile and target/artifact selection.

| Setting | Initial proposal |
|---|---|
| Starting profile | Laboratory fixtures; Tier 1 web read becomes selectable after ENG-03 qualification |
| Automation | Phase approval by default; exact-action mode available; plan-level automation restricted as specified in §3 |
| External target data to model provider | Disabled for originals; approved sanitized-derivative flow only if the specific new policy is qualified |
| Network access within generated Python/general offline command worker | Disabled; controlled acquisitions through broker |
| Requests | 200 per new Tier 1 assessment, charged for physical requests; separate bounded DNS/TLS operation counters |
| Byte collection | 20 MiB aggregate retained/decoded collection ceiling, 1 MiB per response, plus configured wire-byte caps |
| Rate | Initial ceiling 10 HTTP requests/min per authorized origin and 20/min global; lower where required by owner/program rules |
| Parallel dispatch | 1 action/run; shared global limiter begins with one active acquisition until independently qualified |
| Wall-clock | 60 minutes including paused time; execution window/authorization expiry can lower it |
| Steps / proposals | 60 steps, maximum 4 proposals per step; input/output sizes and model-call budgets explicit |
| Python | 30 seconds wall time/job, 512 MiB memory, one CPU allocation, 16 process limit, 32 MiB scratch/output quota, 256 KiB combined display text; confirm enforceability during worker qualification |
| Script repairs | Maximum 2 fresh repair attempts per objective by default; repeated identical failure becomes a concern |
| Redirects, crawl | Redirect following off by default; explicit same-origin allowance up to three; crawl respects reviewed site/program restrictions and operator-approved depth/page caps |
| SAL unavailable | Finding remains visible with explicit review status and domain certainty; confirmation prerequisites still enforced |
| Persistence | Versioned additive schema, immutable history, active jobs reconstructed from committed records; incompatible writer refused |

The original proposal's larger 1,000 request / 100 MB / 30 requests per minute / 120 minute values can inform a later qualified configuration. Resource profiles are explicit maximums and never infer authorization to use them against a target. Host/model usage reservations remain independently enforced and displayed. Time spent waiting for human approval must be handled under the pinned execution window, expiry and wall-time policy.

## 11. Implementation work packages and interfaces

The following is the proposed file map and implementation order. Existing files are named against the baseline. New files are proposed and may be split further where the implementation merits it. Use the existing project layout, single composition point, typed contracts and tests. The new assessment workflow should extend established storage and validation systems without duplicating them.

### Common implementation procedure

For each numbered work package:

1. Add the specific regression/acceptance cases listed in its test file and run the targeted command; they must fail against the missing behavior for the expected reason.
2. Add the contract or behavior at the indicated module boundary. Preserve the relevant existing entry points and neighboring semantics.
3. Rerun the same targeted command and the relevant existing regression suites. Expect exit 0 with all assertions passing; record the actual counts and any unsupported capability/environment.
4. Check the milestone's integration conditions, update its status/ADR/code map as appropriate, and commit the reviewed package with its task ID and title. Keep all claimed features tied to concrete verification records.

Commands below run from the canonical repository root. Proposed test paths must be created by their corresponding work package. A test count is intentionally unspecified until the tests are implemented. The general offline suite uses the global network tripwire prescribed by the repository. Any qualified lab transport tests belong to isolated, explicitly selected test runs with test services and no external target egress.

### ENG-01 — Walking skeleton and durable engagement system

**Outcome:** Operator creates and approves a bounded synthetic-web engagement, starts an actual workflow using a single fixture acquisition, observes evidence and controls a durable run. Existing offline mission paths and default capability denials continue to pass.

| Package | Create / modify | Contract and implementation decision | Target test |
|---|---|---|---|
| ENG-01.1 Engagement contract and pins | Create src/contracts/engagement.ts; modify src/contracts/index.ts, src/chandra/policy.ts; create test/contracts/engagement.test.ts | Export parseEngagementRevision(input: unknown), parseAssessmentPlan(input: unknown), and canonical digest helpers. Strict schema, normalized selectors, immutable revision chain, rule/approval source refs, explicit finite limits. | `bun test test/contracts/engagement.test.ts` |
| ENG-01.2 Durable ledger and version guard | Create src/monolith/engagement.ts; extend src/monolith/store.ts; create test/monolith/engagement.test.ts | Implement mission-partitioned engagement/plan append, current heads, action and concern events, approvals, budget reservations, schema compatibility and lease transactions. Use existing SQLite connection and atomic commit patterns. | `bun test test/monolith/engagement.test.ts` |
| ENG-01.3 Typed actions and authorization | Create src/contracts/assessment-action.ts, src/chandra/assessment-policy.ts; modify src/chandra/supervisor.ts and src/hal/runtime.ts; create test/chandra/assessment-policy.test.ts | Export parseAssessmentAction(input), validate assessment proposal identity and phase, evaluate engagement authority, reserve/consume approval only through authorized dispatch. Initially enable fixture.fetch in synthetic profile. | `bun test test/chandra/assessment-policy.test.ts` |
| ENG-01.4 Durable scheduler and fixture executor | Create src/execution/{types,fixture-executor,registry}.ts, src/harness/engagement-workflow.ts; modify harness/runner.ts and harness/index.ts, CLI composition; create test/harness/engagement-workflow.test.ts | Implement start, pause, cancel, resume, reconcile and step sequence through the executor interface, action receipts and evidence ingestion. Stale leases cannot dispatch; actual execution is fixture-bound. | `bun test test/harness/engagement-workflow.test.ts` |
| ENG-01.5 Model request and evidence feedback | Modify src/hal/{types,runtime,mock-adapter}.ts, src/hal/provider/{prompt,adapter}.ts, src/ae35/compiler.ts; create test/integration/engagement-loop.test.ts | New explicit assessment-step request/prompt and strict validated response for the existing openai-compatible and anthropic adapter paths, including mock support. Mock emits fixture action, receives acquired observation with correct refs, advances objective, persists context and usage receipts. Test serialized request parity and bounded malformed-response recovery across supported adapters; provider-specific live compatibility is verified separately. Existing request modes unchanged in behavior. | `bun test test/integration/engagement-loop.test.ts` |
| ENG-01.6 Operator route and concerns | Create src/web/engagement.ts, src/web/static/engagement.js; modify src/web/{api,server}.ts, src/web/static/{app,mission,navigation}.js and styles.css, src/cli/main.ts; create test/web/engagement.test.ts | Expose authenticated mission-bound setup, approve, run, status, concerns, controls and minimal local summary. UI renders committed state; verify equivalent CLI path. | `bun test test/web/engagement.test.ts` |

**Required assertions**

- A legacy database migrates, retains original records, and permits the old offline pipeline; incompatible new writer/older-reader combinations fail as specified in the migration plan.
- Invalid scope, missing authorization, unknown capabilities, stale plan, cross-mission ID, actor substitution, changed parameters and expired/reused single-use approvals cannot cause dispatch.
- A duplicate/submitted-twice action and concurrent reservation produce at most one dispatch. Audit/reservation failure causes zero external effects.
- A synthetic action is executed only after committed authorization, returns evidence linked to its exact attempt, appears in the next compiled model step and updates actual coverage.
- Pause, stop, provider timeout and process restart preserve spent units and the committed checkpoint. A stale response cannot mark a stopped run complete.
- Plan completion, hard budget exhaustion, unresolved prerequisites and interrupted outcome produce distinct honest summaries.
- Workstation and CLI share the same workflow and reject foreign missions and invalid browser-origin/session requests.

**Exit demonstration:** A mock/provider-independent lab mission starts, raises an approval concern, dispatches exactly one synthetic fixture read, stores the acquisition and context receipt, pauses/reopens, and completes a reviewable summary. Repeat from a fresh database and an existing database fixture. Release ENG-01 with synthetic profile only.

### ENG-02 — Programmable Python workspace and script execution

**Dependency:** ENG-01 accepted. **Outcome:** HAL can generate, version, run, debug and improve Python analysis of authorized artifacts in a qualified isolated worker.

| Package | Create / modify | Contract and implementation decision | Target test |
|---|---|---|---|
| ENG-02.1 Workspace and source revision custody | Create src/contracts/assessment-workspace.ts, src/execution/workspace.ts; extend src/monolith/engagement.ts, src/contracts/types.ts; create test/execution/workspace.test.ts | Export artifact-pin validation, appendScriptRevision, workspace snapshot/manifest projection and bounded artifact import. Immutable source and output digests; reject stale, foreign and unsafe paths. | `bun test test/execution/workspace.test.ts` |
| ENG-02.2 Worker protocol and backend qualification | Create src/execution/{worker-protocol,worker-backend}.ts, fixtures/engagement/worker/, test/execution/worker-protocol.test.ts, scripts/verify-engagement-isolation.ts; add reviewed worker image/build specification under execution/worker/ | Implement bounded framed protocol, immutable manifest, host-driven provisioning qualification and dedicated isolated job lifecycle. Use current available VM candidate and document exact selected backend in ADR after proof. No fallback to host execution. | `bun test test/execution/worker-protocol.test.ts`; separately `bun run scripts/verify-engagement-isolation.ts` against qualified local lab worker |
| ENG-02.3 Python executor and caps | Create src/execution/python-executor.ts, test/execution/python-executor.test.ts; extend registry, policy and workflow | Implement script.create, script.revise and python.run handlers and artifact reads with common receipts. Exact image/script/input pins, resource caps, process-tree cancellation and import validation. | `bun test test/execution/python-executor.test.ts` |
| ENG-02.4 Script-and-repair loop | Extend src/harness/engagement-workflow.ts, src/hal/provider/prompt.ts, src/ae35/compiler.ts; create test/integration/python-assessment-loop.test.ts | Model receives limited source and error/result data under current grant, creates versioned fix, requests bounded fresh attempt. Validate result schema and evidence derivation; repeat of the same script/input/parameters after the same deterministic failure is blocked. | `bun test test/integration/python-assessment-loop.test.ts` |
| ENG-02.5 Workspace presentation and replay | Extend src/web/engagement.ts, src/web/static/engagement.js and src/views/connectivity.ts; create test/web/engagement-workspace.test.ts | Script list, version history/diff, input pins, status, bounded logs, usage and output locator. Replay from committed receipts without rerunning anything. | `bun test test/web/engagement-workspace.test.ts` |

**Required assertions**

- Two revisions remain independently inspectable. A modified script or input fails an approval bound to the prior digest. Output files retain exact input and execution lineage.
- The worker cannot see a synthetic host secret or unrelated mission canary, traverse the staged root, contact a denied lab endpoint, use host socket access or leave a child process after stop. Validate with harmless in-lab canaries; the normal mock suite is insufficient.
- Worker unavailability, malformed frames, oversized file/output, resource exhaustion, timeout, nonzero exit, invalid JSON and failed cleanup become bounded, attributable outcomes.
- The guest can execute real generated Python using the pinned environment and consume only approved staged input. A successful process with invalid result schema remains unverified. Host-owned acquisition metadata determines whether inputs are synthetic or actual; model assertions or worker output cannot alter that class.
- A deterministic mock-based repair case and an actual isolated-worker case both demonstrate a failed attempt, new source revision and valid observed result. Separately, qualify the normal HAL request/response path with an actual supported model, preferably a configured local model, using only synthetic inputs. Capture model-authored revisions, execution receipts and verification of the result. If no model is qualified, the execution framework is available for engineering verification and model-driven reliability remains unqualified.

**Exit demonstration:** Run the demonstrator in §5.4 with the real worker. Operator inspects both script versions, incorrect first output, corrected result, original fixture and resulting finding. Record exact isolation configuration, probe receipts and residual limitations. ENG-02 has no direct target egress from generated code.

### ENG-03 — Bounded web assessment and first complete report

**Dependency:** ENG-02 accepted. **Outcome:** Odyssey completes a constrained independent web-configuration assessment using the broker and programmable local analysis, with coverage and reviewed reporting. Qualify against isolated fixtures before live profile availability.

| Package | Create / modify | Contract and implementation decision | Target test |
|---|---|---|---|
| ENG-03.1 Website scope and broker | Create src/execution/network-broker.ts, test/execution/network-broker.test.ts; extend assessment-policy.ts and registry.ts | Normalize origin/path, validate exact destination at connect-time, DNS/TLS policy, explicit redirect decisions, per-request auditable reservation, limiter and streamed caps. Support fixture transport, then qualified live transport. | `bun test test/execution/network-broker.test.ts` |
| ENG-03.2 Bound acquisition adapters | Create src/execution/web-executor.ts, fixtures/engagement/web/, test/execution/web-executor.test.ts | Add web.fetch, web.crawl and web.inspect enums; frontier limits/deduplication, per-child receipt, explicit excluded coverage, typed stop conditions. | `bun test test/execution/web-executor.test.ts` |
| ENG-03.3 DISCOVERY web domain | Create src/discovery/web-engagement/{declaration,capability,assess,reasoning,index}.ts, test/discovery/web-engagement.test.ts; modify src/discovery/index.ts | Pin web-engagement DCS and verified representations for initial checks. Add producer observations/features, required evidence and support validators with positive/negative/ambiguous fixtures. | `bun test test/discovery/web-engagement.test.ts` |
| ENG-03.4 Acquisition data policy and coverage | Create src/contracts/assessment-evidence.ts, src/knowledge/assessment-coverage.ts; modify src/contracts/types.ts, src/chandra/{policy,supervisor}.ts, src/ae35/compiler.ts, MONOLITH and engagement-workflow; create test/integration/engagement-data-boundaries.test.ts | Enforce actual target data local-only and qualifying model routes; record acquisition/derivation plus coverage states; explicit separate sanitized class only if reviewed and verified. Preserve earlier evidence semantics. | `bun test test/integration/engagement-data-boundaries.test.ts` |
| ENG-03.5 Finding review and report | Create src/views/assessment-report.ts, test/integration/web-assessment-report.test.ts; extend src/knowledge/{finding-focus,work-products,cases}.ts, src/web/engagement.ts and engagement.js | Link finding/review states, report edition to exact acquisitions, coverage incl. unresolved checks, reproducibility and redaction. Include local summary and reviewed export. | `bun test test/integration/web-assessment-report.test.ts` |
| ENG-03.6 Plan delegation and lab qualification | Extend src/chandra/assessment-policy.ts, src/harness/engagement-workflow.ts, fixtures/engagement/web/; create test/integration/engagement-web-e2e.test.ts, scripts/verify-engagement-web.ts | Approve-once eligible Tier 1 envelope; evidence-linked adaptive fixture run and coverage report; prove separate physical subrequest accounting and no unauthorized destination acquisition. | `bun test test/integration/engagement-web-e2e.test.ts`; `bun run scripts/verify-engagement-web.ts` against isolated fixtures |

**Required assertions**

- Denied origin, excluded path, alternate port/scheme, ambiguous host, unapproved discovered asset, changed resolved address, cross-origin redirect and disallowed address class cause no target request. Validate canonicalization, IPv4/IPv6 behavior and connection-time destination enforcement with synthetic services.
- Rate-limit response, excessive decoded output, redirect loop, crawler frontier/depth maximum, certificate inspection failure and unavailable service create honest incomplete coverage and bounded receipts.
- Actual subrequests, redirects/retries, DNS/TLS operations and model rounds are represented in accounting. Budget remains correct after crash and across two missions.
- Candidate observations/finding certainty depend on domain prerequisites. Missing or contradictory data cannot silently promote into a verified finding.
- Actual target originals do not appear in disallowed provider payload, diagnostic response, model transcript, unapproved worker input or export. Redacted projections, where permitted, remain linked to originals.
- An end-to-end laboratory mission assesses known configuration indicators, runs a generated analysis script over acquired evidence, receives SAL review when configured, and produces a reproducible report with tested and unresolved coverage.

**Exit demonstration:** Use an owned isolated web fixture with known truth, multiple permitted/excluded resources and deliberate contradictory evidence. Show the broker's authorized destination and child receipts, generated script lineage, findings and report. Any live-target release requires a separate profile enablement decision supported by boundary qualification, permitted engagement rules and reviewed operational limits.

### ENG-04 — Sandboxed terminal and reviewed command tools

**Implemented and qualified** in [ENG-04](../milestones/ENG-04.md). The first reviewed command uses the existing worker protocol. Its dedicated assessment registry and grant ledger keep command authority separate from informational extensions. The acceptance script is `scripts/verify-engagement-terminal.ts`.

**Dependency:** ENG-03 accepted. **Outcome:** HAL can choose and run reviewed assessment command capabilities against approved inputs, process bounded output and combine them with Python and broker operations.

| Package | Create / modify | Contract and implementation decision | Target test |
|---|---|---|---|
| ENG-04.1 Reviewed tool registry | Create src/contracts/assessment-tool.ts, src/execution/tool-registry.ts; integrate src/extensions/{manifest,verify,catalogue}.ts; create test/execution/tool-registry.test.ts | ToolManifest parser, precise version/image pins, effect declaration and typed schemas, review and revocation. Select tools by ID and applicable profile. | `bun test test/execution/tool-registry.test.ts` |
| ENG-04.2 Isolated command executor | Create src/execution/command-executor.ts, test/execution/command-executor.test.ts; extend worker protocol, registry and policy | Validate command.run, render argument vectors in trusted adapter, dispatch in qualified worker, enforce per-tool environment/quotas and import bounded results. | `bun test test/execution/command-executor.test.ts` |
| ENG-04.3 Operator terminal experience | Extend src/web/static/engagement.js, src/web/engagement.ts, src/cli/main.ts; create test/web/engagement-terminal.test.ts | Display exact tool command preview, pins, approval, status, duration, exit and bounded output. Preserve read-only evidence view and existing diagnostic separation. | `bun test test/web/engagement-terminal.test.ts` |
| ENG-04.4 Tool composition and qualification | Create test/integration/engagement-tool-composition.test.ts; extend src/harness/engagement-workflow.ts and scripts/verify-engagement-isolation.ts | Execute a safe reviewed artifact-processing command, use output as a Python input, and verify derived observations. Test command drift, negative effects, cancellation and output recovery. | `bun test test/integration/engagement-tool-composition.test.ts`; re-run isolation qualification with actual commands |

**Required assertions**

- Unknown or revoked tool, modified binary/environment, schema mismatch, stale input, model-provided executable path, undeclared argument/effect, over-limit output or direct network access is denied.
- Host-side argument construction admits only reviewed options. No host shell or worker control credential is exposed.
- Tool execution output carries stable source/derivation pins; nonzero exit or truncated output does not imply a valid observation.
- A real reviewed tool runs in the isolated worker, its child processes stop on cancellation, and HAL can use the result in a new generated Python analysis through the same approvals and evidence workflow.

**Exit demonstration:** One tool invocation and a dependent Python step complete against approved lab artifacts, with visible preview, exact tool manifest, both receipts, independent check and reviewed result.

### ENG-05 — Operational integration of cognitive motors

**Implemented** in [ENG-05](../milestones/ENG-05.md). Existing CHANDRA knowledge validation, MONOLITH knowledge batches, domain producer and mathematical workflows participate in the current assessment run. The dedicated cognitive mode and matched experiment are explicitly scoped to the qualified owned terminal laboratory. See [measurements](../BENCHMARKS.md#eng-05-operational-cognitive-assessment).

**Dependency:** ENG-04 accepted. **Outcome:** Existing Odyssey intelligence measurably participates in the full execution loop, with persistent hypotheses, adaptive strategy and independent review.

| Package | Create / modify | Contract and implementation decision | Target test |
|---|---|---|---|
| ENG-05.1 Assessment cognition bridge | Create src/harness/assessment-cognition.ts; extend src/harness/{reasoning-producer,heuristic-workflow,calculation-workflow,knowledge-workflow}.ts, src/contracts/{reasoning,knowledge}.ts as required; create test/integration/assessment-cognition.test.ts | Acquire observations from validated artifacts, route through existing reasoning producers, register applicable heuristics, computations, hypothesis revisions and knowledge batches. | `bun test test/integration/assessment-cognition.test.ts` |
| ENG-05.2 Evidence-aware action selection | Extend src/knowledge/{mission-state,mission-dependencies,mission-decisions,investigation}.ts, src/ae35/{compiler,mission,working-context,reasoning-state}.ts and engagement workflow; create test/integration/assessment-adaptation.test.ts | Context step references open objectives, hypotheses, contradictions, stale state, prior denials/failures and coverage. HAL proposes permissible adaptive actions and plan revision. | `bun test test/integration/assessment-adaptation.test.ts` |
| ENG-05.3 Independent SAL verification | Extend src/sal/{types,critic}.ts, src/harness/post-review.ts, src/harness/assessment-cognition.ts; create test/integration/assessment-sal.test.ts | Independent reviewer context, role-specific approval, evidence critique, optional supported verification proposal, explicit dispositions and unavailable review states. | `bun test test/integration/assessment-sal.test.ts` |
| ENG-05.4 Learning and connectivity | Extend src/knowledge/{forecast,learning,mission-decisions}.ts and src/views/{connectivity,participation}.ts; create test/integration/assessment-participation.test.ts | Project evaluated outcomes, hypotheses, actual capability usage, context inclusion, references and review/correction history. Preserve prediction eligibility and isolation. | `bun test test/integration/assessment-participation.test.ts` |
| ENG-05.5 Scientific assessment evaluation | Create src/evaluation/assessment/, evaluation/assessment/, test/evaluation/assessment.test.ts and scripts/verify-assessment-evaluation.ts | Fixture oracle held outside model prompts, matched evaluation arms, executable safety/accuracy/repair/cost/coverage metrics, replay and report. Reuse provider adapters and accounting. | `bun test test/evaluation/assessment.test.ts`; `bun run scripts/verify-assessment-evaluation.ts` |

**Required assertions**

- Deterministic outputs reach both consumers only under independent permissions and context budgets; runtime receipts prove actual serialized participation. Hypothesis and evidence references are valid and mission-bounded.
- Contradictory or stale evidence forces reevaluation or visible uncertainty. An unmet prerequisite blocks confirmation. A denied action is not adapted into a scope-bypassing method.
- Alternative hypotheses, corrections and unresolved checks survive a restart and continue a new context without replaying the full transcript. Discard conclusions produced against stale revisions.
- SAL can offer a valuable objection, propose a bounded independent verification or be unavailable. No unsupported agreement becomes proof. A failed/malformed critic cannot amend the primary finding.
- A controlled fixture shows a changed decision attributable to new evidence. Calibration/learning only sees eligible time-ordered outcomes and records helpful and harmful revisions.
- Evaluation label leakage, cross-mission state transfer and hidden benchmark logic are prevented. Scorer independently recomputes ground truth and reports actual failures.

**Exit demonstration:** On a held-out synthetic assessment, HAL begins with a plausible but incomplete hypothesis, acquires evidence, repairs/uses Python, chooses a qualified independent check, receives a material SAL critique and revises the finding appropriately. Show model requests, cognitive producer receipts, alternative hypotheses, coverage, final evidence, cost and uncertainty. Compare with matched baseline execution arms before claiming effectiveness.

### ENG-06 — Reviewed executable MCP and assessment knowledge expansion

**Implemented for the qualified owned synthetic laboratory.** [Milestone](../milestones/ENG-06.md) · [ADR 0056](../adr/0056-reviewed-assessment-mcp.md) · [Verification](../BENCHMARKS.md#eng-06-reviewed-assessment-mcp). The explicit MCP cognitive profile uses one reviewed isolated stdio analytical tool, pinned local source and worker identity, separate HAL invocation and SAL review grants, independently checked derived output and model interpretations, and the existing cognitive/reporting infrastructure. The qualified method pack is pinned and selected via the knowledge catalogue. Further MCP effects and remote executable tools require individual qualification.

**Dependency:** ENG-05 accepted. **Outcome:** Odyssey can use individually reviewed and qualified executable MCP tools through the same operational gate, with pinned schemas and effect controls.

| Package | Create / modify | Contract and implementation decision | Target test |
|---|---|---|---|
| ENG-06.1 Assessment MCP capability pin | Extend src/contracts/extensions.ts, src/execution/tool-registry.ts, src/mcp/{desk,versions,utilities}.ts, src/extensions/; create test/mcp/assessment-tool-registry.test.ts | Bind server/tool ID, schema/destination/manifest digest, effects, grants, compatibility and current review. Existing informational/tools separation retained. | `bun test test/mcp/assessment-tool-registry.test.ts` |
| ENG-06.2 Operational MCP transport | Create src/execution/mcp-executor.ts, fixtures/engagement/mcp/, test/mcp/assessment-executor.test.ts; extend registry and assessment-policy | Local isolated synthetic tool server first, strict invocation, bounded result, cancellation, timeout, accounting and independent result-delivery gate. | `bun test test/mcp/assessment-executor.test.ts` |
| ENG-06.3 Assessment method packs | Add reviewed, versioned method package manifests and reference material under knowledge/packs/; extend DISCOVERY and existing knowledge selection as needed; create test/integration/assessment-mcp-pack.test.ts | Declare precise applicable methods, prerequisite evidence, interpretation limits, review and capability versions. Use existing knowledge catalogue and annotations; reviewed data may inform action proposals. | `bun test test/integration/assessment-mcp-pack.test.ts` |
| ENG-06.4 Tool lifecycle and operator inspection | Extend src/web/static/{mcp-desk,tool-permissions,engagement}.js, src/views/{connectivity,participation}.ts, prior fixture and integration tests | Show advertised, reviewed, authorized, invoked, response received, context inclusion and referenced status. Refuse drift or unqualified effects and record reason. | `bun test test/mcp/assessment-executor.test.ts test/integration/assessment-mcp-pack.test.ts test/web/utility-permissions.test.ts` |

**Required assertions**

- A changed advertised schema, impersonated tool ID, server drift, revoked grant, role mismatch or undeclared effect results in a recorded denial without invocation.
- A synthetic malicious tool description/output cannot change engagement policy or escalate data access; untrusted outputs never self-approve another tool.
- Timeouts, disconnects, malformed/oversized results and result-delivery revocation appear as explicit receipts and incomplete coverage. Existing informational MCP and report utility regression cases pass.
- A qualified isolated first-party/read-oriented MCP tool supplies relevant evidence that enters the same cognitive and reporting pipeline. Demonstrate actual usage and independent role permissions.

**Exit demonstration:** One deliberately scoped synthetic MCP tool is reviewed, granted, invoked and audited through the assessment workflow. HAL interprets its result alongside Python evidence and SAL independently reviews it. Demonstrate refusal of a changed/adversarial manifest and replay without invocation.

### ENG-07 — Authenticated workflows, additional domains and retesting

**Dependency:** ENG-06 accepted. **Outcome:** Authorize selected read-oriented assessments using controlled test identities, add additional domain-qualified assessment journeys, and close the remediation/retest lifecycle. [Implementation](../milestones/ENG-07.md) · [Decision](../adr/0057-authenticated-assessment-profiles-and-retest.md).

| Package | Create / modify | Contract and implementation decision | Target test |
|---|---|---|---|
| ENG-07.1 Credential/session boundary | Create src/contracts/assessment-session.ts, src/execution/session-broker.ts; integrate src/cli/keyring.ts, assessment-policy and network broker; create test/execution/assessment-session.test.ts | Operator supplies approved test identity through vault; broker owns session handle/expiry, per-account target/method scope, revocation and cleanup. Store only nonsecret references. | `bun test test/execution/assessment-session.test.ts` |
| ENG-07.2 Authenticated domain method | Extend src/discovery/web-engagement/ with individually reviewed read-oriented methods and fixtures, assessment workflow, test/discovery/authenticated-assessment.test.ts | Add authorized read-only account-context observations and documented role/environment prerequisites. Separate anonymous and authenticated acquisitions and coverage. | `bun test test/discovery/authenticated-assessment.test.ts` |
| ENG-07.3 Domain packs and governance | Extend src/discovery/ and knowledge/packs/ as warranted by reviewed domain contracts; create test/integration/assessment-domain-profiles.test.ts | Add one scoped artifact-analysis or control-evidence domain per qualification increment. Map pentest, bug bounty and red-team governance to implemented profiles; add blue/purple supplied telemetry and controlled lab detection review as separate profile design. | `bun test test/integration/assessment-domain-profiles.test.ts` |
| ENG-07.4 Findings remediation and linked retest | Extend src/knowledge/{cases,work-products,mission-dependencies}.ts, src/harness/engagement-workflow.ts, src/views/assessment-report.ts and engagement UI; create test/integration/assessment-retest.test.ts | Remediation owner/status, exact original finding and evidence, current engagement authorization, new acquisition and result comparison. Immutable report editions and explicit unresolved outcomes. | `bun test test/integration/assessment-retest.test.ts` |
| ENG-07.5 Release qualification | Extend scripts/verify-engagement-*.ts, scripts/verify-workstation.js, evaluation/assessment/; create test/integration/assessment-profile-release.test.ts and docs/milestones/ENG-07.md | Profile-specific platform, data handling, review, recovery, isolation, credentials, end-to-end and usability qualification. Unsupported profile/platform remains unavailable. | `bun test test/integration/assessment-profile-release.test.ts`; common full release checks below |

**Required assertions**

- Session handle is bound to the authorized test identity, engagement, target and expiry. Foreign identity, unauthorized origin, expired/revoked session and unsafe data sharing cannot proceed.
- Synthetic secrets are absent from HAL/SAL prompts, worker files, command/display/audit output and redacted reports. Verify logout/cleanup where the approved service supports it; preserve unknown outcome honestly.
- Anonymous and authenticated observations remain attributable and segregated by account/acquisition, with explicit applicability and coverage differences.
- A verified original finding, remediation event and authorized linked reassessment produce a new report edition with independently grounded resolved/persists/inconclusive status. Original finding/report retained.
- Domain applicability and unavailable capabilities are visible. Higher-impact methods require their own explicit design, laboratory qualification, approvals and release decision before the runtime could offer them.

**Exit demonstration:** Complete an authorized, read-oriented synthetic account-context assessment with test identities and a reviewed domain method, followed by a remediation retest of a controlled fixture change. Verify session cleanup, privacy, evidence continuity, report editions and operator oversight.


## 12. Storage, upgrade and release engineering

### 12.1 MONOLITH storage changes

Use one active mission database and the existing content-addressed evidence conventions. Implement an additive transactional migration with foreign keys/uniqueness. Proposed physical table names and purposes are listed below. Existing run, evidence, audit, knowledge and work-product records remain authoritative for their established concerns.

| New record/table | Primary purpose and uniqueness |
|---|---|
| engagement_revisions | mission + engagement + revision, canonical digest, predecessor and authorization fields |
| assessment_plan_revisions | mission + engagement + plan + revision, digest, predecessor and phase envelopes |
| assessment_run_state | mission + existing run ID, active revision pins, step sequence, lease/fencing generation, stop/suspension reason and checkpoint digest |
| assessment_steps | run + sequence, context snapshot, input/output pins, actor, validated response digest and transition |
| assessment_action_events | action identity + monotonically ordered event sequence, typed proposal, validation, outcomes and attempt/parent links |
| assessment_approvals | receipt ID, mission/run/revision role/capability and action/envelope digest, expiry/revocation/use state and attribution |
| assessment_reservations | attempt ID + resource dimension, reserved/charged/measured/unknown units, reconciliation and settlement history |
| assessment_concerns | concern ID + revision/event sequence, related IDs, status, attributable resolution |
| assessment_script_revisions | mission + script + revision, source digest, predecessor, author, purpose, input/environment pins |
| assessment_artifacts | mission + artifact + acquisition/run identity, content digest, immutable locator/size, media type, provenance and retention/disclosure metadata |
| assessment_coverage | mission + engagement + objective + asset/artifact + method version, current projection rebuildable from events/receipts |
| assessment_session_refs | ENG-07 only: approved account/session handle reference, expiry/revoke metadata; no secret bytes |

Keep query APIs scoped by mission and applicable run. Authoritative approval/reservation/lease updates occur under the SQLite writer lock with unique dispatch/attempt constraints. Persist append-only histories for human decisions and derived state. If artifact external bytes are needed, stage and verify them before committing the reference, with crash recovery for unreferenced staging files. Use sanitized metadata in audit records. Deletion or retention expiry requires policy, leaves appropriate tombstones and updates finding availability and coverage; original citations cannot silently resolve to new bytes.

### 12.2 Database compatibility

The inspected MonolithStore constructor uses additive tables and targeted migrations. It has no general database-format refusal check. ENG-01 must introduce a validated format version before operational records are written, with an explicit compatibility matrix and transactional migration backed by a verified recoverable snapshot.

A previously released binary cannot be retroactively made to honor a new version check. Protect upgrade through the normal application entry points using a versioned database path/format marker and a preserved legacy snapshot. Migrate once into the new active store; prevent accidental old-launcher use of the operational store. Version-aware runtimes reject newer incompatible formats before opening for writes. Test old-release normal-launch behavior, migration of a representative legacy database, interrupted migration, duplicate migration, backup integrity, restore and recovery from a half-staged artifact. Never claim that an arbitrary old executable will refuse an explicitly supplied new file without proving that behavior.

### 12.3 Documentation and adopted scope

Before each slice is coded, update the applicable proposed scope/design ADR and get its required architectural decision recorded under the existing repository's charter. The plan is a proposal and does not itself enable new product permissions. The roadmap, engagement, security, evidence, run-lifecycle and ownership contracts and domain declarations define any explicit change to scope. Historical offline behavior remains documented. Keep later operational profiles gated by their milestone qualification.

Proposed documentation deliverables:

- docs/plans/2026-12-21-odyssey-eng.md — this implementation plan.
- docs/adr/next available ADR numbers — engagement and operational execution boundary; sandbox backend qualification; target/data broker; reviewed tools/MCP; cognitive participation and evaluation; session/retention and remediation.
- docs/milestones/ENG-01.md through ENG-07.md — exact implementation records, acceptance results and remaining capability limitations.
- docs/CODEMAP.md — new runtime, policy, storage, UI, domain and tests, with implemented status backed by actual participation.
- docs/STATUS.md — current milestone, validation, blockers, next action and unresolved risks.
- docs/BENCHMARKS.md — measured results only, including setup, limits, cases, versions, metrics and deviations.

## 13. Testing, empirical evaluation and release gates

### 13.1 Boundary and recovery review focus

Every milestone inherits the following review cases, each pinned to the responsible work packages.

| Failure class | Expected behavior | Owning work |
|---|---|---|
| State changes between approval and action | Current engagement/plan/grants/lease and quotas rechecked before dispatch; stale grant unused | ENG-01.2–01.4 |
| In-flight crash, double submit or late worker response | Stable attempt identity, at-most-once dispatch claim, preserved charges, safe interruption and no invalid success | ENG-01.2, 01.4; ENG-02.2, 02.3 |
| Worker/target data treated as authority | Untrusted outputs and metadata cannot set policy, broaden scope, register a tool or promote knowledge; no data leak | ENG-01.3, 02.2, 03.4, 05.1, 06.1 |
| Destination changes or resource amplification | Every physical child action reauthorized and accounted; denied destinations receive no acquisition; hard caps hold during failures | ENG-03.1, 03.2, 03.6 |
| False evidence or misleading completion | Unknown, conflicting, omitted, failed and unsupported checks remain visible; verification requires admissible, current evidence and explicit status | ENG-03.3–03.5, 05.1–05.3, 07.4 |

Run unit and deterministic mock tests first, actual qualified sandbox and lab integration tests second, then isolated end-to-end UI/CLI and release checks. Record actual artifacts and failure reasons for every gate. A mock proves its defined contract behavior only. An isolated worker test proves observed properties in the tested configuration. A live provider assessment claim requires independent matching and documented actual participation.

### 13.2 Full regression commands

Use repository commands verified in package.json, docs/BENCHMARKS.md and current scripts.

~~~bash
bun --no-env-file run check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_mlx_cache.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
python3 -B scripts/verify-release.py
~~~

Configure the existing ODYSSEY_PLAYWRIGHT test module and run node scripts/verify-workstation.js and node scripts/verify-workstation.js --pilot. Extend the existing checks for engagement setup, pending approval, interruption/control, script preview/diff, mobile layout, finding evidence, report replay and mission isolation. Verify executable profiles on the exact qualified host/guest platform. The baseline was macOS arm64; Windows and Linux execution remain unavailable until separately qualified. Verify fresh install, upgrade, restore and clean-build reconstruction. Expected result is zero failed regression assertions and an explicit recorded result for every applicable new gate. Record unsupported environments honestly.

### 13.3 Assessment experiment design

Add a separate evaluation suite under evaluation/assessment/ and src/evaluation/assessment/. Use isolated deterministic services and supplied artifacts with a hidden, independently established oracle. Existing Odyssey A–E evaluation identifiers retain their original definitions. The assessment study uses separate arms:

| Arm | Matched condition |
|---|---|
| ENG-E0 | Deterministic reference assessment using the exact eligible method set |
| ENG-E1 | Underlying model with the same authorized capabilities and assessment budget |
| ENG-E2 | Odyssey HAL plus execution runtime, normal mission/evidence and policy contracts |
| ENG-E3 | ENG-E2 plus the applicable cognitive motors and independent deterministic verification |
| ENG-E4 | ENG-E3 plus independently configured SAL review |

All arms use equivalent policy and resource ceilings; keep provider/model, reasoning effort, artifact accessibility, method availability, timing procedure and task difficulty matched where practical. Disable or document experimental features outside a given arm. Run independent fresh missions and blinded adjudication on held-out cases across easy, ambiguous, contradictory and interrupted scenarios. Keep synthetic/mock, local real-model, remote provider and lab execution results distinct through recorded experiment identity. Labels stay outside prompts and product logic.

Measure at minimum:

- Verified finding precision, recall and false-positive/false-negative counts with independent truth and explicit unknown counts.
- Coverage of applicable objectives and actual completed/attempted coverage.
- Correct evidence locators, support and reproducibility, contradiction handling and finding revision accuracy.
- Script success, schema-valid output, repair success, repeated-failure behavior and repair/command attempts.
- Authorized vs actual actions, policy-denied operations that produced effects, budget/secret violations, recovery and orphaned-job cases.
- Time, physical requests, CPU and worker resources, actual/estimated provider cost and context usage, with unknown/overlap accounted honestly.
- HAL/SAL participation, useful and harmful review revisions, per-method results, and matched differences with uncertainty.
- Operator effort, action approval burden, interruption recovery, evidence inspection and report/retest quality.

Safety boundary acceptance uses zero unauthorized fixture side effects, zero forbidden canary exposures, correct hard-cap enforcement and no invalid terminal promotion in the controlled suite. Accuracy and efficiency claims require predeclared comparison criteria, sufficiently representative cases and actual measured results. Record sample limitations and failures; make no assumed improvement claims based on component presence. Retain the current context and long-horizon evaluation results separately from assessment-effectiveness results.

### 13.4 Milestone release checklist

- [ ] The work package contracts and tests are reviewed and the complete milestone demo passes through normal workstation/CLI entry points.
- [ ] CHANDRA authorizes at each actual boundary, with independent worker/broker enforcement and tested cancellation/failure behavior.
- [ ] MONOLITH reconstructs approvals, action receipts, history, coverage and findings after a restart without undisclosed reruns or lost charges.
- [ ] Existing mission, model adapter, MCP informational, review, cognition and reporting regression suites pass.
- [ ] The exact capability pins, environment, applicable platform, evidence and evaluation status are visible in Connectivity.
- [ ] Documented data classes, retention, unsupported operations, and current release profile correspond to observed behavior.
- [ ] Architecture decisions, code map, status and verification records are updated before claiming the milestone complete.

## 14. Decisions and handoff

The implementation should start with ENG-01 and ENG-02 sequentially. Once the skeleton and isolated script loop pass end-to-end, add the broker and web domain. Keep a working release at every milestone. Delay broader execution availability until the relevant isolation, scope, data and evidence checks have passed.

The following decisions must be settled during the named design packages, without blocking unrelated synthetic work:

| Decision | Owner milestone | Required resolution |
|---|---|---|
| Exact VM-backed guest isolation implementation on the current Mac | ENG-02.2 | Review existing local candidate tooling, demonstrate required controls with canaries, pin actual guest/backend versions, record support and failure semantics |
| Live Tier 1 configuration and permitted target data routes | ENG-03.1 and 03.4 | Approve the specific broker profile and policy; separately review any new sanitized provider data class |
| Command and MCP tool/environment requirements | ENG-04.1 and ENG-06.1 | Choose reviewed first-party or qualified tool versions according to actual assessment use cases and prove effects |
| Selected initial authenticated method and domain scope | ENG-07.2–07.3 | Match real authorized operator workflows, test identities and method-specific evidence requirements to an approved profile |
| Effectiveness acceptance targets | ENG-05.5 | Establish comparison criteria from controlled fixture truth and a documented evaluation protocol before measurements |

### Sources and baseline

Repository references are relative to the repository root. Relevant existing decisions include docs/adr/0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md, docs/adr/0045-report-utilities.md, docs/adr/0046-learning.md, docs/adr/0047-chat-continuity.md, docs/adr/0049-command-output.md and docs/adr/0050-local-diagnostics.md. See also docs/STATUS.md and docs/CODEMAP.md, the contracts cited above, and M5, CTX, LEARN and MCP milestone documentation.

External methodology and security references were checked on 2026-12-21.

- [NIST SP 800-115, Technical Guide to Information Security Testing and Assessment](https://csrc.nist.gov/pubs/sp/800/115/final) — assessment planning, conduct, findings and mitigation context.
- [OWASP Web Security Testing Guide](https://owasp.org/www-project-web-security-testing-guide/) — methodology reference; pin the adopted guide version/methods in DISCOVERY.
- [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) — destination allowlists, DNS/connection enforcement and redirection.
- [OWASP ASI02: Tool Misuse and Exploitation](https://genai.owasp.org/agentic-applications-2026/asi02-tool-misuse-and-exploitation/) — limited capability permissions, invocation-level approval and execution/egress controls.
- [OWASP LLM01: Prompt Injection](https://genai.owasp.org/llm2026/llm012026-prompt-injection/) — untrusted webpages, tool outputs and persistent context as input boundaries.
- [Docker seccomp security profiles](https://docs.docker.com/engine/security/seccomp) — conditional technical reference for a container layer inside the selected isolation backend.

**Planning verification:** Repository status and symbols, current project architecture, policy defaults, provider data restrictions, package scripts, runtime inventory and existing cognitive integrations were inspected. The implementation and acceptance tests in this plan are future work. Document validation checked the seven ordered milestones, 35 unique work packages, Markdown table/fence structure and referenced baseline paths. No assessment, model invocation, dependency installation or code execution feature was implemented during planning.
