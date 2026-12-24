import type {
  ConversationId,
  MissionId,
  ProviderEgressDataClass,
  RunId,
} from "../../contracts/index.ts";

export interface HalHttpRequestMetadata {
  readonly missionId: MissionId;
  readonly runId: RunId | null;
  readonly conversationId: ConversationId | null;
  readonly dataClass: ProviderEgressDataClass;
  readonly model: string;
  readonly operation: string;
}

export interface HalHttpRequest {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | null;
  readonly timeoutMs: number;
  // Cut the request when no data has arrived for this long; the total cap still applies.
  readonly idleTimeoutMs?: number;
  /**
   * Optional absolute ceiling (ms) when an SSE parser proves active token generation
   * via `response.signalActivity()`. Each semantic token event slides the deadline
   * forward up to this cap so actively thinking/generating models are never cut off
   * prematurely while stalled or keepalive-only connections still time out cleanly.
   */
  readonly maxStreamTimeoutMs?: number;
  readonly metadata: HalHttpRequestMetadata;
  readonly signal?: AbortSignal;
}

export type HalTransportAbortReason = "cancelled" | "idle" | "timeout" | "max-duration";

export interface HalHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: ReadableStream<Uint8Array> | null;
  readonly textBody?: string;
  /** Aborted only by the caller or the fetch deadline, including during reads. */
  readonly bodySignal?: AbortSignal;
  /** Signal semantic token activity (thinking/text/tool args) to slide active stream liveness. */
  readonly signalActivity?: () => void;
  /** Exact abort reason recorded by the transport when `bodySignal` aborted. */
  readonly abortReason?: () => HalTransportAbortReason | null;
}

export type HalTransportDecision =
  | {
      readonly ok: true;
      readonly response: HalHttpResponse;
      readonly latencyMs: number;
    }
  | {
      readonly ok: false;
      readonly errorCode: "egress-denied" | "timeout" | "adapter-error" | "cancelled";
      readonly message: string;
      readonly retryable: boolean;
      readonly latencyMs: number;
    };

export type HalTransport = (request: HalHttpRequest) => Promise<HalTransportDecision>;

export const MAX_PROVIDER_RESPONSE_BYTES = 16 * 1024 * 1024;

export async function readBoundedResponseText(
  response: HalHttpResponse,
  maxBytes: number = MAX_PROVIDER_RESPONSE_BYTES,
): Promise<string> {
  if (response.textBody !== undefined) {
    const encoder = new TextEncoder();
    if (encoder.encode(response.textBody).byteLength > maxBytes) {
      throw new Error(
        `Provider response body exceeded maximum bounded size (${maxBytes} bytes).`,
      );
    }
    return response.textBody;
  }
  if (response.body === null) {
    return "";
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytesRead = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        bytesRead += value.byteLength;
        if (bytesRead > maxBytes) {
          throw new Error(
            `Provider response body exceeded maximum bounded size (${maxBytes} bytes).`,
          );
        }
        text += decoder.decode(value, { stream: true });
      }
    }
    text += decoder.decode();
    return text;
  } catch (error) {
    // A parse or size failure can leave an otherwise healthy connection open.
    void reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function defaultSleep(ms:number,signal?:AbortSignal):Promise<void> {
  return new Promise(resolve=>{
    if(signal?.aborted) return resolve();
    const timer=setTimeout(done,ms);
    function done(){
      clearTimeout(timer);
      signal?.removeEventListener("abort",done);
      resolve();
    }
    signal?.addEventListener("abort",done,{once:true});
  });
}

export interface RetryExecutionResult {
  readonly decision: HalTransportDecision;
  readonly requestCount: number;
  readonly totalLatencyMs: number;
}

const RATE_LIMIT_BACKOFF_MS = [2_000, 5_000, 10_000] as const;
const MIN_RETRY_AFTER_MS = 500;
const MAX_RETRY_AFTER_MS = 30_000;

/** Parse an HTTP `Retry-After` header (seconds or HTTP-date) clamped to [500ms, 30s]. */
export function parseRetryAfterMs(
  headers: Readonly<Record<string, string>>,
  nowMs: number = Date.now(),
): number | null {
  let raw: string | undefined;
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === "retry-after") {
      raw = v.trim();
      break;
    }
  }
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const secs = Number(raw);
    if (!Number.isFinite(secs) || secs < 0) return null;
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, Math.round(secs * 1000)));
  }
  const parsedDate = Date.parse(raw);
  if (!Number.isFinite(parsedDate)) return null;
  const delta = parsedDate - nowMs;
  if (delta <= 0) return MIN_RETRY_AFTER_MS;
  return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, Math.round(delta)));
}

/**
 * Execute an outbound provider request with bounded retries for transient
 * network/timeout/429/5xx failures. Never retries egress denials or 4xx auth/schema errors.
 * Every attempt goes through `transport` (and therefore through CHANDRA egress authorization).
 */
export async function executeWithRetries(input: {
  readonly request: HalHttpRequest;
  readonly transport: HalTransport;
  readonly maxRetries: number;
  /** Additional retries permitted strictly for HTTP 429 rate limits (unbilled pre-inference rejections). */
  readonly rateLimitRetries?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly nowMs?: () => number;
}): Promise<RetryExecutionResult> {
  const sleep = input.sleep ?? ((ms:number)=>defaultSleep(ms,input.request.signal));
  const nowMs = input.nowMs ?? Date.now;
  const maxGeneralAttempts = Math.max(1, input.maxRetries + 1);
  const maxRateLimitRetries = Math.max(input.maxRetries, input.rateLimitRetries ?? 0);
  const maxAttempts = Math.max(maxGeneralAttempts, maxRateLimitRetries + 1);
  let requestCount = 0;
  let totalLatencyMs = 0;
  let rateLimitAttempts = 0;
  let lastDecision: HalTransportDecision | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (input.request.signal?.aborted) {
      return {
        decision: {
          ok: false,
          errorCode: "cancelled",
          message: "Generation cancelled by operator.",
          retryable: false,
          latencyMs: 0,
        },
        requestCount,
        totalLatencyMs,
      };
    }
    const decision = await input.transport(input.request);
    // A gate refusal occurs before a transport request leaves the workstation.
    if(decision.ok || decision.errorCode!=="egress-denied") requestCount += 1;
    lastDecision = decision;

    const hasGeneralRetry = attempt + 1 < maxGeneralAttempts;
    if (!decision.ok) {
      totalLatencyMs += decision.latencyMs;
      if (
        decision.retryable &&
        decision.errorCode !== "egress-denied" &&
        decision.errorCode !== "cancelled" &&
        !input.request.signal?.aborted &&
        hasGeneralRetry
      ) {
        await sleep(Math.min(2000, 250 * (attempt + 1)));
        continue;
      }
      return { decision, requestCount, totalLatencyMs };
    }

    const status = decision.response.status;
    const isRateLimit = status === 429;
    const canRetryStatus = isRateLimit
      ? rateLimitAttempts < maxRateLimitRetries
      : isRetryableHttpStatus(status) && hasGeneralRetry;

    if (canRetryStatus && !input.request.signal?.aborted) {
      // Drain/cancel body before retrying so connections are not leaked.
      if (decision.response.body !== null) {
        try {
          await decision.response.body.getReader().cancel();
        } catch {
          // Ignore stream cancel errors on retryable response.
        }
      }
      totalLatencyMs += decision.latencyMs;
      let delayMs: number;
      if (isRateLimit) {
        const retryAfter = parseRetryAfterMs(decision.response.headers, nowMs());
        const fallbackMs = RATE_LIMIT_BACKOFF_MS[Math.min(rateLimitAttempts, RATE_LIMIT_BACKOFF_MS.length - 1)]!;
        delayMs = retryAfter ?? fallbackMs;
        rateLimitAttempts += 1;
      } else {
        delayMs = Math.min(2000, 300 * (attempt + 1));
      }
      await sleep(delayMs);
      if (input.request.signal?.aborted) {
        return {
          decision: {
            ok: false,
            errorCode: "cancelled",
            message: "Generation cancelled by operator.",
            retryable: false,
            latencyMs: 0,
          },
          requestCount,
          totalLatencyMs,
        };
      }
      continue;
    }

    // Fetch finalizes the last attempt's latency when its body finishes.
    // Injected transports can continue to provide fixed measurements.
    return {
      decision,
      requestCount,
      get totalLatencyMs() { return totalLatencyMs + decision.latencyMs; },
    };
  }

  return {
    decision: lastDecision ?? {
      ok: false,
      errorCode: "adapter-error",
      message: "Transport executed zero attempts.",
      retryable: false,
      latencyMs: 0,
    },
    requestCount,
    totalLatencyMs,
  };
}

export interface EgressGateDecision {
  readonly allowed: boolean;
  readonly canonicalEndpoint: string | null;
  readonly reasonCode: string;
  readonly reason: string;
}

// Keep the request alive until EOF, cancellation or failure. Explicitly
// interrupt pending reads even for fetch implementations that ignore abort.
function bindResponseBody(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  cleanup: () => void,
  onChunk?: () => void,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let active = true;
  function finish() {
    active = false;
    signal.removeEventListener("abort", abort);
    cleanup();
  }
  function cancel(reason: unknown) {
    finish();
    void reader.cancel(reason).catch(() => {});
    reader.releaseLock();
  }
  let controller: ReadableStreamDefaultController<Uint8Array>;
  function abort() {
    controller.error(signal.reason);
    cancel(signal.reason);
  }
  return new ReadableStream<Uint8Array>({
    start(target) {
      controller = target;
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    },
    async pull(target) {
      try {
        const chunk = await reader.read();
        if (!active) return;
        if (!chunk.done) {
          if (chunk.value) target.enqueue(chunk.value);
          onChunk?.();
          return;
        }
        target.close();
      } catch (error) {
        if (!active) return;
        target.error(error);
      }
      finish();
      reader.releaseLock();
    },
    cancel,
  }, { highWaterMark: 0 });
}

/**
 * Create a live fetch-backed HalTransport that ALWAYS executes an explicit
 * CHANDRA egress authorization check before issuing any HTTP request,
 * disables redirects (`redirect: "error"` to prevent allowlist bypass),
 * and enforces per-request timeouts.
 */
export function createFetchHalTransport(input: {
  readonly authorizeEgress: (request: HalHttpRequest) => EgressGateDecision;
  readonly fetchImpl?: typeof fetch;
}): HalTransport {
  const fetchImpl = input.fetchImpl ?? fetch;

  return async (request: HalHttpRequest): Promise<HalTransportDecision> => {
    const startMs = Date.now();
    const auth = input.authorizeEgress(request);
    if (!auth.allowed || auth.canonicalEndpoint === null) {
      return {
        ok: false,
        errorCode: "egress-denied",
        message: `${auth.reasonCode}: ${auth.reason}`,
        retryable: false,
        latencyMs: Date.now() - startMs,
      };
    }

    if (request.signal?.aborted) {
      return {
        ok: false,
        errorCode: "cancelled",
        message: "Generation cancelled by operator.",
        retryable: false,
        latencyMs: Date.now() - startMs,
      };
    }

    const controller = new AbortController();
    let timedOut = false;
    let cancelledByCaller = false;
    let stalled = false;
    let abortCause: HalTransportAbortReason | null = null;
    const onCallerAbort = () => {
      cancelledByCaller = true;
      abortCause = "cancelled";
      controller.abort();
    };
    request.signal?.addEventListener("abort", onCallerAbort, { once: true });

    const maxTotalMs =
      typeof request.maxStreamTimeoutMs === "number" &&
      Number.isFinite(request.maxStreamTimeoutMs) &&
      request.maxStreamTimeoutMs > request.timeoutMs
        ? request.maxStreamTimeoutMs
        : request.timeoutMs;
    const absoluteDeadlineAt = startMs + maxTotalMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const armDeadline = (ms: number, cause: "timeout" | "max-duration") => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        abortCause = cause;
        controller.abort(
          new Error(
            cause === "max-duration"
              ? `Provider HTTP stream reached maximum active duration (${maxTotalMs} ms).`
              : `Provider HTTP request timed out after ${request.timeoutMs} ms.`,
          ),
        );
      }, Math.max(0, ms));
    };
    armDeadline(request.timeoutMs, "timeout");

    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const idle = request.idleTimeoutMs ?? 0;
    // Progress resets the idle clock; semantic token activity can slide the deadline up to maxTotalMs.
    const armIdle = () => {
      clearTimeout(idleTimer);
      if (idle <= 0) return;
      idleTimer = setTimeout(() => {
        stalled = true;
        abortCause = "idle";
        controller.abort(new Error(`Provider HTTP stream stalled: no data for ${idle} ms.`));
      }, idle);
    };
    armIdle();
    let finishedAt: number | undefined;
    const signalActivity = () => {
      if (finishedAt !== undefined || controller.signal.aborted) return;
      armIdle();
      if (maxTotalMs <= request.timeoutMs) return;
      const remainingCap = absoluteDeadlineAt - Date.now();
      if (remainingCap <= 0) return;
      if (remainingCap <= request.timeoutMs) {
        armDeadline(remainingCap, "max-duration");
      } else {
        armDeadline(request.timeoutMs, "timeout");
      }
    };
    const cleanup = () => {
      finishedAt = Date.now();
      clearTimeout(timer);
      clearTimeout(idleTimer);
      request.signal?.removeEventListener("abort", onCallerAbort);
    };

    try {
      const response = await fetchImpl(auth.canonicalEndpoint, {
        method: request.method,
        headers: { ...request.headers },
        ...(request.body !== null ? { body: request.body } : {}),
        signal: controller.signal,
        redirect: "error",
      });
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      const body = response.body === null
        ? null
        : bindResponseBody(response.body, controller.signal, cleanup, armIdle);
      if (body === null) cleanup();
      else armIdle();
      return {
        ok: true,
        response: {
          status: response.status,
          headers,
          body,
          bodySignal: controller.signal,
          signalActivity,
          abortReason: () => abortCause,
        },
        get latencyMs() { return (finishedAt ?? Date.now()) - startMs; },
      };
    } catch (error) {
      cleanup();
      const latencyMs = Date.now() - startMs;
      if (cancelledByCaller || request.signal?.aborted) {
        return {
          ok: false,
          errorCode: "cancelled",
          message: "Generation cancelled by operator.",
          retryable: false,
          latencyMs,
        };
      }
      if (timedOut || stalled) {
        return {
          ok: false,
          errorCode: "timeout",
          message: stalled
            ? `Provider HTTP stream stalled: no data for ${idle} ms.`
            : `Provider HTTP request timed out after ${request.timeoutMs} ms.`,
          retryable: true,
          latencyMs,
        };
      }
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        errorCode: "adapter-error",
        message: `Provider HTTP transport error: ${detail}`,
        retryable: true,
        latencyMs,
      };
    }
  };
}
