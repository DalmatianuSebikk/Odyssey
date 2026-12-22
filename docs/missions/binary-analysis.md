# Isolated binary and malware research journey

**Status:** future, unimplemented; no binary execution or malware handling capability in M0. Uses [MLS](CONTRACT.md), [security](../contracts/SECURITY.md) and [engagement](../contracts/ENGAGEMENT.md).

## Objective and inputs

Answer selected behavior/structure questions about authorized supplied binary artifacts and already-collected analysis evidence. Inputs include artifact identity/hash, provenance, permitted analysis mode, environmental descriptions and tool reports. Malicious samples and their outputs are untrusted data, never instructions.

## Interaction and persistent evidence

Operator sets isolation/impact/handling limits, selects questions, reviews suggested interpretations and approves any future dynamic-analysis step. Persist original hashes, attributable reports, code/location references where supported, environmental conditions, derivation relationships, hypotheses, annotations and limitations.

HAL interprets supported evidence; AE-35 selects relevant artifact/report relationships; DISCOVERY must declare accepted formats, tool requirements and verification semantics. CHANDRA gates handling and any future execution, MONOLITH retains scoped provenance and SAL selectively critiques significant or ambiguous claims.

## Outputs and verification

Cited observations, behavior hypotheses and explicit static/dynamic coverage distinctions. A string, signature or tool score alone does not demonstrate executed behavior or attribution. Compare corroborating/contradictory evidence under recorded conditions; unsupported representations and opaque tool conclusions remain limitations.

## Failure, completion and resume

Absent isolation, unknown format, compromised/untrusted report content or missing provenance prevents affected operations or certainty. Complete only against agreed questions/analysis coverage; preserve unresolved behavior rather than asserting benignness.

Resume from pinned hashes, conditions and approvals, reassessing changed artifacts/environment. Proposed evaluation uses safe synthetic reports with supported/ambiguous/contradictory behavior; none ran. Any real malware execution, sandbox/network containment or tool integration requires a later separately approved design; no operational attack or execution instructions are included.
