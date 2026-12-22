# 0038 · Checked reasoning state in ordinary chat

18 December 2026 · [Context windows](0035-working-context.md) · [Corrections](0037-corrections-and-prefill.md) · [Core review](../reviews/core-state.md)

## Decision

Use the active task after applying operator corrections as the source for typed variables. Keep the durable transcript and the original task. Rebuild the bindings each turn. The checkpoint digest covers a receipt for the resulting calculation and its inputs. This is a consistency check. It conveys no authorization and cannot establish the truth of an operator's premise.

There are three different types of information. An operator can assert a value, explicitly mark an assumption or give an expression from which a result follows. A model reply remains dialogue. A computed value has the same dependency on the operator's claims as its formula. It cannot certify an external fact. Existing sources and inline decisions retain their own selection and validation rules.

## Input and computation

One task constraint per line. A field for arithmetic uses an ASCII identifier, an equals sign and a unitless signed decimal or integer. A computed field uses `:=`. Formula references are case sensitive. An explicit `Assumption:` or `Assume:` line remains visible as unverified. It cannot supply an operand. Ordinary single-value natural-language assignments are visible as operator inputs. They do not enter the numeric evaluator.

```text
units = 12
rate = 0.75
total := units * rate
Assumption: the delivery will arrive today
```

Ask `Calculate: total / 2` for the canonical result `4.5`. Send `Correction: units = 8` and the next calculation uses 8. Task completion, replacement or clearing retires the prior bindings. Correct ambiguous or compound changes by editing the task.

Only a whole operator request beginning with `Calculate:` selects the exact-answer contract. It still sends the ordinary chat request to the configured provider and can incur that provider's normal charge outside this offline study. It makes no second model call. Unknown names, duplicate definitions, cycles, explicit unresolved changes affecting the state, invalid expressions and zero divisors prevent a dependent calculation from reaching the provider. A source turn, inline observation, handoff or linked mission cannot invoke this shortcut. These restrictions preserve source review. No expression is inferred from model prose.

The local evaluator supports parentheses, unary signs, addition, subtraction, multiplication and division. It uses reduced integer fractions. Limits are 512 characters, 96 tokens, 16 nested operators or groups, 48 characters per literal and 96 digits per reduced component. Exact decimal expansions through 32 fractional places are printed as decimals. Other results use a reduced fraction. There is no host evaluation, unit conversion, code execution or function call. Ordinary questions get computed fields as context and their answers remain model output.

## Delivery and contamination

Keep ordinary dialogue by default. In Working context, enable **Isolate prior answers for independent questions** to try experimental separation. Both chat routes accept the boolean `independent` on each request. The browser reuses the setting until changed or the conversation is reopened. The [paired evaluation](../BENCHMARKS.md#long-horizon-reasoning-state) showed an accuracy regression, so general isolation is opt-in. Explicit formulas and assumption markers still activate structured labels in ordinary dialogue. Simple assignments alone retain the original prompt by default.

When isolation is enabled for independent questions under structured task scope, remove previous exchanges as whole pairs. Do not let their length influence recall pressure. Keep the existing bounded operator excerpt mechanism. An explicit calculation also skips opening and optional recall and does not inherit retained observations. A lexical follow-up can retain dialogue marked unverified. No raw response becomes a variable. This is a limited English heuristic. Implicit references can be missed, and a pronoun can admit a prior answer unnecessarily. Unstructured conversation still has ordinary history.

Measure before delivering. Preserve raw output and provider usage in the HAL result. On a successful exact request, classify the raw string as matched or replaced and commit the deterministic value with its own attribution. Discard provisional model deltas for this path. Emit the accepted value only after the storage transaction succeeds. A model failure, cancellation or stale commit cannot release a substitute answer. The browser displays the result origin and counts. API clients should read `assistantMessage.content` for the final answer. The raw HAL result is for diagnostics.

A task edit or ordinary correction also waits for a successful commit before publishing its acknowledgment. A failed model response leaves the previous bindings in force. An interrupted or unsuccessful stream removes the provisional message and warns the operator to confirm the saved state. Do not retry automatically. An interrupted client can miss a successful commit.

The receipt contains category counts, a digest, the decision to isolate, calculation status and zero-based dependency indexes into the active constraints. No raw task or model text is added to usage counters. Ordinary conversation logs still contain the operator's submission and committed reply.

## Scope of verification

The arithmetic path proves only the value of the supplied expression. It cannot prove a prose interpretation, derive an omitted variable, establish whether a source is authentic, or independently validate a free-form decision. Provider caching is still opt-in. The [long-horizon protocol](../../evaluation/long-horizon/protocol.md) remains outside production code.
