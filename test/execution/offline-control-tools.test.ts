import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { canonicalJson, hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { DockerPythonWorker, type PythonWorker, type PythonWorkerJob, type PythonWorkerResult } from "../../src/execution/python-worker.ts";
import { REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";
import { expectedOfflineWorkerOutput, type OfflineWorkerInput } from "../../src/execution/offline-control-worker.ts";
import { executeOfflineControlTool, OFFLINE_CONTROL_TOOL_DEFINITIONS, OFFLINE_CONTROL_TOOL_DEFINITION_DIGESTS,
  OfflineControlToolQualificationError, parseOfflineControlToolManifest, qualifyOfflineControlTool,
  verifyOfflineControlToolOutput } from "../../src/execution/offline-control-tools.ts";

const kinds = ["command", "mcp"] as const;
const executableDigest = sha256Digest("binary"), moduleDigest = sha256Digest("module");
const qualification = { schemaVersion: "python-worker-v1" as const, imageId: sha256Digest("image"), environmentDigest: sha256Digest("environment"),
  runtimeDigest: sha256Digest("runtime"), qualifiedAt: "2026-12-21T00:00:00.000Z", pythonVersion: "3.15.2",
  checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, true])) };
const counts: OfflineWorkerInput = { expectedEventCount: 6, observedEventCount: 6, matchedDetectionCount: 4, missingArtifactCount: 1 };
const output = canonicalJson(expectedOfflineWorkerOutput(counts)) + "\n";
const good: PythonWorkerResult = { status: "succeeded", exitCode: 0, stdout: output, stderr: "", durationMs: 1, cleanupVerified: true };
const probeResult = { expectedEventCount: 5, observedEventCount: 5, matchedDetectionCount: 3, outcome: "gap" };
const probe: PythonWorkerResult = { ...good, stdout: canonicalJson({ executable: "/usr/local/bin/python3", executableDigest, moduleDigest,
  interpreterVersion: qualification.pythonVersion, result: probeResult }) + "\n" };
function fakeWorker(results: PythonWorkerResult[], q = qualification) {
  const calls: PythonWorkerJob[] = [];
  const worker: PythonWorker = { qualification: q, async execute(job) { calls.push(job); return results.shift()!; } };
  return { worker, calls };
}
const allowed = () => true;

describe("ENG-11 reviewed offline aggregate tools", () => {
  for (const kind of kinds) test(`${kind} qualification pins real probe result, worker and reviewed definition`, async () => {
    const fake = fakeWorker([probe, good]);
    const manifest = await qualifyOfflineControlTool(fake.worker, kind, "probe-job", allowed);
    expect(manifest.kind).toBe(kind);
    expect(manifest.executableDigest).toBe(executableDigest);
    expect(manifest.moduleDigest).toBe(moduleDigest);
    expect(manifest.imageId).toBe(qualification.imageId);
    expect(manifest.environmentDigest).toBe(qualification.environmentDigest);
    expect(manifest.runtimeDigest).toBe(qualification.runtimeDigest);
    expect(manifest.sourceDigest).toBe(OFFLINE_CONTROL_TOOL_DEFINITIONS[kind].sourceDigest);
    expect(hashCanonicalValue(OFFLINE_CONTROL_TOOL_DEFINITIONS[kind])).toBe(OFFLINE_CONTROL_TOOL_DEFINITION_DIGESTS[kind]);
    expect(parseOfflineControlToolManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
    expect(fake.calls[0]!.jobId).toBe("probe-job");
    const result = await executeOfflineControlTool(fake.worker, "assessment-job", manifest, counts, allowed);
    expect(result).toEqual(good);
    expect(verifyOfflineControlToolOutput(result, counts, manifest)).toBe(true);
    const job = fake.calls[1]!;
    expect(job.jobId).toBe("assessment-job");
    expect(job.sourceDigest).toBe(sha256Digest(job.source));
    expect(job.inputs).toEqual([{ evidenceId: "offline-aggregate", rawContent: canonicalJson(counts), contentHash: sha256Digest(canonicalJson(counts)) }]);
    expect(job.source).not.toContain(canonicalJson(counts));
    expect(job.source).toContain(executableDigest);
    expect(job.source).toContain(moduleDigest);
    expect(job.source).toContain("shell=False");
    expect(job.timeoutMs).toBe(manifest.timeoutMs);
    expect(job.maxOutputBytes).toBe(manifest.maxOutputBytes);
    if (kind === "mcp") {
      expect(job.source).toContain('"tools/list"');
      expect(job.source).toContain('"tools/call"');
    } else expect(job.source).toContain('json.tool');
  });

  test("rejects malformed or out-of-scope counts, dynamic arguments, worker drift and wrong manifests before execution", async () => {
    for (const kind of kinds) {
      const fake = fakeWorker([probe]);
      const manifest = await qualifyOfflineControlTool(fake.worker, kind, "probe-job", allowed);
      for (const value of [{ ...counts, payload: "opaque foreign data" }, { ...counts, expectedEventCount: -1 }, { ...counts, missingArtifactCount: 33 },
        { ...counts, observedEventCount: 7 }, { ...counts, matchedDetectionCount: 0.1 }, { ...counts, expectedEventCount: 131073 }]) {
        await expect(executeOfflineControlTool(fake.worker, "assessment-job", manifest, value, allowed)).rejects.toThrow();
      }
      for (const changed of [{ ...manifest, argv: ["/bin/sh"] }, { ...manifest, sourceDigest: sha256Digest("other") },
        { ...manifest, executableDigest: sha256Digest("other") }, { ...manifest, digest: sha256Digest("other") }]) {
        await expect(executeOfflineControlTool(fake.worker, "assessment-job", changed, counts, allowed)).rejects.toThrow();
      }
      const drift = fakeWorker([], { ...qualification, runtimeDigest: sha256Digest("drift") });
      await expect(executeOfflineControlTool(drift.worker, "assessment-job", manifest, counts, allowed)).rejects.toThrow();
      expect(drift.calls).toHaveLength(0);
      await expect(executeOfflineControlTool(fake.worker, "../bad", manifest, counts, allowed)).rejects.toThrow();
      expect(fake.calls).toHaveLength(1);
    }
  });

  test("retains cancellation/cleanup failures and rejects forged or malformed output", async () => {
    const failure = { ...probe, cleanupVerified: false };
    const failed = fakeWorker([failure]);
    let error: unknown;
    try { await qualifyOfflineControlTool(failed.worker, "command", "probe-job", allowed); } catch (caught) { error = caught; }
    expect(error instanceof OfflineControlToolQualificationError && error.result.cleanupVerified === false).toBe(true);
    for (const kind of kinds) {
      const fake = fakeWorker([probe]);
      const manifest = await qualifyOfflineControlTool(fake.worker, kind, "probe-job", allowed);
      expect((await executeOfflineControlTool(fake.worker, "assessment-job", manifest, counts, () => false)).status).toBe("cancelled");
      expect(fake.calls).toHaveLength(1);
      for (const stdout of ["{}", JSON.stringify({ ...expectedOfflineWorkerOutput(counts), outcome: "covered" }), output.replace('"outcome":', '"outcome":"inconclusive","outcome":'), output + "{}", "x".repeat(2049)]) {
        const worker = fakeWorker([{ ...good, stdout }]).worker;
        expect(verifyOfflineControlToolOutput({ ...good, stdout }, counts, manifest)).toBe(false);
        expect((await executeOfflineControlTool(worker, "assessment-job", manifest, counts, allowed)).status).not.toBe("succeeded");
      }
      expect((await executeOfflineControlTool(fakeWorker([{ ...good, cleanupVerified: false }]).worker, "assessment-job", manifest, counts, allowed)).cleanupVerified).toBe(false);
    }
  });
});


// Host-side test only: exercise the exact owned guest peer and client over
// local pipes. This bypasses no product isolation boundary; alternative peers
// below are deliberately rejected by the client before any product dispatch.
test("offline MCP stdio protocol verifies exact identity, advertisement, response and numeric schema", async () => {
  const fake = fakeWorker([probe]);
  await qualifyOfflineControlTool(fake.worker, "mcp", "protocol-probe", allowed);
  const embedded = fake.calls[0]!.source.match(/run_offline_tool\(json.loads\((.+)\)\)\n$/)?.[1];
  expect(typeof embedded).toBe("string");
  const reviewedConfig: Record<string, unknown> = JSON.parse(JSON.parse(embedded!));
  const server = readFileSync("fixtures/engagement/offline-tools/control_aggregate_server.py", "utf8");
  const client = readFileSync("fixtures/engagement/offline-tools/control_aggregate_client.py", "utf8");
  const edited = (before: string, after: string) => {
    expect(server).toContain(before);
    return server.replace(before, after);
  };
  const protocol = (peer: string, input: unknown = counts, mismatchedPin = false) => {
    const config = { ...reviewedConfig, serverSource: peer, serverSourceDigest: mismatchedPin ? sha256Digest("wrong") : sha256Digest(peer) };
    const program = `${client}\nconfig=json.loads(${JSON.stringify(JSON.stringify(config))})\nconfig["executable"]=sys.executable\ncounts=json.loads(${JSON.stringify(JSON.stringify(input))})\ntry:\n print(mcp_canonical(invoke_aggregate_mcp(config,counts)))\nexcept McpDrift:\n sys.exit(77)\nexcept Exception:\n sys.exit(76)\n`;
    const run = Bun.spawnSync({ cmd: ["python3", "-I", "-S", "-B", "-c", program], stdout: "pipe", stderr: "pipe" });
    return { exitCode: run.exitCode, stdout: new TextDecoder().decode(run.stdout), stderr: new TextDecoder().decode(run.stderr) };
  };
  expect(protocol(server)).toEqual({ exitCode: 0, stdout: output, stderr: "" });
  expect(protocol(server, counts, true).exitCode).toBe(77);
  expect(protocol(edited('SERVER_ID = "odyssey-offline-control-aggregate"', 'SERVER_ID = "foreign-peer"')).exitCode).toBe(77);
  expect(protocol(edited('"openWorldHint": False', '"openWorldHint": True')).exitCode).toBe(77);
  expect(protocol(edited('"tools": [ADVERTISEMENT]', '"tools": [ADVERTISEMENT, ADVERTISEMENT]')).exitCode).toBe(77);
  expect(protocol(edited('"id": identifier, "result": result', '"id": identifier + 1, "result": result')).exitCode).toBe(76);
  expect(protocol(server, { ...counts, payload: "not a numeric field" }).exitCode).toBe(76);
  expect(protocol(server, { ...counts, observedEventCount: 9 }).exitCode).toBe(76);
});

// Explicit native isolation qualification uses only synthetic aggregate counts.
if (process.env.ODYSSEY_VERIFY_OFFLINE_TOOLS === "1") test("actual isolated command and MCP tool qualify and verify three synthetic aggregate outcomes", async () => {
  const worker = await DockerPythonWorker.qualify("sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75");
  const cases: OfflineWorkerInput[] = [
    { expectedEventCount: 6, observedEventCount: 6, matchedDetectionCount: 6, missingArtifactCount: 0 },
    { expectedEventCount: 6, observedEventCount: 6, matchedDetectionCount: 4, missingArtifactCount: 0 },
    { expectedEventCount: 6, observedEventCount: 4, matchedDetectionCount: 3, missingArtifactCount: 1 },
  ];
  for (const kind of kinds) {
    const manifest = await qualifyOfflineControlTool(worker, kind, `offline-${kind}-qualification`, allowed);
    expect(manifest.imageId).toBe(worker.qualification.imageId);
    for (const [index, value] of cases.entries()) {
      const result = await executeOfflineControlTool(worker, `offline-${kind}-test-${index}`, manifest, value, allowed);
      expect(result.status).toBe("succeeded");
      expect(result.cleanupVerified).toBe(true);
      expect(verifyOfflineControlToolOutput(result, value, manifest)).toBe(true);
      expect(JSON.parse(result.stdout)).toEqual(expectedOfflineWorkerOutput(value));
    }
  }
});
