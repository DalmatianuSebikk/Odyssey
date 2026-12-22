# Runtime context economy

[M3.4 and M3.5](../milestones/M3.4-M3.5.md) add deterministic evidence priority, protection for conflicting sources, inspectable layers, paired quality checks and a separate budget check for optional draft criticism.

**Status:** ODYSSEY runtime requirements. Context profiles, per-category allocations, Markdown section selection and HAL/SAL independent selection are implemented in AE-35 (M3.2B-3); adaptive reasoning and capability routing are not.

Authorization/integrity/isolation, correctness, evidence/reproducibility, reasoning/completeness and operator experience precede computational efficiency. A smaller context is not inherently better. Eliminate overhead, not decisive evidence or necessary reasoning.

## Distinct quantities

| Quantity | Meaning / owner |
|---|---|
| Soft budget | Recommended target; may be exceeded with justified relevant work under actual limits |
| Hard limit | Explicit ceiling enforced by CHANDRA, not a model preference |
| Model context capacity | Technical input/output/reasoning capacity constraint, not an economy target |
| Reasoning effort | Adaptive model configuration supported by the adapter; not guaranteed intelligence or a permission grant |
| Mission consumption | Aggregate actual usage across operations, retries, reviews and conversations/sessions |

AE-35 selects context and measures usage; CHANDRA enforces applicable limits. HAL/SAL may request additional relevant evidence, history, capability information or reasoning resources with a question and rationale. AE-35 retrieves supported material and records provenance; CHANDRA authorizes any additional operation/resource use. Denied/unavailable expansion is explicit, never silently replaced with a confident answer.

## Selection and overhead

Include relevant instructions, pinned domain/question, essential support and contradictions before optional background. Keep source originals inspectable externally; preserve relationships and locator manifests. Missing prerequisites and selection limitations qualify the conclusion. If hard limits/capacity preclude required work, retain committed results and report unresolved requirements through [run lifecycle](RUN-LIFECYCLE.md).

A greeting/simple technical question should not initialize a full mission, every skill, all tool schemas or additional agents. Avoid unconditional definitions, repeated file reads, duplicate evidence ingestion, irrelevant transcripts/history, unnecessary planning/HAL–SAL conversations and retries without new information. Complex assessments may legitimately need substantial resources. Selective retrieval must expand when correctness requires it.

## Implemented context profiles (M3.2B-3)

Without a configured profile the legacy limits apply unchanged. With a profile, HAL and SAL are
configured independently (`economy`, `balanced`, `research`, `deep review` or `custom`); each
declares a knowledge allocation (4,000 / 16,000 / 32,000 / 48,000 estimated tokens) plus
mathematical, informational, historical and dependency-summary allocations. The allocations are
preferences, not provider facts: they are clamped to the provider context window declared by
the operator, minus the output reservation. An unknown window uses a conservative fallback of 16,000 estimated tokens.
A known window at or below the output reservation rejects the profile.
Mandatory policy instructions and required evidence are never displaced by discretionary
allocations; required context that does not fit blocks the run explicitly.

Reference knowledge is selected per consumer. A document that fits is included whole; otherwise
labelled sections are ranked with documented integer points (not probabilities) and recorded
with every omission. Historical interpretations of the same mission and an evidence dependency
summary are included only under a profile and are labelled as interpretations and provenance
overlap respectively.

## Conversation windows

[CTX-01 through CTX-09](../milestones/CTX.md) apply to `OdysseyHarness.chat`. The two web chat routes accept the optional `taskUpdate` below. Use the last committed sequence, zero for an empty conversation. Set `task` to null to clear it. A maximum of 12 distinct lines per list and 300 characters per line applies. The objective allows 1,200 characters.

```json
{"taskUpdate":{"through":0,"task":{"objective":"Reconcile stock","constraints":["Use approved records only"],"criteria":["Verify quantities"],"completed":[]}}}
```

A successful turn and conversation history return `context`. The profile's system, mission, checkpoint, history, current and sources units sum to total. Sources measure incremental rendered overhead beyond the operator question. The legacy history subtotal includes checkpoint units. Never add those overlapping views together. Provider counters remain separate and nullable. Set `afterSequence` to the last displayed sequence to receive only the newly committed pair when current. See [ADR 0035](../adr/0035-working-context.md) for retention limits and migration.

Both routes also accept `reuse`. Omit it for `local` history and index reuse. Choose `off` to rebuild from authorized inputs and discard the session on commit, `prefix` to add provider hints where supported, or `verify` to include prefix hints and compare every compilation with a clean rebuild before generation. Invalid modes fail before dispatch. The switch never changes provider policy or grants evidence access.

`context.profile.reuse` reports mode, expiry, history hits and builds, curated index hits and builds, comparison status and hint disposition. Only `context.provider.cacheRead` measures provider reads. Missing counters stay unknown. Previously saved profiles may omit the reuse report. [ADR 0036](../adr/0036-context-reuse.md) details scope, expiry and supported endpoints.

When a recognized correction changes a constraint, the public context also returns `effectiveConstraints`. The original `task.constraints` remain the editable version. Progress edits should use that original task and update only completed criteria. The compiler builds the effective version before counting units. See [ADR 0037](../adr/0037-corrections-and-prefill.md).

An ordinary conversation can declare scalar inputs and formulas in its existing task constraints. A full `Calculate:` request uses the checked-expression contract. `context.profile.reasoning` reports category counts, dependency indexes, a digest, history isolation and calculation status. API callers consume the committed message. [ADR 0038](../adr/0038-checked-state.md) documents the grammar, limits, normal inference costs, raw output handling and exclusions.

## Request accounting

For assessments, charge at least the estimated size of the rendered HAL or SAL messages, including the objective, instructions, wrappers, output contract and omissions. Reselect optional material when needed and recheck before dispatch. The estimator cannot predict the provider tokenizer or hidden template overhead. Evaluation baselines check their rendered prompts too.

Chat uses the HAL budget. Replay only consecutive complete operator and assistant pairs from the newest exchange back to the first gap, invalid pair or budget boundary. Report excluded messages. Streamed text remains provisional. Commit a turn only after a successful finish and nonblank answer. Preserve reported usage on incomplete replies and distinguish attempts even at the same timestamp.

## Accounting and evaluation

Record available provider-reported input, uncached input, cache reads/writes, output and reasoning categories, with raw source and overlap semantics; unknown remains unknown. M0 uses explicitly labeled estimator method/version, not real-model token/cost claims. Count all requests, retries, tool operations, reviews and mission sessions, not only the final response.

Quality and resource experiments remain separate in [BENCHMARKS.md](../BENCHMARKS.md). No mandatory percentage reduction targets before benchmarking, no hypothetical savings and no unsupported superiority claims. Real adapters/comparable measurements are M1; adaptive reasoning, broader capability routing and context expansion are deferred until supported.

## Runtime safeguards

HAL and SAL prioritize eligible explicitly requested curated references in request order within independent budgets. Both expose explicit omissions. Media type and extension hints inform ranking. A skipped source line splits citation ranges. Select the effective correction before limiting historical outcomes. Withhold ambiguous chains and disclose clipping of nested fields. Count distinct mentioned documents separately from included sections.

Use HAL provenance for the run and expose SAL provenance separately. Profiled requests carry an output reservation through to the adapter. A smaller configured completion ceiling still applies. Conflicting limits, larger explicit caps, incompatible Anthropic thinking budgets and multiple OpenAI choices fail before dispatch. The transport deadline covers the response body. Successful completion requires one answer. A failed stream retains observed counters and raw events. Partial counts contribute to reported subtotals and preclude an exact total.

Apply the shared reference budget to curated and informational sources together. Charge rendered sections, avoid duplicate coverage and continue looking for smaller candidates after a skip. Scope informational reads to the current attempt. Check each model's citations against the evidence it received. Preserve unsupported artifact details in the independent review request.

An exact Anthropic input total requires valid counts for uncached, cache-read and cache-write tokens and a safe integer sum. Keep individual reported components even when the total is unknown.
