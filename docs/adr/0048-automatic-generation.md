# 0048 · Separate input planning from generation

Accepted for the chat and review pipelines. Extends [chat continuity](0047-chat-continuity.md).

## Decision

The input planner reserves space to reduce the chance of crowding out an answer. Previously, a selected input profile also imposed its reservation on completion length, even when the prompt was short. This could truncate reasoning or reject a valid larger provider maximum before dispatch.

* Keep input selection, compaction, scope boundaries and context limits. The existing `outputReservation` in a context configuration only controls input planning. A separate optional `generationLimit` selects an explicit maximum for HAL or SAL. An automatic input profile can carry that limit without opting in to new evidence allocations. The low-level adapter request retains its existing `outputReservation` field for compatibility. Only explicit generation limits populate it.
* Omit completion limits from automatic OpenAI-compatible requests unless the operator supplied one in a provider profile or on the CLI. Keep the provider's chosen field. Conflicting explicit limits fail before dispatch when the provider value exceeds the workspace maximum.
* The Messages codec needs a positive `max_tokens`. Size it after assembling the envelope, including system text, utility metadata and continuation messages. Subtract estimated input from the declared window. Constrain explicit maxima to that remaining space. With no window, prefer an explicit maximum and otherwise use the existing 16,000-unit fallback less estimated input. Validate the thinking budget against the actual request. A context declaration cannot establish a provider's separate output maximum.
* The workstation reports the remaining estimate after the saved compiled prompt, before generation. Provider usage remains distinct. Repetition detection only examines a short tail of visible text and is advisory. Never interrupt, retry or change an answer based on that hint or the meter.
* Preserve scope checks, incomplete-response handling, cancellation, transport timeouts and byte bounds. Preserve host request allowances and monetary reservations. Recheck operator-entered cost estimates before paid use because longer responses may cost more. The local ledger totals reservations and cannot guarantee a bill.
* Keep reproducible fixed-output studies explicit. No evaluation-specific logic enters runtime decisions.

## Limitations

Provider tokenizers and chat overhead can differ from the estimate. A provider can reject an unsupported output maximum, apply a shorter default or stop early. A declared window and a separate explicit maximum are useful for these cases. No discovery, paid request or model benchmark was required. See [offline checks](../BENCHMARKS.md#automatic-generation).
