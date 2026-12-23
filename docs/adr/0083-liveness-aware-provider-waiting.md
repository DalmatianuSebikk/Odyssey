# ADR 0083 — Liveness-aware provider waiting

A fixed timeout per provider request measured elapsed time, not provider health. The loopback profile cut every request after 120 seconds, so a thinking model that reasoned for two minutes failed its step although it was still working: 12 of 17 steps timed out across four surveys of one 27 billion parameter build.

## Decision

- **A step is cut only when the provider falls silent.** The idle timeout (`PROVIDER_IDLE_TIMEOUT_MS`, 120 seconds) starts with the request and resets on every response header and body chunk. A stalled stream fails with `Provider HTTP stream stalled: no data for N ms.`
- **The total cap stays and rises for loopback.** `timeoutMs` still bounds a whole request. The loopback profile (`local-openai`) waits at most 15 minutes (`MAX_PROVIDER_TIMEOUT_MS`), and the desk no longer hardcodes 120 seconds. Cloud profiles keep their current caps.
- **Buffered replies travel as a stream.** OpenAI-compatible requests ask for server-sent events even when the reply is used whole (assessment steps, critiques, structured conversation), so each chunk is a heartbeat. Chunks are assembled before any use; partial output never reaches a caller or the model's own next step. `local-openai` sets `includeStreamUsage` so token accounting covers streamed replies.
- **Anthropic protocol.** Stall detection applies where those requests already stream; buffered Anthropic calls stay non-streaming.
- **Known limit.** OpenAI-compatible profiles with `includeStreamUsage: false` (the cloud coder profile) keep buffered calls non-streaming until that endpoint is shown to accept `stream_options`.

## Consequences

- Thinking models can finish long steps: the measured 27 billion parameter build completed steps of 171 and 178 seconds. A model that spends the whole output budget on reasoning still fails its step with an incomplete reply; that is a model outcome, not a timeout.
- A provider that stalls now costs up to two minutes of silence before the step fails. Mission wall clock and step limits bound the rest.
- Assessment inference remains loopback only; streaming changes the transport of a reply, not where its data goes.

Validation: `bun check` (595 files); `bun test` (2,132 passed, 26,237 assertions across 214 files). Ollama 0.40.14 delivered a menu-constrained reply as 20 content chunks with a final usage chunk. With the new rule the same 27 billion parameter build hit no timeout in two runs and saved and ran a program in one; before, it timed out on 12 of 17 steps. See [Benchmarks](../BENCHMARKS.md#liveness-aware-provider-waiting).
