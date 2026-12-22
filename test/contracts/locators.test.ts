import { describe, expect, test } from "bun:test";
import {
  extractLineRangeText,
  isValidEvidenceLocatorSyntax,
  parseLineRange,
  resolveQuestionRequiredRoles,
  splitTextLines,
  validateEvidenceLocator,
  type DcsDeclaration,
} from "../../src/contracts/index.ts";

describe("evidence locator grammars", () => {
  test("line-range syntax is strict and 1-based", () => {
    expect(parseLineRange("L7")).toEqual({ startLine: 7, endLine: 7 });
    expect(parseLineRange("L3-L9")).toEqual({ startLine: 3, endLine: 9 });
    for (const bad of ["L0", "L01", "L1-", "L3-L2x", " l1", "3-9", "", "L1-L2-L3", "L99999999999999999999x"]) {
      expect(parseLineRange(bad)).toBeNull();
    }
  });

  test("syntax guard follows the declared grammar", () => {
    expect(isValidEvidenceLocatorSyntax("line-range", "L4-L6")).toBe(true);
    expect(isValidEvidenceLocatorSyntax("line-range", "/a/b")).toBe(false);
    expect(isValidEvidenceLocatorSyntax("line-range", "")).toBe(false);
    expect(isValidEvidenceLocatorSyntax("json-pointer", "")).toBe(true);
    expect(isValidEvidenceLocatorSyntax("json-pointer", "/a/0/b")).toBe(true);
    expect(isValidEvidenceLocatorSyntax("json-pointer", "L4")).toBe(false);
    expect(isValidEvidenceLocatorSyntax("json-pointer", "a/b")).toBe(false);
  });

  test("line splitting accepts LF, CRLF and CR without a phantom trailing line", () => {
    expect(splitTextLines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitTextLines("a\r\nb\r\n")).toEqual(["a", "b"]);
    expect(splitTextLines("a\rb")).toEqual(["a", "b"]);
    expect(splitTextLines("a\n\nb")).toEqual(["a", "", "b"]);
    expect(splitTextLines("")).toEqual([""]);
  });

  test("line-range text extraction", () => {
    const text = "one\r\ntwo\r\nthree\r\n";
    expect(extractLineRangeText(text, "L2-L3")).toBe("two\nthree");
    expect(extractLineRangeText(text, "L1")).toBe("one");
    expect(extractLineRangeText(text, "L9")).toBeNull();
    expect(extractLineRangeText(text, "/a")).toBeNull();
  });

  test("line-range validation stays inside the artifact", () => {
    const raw = "alpha\nbeta\ngamma\n";
    const check = (locator: string) =>
      validateEvidenceLocator({ syntax: "line-range", locator, rawContent: raw, mediaType: "text/x-python" });

    expect(check("L1-L3")).toEqual({ valid: true });
    expect(check("L3")).toEqual({ valid: true });
    expect(check("L4")?.valid).toBe(false);
    expect(check("L0")?.valid).toBe(false);
    expect(check("L3-L2")?.valid).toBe(false);
    expect(check("/alpha")?.valid).toBe(false);
  });

  test("json-pointer resolution applies to JSON artifacts only", () => {
    const json = '{"a":{"b":[1,2]}}';
    const check = (locator: string, mediaType: string, rawContent = json) =>
      validateEvidenceLocator({ syntax: "json-pointer", locator, rawContent, mediaType });

    expect(check("/a/b/1", "application/json")).toEqual({ valid: true });
    expect(check("", "application/json")).toEqual({ valid: true });
    expect(check("/a/z", "application/json")?.valid).toBe(false);
    // Structurally valid pointers into non-JSON media are not parsed by infrastructure.
    expect(check("/a/b", "text/x-python", "x = 1")).toEqual({ valid: true });
    // Broken JSON cannot back any citation.
    expect(check("/a", "application/json", "{broken")?.valid).toBe(false);
    // A pre-parsed document is used when supplied.
    expect(
      validateEvidenceLocator({
        syntax: "json-pointer",
        locator: "/k",
        rawContent: "not json",
        mediaType: "application/json",
        parsedJson: { k: 1 },
      }),
    ).toEqual({ valid: true });
  });

  test("question prerequisites override domain-level required roles", () => {
    const declaration: DcsDeclaration = {
      domainId: "d",
      domainRevision: "0.1",
      dcsVersion: "0.1",
      status: "m2-synthetic",
      implementedQuestionIds: ["q-specific", "q-inherited"],
      supportedArtifactKinds: ["page", "note"],
      supportedMediaTypes: ["application/json"],
      questions: [
        { questionId: "q-specific", description: "specific", nonGoals: [], outputLabels: null, requiredEvidenceRoles: ["page"] },
        { questionId: "q-inherited", description: "inherited", nonGoals: [], outputLabels: null },
      ],
      requiredEvidenceRoles: ["page", "note"],
      optionalEvidenceRoles: [],
      allowedOperations: ["fixture.read"],
      forbiddenOperations: ["network.fetch"],
      contextPriorityOrder: ["page", "note"],
      locatorSyntax: "json-pointer",
      versionSemanticsId: "not-applicable",
    };

    expect(resolveQuestionRequiredRoles(declaration, "q-specific")).toEqual(["page"]);
    expect(resolveQuestionRequiredRoles(declaration, "q-inherited")).toEqual(["page", "note"]);
  });
});
