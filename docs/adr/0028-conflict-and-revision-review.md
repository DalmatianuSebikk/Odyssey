# 0028 · Preserve comparable records and suspend unsafe reuse

Accepted 17 December 2026 · [Offline measurements](../BENCHMARKS.md#conflict-and-revision-investigation)

## Problem

The compact source study returned “unknown” for simultaneous incompatible notices. The reader had received both. Another failure involved a correct number returned with the wrong JSON type. Separate integration tests reproduced loss of explicit relationship metadata and reuse of a reversed or rejected interpretation.

## Decision

- Separate supplemental references in the data envelope. A repeated title with differing content is a comparison cue. Title equality alone establishes neither contradiction nor recency. Keep the alternatives together or omit the group, with an explicit failure if a topical comparison cannot fit. Budget requested sources before optional exchanges.
- Accept optional caller-declared comparisons on planned artifacts. Check every link before reading, retain only the type, target and order, and pass those fields to both readers as data. A declared conflict triggers enabled post-review even when the labels agree. The original decision remains inspectable.
- Track the last decisive position through unknown states and unchanged restatements. Keep an unapproved reversal out of historical context and linked answers. A conflicting or unknown revision may describe uncertainty without restoring a conclusive linked claim. Prior rejections and reopenings continue to apply until reviewed. Ambiguity or a corrected outcome suspends reuse. Require a later review after correction. Keep outcome labels away from inference.
- A linked conversation under review excludes earlier exchanges because they can quote the withheld answer. Preserve the stored conversation. Score explicit target approvals independently at first resolution and retain pre-resolution rejection or reopening as a veto.
- Keep the strict JSON protocol score. Additionally measure exact values for unsigned integer literals in otherwise valid one-field responses. Do not repair replies or guess units.

## Limits

Different titles can hide disagreement and identical titles can group unrelated records. A short budget can cause a refusal. Optional source links require a caller to provide them. No automatic extraction or truth decision is implied. A reviewer can approve an incorrect interpretation. Multi-turn model benefit remains unmeasured. The transfer examples are small development controls with repeated content and a deliberately reversed pair.
