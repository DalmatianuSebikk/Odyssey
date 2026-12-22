"""Offline publication controls with synthetic files and per-test signing keys."""
import io
import json
from pathlib import Path
import runpy
import subprocess
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "scripts/distribute-odyssey.py"
TOOLS = runpy.run_path(str(DIST))
RELEASE = TOOLS["RELEASE"]


class Distribution(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.key = self.root / "private.der"
        self.publisher = self.keygen(self.key)
        archive = RELEASE["package"]({"odyssey.js": b"// synthetic"})
        manifest = {"schema": "odyssey.offline-release.v1", "archive": TOOLS["sha"](archive),
                    "checks": {"freshBuilds": 2, "migrationAndRestore": True, "tests": 1},
                    "source": "fixture", "artifacts": {"odyssey.js": TOOLS["sha"](b"// synthetic")}}
        (self.root / "odyssey.tar").write_bytes(archive)
        (self.root / "manifest.json").write_text(json.dumps(manifest))
        self.invoke("sign", "--key", self.key, "--serial", "3")

    def keygen(self, path):
        return json.loads(subprocess.check_output(
            ["bun", "--no-env-file", "run", "src/cli/index.ts", "team", "keygen", path], cwd=ROOT))["publicKey"]

    def invoke(self, action, *options, succeeds=True):
        result = subprocess.run(["python3", "-B", DIST, action, "--release", self.root, *options],
                                cwd=ROOT, capture_output=True)
        self.assertEqual(result.returncode == 0, succeeds, result.stderr)
        if succeeds:
            return json.loads(result.stdout)

    def test_signed_inventory_rollback_and_publisher(self):
        args = ["--publisher", self.publisher, "--minimum", "3"]
        self.assertEqual(self.invoke("verify", *args)["serial"], 3)
        self.invoke("verify", "--publisher", self.publisher, "--minimum", "4", succeeds=False)
        self.invoke("verify", "--publisher", self.keygen(self.root/"other.der"), "--minimum", "1", succeeds=False)
        for name in ("manifest.json", "sbom.json", "odyssey.tar", "release.json"):
            path = self.root / name
            prior = path.read_bytes()
            path.write_bytes(prior + b"X")
            self.invoke("verify", *args, succeeds=False)
            path.write_bytes(prior)
        self.invoke("install", *args, "--prefix", self.root/"new", "--backup", self.root/"odyssey.tar",
                    "--backup-digest", "invalid", succeeds=False)
        self.assertFalse((self.root/"new").exists())

    def test_runtime_requires_a_verified_database_and_recoverable_names(self):
        for files in ({"note": b"x"}, {"odyssey-v7.sqlite": b""}, {"odyssey-v7.sqlite": b"invalid"}):
            with self.assertRaises((ValueError, TOOLS["sqlite3"].Error)):
                TOOLS["check_databases"](files)
        archive = RELEASE["package"]({"runtime/invalid\\name": b"test"})
        with self.assertRaises(ValueError):
            TOOLS["unpack"](archive)

    def test_linked_duplicate_and_escaping_files_rejected(self):
        for name, kind in [("../escape", tarfile.REGTYPE), ("/absolute", tarfile.REGTYPE),
                           ("file", tarfile.SYMTYPE), ("file", tarfile.REGTYPE)]:
            data = io.BytesIO()
            with tarfile.open(fileobj=data, mode="w") as archive:
                entry = tarfile.TarInfo(name)
                entry.type = kind
                archive.addfile(entry)
                archive.addfile(entry)
            with self.assertRaises(ValueError):
                TOOLS["unpack"](data.getvalue())
