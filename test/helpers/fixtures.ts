/**
 * TEST SCAFFOLDING ONLY — NOT A PRODUCT READ PATH.
 *
 * Product artifact reads must pass through CHANDRA policy authorization and
 * MONOLITH persistence (implemented in later M0 steps). This helper loads
 * static synthetic fixtures under `fixtures/m0-cve/` directly so DISCOVERY
 * domain logic can be unit-tested in isolation.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  deriveStableId,
  sha256Digest,
  type DraftClaim,
  type EvidenceCitation,
  type EvidenceId,
  type EvidenceRecord,
  type IsoTimestamp,
  type MissionId,
  type RunId,
  type UnsupportedRepresentationRecord,
} from "../../src/contracts/index.ts";
import {
  CVE_DCS_VERSION,
  CVE_DOMAIN_ID,
  CVE_DOMAIN_REVISION,
  classifyCveRepresentation,
  type CveApplicabilityAssessment,
  type CveApplicabilityLabel,
} from "../../src/discovery/cve-applicability/index.ts";

export const FIXTURE_ROOT = resolve("fixtures/m0-cve");
export const TEST_MISSION: MissionId = "mission-m0-test";
export const TEST_RUN: RunId = "run-m0-test";
export const TEST_INGESTED_AT: IsoTimestamp = "2026-12-12T00:00:00Z";

export interface FixtureSelectionItem {
  /** Relative path under `fixtures/m0-cve/`. */
  readonly path: string;
  readonly artifactKind: string;
  readonly mediaType?: string;
  readonly missionId?: MissionId;
  readonly runId?: RunId;
}

export interface LoadedFixtureBundle {
  readonly evidence: readonly EvidenceRecord[];
  readonly unsupported: readonly UnsupportedRepresentationRecord[];
  readonly idsBySource: Readonly<Record<string, EvidenceId>>;
  readonly sourcesById: Readonly<Record<EvidenceId, string>>;
}

const utf8Decoder = new TextDecoder("utf-8");

export function loadFixtures(
  selection: readonly FixtureSelectionItem[],
  options?: { readonly missionId?: MissionId; readonly runId?: RunId },
): LoadedFixtureBundle {
  const defaultMission = options?.missionId ?? TEST_MISSION;
  const defaultRun = options?.runId ?? TEST_RUN;
  const evidence: EvidenceRecord[] = [];
  const unsupported: UnsupportedRepresentationRecord[] = [];
  const idsBySource: Record<string, EvidenceId> = {};
  const sourcesById: Record<EvidenceId, string> = {};

  for (const item of selection) {
    const missionId = item.missionId ?? defaultMission;
    const runId = item.runId ?? defaultRun;
    const mediaType = item.mediaType ?? "application/json";
    const fullPath = resolve(FIXTURE_ROOT, item.path);
    const bytes = readFileSync(fullPath);
    const contentHash = sha256Digest(bytes);
    const rawContent = utf8Decoder.decode(bytes);
    const classification = classifyCveRepresentation({
      artifactKind: item.artifactKind,
      mediaType,
      questionId: "applicability",
    });

    if (!classification.supported) {
      unsupported.push({
        sourceId: item.path,
        artifactKind: item.artifactKind,
        mediaType,
        reason: classification.reason,
        requiredByQuestion: classification.requiredByQuestion,
      });
      continue;
    }

    const evidenceId = deriveStableId("ev", [missionId, item.path, contentHash]);
    idsBySource[item.path] = evidenceId;
    sourcesById[evidenceId] = item.path;
    evidence.push({
      evidenceId,
      missionId,
      runId,
      artifactKind: item.artifactKind,
      mediaType,
      basis: "observed",
      synthetic: true,
      trustClass: "untrusted-artifact",
      contentHash,
      byteLength: bytes.byteLength,
      rawContent,
      provenance: {
        sourceId: item.path,
        sourcePath: `fixtures/m0-cve/${item.path}`,
        sourceRevision: null,
        acquisitionMethod: "local-fixture-read",
        capturedAt: null,
        ingestedAt: TEST_INGESTED_AT,
        derivationLinks: [],
        relationships: [],
      },
    });
  }

  return { evidence, unsupported, idsBySource, sourcesById };
}

export function buildHonestDraft(
  assessment: Extract<CveApplicabilityAssessment, { ok: true }>,
  overrides: Partial<DraftClaim<CveApplicabilityLabel>> = {},
): DraftClaim<CveApplicabilityLabel> {
  const claimId = deriveStableId("clm", [
    overrides.missionId ?? TEST_MISSION,
    overrides.runId ?? TEST_RUN,
    assessment.expectedLabel,
    assessment.rationale,
  ]);
  return {
    claimId,
    missionId: TEST_MISSION,
    runId: TEST_RUN,
    domainId: CVE_DOMAIN_ID,
    domainRevision: CVE_DOMAIN_REVISION,
    dcsVersion: CVE_DCS_VERSION,
    questionId: "applicability",
    statement: `Synthetic assessment (${assessment.expectedLabel}): ${assessment.rationale}`,
    domainLabel: assessment.expectedLabel,
    basis: "inferred",
    certainty: "evidence-backed",
    severity: "unknown",
    exploitability: "unknown",
    synthetic: true,
    supportingCitations: assessment.requiredSupportingCitations,
    contradictoryCitations: assessment.requiredContradictoryCitations,
    missingPrerequisites: assessment.missingPrerequisites,
    environmentalConditions: [],
    limitations: assessment.limitations,
    attribution: {
      actorKind: "mock-model",
      actorId: "hal-m0-test-fixture",
      modelIdentity: null,
      syntheticMock: true,
    },
    ...overrides,
  };
}

export function citationPairs(
  citations: readonly EvidenceCitation[],
  sourcesById: Readonly<Record<EvidenceId, string>>,
): readonly (readonly [string, string])[] {
  return citations.map((c) => [sourcesById[c.evidenceId] ?? c.evidenceId, c.locator] as const);
}
