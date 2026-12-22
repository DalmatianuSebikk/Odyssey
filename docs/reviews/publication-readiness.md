# Odyssey publication and pilot review

**22 December 2026 · Hold customer use and public release.** The offline demo works. A supervised rehearsal with synthetic records is reasonable. The evidence below covers the working tree based on `d88adc5`, including additions absent from that commit.

## v0.1.0 private milestone update

The [MVP capability guide](../MVP.md) records the first private product baseline, including the read-only field workflow and P0–P2 methods. The product version is now `0.1.0` and the package remains private. Controlled local tests, owned loopback engagement and release reproducibility support that milestone. The remaining commercial and public distribution checklist still applies.

## Public v0.1.0 source review · 23 December 2026

This release consolidates the completed operational candidate into v0.1.0. Original code, documentation and native knowledge are licensed under [Apache-2.0](../../LICENSE). [NOTICE](../../NOTICE) provides separate third-party attribution; native manifest pins remain stable and all imported content retains its own licence. The exact upstream source and license bytes matched for all ten imported Markdown skills (Sentry, Meta, OWASP, Red Hat and Trail of Bits). Red Hat's upstream NOTICE matched, as did the HotpotQA, CTIConnect and CyberSOCEval scorers and license copies, the CTIConnect data license, MITRE ATT&CK license, CyberSOCEval utility and CrowdStrike report license. The bounded CWE extract retains the [MITRE terms and attribution](../../knowledge/reviewed/cwe-weakness-reference/NOTICE.md). The root license matches the [official Apache text](https://www.apache.org/licenses/LICENSE-2.0.txt).

The derived ATT&CK title and retrieval-term tables retain the MITRE license and provenance. HotpotQA local examples are fictional. CyberSOCEval's report manifest and page index contain selection metadata, lengths and digests only; CC BY-ND report text/PDFs are not distributed. The original HotpotQA, CTIConnect and CyberSOCEval datasets, model weights and external target evidence are not included. User-authored documentation and the original project banner and synthetic fixtures remain part of the source. CC BY-SA references are separate unmodified reference files, not relicensed by the project. All reviewed source manifests are checked against their existing file pins.

Public source uses a new Git root rather than publishing older private commits. The current source and all 2,104 reachable historical blobs were checked for selected credential patterns; matches were intentional synthetic egress/redaction test cases. The older history contained personal local paths and is excluded. The clean inventory omits private agent instructions and handoffs, ignored runtime secrets/databases, generated coverage and dependency/build artifacts. Regression tests and synthetic fixtures are included. The 1,179-file reviewed clean export passed 2,086 Bun and 17 Python tests, two identical builds, offline replay, migration/restore and extension verification. The installable bundle includes LICENSE and NOTICE. [Release evidence](../BENCHMARKS.md#public-v010-release-verification). This review verifies the identified source and licence inventory; independent security and pilot review, supported-host CI and signed distribution are separate acceptance work.

## Follow-up verification

The three high-priority findings were corrected after the initial review. [Tests and results](../BENCHMARKS.md#local-references-and-review-corrections) cover a superseding relationship after approval, a fresh signed replacement after rejection and the exact assigned source with stale and unrelated data withheld. The new `--populated-team` drill passed across two team-capable builds. MCP status identifies the selected database and rejects the unsupported runtime-directory option. See [local reference imports](../MCP-INTEGRATIONS.md#import-a-local-reference). The initial findings below describe the pre-fix state.

## Original findings in priority order

### 1. High · Verification and recall disagree after supersession

[Mission projection](../../src/knowledge/mission-state.ts#L70) adds a supersession reason when another hypothesis replaces the current one. [AE-35](../../src/ae35/mission.ts) omits it and the linked result is withheld. [The verification predicate](../../src/knowledge/mission-state.ts) checks the revision ID, dependencies, case review, disposition and reuse holds but misses supersession. Both [assessment cognition](../../src/harness/assessment-cognition.ts#L60) and [approval under the store lock](../../src/monolith/engagement.ts#L1646) use that predicate.

A synthetic supported revision with a new superseding relationship kept its original ID. The preview omitted it and the gate returned unblocked. This reproduces a predicate disagreement. It does not show that an invalid edition was actually issued. Align current eligibility across the three consumers. Require a regression that rejects a new approval after replacement while preserving previously issued editions. Cover retired revisions too.

### 2. High · A rejected clearance can strand a case

[Finding transitions](../../src/knowledge/cases.ts#L54) use the immediate prior event. In a separate integration test, the reviewer retained a pending retest, rejected a proposed clearance, then received newer signed clearance evidence for the same identity and remediation. Correction failed because the rejected draft displaced the retained prerequisite. Opening or requesting another test is also blocked by the previous fixed stage.

Allow a fresh candidate against the appropriate retained predecessor. Preserve rejected events, freshness, source uniqueness and trust checks. Verify that a rejection never counts as approval and that recurrence after an accepted closure still requires review.

### 3. High · A team reviewer cannot see the complete signed finding

[The queue and inspection response](../../src/cli/team.ts#L140) expose source choices to the author. The reviewer receives a [case projection](../../src/knowledge/cases.ts#L74) with a digest and selected fields. In a signed local team test the author saw the supplied summary. The assigned reviewer saw the matching digest but the summary was absent. Details such as locations and tool version also stay outside that projection.

Before accepting team finding approvals, include the exact authorized source row for the assigned reviewer or document and verify a separately authenticated source review. Test wrong assignment, unrelated rows, revocation and stale snapshots. Keep the extra fields out of chat and customer editions.

### 4. Medium · The restore drill stops at an empty team queue

[Distribution qualification](../../scripts/qualify-distribution.py) creates the team after upgrade. It checks an empty queue, nonce replay and a fresh preview after restoration. It does not demonstrate preservation of a populated team through an upgrade. Rehearse a signed finding, timeline, approval, edition, revocation and consumed nonce across two team-capable releases. Check both recovery and rollback instructions before relying on them.

### 5. Medium · The wrong database can look like an empty MCP inventory

[CLI routing](../../src/cli/main.ts#L1337) selects the default database unless `--db` is set. [Catalogue reads](../../src/cli/addons.ts#L64) may substitute an in-memory store if the path is missing. In the review, `mcp status --runtime-dir` ignored a non-default directory. The explicit database path showed its saved entry. Reject unsupported path flags or show the resolved database and persistence state. The [operator instructions](../MCP-INTEGRATIONS.md#check-the-active-catalogue) now explain selection.

## Cognition wiring

“Visible to a model” requires a request path. A saved audit record or a preview alone cannot establish that a model used the information.

| Mechanism | Verified behavior | Boundary or gap |
| --- | --- | --- |
| P0 signed findings, provenance and retests | [Signed import](../../src/extensions/defensive-import.ts) → [case history](../../src/knowledge/cases.ts) → [mission holds](../../src/knowledge/mission-state.ts#L127) → [preview](../../src/ae35/mission.ts). [Chat](../../src/harness/runner.ts#L1204) checks the digest and [adds the approved text](../../src/harness/runner.ts#L1340). | Three captured mock requests carried counts without private markers. A rejected clearance can now be replaced using the pinned approval. [Explicit finding focus](../../src/knowledge/finding-focus.ts) is separately scoped. |
| P0 supervised pilot | [Scoring](../../src/evaluation/assessment/supervised-pilot.ts) binds paired observations. The browser pilot used mock data. | Human qualification remains open. Scoring grants no model or execution permissions. |
| P1 signed timelines and delivery | [Timeline and edition projection](../../src/knowledge/case-delivery.ts) feeds case review. Two captured chat requests with and without a linked result included the reviewed totals. The next unapproved turn omitted them. | The private markers and customer action text were absent. Explicitly reviewed output is a separate artifact. |
| P0/P1 assessment history | [History selection](../../src/harness/runner.ts#L954) requires permission and a history budget. [Eligible entries](../../src/ae35/mission.ts) reach [HAL](../../src/harness/runner.ts#L3170) and [SAL](../../src/harness/runner.ts#L3900) when selected. | Aggregate notices in [historical limitations](../../src/ae35/compiler.ts#L862) stay in provenance. [Only selected historical items](../../src/ae35/compiler.ts#L914) enter that history payload. Recall and verification now use the same supersession exclusion. |
| P1 cognition measurement and Python analytics | [Decision replay](../../src/evaluation/assessment/cognition-effectiveness.ts) checks validated receipts. [Analytical evaluation](../../src/evaluation/assessment/python-analytics.ts#L46) tests generated programs against independent expected results. | The [earlier measurements](../BENCHMARKS.md#p1-investigation-and-analytics) found no decision change on the small cohort. This review used no live inference. |
| P2 deduplication and repair | [The benchmark](../../scripts/benchmark-python-analytics.ts#L39) exercises first-occurrence selection and one bounded correction. [Tests](../../test/integration/p1-evaluation.test.ts#L89) verify diagnostic handling. | This wrapper runs in evaluation. Its seeded repair results do not establish general automatic repair in the workstation. |
| P2 enrollment, role checks and receipts | [Team context](../../src/cli/team.ts#L130) invokes the same mission projection and preview. [Role tests](../../test/cli/team.test.ts#L70) cover withholding and revocation. | No automatic model delivery. Members sign requests. The custodian protects storage, response transport and disposal. See finding 3. |
| P2 distribution and recovery | [Publisher verification and backup](../../scripts/distribute-odyssey.py) run outside cognition. | Local macOS evidence only. A backup needs its own trusted digest. See finding 4. |

## Installation and integrations

The [quick start](../../README.md#quick-start) passed from an isolated source tree without Git metadata. The installer used an existing Bun and Python, a prefix with a space, no package downloads and a private runtime. The launcher worked from another directory. The default mock produced a completed fixture run, the installed UI loaded on loopback and reinstall preserved the mission. The [signed distribution](../INSTALL.md#signed-offline-distribution) has separate prerequisites.

**Cybermes was absent** in the inspected project catalogue. Only an enabled local informational fixture was recorded. Fresh installation contained the same fixture disabled. No external server was probed. [The reviewed revision](../../src/extensions/reviewed-sources.ts#L26) was excluded, [catalogue installation](../../src/extensions/catalogue.ts#L214) refuses its ID and [discovery](../../src/mcp/discovery.ts#L83) filters matching names and URLs. This is a compatibility and scope decision about that revision. It makes no claim about current upstream code.

No extra MCP is needed for this pilot. If reviewers lack reference material, measure that gap first. Candidate defensive inputs include a read-only internal advisory index and reviewed asset ownership records. Keep system-specific evidence in signed imports. Require source attribution, explicit access scope and withdrawal tests.

## Publication checklist

- [x] Correct the three high-priority cases and repeat the release suite with regressions.
- [x] Set Apache-2.0 for original public source and retain third-party data/code/knowledge terms. Add [security reporting instructions](../../SECURITY.md). Product version `0.1.0` is the public source baseline. Supported-host policy and signed/customer distribution remain separate.
- [x] Prepare only a reviewed current file set with all new implementation files; exclude private development instructions and previous Git history.
- [x] Review the source inventory and upstream license notices. Build from the clean export. Only synthetic credential-pattern fixtures were identified. The [release collector](../../scripts/verify-release.py) includes the root license and notice.
- [ ] Set up repeatable CI using reviewed dependencies. Repeat the populated recovery on intended platforms, then run the [paired pilot](supervised-pilot.md) with an independent reviewer, prespecified acceptance criteria and an approved data-handling plan.

## Review coverage

The starting inventory contained 1,041 files, including 342 under source, 206 under test and 77 under scripts. Automated inventory, path and selected credential-pattern checks covered the source candidate. Manual review focused on the 68-file change set and its integration boundaries, with a second independent review. This was not a line-by-line audit of every file or a complete secret scan of Git history. [Validation details](../BENCHMARKS.md#publication-review) distinguish the green repository suite from separate failing review cases. No external target activity, provider quality test, field pilot or cross-platform certification was performed.
