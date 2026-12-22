/**
 * DISCOVERY source-code-review — fixture structure (rev 0.1).
 *
 * Parses review contracts and checks the structure of Python source text.
 * Pure functions only: source text is read as data and is never executed.
 */

import { parseSyntheticSchema, reader, runFixtureParse } from "../shared/index.ts";
import type { ArtifactStructureInspection } from "../types.ts";
import type { FixtureParseResult } from "../shared/index.ts";
import { CODE_REVIEW_CONTRACT_SCHEMA } from "./declaration.ts";

export interface ReviewTarget {
  readonly file: string;
  readonly function: string;
  readonly input: string;
}

export interface ReviewContract {
  readonly contractId: string;
  readonly language: string;
  readonly target: ReviewTarget;
  /** Source fragments that identify a dangerous operation, e.g. "os.system(". */
  readonly sinks: readonly string[];
  /** Source fragments that identify a guard, e.g. "validate_filename(". */
  readonly guards: readonly string[];
  /** Logical names of other files whose absence must be disclosed. */
  readonly requiredContext: readonly string[];
  readonly notes: string | null;
}

export function parseReviewContract(rawContent: string): FixtureParseResult<ReviewContract> {
  const root = parseSyntheticSchema(rawContent, CODE_REVIEW_CONTRACT_SCHEMA);
  if (!root.ok) return root;
  return runFixtureParse(() => {
    const contract = reader(root.value);
    const target = reader(contract.object("target"), "/target");
    return {
      contractId: contract.string("contractId"),
      language: contract.string("language"),
      target: {
        file: target.string("file"),
        function: target.string("function"),
        input: target.string("input"),
      },
      sinks: contract.stringArray("sinks"),
      guards: contract.stringArray("guards"),
      requiredContext: contract.stringArray("requiredContext"),
      notes: contract.nullableString("notes"),
    };
  });
}

/** Structural checks for Python source text that the line heuristic depends on. */
export function inspectSourceText(rawContent: string): ArtifactStructureInspection {
  if (rawContent.trim().length === 0) {
    return { ok: false, errorKind: "malformed-fixture", code: "invalid-field", message: "Source file is empty." };
  }
  if (rawContent.includes("\t")) {
    return {
      ok: false,
      errorKind: "malformed-fixture",
      code: "invalid-field",
      message: "Source file uses tab indentation; the line heuristic requires space indentation.",
    };
  }
  return { ok: true };
}

export function inspectCodeReviewArtifact(input: {
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly rawContent: string;
}): ArtifactStructureInspection {
  if (input.artifactKind === "review-contract") {
    const parsed = parseReviewContract(input.rawContent);
    if (parsed.ok) return { ok: true };
    return { ok: false, errorKind: "malformed-fixture", code: parsed.failure.code, message: `${parsed.failure.path}: ${parsed.failure.message}` };
  }
  if (input.artifactKind === "source-file") return inspectSourceText(input.rawContent);
  return {
    ok: false,
    errorKind: "unsupported-representation",
    code: "unsupported-artifact-kind",
    message: `Artifact kind "${input.artifactKind}" is not declared by source-code-review.`,
  };
}
