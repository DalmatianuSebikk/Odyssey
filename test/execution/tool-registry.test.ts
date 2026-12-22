import { describe, expect, test } from "bun:test";
import { commandArgv, JSON_FORMAT_EXECUTABLE, parseToolManifest } from "../../src/contracts/assessment-tool.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import type { PythonWorker, PythonWorkerJob } from "../../src/execution/python-worker.ts";
import { qualifyReviewedTool, REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";

const imageId = sha256Digest("image"), environmentDigest = sha256Digest("environment"), runtimeDigest = sha256Digest("runtime");
const executableDigest = sha256Digest("binary"), moduleDigest = sha256Digest("json.tool source");
const makeQualification = (qualifiedAt = "2026-12-21T00:00:00.000Z") => ({ schemaVersion: "python-worker-v1" as const, imageId,
  environmentDigest, runtimeDigest, qualifiedAt, pythonVersion: "3.15.2", checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, true])) });

const unsorted = [{ z: 7, a: { second: 2, first: 1 } }];
const sorted = [{ a: { first: 1, second: 2 }, z: 7 }];
function probeReceipt() {
  return { executable: JSON_FORMAT_EXECUTABLE, executableDigest, moduleDigest, interpreterVersion: "3.15.2",
    outputs: ([{ sortKeys: false, indent: 2 }, { sortKeys: false, indent: 4 }, { sortKeys: true, indent: 2 }, { sortKeys: true, indent: 4 }] as const)
      .map(options => ({ argv: commandArgv(options), exitCode: 0, stdout: JSON.stringify(options.sortKeys ? sorted : unsorted, null, options.indent) + "\n", stderr: "" })) };
}
function fakeWorker(options: { receipt?: unknown; qualification?: PythonWorker["qualification"]; cleanupVerified?: boolean; exitCode?: number } = {}) {
  const calls: PythonWorkerJob[] = [];
  const worker: PythonWorker = { qualification: options.qualification ?? makeQualification(), async execute(job) {
    calls.push(job);
    return { status: options.exitCode ? "failed" : "succeeded", exitCode: options.exitCode ?? 0, stdout: JSON.stringify(options.receipt ?? probeReceipt()),
      stderr: "", durationMs: 1, cleanupVerified: options.cleanupVerified ?? true };
  } };
  return { worker, calls };
}

describe("ENG-04 tool registry", () => {
  test("qualifies exact executable, stdlib module, reviewed argv outputs and reproducible host manifest", async () => {
    const first = fakeWorker(), second = fakeWorker({ qualification: makeQualification("2026-12-21T00:00:01.000Z") });
    const manifest = await qualifyReviewedTool(first.worker);
    expect(parseToolManifest(manifest)).toEqual(manifest);
    expect(manifest).toMatchObject({ toolId: "json-format", version: "1.0.0", executable: JSON_FORMAT_EXECUTABLE, executableDigest,
      moduleDigest, interpreterVersion: "3.15.2", imageId, environmentDigest, qualification: { executablePin: true, modulePin: true, commandOutput: true } });
    expect((await qualifyReviewedTool(second.worker)).digest).toBe(manifest.digest);
    expect(first.calls).toHaveLength(1);
    const job=first.calls[0]!;
    expect(job.sourceDigest).toBe(sha256Digest(job.source));
    expect(job.source).toContain("shell=False");
    expect(job.source).toContain("json.tool");
    expect(job.source).toContain("sys.executable");
    expect(job.inputs).toEqual([{ evidenceId: "ev-reviewed-tool-qualification", contentHash: sha256Digest('{"z":7,"a":{"second":2,"first":1}}'), rawContent: '{"z":7,"a":{"second":2,"first":1}}' }]);
  });

  test("rejects worker qualification drift before executing, and invalid tool probe receipts afterwards", async () => {
    const q=makeQualification();
    for (const qualification of [{ ...q, pythonVersion: "test" }, { ...q, checks: { ...q.checks, noNetwork: false } }, { ...q, runtimeDigest: "no-pin" as typeof runtimeDigest }]) {
      const fake=fakeWorker({qualification});
      await expect(qualifyReviewedTool(fake.worker)).rejects.toThrow();
      expect(fake.calls).toHaveLength(0);
    }
    const receipt=probeReceipt();
    for (const options of [
      { receipt: { ...receipt, executable: "/bin/sh" } },
      { receipt: { ...receipt, executableDigest: "not-sha" } },
      { receipt: { ...receipt, interpreterVersion: "3.15.1" } },
      { receipt: { ...receipt, outputs: [{ ...receipt.outputs[0]!, stdout: "fake" }, ...receipt.outputs.slice(1)] } },
      { receipt: { ...receipt, outputs: receipt.outputs.slice(1) } },
      { receipt: { ...receipt, outputs: [{ ...receipt.outputs[0]!, argv: ["-c", "print(1)"] }, ...receipt.outputs.slice(1)] } },
      { cleanupVerified: false }, { exitCode: 3 },
    ]) await expect(qualifyReviewedTool(fakeWorker(options).worker)).rejects.toThrow();
  });
});
