# ADR 0018: Cognitive parity, quality-first context, bounded calculation, reviewable knowledge and a separate evaluation foundation (M3.2B-3)

- **Status:** Accepted
- **Date:** 2026-12-16
- **Amends:** [ADR 0017](0017-m32b2-extension-catalogue-knowledge-connectivity-and-informational-mcp.md) decision 5 (SAL sees measurements, not references) and decision 8 (network synchronisation not implemented); it extends decisions 2, 3 and 6 without reversing them.
- **Related:** [M3.2B-3 Specification](../milestones/M3.2B-3.md), [CONTEXT-ECONOMY](../contracts/CONTEXT-ECONOMY.md), [EVALUATION](../contracts/EVALUATION.md), [SECURITY](../contracts/SECURITY.md), [AE-35](../components/AE-35.md), [SAL](../components/SAL.md), [CHANDRA](../components/CHANDRA.md)

## Context

M3.2B-2 made every cognitive subsystem inspectable and left honest disconnections on
record. An audit of the actual call sites (M3.2B-3 specification, section 2) confirmed that
several of them degraded practical use rather than protecting it: SAL was denied all reviewed
knowledge by a prompt filter; the default budget admitted one reference and omitted the rest
whole; Markdown documents were selected as whole files or not at all; thirteen statistical
operations had no authorized caller; operator-supplied packages stayed pending forever with no
way to approve them; knowledge could not be synchronized; and no evaluation existed that could
say whether any of this helps.

Four principles follow and are recorded in [ARCHITECTURE](../ARCHITECTURE.md): **cognitive
parity** (HAL and SAL get equivalent access to applicable authorized capabilities; independence
comes from separate responsibilities and context construction, not deprivation), **quality-first
context management** (correctness, relevance and evidence completeness outrank token economy),
**functional connectivity** (existing, registered, visible and actually participating are
different states) and **empirical effectiveness** (implemented, connected, referenced and measured
are different claims).

## Decisions

1. **Cognitive parity replaces knowledge deprivation.** HAL and SAL each compile their own
   context from the same authorized sources: admitted evidence, validated deterministic results,
   reviewed references, approved informational responses, bounded historical context, dependency
   summaries and requested calculation results. Each consumer has its own profile, budget and
   selection record. Independence rests on three facts that remain true: SAL receives no HAL
   output (it runs before HAL), the informational read for a run and question is shared but
   selected independently, and nothing is exchanged between the two contexts. This is an
   **independent interpretation**, not a blind review of a HAL draft; no draft-review or
   reconciliation workflow exists and M3.5 (independent SAL reasoning) is untouched.

2. **Context budgets are configurable and quality-first.** Four documented profiles (economy,
   balanced, research, deep review) plus custom allocations exist per consumer; without a profile
   the historical limits apply unchanged, so no existing configuration changes silently.
   Discretionary allocations (knowledge, mathematical, informational, historical, dependencies)
   never displace mandatory instructions or required admitted evidence. A provider context window
   is used only when the operator declares it; otherwise a documented conservative fallback
   applies and is labelled as such — never as a verified model limit. Estimated units
   (`utf8-bytes-div4-ceil-v1`) and provider-reported tokens stay separate.

3. **Knowledge is retrieved by section, deterministically.** Reviewed Markdown is indexed by
   heading hierarchy with section identity, parent document, source revision, content hash and
   line range. A document is included whole when it fits; otherwise its sections are ranked by
   documented integer points (ordering only, not probabilities), and a section larger than the
   allowance is subdivided at paragraph or line boundaries with its heading path and limitations
   repeated. No line is silently truncated; every omission carries a reason. Complementary and
   contradictory references are both kept with attribution.

4. **A bounded calculation interface exposes the trusted registry.** Any of the 27 registered
   operations can be requested explicitly by an operator or a dataset; the registered
   implementation is resolved by identity and version, bounded, validated by CHANDRA and persisted
   by MONOLITH as a run-scoped reasoning record. Statistical operations remain experimental and
   require an explicit parameter origin. Nothing assigns probabilities to cybersecurity
   conclusions, nothing is calibrated, and the model never selects or executes an operation.

5. **Historical context is interpretation, never evidence.** Earlier hypotheses, assessments,
   relationships and predictions of the same mission may enter a context under their original
   attribution and an explicit authority label. Outcomes of the question being assessed are
   withheld whatever label their target carries, so no evaluation is contaminated; disputed and
   operator-declared outcomes stay labelled as such. Retrieval is not statistical learning.

6. **Dependency summaries are provenance overlap.** A concise summary may enter a context; it
   states duplicates, shared sources and truncation and never a coefficient or an independence
   claim.

7. **Approval is an explicit, hash-bound operator decision.** An operator review decision is bound
   to the exact manifest hash; a changed manifest or source revision ends the approval and, for an
   enabled package, withdraws activation. Content whose source is an operator — including
   everything produced by remote synchronization — is pending until an operator approves it and
   can never approve itself. Reviewed exclusions stand.

8. **Remote synchronization is pinned, staged and separately authorized.** A pin names an exact
   https base URL, a full commit digest and the expected inventory with hashes and sizes. Each
   request is authorized by CHANDRA under a dedicated capability and egress policy for an existing
   mission; `network.fetch` and `package.install` remain forbidden. Files are verified before they
   replace an installed package, the previous package is preserved on any failure, and nothing
   downloaded is executed. Content arrives as operator-supplied and pending (decision 7).

9. **Lifecycle states are derived from records.** For knowledge (installed, verified, approved,
   enabled, selected, included, referenced) and mathematics (registered, accessible, computed,
   persisted, included, referenced) a state is shown only when a persisted record supports it; the
   informational MCP view likewise separates configured, authorized, connected, invoked, response
   received, context included, referenced and failed. A verbatim mention in model output is a fact
   about text, never evidence of correct interpretation. Cybermes remains excluded: its knowledge
   is reachable only through an operational tool surface Odyssey refuses to invoke.

10. **Evaluation is separate from mission execution.** A reproducible evaluation runs labeled
    offline datasets through conditions A–E in its own store, never in operator missions. Labels
    are read only by the scorer; the model receives neither expected labels nor scoring keys.
    Mock execution is the default and is labelled a mechanics check; paid provider calls need an
    explicit confirmation flag. No result trains, calibrates or promotes anything, and public
    benchmark data may be in a model's training data.

## Consequences

- HAL and SAL contexts now differ by configuration rather than by deprivation; both snapshots are
  persisted with their consumer, profile and requested-versus-effective allocations.
- Relevant sections of previously oversized documents enter real serialized requests, and the
  omissions say why anything else was left out.
- The Connectivity workspace shows section, historical, dependency, calculation and MCP
  participation per consumer against persisted records; its acceptance rows still report
  `empiricallyEvaluated: false`, because integration tests are not measurements of reasoning.
- More context can be sent per request; the cost is visible in the Configuration workspace
  (estimated and, where reported, provider tokens) and remains the operator's choice.
- Deferred: SAL review of a HAL draft and reconciliation (M3.5), parameter estimation and
  calibration (M3.2C), the learning plane (M3.2D), utility-based prioritisation beyond section
  ranking (M3.4), executable or tool-calling plugins, operator annotations as a persisted record,
  a held-out evaluation split and any live-provider evaluation.
