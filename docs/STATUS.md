# Status

_2026-12-27 · Lazy-Proof Simplification Level 1: One-Liner User-Space Installer & Lifecycle Manager (`install.sh`)_

**Milestone.** Post-`v0.1.1` ergonomic simplification (bottom-up, metal to UI). Level 1 (Installer & Lifecycle) implemented, verified, committed, and pushed to `origin/main`.

**Completed work**
- **One-liner user-space installer & lifecycle manager (`install.sh`, `test/cli/install-script.test.ts`, `README.md`, `docs/INSTALL.md`, `docs/CODEMAP.md`)**:
  - Supports Tuoni-style `curl -fsSL .../install.sh | bash` and `wget -qO- .../install.sh | bash` (plus local checkout `./install.sh` / `--source-dir`), 100% user-space (`~/.local/share/odyssey` + `~/.local/bin/odyssey`, zero `sudo`, zero host Python, Bash 3.2+ macOS & Linux compatible).
  - Auto-installs Bun if missing, performs atomic `bun build` + in-place upgrades (`odyssey update`) without touching `.odyssey/` operator data, enables built-in reviewed knowledge on fresh install, configures `PATH` once without duplicating entries, and refuses symlinks / unmanaged non-empty directories / unsafe roots.
  - Manages Docker security worker lifecycle (`odyssey worker setup|status`) with automatic host `TARGETARCH` (`arm64`/`amd64`) and Dockerfile SHA-256 skip-cache, plus safe `odyssey uninstall` (preserving `.odyssey/` unless `--purge` is passed).
  - Kept `scripts/install-odyssey.py` and `scripts/distribute-odyssey.py` untouched for strict offline / signed distribution.

**Active task.** Bottom-up simplification — Level 1 shipped on `origin/main`; deciding scope for Level 2 (zero-friction CLI startup).

**Validation.** `bash -n install.sh`: exit 0. `bun check`: **0 errors in 627 files**. `bun test test/cli/` (16 files incl. `install-script.test.ts` and `install-odyssey.test.ts`): **103 pass, 0 fail** (2,065 assertions). `scripts/verify-release.py` `sources()`: ok (978 files).

**Next action.** Discuss and scope Level 2 (CLI ergonomics / zero-friction startup) with the operator.
