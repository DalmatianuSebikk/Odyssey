# 0046 · Separate forecast scoring, comparison review and explanation

Accepted for [mission learning](../milestones/LEARN.md).

Project eligible records from a single mission on read. Keep forecasts immutable and score the effective verified outcome. Count repeated forecasts in the descriptive summary. For calibration, separate targets in time and enforce that every training result was available before testing. An improved held-out Brier score with no log loss regression allows an operator to approve a display comparison. Changing the data invalidates that decision. Keep review history append-only with a previous digest, a snapshot check and a CHANDRA audit in one transaction. Reviewer names are self-declared.

Keep reporting and inference separate. A model explanation needs an explicit action on a previewed page. Reconstruct the content from the store and bind it to a digest. Use a standalone HAL turn with the normal context and provider limits. Decline an incomplete worksheet. A model explanation can help interpret a result. The deterministic calculation remains authoritative.

A temporal holdout cannot independently verify labels. Repeated inspection of the same holdout can introduce selection bias. Model accuracy and the incremental value of an integration require independently reviewed outcomes and paired evaluation. Promotion, training and automatic policy updates remain outside this decision.
