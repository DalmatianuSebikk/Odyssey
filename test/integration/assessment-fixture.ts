import { sha256Digest } from "../../src/contracts/index.ts";
import { createMcpAssessmentManifest, expectedMcpResult } from "../../src/contracts/assessment-mcp.ts";
import { canonicalJson } from "../../src/contracts/canonical.ts";
import { parseToolManifest } from "../../src/contracts/assessment-tool.ts";
import { WEB_LAB_SERVICE, type WebAcquisition, type WebLabResource } from "../../src/contracts/web-assessment.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import { EngagementDesk, createLabAssessmentMock } from "../../src/harness/engagement-desk.ts";
import { EngagementWorkflow } from "../../src/harness/engagement-workflow.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import type { MonolithStore } from "../../src/monolith/index.ts";
import type { HalRuntime } from "../../src/hal/runtime.ts";
import type { SalCritic } from "../../src/sal/index.ts";

const imageId = sha256Digest("cognitive-integration-image"), environmentDigest = sha256Digest("cognitive-integration-environment");
const qualification = { schemaVersion: "python-worker-v1" as const, imageId, runtimeDigest: sha256Digest("runtime"),
  environmentDigest, qualifiedAt: "2026-12-21T00:00:00.000Z", pythonVersion: "3.15.2", checks: { fixture: true } };
const manifest = parseToolManifest({
  schemaVersion: "assessment-tool-v1", toolId: "json-format", version: "1.0.0", imageId, environmentDigest, executable: "/usr/local/bin/python3",
  executableDigest: sha256Digest("binary"), moduleDigest: sha256Digest("module"), interpreterVersion: "3.15.2",
  platform: "linux-arm64", argumentSchema: "json-format-options-v1", resultSchema: "json-array-v1", effect: "local-json-format",
  inputClass: "synthetic-evidence", outputClass: "synthetic-derived", risk: "bounded-read-only",
  limits: { timeoutMs: 10000, maxOutputBytes: 8192, maxInputs: 3 }, qualification: { executablePin: true, modulePin: true, commandOutput: true },
});

export async function cognitiveFixture(store: MonolithStore, missionId: string, options: {
  hal?: HalRuntime; critic?: SalCritic; reviewer?: boolean; conflict?: boolean; commandValid?: boolean;
  automation?: "phase" | "action"; mcp?: boolean; controlProfile?: boolean; mcpExecutor?: typeof import("../../src/execution/mcp-executor.ts").executeAssessmentMcp;
} = {}) {
  const calls = { web: 0, command: 0, python: 0 };
  const acquire = async (resource: WebLabResource): Promise<WebAcquisition> => {
    calls.web++;
    const root = resource.fixtureId === "web-root", conflict = options.conflict !== false && resource.fixtureId === "web-conflict";
    return { schemaVersion: "web-acquisition-v1", serviceId: WEB_LAB_SERVICE, resourceId: resource.fixtureId, path: resource.path,
      operation: resource.capabilityId, outcome: "observed", status: 200, contentType: "application/json", nosniff: root,
      cookieSecure: conflict ? null : root, cookieHttpOnly: conflict ? null : root, cookieState: conflict ? "conflicting" : "consistent",
      discovered: root ? ["web-config", "web-conflict"] : [], excluded: [], bodyBytes: 4, bodyDigest: sha256Digest("body"),
      transport: { kind: "owned-loopback-http", address: "127.0.0.1", port: 43210, requestCount: 1, tls: "not-applicable", dns: "not-used" } };
  };
  const worker: PythonWorker = { qualification, async execute(job) {
    calls.python++;
    const inputs = JSON.parse(JSON.parse(job.inputs[0]!.rawContent).stdout) as WebAcquisition[];
    const rows = inputs.map(a => ({ path: a.path, status: a.status, contentType: a.contentType, nosniff: a.nosniff,
      cookieSecure: a.cookieSecure, cookieHttpOnly: a.cookieHttpOnly, cookieState: a.cookieState }));
    return { status: "succeeded", exitCode: 0, stdout: calls.python === 1 ? "{}" : JSON.stringify({ responses: rows }),
      stderr: "", durationMs: 1, cleanupVerified: true };
  } };
  const command: typeof import("../../src/execution/command-executor.ts").executeReviewedCommand = async (_worker, _manifest, _params, inputs) => {
    calls.command++;
    return { status: "succeeded", exitCode: 0, stdout: options.commandValid === false ? "[]" : JSON.stringify(inputs.map(pin => JSON.parse(pin.rawContent))),
      stderr: "", durationMs: 1, cleanupVerified: true };
  };
  const mcpManifest = createMcpAssessmentManifest({ imageId, environmentDigest, runtimeDigest: qualification.runtimeDigest, interpreterVersion: "3.15.2" });
  let mcpCalls = 0;
  const mcpExecutor: typeof import("../../src/execution/mcp-executor.ts").executeAssessmentMcp = async (...args) => {
    mcpCalls++;
    if (options.mcpExecutor) return options.mcpExecutor(...args);
    return { status: "succeeded", exitCode: 0, stdout: canonicalJson(expectedMcpResult(args[3])) + "\n", stderr: "", durationMs: 1, cleanupVerified: true };
  };
  const desk = new EngagementDesk(store, undefined, async () => worker, acquire, async () => manifest, command, undefined, async () => mcpManifest, mcpExecutor);
  const reviewer = options.critic?.identity.modelIdentity ?? (options.reviewer ? "local-reviewer" : undefined);
  await desk.create({ missionId, operator: "op", workerImage: imageId, automation: options.automation ?? "phase",
    webLab: true, terminalLab: true, cognitiveLab: true, ...(options.mcp || options.controlProfile ? { mcpLab: true } : {}), ...(options.controlProfile ? { controlLab: true } : {}), ...(reviewer ? { localReviewer: reviewer } : {}) });
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [],
    allowedCapabilities: ["persistence.local", "web.lab.read", "python.run", "command.run", ...(options.mcp || options.controlProfile ? ["mcp.invoke"] : []), ...(options.controlProfile ? ["control.inspect"] : []), ...(reviewer ? ["sal.review"] : [])],
    limits: { softBudget: 6000, hardLimit: 16000, modelContextCapacity: 20000 } }));
  const workflow = new EngagementWorkflow(store, supervisor, () => new Date().toISOString(),
    options.hal ?? createLabAssessmentMock(), worker, acquire, options.critic, command, mcpExecutor);
  const advance = async () => {
    for (let count = 0; count < 60; count++) {
      const current = await workflow.advance("laboratory");
      if (current.state !== "running") break;
    }
    return desk.status(missionId, "laboratory");
  };
  return { desk, workflow, advance, calls, mcpCalls: () => mcpCalls, mcpManifest };
}
