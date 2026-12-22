/**
 * Deterministic knowledge reference selection before budgeting (M3.2B-2).
 *
 * Selection is a pure function of the candidates and the mission context. It filters by
 * applicability, orders deterministically and removes exact duplicate content. It never
 * budgets: AE-35 owns the context budget and records every omission. Lexical similarity
 * between two references is not treated as equivalence; only identical content hashes
 * are deduplicated, so complementary and contradictory references are both preserved
 * with their attribution.
 */
import type {
  ExtensionApplicability,
  KnowledgeReferenceSource,
  MissionFamily,
} from "../contracts/index.ts";

export interface KnowledgeReferenceCandidate {
  readonly source: KnowledgeReferenceSource;
  readonly priority: number;
  readonly applicability: ExtensionApplicability;
}

export interface KnowledgeSelectionContext {
  readonly domainId: string;
  readonly missionFamily: MissionFamily | null;
}

export function isKnowledgeApplicable(applicability: ExtensionApplicability, context: KnowledgeSelectionContext): boolean {
  if (applicability.domains.length > 0 && !applicability.domains.includes(context.domainId)) return false;
  if (applicability.missionFamilies === "all") return true;
  if (context.missionFamily === null) return false;
  return applicability.missionFamilies.includes(context.missionFamily);
}

export function selectApplicableKnowledgeReferences(
  candidates: readonly KnowledgeReferenceCandidate[],
  context: KnowledgeSelectionContext,
): readonly KnowledgeReferenceSource[] {
  const applicable = candidates.filter((candidate) => isKnowledgeApplicable(candidate.applicability, context));
  const ordered = [...applicable].sort(compareCandidates);
  const seenContent = new Set<string>();
  const selected: KnowledgeReferenceSource[] = [];
  for (const candidate of ordered) {
    if (seenContent.has(candidate.source.contentHash)) continue;
    seenContent.add(candidate.source.contentHash);
    selected.push(candidate.source);
  }
  return selected;
}

function compareCandidates(left: KnowledgeReferenceCandidate, right: KnowledgeReferenceCandidate): number {
  const leftSpecific = left.applicability.domains.length > 0 ? 1 : 0;
  const rightSpecific = right.applicability.domains.length > 0 ? 1 : 0;
  if (leftSpecific !== rightSpecific) return rightSpecific - leftSpecific;
  if (left.priority !== right.priority) return left.priority - right.priority;
  return left.source.referenceId < right.source.referenceId ? -1 : left.source.referenceId > right.source.referenceId ? 1 : 0;
}

export const KNOWLEDGE_SELECTION_METHOD = "knowledge-applicability-priority-v1";
