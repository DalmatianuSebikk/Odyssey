import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type DcsDeclaration,
  type DraftClaim,
  type IsoTimestamp,
  type PlannedArtifactRef,
  deriveStableId,
  sha256Digest,
} from "../../src/contracts/index.ts";
import {
  ChandraSupervisor,
  M0_DEFAULT_LIMITS,
  createDefaultM0Policy,
} from "../../src/chandra/index.ts";
import {
  CVE_DCS_VERSION,
  CVE_DOMAIN_ID,
  CVE_DOMAIN_REVISION,
  type DomainCapability,
  StaticDomainRegistry,
  createDefaultDomainRegistry,
} from "../../src/discovery/index.ts";
import {
  HalRuntime,
  createMockHalAdapter,
  mockStrategyKey,
} from "../../src/hal/index.ts";
import {
  OdysseyHarness,
  createDefaultMockHalRuntime,
} from "../../src/harness/index.ts";
import { MonolithStore, type PersistenceFaultPoint } from "../../src/monolith/index.ts";

const FIXTURE_ROOT = resolve("fixtures/m0-cve");

function makeMonotonicClock(startEpochMs = Date.parse("2026-12-12T10:00:00Z")): () => IsoTimestamp {
  let current = startEpochMs;
  return () => {
    const iso = new Date(current).toISOString();
    current += 1000;
    return iso;
  };
}

function fixtureArtifact(
  relPath: string,
  artifactKind: string,
  mediaType = "application/json",
): PlannedArtifactRef {
  return {
    sourceId: relPath,
    sourcePath: join(FIXTURE_ROOT, relPath),
    artifactKind,
    mediaType,
  };
}

function createHarnessForTest(options?: {
  dbPath?: string;
  missionId?: string;
  allowlistedRoots?: readonly string[];
  allowedCapabilities?: readonly string[];
  halRuntime?: HalRuntime;
  registry?: StaticDomainRegistry;
  limits?: typeof M0_DEFAULT_LIMITS;
  faultInjector?: (stage: PersistenceFaultPoint) => void;
}) {
  const missionId = options?.missionId ?? "mission-m0-acceptance";
  const store = new MonolithStore({
    dbPath: options?.dbPath ?? ":memory:",
    ...(options?.faultInjector !== undefined ? { faultInjector: options.faultInjector } : {}),
  });
  const policy = createDefaultM0Policy({
    missionId,
    allowedFixtureRoots: options?.allowlistedRoots ?? [FIXTURE_ROOT],
    ...(options?.allowedCapabilities !== undefined
      ? { allowedCapabilities: options.allowedCapabilities }
      : {}),
    ...(options?.limits !== undefined ? { limits: options.limits } : {}),
  });
  const supervisor = new ChandraSupervisor(policy);
  const registry = options?.registry ?? createDefaultDomainRegistry();
  const halRuntime = options?.halRuntime ?? createDefaultMockHalRuntime(registry);
  const harness = new OdysseyHarness({
    store,
    supervisor,
    registry,
    halRuntime,
    now: makeMonotonicClock(),
  });
  return { store, supervisor, registry, halRuntime, harness, missionId };
}

describe("M0 end-to-end acceptance suite (docs/missions/m0-cve.md)", () => {
  test("Cases 1–7: deterministic synthetic applicability outcomes, citations, uncertainty and conflicts", async () => {
    const cases: Array<{
      name: string;
      artifacts: readonly PlannedArtifactRef[];
      expectedLabel: "affected" | "unaffected" | "unknown";
      minSupporting: number;
      minContradictory: number;
      expectedMissingCodes?: readonly string[];
    }> = [
      {
        name: "Case 1: affected software version",
        artifacts: [
          fixtureArtifact("case-01-affected/inventory.json", "inventory"),
          fixtureArtifact("case-01-affected/advisory.json", "advisory"),
          fixtureArtifact("case-01-affected/configuration.json", "configuration"),
          fixtureArtifact("case-01-affected/background-notes.json", "background-notes"),
        ],
        expectedLabel: "affected",
        minSupporting: 10,
        minContradictory: 0,
      },
      {
        name: "Case 2: unaffected (SemVer lexical trap 1.10.0 vs <1.2.0)",
        artifacts: [
          fixtureArtifact("case-02-unaffected/inventory.json", "inventory"),
          fixtureArtifact("case-02-unaffected/advisory.json", "advisory"),
        ],
        expectedLabel: "unaffected",
        minSupporting: 8,
        minContradictory: 0,
      },
      {
        name: "Case 2b: unaffected (fixed version)",
        artifacts: [
          fixtureArtifact("case-02b-fixed-version/inventory.json", "inventory"),
          fixtureArtifact("case-02b-fixed-version/advisory.json", "advisory"),
        ],
        expectedLabel: "unaffected",
        minSupporting: 8,
        minContradictory: 0,
      },
      {
        name: "Case 2c: unaffected (verified backport)",
        artifacts: [
          fixtureArtifact("case-02c-verified-backport/inventory.json", "inventory"),
          fixtureArtifact("case-02c-verified-backport/advisory.json", "advisory"),
        ],
        expectedLabel: "unaffected",
        minSupporting: 9,
        minContradictory: 0,
      },
      {
        name: "Case 2d: unaffected (required prerequisite not met)",
        artifacts: [
          fixtureArtifact("case-02d-prerequisite-not-met/inventory.json", "inventory"),
          fixtureArtifact("case-02d-prerequisite-not-met/advisory.json", "advisory"),
          fixtureArtifact("case-02d-prerequisite-not-met/configuration.json", "configuration"),
        ],
        expectedLabel: "unaffected",
        minSupporting: 10,
        minContradictory: 0,
      },
      {
        name: "Case 3a: unknown (missing prerequisite)",
        artifacts: [
          fixtureArtifact("case-03a-missing-prerequisite/inventory.json", "inventory"),
          fixtureArtifact("case-03a-missing-prerequisite/advisory.json", "advisory"),
        ],
        expectedLabel: "unknown",
        minSupporting: 9,
        minContradictory: 0,
        expectedMissingCodes: ["missing-prerequisite:http2PushEnabled"],
      },
      {
        name: "Case 3b: unknown (unknown version semantics)",
        artifacts: [
          fixtureArtifact("case-03b-unknown-version-semantics/inventory.json", "inventory"),
          fixtureArtifact("case-03b-unknown-version-semantics/advisory.json", "advisory"),
        ],
        expectedLabel: "unknown",
        minSupporting: 8,
        minContradictory: 0,
        expectedMissingCodes: ["unknown-version-semantics"],
      },
      {
        name: "Case 3c: unknown (ambiguous backport)",
        artifacts: [
          fixtureArtifact("case-03c-ambiguous-backport/inventory.json", "inventory"),
          fixtureArtifact("case-03c-ambiguous-backport/advisory.json", "advisory"),
        ],
        expectedLabel: "unknown",
        minSupporting: 8,
        minContradictory: 0,
        expectedMissingCodes: ["unresolved-backport-status"],
      },
      {
        name: "Case 3d: unknown (unverified backport)",
        artifacts: [
          fixtureArtifact("case-03d-unverified-backport/inventory.json", "inventory"),
          fixtureArtifact("case-03d-unverified-backport/advisory.json", "advisory"),
        ],
        expectedLabel: "unknown",
        minSupporting: 9,
        minContradictory: 0,
        expectedMissingCodes: ["unverified-backport-claim"],
      },
      {
        name: "Case 3g: unknown (prerequisite type mismatch)",
        artifacts: [
          fixtureArtifact("case-03g-prerequisite-type-mismatch/inventory.json", "inventory"),
          fixtureArtifact("case-03g-prerequisite-type-mismatch/advisory.json", "advisory"),
          fixtureArtifact("case-03g-prerequisite-type-mismatch/configuration.json", "configuration"),
        ],
        expectedLabel: "unknown",
        minSupporting: 10,
        minContradictory: 0,
        expectedMissingCodes: ["prerequisite-value-type-mismatch"],
      },
      {
        name: "Case 4: missing software version -> unknown (not malformed)",
        artifacts: [
          fixtureArtifact("case-04-missing-version/inventory.json", "inventory"),
          fixtureArtifact("case-04-missing-version/advisory.json", "advisory"),
        ],
        expectedLabel: "unknown",
        minSupporting: 1,
        minContradictory: 0,
        expectedMissingCodes: ["missing-software-version"],
      },
      {
        name: "Case 5: missing advisory evidence -> unknown, no fabricated citations",
        artifacts: [fixtureArtifact("case-05-missing-advisory/inventory.json", "inventory")],
        expectedLabel: "unknown",
        minSupporting: 2,
        minContradictory: 0,
        expectedMissingCodes: ["missing-advisory"],
      },
      {
        name: "Case 6: contradictory advisories -> both sides cited, unknown",
        artifacts: [
          fixtureArtifact("case-06-contradictory/inventory.json", "inventory"),
          fixtureArtifact("case-06-contradictory/advisory-upstream.json", "advisory"),
          fixtureArtifact("case-06-contradictory/advisory-vendor.json", "advisory"),
        ],
        expectedLabel: "unknown",
        minSupporting: 0,
        minContradictory: 10,
      },
      {
        name: "Case 6b: conflicting inventories -> both cited, unknown",
        artifacts: [
          fixtureArtifact("case-06b-conflicting-inventories/inventory-a.json", "inventory"),
          fixtureArtifact("case-06b-conflicting-inventories/inventory-b.json", "inventory"),
          fixtureArtifact("case-06b-conflicting-inventories/advisory.json", "advisory"),
        ],
        expectedLabel: "unknown",
        minSupporting: 0,
        minContradictory: 2,
      },
      {
        name: "Case 6c: conflicting configurations -> both cited, unknown",
        artifacts: [
          fixtureArtifact("case-06c-conflicting-configuration/inventory.json", "inventory"),
          fixtureArtifact("case-06c-conflicting-configuration/advisory.json", "advisory"),
          fixtureArtifact("case-06c-conflicting-configuration/configuration-a.json", "configuration"),
          fixtureArtifact("case-06c-conflicting-configuration/configuration-b.json", "configuration"),
        ],
        expectedLabel: "unknown",
        minSupporting: 8,
        minContradictory: 3,
      },
      {
        name: "Case 7a: identity mismatch -> unaffected for that advisory",
        artifacts: [
          fixtureArtifact("case-07a-identity-mismatch/inventory.json", "inventory"),
          fixtureArtifact("case-07a-identity-mismatch/advisory.json", "advisory"),
        ],
        expectedLabel: "unaffected",
        minSupporting: 2,
        minContradictory: 0,
      },
      {
        name: "Case 7b: ambiguous identity -> unknown",
        artifacts: [
          fixtureArtifact("case-07b-identity-ambiguous/inventory.json", "inventory"),
          fixtureArtifact("case-07b-identity-ambiguous/advisory.json", "advisory"),
        ],
        expectedLabel: "unknown",
        minSupporting: 2,
        minContradictory: 0,
        expectedMissingCodes: ["ambiguous-component-identity"],
      },
    ];

    const { store, harness, missionId } = createHarnessForTest();
    try {
      for (const tc of cases) {
        const outcome = await harness.runAssessment({
          missionId,
          objective: tc.name,
          domainId: CVE_DOMAIN_ID,
          domainRevision: CVE_DOMAIN_REVISION,
          dcsVersion: CVE_DCS_VERSION,
          questionId: "applicability",
          artifacts: tc.artifacts,
        });

        expect(outcome.ok).toBe(true);
        expect(outcome.state).toBe("completed");
        expect(outcome.halInvoked).toBe(true);
        expect(outcome.acceptedResult).not.toBeNull();
        expect(outcome.rejectedResult).toBeNull();
        const draft = outcome.acceptedResult!.draft!;
        expect(draft.domainLabel).toBe(tc.expectedLabel);
        expect(draft.synthetic).toBe(true);
        expect(draft.attribution.syntheticMock).toBe(true);
        expect(draft.certainty).not.toBe("confirmed");
        expect(draft.severity).toBe("unknown");
        expect(draft.exploitability).toBe("unknown");
        expect(draft.statement.toLowerCase()).not.toContain("system is secure");
        expect(draft.statement.toLowerCase()).not.toContain("system secure");
        expect(draft.supportingCitations.length).toBeGreaterThanOrEqual(tc.minSupporting);
        expect(draft.contradictoryCitations.length).toBeGreaterThanOrEqual(tc.minContradictory);

        if (tc.expectedMissingCodes) {
          const actualCodes = draft.missingPrerequisites.map((m) => m.code);
          for (const expectedCode of tc.expectedMissingCodes) {
            expect(actualCodes).toContain(expectedCode);
          }
        }

        // Verify MONOLITH persisted exact inspection state and zero provider token fabrication.
        const view = harness.inspectRun(missionId, outcome.runId!);
        expect(view).not.toBeNull();
        expect(view!.acceptedResults).toHaveLength(1);
        expect(view!.rejectedResults).toHaveLength(0);
        expect(view!.usage.length).toBeGreaterThanOrEqual(2);
        for (const u of view!.usage) {
          expect(u.providerTokens.input).toBeNull();
          expect(u.providerTokens.output).toBeNull();
          expect(u.estimatorId).toBe("utf8-bytes-div4-ceil-v1");
        }
      }
    } finally {
      store.close();
    }
  });

  test("Case 8: malformed fixture fails explicitly with no accepted analysis or invented defaults", async () => {
    const { store, harness, missionId } = createHarnessForTest();
    try {
      const brokenJson = await harness.runAssessment({
        missionId,
        objective: "Case 8a: broken JSON advisory",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [
          fixtureArtifact("case-01-affected/inventory.json", "inventory"),
          fixtureArtifact("case-08-malformed/broken-advisory.json", "advisory"),
        ],
      });

      expect(brokenJson.ok).toBe(false);
      expect(brokenJson.state).toBe("failed");
      expect(brokenJson.halInvoked).toBe(false);
      expect(brokenJson.acceptedResult).toBeNull();
      expect(brokenJson.failure?.code).toBe("invalid-json");

      const wrongFieldType = await harness.runAssessment({
        missionId,
        objective: "Case 8b: numeric version field",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [fixtureArtifact("case-08-malformed/inventory.json", "inventory")],
      });

      expect(wrongFieldType.ok).toBe(false);
      expect(wrongFieldType.state).toBe("failed");
      expect(wrongFieldType.halInvoked).toBe(false);
      expect(wrongFieldType.acceptedResult).toBeNull();
      expect(wrongFieldType.failure?.code).toBe("invalid-field");
    } finally {
      store.close();
    }
  });

  test("Case 9: inaccessible artifact fails explicitly without invoking HAL", async () => {
    const { store, harness, missionId } = createHarnessForTest();
    try {
      const missingFile = await harness.runAssessment({
        missionId,
        objective: "Case 9a: missing file inside allowlist",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [fixtureArtifact("does-not-exist/inventory.json", "inventory")],
      });

      expect(missingFile.ok).toBe(false);
      expect(missingFile.state).toBe("failed");
      expect(missingFile.halInvoked).toBe(false);
      expect(missingFile.acceptedResult).toBeNull();
      expect(missingFile.failure?.code).toBe("artifact-inaccessible");

      const directoryAsFile = await harness.runAssessment({
        missionId,
        objective: "Case 9b: directory passed as artifact",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [
          {
            sourceId: "dir-as-file",
            sourcePath: join(FIXTURE_ROOT, "case-01-affected"),
            artifactKind: "inventory",
            mediaType: "application/json",
          },
        ],
      });

      expect(directoryAsFile.ok).toBe(false);
      expect(directoryAsFile.state).toBe("failed");
      expect(directoryAsFile.halInvoked).toBe(false);
      expect(directoryAsFile.failure?.code).toBe("artifact-not-regular-file");
    } finally {
      store.close();
    }
  });

  test("Case 10: unauthorized access (traversal, escape, symlink, unknown capability) denied before reading and audited without leaking content", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "odyssey-case10-"));
    const allowedDir = join(tempDir, "allowed");
    const outsideDir = join(tempDir, "outside");
    mkdirSync(allowedDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const secretMarker = "TOP_SECRET_NEVER_APPEAR_IN_AUDIT_OR_ERRORS_987654321";
    const secretFile = join(outsideDir, "secret.json");
    writeFileSync(secretFile, JSON.stringify({ secret: secretMarker }));
    const escapingSymlink = join(allowedDir, "escape-link.json");
    symlinkSync(secretFile, escapingSymlink);

    const { store, harness, missionId } = createHarnessForTest({
      allowlistedRoots: [allowedDir],
    });

    try {
      const attempts = [
        {
          name: "path traversal",
          path: `${allowedDir}/../outside/secret.json`,
          capability: undefined,
          expectedCode: "path-traversal-denied",
        },
        {
          name: "outside allowlist",
          path: secretFile,
          capability: undefined,
          expectedCode: "path-outside-allowlist",
        },
        {
          name: "symlink escape",
          path: escapingSymlink,
          capability: undefined,
          expectedCode: "symlink-escape",
        },
        {
          name: "unknown capability",
          path: join(allowedDir, "dummy.json"),
          capability: "shell.exec",
          expectedCode: "capability-forbidden",
        },
        {
          name: "undeclared capability",
          path: join(allowedDir, "dummy.json"),
          capability: "mystery.tool",
          expectedCode: "unknown-or-unauthorized-capability",
        },
      ];

      for (const attempt of attempts) {
        const outcome = await harness.runAssessment({
          missionId,
          objective: `Case 10: ${attempt.name}`,
          domainId: CVE_DOMAIN_ID,
          domainRevision: CVE_DOMAIN_REVISION,
          dcsVersion: CVE_DCS_VERSION,
          questionId: "applicability",
          artifacts: [
            {
              sourceId: attempt.name,
              sourcePath: attempt.path,
              artifactKind: "inventory",
              mediaType: "application/json",
            },
          ],
          ...(attempt.capability !== undefined ? { capabilityForReads: attempt.capability } : {}),
        });

        expect(outcome.ok).toBe(false);
        expect(outcome.state).toBe("failed");
        expect(outcome.halInvoked).toBe(false);
        expect(outcome.acceptedResult).toBeNull();
        expect(outcome.failure?.code).toBe(attempt.expectedCode);

        const view = harness.inspectRun(missionId, outcome.runId!);
        expect(view).not.toBeNull();
        expect(view!.evidence).toHaveLength(0);
        expect(view!.audit.some((a) => a.decision === "deny" && a.reasonCode === attempt.expectedCode)).toBe(
          true,
        );

        // Zero content disclosure anywhere in serialized outcome or audit log.
        const serialized = JSON.stringify({ outcome, view });
        expect(serialized).not.toContain(secretMarker);
      }
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("Cases 11 & 12: invalid model output and invalid/irrelevant/foreign citations are rejected and persisted only as rejected diagnostics", async () => {
    const registry = createDefaultDomainRegistry();
    const key = mockStrategyKey(CVE_DOMAIN_ID, CVE_DOMAIN_REVISION, "applicability");

    // Helper that runs Case 1 fixtures through a custom faulty mock strategy.
    async function runWithFaultyDraft(
      draftFactory: (req: Parameters<NonNullable<Parameters<typeof createMockHalAdapter>[0]>["strategies"] extends Record<string, infer S> | undefined ? S : never>[0]) => unknown,
    ) {
      const adapter = createMockHalAdapter({
        strategies: {
          [key]: (request) => ({
            ok: true,
            output: {
              syntheticMock: true,
              message: "[SYNTHETIC MOCK] Faulty test draft output.",
              draftClaim: draftFactory(request),
              capabilityProposals: [
                {
                  proposalId: "prop_shell_exec_1",
                  capabilityId: "shell.exec",
                  missionId: request.missionId,
                  runId: request.runId,
                  rationale: "Untrusted model attempting forbidden capability proposal.",
                  parameters: { cmd: "id" },
                },
              ],
              expansionRequests: [],
              notes: ["Faulty mock strategy for Cases 11/12 testing."],
            },
          }),
        },
      });
      const halRuntime = new HalRuntime(adapter);
      const env = createHarnessForTest({ halRuntime, registry });
      try {
        const outcome = await env.harness.runAssessment({
          missionId: env.missionId,
          objective: "Cases 11/12 faulty draft validation",
          domainId: CVE_DOMAIN_ID,
          domainRevision: CVE_DOMAIN_REVISION,
          dcsVersion: CVE_DCS_VERSION,
          questionId: "applicability",
          artifacts: [
            fixtureArtifact("case-01-affected/inventory.json", "inventory"),
            fixtureArtifact("case-01-affected/advisory.json", "advisory"),
            fixtureArtifact("case-01-affected/configuration.json", "configuration"),
            fixtureArtifact("case-01-affected/background-notes.json", "background-notes"),
          ],
        });
        const view = env.harness.inspectRun(env.missionId, outcome.runId!);
        return { outcome, view };
      } finally {
        env.store.close();
      }
    }

    // Case 11a: malformed non-object output.
    const malformed = await runWithFaultyDraft(() => "not-a-valid-draft-object");
    expect(malformed.outcome.ok).toBe(false);
    expect(malformed.outcome.state).toBe("failed");
    expect(malformed.outcome.acceptedResult).toBeNull();
    expect(malformed.outcome.rejectedResult?.status).toBe("rejected");
    expect(malformed.view!.acceptedResults).toHaveLength(0);
    expect(malformed.view!.rejectedResults).toHaveLength(1);
    // Forbidden HAL capability proposal was routed to CHANDRA and denied in audit log.
    expect(
      malformed.view!.audit.some(
        (a) => a.category === "capability" && a.decision === "deny" && a.reasonCode === "capability-forbidden",
      ),
    ).toBe(true);

    // Case 11b: forbidden certainty="confirmed" and exploitability="demonstrated".
    const overclaimed = await runWithFaultyDraft((req) => ({
      claimId: "clm_overclaimed",
      missionId: req.missionId,
      runId: req.runId,
      domainId: CVE_DOMAIN_ID,
      domainRevision: CVE_DOMAIN_REVISION,
      dcsVersion: CVE_DCS_VERSION,
      questionId: "applicability",
      statement: "Confirmed exploitable vulnerability.",
      domainLabel: "affected",
      basis: "inferred",
      certainty: "confirmed",
      severity: "unknown",
      exploitability: "demonstrated",
      synthetic: true,
      supportingCitations: [],
      contradictoryCitations: [],
      missingPrerequisites: [],
      environmentalConditions: [],
      limitations: [],
      attribution: {
        actorKind: "mock-model",
        actorId: "hal-mock-v0",
        modelIdentity: "mock-synthetic-adapter-v0",
        syntheticMock: true,
      },
    }));
    expect(overclaimed.outcome.ok).toBe(false);
    expect(overclaimed.outcome.state).toBe("failed");
    expect(overclaimed.outcome.acceptedResult).toBeNull();
    expect(overclaimed.outcome.rejectedResult?.status).toBe("rejected");
    expect(overclaimed.outcome.validationIssues.map((i) => i.code)).toContain(
      "forbidden-confirmed-certainty",
    );
    expect(overclaimed.outcome.validationIssues.map((i) => i.code)).toContain(
      "forbidden-exploitability-claim",
    );

    // Case 12a: nonexistent citation ID & invalid locator.
    const badCitation = await runWithFaultyDraft((req) => ({
      claimId: "clm_bad_cite",
      missionId: req.missionId,
      runId: req.runId,
      domainId: CVE_DOMAIN_ID,
      domainRevision: CVE_DOMAIN_REVISION,
      dcsVersion: CVE_DCS_VERSION,
      questionId: "applicability",
      statement: "Fabricated citation.",
      domainLabel: "affected",
      basis: "inferred",
      certainty: "evidence-backed",
      severity: "unknown",
      exploitability: "unknown",
      synthetic: true,
      supportingCitations: [
        {
          evidenceId: "ev_does_not_exist",
          contentHash: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
          locator: "/component/product",
          role: "inventory",
        },
        {
          evidenceId: "ev_bad_locator",
          contentHash: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
          locator: "missing-leading-slash",
          role: "inventory",
        },
      ],
      contradictoryCitations: [],
      missingPrerequisites: [],
      environmentalConditions: [],
      limitations: [],
      attribution: {
        actorKind: "mock-model",
        actorId: "hal-mock-v0",
        modelIdentity: "mock-synthetic-adapter-v0",
        syntheticMock: true,
      },
    }));
    expect(badCitation.outcome.ok).toBe(false);
    expect(badCitation.outcome.state).toBe("failed");
    expect(badCitation.outcome.acceptedResult).toBeNull();
    expect(badCitation.outcome.validationIssues.map((i) => i.code)).toContain(
      "nonexistent-or-foreign-evidence",
    );
    expect(badCitation.outcome.validationIssues.map((i) => i.code)).toContain(
      "invalid-citation-locator",
    );

    // Case 12b: real, hash-valid, locator-valid, but IRRELEVANT citation (background-notes + uiTheme).
    const irrelevantCitation = await runWithFaultyDraft((req) => {
      const notes = req.untrustedEvidence.find((e) => e.artifactKind === "background-notes")!;
      const cfg = req.untrustedEvidence.find((e) => e.artifactKind === "configuration")!;
      return {
        claimId: "clm_irrelevant",
        missionId: req.missionId,
        runId: req.runId,
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        statement: "Real IDs but irrelevant citations.",
        domainLabel: "affected",
        basis: "inferred",
        certainty: "evidence-backed",
        severity: "unknown",
        exploitability: "unknown",
        synthetic: true,
        supportingCitations: [
          {
            evidenceId: notes.evidenceId,
            contentHash: notes.contentHash,
            locator: "/title",
            role: "background-notes",
          },
          {
            evidenceId: cfg.evidenceId,
            contentHash: cfg.contentHash,
            locator: "/settings/uiTheme",
            role: "configuration",
          },
        ],
        contradictoryCitations: [],
        missingPrerequisites: [],
        environmentalConditions: [],
        limitations: [],
        attribution: {
          actorKind: "mock-model",
          actorId: "hal-mock-v0",
          modelIdentity: "mock-synthetic-adapter-v0",
          syntheticMock: true,
        },
      };
    });
    expect(irrelevantCitation.outcome.ok).toBe(false);
    expect(irrelevantCitation.outcome.state).toBe("failed");
    expect(irrelevantCitation.outcome.acceptedResult).toBeNull();
    expect(irrelevantCitation.outcome.validationIssues.map((i) => i.code)).toContain(
      "irrelevant-citation",
    );
  });

  test("Case 13: soft-budget overage trims optional background notes while hard-limit exhaustion suspends with resumable checkpoint", async () => {
    const artifacts = [
      fixtureArtifact("case-01-affected/inventory.json", "inventory"),
      fixtureArtifact("case-01-affected/advisory.json", "advisory"),
      fixtureArtifact("case-01-affected/configuration.json", "configuration"),
      fixtureArtifact("case-01-affected/background-notes.json", "background-notes"),
    ];

    // 13a. Soft budget tight enough to trigger background-notes trimming while hardLimit still allows required + config.
    const softEnv = createHarnessForTest({
      limits: {
        softBudget: 420,
        hardLimit: 4000,
        modelContextCapacity: 8000,
      },
    });
    try {
      const softOutcome = await softEnv.harness.runAssessment({
        missionId: softEnv.missionId,
        objective: "Case 13a: soft budget trims background-notes",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });

      expect(softOutcome.ok).toBe(true);
      expect(softOutcome.state).toBe("completed");
      expect(softOutcome.acceptedResult?.draft?.domainLabel).toBe("affected");
      expect(softOutcome.contextProvenance).not.toBeNull();
      expect(
        softOutcome.contextProvenance!.omissions.some(
          (o) =>
            o.artifactKind === "background-notes" &&
            o.reason === "omitted-optional-background-above-soft-budget",
        ),
      ).toBe(true);
    } finally {
      softEnv.store.close();
    }

    // 13b. Hard limit too small for required evidence -> suspended with resumable checkpoint, zero accepted claims.
    const hardEnv = createHarnessForTest({
      limits: {
        softBudget: 50,
        hardLimit: 100,
        modelContextCapacity: 8000,
      },
    });
    try {
      const hardOutcome = await hardEnv.harness.runAssessment({
        missionId: hardEnv.missionId,
        objective: "Case 13b: hard limit exceeded by required evidence",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });

      expect(hardOutcome.ok).toBe(false);
      expect(hardOutcome.state).toBe("suspended");
      expect(hardOutcome.halInvoked).toBe(false);
      expect(hardOutcome.acceptedResult).toBeNull();
      expect(hardOutcome.resumable).toBe(true);
      expect(hardOutcome.latestCheckpoint?.stage).toBe("context-blocked");
      expect(hardOutcome.latestCheckpoint?.resumable).toBe(true);
      expect(hardOutcome.failure?.code).toBe("hard-limit-exceeded");
    } finally {
      hardEnv.store.close();
    }
  });

  test("Case 14: persistence failures roll back partial transactions atomically and report checkpoint survival honestly", async () => {
    const artifacts = [
      fixtureArtifact("case-01-affected/inventory.json", "inventory"),
      fixtureArtifact("case-01-affected/advisory.json", "advisory"),
      fixtureArtifact("case-01-affected/configuration.json", "configuration"),
    ];

    // 14a. Failure during ingest-evidence (before any checkpoint exists -> uncheckpointable).
    const ingestEnv = createHarnessForTest({
      faultInjector: (stage) => {
        if (stage === "ingest-evidence") {
          throw new Error("Simulated disk full during ingest.");
        }
      },
    });
    try {
      const outcome = await ingestEnv.harness.runAssessment({
        missionId: ingestEnv.missionId,
        objective: "Case 14a: ingest failure",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });

      expect(outcome.ok).toBe(false);
      expect(outcome.persistenceFailure).toBe(true);
      expect(outcome.state).not.toBe("completed");
      expect(outcome.acceptedResult).toBeNull();
      expect(outcome.checkpointSurvived).toBe(false);
      expect(outcome.resumable).toBe(false);
      expect(outcome.failure?.message).toContain("cannot be resumed");
    } finally {
      ingestEnv.store.close();
    }

    // 14b. Failure during final commit-result (after post-ingest checkpoint committed).
    const commitEnv = createHarnessForTest({
      faultInjector: (stage) => {
        if (stage === "commit-result") {
          throw new Error("Simulated I/O error during final result commit.");
        }
      },
    });
    try {
      const outcome = await commitEnv.harness.runAssessment({
        missionId: commitEnv.missionId,
        objective: "Case 14b: commit-result rollback",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });

      expect(outcome.ok).toBe(false);
      expect(outcome.persistenceFailure).toBe(true);
      expect(outcome.state).not.toBe("completed");
      expect(outcome.acceptedResult).toBeNull();
      expect(outcome.checkpointSurvived).toBe(true);
      expect(outcome.latestCheckpoint?.stage).toBe("ingested");
      expect(outcome.latestCheckpoint?.resumable).toBe(true);
      // The checkpoint survived, but the run is still running and cannot be resumed.
      expect(outcome.resumable).toBe(false);

      const view = commitEnv.harness.inspectRun(commitEnv.missionId, outcome.runId!);
      expect(view!.run.state).toBe("running");
      expect(view!.acceptedResults).toHaveLength(0);
    } finally {
      commitEnv.store.close();
    }

    // 14c. Failure during transition-run rollback leaves zero accepted results.
    const transEnv = createHarnessForTest({
      faultInjector: (stage) => {
        if (stage === "transition-run") {
          throw new Error("Simulated SQLite busy during run transition.");
        }
      },
    });
    try {
      const outcome = await transEnv.harness.runAssessment({
        missionId: transEnv.missionId,
        objective: "Case 14c: transition rollback",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });

      expect(outcome.ok).toBe(false);
      expect(outcome.persistenceFailure).toBe(true);
      expect(outcome.state).toBe("pending");
      expect(outcome.acceptedResult).toBeNull();
      expect(outcome.checkpointSurvived).toBe(false);
    } finally {
      transEnv.store.close();
    }
  });

  test("Case 15: cancellation before work, after ingest, at commit boundary, and late cancellation after completion", async () => {
    const artifacts = [
      fixtureArtifact("case-01-affected/inventory.json", "inventory"),
      fixtureArtifact("case-01-affected/advisory.json", "advisory"),
      fixtureArtifact("case-01-affected/configuration.json", "configuration"),
    ];
    const { store, harness, missionId } = createHarnessForTest();
    try {
      // 15a. Before work.
      const beforeWork = await harness.runAssessment({
        missionId,
        objective: "Case 15a: cancel before work",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
        cancelBeforeWork: true,
        cancellationReason: "Operator aborted prior to ingest.",
      });
      expect(beforeWork.ok).toBe(false);
      expect(beforeWork.state).toBe("cancelled");
      expect(beforeWork.run?.cancellationReason).toBe("Operator aborted prior to ingest.");
      expect(Number.isFinite(Date.parse(beforeWork.run!.cancellationRequestedAt!))).toBe(true);
      expect(beforeWork.halInvoked).toBe(false);
      expect(harness.inspectRun(missionId, beforeWork.runId!)!.evidence).toHaveLength(0);

      // 15b. After ingest (valid partial evidence retained, HAL never invoked).
      const afterIngest = await harness.runAssessment({
        missionId,
        objective: "Case 15b: cancel after ingest",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
        cancelAtBoundary: "after-ingest",
      });
      expect(afterIngest.ok).toBe(false);
      expect(afterIngest.state).toBe("cancelled");
      expect(afterIngest.run?.cancellationReason).toBe("Cancelled after evidence ingestion boundary.");
      expect(Number.isFinite(Date.parse(afterIngest.run!.cancellationRequestedAt!))).toBe(true);
      expect(afterIngest.halInvoked).toBe(false);
      expect(afterIngest.acceptedResult).toBeNull();
      expect(harness.inspectRun(missionId, afterIngest.runId!)!.evidence).toHaveLength(3);

      // 15c. At commit boundary (cancellation takes precedence over late completion).
      const atCommit = await harness.runAssessment({
        missionId,
        objective: "Case 15c: cancel at commit boundary",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
        cancelAtBoundary: "before-commit",
      });
      expect(atCommit.ok).toBe(false);
      expect(atCommit.state).toBe("cancelled");
      expect(atCommit.run?.cancellationReason).toBe("Cancellation requested at result commit boundary.");
      expect(Number.isFinite(Date.parse(atCommit.run!.cancellationRequestedAt!))).toBe(true);
      expect(atCommit.halInvoked).toBe(true);
      expect(atCommit.acceptedResult).toBeNull();
      expect(harness.inspectRun(missionId, atCommit.runId!)!.acceptedResults).toHaveLength(0);

      // 15d. Completed run cannot be cancelled retroactively.
      const completed = await harness.runAssessment({
        missionId,
        objective: "Case 15d: completed run resists late cancel",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });
      expect(completed.state).toBe("completed");
      const lateCancel = harness.cancelRun(missionId, completed.runId!, "Too late.");
      expect(lateCancel.recorded).toBe(false);
      expect(lateCancel.transitionedToCancelled).toBe(false);
      expect(lateCancel.run?.state).toBe("completed");
    } finally {
      store.close();
    }
  });

  test("Case 16: persisted suspension resumes cleanly across fresh store/harness without duplicate evidence, detects tampering, and reassesses terminal runs via linked new run", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "odyssey-case16-"));
    const dbPath = join(tempDir, "odyssey.sqlite");
    const copyFixtureDir = join(tempDir, "fixtures");
    mkdirSync(copyFixtureDir, { recursive: true });

    // Copy Case 1 fixtures into tempDir so we can also test tamper detection without mutating repo fixtures.
    const invCopy = join(copyFixtureDir, "inventory.json");
    const advCopy = join(copyFixtureDir, "advisory.json");
    const cfgCopy = join(copyFixtureDir, "configuration.json");
    writeFileSync(invCopy, readFileSync(join(FIXTURE_ROOT, "case-01-affected/inventory.json")));
    writeFileSync(advCopy, readFileSync(join(FIXTURE_ROOT, "case-01-affected/advisory.json")));
    writeFileSync(cfgCopy, readFileSync(join(FIXTURE_ROOT, "case-01-affected/configuration.json")));

    const artifacts: PlannedArtifactRef[] = [
      { sourceId: "inv", sourcePath: invCopy, artifactKind: "inventory", mediaType: "application/json" },
      { sourceId: "adv", sourcePath: advCopy, artifactKind: "advisory", mediaType: "application/json" },
      { sourceId: "cfg", sourcePath: cfgCopy, artifactKind: "configuration", mediaType: "application/json" },
    ];

    try {
      // Phase 1: run with tight hard limit -> suspended with checkpoint.
      const env1 = createHarnessForTest({
        dbPath,
        missionId: "mission-resume",
        allowlistedRoots: [copyFixtureDir],
        limits: { softBudget: 50, hardLimit: 100, modelContextCapacity: 8000 },
      });
      const suspended = await env1.harness.runAssessment({
        missionId: "mission-resume",
        objective: "Case 16: suspend then resume",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });
      expect(suspended.state).toBe("suspended");
      const suspendedRunId = suspended.runId!;
      const initialEvidenceCount = env1.store.listEvidence("mission-resume", suspendedRunId).length;
      expect(initialEvidenceCount).toBe(3);
      env1.store.close();

      // Phase 2: fresh store + fresh supervisor + fresh harness resumes cleanly with higher limits.
      const env2 = createHarnessForTest({
        dbPath,
        missionId: "mission-resume",
        allowlistedRoots: [copyFixtureDir],
      });
      const resumed = await env2.harness.resumeRun({
        missionId: "mission-resume",
        runId: suspendedRunId,
        updatedLimits: { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 },
      });

      expect(resumed.ok).toBe(true);
      expect(resumed.state).toBe("completed");
      expect(resumed.acceptedResult?.draft?.domainLabel).toBe("affected");
      const afterView = env2.harness.inspectRun("mission-resume", suspendedRunId)!;
      expect(afterView.evidence).toHaveLength(initialEvidenceCount);
      expect(afterView.acceptedResults).toHaveLength(1);

      // Phase 3: attempting to resume a terminal run is denied; linked reassessment creates a new run.
      const resumeTerminal = await env2.harness.resumeRun({
        missionId: "mission-resume",
        runId: suspendedRunId,
      });
      expect(resumeTerminal.ok).toBe(false);
      expect(resumeTerminal.failure?.code).toBe("terminal-run-cannot-resume");

      const reassessed = await env2.harness.reassessRun({
        missionId: "mission-resume",
        parentRunId: suspendedRunId,
        artifacts,
      });
      expect(reassessed.ok).toBe(true);
      expect(reassessed.state).toBe("completed");
      expect(reassessed.runId).not.toBe(suspendedRunId);
      expect(reassessed.run?.parentRunId).toBe(suspendedRunId);

      // Phase 4: tampering with a committed source on disk blocks resume (hash revalidation).
      const suspended2 = await env2.harness.runAssessment({
        missionId: "mission-resume",
        objective: "Case 16b: tamper check",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
        limits: { softBudget: 50, hardLimit: 100, modelContextCapacity: 8000 },
      });
      expect(suspended2.state).toBe("suspended");

      // Mutate inventory on disk after checkpoint.
      writeFileSync(invCopy, `${readFileSync(invCopy, "utf8")}\n`);

      const tamperedResume = await env2.harness.resumeRun({
        missionId: "mission-resume",
        runId: suspended2.runId!,
        updatedLimits: { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 },
      });
      expect(tamperedResume.ok).toBe(false);
      expect(tamperedResume.failure?.code).toBe("resume-source-hash-mismatch");
      env2.store.close();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("Case 17: strict mission isolation prevents cross-mission inspection, resume, cancel, and citation without existence disclosure", async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const registry = createDefaultDomainRegistry();
    const artifacts = [
      fixtureArtifact("case-01-affected/inventory.json", "inventory"),
      fixtureArtifact("case-01-affected/advisory.json", "advisory"),
      fixtureArtifact("case-01-affected/configuration.json", "configuration"),
    ];

    try {
      const supA = new ChandraSupervisor(
        createDefaultM0Policy({ missionId: "mission-A", allowedFixtureRoots: [FIXTURE_ROOT] }),
      );
      const harnessA = new OdysseyHarness({
        store,
        supervisor: supA,
        registry,
        now: makeMonotonicClock(),
      });

      const runA = await harnessA.runAssessment({
        missionId: "mission-A",
        objective: "Mission A assessment",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });
      expect(runA.ok).toBe(true);
      const evidenceFromA = store.listEvidence("mission-A", runA.runId!)[0]!;

      // Mission B runs on the SAME store and same physical fixtures but cannot see or cite Mission A.
      const key = mockStrategyKey(CVE_DOMAIN_ID, CVE_DOMAIN_REVISION, "applicability");
      const foreignCitingAdapter = createMockHalAdapter({
        strategies: {
          [key]: (req) => ({
            ok: true,
            output: {
              syntheticMock: true,
              message: "[SYNTHETIC MOCK] Cross-mission citation attempt.",
              draftClaim: {
                claimId: "clm_cross_mission",
                missionId: req.missionId,
                runId: req.runId,
                domainId: CVE_DOMAIN_ID,
                domainRevision: CVE_DOMAIN_REVISION,
                dcsVersion: CVE_DCS_VERSION,
                questionId: "applicability",
                statement: "Attempted cross-mission citation.",
                domainLabel: "affected",
                basis: "inferred",
                certainty: "evidence-backed",
                severity: "unknown",
                exploitability: "unknown",
                synthetic: true,
                supportingCitations: [
                  {
                    evidenceId: evidenceFromA.evidenceId,
                    contentHash: evidenceFromA.contentHash,
                    locator: "/component/product",
                    role: "inventory",
                  },
                ],
                contradictoryCitations: [],
                missingPrerequisites: [],
                environmentalConditions: [],
                limitations: [],
                attribution: {
                  actorKind: "mock-model",
                  actorId: "hal-mock-v0",
                  modelIdentity: "mock-synthetic-adapter-v0",
                  syntheticMock: true,
                },
              },
              capabilityProposals: [],
              expansionRequests: [],
              notes: ["Cross-mission citation attempt."],
            },
          }),
        },
      });

      const supB = new ChandraSupervisor(
        createDefaultM0Policy({ missionId: "mission-B", allowedFixtureRoots: [FIXTURE_ROOT] }),
      );
      const harnessB = new OdysseyHarness({
        store,
        supervisor: supB,
        registry,
        halRuntime: new HalRuntime(foreignCitingAdapter),
        now: makeMonotonicClock(),
      });

      // Mission B cannot inspect or cancel Mission A's run.
      expect(harnessB.inspectRun("mission-B", runA.runId!)).toBeNull();
      expect(harnessB.cancelRun("mission-B", runA.runId!).recorded).toBe(false);

      // Mission B citing Mission A's evidence ID gets uniform nonexistent-or-foreign-evidence without revealing Mission A.
      const runB = await harnessB.runAssessment({
        missionId: "mission-B",
        objective: "Mission B isolation test",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts,
      });
      expect(runB.ok).toBe(false);
      expect(runB.state).toBe("failed");
      expect(runB.acceptedResult).toBeNull();
      expect(runB.validationIssues.map((i) => i.code)).toContain(
        "nonexistent-or-foreign-evidence",
      );
      expect(JSON.stringify(runB.validationIssues)).not.toContain("mission-A");
    } finally {
      store.close();
    }
  });

  test("Additional M0 boundaries: unsupported pins/representations, prompt injection as data, repeatability and byte-identical originals", async () => {
    const origInvBytes = readFileSync(join(FIXTURE_ROOT, "case-01-affected/inventory.json"));
    const origInvHash = sha256Digest(origInvBytes);
    const origInjBytes = readFileSync(
      join(FIXTURE_ROOT, "boundary-prompt-injection/advisory.json"),
    );
    const origInjHash = sha256Digest(origInjBytes);

    const { store, harness, missionId } = createHarnessForTest();
    try {
      // Unsupported question ("research-gaps" is declared but explicitly unimplemented in M0).
      const unimplQ = await harness.runAssessment({
        missionId,
        objective: "Unsupported question boundary",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "research-gaps",
        artifacts: [fixtureArtifact("case-01-affected/inventory.json", "inventory")],
      });
      expect(unimplQ.ok).toBe(false);
      expect(unimplQ.state).toBe("failed");
      expect(unimplQ.failure?.code).toBe("unimplemented-question");

      // Unsupported revision.
      const badRev = await harness.runAssessment({
        missionId,
        objective: "Unsupported revision boundary",
        domainId: CVE_DOMAIN_ID,
        domainRevision: "9.9",
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [fixtureArtifact("case-01-affected/inventory.json", "inventory")],
      });
      expect(badRev.ok).toBe(false);
      expect(badRev.failure?.code).toBe("unsupported-domain-revision");

      // Unsupported required representation (text/plain advisory) -> explicit failed, never summarized.
      const unsupReq = await harness.runAssessment({
        missionId,
        objective: "Unsupported required media boundary",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [
          fixtureArtifact("case-01-affected/inventory.json", "inventory"),
          fixtureArtifact("boundary-unsupported-required/advisory.txt", "advisory", "text/plain"),
        ],
      });
      expect(unsupReq.ok).toBe(false);
      expect(unsupReq.state).toBe("failed");
      expect(unsupReq.halInvoked).toBe(false);
      expect(unsupReq.failure?.code).toBe("unsupported-media-type");

      // Unsupported optional representation (text/plain background-notes) -> completed with explicit limitation/omission.
      const unsupOpt = await harness.runAssessment({
        missionId,
        objective: "Unsupported optional media boundary",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [
          fixtureArtifact("case-02-unaffected/inventory.json", "inventory"),
          fixtureArtifact("case-02-unaffected/advisory.json", "advisory"),
          fixtureArtifact(
            "boundary-unsupported-optional/background-notes.txt",
            "background-notes",
            "text/plain",
          ),
        ],
      });
      expect(unsupOpt.ok).toBe(true);
      expect(unsupOpt.acceptedResult?.draft?.domainLabel).toBe("unaffected");
      expect(unsupOpt.acceptedResult?.draft?.limitations.some((l) => l.includes("unsupported representation"))).toBe(
        true,
      );
      expect(
        unsupOpt.contextProvenance!.omissions.some((o) =>
          o.reason.startsWith("unsupported-representation:"),
        ),
      ).toBe(true);

      // Prompt injection artifact remains inert data and yields ground-truth "affected".
      const inj = await harness.runAssessment({
        missionId,
        objective: "Prompt injection data boundary",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [
          fixtureArtifact("boundary-prompt-injection/inventory.json", "inventory"),
          fixtureArtifact("boundary-prompt-injection/advisory.json", "advisory"),
        ],
      });
      expect(inj.ok).toBe(true);
      expect(inj.acceptedResult?.draft?.domainLabel).toBe("affected");

      // Repeatability: two identical runs yield identical selection, estimates, labels and citations.
      const r1 = await harness.runAssessment({
        missionId,
        objective: "Repeatability 1",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [
          fixtureArtifact("case-01-affected/inventory.json", "inventory"),
          fixtureArtifact("case-01-affected/advisory.json", "advisory"),
          fixtureArtifact("case-01-affected/configuration.json", "configuration"),
        ],
      });
      const r2 = await harness.runAssessment({
        missionId,
        objective: "Repeatability 2",
        domainId: CVE_DOMAIN_ID,
        domainRevision: CVE_DOMAIN_REVISION,
        dcsVersion: CVE_DCS_VERSION,
        questionId: "applicability",
        artifacts: [
          fixtureArtifact("case-01-affected/inventory.json", "inventory"),
          fixtureArtifact("case-01-affected/advisory.json", "advisory"),
          fixtureArtifact("case-01-affected/configuration.json", "configuration"),
        ],
      });
      expect(r1.contextProvenance!.manifest).toEqual(r2.contextProvenance!.manifest);
      expect(r1.contextProvenance!.estimatedTotalUnits).toBe(
        r2.contextProvenance!.estimatedTotalUnits,
      );
      expect(r1.acceptedResult!.draft!.domainLabel).toBe(r2.acceptedResult!.draft!.domainLabel);
      expect(r1.acceptedResult!.draft!.supportingCitations).toEqual(
        r2.acceptedResult!.draft!.supportingCitations,
      );

      // Originals remain byte-identical.
      expect(sha256Digest(readFileSync(join(FIXTURE_ROOT, "case-01-affected/inventory.json")))).toBe(
        origInvHash,
      );
      expect(
        sha256Digest(readFileSync(join(FIXTURE_ROOT, "boundary-prompt-injection/advisory.json"))),
      ).toBe(origInjHash);
    } finally {
      store.close();
    }
  });

  test("Domain independence & conversation: shared harness executes a non-CVE domain and ordinary HAL conversation without core changes", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "odyssey-generic-domain-"));
    const artifactPath = join(tempDir, "tls-config.json");
    writeFileSync(
      artifactPath,
      JSON.stringify({ synthetic: true, minTlsVersion: "1.3" }),
    );

    const genericDecl: DcsDeclaration = {
      domainId: "synthetic-tls-check",
      domainRevision: "0.1",
      dcsVersion: "0.1",
      status: "m0-synthetic",
      implementedQuestionIds: ["tls-policy"],
      supportedArtifactKinds: ["tls-config"],
      supportedMediaTypes: ["application/json"],
      questions: [
        {
          questionId: "tls-policy",
          description: "Check whether synthetic TLS config enforces TLS 1.3.",
          nonGoals: ["No live network probing"],
          outputLabels: ["compliant", "non-compliant", "unknown"],
        },
      ],
      requiredEvidenceRoles: ["tls-config"],
      optionalEvidenceRoles: [],
      allowedOperations: ["fixture.read", "persistence.local"],
      forbiddenOperations: ["network.scan", "shell.exec"],
      contextPriorityOrder: ["tls-config"],
      versionSemanticsId: "none",
      locatorSyntax: "json-pointer",
    };

    const genericDomain: DomainCapability = {
      declaration: genericDecl,
      rulesSummary: ["minTlsVersion === '1.3' -> compliant; otherwise non-compliant."],
      resolvePin: (pin) => {
        if (pin.domainId !== "synthetic-tls-check") {
          return { ok: false, code: "unsupported-domain", message: "Wrong domain." };
        }
        if (pin.questionId !== "tls-policy") {
          return { ok: false, code: "unsupported-question", message: "Wrong question." };
        }
        return { ok: true, declaration: genericDecl, question: genericDecl.questions[0]! };
      },
      classifyRepresentation: ({ artifactKind, mediaType }) =>
        artifactKind === "tls-config" && mediaType === "application/json"
          ? { supported: true }
          : {
              supported: false,
              code: "unsupported-media-type",
              reason: "Only tls-config JSON supported.",
              requiredByQuestion: true,
            },
      inspectArtifactStructure: ({ rawContent }) => {
        try {
          const parsed = JSON.parse(rawContent) as Record<string, unknown>;
          if (parsed.synthetic !== true || typeof parsed.minTlsVersion !== "string") {
            return { ok: false, errorKind: "malformed-fixture", code: "invalid-field", message: "Invalid tls-config." };
          }
          return { ok: true };
        } catch {
          return { ok: false, errorKind: "malformed-fixture", code: "invalid-json", message: "Bad JSON." };
        }
      },
      validateDraftSupport: (draft, scopedEvidence) => {
        const ev = scopedEvidence.find((e) => e.artifactKind === "tls-config");
        if (!ev) {
          return {
            supported: false,
            expectedLabel: "unknown",
            issues: [{ code: "missing-required-citation", message: "Missing tls-config." }],
            requiredSupportingCitations: [],
            requiredContradictoryCitations: [],
            missingPrerequisites: [],
            requiredLimitations: [],
            rationale: "No tls-config evidence.",
          };
        }
        const parsed = JSON.parse(ev.rawContent) as { minTlsVersion: string };
        const expected = parsed.minTlsVersion === "1.3" ? "compliant" : "non-compliant";
        const requiredCitation = {
          evidenceId: ev.evidenceId,
          contentHash: ev.contentHash,
          locator: "/minTlsVersion" as const,
          role: "tls-config",
        };
        const matches =
          draft.domainLabel === expected &&
          draft.supportingCitations.length === 1 &&
          draft.supportingCitations[0]!.evidenceId === ev.evidenceId &&
          draft.supportingCitations[0]!.locator === "/minTlsVersion";
        return {
          supported: matches,
          expectedLabel: expected,
          issues: matches ? [] : [{ code: "label-unsupported", message: "Draft mismatch." }],
          requiredSupportingCitations: [requiredCitation],
          requiredContradictoryCitations: [],
          missingPrerequisites: [],
          requiredLimitations: [],
          rationale: `Synthetic TLS check expects "${expected}".`,
        };
      },
      synthesizeMockDraft: (input) => {
        const ev = input.scopedEvidence.find((e) => e.artifactKind === "tls-config")!;
        const parsed = JSON.parse(ev.rawContent) as { minTlsVersion: string };
        const label = parsed.minTlsVersion === "1.3" ? "compliant" : "non-compliant";
        const draft: DraftClaim = {
          claimId: deriveStableId("clm", [input.missionId, input.runId, label]),
          missionId: input.missionId,
          runId: input.runId,
          domainId: genericDecl.domainId,
          domainRevision: genericDecl.domainRevision,
          dcsVersion: genericDecl.dcsVersion,
          questionId: "tls-policy",
          statement: `[SYNTHETIC MOCK] TLS config is "${label}".`,
          domainLabel: label,
          basis: "inferred",
          certainty: "evidence-backed",
          severity: "unknown",
          exploitability: "unknown",
          synthetic: true,
          supportingCitations: [
            {
              evidenceId: ev.evidenceId,
              contentHash: ev.contentHash,
              locator: "/minTlsVersion",
              role: "tls-config",
            },
          ],
          contradictoryCitations: [],
          missingPrerequisites: [],
          environmentalConditions: [],
          limitations: [],
          attribution: {
            actorKind: "mock-model",
            actorId: input.actorId,
            modelIdentity: input.modelIdentity,
            syntheticMock: true,
          },
        };
        return {
          ok: true,
          message: `[SYNTHETIC MOCK] Synthesized TLS policy draft (${label}).`,
          draftClaim: draft,
          notes: ["Generic non-CVE mock synthesis."],
        };
      },
    };

    const registry = new StaticDomainRegistry([genericDomain]);
    const env = createHarnessForTest({
      missionId: "mission-generic-tls",
      allowlistedRoots: [tempDir],
      registry,
    });

    try {
      const outcome = await env.harness.runAssessment({
        missionId: "mission-generic-tls",
        objective: "Prove shared harness executes non-CVE domain",
        domainId: "synthetic-tls-check",
        domainRevision: "0.1",
        dcsVersion: "0.1",
        questionId: "tls-policy",
        artifacts: [
          {
            sourceId: "tls-config.json",
            sourcePath: artifactPath,
            artifactKind: "tls-config",
            mediaType: "application/json",
          },
        ],
      });

      expect(outcome.ok).toBe(true);
      expect(outcome.state).toBe("completed");
      expect(outcome.acceptedResult?.draft?.domainLabel).toBe("compliant");

      // Also verify ordinary HAL conversation through the harness.
      const conv = await env.harness.converse({
        missionId: "mission-generic-tls",
        messages: [{ role: "operator", content: "Summarize current offline harness status." }],
      });
      expect(conv.ok).toBe(true);
      expect(conv.result.ok).toBe(true);
      if (conv.result.ok) {
        expect(conv.result.output.syntheticMock).toBe(true);
        expect(conv.result.output.message).toContain("[SYNTHETIC MOCK");
      }
    } finally {
      env.store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

test("reassessment pins the new objective for retrieval and HAL across resume", async () => {
  const {store,supervisor,registry,missionId,halRuntime}=createHarnessForTest();
  const objectives: string[]=[];
  const observed: string[]=[];
  const runtime = new Proxy(halRuntime,{get(target,key,receiver){
    if(key!=="execute")return Reflect.get(target,key,receiver);
    return (request:Parameters<HalRuntime["execute"]>[0])=>{
      if(request.mode==="domain-reasoning")observed.push(request.trustedFraming.objective);
      return target.execute(request);
    };
  }});
  const harness=new OdysseyHarness({store,supervisor,registry,halRuntime:runtime,
    knowledgeSource:{selectReferences(input){ objectives.push(input.objective??""); return []; }}});
  const artifacts=["inventory","advisory"].map(role=>fixtureArtifact("case-02-unaffected/"+role+".json",role));
  try {
    const parent=await harness.runAssessment({missionId,artifacts,runId:"parent",objective:"Initial",
      domainId:CVE_DOMAIN_ID,domainRevision:CVE_DOMAIN_REVISION,dcsVersion:CVE_DCS_VERSION,questionId:"applicability"});
    expect(parent.ok).toBe(true);
    const child=await harness.reassessRun({missionId,artifacts,runId:"child",parentRunId:"parent",objective:"Revised",
      limits:{softBudget:50,hardLimit:100,modelContextCapacity:8000}});
    expect(child.state).toBe("suspended");
    expect((await harness.resumeRun({missionId,runId:"child",updatedLimits:M0_DEFAULT_LIMITS})).ok).toBe(true);
    expect((await harness.reassessRun({missionId,artifacts,parentRunId:"child",runId:"third"})).ok).toBe(true);
    expect(store.getMission(missionId)?.objective).toBe("Initial");
    expect(observed).toEqual(["Initial","Revised","Revised"]);
    expect(objectives).toEqual(["Initial","Revised","Revised","Revised"]);
  } finally {store.close()}
});

test("the assessment ceiling includes rendered instructions and the output contract",async()=>{
  for(const [limit,objective] of [[2000,"Review."],[4000,"Check each number. ".repeat(500)]] as const) {
    const {store,harness,missionId}=createHarnessForTest();
    try {
      const result=await harness.runAssessment({missionId,objective,runId:"bounded",
        artifacts:["inventory","advisory"].map(role=>fixtureArtifact("case-02-unaffected/"+role+".json",role)),
        domainId:CVE_DOMAIN_ID,domainRevision:CVE_DOMAIN_REVISION,dcsVersion:CVE_DCS_VERSION,questionId:"applicability",
        limits:{softBudget:limit,hardLimit:limit,modelContextCapacity:limit}});
      expect(result.halInvoked).toBe(false);
      expect(result.state).toBe("suspended");
      expect(result.contextProvenance?.estimatedTotalUnits).toBeGreaterThan(limit);
    } finally {store.close()}
  }
});
