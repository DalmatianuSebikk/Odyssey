"""Development only. Build twice in clean roots and verify the source and runtime manifests offline."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
TREES = ("src", "test", "scripts", "fixtures", "knowledge", "evaluation")
CONFIG = ("package.json", "tsconfig.json", "bunfig.toml", "LICENSE", "NOTICE")


def digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def sources():
    files = {}
    paths = [ROOT / name for name in CONFIG]
    for name in TREES:
        folder = ROOT / name
        if folder.is_symlink() or not folder.is_dir():
            raise ValueError("Missing or linked release root " + name)
        paths.extend(sorted(folder.rglob("*")))
    for path in paths:
        relative = path.relative_to(ROOT)
        if path.is_symlink():
            raise ValueError("Symlink in release inputs " + str(relative))
        if path.is_dir() or any(piece.startswith(".") or piece == "__pycache__" for piece in relative.parts):
            continue
        if path.suffix not in {"", ".js", ".css", ".ts", ".html", ".json", ".toml", ".md", ".py", ".txt", ".tsv", ".png"}:
            raise ValueError("Unclassified release input " + str(relative))
        files[str(relative)] = path.read_bytes()
    return files


def fingerprints(files):
    return {path: digest(data) for path, data in files.items()}


def git_identity():
    if not (ROOT / ".git").exists():
        return None

    def git(*args):
        return subprocess.check_output(["git", "--no-optional-locks", *args], cwd=ROOT)

    changes = git("status", "--porcelain=v1", "--untracked-files=all", "-z")
    return {"head": git("rev-parse", "HEAD").decode().strip(), "dirty": bool(changes),
            "statusDigest": digest(changes), "indexDigest": digest(git("ls-files", "-s", "-z"))}


def package(files):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as archive:
        for name, data in sorted(files.items()):
            entry = tarfile.TarInfo(name)
            entry.size = len(data)
            entry.mode = 0o755 if name == "odyssey.js" else 0o644
            archive.addfile(entry, io.BytesIO(data))
    return buffer.getvalue()


def run(root, *args):
    env = {"PATH": os.environ["PATH"], "HOME": str(root), "TMPDIR": str(root.parent),
           "NO_COLOR": "1", "TZ": "UTC", "BUN_CONFIG_NO_INSTALL": "1"}
    result = subprocess.run(["bun", "--no-env-file", *args], cwd=root, env=env, capture_output=True)
    if result.returncode:
        raise RuntimeError((result.stdout + result.stderr).decode(errors="replace")[-3500:])
    return result.stdout, result.stderr


def build(root, files):
    for name, data in files.items():
        dest = root / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
    inventory = json.loads(run(root, "scripts/audit-capabilities.ts")[0])
    run(root, "build", "src/cli/index.ts", "--target=bun", "--outfile", "odyssey.js")
    fixture = "evaluation/datasets/hal-knowledge-v1.json"
    bundle = {"odyssey.js": (root / "odyssey.js").read_bytes(), fixture: files[fixture], "evaluation/assessment/offline-control-corpus-v1.json": files["evaluation/assessment/offline-control-corpus-v1.json"]}
    bundle.update({p: data for p, data in files.items() if p.startswith(("src/web/static/", "knowledge/", "fixtures/")) or p in ("LICENSE", "NOTICE")})
    return inventory, bundle


def verify(out):
    before = git_identity()
    files = sources()
    pins = fingerprints(files)
    product_version = json.loads(files["package.json"])["version"]
    source_archive = package(files)
    with tarfile.open(fileobj=io.BytesIO(source_archive), mode="r") as archive:
        roundtrip = {entry.name: archive.extractfile(entry).read() for entry in archive}
    if fingerprints(roundtrip) != pins:
        raise ValueError("Source archive round trip changed inputs")
    with tempfile.TemporaryDirectory(prefix="odyssey-release-") as tmp:
        first = Path(tmp) / "one"
        second = Path(tmp) / "two"
        inventory, bundle = build(first, files)
        rebuilt, duplicate = build(second, roundtrip)
        artifact = package(bundle)
        if inventory != rebuilt or artifact != package(duplicate):
            raise ValueError("Fresh builds diverged")
        for root in (first, second):
            if json.loads(run(root, "odyssey.js", "--version", "--json")[0]) != {"name": "odyssey", "version": product_version}:
                raise ValueError("Compiled product version mismatch")
            domains = json.loads(run(root, "odyssey.js", "domains", "--json")[0])["domains"]
            if sorted(d["domainId"] for d in domains) != sorted(d["id"] for d in inventory["registry"]["domains"]):
                raise ValueError("Compiled domain registry mismatch")
        # Exercise the actual distributable with no source checkout beside it.
        standalone = Path(tmp) / "standalone"
        for path, data in bundle.items():
            dest = standalone / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
        if json.loads(run(standalone, "odyssey.js", "--version", "--json")[0]) != {"name": "odyssey", "version": product_version}:
            raise ValueError("Standalone product version mismatch")
        study = json.loads(run(standalone, "odyssey.js", "evaluate", "science", "--split", "held-out",
                               "--repeats", "1", "--out", "study", "--json")[0])
        replay = json.loads(run(standalone, "odyssey.js", "evaluate", "replay-science",
                                "--report", "study", "--json")[0])
        arms = study["models"][0]["arms"]
        if (study != replay["report"] or study["providerCalls"] or len(arms) != 6
                or set(study["blockers"]) != {"synthetic-only", "pending-review", "no-qualified-control"}
                or arms[-1]["continuity"]["passed"] != arms[-1]["scheduled"]):
            raise ValueError("Offline mission evaluation or replay failed")
        run(first, "run", "check")
        stdout, stderr = run(first, "test")
        log = (stdout + stderr).decode()
        names = [line for line in log.splitlines() if line.startswith("(pass)")]
        required = ["restored snapshot retains decisions", "serialized HAL request", "a change during sal",
                    "a change during hal", "migrates legacy M0", "handoff is explicit"]
        if not names or not all(any(token in line for line in names) for token in required):
            raise ValueError("Required runtime evidence absent")
        observations = {item["id"]: item["check"] in log and
                        bool(re.search(re.escape(item["check"]) + r":\s*\(pass\)", log))
                        for item in inventory["entries"]}
        if not all(observations.values()):
            raise ValueError("Missing declared suite evidence " + str([key for key, ok in observations.items() if not ok]))
        controls = json.loads(run(first, "scripts/audit-integrations.ts")[0])
        if controls["hostedCalls"] or controls["localCalls"] or len(controls["rows"]) != 7:
            raise ValueError("Offline integration audit mismatch")
        if pins != fingerprints(sources()) or before != git_identity():
            raise ValueError("Release inputs changed during verification")
        manifest = {
            "schema": "odyssey.offline-release.v1", "productVersion": product_version, "git": before,
            "source": digest(encode(pins)), "sourceArchive": digest(source_archive), "inputs": pins, "runtime": inventory["runtime"],
            "inventory": inventory, "artifacts": fingerprints(bundle), "archive": digest(artifact),
            "checks": {"tests": len(names), "testNames": digest(encode(sorted(re.sub(r" \[[^]]+ms\]$", "", n) for n in names))),
                       "freshBuilds": 2, "compiledDomains": len(domains), "integrationArms": 7,
                       "missionScienceArms": len(arms), "missionScienceReplay": True,
                       "migrationAndRestore": True, "regressionFilesObserved": observations},
            "limitations": "Offline fixture and wiring checks only. No model quality or deployment qualification.",
        }
        if out:
            out.mkdir(parents=True, exist_ok=False)
            (out / "source.tar").write_bytes(source_archive)
            (out / "odyssey.tar").write_bytes(artifact)
            (out / "manifest.json").write_bytes(encode(manifest) + b"\n")
            (out / "tests.log").write_text(log)
        print(json.dumps({key: manifest[key] for key in ("productVersion", "git", "source", "archive", "checks")}, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="New directory for a local bundle, manifest and test history")
    verify(parser.parse_args().out)
