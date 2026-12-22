/**
 * Operator-facing run summary (read model).
 *
 * Domain-independent presentation of persisted state: it never re-assesses,
 * never invents facts and preserves "unknown" for anything that was not
 * recorded. It depends on shared contracts and AE-35 usage accounting only;
 * harness and MONOLITH are imported as types so this module cannot act.
 */
import { describeContexts, describeUsage, usageLine } from "./context.ts";
import { aggregateUsageRecords } from "../ae35/index.ts";
import {
  decodeJsonPointerSegments,
  latestContextSnapshot,
  explicitReferenceOmissions,
  extractLineRangeText,
  isValidJsonPointer,
  isValidLineRangeSyntax,
  parseLineRange,
  resolveJsonPointer,
} from "../contracts/index.ts";
import type {
  AssessmentResultRecord,
  ContextOmission,
  DraftClaim,
  EvidenceCitation,
  EvidenceRecord,
  FailureDetail,
  RunRecord,
  RunState,
  SalAgreement,
  SalReviewRecord,
  SalReviewStatus,
  UnsupportedRepresentationRecord,
  UsageRecord,
  ValidationIssue,
} from "../contracts/index.ts";
import type { DomainCapability } from "../discovery/index.ts";
import type { RunExecutionOutcome } from "../harness/index.ts";
import type { RunInspectionView } from "../monolith/index.ts";
import { baseName, clampText, humanizeSegment, renderScalar } from "./text.ts";

const MAX_REJECTED_ISSUES_SHOWN = 6;

const STATE_NOTES: Readonly<Record<RunState | "unpersisted", string>> = {
  pending: "Not started yet.",
  running: "Still in progress.",
  suspended: "Paused — can be resumed.",
  completed: "Finished.",
  partial: "Finished, but some work could not be completed.",
  failed: "Stopped by an error.",
  cancelled: "Cancelled.",
  unpersisted: "Not saved — nothing was recorded.",
};

/** Plain-English note for a run state. */
export function runStateNote(state: RunState | "unpersisted"): string {
  return STATE_NOTES[state];
}

export interface RunSummaryInput {
  readonly contexts?: ReturnType<typeof describeContexts>;
  readonly missionId: string;
  readonly missionTitle: string | null;
  readonly missionObjective: string | null;
  readonly run: RunRecord | null;
  readonly state: RunState | "unpersisted";
  /** The single accepted claim of this run, when one was accepted. */
  readonly acceptedResult: AssessmentResultRecord | null;
  /** Rejected model output for this run (diagnostic, never an answer). */
  readonly rejectedResults: readonly AssessmentResultRecord[];
  readonly evidence: readonly EvidenceRecord[];
  readonly unsupportedRepresentations: readonly UnsupportedRepresentationRecord[];
  readonly omissions: readonly ContextOmission[];
  readonly referenceLimitations?: readonly string[];
  readonly usage: readonly UsageRecord[];
  readonly failure: FailureDetail | null;
  readonly resumable: boolean;
  /** Independent review (SAL) when the run opted in and a review row exists. */
  readonly salReview?: SalReviewRecord | null;
}

export interface CitationView {
  /** Evidence record the citation points into. */
  readonly evidenceId: string;
  /** File (or artifact) name the citation points into. */
  readonly file: string;
  readonly kind: string;
  /** Human-readable location, e.g. `Component › Version`, `Line 4` or `Lines 3–4`. */
  readonly path: string;
  /** The cited value as stored; null when it cannot be shown. */
  readonly value: string | null;
}

export interface RunCostView {
  readonly model: string | null;
  /** Provider requests including retries; null when any call has no recorded telemetry. */
  readonly calls: number | null;
  readonly latencyMs: number | null;
  /** Provider-reported token counts; null means the provider did not report it. */
  readonly inputTokens: number | null;
  readonly cachedTokens: number | null;
  readonly outputTokens: number | null;
  readonly reasoningTokens: number | null;
}

/** Independent review (SAL). A second opinion only: it never has authority over a run or claim. */
export interface SalReviewSection {
  readonly status: SalReviewStatus;
  readonly statusNote: string;
  /** "mock" for a synthetic critic, "model" for a real one, "none" when no critic ran. */
  readonly source: "mock" | "model" | "none";
  readonly model: string | null;
  readonly evidenceReviewedCount: number;
  /** Comparison against the accepted answer; null until an answer was accepted. */
  readonly agreement: SalAgreement | null;
  readonly comparedLabel: string | null;
  readonly assessment: {
    readonly label: string;
    readonly statement: string;
    readonly certainty: string;
    readonly why: readonly CitationView[];
    readonly conflicting: readonly CitationView[];
    readonly stillUnknown: readonly string[];
    readonly limitations: readonly string[];
  } | null;
  readonly notes: readonly string[];
  readonly validationIssues: readonly ValidationIssue[];
  /** Always false. SAL cannot accept, reject, redirect or resume anything. */
  readonly hasAuthority: false;
}

export interface RunSummaryView {
  readonly missionId: string;
  readonly missionTitle: string | null;
  readonly missionObjective: string | null;
  readonly runId: string | null;
  readonly state: RunState | "unpersisted";
  readonly stateNote: string;
  readonly domain: { readonly id: string; readonly revision: string } | null;
  readonly question: { readonly id: string; readonly description: string | null } | null;
  /** Who produced the answer: a synthetic mock, a real model, an operator, or nobody. */
  readonly source: { readonly kind: "mock" | "model" | "operator" | "none"; readonly model: string | null };
  readonly answer: {
    readonly label: string;
    readonly statement: string;
    readonly certainty: string;
    readonly severity: string;
    readonly exploitability: string;
  } | null;
  /** Evidence supporting the answer, in the order the domain requires it. */
  readonly why: readonly CitationView[];
  /** Evidence that points the other way. */
  readonly conflicting: readonly CitationView[];
  /** Prerequisites that were missing, in the domain's own words. */
  readonly stillUnknown: readonly string[];
  readonly limitations: readonly string[];
  /** Artifacts that were not used, and why. */
  readonly notUsed: readonly string[];
  readonly salReview: SalReviewSection | null;
  readonly postReview: NonNullable<AssessmentResultRecord["postReview"]> | null;
  readonly contexts: ReturnType<typeof describeContexts>;
  readonly operations: ReturnType<typeof describeUsage>;
  readonly rejected: readonly ValidationIssue[];
  readonly failure: FailureDetail | null;
  /** null when no real model was called (no token usage exists). */
  readonly cost: RunCostView | null;
  readonly evidenceCount: number;
  readonly resumable: boolean;
}

function resolvePointerValue(record: EvidenceRecord, locator: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.rawContent);
  } catch {
    return null;
  }
  const resolution = resolveJsonPointer(parsed, locator);
  return resolution.found ? clampText(renderScalar(resolution.value)) : null;
}

function describeCitation(
  citation: EvidenceCitation,
  evidenceById: ReadonlyMap<string, EvidenceRecord>,
): CitationView {
  const record = evidenceById.get(citation.evidenceId) ?? null;
  const file = record === null ? citation.evidenceId : baseName(record.provenance.sourceId);
  const kind = record === null ? citation.role : record.artifactKind;

  if (isValidLineRangeSyntax(citation.locator)) {
    const range = parseLineRange(citation.locator);
    const text = record === null ? null : extractLineRangeText(record.rawContent, citation.locator);
    return {
      evidenceId: citation.evidenceId,
      file,
      kind,
      path: range === null ? citation.locator : range.startLine === range.endLine ? `Line ${range.startLine}` : `Lines ${range.startLine}–${range.endLine}`,
      value: text === null ? null : clampText(text),
    };
  }

  if (isValidJsonPointer(citation.locator)) {
    const segments = decodeJsonPointerSegments(citation.locator);
    return {
      evidenceId: citation.evidenceId,
      file,
      kind,
      path: segments.length === 0 ? "Whole document" : segments.map(humanizeSegment).join(" › "),
      value: record === null ? null : resolvePointerValue(record, citation.locator),
    };
  }

  return { evidenceId: citation.evidenceId, file, kind, path: citation.locator, value: null };
}

function describeCitations(
  citations: readonly EvidenceCitation[],
  evidenceById: ReadonlyMap<string, EvidenceRecord>,
): CitationView[] {
  return citations.map((citation) => describeCitation(citation, evidenceById));
}

function sourceOf(result: AssessmentResultRecord | null): RunSummaryView["source"] {
  if (result === null) return { kind: "none", model: null };
  const model = result.modelIdentity;
  if (result.syntheticMock) return { kind: "mock", model };
  const actor = result.draft?.attribution.actorKind ?? "model";
  return { kind: actor === "operator" ? "operator" : "model", model };
}

function buildCost(
  usage: readonly UsageRecord[],
  result: AssessmentResultRecord | null,
): RunCostView | null {
  const agg = aggregateUsageRecords(usage);
  if (agg.providerOperationsCount === 0) return null;
  let model: string | null = result?.modelIdentity ?? null;
  const providerCalls = usage.filter(r => !r.syntheticMock && (r.operation.startsWith("hal.") || r.operation.startsWith("sal.")));
  const complete = (field: "cacheRead" | "reasoning") =>
    providerCalls.every(r => !r.telemetry?.usagePartial && r.providerTokens[field] !== null);
  let everyCallCounted = true;
  for (const record of usage) {
    if (record.operation.startsWith("hal.") || record.operation.startsWith("sal.")) {
      if (record.modelIdentity !== null) model = record.modelIdentity;
      if (!record.syntheticMock && record.telemetry === null) everyCallCounted = false;
    }
  }
  return {
    model,
    // A request count is only a fact when every real call was measured; otherwise it is unknown.
    calls: everyCallCounted ? agg.totalProviderRequests : null,
    latencyMs: agg.totalProviderLatencyMs,
    inputTokens: agg.totalProviderInputTokens,
    cachedTokens: complete("cacheRead") ? agg.reportedProviderCacheReadTokens : null,
    outputTokens: agg.totalProviderOutputTokens,
    reasoningTokens: complete("reasoning") ? agg.reportedProviderReasoningTokens : null,
  };
}

function describeSalReview(
  record: SalReviewRecord | null,
  evidenceById: ReadonlyMap<string, EvidenceRecord>,
): SalReviewSection | null {
  if (record === null) return null;
  const statusNotes: Readonly<Record<SalReviewStatus, string>> = {
    reviewed: "Completed — read the evidence independently, before any answer was drafted.",
    skipped: `Not run — ${record.reason ?? "no reason recorded"}`,
    unavailable: "Not available — no critic model is configured.",
    denied: `Blocked by policy — ${record.reason ?? "no reason recorded"}`,
    failed: `Failed — ${record.reason ?? "no detail recorded"}`,
  };
  const assessment = record.assessment;
  return {
    status: record.status,
    statusNote: statusNotes[record.status],
    source: record.adapterId === null ? "none" : record.syntheticMock ? "mock" : "model",
    model: record.modelIdentity,
    evidenceReviewedCount: record.evidenceReviewedIds.length,
    agreement: record.agreement,
    comparedLabel: record.comparedLabel,
    assessment:
      assessment === null
        ? null
        : {
            label: assessment.label,
            statement: assessment.statement,
            certainty: assessment.certainty,
            why: describeCitations(assessment.supportingCitations, evidenceById),
            conflicting: describeCitations(assessment.contradictoryCitations, evidenceById),
            stillUnknown: [...assessment.missingRequirements],
            limitations: [...assessment.limitations],
          },
    notes: [...record.notes],
    validationIssues: [...record.validationIssues],
    hasAuthority: false,
  };
}

function rejectedIssues(results: readonly AssessmentResultRecord[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const result of results) {
    issues.push(...result.structuralIssues);
    if (result.domainSupport !== null && !result.domainSupport.supported) {
      issues.push(...result.domainSupport.issues);
    }
  }
  return issues;
}

export function buildRunSummary(
  input: RunSummaryInput,
  domain: DomainCapability | null = null,
): RunSummaryView {
  const evidenceById = new Map<string, EvidenceRecord>(
    input.evidence.map((record) => [record.evidenceId, record] as const),
  );
  const accepted = input.acceptedResult;
  const draft: DraftClaim | null = accepted?.draft ?? null;

  const domainId = input.run?.pinned.domainId ?? null;
  const questionId = input.run?.pinned.questionId ?? null;
  const questionSpec =
    domain !== null && questionId !== null
      ? domain.declaration.questions.find((question) => question.questionId === questionId) ?? null
      : null;

  // An artifact that could not be interpreted is reported once, with the precise reason.
  const captureId = (sourceId: string): string => sourceId.replace(/\.[^./]+$/, "");
  const unsupportedKeys = new Set(
    input.unsupportedRepresentations.map((record) => `${captureId(record.sourceId)}|${record.artifactKind}`),
  );
  const notUsed: string[] = [];
  for (const omission of input.omissions) {
    if (unsupportedKeys.has(`${captureId(omission.sourceId)}|${omission.artifactKind}`)) continue;
    notUsed.push(`${omission.sourceId} (${omission.artifactKind}) was left out of the model's context: ${omission.reason}`);
  }
  for (const unsupported of input.unsupportedRepresentations) {
    notUsed.push(
      `${unsupported.sourceId} (${unsupported.artifactKind}, ${unsupported.mediaType}) could not be interpreted and was not used: ${unsupported.reason}`,
    );
  }

  return {
    missionId: input.missionId,
    missionTitle: input.missionTitle,
    missionObjective: input.missionObjective,
    runId: input.run?.runId ?? null,
    state: input.state,
    stateNote: STATE_NOTES[input.state],
    domain:
      domainId === null
        ? null
        : { id: domainId, revision: input.run?.pinned.domainRevision ?? "unknown" },
    question:
      questionId === null
        ? null
        : { id: questionId, description: questionSpec?.description ?? null },
    source: sourceOf(accepted),
    postReview: (accepted ?? input.rejectedResults[0])?.postReview ?? null,
    contexts: input.contexts ?? [],
    operations: describeUsage(input.usage),
    answer:
      draft === null
        ? null
        : {
            label: draft.domainLabel,
            statement: accepted?.postReview?.finalWording ?? draft.statement,
            certainty: draft.certainty,
            severity: draft.severity,
            exploitability: draft.exploitability,
          },
    why: describeCitations(draft?.supportingCitations ?? [], evidenceById),
    conflicting: describeCitations(draft?.contradictoryCitations ?? [], evidenceById),
    stillUnknown: (draft?.missingPrerequisites ?? []).map((item) => item.description),
    limitations: [...(draft?.limitations ?? []), ...(input.referenceLimitations ?? [])],
    notUsed,
    salReview: describeSalReview(input.salReview ?? null, evidenceById),
    rejected: rejectedIssues(input.rejectedResults),
    failure: input.failure,
    cost: buildCost(input.usage, accepted ?? input.rejectedResults[0] ?? null),
    evidenceCount: input.evidence.length,
    resumable: input.resumable,
  };
}

/** Adapter for the outcome of a run/resume/reassess command. */
export function summaryInputFromOutcome(
  outcome: RunExecutionOutcome,
  persisted: RunInspectionView | null,
): RunSummaryInput {
  const snapshots = persisted?.contextSnapshots ?? [];
  const snapshot = latestContextSnapshot(snapshots) ??
    (outcome.contextProvenance?.consumer === "sal" ? null : outcome.contextProvenance);
  const review = latestContextSnapshot(snapshots, "sal") ?? outcome.salContextProvenance;
  return {
    missionId: outcome.missionId,
    missionTitle: persisted?.mission.title ?? null,
    missionObjective: persisted?.mission.objective ?? null,
    run: outcome.run,
    state: outcome.state,
    acceptedResult: outcome.acceptedResult,
    rejectedResults: outcome.rejectedResult === null ? [] : [outcome.rejectedResult],
    evidence: persisted?.evidence ?? [],
    unsupportedRepresentations: persisted?.unsupportedRepresentations ?? [],
    omissions: snapshot?.omissions ?? [],
    referenceLimitations: explicitReferenceOmissions(snapshot, review),
    contexts: describeContexts(snapshot, review),
    usage: outcome.usage,
    failure: outcome.failure ?? outcome.run?.failure ?? null,
    resumable: outcome.resumable,
    salReview: persisted?.salReview ?? null,
  };
}

/** Adapter for a persisted inspection view. */
export function summaryInputFromInspection(view: RunInspectionView): RunSummaryInput {
  const snapshot = latestContextSnapshot(view.contextSnapshots);
  return {
    missionId: view.mission.missionId,
    missionTitle: view.mission.title,
    missionObjective: view.mission.objective,
    run: view.run,
    state: view.run.state,
    acceptedResult: view.acceptedResults[view.acceptedResults.length - 1] ?? null,
    rejectedResults: view.rejectedResults,
    evidence: view.evidence,
    unsupportedRepresentations: view.unsupportedRepresentations,
    omissions: snapshot?.omissions ?? [],
    referenceLimitations: explicitReferenceOmissions(snapshot, latestContextSnapshot(view.contextSnapshots, "sal")),
    contexts: describeContexts(snapshot, latestContextSnapshot(view.contextSnapshots, "sal")),
    usage: view.usage,
    failure: view.run.failure,
    resumable: view.run.state === "suspended" && view.latestCheckpoint?.resumable === true,
    salReview: view.salReview,
  };
}

function formatCount(value: number | null): string {
  return value === null ? "unknown" : String(value);
}

function formatDuration(latencyMs: number | null): string {
  if (latencyMs === null) return "unknown";
  return latencyMs >= 10_000 ? `${(latencyMs / 1000).toFixed(1)} s` : `${latencyMs} ms`;
}

function describeSource(source: RunSummaryView["source"]): string {
  if (source.kind === "mock") return "Synthetic mock — NOT a real model's judgement";
  if (source.kind === "model") return `Model: ${source.model ?? "unknown"}`;
  if (source.kind === "operator") return "Operator-authored";
  return "None";
}

/** Plain-English comparison of SAL's view with the accepted answer. */
export function describeSalAgreement(section: SalReviewSection): string {
  if (section.agreement === null) return "No comparison yet — this run has no accepted answer.";
  if (section.agreement === "agrees") return "Agrees with the accepted answer (same label).";
  if (section.agreement === "differs") {
    return `Disagrees with the accepted answer (SAL said "${section.assessment?.label ?? "unknown"}"). The answer still stands on its own evidence; disagreement is not proof either way.`;
  }
  return "No verdict against the accepted answer — SAL's own draft was malformed or unsupported.";
}

function formatCitationList(citations: readonly CitationView[]): string[] {
  return citations.map((citation, index) => {
    const where = citation.path === "Whole document" ? citation.path : `${citation.file} › ${citation.path}`;
    return citation.value === null
      ? `  ${index + 1}. ${where}`
      : `  ${index + 1}. ${where} = ${citation.value}`;
  });
}

/** Concise, human-readable default rendering; `--verbose` keeps the technical view. */
export function formatRunSummary(view: RunSummaryView): string {
  const lines: string[] = [];
  const section = (title: string): void => {
    lines.push("");
    lines.push(title);
  };

  lines.push("ODYSSEY run result");
  lines.push(`State:    ${view.state}${view.state === "unpersisted" ? "" : ` — ${view.stateNote}`}`);
  lines.push(`Mission:  ${view.missionTitle ?? view.missionId}`);
  if (view.runId !== null) lines.push(`Run:      ${view.runId}`);
  if (view.domain !== null) lines.push(`Domain:   ${view.domain.id} (${view.domain.revision})`);
  if (view.question !== null) {
    lines.push(
      `Question: ${view.question.description ?? view.question.id}`,
    );
  }

  const result = view.answer === null ? null : view.source;
  if (result !== null) {
    section("Answer");
    lines.push(`  ${view.answer!.label.toUpperCase()}`);
    lines.push(`  ${view.answer!.statement}`);
    lines.push(
      `  Confidence: ${view.answer!.certainty} | Severity: ${view.answer!.severity} | Exploitability: ${view.answer!.exploitability}`,
    );
    lines.push(`  Source: ${describeSource(view.source)}`);
  } else if (view.state === "completed") {
    section("Answer");
    lines.push("  No answer was accepted for this run.");
  }

  if (view.why.length > 0) {
    section("Why — evidence behind the answer");
    lines.push(...formatCitationList(view.why));
  }
  if (view.conflicting.length > 0) {
    section("Evidence that points the other way");
    lines.push(...formatCitationList(view.conflicting));
  }
  if (view.stillUnknown.length > 0) {
    section("Still unknown");
    for (const item of view.stillUnknown) lines.push(`  - ${item}`);
  }
  if (view.limitations.length > 0) {
    section("Limits of this answer");
    for (const item of view.limitations) lines.push(`  - ${item}`);
  }
  if (view.notUsed.length > 0) {
    section("Not used");
    for (const item of view.notUsed) lines.push(`  - ${item}`);
  }

  if (view.salReview !== null) {
    const sal = view.salReview;
    section("Independent review — SAL");
    lines.push(`  Status:   ${sal.statusNote}`);
    lines.push(`  Model:    ${sal.model ?? "none"}${sal.source === "mock" ? " (synthetic mock — not a real model)" : ""}`);
    lines.push(`  Evidence reviewed: ${sal.evidenceReviewedCount} of ${view.evidenceCount} files`);
    lines.push(`  Verdict:  ${describeSalAgreement(sal)}`);
    if (sal.assessment !== null) {
      lines.push(`  SAL's view: ${sal.assessment.statement}`);
      lines.push(...formatCitationList(sal.assessment.why));
    }
    if (sal.validationIssues.length > 0) {
      for (const issue of sal.validationIssues.slice(0, MAX_REJECTED_ISSUES_SHOWN)) {
        lines.push(`  Problem in SAL's draft: ${issue.message} [${issue.code}]`);
      }
    }
    for (const note of sal.notes) lines.push(`  Note: ${note}`);
    lines.push("  SAL is a second opinion only: it has no authority over this result.");
  }

  if (view.postReview) {
    const post = view.postReview;
    section("SAL draft review");
    lines.push("  " + post.status + " · " + post.disposition + " · " + (post.reason ?? post.triggers.join(", ")));
    if (post.proposal) lines.push("  Critic (" + (post.proposal.supported ? "supported" : "unsupported") + ") " + post.proposal.statement);
    for (const note of post.objections) lines.push("  Objection · " + note);
    for (const c of post.citations) lines.push("  Support · " + c.evidenceId + " " + JSON.stringify(c.locator));
    for (const c of post.contrary) lines.push("  Contrary · " + c.evidenceId + " " + JSON.stringify(c.locator));
    if (post.original !== post.finalWording) lines.push("  Original draft · " + post.original);
  }

  if (view.rejected.length > 0) {
    section("Model output that was rejected (not an answer)");
    for (const issue of view.rejected.slice(0, MAX_REJECTED_ISSUES_SHOWN)) {
      lines.push(`  - ${issue.message} [${issue.code}]`);
    }
    if (view.rejected.length > MAX_REJECTED_ISSUES_SHOWN) {
      lines.push(`  … and ${view.rejected.length - MAX_REJECTED_ISSUES_SHOWN} more (use --verbose).`);
    }
  }

  if (view.failure !== null) {
    section("What went wrong");
    lines.push(`  ${view.failure.message} [${view.failure.code}]`);
    lines.push(`  Can be resumed: ${view.resumable ? "yes" : "no"}`);
  } else if (view.state === "suspended") {
    lines.push("");
    lines.push(`Can be resumed: ${view.resumable ? "yes" : "no"}`);
  }

  if (view.contexts.length) section("Context · estimated units");
  for (const context of view.contexts) {
    lines.push("  " + context.consumer + " · " + Object.entries(context.layers).map(([k,v]) => k + "=" + v).join(", "));
    for (const h of context.history) lines.push("  History · " + h.recordId + " · " + (h.runId ?? "mission"));
    for (const k of context.references) lines.push("  Reference · " + k.sourceId + (k.lineStart ? " lines " + k.lineStart + "-" + k.lineEnd : ""));
    if (context.excludedOutcomes) lines.push("  Withheld outcomes · " + context.excludedOutcomes);
    for (const item of context.exclusions) lines.push("  Excluded · " + item.reason);
  }
  section("Cost");
  for (const row of view.operations) lines.push("  " + usageLine(row));
  if (view.cost === null) {
    lines.push("  No real model calls — no token usage to report.");
  } else {
    const cost = view.cost;
    lines.push(`  Model: ${cost.model ?? "unknown"} | Requests: ${cost.calls ?? "unknown"} | Time: ${formatDuration(cost.latencyMs)}`);
    const cached = cost.cachedTokens === null ? "" : ` (${cost.cachedTokens} from cache)`;
    const reasoning =
      cost.reasoningTokens === null ? "" : ` (${cost.reasoningTokens} reasoning)`;
    lines.push(`  Tokens in: ${formatCount(cost.inputTokens)}${cached} | out: ${formatCount(cost.outputTokens)}${reasoning}`);
  }
  lines.push(`  Evidence files read: ${view.evidenceCount}`);

  return lines.join("\n");
}
