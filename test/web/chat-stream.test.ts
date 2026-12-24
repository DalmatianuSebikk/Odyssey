/**
 * The workstation ends a chat turn on its terminal frame and never waits
 * forever on a stream that stops delivering (ADR 0097). The server sends a
 * keepalive comment every eight seconds; a body that never reaches EOF once
 * left the page on "Generating" after the reply was already stored.
 */
import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

interface Diagnostics {
  readonly lastEvent: string | null;
  readonly frames: number;
  readonly bytes: number;
  readonly waitedMs: number;
}
interface StreamModule {
  readonly consumeChatStream: (
    response: Response,
    onEvent: (event: string, data: string) => void,
    options?: { signal?: AbortSignal; idleTimeoutMs?: number },
  ) => Promise<{ ok: boolean; reason: string; frames: number; bytes: number }>;
  readonly ChatStreamStalled: new (diagnostics: Diagnostics) => Error & { diagnostics: Diagnostics };
  readonly STREAM_IDLE_TIMEOUT_MS: number;
}

const load = async () => (await import(resolve("src/web/static/chat-stream.js"))) as unknown as StreamModule;

const encoder = new TextEncoder();
const frame = (event: string, data: unknown) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const START = frame("start", { requestId: "request-1" });
const DELTA = frame("delta", { text: "hello" });
const DONE = frame("done", { ok: true });
const FAILURE = frame("error", { ok: false, error: "Stream interrupted unexpectedly." });

function body(chunks: Uint8Array[], { close = true }: { close?: boolean } = {}) {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      if (close) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return { response: new Response(stream), wasCancelled: () => cancelled };
}

function within<T>(promise: Promise<T>, ms = 2000): Promise<T> {
  return new Promise<T>((resolvePromise, reject) => {
    const timer = setTimeout(() => reject(new Error("the stream reader never settled")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolvePromise(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

describe("workstation chat stream reader", () => {
  test("finishes on the done frame although the body never closes", async () => {
    const { consumeChatStream } = await load();
    const { response, wasCancelled } = body([START, DELTA, DONE], { close: false });
    const events: string[] = [];

    const outcome = await within(consumeChatStream(response, (event) => { events.push(event); }));

    expect(outcome).toMatchObject({ ok: true, reason: "terminal" });
    expect(events).toEqual(["start", "delta", "done"]);
    // Nothing further can arrive: the reader releases the connection.
    expect(wasCancelled()).toBe(true);
  });

  test("re-splits frames across chunks and ignores keepalive comments", async () => {
    const { consumeChatStream } = await load();
    const cut = Math.floor(START.length / 2);
    const half = Math.floor(DELTA.length / 2);
    const { response } = body([
      START.slice(0, cut),
      concat([START.slice(cut), encoder.encode(": keepalive\n\n"), DELTA.slice(0, half)]),
      concat([DELTA.slice(half), FAILURE]),
    ]);
    const events: string[] = [];

    const outcome = await within(consumeChatStream(response, (event) => { events.push(event); }));

    expect(outcome).toMatchObject({ ok: false, reason: "terminal" });
    expect(events).toEqual(["start", "delta", "error"]);
  });

  test("a stalled stream is abandoned after the idle bound and reports what it received", async () => {
    const { consumeChatStream, ChatStreamStalled } = await load();
    const { response, wasCancelled } = body([START], { close: false });

    const attempt = within(consumeChatStream(response, () => {}, { idleTimeoutMs: 40 }));
    await expect(attempt).rejects.toBeInstanceOf(ChatStreamStalled);
    await attempt.catch((error: unknown) => {
      expect((error as { diagnostics: Diagnostics }).diagnostics).toMatchObject({
        lastEvent: "start",
        frames: 1,
        bytes: START.length,
      });
    });
    expect(wasCancelled()).toBe(true);
  });

  test("the idle bound outlasts several server keepalives", async () => {
    const { STREAM_IDLE_TIMEOUT_MS } = await load();
    expect(STREAM_IDLE_TIMEOUT_MS).toBeGreaterThanOrEqual(3 * 8_000);
  });

  test("a body that ends without a terminal frame reports EOF and keeps its last frame", async () => {
    const { consumeChatStream } = await load();
    const events: string[] = [];
    const open = body([START, DELTA]);
    expect(await consumeChatStream(open.response, (event) => { events.push(event); })).toMatchObject({ ok: true, reason: "eof" });
    expect(events).toEqual(["start", "delta"]);

    // A terminal frame written without its closing blank line is still a frame.
    const tail = body([encoder.encode("event: done\ndata: {}")]);
    events.length = 0;
    expect(await consumeChatStream(tail.response, (event) => { events.push(event); })).toMatchObject({ ok: true, reason: "eof" });
    expect(events).toEqual(["done"]);
  });

  test("an operator abort reaches the caller as AbortError", async () => {
    const { consumeChatStream } = await load();
    const controller = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(START);
      },
      pull() {
        return new Promise<void>((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(Object.assign(new Error("Aborted"), { name: "AbortError" })), { once: true });
        });
      },
    });

    const attempt = consumeChatStream(new Response(stream), () => {}, { signal: controller.signal });
    controller.abort();
    const failure = await attempt.catch((error: unknown) => error);
    expect((failure as { name?: string }).name).toBe("AbortError");
  });

  test("renderMarkdown terminates on bare heading prefixes during live streaming without infinite loops", async () => {
    const src = readFileSync(resolve("src/web/static/markdown.js"), "utf8");
    const instrumented = src
      .replace(/import \{ createIcon \} from "\/icons\.js";/, "const createIcon = () => document.createElement('svg');")
      .replace(/while \(index < lines\.length\) \{/, "let __guard = 0; while (index < lines.length) { if (++__guard > 5000) throw new Error('renderMarkdown infinite loop at index ' + index);");
    const prevDoc = (globalThis as { document?: unknown }).document;
    const mk = (tag: string) => ({
      tag, className: "", textContent: "", children: [] as unknown[], style: {} as Record<string, string>,
      setAttribute() {}, addEventListener() {},
      append(...nodes: unknown[]) { this.children.push(...nodes); },
      appendChild(node: unknown) { this.children.push(node); return node; },
    });
    (globalThis as { document?: unknown }).document = {
      createDocumentFragment: () => mk("#fragment"),
      createTextNode: (t: string) => ({ nodeType: 3, textContent: t }),
      createElement: (tag: string) => mk(tag),
    };
    try {
      const mod = (await import(`data:text/javascript;base64,${Buffer.from(instrumented).toString("base64")}`)) as {
        renderMarkdown: (source: string) => { children: unknown[] };
      };
      const report = "# Penetration Test Report\n\n---\n\n## 1. Recon\n\n### Findings\n- item 1\n\n#### Details\n```json\n{\"ok\":true}\n```\n";
      for (let i = 1; i <= report.length; i++) {
        expect(() => mod.renderMarkdown(report.slice(0, i))).not.toThrow();
      }
      for (const bare of ["# ", "## ", "### ", "#### ", "##### ", "###### ", "intro\n## ", "### \t"]) {
        expect(() => mod.renderMarkdown(bare)).not.toThrow();
      }

      // Verify full GFM rendering: tables, nested/loose/task lists, h5/h6, blockquotes, recursive inline formatting.
      const rich = [
        "# Main Title",
        "##### Deep Heading",
        "",
        "| # | Sev | Finding |",
        "|---:|:---:|---|",
        "| 1 | **CRITICAL** | **Hash `9283f1b2`** & `a|b` |",
        "",
        "1. First lead",
        "   - nested bullet with ~~strike~~ and `snake_case_var`",
        "   - [x] verified check",
        "   - [ ] pending check",
        "",
        "2. Second lead",
        "",
        "> Quoted note",
        "> - inside quote",
        "",
        "[safe](https://example.com) and [blocked](javascript:alert(1))",
      ].join("\n");
      const frag = mod.renderMarkdown(rich) as unknown as { children: Array<Record<string, unknown>> };
      const collectTags = (node: Record<string, unknown>, out: string[] = []): string[] => {
        if (typeof node.tag === "string") out.push(node.tag);
        if (Array.isArray(node.children)) {
          for (const child of node.children) {
            if (child && typeof child === "object") collectTags(child as Record<string, unknown>, out);
          }
        }
        return out;
      };
      const tags = collectTags(frag);
      expect(tags).toContain("table");
      expect(tags).toContain("thead");
      expect(tags).toContain("tbody");
      expect(tags).toContain("ol");
      expect(tags).toContain("ul");
      expect(tags).toContain("input");
      expect(tags).toContain("del");
      expect(tags).toContain("blockquote");
      expect(tags).toContain("h6");
      expect(tags).toContain("a");
      // Loose ordered list stays a single <ol> with both items and nested <ul>.
      const ols = frag.children.filter((c) => c.tag === "ol");
      expect(ols).toHaveLength(1);
      expect((ols[0]?.children as unknown[])).toHaveLength(2);
      // Only the https link becomes an <a>; javascript: stays plain text.
      expect(tags.filter((t) => t === "a")).toHaveLength(1);
    } finally {
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });
});

function concat(parts: Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}
