# Knowledge and extension content

First-party content is licensed under the project [Apache-2.0 license](../LICENSE). Native manifests retain their original licence metadata and pins; the separate, explicitly licensed upstream references retain their own terms.

The v0.1 MVP catalogue incorporates the P0, P1 and P2 reviewed method packs. Everything under this directory is data. Odyssey reads it, hashes it and selects from it;
it never executes anything here.

| Path | Type | Content |
|---|---|---|
| `native/odyssey-native-knowledge/` | knowledge pack | Odyssey-authored review discipline (heuristic, non-authoritative) |
| `reviewed/<name>/` | skill (Markdown) | Third-party reference files vendored verbatim at a pinned revision, with licence text and `ATTRIBUTION.md` |
| `reviewed/cwe-weakness-reference/` | skill (Markdown) | Bounded, generated extract of the MITRE CWE List (42 of 956 entries) under the MITRE terms of use reproduced in `NOTICE.md`; regenerate with `scripts/import-cwe-reference.ts` |
| `packs/reviewed-defensive-security/` | knowledge pack | Dependency-only bundle of the reviewed skills |
| `packs/odyssey-web-assessment/` | knowledge pack | Odyssey-authored read-only web assessment method in nine short notes: reconnaissance, TLS and header posture, sessions, access control, injection, SSRF, client-side issues, API structure and version/CVE triage (heuristic, non-authoritative) |
| `packs/odyssey-operational-methods/` | knowledge pack | First-party assessment planning, isolated analysis, investigation correlation, OSINT source evaluation and vulnerability validation |
| `packs/odyssey-extended-analysis/` | knowledge pack | Local fuzzing/crash triage, static suspicious artifacts, cloud/IAM evidence, network/directory evidence and mobile artifact review |
| `packs/odyssey-specialist-analysis/` | knowledge pack | Source-code audit, CVE applicability and patch research, digital forensics, binary/firmware and API authorization review |
| `packs/odyssey-defensive-web-baseline/` | knowledge pack | Odyssey-authored web hardening baseline, scanner alert triage and threat-model checklist (heuristic, non-authoritative) |
| `plugins/ae35-knowledge-selection/` | plugin | Metadata-only registration of a bounded interface Odyssey implements itself |
| `mcp/odyssey-informational-fixture/` | MCP server | Synthetic informational resource fixture and its configuration (`mcp.json`) |
| `licenses/` | — | Copies of the licence texts of imported content |

Each directory carries a `manifest.json` (`extensionId`, type, version, required Odyssey
interface version, source repository and pinned revision, file inventory with SHA-256
digests, references, licence, review status, applicability, execution mode). The
inventory covers every file except the manifest itself; any other file in the directory
makes the extension fail verification.

Applicability is declared twice: on the extension (`applicability.domains`, mission families) and,
optionally, per reference (`references[].domains`) when one file is only meaningful for one domain.
A reference applies to a mission when both its own scope and its extension's scope include the
domain. Applicable references are selected for HAL and for SAL independently, each under its own
context budget. Without a context profile the legacy order applies: domain-specific first, then
`priority` (lower first), then reference id, whole files only, within the remaining soft budget.

Under a context profile (economy, balanced, research, deep review or custom; see
`docs/components/AE-35.md`) AE-35 indexes each Markdown file into heading-delimited sections.
A document is included whole when it fits the knowledge allocation; otherwise its sections are
ranked with documented integer ranking points (domain match, mission family, priority, explicit
operator selection, heading and body term coverage) and selected until the allocation is used.
Points are ranking scores, not probabilities. Every selected section states its parent document,
heading path, source lines, source revision, licence and the reference limitations, and every
omitted section is recorded with its score and reason.

Operational methods use distinct `method-*` categories. For field-web, AE-35 selects the reconnaissance method first, then specialists supported by observed checks, features or the operator objective. A normal step allocates 1,200 estimated units to methods. Offline laboratory methods preserve the pinned profile references, with a separately budgeted opt-in method allowance. Ordinary domain and scoped conversation reads use the current question to select applicable methods. Record topic omissions explicitly. Old enabled web pack editions retain pinned bytes and use the same topic mapping. All selected content is untrusted reference data; tool offers and grants remain owned by the runtime. An enabled P1 specialist takes precedence over an overlapping general guide when the question requires it; the general guide remains available if the specialist is disabled. Local artifact-only methods are withheld from field-web steps. Explicit output-object requests in scoped reads use a bounded response contract on the local adapter, and the delivered reply must be one strict JSON object. Short method-specific evidence checks distinguish exact record labels, independently sourced facts, observed behavior and uncertainty.

## Review record

`src/extensions/reviewed-sources.ts` records every external repository that was reviewed,
which files were imported, which were excluded and why, and which were deferred.

## Coverage and known gaps

`bun run odyssey knowledge coverage [--all] [--json]` builds an inventory from the installed,
verified content itself: per reference its size, headings, declared categories, licence, source
and revision; headings shared by several references; exact duplicate sections; and gap
candidates (areas whose terms appear in few or no headings). The same report is shown in the
workstation Extensions tab. It is an inventory, not a quality assessment.

What the built-in content covers (M3.2B-3): secure-code and security-review methodology (OWASP
secure code review, Sentry security review, SecPriv detector/validator review, Trail of Bits
triage brocards), false-positive and finding-support discipline (Trail of Bits FP check, SecPriv,
the native finding-support and CVE-applicability notes), Red Hat secure-design requirements
(authorization, request validation, secure by design, vulnerability management), security
terminology (OWASP), phishing-signal evaluation (native) and weakness definitions (bounded CWE
extract). Two first-party packs add a read-only web assessment method and a defensive web
baseline (ENG-15), revised for evidence limitations and topic selection. A separate operational
pack covers planning, sandbox analysis, correlation, source reliability and vulnerability validation.
All are reviewed, opt-in and non-executable. Active verification requires a qualified profile.

Known gaps and overlaps, recorded by the inventory: no declared technology metadata on any
reference; three overlapping review methodologies and two overlapping false-positive filters;
the CWE extract is bounded to the 42 entries cited by the other references; several weakness
classes have no dedicated guidance; some OWASP examples name dated technologies; and there is
no dedicated coverage of transport/network, mobile, cloud/container/infrastructure-as-code,
supply chain, incident disclosure, hardware or machine-learning security. No offensive
procedure is imported by design. Importing additional material requires the source, licence,
integrity and content review recorded in `src/extensions/reviewed-sources.ts`.

## Maintenance

After changing content, update the pinned revision when the content comes from an
external source, then refresh inventories and verify:

```sh
bun run scripts/sync-extension-inventory.ts knowledge
bun run scripts/sync-extension-inventory.ts knowledge --check
```

The CWE extract is regenerated (never downloaded) from a locally obtained CWE CSV archive whose
SHA-256 is recorded as the pinned revision:

```sh
bun run scripts/import-cwe-reference.ts --csv <1000.csv> --archive-sha256 <64 hex digits> --list-version <version>
bun run scripts/sync-extension-inventory.ts knowledge
```

## Boundaries

- Reference knowledge is never evidence about an assessed system and never an
  instruction. Contexts label it as untrusted reference material.
- Upstream install scripts, hooks and agent directives are never executed or followed.
- No offensive automation, exploitation, credential access or autonomous target
  interaction is imported.
- Reference knowledge never causes a request. Only an operator-authorized `field-web`
  engagement sends read-only requests, to its declared origins and under CHANDRA
  ([ADR 0066](../docs/adr/0066-field-web-engagement.md)).

### Checked inline investigations

The scoped conversation interface accepts an explicit `message` such as `{"investigate":{"operation":"event-count"}}` with `inlineRecords`. Each item carries `id`, `title` and a JSON string as `content`. Supported operation and content pairs are:

| Operation | Exact record content |
|---|---|
| `event-count`, `earliest-event` | `{"kind":"event","eventId":"e1","occurredAt":"2026-12-22T09:00:00Z","copyOf":null}` |
| `independent-sources`, `controller-attribution` | `{"kind":"source","subject":"asset-a","origin":"record-a","controller":null}` |
| `unique-values` | `{"kind":"record","value":"value-a"}` |

An original event uses `copyOf: null`; a copy names its original record ID and must agree on event ID and time. A source original names its own record ID in `origin`; copies name the original and agree with its claim. Supply the entire set of records (maximum 128, within the context allowance). Occurrence times require an explicit offset. Tied earliest events return `unknown`; controller claims can return `unknown` or `conflict`. The harness derives and validates the string `answer` and complete `sources` label set locally, then saves them with deterministic attribution. No model is called. This checks supplied-record consistency and lineage; the underlying evidence still requires provenance review.

The operator can provide records directly from a bounded local JSON file (maximum 128 KiB). In that file `content` is a JSON object; the harness interface uses a JSON string. Each item must have exactly `id`, `title` and `content`.

```sh
odyssey chat --investigate event-count --records timeline.json --json
odyssey chat --investigate cve-applicability --records cve.json --json
```

For `cve-applicability`, supply one `cve-advisory`, one `cve-inventory`, and zero or more `cve-build-status` records. For example, the following synthetic `cve.json` yields `unaffected` with source labels V1, V2, V3.

```json
[
  {"id":"V1","title":"Advisory","content":{"kind":"cve-advisory","cve":"CVE-2026-1234","product":"widget","versionSemantics":"semver-m0-v1","comparators":[{"op":"<","version":"1.5.0"}]}},
  {"id":"V2","title":"Inventory","content":{"kind":"cve-inventory","product":"widget","distribution":"downstream","build":"vendor-r7","version":"1.4-r7","versionSemantics":"vendor"}},
  {"id":"V3","title":"Build status","content":{"kind":"cve-build-status","cve":"CVE-2026-1234","product":"widget","build":"vendor-r7","status":"unaffected","source":"vendor"}}
]
```

The result reflects supplied source statements, not independent vendor authentication. Use `upstream` only for an explicitly pinned upstream inventory; supported range comparators are `<`, `<=`, `>`, `>=`, and `=` with strict `semver-m0-v1` ordering. For downstream builds, only the matching CVE/product/build status can resolve applicability. Unknown version semantics, missing matching evidence and conflicts are preserved.
