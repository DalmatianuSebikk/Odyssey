import { commandArgv, parseToolManifest } from "../../src/contracts/assessment-tool.ts";
import { expect,test } from "bun:test";
import { sha256Digest } from "../../src/contracts/index.ts";
import { WEB_LAB_SERVICE, type WebAcquisition, type WebLabResource } from "../../src/contracts/web-assessment.ts";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
const imageId=sha256Digest("terminal-test-image");
const qualification={schemaVersion:"python-worker-v1" as const,imageId,runtimeDigest:sha256Digest("runtime"),environmentDigest:sha256Digest("environment"),qualifiedAt:"2026-12-21T00:00:00.000Z",pythonVersion:"test",checks:{fixture:true}};
function acquisition(resource:WebLabResource):WebAcquisition {
 const root=resource.fixtureId==="web-root", conflict=resource.fixtureId==="web-conflict";
 return {schemaVersion:"web-acquisition-v1",serviceId:WEB_LAB_SERVICE,resourceId:resource.fixtureId,path:resource.path,operation:resource.capabilityId,outcome:"observed",status:200,contentType:"application/json",nosniff:root,cookieSecure:conflict?null:root,cookieHttpOnly:conflict?null:root,cookieState:conflict?"conflicting":"consistent",discovered:root?["web-config","web-conflict"]:[],excluded:root?[{target:"/private",reason:"excluded-path"},{target:"external-origin",reason:"outside-scope"}]:[],bodyBytes:20,bodyDigest:sha256Digest("fixture body"),transport:{kind:"owned-loopback-http",address:"127.0.0.1",port:12345,requestCount:1,tls:"not-applicable",dns:"not-used"}};
}

const terminalManifest = parseToolManifest({
  schemaVersion: "assessment-tool-v1", toolId: "json-format", version: "1.0.0", imageId,
  environmentDigest: qualification.environmentDigest, executable: "/usr/local/bin/python3",
  executableDigest: sha256Digest("executable"), moduleDigest: sha256Digest("module"), interpreterVersion: "3.15.2",
  platform: "linux-arm64", argumentSchema: "json-format-options-v1", resultSchema: "json-array-v1",
  effect: "local-json-format", inputClass: "synthetic-evidence", outputClass: "synthetic-derived", risk: "bounded-read-only",
  limits: { timeoutMs: 10000, maxOutputBytes: 8192, maxInputs: 3 },
  qualification: { executablePin: true, modulePin: true, commandOutput: true },
});

function terminalDesk(store: MonolithStore, validOutput = true, cleanupVerified = true, recover?: PythonWorker["recover"]) {
  let commandCalls = 0, pythonCalls = 0;
  const worker: PythonWorker = {
    qualification,
    ...(recover ? { recover } : {}),
    async execute(job) {
      pythonCalls++;
      expect(job.inputs).toHaveLength(1);
      const envelope = JSON.parse(job.inputs[0]!.rawContent);
      expect(envelope.schemaVersion).toBe("command-result-v1");
      const records = JSON.parse(envelope.stdout) as WebAcquisition[];
      const rows = records.map(a => ({ path: a.path, status: a.status, contentType: a.contentType, nosniff: a.nosniff,
        cookieSecure: a.cookieSecure, cookieHttpOnly: a.cookieHttpOnly, cookieState: a.cookieState }));
      return { status: "succeeded", exitCode: 0, stdout: pythonCalls === 1 ? "{}" : JSON.stringify({ responses: rows }),
        stderr: "", durationMs: 1, cleanupVerified: true };
    },
  };
  const desk = new EngagementDesk(store, undefined, async () => worker, async resource => acquisition(resource),
    async () => terminalManifest, async (_worker, manifest, params, inputs) => {
      commandCalls++;
      expect(manifest.digest).toBe(terminalManifest.digest);
      expect(params.inputs.map(pin => pin.evidenceId)).toEqual(inputs.map(pin => pin.evidenceId));
      expect(inputs).toHaveLength(3);
      return { status: cleanupVerified ? "succeeded" : "worker-error", exitCode: cleanupVerified ? 0 : null, stdout: validOutput ? JSON.stringify(inputs.map(pin => JSON.parse(pin.rawContent))) : "[]",
        stderr: "", durationMs: 1, cleanupVerified };
    });
  return { desk, calls: () => ({ commandCalls, pythonCalls }) };
}

test("terminal laboratory composes reviewed command output, Python repair, cognitive observations and reviewed report", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { desk, calls } = terminalDesk(store);
    const created = await desk.create({ missionId: "terminal-e2e", operator: "op", automation: "phase", workerImage: imageId, webLab: true, terminalLab: true });
    expect(created.engagement.toolManifestDigest).toBe(terminalManifest.digest);
    expect(created.commandTool?.status).toBe("approved");
    const result = await desk.advance("terminal-e2e", "laboratory");
    expect(result.runs[0]?.state).toBe("completed");
    expect(result.runs[0]?.pinned.questionId).toBe("config-metadata-terminal");
    expect(result.actions.map(a => a.action.capabilityId)).toEqual(["web.fetch", "web.crawl", "web.inspect", "command.run", "python.run", "python.run"]);
    expect(calls()).toEqual({ commandCalls: 1, pythonCalls: 2 });
    expect(result.commandResults[0]?.verifiedAgainstInputs).toBe(true);
    expect(result.scripts.every(script => script.inputs.length === 1 && script.inputs[0]?.evidenceId === result.commandResults[0]?.evidenceId)).toBe(true);
    expect(result.coverage.pythonVerified).toBe(true);
    expect(result.reasoning.some(r => r.kind === "observation" && r.propositionKey === "engagement.web.command-output-matches" && r.observedValue === true)).toBe(true);
    expect(result.reasoning.some(r => r.kind === "observation" && r.propositionKey === "engagement.web.terminal-python-output-matches" && r.observedValue === true)).toBe(true);
    expect(result.webReport?.command?.verification).toBe("verified");
    expect(result.webReport?.python.verification).toBe("verified");
    const reviewed = desk.reviewReport("terminal-e2e", "laboratory", result.webReport!.digest, "op");
    expect(reviewed.reviewedReport?.reportDigest).toBe(result.webReport!.digest);
    expect(reviewed.reviewedReport?.markdown).toContain("Terminal verification verified");
    expect(reviewed.reviewedReport?.markdown).not.toContain("stdout");
  } finally { store.close(); }
});

test("terminal denies downstream Python when command output disagrees with acquired evidence", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { desk, calls } = terminalDesk(store, false);
    await desk.create({ missionId: "terminal-bad", operator: "op", automation: "phase", workerImage: imageId, webLab: true, terminalLab: true });
    const result = await desk.advance("terminal-bad", "laboratory");
    expect(result.runs[0]?.state).toBe("suspended");
    expect(result.commandResults[0]?.verifiedAgainstInputs).toBe(false);
    expect(result.scripts).toEqual([]);
    expect(calls()).toEqual({ commandCalls: 1, pythonCalls: 0 });
    expect(result.webReport?.command?.verification).toBe("not-verified");
  } finally { store.close(); }
});

test("terminal action approval displays exact command and revocation prevents dispatch", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { desk, calls } = terminalDesk(store);
    await desk.create({ missionId: "terminal-revoke", operator: "op", automation: "action", workerImage: imageId, webLab: true, terminalLab: true });
    let result = await desk.advance("terminal-revoke", "laboratory");
    for (let i = 0; i < 3; i++) {
      const unresolved = result.concerns.find(c => c.state === "open")!;
      await desk.approve("terminal-revoke", "laboratory", unresolved.concernId, "op");
      result = await desk.advance("terminal-revoke", "laboratory");
    }
    const preview = result.commandPreviews[0]!;
    expect(preview.manifestDigest).toBe(terminalManifest.digest);
    expect(preview.argv).toEqual(commandArgv(preview.parameters.options));
    expect(result.actions).toHaveLength(3);
    expect(calls().commandCalls).toBe(0);
    expect(() => desk.revokeTool("terminal-revoke", "laboratory", terminalManifest.digest, "other")).toThrow();
    expect(() => desk.revokeTool("terminal-revoke", "laboratory", sha256Digest("foreign"), "op")).toThrow();
    const revoked = desk.revokeTool("terminal-revoke", "laboratory", terminalManifest.digest, "op");
    expect(revoked.commandTool?.status).toBe("revoked");
    const unresolved = revoked.concerns.find(c => c.state === "open")!;
    await expect(desk.approve("terminal-revoke", "laboratory", unresolved.concernId, "op")).rejects.toThrow();
    expect(calls()).toEqual({ commandCalls: 0, pythonCalls: 0 });
  } finally { store.close(); }
});


test("uncertain command cleanup suspends the scheduler and exact recovery can be retried without dispatch", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  let recovered = false;
  const jobs: string[] = [];
  try {
    const { desk, calls } = terminalDesk(store, true, false, async jobId => { jobs.push(jobId); return recovered; });
    await desk.create({ missionId: "terminal-cleanup", operator: "op", automation: "phase", workerImage: imageId, webLab: true, terminalLab: true });
    const suspended = await desk.advance("terminal-cleanup", "laboratory");
    expect(suspended.runs[0]?.state).toBe("suspended");
    expect(suspended.actions.at(-1)?.status).toBe("outcome-unknown");
    expect(suspended.commandResults).toEqual([]);
    expect(calls()).toEqual({ commandCalls: 1, pythonCalls: 0 });
    expect(jobs).toHaveLength(1);
    recovered = true;
    const stopped = await desk.control("terminal-cleanup", "laboratory", "stop", "op");
    expect(stopped.runs[0]?.state).toBe("cancelled");
    expect(stopped.actions.at(-1)?.reason).toContain("cleanup verified");
    expect(new Set(jobs).size).toBe(1);
    expect(calls()).toEqual({ commandCalls: 1, pythonCalls: 0 });
  } finally { store.close(); }
});
