"""Offline release signing, pinned installation and side-by-side runtime recovery."""

import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import platform
import runpy
import shutil
import stat
import sqlite3
import subprocess
import sys
import tarfile
import tempfile

INSTALL = runpy.run_path(str(Path(__file__).with_name("install-odyssey.py")))
RELEASE = runpy.run_path(str(Path(__file__).with_name("verify-release.py")))
LIMIT = 256 * 1024 * 1024
TRUST = ".odyssey-release.json"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path, limit=LIMIT):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= limit,
            "Expected a bounded, unlinked file.")
    return path.read_bytes()


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def write_new(path, data):
    with path.open("xb") as stream:
        stream.write(data)


# The bootstrap is operator-trusted code. No archive member runs during verification.
CRYPTO = """
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
const input = JSON.parse(await Bun.stdin.text());
const data = Buffer.from("odyssey-release-v1\\n" + input.message);
if (input.secret) {
  const key = createPrivateKey({key:Buffer.from(input.secret,"base64"),format:"der",type:"pkcs8"});
  if (key.asymmetricKeyType !== "ed25519") throw Error("Expected Ed25519");
  console.log(sign(null,data,key).toString("base64"));
} else {
  const key = createPublicKey({key:Buffer.from(input.publisher,"base64"),format:"der",type:"spki"});
  const bytes = Buffer.from(input.signature,"base64");
  if (key.asymmetricKeyType !== "ed25519" || bytes.length !== 64 ||
      bytes.toString("base64") !== input.signature ||
      key.export({format:"der",type:"spki"}).toString("base64") !== input.publisher ||
      !verify(null,data,key,bytes)) throw Error("Invalid release signature");
  console.log("verified");
}
"""


def crypto(bun, statement, **inputs):
    result = subprocess.run([str(bun), "--no-env-file", "-e", CRYPTO],
                            input=json.dumps(dict(message=RELEASE["encode"](statement).decode(), **inputs)),
                            env={"PATH": os.environ["PATH"], "BUN_CONFIG_NO_INSTALL": "1"},
                            text=True, capture_output=True, timeout=15)
    require(result.returncode == 0, "Invalid release key or signature.")
    return result.stdout.strip()


def unpack(data):
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
        for member in archive:
            path = PurePosixPath(member.name)
            require(member.isfile() and not member.issparse() and member.size >= 0 and
                    member.name not in files and path.parts and not path.is_absolute() and
                    ".." not in path.parts and "\\" not in member.name and
                    path.as_posix() == member.name and len(files) < 20000,
                    "Invalid file in archive.")
            files[member.name] = archive.extractfile(member).read()
    return files


def release_files(folder, approved=None):
    archive = read(folder / "odyssey.tar")
    raw = read(folder / "manifest.json", 8 * 1024 * 1024)
    if approved is not None:
        require(sha(raw) == approved["manifest"] and sha(archive) == approved["archive"], "Release digest mismatch.")
    manifest = json.loads(raw)
    require(manifest["schema"] == "odyssey.offline-release.v1" and manifest["archive"] == sha(archive) and
            manifest["checks"]["freshBuilds"] == 2 and manifest["checks"]["migrationAndRestore"] is True and
            manifest["checks"]["tests"] > 0, "Incomplete or inconsistent release evidence.")
    files = unpack(archive)
    require("odyssey.js" in files and all(name in ("odyssey.js", "LICENSE", "NOTICE") or name.startswith(
        ("src/web/static/", "knowledge/", "fixtures/", "evaluation/")) for name in files) and
        RELEASE["fingerprints"](files) == manifest["artifacts"], "Release asset mismatch.")
    return files, {"archive": sha(archive), "manifest": sha(raw), "source": manifest["source"]}


def sign_release(args, bun):
    require(args.serial > 0, "Supply a positive release serial.")
    files, pins = release_files(args.release)
    sbom = {"schema": "odyssey.bundle-inventory.v1", "assets": RELEASE["fingerprints"](files),
            "externalRequirements": ["Bun", "Python 3", "POSIX shell"]}
    inventory = RELEASE["encode"](sbom)
    statement = dict(pins, serial=args.serial, inventory=sha(inventory))
    require(args.key.stat().st_mode & 0o077 == 0, "Use a private signing key.")
    signature = crypto(bun, statement, secret=base64.b64encode(read(args.key, 1024)).decode())
    write_new(args.release / "sbom.json", inventory)
    write_new(args.release / "release.json", RELEASE["encode"]({"statement": statement, "signature": signature}))
    return statement


def verify_release(args, bun):
    token = json.loads(read(args.release / "release.json", 4096))
    statement = token["statement"]
    crypto(bun, statement, publisher=args.publisher, signature=token["signature"])
    serial = statement["serial"]
    require(type(serial) is int and serial >= args.minimum > 0, "Release below approved minimum.")
    files, pins = release_files(args.release, statement)
    inventory = read(args.release / "sbom.json", 8 * 1024 * 1024)
    require(statement == dict(pins, serial=serial, inventory=sha(inventory)) and
            json.loads(inventory)["assets"] == RELEASE["fingerprints"](files), "Signed release mismatch.")
    files["odyssey"] = INSTALL["launcher_bytes"](bun)
    files[TRUST] = RELEASE["encode"]({"publisher": args.publisher, "token": token})
    marker = {"schema": "odyssey.local-install.v1", "bundleDigest": pins["archive"],
              "files": RELEASE["fingerprints"](files)}
    files[INSTALL["MARKER"]] = RELEASE["encode"](marker) + b"\n"
    return files, statement


def runtime_files(runtime):
    INSTALL["require_private_directory"](runtime)
    files = {}
    size = 0
    def failed(error):
        raise error
    for parent, directories, names in os.walk(runtime, onerror=failed):
        for folder in directories:
            require(stat.S_ISDIR((Path(parent) / folder).lstat().st_mode), "Linked directory in runtime.")
        for name in names:
            path = Path(parent) / name
            data = read(path, LIMIT - size)
            size += len(data)
            files[path.relative_to(runtime).as_posix()] = data
    require(files.get("odyssey-v7.sqlite"), "Missing active database.")
    return files


def check_databases(files):
    # Check the copied main files and committed WAL together. Never touch the live database.
    active = "odyssey-v7.sqlite"
    require(files.get(active), "Missing active database.")
    with tempfile.TemporaryDirectory() as tmp:
        for name in [active] + [n for n in files if PurePosixPath(n).name == "team.sqlite"]:
            require(files[name], "Empty database.")
            with tempfile.TemporaryDirectory(dir=tmp) as folder:
                path = Path(folder) / "copy.sqlite"
                for suffix in ("", "-wal", "-journal"):
                    if name + suffix in files:
                        (Path(str(path) + suffix)).write_bytes(files[name + suffix])
                db = sqlite3.connect(path)
                try:
                    db.execute("PRAGMA trusted_schema=OFF")
                    require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)] and
                            not db.execute("PRAGMA foreign_key_check").fetchone(), "Database consistency check failed.")
                    db.execute("SELECT mission_id FROM missions LIMIT 1")
                    if name != active:
                        binding = db.execute("SELECT policy FROM team_binding").fetchone()
                        policy_file = str(PurePosixPath(name).with_name("policy.json"))
                        require(binding and policy_file in files and sha(files[policy_file]) == binding[0],
                                "Missing or inconsistent team policy.")
                finally:
                    db.close()


def backup(args, bun):
    root = args.prefix
    INSTALL["require_private_directory"](root)
    runtime = root / ".odyssey"
    require(not args.output.resolve().is_relative_to(root.resolve()), "Use a separate backup location.")
    files, statement = verify_release(args, bun)
    INSTALL["verify_existing"](root, files)
    data = runtime_files(runtime)
    require(data == runtime_files(runtime), "Stop Odyssey before taking the snapshot.")
    metadata = {"schema": "odyssey.runtime-backup.v1", "publisher": args.publisher,
                "serial": statement["serial"], "files": RELEASE["fingerprints"](data)}
    archive = RELEASE["package"]({"runtime/" + k: v for k, v in data.items()} |
                                 {"backup.json": RELEASE["encode"](metadata)})
    require(len(archive) <= LIMIT, "Runtime backup exceeds 256 MiB.")
    require(restore_files(archive, args.publisher, statement) == data, "Backup round trip failed.")
    write_new(args.output, archive)
    return {"backupDigest": sha(archive), "serial": metadata["serial"], "files": len(data)}


def restore(args, statement):
    data = read(args.backup)
    require(sha(data) == args.backup_digest, "Backup digest mismatch.")
    return {".odyssey/" + k: v for k, v in restore_files(data, args.publisher, statement).items()}


def restore_files(data, publisher, statement):
    payload = unpack(data)
    meta = json.loads(payload.pop("backup.json"))
    require(meta["schema"] == "odyssey.runtime-backup.v1" and meta["publisher"] == publisher and
            0 < meta["serial"] <= statement["serial"] and payload and all(k.startswith("runtime/") for k in payload),
            "Wrong publisher or incompatible backup.")
    files = {k[8:]: v for k, v in payload.items()}
    require(RELEASE["fingerprints"](files) == meta["files"], "Backup file mismatch.")
    check_databases(files)
    return files


def verify_extension_roots(root):
    # A moved installation must not silently depend on the previous tree.
    directory = (root / "knowledge").resolve()
    db = sqlite3.connect((root / ".odyssey" / "odyssey-v7.sqlite").as_uri() + "?mode=ro", uri=True)
    try:
        for (path,) in db.execute("SELECT content_root FROM extensions"):
            require(Path(path).resolve().is_relative_to(directory),
                    "Non-bundled extension lock needs separate review before migration.")
    finally:
        db.close()


def install(args, bun):
    root = INSTALL["install_root"](args.prefix)
    require(not root.exists(), "Use a new private destination. Keep the prior installation for rollback.")
    files, statement = verify_release(args, bun)
    require(bool(args.backup) == bool(args.backup_digest), "Restore requires a backup and its pinned digest.")
    if args.backup:
        files.update(restore(args, statement))
    # Exercise setup and migrations in isolation before publishing. Failed staging leaves the original intact.
    with tempfile.TemporaryDirectory(dir=root.parent, prefix=".odyssey-stage-") as tmp:
        stage = Path(tmp) / "candidate"
        INSTALL["publish"](stage, files)
        INSTALL["verify_existing"](stage, files)
        INSTALL["verify_runtime"](stage / ".odyssey")
        setup = INSTALL["local_command"](bun, stage, "setup")
        verify_extension_roots(stage)
        doctor = INSTALL["local_command"](bun, stage, "doctor")
        require(setup["offline"] and doctor["status"] in ("ok", "warning"), "Candidate failed offline preflight.")
        stage.rename(root)
    # Built-in extension locks store absolute roots. Reverify them at the published path.
    final = INSTALL["local_command"](bun, root, "setup")
    require(final["offline"] and final["runtimeDirectory"] == str(root / ".odyssey"), "Runtime location mismatch.")
    verify_extension_roots(root)
    health = INSTALL["local_command"](bun, root, "doctor")
    require(health["status"] in ("ok", "warning"), "Installed health check failed. Keep the original installation.")
    return {"launcher": str(root / "odyssey"), "serial": statement["serial"], "archive": statement["archive"],
            "restored": bool(args.backup), "doctor": health["status"],
            "warnings": [check["name"] for check in health["checks"] if check["status"] == "warning"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("platform")
    for action in ("sign", "verify", "install", "backup"):
        cmd = commands.add_parser(action)
        cmd.add_argument("--release", required=True, type=Path)
        if action == "sign":
            cmd.add_argument("--key", required=True, type=Path)
            cmd.add_argument("--serial", required=True, type=int)
            continue
        cmd.add_argument("--publisher", required=True)
        cmd.add_argument("--minimum", required=True, type=int)
        if action != "verify":
            cmd.add_argument("--prefix", type=Path, required=True)
        if action == "backup":
            cmd.add_argument("--output", type=Path, required=True)
            cmd.add_argument("--confirm-stopped", action="store_true", required=True)
        if action == "install":
            cmd.add_argument("--backup", type=Path)
            cmd.add_argument("--backup-digest")
    args = parser.parse_args()
    os.umask(0o077)
    binary = shutil.which("bun")
    supported = os.name == "posix" and bool(binary) and sys.version_info >= (3, 10)
    if args.action == "platform":
        return {"system": platform.system(), "machine": platform.machine(), "python": platform.python_version(),
                "bun": subprocess.check_output([binary, "--version"], text=True).strip() if binary else None,
                "prerequisites": supported, "qualification": "unmeasured"}
    require(supported, "Requires POSIX, Python 3.10+ and an installed Bun runtime.")
    bun = Path(binary).resolve(strict=True)
    if args.action == "sign":
        return sign_release(args, bun)
    if args.action == "verify":
        return verify_release(args, bun)[1]
    if args.action == "backup":
        return backup(args, bun)
    return install(args, bun)


if __name__ == "__main__":
    try:
        print(json.dumps(main()))
    except (OSError, sqlite3.Error, KeyError, TypeError, ValueError, RuntimeError, tarfile.TarError, subprocess.SubprocessError) as error:
        print("Distribution check failed. " + str(error)[:250], file=sys.stderr)
        sys.exit(1)
