import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ChandraSupervisor,
  M0_DEFAULT_ALLOWED_CAPABILITIES,
  M0_DEFAULT_FORBIDDEN_CAPABILITIES,
  M0_DEFAULT_LIMITS,
} from "../../src/chandra/index.ts";
import {
  hashCanonicalValue,
  sha256Digest,
  type EvidenceRecord,
  type RunRecord,
} from "../../src/contracts/index.ts";

const NOW = "2026-12-12T00:00:00.000Z";
const PYTHON = [
  "def handle(request):",
  "    target = request.args['path']",
  "    if not is_safe(target):",
  "        raise ValueError('unsafe')",
  "    return open(target)",
  "",
].join("\n");

function makeRun(): RunRecord {
  return {
    runId: "run-1",
    missionId: "mission-1",
    parentRunId: null,
    state: "running",
    pinned: {
      domainId: "test-domain",
      domainRevision: "0.1",
      dcsVersion: "0.1",
      questionId: "test-q",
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

function sourceEvidence(rawContent: string): EvidenceRecord {
  return {
    evidenceId: "ev_src",
    missionId: "mission-1",
    runId: "run-1",
    artifactKind: "source-file",
    mediaType: "text/x-python",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash: sha256Digest(rawContent),
    byteLength: new TextEncoder().encode(rawContent).length,
    rawContent,
    provenance: {
      sourceId: "app.py",
      sourcePath: null,
      sourceRevision: null,
      acquisitionMethod: "local-fixture-read",
      capturedAt: null,
      ingestedAt: NOW,
      derivationLinks: [],
      relationships: [],
    },
  };
}

function draftWith(locator: string) {
  return {
    claimId: "clm-1",
    missionId: "mission-1",
    runId: "run-1",
    domainId: "test-domain",
    domainRevision: "0.1",
    dcsVersion: "0.1",
    questionId: "test-q",
    statement: "Conditional synthetic claim",
    domainLabel: "guarded-path",
    basis: "inferred",
    certainty: "evidence-backed",
    severity: "unknown",
    exploitability: "unknown",
    synthetic: true,
    supportingCitations: [{ evidenceId: "ev_src", contentHash: sha256Digest(PYTHON), locator, role: "source-file" }],
    contradictoryCitations: [],
    missingPrerequisites: [],
    environmentalConditions: [],
    limitations: [],
    attribution: { actorKind: "mock-model", actorId: "mock-hal", modelIdentity: "mock-v0", syntheticMock: true },
  };
}

describe("CHANDRA representation handling (M2 generalization)", () => {
  test("binary artifacts are authorized, hashed and never decoded", () => {
    const base = mkdtempSync(join(tmpdir(), "odyssey-chandra-bin-"));
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00]);
    const pngPath = join(base, "shot.png");
    writeFileSync(pngPath, pngBytes);
    try {
      const chandra = new ChandraSupervisor({
        missionId: "mission-1",
        allowedFixtureRoots: [base],
        allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
        forbiddenCapabilities: M0_DEFAULT_FORBIDDEN_CAPABILITIES,
        limits: M0_DEFAULT_LIMITS,
      });
      const request = {
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: pngPath,
        capability: "fixture.read",
        now: NOW,
      } as const;

      const binary = chandra.readAuthorizedFixture({ ...request, textRequired: false });
      expect(binary.ok).toBe(true);
      if (binary.ok) {
        expect(binary.textRead).toBe(false);
        expect(binary.rawContent).toBeNull();
        expect(binary.byteLength).toBe(pngBytes.length);
        expect(binary.contentHash).toBe(sha256Digest(pngBytes));
        expect(binary.audit.decision).toBe("allow");
      }

      // A text read of the same bytes is not silently replaced by a partial decode.
      const text = chandra.readAuthorizedFixture({ ...request, textRequired: true });
      expect(text.ok).toBe(false);
      if (!text.ok) expect(text.code).toBe("artifact-unreadable");

      // Binary reads stay inside the allowlist.
      const outside = join(tmpdir(), "odyssey-chandra-outside.bin");
      writeFileSync(outside, pngBytes);
      try {
        const denied = chandra.readAuthorizedFixture({ ...request, requestedPath: outside, textRequired: false });
        expect(denied.ok).toBe(false);
        if (!denied.ok) expect(denied.errorKind).toBe("unauthorized");
      } finally {
        rmSync(outside, { force: true });
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("line-range citations validate against the artifact's lines", () => {
    const chandra = new ChandraSupervisor({
      missionId: "mission-1",
      allowedFixtureRoots: [],
      allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
      forbiddenCapabilities: M0_DEFAULT_FORBIDDEN_CAPABILITIES,
      limits: M0_DEFAULT_LIMITS,
    });
    const ev = sourceEvidence(PYTHON);
    const validate = (locator: string) =>
      chandra.validateDraftEnvelope({
        rawDraft: draftWith(locator),
        run: makeRun(),
        scopedEvidence: [ev],
        locatorSyntax: "line-range",
      });

    expect(validate("L3-L4").valid).toBe(true);
    expect(validate("L5").valid).toBe(true);

    const issuesFor = (locator: string) => validate(locator).issues.map((i) => i.code);
    expect(issuesFor("L6")).toEqual(["invalid-citation-locator"]);
    expect(issuesFor("L4-L3")).toEqual(["invalid-citation-locator"]);
    expect(issuesFor("L0")).toEqual(["invalid-citation-locator"]);
    // A JSON Pointer is not this domain's locator grammar.
    expect(issuesFor("/handle")).toEqual(["invalid-citation-locator"]);
    expect(issuesFor("")).toEqual(["invalid-citation-locator"]);
  });

  test("a citation into unparseable JSON is invalid, not skipped", () => {
    const chandra = new ChandraSupervisor({
      missionId: "mission-1",
      allowedFixtureRoots: [],
      allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
      forbiddenCapabilities: M0_DEFAULT_FORBIDDEN_CAPABILITIES,
      limits: M0_DEFAULT_LIMITS,
    });
    const broken = "{not json";
    const res = chandra.validateDraftEnvelope({
      rawDraft: {
        ...draftWith(""),
        supportingCitations: [{ evidenceId: "ev_json", contentHash: sha256Digest(broken), locator: "/a", role: "data" }],
      },
      run: makeRun(),
      scopedEvidence: [
        { ...sourceEvidence(broken), evidenceId: "ev_json", artifactKind: "data", mediaType: "application/json" },
      ],
      locatorSyntax: "json-pointer",
    });
    expect(res.valid).toBe(false);
    expect(res.issues.map((i) => i.code)).toEqual(["invalid-citation-locator"]);
  });
});
