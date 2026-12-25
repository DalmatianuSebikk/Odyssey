/**
 * Field-Web Cognition Engine, Mathematical Reasoning, SAL Red-Team Critic & Learning Bridge.
 *
 * Reconnects Odyssey's core Cognition Engine (`src/reasoning/`, `src/sal/`, MONOLITH
 * reasoning records, dependency analysis, and Brier calibration) to live `field-web`
 * red-teaming and 0-day hunting surveys.
 */
import type { ChandraSupervisor } from "../chandra/index.ts";
import {
  createEvidenceState,
  createQualitativeUncertainty,
  deriveAssessmentRevisionId,
  deriveStableId,
  evidenceReferenceFromRecord,
  extractSurfaceFromFieldAcquisition,
  hashCanonicalValue,
  type AssessmentRevisionRecord,
  type EvidenceRecord,
  type FoundationalReasoningRecord,
  type HypothesisRecord,
  type IsoTimestamp,
  type RunRecord,
  type SurfaceLedgerSummary,
} from "../contracts/index.ts";
import { engagementMissionFamily, type EngagementRevision } from "../contracts/engagement.ts";
import { isFieldWebEvidenceItem, parseFieldWebAcquisition, type FieldWebAcquisition } from "../contracts/field-web.ts";
import type { MissionReport } from "../contracts/mission-report.ts";
import type { MonolithStore } from "../monolith/store.ts";
import {
  HeuristicRegistry,
  MEAN,
  deriveEvidenceDependencies,
  summarizeEvidenceDependencies,
  triageFindings,
  type FindingTriageReport,
} from "../reasoning/index.ts";
import { commitHeuristicEvaluation } from "./heuristic-workflow.ts";
import { calculationRequestAudit, runRequestedCalculationsStep } from "./calculation-workflow.ts";

export const FIELD_COGNITION_PRODUCER = "odyssey.field-web-cognition";
export const FIELD_COGNITION_METHOD = "field-web-cognition-v1";

export interface FieldRedTeamHypothesisSpec {
  readonly key: string;
  readonly label: string;
  readonly statement: string;
  readonly supported: boolean;
  readonly contradicted: boolean;
  readonly evidence: readonly EvidenceRecord[];
  readonly rationale: string;
}

export interface SalRedTeamCritique {
  readonly reviewedAt: IsoTimestamp;
  readonly observationsCount: number;
  readonly verifiedExecutionsCount: number;
  readonly corroboratedHypotheses: readonly string[];
  readonly unverifiedReportClaims: readonly string[];
  readonly rejectedFalsePositives: readonly string[];
  readonly untestedAttackSurface: readonly string[];
  readonly brierCalibrationProxy: number | null;
  readonly bayesianBrierLoss: number | null;
  readonly triageReport: FindingTriageReport;
  readonly verdict: "corroborated" | "needs-poc-verification" | "insufficient-evidence";
}

function isVerifiedToolExecution(item: EvidenceRecord): boolean {
  if (
    item.artifactKind !== "python-result" &&
    item.artifactKind !== "field-command-result" &&
    item.artifactKind !== "command-result"
  ) return false;
  try {
    const parsed = JSON.parse(item.rawContent) as Record<string, unknown>;
    return parsed["status"] === "succeeded" || parsed["exitCode"] === 0;
  } catch {
    return false;
  }
}

function parseObservedAcquisitions(evidence: readonly EvidenceRecord[]): { item: EvidenceRecord; acquisition: FieldWebAcquisition }[] {
  const out: { item: EvidenceRecord; acquisition: FieldWebAcquisition }[] = [];
  for (const item of evidence) {
    if (!isFieldWebEvidenceItem(item)) continue;
    try {
      const acquisition = parseFieldWebAcquisition(JSON.parse(item.rawContent));
      if (acquisition.outcome === "observed") out.push({ item, acquisition });
    } catch {
      // Ignore non-acquisition evidence items (e.g. mission reports, python/shell results).
    }
  }
  return out;
}

function buildFieldHypotheses(
  observed: readonly { item: EvidenceRecord; acquisition: FieldWebAcquisition }[],
  verifiedToolEvidence: readonly EvidenceRecord[],
): FieldRedTeamHypothesisSpec[] {
  const sensitiveHits = observed.filter(({ acquisition }) => acquisition.sensitive || acquisition.checks.some((c) => c.id === "sensitive-exposure" && c.status === "fail"));
  const domSinkHits = observed.filter(({ acquisition }) => (acquisition.surface?.jsSinks.length ?? 0) > 0);
  const hiddenInputOrApiHits = observed.filter(
    ({ acquisition }) => (acquisition.surface?.inlineEndpoints.length ?? 0) > 0 || (acquisition.surface?.hiddenInputs.length ?? 0) > 0,
  );
  const serverFaultHits = observed.filter(({ acquisition }) => (acquisition.status !== null && acquisition.status >= 500) || acquisition.checks.some((c) => c.id === "server-error" && c.status === "fail"));
  const headerOrCookieFails = observed.filter(({ acquisition }) => acquisition.checks.some((c) => c.status === "fail"));

  const allItems = observed.map((entry) => entry.item);
  return [
    {
      key: "sensitive-exposure",
      label: "sensitive-or-auth-exposure",
      statement: "In-scope target exposes sensitive files, credentials, or weak authentication boundaries.",
      supported: sensitiveHits.length > 0,
      contradicted: false,
      evidence: sensitiveHits.length > 0 ? sensitiveHits.map((e) => e.item) : allItems.slice(0, 1),
      rationale: sensitiveHits.length > 0
        ? `${sensitiveHits.length} observed response(s) triggered sensitive-exposure detection.`
        : "No sensitive path exposure observed so far.",
    },
    {
      key: "client-dom-sink",
      label: "client-side-dom-sink",
      statement: "In-scope HTML/JS exposes dangerous client-side DOM or code-evaluation sinks requiring PoC verification.",
      supported: domSinkHits.length > 0,
      contradicted: false,
      evidence: domSinkHits.length > 0 ? domSinkHits.map((e) => e.item) : allItems.slice(0, 1),
      rationale: domSinkHits.length > 0
        ? `Detected JS sinks (${[...new Set(domSinkHits.flatMap((e) => e.acquisition.surface?.jsSinks ?? []))].join(", ")}) across ${domSinkHits.length} page(s).`
        : "No dangerous inline JS sinks observed so far.",
    },
    {
      key: "server-fault-signal",
      label: "server-fault-or-injection-signal",
      statement: "In-scope endpoint produces 5xx faults or unhandled exceptions indicating potential injection or logic bugs.",
      supported: serverFaultHits.length > 0,
      contradicted: false,
      evidence: serverFaultHits.length > 0 ? serverFaultHits.map((e) => e.item) : allItems.slice(0, 1),
      rationale: serverFaultHits.length > 0
        ? `${serverFaultHits.length} response(s) returned HTTP 5xx server faults.`
        : "No HTTP 5xx fault signals observed so far.",
    },
    {
      key: "attack-surface-hardening",
      label: "attack-surface-and-hardening-gaps",
      statement: "In-scope web surface exposes hidden API endpoints, hidden form parameters, or failed security checks.",
      supported: hiddenInputOrApiHits.length > 0 || headerOrCookieFails.length > 0,
      contradicted: observed.length > 0 && hiddenInputOrApiHits.length === 0 && headerOrCookieFails.length === 0 && verifiedToolEvidence.length > 0,
      evidence: (hiddenInputOrApiHits.length > 0 ? hiddenInputOrApiHits : headerOrCookieFails.length > 0 ? headerOrCookieFails : observed).map((e) => e.item),
      rationale:
        hiddenInputOrApiHits.length > 0 || headerOrCookieFails.length > 0
          ? `Observed ${hiddenInputOrApiHits.length} page(s) with hidden inputs/JS API endpoints and ${headerOrCookieFails.length} page(s) with failed security checks.`
          : "All observed pages passed baseline security checks with no hidden endpoints discovered.",
    },
  ];
}

/**
 * Synchronize MONOLITH Cognition Engine records (hypotheses, revisions, deterministic
 * mathematical MEAN metrics) for a live `field-web` survey run.
 */
export function syncFieldWebCognition(input: {
  readonly store: MonolithStore;
  readonly supervisor: ChandraSupervisor;
  readonly run: RunRecord;
  readonly engagement: EngagementRevision;
  readonly now: IsoTimestamp;
}): {
  readonly hypothesisCount: number;
  readonly calculationPersisted: boolean;
  readonly dependencySummary: ReturnType<typeof summarizeEvidenceDependencies>;
  readonly surfaceSummary: SurfaceLedgerSummary;
} {
  const { store, supervisor, run, engagement, now } = input;
  const missionId = run.missionId;
  const family = engagementMissionFamily(engagement);
  const allEvidence = store.listEvidence(missionId, run.runId);
  const observed = parseObservedAcquisitions(allEvidence);
  const verifiedToolEvidence = allEvidence.filter(isVerifiedToolExecution);
  const existing = store.listReasoningRecords(missionId, run.runId);

  // Sync field scope exclusions & discovered surface into the shared MONOLITH Surface Ledger (< 2 ms).
  if (engagement.fieldScope?.excludePaths.length) {
    for (const excludePath of engagement.fieldScope.excludePaths) {
      store.recordMissionExclusion(
        missionId,
        {
          kind: "path-prefix",
          pattern: excludePath,
          reason: "Excluded by field-web engagement scope.",
          source: "field-scope",
        },
        now,
      );
    }
  }
  if (observed.length > 0) {
    const surfaceBatch = observed.flatMap(({ item, acquisition }) =>
      extractSurfaceFromFieldAcquisition(acquisition, item.evidenceId),
    );
    if (surfaceBatch.length > 0) {
      store.upsertSurfaceEntries(missionId, surfaceBatch, now);
    }
  }

  if (observed.length === 0) {
    const dep = summarizeEvidenceDependencies({
      evidence: allEvidence.map((item) => ({ evidenceId: item.evidenceId, contentHash: item.contentHash, sourceId: item.provenance.sourceId })),
      report: deriveEvidenceDependencies(missionId, existing),
      maxExamples: 4,
    });
    return {
      hypothesisCount: 0,
      calculationPersisted: false,
      dependencySummary: dep,
      surfaceSummary: store.summarizeMissionSurface(missionId),
    };
  }

  const primaryDigest = hashCanonicalValue({
    observed: observed.map(({ item }) => ({ evidenceId: item.evidenceId, contentHash: item.contentHash })),
    verifiedTools: verifiedToolEvidence.map((item) => ({ evidenceId: item.evidenceId, contentHash: item.contentHash })),
  });
  const observations = existing.filter((r) => r.kind === "observation");
  const obsByEvidence = new Map<string, string[]>();
  for (const obs of observations) {
    for (const ref of obs.evidenceRefs) {
      const list = obsByEvidence.get(ref.evidenceId) ?? [];
      list.push(obs.observationId);
      obsByEvidence.set(ref.evidenceId, list);
    }
  }

  const specs = buildFieldHypotheses(observed, verifiedToolEvidence);
  const newRecords: FoundationalReasoningRecord[] = [];
  const existingHypotheses = new Map(
    existing.filter((r): r is HypothesisRecord => r.kind === "hypothesis").map((h) => [h.hypothesisId, h]),
  );
  const existingRevisions = existing.filter((r): r is AssessmentRevisionRecord => r.kind === "assessment-revision");

  for (const spec of specs) {
    const hypothesisId = deriveStableId("hyp", [missionId, run.runId, FIELD_COGNITION_METHOD, spec.key]);
    const evidenceIds = spec.evidence.map((e) => e.evidenceId);
    const matchingObsIds = [...new Set(evidenceIds.flatMap((id) => obsByEvidence.get(id) ?? []))];
    const evidenceRefs = spec.evidence.slice(0, 8).map((e) => evidenceReferenceFromRecord(e, "/outcome", "response"));
    // CHANDRA requires hasSupport === (supportingObservationIds.length > 0) and hasContradiction === (contradictingObservationIds.length > 0).
    const hasSupport = spec.supported && matchingObsIds.length > 0;
    const hasContradiction = spec.contradicted && matchingObsIds.length > 0;
    const evidenceState = createEvidenceState({ hasSupport, hasContradiction });
    const certainty = hasSupport ? "evidence-backed" : hasContradiction ? "refuted" : "unknown";

    if (!existingHypotheses.has(hypothesisId)) {
      const hyp: HypothesisRecord = {
        kind: "hypothesis",
        hypothesisId,
        missionId,
        runId: run.runId,
        domainId: run.pinned.domainId,
        questionId: run.pinned.questionId,
        missionFamily: family,
        statement: spec.statement,
        domainLabel: spec.label,
        status: hasSupport ? "supported" : hasContradiction ? "refuted" : "under-evaluation",
        evidenceState,
        supportingObservationIds: hasSupport ? matchingObsIds : [],
        contradictingObservationIds: hasContradiction ? matchingObsIds : [],
        evidenceRefs,
        gaps: [],
        uncertainty: createQualitativeUncertainty({
          qualitativeLevel: certainty,
          rationale: spec.rationale,
          unavailableReason: "Field-web observations are qualitative until corroborated by active PoC execution.",
        }),
        attribution: {
          sourceKind: "deterministic",
          producerId: FIELD_COGNITION_PRODUCER,
          algorithmId: FIELD_COGNITION_METHOD,
          algorithmVersion: "1",
          inputDigest: primaryDigest,
        },
        limitations: ["Derived deterministically from committed field-web acquisitions; active PoC verification in Docker is required for exploitability proof."],
        createdAt: now,
        updatedAt: now,
      };
      newRecords.push(hyp);
    }

    const priorRevs = existingRevisions
      .filter((r) => r.hypothesisId === hypothesisId)
      .sort((a, b) => a.revisionNumber - b.revisionNumber);
    const lastRev = priorRevs.at(-1) ?? null;
    if (!lastRev || lastRev.attribution.sourceKind !== "deterministic" || lastRev.attribution.inputDigest !== primaryDigest) {
      const revisionNumber = (lastRev?.revisionNumber ?? 0) + 1;
      const previousRevisionId = lastRev?.revisionId ?? null;
      const rev: AssessmentRevisionRecord = {
        kind: "assessment-revision",
        revisionId: deriveAssessmentRevisionId({ missionId, runId: run.runId, hypothesisId, revisionNumber, previousRevisionId }),
        missionId,
        runId: run.runId,
        domainId: run.pinned.domainId,
        domainRevision: run.pinned.domainRevision,
        dcsVersion: run.pinned.dcsVersion,
        questionId: run.pinned.questionId,
        missionFamily: family,
        hypothesisId,
        previousRevisionId,
        revisionNumber,
        lifecycle: verifiedToolEvidence.length > 0 && spec.supported ? "reviewed" : "under-assessment",
        certainty,
        evidenceState,
        uncertainty: createQualitativeUncertainty({
          qualitativeLevel: certainty,
          rationale: spec.rationale,
          unavailableReason: "Field-web hypotheses require deterministic PoC execution before probability calibration.",
        }),
        supportingObservationIds: hasSupport ? matchingObsIds : [],
        contradictingObservationIds: hasContradiction ? matchingObsIds : [],
        heuristicEvaluationIds: [],
        evidenceRefs,
        supportingEvidenceRefs: hasSupport ? evidenceRefs : [],
        contradictingEvidenceRefs: hasContradiction ? evidenceRefs : [],
        missingPrerequisites: verifiedToolEvidence.length === 0
          ? [{ code: "missing-poc", description: "No Docker verification script or command receipt committed yet.", affectedQuestionId: run.pinned.questionId }]
          : [],
        gaps: [],
        linkedClaimId: null,
        rationale: spec.rationale,
        limitations: ["Requires independent SAL critic review and reproducible PoC before reporting as confirmed vulnerability."],
        attribution: {
          sourceKind: "deterministic",
          producerId: FIELD_COGNITION_PRODUCER,
          algorithmId: FIELD_COGNITION_METHOD,
          algorithmVersion: "1",
          inputDigest: primaryDigest,
        },
        recordedAt: now,
      };
      newRecords.push(rev);
    }
  }

  if (newRecords.length > 0) {
    commitHeuristicEvaluation({
      store,
      supervisor,
      currentRun: run,
      records: newRecords,
      scopedEvidence: allEvidence,
      locatorSyntax: "json-pointer",
      now,
      onDecision: (decision) => store.recordAudit(decision.audit),
    });
  }

  // Deterministic mathematical calculation (MEAN failed-check / risk-signal rate across observed pages).
  let calculationPersisted = false;
  const riskVector: number[] = observed.map(({ acquisition }) => {
    const failedChecks = acquisition.checks.filter((c) => c.status === "fail").length;
    const sinkHits = acquisition.surface?.jsSinks.length ?? 0;
    return failedChecks > 0 || sinkHits > 0 || acquisition.sensitive || (acquisition.status !== null && acquisition.status >= 500) ? 1 : 0;
  });
  const meanValue = riskVector.reduce<number>((a, b) => a + b, 0) / riskVector.length;
  const alreadyComputed = existing.some(
    (r) =>
      r.kind === "reasoning-result" &&
      r.algorithm.algorithmId === MEAN.algorithm.algorithmId &&
      r.status === "computed" &&
      r.evidenceRefs.length === observed.length &&
      r.measurement?.value === meanValue,
  );
  if (!alreadyComputed) {
    const registry = new HeuristicRegistry();
    const calc = runRequestedCalculationsStep({
      store,
      supervisor,
      heuristicRegistry: registry,
      run,
      missionFamily: family,
      domainId: run.pinned.domainId,
      locatorSyntax: "json-pointer",
      evidence: observed.map((e) => e.item),
      now,
      calculations: [
        {
          algorithmId: MEAN.algorithm.algorithmId,
          version: MEAN.algorithm.version,
          input: riskVector,
          evidenceIds: observed.map((e) => e.item.evidenceId),
        },
      ],
    });
    store.recordAudit(
      calculationRequestAudit(
        {
          missionId,
          runId: run.runId,
          domainId: run.pinned.domainId,
          requested: 1,
          outcomes: calc.outcomes,
          persisted: calc.persisted,
          ...(calc.state === "rejected" ? { rejected: { code: calc.code ?? "unknown", reason: calc.reason ?? "Rejected" } } : {}),
        },
        now,
      ),
    );
    calculationPersisted = calc.state === "recorded" && calc.persisted.some((r) => r.status === "computed");
  }

  const latestRecords = store.listReasoningRecords(missionId, run.runId);
  const dependencySummary = summarizeEvidenceDependencies({
    evidence: allEvidence.map((item) => ({ evidenceId: item.evidenceId, contentHash: item.contentHash, sourceId: item.provenance.sourceId })),
    report: deriveEvidenceDependencies(missionId, latestRecords),
    maxExamples: 4,
  });

  return {
    hypothesisCount: specs.length,
    calculationPersisted,
    dependencySummary,
    surfaceSummary: store.summarizeMissionSurface(missionId),
  };
}

/**
 * Independent SAL Red-Team Critic over a `field-web` survey's evidence & HAL report.
 * Runs Odyssey's deterministic Bayesian Finding Triage Engine (`triageFindings`)
 * to reject public-by-design false positives, cap inflated severities, flag
 * unverified high-impact claims and untested surface, and compute exact Brier loss.
 */
export function critiqueFieldWebFindings(input: {
  readonly evidence: readonly EvidenceRecord[];
  readonly report: MissionReport | null;
  readonly now: IsoTimestamp;
}): SalRedTeamCritique {
  const observed = parseObservedAcquisitions(input.evidence);
  const verifiedExecutions = input.evidence.filter(isVerifiedToolExecution);
  const corroboratedHypotheses: string[] = [];
  const unverifiedReportClaims: string[] = [];
  const rejectedFalsePositives: string[] = [];
  const untestedAttackSurface: string[] = [];
  const knownPublicPaths = new Set<string>();
  const committedEvidenceIds = new Set<string>(input.evidence.map((e) => e.evidenceId));

  for (const { acquisition } of observed) {
    if (acquisition.status === 200 && !acquisition.sensitive) {
      for (const link of acquisition.links) {
        if (!link.inScope) continue;
        try {
          knownPublicPaths.add(new URL(link.target).pathname);
        } catch {
          // Ignore malformed link.
        }
      }
    }
    if (acquisition.sensitive) {
      corroboratedHypotheses.push(`Sensitive path ${acquisition.origin}${acquisition.path} returned HTTP ${acquisition.status}`);
    }
    if ((acquisition.surface?.jsSinks.length ?? 0) > 0 && verifiedExecutions.length === 0) {
      untestedAttackSurface.push(`${acquisition.path} exposes JS sinks (${acquisition.surface!.jsSinks.join(", ")}) without Docker PoC verification`);
    }
    if ((acquisition.surface?.hiddenInputs.length ?? 0) > 0 && verifiedExecutions.length === 0) {
      untestedAttackSurface.push(`${acquisition.path} has ${acquisition.surface!.hiddenInputs.length} hidden input(s) (${acquisition.surface!.hiddenInputs.slice(0, 3).map((h) => h.name).join(", ")}) not yet tested`);
    }
    if (acquisition.status !== null && acquisition.status >= 500 && verifiedExecutions.length === 0) {
      untestedAttackSurface.push(`${acquisition.path} returned HTTP ${acquisition.status} without follow-up fuzzing or PoC`);
    }
  }

  const reportFindings = input.report?.findings ?? [];
  const triageReport = triageFindings(
    reportFindings.map((finding, index) => ({
      id: `R-${index + 1}`,
      title: finding.title,
      claimedSeverity: finding.severity,
      evidence: finding.evidence,
    })),
    {
      verifiedToolExecutionsCount: verifiedExecutions.length,
      committedEvidenceIds,
      knownPublicPaths,
    },
  );

  for (const triaged of triageReport.findings) {
    if (triaged.verdict === "false-positive-public-content" || triaged.verdict === "business-context-required") {
      const msg = `False-positive / business-intent gate: "${triaged.title.slice(0, 80)}" (${triaged.claimedSeverity} -> ${triaged.recommendedSeverity}, P=${triaged.posteriorProbability}): ${triaged.reasons[0] ?? "Public content is not a vulnerability."}`;
      rejectedFalsePositives.push(msg);
      unverifiedReportClaims.push(msg);
    } else if (triaged.verdict === "needs-poc-verification") {
      unverifiedReportClaims.push(
        `Claim "${triaged.title.slice(0, 80)}" lacks a committed Docker Python/shell PoC receipt (P=${triaged.posteriorProbability}, cap=${triaged.recommendedSeverity}).`,
      );
    } else if (triaged.verdict === "severity-inflated") {
      const msg = `Severity inflated: "${triaged.title.slice(0, 80)}" (${triaged.claimedSeverity} -> ${triaged.recommendedSeverity}, P=${triaged.posteriorProbability}): ${triaged.reasons[0] ?? "Downgrade severity."}`;
      rejectedFalsePositives.push(msg);
      unverifiedReportClaims.push(msg);
    } else {
      corroboratedHypotheses.push(
        `Corroborated finding (${triaged.recommendedSeverity}, P=${triaged.posteriorProbability}): ${triaged.title.slice(0, 80)}`,
      );
    }
  }

  // Preserve brierCalibrationProxy (binary corroboration squared error) alongside exact Bayesian dataset Brier loss.
  let brierCalibrationProxy: number | null = null;
  if (triageReport.findings.length > 0) {
    const sumSq = triageReport.findings.reduce((acc, triaged) => {
      const outcome = triaged.verdict === "corroborated" ? 1 : 0;
      const err = 1 - outcome;
      return acc + err * err;
    }, 0);
    brierCalibrationProxy = Math.round((sumSq / triageReport.findings.length) * 1000) / 1000;
  }

  const verdict: SalRedTeamCritique["verdict"] =
    observed.length === 0
      ? "insufficient-evidence"
      : unverifiedReportClaims.length > 0 || untestedAttackSurface.length > 0
        ? "needs-poc-verification"
        : "corroborated";

  return {
    reviewedAt: input.now,
    observationsCount: observed.length,
    verifiedExecutionsCount: verifiedExecutions.length,
    corroboratedHypotheses: corroboratedHypotheses.slice(0, 12),
    unverifiedReportClaims: unverifiedReportClaims.slice(0, 12),
    rejectedFalsePositives: rejectedFalsePositives.slice(0, 12),
    untestedAttackSurface: untestedAttackSurface.slice(0, 12),
    brierCalibrationProxy,
    bayesianBrierLoss: triageReport.meanBrierLoss,
    triageReport,
    verdict,
  };
}
