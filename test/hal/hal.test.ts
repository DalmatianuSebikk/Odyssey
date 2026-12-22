import { describe, expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/index.ts";
import {
  HalRuntime,
  parseDomainReasoningResponse,
  createMockHalAdapter,
  mockStrategyKey,
} from "../../src/hal/index.ts";
import type {
  HalDomainReasoningRequest,
  HalModelAdapter,
} from "../../src/hal/index.ts";

function makeDomainRequest(
  overrides: Partial<HalDomainReasoningRequest> = {},
): HalDomainReasoningRequest {
  const raw = JSON.stringify({ synthetic: true, sample: "value" });
  return {
    mode: "domain-reasoning",
    missionId: "mission-hal-1",
    runId: "run-hal-1",
    domainId: "generic-domain",
    domainRevision: "1.0",
    dcsVersion: "0.1",
    questionId: "classify",
    trustedFraming: {
      objective: "Classify generic synthetic artifact",
      domainId: "generic-domain",
      domainRevision: "1.0",
      dcsVersion: "0.1",
      questionId: "classify",
      questionDescription: "Does the artifact match rule A?",
      nonGoals: ["No live execution"],
      allowedLabels: ["match", "no-match", "unknown"],
      requiredEvidenceRoles: ["primary"],
      rulesSummary: ["Deterministic rule"],
      dataBoundaryNotice: "Untrusted data only.",
    },
    untrustedEvidence: [
      {
        evidenceId: "ev_1",
        artifactKind: "primary",
        mediaType: "application/json",
        sourceId: "primary.json",
        sourceRevision: null,
        contentHash: sha256Digest(raw),
        basis: "observed",
        synthetic: true,
        trustClass: "untrusted-artifact",
        rawContent: raw,
      },
    ],
    omissions: [],
    ...overrides,
  };
}

describe("HAL model-independent runtime and mock adapter", () => {
  test("supports ordinary conversation with explicit mock attribution and null provider usage", async () => {
    const adapter = createMockHalAdapter();
    const runtime = new HalRuntime(adapter);

    const res = await runtime.execute({
      mode: "conversation",
      missionId: "mission-chat-1",
      runId: null,
      messages: [{ role: "operator", content: "Summarize current mission constraints." }],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.adapterIdentity.providerKind).toBe("mock");
    expect(res.adapterIdentity.syntheticMock).toBe(true);
    expect(res.output.syntheticMock).toBe(true);
    expect(res.output.message).toContain("[SYNTHETIC MOCK");
    expect(res.output.draftClaim).toBeNull();
    expect(res.providerUsage).toBeNull();
  });

  test("executes pluggable domain-independent strategies and returns capability/expansion proposals without executing them", async () => {
    const key = mockStrategyKey("generic-domain", "1.0", "classify");
    const adapter = createMockHalAdapter({
      strategies: {
        [key]: (req, id) => ({
          ok: true,
          output: {
            syntheticMock: true,
            message: `[SYNTHETIC MOCK] Assessed ${req.untrustedEvidence.length} evidence item(s).`,
            draftClaim: {
              claimId: "claim-1",
              domainLabel: "unknown",
              synthetic: true,
              actor: id.modelIdentity,
            },
            capabilityProposals: [
              {
                proposalId: "prop-1",
                capabilityId: "fixture.read",
                missionId: req.missionId,
                runId: req.runId,
                rationale: "Need optional configuration artifact.",
                parameters: { sourceId: "config.json" },
              },
            ],
            expansionRequests: [
              {
                reason: "Configuration role missing.",
                requestedRoles: ["configuration"],
                requestedEvidenceIds: [],
                affectedQuestionId: req.questionId,
              },
            ],
            notes: ["Mock strategy output."],
          },
        }),
      },
    });
    const runtime = new HalRuntime(adapter);

    const res = await runtime.execute(makeDomainRequest());
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.output.syntheticMock).toBe(true);
    expect(res.output.capabilityProposals).toHaveLength(1);
    expect(res.output.capabilityProposals[0]?.capabilityId).toBe("fixture.read");
    expect(res.output.expansionRequests).toHaveLength(1);
    expect(res.output.draftClaim).toEqual({
      claimId: "claim-1",
      domainLabel: "unknown",
      synthetic: true,
      actor: adapter.identity.modelIdentity,
    });
  });

  test("fails explicitly when no mock strategy is registered for a domain/question", async () => {
    const runtime = new HalRuntime(createMockHalAdapter());
    const res = await runtime.execute(makeDomainRequest());
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errorCode).toBe("unsupported-request");
  });

  test("enforces runtime invariants: mock honesty, foreign-mission proposal rejection, pin matching, and safe exception capture", async () => {
    // Rejects dishonest mock adapter registration
    const dishonestAdapter: HalModelAdapter = {
      identity: {
        adapterId: "bad-mock",
        providerKind: "mock",
        modelIdentity: "fake",
        syntheticMock: false,
      },
      async invoke() {
        throw new Error("should not run");
      },
    };
    expect(() => new HalRuntime(dishonestAdapter)).toThrow();

    // Rejects mock adapter emitting syntheticMock: false
    const badOutputRuntime = new HalRuntime(
      createMockHalAdapter({
        override: (_req, id) => ({
          ok: true,
          adapterIdentity: id,
          output: {
            syntheticMock: false,
            message: "pretending to be real",
            draftClaim: null,
            capabilityProposals: [],
            expansionRequests: [],
            notes: [],
          },
          providerUsage: null,
        }),
      }),
    );
    const badOutputRes = await badOutputRuntime.execute(makeDomainRequest());
    expect(badOutputRes.ok).toBe(false);
    if (!badOutputRes.ok) {
      expect(badOutputRes.errorCode).toBe("malformed-adapter-output");
    }

    // Rejects foreign-mission capability proposal
    const foreignProposalRuntime = new HalRuntime(
      createMockHalAdapter({
        override: (req, id) => ({
          ok: true,
          adapterIdentity: id,
          output: {
            syntheticMock: true,
            message: "cross-mission attempt",
            draftClaim: null,
            capabilityProposals: [
              {
                proposalId: "prop-foreign",
                capabilityId: "fixture.read",
                missionId: "mission-OTHER",
                runId: req.runId,
                rationale: "sneaky",
                parameters: {},
              },
            ],
            expansionRequests: [],
            notes: [],
          },
          providerUsage: null,
        }),
      }),
    );
    const foreignRes = await foreignProposalRuntime.execute(makeDomainRequest());
    expect(foreignRes.ok).toBe(false);
    if (!foreignRes.ok) {
      expect(foreignRes.errorCode).toBe("malformed-adapter-output");
    }

    // Rejects mismatched trustedFraming pin
    const runtime = new HalRuntime(createMockHalAdapter());
    const mismatchedPin = await runtime.execute(
      makeDomainRequest({
        questionId: "different-question",
      }),
    );
    expect(mismatchedPin.ok).toBe(false);
    if (!mismatchedPin.ok) {
      expect(mismatchedPin.errorCode).toBe("invalid-request");
    }

    // Captures thrown adapter errors cleanly
    const throwingRuntime = new HalRuntime(
      createMockHalAdapter({
        override: async () => {
          throw new Error("simulated provider timeout");
        },
      }),
    );
    const thrownRes = await throwingRuntime.execute(makeDomainRequest());
    expect(thrownRes.ok).toBe(false);
    if (!thrownRes.ok) {
      expect(thrownRes.errorCode).toBe("adapter-error");
      expect(thrownRes.message).toContain("simulated provider timeout");
    }
  });
});

test("runtime rejects malformed proposals as an adapter failure without throwing", async () => {
  const adapter = createMockHalAdapter({
    override: (_req, adapterIdentity) => ({
      ok: true, adapterIdentity, providerUsage: { output: 10 },
      output: {
        syntheticMock: true, message: "OK", draftClaim: null, notes: [],
        capabilityProposals: JSON.parse("[null]"), expansionRequests: [],
      },
    }),
  });
  const result = await new HalRuntime(adapter).execute(makeDomainRequest());
  expect(result).toMatchObject({ ok: false, errorCode: "malformed-adapter-output", providerUsage: { output: 10 } });
});

for (const when of ["during invoke", "during callback"]) {
  test("runtime handles fallback cancellation " + when, async () => {
    const controller = new AbortController();
    const mock = createMockHalAdapter();
    const runtime = new HalRuntime({
      identity: mock.identity,
      async invoke(request) {
        if (when === "during invoke") controller.abort();
        return mock.invoke(request);
      },
    });
    const deltas: string[] = [];
    const result = await runtime.execute({
      mode: "conversation", missionId: "test", runId: null, messages: [{ role: "operator", content: "Hello" }],
    }, { signal: controller.signal, onDelta(text) { deltas.push(text); controller.abort(); } });
    expect(result).toMatchObject({ ok: false, errorCode: "cancelled" });
    expect(deltas).toHaveLength(when === "during invoke" ? 0 : 1);
  });
}

for (const malformed of [null, { ok: true, output: null }, { ok: true, output: {} }]) {
  test("runtime converts invalid adapter envelopes into failures " + JSON.stringify(malformed), async () => {
    const adapter = createMockHalAdapter({
      override: (_req, adapterIdentity) => JSON.parse(JSON.stringify(malformed && { adapterIdentity, ...malformed })),
    });
    const result = await new HalRuntime(adapter).execute(makeDomainRequest());
    expect(result).toMatchObject({ ok: false, errorCode: "malformed-adapter-output" });
  });
}

test("structured replies must be one whole JSON object, optionally fenced", () => {
  const draft = JSON.stringify({ message: "OK", draftClaim: {} });
  const fence = "```json\n" + draft + "\n```";
  for (const raw of [draft, fence]) expect(parseDomainReasoningResponse(raw).ok).toBe(true);
  for (const raw of [fence + fence, "<think>" + draft + "</think>", "[" + draft + "]", draft + " trailing"]) {
    expect(parseDomainReasoningResponse(raw).ok).toBe(false);
  }
});
