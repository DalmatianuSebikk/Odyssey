# LEARN-01 through LEARN-12 · Mission learning

**Implemented in Odyssey v0.1.0 MVP.** Local behavior and deterministic acceptance are complete for this milestone. Independent outcome and empirical calibration evaluation remain open. See the [milestone status index](README.md).

[Decision](../adr/0046-learning.md) · [Verification](../BENCHMARKS.md#mission-learning) · [Code map](../CODEMAP.md)

Open **Cognition → Learning**, then choose one mission. A new mission starts with no measurements. Under Forecast records, create a target with an explicit verification rule. File a probability as a prospective prediction before observing the result. Enter the outcome and select its verification evidence when available. Refresh to see the scores. A corrected outcome preserves the original and can change eligibility.

| Item | Workstation behavior |
| --- | --- |
| LEARN-01 | Changing the record type or mission replaces the entry form, discards stale fields and filters targets, hypotheses, revisions and evidence. |
| LEARN-02 | The overview identifies the score and review services. Learning shows actual mission counts, missing values, exclusions and candidate availability. |
| LEARN-03 | The server scores each eligible resolved forecast on read. All known observation and recording dates in the correction history must follow the prediction. |
| LEARN-04 | Corrections uses the mission decision history. Only applicable approved binary reversals linked to a subsequently verified target contribute to the net change. |
| LEARN-05 | Performance shows mean Brier loss, mean natural log loss and a weighted calibration gap across five probability intervals. A confident error at an endpoint has infinite log loss. |
| LEARN-06 | The monthly table groups by UTC forecast date. It uses current effective outcomes. A correction can change an earlier month. |
| LEARN-07 | The classification table counts false positives and false negatives. Exact 50% ties contribute to the losses and stay outside directional accuracy. Coverage reports how many predictions had a direction. |
| LEARN-08 | HAL and SAL comparisons distinguish supported agreement, differences, unpaired reviews and wording changes. These measures cannot establish which model was right. |
| LEARN-09 | Models & sources separates roles, adapters, model identities and simulations. Completion measures recorded HTTP responses with complete telemetry. Missing token categories stay unknown. Reasoning tokens can overlap output. |
| LEARN-10 | The source table links actual inclusions, omissions, matched requests, estimated context units, allowed reads and failures. The utility ledger separates permissions and use. Causal usefulness requires a separate controlled comparison. |
| LEARN-11 | Calibration presents a fitted candidate, the original and adjusted held-out results, a reviewer and reason, and a persistent decision history. |
| LEARN-12 | Chronologically separate targets provide the comparison. A loss regression blocks approval. An operator can restore the original display. Changed data suspends an approved comparison. |

## Inspect the calculation

Expand **How the numbers work** for the formulas. For a forecast of 0.70 followed by a positive result, the squared error is 0.09 and log loss is approximately 0.356675. Inspect the score evidence for the original prediction and effective outcome IDs. Missing observations, unresolved disputes and retrospective declarations never count as negative outcomes.

**Inspect calculation** previews the worksheet for the selected statistic. Each page contains the method, aggregate results, column definitions, row offset, total rows and up to 20 de-identified rows. Check every relevant page locally. A page alone cannot reproduce a fit across several pages.

**Ask HAL to explain** requires confirmation and saves a separate conversation. The configured provider may charge for it. Inspect the destination and data first. The server regenerates the selected page, checks it against the current mission and rejects stale requests. The explanation receives the worksheet and a fixed question under the normal system instructions. Earlier conversations, raw evidence, mission prose, operator comments, tool permissions and identifiers are excluded from the worksheet. Aggregated results and dates can still be sensitive. Refresh after an explanation to include its recorded usage.

## What approval means

For each distinct target, take its latest eligible prediction. Sort by forecast time. Fit on the first 80% rounded down, with 32 to 100,000 training targets and at least eight later test targets. Require both outcomes in each partition and every fit outcome before the first test forecast. The stored probabilities remain unchanged. Candidate probabilities use the existing whole-percentage temperature calculation. A candidate qualifies for approval only when held-out Brier improves and log loss does not worsen, within numerical tolerance.

The approved comparison appears alongside the original scores. It changes no model weights, mission decisions or future prompts. Operator-declared outcomes can be correlated or mistaken. An independent reviewer and fresh evaluation are still needed before treating a change as generalizable.
