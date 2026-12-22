# plugin.ae35-knowledge-selection

Metadata-only plugin. It registers no executable third-party code. Its whole surface is a
bounded interface that the harness already owns:

```ts
// src/contracts/context-integration.ts
interface KnowledgeReferenceSourceProvider {
  selectReferences(request: KnowledgeSelectionRequest): readonly KnowledgeReferenceSource[];
}
```

## What the interface does

- Considers only installed, enabled and compatible `skill` and `knowledge-pack`
  extensions.
- Verifies each reference file against its manifest digest at selection time; a
  mismatch removes the reference.
- Filters by domain applicability and mission family, orders domain-specific references
  before general ones, then by declared priority, then by reference id.
- Never budgets. AE-35 performs budgeting and records every omission.

## What it never does

- It never executes extension code, scripts or hooks.
- It never marks reference content as trusted, as evidence or as instruction.
- It never grants a capability; activation of this plugin changes nothing a mission may do.

## Deferred

Executable third-party plugins are not supported. A future executable plugin model would
need a sandboxed runtime, a capability manifest enforced by CHANDRA at the access boundary
and an operator approval record per capability. None of that exists in this milestone.
