/**
 * M3.2B-3 evaluation dataset contract: strict validation, read-only root containment, and the separation of
 * public case data from scorer-only labels.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createTempRoot, removeTempRoot } from "../helpers/extensions.ts";
import {
  EvaluationDatasetError,
  parseEvaluationDataset,
  readEvaluationDatasetFile,
  selectEvaluationCases,
} from "../../src/evaluation/index.ts";
import type { EvaluationDatasetPublic } from "../../src/contracts/index.ts";

const REPO_ROOT = process.cwd();
const SHIPPED = join(REPO_ROOT, "evaluation/datasets/odyssey-synthetic-code-review-v1.json");

interface SyntheticCase {
  caseId: string;
  split: string;
  artifacts: { sourceId: string; path: string; artifactKind: string; mediaType: string }[];
  expectedLabel: string;
  expectedCategories: string[];
  calculations: { algorithmId: string; version: string | null; input: unknown }[];
  notes: string | null;
}

interface DatasetValue {
  [key: string]: unknown;
  cases: SyntheticCase[];
}

function datasetValue(root: string): DatasetValue {
  mkdirSync(join(root, "case"), { recursive: true });
  writeFileSync(join(root, "case", "a.py"), "print('synthetic')\n");
  return {
    schema: "odyssey-evaluation-dataset-v1",
    datasetId: "synthetic-dataset",
    version: "1.0.0",
    title: "Synthetic evaluation dataset",
    synthetic: true,
    provenance: "Authored for this test.",
    licensing: "Test only.",
    domainId: "source-code-review",
    domainRevision: "0.1",
    dcsVersion: "0.1",
    questionId: "trust-boundary-path",
    missionFamily: "blue-teaming",
    objective: "Decide whether a trust boundary is crossed.",
    taskInstruction: "Answer with one allowed label.",
    labelSemantics: { positive: ["unguarded-path"], negative: ["guarded-path", "no-path-observed"] },
    cases: [
      {
        caseId: "case-one",
        split: "development",
        artifacts: [{ sourceId: "a.py", path: "case/a.py", artifactKind: "source-file", mediaType: "text/x-python" }],
        expectedLabel: "unguarded-path",
        expectedCategories: ["injection"],
        calculations: [],
        notes: null,
      },
    ],
  };
}

function errorOf(run: () => unknown): EvaluationDatasetError {
  try {
    run();
  } catch (error) {
    if (error instanceof EvaluationDatasetError) return error;
    throw error;
  }
  throw new Error("expected an EvaluationDatasetError");
}

describe("evaluation dataset parsing", () => {
  test("the shipped synthetic dataset parses as development-only with Odyssey-authored labels", () => {
    const dataset = readEvaluationDatasetFile(SHIPPED, { root: REPO_ROOT });
    expect(dataset.identity.datasetId).toBe("odyssey-synthetic-code-review");
    expect(dataset.identity.version).toBe("1.0.0");
    expect(dataset.identity.title).toBe("Synthetic secure-code-review trust-boundary cases (development split)");
    expect(dataset.identity.synthetic).toBe(true);
    expect(dataset.identity.caseCount).toBe(13);
    expect(dataset.identity.splitCounts).toEqual({ development: 13, "held-out": 0 });
    expect(dataset.identity.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(dataset.public.cases).toHaveLength(13);
    expect(dataset.labels.labels.size).toBe(13);
    expect(selectEvaluationCases(dataset, "held-out")).toEqual([]);
    expect(selectEvaluationCases(dataset, "development")).toHaveLength(13);
    expect(selectEvaluationCases(dataset, "all")).toHaveLength(13);
    // Every artifact resolves to an existing fixture file under the repository root.
    const first = dataset.artifactFiles.get("case-01-unguarded") ?? [];
    expect(first.map((file) => file.sourceId).sort()).toEqual(["review-contract.json", "source-file-app.py"]);
    expect(first.every((file) => file.absolutePath.startsWith(REPO_ROOT))).toBe(true);
  });

  test("public case data never carries labels, splits, calculations or notes", () => {
    const root = createTempRoot("eval-dataset");
    const value = datasetValue(root);
    value.cases[0]!.calculations = [{ algorithmId: "odyssey.stats.mean", version: null, input: [1, 2, 3] }];
    value.cases[0]!.notes = "scorer-only remark";
    const dataset = parseEvaluationDataset(value, { root });
    const publicText = JSON.stringify(dataset.public satisfies EvaluationDatasetPublic);
    for (const scorerOnly of ["expectedLabel", "unguarded-path", "split", "calculations", "notes", "scorer-only", "odyssey.stats.mean"]) {
      expect(publicText).not.toContain(scorerOnly);
    }
    expect(selectEvaluationCases(dataset, "all")[0]).toEqual({
      caseId: "case-one",
      artifacts: [{ sourceId: "a.py", path: "case/a.py", artifactKind: "source-file", mediaType: "text/x-python" }],
    });
    const label = dataset.labels.labels.get("case-one");
    expect(label).toMatchObject({
      split: "development",
      expectedLabel: "unguarded-path",
      expectedCategories: ["injection"],
      notes: "scorer-only remark",
    });
    expect(label?.calculations).toEqual([{ algorithmId: "odyssey.stats.mean", version: null, input: [1, 2, 3] }]);
    removeTempRoot(root);
  });

  test("unknown fields, bad identities and overlapping label classes are refused", () => {
    const root = createTempRoot("eval-dataset");
    const base = (): unknown => datasetValue(root);
    const cases: readonly [string, (value: any) => void, string][] = [
      ["unknown top-level field", (value) => (value.extra = true), 'Unknown field "extra" in dataset.'],
      ["wrong schema", (value) => (value.schema = "other"), "Dataset schema must be"],
      ["bad dataset id", (value) => (value.datasetId = "Bad Id"), "must use lowercase letters, digits and dashes"],
      ["bad version", (value) => (value.version = "1"), "must be a semantic version"],
      ["bad mission family", (value) => (value.missionFamily = "other"), "missionFamily must be one of"],
      ["overlapping classes", (value) => (value.labelSemantics.negative = ["unguarded-path"]), "must be disjoint"],
      ["empty cases", (value) => (value.cases = []), "cases must be a non-empty array"],
      ["unknown case field", (value) => (value.cases[0].label = "x"), 'Unknown field "label" in cases[0].'],
      ["bad split", (value) => (value.cases[0].split = "test"), 'Case split must be "development" or "held-out"'],
      ["duplicate case id", (value) => value.cases.push({ ...value.cases[0] }), "is listed twice"],
      ["unknown artifact field", (value) => (value.cases[0].artifacts[0].url = "x"), 'Unknown field "url" in cases[0].artifacts[0].'],
      ["escaping path", (value) => (value.cases[0].artifacts[0].path = "../outside.py"), "is not a safe relative path"],
      ["empty artifacts", (value) => (value.cases[0].artifacts = []), "artifacts must be a non-empty array"],
      ["missing input", (value) => (value.cases[0].calculations = [{ algorithmId: "odyssey.stats.mean" }]), "input is required"],
      [
        "invented parameter origin",
        (value) => (value.cases[0].calculations = [{ algorithmId: "odyssey.stats.mean", input: [1], parameterSource: { kind: "estimated" } }]),
        'parameterSource.kind must be "operator-supplied"',
      ],
    ];
    for (const [name, mutate, message] of cases) {
      const value = base();
      mutate(value);
      const error = errorOf(() => parseEvaluationDataset(value, { root }));
      expect(error.code).toBe("invalid-dataset");
      expect([name, error.message]).toEqual([name, expect.stringContaining(message)]);
    }
    removeTempRoot(root);
  });

  test("artifacts must exist under the dataset root as regular, bounded files", () => {
    const root = createTempRoot("eval-dataset");
    const value = datasetValue(root);
    const withPath = (path: string) => parseEvaluationDataset(
      { ...value, cases: [{ ...value.cases[0], artifacts: [{ ...value.cases[0]!.artifacts[0], path }] }] },
      { root },
    );

    const missing = errorOf(() => withPath("case/missing.py"));
    expect(missing.code).toBe("artifact-unavailable");
    expect(missing.message).toContain("does not exist under the dataset root");

    mkdirSync(join(root, "case", "directory.py"));
    expect(errorOf(() => withPath("case/directory.py")).message).toContain("must be a regular file");

    writeFileSync(join(root, "target.py"), "x = 1\n");
    symlinkSync(join(root, "target.py"), join(root, "case", "link.py"));
    expect(errorOf(() => withPath("case/link.py")).message).toContain("must be a regular file, not a link");

    writeFileSync(join(root, "case", "large.py"), "x".repeat(1_048_576 + 1));
    const large = errorOf(() => withPath("case/large.py"));
    expect(large.code).toBe("artifact-unavailable");
    expect(large.message).toContain("exceeds");
    removeTempRoot(root);
  });

  test("the dataset file must be a regular JSON file and defaults its root to its own directory", () => {
    const root = createTempRoot("eval-dataset");
    const value = datasetValue(root);
    const file = join(root, "dataset.json");
    writeFileSync(file, JSON.stringify(value));
    const dataset = readEvaluationDatasetFile(file);
    expect(dataset.root).toBe(resolve(root));
    expect(dataset.identity.datasetId).toBe("synthetic-dataset");
    writeFileSync(join(root, "broken.json"), "{not json");
    expect(errorOf(() => readEvaluationDatasetFile(join(root, "broken.json"))).message).toContain("not valid JSON");
    symlinkSync(file, join(root, "link.json"));
    expect(errorOf(() => readEvaluationDatasetFile(join(root, "link.json"))).message).toContain("regular file");
    removeTempRoot(root);
  });
});
