# Roadmap

**Current release baseline: Odyssey v0.2.0 · 24 December 2026.** The tables below were written against the v0.1.0 MVP and have not been re-baselined.

[Implemented and partially completed milestones](milestones/README.md) · [MVP scope](MVP.md) · [Development status](STATUS.md) · [Changelog](../CHANGELOG.md) · [Release verification](BENCHMARKS.md#public-v010-release-verification)

Product versions identify public releases. Internal milestone IDs identify development work and its acceptance criteria. The initial public release already includes the cognitive foundations, mission learning, local workstation, reviewed cases, bounded laboratory execution, authorized read-only field-web, operational chat and other capabilities listed in the [milestone index](milestones/README.md). Independent evaluation and deployment qualification are tracked separately there.

## After v0.1

The proposed release sequence below covers work remaining after the v0.1.0 baseline. Targets depend on implementation, qualification and operator feedback. The existing authorization and evidence requirements apply to each extension of scope.

| Target | Existing v0.1.0 capability | Remaining work and acceptance |
| --- | --- | --- |
| v0.1.x · stabilization | Released chat, context, forecasts, correction review, cases, reports, typed investigations and owned-laboratory/field-web paths. | Fix remaining free-text citation, CVE applicability and crash/timeline errors. Improve field workflow visibility and create/status/report usability. Replay frozen v0.1 fixtures, preserve custody and pins, measure accuracy and actual usage, and verify recovery and storage regressions. |
| v0.2 · suspicious content and source assurance | Supplied phishing website captures, sanitized message and URL review, bounded Python source checks and reviewed audit methods. | Add bounded offline email/URL ingestion, header/authentication evidence and read-only attachment metadata. Extend repository-aware source review and candidate triage via reviewed static analyzers. Test malformed data, incomplete provenance, false positives, duplicates, source locators, retention and tool bounds. |
| v0.2 · web and bug-bounty assessment | Owned HTTP and authenticated read-only lab profiles, remediation/retest, and authorized live GET/HEAD surveys. | Qualify additional HTTP gateway and reviewed tool adapters in owned labs, then a separately authorized external profile for bounded active or authenticated tests where permitted. Demonstrate destination pinning, exclusions, budgets, credential containment, cleanup, reviewable evidence and independent adjudication. |
| v0.3 · red-team and broader execution | Owned red/purple exercises, supplied control evidence, professional governance records and P0–P2 methods. | Expand qualified exercises and cloud, identity, network/directory, mobile, local binary/crash and other P2 execution workflows. Require lab and authorization reviews, run-scoped allowlists, deterministic effect gates, reproducible scenarios, operator stop/cleanup and independent review before connecting to external environments. |
| Distribution qualification · parallel | Apache-2.0 public source and inventory, local installer, signed offline team review and recovery tooling. | Qualify versioned signed bundles, support policy, host CI and populated backup/restore on intended platforms. Complete the independent authorized field/pilot and customer/operator evaluation. See the [publication checklist](reviews/publication-readiness.md#publication-checklist) and [independent pilot](reviews/supervised-pilot.md). |

## Unscheduled work and qualification

The [milestone index](milestones/README.md#partially-completed-milestones) lists implemented foundations and remaining criteria by milestone. The work below has no assigned product release until scope and acceptance are established.

| Track | Remaining scope |
| --- | --- |
| M3.2C / M3.2D · calibration and learning | Independent prospective outcome validation, uncertainty and model/cohort calibration, separate evaluation-plane qualification and promotion review. LEARN-01–12 already provide the local monitoring and reviewed display comparison; broader calibration claims and policy adaptation require fresh evidence. |
| M3.3 · formal consistency | Full graph reasoning engine, formal properties, lifecycle automata and defensible Bayesian networks. Existing dependency graphs and reference integrity are in v0.1.0. |
| CTX-10–12 / M3.6 · cognition evaluation | Shared-provider cache isolation, broader inspection and independently adjudicated long-horizon and matched model evaluation. |
| MCP-16–20 / WORK-01–12 | Qualify additional local utilities, larger catalog relevance and operation accounting, upstream permission-change review, cross-platform isolation, continuity, specialist review and independent operator trials. See the [detailed follow-up criteria](milestones/MCP-09-15.md#subsequent-mcp-work). |
| Operational chat and intelligence | Qualify broader tool manifests and provider routes, package/ecosystem-wide advisory discovery, bulk KEV/vendor and campaign intelligence, independently adjudicated applicability, actual detection rule engines and operator usability. Existing exact CVE-ID lookup, cache, scoped tools and supplied detection verification ship in v0.1.0. |
| M5.20–34 · connected investigations | Complete real service integration, separately scoped specialists, coordinated handoffs and the end-to-end `connected-v1` evaluation. See the [connected investigation plan](milestones/M5-connected-investigations.md) for individual acceptance criteria. |
| M6–8 · collaboration, deployment and adoption | Expand the signed offline team and local distribution foundations into independently qualified access controls, shared workflows, deployment/support and operator/customer evaluation. |
| [Decision Map](milestones/Decision-Map.md) | Deferred until independently adjudicated, held-out cognition gains justify implementation. The prototype is retained for evaluation. |

Use patch releases for compatible reliability and security improvements; use a minor release for qualified new capability. Document compatibility and migration changes explicitly, retain the previous artifact and record matching source, binary and test evidence. Keep `package.json`, release manifest, changelog, status and handoff aligned. The [contributor workflow](../CONTRIBUTING.md#release-updates) and [installation guide](INSTALL.md) describe update and recovery checks. Reuse the existing model digest and frozen benchmark fixtures for comparisons, and introduce new held-out cases where behavior changes. Evaluate quality and provider-reported input/output together.

## Historical plans

The [historical milestone plans](ROADMAP-HISTORY.md) preserve the earlier implementation sequence and architectural decisions. The [December 18 v0.3 planning reference](ROADMAP-V0.3.md) preserves original estimates, proposed release labels, competition protocols and acceptance criteria. The current version sequence and release status are defined here and in the [milestone index](milestones/README.md).
