"""Install the local Odyssey bundle and initialise its private runtime using an existing Bun installation."""

import argparse
import json
import os
from pathlib import Path
import runpy
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile


MARKER = ".odyssey-install.json"


def install_root(value):
    requested = Path(value).expanduser().absolute()
    root = requested.parent.resolve(strict=True) / requested.name
    if root.is_symlink():
        raise ValueError("The install directory must not be a symbolic link.")
    if root.exists():
        if not root.is_dir():
            raise ValueError("The install location must be a directory.")
        if any(root.iterdir()) and not (root / MARKER).is_file():
            raise ValueError("The install directory contains unmanaged files. Choose a new or empty directory.")
    return root


def launcher_bytes(bun):
    # The compiled release resolves its static assets, fixture root, extension
    # catalogue and default runtime relative to its working directory.
    return (
        "#!/bin/sh\n"
        "set -eu\n"
        "umask 077\n"
        'ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)\n'
        'cd -- "$ROOT"\n'
        "export BUN_CONFIG_NO_INSTALL=1\n"
        f'exec {shlex.quote(str(bun))} --no-env-file "$ROOT/odyssey.js" "$@"\n'
    ).encode("utf-8")


def bundle_from_source(bun):
    # Use the release verifier's own source snapshot and distributable builder,
    # so the installer and reproducible release have identical bundled assets.
    release = runpy.run_path(str(Path(__file__).with_name("verify-release.py")))
    with tempfile.TemporaryDirectory(prefix="odyssey-install-build-") as temp:
        _, bundle = release["build"](Path(temp) / "build", release["sources"]())
    archive_digest = release["digest"](release["package"](bundle))
    files = {**bundle, "odyssey": launcher_bytes(bun)}
    marker = {
        "schema": "odyssey.local-install.v1",
        "bundleDigest": archive_digest,
        "files": release["fingerprints"](files),
    }
    files[MARKER] = release["encode"](marker) + b"\n"
    return files, archive_digest


def require_private_directory(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError(f"Expected a private owner-only directory: {path}")


def verify_existing(root, files):
    require_private_directory(root)
    expected_paths = set(files)
    for name, data in files.items():
        path = root / name
        for parent in path.parents:
            if parent == root:
                break
            if not stat.S_ISDIR(parent.lstat().st_mode):
                raise ValueError(f"Installed bundle integrity mismatch: {name}")
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_size != len(data)
                or path.read_bytes() != data or (name == "odyssey" and not info.st_mode & stat.S_IXUSR)):
            raise ValueError(f"Installed bundle integrity mismatch: {name}. Choose a new directory for a different build.")
    # Unexpected files in managed asset trees may alter the runtime catalogue.
    for name in {Path(name).parts[0] for name in files if "/" in name}:
        for path in (root / name).rglob("*"):
            if path.is_symlink() or (not path.is_dir() and path.relative_to(root).as_posix() not in expected_paths):
                raise ValueError(f"Installed bundle integrity mismatch: unexpected asset {path.relative_to(root)}")


def publish(root, files):
    # Stage in the same parent and rename as one directory. A concurrently
    # created nonempty directory is never overwritten by the rename.
    with tempfile.TemporaryDirectory(prefix=".odyssey-install-", dir=root.parent) as temp:
        candidate = Path(temp) / "ready"
        candidate.mkdir(mode=0o700)
        for name, data in files.items():
            path = candidate / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            if name == "odyssey":
                path.chmod(0o700)
        candidate.rename(root)


def verify_runtime(runtime):
    runtime.mkdir(mode=0o700, exist_ok=True)
    require_private_directory(runtime)
    # The existing runtime is operator data. Refuse paths which could redirect
    # setup's writes outside it; never rewrite or remove those paths.
    for path in runtime.rglob("*"):
        info = path.lstat()
        if not stat.S_ISDIR(info.st_mode) and (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1):
            raise ValueError(f"Runtime contains a linked or special file: {path}")


def local_command(bun, root, command):
    env = {
        "PATH": os.environ.get("PATH", ""),
        "HOME": str(root),
        "TMPDIR": str(root.parent),
        "BUN_CONFIG_NO_INSTALL": "1",
        "NO_COLOR": "1",
        "TZ": "UTC",
    }
    result = subprocess.run(
        [str(bun), "--no-env-file", "odyssey.js", command, "--runtime-dir", str(root / ".odyssey"), "--json"],
        cwd=root, env=env, capture_output=True, text=True, check=False,
    )
    try:
        report = json.loads(result.stdout)
    except json.JSONDecodeError:
        report = None
    if result.returncode:
        health = report.get("health", report) if isinstance(report, dict) else {}
        failed = [check["name"] for check in health.get("checks", []) if check.get("status") == "failed"]
        details = f" Failed checks: {', '.join(failed)}." if failed else ""
        raise RuntimeError(f"Odyssey {command} failed ({result.returncode}): {result.stderr.strip()[-1500:]}{details}")
    if not isinstance(report, dict):
        raise ValueError(f"Odyssey {command} did not return a JSON report.")
    return report


def install(prefix):
    if os.name != "posix":
        raise ValueError("The standalone launcher requires a POSIX host.")
    os.umask(0o077)
    bun = shutil.which("bun")
    if not bun:
        raise ValueError("Bun must already be installed and available on PATH.")
    bun = Path(bun).resolve(strict=True)
    root = install_root(prefix)
    files, archive_digest = bundle_from_source(bun)
    if root.exists() and any(root.iterdir()):
        verify_existing(root, files)
        installation = "existing"
    else:
        publish(root, files)
        installation = "created"
    runtime = root / ".odyssey"
    verify_runtime(runtime)
    # Run setup at the final path. If it fails, retain the intact published
    # bundle and any runtime data; a subsequent invocation can retry setup.
    setup = local_command(bun, root, "setup")
    if not setup["offline"] or setup["runtimeDirectory"] != str(runtime):
        raise ValueError("Unexpected setup data or runtime location.")
    doctor = local_command(bun, root, "doctor")
    return {
        "installation": installation,
        "launcher": str(root / "odyssey"),
        "runtimeDirectory": str(runtime),
        "database": setup["database"]["path"],
        "bundleDigest": archive_digest,
        "offline": True,
        "doctor": doctor,
        "nextSteps": [f"{shlex.quote(str(root / 'odyssey'))} doctor", f"{shlex.quote(str(root / 'odyssey'))} serve"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prefix", required=True, help="New, empty, or previously installed private directory")
    try:
        print(json.dumps(install(parser.parse_args().prefix), indent=2))
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Installation failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
