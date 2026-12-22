export interface SseEvent {
  readonly event: string | null;
  readonly data: string;
  readonly id: string | null;
}

export interface SseParseStats {
  readonly bytesRead: number;
  readonly eventCount: number;
}

/**
 * Bounded incremental Server-Sent Events (SSE) parser for streaming provider responses.
 * Handles arbitrary chunk splits, UTF-8 multibyte boundaries, CRLF/LF line endings,
 * multi-line `data:` blocks, and strict maximum byte limits.
 */
export async function parseSseStream(
  stream: ReadableStream<Uint8Array>,
  options: {
    readonly maxBytes: number;
    readonly onEvent: (event: SseEvent) => void;
  },
): Promise<SseParseStats> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytesRead = 0;
  let eventCount = 0;
  let buffer = "";

  let currentEvent: string | null = null;
  let currentId: string | null = null;
  let dataLines: string[] = [];

  const flushEvent = (): void => {
    if (dataLines.length === 0 && currentEvent === null && currentId === null) {
      return;
    }
    const event: SseEvent = {
      event: currentEvent,
      data: dataLines.join("\n"),
      id: currentId,
    };
    currentEvent = null;
    currentId = null;
    dataLines = [];
    if (event.data.length > 0 || event.event !== null) {
      eventCount += 1;
      options.onEvent(event);
    }
  };

  const processLine = (rawLine: string): void => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      flushEvent();
      return;
    }
    if (line.startsWith(":")) {
      return;
    }
    const colonIdx = line.indexOf(":");
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }
    if (field === "event") {
      currentEvent = value;
    } else if (field === "data") {
      dataLines.push(value);
    } else if (field === "id") {
      currentId = value;
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        bytesRead += value.byteLength;
        if (bytesRead > options.maxBytes) {
          throw new Error(
            `SSE response stream exceeded maximum bounded size (${options.maxBytes} bytes).`,
          );
        }
        buffer += decoder.decode(value, { stream: true });
        let newlineIdx = buffer.indexOf("\n");
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          processLine(line);
          newlineIdx = buffer.indexOf("\n");
        }
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) {
      const remainingLines = buffer.split("\n");
      for (const line of remainingLines) {
        processLine(line);
      }
    }
    flushEvent();
    return { bytesRead, eventCount };
  } catch (error) {
    // A parse or size failure can leave an otherwise healthy connection open.
    void reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Usage events are cumulative but may omit individual counts or send null placeholders. */
export function mergeUsageEvents(events: readonly Record<string, unknown>[]): Record<string, unknown> {
  const merged: Record<string, unknown> = Object.create(null);
  function copyCounts(target: Record<string, unknown>, source: object): void {
    for (const [key, count] of Object.entries(source)) {
      if (Number.isSafeInteger(count) && count >= 0) target[key] = count;
    }
  }
  for (const event of events) {
    copyCounts(merged, event);
    for (const key of ["prompt_tokens_details", "completion_tokens_details"]) {
      const details = event[key];
      if (!details || typeof details !== "object" || Array.isArray(details)) continue;
      const previous = merged[key];
      const counts: Record<string, unknown> = Object.create(null);
      if (previous && typeof previous === "object") copyCounts(counts, previous);
      copyCounts(counts, details);
      merged[key] = counts;
    }
  }
  return merged;
}
