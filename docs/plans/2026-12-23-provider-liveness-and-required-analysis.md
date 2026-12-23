# Provider liveness-aware waiting and required field analysis Implementation Plan

> For the executing agent: use godmode:inline-execution or godmode:delegated-execution
> to run this plan task by task. Steps use checkboxes for tracking.

**Goal:** A model step is cut only when the model sends nothing for two minutes (Part A), and an operator can require one isolated Python analysis before a field survey may finish (Part B).
**Design:** this file (approved settings: idle 120 s, total 15 min for loopback, cloud caps unchanged; wire streaming for OpenAI-compatible endpoints; `--require-analysis` only). ADR 0083 and ADR 0084 are written in A5 and B4.
**Architecture:** Part A changes the shared provider transport and adapter only, so chat, laboratory, field and critic calls all get the same waiting rule. Part B pins one boolean into the engagement revision and lets the field menu derive its offers from it.
**Stack:** Bun 1.4.4, TypeScript, `bun test`, Ollama 0.40.14, Docker Desktop worker.

## Global Constraints

- No new dependencies. CHANDRA stays the only egress gate. No partial model output ever reaches a caller: streamed bytes are a heartbeat, the reply is still parsed whole.
- Cloud profiles keep their current timeouts. Custom profile validation stays bounded by `MAX_PROVIDER_TIMEOUT_MS`.
- Commit with `git -c user.name="Odyssey contributors" -c user.email="70603934+DalmatianuSebikk@users.noreply.github.com"`; single-line subjects; push once at the end.
- Baseline before this plan: `bun test` 2,123 pass / 213 files; `bun check` 594 files.
- Documents never contain real names or private paths.

## Review Focus

1. A server that ignores `stream: true` and answers with plain JSON (fake transports, older servers): the reply must still parse (A3).
2. A thinking model that spends the whole token budget on reasoning returns an empty answer: it is a failed step, never a liveness failure (A4 records it).
3. A request without `idleTimeoutMs` (inventory GETs, every fake transport): behaviour byte-for-byte unchanged (A1).
4. A stream that sends headers and then falls silent: the idle rule must cut it, not the 15 min cap (A1).
5. `--require-analysis` without a reviewed worker: creation refuses instead of starting a survey that cannot finish (B2).

## Sources

- Ollama 0.40.14 streaming checked 2026-12-23 on the installed 27B: reasoning arrives as `delta.reasoning`, the last chunk carries `usage` with empty `choices`, then `data: [DONE]`.
- Code anchors read on 2026-12-23 (line numbers in each task).

## File Map

| File | Action | Responsibility |
|---|---|---|
| `src/hal/provider/transport.ts` | Modify | Idle abort next to the total cap |
| `test/hal/provider-stream-lifecycle.test.ts` | Modify | Stall, steady-stream and legacy-timeout tests |
| `src/hal/provider/profile.ts` | Modify | Idle constant, loopback cap, streamed usage |
| `src/harness/engagement-desk.ts` | Modify | Drop hardcoded timeouts; `requireAnalysis` input and status |
| `src/hal/provider/adapter.ts` | Modify | Wire streaming and idle timeout for every inference request |
| `test/hal/provider-wire-stream.test.ts` | Create | Buffered steps over SSE and JSON |
| `scripts/verify-field-python.ts` | Use | Re-run under the new rule |
| `src/contracts/engagement.ts` | Modify | `requiredAnalysis` in the revision |
| `src/cli/main.ts` | Modify | `--require-analysis` |
| `src/hal/types.ts`, `src/hal/runtime.ts`, `src/hal/provider/assessment-menu.ts` | Modify | `reviewOffered` menu flag and its validation |
| `src/harness/field-web-workflow.ts`, `src/hal/provider/field-web-menu.ts` | Modify | Required-analysis offers and prompt line |
| `docs/adr/0083-liveness-aware-provider-waiting.md`, `docs/adr/0084-required-field-analysis.md` | Create | Decisions |

## Part A — liveness-aware waiting

### Task A1: idle abort in the shared transport

**Files:**
- Modify: `src/hal/provider/transport.ts:22` (request type), `:221-267` (`bindResponseBody`), `:275-380` (`createFetchHalTransport`)
- Test: `test/hal/provider-stream-lifecycle.test.ts` (append one `describe`; reuse its request and authorization helpers from the existing block near line 35)

**Interfaces:**
- Produces: `HalHttpRequest.idleTimeoutMs?: number`; `bindResponseBody(body, signal, cleanup, onChunk?: () => void): ReadableStream<Uint8Array>`.

- [x] **Step 1: Write the failing tests**

```ts
function chunkedResponse(chunks: readonly string[], delays: readonly number[]): Response {
  const encoder = new TextEncoder();
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index >= chunks.length) { controller.close(); return; }
      await new Promise(resolve => setTimeout(resolve, delays[index] ?? 0));
      controller.enqueue(encoder.encode(chunks[index]!));
      index += 1;
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
}

test("a stream that falls silent is cut by the idle timeout", async () => {
  const transport = createFetchHalTransport({ authorizeEgress, fetchImpl: async () => chunkedResponse(["{\"a\":", "1}"], [0, 400]) });
  const decision = await transport(request({ idleTimeoutMs: 100, timeoutMs: 5000 }));
  expect(decision.ok).toBe(false);
  expect(decision).toMatchObject({ errorCode: "timeout", message: "Provider HTTP stream stalled: no data for 100 ms." });
});

test("steady chunks outlast the idle timeout until the body ends", async () => {
  const transport = createFetchHalTransport({ authorizeEgress, fetchImpl: async () => chunkedResponse(["a", "b", "c", "d", "e", "f"], [60, 60, 60, 60, 60, 60]) });
  const decision = await transport(request({ idleTimeoutMs: 100, timeoutMs: 5000 }));
  expect(decision.ok).toBe(true);
  if (decision.ok) expect(await new Response(decision.response.body).text()).toBe("abcdef");
});

test("without an idle timeout only the total cap applies", async () => {
  const transport = createFetchHalTransport({ authorizeEgress, fetchImpl: async () => chunkedResponse(["a", "b"], [0, 400]) });
  const decision = await transport(request({ timeoutMs: 5000 }));
  expect(decision.ok).toBe(true);
});
```

`request(overrides)` merges the overrides into the existing request helper (idle 100 ms, total 5000 ms here).

- [x] **Step 2: Run it and confirm it fails** (Actual: 71 pass, 2 fail.)

Run: `bun test test/hal/provider-stream-lifecycle.test.ts`
Expected: FAIL, first test resolves `ok: true`; `bun check` reports `idleTimeoutMs` missing from `HalHttpRequest`.

- [x] **Step 3: Implement**

In `transport.ts`: add `idleTimeoutMs?: number` to `HalHttpRequest` (abort when no response bytes arrive for this long; `timeoutMs` stays the total cap). `bindResponseBody` takes `onChunk?: () => void` and calls it after every read that is not `done`. In `createFetchHalTransport`: `let stalled = false;` an idle timer armed at request start when `request.idleTimeoutMs !== undefined`, cleared in `cleanup`, re-armed by passing the arming function as `onChunk`; when it fires set `stalled = true` and abort the controller with `Error(\`Provider HTTP stream stalled: no data for ${request.idleTimeoutMs} ms.\`)`. In the error mapping treat `timedOut || stalled` as `errorCode: "timeout"` with the stalled message when `stalled`.

- [x] **Step 4: Run it and confirm it passes** (Actual: 73 pass.)

Run: `bun test test/hal/provider-stream-lifecycle.test.ts && bun check`
Expected: PASS, all tests in the file; no type errors.

- [x] **Step 5: Commit** — `git add -A && git -c user.name="Odyssey contributors" -c user.email="70603934+DalmatianuSebikk@users.noreply.github.com" commit -m "Abort stalled provider streams on an idle timeout"` (Actual: 485396e.)

### Task A2: loopback cap and streamed usage

**Files:**
- Modify: `src/hal/provider/profile.ts:76` (`MAX_PROVIDER_TIMEOUT_MS`), `:131-133` (`local-openai`), add `export const PROVIDER_IDLE_TIMEOUT_MS = 120_000;` after line 76
- Modify: `src/harness/engagement-desk.ts:408` and `:412` (remove `timeoutMs: 120000`)
- Test: the existing provider profile test file (`rg -l "local-openai" test/hal`)

**Interfaces:**
- Produces: `PROVIDER_IDLE_TIMEOUT_MS` (profile.ts), consumed by A3.

- [x] **Step 1: Write the failing test**

```ts
test("the loopback profile waits fifteen minutes in total and counts streamed usage", () => {
  expect(BUILTIN_PROVIDER_PROFILES["local-openai"]).toMatchObject({ timeoutMs: 900_000, includeStreamUsage: true });
  expect(PROVIDER_IDLE_TIMEOUT_MS).toBe(120_000);
  expect(buildOpenAiChatBody({ profile: BUILTIN_PROVIDER_PROFILES["local-openai"]!, messages, stream: true }).stream_options).toEqual({ include_usage: true });
});
```

- [x] **Step 2: Run it and confirm it fails**

Run: `bun test <that file>`
Expected: FAIL, `timeoutMs: 120000` received.

- [x] **Step 3: Implement** the three edits above (the desk inherits the builtin timeout).

- [x] **Step 4: Run `bun test test/hal test/cli test/harness && bun check`**

Expected: PASS. Fix only expectations that pin the old 120000 ms value for the loopback profile.

- [x] **Step 5: Commit** — "Raise the loopback provider cap to fifteen minutes and count streamed usage"

### Task A3: wire streaming and idle timeout in the adapter

**Files:**
- Modify: `src/hal/provider/adapter.ts:299-300` (streaming flags), the OpenAI body call (`stream:` argument), `isSseResponse`, the `httpRequest` object (`timeoutMs` line)
- Create: `test/hal/provider-wire-stream.test.ts` (build the adapter the way `test/hal/provider.test.ts` does; grep `Adapter(` there)

**Interfaces:**
- Consumes: `PROVIDER_IDLE_TIMEOUT_MS` (A2), `idleTimeoutMs` (A1).

- [x] **Step 1: Real check** — one request to Ollama with `stream: true` and the menu `response_format: json_schema` on the 7B model. Expected: `data:` chunks whose `delta.content` joins into the JSON reply and a final usage chunk. Record the outcome under this checkbox.

- [x] **Step 2: Write the failing tests** (fake transport; SSE body built from `data: {...}\n\n` lines)

```ts
test("a buffered assessment step streams on the wire and is parsed whole", async () => {
  // request body: stream === true, stream_options.include_usage === true, response_format kept
  // fake transport answers an SSE stream: content deltas then a usage chunk with empty choices
  expect(result.ok).toBe(true);
  expect(result.output).toMatchObject({ assessmentIntent: "continue", capabilityProposals: [{ capabilityId: "web.inspect" }] });
  expect(result.telemetry?.streamed).toBe(true);
  expect(result.providerUsage?.output).toBe(12);
});

test("a JSON reply to a wire-streamed step still parses", async () => {
  // fake transport returns textBody JSON
  expect(result.ok).toBe(true);
  expect(result.telemetry?.streamed).toBe(false);
});

test("every inference request carries the idle timeout and Anthropic bodies stay unbuffered only when streaming", async () => {
  // seen OpenAI request: idleTimeoutMs === 120_000; Anthropic buffered step body: stream === false
});
```

- [x] **Step 3: Run it and confirm it fails**

Run: `bun test test/hal/provider-wire-stream.test.ts`
Expected: FAIL, first test sees `stream === false` in the captured body.

- [x] **Step 4: Implement**

```ts
const wireStream = this.profile.protocol === "openai-compatible" && !offer
  && (streamHandlers !== null || this.profile.includeStreamUsage === true);
```

Use `wireStream` for the OpenAI body `stream` and for `isSseResponse`; the Anthropic body keeps `isStreaming`; set `idleTimeoutMs: PROVIDER_IDLE_TIMEOUT_MS` on `httpRequest`. Deltas still reach handlers only through the existing `onDelta`. Known limit, recorded in the ADR: buffered calls on an OpenAI-compatible profile with `includeStreamUsage: false` (the cloud coder profile) stay non-streaming until that endpoint is shown to accept `stream_options`.

- [x] **Step 5: Run `bun test test/hal && bun check`** — Expected: PASS.

- [x] **Step 6: Commit** — "Stream buffered OpenAI-compatible replies on the wire and wait on liveness"

### Task A4: qualification with the thinking model

**Files:** use `scripts/verify-field-python.ts`; Create `docs/results/eng15-liveness-27b.json`; Modify `docs/BENCHMARKS.md` (new final section `## Liveness-aware provider waiting`)

- [x] Start the owned loopback target (`bun <scratch>/target.ts`, port 18765, long timeout). Run the product CLI with `CyberCrew/notmythos-8b:3.8-27b-uncensored` for both objectives once each (`engagement create … --local-model … --allow-private-addresses --max-actions 12`, then `advance`; approve and advance again if suspended). Expected: no step ends with `HAL timeout: … 120000 ms`; steps either complete or fail on empty or malformed replies.
- [x] One 7B run per objective as a regression check; `bun --no-env-file run scripts/verify-field-python.ts --owned-loopback <result.json>` still passes. Stop the target.
- [x] Record states, steps, failed reasons, tokens, latency and request log in the receipt and the BENCHMARKS section (reproduce commands use `--operator <operator recorded at creation>`).
- [x] Commit — "Measure thinking model steps under liveness-aware waiting"

### Task A5: decision and documents

- [x] Write `docs/adr/0083-liveness-aware-provider-waiting.md` (idle 120 s, total 15 min loopback, cloud caps unchanged, whole-reply parsing, heartbeat only, the cloud profile limit).
- [x] Update `docs/CODEMAP.md`, `docs/OPERATIONS.md`, `CHANGELOG.md`.
- [x] `bun check && bun test` — Expected: no type errors; all tests pass.
- [x] Commit — "Record the liveness-aware provider waiting decision"

## Part B — required field analysis

### Task B1: engagement revision

**Files:**
- Modify: `src/contracts/engagement.ts:51` (type), `:151` (strict key list), `:161-165` (rules), `:230-242` (return)
- Test: `test/contracts/field-web.test.ts`

**Interfaces:**
- Produces: `EngagementRevision.requiredAnalysis?: boolean`.

- [x] **Step 1: Write the failing test**

```ts
test("a field survey can require one isolated analysis", () => {
  expect(parseEngagementRevision(draft([...web, ...FIELD_WEB_PYTHON_CAPABILITIES], worker, { requiredAnalysis: true })).requiredAnalysis).toBe(true);
  expect(() => parseEngagementRevision(draft(web, undefined, { requiredAnalysis: true }))).toThrow("Required analysis needs isolated Python pinned to the engagement.");
  expect(() => parseEngagementRevision(draft([...web, "script.create", "script.revise"], worker, { requiredAnalysis: true }))).toThrow("Required analysis needs isolated Python pinned to the engagement.");
  expect(() => parseEngagementRevision(draft(web))).not.toThrow();
});
```

Extend the existing `draft` helper with an overrides argument.

- [x] **Step 2: Run `bun test test/contracts/field-web.test.ts`** — Expected: FAIL, unknown key `requiredAnalysis`.
- [x] **Step 3: Implement** the type, the key, a boolean check ("Engagement revision contains an invalid requiredAnalysis.") and the rule `requiredAnalysis === true` requires profile `field-web`, all three `FIELD_WEB_PYTHON_CAPABILITIES` and `workerEnvironmentDigest`; return it only when true.
- [x] **Step 4: Run it and confirm it passes**
- [x] **Step 5: Commit** — "Pin a required field analysis into the engagement revision"

### Task B2: desk and CLI

**Files:**
- Modify: `src/harness/engagement-desk.ts:60-77` (`CreateFieldWebInput`), `createField` (revision + refusal), `projectStatus`
- Modify: `src/cli/main.ts:225` (help), `BOOLEAN_FLAGS` (~414), field option check (~1478), `createField` call (~1527), stderr notices
- Tests: `test/cli/engagement-field.test.ts`, `test/harness/engagement-desk-field.test.ts`

**Interfaces:**
- Produces: `CreateFieldWebInput.requireAnalysis?: boolean`; status fields `requiredAnalysis: boolean`, `analysisSatisfied: boolean`; `export function fieldAnalysisSatisfied(actions: readonly AssessmentActionReceipt[]): boolean` in `src/harness/field-web-workflow.ts` (true when a `python.run` receipt succeeded with evidence) — consumed by B3.

- [ ] **Step 1: Write the failing CLI test**

```ts
test("the operator can require one analysis before a field survey finishes", async () => {
  const created = await createWithWorker("require-analysis", discoveredWorker(), ["--require-analysis"]);
  expect(created.err).toContain("Isolated Python analysis is required before this survey can finish.");
  expect(created.out.engagement.requiredAnalysis).toBe(true);
  expect(created.out.analysisSatisfied).toBe(false);
  const refused = await createWithWorker("require-no-worker", undefined, ["--require-analysis"]);
  expect(refused.exitCode).toBe(1);
  expect(refused.err).toContain("requires a reviewed qualified local Docker worker");
});
```

`createWithWorker` gains an optional extra-arguments parameter.

- [ ] **Step 2: Run `bun test test/cli/engagement-field.test.ts`** — Expected: FAIL, notice missing.
- [ ] **Step 3: Implement** input, refusal before any mission is created ("Required analysis requires a reviewed qualified local Docker worker."), status fields and limitation line "The operator requires one isolated Python analysis before this survey can finish." while unsatisfied, CLI flag, help `[--require-analysis]`, rejection outside field creation, notice. Desk e2e test: with `PYTHON_STEPS` and `requireAnalysis: true` the final status reports `analysisSatisfied: true`.
- [ ] **Step 4: Run `bun test test/cli/engagement-field.test.ts test/harness/engagement-desk-field.test.ts && bun check`** — Expected: PASS.
- [ ] **Step 5: Commit** — "Let the operator require an isolated analysis for a field survey"

### Task B3: the menu withholds review and completion

**Files:**
- Modify: `src/hal/types.ts:106`; `src/hal/runtime.ts:83-85` and the `done` rule (~271); `src/hal/provider/assessment-menu.ts:29`
- Modify: `src/harness/field-web-workflow.ts` (`fieldMenu`, `compileFieldStep`); `src/hal/provider/field-web-menu.ts`
- Tests: `test/harness/field-web-workflow.test.ts`, `test/hal/field-web-step.test.ts`, `test/harness/engagement-desk-field.test.ts`

**Interfaces:**
- Consumes: `fieldAnalysisSatisfied` (B2). Produces: `menu.reviewOffered?: boolean`.

- [ ] **Step 1: Write the failing tests**

```ts
test("a required analysis withholds review and completion until a program has run", () => {
  const menu = fieldMenu({ runId: "r", offers, python: null, verified: true, requiredAnalysis: true, analysisSatisfied: false });
  expect(menu.completionVerified).toBe(false);
  expect(menu.reviewOffered).toBe(false);
});

test("the menu refuses review while a required analysis has not run", () => {
  const request = menuRequest([root], { reviewOffered: false });
  expect(assessmentMenuSchema(request).properties.choice.enum).not.toContain("review");
  expect(parseAssessmentMenuResponse(R("review", "", "unclear"), request)).toEqual({ ok: false, reason: "Assessment choice was not offered." });
  expect(validateAssessmentStepOutput(reviewOutput, request)).toBe("Assessment review was not offered.");
  expect(systemOf(request)).toContain("The operator requires one isolated Python analysis before this survey can finish.");
});
```

- [ ] **Step 2: Run `bun test test/harness/field-web-workflow.test.ts test/hal/field-web-step.test.ts`** — Expected: FAIL, `reviewOffered` unknown and `review` still offered.
- [ ] **Step 3: Implement**: optional `reviewOffered` accepted by request validation (boolean); `allowedIds` adds `review` unless `reviewOffered === false`; output validation refuses `seek-review` when not offered; `fieldMenu` takes `requiredAnalysis` and `analysisSatisfied`, sets `reviewOffered` explicitly and keeps `completionVerified` false while the analysis is pending; state carries both flags; the prompt adds the requirement sentence only while unmet and names `create` or the run choice. Desk e2e: a reply of `review` before the run fails that step with `HAL malformed-adapter-output: Assessment choice was not offered.` and the run continues.
- [ ] **Step 4: Run the three test files and `bun check`** — Expected: PASS.
- [ ] **Step 5: Commit** — "Withhold review and completion until a required analysis has run"

### Task B4: decision and documents

- [ ] Write `docs/adr/0084-required-field-analysis.md`; update `docs/OPERATIONS.md`, `docs/CODEMAP.md`, `CHANGELOG.md`, `docs/milestones/ENG-15-field-web.md`.
- [ ] `bun check && bun test` — Expected: all pass (baseline after Part A plus the new tests).
- [ ] Update `docs/STATUS.md` (below 600 tokens) and the local `docs/AI-HANDOFF.md` Latest session entry.
- [ ] Commit — "Record the required field analysis decision" — then `git push origin main` and confirm `git status -sb` shows `## main...origin/main`.
