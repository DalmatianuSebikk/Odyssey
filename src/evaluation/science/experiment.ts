import { readFileSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { hashCanonicalValue, resolveJsonPointer, sha256Digest } from "../../contracts/index.ts";
import { gradeCapture, type CaptureKey } from "../verification.ts";
import { analyzeScience } from "./analysis.ts";
import { arms, check, protocol, validatePlan, type Attempt, type Plan, type Split } from "./design.ts";
import { domain, objective, fixtures, treeDigest, type PublicFiles } from "./fixtures.ts";
import { execute, model, type Capture } from "./pipeline.ts";

export interface ScienceRun {
  plan: Plan;
  attempts: Attempt[];
  report: ReturnType<typeof analyzeScience>;
  sources: Record<string, PublicFiles>;
  rubrics: Record<string, CaptureKey>;
}
export type Control = Pick<ScienceRun, "plan" | "attempts">;
export interface Options {
  repeats: number;
  split: Split;
  control?: Control;
  onPlan?: (plan: Plan) => void;
  onAttempt?: (attempt: Attempt) => void;
}

function grade(capture: Pick<Capture, "draft" | "evidence" | "status">, key: CaptureKey) {
  const { evidence, draft } = capture;
  const issues = gradeCapture(key, evidence, draft);
  if (!draft) return { answer: null, validCitations: 0, correct: false, issues };
  let validCitations = 0;
  function pointer(c: NonNullable<typeof draft>["supportingCitations"][number]) {
    const source = evidence.find(e => e.evidenceId === c.evidenceId);
    if (!source || c.contentHash !== source.contentHash || c.role !== source.artifactKind ||
        !resolveJsonPointer(JSON.parse(source.rawContent), c.locator).found) {
      issues.push("invalid-pointer");
      return "invalid";
    }
    validCitations++;
    return source.sourceId + ":" + c.locator;
  }
  const answer = { label: draft.domainLabel, support: draft.supportingCitations.map(pointer),
    conflict: draft.contradictoryCitations.map(pointer), missing: draft.missingPrerequisites.map(p => p.code) };
  return { answer, validCitations, correct: capture.status === "answered" && answer.label === key.label, issues };
}

// Rebuild the normalized answer and structural score without rerunning the reader.
export function verifyScienceScores(study: ScienceRun) {
  const { plan, attempts, sources, rubrics } = study;
  for (const spec of plan.cases) {
    const files = sources[spec.id]!;
    check(hashCanonicalValue({ domain, objective, files }) === spec.inputHash &&
      files.every(f => sha256Digest(f.rawContent) === f.contentHash) &&
      hashCanonicalValue(rubrics[spec.id]) === spec.rubricHash, "Public input or private rubric changed");
  }
  for (const r of attempts) {
    const evidence = r.evidenceIds.map(({ sourceId, evidenceId }) => {
      const file = sources[r.caseId]!.find(f => f.sourceId === sourceId);
      check(file, "Unknown source");
      return { ...file, evidenceId, basis: "observed" as const, sourceRevision: null,
        synthetic: true, trustClass: "untrusted-artifact" as const };
    });
    check(hashCanonicalValue(evidence.map(e => e.sourceId + ":" + e.contentHash).sort()) === hashCanonicalValue(r.delivered),
      "Delivered evidence changed");
    const result = grade({ evidence, draft: r.draft, status: r.status }, rubrics[r.caseId]!);
    const { answer, validCitations, correct, issues } = r;
    check(hashCanonicalValue(result) === hashCanonicalValue({ answer, validCitations, correct, issues }) &&
      (r.draft?.statement ?? "") === r.original, "Score does not match the stored draft");
  }
  return true;
}

function buildHash() {
  const entry = process.argv[1];
  return entry?.endsWith("/odyssey.js") ? sha256Digest(readFileSync(entry)) : treeDigest("src");
}

export async function runScience(options: Options): Promise<ScienceRun> {
  const cases = fixtures(options.split);
  const plan: Plan = {
    schema: "mission-v1", arms, protocol, models: [model], repeats: options.repeats, split: options.split,
    cases: cases.map(c => c.spec), synthetic: true, build: buildHash(), referenceHash: treeDigest("knowledge"),
    controlHash: options.control ? hashCanonicalValue(options.control) : null,
    settings: { reasoning: "mock-fixed", profile: "balanced", inputWindow: 16000, output: 2000, retries: 0, maxCost: 0 },
  };
  validatePlan(plan);
  if (options.control) analyzeScience(plan, [], options.control);
  const planHash = hashCanonicalValue(plan);
  options.onPlan?.(structuredClone(plan));
  const attempts: Attempt[] = [];
  const sources: ScienceRun["sources"] = {};
  const rubrics: ScienceRun["rubrics"] = {};
  const root = realpathSync(mkdtempSync(join(tmpdir(), "odyssey-science-")));
  try {
    for (const { spec, files, key } of cases) {
      sources[spec.id] = files;
      rubrics[spec.id] = key;
      for (let repeat = 1; repeat <= plan.repeats; repeat++) {
        // Counterbalance the starting arm without deriving reader IDs from labels or task names.
        for (let i = 0; i < arms.length; i++) {
          const arm = arms[(i + repeat - 1 + plan.cases.indexOf(spec)) % arms.length]!;
          const capture = await execute(root, attempts.length + 1, arm, files, plan.settings);
          const { evidence, draft, ...observation } = capture;
          const attempt: Attempt = {
            ...observation, ...grade(capture, key), draft,
            evidenceIds: evidence.map(({ sourceId, evidenceId }) => ({ sourceId, evidenceId })),
            original: draft?.statement ?? "", planHash, model, arm, caseId: spec.id, repeat, cost: 0, confidence: null,
            delivered: evidence.map(e => e.sourceId + ":" + e.contentHash).sort(),
            firstUsefulMs: null, reportMs: null, repeatedWork: null, review: null,
            reviewId: randomBytes(24).toString("hex"),
          };
          attempts.push(attempt);
          options.onAttempt?.(structuredClone(attempt));
        }
      }
    }
    check(plan.build === buildHash() && plan.referenceHash === treeDigest("knowledge"), "Study inputs changed");
    const study = { plan, attempts, sources, rubrics, report: analyzeScience(plan, attempts, options.control) };
    verifyScienceScores(study);
    return study;
  } finally { rmSync(root, { recursive: true, force: true }); }
}
