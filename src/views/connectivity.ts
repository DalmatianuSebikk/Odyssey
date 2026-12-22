/**
 * Connectivity workspace read model (M3.2B-2 §2, §14, §15).
 *
 * Every edge is derived from a persisted runtime record or from a registry/manifest
 * declaration. Nothing is inferred from imports, tests or UI. The model exists to make
 * the difference between "declared" and "observed" inspectable; it is not a graph
 * reasoning engine and it never claims what a model did with the context it received.
 */
import type {
  AuditRecord,
  ContextProvenanceRecord,
  ExtensionLockEntry,
  ExtensionType,
  FoundationalReasoningRecord,
  IsoTimestamp,
} from "../contracts/index.ts";
import type { StaticDomainRegistry } from "../discovery/index.ts";
import type { MonolithStore } from "../monolith/store.ts";
import type { HeuristicRegistry } from "../reasoning/heuristic/registry.ts";
import { MAX_CALCULATIONS_PER_REQUEST } from "../harness/calculation-workflow.ts";
import { projectAssessmentMcpParticipation, projectAssessmentProfileParticipation } from "./participation.ts";
import { lifecycleState, resolveEffectiveReview } from "../extensions/review.ts";

export type ConnectivityEdgeState =
  | "declared"
  | "available"
  | "observed"
  | "disabled"
  | "failed"
  | "planned"
  | "disconnected";

export type ConnectivityPerspective =
  | "architecture"
  | "extension-dependencies"
  | "runtime-participation"
  | "context-composition"
  | "provenance";

export const CONNECTIVITY_PERSPECTIVES: readonly ConnectivityPerspective[] = [
  "architecture",
  "extension-dependencies",
  "runtime-participation",
  "context-composition",
  "provenance",
];

export const CONNECTIVITY_EDGE_LEGEND: readonly { readonly state: ConnectivityEdgeState; readonly meaning: string }[] = [
  { state: "declared", meaning: "Stated by architecture, registry or manifest. No runtime record shows the interaction." },
  { state: "available", meaning: "Both ends exist and are ready (persisted result, verified extension) but no observed use in scope." },
  { state: "observed", meaning: "A persisted runtime record shows the interaction happened (participation audit, compiled snapshot, produced record, MCP read audit)." },
  { state: "disabled", meaning: "Intentionally switched off: extension not enabled, dependency disabled, capability not granted." },
  { state: "failed", meaning: "A runtime record shows the interaction failed (provider error, informational source failure, incompatibility)." },
  { state: "planned", meaning: "Designed in the roadmap; not implemented." },
  { state: "disconnected", meaning: "Implemented on one or both sides with no path connecting them. An audit finding, not a bug claim." },
];

export type ConnectivityNodeKind =
  | "subsystem"
  | "capability"
  | "extension"
  | "section"
  | "evidence"
  | "context"
  | "record"
  | "ledger";

export type ConnectivityNodeState = "active" | "registered" | "installed-enabled" | "installed-disabled" | "installed-incompatible" | "not-implemented";

export interface ConnectivityNode {
  readonly id: string;
  readonly kind: ConnectivityNodeKind;
  readonly label: string;
  /** Component filter key (subsystem or extension type). */
  readonly subsystem: string;
  readonly version: string | null;
  readonly state: ConnectivityNodeState;
  readonly detail: Readonly<Record<string, string | number | boolean | null>>;
}

export interface ConnectivityEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly state: ConnectivityEdgeState;
  readonly perspectives: readonly ConnectivityPerspective[];
  readonly evidenceKind: "declared" | "runtime-record";
  readonly missionId: string | null;
  readonly runId: string | null;
  readonly reason: string | null;
  /** Ids of the records that justify the edge (audit ids, snapshot ids, result ids). */
  readonly recordRefs: readonly string[];
  readonly units: number | null;
}

export interface ConnectivityFilters {
  readonly missionId?: string | null;
  readonly runId?: string | null;
  readonly component?: string | null;
  readonly extensionType?: ExtensionType | null;
  readonly state?: ConnectivityEdgeState | null;
}

export interface IntegrationAcceptanceRow {
  readonly capability: string;
  readonly implemented: boolean;
  readonly registered: "yes" | "no" | "n/a";
  readonly runtimeConsumer: string;
  readonly persisted: string;
  /** Observed edges in scope that reach a compiled context from this capability class. */
  readonly observedInContext: number;
  readonly participationRecorded: boolean;
  readonly empiricallyEvaluated: boolean;
  readonly note: string;
}

export interface ConnectivityReport {
  readonly generatedAt: IsoTimestamp;
  readonly scope: { readonly missionId: string | null; readonly runId: string | null; readonly runsInScope: number };
  readonly perspectives: readonly ConnectivityPerspective[];
  readonly legend: readonly { readonly state: ConnectivityEdgeState; readonly meaning: string }[];
  readonly nodes: readonly ConnectivityNode[];
  readonly edges: readonly ConnectivityEdge[];
  readonly counts: Readonly<Record<ConnectivityEdgeState, number>>;
  readonly acceptance: readonly IntegrationAcceptanceRow[];
  readonly limitations: readonly string[];
  readonly assessmentProfiles?: readonly { runId: string; lifecycle: NonNullable<ReturnType<typeof projectAssessmentProfileParticipation>> }[];
  readonly assessmentMcp?: readonly { runId: string; lifecycle: ReturnType<typeof projectAssessmentMcpParticipation> }[];
  readonly assessmentCognition?: readonly { runId: string; hypotheses: number; revisions: number; decisions: number; halContexts: number; salContexts: number; outcomes: number }[];
}

export interface ConnectivityReportOptions {
  readonly store: MonolithStore;
  readonly domains?: StaticDomainRegistry | null;
  readonly heuristicRegistry?: HeuristicRegistry | null;
  readonly extensions?: readonly ExtensionLockEntry[] | null;
  readonly filters?: ConnectivityFilters;
  readonly now?: () => IsoTimestamp;
}

const SUBSYSTEMS: readonly { readonly id: string; readonly label: string }[] = [
  { id: "subsystem:discovery", label: "DISCOVERY (domain capabilities)" },
  { id: "subsystem:ae35", label: "AE-35 (context compiler)" },
  { id: "subsystem:hal", label: "HAL (assessment)" },
  { id: "subsystem:sal", label: "SAL (independent review)" },
  { id: "subsystem:chandra", label: "CHANDRA (authorization)" },
  { id: "subsystem:monolith", label: "MONOLITH (persistence)" },
  { id: "subsystem:harness", label: "Harness (run pipeline)" },
  { id: "subsystem:cognition", label: "Cognition (read models / web)" },
  { id: "subsystem:knowledge", label: "Knowledge (reference selection)" },
];

class GraphBuilder {
  readonly nodes = new Map<string, ConnectivityNode>();
  readonly edges = new Map<string, ConnectivityEdge>();
  private readonly upgradeRank: Readonly<Record<ConnectivityEdgeState, number>> = {
    observed: 6,
    failed: 5,
    disabled: 4,
    available: 3,
    declared: 2,
    planned: 1,
    disconnected: 0,
  };

  node(node: ConnectivityNode): string {
    const existing = this.nodes.get(node.id);
    if (existing === undefined) {
      this.nodes.set(node.id, node);
      return node.id;
    }
    this.nodes.set(node.id, { ...existing, ...node, detail: { ...existing.detail, ...node.detail } });
    return node.id;
  }

  /**
   * Add an edge. A later runtime observation of the same declared edge upgrades it rather
   * than duplicating it, so a declared connection becomes visibly observed once a run
   * actually exercises it. Record references accumulate.
   */
  edge(edge: ConnectivityEdge): void {
    const existing = this.edges.get(edge.id);
    if (existing === undefined) {
      this.edges.set(edge.id, edge);
      return;
    }
    const keepExisting = this.upgradeRank[existing.state] > this.upgradeRank[edge.state];
    const winner = keepExisting ? existing : edge;
    const recordRefs = [...new Set([...existing.recordRefs, ...edge.recordRefs])];
    const perspectives = [...new Set([...existing.perspectives, ...edge.perspectives])];
    this.edges.set(edge.id, {
      ...winner,
      perspectives,
      recordRefs,
      evidenceKind: winner.evidenceKind === "runtime-record" || recordRefs.length > 0 ? winner.evidenceKind : existing.evidenceKind,
      missionId: winner.missionId ?? existing.missionId,
      runId: winner.runId ?? existing.runId,
      units: winner.units ?? existing.units,
    });
  }
}

type RuntimeReasoningRecord = Extract<
  FoundationalReasoningRecord,
  { kind: "observation" | "normalized-feature" | "heuristic-evaluation" | "reasoning-result" }
>;

function isRuntimeReasoningRecord(record: FoundationalReasoningRecord): record is RuntimeReasoningRecord {
  return record.kind === "observation" || record.kind === "normalized-feature" || record.kind === "heuristic-evaluation" || record.kind === "reasoning-result";
}

function nodeIdOf(record: RuntimeReasoningRecord): string {
  switch (record.kind) {
    case "observation":
      return `record:${record.observationId}`;
    case "normalized-feature":
      return `record:${record.featureId}`;
    case "heuristic-evaluation":
      return `record:${record.evaluationId}`;
    case "reasoning-result":
      return `record:${record.resultId}`;
  }
}

function producerSourceOf(record: RuntimeReasoningRecord): string {
  if (record.kind === "reasoning-result") return `math:${record.algorithm.algorithmId}@${record.algorithm.version}`;
  if (record.kind === "heuristic-evaluation") return `heuristic:${record.heuristicId}@${record.heuristicVersion}`;
  return record.kind === "observation" ? "subsystem:discovery" : "subsystem:harness";
}

function metadataString(audit: AuditRecord, key: string): string | null {
  const value = audit.metadata[key];
  return typeof value === "string" ? value : null;
}

function metadataNumber(audit: AuditRecord, key: string): number {
  const value = audit.metadata[key];
  return typeof value === "number" ? value : 0;
}

function auditParticipationConsumer(audit: AuditRecord): "hal" | "sal" | null {
  if (audit.action === "context-participation:hal") return "hal";
  if (audit.action === "context-participation:sal") return "sal";
  return null;
}

export function buildConnectivityReport(options: ConnectivityReportOptions): ConnectivityReport {
  const { store } = options;
  const now = options.now ?? (() => new Date().toISOString());
  const filters = options.filters ?? {};
  const domains = options.domains ?? null;
  const registry = options.heuristicRegistry ?? null;
  const extensions = options.extensions ?? null;
  const graph = new GraphBuilder();

  for (const subsystem of SUBSYSTEMS) {
    graph.node({ id: subsystem.id, kind: "subsystem", label: subsystem.label, subsystem: subsystem.id.slice("subsystem:".length), version: null, state: "active", detail: {} });
  }

  // ---- Architecture perspective: declared edges, mission independent -------------------
  const declared = (from: string, to: string, label: string, reason: string | null = null, state: ConnectivityEdgeState = "declared") =>
    graph.edge({
      id: `decl:${from}>${to}:${label}`,
      from,
      to,
      label,
      state,
      perspectives: ["architecture"],
      evidenceKind: "declared",
      missionId: null,
      runId: null,
      reason,
      recordRefs: [],
      units: null,
    });

  declared("subsystem:discovery", "subsystem:harness", "evidence records");
  declared("subsystem:harness", "subsystem:ae35", "compileContext");
  declared("subsystem:ae35", "subsystem:hal", "compiled context");
  declared("subsystem:ae35", "subsystem:sal", "compiled context");
  declared("subsystem:hal", "subsystem:chandra", "provider egress gate");
  declared("subsystem:sal", "subsystem:chandra", "capability + egress gate");
  declared("subsystem:harness", "subsystem:monolith", "records");
  declared("subsystem:knowledge", "subsystem:ae35", "ranked references", "No runtime record in scope yet.");
  declared("subsystem:monolith", "subsystem:cognition", "read models");
  declared("subsystem:sal", "subsystem:cognition", "SAL Review view", "Roadmap: SAL Review view not implemented.", "planned");

  // Math primitives and statistical operations held by the registry.
  const primitivesConsumedByHeuristic = new Set<string>();
  const heuristicsOfProducer = new Map<string, { producerId: string; domainId: string }>();
  const maturityByHeuristic = new Map<string, string>();
  if (domains !== null) {
    for (const capability of domains.listCapabilities()) {
      const producer = capability.reasoningProducer;
      if (producer === undefined) continue;
      for (const knowledge of producer.knowledge) maturityByHeuristic.set(`${knowledge.heuristicId}@${knowledge.version}`, knowledge.maturity.status);
    }
  }
  if (registry !== null) {
    for (const ref of registry.list()) {
      const registered = registry.resolve(ref);
      if (registered === null) continue;
      const heuristicId = `heuristic:${ref.heuristicId}@${ref.version}`;
      const producer = heuristicsOfProducer.get(heuristicId);
      graph.node({
        id: heuristicId,
        kind: "capability",
        label: `${ref.heuristicId}@${ref.version}`,
        subsystem: "reasoning",
        version: ref.version,
        state: "registered",
        detail: {
          kind: registered.heuristic.kind,
          evaluationMode: registered.heuristic.evaluationMode,
          maturity: maturityByHeuristic.get(`${ref.heuristicId}@${ref.version}`) ?? "undeclared",
          producer: producer?.producerId ?? "demo-or-unassigned",
          domain: producer?.domainId ?? null,
        },
      });
      for (const dependency of registered.heuristic.dependencies) {
        if (dependency.kind === "math-primitive") {
          primitivesConsumedByHeuristic.add(`${dependency.algorithmId}@${dependency.version}`);
          declared(heuristicId, `math:${dependency.algorithmId}@${dependency.version}`, "declares dependency");
        } else {
          declared(heuristicId, `heuristic:${dependency.heuristicId}@${dependency.version}`, "composed of");
        }
      }
    }
    // The operator calculation interface (M3.2B-3): the one runtime path that computes a
    // registered operation without a domain heuristic. Declared here; observed edges come only
    // from persisted calculation-request audits of runs in scope.
    graph.node({
      id: "cap:math-calculation-interface",
      kind: "capability",
      label: "Operator calculation interface (bounded generic calculations)",
      subsystem: "math",
      version: "m3.2b-3",
      state: "registered",
      detail: {
        invokedBy: "operator request only",
        maxCalculationsPerRequest: MAX_CALCULATIONS_PER_REQUEST,
        statisticalParameterOrigin: "required (operator-supplied); results stay experimental",
      },
    });
    declared(
      "subsystem:harness",
      "cap:math-calculation-interface",
      "explicit calculation request",
      "Only an explicit operator request names an operation. No heuristic, model or tool call invokes calculations; the registry resolves the implementation identity.",
    );
    declared("cap:math-calculation-interface", "subsystem:chandra", "record-set validation");
    declared(
      "cap:math-calculation-interface",
      "subsystem:monolith",
      "reasoning records of the run",
      "Results are run-scoped records: they enter a model context only when the calculation is requested for that run.",
    );
    for (const identity of registry.listMathPrimitives()) {
      const id = `math:${identity.algorithmId}@${identity.version}`;
      const key = `${identity.algorithmId}@${identity.version}`;
      const consumed = primitivesConsumedByHeuristic.has(key);
      graph.node({ id, kind: "capability", label: `${identity.algorithmId}@${identity.version}`, subsystem: "math", version: identity.version, state: "registered", detail: { consumedByHeuristic: consumed, accessibleByCalculation: true } });
      declared(
        id,
        "subsystem:ae35",
        "validated result → context",
        consumed
          ? "Reachable through a registered heuristic; becomes observed when a run in scope persists a result of this primitive."
          : "No registered heuristic consumes this primitive. The operator calculation interface computes it on explicit request; the Cognition Mathematics demonstration calls it without persisting.",
        consumed ? "available" : "disconnected",
      );
      declared(
        id,
        "cap:math-calculation-interface",
        "resolvable by explicit request",
        "Registered identity an operator calculation request can name; becomes observed when a run in scope persists a result of it through the interface.",
        "available",
      );
    }
    for (const identity of registry.listStatisticalOperations()) {
      const id = `stat:${identity.algorithmId}@${identity.version}`;
      graph.node({
        id,
        kind: "capability",
        label: `${identity.algorithmId}@${identity.version}`,
        subsystem: "statistics",
        version: identity.version,
        state: "registered",
        detail: { evaluationMode: "experimental-probabilistic", accessibleByCalculation: true, parameterOriginRequired: true },
      });
      declared(id, "subsystem:cognition", "laboratory demonstration");
      declared(
        id,
        "cap:math-calculation-interface",
        "resolvable by explicit request (experimental)",
        "No mission producer calls statistical operations. An operator calculation request can name one only with an explicit parameter origin; the result stays experimental and is never calibrated.",
        "available",
      );
      declared(
        id,
        "subsystem:ae35",
        "validated result → context",
        "No producer path. A result reaches a context only when the operator requested the calculation for that run, and then as experimental data, never as an established probability.",
        "disconnected",
      );
    }
  }

  if (domains !== null) {
    for (const capability of domains.listCapabilities()) {
      const producer = capability.reasoningProducer;
      if (producer === undefined) continue;
      const producerId = `producer:${producer.producerId}`;
      graph.node({
        id: producerId,
        kind: "capability",
        label: producer.producerId,
        subsystem: "reasoning",
        version: capability.declaration.domainRevision,
        state: "registered",
        detail: { domain: capability.declaration.domainId, heuristics: producer.heuristics.length, knowledge: producer.knowledge.length },
      });
      for (const heuristic of producer.heuristics) {
        const heuristicId = `heuristic:${heuristic.definition.heuristicId}@${heuristic.definition.version}`;
        heuristicsOfProducer.set(heuristicId, { producerId: producer.producerId, domainId: capability.declaration.domainId });
        declared(producerId, heuristicId, "declares heuristic");
      }
      declared("subsystem:harness", producerId, "reasoning producer step");
      declared(producerId, "subsystem:monolith", "reasoning records");
    }
  }

  // Implemented capabilities without a runtime path into context: honest disconnections.
  graph.node({ id: "cap:evidence-dependency-derivation", kind: "capability", label: "Evidence dependency derivation", subsystem: "reasoning", version: null, state: "registered", detail: { milestone: "M3.1F" } });
  declared("cap:evidence-dependency-derivation", "subsystem:cognition", "derived at read time");
  declared(
    "cap:evidence-dependency-derivation",
    "subsystem:ae35",
    "summary → context",
    "A concise summary (provenance overlap, never statistical dependence) is compiled into HAL and SAL contexts when a context profile reserves a dependency allocation; legacy limits compile none.",
  );
  graph.node({ id: "ledger:knowledge-records", kind: "ledger", label: "Knowledge ledger (hypotheses, revisions, predictions, outcomes)", subsystem: "knowledge-ledger", version: null, state: "registered", detail: { milestone: "M3.2B" } });
  declared("ledger:knowledge-records", "subsystem:cognition", "Hypotheses / Learning views");
  declared(
    "ledger:knowledge-records",
    "subsystem:ae35",
    "historical context",
    "Bounded historical context of the SAME mission (interpretations with their original attribution, never evidence) is compiled when a context profile reserves a historical allocation; outcomes of the assessed question are withheld. Legacy limits compile none.",
  );

  // ---- Extension dependencies perspective ----------------------------------------------
  const extensionById = new Map<string, ExtensionLockEntry>();
  for (const entry of extensions ?? []) {
    extensionById.set(entry.extensionId, entry);
    const incompatible = entry.compatibility.status !== "compatible";
    // The review shown is the EFFECTIVE review (M3.2B-3): an operator decision bound to the installed manifest
    // hash, when one exists; otherwise the shipped review, except that operator-supplied content stays pending.
    const effective = resolveEffectiveReview(entry.manifest, entry.manifestHash, store.getExtensionReview(entry.extensionId));
    const integrityFailed = entry.compatibility.issues.some((issue) => issue.code.startsWith("content-") || issue.code === "untracked-content");
    graph.node({
      id: `extension:${entry.extensionId}`,
      kind: "extension",
      label: `${entry.extensionId}@${entry.version}`,
      subsystem: entry.type,
      version: entry.version,
      state: incompatible ? "installed-incompatible" : entry.activation === "enabled" ? "installed-enabled" : "installed-disabled",
      detail: {
        review: effective.status,
        reviewOrigin: effective.origin,
        declaredReview: entry.manifest.review.status,
        lifecycle: lifecycleState({ installed: true, activation: entry.activation, compatibility: entry.compatibility.status, review: effective.status, integrityFailed }),
        reviewInvalidatedByManifestChange: effective.invalidatedByManifestChange,
        licence: entry.manifest.source.licence.spdx,
        source: entry.manifest.source.repository ?? entry.manifest.source.kind,
        references: entry.manifest.references.length,
        issues: entry.compatibility.issues.map((issue) => issue.code).join(","),
      },
    });
    const target =
      entry.type === "mcp-server" ? "subsystem:knowledge" : entry.type === "plugin" || entry.type === "math-extension" ? "subsystem:ae35" : "subsystem:knowledge";
    graph.edge({
      id: `ext:${entry.extensionId}>${target}`,
      from: `extension:${entry.extensionId}`,
      to: target,
      label: entry.type === "mcp-server" ? "informational resources" : entry.type === "skill" || entry.type === "knowledge-pack" ? "references" : "bounded interface",
      state: incompatible ? "failed" : entry.activation === "enabled" ? "available" : "disabled",
      perspectives: ["architecture", "extension-dependencies"],
      evidenceKind: "declared",
      missionId: null,
      runId: null,
      reason: incompatible
        ? entry.compatibility.issues.map((issue) => `${issue.code}: ${issue.message}`).join("; ")
        : entry.activation === "enabled"
          ? "Enabled and compatible; becomes observed when a run in scope includes its content."
          : "Installed but not enabled.",
      recordRefs: [],
      units: null,
    });
  }
  for (const entry of extensions ?? []) {
    for (const dependency of entry.manifest.dependencies) {
      const installed = extensionById.get(dependency.extensionId);
      const state: ConnectivityEdgeState =
        installed === undefined
          ? "failed"
          : installed.compatibility.status !== "compatible" || installed.version !== dependency.version
            ? "failed"
            : installed.activation === "enabled" && entry.activation === "enabled"
              ? "available"
              : "disabled";
      graph.edge({
        id: `extdep:${entry.extensionId}>${dependency.extensionId}`,
        from: `extension:${entry.extensionId}`,
        to: `extension:${dependency.extensionId}`,
        label: `requires ${dependency.version}`,
        state,
        perspectives: ["extension-dependencies"],
        evidenceKind: "declared",
        missionId: null,
        runId: null,
        reason:
          installed === undefined
            ? "Dependency is not installed."
            : installed.version !== dependency.version
              ? `Installed ${installed.version}; manifest pins ${dependency.version}.`
              : installed.compatibility.status !== "compatible"
                ? installed.compatibility.issues.map((issue) => issue.code).join(",")
                : state === "disabled"
                  ? "Dependency or dependent is disabled."
                  : "Exact pin satisfied; verified at install.",
        recordRefs: [],
        units: null,
      });
    }
  }

  // ---- Runtime participation: derived only from persisted records ----------------------
  const runsInScope: { missionId: string; runId: string }[] = [];
  const missionFilter = filters.missionId ?? null;
  const runFilter = filters.runId ?? null;
  const missions = missionFilter === null ? [] : store.listMissions().filter((mission) => mission.missionId === missionFilter);
  if (missionFilter !== null) {
    for (const mission of missions) {
      for (const run of store.listRuns(mission.missionId)) {
        if (runFilter !== null && run.runId !== runFilter) continue;
        runsInScope.push({ missionId: mission.missionId, runId: run.runId });
      }
    }
  }

  const observedMathInContext = new Set<string>();
  const observedHeuristicInContext = new Set<string>();
  const observedKnowledgeInContext = new Set<string>();
  const observedInformationalInContext = new Set<string>();
  let observedSalContexts = 0;
  // Counted per snapshot and unit so that the two visits of a snapshot (once as a record, once per
  // consumer participation audit) never double-count the same observation.
  const observedSectionsInContext = new Set<string>();
  const observedHistoricalInContext = new Set<string>();
  const observedDependencySummariesInContext = new Set<string>();
  const observedStatisticalInContext = new Set<string>();
  // Results the operator calculation interface computed: in scope, inside a context, and
  // mentioned by name in a model output (a mention is not a correct interpretation).
  const calculatedInScope = new Set<string>();
  const calculatedInContext = new Set<string>();
  const calculatedReferenced = new Set<string>();
  const calculationBatchesInScope: string[] = [];
  /**
   * A reference-section node is shared by every compiled context (HAL or SAL, any run in scope) that
   * selected or omitted that section, so its "selected" flag is derived from all of them once every
   * scope has been visited, never from whichever context happened to be visited first.
   */
  const sectionSelection = new Map<string, { detail: Record<string, string | number | boolean | null>; selected: Set<string>; omitted: Set<string> }>();
  // Keyed by snapshot: one snapshot is visited twice (as a record and per participation audit) and
  // must count once.
  const countSectionUse = (nodeId: string, use: "selected" | "omitted", snapshotId: string): void => {
    const tracked = sectionSelection.get(nodeId);
    if (tracked === undefined) return;
    tracked[use].add(snapshotId);
  };
  const finalizeSectionNodes = (): void => {
    for (const tracked of sectionSelection.values()) {
      tracked.detail.selectedContexts = tracked.selected.size;
      tracked.detail.omittedFromContexts = tracked.omitted.size;
      tracked.detail.selected = tracked.selected.size > 0;
    }
  };
  // A reasoning result names its algorithm identity; statistical operations are separate
  // registry nodes (`stat:`) from deterministic primitives (`math:`).
  const statisticalIdentities = new Set((registry?.listStatisticalOperations() ?? []).map((identity) => `${identity.algorithmId}@${identity.version}`));
  const sourceOfAlgorithm = (algorithmId: string, version: string): string =>
    `${statisticalIdentities.has(`${algorithmId}@${version}`) ? "stat" : "math"}:${algorithmId}@${version}`;

  const assessmentProfiles: NonNullable<ConnectivityReport["assessmentProfiles"]>[number][] = [];
  const assessmentMcp: NonNullable<ConnectivityReport["assessmentMcp"]>[number][] = [];
  const assessmentCognition: NonNullable<ConnectivityReport["assessmentCognition"]>[number][] = [];
  for (const scope of runsInScope) {
    const { missionId, runId } = scope;
    const steps = store.engagements.listSteps(missionId, runId);
    const cognitive = steps.flatMap(step => step.cognitionParticipation ? [step.cognitionParticipation] : []);
    const engagementId = steps[0]?.engagementId;
    const engagement = engagementId ? store.engagements.currentEngagement(missionId, engagementId) : null;
    const assessmentRun = store.getRun(missionId, runId);
    if (engagement?.mcpManifestDigest && assessmentRun && engagementId) {
      assessmentMcp.push({ runId, lifecycle: projectAssessmentMcpParticipation({ engagement, run: assessmentRun,
        review: store.engagements.mcpReview(missionId, engagementId), actions: store.engagements.listActions(missionId, engagementId).filter(item => item.action.runId === runId),
        evidence: store.listEvidence(missionId, runId), steps, critic: store.engagements.webCriticReview(missionId, runId), audits: store.listAudit(missionId, runId) }) });
    }
    if (engagement?.assessmentProfile && assessmentRun && engagementId) {
      const plan = store.engagements.currentPlan(missionId, engagementId);
      if (plan) {
        const lifecycle = projectAssessmentProfileParticipation({ engagement, plan, run: assessmentRun,
          actions: store.engagements.listActions(missionId, engagementId), evidence: store.listEvidence(missionId, runId), steps,
          critic: store.engagements.webCriticReview(missionId, runId), sessions: store.engagements.sessionReferences(missionId, engagementId) });
        if (lifecycle) assessmentProfiles.push({ runId, lifecycle });
      }
    }
    if (cognitive.length) {
      const cognitiveRecords = store.listReasoningRecords(missionId, runId);
      const review = store.engagements.webCriticReview(missionId, runId);
      assessmentCognition.push({ runId, hypotheses: cognitiveRecords.filter(item => item.kind === "hypothesis").length,
        revisions: cognitiveRecords.filter(item => item.kind === "assessment-revision").length,
        decisions: steps.filter(item => item.cognitionDecision).length,
        halContexts: cognitive.filter(item => item.outcome === "ok").length,
        salContexts: review?.cognitionParticipation?.outcome === "ok" ? 1 : 0,
        outcomes: store.listKnowledgeRecords(missionId, "verified-outcome").filter(item => item.runId === runId).length });
    }
    const records = store.listReasoningRecords(missionId, runId).filter((record): record is RuntimeReasoningRecord => record.runId === runId && isRuntimeReasoningRecord(record));
    const evidence = store.listEvidence(missionId, runId);
    const audits = store.listAudit(missionId, runId);
    // Operator-requested calculations (M3.2B-3): the audit of a batch names the results it
    // persisted. Those records are the observed "computed and persisted" stage of the
    // calculation interface; nothing else is inferred from the audit.
    const calculationAuditIds: string[] = [];
    const calculationAuditOfRecord = new Map<string, string>();
    for (const audit of audits) {
      if (!audit.action.startsWith("calculation-request:")) continue;
      if (!calculationAuditIds.includes(audit.auditId)) calculationAuditIds.push(audit.auditId);
      const resultIds = metadataString(audit, "resultIds");
      if (resultIds === null) continue;
      for (const resultId of resultIds.split(",")) {
        if (resultId.length > 0 && !calculationAuditOfRecord.has(resultId)) calculationAuditOfRecord.set(resultId, audit.auditId);
      }
    }

    for (const item of evidence) {
      graph.node({ id: `evidence:${item.evidenceId}`, kind: "evidence", label: item.evidenceId, subsystem: "evidence", version: null, state: "active", detail: { sourceId: item.provenance.sourceId, artifactKind: item.artifactKind, mediaType: item.mediaType, synthetic: item.synthetic, trustClass: item.trustClass } });
      graph.edge({
        id: `ev:${item.evidenceId}>${runId}`,
        from: `evidence:${item.evidenceId}`,
        to: "subsystem:discovery",
        label: "ingested",
        state: "observed",
        perspectives: ["provenance", "runtime-participation"],
        evidenceKind: "runtime-record",
        missionId,
        runId,
        reason: null,
        recordRefs: [item.evidenceId],
        units: null,
      });
    }

    // Produced records → evidence they cite (provenance) and their producing capability.
    const algorithmSourceOfRecord = new Map<string, string>();
    for (const record of records) {
      const recordId = nodeIdOf(record);
      const calculationAuditId = record.kind === "reasoning-result" ? calculationAuditOfRecord.get(record.resultId) : undefined;
      const status = "status" in record ? String(record.status) : "recorded";
      graph.node({
        id: recordId,
        kind: "record",
        label: recordId.slice("record:".length),
        subsystem: "reasoning",
        version: null,
        state: "active",
        detail: {
          kind: record.kind,
          status: "status" in record ? status : null,
          ...(calculationAuditId === undefined ? {} : { calculatedBy: "operator-request" }),
        },
      });
      for (const ref of record.evidenceRefs) {
        graph.edge({
          id: `cite:${ref.evidenceId}>${recordId}`,
          from: `evidence:${ref.evidenceId}`,
          to: recordId,
          label: "cited by",
          state: "observed",
          perspectives: ["provenance", "runtime-participation"],
          evidenceKind: "runtime-record",
          missionId,
          runId,
          reason: null,
          recordRefs: [recordId],
          units: null,
        });
      }
      const source = record.kind === "reasoning-result" ? sourceOfAlgorithm(record.algorithm.algorithmId, record.algorithm.version) : producerSourceOf(record);
      if (record.kind === "reasoning-result") algorithmSourceOfRecord.set(record.resultId, source);
      graph.edge({
        id: `prod:${source}>${recordId}`,
        from: source,
        to: recordId,
        label: `computed (${status})`,
        state: "observed",
        perspectives: ["runtime-participation", "provenance"],
        evidenceKind: "runtime-record",
        missionId,
        runId,
        reason: status === "computed" || status === "recorded" ? null : `Status ${status}: the result is data about unavailability, never a zero measurement.`,
        recordRefs: [recordId],
        units: null,
      });
      if (calculationAuditId !== undefined) {
        calculatedInScope.add(source);
        graph.edge({
          id: `calc:${recordId}`,
          from: "cap:math-calculation-interface",
          to: recordId,
          label: `requested calculation (${status})`,
          state: "observed",
          perspectives: ["runtime-participation", "provenance"],
          evidenceKind: "runtime-record",
          missionId,
          runId,
          reason: status === "computed" ? null : `Status ${status}: the result is data about unavailability, never a zero measurement.`,
          recordRefs: [recordId, calculationAuditId],
          units: null,
        });
      }
    }

    // A calculation batch that was audited upgrades the declared interface connections it
    // actually exercised: requested, CHANDRA-validated and persisted.
    if (calculationAuditIds.length > 0) {
      calculationBatchesInScope.push(...calculationAuditIds);
      const persisted = calculationAuditOfRecord.size;
      const interfaceEdge = (id: string, from: string, to: string, label: string, reason: string) =>
        graph.edge({
          id,
          from,
          to,
          label,
          state: "observed",
          perspectives: ["architecture", "runtime-participation"],
          evidenceKind: "runtime-record",
          missionId,
          runId,
          reason,
          recordRefs: calculationAuditIds,
          units: null,
        });
      interfaceEdge(
        "decl:subsystem:harness>cap:math-calculation-interface:explicit calculation request",
        "subsystem:harness",
        "cap:math-calculation-interface",
        "explicit calculation request",
        `${calculationAuditIds.length} calculation batch(es) audited in run "${runId}".`,
      );
      interfaceEdge(
        "decl:cap:math-calculation-interface>subsystem:chandra:record-set validation",
        "cap:math-calculation-interface",
        "subsystem:chandra",
        "record-set validation",
        "CHANDRA validated each persisted record set before MONOLITH stored it.",
      );
      interfaceEdge(
        "decl:cap:math-calculation-interface>subsystem:monolith:reasoning records of the run",
        "cap:math-calculation-interface",
        "subsystem:monolith",
        "reasoning records of the run",
        `${persisted} reasoning result(s) persisted in run "${runId}".`,
      );
    }

    // Compiled contexts → consumers, via participation audits.
    const participation = audits.filter((audit) => auditParticipationConsumer(audit) !== null);
    const snapshots = store.listContextSnapshots(missionId, runId);
    const snapshotById = new Map<string, ContextProvenanceRecord>();
    for (const snapshot of snapshots) snapshotById.set(snapshot.snapshotId, snapshot);

    const seenContexts = new Set<string>();
    type KnowledgeEntry = NonNullable<ContextProvenanceRecord["knowledgeSelection"]>["included"][number];
    const isSectionUnit = (entry: KnowledgeEntry): boolean => entry.unit === "section" || entry.unit === "section-part";
    /** Node id of the smallest selectable unit: a whole section, or one bounded part of a section. */
    const sectionNodeId = (sectionId: string, part: { readonly index: number } | null | undefined): string =>
      `section:${part === null || part === undefined ? sectionId : `${sectionId}#part${part.index}`}`;
    const sectionTitle = (headingPath: readonly string[] | undefined, fallback: string): string =>
      headingPath === undefined || headingPath.length === 0 ? fallback : (headingPath[headingPath.length - 1] ?? fallback);
    const sectionNodeLabel = (title: string, lineStart: number | undefined, lineEnd: number | undefined, part: string | null): string =>
      `${title} (L${lineStart ?? "?"}-L${lineEnd ?? "?"}${part === null ? "" : `, ${part}`})`;
    const ensureSectionNode = (nodeId: string, label: string, detail: Readonly<Record<string, string | number | boolean | null>>, version: string | null): void => {
      if (graph.nodes.get(nodeId) === undefined) {
        const owned: Record<string, string | number | boolean | null> = { ...detail, selected: false };
        graph.node({ id: nodeId, kind: "section", label, subsystem: "knowledge", version, state: "active", detail: owned });
        sectionSelection.set(nodeId, { detail: owned, selected: new Set(), omitted: new Set() });
      }
      const tracked = sectionSelection.get(nodeId);
      if (tracked !== undefined && version !== null) {
        // A later selection adds what an earlier omission could not know (unit size and score reasons).
        if (detail.unit !== undefined && detail.unit !== null) tracked.detail.unit = detail.unit;
        if (detail.scoreReasons !== undefined && detail.scoreReasons !== null) tracked.detail.scoreReasons = detail.scoreReasons;
      }
    };
    const visitContext = (snapshotId: string, snapshot: ContextProvenanceRecord | null, consumer: "hal" | "sal" | null, providerOutcome: string | null, audit: AuditRecord | null) => {
      if (seenContexts.has(`${snapshotId}:${consumer ?? "snapshot"}`)) return;
      seenContexts.add(`${snapshotId}:${consumer ?? "snapshot"}`);
      const owner = snapshot?.consumer ?? consumer;
      const knowledgeSelection = snapshot?.knowledgeSelection;
      const sectionsIncluded = knowledgeSelection?.included.filter(isSectionUnit).length ?? 0;
      graph.node({
        id: `context:${snapshotId}`,
        kind: "context",
        label: `${owner === null ? "" : `${owner.toUpperCase()} `}context ${snapshotId.slice(0, 18)}…`,
        subsystem: "ae35",
        version: snapshot?.estimatorId ?? null,
        state: "active",
        detail: snapshot
          ? {
              estimatedTotalUnits: snapshot.estimatedTotalUnits,
              selectedEvidence: snapshot.selectedEvidenceUnits,
              softBudget: snapshot.softBudget,
              hardLimit: snapshot.hardLimit,
              questionId: snapshot.questionId,
              consumer: snapshot.consumer ?? "hal",
              contextProfile: snapshot.budget?.profile ?? "legacy",
              providerWindowTokens: snapshot.budget?.providerContextWindowTokens ?? "unknown",
              requestedKnowledgeUnits: snapshot.budget?.requested.knowledge ?? "n/a",
              effectiveKnowledgeUnits: snapshot.budget?.effective.knowledge ?? "n/a",
              reasoningUnits: snapshot.reasoningSelection?.estimatedUnits ?? 0,
              knowledgeUnits: knowledgeSelection?.estimatedUnits ?? 0,
              sectionsIncluded,
              historicalRecordsIncluded: snapshot.historicalSelection?.included.length ?? 0,
              dependencySummary: snapshot.dependencySummary === undefined ? "not compiled" : snapshot.dependencySummary.included ? "included" : "omitted",
            }
          : {
              note: "The AE-35 snapshot for this consumer was not persisted (before M3.2B-3 only HAL snapshots were stored); selection counts come from the participation audit.",
            },
      });
      if (snapshot !== null) {
        for (const entry of snapshot.manifest) {
          graph.edge({
            id: `ctx:${entry.evidenceId}>${snapshotId}`,
            from: `evidence:${entry.evidenceId}`,
            to: `context:${snapshotId}`,
            label: `evidence (${entry.estimatedUnits}u)`,
            state: "observed",
            perspectives: ["context-composition", "provenance"],
            evidenceKind: "runtime-record",
            missionId,
            runId,
            reason: null,
            recordRefs: [snapshotId],
            units: entry.estimatedUnits,
          });
        }
        for (const omission of snapshot.omissions) {
          if (omission.evidenceId === null) continue;
          graph.edge({
            id: `omit:${omission.evidenceId}>${snapshotId}`,
            from: `evidence:${omission.evidenceId}`,
            to: `context:${snapshotId}`,
            label: "omitted",
            state: "available",
            perspectives: ["context-composition"],
            evidenceKind: "runtime-record",
            missionId,
            runId,
            reason: omission.reason,
            recordRefs: [snapshotId],
            units: null,
          });
        }
        const reasoningSelection = snapshot.reasoningSelection;
        if (reasoningSelection !== undefined) {
          for (const included of reasoningSelection.included) {
            const statistical = included.kind === "reasoning-result" && statisticalIdentities.has(`${included.algorithmId}@${included.algorithmVersion}`);
            const source =
              included.kind === "reasoning-result" ? sourceOfAlgorithm(included.algorithmId, included.algorithmVersion) : `heuristic:${included.algorithmId}@${included.algorithmVersion}`;
            if (included.kind === "reasoning-result") (statistical ? observedStatisticalInContext : observedMathInContext).add(source);
            else observedHeuristicInContext.add(source);
            graph.edge({
              id: `ctxr:${included.resultId}>${snapshotId}`,
              from: `record:${included.resultId}`,
              to: `context:${snapshotId}`,
              label: `deterministic result (${included.estimatedUnits}u, ${included.status})`,
              state: "observed",
              perspectives: ["runtime-participation", "context-composition", "provenance"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: null,
              recordRefs: [snapshotId, included.resultId],
              units: included.estimatedUnits,
            });
            graph.edge({
              id: `decl:${source}>subsystem:ae35:validated result → context`,
              from: source,
              to: "subsystem:ae35",
              label: "validated result → context",
              state: "observed",
              perspectives: ["architecture", "runtime-participation"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: null,
              recordRefs: [snapshotId, included.resultId],
              units: included.estimatedUnits,
            });
          }
          // Requested calculations: the interface → context "included" stage of the same record.
          for (const included of reasoningSelection.included) {
            const calculationAuditId = calculationAuditOfRecord.get(included.resultId);
            if (calculationAuditId === undefined) continue;
            calculatedInContext.add(algorithmSourceOfRecord.get(included.resultId) ?? "");
            graph.edge({
              id: `calcctx:${included.resultId}>${snapshotId}`,
              from: "cap:math-calculation-interface",
              to: `context:${snapshotId}`,
              label: `requested result in context (${included.estimatedUnits}u, ${included.status})`,
              state: "observed",
              perspectives: ["runtime-participation", "context-composition"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: "Included as validated data of an explicit operator request. Inclusion does not prove the model used it; hidden reasoning is not observable.",
              recordRefs: [snapshotId, included.resultId, calculationAuditId],
              units: included.estimatedUnits,
            });
          }
          for (const omitted of reasoningSelection.omitted) {
            graph.edge({
              id: `ctxr:${omitted.resultId}>${snapshotId}`,
              from: `record:${omitted.resultId}`,
              to: `context:${snapshotId}`,
              label: `omitted (${omitted.estimatedUnits}u)`,
              state: "available",
              perspectives: ["runtime-participation", "context-composition"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: omitted.reason,
              recordRefs: [snapshotId, omitted.resultId],
              units: omitted.estimatedUnits,
            });
          }
        }
        if (knowledgeSelection !== undefined) {
          for (const included of knowledgeSelection.included) {
            observedKnowledgeInContext.add(included.extensionId);
            const informational = included.extensionId.startsWith("mcp-server.");
            if (informational) observedInformationalInContext.add(included.extensionId);
            if (isSectionUnit(included)) {
              // A selected section (or bounded part) is its own selectable node between its parent
              // extension and the compiled context, so every section keeps its own record reference.
              const nodeId = sectionNodeId(included.sectionId ?? included.referenceId, included.part);
              observedSectionsInContext.add(`${snapshotId}:${nodeId}`);
              const part = included.part === null || included.part === undefined ? null : `part ${included.part.index} of ${included.part.total}`;
              ensureSectionNode(
                nodeId,
                sectionNodeLabel(sectionTitle(included.headingPath, included.referenceId), included.lineStart, included.lineEnd, part),
                {
                  referenceId: included.referenceId,
                  extensionId: included.extensionId,
                  headingPath: included.headingPath?.join(" > ") ?? null,
                  lineStart: included.lineStart ?? null,
                  lineEnd: included.lineEnd ?? null,
                  part,
                  unit: included.unit ?? null,
                  points: included.points ?? null,
                  scoreReasons: included.scoreReasons?.join("; ") ?? null,
                  selected: true,
                },
                included.extensionVersion,
              );
              countSectionUse(nodeId, "selected", snapshotId);
              graph.edge({
                id: `ext:${included.extensionId}>${nodeId}`,
                from: `extension:${included.extensionId}`,
                to: nodeId,
                label: "section of",
                state: "observed",
                perspectives: ["context-composition", "provenance"],
                evidenceKind: "runtime-record",
                missionId,
                runId,
                reason: null,
                recordRefs: [snapshotId, included.sectionId ?? included.referenceId],
                units: null,
              });
              graph.edge({
                id: `ctxk:${included.referenceId}#${nodeId.slice("section:".length)}>${snapshotId}`,
                from: nodeId,
                to: `context:${snapshotId}`,
                label: `selected (${included.estimatedUnits}u, ${included.points ?? 0} pts)`,
                state: "observed",
                perspectives: ["runtime-participation", "context-composition"],
                evidenceKind: "runtime-record",
                missionId,
                runId,
                reason: "Points are documented ranking scores, not probabilities. Inclusion does not prove the model used the section.",
                recordRefs: [snapshotId, included.sectionId ?? included.referenceId],
                units: included.estimatedUnits,
              });
              continue;
            }
            graph.edge({
              id: `ctxk:${included.referenceId}>${snapshotId}`,
              from: `extension:${included.extensionId}`,
              to: `context:${snapshotId}`,
              label: `${informational ? "informational response" : "reference"} (${included.estimatedUnits}u)`,
              state: "observed",
              perspectives: ["runtime-participation", "context-composition"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: null,
              recordRefs: [snapshotId, included.referenceId],
              units: included.estimatedUnits,
            });
            graph.edge({
              id: `ext:${included.extensionId}>${informational ? "subsystem:knowledge" : "subsystem:knowledge"}`,
              from: `extension:${included.extensionId}`,
              to: "subsystem:knowledge",
              label: "references",
              state: "observed",
              perspectives: ["architecture", "extension-dependencies", "runtime-participation"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: null,
              recordRefs: [snapshotId],
              units: included.estimatedUnits,
            });
          }
          for (const omitted of knowledgeSelection.omitted) {
            if (omitted.sectionId !== undefined && omitted.sectionId !== null) {
              // An omitted section stays visible with its reason so nothing is silently dropped.
              const partMatch = /#part(\d+)$/.exec(omitted.sectionId);
              const nodeId = sectionNodeId(omitted.sectionId, null);
              const part = partMatch === null ? null : `part ${partMatch[1] ?? "?"}`;
              ensureSectionNode(
                nodeId,
                sectionNodeLabel(sectionTitle(omitted.headingPath, omitted.sectionId), omitted.lineStart, omitted.lineEnd, part),
                {
                  referenceId: omitted.referenceId,
                  extensionId: omitted.extensionId,
                  headingPath: omitted.headingPath?.join(" > ") ?? null,
                  lineStart: omitted.lineStart ?? null,
                  lineEnd: omitted.lineEnd ?? null,
                  part,
                  points: omitted.points ?? null,
                  selected: false,
                },
                null,
              );
              countSectionUse(nodeId, "omitted", snapshotId);
              graph.edge({
                id: `ext:${omitted.extensionId}>${nodeId}`,
                from: `extension:${omitted.extensionId}`,
                to: nodeId,
                label: "section of",
                state: "available",
                perspectives: ["context-composition", "provenance"],
                evidenceKind: "runtime-record",
                missionId,
                runId,
                reason: omitted.reason,
                recordRefs: [snapshotId, omitted.sectionId],
                units: null,
              });
              graph.edge({
                id: `ctxk:${omitted.referenceId}#${omitted.sectionId}>${snapshotId}`,
                from: nodeId,
                to: `context:${snapshotId}`,
                label: `omitted (${omitted.estimatedUnits}u, ${omitted.points ?? 0} pts)`,
                state: "available",
                perspectives: ["runtime-participation", "context-composition"],
                evidenceKind: "runtime-record",
                missionId,
                runId,
                reason: omitted.reason,
                recordRefs: [snapshotId, omitted.sectionId],
                units: omitted.estimatedUnits,
              });
              continue;
            }
            graph.edge({
              id: `ctxk:${omitted.referenceId}>${snapshotId}`,
              from: `extension:${omitted.extensionId}`,
              to: `context:${snapshotId}`,
              label: `omitted (${omitted.estimatedUnits}u)`,
              state: "available",
              perspectives: ["runtime-participation", "context-composition"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: omitted.reason,
              recordRefs: [snapshotId, omitted.referenceId],
              units: omitted.estimatedUnits,
            });
          }
        }
        const historicalSelection = snapshot.historicalSelection;
        if (historicalSelection !== undefined) {
          for (const entry of historicalSelection.included) {
            observedHistoricalInContext.add(`${snapshotId}:${entry.recordId}`);
            graph.edge({
              id: `ctxh:${entry.recordId}>${snapshotId}`,
              from: "ledger:knowledge-records",
              to: `context:${snapshotId}`,
              label: `historical ${entry.recordKind} (${entry.estimatedUnits}u)`,
              state: "observed",
              perspectives: ["runtime-participation", "context-composition", "provenance"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: "Historical interpretation of the same mission with its original attribution; never evidence about the current run.",
              recordRefs: [snapshotId, entry.recordId],
              units: entry.estimatedUnits,
            });
          }
          if (historicalSelection.excludedOutcomeCount > 0) {
            graph.edge({
              id: `ctxh:withheld>${snapshotId}`,
              from: "ledger:knowledge-records",
              to: `context:${snapshotId}`,
              label: `outcomes withheld (${historicalSelection.excludedOutcomeCount})`,
              state: "disabled",
              perspectives: ["runtime-participation", "context-composition"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: "Withheld outcomes include superseded or ambiguous records, unresolved targets and outcomes for the assessed question.",
              recordRefs: [snapshotId],
              units: null,
            });
          }
        }
        const dependencySelection = snapshot.dependencySummary;
        if (dependencySelection !== undefined) {
          if (dependencySelection.included) {
            observedDependencySummariesInContext.add(snapshotId);
            graph.edge({
              id: `ctxd:${snapshotId}`,
              from: "cap:evidence-dependency-derivation",
              to: `context:${snapshotId}`,
              label: `dependency summary (${dependencySelection.estimatedUnits}u, ${dependencySelection.matchedPairs} pairs${dependencySelection.truncated ? ", truncated" : ""})`,
              state: "observed",
              perspectives: ["runtime-participation", "context-composition"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: "Provenance overlap only: statistical dependence is unknown and no probability is derived from the summary.",
              recordRefs: [snapshotId],
              units: dependencySelection.estimatedUnits,
            });
          } else {
            graph.edge({
              id: `ctxd:${snapshotId}`,
              from: "cap:evidence-dependency-derivation",
              to: `context:${snapshotId}`,
              label: `dependency summary omitted (${dependencySelection.estimatedUnits}u)`,
              state: "available",
              perspectives: ["runtime-participation", "context-composition"],
              evidenceKind: "runtime-record",
              missionId,
              runId,
              reason: "The summary exceeds the dependency allocation or the effective context limit; the assessment proceeds without it.",
              recordRefs: [snapshotId],
              units: dependencySelection.estimatedUnits,
            });
          }
        }
      }
      if (consumer !== null) {
        if (consumer === "sal") observedSalContexts += 1;
        // "Referenced" stage: the participation audit records which supplied ids the model
        // output mentions verbatim. A mention is a fact about the text, nothing more.
        const auditId = audit === null ? snapshotId : audit.auditId;
        const referencedIds = (key: string): string[] => {
          const text = audit === null ? null : metadataString(audit, key);
          return text === null || text.length === 0 ? [] : text.split(",");
        };
        for (const resultId of referencedIds("reasoningReferencedIds")) {
          const source = algorithmSourceOfRecord.get(resultId);
          if (source !== undefined && calculationAuditOfRecord.has(resultId)) calculatedReferenced.add(source);
          if (!graph.nodes.has(`record:${resultId}`)) continue;
          graph.edge({
            id: `mention:${resultId}>${consumer}`,
            from: `record:${resultId}`,
            to: `subsystem:${consumer}`,
            label: `${consumer.toUpperCase()} output mentions the result id`,
            state: "observed",
            perspectives: ["runtime-participation"],
            evidenceKind: "runtime-record",
            missionId,
            runId,
            reason: "A verbatim mention is not evidence that the result was interpreted correctly; hidden reasoning is not observable.",
            recordRefs: [resultId, auditId],
            units: null,
          });
        }
        for (const referenceId of referencedIds("knowledgeReferencedIds")) {
          graph.edge({
            id: `mention:${referenceId}>${consumer}`,
            from: `context:${snapshotId}`,
            to: `subsystem:${consumer}`,
            label: `${consumer.toUpperCase()} output mentions the reference id`,
            state: "observed",
            perspectives: ["runtime-participation"],
            evidenceKind: "runtime-record",
            missionId,
            runId,
            reason: "A verbatim mention is not evidence that the reference was applied correctly; hidden reasoning is not observable.",
            recordRefs: [snapshotId, referenceId, auditId],
            units: null,
          });
        }
        graph.edge({
          id: `part:${snapshotId}>${consumer}`,
          from: `context:${snapshotId}`,
          to: `subsystem:${consumer}`,
          label: `serialized request (${providerOutcome ?? "unknown"})`,
          state: providerOutcome === "ok" ? "observed" : "failed",
          perspectives: ["runtime-participation"],
          evidenceKind: "runtime-record",
          missionId,
          runId,
          reason: participationReason(providerOutcome, audit),
          recordRefs: audit === null ? [snapshotId] : [snapshotId, audit.auditId],
          units: null,
        });
      }
    };

    for (const snapshot of snapshots) visitContext(snapshot.snapshotId, snapshot, null, null, null);
    const finalParticipation = new Map<string, AuditRecord>();
    for (const audit of participation) {
      const consumer = auditParticipationConsumer(audit);
      const snapshotId = metadataString(audit, "snapshotId");
      if (consumer === null || snapshotId === null) continue;
      const key = JSON.stringify([snapshotId, consumer]);
      const prior = finalParticipation.get(key);
      const attempt = audit.metadata.attempt, priorAttempt = prior?.metadata.attempt;
      const newer = typeof attempt === "number" && typeof priorAttempt === "number" ? attempt > priorAttempt : !prior || audit.decidedAt >= prior.decidedAt;
      if (!prior || newer) finalParticipation.set(key, audit);
    }
    for (const audit of finalParticipation.values()) {
      const consumer = auditParticipationConsumer(audit)!;
      const snapshotId = metadataString(audit, "snapshotId")!;
      visitContext(snapshotId, snapshotById.get(snapshotId) ?? null, consumer, metadataString(audit, "providerOutcome"), audit);
    }

    // Informational source failures (audited by the harness) and MCP read outcomes.
    for (const audit of audits) {
      if (!audit.action.startsWith("informational-source:") && !audit.action.startsWith("mcp-read-resource:") && !audit.action.startsWith("mcp-list-resources:")) continue;
      const extensionId = audit.action.slice(audit.action.indexOf(":") + 1);
      const serverNode = `extension:${extensionId}`;
      if (graph.nodes.get(serverNode) === undefined) {
        graph.node({ id: serverNode, kind: "extension", label: extensionId, subsystem: "mcp-server", version: null, state: "installed-enabled", detail: { note: "Observed in audits; not in the supplied extension list." } });
      }
      graph.edge({
        id: `mcp:${serverNode}>${audit.auditId}`,
        from: serverNode,
        to: "subsystem:knowledge",
        label: audit.decision === "allow" ? "resource read" : audit.reasonCode,
        state: audit.decision === "allow" ? "observed" : "failed",
        perspectives: ["runtime-participation"],
        evidenceKind: "runtime-record",
        missionId,
        runId,
        reason: audit.reason,
        recordRefs: [audit.auditId],
        units: typeof audit.metadata.bytes === "number" ? audit.metadata.bytes : null,
      });
    }
  }

  function participationReason(providerOutcome: string | null, audit: AuditRecord | null): string | null {
    if (audit === null) return null;
    const counts = `reasoning ${metadataNumber(audit, "reasoningIncluded")}/${metadataNumber(audit, "reasoningAvailable")} included; knowledge ${metadataNumber(audit, "knowledgeIncluded")}/${metadataNumber(audit, "knowledgeOmitted")} included/omitted.`;
    const extras: string[] = [];
    if ("historicalIncluded" in audit.metadata) extras.push(`historical ${metadataNumber(audit, "historicalIncluded")} included`);
    if ("dependencySummaryIncluded" in audit.metadata) {
      extras.push(`dependency summary ${audit.metadata.dependencySummaryIncluded === true ? "included" : "omitted"}`);
    }
    const extraText = extras.length === 0 ? "" : ` ${extras.join("; ")}.`;
    if (providerOutcome !== null && providerOutcome !== "ok") {
      return `Provider outcome: ${providerOutcome}. ${counts}${extraText}`;
    }
    return `${counts}${extraText} Inclusion does not prove the model used the item.`;
  }

  finalizeSectionNodes();

  // ---- Filters --------------------------------------------------------------------------
  const component = filters.component ?? null;
  const extensionType = filters.extensionType ?? null;
  const state = filters.state ?? null;
  const nodeById = graph.nodes;
  const edges = [...graph.edges.values()].filter((edge) => {
    if (state !== null && edge.state !== state) return false;
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    if (component !== null) {
      const matches = (node: ConnectivityNode | undefined) => node !== undefined && (node.subsystem === component || node.id === component);
      if (!matches(from) && !matches(to)) return false;
    }
    if (extensionType !== null) {
      const matches = (node: ConnectivityNode | undefined) => node !== undefined && node.kind === "extension" && node.subsystem === extensionType;
      if (!matches(from) && !matches(to)) return false;
    }
    return true;
  });
  const connected = new Set<string>();
  for (const edge of edges) {
    connected.add(edge.from);
    connected.add(edge.to);
  }
  const nodes = [...graph.nodes.values()].filter((node) => connected.has(node.id));

  const counts: Record<ConnectivityEdgeState, number> = { declared: 0, available: 0, observed: 0, disabled: 0, failed: 0, planned: 0, disconnected: 0 };
  for (const edge of edges) counts[edge.state] += 1;

  const primitiveCount = registry?.listMathPrimitives().length ?? 0;
  const statisticalCount = registry?.listStatisticalOperations().length ?? 0;
  const producerCount = new Set([...heuristicsOfProducer.values()].map((value) => value.producerId)).size;
  const primitivesWithMissionHeuristic = registry
    ? registry.listMathPrimitives().filter((identity) => primitivesConsumedByHeuristic.has(`${identity.algorithmId}@${identity.version}`)).length
    : 0;

  const acceptance: IntegrationAcceptanceRow[] = [
    {
      capability: `Mathematical primitives (${primitiveCount})`,
      implemented: true,
      registered: "yes",
      runtimeConsumer: `Heuristic measurement broker; ${primitivesWithMissionHeuristic} of ${primitiveCount} primitives are declared by a registered heuristic. Every primitive is also resolvable by the operator calculation interface on explicit request.`,
      persisted: "when computed in a run",
      observedInContext: observedMathInContext.size,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: "Results reach HAL and SAL only as validated deterministic data via AE-35. Non-computed statuses are exposed as unavailable, never as zero.",
    },
    {
      capability: `Statistical operations (${statisticalCount})`,
      implemented: true,
      registered: "yes",
      runtimeConsumer: "Operator calculation interface only (explicit request with an explicit parameter origin). No mission producer and no heuristic calls them.",
      persisted: `calculation runs only (${[...calculatedInScope].filter((source) => source.startsWith("stat:")).length} statistical result(s) in scope)`,
      observedInContext: observedStatisticalInContext.size,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: "Every statistical result is experimental: an operator-supplied assumption, never an empirical probability. Operations without a parameter origin stay unavailable for inference.",
    },
    {
      capability: "Operator calculation interface (bounded generic calculations)",
      implemented: true,
      registered: "yes",
      runtimeConsumer: `Explicit operator requests only: ${calculationBatchesInScope.length} batch(es) audited in scope, ${calculatedInScope.size} operation(s) computed and persisted.`,
      persisted: "yes (reasoning records of the run; run-scoped)",
      observedInContext: calculatedInContext.size,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: `${calculatedReferenced.size} requested operation(s) were named verbatim in a model output. Stages shown: registered, accessible, computed, persisted, included, referenced. Nothing measures whether a result was interpreted correctly, so no result is evaluated.`,
    },
    {
      capability: "Heuristic evaluations",
      implemented: true,
      registered: "yes",
      runtimeConsumer: `Reasoning producer step in the harness (${producerCount} domain producers).`,
      persisted: "yes",
      observedInContext: observedHeuristicInContext.size,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: "Maturity is declared per definition; nothing is statistically calibrated.",
    },
    {
      capability: "Evidence dependency derivation",
      implemented: true,
      registered: "n/a",
      runtimeConsumer: "Cognition read model (derived at read time); concise summary compiled into HAL and SAL contexts under a context profile.",
      persisted: "summary selection in the context snapshot",
      observedInContext: observedDependencySummariesInContext.size,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: "The summary reports provenance overlap (duplicates, shared sources, shared derivation) and never statistical dependence; legacy limits compile none.",
    },
    {
      capability: "Knowledge ledger (hypotheses, revisions, predictions, outcomes)",
      implemented: true,
      registered: "n/a",
      runtimeConsumer: "Operator entry and read models; bounded same-mission historical context under a context profile.",
      persisted: "yes (+ historical selection in the context snapshot)",
      observedInContext: observedHistoricalInContext.size,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: "Historical records enter as interpretations with their original attribution, never as evidence; outcomes of the assessed question are withheld; legacy limits compile none.",
    },
    {
      capability: "Reviewed knowledge references",
      implemented: true,
      registered: "yes",
      runtimeConsumer: "AE-35 knowledge selection for HAL and for SAL (independently selected, separately budgeted).",
      persisted: "yes (context snapshots)",
      observedInContext: observedKnowledgeInContext.size,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: "Rendered as untrusted reference material with digest-tagged delimiters; never as evidence or instructions. Selection points are documented ranking scores, not probabilities.",
    },
    {
      capability: "Markdown section selection",
      implemented: true,
      registered: "n/a",
      runtimeConsumer: "AE-35 section ranking under context profiles (whole documents when they fit).",
      persisted: "yes (section identity, heading path, source lines and points in the context snapshot)",
      observedInContext: observedSectionsInContext.size,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: "Oversized documents contribute ranked sections that keep their heading path, source revision, licence and limitations; oversized sections are subdivided at paragraph boundaries and never truncated mid-line.",
    },
    {
      capability: "Informational MCP resources",
      implemented: true,
      registered: "yes",
      runtimeConsumer: "AE-35 knowledge selection for HAL and SAL, resources/read only.",
      persisted: "yes (context snapshots + egress audits)",
      observedInContext: observedInformationalInContext.size,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: "Tools are never invoked; every read is capability- and egress-gated by CHANDRA. One read per run and question is shared by both consumers.",
    },
    {
      capability: "SAL independent context",
      implemented: true,
      registered: "n/a",
      runtimeConsumer: "Harness SAL review step.",
      persisted: "usage + review record + context snapshot (M3.2B-3)",
      observedInContext: observedSalContexts,
      participationRecorded: true,
      empiricallyEvaluated: false,
      note: "Selects reference material independently under its own budget and never receives HAL conclusions or drafts. SAL interprets independently before HAL runs; no SAL draft-review or reconciliation workflow exists yet.",
    },
  ];

  return {
    generatedAt: now(),
    scope: { missionId: missionFilter, runId: runFilter, runsInScope: runsInScope.length },
    perspectives: CONNECTIVITY_PERSPECTIVES,
    legend: CONNECTIVITY_EDGE_LEGEND,
    nodes,
    edges,
    counts,
    acceptance,
    ...(assessmentProfiles.length ? { assessmentProfiles } : {}),
    ...(assessmentMcp.length ? { assessmentMcp } : {}),
    ...(assessmentCognition.length ? { assessmentCognition } : {}),
    limitations: [
      "Declared edges come from registries, manifests and the architecture; they are not observations.",
      "Observed edges require persisted records of a run in scope. Without a mission filter only declared edges exist.",
      "Inclusion in a compiled context does not prove the model used the item; hidden reasoning is not observable. A recorded verbatim mention of a supplied id is a fact about the output text, not evidence of correct interpretation.",
      "Statistical operations have no mission producer: they are computed only by an explicit operator calculation request (experimental, parameter origin required) or by the unpersisted laboratory demonstration.",
      "Context snapshots written before M3.2B-2 carry no reasoning or knowledge selection; before M3.2B-3 only HAL snapshots were stored.",
      "Historical context, dependency summaries and section selection exist only under context profiles; runs pinned with legacy limits compile whole references or none.",
      "Section points are documented ranking scores for ordering candidates, not probabilities and not measures of correctness.",
      "This view is not the M3.3 graph reasoning engine.",
    ],
  };
}
