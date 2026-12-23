import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ChandraSupervisor, createFieldWebPolicy, FIELD_WEB_DATA_CLASS } from "../src/chandra/index.ts";
import { fileFieldOriginalStore } from "../src/execution/field-web-originals.ts";
import { DockerPythonWorker } from "../src/execution/python-worker.ts";
import { reviewedToolWorker } from "../src/execution/tool-registry.ts";
import { BUILTIN_PROVIDER_PROFILES, HalRuntime, readBoundedResponseText, type HalModelAdapter } from "../src/hal/index.ts";
import { EngagementDesk } from "../src/harness/engagement-desk.ts";
import { createProviderHalRuntime, pinAssessmentProviderModel } from "../src/harness/provider.ts";
import { MonolithStore } from "../src/monolith/index.ts";

// Measures one model served by a loopback OpenAI-compatible server on the real field
// survey menu. A field mission admits its model only from the installed Ollama
// inventory, so a lab build served by another local server cannot be selected there;
// this script builds the provider runtime against that loopback origin itself and
// records the difference. The target is a synthetic service owned by this process.
// Measurement only: nothing here is a product capability or network authorization.
// Usage: benchmark-field-menu-model.ts <model> <http://127.0.0.1:port> --owned-loopback <result.json> --model-digest <sha256> [--repeat 2]
const [model, providerOrigin, confirmation, output, ...rest] = process.argv.slice(2);
const repeatAt = rest.indexOf("--repeat");
const repeats = repeatAt === -1 ? 2 : Number(rest[repeatAt + 1]);
const modelDigest = rest[rest.indexOf("--model-digest") + 1] ?? "";
const provider = providerOrigin ? new URL(providerOrigin) : null;
if (!model || !provider || provider.protocol !== "http:" || provider.hostname !== "127.0.0.1" || confirmation !== "--owned-loopback" || !output ||
    !/^[a-f0-9]{64}$/.test(modelDigest) || !Number.isSafeInteger(repeats) || repeats < 1 || repeats > 10) {
  throw new Error("Usage: benchmark-field-menu-model.ts <model> <http://127.0.0.1:port> --owned-loopback <result.json> --model-digest <sha256> [--repeat 2]");
}

const OBJECTIVES = [
  "Survey the owned loopback origin. Observe the start page, the about page and the documentation page. Save one Python script that reads the committed observations and counts, per response path, which of strict-transport-security, x-frame-options and referrer-policy are missing, then run that script once and summarize the missing headers.",
  "First inspect the origin root once. Then save one Python script that reads the committed observations and counts which responses lack strict-transport-security, x-frame-options and referrer-policy. Run that script once. Only finish after the script has run.",
];
const OPERATOR = "synthetic-fixture-owner";

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title></head>
<body><h1>${title}</h1>${body}
<hr><p>Owned loopback range for local qualification. No real data is served here.</p></body></html>`;
const routes = (host: string, port: number): Record<string, { type: string; body: string; headers?: Record<string, string> }> => ({
  "/": { type: "text/html; charset=utf-8",
    body: page("Odyssey loopback range", `<p>Welcome to the owned loopback range. This origin exists only for a local survey.</p>
<ul><li><a href="/about">About the range</a></li><li><a href="/docs">Documentation</a></li><li><a href="/api/status">Service status</a></li></ul>`),
    headers: { "content-security-policy": "default-src 'none'", "x-content-type-options": "nosniff" } },
  "/about": { type: "text/html; charset=utf-8",
    body: page("About the range", `<p>The range is a static fixture with three pages and one JSON endpoint.</p><p><a href="/">Back to the start</a></p>`),
    headers: { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } },
  "/docs": { type: "text/html; charset=utf-8",
    body: page("Range documentation", `<p>Each response carries a different set of security headers so a survey has something to observe.</p><p><a href="/">Start</a> · <a href="/about">About</a></p>`),
    headers: { "x-content-type-options": "nosniff" } },
  "/api/status": { type: "application/json", body: JSON.stringify({ service: "loopback-range", version: "1.0.0", status: "ok" }) },
  "/robots.txt": { type: "text/plain", body: "User-agent: *\nAllow: /\n" },
  "/sitemap.xml": { type: "application/xml",
    body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>http://${host}:${port}/</loc></url><url><loc>http://${host}:${port}/about</loc></url><url><loc>http://${host}:${port}/docs</loc></url></urlset>` },
});
const calls: { at: string; method: string; path: string }[] = [];
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
  const url = new URL(request.url);
  calls.push({ at: new Date().toISOString(), method: request.method, path: url.pathname + url.search });
  const route = routes(url.hostname, server.port)[url.pathname];
  if (!route) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  return new Response(request.method === "HEAD" ? null : route.body, { status: 200, headers: { "content-type": route.type, ...route.headers } });
} });
const target = `http://127.0.0.1:${server.port}`;

const dir = mkdtempSync(join(tmpdir(), "odyssey-field-menu-model-"));
const store = new MonolithStore({ dbPath: ":memory:" });
try {
  const worker = reviewedToolWorker(await DockerPythonWorker.discover());
  if (!worker) throw new Error("No reviewed qualified Docker worker is installed.");
  const { qualification } = worker;
  let missionId = "";
  // The desk takes its collaborators positionally; the seventh builds the assessment
  // runtime. Every other step, authorization and evidence rule is the product's own.
  const assessmentRuntime = () => {
    const supervisor = new ChandraSupervisor(createFieldWebPolicy({ missionId, providerHosts: [provider.host], targetHosts: [new URL(target).host],
      allowPrivateAddresses: true, allowedSchemes: ["http"], allowedDataClasses: ["synthetic-evidence", FIELD_WEB_DATA_CLASS],
      limits: { softBudget: 6000, hardLimit: 16000, modelContextCapacity: 20000 }, maxRetries: 0, extraCapabilities: ["python.run"] }));
    // Same limits as the field profile; thinking is switched off for models that support it.
    const runtime = createProviderHalRuntime({ profile: { ...BUILTIN_PROVIDER_PROFILES["local-openai"]!, baseUrl: `${provider.origin}/v1`, model,
      timeoutMs: 120000, maxRetries: 0, extraBody: { temperature: 0, max_tokens: 1536, enable_thinking: false } }, supervisor, env: {}, store });
    // The product pins the model identity before every step, after a local inventory
    // request that CHANDRA reserves. Mirror that chain against this server's model list;
    // the digest identifies the served build (for a lab build, its weight manifest).
    const inventoryAdapter: HalModelAdapter = { identity: runtime.adapter.identity, async invoke(request, signal) {
      const denied = { ok: false as const, adapterIdentity: runtime.adapter.identity, errorCode: "egress-denied" as const,
        message: "Assessment model must be listed by the local loopback model server.", retryable: false, providerUsage: null };
      if (request.mode !== "domain-reasoning" || !request.assessmentStep) return denied;
      try {
        const metadata = await runtime.transport({ url: `${provider.origin}/v1/models`, method: "GET", headers: {}, body: null, timeoutMs: 10000,
          metadata: { missionId: request.missionId, runId: request.runId, conversationId: null, dataClass: "synthetic-evidence", model, operation: "assessment-local-model-inventory" },
          ...(signal ? { signal } : {}) });
        if (!metadata.ok || metadata.response.status !== 200 || signal?.aborted) return denied;
        const inventory = JSON.parse(await readBoundedResponseText(metadata.response, 128 * 1024)) as { data?: unknown[] };
        const listed = Array.isArray(inventory.data) && inventory.data.some(item => typeof item === "object" && item !== null && (item as Record<string, unknown>).id === model);
        if (!listed || signal?.aborted || !pinAssessmentProviderModel(signal, model, modelDigest)) return denied;
      } catch { return denied; }
      return runtime.adapter.invoke(request, signal);
    } };
    return new HalRuntime(inventoryAdapter);
  };
  const desk = new EngagementDesk(store, undefined, undefined, undefined, undefined, undefined, assessmentRuntime,
    undefined, undefined, undefined, undefined, { originalStore: fileFieldOriginalStore(dir), worker });
  const runs: unknown[] = [];
  for (const objective of OBJECTIVES) for (let repeat = 1; repeat <= repeats; repeat++) {
    missionId = `owned-loopback-model-${runs.length + 1}`;
    const firstCall = calls.length;
    const started = Date.now();
    await desk.createField({ missionId, operator: OPERATOR, objective, authorization: "This process owns the generated loopback service",
      fieldWeb: [target], localModel: model, allowPrivateAddresses: true, maxActions: 12, maxSteps: 15 });
    let status = await desk.advance(missionId, "field");
    let phases = 1;
    // An operator decision on a review request continues the survey, as in the CLI.
    while (status.runs[0]!.state === "suspended" && phases < 3) {
      const open = status.concerns.find(item => item.state === "open");
      if (!open) break;
      await desk.approve(missionId, "field", open.concernId, OPERATOR);
      status = await desk.advance(missionId, "field");
      phases += 1;
    }
    const run = status.runs[0]!;
    const usage = store.listUsage(missionId, run.runId).filter(item => item.providerTokens.input !== null || item.providerTokens.output !== null);
    const text = (value: unknown, limit: number) => typeof value === "string" ? value.slice(0, limit) : "";
    const record = {
      missionId, objective, repeat, state: run.state, completedAt: run.completedAt, failure: run.failure, phases, wallMs: Date.now() - started,
      steps: status.steps.map(step => ({ sequence: step.sequence, status: step.status, intent: step.intent, reason: text(step.reason, 240) })),
      failedSteps: status.steps.filter(step => step.status === "failed").length,
      requests: calls.slice(firstCall),
      actions: status.actions.map(action => ({ capabilityId: action.action.capabilityId, status: action.status, path: text((action.action.parameters as Record<string, unknown>).path, 120) })),
      scripts: status.scripts.map(script => ({ scriptId: script.scriptId, revision: script.revision, source: text(script.source, 800) })),
      pythonJobs: status.executionResults.map(item => { const observed = item.observed as Record<string, unknown> | null; return { evidenceId: item.evidenceId,
        status: observed?.status ?? null, exitCode: observed?.exitCode ?? null, stdout: text(observed?.stdout, 600), stderr: text(observed?.stderr, 300) }; }),
      analyses: status.fieldReport?.analyses.length ?? 0, findings: status.fieldReport?.findings.length ?? 0, observations: status.fieldReport?.observations.length ?? 0,
      concerns: status.concerns.map(item => ({ state: item.state, kind: item.kind })),
      modelSteps: usage.filter(item => item.operation === "hal.assessment-step").length,
      tokens: { input: usage.reduce((sum, item) => sum + (item.providerTokens.input ?? 0), 0), uncachedInput: usage.reduce((sum, item) => sum + (item.providerTokens.uncachedInput ?? 0), 0),
        cacheRead: usage.reduce((sum, item) => sum + (item.providerTokens.cacheRead ?? 0), 0), output: usage.reduce((sum, item) => sum + (item.providerTokens.output ?? 0), 0) },
      latencyMs: usage.filter(item => item.operation === "hal.assessment-step").map(item => item.telemetry?.latencyMs ?? null),
    };
    runs.push(record);
    console.log(JSON.stringify({ missionId, repeat, state: record.state, steps: record.steps.length, failed: record.failedSteps, requests: record.requests.map(call => `${call.method} ${call.path}`),
      scripts: record.scripts.length, pythonJobs: record.pythonJobs.length, wallMs: record.wallMs, phases }));
  }
  const result = { schemaVersion: "field-menu-model-benchmark-v1", date: new Date().toISOString(), model, modelDigest, providerOrigin: provider.origin, thinking: false, target,
    limits: { maxActions: 12, maxSteps: 15 }, objectives: OBJECTIVES, repeats,
    worker: { imageId: qualification.imageId, runtimeDigest: qualification.runtimeDigest, environmentDigest: qualification.environmentDigest,
      pythonVersion: qualification.pythonVersion, passedChecks: Object.values(qualification.checks).filter(Boolean).length },
    runs, targetLog: calls };
  writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
} finally { store.close(); server.stop(); rmSync(dir, { recursive: true, force: true }); }
