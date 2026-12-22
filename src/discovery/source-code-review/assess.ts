/**
 * DISCOVERY source-code-review — deterministic assessment (rev 0.1).
 *
 * Implements the declared line-level heuristic `py-line-guard-v1` over static
 * text. Source text is data: nothing is executed, imported, built or
 * evaluated. The result is a heuristic at best, never a confirmation.
 */

import {
  splitTextLines,
  type EvidenceCitation,
  type EvidenceRecord,
  type LineRangeLocator,
  type MissingPrerequisite,
  type UnsupportedRepresentationRecord,
  type ValidationIssue,
} from "../../contracts/index.ts";
import { CODE_REVIEW_HEURISTIC_ID, CODE_REVIEW_QUESTION_ID } from "./declaration.ts";
import { inspectSourceText, parseReviewContract } from "./fixtures.ts";
import type { ReviewContract } from "./fixtures.ts";

export const CODE_REVIEW_HEURISTIC_LIMITATION = `Line-level heuristic (${CODE_REVIEW_HEURISTIC_ID}) only: no code was executed, built or installed, and no data flow was traced semantically.`;

export type CodeReviewUnresolvedCode =
  | "missing-review-contract"
  | "multiple-review-contracts"
  | "missing-source-file"
  | "ambiguous-target-file"
  | "unsupported-source-representation"
  | "unsupported-language"
  | "invalid-contract-target"
  | "missing-target-function"
  | "input-not-found"
  | "missing-context";

type SinkProtection = "unprotected" | "ambiguous" | "guarded";

export interface CodeReviewTraceSummary {
  readonly file: string;
  readonly functionName: string;
  readonly input: string;
  readonly originLine: number;
  readonly derivations: readonly number[];
  readonly guardLines: readonly { readonly line: number; readonly conditional: boolean; readonly fragment: string }[];
  readonly sinks: readonly { readonly line: number; readonly protection: SinkProtection; readonly fragment: string }[];
  readonly missingContext: readonly string[];
}

export type CodeReviewAssessment =
  | {
      readonly ok: true;
      readonly expectedLabel: string;
      readonly requiredSupportingCitations: readonly EvidenceCitation[];
      readonly requiredContradictoryCitations: readonly EvidenceCitation[];
      readonly missingPrerequisites: readonly MissingPrerequisite[];
      readonly limitations: readonly string[];
      readonly rationale: string;
      readonly trace: CodeReviewTraceSummary | null;
    }
  | {
      readonly ok: false;
      readonly errorKind: "malformed-fixture" | "unsupported-representation" | "unsupported-question";
      readonly issues: readonly ValidationIssue[];
      readonly rationale: string;
    };

const IDENTIFIER = /^[A-Za-z_]\w*$/;
const isIdentifier = (value: string): boolean => IDENTIFIER.test(value);

const byRecord = (a: EvidenceRecord, b: EvidenceRecord): number =>
  a.contentHash.localeCompare(b.contentHash) || a.evidenceId.localeCompare(b.evidenceId);

function cite(record: EvidenceRecord, locator: LineRangeLocator): EvidenceCitation {
  return { evidenceId: record.evidenceId, contentHash: record.contentHash, role: record.artifactKind, locator };
}

/** File name without a leading artifact-kind prefix (`source-file-app.py` -> `app.py`). */
export function logicalFileName(sourceId: string): string {
  const base = (sourceId.split("/").pop() ?? sourceId).split("\\").pop() ?? sourceId;
  return base.replace(/^source-file[-_]/, "");
}

const fileMatches = (record: EvidenceRecord, fileName: string): boolean =>
  logicalFileName(record.provenance.sourceId) === fileName || record.provenance.sourceId.split("/").pop() === fileName;

function lineRange(start: number, end: number): LineRangeLocator {
  return start === end ? `L${start}` : `L${start}-L${end}`;
}

function wholeFile(record: EvidenceRecord): LineRangeLocator {
  const count = splitTextLines(record.rawContent).length;
  return lineRange(1, Math.max(1, count));
}

/**
 * Line range of a top-level JSON key in a pretty-printed or compact document.
 * Uses a string-aware bracket count; returns null when the key is not found.
 */
export function jsonTopLevelKeyLineRange(rawContent: string, key: string): LineRangeLocator | null {
  const lines = splitTextLines(rawContent);
  const pattern = new RegExp(`^\\s*"${key}"\\s*:`);
  const start = lines.findIndex((line) => pattern.test(line));
  if (start < 0) return null;
  let depth = 0;
  let opened = false;
  let inString = false;
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const offset = index === start ? (pattern.exec(line)?.[0].length ?? 0) : 0;
    for (let position = offset; position < line.length; position += 1) {
      const char = line.charAt(position);
      if (inString) {
        if (char === "\\") position += 1;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === "{" || char === "[") {
        depth += 1;
        opened = true;
      } else if (char === "}" || char === "]") depth -= 1;
    }
    if (opened && depth <= 0) return lineRange(start + 1, index + 1);
    if (!opened && index === start) return `L${start + 1}`;
  }
  return lineRange(start + 1, lines.length);
}

function contractCitations(record: EvidenceRecord): EvidenceCitation[] {
  const whole = wholeFile(record);
  const locate = (key: string): LineRangeLocator => jsonTopLevelKeyLineRange(record.rawContent, key) ?? whole;
  return [cite(record, locate("target")), cite(record, locate("sinks")), cite(record, locate("guards"))];
}

interface CodeLine {
  readonly number: number;
  readonly indent: number;
  readonly code: string;
}

type Trace =
  | { readonly kind: "function-not-found" }
  | { readonly kind: "input-not-found"; readonly defLine: number; readonly bodyEnd: number }
  | {
      readonly kind: "traced";
      readonly defLine: number;
      readonly bodyEnd: number;
      readonly originLine: number;
      readonly derivations: readonly number[];
      readonly guardLines: readonly { readonly line: number; readonly conditional: boolean; readonly fragment: string }[];
      readonly sinks: readonly { readonly line: number; readonly protection: SinkProtection; readonly fragment: string }[];
    };

/** Line-level trace of one top-level function. Heuristic by construction; not a semantic analysis. */
export function traceFunction(rawContent: string, contract: ReviewContract): Trace {
  const lines = splitTextLines(rawContent);
  const { function: functionName, input } = contract.target;
  const defPattern = new RegExp(`^(?:async\\s+)?def\\s+${functionName}\\s*\\(`);
  const defIndex = lines.findIndex((line) => defPattern.test(line));
  if (defIndex < 0) return { kind: "function-not-found" };
  const defLine = defIndex + 1;

  const body: CodeLine[] = [];
  for (let index = defIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const code = line.trim();
    if (code.length === 0 || code.startsWith("#")) continue;
    if (/^\S/.test(line)) break;
    body.push({ number: index + 1, indent: line.length - line.trimStart().length, code });
  }
  const first = body[0];
  const bodyEnd = body[body.length - 1]?.number ?? defLine;
  const baseIndent = first?.indent ?? 0;

  const inputWord = new RegExp(`\\b${input}\\b`);
  let originLine: number | null = inputWord.test(lines[defIndex] ?? "") ? defLine : null;
  let startIndex = 0;
  if (originLine === null) {
    const assignPattern = new RegExp(`^${input}\\s*=(?!=)`);
    const assigned = body.findIndex((line) => assignPattern.test(line.code));
    if (assigned < 0) return { kind: "input-not-found", defLine, bodyEnd };
    originLine = body[assigned]?.number ?? defLine;
    startIndex = assigned + 1;
  }

  const tainted = new Set<string>([input]);
  const derivations: number[] = [];
  const guardLines: Array<{ line: number; conditional: boolean; fragment: string }> = [];
  const sinks: Array<{ line: number; protection: SinkProtection; fragment: string }> = [];
  const referencesTainted = (code: string): boolean => {
    for (const name of tainted) {
      if (new RegExp(`\\b${name}\\b`).test(code)) return true;
    }
    return false;
  };

  for (let index = startIndex; index < body.length; index += 1) {
    const line = body[index];
    if (!line) continue;
    const sinkFragment = contract.sinks.find((fragment) => line.code.includes(fragment));
    const guardFragment = contract.guards.find((fragment) => line.code.includes(fragment));
    const references = referencesTainted(line.code);

    if (sinkFragment !== undefined && references) {
      const unconditional = guardLines.some((guard) => !guard.conditional);
      const conditional = guardLines.some((guard) => guard.conditional);
      sinks.push({
        line: line.number,
        protection: unconditional ? "guarded" : conditional ? "ambiguous" : "unprotected",
        fragment: sinkFragment,
      });
    }
    if (guardFragment !== undefined && references) {
      const conditional = line.indent > baseIndent || /^(?:if|elif|while)\b/.test(line.code);
      guardLines.push({ line: line.number, conditional, fragment: guardFragment });
    }
    const assigned = /^([A-Za-z_]\w*)\s*=(?!=)/.exec(line.code);
    if (assigned?.[1] && references && !tainted.has(assigned[1])) {
      tainted.add(assigned[1]);
      derivations.push(line.number);
    }
  }

  return { kind: "traced", defLine, bodyEnd, originLine, derivations, guardLines, sinks };
}

/**
 * Decides whether the declared input reaches a declared dangerous operation
 * without a guard line, from static text only. Unknown or missing inputs yield
 * an explicit `inconclusive` with the reason; nothing is invented.
 */
export function assessCodeReview(
  scopedEvidence: readonly EvidenceRecord[],
  unsupportedRepresentations: readonly UnsupportedRepresentationRecord[] = [],
): CodeReviewAssessment {
  const records = [...scopedEvidence].sort(byRecord);
  const limitations: string[] = [CODE_REVIEW_HEURISTIC_LIMITATION];
  for (const record of unsupportedRepresentations) {
    limitations.push(
      `Artifact "${record.sourceId}" (${record.mediaType}) could not be interpreted and was not reviewed: ${record.reason}`,
    );
  }

  const parsed: Array<{ record: EvidenceRecord; contract: ReviewContract | null }> = [];
  for (const record of records) {
    if (record.artifactKind === "review-contract") {
      const result = parseReviewContract(record.rawContent);
      if (!result.ok) {
        const message = `Review contract "${record.provenance.sourceId}" is malformed (${result.failure.code} at ${result.failure.path}): ${result.failure.message}`;
        return { ok: false, errorKind: "malformed-fixture", issues: [{ code: "malformed-evidence", message, evidenceId: record.evidenceId }], rationale: message };
      }
      parsed.push({ record, contract: result.value });
    } else if (record.artifactKind === "source-file") {
      const inspection = inspectSourceText(record.rawContent);
      if (!inspection.ok) {
        const message = `Source file "${record.provenance.sourceId}" is malformed: ${inspection.message}`;
        return { ok: false, errorKind: "malformed-fixture", issues: [{ code: "malformed-evidence", message, evidenceId: record.evidenceId }], rationale: message };
      }
      parsed.push({ record, contract: null });
    }
  }

  const contracts = parsed.filter((entry): entry is { record: EvidenceRecord; contract: ReviewContract } => entry.contract !== null);
  const sources = parsed.filter((entry) => entry.record.artifactKind === "source-file");

  const inconclusive = (
    code: CodeReviewUnresolvedCode,
    description: string,
    citations: readonly EvidenceCitation[],
  ): CodeReviewAssessment => ({
    ok: true,
    expectedLabel: "inconclusive",
    requiredSupportingCitations: [...citations],
    requiredContradictoryCitations: [],
    missingPrerequisites: [{ code, description, affectedQuestionId: CODE_REVIEW_QUESTION_ID }],
    limitations: [...limitations],
    rationale: description,
    trace: null,
  });

  if (contracts.length === 0) {
    return inconclusive(
      "missing-review-contract",
      "No review contract was supplied, so no target function, input, dangerous operation, or guard is declared.",
      sources.map((entry) => cite(entry.record, wholeFile(entry.record))),
    );
  }
  if (contracts.length > 1) {
    return inconclusive(
      "multiple-review-contracts",
      `${contracts.length} review contracts were supplied; the review target is ambiguous.`,
      contracts.map((entry) => cite(entry.record, wholeFile(entry.record))),
    );
  }

  const contractRecord = contracts[0]?.record;
  const contract = contracts[0]?.contract;
  if (!contractRecord || !contract) {
    return inconclusive("missing-review-contract", "No usable review contract was supplied.", []);
  }
  const contractCites = contractCitations(contractRecord);

  if (contract.language !== "python") {
    return inconclusive(
      "unsupported-language",
      `Review contract "${contract.contractId}" declares language "${contract.language}", which has no line heuristic in this revision.`,
      contractCites,
    );
  }
  if (!isIdentifier(contract.target.function) || !isIdentifier(contract.target.input)) {
    return inconclusive(
      "invalid-contract-target",
      `Review contract "${contract.contractId}" names a function or input that is not a plain identifier.`,
      contractCites,
    );
  }

  const targetFiles = sources.filter((entry) => fileMatches(entry.record, contract.target.file));
  const target = targetFiles[0]?.record;
  const missingContext = contract.requiredContext.filter(
    (name) => !sources.some((entry) => entry.record !== target && fileMatches(entry.record, name)),
  );
  for (const name of missingContext) {
    limitations.push(`Required context "${name}" was not supplied; code defined there was not examined.`);
  }

  if (targetFiles.length > 1) {
    return inconclusive(
      "ambiguous-target-file",
      `${targetFiles.length} supplied files are named "${contract.target.file}"; the review target is ambiguous.`,
      contractCites,
    );
  }
  if (!target) {
    const unsupportedTarget = unsupportedRepresentations.find(
      (record) => record.artifactKind === "source-file" && logicalFileName(record.sourceId) === contract.target.file,
    );
    if (unsupportedTarget) {
      return inconclusive(
        "unsupported-source-representation",
        `Target file "${contract.target.file}" was supplied as ${unsupportedTarget.mediaType}, which cannot be reviewed: ${unsupportedTarget.reason}`,
        contractCites,
      );
    }
    return inconclusive(
      "missing-source-file",
      `Target file "${contract.target.file}" was not supplied, so function "${contract.target.function}" could not be read.`,
      contractCites,
    );
  }

  const trace = traceFunction(target.rawContent, contract);
  if (trace.kind === "function-not-found") {
    return inconclusive(
      "missing-target-function",
      `Function "${contract.target.function}" was not found at the top level of "${contract.target.file}".`,
      [...contractCites, cite(target, wholeFile(target))],
    );
  }
  const functionRange = lineRange(trace.defLine, trace.bodyEnd);
  if (trace.kind === "input-not-found") {
    return inconclusive(
      "input-not-found",
      `Input "${contract.target.input}" is neither a parameter of "${contract.target.function}" nor assigned at the start of a line in its body.`,
      [...contractCites, cite(target, functionRange)],
    );
  }

  const hasUnprotected = trace.sinks.some((sink) => sink.protection === "unprotected");
  const hasAmbiguous = trace.sinks.some((sink) => sink.protection === "ambiguous");
  const protection: SinkProtection | null = hasUnprotected ? "unprotected" : hasAmbiguous ? "ambiguous" : trace.sinks.length > 0 ? "guarded" : null;

  if (protection === null) {
    limitations.push("No path was observed by the line heuristic; this does not establish that the code is free of problems.");
    return {
      ok: true,
      expectedLabel: "no-path-observed",
      requiredSupportingCitations: [...contractCites, cite(target, functionRange)],
      requiredContradictoryCitations: [],
      missingPrerequisites: [],
      limitations,
      rationale: `No declared dangerous operation in "${contract.target.function}" references "${contract.target.input}" or a variable assigned from it.`,
      trace: { file: contract.target.file, functionName: contract.target.function, input: contract.target.input, originLine: trace.originLine, derivations: trace.derivations, guardLines: trace.guardLines, sinks: trace.sinks, missingContext },
    };
  }

  const deciding = trace.sinks.filter((sink) => sink.protection === protection);
  const lastDeciding = Math.max(...deciding.map((sink) => sink.line));
  const pathLines = new Set<number>([
    trace.originLine,
    ...trace.derivations,
    ...trace.guardLines.map((guard) => guard.line),
    ...deciding.map((sink) => sink.line),
  ]);
  const pathCitations = [...pathLines]
    .filter((number) => number <= lastDeciding)
    .sort((left, right) => left - right)
    .map((number) => cite(target, `L${number}`));
  const summary: CodeReviewTraceSummary = {
    file: contract.target.file,
    functionName: contract.target.function,
    input: contract.target.input,
    originLine: trace.originLine,
    derivations: trace.derivations,
    guardLines: trace.guardLines,
    sinks: trace.sinks,
    missingContext,
  };

  if (protection === "guarded" && missingContext.length > 0) {
    limitations.push("The guard line was seen, but its definition is in unsupplied required context and was not examined.");
    return {
      ok: true,
      expectedLabel: "inconclusive",
      requiredSupportingCitations: [...contractCites, ...pathCitations],
      requiredContradictoryCitations: [],
      missingPrerequisites: [
        { code: "missing-context", description: `Required context was not supplied: ${missingContext.join(", ")}.`, affectedQuestionId: CODE_REVIEW_QUESTION_ID },
      ],
      limitations,
      rationale: `A guard line protects the path to the dangerous operation, but required context (${missingContext.join(", ")}) was not supplied, so the guard could not be examined.`,
      trace: summary,
    };
  }

  if (protection === "ambiguous") {
    limitations.push("Conditional guards may or may not run or stop execution; line analysis cannot decide.");
  }
  const label = protection === "unprotected" ? "unguarded-path" : protection === "ambiguous" ? "ambiguous-path" : "guarded-path";
  return {
    ok: true,
    expectedLabel: label,
    requiredSupportingCitations: [...contractCites, ...pathCitations],
    requiredContradictoryCitations: [],
    missingPrerequisites: [],
    limitations,
    rationale:
      protection === "unprotected"
        ? `"${contract.target.input}" reaches a declared dangerous operation at line(s) ${deciding.map((sink) => sink.line).join(", ")} with no guard line in between.`
        : protection === "ambiguous"
          ? `Only conditional guard line(s) ${trace.guardLines.map((guard) => guard.line).join(", ")} stand between "${contract.target.input}" and the dangerous operation at line(s) ${deciding.map((sink) => sink.line).join(", ")}.`
          : `Guard line(s) ${trace.guardLines.map((guard) => guard.line).join(", ")} run before "${contract.target.input}" reaches the dangerous operation at line(s) ${deciding.map((sink) => sink.line).join(", ")}.`,
    trace: summary,
  };
}
