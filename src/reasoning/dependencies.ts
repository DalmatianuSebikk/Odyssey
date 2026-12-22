/**
 * Evidence dependency derivation (M3.1E).
 *
 * Determines, deterministically and without writing anything, which pairs of reasoning records
 * of one mission share provenance. A relationship is reported for objectively established facts
 * only: an explicitly declared derivation, an identical canonical observation, an identical
 * mathematical input identity, a shared derivation ancestor, shared originating evidence, or an
 * identical algorithm identity and version.
 *
 * Every relationship describes PROVENANCE OVERLAP. It is not statistical dependence: different
 * artifacts do not establish independence, and shared provenance does not establish correlation.
 * No correlation coefficient, likelihood ratio or probability is derived. The statistical
 * dependence between any two records is unknown and is reported as such.
 *
 * This is a bounded pairwise derivation over a linear record listing, not a graph engine.
 */

import type { DependencySummaryInput } from "../contracts/index.ts";
import {
  RECORD_KIND_TO_NODE_KIND,
  getReasoningNodeId,
  hashCanonicalValue,
  upstreamDerivationRefs,
  type EvidenceReference,
  type FoundationalReasoningRecord,
  type ReasoningNodeKind,
} from "../contracts/index.ts";

export type EvidenceDependencyKind =
  | "declared"
  | "identical-mathematical-input"
  | "identical-observation"
  | "shared-derivation-ancestor"
  | "shared-originating-evidence"
  | "identical-algorithm";

/** A reasoning record named by kind and node id. */
export interface EvidenceDependencyNode {
  readonly nodeKind: ReasoningNodeKind;
  readonly nodeId: string;
}

/** One objectively established relationship between two records of the same mission. */
export interface EvidenceDependency {
  readonly kind: EvidenceDependencyKind;
  readonly left: EvidenceDependencyNode;
  readonly right: EvidenceDependencyNode;
  /** What the two records share (node ids, evidence ids, an algorithm label, an input digest). */
  readonly shared: readonly string[];
  readonly basis: string;
  readonly statisticalDependence: "unknown";
}

export interface EvidenceDependencyReport {
  readonly missionId: string;
  readonly recordsConsidered: number;
  readonly recordsIgnored: number;
  readonly pairsConsidered: number;
  readonly matchedPairs: number;
  readonly dependencies: readonly EvidenceDependency[];
  readonly truncated: boolean;
  readonly note: string;
}

/** Records beyond this bound are not compared. */
export const MAX_DEPENDENCY_RECORDS = 500;
/** Relationships beyond this bound are not reported. */
export const MAX_DEPENDENCIES = 500;

export const DEPENDENCY_NOTE =
  "Provenance overlap only. Statistical dependence between any two records is unknown: different " +
  "artifacts do not establish independence, and shared provenance does not establish correlation. " +
  "No coefficient, likelihood ratio or probability is derived.";

const KIND_ORDER: readonly EvidenceDependencyKind[] = [
  "declared",
  "identical-mathematical-input",
  "identical-observation",
  "shared-derivation-ancestor",
  "shared-originating-evidence",
  "identical-algorithm",
];

interface RecordDigest {
  readonly node: EvidenceDependencyNode;
  readonly upstream: ReadonlyMap<string, string>;
  readonly evidence: readonly string[];
  readonly observationKey: string | null;
  readonly algorithm: string | null;
  readonly inputDigest: string | null;
}

function evidenceIds(refs: readonly EvidenceReference[]): string[] {
  return [...new Set(refs.map((ref) => ref.evidenceId))].sort();
}

/** Canonical identity of an observation: what was observed, not where or when it was recorded. */
export function canonicalObservationKey(record: FoundationalReasoningRecord): string | null {
  if (record.kind !== "observation") {
    return null;
  }
  return hashCanonicalValue([
    record.domainId,
    record.propositionKey,
    record.statement,
    record.basis,
    record.observedValue,
    record.unit,
    [...record.evidenceRefs]
      .map((ref) => [ref.evidenceId, ref.contentHash, ref.locator] as const)
      .sort((left, right) => left.join("|").localeCompare(right.join("|"))),
    record.synthetic,
    record.limitations,
  ]);
}

function algorithmLabel(record: FoundationalReasoningRecord): string | null {
  if (record.kind === "heuristic-evaluation") {
    return `${record.heuristicId}@${record.heuristicVersion}`;
  }
  if (record.kind === "reasoning-result") {
    return `${record.algorithm.algorithmId}@${record.algorithm.version}`;
  }
  return null;
}

function digest(record: FoundationalReasoningRecord): RecordDigest {
  return {
    node: { nodeKind: RECORD_KIND_TO_NODE_KIND[record.kind], nodeId: getReasoningNodeId(record) },
    upstream: new Map(upstreamDerivationRefs(record).map((ref) => [ref.nodeId, ref.relation] as const)),
    evidence: evidenceIds(record.evidenceRefs),
    observationKey: canonicalObservationKey(record),
    algorithm: algorithmLabel(record),
    inputDigest: record.kind === "reasoning-result" ? record.computationalMetadata.inputDigest : null,
  };
}

function dependency(
  kind: EvidenceDependencyKind,
  left: RecordDigest,
  right: RecordDigest,
  shared: readonly string[],
  basis: string,
): EvidenceDependency {
  return {
    kind,
    left: left.node,
    right: right.node,
    shared,
    basis,
    statisticalDependence: "unknown",
  };
}

function classify(left: RecordDigest, right: RecordDigest): EvidenceDependency | null {
  const leftDeclared = left.upstream.get(right.node.nodeId);
  const rightDeclared = right.upstream.get(left.node.nodeId);
  if (leftDeclared !== undefined || rightDeclared !== undefined) {
    const [from, to, relation] =
      leftDeclared !== undefined ? [left, right, leftDeclared] : [right, left, rightDeclared ?? ""];
    return dependency(
      "declared",
      from,
      to,
      [to.node.nodeId],
      `${from.node.nodeKind} ${from.node.nodeId} declares the ${to.node.nodeKind} ${to.node.nodeId} as upstream (${relation}).`,
    );
  }
  if (
    left.inputDigest !== null &&
    left.inputDigest === right.inputDigest &&
    left.algorithm !== null &&
    left.algorithm === right.algorithm
  ) {
    return dependency(
      "identical-mathematical-input",
      left,
      right,
      [`${left.algorithm} input ${left.inputDigest}`],
      `Both are results of ${left.algorithm} over an identical mathematical input (digest ${left.inputDigest}).`,
    );
  }
  if (left.observationKey !== null && left.observationKey === right.observationKey) {
    return dependency(
      "identical-observation",
      left,
      right,
      [left.observationKey],
      "Identical canonical observation: same proposition, statement, value and evidence references, recorded separately.",
    );
  }
  const ancestors = [...left.upstream.keys()].filter((id) => right.upstream.has(id)).sort();
  if (ancestors.length > 0) {
    return dependency(
      "shared-derivation-ancestor",
      left,
      right,
      ancestors,
      `Both declare the same upstream record(s): ${ancestors.join(", ")}.`,
    );
  }
  const evidence = left.evidence.filter((id) => right.evidence.includes(id));
  if (evidence.length > 0) {
    return dependency(
      "shared-originating-evidence",
      left,
      right,
      evidence,
      `Both cite the same originating evidence: ${evidence.join(", ")}.`,
    );
  }
  if (left.algorithm !== null && left.algorithm === right.algorithm) {
    return dependency(
      "identical-algorithm",
      left,
      right,
      [left.algorithm],
      `Both are results of the same algorithm identity and version (${left.algorithm}); their inputs differ.`,
    );
  }
  return null;
}

/**
 * Derives the evidence dependencies among the reasoning records of one mission. Pure and bounded:
 * at most `MAX_DEPENDENCY_RECORDS` records are compared pairwise and at most `MAX_DEPENDENCIES`
 * relationships are reported; anything beyond is counted and flagged, never hidden.
 */
export function deriveEvidenceDependencies(
  missionId: string,
  records: readonly FoundationalReasoningRecord[],
): EvidenceDependencyReport {
  const ordered = [...records]
    .filter((record) => record.missionId === missionId)
    .sort((left, right) => getReasoningNodeId(left).localeCompare(getReasoningNodeId(right)));
  const considered = ordered.slice(0, MAX_DEPENDENCY_RECORDS);
  const digests = considered.map(digest);
  const matched: EvidenceDependency[] = [];
  let pairsConsidered = 0;
  for (let left = 0; left < digests.length; left += 1) {
    for (let right = left + 1; right < digests.length; right += 1) {
      pairsConsidered += 1;
      const found = classify(digests[left]!, digests[right]!);
      if (found !== null) {
        matched.push(found);
      }
    }
  }
  matched.sort(
    (left, right) =>
      KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind) ||
      left.left.nodeId.localeCompare(right.left.nodeId) ||
      left.right.nodeId.localeCompare(right.right.nodeId),
  );
  return {
    missionId,
    recordsConsidered: considered.length,
    recordsIgnored: ordered.length - considered.length,
    pairsConsidered,
    matchedPairs: matched.length,
    dependencies: matched.slice(0, MAX_DEPENDENCIES),
    truncated: ordered.length > considered.length || matched.length > MAX_DEPENDENCIES,
    note: DEPENDENCY_NOTE,
  };
}

/** Relationship examples carried into a model context; the full pair list is never rendered. */
export const DEPENDENCY_SUMMARY_MAX_EXAMPLES = 12;

export interface EvidenceDependencySummary {
  readonly missionId: string;
  /** Evidence ids sharing an identical content hash, one group per hash (duplicate evidence). */
  readonly duplicateEvidence: readonly (readonly string[])[];
  /** Evidence ids sharing one source artifact, one group per source id (shared source). */
  readonly sharedSourceEvidence: readonly (readonly string[])[];
  /** Established relationships between records, counted by kind (shared measurement provenance). */
  readonly dependencyKinds: Readonly<Record<string, number>>;
  /** Bounded examples of the relationships above, as reasoning node ids. */
  readonly examples: readonly {
    readonly kind: EvidenceDependencyKind;
    readonly left: string;
    readonly right: string;
  }[];
  readonly recordsConsidered: number;
  readonly pairsConsidered: number;
  readonly matchedPairs: number;
  /** Compared pairs without an established relationship: their dependence is UNKNOWN, not independence. */
  readonly unlistedPairs: number;
  readonly truncated: boolean;
  readonly note: string;
}

/**
 * Condense a dependency report into a short, attributable summary (M3.2B-3).
 * The pairwise graph is never rendered into a model context; only counts, bounded
 * examples and evidence-level groupings are. The semantics are unchanged: this is
 * provenance overlap, and no probability may be derived from it.
 */
export function summarizeEvidenceDependencies(params: {
  readonly evidence: readonly {
    readonly evidenceId: string;
    readonly contentHash: string;
    readonly sourceId: string;
  }[];
  readonly report: EvidenceDependencyReport;
  readonly maxExamples?: number;
}): DependencySummaryInput {
  const maxExamples = params.maxExamples ?? DEPENDENCY_SUMMARY_MAX_EXAMPLES;
  const groupBy = (keyOf: (item: (typeof params.evidence)[number]) => string): (readonly string[])[] => {
    const groups = new Map<string, string[]>();
    for (const item of params.evidence) {
      const key = keyOf(item);
      const group = groups.get(key);
      if (group === undefined) groups.set(key, [item.evidenceId]);
      else group.push(item.evidenceId);
    }
    return [...groups.values()].filter((group) => group.length > 1).map((group) => [...group].sort());
  };
  const dependencyKinds: Record<string, number> = {};
  for (const dependency of params.report.dependencies) {
    dependencyKinds[dependency.kind] = (dependencyKinds[dependency.kind] ?? 0) + 1;
  }
  const summary: EvidenceDependencySummary = {
    missionId: params.report.missionId,
    duplicateEvidence: groupBy((item) => item.contentHash),
    sharedSourceEvidence: groupBy((item) => item.sourceId),
    dependencyKinds,
    examples: params.report.dependencies
      .slice(0, maxExamples)
      .map((dependency) => ({ kind: dependency.kind, left: dependency.left.nodeId, right: dependency.right.nodeId })),
    recordsConsidered: params.report.recordsConsidered,
    pairsConsidered: params.report.pairsConsidered,
    matchedPairs: params.report.matchedPairs,
    unlistedPairs: Math.max(0, params.report.pairsConsidered - params.report.matchedPairs),
    truncated: params.report.truncated || params.report.dependencies.length > maxExamples,
    note: DEPENDENCY_NOTE,
  };
  return {
    summary,
    truncated: summary.truncated,
    matchedPairs: params.report.matchedPairs,
    recordsConsidered: params.report.recordsConsidered,
    dependencyKinds,
  };
}
