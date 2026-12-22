/**
 * M3.2B-2 AE-35 context integration: validated deterministic results of the run
 * and reviewed knowledge references are compiled into the context inside the
 * existing budget, after evidence, with every inclusion and omission recorded.
 * Reference knowledge never displaces evidence and is never promoted to a
 * conclusion.
 */

import { describe, expect, test } from "bun:test";
import {
  AE35_KNOWLEDGE_SELECTION_METHOD,
  compileContext,
  toContextReasoningResultItem,
} from "../../src/ae35/index.ts";
import {
  sha256Digest,
  type ContextLimits,
  type DcsDeclaration,
  type DcsQuestionSpec,
  type EvidenceRecord,
  type KnowledgeReferenceSource,
} from "../../src/contracts/index.ts";
import {
  DEMO_DIGEST_MATCH,
  POPULATION_VARIANCE,
  computeMathPrimitive,
  createDemoHeuristicRegistry,
  createHeuristicSession,
} from "../../src/reasoning/index.ts";
import { DOMAIN, MISSION, NOW, RUN, digestFeatures, makeObservation } from "../helpers/heuristic-fixtures.ts";

const MATCH = "a".repeat(64);
const DEFAULT_LIMITS: ContextLimits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };

const QUESTION: DcsQuestionSpec = {
  questionId: "classification",
  description: "Classify synthetic artifact set using pinned domain rules.",
  nonGoals: ["No live execution"],
  outputLabels: ["match", "no-match", "unknown"],
};

const DECLARATION: DcsDeclaration = {
  domainId: DOMAIN,
  domainRevision: "0.1",
  dcsVersion: "0.1",
  status: "m0-synthetic",
  implementedQuestionIds: ["classification"],
  supportedArtifactKinds: ["primary-fact", "secondary-fact", "modifier", "notes"],
  supportedMediaTypes: ["application/json"],
  questions: [QUESTION],
  requiredEvidenceRoles: ["primary-fact", "secondary-fact"],
  optionalEvidenceRoles: ["modifier", "notes"],
  allowedOperations: ["fixture.read", "persistence.local"],
  forbiddenOperations: ["network.scan", "shell.exec"],
  contextPriorityOrder: ["primary-fact", "secondary-fact", "modifier", "notes"],
  versionSemanticsId: "generic-v1",
  locatorSyntax: "json-pointer",
};

function makeEvidence(artifactKind: string, sourceId: string, rawContent: string): EvidenceRecord {
  const contentHash = sha256Digest(rawContent);
  return {
    evidenceId: deriveEvidenceId(sourceId, contentHash),
    missionId: MISSION,
    runId: RUN,
    artifactKind,
    mediaType: "application/json",
    basis: "observed",
    synthetic: true,
    trustClass: "untrusted-artifact",
    contentHash,
    byteLength: new TextEncoder().encode(rawContent).byteLength,
    rawContent,
    provenance: {
      sourceId,
      sourcePath: `/fixtures/${sourceId}`,
      sourceRevision: null,
      capturedAt: null,
      ingestedAt: "2026-12-12T00:00:00Z",
      acquisitionMethod: "local-fixture-read",
      derivationLinks: [],
      relationships: [],
    },
  };
}

function deriveEvidenceId(sourceId: string, contentHash: string): string {
  return `ev_${MISSION}_${sourceId}_${contentHash.slice("sha256:".length, 16)}`;
}

function evidenceSet(): EvidenceRecord[] {
  return [
    makeEvidence("primary-fact", "primary.json", '{"synthetic":true,"id":"p1"}'),
    makeEvidence("secondary-fact", "secondary.json", '{"synthetic":true,"id":"s1"}'),
    makeEvidence("modifier", "modifier.json", '{"synthetic":true,"flag":true}'),
  ];
}

function makeReference(referenceId: string, content: string, overrides: Partial<KnowledgeReferenceSource> = {}): KnowledgeReferenceSource {
  return {
    referenceId,
    extensionId: "skill.synthetic",
    extensionType: "skill",
    extensionVersion: "1.0.0",
    title: referenceId,
    sourceId: "operator/synthetic",
    sourceRevision: "0123456789abcdef0123456789abcdef01234567",
    licence: "MIT",
    contentHash: sha256Digest(content),
    content,
    ...overrides,
  };
}

function reasoningResults() {
  const envelope = computeMathPrimitive(POPULATION_VARIANCE, [2, 4, 4, 4, 5, 5, 7, 9], {
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    recordedAt: NOW,
  });
  const output = createHeuristicSession({
    registry: createDemoHeuristicRegistry(),
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    missionFamily: "blue-teaming",
    recordedAt: NOW,
  }).evaluate(
    { heuristicId: DEMMO_DIGEST_MATCH_ID, version: DEMO_DIGEST_MATCH.definition.version },
    digestFeatures(MATCH, MATCH),
  );
  return { envelope, evaluation: output.evaluation };
}

const DEMMO_DIGEST_MATCH_ID = DEMO_DIGEST_MATCH.definition.heuristicId;

describe("AE-35 context integration (M3.2B-2)", () => {
  test("validated results and knowledge references are included after evidence with recorded provenance", () => {
    const { envelope, evaluation } = reasoningResults();
    expect(evaluation.status).toBe("computed");
    const reference = makeReference("skill.synthetic#guide.md", "# Guide\n\nSynthetic defensive review guidance.\n");
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: DEFAULT_LIMITS,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      reasoningRecords: [envelope, evaluation],
      knowledgeReferences: [reference],
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const kinds = compiled.request.reasoningResults?.map((item) => item.kind) ?? [];
    expect(kinds).toEqual(["heuristic-evaluation", "reasoning-result"]);
    expect(compiled.request.knowledgeReferences).toEqual([reference]);

    expect(compiled.provenance.reasoningSelection?.availableCount).toBe(2);
    expect(compiled.provenance.reasoningSelection?.included.map((item) => item.resultId)).toEqual([
      evaluation.evaluationId,
      envelope.resultId,
    ]);
    expect(compiled.provenance.reasoningSelection?.omitted).toEqual([]);

    expect(compiled.provenance.knowledgeSelection?.method).toBe(AE35_KNOWLEDGE_SELECTION_METHOD);
    expect(compiled.provenance.knowledgeSelection?.included).toEqual([
      {
        referenceId: reference.referenceId,
        extensionId: reference.extensionId,
        extensionVersion: reference.extensionVersion,
        sourceId: reference.sourceId,
        sourceRevision: reference.sourceRevision,
        licence: reference.licence,
        contentHash: reference.contentHash,
        estimatedUnits: compiled.provenance.knowledgeSelection?.included[0]?.estimatedUnits,
      },
    ]);
    expect(compiled.provenance.knowledgeSelection?.omitted).toEqual([]);
    // Every unit is accounted for: instruction + evidence + results + references.
    expect(compiled.metrics.estimatedTotalUnits).toBe(
      compiled.metrics.instructionUnits +
        compiled.metrics.selectedEvidenceUnits +
        (compiled.provenance.reasoningSelection?.estimatedUnits ?? 0) +
        (compiled.provenance.knowledgeSelection?.estimatedUnits ?? 0),
    );
    // Evidence selection is not influenced by results or references.
    const baseline = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: DEFAULT_LIMITS,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      compiledAt: NOW,
    });
    expect(baseline.ok).toBe(true);
    if (!baseline.ok) return;
    expect(compiled.metrics.selectedEvidenceUnits).toBe(baseline.metrics.selectedEvidenceUnits);
    expect(compiled.request.untrustedEvidence.map((item) => item.evidenceId).sort()).toEqual(
      baseline.request.untrustedEvidence.map((item) => item.evidenceId).sort(),
    );
  });

  test("an unchanged selection keeps the snapshot id; added content changes it", () => {
    const base = {
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: DEFAULT_LIMITS,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      compiledAt: NOW,
    };
    const baseline = compileContext(base);
    const emptyExtras = compileContext({ ...base, reasoningRecords: [], knowledgeReferences: [] });
    expect(emptyExtras.ok && baseline.ok).toBe(true);
    if (!baseline.ok || !emptyExtras.ok) return;
    expect(emptyExtras.provenance.snapshotId).toBe(baseline.provenance.snapshotId);
    expect(emptyExtras.request.reasoningResults).toBeUndefined();
    expect(emptyExtras.request.knowledgeReferences).toBeUndefined();
    expect(emptyExtras.provenance.reasoningSelection?.availableCount).toBe(0);
    expect(emptyExtras.provenance.knowledgeSelection?.included).toEqual([]);

    const { envelope } = reasoningResults();
    const withResults = compileContext({ ...base, reasoningRecords: [envelope] });
    expect(withResults.ok).toBe(true);
    if (withResults.ok) expect(withResults.provenance.snapshotId).not.toBe(baseline.provenance.snapshotId);
  });

  test("a knowledge reference above the soft budget is omitted with a reason and never displaces evidence", () => {
    const large = makeReference("skill.synthetic#large.md", `# Large\n\n${"Guidance ".repeat(600)}`);
    const limits: ContextLimits = { softBudget: 600, hardLimit: 8000, modelContextCapacity: 16000 };
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      knowledgeReferences: [large],
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.request.knowledgeReferences).toBeUndefined();
    expect(compiled.provenance.knowledgeSelection?.included).toEqual([]);
    expect(compiled.provenance.knowledgeSelection?.omitted).toEqual([
      {
        referenceId: large.referenceId,
        extensionId: large.extensionId,
        // Units are estimated from the serialized reference item (content plus provenance fields).
        estimatedUnits: expect.any(Number),
        reason: "omitted-knowledge-reference-above-soft-budget",
        affectedQuestionId: QUESTION.questionId,
      },
    ]);
    expect(compiled.provenance.knowledgeSelection?.omitted[0]?.estimatedUnits).toBeGreaterThan(600);
    // Required and optional evidence are all still present.
    expect(compiled.request.untrustedEvidence).toHaveLength(3);
    expect(compiled.request.omissions.filter((omission) => omission.evidenceId !== null)).toEqual([]);
    expect(compiled.request.limitations.some((line) => line.includes("knowledge"))).toBe(true);
    expect(compiled.metrics.estimatedTotalUnits).toBeLessThan(600);
  });

  test("a knowledge reference beyond the effective limit is omitted as exceeding the limit", () => {
    const large = makeReference("skill.synthetic#large.md", `# Large\n\n${"Guidance ".repeat(500)}`);
    const limits: ContextLimits = { softBudget: 8000, hardLimit: 700, modelContextCapacity: 16000 };
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      knowledgeReferences: [large],
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.metrics.effectiveCap).toBe(700);
    expect(compiled.provenance.knowledgeSelection?.omitted.map((omission) => omission.reason)).toEqual([
      "omitted-knowledge-reference-exceeds-effective-limit",
    ]);
    expect(compiled.request.untrustedEvidence).toHaveLength(3);
  });

  test("identical content under two identities is included once", () => {
    const content = "# Shared\n\nSame bytes, two identities.\n";
    const first = makeReference("skill.one#shared.md", content, { extensionId: "skill.one" });
    const second = makeReference("skill.two#copy.md", content, { extensionId: "skill.two" });
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: DEFAULT_LIMITS,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      knowledgeReferences: [first, second],
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.request.knowledgeReferences?.map((item) => item.referenceId)).toEqual([first.referenceId]);
    expect(compiled.provenance.knowledgeSelection?.omitted).toEqual([
      expect.objectContaining({ referenceId: second.referenceId, reason: "omitted-knowledge-reference-duplicate-content" }),
    ]);
  });

  test("reasoning results beyond the effective limit are omitted and accounted", () => {
    const { envelope, evaluation } = reasoningResults();
    const limits: ContextLimits = { softBudget: 8000, hardLimit: 900, modelContextCapacity: 16000 };
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      reasoningRecords: [envelope, evaluation],
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const selection = compiled.provenance.reasoningSelection;
    expect(selection?.availableCount).toBe(2);
    expect(selection?.omitted).toHaveLength(1);
    expect(selection?.omitted[0]?.reason).toBe("omitted-reasoning-result-exceeds-effective-limit");
    expect(selection?.omitted[0]?.affectedQuestionId).toBe(QUESTION.questionId);
    expect(selection?.included).toHaveLength(1);
    expect(compiled.request.reasoningResults).toHaveLength(1);
    expect(compiled.request.limitations.some((line) => line.includes("omitted"))).toBe(true);
    expect(compiled.request.untrustedEvidence).toHaveLength(3);
  });

  test("a reasoning record of another mission or run is rejected", () => {
    const { envelope } = reasoningResults();
    const base = {
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: DEFAULT_LIMITS,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      compiledAt: NOW,
    };
    expect(compileContext({ ...base, reasoningRecords: [{ ...envelope, missionId: "mission-beta" }] })).toEqual(
      expect.objectContaining({ ok: false, errorCode: "foreign-run-reasoning-record" }),
    );
    expect(compileContext({ ...base, reasoningRecords: [{ ...envelope, runId: "run-other" }] })).toEqual(
      expect.objectContaining({ ok: false, errorCode: "foreign-run-reasoning-record" }),
    );
  });

  test("records of other kinds are never context results", () => {
    const observation = makeObservation("obs_a");
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: DEFAULT_LIMITS,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      reasoningRecords: [observation],
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.request.reasoningResults).toBeUndefined();
    expect(compiled.provenance.reasoningSelection?.availableCount).toBe(0);
    expect(JSON.stringify(compiled.request)).not.toContain(observation.observationId);
  });

  test("a non-computed result carries no measurement, math or evidence state", () => {
    const { envelope } = reasoningResults();
    expect(envelope.status).toBe("computed");
    const item = toContextReasoningResultItem({ ...envelope, status: "missing-observations" });
    expect(item.status).toBe("missing-observations");
    expect(item.measurement).toBeNull();
    expect(item.mathematical).toBeNull();
    expect(item.evidenceState).toBeNull();
    expect(item.algorithmId).toBe(envelope.algorithm.algorithmId);
    expect(item.algorithmVersion).toBe(envelope.algorithm.version);
    const computed = toContextReasoningResultItem(envelope);
    expect(computed.measurement).toEqual(envelope.measurement);
    expect(computed.evidenceIds).toEqual([]);
  });

  test("knowledge source notes are recorded as limitations even without references", () => {
    const note = "informational source mcp-server.synthetic unavailable: timeout";
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: DEFAULT_LIMITS,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      knowledgeReferences: [],
      knowledgeSourceNotes: [note],
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.request.knowledgeReferences).toBeUndefined();
    expect(compiled.provenance.knowledgeSelection?.limitations).toContain(note);
    expect(compiled.request.limitations).toContain(note);
  });

  test("compilation stays deterministic for identical inputs", () => {
    const { envelope, evaluation } = reasoningResults();
    const reference = makeReference("skill.synthetic#guide.md", "# Guide\n\nSynthetic defensive review guidance.\n");
    const input = {
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: DEFAULT_LIMITS,
      evidence: evidenceSet(),
      unsupportedRepresentations: [],
      reasoningRecords: [evaluation, envelope],
      knowledgeReferences: [reference],
      compiledAt: NOW,
    };
    const first = compileContext(input);
    const second = compileContext({ ...input, reasoningRecords: [envelope, evaluation] });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.provenance.snapshotId).toBe(first.provenance.snapshotId);
    expect(second.request).toEqual(first.request);
  });
});
