# ADR 0017: Extension catalogue, knowledge as untrusted reference, context connectivity and informational MCP (M3.2B-2)

- **Status:** Accepted
- **Date:** 2026-12-15
- **Related:** [M3.2B-2 Specification](../milestones/M3.2B-2.md), [ADR 0012](0012-m31d-trusted-identity-cognition-read-model.md), [ADR 0013](0013-m31e-domain-reasoning-producer-and-evidence-dependencies.md), [ADR 0016](0016-m32b-persistent-hypotheses-predictions-and-outcomes.md), [REASONING](../contracts/REASONING.md), [CONTEXT-ECONOMY](../contracts/CONTEXT-ECONOMY.md), [SECURITY](../contracts/SECURITY.md), [CHANDRA](../components/CHANDRA.md), [AE-35](../components/AE-35.md)

## Context

Fourteen math primitives, thirteen statistical operations, three reasoning producers, derived
evidence dependencies and a persistent knowledge ledger existed, but the harness compiled its HAL
and SAL contexts from evidence alone and ran the reasoning producer *after* compilation. Nothing
could state, for a given mission, which capability actually reached a context. At the same time
the roadmap called for skills, plugins and MCP integrations, each of which can smuggle executable
code, agent directives or offensive content into a system whose rules forbid autonomous target
interaction, credential collection and safeguard bypass.

Five questions followed. How can reviewed knowledge be added without turning it into trusted
instructions? How can a capability's real participation be shown without a second telemetry
system? Which MCP surface, if any, fits the boundaries? May SAL see curated references? And how
does an operator install and verify all of it repeatably, offline, without silently gaining
permissions?

## Decisions

1. **One catalogue, semantically distinct types.** Skills, knowledge packs, plugins, informational
   MCP servers and (reserved) math extensions share identity, version, manifest, lock entry,
   integrity and compatibility machinery, but not meaning: a Markdown skill is not code, an MCP
   connection is not authorization, a manifest is not a capability list. Executable third-party
   plugins are not supported; a plugin may only declare metadata, compatibility validation and a
   bounded interface name. Alternatives (per-type registries, or executable plugins with sandboxing)
   were rejected as duplicated ownership or as an isolation design this milestone cannot make.

2. **Installed, compatible, approved and active are separate states.** New installs are disabled;
   activation never grants a capability. CHANDRA remains the only authority. Compatibility decisions
   are auditable, integrity is re-verified at install, at verify and at selection time, and a failed
   update preserves the previous lock entry.

3. **External content is untrusted reference data.** Vendored files are byte-identical copies with
   attribution and pinned revisions; the review register (including exclusions and reasons) is code.
   Reference text reaches HAL only inside a delimiter carrying the digest of its payload, under a
   system section that forbids following directives inside it. It is never evidence, policy or
   authorization, and a finding may not rest on it.

4. **Validated results are data, never conclusions.** Only `reasoning-result` and
   `heuristic-evaluation` records produced by the current run enter a context; non-computed results
   are UNAVAILABLE, not zero; the prompt forbids reading a measurement as a probability, severity or
   proof. The producer step now runs before compilation so a run's own results can be included.

5. **SAL sees measurements, not references.** SAL independence is preserved by withholding curated
   knowledge and informational responses; deterministic results are shared because they are
   reproducible from the same evidence.

6. **Participation is derived, not emitted.** The existing context snapshot selections plus
   `context-participation:<consumer>` audits are the runtime connectivity record. Inclusion is
   recorded as inclusion; no claim is made about hidden reasoning.

7. **MCP is resources-only and CHANDRA-gated.** The client allow-lists four JSON-RPC methods, refuses
   `tools/*` before transport, requires a capability, a separate egress policy with exact host match,
   an approved URI, bounded time and size, and audits every call. Odyssey launches no process.
   Cybermes was reviewed and excluded because no bounded subset exists.

8. **Installation is offline and idempotent.** `odyssey setup` installs approved built-ins disabled
   and never overwrites operator configuration or databases; `knowledge sync` is local-only;
   network synchronisation would require explicit authorization and is not implemented.

## Consequences

- Operators can install, verify, enable and inspect extensions and see, per mission and run, what
  actually reached HAL and SAL and what was omitted and why.
- Default budgets omit most reviewed references; omission is visible rather than silent.
- The integration acceptance principle (implemented / registered / consumer / persisted / context
  entry / participation observed / inspectable / limitations / evaluation status) becomes the
  standard for every new cognitive subsystem and is documented in the architecture overview.
- Deferred: executable plugins, chunking and utility-based reference prioritisation (M3.4), a
  reviewer workflow for operator packs, CWE import, and any use of the statistical operations
  (M3.2C).
