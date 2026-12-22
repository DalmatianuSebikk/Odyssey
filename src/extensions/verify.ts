/**
 * Extension integrity and host compatibility evaluation (M3.2B-2).
 *
 * Integrity verification re-hashes every inventoried file and rejects anything in the
 * extension directory that the manifest does not declare. Compatibility evaluation
 * compares a manifest against the host environment and the installed catalogue. Both are
 * pure decision functions: they read files and installed entries, and change nothing.
 */
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { platform } from "node:os";

import type {
  ExtensionCompatibilityDecision,
  ExtensionCompatibilityIssue,
  ExtensionLockEntry,
  ExtensionManifest,
  ExtensionReviewStatus,
} from "../contracts/index.ts";
import { ODYSSEY_EXTENSION_INTERFACE_VERSION } from "../contracts/index.ts";
import { hashExtensionFile, walkExtensionDirectory } from "./manifest.ts";

export const ODYSSEY_VERSION = "0.1.0";

export interface HostEnvironment {
  readonly odysseyVersion: string;
  readonly interfaceVersion: string;
  readonly platform: string;
  readonly bunVersion: string | null;
}

export function currentHostEnvironment(): HostEnvironment {
  let bunVersion: string | null = null;
  try {
    bunVersion = typeof Bun === "undefined" ? null : Bun.version;
  } catch {
    bunVersion = null;
  }
  return {
    odysseyVersion: ODYSSEY_VERSION,
    interfaceVersion: ODYSSEY_EXTENSION_INTERFACE_VERSION,
    platform: platform(),
    bunVersion,
  };
}

export interface Semver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly string[];
}

export function parseSemver(version: string): Semver | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version);
  if (match === null) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split("."),
  };
}

/** Returns a negative number, zero or a positive number when `left` is lower, equal or higher than `right`. */
export function compareSemver(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (a === null || b === null) {
    throw new Error(`compareSemver requires semantic versions: ${left}, ${right}`);
  }
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = a.prerelease[index];
    const rightPart = b.prerelease[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) {
      if (Number(leftPart) !== Number(rightPart)) return Number(leftPart) - Number(rightPart);
      continue;
    }
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

/** Interface versions are compatible within one major version when the host is not older than required. */
export function isInterfaceCompatible(host: string, required: string): boolean {
  const hostVersion = parseSemver(host);
  const requiredVersion = parseSemver(required);
  if (hostVersion === null || requiredVersion === null) return false;
  if (hostVersion.major !== requiredVersion.major) return false;
  return compareSemver(host, required) >= 0;
}

export interface IntegrityReport {
  readonly issues: readonly ExtensionCompatibilityIssue[];
  readonly verifiedFiles: number;
  readonly untracked: readonly string[];
  readonly symlinks: readonly string[];
}

/**
 * Verifies that the content root contains exactly the inventoried files with exactly the
 * inventoried bytes. The manifest itself is the only permitted untracked file.
 */
export function verifyExtensionIntegrity(contentRoot: string, manifest: ExtensionManifest): IntegrityReport {
  const issues: ExtensionCompatibilityIssue[] = [];
  if (!existsSync(contentRoot)) {
    return {
      issues: [{ code: "content-missing", message: `extension directory ${contentRoot} does not exist` }],
      verifiedFiles: 0,
      untracked: [],
      symlinks: [],
    };
  }
  const rootStats = lstatSync(contentRoot);
  if (!rootStats.isDirectory()) {
    return {
      issues: [{ code: "content-missing", message: `extension root ${contentRoot} is not a directory` }],
      verifiedFiles: 0,
      untracked: [],
      symlinks: [],
    };
  }

  const walked = walkExtensionDirectory(contentRoot);
  const expected = new Map(manifest.files.map((entry) => [entry.path, entry]));
  let verifiedFiles = 0;
  for (const [path, entry] of expected) {
    const hashed = hashExtensionFile(join(contentRoot, path));
    if (hashed === null) {
      issues.push({ code: "content-missing", message: `inventoried file ${path} is missing` });
      continue;
    }
    if (hashed.sha256 !== entry.sha256 || hashed.bytes !== entry.bytes) {
      issues.push({ code: "content-modified", message: `file ${path} does not match its manifest digest` });
      continue;
    }
    verifiedFiles += 1;
  }
  const untracked = walked.files.filter((path) => !expected.has(path) && path !== "manifest.json");
  for (const path of untracked) {
    issues.push({ code: "untracked-content", message: `file ${path} is present but not declared in the manifest` });
  }
  for (const path of walked.symlinks) {
    issues.push({ code: "untracked-content", message: `symbolic link ${path} is not permitted inside an extension` });
  }
  return { issues, verifiedFiles, untracked, symlinks: walked.symlinks };
}

export interface CompatibilityInput {
  readonly manifest: ExtensionManifest;
  readonly host: HostEnvironment;
  readonly installed: readonly ExtensionLockEntry[];
  readonly duplicateIdentity?: boolean;
  readonly integrityIssues?: readonly ExtensionCompatibilityIssue[];
  /**
   * M3.2B-3: the effective review status resolved against the operator review decisions
   * for this exact manifest. When absent, the manifest-declared review is used.
   */
  readonly effectiveReview?: ExtensionReviewStatus | "rejected";
  readonly checkedAt: string;
}

/**
 * Evaluates whether an extension can run on this host. A compatible decision is
 * necessary for activation but never sufficient: activation is a separate operator
 * decision recorded by the catalogue.
 */
export function evaluateExtensionCompatibility(input: CompatibilityInput): ExtensionCompatibilityDecision {
  const issues: ExtensionCompatibilityIssue[] = [];
  const { manifest, host } = input;

  for (const integrityIssue of input.integrityIssues ?? []) {
    issues.push(integrityIssue);
  }
  if (input.duplicateIdentity === true) {
    issues.push({
      code: "duplicate-identity",
      message: `${manifest.extensionId} is declared by more than one extension directory`,
    });
  }
  if (!isInterfaceCompatible(host.interfaceVersion, manifest.requiredInterfaceVersion)) {
    issues.push({
      code: "interface-version-unsupported",
      message: `requires Odyssey extension interface ${manifest.requiredInterfaceVersion}; host provides ${host.interfaceVersion}`,
    });
  }
  if (manifest.runtime.platforms.length > 0 && !manifest.runtime.platforms.includes(host.platform)) {
    issues.push({
      code: "runtime-platform-unsupported",
      message: `requires platform ${manifest.runtime.platforms.join(", ")}; host is ${host.platform}`,
    });
  }
  if (manifest.runtime.minBunVersion !== null) {
    if (host.bunVersion === null || !isSemverString(host.bunVersion) || compareSemver(host.bunVersion, manifest.runtime.minBunVersion) < 0) {
      issues.push({
        code: "runtime-platform-unsupported",
        message: `requires Bun ${manifest.runtime.minBunVersion}; host reports ${host.bunVersion ?? "unknown"}`,
      });
    }
  }
  for (const dependency of manifest.dependencies) {
    const installedDependency = input.installed.find((entry) => entry.extensionId === dependency.extensionId);
    if (installedDependency === undefined) {
      issues.push({ code: "dependency-missing", message: `dependency ${dependency.extensionId}@${dependency.version} is not installed` });
      continue;
    }
    if (installedDependency.version !== dependency.version) {
      issues.push({
        code: "dependency-incompatible",
        message: `dependency ${dependency.extensionId} is installed at ${installedDependency.version}; ${dependency.version} is required`,
      });
      continue;
    }
    if (installedDependency.compatibility.status === "incompatible") {
      issues.push({
        code: "dependency-incompatible",
        message: `dependency ${dependency.extensionId} is itself incompatible`,
      });
    }
  }
  const review = input.effectiveReview ?? manifest.review.status;
  if (review === "excluded") {
    issues.push({
      code: "review-not-approved",
      message: `review status excluded: ${manifest.review.summary}`,
    });
  } else if (review === "rejected") {
    issues.push({ code: "review-rejected", message: "rejected by operator review; content cannot be approved or enabled" });
  } else if (review === "pending") {
    issues.push({ code: "review-not-approved", message: "review status pending: content has not been approved for activation" });
  }
  // First-party content carries NOASSERTION while the project declares no licence of its
  // own; redistribution restrictions only concern imported content.
  if (manifest.source.kind !== "native" && manifest.source.licence.spdx === "NOASSERTION") {
    issues.push({ code: "licence-missing", message: "no licence declared; imported content cannot be approved" });
  }
  if (manifest.source.licence.noticeFile !== null && !manifest.files.some((entry) => entry.path === manifest.source.licence.noticeFile)) {
    issues.push({ code: "licence-missing", message: `licence notice ${manifest.source.licence.noticeFile} is not part of the extension` });
  }

  return { status: issues.length === 0 ? "compatible" : "incompatible", checkedAt: input.checkedAt, issues };
}

function isSemverString(value: string): boolean {
  return parseSemver(value) !== null;
}
