import type { IsoTimestamp, Sha256Digest } from "./types.ts";
import type { MissionFamily } from "./reasoning.ts";

// ---------------------------------------------------------------------------
// Extension catalogue contracts (M3.2B-2)
//
// One common, versioned catalogue for skills, knowledge packs, plugins,
// informational MCP servers and future math extensions. The kinds are
// semantically distinct and never interchangeable:
//   - skill          reviewed Markdown, treated as non-executable reference knowledge;
//   - knowledge-pack versioned bundle of reference documents with per-reference metadata;
//   - plugin         metadata + compatibility validation + an approved bounded interface
//                    that is bound at compile time. Third-party executable plugins are
//                    NOT supported (deferred; see docs/milestones/M3.2B-2.md);
//   - mcp-server     narrowly scoped informational server reached through the
//                    resources-only MCP client. Reviewed assessment methods refer to
//                    host-owned operational capability pins separately. A connection
//                    is never an authorization;
//   - math-extension reserved for future deterministic mathematics (none registered).
// A manifest describes content. It never grants a capability, and nothing in it is
// ever executed: there are no hooks and no install scripts.
// ---------------------------------------------------------------------------

export type ExtensionType =
  | "skill"
  | "knowledge-pack"
  | "plugin"
  | "mcp-server"
  | "math-extension";

export const EXTENSION_TYPES: readonly ExtensionType[] = [
  "skill",
  "knowledge-pack",
  "plugin",
  "mcp-server",
  "math-extension",
];

/** Review decision for content Odyssey ships or an operator supplies. */
export type ExtensionReviewStatus = "approved" | "excluded" | "pending";

export type ExtensionActivation = "enabled" | "disabled";

export type ExtensionCompatibilityStatus = "compatible" | "incompatible";

export type ExtensionCompatibilityIssueCode =
  | "invalid-manifest"
  | "interface-version-unsupported"
  | "runtime-platform-unsupported"
  | "dependency-missing"
  | "dependency-incompatible"
  | "content-missing"
  | "content-modified"
  | "untracked-content"
  | "review-not-approved"
  | "review-rejected"
  | "duplicate-identity"
  | "licence-missing";

export interface ExtensionCompatibilityIssue {
  readonly code: ExtensionCompatibilityIssueCode;
  readonly message: string;
}

export interface ExtensionCompatibilityDecision {
  readonly status: ExtensionCompatibilityStatus;
  readonly checkedAt: IsoTimestamp;
  readonly issues: readonly ExtensionCompatibilityIssue[];
}

export interface ExtensionDependency {
  readonly extensionId: string;
  /** Exact pinned version; ranges are deliberately not supported. */
  readonly version: string;
}

export interface ExtensionFileInventoryEntry {
  /** Path relative to the content root, `/`-separated, never absolute, never `..`. */
  readonly path: string;
  readonly sha256: Sha256Digest;
  readonly bytes: number;
}

/** One reference document of a skill or knowledge pack. */
export interface ExtensionReference {
  /** Stable identity: `<extensionId>#<path>`. Unique across the catalogue. */
  readonly referenceId: string;
  /** Inventory path of the Markdown document. */
  readonly path: string;
  readonly title: string;
  /** Selection priority inside the applicability group; lower comes first. */
  readonly priority: number;
  /**
   * Optional per-document domain scope. When present and non-empty it narrows the
   * extension-level applicability: the document is only selected for these domains.
   * Absent or empty means "inherits the extension applicability".
   */
  readonly domains?: readonly string[];
  readonly categories: readonly string[];
  readonly technologies: readonly string[];
  /** What this document does not establish (operator-facing). */
  readonly limitations: readonly string[];
}

export interface ExtensionLicence {
  /** SPDX identifier. `NOASSERTION` means unknown and blocks approval. */
  readonly spdx: string;
  /** Inventory path of the licence text shipped with the content, or null. */
  readonly noticeFile: string | null;
  /** Attribution line reproduced wherever the content is used. */
  readonly attribution: string;
}

export interface ExtensionSource {
  readonly kind: "native" | "external-repository" | "operator";
  /** `owner/name` of the upstream repository; null for native content. */
  readonly repository: string | null;
  /** Canonical URL of the upstream document; null for native content. */
  readonly url: string | null;
  /** Pinned upstream revision (commit SHA); null for native content. */
  readonly revision: string | null;
  readonly licence: ExtensionLicence;
}

export interface ExtensionReview {
  readonly status: ExtensionReviewStatus;
  readonly reviewedAt: IsoTimestamp;
  readonly reviewer: string;
  readonly summary: string;
  readonly limitations: readonly string[];
}

export interface ExtensionApplicability {
  /** Domain ids the content applies to; empty means any domain. */
  readonly domains: readonly string[];
  /** Mission families the content applies to, or "all". */
  readonly missionFamilies: readonly MissionFamily[] | "all";
  readonly categories: readonly string[];
  readonly technologies: readonly string[];
}

export type ExtensionExecution = "none" | "bounded-interface";

/** Descriptive, reviewed assessment methodology. This metadata never registers,
 * installs or authorizes a tool. Operational capability pins remain in the
 * assessment registry and the exact engagement review and permission records.
 */
export interface ExtensionAssessmentMethod {
  readonly methodId: string;
  readonly methodVersion: string;
  readonly referenceId: string;
  readonly capabilityId: "mcp.invoke";
  readonly capabilityVersion: "1";
  readonly serverId: string;
  readonly toolId: string;
  readonly toolVersion: string;
  readonly protocolVersion: string;
  readonly prerequisites: {
    readonly artifactKind: "response";
    readonly dataClass: "synthetic-evidence";
    readonly schemaVersion: "web-acquisition-v1";
    readonly outcome: "observed";
    readonly count: number;
    readonly sameRun: true;
  };
  readonly resultSchemaVersion: string;
  readonly effect: "local-cookie-metadata-summary";
}

export interface ExtensionManifest {
  readonly extensionId: string;
  readonly type: ExtensionType;
  /** Semantic version of the extension content. */
  readonly version: string;
  /** Odyssey extension-interface version the entry requires. */
  readonly requiredInterfaceVersion: string;
  readonly runtime: {
    /** Required platforms; empty means any. */
    readonly platforms: readonly string[];
    readonly minBunVersion: string | null;
  };
  readonly dependencies: readonly ExtensionDependency[];
  /**
   * Capabilities the entry declares it relates to. A declaration is NOT an
   * authorization: CHANDRA decides every actual use at the access boundary.
   */
  readonly capabilities: readonly string[];
  readonly source: ExtensionSource;
  readonly files: readonly ExtensionFileInventoryEntry[];
  readonly references: readonly ExtensionReference[];
  /** Optional method catalogue annotations, available only on knowledge packs. */
  readonly assessmentMethods?: readonly ExtensionAssessmentMethod[];
  readonly review: ExtensionReview;
  readonly applicability: ExtensionApplicability;
  readonly execution: ExtensionExecution;
  /** Identifier of the approved bounded interface when `execution` is "bounded-interface". */
  readonly boundedInterface: string | null;
}

/** Installation state of one catalogue entry (the lock). */
export interface ExtensionLockEntry {
  readonly extensionId: string;
  readonly type: ExtensionType;
  readonly version: string;
  readonly manifest: ExtensionManifest;
  /** sha256 of the canonical manifest; detects edited manifests. */
  readonly manifestHash: Sha256Digest;
  /** Absolute, read-only directory holding the content. */
  readonly contentRoot: string;
  readonly installedAt: IsoTimestamp;
  readonly activation: ExtensionActivation;
  readonly compatibility: ExtensionCompatibilityDecision;
}

/**
 * Attributable operator review decision for an installed entry (M3.2B-3).
 *
 * A decision is bound to the exact `manifestHash` it reviewed. When the content or
 * the manifest changes, the previous decision no longer applies and the entry returns
 * to pending review. A manifest can never approve itself: the declared review inside
 * an operator-supplied manifest is treated as a claim, not as a decision.
 */
export type ExtensionReviewDecision = "approved" | "rejected";

export interface ExtensionReviewRecord {
  readonly extensionId: string;
  /** Manifest the decision applies to; any other manifest is unreviewed. */
  readonly manifestHash: Sha256Digest;
  readonly decision: ExtensionReviewDecision;
  readonly reviewer: string;
  readonly summary: string;
  readonly limitations: readonly string[];
  readonly recordedAt: IsoTimestamp;
}

/** Lifecycle state of one installed entry as the catalogue reports it. */
export type ExtensionLifecycleState =
  | "installed"
  | "pending"
  | "approved"
  | "rejected"
  | "enabled"
  | "disabled"
  | "incompatible"
  | "integrity-failed";

export type ExtensionEventAction =
  | "install"
  | "update"
  | "remove"
  | "enable"
  | "disable"
  | "verify"
  | "review"
  | "reject";

/** Installation-lifecycle decision record. Not mission-scoped; kept in its own table. */
export interface ExtensionEvent {
  readonly sequence: number;
  readonly extensionId: string | null;
  readonly action: ExtensionEventAction;
  readonly decision: "allow" | "deny";
  readonly reasonCode: string;
  readonly reason: string;
  readonly recordedAt: IsoTimestamp;
}

/** Interface version implemented by this Odyssey build. */
export const ODYSSEY_EXTENSION_INTERFACE_VERSION = "1.0.0";

const EXTENSION_ID_PATTERN =
  /^(skill|knowledge-pack|plugin|mcp-server|math-extension)\.([a-z0-9][a-z0-9.-]*)$/;

const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** True for a well-formed `type.name` extension identity. */
export function isExtensionId(value: string): boolean {
  return EXTENSION_ID_PATTERN.test(value);
}

/** True for a strict semantic version (no build metadata). */
export function isSemver(value: string): boolean {
  return SEMVER_PATTERN.test(value);
}

/** Type prefix of an extension identity, or null when malformed. */
export function extensionIdType(value: string): ExtensionType | null {
  const match = EXTENSION_ID_PATTERN.exec(value);
  return match === null ? null : (match[1] as ExtensionType);
}
