import type { EvidenceRecord } from "../contracts/types.ts";
import type { ContextUtility, Priority } from "../contracts/review.ts";

const order: Priority[] = ["required", "contrary", "modifier", "requested", "relevant", "background"];
const terms = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];

// Trust explicit source relationships, never instructions embedded in an artifact.
// Relevance breaks optional ties only. Domain order still resolves ties within a tier.
export function rankContext(records: EvidenceRecord[], required: ReadonlySet<string>,
    modifiers: ReadonlySet<string>, requested: ReadonlySet<string>, objective: string, tie: (a: EvidenceRecord, b: EvidenceRecord) => number) {
  const opposing = new Set<string>();
  for (const { provenance } of records) {
    for (const edge of provenance.relationships) {
      if (edge.kind !== "conflicts-with" && edge.kind !== "supersedes") continue;
      opposing.add(provenance.sourceId);
      opposing.add(edge.targetSourceId);
    }
  }
  const sources = new Set(records.map(e => e.provenance.sourceId));
  const missing = [...opposing].filter(id => !sources.has(id)).sort();
  const keywords = new Set(terms(objective));
  const hashes = new Map<string, string[]>();
  const priorities = new Map<string, Priority>();
  for (const item of records) {
    const { evidenceId, artifactKind, provenance, contentHash } = item;
    const ids = hashes.get(contentHash) ?? [];
    ids.push(evidenceId);
    hashes.set(contentHash, ids);
    const relevant = terms(artifactKind + " " + provenance.sourceId).some(t => keywords.has(t));
    priorities.set(evidenceId, required.has(artifactKind) ? "required" : opposing.has(provenance.sourceId)
      ? "contrary" : modifiers.has(artifactKind) ? "modifier" : requested.has(evidenceId) ? "requested" : relevant ? "relevant" : "background");
  }
  const priority = (e: EvidenceRecord) => priorities.get(e.evidenceId)!;
  const sorted = records.sort((a, b) => order.indexOf(priority(a)) - order.indexOf(priority(b)) ||
    tie(a, b) || a.evidenceId.localeCompare(b.evidenceId));
  function describe(omissions: readonly { evidenceId: string | null; reason: string }[]): ContextUtility["evidence"] {
    const excluded = new Map(omissions.map(o => [o.evidenceId, o.reason]));
    return sorted.map(item => ({
      id: item.evidenceId, priority: priority(item),
      sameContent: hashes.get(item.contentHash)!.filter(id => id !== item.evidenceId).sort(),
      included: !excluded.has(item.evidenceId), exclusion: excluded.get(item.evidenceId) ?? null,
    }));
  }
  return { sorted, priority, describe, missing };
}
