# Phishing Signal Evaluation

Origin: Odyssey native reference (heuristic, non-authoritative). Maintained in this
repository; it is not derived from an external source. It describes how to weigh
observations from a captured website artifact; it never establishes a verdict on its own.

## Purpose

A phishing assessment reasons from what the artifact actually contains: markup, script,
resource URLs, forms, text and transport metadata. Each observation is a signal with a
limited meaning. Signals compound; none is sufficient alone.

## Signal groups

Evaluate each group against evidence locators and state presence, absence or
undetermined separately.

1. Identity claims. Brands, logos, product names and copy presented to the visitor.
   Which identity does the page claim, and does the hosting context support that claim?
2. Hosting context. Registered domain, subdomain structure, certificate subject and
   issuer, redirects, and the relationship between the claimed identity and the host.
3. Credential or data capture. Forms and scripts that request credentials, payment
   details, session tokens or personal data, and where submitted values are sent.
4. Urgency and pressure language. Threats, deadlines, account-suspension notices and
   similar pressure patterns in page text.
5. Link and resource consistency. Mismatch between visible link text and href targets,
   obfuscated URLs, resources loaded from unrelated hosts, obfuscated script.
6. Technical state. TLS configuration, response metadata, parked or newly observed
   infrastructure indicators when present in the artifact.

## Weighing rules

- A page that requests credentials while presenting a brand identity on an unrelated
  host is a compound signal; record both observations with locators.
- A lookalike domain alone is weak when the page makes no identity claim.
- Pressure language alone is weak; legitimate services also use notices.
- Missing TLS or an unusual certificate is context, not a conclusion.
- Note counter-evidence with equal care: legitimate domain age, consistent resource
  hosts, absence of capture forms.
- A single signal is never sufficient for a high-confidence label.

## Evidence rules

- Cite locators into the captured artifact for every observation.
- Do not infer from URL text alone what a page does; describe what the artifact shows.
- Report unavailable observations as undetermined rather than absent.

## Deterministic measurements

Frequency or distribution measurements over page tokens, hosts or resource counts
describe the artifact's composition. They carry assumptions and applicability
conditions and are not probabilities that the page is phishing. A measurement whose
status is not `computed` is unavailable, never zero.

## Output discipline

- Use the domain's allowed labels exactly.
- Attach locators to every label.
- State which signal groups were observed, which were absent and which were undetermined.
