# Evaluation

[M3.6](../milestones/M3.6.md) adds an offline `mission-v1/A` through `mission-v1/F` schedule, paired case-level reporting, blind judgments and sealed replay. The historical contracts below keep their original conditions and metrics.

**Status (2026-12-16):** M3.2B-3 implements a minimal reproducible evaluation foundation in `src/evaluation/` ([ADR 0018](../adr/0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md), [M3.2B-3](../milestones/M3.2B-3.md)). The general evaluator has been exercised with synthetic mocks. The separate [local readers](../milestones/M3.2B-9.md) have real-model results on HotpotQA. Research on public benchmarks is recorded in [BENCHMARKS](../BENCHMARKS.md).

## M3.2B-4 integration changes

See [verification](../milestones/M3.2B-4.md). Only explicitly selected knowledge and its approved dependency closure participate, even when reusing an output directory. Case IDs stay in scorer and report metadata. Mission IDs use ordinals. Separate `--hal-context-profile` and `--sal-context-profile` flags override the shared profile. Optional `--mcp mcp-server.odyssey-informational-fixture` supplies synthetic in-process resources to C, D and E. A remains evidence only and B requires a selected knowledge source. D validates declared batches against the same registry as the CLI and workstation before starting any mission. Use explicit parameter provenance for every experimental operation.

The optional report field `participation` counts requests with references, informational resources or matching computed D measurements, and requests to SAL. The runner counts B references during prompt assembly and inspects domain requests at capture. These counters do not track transport retries. Older reports retain configuration-only summaries. Inclusion does not establish use or correctness.

Condition B uses the same artifact technology hints as the harness. Count distinct cited source IDs per answer. Preserve SAL’s label and review reason, including skipped reviews. Retain observed usage when a call or case has incomplete reporting and mark the aggregate partial. Matched reading recognizes common explicit English counts and rejects ambiguous ranges. Check unfamiliar wording manually before a run. Archived selection equality compares nonempty submitted sets independently of scoring validity.

## Purpose and separation

The evaluation foundation compares analytical configurations on labeled offline datasets. It is separate from mission execution: every case, condition and repeat runs in its own evaluation mission inside a dedicated `evaluation.sqlite`, never in operator missions, and these results have no effect on operational scoring, training, calibration or promotion. Evaluation results are experimental comparison conditions, never rankings.

## Dataset contract (`odyssey-evaluation-dataset-v1`)

A dataset file names its identity (`datasetId`, semver `version`, `title`), `synthetic`, provenance and licensing, the pinned domain, revision, DCS version, question and mission family, an objective and task instruction, the label semantics (positive and negative label sets) and its cases. Each case has a `caseId`, a split (`development` or `held-out`), artifacts (path relative to the dataset root, artifact kind, media type; regular files inside the root, bounded in size) and fields that the parser separates into a private record with the expected label, optional expected categories, optional declared deterministic calculations and notes.

**Expected answers are reserved for scoring.** The [dataset parser](../../src/evaluation/dataset.ts) separates the public case from its expected label, split, calculations and notes. [runEvaluation](../../src/evaluation/runner.ts) checks the declared domain pin, implemented question, class semantics and expected-label membership before any model dispatch. It reads the split and D declarations before scoring. Duplicate conditions are rejected. Use repeats for repeated trials. Derived D measurements can reach the reader. A [runner test](../../test/evaluation/runner.test.ts) fixes the evaluation ID and swaps expected answers without changing captured requests. That test cannot exclude answer cues in source material or domain reasoning.

The [CLI](../../src/cli/evaluate.ts) adds randomness to an evaluation ID containing a prefix of the dataset digest. The digest covers the parsed JSON, including private fields, and excludes the bytes of separately referenced artifacts. Mission IDs include the evaluation ID and case ordinal. Captured request metadata can therefore change between CLI invocations even if evidence is unchanged. This does not demonstrate that a model sees the private answers.

## Conditions

| Id | Configuration |
|---|---|
| A | Underlying model, minimal instruction, evidence only |
| B | Underlying model plus selected knowledge using shared ranking and HAL allocations. Actual inclusion depends on eligibility and budget |
| C | Odyssey HAL with any selected knowledge. C also permits an empty selection |
| D | C path with any dataset-declared analytical results, without SAL |
| E | C path with SAL when available, without D batches. SAL runs before HAL and its interpretation is absent from the HAL request |

The report records the Odyssey version, adapter identity when available, dataset identity and content hash, context settings, selected knowledge metadata, conditions, repeats and split. The runner checks adapter identity for drift within a run. A provider alias may still conceal a changing model snapshot.

## Metrics and conventions

Per condition: answered, undetermined, rejected, failed and unparseable counts; completion rate; TP, FP, TN, FN; precision, recall, F1, specificity; label accuracy; cited and valid evidence ids; evidence attribution rate; determinate decisions and unsupported conclusions (a determinate decision with no valid citation); SAL review status counts and SAL–HAL label agreement; repeat stability; tokens and execution time.

- Undefined ratios generally return `null` in [computeConditionMetrics](../../src/evaluation/metrics.ts). Empty completion defaults to 0. Label accuracy divides by answered cases, including permitted inconclusive answers. The unsupported count covers only binary determinate outcomes on binary-applicable gold.
- Unanswered or undetermined applicable cases count as misses for recall and for specificity.
- Expected labels outside both classes are `not-applicable` for binary scoring.
- Refusals, provider failures and unparseable outputs are recorded as results, never dropped. Odyssey has no distinct provider-refusal code, so a refusal appears as a failed or unparseable result.
- Tokens come only from provider reports: `provider-reported`, `partially-reported` (sum over the results that reported) or `synthetic-mock`. Local estimates are never presented as measured tokens.
- Brier and logarithmic loss remain reserved for probabilistic prediction datasets with valid outcomes and are not part of this foundation.

## Reproducibility and honesty

Scoring is deterministic for fixed recorded results and labels. Identifiers, timing and model behavior can vary. Repeat stability considers cases with at least two answered labels and ignores unanswered repeats. Public benchmark data may be in a model's training data, so "unseen" cannot be claimed. Development cases must be separated from held-out cases before any result is treated as an estimate of general performance. Mock runs are labelled a mechanics check: the mock adapter derives drafts from the deterministic producer, so perfect scores under mock say nothing about any model.

## Commands and records

`odyssey evaluate run --dataset <file> [--conditions a,b,c,d,e] [--repeats 1..5] [--split development|held-out|all] [--select-knowledge <id>]… [--out <dir>] [provider flags] [--confirm-provider-calls]`; `odyssey evaluate show --report <file>`; `odyssey evaluate list`. Reports and the captured request records are written under `<out>/reports/`. The workstation's Cognition **Evaluation** tab lists stored reports and shows an honest unavailable state when none exist; `GET /api/evaluation` reads files only and computes nothing.

## Proposed cybersecurity comparison

[M3.2B-10](../milestones/M3.2B-10.md) is a source review only. [M3.2B-11](../milestones/M3.2B-11.md) implemented the paired HAL conditions below. Standalone and independent confirmation remain proposals.

- Pin the release manifest, task file hash, source group, license and author scorer revision. Freeze one ID schedule outside the model input. Keep gold, source hints that reveal answers and scorer fields out of model context and knowledge selection. Confirm the full public input fits every arm.
- Use the authors' grading function unchanged. Preserve the prediction field, scoreable output count, refused, malformed, missing, rejected and failed cases with specific reasons. Check coverage against the schedule. Never give failed attempts credit for empty reference sets. Report official results with their real denominators and separate all-scheduled diagnostics.
- Change one factor per pair. Compare HAL with and without relevant references. A separate direct comparison would be required to attribute gains to HAL itself. Keep the same model, task, output requirements and decoding. Keep SAL disabled. Record which sections actually arrived, duplicated content, omissions, time and usage. Distinguish required output validity from semantic correctness.
- Group related questions by report across development and confirmation. Explain the score's scope, uncertainty and any adaptation. Do not equate an identifier set with supporting evidence or benchmark-supplied reference IDs with a local pack.

### Local ATA contract

The runner requires the pinned raw bytes, the explicit local inference flag and both matching local model digests. It executes an offline pass before each live block. Only the public question field enters the evidence packet. Source, filename, reference answers and evaluator data remain outside the HAL context. The same catalogue projection must appear on either model for an enabled case. An empty array replaces the reference in the other condition. The local-only provider gate remains in force. CHANDRA's additional public draft path requires the ATA domain, one non-synthetic report, the ATA model adapter and explicit policy opt-in.

One attempt per ID and condition. An incomplete, empty, malformed or rejected response has a failure reason and no accepted prediction. The scoring bridge submits an empty string on that ID after asserting nonempty target sets. This keeps failures at zero with the unchanged author scorer. Transport failures stop the run and preserve a partial journal. Never publish an incomplete run as a full comparison. Report both all-scheduled and jointly valid results. A packet pointer establishes provenance only.

### Fresh ATA reports

[M3.2B-12](../milestones/M3.2B-12.md) adds an explicit `--fresh` mode. Extend the original deterministic schedule to 65 distinct sources. Use only positions 36–65 for the new model comparison. Treat these reports as spent for future confirmation. Neither prior timing nor prior pilot results are part of the fresh score.

Freeze the title directory, offline frequency index, model pins and prompt contract before inference. Shortlist generation takes only question text and verified reference content. Require the projected rows to be unique members of the approved directory, at most 24, with the same rows for both models. Definition text and evaluation labels stay out of the model payload. Compare empty, original and revised references using every order equally often. Keep the existing opt-in, validation, transport and scoring limits. Report ranking coverage separately from model output validity, exact matches and mean per-item F1. Compare revised against original on identical cases, including jointly valid and all-scheduled pairs. Preserve support for the earlier two-condition audit.

### ATA shortlist sizes

[M3.2B-13](../milestones/M3.2B-13.md) adds an explicit `--limits` mode for the pinned local 27B model alone. The mode reuses positions 36–65 of the original source schedule. Require the previous top-24 request digest and exact 5- and 10-entry prefixes of each 24-entry projection. Use the same evidence, decoding and grading contract. Each setting occurs ten times per pass. The three passes use the same report order with all six possible setting sequences equally represented. No warmup or retry. Include first-call loading in primary timings.

Report official macro precision, recall, F1 and exact set agreement for 30 attempts per size. Treat missing IDs as an incomplete run. Rejected, empty and cut-off submissions remain explicit zeros against nonempty keys. Compare elapsed times on the same reports. Use the contemporaneous 24-entry control for all primary comparisons. This is development data, with no new source groups consumed.

### ATA confirmation

[The 27B confirmation](../milestones/M3.2B-14.md) restricts `--confirm-ata` to positions 66–95 of the original deterministic source schedule. Verify the prior and confirmation ID digests separately. Require one prefix of length ten and the full 24 entries for every question. Run the same 30 questions twice, alternating first condition by report and reversing it for the second pass. Keep SAL, tools and retries off. The pinned index, model, scoring and prompt contract are unchanged. Replaying a spent split does not provide fresh confirmation.

Performance gives absolute values. Distribution aligns both attempts per report and preserves invalid attempts. Statistical confidence shows Top 10 minus Top 24 for each mean score in percentage points and Top 24 minus Top 10 for the median paired time saving in seconds. Use identical report resamples for both variants. Distinguish time saved on paired reports from the difference between marginal medians. No composite score or automatic promotion.

## CyberSOCEval text pilot

[Protocol](../milestones/M3.2B-15.md) · [Results](../BENCHMARKS.md#cybersoceval-report-reading)

The manifest pins a reviewed local reading subset and complete extracted text hashes. Reproduce the official user prompt with no keys, source links from the metadata, extra context or truncation. Verify corpus, prompts, schedule, scorer controls, model identity and requests before local inference. Require separate fresh paths and explicit opt-in for each live run. One report and one question enter HAL per attempt. No external judge, SAL, knowledge retrieval, tools, retry or fallback. A live run must complete the frozen schedule to count as a full pilot.

Score raw replies through Meta's parser, including replies rejected by HAL. Report native parsing errors and both native question-weighted scores over parsed replies. Keep a second all-case denominator with invalid responses scored zero. Keep interrupted trials separate. Report-level resampling keeps all questions from each sampled report together. Store diagnostic identifiers, counts, timing, hashes and answer letters locally. Omit questions, report contents, answer keys and free-form replies from portable outputs.

## Paired report control

[Protocol and action list](../milestones/M3.2B-16.md) · [Results](../BENCHMARKS.md#report-dependence)

Use the M3.2B-15 selection with two fresh calls per question. Supply either the verified complete report text or the identical prompt with only the text removed. Both conditions retain the same system instruction, question, choices, schema and decoding. Compare all full request hashes to the frozen earlier preflight. Balance first condition across report groups with four reports per order. Keep calls stateless and independent of all previous answers. Reject missing pairs, drift, extra calls, added references and SAL participation.

Score unaltered output with the same Meta definitions. Keep native parse failures visible. Use all scheduled pairs for gains, losses and report-level resampling, with invalid submissions scored zero. Review flags depend on visible option syntax and instructions. They never use grading keys, change a prediction, trigger inference or affect the official grade. Keep repeated questions out of independent holdout claims. Archive aggregate metrics and response letters without report contents, question text or answer keys.

## Reading validation

[Protocol and verification](../milestones/M3.2B-17.md) · [Results](../BENCHMARKS.md#reading-validation-and-traceability)

Project only public fields. The question and displayed choices determine validation. A-Z labels beyond the displayed A–F subset are invalid. Accept only one JSON field containing a nonempty array of unique offered uppercase letters on a completed response. Require the exact requested size for an unambiguous supported numeric instruction. Reject invalid or conflicting bounds before transport. When there is no count, permit any nonempty subset. Flag an all-option response for review. Never infer size from a key, prune an answer, retry or change an official score.

Keep the raw reply, parsed submission and accepted letters distinct. Each accepted draft uses unknown certainty and one option-specific evidence locator per letter. Packet provenance establishes which options were chosen. A source location is a separate, optional text-match candidate with unchecked semantic support. Verify the prompt, original page boundaries, option identity and passage hash before displaying it. The control never receives report text or a passage. Keep human decisions separate from generated evidence and official scoring.

Historical replays require the exact M3.2B-15 or M3.2B-16 preflight and audit bytes when relying on archived generator hashes. Current structured replays require the new preflight and matching code hashes. Preserve control/full pairing and compare ordered input hashes under the correct schema version. Never count revalidation as new model inference.

## Integrated worksheet audit

The [M3.2B-20 audit](../milestones/M3.2B-20.md) uses condition D with a separate synthetic task and a dedicated reader. Standard HAL prompt inspection, worksheet serialization, actual model responses and citation acceptance are recorded separately. An unsent provider preview establishes formatting only. Required inputs must match the per-condition plan before any loopback inference. Only the worksheet identifier can be attributed to the report. The five source checks include explicit abstentions. Report benchmarks cannot inherit these participation results.

## Hosted reading preflight

The offline phase of [M3.2B-18](../milestones/M3.2B-18.md) verifies serialization only. The separate [standard API experiment](../BENCHMARKS.md#glm-standard-api-comparison) used one fictional check and 130 hash-pinned projections under a dedicated policy. Count rejected and unavailable responses as failures in the fixed denominator. Report native results on the actual retained subset separately. The offline command requires the pinned M3.2B-17 schedule, source hashes and matching question and document inputs. It checks the original HAL wire hash before projecting the exact same messages into the proposed GLM format. Fixture responses exercise the reader locally. The output contains fingerprints, identifiers, sizes and settings with zero provider calls and null measurements. It cannot authorize transport or supply scores.

Any future hosted evaluation needs a separately authorized route. Keep the local data class restricted to loopback. Preserve both arms, include failures in denominators, retain the native score separately from acceptance, and disclose any changes in schema, thinking or decoding. No SAL or extra retrieval in these conditions.

The [M3.2B-19 experiment](../milestones/M3.2B-19.md) keeps the entire denominator for exact and partial credit, reports native results separately and treats failed submissions as empty sets for choice metrics. Precision is recomputed from accepted correct selections divided by all accepted selections in each report bootstrap draw. The common accepted subset is a sensitivity check only. Selections, acceptance and coverage remain distinct. Every arm used HAL, so the results cannot measure improvement over standalone inference.

## Paired HotpotQA comparison

[M3.2B-9](../milestones/M3.2B-9.md) freezes the same 30 development IDs for each combination of two installed models and two conditions. Keep the question, numbered passages, instructions, generation parameters and output schema identical within a pair. Only HAL supplies the two reviewed references. Its assessment path also validates the draft. Standalone bypasses assessment and applies the same answer and locator format requirements.

Every scheduled ID stays in the denominator. Preserve the journal on failure. Aggregate and per-row scores come only from the pinned evaluator. Compare same-ID gains and losses separately from ties. Report invalid outputs, time and input/output tokens alongside official scores. Claims about individual components require further controlled conditions. The offline replay accepts saved predictions and pinned public data only.

## Local HAL reader

The opt-in [M3.2B-8 pilot](../milestones/M3.2B-8.md) shares projection, support validation and official scoring with the offline checks. The public domain declaration is confined to the pilot registry. Its persisted evidence and model drafts have `synthetic: false`. Provider metadata uses `public-benchmark-local` only after pinning the public file. CHANDRA requires policy opt-in, an exact endpoint and HAL inference. Ordinary non-synthetic evidence remains denied. Never substitute this class for user files.

Each logged attempt corresponds to one scheduled ID. Only the projected packet enters the assessment. Stored predictions are exported from accepted drafts. Malformed or rejected replies have no prediction. Report official scores over the complete ordered schedule, with separate call, acceptance, failure, token and elapsed-time counts. Public answer accuracy and sentence overlap are distinct from structural acceptance.

## M3.2B-7 external scoring contract

[HotpotQA verification](../milestones/M3.2B-7.md) uses an evaluation-only static registry and the same assessment path as condition C. The ordinary v1 categorical scorer is unsuitable for free-text QA. The new interface does not change A–E defaults or the workstation report schema.

- Project only the question and two to ten title/sentence arrays into one untrusted artifact. Require unique titles. Preserve Unicode, order and exact text. Keep the upstream ID, answer, facts and extra fields outside the request.
- Validate a response structurally, map the accepted statement to `answer[id]`, and map supporting JSON pointers to `sp[id]` using original titles and zero-based sentence offsets. Never substitute rejected drafts. Absent predictions stay absent. Preserve all gold rows.
- The official scorer owns answer, fact and joint metrics. A local `odyssey-hotpot-verification-v1` audit records synthetic outcomes, reference IDs, request and serialization hashes, scorer identity, warnings and controls. The optional public format check reports separate compatibility diagnostics. Keep the audit outside workstation reports.
- The command runs without model credentials. It has no provider or live evaluation mode. The Python bridge takes only the generated batch, verifies the vendored code hash and executes the original entry point with standard JSON loading.

## M3.2B-6 offline verification contract

The [offline profile](../milestones/M3.2B-6.md) fixes C, the balanced HAL budget, the native pack and the reviewed terminology skill. `bun run verify:hal` uses only the mock adapter. It validates a frozen, separate structural key, cross-checks source bytes, persists a combined synthetic audit only when requested, and compares compatible baselines by case and repeat. No external actions, provider options or changes to the general evaluator defaults are introduced.

The `odyssey-hal-verification-v1` wrapper is separate from ordinary evaluation reports. Its primary attempts contain request bodies, raw drafts, acceptance records and grades. Its controls contain digests and pass indicators. `ok` requires all primary, repeat and control checks plus no comparison drift when requested. A failed gate returns a nonzero process exit. The wrapper belongs outside the workstation reports directory.

## Proposed requirements for M3.2B-6

**Remaining gates for a real-model study.** The synthetic profile covers only the mechanical subset of these requirements. Independent review, semantic scores, provider capture and spending controls remain outstanding. See the [paired study](../milestones/M3.2B-5.md) and [score definition](../BENCHMARKS.md#how-to-grade-support). No external dataset, additional runtime condition or paid call is authorized here.

| Requirement | Evidence needed before an inference run |
|---|---|
| Independent reference answers | Two blind labels per fictional case, sufficient evidence sets, counterevidence and absence criteria, adjudicated differences and frozen rubric. Never derive gold from the runtime assessment |
| Reproducible inputs | Code and working-tree digests including untracked runtime files, JSON and individual artifact hashes, group/split manifest, reviewed dependencies and content hashes, effective budgets, prompt/schema versions, seeds where available and model snapshot |
| Leakage review | Keep gold, splits and notes outside reader inputs. Inspect artifact content, paths, IDs, examples, calculations, reference overlap, generated framing and serialized model inputs. Verify hidden-label swaps with controlled opaque IDs. Document rule-derived facts separately |
| Matched evidence | Compare actual presented source content, truncation, omitted context, references and measurements per attempt. Map baseline source IDs and mission evidence IDs to original artifact bytes and common review units |
| Auditable result | With explicit retention permission, preserve the original answer, normalized text, citations and locations, parser outcome, draft, validation reasons and final delivered response. Keep model-facing data separate from private scoring records. Mask arm and model for reviewers |
| Complete denominator | Predeclare each case, arm and repeat. Reconcile scheduled, attempted and missing rows. Score no delivery as zero. A compromised audit trail invalidates the run. Freeze primary contrast, paired uncertainty, support rubric and stop conditions before the holdout |
| Costs and stops | Log each adapter call and every transport try, stage, latency, usage completeness, charge, retry reason and cache treatment. Enforce an approved stage limit before dispatch. Stop on unknown billing, model drift, leakage, lost records or inadequate authorization |

Use v1 C twice in separate invocations to test the native pack in development. C0 and C1 are study labels only. No MCP in the quality pilot. Keep synthetic resource delivery, numerical correctness, knowledge accuracy and SAL agreement as separate diagnostics. A public adapter requires its own approved scope, source revision, permissions, task declaration, round-trip evidence mapping and independently checked scorer. Any changed scoring protocol must be labeled local.

## Matched reading preflight

`bun run preflight:matched public-inputs.json new-plan.json` reads an array of public items with unique string `id`, `report`, `question` and ordered `options` such as `["A) Apple","B) Berry"]`. Keep answer keys separate. Use fresh benign examples and review wording for references to specific option positions. The preflight rejects common positional phrases but cannot detect every semantic dependency.

Each item starts with a deterministic permutation and cycles each option through every position. Each rotation pairs identical messages across models with the full report or a null report. Both use bare JSON object mode, a 256-token output allowance and disabled thinking. Timing, decoding and actual provider behavior remain unverified. Only the item ID, arm, order, rotation and request hashes are exported. No transport is present.

`readMatchedAnswer` checks completion, strict JSON, label membership, uniqueness and explicit count before mapping back to original labels. Keep failed answers in the denominator with zero credit. Preserve native reference scores separately. Compare the same model with and without the full harness separately to measure the harness contribution.

Keep full and control requests adjacent for each rotation. Alternate the opening arm across rotations and balance odd-width items separately across the ordered dataset. This changes scheduling only. Inspect count and position wording manually before use.

Use a fresh evaluation ID to prevent persisted state from influencing a rerun. Treat ambiguous baseline answers as invalid. Include unsupported determinate predictions even when the expected answer is inconclusive. Mark provider usage partial if input or output is missing from a reported call, if telemetry was cut short or if only some model calls supplied usage.

## Offline paired reading replay

Run `bun run audit:reading` for scripted controls. Use `bun run audit:reading case.json` for one public example. There is no live mode. This successor to the isolated Phase 1 experiment leaves the historical model responses, official reader and scoring conventions reproducible. It measures the comparison of a full-report direct request with a full-report Odyssey request. The earlier null-report preflight measures a different effect.

```json
{
  "profile": "glm-high",
  "input": {
    "report": "The north orchard produced 30 crates. The south orchard produced 10 crates.",
    "question": "Which orchard produced the most crates?",
    "options": ["A) North", "B) South"]
  }
}
```

With no records, the command returns request hashes and an answer-blind review sheet. The profile is one of `qwen-local`, `glm-high`, `glm-max`. Each arm has two identical requests. The second round reverses their order. The model sees only the report, question, displayed options and public instructions. Odyssey additionally receives a local guide by question type and up to eight candidate passages in source order. The additional passages have a 1,300-byte encoded budget. Selection reserves space for contrary mentions and uses no key, review or response. The full report remains present. Both bodies must fit 24,000 bytes. The local profile uses seed 3208, temperature zero and reasoning effort none. Both GLM profiles use enabled thinking with sampling disabled. All three profiles request 8,192 output tokens. These are serialized settings. Provider adherence and actual tokenization need separate validation.

For replay, add a `records` array with exactly the four plan entries. Each entry keeps its `arm`, `repeat` and `hash` and supplies `reply` as a raw OpenAI-compatible JSON string, or an object containing `error` set to `timeout` or `transport`. Never save private reasoning to prepare a fixture. Preserve only required envelope fields and counts. Keep request hashes bound to original bodies. Reusing an old answer under a new hash invalidates any measurement. The code detects duplicate response IDs where present. It cannot authenticate the records or establish independence when identifiers are missing.

Both arms require a completed single-key JSON answer, distinct uppercase displayed letters and any explicit visible count. Count detection handles common English forms. Review unfamiliar wording before scheduling. Rejected outputs contribute no letters. Diagnostics retain structural categories, counts and flags. Compare the reported finish and completion count separately. A length finish can occur below the cap. Reasoning tokens are already part of completion usage. Missing measurements stay null. Investigate usage conflicts before drawing cost conclusions. Invalid attempts remain visible in each pair. A pair with any invalid reply does not contribute to set disagreement among usable repeats.

### Independent passage review

Review the complete original input blind to model replies and grading labels. For each option supply zero or more entries in the optional top-level `reviews` array. Copy the fields of `sheet.binding` and the target `optionHash`, include `start`, `end`, `hash` from an applicable passage, and add a `decision` of `supports`, `contradicts` or `ambiguous`. Other passages are allowed with the SHA-256 digest of the exact source slice, prefixed with `sha256:`. Offsets use UTF-16 units with exclusive ends. Supply all material counterevidence. The binding covers the report, question, complete ordered options and reviewed option. It checks provenance. The reviewer owns the semantic judgment.

HAL validates the delivered report, the report citation and each selected option's support. Only complete, unconflicted support permits acceptance. The automatic rule is limited to a closed vocabulary of literal fruit membership statements used for controls. Ordinary report language needs independent adjudication. An unreviewed selection remains unresolved. Candidate overlap alone can never certify an answer. Preserve raw validity, support and exact-match scoring separately. No verifier rewrites a model answer. Compare same-case gains and losses and report failed attempts separately on held-out examples before changing defaults.
