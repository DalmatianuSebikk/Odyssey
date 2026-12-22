# Source-code security audit

Map entry points, authorization boundaries, data origins, transformations and sensitive sinks. Follow real call paths and configuration; pattern matches only create hypotheses. Identify the reachable input, actual guard, control flow and security consequence. Review the exact build/commit, patch and dependent callers. Check alternate paths, validation order, canonicalization, and framework protections before deciding.

Use approved offline source or analysis tools with versioned inputs; preserve file/line or symbol evidence and distinguish tool output from independently verified behavior. Compare vulnerable and fixed revisions using authorized local fixtures, include negative controls, and report missing prerequisites. A suspicious sink without a supported path remains unresolved.
