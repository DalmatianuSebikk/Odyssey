import { describe, expect, test } from "bun:test";
import {
  ChandraSupervisor,
  M0_DEFAULT_ALLOWED_CAPABILITIES,
  M0_DEFAULT_LIMITS,
  createDefaultM0Policy,
} from "../../src/chandra/index.ts";
import {
  deriveObservationId,
  evidenceReferenceFromRecord,
  hashCanonicalValue,
  sha256Digest,
  type EvidenceRecord,
  type ExpectedModelObservationAttribution,
  type ObservationRecord,
  type RunRecord,
} from "../../src/contracts/index.ts";

const NOW = "2026-12-14T00:00:00.000Z";

function makeRun(missionId: string, runId: string): RunRecord {
  return {
    runId,
    missionId,
    parentRunId: null,
    state: "running",
    pinned: {
      domainId: "cve-research-applicability",
      domainRevision: "0.2",
      dcsVersion: "0.1",
      questionId: "is-cve-applicable",
      limits: M0_DEFAULT_LIMITS,
      allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
      effectiveSettingsHash: hashCanonicalValue({ limits: M0_DEFAULT_LIMITS }),
    },
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: null,
    failure: null,
    cancellationRequestedAt: null,
    cancellationReason: null,
  };
}

function makeEvidence(
  missionId: string,
  runId: string,
  evidenceId: string,
  rawContent: string,
  mediaType = "application/json",
): EvidenceRecord {
  return {
    evidenceId,
    missionId,
    runId,
    artifactKind: mediaType === "application/json" ? "component-manifest" : "source-file",
    mediaType,
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash: sha256Digest(rawContent),
    byteLength: new TextEncoder().encode(rawContent).byteLength,
    rawContent,
    provenance: {
      sourceId: `src-${evidenceId}`,
      sourcePath: `/synthetic/${evidenceId}`,
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: NOW,
      derivationLinks: [],
      relationships: [],
    },
  };
}

describe("CHANDRA reasoning observation validation boundary (M3.1A)", () => {
  const missionId = "mission-alpha";
  const runId = "run-alpha-1";
  const supervisor = new ChandraSupervisor(
    createDefaultM0Policy({ missionId, allowedFixtureRoots: ["/synthetic"] }),
  );
  const run = makeRun(missionId, runId);
  const jsonEv = makeEvidence(
    missionId,
    runId,
    "ev_alpha_json",
    '{"component":{"name":"widget","version":"1.4.2"}}',
    "application/json",
  );
  const textEv = makeEvidence(
    missionId,
    runId,
    "ev_alpha_py",
    "def handle(user_input):\n    cmd = user_input\n    run(cmd)\n",
    "text/x-python",
  );
  const foreignEv = makeEvidence(
    "mission-beta",
    "run-beta-1",
    "ev_beta_secret",
    '{"secret":"foreign-mission-data"}',
    "application/json",
  );

  test("accepts valid deterministic and operator observations and emits audit records", () => {
    const detObs: ObservationRecord = {
      kind: "observation",
      observationId: deriveObservationId({
        missionId,
        runId,
        domainId: "cve-research-applicability",
        propositionKey: "component.version",
        attributionSourceKind: "deterministic",
        contentKey: jsonEv.contentHash,
      }),
      missionId,
      runId,
      domainId: "cve-research-applicability",
      propositionKey: "component.version",
      statement: "Observed component version 1.4.2.",
      basis: "observed",
      observedValue: "1.4.2",
      unit: null,
      evidenceRefs: [evidenceReferenceFromRecord(jsonEv, "/component/version", "manifest")],
      derivedFrom: [],
      attribution: {
        sourceKind: "deterministic",
        producerId: "odyssey.discovery.cve",
        algorithmId: "semver-m0-v1",
        algorithmVersion: "1.0.0",
        inputDigest: jsonEv.contentHash,
      },
      synthetic: true,
      limitations: [],
      recordedAt: NOW,
    };

    const detDecision = supervisor.validateReasoningObservation({
      observation: detObs,
      run,
      scopedEvidence: [jsonEv],
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(detDecision.valid).toBe(true);
    expect(detDecision.observation).toEqual(detObs);
    expect(detDecision.audit.decision).toBe("allow");
    expect(detDecision.audit.category).toBe("validation");

    // Line-range locator syntax works identically for operator-supplied source observations.
    const opObs: ObservationRecord = {
      ...detObs,
      observationId: "obs_operator_line",
      domainId: "source-code-review",
      propositionKey: "sink.reachability.note",
      statement: "Operator noted line 3 invokes run(cmd).",
      evidenceRefs: [evidenceReferenceFromRecord(textEv, "L3", "source-line")],
      attribution: {
        sourceKind: "operator",
        operatorId: "analyst-1",
        suppliedAt: NOW,
        verificationStatus: "unverified-operator-input",
      },
    };
    const opDecision = supervisor.validateReasoningObservation({
      observation: opObs,
      run,
      scopedEvidence: [textEv],
      locatorSyntax: "line-range",
      now: NOW,
    });
    expect(opDecision.valid).toBe(true);
    expect(opDecision.observation?.attribution.sourceKind).toBe("operator");
    expect(opDecision.audit.decision).toBe("allow");
  });

  test("stamps runtimeVerified on matching model observation and blocks attribution spoofing", () => {
    const expectedModel: ExpectedModelObservationAttribution = {
      actorKind: "model",
      role: "hal",
      adapterId: "hal-provider:openai-compatible:zai-coding",
      providerKind: "provider",
      modelIdentity: "glm-5.4",
      syntheticMock: false,
    };

    const modelObs: ObservationRecord = {
      kind: "observation",
      observationId: "obs_hal_semantic_1",
      missionId,
      runId,
      domainId: "cve-research-applicability",
      propositionKey: "semantic.version-match",
      statement: "Model interprets manifest version as within affected range.",
      basis: "inferred",
      observedValue: null,
      unit: null,
      evidenceRefs: [evidenceReferenceFromRecord(jsonEv, "/component/version")],
      derivedFrom: [],
      attribution: {
        sourceKind: "model-generated",
        actorKind: "model",
        role: "hal",
        adapterId: "hal-provider:openai-compatible:zai-coding",
        providerKind: "provider",
        modelIdentity: "glm-5.4",
        syntheticMock: false,
        runtimeVerified: false,
      },
      synthetic: true,
      limitations: ["Model-generated semantic interpretation; requires deterministic validation."],
      recordedAt: NOW,
    };

    const ok = supervisor.validateReasoningObservation({
      observation: modelObs,
      run,
      scopedEvidence: [jsonEv],
      expectedModelAttribution: expectedModel,
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(ok.valid).toBe(true);
    expect(ok.observation?.attribution.sourceKind).toBe("model-generated");
    if (ok.observation?.attribution.sourceKind === "model-generated") {
      expect(ok.observation.attribution.runtimeVerified).toBe(true);
    }

    // Model claiming deterministic measurement MUST be rejected.
    const spoofedDeterministic = supervisor.validateReasoningObservation({
      observation: {
        ...modelObs,
        attribution: {
          sourceKind: "deterministic",
          producerId: "spoofed-engine",
          algorithmId: "semver-m0-v1",
          algorithmVersion: "1.0.0",
          inputDigest: jsonEv.contentHash,
        },
      },
      run,
      scopedEvidence: [jsonEv],
      expectedModelAttribution: expectedModel,
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(spoofedDeterministic.valid).toBe(false);
    expect(spoofedDeterministic.code).toBe("attribution-source-spoofing");
    expect(spoofedDeterministic.audit.decision).toBe("deny");

    // Model claiming a different adapter/model identity MUST be rejected.
    const spoofedIdentity = supervisor.validateReasoningObservation({
      observation: {
        ...modelObs,
        attribution: {
          sourceKind: "model-generated",
          actorKind: "model",
          role: "sal",
          adapterId: "hal-provider:openai-compatible:zai-coding",
          providerKind: "provider",
          modelIdentity: "spoofed-model",
          syntheticMock: false,
          runtimeVerified: false,
        },
      },
      run,
      scopedEvidence: [jsonEv],
      expectedModelAttribution: expectedModel,
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(spoofedIdentity.valid).toBe(false);
    expect(spoofedIdentity.code).toBe("attribution-identity-mismatch");
    expect(spoofedIdentity.audit.decision).toBe("deny");

    // A model observation arriving pre-stamped as runtimeVerified MUST be rejected
    // when no trusted runtime identity was supplied to verify it against.
    const selfStamped = supervisor.validateReasoningObservation({
      observation: {
        ...modelObs,
        attribution: { ...modelObs.attribution, runtimeVerified: true } as ObservationRecord["attribution"],
      },
      run,
      scopedEvidence: [jsonEv],
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(selfStamped.valid).toBe(false);
    expect(selfStamped.code).toBe("self-asserted-runtime-verification");
    expect(selfStamped.audit.decision).toBe("deny");
  });

  test("enforces mission isolation, evidence content-hash integrity and locator resolution", () => {
    const baseObs: ObservationRecord = {
      kind: "observation",
      observationId: "obs_scope_check",
      missionId,
      runId,
      domainId: "cve-research-applicability",
      propositionKey: "component.version",
      statement: "Checking mission and evidence integrity boundaries.",
      basis: "observed",
      observedValue: "1.4.2",
      unit: null,
      evidenceRefs: [evidenceReferenceFromRecord(jsonEv, "/component/version")],
      derivedFrom: [],
      attribution: {
        sourceKind: "deterministic",
        producerId: "odyssey.discovery.cve",
        algorithmId: "semver-m0-v1",
        algorithmVersion: "1.0.0",
        inputDigest: jsonEv.contentHash,
      },
      synthetic: true,
      limitations: [],
      recordedAt: NOW,
    };

    // 1. Cross-mission observation rejected.
    const crossMissionObs = supervisor.validateReasoningObservation({
      observation: { ...baseObs, missionId: "mission-beta" },
      run,
      scopedEvidence: [jsonEv],
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(crossMissionObs.valid).toBe(false);
    expect(crossMissionObs.issues.map((i) => i.code)).toContain("mission-scope-mismatch");
    expect(crossMissionObs.audit.decision).toBe("deny");

    // 2. Cross-mission evidence reference rejected even if passed in scopedEvidence.
    const crossMissionRef = supervisor.validateReasoningObservation({
      observation: {
        ...baseObs,
        evidenceRefs: [evidenceReferenceFromRecord(foreignEv, "/secret")],
      },
      run,
      scopedEvidence: [jsonEv, foreignEv],
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(crossMissionRef.valid).toBe(false);
    expect(crossMissionRef.issues.map((i) => i.code)).toContain("cross-mission-evidence-reference");
    expect(crossMissionRef.audit.decision).toBe("deny");

    // 3. Tampered evidence contentHash rejected.
    const tamperedHash = supervisor.validateReasoningObservation({
      observation: {
        ...baseObs,
        evidenceRefs: [
          {
            ...evidenceReferenceFromRecord(jsonEv, "/component/version"),
            contentHash: sha256Digest("tampered-content"),
          },
        ],
      },
      run,
      scopedEvidence: [jsonEv],
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(tamperedHash.valid).toBe(false);
    expect(tamperedHash.issues.map((i) => i.code)).toContain("evidence-hash-mismatch");

    // 4. Non-existent JSON pointer rejected at CHANDRA boundary.
    const missingPointer = supervisor.validateReasoningObservation({
      observation: {
        ...baseObs,
        evidenceRefs: [evidenceReferenceFromRecord(jsonEv, "/component/doesNotExist")],
      },
      run,
      scopedEvidence: [jsonEv],
      locatorSyntax: "json-pointer",
      now: NOW,
    });
    expect(missingPointer.valid).toBe(false);
    expect(missingPointer.issues.map((i) => i.code)).toContain("invalid-citation-locator");

    // 5. Out-of-bounds line range rejected.
    const outOfBoundsLines = supervisor.validateReasoningObservation({
      observation: {
        ...baseObs,
        evidenceRefs: [evidenceReferenceFromRecord(textEv, "L1-L99")],
      },
      run,
      scopedEvidence: [textEv],
      locatorSyntax: "line-range",
      now: NOW,
    });
    expect(outOfBoundsLines.valid).toBe(false);
    expect(outOfBoundsLines.issues.map((i) => i.code)).toContain("invalid-citation-locator");
  });
});
