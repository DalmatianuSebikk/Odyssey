/**
 * Evaluation foundation — offline labelled dataset (M3.2B-3).
 *
 * A dataset is a JSON document plus a read-only root directory holding the
 * artifacts each case reviews. Parsing validates EVERY case before anything is
 * run, separates the scorer-only labels from the public case data, and binds
 * the dataset to a content hash so a report always names exactly what was
 * scored. Artifact paths must stay inside the dataset root; nothing in the
 * dataset is ever executed.
 */

import { MAX_CALCULATIONS_PER_REQUEST } from "../harness/calculation-workflow.ts";
import { lstatSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";

import type {
  EvaluationCaseLabel,
  EvaluationCasePublic,
  EvaluationCalculation,
  EvaluationDatasetIdentity,
  EvaluationDatasetPublic,
  EvaluationLabelSemantics,
  EvaluationLabelSet,
  EvaluationSplit,
  MissionFamily,
} from "../contracts/index.ts";
import {
  EVALUATION_DATASET_SCHEMA,
  hashCanonicalValue,
  isSemver,
  MISSION_FAMILIES,
} from "../contracts/index.ts";
import { isValidExtensionPath } from "../extensions/manifest.ts";

export const MAX_DATASET_FILE_BYTES = 2_097_152;
export const MAX_DATASET_CASES = 2000;
export const MAX_CASE_ARTIFACTS = 16;
export const MAX_DATASET_ARTIFACT_BYTES = 1_048_576;
export const EVALUATION_SPLITS: readonly EvaluationSplit[] = ["development", "held-out"];

const DATASET_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
const CASE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export type EvaluationDatasetErrorCode = "invalid-dataset" | "artifact-unavailable";

export class EvaluationDatasetError extends Error {
  readonly code: EvaluationDatasetErrorCode;

  constructor(code: EvaluationDatasetErrorCode, message: string) {
    super(message);
    this.name = "EvaluationDatasetError";
    this.code = code;
  }
}

export interface ParsedEvaluationDataset {
  /** What a model or runtime may see: task, vocabulary and artifacts. */
  readonly public: EvaluationDatasetPublic;
  /** What only the scorer may see. */
  readonly labels: EvaluationLabelSet;
  readonly identity: EvaluationDatasetIdentity;
  /** Absolute directory that every artifact path is resolved against. */
  readonly root: string;
  /** Validated artifact files per case id (absolute, root-contained, regular). */
  readonly artifactFiles: ReadonlyMap<string, readonly EvaluationArtifactFile[]>;
}

export interface EvaluationArtifactFile {
  readonly sourceId: string;
  readonly path: string;
  readonly artifactKind: string;
  readonly mediaType: string;
  /** Absolute, root-contained path of the artifact. */
  readonly absolutePath: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(message: string): never {
  throw new EvaluationDatasetError("invalid-dataset", message);
}

function requireKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      invalid(`Unknown field "${key}" in ${where}.`);
    }
  }
}

function nonEmptyString(value: unknown, where: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    invalid(`${where} must be a non-empty string.`);
  }
  return value;
}

function optionalText(value: unknown, where: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid(`${where} must be a string or null.`);
  return value;
}

function stringArray(value: unknown, where: string): readonly string[] {
  if (!Array.isArray(value)) invalid(`${where} must be an array of strings.`);
  return value.map((entry, index) => nonEmptyString(entry, `${where}[${index}]`));
}

function parseSplit(value: unknown): EvaluationSplit {
  if (value === "development" || value === "held-out") return value;
  return invalid('Case split must be "development" or "held-out".');
}

function parseLabelSemantics(value: unknown): EvaluationLabelSemantics {
  if (!isRecord(value)) invalid("labelSemantics must be an object.");
  requireKeys(value, ["positive", "negative"], "labelSemantics");
  const positive = stringArray(value["positive"], "labelSemantics.positive");
  const negative = stringArray(value["negative"], "labelSemantics.negative");
  if (positive.length === 0) invalid("labelSemantics.positive must name at least one finding label.");
  if (negative.length === 0) invalid("labelSemantics.negative must name at least one no-finding label.");
  const overlap = positive.find((label) => negative.includes(label));
  if (overlap !== undefined) invalid(`labelSemantics labels must be disjoint; "${overlap}" is both positive and negative.`);
  return { positive, negative };
}

function parseCalculations(value: unknown): readonly EvaluationCalculation[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) invalid("calculations must be an array.");
  if (value.length > MAX_CALCULATIONS_PER_REQUEST) invalid(`A case must not declare more than ${MAX_CALCULATIONS_PER_REQUEST} calculations.`);
  return value.map((entry, index) => {
    const where = `calculations[${index}]`;
    if (!isRecord(entry)) invalid(`${where} must be an object.`);
    requireKeys(entry, ["algorithmId", "version", "input", "parameterSource"], where);
    nonEmptyString(entry["algorithmId"], `${where}.algorithmId`);
    if (entry["version"] !== undefined && entry["version"] !== null && typeof entry["version"] !== "string") {
      invalid(`${where}.version must be a string or null.`);
    }
    if (!("input" in entry)) invalid(`${where}.input is required.`);
    let parameterSource: EvaluationCalculation["parameterSource"];
    if (entry["parameterSource"] !== undefined && entry["parameterSource"] !== null) {
      const source = entry["parameterSource"];
      if (!isRecord(source) || source["kind"] !== "operator-supplied") {
        invalid(`${where}.parameterSource.kind must be "operator-supplied".`);
      }
      requireKeys(source, ["kind", "source"], `${where}.parameterSource`);
      parameterSource = { kind: "operator-supplied", source: nonEmptyString(source["source"], `${where}.parameterSource.source`) };
    }
    return {
      algorithmId: entry["algorithmId"] as string,
      version: typeof entry["version"] === "string" && entry["version"].length > 0 ? entry["version"] : null,
      input: entry["input"],
      ...(parameterSource !== undefined ? { parameterSource } : {}),
    };
  });
}

function parseCase(
  value: unknown,
  index: number,
  root: string,
  seenCaseIds: Set<string>,
  seenSourceIds: Map<string, string>,
): { public: EvaluationCasePublic; label: EvaluationCaseLabel; artifacts: readonly EvaluationArtifactFile[] } {
  const where = `cases[${index}]`;
  if (!isRecord(value)) invalid(`${where} must be an object.`);
  requireKeys(
    value,
    ["caseId", "split", "artifacts", "expectedLabel", "expectedCategories", "calculations", "notes"],
    where,
  );
  const caseId = nonEmptyString(value["caseId"], `${where}.caseId`);
  if (!CASE_ID_PATTERN.test(caseId)) invalid(`${where}.caseId "${caseId}" must use lowercase letters, digits and dashes.`);
  if (seenCaseIds.has(caseId)) invalid(`caseId "${caseId}" is listed twice.`);
  seenCaseIds.add(caseId);
  const split = parseSplit(value["split"]);
  if (!Array.isArray(value["artifacts"]) || value["artifacts"].length === 0) {
    invalid(`${where}.artifacts must be a non-empty array.`);
  }
  if (value["artifacts"].length > MAX_CASE_ARTIFACTS) {
    invalid(`${where}.artifacts must not exceed ${MAX_CASE_ARTIFACTS} entries.`);
  }
  const artifacts = value["artifacts"].map((entry, artifactIndex) => {
    const artifactWhere = `${where}.artifacts[${artifactIndex}]`;
    if (!isRecord(entry)) invalid(`${artifactWhere} must be an object.`);
    requireKeys(entry, ["sourceId", "path", "artifactKind", "mediaType"], artifactWhere);
    const sourceId = nonEmptyString(entry["sourceId"], `${artifactWhere}.sourceId`);
    if (!SOURCE_ID_PATTERN.test(sourceId)) {
      invalid(`${artifactWhere}.sourceId "${sourceId}" uses unsupported characters.`);
    }
    const otherCase = seenSourceIds.get(sourceId);
    // Evidence ids are unique per mission, and every case runs in its own mission, so the same
    // source id may legitimately recur across cases; it must only be unique inside one case.
    if (otherCase === caseId) invalid(`${artifactWhere}.sourceId "${sourceId}" is listed twice in one case.`);
    seenSourceIds.set(sourceId, caseId);
    const relativePath = nonEmptyString(entry["path"], `${artifactWhere}.path`);
    if (!isValidExtensionPath(relativePath)) invalid(`${artifactWhere}.path "${relativePath}" is not a safe relative path.`);
    const absolutePath = resolve(root, relativePath);
    if (absolutePath !== root && !absolutePath.startsWith(root.endsWith(sep) ? root : root + sep)) {
      invalid(`${artifactWhere}.path "${relativePath}" leaves the dataset root.`);
    }
    let stats;
    try {
      stats = lstatSync(absolutePath);
    } catch {
      throw new EvaluationDatasetError("artifact-unavailable", `${artifactWhere}: artifact "${relativePath}" does not exist under the dataset root.`);
    }
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new EvaluationDatasetError("artifact-unavailable", `${artifactWhere}: artifact "${relativePath}" must be a regular file, not a link.`);
    }
    if (stats.size > MAX_DATASET_ARTIFACT_BYTES) {
      throw new EvaluationDatasetError(
        "artifact-unavailable",
        `${artifactWhere}: artifact "${relativePath}" exceeds ${MAX_DATASET_ARTIFACT_BYTES} bytes.`,
      );
    }
    return {
      sourceId,
      path: relativePath,
      artifactKind: nonEmptyString(entry["artifactKind"], `${artifactWhere}.artifactKind`),
      mediaType: nonEmptyString(entry["mediaType"], `${artifactWhere}.mediaType`),
      absolutePath,
    };
  });
  const notes = optionalText(value["notes"], `${where}.notes`);
  return {
    public: {
      caseId,
      artifacts: artifacts.map(({ sourceId, path, artifactKind, mediaType }) => ({
        sourceId,
        path,
        artifactKind,
        mediaType,
      })),
    },
    label: {
      caseId,
      split,
      expectedLabel: nonEmptyString(value["expectedLabel"], `${where}.expectedLabel`),
      expectedCategories:
        value["expectedCategories"] === undefined || value["expectedCategories"] === null
          ? []
          : stringArray(value["expectedCategories"], `${where}.expectedCategories`),
      calculations: parseCalculations(value["calculations"]),
      notes,
    },
    artifacts,
  };
}

/**
 * Validates a dataset value and splits it into public data and scorer-only
 * labels. `root` must be an absolute directory; artifact paths are resolved
 * against it and must stay inside it.
 */
export function parseEvaluationDataset(value: unknown, options: { readonly root: string }): ParsedEvaluationDataset {
  const root = resolve(options.root);
  if (!isAbsolute(root) || root === dirname(root)) invalid("The dataset root must be an absolute directory below the filesystem root.");
  if (!isRecord(value)) invalid("The dataset must be a JSON object.");
  requireKeys(
    value,
    [
      "schema",
      "datasetId",
      "version",
      "title",
      "synthetic",
      "provenance",
      "licensing",
      "domainId",
      "domainRevision",
      "dcsVersion",
      "questionId",
      "missionFamily",
      "objective",
      "taskInstruction",
      "labelSemantics",
      "cases",
    ],
    "dataset",
  );
  if (value["schema"] !== EVALUATION_DATASET_SCHEMA) {
    invalid(`Dataset schema must be "${EVALUATION_DATASET_SCHEMA}".`);
  }
  const datasetId = nonEmptyString(value["datasetId"], "datasetId");
  if (!DATASET_ID_PATTERN.test(datasetId)) invalid(`datasetId "${datasetId}" must use lowercase letters, digits and dashes.`);
  const version = nonEmptyString(value["version"], "version");
  if (!isSemver(version)) invalid(`version "${version}" must be a semantic version.`);
  const title = nonEmptyString(value["title"], "title");
  if (typeof value["synthetic"] !== "boolean") invalid("synthetic must be a boolean.");
  const missionFamily = value["missionFamily"];
  if (typeof missionFamily !== "string" || !(MISSION_FAMILIES as readonly string[]).includes(missionFamily)) {
    invalid("missionFamily must be one of the declared mission families.");
  }
  const semantics = parseLabelSemantics(value["labelSemantics"]);
  if (!Array.isArray(value["cases"]) || value["cases"].length === 0) invalid("cases must be a non-empty array.");
  if (value["cases"].length > MAX_DATASET_CASES) invalid(`A dataset must not exceed ${MAX_DATASET_CASES} cases.`);
  const seenCaseIds = new Set<string>();
  const seenSourceIds = new Map<string, string>();
  const parsed = value["cases"].map((entry, index) => parseCase(entry, index, root, seenCaseIds, seenSourceIds));
  for (const label of semantics.positive) {
    if (semantics.negative.includes(label)) invalid(`Label "${label}" is both positive and negative.`);
  }
  const publicDataset: EvaluationDatasetPublic = {
    schema: EVALUATION_DATASET_SCHEMA,
    datasetId,
    version,
    title,
    synthetic: value["synthetic"],
    domainId: nonEmptyString(value["domainId"], "domainId"),
    domainRevision: nonEmptyString(value["domainRevision"], "domainRevision"),
    dcsVersion: nonEmptyString(value["dcsVersion"], "dcsVersion"),
    questionId: nonEmptyString(value["questionId"], "questionId"),
    missionFamily: missionFamily as MissionFamily,
    objective: nonEmptyString(value["objective"], "objective"),
    taskInstruction: optionalText(value["taskInstruction"], "taskInstruction"),
    cases: parsed.map((entry) => entry.public),
  };
  const labels = new Map<string, EvaluationCaseLabel>(parsed.map((entry) => [entry.label.caseId, entry.label]));
  // Expected labels outside both classes (e.g. "inconclusive") are scored by label accuracy only.
  const splitCounts: Record<EvaluationSplit, number> = { development: 0, "held-out": 0 };
  for (const label of labels.values()) splitCounts[label.split] += 1;
  return {
    public: publicDataset,
    labels: { semantics, labels },
    identity: {
      datasetId,
      version,
      title,
      contentHash: hashCanonicalValue(value),
      caseCount: parsed.length,
      splitCounts,
      synthetic: value["synthetic"],
      provenance: nonEmptyString(value["provenance"], "provenance"),
      licensing: nonEmptyString(value["licensing"], "licensing"),
    },
    root,
    artifactFiles: new Map(parsed.map((entry) => [entry.public.caseId, entry.artifacts])),
  };
}

/** Absolute artifact files of a parsed case (read-only, root-contained, regular files). */
export function evaluationArtifactFiles(dataset: ParsedEvaluationDataset, caseId: string): readonly EvaluationArtifactFile[] {
  const files = dataset.artifactFiles.get(caseId);
  if (files === undefined) throw new EvaluationDatasetError("invalid-dataset", `Case "${caseId}" is not part of the dataset.`);
  return files;
}

/** Reads and parses a dataset file; the root defaults to the dataset file's directory. */
export function readEvaluationDatasetFile(path: string, options?: { readonly root?: string }): ParsedEvaluationDataset {
  const absolutePath = resolve(path);
  let text: string;
  try {
    const stats = lstatSync(absolutePath);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new EvaluationDatasetError("invalid-dataset", "The dataset must be a regular file.");
    }
    if (stats.size > MAX_DATASET_FILE_BYTES) {
      throw new EvaluationDatasetError("invalid-dataset", `The dataset file exceeds ${MAX_DATASET_FILE_BYTES} bytes.`);
    }
    text = readFileSync(absolutePath, "utf8");
  } catch (error) {
    if (error instanceof EvaluationDatasetError) throw error;
    throw new EvaluationDatasetError("invalid-dataset", `The dataset file could not be read: ${absolutePath}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new EvaluationDatasetError(
      "invalid-dataset",
      `The dataset file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseEvaluationDataset(value, { root: options?.root ?? dirname(absolutePath) });
}

/** Selects the public cases of one split (or every case) without touching labels. */
export function selectEvaluationCases(
  dataset: ParsedEvaluationDataset,
  split: EvaluationSplit | "all",
): readonly EvaluationCasePublic[] {
  return dataset.public.cases.filter((entry) => {
    if (split === "all") return true;
    return dataset.labels.labels.get(entry.caseId)?.split === split;
  });
}

/** Reads an artifact's bytes as UTF-8 text; the file was validated at parse time and is never executed. */
export function readEvaluationArtifactText(artifact: EvaluationArtifactFile): string {
  return readFileSync(artifact.absolutePath, "utf8");
}

