# ADR 0007: M2 domain generalization — locator syntaxes, question prerequisites and operator read models

- **Status:** Accepted (implemented and verified offline with synthetic fixtures; real-model evaluation of the new domains pending)
- **Date:** 2026-12-12
- **Related:** [DISCOVERY](../components/DISCOVERY.md), [DCS](../domains/DCS.md), [phishing domain](../domains/phishing-website-analysis.md), [code-review mission](../missions/code-review.md), [EVIDENCE](../contracts/EVIDENCE.md), [CHANDRA](../components/CHANDRA.md), [ADR 0004](0004-m0-cve-contracts-and-version-semantics.md), [ADR 0005](0005-m0-harness-core-components-and-evidence-linking.md)

## Context

M0 shipped one domain (`cve-research-applicability`) that cites with JSON Pointers into JSON artifacts and classified representations only after a strict UTF-8 text read. M2 requires offline phishing and source-code review fixtures that exercise related artifacts, per-question prerequisites and unsupported modalities (screenshots, other languages), without a universal verdict scale, silent image-to-text substitution, or coupling `MONOLITH`, `CHANDRA`, `AE-35`, `HAL`, `harness` or `CLI` to any domain. Operators also reported that raw hashes, JSON Pointers and internal parameters are unusable as the default result output.

## Decisions

1. **Locator syntax is a declaration property.** `DcsDeclaration.locatorSyntax` is `"json-pointer" | "line-range"`; `EvidenceCitation.locator` and `ValidationIssue.locator` are `EvidenceLocator`. CHANDRA validates syntax and resolution through one shared function (`validateEvidenceLocator` in `src/contracts/locators.ts`), so no policy code knows a domain.
2. **One owner for question prerequisites.** `DcsQuestionSpec.requiredEvidenceRoles?` overrides the declaration-level roles; `resolveQuestionRequiredRoles` (shared contracts) is the single resolver used by DISCOVERY classification, AE-35 context compilation and harness framing.
3. **Classify before read.** The harness classifies a selected representation before reading it. Unsupported representations are still authorized, size-limited and hashed, but read as uninterpreted bytes (`readAuthorizedFixture({ textRequired: false })`), never decoded or summarized. Whether an unsupported required representation fails the run or becomes an explicit `inconclusive` answer is a domain decision expressed through `requiredByQuestion`.
4. **Shared DISCOVERY helpers, no cross-domain imports.** `src/discovery/shared/` provides strict JSON field readers (every declared key required, nothing defaulted), declaration-driven pin resolution and classification, exact citation-set comparison, safety-claim detection and the mock-draft builder. Each domain module imports only contracts and `shared/`.
5. **Two new synthetic-milestone domains.** `phishing-website-analysis@0.1` (JSON Pointer locators; never declares a website safe; screenshots are an unsupported modality) and `source-code-review@0.1` (line-range locators; `py-line-guard-v1` is a declared line-level heuristic with certainty at most `heuristic`; nothing is executed, built or installed). Registration is static and grants no execution permission.
6. **Operator read models are a separate layer.** `src/views/` builds domain-independent run summaries and mission evidence graphs (mission → run → artifact/uninterpreted → claim, with supports/contradicts edges) from persisted state only. The CLI prints the readable summary by default and the legacy technical detail with `--verbose`; `odyssey graph` exposes the graph as text or JSON.

## Consequences

- A new domain reuses the complete pipeline; only a declaration, parsers, assessment and support validator are added.
- Unparseable JSON evidence now yields an invalid-locator issue instead of being skipped (stricter CHANDRA validation).
- Line-range citations depend on exact file formatting; fixtures are pinned, and the heuristics cannot prove safety — they only report what lines show.
- One locator syntax per domain; mixed-syntax citations and richer inter-artifact relationships remain unresolved until a fixture requires them.
- Real-model behaviour on the new domains is unmeasured; only the offline mock path is verified.
