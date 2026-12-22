import { expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/index.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import { createExtensionCatalogue } from "../../src/extensions/catalogue.ts";
import { HalRuntime } from "../../src/hal/index.ts";
import type { HalDomainReasoningRequest } from "../../src/hal/types.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const imageId = sha256Digest("lab-knowledge-image");
const qualification = { schemaVersion: "python-worker-v1" as const, imageId, runtimeDigest: sha256Digest("runtime"),
  environmentDigest: sha256Digest("environment"), qualifiedAt: "2026-12-21T00:00:00.000Z", pythonVersion: "test", checks: {} };

/** The laboratory without --cognitive-lab still has to hand the reviewed assessment
 * method to the model: AE-35 selects it, the step request carries it. */
test("a non-cognitive laboratory step delivers the reviewed assessment method to the model", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const seen: HalDomainReasoningRequest[] = [];
  const identity = { adapterId: "hal-a", providerKind: "mock" as const, modelIdentity: "scripted", syntheticMock: true };
  const hal = new HalRuntime({ identity, async invoke(request) {
    if (request.mode !== "domain-reasoning") throw new Error("Expected an assessment step request.");
    seen.push(request);
    return { ok: true as const, adapterIdentity: identity, providerUsage: null, output: { syntheticMock: true,
      message: "Operator review requested.", draftClaim: null, capabilityProposals: [], expansionRequests: [], notes: [],
      assessmentIntent: "seek-review", assessmentRationale: "Scripted review request for the wiring test." } };
  } });
  const worker = { qualification, execute: async () => { throw new Error("The worker is not used by this test."); } } as unknown as PythonWorker;
  const desk = new EngagementDesk(store, undefined, async () => worker, undefined, undefined, undefined, () => hal);
  try {
    await desk.create({ missionId: "lab-knowledge", operator: "op", automation: "phase", workerImage: imageId, webLab: true, localModel: "test-model" });
    const state = await desk.advance("lab-knowledge", "laboratory");
    expect(state.engagement.cognitiveMode).toBeUndefined();
    expect(seen.length).toBeGreaterThan(0);
    const references = seen[0]!.knowledgeReferences ?? [];
    expect(references.map(item => item.referenceId)).toContain("knowledge-pack.odyssey-assessment#owned-cookie-consistency-v1");
    expect(references.some(item => item.extensionId === "knowledge-pack.odyssey-operational-methods")).toBe(false);
    // The selection is recorded with the step, so the delivered material can be audited.
    expect(state.runs[0]?.state).toBe("suspended");
  } finally { store.close(); }
});


test("an enabled operational pack reaches an offline laboratory step with its authorized sandbox method", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const seen: HalDomainReasoningRequest[] = [];
  const identity = { adapterId: "hal-a", providerKind: "mock" as const, modelIdentity: "scripted", syntheticMock: true };
  const hal = new HalRuntime({ identity, async invoke(request) {
    if (request.mode !== "domain-reasoning") throw new Error("Expected an assessment step request.");
    seen.push(request);
    return { ok: true as const, adapterIdentity: identity, providerUsage: null, output: { syntheticMock: true,
      message: "Operator review requested.", draftClaim: null, capabilityProposals: [], expansionRequests: [], notes: [],
      assessmentIntent: "seek-review", assessmentRationale: "Scripted review request for the wiring test." } };
  } });
  const worker = { qualification, execute: async () => { throw new Error("The worker is not used by this test."); } } as unknown as PythonWorker;
  const desk = new EngagementDesk(store, undefined, async () => worker, undefined, undefined, undefined, () => hal);
  try {
    const catalogue = createExtensionCatalogue({store});
    const id = "knowledge-pack.odyssey-operational-methods";
    expect(catalogue.install(id).ok && catalogue.enable(id).ok).toBe(true);
    await desk.create({ missionId: "lab-methods", operator: "op", automation: "phase", workerImage: imageId, webLab: true, localModel: "test-model" });
    await desk.advance("lab-methods", "laboratory");
    const references = (seen[0]?.knowledgeReferences ?? []).filter(item => item.extensionId === id).map(item => item.referenceId);
    expect(references).toContain(id + "#assessment-method.md");
    expect(references).toContain(id + "#sandbox-analysis.md");
    expect(references).not.toContain(id + "#osint-source-evaluation.md");
  } finally { store.close(); }
});
