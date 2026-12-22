/**
 * CHANDRA reasoning record-set boundary evaluation (M3.1A.1).
 *
 * Pure composition of the contract-level checks that gate a set of foundational
 * reasoning records before MONOLITH persists them:
 *
 *   1. mission boundary       - foreign records are never inspected
 *   2. historical run lineage  - which ancestor runs may be referenced
 *   3. structural validation   - record shape, attribution anti-spoofing
 *                                (model origin is declared by the trusted producer)
 *   4. reference integrity     - dangling, cross-run, cross-mission, cycles
 *   5. locator resolution      - evidence locators resolve in scoped payloads
 *   6. runtime trust stamping  - only here, on success, with a trusted identity
 *
 * The module has no dependencies beyond the shared contracts; audit construction
 * and policy ownership stay in `ChandraSupervisor`. MONOLITH independently
 * re-checks reference integrity inside its write transaction (persistence is the
 * last line of defense; this boundary is the policy decision).
 */

import {
  MAX_RUN_LINEAGE_DEPTH,
  getReasoningNodeId,
  resolvePermittedHistoricalRuns,
  toEvidenceNodeIndexEntry,
  validateEvidenceLocator,
  validateFoundationalReasoningRecord,
  validateReasoningRecordIntegrity,
  type EvidenceReference,
  type EvidenceRecord,
  type ExpectedModelObservationAttribution,
  type FoundationalReasoningRecord,
  type HistoricalReasoningReference,
  type LocatorSyntax,
  type MissionId,
  type ObservationAttribution,
  type ReasoningNodeIndexEntry,
  type RunId,
  type RunRecord,
  type ValidationIssue,
} from "../contracts/index.ts";

// ---------------------------------------------------------------------------
// Evidence locator resolution (shared with single-observation validation)
// ---------------------------------------------------------------------------

/**
 * Resolves each evidence reference locator against mission-scoped evidence
 * payloads — the same boundary guarantee applied to drafts. Evidence of other
 * missions is never resolved here; out-of-scope references are reported by the
 * contract validators instead.
 */
export function resolveEvidenceLocatorIssues(input: {
  readonly refs: readonly Pick<EvidenceReference, "evidenceId" | "locator">[];
  readonly scopedEvidence: readonly EvidenceRecord[];
  readonly missionId: MissionId;
  readonly locatorSyntax: LocatorSyntax;
  /** Label prefix for issue messages, e.g. `Observation` or `reasoning-result "rres_…"`. */
  readonly subject: string;
}): ValidationIssue[] {
  const { refs, scopedEvidence, missionId, locatorSyntax, subject } = input;
  const issues: ValidationIssue[] = [];

  const evidenceById = new Map<string, { record: EvidenceRecord; parsed: unknown; isJson: boolean }>();
  for (const ev of scopedEvidence) {
    if (ev.missionId !== missionId) {
      continue;
    }
    let parsed: unknown = undefined;
    let isJson = false;
    if (ev.mediaType === "application/json") {
      try {
        parsed = JSON.parse(ev.rawContent);
        isJson = true;
      } catch {
        isJson = false;
      }
    }
    evidenceById.set(ev.evidenceId, { record: ev, parsed, isJson });
  }

  for (const ref of refs) {
    const entry = evidenceById.get(ref.evidenceId);
    if (!entry) {
      continue;
    }
    const locCheck = validateEvidenceLocator({
      syntax: locatorSyntax,
      locator: ref.locator,
      rawContent: entry.record.rawContent,
      mediaType: entry.record.mediaType,
      ...(entry.isJson ? { parsedJson: entry.parsed } : {}),
    });
    if (!locCheck.valid) {
      issues.push({
        code: locCheck.code,
        message: `${subject} reference "${ref.evidenceId}" locator "${ref.locator}": ${locCheck.reason}`,
        evidenceId: ref.evidenceId,
        locator: ref.locator,
      });
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Record-set evaluation
// ---------------------------------------------------------------------------

export interface ReasoningRecordSetEvaluationInput {
  readonly records: readonly FoundationalReasoningRecord[];
  /** Run that is producing the records now. */
  readonly currentRun: RunRecord;
  /** Mission of the active CHANDRA policy. */
  readonly missionId: MissionId;
  /** Mission-scoped run lookup used to walk the ancestor chain. */
  readonly lookupRun: (runId: RunId) => RunRecord | null;
  /** Persisted reasoning/evidence nodes of this mission (e.g. `MonolithStore.getReasoningNodeIndex`). */
  readonly knownNodes: readonly ReasoningNodeIndexEntry[];
  /**
   * Node ids of records whose content originated from language-model output.
   * A record set mixes deterministic, operator and model-produced records, so
   * the trusted producer must declare model origin explicitly. Declared records
   * MUST carry model-generated attribution matching `expectedModelAttribution`;
   * claiming a deterministic or operator source is attribution spoofing.
   */
  readonly modelOriginatedNodeIds: ReadonlySet<string>;
  readonly scopedEvidence: readonly EvidenceRecord[];
  readonly expectedModelAttribution?: ExpectedModelObservationAttribution;
  readonly locatorSyntax: LocatorSyntax;
  /**
   * M3.2B knowledge sessions: explicit set of earlier terminal runs of this
   * mission whose records may be referenced, replacing the ancestor-chain
   * lineage. Undefined keeps the lineage rule. Persistence verifies that every
   * supplied run is a terminal run of the same mission before anything is
   * written; the current run is always permitted.
   */
  readonly permittedHistoricalRunIds?: ReadonlySet<RunId>;
}

export interface ReasoningRecordSetEvaluation {
  readonly valid: boolean;
  /** First issue code when invalid; `reasoning-record-set-valid` otherwise. */
  readonly code: string;
  readonly issues: readonly ValidationIssue[];
  /** Trusted records in input order (runtime trust stamped where applicable); empty when invalid. */
  readonly records: readonly FoundationalReasoningRecord[];
  readonly permittedHistoricalRunIds: readonly RunId[];
  /** References from the current run to nodes produced by permitted ancestor runs; empty when invalid. */
  readonly historicalReferences: readonly HistoricalReasoningReference[];
}

function stampRuntimeTrust<T extends { readonly attribution: ObservationAttribution }>(record: T): T {
  if (record.attribution.sourceKind !== "model-generated") {
    return record;
  }
  return { ...record, attribution: { ...record.attribution, runtimeVerified: true } };
}

function withRuntimeTrust(
  record: FoundationalReasoningRecord,
  expectedModel: ExpectedModelObservationAttribution | undefined,
): FoundationalReasoningRecord {
  if (expectedModel === undefined) {
    return record;
  }
  switch (record.kind) {
    case "observation":
    case "heuristic-evaluation":
    case "hypothesis":
    case "assessment-revision":
      return stampRuntimeTrust(record);
    default:
      return record;
  }
}

/** Attribution of records that carry one; features and results are deterministic-only kinds. */
function attributionOf(record: FoundationalReasoningRecord): ObservationAttribution | null {
  switch (record.kind) {
    case "observation":
    case "heuristic-evaluation":
    case "hypothesis":
    case "assessment-revision":
      return record.attribution;
    default:
      return null;
  }
}

/**
 * Evaluates a record set for the current run. Fail closed: any issue rejects
 * the whole set and no trusted records are returned, so a caller cannot
 * accidentally persist a partially validated set.
 */
export function evaluateReasoningRecordSet(
  input: ReasoningRecordSetEvaluationInput,
): ReasoningRecordSetEvaluation {
  const { records, currentRun, missionId, lookupRun, knownNodes, scopedEvidence, locatorSyntax } = input;
  const expectedModel = input.expectedModelAttribution;

  // 1. Mission boundary — records of other missions are never inspected.
  const scopeIssues: ValidationIssue[] = [];
  if (currentRun.missionId !== missionId) {
    scopeIssues.push({
      code: "mission-scope-mismatch",
      message: "Current run does not belong to the active CHANDRA mission policy.",
    });
  }
  for (const record of records) {
    if (record.missionId !== missionId) {
      scopeIssues.push({
        code: "mission-scope-mismatch",
        message: `Reasoning record "${getReasoningNodeId(record)}" (${record.kind}) does not belong to the active CHANDRA mission policy.`,
      });
    }
  }
  if (scopeIssues.length > 0) {
    return {
      valid: false,
      code: "mission-scope-mismatch",
      issues: scopeIssues,
      records: [],
      permittedHistoricalRunIds: [],
      historicalReferences: [],
    };
  }

  // 2. Historical run lineage (which ancestor runs may be referenced). A
  //    knowledge session supplies its mission-wide set explicitly (M3.2B).
  const explicitPermitted = input.permittedHistoricalRunIds;
  const lineage = resolvePermittedHistoricalRuns({ currentRun, lookupRun });
  const permittedHistoricalRunIds: readonly RunId[] = explicitPermitted
    ? [...explicitPermitted]
    : [...lineage.permittedRunIds];
  if (explicitPermitted === undefined && lineage.truncated) {
    return {
      valid: false,
      code: "historical-lineage-truncated",
      issues: [
        {
          code: "historical-lineage-truncated",
          message: `Run ancestry exceeds the permitted depth (${MAX_RUN_LINEAGE_DEPTH}); historical references cannot be authorized.`,
        },
      ],
      records: [],
      permittedHistoricalRunIds,
      historicalReferences: [],
    };
  }

  const issues: ValidationIssue[] = [];

  // 3. Structural validation (shape, evidence scope/hash, attribution anti-spoofing).
  const baseOptions = { missionId, scopedEvidence, locatorSyntax };
  const modelOriginated = input.modelOriginatedNodeIds;

  // Origin declarations must correspond to records in the set (stale bookkeeping fails closed).
  const declaredNodeIds = new Set(records.map(getReasoningNodeId));
  for (const nodeId of [...modelOriginated].sort()) {
    if (!declaredNodeIds.has(nodeId)) {
      issues.push({
        code: "unknown-model-originated-record",
        message: `No record in the set matches the declared model origin "${nodeId}".`,
      });
    }
  }

  for (const record of records) {
    const nodeId = getReasoningNodeId(record);
    const attribution = attributionOf(record);
    const isModelOriginated = modelOriginated.has(nodeId);

    if (isModelOriginated && expectedModel === undefined) {
      issues.push({
        code: "missing-trusted-model-identity",
        message: `${record.kind} "${nodeId}" is declared model-originated but no trusted runtime model identity was supplied.`,
      });
    }
    if (isModelOriginated && attribution === null) {
      issues.push({
        code: "attribution-source-spoofing",
        message: `${record.kind} "${nodeId}" is declared model-originated but can only represent deterministic computation.`,
      });
    }

    // The trusted identity is only applied where model attribution is involved: to
    // model-produced records and to anything declared model-originated (so model
    // output claiming a deterministic or operator source is rejected). Deterministic
    // and operator records from in-process producers are validated as declared.
    const involvesModelAttribution = isModelOriginated || attribution?.sourceKind === "model-generated";
    const structural = validateFoundationalReasoningRecord(
      record,
      involvesModelAttribution && expectedModel !== undefined ? { ...baseOptions, expectedModel } : baseOptions,
    );
    for (const issue of structural.issues) {
      issues.push({
        ...issue,
        message: `${record.kind} "${nodeId}": ${issue.message}`,
      });
    }
  }

  // 4. Cross-record reference integrity (dangling, kind, scope, run, cycles).
  // Evidence admitted to this run's scope resolves as an evidence node: MONOLITH keeps artifacts
  // in their own table, so a caller's index may list reasoning records only. Admitted evidence
  // is authoritative. A caller entry for the same evidence is compared against it, and a
  // disagreement (content hash, mission, producing run or a denied run linkage) rejects the set
  // instead of overriding the trusted entry: the producing run and linkage decide whether a
  // reference is historical or permitted, so they are not the caller's to declare. A caller
  // entry for evidence outside this scope stays as declared; the structural scope checks
  // already judge any record that cites such evidence.
  const admittedById = new Map<string, EvidenceRecord>(
    scopedEvidence
      .filter((record) => record.missionId === missionId)
      .map((record) => [record.evidenceId, record] as const),
  );
  const callerNodes: ReasoningNodeIndexEntry[] = [];
  for (const node of knownNodes) {
    const admitted = node.nodeKind === "evidence" ? admittedById.get(node.nodeId) : undefined;
    if (node.nodeKind !== "evidence" || admitted === undefined) {
      callerNodes.push(node);
      continue;
    }
    const trusted = toEvidenceNodeIndexEntry(admitted);
    if (
      node.missionId !== trusted.missionId ||
      node.producingRunId !== trusted.producingRunId ||
      node.contentHash !== trusted.contentHash ||
      !node.linkedToCurrentRun
    ) {
      issues.push({
        code: "evidence-attribution-conflict",
        message: `knownNodes entry for evidence "${node.nodeId}" contradicts the evidence admitted to this run's scope (content hash, mission, producing run or run linkage); the admitted evidence is authoritative and the record set is rejected.`,
      });
    }
  }
  const indexNodes: readonly ReasoningNodeIndexEntry[] = [
    ...callerNodes,
    ...[...admittedById.values()].map((record) => toEvidenceNodeIndexEntry(record)),
  ];
  const integrity = validateReasoningRecordIntegrity(records, {
    missionId,
    currentRunId: currentRun.runId,
    permittedHistoricalRunIds: new Set(permittedHistoricalRunIds),
    knownNodes: indexNodes,
  });
  issues.push(...integrity.issues);

  // 5. Evidence locator resolution inside scoped payloads.
  for (const record of records) {
    issues.push(
      ...resolveEvidenceLocatorIssues({
        refs: record.evidenceRefs,
        scopedEvidence,
        missionId,
        locatorSyntax,
        subject: `${record.kind} "${getReasoningNodeId(record)}"`,
      }),
    );
  }

  if (issues.length > 0) {
    return {
      valid: false,
      code: issues[0]?.code ?? "invalid-reasoning-record-set",
      issues,
      records: [],
      permittedHistoricalRunIds,
      historicalReferences: [],
    };
  }

  return {
    valid: true,
    code: "reasoning-record-set-valid",
    issues: [],
    records: records.map((record) => withRuntimeTrust(record, expectedModel)),
    permittedHistoricalRunIds,
    historicalReferences: integrity.historicalReferences,
  };
}
