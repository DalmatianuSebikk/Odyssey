# ADR 0096 — Advisory search by keyword and by package

Amends [ADR 0072](0072-operational-chat-and-public-advisories.md). Accepted 24 December 2026 on the operator's decision, in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), row "Knowledge": allow keyword and product searches on the advisory endpoints for operator-started missions.

## Context

The public advisory route admitted one shape: an exact public CVE identifier at the fixed NVD and OSV record endpoints. A model that had found a product and a version could not ask for its advisories without already knowing an identifier.

## Decision

- **A second tool, `odyssey_advisory_search`.** It takes `kind: "keyword"` with a query of 2 to 160 characters, or `kind: "product"` with a package name and an ecosystem (npm, PyPI, Go, crates.io, Maven, RubyGems, NuGet, Packagist, Hex, Pub, ConanCenter, Debian, Alpine). The description tells the model to send a product or package name, never response content.
- **The same fixed hosts.** A keyword search is `GET https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=…&resultsPerPage=20`. A package search is `POST https://api.osv.dev/v1/query` with the package name and ecosystem as its body: OSV answers `GET` on that path with 405, so the read is expressed as a search body. It changes nothing.
- **CHANDRA.** A new data class, `public-advisory-keyword`, with its own shape rule: only the NVD search form or the OSV query endpoint are admitted (`public-advisory-endpoint-denied` otherwise). The exact-identifier rule is unchanged, and the two classes cannot use each other's endpoints. The request's method, URL and body must equal the pinned plan.
- **The grant is the authorization.** The tool's permission mode authorizes a search. The operator's wording is not a gate. On the workstation the tool defaults to `ask`, like the exact lookup, so each search is approved per call unless the panel grants it for the session.
- **Offline, it is not offered.** `definitions()` requires the online route and the fingerprint carries it. Results are not cached. They are public data; whether an advisory applies is not verified.
- **Boundary.** The query is a name the operator or the model wrote, bounded by pattern and audited. No response content leaves the machine through this route.

## Consequences

The old explicit-identifier and research-wording rule now applies only to `odyssey_cve_lookup`. An automatic search from inside a survey's steps, for technologies observed on a target, was not built: searches today happen in mission chat.

Validation: `bun check` (607 files); `bun test` (2,211 passed across 222 files), including the request builder, the shape rule, an online search audited with its exact URL, method and body, and the offline refusal. The OSV `GET` answer of 405 was observed on the live endpoint.

[ADR 0097](0097-chat-turn-completes-on-its-terminal-frame.md) · [Code map](../CODEMAP.md)
