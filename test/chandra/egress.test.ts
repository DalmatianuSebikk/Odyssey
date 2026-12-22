import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  ChandraSupervisor,
  M1_PROVIDER_INFERENCE_CAPABILITY,
  createDefaultM0Policy,
  createM1ProviderPolicy,
} from "../../src/chandra/index.ts";
import type { EvidenceRecord, RunRecord } from "../../src/contracts/index.ts";

describe("CHANDRA M1 provider egress authorization & attribution checks", () => {
  const now = "2026-12-12T12:00:00Z";

  test("M0 default policy strictly denies provider egress (offline-by-default)", () => {
    const supervisor = new ChandraSupervisor(
      createDefaultM0Policy({
        missionId: "m-offline",
        allowedFixtureRoots: [resolve("fixtures/m0-cve")],
      }),
    );

    const cap = supervisor.authorizeCapability({
      missionId: "m-offline",
      runId: null,
      capability: M1_PROVIDER_INFERENCE_CAPABILITY,
      now,
    });
    expect(cap.allowed).toBe(false);
    expect(cap.reasonCode).toBe("unknown-or-unauthorized-capability");

    const egress = supervisor.authorizeProviderEgress({
      missionId: "m-offline",
      runId: null,
      conversationId: null,
      endpoint: "https://api.z.ai/api/coding/paas/v4/chat/completions",
      dataClass: "operator-conversation",
      model: "glm-5.4",
      now,
    });
    expect(egress.allowed).toBe(false);
    expect(egress.reasonCode).toBe("unknown-or-unauthorized-capability");
    expect(egress.audit.category).toBe("egress");
  });

  test("M1 opt-in policy enforces exact host allowlist, scheme, userinfo, data class and mission scope", () => {
    const supervisor = new ChandraSupervisor(
      createM1ProviderPolicy({
        missionId: "m-m1",
        allowedFixtureRoots: [resolve("fixtures/m0-cve")],
        allowedProviderHosts: ["api.z.ai", "127.0.0.1:11434"],
        allowedDataClasses: ["synthetic-evidence", "operator-conversation"],
      }),
    );

    // Allowed exact HTTPS host + synthetic data
    const okSynthetic = supervisor.authorizeProviderEgress({
      missionId: "m-m1",
      runId: "run-1",
      conversationId: null,
      endpoint: "https://api.z.ai/api/coding/paas/v4/chat/completions",
      dataClass: "synthetic-evidence",
      model: "glm-5.4",
      now,
    });
    expect(okSynthetic.allowed).toBe(true);
    expect(okSynthetic.host).toBe("api.z.ai");
    expect(okSynthetic.audit.category).toBe("egress");

    // Allowed loopback HTTP when explicitly allowlisted
    const okLoopback = supervisor.authorizeProviderEgress({
      missionId: "m-m1",
      runId: null,
      conversationId: "conv-1",
      endpoint: "http://127.0.0.1:11434/v1/chat/completions",
      dataClass: "operator-conversation",
      model: "llama3.2",
      now,
    });
    expect(okLoopback.allowed).toBe(true);

    // Unconditional denial of non-synthetic / sensitive evidence
    const deniedSensitive = supervisor.authorizeProviderEgress({
      missionId: "m-m1",
      runId: "run-1",
      conversationId: null,
      endpoint: "https://api.z.ai/api/coding/paas/v4/chat/completions",
      dataClass: "non-synthetic-evidence",
      model: "glm-5.4",
      now,
    });
    expect(deniedSensitive.allowed).toBe(false);
    expect(deniedSensitive.reasonCode).toBe("egress-sensitive-data-denied");

    // Unallowlisted host & subdomain spoofing denied
    const deniedHost = supervisor.authorizeProviderEgress({
      missionId: "m-m1",
      runId: null,
      conversationId: null,
      endpoint: "https://evil.api.z.ai/v1/chat/completions",
      dataClass: "operator-conversation",
      model: "glm-5.4",
      now,
    });
    expect(deniedHost.allowed).toBe(false);
    expect(deniedHost.reasonCode).toBe("egress-host-not-allowed");

    // Plain HTTP to remote host denied
    const deniedHttp = supervisor.authorizeProviderEgress({
      missionId: "m-m1",
      runId: null,
      conversationId: null,
      endpoint: "http://api.z.ai/api/coding/paas/v4/chat/completions",
      dataClass: "operator-conversation",
      model: "glm-5.4",
      now,
    });
    expect(deniedHttp.allowed).toBe(false);
    expect(deniedHttp.reasonCode).toBe("egress-insecure-scheme-denied");

    // Embedded URL credentials denied
    const deniedUserinfo = supervisor.authorizeProviderEgress({
      missionId: "m-m1",
      runId: null,
      conversationId: null,
      endpoint: "https://user:secret@api.z.ai/api/coding/paas/v4/chat/completions",
      dataClass: "operator-conversation",
      model: "glm-5.4",
      now,
    });
    expect(deniedUserinfo.allowed).toBe(false);
    expect(deniedUserinfo.reasonCode).toBe("egress-credentials-in-url-denied");

    // Cross-mission scope mismatch denied
    const deniedMission = supervisor.authorizeProviderEgress({
      missionId: "other-mission",
      runId: null,
      conversationId: null,
      endpoint: "https://api.z.ai/api/coding/paas/v4/chat/completions",
      dataClass: "operator-conversation",
      model: "glm-5.4",
      now,
    });
    expect(deniedMission.allowed).toBe(false);
    expect(deniedMission.reasonCode).toBe("mission-scope-mismatch");

    // M0 forbidden capabilities stay strictly forbidden even under M1 policy
    for (const forbiddenCap of ["shell.exec", "network.fetch", "advisory.fetch", "credential.collect"]) {
      const capDecision = supervisor.authorizeCapability({
        missionId: "m-m1",
        runId: null,
        capability: forbiddenCap,
        now,
      });
      expect(capDecision.allowed).toBe(false);
      expect(capDecision.reasonCode).toBe("capability-forbidden");
    }
  });

  test("validateDraftEnvelope accepts honest model attribution and rejects identity spoofing", () => {
    const supervisor = new ChandraSupervisor(
      createM1ProviderPolicy({
        missionId: "m-attr",
        allowedFixtureRoots: [resolve("fixtures/m0-cve")],
        allowedProviderHosts: ["api.z.ai"],
      }),
    );

    const run: RunRecord = {
      runId: "run-attr",
      missionId: "m-attr",
      parentRunId: null,
      state: "running",
      pinned: {
        domainId: "cve-research-applicability",
        domainRevision: "0.2",
        dcsVersion: "0.1",
        questionId: "applicability",
        limits: { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 },
        allowedCapabilities: ["fixture.read", "persistence.local", M1_PROVIDER_INFERENCE_CAPABILITY],
        effectiveSettingsHash: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
      },
      cancellationRequestedAt: null,
      cancellationReason: null,
      failure: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };

    const evidence: EvidenceRecord[] = [
      {
        evidenceId: "ev_test_1",
        missionId: "m-attr",
        runId: "run-attr",
        artifactKind: "inventory",
        mediaType: "application/json",
        basis: "observed",
        synthetic: true,
        trustClass: "untrusted-artifact",
        contentHash: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        byteLength: 2,
        rawContent: "{}",
        provenance: {
          sourceId: "inventory.json",
          sourcePath: "fixtures/m0-cve/case-01-affected/inventory.json",
          sourceRevision: null,
          capturedAt: null,
          ingestedAt: now,
          acquisitionMethod: "local-fixture-read",
          derivationLinks: [],
          relationships: [],
        },
      },
    ];

    const validModelDraft = {
      claimId: "claim_model_1",
      missionId: "m-attr",
      runId: "run-attr",
      domainId: "cve-research-applicability",
      domainRevision: "0.2",
      dcsVersion: "0.1",
      questionId: "applicability",
      statement: "Synthetic assessment from provider model.",
      domainLabel: "unknown",
      basis: "inferred",
      certainty: "evidence-backed",
      severity: "unknown",
      exploitability: "unknown",
      synthetic: true,
      supportingCitations: [
        {
          evidenceId: "ev_test_1",
          contentHash: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          locator: "",
          role: "inventory",
        },
      ],
      contradictoryCitations: [],
      missingPrerequisites: [],
      environmentalConditions: [],
      limitations: [],
      attribution: {
        actorKind: "model",
        actorId: "hal-provider:openai-compatible:zai-coding",
        modelIdentity: "glm-5.4",
        syntheticMock: false,
      },
    };

    const ok = supervisor.validateDraftEnvelope({
      rawDraft: validModelDraft,
      run,
      scopedEvidence: evidence,
      locatorSyntax: "json-pointer",
      expectedAttribution: {
        actorKind: "model",
        actorId: "hal-provider:openai-compatible:zai-coding",
        modelIdentity: "glm-5.4",
        syntheticMock: false,
      },
    });
    expect(ok.valid).toBe(true);
    expect(ok.draft?.attribution.actorKind).toBe("model");
    expect(ok.draft?.attribution.syntheticMock).toBe(false);

    // Spoofed modelIdentity must fail attribution-identity-mismatch
    const spoofed = supervisor.validateDraftEnvelope({
      rawDraft: {
        ...validModelDraft,
        attribution: {
          actorKind: "model",
          actorId: "hal-provider:openai-compatible:zai-coding",
          modelIdentity: "gpt-99-spoofed",
          syntheticMock: false,
        },
      },
      run,
      scopedEvidence: evidence,
      locatorSyntax: "json-pointer",
      expectedAttribution: {
        actorKind: "model",
        actorId: "hal-provider:openai-compatible:zai-coding",
        modelIdentity: "glm-5.4",
        syntheticMock: false,
      },
    });
    expect(spoofed.valid).toBe(false);
    expect(spoofed.issues.some((i) => i.code === "attribution-identity-mismatch")).toBe(true);
  });
});

test("generic provider egress cannot grant the separately reviewed offline control projection class", () => {
  const supervisor = new ChandraSupervisor(createM1ProviderPolicy({ missionId: "offline-projection", allowedFixtureRoots: [], allowedProviderHosts: ["127.0.0.1:11434"], allowedDataClasses: ["minimized-control-aggregate"] }));
  const decision = supervisor.authorizeProviderEgress({ missionId: "offline-projection", runId: "run", conversationId: null,
    endpoint: "http://127.0.0.1:11434/v1/chat/completions", dataClass: "minimized-control-aggregate", model: "local-test", now: "2026-12-21T12:00:00.000Z" });
  expect(decision.allowed).toBe(false);
  expect(decision.reasonCode).toBe("egress-sensitive-data-denied");
});
