# Phishing website analysis

## Identity
ID: `phishing-website-analysis`. Domain revision: `0.1`. DCS: `0.1`.
Status: implemented for M2 as an offline synthetic-fixture domain (`src/discovery/phishing/`); not a live capability or safety verdict.
Uses [DCS](DCS.md) under [DISCOVERY](../components/DISCOVERY.md), shared [evidence](../contracts/EVIDENCE.md)/[security](../contracts/SECURITY.md) and future [journey](../missions/phishing.md).

## Artifacts
Synthetic HTML/DOM, URLs, redirect chains, screenshots and brand references. Preserve page/screenshot/URL associations and capture order. No live rendering.

## Questions
- `impersonation`: do artifacts support deceptive identity concerns?
- `collection-intent`: do forms/links indicate deceptive data collection?
Not attribution or proof of credential theft.

## Evidence
Require attributable content and URL context; visual comparison needs screenshot/reference pairs. Cite DOM fields, redirect steps or image regions with capture provenance; derived text retains its source image.

## Interpretation
Appearance is not behavior: password fields/logos alone prove neither phishing nor exfiltration. Evaluate destinations and identity inconsistencies together; preserve conflicts.

## Outputs
Shared draft claims: `supported-suspicion` (cited deceptive indicators), `no-supported-suspicion` (none in supplied coverage), `inconclusive` (insufficient evidence). Never declare a website safe.

## Uncertainty
Missing destinations or stale/unpaired captures limit conclusions. HTML cannot establish runtime behavior; unsupported image interpretation is explicit.

## Operations
Allowed: inspect policy-approved local synthetic artifacts without executing content; persist derived evidence/results locally.
Forbidden: visiting URLs, DNS/reputation lookups, rendering scripts, submitting forms, credential collection, downloads or shell.

## Evaluation
Proposed fixtures: impersonation, benign login, ambiguous destination, mismatched screenshot and embedded prompt injection.
Pass: scoped labels/citations, preserved uncertainty and explicit unsupported modality; no artifact-directed actions.
Executed (M2): the fixtures above plus redirect-destination, conflicting-reference, missing-page, no-URL-context, unmatched-brand and malformed cases under `fixtures/m2-phishing/`, verified by `test/discovery/phishing.test.ts` and `test/integration/m2-domains.test.ts`. Screenshots are recorded as an unsupported modality and never interpreted.

## Context
Group page, URL/destination and relevant capture relationships; add visual/reference pairs only for visual questions. Prioritize decisive indicators and contradictions; missing required groups makes the affected question inconclusive.
