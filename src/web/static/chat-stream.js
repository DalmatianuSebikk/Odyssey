// Chat stream reader of the workstation. ES module, no DOM.
//
// A turn is complete when its terminal frame (done or error) has arrived, so
// the reader stops there instead of waiting for the body to end: a connection
// that stays open after the last frame must not keep the page on
// "Generating" (ADR 0097). The server keeps a turn alive with a comment every
// eight seconds; a body that delivers nothing for longer than the idle bound
// is abandoned with what it received so far, and the caller reloads the
// stored turn.

export const STREAM_IDLE_TIMEOUT_MS = 30_000;

export class ChatStreamStalled extends Error {
  constructor(diagnostics) {
    super("The chat stream stopped delivering data.");
    this.name = "ChatStreamStalled";
    this.diagnostics = diagnostics;
  }
}

/**
 * @param {Response} response the server-sent event stream
 * @param {(event: string, data: string) => void} onEvent receives every frame that carries data
 * @param {{ signal?: AbortSignal, idleTimeoutMs?: number }} [options]
 * @returns {Promise<{ ok: boolean, reason: "terminal" | "eof", frames: number, bytes: number }>}
 */
export async function consumeChatStream(response, onEvent, { signal, idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS } = {}) {
  if (!response.body) throw new Error("The chat stream has no body.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let aborted = false;
  const release = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", () => { aborted = true; release(); }, { once: true });

  let buffer = "";
  let frames = 0;
  let bytes = 0;
  let lastEvent = null;
  let idleSince = Date.now();
  let timer = null;
  let terminal = null;

  const frame = (text) => {
    let eventType = "message";
    const dataLines = [];
    for (const line of text.split("\n")) {
      if (line.startsWith("event:")) eventType = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    const data = dataLines.join("\n");
    // A keepalive comment carries neither an event nor data.
    if (!data) return;
    frames += 1;
    lastEvent = eventType;
    onEvent(eventType, data);
    if (eventType === "done") terminal = { ok: true, reason: "terminal" };
    else if (eventType === "error") terminal = { ok: false, reason: "terminal" };
  };

  try {
    while (terminal === null) {
      const chunk = reader.read();
      const guarded = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new ChatStreamStalled({
            lastEvent,
            frames,
            bytes,
            waitedMs: Date.now() - idleSince,
          }));
        }, idleTimeoutMs);
      });
      const { value, done } = await Promise.race([chunk, guarded]).finally(() => clearTimeout(timer));
      if (done) break;
      bytes += value.byteLength;
      idleSince = Date.now();
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1 && terminal === null) {
        frame(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
      }
    }
    if (terminal === null) {
      buffer += decoder.decode();
      if (buffer.trim() !== "") frame(buffer);
      terminal = { ok: true, reason: "eof" };
    }
  } catch (error) {
    release();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (aborted) {
    release();
    throw new DOMException("The operator stopped the turn.", "AbortError");
  }
  if (terminal.reason === "terminal") release();
  return { ...terminal, frames, bytes };
}
