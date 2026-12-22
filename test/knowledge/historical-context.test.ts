/**
 * M3.2B-3 — bounded historical investigative context: same-mission records only,
 * the in-flight run excluded, outcome labels for the assessed question withheld
 * (no evaluation leakage), operator-declared and disputed verification kept
 * exactly as labelled, deterministic ordering and explicit truncation flags.
 */
import { describe, expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/index.ts";
import { compileContext } from "../../src/ae35/index.ts";
import { CVE_DCS_DECLARATION } from "../../src/discovery/index.ts";
import type {
  AssessmentRevisionRecord,
  FoundationalReasoningRecord,
  HypothesisRecord,
  HypothesisRelationshipRecord,
  KnowledgeLedgerRecord,
  ObservationAttribution,
  PredictionRecord,
  PredictionTargetRecord,
  VerifiedOutcomeRecord,
} from "../../src/contracts/index.ts";
import {
  HISTORICAL_CONTEXT_LIMITATIONS,
  HISTORICAL_CONTEXT_METHOD,
  MAX_HISTORICAL_RECORDS,
  MAX_HISTORICAL_TEXT_CHARS,
  attributionLabel,
  buildHistoricalContext,
} from "../../src/knowledge/index.ts";

const NOW = "2026-12-15T12:00:00.000Z";
const MISSION = "mission-history";
const DOMAIN = "code-review";
const QUESTION = "trust-boundary-path";

const OPERATOR: ObservationAttribution = {
  sourceKind: "operator",
  operatorId: "operator-a",
  suppliedAt: NOW,
  verificationStatus: "unverified-operator-input",
};
const MODEL: ObservationAttribution = {
  sourceKind: "model-generated",
  actorKind: "mock-model",
  role: "hal",
  adapterId: "mock-adapter",
  providerKind: "mock",
  modelIdentity: "odyssey-mock",
  syntheticMock: true,
  runtimeVerified: true,
};
const DETERMINISTIC: ObservationAttribution = {
  sourceKind: "deterministic",
  producerId: "odyssey.heuristic-runtime",
  algorithmId: "odyssey.information.frequency-distribution",
  algorithmVersion: "1.0.0",
  inputDigest: null,
};

function at(minutes: number): string {
  return new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
}

function hypothesis(runId: string, questionId: string, statement: string, overrides: Record<string, unknown> = {}): HypothesisRecord {
  return {
    kind: "hypothesis",
    hypothesisId: `hyp_${runId}_${questionId}`,
    missionId: MISSION,
    runId,
    domainId: DOMAIN,
    questionId,
    statement,
    domainLabel: null,
    status: "proposed",
    evidenceState: { hasSupport: true, hasContradiction: false },
    evidenceRefs: [{ evidenceId: "ev-1" }],
    gaps: [{ gap: "missing logs" }],
    limitations: ["Single fixture."],
    attribution: OPERATOR,
    createdAt: at(1),
    ...overrides,
  } as unknown as HypothesisRecord;
}

function revision(runId: string, hypothesisId: string, rationale: string, overrides: Record<string, unknown> = {}): AssessmentRevisionRecord {
  return {
    kind: "assessment-revision",
    revisionId: `rev_${runId}_${hypothesisId}`,
    missionId: MISSION,
    runId,
    domainId: DOMAIN,
    questionId: QUESTION,
    hypothesisId,
    previousRevisionId: null,
    revisionNumber: 1,
    certainty: "supported",
    evidenceState: { hasSupport: true, hasContradiction: false },
    missingPrerequisites: [],
    gaps: [],
    rationale,
    limitations: ["Rationale limited to fixture evidence."],
    attribution: MODEL,
    recordedAt: at(2),
    ...overrides,
  } as unknown as AssessmentRevisionRecord;
}

function target(runId: string, targetId: string, questionId: string = QUESTION, overrides: Record<string, unknown> = {}): PredictionTargetRecord {
  return {
    kind: "prediction-target",
    targetId,
    missionId: MISSION,
    runId,
    domainId: DOMAIN,
    questionId,
    recordedAt: at(3),
    ...overrides,
  } as unknown as PredictionTargetRecord;
}

function outcome(runId: string, targetId: string, overrides: Record<string, unknown> = {}): VerifiedOutcomeRecord {
  return {
    kind: "verified-outcome",
    outcomeId: `out_${runId}_${targetId}`,
    missionId: MISSION,
    runId,
    domainId: DOMAIN,
    targetId,
    outcomeStatus: "verified-positive",
    verificationSource: "operator-verified-artifact",
    verificationKind: "operator-declared",
    verificationMethod: "Read the artifact.",
    verifiedBy: "operator-a",
    observedAt: NOW,
    notes: "Fixture note.",
    limitations: [],
    correction: null,
    recordedAt: at(4),
    ...overrides,
  } as unknown as VerifiedOutcomeRecord;
}

function prediction(runId: string, targetId: string): PredictionRecord {
  return {
    kind: "prediction-record",
    predictionId: `pred_${runId}_${targetId}`,
    missionId: MISSION,
    runId,
    domainId: DOMAIN,
    targetId,
    hypothesisId: null,
    assessmentRevisionId: null,
    calculationMode: "experimental",
    algorithm: { algorithmId: "operator-judgment", version: "1.0.0", category: "other" },
    modelVersion: null,
    uncertainty: { mode: "experimental", probabilityAvailable: true, probability: 0.7 },
    temporalIntegrity: { mode: "prospective", basis: "No outcome yet." },
    assumptions: ["Fixture assumption."],
    recordedAt: at(5),
  } as unknown as PredictionRecord;
}

function relationship(runId: string, from: string, to: string): HypothesisRelationshipRecord {
  return {
    kind: "hypothesis-relationship",
    relationshipId: `rel_${runId}_${from}_${to}`,
    missionId: MISSION,
    runId,
    domainId: DOMAIN,
    fromHypothesisId: from,
    toHypothesisId: to,
    relation: "competing",
    rationale: "Both explain the same observation.",
    attribution: OPERATOR,
    recordedAt: at(6),
  } as unknown as HypothesisRelationshipRecord;
}

describe("historical context", () => {
  test("only earlier runs of the same mission are summarised; the current run and other missions are not", () => {
    const current = hypothesis("run-current", QUESTION, "Current in-flight hypothesis.");
    const earlier = hypothesis("run-1", QUESTION, "Earlier hypothesis of this question.");
    const foreign = hypothesis("run-9", QUESTION, "Another mission's hypothesis.", { missionId: "mission-other" });
    const foreignLedger = outcome("run-9", "tgt-x", { missionId: "mission-other" });
    const built = buildHistoricalContext({
      missionId: MISSION,
      currentRunId: "run-current",
      domainId: DOMAIN,
      questionId: QUESTION,
      sources: {
        reasoningRecords: [current, earlier, foreign].map((record) => record as unknown as FoundationalReasoningRecord),
        knowledgeRecords: [target("run-1", "tgt-x"), foreignLedger],
      },
    });
    expect(built.method).toBe(HISTORICAL_CONTEXT_METHOD);
    expect(built.entries.map((entry) => entry.recordId)).toEqual([earlier.hypothesisId]);
    expect(built.excluded).toEqual([]);
    expect(built.limitations).toEqual([...HISTORICAL_CONTEXT_LIMITATIONS]);
    expect(built.entries[0]?.summary).toEqual(
      expect.objectContaining({ statement: "Earlier hypothesis of this question.", statementTruncated: false, status: "proposed", evidenceRefs: 1, gaps: 1 }),
    );
    expect(built.entries[0]?.attribution).toBe("operator:operator-a:unverified-operator-input");
  });

  test("verified outcomes of the assessed question are withheld so a prospective evaluation cannot read its label", () => {
    const assessed = outcome("run-1", "tgt-current", { outcomeStatus: "verified-negative" });
    const corrected = outcome("run-1", "tgt-current", { outcomeStatus: "verified-positive", correction: { previousOutcomeId: assessed.outcomeId, reason: "Re-read." } });
    const unknownTarget = outcome("run-1", "tgt-unknown");
    const otherQuestion = outcome("run-1", "tgt-other", { outcomeStatus: "disputed", verificationKind: "independently-established" });
    const built = buildHistoricalContext({
      missionId: MISSION,
      currentRunId: "run-2",
      domainId: DOMAIN,
      questionId: QUESTION,
      sources: {
        reasoningRecords: [],
        knowledgeRecords: [target("run-1", "tgt-current"), target("run-1", "tgt-other", "other-question"), assessed, corrected, unknownTarget, otherQuestion, prediction("run-1", "tgt-other")],
      },
    });
    expect(built.excluded).toEqual([
      { recordId: assessed.outcomeId, recordKind: "verified-outcome", reason: "outcome-of-assessed-question-withheld" },
      { recordId: corrected.outcomeId, recordKind: "verified-outcome", reason: "outcome-of-assessed-question-withheld" },
      { recordId: unknownTarget.outcomeId, recordKind: "verified-outcome", reason: "outcome-target-unresolved-withheld" },
    ]);
    const ids = built.entries.map((entry) => entry.recordId);
    expect(ids).not.toContain(assessed.outcomeId);
    expect(ids).not.toContain(corrected.outcomeId);
    expect(ids).not.toContain(unknownTarget.outcomeId);
    // Disputed outcomes for other questions are preserved as disputed, never upgraded.
    const disputed = built.entries.find((entry) => entry.recordId === otherQuestion.outcomeId);
    expect(disputed?.summary).toEqual(
      expect.objectContaining({
        outcomeStatus: "disputed",
        verificationKind: "independently-established",
        interpretation: "Disputed or unresolved outcome: no label was established.",
      })
    );
    expect(disputed?.attribution).toBe("outcome:independently-established:operator-a");
  });

  test("an outcome of the assessed question is withheld whatever domain label its target carries", () => {
    // Operator knowledge sessions may label a target with a non-analytical domain id. The leakage
    // guard must key on the question, not on the label matching the assessed analytical domain.
    const foreignLabelled = target("run-1", "tgt-labelled", QUESTION, { domainId: "operator-knowledge" });
    const labelledOutcome = outcome("run-1", "tgt-labelled", { outcomeStatus: "verified-negative" });
    const built = buildHistoricalContext({
      missionId: MISSION,
      currentRunId: "run-2",
      domainId: DOMAIN,
      questionId: QUESTION,
      sources: { reasoningRecords: [], knowledgeRecords: [foreignLabelled, labelledOutcome] },
    });
    expect(built.excluded).toEqual([{ recordId: labelledOutcome.outcomeId, recordKind: "verified-outcome", reason: "outcome-of-assessed-question-withheld" }]);
    expect(built.entries).toEqual([]);
    // A differently labelled hypothesis about the assessed question still ranks as same-question history.
    const [labelled] = built.excluded;
    expect(labelled?.recordId).toBe(labelledOutcome.outcomeId);
    const history = buildHistoricalContext({
      missionId: MISSION,
      currentRunId: "run-2",
      domainId: DOMAIN,
      questionId: QUESTION,
      sources: {
        reasoningRecords: [hypothesis("run-1", QUESTION, "Labelled elsewhere", { domainId: "operator-knowledge" })],
        knowledgeRecords: [foreignLabelled, labelledOutcome],
      },
    });
    expect(history.entries.map((entry) => entry.recordKind)).toEqual(["hypothesis"]);
  });

  test("operator-declared verification stays labelled as such and predictions stay labelled as predictions", () => {
    const declared = outcome("run-1", "tgt-other");
    const experimental = prediction("run-1", "tgt-other");
    const built = buildHistoricalContext({
      missionId: MISSION,
      currentRunId: "run-2",
      domainId: DOMAIN,
      questionId: QUESTION,
      sources: { reasoningRecords: [], knowledgeRecords: [target("run-1", "tgt-other", "other-question"), declared, experimental] },
    });
    const outcomeEntry = built.entries.find((entry) => entry.recordId === declared.outcomeId);
    expect(outcomeEntry?.summary).toEqual(
      expect.objectContaining({
        verificationKind: "operator-declared",
        interpretation: "Operator-declared verification: not independently established ground truth.",
      })
    );
    expect(outcomeEntry?.attribution).toBe("outcome:operator-declared:operator-a");
    const predictionEntry = built.entries.find((entry) => entry.recordId === experimental.predictionId);
    expect(predictionEntry?.attribution).toBe("prediction:experimental:operator-judgment@1.0.0");
    expect(predictionEntry?.summary).toEqual(expect.objectContaining({ calculationMode: "experimental", interpretation: "Experimental estimate: not an empirical probability." }));
    // Target definitions are not interpretations and are not rendered.
    expect(built.entries.some((entry) => entry.recordKind === "prediction-target")).toBe(false);
  });

  test("records are ordered by relevance (same question, same domain, rest) and then oldest first", () => {
    const sameQuestionLate = hypothesis("run-3", QUESTION, "Third", { createdAt: at(30) });
    const sameQuestionEarly = hypothesis("run-2", QUESTION, "First", { createdAt: at(10) });
    const sameDomain = hypothesis("run-1", "other-question", "Other question", { createdAt: at(5) });
    const otherDomain = relationship("run-1", "a", "b");
    const built = buildHistoricalContext({
      missionId: MISSION,
      currentRunId: "run-9",
      domainId: DOMAIN,
      questionId: QUESTION,
      sources: {
        reasoningRecords: [sameQuestionLate, sameDomain, sameQuestionEarly],
        knowledgeRecords: [otherDomain as unknown as KnowledgeLedgerRecord],
      },
    });
    expect(built.entries.map((entry) => entry.recordId)).toEqual([sameQuestionEarly.hypothesisId, sameQuestionLate.hypothesisId, sameDomain.hypothesisId, otherDomain.relationshipId]);
  });

  test("the record bound and the text bound are explicit, never silent", () => {
    const many = Array.from({ length: MAX_HISTORICAL_RECORDS + 3 }, (_, index) =>
      hypothesis(`run-${index}`, QUESTION, `Hypothesis ${index}`, { createdAt: at(index) }),
    );
    const built = buildHistoricalContext({
      missionId: MISSION,
      currentRunId: "run-current",
      domainId: DOMAIN,
      questionId: QUESTION,
      sources: { reasoningRecords: many as unknown as FoundationalReasoningRecord[], knowledgeRecords: [] },
    });
    expect(built.entries).toHaveLength(MAX_HISTORICAL_RECORDS);
    expect(built.limitations.at(-1)).toBe(`3 less relevant historical record(s) not offered because of the ${MAX_HISTORICAL_RECORDS}-record bound.`);

    const longRationale = revision("run-1", "hyp_a", "r".repeat(MAX_HISTORICAL_TEXT_CHARS + 50));
    const builtRevision = buildHistoricalContext({
      missionId: MISSION,
      currentRunId: "run-2",
      domainId: DOMAIN,
      questionId: QUESTION,
      sources: { reasoningRecords: [longRationale as unknown as FoundationalReasoningRecord], knowledgeRecords: [] },
    });
    const summary = builtRevision.entries[0]?.summary as { rationale: string; rationaleTruncated: boolean; limitationsTruncated: boolean; missingPrerequisites: number };
    expect(summary.rationale.length).toBe(MAX_HISTORICAL_TEXT_CHARS);
    expect(summary.rationale.endsWith("…")).toBe(true);
    expect(summary.rationaleTruncated).toBe(true);
    expect(summary.limitationsTruncated).toBe(false);
    expect(summary.missingPrerequisites).toBe(0);
  });

  test("attribution labels keep who or what produced each record", () => {
    expect(attributionLabel(OPERATOR)).toBe("operator:operator-a:unverified-operator-input");
    expect(attributionLabel(MODEL)).toBe("model-generated:hal:mock-adapter:odyssey-mock:synthetic-mock");
    expect(attributionLabel(DETERMINISTIC)).toBe("deterministic:odyssey.heuristic-runtime@odyssey.information.frequency-distribution@1.0.0");
    const built = buildHistoricalContext({
      missionId: MISSION,
      currentRunId: "run-2",
      domainId: DOMAIN,
      questionId: QUESTION,
      sources: { reasoningRecords: [revision("run-1", "hyp_a", "Because.") as unknown as FoundationalReasoningRecord], knowledgeRecords: [] },
    });
    expect(built.entries[0]?.attribution).toBe("model-generated:hal:mock-adapter:odyssey-mock:synthetic-mock");
    expect(JSON.stringify(built.entries)).not.toContain('"probability":0.7');
    expect(JSON.stringify(built.entries)).not.toMatch(/calibrat|train/);
  });

  test("the same inputs always produce the same historical context", () => {
    const sources = {
      reasoningRecords: [hypothesis("run-1", QUESTION, "A"), revision("run-1", "hyp_run-1_" + QUESTION, "R")].map((record) => record as unknown as FoundationalReasoningRecord),
      knowledgeRecords: [target("run-1", "tgt-other", "other"), outcome("run-1", "tgt-other")] as unknown as KnowledgeLedgerRecord[],
    };
    const params = { missionId: MISSION, currentRunId: "run-2", domainId: DOMAIN, questionId: QUESTION, sources };
    expect(buildHistoricalContext(params)).toEqual(buildHistoricalContext(params));
    expect(buildHistoricalContext(params).entries.every((entry) => entry.recordId !== undefined && entry.summary !== undefined)).toBe(true);
  });
});

describe("bounded historical summaries", () => {
  const prior = target("first", "t", "other");
  const original = outcome("first", "t");
  const correction = outcome("second", "t", {
    outcomeStatus: "verified-negative", recordedAt: at(30),
    correction: { previousOutcomeId: original.outcomeId, reason: "Rechecked." },
  });
  const history = (knowledgeRecords: KnowledgeLedgerRecord[], maxRecords = MAX_HISTORICAL_RECORDS) =>
    buildHistoricalContext({
      missionId: MISSION, currentRunId: "current", domainId: DOMAIN, questionId: QUESTION,
      sources: { reasoningRecords: [], knowledgeRecords: [prior, ...knowledgeRecords] }, maxRecords,
    });

  test("resolve corrections before the record cap, even out of ledger order", () => {
    const intervening = Array.from({ length: 23 }, (_, i) => [
      target("first", "other" + i, "other"), outcome("first", "other" + i, { recordedAt: at(10) }),
    ]).flat();
    const bounded = history([original, ...intervening, correction]);
    expect(bounded.entries).toHaveLength(24);
    expect(bounded.entries.map((entry) => entry.recordId)).not.toContain(original.outcomeId);
    expect(bounded.entries.at(-1)?.recordId).toBe(correction.outcomeId);
    const latest = outcome("third", "t", {
      outcomeStatus: "disputed", correction: { previousOutcomeId: correction.outcomeId, reason: "Disagreed." },
    });
    expect(history([latest, original, correction], 1).entries.map((entry) => entry.recordId)).toEqual([latest.outcomeId]);
  });

  test("ambiguous or in-flight corrections never reinstate older outcomes", () => {
    expect(history([original, correction, outcome("third", "t")]).entries).toEqual([]);
    expect(history([original, { ...correction, runId: "current" }]).entries).toEqual([]);
    expect(history([original, { ...correction, missionId: "elsewhere" }]).entries[0]?.recordId).toBe(original.outcomeId);
  });

  test("a tight history allocation cannot fall back to a smaller superseded record", () => {
    const compile = (records: KnowledgeLedgerRecord[]) => compileContext({
      missionId: MISSION, runId: "current", domainDeclaration: CVE_DCS_DECLARATION,
      question: CVE_DCS_DECLARATION.questions[0]!, compiledAt: NOW,
      evidence: [], unsupportedRepresentations: [], historicalContext: history(records),
      limits: { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 },
      allocations: { knowledge: 0, mathematical: 0, informational: 0, historical: 300, dependencies: 0 },
    });
    const control = compile([original]);
    expect(control.ok && control.request.historicalContext?.[0]?.recordId).toBe(original.outcomeId);
    const bounded = compile([original, { ...correction, notes: "n".repeat(600) }]);
    expect(bounded.ok && bounded.request.historicalContext).toBeUndefined();
    expect(bounded.ok && bounded.provenance.historicalSelection?.omitted.map((item) => item.recordId)).toEqual([correction.outcomeId]);
  });

  test("serialized outcome text fits 600 characters including ellipses and carries flags", () => {
    const text = "a".repeat(850);
    const clipped = "a".repeat(599) + "…";
    const built = history([original, {
      ...correction, verificationMethod: text, notes: text, limitations: [text],
      correction: { previousOutcomeId: original.outcomeId, reason: text },
    }]);
    const entry = JSON.parse(JSON.stringify(built.entries.at(-1)));
    expect(entry.summary).toMatchObject({
      verificationMethod: clipped, verificationMethodTruncated: true, limitations: [clipped],
      limitationsTruncated: true, notes: clipped, notesTruncated: true,
      correction: { previousOutcomeId: original.outcomeId, reason: clipped, reasonTruncated: true },
    });
  });

  test("relationship and nested prediction text keep truncation flags", () => {
    const text = "x".repeat(700);
    const sample = prediction("first", "t");
    const built = history([
      { ...relationship("first", "a", "b"), rationale: text },
      { ...sample, assumptions: [text], temporalIntegrity: { mode: "prospective", basis: text } },
    ]);
    expect(JSON.stringify(built.entries)).not.toContain("x".repeat(600));
    expect(built.entries[0]?.summary).toMatchObject({ assumptionsTruncated: true, temporalIntegrity: { basisTruncated: true } });
    expect(built.entries[1]?.summary).toMatchObject({ rationaleTruncated: true });
  });

  test("model-based predictions preserve their version in the attribution label", () => {
    const modelVersion = { modelId: "model", version: "2", lifecycleState: "candidate" as const, parameterDigest: sha256Digest("p") };
    const built = history([{ ...prediction("first", "t"), algorithm: null, modelVersion }]);
    expect(built.entries[0]?.attribution).toBe("prediction:experimental:model@2");
  });

  test("invalidated outcomes never claim independent confirmation of a label", () => {
    const built = history([{ ...original, outcomeStatus: "invalidated", verificationKind: "independently-established" }]);
    expect(built.entries[0]?.summary).toMatchObject({ interpretation: "Invalidated outcome: no label was established." });
  });
});
