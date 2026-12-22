import {
  getReasoningNodeId, RECORD_KIND_TO_NODE_KIND, upstreamDerivationRefs,
  type EvidenceReference, type FoundationalReasoningRecord,
} from "../contracts/index.ts";
import type { MonolithStore } from "../monolith/index.ts";

export type MissionSnapshot = NonNullable<ReturnType<MonolithStore["getMissionBriefSource"]>>;
type Acquisition = MissionSnapshot["acquisitions"][number];

/** Resolve the active support graph. A revision edge is chronology, not inherited support. */
export function missionDependencies(snapshot: MissionSnapshot, now: number) {
  const sources = new Map<string, Acquisition[]>();
  const nodes = new Map<string, FoundationalReasoningRecord>();
  const replaced = new Map<string, Set<string>>();
  const conflicts = new Set<string>();
  const add = (source: string, id: string) => {
    const ids = replaced.get(source) ?? new Set<string>();
    ids.add(id);
    replaced.set(source, ids);
  };
  for (const a of snapshot.acquisitions) {
    const rows = sources.get(a.evidenceId) ?? [];
    rows.push(a);
    sources.set(a.evidenceId, rows);
    for (const relation of a.relationships) {
      if (relation.kind === "supersedes") add(relation.targetSourceId, a.evidenceId);
      if (relation.kind === "conflicts-with") {
        conflicts.add(a.sourceId);
        conflicts.add(relation.targetSourceId);
      }
    }
  }
  for (const record of snapshot.records) {
    nodes.set(RECORD_KIND_TO_NODE_KIND[record.kind] + ":" + getReasoningNodeId(record), record);
  }
  return function inspect(
    root: FoundationalReasoningRecord | null, refs: readonly EvidenceReference[], runId: string,
    maxAgeDays: number | null,
  ) {
    const visited = new Set<string>();
    const evidence = new Set<string>();
    const origins = new Set<string>();
    const invalidatedBy = new Set<string>();
    const pending = root ? [root] : [];
    const queue = refs.map(ref => ({ id: ref.evidenceId, runId, ref: ref as EvidenceReference | null }));
    let unresolved = false, overlap = false, conflict = false, expired = false, undated = false;
    while (pending.length) {
      const row = pending.pop()!;
      const key = RECORD_KIND_TO_NODE_KIND[row.kind] + ":" + getReasoningNodeId(row);
      if (visited.has(key)) continue;
      visited.add(key);
      for (const ref of row.evidenceRefs) queue.push({ id: ref.evidenceId, runId: row.runId, ref });
      for (const ref of upstreamDerivationRefs(row)) {
        if (ref.relation === "revises" || (row.kind === "assessment-revision" && ref.nodeKind === "hypothesis")) continue;
        if (ref.nodeKind === "evidence") {
          if (!row.evidenceRefs.some(e => e.evidenceId === ref.nodeId)) queue.push({ id: ref.nodeId, runId: row.runId, ref: null });
          continue;
        }
        const parent = nodes.get(ref.nodeKind + ":" + ref.nodeId);
        if (!parent) unresolved = true;
        else pending.push(parent);
      }
    }
    const seen = new Set<Acquisition>();
    const ancestors = new Set<string>();
    while (queue.length) {
      const item = queue.pop()!;
      const rows = sources.get(item.id) ?? [];
      const scoped = rows.filter(r => r.runId === item.runId);
      const matches = (scoped.length ? scoped : rows).filter(a => !item.ref ||
        (a.contentHash === item.ref.contentHash && (!item.ref.sourceId || item.ref.sourceId === a.sourceId)));
      if (!matches.length) unresolved = true;
      if (matches.length > 1 && new Set(matches.map(a => JSON.stringify([a.sourceId, a.capturedAt, a.derivationLinks]))).size > 1) {
        unresolved = true;
      }
      for (const a of matches) {
        if (seen.has(a)) continue;
        seen.add(a);
        evidence.add(a.evidenceId);
        if (origins.has(a.sourceId)) overlap = true;
        origins.add(a.sourceId);
        if (conflicts.has(a.sourceId)) conflict = true;
        for (const id of replaced.get(a.sourceId) ?? []) if (id !== a.evidenceId) invalidatedBy.add(id);
        const captured = Date.parse(a.capturedAt ?? "");
        if (!Number.isFinite(captured) || captured > now) undated = true;
        else if (maxAgeDays !== null && now - captured > maxAgeDays * 86400000) expired = true;
        for (const id of a.derivationLinks) {
          if (ancestors.has(id) || evidence.has(id) || queue.some(row => row.id === id)) overlap = true;
          ancestors.add(id);
          queue.push({ id, runId: a.runId, ref: null });
        }
      }
    }
    const freshness = expired ? "expired" : undated || !evidence.size ? "unknown" :
      maxAgeDays === null ? "no-policy" : "within-policy";
    return {
      evidenceIds: [...evidence].sort(), upstream: [...visited].sort(), invalidatedBy: [...invalidatedBy].sort(),
      unresolved, conflict, freshness, maxAgeDays,
      independence: overlap ? "overlap" : "unestablished",
      requiresReview: unresolved || conflict || expired || invalidatedBy.size > 0 || (maxAgeDays !== null && freshness === "unknown"),
    };
  };
}
