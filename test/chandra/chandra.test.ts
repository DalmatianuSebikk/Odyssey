import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  type RunCheckpoint,
  type RunRecord,
} from "../../src/contracts/index.ts";

const NOW = "2026-12-12T00:00:00.000Z";

function makeRun(missionId: string, runId: string, state: RunRecord["state"] = "running"): RunRecord {
  return {
    runId,
    missionId,
    parentRunId: null,
    state,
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

describe("CHANDRA deterministic supervisor", () => {
  test("authorizes allowlisted canonical reads and denies traversal, prefix-collision, symlinks and unknown capabilities (Case 10)", () => {
    const base = mkdtempSync(join(tmpdir(), "odyssey-chandra-"));
    const allowedRoot = join(base, "allowed");
    const siblingRoot = join(base, "allowed-evil");
    const outsideFile = join(base, "outside-secret.txt");
    mkdirSync(allowedRoot, { recursive: true });
    mkdirSync(siblingRoot, { recursive: true });
    const goodFile = join(allowedRoot, "inventory.json");
    const siblingFile = join(siblingRoot, "evil.json");
    writeFileSync(goodFile, '{"ok":true}\n');
    writeFileSync(siblingFile, '{"secret":"sibling"}\n');
    writeFileSync(outsideFile, "TOP-SECRET-CONTENT-NEVER-LEAK");

    const escapeLink = join(allowedRoot, "escape-link.json");
    symlinkSync(outsideFile, escapeLink);
    const brokenEscapeLink = join(allowedRoot, "broken-escape.json");
    symlinkSync(join(base, "does-not-exist-outside"), brokenEscapeLink);

    try {
      const chandra = new ChandraSupervisor({
        missionId: "mission-1",
        allowedFixtureRoots: [allowedRoot],
        allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
        forbiddenCapabilities: M0_DEFAULT_FORBIDDEN_CAPABILITIES,
        limits: M0_DEFAULT_LIMITS,
      });

      // Valid allowlisted read
      const okRead = chandra.readAuthorizedFixture({
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: "inventory.json",
        now: NOW,
      });
      expect(okRead.ok).toBe(true);
      if (okRead.ok) {
        expect(okRead.rawContent).toBe('{"ok":true}\n');
        expect(okRead.contentHash).toBe(sha256Digest('{"ok":true}\n'));
        expect(okRead.audit.decision).toBe("allow");
      }

      // Relative path traversal
      const traversal = chandra.readAuthorizedFixture({
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: "../outside-secret.txt",
        now: NOW,
      });
      expect(traversal.ok).toBe(false);
      if (!traversal.ok) {
        expect(traversal.errorKind).toBe("unauthorized");
        expect(traversal.code).toBe("path-traversal-denied");
        expect(JSON.stringify(traversal.audit)).not.toContain("TOP-SECRET");
      }

      // Absolute path outside allowlist
      const outside = chandra.readAuthorizedFixture({
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: outsideFile,
        now: NOW,
      });
      expect(outside.ok).toBe(false);
      if (!outside.ok) {
        expect(outside.errorKind).toBe("unauthorized");
        expect(outside.code).toBe("path-outside-allowlist");
      }

      // Prefix-collision directory (/allowed-evil vs /allowed)
      const sibling = chandra.readAuthorizedFixture({
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: siblingFile,
        now: NOW,
      });
      expect(sibling.ok).toBe(false);
      if (!sibling.ok) {
        expect(sibling.errorKind).toBe("unauthorized");
      }

      // Symlink escaping allowlist
      const sym = chandra.readAuthorizedFixture({
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: escapeLink,
        now: NOW,
      });
      expect(sym.ok).toBe(false);
      if (!sym.ok) {
        expect(sym.errorKind).toBe("unauthorized");
        expect(sym.code).toBe("symlink-escape");
        expect(JSON.stringify(sym)).not.toContain("TOP-SECRET");
      }

      // Broken symlink targeting outside allowlist
      const brokenSym = chandra.readAuthorizedFixture({
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: brokenEscapeLink,
        now: NOW,
      });
      expect(brokenSym.ok).toBe(false);
      if (!brokenSym.ok) {
        expect(brokenSym.errorKind).toBe("unauthorized");
        expect(brokenSym.code).toBe("symlink-escape");
      }

      // Unknown & forbidden capabilities
      const unknownCap = chandra.authorizeCapability({
        missionId: "mission-1",
        runId: "run-1",
        capability: "custom.unknown",
        now: NOW,
      });
      expect(unknownCap.allowed).toBe(false);
      expect(unknownCap.reasonCode).toBe("unknown-or-unauthorized-capability");

      const forbiddenCap = chandra.authorizeCapability({
        missionId: "mission-1",
        runId: "run-1",
        capability: "shell.exec",
        now: NOW,
      });
      expect(forbiddenCap.allowed).toBe(false);
      expect(forbiddenCap.reasonCode).toBe("capability-forbidden");

      // Foreign mission scope
      const foreign = chandra.readAuthorizedFixture({
        missionId: "mission-other",
        runId: "run-1",
        requestedPath: goodFile,
        now: NOW,
      });
      expect(foreign.ok).toBe(false);
      if (!foreign.ok) {
        expect(foreign.errorKind).toBe("unauthorized");
        expect(foreign.code).toBe("mission-scope-mismatch");
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("distinguishes authorized inaccessible artifacts and size limits from authorization denials (Case 9)", () => {
    const base = mkdtempSync(join(tmpdir(), "odyssey-chandra-inacc-"));
    const subDir = join(base, "subdir");
    const bigFile = join(base, "big.json");
    mkdirSync(subDir, { recursive: true });
    writeFileSync(bigFile, "x".repeat(200));

    try {
      const chandra = new ChandraSupervisor({
        missionId: "mission-1",
        allowedFixtureRoots: [base],
        allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
        forbiddenCapabilities: M0_DEFAULT_FORBIDDEN_CAPABILITIES,
        limits: M0_DEFAULT_LIMITS,
        maxArtifactBytes: 64,
      });

      const missing = chandra.readAuthorizedFixture({
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: join(base, "missing.json"),
        now: NOW,
      });
      expect(missing.ok).toBe(false);
      if (!missing.ok) {
        expect(missing.errorKind).toBe("inaccessible");
      }

      const dirRead = chandra.readAuthorizedFixture({
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: subDir,
        now: NOW,
      });
      expect(dirRead.ok).toBe(false);
      if (!dirRead.ok) {
        expect(dirRead.errorKind).toBe("inaccessible");
        expect(dirRead.code).toBe("artifact-not-regular-file");
      }

      const oversized = chandra.readAuthorizedFixture({
        missionId: "mission-1",
        runId: "run-1",
        requestedPath: bigFile,
        now: NOW,
      });
      expect(oversized.ok).toBe(false);
      if (!oversized.ok) {
        expect(oversized.errorKind).toBe("limit-exceeded");
        expect(oversized.code).toBe("artifact-size-limit-exceeded");
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("enforces transitions, cancellation precedence and context budgets (Cases 13 & 15)", () => {
    const chandra = new ChandraSupervisor({
      missionId: "mission-1",
      allowedFixtureRoots: [],
      allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
      forbiddenCapabilities: M0_DEFAULT_FORBIDDEN_CAPABILITIES,
      limits: { softBudget: 100, hardLimit: 200, modelContextCapacity: 300 },
    });

    // Cancellation precedence blocks late completion
    const cancellingRun: RunRecord = {
      ...makeRun("mission-1", "run-1", "running"),
      cancellationRequestedAt: NOW,
      cancellationReason: "Operator stop",
    };
    const lateComplete = chandra.authorizeRunTransition({
      missionId: "mission-1",
      run: cancellingRun,
      toState: "completed",
      reasonCode: "assessment-completed",
      reason: "Late result",
      now: NOW,
    });
    expect(lateComplete.allowed).toBe(false);
    if (!lateComplete.allowed) {
      expect(lateComplete.code).toBe("cancellation-precedence");
    }

    const cancelCommit = chandra.authorizeRunTransition({
      missionId: "mission-1",
      run: cancellingRun,
      toState: "cancelled",
      reasonCode: "operator-cancelled",
      reason: "Cancelled cleanly",
      now: NOW,
    });
    expect(cancelCommit.allowed).toBe(true);

    // Budget evaluation: soft overage vs hard limit vs capacity
    const softOver = chandra.evaluateContextBudget({
      missionId: "mission-1",
      runId: "run-1",
      accounting: {
        estimatedTotalUnits: 150,
        requiredEvidenceUnits: 120,
        softBudget: 100,
        hardLimit: 200,
        modelContextCapacity: 300,
        requiredContextBlocked: false,
        blockedReason: null,
      },
      now: NOW,
    });
    expect(softOver.allowed).toBe(true);
    expect(softOver.softBudgetExceeded).toBe(true);

    const hardBlocked = chandra.evaluateContextBudget({
      missionId: "mission-1",
      runId: "run-1",
      accounting: {
        estimatedTotalUnits: 250,
        requiredEvidenceUnits: 220,
        softBudget: 100,
        hardLimit: 200,
        modelContextCapacity: 300,
        requiredContextBlocked: true,
        blockedReason: "hard-limit-exceeded",
      },
      now: NOW,
    });
    expect(hardBlocked.allowed).toBe(false);
    expect(hardBlocked.code).toBe("hard-limit-exceeded");
    expect(hardBlocked.recommendedState).toBe("suspended");
  });

  test("validates shared draft envelopes and rejects foreign/nonexistent citations uniformly (Cases 11, 12, 17)", () => {
    const chandra = new ChandraSupervisor({
      missionId: "mission-1",
      allowedFixtureRoots: [],
      allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
      forbiddenCapabilities: M0_DEFAULT_FORBIDDEN_CAPABILITIES,
      limits: M0_DEFAULT_LIMITS,
    });

    const run = makeRun("mission-1", "run-1", "running");
    const raw = '{"component":{"version":"1.0.0"}}';
    const hash = sha256Digest(raw);
    const localEv: EvidenceRecord = {
      evidenceId: "ev_local",
      missionId: "mission-1",
      runId: "run-1",
      artifactKind: "inventory",
      mediaType: "application/json",
      basis: "observed",
      synthetic: true,
      trustClass: "untrusted-artifact",
      contentHash: hash,
      byteLength: raw.length,
      rawContent: raw,
      provenance: {
        sourceId: "inv.json",
        sourcePath: null,
        sourceRevision: null,
        acquisitionMethod: "local-fixture-read",
        capturedAt: null,
        ingestedAt: NOW,
        derivationLinks: [],
        relationships: [],
      },
    };
    const foreignEv: EvidenceRecord = {
      ...localEv,
      evidenceId: "ev_foreign",
      missionId: "mission-2",
    };

    // Non-object model output (Case 11)
    const malformed = chandra.validateDraftEnvelope({
      rawDraft: "not-an-object",
      run,
      scopedEvidence: [localEv],
      locatorSyntax: "json-pointer",
    });
    expect(malformed.valid).toBe(false);

    // Foreign & nonexistent citations yield identical issue code (Case 12 & 17)
    const badDraft = {
      claimId: "clm-1",
      missionId: "mission-1",
      runId: "run-1",
      domainId: "test-domain",
      domainRevision: "0.1",
      dcsVersion: "0.1",
      questionId: "test-q",
      statement: "Conditional synthetic claim",
      domainLabel: "matched",
      basis: "inferred",
      certainty: "evidence-backed",
      severity: "unknown",
      exploitability: "unknown",
      synthetic: true,
      supportingCitations: [
        { evidenceId: "ev_foreign", contentHash: hash, locator: "/component/version", role: "inventory" },
        { evidenceId: "ev_missing", contentHash: hash, locator: "/component/version", role: "inventory" },
        { evidenceId: "ev_local", contentHash: hash, locator: "/does/not/exist", role: "inventory" },
      ],
      contradictoryCitations: [],
      missingPrerequisites: [],
      environmentalConditions: [],
      limitations: [],
      attribution: {
        actorKind: "mock-model",
        actorId: "mock-hal",
        modelIdentity: "mock-v0",
        syntheticMock: true,
      },
    };
    const res = chandra.validateDraftEnvelope({
      rawDraft: badDraft,
      run,
      scopedEvidence: [localEv, foreignEv],
      locatorSyntax: "json-pointer",
    });
    expect(res.valid).toBe(false);
    const codes = res.issues.map((i) => i.code);
    expect(codes.filter((c) => c === "nonexistent-or-foreign-evidence")).toHaveLength(2);
    expect(codes).toContain("invalid-citation-locator");
  });

  test("reauthorizes suspended resume and rejects on-disk hash drift (Case 16)", () => {
    const base = mkdtempSync(join(tmpdir(), "odyssey-chandra-resume-"));
    const invPath = join(base, "inv.json");
    const original = '{"v":"1.0.0"}';
    writeFileSync(invPath, original);

    try {
      const chandra = new ChandraSupervisor({
        missionId: "mission-1",
        allowedFixtureRoots: [base],
        allowedCapabilities: M0_DEFAULT_ALLOWED_CAPABILITIES,
        forbiddenCapabilities: M0_DEFAULT_FORBIDDEN_CAPABILITIES,
        limits: M0_DEFAULT_LIMITS,
      });

      const suspendedRun = makeRun("mission-1", "run-1", "suspended");
      const ev: EvidenceRecord = {
        evidenceId: "ev_1",
        missionId: "mission-1",
        runId: "run-1",
        artifactKind: "inventory",
        mediaType: "application/json",
        basis: "observed",
        synthetic: true,
        trustClass: "untrusted-artifact",
        contentHash: sha256Digest(original),
        byteLength: original.length,
        rawContent: original,
        provenance: {
          sourceId: "inv.json",
          sourcePath: invPath,
          sourceRevision: null,
          acquisitionMethod: "local-fixture-read",
          capturedAt: null,
          ingestedAt: NOW,
          derivationLinks: [],
          relationships: [],
        },
      };
      const checkpoint: RunCheckpoint = {
        checkpointId: "chk-1",
        missionId: "mission-1",
        runId: "run-1",
        sequence: 1,
        stage: "context-blocked",
        stateAtCheckpoint: "suspended",
        committedEvidenceIds: [ev.evidenceId],
        plannedArtifacts: [],
        resumable: true,
        createdAt: NOW,
        note: null,
      };

      const okResume = chandra.authorizeResume({
        missionId: "mission-1",
        run: suspendedRun,
        latestCheckpoint: checkpoint,
        committedEvidence: [ev],
        now: NOW,
      });
      expect(okResume.allowed).toBe(true);

      // Modify fixture on disk -> resume must be denied
      writeFileSync(invPath, '{"v":"2.0.0"}');
      const drifted = chandra.authorizeResume({
        missionId: "mission-1",
        run: suspendedRun,
        latestCheckpoint: checkpoint,
        committedEvidence: [ev],
        now: NOW,
      });
      expect(drifted.allowed).toBe(false);
      expect(drifted.code).toBe("resume-source-hash-mismatch");

      // Terminal run cannot resume
      const terminalRun = makeRun("mission-1", "run-2", "completed");
      const terminalRes = chandra.authorizeResume({
        missionId: "mission-1",
        run: terminalRun,
        latestCheckpoint: checkpoint,
        committedEvidence: [],
        now: NOW,
      });
      expect(terminalRes.allowed).toBe(false);
      expect(terminalRes.code).toBe("terminal-run-cannot-resume");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
