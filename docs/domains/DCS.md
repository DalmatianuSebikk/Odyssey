# Domain Capability Specification (DCS)

**Status:** contract v0.1; static declarations implemented for CVE applicability (M0, `src/discovery/cve-applicability/`), phishing website analysis and source-code review (M2, `src/discovery/{phishing,source-code-review}/`); other domains remain documentation-only proposals. M0–M2 remain offline, synthetic and read-only. A declaration now states its `locatorSyntax` (`json-pointer` or `line-range`) and may set per-question `requiredEvidenceRoles`. [DISCOVERY](../components/DISCOVERY.md) owns this domain boundary within [architecture v0.2](../ARCHITECTURE.md).

## Minimal declaration

A DCS is a concise, reviewed declaration, not executable configuration, a tool plugin or a new service. Use the [template](TEMPLATE.md); load only the selected domain and relevant question. Every declaration supplies these ten sections:

| Section | Required content |
|---|---|
| Identity | Stable domain ID, domain revision, DCS version, proposed/implemented status and milestone boundary. |
| Artifacts | Accepted kinds/media, meaningful relationships and unsupported representations. |
| Questions | Stable question IDs, intended decisions and explicit non-goals. |
| Evidence | Required/optional evidence roles, provenance and citation granularity. |
| Interpretation | Domain rules and prerequisites; explain how conflicts or missing evidence affect conclusions. |
| Outputs | Question-specific labels and their meaning, expressed through shared draft claims. |
| Uncertainty | Known limitations and conditions requiring an unknown/inconclusive result. |
| Operations | Explicit allowed and forbidden operations; undeclared operations are denied. |
| Evaluation | Representative proposed fixtures and observable pass/fail criteria; distinguish planned from executed tests. |
| Context | AE-35 required evidence groups, selection priority and omission behavior. |

Domain revisions identify changed declarations; breaking meaning requires a new revision. DCS versions identify the shared contract. Runs must pin both, never silently reinterpret past results.

## Shared boundary

The proposed logical input is a mission/run, pinned domain declaration, question ID and mission-scoped evidence references. Unsupported questions/revisions produce explicit errors, not guessed capabilities. Unsupported artifact representations are recorded as unavailable and cannot support claims; questions requiring them report an explicit unsupported-input error. Other questions may remain assessable. Processing errors are distinct from assessment labels. Wire schemas and code signatures remain for the M0 plan.

Reuse the [shared evidence/claim records](../contracts/EVIDENCE.md), not a parallel result hierarchy. Add domain/question identity and a question-specific label only where defined. Labels are domain-owned answers, not the shared certainty classifications, universal severity scores or run states. A run pins declaration revisions and effective settings and retains omissions/limitations under [run lifecycle](../contracts/RUN-LIFECYCLE.md).

Specify domain-appropriate locators, evidence-role relationships and required ordering; shared provenance/inspectability rules belong in [EVIDENCE](../contracts/EVIDENCE.md). Domain fixtures must exercise those requirements, including unavailable representations.

## Component relationships

Use [OWNERSHIP](../contracts/OWNERSHIP.md) and [DISCOVERY interfaces](../components/DISCOVERY.md#required-interfaces) for component authority. AE-35 compiles selected rules and required evidence groups for HAL/SAL; MONOLITH retains pinned sources/results; CHANDRA gates access and transitions. Domain requirements do not grant permission. [Security](../contracts/SECURITY.md) separates reviewed rules from untrusted artifacts and tool outputs; [context economy](../contracts/CONTEXT-ECONOMY.md) governs expansion and omissions.

[Mission specifications](../missions/CONTRACT.md) define operator journeys; do not embed a generic workflow engine in a DCS.

## Assumptions and open questions

- Assumption: the three [preliminary specifications](#representative-domains) fit shared evidence/claim envelopes; this is a design exercise, not demonstrated compatibility.
- Open for M0 planning: exact locator/relationship representation, typed label validation and declaration compatibility checks. Run authority is resolved by CHANDRA and application composition in OWNERSHIP; exact code interfaces remain to be planned. Keep these small, not a general schema language.
- Future extension only when fixtures demand it: multimodal provider support, temporal evidence chains, executable domain validators or new evidence representations. Unsupported modalities must fail explicitly; text summaries cannot silently replace images.
- Rejected for the baseline: dynamic loading, capability negotiation, inheritance, generic workflow engines and unrestricted extension bags. A static declaration plus proposed adapters suffices; future MCP/skill registration is described in DISCOVERY, not implemented here.

## Representative domains

- [Web application security](web-application-security.md)
- [CVE research and applicability](cve-research-applicability.md)
- [Phishing website analysis](phishing-website-analysis.md)

All three are preliminary proposed contracts. Only synthetic CVE applicability is eligible for M0; the [roadmap](../ROADMAP.md) remains authoritative.
