# ADR 0016: Persistent hypotheses, assessment revisions, prediction targets and verified outcomes (M3.2B)

- **Status:** Accepted
- **Date:** 2026-12-15
- **Related:** [M3.2B Specification](../milestones/M3.2B.md), [ADR 0010](0010-m31a1-reference-integrity-persistence-and-m31b-math-primitives.md), [ADR 0015](0015-m32a-experimental-probability-mathematics.md), [REASONING](../contracts/REASONING.md), [MONOLITH](../components/MONOLITH.md), [CHANDRA](../components/CHANDRA.md)

## Context

The reasoning layer could persist observations, features, heuristic evaluations, results, hypotheses
and assessment revisions, and the M3.2A mathematics could compute a Brier or log loss, but nothing
connected them: a hypothesis had no stable identity across revisions, no lifecycle apart from its
evidence-ish status, no representation of alternatives, and there was no prediction target, no
persistent prediction, no verified outcome and no statement of whether a prediction could be scored
prospectively. The roadmap requires that knowledge before calibration and learning, under hard
constraints: nothing is trained or calibrated, no probability is invented, unresolved and disputed
outcomes never become negatives, rejected records are never stored, and CHANDRA stays the single
policy boundary. Four questions followed. Where do ledger records live, given that
`reasoning_records.node_kind` has a CHECK constraint that cannot be extended additively? Which run
produces operator-entered records when no mission run is executing? How may a knowledge session
reference records of earlier runs that are not its ancestors? And what keeps a later correction from
silently rewriting the outcome an evaluation was based on?

## Decisions

1. **Existing contracts are extended, not replaced.** `HypothesisRecord` and
   `AssessmentRevisionRecord` remain the foundational kinds. A revision optionally carries the
   hypothesis `lifecycle` (`proposed`, `under-assessment`, `reviewed`, `retired`, `superseded`)
   and role-tagged `supportingEvidenceRefs` / `contradictingEvidenceRefs`; the effective lifecycle
   is the latest revision's. Lifecycle, evidence state and probability stay separate: reviewed is
   not true, retired is not false, supported gets no number, a probability is not verification.
2. **Hypothesis identity is the proposition.** `derivePersistentHypothesisId` hashes mission,
   domain, question and statement. Re-proposing a proposition is skipped, a different proposition
   is a different hypothesis and supersession is an explicit relationship. The creation record is
   never rewritten; changing evidence changes the head revision only.
3. **Four new ledger record kinds in an additive table.** `HypothesisRelationshipRecord`,
   `PredictionTargetRecord`, `PredictionRecord` and `VerifiedOutcomeRecord`
   (`src/contracts/knowledge.ts`) are persisted in `knowledge_records`, created with
   `CREATE TABLE IF NOT EXISTS`, instead of rebuilding `reasoning_records` to relax its CHECK
   constraint. All are immutable, first write wins, identical resubmission idempotent; their
   semantic digests exclude run, recording time and supply time.
4. **Relationships assert nothing they cannot justify.** Alternative, competing, related and
   supersedes are directed, reasoned edges between two distinct hypotheses of one mission.
   Competing is not exclusive, a set is not exhaustive, and probabilities are never normalized.
5. **Predictions are immutable, target-bound and experimental only.** Each keeps its original
   probability, calculation mode, algorithm and model version, structured provenance, assumptions,
   evidence available at creation and temporal integrity with a written basis. A later prediction
   is a new record. CHANDRA refuses `empirically-evaluated` predictions
   (`calibrated-prediction-not-available`) because nothing is calibrated.
6. **Outcomes are bound to targets, operator-declared, and corrected by appending.** The draft
   `VerifiedOutcomeRecord` bound an outcome to a prediction; a verified event is a fact about the
   target, so the record now names the target. `disputed` joins the statuses and never becomes a
   negative label. `independently-established` verification is refused
   (`independent-verification-unavailable`) until an independent verifier exists; structural
   validation is not objective truth. A correction names the record it replaces and why; nothing
   is deleted. A target keeps exactly one effective outcome — the unique correction-chain head —
   and MONOLITH refuses an outcome that would create a second head (`outcome-requires-correction`).
7. **Temporal integrity is declared, bounded and never assumed.** Prospective, retrospective or
   unknown, each with a basis. A prediction declared prospective cannot be recorded after any
   outcome for its target exists. `resolveEvaluationEligibility` reports per prediction whether
   prospective scoring and retrospective analysis are allowed, every exclusion reason, and the
   outcome revision used; `toLossDatasetItems` feeds the unchanged M3.2A loss operations with
   unresolved, disputed and invalidated outcomes excluded, never negative.
8. **A knowledge session is a real, authorized run with explicit permitted historical runs.**
   `commitKnowledge` (`src/harness/knowledge-workflow.ts`) creates a pending run with domain
   `operator-knowledge`, CHANDRA authorizes `running` and later `completed` or `failed`, the cited
   evidence is linked to it, and it becomes the parent of the next session. Both CHANDRA record-set
   validations accept `permittedHistoricalRunIds` — the terminal runs of the mission — instead of
   the ancestor lineage, and MONOLITH re-verifies each as a terminal same-mission run inside the
   transaction. Mission runs keep the ancestor-lineage rule unchanged.
9. **CHANDRA decides once per record class; MONOLITH writes both classes in one transaction.**
   `validateReasoningRecordSet` and `validateKnowledgeRecordSet` audit their decisions;
   `recordKnowledgeBatch` writes reasoning and ledger records atomically, re-checking integrity
   against the persisted index, with a `record-knowledge` fault point. A rejected submission
   stores no record and keeps its denied audit and failed session run. No second policy supervisor
   exists, and knowledge entry has no optional computation to degrade gracefully.
10. **Cognition shows what is stored and offers exactly one writer.** The Hypotheses and Learning
    views render persisted records through `buildHypothesisInspection` — lifecycle and its basis,
    revision history, both observation lists, relationships, probability provenance, eligibility
    with exclusion reasons, outcome correction history — with honest empty states and no fabricated
    score, curve or metric. The Learning view separates the implemented prediction infrastructure
    from the unimplemented training and evaluation worker. The entry form records one typed action
    per submission through the existing trust boundary; nothing is written automatically.
11. **The laboratory labels its source by invocation.** The M3.2A rule compared canonical input
    digests, so a supplied input equal to a demonstration was reported as synthetic. The label,
    parameter source and note now follow the invocation.
12. **Cancellation is stated precisely and not overstated.** The signal is checked before, inside
    and after a synchronous computation; no runtime preempts a running computation. No worker
    infrastructure is added for a guarantee the architecture does not offer.

## Consequences

- The knowledge needed by M3.2C (parameter estimation, calibration) and M3.2D (learning ledger
  extensions, parallel evaluation) persists with identities, provenance, temporal integrity,
  eligibility and the outcome revision each evaluation depends on. Nothing in M3.2B trains,
  calibrates, scores or promotes, and the ability to store predictions is not learning.
- Existing missions, runs, records and the reasoning validators are unaffected: pre-M3.2B
  revisions simply carry no lifecycle, databases open without migration, and the M0–M3.2A suites
  pass unchanged apart from the tests that encoded the superseded draft outcome contract.
- Knowledge sessions appear in mission run lists as completed or failed runs with domain
  `operator-knowledge`. They are attributable history of who recorded what, which is intended.
- A target holds one effective outcome by construction; legacy data can still surface as
  `outcome-correction-ambiguous`, which excludes rather than guesses.
- Entry is operator-only: no CLI command, no autonomous producer. Predictions remain
  operator-supplied experimental judgments and outcomes operator-declared until later milestones
  add estimation and independent verification.
- Browser verification of the real workstation found seven defects that API and text tests missed
  (unsynced select state, family fallback, idempotence under supply time, a missing effective-outcome
  rule among them). All were fixed before the checkpoint with regression tests, which again confirms
  that the workstation is verified in a browser, not only by text scanning.
