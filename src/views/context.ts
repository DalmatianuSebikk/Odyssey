import type { ContextProvenanceRecord, UsageRecord } from "../contracts/index.ts";

// Never return raw provider telemetry or evidence bodies in the report.
export function describeUsage(usage: readonly UsageRecord[]) {
  return usage.filter(u => u.operation.startsWith("hal.") || u.operation.startsWith("sal.")).map(u => {
    const { overlapSemantics, ...tokens } = u.providerTokens;
    const partial = u.telemetry?.usagePartial === true;
    const reported = Object.entries(tokens).filter(([, n]) => n !== null);
    return {
      usageId: u.usageId, operation: u.operation, model: u.modelIdentity, overlapSemantics,
      exact: partial ? {} : Object.fromEntries(reported),
      partial: partial ? Object.fromEntries(reported) : {},
      unavailable: Object.entries(tokens).filter(([, n]) => n === null).map(([field]) => field),
      estimated: { input: u.estimatedInputUnits, output: u.estimatedOutputUnits },
    };
  });
}

/** Older snapshots can retain exclusions even when they predate utility scoring. */
export function selectionDetails(s: ContextProvenanceRecord) {
  return {
    history: s.historicalSelection?.included ?? [], excludedOutcomes: s.historicalSelection?.excludedOutcomeCount ?? 0,
    references: s.knowledgeSelection?.included ?? [],
    exclusions: [...(s.historicalSelection?.omitted ?? []), ...(s.knowledgeSelection?.omitted ?? []),
      ...(s.reasoningSelection?.omitted ?? [])],
    dependencySummary: s.dependencySummary ?? null,
  };
}

export function describeContexts(...snapshots: (ContextProvenanceRecord | null | undefined)[]) {
  return snapshots.flatMap(s => {
    if (!s?.utility) return [];
    const originals = new Map(s.manifest.map(e => [e.evidenceId, e]));
    return [{
      consumer: s.consumer ?? "hal", snapshotId: s.snapshotId, layers: s.utility.layers,
      evidence: s.utility.evidence.map(e => ({ ...e, source: originals.get(e.id)?.sourceId ??
        s.omissions.find(o => o.evidenceId === e.id)?.sourceId, hash: originals.get(e.id)?.contentHash })),
      ...selectionDetails(s),
    }];
  });
}

export function usageLine(row: ReturnType<typeof describeUsage>[number]) {
  const values = (obj: Record<string, unknown>) => Object.entries(obj)
    .map(([k, v]) => k + "=" + (v ?? "unavailable")).join(", ") || "none";
  return [row.operation, "exact tokens " + values(row.exact),
    ...(Object.keys(row.partial).length ? ["partial tokens " + values(row.partial)] : []),
    "unavailable " + (row.unavailable.join(", ") || "none"), "estimated units " + values(row.estimated)].join(" · ");
}
