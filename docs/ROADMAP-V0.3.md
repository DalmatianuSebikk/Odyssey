# Historical product plan · December 2026

**Historical planning reference · 18–22 December 2026.** The public v0.1.0 MVP includes many of the capabilities originally assigned to later releases here. The [milestone status index](milestones/README.md) records current delivery, including LEARN-01–12. The [current post-MVP release order](ROADMAP.md#after-v01) supersedes the version labels, timescales and sequencing below. Original acceptance criteria and experimental protocols remain available for follow-up qualification.

[Authorized assessment execution roadmap (ENG-01–07)](plans/2026-12-21-odyssey-eng.md) extends the professional engagement work through an explicitly qualified operational track. See [ENG-01](milestones/ENG-01.md) and [ENG-02](milestones/ENG-02.md) for the initial implementation records. Subsequent ENG-03–15 work is included in v0.1.0; see the [milestone index](milestones/README.md).

**[LEARN-01 through LEARN-12](milestones/LEARN.md) · implemented in v0.1.0.** They add mission forecast scores, correction and usage measurements, statistical worksheets and operator review of held-out calibration. [ADR 0046](adr/0046-learning.md) preserves the boundary between retrospective measurement and live decisions. Independent evaluation is still open.

[Scoped tool permissions and workstation sequencing](milestones/MCP-09-15.md) add two embedded report calculations to the current local workflow. WORK-01 through WORK-03 prioritize project continuity, resume briefings and consolidated activity. The earlier evaluation and deployment commitments below remain in force.

**Local workstation priorities 01–08 implemented. Priority 09 is ready for independent review.** [ADR 0040](adr/0040-finding-work-products.md) and [ADR 0041](adr/0041-local-review-controls.md) record the scope and limitations. The [workstation priority table](reviews/workstation-priorities.md) connects existing findings, scoped conversation, saved drafts and visible corrections. It preserves the milestones and release conditions below. [New local measurements](BENCHMARKS.md#correction-transition-challenge) include a complete first round and a stopped repeat.


Planning revision of 18 December 2026. [Historical milestone plans](ROADMAP-HISTORY.md) retain the original commitments and deferrals. The following delivery sequence records the original proposal. [Status](STATUS.md), [code map](CODEMAP.md) and [verification records](BENCHMARKS.md) describe what actually runs. Dates, priorities, targets and release groupings below are proposals. No release, live evaluation or deployment is authorized by this plan.

[M3.4 and M3.5](milestones/M3.4-M3.5.md) passed their offline implementation checks. The original estimates and acceptance criteria remain below. [M3.6](milestones/M3.6.md) now runs six offline arms and replays their scores. [M3.7](milestones/M3.7.md) connects persisted mission review and local report export. [M4](milestones/M4.md) adds signed defensive packages and redacted aggregate exports, verified offline. Empirical performance and cost remain open.

[M5](milestones/M5.md) now connects all ten records tracks to the workstation and mission review. [Offline checks](BENCHMARKS.md#offline-m5) cover corrections and archive reproduction. Human acceptance and M6 identity controls remain pending.

## Context management before further cognition experiments

[CTX-01 through CTX-06](milestones/CTX.md) connect prompt accounting, task scope, relevant history, durable checkpoints, integrity checks and observation expiry to live chat and the workstation. [ADR 0035](adr/0035-working-context.md) records the limits. [Offline checks](BENCHMARKS.md#context-window-verification) passed.

[CTX-07 through CTX-09](adr/0036-context-reuse.md) implement scoped document indexing, opt-in prefix hints and incremental reconstruction. [Qwen4 results](BENCHMARKS.md#context-reuse-with-local-qwen4) support retaining local-only reuse as the default. The [aligned MLX rerun](BENCHMARKS.md#corrections-and-aligned-mlx-prefill) checks execution drift on the local model. Validate other providers and delayed reasoning independently before expanding deployment.

[Checked state](adr/0038-checked-state.md) and a [new offline long-horizon study](BENCHMARKS.md#long-horizon-reasoning-state) now exercise correction handling, explicit arithmetic, unverified prior answers and database reopens. Follow the [core review](reviews/core-state.md) for prioritized changes. Local checks now cover concurrent task isolation and detailed inspection. Keep shared cache qualification and independent external CTX-12 evaluation open. Preserve the existing evidence, quality, provider and operator acceptance gates.

## Product goal and competitive test

Build a model-interchangeable, local-first security workstation that can explain what changed across sessions, show the evidence for each decision and hand a defensible record to another person. Keep the fast keyboard workflow familiar to OpenCode users and preserve the independent runtime. A team comparing Odyssey with ARTEX, another security harness or its current manual workflow should be able to repeat the same supplied case and measure value.

Use a blinded review of completed, sanitized cases. Give each tool the same documents, time allowance, policy and deliverable. Match the model, reasoning level and budget where controllable. Label locked configurations separately. Preserve failures, unknowns, reviewer corrections, actual costs and setup time. Compare single-session work, a reopened case after a correction, and transfer to a second reviewer. Record coverage, deployment requirements, export fidelity, support burden and switching effort. Publish the comparison protocol and measured limitations before claiming an advantage. Capability counts and benchmark scores alone cannot establish operator value.

## Continuity with the existing plan

| Existing investment | Preserve and extend |
| --- | --- |
| M0, M1, M2 and M2.5 | Synthetic fixtures, authorization, provider and mock boundaries, domain declarations, conversational and investigation views, CLI, local storage, recovery, Git history and reproducible setup. |
| M3.1A through M3.1F | Four evidence states, identity and persistence, deterministic primitives and heuristic contracts, Cognition read models, domain producers, dependency summaries, knowledge maturity and failure classifications. Finish remaining declared producers under their domain contracts. |
| M3.2A, M3.2B and M3.2B-2 | Experimental probability lab, immutable hypotheses and assessment chains, prediction targets, temporal eligibility, correction histories, reviewed packs, extension registry and resources-only MCP. Preserve existing exclusions. |
| M3.2B-3 through M3.2B-20 and subsequent offline reviews | Independent authorized contexts, context profiles, retrieval provenance, bounded calculations, review and sync controls, evaluation A–E, reference isolation, replay and matched request accounting. Retain the original case records, model pins and historical limitations. Keep experiment code separate from product runtime. |
| Original future commitments | Keep [architecture v0.2](ARCHITECTURE.md), the [mission lifecycle](missions/CONTRACT.md), [ownership contracts](contracts/OWNERSHIP.md) and each domain specification. Unscheduled work remains tracked below. |

### Component responsibilities

HAL proposes and explains. SAL independently evaluates relevant evidence. AE-35 selects authorized context, budgets and records omissions. DISCOVERY defines domain meaning, required evidence and admissible interpretations. CHANDRA authorizes actions, validates transitions and enforces limits. MONOLITH preserves identities, revisions, acquisition provenance, history and audit. Use the same applicable authorized resources for HAL and SAL under independent contexts. Prioritize essential evidence and contradictions over economy. Agreement never establishes a fact or grants permission.

## Original delivery sequence

These were the original planning priorities and engineering estimates. Current delivery and residual acceptance are tracked in the [milestone index](milestones/README.md). P0 was intended to block the relevant release, P1 to follow a working foundation, and P2 to require evidence of user value first. Ranges estimated focused engineering weeks per workstream and could overlap. They exclude external review and deployment qualification. [M3.2B-21 to 23](milestones/M3.2B-21-23.md) records completed offline acceptance and residual measurement limits.

| Milestone | Priority and estimate | Outcome and exit test |
| --- | --- | --- |
| M3.2B-21 · consolidation (implemented) | P0 · 1–2 weeks | Inventory the exact working source, Git revision and changes. Track designed, implemented, registered where relevant, connected, observed, empirically validated and production-qualified separately. Attach evidence, repeatable builds, migration checks and test history. Reconstruct the baseline on a clean machine. |
| M3.2B-22 · mission continuity (implemented) | P0 · 2–3 weeks | Derive the objective, observations, assessments, gaps, decisions, limitations, checkpoints and corrections from one mission. Reopen two conversations after restart and retain authorized knowledge without copying transcripts. Demonstrate isolation, explicit context selection and safe failure on stale state. |
| M3.2B-23 · evidence and decisions (implemented) | P0 · 2–4 weeks | Retain claim basis, exact references, dependencies, freshness, independence limits, competing explanations and four evidence states. Surface affected conclusions after an update. Preserve original proposal, reason for change, attribution, approval and later outcome. Measure net helpful and harmful corrections. |
| M3.4 · context utility (implemented) | P0 · 3–5 weeks | Separate current turn, mission memory, evidence and reviewed long-term knowledge. Deduplicate by provenance, preserve contrary evidence, link summaries to originals and state exclusions. Keep economy, balanced, research, deep review and custom budgets. Show exact, estimated and unavailable usage separately. Require matched quality before adopting a cheaper route. |
| M3.5 · independent review (implemented) | P0 · 3–4 weeks | Retain pre-HAL independent SAL review. Test selective post-draft criticism for unresolved evidence and material disagreements. Keep the original answer, objections, supporting evidence, disposition and final wording. Evaluate report quality and regression rate. Avoid mandatory debate or Max reasoning. |
| M3.6 · scientific evaluation (implementation delivered; independent evaluation open) | Continuous from day one | Run the four suites below. Preserve original thresholds and A–E identifiers. Use independent adjudication, held-out cases, case-level paired uncertainty and reproducible failure reports. |
| M3.7 · workstation (implemented) | P0 · 4–6 weeks | Integrate mission chat, evidence, intelligence, timeline, reports, context pane and resource bar. Preserve existing views. Populate SAL Review and Learning only from real producers. A reviewer can inspect omissions, corrections and costs before export. |
| M3.2C · calibration (partially delivered by LEARN) | P1 · 2–3 weeks | Use eligible prospective outcomes. Report Brier scores, reliability plots, uncertainty intervals, sample sizes and missingness by cohort and model. Keep retrospective results separate. Refuse calibration claims when evidence is inadequate. |
| M3.2D · learning ledger (partially delivered by M3.2B and LEARN) | P1 · 2–4 weeks | Evaluate immutable predictions and later outcomes in a separate process with pinned versions and holdouts. Require human review before promotion. Prevent cross-client reuse, training-set leakage and automatic tuning. |
| M3.3 · formal consistency (foundations delivered; full engine deferred) | P1 · 3–5 weeks | Add graph dependencies, formal properties and lifecycle automata. Detect cycles, invalid references, superseded assumptions and unsupported confidence. Preserve unknowns. Keep Bayesian network work contingent on defensible dependencies and calibration. |

Implemented local chat commands are `/mission`, `/resume`, `/context`, `/evidence`, `/summary`, `/review`, `/history`, `/compare`, `/report`, `/budget`, `/model` and `/privacy`. `/mission` is available with explicit handoff and decision controls. Use `/packages` for signed package review, `/commands` for the panel picker and `/intelligence` for the mission ledger. Development commands remain separate.

### Professional workflows and interoperability

**M4 · original P1 estimate of 4–8 weeks · current defensive scope implemented.** Retain reviewed, versioned data packages. Add signatures, compatibility and dependency checks, review history, pinning, revocation and rollback. Validate approved defensive imports in JSON, CSV, SARIF and STIX. Preserve original locators, document mapping losses and export redacted Markdown and PDF. Test malformed data, tenancy boundaries and revoked packages. Executable plugins, tool-calling MCP and live laboratory work remain deferred under the original threat model and approval requirements.

**M5 · original estimate of 6–10 weeks · all ten local records tracks implemented.** Treat assessment and red-team governance as first-class professional deliverables alongside defensive investigations. Give them their own acceptance cases in the first preview. These tracks cover records, oversight and handoff. No new active testing or external execution capability is introduced.

| Track | Priority | First operator deliverable |
| --- | --- | --- |
| M5.1 · Assessment engagements | P0 | Scope and authorization record, evidence custody, reviewer sign-off, report revisions and remediation handover. |
| M5.2 · Red-team governance | P0 | Exercise approvals, boundaries, oversight decisions, incident escalation record and debrief for completed exercises. |
| M5.3 · Bug bounty coordination | P1 | Confidential disclosure history, duplicate records, redacted submission archive and owner response timeline. |
| M5.4 · Blue team | P0 | Incident timeline, evidence register, false-positive dispositions and shift handoff. |
| M5.5 · Purple team | P1 | Recorded detection outcomes, coverage gaps, accountable owners and follow-up history. |
| M5.6 · Cloud and identity | P1 | Supplied policy records, control attestations, exceptions and compliance evidence. |
| M5.7 · Threat intelligence | P1 | Source confidence, independent corroboration, revision history and STIX interchange. |
| M5.8 · Software assurance | P1 | Existing reports, dependency inventory, remediation tracking and regression evidence. |
| M5.9 · Phishing | P2 | Offline artifact provenance, disposition and incident linkage. |
| M5.10 · Binary research | P2 | Isolated research documentation, custody and approved reporting. |

Each track inherits the same lifecycle and export review. Require scope, evidence references, uncertainty, limitations, reviewer decisions, redaction and a receiving owner. Reopen a closed case after a correction and verify the original report remains reproducible.

**M5.11–M5.19 · Source participation and evaluation.** The [implementation record](milestones/M5-interoperability.md) covers component participation, scoped knowledge in chat, relevance, provenance, failure controls, contribution comparisons, context overhead, workstation inspection and the matched local model diagnostic. The [local results](BENCHMARKS.md#offline-source-diagnostic) leave accuracy and irrelevant-source exclusion targets open. Keep the Decision Map gate and independent evaluation requirements in force.

[Stage 1 implementation](milestones/M5-stage1.md) covers local case checks, mission holds and review modes. [Verification](BENCHMARKS.md#stage-1-qwen4-recheck) separates benchmark performance from workstation testing. External qualification and the remaining milestones are open.

**[M5.20–M5.34 · Connected investigations and evidence selection](milestones/M5-connected-investigations.md) · Proposed 18 December 2026.** Start with a missing fact in a defensive case. Connect the decision to request, skip or defer a read to mission review, the workstation, retained evidence and the report. Compare incident recall, harmful changes and net utility against basic tools and the last qualified build. The [Qwen4 recheck](BENCHMARKS.md#inline-decision-recheck) makes selective acquisition the first priority.

Plan approved public research in laboratory, individual and collaborative modes. Keep frozen replay available separately. Qualify real defensive MCP and plugin operations, applicable skills, specialist review and coordinated handoffs with end-to-end evidence. Require authorization at the point of use, verified outcomes, case isolation, shared costs and auditable replay. Record usage and benefit separately for every capability. Preserve current execution deferrals until a separately reviewed change. The new `connected-v1` comparison leaves the existing evaluation protocols intact.

**M6 · original P1 estimate of 4–8 weeks · signed offline team foundation delivered.** Role separation, review queues, annotations with immutable edits, disagreement resolution, handovers and report templates. Require tenant isolation tests before any client portal or shared service.

**M7 · original P1 estimate of 4–8 weeks · public source and local distribution foundations delivered.** Signed builds, SBOM, backups and restoration drills, encryption, identity and access management, retention, audit export, independent review and coordinated disclosure. Qualify offline, local and self-hosted modes separately. Apply deployment safeguards before customer use regardless of release number.

**M8 · P2 · continuous.** Test community, professional, team and enterprise offerings with consultancies and defensive teams. Keep core protections in every edition. Evaluate activation, time saved, retention, willingness to continue and support effort before pricing or marketplace expansion.

### Future milestone · Decision Map

**Deferred until Odyssey demonstrates a cognition gain.** Require a reproducible, independently adjudicated improvement over the same model with the same evidence on held-out cases. Record the result in [Benchmarks](BENCHMARKS.md#decision-map-evaluation) before scheduling engineering. Mock replay, faster navigation and the prototype cannot satisfy this requirement.

Start with read-only replay in Investigation. Let reviewers zoom from a mission to a decision, inspect the evidence and objections available at that point, and trace the effects of a correction. Measure review quality and time before considering clearly labelled hypothetical branches. Keep the original run intact.

[Milestone and evaluation plan](milestones/Decision-Map.md) · [Offline prototype](prototypes/decision-map.html)

## Measurement and release decisions

1. **Cognition** measures paired accuracy, supported citations, unresolved questions, calibration where eligible, correct-to-wrong and wrong-to-correct changes.
2. **Continuity** measures restart, switching, corrections, stale conclusions, repeated work, history reconstruction and handover.
3. **Productivity** measures time to first useful output, reviewer effort, reporting time, latency, cost and model usage per accepted case.
4. **Reliability and governance** measures permission denials, disclosure boundaries, interrupted work, missing data, corrupted inputs, reproducibility and audit completeness.

Use a new experiment namespace, `mission-v1/A` through `mission-v1/F`. A is the standalone model, B supplies identical evidence, C adds HAL and mission memory, D adds evidence-aware context selection, E adds selective SAL, F exercises the full mission workflow. Compare A–B for evidence access and B–F for incremental harness value. Hold available evidence constant for B–F and isolate model changes. Keep the [existing A–E evaluation](contracts/EVALUATION.md) and historical matched reading protocol unchanged.

Predeclare scoring, exclusions, repetition rules, reasoning settings and budgets. Pair by task and model, cluster repeats by question, and report missing and truncated outputs alongside usable-only results. Separate billed usage, cache reads and writes, output and reasoning tokens without double counting. Keep question outcomes and future corrections out of model inputs. Publish denominators, uncertainty and regressions for every model. Use direct responses and the last qualified build as controls.

| Proposed stretch target | Measurement rule |
| --- | --- |
| +10–15 percentage points accuracy, 40% fewer unsupported claims, ≥95% valid citations | Held-out matched cases, blinded review of claim support and provenance. Report net corrections and useful abstentions separately. |
| 20% lower cost and 40% less repeated work | Compare equivalent completed work at matched quality. Account for all retries, context and review. |
| First useful result under five minutes, report preparation time down 50% | Timed operator tasks with fixed acceptance rubrics. Include setup and review time. |
| ≥70% of pilot partners willing to continue | Report invited and responding partner counts and reasons for declining. |
| Zero tolerated unauthorized actions, cross-client disclosures or silent omissions of required evidence | Any occurrence blocks release. Exercise restart and correction fixtures at every release. Passing tests alone cannot establish absence of failures. |

## Original 90-day release proposal

Six prototype increments, subject to the gates above. Days 1–15 baseline and reproducibility. Days 16–30 continuity across sessions. Days 31–45 evidence revisions and correction review. Days 46–60 utility routing and selective SAL trials. Days 61–75 workstation and transparent context. Days 76–90 professional preview with completed, sanitized cases. Full qualification may take longer.

The original proposal targeted v0.3 for cognitive foundations, v0.4 for independent review, v0.5 for workstation integration, v0.6 for professional workspaces, v0.7 for interoperability, v0.8 for collaboration, v0.9 for production qualification and v1.0 for professional release. This numbering is superseded by the [current release roadmap](ROADMAP.md#after-v01); v0.1.0 already includes the implemented foundations and workflows listed in the [milestone index](milestones/README.md). M4 foundations can precede M5 while broader interchange ships later. Each release needs reproducible evidence, migration and rollback checks, privacy review and operator acceptance.

Retain unscheduled evaluation result reuse, expanded server-side provider configuration, detailed SAL disagreements, HAL strategy memory and adaptive recovery, advanced AI security mechanisms and remaining domain specifications. Defer broader math, model proliferation, automatic promotion, default expensive reasoning, marketplace expansion and hosted infrastructure until measured needs justify them. Do not tune against the held-out comparison.
