// Shared evidence locator grammars (EVIDENCE.md).
// Infrastructure-side, domain-independent: a locator is checked against the
// syntax a domain declares, never against domain meaning.

import { isValidJsonPointer, resolveJsonPointer } from "./canonical.ts";
import type { EvidenceLocator, LineRangeLocator, LocatorSyntax } from "./types.ts";

const LINE_RANGE_PATTERN = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/;

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export interface LineRange {
  readonly startLine: number;
  readonly endLine: number;
}

export type LocatorValidationResult =
  | { readonly valid: true }
  | { readonly valid: false; readonly code: "invalid-citation-locator"; readonly reason: string };

export interface LocatorValidationInput {
  readonly syntax: LocatorSyntax;
  readonly locator: string;
  readonly rawContent: string;
  readonly mediaType: string;
  /** Already-parsed document for JSON artifacts, when the caller has one. */
  readonly parsedJson?: unknown;
}

export function parseLineRange(locator: string): LineRange | null {
  const match = LINE_RANGE_PATTERN.exec(locator);
  if (!match) return null;
  const startLine = Number(match[1]);
  const endLine = match[2] === undefined ? startLine : Number(match[2]);
  return { startLine, endLine };
}

export function isValidLineRangeSyntax(value: string): value is LineRangeLocator {
  return LINE_RANGE_PATTERN.test(value);
}

/** True when `locator` is well-formed for `syntax`, without looking at any artifact. */
export function isValidEvidenceLocatorSyntax(syntax: LocatorSyntax, locator: string): locator is EvidenceLocator {
  if (syntax === "json-pointer") return isValidJsonPointer(locator);
  return isValidLineRangeSyntax(locator);
}

/** 1-based lines; a trailing line break does not create an extra empty line. */
export function splitTextLines(text: string): readonly string[] {
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Text covered by a line range, or null when the locator is not line-range syntax. */
export function extractLineRangeText(rawContent: string, locator: string): string | null {
  const range = parseLineRange(locator);
  if (!range) return null;
  const lines = splitTextLines(rawContent);
  if (range.startLine < 1 || range.endLine > lines.length || range.startLine > range.endLine) return null;
  return lines.slice(range.startLine - 1, range.endLine).join("\n");
}

/**
 * Validates one citation locator.
 *
 * - `json-pointer`: RFC 6901 syntax is always required; the pointer must resolve
 *   only for JSON artifacts (other media types are not parsed by infrastructure).
 * - `line-range`: the range must lie inside the artifact's 1-based line count.
 */
export function validateEvidenceLocator(input: LocatorValidationInput): LocatorValidationResult {
  const { syntax, locator, rawContent, mediaType, parsedJson } = input;
  if (syntax === "json-pointer") {
    if (!isValidJsonPointer(locator)) {
      return { valid: false, code: "invalid-citation-locator", reason: "not an RFC 6901 JSON Pointer" };
    }
    if (mediaType !== "application/json") return { valid: true };
    const document = parsedJson !== undefined ? parsedJson : tryParseJson(rawContent);
    if (document === undefined) {
      return { valid: false, code: "invalid-citation-locator", reason: "artifact is not valid JSON" };
    }
    const resolved = resolveJsonPointer(document, locator);
    if (!resolved.found) return { valid: false, code: "invalid-citation-locator", reason: resolved.reason };
    return { valid: true };
  }
  const range = parseLineRange(locator);
  if (!range) {
    return { valid: false, code: "invalid-citation-locator", reason: "not a line range (expected L<start> or L<start>-L<end>)" };
  }
  if (range.startLine > range.endLine) {
    return { valid: false, code: "invalid-citation-locator", reason: "line range start is after its end" };
  }
  const lineCount = splitTextLines(rawContent).length;
  if (range.startLine < 1 || range.endLine > lineCount) {
    return { valid: false, code: "invalid-citation-locator", reason: `line range is outside the artifact (1-${lineCount})` };
  }
  return { valid: true };
}
