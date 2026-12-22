/**
 * Version-pinned remote informational synchronization (M3.2B-3) — execution.
 *
 * Files are fetched one by one over a host that CHANDRA authorizes for the
 * dedicated `knowledge.sync-remote` capability and `knowledgeSyncEgress` policy
 * (never `network.fetch` or `package.install`, which stay forbidden), into a
 * staging directory, verified against the pin, and only then installed through the
 * ordinary catalogue as OPERATOR-SUPPLIED content: the upstream review status is
 * discarded, so the package installs disabled and pending an explicit operator
 * review. Any failure leaves the previously working package untouched; a failed
 * in-place update restores the backup taken before any file was replaced.
 * Nothing downloaded is ever executed.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { AuditRecord, ExtensionLockEntry, ExtensionManifest, Sha256Digest } from "../contracts/index.ts";
import { sha256Digest } from "../contracts/index.ts";
import type { ChandraSupervisor } from "../chandra/index.ts";
import { KNOWLEDGE_SYNC_CAPABILITY, KNOWLEDGE_SYNC_DATA_CLASS } from "../chandra/policy.ts";
import { OPERATOR_EXTENSION_ROOT, type CatalogueOperationResult } from "./catalogue.ts";
import { canonicalManifestHash, isValidExtensionPath, parseExtensionManifestText } from "./manifest.ts";
import { findExcludedExtension } from "./reviewed-sources.ts";
import { REMOTE_MANIFEST_FILENAME, type RemotePin } from "./remote-pin.ts";
import { compareSemver, evaluateExtensionCompatibility, type HostEnvironment } from "./verify.ts";

/** At most this many bytes are read for one file before the request is aborted. */
export const MAX_REMOTE_RESPONSE_BYTES = 2_097_152;
/** Default per-request timeout in milliseconds. */
export const DEFAULT_REMOTE_TIMEOUT_MS = 15_000;
export const REMOTE_SYNC_METHOD = "odyssey-remote-informational-sync-pinned-v1";
/** Staging and backup directory under the runtime directory; never scanned as an extension source root. */
export const REMOTE_SYNC_STAGING_DIRECTORY = ".remote-sync";

export type RemoteSyncStage = "pin-validated" | "authorized" | "staged" | "verified" | "installed" | "failed";

export type RemoteSyncFailureCode =
  | "invalid-pin"
  | "excluded-by-review"
  | "capability-denied"
  | "egress-denied"
  | "network-error"
  | "http-error"
  | "response-too-large"
  | "file-too-large"
  | "hash-mismatch"
  | "size-mismatch"
  | "unsafe-path"
  | "manifest-invalid"
  | "manifest-identity-mismatch"
  | "licence-mismatch"
  | "type-not-syncable"
  | "incomplete-pin"
  | "downgrade"
  | "incompatible"
  | "staging-failed"
  | "audit-not-persisted";

export interface RemoteSyncedFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: Sha256Digest;
}

export interface RemoteSyncReport {
  readonly method: string;
  readonly ok: boolean;
  readonly extensionId: string;
  readonly revision: string;
  /** Version declared by the verified upstream manifest; null when no manifest was verified. */
  readonly version: string | null;
  readonly stage: RemoteSyncStage;
  readonly files: readonly RemoteSyncedFile[];
  readonly failure: { readonly code: RemoteSyncFailureCode; readonly message: string } | null;
  /** True when a previously installed package was kept or restored untouched. */
  readonly previousPreserved: boolean;
  readonly activation: "enabled" | "disabled" | "not-installed";
  /** Effective review status of the installed package after the synchronization. */
  readonly reviewStatus: string | null;
  /** Outcome of the catalogue registration that makes the package installable; null when it was not reached. */
  readonly catalogue: { readonly ok: true; readonly message: string } | { readonly ok: false; readonly code: string; readonly message: string } | null;
  /** Whether the pinned revision is part of the base URL. Content is always bound by the pinned hashes. */
  readonly revisionInUrl: boolean;
  readonly note: string;
}

/** The transport used for downloads; injectable so tests never touch the network. */
export type RemoteFetch = (input: {
  readonly url: string;
  readonly maxBytes: number;
  readonly timeoutMs: number;
}) => Promise<{ readonly ok: true; readonly status: number; readonly body: Uint8Array } | { readonly ok: false; readonly error: string }>;

export interface RemoteSyncStorePort {
  getExtension(extensionId: string): ExtensionLockEntry | null;
  listExtensions(): readonly ExtensionLockEntry[];
  getExtensionReview(extensionId: string): { readonly manifestHash: string; readonly decision: "approved" | "rejected" } | null;
  recordAudit(audit: AuditRecord): unknown;
  recordExtensionEvent(event: {
    readonly extensionId: string | null;
    readonly action: "install" | "update" | "reject";
    readonly decision: "allow" | "deny";
    readonly reasonCode: string;
    readonly reason: string;
    readonly recordedAt: string;
  }): unknown;
}

export interface RemoteSyncInput {
  readonly supervisor: ChandraSupervisor;
  readonly missionId: string;
  readonly pin: RemotePin;
  /** Packages are staged under `<runtimeDirectory>/.remote-sync` and installed under `<runtimeDirectory>/extensions/<extensionId>`. */
  readonly runtimeDirectory: string;
  readonly store: RemoteSyncStorePort;
  readonly fetch: RemoteFetch;
  readonly host: HostEnvironment;
  /**
   * Registers the placed package in the ordinary catalogue (lock entry, events).
   * Called only after every check passed; when it refuses, the previously
   * installed package is restored.
   */
  readonly install: (extensionId: string, options: { readonly allowDowngrade: boolean }) => CatalogueOperationResult;
  /** Explicitly allow a pinned version older than the installed one. */
  readonly allowDowngrade?: boolean;
  readonly now?: () => string;
  readonly timeoutMs?: number;
}

/** Pinned package types this synchronizer admits: informational content only. */
export const SYNCABLE_EXTENSION_TYPES: readonly ExtensionManifest["type"][] = ["skill", "knowledge-pack"];

const REVIEW_PENDING: ExtensionManifest["review"] = {
  status: "pending",
  reviewedAt: "",
  reviewer: "",
  summary: "Downloaded by version-pinned remote synchronization; awaiting explicit operator review.",
  limitations: ["Upstream review claims are discarded by the synchronization; nothing is enabled automatically."],
};

const PRE_GATE_DENIAL_REASON_CODES: ReadonlySet<string> = new Set(["capability-forbidden", "unknown-or-unauthorized-capability"]);

/**
 * Downloads one file with bounded size and time. Redirects are refused so a pinned
 * URL cannot be redirected to an unapproved host; credentials are never sent.
 */
export function createDefaultRemoteFetch(fetchImpl: typeof fetch = fetch): RemoteFetch {
  return async ({ url, maxBytes, timeoutMs }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
        credentials: "omit",
        headers: { accept: "application/octet-stream, text/plain, application/json" },
      });
      if (response.status !== 200) return { ok: true, status: response.status, body: new Uint8Array() };
      const declared = response.headers.get("content-length");
      if (declared !== null && Number(declared) > maxBytes) return { ok: false, error: "response-too-large" };
      const body = new Uint8Array(await response.arrayBuffer());
      if (body.byteLength > maxBytes) return { ok: false, error: "response-too-large" };
      return { ok: true, status: response.status, body };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.name : "unknown error" };
    } finally {
      clearTimeout(timer);
    }
  };
}

function removePath(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // Best effort cleanup; the report states the outcome.
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function remoteUrl(pin: RemotePin, path: string): string {
  return `${pin.baseUrl.replace(/\/+$/, "")}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

function reviewLabel(entry: ExtensionLockEntry, store: RemoteSyncStorePort): string {
  const latest = store.getExtensionReview(entry.extensionId);
  return latest !== null && latest.manifestHash === entry.manifestHash ? latest.decision : "pending";
}

function catalogueFailureCode(code: string): RemoteSyncFailureCode {
  if (code === "review-excluded") return "excluded-by-review";
  if (code === "downgrade") return "downgrade";
  return "incompatible";
}

/** Lists every regular file below a directory as a forward-slash relative path. */
export function listRelativeFiles(root: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listRelativeFiles(join(root, entry.name), relative));
    else out.push(relative);
  }
  return out;
}

/**
 * Runs one synchronization. Never throws for a rejected synchronization: the
 * report states the stage reached and the failure. An installed package of the
 * same extension id is preserved unless every check passed and the installation
 * completed; when the installation or its catalogue registration fails the
 * previous package directory is restored from its backup.
 */
export async function syncRemoteExtension(input: RemoteSyncInput): Promise<RemoteSyncReport> {
  const now = input.now ?? (() => new Date().toISOString());
  const timeoutMs = input.timeoutMs ?? DEFAULT_REMOTE_TIMEOUT_MS;
  const allowDowngrade = input.allowDowngrade ?? false;
  const pin = input.pin;
  const stagingRoot = join(input.runtimeDirectory, REMOTE_SYNC_STAGING_DIRECTORY);
  const stagedDir = join(stagingRoot, pin.extensionId);
  const packageDir = join(input.runtimeDirectory, OPERATOR_EXTENSION_ROOT, pin.extensionId);
  const installedBefore = input.store.getExtension(pin.extensionId);
  const synced: RemoteSyncedFile[] = [];
  let stage: RemoteSyncStage = "pin-validated";
  let version: string | null = null;
  let catalogue: RemoteSyncReport["catalogue"] = null;
  let restored = false;

  /** Removes an empty staging root; a preserved backup keeps it in place. */
  const pruneStagingRoot = (): void => {
    try {
      if (existsSync(stagingRoot) && readdirSync(stagingRoot).length === 0) rmSync(stagingRoot, { recursive: true, force: true });
    } catch {
      // An empty leftover directory is harmless.
    }
  };

  const finish = (failure: { code: RemoteSyncFailureCode; message: string } | null, extra: Partial<RemoteSyncReport> = {}): RemoteSyncReport => {
    const installed = input.store.getExtension(pin.extensionId);
    const pending = installed === null || reviewLabel(installed, input.store) === "pending";
    pruneStagingRoot();
    return {
      method: REMOTE_SYNC_METHOD,
      ok: failure === null,
      extensionId: pin.extensionId,
      revision: pin.revision,
      version,
      stage: failure === null ? stage : "failed",
      files: synced,
      failure,
      previousPreserved: failure !== null && installedBefore !== null,
      activation: installed === null ? "not-installed" : installed.activation,
      reviewStatus: installed === null ? null : reviewLabel(installed, input.store),
      catalogue,
      revisionInUrl: pin.baseUrl.includes(pin.revision),
      note:
        failure !== null
          ? restored
            ? "The previously installed package was restored and remains in use."
            : "The previously installed package, if any, was not modified."
          : installed === null
            ? "Package verified and placed in the operator extension root; the catalogue did not register it."
            : pending
              ? "Installed as operator-supplied content: disabled and pending an explicit operator review before it can be enabled. Nothing was executed."
              : "Installed as operator-supplied content; the existing operator review of this exact manifest remains valid. Nothing was executed.",
      ...extra,
    };
  };

  const recordEvent = (action: "install" | "update" | "reject", decision: "allow" | "deny", reasonCode: string, reason: string): void => {
    input.store.recordExtensionEvent({ extensionId: pin.extensionId, action, decision, reasonCode, reason, recordedAt: now() });
  };

  /** Ends a rejected synchronization: nothing stays staged and the decision is recorded. */
  const abort = (code: RemoteSyncFailureCode, message: string): RemoteSyncReport => {
    removePath(stagedDir);
    recordEvent("reject", "deny", code, `${pin.extensionId}@${pin.revision.slice(0, 12)}: ${message}`);
    return finish({ code, message });
  };

  // 0. The reviewed-source register is checked before anything is requested.
  const exclusion = findExcludedExtension(pin.extensionId);
  if (exclusion !== null) {
    return abort("excluded-by-review", `${pin.extensionId} is excluded by reviewed sources and cannot be synchronized`);
  }

  // 1. Authorization: the dedicated capability and its own egress policy. Every
  //    file request is authorized individually so that each download is an
  //    audited decision; nothing is fetched from a host the pin does not name.
  const authorize = (url: string): { allowed: boolean; reasonCode: string; reason: string; notPersisted: boolean } => {
    const capabilityDecision = input.supervisor.authorizeCapability({
      missionId: input.missionId,
      runId: null,
      capability: KNOWLEDGE_SYNC_CAPABILITY,
      now: now(),
    });
    // An authorization decision that cannot be persisted stops the
    // synchronization before anything is requested: a download without its
    // audit record is not an auditable update decision.
    const persist = (audit: AuditRecord): boolean => {
      try {
        input.store.recordAudit(audit);
        return true;
      } catch {
        return false;
      }
    };
    if (!persist(capabilityDecision.audit)) {
      return { allowed: false, reasonCode: "", reason: "audit", notPersisted: true };
    }
    if (!capabilityDecision.allowed) {
      return { allowed: false, reasonCode: capabilityDecision.reasonCode, reason: capabilityDecision.reason, notPersisted: false };
    }
    const egress = input.supervisor.authorizeProviderEgress({
      missionId: input.missionId,
      runId: null,
      endpoint: url,
      dataClass: KNOWLEDGE_SYNC_DATA_CLASS,
      // A package download names no model; the audit records the empty string.
      model: "",
      now: now(),
      capability: KNOWLEDGE_SYNC_CAPABILITY,
    });
    if (!persist(egress.audit)) {
      return { allowed: false, reasonCode: "", reason: "audit", notPersisted: true };
    }
    return { allowed: egress.allowed, reasonCode: egress.reasonCode, reason: egress.reason, notPersisted: false };
  };

  // 2. Staging: download every pinned file into a fresh directory.
  let stagingReady = false;
  for (const file of pin.files) {
    const url = remoteUrl(pin, file.path);
    const decision = authorize(url);
    if (decision.notPersisted) {
      return abort("audit-not-persisted", `the authorization decision for ${url} could not be persisted; nothing was requested`);
    }
    if (!decision.allowed) {
      return abort(PRE_GATE_DENIAL_REASON_CODES.has(decision.reasonCode) ? "capability-denied" : "egress-denied", decision.reason);
    }
    stage = "authorized";
    const target = join(stagedDir, file.path);
    if (!isValidExtensionPath(file.path) || !target.startsWith(stagedDir)) {
      return abort("unsafe-path", `${file.path} is not a safe path inside the package`);
    }
    if (!stagingReady) {
      try {
        removePath(stagedDir);
        mkdirSync(stagedDir, { recursive: true });
        stagingReady = true;
      } catch (error) {
        return abort("staging-failed", `cannot create the staging directory: ${errorText(error)}`);
      }
    }
    if (file.bytes > MAX_REMOTE_RESPONSE_BYTES) {
      return abort("file-too-large", `${file.path} is pinned at ${file.bytes} bytes, above the ${MAX_REMOTE_RESPONSE_BYTES}-byte bound`);
    }
    const fetched = await input.fetch({ url, maxBytes: file.bytes > 0 ? file.bytes : MAX_REMOTE_RESPONSE_BYTES, timeoutMs });
    if (!fetched.ok) {
      return abort(fetched.error === "response-too-large" ? "response-too-large" : "network-error", `${file.path}: ${fetched.error}`);
    }
    if (fetched.status !== 200) {
      return abort("http-error", `${file.path}: HTTP ${fetched.status}`);
    }
    if (fetched.body.byteLength !== file.bytes) {
      return abort("size-mismatch", `${file.path}: expected ${file.bytes} bytes, received ${fetched.body.byteLength}`);
    }
    const digest = sha256Digest(fetched.body);
    if (digest !== `sha256:${file.sha256}`) {
      return abort("hash-mismatch", `${file.path}: SHA-256 ${digest} does not match the pin`);
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, fetched.body);
    synced.push({ path: file.path, bytes: file.bytes, sha256: digest });
  }
  stage = "staged";

  // 3. Verification of the package as a whole: exactly the pinned files exist,
  //    nothing else; the manifest parses, agrees with the pin and describes
  //    informational content only.
  const pinned = new Set(pin.files.map((file) => file.path));
  const untracked = listRelativeFiles(stagedDir).filter((path) => !pinned.has(path));
  if (untracked.length > 0) {
    return abort("unsafe-path", `unexpected files in the staged package: ${untracked.join(", ")}`);
  }
  const manifestResult = parseExtensionManifestText(readFileSync(join(stagedDir, REMOTE_MANIFEST_FILENAME), "utf8"));
  if (!manifestResult.ok) {
    return abort("manifest-invalid", `manifest.json is invalid: ${manifestResult.issues.map((issue) => issue.message).join("; ")}`);
  }
  const upstream = manifestResult.manifest;
  if (upstream.extensionId !== pin.extensionId) {
    return abort("manifest-identity-mismatch", `manifest declares ${upstream.extensionId}; the pin names ${pin.extensionId}`);
  }
  if (!SYNCABLE_EXTENSION_TYPES.includes(upstream.type)) {
    return abort("type-not-syncable", `type "${upstream.type}" is not informational content and cannot be synchronized`);
  }
  if (upstream.source.licence.spdx !== pin.licence) {
    return abort("licence-mismatch", `manifest declares licence ${upstream.source.licence.spdx}; the pin requires ${pin.licence}`);
  }
  if (upstream.execution !== "none") {
    return abort("type-not-syncable", `execution mode "${upstream.execution}" is not informational content`);
  }
  const notPinned = upstream.files.filter((file) => !pinned.has(file.path)).map((file) => file.path);
  if (notPinned.length > 0) {
    return abort("incomplete-pin", `the pin does not list every file of the package inventory: ${notPinned.join(", ")}`);
  }
  if (installedBefore !== null && compareSemver(upstream.version, installedBefore.version) < 0 && !allowDowngrade) {
    return abort(
      "downgrade",
      `version ${upstream.version} is older than the installed ${installedBefore.version}; an older revision is installed only when a downgrade is explicitly allowed`,
    );
  }
  stage = "verified";
  version = upstream.version;

  // 4. Installation: the upstream review is discarded. The package is written as
  //    operator-supplied content whose inventory is exactly the pinned files minus
  //    the manifest itself, with the pinned revision and URL as its provenance.
  const others = input.store.listExtensions().filter((entry) => entry.extensionId !== pin.extensionId);
  const installedManifest: ExtensionManifest = {
    ...upstream,
    source: {
      kind: "operator",
      repository: `${new URL(pin.baseUrl).host}/${pin.extensionId}`,
      url: pin.baseUrl,
      revision: pin.revision,
      licence: upstream.source.licence,
    },
    files: synced
      .filter((file) => file.path !== REMOTE_MANIFEST_FILENAME)
      .map((file) => ({ path: file.path, sha256: file.sha256, bytes: file.bytes })),
    review: REVIEW_PENDING,
  };
  const installedManifestText = `${JSON.stringify(installedManifest, null, 2)}\n`;
  const rewritten = parseExtensionManifestText(installedManifestText);
  if (!rewritten.ok) {
    return abort("manifest-invalid", `the operator manifest derived from the package is invalid: ${rewritten.issues.map((issue) => issue.message).join("; ")}`);
  }
  const compatibility = evaluateExtensionCompatibility({
    manifest: installedManifest,
    host: input.host,
    installed: others,
    effectiveReview: "pending",
    checkedAt: now(),
  });
  const blocking = compatibility.issues.filter((issue) => issue.code !== "review-not-approved" && issue.code !== "review-rejected");
  if (compatibility.status === "incompatible" && blocking.length > 0) {
    return abort("incompatible", blocking.map((issue) => `${issue.code}: ${issue.message}`).join("; "));
  }
  writeFileSync(join(stagedDir, REMOTE_MANIFEST_FILENAME), installedManifestText);
  const manifestHash = canonicalManifestHash(rewritten.manifest);

  // The previously working package is backed up (outside the extension source
  // roots, so it is never listed as a duplicate) before anything is replaced, and
  // restored when the installation or its catalogue registration fails.
  const backupDir = join(stagingRoot, `${pin.extensionId}.backup-${Date.now()}`);
  let backedUp = false;
  try {
    if (existsSync(packageDir)) {
      renameSync(packageDir, backupDir);
      backedUp = true;
    }
    mkdirSync(join(input.runtimeDirectory, OPERATOR_EXTENSION_ROOT), { recursive: true });
    renameSync(stagedDir, packageDir);
  } catch (error) {
    let keepNote = "The previously installed package, if any, was not modified.";
    if (backedUp) {
      try {
        renameSync(backupDir, packageDir);
        restored = true;
        keepNote = "The previously installed package was restored and remains in use.";
      } catch (restoreError) {
        keepNote = `The previously installed package could not be restored automatically (${errorText(restoreError)}); it is preserved unchanged at ${backupDir}.`;
        removePath(stagedDir);
        recordEvent("reject", "deny", "staging-failed", `${pin.extensionId}@${pin.revision.slice(0, 12)}: installation failed (${errorText(error)}); ${keepNote}`);
        return finish({ code: "staging-failed", message: `installation failed: ${errorText(error)}` }, { note: keepNote });
      }
    }
    removePath(backupDir);
    removePath(stagedDir);
    recordEvent("reject", "deny", "staging-failed", `${pin.extensionId}@${pin.revision.slice(0, 12)}: installation failed (${errorText(error)}); ${keepNote}`);
    return finish({ code: "staging-failed", message: `installation failed: ${errorText(error)}` }, { note: keepNote });
  }
  stage = "installed";

  // 5. Registration: the ordinary catalogue records the lock entry. A refusal
  //    rolls the placement back.
  const result = input.install(pin.extensionId, { allowDowngrade });
  catalogue = result.ok ? { ok: true, message: result.message } : { ok: false, code: result.code, message: result.message };
  if (!result.ok) {
    let keepNote: string;
    try {
      removePath(packageDir);
      if (backedUp) {
        renameSync(backupDir, packageDir);
        restored = true;
        keepNote = "The previously installed package was restored and remains in use.";
      } else {
        keepNote = "The downloaded package was removed again; nothing is installed.";
      }
    } catch (rollbackError) {
      keepNote = backedUp
        ? `The previously installed package is preserved unchanged at ${backupDir} (${errorText(rollbackError)}).`
        : `The downloaded package could not be removed (${errorText(rollbackError)}); it is not registered in the catalogue and therefore not in use.`;
    }
    removePath(backupDir);
    removePath(stagedDir);
    recordEvent("reject", "deny", result.code, `${pin.extensionId}@${pin.revision.slice(0, 12)}: the catalogue refused the synchronized package (${result.code}): ${result.message}; ${keepNote}`);
    return finish({ code: catalogueFailureCode(result.code), message: `the catalogue refused the synchronized package (${result.code}): ${result.message}` }, { note: keepNote });
  }
  removePath(backupDir);

  const registered = input.store.getExtension(pin.extensionId);
  const unchanged = registered !== null && reviewLabel(registered, input.store) !== "pending";
  recordEvent(
    installedBefore === null ? "install" : "update",
    "allow",
    unchanged ? "remote-sync-reviewed-content" : "remote-sync-pending-review",
    `${pin.extensionId}@${upstream.version} from ${new URL(pin.baseUrl).host}@${pin.revision.slice(0, 12)}; ${synced.length} file(s) verified; manifest ${manifestHash.replace(/^sha256:/, "").slice(0, 12)}; ${unchanged ? "content matches a manifest that already carries an operator review" : "installed disabled, pending operator review"}`,
  );
  return finish(null);
}
