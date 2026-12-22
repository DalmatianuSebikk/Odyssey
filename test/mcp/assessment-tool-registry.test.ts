import { describe, expect, test } from "bun:test";
import { canonicalJson, hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { createMcpAssessmentManifest, expectedMcpResult, parseMcpManifest, reviewedMcpAdvertisement } from "../../src/contracts/assessment-mcp.ts";
import { qualifyAssessmentMcp } from "../../src/execution/mcp-executor.ts";
import { REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";
import type { PythonWorker, PythonWorkerJob } from "../../src/execution/python-worker.ts";

const qualification = { schemaVersion: "python-worker-v1" as const, imageId: sha256Digest("image"), environmentDigest: sha256Digest("environment"),
  runtimeDigest: sha256Digest("runtime"), qualifiedAt: "2026-12-21T00:00:00.000Z", pythonVersion: "3.15.2",
  checks: Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, true])) };
function fakeWorker(options: { qualification?: PythonWorker["qualification"]; stdout?: string; cleanupVerified?: boolean } = {}) {
  const calls: PythonWorkerJob[] = [];
  const worker: PythonWorker = { qualification: options.qualification ?? qualification, async execute(job) {
    calls.push(job);
    return { status: "succeeded", exitCode: 0, stdout: options.stdout ?? canonicalJson(expectedMcpResult(job.inputs)) + "\n", stderr: "", durationMs: 1,
      cleanupVerified: options.cleanupVerified ?? true };
  } };
  return { worker, calls };
}

describe("ENG-06 reviewed assessment MCP manifest", () => {
  test("pins a locally isolated tool, exact advertisement, schemas, worker, versions and result oracle", async () => {
    const first = fakeWorker(), second = fakeWorker({ qualification: { ...qualification, qualifiedAt: "2026-12-21T00:00:01.000Z" } });
    const manifest = await qualifyAssessmentMcp(first.worker);
    const advertisement = reviewedMcpAdvertisement();
    expect(manifest).toMatchObject({ serverId: "odyssey-assessment-cookie-metadata", toolId: "cookie-metadata-summary", version: "1.0.0",
      protocolVersion: "2025-06-18", destination: "isolated-guest-stdio", effect: "local-cookie-metadata-summary", accounting: "one-action-one-invocation",
      advertisementDigest: hashCanonicalValue(advertisement), argumentSchemaDigest: hashCanonicalValue(advertisement.inputSchema), resultSchemaDigest: hashCanonicalValue(advertisement.outputSchema),
      imageId: qualification.imageId, environmentDigest: qualification.environmentDigest, runtimeDigest: qualification.runtimeDigest,
      qualification: { workerIsolation: true, serverIdentity: true, advertisementPin: true, resultOracle: true } });
    expect(parseMcpManifest(manifest)).toEqual(manifest);
    expect((await qualifyAssessmentMcp(second.worker)).digest).toBe(manifest.digest);
    expect(first.calls).toHaveLength(1);
    const job = first.calls[0]!;
    expect(job.sourceDigest).toBe(sha256Digest(job.source));
    expect(job.source).toContain("shell=False");
    expect(job.source).toContain('"tools/list"');
    expect(job.source).toContain('"tools/call"');
    expect(job.source).toContain(manifest.serverSourceDigest);
    expect(expectedMcpResult(job.inputs).counts).toEqual({ consistent: 1, absent: 1, conflicting: 1, unknown: 0 });
  });

  test("rejects impersonated IDs, advertisement/schema drift, changed source, remote or undeclared effects even with recomputed digest", () => {
    const manifest = createMcpAssessmentManifest({ ...qualification, interpreterVersion: qualification.pythonVersion });
    for (const change of [{ serverId: "impostor" }, { toolId: "read-other" }, { version: "2.0.0" }, { protocolVersion: "future" },
      { advertisementDigest: sha256Digest("untrusted instruction") }, { argumentSchemaDigest: sha256Digest("permissive") },
      { resultSchemaDigest: sha256Digest("unknown result") }, { serverSourceDigest: sha256Digest("modified server") }, { clientSourceDigest: sha256Digest("modified caller") },
      { executable: "/bin/sh" }, { destination: "https://example.invalid" }, { effect: "remote-command" }, { inputClass: "private-evidence" },
      { accounting: "unbounded" }, { cancellation: "disabled" }, { limits: { ...manifest.limits, maxInvocations: 2 } }, { extraMethod: "tools/list" }]) {
      const changed = { ...manifest, ...change, digest: undefined };
      expect(() => parseMcpManifest(changed)).toThrow();
      expect(() => parseMcpManifest({ ...changed, digest: hashCanonicalValue(changed) })).toThrow();
    }
  });

  test("does not qualify an unconfined worker or an unverified probe", async () => {
    const unconfined = fakeWorker({ qualification: { ...qualification, checks: { ...qualification.checks, noNetwork: false } } });
    await expect(qualifyAssessmentMcp(unconfined.worker)).rejects.toThrow();
    expect(unconfined.calls).toHaveLength(0);
    await expect(qualifyAssessmentMcp(fakeWorker({ stdout: '{}' }).worker)).rejects.toThrow();
    await expect(qualifyAssessmentMcp(fakeWorker({ cleanupVerified: false }).worker)).rejects.toThrow();
  });
});
