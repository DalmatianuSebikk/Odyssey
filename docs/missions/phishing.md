# Suspicious website and artifact journey

**Status:** offline synthetic fixtures implemented for M2 (`fixtures/m2-phishing/`); no live URL interaction. Uses [MLS](CONTRACT.md) and [phishing DCS](../domains/phishing-website-analysis.md).

## Objective and inputs

Assess supplied suspicious-site artifacts for bounded impersonation or deceptive-collection indicators, not attribution or proof of credential theft. Inputs are authorized synthetic/offline HTML/DOM, URL/destination descriptions, redirect captures, screenshots and legitimate-reference material with provenance.

## Interaction and persistent evidence

Operator supplies capture context, selects visual/content questions, reviews indicators and annotates alternative explanations. Persist page/URL/image associations, capture ordering, original artifacts and locators, brand-reference provenance, questions, hypotheses, conclusions, omissions and revisions.

AE-35 keeps evidence pairs together, explicitly noting unsupported image interpretation. HAL interprets indicators under DISCOVERY rules; CHANDRA enforces nonexecuting access, MONOLITH stores evidence and SAL may independently review consequential ambiguity.

## Outputs and verification

Coverage-qualified suspicion, no-supported-suspicion or inconclusive results with supporting/contradictory citations. Compare identity and destination evidence; logos/password fields alone prove neither phishing nor exfiltration. Static HTML is not runtime behavior, and summaries cannot silently replace images. Unavailable capture or visual support is uncertainty, not an absence of suspicious indicators.

## Failure, completion and resume

Do not visit URLs, perform lookups, render scripts, submit forms, download or collect credentials under this preliminary contract. Missing destinations, mismatched/stale captures and unsupported modalities are explicit.

Complete when chosen questions are answered within supplied coverage or unresolved with reasons, never by declaring a site safe. Resume from pinned captures and annotations; changed captures require reassessment. Proposed evaluation: impersonation, benign login, missing destinations, mismatched images and injected instructions. No fixtures or tests have run; live acquisition requires later separate authorization and implementation.
