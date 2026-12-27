import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkForUpdates,
  detectInstallContext,
  maybeCheckForUpdatesOnStartup,
  runUpdate,
} from "../../src/cli/update.ts";

function git(cwd: string, args: string[]): string {
  const proc = Bun.spawnSync({ cmd: ["git", ...args], cwd, stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(proc.stderr)}`);
  }
  return new TextDecoder().decode(proc.stdout).trim();
}

function setupLocalGitRepos() {
  const root = mkdtempSync(join(tmpdir(), "odyssey-update-test-"));
  const bare = join(root, "remote.git");
  const upstream = join(root, "upstream");
  const clone = join(root, "clone");
  mkdirSync(bare, { recursive: true });
  mkdirSync(upstream, { recursive: true });

  git(bare, ["init", "--bare", "-b", "main"]);
  git(upstream, ["init", "-b", "main"]);
  git(upstream, ["config", "user.email", "test@odyssey.local"]);
  git(upstream, ["config", "user.name", "Odyssey Test"]);
  writeFileSync(join(upstream, "package.json"), JSON.stringify({ name: "odyssey", version: "0.1.1" }));
  mkdirSync(join(upstream, "docker", "worker"), { recursive: true });
  writeFileSync(join(upstream, "docker", "worker", "Dockerfile"), "FROM python:3.12-slim\n");
  git(upstream, ["add", "."]);
  git(upstream, ["commit", "-m", "initial"]);
  git(upstream, ["remote", "add", "origin", `file://${bare}`]);
  git(upstream, ["push", "-u", "origin", "main"]);

  git(root, ["clone", "--no-hardlinks", `file://${bare}`, clone]);
  git(clone, ["config", "user.email", "test@odyssey.local"]);
  git(clone, ["config", "user.name", "Odyssey Test"]);

  const initialSha = git(upstream, ["rev-parse", "HEAD"]);
  return { root, bare, upstream, clone, initialSha };
}

describe("odyssey update & 24h auto-update check", () => {
  test("checkForUpdates and runUpdate handle up-to-date, dirty refusal, ff-only pull, and Dockerfile change notice", async () => {
    const { root, bare, upstream, clone, initialSha } = setupLocalGitRepos();
    const cachePath = join(root, "runtime", "update-check.json");
    try {
      // 1. Initially up to date.
      const cleanCheck = await checkForUpdates({ cwd: clone, cachePath });
      expect(cleanCheck.status).toBe("up-to-date");
      expect(cleanCheck.installKind).toBe("git-checkout");
      expect(cleanCheck.localCommit).toBe(initialSha);
      expect(cleanCheck.remoteCommit).toBe(initialSha);
      expect(existsSync(cachePath)).toBe(true);

      // 2. Push a new commit upstream (including a Dockerfile change).
      writeFileSync(join(upstream, "docker", "worker", "Dockerfile"), "FROM python:3.12-slim\nRUN echo updated\n");
      git(upstream, ["add", "."]);
      git(upstream, ["commit", "-m", "update worker dockerfile"]);
      git(upstream, ["push", "origin", "main"]);
      const nextSha = git(upstream, ["rev-parse", "HEAD"]);
      expect(nextSha).not.toBe(initialSha);

      // 3. Explicit --check bypasses cache and sees update-available.
      const behind = await runUpdate({ checkOnly: true, cwd: clone, cachePath });
      expect(behind.ok).toBe(true);
      expect(behind.action).toBe("checked");
      expect(behind.check?.status).toBe("update-available");
      expect(behind.beforeCommit).toBe(initialSha);
      expect(behind.afterCommit).toBe(nextSha);
      expect(behind.message).toContain("Update available");

      // 4. Dirty working tree blocks git pull cleanly without touching files.
      writeFileSync(join(clone, "local-note.txt"), "uncommitted work\n");
      const blocked = await runUpdate({ cwd: clone });
      expect(blocked.ok).toBe(false);
      expect(blocked.action).toBe("blocked");
      expect(blocked.message).toContain("uncommitted changes");
      rmSync(join(clone, "local-note.txt"));

      // 5. Clean working tree fast-forwards cleanly and warns that worker Dockerfile changed.
      const applied = await runUpdate({ cwd: clone });
      expect(applied.ok).toBe(true);
      expect(applied.action).toBe("updated");
      expect(applied.beforeCommit).toBe(initialSha);
      expect(applied.afterCommit).toBe(nextSha);
      expect(applied.dockerfileChanged).toBe(true);
      expect(applied.message).toContain("odyssey worker setup");

      // 6. Managed install metadata detection (install-meta.env with SAVED_COMMIT).
      const managedDir = join(root, "managed-install");
      mkdirSync(join(managedDir, "manage"), { recursive: true });
      writeFileSync(join(managedDir, "manage", "install.sh"), "#!/usr/bin/env bash\nexit 0\n");
      writeFileSync(
        join(managedDir, "install-meta.env"),
        `SAVED_REPO='file://${bare}'\nSAVED_REF='main'\nSAVED_COMMIT='${initialSha}'\nODYSSEY_VERSION='0.1.1'\n`,
      );
      const managedCtx = detectInstallContext({ cwd: managedDir, env: { ODYSSEY_INSTALL_HOME: managedDir } });
      expect(managedCtx.kind).toBe("managed");
      expect(managedCtx.localCommit).toBe(initialSha);
      const managedCheck = await checkForUpdates({ cwd: managedDir, env: { ODYSSEY_INSTALL_HOME: managedDir } });
      expect(managedCheck.status).toBe("update-available");
      expect(managedCheck.remoteCommit).toBe(nextSha);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("maybeCheckForUpdatesOnStartup caches for 24h, emits 1-line notice when behind, and respects opt-out env vars", async () => {
    const { root, upstream, clone } = setupLocalGitRepos();
    const runtimeDir = join(root, "runtime");
    try {
      // Advance remote by 1 commit.
      writeFileSync(join(upstream, "README.md"), "# Updated\n");
      git(upstream, ["add", "."]);
      git(upstream, ["commit", "-m", "readme update"]);
      git(upstream, ["push", "origin", "main"]);

      // Opt-out env disables check completely.
      const suppressed: string[] = [];
      const optOut = await maybeCheckForUpdatesOnStartup({
        runtimeDir,
        cwd: clone,
        env: { ODYSSEY_NO_UPDATE_CHECK: "1" },
        onNotice: (line) => suppressed.push(line),
      });
      expect(optOut).toBeNull();
      expect(suppressed).toEqual([]);

      // First run queries remote, writes cache, emits concise notice.
      const notices: string[] = [];
      const t0 = Date.parse("2026-12-27T20:00:00.000Z");
      const first = await maybeCheckForUpdatesOnStartup({
        runtimeDir,
        cwd: clone,
        env: {},
        nowMs: t0,
        onNotice: (line) => notices.push(line),
      });
      expect(first?.status).toBe("update-available");
      expect(first?.cached).toBe(false);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toContain("odyssey update");
      expect(JSON.parse(readFileSync(join(runtimeDir, "update-check.json"), "utf8")).remoteCommit).toBe(first?.remoteCommit);

      // Within 24h window, reuses cache without hitting remote again.
      const second = await maybeCheckForUpdatesOnStartup({
        runtimeDir,
        cwd: clone,
        env: {},
        nowMs: t0 + 60 * 60 * 1000,
        onNotice: () => {},
      });
      expect(second?.cached).toBe(true);
      expect(second?.status).toBe("update-available");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
