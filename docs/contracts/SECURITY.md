# Security boundaries

**Status:** M0 offline path/capability/isolation controls and M1 opt-in provider egress controls (`provider.inference`, host/scheme/data-class gating) are implemented in `src/chandra/` and tested offline ([ADR 0005](../adr/0005-m0-harness-core-components-and-evidence-linking.md), [ADR 0006](../adr/0006-m1-provider-adapters-egress-and-conversations.md)). M3.2B-3 adds a dedicated remote-synchronization egress policy, hash-bound operator review and the evaluation separation ([ADR 0018](../adr/0018-m32b3-cognitive-parity-quality-first-context-and-evaluation-foundation.md)). Detailed future AI-security research and M3 browser controls remain deferred.

## Ownership and enforcement

CHANDRA owns policy, authorization and restrictions. Actual path/storage/adapter boundaries enforce decisions before access or execution, with OS/sandbox/network mechanisms when future capabilities require them. Models may identify suspicious information but safety must survive their failure to do so. Prompts and post-hoc monitoring are not enforcement.

AE-35 preserves source/revision, trust class and instruction/evidence provenance. MONOLITH owns integrity, attributed history and scoped storage implementing mission-isolation decisions. DISCOVERY owns reviewed capability metadata/requirements. HAL/SAL interpret suspicious data; neither can grant permissions.

## Trust boundaries

| Boundary / threat | Required behavior |
|---|---|
| Operator/policy vs artifacts | Only authorized configuration supplies operational instructions; webpages, documents, fixtures and quoted text remain data, including embedded instructions |
| Context / prompt injection | Separate reviewed instructions from untrusted evidence, preserve locators and omissions; do not elevate retrieved text to policy |
| Persistent knowledge / poisoning | Stored assertions retain source, basis, revision and verification state; persistence or later retrieval never makes them trusted instructions |
| Tool/MCP outputs / compromise | Treat returned content as untrusted evidence; registration is not trust or execution permission; capabilities cannot expand scope, privileges or limits |
| Remote knowledge synchronization | Explicit version-pinned pin over https; every request is authorized by CHANDRA under a dedicated egress policy for an existing mission and audited before it is sent; staged download verified against the exact inventory and hashes; nothing downloaded is executed; the package lands disabled and pending an operator review; the previous package is restored on failure |
| Operator review / self-approval | Operator-supplied content is pending until an explicit attributable operator decision exists for the exact manifest hash; a package cannot approve itself, approval grants no execution permission and a changed manifest ends the approval |
| Evaluation datasets / label leakage | Labels are read only by the scorer and never enter a prompt, a request record or a model-visible field; evaluation runs in a separate store, never in operator missions; provider calls only after explicit confirmation |
| Mission boundaries | Scope reads, searches, citations, annotations, context, writes and resume to authorized mission; reject foreign references and avoid disclosing foreign content through errors |
| Model/provider egress | Do not send sensitive data to providers; M0 uses a local mock only, M1 synthetic non-sensitive data with explicit opt-in |
| Local browser/server (M3) | Bind loopback only; validate host/origin and protect state-changing requests; local binding alone is not authorization |

Conflicting instructions, agent manipulation and operational errors cannot override deterministic policy. Relevant suspicious-content observations may be retained, but do not execute their instructions. Future security-awareness research includes malicious documents, manipulated outputs, compromised MCPs, poisoned memory and disclosure threats; this list does not authorize implementation now.

## M0 boundary

Offline synthetic allowlisted reads; canonicalize/validate paths at actual access, including escape/symlink cases. Deny unknown capabilities. Fixture inputs are immutable; local evidence/output persistence is separately permitted. No product arbitrary shell, subprocess, network, external targets, live scanning, exploit execution, credential collection or automatic installation. M3.2B-3 adds no shell, exploit, credential, target-interaction or automatic-execution capability: remote synchronization transfers pinned informational files only, and the calculation interface runs registered pure functions over supplied data.

Fail closed on authorization or unsupported capability, audit the reason and never attempt circumvention. Preserve policy/data-integrity checks when optimizing context. Tests cover prompt-like artifact data, unauthorized/inaccessible paths, mission isolation, invalid references, output errors and failure/cancellation boundaries. See [engagement](ENGAGEMENT.md), [ownership](OWNERSHIP.md) and [M0 cases](../missions/m0-cve.md).
