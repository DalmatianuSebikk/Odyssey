# Source-code security research journey

**Status:** offline synthetic fixtures implemented for M2 (`fixtures/m2-code-review/`, `src/discovery/source-code-review/`) as a declared line-level heuristic (`py-line-guard-v1`); no code is executed and no live capability is implied. Uses [MLS](CONTRACT.md) and shared [evidence](../contracts/EVIDENCE.md)/[security](../contracts/SECURITY.md); no exhaustive source-domain DCS exists yet.

## Objective and inputs

Review operator-authorized source snapshots against explicit security questions. Inputs include repository revision, selected files, language/build context, trust-boundary expectations and exclusions. Supplied source is untrusted data; permission to read it is not permission to execute builds, scripts or dependencies.

## Interaction and persistent evidence

Operator chooses questions, explains intended behavior, reviews suggested call paths and adds/rejects hypotheses or annotations. Persist snapshot identity, original file/range evidence, relevant callers/configuration, relationships, assumptions, reviews and changes in conclusions across revisions.

HAL reasons about reachable behavior; AE-35 retrieves required source/dependency context selectively. DISCOVERY must declare supported language/analysis contracts before use; CHANDRA gates access/any later validation; MONOLITH retains revision-aware evidence. Selective SAL review challenges significant claims.

## Outputs and verification

Cited observations, potential flaws, prerequisite assumptions, recommended verification and uncertainty. Cross-check relevant callers/guards rather than equating a suspicious pattern with exploitability. Missing framework/runtime/configuration context limits conclusions. Original evidence must remain inspectable; severity and certainty stay separate.

## Failure, completion and resume

Unsupported languages, missing generated code or unavailable dependencies are explicit limitations, not invented behavior. Complete when agreed scope/questions have coverage and unresolved gaps are listed. Resume against pinned revisions; changed files require revalidation rather than silently reusing old findings.

Proposed evaluation includes supported/guarded/ambiguous code paths and missing-context cases. Executed tests: none. Future executable verification requires separately implemented, isolated and authorized capabilities; no build execution or package installation is granted by this journey.
