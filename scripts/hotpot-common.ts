import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha256Digest, type DcsDeclaration } from "../src/contracts/index.ts";
import type { DomainCapability } from "../src/discovery/index.ts";
import { buildMockDraft, classifyDeclaredRepresentation, resolveDeclaredPin } from "../src/discovery/shared/index.ts";
import { hotpotPacket, hotpotPrediction, type HotpotPacket, type HotpotFact } from "../src/evaluation/hotpot.ts";

export const domainId = "hotpotqa";
export const questionId = "distractor";
export const primary = "knowledge-pack.odyssey-native";
export const skill = "skill.owasp-security-terminology";
export const expectedRefs = [primary + "#finding-support-discipline.md", skill + "#Security_Terminology_Cheat_Sheet.md"];
export const now = () => "2026-12-16T00:00:00.000Z";
export const declaration: DcsDeclaration = {
  domainId, domainRevision: "1.0", dcsVersion: "0.1", status: "m2-synthetic",
  implementedQuestionIds: [questionId], supportedArtifactKinds: ["passages"], supportedMediaTypes: ["application/json"],
  questions: [{ questionId, description: "Answer the question in the passages artifact using the supplied paragraphs.",
    nonGoals: ["External retrieval"], outputLabels: ["response"] }],
  requiredEvidenceRoles: ["passages"], optionalEvidenceRoles: [], contextPriorityOrder: ["passages"],
  allowedOperations: ["fixture.read", "persistence.write", "mock.reason"],
  forbiddenOperations: ["network.fetch", "shell.exec", "provider.inference"],
  locatorSyntax: "json-pointer", versionSemanticsId: "not-applicable",
};

export type Scripted = { text: string; sentences: [number, number][] } | null;
export type Gold = HotpotPacket & { _id: string; answer: string; supporting_facts: HotpotFact[] };
export type Submission = { answer: Record<string, string>; sp: Record<string, HotpotFact[]> };

export function ensure(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new Error(detail);
}

// A disposable task registry. The task has no expected answers or rule-derived verdict.
export function task(reply: Scripted, spec = declaration): DomainCapability {
  return {
    declaration: spec,
    rulesSummary: [
      "Give only the short answer in statement. Use response as the domain label.",
      "Cite each supporting sentence as /context/{paragraph index}/1/{sentence index}, both zero-based.",
    ],
    resolvePin: pin => resolveDeclaredPin(spec, pin),
    classifyRepresentation: input => classifyDeclaredRepresentation(spec, input),
    inspectArtifactStructure({ rawContent }) {
      try {
        hotpotPacket(JSON.parse(rawContent));
        return { ok: true };
      } catch {
        return { ok: false, code: "bad-packet", errorKind: "malformed-fixture", message: "Invalid reader packet" };
      }
    },
    synthesizeMockDraft(input) {
      const source = input.scopedEvidence[0];
      if (!reply || !source) return { ok: false, code: "missing-output", message: "No scripted response" };
      return buildMockDraft({
        input, domainId, domainRevision: declaration.domainRevision, dcsVersion: declaration.dcsVersion,
        label: "response", statement: reply.text, certainty: "evidence-backed",
        supportingCitations: reply.sentences.map(([p, s]) => ({
          evidenceId: source.evidenceId, contentHash: source.contentHash, role: source.artifactKind,
          locator: `/context/${p}/1/${s}` as const,
        })),
        contradictoryCitations: [], missingPrerequisites: [], limitations: ["Synthetic QA mechanics only."],
        environmentalConditions: [],
      });
    },
    validateDraftSupport(draft, evidence) {
      const issues = [];
      try {
        ensure(evidence.length === 1 && evidence[0], "Missing packet");
        hotpotPrediction(draft, evidence[0]);
      } catch {
        issues.push({ code: "invalid-support", message: "Expected valid sentence pointers and short answer." });
      }
      return { supported: !issues.length, expectedLabel: null, issues, requiredSupportingCitations: [],
        requiredContradictoryCitations: [], missingPrerequisites: [], requiredLimitations: [],
        rationale: "Only schema and citations are checked here. Correctness is scored separately." };
    },
  };
}

export type Scores = Record<string, number>;
export type ScoreResult = { metrics: Scores; warnings: string[] };

export function officialScores(root: string, rows: Gold[], submissions: Record<string, Submission>) {
  const gold = rows.map(({ _id, answer, supporting_facts }) => ({ _id, answer, supporting_facts }));
  const path = join(root, "score-" + gold.length + ".json");
  writeFileSync(path, JSON.stringify({ gold, submissions }), { flag: "wx" });
  const result = Bun.spawnSync({
    cmd: ["python3", "-I", "-S", "-B", "scripts/hotpot-scorer.py", path],
    stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH ?? "" },
  });
  ensure(result.exitCode === 0, "Official scorer failed: " + result.stderr.toString());
  return JSON.parse(result.stdout.toString()) as {
    results: Record<string, ScoreResult>; sha256: string; python: string; reader: string;
  };
}

export function loadDevelopment(file: string) {
  const stat = lstatSync(file);
  ensure(stat.isFile() && stat.size === 46320117, "Development checksum mismatch (file size)");
  const raw = readFileSync(file, "utf8");
  const checksum = sha256Digest(raw);
  ensure(checksum === "sha256:4e9ecb5c8d3b719f624d66b60f8d56bf227f03914f5f0753d6fa1b359d7104ea",
    "Development checksum mismatch");
  const rows: Gold[] = JSON.parse(raw);
  ensure(rows.length === 7405 && new Set(rows.map(item => item._id)).size === rows.length, "Unexpected IDs");
  return { rows, checksum };
}
