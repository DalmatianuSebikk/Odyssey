import { hashCanonicalValue, sha256Digest, type KnowledgeReferenceSource } from "../contracts/index.ts";

// Reference identity and origin are separate from content deduplication in AE-35.
// A reused ID with incompatible provenance cannot be resolved by ranking the first entry.
export function checkedReferences(input: readonly KnowledgeReferenceSource[], prior = new Map<string,string>()) {
  const versions = new Map<string,string>();
  const blocked = new Set<string>();
  const notes: string[] = [];
  let drift = false;
  for (const ref of input) {
    const id = ref.referenceId;
    if (!id || !ref.extensionId || typeof ref.content!=="string" || !ref.content.trim() || sha256Digest(ref.content) !== ref.contentHash) {
      blocked.add(id);
      notes.push("Reference integrity check failed for " + id);
      continue;
    }
    const fingerprint = hashCanonicalValue([ref.extensionId, ref.extensionType, ref.extensionVersion,
      ref.sourceId, ref.sourceRevision, ref.contentHash, ref.title, ref.licence, ref.limitations ?? []]);
    const old = versions.get(id);
    if (old && old !== fingerprint) {
      blocked.add(id);
      notes.push("Reference identity conflict for " + id);
    }
    if (prior.has(id) && prior.get(id) !== fingerprint) drift = true;
    versions.set(id, fingerprint);
  }
  for (const id of blocked) {
    versions.delete(id);
    if (prior.has(id)) drift = true;
  }
  return { documents:input.filter(r => !blocked.has(r.referenceId)), notes, versions, drift };
}
