/**
 * DISCOVERY source-code-review — bounded mock draft synthesis (rev 0.1).
 *
 * Consumes only the scoped evidence handed to it and emits an untrusted draft
 * that still requires CHANDRA and DISCOVERY validation. Always labelled mock.
 */

import type { EvidenceRecord, UnsupportedRepresentationRecord } from "../../contracts/index.ts";
import { buildMockDraft } from "../shared/index.ts";
import type { MockDraftSynthesisInput, MockDraftSynthesisResult } from "../types.ts";
import { assessCodeReview } from "./assess.ts";
import type { CodeReviewTraceSummary } from "./assess.ts";
import {
  CODE_REVIEW_DOMAIN_ID,
  CODE_REVIEW_DOMAIN_REVISION,
  CODE_REVIEW_DCS_VERSION,
  CODE_REVIEW_HEURISTIC_ID,
  CODE_REVIEW_QUESTION_ID,
} from "./declaration.ts";

function describeTrace(label: string, trace: CodeReviewTraceSummary | null, rationale: string): string {
  if (!trace) return `Inconclusive: ${rationale}`;
  const place = `in "${trace.file}"`;
  if (label === "unguarded-path") {
    const sink = trace.sinks.find((entry) => entry.protection === "unprotected");
    return `Unguarded path (line heuristic ${CODE_REVIEW_HEURISTIC_ID}): "${trace.input}" (line ${trace.originLine}) reaches "${sink?.fragment ?? "a dangerous operation"}" at line ${sink?.line ?? "?"} ${place} with no guard line in between.`;
  }
  if (label === "ambiguous-path") {
    const sink = trace.sinks.find((entry) => entry.protection === "ambiguous");
    const guards = trace.guardLines.map((guard) => guard.line).join(", ");
    return `Ambiguous path (line heuristic ${CODE_REVIEW_HEURISTIC_ID}): only conditional guard line(s) ${guards} stand between "${trace.input}" (line ${trace.originLine}) and "${sink?.fragment ?? "a dangerous operation"}" at line ${sink?.line ?? "?"} ${place}; whether they stop execution cannot be established from lines.`;
  }
  if (label === "guarded-path") {
    const guard = trace.guardLines.find((entry) => !entry.conditional);
    const sink = trace.sinks.find((entry) => entry.protection === "guarded");
    return `Guarded path (line heuristic ${CODE_REVIEW_HEURISTIC_ID}): guard "${guard?.fragment ?? "guard"}" at line ${guard?.line ?? "?"} runs before "${trace.input}" reaches "${sink?.fragment ?? "a dangerous operation"}" at line ${sink?.line ?? "?"} ${place}.`;
  }
  if (label === "no-path-observed") {
    return `No path observed (line heuristic ${CODE_REVIEW_HEURISTIC_ID}): no declared dangerous operation in "${trace.functionName}" ${place} references "${trace.input}" or a variable assigned from it. This does not establish that the code is free of problems.`;
  }
  return `Inconclusive: ${rationale}`;
}

export function synthesizeCodeReviewMockDraft(
  input: MockDraftSynthesisInput,
): MockDraftSynthesisResult<string> {
  if (input.questionId !== CODE_REVIEW_QUESTION_ID) {
    return {
      ok: false,
      code: "unsupported-question",
      message: `source-code-review implements only "${CODE_REVIEW_QUESTION_ID}"; no draft was produced.`,
    };
  }
  const scopedEvidence: readonly EvidenceRecord[] = input.scopedEvidence.filter((record) => record.missionId === input.missionId);
  const unsupported: readonly UnsupportedRepresentationRecord[] = input.unsupportedRepresentations ?? [];
  const assessment = assessCodeReview(scopedEvidence, unsupported);
  if (!assessment.ok) {
    return {
      ok: false,
      code: "unsupportable-draft",
      message: `${assessment.rationale} ${assessment.issues.map((issue) => issue.message).join(" ")}`,
    };
  }
  const label = assessment.expectedLabel;
  return buildMockDraft({
    input,
    domainId: CODE_REVIEW_DOMAIN_ID,
    domainRevision: CODE_REVIEW_DOMAIN_REVISION,
    dcsVersion: CODE_REVIEW_DCS_VERSION,
    label,
    statement: describeTrace(label, assessment.trace, assessment.rationale),
    certainty: label === "inconclusive" ? "unknown" : "heuristic",
    supportingCitations: assessment.requiredSupportingCitations,
    contradictoryCitations: assessment.requiredContradictoryCitations,
    missingPrerequisites: assessment.missingPrerequisites,
    limitations: assessment.limitations,
    environmentalConditions: [
      `Offline static text only; heuristic ${CODE_REVIEW_HEURISTIC_ID}; no code was executed.`,
    ],
  });
}
