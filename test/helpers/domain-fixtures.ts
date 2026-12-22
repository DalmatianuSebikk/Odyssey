/**
 * TEST SCAFFOLDING ONLY — NOT A PRODUCT READ PATH.
 *
 * Domain-agnostic fixture loader for M2 domain tests. Product artifact reads
 * must pass through CHANDRA authorization and MONOLITH persistence; this helper
 * reads static synthetic fixtures directly so DISCOVERY domain logic can be
 * unit-tested in isolation. Binary artifacts are hashed and classified but
 * never decoded as text.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  deriveStableId,
  sha256Digest,
  type EvidenceId,
  type EvidenceRecord,
  type MissionId,
  type RunId,
  type UnsupportedRepresentationRecord,
} from "../../src/contracts/index.ts";
import type { RepresentationClassification } from "../../src/discovery/index.ts";

export interface DomainFixtureItem {
  /** Relative path under the loader's fixture root. */
  readonly path: string;
  readonly artifactKind: string;
  readonly mediaType?: string;
}

export interface DomainFixtureOptions {
  readonly root: string;
  readonly questionId: string;
  readonly classify: (input: { artifactKind: string; mediaType: string; questionId: string }) => RepresentationClassification;
  readonly missionId?: MissionId;
  readonly runId?: RunId;
  readonly ingestedAt?: string;
}

export interface LoadedDomainFixtures {
  readonly evidence: readonly EvidenceRecord[];
  readonly unsupported: readonly UnsupportedRepresentationRecord[];
  readonly idsBySource: Readonly<Record<string, EvidenceId>>;
  readonly sourcesById: Readonly<Record<EvidenceId, string>>;
}

const utf8Decoder = new TextDecoder("utf-8");

export function loadDomainFixtures(
  selection: readonly DomainFixtureItem[],
  options: DomainFixtureOptions,
): LoadedDomainFixtures {
  const evidence: EvidenceRecord[] = [];
  const unsupported: UnsupportedRepresentationRecord[] = [];
  const idsBySource: Record<string, EvidenceId> = {};
  const sourcesById: Record<EvidenceId, string> = {};

  for (const item of selection) {
    const mediaType = item.mediaType ?? "application/json";
    const bytes = readFileSync(resolve(options.root, item.path));
    const contentHash = sha256Digest(bytes);
    const classification = options.classify({ artifactKind: item.artifactKind, mediaType, questionId: options.questionId });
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
    const missionId = options.missionId ?? ("mission-m2-test" as MissionId);
    const evidenceId = deriveStableId("ev", [missionId, item.path, contentHash]);
    idsBySource[item.path] = evidenceId;
    sourcesById[evidenceId] = item.path;
    evidence.push({
      evidenceId,
      missionId,
      runId: options.runId ?? ("run-m2-test" as RunId),
      artifactKind: item.artifactKind,
      mediaType,
      basis: "observed",
      synthetic: true,
      trustClass: "untrusted-artifact",
      contentHash,
      byteLength: bytes.byteLength,
      rawContent: utf8Decoder.decode(bytes),
      provenance: {
        sourceId: item.path,
        sourcePath: `${options.root}/${item.path}`,
        sourceRevision: null,
        acquisitionMethod: "local-fixture-read",
        capturedAt: null,
        ingestedAt: (options.ingestedAt ?? "2026-12-12T00:00:00Z") as EvidenceRecord["provenance"]["ingestedAt"],
        derivationLinks: [],
        relationships: [],
      },
    });
  }
  return { evidence, unsupported, idsBySource, sourcesById };
}

/** Lists file names directly inside a fixture case directory (test discovery only). */
export function listCaseFiles(caseDirectory: string): string[] {
  return readdirSync(caseDirectory).sort();
}

import { readdirSync } from "node:fs";
