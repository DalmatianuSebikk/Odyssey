# Evidence, support and finding status

**Status:** shared v0.2 requirements. The M0 evidence records (`EvidenceRecord`, `EvidenceProvenance`, `EvidenceCitation`) are implemented in `src/contracts/types.ts` and persisted by MONOLITH; proposition-level observation records are specified in [REASONING.md](REASONING.md). Other proposed records below are not implemented.

## Basis and provenance

- **Observed:** directly recorded information/behavior; synthetic observations remain explicitly synthetic.
- **Inferred:** an interpretation derived from observations, with assumptions.
- **Unknown:** available evidence cannot reliably answer the question.

Reuse shared Mission, Run, Evidence, Observation, Hypothesis, Finding, Review and Usage concepts; add only the M0-needed fields to code. Significant claims carry mission/run, domain/question/revisions, statement, basis, source references, environmental conditions, verification state, attribution and limitations. A finding concerns a supported security issue; a domain classification alone need not create a finding.

References identify original inspectable immutable/versioned material, content hash and appropriate locator (field/range, HTTP segment, image region). Preserve source identity, acquisition method, available capture time, ingestion time separately, derivation links and related-artifact ordering. Unknown provenance stays unknown. Transformations retain original references; operator changes preserve author/revision history.

Record supporting evidence, relevant contradictory evidence and missing verification requirements separately. Correct IDs and structure are necessary, not proof of relevance or support. Incomplete context and omitted prerequisites must be visible. Direct evidence need not be inflated into lengthy argumentative output.

## Independent dimensions

| Dimension | Meaning |
|---|---|
| Certainty | Strength of support under documented conditions |
| Severity | Security impact under relevant environmental assumptions |
| Exploitability | Demonstrated property violation under recorded conditions, theoretically plausible, or unknown |

An applicability match is not successful exploitation. A high heuristic score, numeric confidence or HAL–SAL agreement is not confirmation. Avoid unsupported confidence percentages; future mathematical prioritization requires evaluation.

## Preliminary certainty classifications

These are evidence assessments, separate from run states and domain labels such as affected/unaffected.

| Classification | Required meaning |
|---|---|
| Confirmed | Domain-required verification is satisfied by inspectable, reproducible proof under recorded conditions and all applicable approvals are met |
| Evidence-backed | Relevant evidence supports the bounded conclusion, but some confirmation requirements remain unsatisfied |
| Heuristic | Evaluated indicators suggest a concern; no demonstrated violation |
| Hypothesis | Proposed explanation/testable concern not yet sufficiently supported |
| Unknown | Evidence, context or semantics cannot settle the question |
| Refuted | Relevant counterevidence invalidates the stated claim under its recorded conditions |

Exact typed representation may be refined in the M0 plan; do not implement a general certainty engine.

## Transitions and review

DISCOVERY defines question-specific evidence/verification requirements; CHANDRA enforces transitions. Promotion requires structural validity, relevant supporting evidence, resolution or explicit limiting treatment of contradictions, required verification and approvals. A missing decisive requirement blocks confirmation. New counterevidence may require downgrade, unknown or refutation; preserve prior state, reason, reviewer, evidence and revision in MONOLITH rather than rewriting history.

SAL independently reviews support/reproducibility where requested; the operator supplies context, corrections and required human approval. Neither a reviewer vote nor an annotation overrides proof or policy. Record disagreements and what each reviewer actually inspected.

M0 produces explicitly mock, conditional synthetic applicability drafts, never confirmed real-world vulnerabilities or evidence of real-model intelligence. See [CVE declaration](../domains/cve-research-applicability.md), [M0 acceptance](../missions/m0-cve.md) and [ownership](OWNERSHIP.md).
