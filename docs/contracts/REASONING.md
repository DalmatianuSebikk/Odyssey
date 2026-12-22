# Shared Reasoning Contracts (M3.1A / M3.1A.1 / M3.1B / M3.1C / M3.2A / M3.2B)

**Status:** Foundational value contracts, deterministic validators and the CHANDRA observation boundary are **implemented in M3.1A** (`src/contracts/reasoning.ts`, `src/contracts/reasoning-validation.ts`, `ChandraSupervisor.validateReasoningObservation`). Cross-record reference integrity, producing-run semantics, the CHANDRA record-set boundary, mission-partitioned MONOLITH persistence and a single computation-status system are **implemented in M3.1A.1** (`src/contracts/reasoning-integrity.ts`, `src/chandra/reasoning-records.ts`, `src/monolith/reasoning.ts`). A deterministic mathematical primitive library behind `ReasoningResultEnvelope` is **implemented in M3.1B** (`src/reasoning/`). A deterministic, domain-independent heuristic evaluation runtime that consumes these contracts and primitives is **implemented in M3.1C** (`src/reasoning/heuristic/`, `src/harness/heuristic-workflow.ts`).

A hypothesis evaluation engine, Bayesian networks, graph/automata engines, statistical calibration and persistent learning remain **planned and NOT implemented**. Since M3.2A experimental probability mathematics exists: thirteen deterministic statistical operations (probability, odds and log-odds; Bayes updates; sensitivity ranges; Brier and log loss; Beta-Bernoulli estimation) in `src/reasoning/statistical-*.ts`, each returning a `ReasoningResultEnvelope` with mode `experimental-probabilistic`. They are evaluated only in the Cognition laboratory from explicitly supplied or synthetic parameters; no mission assessment, evidence state or stored record receives a probability and nothing is calibrated ([M3.2A](../milestones/M3.2A.md)). A read-only Cognition workspace exists since M3.1D. Since M3.1F missions declare an optional family, the CVE applicability and phishing producers record reasoning too, every integrated definition carries versioned knowledge with an honest maturity, and reasoning failures are classified ([M3.1F](../milestones/M3.1F.md)). Since M3.1E one mission producer — the `source-code-review` domain's `py-line-guard-v1` producer — records observations, features, heuristic evaluations and mathematical results through `OdysseyHarness` (heuristic runtime, CHANDRA validation, MONOLITH persistence); no other domain and no demonstration definition takes part in mission workflows. Derived evidence dependencies (`src/reasoning/dependencies.ts`) describe provenance overlap only; statistical dependence remains unknown. Since M3.2B an operator can persist hypotheses with stable identities, immutable assessment revisions that carry a lifecycle, hypothesis relationships, prediction targets, immutable experimental prediction records and operator-declared verified outcomes with an auditable correction history and evaluation eligibility (`src/contracts/knowledge.ts`, [M3.2B](../milestones/M3.2B.md)); nothing proposes, evaluates, scores, calibrates or learns automatically.

## Architectural position

The reasoning contracts sit in `src/contracts/` below all six ODYSSEY components (`DISCOVERY`, `MONOLITH`, `CHANDRA`, `AE-35`, `HAL`, `SAL`). They add no seventh architectural component, no provider connections, no execution privileges and no alternate policy supervisor.

All contracts are domain-independent and support all four first-class cybersecurity mission families equally:

- `red-teaming`
- `penetration-testing`
- `blue-teaming`
- `purple-teaming`

## Non-substitutable semantic hierarchy

Each record carries an explicit `kind` discriminant so concepts cannot be silently substituted for one another:

| Concept | Type (`src/contracts/reasoning.ts`) | Meaning | Explicit non-equivalence |
|---|---|---|---|
| Evidence reference | `EvidenceReference` | Immutable attributable artifact pointer (`evidenceId`, `contentHash`, `locator`, optional `role`/`sourceId`); structurally compatible with `EvidenceCitation` | Not an interpretation or finding |
| Observation | `ObservationRecord` (`kind: "observation"`) | Property observed in or derived from evidence | Not a raw artifact, feature or confirmed finding |
| Normalized feature | `NormalizedFeatureRecord` (`kind: "normalized-feature"`) | Standardized representation of one or more observations | A numeric feature is a measurement, never automatically a probability |
| Heuristic definition | `HeuristicDefinition` (`kind: "heuristic-definition"`) | Declared metadata, prerequisites, assumptions and limitations of a heuristic | Evaluation logic lives in the M3.1C runtime, not in this record; the record is not persisted or reference-checked |
| Heuristic evaluation | `HeuristicEvaluationResult` (`kind: "heuristic-evaluation"`) | Result of applying a deterministic heuristic over normalized features; optional `derivedFrom` lists consumed math results and component evaluations; a computed evaluation may carry `evidenceState: null` (measurement only) | Never a confirmed finding or calibrated probability |
| Stable reasoning result | `ReasoningResultEnvelope` (`kind: "reasoning-result"`) | Stable output contract for math/symbolic/graph/statistical engines, with optional `mathematical` detail (`result`, `normalization`, `method`) present only when computed | Not a plugin framework; not a probability |
| Hypothesis | `HypothesisRecord` (`kind: "hypothesis"`) | Proposed explanation or testable concern under evaluation; since M3.2B persisted with a stable identity derived from mission, domain, question and statement, and never rewritten | Not confirmed truth; its creation status is not its current lifecycle |
| Assessment revision | `AssessmentRevisionRecord` (`kind: "assessment-revision"`) | Append-only immutable evaluation of a hypothesis chained via `previousRevisionId`; since M3.2B optionally carries the hypothesis `lifecycle` and role-tagged `supportingEvidenceRefs` / `contradictingEvidenceRefs` | Never rewrites prior history; lifecycle is neither evidence state nor probability |

The six record kinds observation, normalized feature, heuristic evaluation, reasoning result, hypothesis and assessment revision form the `FoundationalReasoningRecord` union that integrity validation and persistence accept. Since M3.2B four further immutable ledger kinds — `HypothesisRelationshipRecord`, `PredictionTargetRecord`, `PredictionRecord` and `VerifiedOutcomeRecord` (`src/contracts/knowledge.ts`, union `KnowledgeLedgerRecord`) — are validated by `validateKnowledgeLedgerIntegrity` and persisted in the additive `knowledge_records` table (see the M3.2B section below).

## Four-valued proposition-level evidence state

Proposition-level evidence is represented by two independent Boolean dimensions (`hasSupport`, `hasContradiction`) mapped deterministically to `EvidenceStateLabel`:

| `hasSupport` | `hasContradiction` | `state` | Meaning |
|---|---|---|---|
| `false` | `false` | `unknown` | Neither supporting nor contradicting evidence is available |
| `true` | `false` | `supported` | Supporting observations exist; no contradicting observations exist |
| `false` | `true` | `contradicted` | Contradicting observations exist; no supporting observations exist |
| `true` | `true` | `conflict` | Both supporting and contradicting observations exist |

Mandatory invariants enforced by `src/contracts/reasoning-validation.ts`:

1. `EvidenceState` describes **available evidence**, not ground truth.
2. Supporting and contradicting observations are preserved separately. A hypothesis in `conflict` cannot silently claim status `supported` or `refuted`, and an assessment revision cannot claim certainty `confirmed` while evidence is not uniquely `supported` or prerequisites remain missing.
3. **Missing evidence vs evidence of absence:** Missing, unobserved, unsupported or omitted artifacts record an explicit `EvidenceGap` and leave `EvidenceState` at `unknown` (`false, false`), never `contradicted` (`false, true`).
4. **Computation status vs evidence state:** `ComputationStatus` (`computed`, `cancelled`, `missing-observations`, `insufficient-evidence`, `inapplicable`, `unavailable-model`, `invalid-input`, `optional-subsystem-failed`, `policy-violation`, `integrity-violation`) is strictly separate from `EvidenceState`. Any heuristic evaluation or reasoning envelope with `status !== "computed"` MUST set `evidenceState: null`, `measurement: null` and carry no `mathematical` detail.
5. **Graceful degradation:** Only `policy-violation` and `integrity-violation` are mandatory blockers (`isMandatoryBlockingStatus`). Optional mathematical unavailability degrades honestly to qualitative reasoning without fabricating numbers. A failed, cancelled or inapplicable computation never becomes negative evidence.
6. **Verdict-only evidence states (M3.1C):** A computed heuristic evaluation carries a proposition-level evidence state only from an explicit, declared, justified `PropositionVerdict` over consumed features. Its observation lists are the union of the cited features' originating observations. Without a verdict the evaluation keeps `evidenceState: null`: a measurement is not an evidentiary position.

## Provenance, derivation edges and dependencies

- Every deterministic or `basis: "observed"` observation must cite originating `evidenceRefs` or upstream `derivedFrom`; derived observations must retain originating `evidenceRefs`.
- `DerivationRef` records typed directed edges in two classes:
  - **Causal** (`ACYCLIC_DERIVATION_RELATIONS`): `derived-from`, `normalized-from`, `evaluated-from`, `revises`. These must form a directed acyclic graph.
  - **Assertional** (`ASSERTIONAL_RELATIONS`): `supports`, `contradicts`. These state an evidentiary position and are never cycle-checked. General relationship graphs, behavioral state models and future automata are not required to be acyclic.
- `EvidenceDependencyRecord` distinguishes `derived-from`, `duplicate-observation`, `shared-evidence-source`, `shared-measurement`, `explicit-statistical-dependency`, `explicit-independence` and `unknown-dependency`.
- `statisticalStatus: "unknown"` is distinct from `"independent"`. Distinct IDs or artifacts never imply independence: claiming `"independent"` or `"conditionally-independent"` requires non-empty `justification`. Duplicate observations cannot claim statistical independence. Shared provenance does not imply perfect correlation: `correlation` must be stated explicitly and stays `"unknown"` or `"unmodeled"` unless characterized.
- Dependency records are **declared, not derived**: no function computes shared-source, duplicate or derivation relationships from a set of observations, and dependency records are not persisted or reference-checked.
- `HeuristicEvaluationResult.derivedFrom` (M3.1C) lists consumed `reasoning-result` envelopes (`evaluated-from`) and component `heuristic-evaluation` records (`derived-from`). Reference-integrity validation, cycle detection and MONOLITH persistence follow these edges like any other causal edge.

## Cross-record reference integrity (M3.1A.1)

`validateReasoningRecordIntegrity(records, scope, limits?)` in `src/contracts/reasoning-integrity.ts` validates references between evidence, observations, features, evaluations, results, hypotheses and assessment revisions inside one mission boundary.

**Producing-run semantics.** Every record's `runId` is its producing run and is immutable. New records must belong to the current run (`producing-run-mismatch` otherwise). Historical records are referenced, never re-recorded; writing the same record again is idempotent, and the same node ID with different content is a `reasoning-record-conflict`.

**Cross-run references.** A record may reference records produced by another run only when that run is a terminal same-mission ancestor reached through the `parentRunId` chain (`resolvePermittedHistoricalRuns`, depth at most 64, failing closed with `historical-lineage-truncated`). Anything else is `unauthorized-cross-run-reference`. Permitted references are returned as `historicalReferences` so an assessment stays attributable to the original producing run.

**Reference grammar.** Each relation permits only these target kinds:

| Relation | Permitted target kinds |
|---|---|
| `derived-from` | evidence, observation, reasoning-result, heuristic-evaluation |
| `normalized-from` | observation |
| `evaluated-from` | evidence, observation, feature, reasoning-result, heuristic-evaluation, hypothesis |
| `revises` | assessment-revision |
| `supports`, `contradicts` | observation, feature, heuristic-evaluation, reasoning-result, hypothesis, assessment-revision |

**Checks.** Mission scope (`mission-scope-mismatch`, `cross-mission-reference`), reference resolution (`dangling-reference`, `invalid-derivation-target-kind`, `invalid-derivation-relation`, `evidence-not-linked-to-run`), node identity (`node-kind-conflict`), revision chains (`duplicate-revision-number`, `revision-number-not-monotonic`, `revision-chain-hypothesis-mismatch`, `revision-chain-number-mismatch`) and cycles.

**Cycle detection.** An iterative traversal follows causal edges within the write batch and reports `derivation-cycle` with the path. Work is bounded (default 10,000 traversal nodes); exceeding the budget fails closed with `derivation-traversal-limit-exceeded`. Persisted nodes are not re-traversed: because stored records are immutable and can only reference nodes that already exist, they cannot close a cycle with a new node.

**Not checked by this validator.** `HeuristicDefinition` and `EvidenceDependencyRecord` are neither integrity-validated nor persisted; the M3.2B knowledge ledger records have their own cross-record validation (`validateKnowledgeLedgerIntegrity`, below) and `CalibrationReportSummary` remains a type only.

## Attribution and CHANDRA anti-spoofing

`ObservationAttribution` is a discriminated union across three sources:

1. `deterministic` — local versioned computation (`producerId`, `algorithmId`, `algorithmVersion`, `inputDigest`).
2. `operator` — operator-supplied input (`operatorId`, `suppliedAt`, `verificationStatus`: `"unverified-operator-input"` or `"independently-verified"`). Operator input preserves attribution and is never automatic ground truth.
3. `model-generated` — semantic interpretation from `HAL`, `SAL` or synthetic mock (`actorKind`, `role`, `adapterId`, `providerKind`, `modelIdentity`, `syntheticMock`, `runtimeVerified`).

`ChandraSupervisor.validateReasoningObservation` deterministically enforces mission/run scope, evidence membership, SHA-256 content-hash integrity, locator resolution (`json-pointer` or `line-range`), and trusted runtime anti-spoofing (rejecting model outputs claiming `sourceKind: "deterministic"` or `"operator"`, or mismatched adapter/model identity) and emits an `AuditRecord`. On success against a supplied trusted identity it stamps `runtimeVerified: true`; a model observation that arrives pre-stamped `true` without a trusted identity to verify against is rejected (`self-asserted-runtime-verification`).

`ChandraSupervisor.validateReasoningRecordSet` extends the same boundary to a set of foundational records (audit action `reasoning.validate-record-set`). It checks the mission boundary, run lineage, structure, cross-record integrity and every evidence locator, and fails closed: any issue rejects the whole set. Because a record set mixes deterministic, operator and model-produced records, the producer MUST declare `modelOriginatedNodeIds`. The trusted model identity is applied only to those records and to records carrying model-generated attribution; a declared model-originated record that presents a deterministic or operator source is rejected (`attribution-source-spoofing`), and one without a trusted identity is rejected (`missing-trusted-model-identity`). CHANDRA decides; MONOLITH re-checks integrity inside its own transaction.

`ChandraSupervisor.validateKnowledgeRecordSet` (M3.2B, audit action `knowledge.validate-record-set`) applies the same fail-closed boundary to knowledge ledger records: mission boundary, structural validation, ledger reference and correction-chain integrity, evidence scope, hash and locator resolution, and three availability refusals that keep the milestone honest — `knowledge-attribution-not-operator` (no runtime authors knowledge), `calibrated-prediction-not-available` (nothing is calibrated, so an `empirically-evaluated` prediction cannot exist) and `independent-verification-unavailable` (no independent verifier exists, so an outcome can only be operator-declared). Both record-set validations accept an explicit `permittedHistoricalRunIds` (the terminal runs of the mission) for operator knowledge sessions; without it the ancestor-run lineage applies unchanged.

Reference integrity also resolves evidence. Since M3.1C, CHANDRA derives evidence index entries (`toEvidenceNodeIndexEntry`, linked to the current run) from the `scopedEvidence` it has admitted. Since M3.1D that admitted evidence is authoritative ([ADR 0012](../adr/0012-m31d-trusted-identity-cognition-read-model.md)): a caller-supplied `knownNodes` entry for admitted evidence must agree with it on mission, producing run, content hash and run linkage, or the record set is rejected as `evidence-attribution-conflict`. A caller entry for evidence outside the scope keeps its declared linkage, but any record citing that evidence still fails the structural scope check (`evidence-not-in-scope`). Before M3.1C, any record citing evidence was rejected as `dangling-reference` unless the caller hand-built the evidence entries.

## Heuristic evaluation runtime (M3.1C)

A pure, deterministic, domain-independent runtime in `src/reasoning/heuristic/` consumes these contracts and the M3.1B primitives. It owns no persistence, policy or provider access.

- **Registry.** `HeuristicRegistry` validates and registers versioned heuristic definitions. Re-registering an identical definition is idempotent; the same id and version with a different descriptor is `duplicate-definition`; math dependencies must exist in the catalog and heuristic dependencies must be registered first.
- **Session.** `createHeuristicSession` evaluates one heuristic per call over `NormalizedFeatureRecord`s and returns the `HeuristicEvaluationResult` together with every mathematical envelope it produced. The status mapping keeps unknown (`unavailable-model`), inapplicable (`inapplicable`), missing (`missing-observations`), invalid (`invalid-input`), cancelled (`cancelled`) and failed (`optional-subsystem-failed`) evaluations distinct. None of them carries an evidence state, a measurement or observation lists.
- **Composition.** `and`, `or` and `not` compose whole component evaluations as truth-functional four-valued logic over proposition states. Conjunction is supported only if every operand is supported and contradicted if any operand is contradicted; disjunction is supported if any operand is supported and contradicted only if every operand is contradicted; negation swaps support and contradiction. Composition involves no measurement, no arithmetic, no weighted confidence and no expression language. A component that produced only a measurement makes the composition `insufficient-evidence`.
- **Mathematical reuse.** Within one session, an identical measurement with identical provenance (algorithm, version, canonical input, `inputRefs`, `evidenceRefs`) is computed once. Nothing is reused across sessions, missions or runs. Evaluation-level cache lookup is not implemented; evaluations only emit a `cacheKey`.
- **Persistence.** Records reach MONOLITH only through `commitHeuristicEvaluation` (`src/harness/heuristic-workflow.ts`): CHANDRA validates the whole set, and an invalid set is rejected before anything is written.

Details: [M3.1C specification](../milestones/M3.1C.md).

## Uncertainty representation (zero fabricated probabilities)

`UncertaintyRepresentation` enforces honest uncertainty modes:

- `qualitative`: `probabilityAvailable: false`, `probability: null`, `qualitativeLevel`, `rationale`, `unavailableReason`.
- `unavailable`: `probabilityAvailable: false`, `probability: null`, non-`"computed"` `reasonCode`, `reason`.
- `experimental`: `probabilityAvailable: true`, finite `probability` in `[0, 1]`, `calibrated: false`, `modelVersion`, non-empty `parameterProvenance`, non-empty `limitations`.
- `empirically-evaluated`: `probabilityAvailable: true`, finite `probability` in `[0, 1]`, `calibrated: true`, non-retired `modelVersion`, explicit `StatisticalCohortScope` (`missionFamily`, `domainId`, `cohortId`), `calibrationReportId`, non-empty `parameterProvenance`.

Default confidence percentages, implicit priors, heuristic-count-to-probability conversions and fabricated likelihood ratios are prohibited. Since M3.2B `PredictionRecord` and `VerifiedOutcomeRecord` are persisted, target-bound contracts (see the M3.2B section below: model agreement is still not a verification source, and `unresolved` and `disputed` stay distinct from `verified-negative`); `CalibrationReportSummary` remains a static value shape, and no calibration or learning runtime is implemented. `parameterProvenance` remains a free-form string: it records that provenance was declared, not that it was verified.

**Structured parameter provenance (M3.2A).** The two probability-carrying modes may additionally carry `provenance: ParameterProvenanceRecord`: `kind` (`experimental-assumption`, `operator-supplied`, `empirically-estimated`, `unavailable`), `source` (null only for `unavailable`, which requires a `reason`), `model` (the `StatisticalModelVersionRef`, equal to `modelVersion`), `parameters[]` (name, serializable value, per-parameter `origin`, optional note), `estimation` (null unless `empirically-estimated`: method, algorithm version, dataset references, evaluation population, sample size), `assumptions` and `limitations`. The record `kind` must equal its weakest parameter origin. The validator rejects a stronger kind than the parameters support, an empirical record on an experimental probability, a non-empirical record on an empirically evaluated probability, and a model that differs from `modelVersion`. A valid record never sets `calibrated` and does not prove reliability. `computeStatisticalOperation` requires an explicit parameter source (`experimental-assumption` or `operator-supplied`); there is no default origin.

## Deterministic mathematical primitives (M3.1B)

`src/reasoning/` contains pure, dependency-free primitives. All carry algorithm version `1.0.0`, category `measurement`, and produce a `ReasoningResultEnvelope` through `computeMathPrimitive(primitive, input, context)`.

| Algorithm ID | Input | Result | Unit |
|---|---|---|---|
| `odyssey.stats.mean` | finite `number[]` | arithmetic mean | `same-as-input` |
| `odyssey.stats.median` | finite `number[]` | median (mean of the middle pair when even) | `same-as-input` |
| `odyssey.stats.population-variance` | finite `number[]` | variance, divide by `n` | `squared(same-as-input)` |
| `odyssey.stats.sample-variance` | finite `number[]`, at least 2 | variance, divide by `n - 1` | `squared(same-as-input)` |
| `odyssey.stats.population-standard-deviation` | finite `number[]` | square root of population variance | `same-as-input` |
| `odyssey.stats.sample-standard-deviation` | finite `number[]`, at least 2 | square root of sample variance | `same-as-input` |
| `odyssey.stats.median-absolute-deviation` | finite `number[]` | raw median of absolute deviations from the median | `same-as-input` |
| `odyssey.stats.z-score` | `{ values, value, varianceConvention }` | `(value - mean) / standardDeviation` | `standard-deviations` |
| `odyssey.similarity.levenshtein` | `{ a, b }` strings | unit-cost edit distance | `code-points` |
| `odyssey.similarity.normalized-levenshtein` | `{ a, b }` strings | `(max(m, n) - d) / max(m, n)` | `ratio` |
| `odyssey.similarity.hamming` | `{ a, b }` equal-length strings | differing positions | `code-points` |
| `odyssey.similarity.jaccard` | `{ a, b }` string arrays | `|A ∩ B| / |A ∪ B|` over deduplicated sets | `ratio` |
| `odyssey.information.frequency-distribution` | `{ source: "categories", categories }` or `{ source: "text", text, alphabet }`, optional `categoryUniverse` | sorted category counts (distinct observed categories as the measurement) | `count` |
| `odyssey.information.shannon-entropy` | same input shapes | `H = -Σ (count / N) * log2(count / N)`; zero-count categories contribute 0 | `bits` |

Conventions:

- **Envelope:** `evaluationMode: "deterministic-symbolic"`, `evidenceState: null`, `llmCallsUsed: 0`. `resultId` includes mission, run, algorithm, version and input digest; `cacheKey` includes only algorithm, version and input digest, so identical inputs share a cache key across runs. Computed results carry `unavailable-model` uncertainty: a deterministic measurement has no probability.
- **Population versus sample:** population and sample variance/standard deviation are separate algorithm IDs; `z-score` requires an explicit `varianceConvention` and assumes no default.
- **Edge cases, never substituted:** an empty sample or fewer than two observations for a sample statistic is `invalid-input`; a non-finite or non-numeric element is `invalid-input` naming its index; a non-finite result (overflow) is `invalid-input`; a zero-variance z-score, normalized Levenshtein of two empty strings and Jaccard of two empty sets are `inapplicable` (division by zero or 0/0); Hamming distance of unequal lengths is `invalid-input` with no padding.
- **Bounds:** default limits are 1,000,000 samples, 20,000 code points per string, 4,000,000 dynamic-programming cells and 100,000 set elements. Exceeding a bound is `invalid-input` with `boundedLimitApplied: true`; inputs are never truncated.
- **Cancellation:** an `AbortSignal` yields status `cancelled` with no measurement and no cache key. Cancellation is checked before and after computation; a result that finishes after cancellation is not published.
- **Strings:** units are Unicode code points (a surrogate pair is one unit), not grapheme clusters. No Unicode normalization and no case folding are applied. Under the `utf8-byte` alphabet each UTF-8 byte is one category and an unpaired surrogate becomes U+FFFD.
- **Entropy:** unit is bits per symbol, logarithm base 2. Character-based (code-point) and byte-based entropy are different measurements of the same text.
- **Interpretation:** primitives return measurements only. They emit no security classification, no probability and no verdict. High entropy does not indicate maliciousness, encryption or randomness; low entropy does not indicate benign content.

Numerical limitations: binary64 only; the incremental mean and Welford variance are order-dependent at the rounding level; median absolute deviation is raw (no consistency constant); entropy uses the engine's `Math.log2`, which is reproducible on one runtime but may differ in the last digits across engines. A reported variance of 0 for differing observations is flagged `possible-underflow`. Finiteness and shape validation is owned by the numerical kernels, so every caller gets the same rejection.

## Experimental probability mathematics (M3.2A)

`src/reasoning/statistical-*.ts` contains thirteen pure statistical operations, all version `1.0.0`, category `probabilistic`, evaluated through `computeStatisticalOperation(operation, input, context)` into a `ReasoningResultEnvelope` with `evaluationMode: "experimental-probabilistic"`, `evidenceState: null` and `llmCallsUsed: 0`. `HeuristicRegistry` holds them beside the primitives (`resolveStatisticalOperation`, `listStatisticalOperations`); `MATH_PRIMITIVES` is unchanged.

| Operation ID | Input | Result | Headline unit |
|---|---|---|---|
| `odyssey.probability.to-odds` | `probability` | `O = p / (1 - p)` | `odds` |
| `odyssey.probability.from-odds` | `odds` (number or `+infinity`) | `p = O / (1 + O)` | `probability` |
| `odyssey.probability.to-log-odds` | `probability` | `L = ln p - ln(1 - p)` | `log-odds` |
| `odyssey.probability.from-log-odds` | `logOdds` | `p = 1 / (1 + e^-L)` | `probability` |
| `odyssey.probability.likelihood-ratio` | `likelihoodUnderHypothesis`, `likelihoodUnderAlternative` | `LR = P(E|H) / P(E|not H)` and its direction | `likelihood-ratio` |
| `odyssey.bayes.update` | `priorProbability`, a likelihood ratio or two likelihoods, `evidenceScope` | `O_post = O_prior * LR`; `L_post = L_prior + ln LR` | `probability` |
| `odyssey.bayes.sequential-update` | `priorProbability`, `dependencyAssumption`, `dependencyJustification`, `steps[]` | ordered trail of conditional likelihood-ratio updates in log-odds space | `probability` |
| `odyssey.sensitivity.bayes-update` | `priorMin`, `priorMax`, `likelihoodRatioMin`, `likelihoodRatioMax` | posterior range implied by monotone endpoint evaluation | none |
| `odyssey.loss.brier-score` | `prediction`, `outcome` | `(p - y)^2` | `brier-score` |
| `odyssey.loss.log-loss` | `prediction`, `outcome` | `-ln p` (y = 1) or `-ln(1 - p)` (y = 0) | `nats` |
| `odyssey.loss.score-dataset` | `items[{ prediction, outcome }]` | mean Brier score and mean log loss over resolved items | `brier-score` |
| `odyssey.beta-bernoulli.posterior-parameters` | `alpha`, `beta`, `positiveCount`, `negativeCount` | `alpha' = alpha + s`, `beta' = beta + f` and the posterior moments | none |
| `odyssey.beta-bernoulli.moments` | `alpha`, `beta` | expectation, variance, standard deviation of a Beta distribution | `expected-rate` |

Conventions:

- **Meaningful infinities are explicit values.** `mathematical.result` uses `ExtendedReal`: `{ kind: "finite", value }`, `{ kind: "positive-infinity" }`, `{ kind: "negative-infinity" }`. `p = 0` gives odds `0` and log-odds `-infinity`; `p = 1` gives odds `+infinity` and log-odds `+infinity`; an incorrect certain forecast keeps log loss `+infinity`. No boundary value becomes a finite number. The envelope `measurement` is `null` when the headline value is not finite, and a normalization note states the exact value.
- **Computational overflow is not infinity.** A likelihood ratio beyond the binary64 range is `null` with its exact log ratio in a note; JSON `Infinity` and `NaN` inputs are `invalid-input`.
- **Stability:** log-odds as `ln p - ln1p(-p)`, two-branch logistic, odds formed as `p / (1 - p)` and inverted as `1 - 1 / (1 + O)` for large odds, log-odds accumulation for sequences, compensated summation for dataset means, shape rescaling for Beta moments (`shapeSumNotRepresentable` when the shape sum exceeds the binary64 range). A posterior rounded to exactly 0 or 1 is flagged (`probabilityRoundedToZeroOrOne`) and never presented as certainty; odds beyond the binary64 range are `null` with the log-odds retained.
- **Input:** ordinary probabilities must lie in `[0, 1]` and are rejected, never clamped, otherwise. Absent input is `missing-observations`; malformed input is `invalid-input`. Nothing is substituted.
- **Likelihood ratios:** zero numerator over positive denominator is `LR = 0` (`excludes-hypothesis`); positive numerator over zero denominator is `LR = +infinity` (`excludes-alternative`); `0 / 0` is `inapplicable`. No likelihood ratio is derived from heuristic counts, evidence-state labels or model confidence.
- **Bayes update:** a likelihood ratio or a pair of conditional likelihoods, never both; `evidenceScope` (`single-observation` or `joint-over-several-observations`) declares what the likelihoods cover. Indeterminate combinations (prior odds 0 with `LR = +infinity`, prior odds `+infinity` with `LR = 0`) are `inapplicable`.
- **Sequential update:** `dependencyAssumption` is explicit. `supplied-conditional-likelihood-ratios` applies declared conditional ratios; `conditional-independence` requires `dependencyJustification` and rejects a repeated `observationKey`; `unknown` computes one step and refuses to combine two or more. The trail reports each step's ratio, log-odds contribution, cumulative log-odds and intermediate posterior. An individual numerical contribution is not independently verified evidence.
- **Sensitivity range:** an assumption-based range from explicit bounds, monotone in prior and likelihood ratio. It is not a confidence interval, not a credible interval, implies no joint distribution and is not measured uncertainty. Inverted ranges are `invalid-input`.
- **Loss:** `outcome: "unresolved"` is a missing observation, excluded and counted, never a negative label. An invalid dataset item rejects the whole dataset, naming its index. An empty dataset is `invalid-input`; a dataset with no resolved item is `missing-observations`. Loss measures predictive performance only.
- **Beta-Bernoulli:** finite strictly positive shapes, non-negative safe-integer counts, no implicit prior; zero observations preserve the supplied prior. The model assumes a common rate and conditionally independent trials; an estimated rate is not the probability of an individual future assessment.
- **Uncertainty:** only `odyssey.bayes.update` and `odyssey.bayes.sequential-update` carry a probability, as `experimental` (uncalibrated, `candidate` model version, structured provenance record). Every other operation reports `unavailable-model` with a reason specific to its result. No aggregate mission probability is computed.
- **Bounds and cancellation:** default limits are 1,000,000 dataset items, 10,000 sequential steps and 2,000 code points per text field. Exceeding a bound is `invalid-input` with `boundedLimitApplied: true`. An `AbortSignal` yields `cancelled` with no measurement and no cache key; identity, digests and cache keys follow the primitive conventions. Cancellation is cooperative and precise (verified by `test/reasoning/cancellation-semantics.test.ts`): the signal is checked before the computation (the operation is not evaluated), polled inside bounded loops (an abort is observed at the next poll, after at most one iteration of work) and checked again after it (a result that completed after an abort is discarded). Because the computation is synchronous on the event loop, no other task — and no `setTimeout` — can run during it, so a running computation is never preempted.
- **Interpretation:** statistical operations return experimental mathematics. They emit no finding, verdict or classification, are not persisted, and take no part in mission workflows.

## Persistent hypotheses, predictions and outcomes (M3.2B)

`src/contracts/knowledge.ts`, `src/contracts/knowledge-validation.ts`, `src/harness/knowledge-workflow.ts`, `src/chandra/knowledge-records.ts` and `src/monolith/knowledge.ts` implement the persistent investigative knowledge that later statistical calibration and learning will consume. Everything is entered by an operator through one authorized workflow; no runtime proposes, evaluates, scores or learns. Details: [M3.2B specification](../milestones/M3.2B.md).

- **Hypothesis identity.** A hypothesis is created once with its proposition; its identity derives from mission, domain, question and statement, so it stays the same node across every assessment revision, re-proposing it is skipped, a materially different proposition gets a different identity, and supersession is an explicit relationship. The creation record (status `proposed`, evidence state `unknown`, no probability) is never rewritten.
- **Lifecycle ≠ evidence state ≠ probability.** `HypothesisLifecycle` (`proposed`, `under-assessment`, `reviewed`, `retired`, `superseded`) is an optional field of each assessment revision; the effective lifecycle is the latest revision's. `reviewed` does not make a proposition true, `retired` does not make it false, a supported proposition gets no number, and an experimental probability does not make an assessment verified.
- **Assessment revisions** are append-only and chained (`previousRevisionId`, monotonic `revisionNumber`, one chain per hypothesis; inconsistent chains and cycles are rejected by the rules above). Each carries the four-valued evidence state derived from its supporting and contradicting observation and role-tagged evidence references, certainty, gaps, rationale, limitations, operator attribution and either qualitative uncertainty or an operator-supplied experimental probability with a structured provenance record (`operator-judgment@1.0.0`, candidate, `calibrated: false`). An identical restatement of the current revision is skipped, not duplicated.
- **Evidence aggregation** keeps both dimensions: support and contradiction about the same proposition is `conflict`, never resolved by counting, weighting, invented percentages or preferring a model interpretation. Missing observations are gaps and leave `unknown`; they are never negative evidence. Reassessment of an admitted observation happens in a new revision; the original stays attributable.
- **Relationships** (`alternative`, `competing`, `related`, `supersedes`) are directed, reasoned records between two distinct hypotheses of one mission. Competing hypotheses are not assumed mutually exclusive or exhaustive, and hypothesis probabilities are never normalized.
- **Prediction targets** name an independently verifiable event with its evaluation population, verification criteria and temporal conditions. **Predictions** are immutable, target-bound records that keep their original probability, calculation mode, algorithm identity and version, model version, structured parameter provenance, assumptions, the evidence available at creation, temporal integrity and producing run; a later prediction for the same target is a new record. Only `experimental` predictions can be recorded.
- **Outcomes** are operator-declared (`operator-declared`; `independently-established` is refused until an independent verifier exists) and keep `verified-positive`, `verified-negative`, `unresolved`, `disputed` and `invalidated` distinct. Verified outcomes need verification evidence, method and attribution; a HAL conclusion, SAL agreement, evidence-state label, absence of evidence, unresolved investigation or a prediction is not verification. **Corrections** append a new outcome that names the record it replaces with a reason; nothing is deleted, a target keeps exactly one effective outcome (the unique chain head, enforced at write time), and `unresolved` or `disputed` never becomes a negative label.
- **Temporal integrity and eligibility.** Every prediction declares `prospective`, `retrospective` or `unknown` temporal integrity with a written basis; a timestamp alone does not establish the absence of data leakage. A prediction declared prospective cannot be recorded once any outcome exists for its target. `resolveEvaluationEligibility` reports, per prediction, whether prospective scoring and retrospective analysis are allowed and every exclusion reason (`retrospective-prediction`, `temporal-integrity-unknown`, `outcome-not-recorded`, `outcome-not-later-than-prediction`, `outcome-correction-ambiguous`, `outcome-unresolved`, `outcome-disputed`, `outcome-invalidated`) together with the outcome revision used.
- **Scoring compatibility.** `toLossDatasetItems` maps predictions and their effective outcomes to the M3.2A loss operations (`positive`, `negative`, `unresolved`); unresolved, disputed and invalidated outcomes map to `unresolved` and are excluded, never negative. No scoring job, calibration or training runs.

## Reproducibility and compatibility notes

- Canonical serialization (`serializeReasoningRecord`), canonical SHA-256 digests (`digestReasoningPayload`) and scoped stable ID helpers (`deriveObservationId`, `deriveFeatureId`, `deriveHeuristicEvaluationId`, `deriveHypothesisId`, `deriveAssessmentRevisionId`, `deriveDependencyRecordId`, `deriveReasoningResultId`) reuse `src/contracts/canonical.ts`; the M3.2B ledger adds `derivePersistentHypothesisId`, `deriveRelationshipId`, `derivePredictionTargetId`, `derivePredictionId`, `deriveOutcomeId` and `knowledgeRecordSemanticDigest` in `src/contracts/knowledge.ts`.
- `ComputationalMetadata` records `deterministic`, `inputDigest`, `cacheKey`, `durationMs`, `boundedLimitApplied` and `llmCallsUsed` (validator enforces `llmCallsUsed === 0` for deterministic evaluations). Cancellation is a `ComputationStatus` value; the former `cancelled` metadata flag was removed in M3.1A.1 so that one status system describes every reasoning computation. Run-level cancellation (`RunState`, `AbortSignal`) is unchanged.
- A `cacheKey` is permitted only for input-determined statuses (`computed`, `missing-observations`, `insufficient-evidence`, `inapplicable`, `invalid-input`). `cancelled`, `unavailable-model`, `optional-subsystem-failed`, `policy-violation` and `integrity-violation` outcomes are never cacheable.
- **Persistence (M3.1A.1):** `MonolithStore.recordReasoningRecords({ missionId, runId, records })` writes foundational records in one transaction into the additive, mission-partitioned `reasoning_records` table (canonical JSON payload, semantic content hash, immutable, first write wins) and links each referencing run in `reasoning_run_links`. Reads are `getReasoningRecord`, `listReasoningRecords` and `getReasoningNodeIndex`. Terminal runs cannot be extended. MONOLITH stores the **record** kind in `reasoning_records.node_kind` (its constraint lists record kinds); `getReasoningNodeIndex` maps it to the node kind. M3.1C corrected the writer, which had written the node kind and therefore could not persist a normalized feature. **Knowledge ledger (M3.2B):** `MonolithStore.recordKnowledgeBatch({ missionId, runId, reasoningRecords, ledgerRecords, permittedHistoricalRunIds })` writes foundational and ledger records in one transaction; ledger records go to the additive, mission-partitioned `knowledge_records` table (`record_kind` constrained to the four ledger kinds, `producing_run_id`, `target_id`, `corrects_outcome_id`, semantic `content_hash`, canonical JSON payload), first write wins (`knowledge-record-conflict`), and every permitted historical run is re-verified inside the transaction to be a terminal run of the same mission. Reads are `listKnowledgeRecords`, `getKnowledgeRecord` and `getKnowledgeLedgerIndex`.
- **Heuristic runtime identifiers (M3.1C):** an evaluation's `evaluationId` (like a math `resultId`) includes the mission and the run, while its `cacheKey` is content-only and emitted only for input-determined statuses. A computed evaluation without a verdict keeps `evidenceState: null`.
- **M2 web read-model naming note:** `src/web/inspect.ts` (`buildMissionInvestigation`) retains its existing `observations` list containing `objectType: "evidence-observation"` artifact ingestion entries for M2 backward compatibility. Proposition-level records are exposed separately by the Cognition read models (`src/web/cognition.ts`, `src/web/hypotheses.ts`); artifact observations and `ObservationRecord`s must stay distinct.
