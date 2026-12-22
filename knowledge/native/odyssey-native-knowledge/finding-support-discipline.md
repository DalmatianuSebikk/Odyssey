# Finding Support Discipline

Origin: Odyssey native reference (heuristic, non-authoritative). Maintained in this
repository; it is not derived from an external source. It describes what a supported
statement about an assessed system looks like; it never establishes a finding on its own.

## A supported statement has four parts

1. Restated claim. One sentence describing the property of the assessed system that is
   asserted, independent of any advisory or reference text.
2. Evidence locators. Exact references into the mission's evidence set that a reviewer
   can open and check.
3. Applicability statement. The precondition under which the property matters, stated
   without executing, reproducing or weaponising anything.
4. Confidence language. A qualitative statement of how direct the evidence is.

## What does not count as support

- A reference document that describes a weakness class. References describe classes of
  defects; they are not evidence that the assessed system has one.
- Similarity between evidence text and a known pattern without a locator.
- A measurement without its assumptions and applicability conditions.
- The absence of evidence presented as evidence of absence.
- A second model agreeing with the first. Agreement is not verification.

## Separating measurement from conclusion

- Deterministic measurements (counts, distributions, rates) describe the evidence set.
  They carry algorithm identity, assumptions and limitations.
- A measurement is never a probability that a weakness is present.
- A measurement whose status is not `computed` is unavailable, never zero and never a
  negative result.
- Converting measurements into conclusions is the responsibility of the reasoning step
  and must be explained in terms of evidence locators.

## Reducing false positives

- Check whether the observed value is attacker-controlled or operator-controlled.
- Check whether a framework, gateway or runtime already enforces the property.
- Check whether the observation sits in test, example or documentation scope; say so.
- Check whether the same value was already validated upstream on every path.
- Check whether the cited evidence is still current for the pinned revision.

## Disciplines for review

- A reviewer restates the claim before judging it and marks agreement or disagreement
  with reasons.
- Disagreement names the locator or the reasoning step that is contested.
- Unverifiable statements are reported as undetermined, not dropped.
