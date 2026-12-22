import { expect, test } from "bun:test";
import { hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { buildOfflineControlLocalBody, invokeOfflineControlLocal, runOfflineControlParticipant, replayOfflineControlParticipant, validateOfflineControlModelReply, type OfflineControlModelRequest, type OfflineControlModelResponse } from "../../src/harness/offline-control-cognition.ts";

const model = { name: "qwen2.5:7b-instruct-q4_K_M", digest: sha256Digest("local-test-model") };
const sourceDigest = sha256Digest("opaque-source"), contextDigest = sha256Digest("opaque-context");
const projection = { expectedEventCount: 6, observedEventCount: 5, matchedDetectionCount: 5, missingArtifactCount: 0 };
const role = "hal" as const;
const telemetry = { requestCount: 1, latencyMs: 42, httpStatus: 200, providerRequestId: "local-request", streamed: false, rawUsage: null };
const providerUsage = { input: 20, output: 13, overlapSemantics: "test" };
function returned(request: OfflineControlModelRequest, override: Record<string, unknown> = {}): OfflineControlModelResponse {
  return { status: "returned", model, text: JSON.stringify({ missingObservations: 1, missedDetections: 0, missingSources: 0, observationComplete: false, conclusion: "inconclusive", citation: request.citation, ...override }), providerUsage, telemetry };
}
const common = { projection, sourceDigest, contextDigest, role, model };

test("numeric projection and exact opaque citation are the only evidence on the fixed local wire", async () => {
  const requests: OfflineControlModelRequest[] = [];
  const result = await runOfflineControlParticipant({ ...common, invoke: async request => { requests.push(request); return returned(request); } });
  expect(result.status).toBe("verified");
  expect(result.interpretation?.conclusion).toBe("inconclusive");
  expect(result.interpretation?.sourceDigest).toBe(sourceDigest);
  expect(result.interpretation?.contextDigest).toBe(contextDigest);
  const direct = validateOfflineControlModelReply(JSON.stringify({ missingObservations: 1, missedDetections: 0, missingSources: 0, observationComplete: false, conclusion: "inconclusive", citation: requests[0]!.citation }), requests[0]!);
  expect(direct.interpretation).toEqual(result.interpretation);
  expect(result.attempts[0]?.providerUsage).toEqual({ input: 20, output: 13, uncachedInput: null, cacheRead: null, cacheWrite: null, reasoning: null, overlapSemantics: "openai: input includes cacheRead; output includes reasoning" });
  const body = buildOfflineControlLocalBody(requests[0]!);
  expect(sha256Digest(body)).toBe(requests[0]!.bodyDigest);
  expect(body.includes(sourceDigest)).toBe(false);
  expect(body.includes(contextDigest)).toBe(false);
  expect(body.includes(requests[0]!.citation)).toBe(true);
  const wire = JSON.parse(body);
  expect(wire.stream).toBe(false);
  expect(Object.hasOwn(wire, "tools")).toBe(false);
  expect(wire.model).toBe(model.name);
  expect(wire.response_format.json_schema.schema.properties.conclusion.enum).toEqual(["covered", "gap", "inconclusive"]);
});

test("independent bounded repair rejects wrong conclusions even when facts are correct, without including the answer", async () => {
  const requests: OfflineControlModelRequest[] = [];
  const result = await runOfflineControlParticipant({ ...common, invoke: async request => {
    requests.push(request);
    if (request.attempt === 1) return returned(request, { conclusion: "covered" });
    if (request.attempt === 2) return returned(request, { missingObservations: 0 });
    return returned(request);
  } });
  expect(result.status).toBe("verified");
  expect(result.attempts.length).toBe(3);
  expect(result.attempts[0]?.issueCodes).toContain("classification-mismatch");
  expect(result.attempts[1]?.issueCodes).toContain("arithmetic-mismatch");
  expect(requests[1]?.correction).toEqual(["classification-mismatch"]);
  expect(requests[2]?.correction).toEqual(["arithmetic-mismatch"]);
  expect(result.attempts[0]?.requestDigest).not.toBe(result.attempts[1]?.requestDigest);
});

test("replayed citation, invented fields, duplicate JSON and wrong model cannot become a verified interpretation", async () => {
  let calls = 0;
  const result = await runOfflineControlParticipant({ ...common, invoke: async request => {
    calls++;
    if (calls === 1) return returned(request, { citation: "foreign-source" });
    if (calls === 2) return returned(request, { exploitability: "critical" });
    const response = returned(request);
    if (response.status !== "returned") throw new Error("fixture");
    return { ...response, text: response.text.replace('"missingObservations":1', '"missingObservations":1,"missingObservations":1') };
  } });
  expect(result.status).toBe("abstained");
  expect(result.interpretation).toBeNull();
  expect(result.attempts.length).toBe(3);
  expect(result.attempts[0]?.issueCodes).toContain("citation-mismatch");
  const wrongModel = await runOfflineControlParticipant({ ...common, invoke: async request => ({ ...returned(request), model: { ...model, digest: sha256Digest("different") } }) });
  expect(wrongModel.status).toBe("abstained");
  expect(wrongModel.attempts.length).toBe(1);
  expect(wrongModel.attempts[0]?.issueCodes).toContain("model-pin-mismatch");
});

test("missing artifacts and empty evidence require an independently stated incomplete conclusion", async () => {
  for (const counts of [{ expectedEventCount: 5, observedEventCount: 5, matchedDetectionCount: 5, missingArtifactCount: 1 }, { expectedEventCount: 0, observedEventCount: 0, matchedDetectionCount: 0, missingArtifactCount: 0 }]) {
    const result = await runOfflineControlParticipant({ ...common, role: "sal", projection: counts, invoke: async request => returned(request, { missingObservations: 0, missingSources: counts.missingArtifactCount, observationComplete: false, conclusion: "inconclusive" }) });
    expect(result.status).toBe("verified");
    expect(result.role).toBe("sal");
  }
  let dispatched = false;
  try { await runOfflineControlParticipant({ ...common, projection: { ...projection, observedEventCount: 7 }, invoke: async request => { dispatched = true; return returned(request); } }); throw new Error("invalid accepted"); }
  catch (error) { expect((error as Error).message).toContain("counts"); }
  expect(dispatched).toBe(false);
});

test("the caller injected transport gets a literal loopback request with fixed operation, and incomplete provider response is denied", async () => {
  const final = await runOfflineControlParticipant({ ...common, invoke: async request => invokeOfflineControlLocal(request, {
    metadata: { missionId: "controlled-test", runId: "run-1", conversationId: null, dataClass: "synthetic-evidence" },
    transport: async wire => {
      expect(wire.url).toBe("http://127.0.0.1:11434/v1/chat/completions");
      expect(wire.metadata.operation).toBe("offline-control-hal");
      expect(wire.body).toBe(buildOfflineControlLocalBody(request));
      expect(wire.headers.Authorization).toBeUndefined();
      return { ok: true, latencyMs: 20, response: { status: 200, headers: {}, body: null, textBody: JSON.stringify({ id: "local-test", model: model.name, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ missingObservations: 1, missedDetections: 0, missingSources: 0, observationComplete: false, conclusion: "inconclusive", citation: request.citation }) }, finish_reason: "length" }], usage: { prompt_tokens: 40, completion_tokens: 10 } }) } };
    },
  }) });
  expect(final.status).toBe("abstained");
  expect(final.attempts[0]?.providerUsage?.input).toBe(40);
  expect(final.interpretation).toBeNull();
});


test("replay independently verifies the exact attempt schedule, pins and verdict even after a forged receipt is rehashed", async () => {
  const result = await runOfflineControlParticipant({ ...common, invoke: async request => request.attempt === 1 ? returned(request, { conclusion: "gap" }) : returned(request) });
  expect(replayOfflineControlParticipant(result, common)).toEqual(result);
  expect(() => replayOfflineControlParticipant(result, { ...common, role: "sal" })).toThrow();
  const incorrect = structuredClone(result);
  Object.assign(incorrect.attempts[1]!.interpretation!, { conclusion: "covered" });
  Object.assign(incorrect.interpretation!, { conclusion: "covered" });
  const { digest: _, ...body } = incorrect;
  expect(() => replayOfflineControlParticipant({ ...body, digest: hashCanonicalValue(body) }, common)).toThrow();
  const badSequence = { ...body, attempts: body.attempts.slice(1) };
  expect(() => replayOfflineControlParticipant({ ...badSequence, digest: hashCanonicalValue(badSequence) }, common)).toThrow();
});
