/**
 * M3.2B-3 AE-35 context profiles: quality-first, section-aware knowledge
 * selection inside per-category allocations, with HAL and SAL compiled
 * independently, historical context and dependency summaries admitted as
 * labelled data, and essential evidence never displaced.
 */

import { describe, expect, test } from "bun:test";
import {
  AE35_BUDGET_METHOD,
  AE35_KNOWLEDGE_SELECTION_METHOD,
  compileContext,
  resolveContextBudget,
} from "../../src/ae35/index.ts";
import { KNOWLEDGE_SECTION_SELECTION_METHOD } from "../../src/knowledge/index.ts";
import {
  sha256Digest,
  type ContextAllocations,
  type ContextBudgetRecord,
  type ContextLimits,
  type DcsDeclaration,
  type DcsQuestionSpec,
  type EvidenceRecord,
  type KnowledgeReferenceSource,
} from "../../src/contracts/index.ts";
import { POPULATION_VARIANCE, computeMathPrimitive } from "../../src/reasoning/index.ts";
import { DOMAIN, MISSION, NOW, RUN } from "../helpers/heuristic-fixtures.ts";

const LEGACY_LIMITS: ContextLimits = { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 };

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

const OBJECTIVE = "Review logging practices of the synthetic service";

function makeEvidence(artifactKind: string, sourceId: string, rawContent: string): EvidenceRecord {
  const contentHash = sha256Digest(rawContent);
  return {
    evidenceId: `ev_${sourceId}_${contentHash.slice("sha256:".length, 16)}`,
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

const EVIDENCE: EvidenceRecord[] = [
  makeEvidence("primary-fact", "primary.json", '{"synthetic":true,"id":"p1"}'),
  makeEvidence("secondary-fact", "secondary.json", '{"synthetic":true,"id":"s1"}'),
  makeEvidence("modifier", "modifier.json", '{"synthetic":true,"flag":true}'),
];

function makeReference(referenceId: string, content: string, overrides: Partial<KnowledgeReferenceSource> = {}): KnowledgeReferenceSource {
  return {
    referenceId,
    extensionId: "skill.synthetic",
    extensionType: "skill",
    extensionVersion: "1.0.0",
    title: referenceId.split("#").at(-1) ?? referenceId,
    sourceId: "operator/synthetic",
    sourceRevision: "0123456789abcdef0123456789abcdef01234567",
    licence: "MIT",
    contentHash: sha256Digest(content),
    content,
    ...overrides,
  };
}

const TOPICS = ["Logging and validation", "Session handling", "Input validation", "Output encoding", "Authentication", "Cryptography", "Error handling", "Data storage"];

function bigDocument(paragraphsPerSection = 8): KnowledgeReferenceSource {
  let content = "# Synthetic Defensive Review Guide\n\nIntroductory paragraph for the synthetic review guide.\n\n";
  for (const topic of TOPICS) {
    content += `## ${topic}\n\n`;
    for (let index = 1; index <= paragraphsPerSection; index += 1) {
      content += `${topic} consideration ${index}: ${"review the synthetic service carefully before releasing. ".repeat(4)}\n\n`;
    }
  }
  return makeReference("skill.synthetic#big.md", content, { priority: 20, limitations: ["Synthetic reference for tests only"] });
}

function reasoningEnvelope() {
  return computeMathPrimitive(POPULATION_VARIANCE, [2, 4, 4, 4, 5, 5, 7, 9], {
    missionId: MISSION,
    runId: RUN,
    domainId: DOMAIN,
    recordedAt: NOW,
  });
}

function researchBudget(consumer: "hal" | "sal") {
  const resolved = resolveContextBudget({
    consumer,
    configuration: { hal: { profile: "research" }, sal: { profile: "research" } },
    legacyLimits: LEGACY_LIMITS,
    providerContextWindowTokens: 200000,
  });
  if (resolved.mode !== "profile") throw new Error("expected a profile resolution");
  const record: ContextBudgetRecord = {
    method: AE35_BUDGET_METHOD,
    profile: resolved.profile,
    requested: resolved.requested,
    effective: resolved.effective,
    providerContextWindowTokens: resolved.providerContextWindowTokens,
    outputReservation: resolved.outputReservation,
    fallbackApplied: resolved.fallbackApplied,
    notes: resolved.notes,
  };
  return { resolved, record };
}

const TIGHT: ContextAllocations = { knowledge: 2000, mathematical: 4000, informational: 1000, historical: 100, dependencies: 1200 };

describe("AE-35 context profiles (M3.2B-3)", () => {
  test("legacy omits an oversized document whole; section-aware selection admits its relevant sections", () => {
    const big = bigDocument();
    const legacy = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: LEGACY_LIMITS,
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      knowledgeReferences: [big],
      compiledAt: NOW,
    });
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    expect(legacy.request.knowledgeReferences).toBeUndefined();
    expect(legacy.provenance.knowledgeSelection?.method).toBe(AE35_KNOWLEDGE_SELECTION_METHOD);
    expect(legacy.provenance.knowledgeSelection?.omitted.map((entry) => entry.reason)).toEqual(["omitted-knowledge-reference-above-soft-budget"]);

    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: { softBudget: 48000, hardLimit: 64000, modelContextCapacity: 80000 },
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      knowledgeReferences: [big],
      allocations: TIGHT,
      consumer: "hal",
      missionFamily: "blue-teaming",
      assessmentObjective: OBJECTIVE,
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const selection = compiled.provenance.knowledgeSelection;
    expect(selection?.method).toBe(KNOWLEDGE_SECTION_SELECTION_METHOD);
    expect(selection?.scoring).toContain("NOT probabilities");
    expect(selection?.included.length).toBeGreaterThan(0);
    expect(selection?.included.every((entry) => entry.unit === "section")).toBe(true);
    // The section whose heading matches the objective ranks first.
    const first = selection?.included[0];
    expect(first?.headingPath).toEqual(["Synthetic Defensive Review Guide", "Logging and validation"]);
    expect(first?.sectionId).toMatch(/^skill\.synthetic#big\.md#L\d+-L\d+$/);
    expect(first?.part).toBeNull();
    expect(typeof first?.points === "number").toBe(true);
    expect(Number.isInteger(first?.points)).toBe(true);
    expect(first?.scoreReasons).toContain("manifest priority 20 +2");
    expect(first?.unitContentHash).toBe(sha256Digest(compiled.request.knowledgeReferences?.[0]?.content ?? ""));

    const items = compiled.request.knowledgeReferences ?? [];
    expect(items).toHaveLength(selection?.included.length ?? -1);
    expect(items[0]?.section?.headingPath).toEqual(["Synthetic Defensive Review Guide", "Logging and validation"]);
    expect(items[0]?.content.startsWith('[Reference section of "big.md" — heading path: Synthetic Defensive Review Guide > Logging and validation — source lines L')).toBe(true);
    expect(items[0]?.content).toContain("## Logging and validation\n\n");
    expect(items[0]?.content.trimEnd().endsWith("[Reference limitations: Synthetic reference for tests only]")).toBe(true);
    // Provenance fields never leak into the model-facing item.
    expect("priority" in (items[0] ?? {})).toBe(false);
    expect("domains" in (items[0] ?? {})).toBe(false);

    // Every document decision and every omitted section is inspectable.
    expect(selection?.documents).toHaveLength(1);
    expect(selection?.documents?.[0]?.mode).toBe("sections");
    expect(selection?.documents?.[0]?.sectionsAvailable).toBe(TOPICS.length + 1);
    expect(selection?.documents?.[0]?.sectionsIncluded).toBe(selection?.included.length);
    expect(selection?.documents?.[0]?.sectionsOmitted).toBe(selection?.omitted.length);
    expect(selection?.omitted.length).toBeGreaterThan(0);
    expect(selection?.omitted.every((entry) => entry.reason === "omitted-knowledge-section-above-knowledge-allocation")).toBe(true);
    expect(selection?.omitted.every((entry) => typeof entry.sectionId === "string" && typeof entry.points === "number")).toBe(true);
    expect((selection?.estimatedUnits ?? 0) <= TIGHT.knowledge).toBe(true);
    expect(compiled.metrics.softBudgetExceeded).toBe(false);
  });

  test("a document that fits the knowledge allocation is still included whole", () => {
    const { resolved } = researchBudget("hal");
    const big = bigDocument();
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: resolved.limits,
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      knowledgeReferences: [big],
      allocations: resolved.allocations,
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const selection = compiled.provenance.knowledgeSelection;
    expect(selection?.method).toBe(KNOWLEDGE_SECTION_SELECTION_METHOD);
    expect(selection?.included).toHaveLength(1);
    expect(selection?.included[0]?.unit).toBe("whole-document");
    expect(selection?.documents?.[0]?.mode).toBe("whole-document");
    expect(compiled.request.knowledgeReferences?.[0]?.content).toBe(big.content);
    expect(compiled.request.knowledgeReferences?.[0]?.section).toBeUndefined();
  });

  test("an oversized section is subdivided into labelled parts that preserve provenance", () => {
    const long = makeReference(
      "skill.synthetic#long.md",
      `# Long Guide\n\n## Logging and validation\n\n${Array.from({ length: 5 }, () => `${"Logging guidance paragraph with enough words to be measured. ".repeat(50)}\n`).join("\n")}\n## Session handling\n\n${"Session guidance paragraph with enough words to be measured. ".repeat(200)}\n`,
      { priority: 10 },
    );
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: { softBudget: 48000, hardLimit: 64000, modelContextCapacity: 80000 },
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      knowledgeReferences: [long],
      allocations: { ...TIGHT, knowledge: 3000 },
      missionFamily: null,
      assessmentObjective: OBJECTIVE,
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const selection = compiled.provenance.knowledgeSelection;
    const parts = selection?.included.filter((entry) => entry.unit === "section-part") ?? [];
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]?.part).toEqual({ index: 1, total: parts[0]?.part?.total });
    expect(parts.every((entry) => entry.sectionId === parts[0]?.sectionId)).toBe(true);
    const contents = (compiled.request.knowledgeReferences ?? []).filter((item) => item.section?.part !== null && item.section?.part !== undefined);
    expect(contents[0]?.content).toContain("part 1 of");
    expect(contents[0]?.content).toContain("## Logging and validation");
    expect(contents[0]?.content.startsWith('[Reference section of "long.md"')).toBe(true);
    // Parts tile the section contiguously in source lines.
    for (let index = 1; index < contents.length; index += 1) {
      expect(contents[index]?.section?.lineStart).toBe((contents[index - 1]?.section?.lineEnd ?? 0) + 1);
    }
    expect(selection?.documents?.[0]?.mode).toBe("sections");
    expect((selection?.estimatedUnits ?? 0) <= 3000).toBe(true);
  });

  test("essential evidence and policy instructions are never displaced by any allocation", () => {
    const baseline = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: LEGACY_LIMITS,
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      compiledAt: NOW,
    });
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: { softBudget: 48000, hardLimit: 64000, modelContextCapacity: 80000 },
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      knowledgeReferences: [bigDocument()],
      allocations: { knowledge: 1, mathematical: 1, informational: 1, historical: 1, dependencies: 1 },
      compiledAt: NOW,
    });
    expect(baseline.ok && compiled.ok).toBe(true);
    if (!baseline.ok || !compiled.ok) return;
    expect(compiled.metrics.requiredContextBlocked).toBe(false);
    expect(compiled.metrics.instructionUnits).toBe(baseline.metrics.instructionUnits);
    expect(compiled.request.untrustedEvidence.map((item) => item.evidenceId)).toEqual(baseline.request.untrustedEvidence.map((item) => item.evidenceId));
    expect(compiled.request.trustedFraming).toEqual(baseline.request.trustedFraming);
    expect(compiled.provenance.knowledgeSelection?.included).toEqual([]);
    expect(compiled.request.knowledgeReferences).toBeUndefined();
    expect(compiled.provenance.knowledgeSelection?.omitted.length).toBeGreaterThan(0);
  });

  test("HAL and SAL compile independently: the consumer is recorded and distinguishes the snapshot", () => {
    const { resolved, record } = researchBudget("hal");
    const base = {
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: resolved.limits,
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      knowledgeReferences: [bigDocument(2)],
      allocations: resolved.allocations,
      compiledAt: NOW,
    };
    const hal = compileContext({ ...base, consumer: "hal", budget: record });
    const sal = compileContext({ ...base, consumer: "sal", budget: record });
    const halAgain = compileContext({ ...base, consumer: "hal", budget: record });
    expect(hal.ok && sal.ok && halAgain.ok).toBe(true);
    if (!hal.ok || !sal.ok || !halAgain.ok) return;
    expect(hal.provenance.snapshotId).not.toBe(sal.provenance.snapshotId);
    expect(hal.provenance.snapshotId).toBe(halAgain.provenance.snapshotId);
    expect(hal.provenance.consumer).toBe("hal");
    expect(sal.provenance.consumer).toBe("sal");
    expect(hal.provenance.budget).toEqual(record);
    expect(sal.provenance.budget).toEqual(record);
    expect(hal.provenance.selectionHash).toBe(sal.provenance.selectionHash);
    // Different SAL allocations produce a different selection for the same material.
    const smallerSal = compileContext({ ...base, consumer: "sal", allocations: { ...resolved.allocations, knowledge: 600 } });
    expect(smallerSal.ok).toBe(true);
    if (!smallerSal.ok) return;
    expect(smallerSal.provenance.selectionHash).not.toBe(hal.provenance.selectionHash);
    expect(smallerSal.provenance.knowledgeSelection?.documents?.[0]?.mode).toBe("sections");
    expect(hal.provenance.knowledgeSelection?.documents?.[0]?.mode).toBe("whole-document");
    expect((smallerSal.provenance.knowledgeSelection?.estimatedUnits ?? 0)).toBeLessThan(hal.provenance.knowledgeSelection?.estimatedUnits ?? 0);
  });

  test("deterministic results obey the mathematical allocation and keep their identities", () => {
    const envelope = reasoningEnvelope();
    const base = {
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: { softBudget: 48000, hardLimit: 64000, modelContextCapacity: 80000 },
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      reasoningRecords: [envelope],
      compiledAt: NOW,
    };
    const admitted = compileContext({ ...base, allocations: TIGHT });
    const constrained = compileContext({ ...base, allocations: { ...TIGHT, mathematical: 1 } });
    expect(admitted.ok && constrained.ok).toBe(true);
    if (!admitted.ok || !constrained.ok) return;
    expect(admitted.request.reasoningResults).toHaveLength(1);
    expect(admitted.request.reasoningResults?.[0]).toMatchObject({ resultId: envelope.resultId, algorithmId: envelope.algorithm.algorithmId, algorithmVersion: envelope.algorithm.version });
    expect(admitted.provenance.reasoningSelection?.omitted).toEqual([]);
    expect((constrained.request.reasoningResults ?? [])).toEqual([]);
    expect(constrained.provenance.reasoningSelection?.omitted.map((entry) => entry.reason)).toEqual(["omitted-reasoning-result-above-mathematical-allocation"]);
  });

  test("historical context is labelled interpretation, bounded by its allocation, with withheld outcomes counted", () => {
    const entries = [
      {
        recordId: "hyp-1",
        recordKind: "hypothesis",
        runId: "run-earlier",
        domainId: DOMAIN,
        questionId: QUESTION.questionId,
        recordedAt: "2026-12-10T00:00:00.000Z",
        attribution: "model-generated:hal:adapter:model",
        summary: { statement: "Earlier interpretation of the same question." },
      },
      {
        recordId: "hyp-2",
        recordKind: "hypothesis",
        runId: "run-earlier",
        domainId: DOMAIN,
        questionId: QUESTION.questionId,
        recordedAt: "2026-12-11T00:00:00.000Z",
        attribution: "model-generated:hal:adapter:model",
        summary: { statement: "Second earlier interpretation of the same question." },
      },
    ];
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: { softBudget: 48000, hardLimit: 64000, modelContextCapacity: 80000 },
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      allocations: TIGHT,
      historicalContext: {
        entries,
        excluded: [{ recordId: "outcome-1", recordKind: "verified-outcome", reason: "outcome-of-assessed-question-withheld" }],
        method: "odyssey-historical-context-same-mission-v1",
        limitations: ["Bounded to the same mission."],
      },
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const historical = compiled.provenance.historicalSelection;
    expect(historical?.method).toBe("odyssey-historical-context-same-mission-v1");
    expect(historical?.included).toHaveLength(1);
    expect(historical?.omitted.map((entry) => entry.reason)).toEqual(["omitted-historical-record-above-historical-allocation"]);
    expect(historical?.excludedOutcomeCount).toBe(1);
    expect(historical?.limitations).toContain("Bounded to the same mission.");
    expect(compiled.request.historicalContext).toHaveLength(1);
    expect(compiled.request.historicalContext?.[0]).toMatchObject({ recordId: "hyp-1", authority: "historical-interpretation-not-evidence", attribution: "model-generated:hal:adapter:model" });
    expect(compiled.request.limitations.some((line) => line.includes("HISTORICAL INTERPRETATION"))).toBe(true);
    expect(compiled.request.limitations.some((line) => line.includes("withheld"))).toBe(true);
    // Historical records never enter the evidence block.
    expect(compiled.request.untrustedEvidence.map((item) => item.evidenceId)).toEqual(EVIDENCE.map((item) => item.evidenceId));
  });

  test("the dependency summary is included only within its allocation and states its semantics", () => {
    const dependencySummary = {
      summary: { duplicateEvidence: [["ev-a", "ev-b"]], sharedSourceEvidence: [["ev-a", "ev-b"]], dependencyKinds: { declared: 1 }, examples: [], unlistedPairs: 0, truncated: false, note: "provenance overlap only" },
      truncated: false,
      matchedPairs: 1,
      recordsConsidered: 2,
      dependencyKinds: { declared: 1 },
    };
    const base = {
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: { softBudget: 48000, hardLimit: 64000, modelContextCapacity: 80000 },
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      dependencySummary,
      compiledAt: NOW,
    };
    const admitted = compileContext({ ...base, allocations: TIGHT });
    const refused = compileContext({ ...base, allocations: { ...TIGHT, dependencies: 1 } });
    expect(admitted.ok && refused.ok).toBe(true);
    if (!admitted.ok || !refused.ok) return;
    expect(admitted.provenance.dependencySummary?.included).toBe(true);
    expect(admitted.provenance.dependencySummary?.method).toBe("ae35-evidence-dependency-summary-v1");
    expect(admitted.request.dependencySummary?.semantics).toContain("Provenance overlap only");
    expect(admitted.request.dependencySummary?.matchedPairs).toBe(1);
    expect(JSON.stringify(admitted.request.dependencySummary)).not.toMatch(/"probability":|"coefficient":/);
    expect(refused.provenance.dependencySummary?.included).toBe(false);
    expect(refused.request.dependencySummary).toBeUndefined();
    expect(refused.request.limitations.some((line) => line.startsWith("Evidence dependency summary omitted"))).toBe(true);
  });

  test("explicit operator selection ranks a reference first but still obeys the allowance", () => {
    const first = makeReference("skill.synthetic#alpha.md", `# Alpha\n\n${Array.from({ length: 12 }, (_, index) => `Alpha guidance paragraph ${index}. ${"Alpha guidance. ".repeat(20)}\n`).join("\n")}`, { priority: 10 });
    const second = makeReference("skill.synthetic#beta.md", `# Beta\n\n${"Beta guidance. ".repeat(200)}`, { priority: 40 });
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: { softBudget: 48000, hardLimit: 64000, modelContextCapacity: 80000 },
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      knowledgeReferences: [first, second],
      allocations: { ...TIGHT, knowledge: 1600 },
      explicitReferenceIds: ["skill.synthetic#beta.md"],
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const selection = compiled.provenance.knowledgeSelection;
    expect(selection?.included[0]?.referenceId).toBe("skill.synthetic#beta.md");
    expect(selection?.included[0]?.scoreReasons).toContain("explicit operator selection +8");
    expect(selection?.included[0]?.unit).toBe("whole-document");
    expect(selection?.omitted.map((entry) => entry.reason)).toContain("omitted-knowledge-section-above-knowledge-allocation");
  });

  test("every estimated unit is accounted for by exactly one category", () => {
    const { resolved, record } = researchBudget("hal");
    const compiled = compileContext({
      missionId: MISSION,
      runId: RUN,
      domainDeclaration: DECLARATION,
      question: QUESTION,
      limits: resolved.limits,
      evidence: EVIDENCE,
      unsupportedRepresentations: [],
      reasoningRecords: [reasoningEnvelope()],
      knowledgeReferences: [bigDocument(2), makeReference("mcp.synthetic#response", '{"answer":"term"}', { extensionId: "mcp-server.synthetic", extensionType: "mcp-server" })],
      knowledgeSourceNotes: ["informational source mcp-server.synthetic unavailable: http-500"],
      allocations: resolved.allocations,
      consumer: "sal",
      budget: record,
      historicalContext: { entries: [], excluded: [], method: "odyssey-historical-context-same-mission-v1", limitations: [] },
      dependencySummary: { summary: { note: "provenance overlap only" }, truncated: false, matchedPairs: 0, recordsConsidered: EVIDENCE.length, dependencyKinds: {} },
      compiledAt: NOW,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const provenance = compiled.provenance;
    const dependencyUnits = provenance.dependencySummary?.included ? provenance.dependencySummary.estimatedUnits : 0;
    expect(compiled.metrics.estimatedTotalUnits).toBe(
      compiled.metrics.instructionUnits +
        compiled.metrics.selectedEvidenceUnits +
        (provenance.reasoningSelection?.estimatedUnits ?? 0) +
        (provenance.knowledgeSelection?.estimatedUnits ?? 0) +
        (provenance.historicalSelection?.estimatedUnits ?? 0) +
        dependencyUnits,
    );
    expect(provenance.knowledgeSelection?.included.some((entry) => entry.unit === "whole-document" && entry.extensionId === "mcp-server.synthetic")).toBe(true);
    expect(provenance.knowledgeSelection?.limitations).toContain("informational source mcp-server.synthetic unavailable: http-500");
    expect(compiled.request.knowledgeReferences?.some((item) => item.extensionType === "mcp-server")).toBe(true);
  });
});

test("curated and informational references share the remaining cap without displacing evidence", () => {
  const guide = makeReference("skill.synthetic#guide", "g".repeat(800));
  const info = makeReference("mcp.synthetic#info", "i".repeat(800), {
    extensionId: "mcp-server.synthetic", extensionType: "mcp-server",
  });
  const result = compileContext({
    missionId: MISSION, runId: RUN, domainDeclaration: DECLARATION, question: QUESTION,
    limits: { softBudget: 1000, hardLimit: 1000, modelContextCapacity: 2000 },
    evidence: EVIDENCE, unsupportedRepresentations: [], compiledAt: NOW,
    allocations: TIGHT, knowledgeReferences: [info, guide], explicitReferenceIds: [guide.referenceId],
  });
  if (!result.ok) throw new Error(result.message);
  expect(result.metrics.estimatedTotalUnits).toBeLessThanOrEqual(1000);
  expect(result.request.untrustedEvidence).toHaveLength(3);
  expect(result.request.knowledgeReferences?.map(item => item.referenceId)).toEqual([guide.referenceId]);
  expect(result.provenance.knowledgeSelection?.omitted.map(item => item.referenceId)).toEqual([info.referenceId]);
});

test("reselection reserves full rendered framing when the compact selection has unused space", () => {
  const guide = makeReference("skill.synthetic#guide", "g".repeat(800));
  const other = makeReference("skill.synthetic#other", "i".repeat(800));
  const result = compileContext({
    missionId: MISSION, runId: RUN, domainDeclaration: DECLARATION, question: QUESTION,
    limits: { softBudget: 1150, hardLimit: 1150, modelContextCapacity: 2000 },
    evidence: EVIDENCE, unsupportedRepresentations: [], compiledAt: NOW,
    allocations: TIGHT, knowledgeReferences: [other, guide], explicitReferenceIds: [guide.referenceId],
    renderedUnits: selected => 550 + (selected.knowledgeReferences?.length ?? 0) * 310,
  });
  if (!result.ok) throw new Error(result.message);
  expect(result.request.untrustedEvidence).toHaveLength(3);
  expect(result.request.knowledgeReferences?.map(item => item.referenceId)).toEqual([guide.referenceId]);
  expect(result.metrics.estimatedTotalUnits).toBe(860);
});
