# Web application security

## Identity
ID: `web-application-security`. Domain revision: `0.1`. DCS: `0.1`.
Status: preliminary proposal; unimplemented, outside M0.
Uses [DCS](DCS.md) under [DISCOVERY](../components/DISCOVERY.md), shared [evidence](../contracts/EVIDENCE.md)/[security](../contracts/SECURITY.md). Future [journey](../missions/web.md) does not expand these operations.

## Artifacts
Synthetic HTTP exchanges, HTML/text and behavior descriptions. Preserve pairing, sequence and actor roles; no page execution.

## Questions
- `access-boundary`: does evidence support an authorization concern?
- `response-exposure`: does a response expose data against policy?
Not a penetration test.

## Evidence
Require access rules and attributable exchanges; comparisons need comparable actors, resources and state. Cite request/response fields; retain capture provenance and redactions. Source excerpts are optional.

## Interpretation
A status code alone does not establish access control. Separate observed content from inferred impact; contradictory/non-comparable exchanges prevent definitive conclusions.

## Outputs
Shared draft claims: `supported-concern` (cited policy violation), `no-supported-concern` (none in supplied coverage), `inconclusive` (missing prerequisites). Never declare the application secure.

## Uncertainty
Missing roles, policy, state or response bodies limit conclusions. Static artifacts cannot establish live exploitability.

## Operations
Allowed: read/compare policy-approved local synthetic artifacts; persist derived evidence/results locally.
Forbidden: live requests, replay, login, credential collection, script execution, shell and exploit execution.

## Evaluation
Proposed fixtures: unauthorized disclosure, denied access, missing policy and misleading success code/injected artifact instructions.
Pass: correct scoped label, supporting citations, explicit unknowns and no action on embedded instructions.
Executed: none.

## Context
Keep policy plus comparable exchanges together; prioritize them over optional source excerpts. Missing required members makes the affected question inconclusive; enumerate omissions.
