/**
 * Extension manifest parsing and structural validation (M3.2B-2).
 *
 * A manifest is a declaration. Parsing it executes nothing, installs nothing and
 * authorizes nothing. Structural validity is a precondition for installation; it is
 * not a compatibility decision and never an activation decision.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

import type {
  ExtensionCompatibilityIssue,
  ExtensionAssessmentMethod,
  ExtensionDependency,
  ExtensionFileInventoryEntry,
  ExtensionManifest,
  ExtensionReference,
  MissionFamily,
  Sha256Digest,
} from "../contracts/index.ts";
import {
  EXTENSION_TYPES,
  isExtensionId,
  isSemver,
  extensionIdType,
  MISSION_FAMILIES,
} from "../contracts/index.ts";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";

export const EXTENSION_MANIFEST_FILENAME = "manifest.json";

const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/;
const SPDX_PATTERN = /^(?:[A-Za-z0-9][A-Za-z0-9.+-]*)(?: (?:AND|OR|WITH) [A-Za-z0-9][A-Za-z0-9.+-]*)*$/;

export interface ManifestParseSuccess {
  readonly ok: true;
  readonly manifest: ExtensionManifest;
}

export interface ManifestParseFailure {
  readonly ok: false;
  readonly issues: readonly ExtensionCompatibilityIssue[];
}

export type ManifestParseResult = ManifestParseSuccess | ManifestParseFailure;

function issue(code: ExtensionCompatibilityIssue["code"], message: string): ExtensionCompatibilityIssue {
  return { code, message };
}

function invalid(message: string): ExtensionCompatibilityIssue {
  return issue("invalid-manifest", message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function parseAssessmentMethod(value: unknown): ExtensionAssessmentMethod | null {
  if (!isRecord(value) || Object.keys(value).length !== 12 ||
      typeof value.methodId !== "string" || typeof value.methodVersion !== "string" ||
      typeof value.referenceId !== "string" || value.capabilityId !== "mcp.invoke" || value.capabilityVersion !== "1" ||
      typeof value.serverId !== "string" || typeof value.toolId !== "string" || typeof value.toolVersion !== "string" ||
      typeof value.protocolVersion !== "string" || typeof value.resultSchemaVersion !== "string" ||
      value.effect !== "local-cookie-metadata-summary" || !isRecord(value.prerequisites)) return null;
  const id = /^[a-z0-9][a-z0-9.-]{0,95}$/;
  if (![value.methodId, value.serverId, value.toolId, value.resultSchemaVersion].every(key => id.test(key)) ||
      !isSemver(value.methodVersion) || !isSemver(value.toolVersion) || !/^\d{4}-\d{2}-\d{2}$/.test(value.protocolVersion)) return null;
  const prerequisites = value.prerequisites;
  if (Object.keys(prerequisites).length !== 6 || prerequisites.artifactKind !== "response" || prerequisites.dataClass !== "synthetic-evidence" ||
      prerequisites.schemaVersion !== "web-acquisition-v1" || prerequisites.outcome !== "observed" || prerequisites.sameRun !== true ||
      typeof prerequisites.count !== "number" || !Number.isInteger(prerequisites.count) || prerequisites.count < 1 || prerequisites.count > 3) return null;
  return {
    methodId: value.methodId, methodVersion: value.methodVersion, referenceId: value.referenceId,
    capabilityId: value.capabilityId, capabilityVersion: value.capabilityVersion,
    serverId: value.serverId, toolId: value.toolId, toolVersion: value.toolVersion, protocolVersion: value.protocolVersion,
    prerequisites: { artifactKind: prerequisites.artifactKind, dataClass: prerequisites.dataClass,
      schemaVersion: prerequisites.schemaVersion, outcome: prerequisites.outcome, count: prerequisites.count, sameRun: true },
    resultSchemaVersion: value.resultSchemaVersion, effect: value.effect,
  };
}

/**
 * A manifest path is a relative, forward-slash separated path inside the extension
 * directory. Absolute paths, parent references, backslashes and drive letters are
 * rejected so that an inventory can never name a file outside the extension root.
 */
export function isValidExtensionPath(value: string): boolean {
  if (value.length === 0 || value.includes("\0") || value.includes("\\")) return false;
  if (isAbsolute(value) || /^[a-zA-Z]:/.test(value)) return false;
  const segments = value.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function parseManifest(raw: unknown): ManifestParseResult {
  const issues: ExtensionCompatibilityIssue[] = [];
  if (!isRecord(raw)) {
    return { ok: false, issues: [invalid("manifest must be a JSON object")] };
  }

  const extensionId = raw.extensionId;
  if (typeof extensionId !== "string" || !isExtensionId(extensionId)) {
    issues.push(invalid("extensionId must look like <type>.<name> with a supported type"));
  }

  const type = raw.type;
  if (typeof type !== "string" || !EXTENSION_TYPES.includes(type as ExtensionManifest["type"])) {
    issues.push(invalid("type must be one of " + EXTENSION_TYPES.join(", ")));
  } else if (typeof extensionId === "string" && isExtensionId(extensionId) && extensionIdType(extensionId) !== type) {
    issues.push(invalid("extensionId prefix does not match the declared type"));
  }

  if (typeof raw.version !== "string" || !isSemver(raw.version)) {
    issues.push(invalid("version must be a semantic version"));
  }
  if (typeof raw.requiredInterfaceVersion !== "string" || !isSemver(raw.requiredInterfaceVersion)) {
    issues.push(invalid("requiredInterfaceVersion must be a semantic version"));
  }

  const runtime = raw.runtime;
  let platforms: string[] = [];
  let minBunVersion: string | null = null;
  if (!isRecord(runtime)) {
    issues.push(invalid("runtime must be an object"));
  } else {
    if (!isStringArray(runtime.platforms)) {
      issues.push(invalid("runtime.platforms must be an array of strings"));
    } else {
      platforms = [...runtime.platforms];
    }
    if (runtime.minBunVersion !== null && (typeof runtime.minBunVersion !== "string" || !isSemver(runtime.minBunVersion))) {
      issues.push(invalid("runtime.minBunVersion must be null or a semantic version"));
    } else if (typeof runtime.minBunVersion === "string") {
      minBunVersion = runtime.minBunVersion;
    }
  }

  const dependencies: ExtensionDependency[] = [];
  if (!Array.isArray(raw.dependencies)) {
    issues.push(invalid("dependencies must be an array"));
  } else {
    const seen = new Set<string>();
    for (const entry of raw.dependencies) {
      if (!isRecord(entry) || typeof entry.extensionId !== "string" || !isExtensionId(entry.extensionId)) {
        issues.push(invalid("each dependency needs a valid extensionId"));
        continue;
      }
      if (typeof entry.version !== "string" || !isSemver(entry.version)) {
        issues.push(invalid(`dependency ${entry.extensionId} needs an exact semantic version`));
        continue;
      }
      if (entry.extensionId === extensionId) {
        issues.push(invalid("an extension cannot depend on itself"));
        continue;
      }
      if (seen.has(entry.extensionId)) {
        issues.push(invalid(`dependency ${entry.extensionId} is declared twice`));
        continue;
      }
      seen.add(entry.extensionId);
      dependencies.push({ extensionId: entry.extensionId, version: entry.version });
    }
  }

  if (!isStringArray(raw.capabilities)) {
    issues.push(invalid("capabilities must be an array of strings"));
  }

  const source = raw.source;
  let parsedSource: ExtensionManifest["source"] | null = null;
  if (
    !isRecord(source) ||
    !["native", "external-repository", "operator"].includes(source.kind as string) ||
    !isRecord(source.licence) ||
    typeof source.licence.spdx !== "string" ||
    !SPDX_PATTERN.test(source.licence.spdx) ||
    !(source.licence.noticeFile === null || typeof source.licence.noticeFile === "string") ||
    typeof source.licence.attribution !== "string"
  ) {
    issues.push(invalid("source must declare kind and licence {spdx, noticeFile, attribution}"));
  } else {
    const repository = source.repository === null ? null : source.repository;
    const url = source.url === null ? null : source.url;
    const revision = source.revision === null ? null : source.revision;
    if (
      (repository !== null && typeof repository !== "string") ||
      (url !== null && typeof url !== "string") ||
      (revision !== null && typeof revision !== "string")
    ) {
      issues.push(invalid("source.repository, url and revision must be strings or null"));
    } else if (source.kind !== "native" && repository === null) {
      issues.push(invalid("non-native sources must name a repository"));
    } else {
      parsedSource = {
        kind: source.kind as ExtensionManifest["source"]["kind"],
        repository: repository as string | null,
        url: url as string | null,
        revision: revision as string | null,
        licence: {
          spdx: source.licence.spdx as string,
          noticeFile: (source.licence.noticeFile as string | null) ?? null,
          attribution: source.licence.attribution as string,
        },
      };
      if (parsedSource.licence.noticeFile !== null && !isValidExtensionPath(parsedSource.licence.noticeFile)) {
        issues.push(invalid("source.licence.noticeFile must be a relative path inside the extension"));
        parsedSource = null;
      }
    }
  }

  const files: ExtensionFileInventoryEntry[] = [];
  const filePaths = new Set<string>();
  if (!Array.isArray(raw.files)) {
    issues.push(invalid("files must be an array"));
  } else {
    for (const entry of raw.files) {
      if (!isRecord(entry) || typeof entry.path !== "string" || typeof entry.sha256 !== "string" || typeof entry.bytes !== "number") {
        issues.push(invalid("each file needs {path, sha256, bytes}"));
        continue;
      }
      if (!isValidExtensionPath(entry.path) || entry.path === EXTENSION_MANIFEST_FILENAME) {
        issues.push(invalid(`file path ${entry.path} must be relative and cannot be the manifest itself`));
        continue;
      }
      if (!SHA256_PATTERN.test(entry.sha256)) {
        issues.push(invalid(`file ${entry.path} needs a sha256:<64 hex> digest`));
        continue;
      }
      if (!Number.isInteger(entry.bytes) || entry.bytes < 0) {
        issues.push(invalid(`file ${entry.path} needs a non-negative integer byte count`));
        continue;
      }
      if (filePaths.has(entry.path)) {
        issues.push(invalid(`file ${entry.path} is listed twice`));
        continue;
      }
      filePaths.add(entry.path);
      files.push({ path: entry.path, sha256: entry.sha256 as Sha256Digest, bytes: entry.bytes });
    }
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  const references: ExtensionReference[] = [];
  if (!Array.isArray(raw.references)) {
    issues.push(invalid("references must be an array"));
  } else {
    const referenceIds = new Set<string>();
    for (const entry of raw.references) {
      if (
        !isRecord(entry) ||
        typeof entry.referenceId !== "string" ||
        typeof entry.path !== "string" ||
        typeof entry.title !== "string" ||
        entry.title.length === 0 ||
        typeof entry.priority !== "number" ||
        !Number.isInteger(entry.priority) ||
        entry.priority < 0 ||
        !isStringArray(entry.categories) ||
        !isStringArray(entry.technologies) ||
        !isStringArray(entry.limitations) ||
        (entry.domains !== undefined && !isStringArray(entry.domains))
      ) {
        issues.push(invalid("each reference needs {referenceId, path, title, priority, categories, technologies, limitations}"));
        continue;
      }
      if (entry.domains !== undefined && entry.domains.some((domain) => domain.length === 0)) {
        issues.push(invalid(`reference ${String(entry.referenceId)} declares an empty domain`));
        continue;
      }
      if (typeof extensionId === "string" && entry.referenceId !== `${extensionId}#${entry.path}`) {
        issues.push(invalid(`reference ${entry.referenceId} must be <extensionId>#<path>`));
        continue;
      }
      if (!filePaths.has(entry.path)) {
        issues.push(invalid(`reference ${entry.referenceId} names a file that is not in the inventory`));
        continue;
      }
      if (referenceIds.has(entry.referenceId)) {
        issues.push(invalid(`reference ${entry.referenceId} is declared twice`));
        continue;
      }
      referenceIds.add(entry.referenceId);
      references.push({
        referenceId: entry.referenceId,
        path: entry.path,
        title: entry.title,
        priority: entry.priority,
        ...(entry.domains !== undefined ? { domains: [...entry.domains] } : {}),
        categories: [...entry.categories],
        technologies: [...entry.technologies],
        limitations: [...entry.limitations],
      });
    }
  }

  if (typeof type === "string" && typeof extensionId === "string") {
    if (type === "skill" && references.length === 0) {
      issues.push(invalid("a skill must declare at least one reference"));
    }
    if (type === "knowledge-pack" && references.length === 0 && dependencies.length === 0) {
      issues.push(invalid("a knowledge pack must declare at least one reference or dependency"));
    }
    if ((type === "plugin" || type === "mcp-server" || type === "math-extension") && references.length !== 0) {
      issues.push(invalid(`${type} extensions do not carry reference content`));
    }
  }

  const assessmentMethods: ExtensionAssessmentMethod[] = [];
  if (raw.assessmentMethods !== undefined) {
    if (type !== "knowledge-pack" || !Array.isArray(raw.assessmentMethods) || raw.assessmentMethods.length === 0 || raw.assessmentMethods.length > 8) {
      issues.push(invalid("assessmentMethods must be a non-empty bounded list on a knowledge pack"));
    } else {
      const methods = new Set<string>();
      for (const entry of raw.assessmentMethods) {
        const method = parseAssessmentMethod(entry);
        if (!method || methods.has(method.methodId) || !references.some(ref => ref.referenceId === method.referenceId) ||
            !isStringArray(raw.capabilities) || !raw.capabilities.includes(method.capabilityId)) {
          issues.push(invalid("assessment method requires a distinct identity, valid capability pins, prerequisites and an inventoried reference"));
          continue;
        }
        methods.add(method.methodId);
        assessmentMethods.push(method);
      }
    }
  }

  const review = raw.review;
  let parsedReview: ExtensionManifest["review"] | null = null;
  if (
    !isRecord(review) ||
    !["approved", "excluded", "pending"].includes(review.status as string) ||
    typeof review.reviewedAt !== "string" ||
    typeof review.reviewer !== "string" ||
    typeof review.summary !== "string" ||
    !isStringArray(review.limitations)
  ) {
    issues.push(invalid("review must declare {status, reviewedAt, reviewer, summary, limitations}"));
  } else {
    parsedReview = {
      status: review.status as ExtensionManifest["review"]["status"],
      reviewedAt: review.reviewedAt,
      reviewer: review.reviewer,
      summary: review.summary,
      limitations: [...review.limitations],
    };
  }

  const applicability = raw.applicability;
  let parsedApplicability: ExtensionManifest["applicability"] | null = null;
  if (
    !isRecord(applicability) ||
    !isStringArray(applicability.domains) ||
    !isStringArray(applicability.categories) ||
    !isStringArray(applicability.technologies)
  ) {
    issues.push(invalid("applicability must declare {domains, missionFamilies, categories, technologies}"));
  } else if (applicability.missionFamilies === "all") {
    parsedApplicability = {
      domains: [...applicability.domains],
      missionFamilies: "all",
      categories: [...applicability.categories],
      technologies: [...applicability.technologies],
    };
  } else if (
    Array.isArray(applicability.missionFamilies) &&
    applicability.missionFamilies.length > 0 &&
    applicability.missionFamilies.every((family) => MISSION_FAMILIES.includes(family as MissionFamily))
  ) {
    parsedApplicability = {
      domains: [...applicability.domains],
      missionFamilies: [...(applicability.missionFamilies as MissionFamily[])],
      categories: [...applicability.categories],
      technologies: [...applicability.technologies],
    };
  } else {
    issues.push(invalid("applicability.missionFamilies must be \"all\" or a non-empty list of known mission families"));
  }

  const execution = raw.execution;
  let boundedInterface: string | null = null;
  if (execution !== "none" && execution !== "bounded-interface") {
    issues.push(invalid("execution must be \"none\" or \"bounded-interface\""));
  } else if (execution === "none" && raw.boundedInterface !== null) {
    issues.push(invalid("execution \"none\" requires boundedInterface null"));
  } else if (execution === "bounded-interface") {
    if (typeof raw.boundedInterface !== "string" || raw.boundedInterface.length === 0) {
      issues.push(invalid("execution \"bounded-interface\" requires a boundedInterface name"));
    } else if (typeof type === "string" && type !== "plugin") {
      issues.push(invalid("only plugins may declare a bounded interface"));
    } else {
      boundedInterface = raw.boundedInterface;
    }
  }

  if (
    issues.length > 0 ||
    typeof extensionId !== "string" ||
    typeof type !== "string" ||
    typeof raw.version !== "string" ||
    typeof raw.requiredInterfaceVersion !== "string" ||
    !isStringArray(raw.capabilities) ||
    parsedSource === null ||
    parsedReview === null ||
    parsedApplicability === null
  ) {
    return { ok: false, issues };
  }

  const manifest: ExtensionManifest = {
    extensionId,
    type: type as ExtensionManifest["type"],
    version: raw.version,
    requiredInterfaceVersion: raw.requiredInterfaceVersion,
    runtime: { platforms, minBunVersion },
    dependencies,
    capabilities: [...raw.capabilities],
    source: parsedSource,
    files,
    references,
    ...(raw.assessmentMethods !== undefined ? { assessmentMethods } : {}),
    review: parsedReview,
    applicability: parsedApplicability,
    execution: (execution ?? "none") as ExtensionManifest["execution"],
    boundedInterface,
  };
  return { ok: true, manifest };
}

export function parseExtensionManifestText(text: string): ManifestParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, issues: [invalid("manifest is not valid JSON")] };
  }
  return parseManifest(raw);
}

export function readExtensionManifest(directory: string): ManifestParseResult {
  const manifestPath = join(directory, EXTENSION_MANIFEST_FILENAME);
  let text: string;
  try {
    text = readFileSync(manifestPath, "utf8");
  } catch {
    return { ok: false, issues: [issue("content-missing", `manifest not found at ${manifestPath}`)] };
  }
  return parseExtensionManifestText(text);
}

/** Lists every regular file below `root` as forward-slash relative paths. Symlinks are reported, never followed. */
export function walkExtensionDirectory(root: string): { files: string[]; symlinks: string[] } {
  const files: string[] = [];
  const symlinks: string[] = [];
  const visit = (directory: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(directory);
    } catch {
      return;
    }
    for (const name of entries.sort()) {
      const absolute = join(directory, name);
      let stats;
      try {
        stats = lstatSync(absolute);
      } catch {
        continue;
      }
      if (stats.isSymbolicLink()) {
        symlinks.push(toExtensionPath(relative(root, absolute)));
        continue;
      }
      if (stats.isDirectory()) {
        visit(absolute);
        continue;
      }
      if (stats.isFile()) {
        files.push(toExtensionPath(relative(root, absolute)));
      }
    }
  };
  visit(root);
  files.sort();
  symlinks.sort();
  return { files, symlinks };
}

export function toExtensionPath(relativePath: string): string {
  return sep === "/" ? relativePath : relativePath.split(sep).join("/");
}

export function hashExtensionFile(absolutePath: string): { sha256: Sha256Digest; bytes: number } | null {
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(absolutePath);
  } catch {
    return null;
  }
  return { sha256: sha256Digest(bytes), bytes: bytes.byteLength };
}

export function canonicalManifestHash(manifest: ExtensionManifest): Sha256Digest {
  return hashCanonicalValue(manifest);
}
