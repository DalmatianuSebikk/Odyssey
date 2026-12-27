# Installation

## Quick install (macOS & Linux, user-space)

For everyday workstation installs without `sudo` or Python on the host:

```sh
curl -fsSL https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
# or:
wget -qO- https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
```

What `install.sh` does:
- Installs Bun in user-space (`~/.bun`) if not already present.
- Clones or updates Odyssey into `~/.local/share/odyssey` (or installs offline from a local checkout with `./install.sh` / `--source-dir <path>`).
- Builds the standalone `odyssey.js` bundle atomically and installs the `odyssey` launcher into `~/.local/bin` (adding `~/.local/bin` to `~/.zshrc` or `~/.bashrc` once unless `--no-path` is passed).
- Runs `odyssey setup --enable-knowledge` on fresh installs and `odyssey setup` on upgrades, preserving all operator data in `~/.local/share/odyssey/.odyssey`.
- Builds `odyssey/security-worker:local` with the host's `TARGETARCH` (`arm64` or `amd64`) when Docker is running (pass `--no-worker` to skip, or run `odyssey worker setup` later).

Lifecycle commands:
- `odyssey update` — pull/rebuild in-place without touching `.odyssey/` (skips Docker rebuild when the worker `Dockerfile` is unchanged).
- `odyssey worker status` / `odyssey worker setup [--force]` — check or rebuild the isolated Docker security worker.
- `odyssey uninstall` — remove launcher and app files while preserving `.odyssey/` operator data (pass `--purge` to delete `.odyssey/` too).

Flags and environment overrides: `--prefix <dir>` (`ODYSSEY_HOME`), `--bin-dir <dir>` (`ODYSSEY_BIN_DIR`), `--repo <url>` (`ODYSSEY_REPO`), `--ref <branch|tag>` (`ODYSSEY_REF`), `--source-dir <dir>`, `--no-worker`, `--no-path`, `--no-knowledge`, `--no-bun-install`.

---

## Local offline installation

Odyssey's strict offline local distribution is an installed application bundle with a private MONOLITH runtime directory. The Python installer uses the same source snapshot, bundle builder and built-in assets as the offline release verifier, and then runs the existing offline `setup` and `doctor` commands.

The product baseline is v0.1.1. Use a reviewed copy, check `odyssey --version` after installation and preserve the matching source and release manifest for updates. The public source release is available under Apache-2.0; signed binary distribution and customer deployment remain subject to [publication readiness](reviews/publication-readiness.md). The installed bundle includes LICENSE and NOTICE.

## Requirements

Installations use an existing Bun runtime (the project baseline is Bun 1.4.4) and Python 3 for the installer. The launcher uses a POSIX shell. The installer was exercised on macOS; other POSIX hosts require their own platform qualification. Local models and an isolated worker remain separately configured and qualified when needed by an assessment method.

From the Odyssey repository run:

```sh
python3 -B scripts/install-odyssey.py --prefix "$HOME/Odyssey"
```

Choose a new or empty directory with an existing parent. An existing installation can use the same command and prefix. The installer emits JSON containing the absolute launcher, database and runtime locations, bundle digest, health checks and example commands. Provider credentials and models remain operator-managed. No dependencies are fetched, and no global commands, shell configuration or system directories are modified.

## Use the installed application

```sh
"$HOME/Odyssey/odyssey" --version
"$HOME/Odyssey/odyssey" doctor
"$HOME/Odyssey/odyssey" serve
```

The launcher initializes its working directory to the installation root, including when started from an unrelated directory. This keeps static assets, fixture roots, reviewed knowledge and default database resolution consistent. Supply absolute paths for files or databases outside the installation root.

To run a synthetic offline fixture with the installed application:

```sh
"$HOME/Odyssey/odyssey" run --mission install-demo \
  --domain cve-research-applicability \
  --fixture-dir fixtures/m0-cve/case-01-affected
```

Run `"$HOME/Odyssey/odyssey" engagement offline-benchmark --json` to check the installed offline-control producer against the shipped controlled corpus. See the [ENG-09–14 operator workflow](milestones/ENG-09.md) for admission, assessment, review and retest.

The default installation uses offline mock reasoning. A doctor warning about optional provider or knowledge configuration is expected with the initial defaults. To select reviewed built-in knowledge, explicitly run `"$HOME/Odyssey/odyssey" setup --enable-knowledge`; configure models and other integrations using the [existing setup commands](MODEL-SETTINGS.md) and qualified engagement guidance.

## Repeat installation and recovery

The installer builds the expected release and checks the installed bundle and launcher against it. The published bundle and private `.odyssey` runtime remain separate within the selected installation directory. Running the installer again reuses the same bundle and the idempotent `setup` operation, preserving configured settings, existing missions and other runtime records. The initial publication is atomic; if setup fails afterwards, the intact bundle and runtime are preserved so setup can be retried.

Keep operator material in the private `.odyssey` directory. The managed application assets are integrity checked, and the installer refuses modified, linked or unexpected assets and unmanaged nonempty installation directories. For a different build, select a new installation prefix and keep the original runtime. Migration and restoration use the existing MONOLITH procedures rather than replacing an operator's database during installation.

The developer release check is available independently:

```sh
bun --no-env-file run verify:release
```

Successful setup and doctor checks establish local availability and package integrity. Assessment authorization, isolation, real-world method qualification and outcome review remain the responsibility of the applicable engagement milestones.

The [ENG-10–14 operator guide](milestones/ENG-10-14.md) includes the complete three-journey owned-lab verification command and instructions to use the installed launcher with separately reviewed owner-supplied minimized evidence. Use `engagement offline-model-protocol` to retrieve the installed protocol pin; source and bundled builds qualify their exact runtime separately.

## Signed offline distribution

Use a trusted checkout of the bootstrap scripts, a local Bun runtime, Python 3.10+ with SQLite, and a private POSIX installation parent. Keep the release, signing key, runtime and backups in separate locations. The publisher builds twice through the normal release check and signs its verified output with a separate Ed25519 publishing key. The asset inventory records bundled file hashes and external runtime prerequisites. It does not resolve third-party rights, prove publisher identity or cover an externally installed runtime.

```sh
umask 077
python3 -B scripts/distribute-odyssey.py platform
python3 -B scripts/verify-release.py --out "$NEW_RELEASE"
# Only for initial key creation. Safeguard the private key and independently publish the public value.
bun --no-env-file run src/cli/index.ts team keygen "$NEW_RELEASE_KEY"
python3 -B scripts/distribute-odyssey.py sign --release "$NEW_RELEASE" --key "$NEW_RELEASE_KEY" --serial 2
```

Use a new increasing positive serial for each approved publication. Distribute odyssey.tar, manifest.json, sbom.json and release.json. Keep the private key offline. The recipient independently pins the publisher public key and minimum approved serial. Treat the unsigned source installer as a separate developer workflow. An ephemeral rehearsal signature gives no production trust.

```sh
python3 -B scripts/distribute-odyssey.py verify --release "$RELEASE" --publisher "$PUBLIC_KEY" --minimum "$APPROVED_SERIAL"
python3 -B scripts/distribute-odyssey.py install --release "$RELEASE" --publisher "$PUBLIC_KEY" --minimum "$APPROVED_SERIAL" --prefix "$NEW_INSTALL"
```

### Upgrade and recovery

Stop all Odyssey processes on the affected runtime. Keep the prior signed release and the same Bun executable path available. Back up the private .odyssey directory, including any [team workspace](TEAM.md) stored inside it. The snapshot is unencrypted and may contain private records. Use protected storage and keep its printed digest in a separate trusted record. The backup requires the initialized v7 database, regular unlinked files, at most 19,999 runtime files, and a complete tar of at most 256 MiB. Keep external keyrings, weights, custom databases and external team workspaces under separate recovery procedures. Custom extension paths outside the signed bundle need independent migration and review.

```sh
python3 -B scripts/distribute-odyssey.py backup --release "$OLD_RELEASE" --publisher "$PUBLIC_KEY" --minimum "$OLD_SERIAL" --prefix "$OLD_INSTALL" --output "$NEW_BACKUP" --confirm-stopped
python3 -B scripts/distribute-odyssey.py install --release "$NEW_RELEASE" --publisher "$PUBLIC_KEY" --minimum "$NEW_SERIAL" --prefix "$NEW_INSTALL" --backup "$NEW_BACKUP" --backup-digest "$PIN"
"$NEW_INSTALL/odyssey" doctor --json
"$NEW_INSTALL/odyssey" missions --json
```

A same-serial recovery also uses a new directory. Check mission history, provider settings, source participation, signers and any revoked access before switching launchers. Setup verifies built-in extension paths again at the final destination. If verification fails, keep the old launcher and runtime. Quarantine the failed candidate and retry into another new directory after resolving the error. Preserve only one writable authority. Reconcile any changes made since the backup before rolling back. The distribution tool never switches a running user or silently downloads a release.

### Qualify a host

Run the following on each intended platform with two distinct, trusted, signed builds. It uses disposable synthetic data, checks rejection of an older serial and incorrect backup digest, upgrades with a recorded mission, verifies the old copy, and restores a signed team store with replay protection. The result applies only to the measured host and artifact pair. The platform command alone checks prerequisites. When both releases support signed teams, append `--populated-team` to verify a signed finding and event timeline, a reviewed customer edition, retained receipt history, replay rejection and a revocation hold across both upgrade and restore.

```sh
python3 -B scripts/qualify-distribution.py --prior "$OLD_RELEASE" --release "$NEW_RELEASE" --publisher "$PUBLIC_KEY" --minimum "$NEW_SERIAL"
```
