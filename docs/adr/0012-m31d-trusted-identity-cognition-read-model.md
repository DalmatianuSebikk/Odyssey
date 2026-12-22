# ADR 0012: Trusted math identity, authoritative admitted evidence and the read-only Cognition workspace (M3.1D)

- **Status:** Accepted
- **Date:** 2026-12-14
- **Related:** [ADR 0010](0010-m31a1-reference-integrity-persistence-and-m31b-math-primitives.md), [ADR 0011](0011-m31c-heuristic-evaluation-runtime.md), [ADR 0002](0002-local-web-application-and-settings.md), [REASONING](../contracts/REASONING.md), [M3.1D](../milestones/M3.1D.md)

## Context

M3.1C closed with two documented integrity limitations and no operator visibility into the
reasoning libraries. The measurement broker executed whatever primitive object a heuristic
passed to `measure`, after checking only the identity that object declared for itself. In
CHANDRA's record-set validation, an evidence entry the caller placed in `knownNodes`
overrode the entry derived from the evidence CHANDRA had itself admitted. Neither path had
a production caller — the harness never invokes the heuristic runtime, and MONOLITH's
record index holds reasoning records only — but both let a declared identity stand in for a
verified one.

Nothing let an operator see which mathematics, heuristics and reasoning records exist, what
version they are, or what state they are in. M3.1D corrects the two limitations and adds the
first Cognition workspace: a read-only view of what is implemented, what is registered and
what is stored. It adds no cybersecurity capability and no new reasoning.

## Decisions

1. **Mathematical implementations are resolved through trusted registration.**
   `HeuristicRegistry` resolves a mathematical implementation by `algorithmId` + `version`
   (`resolveMathPrimitive`, `listMathPrimitives`) and uses the same resolver for its
   dependency check at registration. The measurement broker requires a `resolveMathPrimitive`
   function: `measure` confirms that the identity is a declared dependency of the heuristic,
   resolves the registered implementation for that identity and runs *that* object. The
   object a heuristic passes contributes only its declared identity and its input; its
   `evaluate` is never called. An identity that resolves to no registered implementation
   raises `MeasurementError`, which the evaluation lifecycle reports as
   `optional-subsystem-failed`; no value is computed. This amends the M3.1C limitation "the
   broker runs the primitive object a heuristic passes".
2. **Evidence admitted to a run's scope is authoritative in CHANDRA.** In
   `validateReasoningRecordSet`, the evidence index entry is derived from the admitted
   `scopedEvidence`. A caller-supplied `knownNodes` entry for the same evidence id must
   agree with that entry on mission, producing run and content hash, and must be linked to
   the current run. Otherwise the record set is rejected with `evidence-attribution-conflict`
   and fails closed (no records, audit decision deny). The producing run and the run linkage
   decide whether a reference counts as historical and permitted, so they are not the
   caller's to declare. Entries for evidence that is not in scope keep their M3.1C
   behavior; a record that cites such evidence still fails the structural scope check
   (`evidence-not-in-scope`). This amends ADR 0011 decision 12.
3. **Cognition is a read model, not a runtime.** `src/web/cognition.ts` holds pure builders
   over MONOLITH's existing mission-partitioned queries and the heuristic registry. They
   never write, never evaluate a heuristic, never call a provider and never change how a
   mission is assessed. The registry is an optional dependency: when absent, the read model
   reports `unavailable` and invents nothing.
4. **The HTTP surface stays inside the existing trust boundary.** Four read-only routes,
   `GET /api/cognition/{overview,mathematics,heuristics,evidence}`, sit behind the same
   session token, loopback Host check, `no-store` and strict CSP as every other API route.
   There is no new mutation, no new network capability and no arbitrary code execution.
5. **Catalogue metadata is curated; mathematical content is read from the implementation.**
   Group, purpose, input conventions and limit applicability come from a static table keyed
   by algorithm id. Formula, unit, scale, assumptions, applicability conditions and
   limitations are read from the registered object, so the catalogue cannot drift from the
   implementation it describes. Demonstrations are computed on request from the registered
   implementation with a fixed synthetic context and are labeled `synthetic: true`,
   `persisted: false`.
6. **States are named honestly.** Every subsystem reports `implemented`, `available`,
   `unavailable` or `planned`. While nothing is wired into the harness, every subsystem
   reports `inMissionWorkflow: false`; a library's existence never implies participation.
   Absent records yield empty lists, not zero-valued metrics. Planned capabilities carry
   text only, no numbers.
7. **Three notions stay distinct: measurement, evidence state, probability.** A numerical
   measurement is a value with a unit. An evidence state is four-valued and is tagged with
   its semantics — `observation-aggregation` for a deterministic heuristic,
   `four-valued-logical-composition` for a composed one. No probability is produced
   anywhere; the interface says so wherever an evidence state is shown. A missing result is
   reported as missing, never as a negative result.
8. **Evidence inspection is a linear listing, not a graph engine.** Per mission, the read
   model lists stored evidence, observations, features and mathematical results with their
   recorded upstream links and checks each evidence reference with the existing validator
   through a read-only wrapper (`inspectEvidenceReferenceIntegrity`). Raw evidence content
   is never serialized; only kind, hash, size, basis and trust class.
9. **Responses are bounded.** At most 500 reasoning records per mission are inspected per
   request; a `truncated` flag reports when the bound applied.

## Consequences

- An object claiming a registered identity can no longer execute in place of the
  registered implementation (a test proves the impostor's `evaluate` is never called).
- A caller can no longer mark admitted evidence as unlinked or foreign, or substitute its
  hash, to steer reference integrity or run lineage.
- Production behavior is unchanged for existing callers: no production caller supplies
  evidence entries, and MONOLITH's write-time re-check is untouched. One M3.1C test
  fixture that listed the same evidence under two producing runs was corrected.
- Heuristic method bodies remain trusted in-process code: the registry fingerprints the
  descriptor, not the body. Unchanged, and still a stated limitation.
- Operators can now inspect the reasoning infrastructure, but nothing new computes. Real
  stores show empty record panels until a harness runtime producer exists.
- `odyssey serve` injects the demonstration registry, the only registered heuristics that
  exist. They appear as registered definitions that do not participate in mission workflows.
- New exported surface: `collectMissionIds` (`src/web/inspect.ts`),
  `inspectEvidenceReferenceIntegrity` (`src/contracts/reasoning-validation.ts`),
  `makeViewHeader` and `makeBtn` (`src/web/static/views.js`),
  `HeuristicRegistry.{resolveMathPrimitive, listMathPrimitives}`.
