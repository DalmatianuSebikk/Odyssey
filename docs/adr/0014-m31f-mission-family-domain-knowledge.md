# ADR 0014: Mission family, domain knowledge library and validation failure classes (M3.1F)

- **Status:** Accepted
- **Date:** 2026-12-14
- **Related:** [ADR 0011](0011-m31c-heuristic-evaluation-runtime.md), [ADR 0013](0013-m31e-domain-reasoning-producer-and-evidence-dependencies.md) (decision 4 is amended here), [REASONING](../contracts/REASONING.md), [M3.1F](../milestones/M3.1F.md)

## Context

M3.1E integrated one reasoning producer and let that producer declare the mission family, because
missions carried no family of their own. That was recorded as a temporary design. Two existing offline
domains (CVE applicability, phishing website analysis) still recorded no reasoning, every rejection of a
record set was handled identically, and the cost of the pairwise dependency derivation had not been
measured.

## Decisions

1. **Mission family is a property of the mission.** `MissionRecord.missionFamily` holds one of the four
   first-class families or is absent/null ("unspecified"). It is stored in a nullable column added by a
   guarded migration; existing rows stay null and are never reclassified. It is set only when a mission is
   created (`RunAssessmentInput.missionFamily`, `odyssey run --family`, the web conversation route).
2. **Mission family and research domain stay distinct.** The domain remains a property of each run
   (`run.pinned.domainId`); no code path derives one from the other.
3. **Producers declare applicability, never a family.** `applicableMissionFamilies` and
   `unspecifiedMissionFamily` ("evaluate" | "skip") say where a producer applies. An unspecified family is
   evaluated only when the producer opts in and the heuristic definition is family-agnostic; otherwise the
   harness step is `not-applicable` and records nothing. The M3.1C session rule is kept as the default.
4. **Domain knowledge is versioned with each producer.** `DomainHeuristicKnowledge` records identity,
   domain, required evidence, provenance and `HeuristicMaturity`. Maturity distinguishes defined,
   implemented, mathematically verified, empirically evaluated and statistically calibrated. Every
   integrated heuristic reports `implemented` with empirical evaluation and calibration as `none`: no
   reliability is claimed from synthetic development fixtures.
5. **Existing assessments are restated, not changed.** The CVE applicability and phishing producers call
   the unchanged domain assessments and map their labels to proposition verdicts; a label heuristic
   carries no numerical measurement. A missing prerequisite is a not-computed evaluation, never a
   negative result.
6. **Reasoning failures are classified.** `classifyReasoningRejection` maps a CHANDRA decision code to
   optional computation failure, record validation failure, evidence integrity conflict or mandatory policy
   violation. Rejected records are never persisted and never reach HAL or SAL. Enforcement stays with
   CHANDRA; an optional failure never blocks the run's own assessment.
7. **Dependency derivation stays exhaustive and bounded.** Measured at about 15 ms for the 500-record
   bound on the development machine, indexing is not justified (see [BENCHMARKS](../BENCHMARKS.md)).
8. **Cognition exposes this read-only.** Definitions carry their declared knowledge and maturity, the
   overview lists missions with their declared family, and demonstration definitions report no knowledge.

## Consequences

- Amends decision 4 of ADR 0013: the producer no longer declares the mission family.
- A mission without a declared family keeps working for producers that admit unspecified missions; the
  family is visible as "unspecified" and is never inferred.
- Operators declare a family when they want family-specific reasoning; nothing reclassifies history.
- Failure classes are recorded in audit metadata (`failureClass`), so an operator can tell an optional
  computation failure from an integrity or policy rejection without reading source.
- The maturity vocabulary is in place for later empirical evaluation and calibration; claiming a higher
  level will require evidence, not a code change alone.
