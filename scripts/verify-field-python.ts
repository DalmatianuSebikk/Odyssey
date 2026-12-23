import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileFieldOriginalStore } from "../src/execution/field-web-originals.ts";
import { DockerPythonWorker } from "../src/execution/python-worker.ts";
import { reviewedToolWorker } from "../src/execution/tool-registry.ts";
import type { HalDomainReasoningRequest } from "../src/hal/index.ts";
import type { HalUntrustedOutput } from "../src/hal/types.ts";
import { EngagementDesk } from "../src/harness/engagement-desk.ts";
import { MonolithStore } from "../src/monolith/index.ts";
import { fieldBase, fieldDone, fieldRequestAction, scriptedFieldModel, type FieldScript } from "../test/helpers/field-rig.ts";

// A scripted model drives the normal field desk against a real local HTTP service
// and the real qualified Docker worker. The only peers are temporary loopback
// services. This proves the host path deterministically; how often an installed
// model proposes Python is measured separately and recorded in BENCHMARKS.md.
const [confirmation, output] = process.argv.slice(2);
if (confirmation !== "--owned-loopback" || !output) throw new Error("Usage: verify-field-python.ts --owned-loopback <result.json>");

/** Worker containers carry this label; none may remain after a job. */
const containers = (): string | null => {
  for (const docker of ["docker", "/usr/local/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker"]) {
    try {
      const listed = Bun.spawnSync({ cmd: [docker, "ps", "-a", "--filter", "label=odyssey.python-worker=v1", "--format", "{{.ID}} {{.Names}} {{.Status}}"], stdout: "pipe", stderr: "pipe" });
      if (listed.exitCode === 0) return listed.stdout.toString().trim();
    } catch { /* Try the next Docker client location. */ }
  }
  return null;
};

const calls: { method: string; path: string; userAgent: string | null }[] = [];
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
  const url = new URL(request.url);
  calls.push({ method: request.method, path: url.pathname, userAgent: request.headers.get("user-agent") });
  if (url.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n", { headers: { "content-type": "text/plain" } });
  if (url.pathname === "/") return new Response("<html><head><title>Owned fixture</title></head><body><p>Owned loopback fixture.</p><a href='/about'>About</a></body></html>",
    { headers: { "content-type": "text/html", "content-security-policy": "default-src 'none'", "x-content-type-options": "nosniff" } });
  if (url.pathname === "/about") return new Response("<html><head><title>About</title></head><body><p>About the fixture.</p></body></html>",
    { headers: { "content-type": "text/html", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
  return new Response("Absent", { status: 404, headers: { "content-type": "text/plain" } });
} });

const SOURCE = [
  "import json, sys",
  "inputs = json.load(sys.stdin)",
  "missing = {}",
  "for item in inputs:",
  "    headers = {header['name'].lower() for header in json.loads(item['rawContent'])['headers']}",
  "    for name in ('strict-transport-security', 'x-frame-options', 'referrer-policy'):",
  "        if name not in headers:",
  "            missing[name] = missing.get(name, 0) + 1",
  "print(json.dumps({'observations': len(inputs), 'missing': missing}, sort_keys=True))",
  "",
].join("\n");
// The root response lacks all three headers; /about lacks the first two.
const EXPECTED_OUTPUT = JSON.stringify({ missing: { "referrer-policy": 1, "strict-transport-security": 2, "x-frame-options": 2 }, observations: 2 });

interface Surface {
  readonly evidence: readonly { readonly evidenceId: string; readonly contentHash: string }[];
  readonly scripts: readonly { readonly scriptId: string; readonly revision: number; readonly digest: string }[];
  readonly workerEnvironmentDigest: string;
}
const surface = (request: HalDomainReasoningRequest): Surface => {
  const python = (JSON.parse(request.assessmentStep!.state) as { python?: Surface }).python;
  if (!python) throw new Error("The field step offered no isolated Python surface.");
  return python;
};
const proposal = (request: HalDomainReasoningRequest, suffix: string, capabilityId: string, parameters: Readonly<Record<string, unknown>>): HalUntrustedOutput =>
  ({ ...fieldBase(), assessmentIntent: "continue", assessmentRationale: "Count missing security headers across the committed observations.",
    capabilityProposals: [{ proposalId: `proposal-${request.assessmentStep!.step}-${suffix}`, capabilityId, missionId: request.missionId, runId: request.runId,
      rationale: "Count missing security headers across the committed observations.", parameters }] });
const createScript: FieldScript = request => { const python = surface(request); return proposal(request, "create", "script.create",
  { scriptId: "header-count", revision: 1, previousDigest: null, purpose: "Count missing security headers.", source: SOURCE,
    inputs: python.evidence.map(pin => ({ evidenceId: pin.evidenceId, runId: request.runId, contentHash: pin.contentHash })) }); };
const runScript: FieldScript = request => { const python = surface(request); const script = python.scripts[0]!; return proposal(request, "run", "python.run",
  { scriptId: script.scriptId, scriptDigest: script.digest, environmentDigest: python.workerEnvironmentDigest }); };

const dir = mkdtempSync(join(tmpdir(), "odyssey-field-python-"));
const store = new MonolithStore({ dbPath: ":memory:" });
try {
  const discoveryStarted = Date.now();
  const worker = reviewedToolWorker(await DockerPythonWorker.discover());
  if (!worker) throw new Error("No reviewed qualified Docker worker is installed.");
  const discoveryMs = Date.now() - discoveryStarted;
  const { qualification } = worker;
  const before = containers();
  const seen: HalDomainReasoningRequest[] = [];
  const scripts = [fieldRequestAction("web.inspect", "/"), fieldRequestAction("web.fetch", "/about"), createScript, runScript, fieldDone] as const;
  // The desk takes its collaborators positionally; the seventh builds the assessment runtime.
  const desk = new EngagementDesk(store, undefined, undefined, undefined, undefined, undefined, () => scriptedFieldModel(scripts, seen).hal,
    undefined, undefined, undefined, undefined, { originalStore: fileFieldOriginalStore(dir), worker });
  const missionId = "owned-loopback-python";
  const createStarted = Date.now();
  const created = await desk.createField({ missionId, operator: "synthetic-fixture-owner", objective: "Survey the owned loopback service and count missing security headers with one isolated Python script.",
    authorization: "This process owns the generated loopback service", fieldWeb: [`http://127.0.0.1:${server.port}`], localModel: "scripted",
    allowPrivateAddresses: true, maxActions: 6, maxSteps: 8 });
  const createMs = Date.now() - createStarted;
  const advanceStarted = Date.now();
  const status = await desk.advance(missionId, "field");
  const advanceMs = Date.now() - advanceStarted;
  const run = status.runs[0]!;
  const evidence = store.listEvidence(missionId, run.runId);
  const acquisitions = evidence.filter(item => item.artifactKind === "response").map(item => item.evidenceId).sort();
  const result = evidence.find(item => item.artifactKind === "python-result");
  const observed = result ? JSON.parse(result.rawContent) as { status: string; exitCode: number; cleanupVerified: boolean; environmentDigest: string; stdout: string; durationMs: number } : null;
  const after = containers();
  const offered = seen.map(request => request.allowedCapabilities ?? []);
  // Python's json.dumps prints ", " and ": " separators; compare the parsed value, not the whitespace.
  const canonicalOutput = (stdout: string) => { try { return JSON.stringify(JSON.parse(stdout)); } catch { return ""; } };
  const receipt = {
    date: new Date().toISOString(), origin: `http://127.0.0.1:${server.port}`, model: "scripted host model (no inference)",
    worker: { imageId: qualification.imageId, runtimeDigest: qualification.runtimeDigest, environmentDigest: qualification.environmentDigest,
      pythonVersion: qualification.pythonVersion, passedChecks: Object.values(qualification.checks).filter(Boolean).length, toolInventory: qualification.toolInventory ?? null },
    engagement: { allowedCapabilities: created.engagement.allowedCapabilities, workerEnvironmentDigest: created.engagement.workerEnvironmentDigest ?? null, pythonExecution: created.pythonExecution },
    timingsMs: { discovery: discoveryMs, create: createMs, advance: advanceMs, job: observed?.durationMs ?? null },
    state: run.state, completedAt: run.completedAt, failure: run.failure, steps: status.steps.map(step => ({ sequence: step.sequence, status: step.status, intent: step.intent, reason: step.reason })),
    actions: status.actions.map(action => ({ capabilityId: action.action.capabilityId, status: action.status, evidenceId: action.evidenceId })),
    offered, calls, acquisitions,
    result: result && observed ? { evidenceId: result.evidenceId, synthetic: result.synthetic, contentHash: result.contentHash, derivationLinks: [...result.provenance.derivationLinks].sort(),
      status: observed.status, exitCode: observed.exitCode, cleanupVerified: observed.cleanupVerified, environmentDigest: observed.environmentDigest, stdout: observed.stdout } : null,
    analyses: status.fieldReport?.analyses ?? [], executionResults: status.executionResults.map(item => ({ evidenceId: item.evidenceId, verifiedAgainstFixture: item.verifiedAgainstFixture })),
    workerContainers: { before, after }, usage: store.listUsage(missionId, run.runId).filter(item => item.providerTokens.input !== null || item.providerTokens.output !== null),
  };
  const passed = run.state === "completed" && calls.length === 2 && calls.every(call => call.method === "GET") &&
    new Set(calls.map(call => call.path)).size === 2 && acquisitions.length === 2 && receipt.result !== null && receipt.result.synthetic === false &&
    receipt.result.status === "succeeded" && receipt.result.exitCode === 0 && receipt.result.cleanupVerified === true &&
    receipt.result.environmentDigest === qualification.environmentDigest && canonicalOutput(receipt.result.stdout) === EXPECTED_OUTPUT &&
    JSON.stringify(receipt.result.derivationLinks) === JSON.stringify(acquisitions) && receipt.analyses.length === 1 &&
    receipt.executionResults.length === 1 && receipt.executionResults[0]?.verifiedAgainstFixture === null && receipt.offered.slice(1).every(item => item.includes("python.run")) &&
    receipt.usage.length === 0 && before !== null && after === before;
  writeFileSync(output, JSON.stringify({ ...receipt, expectedOutput: EXPECTED_OUTPUT, passed }, null, 2) + "\n");
  console.log(JSON.stringify({ state: run.state, steps: receipt.steps.map(step => step.status), actions: receipt.actions, calls: receipt.calls.map(call => `${call.method} ${call.path}`),
    result: receipt.result && { status: receipt.result.status, exitCode: receipt.result.exitCode, cleanupVerified: receipt.result.cleanupVerified, stdout: receipt.result.stdout, durationMs: observed?.durationMs },
    timingsMs: receipt.timingsMs, workerContainers: receipt.workerContainers, passed }));
  if (!passed) throw new Error("Owned loopback field Python verification did not run the isolated script inside the qualified worker.");
} finally { store.close(); server.stop(); rmSync(dir, { recursive: true, force: true }); }
