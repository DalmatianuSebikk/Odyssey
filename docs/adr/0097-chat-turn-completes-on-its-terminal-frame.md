# ADR 0097 — A chat turn completes on its terminal frame

Accepted 24 December 2026 on the operator's report, in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md) follow-up: the workstation stayed on "Generating" although the reply was stored.

## Context

The operator reported the page frozen on "Generating" while the server had already stored the reply. The evidence: the reply was persisted 13.8 s after the prompt; the server process stayed alive and idle; the database holds exactly one such turn and no chat request since.

## Diagnosis

- **The server delivers correctly.** Over a raw socket against the real `odyssey serve`, each `delta` frame arrived as produced, the response ended right after `done`, and the keepalive comment reached the wire at 8 s.
- **The parser and the renderer are sound.** A keepalive frame parses to empty data and is ignored. The markdown renderer takes microseconds for the real reply.
- **The `finally` block cannot leave "Generating".** It clears the streaming flag and re-renders the header before any awaited call.
- **Real-browser baselines complete.** In headless Chromium against the real server and a scripted provider, a plain streaming turn and a reasoning-first 16 s turn with a mid-stream keepalive both reached "Ready" with the reply rendered.
- **So the page can stay on "Generating" only while `fetch` or `reader.read()` never settles.** The client ended a turn on the end of the response body, not on the terminal `done` frame, and it had no liveness bound: the server's keepalive comments were ignored, so a body that never reached its end, or stopped delivering bytes, left the turn pending forever although every frame, including `done`, had arrived.

What made the body stall or stay open in the operator's browser was not observed. It lies outside this checkout (a buffering proxy, a suspended tab, the browser engine).

## Decision

- **A static module, `chat-stream.js`.** `consumeChatStream(response, onEvent, { signal, idleTimeoutMs })` reads the body, splits frames, skips comment frames and hands each event to the caller. It returns on the terminal frame (`done` is success, `error` is not) and cancels the reader, so the connection is released and the turn never waits for the end of the body. If the body ends first, it handles a leftover frame and reports that.
- **A liveness bound.** If no bytes arrive for 30 s (the server keeps the stream alive every 8 s), the read is cancelled and a `ChatStreamStalled` error carries what was received: the last frame, the frame count, the byte count and the wait.
- **In the page.** A stall records a system event, "Stream stalled", with those details, sets a clear error, and the existing finalisation clears the flag, re-renders the header and reloads the conversations, which brings the stored reply.

## Consequences

If the trigger recurs, the page either completes on the `done` frame or reports the stall with diagnostics within 30 s instead of freezing silently. The diagnosis is reproducible in a unit test: the old loop, moved unchanged into the module, failed five of the six tests.

Validation: `bun check` (608 files); `bun test` (2,217 passed across 223 files), including a body that never closes after its `done` frame, a stalled body, a frame split across chunks and an operator abort. In headless Chromium against the real server with the fix, a streaming turn reached "Ready" with the reply rendered.

[ADR 0092](0092-worker-network-shell-and-plan-limits.md) · [Code map](../CODEMAP.md)
