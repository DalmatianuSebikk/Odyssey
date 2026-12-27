/**
 * Odyssey self-update & non-intrusive 24h update check.
 *
 * Security & offline-first invariants:
 * - Never downloads or executes remote code automatically; startup checks are
 *   advisory-only (at most one concise notice line) and cached for 24h.
 * - Startup check is skipped in mock/offline mode, CI, test harnesses, or when
 *   `ODYSSEY_NO_UPDATE_CHECK=1` / `--no-update-check` is set.
 * - Git-checkout updates refuse dirty working trees and use strictly `--ff-only`.
 * - Managed (`install.sh`) updates delegate atomically to `manage/install.sh`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const DEFAULT_UPDATE_REPO = "https://github.com/DalmatianuSebikk/Odyssey.git";
export const DEFAULT_UPDATE_REF = "main";
export const UPDATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const REMOTE_TIMEOUT_MS = 3_000;

export type InstallKind = "managed" | "git-checkout" | "standalone";

export interface InstallContext {
  readonly kind: InstallKind;
  readonly rootDir: string;
  readonly repoUrl: string;
  readonly ref: string;
  readonly localCommit: string | null;
  readonly localVersion: string | null;
  readonly manageScript: string | null;
  readonly dirty: boolean;
}

export interface UpdateCheckResult {
  readonly status: "up-to-date" | "update-available" | "unknown" | "offline";
  readonly installKind: InstallKind;
  readonly repoUrl: string;
  readonly ref: string;
  readonly localCommit: string | null;
  readonly remoteCommit: string | null;
  readonly localVersion: string | null;
  readonly cached: boolean;
  readonly checkedAt: string;
  readonly error: string | null;
}

export interface UpdateRunResult {
  readonly ok: boolean;
  readonly action: "checked" | "updated" | "up-to-date" | "blocked" | "manual" | "failed";
  readonly installKind: InstallKind;
  readonly beforeCommit: string | null;
  readonly afterCommit: string | null;
  readonly dockerfileChanged: boolean;
  readonly message: string;
  readonly check?: UpdateCheckResult;
}

interface UpdateCacheFile {
  readonly checkedAt: string;
  readonly repoUrl: string;
  readonly ref: string;
  readonly remoteCommit: string | null;
}

function shortSha(sha: string | null): string {
  return sha ? sha.slice(0, 7) : "unknown";
}

function unquoteShellValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/'\\''/g, "'");
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseInstallMeta(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(filePath)) return out;
  try {
    const content = readFileSync(filePath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m && m[1]) out[m[1]] = unquoteShellValue(m[2] ?? "");
    }
  } catch {
    // Ignore unreadable metadata.
  }
  return out;
}

function readPackageVersion(dir: string): string | null {
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : null;
  } catch {
    return null;
  }
}

function runSyncCommand(cmd: string[], cwd?: string): { ok: boolean; stdout: string; stderr: string } {
  try {
    const proc = Bun.spawnSync({
      cmd,
      ...(cwd ? { cwd } : {}),
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = new TextDecoder().decode(proc.stdout).trim();
    const stderr = new TextDecoder().decode(proc.stderr).trim();
    return { ok: proc.exitCode === 0, stdout, stderr };
  } catch (error) {
    return { ok: false, stdout: "", stderr: error instanceof Error ? error.message : String(error) };
  }
}

function extractGitHubOwnerRepo(repoUrl: string): { owner: string; repo: string } | null {
  const httpsMatch = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i.exec(repoUrl.trim());
  if (httpsMatch && httpsMatch[1] && httpsMatch[2]) {
    return { owner: httpsMatch[1], repo: httpsMatch[2] };
  }
  const sshMatch = /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(repoUrl.trim());
  if (sshMatch && sshMatch[1] && sshMatch[2]) {
    return { owner: sshMatch[1], repo: sshMatch[2] };
  }
  return null;
}

export function detectInstallContext(options?: {
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  readonly repoOverride?: string;
  readonly refOverride?: string;
}): InstallContext {
  const cwd = resolve(options?.cwd ?? process.cwd());
  const env = options?.env ?? process.env;

  const candidates = [
    env["ODYSSEY_INSTALL_HOME"] ? resolve(env["ODYSSEY_INSTALL_HOME"]) : null,
    cwd,
    resolve(join(homedir(), ".local", "share", "odyssey")),
  ].filter((x): x is string => Boolean(x));

  for (const dir of candidates) {
    const metaPath = join(dir, "install-meta.env");
    const manageScript = join(dir, "manage", "install.sh");
    if (existsSync(metaPath) && existsSync(manageScript)) {
      const meta = parseInstallMeta(metaPath);
      const repoUrl = options?.repoOverride || meta["SAVED_REPO"] || DEFAULT_UPDATE_REPO;
      const ref = options?.refOverride || meta["SAVED_REF"] || DEFAULT_UPDATE_REF;
      const localCommit = meta["SAVED_COMMIT"] && /^[0-9a-f]{7,40}$/i.test(meta["SAVED_COMMIT"]) ? meta["SAVED_COMMIT"] : null;
      return {
        kind: "managed",
        rootDir: dir,
        repoUrl,
        ref,
        localCommit,
        localVersion: meta["ODYSSEY_VERSION"] || readPackageVersion(dir),
        manageScript,
        dirty: false,
      };
    }
  }

  const top = runSyncCommand(["git", "rev-parse", "--show-toplevel"], cwd);
  if (top.ok && top.stdout) {
    const gitRoot = resolve(top.stdout);
    const head = runSyncCommand(["git", "rev-parse", "HEAD"], gitRoot);
    const branch = runSyncCommand(["git", "rev-parse", "--abbrev-ref", "HEAD"], gitRoot);
    const remote = runSyncCommand(["git", "remote", "get-url", "origin"], gitRoot);
    const status = runSyncCommand(["git", "status", "--porcelain"], gitRoot);
    const detectedRef = branch.ok && branch.stdout && branch.stdout !== "HEAD" ? branch.stdout : DEFAULT_UPDATE_REF;
    return {
      kind: "git-checkout",
      rootDir: gitRoot,
      repoUrl: options?.repoOverride || (remote.ok && remote.stdout ? remote.stdout : DEFAULT_UPDATE_REPO),
      ref: options?.refOverride || detectedRef,
      localCommit: head.ok && /^[0-9a-f]{7,40}$/i.test(head.stdout) ? head.stdout : null,
      localVersion: readPackageVersion(gitRoot),
      manageScript: null,
      dirty: status.ok && status.stdout.length > 0,
    };
  }

  return {
    kind: "standalone",
    rootDir: cwd,
    repoUrl: options?.repoOverride || DEFAULT_UPDATE_REPO,
    ref: options?.refOverride || DEFAULT_UPDATE_REF,
    localCommit: null,
    localVersion: readPackageVersion(cwd),
    manageScript: null,
    dirty: false,
  };
}

export async function fetchRemoteHeadCommit(
  repoUrl: string,
  ref: string,
  options?: { readonly timeoutMs?: number; readonly fetchImpl?: typeof fetch },
): Promise<{ readonly commit: string | null; readonly error: string | null }> {
  const timeoutMs = options?.timeoutMs ?? REMOTE_TIMEOUT_MS;

  // 1. Prefer git ls-remote (works for any git URL, local bare remotes, and avoids GitHub API rate limits).
  const lsRemote = runSyncCommand([
    "git",
    "-c",
    "credential.helper=",
    "-c",
    "core.askPass=",
    "ls-remote",
    "--heads",
    "--tags",
    repoUrl,
    `refs/heads/${ref}`,
    `refs/tags/${ref}`,
  ]);
  if (lsRemote.ok && lsRemote.stdout) {
    const firstLine = lsRemote.stdout.split(/\r?\n/)[0] ?? "";
    const sha = firstLine.split(/\s+/)[0] ?? "";
    if (/^[0-9a-f]{7,40}$/i.test(sha)) {
      return { commit: sha, error: null };
    }
  }

  // 2. Fallback to GitHub REST API commit SHA endpoint when git is unavailable or fails.
  const gh = extractGitHubOwnerRepo(repoUrl);
  if (!gh) {
    return { commit: null, error: lsRemote.stderr || "Unable to reach remote repository." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const doFetch = options?.fetchImpl ?? fetch;
    const response = await doFetch(
      `https://api.github.com/repos/${gh.owner}/${gh.repo}/commits/${encodeURIComponent(ref)}`,
      {
        headers: {
          Accept: "application/vnd.github.sha",
          "User-Agent": "odyssey-update-check",
        },
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      return { commit: null, error: `GitHub returned HTTP ${response.status}.` };
    }
    const sha = (await response.text()).trim();
    if (/^[0-9a-f]{7,40}$/i.test(sha)) {
      return { commit: sha, error: null };
    }
    return { commit: null, error: "Unexpected response from remote commit check." };
  } catch (error) {
    return { commit: null, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

function readUpdateCache(cachePath: string): UpdateCacheFile | null {
  if (!existsSync(cachePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as Partial<UpdateCacheFile>;
    if (
      typeof parsed.checkedAt === "string" &&
      typeof parsed.repoUrl === "string" &&
      typeof parsed.ref === "string"
    ) {
      return {
        checkedAt: parsed.checkedAt,
        repoUrl: parsed.repoUrl,
        ref: parsed.ref,
        remoteCommit: typeof parsed.remoteCommit === "string" ? parsed.remoteCommit : null,
      };
    }
  } catch {
    // Ignore corrupted cache file.
  }
  return null;
}

function writeUpdateCache(cachePath: string, data: UpdateCacheFile): void {
  try {
    mkdirSync(dirname(cachePath), { recursive: true, mode: 0o700 });
    writeFileSync(cachePath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  } catch {
    // Non-fatal: cache write failure should never block startup or CLI output.
  }
}

export async function checkForUpdates(options?: {
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  readonly repoOverride?: string;
  readonly refOverride?: string;
  readonly cachePath?: string;
  readonly cacheTtlMs?: number;
  readonly useCache?: boolean;
  readonly nowMs?: number;
  readonly fetchImpl?: typeof fetch;
}): Promise<UpdateCheckResult> {
  const ctx = detectInstallContext(options);
  const nowMs = options?.nowMs ?? Date.now();
  const checkedAt = new Date(nowMs).toISOString();
  const ttlMs = options?.cacheTtlMs ?? UPDATE_CACHE_TTL_MS;

  if (options?.useCache && options.cachePath) {
    const cached = readUpdateCache(options.cachePath);
    if (cached && cached.repoUrl === ctx.repoUrl && cached.ref === ctx.ref) {
      const age = nowMs - Date.parse(cached.checkedAt);
      if (Number.isFinite(age) && age >= 0 && age < ttlMs && cached.remoteCommit) {
        const status = !ctx.localCommit
          ? "unknown"
          : cached.remoteCommit.toLowerCase() === ctx.localCommit.toLowerCase()
            ? "up-to-date"
            : "update-available";
        return {
          status,
          installKind: ctx.kind,
          repoUrl: ctx.repoUrl,
          ref: ctx.ref,
          localCommit: ctx.localCommit,
          remoteCommit: cached.remoteCommit,
          localVersion: ctx.localVersion,
          cached: true,
          checkedAt: cached.checkedAt,
          error: null,
        };
      }
    }
  }

  const remote = await fetchRemoteHeadCommit(ctx.repoUrl, ctx.ref, {
    ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });

  if (options?.cachePath && remote.commit) {
    writeUpdateCache(options.cachePath, {
      checkedAt,
      repoUrl: ctx.repoUrl,
      ref: ctx.ref,
      remoteCommit: remote.commit,
    });
  }

  if (!remote.commit) {
    return {
      status: "offline",
      installKind: ctx.kind,
      repoUrl: ctx.repoUrl,
      ref: ctx.ref,
      localCommit: ctx.localCommit,
      remoteCommit: null,
      localVersion: ctx.localVersion,
      cached: false,
      checkedAt,
      error: remote.error,
    };
  }

  const status = !ctx.localCommit
    ? "unknown"
    : remote.commit.toLowerCase() === ctx.localCommit.toLowerCase()
      ? "up-to-date"
      : "update-available";

  return {
    status,
    installKind: ctx.kind,
    repoUrl: ctx.repoUrl,
    ref: ctx.ref,
    localCommit: ctx.localCommit,
    remoteCommit: remote.commit,
    localVersion: ctx.localVersion,
    cached: false,
    checkedAt,
    error: null,
  };
}

export function formatUpdateCheckNotice(result: UpdateCheckResult): string | null {
  if (result.status !== "update-available") return null;
  return `Update available (${shortSha(result.localCommit)} → ${shortSha(result.remoteCommit)} on ${result.ref}) — run: odyssey update`;
}

export async function maybeCheckForUpdatesOnStartup(options: {
  readonly runtimeDir: string;
  readonly onNotice: (line: string) => void;
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  readonly nowMs?: number;
  readonly fetchImpl?: typeof fetch;
}): Promise<UpdateCheckResult | null> {
  const env = options.env ?? process.env;
  if (env["ODYSSEY_NO_UPDATE_CHECK"] === "1" || env["CI"] === "true" || env["CI"] === "1") {
    return null;
  }
  const result = await checkForUpdates({
    ...(options.cwd ? { cwd: options.cwd } : {}),
    env,
    cachePath: join(options.runtimeDir, "update-check.json"),
    useCache: true,
    ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  const notice = formatUpdateCheckNotice(result);
  if (notice) options.onNotice(notice);
  return result;
}

export async function runUpdate(options?: {
  readonly checkOnly?: boolean;
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  readonly repoOverride?: string;
  readonly refOverride?: string;
  readonly skipWorker?: boolean;
  readonly cachePath?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<UpdateRunResult> {
  const ctx = detectInstallContext(options);

  if (options?.checkOnly) {
    const check = await checkForUpdates({
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(options.env ? { env: options.env } : {}),
      ...(options.repoOverride ? { repoOverride: options.repoOverride } : {}),
      ...(options.refOverride ? { refOverride: options.refOverride } : {}),
      ...(options.cachePath ? { cachePath: options.cachePath } : {}),
      useCache: false,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
    const message =
      check.status === "update-available"
        ? `Update available: ${shortSha(check.localCommit)} → ${shortSha(check.remoteCommit)} (${check.ref}). Run "odyssey update" to apply.`
        : check.status === "up-to-date"
          ? `Odyssey is up to date (${shortSha(check.localCommit)} on ${check.ref}).`
          : check.status === "offline"
            ? `Could not check for updates (${check.error ?? "offline"}).`
            : `Latest remote commit on ${check.ref} is ${shortSha(check.remoteCommit)} (local commit unknown).`;
    return {
      ok: check.status !== "offline",
      action: "checked",
      installKind: ctx.kind,
      beforeCommit: check.localCommit,
      afterCommit: check.remoteCommit,
      dockerfileChanged: false,
      message,
      check,
    };
  }

  if (ctx.kind === "managed" && ctx.manageScript) {
    const cmd = ["bash", ctx.manageScript, "update", "--prefix", ctx.rootDir];
    if (options?.repoOverride) cmd.push("--repo", options.repoOverride);
    if (options?.refOverride) cmd.push("--ref", options.refOverride);
    if (options?.skipWorker) cmd.push("--skip-worker");
    const run = runSyncCommand(cmd, ctx.rootDir);
    const updatedCtx = detectInstallContext(options);
    if (!run.ok) {
      return {
        ok: false,
        action: "failed",
        installKind: "managed",
        beforeCommit: ctx.localCommit,
        afterCommit: updatedCtx.localCommit,
        dockerfileChanged: false,
        message: run.stderr || run.stdout || "Managed update failed.",
      };
    }
    return {
      ok: true,
      action: ctx.localCommit && updatedCtx.localCommit && ctx.localCommit === updatedCtx.localCommit ? "up-to-date" : "updated",
      installKind: "managed",
      beforeCommit: ctx.localCommit,
      afterCommit: updatedCtx.localCommit,
      dockerfileChanged: false,
      message: run.stdout || `Odyssey updated (${shortSha(ctx.localCommit)} → ${shortSha(updatedCtx.localCommit)}).`,
    };
  }

  if (ctx.kind === "git-checkout") {
    if (ctx.dirty) {
      return {
        ok: false,
        action: "blocked",
        installKind: "git-checkout",
        beforeCommit: ctx.localCommit,
        afterCommit: ctx.localCommit,
        dockerfileChanged: false,
        message: "Working tree has uncommitted changes. Commit or stash your edits before running `odyssey update`.",
      };
    }
    const pull = runSyncCommand(["git", "pull", "--ff-only", "origin", ctx.ref], ctx.rootDir);
    if (!pull.ok) {
      return {
        ok: false,
        action: "failed",
        installKind: "git-checkout",
        beforeCommit: ctx.localCommit,
        afterCommit: ctx.localCommit,
        dockerfileChanged: false,
        message: pull.stderr || pull.stdout || `git pull --ff-only origin ${ctx.ref} failed.`,
      };
    }
    const after = runSyncCommand(["git", "rev-parse", "HEAD"], ctx.rootDir);
    const afterCommit = after.ok && /^[0-9a-f]{7,40}$/i.test(after.stdout) ? after.stdout : ctx.localCommit;
    if (ctx.localCommit && afterCommit && ctx.localCommit === afterCommit) {
      return {
        ok: true,
        action: "up-to-date",
        installKind: "git-checkout",
        beforeCommit: ctx.localCommit,
        afterCommit,
        dockerfileChanged: false,
        message: `Odyssey is already up to date (${shortSha(afterCommit)} on ${ctx.ref}).`,
      };
    }
    let dockerfileChanged = false;
    if (ctx.localCommit && afterCommit) {
      const diff = runSyncCommand(["git", "diff", "--name-only", ctx.localCommit, afterCommit], ctx.rootDir);
      if (diff.ok) {
        dockerfileChanged = diff.stdout.split(/\r?\n/).some((line) => line.trim() === "docker/worker/Dockerfile");
      }
    }
    const workerNote = dockerfileChanged
      ? "\nDocker worker image definition changed — run `odyssey worker setup` to refresh the container."
      : "";
    return {
      ok: true,
      action: "updated",
      installKind: "git-checkout",
      beforeCommit: ctx.localCommit,
      afterCommit,
      dockerfileChanged,
      message: `Updated Odyssey (${shortSha(ctx.localCommit)} → ${shortSha(afterCommit)} on ${ctx.ref}).${workerNote}`,
    };
  }

  return {
    ok: false,
    action: "manual",
    installKind: "standalone",
    beforeCommit: null,
    afterCommit: null,
    dockerfileChanged: false,
    message:
      "Cannot auto-update a standalone copy without install metadata or a git checkout.\n" +
      "Install or upgrade with:\n  curl -fsSL https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash",
  };
}
