/**
 * Knowledge reference source backed by the extension catalogue (M3.2B-2).
 *
 * Builds the candidate list from installed, enabled and compatible skills and knowledge
 * packs. Every reference file is re-hashed at selection time; a file that no longer
 * matches its manifest is excluded rather than passed on. The provider never throws and
 * never budgets: an empty or failing knowledge source changes no run outcome.
 */
import { verifyExtensionIntegrity } from "../extensions/verify.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type {
  ExtensionLockEntry,
  KnowledgeReferenceSource,
  KnowledgeReferenceSourceProvider,
  MissionFamily,
} from "../contracts/index.ts";
import { sha256Digest } from "../contracts/canonical.ts";
import { KNOWLEDGE_SELECTION_METHOD, selectApplicableKnowledgeReferences } from "./select.ts";
import type { KnowledgeReferenceCandidate } from "./select.ts";

export interface SkippedKnowledgeReference {
  readonly referenceId: string;
  readonly reason: string;
}

export interface CatalogueKnowledgeSource extends KnowledgeReferenceSourceProvider {
  /** References excluded during the most recent selection, for diagnostics only. */
  readonly method: typeof KNOWLEDGE_SELECTION_METHOD;
  lastSkipped(): readonly SkippedKnowledgeReference[];
}

export interface CatalogueKnowledgeSourceOptions {
  readonly listExtensions: () => readonly ExtensionLockEntry[];
}

export function createCatalogueKnowledgeSource(options: CatalogueKnowledgeSourceOptions): CatalogueKnowledgeSource {
  let skipped: readonly SkippedKnowledgeReference[] = [];
  return {
    method: KNOWLEDGE_SELECTION_METHOD,
    selectReferences(request) {
      skipped = [];
      try {
        const installed = options.listExtensions();
        const index = new Map(installed.map(e => [e.extensionId, e]));
        const valid = new Map<string, boolean>();
        function dependenciesMatch(entry: ExtensionLockEntry): boolean {
          return entry.manifest.dependencies.every(pin => {
            const dep = index.get(pin.extensionId);
            if (!dep || dep.version !== pin.version || dep.compatibility.status !== "compatible") return false;
            if (valid.has(pin.extensionId)) return valid.get(pin.extensionId)!;
            valid.set(pin.extensionId, false); // A cycle cannot resolve its own pin.
            const intact = !verifyExtensionIntegrity(dep.contentRoot, dep.manifest).issues.length && dependenciesMatch(dep);
            valid.set(pin.extensionId, intact);
            return intact;
          });
        }
        const entries = installed
          .filter((entry) => entry.activation === "enabled" && entry.compatibility.status === "compatible")
          .filter((entry) => entry.type === "skill" || entry.type === "knowledge-pack")
          .sort((left, right) => (left.extensionId < right.extensionId ? -1 : left.extensionId > right.extensionId ? 1 : 0));
        const candidates: KnowledgeReferenceCandidate[] = [];
        const skippedNow: SkippedKnowledgeReference[] = [];
        for (const entry of entries) {
          if (!dependenciesMatch(entry)) {
            for (const ref of entry.manifest.references) {
              skippedNow.push({ referenceId: ref.referenceId, reason: "dependency unavailable or changed" });
            }
            continue;
          }
          for (const reference of entry.manifest.references) {
            const inventory = entry.manifest.files.find((file) => file.path === reference.path);
            if (inventory === undefined) {
              skippedNow.push({ referenceId: reference.referenceId, reason: "reference file is not in the manifest inventory" });
              continue;
            }
            let content: string;
            try {
              content = readFileSync(join(entry.contentRoot, reference.path), "utf8");
            } catch {
              skippedNow.push({ referenceId: reference.referenceId, reason: "reference file could not be read" });
              continue;
            }
            if (sha256Digest(content) !== inventory.sha256) {
              skippedNow.push({ referenceId: reference.referenceId, reason: "reference file does not match its manifest digest" });
              continue;
            }
            candidates.push({
              source: {
                referenceId: reference.referenceId,
                extensionId: entry.extensionId,
                extensionType: entry.type === "skill" ? "skill" : "knowledge-pack",
                extensionVersion: entry.version,
                title: reference.title,
                sourceId: entry.manifest.source.repository ?? entry.extensionId,
                sourceRevision: entry.manifest.source.revision,
                licence: entry.manifest.source.licence.spdx,
                contentHash: inventory.sha256,
                content,
                // M3.2B-3: reviewed manifest metadata for deterministic section ranking.
                priority: reference.priority,
                limitations: reference.limitations,
                categories: reference.categories,
                technologies: reference.technologies,
              },
              priority: reference.priority,
              applicability:
                reference.domains !== undefined && reference.domains.length > 0
                  ? { ...entry.manifest.applicability, domains: reference.domains }
                  : entry.manifest.applicability,
            });
          }
        }
        const applicable = selectApplicableKnowledgeReferences(candidates, { domainId: request.domainId, missionFamily: request.missionFamily });
        const domainsByReference = new Map<string, readonly string[]>();
        const familiesByReference = new Map<string, readonly MissionFamily[]>();
        for (const candidate of candidates) {
          domainsByReference.set(candidate.source.referenceId, candidate.applicability.domains);
          familiesByReference.set(
            candidate.source.referenceId,
            candidate.applicability.missionFamilies === "all" ? [] : candidate.applicability.missionFamilies,
          );
        }
        skipped = skippedNow;
        const withDomains: KnowledgeReferenceSource[] = [];
        for (const source of applicable) {
          const domains = domainsByReference.get(source.referenceId);
          const families = familiesByReference.get(source.referenceId) ?? [];
          const scoped: KnowledgeReferenceSource =
            domains !== undefined && domains.length > 0 ? { ...source, domains } : source;
          withDomains.push(families.length > 0 ? { ...scoped, missionFamilies: families } : scoped);
        }
        return withDomains;
      } catch (error) {
        skipped = [{ referenceId: "*", reason: `knowledge source failed: ${error instanceof Error ? error.name : "unknown error"}` }];
        return [];
      }
    },
    lastSkipped() {
      return skipped;
    },
  };
}
