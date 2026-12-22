# 0034 · Cost-sensitive binary forecasts and bounded evidence requests

18 December 2026 · [Prior evidence contract](0033-evidence-contracts.md) · [Evaluation](../BENCHMARKS.md#forecast-transfer-study)

## Decision

A model choosing both a classification and a read action can confuse the two fields. A generic demand for stronger proof can also tilt one class. For applications with two choices, a host can now ask for a single integer probability estimate and separately control the decision. Existing applications keep their current behavior unless the host supplies `inlineDecision.forecast`.

Example for a host with a second, already authorized local observation

```json
{
  "field": "shift",
  "values": ["early", "late"],
  "required": ["summary"],
  "read": {"field":"request","value":"rota","recordId":"schedule"},
  "forecast": {"event":"late","temperature":1,"readCost":0.3}
}
```

The normal chat compiler, budget, authorization and pre-commit review apply. The model sees the question, both alternatives and the current records. It returns one probability from 0 to 100 for the named event, for example `{"p":62}`. The checker rejects other shapes and duplicate keys. The raw HAL result remains available. The committed assistant message contains the policy-derived decision or proposed read in the existing action format. The usage receipt includes the model estimate, scaled probability, expected loss, policy digest and reason. A probability cannot establish support. Only unique matches to trusted exhaustive checks can do that.

## How to act on an estimate

1. Clip the input probability to [0.005, 0.995] for finite odds. Divide log odds by a positive temperature and convert back to probability p. A temperature of one leaves interior estimates unchanged.
2. Choosing the event incurs expected loss (1 − p) times the false-alarm cost. The other choice incurs p times the miss cost. Both default to one. Choose the smaller loss.
3. That minimum is also an upper bound on the benefit of perfect information. When it reaches the declared read cost and the evidence planner offers an optional read, propose one read. Both costs and the threshold use the same loss units. They are separate from token and money limits. Explicitly required evidence takes priority. Completed exact checks and declared facts avoid unnecessary reads. A tie without a useful read is withheld.
4. The host checks scope, authorization, budget and actual delivery. It supplies the requested record in the same conversation with the same objective and policy. Preserve the prior observations using approved conversation retention or resupply them. A dropped or replaced base, identical supplement, changed policy or unresolved gap blocks the response. A retained read carries no provisional answer into the follow-up. Untrusted model output never grants access.

This rule can over-request if offered evidence has little information. It does not estimate the expected quality of any particular supplement. Keep the read budget bounded and review false alarms, missed positives, cost per correct answer and withheld decisions together. This interface is limited to inline binary decisions. No new workstation action, external resource resolver or permission is introduced.

## Fitting and transfer

Use `fitDecisionTemperature` offline with 32 to 100,000 independently adjudicated forecast/outcome pairs containing both outcomes. It minimizes binary log loss over temperatures from 0.5 to 3 using bisection. The host supplies the chosen value. A single shared scalar preserves ranking, has no class-specific offset and cannot flip a decision with equal costs unless the read path changes the available evidence. The model never sees calibration labels. Fit only on separate observations and reevaluate after any source, task or model change. No auto-learning or benchmark labels enter the runtime. Reusing the same temperature on later observations is a transfer assumption. Validate raw and scaled estimates on held-out data before relying on them.
