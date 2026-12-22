/**
 * Mission evidence graph (read model).
 *
 * A domain-independent picture of what a mission asked, which files each run
 * read, what each run concluded and exactly which parts of which files back or
 * contradict that conclusion. Every node carries short human-readable details
 * so an interface can show them when the node is selected.
 *
 * It is built only from persisted state: nothing here re-assesses evidence,
 * and a claim node exists only for an accepted result.
 */
import type { RunState } from "../contracts/index.ts";
import type { DomainCapability } from "../discovery/index.ts";
import type { RunInspectionView } from "../monolith/index.ts";
import {
  buildRunSummary,
  describeSalAgreement,
  runStateNote,
  summaryInputFromInspection,
  type RunSummaryView,
} from "./summary.ts";
import { baseName, clampText, formatByteLength, humanizeSegment, renderScalar, shortId } from "./text.ts";

const MAX_PREVIEW_FIELDS = 6;

export type MissionGraphNodeType = "mission" | "run" | "artifact" | "uninterpreted" | "claim" | "sal";

export interface GraphFact {
  readonly label: string;
  readonly value: string;
}

export interface MissionGraphNode {
  readonly id: string;
  readonly type: MissionGraphNodeType;
  /** Short label shown on the node itself. */
  readonly label: string;
  /** One sentence describing the node. */
  readonly summary: string;
  /** Scannable details shown when the node is selected. */
  readonly facts: readonly GraphFact[];
  /** Caveats that must travel with whatever this node says. */
  readonly notes: readonly string[];
}

/**
 * - `asked`: mission -> run (the question that run answers)
 * - `read`: run -> artifact (file content the run ingested)
 * - `skipped`: run -> uninterpreted (file the run could not use)
 * - `produced`: run -> claim (the accepted conclusion)
 * - `supports` / `contradicts`: claim -> artifact (the cited field)
 * - `reviewed-by`: run -> sal (the independent review of that run)
 * - `agrees` / `differs`: sal -> claim (how SAL's own view compares with the accepted answer)
 */
export type MissionGraphEdgeType =
  | "asked"
  | "read"
  | "skipped"
  | "produced"
  | "supports"
  | "contradicts"
  | "reviewed-by"
  | "agrees"
  | "differs";

export interface MissionGraphEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly type: MissionGraphEdgeType;
  /** What the connection means, e.g. the cited field and its value. */
  readonly detail: string | null;
}

export interface MissionEvidenceGraph {
  readonly nodes: readonly MissionGraphNode[];
  readonly edges: readonly MissionGraphEdge[];
}

export interface MissionGraphRunInput {
  readonly view: RunInspectionView;
  readonly domain: DomainCapability | null;
}

export interface MissionGraphInput {
  readonly title: string;
  readonly objective: string;
  readonly runs: readonly MissionGraphRunInput[];
}

interface ArtifactUse {
  readonly record: RunInspectionView["evidence"][number];
  readonly runIds: string[];
}

function sourceText(summary: RunSummaryView): string {
  if (summary.source.kind === "mock") return "Synthetic mock — not a real model's judgement";
  if (summary.source.kind === "model") return `Model: ${summary.source.model ?? "unknown"}`;
  if (summary.source.kind === "operator") return "Operator-authored";
  return "None";
}

function stateWord(state: RunState | "unpersisted"): string {
  if (state === "unpersisted") return "not saved";
  return state === "partial" ? "partially finished" : state;
}

function artifactFacts(artifact: ArtifactUse): GraphFact[] {
  const { record } = artifact;
  const facts: GraphFact[] = [
    { label: "Type", value: humanizeSegment(record.artifactKind) },
    { label: "Size", value: formatByteLength(record.byteLength) },
    { label: "Read by", value: artifact.runIds.map((runId) => shortId(runId)).join(", ") },
  ];
  if (record.mediaType === "application/json") {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(record.rawContent);
    } catch {
      parsed = null;
    }
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>).slice(0, MAX_PREVIEW_FIELDS);
      for (const [key, value] of entries) facts.push({ label: humanizeSegment(key), value: clampText(renderScalar(value)) });
      const total = Object.keys(parsed as Record<string, unknown>).length;
      if (total > entries.length) facts.push({ label: "More fields", value: `${total - entries.length} not shown` });
      return facts;
    }
  }
  const preview = clampText(record.rawContent);
  if (preview.length > 0) facts.push({ label: "Preview", value: preview });
  return facts;
}

function uninterpretedNode(
  runId: string,
  record: RunInspectionView["unsupportedRepresentations"][number],
): MissionGraphNode {
  return {
    id: `uninterpreted:${runId}:${record.sourceId}:${record.artifactKind}`,
    type: "uninterpreted",
    label: baseName(record.sourceId),
    summary: `Could not be interpreted and was not used: ${record.reason}`,
    facts: [
      { label: "Type", value: humanizeSegment(record.artifactKind) },
      { label: "Format", value: record.mediaType },
      {
        label: "Needed for an answer",
        value: record.requiredByQuestion ? "yes — the run could not finish without it" : "no",
      },
    ],
    notes: [],
  };
}

export function buildMissionGraph(input: MissionGraphInput): MissionEvidenceGraph {
  const nodes: MissionGraphNode[] = [];
  const edges: MissionGraphEdge[] = [];
  const artifacts = new Map<string, ArtifactUse>();
  const summaries: { view: RunInspectionView; summary: RunSummaryView }[] = [];

  for (const { view, domain } of input.runs) {
    summaries.push({ view, summary: buildRunSummary(summaryInputFromInspection(view), domain) });
    for (const record of view.evidence) {
      const existing = artifacts.get(record.evidenceId);
      if (existing === undefined) {
        artifacts.set(record.evidenceId, { record, runIds: [view.run.runId] });
      } else if (!existing.runIds.includes(view.run.runId)) {
        existing.runIds.push(view.run.runId);
      }
    }
  }

  const answers = summaries
    .map((item) => item.summary.answer?.label ?? null)
    .filter((label): label is string => label !== null);

  nodes.push({
    id: "mission",
    type: "mission",
    label: input.title,
    summary: input.objective,
    facts: [
      { label: "Runs", value: String(input.runs.length) },
      { label: "Evidence files", value: String(artifacts.size) },
      { label: "Answers so far", value: answers.length > 0 ? answers.join(", ") : "none yet" },
    ],
    notes: [],
  });

  for (const { view, summary } of summaries) {
    const run = view.run;
    const runNodeId = `run:${run.runId}`;
    const question = summary.question?.description ?? summary.question?.id ?? "unknown";

    const runNotes: string[] = [];
    if (summary.failure !== null) runNotes.push(`Stopped: ${summary.failure.message}`);
    if (summary.rejected.length > 0) {
      runNotes.push(`${summary.rejected.length} problem${summary.rejected.length === 1 ? "" : "s"} in model output that was rejected and is not an answer`);
    }

    nodes.push({
      id: runNodeId,
      type: "run",
      label: `Run ${shortId(run.runId)}`,
      summary:
        summary.answer === null
          ? runStateNote(summary.state)
          : `Answered ${summary.answer.label}. ${clampText(summary.answer.statement)}`,
      facts: [
        { label: "State", value: stateWord(summary.state) },
        { label: "Domain", value: summary.domain === null ? "unknown" : `${summary.domain.id} (${summary.domain.revision})` },
        { label: "Question", value: question },
        { label: "Answer", value: summary.answer?.label ?? "none" },
        { label: "Source", value: sourceText(summary) },
        { label: "Evidence files read", value: String(summary.evidenceCount) },
        { label: "Can be resumed", value: summary.resumable ? "yes" : "no" },
      ],
      notes: runNotes,
    });
    edges.push({ id: `asked:${run.runId}`, from: "mission", to: runNodeId, type: "asked", detail: question });

    for (const record of view.evidence) {
      edges.push({
        id: `read:${run.runId}:${record.evidenceId}`,
        from: runNodeId,
        to: `artifact:${record.evidenceId}`,
        type: "read",
        detail: null,
      });
    }

    for (const record of view.unsupportedRepresentations) {
      const node = uninterpretedNode(run.runId, record);
      nodes.push(node);
      edges.push({ id: `skipped:${node.id}`, from: runNodeId, to: node.id, type: "skipped", detail: record.reason });
    }

    const accepted = view.acceptedResults[view.acceptedResults.length - 1] ?? null;
    const draft = accepted?.draft ?? null;
    const claimNodeId = accepted === null ? null : `claim:${accepted.resultId}`;
    if (accepted !== null && draft !== null && claimNodeId !== null) {
      const claimNotes: string[] = [];
      if (accepted.syntheticMock) claimNotes.push("Synthetic mock output — not a real model's judgement");
      for (const item of summary.stillUnknown) claimNotes.push(`Still unknown: ${item}`);
      claimNotes.push(...summary.limitations);

      nodes.push({
        id: claimNodeId,
        type: "claim",
        label: draft.domainLabel,
        summary: clampText(draft.statement),
        facts: [
          { label: "Confidence", value: draft.certainty },
          { label: "Severity", value: draft.severity },
          { label: "Exploitability", value: draft.exploitability },
          { label: "Source", value: sourceText(summary) },
          { label: "Evidence for", value: String(summary.why.length) },
          { label: "Evidence against", value: String(summary.conflicting.length) },
        ],
        notes: claimNotes,
      });
      edges.push({
        id: `produced:${accepted.resultId}`,
        from: runNodeId,
        to: claimNodeId,
        type: "produced",
        detail: draft.domainLabel,
      });
      for (const citation of summary.why) {
        edges.push({
          id: `supports:${accepted.resultId}:${citation.evidenceId}:${citation.path}`,
          from: claimNodeId,
          to: `artifact:${citation.evidenceId}`,
          type: "supports",
          detail: citation.value === null ? `${citation.file} › ${citation.path}` : `${citation.file} › ${citation.path} = ${citation.value}`,
        });
      }
      for (const citation of summary.conflicting) {
        edges.push({
          id: `contradicts:${accepted.resultId}:${citation.evidenceId}:${citation.path}`,
          from: claimNodeId,
          to: `artifact:${citation.evidenceId}`,
          type: "contradicts",
          detail: citation.value === null ? `${citation.file} › ${citation.path}` : `${citation.file} › ${citation.path} = ${citation.value}`,
        });
      }
    }

    const sal = summary.salReview;
    if (sal !== null) {
      const salNodeId = `sal:${run.runId}`;
      nodes.push({
        id: salNodeId,
        type: "sal",
        label: "Independent review (SAL)",
        summary: describeSalAgreement(sal),
        facts: [
          { label: "Status", value: sal.statusNote },
          { label: "Model", value: sal.model === null ? "none" : sal.source === "mock" ? `${sal.model} (synthetic mock)` : sal.model },
          { label: "Evidence reviewed", value: String(sal.evidenceReviewedCount) },
          {
            label: "SAL's view",
            value: sal.assessment === null ? "none — its draft was malformed or unsupported" : clampText(sal.assessment.statement),
          },
        ],
        notes: ["SAL is a second opinion only; it has no authority over this run or its answer.", ...sal.notes],
      });
      edges.push({ id: `review:${run.runId}`, from: runNodeId, to: salNodeId, type: "reviewed-by", detail: sal.statusNote });
      if (claimNodeId !== null && (sal.agreement === "agrees" || sal.agreement === "differs")) {
        edges.push({
          id: `sal-verdict:${run.runId}`,
          from: salNodeId,
          to: claimNodeId,
          type: sal.agreement,
          detail:
            sal.agreement === "agrees"
              ? `SAL reached the same label on its own (${sal.assessment?.label ?? draft?.domainLabel ?? "unknown"})`
              : `SAL said "${sal.assessment?.label ?? "unknown"}"; the accepted answer is "${draft?.domainLabel ?? "unknown"}"`,
        });
      }
    }
  }

  for (const [evidenceId, artifact] of artifacts) {
    nodes.push({
      id: `artifact:${evidenceId}`,
      type: "artifact",
      label: baseName(artifact.record.provenance.sourceId),
      summary: `${humanizeSegment(artifact.record.artifactKind)} artifact, ${formatByteLength(artifact.record.byteLength)}`,
      facts: artifactFacts(artifact),
      notes: [],
    });
  }

  return { nodes, edges };
}

const EDGE_WORD: Readonly<Record<MissionGraphEdgeType, string>> = {
  asked: "asked",
  read: "read",
  skipped: "could not use",
  produced: "answer",
  supports: "supports it",
  contradicts: "points the other way",
  "reviewed-by": "independent review (SAL)",
  agrees: "agrees with",
  differs: "stated a different label than",
};

/** Text outline of the graph for the terminal; the same data drives an interactive view. */
export function formatMissionGraph(graph: MissionEvidenceGraph): string[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const lines: string[] = [];
  const mission = byId.get("mission") ?? null;
  if (mission !== null) {
    lines.push(`ODYSSEY evidence graph`, `Mission:  ${mission.label}`, `Objective: ${mission.summary}`, "");
    lines.push(`● ${mission.label}`);
    for (const fact of mission.facts) lines.push(`    ${fact.label}: ${fact.value}`);
    lines.push("");
  }

  const runs = graph.nodes.filter((node) => node.type === "run");
  runs.forEach((run, runIndex) => {
    const last = runIndex === runs.length - 1;
    lines.push(`${last ? "└─" : "├─"} ${run.label} — ${run.summary}`);
    const fact = (label: string): string | null => run.facts.find((item) => item.label === label)?.value ?? null;
    lines.push(`│     Domain:  ${fact("Domain") ?? "unknown"}`);
    lines.push(`│     Question: ${fact("Question") ?? "unknown"}`);
    lines.push(`│     State: ${fact("State") ?? "unknown"} | Source: ${fact("Source") ?? "unknown"}`);
    for (const note of run.notes) lines.push(`│     ! ${note}`);

    const outgoing = graph.edges.filter((edge) => edge.from === run.id);
    outgoing.forEach((edge, edgeIndex) => {
      const target = byId.get(edge.to) ?? null;
      const branch = edgeIndex === outgoing.length - 1 ? "└─" : "├─";
      if (target === null) return;
      if (edge.type === "produced") {
        lines.push(`│     ${branch} ${EDGE_WORD.produced}: ${target.label}`);
        lines.push(`│     │     ${target.summary}`);
        for (const citationEdge of graph.edges.filter((item) => item.from === target.id)) {
          lines.push(`│     │       ${citationEdge.type === "supports" ? "✓" : "✗"} ${citationEdge.detail ?? ""}`);
        }
      } else if (edge.type === "reviewed-by") {
        lines.push(`│     ${branch} independent review (SAL) — ${target.summary}`);
        for (const fact of target.facts) lines.push(`│     │     ${fact.label}: ${fact.value}`);
      } else if (edge.type === "read") {
        lines.push(`│     ${branch} read → ${target.label} (${target.summary})`);
      } else {
        lines.push(`│     ${branch} ${EDGE_WORD[edge.type]} → ${target.label} (${edge.detail ?? target.summary})`);
      }
    });
    if (outgoing.length === 0) lines.push("│     (no evidence files were read)");
    if (!last) lines.push("│");
  });

  if (runs.length === 0) lines.push("(no runs yet)");

  return lines;
}
