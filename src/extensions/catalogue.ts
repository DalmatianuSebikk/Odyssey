/**
 * Extension catalogue (M3.2B-2).
 *
 * One catalogue for skills, knowledge packs, plugins and informational MCP servers.
 * Installation validates a manifest, verifies content integrity against the inventory
 * and records a lock entry. Nothing is copied, executed or activated by installation:
 * installed, compatible, approved and active are separate states, and every transition
 * is recorded as an auditable event. Activation of an extension never grants a runtime
 * capability; capabilities are authorized by CHANDRA at the access boundary.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type {
  ExtensionCompatibilityDecision,
  ExtensionCompatibilityIssue,
  ExtensionEventAction,
  ExtensionLifecycleState,
  ExtensionLockEntry,
  ExtensionManifest,
  ExtensionReviewRecord,
} from "../contracts/index.ts";
import { compareSemver, currentHostEnvironment, evaluateExtensionCompatibility, verifyExtensionIntegrity } from "./verify.ts";
import type { HostEnvironment } from "./verify.ts";
import { canonicalManifestHash, EXTENSION_MANIFEST_FILENAME, readExtensionManifest } from "./manifest.ts";
import { findExcludedExtension } from "./reviewed-sources.ts";
import { lifecycleState, parseReviewInput, resolveEffectiveReview, type EffectiveReview, type ReviewInput } from "./review.ts";

export interface ExtensionStorePort {
  getExtension(extensionId: string): ExtensionLockEntry | null;
  listExtensions(): readonly ExtensionLockEntry[];
  upsertExtension(entry: ExtensionLockEntry): void;
  setExtensionActivation(extensionId: string, activation: ExtensionLockEntry["activation"]): void;
  deleteExtension(extensionId: string): void;
  recordExtensionEvent(event: {
    extensionId: string | null;
    action: ExtensionEventAction;
    decision: "allow" | "deny";
    reasonCode: string;
    reason: string;
    recordedAt: string;
  }): unknown;
  /** M3.2B-3: attributable operator review decisions bound to a manifest hash. */
  getExtensionReview(extensionId: string): ExtensionReviewRecord | null;
  listExtensionReviews(extensionId: string): readonly ExtensionReviewRecord[];
  recordExtensionReview(review: Omit<ExtensionReviewRecord, "sequence">): ExtensionReviewRecord;
}

export interface AvailableExtensionSource {
  readonly extensionId: string | null;
  readonly contentRoot: string;
  readonly manifest: ExtensionManifest | null;
  readonly issues: readonly ExtensionCompatibilityIssue[];
  readonly duplicateIdentity: boolean;
}

export interface ExtensionCatalogueOptions {
  readonly store: ExtensionStorePort;
  readonly host: HostEnvironment;
  /** Directories whose immediate children are extension directories (each with a `manifest.json`). */
  readonly sourceRoots: readonly string[];
  readonly now?: () => string;
}

export interface CatalogueRejection {
  readonly ok: false;
  readonly code:
    | "review-excluded"
    | "not-available"
    | "invalid-manifest"
    | "content-invalid"
    | "duplicate-identity"
    | "not-installed"
    | "downgrade"
    | "incompatible"
    | "has-dependents"
    | "dependency-failed"
    | "dependency-cycle"
    | "invalid-review-input"
    | "review-rejected";
  readonly message: string;
  readonly issues: readonly ExtensionCompatibilityIssue[];
}

export interface CatalogueAcceptance {
  readonly ok: true;
  readonly entry: ExtensionLockEntry | null;
  readonly decision: ExtensionCompatibilityDecision | null;
  readonly message: string;
  readonly installed: readonly ExtensionLockEntry[];
  /** M3.2B-3: the recorded review decision, for `review` only. */
  readonly review?: ExtensionReviewRecord;
}

export type CatalogueOperationResult = CatalogueAcceptance | CatalogueRejection;

function rejection(
  code: CatalogueRejection["code"],
  message: string,
  issues: readonly ExtensionCompatibilityIssue[] = [],
): CatalogueRejection {
  return { ok: false, code, message, issues };
}

export class ExtensionCatalogue {
  private readonly store: ExtensionStorePort;
  private readonly host: HostEnvironment;
  private readonly sourceRoots: readonly string[];
  private readonly now: () => string;

  constructor(options: ExtensionCatalogueOptions) {
    this.store = options.store;
    this.host = options.host;
    this.sourceRoots = [...options.sourceRoots];
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /** Scans the source roots. Invalid manifests and modified content are reported, never hidden. */
  listAvailable(): readonly AvailableExtensionSource[] {
    const sources: AvailableExtensionSource[] = [];
    for (const root of this.sourceRoots) {
      if (!existsSync(root)) continue;
      let children: string[];
      try {
        children = readdirSync(root).sort();
      } catch {
        continue;
      }
      for (const child of children) {
        const contentRoot = join(root, child);
        let stats;
        try {
          stats = lstatSync(contentRoot);
        } catch {
          continue;
        }
        if (!stats.isDirectory() || !existsSync(join(contentRoot, EXTENSION_MANIFEST_FILENAME))) continue;
        const parsed = readExtensionManifest(contentRoot);
        if (!parsed.ok) {
          sources.push({ extensionId: extractDeclaredId(contentRoot), contentRoot, manifest: null, issues: parsed.issues, duplicateIdentity: false });
          continue;
        }
        const integrity = verifyExtensionIntegrity(contentRoot, parsed.manifest);
        sources.push({ extensionId: parsed.manifest.extensionId, contentRoot, manifest: parsed.manifest, issues: integrity.issues, duplicateIdentity: false });
      }
    }
    const counts = new Map<string, number>();
    for (const source of sources) {
      if (source.extensionId === null) continue;
      counts.set(source.extensionId, (counts.get(source.extensionId) ?? 0) + 1);
    }
    return sources.map((source) =>
      source.extensionId !== null && (counts.get(source.extensionId) ?? 0) > 1
        ? { ...source, duplicateIdentity: true }
        : source,
    );
  }

  listInstalled(): readonly ExtensionLockEntry[] {
    return this.store.listExtensions();
  }

  /**
   * Effective review of an installed entry (M3.2B-3): an operator decision for the
   * current manifest hash wins; otherwise the shipped review, except that operator-
   * supplied content is pending until an operator approves it.
   */
  reviewStatus(extensionId: string): EffectiveReview | null {
    const existing = this.store.getExtension(extensionId);
    if (existing === null) return null;
    return resolveEffectiveReview(existing.manifest, existing.manifestHash, this.store.getExtensionReview(extensionId));
  }

  /** The review lifecycle state an inspection shows; separate facts stay inspectable. */
  lifecycle(extensionId: string): ExtensionLifecycleState | null {
    const existing = this.store.getExtension(extensionId);
    if (existing === null) return null;
    const integrityFailed =
      existing.compatibility.status === "incompatible" &&
      existing.compatibility.issues.some((issue) => issue.code.startsWith("content-") || issue.code === "untracked-content");
    return lifecycleState({
      installed: true,
      activation: existing.activation,
      compatibility: existing.compatibility.status,
      review: this.reviewStatus(extensionId)?.status ?? "pending",
      integrityFailed,
    });
  }

  inspect(extensionId: string): { available: AvailableExtensionSource | null; installed: ExtensionLockEntry | null } {
    const available = this.listAvailable().find((source) => source.extensionId === extensionId) ?? null;
    return { available, installed: this.store.getExtension(extensionId) };
  }

  /**
   * Records an attributable operator review decision for an installed entry (M3.2B-3).
   * The decision is bound to the manifest hash currently installed. Approving is an
   * explicit act by a named reviewer; the content never participates in its own review,
   * and approval grants nothing beyond the right to be enabled.
   */
  review(extensionId: string, input: ReviewInput | unknown): CatalogueOperationResult {
    const at = this.now();
    let parsed: ReviewInput;
    try {
      parsed = parseReviewInput(input);
    } catch (error) {
      return rejection("invalid-review-input", error instanceof Error ? error.message : String(error));
    }
    const existing = this.store.getExtension(extensionId);
    if (existing === null) {
      this.record(extensionId, "review", "deny", "not-installed", `${extensionId} is not installed; only installed content can be reviewed`, at);
      return rejection("not-installed", `${extensionId} is not installed; only installed content can be reviewed`);
    }
    const excluded = findExcludedExtension(extensionId);
    if (excluded !== null) {
      this.record(extensionId, "review", "deny", "review-excluded", `reviewed and excluded: ${excluded.reason}`, at);
      return rejection("review-excluded", `${extensionId} was reviewed and excluded; an operator decision does not lift the exclusion`);
    }
    if (existing.manifest.review.status === "excluded") {
      this.record(extensionId, "review", "deny", "review-excluded", "the manifest declares the content excluded", at);
      return rejection("review-excluded", `${extensionId} declares itself excluded; an operator decision does not override a shipped refusal`);
    }
    // A fresh integrity and compatibility decision accompanies every review so an approval
    // can never be given for content that no longer matches its manifest.
    const decision = this.evaluate(existing, at);
    this.store.upsertExtension({ ...existing, compatibility: decision });
    if (decision.issues.some((issue) => issue.code.startsWith("content-") || issue.code === "untracked-content")) {
      this.record(
        extensionId,
        "review",
        "deny",
        "content-invalid",
        `content does not match the manifest inventory; review refused: ${describeIssues(decision.issues)}`,
        at,
      );
      return rejection("content-invalid", `${extensionId} content does not match its manifest; review refused`, decision.issues);
    }
    const record = this.store.recordExtensionReview({
      extensionId,
      manifestHash: existing.manifestHash,
      decision: parsed.decision,
      reviewer: parsed.reviewer,
      summary: parsed.summary,
      limitations: parsed.limitations ?? [],
      recordedAt: at,
    });
    // Content a reviewer rejected must not stay active.
    if (parsed.decision === "rejected" && existing.activation === "enabled") {
      this.store.setExtensionActivation(extensionId, "disabled");
    }
    // Re-evaluate with the decision recorded, so the stored compatibility decision
    // reflects the review that now applies (integrity was already verified above).
    const after = this.evaluate(this.store.getExtension(extensionId) ?? existing, at);
    this.store.upsertExtension({ ...(this.store.getExtension(extensionId) ?? existing), compatibility: after });
    const approved = parsed.decision === "approved";
    this.record(
      extensionId,
      "review",
      "allow",
      approved ? "review-approved" : "review-rejected",
      `${extensionId}@${existing.version} manifest ${shortHash(existing.manifestHash)} ${approved ? "approved" : "rejected"} by ${parsed.reviewer}: ${parsed.summary}${!approved && existing.activation === "enabled" ? "; activation withdrawn" : ""}`,
      at,
    );
    return {
      ok: true,
      entry: this.store.getExtension(extensionId),
      decision: after,
      message: `${extensionId}@${existing.version} ${approved ? "approved" : "rejected"} by ${parsed.reviewer} (manifest ${shortHash(existing.manifestHash)}); ${approved ? "may now be enabled" : "cannot be enabled"}`,
      installed: [],
      review: record,
    };
  }

  /**
   * Installs an extension and, recursively, its exact-pin dependencies. Dependencies are
   * installed first so that the dependent's compatibility decision reflects them.
   */
  install(extensionId: string, options: { allowDowngrade?: boolean } = {}): CatalogueOperationResult {
    return this.installInner(extensionId, options, [], []);
  }

  private installInner(
    extensionId: string,
    options: { allowDowngrade?: boolean },
    chain: readonly string[],
    installedSoFar: ExtensionLockEntry[],
  ): CatalogueOperationResult {
    if (chain.includes(extensionId)) {
      return rejection("dependency-cycle", `dependency cycle through ${extensionId}`);
    }
    const available = this.listAvailable().find((source) => source.extensionId === extensionId) ?? null;
    if (available?.manifest) {
      for (const dependency of available.manifest.dependencies) {
        const existing = this.store.getExtension(dependency.extensionId);
        if (existing !== null && existing.version === dependency.version) continue;
        const nested = this.installInner(dependency.extensionId, options, [...chain, extensionId], installedSoFar);
        if (!nested.ok) {
          // A cycle is reported as such rather than as a generic dependency failure.
          return rejection(
            nested.code === "dependency-cycle" ? "dependency-cycle" : "dependency-failed",
            `${extensionId} needs ${dependency.extensionId}: ${nested.message}`,
            nested.issues,
          );
        }
        installedSoFar.push(...nested.installed);
      }
    }
    const result = this.installOne(extensionId, options);
    if (!result.ok) return result;
    return { ...result, installed: [...installedSoFar, ...(result.installed ?? [])] };
  }

  private installOne(extensionId: string, options: { allowDowngrade?: boolean }): CatalogueOperationResult {
    const at = this.now();
    const excluded = findExcludedExtension(extensionId);
    if (excluded !== null) {
      this.record(extensionId, "reject", "deny", "review-excluded", excluded.reason, at);
      return rejection("review-excluded", `${extensionId} was reviewed and excluded: ${excluded.reason}`);
    }
    const source = this.listAvailable().find((candidate) => candidate.extensionId === extensionId) ?? null;
    if (source === null) {
      this.record(extensionId, "reject", "deny", "not-available", `${extensionId} is not available in any extension source root`, at);
      return rejection("not-available", `${extensionId} is not available in any extension source root`);
    }
    if (source.manifest === null) {
      this.record(extensionId, "reject", "deny", "invalid-manifest", "manifest is invalid", at);
      return rejection("invalid-manifest", "manifest is invalid", source.issues);
    }
    if (source.duplicateIdentity) {
      this.record(extensionId, "reject", "deny", "duplicate-identity", "more than one directory declares this identity", at);
      return rejection("duplicate-identity", `${extensionId} is declared by more than one directory`);
    }
    const contentIssues = source.issues.filter((entry) => entry.code.startsWith("content-") || entry.code === "untracked-content");
    if (contentIssues.length > 0) {
      this.record(extensionId, "reject", "deny", contentIssues[0]?.code ?? "content-invalid", contentIssues.map((entry) => entry.message).join("; "), at);
      return rejection("content-invalid", `${extensionId} content does not match its manifest`, contentIssues);
    }

    const incomingHash = canonicalManifestHash(source.manifest);
    const existing = this.store.getExtension(extensionId);
    if (existing !== null) {
      const ordering = compareSemver(source.manifest.version, existing.version);
      if (ordering < 0 && options.allowDowngrade !== true) {
        this.record(extensionId, "update", "deny", "downgrade", `${existing.version} is installed; ${source.manifest.version} is older`, at);
        return rejection("downgrade", `${extensionId} ${existing.version} is installed; ${source.manifest.version} is older`);
      }
      // An update changes the manifest: an enabled entry whose approval no longer applies
      // is switched off here rather than staying active on an invalidated approval.
      if (existing.activation === "enabled" && existing.manifestHash !== incomingHash) {
        const updated = resolveEffectiveReview(source.manifest, incomingHash, this.store.getExtensionReview(extensionId));
        if (updated.status !== "approved") {
          this.store.setExtensionActivation(extensionId, "disabled");
          this.record(
            extensionId,
            "disable",
            "allow",
            "approval-invalidated",
            `${extensionId} was enabled; the new manifest is not covered by an approval (${updated.status}) and the entry was disabled`,
            at,
          );
        }
      }
    }

    const others = this.store.listExtensions().filter((entry) => entry.extensionId !== extensionId);
    // The effective review of the content about to be installed: an operator decision
    // recorded for this exact manifest applies; operator-supplied content is otherwise pending.
    const effectiveReview = resolveEffectiveReview(source.manifest, incomingHash, this.store.getExtensionReview(extensionId)).status;
    const compatibility = evaluateExtensionCompatibility({
      manifest: source.manifest,
      host: this.host,
      installed: others,
      effectiveReview,
      checkedAt: at,
    });
    const entry: ExtensionLockEntry = {
      extensionId,
      type: source.manifest.type,
      version: source.manifest.version,
      manifest: source.manifest,
      manifestHash: incomingHash,
      contentRoot: source.contentRoot,
      installedAt: at,
      // Re-read after the approval-invalidation branch above, which may have switched
      // an enabled entry off; the new lock entry must not resurrect the old activation.
      activation: this.store.getExtension(extensionId)?.activation ?? "disabled",
      compatibility,
    };
    this.store.upsertExtension(entry);
    const unchanged = existing !== null && existing.version === entry.version && existing.manifestHash === entry.manifestHash;
    const action: ExtensionEventAction = unchanged ? "verify" : existing === null ? "install" : "update";
    this.record(
      extensionId,
      action,
      "allow",
      action === "verify" ? "reverified" : action === "install" ? "installed" : "updated",
      `${extensionId}@${entry.version} ${compatibility.status}; ${entry.activation}`,
      at,
    );
    const message = unchanged
      ? `${extensionId}@${entry.version} already installed; re-verified (${compatibility.status})`
      : `${extensionId}@${entry.version} installed (${compatibility.status}); activation ${entry.activation}`;
    return { ok: true, entry, decision: compatibility, message, installed: [entry] };
  }

  /** Re-runs integrity and compatibility checks for one installed extension and stores the decision. */
  verify(extensionId: string): CatalogueOperationResult {
    const at = this.now();
    const existing = this.store.getExtension(extensionId);
    if (existing === null) {
      return rejection("not-installed", `${extensionId} is not installed`);
    }
    const decision = this.evaluate(existing, at);
    this.store.upsertExtension({ ...existing, compatibility: decision });
    this.record(
      extensionId,
      "verify",
      "allow",
      decision.status === "compatible" ? "verified" : "incompatible",
      decision.issues.map((entry) => `${entry.code}: ${entry.message}`).join("; ") || "integrity and compatibility verified",
      at,
    );
    return {
      ok: true,
      entry: { ...existing, compatibility: decision },
      decision,
      message: `${extensionId}@${existing.version} ${decision.status}`,
      installed: [],
    };
  }

  verifyAll(): readonly CatalogueOperationResult[] {
    return this.store.listExtensions().map((entry) => this.verify(entry.extensionId));
  }

  /**
   * Activation requires a fresh compatible decision and an effective approval (an
   * operator decision for the current manifest, or the shipped review of repository
   * content). It grants no capability. Content whose approval no longer applies to the
   * installed manifest is pending again and cannot stay enabled.
   */
  enable(extensionId: string): CatalogueOperationResult {
    const at = this.now();
    const existing = this.store.getExtension(extensionId);
    if (existing === null) {
      return rejection("not-installed", `${extensionId} is not installed`);
    }
    const decision = this.evaluate(existing, at);
    this.store.upsertExtension({ ...existing, compatibility: decision });
    // The effective review is the more specific fact: an unreviewed or rejected entry is
    // also reported incompatible by the evaluation, so it is answered first.
    const review = resolveEffectiveReview(existing.manifest, existing.manifestHash, this.store.getExtensionReview(extensionId));
    if (review.status === "rejected") {
      this.record(extensionId, "enable", "deny", "review-rejected", `rejected by ${review.decision?.reviewer ?? "an operator"}`, at);
      return rejection("review-rejected", `${extensionId} cannot be enabled: rejected by ${review.decision?.reviewer ?? "an operator"}`);
    }
    if (review.status !== "approved") {
      this.record(
        extensionId,
        "enable",
        "deny",
        "review-not-approved",
        review.invalidatedByManifestChange
          ? `review-not-approved: the manifest changed after the last review (${review.note})`
          : `review-not-approved: review status is ${review.status}`,
        at,
      );
      return rejection(
        "incompatible",
        review.invalidatedByManifestChange
          ? `${extensionId} cannot be enabled: the manifest changed after the last review and is pending review again`
          : `${extensionId} cannot be enabled: review status is ${review.status}`,
        [{ code: "review-not-approved", message: review.note }],
      );
    }
    if (decision.status === "incompatible") {
      this.record(extensionId, "enable", "deny", "incompatible", decision.issues.map((entry) => `${entry.code}: ${entry.message}`).join("; "), at);
      return rejection("incompatible", `${extensionId} cannot be enabled: ${describeIssues(decision.issues)}`, decision.issues);
    }
    this.store.setExtensionActivation(extensionId, "enabled");
    this.record(extensionId, "enable", "allow", "enabled", `${extensionId}@${existing.version} enabled; no runtime capability granted by activation`, at);
    return {
      ok: true,
      entry: { ...existing, activation: "enabled", compatibility: decision },
      decision,
      message: `${extensionId}@${existing.version} enabled`,
      installed: [],
    };
  }

  /** Explicit group action. Never activates a server, plugin or unreviewed dependency. */
  enableKnowledgeBundle(extensionId: string): CatalogueOperationResult {
    const root = this.store.getExtension(extensionId);
    if (root?.type !== "knowledge-pack") return rejection("dependency-failed", "Select an installed knowledge pack.");
    const pending = [extensionId];
    const members = new Map<string, ExtensionLockEntry>();
    for (const id of pending) {
      if (members.has(id)) continue;
      const member = this.store.getExtension(id);
      if (!member || (member.type !== "skill" && member.type !== "knowledge-pack")) {
        return rejection("dependency-failed", `${id} is not an installed reference extension`);
      }
      if (this.reviewStatus(id)?.status !== "approved" || this.evaluate(member, this.now()).status !== "compatible") {
        return rejection("dependency-failed", `${id} requires current approval, verified content and compatibility`);
      }
      members.set(id, member);
      pending.push(...member.manifest.dependencies.map((dep) => dep.extensionId));
    }
    const changed: string[] = [];
    for (const [id, member] of members) {
      if (member.activation === "enabled") continue;
      const result = this.enable(id);
      if (!result.ok) {
        for (const prior of changed.reverse()) this.disable(prior);
        return result;
      }
      changed.push(id);
    }
    return {
      ok: true, entry: this.store.getExtension(extensionId), decision: root.compatibility, installed: [],
      message: `${members.size} reference extensions enabled (${changed.length} changed). Dependencies remain independently managed.`,
    };
  }

  disable(extensionId: string): CatalogueOperationResult {
    const at = this.now();
    const existing = this.store.getExtension(extensionId);
    if (existing === null) {
      return rejection("not-installed", `${extensionId} is not installed`);
    }
    this.store.setExtensionActivation(extensionId, "disabled");
    this.record(extensionId, "disable", "allow", "disabled", `${extensionId}@${existing.version} disabled`, at);
    return { ok: true, entry: { ...existing, activation: "disabled" }, decision: null, message: `${extensionId} disabled`, installed: [] };
  }

  /** Removal is refused while another installed extension depends on this one. */
  remove(extensionId: string): CatalogueOperationResult {
    const at = this.now();
    const existing = this.store.getExtension(extensionId);
    if (existing === null) {
      return rejection("not-installed", `${extensionId} is not installed`);
    }
    const dependents = this.store
      .listExtensions()
      .filter((entry) => entry.manifest.dependencies.some((dependency) => dependency.extensionId === extensionId))
      .map((entry) => entry.extensionId);
    if (dependents.length > 0) {
      this.record(extensionId, "remove", "deny", "has-dependents", `required by ${dependents.join(", ")}`, at);
      return rejection("has-dependents", `${extensionId} is required by ${dependents.join(", ")}`);
    }
    this.store.deleteExtension(extensionId);
    this.record(extensionId, "remove", "allow", "removed", `${extensionId}@${existing.version} removed`, at);
    return { ok: true, entry: null, decision: null, message: `${extensionId} removed`, installed: [] };
  }

  /** Re-installs from the available source. Updates are explicit; nothing is fetched from the network. */
  update(extensionId: string): CatalogueOperationResult {
    const existing = this.store.getExtension(extensionId);
    if (existing === null) {
      return rejection("not-installed", `${extensionId} is not installed`);
    }
    return this.install(extensionId);
  }

  private evaluate(entry: ExtensionLockEntry, at: string): ExtensionCompatibilityDecision {
    const integrity = verifyExtensionIntegrity(entry.contentRoot, entry.manifest);
    const others = this.store.listExtensions().filter((other) => other.extensionId !== entry.extensionId);
    const review = resolveEffectiveReview(entry.manifest, entry.manifestHash, this.store.getExtensionReview(entry.extensionId));
    return evaluateExtensionCompatibility({
      manifest: entry.manifest,
      host: this.host,
      installed: others,
      integrityIssues: integrity.issues,
      duplicateIdentity: false,
      effectiveReview: review.status,
      checkedAt: at,
    });
  }

  private record(extensionId: string, action: ExtensionEventAction, decision: "allow" | "deny", reasonCode: string, reason: string, at: string): void {
    this.store.recordExtensionEvent({ extensionId, action, decision, reasonCode, reason, recordedAt: at });
  }
}

function describeIssues(issues: readonly ExtensionCompatibilityIssue[]): string {
  return issues.map((entry) => `${entry.code}: ${entry.message}`).join("; ");
}

function shortHash(hash: string): string {
  return hash.replace(/^sha256:/, "").slice(0, 12);
}

/** Built-in extension source roots, relative to the repository root. */
export const BUILT_IN_EXTENSION_SOURCE_ROOTS: readonly string[] = [
  "knowledge/native",
  "knowledge/reviewed",
  "knowledge/packs",
  "knowledge/plugins",
  "knowledge/mcp",
];

/** Operator extensions live next to the runtime database (`.odyssey/extensions` by default). */
export const OPERATOR_EXTENSION_ROOT = "extensions";

export interface ExtensionSourceRootOptions {
  /** Repository root holding `knowledge/`. Defaults to the current working directory. */
  readonly repositoryRoot?: string;
  /** Runtime directory (parent of the database). Operator extensions are read from `<runtimeDir>/extensions`. */
  readonly runtimeDirectory?: string | null;
}

export function resolveExtensionSourceRoots(options: ExtensionSourceRootOptions = {}): readonly string[] {
  const repositoryRoot = options.repositoryRoot ?? process.cwd();
  const roots = BUILT_IN_EXTENSION_SOURCE_ROOTS.map((root) => join(repositoryRoot, root));
  if (options.runtimeDirectory) {
    roots.push(join(options.runtimeDirectory, OPERATOR_EXTENSION_ROOT));
  }
  return roots;
}

export function createExtensionCatalogue(
  options: Omit<ExtensionCatalogueOptions, "host" | "sourceRoots"> & {
    host?: HostEnvironment;
    sourceRoots?: readonly string[];
  },
): ExtensionCatalogue {
  return new ExtensionCatalogue({
    store: options.store,
    host: options.host ?? currentHostEnvironment(),
    sourceRoots: options.sourceRoots ?? resolveExtensionSourceRoots(),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
}

function extractDeclaredId(contentRoot: string): string | null {
  try {
    const text = readFileSync(join(contentRoot, EXTENSION_MANIFEST_FILENAME), "utf8");
    const parsed = JSON.parse(text) as { extensionId?: unknown };
    return typeof parsed.extensionId === "string" ? parsed.extensionId : null;
  } catch {
    return null;
  }
}
